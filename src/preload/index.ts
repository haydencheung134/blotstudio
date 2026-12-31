import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { FilesystemApi } from '../shared/filesystemTypes'
import type { HistoryApi } from '../shared/historyTypes'
import type { ImportApi } from '../shared/importTypes'
import type { AcquisitionApi } from '../shared/acquisitionTypes'
import type { StorageApi } from '../shared/storageTypes'
import type { FileNavApi } from '../shared/fileNavTypes'
import type { ImageSetApi } from '../shared/imageSetTypes'
import type { ImagesApi } from '../shared/imageTypes'
import type { AnnotationApi } from '../shared/annotationTypes'
import type { AntibodyCatalogueApi } from '../shared/antibodyTypes'
import type { AiAssistantApi } from '../shared/aiAssistantTypes'
import type { AiSuggestionsApi } from '../shared/aiSuggestionTypes'
import type { MwMarkApi } from '../shared/mwMarkTypes'
import type { QuantificationApi } from '../shared/quantificationTypes'
import type { CropBrowserApi, FigurePanelApi } from '../shared/figurePanelTypes'
import type { ExportApi } from '../shared/exportTypes'
import type { LibraryApi } from '../shared/libraryTypes'
import type { ShapeIconsApi } from '../shared/shapeIconTypes'
import type { SuggestionsApi } from '../shared/suggestionTypes'
import type { LibrarySearchApi } from '../shared/librarySearchTypes'
import type { EditTransferApi } from '../shared/editTransferTypes'
import type { ReplaceImageApi } from '../shared/replaceImageTypes'
import type { RestoreApi } from '../shared/restoreTypes'
import type { GalleryApi } from '../shared/galleryTypes'
import type { PassportApi } from '../shared/passport/passportApi'
import type { SigningApi } from '../shared/openblot/signingApi'
import type { OpenBlotApi } from '../shared/openblot/openBlotExportApi'
import type { WelcomeApi } from '../shared/welcomeGreetings'
import type { ReviewPackageApi } from '../shared/reviewPackageTypes'
import type { ShareApi } from '../shared/shareTypes'
import type { TutorialApi } from '../shared/libraryTypes'
import type { OpenFilesApi } from '../shared/openFilesQuestion'
import type { ShowLinkApi } from '../shared/showLink'

const filesystem: FilesystemApi = {
  list: () => ipcRenderer.invoke('filesystem:list'),
  createFolder: (parentId) => ipcRenderer.invoke('filesystem:createFolder', parentId),
  rename: (id, name) => ipcRenderer.invoke('filesystem:rename', id, name),
  getTagNames: (id) => ipcRenderer.invoke('filesystem:getTagNames', id),
  replaceTagNames: (id, tagNames) => ipcRenderer.invoke('filesystem:replaceTagNames', id, tagNames),
  archive: (id) => ipcRenderer.invoke('filesystem:archive', id),
  getArchiveCropWarnings: (ids) => ipcRenderer.invoke('filesystem:getArchiveCropWarnings', ids),
  archiveMany: (ids, options) => ipcRenderer.invoke('filesystem:archiveMany', ids, options),
  move: (id, newParentId) => ipcRenderer.invoke('filesystem:move', id, newParentId),
  moveMany: (ids, newParentId) => ipcRenderer.invoke('filesystem:moveMany', ids, newParentId),
  reorder: (draggedId, targetId, placement) => ipcRenderer.invoke('filesystem:reorder', draggedId, targetId, placement),
  listTrash: () => ipcRenderer.invoke('filesystem:listTrash'),
  restore: (id) => ipcRenderer.invoke('filesystem:restore', id)
}

const antibodyCatalogue: AntibodyCatalogueApi = {
  status: () => ipcRenderer.invoke('antibodyCatalogue:status'),
  importList: (mode) => ipcRenderer.invoke('antibodyCatalogue:import', mode),
  clear: () => ipcRenderer.invoke('antibodyCatalogue:clear')
}

// Prompt 266 (SG-3, SG-4): suggested changes of an AI assistant, accepted or rejected here
const aiSuggestions: AiSuggestionsApi = {
  count: () => ipcRenderer.invoke('aiSuggestions:count'),
  list: () => ipcRenderer.invoke('aiSuggestions:list'),
  accept: (ids) => ipcRenderer.invoke('aiSuggestions:accept', ids),
  reject: (ids) => ipcRenderer.invoke('aiSuggestions:reject', ids),
  previewFigure: (id) => ipcRenderer.invoke('aiSuggestions:previewFigure', id), // Prompt 306 (AF-2)
  imageName: (id) => ipcRenderer.invoke('aiSuggestions:imageName', id) // Prompt 306 (AF-3)
}

const aiAssistants: AiAssistantApi = {
  info: () => ipcRenderer.invoke('ai:info'),
  copy: (what) => ipcRenderer.invoke('ai:copy', what),
  addTo: (target) => ipcRenderer.invoke('ai:addTo', target),
  readLog: () => ipcRenderer.invoke('ai:readLog'),
  openLogFolder: () => ipcRenderer.invoke('ai:openLogFolder'),
  // Prompt 234 (AI-21): the figure pictures for the assistant
  figurePicturesOn: () => ipcRenderer.invoke('ai:figurePicturesOn'),
  figureFingerprint: (figureId) => ipcRenderer.invoke('ai:figureFingerprint', figureId),
  figurePictureCurrent: (figureId) => ipcRenderer.invoke('ai:figurePictureCurrent', figureId),
  saveFigurePicture: (figureId, fingerprint, png, width, height, scale, large) => ipcRenderer.invoke('ai:saveFigurePicture', figureId, fingerprint, png, width, height, scale, large),
  figuresForPictures: () => ipcRenderer.invoke('ai:figuresForPictures'),
  sweepFigurePictures: () => ipcRenderer.invoke('ai:sweepFigurePictures'),
  logFigurePictureFailure: (message) => ipcRenderer.invoke('ai:logFigurePictureFailure', message)
}

const suggestions: SuggestionsApi = {
  corpus: (kind) => ipcRenderer.invoke('suggestions:corpus', kind),
  tags: () => ipcRenderer.invoke('suggestions:tags')
}

