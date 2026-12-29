/**
 * Once, before the first `npm run mocap`: gets NVIDIA's GEM-X, which follows a person in a video, with its models.
 *   npm run mocap:setup                     to ../GEM-X, beside this folder
 *   npm run mocap:setup -- --gemx DIR       somewhere else (or set GEMX to that folder, then `npm run mocap` finds it too)
 * About 12 GB. Needs an NVIDIA card, git and uv (docs.astral.sh/uv). Run it again if it stops: it goes on where it was.
 * GEM-X is Apache-2.0, its models are under the NVIDIA Open Model License: https://huggingface.co/nvidia/GEM-X
 */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { gemx, pythonOf } from './gemx.mjs'

/** The version this was made with. */
const COMMIT = '4aef1452e5'
const MODELS = ['body_config.json', 'body_s240000.ckpt', 'vitpose.pth', 'motion_native77_e774_s292175.ckpt', 'motion_stats_raw.npz']
const BODY = ['SOMA_neutral.npz', 'SOMA_template_rig.usda', 'SOMA_procedural_transforms.json']

const dir = gemx()
const run = (cmd, args, cwd = dir) => {
  console.log(`\n> ${cmd} ${args.join(' ')}`)
  const { status, error } = spawnSync(cmd, args, { cwd, stdio: 'inherit' })
  if (error?.code === 'ENOENT') { console.error(`${cmd} is not installed.${cmd === 'uv' ? ' Get it from https://docs.astral.sh/uv' : ''}`); process.exit(1) }
  if (status) { console.error(`\nThis step did not work. Run the command again to go on from here.`); process.exit(1) }
}
// Said before anything is downloaded. The driver of every NVIDIA card brings nvidia-smi along.
if (spawnSync('nvidia-smi', ['-L'], { stdio: 'ignore' }).status !== 0) {
  console.error('CAUTION: GEM-X works only with an NVIDIA graphics card, and none was found here (nvidia-smi does not answer).\nIf there is one, install its driver first. If not, see step 2 in the README for what you can do without it.')
  process.exit(1)
}
console.log(`GEM-X goes to ${dir}`)
if (!existsSync(join(dir, '.git'))) run('git', ['clone', 'https://github.com/NVlabs/GEM-X.git', dir], process.cwd())
run('git', ['checkout', '--quiet', COMMIT])
const python = pythonOf(dir)
if (!existsSync(python)) run('uv', ['venv', '.venv', '--python', '3.12'])
run('uv', ['pip', 'install', '--python', python, '--torch-backend', 'auto', 'torch>=2.10,<3', 'torchvision'])
run('uv', ['pip', 'install', '--python', python, '-e', '.', 'huggingface_hub'])
const get = (repo, files, to, more = []) => run(python, ['-c', 'import sys\nfrom huggingface_hub.cli.hf import main\nsys.argv[0] = "hf"\nmain()', 'download', repo, ...files, '--local-dir', to, ...more])
get('nvidia/SOMA-X', BODY, 'assets/soma', ['--revision', 'v0.3.3'])
get('nvidia/GEM-X', MODELS, 'weights')
run(python, ['-c', 'import torch, sys; ok = torch.cuda.is_available(); print("PyTorch", torch.__version__, torch.cuda.get_device_name() if ok else "sees no NVIDIA card"); sys.exit(not ok)'])
console.log('\nReady. Now:  npm run mocap -- your-video.mp4')
