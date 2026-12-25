// Prompt 317 (spec Rev 341 WP-3): the Settings > General switch of the welcome page, shared by the Settings window and the page (a change shows at once).
// Stored in app settings (`playfulGreetings`; default ON, only exactly `false` is off). Prompt 322 (WN-2): `Show the welcome page at start` is gone; a stored value is ignored.
import { useSyncExternalStore } from 'react'

export interface WelcomeSettings {
  playful: boolean
}

let current: WelcomeSettings = { playful: true }
const listeners = new Set<() => void>()
const emit = (): void => listeners.forEach((l) => l())
function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function welcomeSettings(): WelcomeSettings {
  return current
}

export function useWelcomeSettings(): WelcomeSettings {
  return useSyncExternalStore(subscribe, welcomeSettings)
}

export function loadWelcomeSettings(): void {
  void window.api.fileNav
    .readSettings()
    .then((s) => {
      current = { playful: s.playfulGreetings !== false }
      emit()
    })
    .catch(() => undefined)
}

export function setPlayfulGreetings(on: boolean): void {
  current = { ...current, playful: on }
  emit()
  void window.api.fileNav.writeSettings({ playfulGreetings: on }).catch(() => undefined)
}
