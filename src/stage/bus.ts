import type { Prefs } from './library'

/**
 * Her page tells the floating view (mini.ts) what she shows now: the model,
 * the clip, the toy, which way round a clip plays, whether she looks at you.
 * Both read the same saved choices; the page sends a copy each time it saves
 * one, and the floating view follows.
 */
type Listener = (prefs: Prefs) => void
const listeners = new Set<Listener>()

/** Hear each saved change; returns a remover. */
export function onPrefs(fn: Listener): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

export function emitPrefs(prefs: Prefs): void {
  for (const fn of listeners) {
    try {
      fn(JSON.parse(JSON.stringify(prefs)) as Prefs)
    }
    catch {}
  }
}
