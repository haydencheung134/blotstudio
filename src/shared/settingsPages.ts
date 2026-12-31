// Prompt 250 (spec Rev 315 SP-1..SP-5) - the Settings window's pages: one list entry per section, in today's order and titles. `id` is the page's key (kept when a title
// changes); `elementId` is the section element's id (the three older ids kept as they were: bs-settings-export, bs-settings-ai, bs-settings-shortcuts). Pure data.
export type SettingsPageId = 'general' | 'appearance' | 'save' | 'signing' | 'display' | 'storage' | 'import' | 'formats' | 'antibodies' | 'ladders' | 'ai' | 'tutorial' | 'shortcuts' | 'prediction'

export interface SettingsPage {
  id: SettingsPageId
  title: string
  elementId: string
}

export const SETTINGS_PAGES: readonly SettingsPage[] = [
  { id: 'general', title: 'General', elementId: 'bs-settings-general' }, // Prompt 317 (spec Rev 341 HM-2, WP-3): the welcome page's two switches
  { id: 'appearance', title: 'Appearance', elementId: 'bs-settings-appearance' },
  { id: 'save', title: 'Save', elementId: 'bs-settings-export' },
  { id: 'signing', title: 'Signing', elementId: 'bs-settings-signing' }, // Wave 296 OB-S3 (Prompt 298)
  { id: 'display', title: 'Display', elementId: 'bs-settings-display' },
  { id: 'storage', title: 'Storage', elementId: 'bs-settings-storage' },
  { id: 'import', title: 'Import', elementId: 'bs-settings-import' }, // Prompt 286 (K-19): `Watch a folder`
  { id: 'formats', title: 'Instrument file formats', elementId: 'bs-settings-formats' },
  { id: 'antibodies', title: 'Antibody catalogue', elementId: 'bs-settings-antibodies' },
  { id: 'ladders', title: 'Ladders', elementId: 'bs-settings-ladders' }, // LC-1 (Prompt 337)
  { id: 'ai', title: 'AI assistants', elementId: 'bs-settings-ai' },
  { id: 'tutorial', title: 'Tutorial', elementId: 'bs-settings-tutorial-section' },
  { id: 'shortcuts', title: 'Keyboard shortcuts', elementId: 'bs-settings-shortcuts' },
  { id: 'prediction', title: 'Text prediction', elementId: 'bs-settings-prediction' }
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
