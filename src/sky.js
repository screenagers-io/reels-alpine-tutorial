import { BackSide, DataTexture, DataUtils, EquirectangularReflectionMapping, Mesh, MeshBasicNodeMaterial, SphereGeometry } from 'three/webgpu'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'
import { Fn, dot, exp, float, floor, fract, max, mix, positionWorld, sin, smoothstep, pmremTexture, texture, uniform, vec2, vec3 } from 'three/tsl'
import { LIGHT } from './light.js'
import { eye, lowCloud, noise, time } from './world.js'

/** Poly Haven's "Sunflowers (Pure Sky)", CC0: the whole of it at 2k for the light, and at 16k the part the camera sees (its first 0.34 round, 4 to 52 degrees up). */
const PART = { u: 0.34, low: 4, high: 52 }
/** Which part stands behind the figure, how far up it is taken from, and how much of it the frame holds (more: smaller clouds). */
export const SKY = { u: 0.165, lift: 12.5, wide: 1.12, level: uniform(1.58) }
const SUN_U = 0.6003
/** How the sky's light is turned, so its brightest part is where the lamp stands. */
export const turnSky = round => Math.atan2(-Math.cos(round * Math.PI / 180), Math.sin(round * Math.PI / 180)) - (SUN_U - 0.5) * 2 * Math.PI

/** The same sky under a full moon: its clouds, lit by the moon, over a blue that is never quite black, and the stars the moon leaves. */
const cloudy = day => smoothstep(0.5, 0.86, day.r.div(day.b.max(0.001)))
const moonlit = Fn(([day, d, round, up, off]) => {
  const bright = dot(day, vec3(0.3, 0.5, 0.2))
  const cloud = cloudy(day).toVar()
  const c = mix(vec3(0.014, 0.038, 0.1), vec3(0.055, 0.115, 0.205), smoothstep(26, 0, up)).toVar()
  // Stars: one to a cell of the sky at most, few of them bright.
  for (const [size, most, seed] of [[0.62, 1.1, 3.1], [1.7, 3.2, 8.7]]) {
    const at = vec2(round.mul(360).mul(up.mul(Math.PI / 180).cos()), up).div(size), cell = floor(at)
    const own = k => fract(sin(dot(cell, vec2(127.1, 311.7)).add(seed + k)).mul(43758.5453))
    const off = at.sub(cell).sub(vec2(own(1.3), own(2.9)).mul(0.7).add(0.15)).mul(size).length()
    const power = own(5.1).pow(9).mul(most).mul(own(9.4).greaterThan(0.45).select(1, 0)).mul(sin(time.mul(own(7.7).mul(5).add(2)).add(own(4.2).mul(40))).mul(0.18).add(0.9))
    const tint = mix(vec3(1, 0.86, 0.7), vec3(0.75, 0.88, 1.15), own(6.6))
    c.addAssign(tint.mul(power).mul(exp(off.mul(off).div(-0.00075))).mul(cloud.oneMinus()).mul(smoothstep(2, 12, up)))
  }
  // The clouds: silver where they are thick, brighter toward the moon.
  const near = max(dot(d, LIGHT.moonDir), 0)
  const silver = vec3(0.15, 0.205, 0.29).mul(bright.mul(0.8).add(0.2)).mul(near.pow(40).mul(1.5).add(1))
  c.assign(mix(c, silver, cloud.mul(0.9)))
  // The glow in the air round the moon.
  return c.add(vec3(0.16, 0.22, 0.32).mul(exp(off.mul(-0.32)).mul(0.6).add(exp(off.mul(-1.3)))))
})
/** The moon itself: its disc (twice its true size, as a long lens would show it) and its seas. */
const moonOver = Fn(([sky, day, d, off]) => {
  const seas = texture(noise, d.xy.sub(LIGHT.moonDir.xy).mul(9).add(vec2(0.37, 0.62))).r
  return mix(sky, vec3(3.1, 3.1, 2.9).mul(smoothstep(0.35, 0.65, seas).mul(0.62).add(0.5)), smoothstep(0.56, 0.52, off).mul(cloudy(day).mul(0.45).oneMinus()).mul(LIGHT.moon))
})

