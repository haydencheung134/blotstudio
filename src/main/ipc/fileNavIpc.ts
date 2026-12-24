import { BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { appendFileSync, existsSync, statSync } from 'node:fs'
import { buildBrowseOptions } from '../import/browseDialog'
import type { BrowseNativeResult, ImportExtensions } from '../../shared/fileNavTypes'
import { getDrives, getHomeDir, listDirectory, statBatch } from '../import/fileNav'
import { sha256Stream } from '../import/hash'
import { generateThumbnailDataUrl } from '../import/thumbnail'
import { readSettings, writeSettingsPartial } from '../settings/appSettings'
import { offeredInstrumentExtensions } from '../import/formatAcquisition'
import { peekZip } from '../import/zipPeek'
import { getProjectDb } from '../project/currentProject'
import type { AppSettings } from '../../shared/appSettingsTypes'
import { dropFigurePicturesIfOff } from './aiAssistantsIpc'

function isDirectory(path: string): boolean {
  try {
    return existsSync(path) && statSync(path).isDirectory()
  } catch {
    return false
  }
}

// Prompt 255 (FE-1, FE-2): Show in File Explorer. Test-only: BS_TEST_SHELL_LOG=<file> makes this log the call (one JSON line) instead of opening a real window.
export async function showInExplorer(target: unknown, kind: unknown): Promise<string> {
  if (typeof target !== 'string' || target === '' || (kind !== 'folder' && kind !== 'file')) return 'Nothing to show.'
  if (!existsSync(target)) return kind === 'folder' ? 'The folder no longer exists.' : 'The file no longer exists.'
  const log = process.env['BS_TEST_SHELL_LOG']
  if (log) {
    appendFileSync(log, JSON.stringify({ call: kind === 'folder' ? 'openPath' : 'showItemInFolder', path: target }) + '\n')
    return ''
  }
  if (kind === 'file') {
    shell.showItemInFolder(target)
    return ''
  }
  return shell.openPath(target) // '' when it opened, else the system's reason
}

export function registerFileNavIpc(): void {
  ipcMain.handle('fileNav:showInExplorer', (_event, target: unknown, kind: unknown) => showInExplorer(target, kind))
  // §8.2.1 (rev 235): the system's own open dialog (Explorer / Finder). Same window pattern as galleryIpc / replaceImageIpc: parent window, falling back to none.
  ipcMain.handle('fileNav:browseNative', async (_event, startDir?: string): Promise<BrowseNativeResult> => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const experimental = (await readSettings()).experimentalInstrumentFormats === true
    const options = buildBrowseOptions(typeof startDir === 'string' ? startDir : undefined, isDirectory, offeredInstrumentExtensions(experimental))
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    return { canceled: result.canceled, paths: result.canceled ? [] : result.filePaths }
  })
  ipcMain.handle('fileNav:browseFolder', async (_event, startDir?: string): Promise<{ canceled: boolean; path: string | null }> => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const options: Electron.OpenDialogOptions = { title: 'Open folder in the Import strip', properties: ['openDirectory'] }
    if (typeof startDir === 'string' && startDir.trim() !== '' && isDirectory(startDir)) options.defaultPath = startDir
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    return { canceled: result.canceled || result.filePaths.length === 0, path: result.canceled ? null : (result.filePaths[0] ?? null) }
  })
  ipcMain.handle('fileNav:importExtensions', async (): Promise<ImportExtensions> => ({ instrument: offeredInstrumentExtensions((await readSettings()).experimentalInstrumentFormats === true) }))
  // Prompt 136: the hint after a zip (central directory only; validated inside peekZip - a bad argument is simply no hint)
  ipcMain.handle('fileNav:peekZip', (_event, zipPath: unknown) => peekZip(zipPath))
  ipcMain.handle('fileNav:listDirectory', (_event, dirPath: string) => listDirectory(dirPath))
  ipcMain.handle('fileNav:getHomeDir', () => getHomeDir())
  ipcMain.handle('fileNav:getDrives', () => getDrives())
  ipcMain.handle('fileNav:statBatch', (_event, paths: string[]) => statBatch(getProjectDb(), paths))

  // Reused directly — same sha256Stream/generateThumbnailDataUrl already used by the import
  // pipeline (§8.2.2 Stage 2 / the duplicate-resolution modal's thumbnails), just exposed over
  // IPC for the navigator too, not reimplemented.
  ipcMain.handle('fileNav:hashFile', (_event, filePath: string) => sha256Stream(filePath))
  ipcMain.handle('fileNav:generateThumbnail', (_event, filePath: string) => generateThumbnailDataUrl(filePath))

  // Reused directly — same readSettings/writeSettings from Prompt 1 (§0.3).
  ipcMain.handle('fileNav:readSettings', () => readSettings())
  ipcMain.handle('fileNav:writeSettings', async (_event, partial: Partial<AppSettings>) => {
    const safe = { ...partial }
    delete safe.watchFolders // Prompt 286: the watch folder (and its seen list) is written by main only (library:watchFolder* channels)
    const next = await writeSettingsPartial(safe)
    if ('aiAccessEnabled' in partial || 'aiAllow' in partial) dropFigurePicturesIfOff(next) // Prompt 234 (AI-21): unticking / access off deletes the saved figure pictures
    return next
  })
}
