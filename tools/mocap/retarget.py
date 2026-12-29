"""
Puts a tracked recording (track.py) onto the humanoid and writes it as an animation file: the humanoid's own
Mixamo skeleton with one clip, which three.js, Blender and Unity can all read. Needs only numpy.

  python tools/mocap/retarget.py TRACK.npz public/avatar/character.glb public/avatar/moves/landscape.glb

Every bone copies how the person's own bone has turned since a straight T-pose, so the two bodies may differ in
build. The legs are then bent so that a planted foot stays exactly where it stands.
World: metres, Y up, the recording camera looking along -Z, as the scene's camera does.
"""
import argparse, json, re, struct
from pathlib import Path

import numpy as np

SIDES = ('Left', 'Right')
# Humanoid's bone: tracked joint that turns it, and the joint it points at (to match the two rest poses).
BONES = {'Hips': ('Hips', None), 'Spine': ('Spine1', None), 'Spine1': ('Spine2', None), 'Spine2': ('Chest', None),
         'Neck': ('Neck1', None), 'Head': ('Head', None)}
for s in SIDES:
    BONES |= {f'{s}Shoulder': (f'{s}Shoulder', None), f'{s}Arm': (f'{s}Arm', f'{s}ForeArm'), f'{s}ForeArm': (f'{s}ForeArm', f'{s}Hand'),
              f'{s}Hand': (f'{s}Hand', None), f'{s}UpLeg': (f'{s}Leg', f'{s}Shin'), f'{s}Leg': (f'{s}Shin', f'{s}Foot'),
              f'{s}Foot': (f'{s}Foot', None), f'{s}ToeBase': (f'{s}ToeBase', None)}
    for f in ('Thumb', 'Index', 'Middle', 'Ring', 'Pinky'):
        for i in (1, 2, 3):
            # The tracker counts the bone inside the palm as a finger's first; the humanoid starts at the knuckle.
            j = i if f == 'Thumb' else i + 1
            BONES[f'{s}Hand{f}{i}'] = (f'{s}Hand{f}{j}', f'{s}Hand{f}{j + 1}' if (j < 3 if f == 'Thumb' else j < 4) else f'{s}Hand{f}End')

FPS = 30.  # the recording's, set by main
REST = None  # the tracked person's own straight T-pose, set by main
unit = lambda v: v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)
T = lambda m: np.swapaxes(m, -1, -2)


def between(a, b):
    """The smallest turn that takes direction a to b (matrices; any leading shape)."""
    a, b = np.broadcast_arrays(unit(np.asarray(a, float)), unit(np.asarray(b, float)))
    v, c = np.cross(a, b), (a * b).sum(-1)[..., None, None]
    k = np.zeros(a.shape + (3,))
    k[..., 0, 1], k[..., 0, 2], k[..., 1, 0], k[..., 1, 2], k[..., 2, 0], k[..., 2, 1] = -v[..., 2], v[..., 1], v[..., 2], -v[..., 0], -v[..., 1], v[..., 0]
    return np.eye(3) + k + k @ k / np.maximum(1 + c, 1e-6)


def frame(along, across):
    """Axes from a main direction and a rough second one."""
    y = unit(along); z = unit(np.cross(across, y)); x = np.cross(y, z)
    return np.stack([x, y, z], -1)


def quat(m):
    """Matrices to quaternions (x, y, z, w), without jumps of sign along the first axis."""
    m = np.asarray(m, float)
    t = np.stack([1 + m[..., 0, 0] - m[..., 1, 1] - m[..., 2, 2], 1 - m[..., 0, 0] + m[..., 1, 1] - m[..., 2, 2],
                  1 - m[..., 0, 0] - m[..., 1, 1] + m[..., 2, 2], 1 + m[..., 0, 0] + m[..., 1, 1] + m[..., 2, 2]], -1)
    d = lambda i, j: m[..., i, j] - m[..., j, i]
    p = lambda i, j: m[..., i, j] + m[..., j, i]
    q = np.stack([np.stack([t[..., 0], p(0, 1), p(0, 2), d(2, 1)], -1), np.stack([p(0, 1), t[..., 1], p(1, 2), d(0, 2)], -1),
                  np.stack([p(0, 2), p(1, 2), t[..., 2], d(1, 0)], -1), np.stack([d(2, 1), d(0, 2), d(1, 0), t[..., 3]], -1)], -2)
    q = unit(np.take_along_axis(q, t.argmax(-1)[..., None, None], -2)[..., 0, :])
    flip = np.cumprod(np.where((q[1:] * q[:-1]).sum(-1, keepdims=True) < 0, -1., 1.), 0)
    q[1:] *= flip
    return q


def matrix(q):
    x, y, z, w = np.moveaxis(unit(q), -1, 0)
    return np.stack([np.stack([1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], -1),
                     np.stack([2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], -1),
                     np.stack([2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)], -1)], -2)


def smooth(v, sigma):
    """Even smoothing over time (frames), the ends held."""
    if sigma <= 0 or len(v) < 3:
        return v
    r = int(3 * sigma + .5)
    k = np.exp(-.5 * (np.arange(-r, r + 1) / sigma) ** 2); k /= k.sum()
    p = np.concatenate([np.repeat(v[:1], r, 0), v, np.repeat(v[-1:], r, 0)])
    return np.stack([np.convolve(c, k, 'valid') for c in p.reshape(len(p), -1).T], -1).reshape(v.shape)


