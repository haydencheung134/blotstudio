// §4/§10.0/§10.0.1 — figure_panels/figure_rows/figure_cells/cell_groups row shapes, and the
// creation-form input/API surface. Shared between main (repository/IPC) and renderer.

import type { ImageRow } from './imageTypes'
import type { MwUnitPosition } from './mwUnitLayout'
import type { MwUnit } from './mwUnits'
import type { SideRelativeToImage } from './boundAnnotationCell'
import type { CropFrame } from './figureCellFrame'
import type { PanelShapeRow, PanelShapeType } from './panelShapeTypes'
import type { ChartCropCellOption } from './chartTypes'
import type { CellShapeType, SelectionBoundingBox } from './figureLayout'

// §4.2/§8.4.1 — resolveBoundAnnotation's optional live/committed-frame override (see
// figurePanelRepository.ts's own header comment on that function for the full story): when the
// caller has identified the specific figure cell governing a bound cell's marks, this names its
// frame (either the persisted crop_frame_json, or an uncommitted in-progress drag's preview frame)
// so marks resolve against it instead of the referenced annotation's own fixed geometry.
export interface MwFrameOverride {
  frame: CropFrame
  frameHeightPx: number
  cellWidthPx: number
}

export interface FigurePanelRow {
  id: string
  is_template: 0 | 1
  column_count: number
  column_widths_json: string
  row_spacing: number
  column_spacing: number
  mw_pointer_width: number
  mw_label_spacing: number
  mw_label_font_size: number
  show_gridlines: 0 | 1
  export_preference: string
  notes: string
  locked_at: string | null
  lock_snapshot_json: string | null
  // schema v35 (Prompt 305 adds the column, Prompt 308 FE-3 builds on it): JSON array of column_count - 1 gaps in column_spacing's unit, an entry null = use column_spacing;
  // NULL (or absent on an older row object) = every gap uses column_spacing
  column_spacings_json?: string | null
  // schema v37 (Prompt 335, FU-2): where the size labels show their unit; NULL (or absent on an older row object) = drawn as before v37
  mw_unit_position?: MwUnitPosition | null
}

export interface FigureCropLockSnapshot {
  geometry_json: string
  crop_frame_json: string
  // rev-231 fields (written before Prompt 133 / schema v27; kept for the phase-2 fit of a snapshot whose gamma was not 1, never read for rendering once `display_min` exists)
  gamma: number
  contrast: number
  brightness: number
  inverted: number
  // §6B.9 (Prompt 133): the four display numbers in raw pixel units. Written by every lock taken since, and by the v27 migration for older snapshots
  // (`display_migrated: 0` marks a provisional conversion whose histogram fit has not run yet; absent / 1 / 2 as for images.display_migrated).
  display_min?: number
  display_max?: number
  display_gamma?: number
  display_migrated?: 0 | 1 | 2
  content_hash: string
  // rev 173/174, §8.7.1 — the image's orientation when the lock was taken; the snapshot is decoded
  // with it. Absent on snapshots written before schema v20 = 0 (no image had been oriented then).
  orientation?: number
}

export type FigureLockSnapshotMap = Record<string, FigureCropLockSnapshot>

export interface FigureRowRow {
  id: string
  panel_id: string
  row_order: number
  spacing_override: number | null
  height_override: number | null
}

export type FigureCellContentType = 'empty' | 'text' | 'crop'

export interface FigureCellRow {
  id: string
  row_id: string
  column_start: number
  column_span: number
  row_span: number
  content_type: FigureCellContentType
  text_value: string | null
  crop_annotation_id: string | null
  crop_frame_json: string | null
  frame_height_px: number | null
  // Prompt 177 (rev 277 CG-1 / CG-4): NOT a column. The crop's thickness / length, filled when a figure is read in a v31 library (cropCellModel.ts deriveCropCells),
  // so the shown height follows the cell width (cropCellHeightPx). Absent / null = the stored frame_height_px (a locked figure, a v30 library, a cell with no crop).
  crop_aspect?: number | null
  cell_group_id: string | null
  style_json: string
  bracket_value: number | null
  // §10.7.9 (row 48) — renamed/widened from corner_triangle (§10.7.8): a per-cell geometric
  // decoration, architecturally the same kind of thing as bracket_value above (its own dedicated
  // column pair, independent of content_type, coexisting with whatever the cell already holds) —
  // NOT a new content_type, NOT a §10.6 panel shape. cell_shape_color is the shape's own stored
  // hex colour, NULL whenever cell_shape_type is NULL (no shape = no meaningful colour).
  cell_shape_type: CellShapeType | null
  cell_shape_color: string | null
}

