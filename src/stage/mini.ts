import type { Playmate } from '../session'
import type { PluginContext } from '../types'
import type { ClipToy, Viewer, ViewerInput } from '../viewer/api'
import type { Catalog, ClipKey, Prefs } from './library'
import { onPrefs } from './bus'
import { AxisFollower } from './follow'
import { Library } from './library'
import { LipSync } from './lipsync'
import { clipSpecFor, flipFor, loadViewer, VIEWER_ASSET } from './page'

/**
 * Her in a floating window over any view (playhound's ui.floating, plugin
 * API 15), like the OSR emulator: the model and clip picked on her page,
 * moving with the stroke and lip-syncing to her voice, with nothing else
 * around it. The picking stays on her page; this follows it (bus.ts).
 */
export function mountMini(el: HTMLElement, pm: Playmate, ctx: PluginContext): () => void {
  const lib = new Library(ctx.storage, ctx.net.fetch)
  const follower = new AxisFollower()
  const lip = new LipSync()
  let viewer: Viewer | null = null
  let alive = true
  let own: string[] = []
  let catalog: Catalog | null = null
  /** What the viewer has on now, so a change only redoes what changed. */
  const shown: { model: string | null, clip: ClipKey | null | undefined, flip: boolean, clipToy: ClipToy } = { model: null, clip: undefined, flip: false, clipToy: 'auto' }
  const cleanups: (() => void)[] = []

  const view = document.createElement('div')
  view.className = 'pmv-view'
  const status = document.createElement('div')
  status.className = 'pmv-mini-status'
  status.setAttribute('role', 'status')
  const empty = document.createElement('div')
  empty.className = 'pmv-mini-empty'
  empty.hidden = true
  const emptyText = document.createElement('p')
  emptyText.textContent = 'Add a VRM model on her page to see her here.'
  const openBtn = document.createElement('button')
  openBtn.className = 'pmv-btn'
  openBtn.type = 'button'
  openBtn.textContent = 'Open her page'
  openBtn.addEventListener('click', () => ctx.ui.openPage())
  empty.append(emptyText, openBtn)
  const root = document.createElement('div')
  root.className = 'pmv pmv-mini'
  root.append(view, status, empty)
  el.append(root)

  const say = (text: string) => {
    status.textContent = text
  }

  // ─── The stroke and her voice (as on her page) ──────────────────────────
  try {
    const now = performance.now()
    for (const [axis, pos] of Object.entries(ctx.motion.axes()))
      follower.push(axis, pos, 0, now)
  }
  catch {}
  try {
    cleanups.push(ctx.motion.onAxis((axis, pos, inMs) => follower.push(axis, pos, inMs, performance.now())))
  }
  catch (e) {
    ctx.log('no motion.onAxis', e)
  }
  let lastInput = performance.now()
  const input = (): ViewerInput => {
    const now = performance.now()
    const dt = Math.min(0.1, (now - lastInput) / 1000)
    lastInput = now
    return {
      axes: follower.all(now),
      moving: follower.moving(now),
      spm: follower.spm(now),
      mouth: lip.update(pm.speaker.analyser, dt),
    }
  }

  // ─── Following her page ─────────────────────────────────────────────────
  /** Changes are applied one after another, the newest winning. */
  let queue: Promise<void> = Promise.resolve()
  let latest: Prefs | null = null
  function follow(prefs: Prefs) {
    latest = prefs
    queue = queue.then(() => (latest === prefs ? apply(prefs) : undefined)).catch(e => ctx.log('floating view', e))
  }

  async function apply(prefs: Prefs) {
    const v = viewer
    if (!v || !alive)
      return
    v.setToy(prefs.toy)
    v.setLook(prefs.look)
    // As her page does: the saved model, else the first one there is.
    let model = prefs.model
    if (!model) {
      const models = await lib.models()
      model = models[0]?.id ?? null
    }
    empty.hidden = !!model
    if (model !== shown.model) {
      shown.model = model
      shown.clip = undefined
      if (!model)
        return
      say('Loading…')
      const data = await lib.modelData(model)
      if (!alive || latest !== prefs)
        return
      if (!data) {
        say('That model isn\'t here any more.')
        return
      }
      await v.loadModel(data)
      if (!alive)
        return
      say('')
    }
    if (!model)
      return
    const clip = prefs.clip
    const flip = clip ? flipFor(prefs, clip) : false
    const clipToy = clip ? prefs.clipToys[clip] ?? 'auto' : 'auto'
    if (clip !== shown.clip) {
      shown.clip = clip
      if (!clip) {
        v.setClip(null)
        return
      }
      try {
        // Clips added on her page since this opened count as partners too.
        own = await lib.ownClips()
        const spec = await clipSpecFor(lib, clip, own, catalog)
        if (!alive || latest !== prefs)
          return
        v.setFlip(flip)
        v.setClip(spec, clipToy)
        shown.flip = flip
        shown.clipToy = clipToy
      }
      catch (e) {
        // Her page says why; here she just stands.
        v.setClip(null)
        ctx.log('floating view: clip', e)
      }
      return
    }
    if (clip && flip !== shown.flip) {
      shown.flip = flip
      v.setFlip(flip)
    }
    if (clip && clipToy !== shown.clipToy) {
      shown.clipToy = clipToy
      v.setClipToy(clipToy)
    }
  }

  // ─── Start ──────────────────────────────────────────────────────────────
  void (async () => {
    say('Starting…')
    try {
      const url = ctx.asset(VIEWER_ASSET)
      if (!url)
        throw new Error('viewer.mjs is missing from the plugin')
      let prefs: Prefs
      ;[prefs, own, catalog] = await Promise.all([lib.prefs(), lib.ownClips(), lib.catalog()])
      const create = await loadViewer(url)
      if (!alive)
        return
      // A small window over something else: one device pixel per pixel is enough, and far cheaper on a dense screen.
      viewer = create(view, input, { maxPixelRatio: 1 })
      say('')
      cleanups.push(onPrefs(follow))
      follow(prefs)
    }
    catch (e) {
      if (alive)
        say(`She didn't start: ${(e as Error).message}`)
      ctx.log('floating view failed', e)
    }
  })()

  return () => {
    alive = false
    for (const c of cleanups) {
      try {
        c()
      }
      catch {}
    }
    viewer?.dispose()
    viewer = null
    root.remove()
  }
}