smooth_turns = lambda m, sigma: matrix(smooth(quat(m), sigma))
ramp = lambda x, a, b: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))


def steady(m, quick, calm=3., slow=20., fast=80.):
    """
    Smooths turns more the slower they are (degrees a second): a tremble shows on a joint that is nearly still, while a
    quick movement hides it and would be blunted. `quick` and `calm` are the least and the most smoothing, in frames.
    """
    q = quat(m)
    soft = smooth(q, calm)
    d = np.clip(np.abs((unit(soft[1:]) * unit(soft[:-1])).sum(-1)), 0, 1)
    pace = np.degrees(2 * np.arccos(d)) * FPS
    pace = np.r_[pace[:1], pace]
    # The most of some frames round about, so a movement keeps its beginning and end.
    near = np.stack([pace[np.clip(np.arange(len(pace)) + i, 0, len(pace) - 1)] for i in range(-4, 5)]).max(0)
    w = smooth(ramp(near, slow, fast)[:, None], 4)
    return matrix(soft * (1 - w) + smooth(q, quick) * w)


def read(path):
    """A .glb, or a .gltf with its .bin beside it: what it says, and a way to its buffers."""
    data = path.read_bytes()
    if data[:4] != b'glTF':
        g = json.loads(data)
        return g, lambda i: (path.parent / g['buffers'][i]['uri']).read_bytes()
    n = struct.unpack_from('<I', data, 12)[0]
    return json.loads(data[20:20 + n]), lambda i: data[28 + n:]


class Humanoid:
    def __init__(self, path):
        g, blob = read(Path(path))
        skin = g['skins'][0]
        acc = g['accessors'][skin['inverseBindMatrices']]; view = g['bufferViews'][acc['bufferView']]
        raw = blob(view['buffer'])
        ibm = np.frombuffer(raw, '<f4', acc['count'] * 16, view.get('byteOffset', 0) + acc.get('byteOffset', 0)).reshape(-1, 4, 4)
        self.nodes, self.joints = g['nodes'], skin['joints']
        parent = {c: i for i, n in enumerate(self.nodes) for c in n.get('children', [])}
        self.names = [re.sub('^mixamorig[:_]?', '', self.nodes[i]['name']) for i in self.joints]
        self.id = {n: i for i, n in enumerate(self.names)}
        at = {n: i for i, n in enumerate(self.joints)}
        self.parent = [at.get(parent.get(n), -1) for n in self.joints]
        self.root = parent[self.joints[0]]
        x, y, z, w = self.nodes[self.root].get('rotation', [0, 0, 0, 1])
        self.root_turn = matrix(np.array([x, y, z, w], float))
        bind = np.linalg.inv(np.swapaxes(ibm.astype(float), 1, 2))
        self.turn, self.place = np.stack([frame_of(b[:3, :3]) for b in bind]), bind[:, :3, 3]
        # Each bone's place in its parent, as the animation file has it.
        self.offset = np.stack([np.array(self.nodes[n].get('translation', [0, 0, 0]), float) for n in self.joints])
        # How much longer or shorter than the model's own each leg is, per frame. See `plant`.
        self.give = {}

    def reach(self, i):
        """A bone's place in its parent; the shin's and the foot's follow the leg's give."""
        for s, g in self.give.items():
            if self.names[i] in (s + 'Leg', s + 'Foot'):
                return self.offset[i] * g[:, None]
        return self.offset[i]

    def pose(self, turns, hips):
        """World places of all bones from their world turns (frames, bones, 3, 3) and the hips' places."""
        out = np.zeros(turns.shape[:2] + (3,))
        for i, p in enumerate(self.parent):
            out[:, i] = hips if p < 0 else out[:, p] + (turns[:, p] @ np.broadcast_to(self.reach(i), (len(turns), 3))[..., None])[..., 0]
        return out


def frame_of(m):
    u, _, v = np.linalg.svd(m)
    return u @ v


def align(h, rest, name):
    """For every bone: the turn from the humanoid's own rest pose to the tracked person's straight T-pose."""
    sp, sid = rest[:, :3, 3], {n: i for i, n in enumerate(name)}
    P = lambda n: h.place[h.id[n]]
    S = lambda n: sp[sid[n]]
    out = {b: np.eye(3) for b in BONES}
    for s in SIDES:
        for a, b in (('Arm', 'ForeArm'), ('ForeArm', 'Hand'), ('UpLeg', 'Leg'), ('Leg', 'Foot')):
            src, aim = BONES[s + a]
            out[s + a] = between(P(s + b) - P(s + a), S(aim) - S(src))
        mine = frame(P(f'{s}HandMiddle1') - P(f'{s}Hand'), P(f'{s}HandIndex1') - P(f'{s}HandPinky1'))
        theirs = frame(S(f'{s}HandMiddle2') - S(f'{s}Hand'), S(f'{s}HandIndex2') - S(f'{s}HandPinky2'))
        out[f'{s}Hand'] = hand = theirs @ T(mine)
        for f in ('Thumb', 'Index', 'Middle', 'Ring', 'Pinky'):
            for i in (1, 2, 3):
                b = f'{s}Hand{f}{i}'
                src, aim = BONES[b]
                out[b] = between(hand @ (P(f'{s}Hand{f}{i + 1}') - P(b)), S(aim) - S(src)) @ hand
        level = np.array([1, 0, 1])
        out[f'{s}Foot'] = between((P(f'{s}ToeBase') - P(f'{s}Foot')) * level, (S(f'{s}ToeBase') - S(f'{s}Foot')) * level)
        out[f'{s}ToeBase'] = out[f'{s}Foot']
    return out


