// Prompt 167 (spec 10C RP-6) - the renderer's ONE view-only state: the review package open in place of a library (null = an ordinary library). Main refuses
// every user-data write on its own; this state hides / disables the edit controls (tooltip `View only`) and short-circuits `runMutation`.
import { useSyncExternalStore } from 'react'
import type { ReviewPackageSession } from '../../../shared/libraryTypes'

export const VIEW_ONLY_TIP = 'View only'

let session: ReviewPackageSession | null = null
const listeners = new Set<() => void>()

export function setReviewSession(next: ReviewPackageSession | null): void {
  session = next
  listeners.forEach((l) => l())
}
export function reviewSession(): ReviewPackageSession | null {
  return session
}
export function isViewOnlyNow(): boolean {
  return session !== null
}
function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export function useReviewSession(): ReviewPackageSession | null {
  return useSyncExternalStore(subscribe, reviewSession)
}
export function useViewOnly(): boolean {
  return useReviewSession() !== null
}
// a main-side refusal that reached the renderer (a control not hidden here): `ViewOnlyError: View only`
export function isViewOnlyError(error: unknown): boolean {
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error)
  return /ViewOnlyError|View only/.test(text)
}
