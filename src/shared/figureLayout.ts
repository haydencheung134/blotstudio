// §10.1's exact grid pixel-layout algorithm, plus the layout-visibility filter and cell-rect
// helper it depends on. Pure geometry only — no rasterization (that's §6.6's
// getOrRenderFigureCellBitmap, not built yet since crop insertion, §10.4, isn't in scope).

import { LINE_CELL_SHAPE_TYPES, type LineCellShapeType } from './cellLineShapes'
import type { CellClipboard, CellGroupRow, FigureCellRow, FigurePanelRow, FigureRowRow } from './figurePanelTypes'
import { wrapByMeasure } from './textWrap'
import { alignX, normalizeBorderTick, parseCellStyle, type CellBorders, type CellStyle } from './figureCellStyle'
import { anchorInsetSign, isAnchorActive, isOverlapActive } from './angleAnchor'
import { tryParseBoundAnnotationJson } from './boundAnnotationCell'
import { cropCellHeightPx } from './figureCellFrame'

export const DEFAULT_EMPTY_ROW_HEIGHT = 24.8 // px — matches a 12pt cell's own natural height (12*1.4+8)

export interface FigureLayout {
  columnX: number[] // length columnCount + 1
  columnWidths: number[]
  columnSpacing: number
  // Spec Rev 338 FE-3 (Prompt 308): the gap AFTER each column (length columnCount); the last one is always columnSpacing (the trailing gap). Optional so
  // an older hand-built layout object still reads: absent = every gap is columnSpacing (columnGapAfter below).
  columnGaps?: number[]
  rowY: number[] // length rows.length + 1
  rowHeights: number[]
}

// A cell is excluded from layout/rendering iff it's a non-primary member of a merge — its
// column_span was left untouched at merge time (§10.3.1), so leaving it in would have it occupy
// its own stale column position, overlapping the primary cell's widened span.
export function isLayoutVisible(cell: FigureCellRow, groupsById: Map<string, CellGroupRow>): boolean {
  if (cell.cell_group_id === null) return true
  const group = groupsById.get(cell.cell_group_id)
  return group === undefined || cell.id === group.primary_cell_id
}

// §10.7.7 — the injectable measuring capability computeLayout needs for a rotated cell's widest
// line (it's a deliberately pure, context-free geometry function otherwise — see this file's own
// header comment). Same minimal-shape pattern figureCellStyle.ts's own MeasuresText interface
// already established for the identical problem (a pure module needing real glyph measurement
// without owning a canvas itself).
export interface LineWidthMeasurer {
  // `startOffset` = where `text` sits in the cell's whole text, so a measurer can honour per-character styleRanges (§10.7.11:
  // bold / italic change glyph widths). A measurer that ignores it measures at the whole-cell font, as before.
  measureLineWidth(text: string, style: CellStyle, startOffset?: number): number
}

// Defensive fallback for when no real measuring context is available (e.g. a future non-rendering
// caller) — a rough, character-count-based width estimate. Spec.md describes falling back to "the
// same rough estimate already used elsewhere in this function for text height," but no
// character-count-based WIDTH estimate actually exists anywhere in this file to reuse (only a
// line-count HEIGHT estimate, a different axis) — this is a new, analogously rough estimate for
// the same "slightly-off is fine, a hard failure isn't" reasoning; flagged as a judgment call.
function roughLineWidthEstimate(text: string, style: CellStyle): number {
  return text.length * style.fontSize * 0.6
}

// The widest of a (possibly multi-line) text block's own lines, at the cell's whole-cell font size — deliberately ignoring
// §10.7.3.1's per-character verticalScriptRanges, [design decision, spec.md] matching this function's own pre-existing
// non-run-aware height estimate. §10.7.11: bold / italic style runs ARE honoured (via the measurer's startOffset), since they
// change glyph widths and the same arithmetic decides where lines break.
function measureWidestLine(text: string, style: CellStyle, measurer: LineWidthMeasurer | undefined): number {
  let widest = 0
  let offset = 0
  for (const line of text.split('\n')) {
    widest = Math.max(widest, measurer ? measurer.measureLineWidth(line, style, offset) : roughLineWidthEstimate(line, style))
    offset += line.length + 1
  }
  return widest
}

// The row-height line counter. It is the SAME wrap algorithm layoutTextLines draws with (textWrap.ts's wrapByMeasure), fed the
// measurer's widths, so the lines a row is sized for can never differ from the lines drawn (scripts/verify-task80.ts and the
// Prompt 94 checks pin the two together).
function wrappedLineCount(text: string, style: CellStyle, availableWidth: number, measurer: LineWidthMeasurer | undefined): number {
  const lines = wrapByMeasure(text, style.wrap, availableWidth, (start, end) =>
    measurer ? measurer.measureLineWidth(text.slice(start, end), style, start) : roughLineWidthEstimate(text.slice(start, end), style)
  )
  return Math.max(1, lines.length)
}

// Per-cell content-height need — the same formula both computeLayout passes below use (pass 1 for
// a row's own non-spanning content, pass 2 for a row_span>1 primary's total needed height). Kept
// as one function so the two passes can never silently drift apart on what "needed height" means.
function neededContentHeight(cell: FigureCellRow, heightOverride: number | null, cellWidth: number, measurer?: LineWidthMeasurer): number {
  let h = 0
  if (cell.content_type === 'text' && cell.text_value !== null) {
    const style = parseCellStyle(cell.style_json)
    // P55: explicit Shift+Enter lines always count; soft lines count only when this cell's
    // persisted wrap flag is on. Thus an unwrapped long line cannot increase row height.
    // An auto-inserted label cell (a bound protein / MW cell) stores a JSON reference as its text_value, but DRAWS the resolved name on one line. Measuring
    // the JSON would wrap into several lines in a narrow column and inflate the row, leaving white bands above and below the crop beside it.
    const isBound = tryParseBoundAnnotationJson(cell.text_value) !== null
    const lineCount = isBound ? 1 : wrappedLineCount(cell.text_value, style, cellWidth, measurer)
    const lineHeight = style.fontSize * 1.4
    // A bound label is a single line that sits beside its crop, so it takes no extra +8 padding: with it, a thin crop (e.g. 18 px) beside a 12 pt label
    // (24.8 px) made the row taller than the crop and left white bands above and below it (seen in a real library).
    h = Math.max(h, lineCount * lineHeight + (isBound ? 0 : 8))
    // §10.7.7 — a rotated cell's axis-aligned bounding box can be taller than its own plain
    // (unrotated) height; folded into the SAME max() every other content-height contributor uses.
    // The standard WxH-rectangle-rotated-by-angleRad bounding-box formula — depends only on the
    // rectangle's own dimensions and the angle, not on WHERE its pivot is (translation doesn't
    // change a shape's own bounding-box size), so this is correct regardless of the
    // alignment-dependent rotation pivot chosen for actually drawing it.
    // 10.7.7.1: a word that may overlap its neighbours does not make its row grow (it spills instead).
    if (style.angle !== 0 && !isOverlapActive(style.angle, style.allowOverlap)) {
      const W = measureWidestLine(cell.text_value, style, measurer)
      const H = lineCount * lineHeight + 8 // §10.7.7 (corrected): same +8 padding as the plain-text height above
      const angleRad = (style.angle * Math.PI) / 180
      const rotatedHeight = W * Math.abs(Math.sin(angleRad)) + H * Math.abs(Math.cos(angleRad))
      h = Math.max(h, rotatedHeight)
    }
  }
  // Prompt 177 (CG-4): a crop's height follows its cell's width (the crop area stays; cropCellHeightPx). CG-4 decision: the row takes the tallest crop and a
  // shorter one sits by its cell's vertical alignment, never stretched (the drawing code already places it with verticalOffsetFor).
  const cropHeight = cell.content_type === 'crop' ? cropCellHeightPx(cell, cellWidth) : null
  if (cropHeight !== null) {
    h = Math.max(h, cropHeight)
  }
  return Math.max(h, heightOverride ?? 0)
}

