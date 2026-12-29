import {
  BufferAttribute, BufferGeometry, DoubleSide, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh,
  MeshPhysicalNodeMaterial, MeshStandardNodeMaterial, PhysicalLightingModel, PlaneGeometry, RepeatWrapping, SRGBColorSpace,
  Sphere, TextureLoader, Vector3,
} from 'three/webgpu'
import {
  Fn, attribute, cameraViewMatrix, diffuseColor, float, mix, normalView, normalize, output, positionGeometry, positionViewDirection,
  positionWorld, smoothstep, texture, uniform, varying, vec2, vec3, vec4,
} from 'three/tsl'
import { random } from './noise.js'
import { LIGHT } from './light.js'
import { SHOT } from './shot.js'
import { cloudLight, feet, landHeight, landHeightNode, noise, throughAir, time } from './world.js'

/**
 * The meadow's grass. No levels of detail: one square metre of turf is modelled blade by blade, in VARIANTS different
 * ways, and those squares are laid side by side (each turned one of eight ways) from the lens to the meadow's brow.
 * The blade at the horizon is the same mesh as the blade at the camera; nothing thins, fades or turns to paint.
 * What differs from place to place (height, colour, flowers, wind) comes from the place itself, so no pattern shows.
 */
const VARIANTS = 24
const BLADES = 3700

/* ------------------------------------------------ one square metre --- */

class Turf {
  constructor() { this.p = []; this.n = []; this.c = []; this.i = []; this.f = []; this.r = []; this.root = [0, 0] }
  get count() { return this.p.length / 3 }
  /** colour: linear, kept as its square root in a byte. info: how freely it moves, open to the sky, needs a flower drift, its own number. */
  vert(p, n, c, through, info) {
    this.p.push(p[0], p[1], p[2])
    const l = Math.hypot(n[0], n[1], n[2]) || 1
    this.n.push(Math.round(127 * n[0] / l), Math.round(127 * n[1] / l), Math.round(127 * n[2] / l), 0)
    for (let k = 0; k < 3; k++) this.c.push(Math.round(255 * Math.sqrt(Math.min(1, Math.max(0, c[k])))))
    this.c.push(Math.round(255 * through))
    // Where its plant stands, so the whole plant takes one place's height, wind and flowers. From -0.5 to 1.5 m.
    this.r.push(Math.round(65535 * (this.root[0] + 0.5) / 2), Math.round(65535 * (this.root[1] + 0.5) / 2))
    for (let k = 0; k < 4; k++) this.f.push(Math.round(255 * Math.min(1, Math.max(0, info[k]))))
    return this.count - 1
  }
  tri(a, b, c) { this.i.push(a, b, c) }
}

const CANOPY = 0.075
/** How open to the sky a point this high in the turf is. */
const open = y => { const t = Math.min(1, Math.max(0, y / CANOPY)); return 0.05 + 0.95 * t ** 1.5 }

/**
 * A leaf along a curve: from its root, out along `facing`, `lean` of its length sideways and the tip dropped by `droop`.
 * Its middle is creased, so its two halves catch the light differently.
 */
function leaf(t, { x, z, y0 = 0, length, width, facing, lean, droop, colour, tip, through = 0.8, drift = 0, own, rows = 4, shape = 0 }) {
  if (!t.held) t.root = [x, z]
  const cx = Math.cos(facing), cz = Math.sin(facing)
  const out = length * lean, up = length * Math.sqrt(Math.max(0.05, 1 - lean * lean))
  let last = null
  for (let r = 0; r <= rows; r++) {
    const s = r / rows
    const o = out * s ** 1.6, y = y0 + up * (s - droop * s * s * s)
    const so = out * 1.6 * (s + 0.02) ** 0.6, sy = up * (1 - 3 * droop * s * s)
    const sl = Math.hypot(so, sy) || 1
    // Across the leaf, and its face's normal.
    const nx = -cx * (sy / sl), ny = so / sl, nz = -cz * (sy / sl)
    const w = width * 0.5 * (shape === 0 ? (0.75 + 0.5 * s) * (1 - s ** 2.6) : Math.sin(Math.PI * Math.min(1, 0.12 + 0.88 * s)) ** 0.7)
    const c = colour.map((v, k) => v + (tip[k] - v) * s ** 1.5)
    const info = [Math.min(1, (y / 0.14) ** 1.3), open(y), drift, own]
    if (r === rows) {
      const a = t.vert([x + cx * o, y, z + cz * o], [nx, ny, nz], c, through, info)
      t.tri(last[0], last[1], a)
    } else {
      const k = 0.62
      const a = t.vert([x + cx * o - cz * w, y, z + cz * o + cx * w], [nx - cz * k, ny, nz + cx * k], c, through, info)
      const b = t.vert([x + cx * o + cz * w, y, z + cz * o - cx * w], [nx + cz * k, ny, nz - cx * k], c, through, info)
      if (last) { t.tri(last[0], last[1], a); t.tri(last[1], b, a) }
      last = [a, b]
    }
  }
}

