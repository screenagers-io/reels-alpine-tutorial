import { FOCAL, HIGH } from './cloth.js'

/**
 * Draws the reel's cloths with WebGPU: every tile a smooth surface over its grid of points, lit by its folds, with a soft
 * shadow on the tiles behind it and a fainter one on the scene. A tile that hangs flat keeps its picture's own colours, but for
 * what its depth takes off (`dim`). The layer is clear all round.
 */
const SUB = 3
/**
 * The shadows. ON: how much light they take from a tile behind (of its light, not of what the eye sees), OFF: how dark they are
 * on the scene; ASIDE: how far they fall to the right and down, and SOFT: how far their edge spreads, in sizes of the tile.
 * Each is the cloth itself, drawn COPIES times a little apart, so it has the cloth's shape at every moment.
 */
const ON = 0.5, OFF = 0.24, ASIDE = [0.06, 0.12], SOFT = 0.32, COPIES = 16
/** How much steeper the folds are taken to be for their light and shade than they are. */
const RELIEF = 1.7
/** The cloth is matte: no shine on it, and a fold that faces the light gets only this share of the extra light. */
const FACING = 0.25
/** The hem, which gives the cloth some thickness: how wide it is (in sizes of the tile), how much light its upper edges catch and its lower ones lose. */
const HEM = 0.014, CATCH = 0.2, LOSE = 0.2