export interface CellGroupRow {
  id: string
  panel_id: string
  primary_cell_id: string
  member_cell_ids_json: string
}

export interface FigurePanelContents {
  panel: FigurePanelRow
  rows: FigureRowRow[]
  cells: FigureCellRow[]
  groups: CellGroupRow[]
  // §10.6 — floating panel shapes, queried alongside the rest of a panel's contents so the
  // renderer gets them in the same round trip rather than a second fetch.
  shapes: PanelShapeRow[]
}

export interface CreateBlankPanelInput {
  parentId: string | null
  title: string
  numLanes: number
  notes: string
  tagNames: string[]
  // True when created from Templates mode: produces a figurePanelTemplate row instead of a
  // regular figurePanel (mirrors CreatePanelFromSourceInput.asTemplate).
  asTemplate?: boolean
}

// Also used for the two template-specific right-click clone actions (New template from panel:
// asTemplate=true, stripImages=true; Duplicate (without images): asTemplate=false,
// stripImages=true) and the plain right-click Duplicate (asTemplate=false, stripImages=false) —
// one function, four callers differing only in these two booleans and the form's own fields.
export interface CreatePanelFromSourceInput {
  sourceId: string
  parentId: string | null
  title: string
  notes: string
  tagNames: string[]
  asTemplate: boolean
  stripImages: boolean
}

export interface OkOrError {
  ok: boolean
  error?: string
  // Prompt 222 (MG-4): set when the edit was refused ONLY because of merged cells in the way - the merged-cell warning names them and offers
  // `Split these cells`, which repeats the edit with `splitBlockingMerges` (those merges split and the edit done in one undo step).
  mergeBlockers?: MergeBlocker[]
}

export interface MergeBlocker {
  groupId: string
  cells: string // `row 2, columns 2-4`
}

// Prompt 222 (MG-4): the edits the merged-cell warning can repeat with `splitBlockingMerges`.
export interface MergeSplitOption {
  splitBlockingMerges?: boolean
}

// §10.7.4's cellClipboard — lives purely in renderer React state (Copy never writes to the DB);
// this shared shape is what crosses the IPC boundary for Paste, which does. `relativeRow`/
// `relativeColumn` are 0-indexed within the copied range, top-left = (0,0). `columnSpan` is
// preserved as-is — >1 means the source cell was a merge primary.
export interface CellClipboardSnapshot {
  relativeRow: number
  relativeColumn: number
  columnSpan: number
  rowSpan: number // §10.3.1 — columnSpan's vertical sibling; >1 means the source cell was a merge primary spanning multiple rows
  contentType: FigureCellContentType
  textValue: string | null
  cropAnnotationId: string | null
  cropFrameJson: string | null
  frameHeightPx: number | null
  styleJson: string
  bracketValue: number | null
  // §10.7.9 (row 48) — renamed/widened from the old single cornerTriangle field (§10.7.8);
  // captured/restored the same way bracketValue immediately above already is — a plain column
  // pair on figure_cells, carried through copy/paste exactly like every other per-cell field here.
  cellShapeType: CellShapeType | null
  cellShapeColor: string | null
}

export interface CellClipboard {
  width: number // total columns spanned by the copied range
  height: number // total rows spanned
  cells: CellClipboardSnapshot[]
  // Row-height adjustments (figure_rows.height_override, null = content-derived) of the copied rows,
  // top to bottom — pasted onto the destination rows so a same-size paste reproduces the layout.
  rowHeightOverrides?: Array<number | null>
}

// §10.7.5 — one (possibly different) style_json patch per cell, for applyCellStylePatches. See
// figurePanelRepository.ts's own comment on why this is a sibling to applyCellStylePatch, not a
// modification of it.
export interface CellStylePatchEntry {
  cellId: string
  patchJson: string
}

