/**
 * The recording, the character from the same camera, and the character from the side, in one video to check the movement.
 *   node tools/mocap/beside.mjs RECORDING.mp4 OUT.mp4 [--from 0] [--seconds 60] [--start 0] [--fps 15] [--height 720]
 *   ... OUT.png shows one moment; OUT.jpg with --hand shows the phone in the hand, close up.
 * `--start`: the second of the recording at which its tracking began. The recording stays on this computer.
 */
import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { openChrome, serve } from '../page.mjs'

const [recording, out, ...args] = process.argv.slice(2)
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i < 0 ? d : Number(args[i + 1]) }
const from = opt('from', 0), fps = opt('fps', 15), h = opt('height', 720), w = Math.round((h * 9) / 32) * 2
const close = await serve(), browser = await openChrome({ size: '700,500' })
let code = 0
try {
  const page = (await browser.pages())[0]
  page.on('console', (m) => { if (m.type() === 'error') console.log('[error]', m.text().slice(0, 600)) })
  page.on('pageerror', e => console.log('[page]', e.message.slice(0, 600)))
  await page.goto('http://127.0.0.1:5199/mirror.html', { waitUntil: 'load' })
  await page.waitForFunction('window.mirrorReady', { timeout: 300_000 })
  if (args.includes('--hand')) {
    writeFileSync(out, Buffer.from(await page.evaluate((t, n) => window.mirror.hand(t, n), from, h), 'base64'))
    throw null
  }
  const seconds = Math.min(opt('seconds', 60), (await page.evaluate('window.mirror.length')) - from)
  const still = /\.(png|jpg)$/.test(out)
  const maker = spawn('ffmpeg', ['-v', 'error', '-y', '-ss', String(from + opt('start', 0)), '-t', String(seconds), '-i', recording, '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(fps), '-i', 'pipe:0', '-filter_complex',
    `[0:v]fps=${fps}:round=up,scale=${w}:${h},eq=gamma=1.35[a];[a][1:v]hstack=inputs=2:shortest=1[v]`, '-map', '[v]', ...(still ? ['-frames:v', '1'] : ['-c:v', 'libx264', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart']), out], { stdio: ['pipe', 'inherit', 'inherit'] })
  const ended = new Promise(done => maker.on('close', done))
  maker.stdin.on('error', () => {})
  const frames = still ? 1 : Math.floor(seconds * fps)
  for (let f = 0; f < frames; f++) {
    const jpeg = await page.evaluate((t, w, h) => window.mirror.pair(t, w, h), from + f / fps, w, h)
    if (!maker.stdin.write(Buffer.from(jpeg, 'base64'))) await new Promise(done => maker.stdin.once('drain', done))
  }
  maker.stdin.end()
  code = await ended
  console.log(code ? 'ffmpeg failed' : `${out}: ${frames} frames`)
} catch (e) { if (e) { code = 1; console.log('FAILED', e.message.slice(0, 2000)) } } finally { await browser.close(); await close() }
process.exit(code)
