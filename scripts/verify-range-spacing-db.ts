// Prompt 308 (spec Rev 338 FE-3): spacing for a range of rows / columns.
//   1. pure: a figure whose column_spacings_json is NULL lays out exactly as the old formula (columnX = widths + i x column_spacing, every cell rect);
//      an all-null list and a broken value read the same; widthForCell with the per-gap list equals the old number form;
//   2. DB: `Column spacing (selected columns)` writes only the gaps between the selected columns (one undo step `Change spacing`), the per-gap list moves
//      with an inserted / deleted column, `Row spacing (selected rows)` writes spacing_override of every selected row but the last; layout uses the
//      per-gap values; a vertical merge across different gaps gets the exact sum; `Reset spacing` clears both in ONE undo step (and stores NULL);
//   3. the REAL exporter (hidden window): the SVG's border lines sit at the per-gap positions; after `Reset spacing` and for an all-null list the PNG and
//      the SVG are byte-identical to the export of the untouched figure (old figures unchanged); the PDF is printed from that SVG.
// Synthetic library in a temp folder.   npm run verify -- --lane 308 --only range-spacing-db --timeout 300
import { app, type BrowserWindow } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import {
  applyCellStylePatches,
  createBlankPanel,
  deleteColumn,
  getPanelWithContents,
  insertColumn,
  resetSpacingOverrides,
  updateColumnSpacing,
  updateColumnSpacingRange,
  updateColumnSpacings,
  updateRowSpacing,
  updateRowSpacingOverrides
} from '../src/main/db/figurePanelRepository'
import { currentCommandSeq, historyList, undo } from '../src/main/db/mutate'
import { writeFiguresPdf } from '../src/main/export/figurePdf'
import { cellPixelRect, columnGapsFor, computeLayout, isLayoutVisible, widthForCell } from '../src/shared/figureLayout'
import type { CellGroupRow, FigurePanelContents, FigureCellRow } from '../src/shared/figurePanelTypes'
import { exportContents, openExporterWindow } from './helpers/realExporterPage'

