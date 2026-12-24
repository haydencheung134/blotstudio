// Prompt 105 (§10.7.12 rev 221) — pure checks: the snapped rectangle (every direction, whole merged blocks, grid edges, single cell,
// pointer outside the grid), the content count behind the warning, the preview rectangle, and the wiring.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-trend-shape-draw.js
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cellPixelRect, type FigureLayout } from '../src/shared/figureLayout'
import { boxPixelRect, cellAtPosition, cellHasContent, cellsToReplaceCount, clampedIndexAt, isSingleCellBox, snapDrawBox } from '../src/shared/trendShapeDraw'
import type { FigureCellRow } from '../src/shared/figurePanelTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

// a 5-row x 6-column grid; cells are `{ row, col }` with optional spans / content
interface Spec {
  row: number
  col: number
  rowSpan?: number
  colSpan?: number
  content?: 'text' | 'crop'
  shape?: boolean
}
function cell(spec: Spec): FigureCellRow {
  return {
    id: `r${spec.row}c${spec.col}`,
    row_id: `row${spec.row}`,
    column_start: spec.col,
    column_span: spec.colSpan ?? 1,
    row_span: spec.rowSpan ?? 1,
    content_type: spec.content ?? 'empty',
    cell_shape_type: spec.shape ? 'arrowLeft' : null
  } as unknown as FigureCellRow
}
const rowOf = (c: FigureCellRow): number => Number(c.row_id.slice(3))
// every slot is a cell, except the hidden members of the merge below (only visible cells are passed to the helpers)
function visible(specs: Spec[], hidden: Array<[number, number]> = []): FigureCellRow[] {
  const result: FigureCellRow[] = []
  for (let r = 0; r < 5; r += 1) {
    for (let c = 0; c < 6; c += 1) {
      if (hidden.some(([hr, hc]) => hr === r && hc === c)) continue
      result.push(cell(specs.find((s) => s.row === r && s.col === c) ?? { row: r, col: c }))
    }
  }
  return result
}

// ---------- clamped index / cell under the pointer ----------
{
  const bounds = [0, 40, 80, 120, 160] // 4 columns of 40
  assert(clampedIndexAt(0, bounds) === 0 && clampedIndexAt(39.9, bounds) === 0 && clampedIndexAt(40, bounds) === 1 && clampedIndexAt(159, bounds) === 3, 'inside the grid: the containing index')
  assert(clampedIndexAt(-50, bounds) === 0, 'left of / above the grid: the first index')
  assert(clampedIndexAt(160, bounds) === 3 && clampedIndexAt(999, bounds) === 3, 'right of / below the grid: the last index (never one past)')
  assert(clampedIndexAt(5, [0]) === 0 && clampedIndexAt(5, []) === 0, 'a degenerate grid does not throw')
  const layout = { columnX: [0, 50, 100, 150], rowY: [0, 20, 40] }
  const outside = cellAtPosition(-30, 500, layout)
  assert(outside.col === 0 && outside.row === 1, 'a pointer outside the grid snaps to the nearest edge cell, per axis')
}

// ---------- snapped box: every direction ----------
{
  const cells = visible([])
  const box = (a: [number, number], b: [number, number]) => snapDrawBox({ row: a[0], col: a[1] }, { row: b[0], col: b[1] }, cells, rowOf)
  const expect = (a: [number, number], b: [number, number], r0: number, r1: number, c0: number, c1: number, why: string): void => {
    const got = box(a, b)
    assert(got.r0 === r0 && got.r1 === r1 && got.c0 === c0 && got.c1 === c1, `${why}: ${JSON.stringify(got)}`)
  }
  expect([1, 1], [2, 3], 1, 2, 1, 3, 'down-right')
  expect([2, 3], [1, 1], 1, 2, 1, 3, 'up-left (same box as down-right)')
  expect([1, 3], [3, 1], 1, 3, 1, 3, 'down-left')
  expect([3, 1], [1, 3], 1, 3, 1, 3, 'up-right')
  expect([2, 2], [2, 5], 2, 2, 2, 5, 'a single row')
  expect([0, 4], [4, 4], 0, 4, 4, 4, 'a single column, top to bottom')
  expect([0, 0], [4, 5], 0, 4, 0, 5, 'the whole grid')
  expect([2, 2], [2, 2], 2, 2, 2, 2, 'one cell')
  assert(isSingleCellBox(box([2, 2], [2, 2])) && !isSingleCellBox(box([2, 2], [2, 3])), 'single-cell detection')
}

