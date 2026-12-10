import type { VRM, VRMHumanBoneName } from '@pixiv/three-vrm'
import * as THREE from 'three'

/**
 * The toy: a sleeve in a flashlight-style case, made here (no model file):
 * a dark case with a slight waist, a wider head round the opening with a
 * soft insert showing, and a screw cap at the closed end. The opening is at
 * its local -Y end; its axis is local Y.
 */
export interface Toy {
  group: THREE.Group
  /** Body radius and full length, metres. */
  radius: number
  length: number
}

export function makeToy(height: number): Toy {
  const s = height / 1.7
  const R = 0.029 * s
  const L = 0.23 * s
  const y = (f: number) => (f - 0.5) * L
  // A lathe's outside is the side to the right of its outline walking
  // upwards (towards the cap): outlines here go that way, or the faces are
  // drawn inside out and the part looks see-through.
  // The case: from the lip inside the opening, out over the head, down the
  // body (a slight waist for the grip), to the cap's seam.
  const casePts = [
    [0.66, 0.012], [0.78, 0.0], [1.12, 0.0], [1.22, 0.012], [1.24, 0.05], [1.22, 0.11],
    [1.12, 0.15], [1.02, 0.2], [0.99, 0.3], [0.95, 0.45], [0.95, 0.55], [0.99, 0.7],
    [1.0, 0.86], [0.99, 0.9],
  ].map(([r, f]) => new THREE.Vector2(r * R, y(f)))
  const caseMat = new THREE.MeshStandardMaterial({ color: 0x24212C, roughness: 0.38, metalness: 0.12, side: THREE.DoubleSide })
  const body = new THREE.Mesh(new THREE.LatheGeometry(casePts, 40), caseMat)
  // The cap at the closed end: a little lighter, up the side and over a
  // gently domed end, closed in the middle.
  const capPts = [
    [1.0, 0.905], [1.02, 0.91], [1.02, 0.955], [0.97, 0.982], [0.82, 0.996], [0.5, 1.004], [0.0, 1.008],
  ].map(([r, f]) => new THREE.Vector2(r * R, y(f)))
  const cap = new THREE.Mesh(new THREE.LatheGeometry(capPts, 40), new THREE.MeshStandardMaterial({ color: 0x34303E, roughness: 0.45, metalness: 0.15, side: THREE.DoubleSide }))
  // A thin bright ring where the cap meets the case.
  const seam = new THREE.Mesh(new THREE.TorusGeometry(1.0 * R, 0.05 * R, 8, 40), new THREE.MeshStandardMaterial({ color: 0x5E5568, roughness: 0.35, metalness: 0.5 }))
  seam.rotation.x = Math.PI / 2
  seam.position.y = y(0.905)
  // The insert: soft, pink, dipping into a small opening in the middle.
  const insertPts = [
    [0.7, 0.014], [0.6, 0.012], [0.4, 0.016], [0.2, 0.03], [0.1, 0.05], [0.0, 0.06],
  ].map(([r, f]) => new THREE.Vector2(r * R, y(f)))
  const insert = new THREE.Mesh(
    new THREE.LatheGeometry(insertPts, 32),
    new THREE.MeshStandardMaterial({ color: 0xEFA0B2, roughness: 0.55, side: THREE.DoubleSide }),
  )
  const hole = new THREE.Mesh(new THREE.CircleGeometry(0.09 * R, 20), new THREE.MeshBasicMaterial({ color: 0x3B1820 }))
  hole.rotation.x = Math.PI / 2
  hole.position.y = y(0.058)
  const group = new THREE.Group()
  group.add(body, cap, seam, insert, hole)
  group.traverse((o) => {
    o.frustumCulled = false
  })
  return { group, radius: R, length: L }
}

/** Set a normalized bone's rotation as for a VRM 1.0 model (a 0.x model's frame is turned round: x and z flip). */
export function boneRot(vrm: VRM, n: VRMHumanBoneName, x: number, y: number, z: number) {
  const b = vrm.humanoid.getNormalizedBoneNode(n)
  if (!b)
    return
  const flip = vrm.meta?.metaVersion === '0'
  b.quaternion.setFromEuler(new THREE.Euler(flip ? -x : x, y, flip ? -z : z))
}

const FINGERS = ['Index', 'Middle', 'Ring', 'Little'] as const
const JOINTS = ['Proximal', 'Intermediate', 'Distal'] as const

/** Turns of the thumb's three bones (radians about each bone's x, y, z, as `boneRot` takes them). */
export type ThumbPose = Record<'Metacarpal' | 'Proximal' | 'Distal', [number, number, number]>

