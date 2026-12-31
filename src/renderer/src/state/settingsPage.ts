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
// LC-3 (Prompt 337): open the Settings window at a page from anywhere (App.tsx listens). `focus`: the control that gets the cursor instead of the page's list entry.
const openListeners = new Set<() => void>()
let focusSelector: string | null = null
export function openSettingsAt(id: SettingsPageId, focus: string | null = null): void {
  showSettingsPage(id)
  focusSelector = focus
  openListeners.forEach((l) => l())
}
export function subscribeOpenSettings(listener: () => void): () => void {
  openListeners.add(listener)
  return () => openListeners.delete(listener)
}
// taken once, by the window as it opens
export function takeSettingsFocus(): string | null {
  const selector = focusSelector
  focusSelector = null
  return selector
}
export function currentSettingsPage(): SettingsPageId {
  return page
}
export function useSettingsPage(): SettingsPageId {
  return useSyncExternalStore(subscribe, currentSettingsPage)
}
