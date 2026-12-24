// Prompt 273 (SH-1): `Share` from anywhere (My Figures, Finish ▾, the Gallery, the image browser) asks for the ONE share dialog (ShareHost in App.tsx).
// A tiny store: the menus only name what is shared; the dialog does the rest.
import { useSyncExternalStore } from 'react'
import type { ShareTarget } from '../../../shared/shareTypes'

let pending: ShareTarget | null = null
const listeners = new Set<() => void>()

export function requestShare(target: ShareTarget): void {
  pending = target
  listeners.forEach((l) => l())
}

export function clearShareRequest(): void {
  pending = null
  listeners.forEach((l) => l())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useShareRequest(): ShareTarget | null {
  return useSyncExternalStore(subscribe, () => pending)
}
