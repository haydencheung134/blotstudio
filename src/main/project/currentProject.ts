import type Database from 'better-sqlite3'
import { openOrCreateProjectDatabase } from '../db/connection'
import { registerOriginalsSweep } from '../storage/originalsSweep'
import { runDisplayMigrationPhase2 } from '../db/displayMigration'
import { setViewOnly } from '../viewOnly'
import { onCommittedWrite } from '../db/mutate'
import { countOpenNoteSave, releaseOpenNote } from '../library/openNote'

// Prompt 257 (OC-1): the open-note's save counter (counts only while this computer holds a note). Prompt 258 (OC-4): and the auto-release's idle clock
let editListener: (() => void) | null = null
export function onLibraryEdit(listener: (() => void) | null): void {
  editListener = listener
}
// Prompt 272 (LI-1): the Library index is rewritten at most once a minute after a committed write (wired in index.ts, so this module imports none of it)
let indexListener: (() => void) | null = null
let openedListener: ((root: string) => void) | null = null
export function onLibraryIndexEdit(listener: (() => void) | null, opened: ((root: string) => void) | null = null): void {
  indexListener = listener
  openedListener = opened
}
onCommittedWrite(() => {
  countOpenNoteSave()
  editListener?.()
  indexListener?.()
})

// Prompt 286 (K-19): the watch folder follows the library: started when a user library opens (or is re-taken), stopped when it pauses or closes
export type LibraryLifecycleEvent = 'opened' | 'paused' | 'closed'
const lifecycleListeners = new Set<(event: LibraryLifecycleEvent, root: string | null) => void>()
export function onLibraryLifecycle(listener: (event: LibraryLifecycleEvent, root: string | null) => void): () => void {
  lifecycleListeners.add(listener)
  return () => lifecycleListeners.delete(listener)
}
function emitLifecycle(event: LibraryLifecycleEvent, root: string | null): void {
  for (const listener of lifecycleListeners) {
    try {
      listener(event, root)
    } catch {
      // a listener never stops the library opening or closing
    }
  }
}

let db: Database.Database | null = null
let projectRoot: string | null = null
// Prompt 258 (OC-5): released by the auto-release - project.sqlite is closed, the root is kept, the window shows the paused card; the library still counts as open
let paused = false

// §0.5 (rev 61) — generalized from the old openDefaultProject() (which only ever pointed at
// defaultDevProjectRoot()) to accept ANY library's project-root folder, since the whole point of
// this feature is that the user picks that folder themselves. openOrCreateProjectDatabase itself
// (db/connection.ts) is unchanged — this is just a new caller passing it a real, user-chosen path
// instead of the one hardcoded dev path. Tracks the opened db/root in this module's own state so
// getProjectDb()/getProjectRoot() below keep working exactly as every existing IPC call site
// already expects, unchanged.
// Prompt 167 (RP-5 / RP-6): `viewOnly` = a review package's cache copy. Its migrations (an OLDER package) still run on open, on that copy; then every user-data
// write is refused, and neither the originals sweep nor the background display migration runs.
export function openProjectAt(root: string, options: { viewOnly?: boolean } = {}): Database.Database {
  setViewOnly(false)
  paused = false
  projectRoot = root
  db = openOrCreateProjectDatabase(root, { backup: !options.viewOnly }) // Prompt 177: a package cache copy is upgraded without a backup (RP-7)
  if (options.viewOnly) {
    setViewOnly(true)
    emitLifecycle('closed', null)
    return db
  }
  // §8.3.4.2 retention: sweep unreachable replaced originals now and whenever history rows are dropped.
  registerOriginalsSweep(db, root)
  void runDisplayMigrationPhase2(db, root) // R6: finish the old-display-field migration in the background (statistics + fit); also done per image on first view
  openedListener?.(root) // Prompt 272 (LI-1)
  emitLifecycle('opened', root)
  return db
}

// §0.5 — the Library Chooser gate (App.tsx, via library:getStatus) needs to ask this without
// throwing, unlike getProjectDb()/getProjectRoot() below, which are called from deep inside
// existing IPC handlers that only ever run once a project is already known to be open.
export function isProjectOpen(): boolean {
  return db !== null || paused
}

// Prompt 258 (OC-4): the auto-release closes project.sqlite (the same close as quit) and keeps the root; the re-take opens it again with openProjectAt
export function pauseProject(): string | null {
  if (!db || !projectRoot) return null
  db.close()
  db = null
  paused = true
  emitLifecycle('paused', projectRoot)
  return projectRoot
}

export function isProjectPaused(): boolean {
  return paused
}

export function getProjectDb(): Database.Database {
  if (!db) throw new Error('No project is open yet.')
  return db
}

export function getProjectRoot(): string {
  if (!projectRoot) throw new Error('No project is open yet.')
  return projectRoot
}

// §0.5 — releases the SQLite file handle promptly: called both on app.on('before-quit',...) (so a
// cloud-sync client is never left waiting on a lock the visible window closing wouldn't otherwise
// release right away) and before switching to a different library while the app is already
// running (app.relaunch() starts a fresh process, but the OLD process's own handle must be closed
// first, same reasoning). A no-op if nothing is open (before-quit fires even when the Library
// Chooser is showing with no project open at all).
// Prompt 257 (OC-1): this computer's open-note (if it holds one) is released after the file is closed: the fingerprint of project.sqlite is written into it.
// Prompt 258: a paused library is already closed and released. Prompt 259 (Y-1): the released note is left in the folder (quit and switch alike).
export function closeProject(): void {
  if (db) {
    db.close()
    db = null
    projectRoot = null
  }
  if (paused) {
    paused = false
    projectRoot = null
  }
  releaseOpenNote()
  emitLifecycle('closed', null)
}
