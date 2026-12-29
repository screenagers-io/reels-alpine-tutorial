import inter from '@fontsource/inter/files/inter-latin-700-normal.woff2?url'
import { TITLE } from './reel-layout.js'
import { SHOT } from './shot.js'
import { FPS, HIGH, LINGER, boxAt, chance, pose, seen } from './cloth.js'
import { makeDrape } from './drape.js'
import { makeLabels } from './labels.js'

/**
 * The reel in front of the scene: your works on tiles at different depths, and the year. It is a layer of its own, on
 * a clear canvas. The eye flies through the tiles at an even speed, so each grows as 1 / (what is left of the way): near ones
 * sweep past the edges, far ones hardly move, and the year, furthest of all, stays with the figure to the end.
 *
 * The tiles are cloth (cloth.js, drawn by drape.js): they ripple, and at the picture's edge they are pulled away to the side.
 * Without the cloth they are flat, and fly on until they are out.
 *
 * Each work has a tile of its own, in the work's own shape, and plays on it over and over for as long as it is there. The
 * works and their places are in public/reel/reel.json (tools/reel/prepare.mjs). Any moment can be drawn on its own, so the film,
 * the slider and the live page agree.
 *
 * A tile whose file is not here is plain white.
 */

/** All tiles' cloths, played through by a few helpers beside the page: a few seconds' work. */
function weave(tiles, length) {
  const cloths = [], left = tiles.map((_, i) => i).sort((a, b) => tiles[b].gone - tiles[a].gone)
  const helpers = Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 4) >> 1))
  return Promise.all(Array.from({ length: helpers }, () => new Promise((done, fail) => {
    const helper = new Worker(new URL('./cloth-worker.js', import.meta.url), { type: 'module' })
    const next = () => { if (left.length) { const i = left.shift(); helper.postMessage({ tile: tiles[i], i, length }) } else { helper.terminate(); done() } }
    helper.onmessage = ({ data }) => { cloths[data.i] = data.cloth; next() }
    helper.onerror = e => fail(new Error(`The cloth could not be worked out: ${e.message}`))
    next()
  }))).then(() => cloths)
}

/** How much darker the furthest tiles are; they brighten as they come nearer. */
const DIM = 0.2

/** For films and saved pictures: this many drawings a frame, over half of its time, so that quick cloths blur as in a camera. */
const FINELY = 8

/**
 * `device`: the WebGPU device to draw with. `live`: while it plays, the clips come from small ready pictures of them (their
 * sheets), as so many videos at once are too much; a held moment is then shown from the clips themselves.
 * `frames`: for the film, an address that has every frame of the clips as a picture (tools/reel/film.mjs).
 */
