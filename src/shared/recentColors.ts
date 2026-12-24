// §3.3.1 (rev 203) — the "recent colours" list shared by EVERY colour picker and persisted app-wide (settings.json, never
// the library DB). Pure logic only; the renderer store and the main-process settings reader both use it.
import { normaliseHex } from './colorPalette'

export const MAX_RECENT_COLORS = 12

// Record a COMMITTED colour (never a hover): most recent first, de-duplicated case-insensitively (a repeat moves to the
// front), capped at 12. A value that is not a colour leaves the list unchanged.
export function addRecentColor(list: readonly string[], color: string): string[] {
  const hex = normaliseHex(color)
  if (!hex) return [...list]
  return [hex, ...list.filter((entry) => entry.toLowerCase() !== hex)].slice(0, MAX_RECENT_COLORS)
}

// The serialised (persisted) form is a JSON array of '#rrggbb' strings. Anything unreadable becomes an empty list, and a
// hand-edited file is cleaned: invalid entries dropped, duplicates removed, capped.
export function serialiseRecentColors(list: readonly string[]): string {
  return JSON.stringify(parseRecentColors(list))
}

export function parseRecentColors(raw: unknown): string[] {
  let value: unknown = raw
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw)
    } catch {
      return []
    }
  }
  if (!Array.isArray(value)) return []
  const out: string[] = []
  for (const entry of value) {
    const hex = typeof entry === 'string' ? normaliseHex(entry) : null
    if (hex && !out.includes(hex)) out.push(hex)
    if (out.length === MAX_RECENT_COLORS) break
  }
  return out
}
