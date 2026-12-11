import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import type { AxisKey } from '../src/axes.ts'
import { AXIS_KEYS, DEFAULT_AXIS_LIMITS, defaultAxisStates } from '../src/axes.ts'
import type { AxisOutput } from '../src/axisOutput.ts'
import { RecordingAxisOutput } from '../src/axisOutput.ts'
import { axesBits, systemPrompt } from '../src/prompt.ts'
import { Playmate } from '../src/session.ts'
import { extractTags } from '../src/tags.ts'

/** Just enough of playhound for the session's bookkeeping. */
function fakeCtx(player: { playing: boolean, hasScript: boolean, title: string | null, audible?: boolean | null }, settings: Record<string, unknown> = {}) {
  const sets: unknown[] = []
  const unlocked: string[] = []
  const progress: [string, number][] = []
  const stored = new Map<string, unknown>()
  const noop = () => () => {}
  const settingsHandlers = new Set<() => void>()
  const ctx: any = {
    manifest: { id: 'playmate', name: 'playmate', version: '0' },
    settings: {
      get: () => undefined,
      all: () => settings,
      set: () => {},
      onChange: (fn: () => void) => {
        settingsHandlers.add(fn)
        return () => void settingsHandlers.delete(fn)
      },
    },
    storage: { get: async (k: string) => stored.get(k), set: async (k: string, v: unknown) => void stored.set(k, v), del: async (k: string) => void stored.delete(k) },
    ui: { settings: () => {}, panel: () => {}, openPanel: () => {}, openSettings: () => {}, style: () => {}, toast: () => {} },
    player: { state: () => ({ ...player, time: 0, duration: 100 }), onChange: noop, script: () => null, frame: () => null },
    library: { list: async () => [], analyse: async () => {}, onChange: noop },
    playback: { play: async () => true, pause: () => {}, resume: () => {}, onEnded: noop },
    motion: {
      take: () => ({ active: true, set: (t: unknown) => sets.push(t), hold: () => {}, release: () => {} }),
      readout: () => ({ spm: 0, depth: 0, pos: 0.5, maxSpm: 150, device: true }),
    },
    safety: { panicked: () => false, onPanic: noop },
    net: { fetch: async () => new Response('') },
    achievements: { define: () => {}, unlock: (id: string) => unlocked.push(id) > 0, progress: (id: string, n: number) => progress.push([id, n]), unlocked: () => ({}) },
    asset: () => null,
    log: () => {},
  }
  return { ctx, sets, unlocked, progress, stored, settingsHandlers }
}

test('movement tags wait while her video plays, and are reported as held for it', () => {
  const { ctx, sets } = fakeCtx({ playing: true, hasScript: true, title: 'clip.mp4' })
  const pm = new Playmate(ctx, { tickMs: 1e9 })
  pm.control = ctx.motion.take()
  pm.videoId = 'clip.mp4'
  const before = { ...pm.motion }
  assert.equal(pm.apply([{ kind: 'speed', value: 90 }]), 'video')
  assert.deepEqual(pm.motion, before)
  assert.equal(sets.length, 0)
  // More time still counts mid-video.
  assert.equal(pm.apply([{ kind: 'more', minutes: 5 }]), 'video')
  pm.dispose()
})

test('without a video they go through', () => {
  const { ctx, sets } = fakeCtx({ playing: false, hasScript: false, title: null })
  const pm = new Playmate(ctx, { tickMs: 1e9 })
  pm.control = ctx.motion.take()
  assert.equal(pm.apply([{ kind: 'speed', value: 90 }]), null)
  assert.equal(pm.motion.spm, 90)
  assert.equal(sets.length, 1)
  pm.dispose()
})

test('a scripted video he put on himself counts too, and pausing it gives the device back', () => {
  const player = { playing: true, hasScript: true, title: 'his.mp4' }
  const { ctx, sets } = fakeCtx(player)
  const pm = new Playmate(ctx, { tickMs: 1e9 })
  pm.control = ctx.motion.take()
  assert.equal(pm.apply([{ kind: 'speed', value: 90 }]), 'video')
  assert.equal(sets.length, 0)
  assert.equal(pm.currentVideoTitle(), 'his')
  player.playing = false
  assert.equal(pm.apply([{ kind: 'speed', value: 90 }]), null)
  assert.equal(sets.length, 1)
  pm.dispose()
})

test('over a video with its own sound she waits twice as long before talking over it', () => {
  // Quiet after 20 s by default: 30 s over a video, 60 s while its sound is heard.
  for (const [audible, quietS, talks] of [[false, 35, true], [null, 35, true], [true, 35, false], [true, 65, true]] as const) {
    const { ctx } = fakeCtx({ playing: true, hasScript: true, title: 'clip.mp4', audible }, { lead: true })
    const pm = new Playmate(ctx, { tickMs: 1e9 })
    const any = pm as any
    pm.running = true
    pm.startedAt = Date.now()
    pm.lastActivity = Date.now() - quietS * 1000
    any.tick()
    assert.equal(any.lastVideoNudge > 0, talks, `audible ${audible}, ${quietS} s quiet`)
    pm.dispose()
  }
})

test('her edges count toward On the edge, one at a time, kept in storage', async () => {
  const { ctx, progress } = fakeCtx({ playing: false, hasScript: false, title: null })
  const pm = new Playmate(ctx, { tickMs: 1e9 })
  pm.control = ctx.motion.take()
  pm.apply([{ kind: 'edge' }])
  pm.apply([{ kind: 'edge' }])
  await pm.awards.count('edges')
  assert.deepEqual(progress, [['edges', 1], ['edges', 2], ['edges', 3]])
  assert.equal(await ctx.storage.get('count:edges'), 3)
  pm.dispose()
})

test('starting a session earns First date', () => {
  const { ctx, unlocked } = fakeCtx({ playing: false, hasScript: false, title: null })
  const pm = new Playmate(ctx, { tickMs: 1e9 })
  pm.start()
  assert.ok(unlocked.includes('first-session'))
  pm.dispose()
})

test('a character\'s own language wins over the Settings one, and blank falls back to it', () => {
  const { ctx } = fakeCtx({ playing: false, hasScript: false, title: null }, { character: 'ani-en', language: 'fr' })
  const pm = new Playmate(ctx, { tickMs: 1e9 })
  pm.updateChar('ani-en', { language: 'de' })
  assert.equal(pm.language(), 'de')
  assert.match(pm.system(), /Always reply in German/)
  pm.updateChar('ani-en', { language: '' })
  assert.equal(pm.language(), 'fr')
  pm.dispose()
})

const idle = { playing: false, hasScript: false, title: null }

/** A session with a recording axis output; the master switch is on unless the settings say otherwise. */
function axisSession(settings: Record<string, unknown> = { extraAxes: true }, out = new RecordingAxisOutput()) {
  const f = fakeCtx(idle, settings)
  const pm = new Playmate(f.ctx, { tickMs: 1e9, axisOut: out })
  return { ...f, pm, out }
}

test('the axis limits round-trip through storage', async () => {
  const { ctx, pm } = axisSession()
  pm.setAxisLimits('twist', { on: true, maxSpm: 45, minDepth: 5, maxDepth: 60 })
  pm.dispose()
  const again = new Playmate(ctx, { tickMs: 1e9, axisOut: new RecordingAxisOutput() })
  await again.loadAxes()
  assert.deepEqual(again.axisConfig.twist, { on: true, maxSpm: 45, minDepth: 5, maxDepth: 60 })
  assert.deepEqual(again.axisConfig.roll, DEFAULT_AXIS_LIMITS)
  again.dispose()
})

test('startup loading brings the axis limits along', async () => {
  const { pm, stored } = axisSession()
  stored.set('axes', { sway: { on: true, maxSpm: 20, minDepth: 0, maxDepth: 40 } })
  await pm.loadPrompts()
  assert.equal(pm.axisConfig.sway.on, true)
  pm.dispose()
})

