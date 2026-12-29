import { DirectionalLight, NoToneMapping, PCFShadowMap, PerspectiveCamera, Scene, SRGBColorSpace, WebGPURenderer } from 'three/webgpu'
import { SHOT, filmLength } from './shot.js'
import { LIGHT, darkAt, lamp, setLight } from './light.js'
import { makeControls } from './controls.js'
import { drawing, even, eye, landHeight, sunDir, sunVector, time } from './world.js'
import { makeMeadow } from './meadow.js'
import { GRID, makePeaks } from './peaks.js'
import { makeSky, turnSky } from './sky.js'
import { makeFigure } from './figure.js'
import { makePicture } from './picture.js'
import { makeReel } from './reel.js'

const note = document.getElementById('note')
const say = (text) => { note.textContent = text }
const params = new URLSearchParams(location.search)

async function start() {
  if (!navigator.gpu) throw new Error('This page needs WebGPU: open it in an up-to-date Chrome or Edge.')
  const renderer = new WebGPURenderer({ antialias: false, powerPreference: 'high-performance', reversedDepthBuffer: true, trackTimestamp: false })
  await renderer.init()
  // The reel lies in front on a canvas of its own. Films of the scene are taken without it, and it is laid over them after.
  let stale = true
  const reelComing = params.has('capture') ? null : makeReel({ length: filmLength(), device: renderer.backend.device, live: true, onChange: () => { stale = true } })
  reelComing?.catch(() => {})
  if (!renderer.backend.isWebGPUBackend) throw new Error('WebGPU did not start (the browser fell back to WebGL).')
  renderer.toneMapping = NoToneMapping
  renderer.outputColorSpace = SRGBColorSpace
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = PCFShadowMap
  renderer.setPixelRatio(1)
  document.getElementById('frame').append(renderer.domElement)

  const scene = new Scene()
  const camera = new PerspectiveCamera(SHOT.fov, 16 / 9, 0.3, 60000)
  camera.rotation.set((SHOT.tilt * Math.PI) / 180, 0, 0)
  // Slowly in on the figure, by the same share of what is left every second, so it grows evenly; starting and ending at rest.
  const high = z => landHeight(0, z) + SHOT.height
  /** How much of the move is made: between 0 and 1 only while the visitor's change of mind is carried out. */
  let zoom = SHOT.zoom
  const dolly = (share, x = 0) => {
    const z = SHOT.distance * (SHOT.near / SHOT.distance) ** (even(share, 0.12) * zoom)
    // Level over the meadow's rolls: only from the height it has at one end to that at the other.
    const way = (SHOT.distance - z) / (SHOT.distance - SHOT.near || 1)
    camera.position.set(x * zoom, high(SHOT.distance) + (high(SHOT.near) - high(SHOT.distance)) * way, z)
    camera.updateMatrixWorld()
  }
  dolly(0)

  const meadow = makeMeadow()
  const [sky, peaks, figure] = await Promise.all([makeSky(scene), makePeaks(), makeFigure()])
  scene.add(sky.mesh, meadow.group, peaks.group, figure.group)
  for (const material of figure.skin) material.envNode = sky.bodyLight

  // The sun (at night the moon), its shadow map over the ground from the camera to some way past the figure.
  const sun = new DirectionalLight(0xffffff, 1)
  sun.castShadow = true
  sun.shadow.mapSize.set(4096, 4096)
  const s = sun.shadow.camera
  s.left = -13; s.right = 13; s.top = 13; s.bottom = -13; s.near = 1; s.far = 90
  s.layers.set(1)
  sun.shadow.bias = -0.0006
  sun.shadow.normalBias = 0.004
  sun.shadow.radius = 1.4
  sun.target.position.set(0, 0, 1.5)
  scene.add(sun, sun.target)
  // The moon in the picture lights too, from where it hangs: an edge round the figure and a glow through the grass.
  const rim = new DirectionalLight(0xffffff, 1)
  scene.add(rim)
  const shadowBox = (x, z) => Math.abs(x) < 12 && z > -13 && z < 15
  const setSun = (a = 0.5, b = 0) => {
    const r = Math.sqrt(b) * lamp.soft, t = a * Math.PI * 2
    const dir = sunVector(lamp.round + r * Math.cos(t), lamp.up + r * Math.sin(t))
    sunDir.value.copy(dir)
    sun.position.copy(sun.target.position).addScaledVector(dir, 45)
  }
  /** 0 by day to 1 by night. */
  const setDark = (k) => {
    setLight(k)
    sun.color.copy(lamp.colour); rim.color.copy(lamp.rim)
    rim.position.copy(LIGHT.moonDir.value).multiplyScalar(45)
    scene.environmentRotation.y = turnSky(lamp.round)
  }
  setDark(darkAt(0)); setSun()

  // Only for the breakdown video: the shot as wires or as grey clay.
  if (params.has('look')) (await import('./look.js')).wear(params.get('look'), { sky, meadow, peaks, figure, sun, grid: GRID })

  const picture = makePicture(renderer, scene, camera)
  const focus = () => Math.max(0.5, camera.position.distanceTo(figure.face()))
  /** The light the visitor holds, or null: as the film has it. */
  let light = null
  const setTime = (t) => {
    time.value = t
    setDark(light ?? darkAt(t))
    figure.at(t)
    dolly(t / figure.length, figure.middle(t))
    eye.value.copy(camera.position)
  }
  let laid = null
  const size = (w, h) => {
    if (laid && renderer.domElement.width === w && renderer.domElement.height === h) return false
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    picture.resize(w, h)
    // Laid from where the camera starts, the grass is all there for the whole way in: from closer it sees less of it.
    dolly(0)
    laid = meadow.lay(camera, { shadowBox, reach: Number(params.get('reach')) || 400 })
    return true
  }
  const device = renderer.backend.device
  const settled = () => device.queue.onSubmittedWorkDone()

  /** The first drawings after a change of size come out wrong while the card gets ready: these are to throw away. */
  let prepared = false
  const warm = async (at) => {
    if (!prepared) { prepared = true; setTime(at); await picture.ready((i, n) => say(`Loading the meadow: ${i} of ${n} parts ready.`)); say('') }
    for (let i = 0; i < 4; i++) { picture.draw(i, 4, { focus, prepare: () => setTime(at) }); await settled() }
  }

  /** A finished picture at a moment: `samples` drawings averaged. 180 degree shutter at 30 fps. */
  const pack = () => new Promise(done => renderer.domElement.toBlob(done, 'image/png'))
  async function still({ width = 1920, height = 1080, samples = 48, at = 0, shutter = 1 / 60, frame = 0, onStep, take = pack } = {}) {
    if (size(width, height)) { await warm(at); picture.show(); await settled() }
    const began = performance.now()
    for (let i = 0; i < samples; i++) {
      picture.draw(i, samples, { focus, prepare: (m, q) => { drawing.value = i; setTime(at + m * shutter); setSun(q[0], q[1]) } })
      // One at a time, so the rest of the computer keeps its turn at the graphics card.
      await settled()
      onStep?.(i + 1, samples)
    }
    picture.show(null, frame)
    const blob = await take()
    await settled()
    return { blob, ms: performance.now() - began, ...laid }
  }

  /* Film: packing a frame takes longer than many drawings, so helpers do it while the next frame is drawn. */
  const helpers = [], waiting = new Map()
  let sent = 0, wrong = null
  const done = ({ data }) => { wrong ??= data.wrong ?? null; waiting.get(data.id)(); waiting.delete(data.id) }
  const free = async (most) => { while (waiting.size > most) await Promise.race([...waiting.values()].map(w => w.promise)); if (wrong) throw new Error(wrong) }
  /** Draws a frame and has it saved at `to` (see tools/capture.mjs). */
  async function film({ to, ...options }) {
    while (helpers.length < 3) { const h = new Worker(new URL('./saver.js', import.meta.url), { type: 'module' }); h.onmessage = done; helpers.push(h) }
    await free(2)
    const { blob: picture, ms } = await still({ ...options, take: () => createImageBitmap(renderer.domElement) })
    const id = sent++
    let end
    const promise = new Promise((r) => { end = r })
    waiting.set(id, Object.assign(end, { promise }))
    helpers[id % 3].postMessage({ id, picture, to }, [picture])
    return { ms }
  }
  const info = device.adapterInfo ?? {}
  window.showreel = {
    SHOT, still, film, go: setTime, hold: (k) => { light = k }, filmed: () => free(0), trees: peaks.trees, camera, scene, renderer, figure, picture,
    adapter: { vendor: info.vendor, architecture: info.architecture, description: info.description },
    async png(options) {
      const { blob, ...rest } = await still(options)
      const bytes = new Uint8Array(await blob.arrayBuffer())
      let text = ''
      for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768))
      return { png: btoa(text), ...rest }
    },
    /** How long one drawing takes, after a few to warm up. */
    async pace({ width = 1920, height = 1080, times = 8 } = {}) {
      size(width, height)
      const ms = []
      for (let i = 0; i < times + 2; i++) {
        const t = performance.now()
        picture.draw(0, 1, { focus, prepare: () => setTime(i / 30) })
        await settled()
        if (i > 1) ms.push(performance.now() - t)
      }
      picture.show()
      return { ms: ms.sort((a, b) => a - b)[Math.floor(ms.length / 2)], ...laid }
    },
  }
  if (params.has('capture')) { say(''); window.showreelReady = true; return }

  /* Live: plays, or holds a moment, which then finishes itself drawing by drawing. */
  const layer = document.getElementById('reel'), ink = layer.getContext('webgpu')
  ink.configure({ device, format: navigator.gpu.getPreferredCanvasFormat(), alphaMode: 'premultiplied' })
  // The scene doesn't wait for it: the tiles join when they are ready.
  let reel = null
  reelComing.then((r) => { reel = r; stale = true; if (labels) r.label().catch(console.error) }, e => console.error(e))
  let reelOn = SHOT.reel > 0.5, cloth = SHOT.cloth > 0.5, labels = SHOT.labels > 0.5, shown = -1, quick = false
  const showReel = (t, playing) => {
    if (reelOn && reel && !playing) reel.hold(t, { cloth })
    if (!stale && t === shown && quick === playing) return
    stale = false; shown = t; quick = playing
    layer.style.visibility = reelOn && reel ? 'visible' : 'hidden'
    if (reelOn && reel) reel.show(ink, t, { quick: playing, cloth, labels })
  }
  const fit = async () => {
    const w = Math.min(innerWidth, Math.floor((innerHeight * 16) / 9))
    layer.style.width = `${w}px`; layer.width = Math.round(w * devicePixelRatio); layer.height = Math.round(layer.width * 9 / 16); stale = true
    if (size(Math.max(320, w), Math.max(180, Math.round((w * 9) / 16)))) await warm(t)
    step = 0
  }
  const FULL = 96, GLIDE = 1.2
  /** How long the last moment is held before the film begins again. */
  const HOLD = 1.5
  let looped = SHOT.loop > 0.5, held = 0, glide = null, t = 0, step = 0, last = performance.now(), busy = false, resized = false
  await fit()
  const controls = makeControls({
    length: figure.length, darkAt,
    onMoment: (at) => { t = at; step = 0 },
    onLight: (k) => { light = k; step = 0 },
    zoom: zoom > 0.5,
    onZoom: (on) => { glide = { from: zoom, to: on ? 1 : 0, done: 0 } },
    reel: reelOn,
    onReel: (on) => { reelOn = on; stale = true },
    cloth,
    onCloth: (on) => { cloth = on; stale = true },
    loop: looped,
    onLoop: (on) => { looped = on },
    labels,
    onLabels: (on) => { labels = on; stale = true; if (on) reel?.label().catch(console.error) },
    async onSave() {
      if (busy) return
      busy = true
      let { blob } = await still({ at: t, samples: FULL, onStep: (i, n) => say(`Making a 1920 x 1080 picture: ${i} of ${n}`) })
      if (reelOn && reel) {
        const both = new OffscreenCanvas(1920, 1080), over = new OffscreenCanvas(1920, 1080)
        await reel.prepared(t, { cloth })
        over.getContext('2d').putImageData(new ImageData(await reel.pixels(1920, t, { cloth, labels }), 1920), 0, 0)
        const c = both.getContext('2d')
        c.drawImage(await createImageBitmap(blob), 0, 0); c.drawImage(over, 0, 0)
        blob = await both.convertToBlob({ type: 'image/png' })
      }
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob); a.download = `showreel-${t.toFixed(2)}s.png`; a.click()
      say(''); resized = true; busy = false
    },
  })
  addEventListener('resize', () => { resized = true })
  say('')
  last = performance.now()
  let drawnAll = null
  for (;;) {
    // One at a time: a slider moved now shows in the very next drawing, not behind a queue of old ones.
    await Promise.all([new Promise(requestAnimationFrame), drawnAll])
    const now = performance.now(), dt = Math.min(0.25, (now - last) / 1000)
    last = now
    if (busy) continue
    if (resized) { resized = false; await fit(); last = performance.now() }
    if (glide) {
      glide.done = Math.min(1, glide.done + dt / GLIDE)
      zoom = glide.from + (glide.to - glide.from) * glide.done ** 2 * (3 - 2 * glide.done)
      if (glide.done === 1) glide = null
      step = 0
    }
    if (controls.playing) {
      held = t < figure.length ? 0 : held + dt
      t = looped && held > HOLD ? 0 : Math.min(figure.length, t + dt)
    }
    showReel(t, controls.playing)
    if (controls.playing) {
      controls.show(t, light ?? darkAt(t))
      if (t >= figure.length && !looped) controls.pause()
      picture.draw(0, 1, { focus, prepare: () => { setTime(t); setSun() } }); picture.show()
      step = 0
    } else if (step < FULL) {
      if (step === 0) controls.show(t, light ?? darkAt(t))
      picture.draw(step, FULL, { focus, prepare: (m, q) => { drawing.value = step; setTime(t + m / 60); setSun(q[0], q[1]) } }); picture.show(); step++
    } else { drawnAll = null; continue }
    drawnAll = settled()
  }
}
start().catch((e) => { console.error(e); say(e.message); window.showreelFailed = String(e.stack || e) })
