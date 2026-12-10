import type { VRM, VRMHumanBoneName } from '@pixiv/three-vrm'
import type { ClipSpec } from './api'
import * as THREE from 'three'
import { BVHLoader } from 'three/addons/loaders/BVHLoader.js'

/**
 * A BVH clip on a VRM model. These clips (SillyTavern's VRM extension's
 * format) name their joints after VRM humanoid bones and stand in a T-pose
 * facing +Z, so each joint's rotation goes straight onto the model's
 * normalized bone of the same name. The hips' position is scaled from the
 * clip's hips height to the model's.
 */
export function retarget(vrm: VRM, spec: ClipSpec): { clip: THREE.AnimationClip, offset: number } {
  const res = new BVHLoader().parse(spec.text)
  const flip = vrm.meta?.metaVersion === '0'
  const hips = vrm.humanoid.getNormalizedBoneNode('hips')
  // The model's hips height at rest (normalized bones start in the rest pose).
  const modelHipsY = hips ? hips.position.y : 1
  const scale = spec.rest[1] > 0 ? modelHipsY / spec.rest[1] : 1
  const src = res.clip
  const fps = src.tracks[0] ? (src.tracks[0].times.length - 1) / Math.max(1e-6, src.duration) : 30
  // Drop the rest frame some clips start with.
  const skip = spec.bind ? 1 : 0
  const offset = skip / (fps || 30)
  const tracks: THREE.KeyframeTrack[] = []
  for (const tr of src.tracks) {
    const [bone, prop] = tr.name.split('.')
    const node = vrm.humanoid.getNormalizedBoneNode(bone as VRMHumanBoneName)
    if (!node)
      continue
    const times = Float32Array.from(tr.times.slice(skip), x => x - offset)
    if (prop === 'quaternion') {
      const v = Float32Array.from(tr.values.slice(skip * 4))
      if (flip) {
        for (let i = 0; i < v.length; i += 4) {
          v[i] = -v[i]
          v[i + 2] = -v[i + 2]
        }
      }
      tracks.push(new THREE.QuaternionKeyframeTrack(`${node.name}.quaternion`, times, v))
    }
    else if (prop === 'position' && bone === 'hips') {
      const v = Float32Array.from(tr.values.slice(skip * 3), x => x * scale)
      if (flip) {
        for (let i = 0; i < v.length; i += 3) {
          v[i] = -v[i]
          v[i + 2] = -v[i + 2]
        }
      }
      tracks.push(new THREE.VectorKeyframeTrack(`${node.name}.position`, times, v))
    }
  }
  return { clip: new THREE.AnimationClip('clip', -1, tracks), offset }
}
