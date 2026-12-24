import { makeCropCopy } from '../db/cropCellModel'
import { setAntibody } from '../db/cropAntibodyRepository'
import type { AntibodyRecord } from '../../shared/antibodyTypes'
import { normalizeSaveAsNewImageMode, type SaveAsNewImageMode } from '../../shared/annotationTypes'
import { BrowserWindow, ipcMain, clipboard, nativeImage } from 'electron'
import { collectingSizeNotes, setSizeNotifier } from '../db/imageSizeGate'
import { getProjectDb, getProjectRoot } from '../project/currentProject'
import {
  addAnnotationTag,
  createAnnotation,
  deleteAnnotation,
  deleteAnnotationSelection,
  duplicateAnnotation,
  figureCellRefCount,
  getRegionChannels,
  listAnnotations,
  listAnnotationsVisibleToImage,
  listOrphanedAnnotationsForSet,
  pasteAnnotation,
  rasterizeAnnotationForClipboard,
  removeAnnotationTag,
  saveAnnotationAsNewImage,
  setAnnotationChannelMembership,
  tagSuggestions,
  toggleAnnotationHiddenOnChannel,
  updateAnnotation
} from '../db/annotationRepository'
import type { AnnotationGeometry, AnnotationUpdate, CreateAnnotationInput } from '../../shared/annotationTypes'

export function registerAnnotationsIpc(): void {
  // IS-1 (wave 305): a size note from any set-wide action reaches every window as one toast text
  setSizeNotifier((text) => {
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('imageSet:sizeNotes', text)
  })
  ipcMain.handle('annotations:list', (_event, imageId: string) => listAnnotations(getProjectDb(), imageId))
  // §5.3/§8.4/§8.5: MW-mark connector eligibility check — every annotation visible to imageId,
  // including other members of the same image set.
  ipcMain.handle('annotations:listVisibleToImage', (_event, imageId: string) => listAnnotationsVisibleToImage(getProjectDb(), imageId))
  ipcMain.handle('annotations:create', (_event, input: CreateAnnotationInput) => collectingSizeNotes(() => createAnnotation(getProjectDb(), input)))
  ipcMain.handle('annotations:update', (_event, id: string, update: AnnotationUpdate) => collectingSizeNotes(() => updateAnnotation(getProjectDb(), id, update)))
  ipcMain.handle('annotations:delete', (_event, id: string) => deleteAnnotation(getProjectDb(), id))
  ipcMain.handle('annotations:deleteSelection', (_event, annotationIds: string[], markIds: string[]) =>
    deleteAnnotationSelection(getProjectDb(), annotationIds, markIds)
  )
  ipcMain.handle('annotations:toggleHiddenOnChannel', (_event, annotationId: string, imageId: string) => toggleAnnotationHiddenOnChannel(getProjectDb(), annotationId, imageId))
  ipcMain.handle('annotations:figureCellRefCount', (_event, id: string) => figureCellRefCount(getProjectDb(), id))
  // Prompt 178 (LK-1): `Make a copy` of a crop a locked figure uses
  ipcMain.handle('annotations:makeCopy', (_event, id: string, geometry: AnnotationGeometry) => makeCropCopy(getProjectDb(), id, geometry))
  ipcMain.handle('annotations:duplicate', (_event, id: string, geometry: AnnotationGeometry) => collectingSizeNotes(() => duplicateAnnotation(getProjectDb(), id, JSON.stringify(geometry))))
  ipcMain.handle('annotations:paste', (_event, imageId: string, sourceId: string, geometry: AnnotationGeometry) => collectingSizeNotes(() => pasteAnnotation(getProjectDb(), imageId, sourceId, JSON.stringify(geometry))))
  ipcMain.handle('annotations:setAntibody', (_event, annotationId: string, record: Partial<AntibodyRecord>) => setAntibody(getProjectDb(), annotationId, record))
  ipcMain.handle('annotations:tags', (_event, query: string) => tagSuggestions(getProjectDb(), query))
  ipcMain.handle('annotations:addTag', (_event, annotationId: string, name: string) => addAnnotationTag(getProjectDb(), annotationId, name))
  ipcMain.handle('annotations:removeTag', (_event, annotationId: string, tagId: string) => removeAnnotationTag(getProjectDb(), annotationId, tagId))

  ipcMain.handle('annotations:regionChannels', (_event, id: string) => getRegionChannels(getProjectDb(), id))
  ipcMain.handle('annotations:listOrphanedForSet', (_event, setId: string) => listOrphanedAnnotationsForSet(getProjectDb(), setId))
  ipcMain.handle('annotations:setChannelMembership', (_event, annotationId: string, targetImageId: string, applied: boolean) =>
    collectingSizeNotes(() => setAnnotationChannelMembership(getProjectDb(), annotationId, targetImageId, applied))
  )

  // §8.3.6 Save as New Image — mutateMany-backed (filesystem_items + images), undoable.
  ipcMain.handle('annotations:saveAsNewImage', (_event, id: string, mode?: SaveAsNewImageMode) =>
    saveAnnotationAsNewImage(getProjectDb(), getProjectRoot(), id, normalizeSaveAsNewImageMode(mode))
  )

  // §8.3.6 Copy as Image — read-only rasterization + OS clipboard write, no DB write, not
  // undoable (consistent with OS clipboard writes never being undoable from within the app).
  ipcMain.handle('annotations:copyAsImage', async (_event, id: string) => {
    const buffer = await rasterizeAnnotationForClipboard(getProjectDb(), getProjectRoot(), id)
    if (!buffer) return
    clipboard.writeImage(nativeImage.createFromBuffer(buffer))
  })
}