// Spec Rev 338 FE-3 (Prompt 308): the per-gap column spacings of a figure. figure_panels.column_spacings_json is NULL (every gap uses column_spacing) or a JSON
// array of column_count - 1 entries, an entry null (or missing, or not a finite number >= 0) = that gap uses column_spacing. Returns the gap AFTER every column
// (length column_count); the trailing gap after the last column is always column_spacing, so a NULL figure gives exactly the old columnX.
export function columnGapsFor(panel: Pick<FigurePanelRow, 'column_count' | 'column_spacing' | 'column_spacings_json'>): number[] {
  let parsed: unknown = null
  if (typeof panel.column_spacings_json === 'string') {
    try {
      parsed = JSON.parse(panel.column_spacings_json)
    } catch {
      parsed = null
    }
  }
  const list = Array.isArray(parsed) ? parsed : []
  const gaps: number[] = []
  for (let i = 0; i < panel.column_count; i++) {
    const v = i < panel.column_count - 1 ? list[i] : null
    gaps.push(typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : panel.column_spacing)
  }
  return gaps
}

// The gap after column `column` (FE-3), falling back to the panel-wide spacing for a layout without per-gap values.
export function columnGapAfter(layout: Pick<FigureLayout, 'columnGaps' | 'columnSpacing'>, column: number): number {
  return layout.columnGaps?.[column] ?? layout.columnSpacing
}

// The gap after a figure row: its own spacing_override, else the panel's row_spacing (the old rule; FE-3's range spacing writes spacing_override).
export function rowGapFor(row: Pick<FigureRowRow, 'spacing_override'>, panel: Pick<FigurePanelRow, 'row_spacing'>): number {
  return row.spacing_override ?? panel.row_spacing
}

// Prompt 335 (FU-4): the free gap between the rows directly above and below a cell, which the unit of its size labels may use (nothing above the first row; the gap after the
// last row is part of the picture).
export function mwUnitRoom(cell: Pick<FigureCellRow, 'row_span'>, rowIndex: number, rows: readonly FigureRowRow[], panel: Pick<FigurePanelRow, 'row_spacing'>): { above: number; below: number } {
  const last = rows[Math.min(rowIndex + cell.row_span - 1, rows.length - 1)]
  return { above: rowIndex > 0 ? rowGapFor(rows[rowIndex - 1], panel) : 0, below: last ? rowGapFor(last, panel) : 0 }
}

// `columnSpacing` is either the panel-wide value (every inner gap the same, as before) or FE-3's per-gap list from columnGapsFor.
export function widthForCell(cell: Pick<FigureCellRow, 'column_start' | 'column_span'>, columnWidths: number[], columnSpacing: number | readonly number[]): number {
  let width = 0
  for (let i = cell.column_start; i < cell.column_start + cell.column_span; i++) width += columnWidths[i] ?? 0
  if (typeof columnSpacing === 'number') return width + Math.max(0, cell.column_span - 1) * columnSpacing
  for (let i = cell.column_start; i < cell.column_start + cell.column_span - 1; i++) width += columnSpacing[i] ?? 0
  return width
}

// §10.3.1 — two-pass computation. PASS 1 computes each row's own natural height exactly as
// before, from only its own non-spanning content — a row_span>1 PRIMARY cell contributes nothing
// here (it must not force its own starting row tall on its own, only the total span as a whole;
// handled entirely in pass 2). PASS 2 walks every row_span>1 layout-visible cell and, if the sum
// of its spanned rows' pass-1 heights (plus inter-row spacing) doesn't already cover what its own
// content needs, adds the shortfall to the LAST row in its span only. [design decision, spec.md]
// — bumping the LAST spanned row (not the first, not evenly distributed) mirrors the simplest,
// most common rowspan-height convention (the same one basic HTML table layout uses by default);
// splitting a shortfall evenly across several rows would ALSO change every other unmerged cell
// sharing those rows, more surprising than growing just the merge's own bottom boundary row.
export function computeLayout(
  panel: FigurePanelRow,
  rows: FigureRowRow[],
  cellsByRow: Map<string, FigureCellRow[]>,
  groupsById: Map<string, CellGroupRow>,
  measurer?: LineWidthMeasurer
): FigureLayout {
  const columnWidths: number[] = JSON.parse(panel.column_widths_json)
  const columnSpacing = panel.column_spacing
  const columnGaps = columnGapsFor(panel)
  const columnX: number[] = [0]
  for (let i = 1; i <= panel.column_count; i++) {
    columnX[i] = columnX[i - 1] + columnWidths[i - 1] + columnGaps[i - 1]
  }

  // PASS 1 — each row's own natural height, from only its own non-spanning content.
  const ownHeights: number[] = []
  rows.forEach((row, i) => {
    const cells = (cellsByRow.get(row.id) ?? []).filter((c) => isLayoutVisible(c, groupsById))
    let h = 0
    let hasContent = false
    for (const cell of cells) {
      if (cell.row_span > 1) continue // a vertical/rectangular merge's primary — handled in pass 2 only
      if (cell.content_type === 'text' && cell.text_value !== null) {
        h = Math.max(h, neededContentHeight(cell, null, widthForCell(cell, columnWidths, columnGaps), measurer))
        hasContent = true
      }
      if (cell.content_type === 'crop' && cell.frame_height_px !== null) {
        h = Math.max(h, neededContentHeight(cell, null, widthForCell(cell, columnWidths, columnGaps), measurer))
        hasContent = true
      }
    }
    // DEFAULT_EMPTY_ROW_HEIGHT is a floor for a row with NO real content — a placeholder height
    // so an empty row is still clickable. Once a row has actual content, the row's height comes
    // purely from that content's own required height (never padded up to the empty-row default),
    // so a crop shorter than the default (a wide-aspect-ratio crop, most commonly) doesn't get
    // vertically letterboxed inside an artificially tall row.
    if (!hasContent) h = DEFAULT_EMPTY_ROW_HEIGHT
    h = Math.max(h, row.height_override ?? 0)
    ownHeights[i] = h
  })

  const rowHeights = [...ownHeights] // pass 2 mutates this array in place

  // PASS 2 — for every layout-visible row_span>1 cell, grow its span's LAST row by whatever
  // shortfall (if any) remains after summing its own spanned rows' pass-1 heights.
  const rowIndexById = new Map(rows.map((r, i) => [r.id, i]))
  const allLayoutVisibleCells = rows.flatMap((row) => (cellsByRow.get(row.id) ?? []).filter((c) => isLayoutVisible(c, groupsById)))
  for (const cell of allLayoutVisibleCells) {
    if (cell.row_span <= 1) continue
    const r0 = rowIndexById.get(cell.row_id)
    if (r0 === undefined) continue
    const r1 = r0 + cell.row_span - 1
    if (r1 >= rows.length) continue // defensive — a span reaching past the actual row count shouldn't happen, but never index out of bounds
    // Spec Rev 338 FE-3 (Prompt 308): range spacing makes different gaps inside one vertical merge common, so the span sums its inner gaps (the gap after
    // each spanned row but the last). With equal gaps this is the old `spacing * (row_span - 1)` exactly.
    let naturalSpanHeight = 0
    for (let i = r0; i < r1; i++) naturalSpanHeight += rowGapFor(rows[i], panel)
    for (let i = r0; i <= r1; i++) naturalSpanHeight += ownHeights[i]
    const neededHeight = neededContentHeight(cell, null, widthForCell(cell, columnWidths, columnGaps), measurer)
    const shortfall = Math.max(0, neededHeight - naturalSpanHeight)
    if (shortfall > 0) rowHeights[r1] += shortfall
  }

  // rowY built from the FINAL rowHeights, exactly as before.
  const rowY: number[] = [0]
  rows.forEach((row, i) => {
    rowY[i + 1] = rowY[i] + rowHeights[i] + rowGapFor(row, panel)
  })

  return { columnX, columnWidths, columnSpacing, columnGaps, rowY, rowHeights }
}

