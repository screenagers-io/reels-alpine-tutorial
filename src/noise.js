import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RGBAFormat, RepeatWrapping, UnsignedByteType } from 'three/webgpu'

export function random(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6D2B79F5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Smooth gradient noise that repeats every `period` cells, about -1 to 1. */
function periodic(seed) {
  const r = random(seed)
  const g = Array.from({ length: 256 }, () => { const a = r() * Math.PI * 2; return [Math.cos(a), Math.sin(a)] })
  const p = Uint8Array.from({ length: 256 }, (_, i) => i)
  for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [p[i], p[j]] = [p[j], p[i]] }
  const f = t => t * t * t * (t * (t * 6 - 15) + 10)
  return (x, y, period) => {
    const X = Math.floor(x), Y = Math.floor(y), u = x - X, v = y - Y
    const at = (i, j) => {
      const a = (((X + i) % period) + period) % period, b = (((Y + j) % period) + period) % period
      const q = g[p[(p[a & 255] + b) & 255]]
      return q[0] * (u - i) + q[1] * (v - j)
    }
    const a = f(u), b = f(v)
    return 1.5 * ((at(0, 0) * (1 - a) + at(1, 0) * a) * (1 - b) + (at(0, 1) * (1 - a) + at(1, 1) * a) * b)
  }
}

/** One repeating picture with four separate noises, each 8 cells across with finer detail on top. 0.5 on average. */
export function noiseTexture(size = 512) {
  const data = new Uint8Array(size * size * 4)
  for (let c = 0; c < 4; c++) {
    const n = periodic(101 + c * 37)
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      let v = 0, a = 0.6
      for (let o = 0, k = 8; o < 5; o++, k *= 2, a *= 0.5) v += a * n((x / size) * k, (y / size) * k, k)
      data[(y * size + x) * 4 + c] = Math.max(0, Math.min(255, Math.round((0.5 + 0.5 * v) * 255)))
    }
  }
  const t = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType)
  t.wrapS = t.wrapT = RepeatWrapping
  t.magFilter = LinearFilter
  t.minFilter = LinearMipmapLinearFilter
  t.generateMipmaps = true
  t.anisotropy = 8
  t.needsUpdate = true
  return t
}