// ---------- extension to whole merged blocks ----------
{
  // a 2x2 merge at rows 1-2, columns 2-3 (primary r1c2; r1c3, r2c2, r2c3 are hidden members)
  const merge: Spec = { row: 1, col: 2, rowSpan: 2, colSpan: 2 }
  const cells = visible([merge], [[1, 3], [2, 2], [2, 3]])
  const snap = (a: [number, number], b: [number, number]) => snapDrawBox({ row: a[0], col: a[1] }, { row: b[0], col: b[1] }, cells, rowOf)
  const touchesCorner = snap([0, 0], [1, 2])
  assert(touchesCorner.r0 === 0 && touchesCorner.r1 === 2 && touchesCorner.c0 === 0 && touchesCorner.c1 === 3, `a box that touches the merge grows to include it whole: ${JSON.stringify(touchesCorner)}`)
  const startInside = snap([2, 3], [4, 5])
  assert(startInside.r0 === 1 && startInside.r1 === 4 && startInside.c0 === 2 && startInside.c1 === 5, `pressing inside a merged block includes the whole block: ${JSON.stringify(startInside)}`)
  const clear = snap([3, 0], [4, 1])
  assert(clear.r0 === 3 && clear.r1 === 4 && clear.c0 === 0 && clear.c1 === 1, 'a box that misses the merge is unchanged')
  const click = snap([1, 3], [1, 3])
  assert(click.r0 === 1 && click.r1 === 2 && click.c0 === 2 && click.c1 === 3, 'one cell that is part of a merge snaps to the whole block')
  // growing over one merge can reach another
  const two = visible([{ row: 1, col: 1, colSpan: 2 }, { row: 2, col: 2, colSpan: 2 }], [[1, 2], [2, 3]])
  const chain = snapDrawBox({ row: 1, col: 1 }, { row: 1, col: 1 }, two, rowOf)
  assert(chain.c0 === 1 && chain.c1 === 2 && chain.r0 === 1 && chain.r1 === 1, 'a single merged cell: its own extent')
  const reach = snapDrawBox({ row: 1, col: 1 }, { row: 2, col: 2 }, two, rowOf)
  assert(reach.c1 === 3, `reaching one merge then the next: ${JSON.stringify(reach)}`)
}

// ---------- the content count behind the warning ----------
{
  const specs: Spec[] = [
    { row: 1, col: 1, content: 'text' },
    { row: 1, col: 2, content: 'crop' },
    { row: 2, col: 1, shape: true },
    { row: 2, col: 3, rowSpan: 1, colSpan: 2, content: 'text' }
  ]
  const cells = visible(specs, [[2, 4]])
  assert(cellHasContent(cell({ row: 0, col: 0 })) === false && cellHasContent(cell({ row: 0, col: 0, content: 'text' })) && cellHasContent(cell({ row: 0, col: 0, shape: true })), 'text, crop (any non-empty content) and a shape count; empty does not')
  const box = { r0: 1, r1: 2, c0: 1, c1: 4 }
  assert(cellsToReplaceCount(box, cells, rowOf) === 4, 'text + crop + shape + a merged text block (counted once) = 4 cells')
  assert(cellsToReplaceCount({ r0: 3, r1: 4, c0: 0, c1: 5 }, cells, rowOf) === 0, 'an empty range: nothing to warn about')
  assert(cellsToReplaceCount(box, cells, rowOf, 'r2c1') === 3, 'the cell a shape is expanded from is left out of the count')
  assert(cellsToReplaceCount({ r0: 1, r1: 1, c0: 1, c1: 1 }, cells, rowOf) === 1, 'one cell with content')
  // a cell only partly inside the box is not counted (the snapped box never leaves one)
  assert(cellsToReplaceCount({ r0: 2, r1: 2, c0: 3, c1: 3 }, cells, rowOf) === 0, 'a block not wholly inside the box does not count')
}

