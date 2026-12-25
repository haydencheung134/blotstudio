// Prompt 317 (spec Rev 341 HM-2, WP-3): the two Settings > General switches of the welcome page, shared by the Settings window and the page (a change shows at once).
// Stored in app settings (`showWelcomeAtStart`, `playfulGreetings`; both default ON, only exactly `false` is off).
import { useSyncExternalStore } from 'react'

export interface WelcomeSettings {
  showAtStart: boolean
  playful: boolean
}

let current: WelcomeSettings = { showAtStart: true, playful: true }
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
      current = { showAtStart: s.showWelcomeAtStart !== false, playful: s.playfulGreetings !== false }
      emit()
    })
    .catch(() => undefined)
}

export function setShowWelcomeAtStart(on: boolean): void {
  current = { ...current, showAtStart: on }
  emit()
  void window.api.fileNav.writeSettings({ showWelcomeAtStart: on }).catch(() => undefined)
}

export function setPlayfulGreetings(on: boolean): void {
  current = { ...current, playful: on }
  emit()
  void window.api.fileNav.writeSettings({ playfulGreetings: on }).catch(() => undefined)
}
