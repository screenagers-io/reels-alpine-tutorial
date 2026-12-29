/**
 * Pictures and the film.
 *   npm run still -- [--at 9] [--time night] [--name still] [--size 1920x1080] [--samples 48] [--query "azimuth=-50"]
 *   npm run film -- [--time night] [--out renders/film] [--seconds 10] [--first 306] [--samples 32] [--size 1920x1080] [--fps 30]
 * --time is day-to-night (the default: the light changes during the film), day or night. A film becomes numbered PNGs in its
 * folder, and then a video beside it. It takes 32 drawings a frame (--samples 64: a little less shimmer in the far grass at twice
 * the time). It carries on where it stopped, by itself if the browser goes away, or when started again. If the folder holds frames of
 * another film (another movement, setting or size), it stops; --new deletes them and begins anew.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { openChrome, serve } from './page.mjs'

const args = process.argv.slice(2)
const flag = k => args.includes(`--${k}`)
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i < 0 ? d : args[i + 1] }
const time = opt('time', 'day-to-night')
if (!['day-to-night', 'day', 'night'].includes(time)) throw new Error('--time is day-to-night, day or night')
const out = resolve(opt('out', flag('film') ? 'renders/film' : 'renders'))
mkdirSync(out, { recursive: true })
const [width, height] = opt('size', '1920x1080').split('x').map(Number)
const samples = Number(opt('samples', flag('film') ? 32 : 48))
if (flag('film')) {
  // What the frames depend on: all that is in the scene, and how it is taken.
  const scene = ['cut', 'figure', 'light', 'look', 'main', 'meadow', 'noise', 'peaks', 'picture', 'shot', 'sky', 'world'].map(f => `src/${f}.js`), sum = createHash('sha1')
  for (const f of [...scene, 'public/avatar/character.glb', 'public/avatar/moves/landscape.glb', 'public/hills/peaks.bin', 'public/sky/clouds.hdr']) if (existsSync(f)) sum.update(readFileSync(f))
  const mark = sum.update([time, width, height, samples, opt('fps', 30), opt('at', 0), ...args.filter((_, i) => args[i - 1] === '--query')].join()).digest('hex'), file = join(out, 'film.txt')
  const old = readdirSync(out).filter(f => /^frame-\d{5}\.png$/.test(f))
  if (flag('new')) for (const f of old) rmSync(join(out, f))
  else if (old.length && (!existsSync(file) || readFileSync(file, 'utf8') !== mark)) { console.error(`${out} holds ${old.length} frames of another film. Add --new to delete them and begin anew, or give another folder with --out.`); process.exit(1) }
  writeFileSync(file, mark)
}
/** Takes the film's frames from the page. A frame gets its name only once it is whole, so a broken run leaves no half frames. */
const post = createServer((ask, answer) => {
  const allow = { 'Access-Control-Allow-Origin': 'http://127.0.0.1:5199', 'Access-Control-Allow-Headers': '*' }
  if (ask.method === 'OPTIONS') return answer.writeHead(204, allow).end()
  const name = ask.url.slice(1), parts = []
  if (ask.method !== 'POST' || !/^frame-\d{5}\.png$/.test(name)) return answer.writeHead(400, allow).end()
  ask.on('data', d => parts.push(d)).on('end', () => {
    try { writeFileSync(join(out, `${name}.part`), Buffer.concat(parts)); renameSync(join(out, `${name}.part`), join(out, name)); made++; answer.writeHead(204, allow).end() }
    catch (e) { console.log('[save]', e.message); answer.writeHead(500, allow).end() }
  })
})
if (flag('film')) await new Promise(r => post.listen(0, '127.0.0.1', r))
const close = await serve()
/** One browser's worth of work; a film's frames that are there already are passed over. */
let made = 0
async function work() {
  const browser = await openChrome()
  try {
    const page = (await browser.pages())[0]
    const seen = new Set()
    page.on('console', (m) => { const t = m.text(); if (['error', 'warn'].includes(m.type()) && !seen.has(t)) { seen.add(t); console.log(`[${m.type()}]`, t.slice(0, 1500)) } })
    page.on('pageerror', e => console.log('[page]', e.message.slice(0, 1500)))
    const queries = args.flatMap((a, i) => (a === '--query' ? [args[i + 1]] : []))
    for (const [q, query] of (queries.length ? queries : ['']).entries()) {
      await page.goto(`http://127.0.0.1:5199/?capture&time=${time}&${query}`, { waitUntil: 'load' })
      await page.waitForFunction('window.showreelReady || window.showreelFailed', { timeout: 300_000 })
      const wrong = await page.evaluate('window.showreelFailed')
      if (wrong) throw new Error(wrong)
      if (q === 0) console.log('card', JSON.stringify(await page.evaluate('window.showreel.adapter')))
      if (flag('pace')) { console.log('pace', JSON.stringify(await page.evaluate((w, h) => window.showreel.pace({ width: w, height: h }), width, height))); continue }
      const fps = Number(opt('fps', 30)), frames = flag('film') ? Math.round(Number(opt('seconds', await page.evaluate('window.showreel.figure.length'))) * fps) : 1
      const first = flag('film') ? Number(opt('first', 0)) : 0
      for (let f = first; f < first + frames; f++) {
        const name = flag('film') ? `frame-${String(f).padStart(5, '0')}.png` : `${opt('name', 'still')}${queries.length > 1 ? `-${q + 1}` : ''}.png`
        const file = join(out, name)
        if (flag('film') && existsSync(file)) continue
        if (flag('film')) {
          const { ms } = await page.evaluate(o => window.showreel.film(o), { width, height, samples, at: f / fps + Number(opt('at', 0)), frame: f, to: `http://127.0.0.1:${post.address().port}/${name}` })
          if ((f - first) % 30 === 0 || f === first + frames - 1) console.log(`${new Date().toTimeString().slice(0, 8)} frame ${f - first + 1} of ${frames}, ${(ms / 1000).toFixed(2)} s`)
          continue
        }
        const { png, ...rest } = await page.evaluate(o => window.showreel.png(o), { width, height, samples, at: Number(opt('at', 0)) + f / fps, frame: f })
        writeFileSync(file, Buffer.from(png, 'base64'))
        console.log(file, JSON.stringify(rest))
      }
      if (flag('film')) await page.evaluate('window.showreel.filmed()')
    }
  } finally { await browser.close().catch(() => {}) }
}
let failed = true
for (let go = 0, before = -1; go < 30; go++) {
  try { await work(); failed = false; break }
  catch (e) { console.log(new Date().toTimeString().slice(0, 8), 'STOPPED', e.message.slice(0, 3000)) }
  // Again only for a film, and only if the last go got somewhere.
  if (!flag('film') || made === before) break
  before = made
  console.log('going on with a new browser')
  await new Promise(r => setTimeout(r, 5000))
}
post.close()
await close()
if (flag('film') && !failed) {
  const film = `${out}.mp4`, { status } = spawnSync('ffmpeg', ['-v', 'error', '-y', '-framerate', opt('fps', '30'), '-start_number', opt('first', '0'), '-i', join(out, 'frame-%05d.png'),
    '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-c:v', 'libx264', '-crf', '14', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart', film], { stdio: 'inherit' })
  if (status === 0) console.log(`${film}\nWith the tiles over it:   npm run showreel`)
  else { failed = true; console.error('The frames are there, but ffmpeg could not make a video of them.') }
}
process.exit(failed ? 1 : 0)
