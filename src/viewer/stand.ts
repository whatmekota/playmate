import type { VRM, VRMHumanBoneName } from '@pixiv/three-vrm'
import type { ToyMode, ViewerInput } from './api'
import type { Toy } from './toy'
import * as THREE from 'three'
import type { ThumbPose } from './toy'
import { fitThumb, grip } from './toy'

/**
 * The standing pose: she stands facing you, breathes, looks at you, and her
 * right hand holds the toy and moves with the stroke. All made in code, so it
 * works with any VRM and needs no animation files.
 *
 * Rotations are written as for a VRM 1.0 model (facing +Z, her left at +X);
 * a VRM 0.x model's normalized bones face the other way, so x and z flip.
 */

const _v1 = new THREE.Vector3()
const _v2 = new THREE.Vector3()
const _v3 = new THREE.Vector3()
const _q1 = new THREE.Quaternion()
const _q2 = new THREE.Quaternion()
const _m0 = new THREE.Matrix4()
const _m1 = new THREE.Matrix4()
const _e = new THREE.Euler()

const FINGERS = ['Index', 'Middle', 'Ring', 'Little'] as const
const JOINTS = ['Proximal', 'Intermediate', 'Distal'] as const

/** A rotation taking the frame (dir, side) onto (dir2, side2); dirs and sides need not be exactly at right angles. */
function frameRotation(dir: THREE.Vector3, side: THREE.Vector3, dir2: THREE.Vector3, side2: THREE.Vector3, out: THREE.Quaternion) {
  const basis = (d: THREE.Vector3, s: THREE.Vector3, m: THREE.Matrix4) => {
    const x = d.clone().normalize()
    const z = new THREE.Vector3().crossVectors(x, s).normalize()
    const y = new THREE.Vector3().crossVectors(z, x)
    return m.makeBasis(x, y, z)
  }
  basis(dir, side, _m0)
  basis(dir2, side2, _m1)
  _m1.multiply(_m0.transpose())
  return out.setFromRotationMatrix(_m1)
}

interface Rest {
  /** World rotation at rest. */
  q: THREE.Quaternion
}

export class StandPose {
  readonly toy: Toy
  /** The thumb fitted round the toy, per way of holding it. */
  private thumbs = new Map<ToyMode, ThumbPose | null>()
  private vrm: VRM
  private flip: boolean
  private rest = new Map<string, Rest>()
  private upperLen: number
  private lowerLen: number
  private handLen: number
  private restDirUpper: THREE.Vector3
  private restDirLower: THREE.Vector3
  private restDirHand: THREE.Vector3
  /** Model height, metres: everything is sized from it. */
  private h: number
  private hipsY: number
  /** The hand's place, smoothed a touch: stops a jitter in the stream showing. */
  private grip = new THREE.Vector3()
  private gripReady = false
  mode: ToyMode = 'upright'

  constructor(vrm: VRM, height: number, toy: Toy) {
    this.vrm = vrm
    this.flip = vrm.meta?.metaVersion === '0'
    this.h = height
    const pos = (n: VRMHumanBoneName) => this.node(n)?.getWorldPosition(new THREE.Vector3()) ?? new THREE.Vector3()
    vrm.scene.updateMatrixWorld(true)
    for (const n of ['rightUpperArm', 'rightLowerArm', 'rightHand'] as VRMHumanBoneName[]) {
      const node = this.node(n)
      if (node)
        this.rest.set(n, { q: node.getWorldQuaternion(new THREE.Quaternion()) })
    }
    const s = pos('rightUpperArm')
    const e = pos('rightLowerArm')
    const w = pos('rightHand')
    const k = this.node('rightMiddleProximal') ? pos('rightMiddleProximal') : w.clone().add(new THREE.Vector3(-0.08 * height / 1.6, 0, 0))
    this.upperLen = s.distanceTo(e)
    this.lowerLen = e.distanceTo(w)
    this.handLen = Math.max(0.03, w.distanceTo(k))
    this.restDirUpper = e.clone().sub(s).normalize()
    this.restDirLower = w.clone().sub(e).normalize()
    this.restDirHand = k.clone().sub(w).normalize()
    this.hipsY = pos('hips').y
    this.toy = toy
  }

  private node(n: VRMHumanBoneName) {
    return this.vrm.humanoid.getNormalizedBoneNode(n)
  }