let failures = 0
const log: string[] = []
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const near = (a: number, b: number, eps = 1e-9): boolean => Math.abs(a - b) <= eps
function firstDiff(a: string, b: string): string {
  if (a === b) return ''
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  return ` (SVG differs at ${i}: ${JSON.stringify(a.slice(Math.max(0, i - 60), i + 60))} vs ${JSON.stringify(b.slice(Math.max(0, i - 60), i + 60))})`
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-308-range-spacing-'))

function layoutOf(c: FigurePanelContents): ReturnType<typeof computeLayout> {
  const cellsByRow = new Map<string, FigureCellRow[]>(c.rows.map((r) => [r.id, []]))
  for (const cell of c.cells) cellsByRow.get(cell.row_id)?.push(cell)
  return computeLayout(c.panel, c.rows, cellsByRow, new Map<string, CellGroupRow>(c.groups.map((g) => [g.id, g])))
}

// every border line of the SVG: vertical x values and horizontal y values (rounded to 0.01)
function svgLines(svg: string): { xs: number[]; ys: number[] } {
  const xs = new Set<number>()
  const ys = new Set<number>()
  for (const m of svg.matchAll(/<line [^>]*x1="([-\d.]+)"[^>]*y1="([-\d.]+)"[^>]*x2="([-\d.]+)"[^>]*y2="([-\d.]+)"/g)) {
    const [x1, y1, x2, y2] = [m[1], m[2], m[3], m[4]].map(Number)
    if (near(x1, x2, 1e-6)) xs.add(Math.round(x1 * 100) / 100)
    if (near(y1, y2, 1e-6)) ys.add(Math.round(y1 * 100) / 100)
  }
  return { xs: [...xs].sort((a, b) => a - b), ys: [...ys].sort((a, b) => a - b) }
}

// the exporter draws cells in the order it gets them (an undone column re-inserts its cells last), so every export here gets them in grid order
async function exportSorted(win: BrowserWindow, c: FigurePanelContents): ReturnType<typeof exportContents> {
  const rowIndex = new Map(c.rows.map((r, i) => [r.id, i]))
  const cells = [...c.cells].sort((x, y) => rowIndex.get(x.row_id)! - rowIndex.get(y.row_id)! || x.column_start - y.column_start || (x.id < y.id ? -1 : 1))
  const out = await exportContents(win, { ...c, cells })
  // the text clip paths get a fresh random id on every export (figureExport.ts): numbered in order, so two exports of one figure compare equal
  const ids = new Map<string, string>()
  return { ...out, svg: out.svg.replace(/blot-cell-text-clip-[0-9a-f-]{36}/g, (m) => ids.get(m) ?? (ids.set(m, `clip-${ids.size}`), ids.get(m)!)) }
}

async function run(win: BrowserWindow): Promise<void> {
  const root = path.join(TMP, 'lib')
  const db = openOrCreateProjectDatabase(root)
  try {
    const id = createBlankPanel(db, { parentId: null, title: 'Range spacing', numLanes: 3, notes: '', tagNames: [] }).id
    db.prepare('UPDATE figure_cells SET column_span = 1, row_span = 1, cell_group_id = NULL WHERE cell_group_id IN (SELECT id FROM cell_groups WHERE panel_id = ?)').run(id)
    db.prepare('DELETE FROM cell_groups WHERE panel_id = ?').run(id)
    const load = (): FigurePanelContents => getPanelWithContents(db, id)!
    let c = load()
    const columns = c.panel.column_count
    const rowCount = c.rows.length
    check(columns >= 4 && rowCount >= 3, `the figure has ${columns} columns and ${rowCount} rows`)
    db.prepare('UPDATE figure_panels SET column_widths_json = ? WHERE id = ?').run(JSON.stringify(Array.from({ length: columns }, (_, i) => 30 + i * 5)), id)
    updateColumnSpacing(db, id, 4)
    updateRowSpacing(db, id, 2)
    // every cell gets a text and all four borders, so the SVG has a line on every cell edge
    c = load()
    const full = { lengthPct: 100, dashed: false, color: '#000000', thickness: 1 }
    for (const cell of c.cells) db.prepare("UPDATE figure_cells SET content_type = 'text', text_value = ? WHERE id = ?").run(`${cell.column_start}`, cell.id)
    applyCellStylePatches(db, c.cells.map((cell) => ({ cellId: cell.id, patchJson: JSON.stringify({ borders: { top: full, left: full, bottom: full, right: full } }) })))
    c = load()
    check(c.panel.column_spacings_json === null, 'a figure starts with column_spacings_json NULL')

    log.push('1. NULL = the old layout exactly')
    const L0 = layoutOf(c)
    const widths = JSON.parse(c.panel.column_widths_json) as number[]
    const oldX = [0]
    for (let i = 1; i <= columns; i++) oldX[i] = oldX[i - 1] + widths[i - 1] + c.panel.column_spacing
    check(L0.columnX.every((x, i) => x === oldX[i]), `columnX equals widths + i x column_spacing (${L0.columnX.join(', ')})`)
    const oldRowY = [0]
    c.rows.forEach((r, i) => (oldRowY[i + 1] = oldRowY[i] + L0.rowHeights[i] + (r.spacing_override ?? c.panel.row_spacing)))
    check(L0.rowY.every((y, i) => y === oldRowY[i]), 'rowY equals heights + row_spacing')
    const rowIndex = new Map(c.rows.map((r, i) => [r.id, i]))
    const visible = c.cells.filter((cell) => isLayoutVisible(cell, new Map()))
    check(
      visible.every((cell) => {
        const r = cellPixelRect(cell, L0, rowIndex.get(cell.row_id)!)
        return r.width === widthForCell(cell, widths, c.panel.column_spacing) && r.x === oldX[cell.column_start]
      }),
      'every cell rect is the old one (x, width = widthForCell with the number)'
    )
    const spanCell = { column_start: 1, column_span: 3 }
    check(widthForCell(spanCell, widths, columnGapsFor(c.panel)) === widthForCell(spanCell, widths, c.panel.column_spacing), 'widthForCell: the per-gap list of a NULL figure equals the number form')
    for (const odd of ['[null,null]', 'not json', '{"a":1}', '[-5, "x"]']) {
      const L = layoutOf({ ...c, panel: { ...c.panel, column_spacings_json: odd } })
      check(L.columnX.every((x, i) => x === L0.columnX[i]), `column_spacings_json ${odd} reads as NULL (same columnX)`)
    }
    const base = await exportSorted(win, c)

    log.push('2. range spacing in the DB')
    const h0 = currentCommandSeq(db)
    updateColumnSpacingRange(db, id, [1, 2], 20) // columns 2..4 selected: the gaps after columns 1 and 2 (0-based)
    c = load()
    const expectGaps = Array.from({ length: columns - 1 }, (_, i) => (i === 1 || i === 2 ? 20 : null))
    check(c.panel.column_spacings_json === JSON.stringify(expectGaps), `only the selected gaps are stored (${c.panel.column_spacings_json})`)
    const hist = historyList(db, 1).undo
    check(currentCommandSeq(db) === h0 + 1 && hist[0].name === 'Change spacing', `one undo step named \`Change spacing\` (${hist[0]?.name})`)
    let L = layoutOf(c)
    check(
      L.columnX.every((x, i) => (i === 0 ? x === 0 : near(x, L.columnX[i - 1] + widths[i - 1] + (i - 1 === 1 || i - 1 === 2 ? 20 : 4)))),
      `columnX uses 20 px between the selected columns and 4 px elsewhere (${L.columnX.join(', ')})`
    )
    check(near(L.columnX[columns], L0.columnX[columns] + 2 * 16), 'the figure grows by exactly the two wider gaps')
    const rect1 = cellPixelRect(c.cells.find((x) => x.row_id === c.rows[0].id && x.column_start === 1)!, L, 0)
    check(near(rect1.width, widths[1]), 'a cell never owns the gap after it (width = its column)')

    insertColumn(db, id, 0)
    c = load()
    check(c.panel.column_spacings_json === JSON.stringify([null, ...expectGaps]), `a column inserted at the left shifts the gaps with their columns (${c.panel.column_spacings_json})`)
    undo(db)
    c = load()
    check(c.panel.column_spacings_json === JSON.stringify(expectGaps), 'undo puts the list back')
    deleteColumn(db, id, 0)
    c = load()
    check(c.panel.column_spacings_json === JSON.stringify(expectGaps.slice(1)), `deleting column 1 takes the gap after it (${c.panel.column_spacings_json})`)
    undo(db)
    c = load()
    check(c.panel.column_count === columns && c.panel.column_spacings_json === JSON.stringify(expectGaps), 'undo brings the column and its gap back')

    // rows 1 and 2 selected: the gap between them = spacing_override of row 1 only
    updateRowSpacingOverrides(db, [c.rows[0].id], 12)
    c = load()
    check(c.rows[0].spacing_override === 12 && c.rows.slice(1).every((r) => r.spacing_override === null), 'Row spacing (selected rows) writes the gap after every selected row but the last')
    L = layoutOf(c)
    check(near(L.rowY[1] - L.rowY[0] - L.rowHeights[0], 12) && near(L.rowY[2] - L.rowY[1] - L.rowHeights[1], 2), 'rowY: 12 px between rows 1 and 2, the figure\'s 2 px elsewhere')
    // a vertical merge across rows 1..3 sums its two different inner gaps exactly
    // (in memory: the figure's own cells stay as they are, so the exports below compare with the untouched figure)
    const tall = c.cells.find((x) => x.row_id === c.rows[0].id && x.column_start === 0)!
    const below = new Set([1, 2].map((r) => c.cells.find((x) => x.row_id === c.rows[r].id && x.column_start === 0)!.id))
    const tallText = { ...tall, row_span: 3, text_value: Array.from({ length: 12 }, () => 'x').join('\n') }
    const mergedContents: FigurePanelContents = { ...c, cells: c.cells.filter((x) => !below.has(x.id)).map((x) => (x.id === tall.id ? tallText : x)) }
    L = layoutOf(mergedContents)
    const mr = cellPixelRect(tallText, L, 0)
    check(near(mr.height, L.rowHeights[0] + 12 + L.rowHeights[1] + 2 + L.rowHeights[2]), `a merge over rows 1..3 spans both inner gaps exactly (12 + 2; height ${mr.height.toFixed(2)})`)
    const need = 12 * 12 * 1.4 + 8
    check(near(mr.height, need, 1e-6), `its rows grow by the shortfall after BOTH gaps are counted (height ${mr.height.toFixed(2)} = the text's ${need.toFixed(2)})`)

    log.push('3. the real exporter: SVG lines at the per-gap positions; NULL figures unchanged')
    const ranged = await exportSorted(win, c)
    L = layoutOf(c)
    const lines = svgLines(ranged.svg)
    const wantX = new Set<number>()
    for (let col = 0; col < columns; col++) {
      wantX.add(Math.round(L.columnX[col] * 100) / 100)
      wantX.add(Math.round((L.columnX[col] + widths[col]) * 100) / 100)
    }
    const missing = [...wantX].filter((x) => !lines.xs.some((v) => near(v, x, 0.011)))
    check(missing.length === 0, `the SVG has a vertical border at every column edge of the per-gap layout (missing ${missing.join(', ') || 'none'})`)
    const wantY = [L.rowY[1], L.rowY[0] + L.rowHeights[0]].map((y) => Math.round(y * 100) / 100)
    check(wantY.every((y) => lines.ys.some((v) => near(v, y, 0.011))), `the SVG has the row 1 bottom and row 2 top 12 px apart (${wantY.join(' / ')})`)
    check(ranged.png !== base.png, 'the PNG changed with the range spacing')
    const file = path.join(TMP, 'range.pdf')
    await writeFiguresPdf(db, root, { filePath: file, title: 'Range', pages: [{ panelId: id, svg: ranged.svg, layout: null, failedCropCells: 0, sourceChangedSinceLock: false }], pageSize: 'figure', background: 'white', appVersion: '0.3.9-test', noPassport: true })
    check(fs.existsSync(file) && fs.statSync(file).size > 500, 'the PDF is printed from the per-gap SVG')

    const h1 = currentCommandSeq(db)
    resetSpacingOverrides(db, id)
    c = load()
    check(c.panel.column_spacings_json === null && c.rows.every((r) => r.spacing_override === null), '`Reset spacing` clears the per-gap list (NULL) and every row override')
    check(c.panel.column_spacing === 4 && c.panel.row_spacing === 2, 'and keeps the figure-wide spacings')
    check(currentCommandSeq(db) === h1 + 1, 'in ONE undo step')
    const reset = await exportSorted(win, c)
    check(reset.png === base.png && reset.svg === base.svg, `after \`Reset spacing\` the PNG and SVG are byte-identical to the untouched figure${firstDiff(base.svg, reset.svg)}`)
    resetSpacingOverrides(db, id)
    check(currentCommandSeq(db) === h1 + 1, '`Reset spacing` with nothing to clear writes nothing')
    undo(db)
    c = load()
    check(c.panel.column_spacings_json === JSON.stringify(expectGaps) && c.rows[0].spacing_override === 12, 'one undo brings both range spacings back')
    resetSpacingOverrides(db, id)

    updateColumnSpacings(db, id, Array.from({ length: columns - 1 }, () => null)) // P305's writer with an all-null list
    c = load()
    const allNull = await exportSorted(win, c)
    check(allNull.png === base.png && allNull.svg === base.svg, `an all-null list (${c.panel.column_spacings_json}) exports byte-identical to NULL`)
    updateColumnSpacingRange(db, id, [0], null)
    c = load()
    check(c.panel.column_spacings_json === null, 'clearing a gap of an all-null list stores NULL')
  } finally {
    db.close()
  }
}

app.whenReady().then(async () => {
  let win: BrowserWindow | null = null
  try {
    win = await openExporterWindow(path.join(TMP, 'page'))
    await run(win)
  } catch (error) {
    failures++
    log.push(`  FAIL threw: ${error instanceof Error ? error.stack : String(error)}`)
  }
  win?.destroy()
  console.log(log.join('\n'))
  try {
    fs.rmSync(TMP, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  if (failures === 0) console.log('verify-range-spacing-db: all checks passed')
  else console.log(`verify-range-spacing-db: ${failures} check(s) FAILED`)
  app.exit(failures === 0 ? 0 : 1)
})
