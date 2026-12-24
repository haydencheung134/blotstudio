// Prompt 284 (K-12): the ONE remembered figure format (settings.json `figureSaveFormat`) shared by My Figures `Finish ▾` and the Gallery's right-click menu, so the
// format row of either menu shows and changes the same value. Read once from the settings file; a change is written back at once.
import { useSyncExternalStore } from 'react'
import type { FigureSaveFormat } from '../components/figures/finishMenu'

let format: FigureSaveFormat = 'png'
let loaded = false
const listeners = new Set<() => void>()

function notify(): void {
  for (const l of listeners) l()
}

const asFormat = (value: unknown): FigureSaveFormat => (value === 'svg' || value === 'tiff' || value === 'pdf' ? value : 'png')

function load(): void {
  if (loaded) return
  loaded = true
  void window.api.fileNav
    .readSettings()
    .then((s) => {
      format = asFormat(s.figureSaveFormat)
      notify()
    })
    .catch(() => undefined)
}

function subscribe(listener: () => void): () => void {
  load()
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getFigureSaveFormat(): FigureSaveFormat {
  load()
  return format
}

export function setFigureSaveFormat(next: FigureSaveFormat): void {
  loaded = true
  if (next === format) return
  format = next
  notify()
  void window.api.fileNav.writeSettings({ figureSaveFormat: next }).catch(() => undefined)
}

export function useFigureSaveFormat(): FigureSaveFormat {
  return useSyncExternalStore(subscribe, getFigureSaveFormat)
}