export interface CellPixelRect {
  x: number
  y: number
  width: number
  height: number
}

// §10.3.1 — extended to take `rowIndex` and return the full rect (previously just {x, width};
// every caller separately looked up rowY[rowIndex]/rowHeights[rowIndex] alongside it). `height`
// sums every spanned row's height AND the inter-row spacing between them, straight from the
// already-computed rowY prefix array — no separate summation needed here.
export function cellPixelRect(cell: FigureCellRow, layout: FigureLayout, rowIndex: number): CellPixelRect {
  const x = layout.columnX[cell.column_start]
  // columnX includes one trailing panel-wide gap for every column, mirroring rowY's row spacing.
  // A cell owns only the gaps inside a merge, never the gap after its final column.
  const width = layout.columnX[cell.column_start + cell.column_span] - x - columnGapAfter(layout, cell.column_start + cell.column_span - 1)
  const y = layout.rowY[rowIndex]
  // Like the width above, a cell owns only the gaps INSIDE a merge, never the row spacing after its final row: its bottom is the last spanned row's own
  // bottom (rowY + rowHeights), not the next row's top. Otherwise borders and fills ran through the spacing and the rows still touched.
  const last = Math.min(rowIndex + cell.row_span - 1, layout.rowHeights.length - 1)
  const height = last >= rowIndex ? layout.rowY[last] + layout.rowHeights[last] - y : layout.rowY[rowIndex + cell.row_span] - y
  return { x, y, width, height }
}

const BOUNDARY_HIT_ZONE = 8 // px [design decision, §10.2] — half-width of the hover-sensitive zone centred on each boundary

// §10.2's exact boundary hit-test — boundaries sit at columnX[0]..columnX[column_count]/
// rowY[0]..rowY[rows.length], column_count+1 / rows.length+1 positions including both outer
// edges of the grid.
export function nearestColumnBoundary(mouseX: number, columnX: number[]): number | null {
  for (let i = 0; i < columnX.length; i++) {
    if (Math.abs(mouseX - columnX[i]) <= BOUNDARY_HIT_ZONE) return i
  }
  return null
}

export function nearestRowBoundary(mouseY: number, rowY: number[]): number | null {
  for (let i = 0; i < rowY.length; i++) {
    if (Math.abs(mouseY - rowY[i]) <= BOUNDARY_HIT_ZONE) return i
  }
  return null
}

// A (row, column) grid-slot key is selected if it falls anywhere within this cell's occupied
// span — lets a merged cell read as "selected" if any of its underlying slots was, for both the
// draw pass's highlight and (via cellsForSelection below) actions like Merge/Delete. §10.3.1 —
// extended to also range over row_span, mirroring the existing column loop exactly.
export function isCellSelected(cell: FigureCellRow, rowIndex: number, selectedCells: ReadonlySet<string>, cellKeyFn: (row: number, column: number) => string): boolean {
  for (let r = rowIndex; r < rowIndex + cell.row_span; r++) {
    for (let c = cell.column_start; c < cell.column_start + cell.column_span; c++) {
      if (selectedCells.has(cellKeyFn(r, c))) return true
    }
  }
  return false
}

// §10.3.1 — the shared point-in-rectangle lookup, replacing every per-row-bucketed lookup
// (cellsByRow.get(rows[rowIndex].id) then a column_start/column_span-only find) that broke
// silently the instant a vertical merge could exist: a non-primary member sitting rows below its
// primary has its OWN row_id (its own physical figure_rows row) — looking it up via
// cellsByRow.get(thatRow.id) finds only the (correctly hidden, isLayoutVisible) member itself,
// never the primary that actually owns that visual slot. `allLayoutVisibleCells` is every
// isLayoutVisible cell across the WHOLE panel (not one row) — a typical panel has at most a few
// hundred cells, so a linear scan per lookup is not a performance concern.
export function cellAt(
  rowIndex: number,
  colIndex: number,
  allLayoutVisibleCells: FigureCellRow[],
  rowIndexOfCell: (cell: FigureCellRow) => number
): FigureCellRow | null {
  for (const cell of allLayoutVisibleCells) {
    const r0 = rowIndexOfCell(cell)
    if (rowIndex >= r0 && rowIndex < r0 + cell.row_span && colIndex >= cell.column_start && colIndex < cell.column_start + cell.column_span) {
      return cell
    }
  }
  return null
}

// §4.2/§8.4.1 — finds the crop cell a bound-annotation 'right' (MW-label) cell's marks should be
// resolved against (see figurePanelRepository.ts's resolveBoundAnnotation `frameOverride` comment
// for why this matters): the adjacent cell in the SAME row, on whichever side `labelSide` says
// this label cell sits relative to its crop — mirrors insertCropIntoCell's/swapMwProteinSides's
// own adjacency convention exactly (figurePanelRepository.ts), just walked in the other direction
// (from the label cell TO its crop, not crop-to-neighbors). Must also actually be a crop cell
// referencing the SAME annotation this label is bound to, not just any neighbor — returns null
// otherwise (e.g. a manually-inserted "Insert MW-label" cell with no adjacent crop, §4.2), which
// callers treat as "fall back to the plain annotation-geometry resolution."
export function findGoverningCropCell(labelCell: FigureCellRow, cellsInRow: FigureCellRow[], annotationId: string, labelSide: 'left' | 'right'): FigureCellRow | null {
  const candidate =
    labelSide === 'left'
      ? cellsInRow.find((c) => c.column_start === labelCell.column_start + labelCell.column_span)
      : cellsInRow.find((c) => c.column_start + c.column_span === labelCell.column_start)
  if (!candidate || candidate.content_type !== 'crop' || candidate.crop_annotation_id !== annotationId) return null
  return candidate
}

// Prompt 342 (SU-1, SU-2): the size-label cells one `Size unit` choice covers. For a crop cell: the label cell on its left and the one on its right, whichever exist. For a label cell:
// those of the crop it belongs to, or only itself when no crop stands beside it. Anything else: none.
export function mwLabelCellsOf(cell: FigureCellRow, cellsInRow: FigureCellRow[]): FigureCellRow[] {
  const cropOf = (c: FigureCellRow): FigureCellRow | null | undefined => {
    const ref = c.content_type === 'text' ? tryParseBoundAnnotationJson(c.text_value) : null
    if (ref?.sideRelativeToImage !== 'right') return undefined // not a size label
    return findGoverningCropCell(c, cellsInRow, ref.annotationId, ref.labelSide ?? ref.markSide ?? 'right')
  }
  const crop = cell.content_type === 'crop' ? cell : cropOf(cell)
  if (crop === undefined) return []
  if (crop === null) return [cell]
  return cellsInRow.filter((c) => cropOf(c)?.id === crop.id)
}

// Translates the (row, column)-keyed selection (useCellSelection.ts) into actual figure_cells.id
// values, deduping — several selected slots within one merged cell's span all resolve to that
// one primary cell's id. `rows` must be the SAME array index-order computeLayout was called with
// (rowIndex is a plain array index into it, not a stored row_order). §10.3.1 — routed through the
// shared cellAt point-in-rectangle lookup instead of a per-row-bucketed lookup (the fix that makes
// selecting/acting on a vertical merge's second-or-later row actually work).
export function cellsForSelection(
  selectedCells: ReadonlySet<string>,
  rows: FigureRowRow[],
  cellsByRow: Map<string, FigureCellRow[]>,
  groupsById: Map<string, CellGroupRow>,
  parseCellKey: (key: string) => { row: number; column: number }
): FigureCellRow[] {
  const rowIndexById = new Map(rows.map((r, i) => [r.id, i]))
  const rowIndexOfCell = (cell: FigureCellRow): number => rowIndexById.get(cell.row_id) ?? -1
  const allLayoutVisibleCells = rows.flatMap((row) => (cellsByRow.get(row.id) ?? []).filter((c) => isLayoutVisible(c, groupsById)))
  const result = new Map<string, FigureCellRow>()
  for (const key of selectedCells) {
    const { row: rowIndex, column: colIndex } = parseCellKey(key)
    const cell = cellAt(rowIndex, colIndex, allLayoutVisibleCells, rowIndexOfCell)
    if (cell) result.set(cell.id, cell)
  }
  return [...result.values()]
}

