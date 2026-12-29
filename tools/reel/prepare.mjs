/**
 * "Insert my reels": makes a tile for every film and picture in reels/ (works.mjs), in its own true shape, and finds a place for it.
 *   npm run reels                      from reels/
 *   npm run reels -- D:/my-films       from another folder
 *   npm run reels -- --check           only lists the files and their shapes
 *   [--keep]   the tiles stay about where they are; new files take over the places of those that are gone
 *   [--keep --only 5,12]   none but these move, by the numbers that "Labels" shows; --only 0: none at all
 *   [--clean]  also deletes the copies of files that no tile shows any more
 * Each keeps its shape as it is meant to be seen: also where the file stores it squeezed or lying on its side. Films become about
 * 960 x 540 (or 540 x 960) at 30 frames a second with a full picture every 12, so any moment is found quickly. Each also gets a sheet
 * of small pictures, ten a second, which the live page plays instead: two dozen films at once are too much beside the meadow.
 * Writes public/reel/ and its list, reel.json, with every tile's place; what is there and unchanged is kept.
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { constants, setPriority, tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { arrange } from './arrange.mjs'
import { filmLength } from './arrange.mjs'
import { findWorks, isFilm, isPlaceholder } from './works.mjs'

const OUT = 'public/reel', args = process.argv.slice(2), flag = k => args.includes(`--${k}`)
const folder = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--only') ?? 'reels'
mkdirSync(OUT, { recursive: true })
const run = (cmd, args) => new Promise((done, fail) => {
  const p = spawn(cmd, args); let out = '', bad = ''
  try { setPriority(p.pid, constants.priority.PRIORITY_BELOW_NORMAL) } catch {}
  p.stdout.on('data', d => { out += d }); p.stderr.on('data', d => { bad += d })
  p.on('error', fail); p.on('close', c => (c ? fail(new Error(`${cmd} ended with ${c}: ${bad.slice(0, 500)}`)) : done(out)))
})
/** Width / height as it is meant to be seen: a file may say that its pixels are not square, or that it is to be turned. */
async function look(path) {
  const { streams: [s] } = JSON.parse(await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_streams', '-of', 'json', path]))
  if (!s) throw new Error('there is no picture in it')
  const [a, b] = (s.sample_aspect_ratio ?? '1:1').split(':').map(Number), square = !(a && b) || a === b
  const turned = Math.abs(s.side_data_list?.find(d => d.rotation !== undefined)?.rotation ?? 0) % 180 === 90
  const ratio = s.width * (square ? 1 : a / b) / s.height
  return { ratio: turned ? 1 / ratio : ratio, stored: `${s.width} x ${s.height}`, note: [turned && 'stored on its side', !square && 'stored squeezed'].filter(Boolean).join(', ') }
}
const KNOWN = [[21, 9], [2, 1], [16, 9], [16, 10], [3, 2], [4, 3], [5, 4], [1, 1], [4, 5], [3, 4], [2, 3], [9, 16]]
/** The shape in words: 16:9, or as a number if it is none of the usual ones. */
const named = (ratio) => { const k = KNOWN.find(([a, b]) => Math.abs(ratio / (a / b) - 1) < 0.012); return k ? k.join(':') : `${ratio.toFixed(2)}:1` }
/** So many pixels in that shape, both ways even numbers. */
const sized = (pixels, ratio) => { const w = 2 * Math.round(Math.sqrt(pixels * ratio) / 2); return [w, 2 * Math.round(w / ratio / 2)] }
/** Made under another name first, so a half-made file is never taken for a finished one. */
const make = async (name, args) => { if (existsSync(`${OUT}/${name}`)) return; await run('ffmpeg', ['-v', 'error', '-y', ...args, `${OUT}/part-${name}`]); renameSync(`${OUT}/part-${name}`, `${OUT}/${name}`) }

/** An iPhone's HEIC pictures are stored in pieces, which have to be put together before anything else can be done with them. */
const whole = mkdtempSync(join(tmpdir(), 'reel-'))
async function opened(file, i) { if (!/\.hei[cf]$/i.test(file)) return file; const png = join(whole, `${i}.png`); await run('ffmpeg', ['-v', 'error', '-y', '-i', file, png]); return png }

const jobs = findWorks(folder)
console.log(`${jobs.length} in ${folder}:`)
const shapes = await Promise.all(jobs.map(({ file }) => opened(file, jobs.findIndex(j => j.file === file)).then(look).catch(e => ({ wrong: e.message.split('\n')[0].slice(0, 160) }))))
jobs.forEach(({ file, layer }, i) => { const q = shapes[i]; console.log(`${String(i + 1).padStart(4)}  layer ${layer}  ${q.wrong ? `CAN'T BE READ, left out  ` : `${named(q.ratio).padEnd(7)} ${q.stored.padEnd(12)} `}${basename(file)}${q.wrong ? `  (${q.wrong})` : ''}${q.note ? `  (${q.note})` : ''}`) })
if (shapes.some(q => q.wrong)) process.exitCode = 1
if (flag('check')) { rmSync(whole, { recursive: true, force: true }); process.exit() }
const list = new Array(jobs.length)
async function prepare({ file, project, layer, big, clear, near, from = 0, seconds = 1e4, start }, i) {
  if (shapes[i].wrong) return
  const path = await opened(file, i), clip = isFilm(file), [w, h] = sized(clip ? 518400 : 1200000, shapes[i].ratio)
  // Named after what is in it, so a changed file or part gives a new one.
  const id = (isPlaceholder(file) ? 'placeholder-' : '') + createHash('sha1').update([file, statSync(file).size, from, seconds, w, h, 2].join()).digest('hex').slice(0, 10)
  /** What was made has to have the shape the work is meant to be seen in. */
  const same = async (made) => { const { ratio } = await look(`${OUT}/${made}`); if (Math.abs(ratio / shapes[i].ratio - 1) > 0.01) throw new Error(`its copy is ${ratio.toFixed(3)} wide to 1 high, not ${shapes[i].ratio.toFixed(3)}`) }
  if (!clip) {
    await make(`${id}.webp`, ['-i', path, '-frames:v', '1', '-vf', `scale=${w}:${h}:flags=lanczos,setsar=1`, '-quality', '92'])
    await same(`${id}.webp`)
    list[i] = { file: `${id}.webp`, project, layer, big, clear, near, ratio: w / h, seconds: 0 }
    return
  }
  await make(`${id}.mp4`, ['-ss', String(from), '-t', String(seconds), '-i', file, '-an', '-vf', `scale=${w}:${h}:flags=lanczos,setsar=1,fps=30,format=yuv420p`,
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-g', '12', '-bf', '0', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart'])
  await same(`${id}.mp4`)
  const real = Number(await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', `${OUT}/${id}.mp4`]))
  // The sheet: about 2048 wide, however the small pictures are shaped.
  const [sw, sh] = sized(36864, w / h), across = Math.floor(2048 / sw), count = Math.ceil(real * 10 - 0.01)
  await make(`${id}-sheet.webp`, ['-i', `${OUT}/${id}.mp4`, '-vf', `fps=10,scale=${sw}:${sh}:flags=lanczos,tile=${across}x${Math.ceil(count / across)}`, '-frames:v', '1', '-quality', '84'])
  list[i] = { file: `${id}.mp4`, project, layer, big, clear, near, start, ratio: w / h, seconds: Math.floor(real * 30) / 30, sheet: `${id}-sheet.webp`, across, count }
}
const queue = jobs.map((job, i) => () => prepare(job, i).catch(() => prepare(job, i)).catch((e) => { console.log('LEFT OUT:', job.file, e.message); process.exitCode = 1 }))
await Promise.all(Array.from({ length: 5 }, async () => { while (queue.length) await queue.shift()() }))
rmSync(whole, { recursive: true, force: true })
const made = list.filter(Boolean), numbers = jobs.map((_, i) => i + 1).filter((_, i) => list[i])
if (!made.length) throw new Error('None of them can be shown.')
console.log(`Every tile has its work's own shape. Finding places for them, a minute or more...`)
const before = flag('keep') ? JSON.parse(readFileSync(`${OUT}/reel.json`)) : null
/** Each work's place from before. A new one gets that of the line it stands on now, or else of a work that is gone, of its own project if there is one. */
const places = before && new Array(made.length), free = new Set(before)
if (before) for (const fits of [(w, i) => before[i]?.file === w.file && before[i], w => [...free].find(b => b.file === w.file), (w, i) => before.length === made.length && before[i], w => [...free].find(b => b.project === w.project), () => [...free][0]]) {
  made.forEach((w, i) => { const b = !places[i] && fits(w, i); if (b && free.has(b)) { places[i] = b; free.delete(b) } })
}
if (places && [...places].some(p => !p)) throw new Error('There are more works than places: run it without --keep.')
const only = flag('only') ? args[args.indexOf('--only') + 1].split(',').map(n => numbers.indexOf(+n)).filter(i => i >= 0) : null
const works = await arrange(made, { only, start: places?.map(w => [w.x, w.y, w.w / Math.sqrt(w.ratio), w.pull * filmLength()]) }), keep = new Set(works.flatMap(w => [w.file, w.sheet]))
// Files that no tile shows any more stay, as they may be open in a video editor or used by its project; `--clean` takes them away.
const unused = readdirSync(OUT).filter(f => /^(part-)?(placeholder-)?[0-9a-f]{10}(-sheet)?\.(mp4|webp)$/.test(f) && !keep.has(f))
if (flag('clean')) for (const f of unused) rmSync(`${OUT}/${f}`)
else if (unused.length) console.log(`${unused.length} copies in ${OUT} are no longer shown; --clean deletes them`)
writeFileSync(`${OUT}/reel.json`, JSON.stringify(works, null, 1))
/** What labels.js writes on the tiles: the number, the layer's folder, the file, and which part of it. */
writeFileSync(`${OUT}/names.json`, JSON.stringify(numbers.map((number) => { const { file, project, from = 0, seconds } = jobs[number - 1]; return { number, project: project.toUpperCase(), name: basename(file), part: seconds ? `${from}-${+(from + seconds).toFixed(1)} s` : '' } }), null, 1))
console.log(`${works.length} tiles: ${works.filter(w => w.seconds).length} films, ${works.filter(w => !w.seconds).length} pictures; ${works.filter(w => w.ratio > 1).length} wide, ${works.filter(w => w.ratio <= 1).length} upright or square. See them:   npm run dev`)
