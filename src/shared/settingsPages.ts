// Prompt 250 (spec Rev 315 SP-1..SP-5), ST-3 (Prompt 343, spec Rev 358) - the Settings window's pages, in list order and in their groups. `id` is the page's key (kept when a title
// changes: `save` is titled Export); `elementId` is the section element's id (also kept). Pure data.
export type SettingsPageId = 'general' | 'appearance' | 'shortcuts' | 'tutorial' | 'import' | 'display' | 'ladders' | 'antibodies' | 'save' | 'signing' | 'prediction' | 'storage' | 'ai'

export interface SettingsPage {
  id: SettingsPageId
  title: string
  elementId: string
  group: '' | 'Images' | 'Figures' | 'Library' // the heading the page stands under in the list ('' = above the groups)
}

export const SETTINGS_PAGES: readonly SettingsPage[] = [
  { id: 'general', title: 'General', elementId: 'bs-settings-general', group: '' },
  { id: 'appearance', title: 'Appearance', elementId: 'bs-settings-appearance', group: '' },
  { id: 'shortcuts', title: 'Keyboard shortcuts', elementId: 'bs-settings-shortcuts', group: '' },
  { id: 'tutorial', title: 'Tutorials', elementId: 'bs-settings-tutorial-section', group: '' },
  { id: 'import', title: 'Import', elementId: 'bs-settings-import', group: 'Images' }, // `Watch a folder` and the instrument files
  { id: 'display', title: 'Display', elementId: 'bs-settings-display', group: 'Images' },
  { id: 'ladders', title: 'Ladders', elementId: 'bs-settings-ladders', group: 'Images' },
  { id: 'antibodies', title: 'Antibodies', elementId: 'bs-settings-antibodies', group: 'Images' },
  { id: 'save', title: 'Export', elementId: 'bs-settings-export', group: 'Figures' },
  { id: 'signing', title: 'Signing', elementId: 'bs-settings-signing', group: 'Figures' },
  { id: 'prediction', title: 'Text prediction', elementId: 'bs-settings-prediction', group: 'Figures' },
  { id: 'storage', title: 'Storage', elementId: 'bs-settings-storage', group: 'Library' },
  { id: 'ai', title: 'AI assistants', elementId: 'bs-settings-ai', group: 'Library' }
]

// SP-3: the page the first open of a session shows
export const FIRST_SETTINGS_PAGE: SettingsPageId = 'appearance'

export function settingsPage(id: SettingsPageId): SettingsPage {
  return SETTINGS_PAGES.find((p) => p.id === id) ?? SETTINGS_PAGES[0]
}

// the `data-tutorial` value of a page's list entry (a tour step points at it before the control on the page)
export function settingsTabTarget(id: SettingsPageId): string {
  return `settings-page-${id}`
}

// SP-2 keyboard: Up / Down (no wrap), Home / End; any other key: null (not handled)
export function nextSettingsPage(current: SettingsPageId, key: string): SettingsPageId | null {
  const i = SETTINGS_PAGES.findIndex((p) => p.id === current)
  const last = SETTINGS_PAGES.length - 1
  const to = key === 'ArrowDown' ? Math.min(last, i + 1) : key === 'ArrowUp' ? Math.max(0, i - 1) : key === 'Home' ? 0 : key === 'End' ? last : null
  return to === null ? null : SETTINGS_PAGES[to].id
}
