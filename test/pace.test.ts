import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resting, skipFrame } from '../src/viewer/pace.ts'

const shut = { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 }
const still = { axes: {}, moving: false, spm: 0, mouth: shut }

test('she rests only standing still with her mouth shut and the camera left alone', () => {
  assert.equal(resting(still, false, 5000), true)
  assert.equal(resting({ ...still, moving: true }, false, 5000), false)
  assert.equal(resting({ ...still, mouth: { ...shut, oh: 0.2 } }, false, 5000), false)
  // A clip that plays by itself keeps every frame; so does a camera just turned.
  assert.equal(resting(still, true, 5000), false)
  assert.equal(resting(still, false, 100), false)
})

test('resting draws every second frame of a 60 Hz screen, and the frame she wakes in is never left out', () => {
  const frame = 1000 / 60
  assert.equal(skipFrame(true, frame), true)
  assert.equal(skipFrame(true, frame * 2), false)
  // The stroke moved or her voice started this frame: drawn, however recent the last one.
  assert.equal(skipFrame(false, 0), false)
  assert.equal(skipFrame(false, frame), false)
  // On a 144 Hz screen it still comes to about 30 a second.
  let drawn = 0
  let since = 0
  for (let i = 0; i < 144; i++) {
    since += 1000 / 144
    if (!skipFrame(true, since)) {
      drawn++
      since = 0
    }
  }
  assert.ok(drawn >= 27 && drawn <= 31, String(drawn))
})
