import type { AxisKey, AxisLimits, DeviceModel } from './axes'
import type { Emu } from './emulator'
import type { FishVoice } from './fish'
import type { LogEntry, Playmate } from './session'
import type { PluginContext } from './types'
import { AXIS_KEYS, axisOnModel, DEVICE_MODELS } from './axes'
import { PREVIEW_CENTRE, previewPose, previewSummary } from './axesPreview'
import { openEmulator, previewTcode } from './emulator'
import { parseVoiceId, searchVoices, voiceInfo } from './fish'
import { logPlan, pinsToEnd } from './logPlan'
import { DEFAULT_MAIN, languageName } from './prompt'
import { scope } from './scope'
import { suggestedVoices } from './voices'
import { PTT_KEYS } from './settings'
import { LOCAL_MODELS } from './stt-local'

/** The panel in the Plugins drawer. Built fresh each time it opens; the session lives on without it. */

type Kid = Node | string | null | undefined | false

function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: Kid[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false)
      continue
    if (k === 'class')
      el.className = String(v)
    else if (k === 'text')
      el.textContent = String(v)
    else if (k === 'value')
      (el as HTMLInputElement).value = String(v)
    else if (k.startsWith('on') && typeof v === 'function')
      el.addEventListener(k.slice(2), v as EventListener)
    else
      el.setAttribute(k, v === true ? '' : String(v))
  }
  for (const k of kids) {
    if (k)
      el.append(k)
  }
  return el
}

const mmss = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function debounce(fn: () => void, ms: number) {
  let t: ReturnType<typeof setTimeout> | null = null
  const run = () => {
    if (t)
      clearTimeout(t)
    t = null
    fn()
  }
  const call = () => {
    if (t)
      clearTimeout(t)
    t = setTimeout(run, ms)
  }
  call.flush = () => {
    if (t)
      run()
  }
  return call
}

/** The host draws a slider's track filled up to `--pct`; set it whenever the value changes. */
function fillRange(el: HTMLInputElement) {
  const min = Number(el.min) || 0
  const max = Number(el.max) || 100
  el.style.setProperty('--pct', `${max > min ? Math.max(0, Math.min(100, ((Number(el.value) - min) / (max - min)) * 100)) : 0}%`)
}

/** How long a button stays asking "Sure?" before it goes back. */
const SURE_MS = 4000

/**
 * A button that asks once more in its own place: the first press turns it
 * into `sure`, a second one within a few seconds does it, and it goes back
 * by itself (or when focus leaves it). `ask` false does it at once.
 * Returns a call that puts it back.
 */
function twoStep(btn: HTMLButtonElement, sure: string, run: () => void, ask: () => boolean = () => true): () => void {
  const text = btn.textContent ?? ''
  let t: ReturnType<typeof setTimeout> | null = null
  const back = () => {
    if (!t)
      return
    clearTimeout(t)
    t = null
    btn.textContent = text
    btn.removeAttribute('data-sure')
  }
  btn.addEventListener('click', () => {
    if (t || !ask()) {
      back()
      run()
      return
    }
    btn.textContent = sure
    btn.setAttribute('data-sure', '')
    t = setTimeout(back, SURE_MS)
  })
  btn.addEventListener('blur', back)
  return back
}

export function mountPanel(el: HTMLElement, pm: Playmate, ctx: PluginContext): () => void {
  const cleanups: (() => void)[] = []
  const root = h('div', { class: 'pm' })
  el.append(root)
  let view: 'chat' | 'prompts' | 'axes' = 'chat'
  let teardownView: (() => void) | null = null

  function show(v: 'chat' | 'prompts' | 'axes') {
    teardownView?.()
    root.replaceChildren()
    view = v
    const toChat = () => show('chat')
    if (v === 'prompts')
      teardownView = promptsView(root, pm, ctx, toChat)
    else if (v === 'axes')
      teardownView = axesView(root, pm, ctx, toChat)
    else
      teardownView = chatView(root, pm, ctx, () => show('prompts'), () => show('axes'))
  }
  show(view)
  cleanups.push(() => teardownView?.())

  return () => {
    for (const c of cleanups) c()
    root.remove()
  }
}

// ─── Chat ───────────────────────────────────────────────────────────────────

/** How a sound tag looks in the log: its own style per kind, ru and en. */
const SFX: [RegExp, string][] = [
  [/стон|moan/i, 'moan'],
  [/шеп|whisper/i, 'whisper'],
  [/рыч|growl|snarl/i, 'growl'],
  [/скул|whimper|whin/i, 'whimper'],
  [/дыш|breath|pant|gasp/i, 'breath'],
  [/смеё|смех|хихик|хохоч|laugh|giggl|chuckl/i, 'laugh'],
  [/мурл|purr/i, 'purr'],
  [/фырк|snort|scoff|huff/i, 'snort'],
  [/вздых|sigh/i, 'sigh'],
]

const SVG = 'http://www.w3.org/2000/svg'
function svg(w: number, hgt: number, ...kids: SVGElement[]): SVGSVGElement {
  const el = document.createElementNS(SVG, 'svg')
  el.setAttribute('width', String(w))
  el.setAttribute('height', String(hgt))
  el.setAttribute('viewBox', `0 0 ${w} ${hgt}`)
  el.setAttribute('aria-hidden', 'true')
  el.append(...kids)
  return el
}
function svgEl(tag: string, attrs: Record<string, string | number>): SVGElement {
  const el = document.createElementNS(SVG, tag)
  for (const [k, v] of Object.entries(attrs))
    el.setAttribute(k, String(v))
  return el
}

/** A stroke shape drawn small: two cycles of it. */
function shapeIcon(shape: string): SVGSVGElement {
  const w = 22
  const hgt = 10
  const pts: string[] = []
  for (let x = 0; x <= w; x++) {
    const ph = (x / w) * 2 % 1
    let v: number
    if (shape === 'sharp')
      v = 1 - Math.abs(2 * ph - 1)
    else if (shape === 'saw')
      v = ph < 0.75 ? ph / 0.75 : 1 - ((ph - 0.75) / 0.25) ** 2 * (3 - 2 * (ph - 0.75) / 0.25)
    else if (shape === 'pulse')
      v = ph < 0.18 ? 1 - ph / 0.18 * 0.1 : ph < 0.5 ? 0.9 - (ph - 0.18) / 0.32 * 0.9 : 0
    else if (shape === 'ease') {
      const tri = 1 - Math.abs(2 * ph - 1)
      v = tri < 0.5 ? 2 * tri * tri : 1 - 2 * (1 - tri) ** 2
    }
    else
      v = (1 - Math.cos(Math.PI * 2 * ph)) / 2
    pts.push(`${x},${(1.5 + (1 - v) * (hgt - 3)).toFixed(1)}`)
  }
  return svg(w, hgt, svgEl('polyline', { 'points': pts.join(' '), 'fill': 'none', 'stroke': 'currentColor', 'stroke-width': 1.4, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }))
}

/** Where on the shaft the stroke sits: a little track with a dot. */
function posIcon(frac: number): SVGSVGElement {
  const y = 1.5 + (1 - frac) * 9
  return svg(6, 12,
    svgEl('rect', { x: 2.25, y: 0.5, width: 1.5, height: 11, rx: 0.75, fill: 'currentColor', opacity: 0.3 }),
    svgEl('circle', { cx: 3, cy: y.toFixed(1), r: 2.4, fill: 'currentColor' }),
  )
}