const librarySearch: LibrarySearchApi = {
  query: (request) => ipcRenderer.invoke('librarySearch:query', request)
}

const editTransfer: EditTransferApi = {
  capture: (kind, id) => ipcRenderer.invoke('editTransfer:capture', kind, id),
  inspectTarget: (id) => ipcRenderer.invoke('editTransfer:inspectTarget', id),
  currentHashes: (imageIds) => ipcRenderer.invoke('editTransfer:currentHashes', imageIds),
  paste: (request) => ipcRenderer.invoke('editTransfer:paste', request)
}

const replaceImage: ReplaceImageApi = {
  pickFile: (anyFile) => ipcRenderer.invoke('replaceImage:pickFile', anyFile === true),
  analyse: (imageId, filePath) => ipcRenderer.invoke('replaceImage:analyse', imageId, filePath),
  replace: (request) => ipcRenderer.invoke('replaceImage:replace', request),
  status: (imageId) => ipcRenderer.invoke('replaceImage:status', imageId)
}

const history: HistoryApi = {
  undo: () => ipcRenderer.invoke('history:undo'),
  redo: () => ipcRenderer.invoke('history:redo'),
  status: () => ipcRenderer.invoke('history:status'),
  setActiveFigurePanel: (panelId) => ipcRenderer.invoke('history:setActiveFigurePanel', panelId),
  latestStep: () => ipcRenderer.invoke('history:latestStep'),
  undoIfLatest: (token) => ipcRenderer.invoke('history:undoIfLatest', token),
  list: () => ipcRenderer.invoke('history:list'),
  undoTo: (seq) => ipcRenderer.invoke('history:undoTo', seq),
  redoTo: (seq) => ipcRenderer.invoke('history:redoTo', seq)
}

const theme = {
  apply: (themeId: string): Promise<{ type: 'dark' | 'light'; background: string; dark: boolean }> => ipcRenderer.invoke('theme:apply', themeId)
}

const restore: RestoreApi = {
  check: (imageId, filePath) => ipcRenderer.invoke('restore:check', imageId, filePath),
  restore: (imageId, filePath) => ipcRenderer.invoke('restore:restore', imageId, filePath),
  storedFileMissing: (imageId) => ipcRenderer.invoke('restore:storedFileMissing', imageId),
  missingCount: () => ipcRenderer.invoke('restore:missingCount'),
  pickAndRestoreFolder: () => ipcRenderer.invoke('restore:pickAndRestoreFolder'),
  cancelFolder: () => ipcRenderer.invoke('restore:cancelFolder'),
  progress: () => ipcRenderer.invoke('restore:progress')
}

const storage: StorageApi = {
  getUsage: () => ipcRenderer.invoke('storage:getUsage'),
  clearCaches: () => ipcRenderer.invoke('storage:clearCaches'),
  getCacheStatus: () => ipcRenderer.invoke('storage:getCacheStatus'),
  cleanupPausedByCopy: () => ipcRenderer.invoke('storage:cleanupPausedByCopy'),
  readableRenamePreview: () => ipcRenderer.invoke('storage:readableRenamePreview'),
  readableRename: () => ipcRenderer.invoke('storage:readableRename'),
  writeFigureFolder: (request) => ipcRenderer.invoke('storage:writeFigureFolder', request),
  figuresForFolder: () => ipcRenderer.invoke('storage:figuresForFolder'),
  restoredFigures: () => ipcRenderer.invoke('storage:restoredFigures')
}

const acquisition: AcquisitionApi = {
  commit: (descriptor, choices, parentId) => ipcRenderer.invoke('acquisition:commit', descriptor, choices, parentId),
  commitZip: (zipPath, choices, parentId) => ipcRenderer.invoke('acquisition:commitZip', zipPath, choices, parentId),
  analyseFolder: (folderPath) => ipcRenderer.invoke('acquisition:analyseFolder', folderPath),
  commitFolder: (folderPath, choices, parentId) => ipcRenderer.invoke('acquisition:commitFolder', folderPath, choices, parentId),
  commitFile: (filePath, choices, parentId) => ipcRenderer.invoke('acquisition:commitFile', filePath, choices, parentId),
  getInfo: (imageId) => ipcRenderer.invoke('acquisition:getInfo', imageId)
}

const importApi: ImportApi = {
  analyze: (paths) => ipcRenderer.invoke('import:analyze', paths),
  scanFolder: (folderPath) => ipcRenderer.invoke('import:scanFolder', folderPath),
  commit: (files, parentId, folderRootName, options) => ipcRenderer.invoke('import:commit', files, parentId, folderRootName, options)
}

const fileNav: FileNavApi = {
  browseNative: (startDir) => ipcRenderer.invoke('fileNav:browseNative', startDir),
  browseFolder: (startDir) => ipcRenderer.invoke('fileNav:browseFolder', startDir),
  showInExplorer: (path, kind) => ipcRenderer.invoke('fileNav:showInExplorer', path, kind),
  importExtensions: () => ipcRenderer.invoke('fileNav:importExtensions'),
  peekZip: (zipPath) => ipcRenderer.invoke('fileNav:peekZip', zipPath),
  listDirectory: (dirPath) => ipcRenderer.invoke('fileNav:listDirectory', dirPath),
  getHomeDir: () => ipcRenderer.invoke('fileNav:getHomeDir'),
  getDrives: () => ipcRenderer.invoke('fileNav:getDrives'),
  statBatch: (paths) => ipcRenderer.invoke('fileNav:statBatch', paths),
  hashFile: (filePath) => ipcRenderer.invoke('fileNav:hashFile', filePath),
  generateThumbnail: (filePath) => ipcRenderer.invoke('fileNav:generateThumbnail', filePath),
  readSettings: () => ipcRenderer.invoke('fileNav:readSettings'),
  writeSettings: (partial) => ipcRenderer.invoke('fileNav:writeSettings', partial)
}

