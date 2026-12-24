// Prompt 195 (UI-42) - the save indicator's wording: how long ago the last save was, as one pure function (no React, no clock of its own).
// `Saving…` while a write runs is the caller's job; this covers the time after it. Boundaries: under 10 s `just now`, under 1 min whole seconds rounded DOWN to the 10 s step (Prompt 215, UI-42 amended),
// under 1 h whole minutes, then the local clock time. `Before the first save` is the caller's (no time, nothing shown).
const pad2 = (n: number): string => String(n).padStart(2, '0')

export function saveAgeText(lastSaveMs: number, nowMs: number): string {
  const ms = Math.max(0, nowMs - lastSaveMs)
  if (ms < 10000) return 'Saved just now'
  if (ms < 60000) return `Saved ${Math.floor(ms / 10000) * 10} s ago`
  if (ms < 3600000) return `Saved ${Math.floor(ms / 60000)} min ago`
  const when = new Date(lastSaveMs)
  return `Saved at ${pad2(when.getHours())}:${pad2(when.getMinutes())}`
}

// How often the wording must be redrawn: every second under a minute, every 15 s under an hour, never once it shows the clock time.
export function saveAgeTickMs(lastSaveMs: number, nowMs: number): number | null {
  const ms = Math.max(0, nowMs - lastSaveMs)
  if (ms < 60000) return 1000
  if (ms < 3600000) return 15000
  return null
}

// The tooltip's local date and time of the last save.
export function saveTooltip(lastSaveMs: number): string {
  return `Every change is saved the moment you make it. Last save: ${new Date(lastSaveMs).toLocaleString()}`
}