/** Stroke length as a small bar. */
function depthBar(pct: number): HTMLElement {
  const bar = h('span', { class: 'pm-mv-bar' })
  bar.append(h('i', {}))
  ;(bar.firstChild as HTMLElement).style.width = `${Math.max(4, Math.min(100, pct))}%`
  return bar
}

/**
 * A movement tag as a little picture of what it does: speed with a depth bar,
 * a position dot, a stroke shape, edge and stop. Hotter the closer the speed
 * is to her top speed.
 */
function moveEl(label: string, held: 'lost' | 'video' | null, top: number): HTMLElement {
  const lost = !!held
  const v = label.toLowerCase().trim()
  const el = h('span', { class: 'pm-mv', title: label })
  if (held) {
    el.dataset.lost = held
    el.title = held === 'video'
      ? `${label}: not applied, the video's script drives the device`
      : `${label}: not applied, no control of the device`
  }
  const num = (re: RegExp) => {
    const m = v.match(re)
    return m ? Number(m[1]) : Number.NaN
  }
  const heatOf = (spm: number) => {
    if (!Number.isFinite(spm))
      return
    const f = spm / (top || 1)
    el.dataset.heat = f >= 0.7 ? 'hot' : f >= 0.4 ? 'warm' : 'cool'
  }
  let m: RegExpMatchArray | null
  if ((m = v.match(/^move\s*[:=]?\s*(\d+)%?[\s,]+(\d+)/))) {
    const spm = Number(m[1])
    const depth = Number(m[2])
    heatOf(spm)
    el.append(h('b', { text: String(spm) }), h('small', { text: '/min' }), depthBar(depth))
    if (!lost)
      el.title = `Speed ${spm}/min, depth ${depth}%`
  }
  else if (Number.isFinite(num(/^speed\s*[:=]?\s*(\d+)/))) {
    const spm = num(/^speed\s*[:=]?\s*(\d+)/)
    heatOf(spm)
    el.append(h('b', { text: String(spm) }), h('small', { text: '/min' }))
    if (!lost)
      el.title = `Speed ${spm}/min`
  }
  else if (Number.isFinite(num(/^depth\s*[:=]?\s*(\d+)/))) {
    const depth = num(/^depth\s*[:=]?\s*(\d+)/)
    el.append(h('small', { text: 'depth' }), depthBar(depth))
    if (!lost)
      el.title = `Depth ${depth}%`
  }
  else if ((m = v.match(/^pos\s*[:=]?\s*(low|bottom|mid|middle|high|top|\d+)/))) {
    const word = m[1]
    const frac = /low|bottom/.test(word) ? 0.1 : /mid/.test(word) ? 0.5 : /high|top/.test(word) ? 0.9 : Math.max(0, Math.min(1, Number(word) / 100))
    el.append(posIcon(frac), h('small', { text: /^\d/.test(word) ? `${word}%` : word.replace('bottom', 'low').replace('middle', 'mid').replace('top', 'high') }))
    if (!lost)
      el.title = `Position: ${word}`
  }
  else if ((m = v.match(/^shape\s*[:=]?\s*(sine|ease|pulse|saw|sharp)/))) {
    el.append(shapeIcon(m[1]), h('small', { text: m[1] }))
    if (!lost)
      el.title = `Stroke shape: ${m[1]}`
  }
  else if (/^edge/.test(v)) {
    el.dataset.kind = 'edge'
    el.append(svg(8, 9, svgEl('rect', { x: 0.5, y: 0.5, width: 2.4, height: 8, rx: 0.8, fill: 'currentColor' }), svgEl('rect', { x: 5.1, y: 0.5, width: 2.4, height: 8, rx: 0.8, fill: 'currentColor' })), h('small', { text: 'edge' }))
    if (!lost)
      el.title = 'Edge: a sudden stop, then holding still'
  }
  else if ((m = v.match(/^(?:more|extend|longer|prolong)\s*[:=]?\s*(\d+)?/))) {
    const min = m[1] ?? '10'
    el.dataset.kind = 'more'
    el.append(h('b', { text: `+${min}` }), h('small', { text: 'min' }))
    if (!lost)
      el.title = `Session made ${min} min longer`
  }
  else if ((m = v.match(/^(?:play|video|pick)\b\s*(.*)$/))) {
    el.dataset.kind = 'play'
    const q = m[1].trim() || 'something'
    el.append(h('b', { text: '▶' }), h('small', { text: q.length > 28 ? `${q.slice(0, 27)}…` : q }))
    if (!lost)
      el.title = `Puts on: ${q}`
  }
  else if (/^stop/.test(v)) {
    el.dataset.kind = 'stop'
    el.append(svg(8, 8, svgEl('rect', { x: 0.5, y: 0.5, width: 7, height: 7, rx: 1.2, fill: 'currentColor' })), h('small', { text: 'stop' }))
    if (!lost)
      el.title = 'Stop: holding still'
  }
  else {
    el.append(h('small', { text: label }))
  }
  return el
}

/** Text said in the heat of it: word by word, so each word can twitch on its own. */
function heatEl(text: string, heat: 'hot' | 'held'): HTMLElement {
  const el = h('span', { 'class': 'pm-heat', 'data-heat': heat })
  text.split(/(\s+)/).forEach((w, i) => {
    if (!w.trim()) {
      el.append(w)
      return
    }
    const s = document.createElement('span')
    s.textContent = w
    s.style.setProperty('--i', String(i))
    el.append(s)
  })
  return el
}

function sfxEl(label: string): HTMLElement {
  const fx = SFX.find(([re]) => re.test(label))?.[1] ?? 'other'
  const el = h('span', { 'class': 'pm-sfx', 'data-fx': fx, 'title': 'Performed by the voice' })
  // One span per letter, so the wavy kinds can move letter by letter.
  ;[...label].forEach((ch, i) => {
    const s = document.createElement('span')
    s.textContent = ch
    s.style.setProperty('--i', String(i))
    el.append(s)
  })
  return el
}