// §10.3.1 — shared top-left-first ordering (rowIndex ascending, then column_start ascending
// within a row): sorted[0] is always the rectangle's top-left cell, the new primary. Shared
// between the renderer (nonPrimaryCellsWithContent below) and the backend's own mergeCells
// (figurePanelRepository.ts), so "which cell becomes primary" can never disagree between the
// live confirm-dialog preview and the actual write.
export function sortCellsTopLeft(cells: FigureCellRow[], rows: FigureRowRow[]): FigureCellRow[] {
  const rowIndexById = new Map(rows.map((r, i) => [r.id, i]))
  const rowIndexOf = (c: FigureCellRow): number => rowIndexById.get(c.row_id) ?? -1
  return [...cells].sort((a, b) => rowIndexOf(a) - rowIndexOf(b) || a.column_start - b.column_start)
}

// §10.3.1's exact merge validation, shared between the renderer (toolbar/menu live enablement,
// computed from the current selection) and the backend (defensive re-validation inside
// mergeCells() — never trust the client alone). Order matters: first failure wins. Superseded
// 2026-08-25 — now validates a full 2D rectangle (vertically neighbouring cells, NxM blocks), not
// just a same-row contiguous run: unlike the old same-row check (verifying contiguity via a
// sorted-adjacency walk along one axis), a full rectangle's "no gaps" property is most simply
// verified by exact COUNT against the bounding box's own area — any missing cell inside
// [r0..r1]x[c0..c1] makes cells.length come up short, and cells.length can never EXCEED
// expectedCount (every selected cell's own coordinates are, by construction, within the bounding
// box derived FROM those same cells).
export function mergeHardValidationError(cells: FigureCellRow[], rows: FigureRowRow[]): string | null {
  if (cells.length < 2) return 'Select at least two cells to merge.'
  if (cells.some((c) => c.cell_group_id !== null)) return 'One or more selected cells are already merged. Split first.'
  const rowIndexById = new Map(rows.map((r, i) => [r.id, i]))
  const rowIndices = cells.map((c) => rowIndexById.get(c.row_id) ?? -1)
  const colStarts = cells.map((c) => c.column_start)
  const r0 = Math.min(...rowIndices)
  const r1 = Math.max(...rowIndices)
  const c0 = Math.min(...colStarts)
  const c1 = Math.max(...colStarts)
  const expectedCount = (r1 - r0 + 1) * (c1 - c0 + 1)
  if (cells.length !== expectedCount) return 'Selected cells must form a solid rectangle, with no gaps.'
  return null
}

// Non-primary (all but the top-left) cells that have real content — triggers §10.3.1's
// "N cell(s)... will be cleared" confirm step, which is NOT a blocking validation (the user can
// proceed anyway), so it's deliberately separate from mergeHardValidationError above.
export function nonPrimaryCellsWithContent(cells: FigureCellRow[], rows: FigureRowRow[]): FigureCellRow[] {
  const sorted = sortCellsTopLeft(cells, rows)
  return sorted.slice(1).filter((c) => c.content_type !== 'empty')
}

// §10.3.1's Split enablement: exactly one cell selected, and it's a merge's primary (the only way
// cell_group_id can be set on a cell that's still visible/selectable at all, since non-primary
// members are excluded from layout — §10.1's isLayoutVisible).
export function canSplit(cells: FigureCellRow[]): boolean {
  return cells.length === 1 && cells[0].cell_group_id !== null
}

export interface SelectionBoundingBox {
  r0: number
  r1: number
  c0: number
  c1: number
}

// §10.7.4's Copy — "requires the current selection to be a single contiguous rectangle." Works on
// the RAW (row, column) selection keys, not the deduped/merge-aware cell list — a genuine
// rectangle's cell-coordinate COUNT always exactly equals the full grid its own bounding box would
// contain; a Ctrl/Cmd-built additive multi-region selection (or anything with a gap) fails that
// check. Same "does the count match the full bounding-box grid" style already used for
// `isGenuineColumnSelection` in FigureGridCanvas.tsx's `columnDragRangeAt`.
export function contiguousRectangleOf(
  selectedCells: ReadonlySet<string>,
  parseCellKey: (key: string) => { row: number; column: number }
): SelectionBoundingBox | null {
  if (selectedCells.size === 0) return null
  let r0 = Infinity
  let r1 = -Infinity
  let c0 = Infinity
  let c1 = -Infinity
  for (const key of selectedCells) {
    const { row, column } = parseCellKey(key)
    if (row < r0) r0 = row
    if (row > r1) r1 = row
    if (column < c0) c0 = column
    if (column > c1) c1 = column
  }
  const expectedSize = (r1 - r0 + 1) * (c1 - c0 + 1)
  if (selectedCells.size !== expectedSize) return null
  return { r0, r1, c0, c1 }
}

// §10.7.4 — a copied range must consist of WHOLE cells. When its edge cuts through a merged cell
// (the user dragged from the middle of a merge, or stopped inside one) the rectangle grows until
// every layout-visible cell it touches lies completely inside it — the same way a spreadsheet
// expands a selection over merged cells. Without this the merged cell's top-left lands outside the
// rectangle: its relative position goes negative / the width is short, and every pasted cell is
// shifted by the missing columns (the "one cell indent"). Repeats until stable, since growing over
// one merge can reach another.
export function expandRectangleToWholeCells(
  rect: SelectionBoundingBox,
  visibleCells: readonly FigureCellRow[],
  rowIndexOfCell: (cell: FigureCellRow) => number
): SelectionBoundingBox {
  let { r0, r1, c0, c1 } = rect
  let changed = true
  while (changed) {
    changed = false
    for (const cell of visibleCells) {
      const cellR0 = rowIndexOfCell(cell)
      const cellR1 = cellR0 + cell.row_span - 1
      const cellC0 = cell.column_start
      const cellC1 = cellC0 + cell.column_span - 1
      const touches = cellR0 <= r1 && cellR1 >= r0 && cellC0 <= c1 && cellC1 >= c0
      if (!touches) continue
      if (cellR0 < r0) { r0 = cellR0; changed = true }
      if (cellR1 > r1) { r1 = cellR1; changed = true }
      if (cellC0 < c0) { c0 = cellC0; changed = true }
      if (cellC1 > c1) { c1 = cellC1; changed = true }
    }
  }
  return { r0, r1, c0, c1 }
}

// §10.7.4 — the exact set of cells Copy captures for a contiguous raw selection rectangle: the rectangle
// grown to whole merges, then every layout-visible cell lying completely inside it. Cut clears THIS set
// (not only the cells the raw selection touched), so what is cut is exactly what was copied.
export function cellsCapturedByCopy(
  rect: SelectionBoundingBox,
  visibleCells: readonly FigureCellRow[],
  rowIndexOfCell: (cell: FigureCellRow) => number
): { box: SelectionBoundingBox; cells: FigureCellRow[] } {
  const box = expandRectangleToWholeCells(rect, visibleCells, rowIndexOfCell)
  const cells = visibleCells.filter((cell) => {
    const cellRow = rowIndexOfCell(cell)
    return cellRow >= box.r0 && cellRow + cell.row_span - 1 <= box.r1 && cell.column_start >= box.c0 && cell.column_start + cell.column_span - 1 <= box.c1
  })
  return { box, cells }
}