test('garbage in storage falls back to the default axis limits', async () => {
  for (const junk of ['nope', 42, null, [], { twist: 'x', roll: { on: 'yes', maxSpm: 'fast', minDepth: -5, maxDepth: 9000 } }]) {
    const { pm, stored } = axisSession()
    stored.set('axes', junk)
    await pm.loadAxes()
    for (const k of AXIS_KEYS) {
      assert.equal(pm.axisConfig[k].on, false, `${JSON.stringify(junk)} ${k}`)
      assert.ok(pm.axisConfig[k].maxSpm >= 0 && pm.axisConfig[k].maxSpm <= 200)
      assert.ok(pm.axisConfig[k].minDepth >= 0 && pm.axisConfig[k].minDepth <= pm.axisConfig[k].maxDepth && pm.axisConfig[k].maxDepth <= 100)
    }
    pm.dispose()
  }
})

test('a storage that throws leaves the axis defaults and does not throw', async () => {
  const { ctx, pm } = axisSession()
  ctx.storage.get = async () => {
    throw new Error('disk')
  }
  await pm.loadAxes()
  assert.deepEqual(pm.axisConfig.twist, DEFAULT_AXIS_LIMITS)
  pm.dispose()
})

test('axesActive needs the master switch, an available output and one axis on', () => {
  for (const [settings, available, axisOn, expected] of [
    [{ extraAxes: true }, true, true, true],
    [{ extraAxes: false }, true, true, false],
    [{}, true, true, false],
    [{ extraAxes: true }, false, true, false],
    [{ extraAxes: true }, true, false, false],
  ] as const) {
    const { pm } = axisSession(settings, new RecordingAxisOutput({ available }))
    if (axisOn)
      pm.setAxisLimits('roll', { on: true })
    assert.equal(pm.axesActive(), expected, JSON.stringify({ settings, available, axisOn }))
    pm.dispose()
  }
})

test('setAxisLimits clamps, keeps min below max, and persists', () => {
  const { pm, stored } = axisSession()
  pm.setAxisLimits('pitch', { maxSpm: 999, minDepth: -10, maxDepth: 150 })
  assert.deepEqual(pm.axisConfig.pitch, { on: false, maxSpm: 200, minDepth: 0, maxDepth: 100 })
  // NaN and strings change nothing.
  pm.setAxisLimits('pitch', { maxSpm: Number.NaN, minDepth: '5' as unknown as number })
  assert.deepEqual(pm.axisConfig.pitch, { on: false, maxSpm: 200, minDepth: 0, maxDepth: 100 })
  // A depth pushed past the other one takes it along.
  pm.setAxisLimits('pitch', { maxDepth: 30 })
  pm.setAxisLimits('pitch', { minDepth: 50 })
  assert.deepEqual([pm.axisConfig.pitch.minDepth, pm.axisConfig.pitch.maxDepth], [50, 50])
  pm.setAxisLimits('pitch', { maxDepth: 20 })
  assert.deepEqual([pm.axisConfig.pitch.minDepth, pm.axisConfig.pitch.maxDepth], [20, 20])
  // Both at once, the wrong way round: swapped.
  pm.setAxisLimits('pitch', { minDepth: 80, maxDepth: 40 })
  assert.deepEqual([pm.axisConfig.pitch.minDepth, pm.axisConfig.pitch.maxDepth], [40, 80])
  assert.deepEqual((stored.get('axes') as any).pitch, pm.axisConfig.pitch)
  assert.deepEqual(pm.axisConfig.twist, DEFAULT_AXIS_LIMITS)
  pm.dispose()
})

test('lowering a limit holds the axis state to it, and the output follows', () => {
  const { ctx, pm, out } = axisSession()
  pm.control = ctx.motion.take()
  pm.setAxisLimits('surge', { on: true, maxSpm: 60, minDepth: 0, maxDepth: 80 })
  pm.axes.surge = { spm: 50, ratio: null, depth: 70, pos: 50, shape: 'sine', phase: 0 }
  pm.setAxisLimits('surge', { maxSpm: 20, maxDepth: 40 })
  assert.equal(pm.axes.surge.spm, 20)
  assert.equal(pm.axes.surge.depth, 40)
  const last = out.calls.at(-1)!
  assert.equal(last.op, 'set')
  assert.deepEqual([last.axis, last.target!.spm, last.target!.depth], ['surge', 20, 40])
  pm.dispose()
})

test('switching an axis off stills it on the output and in its state', () => {
  const { pm, out } = axisSession()
  pm.setAxisLimits('twist', { on: true })
  pm.axes.twist = { spm: 15, ratio: null, depth: 30, pos: 50, shape: 'sine', phase: 0 }
  pm.setAxisLimits('twist', { on: false })
  assert.deepEqual(out.calls.at(-1), { op: 'still', axis: 'twist' })
  assert.equal(pm.axes.twist.spm, 0)
  pm.dispose()
})

test('axisInfo hands out copies of the limits', () => {
  const { pm } = axisSession()
  const info = pm.axisInfo()
  assert.equal(info.masterOn, true)
  assert.equal(info.available, true)
  assert.deepEqual(info.axes.map(a => [a.key, a.channel]), [['twist', 'R0'], ['roll', 'R1'], ['pitch', 'R2'], ['surge', 'L1'], ['sway', 'L2']])
  info.axes[0].limits.maxSpm = 200
  info.axes[0].limits.on = true
  assert.deepEqual(pm.axisConfig.twist, DEFAULT_AXIS_LIMITS)
  pm.dispose()
})

test('testAxis does nothing for an off axis, an unavailable output, or the master switch off', () => {
  const cases: [Record<string, unknown>, boolean, boolean][] = [
    [{ extraAxes: true }, true, false],
    [{ extraAxes: true }, false, true],
    [{ extraAxes: false }, true, true],
  ]
  for (const [settings, available, axisOn] of cases) {
    const { pm, out } = axisSession(settings, new RecordingAxisOutput({ available }))
    if (axisOn)
      pm.setAxisLimits('twist', { on: true })
    out.calls.length = 0
    pm.testAxis('twist')
    assert.deepEqual(out.calls, [], JSON.stringify({ settings, available, axisOn }))
    pm.dispose()
  }
})

test('testAxis does nothing while panicked or after the safe word', () => {
  const { ctx, pm, out } = axisSession()
  pm.setAxisLimits('twist', { on: true })
  out.calls.length = 0
  pm.safeHold = true
  pm.testAxis('twist')
  pm.safeHold = false
  ctx.safety.panicked = () => true
  pm.testAxis('twist')
  assert.deepEqual(out.calls, [])
  pm.dispose()
})

test('testAxis moves only that axis, inside its limits, then stills it', () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const { pm, out } = axisSession()
    pm.setAxisLimits('twist', { on: true, maxSpm: 4, minDepth: 10, maxDepth: 30 })
    pm.setAxisLimits('roll', { on: true })
    out.calls.length = 0
    pm.testAxis('twist')
    assert.deepEqual(out.calls, [{ op: 'set', axis: 'twist', target: { spm: 4, depth: 20, pos: 50, shape: 'sine', phase: 0 } }])
    mock.timers.tick(3999)
    assert.equal(out.running.has('twist'), true)
    mock.timers.tick(1)
    assert.equal(out.running.has('twist'), false)
    assert.deepEqual(out.calls.at(-1), { op: 'still', axis: 'twist' })
    assert.ok(out.calls.every(c => c.axis === 'twist'))
    pm.dispose()
  }
  finally {
    mock.timers.reset()
  }
})

test('every axis tested at its widest limits stays inside them', () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const { pm, out } = axisSession()
    for (const k of AXIS_KEYS) {
      pm.setAxisLimits(k, { on: true, maxSpm: 200, minDepth: 0, maxDepth: 100 })
      pm.testAxis(k)
    }
    const sets = out.calls.filter(c => c.op === 'set')
    assert.equal(sets.length, AXIS_KEYS.length)
    for (const c of sets) {
      const t = c.target!
      assert.ok(t.spm <= 10 && t.depth <= 100 && t.pos - t.depth / 2 >= 0 && t.pos + t.depth / 2 <= 100)
    }
    pm.dispose()
  }
  finally {
    mock.timers.reset()
  }
})

