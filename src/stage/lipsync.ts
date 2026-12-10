/**
 * Lip sync from the sound itself. Fish sends no phoneme timings (playmate
 * asks for raw PCM), so the mouth follows what is playing right now: how loud
 * (how open), and roughly which vowel, from where the energy sits in the
 * spectrum. A vowel's first two resonances (formants) set it: an open "a" has
 * a high first one, "i"/"e" a high second one, "u"/"o" both low.
 */

export interface Mouth { aa: number, ih: number, ou: number, ee: number, oh: number }
export const SHUT: Mouth = Object.freeze({ aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 })
const KEYS = ['aa', 'ih', 'ou', 'ee', 'oh'] as const

/** How open, 0–1, from the loudness (RMS of samples in -1..1). */
export function openness(rms: number): number {
  // Below the gate: breath, the tail of a word. Speech peaks near 0.25.
  const x = (rms - 0.012) / 0.14
  return x <= 0 ? 0 : Math.min(1, x ** 0.7)
}

/** Energy (linear) between two frequencies, from an analyser's dB bins. */
function band(db: Float32Array, binHz: number, lo: number, hi: number): number {
  const a = Math.max(1, Math.floor(lo / binHz))
  const b = Math.min(db.length - 1, Math.ceil(hi / binHz))
  let e = 0
  for (let i = a; i <= b; i++) {
    const v = db[i]
    if (Number.isFinite(v))
      e += 10 ** (v / 10)
  }
  return e
}

/**
 * Each vowel's share, summing to 1, from the spectrum (dB per bin, as
 * AnalyserNode.getFloatFrequencyData gives it; `binHz` = sampleRate / fftSize).
 * Tuned on adult voices; a rough guess by design, it only has to look right.
 */
export function vowels(db: Float32Array, binHz: number): Mouth {
  const low = band(db, binHz, 200, 550) // first formant of u, i, o
  const mid = band(db, binHz, 550, 1100) // first formant of a, o; second of u, o
  const high = band(db, binHz, 1700, 3400) // second formant of i, e
  const total = low + mid + high
  if (total <= 0)
    return { ...SHUT }
  const l = low / total
  const m = mid / total
  const h = high / total
  const raw: Mouth = {
    aa: m * (1 - h) * 1.6,
    oh: Math.min(l, m) * 1.8 * (1 - h),
    ou: l * (1 - m) * (1 - h) * 1.2,
    ee: h * (1 - l * 0.5) * 1.6,
    ih: h * l * 2.2,
  }
  // Sharpen, so one shape leads instead of a grey mix of all five.
  let sum = 0
  for (const k of KEYS) {
    raw[k] = raw[k] ** 2
    sum += raw[k]
  }
  if (sum <= 0)
    return { ...SHUT, aa: 1 }
  for (const k of KEYS)
    raw[k] /= sum
  return raw
}

/**
 * The mouth over time: opens fast, closes a little slower, and changes
 * vowel smoothly, so it doesn't flutter at the frame rate.
 */
export class LipSync {
  private cur: Mouth = { ...SHUT }
  private wave: Float32Array<ArrayBuffer> | null = null
  private spec: Float32Array<ArrayBuffer> | null = null

  /** Read the analyser and step the mouth by `dt` seconds. Null analyser: close. */
  update(an: AnalyserNode | null, dt: number): Mouth {
    let target: Mouth = SHUT
    if (an) {
      if (!this.wave || this.wave.length !== an.fftSize)
        this.wave = new Float32Array(an.fftSize)
      if (!this.spec || this.spec.length !== an.frequencyBinCount)
        this.spec = new Float32Array(an.frequencyBinCount)
      an.getFloatTimeDomainData(this.wave)
      let sum = 0
      for (const v of this.wave)
        sum += v * v
      const open = openness(Math.sqrt(sum / this.wave.length))
      if (open > 0) {
        an.getFloatFrequencyData(this.spec)
        const v = vowels(this.spec, an.context.sampleRate / an.fftSize)
        target = { aa: v.aa * open, ih: v.ih * open, ou: v.ou * open, ee: v.ee * open, oh: v.oh * open }
      }
    }
    return this.step(target, dt)
  }

  /** Move towards `target` by `dt` seconds. */
  step(target: Mouth, dt: number): Mouth {
    for (const k of KEYS) {
      const up = target[k] > this.cur[k]
      // Time constants: opening ~35 ms, closing ~80 ms.
      const tau = up ? 0.035 : 0.08
      const a = 1 - Math.exp(-Math.max(0, dt) / tau)
      this.cur[k] += (target[k] - this.cur[k]) * a
    }
    return this.cur
  }

  reset() {
    this.cur = { ...SHUT }
  }
}