function chatView(root: HTMLElement, pm: Playmate, ctx: PluginContext, toPrompts: () => void, toAxes: () => void): () => void {
  const startBtn = h('button', { class: 'pm-btn pm-primary', type: 'button' })
  const retakeBtn = h('button', { class: 'pm-btn', type: 'button', text: 'Take back', title: 'Something else took the stroke generator; take it back' })
  const charSel = h('select', { 'class': 'pm-sel pm-grow', 'aria-label': 'Character' })
  const leadBox = h('input', { type: 'checkbox' })
  const lead = h('label', { class: 'pm-switch', title: 'It runs the session by itself' }, leadBox, 'Lead')

  const dot = () => h('span', { class: 'pm-dot' })
  const brainDot = dot()
  const brainText = h('span')
  const brainSt = h('span', { class: 'pm-st' }, brainDot, brainText)
  const voiceDot = dot()
  const voiceText = h('span')
  const voiceSt = h('span', { class: 'pm-st' }, voiceDot, voiceText)
  const devDot = dot()
  const devText = h('span')
  const clock = h('span', { class: 'pm-clock' })
  const status = h('div', { class: 'pm-status' }, brainSt, voiceSt, h('span', { class: 'pm-st' }, devDot, devText), h('span', { class: 'pm-grow' }), clock)

  const meter = (label: string) => {
    const val = h('b')
    const bar = h('i')
    return { el: h('div', { class: 'pm-meter' }, h('div', { class: 'pm-meter-top' }, h('span', { text: label }), val), h('div', { class: 'pm-bar' }, bar)), val, bar }
  }
  const speed = meter('Speed')
  const depth = meter('Depth')
  const motionNote = h('div', { class: 'pm-motion-note' })
  const live = scope(pm, ctx)
  const motion = h('div', { class: 'pm-motion' }, live.el, speed.el, depth.el, motionNote)
  // Her own volume (the setting "Her volume"; her voice only).
  const volRange = h('input', { 'class': 'pm-vol-range', 'type': 'range', 'min': '0', 'max': '150', 'step': '5', 'aria-label': 'Her volume' })
  const volText = h('span', { class: 'pm-vol-val' })
  const volRow = h('label', { class: 'pm-row pm-vol', title: 'Her volume: her voice only, the video keeps its own' },
    svg(14, 14,
      svgEl('path', { 'd': 'M2 5.5h2.4L8 2.6v10.8L4.4 10.5H2z', 'fill': 'none', 'stroke': 'currentColor', 'stroke-width': 1.3, 'stroke-linejoin': 'round' }),
      svgEl('path', { 'd': 'M10.4 5.4a3.4 3.4 0 0 1 0 5.2M12.2 3.6a6 6 0 0 1 0 8.8', 'fill': 'none', 'stroke': 'currentColor', 'stroke-width': 1.3, 'stroke-linecap': 'round' }),
    ),
    volRange,
    volText,
  )
  const showVolume = () => {
    const pct = Number(ctx.settings.get('voiceVolume') ?? 100)
    const v = Number.isFinite(pct) ? pct : 100
    if (document.activeElement !== volRange)
      volRange.value = String(v)
    fillRange(volRange)
    volText.textContent = `${Math.round(Number(volRange.value))}%`
    volRow.hidden = ctx.settings.get('voiceOn') === false
  }
  volRange.addEventListener('input', () => {
    volText.textContent = `${volRange.value}%`
    fillRange(volRange)
    ctx.settings.set('voiceVolume', Number(volRange.value))
  })
  showVolume()

  const log = h('div', { 'class': 'pm-log', 'role': 'log', 'aria-live': 'polite' })
  const input = h('input', { 'class': 'pm-in', 'type': 'text', 'placeholder': 'Say something…', 'aria-label': 'Message' })
  const sendBtn = h('button', { class: 'pm-btn', type: 'button', text: 'Send' })
  const micBtn = h('button', { 'class': 'pm-btn pm-mic', 'type': 'button', 'aria-label': 'Hold to talk' })
  micBtn.append(svg(14, 14,
    svgEl('rect', { 'x': 4.5, 'y': 1, 'width': 5, 'height': 8, 'rx': 2.5, 'fill': 'none', 'stroke': 'currentColor', 'stroke-width': 1.4 }),
    svgEl('path', { 'd': 'M2.5 6.5a4.5 4.5 0 0 0 9 0M7 11v2', 'fill': 'none', 'stroke': 'currentColor', 'stroke-width': 1.4, 'stroke-linecap': 'round' }),
  ))
  const camBtn = h('button', { 'class': 'pm-btn pm-mic', 'type': 'button', 'aria-label': 'Show her the video', 'title': 'Show her the video now (with what you typed, if anything)' })
  camBtn.append(svg(15, 14,
    svgEl('rect', { 'x': 1, 'y': 3.5, 'width': 13, 'height': 9, 'rx': 2, 'fill': 'none', 'stroke': 'currentColor', 'stroke-width': 1.4 }),
    svgEl('path', { 'd': 'M5 3.5l1-2h3l1 2', 'fill': 'none', 'stroke': 'currentColor', 'stroke-width': 1.4, 'stroke-linejoin': 'round' }),
    svgEl('circle', { 'cx': 7.5, 'cy': 8, 'r': 2.3, 'fill': 'none', 'stroke': 'currentColor', 'stroke-width': 1.4 }),
  ))
  /** What push-to-talk is doing, or why it can't, above the text box. */
  const earsLine = h('div', { class: 'pm-ears' })
  const promptsLink = h('button', { class: 'pm-link', type: 'button', text: 'Prompts' })
  const axesLink = h('button', { class: 'pm-link', type: 'button', text: 'Axes' })
  const pageLink = h('button', { class: 'pm-link', type: 'button', text: 'See her', title: 'Her page: a 3D model that moves with the stroke and talks with her voice', onclick: () => ctx.ui.openPage() })
  const settingsLink = h('button', { class: 'pm-link', type: 'button', text: 'Settings' })
  const clearLink = h('button', { class: 'pm-link', type: 'button', text: 'Clear log' })
  const saveAudio = h('button', { class: 'pm-link', type: 'button', text: 'Save audio', title: 'The last two minutes of her voice exactly as Fish sent it, as a WAV file' })

  // Why the extra axes can or can't move; opens the Axes view.
  const axesNote = h('button', { class: 'pm-axes-note', type: 'button' })
  axesNote.addEventListener('click', toAxes)

  const wrap = h('div', { class: 'pm-view' },
    h('div', { class: 'pm-row' }, startBtn, retakeBtn, charSel, lead),
    status,
    axesNote,
    volRow,
    motion,
    log,
    earsLine,
    h('div', { class: 'pm-row' }, input, camBtn, micBtn, sendBtn),
    h('div', { class: 'pm-row pm-foot' }, promptsLink, axesLink, pageLink, settingsLink, h('span', { class: 'pm-grow' }), saveAudio, clearLink),
  )
  root.append(wrap)

  startBtn.addEventListener('click', () => (pm.running ? pm.stop() : pm.start()))
  retakeBtn.addEventListener('click', () => pm.start())
  leadBox.addEventListener('change', () => pm.setLead(leadBox.checked))
  charSel.addEventListener('change', () => pm.selectChar(charSel.value))
  promptsLink.addEventListener('click', toPrompts)
  axesLink.addEventListener('click', toAxes)
  settingsLink.addEventListener('click', () => ctx.ui.openSettings())
  clearLink.addEventListener('click', () => pm.clearLog())
  saveAudio.addEventListener('click', () => {
    const blob = pm.speaker.savedAudio()
    if (!blob) {
      ctx.ui.toast('Nothing to save yet', { detail: 'Her voice is kept once she has spoken.' })
      return
    }
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `playmate-voice-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}.wav`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  })
  const send = () => {
    const t = input.value
    input.value = ''
    pm.send(t)
  }
  sendBtn.addEventListener('click', send)
  camBtn.addEventListener('click', () => {
    if (pm.showFrame(input.value))
      input.value = ''
  })

  // ─── Push-to-talk ─────────────────────────────────────────────────────────
  const ears = pm.ears
  const localModel = () => pm.settings().sttLocalModel
  const needsInstall = () => pm.settings().sttEngine === 'local' && !ears.localInstalled[localModel()]
  if (pm.settings().sttEngine === 'local')
    void ears.checkLocal(localModel())
  micBtn.addEventListener('pointerdown', (e) => {
    if (e.button !== 0)
      return
    if (needsInstall()) {
      if (ears.install)
        ears.cancelInstall()
      else
        void ears.installLocal(localModel())
      return
    }
    micBtn.setPointerCapture(e.pointerId)
    void ears.down()
  })
  const micUp = () => void ears.up()
  micBtn.addEventListener('pointerup', micUp)
  micBtn.addEventListener('pointercancel', micUp)
  micBtn.addEventListener('lostpointercapture', micUp)

  // The key: held anywhere in the window, except while typing in a box.
  const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(?:input|textarea|select)$/i.test(t.tagName))
  let keyHeld = false
  const onKeyDown = (e: KeyboardEvent) => {
    const s = pm.settings()
    if (s.sttEngine === 'off' || e.code !== s.pttKey || typing(e.target) || e.ctrlKey && e.code !== 'ControlRight' || e.metaKey)
      return
    // Ours: keep playhound's own shortcuts off this key.
    e.preventDefault()
    e.stopImmediatePropagation()
    if (e.repeat || keyHeld || needsInstall())
      return
    keyHeld = true
    void ears.down()
  }
  const onKeyUp = (e: KeyboardEvent) => {
    if (!keyHeld || e.code !== pm.settings().pttKey)
      return
    e.preventDefault()
    e.stopImmediatePropagation()
    keyHeld = false
    void ears.up()
  }
  // Letting go of the window counts as letting go of the key.
  const onBlur = () => {
    if (keyHeld) {
      keyHeld = false
      void ears.up()
    }
  }
  window.addEventListener('keydown', onKeyDown, true)
  window.addEventListener('keyup', onKeyUp, true)
  window.addEventListener('blur', onBlur)

  function renderEars() {
    const s = pm.settings()
    const keyName = PTT_KEYS.find(k => k.value === s.pttKey)?.label ?? s.pttKey
    micBtn.style.display = s.sttEngine === 'off' ? 'none' : ''
    camBtn.style.display = pm.visionOn() && ctx.player.state().title ? '' : 'none'
    micBtn.dataset.state = ears.install ? 'installing' : ears.state
    let line = ''
    let tone = ''
    if (s.sttEngine === 'off') {
      line = ''
    }
    else if (ears.install) {
      line = `Installing whisper… ${Math.round(ears.install.fraction * 100)}% · ${ears.install.text} (click the mic to cancel)`
      tone = 'busy'
    }
    else if (needsInstall()) {
      const m = LOCAL_MODELS.find(x => x.id === localModel())
      line = `Whisper isn't installed here yet. Click the mic to download ${m ? `${m.label}` : 'it'}.`
      tone = 'warn'
    }
    else if (ears.state === 'recording' || ears.state === 'opening') {
      line = 'Listening… let go to send'
      tone = 'rec'
    }
    else if (ears.state === 'transcribing') {
      line = 'Hearing you…'
      tone = 'busy'
    }
    else if (ears.error) {
      line = ears.error
      tone = 'bad'
    }
    else if (!ears.enabled) {
      line = 'Speech recognition isn\'t set up; see Settings.'
      tone = 'warn'
    }
    else {
      line = `Hold ${keyName} or the mic to talk`
    }
    earsLine.textContent = line
    earsLine.dataset.tone = tone
    micBtn.title = needsInstall() ? 'Install whisper on this PC' : `Hold to talk (or hold ${keyName})`
  }
  renderEars()
  const offEars = ears.onChange(renderEars)
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault()
      send()
    }
  })

  let charSig = ''
  function renderChars() {
    const cur = pm.character().id
    const sig = `${cur}|${pm.chars.map(c => `${c.id}:${c.name}`).join(',')}`
    if (sig === charSig)
      return
    charSig = sig
    charSel.replaceChildren(...pm.chars.map(c => h('option', { value: c.id, text: c.name || c.id })))
    charSel.value = cur
  }

  function renderStatus() {
    const s = pm.settings()
    startBtn.textContent = pm.running ? 'Stop' : 'Start'
    startBtn.classList.toggle('pm-primary', !pm.running)
    retakeBtn.style.display = pm.motionLost ? '' : 'none'
    leadBox.checked = s.lead
    clock.textContent = pm.running ? `${mmss(Date.now() - pm.startedAt)} / ${pm.sessionMin()}:00` : ''
    renderChars()

    const b = pm.brainState === 'error' ? ['bad', 'brain error'] : pm.brainState === 'thinking' ? ['busy', 'thinking'] : pm.speaking ? ['busy', 'speaking'] : [pm.running ? 'ok' : '', s.brainKind === 'api' ? 'API' : 'local']
    brainDot.dataset.s = b[0]
    brainText.textContent = b[1]
    brainSt.title = pm.brainError || ''
    const v = ({
      off: ['', 'voice off'],
      unknown: ['', 'voice'],
      checking: ['busy', 'voice…'],
      ok: ['ok', pm.voiceTitle ? `voice: ${pm.voiceTitle}` : 'voice'],
      down: ['bad', 'voice down'],
      token: ['bad', 'voice: bad key'],
      nokey: ['warn', 'voice: no key'],
      novoice: ['warn', 'voice: none set'],
      badvoice: ['bad', 'voice: not found'],
    } as Record<string, string[]>)[pm.voiceState]
    voiceDot.dataset.s = v[0]
    voiceText.textContent = v[1]
    voiceSt.title = v[1]
    const r = ctx.motion.readout()
    const d = pm.safeHold ? ['warn', 'safe word'] : pm.motionLost ? ['warn', 'motion lost'] : !r.device ? ['', 'no device'] : pm.control?.active ? ['ok', 'device'] : ['', 'device idle']
    devDot.dataset.s = d[0]
    devText.textContent = d[1]
    const note = pm.axisNote()
    axesNote.style.display = note ? '' : 'none'
    axesNote.textContent = note?.text ?? ''
    axesNote.dataset.s = note?.ok ? 'ok' : 'warn'

    const lim = pm.limits()
    const m = pm.motion
    const edging = pm.edgeUntil > Date.now()
    const still = edging || pm.safeHold
    speed.val.textContent = pm.safeHold ? 'stopped' : edging ? 'edge' : `${m.spm}/min`
    speed.bar.style.width = `${lim.maxSpm && !still ? Math.min(100, (m.spm / lim.maxSpm) * 100) : 0}%`
    depth.val.textContent = `${m.depth}%`
    depth.bar.style.width = `${m.depth}%`
    motionNote.textContent = pm.safeHold
      ? 'stopped by the safe word; talk to carry on'
      : edging
        ? `holding still ${Math.ceil((pm.edgeUntil - Date.now()) / 1000)} s, then back to ${m.spm}/min`
        : `pos ${m.pos}% · ${m.shape} · max ${lim.maxSpm}/min · device ${Math.round(r.spm)}/min`
    camBtn.style.display = pm.visionOn() && ctx.player.state().title ? '' : 'none'
    // Her video's script has the device: show that instead.
    if (pm.videoPlaying()) {
      const sc = ctx.player.script?.() ?? null
      if (sc) {
        speed.val.textContent = `${sc.spm}/min`
        speed.bar.style.width = `${Math.round(sc.level * 100)}%`
      }
      const next = sc?.next ? ` · ${sc.next.kind === 'harder' ? 'harder' : 'easier'} in ${sc.next.inS} s` : ''
      motionNote.textContent = `▶ ${pm.currentVideoTitle()} · the script drives${next}`
    }
  }

  /** A line of the log on screen: how many of its entry's parts are drawn, and the heat her words had reached by then. */
  interface Row { el: HTMLElement, n: number, heat: 'hot' | 'held' | null }
  const rows = new Map<number, Row>()
  let emptyEl: HTMLElement | null = null

  function renderLog() {
    const entries = pm.log
    if (!entries.length) {
      rows.clear()
      const text = `Press Start, or just type to ${pm.character().name || 'your partner'}. Lead mode lets it run the session.`
      if (!emptyEl || emptyEl.parentNode !== log) {
        emptyEl = h('div', { class: 'pm-empty' })
        log.replaceChildren(emptyEl)
      }
      if (emptyEl.textContent !== text)
        emptyEl.textContent = text
      return
    }
    // Measured before anything changes: at the end it stays at the end, scrolled up it stays put.
    const nearEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 40
    if (emptyEl) {
      emptyEl.remove()
      emptyEl = null
    }
    const shown = new Map<number, number>()
    for (const [id, row] of rows)
      shown.set(id, row.n)
    const plan = logPlan(shown, entries)
    for (const id of plan.drop) {
      rows.get(id)?.el.remove()
      rows.delete(id)
    }
    const redo = new Set(plan.redo)
    const grow = new Set(plan.grow)
    let saidNow = false
    // Lines only ever join at the end or leave, so this walks the log's own children in step.
    let at = log.firstElementChild
    for (const e of entries) {
      let row = rows.get(e.id)
      if (!row || redo.has(e.id)) {
        const fresh: Row = { el: h('div', { 'class': 'pm-msg', 'data-who': e.who }), n: 0, heat: null }
        addParts(fresh, e)
        if (row)
          row.el.replaceWith(fresh.el)
        else if (e.who === 'you')
          saidNow = true
        if (at === row?.el)
          at = fresh.el
        row = fresh
        rows.set(e.id, row)
      }
      else if (grow.has(e.id)) {
        addParts(row, e)
      }
      row.el.toggleAttribute('data-error', !!e.error)
      row.el.toggleAttribute('data-old', !!e.old)
      row.el.toggleAttribute('data-pending', !!e.pending)
      if (at === row.el)
        at = at.nextElementSibling
      else
        log.insertBefore(row.el, at)
    }
    if (pinsToEnd(nearEnd, saidNow))
      log.scrollTop = log.scrollHeight
  }

  /** Draw the entry's parts that the line doesn't have yet, after the ones it has. */
  function addParts(row: Row, e: LogEntry) {
    const div = row.el
    // Her words take on the heat of the stroke she set: pale and glowing,
    // twitching, past 70% of her top speed; ghostly while she holds an edge.
    const top = pm.limits().maxSpm || 1
    for (const p of e.parts.slice(row.n)) {
      if (p.t === 'chip' && p.kind === 'move') {
        const v = p.v.toLowerCase()
        const n = Number((v.match(/^(?:move|speed)\s*[:=]?\s*(\d+)/) ?? [])[1])
        if (/^edge/.test(v))
          row.heat = 'held'
        else if (/^stop/.test(v))
          row.heat = null
        else if (Number.isFinite(n))
          row.heat = n >= top * 0.7 ? 'hot' : null
      }
      if (p.t === 'chip' && p.kind === 'sound') {
        div.append(sfxEl(p.v), ' ')
      }
      else if (p.t === 'chip' && (p.kind === 'move' || p.kind === 'lost' || p.kind === 'video')) {
        div.append(moveEl(p.v, p.kind === 'move' ? null : p.kind, top), ' ')
      }
      else if (p.t !== 'chip' && row.heat && e.who !== 'you') {
        div.append(heatEl(p.v, row.heat), ' ')
      }
      else if (p.t === 'chip') {
        const title = p.kind === 'lost' ? 'Not applied: no control of the device' : p.kind === 'unknown' ? 'Not a known tag; dropped' : p.kind === 'sound' ? 'Performed by the voice' : ''
        div.append(h('span', { 'class': 'pm-chip', 'data-k': p.kind, 'text': p.v, 'title': title }), ' ')
      }
      else {
        div.append(`${p.v} `)
      }
    }
    row.n = e.parts.length
  }

  const render = () => {
    renderStatus()
    renderLog()
    renderEars()
  }
  render()
  const off = pm.onChange(render)
  // Dragging her volume changes a setting many times a second: that alone
  // needn't draw the log again.
  const sansVolume = (v: Record<string, unknown>) => JSON.stringify({ ...v, voiceVolume: 0 })
  let lastSettings = sansVolume(ctx.settings.all())
  const offSettings = ctx.settings.onChange((v) => {
    showVolume()
    const sig = sansVolume(v)
    if (sig === lastSettings)
      return
    lastSettings = sig
    render()
  })
  const timer = setInterval(renderStatus, 500)
  requestAnimationFrame(() => {
    log.scrollTop = log.scrollHeight
  })
  return () => {
    off()
    offSettings()
    offEars()
    window.removeEventListener('keydown', onKeyDown, true)
    window.removeEventListener('keyup', onKeyUp, true)
    window.removeEventListener('blur', onBlur)
    if (keyHeld)
      void ears.up()
    clearInterval(timer)
    live.stop()
  }
}

