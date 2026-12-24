import { BrowserWindow, dialog, ipcMain } from 'electron'
import { getProjectDb, getProjectRoot } from '../project/currentProject'
import { kickImageStats } from '../import/imageStats'
import { analyseReplacement, replaceImage, replaceStatus } from '../db/replaceImageRepository'
import type { ReplaceRequest } from '../../shared/replaceImageTypes'

export function registerReplaceImageIpc(): void {
  // §8.3.4.2 — a native picker restricted to the accepted formats (§8.2); the file is then validated
  // by the same signature check an upload uses.
  ipcMain.handle('replaceImage:pickFile', async (_event, anyFile?: boolean): Promise<string | null> => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const options = {
      title: anyFile === true ? 'Restore image' : 'Replace image',
      properties: ['openFile' as const],
      filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'tif', 'tiff', 'gif', 'svg'] }, ...(anyFile === true ? [{ name: 'All files', extensions: ['*'] }] : [])]
    }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0]
  })
  ipcMain.handle('replaceImage:analyse', (_event, imageId: string, filePath: string) => analyseReplacement(getProjectDb(), getProjectRoot(), String(imageId), String(filePath)))
  // RI-2 / RI-4 (Prompt 162): whether Replace is offered for this image, and its replacement records (oldest first)
  ipcMain.handle('replaceImage:status', (_event, imageId: string) => replaceStatus(getProjectDb(), getProjectRoot(), String(imageId)))
  ipcMain.handle('replaceImage:replace', async (_event, request: ReplaceRequest) => {
    const result = await replaceImage(getProjectDb(), getProjectRoot(), request)
    if (result.ok) kickImageStats(getProjectDb(), getProjectRoot(), [result.newImageId]) // §6B.1: the new image's statistics, in the background if not prepared
    return result
  })
}