  /** Set a bone's rotation, as for a VRM 1.0 model. */
  private rot(n: VRMHumanBoneName, x: number, y: number, z: number) {
    const b = this.node(n)
    if (!b)
      return
    _e.set(this.flip ? -x : x, y, this.flip ? -z : z)
    b.quaternion.setFromEuler(_e)
  }

  /** Give `bone` this world rotation (its parent as it is now). */
  private setWorld(n: VRMHumanBoneName, q: THREE.Quaternion) {
    const b = this.node(n)
    if (!b?.parent)
      return
    b.parent.getWorldQuaternion(_q2)
    b.quaternion.copy(_q2.invert().multiply(q))
    b.updateMatrixWorld(true)
  }

  update(t: number, dt: number, input: ViewerInput) {
    const vrm = this.vrm
    const ax = input.axes
    const pos = ax.L0 ?? 0.5
    const c = (k: string) => (ax[k] ?? 0.5) - 0.5
    const spm = input.spm
    const breath = 0.25 + Math.min(0.35, spm / 400)

    // Body: a slow sway, breathing, and a little of the stroke in the chest.
    this.rot('hips', 0, 0.04 * Math.sin(t * 0.37), 0.015 * Math.sin(t * 0.53))
    this.rot('spine', 0.03 + 0.012 * Math.sin(t * 0.8), (pos - 0.5) * 0.05, 0.01 * Math.sin(t * 0.41))
    this.rot('chest', 0.02 * Math.sin(t * Math.PI * 2 * breath), 0, 0)
    this.rot('upperChest', (0.5 - pos) * 0.035, (pos - 0.5) * 0.04, 0)
    // Legs: weight a touch on one side.
    this.rot('leftUpperLeg', 0, 0, 0.02)
    this.rot('rightUpperLeg', 0, 0, -0.03)

    // Head: a slow idle drift (turning to the camera is LookAt's, on top).
    const tilt = 0.04 * Math.sin(t * 0.3)
    this.rot('neck', 0.04, 0.05 * Math.sin(t * 0.21), tilt * 0.5)
    this.rot('head', 0.03, 0.06 * Math.sin(t * 0.17), tilt)

    // Left arm: down by her side, relaxed.
    this.rot('leftShoulder', 0, 0, -0.05)
    this.rot('leftUpperArm', 0.05, -0.2, -1.3 + 0.02 * Math.sin(t * 0.9))
    this.rot('leftLowerArm', 0, -0.35, 0)
    this.rot('leftHand', 0, -0.1, -0.1)
    for (const f of FINGERS) {
      for (const j of JOINTS)
        this.rot(`left${f}${j}` as VRMHumanBoneName, 0, 0, -0.18)
    }
    this.rot('leftThumbProximal', 0, 0.2, 0)

    vrm.scene.updateMatrixWorld(true)

    // The toy and her grip. The toy's line runs in front of her hips: bottom
    // of the stroke at one end, top at the other.
    const h = this.h
    const len = h * 0.08
    const axis = _v3
    const base = new THREE.Vector3()
    if (this.mode === 'toward') {
      // Pointing at you, from about where you'd be.
      axis.set(0, 0.25, -1).normalize()
      base.set(-0.02 * h, this.hipsY * 1.02, h * 0.22)
    }
    else {
      axis.set(0, 1, 0.18).normalize()
      base.set(-0.02 * h, this.hipsY * 0.93, h * 0.13)
    }
    // Extra axes: roll and pitch tilt it, surge and sway move it.
    axis.applyEuler(_e.set(c('R2') * 0.7, 0, -c('R1') * 0.7))
    base.x += c('L2') * h * 0.06
    base.z += c('L1') * h * 0.05

    // The hand: palm against the toy, fingers round it, thumb along it.
    const radius = this.toy.radius
    const nPref = this.mode === 'toward' ? new THREE.Vector3(0.2, -1, 0) : new THREE.Vector3(0.85, 0, -0.5)
    const palm = nPref.addScaledVector(axis, -nPref.dot(axis)).normalize()
    const fingers = new THREE.Vector3().crossVectors(palm, axis).normalize()
    if (fingers.x < 0)
      fingers.negate()
    palm.applyAxisAngle(axis, c('R0') * 0.6)
    fingers.applyAxisAngle(axis, c('R0') * 0.6)
    const wristOff = new THREE.Vector3()
      .addScaledVector(palm, -(radius + h * 0.007))
      .addScaledVector(fingers, -this.handLen * 0.55)

    // A short arm can't reach the far end: bring the whole line nearer her
    // shoulder by what's missing, so the stroke keeps its length.
    const shoulder = this.node('rightUpperArm')?.getWorldPosition(new THREE.Vector3())
    if (shoulder) {
      const reach = (this.upperLen + this.lowerLen) * 0.94
      let worst = 0
      const dir = new THREE.Vector3()
      for (const p of [0, 1]) {
        const w = base.clone().addScaledVector(axis, len * (0.25 + p * 0.75)).add(wristOff)
        const d = w.distanceTo(shoulder)
        if (d - reach > worst) {
          worst = d - reach
          dir.copy(w).sub(shoulder).normalize()
        }
      }
      if (worst > 0)
        base.addScaledVector(dir, -worst)
    }

    const target = base.clone().addScaledVector(axis, len * (0.25 + pos * 0.75))
    if (!this.gripReady) {
      this.grip.copy(target)
      this.gripReady = true
    }
    else {
      this.grip.lerp(target, 1 - Math.exp(-dt / 0.02))
    }
    const toy = this.toy.group
    toy.visible = this.mode !== 'off'
    // Held nearer its closed end: the opening (local -Y) reaches down the stroke.
    toy.position.copy(this.grip).addScaledVector(axis, -this.toy.length * 0.1)
    toy.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis)
    toy.rotateY(c('R0') * 1.2)