/** A thumb pose for when there's no fit (a model without thumb bones gets none anyway); right hand, the left mirrors it. */
const THUMB: ThumbPose = {
  Metacarpal: [0, -0.45, 1.0],
  Proximal: [0, -0.15, -0.35],
  Distal: [0, 0, -0.35],
}

/** Close a hand round the toy (k = 1), or partly; the thumb as fitted (`fitThumb`) when given. */
export function grip(vrm: VRM, side: 'left' | 'right', k = 1, thumb?: ThumbPose | null) {
  const sign = side === 'right' ? 1 : -1
  const amount = [1.0, 1.05, 0.65]
  for (const f of FINGERS) {
    const extra = f === 'Little' ? 0.1 : f === 'Index' ? -0.08 : 0
    JOINTS.forEach((j, i) => boneRot(vrm, `${side}${f}${j}` as VRMHumanBoneName, 0, 0, sign * (amount[i] + extra) * k))
  }
  for (const [j, [x, y, z]] of Object.entries(thumb ?? THUMB)) {
    const s = thumb ? 1 : sign
    boneRot(vrm, `${side}Thumb${j}` as VRMHumanBoneName, x * k, s * y * k, s * z * k)
  }
}

/**
 * A thumb pose for this hand round this toy. The toy is too thick for a
 * fist's thumb over the fingers: the thumb should come round from the
 * wrist side and rest on the far side from the palm, opposite the fingers.
 * Models' thumbs rest every which way, so a fixed pose goes through the toy
 * on some: this tries a grid of turns and keeps the one that stays outside
 * the toy, rests its tip there, and turns least. `point` and `dir` are the
 * toy's axis in the hand's own frame; the fingers must be curled already.
 */
export function fitThumb(vrm: VRM, side: 'left' | 'right', point: THREE.Vector3, dir: THREE.Vector3, radius: number, height: number): ThumbPose | null {
  const node = (n: string) => vrm.humanoid.getNormalizedBoneNode(n as VRMHumanBoneName)
  const hand = node(`${side}Hand`)
  const meta = node(`${side}ThumbMetacarpal`)
  const prox = node(`${side}ThumbProximal`)
  const dist = node(`${side}ThumbDistal`)
  if (!hand || !meta || !prox || !dist)
    return null
  const flip = vrm.meta?.metaVersion === '0' ? -1 : 1
  const sign = side === 'right' ? 1 : -1
  const d = dir.clone().normalize()
  // Round the axis: e1 towards the palm (the palm faces -Y in the hand's
  // frame, so the palm is on the +Y side of the toy), e2 a quarter turn on,
  // towards the wrist (the fingers point along -X for a right 1.0 hand).
  const e1 = new THREE.Vector3(0, 1, 0).addScaledVector(d, -d.y).normalize()
  const e2 = new THREE.Vector3().crossVectors(d, e1)
  const wrist = new THREE.Vector3(side === 'right' ? flip : -flip, 0, 0)
  if (e2.dot(wrist) < 0)
    e2.negate()
  const skin = radius + height * 0.005
  const tipLen = dist.position.length() * 0.85
  const reach = prox.position.length() + dist.position.length() + tipLen
  const keep = [meta, prox, dist].map(b => b.quaternion.clone())
  hand.updateWorldMatrix(true, false)
  const _w = new THREE.Vector3()
  const _r = new THREE.Vector3()
  const at = (b: THREE.Object3D, v = new THREE.Vector3()) => hand.worldToLocal(b.getWorldPosition(v))
  const base = at(meta)
  const baseA = base.clone().sub(point).dot(d)
  const radial = (p: THREE.Vector3) => _r.copy(p).sub(point).addScaledVector(d, -p.clone().sub(point).dot(d))
  const tipDir = dist.position.clone().normalize()
  const pose = (my: number, mz: number, mx: number, c: number): ThumbPose => ({
    Metacarpal: [mx, sign * my, sign * mz],
    Proximal: [0, 0, sign * c],
    Distal: [0, 0, sign * c * 1.1],
  })
  const score = (p: ThumbPose) => {
    for (const [j, [x, y, z]] of Object.entries(p))
      boneRot(vrm, `${side}Thumb${j}` as VRMHumanBoneName, x, y, z)
    meta.updateMatrixWorld(true)
    const pj = at(prox)
    const dj = at(dist)
    const tip = hand.worldToLocal(dist.localToWorld(_w.copy(tipDir).multiplyScalar(tipLen)))
    const mid = dj.clone().lerp(tip, 0.5)
    let cost = 0
    // Nothing inside the toy.
    for (const q of [pj, dj, mid, tip]) {
      const inside = Math.max(0, skin - radial(q).length())
      cost += 300 * (inside / skin) ** 2
    }
    // The tip resting on it, come round from the wrist side to the far side.
    const r = radial(tip)
    cost += 25 * ((r.length() - skin) / skin) ** 2
    const angle = Math.atan2(r.dot(e2), r.dot(e1))
    cost += 3 * (angle - 2.3) ** 2
    // Round the toy, not along it.
    const along = Math.abs(tip.clone().sub(point).dot(d) - baseA)
    cost += 8 * Math.max(0, along / reach - 0.45) ** 2
    const [, my, mz] = p.Metacarpal
    cost += 0.04 * (my * my + mz * mz + p.Metacarpal[0] ** 2 + p.Proximal[2] ** 2)
    return cost
  }
  let best = pose(0, 0, 0, 0)
  let bestCost = Infinity
  const consider = (my: number, mz: number, mx: number, c: number) => {
    const p = pose(my, mz, mx, c)
    const cost = score(p)
    if (cost < bestCost) {
      bestCost = cost
      best = p
    }
    return p
  }
  for (let my = -1.2; my <= 0.61; my += 0.2) {
    for (let mz = -0.6; mz <= 1.61; mz += 0.2) {
      for (const mx of [-0.5, 0, 0.5]) {
        for (const c of [-0.8, -0.4, 0, 0.4, 0.8])
          consider(my, mz, mx, c)
      }
    }
  }
  // A finer look round the best.
  const [bx, by, bz] = best.Metacarpal
  const [cmy, cmz, cmx, cc] = [by * sign, bz * sign, bx, best.Proximal[2] * sign]
  for (const dy of [-0.1, 0, 0.1]) {
    for (const dz of [-0.1, 0, 0.1]) {
      for (const dx of [-0.2, 0, 0.2]) {
        for (const dc of [-0.2, 0, 0.2])
          consider(cmy + dy, cmz + dz, cmx + dx, cc + dc)
      }
    }
  }
  ;[meta, prox, dist].forEach((b, i) => b.quaternion.copy(keep[i]))
  meta.updateMatrixWorld(true)
  return best
}

