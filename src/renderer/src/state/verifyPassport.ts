// Prompt 186 (GA-3) - the `Verify passport` window is opened from Settings > Export (it left the Gallery toolbar). Its open state lives here, outside any window that opens
// it, and it is rendered once at the top of the app (VerifyPassportHost), so the picker and the result survive Settings closing (UI-28: a window that sat inside another one lost its
// result when that one remounted).
import { useSyncExternalStore } from 'react'

let open = false
const listeners = new Set<() => void>()
const emit = (): void => listeners.forEach((l) => l())
function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function openVerifyPassport(): void {
  if (open) return
  open = true
  emit()
}
export function closeVerifyPassport(): void {
  if (!open) return
  open = false
  emit()
}
export function isVerifyPassportOpen(): boolean {
  return open
}
export function useVerifyPassportOpen(): boolean {
  return useSyncExternalStore(subscribe, isVerifyPassportOpen)
}