// ─── Prompts ────────────────────────────────────────────────────────────────

function promptsView(root: HTMLElement, pm: Playmate, ctx: PluginContext, toChat: () => void): () => void {
  let editId = pm.character().id
  const fishCfg = () => {
    const s = pm.settings()
    return { key: s.fishKey.trim(), model: s.fishModel }
  }

  // Main prompt
  const mainArea = h('textarea', { 'class': 'pm-ta', 'rows': 9, 'spellcheck': 'false', 'aria-label': 'Main prompt' })
  mainArea.value = pm.mainPrompt()
  const mainReset = h('button', { class: 'pm-link', type: 'button', text: 'Reset to default' })
  const saveMain = debounce(() => pm.setMain(mainArea.value), 600)
  mainArea.addEventListener('input', saveMain)
  mainArea.addEventListener('blur', () => saveMain.flush())
  // Only asked when there is something of the user's to lose.
  const mainBack = twoStep(mainReset, 'Sure? Reset', () => {
    pm.resetMain()
    mainArea.value = DEFAULT_MAIN
  }, () => pm.main !== null)

  // Character
  const charSel = h('select', { 'class': 'pm-sel pm-grow', 'aria-label': 'Character to edit' })
  const newBtn = h('button', { class: 'pm-btn pm-sm', type: 'button', text: 'New' })
  const delBtn = h('button', { class: 'pm-btn pm-sm pm-danger', type: 'button', text: 'Delete' })
  const useBtn = h('button', { class: 'pm-btn pm-sm', type: 'button', text: 'Use' })
  const nameIn = h('input', { 'class': 'pm-in', 'type': 'text', 'aria-label': 'Name' })
  // A plain list (a typed box with suggestions only offered what matched what was already in it).
  const LANG_CODES = ['en', 'ru', 'uk', 'de', 'fr', 'es', 'it', 'pt', 'pl', 'ja', 'ko', 'zh']
  const langIn = h('select', { 'class': 'pm-sel', 'aria-label': 'Language' })
  const fillLangs = (cur: string) => {
    langIn.replaceChildren(
      h('option', { value: '', text: `Same as Settings (${languageName(pm.settings().language || 'en')})` }),
      ...LANG_CODES.map(c => h('option', { value: c, text: `${languageName(c)} (${c})` })),
      ...(cur && !LANG_CODES.includes(cur) ? [h('option', { value: cur, text: cur })] : []),
    )
    langIn.value = cur
  }
  const voiceIn = h('input', { 'class': 'pm-in', 'type': 'text', 'placeholder': 'Voice id or fish.audio/m/… link', 'aria-label': 'Voice' })
  const suggested = h('div', { class: 'pm-row pm-suggest' })
  const voiceNote = h('div', { class: 'pm-note' })
  const promptArea = h('textarea', { 'class': 'pm-ta', 'rows': 12, 'spellcheck': 'false', 'aria-label': 'Character prompt' })
  const charReset = h('button', { class: 'pm-link', type: 'button', text: 'Reset this character' })

  // Voice search
  const q = h('input', { 'class': 'pm-in', 'type': 'search', 'placeholder': 'Search the Fish voice library', 'aria-label': 'Search voices' })
  const onlyLang = h('input', { type: 'checkbox', checked: true })
  const onlyLangLabel = h('label', { class: 'pm-switch' }, onlyLang, h('span'))
  const searchBtn = h('button', { class: 'pm-btn pm-sm', type: 'button', text: 'Search' })
  const results = h('div', { class: 'pm-results' })

  const wrap = h('div', { class: 'pm-view pm-scroll' },
    h('div', { class: 'pm-row' }, h('button', { class: 'pm-link', type: 'button', text: '← Back', onclick: toChat }), h('span', { class: 'pm-title pm-grow', text: 'Prompts' }), h('button', { class: 'pm-link', type: 'button', text: 'Settings', onclick: () => ctx.ui.openSettings() })),
    h('div', { class: 'pm-sec' },
      h('div', { class: 'pm-row' }, h('span', { class: 'pm-label pm-grow', text: 'Main prompt' }), mainReset),
      h('div', { class: 'pm-note', text: 'Who it is in general, tone, consent. Every character gets it.' }),
      mainArea,
    ),
    h('div', { class: 'pm-sec' },
      h('div', { class: 'pm-row' }, h('span', { class: 'pm-label', text: 'Character' }), charSel),
      h('div', { class: 'pm-row' }, h('span', { class: 'pm-grow' }), useBtn, newBtn, delBtn),
      h('label', { class: 'pm-field' }, h('span', { text: 'Name' }), nameIn),
      h('label', { class: 'pm-field' }, h('span', { text: 'Language' }), langIn),
      h('label', { class: 'pm-field' }, h('span', { text: 'Voice' }), voiceIn),
      voiceNote,
      suggested,
      h('div', { class: 'pm-row' }, q, searchBtn),
      h('div', { class: 'pm-row' }, onlyLangLabel),
      results,
      h('div', { class: 'pm-row' }, h('span', { class: 'pm-label pm-grow', text: 'Personality and style' }), charReset),
      promptArea,
    ),
  )
  root.append(wrap)

  const editing = () => pm.chars.find(c => c.id === editId) ?? pm.chars[0]
  const effLang = () => editing().language.trim() || pm.settings().language || 'en'

  /** One-click voices for the character's language. */
  function fillSuggested() {
    const list = suggestedVoices(effLang())
    suggested.style.display = list.length ? '' : 'none'
    suggested.replaceChildren(
      h('span', { class: 'pm-note', text: 'Suggested:' }),
      ...list.map((v) => {
        const b = h('button', { 'class': 'pm-vchip', 'type': 'button', 'title': v.note, 'aria-pressed': String(v.id === editing().voice) })
        b.append(h('span', { text: v.title }))
        b.addEventListener('click', () => {
          voiceIn.value = v.id
          pm.updateChar(editId, { voice: v.id })
          fillSuggested()
          void checkVoice()
        })
        return b
      }),
    )
  }

  function fill() {
    const c = editing()
    editId = c.id
    // A "Sure?" asked about one character isn't an answer about the next.
    delBack()
    resetBack()
    charSel.replaceChildren(...pm.chars.map(x => h('option', { value: x.id, text: `${x.name || x.id}${x.id === pm.character().id ? ' (in use)' : ''}` })))
    charSel.value = c.id
    nameIn.value = c.name
    fillLangs(c.language)
    voiceIn.value = c.voice
    promptArea.value = c.prompt
    const isDefault = pm.isDefaultChar(c.id)
    delBtn.style.display = isDefault ? 'none' : ''
    charReset.style.display = isDefault ? '' : 'none'
    useBtn.style.display = c.id === pm.character().id ? 'none' : ''
    ;(onlyLangLabel.lastChild as HTMLElement).textContent = `Only ${languageName(effLang())} voices`
    results.replaceChildren()
    fillSuggested()
    void checkVoice()
  }

  let voiceCheck = 0
  async function checkVoice() {
    const n = ++voiceCheck
    const raw = voiceIn.value.trim()
    const id = parseVoiceId(raw)
    if (!raw) {
      voiceNote.textContent = pm.settings().defaultVoice ? 'Uses the fallback voice from Settings.' : 'No voice: it will show text only.'
      return
    }
    if (!id) {
      voiceNote.textContent = 'That is not a voice id or a fish.audio/m/… link.'
      return
    }
    if (!fishCfg().key) {
      voiceNote.textContent = `Voice ${id}. Add the Fish Audio key in Settings to check it.`
      return
    }
    voiceNote.textContent = 'Checking…'
    try {
      const v = await voiceInfo(ctx.net.fetch, fishCfg(), id)
      if (n === voiceCheck)
        voiceNote.textContent = v ? `${v.title}${v.languages.length ? ` · ${v.languages.join(', ')}` : ''}` : 'Fish Audio has no public voice with that id.'
    }
    catch (e) {
      if (n === voiceCheck)
        voiceNote.textContent = `Couldn't check: ${e instanceof Error ? e.message : String(e)}`
    }
  }

  const save = debounce(() => pm.updateChar(editId, { name: nameIn.value, language: langIn.value.trim(), prompt: promptArea.value }), 600)
  for (const x of [nameIn, promptArea]) {
    x.addEventListener('input', save)
    x.addEventListener('blur', () => save.flush())
  }
  langIn.addEventListener('change', () => {
    // flush() alone does nothing when no save is pending, and fill() would put the old value back.
    save()
    save.flush()
    fill()
  })
  voiceIn.addEventListener('change', () => {
    const raw = voiceIn.value.trim()
    const id = parseVoiceId(raw)
    if (id && id !== raw)
      voiceIn.value = id
    pm.updateChar(editId, { voice: id ?? raw })
    fillSuggested()
    void checkVoice()
  })
  charSel.addEventListener('change', () => {
    save.flush()
    editId = charSel.value
    fill()
  })
  useBtn.addEventListener('click', () => {
    save.flush()
    pm.selectChar(editId)
    fill()
  })
  newBtn.addEventListener('click', () => {
    save.flush()
    editId = pm.addChar().id
    fill()
    nameIn.focus()
    nameIn.select()
  })
  const delBack = twoStep(delBtn, 'Sure? Delete', () => {
    pm.deleteChar(editId)
    editId = pm.character().id
    fill()
  })
  const resetBack = twoStep(charReset, 'Sure? Reset', () => {
    pm.resetChar(editId)
    fill()
  })

  async function search() {
    results.replaceChildren(h('div', { class: 'pm-note', text: 'Searching…' }))
    try {
      const list = await searchVoices(ctx.net.fetch, fishCfg(), q.value, { language: onlyLang.checked ? effLang() : undefined })
      results.replaceChildren(...(list.length ? list.map(resultEl) : [h('div', { class: 'pm-note', text: 'Nothing found.' })]))
    }
    catch (e) {
      results.replaceChildren(h('div', { class: 'pm-note pm-bad', text: e instanceof Error ? e.message : String(e) }))
    }
  }
  function resultEl(v: FishVoice) {
    const use = h('button', { class: 'pm-btn pm-sm', type: 'button', text: 'Use' })
    use.addEventListener('click', () => {
      voiceIn.value = v.id
      pm.updateChar(editId, { voice: v.id })
      fillSuggested()
      voiceNote.textContent = `${v.title}${v.languages.length ? ` · ${v.languages.join(', ')}` : ''}`
    })
    return h('div', { class: 'pm-result' },
      h('div', { class: 'pm-grow' },
        h('div', { class: 'pm-result-title', text: v.title }),
        h('div', { class: 'pm-note', text: [v.languages.join(', '), `♥ ${v.likes}`, v.author && `by ${v.author}`].filter(Boolean).join(' · ') }),
      ),
      use,
    )
  }
  searchBtn.addEventListener('click', () => void search())
  q.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      void search()
    }
  })
  onlyLang.addEventListener('change', () => {
    if (results.childElementCount)
      void search()
  })

  fill()
  return () => {
    mainBack()
    delBack()
    resetBack()
    saveMain.flush()
    save.flush()
  }
}