// §10.7.6's fillRange — the client resolves the drag's single dominant axis and computed
// destination range (§10.7.6's own pseudocode) BEFORE calling this; the server does the actual
// grid auto-expansion (mirroring pasteRange's own append-only expansion) and per-cell patch
// writes. `rangeStart`/`rangeEnd` are inclusive row or column indices (depending on `axis`)
// EXCLUDING the source line's own span — may extend past the panel's current row/column count,
// which is exactly what triggers auto-expansion.
//
// [extension, spec.md §10.7.6] `sourceCellId`/`sourceRow`/`sourceColumn` (singular) widened to
// `sourceCellIds` (plural, ORDERED ascending along the source line's own position — the server
// trusts this order, doesn't re-derive it) — the source can now be a whole contiguous LINE (one
// row of any width, or one column of any height), not just a single cell. `sourceRow`/
// `sourceColumn` are dropped entirely: unlike the old single-cell shape, the server now derives
// each source cell's own grid position itself (it already queries figure_rows/figure_cells for
// the auto-expansion steps below), so there's no need for the client to resolve and forward it.
// `perpendicular` is new: whether this drag's own dominant axis (`axis`, above) runs ACROSS the
// source line's own orientation rather than extending along it (e.g. a horizontal source line
// dragged downward) — the client determines this itself (comparing `axis` against the source
// line's own orientation, using the identical 'row'/'column' meaning `axis` already has: 'column'
// = varies by column/horizontal, 'row' = varies by row/vertical) before calling, since it already
// has both pieces of information from resolving the drag gesture. Forces tile-repeat instead of
// arithmetic-trend continuation, matching Excel's own actual behavior for a perpendicular drag.
//
// [spec.md inconsistency, noted not fixed] spec.md's own extended pseudocode literally describes
// this call taking a `destinationCellIds[]` array instead of the `axis`/`rangeStart`/`rangeEnd`
// shape kept here — but destination cells for the auto-expansion case don't exist yet at the time
// the client would need to enumerate them (see the "grid auto-expansion" steps inside fillRange's
// own implementation), so a client-resolved `destinationCellIds[]` can't actually work for that
// case. The existing `axis`/`rangeStart`/`rangeEnd` mechanism already handles auto-expansion
// correctly and is kept here unchanged in shape, just fed by a source LINE instead of one cell.
export interface FillRangeInput {
  panelId: string
  sourceCellIds: string[]
  perpendicular: boolean
  axis: 'row' | 'column'
  rangeStart: number
  rangeEnd: number
  forceVerbatimCopy: boolean
}

// §10.9/§8.4.1 — resolved server-side (main has DB access, the renderer doesn't) rather than
// round-tripping the raw annotation/mw_marks rows out — same "derive what's actually needed"
// convention annotationRepository.ts's own getAnnotation() comment documents for its other
// main-process-internal callers. `markLabels` is pre-filtered to only marks §5.3's
// isMarkConnected/markFrac actually place inside the annotation's shape (frac already computed).
export interface ResolvedBoundAnnotation {
  proteinName: string // for a 'left'-side bound cell — entry_name-fallback already applied server-side
  proteinTarget: string // raw annotations.protein_name, for a P53 nameSource='protein' bound cell
  markLabels: Array<{ valueKda: number | null; unit: MwUnit; frac: number }> // for a 'right'-side bound cell, §8.4.1
}

