import { ipcMain } from 'electron'
import type { MwUnitPosition } from '../../shared/mwUnitLayout'
import { getProjectDb, getProjectRoot } from '../project/currentProject'
import {
  applyCellStylePatch,
  applyCellStylePatches,
  commitExternalImageIntoCell,
  createBlankPanel,
  createPanelFromSource,
  deleteColumn,
  deleteColumns,
  isFigurePanelLocked,
  deleteRow,
  removeRows,
  fillRange,
  getPanelWithContents,
  mendUnclickableSlots,
  clearCellContent,
  clearCellFormatting,
  insertBoundAnnotationCell,
  insertColumn,
  insertCropIntoCell,
  insertRow,
  insertRows,
  insertColumns,
  pasteIntoCells,
  reorderRows,
  splitCellGroups,
  updateRowSpacingOverrides,
  updateColumnSpacingRange,
  resetSpacingOverrides,
  mergeCells,
  nextUntitledPanelName,
  getFigurePanelTagNames,
  lockFigurePanel,
  pasteRange,
  replaceFigurePanelTagNames,
  resetMwLabelFormatting,
  resolveBoundAnnotation,
  reorderColumn,
  reorderRow,
  splitCells,
  swapBoundAnnotationSide,
  swapMwProteinSides,
  updateBracketValues,
  updateCellShape,
  fillRangeWithCellShape,
  drawCropAcrossCells,
  updateColumnSpacing,
  updateCellText,
  updateColumnWidth,
  updateColumnWidths,
  updateCropFrame,
  updateCropHeight,
  updateFigurePanelNotes,
  updateRowHeightOverride,
  updateRowHeightOverrides,
  updateCropMwUnitPosition,
  updateMwUnitPosition,
  updateRowSpacing,
  updateRowSpacingOverride,
  unlockFigurePanel
} from '../db/figurePanelRepository'
import type { SideRelativeToImage } from '../../shared/boundAnnotationCell'
import type { CellShapeType, SelectionBoundingBox } from '../../shared/figureLayout'
import { getCropThumbnailFor, listCropsForBrowser, listFiguresUsingCrop, locateCropSourceImage, resolveCropSourceImage } from '../db/cropBrowserRepository'
import type { CellClipboard, CellStylePatchEntry, CreateBlankPanelInput, CreatePanelFromSourceInput, CropSortColumn, FillRangeInput, MergeSplitOption, MwFrameOverride } from '../../shared/figurePanelTypes'
import { alignChartToCell, attachResolvedCharts, createChartShape, detachChart, listChartCropCells, listChartSources, refreshChart, relinkChart } from '../db/chartRepository'
import { addChartRowToFigure, createChartFigure } from '../db/quantFigureRepository'
import { addSampleKey } from '../db/sampleKeyRepository'
import { applyPanelShapeStylePatch, deletePanelShape, insertPanelShape, updatePanelShapeGeometry, updatePanelShapeText } from '../db/panelShapeRepository'
import type { PanelShapeType } from '../../shared/panelShapeTypes'

