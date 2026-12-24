// §8.9.15 - the Quantify profile plots and bar graph show automatically once a region exists; the user's MANUAL hide is remembered for the session (it
// survives switching images / channels and leaving and re-entering Quantify, and resets when the app restarts). One tiny external store, so the
// Inspector and anything else that wants it read the same flags.
import { useSyncExternalStore } from 'react'

interface Visibility {
  plotsHidden: boolean
  barHidden: boolean
}

let state: Visibility = { plotsHidden: false, barHidden: false }
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
function snapshot(): Visibility {
  return state
}
function set(patch: Partial<Visibility>): void {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}

export function setPlotsHidden(hidden: boolean): void {
  set({ plotsHidden: hidden })
}
export function setBarHidden(hidden: boolean): void {
  set({ barHidden: hidden })
}
export function useQuantPlotsVisibility(): Visibility {
  return useSyncExternalStore(subscribe, snapshot)
}
