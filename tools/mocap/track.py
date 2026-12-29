"""
Follows the person in a recording (one person, still camera) and saves how every joint turns and moves.
Runs on this machine only, with NVIDIA's GEM-X (github.com/NVlabs/GEM-X, model under the NVIDIA Open Model
License, commercial use allowed). GEM-X's own person detector is left out: it was trained on Human-Art, whose
terms are not clear for commercial work. The person is found from the body keypoints instead.

  python tools/mocap/track.py RECORDING.mp4 OUT.npz --gemx DIR [--start 0] [--duration 60]
It is what `npm run mocap` runs, with the GEM-X that `npm run mocap:setup` gets.
"""
import argparse, os, sys, time
from pathlib import Path

import numpy as np
import torch

ap = argparse.ArgumentParser()
ap.add_argument('video'); ap.add_argument('out')
ap.add_argument('--gemx', required=True)
ap.add_argument('--start', type=float, default=0)
ap.add_argument('--duration', type=float, default=60)
ap.add_argument('--focal', type=float, help='focal length in pixels, when known')
a = ap.parse_args()
root = Path(a.gemx).resolve()
sys.path.insert(0, str(root))
os.environ.setdefault('TORCH_ALLOW_TF32_CUBLAS_OVERRIDE', '0')
if os.name == 'nt':
    import ctypes
    ctypes.windll.kernel32.SetPriorityClass(ctypes.windll.kernel32.GetCurrentProcess(), 0x4000)  # below normal

from gem.common.detectors.tracks import TrackResult, smooth_boxes, square_crops
from gem.common.pose2d import load_native77_detector
from gem.common.soma import SomaFixedGs1BodyAdapter, SomaRuntimeConfig
from gem.inference import body_video
from gem.inference.postprocess import postprocess_motion_result
from gem.motion.postprocess.api import ieee_geometry

DEVICE = 'cuda'
t0 = time.time()
say = lambda m: print(f'[{time.time() - t0:5.0f}s] {m}', flush=True)

config = body_video.load_body_video_config(root / 'docs/configs/body_video_native77.yaml')
config['camera'] = {'mode': 'static'}
config['pose']['batch_size'] = 8
config['observations']['batch_size'] = 16


def find_person(frames, _detector, every=5, **_):
    """The person's box in every frame, from the keypoints of every fifth: first in the whole picture, then closer."""
    o = config['observations']
    seer = load_native77_detector(o['checkpoint'], release_id=o['release_id'], device=DEVICE, batch_size=o['batch_size'])
    ids = list(range(0, len(frames), every))
    if ids[-1] != len(frames) - 1:
        ids.append(len(frames) - 1)
    crop = torch.tensor([[frames.width / 2, frames.height / 2, max(frames.height, frames.width / .75)]]).repeat(len(ids), 1)
    for _round in range(2):
        found = []
        for i in range(0, len(ids), o['batch_size']):
            found.append(seer.predict([frames[j] for j in ids[i:i + o['batch_size']]], crop[i:i + o['batch_size']]))
        k = torch.cat(found).numpy()
        box, last = np.zeros((len(ids), 4), np.float32), None
        for n, p in enumerate(k):
            good = p[p[:, 2] > .3]
            if len(good) >= 20:
                last = np.r_[good[:, :2].min(0), good[:, :2].max(0)]
                pad = .04 * (last[3] - last[1])
                last = last + np.array([-pad, -pad, pad, pad])
            if last is None:
                raise SystemExit('No person found at the start of the recording')
            box[n] = last
        crop = torch.from_numpy(square_crops(box, 1.25).astype(np.float32))
    del seer
    torch.cuda.empty_cache()
    whole = np.arange(len(frames))
    box = np.stack([np.interp(whole, ids, box[:, c]) for c in range(4)], 1).astype(np.float32)
    box[:, [0, 2]] = box[:, [0, 2]].clip(0, frames.width - 1)
    box[:, [1, 3]] = box[:, [1, 3]].clip(0, frames.height - 1)
    none = [np.zeros((0, 4), np.float32)] * len(whole)
    return TrackResult(whole, box, square_crops(smooth_boxes(box), 1.2).astype(np.float32), np.ones(len(whole), np.int32),
                       np.isin(whole, ids), (0, len(whole) - 1), [b[None] for b in box], none, [b[None] for b in box],
                       [np.ones(1, np.float32)] * len(whole), ['keypoints'] * len(whole))


body_video.YOLOXONNX = lambda *_, **__: None
body_video.detect_track = find_person

if a.focal:
    import cv2
    v = cv2.VideoCapture(a.video); w, h = v.get(3), v.get(4); v.release()
    config['camera']['intrinsics'] = [[a.focal, 0, w / 2], [0, a.focal, h / 2], [0, 0, 1]]

result = body_video.run_body_video(a.video, config, device=DEVICE, start=a.start, duration=a.duration, progress=say)
torch.cuda.empty_cache()
say('Settling the feet on the floor')
assets = root / 'assets/soma'
settled = postprocess_motion_result(result, soma_assets=str(assets), device=DEVICE)

say('Working out the joints')
body = SomaFixedGs1BodyAdapter(SomaRuntimeConfig(data_root=str(assets), device=DEVICE, lod='xlo', mode='warp', apply_correctives=False,
                                                 enable_procedural_transforms=True, procedural_reference='runtime'))


@torch.inference_mode()
def joints(params):
    with ieee_geometry():
        o = body(**{k: params[k].to(DEVICE).float() for k in ('global_orient', 'body_pose', 'identity_coeffs', 'scale_params', 'transl')},
                 return_joints_only=True)
    return o['transforms'][0, :, 1:].cpu().numpy()  # frames, 77 joints, 4x4


raw = settled['raw_predictions']
still = {k: v.clone() for k, v in raw['pred_soma_params_global'].items()}
for k in ('global_orient', 'body_pose', 'transl'):
    still[k] = torch.zeros_like(still[k])
from gem.motion.frontend.joint_sets import SOMA77_JOINT_NAMES
np.savez_compressed(
    a.out, fps=30., start=a.start, names=np.array(SOMA77_JOINT_NAMES),
    rest=joints({k: v[:, :2] for k, v in still.items()})[0],
    camera=joints(raw['pred_soma_params_incam']), world=joints(raw['pred_soma_params_global']),
    settled=joints(settled['pred_soma_params_global']), contact=torch.sigmoid(result['static_conf_logits'][0].float()).numpy(),
    points=result['conditions']['kp2d_native77'][0].numpy(), intrinsics=result['conditions']['K_fullimg'][0, 0].numpy(),
    boxes=result['tracking']['boxes_xyxy'],
)
say(f"Saved {a.out}; GPU memory at most {torch.cuda.max_memory_allocated() / 2**30:.1f} GB")
print({k: v for k, v in settled['postprocessing'].items() if k in ('raw', 'postprocessed', 'max_global_translation_change_m')})
