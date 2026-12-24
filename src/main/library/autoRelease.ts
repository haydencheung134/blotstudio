// Prompt 258 (spec Rev 319 OC-4..OC-9) - auto-release and re-take. With `Release the library when idle` not Off, BlotStudio lets go of the library after that time
// with no edits (a committed write) and, Prompt 259 (Y-2), no clicks, key presses or scrolling in the window (mouse moves alone do not count), at once when the PC
// goes to sleep, or when the window has been minimised for 1 min: the IPC gate closes in the same turn as the decision (no call is running: a write in progress
// postpones it, as a drag or a typed-input dialog does), the background display migration is stopped between images, project.sqlite is closed (the quit's close),
// the open-note gets the fingerprint, the save counter and the last save, and stays (Prompt 259, Y-1: until this computer takes the library again). The window shows the paused card; the first click or key press re-takes: split detection, the other computers' notes (a fresh
// one: the warning), the wait for OneDrive (a newer save elsewhere that this file is not yet), then project.sqlite opens again (reloaded everywhere when it
// changed while paused) and the note is written again. Not for the tutorial sample or a review package (they hold no note).
// Test-only switches (OC-10), read only when set, next to those of openNote.ts:
//   BS_AUTO_RELEASE              `off` forces Off (scripts/helpers/realApp.ts sets it for every real-app test that does not ask), `on` = the setting
//   BS_AUTO_RELEASE_IDLE_MS      the idle time used in place of the setting's minutes (when the setting is not Off)
//   BS_AUTO_RELEASE_MINIMISED_MS minimised this long releases; default 60000
//   BS_AUTO_RELEASE_TICK_MS      how often the clock is looked at; default 5000
//   BS_SYNC_WAIT_CHECK_MS        `Waiting for OneDrive…` checks again this often; default 5000
import { app, BrowserWindow, powerMonitor } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { readSettings } from '../settings/appSettings'
import { isProjectOpen, isProjectPaused, onLibraryEdit, openProjectAt, pauseProject, getProjectRoot } from '../project/currentProject'
import { flushLibraryIndex } from '../storage/libraryIndex'
import { stopDisplayMigrationPhase2 } from '../db/displayMigration'
import { closeGate, inFlightCalls, openGate } from './libraryPause'
import { fingerprintOf, freshOtherNote, heldOpenNote, openElsewhereReport, readOtherNotes, releaseOpenNote, takeOpenNote } from './openNote'
import { buildSplitReport, undismissedCopies, watchSplitCopies } from './splitCopies'
import { activeReviewPackage } from '../reviewPackage/reviewSession'
import { isTutorialActive } from '../tutorial/tutorialSession'
import {
  MINIMISED_RELEASE_MS,
  SYNC_WAIT_CHECK_MS,
  changedSinceRelease,
  releaseDue,
  releaseIdleMs,
  syncWaitFor,
  type ReleaseFingerprint,
  type ReleaseReason,
  type RetakeOptions,
  type RetakeResult,
  type SyncWaitReport
} from '../../shared/autoRelease'

const envMs = (name: string, fallback: number): number => {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return fallback
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? n : fallback
}
export const syncWaitCheckMs = (): number => envMs('BS_SYNC_WAIT_CHECK_MS', SYNC_WAIT_CHECK_MS)
const minimisedMs = (): number => envMs('BS_AUTO_RELEASE_MINIMISED_MS', MINIMISED_RELEASE_MS)
const tickMs = (): number => Math.max(50, envMs('BS_AUTO_RELEASE_TICK_MS', 5_000))

function log(message: string): void {
  console.error(`[BlotStudio] auto-release: ${message}`)
}

// ---------------------------------------------------------------- the clock's inputs
let settingMinutes: number | null = null // the setting as last read (null = not read yet)
let lastEditAt = Date.now()
let minimisedSince: number | null = null
let busy = false // the renderer: a typed-input dialog is open or a drag is in progress
let releasing = false
let pausedAt: { root: string; fingerprint: ReleaseFingerprint; reason: ReleaseReason } | null = null