export async function makeReel({ length, device, live = false, frames = null, onChange = () => {} }) {
  const works = await (await fetch('/reel/reel.json')).json(), drape = makeDrape(device)
  const slower = works.map(({ x, y, w, ratio, passes, pull }) => ({ x, y, w, h: w / ratio, passes: passes * length * LINGER, pull: pull * length }))
  // Flat, each comes just so much quicker or slower that it is past the edge soon after the moment it would be pulled away.
  const tiles = slower.map((q) => { const out = Math.min(0.5 / Math.max(1e-3, Math.abs(q.x) - q.w / 2), HIGH / Math.max(1e-3, Math.abs(q.y) - q.h / 2)); return { ...q, passes: (q.pull + 1) / (1 - 1 / out) } })
  const last = TITLE.passes * length
  for (const tile of tiles) { tile.gone = 0; for (let t = 0; t < length; t += 0.1) if (seen(boxAt(tile, t))) tile.gone = t + 0.1 }
  const weaving = weave(slower.map((q, i) => ({ ...q, gone: tiles[i].gone })), length)
  // The furthest first, so nearer ones cover it.
  const order = tiles.map((_, i) => i).sort((a, b) => slower[b].passes - slower[a].passes)
  // Straight from the file to a bitmap: many times quicker than by way of an <img>.
  const load = async (file) => { const m = await createImageBitmap(await (await fetch(`/reel/${file}`)).blob()), p = drape.picture(m.width, m.height, file.includes('-sheet') ? 256 : 24); drape.fill(p, m); m.close(); return p }
  // Whether each work's file is here. The dev server answers with a page of its own for a file that is not, hence the kind.
  const here = await Promise.all(works.map(w => fetch(`/reel/${w.file}`, { method: 'HEAD' }).then(r => r.ok && /^(image|video)\//.test(r.headers.get('content-type')), () => false)))
  const film = works.map((w, n) => here[n] && !!w.seconds)
  const white = here.includes(false) ? (() => {
    const c = new OffscreenCanvas(32, 32), q = c.getContext('2d'), p = drape.picture(32, 32)
    q.fillStyle = '#fff'; q.fillRect(0, 0, 32, 32); drape.fill(p, c)
    return p
  })() : null
  /** The pictures; live, the clips' sheets; and white for what is not here. */
  const ready = await Promise.all(works.map((w, n) => (!here[n] ? white : !film[n] ? load(w.file) : live ? load(w.sheet) : null)))
  const clips = await Promise.all(works.map((w, n) => {
    if (!film[n] || frames) return null
    const v = document.createElement('video')
    Object.assign(v, { muted: true, playsInline: true, preload: 'auto' })
    v.addEventListener('seeked', () => onChange())
    // Live, a clip is fetched when the scene is first held on it: all at once they would keep everything else waiting.
    v.url = `/reel/${w.file}`
    if (live) return v
    v.src = v.url
    return new Promise((done, fail) => { v.addEventListener('loadeddata', () => done(v), { once: true }); v.addEventListener('error', () => fail(new Error(`The clip ${v.url} does not open.`)), { once: true }) })
  }))
  const cloths = await weaving
  const letters = await new FontFace('Title', `url(${inter})`, { weight: '700' }).load()
  document.fonts.add(letters)
  /** The title, and how much wider than a year it is: its letters keep their size, so its picture is as much larger. */
  let wide = 1
  const title = (() => {
    const c = new OffscreenCanvas(2048, 1024), q = c.getContext('2d'), p = drape.picture(2048, 1024)
    const text = String(SHOT.title), set = (size) => { q.font = `700 ${size}px Title`; q.letterSpacing = `${TITLE.tight * size}px`; const m = q.measureText(text); return [-m.actualBoundingBoxLeft, m.actualBoundingBoxRight] }
    let [from, to] = set(2000 * TITLE.size)
    wide = Math.max(1, (to - from) / 2000); [from, to] = set(2000 * TITLE.size / wide)
    q.fillStyle = '#fff'; q.fillText(text, 1024 - (from + to) / 2, 512 + 2000 * TITLE.line / wide); drape.fill(p, c)
    return p
  })()

  /** Whether a tile is to be seen at a moment. */
  const there = (i, t, cloth) => (cloth ? t < cloths[i].frames / FPS : seen(boxAt(tiles[i], t)))
  /** The frame a clip is at: round and round, each from a place of its own (or from `start`), so that they don't all begin again together. */
  const long = works.map(w => Math.round(w.seconds * 30)), begin = works.map((w, n) => (w.start === undefined ? Math.floor(chance(n * 3 + 5) * long[n]) : Math.round(w.start * 30) % long[n]))
  const frame = (n, t) => (Math.floor(t * 30 + 1e-6) + begin[n]) % long[n]
  /** Where that is in the clip: the middle of the frame, so that it is that one for sure. */
  const place = (n, t) => (frame(n, t) + 0.5) / 30
  /** The clips in the picture at a moment, each with the place it should be at. */
  const clipsAt = (t, cloth) => order.filter(n => film[n] && there(n, t, cloth))
    .map(n => ({ clip: clips[n], n, to: place(n, t), f: frame(n, t) }))

  /** The large pictures of the clips, each with the frame that is on it. */
  const large = new Map()
  const put = (n, f, source, w, h) => {
    if (!large.has(n)) large.set(n, { p: drape.picture(w, h), f: -1 })
    const one = large.get(n)
    if (one.f !== f) { drape.fill(one.p, source); one.f = f }
    return one.p
  }
  /** What is on a tile, and where in that picture: all of it, or its place on a sheet. */
  const ink = (n, t, quick) => {
    const work = works[n], f = film[n] ? frame(n, t) : 0, m = clips[n]
    let p = ready[n]
    if (film[n] && frames) { const { bitmap } = got.get(`${n}/${f}`); p = put(n, f, bitmap, bitmap.width, bitmap.height) }
    else if (film[n] && !quick && !m.seeking && m.readyState > 1 && Math.abs(m.currentTime - place(n, t)) < 0.02) p = put(n, f, m, m.videoWidth, m.videoHeight)
    if (!film[n] || p !== ready[n]) return { picture: p, map: [0, 0, 1, 1] }
    const s = Math.min(work.count - 1, Math.floor(f / 3)), down = Math.ceil(work.count / work.across)
    return { picture: p, map: [(s % work.across) / work.across, Math.floor(s / work.across) / down, 1 / work.across, 1 / down] }
  }
  /** Four corners, for what is flat. */
  const flat = (a, b) => ({ nx: 2, ny: 2, plain: true, write: (out, at) => out.set([-a / 2, -b / 2, 0, 0, a / 2, -b / 2, 0, 0, -a / 2, b / 2, 0, 0, a / 2, b / 2, 0, 0], at) })
  /** The tiles' labels (labels.js), made when they are first asked for. */
  let marks = null, making = null
  const label = () => (making ??= makeLabels(drape, works).then((all) => { marks = all; onChange() }))
  /** What there is to draw for a frame: the same clips' frames all through it, the tiles where they are at each time in it. */
  const scene = (t, quick, cloth, labels) => {
    const on = order.filter(i => there(i, t, cloth)).map(i => ({ i, ...ink(i, t, quick) }))
    // The year's picture is 2048 wide for 2000 of its width, and half as high.
    const far = { mid: [0, TITLE.y], unit: TITLE.w * 1.024 * wide, map: [0, 0, 1, 1], picture: title, bare: true, ...flat(1, 0.5) }
    return time => [{ ...far, near: last / (last - time) }, ...on.flatMap(({ i, picture, map }) => {
      const q = (cloth ? slower : tiles)[i], unit = Math.sqrt(q.w * q.h), body = cloth ? { nx: cloths[i].nx, ny: cloths[i].ny, write: (out, at) => pose(cloths[i], time, out, at) } : flat(q.w / unit, q.h / unit)
      const one = { mid: [q.x, q.y], near: q.passes / (q.passes - time), dim: 1 - DIM * Math.min(1, Math.max(0, (q.passes - time) / length / LINGER - 0.5) / 2), unit, map, picture, ...body }
      return labels && marks ? [one, { ...one, picture: marks[i], map: [0, 0, 1, 1], dim: 1, plain: true, bare: true }] : [one]
    })]
  }
  const finely = t => Array.from({ length: FINELY }, (_, s) => t + (s + 0.5) / FINELY / 60)

  /** Draws the layer as it is at a moment, on a canvas's WebGPU context; `quick` while it plays. */
  const show = (context, t, { quick = false, cloth = true, labels = false } = {}) => drape.show(context, quick ? [t] : [t, t, t, t], scene(t, quick, cloth, labels))
  /** The same as plain pixels, red, green, blue and how much is there, as a camera would have it. `prepared(t)` must be done. */
  const pixels = (width, t, { cloth = true, labels = false } = {}) => drape.pixels(width, Math.round(width * 9 / 16), finely(t), scene(t, false, cloth, labels))

  /** Live, when the scene is held: winds the clips to that moment, a few at a time. Each shows as soon as it is there. */
  function hold(t, { cloth = true } = {}) {
    let room = 4 - clips.filter(m => m?.seeking).length
    for (const { clip, to } of clipsAt(t, cloth)) if (room > 0 && !clip.seeking && (!clip.src || (clip.readyState && Math.abs(clip.currentTime - to) > 0.01))) { if (!clip.src) clip.src = clip.url; clip.currentTime = to; room-- }
  }

  /** For the film and saved pictures: every clip exactly at its frame. */
  const prepared = (t, { cloth = true } = {}) => (frames ? fetched(t, cloth) : Promise.all(clipsAt(t, cloth).map(({ clip, to }) => {
    if (!clip.src) clip.src = clip.url
    if (clip.readyState > 1 && Math.abs(clip.currentTime - to) < 1e-3 && !clip.seeking) return null
    return new Promise((done) => { clip.addEventListener('seeked', done, { once: true }); clip.currentTime = to })
  })))
  /** Every frame of a clip, from one file of JPEGs in a row: a request for each frame would take far longer than drawing it. */
  const packs = new Map(), got = new Map()
  const pack = (n) => {
    if (!packs.has(n)) packs.set(n, fetch(`${frames}/${works[n].file}`).then(r => r.arrayBuffer()).then((all) => {
      const b = new Uint8Array(all), starts = []
      for (let i = b.indexOf(255); i >= 0 && i < b.length - 2; i = b.indexOf(255, i + 1)) if (b[i + 1] === 216 && b[i + 2] === 255) starts.push(i)
      return starts.map((from, i) => new Blob([b.subarray(from, starts[i + 1] ?? b.length)], { type: 'image/jpeg' }))
    }))
    return packs.get(n)
  }
  async function fetched(t, cloth) {
    // This moment's frames, and the next few on their way already.
    const want = [0, 1, 2, 3].map(i => clipsAt(t + i / 30, cloth).map(q => [`${q.n}/${q.f}`, q])), keep = new Set(want.flat().map(([key]) => key))
    for (const [key, one] of got) if (!keep.has(key)) { got.delete(key); one.promise.then(b => b.close()) }
    for (const [key, { n, f }] of want.flat()) if (!got.has(key)) { const one = { promise: pack(n).then(list => createImageBitmap(list[Math.min(f, list.length - 1)])).then(b => (one.bitmap = b)) }; got.set(key, one) }
    await Promise.all(want[0].map(([key]) => got.get(key).promise))
  }
  /** The clips' files that the film needs from a moment on. */
  const needs = from => works.filter((w, n) => film[n] && Math.max(tiles[n].gone, cloths[n].frames / FPS) > from).map(w => w.file)
  return { show, pixels, hold, prepared, needs, label, tiles, works, cloths }
}