const imageSet: ImageSetApi = {
  handleDrop: (draggedId, targetId) => ipcRenderer.invoke('imageSet:handleDrop', draggedId, targetId),
  removeFromSet: (imageId) => ipcRenderer.invoke('imageSet:removeFromSet', imageId),
  ungroup: (setId) => ipcRenderer.invoke('imageSet:ungroup', setId),
  getMembers: (setId) => ipcRenderer.invoke('imageSet:getMembers', setId),
  onSizeNotes: (listener) => {
    const handler = (_event: unknown, text: string): void => listener(text)
    ipcRenderer.on('imageSet:sizeNotes', handler)
    return () => {
      ipcRenderer.removeListener('imageSet:sizeNotes', handler)
    }
  },
  getName: (setId) => ipcRenderer.invoke('imageSet:getName', setId),
  resolveLeadImage: (setId) => ipcRenderer.invoke('imageSet:resolveLeadImage', setId),
  updateChannelSlot: (imageId, slot) => ipcRenderer.invoke('imageSet:updateChannelSlot', imageId, slot),
  reorderChannels: (setId, orderedImageIds) => ipcRenderer.invoke('imageSet:reorderChannels', setId, orderedImageIds),
  updateChannelTitle: (imageId, title) => ipcRenderer.invoke('imageSet:updateChannelTitle', imageId, title),
  updateChannelColor: (imageId, color) => ipcRenderer.invoke('imageSet:updateChannelColor', imageId, color),
  updateChannelTintOff: (imageId, tintOff) => ipcRenderer.invoke('imageSet:updateChannelTintOff', imageId, tintOff),
  updateChannelAdjustments: (imageIds, patch) => ipcRenderer.invoke('imageSet:updateChannelAdjustments', imageIds, patch)
}

const images: ImagesApi = {
  get: (id) => ipcRenderer.invoke('images:get', id),
  duplicate: (ids) => ipcRenderer.invoke('images:duplicate', ids),
  duplicateOf: (id) => ipcRenderer.invoke('images:copyOf', id),
  getDisplayImage: (id, orientation) => ipcRenderer.invoke('images:getDisplayImage', id, orientation),
  getPreviewImage: (id, orientation) => ipcRenderer.invoke('images:getPreviewImage', id, orientation),
  getOriginalImage: (id, orientation) => ipcRenderer.invoke('images:getOriginalImage', id, orientation),
  updateDisplay: (id, update) => ipcRenderer.invoke('images:updateDisplay', id, update),
  resetDisplay: (id) => ipcRenderer.invoke('images:resetDisplay', id),
  locks: (id) => ipcRenderer.invoke('images:locks', id),
  dismissMigrationNotice: (id) => ipcRenderer.invoke('images:dismissMigrationNotice', id),
  getNativeDisplay: (id, source, orientation) => ipcRenderer.invoke('images:getNativeDisplay', id, source, orientation),
  getToneMapped: (id, source, orientation, override) => ipcRenderer.invoke('images:getToneMapped', id, source, orientation, override),
  getStats: (id) => ipcRenderer.invoke('images:getStats', id),
  detectorClipping: (id) => ipcRenderer.invoke('images:detectorClipping', id),
  detectorClippingMask: (id, gridWidth, gridHeight) => ipcRenderer.invoke('images:detectorClippingMask', id, gridWidth, gridHeight),
  detectorClippedPerRegion: (id) => ipcRenderer.invoke('images:detectorClippedPerRegion', id),
  updateResolution: (id, values) => ipcRenderer.invoke('images:updateResolution', id, values),
  setQuantInverted: (id, inverted) => ipcRenderer.invoke('images:setQuantInverted', id, inverted),
  setQuantControl: (id, on) => ipcRenderer.invoke('images:setQuantControl', id, on),
  applyOrientation: (ids, op, wholeSet) => ipcRenderer.invoke('images:applyOrientation', ids, op, wholeSet),
  countFlipFigureCrops: (ids, op, wholeSet) => ipcRenderer.invoke('images:countFlipFigureCrops', ids, op, wholeSet)
}

const annotations: AnnotationApi = {
  list: (imageId) => ipcRenderer.invoke('annotations:list', imageId),
  listVisibleToImage: (imageId) => ipcRenderer.invoke('annotations:listVisibleToImage', imageId),
  create: (input) => ipcRenderer.invoke('annotations:create', input),
  update: (id, update) => ipcRenderer.invoke('annotations:update', id, update),
  delete: (id) => ipcRenderer.invoke('annotations:delete', id),
  deleteSelection: (annotationIds, markIds) => ipcRenderer.invoke('annotations:deleteSelection', annotationIds, markIds),
  toggleHiddenOnChannel: (annotationId, imageId) => ipcRenderer.invoke('annotations:toggleHiddenOnChannel', annotationId, imageId),
  figureCellRefCount: (id) => ipcRenderer.invoke('annotations:figureCellRefCount', id),
  duplicate: (id, geometry) => ipcRenderer.invoke('annotations:duplicate', id, geometry),
  makeCopy: (id, geometry) => ipcRenderer.invoke('annotations:makeCopy', id, geometry),
  paste: (imageId, sourceId, geometry) => ipcRenderer.invoke('annotations:paste', imageId, sourceId, geometry),
  tags: (query) => ipcRenderer.invoke('annotations:tags', query),
  setAntibody: (annotationId, record) => ipcRenderer.invoke('annotations:setAntibody', annotationId, record),
  antibodySuggest: (field, text, antibody) => ipcRenderer.invoke('annotations:antibodySuggest', field, text, antibody),
  addTag: (annotationId, name) => ipcRenderer.invoke('annotations:addTag', annotationId, name),
  removeTag: (annotationId, tagId) => ipcRenderer.invoke('annotations:removeTag', annotationId, tagId),
  saveAsNewImage: (id, mode) => ipcRenderer.invoke('annotations:saveAsNewImage', id, mode),
  copyAsImage: (id) => ipcRenderer.invoke('annotations:copyAsImage', id),
  regionChannels: (id) => ipcRenderer.invoke('annotations:regionChannels', id),
  listOrphanedForSet: (setId) => ipcRenderer.invoke('annotations:listOrphanedForSet', setId),
  setChannelMembership: (annotationId, targetImageId, applied) => ipcRenderer.invoke('annotations:setChannelMembership', annotationId, targetImageId, applied)
}

