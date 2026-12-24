// §10.7.11 (rev 205) — mixed formatting at the DB level: the text commit writes text + BOTH range lists in one UPDATE (one undo
// step), and range copy/paste, Duplicate figure, Fill series, clearing content, Clear formatting and the lock rule all treat
// styleRanges as the spec says. Runs under Electron like the other DB scripts.
import { app } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import {
  applyCellStylePatches,
  clearCellContent,
  clearCellFormatting,
  createBlankPanel,
  createPanelFromSource,
  fillRange,
  getPanelWithContents,
  lockFigurePanel,
  pasteRange,
  unlockFigurePanel,
  updateCellText
} from '../src/main/db/figurePanelRepository'
import { redo, undo } from '../src/main/db/mutate'
import { parseCellStyle } from '../src/shared/figureCellStyle'
import type { CellClipboard, FigureCellRow, FigureRowRow } from '../src/shared/figurePanelTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

const RANGES = [{ start: 0, end: 3, color: '#ff0000' }, { start: 4, end: 7, bold: true, underline: true }]
const RANGES_JSON = JSON.stringify(RANGES)

function run(): void {
  const root = mkdtempSync(join(tmpdir(), 'bs-styleranges-'))
  const db = openOrCreateProjectDatabase(root)
  try {
    const created = createBlankPanel(db, { parentId: null, title: 'T', numLanes: 8, notes: '', tagNames: [] })
    const load = (): { rows: FigureRowRow[]; cells: FigureCellRow[] } => {
      const c = getPanelWithContents(db, created.id)!
      return { rows: c.rows, cells: c.cells }
    }
    let { rows, cells } = load()
    const at = (r: number, c: number): FigureCellRow => cells.find((cell) => cell.row_id === rows[r].id && cell.column_start === c)!
    const rowOf = (cellId: string): { text: string | null; style: string } => {
      const r = db.prepare('SELECT text_value, style_json FROM figure_cells WHERE id = ?').get(cellId) as { text_value: string | null; style_json: string }
      return { text: r.text_value, style: r.style_json }
    }
    const rangesOf = (cellId: string) => parseCellStyle(rowOf(cellId).style).styleRanges
    const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

    // an old row has no key and no ranges
    assert(rangesOf(at(0, 1).id).length === 0 && !rowOf(at(0, 1).id).style.includes('styleRanges'), 'old rows have no styleRanges')

    // --- the text commit writes text + ranges together ---
    const a = at(0, 1).id
    updateCellText(db, a, 'red bold!', '[]', RANGES_JSON)
    assert(rowOf(a).text === 'red bold!' && same(rangesOf(a), RANGES), `commit stores the text and the style ranges: ${rowOf(a).style}`)
    undo(db)
    assert(rowOf(a).text === null && rangesOf(a).length === 0, 'ONE undo reverts the text AND its ranges together')
    redo(db)
    assert(rowOf(a).text === 'red bold!' && same(rangesOf(a), RANGES), 'redo restores both')
    // an edit that changes only the ranges is one undo step too
    const NEW = JSON.stringify([{ start: 0, end: 3, color: '#0000ff' }])
    updateCellText(db, a, 'red bold!', '[]', NEW)
    assert(rangesOf(a)[0].color === '#0000ff', 'a ranges-only change is written')
    undo(db)
    assert(rangesOf(a)[0].color === '#ff0000', 'and undone in one step')
    // empty ranges remove the key; so does empty text
    updateCellText(db, a, 'red bold!', '[]', '[]')
    assert(!rowOf(a).style.includes('styleRanges'), 'no ranges stores no key')
    undo(db)
    assert(same(rangesOf(a), RANGES), 'undo restores them')

    // --- whole-cell change with ranges: per-cell patches clear the property, one undo ---
    applyCellStylePatches(db, [{ cellId: a, patchJson: JSON.stringify({ color: '#00aa00', styleRanges: [{ start: 4, end: 7, bold: true, underline: true }] }) }])
    assert(parseCellStyle(rowOf(a).style).color === '#00aa00' && same(rangesOf(a), [{ start: 4, end: 7, bold: true, underline: true }]), 'whole-cell colour + the range list cleared of colour, in one write')
    applyCellStylePatches(db, [{ cellId: a, patchJson: JSON.stringify({ fontWeight: 'bold', styleRanges: null }) }])
    assert(rangesOf(a).length === 0 && !rowOf(a).style.includes('styleRanges'), 'a null patch removes the list (the cell is uniform)')
    undo(db)
    undo(db)
    assert(same(rangesOf(a), RANGES) && parseCellStyle(rowOf(a).style).color === '#000000', 'both whole-cell edits undone')

    // --- range copy/paste carries text and ranges together ---
    ;({ rows, cells } = load())
    const source = rowOf(a)
    const clipboard: CellClipboard = {
      width: 1,
      height: 1,
      cells: [{ relativeRow: 0, relativeColumn: 0, columnSpan: 1, rowSpan: 1, contentType: 'text', textValue: source.text, cropAnnotationId: null, cropFrameJson: null, frameHeightPx: null, styleJson: source.style, bracketValue: null, cellShapeType: null, cellShapeColor: null }],
      rowHeightOverrides: [null]
    }
    pasteRange(db, created.id, 5, 4, clipboard)
    ;({ rows, cells } = load())
    const pasted = at(5, 4).id
    assert(rowOf(pasted).text === 'red bold!' && same(rangesOf(pasted), RANGES), 'paste carries the text and its ranges')

    // --- Duplicate figure carries them ---
    const copy = createPanelFromSource(db, { sourceId: created.id, parentId: null, title: 'Copy', notes: '', tagNames: [], asTemplate: false, stripImages: false })
    const copied = getPanelWithContents(db, copy.id)!.cells.filter((c) => c.text_value === 'red bold!')
    assert(copied.length >= 1 && copied.every((c) => same(parseCellStyle(c.style_json).styleRanges, RANGES)), 'Duplicate carries text and ranges together')

    // --- Fill series: a verbatim copy keeps the ranges; a changed text drops them ---
    ;({ rows, cells } = load())
    const numeric = at(1, 1).id
    updateCellText(db, numeric, 'Lane 9', '[]', JSON.stringify([{ start: 0, end: 4, color: '#ff0000' }]))
    fillRange(db, { panelId: created.id, sourceCellIds: [numeric], perpendicular: false, axis: 'row', rangeStart: 2, rangeEnd: 2, forceVerbatimCopy: true })
    ;({ rows, cells } = load())
    const verbatim = cells.find((c) => c.row_id === rows[2].id && c.column_start === 1)!
    assert(verbatim.text_value === 'Lane 9' && rangesOf(verbatim.id).length === 1, 'a verbatim fill keeps the ranges (the text is unchanged)')
    fillRange(db, { panelId: created.id, sourceCellIds: [numeric], perpendicular: false, axis: 'row', rangeStart: 3, rangeEnd: 3, forceVerbatimCopy: false })
    ;({ rows, cells } = load())
    const series = cells.find((c) => c.row_id === rows[3].id && c.column_start === 1)!
    assert(series.text_value !== 'Lane 9' && rangesOf(series.id).length === 0, `a series fill writes new text, so its ranges are dropped (${series.text_value}, ${rowOf(series.id).style})`)

    // --- clearing content drops them; Clear formatting removes them ---
    clearCellContent(db, [pasted])
    assert(rowOf(pasted).text === null && rangesOf(pasted).length === 0, 'clearing a cell drops its ranges')
    clearCellFormatting(db, [a])
    assert(rowOf(a).text === 'red bold!' && rangesOf(a).length === 0 && rowOf(a).style === '{}', 'Clear formatting removes ranges, keeps the text')
    undo(db)
    assert(same(rangesOf(a), RANGES), 'and undo restores them')

    // --- lock rules, as every other style / text edit ---
    assert(lockFigurePanel(db, created.id).ok, 'lock')
    let blocked = 0
    try {
      updateCellText(db, a, 'changed', '[]', '[]')
    } catch {
      blocked++
    }
    try {
      applyCellStylePatches(db, [{ cellId: a, patchJson: JSON.stringify({ styleRanges: null }) }])
    } catch {
      blocked++
    }
    assert(blocked === 2 && rowOf(a).text === 'red bold!' && same(rangesOf(a), RANGES), 'a locked panel refuses both the text commit and the style edit')
    assert(unlockFigurePanel(db, created.id).ok, 'unlock')

    console.log('verify-style-ranges-db: all checks passed')
  } finally {
    db.close()
    rmSync(root, { recursive: true, force: true })
  }
}

void app.whenReady().then(run).then(
  () => app.quit(),
  (error) => {
    console.error(error)
    app.exit(1)
  }
)
