// Prompt 250 (spec Rev 315 SP-3) - which Settings page shows. Session memory only (never stored): the first open of a session shows Appearance, a later open the page
// shown last; anything that opens Settings at a section calls showSettingsPage(id) first (the tour's Verify step, later `Settings > …` links).
import { useSyncExternalStore } from 'react'
import { FIRST_SETTINGS_PAGE, type SettingsPageId } from '../../../shared/settingsPages'

let page: SettingsPageId = FIRST_SETTINGS_PAGE
const listeners = new Set<() => void>()
function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function showSettingsPage(id: SettingsPageId): void {
  if (page === id) return
  page = id
  listeners.forEach((l) => l())
}
export function currentSettingsPage(): SettingsPageId {
  return page
}
export function useSettingsPage(): SettingsPageId {
  return useSyncExternalStore(subscribe, currentSettingsPage)
}