const mwMarks: MwMarkApi = {
  list: (imageId) => ipcRenderer.invoke('mwMarks:list', imageId),
  create: (input) => ipcRenderer.invoke('mwMarks:create', input),
  updateValue: (id, valueKda, valueUnit) => ipcRenderer.invoke('mwMarks:updateValue', id, valueKda, valueUnit),
  setImageUnit: (imageId, unit) => ipcRenderer.invoke('mwMarks:setImageUnit', imageId, unit),
  updatePosition: (id, positionX, positionY) => ipcRenderer.invoke('mwMarks:updatePosition', id, positionX, positionY),
  updateLabelOffset: (id, offsetX, offsetY) => ipcRenderer.invoke('mwMarks:updateLabelOffset', id, offsetX, offsetY),
  delete: (id) => ipcRenderer.invoke('mwMarks:delete', id),
  deleteMany: (ids) => ipcRenderer.invoke('mwMarks:deleteMany', ids),
  applyToChannels: (sourceMarkIds, targetImageIds) => ipcRenderer.invoke('mwMarks:applyToChannels', sourceMarkIds, targetImageIds),
  setChannelMembership: (sourceMarkIds, targetImageId, applied) => ipcRenderer.invoke('mwMarks:setChannelMembership', sourceMarkIds, targetImageId, applied),
  unlinkFromGroup: (id) => ipcRenderer.invoke('mwMarks:unlinkFromGroup', id),
  getLinkedSiblingImageIds: (sourceMarkIds) => ipcRenderer.invoke('mwMarks:getLinkedSiblingImageIds', sourceMarkIds)
  ,attachToCrop: (markIds, annotationId) => ipcRenderer.invoke('mwMarks:attachToCrop', markIds, annotationId)
  ,bindToCrops: (markIds, annotationIds) => ipcRenderer.invoke('mwMarks:bindToCrops', markIds, annotationIds)
  ,unbind: (markIds) => ipcRenderer.invoke('mwMarks:unbind', markIds)
}

const quantification: QuantificationApi = {
  list: (imageId) => ipcRenderer.invoke('quantification:list', imageId),
  count: (imageId) => ipcRenderer.invoke('quantification:count', imageId),
  create: (input) => ipcRenderer.invoke('quantification:create', input),
  createMany: (imageId, regions) => ipcRenderer.invoke('quantification:createMany', imageId, regions),
  updateGeometry: (id, geometryJson) => ipcRenderer.invoke('quantification:updateGeometry', id, geometryJson),
  moveMany: (moves, mergeKey) => ipcRenderer.invoke('quantification:moveMany', moves, mergeKey),
  setRole: (id, role) => ipcRenderer.invoke('quantification:setRole', id, role),
  delete: (id) => ipcRenderer.invoke('quantification:delete', id),
  deleteMany: (ids) => ipcRenderer.invoke('quantification:deleteMany', ids),
  results: (imageId) => ipcRenderer.invoke('quantification:results', imageId),
  profiles: (regionId) => ipcRenderer.invoke('quantification:profiles', regionId),
  profilesForGeometry: (imageId, tool, geometry) => ipcRenderer.invoke('quantification:profilesForGeometry', imageId, tool, geometry),
  resultsExplored: (imageId, state) => ipcRenderer.invoke('quantification:resultsExplored', imageId, state),
  profilesExplored: (imageId, tool, geometry, quantInverted) => ipcRenderer.invoke('quantification:profilesExplored', imageId, tool, geometry, quantInverted),
  reorder: (imageId, orderedSignalRegionIds) => ipcRenderer.invoke('quantification:reorder', imageId, orderedSignalRegionIds),
  setGroup: (regionIds, groupName) => ipcRenderer.invoke('quantification:setGroup', regionIds, groupName),
  groupSuggestions: (imageId) => ipcRenderer.invoke('quantification:groupSuggestions', imageId),
  quantifiedImages: () => ipcRenderer.invoke('quantification:quantifiedImages'),
  statistics: (imageIds, controlGroup) => ipcRenderer.invoke('quantification:statistics', imageIds, controlGroup)
}