def transfer(h, track, rest, name, smoothing=1.2):
    """World turns of all the humanoid's bones from the tracked joints' (frames, 77, 3, 3)."""
    sid = {n: i for i, n in enumerate(name)}
    fit = align(h, rest, name)
    out = np.zeros((len(track), len(h.names), 3, 3))
    since = {}
    for i, b in enumerate(h.names):
        if b in BONES:
            j = sid[BONES[b][0]]
            raw = track[:, j] @ T(rest[j, :3, :3])
            # Each joint is steadied as it turns in the one before it, so a turn of the whole body doesn't count as its own.
            p = h.names[h.parent[i]] if h.parent[i] >= 0 else None
            if p in since:
                since[b] = raw, since[p][1] @ steady(T(since[p][0]) @ raw, smoothing)
            else:
                since[b] = raw, steady(raw, smoothing)
            out[:, i] = since[b][1] @ fit[b] @ h.turn[i]
        else:  # finger tips and the like go along with their parent
            p = h.parent[i]
            out[:, i] = out[:, p] @ (T(h.turn[p]) @ h.turn[i])
    return out


def spans(on, least=5):
    """Runs of True at least so long: (first, last)."""
    e = np.flatnonzero(np.diff(np.r_[False, on, False].astype(int)))
    return [(a, b - 1) for a, b in zip(e[::2], e[1::2]) if b - a >= least]


def bend(h, turns, hips, side, ankle):
    """Bends hip and knee so the ankle sits at `ankle`, the knee keeping the side it bends to. Foot turns stay."""
    up, low, foot = (h.id[side + n] for n in ('UpLeg', 'Leg', 'Foot'))
    p = h.pose(turns, hips)
    a, b, c = p[:, up], p[:, low], p[:, foot]
    l1, l2 = np.linalg.norm(b - a, axis=-1, keepdims=True), np.linalg.norm(c - b, axis=-1, keepdims=True)
    to = ankle - a
    d = np.minimum(np.linalg.norm(to, axis=-1, keepdims=True), (l1 + l2) * .9995)
    line = unit(to)
    # Which way the knee points, seen from the leg as it was: the thigh's own front, or as far to a side of it as the
    # tracker has it, the more so the more it bends, but never backwards. Then carried over to the leg's new line.
    was = unit(c - a)
    aside = lambda v: v - (v * was).sum(-1, keepdims=True) * was
    front = unit(aside(turns[:, up] @ np.array([0, 0, 1.])))
    left, now = np.cross(was, front), aside(b - a)
    turned = np.arctan2((now * left).sum(-1), (now * front).sum(-1))
    sure = np.clip((np.linalg.norm(now, axis=-1) / l1[:, 0] - .04) / .1, 0, 1)
    turned = smooth((np.clip(turned, -.6, .6) * sure)[:, None], 3)
    knee = front * np.cos(turned) + left * np.sin(turned)
    knee = unit((between(was, line) @ knee[..., None])[..., 0])
    along = (l1 ** 2 - l2 ** 2 + d ** 2) / (2 * d)
    new = a + line * along + knee * np.sqrt(np.maximum(l1 ** 2 - along ** 2, 0))
    end = a + line * d
    turns = turns.copy()
    turns[:, up] = between(b - a, new - a) @ turns[:, up]
    turns[:, low] = between(c - b, end - new) @ turns[:, low]
    return turns


