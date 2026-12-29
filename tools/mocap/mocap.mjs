/**
 * "Track my body and rig the model": a video of a person becomes the character's movement.
 *   npm run mocap -- my-video.mp4                          tracks it (about 20 minutes for a minute), then rigs the character
 *   npm run mocap -- my-video.mp4 --from 5 --until 25      ... and films that part, in seconds of the video
 *   npm run mocap -- mocap/my-video.npz --from 8 --until 28     a video that is tracked already: only rigs, in a few seconds
 *   [--start 0] [--duration 60]   the part of the video to track   [--focal 1500]   the lens in pixels, if known   [--gemx DIR]
 *   [--check]   also writes renders/check.mp4: the video and the character side by side
 * Tracking needs `npm run mocap:setup` once. Without --from and --until the film is the last 20 seconds.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { basename, extname } from 'node:path'
import { CUT } from '../../src/cut.js'
import { gemx, pythonOf } from './gemx.mjs'
import { CHARACTER, rig, setCut } from './rig.mjs'

const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(`--${k}`); return i < 0 ? d : args[i + 1] }
const stop = (why) => { console.error(why); process.exit(1) }
const input = args[0]
if (!input || input.startsWith('--')) stop('Which video?   npm run mocap -- my-video.mp4')
if (!existsSync(input)) stop(`There is no file ${input}`)
if (!existsSync(CHARACTER)) stop('There is no character yet. First:   npm run character -- character.fbx')

let track = input.replaceAll('\\', '/')
const fresh = extname(input).toLowerCase() !== '.npz'
if (fresh) {
  const python = pythonOf(gemx())
  if (!existsSync(python)) stop(`GEM-X, which does the tracking, is not in ${gemx()}. Once:   npm run mocap:setup`)
  const probe = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_streams', '-show_format', '-of', 'json', input])
  if (probe.error || probe.status) stop('ffprobe could not read the video. Is ffmpeg installed, and is this a video?')
  const { streams: [s], format } = JSON.parse(probe.stdout), turned = Math.abs(s.side_data_list?.find(d => d.rotation !== undefined)?.rotation ?? 0) % 180 === 90
  const [w, h] = turned ? [s.height, s.width] : [s.width, s.height], seconds = Number(format.duration), duration = Number(opt('duration', 60))
  console.log(`${basename(input)}: ${w} x ${h}, ${seconds.toFixed(1)} s`)
  if (w > h) console.log('It is wide. Upright (9:16) is better: the person is larger in it, so the tracking is finer.')
  if (seconds - Number(opt('start', 0)) > duration + 1) console.log(`Only ${duration} s of it are tracked; --start and --duration choose which.`)
  mkdirSync('mocap', { recursive: true })
  track = `mocap/${basename(input, extname(input))}.npz`
  const { status } = spawnSync(python, ['-u', 'tools/mocap/track.py', input, track, '--gemx', gemx(), '--start', opt('start', '0'), '--duration', String(duration), ...(opt('focal') ? ['--focal', opt('focal')] : [])], { stdio: 'inherit' })
  if (status) stop('The tracking did not work: see above.')
}
const length = rig(track)
// A track that is rigged again keeps its part, a new one gets its last 20 seconds; what is asked for comes first.
const same = !fresh && track === CUT.track, round = v => Number(v.toFixed(2))
const until = round(Math.min(length, Number(opt('until', same ? CUT.until : length)))), from = round(Math.max(0, Number(opt('from', same ? CUT.from : until - 20))))
if (!(until - from >= 1)) stop(`From ${from} to ${until} s is no film: the recording is ${length.toFixed(1)} s long.`)
setCut({ track, from, until })
console.log(`\nThe film shows ${from} to ${until} s of the recording. For another part:   npm run mocap -- ${track} --from A --until B`)
if (Math.abs((until - from) - (CUT.until - CUT.from)) > 0.05) console.log('The film has another length now, so the tiles need new moments:   npm run reels')
if (args.includes('--check') && fresh) {
  mkdirSync('renders', { recursive: true })
  spawnSync(process.execPath, ['tools/mocap/beside.mjs', input, 'renders/check.mp4', '--start', opt('start', '0')], { stdio: 'inherit' })
}
console.log('See it:   npm run dev')
