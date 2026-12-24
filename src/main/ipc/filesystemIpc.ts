import { ipcMain } from 'electron'
import { getProjectDb } from '../project/currentProject'
import {
  archiveItem,
  archiveManyItems,
  createFolder,
  CycleError,
  getArchiveCropWarnings,
  listActiveItems,
  listArchivedItems,
  moveItem,
  moveManyItems,
  reorderSiblingItems,
  renameItem,
  getFilesystemItemTagNames,
  replaceFilesystemItemTagNames,
  restoreItem
} from '../db/filesystemRepository'

export function registerFilesystemIpc(): void {
  ipcMain.handle('filesystem:list', () => listActiveItems(getProjectDb()))

  ipcMain.handle('filesystem:createFolder', (_event, parentId: string | null) =>
    createFolder(getProjectDb(), parentId)
  )

  ipcMain.handle('filesystem:rename', (_event, id: string, name: string) => {
    renameItem(getProjectDb(), id, name)
  })

  ipcMain.handle('filesystem:getTagNames', (_event, id: string) => getFilesystemItemTagNames(getProjectDb(), id))
  ipcMain.handle('filesystem:replaceTagNames', (_event, id: string, tagNames: string[]) =>
    replaceFilesystemItemTagNames(getProjectDb(), id, tagNames)
  )

  ipcMain.handle('filesystem:archive', (_event, id: string) => {
    archiveItem(getProjectDb(), id)
  })

  ipcMain.handle('filesystem:getArchiveCropWarnings', (_event, ids: string[]) => {
    return getArchiveCropWarnings(getProjectDb(), ids)
  })

  ipcMain.handle('filesystem:archiveMany', (_event, ids: string[], options) => {
    archiveManyItems(getProjectDb(), ids, options)
  })

  ipcMain.handle('filesystem:move', (_event, id: string, newParentId: string | null) => {
    try {
      moveItem(getProjectDb(), id, newParentId)
      return { ok: true }
    } catch (err) {
      if (err instanceof CycleError) {
        return { ok: false, error: err.message }
      }
      throw err
    }
  })

  ipcMain.handle('filesystem:moveMany', (_event, ids: string[], newParentId: string | null) => moveManyItems(getProjectDb(), ids, newParentId))

  ipcMain.handle('filesystem:reorder', (_event, draggedId: string, targetId: string, placement: 'before' | 'after') =>
    reorderSiblingItems(getProjectDb(), draggedId, targetId, placement)
  )

  // §12.3's Trash view.
  ipcMain.handle('filesystem:listTrash', () => listArchivedItems(getProjectDb()))
  ipcMain.handle('filesystem:restore', (_event, id: string) => {
    restoreItem(getProjectDb(), id)
  })
}