/** A flower: petals round a middle, on a thin stem; it stands only where its drift of flowers is. */
function flower(t, r, { x, z, height, radius, petals, colour, middle, cup, drift, wide }) {
  const own = r(), turn = r() * 6.283, lean = 0.12 + 0.2 * r()
  t.root = [x, z]
  leaf(t, { x, z, length: height, width: 0.0016, facing: turn, lean, droop: 0, colour: [0.05, 0.11, 0.02], tip: [0.07, 0.14, 0.03], drift, own, rows: 3 })
  const top = [x + Math.cos(turn) * height * lean, height * Math.sqrt(1 - lean * lean), z + Math.sin(turn) * height * lean]
  const info = [Math.min(1, (height / 0.14) ** 1.3), 1, drift, own]
  const tilt = [(r() - 0.5) * 0.7, (r() - 0.5) * 0.7]
  const lift = (dx, dz, y) => [top[0] + dx, top[1] + y + dx * tilt[0] + dz * tilt[1], top[2] + dz]
  const mid = t.vert(lift(0, 0, 0.001), [0, 1, 0], middle, 0.5, info)
  for (let p = 0; p < petals; p++) {
    const a = (p / petals) * 6.283 + r() * 0.15, h = (Math.PI / petals) * wide
    const R = radius * (0.9 + 0.2 * r())
    const n = [-Math.cos(a) * cup, 1, -Math.sin(a) * cup]
    const shade = 0.88 + 0.2 * r(), c = colour.map(v => v * shade)
    const l = t.vert(lift(Math.cos(a - h) * R * 0.72, Math.sin(a - h) * R * 0.72, cup * R * 0.55), n, c, 0.7, info)
    const o = t.vert(lift(Math.cos(a) * R, Math.sin(a) * R, cup * R * 0.9), n, c, 0.7, info)
    const e = t.vert(lift(Math.cos(a + h) * R * 0.72, Math.sin(a + h) * R * 0.72, cup * R * 0.55), n, c, 0.7, info)
    t.tri(mid, l, o); t.tri(mid, o, e)
  }
}

const GREENS = [[0.055, 0.105, 0.024], [0.066, 0.118, 0.027], [0.044, 0.09, 0.026], [0.084, 0.126, 0.03], [0.048, 0.098, 0.034], [0.1, 0.13, 0.038]]