export interface FigurePanelApi {
  get(panelId: string): Promise<FigurePanelContents | undefined>
  createBlank(input: CreateBlankPanelInput): Promise<{ id: string; name: string }>
  createFromSource(input: CreatePanelFromSourceInput): Promise<{ id: string; name: string }>
  nextUntitledName(): Promise<string>
  // P4.6: the authoritative panel-tag association set, distinct from filesystem list display text.
  getTagNames(panelId: string): Promise<string[] | undefined>
  replaceTagNames(panelId: string, tagNames: string[]): Promise<boolean>
  // §10.0.4: one mutate() step touching the parent panel's Date Edited; false = missing target.
  updateNotes(panelId: string, notes: string): Promise<boolean>
  lock(panelId: string): Promise<OkOrError>
  unlock(panelId: string): Promise<OkOrError>
  // §10.2
  insertColumn(panelId: string, k: number): Promise<void>
  deleteColumn(panelId: string, columnIndex: number): Promise<OkOrError>
  deleteColumns(panelId: string, columnIndices: number[]): Promise<OkOrError>
  isLocked(panelId: string): Promise<boolean>
  insertRow(panelId: string, k: number): Promise<OkOrError>
  // Prompt 267 (MO-2): one write (one undo step) per user action on several items
  insertRows(panelId: string, boundaries: number[]): Promise<OkOrError>
  // Spec Rev 338 FE-6 (Prompt 309): the sample key block below the figure (one undo step); refused when the figure already has one
  addSampleKey(panelId: string): Promise<{ ok: true; codes: number; firstRowIndex: number } | { ok: false; error: string }>
  insertColumns(panelId: string, boundaries: number[]): Promise<void>
  reorderRows(panelId: string, from: number, count: number, to: number, options?: MergeSplitOption): Promise<OkOrError>
  splitCellGroups(panelId: string, groupIds: string[]): Promise<void>
  updateRowSpacingOverrides(rowIds: string[], spacingOverridePx: number | null): Promise<void>
  // Spec Rev 338 FE-3 (Prompt 308): the gaps between selected columns (gap i between column i and i + 1; null clears), and `Reset spacing` (one undo step each)
  updateColumnSpacingRange(panelId: string, gapIndices: number[], spacingPx: number | null): Promise<void>
  resetSpacingOverrides(panelId: string): Promise<void>
  pasteIntoCells(panelId: string, cellIds: string[], clipboard: CellClipboard): Promise<OkOrError>
  // §10.3.1 — now returns OkOrError (matching deleteColumn's existing convention) so the blocking
  // "would split a merged cell" validation can be rejected instead of silently corrupting the merge.
  deleteRow(rowId: string): Promise<OkOrError>
  removeRows(panelId: string, rowIds: string[]): Promise<OkOrError>
  // §10.2.1
  // Prompt 222 (MG-4): both refuse a move that would cut a merge (OkOrError.mergeBlockers); `options.splitBlockingMerges` splits those first, one undo step.
  reorderRow(panelId: string, rowId: string, from: number, to: number, options?: MergeSplitOption): Promise<OkOrError>
  reorderColumn(panelId: string, from: number, to: number, spanWidth?: number, options?: MergeSplitOption): Promise<OkOrError>
  // §10.3.1
  mergeCells(panelId: string, cellIds: string[]): Promise<OkOrError>
  splitCells(groupId: string): Promise<void>
  // §10.4 — also backs §10.3's `Set image`, called with a different cellId.
  insertCrop(cellId: string, annotationId: string, cellWidthPx: number, autoProteinLabelNameSource?: 'protein'): Promise<void>
  // §10.4.1 — direct image input into an empty cell, via drag-and-drop or clipboard paste.
  // 'file' for a real dropped OS file (path resolved via webUtils.getPathForFile); 'buffer' for a
  // clipboard-pasted image (always a synthesized PNG, nativeImage.toPNG() -> ArrayBuffer across
  // the IPC boundary, same convention as copyImageToClipboard). Duplicate detection is
  // deliberately NOT run for this path — see figurePanelRepository.ts's own comment on why.
  commitExternalImageIntoCell(cellId: string, source: { kind: 'file'; path: string } | { kind: 'buffer'; buffer: ArrayBuffer }, cellWidthPx: number): Promise<OkOrError>
  // §10.5/§10.5.1 — commits an alignment-handle drag's final frame on mouseup.
  updateCropFrame(cellId: string, frameJson: string): Promise<void>
  // §10.5.2 (rev 237) - a height-handle drag: frame + frame_height_px (+ the row's height_override when it moved: undefined = untouched, null = cleared), one undo step.
  updateCropHeight(cellId: string, frameJson: string, frameHeightPx: number, rowHeightOverride: number | null | undefined): Promise<void>
  // Backspace/Delete on a selected crop cell.
  clearCellContent(cellIds: string[]): Promise<void>
  // "Clear formatting" toolbar tool — resets each cell's style_json to default (font, colour, size,
  // decoration, alignment, angle, borders, sub/superscript). Cell content is left untouched.
  clearCellFormatting(cellIds: string[]): Promise<void>
  // §10.7.1's commit step — `finalText` is already substituteGreek()-processed by the caller.
  // §10.7.3.1: `finalRangesJson` is the JSON.stringify'd result of substituteGreekWithRanges's own
  // shifted verticalScriptRanges, written into style_json in the same UPDATE as text_value — one
  // write, one undo step.
  // §10.7.11: `finalStyleRangesJson` = the cell's styleRanges (colour / bold / italic / underline per character), written in the same UPDATE.
  updateCellText(cellId: string, finalText: string, finalRangesJson: string, finalStyleRangesJson?: string): Promise<void>
  // §10.7's formatting controls — one json_patch, applied to every id in `cellIds` in one undo step.
  applyCellStylePatch(cellIds: string[], stylePatchJson: string): Promise<void>
  // §10.7.5 — border presets/Style/Thickness/Colour: one (possibly different) json_patch per cell,
  // still one mutateMany()/one undo step. See figurePanelRepository.ts's own comment on why this
  // is a sibling to applyCellStylePatch, not a modification of it.
  applyCellStylePatches(patches: CellStylePatchEntry[]): Promise<void>
  // §10.7.5's Bracket control — figure_cells.bracket_value, a top-level column, not style_json.
  updateBracketValues(cellIds: string[], bracketValue: number): Promise<void>
  // §10.7.9 (row 48) — figure_cells.cell_shape_type/cell_shape_color, a top-level column pair.
  // Renamed/widened from updateCornerTriangle (§10.7.8). shapeType=null clears both columns
  // (right-click "Remove shape"); a real shapeType sets/overwrites both (Shapes ▾ palette drop, or
  // the panel's own colour swatch re-colouring the currently selected shape in place).
  updateCellShape(cellId: string, shapeType: CellShapeType | null, color: string | null): Promise<void>
  // 10.7.12 - draw a Trend Shape across a cell range: merge the range and fill it, overwriting its content, in ONE undo step.
  // 10.4.2 - an armed crop drawn across cells of one row.
  drawCropAcrossCells(panelId: string, annotationId: string, box: { r0: number; r1: number; c0: number; c1: number }, cellWidthPx: number, autoProteinLabelNameSource?: 'protein'): Promise<OkOrError>
  fillRangeWithCellShape(panelId: string, box: SelectionBoundingBox, shapeType: CellShapeType, color: string): Promise<OkOrError>
  // §10.7.2's cell-size dropdown.
  updateColumnWidth(panelId: string, columnStart: number, newWidthPx: number): Promise<void>
  // §10.7.2 — same width on several columns at once (whole-column / whole-row Cell Size selection), one undo step.
  updateColumnWidths(panelId: string, columnStarts: number[], newWidthPx: number): Promise<void>
  updateRowHeightOverride(rowId: string, heightOverridePx: number | null): Promise<void>
  // §10.7.2 — same height override on several rows at once, one undo step.
  updateRowHeightOverrides(rowIds: string[], heightOverridePx: number | null): Promise<void>
  updateCropMwUnitPosition(cellId: string, position: MwUnitPosition): Promise<void> // Prompt 342 (SU-1): `Size unit` of one crop (its crop cell or a size-label cell)
  updateMwUnitPosition(panelId: string, position: MwUnitPosition | null): Promise<void> // Prompt 342 (SU-3): `Use for every crop`
  updateRowSpacing(panelId: string, rowSpacingPx: number): Promise<void>
  updateColumnSpacing(panelId: string, columnSpacingPx: number): Promise<void>
  updateRowSpacingOverride(rowId: string, spacingOverridePx: number | null): Promise<void>
  // §10.7.4 — Paste. anchorRow/anchorColumn are the destination's logical grid indices (anchorRow
  // is a plain rows-array index, i.e. row_order). One mutateMany() covering any grid expansion,
  // un-merges, cell writes, and merge re-derivation this paste needs — one undo step regardless of
  // how much of the grid it touches.
  // Prompt 222 (MG-3): refused (mergeBlockers) when the target range cuts a merge in part; `options.splitBlockingMerges` splits those first.
  pasteRange(panelId: string, anchorRow: number, anchorColumn: number, clipboard: CellClipboard, options?: MergeSplitOption): Promise<OkOrError>
  // §10.7.6 — the fill handle. One transaction/one undo step regardless of how many destination
  // cells or how much grid auto-expansion it touches, same shape as pasteRange above.
  fillRange(input: FillRangeInput): Promise<void>
  // §10.9/§8.4.1. `markSide` (post-launch fix, boundAnnotationCell.ts) picks which of the crop's
  // physical edges to pull marks from; defaults to 'right' if omitted. `frameOverride` (second
  // post-launch fix) resolves marks against a specific figure cell's own frame instead of the
  // referenced annotation's fixed geometry — see figurePanelRepository.ts's own comment.
  resolveBoundAnnotation(annotationId: string, markSide?: SideRelativeToImage, frameOverride?: MwFrameOverride): Promise<ResolvedBoundAnnotation | undefined>
  // §4.2/§8.4.1 — creation, via the cell right-click menu's items.
  insertBoundAnnotationCell(
    cellId: string,
    annotationId: string,
    sideRelativeToImage: SideRelativeToImage,
    markSide?: SideRelativeToImage,
    replaceContents?: boolean
  ): Promise<void>
  // §10.3's table — `Swap side`.
  swapBoundAnnotationSide(cellId: string): Promise<void>
  // Post-launch — the crop-cell menu's `Switch MW-label/protein-name side`.
  swapMwProteinSides(cropCellId: string): Promise<void>
  // §8.4.2 — the bound-annotation cell menu's `Reset MW-label formatting`.
  resetMwLabelFormatting(cellId: string): Promise<void>
  // §10.6 — panel shape annotations. Draw-commit: default PanelShapeStyle unless styleJson given
  // (only used by paste, §10.6's own copy/paste section — Ctrl/Cmd+C captures a shape's own
  // current style, not the default).
  insertPanelShape(
    panelId: string,
    shapeType: PanelShapeType,
    geometry: { x: number; y: number; width: number; height: number; rotationDeg: number },
    styleJson?: string,
    // §10.6.1 (row 46) — Text Box only: '' for a freshly-drawn one (immediately followed by
    // entering text-edit mode), or a copied shape's own text_value on paste. Omitted/undefined for
    // every other shape type -> NULL.
    textValue?: string | null
  ): Promise<{ id: string }>
  // §10.5.1-style handle drags — one committed UPDATE on mouseup, one undo step per gesture.
  updatePanelShapeGeometry(shapeId: string, geometry: { x: number; y: number; width: number; height: number; rotationDeg: number }): Promise<void>
  // §10.6's Shape style panel — same json_patch mechanism as applyCellStylePatch above.
  applyPanelShapeStylePatch(shapeId: string, stylePatchJson: string): Promise<void>
  // §10.6.1 (row 46) — Text Box's own commit-on-blur/Enter write; text_value + the in-progress
  // textVerticalScriptRanges together in ONE undo step (mirrors updateCellText above).
  updatePanelShapeText(shapeId: string, textValue: string, textVerticalScriptRangesJson: string): Promise<void>
  // Backspace/Delete with a shape selected.
  deletePanelShape(shapeId: string): Promise<void>
  // §10.6.2 - the floating Quantify bar chart. Each write is ONE undo step.
  listChartSources(): Promise<ChartSourceOptionDto[]>
  listChartCropCells(panelId: string, sourceImageId: string | null): Promise<ChartCropCellOption[]>
  createChartShape(input: CreateChartShapeInput): Promise<{ id: string }>
  // §8.9.15 - Quantify chart strip. Add to figure: ONE new bottom row merged across all columns + the chart over it. Save as new figure: a new figure with the
  // chart (text in cells). Each is one undo step; a locked figure is refused.
  addChartRow(input: AddChartRowDto): Promise<{ shapeId: string; rowId: string }>
  createChartFigure(input: CreateChartFigureDto): Promise<{ id: string; name: string; shapeId: string }>
  detachChart(shapeId: string): Promise<void>
  relinkChart(shapeId: string, sourceImageId: string): Promise<void>
  refreshChart(shapeId: string): Promise<void>
  alignChartToCell(shapeId: string, cellId: string | null, geometry?: { x: number; y: number; width: number; height: number }): Promise<void>
}