test('a second testAxis restarts the timer', () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const { pm, out } = axisSession()
    pm.setAxisLimits('sway', { on: true })
    pm.testAxis('sway')
    mock.timers.tick(3000)
    pm.testAxis('sway')
    mock.timers.tick(3000)
    assert.equal(out.running.has('sway'), true)
    mock.timers.tick(1000)
    assert.equal(out.running.has('sway'), false)
    assert.equal(out.calls.filter(c => c.op === 'still').length, 1)
    pm.dispose()
  }
  finally {
    mock.timers.reset()
  }
})

test('changing the limits of an axis ends its running test', () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const { pm, out } = axisSession()
    pm.setAxisLimits('twist', { on: true })
    pm.testAxis('twist')
    pm.setAxisLimits('twist', { maxDepth: 20 })
    assert.equal(out.running.has('twist'), false)
    pm.dispose()
  }
  finally {
    mock.timers.reset()
  }
})

test('dispose stops a running test, stops all axes and releases the output', () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const { pm, out } = axisSession()
    pm.setAxisLimits('twist', { on: true })
    pm.testAxis('twist')
    pm.dispose()
    assert.deepEqual(out.calls.slice(-3).map(c => c.op), ['still', 'stopAll', 'release'])
    assert.equal(out.running.size, 0)
    // The test's timer is gone: nothing more happens.
    const n = out.calls.length
    mock.timers.tick(10_000)
    assert.equal(out.calls.length, n)
  }
  finally {
    mock.timers.reset()
  }
})

test('without a playhound axis API the extra axes stay inert', () => {
  const { ctx } = fakeCtx(idle, { extraAxes: true })
  const pm = new Playmate(ctx, { tickMs: 1e9 })
  pm.setAxisLimits('twist', { on: true })
  assert.equal(pm.axisInfo().available, false)
  assert.equal(pm.axesActive(), false)
  pm.testAxis('twist')
  pm.dispose()
})

/** A session that holds the stroke, with these axes on (up to 30/min, swing 10-50%) and the output cleared. */
function drivenSession(on: AxisKey[] = ['twist', 'roll'], settings: Record<string, unknown> = { extraAxes: true }, player = { ...idle }) {
  const f = fakeCtx(player, settings)
  const out = new RecordingAxisOutput()
  const pm = new Playmate(f.ctx, { tickMs: 1e9, axisOut: out })
  pm.control = f.ctx.motion.take()
  for (const k of on)
    pm.setAxisLimits(k, { on: true })
  out.calls.length = 0
  return { ...f, pm, out, player }
}

const axis = (key: AxisKey, rest: Record<string, unknown> = {}) => ({ kind: 'axis', axis: key, ...rest }) as any
const sets = (out: RecordingAxisOutput) => out.calls.filter(c => c.op === 'set')

test('with the master switch off, axis tags change nothing', () => {
  const { pm, out } = drivenSession(['twist'], { extraAxes: false })
  pm.apply([axis('twist', { spm: 20 }), { kind: 'pattern', name: 'circle' }])
  assert.deepEqual(out.calls, [])
  assert.deepEqual(pm.axes, defaultAxisStates())
  pm.dispose()
})

test('an axis that is off is ignored, the ones that are on are not', () => {
  const { pm, out } = drivenSession(['twist'])
  pm.apply([axis('roll', { spm: 20 }), axis('twist', { spm: 10 })])
  assert.deepEqual(sets(out).map(c => c.axis), ['twist'])
  assert.deepEqual(pm.axes.roll, defaultAxisStates().roll)
  pm.dispose()
})

test('an over-limit axis speed is clamped on its way out', () => {
  const { pm, out } = drivenSession(['twist'])
  pm.setAxisLimits('twist', { maxSpm: 20 })
  out.calls.length = 0
  pm.apply([axis('twist', { spm: 500 })])
  assert.equal(sets(out).at(-1)!.target!.spm, 20)
  pm.dispose()
})

test('an over-limit axis depth is clamped on its way out, and so is a depth she never set', () => {
  const { pm, out } = drivenSession(['twist', 'roll'])
  pm.setAxisLimits('twist', { minDepth: 10, maxDepth: 40 })
  pm.setAxisLimits('roll', { minDepth: 5, maxDepth: 20 })
  out.calls.length = 0
  pm.apply([axis('twist', { spm: 10, depth: 90 })])
  assert.equal(sets(out).at(-1)!.target!.depth, 40)
  pm.apply([axis('twist', { depth: 1 })])
  assert.equal(sets(out).at(-1)!.target!.depth, 10)
  // The default swing (30%) is above this axis's limit.
  pm.apply([axis('roll', { spm: 10 })])
  const t = sets(out).at(-1)!.target!
  assert.equal(t.depth, 20)
  assert.ok(t.pos - t.depth / 2 >= 0 && t.pos + t.depth / 2 <= 100)
  pm.dispose()
})

test('a ratio axis runs at the ratio times the stroke speed and follows a change of it', () => {
  const { pm, out } = drivenSession(['roll'])
  pm.apply([{ kind: 'speed', value: 40 }, axis('roll', { ratio: 0.5 })])
  assert.equal(sets(out).at(-1)!.target!.spm, 20)
  pm.apply([{ kind: 'speed', value: 50 }])
  assert.deepEqual([sets(out).at(-1)!.axis, sets(out).at(-1)!.target!.spm], ['roll', 25])
  // The user's limit still wins over the ratio.
  pm.apply([{ kind: 'speed', value: 120 }])
  assert.equal(sets(out).at(-1)!.target!.spm, 30)
  pm.dispose()
})

test('a stroke speed of 0 stills the ratio axes, and a later speed brings them back', () => {
  const { pm, out } = drivenSession(['roll', 'twist'])
  pm.apply([{ kind: 'speed', value: 40 }, axis('roll', { ratio: 1 }), axis('twist', { spm: 12 })])
  pm.apply([{ kind: 'speed', value: 0 }])
  assert.deepEqual(out.calls.at(-1), { op: 'still', axis: 'roll' })
  // An absolute axis keeps its own speed.
  assert.equal(out.running.has('twist'), true)
  pm.apply([{ kind: 'speed', value: 30 }])
  assert.equal(sets(out).at(-1)!.target!.spm, 30)
  pm.dispose()
})

test('[stop] stops all axes and forgets what they were doing', () => {
  const { pm, out } = drivenSession()
  pm.apply([axis('twist', { spm: 10 }), axis('roll', { spm: 8 })])
  pm.apply([{ kind: 'stop' }])
  assert.equal(out.calls.at(-1)!.op, 'stopAll')
  assert.equal(out.running.size, 0)
  assert.deepEqual(pm.axes, defaultAxisStates())
  pm.dispose()
})

test('a stop wins over axis tags in the same call', () => {
  const { pm, out } = drivenSession()
  pm.apply([{ kind: 'stop' }, axis('twist', { spm: 10 })])
  assert.equal(out.running.size, 0)
  assert.deepEqual(pm.axes, defaultAxisStates())
  pm.dispose()
})

test('the safe word stops all axes, and axis tags are ignored until the user talks again', () => {
  const { pm, out } = drivenSession()
  pm.start()
  pm.apply([axis('twist', { spm: 10 })])
  assert.equal(out.running.has('twist'), true)
  pm.send('red')
  assert.equal(out.calls.at(-1)!.op, 'stopAll')
  assert.equal(out.running.size, 0)
  assert.deepEqual(pm.axes, defaultAxisStates())
  out.calls.length = 0
  pm.apply([axis('twist', { spm: 10 })])
  assert.deepEqual(out.calls, [])
  pm.dispose()
})

test('panic stops all axes, running session or not', () => {
  const { pm, out } = drivenSession()
  pm.apply([axis('twist', { spm: 10 })])
  pm.panic()
  assert.equal(out.calls.at(-1)!.op, 'stopAll')
  assert.equal(out.running.size, 0)
  assert.deepEqual(pm.axes, defaultAxisStates())
  pm.start()
  pm.apply([axis('roll', { spm: 10 })])
  out.calls.length = 0
  pm.panic()
  assert.equal(out.calls.some(c => c.op === 'stopAll'), true)
  assert.equal(out.running.size, 0)
  pm.dispose()
})

