import { ipcMain } from 'electron'
import { getProjectDb } from '../project/currentProject'
import {
  applyMwMarksToChannels,
  attachMwMarksToCrop,
  bindMwMarksToCrops,
  createMwMark,
  deleteMwMark,
  deleteMwMarks,
  getMwMarkLinkedSiblingImageIds,
  listMwMarks,
  setMwMarkChannelMembership,
  unlinkMwMarkFromGroup,
  unbindMwMarks,
  updateMwMarkLabelOffset,
  updateMwMarkPosition,
  updateMwMarkValue
} from '../db/mwMarkRepository'
import type { CreateMwMarkInput } from '../../shared/mwMarkTypes'

export function registerMwMarksIpc(): void {
  ipcMain.handle('mwMarks:list', (_event, imageId: string) => listMwMarks(getProjectDb(), imageId))
  ipcMain.handle('mwMarks:create', (_event, input: CreateMwMarkInput) => createMwMark(getProjectDb(), input))
  ipcMain.handle('mwMarks:updateValue', (_event, id: string, valueKda: number | null) => updateMwMarkValue(getProjectDb(), id, valueKda))
  ipcMain.handle('mwMarks:updatePosition', (_event, id: string, positionX: number, positionY: number) => updateMwMarkPosition(getProjectDb(), id, positionX, positionY))
  ipcMain.handle('mwMarks:updateLabelOffset', (_event, id: string, offsetX: number, offsetY: number) => updateMwMarkLabelOffset(getProjectDb(), id, offsetX, offsetY))
  ipcMain.handle('mwMarks:delete', (_event, id: string) => deleteMwMark(getProjectDb(), id))
  ipcMain.handle('mwMarks:deleteMany', (_event, ids: string[]) => deleteMwMarks(getProjectDb(), ids))
  // §8.5 — multi-channel MW-mark linking.
  ipcMain.handle('mwMarks:applyToChannels', (_event, sourceMarkIds: string[], targetImageIds: string[]) =>
    applyMwMarksToChannels(getProjectDb(), sourceMarkIds, targetImageIds)
  )
  ipcMain.handle('mwMarks:setChannelMembership', (_event, sourceMarkIds: string[], targetImageId: string, applied: boolean) =>
    setMwMarkChannelMembership(getProjectDb(), sourceMarkIds, targetImageId, applied)
  )
  ipcMain.handle('mwMarks:unlinkFromGroup', (_event, id: string) => unlinkMwMarkFromGroup(getProjectDb(), id))
  ipcMain.handle('mwMarks:getLinkedSiblingImageIds', (_event, sourceMarkIds: string[]) => getMwMarkLinkedSiblingImageIds(getProjectDb(), sourceMarkIds))
  ipcMain.handle('mwMarks:attachToCrop', (_event, markIds: string[], annotationId: string) => attachMwMarksToCrop(getProjectDb(), markIds, annotationId))
  ipcMain.handle('mwMarks:bindToCrops', (_event, markIds: string[], annotationIds: string[]) => bindMwMarksToCrops(getProjectDb(), markIds, annotationIds))
  ipcMain.handle('mwMarks:unbind', (_event, markIds: string[]) => unbindMwMarks(getProjectDb(), markIds))
}
