import assert from 'node:assert/strict'
import { test } from 'node:test'
import { logPlan, pinsToEnd } from '../src/logPlan.ts'

const entry = (id: number, parts: number) => ({ id, parts: { length: parts } })

test('a reply that is still arriving only touches its own line', () => {
  const shown = new Map([[1, 1], [2, 3], [3, 2]])
  assert.deepEqual(logPlan(shown, [entry(1, 1), entry(2, 3), entry(3, 5)]), { drop: [], add: [], grow: [3], redo: [] })
  // Nothing new: nothing to do.
  assert.deepEqual(logPlan(shown, [entry(1, 1), entry(2, 3), entry(3, 2)]), { drop: [], add: [], grow: [], redo: [] })
})

test('new entries get a line, the ones that left lose theirs, a rewritten one is drawn again', () => {
  const shown = new Map([[1, 1], [2, 3], [3, 2]])
  // The oldest fell off the end of the log, the last was rewritten shorter, and two came.
  assert.deepEqual(logPlan(shown, [entry(2, 3), entry(3, 1), entry(4, 1), entry(5, 0)]), { drop: [1], add: [4, 5], grow: [], redo: [3] })
  // A cleared log, or the one loaded from last time under new ids.
  assert.deepEqual(logPlan(shown, []), { drop: [1, 2, 3], add: [], grow: [], redo: [] })
  assert.deepEqual(logPlan(shown, [entry(7, 2)]), { drop: [1, 2, 3], add: [7], grow: [], redo: [] })
})

test('the log stays at its end only for a reader who was there, or who just spoke', () => {
  assert.equal(pinsToEnd(true, false), true)
  assert.equal(pinsToEnd(false, false), false)
  assert.equal(pinsToEnd(false, true), true)
})
