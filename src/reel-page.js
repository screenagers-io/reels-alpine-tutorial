import { SHOT, filmLength } from './shot.js'
import { makeReel } from './reel.js'

/** The layer without the scene: it plays here on a plain ground, and tools/reel/film.mjs takes its frames, clear all round. */
const canvas = document.getElementById('reel'), length = filmLength()
const params = new URLSearchParams(location.search), still = params.has('capture'), cloth = SHOT.cloth > 0.5, labels = SHOT.labels > 0.5
async function start() {
  const device = await (await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' }))?.requestDevice()
  if (!device) throw new Error('This page needs WebGPU: open it in an up-to-date Chrome or Edge.')
  device.addEventListener('uncapturederror', e => console.error(e.error.message))
  const reel = await makeReel({ length, device, live: !still, frames: params.get('frames') })
  if (labels) await reel.label()
  window.reel = {
    ...reel, length,
    /** One moment as a picture. */
    async png({ at, width = 1920 }) {
      await reel.prepared(at, { cloth })
      const page = new OffscreenCanvas(width, Math.round(width * 9 / 16))
      page.getContext('2d').putImageData(new ImageData(await reel.pixels(width, at, { cloth, labels }), width), 0, 0)
      const bytes = new Uint8Array(await (await page.convertToBlob({ type: 'image/png' })).arrayBuffer())
      let text = ''
      for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768))
      return btoa(text)
    },
    /** A stretch of the film: every frame as plain pixels (red, green, blue, clear) to `to`/its number, several under way at once. */
    async film({ from, frames, width = 1920, to }) {
      const sending = new Set()
      let bad = null
      for (let f = 0; f < frames && !bad; f++) {
        const at = from + f / 30
        await reel.prepared(at, { cloth })
        const data = await reel.pixels(width, at, { cloth, labels })
        const one = fetch(`${to}/${f}`, { method: 'POST', body: new Blob([data]) }).catch((e) => { bad ??= e }).finally(() => sending.delete(one))
        sending.add(one)
        while (sending.size > 5) await Promise.race(sending)
      }
      await Promise.all(sending)
      if (bad) throw bad
    },
  }
  window.reelReady = true
  if (still) return
  const context = canvas.getContext('webgpu')
  context.configure({ device, format: navigator.gpu.getPreferredCanvasFormat(), alphaMode: 'premultiplied' })
  const began = performance.now()
  const step = () => {
    const w = Math.round(canvas.clientWidth * devicePixelRatio)
    if (canvas.width !== w) { canvas.width = w; canvas.height = Math.round(w * 9 / 16) }
    reel.show(context, ((performance.now() - began) / 1000) % length, { quick: true, cloth, labels })
    requestAnimationFrame(step)
  }
  step()
}
start().catch((e) => { console.error(e); window.reelFailed = String(e.stack || e) })