test('the end of the session stops all axes', () => {
  const { pm, out } = drivenSession()
  pm.start()
  pm.apply([axis('twist', { spm: 10 })])
  pm.stop('The session is over')
  assert.equal(out.calls.at(-1)!.op, 'stopAll')
  assert.equal(out.running.size, 0)
  assert.deepEqual(pm.axes, defaultAxisStates())
  pm.dispose()
})

test('a lost device or the master switch turned off stops the axes at the next tick', () => {
  const lost = drivenSession()
  lost.pm.start()
  lost.pm.apply([axis('twist', { spm: 10 })])
  ;(lost.pm.control as any).active = false
  ;(lost.pm as any).tick()
  assert.equal(lost.out.running.size, 0)
  assert.deepEqual(lost.pm.axes, defaultAxisStates())
  lost.pm.dispose()

  const settings: Record<string, unknown> = { extraAxes: true }
  const off = drivenSession(['twist'], settings)
  off.pm.apply([axis('twist', { spm: 10 })])
  settings.extraAxes = false
  ;(off.pm as any).tick()
  assert.equal(off.out.running.size, 0)
  off.pm.dispose()
})

test('without control of the stroke axis tags go nowhere', () => {
  const { pm, out } = drivenSession(['twist'])
  ;(pm.control as any).active = false
  assert.equal(pm.apply([axis('twist', { spm: 10 })]), 'lost')
  assert.deepEqual(out.calls, [])
  assert.deepEqual(pm.axes, defaultAxisStates())
  pm.dispose()
})

test('[edge] stops the axes, keeps what they did, and they resume when the hold ends', () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const { pm, out } = drivenSession(['twist', 'roll'])
    const holdMs = pm.settings().edgeSeconds * 1000
    pm.apply([{ kind: 'speed', value: 40 }, axis('twist', { spm: 10 }), axis('roll', { ratio: 0.5 })])
    out.calls.length = 0
    pm.apply([{ kind: 'edge' }])
    assert.deepEqual(out.calls, [{ op: 'stopAll' }])
    assert.equal(pm.axes.twist.spm, 10)
    // A tag that comes during the hold waits for its end.
    pm.apply([axis('twist', { spm: 12 })])
    assert.equal(out.running.size, 0)
    mock.timers.tick(holdMs - 1)
    assert.equal(out.running.size, 0)
    mock.timers.tick(1)
    assert.deepEqual([...out.running].sort(), ['roll', 'twist'])
    assert.deepEqual(sets(out).map(c => [c.axis, c.target!.spm]).sort(), [['roll', 20], ['twist', 12]])
    pm.dispose()
  }
  finally {
    mock.timers.reset()
  }
})

test('a movement tag that ends an edge hold early brings the axes back with the stroke', () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const { pm, out } = drivenSession(['twist', 'roll'])
    pm.apply([{ kind: 'speed', value: 40 }, axis('twist', { spm: 10 }), axis('roll', { ratio: 0.5 })])
    pm.apply([{ kind: 'edge' }])
    out.calls.length = 0
    pm.apply([{ kind: 'speed', value: 20 }])
    assert.deepEqual([...out.running].sort(), ['roll', 'twist'])
    assert.equal(sets(out).find(c => c.axis === 'roll')!.target!.spm, 10)
    pm.dispose()
  }
  finally {
    mock.timers.reset()
  }
})

test('while a scripted video plays axis tags are ignored, and one that starts stills the running axes', () => {
  const player = { ...idle }
  const f = fakeCtx(player, { extraAxes: true })
  let changed = () => {}
  f.ctx.player.onChange = (fn: () => void) => {
    changed = fn
    return () => {}
  }
  const out = new RecordingAxisOutput()
  const pm = new Playmate(f.ctx, { tickMs: 1e9, axisOut: out })
  pm.control = f.ctx.motion.take()
  pm.setAxisLimits('twist', { on: true })
  pm.apply([axis('twist', { spm: 10 })])
  assert.equal(out.running.has('twist'), true)
  Object.assign(player, { playing: true, hasScript: true, title: 'his.mp4' })
  changed()
  assert.equal(out.calls.at(-1)!.op, 'stopAll')
  assert.equal(out.running.size, 0)
  assert.deepEqual(pm.axes, defaultAxisStates())
  out.calls.length = 0
  assert.equal(pm.apply([axis('twist', { spm: 10 }), { kind: 'pattern', name: 'circle' }]), 'video')
  assert.deepEqual(out.calls, [])
  assert.deepEqual(pm.axes, defaultAxisStates())
  pm.dispose()
})

test('a video starting between two ticks also stops the axes at the tick', () => {
  const { pm, out, player } = drivenSession(['twist'])
  pm.apply([axis('twist', { spm: 10 })])
  Object.assign(player, { playing: true, hasScript: true, title: 'his.mp4' })
  ;(pm as any).tick()
  assert.equal(out.running.size, 0)
  pm.dispose()
})

test('her own [play] stills the axes before the video starts', () => {
  const { pm, out } = drivenSession(['twist'])
  ;(pm as any).libraryList = [{ id: 'a.mp4', title: 'a', path: 'a.mp4', playlists: [], hasScript: true, plays: 0, finishes: 0, starred: false, durationS: 600, intensity: null }]
  pm.apply([axis('twist', { spm: 10 })])
  pm.apply([{ kind: 'play', query: 'a' }, axis('twist', { spm: 20 })])
  assert.equal(out.calls.at(-1)!.op, 'stopAll')
  assert.equal(out.running.size, 0)
  assert.deepEqual(pm.axes, defaultAxisStates())
  pm.dispose()
})

test('[pattern circle] moves exactly the axes that are on, within their limits', () => {
  const { pm, out } = drivenSession(['roll', 'pitch', 'twist'])
  pm.setAxisLimits('roll', { maxSpm: 8, minDepth: 5, maxDepth: 20 })
  out.calls.length = 0
  pm.apply([{ kind: 'speed', value: 40 }, { kind: 'pattern', name: 'circle' }])
  assert.deepEqual(sets(out).map(c => c.axis).sort(), ['pitch', 'roll'])
  const roll = sets(out).find(c => c.axis === 'roll')!.target!
  const pitch = sets(out).find(c => c.axis === 'pitch')!.target!
  assert.deepEqual([roll.spm, roll.depth], [8, 20])
  assert.deepEqual([pitch.spm, pitch.depth], [20, 35])
  assert.equal(pm.axes.twist.spm, 0)
  pm.dispose()
})

test('a pattern with none of its axes on moves nothing', () => {
  const { pm, out } = drivenSession(['twist'])
  pm.apply([{ kind: 'speed', value: 40 }, { kind: 'pattern', name: 'circle' }])
  assert.deepEqual(sets(out), [])
  pm.dispose()
})

test('[pattern off] and [axes off] still every axis that is on', () => {
  for (const tag of ['[pattern off]', '[axes off]']) {
    const { pm, out } = drivenSession(['roll', 'pitch'])
    pm.apply([{ kind: 'speed', value: 40 }, { kind: 'pattern', name: 'circle' }])
    assert.equal(out.running.size, 2)
    pm.apply(extractTags(tag).moves)
    assert.equal(out.running.size, 0, tag)
    assert.equal(pm.axes.roll.spm, 0, tag)
    assert.equal(pm.axes.roll.ratio, null, tag)
    pm.dispose()
  }
})

test('parsed axis tags reach the output, and the stroke is the same with or without them', () => {
  const reply = '[speed 40 depth 60] [twist speed 12 depth 30]'
  const withAxes = drivenSession(['twist'])
  withAxes.pm.apply(extractTags(reply).moves)
  assert.deepEqual(sets(withAxes.out).map(c => [c.axis, c.target!.spm, c.target!.depth]), [['twist', 12, 30]])
  const without = drivenSession(['twist'], { extraAxes: false })
  without.pm.apply(extractTags(reply).moves)
  assert.deepEqual(withAxes.pm.motion, without.pm.motion)
  assert.deepEqual(withAxes.sets, without.sets)
  assert.equal(withAxes.pm.motion.spm, 40)
  withAxes.pm.dispose()
  without.pm.dispose()
})