// ─── Axes ───────────────────────────────────────────────────────────────────

/** One axis: its switch, its three limits and a test. The controls are built once and only updated, so focus stays where it is. */
function axisCard(key: AxisKey, label: string, pm: Playmate) {
  let patch: Partial<AxisLimits> = {}
  const save = debounce(() => {
    const p = patch
    patch = {}
    pm.setAxisLimits(key, p)
  }, 300)

  const name = (what: string) => `${label}: ${what}`
  const onBox = h('input', { 'type': 'checkbox', 'aria-label': name('on') })
  const testBtn = h('button', { 'class': 'pm-btn pm-sm', 'type': 'button', 'text': 'Test', 'aria-label': name('test') })

  const slider = (what: string, field: 'maxSpm' | 'minDepth' | 'maxDepth', max: number, unit: string, spoken: string) => {
    const input = h('input', { 'class': 'pm-range', 'type': 'range', 'min': 0, max, 'step': 5, 'aria-label': name(what.toLowerCase()) })
    const val = h('b', { 'aria-hidden': 'true' })
    const set = (v: number) => {
      input.value = String(v)
      fillRange(input)
      val.textContent = `${input.value}${unit}`
      input.setAttribute('aria-valuetext', `${input.value}${spoken}`)
    }
    const row = h('label', { class: 'pm-field pm-ax-row' }, h('span', { text: what }), input, val)
    return { field, input, set, row }
  }
  const speed = slider('Fastest speed', 'maxSpm', 200, '/min', ' cycles per minute')
  const lo = slider('Smallest range', 'minDepth', 100, '%', ' percent')
  const hi = slider('Largest range', 'maxDepth', 100, '%', ' percent')

  for (const s of [speed, lo, hi]) {
    s.input.addEventListener('input', () => {
      const v = Number(s.input.value)
      s.set(v)
      patch[s.field] = v
      // The session keeps smallest below largest too; the other slider gives way here so both show it at once.
      if (s === lo && v > Number(hi.input.value)) {
        hi.set(v)
        patch.maxDepth = v
      }
      else if (s === hi && v < Number(lo.input.value)) {
        lo.set(v)
        patch.minDepth = v
      }
      save()
    })
    s.input.addEventListener('change', () => save.flush())
    s.input.addEventListener('blur', () => save.flush())
  }
  onBox.addEventListener('change', () => pm.setAxisLimits(key, { on: onBox.checked }))
  testBtn.addEventListener('click', () => {
    save.flush()
    pm.testAxis(key)
  })

  // Off axes fold up so the view stays short. A real button, not details: the switch shares the row and must not toggle it.
  const summary = h('span', { class: 'pm-ax-sum' })
  const bodyId = `pm-ax-body-${key}`
  const tog = h('button', { 'class': 'pm-ax-tog', 'type': 'button', 'text': '›', 'aria-controls': bodyId })
  const body = h('div', { class: 'pm-ax-body', id: bodyId }, speed.row, lo.row, hi.row, h('div', { class: 'pm-row' }, testBtn))
  let open = false
  let avail = true
  let wasOn: boolean | undefined
  const show = () => {
    // hidden also keeps the sliders and Test out of the tab order.
    body.hidden = !open
    tog.setAttribute('aria-expanded', String(open))
    tog.setAttribute('aria-label', name(open ? 'hide limits' : 'show limits'))
  }
  tog.addEventListener('click', () => {
    open = !open
    show()
  })

  const el = h('div', { 'class': 'pm-sec', 'role': 'group', 'aria-label': label },
    h('div', { class: 'pm-row' }, h('span', { class: 'pm-label', text: label }), summary, h('label', { class: 'pm-switch' }, onBox, 'On'), tog),
    body,
  )
  return {
    el,
    key,
    label,
    flush: save.flush,
    isOpen: () => open,
    available: () => avail,
    // The sliders' own values, so the preview follows the hand before the debounced save lands.
    limits: (): Pick<AxisLimits, 'maxSpm' | 'minDepth' | 'maxDepth'> => ({ maxSpm: Number(speed.input.value), minDepth: Number(lo.input.value), maxDepth: Number(hi.input.value) }),
    sync(lim: AxisLimits, canTest: boolean, available: boolean, model: DeviceModel, undriven: boolean) {
      avail = available
      // The stored limits stay as they are; only what is shown and reachable follows the device.
      onBox.checked = lim.on && available
      onBox.disabled = !available
      tog.disabled = !available
      // Said in the summary line so it shows while the card is folded. The switch stays usable: the user may be about to enable the axis in playhound.
      const mute = undriven && available && lim.on
      if (mute)
        summary.dataset.tone = 'warn'
      else
        delete summary.dataset.tone
      summary.textContent = !available ? `Not on ${model}` : mute ? "Switched off in playhound's device settings: nothing will move." : lim.on ? `up to ${lim.maxSpm}/min, swing ${lim.minDepth}-${lim.maxDepth}%` : 'Off'
      // Each On/Off switch resets the fold to match; opening an Off axis by hand lasts until the next one.
      if (!available) {
        open = false
        wasOn = undefined
      }
      else if (lim.on !== wasOn) {
        wasOn = lim.on
        open = lim.on
      }
      show()
      // A value still waiting to be saved wins over the stored one, or the slider would jump under the hand.
      if (!Object.keys(patch).length) {
        speed.set(lim.maxSpm)
        lo.set(lim.minDepth)
        hi.set(lim.maxDepth)
      }
      testBtn.disabled = !canTest || !available
    },
  }
}

