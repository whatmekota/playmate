/**
 * Her page's models and clips: the user's own (picked from disk) and test157t's
 * (listed from GitHub, each downloaded the first time it's picked). All kept
 * in the plugin's storage, so they stay on this computer and survive restarts.
 * playmate itself ships none of them.
 */

import type { ClipToy } from '../viewer/api'
import BUILT_IN from './catalog.json'

export interface Store {
  get: <T = unknown>(key: string) => Promise<T | undefined>
  set: (key: string, value: unknown) => Promise<void>
  del: (key: string) => Promise<void>
}
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>

export interface ModelEntry {
  id: string
  name: string
  size: number
  /** Where it came from: picked from disk, or test157t's pack. */
  from: 'own' | 'pack'
}

/** test157t's repositories, made for SillyTavern's VRM extension. */
export const SOURCES = {
  spicy: { repo: 'test157t/Spicy-VRM-Animations', label: 'Spicy VRM Animations', dir: 'animation/' },
  pack: { repo: 'test157t/VRM-Assets-Pack-For-Silly-Tavern', label: 'VRM Assets Pack', dir: 'animation/' },
} as const
export type SourceId = keyof typeof SOURCES
export const AUTHOR = 'test157t'
export const AUTHOR_URL = 'https://github.com/test157t'
export const repoUrl = (s: SourceId) => `https://github.com/${SOURCES[s].repo}`

export interface Catalog {
  fetched: number
  clips: Record<SourceId, string[]>
  /** The example models in the pack ("Do with as you will" -Nitral), with sizes. */
  models: { name: string, path: string, size: number }[]
}

/** A clip's key: where it's from and its file name. */
export type ClipKey = `own:${string}` | `${SourceId}:${string}`
export const clipKey = (from: 'own' | SourceId, name: string) => `${from}:${name}` as ClipKey
export function parseKey(key: string): { from: 'own' | SourceId, name: string } | null {
  const i = key.indexOf(':')
  if (i < 0)
    return null
  const from = key.slice(0, i)
  if (from !== 'own' && !(from in SOURCES))
    return null
  return { from: from as 'own' | SourceId, name: key.slice(i + 1) }
}

const K = {
  models: 'vrm.models',
  model: (id: string) => `vrm.model.${id}`,
  own: 'vrm.ownClips',
  clip: (key: string) => `vrm.clip.${key}`,
  saved: 'vrm.savedClips',
  catalog: 'vrm.catalog',
  prefs: 'vrm.prefs',
}

export interface Prefs {
  model: string | null
  /** The clip shown, or null for the standing pose. */
  clip: ClipKey | null
  toy: 'upright' | 'toward' | 'off'
  /** Clips the user turned round (or back, against a pick's own flip). */
  flips: Record<string, boolean>
  /** Clips the user starred: listed first. */
  stars: string[]
  /** List every clip from test157t, not only the starred and picked ones. */
  showAll: boolean
  /** Her head and eyes follow the camera. */
  look: boolean
  /** The toy in a clip, where the user changed it from "auto". */
  clipToys: Record<string, ClipToy>
}
export const DEFAULT_PREFS: Prefs = { model: null, clip: null, toy: 'upright', flips: {}, stars: [], showAll: true, look: true, clipToys: {} }

const raw = (repo: string, path: string) => `https://raw.githubusercontent.com/${repo}/main/${path.split('/').map(encodeURIComponent).join('/')}`

/** Is this a glTF binary (what a .vrm is)? */
export function isGlb(buf: ArrayBuffer): boolean {
  if (buf.byteLength < 20)
    return false
  const v = new DataView(buf)
  return v.getUint32(0, true) === 0x46546C67
}

export class Library {
  constructor(private store: Store, private fetch: Fetch) {}

  // ─── Prefs ──────────────────────────────────────────────────────────────
  async prefs(): Promise<Prefs> {
    const p = await this.store.get<Partial<Prefs>>(K.prefs)
    return { ...DEFAULT_PREFS, ...p, flips: { ...p?.flips }, clipToys: { ...p?.clipToys }, stars: Array.isArray(p?.stars) ? [...p.stars] : [] }
  }

  async setPrefs(p: Prefs) {
    await this.store.set(K.prefs, p)
  }

  // ─── Models ─────────────────────────────────────────────────────────────
  async models(): Promise<ModelEntry[]> {
    return (await this.store.get<ModelEntry[]>(K.models)) ?? []
  }

  async addModel(name: string, data: ArrayBuffer, from: ModelEntry['from'] = 'own'): Promise<ModelEntry> {
    if (!isGlb(data))
      throw new Error(`${name} isn't a VRM file.`)
    const list = await this.models()
    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
    const entry: ModelEntry = { id, name: name.replace(/\.vrm$/i, ''), size: data.byteLength, from }
    await this.store.set(K.model(id), data)
    await this.store.set(K.models, [...list, entry])
    return entry
  }

  async modelData(id: string): Promise<ArrayBuffer | null> {
    const v = await this.store.get<ArrayBuffer | Blob>(K.model(id))
    if (!v)
      return null
    return v instanceof Blob ? v.arrayBuffer() : v
  }

  async removeModel(id: string) {
    const list = await this.models()
    await this.store.set(K.models, list.filter(m => m.id !== id))
    await this.store.del(K.model(id))
  }

