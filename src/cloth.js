/**
 * The reel's tiles as cloth. While a tile can be read it hangs in the air and ripples; when it comes to the picture's edge it
 * is taken by its outer side and pulled away, and the rest trails after in folds.
 *
 * The cloth is a grid of points held together by links (extended position based dynamics, Macklin et al. 2016, in small
 * steps). Every tile is played through once, before anything is shown, and its points are kept for each frame: so any moment
 * can be drawn on its own, and the film, the slider and the live page show the same folds. No page or card needed here.
 *
 * Lengths are the tile's own: 1 is the side of a square as large as the tile; x right, y down, z towards the eye, from its middle.
 */
export const HIGH = 9 / 16 / 2
/** The eye's distance from the picture, in picture widths: how much nearer parts of a cloth look larger. */
export const FOCAL = 1.2
export const FPS = 30
export const chance = n => { const v = Math.sin(n * 127.1 + 11.7) * 43758.5453; return v - Math.floor(v) }
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x))
const ease = (x) => { const t = clamp(x); return t * t * (3 - 2 * t) }

/** A tile's box at a moment, in picture widths from the picture's middle; null once the eye has passed it. */
export const boxAt = ({ x, y, w, h, passes }, t) => {
  if (t >= passes - 0.02) return null
  const k = passes / (passes - t)
  return { x: (x - w / 2) * k, y: (y - h / 2) * k, w: w * k, h: h * k }
}
export const seen = b => !!b && b.x < 0.5 && b.x + b.w > -0.5 && b.y < HIGH && b.y + b.h > -HIGH

/** How finely a tile is divided: about square cells, some 340 of them. */
export const gridOf = (ratio) => { const across = Math.round(Math.sqrt(340 * ratio)); return [across, Math.round(across / ratio)] }

/** Held in place by this much (per second squared), moved by the air by this much, slowed by it across and along the cloth. */
const STARCH = 42, BREEZE = 2.1, ACROSS = 7, ALONG = 0.7
/** Once it is pulled: how heavy it is, how far the hand reaches into it, and how much it gathers what it holds. */
const WEIGHT = 1.5, HAND = 0.17, GATHER = 0.5
/** How easily it shears and bends (0 not at all). It does not stretch. */
const SHEAR = 2e-5, BEND = 6e-4
/** Seconds the hand takes to close, before it pulls. */
const GRAB = 0.3
/** A tile is taken when it is this near the picture's edge, in its own size: most of the pull is then to be seen. */
export const SPARE = 0.3
/** As cloth the tiles are gone sooner than flat ones, which fly on past the edge. So they come this much more slowly, to last the film. */
export const LINGER = 1.32

/** When a tile has grown until only SPARE is left between it and the nearest edge. */
export function edgeOf({ x, y, w, h, passes }) {
  const spare = SPARE * Math.sqrt(w * h), grown = Math.min(0.5 / (Math.abs(x) + w / 2 + spare), HIGH / (Math.abs(y) + h / 2 + spare))
  return grown > 1 ? passes * (1 - 1 / grown) : 0
}

/** When a tile is pulled away (at its own moment, `pull`, or else at the picture's edge), which way, how far (picture widths) and how long that takes. */
export function pullOf(tile, i, length) {
  if (!seen(boxAt(tile, 0))) return null
  let at = edgeOf(tile)
  // Those at the edge from the beginning go one after the other in the first seconds; the last are away before the end.
  at = tile.pull ? tile.pull : at === 0 ? 0.5 + 2.6 * chance(i * 17 + 3) : Math.min(at + 0.25 * chance(i * 5 + 1), length - 2.4)
  const b = boxAt(tile, at), side = Math.sign(tile.x) || 1
  // Out to the side, more than straight away from the middle.
  let dx = side * (Math.abs(tile.x) * 1.7 + 0.03), dy = tile.y
  const all = Math.hypot(dx, dy); dx /= all; dy /= all
  // Until nothing of the box is left in the picture.
  const outX = dx > 0 ? (0.5 - b.x) / dx : (-0.5 - b.x - b.w) / dx, outY = dy > 0 ? (HIGH - b.y) / dy : dy < 0 ? (-HIGH - b.y - b.h) / dy : Infinity
  const far = Math.min(outX, outY) + 0.03
  return { at, dx, dy, far, long: 0.85 + 1.1 * far }
}

