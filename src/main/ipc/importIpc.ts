import { ipcMain } from 'electron'
import { getProjectDb, getProjectRoot } from '../project/currentProject'
import { commitImport, importFiles } from '../import/importPipeline'
import { kickImageStats } from '../import/imageStats'
import type { CommitImportFile } from '../../shared/importTypes'
import type { ImportDropOptions } from '../../shared/importDrop'
import { scanFolderForImages } from '../import/fileNav'
import { readSettings } from '../settings/appSettings'

export function registerImportIpc(): void {
  ipcMain.handle('import:analyze', async (_event, paths: string[]) => importFiles(getProjectDb(), paths, { experimentalFormats: (await readSettings()).experimentalInstrumentFormats === true }))

  ipcMain.handle('import:scanFolder', (_event, folderPath: string) => scanFolderForImages(folderPath))

  ipcMain.handle('import:commit', async (_event, files: CommitImportFile[], parentId: string | null, folderRootName?: string, options?: ImportDropOptions) => {
    // `formatId` is main-process-only (it routes an original to a registered instrument format): never taken from the renderer
    const result = await commitImport(getProjectDb(), getProjectRoot(), files.map((file) => ({ ...file, formatId: undefined, formatChannelIndex: undefined, tiffResolution: undefined })), parentId, folderRootName, options)
    kickImageStats(getProjectDb(), getProjectRoot(), result.imageIds) // §6B.1: statistics in the background (derived data, never undoable)
    return result
  })
}