export interface ChartSourceOptionDto {
  imageId: string
  name: string
  signalCount: number
  normalisedAvailable: boolean
  defaultValue: 'bs' | 'normalised' | 'scaled' | 'raw'
}

export interface AddChartRowDto {
  panelId: string
  sourceImageId: string
  value?: 'raw' | 'bs' | 'normalised' | 'scaled'
  rowHeight: number
  chart: { x: number; y: number; width: number; height: number }
  fontSize: number
  borderColor: string
  borderThickness: number
  textColor: string
  fontFamily: string
}

export interface CreateChartFigureDto {
  parentId: string | null
  name: string
  sourceImageId: string
  value?: 'raw' | 'bs' | 'normalised' | 'scaled'
  spec: import('./quantChartFigure').ChartFigureSpec
  fontSize: number
  borderColor: string
  borderThickness: number
  textColor: string
  fontFamily: string
}

export interface CreateChartShapeInput {
  panelId: string
  sourceImageId: string
  x: number
  y: number
  width: number
  height: number
  fontSize: number
  borderColor: string
  borderThickness: number
  textColor: string
  fontFamily: string
}

// §10.0.2 — the SAME sort-field vocabulary and {field, direction} shape row 37's
// treeSort.ts (`SortField`/`SortColumnState`) already established for the Filesystem tree's
// click-to-sort. Declared here (shared) rather than importing the renderer's own treeSort.ts into
// main-process code: the renderer's crop-browser sort-button row reuses `clickColumn` directly for
// its OWN local state (genuinely a renderer/UI concern), and structurally-identical
// `SortColumnState[]` values pass straight into `list()` below with no conversion needed. `'edited'`
// (not `'modified'`) is the actual field id, matching treeSort.ts's real `SortField` type exactly,
// even though the sort button's own visible label reads "Modified" (§10.0.2's own mockup) — same
// label-vs-field-id split the Filesystem tree already has ("Edited" button, `field: 'edited'`).
export type CropSortField = 'name' | 'created' | 'edited' | 'tags'
export interface CropSortColumn {
  field: CropSortField
  direction: 'desc' | 'asc'
}