const figurePanels: FigurePanelApi = {
  get: (panelId) => ipcRenderer.invoke('figurePanels:get', panelId),
  createBlank: (input) => ipcRenderer.invoke('figurePanels:createBlank', input),
  createFromSource: (input) => ipcRenderer.invoke('figurePanels:createFromSource', input),
  nextUntitledName: () => ipcRenderer.invoke('figurePanels:nextUntitledName'),
  getTagNames: (panelId) => ipcRenderer.invoke('figurePanels:getTagNames', panelId),
  replaceTagNames: (panelId, tagNames) => ipcRenderer.invoke('figurePanels:replaceTagNames', panelId, tagNames),
  updateNotes: (panelId, notes) => ipcRenderer.invoke('figurePanels:updateNotes', panelId, notes),
  lock: (panelId) => ipcRenderer.invoke('figurePanels:lock', panelId),
  unlock: (panelId) => ipcRenderer.invoke('figurePanels:unlock', panelId),
  insertColumn: (panelId, k) => ipcRenderer.invoke('figurePanels:insertColumn', panelId, k),
  deleteColumn: (panelId, columnIndex) => ipcRenderer.invoke('figurePanels:deleteColumn', panelId, columnIndex),
  isLocked: (panelId) => ipcRenderer.invoke('figurePanels:isLocked', panelId),
  deleteColumns: (panelId, columnIndices) => ipcRenderer.invoke('figurePanels:deleteColumns', panelId, columnIndices),
  insertRow: (panelId, k) => ipcRenderer.invoke('figurePanels:insertRow', panelId, k),
  insertRows: (panelId, boundaries) => ipcRenderer.invoke('figurePanels:insertRows', panelId, boundaries),
  addSampleKey: (panelId) => ipcRenderer.invoke('figurePanels:addSampleKey', panelId),
  insertColumns: (panelId, boundaries) => ipcRenderer.invoke('figurePanels:insertColumns', panelId, boundaries),
  reorderRows: (panelId, from, count, to, options) => ipcRenderer.invoke('figurePanels:reorderRows', panelId, from, count, to, options),
  splitCellGroups: (panelId, groupIds) => ipcRenderer.invoke('figurePanels:splitCellGroups', panelId, groupIds),
  updateRowSpacingOverrides: (rowIds, spacingOverridePx) => ipcRenderer.invoke('figurePanels:updateRowSpacingOverrides', rowIds, spacingOverridePx),
  updateColumnSpacingRange: (panelId, gapIndices, spacingPx) => ipcRenderer.invoke('figurePanels:updateColumnSpacingRange', panelId, gapIndices, spacingPx),
  resetSpacingOverrides: (panelId) => ipcRenderer.invoke('figurePanels:resetSpacingOverrides', panelId),
  pasteIntoCells: (panelId, cellIds, clipboard) => ipcRenderer.invoke('figurePanels:pasteIntoCells', panelId, cellIds, clipboard),
  deleteRow: (rowId) => ipcRenderer.invoke('figurePanels:deleteRow', rowId),
  removeRows: (panelId, rowIds) => ipcRenderer.invoke('figurePanels:removeRows', panelId, rowIds),
  reorderRow: (panelId, rowId, from, to, options) => ipcRenderer.invoke('figurePanels:reorderRow', panelId, rowId, from, to, options),
  reorderColumn: (panelId, from, to, spanWidth, options) => ipcRenderer.invoke('figurePanels:reorderColumn', panelId, from, to, spanWidth, options),
  mergeCells: (panelId, cellIds) => ipcRenderer.invoke('figurePanels:mergeCells', panelId, cellIds),
  splitCells: (groupId) => ipcRenderer.invoke('figurePanels:splitCells', groupId),
  insertCrop: (cellId, annotationId, cellWidthPx, autoProteinLabelNameSource) =>
    ipcRenderer.invoke('figurePanels:insertCrop', cellId, annotationId, cellWidthPx, autoProteinLabelNameSource),
  commitExternalImageIntoCell: (cellId, source, cellWidthPx) => ipcRenderer.invoke('figurePanels:commitExternalImageIntoCell', cellId, source, cellWidthPx),
  updateCropFrame: (cellId, frameJson) => ipcRenderer.invoke('figurePanels:updateCropFrame', cellId, frameJson),
  updateCropHeight: (cellId, frameJson, frameHeightPx, rowHeightOverride) => ipcRenderer.invoke('figurePanels:updateCropHeight', cellId, frameJson, frameHeightPx, rowHeightOverride),
  clearCellContent: (cellIds) => ipcRenderer.invoke('figurePanels:clearCellContent', cellIds),
  clearCellFormatting: (cellIds) => ipcRenderer.invoke('figurePanels:clearCellFormatting', cellIds),
  updateCellText: (cellId, finalText, finalRangesJson, finalStyleRangesJson) =>
    ipcRenderer.invoke('figurePanels:updateCellText', cellId, finalText, finalRangesJson, finalStyleRangesJson),
  applyCellStylePatch: (cellIds, stylePatchJson) => ipcRenderer.invoke('figurePanels:applyCellStylePatch', cellIds, stylePatchJson),
  applyCellStylePatches: (patches) => ipcRenderer.invoke('figurePanels:applyCellStylePatches', patches),
  updateBracketValues: (cellIds, bracketValue) => ipcRenderer.invoke('figurePanels:updateBracketValues', cellIds, bracketValue),
  updateCellShape: (cellId, shapeType, color) => ipcRenderer.invoke('figurePanels:updateCellShape', cellId, shapeType, color),
  drawCropAcrossCells: (panelId, annotationId, box, cellWidthPx, autoProteinLabelNameSource) =>
    ipcRenderer.invoke('figurePanels:drawCropAcrossCells', panelId, annotationId, box, cellWidthPx, autoProteinLabelNameSource),
  fillRangeWithCellShape: (panelId, box, shapeType, color) => ipcRenderer.invoke('figurePanels:fillRangeWithCellShape', panelId, box, shapeType, color),
  updateColumnWidth: (panelId, columnStart, newWidthPx) => ipcRenderer.invoke('figurePanels:updateColumnWidth', panelId, columnStart, newWidthPx),
  updateColumnWidths: (panelId, columnStarts, newWidthPx) => ipcRenderer.invoke('figurePanels:updateColumnWidths', panelId, columnStarts, newWidthPx),
  updateRowHeightOverride: (rowId, heightOverridePx) => ipcRenderer.invoke('figurePanels:updateRowHeightOverride', rowId, heightOverridePx),
  updateRowHeightOverrides: (rowIds, heightOverridePx) => ipcRenderer.invoke('figurePanels:updateRowHeightOverrides', rowIds, heightOverridePx),
  updateCropMwUnitPosition: (cellId, position) => ipcRenderer.invoke('figurePanels:updateCropMwUnitPosition', cellId, position),
  updateMwUnitPosition: (panelId, position) => ipcRenderer.invoke('figurePanels:updateMwUnitPosition', panelId, position),
  updateRowSpacing: (panelId, rowSpacingPx) => ipcRenderer.invoke('figurePanels:updateRowSpacing', panelId, rowSpacingPx),
  updateColumnSpacing: (panelId, columnSpacingPx) => ipcRenderer.invoke('figurePanels:updateColumnSpacing', panelId, columnSpacingPx),
  updateRowSpacingOverride: (rowId, spacingOverridePx) => ipcRenderer.invoke('figurePanels:updateRowSpacingOverride', rowId, spacingOverridePx),
  pasteRange: (panelId, anchorRow, anchorColumn, clipboard, options) => ipcRenderer.invoke('figurePanels:pasteRange', panelId, anchorRow, anchorColumn, clipboard, options),
  fillRange: (input) => ipcRenderer.invoke('figurePanels:fillRange', input),
  resolveBoundAnnotation: (annotationId, markSide, frameOverride) => ipcRenderer.invoke('figurePanels:resolveBoundAnnotation', annotationId, markSide, frameOverride),
  insertBoundAnnotationCell: (cellId, annotationId, sideRelativeToImage, markSide, replaceContents) =>
    ipcRenderer.invoke('figurePanels:insertBoundAnnotationCell', cellId, annotationId, sideRelativeToImage, markSide, replaceContents),
  swapBoundAnnotationSide: (cellId) => ipcRenderer.invoke('figurePanels:swapBoundAnnotationSide', cellId),
  swapMwProteinSides: (cropCellId) => ipcRenderer.invoke('figurePanels:swapMwProteinSides', cropCellId),
  resetMwLabelFormatting: (cellId) => ipcRenderer.invoke('figurePanels:resetMwLabelFormatting', cellId),
  insertPanelShape: (panelId, shapeType, geometry, styleJson, textValue) =>
    ipcRenderer.invoke('figurePanels:insertPanelShape', panelId, shapeType, geometry, styleJson, textValue),
  updatePanelShapeGeometry: (shapeId, geometry) => ipcRenderer.invoke('figurePanels:updatePanelShapeGeometry', shapeId, geometry),
  applyPanelShapeStylePatch: (shapeId, stylePatchJson) => ipcRenderer.invoke('figurePanels:applyPanelShapeStylePatch', shapeId, stylePatchJson),
  updatePanelShapeText: (shapeId, textValue, textVerticalScriptRangesJson) =>
    ipcRenderer.invoke('figurePanels:updatePanelShapeText', shapeId, textValue, textVerticalScriptRangesJson),
  deletePanelShape: (shapeId) => ipcRenderer.invoke('figurePanels:deletePanelShape', shapeId),
  listChartSources: () => ipcRenderer.invoke('figurePanels:listChartSources'),
  listChartCropCells: (panelId, sourceImageId) => ipcRenderer.invoke('figurePanels:listChartCropCells', panelId, sourceImageId),
  createChartShape: (input) => ipcRenderer.invoke('figurePanels:createChartShape', input),
  addChartRow: (input) => ipcRenderer.invoke('figurePanels:addChartRow', input),
  createChartFigure: (input) => ipcRenderer.invoke('figurePanels:createChartFigure', input),
  detachChart: (shapeId) => ipcRenderer.invoke('figurePanels:detachChart', shapeId),
  relinkChart: (shapeId, sourceImageId) => ipcRenderer.invoke('figurePanels:relinkChart', shapeId, sourceImageId),
  refreshChart: (shapeId) => ipcRenderer.invoke('figurePanels:refreshChart', shapeId),
  alignChartToCell: (shapeId, cellId, geometry) => ipcRenderer.invoke('figurePanels:alignChartToCell', shapeId, cellId, geometry)
}

