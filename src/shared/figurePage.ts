// UI-14 (Prompt 172, spec Rev 275 amendment): the figure page in the My Figures editor is NEVER themed. The cell range is painted this fixed white in every
// theme, so the editor matches the export (EX-2: every figure PNG on white) and default black cell text stays readable; a cell's own fill paints over it.
// Everything AROUND the page - the row / column header strips and their labels, selection marks, handles, hover icons - follows the theme through
// editorChromeFrom(). Exports never call any of this (they draw their own white background), so they are unchanged.
export const FIGURE_PAGE_FILL = '#ffffff'

export interface EditorChrome {
  header: string // the row / column header strips
  headerText: string // the lane numbers / row letters in them
  accent: string // selection outline, handles, hover "+" icons
  onAccent: string // the "+" stroke on the accent disc
  muted: string // the reorder grip in the outer margin
}

// Light Modern's values, which are exactly the colours the editor drew before UI-14 - so the default theme is pixel-identical.
export const LIGHT_EDITOR_CHROME: EditorChrome = { header: '#f3f4f6', headerText: '#374151', accent: '#2563eb', onAccent: '#ffffff', muted: '#646b78' } // muted: Prompt 277 (SURF-5) moved fg-muted from #6b7280 to #646b78

// `read(token)` returns the current value of `--bs-<token>` ('' when unset). Any unset token keeps its Light Modern value.
export function editorChromeFrom(read: (token: string) => string): EditorChrome {
  const pick = (token: string, fallback: string): string => read(token).trim() || fallback
  return {
    header: pick('bg-sunken', LIGHT_EDITOR_CHROME.header),
    headerText: pick('text-2', LIGHT_EDITOR_CHROME.headerText),
    accent: pick('accent-fill', LIGHT_EDITOR_CHROME.accent), // SURF-3 (Prompt 277): the fill under on-accent text (the dark themes' accent is lighter)
    onAccent: pick('on-accent', LIGHT_EDITOR_CHROME.onAccent),
    muted: pick('fg-muted', LIGHT_EDITOR_CHROME.muted)
  }
}

// A #rgb / #rrggbb colour at an alpha, as rgba(); anything else (a named colour, rgb()) is returned as given.
export function withAlpha(colour: string, alpha: number): string {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(colour.trim())
  if (!m) return colour
  const hex = m[1].length === 3 ? m[1].replace(/./g, (c) => c + c) : m[1]
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16))
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}
