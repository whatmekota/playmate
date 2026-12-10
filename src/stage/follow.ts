/**
 * Where each axis is right now, from playhound's motion.onAxis stream: every
 * position as it is sent, with how long the device takes to get there. The
 * figure moves over that same time, so her hand lands when the toy does.
 */
export class AxisFollower {
  private moves = new Map<string, { from: number, to: number, t0: number, dur: number }>()
  private lastChange = -Infinity
  /** Direction changes of the stroke, for the speed. */
  private turns: number[] = []
  private lastDir = 0

  /** One position from motion.onAxis (0–1, arriving in `inMs`), at time `now` (ms). */
  push(axis: string, pos: number, inMs: number, now: number) {
    if (!Number.isFinite(pos))
      return
    const p = Math.min(1, Math.max(0, pos))
    const cur = this.value(axis, now)
    const from = cur ?? p
    if (Math.abs(p - from) > 0.004)
      this.lastChange = now
    if (axis === 'L0' && Math.abs(p - from) > 0.02) {
      const dir = Math.sign(p - from)
      if (dir && dir !== this.lastDir) {
        this.turns.push(now)
        this.lastDir = dir
      }
      while (this.turns.length && this.turns[0] < now - 6000)
        this.turns.shift()
    }
    this.moves.set(axis, { from, to: p, t0: now, dur: Math.max(0, Number.isFinite(inMs) ? inMs : 0) })
  }

  /** The axis's position at `now`, or undefined if nothing was ever sent for it. */
  value(axis: string, now: number): number | undefined {
    const m = this.moves.get(axis)
    if (!m)
      return undefined
    if (m.dur <= 0 || now >= m.t0 + m.dur)
      return m.to
    const f = Math.max(0, (now - m.t0) / m.dur)
    return m.from + (m.to - m.from) * f
  }

  /** Every axis seen, at `now`. */
  all(now: number): Record<string, number> {
    const out: Record<string, number> = {}
    for (const k of this.moves.keys())
      out[k] = this.value(k, now)!
    return out
  }

  /** Something moved in the last `ms`. */
  moving(now: number, ms = 1500): boolean {
    return now - this.lastChange < ms
  }

  /** Strokes a minute over the last few seconds (a stroke is down and up). */
  spm(now: number): number {
    const recent = this.turns.filter(t => t > now - 4000)
    if (recent.length < 3 || !this.moving(now, 1200))
      return 0
    const span = (recent.at(-1)! - recent[0]) / 1000
    return span > 0 ? ((recent.length - 1) / 2) / span * 60 : 0
  }

  clear() {
    this.moves.clear()
    this.turns = []
    this.lastDir = 0
    this.lastChange = -Infinity
  }
}