/** The light of that sky, from the day's: bluer, dimmer, its clouds less bright against it. */
function dusk(px) {
  for (let i = 0; i < px.length; i += 4) {
    const [r, g, b] = [0, 1, 2].map(c => DataUtils.fromHalfFloat(px[i + c]))
    const l = 0.24 * Math.min(4, 0.3 * r + 0.5 * g + 0.2 * b) ** 0.8
    px[i] = DataUtils.toHalfFloat(l * 0.46); px[i + 1] = DataUtils.toHalfFloat(l * 0.78); px[i + 2] = DataUtils.toHalfFloat(l * 1.45)
  }
}

export async function makeSky(scene) {
  const loader = new HDRLoader()
  const [light, clouds] = await Promise.all([loader.loadAsync('/sky/sunflowers_2k.hdr'), loader.loadAsync('/sky/clouds.hdr')])
  // The sun itself is a lamp: its disc is taken out of the sky's light, or it would shine twice.
  const px = light.image.data
  const most = 0x4A00 // 12, as a half float
  for (let i = 0; i < px.length; i += 4) for (let c = 0; c < 3; c++) if (px[i + c] > most) px[i + c] = most
  const dim = new DataTexture(px.slice(), light.image.width, light.image.height, light.format, light.type)
  for (const k of ['colorSpace', 'minFilter', 'magFilter', 'generateMipmaps', 'flipY']) dim[k] = light[k]
  dusk(dim.image.data)
  for (const t of [light, dim]) { t.mapping = EquirectangularReflectionMapping; t.needsUpdate = true }
  // By night the figure gets more of the sky than the land does, or it would be a black shape (bodyLight).
  const [byDay, byNight] = [light, dim].map(t => pmremTexture(t))
  const lights = more => byDay.mul(LIGHT.dayLight).add(byNight.mul(LIGHT.nightLight).mul(more))
  scene.environmentNode = lights(1)
  const bodyLight = lights(2.6)

  clouds.anisotropy = 8
  const m = new MeshBasicNodeMaterial({ side: BackSide, depthWrite: false, fog: false })
  m.colorNode = Fn(() => {
    const d = positionWorld.sub(eye).normalize()
    const round = d.x.atan(d.z.negate()).div(2 * Math.PI)
    const up = d.y.asin().mul(180 / Math.PI)
    const u = round.mul(SKY.wide).add(SKY.u).add(time.mul(0.00006))
    const e = up.mul(SKY.wide).add(SKY.lift)
    const c = texture(clouds, vec2(u.div(PART.u), e.sub(PART.low).div(PART.high - PART.low))).rgb.mul(SKY.level).mul(vec3(0.82, 1.04, 1.03))
    // Paler toward the horizon, where the air is thickest.
    const day = mix(c, vec3(0.2, 0.395, 0.54).mul(1.7), smoothstep(12, -1, up).mul(0.5))
    const off = d.sub(LIGHT.moonDir).length().mul(180 / Math.PI).toVar()
    // Where the sun went down: low, and stronger to that side.
    const west = LIGHT.glow.mul(exp(up.max(0).div(-11))).mul(dot(d, LIGHT.sunSide).mul(0.75).add(0.65).max(0)).mul(cloudy(c).mul(0.5).add(0.75))
    const all = day.mul(LIGHT.daySky).add(moonlit(c, d, round, up, off).mul(LIGHT.nightSky)).add(west)
    return lowCloud(moonOver(all, c, d, off), eye.add(d.mul(9000)))
  })()
  const mesh = new Mesh(new SphereGeometry(40000, 48, 24), m)
  mesh.frustumCulled = false
  mesh.renderOrder = -10
  return { mesh, bodyLight }
}