function squareMetre(seed) {
  const r = random(seed)
  const t = new Turf()
  const pick = a => a[Math.floor(r() * a.length)]
  // Tussocks: grass grows in tufts that share a height, a lean and a green. Toward the square's edge they even out, so squares meet unseen.
  const tufts = Array.from({ length: 46 }, () => ({ x: r(), z: r(), tall: 0.72 + 0.62 * r(), facing: r() * 6.283, green: pick(GREENS), pull: 0.15 + 0.5 * r() }))
  for (let b = 0; b < BLADES; b++) {
    let x = r(), z = r()
    let best = tufts[0], d = 9
    for (const q of tufts) { const e = (q.x - x) ** 2 + (q.z - z) ** 2; if (e < d) { d = e; best = q } }
    const edge = Math.min(1, Math.min(x, 1 - x, z, 1 - z) / 0.09)
    x += (best.x - x) * best.pull * 0.45 * edge
    z += (best.z - z) * best.pull * 0.45 * edge
    const kind = r()
    const g = best.green, v = 0.55 + 0.9 * r() ** 1.3, own = r()
    const tall = 1 + (best.tall - 1) * edge
    // Out from the tuft's middle, more or less.
    const away = Math.atan2(z - best.z, x - best.x)
    const facing = edge > 0.5 && r() < 0.6 ? away + (r() - 0.5) * 1.6 : r() * 6.283
    let c = g.map((q, k) => q * v * (1 + (r() - 0.5) * (k === 0 ? 0.3 : 0.1)))
    if (kind < 0.035) {
      c = [0.2 * v, 0.165 * v, 0.07 * v]
      leaf(t, { x, z, length: 0.045 + 0.06 * r(), width: 0.0024, facing, lean: 0.4 + 0.5 * r(), droop: 0.1, colour: c, tip: [0.27 * v, 0.215 * v, 0.1 * v], through: 0.5, own })
    } else if (kind < 0.16) {
      leaf(t, { x, z, length: (0.06 + 0.055 * r()) * tall, width: 0.0056 + 0.003 * r(), facing, lean: 0.3 + 0.5 * r(), droop: 0.12 + 0.3 * r(), colour: c.map(q => q * 0.9), tip: c.map(q => q * 1.25), own })
    } else {
      leaf(t, { x, z, length: (0.042 + 0.062 * r()) * tall, width: 0.0032 + 0.0018 * r(), facing, lean: 0.12 + 0.62 * r() * r() + 0.1 * r(), droop: 0.2 * r(), colour: c.map(q => q * 0.85), tip: [c[0] * 1.5, c[1] * 1.32, c[2] * 1.2], own })
    }
  }
  // Clover, in patches: three round leaflets on a stem.
  for (let k = Math.floor(r() * 3.4); k > 0; k--) {
    const px = 0.2 + 0.6 * r(), pz = 0.2 + 0.6 * r(), size = 0.07 + 0.1 * r()
    for (let q = 0; q < 60; q++) {
      const a = r() * 6.283, d = size * Math.sqrt(r()), x = px + Math.cos(a) * d, z = pz + Math.sin(a) * d
      const h = 0.032 + 0.034 * r(), turn = r() * 6.283, own = r(), v = 0.8 + 0.4 * r()
      for (let l = 0; l < 3; l++) {
        leaf(t, { x, z, y0: h, length: 0.011 + 0.004 * r(), width: 0.0115, facing: turn + l * 2.094, lean: 0.93, droop: 0.2, colour: [0.045 * v, 0.115 * v, 0.03 * v], tip: [0.055 * v, 0.13 * v, 0.036 * v], through: 0.6, own, rows: 3, shape: 1 })
      }
    }
  }
  // Broad low rosettes: plantain and dandelion leaves.
  for (let k = Math.floor(r() * 2.6); k > 0; k--) {
    const x = 0.15 + 0.7 * r(), z = 0.15 + 0.7 * r(), turn = r() * 6.283, many = 7 + Math.floor(5 * r())
    for (let l = 0; l < many; l++) {
      const v = 0.8 + 0.4 * r()
      leaf(t, { x, z, length: 0.06 + 0.06 * r(), width: 0.014 + 0.01 * r(), facing: turn + (l / many) * 6.283 + (r() - 0.5) * 0.5, lean: 0.66 + 0.25 * r(), droop: 0.35, colour: [0.045 * v, 0.1 * v, 0.02 * v], tip: [0.07 * v, 0.135 * v, 0.028 * v], through: 0.55, own: r(), rows: 5, shape: 1 })
    }
  }
  // A few tall grasses gone to seed.
  for (let k = 0; k < 5; k++) {
    const x = r(), z = r(), facing = r() * 6.283, length = 0.11 + 0.09 * r(), own = r(), lean = 0.1 + 0.25 * r(), drift = 0.35 + 0.6 * r()
    t.root = [x, z]; t.held = true
    leaf(t, { x, z, length, width: 0.0014, facing, lean, droop: 0.05, colour: [0.09, 0.14, 0.04], tip: [0.2, 0.18, 0.09], own, drift })
    const hx = x + Math.cos(facing) * length * lean * 0.9, hz = z + Math.sin(facing) * length * lean * 0.9
    for (let q = 0; q < 6; q++) leaf(t, { x: hx, z: hz, y0: length * (0.72 + 0.045 * q), length: 0.012, width: 0.0028, facing: q * 2.4, lean: 0.4, droop: 0, colour: [0.19, 0.17, 0.085], tip: [0.25, 0.21, 0.11], through: 0.6, own, drift, rows: 2 })
    t.held = false
  }
  // Buttercups and hawkbit (yellow), daisies, and a rare violet one.
  for (let k = 0; k < 7; k++) {
    const hawk = r() < 0.35
    flower(t, r, { x: r(), z: r(), height: 0.075 + 0.07 * r(), radius: hawk ? 0.0125 : 0.0098, petals: hawk ? 11 : 5, colour: [0.82, 0.55, 0.012], middle: hawk ? [0.75, 0.42, 0.01] : [0.5, 0.42, 0.03], cup: hawk ? 0.25 : 0.7, drift: 0.12 + 0.86 * r(), wide: hawk ? 1.1 : 1.02 })
  }
  for (let k = 0; k < 3; k++) flower(t, r, { x: r(), z: r(), height: 0.055 + 0.04 * r(), radius: 0.0105, petals: 12, colour: [0.74, 0.74, 0.7], middle: [0.8, 0.5, 0.02], cup: 0.15, drift: 0.4 + 0.58 * r(), wide: 0.8 })
  if (r() < 0.5) flower(t, r, { x: r(), z: r(), height: 0.09 + 0.05 * r(), radius: 0.012, petals: 6, colour: [0.2, 0.09, 0.42], middle: [0.16, 0.07, 0.3], cup: 0.5, drift: 0.55 + 0.4 * r(), wide: 1 })

  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(t.p), 3))
  g.setAttribute('normal', new BufferAttribute(new Int8Array(t.n), 4, true))
  g.setAttribute('leaf', new BufferAttribute(new Uint8Array(t.c), 4, true))
  g.setAttribute('info', new BufferAttribute(new Uint8Array(t.f), 4, true))
  g.setAttribute('root', new BufferAttribute(new Uint16Array(t.r), 2, true))
  g.setIndex(new BufferAttribute(t.count > 65535 ? new Uint32Array(t.i) : new Uint16Array(t.i), 1))
  return g
}

