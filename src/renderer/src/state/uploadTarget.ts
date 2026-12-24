// Broadcasts "current folder" (per the chosen resolution: the selected item's containing
// folder — itself if a folder is selected, its parent if a non-folder item is selected, else
// root) from wherever selection actually lives (useFilesystemTree) to anything that needs it for
// upload targeting (the canvas drop zone doesn't have its own folder concept, §8.1 — the canvas
// shows an open image for editing, not a folder listing).
import { useSyncExternalStore } from 'react'

let currentFolderId: string | null = null
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot(): string | null {
  return currentFolderId
}

export function setUploadTargetFolderId(id: string | null): void {
  currentFolderId = id
  notify()
}

export function getUploadTargetFolderId(): string | null {
  return currentFolderId
}

export function useUploadTargetFolderId(): string | null {
  return useSyncExternalStore(subscribe, getSnapshot)
}
