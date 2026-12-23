/**
 * What the chat log on screen needs to become the log as it is now, so a
 * reply that is still arriving only touches its own line: the lines already
 * drawn stay as they are (their letters keep moving, a selection stays).
 */
export interface LogPlan {
  /** Lines on screen whose entry is gone. */
  drop: number[]
  /** Entries with no line yet. */
  add: number[]
  /** Lines whose entry has more parts than are drawn: the new parts are added to the end. */
  grow: number[]
  /** Lines whose entry has fewer parts than are drawn (it was rewritten): drawn again. */
  redo: number[]
}

/** `shown`: parts drawn per entry id. `entries`: the log now, oldest first. */
export function logPlan(shown: ReadonlyMap<number, number>, entries: readonly { id: number, parts: { length: number } }[]): LogPlan {
  const plan: LogPlan = { drop: [], add: [], grow: [], redo: [] }
  const ids = new Set<number>()
  for (const e of entries) {
    ids.add(e.id)
    const n = shown.get(e.id)
    if (n === undefined)
      plan.add.push(e.id)
    else if (e.parts.length > n)
      plan.grow.push(e.id)
    else if (e.parts.length < n)
      plan.redo.push(e.id)
  }
  for (const id of shown.keys()) {
    if (!ids.has(id))
      plan.drop.push(id)
  }
  return plan
}

/**
 * Whether the log goes to its end after a change: when the reader was there
 * already (it stays pinned while she answers), or when they just said
 * something. Scrolled up to read, it stays where it is.
 */
export function pinsToEnd(nearEnd: boolean, saidNow: boolean): boolean {
  return nearEnd || saidNow
}
