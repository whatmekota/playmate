import type { PluginStatus } from './types'

/** What of the session the rail's dot goes by. */
export interface RailInput {
  running: boolean
  brainState: string
  brainError: string
  safeHold: boolean
  motionLost: boolean
  speaking: boolean
  /** The character's name. */
  name: string
}

/**
 * How she is doing, for the dot on playmate's rail button (playhound's
 * ui.status), so it shows with the panel closed: trouble first, then what
 * she is busy with, else that a session runs. Nothing while none does.
 */
export function railStatus(s: RailInput): PluginStatus | null {
  if (!s.running)
    return null
  if (s.brainState === 'error')
    return { text: 'Brain error', tone: 'error', ...(s.brainError ? { detail: s.brainError } : {}) }
  if (s.safeHold)
    return { text: 'Stopped by the safe word', tone: 'warn', detail: 'Talk to carry on.' }
  if (s.motionLost)
    return { text: 'Motion lost', tone: 'warn', detail: 'Something else took the stroke generator. Take back is in the panel.' }
  if (s.brainState === 'thinking')
    return { text: 'Thinking', tone: 'busy' }
  if (s.speaking)
    return { text: 'Speaking', tone: 'busy' }
  return { text: 'Running', tone: 'ok', ...(s.name ? { detail: `With ${s.name}` } : {}) }
}
