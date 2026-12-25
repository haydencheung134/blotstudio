import { app, BrowserWindow, dialog } from 'electron'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { openOrCreateProjectDatabase, projectDbPath } from '../db/connection'
import { closeProject, getProjectRoot, isProjectOpen, openProjectAt } from '../project/currentProject'
import { readSettings, recordLibraryOpened, writeSettings } from '../settings/appSettings'
import type { LibraryActionResult, LibraryStatus, RecentLibraryStatus } from '../../shared/libraryTypes'
import { activeReviewPackage } from '../reviewPackage/reviewSession'
import { activeTutorial, endTutorialSession, isTutorialActive } from '../tutorial/tutorialSession'
import { TUTORIAL_LIBRARY_NAME } from '../../shared/tutorialSample'
import { causeOfOpenError, checkLibraryFolder } from './libraryOpenCheck'
import { libraryOpenMessage } from '../../shared/libraryOpenCause'
import { buildSplitReport, dismissCopies, heldSplit, holdForSplit, keptNameFor, listSplitCopies, releaseHeldSplit, stopWatchingSplitCopies, swapCopyIn, watchSplitCopies } from './splitCopies'
import type { LibrarySplitReport, SplitResolveAction } from '../../shared/librarySplit'
import { heldOpenElsewhere, holdForOpenNote, releaseHeldOpenElsewhere, takeOpenNote } from './openNote'
import { heldSyncWait, holdForSyncWait, releaseHeldSyncWait, restartIdleClock } from './autoRelease'

// §0.5 - a found/not-found check, computed fresh every time (never cached/stored): whether
// folderPath is currently a real, reachable BlotStudio library, its own project.sqlite sitting
// directly inside it. Reused by fetchLibraryStatus (for the chooser's per-row grey-out) and
// (openLibrary now asks libraryOpenCheck.ts, which also names WHY a folder cannot be opened - UI-9, Prompt 170).
function isReachableLibrary(folderPath: string): boolean {
  try {
    return fs.existsSync(folderPath) && fs.existsSync(projectDbPath(folderPath))
  } catch {
    return false
  }
}