const surface = /* wgsl */`
struct Frame { nudge: vec2f, focal: f32, high: f32, turn: f32, turns: f32, a: f32, b: f32 }
struct Tile { mid: vec2f, near: f32, unit: f32, map: vec4f, first: f32, across: f32, down: f32, depth: f32, plain: f32, bands: f32, dim: f32, b: f32 }
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<storage, read> tiles: array<Tile>;
@group(0) @binding(2) var<storage, read> points: array<vec4f>;
@group(0) @binding(3) var smooth_: sampler;
@group(1) @binding(0) var picture: texture_2d<f32>;

struct Out {
  @builtin(position) place: vec4f, @location(0) uv: vec2f, @location(1) normal: vec3f, @location(2) eye: vec3f, @location(3) hollow: f32,
  @location(4) @interpolate(flat) map: vec4f, @location(5) @interpolate(flat) plain: f32, @location(6) @interpolate(flat) dim: f32,
  @location(7) edge: vec4f,
}

/** A grid point; beyond the edge the cloth is taken to go straight on. */
fn point(first: u32, last: vec2i, q: vec2i) -> vec3f {
  let c = clamp(q, vec2i(0), last);
  let p = points[first + u32(c.y * (last.x + 1) + c.x)].xyz;
  if (all(c == q)) { return p; }
  let m = clamp(2 * c - q, vec2i(0), last);
  return 2.0 * p - points[first + u32(m.y * (last.x + 1) + m.x)].xyz;
}
// The uniform cubic B-spline, its slope and its bend.
fn value(t: f32) -> vec4f { let s = 1.0 - t; return vec4f(s * s * s, 4.0 + t * t * (3.0 * t - 6.0), 4.0 + s * s * (3.0 * s - 6.0), t * t * t) / 6.0; }
fn slope(t: f32) -> vec4f { let s = 1.0 - t; return vec4f(-s * s, t * (3.0 * t - 4.0), -s * (3.0 * s - 4.0), t * t) / 2.0; }
fn bend(t: f32) -> vec4f { return vec4f(1.0 - t, 3.0 * t - 2.0, 1.0 - 3.0 * t, t); }

@vertex fn spread(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Out {
  let tile = tiles[i];
  let last = vec2i(i32(tile.across), i32(tile.down)) - 1;
  let wide = u32(last.x) * ${SUB}u + 1u;
  let at = vec2f(f32(v % wide), f32(v / wide)) / ${SUB}.0;
  let cell = min(vec2i(at), last - 1);
  let t = at - vec2f(cell);
  let u0 = value(t.x); let u1 = slope(t.x); let u2 = bend(t.x);
  let v0 = value(t.y); let v1 = slope(t.y); let v2 = bend(t.y);
  var p = vec3f(0); var right = vec3f(0); var down = vec3f(0); var curl = vec3f(0);
  // Bends are per cell; cells are about as wide as they are high.
  for (var j = 0; j < 4; j++) {
    var r0 = vec3f(0); var r1 = vec3f(0); var r2 = vec3f(0);
    for (var k = 0; k < 4; k++) { let c = point(u32(tile.first), last, cell + vec2i(k, j) - 1); r0 += c * u0[k]; r1 += c * u1[k]; r2 += c * u2[k]; }
    p += r0 * v0[j]; right += r1 * v0[j]; down += r0 * v1[j]; curl += r2 * v0[j] + r0 * v2[j];
  }
  let near = tile.near / (1.0 - p.z * tile.unit * tile.near / frame.focal);
  let on = (tile.mid + p.xy * tile.unit) * near;
  var o: Out;
  o.place = vec4f(on.x * 2.0 + frame.nudge.x, -on.y / frame.high + frame.nudge.y, tile.depth - (clamp(p.z * 0.2, -0.4, 0.4) + 0.09) / tile.bands, 1.0);
  o.uv = at / vec2f(last);
  o.normal = normalize(cross(right, down));
  o.eye = vec3f(-on, frame.focal);
  o.hollow = dot(curl, o.normal) / length(right);
  o.map = tile.map; o.plain = tile.plain; o.dim = tile.dim;
  let long = sqrt(f32(last.x) / f32(last.y));
  o.edge = vec4f(o.uv, 1.0 - o.uv) * vec4f(long, 1.0 / long, long, 1.0 / long);
  return o;
}

/** One of a shadow's copies: each has a depth of its own behind the tile, so a fold does not darken a place twice. */
@vertex fn fall(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> @builtin(position) vec4f {
  let tile = tiles[i / ${COPIES}u]; let copy = i % ${COPIES}u;
  let last = vec2i(i32(tile.across), i32(tile.down)) - 1;
  let wide = u32(last.x) * ${SUB}u + 1u;
  let at = vec2f(f32(v % wide), f32(v / wide)) / ${SUB}.0;
  let cell = min(vec2i(at), last - 1);
  let u = value(at.x - f32(cell.x)); let w = value(at.y - f32(cell.y));
  var p = vec3f(0);
  for (var j = 0; j < 4; j++) { for (var k = 0; k < 4; k++) { p += point(u32(tile.first), last, cell + vec2i(k, j) - 1) * u[k] * w[j]; } }
  // Spread evenly over a round patch, closer together in its middle; the drawings of one picture share the places out.
  let all = ${COPIES}.0 * frame.turns; let n = f32(copy) * frame.turns + frame.turn;
  let far = ${SOFT} * pow((n + 0.5) / all, 0.8); let way = n * 2.39996;
  let near = tile.near / (1.0 - p.z * tile.unit * tile.near / frame.focal);
  let on = (tile.mid + (p.xy + vec2f(${ASIDE.join(', ')}) + far * vec2f(cos(way), sin(way))) * tile.unit) * near;
  return vec4f(on.x * 2.0 + frame.nudge.x, -on.y / frame.high + frame.nudge.y, tile.depth + (0.49 - 0.16 * f32(copy) / ${COPIES}.0) / tile.bands, 1.0);
}
/** The colours behind lose the first three; where nothing is behind, the last is how dark the layer gets. */
@fragment fn dusk() -> @location(0) vec4f { return vec4f(vec3f(1.0 - pow(1.0 - ${ON}, 1.0 / ${COPIES}.0)), 1.0 - pow(1.0 - ${OFF}, 1.0 / ${COPIES}.0)); }

// From above, on the left, in front.
const LIGHT = normalize(vec3f(-0.5, -0.62, 0.72));
const WRAP = 0.35;
// What the deepest fold still gets.
const SHADE = 0.3;
@fragment fn dye(in: Out) -> @location(0) vec4f {
  let spare = 0.5 / vec2f(textureDimensions(picture));
  let ink = textureSample(picture, smooth_, clamp(in.map.xy + in.uv * in.map.zw, in.map.xy + spare, in.map.xy + in.map.zw - spare));
  let eye = normalize(in.eye);
  let out = normalize(in.normal * vec3f(${RELIEF}, ${RELIEF}, 1.0));
  let behind = dot(out, eye) < 0.0;
  let n = select(out, -out, behind);
  // How much light falls on it, against a cloth that hangs flat.
  let falls = SHADE + (1.0 - SHADE) * max(dot(n, LIGHT) + WRAP, 0.0) / (LIGHT.z + WRAP);
  let lit = min(falls, 1.0) + ${FACING} * max(falls - 1.0, 0.0);
  let hollow = clamp(in.hollow * select(1.0, -1.0, behind), -0.05, 0.8);
  var rgb = ink.rgb;
  // The back shows the print through the cloth, paler and in its own shade.
  if (behind) { rgb = mix(rgb, vec3f(dot(rgb, vec3f(0.21, 0.72, 0.07))), 0.35) * 0.72 + 0.03; }
  rgb = rgb * lit * (1.0 - 0.55 * hollow);
  // Somewhat less light towards the lower right, and the hem.
  rgb *= 1.05 - 0.05 * (in.uv.x + in.uv.y);
  rgb = rgb * (1.0 - ${LOSE} * (1.0 - smoothstep(0.0, ${HEM}, min(in.edge.z, in.edge.w)))) + ${CATCH} * rgb * (1.0 - smoothstep(0.0, ${HEM}, min(in.edge.x, in.edge.y)));
  return vec4f(select(rgb, ink.rgb, in.plain > 0.5) * in.dim * ink.a, ink.a);
}`