/* ------------------------------------------------ light in the leaves --- */

/** A leaf lit from both sides: the sun on its face, and the sun coming through it, yellower, brightest looking toward the sun. */
class LeafLight extends PhysicalLightingModel {
  direct({ lightDirection, lightColor, reflectedLight }, builder) {
    const { through, sunned } = builder.material.leafLight
    const face = normalView.dot(lightDirection)
    const albedo = diffuseColor.rgb
    const light = lightColor.mul(sunned).div(Math.PI)
    const front = face.clamp().mul(0.8).add(face.mul(0.5).add(0.5).clamp().mul(0.2))
    const glow = positionViewDirection.negate().dot(lightDirection).clamp().pow(3)
    const back = face.negate().clamp().mul(0.62).add(glow.mul(0.55)).mul(through)
    reflectedLight.directDiffuse.addAssign(light.mul(albedo).mul(front))
    reflectedLight.directDiffuse.addAssign(light.mul(albedo.mul(vec3(1.5, 1.22, 0.55))).mul(back))
    // The waxy glint along a blade.
    const half = lightDirection.add(positionViewDirection).normalize()
    const glint = normalView.dot(half).abs().pow(38).mul(0.2)
    reflectedLight.directSpecular.addAssign(light.mul(glint).mul(0.35))
  }
}
class LeafMaterial extends MeshPhysicalNodeMaterial {
  setupLightingModel() { return new LeafLight() }
}

/* ------------------------------------------------ laid over the land --- */

export const grassHeight = uniform(SHOT.grass)
export const windForce = uniform(SHOT.wind)