// §10.7.4 / Prompt 222 (MG-3) - the clipboard Copy builds for a contiguous raw selection rectangle: the rectangle grown to whole merges, every
// drawn cell inside it (a merge travels as its main cell with its spans; covered cells are never captured), plus the copied rows' manual heights.
// Shared by FigureGridCanvas's Copy and the repository tests, so the tests copy exactly what the app copies.
export function buildCellClipboard(
  rect: SelectionBoundingBox,
  rows: readonly FigureRowRow[],
  cells: readonly FigureCellRow[],
  groupsById: Map<string, CellGroupRow>
): CellClipboard & { box: SelectionBoundingBox; sourceCells: FigureCellRow[] } {
  const rowIndexById = new Map(rows.map((r, i) => [r.id, i]))
  const rowIndexOf = (cell: FigureCellRow): number => rowIndexById.get(cell.row_id) ?? -1
  const visible = cells.filter((cell) => rowIndexById.has(cell.row_id) && isLayoutVisible(cell, groupsById))
  const { box, cells: copied } = cellsCapturedByCopy(rect, visible, rowIndexOf)
  return {
    box,
    sourceCells: copied,
    width: box.c1 - box.c0 + 1,
    height: box.r1 - box.r0 + 1,
    cells: copied.map((cell) => ({
      relativeRow: rowIndexOf(cell) - box.r0,
      relativeColumn: cell.column_start - box.c0,
      columnSpan: cell.column_span,
      rowSpan: cell.row_span,
      contentType: cell.content_type,
      textValue: cell.text_value,
      cropAnnotationId: cell.crop_annotation_id,
      cropFrameJson: cell.crop_frame_json,
      frameHeightPx: cell.frame_height_px,
      styleJson: cell.style_json,
      bracketValue: cell.bracket_value,
      cellShapeType: cell.cell_shape_type,
      cellShapeColor: cell.cell_shape_color
    })),
    rowHeightOverrides: rows.slice(box.r0, box.r1 + 1).map((row) => row.height_override)
  }
}

export type VerticalAlign = 'top' | 'middle' | 'bottom'

export function verticalOffsetFor(verticalAlign: VerticalAlign, rowHeight: number, contentHeight: number): number {
  switch (verticalAlign) {
    case 'top':
      return 0
    case 'bottom':
      return rowHeight - contentHeight
    case 'middle':
    default:
      return (rowHeight - contentHeight) / 2
  }
}

// The rotation of a word: the point of the word (x, y) that stays fixed, the point it is placed ON (targetX, targetY), and the angle is
// applied about it. Without an Angle-menu anchor the two are the same point (today's alignment-driven pivot, 10.7.7) and a renderer's
// `translate(target) rotate translate(-pivot)` is exactly the old `translate(pivot) rotate translate(-pivot)`.
export interface RotationPivot {
  x: number
  y: number
  targetX: number
  targetY: number
}

// Where the pinned point of a word is, in the word's own (unrotated) layout - for ANY number of lines. A block of lines has two dimensions,
// so the point is found in two steps:
//   ALONG the lines (start / middle / end): the edges of the WHOLE block, not of one line - START is the left edge of the block (where its
//     widest line begins), END its right edge, MIDDLE its centre - measured over the lines that have text. So when the first and last lines
//     differ in length, the pin still sits on the block's own start / end edge, beside the shorter line, and the ragged edge hangs off it.
//   ACROSS the lines (which line the pin sits at): the line nearest the border the word is pinned to, so the word hangs OFF the border instead
//     of straddling it. "Nearest" depends on the rotation: after rotating by the angle, the lines stack along (-sin, cos); the border the pin
//     is on lies in direction b = (-1 | 0 | +1, -1 | 0 | +1) (left/right, top/bottom). The pin is at the line centre of the FIRST line when that
//     stacking points away from b (dot < 0), of the LAST line when it points towards b (dot > 0), and at the block's middle when the border does
//     not prefer a line (a centre pin, or the lines run parallel to the border). It blends smoothly: fully on the extreme line from 45 degrees
//     off the border normal, so the pin never jumps as the angle changes.
// LEFT / RIGHT aligned lines (any number of lines, three or more included): the flush side is exact - every line starts at the same x when
// left-aligned (so START is each line's own start), every line ends at the same x when right-aligned (so END is each line's own end) - and the
// ragged side is the block's OUTERMOST line end / start (the widest line). That keeps one property for every alignment: no line of the word
// ever sticks out past the pin along the reading direction, and the pin does not move when a middle line is edited, only the extreme ones. The
// across-position uses the first / last line, never a middle one, so a three-line label hangs from the border by its outer line.
// With ONE line the first and last line are the same, so all three points are its start, middle and end at its vertical middle - exactly as before.
function anchoredTextPoint(
  rect: CellPixelRect,
  style: CellStyle,
  layout: RotationLines,
  anchor: { text: 'start' | 'middle' | 'end'; x: number; y: number }
): { x: number; y: number } {
  const lines = layout.lines
  const lineHeight = style.fontSize * 1.4
  const blockHeight = lines.length * lineHeight
  const top = rect.y + verticalOffsetFor(style.verticalAlign, rect.height, blockHeight)
  const firstCentre = top + lineHeight / 2
  const lastCentre = top + (lines.length - 1) * lineHeight + lineHeight / 2
  // Along: the block's edges over the lines that have text (a blank line has no extent of its own).
  const reading = lines.filter((line) => line.totalWidth > 0)
  const measured = reading.length > 0 ? reading : lines
  const left = Math.min(...measured.map((line) => line.lineStartX))
  const right = Math.max(...measured.map((line) => line.lineStartX + line.totalWidth))
  const x = anchor.text === 'start' ? left : anchor.text === 'end' ? right : (left + right) / 2
  // Across: toward the border the pin sits on.
  const rad = (style.angle * Math.PI) / 180
  const bx = anchor.x === 0 ? -1 : anchor.x === 1 ? 1 : 0
  const by = anchor.y === 0 ? -1 : anchor.y === 1 ? 1 : 0
  const towardBorder = -bx * Math.sin(rad) + by * Math.cos(rad)
  const t = Math.max(-1, Math.min(1, towardBorder / Math.SQRT1_2))
  const y = (firstCentre + lastCentre) / 2 + (t * (lastCentre - firstCentre)) / 2
  return { x, y }
}

// The lines a renderer has already laid out (layoutTextLines); the anchored pivot is derived from them so it can never disagree with
// what is drawn.
export interface RotationLines {
  // inkTop / inkBottom: the line's measured glyph ink (layoutTextLines gives them); absent or NaN = the ink is estimated from the font size.
  lines: ReadonlyArray<{ lineStartX: number; totalWidth: number; inkTop?: number; inkBottom?: number }>
}

// Prompt 289 (R-2, amends 10.7.7.1 as built rev 223, "the pin sits one font size inside any border"): an anchored rotated word keeps a small fixed GAP
// between its nearest ink and the border it is pinned to, measured from the inner end of that border's tick mark when the tick points INTO the cell
// (tick length + gap). An outward tick changes nothing. Figure units are 96 per inch, so 2 pt = 2 x 96 / 72.
export const ANCHOR_GAP_PT = 2
export const ANCHOR_GAP_UNITS = (ANCHOR_GAP_PT * 96) / 72
// Without measured ink, how far the glyphs reach above / below a line's centre (the cap height is centred on it): a little over Arial's ascender
// above, the cap half plus a descender below.
const INK_ABOVE_CENTRE = 0.4
const INK_BELOW_CENTRE = 0.6