test('the prompt gains the axes layer only while axes are active, and is otherwise as it was', () => {
  const plain = (pm: Playmate) => {
    const s = pm.settings()
    return systemPrompt(pm.mainPrompt(), pm.character(), { language: pm.language(), limits: pm.limits(), edgeSeconds: s.edgeSeconds, safeWord: s.safeWord.trim() || 'red' }, '', false)
  }
  const off = drivenSession(['twist'], { extraAxes: false })
  assert.equal(off.pm.system(), plain(off.pm))
  const none = drivenSession([])
  assert.equal(none.pm.system(), plain(none.pm))
  const unavailable = new Playmate(fakeCtx(idle, { extraAxes: true }).ctx, { tickMs: 1e9, axisOut: new RecordingAxisOutput({ available: false }) })
  unavailable.setAxisLimits('twist', { on: true })
  assert.equal(unavailable.system(), plain(unavailable))
  const on = drivenSession(['twist'])
  assert.ok(on.pm.system().startsWith(plain(on.pm)))
  assert.match(on.pm.system(), /Extra axes \(besides the stroke\)[^]*twist/)
  for (const pm of [off.pm, none.pm, unavailable, on.pm])
    pm.dispose()
})

test('the status line names the axes only while axes are active', () => {
  const on = drivenSession(['twist', 'roll'])
  on.pm.apply([{ kind: 'speed', value: 40 }, axis('twist', { spm: 12 })])
  assert.equal(on.pm.status().axes, axesBits(on.pm.axes, on.pm.axisConfig, 40))
  assert.equal(on.pm.status().axes, 'twist 12/min 30%, roll still')
  const off = drivenSession(['twist'], { extraAxes: false })
  assert.equal('axes' in off.pm.status(), false)
  on.pm.dispose()
  off.pm.dispose()
})

test('lowering the speed limit of a running axis to 0 stills it', () => {
  const { pm, out } = drivenSession(['twist'])
  pm.apply([axis('twist', { spm: 10 })])
  pm.setAxisLimits('twist', { maxSpm: 0 })
  assert.deepEqual(out.calls.at(-1), { op: 'still', axis: 'twist' })
  assert.equal(out.running.has('twist'), false)
  pm.dispose()
})

test('lowering the cap of a ratio axis sends it the new capped speed', () => {
  const { pm, out } = drivenSession(['roll'])
  pm.apply([{ kind: 'speed', value: 40 }, axis('roll', { ratio: 1 })])
  assert.equal(sets(out).at(-1)!.target!.spm, 30)
  pm.setAxisLimits('roll', { maxSpm: 10 })
  assert.deepEqual([sets(out).at(-1)!.axis, sets(out).at(-1)!.target!.spm], ['roll', 10])
  pm.dispose()
})

test('a limit changed during an [edge] hold sends nothing, and the axis resumes within the new limit', () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const { pm, out } = drivenSession(['twist'])
    pm.apply([axis('twist', { spm: 20 })])
    pm.apply([{ kind: 'edge' }])
    out.calls.length = 0
    pm.setAxisLimits('twist', { maxSpm: 5 })
    assert.deepEqual(out.calls, [])
    assert.equal(pm.axes.twist.spm, 5)
    mock.timers.tick(pm.settings().edgeSeconds * 1000)
    assert.equal(sets(out).at(-1)!.target!.spm, 5)
    pm.dispose()
  }
  finally {
    mock.timers.reset()
  }
})

test('a limit changed after the safe word or while a scripted video plays sends nothing', () => {
  const held = drivenSession(['twist'])
  held.pm.apply([axis('twist', { spm: 20 })])
  held.pm.safeHold = true
  held.out.calls.length = 0
  held.pm.setAxisLimits('twist', { maxSpm: 5 })
  assert.deepEqual(held.out.calls, [])
  held.pm.dispose()

  const video = drivenSession(['twist'])
  video.pm.apply([axis('twist', { spm: 20 })])
  Object.assign(video.player, { playing: true, hasScript: true, title: 'his.mp4' })
  video.out.calls.length = 0
  video.pm.setAxisLimits('twist', { maxSpm: 5 })
  assert.deepEqual(video.out.calls, [])
  video.pm.dispose()
})

test('testAxis does nothing during an [edge] hold, over a scripted video, or over an axis running from her tags', () => {
  const edging = drivenSession(['twist'])
  edging.pm.apply([{ kind: 'edge' }])
  edging.out.calls.length = 0
  edging.pm.testAxis('twist')
  assert.deepEqual(edging.out.calls, [])
  edging.pm.dispose()

  const video = drivenSession(['twist'])
  Object.assign(video.player, { playing: true, hasScript: true, title: 'his.mp4' })
  video.pm.testAxis('twist')
  assert.deepEqual(video.out.calls, [])
  video.pm.dispose()

  const running = drivenSession(['twist'])
  running.pm.apply([axis('twist', { spm: 20 })])
  running.out.calls.length = 0
  running.pm.testAxis('twist')
  assert.deepEqual(running.out.calls, [])
  assert.equal(running.pm.axes.twist.spm, 20)
  running.pm.dispose()
})

test('while her [play] is still starting, axis tags and tests move nothing; after it fails they work again', async () => {
  const { ctx, pm, out } = drivenSession(['twist'])
  ;(pm as any).libraryList = [{ id: 'a.mp4', title: 'a', path: 'a.mp4', playlists: [], hasScript: true, plays: 0, finishes: 0, starred: false, durationS: 600, intensity: null }]
  let finish = (_ok: boolean) => {}
  ctx.playback.play = () => new Promise<boolean>((resolve) => {
    finish = resolve
  })
  pm.apply([{ kind: 'play', query: 'a' }])
  out.calls.length = 0
  pm.apply([axis('twist', { spm: 20 })])
  pm.testAxis('twist')
  assert.deepEqual(out.calls, [])
  assert.deepEqual(pm.axes, defaultAxisStates())
  finish(false)
  await new Promise(resolve => setImmediate(resolve))
  pm.apply([axis('twist', { spm: 20 })])
  assert.equal(sets(out).at(-1)!.target!.spm, 20)
  pm.dispose()
})

test('[stop] followed by a speed tag in one call still stops the axes, and axis tags in that call are dropped', () => {
  const { pm, out } = drivenSession()
  pm.apply([axis('twist', { spm: 10 })])
  pm.apply([{ kind: 'stop' }, { kind: 'speed', value: 60 }, axis('roll', { spm: 10 })])
  assert.equal(out.running.size, 0)
  assert.deepEqual(pm.axes, defaultAxisStates())
  pm.dispose()
})

test('switching her off stops listening to the player', () => {
  const { ctx } = fakeCtx({ playing: false, hasScript: false, title: null })
  let listeners = 0
  ctx.player.onChange = () => {
    listeners++
    return () => void listeners--
  }
  const pm = new Playmate(ctx, { tickMs: 1e9 })
  assert.equal(listeners, 1)
  pm.dispose()
  assert.equal(listeners, 0)
})

/** An output whose every call fails, as a host that went away would. */
function throwingOutput() {
  const calls: string[] = []
  const fail = (what: string) => () => {
    calls.push(what)
    throw new Error(`${what} failed`)
  }
  const out: AxisOutput = { available: true, canDrive: () => true, set: fail('set'), still: fail('still'), stopAll: fail('stopAll'), release: fail('release') }
  return { out, calls }
}

/** A running session whose axis output throws on every call, and whose stroke control records its release. */
function failingSession() {
  const f = fakeCtx(idle, { extraAxes: true })
  const logged: unknown[][] = []
  f.ctx.log = (...a: unknown[]) => void logged.push(a)
  const control = { active: true, released: false, set: (_t: unknown) => {}, hold: () => {}, release: () => {} }
  control.release = () => {
    control.released = true
  }
  f.ctx.motion.take = () => control
  const { out, calls } = throwingOutput()
  const pm = new Playmate(f.ctx, { tickMs: 1e9, axisOut: out })
  pm.running = true
  pm.control = control as any
  pm.setAxisLimits('twist', { on: true })
  return { ...f, pm, calls, control, logged }
}

