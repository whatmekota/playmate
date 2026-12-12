import assert from 'node:assert/strict'
import { test } from 'node:test'
import { emitPrefs, onPrefs } from '../src/stage/bus.ts'
import { AxisFollower } from '../src/stage/follow.ts'
import { DEFAULT_PREFS, Library } from '../src/stage/library.ts'
import { LipSync, openness, SHUT, vowels } from '../src/stage/lipsync.ts'
import { flipFor } from '../src/stage/page.ts'
import { clipRole, findStroke, hipsTrack, partnerName, restHips, strokeTime } from '../src/stage/stroke.ts'
import { modelTerms, termsNotice } from '../src/stage/terms.ts'
import { findHandStrokes, strokingHand } from '../src/viewer/hands.ts'

/** A BVH with only a root, its hips bobbing: y = base + amp·sin(2πt/period), plus a rest frame first. */
function bobbing({ seconds = 12, period = 1.2, amp = 0.3, base = -6.8, fps = 30, bind = true } = {}) {
  const lines: string[] = []
  if (bind)
    lines.push('0 11.68 0 0 0 0')
  for (let i = 0; i < seconds * fps; i++) {
    const y = base + amp * Math.sin((2 * Math.PI * i) / fps / period)
    lines.push(`0 ${y} 0.2 0 0 0`)
  }
  return `HIERARCHY
ROOT hips
{
  OFFSET 0 10.686 0
  CHANNELS 6 Xposition Yposition Zposition Yrotation Xrotation Zrotation
  End Site
  {
    OFFSET 0 1 0
  }
}
MOTION
Frames: ${lines.length}
Frame Time: ${1 / fps}
${lines.join('\n')}
`
}

test('reads the hips track and spots the rest frame in front', () => {
  const t = hipsTrack(bobbing())!
  assert.equal(t.fps, 30)
  assert.equal(t.frames, 12 * 30 + 1)
  assert.equal(t.bind, true)
  // The rest frame's position is replaced by the next one's.
  assert.equal(t.pos[1], t.pos[4])
  assert.deepEqual(restHips(bobbing()), [0, 10.686, 0])
  assert.equal(hipsTrack('not a clip'), null)
})

test('finds the stroke of a bobbing clip: its period, and down is the bottom', () => {
  const text = bobbing({ period: 1.2 })
  const t = hipsTrack(text)!
  const map = findStroke(t, 'f')!
  assert.ok(map, 'a stroke')
  assert.ok(Math.abs(map.period - 1.2) < 0.1, `period ${map.period}`)
  // Position 0 is where the hips are lowest, 1 highest.
  const yAt = (sec: number) => t.pos[Math.round(sec * t.fps) * 3 + 1]
  assert.ok(yAt(strokeTime(map, 0)) < yAt(strokeTime(map, 1)))
  // Flipped, the other way round.
  assert.ok(yAt(strokeTime(map, 0, true)) > yAt(strokeTime(map, 1, true)))
  // Times move one way as the position rises.
  const times = [0, 0.25, 0.5, 0.75, 1].map(p => strokeTime(map, p))
  const up = times[4] > times[0]
  for (let i = 1; i < times.length; i++)
    assert.ok(up ? times[i] >= times[i - 1] : times[i] <= times[i - 1])
})

test('a clip holding still has no stroke; a short one is one stroke', () => {
  assert.equal(findStroke(hipsTrack(bobbing({ amp: 0 }))!), null)
  const short = findStroke(hipsTrack(bobbing({ seconds: 1.4, period: 2.8, bind: false }))!)
  assert.ok(short, 'a short loop counts as one stroke')
})

