import { AnimationMixer, Group, MathUtils, Vector3 } from 'three/webgpu'
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { LIGHT } from './light.js'
import { SHOT } from './shot.js'
import { dress } from './standin.js'
import { feet, landHeight } from './world.js'

/**
 * The character: any model with a Mixamo skeleton, made ready by `npm run character`. It is not in the repository
 * (see the README, step 1): without it a wooden stand-in makes the movement (standin.js). SHOT.pose names what it does: 'landscape' films the view with a phone, taken from a recording of
 * a person (tools/mocap), the part from SHOT.from to SHOT.until seconds. Each movement is made for one character: with another
 * one, `npm run character` makes it anew.
 */
const CHARACTER = '/avatar/character.glb'
const MOVES = { landscape: '/avatar/moves/landscape.glb' }
/** The dev server answers with a page of its own for a file that is not there, hence the kind. */
const there = url => fetch(url, { method: 'HEAD' }).then(r => r.ok && !/html/.test(r.headers.get('content-type')), () => false)
const unreadable = () => { throw new Error("public/avatar/character.glb can't be read. Make it again: step 1 in the README.") }

/** The phone's silver finish; the file itself is burgundy. */
const SILVER = {
  Frame: { color: [0.8552, 0.8585, 0.8391], metalness: 0.67 },
  'Back Glass': { color: [0.9107, 0.91, 0.9017] },
  Logo: { color: [1, 1, 0.9819], metalness: 0.4 },
  'Antenna Bands': { color: [0.6941, 0.6941, 0.6791], metalness: 0.5, roughness: 0.54 },
  'Camera Control Rim': { color: [0.6536, 0.656, 0.6416] },
  'Camera Control': { color: [0.7333, 0.7388, 0.7059] },
  'Camera Rings': { color: [0.01, 0.01, 0.01], metalness: 0.7, roughness: 0.05 },
  'Lens Barrels': { color: [0.01, 0.01, 0.01], metalness: 0, roughness: 1 },
  LiDAR: { color: [0.0023, 0.0023, 0.0023] },
  Flash: { color: [2.0538, 2.0538, 2.0538] },
  'Flash Rim': { color: [0.5771, 0.5904, 0.6038] },
  'Speaker Mesh': { color: [0.1248, 0.1248, 0.1248] },
  'Speaker Ports': { color: [0.499, 0.507, 0.522] },
  Screws: { color: [0.5, 0.5076, 0.523] },
  'USB-C Trim': { color: [0.3536, 0.3547, 0.3485] },
  'USB-C Housing': { color: [1.0978, 1.0979, 1.0977] },
}

/** The phone, true size, upright, its screen facing +Z and its middle at 0. */
async function makePhone(loader, screens) {
  const phone = (await loader.loadAsync('/phone/iphone-18-pro.glb')).scene
  phone.traverse((o) => {
    if (!o.isMesh) return
    o.castShadow = o.receiveShadow = true
    o.layers.enable(1)
    const { color, ...rest } = SILVER[o.material.name.replace('iPhone 18 Pro ', '')] ?? {}
    if (color) o.material.color.setRGB(...color)
    Object.assign(o.material, rest)
    if (o.material.name.endsWith(' Screen')) screens.push(o.material.emissive)
  })
  return phone
}

export async function makeFigure({ ground = landHeight } = {}) {
  const loader = new GLTFLoader().setDRACOLoader(new DRACOLoader().setDecoderPath('/draco/'))
  const move = MOVES[SHOT.pose]
  if (!move) throw new Error(`No movement is called ${SHOT.pose}: they are ${Object.keys(MOVES).join(', ')}.`)
  const [gltf, moves] = await Promise.all([there(CHARACTER).then(yes => (yes ? loader.loadAsync(CHARACTER).catch(unreadable) : null)), loader.loadAsync(move)])
  if (!gltf) console.warn('No character yet: this is a wooden stand-in. For a character see step 1 in the README.')
  const body = gltf?.scene ?? moves.scene
  const group = new Group()
  group.rotation.y = MathUtils.degToRad(SHOT.yaw)
  group.position.y = ground(0, 0)
  // The stand-in is made before anything turns or moves it.
  const bones = gltf ? {} : dress(body), skin = new Set()
  group.add(body)
  body.traverse((o) => {
    if (o.isBone) bones[o.name.replace(/^mixamorig[:_]?/, '')] = o
    if (o.isMesh) {
      o.castShadow = o.receiveShadow = true
      o.frustumCulled = false
      skin.add(o.material)
      // Seen by the sun's own view as well as the camera's (see meadow.js).
      o.layers.enable(1)
      for (const t of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap']) if (o.material[t]) o.material[t].anisotropy = 16
    }
  })
  /** What the recording also knows: its camera, and how the phone lies in the hand. */
  const about = moves.asset.extras ?? {}
  let phone = null
  const screens = []
  if (about.phone) {
    phone = await makePhone(loader, screens)
    phone.position.fromArray(about.phone.place)
    phone.quaternion.fromArray(about.phone.turn)
    bones.RightHand.add(phone)
  }
  const mixer = new AnimationMixer(body)
  const clip = moves.animations[0]
  mixer.clipAction(clip).play()
  /** How long the film is, and how many seconds of the recording go into one of its own. */
  const end = Math.min(SHOT.until, clip.duration - 1e-4)
  const length = SHOT.length || end - SHOT.from
  const pace = (end - SHOT.from) / length

  const v = () => new Vector3()
  const pose = (seconds) => { mixer.setTime(seconds); group.updateWorldMatrix(true, true) }
  // Where the body is from side to side, slowly: the camera keeps it in the middle.
  const STEP = 0.25, sway = []
  for (let s = 0; s <= length + STEP; s += STEP) { pose(Math.min(SHOT.from + s * pace, end)); sway.push(bones.Hips.getWorldPosition(v()).x) }
  const slow = sway.map((_, i) => { let sum = 0, all = 0; for (const [j, x] of sway.entries()) { const w = Math.exp(-(((j - i) * STEP) ** 2) / 50); sum += w * x; all += w } return sum / all })
  const middle = (t) => { const x = MathUtils.clamp(t / STEP, 0, slow.length - 2), i = Math.max(0, Math.min(slow.length - 2, Math.floor(x))); return MathUtils.lerp(slow[i], slow[i + 1], x - i) }
  const at = (t) => {
    // The recording plays once and holds its last moment.
    pose(MathUtils.clamp(SHOT.from + t * pace, 0, end))
    // The phone's screen is on; in the sun that does not show.
    for (const s of screens) s.setRGB(0.5, 0.75, 1.1).multiplyScalar(LIGHT.night.value)
    for (const [i, name] of ['LeftFoot', 'RightFoot'].entries()) {
      const heel = bones[name].getWorldPosition(v())
      const toe = (bones[name.replace('Foot', 'ToeBase')] ?? bones[name]).getWorldPosition(v())
      feet[i].value.set((heel.x + toe.x) / 2, (heel.z + toe.z) / 2)
    }
  }
  at(0)
  return { group, at, middle, bones, skin, length, about, face: () => bones.Head.getWorldPosition(v()) }
}