test('a throwing output does not keep stop, dispose, panic or the safe word from stopping the stroke', () => {
  const stopped = failingSession()
  assert.doesNotThrow(() => stopped.pm.stop())
  assert.equal(stopped.control.released, true)
  assert.doesNotThrow(() => stopped.pm.dispose())

  const disposed = failingSession()
  assert.doesNotThrow(() => disposed.pm.dispose())
  assert.equal(disposed.control.released, true)

  const panicked = failingSession()
  assert.doesNotThrow(() => panicked.pm.panic())
  assert.equal(panicked.control.released, true)
  panicked.pm.dispose()

  const safe = failingSession()
  const sent: any[] = []
  safe.control.set = (t: unknown) => void sent.push(t)
  assert.doesNotThrow(() => safe.pm.send('red'))
  assert.equal(safe.pm.motion.spm, 0)
  assert.equal(sent.at(-1).spm, 0)
  assert.ok(safe.calls.includes('stopAll'))
  safe.pm.dispose()
})

test('a throwing output does not break apply, and the failure is logged', () => {
  const { pm, calls, logged } = failingSession()
  assert.doesNotThrow(() => pm.apply([axis('twist', { spm: 10 })]))
  assert.ok(calls.includes('set'))
  assert.ok(logged.some(a => String(a[0]).includes('set')))
  pm.dispose()
})

test('the session passes the availability of its output through', () => {
  for (const available of [true, false]) {
    const pm = new Playmate(fakeCtx(idle).ctx, { tickMs: 1e9, axisOut: new RecordingAxisOutput({ available }) })
    assert.equal(pm.axisOut.available, available)
    pm.dispose()
  }
})

test('a tag for an axis under test replaces the test: nothing stills it when the test would have ended', () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const { pm, out } = drivenSession(['twist'])
    pm.testAxis('twist')
    pm.apply([axis('twist', { spm: 10 })])
    const before = out.calls.length
    mock.timers.tick(60_000)
    assert.equal(out.calls.length, before)
    assert.equal(out.calls.at(-1)!.op, 'set')
    assert.equal(out.calls.at(-1)!.target!.spm, 10)
    assert.equal(out.running.has('twist'), true)
    pm.dispose()
  }
  finally {
    mock.timers.reset()
  }
})

test('canTestAxis is false for each guard and true when none applies', () => {
  const ok = drivenSession(['twist'])
  assert.equal(ok.pm.canTestAxis('twist'), true)
  assert.equal(ok.pm.canTestAxis('roll'), false)
  ok.pm.dispose()

  const masterOff = drivenSession(['twist'], { extraAxes: false })
  assert.equal(masterOff.pm.canTestAxis('twist'), false)
  masterOff.pm.dispose()

  const unavailable = new Playmate(fakeCtx(idle, { extraAxes: true }).ctx, { tickMs: 1e9, axisOut: new RecordingAxisOutput({ available: false }) })
  unavailable.setAxisLimits('twist', { on: true })
  assert.equal(unavailable.canTestAxis('twist'), false)
  unavailable.dispose()

  const panicked = drivenSession(['twist'])
  panicked.ctx.safety.panicked = () => true
  assert.equal(panicked.pm.canTestAxis('twist'), false)
  panicked.pm.dispose()

  const held = drivenSession(['twist'])
  held.pm.safeHold = true
  assert.equal(held.pm.canTestAxis('twist'), false)
  held.pm.dispose()

  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const edging = drivenSession(['twist'])
    edging.pm.apply([{ kind: 'edge' }])
    assert.equal(edging.pm.canTestAxis('twist'), false)
    mock.timers.tick(edging.pm.settings().edgeSeconds * 1000)
    assert.equal(edging.pm.canTestAxis('twist'), true)
    edging.pm.dispose()
  }
  finally {
    mock.timers.reset()
  }

  const video = drivenSession(['twist'])
  Object.assign(video.player, { playing: true, hasScript: true, title: 'his.mp4' })
  assert.equal(video.pm.canTestAxis('twist'), false)
  video.pm.dispose()

  const pending = drivenSession(['twist'])
  ;(pending.pm as any).playPending = true
  assert.equal(pending.pm.canTestAxis('twist'), false)
  pending.pm.dispose()

  const running = drivenSession(['twist'])
  running.pm.apply([axis('twist', { spm: 10 })])
  assert.equal(running.pm.canTestAxis('twist'), false)
  running.pm.dispose()
})

test('axisInfo carries canTest per axis', () => {
  const { pm } = drivenSession(['twist'])
  const canTest = () => Object.fromEntries(pm.axisInfo().axes.map(a => [a.key, a.canTest]))
  assert.equal(canTest().twist, true)
  assert.equal(canTest().roll, false)
  pm.apply([axis('twist', { spm: 10 })])
  assert.equal(canTest().twist, false)
  pm.dispose()
})

test('a video starting or ending and a panic both announce themselves, so the Test button follows', async () => {
  const f = fakeCtx(idle, { extraAxes: true })
  let changed = () => {}
  f.ctx.player.onChange = (fn: () => void) => {
    changed = fn
    return () => {}
  }
  const pm = new Playmate(f.ctx, { tickMs: 1e9, axisOut: new RecordingAxisOutput() })
  let emits = 0
  pm.onChange(() => void emits++)
  const settle = () => new Promise(resolve => setImmediate(resolve))
  changed()
  await settle()
  assert.equal(emits, 1)
  pm.panic()
  await settle()
  assert.equal(emits, 2)
  pm.dispose()
})

test('switching the master switch off stops the axes at once, without waiting for a tick', () => {
  const settings: Record<string, unknown> = { extraAxes: true }
  const { pm, out, settingsHandlers } = drivenSession(['twist'], settings)
  pm.apply([axis('twist', { spm: 10 })])
  assert.equal(out.running.has('twist'), true)
  settings.extraAxes = false
  for (const fn of settingsHandlers) fn()
  assert.equal(out.running.size, 0)
  assert.deepEqual(pm.axes, defaultAxisStates())
  pm.dispose()
  assert.equal(settingsHandlers.size, 0)
})

/** The note the next context line would carry; reading it consumes it. */
const axesNote = (pm: Playmate) => pm.status().note

test('switching an axis on while running gives one note in the next status, none after', () => {
  const { pm } = axisSession()
  pm.running = true
  pm.setAxisLimits('twist', { on: true })
  pm.setAxisLimits('roll', { on: true })
  assert.equal(axesNote(pm), 'the user just switched on twist and roll; use them')
  assert.equal(axesNote(pm), '')
  pm.setAxisLimits('sway', { on: true })
  assert.equal(axesNote(pm), 'the user just switched on sway; use it')
  pm.dispose()
})

test('switching an axis off gives the off note, naming only that axis', () => {
  const { pm } = axisSession()
  pm.running = true
  pm.setAxisLimits('twist', { on: true })
  pm.setAxisLimits('roll', { on: true })
  axesNote(pm)
  pm.setAxisLimits('roll', { on: false })
  assert.equal(axesNote(pm), 'the user switched off roll; do not use it')
  pm.setAxisLimits('twist', { on: false })
  assert.equal(axesNote(pm), 'the user switched off twist; do not use it')
  assert.equal(axesNote(pm), '')
  pm.dispose()
})

test('an axis switched on and off again before the next status leaves no note', () => {
  const { pm } = axisSession()
  pm.running = true
  pm.setAxisLimits('twist', { on: true })
  pm.setAxisLimits('twist', { on: false })
  assert.equal(axesNote(pm), '')
  pm.dispose()
})

test('moving a limit slider gives no note', () => {
  const { pm } = axisSession()
  pm.running = true
  pm.setAxisLimits('twist', { on: true })
  axesNote(pm)
  pm.setAxisLimits('twist', { maxSpm: 20, minDepth: 10, maxDepth: 50 })
  pm.setAxisLimits('roll', { maxSpm: 20 })
  assert.equal(axesNote(pm), '')
  pm.dispose()
})