/**
 * Put the toy in a hand: a child of the hand's normalized bone, through the
 * closed fist (along the line from thumb to little finger), held nearer its
 * closed end, the opening out towards `inWorld` (the way the hand moves to
 * go deeper) when given.
 */
export function holdIn(vrm: VRM, toy: Toy, side: 'left' | 'right', height: number, inWorld?: THREE.Vector3 | null): { point: THREE.Vector3, dir: THREE.Vector3 } | null {
  const hand = vrm.humanoid.getNormalizedBoneNode(`${side}Hand` as VRMHumanBoneName)
  if (!hand)
    return null
  const flip = vrm.meta?.metaVersion === '0' ? -1 : 1
  // In the hand's own frame (a VRM 1.0 model at rest): fingers point out
  // along X (-X for the right hand), the palm faces -Y, the thumb side is
  // fingers × palm. A 0.x model's frame is turned round.
  const fingers = new THREE.Vector3(side === 'right' ? -flip : flip, 0, 0)
  const palm = new THREE.Vector3(0, -1, 0)
  const across = new THREE.Vector3().crossVectors(fingers, palm)
  // The fist closes about two thirds of the way to the knuckles.
  const knuckle = vrm.humanoid.getNormalizedBoneNode(`${side}MiddleProximal` as VRMHumanBoneName)
  const palmLen = knuckle ? knuckle.position.length() : height * 0.05
  let axis = across.clone()
  if (inWorld && inWorld.lengthSq() > 1e-8) {
    hand.updateWorldMatrix(true, false)
    const inLocal = inWorld.clone().applyQuaternion(hand.getWorldQuaternion(new THREE.Quaternion()).invert())
    if (inLocal.dot(axis) < 0)
      axis.negate()
  }
  axis = axis.normalize()
  const g = toy.group
  hand.add(g)
  // The opening (local -Y) out along `axis`; gripped at 60% of the way to the cap.
  g.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), axis)
  g.position.copy(fingers).multiplyScalar(palmLen * 0.7)
    .addScaledVector(palm, toy.radius + height * 0.01)
    .addScaledVector(axis, toy.length * 0.1)
  g.visible = true
  return { point: g.position.clone(), dir: axis.clone() }
}