const exportApi: ExportApi = {
  showSaveDialog: (defaultFileName, extensionLabel, extension) => ipcRenderer.invoke('export:showSaveDialog', defaultFileName, extensionLabel, extension),
  writeTextFile: (filePath, content) => ipcRenderer.invoke('export:writeTextFile', filePath, content),
  writeBinaryFile: (filePath, data) => ipcRenderer.invoke('export:writeBinaryFile', filePath, data),
  copyImageToClipboard: (data, transparent) => ipcRenderer.invoke('export:copyImageToClipboard', data, transparent),
  copySvgToClipboard: (svgText, pngFallback, transparent) => ipcRenderer.invoke('export:copySvgToClipboard', svgText, pngFallback, transparent),
  readClipboardImage: () => ipcRenderer.invoke('export:readClipboardImage')
}

// Prompt 161 (spec 10B) - Figure Passport.
// Prompt 166 (spec 10C): Create review package
// Prompt 273 (SH-1..SH-3): sharing an editable copy
const share: ShareApi = {
  preview: (target, everyChannel) => ipcRenderer.invoke('share:preview', target, everyChannel),
  pickFolder: (current) => ipcRenderer.invoke('share:pickFolder', current),
  create: (request) => ipcRenderer.invoke('share:create', request),
  progress: (jobId) => ipcRenderer.invoke('share:progress', jobId),
  cancel: (jobId) => ipcRenderer.invoke('share:cancel', jobId),
  // Prompt 274 (SH-4..SH-7): adding a share to this library
  pickToAdd: () => ipcRenderer.invoke('share:pickToAdd'),
  requestAdd: (sharePath) => ipcRenderer.invoke('share:requestAdd', sharePath),
  takePending: () => ipcRenderer.invoke('share:takePending'),
  onAddPending: (listener) => {
    const handler = (): void => listener()
    ipcRenderer.on('share:addPending', handler)
    return () => {
      ipcRenderer.removeListener('share:addPending', handler)
    }
  },
  inspect: (sharePath) => ipcRenderer.invoke('share:inspect', sharePath),
  add: (token, intoFolderId) => ipcRenderer.invoke('share:add', token, intoFolderId),
  lookInside: (token) => ipcRenderer.invoke('share:lookInside', token),
  close: (token) => ipcRenderer.invoke('share:close', token),
  sharedFrom: (itemId) => ipcRenderer.invoke('share:sharedFrom', itemId)
}

const reviewPackage: ReviewPackageApi = {
  pickSavePath: (defaultName) => ipcRenderer.invoke('reviewPackage:pickSavePath', defaultName),
  create: (request) => ipcRenderer.invoke('reviewPackage:create', request),
  progress: (jobId) => ipcRenderer.invoke('reviewPackage:progress', jobId),
  open: () => ipcRenderer.invoke('reviewPackage:open'),
  openPath: (packagePath) => ipcRenderer.invoke('reviewPackage:openPath', packagePath),
  close: () => ipcRenderer.invoke('reviewPackage:close'),
  redrawStart: () => ipcRenderer.invoke('reviewPackage:redrawStart'),
  redrawCompare: (request) => ipcRenderer.invoke('reviewPackage:redrawCompare', request),
  saveRedrawReport: (text, defaultName) => ipcRenderer.invoke('reviewPackage:saveRedrawReport', text, defaultName)
}