type AxisCardHandle = ReturnType<typeof axisCard>
// The 3D model is written about 20 times a second; the interval tells it how long to glide between two writes.
const EMU_WRITE_MS = 50

/** The 3D picture of the user's own limits, and a sentence per open card. It reads only the cards' sliders: nothing live and nothing written to the device. */
function previewSection(ctx: PluginContext, cards: AxisCardHandle[]) {
  const hint = h('div', { class: 'pm-note', text: 'Open an axis to see its preview.' })
  const caps = h('div', { class: 'pm-ax-notes' })
  const btn = h('button', { class: 'pm-btn pm-sm', type: 'button' })
  const emuBox = h('div', { class: 'pm-pv-box' })
  const emuMsg = h('div', { class: 'pm-note pm-pv-msg', text: 'Loading the 3D preview...' })
  const emuWrap = h('div', { class: 'pm-pv-emu' }, emuBox, emuMsg)
  const emuFail = h('div', { class: 'pm-note', text: 'The 3D preview could not load.' })
  let paused = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  let dead = false
  let clock = 0
  let last = -1
  let raf = 0
  let active: AxisKey | null = null
  let model: DeviceModel = 'SR6'
  let emu: Emu | null = null
  let loading = false
  let failed = false
  let wrote = -Infinity
  // Bumped whenever the emulator is dropped, so an open still in flight knows it arrived too late.
  let gen = 0

  // The one axis that moves in the 3D view: the one last touched or focused, else the first open one.
  const moving = () => cards.find(c => c.key === active && c.isOpen()) ?? cards.find(c => c.isOpen())
  const send = () => {
    if (!emu)
      return
    const mover = moving()
    // Every axis of the model gets a frame, so one that moved before returns to the centre.
    const frames = AXIS_KEYS.filter(k => axisOnModel(k, model)).map(axis => ({ axis, pos: mover && mover.key === axis ? previewPose(mover.limits(), clock).pos : PREVIEW_CENTRE }))
    try {
      emu.write(previewTcode(frames, EMU_WRITE_MS))
    }
    catch {}
  }
  const showEmu = () => {
    const open = cards.some(c => c.isOpen())
    emuWrap.hidden = !open || failed
    emuMsg.hidden = !loading
    emuFail.hidden = !open || !failed
  }
  const dropEmu = () => {
    gen++
    loading = false
    const old = emu
    emu = null
    try {
      old?.destroy()
    }
    catch {}
    emuBox.replaceChildren()
  }
  const openEmu = () => {
    if (dead || emu || loading || failed)
      return
    const mine = ++gen
    loading = true
    const arrived = (e: Emu | null) => {
      if (mine !== gen) {
        try {
          e?.destroy()
        }
        catch {}
        return
      }
      loading = false
      failed = !e
      emu = e
      // Paused (or reduced motion) still shows a pose: the centre, since the clock has not run.
      send()
      showEmu()
    }
    openEmulator(ctx, emuBox, model).then(arrived, () => arrived(null))
  }

  const frame = (ts: number) => {
    raf = 0
    // A long gap (a stalled tab) must not make the needle jump.
    if (last >= 0)
      clock += Math.min(0.1, (ts - last) / 1000)
    last = ts
    // Slack of a few ms so a 60 Hz screen writes every third frame, not every fourth.
    if (ts - wrote >= EMU_WRITE_MS - 8) {
      wrote = ts
      send()
    }
    raf = requestAnimationFrame(frame)
  }
  const sync = () => {
    const want = !dead && !paused && !document.hidden && cards.some(c => c.isOpen())
    if (want && !raf) {
      last = -1
      wrote = -Infinity
      raf = requestAnimationFrame(frame)
    }
    else if (!want && raf) {
      cancelAnimationFrame(raf)
      raf = 0
    }
  }
  const label = () => {
    btn.textContent = paused ? 'Play preview' : 'Pause preview'
    btn.setAttribute('aria-pressed', String(paused))
  }
  const refresh = (next: DeviceModel) => {
    // A new model needs a new emulator; a failed load is worth another try with it.
    if (next !== model) {
      model = next
      failed = false
      dropEmu()
    }
    const open = cards.filter(c => c.isOpen())
    // The sliders move the numbers without moving the axes, so the words follow every refresh.
    caps.replaceChildren(...open.map(c => h('div', { class: 'pm-note', text: previewSummary(c.label, c.limits()) })))
    hint.hidden = open.length > 0
    btn.hidden = !open.length
    // The 3D view only lives while a card is open: its WebGL context is freed otherwise, and a failed load is tried again next time.
    if (open.length) {
      openEmu()
    }
    else {
      failed = false
      if (emu || loading)
        dropEmu()
    }
    showEmu()
    sync()
  }
  btn.addEventListener('click', () => {
    paused = !paused
    label()
    sync()
  })
  // Events bubble from the sliders, the fold button and the switch: whatever she touches or focuses becomes the highlighted axis.
  for (const c of cards) {
    for (const ev of ['input', 'focusin', 'click']) {
      c.el.addEventListener(ev, () => {
        if (!c.available())
          return
        active = c.key
        refresh(model)
      })
    }
  }
  document.addEventListener('visibilitychange', sync)
  label()

  return {
    el: h('div', { 'class': 'pm-sec', 'role': 'group', 'aria-label': 'Preview' }, h('div', { class: 'pm-row' }, h('span', { class: 'pm-label pm-grow', text: 'Preview' }), btn), h('div', { class: 'pm-note', text: 'The most she can do on each open axis, at its fastest speed and widest range. It is only a picture: it never moves your device and does not depend on what is playing.' }), hint, emuWrap, emuFail, caps),
    refresh,
    stop() {
      dead = true
      document.removeEventListener('visibilitychange', sync)
      dropEmu()
      sync()
    },
  }
}