test('the master switch turning on or off gives a note, naming no axis when it goes off', () => {
  const settings: Record<string, unknown> = { extraAxes: false }
  const { pm, settingsHandlers } = axisSession(settings)
  pm.running = true
  pm.setAxisLimits('twist', { on: true })
  pm.setAxisLimits('roll', { on: true })
  assert.equal(axesNote(pm), '')
  settings.extraAxes = true
  for (const fn of settingsHandlers) fn()
  assert.equal(axesNote(pm), 'the user just switched on twist and roll; use them')
  settings.extraAxes = false
  for (const fn of settingsHandlers) fn()
  assert.equal(axesNote(pm), 'extra axes were switched off')
  assert.equal(axesNote(pm), '')
  pm.dispose()
})

test('no note while the output is unavailable', () => {
  const { pm } = axisSession({ extraAxes: true }, new RecordingAxisOutput({ available: false }))
  pm.running = true
  pm.setAxisLimits('twist', { on: true })
  assert.equal(axesNote(pm), '')
  pm.setAxisLimits('twist', { on: false })
  assert.equal(axesNote(pm), '')
  pm.dispose()
})

test('a session starting carries no note for axes that were already on', () => {
  const { pm } = axisSession()
  pm.setAxisLimits('twist', { on: true })
  pm.start()
  assert.equal(axesNote(pm), '')
  pm.dispose()
})

test('the axes note is merged with a play note', () => {
  const { pm } = axisSession()
  pm.running = true
  ;(pm as any).playNote = 'your [play new] put on "clip"'
  pm.setAxisLimits('pitch', { on: true })
  assert.equal(axesNote(pm), 'your [play new] put on "clip"; the user just switched on pitch; use it')
  assert.equal(axesNote(pm), '')
  pm.dispose()
})

test('the device model is the SR6 until the user says otherwise, and the axisInfo says so', () => {
  const { pm } = axisSession()
  assert.equal(pm.deviceModel, 'SR6')
  const info = pm.axisInfo()
  assert.equal(info.model, 'SR6')
  assert.equal(info.axes.every(a => a.available), true)
  pm.dispose()
})

test('the device model round-trips through storage, and garbage falls back to the SR6', async () => {
  const { ctx, pm, stored } = axisSession()
  pm.setDeviceModel('OSR2')
  assert.equal(stored.get('axesModel'), 'OSR2')
  pm.dispose()
  const again = new Playmate(ctx, { tickMs: 1e9, axisOut: new RecordingAxisOutput() })
  await again.loadAxes()
  assert.equal(again.deviceModel, 'OSR2')
  for (const junk of [undefined, null, 'osr2', 7, {}]) {
    stored.set('axesModel', junk)
    await again.loadAxes()
    assert.equal(again.deviceModel, 'SR6', JSON.stringify(junk))
  }
  again.setDeviceModel('nonsense' as any)
  assert.equal(again.deviceModel, 'SR6')
  again.dispose()
})

test('on the OSR2 surge and sway tags and a pattern that would use them move nothing, roll and pitch still do', () => {
  const { pm, out } = drivenSession(['surge', 'sway'])
  pm.setDeviceModel('OSR2')
  out.calls.length = 0
  pm.apply([{ kind: 'speed', value: 40 }, axis('surge', { spm: 20 }), axis('sway', { spm: 20 }), { kind: 'pattern', name: 'circle' }])
  assert.deepEqual(sets(out), [])
  assert.deepEqual(pm.axes, defaultAxisStates())
  pm.setAxisLimits('roll', { on: true })
  pm.setAxisLimits('pitch', { on: true })
  pm.apply([axis('surge', { spm: 20 }), { kind: 'pattern', name: 'circle' }])
  assert.deepEqual(sets(out).map(c => c.axis).sort(), ['pitch', 'roll'])
  assert.equal(pm.axes.surge.spm, 0)
  pm.dispose()
})

test('the prompt on the OSR2 never names surge or sway, even when they are stored on', () => {
  const { pm } = drivenSession(['twist', 'surge', 'sway'])
  assert.match(pm.system(), /surge/)
  pm.setDeviceModel('OSR2')
  assert.equal(pm.axisConfig.surge.on, true)
  assert.match(pm.system(), /Extra axes \(besides the stroke\)[^]*twist/)
  assert.doesNotMatch(pm.system(), /surge|sway/i)
  pm.setAxisLimits('twist', { on: false })
  assert.equal(pm.axesActive(), false)
  assert.doesNotMatch(pm.system(), /surge|sway|Extra axes/i)
  pm.dispose()
})

test('switching to the OSR2 stills the running surge and only the axes it lacks, the stored config stays, and back on the SR6 nothing moves', () => {
  const { pm, out } = drivenSession(['twist', 'surge', 'sway'])
  pm.apply([{ kind: 'speed', value: 40 }, axis('twist', { spm: 12 }), axis('surge', { spm: 12 }), axis('sway', { spm: 12 })])
  out.calls.length = 0
  pm.setDeviceModel('OSR2')
  assert.deepEqual(out.calls, [{ op: 'still', axis: 'surge' }, { op: 'still', axis: 'sway' }])
  assert.equal(out.running.has('twist'), true)
  assert.equal(pm.axes.surge.spm, 0)
  assert.equal(pm.axes.twist.spm, 12)
  assert.equal(pm.axisConfig.surge.on, true)
  assert.equal(pm.axisConfig.sway.on, true)
  assert.equal(pm.axisInfo().axes.find(a => a.key === 'surge')!.limits.on, true)
  out.calls.length = 0
  pm.setDeviceModel('SR6')
  assert.deepEqual(out.calls, [])
  assert.equal(pm.axesActive(), true)
  assert.equal(pm.axisConfig.surge.on, true)
  pm.dispose()
})

test('switching to the OSR2 ends a running test of surge', () => {
  const { pm, out } = drivenSession(['surge'])
  pm.testAxis('surge')
  assert.equal(out.running.has('surge'), true)
  pm.setDeviceModel('OSR2')
  assert.equal(out.running.has('surge'), false)
  pm.dispose()
})

test('on the OSR2 surge and sway are not available and cannot be tested', () => {
  const { pm, out } = drivenSession(['twist', 'surge', 'sway'])
  assert.equal(pm.canTestAxis('surge'), true)
  pm.setDeviceModel('OSR2')
  const info = pm.axisInfo()
  assert.equal(info.model, 'OSR2')
  assert.deepEqual(info.axes.filter(a => !a.available).map(a => a.key), ['surge', 'sway'])
  assert.deepEqual(info.axes.filter(a => a.canTest).map(a => a.key), ['twist'])
  out.calls.length = 0
  pm.testAxis('surge')
  pm.testAxis('sway')
  assert.deepEqual(out.calls, [])
  pm.dispose()
})

test('a limit changed for surge on the OSR2 sends nothing and is kept for the SR6', () => {
  const { pm, out } = drivenSession(['twist'])
  pm.setDeviceModel('OSR2')
  out.calls.length = 0
  pm.setAxisLimits('surge', { on: true, maxSpm: 20 })
  assert.deepEqual(sets(out), [])
  assert.deepEqual(pm.axisConfig.surge, { on: true, maxSpm: 20, minDepth: 10, maxDepth: 50 })
  pm.dispose()
})

test('the axes note follows the model: switching to the OSR2 and back tells what went and what came back', () => {
  const { pm } = axisSession()
  pm.running = true
  pm.setAxisLimits('twist', { on: true })
  pm.setAxisLimits('surge', { on: true })
  axesNote(pm)
  pm.setDeviceModel('OSR2')
  assert.equal(axesNote(pm), 'the user switched off surge; do not use it')
  assert.equal(axesNote(pm), '')
  pm.setDeviceModel('SR6')
  assert.equal(axesNote(pm), 'the user just switched on surge; use it')
  pm.dispose()
})

