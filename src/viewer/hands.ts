import type { VRM, VRMHumanBoneName } from '@pixiv/three-vrm'
import type { HipsTrack, StrokeMap } from '../stage/stroke'
import * as THREE from 'three'
import { findStroke } from '../stage/stroke'

export type Side = 'left' | 'right'

export interface HandStroke {
  side: Side
  /** The stroke, in the clip's own time (as the hips' maps are). */
  map: StrokeMap
  /** From one end of the stroke to the other, metres. */
  amp: number
}

const _h = new THREE.Vector3()
const _p = new THREE.Vector3()
const _q = new THREE.Quaternion()
const TURNED = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI)

/**
 * Where each hand is over the clip, in her body's own frame (+Z her front,
 * +Y up from her hips), so riding or turning round doesn't count as a hand
 * moving: one x, y, z per frame at `fps`, metres. Frame 0 stands for the
 * clip's rest frame when it has one (`offset` > 0), as the hips' tracks do.
 */
export function sampleHands(vrm: VRM, mixer: THREE.AnimationMixer, action: THREE.AnimationAction, offset: number, fps = 30): Record<Side, Float32Array> & { frames: number } | null {
  const hips = vrm.humanoid.getNormalizedBoneNode('hips')
  const hands = { left: vrm.humanoid.getNormalizedBoneNode('leftHand'), right: vrm.humanoid.getNormalizedBoneNode('rightHand') }
  if (!hips || !hands.left || !hands.right)
    return null
  const turned = vrm.meta?.metaVersion === '0'
  const duration = action.getClip().duration + offset
  const frames = Math.min(Math.floor(duration * fps) + 1, fps * 60)
  const out = { left: new Float32Array(frames * 3), right: new Float32Array(frames * 3), frames }
  const keep = { time: action.time, paused: action.paused }
  action.paused = true
  for (let j = 0; j < frames; j++) {
    action.time = Math.max(0, j / fps - offset)
    mixer.update(0)
    for (const side of ['left', 'right'] as Side[]) {
      const hand = hands[side]!
      hand.updateWorldMatrix(true, false)
      hips.getWorldPosition(_h)
      hips.getWorldQuaternion(_q)
      if (turned)
        _q.multiply(TURNED)
      hand.getWorldPosition(_p).sub(_h).applyQuaternion(_q.invert())
      out[side].set([_p.x, _p.y, _p.z], j * 3)
    }
  }
  action.time = keep.time
  action.paused = keep.paused
  mixer.update(0)
  return out
}

/**
 * The hand that strokes in a clip (a hand going steadily back and forth,
 * a few centimetres or more), or null. `unitsPerMetre` brings positions to
 * the clip's own units, the scale the stroke finder's limits are set in.
 * "In" is the end nearer `crotch` (in her body's frame, as the samples are)
 * when given: the toy is on someone there.
 */
export function findHandStrokes(samples: Record<Side, Float32Array> & { frames: number }, unitsPerMetre: number, height: number, fps = 30, crotch?: [number, number, number]): Record<Side, HandStroke | null> {
  const found: Record<Side, HandStroke | null> = { left: null, right: null }
  for (const side of ['left', 'right'] as Side[]) {
    const m = samples[side]
    const pos = new Float32Array(m.length)
    for (let i = 0; i < m.length; i++)
      pos[i] = m[i] * unitsPerMetre
    const track: HipsTrack = { fps, pos, frames: samples.frames, bind: false }
    // "In" is down for a stroke that is mostly up and down, else forwards,
    // away from her (the shaft points at her): the stroke finder's rule
    // for his part.
    const map = findStroke(track, 'm', null)
    if (!map)
      continue
    const a = Math.round(map.times[0] * fps)
    const b = Math.round(map.times[map.times.length - 1] * fps)
    const amp = Math.hypot(m[a * 3] - m[b * 3], m[a * 3 + 1] - m[b * 3 + 1], m[a * 3 + 2] - m[b * 3 + 2])
    if (amp < height * 0.025)
      continue
    if (crotch) {
      const n = map.u.length
      const [inF, outF] = map.u[0] < map.u[n - 1] ? [a, b] : [b, a]
      const near = (f: number) => Math.hypot(m[f * 3] - crotch[0], m[f * 3 + 1] - crotch[1], m[f * 3 + 2] - crotch[2])
      if (near(outF) < near(inF)) {
        for (let k = 0; k < n; k++)
          map.u[k] = 1 - map.u[k]
      }
    }
    found[side] = { side, map, amp }
  }
  return found
}

/** The hand that strokes more, if either does. */
export function strokingHand(found: Record<Side, HandStroke | null>): HandStroke | null {
  const { left, right } = found
  if (left && right)
    return left.amp > right.amp ? left : right
  return left ?? right
}

/** A hand's world position at the "in" end of its stroke minus at the "out" end (the way the toy goes in). */
export function inDirection(vrm: VRM, mixer: THREE.AnimationMixer, action: THREE.AnimationAction, map: StrokeMap, offset: number, side: Side): THREE.Vector3 | null {
  const hand = vrm.humanoid.getNormalizedBoneNode(`${side}Hand` as VRMHumanBoneName)
  if (!hand)
    return null
  const n = map.times.length
  const inFirst = map.u[0] < map.u[n - 1]
  const at = (t: number) => {
    action.time = Math.max(0, t - offset)
    mixer.update(0)
    hand.updateWorldMatrix(true, false)
    return hand.getWorldPosition(new THREE.Vector3())
  }
  const keep = action.time
  const first = at(map.times[0])
  const last = at(map.times[n - 1])
  action.time = keep
  mixer.update(0)
  return inFirst ? first.sub(last) : last.sub(first)
}