function axesView(root: HTMLElement, pm: Playmate, ctx: PluginContext, toChat: () => void): () => void {
  const cards = pm.axisInfo().axes.map(a => axisCard(a.key, a.label, pm))
  const preview = previewSection(ctx, cards)
  const modelSel = h('select', { 'class': 'pm-sel pm-grow', 'aria-label': 'Your device' },
    ...DEVICE_MODELS.map(m => h('option', { value: m, text: m === 'OSR2' ? 'OSR2 (stroke, twist, roll, pitch)' : 'SR6 (all axes)' })),
  )
  modelSel.addEventListener('change', () => pm.setDeviceModel(modelSel.value === 'OSR2' ? 'OSR2' : 'SR6'))
  const notes = h('div', { class: 'pm-ax-notes', role: 'status' })
  let shown = ''

  root.append(h('div', { class: 'pm-view pm-scroll' },
    h('div', { class: 'pm-row' }, h('button', { class: 'pm-link', type: 'button', text: '← Back', onclick: toChat }), h('span', { class: 'pm-title pm-grow', text: 'Axes' }), h('button', { class: 'pm-link', type: 'button', text: 'Settings', onclick: () => ctx.ui.openSettings() })),
    h('label', { class: 'pm-row' }, h('span', { class: 'pm-label', text: 'Your device' }), modelSel),
    notes,
    ...cards.map(c => c.el),
    preview.el,
  ))

  const render = () => {
    const info = pm.axisInfo()
    const note = pm.axisNote()
    const msgs = [!info.masterOn && 'Extra axes are off. Switch them on in Settings.', !!note && !note.ok && note.text].filter(Boolean) as string[]
    // Rewritten only when the words change, so a screen reader does not repeat itself.
    if (msgs.join('|') !== shown) {
      shown = msgs.join('|')
      notes.replaceChildren(...msgs.map(text => h('div', { class: 'pm-note', text })))
    }
    // Set in place, and only when it differs, so a choice being made is not interrupted.
    if (modelSel.value !== info.model)
      modelSel.value = info.model
    info.axes.forEach((a, i) => cards[i].sync(a.limits, a.canTest, a.available, info.model, info.available && a.drivable === false))
    preview.refresh(info.model)
  }
  render()
  const off = pm.onChange(render)
  const offSettings = ctx.settings.onChange(render)
  return () => {
    off()
    offSettings()
    preview.stop()
    for (const c of cards) c.flush()
  }
}
