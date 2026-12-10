/**
 * Tying an animation clip to the stroke: find the part of the clip where the
 * body goes from one end of its rhythmic motion to the other, so the clip's
 * time can be set from the stroke position every frame instead of playing it
 * by the clock. No three.js here: it reads the hips track straight from the
 * BVH text, so it can run (and be tested) anywhere.
 */

export interface HipsTrack {
  fps: number
  /**
   * x, y, z per frame, in the clip's own units: an offset from where the hips
   * stand at rest (the root's OFFSET), as these clips store it.
   */
  pos: Float32Array
  frames: number
  /**
   * Frame 0 is a rest pose put in front of the motion (these clips have one:
   * the hips jump from it to where the motion starts). Its position here is
   * already replaced by frame 1's; play from frame 1.
   */
  bind: boolean
}

/** The hips' position track of a BVH clip, or null if the text isn't one. */
export function hipsTrack(text: string): HipsTrack | null {
  const motion = text.search(/^\s*MOTION\s*$/m)
  if (motion < 0)
    return null
  const head = text.slice(0, motion)
  // The root's channels come first in every frame line.
  const root = /ROOT\s+\S+[^{]*\{\s*OFFSET[^\n]*\n\s*CHANNELS\s+(\d+)\s+([^\n]+)/.exec(head)
  if (!root)
    return null
  const rootNames = root[2].trim().split(/\s+/)
  const ix = rootNames.indexOf('Xposition')
  const iy = rootNames.indexOf('Yposition')
  const iz = rootNames.indexOf('Zposition')
  if (ix < 0 || iy < 0 || iz < 0)
    return null
  let total = 0
  for (const m of head.matchAll(/CHANNELS\s+(\d+)/g))
    total += Number(m[1])
  const tail = text.slice(motion)
  const frameTime = Number(/Frame Time:\s*([\d.eE+-]+)/.exec(tail)?.[1])
  const fps = frameTime > 0 ? 1 / frameTime : 30
  const lines = tail.split(/\r?\n/)
  const start = lines.findIndex(l => /Frame Time:/.test(l)) + 1
  if (start <= 0)
    return null
  const rows: number[] = []
  for (let i = start; i < lines.length; i++) {
    const l = lines[i].trim()
    if (!l)
      continue
    const v = l.split(/\s+/)
    if (v.length < total)
      break
    rows.push(Number(v[ix]), Number(v[iy]), Number(v[iz]))
  }
  const frames = rows.length / 3
  if (frames < 2)
    return null
  const pos = Float32Array.from(rows)
  const bind = isBindFrame(pos, frames)
  if (bind)
    pos.copyWithin(0, 3, 6)
  return { fps, pos, frames, bind }
}

/** Frame 0 is far from frame 1 while the rest of the clip moves smoothly. */
function isBindFrame(pos: Float32Array, frames: number): boolean {
  if (frames < 4)
    return false
  const step = (i: number) => Math.hypot(pos[i * 3 + 3] - pos[i * 3], pos[i * 3 + 4] - pos[i * 3 + 1], pos[i * 3 + 5] - pos[i * 3 + 2])
  const first = step(0)
  let most = 0
  for (let i = 1; i < Math.min(frames - 1, 300); i++)
    most = Math.max(most, step(i))
  return first > 1 && first > most * 5
}

/** The root's OFFSET: where the hips stand in the clip's rest pose. */
export function restHips(text: string): [number, number, number] | null {
  const m = /ROOT\s+\S+[^{]*\{\s*OFFSET\s+([\d.eE+-]+)\s+([\d.eE+-]+)\s+([\d.eE+-]+)/.exec(text)
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null
}

export interface StrokeMap {
  /** Seconds into the clip, rising with the frame; `u` at each. */
  times: Float32Array
  /** 0 at the "in" end (stroke bottom), 1 at the "out" end (stroke top). */
  u: Float32Array
  /** One full stroke, seconds. */
  period: number
  /** The direction the hips move in (unit, clip axes). */
  axis: [number, number, number]
}

/**
 * Who the clip is for, from its name: `cowgirlf` (her part of a pair), `doggym`
 * (his), anything else unknown. "In" is down for motion that is mostly up and
 * down; for motion along the ground it is backwards for her, forwards for him.
 */
export function clipRole(name: string): 'f' | 'm' | '?' {
  const base = name.replace(/\.[^.]+$/, '').trim().toLowerCase()
  if (/f\d?$/.test(base))
    return 'f'
  if (/m\d?$/.test(base))
    return 'm'
  return '?'
}

/** The partner's clip in a pair (`cowgirlf` ↔ `cowgirlm`), or null. */
export function partnerName(name: string): string | null {
  const m = /^(.*?)([fm])(\d?)(\.bvh)$/i.exec(name)
  if (!m)
    return null
  return `${m[1]}${m[2].toLowerCase() === 'f' ? 'm' : 'f'}${m[3]}${m[4]}`
}

function mean(t: HipsTrack, from = 0, to = t.frames): [number, number, number] {
  let x = 0
  let y = 0
  let z = 0
  for (let i = from; i < to; i++) {
    x += t.pos[i * 3]
    y += t.pos[i * 3 + 1]
    z += t.pos[i * 3 + 2]
  }
  const n = Math.max(1, to - from)
  return [x / n, y / n, z / n]
}

/** The direction of most movement (power iteration on the covariance). */
function mainAxis(t: HipsTrack, from: number, to: number, m: [number, number, number]): [number, number, number] {
  const c = [0, 0, 0, 0, 0, 0, 0, 0, 0]
  for (let i = from; i < to; i++) {
    const d = [t.pos[i * 3] - m[0], t.pos[i * 3 + 1] - m[1], t.pos[i * 3 + 2] - m[2]]
    for (let r = 0; r < 3; r++) {
      for (let k = 0; k < 3; k++)
        c[r * 3 + k] += d[r] * d[k]
    }
  }
  let v = [0.2, 1, 0.3]
  for (let it = 0; it < 40; it++) {
    const w = [0, 1, 2].map(r => c[r * 3] * v[0] + c[r * 3 + 1] * v[1] + c[r * 3 + 2] * v[2])
    const len = Math.hypot(w[0], w[1], w[2])
    if (!len)
      break
    v = w.map(x => x / len)
  }
  return [v[0], v[1], v[2]]
}

interface Rhythm {
  /** The direction of the rhythmic movement (unit). */
  axis: [number, number, number]
  /** The movement along it, slow drift removed, per frame. */
  d: Float32Array
  /** One stroke, in frames. */
  lag: number
}

/** The hips' rhythmic movement in [from, to), or null if there is none to speak of. */
function rhythm(t: HipsTrack, from: number, to: number): Rhythm | null {
  const n = t.frames
  // Take away anything slower than about 3 s (a sway, a slow turn), so the
  // main direction is the stroke's and not the drift's.
  const half = Math.round(t.fps * 1.5)
  const sums = new Float64Array((n + 1) * 3)
  for (let i = 0; i < n; i++) {
    for (let a = 0; a < 3; a++)
      sums[(i + 1) * 3 + a] = sums[i * 3 + a] + t.pos[i * 3 + a]
  }
  const hp: HipsTrack = { fps: t.fps, frames: n, pos: new Float32Array(n * 3), bind: false }
  for (let i = 0; i < n; i++) {
    const lo = Math.max(0, i - half)
    const hi = Math.min(n - 1, i + half)
    for (let a = 0; a < 3; a++)
      hp.pos[i * 3 + a] = t.pos[i * 3 + a] - (sums[(hi + 1) * 3 + a] - sums[lo * 3 + a]) / (hi - lo + 1)
  }
  const m = mean(hp, from, to)
  const axis = mainAxis(hp, from, to, m)
  const raw = new Float32Array(n)
  for (let i = 0; i < n; i++)
    raw[i] = (hp.pos[i * 3] - m[0]) * axis[0] + (hp.pos[i * 3 + 1] - m[1]) * axis[1] + (hp.pos[i * 3 + 2] - m[2]) * axis[2]
  const d = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    let sum = 0
    let k = 0
    for (let j = Math.max(0, i - 2); j <= Math.min(n - 1, i + 2); j++) {
      sum += raw[j]
      k++
    }
    d[i] = sum / k
  }
  const len = to - from
  let energy = 0
  for (let i = from; i < to; i++)
    energy += d[i] * d[i]
  // Under about a thousandth of the hips' height: holding still.
  if (Math.sqrt(energy / len) < 0.01)
    return null

  // The rhythm: past the autocorrelation's first dip, its first peak nearly
  // as high as the best one (two strokes correlate as well as one).
  const maxLag = Math.min(Math.round(t.fps * 3), Math.floor(len / 2))
  const minLag = Math.max(2, Math.round(t.fps * 0.35))
  if (maxLag <= minLag + 2)
    return null
  const r = new Float32Array(maxLag + 2)
  for (let lag = 1; lag <= maxLag + 1; lag++) {
    let num = 0
    let e1 = 0
    let e2 = 0
    for (let i = from; i + lag < to; i++) {
      num += d[i] * d[i + lag]
      e1 += d[i] * d[i]
      e2 += d[i + lag] * d[i + lag]
    }
    r[lag] = num / Math.max(1e-12, Math.sqrt(e1 * e2))
  }
  let trough = 1
  while (trough < maxLag && r[trough + 1] <= r[trough])
    trough++
  let best = -1
  for (let k = Math.max(trough, minLag); k <= maxLag; k++)
    best = Math.max(best, r[k])
  if (best < 0.3 || best - r[trough] < 0.2)
    return null
  let lag = 0
  for (let k = Math.max(trough + 1, minLag); k <= maxLag; k++) {
    if (r[k] >= r[k - 1] && r[k] >= r[k + 1] && r[k] >= best * 0.85) {
      lag = k
      break
    }
  }
  if (!lag)
    return null
  return { axis, d, lag }
}

/** A typical bottom→top (or top→bottom) stretch of `rh` near the middle of [from, to). */
function pickStroke(rh: Rhythm, from: number, to: number): { a: number, b: number } | null {
  const { d, lag } = rh
  // Turning points, at least a third of a stroke apart.
  const win = Math.max(1, Math.floor(lag * 0.3))
  const ext: { i: number, hi: boolean }[] = []
  for (let i = from + 1; i < to - 1; i++) {
    let isMax = true
    let isMin = true
    for (let j = Math.max(from, i - win); j <= Math.min(to - 1, i + win); j++) {
      if (j === i)
        continue
      if (d[j] > d[i])
        isMax = false
      if (d[j] < d[i])
        isMin = false
    }
    if (isMax === isMin)
      continue
    const prev = ext.at(-1)
    if (prev && prev.hi === isMax) {
      // Two of a kind in a row: keep the more extreme.
      if ((isMax && d[i] > d[prev.i]) || (!isMax && d[i] < d[prev.i]))
        prev.i = i
      continue
    }
    ext.push({ i, hi: isMax })
  }
  const segs: { a: number, b: number, amp: number }[] = []
  for (let k = 0; k + 1 < ext.length; k++) {
    const a = ext[k].i
    const b = ext[k + 1].i
    if (b - a < lag * 0.2 || b - a > lag * 0.85)
      continue
    segs.push({ a, b, amp: Math.abs(d[b] - d[a]) })
  }
  if (!segs.length)
    return null
  const amps = segs.map(x => x.amp).sort((x, y) => x - y)
  const median = amps[Math.floor(amps.length / 2)]
  const mid = (from + to) / 2
  let pick = segs[0]
  let score = Infinity
  for (const g of segs) {
    if (g.amp < median * 0.75 || g.amp > median * 1.35)
      continue
    const sc = Math.abs((g.a + g.b) / 2 - mid)
    if (sc < score) {
      score = sc
      pick = g
    }
  }
  return pick
}

function toMap(rh: Rhythm, seg: { a: number, b: number }, fps: number, inDir: [number, number, number]): StrokeMap {
  const { axis, d } = rh
  const toward = axis[0] * inDir[0] + axis[1] * inDir[1] + axis[2] * inDir[2]
  // A larger d is further along `axis`; "in" is further along inDir.
  const inSign = toward >= 0 ? 1 : -1
  const count = seg.b - seg.a + 1
  const times = new Float32Array(count)
  const u = new Float32Array(count)
  const va = d[seg.a] * inSign
  const vb = d[seg.b] * inSign
  const inV = Math.max(va, vb)
  const span = Math.max(1e-9, inV - Math.min(va, vb))
  for (let k = 0; k < count; k++) {
    times[k] = (seg.a + k) / fps
    u[k] = Math.min(1, Math.max(0, (inV - d[seg.a + k] * inSign) / span))
  }
  // Monotonic, so every position has exactly one time.
  const rising = u[count - 1] >= u[0]
  for (let k = 1; k < count; k++)
    u[k] = rising ? Math.max(u[k], u[k - 1]) : Math.min(u[k], u[k - 1])
  return { times, u, period: rh.lag / fps, axis }
}

/**
 * Which way is "in": towards the partner when there is one, else down for
 * motion that is mostly up and down, else backwards for her and forwards
 * for him.
 */
function inDirection(t: HipsTrack, axis: [number, number, number], role: 'f' | 'm' | '?', partner: HipsTrack | null | undefined, from: number, to: number): [number, number, number] {
  if (partner) {
    const pm = mean(partner, Math.min(from, partner.frames - 1))
    const m = mean(t, from, to)
    const d: [number, number, number] = [pm[0] - m[0], pm[1] - m[1], pm[2] - m[2]]
    if (Math.hypot(d[0], d[1], d[2]) > 0.05)
      return d
  }
  if (Math.abs(axis[1]) >= 0.5)
    return [0, -1, 0]
  return [0, 0, role === 'm' ? 1 : -1]
}

/** A short clip's one stroke: from its lowest to its highest point along its main direction. */
function shortLoop(t: HipsTrack): { rh: Rhythm, seg: { a: number, b: number } } | null {
  const n = t.frames
  const first = t.bind ? 1 : 0
  if (n - first < 10)
    return null
  const m = mean(t, first, n)
  const axis = mainAxis(t, first, n, m)
  const d = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    let sum = 0
    let k = 0
    for (let j = Math.max(first, i - 1); j <= Math.min(n - 1, i + 1); j++) {
      sum += (t.pos[j * 3] - m[0]) * axis[0] + (t.pos[j * 3 + 1] - m[1]) * axis[1] + (t.pos[j * 3 + 2] - m[2]) * axis[2]
      k++
    }
    d[i] = sum / k
  }
  let lo = first
  let hi = first
  for (let i = first; i < n; i++) {
    if (d[i] < d[lo])
      lo = i
    if (d[i] > d[hi])
      hi = i
  }
  // Barely moving (under a few thousandths of the hips' height), or the
  // stretch between the two is too short to be a stroke.
  if (d[hi] - d[lo] < 0.04 || Math.abs(hi - lo) < (n - first) * 0.2)
    return null
  return { rh: { axis, d, lag: n - first }, seg: { a: Math.min(lo, hi), b: Math.max(lo, hi) } }
}

/**
 * Find one stroke in the clip: the hips' rhythmic direction of movement, its
 * rhythm, and a typical bottom→top stretch in the middle of the clip. Null
 * when the clip has no steady rhythm (it then just plays).
 *
 * `partner` is the other clip of a pair, when there is one: "in" is the end
 * nearer to them, and when this clip hardly moves (lying back) the partner's
 * rhythm sets the timing, since a pair's clips play in step.
 */
export function findStroke(t: HipsTrack, role: 'f' | 'm' | '?' = '?', partner?: HipsTrack | null): StrokeMap | null {
  const n = t.frames
  if (n < t.fps * 4) {
    // A short loop (1–4 s) is usually one stroke itself: too short to see
    // it repeat, so take its lowest and highest points.
    const loop = shortLoop(t)
    if (loop)
      return toMap(loop.rh, loop.seg, t.fps, inDirection(t, loop.rh.axis, role, partner, 0, n))
    const theirs = partner && partner.frames === n ? shortLoop(partner) : null
    if (theirs) {
      // Their "in" is towards this clip's body.
      const m = mean(t, 0, n)
      const pm = mean(partner!, 0)
      return toMap(theirs.rh, theirs.seg, t.fps, [m[0] - pm[0], m[1] - pm[1], m[2] - pm[2]])
    }
    if (n < t.fps * 1.5)
      return null
  }
  // The first moments are often a change of pose before the loop starts.
  const from = Math.floor(n * 0.1)
  const own = rhythm(t, from, n)
  const seg = own && pickStroke(own, from, n)
  if (own && seg)
    return toMap(own, seg, t.fps, inDirection(t, own.axis, role, partner, from, n))
  // In step with the partner: same length, same rate.
  if (!partner || Math.abs(partner.frames - n) > n * 0.02 || Math.abs(partner.fps - t.fps) > 0.5)
    return null
  const theirs = rhythm(partner, from, Math.min(n, partner.frames))
  const pseg = theirs && pickStroke(theirs, from, Math.min(n, partner.frames))
  if (!theirs || !pseg)
    return null
  // Their "in" is towards this clip's body.
  const m = mean(t, from, n)
  const pm = mean(partner, from)
  return toMap(theirs, pseg, t.fps, [m[0] - pm[0], m[1] - pm[1], m[2] - pm[2]])
}

/** The clip time (seconds) for a stroke position 0–1 (0 = bottom, "in"). */
export function strokeTime(map: StrokeMap, pos: number, flip = false): number {
  const p = Math.min(1, Math.max(0, flip ? 1 - pos : pos))
  const { times, u } = map
  const n = u.length
  if (n === 1)
    return times[0]
  const rising = u[n - 1] >= u[0]
  // Binary search for the stretch holding p.
  let lo = 0
  let hi = n - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if ((u[mid] < p) === rising)
      lo = mid
    else
      hi = mid
  }
  const du = u[hi] - u[lo]
  const f = Math.abs(du) < 1e-9 ? 0 : (p - u[lo]) / du
  return times[lo] + Math.min(1, Math.max(0, f)) * (times[hi] - times[lo])
}