def write(h, path, turns, hips, fps, name='Landscape', extras=None):
    """One binary glTF: the bones and the clip."""
    keep = [h.root] + h.joints
    new = {n: i for i, n in enumerate(keep)}
    nodes = []
    for n in keep:
        o = {k: v for k, v in h.nodes[n].items() if k in ('name', 'translation', 'rotation', 'scale')}
        kids = [new[c] for c in h.nodes[n].get('children', []) if c in new]
        nodes.append(o | ({'children': kids} if kids else {}))
    blob, views, accs, chans, samps = b'', [], [], [], []

    def add(v, kind):
        nonlocal blob
        v = np.asarray(v, '<f4')
        views.append({'buffer': 0, 'byteOffset': len(blob), 'byteLength': v.nbytes})
        a = {'bufferView': len(views) - 1, 'componentType': 5126, 'count': len(v), 'type': kind}
        if kind == 'SCALAR':
            a |= {'min': [float(v.min())], 'max': [float(v.max())]}
        accs.append(a); blob += v.tobytes()
        return len(accs) - 1

    time = add(np.arange(len(turns)) / fps, 'SCALAR')

    def channel(node, what, v, kind):
        samps.append({'input': time, 'output': add(v, kind), 'interpolation': 'LINEAR'})
        chans.append({'sampler': len(samps) - 1, 'target': {'node': new[node], 'path': what}})

    for i, n in enumerate(h.joints):
        p = h.parent[i]
        local = T(h.root_turn if p < 0 else turns[:, p]) @ turns[:, i]
        channel(n, 'rotation', quat(local), 'VEC4')
    channel(h.joints[0], 'translation', hips @ h.root_turn, 'VEC3')
    for s in h.give:
        for b in (s + 'Leg', s + 'Foot'):
            channel(h.joints[h.id[b]], 'translation', h.reach(h.id[b]), 'VEC3')
    g = {'asset': {'version': '2.0', 'generator': 'showreel mocap', 'extras': extras or {}}, 'scene': 0, 'scenes': [{'nodes': [0]}], 'nodes': nodes,
         'animations': [{'name': name, 'channels': chans, 'samplers': samps}], 'accessors': accs, 'bufferViews': views, 'buffers': [{'byteLength': len(blob)}]}
    j = json.dumps(g, separators=(',', ':')).encode(); j += b' ' * (-len(j) % 4)
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    Path(path).write_bytes(struct.pack('<III', 0x46546C67, 2, 28 + len(j) + len(blob)) + struct.pack('<II', len(j), 0x4E4F534A) + j
                           + struct.pack('<II', len(blob), 0x004E4942) + blob)


def level_up(camera, world):
    """The way up, as the recording's camera saw it, and how steady the estimates of it are (degrees)."""
    turn = world[:, 0, :3, :3] @ T(camera[:, 0, :3, :3])
    ups = turn[:, 1, :]
    up = unit(np.median(ups, 0))
    return up, float(np.degrees(np.arccos(np.clip(ups @ up, -1, 1))).mean())


def steady_up(track, up, sid):
    """
    Corrects the way up: a lean that turns with the person is their own, one that stays put while they spin is the
    camera's. Needs a recording in which the person turns round.
    """
    for _ in range(3):
        turn, place, c = into_scene(track, up)
        front = unit(turn[:, sid['Hips']] @ T(REST[sid['Hips'], :3, :3]) @ np.array([0, 0, 1.]) * [1, 0, 1])
        if np.ptp(np.unwrap(np.arctan2(front[:, 0], front[:, 2]))) < 2 * np.pi:
            return up
        # Every direction counts the same, however long the person faced that way.
        way = np.floor(np.arctan2(front[:, 0], front[:, 2]) / (np.pi / 6)).astype(int)
        many = 1 / np.bincount(way + 6, minlength=13)[way + 6] ** .5
        line = place[:, sid['Neck1']] - (place[:, sid['LeftFoot']] + place[:, sid['RightFoot']]) / 2
        n = len(front)
        a = np.r_[np.c_[front[:, 0], np.ones(n), np.zeros(n)], np.c_[front[:, 2], np.zeros(n), np.ones(n)]]
        b = np.r_[line[:, 0] / line[:, 1], line[:, 2] / line[:, 1]]
        lean = np.linalg.lstsq(a * np.r_[many, many][:, None], b * np.r_[many, many], rcond=None)[0]
        up = unit(c.T @ np.array([lean[1], 1, lean[2]]))
    return up


def leaning(turn, place, sid, contact):
    """
    From in front, how far the hips are forward can't be seen, and the tracker makes too much of it; from the side it can.
    Returns how much too far (degrees) legs and back lean when seen from in front or behind, and the share of it a frame.
    """
    front = unit(turn[:, sid['Hips']] @ T(REST[sid['Hips'], :3, :3]) @ np.array([0, 0, 1.]) * [1, 0, 1])
    mid = lambda j: (place[:, sid['Left' + j]] + place[:, sid['Right' + j]]) / 2
    lean = lambda v: np.degrees(np.arctan2((v * front).sum(-1), v[:, 1]))
    legs, back = lean(mid('Leg') - mid('Foot')), lean(place[:, sid['Neck1']] - mid('Leg'))
    aside = np.abs(front[:, 0])
    both = (contact[:, :4] > .5).all(1)
    side, ahead = both & (aside > .9), both & (aside < .4)
    if side.sum() < 30:
        return front, np.zeros(len(front)), 0., 0.
    much = lambda v: float(np.clip(np.median(v[ahead]) - np.median(v[side]), -10, 10))
    return front, smooth(1 - aside[:, None] ** 2, 6)[:, 0], much(legs), much(back)


def into_scene(track, up):
    """From the camera's axes (x right, y down, z ahead) to the scene's (y up, -z ahead)."""
    ahead = unit(np.array([0, 0, 1.]) - up[2] * up)
    c = np.stack([np.cross(ahead, up), up, -ahead])
    return c @ track[..., :3, :3], track[..., :3, 3] @ c.T, c