// Prompt 181 (spec Rev 277 TU-1 / TU-3)
const tutorial: TutorialApi = {
  start: (step, flow, allTours) => ipcRenderer.invoke('tutorial:start', step, flow, allTours),
  exit: () => ipcRenderer.invoke('tutorial:exit'),
  progress: () => ipcRenderer.invoke('tutorial:progress'),
  ensure: (kind) => ipcRenderer.invoke('tutorial:ensure', kind),
  planned: (index) => ipcRenderer.invoke('tutorial:planned', index),
  canonical: (index) => ipcRenderer.invoke('tutorial:canonical', index),
  nextTour: () => ipcRenderer.invoke('tutorial:nextTour'),
  switchTour: (flow, step, allTours) => ipcRenderer.invoke('tutorial:switchTour', flow, step, allTours),
  showcase: (index, kind) => ipcRenderer.invoke('tutorial:showcase', index, kind),
  openReviewSample: (figures) => ipcRenderer.invoke('tutorial:openReviewSample', figures) // Prompt 311 (TU-R1)
}

const passport: PassportApi = {
  writeFigureFile: (request) => ipcRenderer.invoke('passport:writeFigureFile', request),
  writeFigureInFolder: (request) => ipcRenderer.invoke('passport:writeFigureInFolder', request),
  writeFigureInLibrary: (request) => ipcRenderer.invoke('passport:writeFigureInLibrary', request),
  writeFigurePdf: (request) => ipcRenderer.invoke('passport:writeFigurePdf', request),
  exportPassportOnly: (request) => ipcRenderer.invoke('passport:exportOnly', request),
  writeForCopy: (request) => ipcRenderer.invoke('passport:writeForCopy', request), // IR-8 (Prompt 239)
  copyLegendText: (panelId, layout) => ipcRenderer.invoke('passport:copyLegendText', panelId, layout),
  progress: (jobId) => ipcRenderer.invoke('passport:progress', jobId),
  pickVerifyInput: () => ipcRenderer.invoke('passport:pickVerifyInput'),
  verify: (filePath) => ipcRenderer.invoke('passport:verify', filePath),
  showExportedFile: (filePath) => ipcRenderer.invoke('passport:showExportedFile', filePath),
  openReport: (reportPath) => ipcRenderer.invoke('passport:openReport', reportPath),
  showPassportFolder: (folder) => ipcRenderer.invoke('passport:showPassportFolder', folder),
  saveOfflineVerifier: () => ipcRenderer.invoke('passport:saveOfflineVerifier') // Prompt 243 (IR-11)
}

const cropBrowser: CropBrowserApi = {
  list: (page, pageSize, sortColumns, query) => ipcRenderer.invoke('cropBrowser:list', page, pageSize, sortColumns, query),
  thumbnail: (annotationId, size) => ipcRenderer.invoke('cropBrowser:thumbnail', annotationId, size),
  locateSourceImage: (annotationId) => ipcRenderer.invoke('cropBrowser:locateSourceImage', annotationId),
  listFiguresUsingCrop: (annotationId) => ipcRenderer.invoke('cropBrowser:listFiguresUsingCrop', annotationId),
  resolveSourceImage: (annotationId) => ipcRenderer.invoke('cropBrowser:resolveSourceImage', annotationId)
}

const library: LibraryApi = {
  takeUpgradeNotice: () => ipcRenderer.invoke('library:takeUpgradeNotice'),
  getStatus: () => ipcRenderer.invoke('library:getStatus'),
  chooseFolder: () => ipcRenderer.invoke('library:chooseFolder'),
  openLibrary: (folderPath) => ipcRenderer.invoke('library:openLibrary', folderPath),
  createLibrary: (parentFolder, name) => ipcRenderer.invoke('library:createLibrary', parentFolder, name),
  removeRecentLibrary: (path) => ipcRenderer.invoke('library:removeRecentLibrary', path),
  splitDetails: () => ipcRenderer.invoke('library:splitDetails'),
  resolveSplit: (action) => ipcRenderer.invoke('library:resolveSplit', action),
  showSplitInFolder: (fileName) => ipcRenderer.invoke('library:showSplitInFolder', fileName),
  checkSplitOnFocus: () => ipcRenderer.invoke('library:checkSplitOnFocus'),
  resolveOpenElsewhere: (kind) => ipcRenderer.invoke('library:resolveOpenElsewhere', kind),
  checkOpenElsewhereOnFocus: (force) => ipcRenderer.invoke('library:checkOpenElsewhereOnFocus', force),
  // Prompt 258 (OC-4..OC-8)
  resolveSyncWait: (kind) => ipcRenderer.invoke('library:resolveSyncWait', kind),
  retake: (options) => ipcRenderer.invoke('library:retake', options),
  autoReleaseState: () => ipcRenderer.invoke('autoRelease:getState'),
  onAutoReleaseChanged: (listener) => {
    const handler = (_event: unknown, state: { paused: boolean }): void => listener(state)
    ipcRenderer.on('autoRelease:changed', handler)
    return () => {
      ipcRenderer.removeListener('autoRelease:changed', handler)
    }
  },
  setAutoReleaseBusy: (busy) => ipcRenderer.invoke('autoRelease:setBusy', busy),
  noteAutoReleaseActivity: () => ipcRenderer.invoke('autoRelease:activity'),
  // Prompt 286 (K-19)
  watchFolderState: () => ipcRenderer.invoke('library:watchFolderState'),
  watchFolderChoose: () => ipcRenderer.invoke('library:watchFolderChoose'),
  watchFolderUse: (folder) => ipcRenderer.invoke('library:watchFolderUse', folder),
  watchFolderSet: (patch) => ipcRenderer.invoke('library:watchFolderSet', patch),
  watchFolderNotice: () => ipcRenderer.invoke('library:watchFolderNotice'),
  watchFolderDismiss: (which) => ipcRenderer.invoke('library:watchFolderDismiss', which),
  onWatchFolderChanged: (listener) => {
    const handler = (): void => listener()
    ipcRenderer.on('library:watchFolderChanged', handler)
    return () => {
      ipcRenderer.removeListener('library:watchFolderChanged', handler)
    }
  }
}