function idleMs(): number | null {
  if ((process.env['BS_AUTO_RELEASE'] ?? '').toLowerCase() === 'off') return null
  const ms = releaseIdleMs(settingMinutes ?? 5)
  if (ms === null) return null
  const override = process.env['BS_AUTO_RELEASE_IDLE_MS']
  return override ? envMs('BS_AUTO_RELEASE_IDLE_MS', ms) : ms
}

// a user library whose note this computer holds (not the tutorial, a review package, or already paused)
function holdsLibrary(): boolean {
  return !!heldOpenNote() && isProjectOpen() && !isProjectPaused() && !activeReviewPackage() && !isTutorialActive()
}

export function restartIdleClock(): void {
  lastEditAt = Date.now()
}

// Prompt 259 (Y-2): a click, a key press or scrolling in the window (the renderer reports it, at most every 500 ms) restarts the clock as an edit does
export function noteUserActivity(): void {
  restartIdleClock()
}

// renderer: a typed-input dialog / a drag (OC-9); the idle clock starts again when it ends
export function setRendererBusy(next: boolean): void {
  if (busy && !next) restartIdleClock()
  busy = next
}

export function isPaused(): boolean {
  return pausedAt !== null
}

function broadcast(): void {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send('autoRelease:changed', { paused: isPaused() })
  }
}

// ---------------------------------------------------------------- the release (OC-4)
function statOf(file: string): { size: number; mtimeMs: number } {
  try {
    const st = fs.statSync(file)
    return { size: st.size, mtimeMs: st.mtimeMs }
  } catch {
    return { size: -1, mtimeMs: 0 }
  }
}

// the gate is already closed (same turn as the decision)
async function release(reason: ReleaseReason): Promise<void> {
  releasing = true
  try {
    await stopDisplayMigrationPhase2() // background work: stopped cleanly between images, never counted as an edit
    while (inFlightCalls() > 0) await new Promise((r) => setTimeout(r, 25)) // nothing can start (gate closed); one that started before the decision ends first
    if (!holdsLibrary()) {
      openGate()
      return
    }
    const root = getProjectRoot()
    await flushLibraryIndex() // Prompt 272 (LI-1): the Library index is brought up to date while the database is still open
    pauseProject()
    const fp = releaseOpenNote({ fingerprint: true }) // the released note stays (Y-1)
    const st = statOf(path.join(root, 'project.sqlite'))
    pausedAt = { root, fingerprint: { size: st.size, mtimeMs: st.mtimeMs, sha256: fp?.sha256 ?? null }, reason }
    log(`released the library (${reason})`)
    broadcast()
  } catch (error) {
    log(`the release failed: ${error instanceof Error ? error.message : String(error)}`)
    if (!isProjectPaused()) openGate()
  } finally {
    releasing = false
  }
}

function tryRelease(reason: ReleaseReason | null): boolean {
  if (!reason || releasing || pausedAt) return false
  closeGate() // same turn: no IPC call can start between the check and the close
  void release(reason)
  return true
}

function state(now = Date.now()): Parameters<typeof releaseDue>[0] {
  return { now, idleMs: idleMs(), minimisedMs: minimisedMs(), lastEditAt, minimisedSince, held: holdsLibrary() && !releasing && !pausedAt, busy, inFlight: inFlightCalls() }
}

async function tick(): Promise<void> {
  try {
    const minutes = (await readSettings()).releaseWhenIdleMinutes
    if (settingMinutes !== null && minutes !== settingMinutes) restartIdleClock() // the setting applies at once; its clock starts now
    settingMinutes = minutes
  } catch {
    // keep the last value
  }
  tryRelease(releaseDue(state()))
}

// sleep: at once (a write in progress ends first; a typed-input dialog postpones it like the other triggers)
async function onSuspend(): Promise<void> {
  for (let i = 0; i < 400 && inFlightCalls() > 0; i++) await new Promise((r) => setTimeout(r, 25))
  const s = state()
  if (s.idleMs === null || !s.held || s.busy || s.inFlight > 0) return
  tryRelease('sleep')
}

function watchWindow(win: BrowserWindow): void {
  win.on('minimize', () => {
    minimisedSince = Date.now()
  })
  const back = (): void => {
    minimisedSince = null
  }
  win.on('restore', back)
  win.on('show', back)
}

