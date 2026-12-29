import { BufferAttribute, BufferGeometry, ClampToEdgeWrapping, DoubleSide, FrontSide, Group, ImageBitmapLoader, InstancedBufferAttribute, InstancedBufferGeometry, LinearMipmapLinearFilter, Mesh, MeshPhysicalNodeMaterial, RepeatWrapping, Texture } from 'three/webgpu'
import { attribute, cameraViewMatrix, float, mix, normalize, output, positionGeometry, positionWorld, smoothstep, texture, varying, vec2, vec3, vec4 } from 'three/tsl'
import { random } from './noise.js'
import { SHOT } from './shot.js'
import { cloudLight, lowCloud, noise, throughAir } from './world.js'

/**
 * The mountains: the Kitzbuehel Alps, real terrain (public/hills, baked by tools/terrain/build_peaks.py;
 * its credit line is in CREDITS.md and must be shown). Laid at their true size and distance, 0.8 to 16 km,
 * turned so SHOT.azimuth of the bake stands behind the figure, on a finer grid than the bake's own over the
 * part the camera sees, and with its forest planted tree by tree.
 */
const deg = Math.PI / 180
const COLUMNS = 1500, ROWS = 760, HALF = 36
export const GRID = [COLUMNS, ROWS]

function read(data) {
  const h = new DataView(data)
  if (h.getUint32(0, true) !== 0x50454B53 || h.getUint32(4, true) !== 3) throw new Error('peaks.bin is not the version this reads')
  const cols = h.getUint32(8, true), rows = h.getUint32(12, true)
  let at = 40
  const take = (T, n) => { const a = new T(data.slice(at, at + n * T.BYTES_PER_ELEMENT)); at += a.byteLength; return a }
  return { cols, rows, rMin: h.getFloat32(24, true), rMax: h.getFloat32(28, true), offsets: take(Float32Array, cols), radii: take(Float32Array, rows), heights: take(Int16Array, cols * rows), cover: take(Uint8Array, cols * rows) }
}

const cubic = (a, b, c, d, t) => b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))
function hash(x, y) { let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263); n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296 }
const ease = t => t * t * (3 - 2 * t)
function rough(x, z) {
  const X = Math.floor(x), Z = Math.floor(z), u = ease(x - X), v = ease(z - Z)
  return (hash(X, Z) * (1 - u) + hash(X + 1, Z) * u) * (1 - v) + (hash(X, Z + 1) * (1 - u) + hash(X + 1, Z + 1) * u) * v
}
/** Folds, gullies and knolls finer than the bake holds: ridged, a few sizes, in metres. */
function relief(x, z) {
  let h = 0
  for (const [size, tall] of [[310, 26], [140, 13], [62, 6.5], [27, 2.6]]) h += tall * (Math.abs(2 * rough(x / size + 31.7, z / size - 12.3) - 1) - 0.5)
  return h
}

/** The land at a bearing off the view's middle (degrees) and a distance: its height, cover and wood, and its place in the bake. */
function sampler(data) {
  const d = read(data), { cols, rows } = d, span = Math.log(d.rMax / d.rMin)
  const at = (a, i, j) => a[Math.max(0, Math.min(rows - 1, j)) * cols + ((i % (cols - 1)) + cols - 1) % (cols - 1)]
  const column = (round) => {
    const off = ((SHOT.azimuth + round + 180) % 360 + 360) % 360 - 180
    let i = 0, hi = cols - 1
    while (hi - i > 1) { const m = (i + hi) >> 1; if (d.offsets[m] <= off) i = m; else hi = m }
    return { round, i, fi: (off - d.offsets[i]) / (d.offsets[i + 1] - d.offsets[i]), rx: Math.sin(off * deg), rz: -Math.cos(off * deg), sx: Math.sin(round * deg), sz: -Math.cos(round * deg) }
  }
  const place = ({ i, fi, rx, rz }, r) => {
    const fr = Math.min(rows - 1, Math.max(0, (Math.log(r / d.rMin) / span) * (rows - 1)))
    const j = Math.min(rows - 2, Math.floor(fr)), fj = fr - j
    const line = q => cubic(at(d.heights, i - 1, q), at(d.heights, i, q), at(d.heights, i + 1, q), at(d.heights, i + 2, q), fi)
    const x = rx * r, z = rz * r
    const h = cubic(line(j - 1), line(j), line(j + 1), line(j + 2), fj) / 10 + relief(x, z) * Math.min(1, Math.max(0.25, (r - 900) / 1200))
    const cv = (at(d.cover, i, j) * (1 - fi) + at(d.cover, i + 1, j) * fi) * (1 - fj) + (at(d.cover, i, j + 1) * (1 - fi) + at(d.cover, i + 1, j + 1) * fi) * fj
    // Spruce where the bake says forest, its edge frayed by groups of trees and running up the gullies.
    const fray = (rough(x / 170, z / 170) - 0.5) * 1.1 + (rough(x / 48 + 9, z / 48) - 0.5) * 0.7
    const wood = Math.max(0, Math.min(1, 1.5 - (cv / 85) * 1.7 + fray)) * Math.min(1, Math.max(0.12, (r - 900) / 500))
    return { h, cv, wood, x, z, u: (i + fi) / (cols - 1), v: fr / (rows - 1) }
  }
  return { column, place, rMin: d.rMin, span }
}

