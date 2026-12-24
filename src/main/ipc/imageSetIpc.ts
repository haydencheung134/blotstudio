import { ipcMain } from 'electron'
import { getProjectDb } from '../project/currentProject'
import {
  handleImageOnImageDrop,
  removeFromImageSet,
  ungroupImageSet,
  getImageSetMembers,
  getImageSetName,
  resolveSetLeadImage,
  updateChannelSlot,
  reorderChannels,
  updateChannelTitle,
  updateChannelColor,
  updateChannelTintOff,
  updateChannelAdjustments
} from '../db/imageSetRepository'
import type { ChannelSlot } from '../../shared/imageTypes'

export function registerImageSetIpc(): void {
  ipcMain.handle('imageSet:handleDrop', (_event, draggedId: string, targetId: string) =>
    handleImageOnImageDrop(getProjectDb(), draggedId, targetId)
  )

  ipcMain.handle('imageSet:removeFromSet', (_event, imageId: string) => {
    removeFromImageSet(getProjectDb(), imageId)
  })

  ipcMain.handle('imageSet:ungroup', (_event, setId: string) => ungroupImageSet(getProjectDb(), setId))

  ipcMain.handle('imageSet:getMembers', (_event, setId: string) => getImageSetMembers(getProjectDb(), setId))
  ipcMain.handle('imageSet:getName', (_event, setId: string) => getImageSetName(getProjectDb(), setId))
  ipcMain.handle('imageSet:resolveLeadImage', (_event, setId: string) => resolveSetLeadImage(getProjectDb(), setId))

  // §8.7 — the persistent channel panel's own individual, immediate field updates (replaces the
  // old batched assignChannels).
  ipcMain.handle('imageSet:updateChannelSlot', (_event, imageId: string, slot: ChannelSlot | null) => updateChannelSlot(getProjectDb(), imageId, slot))
  ipcMain.handle('imageSet:reorderChannels', (_event, setId: string, orderedImageIds: string[]) => reorderChannels(getProjectDb(), setId, orderedImageIds))
  ipcMain.handle('imageSet:updateChannelTitle', (_event, imageId: string, title: string | null) => updateChannelTitle(getProjectDb(), imageId, title))
  ipcMain.handle('imageSet:updateChannelColor', (_event, imageId: string, color: string | null) => updateChannelColor(getProjectDb(), imageId, color))
  ipcMain.handle('imageSet:updateChannelTintOff', (_event, imageId: string, tintOff: boolean) => updateChannelTintOff(getProjectDb(), imageId, tintOff))
  ipcMain.handle(
    'imageSet:updateChannelAdjustments',
    (_event, imageIds: string[], patch: Partial<Pick<import('../../shared/imageTypes').ImageRow, 'gamma' | 'contrast' | 'brightness' | 'inverted' | 'display_min' | 'display_max'>>) =>
      updateChannelAdjustments(getProjectDb(), imageIds, patch)
  )
}