def stand(place, rest, sid, points, k, c, contact, settle=5):
    """
    How far away the person is can only be guessed from their size, but the floor is flat and the feet are seen on it:
    puts each planted foot where its line of sight meets the floor. Returns the shifts, the camera's height and where
    the balls of the feet are seen on the floor.
    """
    feet = [sid[s + j] for s in SIDES for j in ('Foot', 'ToeBase')]
    height = -np.median((place[:, feet, 1] - rest[feet, 1, 3]).min(1))
    sight = np.concatenate([points[:, feet, :2], np.ones((len(points), 4, 1))], -1) @ np.linalg.inv(k).T @ c.T
    fall = np.minimum(sight[..., 1:2], -.02)
    seen = sight * (rest[feet, 1, 3] - height)[:, None] / fall
    trust = points[:, feet, 2] * contact[:, :4] * (sight[..., 1] < -.05)
    total = trust.sum(1)
    good = total > .8
    shift = ((seen - place[:, feet]) * trust[..., None]).sum(1) / np.maximum(total, 1e-6)[:, None]
    n = np.arange(len(place))
    shift = np.stack([np.interp(n, n[good], shift[good, i]) for i in range(3)], 1)
    return smooth(shift, settle), height, good.mean(), seen[:, [1, 3]]


def on_the_ground(h, turns, hips, contact, fps, side=5, deep=20):
    """
    How far away the person is trembles, as one camera hardly sees it. But a foot that stands does not move, so while one
    does, the body moves as the leg says. Quick movements are taken from there and only slow ones from the tracker:
    slower than `deep` frames for the distance, than `side` for the rest, which it does see.
    """
    p = h.pose(turns, np.zeros_like(hips))
    spots = [h.id[s + j] for s in SIDES for j in ('Foot', 'ToeBase')]
    move = -np.gradient(p[:, spots], axis=0)
    w = smooth(np.clip((contact[:, :4] - .3) / .6, 0, 1) ** 2, 1.5)
    # Of the points said to stand, those that agree: a foot being lifted or set down pulls the others off.
    mid = (move * w[..., None]).sum(1) / np.maximum(w.sum(1), 1e-6)[:, None]
    off = np.linalg.norm((move - mid[:, None])[..., [0, 2]], axis=-1) * fps
    w = w / (1 + (off / .08) ** 2)
    sure = np.clip(w.sum(1), 0, 1)[:, None]
    legs = (move * w[..., None]).sum(1) / np.maximum(w.sum(1), 1e-6)[:, None]
    seen = np.gradient(smooth(hips, 5), axis=0)
    way = np.cumsum(legs * sure + seen * (1 - sure), 0)
    out = hips.copy()
    for c, sigma in ((0, side), (2, deep)):
        out[:, c] = way[:, c] + smooth((hips - way)[:, c:c + 1], sigma)[:, 0]
    out[:, 1] = smooth(hips[:, 1:2], 3)[:, 0]
    return out


def standing(path, down, side=.008, deep=.02, price=80., least=8):
    """
    The stretches in which a foot stands in one place: (first, last). `path` is where it is seen on the floor, which is
    surer from side to side than in depth (metres of doubt). Each new place has a `price`, so a tremble doesn't buy one
    but a real shuffle of some 3 cm does.
    """
    out = []
    for a, b in spans(down, least):
        g = smooth(path[max(0, a):b + 1], 3)[:, [0, 2]] / [side, deep]
        n = len(g)
        one, two = np.r_[np.zeros((1, 2)), np.cumsum(g, 0)], np.r_[0, np.cumsum((g ** 2).sum(1))]
        best, back = np.r_[0., np.full(n, np.inf)], np.zeros(n + 1, int)
        for e in range(1, n + 1):
            i = np.arange(e)
            cost = best[:e] + two[e] - two[:e] - ((one[e] - one[:e]) ** 2).sum(1) / (e - i) + price
            back[e] = cost.argmin(); best[e] = cost.min()
        cuts, e = [], n
        while e:
            cuts.append((back[e], e - 1)); e = back[e]
        cuts = cuts[::-1]
        for i, (c, d) in enumerate(cuts):
            # Room to move from one place to the next: more for a longer way.
            room = lambda j: int(np.clip(np.linalg.norm((g[cuts[j][0]:cuts[j][1] + 1].mean(0) - g[c:d + 1].mean(0)) * [side, deep]) / .012, 3, 8))
            c2, d2 = c + (room(i - 1) if i else 0), d - (room(i + 1) if i + 1 < len(cuts) else 0)
            if d2 - c2 >= least:
                out.append((a + c2, a + d2))
    return out


