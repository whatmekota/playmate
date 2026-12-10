import type { VRM } from '@pixiv/three-vrm'
import * as THREE from 'three'

const _p = new THREE.Vector3()
const _c = new THREE.Vector3()
const _f = new THREE.Vector3()
const _to = new THREE.Vector3()
const _axis = new THREE.Vector3()
const _q = new THREE.Quaternion()
const _pq = new THREE.Quaternion()
const _r = new THREE.Quaternion()
const _yaw = new THREE.Quaternion()
const _pitch = new THREE.Quaternion()
const _one = new THREE.Quaternion()
const UP = new THREE.Vector3(0, 1, 0)

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

/**
 * Her head and eyes towards the camera, on top of whatever pose she is in
 * (the standing pose or a clip): the neck and the head share the turn, within
 * what a neck can do. With the camera behind her she looks ahead, and when
 * it is switched off her own head (the clip's) and eyes come back, eased.
 */
export class LookAt {
  on = true
  /** 0 = her own head, 1 = towards the camera. */
  private w = 1

  update(vrm: VRM, camera: THREE.Camera, dt: number) {
    this.w += ((this.on ? 1 : 0) - this.w) * (1 - Math.exp(-dt / 0.3))
    const eyes = vrm.lookAt
    if (eyes) {
      if (this.on) {
        eyes.target = camera
      }
      else {
        eyes.target = null
        const k = Math.exp(-dt / 0.15)
        eyes.yaw *= k
        eyes.pitch *= k
      }
    }
    if (this.w < 0.005)
      return
    const head = vrm.humanoid.getNormalizedBoneNode('head')
    const neck = vrm.humanoid.getNormalizedBoneNode('neck')
    if (!head)
      return
    head.updateWorldMatrix(true, false)
    head.getWorldPosition(_p)
    _to.copy(camera.getWorldPosition(_c)).sub(_p).normalize()
    // Which way her face points now: a normalized head looks along +Z (a
    // VRM 0.x model's frame is turned round).
    _f.set(0, 0, vrm.meta?.metaVersion === '0' ? -1 : 1).applyQuaternion(head.getWorldQuaternion(_q))
    const yawNow = Math.atan2(_f.x, _f.z)
    const off = wrap(Math.atan2(_to.x, _to.z) - yawNow)
    // Behind her: fade to looking ahead rather than snapping round.
    const behind = THREE.MathUtils.clamp((2.3 - Math.abs(off)) / 0.6, 0, 1)
    const k = this.w * behind
    if (k < 0.005)
      return
    const dy = THREE.MathUtils.clamp(off, -0.95, 0.95) * k
    const pitchNow = Math.asin(THREE.MathUtils.clamp(_f.y, -1, 1))
    const pitchTo = Math.asin(THREE.MathUtils.clamp(_to.y, -1, 1))
    const dp = THREE.MathUtils.clamp(pitchTo - pitchNow, -0.5, 0.55) * k
    // Turn about the vertical, then nod about the turned face's sideways axis.
    _yaw.setFromAxisAngle(UP, dy)
    _axis.set(_f.x, 0, _f.z)
    if (_axis.lengthSq() < 1e-6)
      _axis.set(0, 0, 1)
    _axis.normalize().applyQuaternion(_yaw).cross(UP).normalize()
    _pitch.setFromAxisAngle(_axis, dp)
    const turn = _pitch.multiply(_yaw)
    if (neck) {
      turnBy(neck, _r.copy(_one).slerp(turn, 0.4))
      turnBy(head, _r.copy(_one).slerp(turn, 0.6))
    }
    else {
      turnBy(head, turn)
    }
  }
}

/** Rotate a bone by a world-space rotation (about its own pivot). */
function turnBy(b: THREE.Object3D, world: THREE.Quaternion) {
  if (!b.parent)
    return
  b.parent.getWorldQuaternion(_pq)
  // world = parent · local; after: r · parent · local = parent · (parent⁻¹ · r · parent) · local
  const local = _pq.clone().invert().multiply(world).multiply(_pq)
  b.quaternion.premultiply(local)
  b.updateMatrixWorld(true)
}