const whole = /* wgsl */`
struct Out { @builtin(position) place: vec4f, @location(0) uv: vec2f }
@vertex fn all_(@builtin(vertex_index) i: u32) -> Out { let uv = vec2f(f32((i << 1u) & 2u), f32(i & 2u)); return Out(vec4f(uv * vec2f(2, -2) + vec2f(-1, 1), 0, 1), uv); }
@group(0) @binding(0) var from_: texture_2d<f32>;
@group(0) @binding(1) var smooth_: sampler;
@fragment fn halve(in: Out) -> @location(0) vec4f { return textureSampleLevel(from_, smooth_, in.uv, 0.0); }
override SHARE: f32 = 1.0;
@fragment fn add(in: Out) -> @location(0) vec4f { return textureLoad(from_, vec2i(in.place.xy), 0) * SHARE; }
fn told(at: vec2f) -> vec4f {
  let c = textureLoad(from_, vec2i(at), 0);
  let l = clamp(c.rgb / max(c.a, 1e-5), vec3f(0), vec3f(1));
  return vec4f(select(1.055 * pow(l, vec3f(1.0 / 2.4)) - 0.055, l * 12.92, l <= vec3f(0.0031308)), min(c.a, 1.0));
}
@fragment fn screen(in: Out) -> @location(0) vec4f { let c = told(in.place.xy); return vec4f(c.rgb * c.a, c.a); }
@fragment fn file(in: Out) -> @location(0) vec4f { return told(in.place.xy); }`