const gallery: GalleryApi = {
  list: () => ipcRenderer.invoke('gallery:list'),
  renditionInfo: (figureIds) => ipcRenderer.invoke('gallery:renditionInfo', figureIds),
  getRendition: (figureId, hash, kind) => ipcRenderer.invoke('gallery:getRendition', figureId, hash, kind),
  saveRendition: (figureId, hash, kind, data) => ipcRenderer.invoke('gallery:saveRendition', figureId, hash, kind, data),
  sweep: () => ipcRenderer.invoke('gallery:sweep'),
  setStarred: (figureId, starred) => ipcRenderer.invoke('gallery:setStarred', figureId, starred),
  recordViewed: (figureId) => ipcRenderer.invoke('gallery:recordViewed', figureId),
  listAlbums: () => ipcRenderer.invoke('gallery:listAlbums'),
  createAlbum: (name, queryJson) => ipcRenderer.invoke('gallery:createAlbum', name, queryJson),
  renameAlbum: (id, name) => ipcRenderer.invoke('gallery:renameAlbum', id, name),
  deleteAlbum: (id) => ipcRenderer.invoke('gallery:deleteAlbum', id),
  reorderAlbums: (orderedIds) => ipcRenderer.invoke('gallery:reorderAlbums', orderedIds),
  saveMeta: (figureId, hash, meta) => ipcRenderer.invoke('gallery:saveMeta', figureId, hash, meta),
  stageCopyFile: (batchId, fileName, data) => ipcRenderer.invoke('gallery:stageCopyFile', batchId, fileName, data),
  copyStagedFiles: (batchId, fileNames) => ipcRenderer.invoke('gallery:copyStagedFiles', batchId, fileNames),
  discardCopyBatch: (batchId) => ipcRenderer.invoke('gallery:discardCopyBatch', batchId),
  pickFolder: () => ipcRenderer.invoke('gallery:pickFolder'),
  writeFileInFolder: (folder, fileName, data) => ipcRenderer.invoke('gallery:writeFileInFolder', folder, fileName, data)
}

const shapeIcons: ShapeIconsApi = {
  list: () => ipcRenderer.invoke('shapeIcons:list'),
  createFromPath: (filePath) => ipcRenderer.invoke('shapeIcons:createFromPath', filePath),
  getPngData: (id) => ipcRenderer.invoke('shapeIcons:getPngData', id),
  remove: (id) => ipcRenderer.invoke('shapeIcons:remove', id)
}

// Prompt 175 (FA-3 / FA-4): files opened from Windows - main queues them; the shell takes them when told
const openFiles: OpenFilesApi = {
  take: () => ipcRenderer.invoke('openFiles:take'),
  count: () => ipcRenderer.invoke('openFiles:count'),
  onPending: (listener) => {
    const handler = (): void => listener()
    ipcRenderer.on('openFiles:pending', handler)
    return () => {
      ipcRenderer.removeListener('openFiles:pending', handler)
    }
  }
}

// Prompt 307 (FP-3): a refused `blotstudio://show` link is a toast in the window
const showLink: ShowLinkApi = {
  takeRefusals: () => ipcRenderer.invoke('showLink:takeRefusals'),
  onRefused: (listener) => {
    const handler = (): void => {
      void ipcRenderer.invoke('showLink:takeRefusals').then((list: string[]) => {
        for (const m of list) listener(m)
      })
    }
    ipcRenderer.on('showLink:refused', handler)
    return () => {
      ipcRenderer.removeListener('showLink:refused', handler)
    }
  }
}

// Wave 296 OB-S3 (Prompt 298): Settings > Signing
const signing: SigningApi = {
  status: () => ipcRenderer.invoke('signing:status'),
  create: (name, orcid) => ipcRenderer.invoke('signing:create', name, orcid),
  deleteKey: () => ipcRenderer.invoke('signing:delete'),
  setSignExports: (on) => ipcRenderer.invoke('signing:setSignExports', on),
  exportPublicKey: () => ipcRenderer.invoke('signing:exportPublicKey'),
  exportBackup: (password) => ipcRenderer.invoke('signing:exportBackup', password),
  pickBackup: () => ipcRenderer.invoke('signing:pickBackup'),
  importBackup: (password) => ipcRenderer.invoke('signing:importBackup', password)
}

// Prompt 300 (OB-D1, OB-D2): the Open Blot package and the interactive figure
const openblot: OpenBlotApi = {
  depositDefaults: (panelId) => ipcRenderer.invoke('openblot:depositDefaults', panelId),
  pickPackagePath: (fileName) => ipcRenderer.invoke('openblot:pickPackagePath', fileName),
  writePackage: (request) => ipcRenderer.invoke('openblot:writePackage', request),
  pickInteractivePath: (fileName) => ipcRenderer.invoke('openblot:pickInteractivePath', fileName),
  writeInteractive: (request) => ipcRenderer.invoke('openblot:writeInteractive', request),
  showFile: (filePath) => ipcRenderer.invoke('openblot:showFile', filePath)
}

// Resolving a dropped DOM File to a real filesystem path needs webUtils (Electron ≥32) — it only
// works from preload/main, never the renderer directly, and doesn't need an IPC round trip.
const appInfo = {
  version: (): Promise<string> => ipcRenderer.invoke('app:version')
}

// Prompt 317 (WP-3): the welcome page asks main for this launch's greeting (Prompt 322 WN-2: the start-time question is gone with the start-time full view)
const welcome: WelcomeApi = {
  greeting: () => ipcRenderer.invoke('welcome:greeting')
}

const api = {
  appInfo,
  welcome,
  filesystem,
  history,
  import: importApi,
  acquisition,
  storage,
  theme,
  fileNav,
  imageSet,
  images,
  annotations,
  mwMarks,
  quantification,
  figurePanels,
  gallery,
  cropBrowser,
  export: exportApi,
  passport,
  signing,
  openblot,
  reviewPackage,
  share,
  tutorial,
  openFiles,
  showLink,
  library,
  shapeIcons,
  suggestions,
  antibodyCatalogue,
  aiAssistants,
  aiSuggestions,
  librarySearch,
  editTransfer,
  replaceImage,
  restore,
  getPathForFile: (file: File): string => webUtils.getPathForFile(file)
}

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('api', api)
} else {
  // @ts-expect-error (contextIsolation disabled — attach directly to window)
  window.api = api
}