// How far (figure units) the pin sits inside the border on one axis. `side` is -1 for the left / top border, +1 for the right / bottom one, 0 for the
// middle (no border: no inset). The word is pinned at a point on its block's centre line; across the lines the ink reaches `up` above that point
// and `down` below it (in the word's own unrotated frame). After rotating by the angle, the part of that cross-section that points toward the border
// is `reach`; the pin goes `reach + gap (+ inward tick)` inside the border, so the nearest ink is exactly `gap` from the border (or the tick's end).
// The word's own length runs away from the border for the default text points (10.7.7.1), so only the cross-section counts.
function anchorInset(side: -1 | 0 | 1, axis: 'x' | 'y', angleDeg: number, up: number, down: number, inwardTickPx: number): number {
  if (side === 0) return 0
  const rad = (angleDeg * Math.PI) / 180
  // the rotated offset of the points (0, -up) and (0, down) along the axis: x' = -dy sin, y' = dy cos
  const along = (dy: number): number => (axis === 'x' ? -dy * Math.sin(rad) : dy * Math.cos(rad))
  const reach = Math.max(0, side * along(-up), side * along(down))
  return reach + ANCHOR_GAP_UNITS + Math.max(0, inwardTickPx)
}

function inwardTickOf(style: CellStyle, edge: 'top' | 'left' | 'bottom' | 'right'): number {
  return normalizeBorderTick(style.borders[edge].tick)?.lengthPx ?? 0
}

// 10.7.7 - the rotation anchor point, shared by all three renderers (on-screen draw pass,
// SVG export, PNG export) so none of them can ever disagree - one function, three call sites,
// matching this codebase's established borderLineFor/splitLineIntoScriptRuns-style convention of
// shared geometry rather than three parallel implementations. Corrected from the two export
// paths' own prior (dormant - never actually exercised, since no UI ever set a non-zero angle)
// cell-center pivot: anchors instead to the TEXT's own alignment-dependent edge, so rotation stays
// visually anchored to where the text already sits rather than swinging toward the cell's own
// center whenever verticalAlign is 'top'/'bottom' in a row taller than the text itself.
//
// 10.7.7.1 (rev 222) - with an `angleAnchor` AND an angle != 0 (and the renderer's laid-out `layout`) the word is pinned instead: its
// start / middle / end (anchoredTextPoint above: the block's own start / end / centre edge, at the line nearest the border) sits on the chosen corner / edge midpoint / centre
// of the cell (or merged block) rect - a small fixed gap (ANCHOR_GAP_PT, Prompt 289) INSIDE a border it sits on - and the word rotates about that point. Without them, exactly the legacy result.
export function rotationPivot(rect: CellPixelRect, rowTop: number, rowHeight: number, displayText: string, style: CellStyle, layout?: RotationLines): RotationPivot {
  const anchor = style.angleAnchor
  if (layout && layout.lines.length > 0 && isAnchorActive(style.angle, anchor) && anchor) {
    const point = anchoredTextPoint(rect, style, layout, anchor)
    // The block's ink across its lines, relative to the pinned point: measured when the renderer gave it, else estimated from the font size.
    const lineHeight = style.fontSize * 1.4
    const blockTop = rect.y + verticalOffsetFor(style.verticalAlign, rect.height, layout.lines.length * lineHeight)
    const tops = layout.lines.map((line, i) => (Number.isFinite(line.inkTop) ? (line.inkTop as number) : blockTop + i * lineHeight + lineHeight / 2 - INK_ABOVE_CENTRE * style.fontSize))
    const bottoms = layout.lines.map((line, i) => (Number.isFinite(line.inkBottom) ? (line.inkBottom as number) : blockTop + i * lineHeight + lineHeight / 2 + INK_BELOW_CENTRE * style.fontSize))
    const up = Math.max(0, point.y - Math.min(...tops))
    const down = Math.max(0, Math.max(...bottoms) - point.y)
    const sideX = -anchorInsetSign(anchor.x) as -1 | 0 | 1
    const sideY = -anchorInsetSign(anchor.y) as -1 | 0 | 1
    const insetX = anchorInset(sideX, 'x', style.angle, up, down, anchor.x === 0 ? inwardTickOf(style, 'left') : anchor.x === 1 ? inwardTickOf(style, 'right') : 0)
    const insetY = anchorInset(sideY, 'y', style.angle, up, down, anchor.y === 0 ? inwardTickOf(style, 'top') : anchor.y === 1 ? inwardTickOf(style, 'bottom') : 0)
    return {
      x: point.x,
      y: point.y,
      // A small fixed gap (ANCHOR_GAP_PT) between the nearest ink and the border, or an inward tick's end (see anchorInset).
      targetX: rect.x + anchor.x * rect.width + anchorInsetSign(anchor.x) * insetX,
      targetY: rect.y + anchor.y * rect.height + anchorInsetSign(anchor.y) * insetY
    }
  }
  // HORIZONTAL pivot - reuses alignX() directly: for 'left' alignment every line's own lineStartX
  // is already the same constant rect.x regardless of individual line width (10.7.3.1's Pass 1);
  // for 'right', every line's own RIGHT edge is always the constant rect.x+rect.width; for
  // 'center', every line's own CENTER is always rect.x+rect.width/2 - i.e. alignX's three existing
  // anchor points ARE exactly "the left end / right end / middle of the text" already, for any
  // number of lines, with no new per-line-width bookkeeping required.
  const x = alignX(rect, style.textAlign)
  // VERTICAL pivot - [design decision, not specified by the original request] the text BLOCK's
  // own vertical center (not the cell's).
  const lineHeight = style.fontSize * 1.4
  const textBlockHeight = displayText.split('\n').length * lineHeight
  const startY = rowTop + verticalOffsetFor(style.verticalAlign, rowHeight, textBlockHeight)
  const y = startY + textBlockHeight / 2
  return { x, y, targetX: x, targetY: y }
}

// The SVG `transform` for a rotated word. Without an anchor it is byte-for-byte the old `rotate(angle x y)`.
export function rotationTransformSvg(angle: number, pivot: RotationPivot): string {
  if (pivot.targetX === pivot.x && pivot.targetY === pivot.y) return `rotate(${angle} ${pivot.x} ${pivot.y})`
  return `translate(${pivot.targetX} ${pivot.targetY}) rotate(${angle}) translate(${-pivot.x} ${-pivot.y})`
}

// Canvas 2D equivalent (screen and PNG): apply to a context before drawing the rotated word.
export function applyRotationToContext(
  ctx: { translate(x: number, y: number): void; rotate(radians: number): void },
  angle: number,
  pivot: RotationPivot
): void {
  ctx.translate(pivot.targetX, pivot.targetY)
  ctx.rotate((angle * Math.PI) / 180)
  ctx.translate(-pivot.x, -pivot.y)
}

// The axis-aligned box the rotated word's block covers once drawn (for the export / canvas bounds of a word that is allowed to
// overlap). `lines` is the laid-out block; the block is lines.length lines tall and as wide as its widest line.
export function rotatedTextBounds(
  rect: CellPixelRect,
  displayText: string,
  style: CellStyle,
  layout: RotationLines
): { minX: number; minY: number; maxX: number; maxY: number } | null {
  if (layout.lines.length === 0) return null
  const lineHeight = style.fontSize * 1.4
  const blockHeight = layout.lines.length * lineHeight
  const top = rect.y + verticalOffsetFor(style.verticalAlign, rect.height, blockHeight)
  const left = Math.min(...layout.lines.map((line) => line.lineStartX))
  const right = Math.max(...layout.lines.map((line) => line.lineStartX + line.totalWidth))
  const pivot = rotationPivot(rect, rect.y, rect.height, displayText, style, layout)
  const rad = (style.angle * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  const xs: number[] = []
  const ys: number[] = []
  for (const [cx, cy] of [[left, top], [right, top], [left, top + blockHeight], [right, top + blockHeight]] as const) {
    const dx = cx - pivot.x
    const dy = cy - pivot.y
    xs.push(pivot.targetX + dx * cos - dy * sin)
    ys.push(pivot.targetY + dx * sin + dy * cos)
  }
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) }
}

export interface LineCoords {
  x1: number
  y1: number
  x2: number
  y2: number
}