test('the hand that strokes: a hand going up and down, not one held still', () => {
  const fps = 30
  const frames = fps * 12
  const left = new Float32Array(frames * 3)
  const right = new Float32Array(frames * 3)
  for (let i = 0; i < frames; i++) {
    left.set([0.15, 0.1, 0.2], i * 3)
    // 10 cm up and down, once a second, plus a little sideways drift.
    right.set([-0.15 + 0.01 * Math.sin(i / 40), 0.1 + 0.05 * Math.sin((i / fps) * Math.PI * 2), 0.2], i * 3)
  }
  const found = findHandStrokes({ left, right, frames }, 10, 1.6, fps)
  assert.equal(found.left, null)
  const hand = strokingHand(found)
  assert.equal(hand?.side, 'right')
  assert.ok(Math.abs(hand!.map.period - 1) < 0.1, `period ${hand!.map.period}`)
  assert.ok(Math.abs(hand!.amp - 0.1) < 0.02, `amp ${hand!.amp}`)
  // "In" (u = 0) is the hand at its lowest.
  const n = hand!.map.u.length
  const inTime = hand!.map.u[0] < hand!.map.u[n - 1] ? hand!.map.times[0] : hand!.map.times[n - 1]
  assert.ok(right[Math.round(inTime * fps) * 3 + 1] < 0.07)
  // With her crotch above the hand (lying back, the hand below it), "in" is the top.
  const up = findHandStrokes({ left, right, frames }, 10, 1.6, fps, [0, 0.4, 0.2]).right!
  const upIn = up.map.u[0] < up.map.u[n - 1] ? up.map.times[0] : up.map.times[n - 1]
  assert.ok(right[Math.round(upIn * fps) * 3 + 1] > 0.13)
  // A hand barely moving (a centimetre) isn't stroking.
  const small = right.map((v, i) => (i % 3 === 1 ? 0.1 + (v - 0.1) * 0.1 : v))
  assert.equal(strokingHand(findHandStrokes({ left, right: small, frames }, 10, 1.6, fps)), null)
})

test('pairs: who a clip is for, and its partner', () => {
  assert.equal(clipRole('cowgirlf.bvh'), 'f')
  assert.equal(clipRole('hardridem2.bvh'), 'm')
  assert.equal(clipRole('sb1.bvh'), '?')
  assert.equal(partnerName('cowgirlf.bvh'), 'cowgirlm.bvh')
  assert.equal(partnerName('lubem2.bvh'), 'lubef2.bvh')
  assert.equal(partnerName('sb1.bvh'), null)
})

test('the follower moves over the time each position takes', () => {
  const f = new AxisFollower()
  f.push('L0', 0, 0, 0)
  f.push('L0', 1, 200, 1000)
  assert.equal(f.value('L0', 1000), 0)
  assert.equal(f.value('L0', 1100), 0.5)
  assert.equal(f.value('L0', 1300), 1)
  assert.equal(f.value('R1', 0), undefined)
  assert.ok(f.moving(1300))
  assert.ok(!f.moving(5000))
})

test('the follower counts strokes a minute', () => {
  const f = new AxisFollower()
  // Down and up every second (one stroke a second), for 4 s.
  for (let i = 0; i <= 8; i++)
    f.push('L0', i % 2 ? 1 : 0, 500, i * 500)
  const spm = f.spm(4000)
  assert.ok(spm > 50 && spm < 70, `spm ${spm}`)
})

test('lip sync: quiet stays shut, loud opens, the mouth eases', () => {
  assert.equal(openness(0.005), 0)
  assert.ok(openness(0.1) > 0.3)
  assert.equal(openness(1), 1)
  // Energy in the 550–1100 Hz band reads as an open "a".
  const db = new Float32Array(512).fill(-120)
  const binHz = 24000 / 1024
  for (let hz = 600; hz < 1000; hz += binHz)
    db[Math.round(hz / binHz)] = -20
  const v = vowels(db, binHz)
  assert.ok(v.aa > 0.5, `aa ${v.aa}`)
  const sum = v.aa + v.ih + v.ou + v.ee + v.oh
  assert.ok(Math.abs(sum - 1) < 1e-6)
  const lip = new LipSync()
  const first = lip.step({ ...SHUT, aa: 1 }, 0.016).aa
  assert.ok(first > 0 && first < 1)
  assert.ok(lip.step({ ...SHUT, aa: 1 }, 0.5).aa > 0.99)
})

