// §7.1.11 (rev 227) - the per-browser Spill switch, remembered across restarts in app settings (like cropBrowserViewMode). Pure: the main process
// validates what it reads with `normalizeFlatViews`, the renderer merges one browser's change with `withFlatView`.

export type FlatViewBrowser = 'upload' | 'figures'

export interface FlatViewSettings {
  upload: boolean // the Upload-and-Label tree
  figures: boolean // My Figures
}

export const DEFAULT_FLAT_VIEWS: FlatViewSettings = { upload: false, figures: false }

// Anything that is not an object, and any field that is not exactly `true`, falls back to off - independently per browser.
export function normalizeFlatViews(value: unknown): FlatViewSettings {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { ...DEFAULT_FLAT_VIEWS }
  const record = value as Record<string, unknown>
  return { upload: record.upload === true, figures: record.figures === true }
}

export function withFlatView(current: FlatViewSettings, browser: FlatViewBrowser, on: boolean): FlatViewSettings {
  return { ...current, [browser]: on }
}
