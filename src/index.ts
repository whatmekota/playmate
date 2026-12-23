import type { PluginContext } from './types'
import { mountPanel } from './panel'
import { railStatus } from './railStatus'
import { Playmate } from './session'
import { fields } from './settings'
import { FIGURE_ICON, mountPage } from './stage/page'
import { mountMini } from './stage/mini'
import { PAGE_CSS } from './stage/style'
import { CSS } from './style'

/**
 * playmate: an AI partner that talks (Fish Audio voice) and drives the
 * stroker through movement tags in its replies. Typing in; lead mode lets it
 * run a session by itself.
 */
/** The rail button's icon: a speech bubble with a heart in it. */
const ICON = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><path d="M2.6 2.8h10.8a1.1 1.1 0 0 1 1.1 1.1v6.4a1.1 1.1 0 0 1-1.1 1.1H7.2l-3.1 2.4v-2.4H2.6a1.1 1.1 0 0 1-1.1-1.1V3.9a1.1 1.1 0 0 1 1.1-1.1z"/><path d="M8 9.1C6.5 8.1 5.7 7.3 5.7 6.4c0-.7.5-1.2 1.1-1.2.5 0 .9.3 1.2.8.3-.5.7-.8 1.2-.8.6 0 1.1.5 1.1 1.2 0 .9-.8 1.7-2.3 2.7z"/></svg>'

export default async function activate(ctx: PluginContext) {
  const pm = new Playmate(ctx)
  await pm.loadPrompts()

  ctx.ui.style(CSS + PAGE_CSS)
  // "Fastest it may go" tops out at playhound's own speed ceiling. The fields
  // are drawn again when that ceiling moves, so raising it in the Motion panel
  // lets the slider go higher without switching playmate off and on.
  const appCeiling = () => Math.round(ctx.motion.readout().maxSpm)
  const showSettings = () => ctx.ui.settings(fields(ctx, ctx.net.fetch, {
    maxAppSpm: appCeiling,
    characters: async () => pm.chars.map(c => ({ value: c.id, label: c.name || c.id })),
  }))
  showSettings()
  let shownCeiling = appCeiling()
  const ceilingWatch = setInterval(() => {
    const now = appCeiling()
    if (now !== shownCeiling && Number.isFinite(now) && now > 0) {
      shownCeiling = now
      showSettings()
    }
  }, 2000)
  ctx.ui.panel({ title: 'playmate', icon: ICON, mount: el => mountPanel(el, pm, ctx) })
  // Her page: a 3D model moving with the stroke (three.js loads when it first opens).
  ctx.ui.page({ title: 'playmate', icon: FIGURE_ICON, mount: el => mountPage(el, pm, ctx) })
  // And floating over any view, like the emulator (playhound 2.4.6 and newer).
  if (typeof ctx.ui.floating === 'function')
    ctx.ui.floating({ title: 'playmate', icon: FIGURE_ICON, size: { w: 240, h: 340 }, mount: el => mountMini(el, pm, ctx) })

  const offPanic = ctx.safety.onPanic(() => pm.panic())
  // Voice settings changed: check the voice again (debounced; keys are typed).
  let voiceTimer: ReturnType<typeof setTimeout> | null = null
  let lastVoice = ''
  // Her own volume, from the setting (her panel's slider writes it too).
  const applyVolume = (v: Record<string, unknown>) => {
    const pct = Number(v.voiceVolume ?? 100)
    pm.speaker.setVolume((Number.isFinite(pct) ? pct : 100) / 100)
  }
  applyVolume(ctx.settings.all())
  const offSettings = ctx.settings.onChange((v) => {
    applyVolume(v)
    const sig = [v.voiceOn, v.fishKey, v.fishModel, v.defaultVoice, v.character].join('|')
    if (sig === lastVoice)
      return
    lastVoice = sig
    if (voiceTimer)
      clearTimeout(voiceTimer)
    voiceTimer = setTimeout(() => void pm.refreshVoice(), 800)
  })
  // The dot on the rail button: how she is doing, with the panel closed (playhound's ui.status).
  let shownStatus = 'null'
  const showStatus = () => {
    if (typeof ctx.ui.status !== 'function')
      return
    const st = railStatus({ running: pm.running, brainState: pm.brainState, brainError: pm.brainError, safeHold: pm.safeHold, motionLost: pm.motionLost, speaking: pm.speaking, name: pm.character().name })
    const sig = JSON.stringify(st)
    if (sig === shownStatus)
      return
    shownStatus = sig
    ctx.ui.status(st)
  }
  const offStatus = pm.onChange(showStatus)
  void pm.loadLog()
  void pm.refreshVoice()

  return () => {
    clearInterval(ceilingWatch)
    if (voiceTimer)
      clearTimeout(voiceTimer)
    offPanic()
    offSettings()
    offStatus()
    if (shownStatus !== 'null')
      ctx.ui.status(null)
    pm.dispose()
  }
}
