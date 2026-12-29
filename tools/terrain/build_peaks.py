"""
Bakes the far mountains (src/peaks.js) from real elevation data: the Kitzbuehel Alps in Tyrol, green mountains with
forest on their flanks and pasture to their summits, seen from a high valley south of Kelchsau. Their cover is green
only: forest, pasture and dwarf pine, no rock and no snow.

Source: AWS Terrain Tiles, 1 arc-second "skadi" tiles N47E011 and N47E012 (https://registry.opendata.aws/terrain-tiles),
made from EU-DEM (Copernicus), SRTM (USGS) and, in Austria, the DGM Oesterreich. The credit line to show is in
CREDITS.md. The rock detail (a faint relief on the slopes) is Poly Haven's "Cliff Side" (CC0).

Needs numpy and Pillow. With the unzipped tiles (N47E011.hgt, N47E012.hgt) and the texture's 1k JPGs (cliff_side_diff.jpg,
cliff_side_nor.jpg, the GL normals) in one folder:
  python tools/terrain/build_peaks.py FOLDER
Writes to public/hills (or the folder PEAKS_OUT names): peaks.bin (the mesh's heights and cover), peaks_detail.png
(normals and cover, finer) and peaks_rock.png (the rock detail).

For other mountains change TILES, LAT_TOP, LON_LEFT, VIEW (where the figure stands), HERO (a summit to turn the map by) and
TREE_LINE; then find the best side of them with SHOT.azimuth in src/shot.js.

Everything is in a polar grid round the figure. Columns go round by the angle off the bake's own middle line, closest
together there (`density`): SHOT.azimuth says which of them stands behind the figure. Rows go out from 0.8 to 16 km, evenly in
log distance.
"""
import math
import os
import struct
import sys

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.environ.get('PEAKS_OUT') or os.path.join(HERE, '..', '..', 'public', 'hills')

# The tiles, side by side west to east, and the north-west corner they make (degrees).
TILES = ('N47E011', 'N47E012')
LAT_TOP, LON_LEFT = 48, 11
# Where the figure stands: in a high valley south of Kelchsau (1579 m), 3.6 km north-north-east of the hero.
VIEW = (47.314, 12.004)
# The hero's summit in the data (2440 m), and how far off the line behind the figure it stands (degrees; + is to
# the right of the figure seen from the camera, as src/peaks.js measures it).
HERO = (47.28389, 11.98528)
HERO_OFF = 7.0
# The tree line (metres above the sea): spruce up to it, pasture and dwarf pine above.
TREE_LINE = 1850
# Which way the bake's middle line runs: away from here (x and z).
HOME = (3.2 / math.hypot(3.2, 6), 6 / math.hypot(3.2, 6))

R_MIN, R_MAX = 800.0, 16000.0
MESH_COLS, MESH_ROWS = 1000, 132  # (and 7 rows more, round the hero summit)
TEX_W, TEX_H = 2048, 512
# The bin's layout; src/peaks.js reads the same.
MAGIC, VERSION = 0x50454B53, 3

N = 3601
MY = 110950.0


def load(folder):
    tiles = [np.fromfile(os.path.join(folder, f'{t}.hgt'), '>i2').reshape(N, N).astype(np.float32) for t in TILES]
    h = np.hstack([tiles[0]] + [t[:, 1:] for t in tiles[1:]])  # rows north to south, columns west to east, 1 arc-second apart
    h[h < -1000] = np.nan
    # Any hole filled from round it.
    while np.isnan(h).any():
        k = np.isnan(h)
        p = np.pad(h, 1, mode='edge')
        near = np.nanmean(np.stack([p[:-2, 1:-1], p[2:, 1:-1], p[1:-1, :-2], p[1:-1, 2:]]), axis=0)
        h[k] = near[k]
    return h


def sample(grid, rows, cols):
    """Bilinear, at fractional row and column."""
    r0 = np.clip(np.floor(rows).astype(int), 0, grid.shape[0] - 2)
    c0 = np.clip(np.floor(cols).astype(int), 0, grid.shape[1] - 2)
    fr = rows - r0
    fc = cols - c0
    return (grid[r0, c0] * (1 - fr) * (1 - fc) + grid[r0 + 1, c0] * fr * (1 - fc)
            + grid[r0, c0 + 1] * (1 - fr) * fc + grid[r0 + 1, c0 + 1] * fr * fc)


def ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def density(off):
    """How close together the columns are, by the angle off the line behind the figure (degrees)."""
    o = np.abs(off)
    return 0.2 + 0.2 * (1 - ss(95, 110, o)) + 0.6 * (1 - ss(40, 55, o))


