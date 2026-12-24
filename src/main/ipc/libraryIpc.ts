import { ipcMain, shell } from 'electron'
import path from 'node:path'
import { isProjectOpen, getProjectRoot } from '../project/currentProject'
import { takeUpgradeNotice } from '../library/upgradeNotice'
import { chooseFolder, createLibrary, fetchLibraryStatus, openLibrary, removeRecentLibrary, resolveOpenElsewhere, resolveSplit, resolveSyncWait, splitDetails } from '../library/libraryActions'
import { autoReleaseSnapshot, endPause, isPaused, noteUserActivity, retake, setRendererBusy } from '../library/autoRelease'
import { otherComputerOnFocus } from '../library/openNote'
import { chooseWatchFolder, dismissWatchNotice, setWatchFolderOptions, setWatchFolderPath, watchFolderNotice, watchFolderSnapshot, watchFolderState } from '../library/watchFolder'
import { heldSplit, newSplitCopiesOnFocus } from '../library/splitCopies'
import { isSplitCopyName, KEPT_NAME_PATTERN, type SplitResolveAction } from '../../shared/librarySplit'
import { activeReviewPackage } from '../reviewPackage/reviewSession'
import { isTutorialActive } from '../tutorial/tutorialSession'

// Prompt 245: only the three answers, with their own fields (anything else is refused)
function splitAction(value: unknown): SplitResolveAction | null {
  if (value === null || typeof value !== 'object') return null
  const v = value as Record<string, unknown>
  if (v['kind'] === 'cancel') return { kind: 'cancel' }
  if (v['kind'] === 'open') return { kind: 'open', dontShowAgain: v['dontShowAgain'] === true }
  if (v['kind'] === 'use' && typeof v['fileName'] === 'string' && isSplitCopyName(v['fileName'])) {
    const keptName = typeof v['keptName'] === 'string' && KEPT_NAME_PATTERN.test(v['keptName']) ? v['keptName'] : undefined
    return { kind: 'use', fileName: v['fileName'], dontShowAgain: v['dontShowAgain'] === true, ...(keptName ? { keptName } : {}) }
  }
  return null
}

// §0.5 — the Library Chooser's own IPC surface (shared/libraryTypes.ts's LibraryApi). Registered
// unconditionally at startup regardless of whether a library is actually open yet — every handler
// below either doesn't touch project.sqlite at all (getStatus/chooseFolder/removeRecentLibrary,
// settings.json-only) or is itself the thing that opens one (openLibrary/createLibrary) — unlike
// every OTHER *Ipc.ts module in this codebase, which all assume a project is already open via
// getProjectDb()/getProjectRoot() at call time.
export function registerLibraryIpc(): void {
  ipcMain.handle('library:getStatus', () => fetchLibraryStatus())
  ipcMain.handle('library:takeUpgradeNotice', () => (isProjectOpen() ? takeUpgradeNotice(getProjectRoot()) : null))
  ipcMain.handle('library:chooseFolder', () => chooseFolder())
  ipcMain.handle('library:openLibrary', (_event, folderPath: string) => openLibrary(folderPath))
  ipcMain.handle('library:createLibrary', (_event, parentFolder: string, name: string) => createLibrary(parentFolder, name))
  ipcMain.handle('library:removeRecentLibrary', (_event, libraryPath: string) => removeRecentLibrary(libraryPath))
  // Prompt 245 (SD-2..SD-6)
  ipcMain.handle('library:splitDetails', () => splitDetails())
  ipcMain.handle('library:resolveSplit', async (_event, action: unknown) => {
    const parsed = splitAction(action)
    if (!parsed) return { ok: false, error: 'Unknown answer.', status: await fetchLibraryStatus() }
    if (parsed.kind === 'use' && isPaused()) endPause() // Prompt 258: `Use … instead` from the paused window's re-take: the swap closes and opens the library itself
    return resolveSplit(parsed)
  })
  ipcMain.handle('library:showSplitInFolder', (_event, fileName: unknown) => {
    const root = heldSplit()?.root ?? (isProjectOpen() ? getProjectRoot() : null)
    if (!root || typeof fileName !== 'string' || path.basename(fileName) !== fileName) return
    shell.showItemInFolder(path.join(root, fileName))
  })
  ipcMain.handle('library:checkSplitOnFocus', () => (isProjectOpen() && !activeReviewPackage() && !isTutorialActive() ? newSplitCopiesOnFocus(getProjectRoot()) : []))
  // Prompt 257 (OC-2)
  ipcMain.handle('library:resolveOpenElsewhere', (_event, kind: unknown) => resolveOpenElsewhere(kind === 'open' ? 'open' : 'cancel'))
  ipcMain.handle('library:checkOpenElsewhereOnFocus', (_event, force: unknown) =>
    isProjectOpen() && !activeReviewPackage() && !isTutorialActive() ? otherComputerOnFocus(getProjectRoot(), force === true) : { checked: true, computer: null }
  )
  // Prompt 258 (OC-4..OC-8)
  ipcMain.handle('library:resolveSyncWait', (_event, kind: unknown) => resolveSyncWait(kind === 'open' ? 'open' : kind === 'check' ? 'check' : 'cancel'))
  ipcMain.handle('library:retake', (_event, options: unknown) => {
    const o = options !== null && typeof options === 'object' ? (options as Record<string, unknown>) : {}
    return retake({ skipSplit: o['skipSplit'] === true, openAnyway: o['openAnyway'] === true, openThisCopy: o['openThisCopy'] === true })
  })
  ipcMain.handle('autoRelease:getState', () => ({ paused: isPaused() }))
  ipcMain.handle('autoRelease:setBusy', (_event, busy: unknown) => setRendererBusy(busy === true))
  ipcMain.handle('autoRelease:activity', () => noteUserActivity()) // Prompt 259 (Y-2): a click, key press or scroll in the window
  ipcMain.handle('autoRelease:snapshot', () => autoReleaseSnapshot()) // tests
  // Prompt 286 (K-19): the watch folder (settings and the card; `library:` = exempt from the pause gate, so the idle pill can ask while paused)
  ipcMain.handle('library:watchFolderState', () => watchFolderState())
  ipcMain.handle('library:watchFolderChoose', () => chooseWatchFolder())
  ipcMain.handle('library:watchFolderUse', (_event, folder: unknown) => {
    if (typeof folder !== 'string' || folder.length === 0 || !isProjectOpen()) return { ok: false, message: 'No folder.' }
    return setWatchFolderPath(getProjectRoot(), folder)
  })
  ipcMain.handle('library:watchFolderSet', (_event, patch: unknown) => {
    const p = patch !== null && typeof patch === 'object' ? (patch as Record<string, unknown>) : {}
    return setWatchFolderOptions({
      ...(typeof p['on'] === 'boolean' ? { on: p['on'] } : {}),
      ...(p['intoId'] === null || typeof p['intoId'] === 'string' ? { intoId: (p['intoId'] as string | null) || null } : {})
    })
  })
  ipcMain.handle('library:watchFolderNotice', () => watchFolderNotice())
  ipcMain.handle('library:watchFolderDismiss', (_event, which: unknown) => dismissWatchNotice(which === 'error' ? 'error' : 'notice'))
  ipcMain.handle('library:watchFolderSnapshot', () => watchFolderSnapshot()) // tests
}
