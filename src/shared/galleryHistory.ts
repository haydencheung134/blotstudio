// rev 232 - the Gallery's own undo / redo of view changes (slot fills, drops, swaps, empties, layout switches). A plain past / present / future stack,
// capped, never persisted, and entirely separate from the figure / database history. Pure.
export const HISTORY_CAP = 100

export interface History<T> {
  past: T[]
  present: T
  future: T[]
}

export function createHistory<T>(present: T): History<T> {
  return { past: [], present, future: [] }
}

// A new present that differs in content: the old one goes on the past stack (oldest dropped past the cap) and redo is cleared.
// One that only differs outside the compared content (e.g. the active slot) replaces the present with no history entry.
export function commit<T>(h: History<T>, next: T, same: (a: T, b: T) => boolean): History<T> {
  if (next === h.present) return h
  if (same(h.present, next)) return { ...h, present: next }
  const past = [...h.past, h.present]
  while (past.length > HISTORY_CAP) past.shift()
  return { past, present: next, future: [] }
}

export function replacePresent<T>(h: History<T>, next: T): History<T> {
  return next === h.present ? h : { ...h, present: next }
}

export function undo<T>(h: History<T>): History<T> {
  if (h.past.length === 0) return h
  return { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] }
}

export function redo<T>(h: History<T>): History<T> {
  if (h.future.length === 0) return h
  return { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) }
}
