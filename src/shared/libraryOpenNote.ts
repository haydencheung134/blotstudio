// Prompt 257 (spec Rev 319 OC-1..OC-3) - the open-note: while a computer holds a library it keeps `.blotstudio-open-<COMPUTER>.json` in the library folder (one file
// per computer, so a sync app never makes conflict copies of one shared note). Before a library opens, another computer's FRESH note (heartbeat newer than 3 min)
// asks first; while open, it shows the `Also open on <COMPUTER>` banner. Shared by main (the note) and the renderer (the dialog and the banner).

export const OPEN_NOTE_PREFIX = '.blotstudio-open-'
export const OPEN_NOTE_SUFFIX = '.json'
export const OPEN_NOTE_FORMAT = 1

// a computer name made safe for a file name (Windows-illegal characters, control characters and spaces become `_`; trailing dots and spaces go)
export function safeComputerName(name: string): string {
  const visible = Array.from(name, (ch) => (ch.charCodeAt(0) < 32 ? '_' : ch)).join('')
  const cleaned = visible.replace(/[<>:"/\\|?*\s]/g, '_').replace(/[. _]+$/, '').slice(0, 64)
  return cleaned || 'computer'
}

export function openNoteFileName(computer: string): string {
  return `${OPEN_NOTE_PREFIX}${safeComputerName(computer)}${OPEN_NOTE_SUFFIX}`
}

// a note file (any computer); temp files (`<note>.tmp-<pid>`) never match
export function isOpenNoteName(name: string): boolean {
  const lower = name.toLowerCase()
  return lower.startsWith(OPEN_NOTE_PREFIX) && lower.endsWith(OPEN_NOTE_SUFFIX) && lower.length > OPEN_NOTE_PREFIX.length + OPEN_NOTE_SUFFIX.length
}

// what the note holds (no user name, path or email: only the computer name, which the warning shows)
export interface OpenNote {
  format: number
  computer: string
  openedAt: string // ISO, when this computer opened the library
  appVersion: string
  heartbeatAt: string // ISO, refreshed every minute while held
  saves: number // the app's committed writes to project.sqlite since open
  lastSaveAt: string | null
  fingerprint: { size: number; sha256: string } | null // null while held; written at release
}

// OC-2: another computer's fresh note, as the warning shows it
export interface OpenElsewhereReport {
  libraryPath: string
  libraryName: string
  computer: string
  openedAt: string
  minutesAgo: number | null // null = `just now` (under a minute, or a heartbeat in the future)
}

export const OPEN_ELSEWHERE_TITLE = 'This library is open on another computer'
export const OPEN_ELSEWHERE_RISK = 'Opening it on two computers at once can split it into two versions.'
export const OPEN_ELSEWHERE_OPEN = 'Open anyway'

export function lastActiveText(minutesAgo: number | null): string {
  return minutesAgo === null ? 'last active just now' : `last active ${minutesAgo} min ago`
}

// `<time>` is formatted by the caller (the renderer's own date format)
export function openElsewhereText(computer: string, time: string, minutesAgo: number | null): string {
  return `${computer} has had it open since ${time} (${lastActiveText(minutesAgo)}).`
}

export function alsoOpenOnText(computer: string): string {
  return `Also open on ${computer}`
}
