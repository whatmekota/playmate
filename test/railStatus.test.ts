import assert from 'node:assert/strict'
import { test } from 'node:test'
import { railStatus } from '../src/railStatus.ts'

const base = { running: true, brainState: 'idle', brainError: '', safeHold: false, motionLost: false, speaking: false, name: 'Mia' }

test('no dot without a session; a running one says who with', () => {
  assert.equal(railStatus({ ...base, running: false, brainState: 'error', motionLost: true }), null)
  assert.deepEqual(railStatus(base), { text: 'Running', tone: 'ok', detail: 'With Mia' })
  assert.deepEqual(railStatus({ ...base, name: '' }), { text: 'Running', tone: 'ok' })
})

test('trouble comes before what she is busy with', () => {
  assert.deepEqual(railStatus({ ...base, speaking: true }), { text: 'Speaking', tone: 'busy' })
  assert.deepEqual(railStatus({ ...base, brainState: 'thinking', speaking: true }), { text: 'Thinking', tone: 'busy' })
  assert.equal(railStatus({ ...base, speaking: true, motionLost: true })?.tone, 'warn')
  assert.equal(railStatus({ ...base, motionLost: true, safeHold: true })?.text, 'Stopped by the safe word')
  assert.deepEqual(railStatus({ ...base, brainState: 'error', brainError: '401', safeHold: true }), { text: 'Brain error', tone: 'error', detail: '401' })
})