test('model terms from VRM 1.0 and 0.x meta', () => {
  const v1 = modelTerms({ metaVersion: '1', name: 'A', authors: ['Ann'], allowExcessivelySexualUsage: false, allowRedistribution: true, licenseUrl: 'https://vrm.dev/licenses/1.0/' })
  assert.equal(v1.sexual, 'no')
  assert.equal(v1.redistribute, 'yes')
  assert.match(termsNotice(v1)!, /by Ann/)
  const v0 = modelTerms({ metaVersion: '0', title: 'B', author: 'Bo', sexualUssageName: 'Allow', licenseName: 'Redistribution_Prohibited' })
  assert.equal(v0.sexual, 'yes')
  assert.equal(v0.redistribute, 'no')
  assert.equal(termsNotice(v0), null)
  assert.equal(modelTerms(null).sexual, 'unknown')
})

function memStore() {
  const m = new Map<string, unknown>()
  return {
    m,
    get: async <T>(k: string) => m.get(k) as T | undefined,
    set: async (k: string, v: unknown) => void m.set(k, v),
    del: async (k: string) => void m.delete(k),
  }
}

test('library: models must be VRM files; clips download once and are kept', async () => {
  const store = memStore()
  const urls: string[] = []
  const fetchFn = async (url: string) => {
    urls.push(url)
    return new Response(bobbing({ seconds: 2 }))
  }
  const lib = new Library(store, fetchFn)
  await assert.rejects(lib.addModel('x.vrm', new ArrayBuffer(40)), /isn't a VRM/)
  const glb = new ArrayBuffer(40)
  new DataView(glb).setUint32(0, 0x46546C67, true)
  const entry = await lib.addModel('Her.vrm', glb)
  assert.equal(entry.name, 'Her')
  assert.equal((await lib.models()).length, 1)
  assert.equal((await lib.modelData(entry.id))?.byteLength, 40)

  const cat = await lib.catalog()
  assert.ok(cat.clips.spicy.includes('cowgirlf.bvh'), 'the built-in list')
  const text = await lib.clipText('spicy:cowgirlf.bvh')
  assert.match(text!, /^HIERARCHY/)
  assert.equal(urls.length, 1)
  assert.equal(urls[0], 'https://raw.githubusercontent.com/test157t/Spicy-VRM-Animations/main/animation/cowgirlf.bvh')
  await lib.clipText('spicy:cowgirlf.bvh')
  assert.equal(urls.length, 1, 'kept, not fetched again')
  assert.ok((await lib.savedClips()).has('spicy:cowgirlf.bvh'))
  // Names with spaces are encoded.
  await lib.clipText('spicy:mirrorp f.bvh')
  assert.match(urls[1], /mirrorp%20f\.bvh$/)
  await lib.clearSavedClips()
  assert.equal((await lib.savedClips()).size, 0)
})

test('the floating view hears each saved change from her page, as a copy', () => {
  const heard: string[] = []
  const off = onPrefs(p => heard.push(`${p.model}|${p.clip}`))
  const prefs = { ...DEFAULT_PREFS, flips: {}, clipToys: {}, stars: [], model: 'm1', clip: null }
  emitPrefs(prefs)
  // A copy: changing what was sent doesn't change what was heard.
  let got: typeof prefs | null = null
  const off2 = onPrefs((p) => {
    got = p as typeof prefs
  })
  emitPrefs({ ...prefs, model: 'm2' })
  ;(got as unknown as { model: string }).model = 'changed'
  assert.deepEqual(heard, ['m1|null', 'm2|null'])
  off()
  off2()
  emitPrefs(prefs)
  assert.equal(heard.length, 2)
})

test('a clip plays turned round when the user turned it', () => {
  const prefs = { ...DEFAULT_PREFS, flips: { 'own:a.bvh': true, 'own:b.bvh': false }, clipToys: {}, stars: [] }
  assert.equal(flipFor(prefs, 'own:a.bvh'), true)
  assert.equal(flipFor(prefs, 'own:b.bvh'), false)
  assert.equal(flipFor(prefs, 'own:c.bvh'), false)
  assert.equal(flipFor(null, 'own:c.bvh'), false)
})
