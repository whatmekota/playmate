/**
 * What playmate's page and the viewer module (viewer.mjs, three.js inside)
 * say to each other. Types only, so importing this from the page doesn't pull
 * three.js into index.js.
 */
import type { Mouth } from '../stage/lipsync'
import type { StrokeMap } from '../stage/stroke'

/** Read by the viewer every frame. */
export interface ViewerInput {
  /** Every axis at this moment, 0–1 by TCode channel: L0 the stroke (0 = bottom), R0 twist, R1 roll, R2 pitch, L1 surge, L2 sway. */
  axes: Record<string, number>
  /** The stroke moved in the last moment or so. */
  moving: boolean
  /** Strokes a minute, 0 when still. */
  spm: number
  /** Her mouth, from her voice. */
  mouth: Mouth
}

export interface ModelInfo {
  /** The model's own meta block (VRM 0.x or 1.0), for its usage terms. */
  meta: Record<string, unknown> | null
  /** Its height, metres. */
  height: number
}

export interface ClipSpec {
  /** The BVH text. */
  text: string
  /** Where its stroke is, or null for a clip that just plays. */
  map: StrokeMap | null
  /** Frame 0 is a rest pose in front of the motion: drop it. */
  bind: boolean
  /** Where the hips stand in the clip's rest pose (its root OFFSET). */
  rest: [number, number, number]
}

/** The toy in her hand in the standing pose. */
export type ToyMode = 'upright' | 'toward' | 'off'

/** The toy in a clip: in the hand that strokes (when the stroke is in her hand), in a given hand, or none. */
export type ClipToy = 'auto' | 'left' | 'right' | 'off'

/** What the viewer made of a clip on this model. */
export interface ClipInfo {
  /** What follows the stroke: her hips, one hand, or nothing (it plays by itself). */
  stroke: 'hips' | 'hand' | null
  /** The hand holding the toy, if one does. */
  hand: 'left' | 'right' | null
  /** One stroke, seconds. */
  period: number | null
}

export interface Viewer {
  /** Load a .vrm (replacing the one shown). Rejects with why it couldn't. */
  loadModel: (data: ArrayBuffer) => Promise<ModelInfo>
  /**
   * A clip to play, tied to the stroke when it has a map (or when one of her
   * hands strokes in it); null for the standing pose. Null back with no model.
   */
  setClip: (clip: ClipSpec | null, toy?: ClipToy) => ClipInfo | null
  /** The toy in clips (the page keeps one per clip). Returns what the clip is now. */
  setClipToy: (mode: ClipToy) => ClipInfo | null
  /** Play the clip's stroke the other way round. */
  setFlip: (flip: boolean) => void
  setToy: (mode: ToyMode) => void
  /** Her head and eyes follow the camera. */
  setLook: (on: boolean) => void
  resetCamera: () => void
  dispose: () => void
}

export interface ViewerOptions {
  /** The most device pixels drawn per CSS pixel (1.5 unless given): 1 for a small view that shouldn't cost much. */
  maxPixelRatio?: number
}

export type CreateViewer = (host: HTMLElement, input: () => ViewerInput, options?: ViewerOptions) => Viewer
