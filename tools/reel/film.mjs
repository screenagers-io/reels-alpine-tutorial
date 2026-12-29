/**
 * The tiles laid over the film, or as a film of their own:
 *   npm run showreel                                           renders/showreel.mp4: renders/film with the tiles over it
 *   node tools/reel/film.mjs OUT.mp4 --over SCENE              SCENE: a video, or a folder with the frames of `npm run film`
 *   node tools/reel/film.mjs OUT.mov                           clear all round (ProRes 4444), to lay over anything in an editor
 *   node tools/reel/film.mjs OUT.png --at 12                   one moment
 *   [--from 0] [--seconds 30] [--width 1920] [--crf 14] [--gpu 1: written by the NVIDIA card, as good, larger] [--cloth 0 for flat tiles] [--labels 1 for each tile's number and file]
 * The clips are unpacked beside OUT first, to a JPEG for each frame (some hundred MB), and thrown away at the end.
 * The scene need not be rendered again when the tiles change.
 */
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createReadStream, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { constants, setPriority } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { openChrome, serve } from '../page.mjs'

const [out, ...args] = process.argv.slice(2)
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i < 0 ? d : args[i + 1] }
const width = Number(opt('width', 1920)), height = Math.round(width * 9 / 16), from = Number(opt('from', 0)), given = opt('over', null)
const box = join(dirname(resolve(out)), `.frames-${basename(out)}`), moment = opt('at', null)
if (given && !given.includes('%') && !existsSync(given)) { console.error(`There is no ${given} yet: first make the film with npm run film`); process.exit(1) }
const over = given && !given.includes('%') && statSync(given).isDirectory() ? `${given}/frame-%05d.png` : given
mkdirSync(dirname(resolve(out)), { recursive: true })
const low = (p) => { try { setPriority(p.pid, constants.priority.PRIORITY_BELOW_NORMAL) } catch {} return p }
const close = await serve(), browser = await openChrome()
let code = 0, film = null, ended = null, frames = 1, began = 0, written = 0, busy = false
const waiting = new Map()
// The page gets the clips' frames here, and sends each finished frame back, which goes on to ffmpeg.
const post = createServer(async (ask, answer) => {
  answer.setHeader('access-control-allow-origin', '*')
  if (ask.method === 'GET') {
    const [, file] = /^\/([\w-]+\.mp4)$/.exec(ask.url) ?? []
    if (!file || !existsSync(join(box, file))) { answer.statusCode = 404; answer.end(); return }
    createReadStream(join(box, file)).pipe(answer); return
  }
  const parts = [], f = Number(ask.url.slice(1))
  for await (const p of ask) parts.push(p)
  // In their order, whichever comes first. The answer waits for ffmpeg, which so sets the pace.
  waiting.set(f, { data: Buffer.concat(parts), answer })
  if (busy) return
  busy = true
  for (let one; (one = waiting.get(written)); written++) {
    waiting.delete(written)
    if (!film.stdin.write(one.data)) await Promise.race([once(film.stdin, 'drain'), ended])
    one.answer.end()
    if (film.exitCode !== null) { for (const w of waiting.values()) w.answer.destroy(); break }
    if (written % 150 === 149 || written === 14) console.log(`${written + 1} of ${frames}, ${((Date.now() - began) / (written + 1)).toFixed(0)} ms a frame`)
  }
  busy = false
}).listen(0, '127.0.0.1')
await once(post, 'listening')
const home = `http://127.0.0.1:${post.address().port}`
try {
  const page = (await browser.pages())[0]
  page.on('console', (m) => { if (m.type() === 'error') console.log('[error]', m.text().slice(0, 600)) })
  page.on('pageerror', e => console.log('[page]', e.message.slice(0, 600)))
  await page.goto(`http://127.0.0.1:5199/reel.html?capture&cloth=${opt('cloth', 1)}&labels=${opt('labels', 0)}&frames=${home}`, { waitUntil: 'load' })
  await page.waitForFunction('window.reelReady || window.reelFailed', { timeout: 300_000 })
  const failed = await page.evaluate('window.reelFailed')
  if (failed) throw new Error(failed)
  const first = moment === null ? from : Number(moment)
  frames = moment === null ? Math.round(Math.min(Number(opt('seconds', 1e9)), await page.evaluate('window.reel.length') - from) * 30) : 1
  const clips = await page.evaluate(a => window.reel.needs(a), first)
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let clip; (clip = clips.pop());) {
      mkdirSync(box, { recursive: true })
      const [bad] = await once(low(spawn('ffmpeg', ['-v', 'error', '-y', '-i', `public/reel/${clip}`, '-q:v', '2', '-f', 'mjpeg', join(box, clip)], { stdio: ['ignore', 'inherit', 'inherit'] })), 'close')
      if (bad) throw new Error(`${clip} did not unpack`)
    }
  }))
  if (moment !== null) writeFileSync(out, Buffer.from(await page.evaluate(o => window.reel.png(o), { at: first, width }), 'base64'))
  else {
    const scene = over ? [...(/%\d*d/.test(over) ? ['-framerate', '30', '-start_number', String(Math.round(from * 30))] : ['-ss', String(from)]), '-i', over] : []
    film = low(spawn('ffmpeg', ['-v', 'error', '-y', ...scene, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-framerate', '30', '-i', 'pipe:0',
      ...(over ? ['-filter_complex', `[0:v]scale=${width}:${height}:flags=lanczos,format=gbrp[a];[a][1:v]overlay=format=gbrp:shortest=1,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[v]`, '-map', '[v]', ...(opt('gpu', 0) == 1 ? ['-c:v', 'h264_nvenc', '-preset', 'p7', '-tune', 'hq', '-rc', 'vbr', '-cq', '15', '-b:v', '0', '-maxrate', '150M', '-bufsize', '300M', '-spatial-aq', '1', '-temporal-aq', '1', '-profile:v', 'high'] : ['-c:v', 'libx264', '-preset', 'medium', '-crf', String(opt('crf', 14))]), '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart']
        : ['-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuva444p10le', '-c:v', 'prores_ks', '-profile:v', '4444', '-vendor', 'apl0', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709']), out], { stdio: ['pipe', 'inherit', 'inherit'] }))
    ended = once(film, 'close')
    film.stdin.on('error', () => {})
    began = Date.now()
    console.log(`${frames} frames to make`)
    await page.evaluate(o => window.reel.film(o), { from, frames, width, to: home })
    film.stdin.end(); await ended
    if (film.exitCode) throw new Error('ffmpeg failed')
    console.log(`${out}: ${frames} frames, ${((Date.now() - began) / frames).toFixed(0)} ms each`)
  }
} catch (e) { code = 1; console.log('FAILED', e.message.slice(0, 2000)) } finally { await browser.close(); await close(); post.close(); rmSync(box, { recursive: true, force: true }) }
process.exit(code)
