import { BufferAttribute, BufferGeometry, Color, DoubleSide, LineBasicNodeMaterial, LineSegments, MeshBasicNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu'
import { cameraPosition, float, mix, normalWorld, positionWorld, smoothstep, vec3 } from 'three/tsl'

/**
 * For the breakdown video only: the same shot as wires (?look=wire) or as plain grey clay (?look=solid). Everything stands,
 * bends and moves as in the film; only what it is made of changes. Without ?look nothing here is loaded.
 */
const LIME = [0.72, 1, 0.06], LINE = [0.36, 0.5, 0.56], DARK = [0.0035, 0.005, 0.007]

/** The mountains' own grid has two million triangles: every so many rows and columns of it, following the ground in between. */
function net(geometry, columns, rows, everyColumn, everyRow) {
  const ix = []
  for (let k = 0; k < rows; k += everyRow) for (let c = 0; c < columns - 1; c++) ix.push(k * columns + c, k * columns + c + 1)
  for (let c = 0; c < columns; c += everyColumn) for (let k = 0; k < rows - 1; k++) ix.push(k * columns + c, (k + 1) * columns + c)
  const g = new BufferGeometry()
  g.setAttribute('position', geometry.attributes.position)
  g.setIndex(new BufferAttribute(new Uint32Array(ix), 1))
  return g
}

/** Leaves only some of a mesh's pieces, those for which `keep` says so; `ofPiece` names the piece a corner belongs to. */
function thinOut(geometry, ofPiece, keep) {
  const all = geometry.index.array, ix = []
  for (let i = 0; i < all.length; i += 3) if (keep(ofPiece(all[i], i / 3))) ix.push(all[i], all[i + 1], all[i + 2])
  geometry.setIndex(new BufferAttribute(new Uint32Array(ix), 1))
}
const chance = (n) => { const x = Math.sin(n * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x) }

export function wear(look, { sky, meadow, peaks, figure, sun, grid }) {
  const [mountains, woods] = peaks.group.children, meshes = (group) => { const all = []; group.traverse((o) => { if (o.isMesh) all.push(o) }); return all }
  const turf = meadow.group.children.filter(o => o.geometry.isInstancedBufferGeometry), ground = meadow.group.children.find(o => !o.geometry.isInstancedBufferGeometry)
  const blades = turf.filter(o => !o.castShadow), casters = turf.filter(o => o.castShadow), trees = meshes(woods)
  const body = meshes(figure.group)
  const plain = (rgb) => { const m = new MeshBasicNodeMaterial({ side: DoubleSide }); m.colorNode = vec3(...rgb); return m }
  const far = cameraPosition.sub(positionWorld).length()

  if (look === 'solid') {
    const clay = (grey, old, { ao = false, normal = false, rough = 0.9 } = {}) => {
      const m = new MeshStandardNodeMaterial({ color: new Color(grey, grey, grey), roughness: rough, metalness: 0, side: DoubleSide })
      if (old?.positionNode) m.positionNode = old.positionNode
      if (normal) m.normalNode = old.normalNode
      if (ao) m.aoNode = old.aoNode
      return m
    }
    const leaf = clay(0.34, blades[0].material, { ao: true, normal: true }), spruce = clay(0.2, trees[0].material, { ao: true, normal: true })
    for (const o of blades) o.material = leaf
    for (const o of trees) o.material = spruce
    ground.material = clay(0.12); mountains.material = clay(0.3)
    const skin = clay(0.42, null, { rough: 0.55 }), dark = clay(0.1, null, { rough: 0.3 })
    for (const o of body) o.material = o.material.name === 'Joints' ? dark : skin
    const m = plain([0, 0, 0]), up = positionWorld.sub(cameraPosition).normalize().y
    m.colorNode = mix(vec3(0.42), vec3(0.2), smoothstep(0, 0.45, up)); m.depthWrite = false; m.fog = false
    sky.mesh.material = m
    return
  }

  sun.castShadow = false
  for (const o of casters) o.material = plain(DARK)
  const hide = (old) => { const m = plain(DARK); if (old?.positionNode) m.positionNode = old.positionNode; m.polygonOffset = true; m.polygonOffsetFactor = 1; m.polygonOffsetUnits = 2; return m }
  const wires = (rgb, strength, old) => {
    const m = new MeshBasicNodeMaterial({ wireframe: true, transparent: true, depthWrite: false, side: DoubleSide })
    if (old?.positionNode) m.positionNode = old.positionNode
    m.colorNode = vec3(...rgb); m.opacityNode = strength
    return m
  }
  const twin = (o, material) => { const w = o.clone(false); w.material = material; w.castShadow = false; w.renderOrder = 5; w.layers.set(0); o.parent.add(w); return w }
  // One blade in seventy, near the camera; all 33 million would be a white field. Under them the ground's own grid.
  const line = wires(LINE, mix(float(0.8), float(0), smoothstep(3, 30, far)), blades[0].material)
  for (const o of blades) {
    const root = o.geometry.attributes.root
    thinOut(o.geometry, v => root.getX(v) * 91.7 + root.getY(v) * 53.3, n => chance(n) < 1 / 70)
    o.material = line; o.renderOrder = 5
  }
  const lines = (parent, geometry, opacity) => {
    const m = new LineBasicNodeMaterial({ transparent: true, depthWrite: false })
    m.colorNode = vec3(...LINE); m.opacityNode = opacity
    const l = new LineSegments(geometry, m)
    l.frustumCulled = false; l.renderOrder = 4
    parent.add(l)
  }
  ground.material = hide(); mountains.material = hide()
  lines(meadow.group, net(ground.geometry, 361, 361, 1, 1), mix(float(0.75), float(0.03), smoothstep(4, 70, far)))
  lines(peaks.group, net(mountains.geometry, grid[0], grid[1], 8, 3), mix(float(0.8), float(0.35), smoothstep(1500, 9000, far)))
  // Of each tree two of its seven skirts (seven triangles each).
  const spruce = wires(LINE, float(0.13), trees[0].material)
  for (const o of trees) { thinOut(o.geometry, (_, t) => Math.floor(t / 7), n => n === 0 || n === 3); o.material = spruce; o.renderOrder = 5 }
  const lit = normalWorld.dot(vec3(-0.75, 0.55, 0.35).normalize()).mul(0.5).add(0.5)
  const skin = wires(LIME, mix(float(0.07), float(0.42), lit)), black = hide()
  for (const o of body) { o.material = black; twin(o, skin) }
  const night = plain(DARK); night.depthWrite = false; night.fog = false
  sky.mesh.material = night
}
