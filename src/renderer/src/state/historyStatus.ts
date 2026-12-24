import { useSyncExternalStore } from 'react'
import type { HistoryStatus } from '../../../shared/historyTypes'

let status: HistoryStatus = { canUndo: false, canRedo: false }
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot(): HistoryStatus {
  return status
}

export function setHistoryStatus(next: HistoryStatus): void {
  status = next
  notify()
}

export async function refreshHistoryStatus(): Promise<void> {
  setHistoryStatus(await window.api.history.status())
}

export function useHistoryStatus(): HistoryStatus {
  return useSyncExternalStore(subscribe, getSnapshot)
}
