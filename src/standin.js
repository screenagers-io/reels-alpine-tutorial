import { LatheGeometry, Mesh, MeshStandardNodeMaterial, Quaternion, SphereGeometry, Vector2, Vector3 } from 'three/webgpu'

/**
 * A plain wooden figure, like a painter's, for as long as there is no character (README, step 1). It is made here, round the
 * skeleton that the movement brings along, so it needs no file of its own. Lengths are for a figure 1.83 m tall.
 */
export function dress(skeleton) {
  const wood = new MeshStandardNodeMaterial({ name: 'Wood', color: 0xb98a55, roughness: 0.58, metalness: 0 })
  const dark = new MeshStandardNodeMaterial({ name: 'Joints', color: 0x4a3524, roughness: 0.5, metalness: 0 })
  const bones = {}
  skeleton.updateWorldMatrix(true, true)
  skeleton.traverse((o) => { const [, name] = /^mixamorig[:_]?(\w+)$/.exec(o.name) ?? []; if (name) bones[name] = o })
  // Everything is placed while the figure stands in its rest pose, and then goes along with its bone.
  const at = name => bones[name].getWorldPosition(new Vector3()), k = at('HeadTop_End').y / 1.83, UP = new Vector3(0, 1, 0)
  const fix = (bone, mesh) => { mesh.updateMatrixWorld(); bones[bone].attach(mesh); return mesh }
  const ball = (bone, material, place, x, y = x, z = x) => { const m = new Mesh(new SphereGeometry(1, 40, 28), material); m.position.copy(place); m.scale.set(x * k, y * k, z * k); return fix(bone, m) }
  /** Turned on a lathe from one place to another, `a` thick at its beginning and `b` at its end, round at both, fuller by `belly` between. */
  const turned = (bone, material, from, to, a, b, belly = 0, flat = 1) => {
    a *= k; b *= k
    const way = to.clone().sub(from), long = way.length(), line = []
    for (let i = 0; i <= 8; i++) { const q = i / 8 * Math.PI / 2; line.push(new Vector2(a * Math.sin(q), -a * Math.cos(q) * 0.6)) }
    for (let i = 1; i < 12; i++) { const s = i / 12; line.push(new Vector2((a + (b - a) * s) * (1 + belly * Math.sin(Math.PI * s)), long * s)) }
    for (let i = 0; i <= 8; i++) { const q = i / 8 * Math.PI / 2; line.push(new Vector2(b * Math.cos(q), long + b * Math.sin(q) * 0.6)) }
    line[0].x = line.at(-1).x = 0
    const m = new Mesh(new LatheGeometry(line, 32), material)
    m.position.copy(from); m.quaternion.copy(new Quaternion().setFromUnitVectors(UP, way.normalize())); m.scale.z = flat
    return fix(bone, m)
  }
  const mid = (a, b, s = 0.5) => at(a).lerp(at(b), s), off = (p, x, y, z) => p.add(new Vector3(x * k, y * k, z * k))

  ball('Hips', wood, off(at('Hips'), 0, 0.005, 0), 0.158, 0.105, 0.112)
  ball('Spine', dark, mid('Spine', 'Spine1', 0.6), 0.098, 0.1, 0.082)
  ball('Spine2', wood, off(mid('Spine2', 'Neck', 0.3), 0, 0, 0.012), 0.168, 0.178, 0.118)
  turned('Neck', dark, off(at('Neck'), 0, -0.02, 0), off(at('Head'), 0, 0.03, 0.005), 0.05, 0.044)
  ball('Head', wood, off(at('Head'), 0, 0.108, 0.026), 0.079, 0.122, 0.1)
  for (const side of ['Left', 'Right']) {
    const arm = at(`${side}Arm`), elbow = at(`${side}ForeArm`), wrist = at(`${side}Hand`), hip = at(`${side}UpLeg`), knee = at(`${side}Leg`), ankle = at(`${side}Foot`), toes = at(`${side}ToeBase`), tip = at(`${side}Toe_End`)
    ball(`${side}Arm`, dark, arm, 0.055)
    turned(`${side}Arm`, wood, arm.clone().lerp(elbow, 0.12), arm.clone().lerp(elbow, 0.9), 0.05, 0.036, 0.08)
    ball(`${side}ForeArm`, dark, elbow, 0.037)
    turned(`${side}ForeArm`, wood, elbow.clone().lerp(wrist, 0.1), elbow.clone().lerp(wrist, 0.92), 0.038, 0.026, 0.1)
    ball(`${side}Hand`, dark, wrist, 0.026)
    turned(`${side}Hand`, wood, wrist.clone().lerp(at(`${side}HandMiddle1`), 0.25), at(`${side}HandMiddle1`).lerp(at(`${side}HandRing1`), 0.3), 0.03, 0.04, 0, 0.5)
    for (const finger of ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky']) for (const i of [1, 2, 3]) {
      const thick = (finger === 'Thumb' ? 0.0115 : finger === 'Pinky' ? 0.008 : 0.0095) * (1 - 0.08 * (i - 1))
      turned(`${side}Hand${finger}${i}`, wood, at(`${side}Hand${finger}${i}`), at(`${side}Hand${finger}${i + 1}`), thick, thick * 0.92)
    }
    ball(`${side}UpLeg`, dark, hip, 0.078)
    turned(`${side}UpLeg`, wood, hip.clone().lerp(knee, 0.1), hip.clone().lerp(knee, 0.93), 0.083, 0.052, 0.08)
    ball(`${side}Leg`, dark, knee, 0.052)
    turned(`${side}Leg`, wood, knee.clone().lerp(ankle, 0.08), knee.clone().lerp(ankle, 0.92), 0.052, 0.034, 0.16)
    ball(`${side}Foot`, dark, ankle, 0.035)
    // The heel stands on the ground under the ankle.
    turned(`${side}Foot`, wood, new Vector3(ankle.x, 0.036 * k, ankle.z - 0.035 * k), new Vector3(toes.x, 0.034 * k, toes.z), 0.036, 0.042)
    turned(`${side}ToeBase`, wood, new Vector3(toes.x, 0.032 * k, toes.z + 0.012 * k), new Vector3(tip.x, 0.026 * k, tip.z - 0.015 * k), 0.04, 0.028)
  }
  return bones
}
