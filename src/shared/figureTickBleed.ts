// §10.7.5.1 (rev 217) — how far OUTWARD middle ticks reach past the panel's own bounds on each side, so the on-screen canvas and
// both exports can leave room for them instead of clipping them. Pure: it reads only the cells' style JSON and the layout.
import { borderTickFor, cellPixelRect, isLayoutVisible, rotatedTextBounds, type FigureLayout } from './figureLayout'
import { layoutTextLines, parseCellStyle, type MeasureCtx } from './figureCellStyle'
import { isOverlapActive } from './angleAnchor'
import { substituteGreek } from './greekSubstitution'
import { tryParseBoundAnnotationJson } from './boundAnnotationCell'
import type { CellGroupRow, FigureCellRow, FigureRowRow } from './figurePanelTypes'

export interface TickBleed {
  left: number
  top: number
  right: number
  bottom: number
}

export const NO_TICK_BLEED: TickBleed = { left: 0, top: 0, right: 0, bottom: 0 }

// Whole pixels (rounded up), each side >= 0. The stroke's own half-thickness is included (the border pass uses square caps).
export function panelTickBleed(
  rows: readonly FigureRowRow[],
  cellsByRow: ReadonlyMap<string, FigureCellRow[]>,
  groupsById: Map<string, CellGroupRow>,
  layout: FigureLayout,
  totalWidth: number,
  totalHeight: number
): TickBleed {
  const bleed: TickBleed = { ...NO_TICK_BLEED }
  rows.forEach((row, rowIndex) => {
    for (const cell of cellsByRow.get(row.id) ?? []) {
      if (!isLayoutVisible(cell, groupsById)) continue
      const style = parseCellStyle(cell.style_json)
      const rect = cellPixelRect(cell, layout, rowIndex)
      for (const edge of ['top', 'left', 'bottom', 'right'] as const) {
        const tick = borderTickFor(edge, rect, rect.y, rect.height, style.borders)
        if (!tick) continue
        const half = style.borders[edge].thickness / 2
        bleed.left = Math.max(bleed.left, half - Math.min(tick.x1, tick.x2))
        bleed.top = Math.max(bleed.top, half - Math.min(tick.y1, tick.y2))
        bleed.right = Math.max(bleed.right, Math.max(tick.x1, tick.x2) + half - totalWidth)
        bleed.bottom = Math.max(bleed.bottom, Math.max(tick.y1, tick.y2) + half - totalHeight)
      }
    }
  })
  return { left: Math.ceil(bleed.left), top: Math.ceil(bleed.top), right: Math.ceil(bleed.right), bottom: Math.ceil(bleed.bottom) }
}

// 10.7.7.1 (rev 222) - how far a ROTATED word that is allowed to overlap spills past the panel's bounds on each side, so the canvas and
// every export can include it instead of clipping it. Only plain text cells count (a bound label's text is resolved at draw time). Whole
// pixels, each side >= 0; the same combination rule as the tick bleed above (the larger of the two on each side).
function textSpillBleed(
  rows: readonly FigureRowRow[],
  cellsByRow: ReadonlyMap<string, FigureCellRow[]>,
  groupsById: Map<string, CellGroupRow>,
  layout: FigureLayout,
  totalWidth: number,
  totalHeight: number,
  measureCtx: MeasureCtx
): TickBleed {
  const bleed: TickBleed = { ...NO_TICK_BLEED }
  rows.forEach((row, rowIndex) => {
    for (const cell of cellsByRow.get(row.id) ?? []) {
      if (cell.content_type !== 'text' || cell.text_value === null || !isLayoutVisible(cell, groupsById)) continue
      if (tryParseBoundAnnotationJson(cell.text_value) !== null) continue
      const style = parseCellStyle(cell.style_json)
      if (!isOverlapActive(style.angle, style.allowOverlap)) continue
      const rect = cellPixelRect(cell, layout, rowIndex)
      const displayText = substituteGreek(cell.text_value)
      const { lines } = layoutTextLines(measureCtx, displayText, rect, style)
      const box = rotatedTextBounds(rect, displayText, style, { lines })
      if (!box) continue
      bleed.left = Math.max(bleed.left, -box.minX)
      bleed.top = Math.max(bleed.top, -box.minY)
      bleed.right = Math.max(bleed.right, box.maxX - totalWidth)
      bleed.bottom = Math.max(bleed.bottom, box.maxY - totalHeight)
    }
  })
  return { left: Math.ceil(bleed.left), top: Math.ceil(bleed.top), right: Math.ceil(bleed.right), bottom: Math.ceil(bleed.bottom) }
}

// Everything that can draw past the panel's own bounds: outward tick marks and rotated words that may overlap.
export function panelInkBleed(
  rows: readonly FigureRowRow[],
  cellsByRow: ReadonlyMap<string, FigureCellRow[]>,
  groupsById: Map<string, CellGroupRow>,
  layout: FigureLayout,
  totalWidth: number,
  totalHeight: number,
  measureCtx: MeasureCtx
): TickBleed {
  const ticks = panelTickBleed(rows, cellsByRow, groupsById, layout, totalWidth, totalHeight)
  const text = textSpillBleed(rows, cellsByRow, groupsById, layout, totalWidth, totalHeight, measureCtx)
  return { left: Math.max(ticks.left, text.left), top: Math.max(ticks.top, text.top), right: Math.max(ticks.right, text.right), bottom: Math.max(ticks.bottom, text.bottom) }
}