def plant(h, turns, hips, toes_down, seen, flat, stretch, shift_hips, fps):
    """Keeps each foot where it stands while it stands, and eases between one standing place and the next."""
    n, log = len(turns), {}
    turns = turns.copy()
    goals = {}
    for k, s in enumerate(SIDES):
        foot, toe = h.id[s + 'Foot'], h.id[s + 'ToeBase']
        # A foot that is flat on the floor keeps only its heading.
        w = smooth(flat[:, k].astype(float)[:, None], 3)
        ahead = unit((turns[:, foot] @ h.offset[toe]) * [1, 0, 1])
        was = unit((h.turn[foot] @ h.offset[toe]) * [1, 0, 1])
        # As an angle about the vertical: `between` has no answer for a foot pointing exactly the other way.
        yaw = np.arctan2(ahead[:, 0], ahead[:, 2]) - np.arctan2(was[0], was[2])
        level = matrix(np.stack([0 * yaw, np.sin(yaw / 2), 0 * yaw, np.cos(yaw / 2)], -1)) @ h.turn[foot]
        q, r = quat(turns[:, foot]), quat(level)
        r *= np.where((q * r).sum(-1, keepdims=True) < 0, -1, 1)
        new = matrix(q * (1 - w) + r * w)
        since = new @ T(turns[:, foot])
        turns[:, toe] = since @ turns[:, toe]
        turns[:, foot] = new
        rest_toe = h.place[toe, 1]
        ball = h.pose(turns, hips)[:, toe]
        runs = standing(seen[:, k], toes_down[:, k])
        spot = lambda a, b: np.median(ball[a:b + 1], 0) * [1, 0, 1] + [0, rest_toe, 0]
        if runs:
            at, by = [], []
            for a, b in runs:
                at += [a, b]; by += [spot(a, b) - ball[a], spot(a, b) - ball[b]]
            shift = np.stack([np.interp(np.arange(n), at, np.array(by)[:, c]) for c in range(3)], 1)
            ball = ball + shift
            for a, b in runs:
                ball[a:b + 1] = spot(a, b)
            # Only the steps between are eased; what stands, stands.
            soft, held = smooth(ball, 2), np.zeros(n)
            for a, b in runs:
                held[a + 2:b - 1] = 1
            held = smooth(held[:, None], 1.2)
            ball = soft * (1 - held) + ball * held
        ball[:, 1] = np.maximum(ball[:, 1], rest_toe)
        goals[s] = ball - turns[:, foot] @ h.offset[toe]
        log[s] = [(round(float(a) / fps, 1), round(float(b) / fps, 1)) for a, b in runs]
    # Hips: where they belong over the feet, at the height that stretches the standing leg as the person's was.
    hips = hips + shift_hips
    p = h.pose(turns, hips)
    long = np.linalg.norm(h.offset[h.id['LeftLeg']]) + np.linalg.norm(h.offset[h.id['LeftFoot']])
    want, limit, weight = np.zeros(n), np.full(n, np.inf), np.zeros(n)
    for k, s in enumerate(SIDES):
        d = p[:, h.id[s + 'UpLeg']] - goals[s]
        flat_d = d[:, 0] ** 2 + d[:, 2] ** 2
        rise = lambda r: np.sqrt(np.maximum((r * long) ** 2 - flat_d, .25)) - d[:, 1]
        w = np.clip(toes_down[:, k] * stretch[:, k] ** 40, 1e-4, 1)
        want += w * rise(np.minimum(stretch[:, k], .998)); weight += w
        limit = np.minimum(limit, rise(.999))
    lift = np.minimum(smooth((want / weight)[:, None], 3)[:, 0], limit)
    low = np.array([lift[max(0, i - 3):i + 4].min() for i in range(n)])
    lift = np.minimum(smooth(low[:, None], 2)[:, 0], limit)
    hips = hips + lift[:, None] * [0, 1, 0]
    # Seven millimetres of hip height are fifteen degrees of knee, and one height has to suit both legs. So each leg gives
    # by 1.5 % at most, which can't be seen, and the knees bend as the person's did.
    p = h.pose(turns, hips)
    for k, s in enumerate(SIDES):
        far = np.linalg.norm(p[:, h.id[s + 'UpLeg']] - goals[s], axis=-1) / long
        give = np.clip(far / np.minimum(stretch[:, k], .9985), .985, 1.015)
        # A leg close to straight snaps from bent to straight within a frame; let the knee's angle change smoothly instead.
        angle = smooth(np.arccos(np.clip(far / give, 0, .9985))[:, None], 2.5)[:, 0]
        h.give[s] = np.clip(far / np.cos(angle), .975, 1.025)
    for s in SIDES:
        turns = bend(h, turns, hips, s, goals[s])
    return turns, hips, goals, lift, log


# How the right hand holds the phone. Bends (degrees) of each finger's three bones towards the palm, and how far it
# leans towards the thumb; in the hand's own axes (x to the thumb, y to the fingers, z out of the palm).
GRIP = {'Index': (0, 4, 34, -10), 'Middle': (29, 61, 47, -6), 'Ring': (75, 43, 39, -9), 'Pinky': (68, 80, 46, -10)}
THUMB = ((16, -15, 5), (-16, -30, 25), (-8, -13, 6))
# Which way the screen faces and which way is the phone's top. In the recording the face is seen from the hand along
# (.57, -.58, .57), much the same throughout; the phone is turned half of the way there and the wrist does the rest.
# Its middle is so far (metres) from the middle finger's knuckle, as palms differ in length.
PHONE = {'face': (.32, -.33, .89), 'top': (.66, .74, .1), 'from_knuckle': (.059, .009, .034)}


def about(axis, deg):
    v = np.radians(deg) * np.eye(3)[axis]
    n = np.linalg.norm(v)
    return np.eye(3) if n == 0 else matrix(np.r_[np.sin(n / 2) * v / n, np.cos(n / 2)])