let started = false
export function startAutoRelease(): void {
  if (started) return
  started = true
  onLibraryEdit(restartIdleClock) // an edit = a committed write (mutate / undo / redo)
  restartIdleClock() // the window is there: the clock starts now
  void readSettings().then((s) => (settingMinutes = s.releaseWhenIdleMinutes)).catch(() => undefined)
  const timer = setInterval(() => void tick(), tickMs())
  timer.unref?.()
  powerMonitor.on('suspend', () => void onSuspend())
  for (const w of BrowserWindow.getAllWindows()) watchWindow(w)
  app.on('browser-window-created', (_e, w) => watchWindow(w))
}

// ---------------------------------------------------------------- the wait for OneDrive (OC-7), at re-take and at open
export function syncWaitAt(root: string): { computer: string; savedAt: string } | null {
  const file = path.join(root, 'project.sqlite')
  const st = statOf(file)
  const notes = readOtherNotes(root).map((n) => ({ computer: n.note.computer, lastSaveAt: n.note.lastSaveAt, fingerprint: n.note.fingerprint }))
  return syncWaitFor({ size: st.size, mtimeMs: st.mtimeMs, sha256: () => fingerprintOf(file)?.sha256 ?? null }, notes)
}

// ---------------------------------------------------------------- the re-take (OC-6..OC-8)
export async function retake(options: RetakeOptions = {}): Promise<RetakeResult> {
  const p = pausedAt
  if (!p) return { kind: 'done', reloaded: false }
  const root = p.root
  if (!options.skipSplit && (await undismissedCopies(root)).length > 0) return { kind: 'split', report: buildSplitReport(root) } // SD-1, as at open
  if (!options.openAnyway) {
    const other = freshOtherNote(root)
    if (other) return { kind: 'openElsewhere', report: openElsewhereReport(root, other) }
  }
  if (!options.openThisCopy) {
    const wait = syncWaitAt(root)
    if (wait) return { kind: 'waiting', computer: wait.computer, savedAt: wait.savedAt, checkEveryMs: syncWaitCheckMs() }
  }
  const file = path.join(root, 'project.sqlite')
  const now = statOf(file)
  const changed = changedSinceRelease(p.fingerprint, { ...now, sha256: () => fingerprintOf(file)?.sha256 ?? null })
  try {
    openProjectAt(root)
  } catch (error) {
    log(`the re-take could not open the library: ${error instanceof Error ? error.message : String(error)}`)
    return { kind: 'failed', error: 'The library could not be opened again. It may still be in use or not fully synced; try again in a moment.' }
  }
  watchSplitCopies(root)
  takeOpenNote(root)
  pausedAt = null
  restartIdleClock()
  openGate(changed) // changed: the writes that waited are refused (the page loads again before any edit)
  log(changed ? 're-took the library: it was changed on another computer, every view reloads' : 're-took the library')
  broadcast()
  return { kind: 'done', reloaded: changed }
}

// the switch / quit paths while paused: closeProject() ends the pause (the gate opens so nothing waits for ever)
export function endPause(): void {
  if (!pausedAt) return
  pausedAt = null
  openGate(true)
}

// tests: the inputs at a glance
export function autoReleaseSnapshot(): { paused: boolean; reason: ReleaseReason | null; idleMs: number | null; busy: boolean; minimised: boolean; idleForMs: number } {
  return { paused: isPaused(), reason: pausedAt?.reason ?? null, idleMs: idleMs(), busy, minimised: minimisedSince !== null, idleForMs: Date.now() - lastEditAt }
}

// ---------------------------------------------------------------- the same wait at a normal open (after the open-on-another-computer warning)
let heldForSync: SyncWaitReport | null = null

// true = another computer saved a newer version that this project.sqlite is not yet: the library is held (not opened) and `Waiting for OneDrive…` shows
export function holdForSyncWait(root: string): boolean {
  const wait = syncWaitAt(root)
  heldForSync = wait ? { libraryPath: root, libraryName: path.basename(root), computer: wait.computer, savedAt: wait.savedAt, checkEveryMs: syncWaitCheckMs() } : null
  return heldForSync !== null
}

export function heldSyncWait(): SyncWaitReport | null {
  return heldForSync
}

export function releaseHeldSyncWait(): void {
  heldForSync = null
}