/** How far along its way the hand is, `s` seconds after it begins to pull: quicker and quicker. */
export const way = ({ far, long }, s) => { const u = Math.max(0, s / long); return far * (u < 1 ? u * u * (1.5 - 0.5 * u) : 1 + (u - 1) * 1.5) }

/**
 * Plays one tile through. Returns its points for every frame until it has left: `points` holds x, y, z in 1 / FINE, with
 * the hand's way (`hand`, x and y for each frame) taken off, so that small numbers are enough.
 */
export const FINE = 12000
export function bake(tile, i, length) {
  const pull = pullOf(tile, i, length), ratio = tile.w / tile.h, [across, down] = gridOf(ratio)
  const nx = across + 1, ny = down + 1, n = nx * ny, unit = Math.sqrt(tile.w * tile.h), a = Math.sqrt(ratio), b = 1 / a
  if (!pull) return { nx, ny, frames: 0, points: new Int16Array(0), hand: new Float32Array(0), pull }
  const home = new Float64Array(n * 3), pos = new Float64Array(n * 3), prev = new Float64Array(n * 3), vel = new Float64Array(n * 3), normal = new Float64Array(n * 3)
  const held = new Uint8Array(n), light = new Float64Array(n).fill(1), gust = new Float64Array(n), reach = new Float64Array(n), loose = new Float64Array(n)
  for (let j = 0; j < ny; j++) for (let q = 0; q < nx; q++) {
    const k = j * nx + q, u = q / across, v = j / down
    home[k * 3] = (u - 0.5) * a; home[k * 3 + 1] = (v - 0.5) * b
    // The edges move more freely than the middle.
    loose[k] = 0.55 + 0.9 * Math.max(Math.abs(u - 0.5), Math.abs(v - 0.5)) ** 2 * 4
  }
  pos.set(home)
  // The hand: on the side that leads, somewhat above or below its middle.
  const lead = Math.min(a / 2 / Math.abs(pull.dx), b / 2 / Math.abs(pull.dy || 1e-9)), slip = (chance(i * 7 + 2) - 0.5) * 0.55
  const upright = a / 2 / Math.abs(pull.dx) < b / 2 / Math.abs(pull.dy || 1e-9)
  const gx = clamp(pull.dx * lead + (upright ? 0 : slip * a), -a / 2, a / 2), gy = clamp(pull.dy * lead + (upright ? slip * b : 0), -b / 2, b / 2)
  for (let k = 0; k < n; k++) { reach[k] = Math.hypot(home[k * 3] - gx, home[k * 3 + 1] - gy); held[k] = reach[k] < HAND ? 1 : 0 }

  const links = []
  const link = (q0, j0, q1, j1, soft) => {
    if (q1 < 0 || q1 >= nx || j1 >= ny) return
    const p = j0 * nx + q0, r = j1 * nx + q1
    links.push([p, r, Math.hypot((q1 - q0) * a / across, (j1 - j0) * b / down), soft, Math.min(reach[p], reach[r])])
  }
  for (let j = 0; j < ny; j++) for (let q = 0; q < nx; q++) {
    link(q, j, q + 1, j, 0); link(q, j, q, j + 1, 0)
    link(q, j, q + 1, j + 1, SHEAR); link(q, j, q - 1, j + 1, SHEAR)
    link(q, j, q + 2, j, BEND); link(q, j, q, j + 2, BEND)
  }
  // From the hand outwards, so that a pull is through the whole cloth in one go.
  links.sort((p, r) => p[4] - r[4])
  const m = links.length, one = Uint16Array.from(links, l => l[0] * 3), two = Uint16Array.from(links, l => l[1] * 3), first = Uint16Array.from(links, l => l[0]), second = Uint16Array.from(links, l => l[1]), rest = Float64Array.from(links, l => l[2]), soft = Float64Array.from(links, l => l[3])

  const turn = chance(i * 11 + 4) * 6.283, kept = [], hand = []
  const BEFORE = 45
  for (let f = -BEFORE; ; f++) {
    const t0 = (f - 1) / FPS, grabbed = f / FPS > pull.at - GRAB, steps = grabbed ? 16 : 2, h = 1 / FPS / steps, hh = h * h
    // The air: waves that run outwards over the cloth, as it would feel on the way through it.
    for (let j = 0; j < ny; j++) for (let q = 0; q < nx; q++) {
      const k = (j * nx + q) * 3, l = (j * nx + Math.max(0, q - 1)) * 3, r = (j * nx + Math.min(nx - 1, q + 1)) * 3, u = (Math.max(0, j - 1) * nx + q) * 3, d = (Math.min(ny - 1, j + 1) * nx + q) * 3
      const ax = pos[r] - pos[l], ay = pos[r + 1] - pos[l + 1], az = pos[r + 2] - pos[l + 2], bx = pos[d] - pos[u], by = pos[d + 1] - pos[u + 1], bz = pos[d + 2] - pos[u + 2]
      const x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx, s = Math.sqrt(x * x + y * y + z * z) || 1
      normal[k] = x / s; normal[k + 1] = y / s; normal[k + 2] = z / s
      const t = t0 + 0.5 / FPS, along = home[k] * pull.dx + home[k + 1] * pull.dy, side = home[k] * pull.dy - home[k + 1] * pull.dx
      gust[k / 3] = loose[k / 3] * (Math.sin(along * 5.1 - t * 3.3 + turn + Math.sin(side * 2.3 + turn) * 0.8) + 0.6 * Math.sin(along * 8.7 + side * 4.4 - t * 5.2 + turn * 2) + 0.45 * Math.sin(side * 7.3 - along * 3.1 + t * 2.6 + turn * 3))
    }
    if (grabbed) for (let k = 0; k < n; k++) if (held[k]) light[k] = 0
    for (let s = 1; s <= steps; s++) {
      const t = t0 + s * h, since = t - pull.at, free = ease(since / 0.4), hold = STARCH * (1 - free), k0 = tile.passes / (tile.passes - Math.max(0, t))
      const gone = way(pull, since) / (k0 * unit), hx = pull.dx * gone, hy = pull.dy * gone, close = ease((since + GRAB) / GRAB)
      const air = BREEZE * (1 + 1.6 * free)
      for (let k = 0, p = 0; k < n; k++, p += 3) {
        prev[p] = pos[p]; prev[p + 1] = pos[p + 1]; prev[p + 2] = pos[p + 2]
        const X = home[p], Y = home[p + 1]
        if (light[k] === 0) {
          // Taken from where it is, gathered a little, a bit towards the eye.
          const tight = 1 - GATHER * close, lift = 0.05 * Math.cos(reach[k] * 26) * GATHER
          pos[p] += (gx + (X - gx) * tight + hx - pos[p]) * close
          pos[p + 1] += (gy + (Y - gy) * tight + hy - pos[p + 1]) * close
          pos[p + 2] += (lift + 0.1 * close - pos[p + 2]) * close
          continue
        }
        const nX = normal[p], nY = normal[p + 1], nZ = normal[p + 2]
        let vx = vel[p], vy = vel[p + 1], vz = vel[p + 2]
        const into = (vx * nX + vy * nY + vz * nZ) * ACROSS - air * gust[k]
        vx += (-hold * (pos[p] - X) - into * nX - ALONG * vx) * h
        vy += (-hold * (pos[p + 1] - Y) - into * nY - ALONG * vy + WEIGHT * free) * h
        vz += (-hold * pos[p + 2] - into * nZ - ALONG * vz) * h
        pos[p] += vx * h; pos[p + 1] += vy * h; pos[p + 2] += vz * h
      }
      for (let c = 0; c < m; c++) {
        const p = one[c], r = two[c], w0 = light[first[c]], w1 = light[second[c]]
        if (w0 + w1 === 0) continue
        const x = pos[r] - pos[p], y = pos[r + 1] - pos[p + 1], z = pos[r + 2] - pos[p + 2], long = Math.sqrt(x * x + y * y + z * z)
        if (long < 1e-7) continue
        const by = (long - rest[c]) / (w0 + w1 + soft[c] / hh) / long
        pos[p] += x * by * w0; pos[p + 1] += y * by * w0; pos[p + 2] += z * by * w0
        pos[r] -= x * by * w1; pos[r + 1] -= y * by * w1; pos[r + 2] -= z * by * w1
      }
      for (let k = 0, p = 0; k < n; k++, p += 3) {
        if (since > 0 && !held[k]) {
          // No point is ever further from the hand than the cloth between them is long.
          const x = pos[p] - gx - hx, y = pos[p + 1] - gy - hy, z = pos[p + 2] - 0.1, d = Math.sqrt(x * x + y * y + z * z)
          if (d > reach[k]) { const s1 = 1 - (1 - reach[k] / d) * free; pos[p] = gx + hx + x * s1; pos[p + 1] = gy + hy + y * s1; pos[p + 2] = 0.1 + z * s1 }
        }
        vel[p] = (pos[p] - prev[p]) / h; vel[p + 1] = (pos[p + 1] - prev[p + 1]) / h; vel[p + 2] = (pos[p + 2] - prev[p + 2]) / h
      }
    }
    if (f < 0) continue
    const t = f / FPS, k = tile.passes / (tile.passes - t), gone = way(pull, t - pull.at) / (k * unit), hx = pull.dx * gone, hy = pull.dy * gone
    const row = new Int16Array(n * 3)
    let inside = t <= pull.at
    for (let p = 0; p < n * 3; p += 3) {
      row[p] = Math.round((pos[p] - hx) * FINE); row[p + 1] = Math.round((pos[p + 1] - hy) * FINE); row[p + 2] = Math.round(pos[p + 2] * FINE)
      if (inside) continue
      const near = k / (1 - pos[p + 2] * unit * k / FOCAL), x = (tile.x + pos[p] * unit) * near, y = (tile.y + pos[p + 1] * unit) * near
      inside = Math.abs(x) < 0.503 && Math.abs(y) < HIGH + 0.003
    }
    if (!inside || t > length + 0.1) break
    kept.push(row); hand.push(hx, hy)
  }
  const points = new Int16Array(kept.length * n * 3)
  kept.forEach((row, f) => points.set(row, f * n * 3))
  return { nx, ny, frames: kept.length, points, hand: Float32Array.from(hand), pull }
}

/** A tile's points at a moment, into `out` from `at` on, four numbers each (the last is not used). */
export function pose({ nx, ny, frames, points, hand }, t, out, at) {
  const n = nx * ny, x = clamp(t * FPS, 0, frames - 1), f = Math.min(frames - 1, Math.floor(x)), g = Math.min(frames - 1, f + 1), s = x - f, p = f * n * 3, q = g * n * 3
  const hx = hand[f * 2] + (hand[g * 2] - hand[f * 2]) * s, hy = hand[f * 2 + 1] + (hand[g * 2 + 1] - hand[f * 2 + 1]) * s
  for (let k = 0; k < n; k++) {
    out[at + k * 4] = (points[p + k * 3] * (1 - s) + points[q + k * 3] * s) / FINE + hx
    out[at + k * 4 + 1] = (points[p + k * 3 + 1] * (1 - s) + points[q + k * 3 + 1] * s) / FINE + hy
    out[at + k * 4 + 2] = (points[p + k * 3 + 2] * (1 - s) + points[q + k * 3 + 2] * s) / FINE
  }
}