    this.solveArm(this.grip.clone().add(wristOff), fingers, palm)
    if (this.mode === 'off') {
      grip(this.vrm, 'right', 0.75)
    }
    else {
      // The thumb round the toy: fitted once for each way of holding it
      // (the hand sits the same way on the toy every frame).
      if (!this.thumbs.has(this.mode)) {
        grip(this.vrm, 'right', 1)
        const hand = this.node('rightHand')
        let fit: ThumbPose | null = null
        if (hand) {
          hand.updateWorldMatrix(true, false)
          const point = hand.worldToLocal(toy.getWorldPosition(new THREE.Vector3()))
          const dir = axis.clone().applyQuaternion(hand.getWorldQuaternion(new THREE.Quaternion()).invert())
          fit = fitThumb(this.vrm, 'right', point, dir, this.toy.radius, this.h)
        }
        this.thumbs.set(this.mode, fit)
      }
      grip(this.vrm, 'right', 1, this.thumbs.get(this.mode))
    }
  }

  /** Right arm onto `wrist`, hand pointing `fingers` with the palm facing `palm` (all world). */
  private solveArm(wrist: THREE.Vector3, fingers: THREE.Vector3, palm: THREE.Vector3) {
    const upper = this.node('rightUpperArm')
    const lower = this.node('rightLowerArm')
    if (!upper || !lower || !this.node('rightHand'))
      return
    const s = upper.getWorldPosition(new THREE.Vector3())
    const a = this.upperLen
    const b = this.lowerLen
    const toT = wrist.clone().sub(s)
    const dist = THREE.MathUtils.clamp(toT.length(), Math.abs(a - b) + 1e-4, (a + b) * 0.999)
    const dir = toT.normalize()
    // The elbow points out, down and back.
    const pole = new THREE.Vector3(-0.5, -1, -0.45)
    pole.addScaledVector(dir, -pole.dot(dir)).normalize()
    const cosA = (a * a + dist * dist - b * b) / (2 * a * dist)
    const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA))
    const elbow = s.clone().addScaledVector(dir, a * cosA).addScaledVector(pole, a * sinA)
    const target = s.clone().addScaledVector(dir, dist)

    const up1 = elbow.clone().sub(s).normalize()
    const fore = target.clone().sub(elbow).normalize()
    const bend = fore.clone().addScaledVector(up1, -fore.dot(up1))
    if (bend.lengthSq() < 1e-8)
      bend.set(0, 0, 1)
    bend.normalize()
    // Upper arm: along the upper arm, bending towards the forearm (at rest
    // the elbow bends forwards).
    frameRotation(this.restDirUpper, _v1.set(0, 0, 1), up1, bend, _q1)
    this.setWorld('rightUpperArm', _q1.multiply(this.rest.get('rightUpperArm')!.q))
    // Forearm: along it, turned with the palm (at rest the palm faces down).
    frameRotation(this.restDirLower, _v1.set(0, -1, 0), fore, palm, _q1)
    this.setWorld('rightLowerArm', _q1.multiply(this.rest.get('rightLowerArm')!.q))
    frameRotation(this.restDirHand, _v1.set(0, -1, 0), fingers, palm, _q1)
    this.setWorld('rightHand', _q1.multiply(this.rest.get('rightHand')!.q))
  }
}
