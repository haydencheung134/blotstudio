// Prompt 256 (spec Rev 319 RS-1..RS-3) - restore a missing stored original (Replace image's `Restore`, the image view's `Restore image`) and
// Settings > Storage `Restore from a folder`. Writes only the missing file and its derived caches; no database row (refused in a review package).
import { BrowserWindow, dialog, ipcMain } from 'electron'
import { getProjectDb, getProjectRoot } from '../project/currentProject'
import { checkRestore, missingSummary, restoreFromFolder, restoreImageFile, storedFileMissing } from '../storage/restoreOriginals'
import type { RestoreFolderResult, RestoreProgress } from '../../shared/restoreTypes'

let progress: RestoreProgress | null = null
let cancelRequested = false

export function registerRestoreIpc(): void {
  ipcMain.handle('restore:check', (_event, imageId: string, filePath: string) => checkRestore(getProjectDb(), getProjectRoot(), String(imageId), String(filePath)))
  ipcMain.handle('restore:restore', (_event, imageId: string, filePath: string) => restoreImageFile(getProjectDb(), getProjectRoot(), String(imageId), String(filePath)))
  ipcMain.handle('restore:storedFileMissing', (_event, imageId: string): boolean => {
    try {
      return storedFileMissing(getProjectDb(), getProjectRoot(), String(imageId))
    } catch {
      return false
    }
  })
  ipcMain.handle('restore:missingCount', (): number | null => {
    try {
      return missingSummary(getProjectDb(), getProjectRoot()).count
    } catch {
      return null // no library open
    }
  })
  ipcMain.handle('restore:pickAndRestoreFolder', async (): Promise<RestoreFolderResult | null> => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const options = { title: 'Restore from a folder', properties: ['openDirectory' as const] }
    const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (picked.canceled || picked.filePaths.length === 0) return null
    cancelRequested = false
    progress = { done: 0, total: 0, fileName: '' }
    try {
      return await restoreFromFolder(getProjectDb(), getProjectRoot(), picked.filePaths[0], {
        onProgress: (done, total, fileName) => {
          progress = { done, total, fileName }
        },
        cancelled: () => cancelRequested
      })
    } finally {
      progress = null
    }
  })
  ipcMain.handle('restore:cancelFolder', () => {
    cancelRequested = true
  })
  ipcMain.handle('restore:progress', () => progress)
}
