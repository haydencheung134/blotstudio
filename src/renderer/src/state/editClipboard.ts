// §8.3.4.1 — the session-only, in-memory clipboard of `Copy all edits`: a deep snapshot of the open
// image's (or set's) edit data. Same rule as §8.3.4's single-crop clipboard: it is never written to
// disk and is gone when the app closes. Separate from appClipboard on purpose (a different payload).
import { useSyncExternalStore } from 'react'
import type { EditSnapshot } from '../../../shared/editTransferTypes'
import { recordEditsCopy } from './clipboardHistoryStore'

let snapshot: EditSnapshot | null = null
const listeners = new Set<() => void>()

export function setEditClipboard(next: EditSnapshot): void {
  snapshot = next
  for (const listener of listeners) listener()
  // §3.7 — the Clipboard window remembers this bundle (the single slot above stays the ACTIVE clipboard, unchanged).
  recordEditsCopy(summariseSnapshot(next), next.sourceName, next)
}

// §3.7 — a Clipboard-window card made the active clipboard: same slot, NOT a new copy (nothing is recorded).
export function activateEditClipboard(next: EditSnapshot): void {
  snapshot = next
  for (const listener of listeners) listener()
}

export function getEditClipboard(): EditSnapshot | null {
  return snapshot
}

export function useEditClipboard(): EditSnapshot | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => snapshot
  )
}

export function summariseSnapshot(source: EditSnapshot): { crops: number; marks: number; regions: number } {
  return source.images.reduce(
    (total, image) => ({ crops: total.crops + image.crops.length, marks: total.marks + image.marks.length, regions: total.regions + image.regions.length }),
    { crops: 0, marks: 0, regions: 0 }
  )
}

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`

export function describeSnapshot(source: EditSnapshot): string {
  const counts = summariseSnapshot(source)
  return `Copied from "${source.sourceName}": ${plural(counts.crops, 'crop', 'crops')}, ${plural(counts.marks, 'MW mark', 'MW marks')}, ${plural(counts.regions, 'region', 'regions')}`
}
