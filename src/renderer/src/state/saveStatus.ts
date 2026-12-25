import { useSyncExternalStore } from 'react'

// §12.1: no buffered "Save" step — every mutation is durable the instant it happens. The
// micro-indicator reflects whether a write transaction is currently in flight, tracked here as
// an in-flight counter across the IPC boundary (the actual SQLite write is synchronous and fast,
// but the renderer↔main round trip gives a real, if brief, "in flight" window).
let inFlight = 0
// Prompt 195 (UI-42): when the last write SUCCEEDED (null = none yet this session); the title bar says how long ago
let lastSaveAt: number | null = null
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot(): 'saved' | 'saving' {
  return inFlight > 0 ? 'saving' : 'saved'
}

export async function withSaving<T>(fn: () => Promise<T>): Promise<T> {
  inFlight += 1
  notify()
  let succeeded = false
  try {
    const result = await fn()
    succeeded = true
    return result
  } finally {
    inFlight -= 1
    if (succeeded) lastSaveAt = Date.now()
    notify()
  }
}

// Wave 326 (FR-11): right after a library opens, the status shows when it was last changed; a save this session replaces it
export function seedLastSave(ms: number | null): void {
  lastSaveAt = ms
  notify()
}

export function useSaveStatus(): 'saved' | 'saving' {
  return useSyncExternalStore(subscribe, getSnapshot)
}

export function useLastSaveAt(): number | null {
  return useSyncExternalStore(subscribe, () => lastSaveAt)
}
