import type { Playmate } from '../session'
import type { PluginContext } from '../types'
import type { ClipInfo, ClipSpec, ClipToy, CreateViewer, ToyMode, Viewer, ViewerInput } from '../viewer/api'
import type { Catalog, ClipKey, ModelEntry, Prefs, SourceId } from './library'
import { emitPrefs } from './bus'
import { AxisFollower } from './follow'
import { AUTHOR, AUTHOR_URL, clipKey, Library, parseKey, repoUrl, SOURCES } from './library'
import { LipSync } from './lipsync'
import PICKS from './picks.json'
import { clipRole, findStroke, hipsTrack, partnerName, restHips } from './stroke'
import { modelTerms, termsNotice } from './terms'

/**
 * Her page on the main stage: a VRM model that stands with the toy in her
 * hand, or plays a clip, moving with every stroke the device is sent and
 * lip-syncing to her voice. The 3D part (viewer.mjs, three.js) is imported
 * the first time the page opens.
 */

export const VIEWER_ASSET = 'viewer.mjs'

/** The rail and nav icon: a figure. */
export const FIGURE_ICON = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="3.2" r="1.8"/><path d="M4.2 6.6c1.2.5 2.4.7 3.8.7s2.6-.2 3.8-.7"/><path d="M8 7.3v3.4l-2 4"/><path d="M8 10.7l2 4"/></svg>'

let viewerModule: Promise<CreateViewer> | null = null
/** The viewer module, imported once (her page and the floating view share it). */
export function loadViewer(url: string): Promise<CreateViewer> {
  if (!viewerModule) {
    viewerModule = import(/* @vite-ignore */ url).then((m: { createViewer?: CreateViewer }) => {
      if (typeof m.createViewer !== 'function')
        throw new Error('viewer.mjs has no createViewer')
      return m.createViewer
    })
    viewerModule.catch(() => {
      viewerModule = null
    })
  }
  return viewerModule
}

type Kid = Node | string | null | undefined | false
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: Kid[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false)
      continue
    if (k === 'class')
      el.className = String(v)
    else if (k === 'text')
      el.textContent = String(v)
    else if (k.startsWith('on') && typeof v === 'function')
      el.addEventListener(k.slice(2), v as EventListener)
    else
      el.setAttribute(k, v === true ? '' : String(v))
  }
  for (const c of kids) {
    if (c != null && c !== false)
      el.append(c)
  }
  return el
}

const mb = (n: number) => `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0)} MB`
const clipLabel = (name: string) => name.replace(/\.bvh$/i, '')

/** Clips picked as good ones, listed first for everyone, with which way round each plays. */
const PICKED = new Map((PICKS.picks as { key: string, flip?: boolean }[]).map(p => [p.key, !!p.flip]))

/** Whether a clip plays turned round: the user's choice, else the pick's. */
export function flipFor(prefs: Prefs | null, key: string): boolean {
  if (prefs && key in prefs.flips)
    return !!prefs.flips[key]
  return PICKED.get(key) ?? false
}

/**
 * A clip made ready for the viewer: its hips track, its rest pose, and where
 * its stroke is (its partner in a pair says which way is "in", and lends its
 * rhythm when this one hardly moves). Throws with why it can't play.
 */
export async function clipSpecFor(lib: Library, key: ClipKey, own: string[], catalog: Catalog | null): Promise<ClipSpec> {
  const k = parseKey(key)
  if (!k)
    throw new Error('that clip can\'t be found')
  const text = await lib.clipText(key)
  if (!text)
    throw new Error('it isn\'t here any more')
  const track = hipsTrack(text)
  const rest = restHips(text)
  if (!track || !rest)
    throw new Error('it isn\'t a BVH clip this can read')
  let partner = null
  const pn = partnerName(k.name)
  const inList = pn && (k.from === 'own' ? own.includes(pn) : catalog?.clips[k.from].includes(pn))
  if (pn && inList) {
    try {
      const pt = await lib.clipText(clipKey(k.from, pn))
      partner = pt ? hipsTrack(pt) : null
    }
    catch {}
  }
  return { text, map: findStroke(track, clipRole(k.name), partner), bind: track.bind, rest }
}

