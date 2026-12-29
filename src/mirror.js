/**
 * A check, not part of the shot: the humanoid alone on a floor, seen as the recording's camera saw the person, to set
 * beside the recording (tools/mocap/beside.mjs), and from the side, to show errors in depth.
 */
import { AmbientLight, Color, DirectionalLight, GridHelper, HemisphereLight, Mesh, MeshStandardNodeMaterial, PCFShadowMap, PerspectiveCamera, PlaneGeometry, Quaternion, Scene, Vector3, WebGPURenderer } from 'three/webgpu'
import { SHOT } from './shot.js'

SHOT.pose = 'landscape'; SHOT.yaw = 0; SHOT.from = 0; SHOT.until = Infinity; SHOT.length = 0
const { makeFigure } = await import('./figure.js')
const renderer = new WebGPURenderer({ antialias: true, powerPreference: 'high-performance' })
await renderer.init()
renderer.shadowMap.enabled = true
renderer.shadowMap.type = PCFShadowMap
document.body.append(renderer.domElement)
const scene = new Scene()
scene.background = new Color(0x8f9aa0)
const figure = await makeFigure({ ground: () => 0 })
const floor = new Mesh(new PlaneGeometry(12, 12), new MeshStandardNodeMaterial({ color: 0xb4b6b0, roughness: 0.9 }))
floor.rotation.x = -Math.PI / 2
floor.receiveShadow = true
const lines = new GridHelper(12, 24, 0x666666, 0x999999)
lines.position.y = 0.002
const sun = new DirectionalLight(0xffffff, 3)
sun.position.set(2.5, 5, 3)
sun.castShadow = true
sun.shadow.mapSize.set(2048, 2048)
Object.assign(sun.shadow.camera, { left: -2.5, right: 2.5, top: 2.5, bottom: -2.5 })
sun.shadow.normalBias = 0.01
sun.shadow.camera.layers.enable(1)
scene.add(figure.group, floor, lines, sun, new HemisphereLight(0xffffff, 0x888877, 1.6), new AmbientLight(0xffffff, 0.5))
const { camera: seen } = figure.about
const front = new PerspectiveCamera(seen.fov, 9 / 16, 0.05, 100)
front.position.fromArray(seen.place)
front.quaternion.fromArray(seen.turn)
const side = new PerspectiveCamera(30, 9 / 16, 0.05, 100)
side.position.set(5, 1.1, 0)
side.lookAt(new Vector3(0, 1.0, 0))
const sheet = document.createElement('canvas')
const pen = sheet.getContext('2d')
window.mirror = {
  length: figure.length,
  /** The phone in the hand, close up: from its screen's side, its back, the finger tips' side, its top. */
  async hand(at, size) {
    sheet.width = size * 4
    sheet.height = size
    renderer.setSize(size, size, false)
    figure.at(at)
    const phone = figure.bones.RightHand.children.at(-1)
    const near = new PerspectiveCamera(24, 1, 0.02, 100)
    const lamp = new DirectionalLight(0xffffff, 5)
    scene.add(lamp)
    const middle = phone.getWorldPosition(new Vector3())
    for (const [i, from] of [[0.15, 0, 1], [-0.2, 0.1, -1], [-1, 0.25, 0.35], [-0.1, 1, 0.12]].entries()) {
      near.position.copy(phone.localToWorld(new Vector3(...from).setLength(0.62)))
      near.up.set(0, 1, 0).transformDirection(phone.matrixWorld)
      near.lookAt(middle)
      lamp.position.copy(near.position)
      lamp.target.position.copy(middle)
      lamp.target.updateMatrixWorld()
      renderer.render(scene, near)
      pen.drawImage(renderer.domElement, i * size, 0)
    }
    scene.remove(lamp)
    return sheet.toDataURL('image/jpeg', 0.92).split(',')[1]
  },
  figure, scene,
  /** The body, close up: face, chest, whole, and whole from behind. Turned with the hips, so it works in any pose. */
  async body(at, size) {
    sheet.width = size * 4
    sheet.height = size
    renderer.setSize(size, size, false)
    figure.at(at)
    const place = n => figure.bones[n].getWorldPosition(new Vector3())
    const ahead = new Vector3(0, 0, 1).applyQuaternion(figure.bones.Hips.getWorldQuaternion(new Quaternion())).setY(0).normalize()
    for (const [i, [bone, far, up]] of [['Head', 1.1, 0.1], ['Spine2', 1.9, 0], ['Hips', 4.6, 0], ['Hips', -4.6, 0]].entries()) {
      const near = new PerspectiveCamera(26, 1, 0.02, 100), to = place(bone)
      to.y += up
      near.position.copy(to).addScaledVector(ahead, far)
      near.position.y += 0.05
      near.lookAt(to)
      renderer.render(scene, near)
      pen.drawImage(renderer.domElement, i * size, 0)
    }
    return sheet.toDataURL('image/jpeg', 0.94).split(',')[1]
  },
  /** One moment from the front and from the side, next to each other. */
  async pair(at, width, height) {
    sheet.width = width * 2
    sheet.height = height
    renderer.setSize(width, height, false)
    figure.at(at)
    for (const [i, camera] of [front, side].entries()) {
      camera.aspect = width / height
      camera.updateProjectionMatrix()
      renderer.render(scene, camera)
      pen.drawImage(renderer.domElement, i * width, 0)
    }
    return sheet.toDataURL('image/jpeg', 0.92).split(',')[1]
  },
}
window.mirrorReady = true