function land({ column, place, rMin, span }) {
  const n = COLUMNS * ROWS
  const position = new Float32Array(n * 3), uv = new Float32Array(n * 2), real = new Float32Array(n * 3), wood = new Float32Array(n)
  // More rows where the slopes that face the camera are (2 to 6 km).
  const rowAt = Array.from({ length: ROWS }, (_, k) => { const s = k / (ROWS - 1); return s < 0.12 ? (s / 0.12) * 0.26 : s < 0.88 ? 0.26 + ((s - 0.12) / 0.76) * 0.46 : 0.72 + ((s - 0.88) / 0.12) * 0.28 })
  for (let c = 0; c < COLUMNS; c++) {
    const col = column(-HALF + (2 * HALF * c) / (COLUMNS - 1))
    for (let k = 0; k < ROWS; k++) {
      const r = rMin * Math.exp(span * rowAt[k]), q = place(col, r), v = k * COLUMNS + c
      position.set([col.sx * r, q.h - SHOT.shelf, col.sz * r], v * 3)
      real.set([q.x, q.h, q.z], v * 3)
      uv.set([q.u, q.v], v * 2)
      wood[v] = q.wood
    }
  }
  const index = new Uint32Array((ROWS - 1) * (COLUMNS - 1) * 6)
  let o = 0
  for (let k = 0; k < ROWS - 1; k++) for (let c = 0; c < COLUMNS - 1; c++) {
    const p = k * COLUMNS + c, q = p + 1, p1 = p + COLUMNS, q1 = p1 + 1
    index[o++] = p; index[o++] = q; index[o++] = p1; index[o++] = q; index[o++] = q1; index[o++] = p1
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(position, 3))
  g.setAttribute('uv', new BufferAttribute(uv, 2))
  g.setAttribute('real', new BufferAttribute(real, 3))
  g.setAttribute('wood', new BufferAttribute(wood, 1))
  g.setIndex(new BufferAttribute(index, 1))
  g.computeVertexNormals()
  return g
}

/* ------------------------------------------------ the forest, tree by tree --- */

/** A spruce 1 m tall, of drooping skirts. `open` is how much light reaches a point of it. */
function treeShape(seed) {
  const r = random(seed), p = [], n = [], s = [], ix = []
  const v = (x, y, z, nx, ny, nz, open) => { p.push(x, y, z); const l = Math.hypot(nx, ny, nz); n.push(nx / l, ny / l, nz / l); s.push(open); return p.length / 3 - 1 }
  const tiers = 7, sides = 7
  for (let t = 0; t < tiers; t++) {
    const f = t / tiers, base = 0.06 + 0.94 * f * 0.9, top = Math.min(1, base + 0.3 * (1 - f * 0.45)), wide = 0.155 * (1 - f) ** 0.85 + 0.018
    const turn = r() * 6.283, lean = (r() - 0.5) * 0.02
    const tip = v(lean, top, 0, 0, 1, 0, 0.9)
    const ring = Array.from({ length: sides }, (_, k) => { const a = turn + (k / sides) * 6.283, R = wide * (0.72 + 0.5 * r()); return v(Math.cos(a) * R, base - 0.02 * r(), Math.sin(a) * R, Math.cos(a), 0.55, Math.sin(a), 0.42 + 0.3 * f + 0.3 * r()) })
    for (let k = 0; k < sides; k++) ix.push(tip, ring[(k + 1) % sides], ring[k])
  }
  const g = new InstancedBufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3))
  g.setAttribute('normal', new BufferAttribute(new Float32Array(n), 3))
  g.setAttribute('open', new BufferAttribute(new Float32Array(s), 1))
  g.setIndex(ix)
  return g
}

