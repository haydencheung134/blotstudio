import { useSyncExternalStore } from 'react'
import { addRecentColor, parseRecentColors } from '../../../shared/recentColors'

// §3.3.1 (rev 203) — ONE recent-colours list for every colour picker, loaded from and persisted to the app settings file
// (the existing settings.json, never the library DB). Recorded when a colour is COMMITTED, not on hover.
let recent: string[] = []
let loaded = false
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

function ensureLoaded(): void {
  if (loaded) return
  loaded = true
  void window.api.fileNav.readSettings().then((settings) => {
    // anything committed while the file was loading stays in front
    const merged = parseRecentColors([...recent, ...(settings.recentColors ?? [])])
    recent = merged
    emit()
  })
}

export function recordRecentColor(color: string): void {
  ensureLoaded()
  const next = addRecentColor(recent, color)
  if (next.join() === recent.join()) return
  recent = next
  emit()
  void window.api.fileNav.writeSettings({ recentColors: next })
}

export function useRecentColors(): string[] {
  ensureLoaded()
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => recent
  )
}
