// §10A - Gallery IPC: the figure list, content hashes + rendition lookup, rendition storage and the retention sweep. Read-only with respect to the
// database (renditions are files under assets/gallery, never rows, never undo history).
import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { getProjectDb, getProjectRoot } from '../project/currentProject'
import { computeFigureHash, createGalleryAlbum, deleteGalleryAlbum, listGalleryAlbums, listGalleryFigures, recordFigureViewed, renameGalleryAlbum, reorderGalleryAlbums, setFigureStarred } from '../db/galleryRepository'
import { haveRenditions, previousHash, readMeta, readRendition, sweepGalleryRenditions, writeMeta, writeRendition } from '../gallery/renditionStore'
import { assertBareFileName, discardBatch, freeFileName, stageFile, stagedPaths, sweepOldBatches } from '../gallery/copyBatches'
import { copyFilesToClipboard } from '../gallery/clipboardFiles'
import type { GalleryFigureMeta, GalleryRenditionInfo, GalleryRenditionKind } from '../../shared/galleryTypes'
import { assertOutsideProtected } from '../viewOnly'

const KINDS = new Set<string>(['thumb', 'view', 'full'])

// Only a folder the user chose in the picker this session may be written to (Gallery `Save to folder`, and its Figure Passports - Prompt 161).
const pickedFolders = new Set<string>()
export function wasFolderPicked(folder: string): boolean {
  return pickedFolders.has(folder)
}

export async function sweepGallery(): Promise<{ removedFigures: number; removedHashes: number }> {
  const live = new Set(listGalleryFigures(getProjectDb()).map((f) => f.id))
  const result = sweepGalleryRenditions(getProjectRoot(), live)
  return { removedFigures: result.removedFigures.length, removedHashes: result.removedHashes.length }
}

export function registerGalleryIpc(): void {
  ipcMain.handle('gallery:list', () => listGalleryFigures(getProjectDb()))

  ipcMain.handle('gallery:renditionInfo', async (_event, figureIds: string[]): Promise<GalleryRenditionInfo[]> => {
    const db = getProjectDb()
    const root = getProjectRoot()
    const out: GalleryRenditionInfo[] = []
    for (const figureId of figureIds) {
      const hash = await computeFigureHash(db, root, figureId)
      if (!hash) continue
      out.push({ figureId, hash, have: haveRenditions(root, figureId, hash), previousHash: previousHash(root, figureId, hash), meta: readMeta(root, figureId, hash) })
    }
    return out
  })

  ipcMain.handle('gallery:getRendition', (_event, figureId: string, hash: string, kind: GalleryRenditionKind): string | null => {
    if (!KINDS.has(kind)) return null
    try {
      const bytes = readRendition(getProjectRoot(), figureId, hash, kind)
      return bytes ? `data:image/png;base64,${bytes.toString('base64')}` : null
    } catch {
      return null
    }
  })

  ipcMain.handle('gallery:saveRendition', async (_event, figureId: string, hash: string, kind: GalleryRenditionKind, data: ArrayBuffer): Promise<boolean> => {
    if (!KINDS.has(kind)) return false
    // A render that finished after the figure changed again must not be stored under the new hash's name.
    const current = await computeFigureHash(getProjectDb(), getProjectRoot(), figureId)
    if (current !== hash) return false
    writeRendition(getProjectRoot(), figureId, hash, kind, new Uint8Array(data))
    return true
  })

  ipcMain.handle('gallery:saveMeta', async (_event, figureId: string, hash: string, meta: GalleryFigureMeta) => {
    if ((await computeFigureHash(getProjectDb(), getProjectRoot(), figureId)) !== hash) return
    writeMeta(getProjectRoot(), figureId, hash, meta)
  })

  ipcMain.handle('gallery:sweep', () => sweepGallery())

  // §10A.5 - copy several figures as FILES / save to a folder. See main/gallery/copyBatches.ts for the temp-file policy.
  const tempDir = (): string => app.getPath('temp')
  try {
    sweepOldBatches(tempDir())
  } catch {
    // housekeeping only
  }
  ipcMain.handle('gallery:stageCopyFile', (_event, batchId: string, fileName: string, data: ArrayBuffer) => {
    stageFile(tempDir(), String(batchId), String(fileName), new Uint8Array(data))
  })
  ipcMain.handle('gallery:copyStagedFiles', async (_event, batchId: string, fileNames: string[]) => {
    const paths = stagedPaths(tempDir(), String(batchId), (Array.isArray(fileNames) ? fileNames : []).map(String))
    await copyFilesToClipboard(paths)
    sweepOldBatches(tempDir(), Date.now(), undefined, String(batchId)) // older batches go; this one stays while the clipboard points at it
  })
  ipcMain.handle('gallery:discardCopyBatch', (_event, batchId: string) => discardBatch(tempDir(), String(batchId)))

  ipcMain.handle('gallery:pickFolder', async (): Promise<string | null> => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const options = { properties: ['openDirectory' as const, 'createDirectory' as const] }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return null
    pickedFolders.add(result.filePaths[0])
    return result.filePaths[0]
  })
  ipcMain.handle('gallery:writeFileInFolder', async (_event, folder: string, fileName: string, data: ArrayBuffer | string): Promise<string> => {
    // Only a folder the user chose in the picker this session may be written to.
    if (!pickedFolders.has(folder)) throw new Error('That folder was not chosen')
    assertOutsideProtected(folder) // Prompt 167 (RP-6): never into an open review package's cache copy
    assertBareFileName(fileName)
    const finalName = freeFileName(folder, fileName)
    await fs.promises.writeFile(path.join(folder, finalName), typeof data === 'string' ? data : Buffer.from(data), typeof data === 'string' ? 'utf8' : undefined)
    return finalName
  })

  // §10A.4 (schema v23) - stars / recents / albums. Plain writes, not undo history.
  ipcMain.handle('gallery:setStarred', (_event, figureId: string, starred: boolean) => setFigureStarred(getProjectDb(), figureId, starred === true))
  ipcMain.handle('gallery:recordViewed', (_event, figureId: string) => recordFigureViewed(getProjectDb(), figureId))
  ipcMain.handle('gallery:listAlbums', () => listGalleryAlbums(getProjectDb()))
  ipcMain.handle('gallery:createAlbum', (_event, name: string, queryJson: string) => createGalleryAlbum(getProjectDb(), String(name), String(queryJson)))
  ipcMain.handle('gallery:renameAlbum', (_event, id: string, name: string) => renameGalleryAlbum(getProjectDb(), id, String(name)))
  ipcMain.handle('gallery:deleteAlbum', (_event, id: string) => deleteGalleryAlbum(getProjectDb(), id))
  ipcMain.handle('gallery:reorderAlbums', (_event, orderedIds: string[]) => reorderGalleryAlbums(getProjectDb(), Array.isArray(orderedIds) ? orderedIds.map(String) : []))
}