def hold(h, turns):
    """Closes the right hand round the phone; returns the turns and where the phone lies in the hand."""
    turns = turns.copy()
    hand = h.id['RightHand']
    for f in ('Thumb', *GRIP):
        for i in (1, 2, 3):
            b = h.id[f'RightHand{f}{i}']; p = h.parent[b]
            own = T(h.turn[p]) @ h.turn[b]
            if f == 'Thumb':
                x, y, z = THUMB[i - 1]
                own = own @ about(0, x) @ about(1, y) @ about(2, z)
            else:
                own = (about(2, -GRIP[f][3]) if i == 1 else np.eye(3)) @ own @ about(0, GRIP[f][i - 1])
            turns[:, b] = turns[:, p] @ own
        tip = h.id[f'RightHand{f}4']
        turns[:, tip] = turns[:, h.parent[tip]] @ (T(h.turn[h.parent[tip]]) @ h.turn[tip])
    face = unit(np.array(PHONE['face']))
    tall = np.array(PHONE['top']); tall = unit(tall - tall @ face * face)
    turn = np.stack([np.cross(tall, face), tall, face], -1)
    knuckle = T(h.turn[hand]) @ (h.place[h.id['RightHandMiddle1']] - h.place[hand])
    return turns, {'place': (knuckle + PHONE['from_knuckle']).tolist(), 'turn': quat(turn[None])[0].tolist()}


def part(m, share):
    """A share (0 to 1, one a frame) of each turn."""
    q = quat(m)
    q = q * np.where(q[..., 3:] < 0, -1, 1)
    half = np.arccos(np.clip(q[..., 3:], -1, 1))
    axis = q[..., :3] / np.maximum(np.sin(half), 1e-9)
    half = half * np.reshape(share, (-1, 1))
    return matrix(np.concatenate([axis * np.sin(half), np.cos(half)], -1))


def screen(h, turns, hips, phone):
    """How far the phone's screen is turned away from the face (degrees), and the turn that would mend it."""
    p, hand, head = h.pose(turns, hips), h.id['RightHand'], h.id['Head']
    eyes = p[:, head] + turns[:, head] @ np.array([0, .1, .12])
    face = turns[:, hand] @ unit(np.array(PHONE['face']))
    to = unit(eyes - (p[:, hand] + turns[:, hand] @ np.array(phone['place'])))
    return np.degrees(np.arccos(np.clip((face * to).sum(-1), -1, 1))), between(face, to), p


def aim(h, turns, hips, phone, spare=12, most=45):
    """
    Turns the wrist so the face can see the screen while the phone is held up. The last `spare` degrees are left as
    they were, and never more than `most` are added, so the wrist still moves as the person's did.
    """
    off, mend, p = screen(h, turns, hips, phone)
    up = p[:, h.id['RightHand'], 1] - p[:, h.id['Spine1'], 1]
    held = smooth(np.clip(up / .15, 0, 1)[:, None], 5)[:, 0]
    add = smooth((np.clip(off - spare, 0, most) * held)[:, None], 4)[:, 0]
    by = smooth_turns(part(mend, add / np.maximum(off, 1)), 3)
    turns = turns.copy()
    for i, n in enumerate(h.names):
        if n.startswith('RightHand'):
            turns[:, i] = by @ turns[:, i]
    after = screen(h, turns, hips, phone)[0]
    on = held > .9
    if on.any():
        print(f'phone held up in {on.mean():.0%} of frames; screen off the face by {np.median(off[on]):.0f} deg before, {np.median(after[on]):.0f} after (worst {after[on].max():.0f}); wrist turned by {add[on].mean():.0f} on average, {add.max():.0f} at most')
    return turns