function leafMaterial(shadowOnly) {
  const m = new LeafMaterial({ side: DoubleSide, roughness: 0.62, metalness: 0 })
  const cell = attribute('cell', 'vec4')
  const info = attribute('info', 'vec4')
  const paint = attribute('leaf', 'vec4')
  // Turned a quarter at a time and perhaps mirrored, about the square's middle.
  const turned = Fn(([v]) => {
    const flipped = vec2(v.x.mul(cell.w), v.y)
    const c = cell.z.mul(Math.PI / 2).cos(), s = cell.z.mul(Math.PI / 2).sin()
    return vec2(c.mul(flipped.x).sub(s.mul(flipped.y)), s.mul(flipped.x).add(c.mul(flipped.y)))
  })
  const flat = cell.xy.add(turned(positionGeometry.xz.sub(0.5))).toVar()
  const root = cell.xy.add(turned(attribute('root', 'vec2').mul(2).sub(1))).toVar()
  const at = (scale, shift) => texture(noise, root.div(scale).add(shift)).level(0)
  // Longer and shorter swathes, some 3 and 20 m across.
  const small = at(26, vec2(0.13, 0.4)), wide = at(150, vec2(0.6, 0.21))
  const tall = smoothstep(0.25, 0.75, small.r.mul(0.6).add(wide.g.mul(0.4))).mul(0.62).add(0.68)
  // Flowers come in drifts.
  const drift = at(64, vec2(0.37, 0.77)).b.mul(0.6).add(at(17, vec2(0.2, 0.9)).a.mul(0.4))
  const stands = info.z.lessThan(0.02).or(smoothstep(0.44, 0.76, drift).mul(0.8).add(0.05).greaterThan(info.z)).select(float(1), float(0))
  // Trodden down under the figure's feet.
  const near = feet[0].sub(root).length().min(feet[1].sub(root).length())
  const trodden = smoothstep(0.07, 0.24, near).mul(0.86).add(0.14)

  // Wind: gusts that travel over the field, and each blade's own quiver.
  const dir = vec2(0.86, 0.5)
  const gust = texture(noise, root.div(58).sub(dir.mul(time).mul(0.045))).level(0).r.mul(0.65)
    .add(texture(noise, root.div(17).sub(dir.mul(time).mul(0.11))).level(0).g.mul(0.35))
  const push = smoothstep(0.38, 0.72, gust)
  const quiver = time.mul(5.2).add(info.w.mul(40)).add(root.x.mul(3.1)).sin().mul(0.25).add(time.mul(2.1).add(info.w.mul(19)).add(root.y.mul(1.7)).sin().mul(0.35))
  const bend = info.x.mul(windForce).mul(push.mul(0.030).add(0.004).add(quiver.mul(push.mul(0.010).add(0.0025))))
  const height = positionGeometry.y.mul(tall).mul(grassHeight).mul(trodden)
  const blown = flat.add(dir.mul(bend).mul(tall))
  const up = landHeightNode(root).add(height).sub(bend.mul(bend).mul(5))
  m.positionNode = vec3(blown.x, up, blown.y).mul(stands).add(vec3(0, -50, 0).mul(float(1).sub(stands)))
  if (shadowOnly) return m

  const n = attribute('normal', 'vec4').xyz
  const level = turned(n.xz)
  // Toward the sky a little: a sward is lit as a surface as well as blade by blade.
  const worldN = varying(vec3(level.x, n.y.add(0.2), level.y))
  m.normalNode = normalize(cameraViewMatrix.mul(vec4(normalize(worldN), 0)).xyz)

  const spot = varying(root)
  const own = varying(info.w)
  const sky = varying(info.y)
  const colour = varying(paint.rgb)
  // Lusher and drier parts of the field, a few metres and some tens of metres across.
  const broad = texture(noise, spot.div(95).add(vec2(0.9, 0.3))).b, fine = texture(noise, spot.div(13).add(vec2(0.4, 0.6))).a
  const dry = smoothstep(0.42, 0.7, broad.mul(0.6).add(fine.mul(0.4)))
  const greens = info.z.lessThan(0.02).select(float(1), float(0))
  const isGrass = varying(greens)
  const albedo = colour.mul(colour).mul(own.mul(0.3).add(0.85))
  m.colorNode = albedo.mul(mix(vec3(1), mix(vec3(0.84, 0.96, 0.92), vec3(1.34, 1.1, 0.86), dry), isGrass))
  const footShade = smoothstep(0.05, 0.75, varying(near)).mul(0.45).add(0.55)
  m.aoNode = sky.mul(footShade)
  const cloud = cloudLight(spot)
  m.leafLight = { through: varying(paint.a), sunned: sky.mul(0.62).add(0.38).mul(smoothstep(0, 0.35, sky)).mul(cloud) }
  m.specularIntensityNode = float(0.35)
  m.outputNode = vec4(throughAir(output.rgb, positionWorld), 1)
  return m
}

