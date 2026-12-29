import { Color, Vector3 } from 'three/webgpu'
import { uniform } from 'three/tsl'
import { NIGHT, SHOT, filmLength } from './shot.js'
import { AIR, CLOUD, even, sunVector } from './world.js'

/**
 * The light, from day (0) to full-moon night (1), and everything between: the sun goes down behind the left-hand range,
 * the land turns gold, then blue, and the moon comes up over the gap. The two ends are the day and night films' own looks.
 */
const lin = (hex, by) => { const c = new Color(hex); return [c.r * by, c.g * by, c.b * by] }
const MOON = 0xc2d6ff
const KEYS = {
  at: [0, 0.24, 0.45, 0.63, 0.81, 1],
  /** Where the lamp stands. It is the sun, then the moon's light: it changes places while it is faint (0.63). */
  round: [SHOT.sunRound, -84, -88, -78, -66, NIGHT.sunRound],
  up: [SHOT.sunUp, 23, 15, 19, 31, NIGHT.sunUp],
  soft: [SHOT.sunSoft, 1.1, 1.1, 1, 0.9, NIGHT.sunSoft],
  lamp: [lin(0xfff1de, SHOT.sun), [4.3, 3.05, 1.8], [2.5, 1.5, 0.85], lin(MOON, NIGHT.sun * 0.38), lin(MOON, NIGHT.sun * 0.7), lin(MOON, NIGHT.sun)],
  /** What the sky lights everything with: the day's share of it, tinted, and the night's. */
  dayLight: [[1, 1, 1], [0.92, 0.81, 0.72], [0.72, 0.61, 0.61], [0.44, 0.45, 0.56], [0.16, 0.17, 0.23], [0, 0, 0]].map(c => c.map(v => v * SHOT.sky)),
  nightLight: [0, 0, 0.1, 0.45, 0.82, 1].map(v => v * NIGHT.sky),
  /** The sky as it is seen: the same two, and the glow the sun leaves at the horizon. */
  daySky: [[1, 1, 1], [1, 0.87, 0.77], [0.66, 0.51, 0.52], [0.26, 0.26, 0.36], [0.06, 0.07, 0.1], [0, 0, 0]],
  nightSky: [0, 0, 0.06, 0.36, 0.76, 1],
  glow: [[0, 0, 0], [0.34, 0.17, 0.06], [0.62, 0.25, 0.1], [0.27, 0.12, 0.11], [0.03, 0.02, 0.03], [0, 0, 0]],
  air: [[0.2, 0.395, 0.54], [0.25, 0.35, 0.44], [0.19, 0.23, 0.34], [0.095, 0.15, 0.265], [0.068, 0.125, 0.222], [0.06, 0.118, 0.205]],
  /** The low cloud's shaded and lit sides. */
  shaded: [[0.4, 0.53, 0.61], [0.4, 0.46, 0.54], [0.27, 0.3, 0.42], [0.125, 0.18, 0.29], [0.095, 0.155, 0.255], [0.085, 0.145, 0.235]],
  lit: [[1.02, 1.05, 1.04], [1.12, 0.9, 0.7], [0.82, 0.52, 0.46], [0.36, 0.4, 0.54], [0.37, 0.48, 0.65], [0.4, 0.53, 0.7]],
  /** The moon: how plainly it shows, and how far below its last place it still is (degrees). */
  moon: [0, 0, 0.05, 0.45, 0.92, 1],
  below: [6, 6, 5.2, 3.6, 1.4, 0],
  /** How much it is night for the eye, and for what glows by itself. */
  night: [0, 0, 0.14, 0.5, 0.84, 1],
}

/** A smooth way through a list of values that never swings past one of them (Fritsch and Carlson's). */
function through(values) {
  const x = KEYS.at, n = x.length, slope = x.slice(1).map((v, i) => (values[i + 1] - values[i]) / (v - x[i]))
  const lean = x.map((_, i) => (i === 0 || i === n - 1 || slope[i - 1] * slope[i] <= 0 ? 0 : 2 / (1 / slope[i - 1] + 1 / slope[i])))
  return (k) => {
    let i = 0
    while (i < n - 2 && k > x[i + 1]) i++
    const w = x[i + 1] - x[i], s = (k - x[i]) / w, q = s * s, c = q * s
    return (2 * c - 3 * q + 1) * values[i] + (c - 2 * q + s) * w * lean[i] + (3 * q - 2 * c) * values[i + 1] + (c - q) * w * lean[i + 1]
  }
}
const ways = Object.fromEntries(Object.entries(KEYS).filter(([k]) => k !== 'at').map(([k, v]) => (
  [k, Array.isArray(v[0]) ? [0, 1, 2].map(c => through(v.map(q => q[c]))) : [through(v)]])))

/** What the shaders read. */
export const LIGHT = {
  dayLight: uniform(new Color()), nightLight: uniform(0), daySky: uniform(new Color()), nightSky: uniform(0), glow: uniform(new Color()),
  moon: uniform(0), moonDir: uniform(new Vector3()), sunSide: uniform(new Vector3()), night: uniform(0),
}
/** Where the lamp is now, for main.js. */
export const lamp = { round: 0, up: 0, soft: 0, colour: new Color(), rim: new Color() }

export function setLight(dark) {
  const k = Math.min(1, Math.max(0, dark))
  const one = name => ways[name][0](k), into = (colour, name) => colour.setRGB(...ways[name].map(f => Math.max(0, f(k))))
  Object.assign(lamp, { round: one('round'), up: one('up'), soft: one('soft') })
  into(lamp.colour, 'lamp')
  into(AIR.colour.value, 'air'); into(CLOUD.shaded.value, 'shaded'); into(CLOUD.lit.value, 'lit')
  for (const name of ['dayLight', 'daySky', 'glow']) into(LIGHT[name].value, name)
  for (const name of ['nightLight', 'nightSky', 'moon', 'night']) LIGHT[name].value = Math.max(0, one(name))
  LIGHT.moonDir.value.copy(sunVector(SHOT.moonRound, SHOT.moonUp - one('below')))
  lamp.rim.set(MOON).multiplyScalar(SHOT.moonRim * LIGHT.moon.value)
  // The glow stays where the sun went down.
  LIGHT.sunSide.value.copy(sunVector(Math.max(-88, Math.min(lamp.round, k > 0.46 ? -88 : 0)), 0))
}

/** How dark it is at a second of the film. */
export function darkAt(t) {
  if (SHOT.time !== 'day-to-night') return SHOT.time === 'night' ? 1 : 0
  const s = Math.min(1, Math.max(0, (t / filmLength() - SHOT.duskFrom) / (SHOT.duskUntil - SHOT.duskFrom)))
  return even(s, 0.2)
}