// ---------- the preview rectangle is what the merged cell will occupy ----------
{
  const layout: FigureLayout = {
    columnX: [0, 50, 100, 150, 200],
    columnWidths: [48, 48, 48, 48],
    columnSpacing: 2,
    rowY: [0, 30, 65, 95],
    rowHeights: [30, 35, 30]
  }
  const box = { r0: 0, r1: 1, c0: 1, c1: 2 }
  const preview = boxPixelRect(box, layout)
  const merged = cellPixelRect({ column_start: 1, column_span: 2, row_span: 2 } as unknown as FigureCellRow, layout, 0)
  assert(JSON.stringify(preview) === JSON.stringify(merged), `the preview is exactly the merged cell's rectangle: ${JSON.stringify(preview)}`)
  assert(preview.width === 98 && preview.height === 65, 'a block owns the gap inside it, not the one after its last column')
}

// ---------- wiring ----------
{
  const root = join(__dirname, '..', '..')
  const read = (p: string): string => readFileSync(join(root, p), 'utf8')
  const panel = read('src/renderer/src/components/figures/TrendShapesPanel.tsx')
  // Prompt 180: a fourth icon group (the SH-1 brackets) uses the same payload
  assert((panel.match(/application\/x-blotstudio-cell-shape/g) ?? []).length === 4 && (panel.match(/draggable\r?\n/g) ?? []).length >= 4, 'the icon drag payload is unchanged (four trend icon groups, same MIME type)')
  assert((panel.match(/onClick=\{\(\) => toggleArmed\(shapeType\)\}/g) ?? []).length === 4 && panel.includes('aria-pressed={armedCellShape === shapeType}'), 'a click arms / disarms an icon; the drag is not what arms it')
  const grid = read('src/renderer/src/components/figures/FigureGridCanvas.tsx')
  assert(grid.includes('const cellShapeTypeValue = e.dataTransfer.getData') && grid.includes('window.api.figurePanels.updateCellShape(cell.id, cellShapeTypeValue, nextDropColor)'), 'the single-cell icon drop is untouched')
  assert(grid.includes('fillRangeWithCellShape(panelId, box, shapeType, color)'), 'the draw goes through the one fill-range call (one undo step)')
  assert(/shapeDrawTool \|\| armedCellShape\s*\? 'crosshair'/.test(grid), 'crosshair cursor while armed')
  assert(grid.includes('This will replace the content of ${cellShapeReplace.count}'), 'the overwrite warning text')
  const esc = grid.slice(grid.indexOf('function handleGridEscapeInCapture'), grid.indexOf("window.addEventListener('keydown', handleGridEscapeInCapture, true)"))
  assert(esc.indexOf('cellShapeDrawRef.current || armedCellShape') > 0 && esc.indexOf('cellShapeDrawRef.current || armedCellShape') < esc.indexOf('if (shapeDrawTool) {'), 'Esc: cancel the draw / disarm the shape before the other tools')
  assert(grid.includes('if (cellShapeEscHandledRef.current === e) return'), 'the second Escape handler does not act on the same keystroke')
  const browser = read('src/renderer/src/components/figures/CropBrowser.tsx')
  assert(browser.includes("if (activeTab !== 'trendShapes') setArmedCellShape(null)"), 'leaving the Trend Shapes tab disarms')
  assert(!/shiftKey/.test(grid.slice(grid.indexOf('if (armedCellShape) {\n              if (region.kind'), grid.indexOf('// §10.5 — an alignment-handle hit takes priority'))), 'no Shift-drag gesture was added (Shift+drag already extends the cell range selection)')
}
console.log('verify-trend-shape-draw: all checks passed')
