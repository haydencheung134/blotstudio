// Broadcasts "currently open image" — derived from the SAME selection state useFilesystemTree
// already owns (the tree's selectedId), not a second parallel notion of selection. Mirrors
// uploadTarget.ts's exact pattern: useFilesystemTree computes and broadcasts it whenever
// selectedId/nodeById change; anything outside the tree (the canvas) reads it here.
import { useSyncExternalStore } from 'react'

let openImageId: string | null = null
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot(): string | null {
  return openImageId
}

export function setOpenImageId(id: string | null): void {
  if (id === openImageId) return
  openImageId = id
  notify()
}

// Prompt 275 (SH-11): told on every change of the open image (the first opening of an added shared image)
export function subscribeOpenImage(listener: () => void): () => void {
  return subscribe(listener)
}

export function getOpenImageId(): string | null {
  return openImageId
}

export function useOpenImageId(): string | null {
  return useSyncExternalStore(subscribe, getSnapshot)
}

// Prompt 322 (WN-3): Home clears the tree's selection (the one selection concept above), so no image is open and Prepare shows the welcome page
const clearSelectionListeners = new Set<() => void>()

export function requestClearImageSelection(): void {
  clearSelectionListeners.forEach((l) => l())
}

export function subscribeClearImageSelection(listener: () => void): () => void {
  clearSelectionListeners.add(listener)
  return () => clearSelectionListeners.delete(listener)
}

// Whether the open image was reached through its image set's own headline row (combined composite
// view) rather than as a single layer. Only meaningful when the open image belongs to a set.
let openSetHeadline = false
const headlineListeners = new Set<() => void>()

export function setOpenSetHeadline(value: boolean): void {
  if (value === openSetHeadline) return
  openSetHeadline = value
  for (const listener of headlineListeners) listener()
}

export function useOpenSetHeadline(): boolean {
  return useSyncExternalStore(
    (listener) => {
      headlineListeners.add(listener)
      return () => headlineListeners.delete(listener)
    },
    () => openSetHeadline
  )
}
