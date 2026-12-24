// Prompt 108 (§10.4.2 rev 225) - pure checks: the single-row snapped span (both directions, merged blocks, edges, vertical drift ignored), the target
// size (width fill, round(height), aspect kept for tall / wide crops), the row that grows but never shrinks (computeLayout), and the wiring.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-crop-draw.js
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { computeLayout } from '../src/shared/figureLayout'
import { cropTargetSize, singleRowDrawBox } from '../src/shared/cropDraw'
import { cellAtPosition } from '../src/shared/trendShapeDraw'
import type { CellGroupRow, FigureCellRow, FigurePanelRow, FigureRowRow } from '../src/shared/figurePanelTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

interface Spec {
  row: number
  col: number
  rowSpan?: number
  colSpan?: number
}
function cell(spec: Spec): FigureCellRow {
  return { id: `r${spec.row}c${spec.col}`, row_id: `row${spec.row}`, column_start: spec.col, column_span: spec.colSpan ?? 1, row_span: spec.rowSpan ?? 1, content_type: 'empty', cell_shape_type: null } as unknown as FigureCellRow
}
const rowOf = (c: FigureCellRow): number => Number(c.row_id.slice(3))
// 4 rows x 8 columns; `hidden` slots are the non-primary members of a merge (only visible cells are passed on)
function visible(specs: Spec[], hidden: Array<[number, number]> = []): FigureCellRow[] {
  const out: FigureCellRow[] = []
  for (let r = 0; r < 4; r += 1) for (let c = 0; c < 8; c += 1) if (!hidden.some(([hr, hc]) => hr === r && hc === c)) out.push(cell(specs.find((s) => s.row === r && s.col === c) ?? { row: r, col: c }))
  return out
}

// ---------- single-row span ----------
{
  const cells = visible([])
  const span = (row: number, from: number, to: number) => singleRowDrawBox({ row, col: from }, to, cells, rowOf)
  let b = span(2, 1, 5)
  assert(b !== null && b.r0 === 2 && b.r1 === 2 && b.c0 === 1 && b.c1 === 5, 'drag right: the start row, columns 1..5')
  b = span(2, 5, 1)
  assert(b !== null && b.r0 === 2 && b.r1 === 2 && b.c0 === 1 && b.c1 === 5, 'drag left gives the same span')
  b = span(0, 0, 7)
  assert(b !== null && b.c0 === 0 && b.c1 === 7 && b.r0 === 0, 'the whole row, both edges')
  b = span(3, 4, 4)
  assert(b !== null && b.c0 === 4 && b.c1 === 4, 'no horizontal travel: one cell')
  // vertical drift is ignored: the box never leaves the press row, whatever row the pointer is in
  const layout = { columnX: [0, 40, 80, 120, 160, 200, 240, 280, 320], rowY: [0, 30, 60, 90, 120] }
  const pointerCell = cellAtPosition(150, 110, layout)
  b = singleRowDrawBox({ row: 1, col: 1 }, pointerCell.col, cells, rowOf)
  assert(b !== null && b.r0 === 1 && b.r1 === 1 && b.c0 === 1 && b.c1 === 3, 'pointer drifted down two rows: still the press row, columns 1..3')
  // the pointer outside the grid clamps to the edge column
  const out = cellAtPosition(900, -40, layout)
  b = singleRowDrawBox({ row: 2, col: 3 }, out.col, cells, rowOf)
  assert(b !== null && b.c0 === 3 && b.c1 === 7 && b.r0 === 2, 'pointer beyond the right edge clamps to the last column')
  const far = cellAtPosition(-500, 50, layout)
  b = singleRowDrawBox({ row: 2, col: 3 }, far.col, cells, rowOf)
  assert(b !== null && b.c0 === 0 && b.c1 === 3, 'pointer beyond the left edge clamps to the first column')
}

// ---------- merged blocks are included whole ----------
{
  // columns 2-4 of row 1 are already merged (primary r1c2 spans 3; r1c3, r1c4 hidden)
  const cells = visible([{ row: 1, col: 2, colSpan: 3 }], [[1, 3], [1, 4]])
  let b = singleRowDrawBox({ row: 1, col: 0 }, 2, cells, rowOf)
  assert(b !== null && b.c0 === 0 && b.c1 === 4, 'a drag that reaches into a merged block takes the whole block (0..4)')
  b = singleRowDrawBox({ row: 1, col: 6 }, 3, cells, rowOf)
  assert(b !== null && b.c0 === 2 && b.c1 === 6, 'leftwards into the block: includes it whole (2..6)')
  b = singleRowDrawBox({ row: 1, col: 2 }, 2, cells, rowOf)
  assert(b !== null && b.c0 === 2 && b.c1 === 4, 'pressing on the merged cell itself: the block')
  // a block spanning two rows cannot give a single-row box
  const tall = visible([{ row: 1, col: 3, rowSpan: 2 }], [[2, 3]])
  assert(singleRowDrawBox({ row: 1, col: 1 }, 3, tall, rowOf) === null, 'a row-spanning merged block in the way: no valid single-row box')
  assert(singleRowDrawBox({ row: 1, col: 3 }, 3, tall, rowOf) === null, 'pressing on a row-spanning block: no valid single-row box')
  assert(singleRowDrawBox({ row: 0, col: 1 }, 3, tall, rowOf) !== null, 'a different row is unaffected')
}