// Windows/macOS filesystem-illegal characters, stripped rather than rejected outright with a
// per-character error - a plain, forgiving "make this a valid folder name" pass. Trailing dots
// are trimmed too (a Windows-specific quirk: a folder actually created as "Foo." silently becomes
// "Foo" at the OS level, which would otherwise make a later isReachableLibrary check disagree with
// what got created).
const ILLEGAL_NAME_CHARS = /[<>:"/\\|?*]/g

function sanitizeLibraryName(rawName: string): string {
  const noIllegalChars = rawName.replace(ILLEGAL_NAME_CHARS, '')
  const trimmed = noIllegalChars.trim()
  const noTrailingDots = trimmed.replace(/\.+$/, '')
  return noTrailingDots
}

// Wave 326 (FR-11): no 'last saved' value is stored, so the library's last change is the newest modification time of its database file (and the write-ahead file beside it)
function libraryLastSavedMs(root: string): number | null {
  let best: number | null = null
  for (const name of ['project.sqlite', 'project.sqlite-wal']) {
    try {
      const ms = fs.statSync(path.join(root, name)).mtimeMs
      if (best === null || ms > best) best = ms
    } catch {
      // missing file: skip
    }
  }
  return best
}

export async function fetchLibraryStatus(): Promise<LibraryStatus> {
  const settings = await readSettings()
  // Prompt 196 (RP-27): a package entry is found when its `.blotreview` file exists; a library when its folder holds a project.sqlite
  const recentLibraries: RecentLibraryStatus[] = settings.recentLibraries.map((entry) => ({
    ...entry,
    found: entry.kind === 'reviewPackage' ? fs.existsSync(entry.path) : isReachableLibrary(entry.path)
  }))
  const open = isProjectOpen()
  const currentPath = open ? getProjectRoot() : null
  return {
    isOpen: open,
    currentPath,
    lastSavedAt: open && currentPath && !activeReviewPackage() && !isTutorialActive() ? libraryLastSavedMs(currentPath) : null,
    currentName: activeReviewPackage()?.name ?? (isTutorialActive() ? TUTORIAL_LIBRARY_NAME : currentPath ? path.basename(currentPath) : null),
    recentLibraries,
    reviewPackage: activeReviewPackage(),
    tutorial: activeTutorial(), // Prompt 181
    split: open ? null : (heldSplit()?.report ?? null), // Prompt 245 (SD-2): a library held for the split dialog
    openElsewhere: open ? null : heldOpenElsewhere(), // Prompt 257 (OC-2): a library held for the open-on-another-computer warning
    syncWait: open ? null : heldSyncWait() // Prompt 258 (OC-7): a library held while OneDrive brings a newer version saved on another computer
  }
}

export async function chooseFolder(): Promise<string | null> {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  const result = win
    ? await dialog.showOpenDialog(win, { properties: ['openDirectory'] })
    : await dialog.showOpenDialog({ properties: ['openDirectory'] })
  if (result.canceled || result.filePaths.length === 0) return null
  return result.filePaths[0]
}

export async function relaunchApplication(): Promise<void> {
  if (!process.env['ELECTRON_RENDERER_URL']) {
    // Prompt 275 (SH-12): the first launch's own `.blotshare` / `.blotreview` is not handed to the relaunched app again (it was already opened)
    app.relaunch({ args: process.argv.slice(1).filter((a) => !/\.(blotshare|blotreview)$/i.test(a)) })
    app.quit()
    return
  }

  // electron-vite owns the development renderer server. Electron's built-in relaunch restarts
  // only `electron.exe .`; the owning electron-vite/npm process exits with the old Electron child,
  // leaving the relaunched app pointed at a dead ELECTRON_RENDERER_URL and producing a completely
  // white window. Start a fresh dev host instead, explicitly dropping that stale URL so the new
  // electron-vite process supplies its own live one. Packaged builds never take this branch.
  const childEnvironment = { ...process.env }
  delete childEnvironment.ELECTRON_RENDERER_URL
  const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm'

  await new Promise<void>((resolve, reject) => {
    const child = spawn(npmCommand, ['run', 'dev'], {
      cwd: app.getAppPath(),
      detached: true,
      env: childEnvironment,
      shell: process.platform === 'win32',
      stdio: 'ignore',
      windowsHide: true
    })
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })

  app.quit()
}

// §0.5 - the shared "finish opening a library" tail, shared by both openLibrary and createLibrary
// below: record it in settings (lastOpenedLibraryPath + recentLibraries, §0.3), then either open
// it in-process (nothing was open before - the startup-chooser case) or relaunch the whole app
// (something WAS already open - the already-running in-app switch case, per explicit user decision
// not to hot-swap in place, §0.5).
// Prompt 257 (OC-2): opened in this process, another computer's fresh open-note holds the library first (after the split dialog, which comes first) unless
// `openAnyway`; once open, this computer's note is written (OC-1). With a library open, the relaunched launch flow asks.
// Prompt 258 (OC-7): then (DEFAULT after the warning) a newer save on another computer that this project.sqlite is not yet holds it for `Waiting for OneDrive…`
// unless `openThisCopy`.
async function finishOpening(root: string, options: { openAnyway?: boolean; openThisCopy?: boolean } = {}): Promise<LibraryActionResult> {
  const name = path.basename(root)
  if (!isProjectOpen() && !options.openAnyway && holdForOpenNote(root)) return { ok: false, openElsewhere: true }
  if (!isProjectOpen() && !options.openThisCopy && holdForSyncWait(root)) return { ok: false, syncWait: true }
  await recordLibraryOpened({ path: root, name })

  if (isProjectOpen()) {
    if (isTutorialActive()) await endTutorialSession() // Prompt 181: another library chosen during the tutorial ends it (sample deleted, settings put back)
    closeProject()
    await relaunchApplication()
    return { ok: true } // unreachable in practice - app.quit() tears the process down first
  }

  try {
    openProjectAt(root)
    watchSplitCopies(root) // SD-6: the copies present now are known; a new one raises the banner
    takeOpenNote(root) // OC-1
    restartIdleClock() // Prompt 258 (OC-4): the idle clock starts at the open
  } catch (error) {
    // UI-9: the cause, when it is one of the known ones (the check before opening catches most of them)
    const cause = causeOfOpenError(error)
    return { ok: false, error: libraryOpenMessage(cause), ...(cause ? { cause } : {}) }
  }
  return { ok: true }
}

// §0.5's "Open Existing Library" - never creates a library; rejects if folderPath has no
// project.sqlite directly inside it.
// UI-9 (Prompt 170): the reason is found first (read-only), so a library that cannot be opened is neither recorded as opened nor relaunched into.
export async function openLibrary(folderPath: string): Promise<LibraryActionResult> {
  const problem = checkLibraryFolder(folderPath)
  if (problem) return { ok: false, error: libraryOpenMessage(problem.cause, problem), ...problem }
  // Prompt 245 (SD-2): a sync conflict copy beside project.sqlite holds the library for the split dialog (with a library open, the relaunched launch flow asks)
  if (!isProjectOpen() && (await holdForSplit(folderPath))) return { ok: false, split: true }
  return finishOpening(folderPath)
}

// Prompt 245 (SD-2, SD-6): the dialog's report for the library that is held, or for the open library (the banner's `Details`)
export function splitDetails(): LibrarySplitReport | null {
  const held = heldSplit()
  if (held) return held.report
  if (!isProjectOpen() || activeReviewPackage() || isTutorialActive()) return null
  return buildSplitReport(getProjectRoot())
}

// Prompt 245 (SD-2, SD-4, SD-5): the dialog's answer. `open`: the library opens with project.sqlite (with a library already open: nothing changes); `cancel`: the held
// library is let go (the chooser shows); `use`: after the renderer's confirm, the two files are swapped and the library opens (an open library is closed, swapped
// and opened again in this process; the renderer then loads its page again). `dontShowAgain` records every copy shown (SD-5; for `use`, the others).
export async function resolveSplit(action: SplitResolveAction): Promise<{ ok: boolean; error?: string; status: LibraryStatus }> {
  const held = heldSplit()
  const wasOpen = !held && isProjectOpen() && !activeReviewPackage() && !isTutorialActive()
  const root = held?.root ?? (wasOpen ? getProjectRoot() : null)
  if (!root) return { ok: false, error: 'No library is waiting for this answer.', status: await fetchLibraryStatus() }
  const shown = held ? held.report.versions.filter((v) => !v.inUse).map((v) => v.fileName) : listSplitCopies(root).map((c) => c.name)
  if (action.kind === 'cancel') {
    releaseHeldSplit()
    return { ok: true, status: await fetchLibraryStatus() }
  }
  if (action.kind === 'open') {
    if (action.dontShowAgain) await dismissCopies(root, shown)
    releaseHeldSplit()
    if (wasOpen) return { ok: true, status: await fetchLibraryStatus() }
    const result = await finishOpening(root)
    return { ok: result.ok, ...(result.error ? { error: result.error } : {}), status: await fetchLibraryStatus() }
  }
  if (action.dontShowAgain) await dismissCopies(root, shown.filter((name) => name !== action.fileName))
  if (wasOpen) {
    stopWatchingSplitCopies()
    closeProject()
  }
  const failed = swapCopyIn(root, action.fileName, action.keptName && !fs.existsSync(path.join(root, action.keptName)) ? action.keptName : keptNameFor(root))
  if (failed) {
    if (wasOpen) {
      try {
        openProjectAt(root)
        watchSplitCopies(root)
        takeOpenNote(root)
      } catch {
        // left closed: the renderer's reload shows the chooser
      }
    } else if (held) await holdForSplit(root) // the report again, from the files as they are now
    return { ok: false, error: failed, status: await fetchLibraryStatus() }
  }
  releaseHeldSplit()
  if (wasOpen) {
    try {
      openProjectAt(root)
      watchSplitCopies(root)
      takeOpenNote(root)
    } catch (error) {
      const cause = causeOfOpenError(error)
      return { ok: false, error: libraryOpenMessage(cause), status: await fetchLibraryStatus() }
    }
    return { ok: true, status: await fetchLibraryStatus() }
  }
  const result = await finishOpening(root)
  return { ok: result.ok, ...(result.error ? { error: result.error } : {}), status: await fetchLibraryStatus() }
}

// Prompt 257 (OC-2): the warning's answer. `cancel`: the held library is let go (the chooser shows); `open` (Open anyway): it opens and this computer's note is written.
export async function resolveOpenElsewhere(kind: 'open' | 'cancel'): Promise<{ ok: boolean; error?: string; status: LibraryStatus }> {
  const report = heldOpenElsewhere()
  releaseHeldOpenElsewhere()
  if (kind === 'cancel') return { ok: true, status: await fetchLibraryStatus() }
  if (!report) return { ok: false, error: 'No library is waiting for this answer.', status: await fetchLibraryStatus() }
  const result = await finishOpening(report.libraryPath, { openAnyway: true })
  return { ok: result.ok, ...(result.error ? { error: result.error } : {}), status: await fetchLibraryStatus() }
}

// Prompt 258 (OC-7): the wait's answer. `check` (every 5 s): opens by itself when the file now matches, else keeps waiting (ok, still held); `open` (Open this copy
// anyway): opens it as it is; `cancel`: the held library is let go (the chooser shows).
export async function resolveSyncWait(kind: 'check' | 'open' | 'cancel'): Promise<{ ok: boolean; error?: string; status: LibraryStatus }> {
  const report = heldSyncWait()
  if (!report) return { ok: kind === 'cancel', ...(kind === 'cancel' ? {} : { error: 'No library is waiting for this answer.' }), status: await fetchLibraryStatus() }
  if (kind === 'cancel') {
    releaseHeldSyncWait()
    return { ok: true, status: await fetchLibraryStatus() }
  }
  if (kind === 'check' && holdForSyncWait(report.libraryPath)) return { ok: true, status: await fetchLibraryStatus() }
  releaseHeldSyncWait()
  const result = await finishOpening(report.libraryPath, { openAnyway: true, openThisCopy: true })
  return { ok: result.ok, ...(result.error ? { error: result.error } : {}), status: await fetchLibraryStatus() }
}

// §0.5's "Create New Library" - builds <parentFolder>/<sanitizedName>/, rejecting if that path
// already exists and is non-empty (never silently reuses/merges into an existing folder).
// openOrCreateProjectDatabase (called via openProjectAt/finishOpening, or directly below when a
// library is already open and this process needs to create the new one on disk before relaunching
// into it) already creates the folder + project.sqlite + schema - assets/ is deliberately NOT
// pre-created here, it's already lazily created on first upload/import elsewhere in this codebase.
export async function createLibrary(parentFolder: string, name: string): Promise<LibraryActionResult> {
  const sanitized = sanitizeLibraryName(name)
  if (!sanitized) {
    return { ok: false, error: 'Please enter a library name.' }
  }
  const newRoot = path.join(parentFolder, sanitized)
  if (fs.existsSync(newRoot)) {
    const entries = fs.readdirSync(newRoot)
    if (entries.length > 0) {
      return { ok: false, error: `"${sanitized}" already exists in that folder and isn't empty.` }
    }
  }

  // If a library is already open, this whole process is about to relaunch (finishOpening below,
  // via app.relaunch()) - the NEW library must already exist on disk (folder + project.sqlite +
  // schema) before that happens, since the next launch's own flow only auto-opens
  // lastOpenedLibraryPath when its project.sqlite is already found (§0.5's launch-flow pseudocode)
  // - it does not create one. Opened and immediately closed again here, deliberately not through
  // openProjectAt (which would overwrite THIS process's still-in-use currentProject.ts state).
  if (isProjectOpen()) {
    openOrCreateProjectDatabase(newRoot).close()
  }

  return finishOpening(newRoot)
}

export async function removeRecentLibrary(libraryPath: string): Promise<LibraryStatus> {
  const settings = await readSettings()
  const next = { ...settings, recentLibraries: settings.recentLibraries.filter((r) => r.path !== libraryPath) }
  await writeSettings(next)
  return fetchLibraryStatus()
}
