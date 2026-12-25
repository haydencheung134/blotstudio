// Spec Rev 338 FE-2 (Prompt 308): `Drag to resize` in the Cell size menu. The pure part: which border the pointer is on, the dragged size (whole px,
// the Cell size entries' minimums) and the label beside the pointer. The grid (FigureGridCanvas) wires it to the pointer and writes the size once on release.
import type { FigureLayout } from '../../../../shared/figureLayout'

export type ResizeKind = 'column' | 'row'

export interface ResizeEdgeHit {
  kind: ResizeKind
  index: number // the column whose RIGHT edge / the row whose BOTTOM edge the pointer is on
}

// Half-width of a border's hit zone in figure px. Smaller than the strips' 8 px boundary zone, so a click a little inside a cell still selects it (DEFAULT).
export const RESIZE_EDGE_HIT_PX = 4

// The Cell size menu's limits: Width 10..500 px, Height 0..500 px (Height 0 = no manual height, the row's own content height).
export const RESIZE_LIMITS: Record<ResizeKind, { min: number; max: number }> = {
  column: { min: 10, max: 500 },
  row: { min: 0, max: 500 }
}

// The border under (gx, gy), in grid px (the canvas's grid origin at 0, 0), or null. A column's right edge is columnX[c] + width (before the gap after it),
// a row's bottom edge rowY[r] + height. A column edge wins where both are in reach (a cell corner).
export function hitTestResizeEdge(gx: number, gy: number, layout: Pick<FigureLayout, 'columnX' | 'columnWidths' | 'rowY' | 'rowHeights'>, zone = RESIZE_EDGE_HIT_PX): ResizeEdgeHit | null {
  const columns = layout.columnWidths.length
  const rows = layout.rowHeights.length
  if (columns === 0 || rows === 0) return null
  const gridWidth = layout.columnX[columns - 1] + layout.columnWidths[columns - 1]
  const gridHeight = layout.rowY[rows - 1] + layout.rowHeights[rows - 1]
  if (gx < -zone || gy < -zone || gx > gridWidth + zone || gy > gridHeight + zone) return null
  for (let c = 0; c < columns; c++) {
    if (Math.abs(gx - (layout.columnX[c] + layout.columnWidths[c])) <= zone) return { kind: 'column', index: c }
  }
  for (let r = 0; r < rows; r++) {
    if (Math.abs(gy - (layout.rowY[r] + layout.rowHeights[r])) <= zone) return { kind: 'row', index: r }
  }
  return null
}

// The size after a drag of `delta` figure px from `startSize`: snapped to whole px (DEFAULT: whole units), kept within the Cell size limits.
export function draggedSize(kind: ResizeKind, startSize: number, delta: number): number {
  const { min, max } = RESIZE_LIMITS[kind]
  return Math.min(max, Math.max(min, Math.round(startSize + delta)))
}

// The value label beside the pointer, in the Cell size menu's unit (px, shown without the unit as the contract writes it).
export function resizeLabelText(kind: ResizeKind, size: number): string {
  return `${kind === 'column' ? 'Width' : 'Height'} ${size}`
}

// The CSS cursor for a border.
export function resizeCursor(kind: ResizeKind): string {
  return kind === 'column' ? 'col-resize' : 'row-resize'
}
