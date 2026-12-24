import { app, ipcMain } from 'electron'
import { getProjectDb, getProjectRoot, isProjectPaused } from '../project/currentProject'
import { planReadableRename, readableRenameRefusal, runReadableRename } from '../storage/readableRename'
import { figuresForFolder, libraryFilesBlocked, pruneFiguresFolder, restoredFigures, writeFigureFolder, type FigureFolderResult } from '../storage/figuresFolder'
import { markLibraryIndexDirty } from '../storage/libraryIndex'
import { isViewOnly } from '../viewOnly'
import { normalizeFigureBackground, normalizePdfPageSize } from '../../shared/appSettingsTypes'
import type { ExportLayoutRecord } from '../../shared/passport/passportTypes'
import { clearRebuildableCaches, computeStorageUsage } from '../storage/storageUsage'
import { getCacheStatus } from '../storage/cacheBudget'
import { readSettings } from '../settings/appSettings'
import { sweepPausedByCopy } from '../storage/originalsGuard'
import type { CacheStatus, ClearCachesResult, FiguresFolderList, ReadableRenameOutcome, ReadableRenamePreview, StorageUsage } from '../../shared/storageTypes'

// Prompt 148 (SC-2): Settings > Storage. Sizes are computed on demand (never at start-up); Clear caches deletes only rebuildable derived files (storageUsage.ts) and is not a
// data change, so it is not in the undo history.
export function registerStorageIpc(): void {
  ipcMain.handle('storage:getUsage', async (): Promise<StorageUsage | null> => {
    try {
      return await computeStorageUsage(getProjectRoot())
    } catch {
      return null // no library open
    }
  })
  ipcMain.handle('storage:getCacheStatus', async (): Promise<CacheStatus | null> => {
    try {
      return await getCacheStatus(getProjectRoot(), (await readSettings()).cacheLimitGb)
    } catch {
      return null
    }
  })
  // Prompt 259 (Z-1): is the originals clean-up held back by another project*.sqlite copy in the library folder? (false with no library open)
  ipcMain.handle('storage:cleanupPausedByCopy', (): boolean => {
    try {
      return sweepPausedByCopy(getProjectRoot())
    } catch {
      return false
    }
  })
  // Prompt 272 (RN-2): `Give stored files readable names` - how many files (and why not now), then the rename itself after the confirmation
  ipcMain.handle('storage:readableRenamePreview', (): ReadableRenamePreview | null => {
    try {
      const root = getProjectRoot()
      const refusal = readableRenameRefusal(root, { viewOnly: isViewOnly(), paused: isProjectPaused() })
      return { count: refusal ? 0 : planReadableRename(getProjectDb(), root).entries.length, refusal }
    } catch {
      return null
    }
  })
  ipcMain.handle('storage:readableRename', (): ReadableRenameOutcome => {
    const root = getProjectRoot()
    const refusal = readableRenameRefusal(root, { viewOnly: isViewOnly(), paused: isProjectPaused() })
    if (refusal) return { ok: false, message: refusal, renamed: 0, total: 0 }
    const result = runReadableRename(getProjectDb(), root)
    if (result.renamed > 0) markLibraryIndexDirty() // the index links the new names
    return { ok: result.ok, message: result.message, renamed: result.renamed, total: result.total }
  })
  // Prompt 272 (FF-1): one figure into `<library>/Figures/...` (PDF from the SVG given, PNG as given), while the setting is on; and the figures `Write all figures now` writes
  ipcMain.handle('storage:writeFigureFolder', async (_event, request: { panelId: string; svg: string; layout: ExportLayoutRecord | null; png: ArrayBuffer }): Promise<FigureFolderResult> => {
    const settings = await readSettings()
    if (!settings.keepFiguresFolder) return { state: 'skipped', reason: 'the Figures folder is turned off' }
    const root = getProjectRoot()
    const blocked = libraryFilesBlocked(root, isProjectPaused())
    if (blocked) return { state: 'skipped', reason: blocked }
    const result = await writeFigureFolder(getProjectDb(), root, {
      panelId: String(request.panelId),
      svg: String(request.svg),
      layout: request.layout ?? null,
      png: Buffer.from(request.png),
      pageSize: normalizePdfPageSize(settings.pdfPageSize),
      background: normalizeFigureBackground(settings.figureBackground),
      appVersion: app.getVersion()
    })
    if (result.state === 'written') markLibraryIndexDirty()
    return result
  })
  ipcMain.handle('storage:figuresForFolder', async (): Promise<FiguresFolderList> => {
    try {
      const root = getProjectRoot()
      const settings = await readSettings()
      return { enabled: settings.keepFiguresFolder, blocked: libraryFilesBlocked(root, isProjectPaused()), figures: figuresForFolder(getProjectDb()) }
    } catch {
      return { enabled: false, blocked: 'no library is open', figures: [] }
    }
  })
  // FF-1: after a Recycle Bin restore - the restored figures whose folder was removed (the renderer writes them again); after a move to the bin - prune now
  ipcMain.handle('storage:restoredFigures', async (): Promise<Array<{ id: string; name: string }>> => {
    try {
      const root = getProjectRoot()
      if (!(await readSettings()).keepFiguresFolder || libraryFilesBlocked(root, isProjectPaused())) return []
      pruneFiguresFolder(getProjectDb(), root)
      return restoredFigures(getProjectDb(), root)
    } catch {
      return []
    }
  })
  ipcMain.handle('storage:clearCaches', async (): Promise<ClearCachesResult | null> => {
    try {
      return await clearRebuildableCaches(getProjectRoot())
    } catch {
      return null
    }
  })
}