def offsets(count):
    """`count` angles off the line behind, from -180 to 180, evenly in `density`'s measure (U, 0 to 1)."""
    fine = np.linspace(-180, 180, 36001)
    d = density(fine)
    cum = np.concatenate([[0], np.cumsum((d[1:] + d[:-1]) / 2)])
    cum /= cum[-1]
    return np.interp(np.linspace(0, 1, count), cum, fine)


def radii(count):
    """The mesh's rows: in log distance, thinned near the figure (held low, mostly hidden) for more further out."""
    return R_MIN * (R_MAX / R_MIN) ** (np.linspace(0, 1, count) ** 0.6)


def main(folder):
    h = load(folder)
    lat0 = VIEW[0]
    mx = 111320 * math.cos(math.radians(lat0))
    vr, vc = (LAT_TOP - VIEW[0]) * 3600, (VIEW[1] - LON_LEFT) * 3600
    ground = float(sample(h, np.array([vr]), np.array([vc]))[0])

    # The slope and hollows of the land itself, on its own grid (metres): for the snow in the gullies.
    dy, dx = MY / 3600, mx / 3600
    gy, gx = np.gradient(h, dy, dx)
    soft = h.copy()
    for _ in range(4):
        soft = (np.roll(soft, 1, 0) + np.roll(soft, -1, 0) + np.roll(soft, 1, 1) + np.roll(soft, -1, 1) + 4 * soft) / 8
    hollow = (np.roll(soft, 1, 0) + np.roll(soft, -1, 0) + np.roll(soft, 1, 1) + np.roll(soft, -1, 1) - 4 * soft) / (dx * dy)
    # And the land's broad shape, some 300 m across: its ridges and its valleys, for the page's shading.
    broad = soft.copy()
    for _ in range(40):
        broad = (np.roll(broad, 1, 0) + np.roll(broad, -1, 0) + np.roll(broad, 1, 1) + np.roll(broad, -1, 1) + 4 * broad) / 8
    valley = (np.roll(broad, 4, 0) + np.roll(broad, -4, 0) + np.roll(broad, 4, 1) + np.roll(broad, -4, 1) - 4 * broad) / (16 * dx * dy)

    # World directions: the line behind the figure is -HOME; offsets turn from it (to the right seen from home).
    bx, bz = -HOME[0], -HOME[1]

    def world_dir(off):
        a = np.radians(off)
        # Seen from the camera, looking along -HOME, its right is (-bz, bx) turned: x right of the view.
        rx, rz = -bz, bx
        return np.cos(a) * bx + np.sin(a) * rx, np.cos(a) * bz + np.sin(a) * rz

    # The map turned so the hero lies HERO_OFF off the line behind. Map east is world x, north is world -z, then
    # turned about the vertical by `turn`.
    he = (HERO[1] - VIEW[1]) * mx
    hn = (HERO[0] - VIEW[0]) * MY
    hx, hz = world_dir(np.array([HERO_OFF]))
    turn = math.atan2(hz[0], hx[0]) - math.atan2(-hn, he)

    def land(off, r):
        """The land's height over the figure's ground (metres, the earth's curve taken off), and its altitude."""
        wx, wz = world_dir(off)
        a = np.arctan2(wz, wx) - turn
        east, north = np.cos(a), -np.sin(a)
        rows = (LAT_TOP - (VIEW[0] + north * r / MY)) * 3600
        cols = (VIEW[1] + east * r / mx - LON_LEFT) * 3600
        alt = sample(h, rows, cols)
        rel = alt - ground - r * r / (2 * 6371000) * 0.87
        return rel, alt, rows, cols

    # Rolling relief for the forested slope behind the hills (`held`), fixed to the map: knolls and ridges 200 to
    # 600 m across, so it is never a smooth, evenly lit plain. -1 to 1.
    rng_relief = np.random.default_rng(11)
    span = 2 * R_MAX + 400
    cell = 40.0
    size = int(span / cell)
    relief = np.zeros((size, size), np.float32)
    for wave, weight in ((600, 0.55), (300, 0.3), (150, 0.15)):
        g = rng_relief.random((int(span / wave) + 3, int(span / wave) + 3)).astype(np.float32)
        relief += weight * np.asarray(Image.fromarray(g).resize((size, size), Image.BICUBIC))
    relief = (relief - relief.mean()) / (relief.std() * 2.2)

    def relief_at(x, z):
        return sample(relief, (z + span / 2) / cell, (x + span / 2) / cell)

    def held(rel, r, x, z):
        """The near land held low, so the valley's own walls don't wall the range off: under 2 degrees at 0.8 km,
        5 by 2.5 km, free from 3.3 km (the hero stands at 3.6 km); and not under a slope rising from 2 degrees at
        0.8 km to 5.5 by 2.8 km, with knolls and spurs (gone by 3.6 km): it faces the camera, right behind the
        hills: never a drop to the real valley, nor a flat."""
        ang = np.degrees(np.arctan2(rel, r))
        top = 2.0 + 3.0 * ss(800, 2500, r)
        k = 1.5
        d = np.maximum(k - np.abs(ang - top), 0) / k
        capped = np.minimum(ang, top) - d * d * k * 0.25
        ang2 = capped + (ang - capped) * ss(2300, 3300, r)
        # Its near edge dips a degree under the horizon, behind the hills, so no strip of their far ground shows under it.
        floor = (-1.0 + 3.5 * ss(800, 1400, r) + 3.0 * ss(1000, 2800, r) + 1.6 * relief_at(x, z) * ss(600, 1800, r)) * (1 - ss(2800, 3600, r))
        ang2 = np.maximum(ang2, floor)
        ang2 = floor + (ang2 - floor) * ss(800, 1400, r)
        return np.tan(np.radians(ang2)) * r

    # The fine grid, for the detail texture: positions in world metres.
    toff = offsets(TEX_W + 1)[:-1] + 180 / TEX_W * 0  # texel columns' left edges; centres below
    tu = (np.arange(TEX_W) + 0.5) / TEX_W
    fine = np.linspace(-180, 180, 36001)
    d = density(fine)
    cum = np.concatenate([[0], np.cumsum((d[1:] + d[:-1]) / 2)])
    cum /= cum[-1]
    toff = np.interp(tu, cum, fine)
    tr = R_MIN * (R_MAX / R_MIN) ** ((np.arange(TEX_H) + 0.5) / TEX_H)
    OFF, R = np.meshgrid(toff, tr)
    rel, alt, rows, cols = land(OFF, R)
    free = rel
    wx, wz = world_dir(OFF)
    rel = held(rel, R, wx * R, wz * R)
    # Where the near land is held down, its cover goes by the height it is drawn at, not its real one; where it is
    # lifted (over the real valley), it is the forested slope.
    lifted = ss(5, 40, rel - free)
    alt = alt + np.minimum(rel - free, 0) - 400 * lifted
    wx, wz = world_dir(OFF)
    P = np.stack([wx * R, rel, wz * R], -1)
    # Normals from the grid: across (u) and out (v), wrapping round.
    du = np.roll(P, -1, 1) - np.roll(P, 1, 1)
    dv = np.zeros_like(P)
    dv[1:-1] = P[2:] - P[:-2]
    dv[0] = P[1] - P[0]
    dv[-1] = P[-1] - P[-2]
    n = np.cross(dv, du)
    n *= np.sign(n[..., 1:2]) + (n[..., 1:2] == 0)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    slope = np.degrees(np.arccos(np.clip(n[..., 1], -1, 1)))
    hol = sample(hollow, rows, cols)

    rng = np.random.default_rng(7)

    def noise(scale_px, shape):
        g = rng.random((shape[0] // scale_px + 3, shape[1] // scale_px + 3)).astype(np.float32)
        im = Image.fromarray(g).resize((shape[1] + scale_px * 3, shape[0] + scale_px * 3), Image.BICUBIC)
        return np.asarray(im)[:shape[0], :shape[1]]

    def cover_of(alt, slope, hol, wobble, patches, r, rag):
        """0 forest, 85 pasture (the scale's 170 rock and 255 snow are never used: a green range). Dwarf pine
        and alpine rose on the steep ground above the trees come out between, about 60."""
        # The tree line wanders: broadly (wobble), and raggedly over a few texels (rag), so its edge is tongues,
        # bays and lone groups of trees, never an altitude's smooth contour (which read as camouflage blobs).
        a = alt + (wobble - 0.5) * 120 + (rag - 0.5) * 220
        gully = ss(0.0, 0.004, hol)
        ridge = ss(0.0, 0.004, -hol)
        # Spruce up to the tree line, higher in the gullies' shelter, lower on the open ridges and shoulders.
        line = TREE_LINE + 200 * gully - 200 * ridge
        forest = 1 - ss(line - 80, line + 80, a)
        # The almen: clearings below it on the gentler ground, in broad patches (a few hundred metres), as the farms
        # keep them; none on the held land in front (the page lays its own meadow there).
        clearing = (1 - ss(16, 26, slope)) * ss(0.55, 0.72, patches) * ss(2400, 3200, r)
        forest = forest * (1 - clearing)
        # Above the trees, the steep faces in dwarf pine (darker), the rest pasture to the summits.
        shrub = ss(32, 42, slope) * (1 - forest)
        c = 85 * (1 - forest) - 25 * shrub
        return c

    wob = noise(12, OFF.shape)
    pat = noise(24, OFF.shape)
    rag = noise(5, OFF.shape) * 0.6 + noise(2, OFF.shape) * 0.4
    cover = cover_of(alt, slope, hol, wob, pat, R, rag)
    # How hollow (above 0.5) or ridged (below) the land is there, gullies and broad valleys together: the page
    # darkens the hollows (less sky reaches them) and lights the ridges, so the range reads in depth. Kept off 0
    # and 255 in the alpha, so no decoder takes a texel for clear.
    curve = np.clip(0.5 + 0.6 * np.tanh(hol / 0.004) * 0.5 + 0.4 * np.tanh(sample(valley, rows, cols) / 0.0012) * 0.5, 0, 1)
    tex = np.stack([(n[..., 0] * 0.5 + 0.5) * 255, (n[..., 2] * 0.5 + 0.5) * 255, cover, 20 + 215 * curve], -1)
    # Row 0 is the near edge; the image's top row is v = 0 (three flips it: flipY false on the page).
    Image.fromarray(np.clip(np.round(tex), 0, 255).astype(np.uint8), 'RGBA').save(os.path.join(OUT, 'peaks_detail.png'), optimize=True)
    print('curve', [round(float(q), 3) for q in np.percentile(curve, [5, 25, 50, 75, 95])])

    # The mesh's grid: heights in decimetres, and cover, sampled from the same land.
    moff = offsets(MESH_COLS)
    mr = radii(MESH_ROWS)
    # A point of the mesh right on the hero summit, and rows closer round it, so it comes to its point.
    k = int(np.argmin(np.abs(moff - HERO_OFF)))
    moff[k] = HERO_OFF
    top_r = math.hypot(he, hn)
    extra = top_r + np.array([-330, -220, -110, 0, 110, 220, 330], dtype=float)
    mr = np.unique(np.concatenate([mr[np.abs(mr - top_r) > 60], extra]))
    MO, MR = np.meshgrid(moff, mr)
    mrel, malt, mrows, mcols = land(MO, MR)
    mx_, mz_ = world_dir(MO)
    mrel = held(mrel, MR, mx_ * MR, mz_ * MR)
    # Cover at the mesh's points, from the texture (bilinear), for its colours and the hooks.
    mu = np.interp(MO, toff, np.arange(TEX_W))
    mv = np.log(MR / R_MIN) / np.log(R_MAX / R_MIN) * TEX_H - 0.5
    mcover = sample(np.pad(cover, ((0, 0), (0, 1)), mode='wrap'), np.clip(mv, 0, TEX_H - 1), np.clip(mu, 0, TEX_W))
    with open(os.path.join(OUT, 'peaks.bin'), 'wb') as f:
        f.write(struct.pack('<6I4f', MAGIC, VERSION, MESH_COLS, len(mr), TEX_W, TEX_H, R_MIN, R_MAX, ground, HERO_OFF))
        f.write(moff.astype('<f4').tobytes())
        f.write(mr.astype('<f4').tobytes())
        f.write(np.clip(np.round(mrel * 10), -32767, 32767).astype('<i2').tobytes())
        f.write(np.clip(np.round(mcover), 0, 255).astype(np.uint8).tobytes())

    # The rock detail: the cliff's normals (x, y) and brightness about its middle, 512 square, tiling.
    folder_tex = folder
    diff = Image.open(os.path.join(folder_tex, 'cliff_side_diff.jpg')).convert('L').resize((512, 512), Image.LANCZOS)
    nor = Image.open(os.path.join(folder_tex, 'cliff_side_nor.jpg')).convert('RGB').resize((512, 512), Image.LANCZOS)
    lum = np.asarray(diff).astype(np.float32)
    lum = np.clip((lum - lum.mean()) / (lum.std() * 3) + 0.5, 0, 1) * 255
    nn = np.asarray(nor).astype(np.float32)
    rock = np.stack([nn[..., 0], nn[..., 1], lum], -1)
    Image.fromarray(np.round(rock).astype(np.uint8), 'RGB').save(os.path.join(OUT, 'peaks_rock.png'), optimize=True)

    print('ground', round(ground), 'm; turn', round(math.degrees(turn), 1))
    print('pasture', round(float((cover > 64).mean()) * 100, 1), '% dwarf pine', round(float(((cover > 21) & (cover <= 64)).mean()) * 100, 1),
          '% forest', round(float((cover <= 21).mean()) * 100, 1), '%')
    for name in ['peaks.bin', 'peaks_detail.png', 'peaks_rock.png']:
        print(name, os.path.getsize(os.path.join(OUT, name)))


if __name__ == '__main__':
    main(sys.argv[1])
