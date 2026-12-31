// Prompt 167 (spec 10C RP-6) - the IPC side of view-only mode. Every channel that writes USER DATA (library rows or library files) is listed here; while a review
// package is open a call is refused with `ViewOnlyError` before its handler runs. This sits in front of the repository-level guards (mutate / undo / redo /
// the plain-statement writers), so a channel missed here is still refused deeper down. Channels that only read, write derived caches inside the open (cache)
// library, write app settings, or write a file the user picked OUTSIDE the library (exports, Copy as) are not listed.
import { ipcMain } from 'electron'
import { isViewOnly, ViewOnlyError } from '../viewOnly'
import { gateHandler, isPauseExempt } from '../library/libraryPause'

// Write paths: IPC channel -> what it writes (the audit list of Prompt 167).
export const VIEW_ONLY_REFUSED: Readonly<Record<string, string>> = {
  'acquisition:commit': 'images, filesystem_items, acquisitions + originals',
  'acquisition:commitFile': 'images, filesystem_items, acquisitions + originals',
  'acquisition:commitFolder': 'images, filesystem_items, acquisitions + originals',
  'acquisition:commitZip': 'images, filesystem_items, acquisitions + originals',
  'annotations:addTag': 'annotation_tags, tags',
  'annotations:create': 'annotations',
  'annotations:delete': 'annotations, figure_cells, crop_antibodies',
  'annotations:deleteSelection': 'annotations, mw_marks, quantification_regions',
  'annotations:duplicate': 'annotations, crop_antibodies',
  'annotations:makeCopy': 'annotations, annotation_tags, annotation_hidden_channels, mw_mark_crops, crop_antibodies',
  'annotations:paste': 'annotations, crop_antibodies',
  'annotations:removeTag': 'annotation_tags',
  'annotations:saveAsNewImage': 'images, filesystem_items + a new original',
  'annotations:setAntibody': 'crop_antibodies',
  'annotations:setChannelMembership': 'annotations',
  'annotations:toggleHiddenOnChannel': 'annotation_hidden_channels',
  'annotations:update': 'annotations',
  'editTransfer:paste': 'annotations, mw_marks, quantification_regions, images',
  'figurePanels:addChartRow': 'figure_rows, figure_cells, panel_shapes',
  'figurePanels:alignChartToCell': 'panel_shapes',
  'figurePanels:commitExternalImageIntoCell': 'images, filesystem_items, annotations, figure_cells + a new original',
  'figurePanels:drawCropAcrossCells': 'annotations, figure_cells',
  'figurePanels:insertBoundAnnotationCell': 'figure_cells',
  'figurePanels:insertPanelShape': 'panel_shapes',
  'figurePanels:applyCellStylePatch': 'figure_cells',
  'figurePanels:applyCellStylePatches': 'figure_cells',
  'figurePanels:applyPanelShapeStylePatch': 'panel_shapes',
  'figurePanels:clearCellContent': 'figure_cells',
  'figurePanels:clearCellFormatting': 'figure_cells',
  'figurePanels:createBlank': 'figure_panels, filesystem_items',
  'figurePanels:createChartFigure': 'figure_panels, filesystem_items, figure_rows, figure_cells, panel_shapes',
  'figurePanels:createChartShape': 'panel_shapes',
  'figurePanels:createFromSource': 'figure_panels, filesystem_items, figure_rows, figure_cells',
  'figurePanels:deleteColumn': 'figure_panels, figure_cells',
  'figurePanels:deleteColumns': 'figure_panels, figure_cells',
  'figurePanels:deletePanelShape': 'panel_shapes',
  'figurePanels:deleteRow': 'figure_rows, figure_cells',
  'figurePanels:detachChart': 'panel_shapes',
  'figurePanels:fillRange': 'figure_cells',
  'figurePanels:fillRangeWithCellShape': 'figure_cells',
  'figurePanels:insertColumn': 'figure_panels, figure_cells',
  'figurePanels:insertCrop': 'figure_cells',
  'figurePanels:insertRow': 'figure_rows, figure_cells',
  'figurePanels:insertColumns': 'figure_panels, figure_cells',
  'figurePanels:insertRows': 'figure_rows, figure_cells',
  'figurePanels:addSampleKey': 'figure_rows, figure_cells',
  'figurePanels:lock': 'figure_panels',
  'figurePanels:mergeCells': 'figure_cells, cell_groups',
  'figurePanels:pasteIntoCells': 'figure_cells, figure_rows',
  'figurePanels:pasteRange': 'figure_cells, figure_rows, cell_groups',
  'figurePanels:refreshChart': 'panel_shapes (chart snapshot)',
  'figurePanels:relinkChart': 'panel_shapes',
  'figurePanels:removeRows': 'figure_rows, figure_cells',
  'figurePanels:reorderColumn': 'figure_panels, figure_cells',
  'figurePanels:reorderRow': 'figure_rows, figure_cells, cell_groups',
  'figurePanels:reorderRows': 'figure_rows, figure_cells, cell_groups',
  'figurePanels:replaceTagNames': 'figure_panel_tags, tags',
  'figurePanels:resetMwLabelFormatting': 'figure_cells',
  'figurePanels:splitCellGroups': 'figure_cells, cell_groups',
  'figurePanels:splitCells': 'figure_cells, cell_groups',
  'figurePanels:swapBoundAnnotationSide': 'figure_cells',
  'figurePanels:swapMwProteinSides': 'figure_cells',
  'figurePanels:unlock': 'figure_panels',
  'figurePanels:updateBracketValues': 'figure_cells',
  'figurePanels:updateCellShape': 'figure_cells',
  'figurePanels:updateCellText': 'figure_cells',
  'figurePanels:updateColumnSpacing': 'figure_panels',
  'figurePanels:updateColumnSpacingRange': 'figure_panels',
  'figurePanels:resetSpacingOverrides': 'figure_rows, figure_panels',
  'figurePanels:updateColumnWidth': 'figure_panels',
  'figurePanels:updateColumnWidths': 'figure_panels',
  'figurePanels:updateCropFrame': 'figure_cells',
  'figurePanels:updateCropHeight': 'figure_cells',
  'figurePanels:updateCropMwUnitPosition': 'figure_cells',
  'figurePanels:updateMwUnitPosition': 'figure_panels, figure_cells',
  'figurePanels:updateNotes': 'figure_panels',
  'figurePanels:updatePanelShapeGeometry': 'panel_shapes',
  'figurePanels:updatePanelShapeText': 'panel_shapes',
  'figurePanels:updateRowHeightOverride': 'figure_rows',
  'figurePanels:updateRowHeightOverrides': 'figure_rows',
  'figurePanels:updateRowSpacing': 'figure_panels',
  'figurePanels:updateRowSpacingOverride': 'figure_rows',
  'figurePanels:updateRowSpacingOverrides': 'figure_rows',
  'filesystem:archive': 'filesystem_items',
  'filesystem:archiveMany': 'filesystem_items',
  'filesystem:createFolder': 'filesystem_items',
  'filesystem:move': 'filesystem_items',
  'filesystem:moveMany': 'filesystem_items',
  'filesystem:rename': 'filesystem_items',
  'filesystem:reorder': 'filesystem_items',
  'filesystem:replaceTagNames': 'filesystem_folder_tags / filesystem_image_tags, tags',
  'filesystem:restore': 'filesystem_items',
  'gallery:createAlbum': 'gallery_albums',
  'gallery:deleteAlbum': 'gallery_albums',
  'gallery:renameAlbum': 'gallery_albums',
  'gallery:reorderAlbums': 'gallery_albums',
  'gallery:setStarred': 'gallery_stars',
  'history:redo': 'any table in history',
  'history:redoTo': 'any table in history (the Redo ▾ list, K-2)',
  'history:undo': 'any table in history',
  'history:undoIfLatest': 'any table in history (the merge toast Undo, UI-31)',
  'history:undoTo': 'any table in history (the Undo ▾ list, K-2)',
  'imageSet:handleDrop': 'images, filesystem_items',
  'imageSet:removeFromSet': 'images',
  'imageSet:reorderChannels': 'images',
  'imageSet:ungroup': 'images, filesystem_items',
  'imageSet:updateChannelColor': 'images (tint; Explore display keeps it in memory instead)',
  'imageSet:updateChannelSlot': 'images',
  'imageSet:updateChannelTintOff': 'images (tint; Explore display keeps it in memory instead)',
  'imageSet:updateChannelTitle': 'images',
  'imageSet:updateChannelAdjustments': 'images (display; Explore display keeps it in memory instead)',
  'images:applyOrientation': 'images, annotations, figure_cells, mw_marks, quantification_regions',
  'images:duplicate': 'filesystem_items, images, annotations, mw_marks, quantification_regions, tags, shared_from + a hard link of the stored original (Prompt 302, DU-2)',
  'images:resetDisplay': 'images (display; Explore display keeps it in memory instead)',
  'images:setQuantControl': 'images',
  'images:setQuantInverted': 'images, quantification_regions',
  'images:updateDisplay': 'images (display; Explore display keeps it in memory instead)',
  'images:updateResolution': 'images',
  'import:commit': 'images, filesystem_items + originals',
  'mwMarks:applyToChannels': 'mw_marks',
  'mwMarks:attachToCrop': 'mw_mark_crops',
  'mwMarks:bindToCrops': 'mw_mark_crops',
  'mwMarks:create': 'mw_marks',
  'mwMarks:delete': 'mw_marks',
  'mwMarks:deleteMany': 'mw_marks',
  'mwMarks:setChannelMembership': 'mw_marks',
  'mwMarks:setImageUnit': 'mw_marks',
  'mwMarks:unbind': 'mw_mark_crops',
  'mwMarks:unlinkFromGroup': 'mw_marks',
  'mwMarks:updateLabelOffset': 'mw_marks',
  'mwMarks:updatePosition': 'mw_marks',
  'mwMarks:updateValue': 'mw_marks',
  'quantification:create': 'quantification_regions',
  'quantification:createMany': 'quantification_regions',
  'quantification:delete': 'quantification_regions',
  'quantification:deleteMany': 'quantification_regions',
  'quantification:moveMany': 'quantification_regions',
  'quantification:reorder': 'quantification_regions',
  'quantification:setGroup': 'quantification_regions (group_name)',
  'quantification:setRole': 'quantification_regions',
  'quantification:updateGeometry': 'quantification_regions',
  'replaceImage:replace': 'images, annotations, mw_marks, figure_cells, image_replacements + an original',
  'restore:pickAndRestoreFolder': 'missing originals under assets/originals (no rows; Prompt 256 RS-3)',
  'restore:restore': 'a missing original under assets/originals (no rows; Prompt 256 RS-1)',
  'storage:readableRename': 'renames stored originals under assets/originals (no rows; Prompt 272 RN-2)',
  'reviewPackage:create': 'a new package from this library (not offered in a package)',
  'share:add': 'every table of a shared copy (filesystem_items, images, annotations, figures, tags, shared_from ...) + originals (Prompt 274, SH-5)',
  'shapeIcons:createFromPath': 'shape_icons',
  'shapeIcons:remove': 'shape_icons'
}

