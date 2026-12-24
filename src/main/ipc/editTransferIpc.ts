import { ipcMain } from 'electron'
import { getProjectDb, getProjectRoot } from '../project/currentProject'
import { captureEditSnapshot, currentContentHashes, inspectTransferTarget, pasteEditSnapshotAuto } from '../db/editTransferRepository'
import type { PasteEditsRequest } from '../../shared/editTransferTypes'

export function registerEditTransferIpc(): void {
  // §8.3.4.1 — capture / inspect / hashes are read-only; paste is one mutateMany (one undo step).
  ipcMain.handle('editTransfer:capture', (_event, kind: 'image' | 'set', id: string) => captureEditSnapshot(getProjectDb(), kind, id))
  ipcMain.handle('editTransfer:inspectTarget', (_event, id: string) => inspectTransferTarget(getProjectDb(), id))
  ipcMain.handle('editTransfer:currentHashes', (_event, imageIds: string[]) => currentContentHashes(getProjectDb(), imageIds))
  ipcMain.handle('editTransfer:paste', (_event, request: PasteEditsRequest) => pasteEditSnapshotAuto(getProjectDb(), getProjectRoot(), request))
}