// ---------- target size ----------
{
  const wide = cropTargetSize(300, 3)
  assert(wide.width === 300 && wide.height === 100, 'a wide crop (3:1): fills the width, height 100')
  const tall = cropTargetSize(120, 0.4)
  assert(tall.width === 120 && tall.height === 300, 'a tall crop (0.4): fills the width, height 300 (the row will stretch a lot)')
  const odd = cropTargetSize(100, 3)
  assert(odd.height === 33, 'height is rounded: 100 / 3 = 33.33 -> 33')
  assert(cropTargetSize(100, 7).height === 14 && cropTargetSize(50, 1.6).height === 31, 'round(), not floor / ceil (14.28 -> 14, 31.25 -> 31)')
  for (const [w, a] of [[237, 2.3], [91, 0.77], [640, 5.1], [33, 1]] as const) {
    const t = cropTargetSize(w, a)
    assert(Math.abs(t.width / t.height - a) / a < 1 / t.height + 1e-9, `aspect kept to within rounding (${w} x ${a})`)
  }
  assert(cropTargetSize(0, 2).width === 1 && cropTargetSize(100, 0).height === 100 && Number.isFinite(cropTargetSize(100, NaN).height), 'degenerate inputs never produce NaN / 0')
}

// ---------- the row grows to the crop's frame height but never shrinks ----------
{
  const panel = { column_count: 4, column_widths_json: JSON.stringify([60, 40, 40, 60]), column_spacing: 0, row_spacing: 0 } as unknown as FigurePanelRow
  const rows = [{ id: 'row0', height_override: null }, { id: 'row1', height_override: null }] as unknown as FigureRowRow[]
  const groups = new Map<string, CellGroupRow>()
  const crop = (id: string, row: number, col: number, span: number, frameHeight: number): FigureCellRow =>
    ({ id, row_id: `row${row}`, column_start: col, column_span: span, row_span: 1, content_type: 'crop', frame_height_px: frameHeight, text_value: null, style_json: '{}', cell_group_id: null }) as unknown as FigureCellRow
  const text = (id: string, row: number, col: number, lines: number): FigureCellRow =>
    ({ id, row_id: `row${row}`, column_start: col, column_span: 1, row_span: 1, content_type: 'text', text_value: Array(lines).fill('x').join('\n'), style_json: '{"wrap":false}', cell_group_id: null }) as unknown as FigureCellRow
  const heightOf = (cells: FigureCellRow[]): number => {
    const byRow = new Map<string, FigureCellRow[]>([['row0', cells.filter((c) => c.row_id === 'row0')], ['row1', cells.filter((c) => c.row_id === 'row1')]])
    const layout = computeLayout(panel, rows, byRow, groups, { measureLineWidth: (t: string) => t.length * 6 })
    return layout.rowY[1] - layout.rowY[0]
  }
  const tallCrop = heightOf([crop('c', 0, 1, 2, 180)])
  assert(tallCrop === 180, `a row with only a tall crop takes the crop's frame height exactly (180, got ${tallCrop})`)
  const shortCrop = heightOf([crop('c', 0, 1, 2, 20)])
  assert(shortCrop === 20, `a short crop does not pad the row (20, got ${shortCrop})`)
  const withTallText = heightOf([crop('c', 0, 1, 2, 20), text('t', 0, 0, 6)])
  assert(withTallText > 20, `other cells' content keeps the row taller than a short crop (${withTallText})`)
  const growthKeepsOther = heightOf([crop('c', 0, 1, 2, withTallText + 50), text('t', 0, 0, 6)])
  assert(growthKeepsOther === withTallText + 50, 'a taller crop grows the row past what its other cells need')
  const neverShrinks = heightOf([crop('c', 0, 1, 2, 30), text('t', 0, 0, 6)])
  assert(neverShrinks === withTallText, 'the row never shrinks below what its other cells need')
}

// ---------- wiring ----------
{
  const root = join(__dirname, '..', '..')
  const read = (p: string): string => readFileSync(join(root, p), 'utf8')
  const grid = read('src/renderer/src/components/figures/FigureGridCanvas.tsx')
  const repo = read('src/main/db/figurePanelRepository.ts')
  assert(grid.includes('singleRowDrawBox(') && grid.includes('cropTargetSize(') && grid.includes('drawCropAcrossCells('), 'the grid draws the crop gesture through the shared helpers and the one IPC write')
  assert(grid.includes('This will replace the content of ${cropDrawReplace.count}') && grid.includes('cropDrawReplace'), 'the Prompt 105 overwrite confirmation is reused')
  assert(grid.includes('setArmedCellShape(null)') && grid.includes('if (armedCellShape && selectedCropAnnotationId) onExitCropInsertion()'), 'arming one gesture disarms the other, both ways')
  assert(grid.includes('e.stopImmediatePropagation()') && grid.includes('cropDrawRef.current = null'), 'Esc mid-drag cancels the draw')
  assert(repo.includes('buildInsertCropChanges(db, primary.id, annotationId, ann.tool, geometry, cellWidthPx, autoProteinLabelNameSource, { columnSpan: totalColumnSpan, roundFrameHeight: true })'), 'the draw inserts through the SAME planner insertCropIntoCell uses')
  assert(!/insertCropIntoCell\(db, cellId, annotationId, cellWidthPx, autoProteinLabelNameSource\)[^]*roundFrameHeight/.test(repo.slice(repo.indexOf('export function insertCropIntoCell'), repo.indexOf('export function insertCropIntoCell') + 600)), 'insertCropIntoCell itself is unchanged (no rounding)')
}

console.log('verify-crop-draw: all checks passed')