// §10.9 — shared by both exporters (and reusable by a future on-screen border-preview, though
// nothing draws borders on-screen yet). `rect` is the cell's {x, width} from cellPixelRect;
// rowTop/rowHeight are passed separately since a border always spans the cell's FULL row height,
// not just whatever a crop's own frame_height_px occupies within it (§10.9's own note).
export function borderLineFor(edge: 'top' | 'left' | 'bottom' | 'right', rect: CellPixelRect, rowTop: number, rowHeight: number, borders: CellBorders): LineCoords {
  const inset = (100 - borders[edge].lengthPct) / 200 // fraction trimmed from EACH end, centred
  switch (edge) {
    case 'top':
      return { x1: rect.x + rect.width * inset, y1: rowTop, x2: rect.x + rect.width * (1 - inset), y2: rowTop }
    case 'bottom':
      return { x1: rect.x + rect.width * inset, y1: rowTop + rowHeight, x2: rect.x + rect.width * (1 - inset), y2: rowTop + rowHeight }
    case 'left':
      return { x1: rect.x, y1: rowTop + rowHeight * inset, x2: rect.x, y2: rowTop + rowHeight * (1 - inset) }
    case 'right':
      return { x1: rect.x + rect.width, y1: rowTop + rowHeight * inset, x2: rect.x + rect.width, y2: rowTop + rowHeight * (1 - inset) }
  }
}

// The tick mark of one edge, or null when it has none (or an invalid one). Independent of whether the edge has a line. Same arguments
// as borderLineFor: for a merged range pass the merged block's rect / rowTop / rowHeight, so the tick sits on the block's OUTER edge.
// It starts at the edge's midpoint and runs perpendicular to the edge, `lengthPx` pixels: INTO the cell when positive, away from
// it when negative. The caller strokes it with the edge's own colour, thickness and dash.
export function borderTickFor(edge: 'top' | 'left' | 'bottom' | 'right', rect: CellPixelRect, rowTop: number, rowHeight: number, borders: CellBorders): LineCoords | null {
  const tick = normalizeBorderTick(borders[edge].tick)
  if (!tick) return null
  const len = tick.lengthPx
  switch (edge) {
    case 'top': {
      const x = rect.x + rect.width / 2
      return { x1: x, y1: rowTop, x2: x, y2: rowTop + len }
    }
    case 'bottom': {
      const x = rect.x + rect.width / 2
      const y = rowTop + rowHeight
      return { x1: x, y1: y, x2: x, y2: y - len }
    }
    case 'left': {
      const y = rowTop + rowHeight / 2
      return { x1: rect.x, y1: y, x2: rect.x + len, y2: y }
    }
    case 'right': {
      const y = rowTop + rowHeight / 2
      const x = rect.x + rect.width
      return { x1: x, y1: y, x2: x - len, y2: y }
    }
  }
}

// Bracket sign rule (Prompt 295, B-1 / B-2; spec Rev 335): a bracket is a tick at each end of a painted border line, perpendicular to
// that line, |bracket_value| px long. Positive = INTO the cell, negative = OUT of it, on every edge: top + points down, bottom + up,
// left + right (`[`), right + left (`]`). Before 0.3.7 every tick was vertical with positive up the screen (so a positive bracket on a
// top border pointed out of the cell, and the ticks of a left / right border lay along the line); stored values are not rewritten.
export function bracketTicksFor(edge: 'top' | 'left' | 'bottom' | 'right', line: LineCoords, bracketValue: number): [LineCoords, LineCoords] {
  const len = Math.abs(bracketValue)
  const sign = bracketValue > 0 ? 1 : -1
  let dx = 0
  let dy = 0
  if (edge === 'top') dy = sign * len
  else if (edge === 'bottom') dy = -sign * len
  else if (edge === 'left') dx = sign * len
  else dx = -sign * len
  const tick1: LineCoords = { x1: line.x1, y1: line.y1, x2: line.x1 + dx, y2: line.y1 + dy }
  const tick2: LineCoords = { x1: line.x2, y1: line.y2, x2: line.x2 + dx, y2: line.y2 + dy }
  return [tick1, tick2]
}

// §10.7.9 (row 48) — the full Shapes ▾ palette enum, replacing the old two-value
// CornerTriangleDirection (§10.7.8). Includes all 10 values now (row 48 only BUILDS the first
// four triangle variants; the other six — arrows, gradient lines — are row 49's own follow-up)
// per explicit instruction, so the schema/type only needs widening once.
export type CellShapeType =
  | 'triangleAscending'
  | 'triangleDescending'
  | 'triangleAscendingGradient'
  | 'triangleDescendingGradient'
  | 'arrowLeft'
  | 'arrowRight'
  | 'arrowLeftGradient'
  | 'arrowRightGradient'
  | 'lineGradientLeftSolid'
  | 'lineGradientRightSolid'
  | LineCellShapeType // Prompt 180 (SH-1, SH-2): the stroked brace / bracket / tick bracket, four openings each (cellLineShapes.ts)

// Prompt 180: exported so the schema drift test can compare it with figure_cells' CHECK list.
export const CELL_SHAPE_TYPES: readonly CellShapeType[] = [
  'triangleAscending',
  'triangleDescending',
  'triangleAscendingGradient',
  'triangleDescendingGradient',
  'arrowLeft',
  'arrowRight',
  'arrowLeftGradient',
  'arrowRightGradient',
  'lineGradientLeftSolid',
  'lineGradientRightSolid',
  ...LINE_CELL_SHAPE_TYPES
]

// A drag payload's dataTransfer value crosses a real string boundary (application/x-blotstudio-
// cell-shape) with no compile-time guarantee it's actually one of the 10 valid values — this is
// the one place that boundary gets checked, rather than trusting it at every onDrop call site.
export function isCellShapeType(value: string): value is CellShapeType {
  return (CELL_SHAPE_TYPES as readonly string[]).includes(value)
}

// Just the two triangle-shaped variants cornerTriangleVertices' own geometry actually describes —
// solid and gradient triangles share IDENTICAL vertices (§10.7.9's own explicit requirement),
// differing only in fill — so this stays a narrow type, not the full CellShapeType above, which
// can't be passed here by mistake.
export type TriangleDirection = 'ascending' | 'descending'

export interface Point2D {
  x: number
  y: number
}

// §10.7.8 — the corner-triangle marker's own geometry, inscribed in the cell's own cellPixelRect
// (`rect` — the SAME rect borderLineFor above already takes, x/y/width/height, NOT rowTop/
// rowHeight, since unlike a border a corner triangle is never row-span-aware — it always sits
// within this one cell's own rect exactly as computed), inset on all four sides. Shared by every
// renderer (on-screen draw pass, SVG export, PNG export — same "one function, three renderers"
// convention borderLineFor/bracketTicksFor themselves already established) so none of them can
// ever visually disagree about where the triangle's own vertices land. §10.7.9 — reused COMPLETELY
// UNCHANGED for the two new gradient triangle variants (triangleAscendingGradient/
// triangleDescendingGradient), which differ from their solid siblings only in fill, never geometry.
const CORNER_TRIANGLE_PADDING_PCT = 0.1
const CORNER_TRIANGLE_INSET_MIN = 2
const CORNER_TRIANGLE_INSET_MAX = 16

export function cornerTriangleVertices(rect: CellPixelRect, direction: TriangleDirection): [Point2D, Point2D, Point2D] {
  const inset = Math.max(CORNER_TRIANGLE_INSET_MIN, Math.min(CORNER_TRIANGLE_INSET_MAX, Math.min(rect.width, rect.height) * CORNER_TRIANGLE_PADDING_PCT))
  const left = rect.x + inset
  const right = rect.x + rect.width - inset
  const top = rect.y + inset
  const bottom = rect.y + rect.height - inset
  // 'ascending' — right angle at BOTTOM-RIGHT: thin/pointed at the cell's own left edge, full
  // height at its right edge (reads as "rising" left-to-right, the standard wedge convention).
  // 'descending' — right angle at BOTTOM-LEFT: thin at the right edge, full height at the left
  // (reads as "falling" left-to-right) — the mirror image, sharing the same bottom-left/bottom-
  // right vertices, differing only in which top corner the third vertex uses.
  if (direction === 'ascending') {
    return [
      { x: left, y: bottom },
      { x: right, y: bottom },
      { x: right, y: top }
    ]
  }
  return [
    { x: left, y: bottom },
    { x: right, y: bottom },
    { x: left, y: top }
  ]
}