def bridge(turn, sid, side, trust, fps, sure=.8, sway=3.):
    """
    Where the body hides an arm the tracker can only guess, and drops it. There the arm goes from where it was last seen
    to where it is next seen, carried along by the chest, with a little sway so it isn't stiff. Returns the gaps.
    """
    arm = [i for n, i in sid.items() if n.startswith(side) and any(k in n for k in ('Shoulder', 'Arm', 'Hand'))]
    seen = smooth(trust[:, None], 3)[:, 0] > sure
    good = np.zeros(len(seen), bool)
    for a, b in spans(seen, 12):
        good[a + (4 if a else 0):b + 1 - (4 if b < len(seen) - 1 else 0)] = True
    known, gaps = np.flatnonzero(good), []
    chest = turn[:, sid['Chest']]
    own = T(chest)[:, None] @ turn[:, arm]
    for a, b in zip(known[:-1], known[1:]):
        if b - a < 2:
            continue
        x = np.arange(1, b - a) / (b - a)
        t = np.arange(1, b - a) / fps
        ease, calm = x * x * (3 - 2 * x), np.sin(np.pi * x) ** .5
        for k in range(len(arm)):
            own[a + 1:b, k] = own[a, k] @ part(np.repeat((T(own[a, k]) @ own[b, k])[None], len(x), 0), ease)
        swing = np.radians(sway) * (calm * np.stack([np.sin(1.9 * t) + .5 * np.sin(3.1 * t + 1), .5 * np.sin(1.3 * t + 2), .6 * np.sin(2.3 * t + .5)]) * .7).T
        size = np.linalg.norm(swing, axis=-1, keepdims=True)
        q = np.concatenate([swing / np.maximum(size, 1e-9) * np.sin(size / 2), np.cos(size / 2)], -1)
        own[a + 1:b] = matrix(q)[:, None] @ own[a + 1:b]
        gaps.append((round(float(a) / fps, 1), round(float(b) / fps, 1)))
    out = turn.copy()
    out[:, arm] = chest[:, None] @ own
    return out, gaps


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('track'); ap.add_argument('avatar'); ap.add_argument('out')
    ap.add_argument('--smooth', type=float, default=1.5, help='frames')
    a = ap.parse_args()
    d = np.load(a.track)
    name, fps, rest = [str(n) for n in d['names']], float(d['fps']), d['rest'].astype(float)
    sid = {n: i for i, n in enumerate(name)}
    rest[:, :3, 3] -= [0, min(rest[sid[s + 'ToeEnd'], 1, 3] for s in SIDES) - .004, 0]
    h = Humanoid(a.avatar)
    global REST
    REST = rest
    up, wobble = level_up(d['camera'], d['world'])
    before, up = up, steady_up(d['camera'].astype(float), up, sid)
    turn, place, c = into_scene(d['camera'].astype(float), up)
    shift, height, share, seen = stand(place, rest, sid, d['points'].astype(float), d['intrinsics'].astype(float), c, d['contact'])
    place = place + shift[:, None] + [0, height, 0]
    leg = lambda P, u, l, f: np.linalg.norm(P[l] - P[u]) + np.linalg.norm(P[f] - P[l]) + P[f][1]
    size = leg(h.place, *(h.id['Left' + n] for n in ('UpLeg', 'Leg', 'Foot'))) / leg(rest[:, :3, 3], *(sid['Left' + n] for n in ('Leg', 'Shin', 'Foot')))
    middle = np.median(place[:, 0], 0) * [1, 0, 1]
    place = (place - middle) * size
    seen = (seen + [0, height, 0] - middle) * size
    print(f'camera {height:.2f} m up, tilted {np.degrees(np.arcsin(up[2])):.1f} deg; up steady to {wobble:.1f} deg and mended by {np.degrees(np.arccos(np.clip(before @ up, -1, 1))):.1f} from the spins; humanoid is {size:.3f} of the person; placed by the feet in {share:.0%} of frames, by {np.linalg.norm(shift, axis=-1).max():.2f} m at most')

    for s in SIDES:
        turn, gaps = bridge(turn, sid, s, d['points'][:, [sid[s + 'ForeArm'], sid[s + 'Hand']], 2].min(1).astype(float), fps)
        print(f'{s} arm hidden (s):', gaps)
    global FPS
    FPS = fps
    turns = transfer(h, turn, rest, name, a.smooth)
    between_hips = (h.offset[h.id['LeftUpLeg']] + h.offset[h.id['RightUpLeg']]) / 2
    hips = smooth((place[:, sid['LeftLeg']] + place[:, sid['RightLeg']]) / 2, a.smooth) - turns[:, 0] @ between_hips
    k = d['contact']
    front, share, legs, back = leaning(turn, place, sid, k)
    print(f'seen from in front the legs lean {legs:.1f} deg too far forward, the back {back:.1f}; taken out')
    legs, back = np.radians(legs) * share, np.radians(back) * share
    # The upper body, about its own sideways axis.
    axis = np.cross([0, 1., 0], front)
    tip = matrix(np.concatenate([axis * np.sin(-back / 2)[:, None], np.cos(back / 2)[:, None]], -1))
    own = [i for i, b in enumerate(h.names) if not any(x in b for x in ('Leg', 'Foot', 'Toe'))]
    pivot = hips + turns[:, 0] @ between_hips
    turns[:, own] = tip[:, None] @ turns[:, own]
    hips = pivot - turns[:, 0] @ between_hips
    tall = pivot[:, 1:2] - h.place[h.id['LeftFoot'], 1]
    part_of = lambda a, b: np.linalg.norm(place[:, sid[a]] - place[:, sid[b]], axis=-1)
    stretch = np.stack([part_of(s + 'Leg', s + 'Foot') / (part_of(s + 'Leg', s + 'Shin') + part_of(s + 'Shin', s + 'Foot')) for s in SIDES], 1)
    hips = on_the_ground(h, turns, hips, k, fps)
    turns, hips, goals, lift, log = plant(h, turns, hips, k[:, [1, 3]] > .5, seen, (k[:, [0, 2]] > .5) & (k[:, [1, 3]] > .5), smooth(stretch, 3), -front * np.tan(legs)[:, None] * tall, fps)
    print(f'hips moved up or down by {lift.min() * 100:.1f} to {lift.max() * 100:.1f} cm; the feet stand {sum(len(v) for v in log.values())} times')

    turns, phone = hold(h, turns)
    turns = aim(h, turns, hips, phone)
    hh = d['intrinsics'][1, 2] * 2
    look = c @ np.diag([1., -1, -1])
    extras = {'phone': phone, 'camera': {'fov': float(np.degrees(2 * np.arctan(hh / 2 / d['intrinsics'][1, 1]))), 'place': ((np.array([0, height, 0]) - middle) * size).tolist(), 'turn': quat(look[None])[0].tolist()}}
    write(h, a.out, turns, hips, fps, extras=extras)
    print('wrote', a.out, f'{Path(a.out).stat().st_size / 1e6:.1f} MB, {len(turns) / fps:.1f} s')


if __name__ == '__main__':
    main()