export function registerFigurePanelsIpc(): void {
  // §10.6.2 - a chart shape's numbers are resolved here (from the cached quantification results) so every consumer of a panel read - canvas, SVG,
  // PNG, hover preview - draws the same live data.
  ipcMain.handle('figurePanels:get', async (_event, panelId: string) => {
    // a slot no cell covers can never be clicked (an old merge / split bug): mend it in the stored figure before it is read
    try {
      const mended = mendUnclickableSlots(getProjectDb(), panelId)
      if (mended.length > 0) console.warn(`[figure grid] figure ${panelId}: mended ${mended.length} slot(s) that could not be clicked: ${mended.join('; ')}`)
    } catch (err) {
      console.warn(`[figure grid] figure ${panelId}: could not mend unclickable slots: ${String(err)}`)
    }
    const contents = getPanelWithContents(getProjectDb(), panelId)
    return contents ? attachResolvedCharts(getProjectDb(), getProjectRoot(), contents) : contents
  })
  ipcMain.handle('figurePanels:isLocked', (_event, panelId: string) => isFigurePanelLocked(getProjectDb(), panelId))
  ipcMain.handle('figurePanels:createBlank', (_event, input: CreateBlankPanelInput) => createBlankPanel(getProjectDb(), input))
  ipcMain.handle('figurePanels:createFromSource', (_event, input: CreatePanelFromSourceInput) => createPanelFromSource(getProjectDb(), input))
  ipcMain.handle('figurePanels:nextUntitledName', () => nextUntitledPanelName(getProjectDb()))
  ipcMain.handle('figurePanels:getTagNames', (_event, panelId: string) => getFigurePanelTagNames(getProjectDb(), panelId))
  ipcMain.handle('figurePanels:replaceTagNames', (_event, panelId: string, tagNames: string[]) =>
    replaceFigurePanelTagNames(getProjectDb(), panelId, tagNames)
  )
  // §10.0.4
  ipcMain.handle('figurePanels:updateNotes', (_event, panelId: string, notes: string) => updateFigurePanelNotes(getProjectDb(), panelId, notes))
  ipcMain.handle('figurePanels:lock',(_event, panelId: string) => lockFigurePanel(getProjectDb(), panelId))
  ipcMain.handle('figurePanels:unlock', (_event, panelId: string) => unlockFigurePanel(getProjectDb(), panelId))

  // §10.2
  ipcMain.handle('figurePanels:insertColumn', (_event, panelId: string, k: number) => insertColumn(getProjectDb(), panelId, k))
  ipcMain.handle('figurePanels:deleteColumn', (_event, panelId: string, columnIndex: number) => deleteColumn(getProjectDb(), panelId, columnIndex))
  ipcMain.handle('figurePanels:deleteColumns', (_event, panelId: string, columnIndices: number[]) => deleteColumns(getProjectDb(), panelId, columnIndices))
  ipcMain.handle('figurePanels:insertRow', (_event, panelId: string, k: number) => insertRow(getProjectDb(), panelId, k))
  ipcMain.handle('figurePanels:deleteRow', (_event, rowId: string) => deleteRow(getProjectDb(), rowId))
  // Prompt 267 (MO-2): several rows / columns / merges / rows' spacing in one write each
  ipcMain.handle('figurePanels:insertRows', (_event, panelId: string, boundaries: number[]) => insertRows(getProjectDb(), panelId, boundaries))
  // Spec Rev 338 FE-6 (Prompt 309): `Sample key` - the key block below the figure, one undo step
  ipcMain.handle('figurePanels:addSampleKey', (_event, panelId: string) => addSampleKey(getProjectDb(), panelId))
  ipcMain.handle('figurePanels:insertColumns', (_event, panelId: string, boundaries: number[]) => insertColumns(getProjectDb(), panelId, boundaries))
  ipcMain.handle('figurePanels:reorderRows', (_event, panelId: string, from: number, count: number, to: number, options?: MergeSplitOption) =>
    reorderRows(getProjectDb(), panelId, from, count, to, options)
  )
  ipcMain.handle('figurePanels:splitCellGroups', (_event, panelId: string, groupIds: string[]) => splitCellGroups(getProjectDb(), panelId, groupIds))
  // Spec Rev 338 FE-3 (Prompt 308): range spacing
  ipcMain.handle('figurePanels:updateColumnSpacingRange', (_event, panelId: string, gapIndices: number[], spacingPx: number | null) =>
    updateColumnSpacingRange(getProjectDb(), panelId, gapIndices, spacingPx)
  )
  ipcMain.handle('figurePanels:resetSpacingOverrides', (_event, panelId: string) => resetSpacingOverrides(getProjectDb(), panelId))
  ipcMain.handle('figurePanels:updateRowSpacingOverrides', (_event, rowIds: string[], spacingOverridePx: number | null) =>
    updateRowSpacingOverrides(getProjectDb(), rowIds, spacingOverridePx)
  )
  ipcMain.handle('figurePanels:pasteIntoCells', (_event, panelId: string, cellIds: string[], clipboard: CellClipboard) => pasteIntoCells(getProjectDb(), panelId, cellIds, clipboard))
  ipcMain.handle('figurePanels:removeRows', (_event, panelId: string, rowIds: string[]) => removeRows(getProjectDb(), panelId, rowIds))
  // §10.2.1
  ipcMain.handle('figurePanels:reorderRow', (_event, panelId: string, rowId: string, from: number, to: number, options?: MergeSplitOption) =>
    reorderRow(getProjectDb(), panelId, rowId, from, to, options)
  )
  ipcMain.handle('figurePanels:reorderColumn', (_event, panelId: string, from: number, to: number, spanWidth?: number, options?: MergeSplitOption) =>
    reorderColumn(getProjectDb(), panelId, from, to, spanWidth, options)
  )
  // §10.3.1
  ipcMain.handle('figurePanels:mergeCells', (_event, panelId: string, cellIds: string[]) => mergeCells(getProjectDb(), panelId, cellIds))
  // 10.4.2 - draw an armed crop across cells of one row (merge + insert + labels + row stretch, one undo step).
  ipcMain.handle(
    'figurePanels:drawCropAcrossCells',
    (_event, panelId: string, annotationId: string, box: { r0: number; r1: number; c0: number; c1: number }, cellWidthPx: number, autoProteinLabelNameSource?: 'protein') =>
      drawCropAcrossCells(getProjectDb(), panelId, annotationId, box, cellWidthPx, autoProteinLabelNameSource)
  )
  ipcMain.handle('figurePanels:fillRangeWithCellShape', (_event, panelId: string, box: SelectionBoundingBox, shapeType: CellShapeType, color: string) =>
    fillRangeWithCellShape(getProjectDb(), panelId, box, shapeType, color)
  )
  ipcMain.handle('figurePanels:splitCells', (_event, groupId: string) => splitCells(getProjectDb(), groupId))
  // §10.4 — also backs §10.3's `Set image`, which calls this same handler scoped to a different cell.
  ipcMain.handle('figurePanels:insertCrop', (_event, cellId: string, annotationId: string, cellWidthPx: number, autoProteinLabelNameSource?: 'protein') =>
    insertCropIntoCell(getProjectDb(), cellId, annotationId, cellWidthPx, autoProteinLabelNameSource)
  )
  // §10.4.1 — direct image input (drag-and-drop/clipboard paste) into an empty cell.
  ipcMain.handle(
    'figurePanels:commitExternalImageIntoCell',
    (_event, cellId: string, source: { kind: 'file'; path: string } | { kind: 'buffer'; buffer: ArrayBuffer }, cellWidthPx: number) => {
      const resolvedSource = source.kind === 'file' ? source : { kind: 'buffer' as const, buffer: Buffer.from(source.buffer) }
      return commitExternalImageIntoCell(getProjectDb(), getProjectRoot(), cellId, resolvedSource, cellWidthPx)
    }
  )
  // §10.5/§10.5.1 — commits an alignment-handle drag's final frame on mouseup.
  ipcMain.handle('figurePanels:updateCropFrame', (_event, cellId: string, frameJson: string) => updateCropFrame(getProjectDb(), cellId, frameJson))
  // §10.5.2 - a height-handle drag's single write (frame + frame_height_px + optionally the row's height override).
  ipcMain.handle('figurePanels:updateCropHeight', (_event, cellId: string, frameJson: string, frameHeightPx: number, rowHeightOverride: number | null | undefined) =>
    updateCropHeight(getProjectDb(), cellId, frameJson, frameHeightPx, rowHeightOverride)
  )
  // Backspace/Delete on a selected cell or range — clears crop OR text content back to 'empty'.
  ipcMain.handle('figurePanels:clearCellContent', (_event, cellIds: string[]) => clearCellContent(getProjectDb(), cellIds))
  // "Clear formatting" toolbar tool — resets each selected cell's style_json to default, content kept.
  ipcMain.handle('figurePanels:clearCellFormatting', (_event, cellIds: string[]) => clearCellFormatting(getProjectDb(), cellIds))
  // §10.7.1's commit step. §10.7.3.1: finalRangesJson is a third argument, not a sibling method —
  // this was updateCellText's one and only call site (checked via grep) before this change.
  ipcMain.handle('figurePanels:updateCellText', (_event, cellId: string, finalText: string, finalRangesJson: string, finalStyleRangesJson?: string) =>
    updateCellText(getProjectDb(), cellId, finalText, finalRangesJson, finalStyleRangesJson)
  )
  // §10.7's formatting controls (bold/italic/underline, the 9-position alignment picker).
  ipcMain.handle('figurePanels:applyCellStylePatch', (_event, cellIds: string[], stylePatchJson: string) =>
    applyCellStylePatch(getProjectDb(), cellIds, stylePatchJson)
  )
  // §10.7.5 — border presets/Style/Thickness/Colour, one (possibly different) patch per cell.
  ipcMain.handle('figurePanels:applyCellStylePatches', (_event, patches: CellStylePatchEntry[]) => applyCellStylePatches(getProjectDb(), patches))
  // §10.7.5's Bracket control — figure_cells.bracket_value, a top-level column, not style_json.
  ipcMain.handle('figurePanels:updateBracketValues', (_event, cellIds: string[], bracketValue: number) =>
    updateBracketValues(getProjectDb(), cellIds, bracketValue)
  )
  // §10.7.9 (row 48) — figure_cells.cell_shape_type/cell_shape_color, a top-level column pair.
  // Shared by the Shapes ▾ palette's drop handler, the colour swatch, and the right-click
  // "Remove shape" item (shapeType=color=null).
  ipcMain.handle('figurePanels:updateCellShape', (_event, cellId: string, shapeType: CellShapeType | null, color: string | null) =>
    updateCellShape(getProjectDb(), cellId, shapeType, color)
  )
  // §10.7.2's cell-size dropdown.
  ipcMain.handle('figurePanels:updateColumnWidth', (_event, panelId: string, columnStart: number, newWidthPx: number) =>
    updateColumnWidth(getProjectDb(), panelId, columnStart, newWidthPx)
  )
  ipcMain.handle('figurePanels:updateColumnWidths', (_event, panelId: string, columnStarts: number[], newWidthPx: number) =>
    updateColumnWidths(getProjectDb(), panelId, columnStarts, newWidthPx)
  )
  ipcMain.handle('figurePanels:updateRowHeightOverride', (_event, rowId: string, heightOverridePx: number | null) =>
    updateRowHeightOverride(getProjectDb(), rowId, heightOverridePx)
  )
  ipcMain.handle('figurePanels:updateRowHeightOverrides', (_event, rowIds: string[], heightOverridePx: number | null) =>
    updateRowHeightOverrides(getProjectDb(), rowIds, heightOverridePx)
  )
  ipcMain.handle('figurePanels:updateCropMwUnitPosition', (_event, cellId: string, position: MwUnitPosition) => updateCropMwUnitPosition(getProjectDb(), cellId, position))
  ipcMain.handle('figurePanels:updateMwUnitPosition', (_event, panelId: string, position: MwUnitPosition | null) => updateMwUnitPosition(getProjectDb(), panelId, position))
  ipcMain.handle('figurePanels:updateRowSpacing', (_event, panelId: string, rowSpacingPx: number) => updateRowSpacing(getProjectDb(), panelId, rowSpacingPx))
  ipcMain.handle('figurePanels:updateColumnSpacing', (_event, panelId: string, columnSpacingPx: number) =>
    updateColumnSpacing(getProjectDb(), panelId, columnSpacingPx)
  )
  ipcMain.handle('figurePanels:updateRowSpacingOverride', (_event, rowId: string, spacingOverridePx: number | null) =>
    updateRowSpacingOverride(getProjectDb(), rowId, spacingOverridePx)
  )
  // §10.7.4 — Paste.
  ipcMain.handle('figurePanels:pasteRange', (_event, panelId: string, anchorRow: number, anchorColumn: number, clipboard: CellClipboard, options?: MergeSplitOption) =>
    pasteRange(getProjectDb(), panelId, anchorRow, anchorColumn, clipboard, options)
  )
  // §10.7.6 — the fill handle.
  ipcMain.handle('figurePanels:fillRange', (_event, input: FillRangeInput) => fillRange(getProjectDb(), input))
  // §10.9/§8.4.1. `markSide` (post-launch fix, boundAnnotationCell.ts) picks which of the crop's
  // physical edges to pull marks from; defaults to 'right' if omitted. `frameOverride` (second
  // post-launch fix) resolves marks against a specific figure cell's own frame.
  ipcMain.handle('figurePanels:resolveBoundAnnotation', (_event, annotationId: string, markSide?: SideRelativeToImage, frameOverride?: MwFrameOverride) =>
    resolveBoundAnnotation(getProjectDb(), annotationId, markSide, frameOverride)
  )
  // §4.2/§8.4.1 — creation, via the cell right-click menu's items.
  ipcMain.handle(
    'figurePanels:insertBoundAnnotationCell',
    (_event, cellId: string, annotationId: string, sideRelativeToImage: SideRelativeToImage, markSide?: SideRelativeToImage, replaceContents?: boolean) =>
      insertBoundAnnotationCell(getProjectDb(), cellId, annotationId, sideRelativeToImage, markSide, undefined, replaceContents)
  )
  // §10.3's table — `Swap side`.
  ipcMain.handle('figurePanels:swapBoundAnnotationSide', (_event, cellId: string) => swapBoundAnnotationSide(getProjectDb(), cellId))
  // Post-launch — the crop-cell menu's `Switch MW-label/protein-name side`.
  ipcMain.handle('figurePanels:swapMwProteinSides', (_event, cropCellId: string) => swapMwProteinSides(getProjectDb(), cropCellId))
  // §8.4.2 — `Reset MW-label formatting`.
  ipcMain.handle('figurePanels:resetMwLabelFormatting', (_event, cellId: string) => resetMwLabelFormatting(getProjectDb(), cellId))

  // §10.6 — panel shape annotations.
  ipcMain.handle(
    'figurePanels:insertPanelShape',
    (
      _event,
      panelId: string,
      shapeType: PanelShapeType,
      geometry: { x: number; y: number; width: number; height: number; rotationDeg: number },
      styleJson?: string,
      textValue?: string | null
    ) =>
      insertPanelShape(getProjectDb(), {
        panelId,
        shapeType,
        x: geometry.x,
        y: geometry.y,
        width: geometry.width,
        height: geometry.height,
        rotationDeg: geometry.rotationDeg,
        styleJson,
        textValue
      })
  )
  ipcMain.handle('figurePanels:updatePanelShapeGeometry', (_event, shapeId: string, geometry: { x: number; y: number; width: number; height: number; rotationDeg: number }) =>
    updatePanelShapeGeometry(getProjectDb(), shapeId, geometry)
  )
  ipcMain.handle('figurePanels:applyPanelShapeStylePatch', (_event, shapeId: string, stylePatchJson: string) =>
    applyPanelShapeStylePatch(getProjectDb(), shapeId, stylePatchJson)
  )
  // §10.6.1 (row 46) — Text Box's own commit-on-blur/Enter write, text_value + textVerticalScriptRanges together (one undo step) — see panelShapeRepository.ts's updatePanelShapeText for why.
  ipcMain.handle('figurePanels:updatePanelShapeText', (_event, shapeId: string, textValue: string, textVerticalScriptRangesJson: string) =>
    updatePanelShapeText(getProjectDb(), shapeId, textValue, textVerticalScriptRangesJson)
  )
  ipcMain.handle('figurePanels:deletePanelShape', (_event, shapeId: string) => deletePanelShape(getProjectDb(), shapeId))

  // §10.6.2 - the floating Quantify bar chart.
  ipcMain.handle('figurePanels:listChartSources', () => listChartSources(getProjectDb()))
  ipcMain.handle('figurePanels:listChartCropCells', (_event, panelId: string, sourceImageId: string | null) => listChartCropCells(getProjectDb(), panelId, sourceImageId))
  ipcMain.handle('figurePanels:createChartShape', (_event, input: Parameters<typeof createChartShape>[2]) => createChartShape(getProjectDb(), getProjectRoot(), input))
  // §8.9.15 - the Quantify chart strip: a new bottom row with the chart, or a whole new chart figure (each ONE undo step).
  ipcMain.handle('figurePanels:addChartRow', (_event, input: Parameters<typeof addChartRowToFigure>[2]) => addChartRowToFigure(getProjectDb(), getProjectRoot(), input))
  ipcMain.handle('figurePanels:createChartFigure', (_event, input: Parameters<typeof createChartFigure>[2]) => createChartFigure(getProjectDb(), getProjectRoot(), input))
  ipcMain.handle('figurePanels:detachChart', (_event, shapeId: string) => detachChart(getProjectDb(), getProjectRoot(), shapeId))
  ipcMain.handle('figurePanels:relinkChart', (_event, shapeId: string, sourceImageId: string) => relinkChart(getProjectDb(), getProjectRoot(), shapeId, sourceImageId))
  ipcMain.handle('figurePanels:refreshChart', (_event, shapeId: string) => refreshChart(getProjectDb(), getProjectRoot(), shapeId))
  ipcMain.handle(
    'figurePanels:alignChartToCell',
    (_event, shapeId: string, cellId: string | null, geometry?: { x: number; y: number; width: number; height: number }) => alignChartToCell(getProjectDb(), shapeId, cellId, geometry)
  )

  ipcMain.handle('cropBrowser:list', (_event, page: number, pageSize: number, sortColumns: CropSortColumn[], query: string) =>
    listCropsForBrowser(getProjectDb(), getProjectRoot(), page, pageSize, sortColumns, query)
  )
  ipcMain.handle('cropBrowser:thumbnail', (_event, annotationId: string, size?: number) => getCropThumbnailFor(getProjectDb(), getProjectRoot(), annotationId, size))
  ipcMain.handle('cropBrowser:locateSourceImage', (_event, annotationId: string) => locateCropSourceImage(getProjectDb(), annotationId))
  ipcMain.handle('cropBrowser:listFiguresUsingCrop', (_event, annotationId: string) => listFiguresUsingCrop(getProjectDb(), annotationId))
  ipcMain.handle('cropBrowser:resolveSourceImage',(_event, annotationId: string) => resolveCropSourceImage(getProjectDb(), annotationId))
}