export function mountPage(el: HTMLElement, pm: Playmate, ctx: PluginContext): () => void {
  const lib = new Library(ctx.storage, ctx.net.fetch)
  const follower = new AxisFollower()
  const lip = new LipSync()
  let viewer: Viewer | null = null
  let prefs: Prefs | null = null
  let models: ModelEntry[] = []
  let catalog: Catalog | null = null
  let saved = new Set<string>()
  let own: string[] = []
  let alive = true
  /** Bumped by each pick, so a slow load that's been overtaken drops its result. */
  let modelGen = 0
  let clipGen = 0
  const cleanups: (() => void)[] = []

  // ─── DOM ────────────────────────────────────────────────────────────────
  const view = h('div', { class: 'pmv-view' })
  const modelSel = h('select', { 'class': 'pmv-sel', 'aria-label': 'Model' })
  const doingSel = h('select', { 'class': 'pmv-sel pmv-doing', 'aria-label': 'What she does' })
  const toySel = h('select', { 'class': 'pmv-sel', 'aria-label': 'The toy' },
    h('option', { value: 'upright', text: 'Toy upright' }),
    h('option', { value: 'toward', text: 'Toy towards you' }),
    h('option', { value: 'off', text: 'No toy' }),
  )
  const clipToySel = h('select', { 'class': 'pmv-sel', 'aria-label': 'The toy in this clip', 'title': 'The toy in this clip: auto puts it in the hand that strokes' },
    h('option', { value: 'auto', text: 'Toy: auto' }),
    h('option', { value: 'right', text: 'Toy in her right hand' }),
    h('option', { value: 'left', text: 'Toy in her left hand' }),
    h('option', { value: 'off', text: 'No toy' }),
  )
  const lookBtn = h('button', { 'class': 'pmv-btn pmv-chip', 'type': 'button', 'aria-pressed': 'true', 'title': 'Her head and eyes follow the camera', 'text': 'Looks at you' })
  const flipBtn = h('button', { 'class': 'pmv-btn pmv-chip', 'type': 'button', 'aria-pressed': 'false', 'title': 'Play this clip\'s stroke the other way round', 'text': 'Flip' })
  const starBtn = h('button', { 'class': 'pmv-btn pmv-chip', 'type': 'button', 'aria-pressed': 'false', 'title': 'A good one: starred clips come first in the list', 'text': '☆ Star' })
  const ties = h('span', { class: 'pmv-ties' })
  const resetBtn = h('button', { class: 'pmv-btn', type: 'button', text: 'Reset view', title: 'Back to the front, whole body' })
  const moreBtn = h('button', { 'class': 'pmv-btn', 'type': 'button', 'text': 'Models & clips', 'aria-expanded': 'false' })
  // Her in a floating window over any view (playhound 2.4.6 and newer).
  const canFloat = typeof ctx.ui.floating === 'function' && typeof ctx.ui.openFloating === 'function'
  const floatBtn = canFloat ? h('button', { 'class': 'pmv-btn pmv-chip', 'type': 'button', 'aria-pressed': 'false', 'title': 'Her in a small window that stays over the player and every other view', 'text': 'Float' }) : null
  const status = h('div', { 'class': 'pmv-status', 'role': 'status', 'aria-live': 'polite' })
  const notice = h('div', { class: 'pmv-notice' })
  const credit = h('div', { class: 'pmv-credit' })
  const modelInput = h('input', { type: 'file', accept: '.vrm', multiple: true, hidden: true })
  const clipInput = h('input', { type: 'file', accept: '.bvh', multiple: true, hidden: true })

  const empty = h('div', { class: 'pmv-empty' },
    h('div', { class: 'pmv-empty-card' },
      h('div', { class: 'pmv-empty-title', text: 'Add a VRM model to see her here' }),
      h('p', { text: 'She stands with the toy in her hand and moves with every stroke, from playmate, a script or anything else that drives the device, and her lips move with her voice. VRM models come from VRoid Hub, Booth and the like; they stay on this computer.' }),
      h('div', { class: 'pmv-row' },
        h('button', { class: 'pmv-btn pmv-primary', type: 'button', text: 'Add a model…', onclick: () => modelInput.click() }),
        h('button', { class: 'pmv-btn', type: 'button', text: `Get one from ${AUTHOR}'s pack`, onclick: () => openDrawer(true) }),
      ),
    ),
  )

  // The drawer: your files, and test157t's.
  const drawer = h('div', { class: 'pmv-drawer', hidden: true })
  const ownList = h('div', { class: 'pmv-list' })
  const listBtn = h('button', { class: 'pmv-btn', type: 'button', text: 'Check GitHub for new ones' })
  const listNote = h('div', { class: 'pmv-hint' })
  const packModels = h('div', { class: 'pmv-list' })
  const forgetBtn = h('button', { class: 'pmv-link', type: 'button', text: 'Forget downloaded clips' })
  const showAllBox = h('input', { type: 'checkbox' })
  const starNote = h('div', { class: 'pmv-hint' })
  const copyStars = h('button', { class: 'pmv-link', type: 'button', text: 'Copy the starred list' })
  const modelsList = h('div', { class: 'pmv-list' })

  const link = (href: string, text: string) => h('a', { href, target: '_blank', rel: 'noreferrer', text })
  drawer.append(
    h('div', { class: 'pmv-row' }, h('b', { class: 'pmv-grow', text: 'Models & clips' }), h('button', { class: 'pmv-link', type: 'button', text: 'Close', onclick: () => openDrawer(false) })),
    h('section', {},
      h('div', { class: 'pmv-h', text: 'Your files' }),
      h('div', { class: 'pmv-row' },
        h('button', { class: 'pmv-btn', type: 'button', text: 'Add models…', onclick: () => modelInput.click() }),
        h('button', { class: 'pmv-btn', type: 'button', text: 'Add clips…', onclick: () => clipInput.click() }),
      ),
      h('div', { class: 'pmv-hint', text: 'Models: .vrm (VRM 0.x or 1.0). Clips: .bvh made for VRM (bones named like VRM\'s, as SillyTavern\'s VRM extension uses).' }),
      modelsList,
      ownList,
    ),
    h('section', {},
      h('div', { class: 'pmv-h', text: `From ${AUTHOR} on GitHub` }),
      h('p', { class: 'pmv-hint' },
        'Clips and models made for SillyTavern\'s VRM extension by ',
        link(AUTHOR_URL, AUTHOR),
        ': ',
        link(repoUrl('spicy'), SOURCES.spicy.label),
        ' and ',
        link(repoUrl('pack'), SOURCES.pack.label),
        '. playmate doesn\'t include them: each is downloaded from there the first time you pick it, and kept here.',
      ),
      h('div', { class: 'pmv-row' }, listBtn, forgetBtn),
      listNote,
      h('label', { class: 'pmv-check' }, showAllBox, 'List every clip from them, not only the starred and picked ones'),
      h('div', { class: 'pmv-row' }, starNote, copyStars),
      packModels,
    ),
  )

  const bar = h('div', { class: 'pmv-bar' },
    modelSel,
    doingSel,
    toySel,
    clipToySel,
    flipBtn,
    starBtn,
    ties,
    h('span', { class: 'pmv-grow' }),
    lookBtn,
    floatBtn,
    resetBtn,
    moreBtn,
  )
  const root = h('div', { class: 'pmv' }, view, bar, h('div', { class: 'pmv-foot' }, status, notice, credit), empty, drawer, modelInput, clipInput)
  el.append(root)

  function say(text: string, tone: 'info' | 'error' = 'info') {
    status.textContent = text
    status.dataset.tone = tone
  }
  function openDrawer(on: boolean) {
    drawer.hidden = !on
    moreBtn.setAttribute('aria-expanded', String(on))
  }

  // ─── Lists ──────────────────────────────────────────────────────────────
  function fillModels() {
    modelSel.replaceChildren(...models.map(m => h('option', { value: m.id, text: m.name })))
    modelSel.value = prefs?.model ?? ''
    modelSel.hidden = models.length === 0
    empty.hidden = models.length > 0
    modelsList.replaceChildren(...models.map((m) => {
      const rm = h('button', { class: 'pmv-link pmv-danger', type: 'button', text: 'Remove' })
      let armed = false
      rm.addEventListener('click', () => {
        if (!armed) {
          armed = true
          rm.textContent = 'Sure? Remove'
          setTimeout(() => {
            armed = false
            rm.textContent = 'Remove'
          }, 3000)
          return
        }
        void removeModel(m.id)
      })
      return h('div', { class: 'pmv-item' }, h('span', { class: 'pmv-grow', text: m.name }), h('span', { class: 'pmv-dim', text: mb(m.size) }), rm)
    }))
  }

  function fillClips() {
    const opts: Node[] = [h('option', { value: '', text: 'Standing, toy in hand' })]
    const label = (key: string) => {
      const k = parseKey(key)
      const name = k ? clipLabel(k.name) : key
      return saved.has(key) ? `${name} ✓` : name
    }
    const stars = prefs?.stars ?? []
    if (stars.length)
      opts.push(h('optgroup', { label: '★ Starred' }, ...stars.map(key => h('option', { value: key, text: label(key) }))))
    const picks = [...PICKED.keys()].filter(k => !stars.includes(k))
    if (picks.length)
      opts.push(h('optgroup', { label: 'Good ones' }, ...picks.map(key => h('option', { value: key, text: label(key) }))))
    if (own.length)
      opts.push(h('optgroup', { label: 'Your clips' }, ...own.map(n => h('option', { value: clipKey('own', n), text: clipLabel(n) }))))
    if (prefs?.showAll ?? true) {
      for (const s of ['spicy', 'pack'] as SourceId[]) {
        const names = catalog?.clips[s] ?? []
        if (names.length)
          opts.push(h('optgroup', { label: `${SOURCES[s].label} · ${AUTHOR}` }, ...names.map(n => h('option', { value: clipKey(s, n), text: label(clipKey(s, n)) }))))
      }
    }
    showAllBox.checked = prefs?.showAll ?? true
    starNote.textContent = stars.length ? `${stars.length} starred.` : 'Star the good ones (☆ next to the clip) and they come first.'
    copyStars.hidden = !stars.length
    doingSel.replaceChildren(...opts)
    doingSel.value = prefs?.clip ?? ''
    if (doingSel.value !== (prefs?.clip ?? ''))
      doingSel.value = ''
    ownList.replaceChildren(...own.map((n) => {
      const rm = h('button', { class: 'pmv-link pmv-danger', type: 'button', text: 'Remove', onclick: () => void removeClip(n) })
      return h('div', { class: 'pmv-item' }, h('span', { class: 'pmv-grow', text: clipLabel(n) }), rm)
    }))
    if (catalog) {
      listNote.textContent = `${catalog.clips.spicy.length} spicy clips and ${catalog.clips.pack.length} from the pack: pick one in the list at the top, next to the model. ✓ marks ones already downloaded.`
      packModels.replaceChildren(
        h('div', { class: 'pmv-h2', text: 'Example models from the pack ("Do with as you will" -Nitral)' }),
        ...catalog.models.map((m) => {
          const have = models.some(x => x.from === 'pack' && x.name === m.name)
          const btn = h('button', { class: 'pmv-btn', type: 'button', text: have ? 'Added' : 'Get', disabled: have })
          btn.addEventListener('click', () => void getPackModel(m, btn))
          return h('div', { class: 'pmv-item' }, h('span', { class: 'pmv-grow', text: m.name }), h('span', { class: 'pmv-dim', text: mb(m.size) }), btn)
        }),
      )
    }
    showControls()
  }

  function showControls() {
    const clip = prefs?.clip ?? null
    toySel.hidden = !!clip
    toySel.value = prefs?.toy ?? 'upright'
    clipToySel.hidden = !clip
    clipToySel.value = clip ? clipToyOf(clip) : 'auto'
    lookBtn.setAttribute('aria-pressed', String(prefs?.look ?? true))
    flipBtn.hidden = !clip || ties.dataset.kind !== 'stroke'
    flipBtn.setAttribute('aria-pressed', String(!!(clip && flipOf(clip))))
    const starred = !!(clip && prefs?.stars.includes(clip))
    starBtn.hidden = !clip
    starBtn.setAttribute('aria-pressed', String(starred))
    starBtn.textContent = starred ? '★ Starred' : '☆ Star'
    ties.hidden = !clip
    const k = clip ? parseKey(clip) : null
    credit.replaceChildren()
    if (k && k.from !== 'own') {
      credit.append(
        `${clipLabel(k.name)}: from `,
        link(repoUrl(k.from), SOURCES[k.from].label),
        ` by ${AUTHOR}`,
      )
    }
  }

  /** The toy in a clip: the user's choice, else auto. */
  function clipToyOf(key: string): ClipToy {
    return prefs?.clipToys[key] ?? 'auto'
  }

  /** Say what the clip follows (the hips, a hand, or nothing). */
  function showTies(info: ClipInfo | null) {
    const stroke = info?.stroke ?? null
    ties.dataset.kind = stroke ? 'stroke' : 'loop'
    ties.textContent = stroke === 'hand' ? 'Her hand follows the stroke' : stroke ? 'Follows the stroke' : 'Plays by itself'
    ties.title = stroke && info?.period ? `One stroke of this clip is ${info.period.toFixed(1)} s; its time follows the device` : 'No steady rhythm found in this clip, so it plays at its own pace'
  }

  /** Whether a clip plays turned round: the user's choice, else the pick's. */
  function flipOf(key: string): boolean {
    return flipFor(prefs, key)
  }

  async function savePrefs() {
    if (!prefs)
      return
    // The floating view follows what's shown here.
    emitPrefs(prefs)
    await lib.setPrefs(prefs).catch(e => ctx.log('prefs not saved', e))
  }

  // ─── Picking ────────────────────────────────────────────────────────────
  async function showModel(id: string | null) {
    const gen = ++modelGen
    notice.textContent = ''
    if (!id || !viewer)
      return
    const entry = models.find(m => m.id === id)
    say(`Loading ${entry?.name ?? 'the model'}…`)
    try {
      const data = await lib.modelData(id)
      if (!data)
        throw new Error('That model isn\'t here any more.')
      const info = await viewer.loadModel(data)
      if (gen !== modelGen || !alive)
        return
      say('')
      notice.textContent = termsNotice(modelTerms(info.meta)) ?? ''
      // A clip needs the model first; put it back on.
      if (prefs?.clip)
        await showClip(prefs.clip)
    }
    catch (e) {
      if (gen === modelGen && alive)
        say(`Couldn't load ${entry?.name ?? 'the model'}: ${(e as Error).message}`, 'error')
    }
  }

  async function showClip(key: ClipKey | null) {
    const gen = ++clipGen
    ties.dataset.kind = ''
    ties.textContent = ''
    if (!viewer)
      return
    if (!key) {
      viewer.setClip(null)
      showControls()
      return
    }
    const k = parseKey(key)
    if (!k)
      return
    const remote = k.from !== 'own' && !saved.has(key)
    say(remote ? `Getting ${clipLabel(k.name)} from GitHub…` : `Loading ${clipLabel(k.name)}…`)
    try {
      const spec = await clipSpecFor(lib, key, own, catalog)
      if (gen !== clipGen || !alive)
        return
      if (remote) {
        saved = await lib.savedClips()
        fillClips()
      }
      viewer.setFlip(flipOf(key))
      showTies(viewer.setClip(spec, clipToyOf(key)))
      say('')
      showControls()
    }
    catch (e) {
      if (gen === clipGen && alive) {
        say(`Couldn't play ${clipLabel(k.name)}: ${(e as Error).message}`, 'error')
        viewer.setClip(null)
      }
    }
  }

  async function removeModel(id: string) {
    await lib.removeModel(id)
    models = await lib.models()
    if (prefs && prefs.model === id) {
      prefs.model = models[0]?.id ?? null
      await savePrefs()
      void showModel(prefs.model)
    }
    fillModels()
  }

  async function removeClip(name: string) {
    await lib.removeOwnClip(name)
    own = await lib.ownClips()
    if (prefs && prefs.clip === clipKey('own', name)) {
      prefs.clip = null
      await savePrefs()
      void showClip(null)
    }
    fillClips()
  }

  async function getList() {
    listBtn.disabled = true
    const before = catalog ? catalog.clips.spicy.length + catalog.clips.pack.length : 0
    listNote.textContent = 'Reading the lists on GitHub…'
    try {
      catalog = await lib.refreshCatalog()
      fillClips()
      const now = catalog.clips.spicy.length + catalog.clips.pack.length
      listNote.textContent = `${now > before ? `${now - before} new. ` : 'Nothing new. '}${listNote.textContent}`
    }
    catch (e) {
      fillClips()
      listNote.textContent = `Couldn't check (${(e as Error).message.replace(/\.$/, '')}). The list you have still works.`
    }
    finally {
      listBtn.disabled = false
    }
  }

  async function getPackModel(m: Catalog['models'][number], btn: HTMLButtonElement) {
    btn.disabled = true
    try {
      const entry = await lib.getPackModel(m, (f) => {
        btn.textContent = `${Math.round(f * 100)}%`
      })
      models = await lib.models()
      if (prefs) {
        prefs.model = entry.id
        await savePrefs()
      }
      fillModels()
      fillClips()
      void showModel(entry.id)
    }
    catch (e) {
      btn.disabled = false
      btn.textContent = 'Get'
      say(`Couldn't get ${m.name}: ${(e as Error).message}`, 'error')
    }
  }

  // ─── Events ─────────────────────────────────────────────────────────────
  modelSel.addEventListener('change', () => {
    if (!prefs)
      return
    prefs.model = modelSel.value || null
    void savePrefs()
    void showModel(prefs.model)
  })
  doingSel.addEventListener('change', () => {
    if (!prefs)
      return
    prefs.clip = (doingSel.value || null) as ClipKey | null
    void savePrefs()
    showControls()
    void showClip(prefs.clip)
  })
  toySel.addEventListener('change', () => {
    if (!prefs)
      return
    prefs.toy = toySel.value as ToyMode
    viewer?.setToy(prefs.toy)
    void savePrefs()
  })
  clipToySel.addEventListener('change', () => {
    const clip = prefs?.clip
    if (!prefs || !clip || !viewer)
      return
    const mode = clipToySel.value as ClipToy
    if (mode === 'auto')
      delete prefs.clipToys[clip]
    else
      prefs.clipToys[clip] = mode
    void savePrefs()
    showTies(viewer.setClipToy(mode))
    showControls()
  })
  lookBtn.addEventListener('click', () => {
    if (!prefs)
      return
    prefs.look = !prefs.look
    viewer?.setLook(prefs.look)
    void savePrefs()
    showControls()
  })
  flipBtn.addEventListener('click', () => {
    const clip = prefs?.clip
    if (!prefs || !clip)
      return
    const now = !flipOf(clip)
    if (now === (PICKED.get(clip) ?? false))
      delete prefs.flips[clip]
    else
      prefs.flips[clip] = now
    viewer?.setFlip(now)
    void savePrefs()
    showControls()
  })
  starBtn.addEventListener('click', () => {
    const clip = prefs?.clip
    if (!prefs || !clip)
      return
    prefs.stars = prefs.stars.includes(clip) ? prefs.stars.filter(k => k !== clip) : [...prefs.stars, clip]
    void savePrefs()
    fillClips()
  })
  showAllBox.addEventListener('change', () => {
    if (!prefs)
      return
    prefs.showAll = showAllBox.checked
    void savePrefs()
    fillClips()
  })
  copyStars.addEventListener('click', async () => {
    if (!prefs)
      return
    const picks = prefs.stars.map(key => (flipOf(key) ? { key, flip: true } : { key }))
    try {
      await navigator.clipboard.writeText(JSON.stringify({ picks }, null, 1))
      starNote.textContent = `${prefs.stars.length} starred: copied, with which way round each plays.`
    }
    catch (e) {
      starNote.textContent = `Couldn't copy: ${(e as Error).message}`
    }
  })
  resetBtn.addEventListener('click', () => viewer?.resetCamera())
  if (floatBtn) {
    const showFloat = () => floatBtn.setAttribute('aria-pressed', String(!!ctx.ui.floatingOpen?.()))
    floatBtn.addEventListener('click', () => {
      if (ctx.ui.floatingOpen?.())
        ctx.ui.closeFloating?.()
      else
        ctx.ui.openFloating?.()
      showFloat()
    })
    showFloat()
    const off = ctx.ui.onFloatingChange?.(showFloat)
    if (off)
      cleanups.push(off)
  }
  moreBtn.addEventListener('click', () => openDrawer(drawer.hidden))
  listBtn.addEventListener('click', () => void getList())
  forgetBtn.addEventListener('click', async () => {
    await lib.clearSavedClips()
    saved = new Set()
    fillClips()
    say('Downloaded clips forgotten; they come back when picked again.')
  })
  modelInput.addEventListener('change', async () => {
    const files = [...(modelInput.files ?? [])]
    modelInput.value = ''
    let last: ModelEntry | null = null
    for (const f of files) {
      try {
        say(`Adding ${f.name}…`)
        last = await lib.addModel(f.name, await f.arrayBuffer())
      }
      catch (e) {
        say((e as Error).message, 'error')
      }
    }
    models = await lib.models()
    if (last && prefs) {
      prefs.model = last.id
      await savePrefs()
      fillModels()
      void showModel(last.id)
    }
    else {
      fillModels()
    }
  })
  clipInput.addEventListener('change', async () => {
    const files = [...(clipInput.files ?? [])]
    clipInput.value = ''
    const read = await Promise.all(files.map(async f => ({ name: f.name, text: await f.text() })))
    const n = await lib.addOwnClips(read)
    own = await lib.ownClips()
    fillClips()
    say(n ? `${n} clip${n === 1 ? '' : 's'} added, under Your clips.` : 'None of those were BVH clips.', n ? 'info' : 'error')
  })

  // ─── The stroke and her voice ───────────────────────────────────────────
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

  // ─── Start ──────────────────────────────────────────────────────────────
  void (async () => {
    say('Starting the 3D view…')
    const url = ctx.asset(VIEWER_ASSET)
    try {
      ;[prefs, models, own, catalog, saved] = await Promise.all([lib.prefs(), lib.models(), lib.ownClips(), lib.catalog(), lib.savedClips()])
      if (!alive)
        return
      if (prefs.model && !models.some(m => m.id === prefs!.model))
        prefs.model = models[0]?.id ?? null
      if (!prefs.model && models.length)
        prefs.model = models[0].id
      fillModels()
      fillClips()
      if (!url)
        throw new Error('viewer.mjs is missing from the plugin')
      const create = await loadViewer(url)
      if (!alive)
        return
      viewer = create(view, input)
      viewer.setToy(prefs.toy)
      viewer.setLook(prefs.look)
      say('')
      await showModel(prefs.model)
    }
    catch (e) {
      if (alive)
        say(`The 3D view didn't start: ${(e as Error).message}`, 'error')
      ctx.log('viewer failed', e)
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