// Writes that happen as a side effect of LOOKING (not a user action): skipped silently in a package instead of failing the view.
export const VIEW_ONLY_SKIPPED: Readonly<Record<string, string>> = {
  'gallery:recordViewed': 'gallery_recent (last viewed)',
  'images:dismissMigrationNotice': 'images.display_migrated'
}

let installed = false

// Installed once, before any handler is registered: every later `ipcMain.handle` goes through this check.
export function installViewOnlyGate(): void {
  if (installed) return
  installed = true
  const raw = ipcMain.handle.bind(ipcMain)
  // Prompt 258 (OC-5, OC-9): every handler that may touch the library also waits while the library is released (paused); the chooser's and the re-take's do not
  const original = (channel: string, listener: Parameters<typeof ipcMain.handle>[1]): void => raw(channel, isPauseExempt(channel) ? listener : gateHandler(channel in VIEW_ONLY_REFUSED, listener))
  ipcMain.handle = (channel: string, listener: Parameters<typeof ipcMain.handle>[1]): void => {
    if (channel in VIEW_ONLY_REFUSED) {
      original(channel, (event, ...args) => {
        if (isViewOnly()) throw new ViewOnlyError(channel)
        return listener(event, ...args)
      })
    } else if (channel in VIEW_ONLY_SKIPPED) {
      original(channel, (event, ...args) => (isViewOnly() ? undefined : listener(event, ...args)))
    } else original(channel, listener)
  }
}
