import type { Sample } from '../src/scope.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { advance, atRest, IDLE_MS } from '../src/scope.ts'

test('positions as sent stay where they were sent; the line runs flat only once nothing comes', () => {
  const samples: Sample[] = [{ t: 1000, p: 0.2 }, { t: 1016, p: 0.4 }]
  advance(samples, 1030, () => 0.9)
  assert.deepEqual(samples, [{ t: 1000, p: 0.2 }, { t: 1016, p: 0.4 }])
  advance(samples, 1016 + IDLE_MS, () => 0.9)
  assert.deepEqual(samples.at(-1), { t: 1016 + IDLE_MS, p: 0.4 })
})

test('with nothing sent yet it starts where the stroke is, then holds the last one, and drops what left the window', () => {
  const samples: Sample[] = []
  advance(samples, 500, () => 0.5)
  assert.deepEqual(samples, [{ t: 500, p: 0.5 }])
  advance(samples, 500 + 7000, () => 0.6)
  assert.deepEqual(samples, [{ t: 7500, p: 0.5 }])
})

test('the picture rests only once the stroke and her voice have both been still for a whole window', () => {
  // Nothing ever moved or sounded.
  assert.equal(atRest(10_000, -Infinity, -Infinity, false), true)
  // The stroke moved a second ago; her voice sounded a second ago.
  assert.equal(atRest(10_000, 9000, -Infinity, false), false)
  assert.equal(atRest(10_000, -Infinity, 9000, false), false)
  // Both long enough ago that the line is flat and the voice strip has run out.
  assert.equal(atRest(10_000, 3000, 3500, false), true)
  // A long pause in the middle of what she's saying doesn't put it to sleep.
  assert.equal(atRest(10_000, 3000, 3500, true), false)
})
