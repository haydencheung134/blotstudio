// Prompt 258 (spec Rev 319 OC-4..OC-8) - auto-release: when the user stops working, BlotStudio lets go of the library (project.sqlite closed, the open-note's
// fingerprint written; Prompt 259: that released note stays until this computer takes the library again) so another computer can open it safely; the next click or key press takes it back. Shared by main (the clock, the
// wait for OneDrive) and the renderer (the setting, the paused card). Plain logic only (no Electron, no Node), so the DB test checks it directly.

import type { LibrarySplitReport } from './librarySplit'
import type { OpenElsewhereReport } from './libraryOpenNote'
// ---------------------------------------------------------------- the setting (OC-4): `Settings > Storage`, `Release the library when idle`
export const RELEASE_IDLE_LABEL = 'Release the library when idle'
export const RELEASE_IDLE_NOTE = 'Lets another computer open the library safely while you are away. Off keeps it until you quit.'
export const RELEASE_IDLE_CHOICES: ReadonlyArray<{ minutes: number; label: string }> = [
  { minutes: 0, label: 'Off' },
  { minutes: 2, label: '2 min' },
  { minutes: 5, label: '5 min' },
  { minutes: 10, label: '10 min' },
  { minutes: 15, label: '15 min' },
  { minutes: 30, label: '30 min' }
]
export const DEFAULT_RELEASE_IDLE_MINUTES = 5

// only a listed value is used; anything else (missing, a typo, an old file) is the default, 5 min
export function normalizeReleaseIdleMinutes(value: unknown): number {
  return typeof value === 'number' && RELEASE_IDLE_CHOICES.some((c) => c.minutes === value) ? value : DEFAULT_RELEASE_IDLE_MINUTES
}

// null = Off (never auto-releases)
export function releaseIdleMs(minutes: number): number | null {
  const m = normalizeReleaseIdleMinutes(minutes)
  return m === 0 ? null : m * 60_000
}

// ---------------------------------------------------------------- the times (DEFAULTs of the prompt; test switches in main/library/autoRelease.ts)
export const MINIMISED_RELEASE_MS = 60_000 // the window minimised this long releases
export const SYNC_WAIT_CHECK_MS = 5_000 // `Waiting for OneDrive…` checks again this often
export const SYNC_WAIT_TOLERANCE_MS = 2_000 // a last save must be this much newer than the local file to count as newer (file times, the commit order)

// ---------------------------------------------------------------- the clock (OC-4, OC-9)
export type ReleaseReason = 'idle' | 'sleep' | 'minimised'

export interface ReleaseClockState {
  now: number
  idleMs: number | null // null = Off
  minimisedMs: number
  lastEditAt: number // the last committed write (or the open / re-take / a typed-input dialog closing / the setting changing: the clock starts again)
  minimisedSince: number | null
  held: boolean // this computer holds a user library's note (not the tutorial, not a review package, not already paused)
  busy: boolean // a typed-input dialog is open or a drag is in progress (the renderer says so)
  inFlight: number // IPC calls running in main (a write in progress)
}

// what releases now (null = nothing). A write in progress, a drag or a typed-input dialog postpones every trigger; Off never releases.
export function releaseDue(s: ReleaseClockState): ReleaseReason | null {
  if (s.idleMs === null || !s.held || s.busy || s.inFlight > 0) return null
  if (s.minimisedSince !== null && s.now - s.minimisedSince >= s.minimisedMs) return 'minimised'
  if (s.now - s.lastEditAt >= s.idleMs) return 'idle'
  return null
}

// ---------------------------------------------------------------- the wait for OneDrive (OC-7)
export interface NoteSaves {
  computer: string
  lastSaveAt: string | null
  fingerprint: { size: number; sha256: string } | null // null = the note is still held (no fingerprint yet)
}
export interface LocalFile {
  size: number // -1 = missing
  mtimeMs: number // 0 = missing
  sha256: () => string | null // asked only when needed (a SHA-256 pass over project.sqlite)
}

// Another computer saved later than this computer's project.sqlite and the local file is not that version yet: wait (the newest such note; null = open).
// A released note (with a fingerprint): its last save is newer than the local file AND the local size + SHA-256 differ from its fingerprint. A note still held:
// its last save is newer than the local file (no fingerprint to compare; the file's time catches up when the sync app brings it).
export function syncWaitFor(local: LocalFile, notes: readonly NoteSaves[], tolerance = SYNC_WAIT_TOLERANCE_MS): { computer: string; savedAt: string } | null {
  let best: { computer: string; savedAt: string; t: number } | null = null
  let sha: string | null | undefined
  for (const n of notes) {
    if (!n.lastSaveAt) continue
    const t = Date.parse(n.lastSaveAt)
    if (!Number.isFinite(t) || t <= local.mtimeMs + tolerance) continue
    if (n.fingerprint) {
      if (sha === undefined) sha = local.sha256()
      if (n.fingerprint.size === local.size && sha !== null && n.fingerprint.sha256 === sha) continue
    }
    if (!best || t > best.t) best = { computer: n.computer, savedAt: n.lastSaveAt, t }
  }
  return best ? { computer: best.computer, savedAt: best.savedAt } : null
}

// ---------------------------------------------------------------- changed while paused (OC-8)
export interface ReleaseFingerprint {
  size: number
  mtimeMs: number
  sha256: string | null
}
// size, modified time or SHA-256 differ from this computer's own fingerprint at release (the SHA-256 is read only when size and time agree)
export function changedSinceRelease(atRelease: ReleaseFingerprint, now: { size: number; mtimeMs: number; sha256: () => string | null }): boolean {
  if (atRelease.size !== now.size || Math.abs(atRelease.mtimeMs - now.mtimeMs) > 1) return true
  if (atRelease.sha256 === null) return false
  return now.sha256() !== atRelease.sha256
}

// ---------------------------------------------------------------- the texts (OC-5, OC-7, OC-8)
export const PAUSED_TITLE = 'Paused: library free for other computers'
export const PAUSED_HINT = 'Click anywhere or press a key to continue.'
export const SYNC_WAIT_TITLE = 'Waiting for OneDrive to bring the newest version…'
export const SYNC_WAIT_OPEN_ANYWAY = 'Open this copy anyway'
export const RELOADED_TOAST = 'Library reloaded: it was changed on another computer.'
export function syncWaitText(computer: string, time: string): string {
  return `${computer} saved at ${time}.`
}

// what main tells the renderer
export interface AutoReleaseState {
  paused: boolean
}
// the re-take's answer (library:retake): done (`reloaded`: the file changed while paused; the page loads again), or a question first
export type RetakeResult =
  | { kind: 'done'; reloaded: boolean }
  | { kind: 'split'; report: LibrarySplitReport }
  | { kind: 'openElsewhere'; report: OpenElsewhereReport }
  | { kind: 'waiting'; computer: string; savedAt: string; checkEveryMs: number }
  | { kind: 'failed'; error: string }
export interface RetakeOptions {
  skipSplit?: boolean // `Open with project.sqlite` in the split dialog
  openAnyway?: boolean // `Open anyway` in the open-on-another-computer warning
  openThisCopy?: boolean // `Open this copy anyway` while waiting for OneDrive
}
// the library held at open for the wait (library:getStatus `syncWait`)
export interface SyncWaitReport {
  libraryPath: string
  libraryName: string
  computer: string
  savedAt: string
  checkEveryMs: number
}
