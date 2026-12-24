import { ipcMain } from 'electron'
import path from 'node:path'
import { getProjectDb, getProjectRoot } from '../project/currentProject'
import { commitAcquisition } from '../import/acquisitionCommit'
import { AcquisitionRequestError, validateAcquisitionRequest, validateFileRequest, validateFolderRequest, validateZipRequest } from '../import/acquisitionValidate'
import { commitFormatFile } from '../import/formatAcquisition'
import { readSettings } from '../settings/appSettings'
import { commitAcquisitionZip } from '../import/zipImport'
import { analyseChannelFolder, commitChannelFolder } from '../import/folderAcquisition'
import { getAcquisitionInfo } from '../db/acquisitionRepository'
import { kickImageStats } from '../import/imageStats'
import type { CommitAcquisitionResult } from '../../shared/acquisitionTypes'

// Prompt 118 - `acquisition:commit`: ONE undo step for the whole acquisition (all images, sets and acquisitions rows). The arguments are validated and
// rebuilt (acquisitionValidate.ts) before anything touches the library; a malformed request returns { ok: false, error } and changes nothing.
// §6B.1: statistics for the new images are computed in the background after the commit (derived data, never undoable).
function withStats(result: CommitAcquisitionResult): CommitAcquisitionResult {
  if (result.createdImageIds.length > 0) kickImageStats(getProjectDb(), getProjectRoot(), result.createdImageIds)
  return result
}

export function registerAcquisitionIpc(): void {
  ipcMain.handle('acquisition:commit', async (_event, descriptor: unknown, choices: unknown, parentId: unknown): Promise<CommitAcquisitionResult> => {
    try {
      const request = validateAcquisitionRequest(descriptor, choices, parentId)
      return withStats(await commitAcquisition(getProjectDb(), getProjectRoot(), request.descriptor, request.choices, request.parentId))
    } catch (error) {
      if (error instanceof AcquisitionRequestError) {
        return { ok: false, error: error.message, createdImageIds: [], createdSetIds: [], acquisitionIds: [], joinedExistingImageIds: [], members: [], skippedCount: 0, nothingNew: true, failed: [] }
      }
      throw error
    }
  })

  // Prompt 119 - an acquisition inside a zip. The renderer sends only the zip's path and the user's ticks; main re-reads the archive (safe reader),
  // extracts to its own temp folder, commits ONE undo step for the whole zip and removes the temp folder.
  ipcMain.handle('acquisition:commitZip', async (_event, zipPath: unknown, choices: unknown, parentId: unknown): Promise<CommitAcquisitionResult> => {
    try {
      const request = validateZipRequest(zipPath, choices, parentId)
      return withStats(await commitAcquisitionZip(getProjectDb(), getProjectRoot(), request.zipPath, request.choices, request.parentId))
    } catch (error) {
      if (error instanceof AcquisitionRequestError) {
        return { ok: false, error: error.message, createdImageIds: [], createdSetIds: [], acquisitionIds: [], joinedExistingImageIds: [], members: [], skippedCount: 0, nothingNew: true, failed: [] }
      }
      throw error
    }
  })

  // Prompt 120 - a folder of same-stem channel TIFFs (the same preview card as a zip). The renderer sends only the folder path and the user's ticks.
  ipcMain.handle('acquisition:analyseFolder', (_event, folderPath: unknown) => {
    if (typeof folderPath !== 'string' || folderPath.length > 4096 || !path.isAbsolute(folderPath)) throw new AcquisitionRequestError('Invalid acquisition request: folderPath must be an absolute path')
    return analyseChannelFolder(getProjectDb(), folderPath)
  })
  ipcMain.handle('acquisition:commitFolder', async (_event, folderPath: unknown, choices: unknown, parentId: unknown): Promise<CommitAcquisitionResult> => {
    try {
      const request = validateFolderRequest(folderPath, choices, parentId)
      return await commitChannelFolder(getProjectDb(), getProjectRoot(), request.folderPath, request.choices, request.parentId)
    } catch (error) {
      if (error instanceof AcquisitionRequestError) {
        return { ok: false, error: error.message, createdImageIds: [], createdSetIds: [], acquisitionIds: [], joinedExistingImageIds: [], members: [], skippedCount: 0, nothingNew: true, failed: [] }
      }
      throw error
    }
  })

  // Prompts 130 / 131 - ONE file read by a registered instrument format (Typhoon .gel, Bio-Rad .1sc). A SYNTHETIC-ONLY format needs the `Experimental instrument formats` setting.
  ipcMain.handle('acquisition:commitFile', async (_event, filePath: unknown, choices: unknown, parentId: unknown): Promise<CommitAcquisitionResult> => {
    const refused = (error: string): CommitAcquisitionResult => ({ ok: false, error, createdImageIds: [], createdSetIds: [], acquisitionIds: [], joinedExistingImageIds: [], members: [], skippedCount: 0, nothingNew: true, failed: [] })
    try {
      const request = validateFileRequest(filePath, choices, parentId)
      return withStats(await commitFormatFile(getProjectDb(), getProjectRoot(), request.filePath, request.choices, request.parentId, (await readSettings()).experimentalInstrumentFormats === true))
    } catch (error) {
      if (error instanceof AcquisitionRequestError) return refused(error.message)
      throw error
    }
  })

  // Prompt 120 - the Inspector's Acquisition section (read-only).
  ipcMain.handle('acquisition:getInfo', (_event, imageId: unknown) => (typeof imageId === 'string' ? getAcquisitionInfo(getProjectDb(), imageId) : null))
}
