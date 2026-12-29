/**
 * Finds a place for every tile of the reel: where it is when the film begins and how large, in the shape of its work. How deep it
 * hangs and when it is pulled away go together: the tiles hang in layers (`layer` in works.mjs), the front layer is pulled away
 * first and shows the next one, and within a layer too the nearest goes first. So whatever covers a tile is gone before it.
 * Places are tried here and there, some hundred thousand times, always the same way, and kept where it gets better: nothing in
 * front of the figure, the first layer round the middle, highlights free from the start and the back layers as soon as the front
 * ones are gone, no large gaps, works of one project apart, and no order to be seen: sizes differ, edges do not line up, gaps are
 * uneven and some tiles lie a little over others. All of them hang wholly inside the picture when the film begins.
 */
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'
import { HIGH, LINGER, SPARE, boxAt, chance, edgeOf, pullOf, way } from '../../src/cloth.js'

/** The film's length (src/shot.js), which the places are tried for, and the seconds that are looked at. */
globalThis.location ??= { search: '' }
export const { filmLength } = await import('../../src/shot.js')
const LENGTH = filmLength(), LOOK = Array.from({ length: 17 }, (_, i) => i * LENGTH / 20)
/**
 * One tile after the other is pulled away, always at the same pace, a little slower for the last four layers; a pull takes a good
 * second, so the next one always begins before the last is out: there is never a pause. The last begins at LAST and is out of
 * the picture at 17 seconds of 20.
 */
const FIRST = 0.06 * LENGTH, LAST = 0.78 * LENGTH, PACE = [0, 1, 1, 1, 1, 1.12, 1.12, 1.25, 1.34]
/** How deep a tile hangs (in film lengths until the eye reaches it) by when it is pulled: it has grown to 1.15 times its size by then in front, to 1.4 in the middle and to 2 at the back. */
export const depthAt = (at) => { const t = at / LENGTH; return (0.42 + 2.3 * Math.min(t, 0.45) + 0.3 * Math.max(0, t - 0.45)) / LINGER }
/** How large a tile of each layer is when the film begins (the side of a square as large), before `big`. */
const SIZE = [0, 0.1, 0.088, 0.083, 0.083, 0.08, 0.08, 0.08, 0.08]
/** That suits 39 tiles; fewer are larger and more are smaller, to fill the picture as well. */
const roomFor = n => clamp(Math.sqrt(39 / n), 0.6, 1.7)
/** What the figure and the year take up, with some air round them; it grows as the camera comes nearer. */
const figure = (t) => { const g = Math.min(1, t / LENGTH / 0.93); return { x: -0.047 - 0.014 * g, y: -0.064 - 0.045 * g, w: 0.094 + 0.028 * g, h: 0.18 + 0.095 * g } }
const shared = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
const clamp = (x, a, b) => Math.min(b, Math.max(a, x))

/** The seconds after it is taken at which a tile on its way out is looked at. */
const SWEEP = [0.2, 0.4, 0.6, 0.8, 1]

