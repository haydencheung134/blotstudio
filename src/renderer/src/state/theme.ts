import { useSyncExternalStore } from 'react'
import { completeTokens, normalizeThemeId, resolveTheme, SYSTEM_THEME_ID, THEME_TOKEN_NAMES } from '../../../shared/themes'

// TH-2 (Prompt 149): applies a theme to the page - every token as a CSS variable on `:root`, `color-scheme` for native controls, the window background / title bar through the main process,
// and a localStorage mirror so the NEXT start applies the theme before the first paint. `system` follows the OS light / dark setting live. Nothing here touches a project or stored data.
const MIRROR_KEY = 'bs-theme'
let currentId = 'lightModern'
let osQuery: MediaQueryList | null = null
let osListener: (() => void) | null = null

function paint(id: string, osPrefersDark: boolean): void {
  const theme = resolveTheme(id, osPrefersDark)
  const tokens = completeTokens(theme)
  const root = document.documentElement
  // MOT-2 (Prompt 276): no transitions while the theme changes (every themed colour would animate at once); tokens.css turns them off under
  // `data-theme-switching`, a forced style flush applies the new colours with them off, and the next frame gives them back
  root.dataset.themeSwitching = ''
  for (const name of THEME_TOKEN_NAMES) root.style.setProperty(`--bs-${name}`, tokens[name])
  root.style.colorScheme = theme.type
  root.dataset.theme = theme.id
  void getComputedStyle(root).color // flush the style change while transitions are off
  window.requestAnimationFrame(() => {
    delete root.dataset.themeSwitching
  })
  revision++
  for (const listener of listeners) listener()
}

// UI-14 (Prompt 172): canvases that draw chrome in theme colours (the figure editor's headers) redraw when the painted theme changes - including a
// `System` theme following the OS.
let revision = 0
const listeners = new Set<() => void>()
export function useThemeRevision(): number {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => revision
  )
}

export function applyTheme(rawId: unknown): void {
  const id = normalizeThemeId(rawId)
  currentId = id
  const query = window.matchMedia('(prefers-color-scheme: dark)')
  paint(id, query.matches)
  try {
    localStorage.setItem(MIRROR_KEY, id)
  } catch {
    // storage unavailable: the next start paints the default first, then the saved theme
  }
  // follow the OS only while `System` is chosen
  if (osQuery && osListener) osQuery.removeEventListener('change', osListener)
  osQuery = null
  osListener = null
  if (id === SYSTEM_THEME_ID) {
    osQuery = query
    osListener = () => {
      paint(currentId, query.matches)
      void window.api.theme.apply(currentId).catch(() => undefined)
    }
    query.addEventListener('change', osListener)
  }
  void window.api.theme.apply(id).catch(() => undefined) // the window background / title bar
}

// before React renders: the mirrored theme, synchronously (no flash)
export function applyMirroredTheme(): void {
  let id: unknown
  try {
    id = localStorage.getItem(MIRROR_KEY)
  } catch {
    id = null
  }
  paint(normalizeThemeId(id), window.matchMedia('(prefers-color-scheme: dark)').matches)
  currentId = normalizeThemeId(id)
}

// after the window opens: the saved setting is the truth
export function loadSavedTheme(): void {
  void window.api.fileNav
    .readSettings()
    .then((settings) => applyTheme(normalizeThemeId(settings.theme))) // also (re)subscribes `System` to the OS
    .catch(() => undefined)
}
