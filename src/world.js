import { Color, Vector2, Vector3 } from 'three/webgpu'
import { Fn, Loop, dot, exp, float, fract, mix, mx_noise_float, screenCoordinate, smoothstep, texture, uniform, vec2, vec3, vec4 } from 'three/tsl'
import { noiseTexture } from './noise.js'
import { SHOT } from './shot.js'

/** What everything in the scene shares: the clock, the sun, the noise, the lie of the land, the air. */
export const noise = noiseTexture()
export const time = uniform(0)
export const sunDir = uniform(new Vector3(0, 1, 0))
export const eye = uniform(new Vector3())
export const feet = [uniform(new Vector2(99, 99)), uniform(new Vector2(99, 99))]

const rad = Math.PI / 180
/** From 0 to 1 at an even pace, starting and ending at rest over the first and last `ease` of the way. */
export function even(share, ease) {
  const s = Math.min(1, Math.max(0, share))
  return (s < ease ? (s * s) / (2 * ease) : s > 1 - ease ? 1 - ease - ((1 - s) ** 2) / (2 * ease) : s - ease / 2) / (1 - ease)
}
export function sunVector(round = SHOT.sunRound, up = SHOT.sunUp) {
  const a = round * rad, e = up * rad
  return new Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e))
}

/* The meadow: nearly flat, a slow roll of a hand's height, falling away past its brow. Written twice: here and as a shader. */
const ROLL = [[0.075, 0.105, 0.062, 1.3], [0.045, -0.17, 0.21, 0.4], [0.018, 0.61, 0.43, 2.2]]
export function landHeight(x, z) {
  let h = 0
  for (const [a, kx, kz, p] of ROLL) h += a * Math.sin(x * kx + z * kz + p)
  const r = Math.hypot(x, z), far = Math.min(1, Math.max(0, (r - 25) / 80))
  h += far * far * (3 - 2 * far) * (0.3 * Math.sin(x * 0.043 + 1.1) + 0.16 * Math.sin(x * 0.101 + z * 0.03))
  const over = Math.max(0, r - SHOT.brow)
  return h - over * over * 0.004
}
export const landHeightNode = Fn(([p]) => {
  let h = float(0)
  for (const [a, kx, kz, ph] of ROLL) h = h.add(p.x.mul(kx).add(p.y.mul(kz)).add(ph).sin().mul(a))
  const r = p.length()
  h = h.add(smoothstep(25, 105, r).mul(p.x.mul(0.043).add(1.1).sin().mul(0.3).add(p.x.mul(0.101).add(p.y.mul(0.03)).sin().mul(0.16))))
  const over = r.sub(SHOT.brow).max(0)
  return h.sub(over.mul(over).mul(0.004))
})

/** Shadows of clouds drifting over the land: 1 in the sun, lower under a cloud. The figure's own spot is kept in the light. */
export const cloudLight = Fn(([p]) => {
  const drift = vec2(0.0011, 0.0006).mul(time)
  const near = texture(noise, p.div(420).add(drift).add(vec2(0.31, 0.12))).r
  const wide = texture(noise, p.div(3400).add(drift.mul(0.3)).add(vec2(0.7, 0.45))).g
  const shade = smoothstep(0.42, 0.6, near.mul(0.45).add(wide.mul(0.55)))
  return mix(shade, float(1), smoothstep(26, 6, p.length()).mul(0.85))
})

/** The sky's light held in the air between the eye and a place: bluer and thicker with distance, thinner with height. */
/** (Its colour, and the cloud's, are set by light.js.) */
export const AIR = { colour: uniform(new Color()), reach: uniform(5600) }
export const throughAir = Fn(([colour, at]) => {
  const d = at.sub(eye).length()
  const thin = exp(at.y.max(0).div(-2600))
  const depth = d.div(AIR.reach).mul(thin)
  const passed = exp(depth.negate().mul(vec3(0.72, 1.0, 1.3)))
  const toSun = at.sub(eye).normalize().dot(sunDir).mul(0.5).add(0.5)
  const air = AIR.colour.mul(mix(vec3(0.92, 0.97, 1.0), vec3(1.16, 1.08, 0.98), toSun))
  return colour.mul(passed).add(air.mul(vec3(1).sub(passed)))
})

/** The low cloud's shaded and lit sides. */
export const CLOUD = { shaded: uniform(new Color()), lit: uniform(new Color()) }

/** Moved on for each drawing of a picture, so the steps through the cloud average away. */
export const drawing = uniform(0)
/**
 * Low cloud caught on the mountains: walked through between the eye and a place (up to 9 km), so it passes in front
 * of one ridge and behind the next. Returns what is seen there, cloud and all.
 */
export const lowCloud = Fn(([behind, at]) => {
  const ray = at.sub(eye), dir = ray.normalize()
  // Only where the line of sight is at the cloud's own height, 300 to 860 m up.
  const rise = dir.y.max(0.0005)
  const from = float(300).div(rise).clamp(1700, 9000), far = float(860).div(rise).min(ray.length()).min(9000)
  const stride = far.sub(from).max(0).div(14)
  const start = fract(fract(dot(screenCoordinate.xy, vec2(0.06711056, 0.00583715))).mul(52.9829189).add(drawing.mul(0.618034)))
  const seen = float(1).toVar(), light = vec3(0).toVar()
  const drift = vec3(2.6, 0, 0.7).mul(time)
  Loop(14, ({ i }) => {
    const s = from.add(float(i).add(start).mul(stride))
    const p = eye.add(dir.mul(s)).toVar()
    const h = p.y
    // Drawn out level: cloud lies along a slope, not up it.
    const q = p.add(drift).mul(vec3(1, 2.1, 1))
    const big = mx_noise_float(q.div(1500).add(vec3(3.7, 1.2, 8.1)))
    const mid = mx_noise_float(q.div(520).add(vec3(1.3, 5.5, 2.2)))
    const small = mx_noise_float(q.div(170))
    const body = big.mul(0.6).add(mid.mul(0.3)).add(small.mul(0.13))
    const band = smoothstep(300, 430, h).mul(smoothstep(860, 600, h)).mul(smoothstep(8600, 6500, s))
    const thick = smoothstep(0.1, 0.36, body).mul(band)
    const a = float(1).sub(exp(thick.mul(stride).mul(-0.0042)))
    const lit = smoothstep(260, 720, h).mul(0.6).add(smoothstep(0.42, 0.1, body).mul(0.4))
    const c = mix(CLOUD.shaded, CLOUD.lit, lit)
    const veiled = mix(c, AIR.colour.mul(1.5), float(1).sub(exp(s.div(-16000))))
    light.addAssign(veiled.mul(a).mul(seen))
    seen.mulAssign(float(1).sub(a))
  })
  return behind.mul(seen).add(light)
})