/** The squares of meadow the camera can see, with how each is turned, for each variant. */
function squares(camera, reach, only) {
  const lists = Array.from({ length: VARIANTS }, () => [])
  const p = camera.position
  const look = camera.getWorldDirection(new Vector3())
  const facing = Math.atan2(look.x, -look.z)
  const half = Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect) + 0.03
  const R = Math.ceil(reach + Math.hypot(p.x, p.z)) + 2
  for (let z = -R; z <= R; z++) for (let x = -R; x <= R; x++) {
    const cx = x, cz = z
    if (Math.hypot(cx, cz) > SHOT.brow + 7) continue
    const dx = cx - p.x, dz = cz - p.z, d = Math.hypot(dx, dz)
    if (d > reach) continue
    if (only ? !only(cx, cz) : false) continue
    if (d > 2) {
      let a = Math.atan2(dx, -dz) - facing
      a = Math.atan2(Math.sin(a), Math.cos(a))
      if (Math.abs(a) > half + Math.asin(Math.min(1, (only ? 1.6 : 1.2) / d))) continue
    }
    let h = Math.imul(x + 4096, 374761393) ^ Math.imul(z + 4096, 668265263)
    h = Math.imul(h ^ (h >>> 13), 1274126177); h = (h ^ (h >>> 16)) >>> 0
    lists[h % VARIANTS].push([d, cx, cz, (h >>> 8) % 4, (h >>> 12) % 2 ? 1 : -1])
  }
  // Nearest first, so the grass behind is mostly hidden before it is shaded.
  return lists.map(l => l.sort((a, b) => a[0] - b[0]).flatMap(q => q.slice(1)))
}

export function makeMeadow() {
  const group = new Group()
  const turf = Array.from({ length: VARIANTS }, (_, i) => squareMetre(9001 + i * 77))
  const seen = leafMaterial(false), caster = leafMaterial(true)
  const layer = (material, cast) => turf.map((g) => {
    const geometry = new InstancedBufferGeometry()
    geometry.index = g.index
    for (const [k, a] of Object.entries(g.attributes)) geometry.setAttribute(k, a)
    geometry.boundingSphere = new Sphere(new Vector3(), 1e6)
    geometry.instanceCount = 0
    const mesh = new Mesh(geometry, material)
    mesh.frustumCulled = false
    mesh.receiveShadow = !cast
    mesh.castShadow = cast
    // The casters are only for the sun's own view (layer 1); the camera never draws them.
    mesh.layers.set(cast ? 1 : 0)
    group.add(mesh)
    return mesh
  })
  const drawn = layer(seen, false), casting = layer(caster, true)
  const fill = (meshes, lists) => {
    let squares = 0, triangles = 0
    meshes.forEach((mesh, i) => {
      const g = mesh.geometry
      const n = lists[i].length / 4
      g.setAttribute('cell', new InstancedBufferAttribute(new Float32Array(n ? lists[i] : [0, -500, 0, 1]), 4))
      g.instanceCount = n
      mesh.visible = n > 0
      squares += n
      triangles += n * g.index.count / 3
    })
    return { squares, triangles }
  }

  // The soil and moss under it all.
  const soil = new PlaneGeometry(2 * (SHOT.brow + 60), 2 * (SHOT.brow + 60), 360, 360).rotateX(-Math.PI / 2)
  const p = soil.attributes.position
  for (let i = 0; i < p.count; i++) p.setY(i, landHeight(p.getX(i), p.getZ(i)))
  soil.computeVertexNormals()
  const loader = new TextureLoader()
  const picture = (file, colour) => {
    const t = loader.load(`/textures/${file}`)
    t.wrapS = t.wrapT = RepeatWrapping
    t.anisotropy = 8
    if (colour) t.colorSpace = SRGBColorSpace
    return t
  }
  const earth = new MeshStandardNodeMaterial({ roughness: 1, metalness: 0 })
  const under = texture(picture('ground_diff.jpg', true), positionWorld.xz.div(1.4)).rgb
  // (the moon's own light throws no shadow of the grass, so at night the soil has to be darker by itself)
  earth.colorNode = under.mul(vec3(0.2, 0.26, 0.12)).mul(mix(float(1), float(0.14), LIGHT.night))
  earth.aoNode = float(0.3)
  const ground = new Mesh(soil, earth)
  ground.receiveShadow = true
  group.add(ground)

  return {
    group,
    /** Lays the turf for a camera; `reach` metres of it, `shadowed` metres of it casting shadows. */
    lay(camera, { reach = 400, shadowBox } = {}) {
      const all = fill(drawn, squares(camera, reach))
      const casters = fill(casting, squares(camera, 60, shadowBox))
      return { ...all, blades: all.squares * BLADES, casters: casters.triangles }
    },
  }
}