function forest(from) {
  const kinds = [3, 8, 21, 34].map(seed => ({ shape: treeShape(seed), list: [] }))
  const STEP = 5.2
  for (let r = 900; r < 5600; r += STEP) {
    const turn = STEP / r / deg
    for (let a = -31; a < 31; a += turn) {
      const kr = Math.round(r / STEP), ka = Math.round(a / turn)
      const h0 = hash(kr, ka + 40000), h1 = hash(kr + 7919, ka), h2 = hash(kr, ka + 104729)
      const col = from.column(a + (h1 - 0.5) * turn), rr = r + (h2 - 0.5) * STEP
      const q = from.place(col, rr)
      // Forest, and a scatter of lone trees and bushes over the pasture.
      const lone = 0.0015 + 0.16 * Math.max(0, rough(q.x / 120, q.z / 120) - 0.7) / 0.3 * rough(q.x / 33, q.z / 33)
      if (h0 > Math.max(q.wood * q.wood * 0.95, lone * (q.cv < 100 ? 1 : 0.2))) continue
      const low = q.h < 420 && hash(ka, kr + 5) < (q.wood > 0.6 ? 0.12 : 0.45)
      const k = Math.floor(h1 * 4)
      const tall = (low ? 4 + 5 * h2 : 7.5 + 8.5 * hash(ka + 3, kr)) * (q.wood < 0.35 ? 0.72 : 1) * (q.h > 760 ? 0.6 : 1)
      kinds[k].list.push(col.sx * rr, q.h - SHOT.shelf - 0.5, col.sz * rr, tall, h1 * 6.283, h2, q.x, q.z)
    }
  }
  const m = new MeshPhysicalNodeMaterial({ roughness: 1, metalness: 0, side: DoubleSide })
  const spot = attribute('spot', 'vec4'), more = attribute('more', 'vec4')
  const c = more.x.cos(), s = more.x.sin()
  const spun = v => vec3(c.mul(v.x).sub(s.mul(v.z)), v.y, s.mul(v.x).add(c.mul(v.z)))
  m.positionNode = spun(positionGeometry).mul(spot.w).add(spot.xyz)
  m.normalNode = normalize(cameraViewMatrix.mul(vec4(varying(spun(attribute('normal', 'vec3'))), 0)).xyz)
  const open = varying(attribute('open', 'float')), own = varying(more.y)
  const patch = texture(noise, varying(more.zw).div(1500)).g
  const green = mix(vec3(0.017, 0.035, 0.016), vec3(0.036, 0.058, 0.02), smoothstep(0.35, 0.65, patch.mul(0.5).add(own.mul(0.5))))
  m.colorNode = green.mul(open.mul(1.1).add(0.1)).mul(own.mul(0.4).add(0.8))
  m.aoNode = open.mul(open).mul(0.75)
  m.specularIntensityNode = float(0)
  m.outputNode = seenFar(output.rgb)
  const group = new Group()
  let trees = 0
  kinds.forEach(({ shape, list }) => {
    const count = list.length / 8
    trees += count
    const spots = new Float32Array(count * 4), mores = new Float32Array(count * 4)
    for (let t = 0; t < count; t++) { for (let k = 0; k < 4; k++) { spots[t * 4 + k] = list[t * 8 + k]; mores[t * 4 + k] = list[t * 8 + 4 + k] } }
    shape.setAttribute('spot', new InstancedBufferAttribute(spots, 4))
    shape.setAttribute('more', new InstancedBufferAttribute(mores, 4))
    shape.instanceCount = count
    const mesh = new Mesh(shape, m)
    mesh.frustumCulled = false
    group.add(mesh)
  })
  group.userData.trees = trees
  return group
}

/** What is seen of a far place: under the clouds' shadows, through the air and the low cloud. */
const seenFar = colour => vec4(lowCloud(throughAir(colour.clamp(0, 0.6).mul(cloudLight(positionWorld.xz).mul(0.6).add(0.4)), positionWorld), positionWorld), 1)

function picture(file) {
  const t = new Texture()
  t.flipY = false
  t.wrapS = RepeatWrapping
  t.wrapT = ClampToEdgeWrapping
  t.minFilter = LinearMipmapLinearFilter
  t.anisotropy = 16
  return new Promise((done, fail) => new ImageBitmapLoader().setOptions({ imageOrientation: 'none', premultiplyAlpha: 'none', colorSpaceConversion: 'none' }).load(file, (b) => { t.image = b; t.needsUpdate = true; done(t) }, undefined, fail))
}

