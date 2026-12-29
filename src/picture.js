import { FloatType, HalfFloatType, NearestFilter, LinearFilter, NodeMaterial, QuadMesh, RenderTarget, Vector2, Vector3 } from 'three/webgpu'
import { Fn, dot, float, fract, mix, screenCoordinate, smoothstep, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl'
import { LIGHT } from './light.js'
import { SHOT } from './shot.js'

/**
 * How the picture is made. A still, or a film's frame, is many whole drawings of the scene averaged: each from a
 * slightly different point of the lens, part of a pixel, moment of the shutter and point of the sun's disc. So the
 * depth of field, the smooth edges of a million blades, the motion blur and the soft shadows are all real, not filters.
 */
const halton = (i, b) => { let f = 1, r = 0; for (let n = i + 1; n > 0; n = Math.floor(n / b)) { f /= b; r += f * (n % b) } return r }

export function makePicture(renderer, scene, camera) {
  const drawn = new RenderTarget(4, 4, { type: HalfFloatType, samples: 4 })
  const sums = [0, 1].map(() => new RenderTarget(4, 4, { type: FloatType, minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false }))
  const share = uniform(1), before = texture(sums[0].texture), fresh = texture(drawn.texture)
  const add = new NodeMaterial()
  add.depthTest = add.depthWrite = false
  // A lone glint is held back, or it would sparkle in the average.
  add.fragmentNode = Fn(() => {
    const c = fresh.rgb.clamp(0, 8)
    return vec4(mix(before.rgb, c, share), 1)
  })()
  const adder = new QuadMesh(add)

  const result = texture(sums[0].texture)
  const exposure = uniform(SHOT.exposure), size = uniform(new Vector2(4, 4)), seed = uniform(0)
  const finish = new NodeMaterial()
  finish.depthTest = finish.depthWrite = false
  finish.fragmentNode = Fn(() => {
    const at = uv()
    const c = result.rgb.mul(exposure).toVar()
    // The lens: a little darker to the corners.
    const off = at.sub(0.5).mul(vec2(1, 0.72)).length()
    c.mulAssign(mix(float(1), float(0.8), smoothstep(0.32, 0.72, off)))
    // Film's curve (Hable's shoulder, its toe kept), then the reference's grade: teal in the shadows and sky, clean warm lights.
    const curve = x => x.mul(x.mul(0.22).add(0.03)).add(0.002).div(x.mul(x.mul(0.22).add(0.3)).add(0.06)).sub(0.0333)
    const film = curve(c.mul(2.6)).div(curve(vec3(11.2))).toVar()
    const luma = dot(film, vec3(0.2126, 0.7152, 0.0722))
    film.assign(mix(vec3(luma), film, 1.16))
    film.addAssign(vec3(-0.006, 0.004, 0.009).mul(smoothstep(0.5, 0, luma)))
    film.mulAssign(mix(vec3(0.95, 1.01, 1.03), vec3(1.03, 1.0, 0.965), smoothstep(0.15, 0.85, luma)))
    // By moonlight the eye sees little colour, and that blue; what glows keeps its own.
    film.assign(mix(film, vec3(luma).mul(vec3(0.72, 0.95, 1.32)), smoothstep(0.55, 0.15, luma).mul(0.42).mul(LIGHT.night)))
    // Fine grain.
    const g = fract(dot(screenCoordinate.xy.add(seed.mul(17.13)), vec2(0.06711056, 0.00583715)).fract().mul(52.9829189)).sub(0.5)
    film.addAssign(g.mul(0.007))
    return vec4(film.clamp(0, 1), 1)
  })()
  const finisher = new QuadMesh(finish)

  const home = new Vector3(), right = new Vector3(), up = new Vector3()
  let w = 0, h = 0
  const resize = (nw, nh) => {
    if (nw === w && nh === h) return
    w = nw; h = nh
    drawn.setSize(w, h)
    sums.forEach(s => s.setSize(w, h))
    size.value.set(w, h)
  }

  /** Has the graphics card prepare every shader, side by side; left to the first drawing it would do them one by one. */
  async function ready(onStep) {
    renderer.setRenderTarget(drawn)
    const all = renderer.compileAsync(scene, camera, null, e => onStep?.(e.loaded, e.total))
    renderer.setRenderTarget(null)
    await all
  }

  /** One drawing: the `i`th of a picture's `n`. */
  function draw(i, n, { focus: focusNow, prepare }) {
    const jx = n > 1 ? halton(i, 2) - 0.5 : 0, jy = n > 1 ? halton(i, 3) - 0.5 : 0
    // A point of the lens, evenly over its disc.
    const a = i * 2.39996, r = n > 1 ? Math.sqrt((i + 0.5) / n) * SHOT.aperture * 0.5 : 0
    const lx = Math.cos(a) * r, ly = Math.sin(a) * r
    prepare?.(n > 1 ? halton(i, 5) - 0.5 : 0, n > 1 ? [halton(i, 7), halton(i, 11)] : [0.5, 0])
    // Only now is the figure where it belongs.
    const focus = focusNow()
    camera.updateMatrixWorld()
    home.copy(camera.position)
    right.setFromMatrixColumn(camera.matrixWorld, 0)
    up.setFromMatrixColumn(camera.matrixWorld, 1)
    camera.updateProjectionMatrix()
    const e = camera.projectionMatrix.elements
    // Seen from there, what is in focus stays where it was.
    e[8] -= (e[0] * lx) / focus + (2 * jx) / w
    e[9] -= (e[5] * ly) / focus + (2 * jy) / h
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
    camera.position.addScaledVector(right, lx).addScaledVector(up, ly)
    camera.updateMatrixWorld()
    renderer.setRenderTarget(drawn)
    renderer.render(scene, camera)
    camera.position.copy(home)
    camera.updateMatrixWorld()
    share.value = 1 / (i + 1)
    before.value = sums[i % 2].texture
    renderer.setRenderTarget(sums[(i + 1) % 2])
    adder.render(renderer)
    renderer.setRenderTarget(null)
    result.value = sums[(i + 1) % 2].texture
  }
  function show(target = null, frame = 0) {
    seed.value = frame % 64
    renderer.setRenderTarget(target)
    finisher.render(renderer)
    renderer.setRenderTarget(null)
  }
  return { resize, ready, draw, show, exposure }
}