function search({ works, tries, seed, start, only }) {
  const random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647 }
  const n = works.length, many = works.map((_, i) => i), layer = works.map(w => w.layer)
  // Each as large as its layer asks for, some more and some less; a highlight hardly less.
  const sizes = works.map((w, i) => { const c = chance(i * 13 + 5); return SIZE[w.layer] * roomFor(n) * (w.big ?? 1) * (w.big || w.clear ? 0.95 + 0.22 * c : 0.82 + 0.42 * c) })
  // The moments, dealt out layer by layer: the rhythm is always exact, only who goes when within its layer is tried.
  const row = [...many].sort((a, b) => layer[a] - layer[b] || (start ? start[a][3] - start[b][3] : (works[a].big || works[a].clear ? 1 : 0) - (works[b].big || works[b].clear ? 1 : 0) || random() - 0.5))
  const steps = row.map((i, k) => (k ? PACE[layer[i]] : 0)), whole = steps.reduce((a, b) => a + b, 0) || 1, turn = []
  let when = FIRST; row.forEach((i, k) => { when += steps[k] * (LAST - FIRST) / whole; turn[i] = when })
  // From when on the highlights of a layer go; and when the first two layers are gone.
  const long = many.map((i) => { const own = row.filter(j => layer[j] === layer[i]); return turn[own[own.filter(j => !(works[j].big > 1) && !works[j].clear).length] ?? own[0]] })
  const open = Math.max(...many.filter(i => layer[i] <= 2).map(i => turn[i])) + 0.4
  const free = works.map(w => w.layer === 1 || w.clear || (w.big && w.layer <= 3))

  /** All that is needed about a tile, for the seconds looked at: its box while it hangs, and when it is pulled away. */
  const build = (i, [x, y, size, at]) => {
    const w = size * Math.sqrt(works[i].ratio), deep = depthAt(at), tile = { x, y, w, h: w / works[i].ratio, passes: deep * LENGTH * LINGER }
    // How far it hangs over the picture's edge when it is taken: a little is right.
    const b = boxAt(tile, at), over = Math.max(0, Math.max(-0.5 - b.x, b.x + b.w - 0.5, -HIGH - b.y, b.y + b.h - HIGH) - (layer[i] < 4 ? 0.3 : 0.12) * Math.sqrt(b.w * b.h))
    // Where it is while it is pulled across the picture.
    const pull = x ? pullOf({ ...tile, pull: at }, i, LENGTH) : null
    const sweep = pull ? SWEEP.map((s) => { const q = boxAt(tile, at + s), gone = way(pull, s); return q && { t: at + s, x: q.x + pull.dx * gone, y: q.y + pull.dy * gone, w: q.w, h: q.h } }).filter(Boolean) : []
    return { tile, sweep, place: [x, y, size, at], at, deep, over, edge: edgeOf(tile), boxes: LOOK.map(t => (t <= at + 0.4 ? boxAt(tile, t) : null)) }
  }
  // Points all over the picture, off the figure, that should have a tile not far away.
  const spots = []
  for (let j = 0; j < 7; j++) for (let i = 0; i < 12; i++) { const x = (i + 0.5) / 12 - 0.5, y = ((j + 0.5) / 7 - 0.5) * 2 * HIGH; if (Math.abs(x) > 0.07 || y < -0.13) spots.push([x, y]) }
  const HOLES = [0, 3, 6, 9, 12], share = [8, 3, 0.8, 0.4, 0.2]

  /** What is wrong with a tile by itself, and between two. */
  const alone = (i, q) => {
    const size = sizes[i], [x, y] = q.place
    // Taken at the picture's edge, not before; but the first layer hangs round the middle.
    let bad = 900 * q.over + (layer[i] > 1 ? 3 * Math.max(0, q.edge - q.at) : 0) + 60000 * (q.place[2] - size) ** 2
    const far = Math.hypot(x, 1.25 * y)
    if (layer[i] === 1) bad += 9000 * Math.max(0, far - 0.22) ** 2
    if (works[i].near) bad += 12000 * Math.max(0, far - works[i].near) ** 2 + 60 * Math.max(0, long[i] + 0.7 - q.at) ** 2
    // What follows it hangs round that, out to the sides of the picture.
    if (layer[i] === 2 || layer[i] === 3) bad += 90 * Math.max(0, 0.86 - Math.hypot(x / 0.5, y / HIGH)) ** 2
    if (works[i].big || works[i].clear) bad += (works[i].clear ? 40 : 4) * Math.max(0, long[i] - q.at) ** 2
    // Over the edge from the beginning, or too near it to hang there for a while.
    const s = q.boxes[0], air = SPARE * Math.sqrt(s.w * s.h), over = Math.max(-0.5 - s.x, s.x + s.w - 0.5, -HIGH - s.y, s.y + s.h - HIGH) + (layer[i] < 4 ? 0.3 : 1) * air
    if (over > 0) bad += 12 + 2000 * over
    LOOK.forEach((t, k) => { const b = q.boxes[k]; if (b) bad += 9000 * shared(b, figure(t)) / (b.w * b.h) ** 0.5 })
    return bad
  }
  const pair = (i, j, a, b) => {
    const [near, far, u, v] = a.at < b.at ? [a, b, j, i] : [b, a, i, j]
    let bad = 0
    for (let k = 0; k < LOOK.length; k++) {
      const p = near.boxes[k], q = far.boxes[k]
      if (!p || !q) continue
      const both = shared(p, q)
      if (!both) continue
      const part = both / Math.min(p.w * p.h, q.w * q.h)
      // The first layer and the highlights of the next two are never covered, but for a corner. The layers at the back may be while the first two are there, though not
      // wholly, and hardly once these are gone.
      bad += free[u] ? (part > 0.06 ? 10 + 220 * (part - 0.06) : 0.4) : layer[u] > 3 && LOOK[k] > open ? 0.3 + 70 * Math.max(0, part - 0.08) : 0.3 * part + 16 * part * part
    }
    // Nor does one that is pulled away go across a highlight on its way out, but for the first layer, which is in front of all.
    if (layer[v] > 1 && (free[u] || layer[u] > 3)) for (const p of near.sweep) {
      const q = boxAt(far.tile, p.t), both = q ? shared(p, q) : 0
      if (both) bad += 0.3 + 8 * both / (q.w * q.h)
    }
    // Neighbours whose edges or middles line up look like a table.
    for (const k of [0, 5, 10]) {
      const p = a.boxes[k], q = b.boxes[k]
      if (!p || !q) continue
      const beside = Math.max(p.x, q.x) - Math.min(p.x + p.w, q.x + q.w), above = Math.max(p.y, q.y) - Math.min(p.y + p.h, q.y + q.h), line = d => Math.max(0, 1 - Math.abs(d) / 0.022)
      if (beside < 0.05 && beside > above) bad += 1.6 * (line(p.y - q.y) + line(p.y + p.h - q.y - q.h) + line(p.y + p.h / 2 - q.y - q.h / 2)) + 0.8 * Math.max(0, 1 - Math.abs(beside) / 0.007)
      else if (above < 0.05 && above >= beside) bad += 1.6 * (line(p.x - q.x) + line(p.x + p.w - q.x - q.w) + line(p.x + p.w / 2 - q.x - q.w / 2)) + 0.8 * Math.max(0, 1 - Math.abs(above) / 0.007)
    }
    const p = a.boxes[0], q = b.boxes[0]
    if (works[i].project === works[j].project) bad += (works[i].file === works[j].file ? 12 : 1.6) * Math.exp(-Math.hypot(p.x + p.w / 2 - q.x - q.w / 2, p.y + p.h / 2 - q.y - q.h / 2) / 0.09)
    return bad
  }
  const together = (all) => {
    let bad = 0
    // Each layer more or less on both sides of the figure, and not four pulls in a row to the same side.
    for (let l = 1; l < SIZE.length; l++) { const who = many.filter(i => layer[i] === l); if (who.length > 1) bad += 100 * (who.reduce((s, i) => s + all[i].place[0], 0) / who.length) ** 2 }
    const side = [...all].sort((a, b) => a.at - b.at).map(q => q.place[0] > 0)
    for (let k = 3; k < n; k++) if (side[k] === side[k - 1] && side[k] === side[k - 2] && side[k] === side[k - 3]) bad += 2
    HOLES.forEach((k, h) => { for (const [x, y] of spots) {
      let least = 0.09
      for (const q of all) {
        const b = q.boxes[k]
        if (!b) continue
        const l = b.x - x, r = x - b.x - b.w, u = b.y - y, d = y - b.y - b.h, dx = l > 0 ? l : r > 0 ? r : 0, dy = u > 0 ? u : d > 0 ? d : 0, far = dx * dx + dy * dy
        if (far < least) least = far
      }
      if (least > 0.0009) bad += share[h] * 170 * (Math.sqrt(least) - 0.03) ** 2
    } })
    return bad
  }

  const wide = i => (layer[i] === 1 ? [0.36, 0.3] : layer[i] > 4 ? [0.6, 0.36] : [0.92, 0.48])
  const all = works.map((w, i) => build(i, start ? [...start[i].slice(0, 3), turn[i]] : [(random() - 0.5) * wide(i)[0], (random() - 0.5) * wide(i)[1], sizes[i], turn[i]]))
  let group = together(all)
  const moving = only ?? many, any = () => moving[Math.floor(random() * moving.length)]
  const one = (i, q) => { let bad = alone(i, q); for (let j = 0; j < n; j++) if (j !== i) bad += pair(i, j, q, all[j]); return bad }
  for (let s = 0; s < tries; s++) {
    // From places that are there already only small steps are taken, so that each tile stays about where it is.
    const cool = 1 - s / tries, heat = (start ? 0.4 : 14) * cool ** 2 + 0.01, step = 0.02 + (start ? 0.08 : 0.5) * cool ** 1.5, i = any()
    const [x, y, size, at] = all[i].place, jump = !start && random() < 0.06
    // Two may also change places, or, in one layer, their moments.
    if (random() < 0.2) {
      const j = any(), places = !start && random() < 0.5
      if (i === j || (!places && layer[i] !== layer[j])) continue
      const a = all[i], b = all[j], before = one(i, a) + one(j, b) - pair(i, j, a, b)
      all[i] = build(i, places ? [...b.place.slice(0, 2), size, at] : [x, y, size, b.at]); all[j] = build(j, places ? [x, y, ...b.place.slice(2)] : [...b.place.slice(0, 3), at])
      const now = together(all), after = one(i, all[i]) + one(j, all[j]) - pair(i, j, all[i], all[j])
      if (after + now - before - group < -heat * Math.log(random())) group = now
      else { all[i] = a; all[j] = b }
      continue
    }
    const most = sizes[i], [wx, wy] = wide(i)
    const next = jump ? [(random() - 0.5) * wx, (random() - 0.5) * wy, size, at]
      : [clamp(x + (random() - 0.5) * 0.3 * step, -0.47, 0.47), clamp(y + (random() - 0.5) * 0.2 * step, -0.26, 0.26), clamp(size * (1 + (random() - 0.5) * 0.4 * step), 0.85 * most, 1.15 * most), at]
    const old = all[i], fresh = build(i, next), before = one(i, old), after = one(i, fresh)
    all[i] = fresh
    const now = after - before < heat * 20 ? together(all) : Infinity
    if (after + now - before - group < -heat * Math.log(random())) group = now
    else all[i] = old
  }
  let sum = group
  for (let i = 0; i < n; i++) { sum += alone(i, all[i]); for (let j = 0; j < i; j++) sum += pair(i, j, all[i], all[j]) }
  return { sum, group, places: all.map(q => q.place) }
}
if (!isMainThread && workerData?.works) parentPort.postMessage(search(workerData))

/** Several goes from different beginnings, side by side; the best one counts. `start`: places to begin with and keep close to (across, down, size, moment); `only`: the tiles that may move. */
export async function arrange(works, { start = null, only = null, tries = only ? 2500 * only.length : start ? 45000 : 160000, goes = 8 } = {}) {
  const all = await Promise.all(Array.from({ length: goes }, (_, i) => new Promise((done, fail) => {
    new Worker(new URL(import.meta.url), { workerData: { works, tries, seed: i + 1, start, only } }).on('message', done).on('error', fail)
  })))
  const { places } = all.reduce((a, b) => (b.sum < a.sum ? b : a)), round = (v, d) => Number(v.toFixed(d))
  console.log('how much is wrong, the least counts:', all.map(a => `${a.sum.toFixed(1)} (${a.group.toFixed(1)} of it gaps and rhythm)`).join(', '))
  return works.map(({ clear, near, ...w }, i) => { const [x, y, size, at] = places[i], wide = size * Math.sqrt(w.ratio); return { ...w, ratio: round(w.ratio, 5), x: round(x, 4), y: round(y, 4), w: round(wide, 4), passes: round(depthAt(at), 4), pull: round(at / LENGTH, 5) } })
}