test('a model change that leaves no axis counted still names the axis it took away', () => {
  const { pm } = axisSession()
  pm.running = true
  pm.setAxisLimits('sway', { on: true })
  axesNote(pm)
  pm.setDeviceModel('OSR2')
  assert.equal(axesNote(pm), 'the user switched off sway; do not use it')
  pm.dispose()
})

/** An output the host can gain, lose or narrow at any time, over a recording one. */
function switchableOutput() {
  const rec = new RecordingAxisOutput()
  const state = { available: true, drivable: new Set<AxisKey>(AXIS_KEYS) }
  const out: AxisOutput = {
    get available() {
      return state.available
    },
    canDrive: k => state.drivable.has(k),
    set: (k, t) => rec.set(k, t),
    still: k => rec.still(k),
    stopAll: () => rec.stopAll(),
    release: () => rec.release(),
  }
  return { out, rec, state }
}

async function switchableSession() {
  const f = fakeCtx(idle, { extraAxes: true })
  const sw = switchableOutput()
  const pm = new Playmate(f.ctx, { tickMs: 1e9, axisOut: sw.out })
  pm.control = f.ctx.motion.take()
  pm.setAxisLimits('twist', { on: true })
  pm.setAxisLimits('roll', { on: true })
  sw.rec.calls.length = 0
  // Let what the setup queued reach the listeners before counting.
  await new Promise(r => setImmediate(r))
  let redraws = 0
  pm.onChange(() => void redraws++)
  const tick = async () => {
    ;(pm as any).tick()
    await Promise.resolve()
  }
  return { ...sw, pm, tick, redraws: () => redraws }
}

test('the view redraws when the output becomes available, unavailable or changes its axes', async () => {
  const { pm, state, tick, redraws } = await switchableSession()
  await tick()
  assert.equal(redraws(), 0)
  state.available = false
  await tick()
  assert.equal(redraws(), 1)
  await tick()
  assert.equal(redraws(), 1)
  state.available = true
  await tick()
  assert.equal(redraws(), 2)
  state.drivable.delete('roll')
  await tick()
  assert.equal(redraws(), 3)
  pm.dispose()
})

test('axisInfo says which axes the host will not drive, but only while the output is available', async () => {
  const { pm, state } = await switchableSession()
  const drivable = () => Object.fromEntries(pm.axisInfo().axes.map(a => [a.key, a.drivable]))
  assert.deepEqual(drivable(), { twist: true, roll: true, pitch: true, surge: true, sway: true })
  state.drivable.delete('roll')
  state.drivable.delete('sway')
  assert.deepEqual(drivable(), { twist: true, roll: false, pitch: true, surge: true, sway: false })
  state.available = false
  assert.deepEqual(drivable(), { twist: true, roll: true, pitch: true, surge: true, sway: true })
  pm.dispose()
})

test('losing the output stills the axes and forgets their states; the next one starts clean', async () => {
  const { pm, rec, state, tick } = await switchableSession()
  pm.apply([axis('twist', { spm: 20 })])
  assert.ok(pm.axes.twist.spm > 0)
  assert.ok(rec.running.has('twist'))
  state.available = false
  await tick()
  assert.equal(rec.calls.at(-1)?.op, 'stopAll')
  assert.equal(rec.running.size, 0)
  assert.deepEqual(pm.axes, defaultAxisStates())
  const n = rec.calls.length
  state.available = true
  await tick()
  assert.equal(rec.calls.length, n)
  assert.deepEqual(pm.axes, defaultAxisStates())
  pm.dispose()
})

test('when playhound will not hand over the stroke, she says what to press there', () => {
  const f = fakeCtx(idle)
  f.ctx.motion.take = () => null
  const pm = new Playmate(f.ctx, { tickMs: 1e9 })
  pm.start()
  const said = pm.log.find(e => e.who === 'sys' && e.error)
  pm.dispose()
  assert.match(JSON.stringify(said?.parts ?? []), /app lock.*Press Take back, then Allow.*Motion panel/)
})

/** The note with roll switched on here, after `change` has set the host up. */
function noteWith(change: (s: ReturnType<typeof axisSession>) => void = () => {}, out = new RecordingAxisOutput()) {
  const s = axisSession({ extraAxes: true }, out)
  s.pm.setAxisLimits('roll', { on: true })
  change(s)
  const note = s.pm.axisNote()
  s.pm.dispose()
  return note
}

test('the axis note stays away while extra axes are switched off', () => {
  const { pm } = axisSession({ extraAxes: false })
  assert.equal(pm.axisNote(), null)
  pm.dispose()
})

test('the axis note names the axes she can use', () => {
  assert.deepEqual(noteWith(), { ok: true, text: 'Axes on: roll.' })
})

test('the axis note says there is no device', () => {
  const note = noteWith(s => (s.ctx.motion.readout = () => ({ spm: 0, depth: 0, pos: 0.5, maxSpm: 150, device: false })))
  assert.equal(note?.ok, false)
  assert.match(note!.text, /no device connected in playhound/)
})

test('the axis note says playhound offers no axes', () => {
  const note = noteWith(undefined, new RecordingAxisOutput({ available: false }))
  assert.match(note!.text, /switch them on in its Device settings.*TCode/i)
})

test('the axis note says when every axis is off here', () => {
  const { pm } = axisSession()
  assert.match(pm.axisNote()!.text, /switched off here.*under Axes/)
  pm.dispose()
})

test('the axis note names the axes switched off in playhound', () => {
  const none = new RecordingAxisOutput()
  none.canDrive = () => false
  assert.match(noteWith(undefined, none)!.text, /roll .*off in playhound's Device settings/i)
  const some = new RecordingAxisOutput()
  some.canDrive = ((a: string) => a === 'roll') as typeof some.canDrive
  const note = noteWith(s => s.pm.setAxisLimits('pitch', { on: true }), some)
  assert.deepEqual(note, { ok: false, text: "Axes on: roll. Off in playhound's Device settings: pitch." })
})

test('the axis note says playhound is not letting playmate move, and where Allow is', () => {
  const note = noteWith((s) => {
    s.ctx.motion.take = () => null
    s.pm.start()
  })
  assert.equal(note?.ok, false)
  assert.match(note!.text, /app lock.*Press Take back, then Allow.*Motion panel/)
})

test('the axis note puts panic first', () => {
  assert.match(noteWith(s => (s.ctx.safety.panicked = () => true))!.text, /panic/)
})

/** A started session whose host says no until `allow()`. */
function refused() {
  const f = fakeCtx(idle)
  const give = f.ctx.motion.take
  let takes = 0
  f.ctx.motion.take = () => (takes++, null)
  const pm = new Playmate(f.ctx, { tickMs: 1e9 })
  pm.start()
  return {
    pm,
    allow: () => (f.ctx.motion.take = () => (takes++, give())),
    tick: () => (pm as unknown as { tick: () => void }).tick(),
    takes: () => takes,
  }
}

test('after a refused Start, she takes the device once playhound allows it', () => {
  const s = refused()
  s.tick()
  assert.equal(s.pm.motionLost, true)
  s.allow()
  s.tick()
  const lost = s.pm.motionLost
  const takes = s.takes()
  s.tick()
  const again = s.takes()
  s.pm.dispose()
  assert.equal(lost, false)
  assert.equal(again, takes)
})

test('a refused Start is only retried for a minute', () => {
  const s = refused()
  const now = Date.now
  Date.now = () => now() + 61_000
  try {
    s.allow()
    s.tick()
    assert.equal(s.pm.motionLost, true)
  }
  finally {
    Date.now = now
    s.pm.dispose()
  }
})

test('control lost during a session, as to a Stop, is not taken back by itself', () => {
  const f = fakeCtx(idle)
  const control = { active: true, set: () => {}, hold: () => {}, release: () => {} }
  let takes = 0
  f.ctx.motion.take = () => (takes++, control)
  const pm = new Playmate(f.ctx, { tickMs: 1e9 })
  pm.start()
  control.active = false
  ;(pm as unknown as { tick: () => void }).tick()
  pm.dispose()
  assert.equal(takes, 1)
})