  /** Download one of the pack's example models. */
  async getPackModel(m: Catalog['models'][number], onProgress?: (frac: number) => void): Promise<ModelEntry> {
    const res = await this.fetch(raw(SOURCES.pack.repo, m.path))
    if (!res.ok)
      throw new Error(`GitHub answered ${res.status} for ${m.name}`)
    const total = Number(res.headers.get('content-length')) || m.size
    let buf: ArrayBuffer
    if (res.body && onProgress) {
      const reader = res.body.getReader()
      const parts: Uint8Array[] = []
      let got = 0
      for (;;) {
        const { done, value } = await reader.read()
        if (done)
          break
        parts.push(value)
        got += value.byteLength
        onProgress(Math.min(1, got / total))
      }
      const all = new Uint8Array(got)
      let at = 0
      for (const p of parts) {
        all.set(p, at)
        at += p.byteLength
      }
      buf = all.buffer
    }
    else {
      buf = await res.arrayBuffer()
    }
    return this.addModel(m.name, buf, 'pack')
  }

  // ─── Clips ──────────────────────────────────────────────────────────────
  async ownClips(): Promise<string[]> {
    return (await this.store.get<string[]>(K.own)) ?? []
  }

  /** Keep clips picked from disk (by name; the same name replaces). */
  async addOwnClips(files: { name: string, text: string }[]): Promise<number> {
    const names = new Set(await this.ownClips())
    let n = 0
    for (const f of files) {
      if (!/^\s*HIERARCHY/.test(f.text))
        continue
      await this.store.set(K.clip(clipKey('own', f.name)), f.text)
      names.add(f.name)
      n++
    }
    await this.store.set(K.own, [...names].sort((a, b) => a.localeCompare(b)))
    return n
  }

  async removeOwnClip(name: string) {
    await this.store.set(K.own, (await this.ownClips()).filter(n => n !== name))
    await this.store.del(K.clip(clipKey('own', name)))
  }

  /** Clips from GitHub already downloaded. */
  async savedClips(): Promise<Set<string>> {
    return new Set((await this.store.get<string[]>(K.saved)) ?? [])
  }

  /** A clip's text: kept already, or downloaded now (and kept). Null if it's gone. */
  async clipText(key: ClipKey): Promise<string | null> {
    const kept = await this.store.get<string>(K.clip(key))
    if (typeof kept === 'string')
      return kept
    const k = parseKey(key)
    if (!k || k.from === 'own')
      return null
    const src = SOURCES[k.from]
    const res = await this.fetch(raw(src.repo, src.dir + k.name))
    if (!res.ok)
      throw new Error(`GitHub answered ${res.status} for ${k.name}`)
    const text = await res.text()
    if (!/^\s*HIERARCHY/.test(text))
      throw new Error(`${k.name} isn't a BVH clip`)
    await this.store.set(K.clip(key), text)
    const saved = await this.savedClips()
    saved.add(key)
    await this.store.set(K.saved, [...saved])
    return text
  }

  /** Forget every downloaded clip (they come back when picked again). */
  async clearSavedClips() {
    for (const key of await this.savedClips())
      await this.store.del(K.clip(key))
    await this.store.set(K.saved, [])
  }

  // ─── The list on GitHub ─────────────────────────────────────────────────
  /**
   * The file lists: as last read from GitHub, else the copy built into
   * playmate (names only; GitHub's API allows 60 requests an hour per
   * address, which a shared address can run out of).
   */
  async catalog(): Promise<Catalog> {
    return (await this.store.get<Catalog>(K.catalog)) ?? (BUILT_IN as Catalog)
  }

  /** Read both repositories' file lists from GitHub again (two requests) and keep them. */
  async refreshCatalog(): Promise<Catalog> {
    const tree = async (repo: string) => {
      const res = await this.fetch(`https://api.github.com/repos/${repo}/git/trees/main?recursive=1`, { headers: { Accept: 'application/vnd.github+json' } })
      if (!res.ok)
        throw new Error(res.status === 403 ? 'GitHub says too many requests right now; try again in an hour.' : `GitHub answered ${res.status}`)
      const j = await res.json() as { tree?: { path: string, type: string, size?: number }[] }
      return j.tree ?? []
    }
    const [spicy, pack] = await Promise.all([tree(SOURCES.spicy.repo), tree(SOURCES.pack.repo)])
    const clipsIn = (t: { path: string, type: string }[], dir: string) => t
      .filter(f => f.type === 'blob' && f.path.startsWith(dir) && /\.bvh$/i.test(f.path) && !f.path.slice(dir.length).includes('/'))
      .map(f => f.path.slice(dir.length))
      .sort((a, b) => a.localeCompare(b))
    const cat: Catalog = {
      fetched: Date.now(),
      clips: { spicy: clipsIn(spicy, SOURCES.spicy.dir), pack: clipsIn(pack, SOURCES.pack.dir) },
      models: pack
        .filter(f => f.type === 'blob' && /^model\/[^/]+\.vrm$/i.test(f.path))
        .map(f => ({ name: f.path.slice(6).replace(/\.vrm$/i, ''), path: f.path, size: f.size ?? 0 })),
    }
    await this.store.set(K.catalog, cat)
    return cat
  }
}
