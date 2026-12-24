// Prompt 175 (spec Rev 277 FA-3) - the one queue of files opened from Windows, its IPC, and bringing the window forward. The renderer is told when files arrive
// (`openFiles:pending`) and takes them (`openFiles:take`) once a library is open, so files given before the window or a library exists simply wait.
// Prompt 275 (SH-12): BlotStudio's own files (`.blotshare`, `.blotreview`) come through the same queue but are never imported: `.blotshare` -> the SH-4 dialog (main's
// pending share, shown once a library is open), `.blotreview` -> the review package opens (at launch by the launch flow; while running as `Open review package`).
// During the tutorial they are held with the rest and routed when the user's own library is back.
import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { OpenFileQueue } from '../openFiles/openFileQueue'
import { isTutorialActive, saveHeldFiles } from '../tutorial/tutorialSession'
import { appFileKind } from '../../shared/fileAssociations'
import { requestAddShare } from './shareIpc'
import { openReviewPackageFile } from '../reviewPackage/reviewSession'

const queue = new OpenFileQueue()
let launchReviewPackage: string | null = null

function tellOpenFailure(reason: string): void {
  const win = BrowserWindow.getAllWindows()[0]
  const options = { type: 'warning' as const, title: 'BlotStudio', message: reason }
  void (win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options)).catch(() => undefined)
}

// true when the file is one of BlotStudio's own and was routed (not for the import question)
function routeAppFile(file: string): boolean {
  const kind = appFileKind(file)
  if (kind === 'share') {
    requestAddShare(file)
    return true
  }
  if (kind === 'review') {
    if (!app.isReady()) launchReviewPackage = file // the launch flow opens it
    else
      void openReviewPackageFile(file).then((result) => {
        if (!result.ok) tellOpenFailure(result.reason)
      })
    return true
  }
  return false
}

// The launch flow: a `.blotreview` given on the first launch's command line opens now (view only), instead of the remembered library
export async function openLaunchReviewPackage(): Promise<boolean> {
  const file = launchReviewPackage
  launchReviewPackage = null
  if (!file) return false
  const result = await openReviewPackageFile(file)
  if (!result.ok) tellOpenFailure(result.reason)
  return result.ok
}

export function enqueueOpenedFiles(files: readonly string[]): void {
  const own = isTutorialActive() ? [] : files.filter((f) => appFileKind(f) !== null)
  for (const f of own) routeAppFile(f)
  if (!queue.push(files.filter((f) => !own.includes(f)))) return
  if (isTutorialActive()) saveHeldFiles(queue.peek()) // Prompt 181: held for the user's own library, saved as they arrive (a quit or crash keeps them)
  if (!app.isReady()) return // before start-up there is no window yet: the renderer takes the queue when it mounts
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send('openFiles:pending')
}

// Prompt 181: files already queued when the tutorial started (its launch's own command line) are held too
export function holdQueuedFilesForTutorial(): void {
  if (queue.size > 0) saveHeldFiles(queue.peek())
}

// Prompt 181: during the tutorial nothing is handed to the renderer (the sample library must not import them); the queue keeps them
export function takeOpenedFiles(): string[] {
  return isTutorialActive() ? [] : queue.take().filter((f) => !routeAppFile(f))
}

export function bringMainWindowForward(): void {
  const win = BrowserWindow.getAllWindows()[0]
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

export function registerOpenFilesIpc(): void {
  ipcMain.handle('openFiles:take', (): string[] => takeOpenedFiles())
  ipcMain.handle('openFiles:count', (): number => queue.size)
}