/** The bake's axes (x, z) turned into the scene's, as the land was. */
const turnWith = (v) => {
  const a = SHOT.azimuth * deg
  // The bake's normals are in the app's axes: 'behind the device' is (-3.2, -6) there. First to bearing axes, then by the shot's turn.
  const l = Math.hypot(3.2, 6), bx = -3.2 / l, bz = -6 / l, rx = -bz, rz = bx
  const ahead = v.x.mul(bx).add(v.y.mul(bz)), right = v.x.mul(rx).add(v.y.mul(rz))
  const s = Math.sin(a), c = Math.cos(a)
  return vec2(right.mul(c).sub(ahead.mul(s)), ahead.mul(-c).sub(right.mul(s)))
}

export async function makePeaks() {
  const [data, detail] = await Promise.all([fetch('/hills/peaks.bin').then(r => r.arrayBuffer()), picture('/hills/peaks_detail.png')])
  const from = sampler(data)
  const geometry = land(from)
  const m = new MeshPhysicalNodeMaterial({ roughness: 0.95, metalness: 0, side: FrontSide })
  const place = varying(attribute('real', 'vec3')), wood = varying(attribute('wood', 'float'))
  const d = texture(detail, attribute('uv', 'vec2'))
  const n = (scale, sx, sz, ch) => texture(noise, place.xz.div(scale).add(vec2(sx, sz)))[ch]

  // The land's own normal from the bake (finer than the mesh), the mesh's where trees stand on it.
  const level = turnWith(d.rg.mul(2).sub(1))
  const baked = vec3(level.x, float(1).sub(level.dot(level)).max(0.02).sqrt(), level.y)
  const mesh = varying(attribute('normal', 'vec3'))
  const tree = smoothstep(0.12, 0.45, wood.add(n(210, 0.2, 0.5, 'b').sub(0.5).mul(0.5)))
  const lumps = vec2(n(330, 0.1, 0.7, 'r').sub(n(330, 0.107, 0.7, 'r')), n(330, 0.1, 0.7, 'r').sub(n(330, 0.1, 0.707, 'r'))).mul(1.1)
  const N = normalize(mix(baked.add(vec3(lumps.x, 0, lumps.y)), mesh, float(0.72)))
  m.normalNode = normalize(cameraViewMatrix.mul(vec4(N, 0)).xyz)

  const hollow = smoothstep(0.38, 0.85, d.a), ridge = smoothstep(0.42, 0.12, d.a)
  const stands = n(1900, 0.3, 0.1, 'g').mul(0.6).add(n(640, 0.8, 0.2, 'r').mul(0.4))
  const speck = n(75, 0.5, 0.5, 'a')
  // Spruce, dark and a little blue, with lighter larch and broadleaf among it.
  const spruce = mix(vec3(0.016, 0.032, 0.017), vec3(0.036, 0.062, 0.022), smoothstep(0.35, 0.7, stands)).mul(speck.mul(0.9).add(0.55))
  const dry = smoothstep(0.42, 0.66, n(1300, 0.6, 0.9, 'b').mul(0.6).add(n(260, 0.4, 0.3, 'g').mul(0.4)).add(ridge.mul(0.1)))
  const pasture = mix(vec3(0.04, 0.078, 0.024), vec3(0.074, 0.096, 0.032), dry).mul(speck.mul(0.35).add(0.83)).mul(mix(float(1), float(0.72), hollow))
  // Bare rock where it is steepest.
  const steep = smoothstep(0.74, 0.6, N.y.add(n(420, 0.9, 0.1, 'r').sub(0.5).mul(0.3))).mul(tree.oneMinus())
  m.colorNode = mix(mix(pasture, vec3(0.115, 0.108, 0.098).mul(speck.mul(0.7).add(0.6)), steep.mul(0.8)), spruce, tree)
  m.aoNode = mix(float(1), float(0.62), hollow).mul(mix(float(1), float(0.72), tree))
  m.specularIntensityNode = float(0)

  m.outputNode = seenFar(output.rgb)
  const meshOf = new Mesh(geometry, m)
  meshOf.frustumCulled = false
  meshOf.receiveShadow = false
  const group = new Group()
  const woods = forest(from)
  group.add(meshOf, woods)
  return { group, trees: woods.userData.trees }
}