export type ArrowDirection = 'left' | 'right'

// §10.7.9 (row 49) — fixed absolute size, deliberately independent of cell size, per explicit
// user request ("arrowhead size fixed, only vary the stalk length"). Not exported — only
// arrowVertices below reads it; ARROWHEAD_WIDTH_PX from spec.md's own pseudocode is deliberately
// NOT declared here at all — flagged in the report as a real spec inconsistency: spec.md's own
// arrowVertices formula never actually uses a fixed width anywhere; the arrowhead's base spans the
// FULL padded inner-rect height (== stalkHeight), the same value the stalk's own height already
// is, not a separate fixed 12px figure. Implemented exactly what the formula itself computes,
// not the unused constant's own stated intent.
const ARROWHEAD_LENGTH_PX = 14

export interface ArrowGeometry {
  // The stalk (rectangle) and arrowhead (triangle) combined into ONE ordered, single-subpath
  // outline (5 points) — per explicit requirement ("draw as ONE combined filled path... not two
  // separate fill calls"), rather than spec.md's own literal {stalkRect, head} return shape (a
  // rect + a separate 3-point triangle) — restructured so "one seamless path, no visible join" is
  // automatic/foolproof at every one of the three render call sites, not something each has to
  // reassemble correctly by hand from two separate pieces.
  points: [Point2D, Point2D, Point2D, Point2D, Point2D]
  // The arrowhead's own tip x-coordinate — the fully OPAQUE end for a gradient arrow variant
  // ("arrow head side 100% solid colour").
  headX: number
  // The stalk's own FAR end (opposite the head) x-coordinate — the fully TRANSPARENT end for a
  // gradient arrow variant. Named explicitly (not read positionally off `points`) since which
  // point index holds the tail differs by direction — 'right' puts it first, 'left' puts it last.
  tailX: number
}

// §10.7.9 (row 49) — the arrow shapes' own geometry, same shared padding/inset convention the
// triangles already use (arrows are inset within the cell, NOT edge-to-edge like the gradient
// line below) — reuses the EXACT same clamp(min(width,height)*10%, 2, 16) formula
// cornerTriangleVertices already established, just computed inline here rather than factored into
// a still-more-shared helper (this function's own only caller, drawCellShape's dispatch, is the
// only place that needs it beyond cornerTriangleVertices itself). Only the stalk's own length
// scales with the cell's available width, per explicit request — the arrowhead's own length is
// clamped to the inner rect's own width so a cell narrower than the fixed head length degrades
// gracefully (a visibly all-arrowhead, no-stalk shape) rather than overflowing the cell.
export function arrowVertices(rect: CellPixelRect, direction: ArrowDirection): ArrowGeometry {
  const inset = Math.max(CORNER_TRIANGLE_INSET_MIN, Math.min(CORNER_TRIANGLE_INSET_MAX, Math.min(rect.width, rect.height) * CORNER_TRIANGLE_PADDING_PCT))
  const innerX = rect.x + inset
  const innerY = rect.y + inset
  const innerWidth = rect.width - inset * 2
  const innerHeight = rect.height - inset * 2
  const stalkHeight = innerHeight
  const headLen = Math.min(ARROWHEAD_LENGTH_PX, innerWidth)
  const stalkLen = innerWidth - headLen
  const midY = innerY + stalkHeight / 2

  if (direction === 'right') {
    const headBaseX = innerX + stalkLen
    const tipX = innerX + innerWidth
    return {
      points: [
        { x: innerX, y: innerY }, // stalk top-left (tail side)
        { x: headBaseX, y: innerY }, // stalk top-right / head base
        { x: tipX, y: midY }, // arrowhead tip
        { x: headBaseX, y: innerY + stalkHeight }, // head base / stalk bottom-right
        { x: innerX, y: innerY + stalkHeight } // stalk bottom-left (tail side)
      ],
      headX: tipX,
      tailX: innerX
    }
  }
  // 'left' — exact mirror image.
  const headBaseX = innerX + headLen
  const stalkFarX = innerX + innerWidth
  const tipX = innerX
  return {
    points: [
      { x: tipX, y: midY }, // arrowhead tip
      { x: headBaseX, y: innerY }, // head base / stalk top-left
      { x: stalkFarX, y: innerY }, // stalk top-right (tail side)
      { x: stalkFarX, y: innerY + stalkHeight }, // stalk bottom-right (tail side)
      { x: headBaseX, y: innerY + stalkHeight } // stalk bottom-left / head base
    ],
    headX: tipX,
    tailX: stalkFarX
  }
}

// §10.7.9 (row 49) — the gradient bar shapes' own geometry ('lineGradientLeftSolid'/
// 'lineGradientRightSolid'). "Thickness half a cell" read as half the cell's own HEIGHT (the
// bar's own vertical extent, the natural reading for a horizontal bar), vertically centred
// (rect.height/4 down from the top leaves rect.height/4 of breathing room on each side, summing
// to the other half). Deliberately NO horizontal inset at all, unlike every other shape in this
// palette — per explicit product decision, this shape spans the cell's FULL width edge-to-edge,
// so a row of these placed across adjacent cells reads as one continuous gradient bar. Zero effect
// on row height/column width, same as every other shape here — this rect is purely a draw-time
// computation, computeLayout never reads cell_shape_type/cell_shape_color at all.
export function gradientLineRect(rect: CellPixelRect): CellPixelRect {
  const barHeight = rect.height / 2
  return { x: rect.x, y: rect.y + rect.height / 4, width: rect.width, height: barHeight }
}

// §10.7.9 — the shared opacity/alpha gradient primitive EVERY gradient shape in the Shapes ▾
// palette reuses (this row's two gradient triangles, and row 49's own gradient arrows/lines) —
// deliberately generic, never branching on shape type itself. Per explicit user decision: a
// gradient is the SAME colour (`colorHex`, from cell_shape_color) fading in ALPHA/opacity ONLY,
// from fully transparent at `x0` to fully opaque at `x1` — never a colour-to-colour blend (never
// toward white or a second colour). Horizontal only (every gradient shape here fades left-to-right
// or right-to-left, never vertically) — `x0`/`x1` are WORLD-space (already rotation/translation-
// adjusted by the caller, same convention every other draw-call site in this module follows). The
// gradient's own y-coordinates are fixed at 0 (matching spec's own pseudocode exactly) — inert for
// a purely horizontal gradient vector, since a linear gradient's colour only varies along its own
// axis, never perpendicular to it, so the absolute y value never affects the resulting fill.
//
// Takes `ctx` as a minimal structural type (not a concrete CanvasRenderingContext2D/
// OffscreenCanvasRenderingContext2D union) so this ONE function works unchanged for the on-screen
// draw pass (a live CanvasRenderingContext2D) and PNG export (an OffscreenCanvasRenderingContext2D)
// alike — SVG export can't use this at all (no Canvas 2D context exists there) and instead builds
// the equivalent two-stop <linearGradient> element directly (figureExport.ts's own
// opacityGradientFillSvg) — same "one function, three renderers" discipline as
// cornerTriangleVertices above, just split across a canvas-shared half and an SVG-specific half
// since Canvas 2D and SVG have no common gradient API to share code through.
export interface GradientCapableContext {
  createLinearGradient(x0: number, y0: number, x1: number, y1: number): CanvasGradient
}

export function opacityGradientFill(ctx: GradientCapableContext, colorHex: string, x0: number, x1: number): CanvasGradient {
  const grad = ctx.createLinearGradient(x0, 0, x1, 0)
  grad.addColorStop(0, colorHex + '00') // fully transparent
  grad.addColorStop(1, colorHex + 'ff') // fully opaque
  return grad
}