// §7.2/§8.3.8's crop-search query, minimal paginated form (no text query yet — nothing in this
// prompt's scope needs a search bar; §10.4 crop insertion, not built yet, is what will need it).
// §10.0.2 adds thumbnailDataUrl/createdAt/tags — createdAt/tags populated by list()'s own query,
// thumbnailDataUrl generated per-page (never for the whole library up front, never written to
// disk — see cropBrowserRepository.ts's own thumbnail cache).
export interface CropBrowserItem {
  annotationId: string
  name: string
  entryName: string
  proteinName: string
  imageFilename: string
  lastEditedAt: string
  createdAt: string
  tags: string
  thumbnailDataUrl: string
  // Prompt 256 (RS-2): the crop's image is missing its stored original (the thumbnail place says `Stored file missing`)
  sourceMissing?: boolean
  // CB-3 (Rev 298): set only for a crop with no entry name, protein name or name: its 1-based order of creation among the crops of its image (display only, never stored)
  unlabelledNumber?: number
}

export interface CropBrowserPage {
  items: CropBrowserItem[]
  total: number
  // §10.0.2 rev 213 — the 3 most recently edited crops of the WHOLE library, newest first (drives the recently-edited marker).
  recentIds: string[]
}

export interface CropBrowserApi {
  // §10.0.2 — sortColumns defaults to `Modified` descending (last_edited_at DESC) when empty,
  // identical to this pane's own pre-§10.0.2 hardcoded ordering.
  list(page: number, pageSize: number, sortColumns: CropSortColumn[], query: string): Promise<CropBrowserPage>
  // §3.7 — a small data-URL cut-out of one crop (cached server-side), or undefined when it cannot be rendered.
  // `size` picks a bucket (48 default, 144, 300 — §10.0.2 rev 213); the same rasteriser, cached per bucket.
  thumbnail(annotationId: string, size?: number): Promise<string | undefined>
  // §10.0.5 — the crop's source image id, or undefined if it is trashed / unreachable / gone.
  locateSourceImage(annotationId: string): Promise<string | undefined>
  // §10.0.6 — the live figures / templates whose cells use this crop or ANY of its linked per-channel siblings (§8.5).
  listFiguresUsingCrop(annotationId: string): Promise<FigureUseOfCrop[]>
  // §10.1.1/§6.6 — the resolved (image-set-aware, §8.5) source image for a crop's rendering pipeline.
  resolveSourceImage(annotationId: string): Promise<ImageRow | undefined>
}

// §10.0.6 — one figure / template that uses a crop (read-only lookup; trashed panels and panels under a trashed folder excluded).
export interface FigureUseOfCrop {
  panelId: string
  name: string
  isTemplate: boolean
  // The folder chain the panel lives in ('' = the library root).
  path: string
  lastEditedAt: string
  // How many cells of the panel use the crop (or a linked sibling).
  cellCount: number
  // The first such cell in reading order (row, then column), to select and scroll to.
  firstCellId: string
}
