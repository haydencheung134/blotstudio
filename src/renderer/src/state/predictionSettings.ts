// §3.7 / §8.3.10 (rev 209) — the renderer's single source of truth for which text-prediction kinds are on.
//
// Every field that predicts (SuggestInput's five kinds, the figure-cell editing surfaces, the tag fields) asks THIS module —
// isPredictionEnabled(kind) / usePredictionEnabled(kind) — and nothing else, so one checkbox in the Settings window really does
// switch that field off everywhere. It is a live store: a change notifies every subscriber at once, so inputs that are already
// open react without a restart. A kind that is off shows no ghost text, no dropdown and does no corpus fetch.
//
// Persistence: the existing app settings file (settings.json) through the existing settings IPC — never the library DB. Loaded
// lazily on first use (until it arrives everything is ON, the default); a missing, partial or unreadable stored value also means
// all on (normalizeTextPrediction).
import { useSyncExternalStore } from 'react'
import {
  defaultTextPrediction,
  isKindEnabled,
  normalizeTextPrediction,
  type PredictionKind,
  type TextPredictionSettings
} from '../../../shared/textPredictionSettings'

// The existing settings IPC (fileNav.readSettings / writeSettings). Reached through a narrow accessor so this module also loads
// (as a no-op store) where there is no window, e.g. in the plain-node tests.
interface SettingsIpc {
  readSettings(): Promise<{ textPrediction?: unknown }>
  writeSettings(partial: { textPrediction: TextPredictionSettings }): Promise<unknown>
}
function settingsIpc(): SettingsIpc | undefined {
  return (globalThis as unknown as { window?: { api?: { fileNav?: SettingsIpc } } }).window?.api?.fileNav
}

let current: TextPredictionSettings = defaultTextPrediction()
let loadStarted = false
// The user changed something before the stored value arrived: the stored value must not overwrite that.
let changedLocally = false
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

function persist(): void {
  void settingsIpc()?.writeSettings({ textPrediction: current }).catch(() => {
    // The setting still applies for this session; the next change tries to save again.
  })
}

// Loads the stored value once (idempotent). Called by the first consumer and by the Settings window.
export function loadPredictionSettings(): void {
  if (loadStarted) return
  loadStarted = true
  void settingsIpc()
    ?.readSettings()
    .then((stored) => {
      if (changedLocally) return
      current = normalizeTextPrediction(stored.textPrediction)
      emit()
    })
    .catch(() => {
      // unreadable: keep the defaults (all on)
    })
}

export function getTextPredictionSettings(): TextPredictionSettings {
  return current
}

export function isPredictionEnabled(kind: PredictionKind): boolean {
  return isKindEnabled(current, kind)
}

function update(next: TextPredictionSettings): void {
  changedLocally = true
  current = next
  emit()
  persist()
}

// The master switch. The individual kinds keep their states.
export function setMasterPredictionEnabled(enabled: boolean): void {
  if (current.enabled === enabled) return
  update({ ...current, enabled })
}

export function setPredictionKindEnabled(kind: PredictionKind, enabled: boolean): void {
  if (current.kinds[kind] === enabled) return
  update({ ...current, kinds: { ...current.kinds, [kind]: enabled } })
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

// Live: re-renders the caller whenever any prediction setting changes.
export function usePredictionEnabled(kind: PredictionKind): boolean {
  loadPredictionSettings()
  return isKindEnabled(useSyncExternalStore(subscribe, getTextPredictionSettings), kind)
}

export function useTextPredictionSettings(): TextPredictionSettings {
  loadPredictionSettings()
  return useSyncExternalStore(subscribe, getTextPredictionSettings)
}

// For tests: back to the defaults, nothing persisted.
export function resetPredictionSettingsForTests(): void {
  current = defaultTextPrediction()
  loadStarted = true
  changedLocally = false
  emit()
}
