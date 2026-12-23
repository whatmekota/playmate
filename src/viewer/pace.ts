import type { ViewerInput } from './api'

/**
 * How often the 3D view draws. While she moves with the stroke, talks, plays
 * a clip of her own or the camera is being turned, every frame; standing
 * still with her mouth shut (breathing, blinking), 30 a second is plenty, and
 * the video beside her gets the rest. It is asked afresh every frame, so the
 * frame in which the stroke moves or her voice starts is drawn at once.
 */

/** A frame at the resting rate, ms. */
export const REST_FRAME_MS = 1000 / 30
/** Every mouth shape below this: shut. */
const MOUTH_SHUT = 0.01
/** After the camera last moved, every frame for this long (it glides to a stop). */
const CAMERA_MS = 400

/** Nothing on screen needs every frame. `selfPlaying`: a clip that runs by itself, not tied to the stroke. */
export function resting(inp: ViewerInput, selfPlaying: boolean, sinceCameraMs: number): boolean {
  if (inp.moving || selfPlaying || sinceCameraMs < CAMERA_MS)
    return false
  const m = inp.mouth
  return Math.max(m.aa, m.ih, m.ou, m.ee, m.oh) < MOUTH_SHUT
}

/**
 * Whether this frame is left out: resting, and the last one drawn less than
 * a resting frame ago (with a few ms of slack, so a 60 Hz screen draws every
 * second frame and not every third).
 */
export function skipFrame(rest: boolean, sinceDrawMs: number): boolean {
  return rest && sinceDrawMs < REST_FRAME_MS - 4
}