export function makeDrape(device) {
  const HALF = 'rgba16float', DEEP = 'depth24plus', INK = 'rgba8unorm-srgb'
  const use = GPUTextureUsage, cloth = device.createShaderModule({ code: surface }), flat = device.createShaderModule({ code: whole })
  const soft = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', maxAnisotropy: 8 }), even = device.createSampler({ magFilter: 'linear', minFilter: 'linear' })
  const over = { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } }
  const sum = { color: { srcFactor: 'one', dstFactor: 'one' }, alpha: { srcFactor: 'one', dstFactor: 'one' } }
  const places = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } }, { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
    { binding: 2, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } }, { binding: 3, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
  ] }), print = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: {} }] })
  const draping = device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [places, print] }), vertex: { module: cloth, entryPoint: 'spread' }, fragment: { module: cloth, entryPoint: 'dye', targets: [{ format: HALF, blend: over }] },
    primitive: { topology: 'triangle-list' }, depthStencil: { format: DEEP, depthWriteEnabled: true, depthCompare: 'less' }, multisample: { count: 4 },
  })
  const shading = device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [places] }), vertex: { module: cloth, entryPoint: 'fall' },
    fragment: { module: cloth, entryPoint: 'dusk', targets: [{ format: HALF, blend: { color: { srcFactor: 'zero', dstFactor: 'one-minus-src' }, alpha: over.alpha } }] },
    primitive: { topology: 'triangle-list' }, depthStencil: { format: DEEP, depthWriteEnabled: true, depthCompare: 'less' }, multisample: { count: 4 },
  })
  const filling = (entryPoint, format, more = {}) => device.createRenderPipeline({ layout: 'auto', vertex: { module: flat, entryPoint: 'all_' }, fragment: { module: flat, entryPoint, targets: [{ format, blend: more.blend }], constants: more.constants } })
  const halving = filling('halve', INK), toFile = filling('file', 'rgba8unorm'), toScreen = new Map(), adding = new Map()
  const kept = (map, key, make) => { if (!map.has(key)) map.set(key, make()); return map.get(key) }

  /** An empty picture for a tile, with its smaller sizes down to `least` pixels. */
  function picture(width, height, least = 24) {
    const levels = Math.max(1, Math.floor(Math.log2(Math.min(width, height) / least)) + 1)
    const texture = device.createTexture({ size: [width, height], format: INK, mipLevelCount: levels, usage: use.TEXTURE_BINDING | use.COPY_DST | use.RENDER_ATTACHMENT })
    const views = Array.from({ length: levels }, (_, i) => texture.createView({ baseMipLevel: i, mipLevelCount: 1 }))
    return {
      width, height, texture, views, ink: device.createBindGroup({ layout: print, entries: [{ binding: 0, resource: texture.createView() }] }),
      steps: views.slice(1).map((_, i) => device.createBindGroup({ layout: halving.getBindGroupLayout(0), entries: [{ binding: 0, resource: views[i] }, { binding: 1, resource: even }] })),
    }
  }
  let fresh = []
  function fill(p, source) { device.queue.copyExternalImageToTexture({ source }, { texture: p.texture, premultipliedAlpha: true }, [p.width, p.height]); fresh.push(p) }
  const pass = (encoder, pipeline, group, view, loadOp = 'clear') => {
    const q = encoder.beginRenderPass({ colorAttachments: [{ view, loadOp, storeOp: 'store', clearValue: [0, 0, 0, 0] }] })
    q.setPipeline(pipeline); q.setBindGroup(0, group); q.draw(3); q.end()
  }

  const nets = new Map()
  /** The triangles over a grid of so many points. */
  const net = (nx, ny) => kept(nets, `${nx}/${ny}`, () => {
    const w = (nx - 1) * SUB, h = (ny - 1) * SUB, list = new Uint16Array(w * h * 6)
    for (let j = 0, n = 0; j < h; j++) for (let i = 0; i < w; i++) { const a = j * (w + 1) + i, b = a + w + 1; list.set([a, b, a + 1, a + 1, b, b + 1], n); n += 6 }
    const buffer = device.createBuffer({ size: list.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST })
    device.queue.writeBuffer(buffer, 0, list)
    return { buffer, count: list.length }
  })

  const frame = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
  let room = null, sheets = null
  const make = (tiles, points) => {
    if (room && room.tiles >= tiles && room.points >= points) return
    const store = size => device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST })
    room?.a.destroy(); room?.b.destroy()
    room = { tiles, points, a: store(tiles * 64), b: store(points * 16) }
    room.group = device.createBindGroup({ layout: places, entries: [{ binding: 0, resource: { buffer: frame } }, { binding: 1, resource: { buffer: room.a } }, { binding: 2, resource: { buffer: room.b } }, { binding: 3, resource: soft }] })
  }
  const paper = (w, h) => {
    if (sheets?.w === w && sheets.h === h) return sheets
    for (const t of sheets?.all ?? []) t.destroy()
    const t = (format, usage, sampleCount = 1) => device.createTexture({ size: [w, h], format, usage, sampleCount })
    const all = [t(HALF, use.RENDER_ATTACHMENT, 4), t(DEEP, use.RENDER_ATTACHMENT, 4), t(HALF, use.RENDER_ATTACHMENT | use.TEXTURE_BINDING), t(HALF, use.RENDER_ATTACHMENT | use.TEXTURE_BINDING)]
    return (sheets = { w, h, all, views: all.map(q => q.createView()) })
  }

  /**
   * Draws `times.length` pictures, a little apart in time and place, and lays them together (one is enough while playing).
   * `at(time)` gives the tiles, the furthest first: { mid, near, unit, map, picture, nx, ny,
   * plain, dim, bare (no shadow), write(points, from) }.
   */
  function draw(w, h, times, at) {
    const { views: [many, deep, one, all] } = paper(w, h), S = times.length
    const encoder = device.createCommandEncoder()
    for (const p of new Set(fresh)) p.steps.forEach((group, i) => pass(encoder, halving, group, p.views[i + 1]))
    fresh = []
    device.queue.submit([encoder.finish()])
    times.forEach((t, s) => {
      const list = at(t), points = list.reduce((n, q) => n + q.nx * q.ny, 0)
      make(Math.max(1, list.length), Math.max(1, points))
      const a = new Float32Array(list.length * 16), b = new Float32Array(points * 4)
      let from = 0
      list.forEach((q, i) => {
        a.set([...q.mid, q.near, q.unit, ...q.map, from, q.nx, q.ny, 1 - (i + 0.5) / list.length, q.plain ? 1 : 0, list.length, q.dim ?? 1, 0], i * 16)
        q.write(b, from * 4); from += q.nx * q.ny
      })
      // Each a part of a pixel aside, evenly spread, for smooth edges.
      const nudge = S > 1 ? [((s * 0.7549 + 0.5) % 1 - 0.5) * 2 / w, ((s * 0.5698 + 0.5) % 1 - 0.5) * 2 / h] : [0, 0]
      device.queue.writeBuffer(frame, 0, new Float32Array([...nudge, FOCAL, HIGH, s, S, 0, 0]))
      if (list.length) { device.queue.writeBuffer(room.a, 0, a); device.queue.writeBuffer(room.b, 0, b) }
      const encoder = device.createCommandEncoder()
      const q = encoder.beginRenderPass({
        colorAttachments: [{ view: many, resolveTarget: one, loadOp: 'clear', storeOp: 'discard', clearValue: [0, 0, 0, 0] }],
        depthStencilAttachment: { view: deep, depthLoadOp: 'clear', depthStoreOp: 'discard', depthClearValue: 1 },
      })
      q.setBindGroup(0, room.group)
      list.forEach((tile, i) => {
        const { buffer, count } = net(tile.nx, tile.ny)
        q.setIndexBuffer(buffer, 'uint16')
        if (!tile.bare) { q.setPipeline(shading); q.drawIndexed(count, COPIES, 0, 0, i * COPIES) }
        q.setPipeline(draping); q.setBindGroup(1, tile.picture.ink); q.drawIndexed(count, 1, 0, 0, i)
      })
      q.end()
      if (S > 1) { const add = kept(adding, S, () => filling('add', HALF, { blend: sum, constants: { SHARE: 1 / S } })); pass(encoder, add, device.createBindGroup({ layout: add.getBindGroupLayout(0), entries: [{ binding: 0, resource: one }] }), all, s ? 'load' : 'clear') }
      device.queue.submit([encoder.finish()])
    })
    return S > 1 ? all : one
  }
  const finish = (encoder, pipeline, from, to) => pass(encoder, pipeline, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: from }] }), to)

  /** On a canvas's own context. */
  function show(context, times, at) {
    const target = context.getCurrentTexture(), from = draw(target.width, target.height, times, at), encoder = device.createCommandEncoder()
    finish(encoder, kept(toScreen, target.format, () => filling('screen', target.format)), from, target.createView())
    device.queue.submit([encoder.finish()])
  }

  let copy = null
  /** As plain pixels: red, green, blue, and how much is there. One at a time. */
  async function pixels(w, h, times, at) {
    const row = Math.ceil(w * 4 / 256) * 256
    if (copy?.w !== w || copy.h !== h) {
      copy?.texture.destroy(); copy?.buffer.destroy()
      copy = { w, h, texture: device.createTexture({ size: [w, h], format: 'rgba8unorm', usage: use.RENDER_ATTACHMENT | use.COPY_SRC }), buffer: device.createBuffer({ size: row * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }) }
    }
    const from = draw(w, h, times, at), encoder = device.createCommandEncoder()
    finish(encoder, toFile, from, copy.texture.createView())
    encoder.copyTextureToBuffer({ texture: copy.texture }, { buffer: copy.buffer, bytesPerRow: row }, [w, h])
    device.queue.submit([encoder.finish()])
    await copy.buffer.mapAsync(GPUMapMode.READ)
    const got = new Uint8Array(copy.buffer.getMappedRange()), out = new Uint8ClampedArray(w * h * 4)
    if (row === w * 4) out.set(got)
    else for (let y = 0; y < h; y++) out.set(got.subarray(y * row, y * row + w * 4), y * w * 4)
    copy.buffer.unmap()
    return out
  }
  return { picture, fill, show, pixels }
}
