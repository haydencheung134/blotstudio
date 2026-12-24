// §10.7.10 (rev 205) — cell fill colour at the DB level: patch / clear, merged primary cell, lock rules, Clear formatting,
// range copy/paste, Fill series, Duplicate figure, and undo/redo (one step per selection). Runs under Electron.
import { app } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import {
  applyCellStylePatch,
  clearCellFormatting,
  createBlankPanel,
  createPanelFromSource,
  fillRange,
  getPanelWithContents,
  lockFigurePanel,
  mergeCells,
  pasteRange,
  unlockFigurePanel
} from '../src/main/db/figurePanelRepository'
import { redo, undo } from '../src/main/db/mutate'
import { cellFillRects } from '../src/shared/figureFill'
import { computeLayout } from '../src/shared/figureLayout'
import { parseCellStyle } from '../src/shared/figureCellStyle'
import type { CellClipboard, FigureCellRow, FigureRowRow } from '../src/shared/figurePanelTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

function run(): void {
  const root = mkdtempSync(join(tmpdir(), 'bs-fill-'))
  const db = openOrCreateProjectDatabase(root)
  try {
    const created = createBlankPanel(db, { parentId: null, title: 'T', numLanes: 8, notes: '', tagNames: [] })
    // §10.4.2: a new Blank figure now starts with its middle row's lanes merged; these fixtures predate that and build their own merges, so start from the plain grid.
    db.prepare('UPDATE figure_cells SET column_span = 1, cell_group_id = NULL WHERE cell_group_id IN (SELECT id FROM cell_groups WHERE panel_id = ?)').run(created.id)
    db.prepare('DELETE FROM cell_groups WHERE panel_id = ?').run(created.id)
    const load = (): { rows: FigureRowRow[]; cells: FigureCellRow[] } => {
      const c = getPanelWithContents(db, created.id)!
      return { rows: c.rows, cells: c.cells }
    }
    let { rows, cells } = load()
    const at = (r: number, c: number): FigureCellRow => cells.find((cell) => cell.row_id === rows[r].id && cell.column_start === c)!
    const styleJsonOf = (cellId: string): string => (db.prepare('SELECT style_json FROM figure_cells WHERE id = ?').get(cellId) as { style_json: string }).style_json
    const fillOf = (cellId: string): string | null => parseCellStyle(styleJsonOf(cellId)).fillColor

    // an old row (no key) is transparent, never an implied white
    assert(fillOf(at(0, 1).id) === null, 'a cell that was never filled has fillColor null')
    assert(parseCellStyle('{}').fillColor === null && parseCellStyle('{"fontWeight":"bold","background":null}').fillColor === null, 'old style_json rows are unaffected')

    // --- patch: every selected cell, ONE undo step; the other style fields stay ---
    const a = at(0, 1).id
    const b = at(0, 2).id
    db.prepare('UPDATE figure_cells SET style_json = ? WHERE id = ?').run('{"wrap":false,"fontWeight":"bold","color":"#ff0000"}', a)
    applyCellStylePatch(db, [a, b], JSON.stringify({ fillColor: '#ffeeaa' }))
    assert(fillOf(a) === '#ffeeaa' && fillOf(b) === '#ffeeaa', 'the fill is written to every selected cell')
    const keep = parseCellStyle(styleJsonOf(a))
    assert(keep.fontWeight === 'bold' && keep.color === '#ff0000', 'other style fields are untouched')
    undo(db)
    assert(fillOf(a) === null && fillOf(b) === null, 'ONE undo reverts the whole selection')
    redo(db)
    assert(fillOf(a) === '#ffeeaa' && fillOf(b) === '#ffeeaa', 'redo restores it')

    // --- No fill: a JSON null removes the key ---
    applyCellStylePatch(db, [a], JSON.stringify({ fillColor: null }))
    assert(fillOf(a) === null && !styleJsonOf(a).includes('fillColor'), `No fill removes the stored key: ${styleJsonOf(a)}`)
    undo(db)
    assert(fillOf(a) === '#ffeeaa', 'undo of No fill restores the colour')

    // --- merged cell: the primary cell's fill covers the whole merged rectangle ---
    ;({ rows, cells } = load())
    assert(mergeCells(db, created.id, [at(1, 1).id, at(1, 2).id, at(2, 1).id, at(2, 2).id]).ok, 'merge 2x2')
    ;({ rows, cells } = load())
    const primary = cells.find((c) => c.row_id === rows[1].id && c.column_start === 1)!
    applyCellStylePatch(db, [primary.id], JSON.stringify({ fillColor: '#aaccff' }))
    {
      const c = getPanelWithContents(db, created.id)!
      const groups = new Map(c.groups.map((g) => [g.id, g]))
      const byRow = new Map(c.rows.map((r) => [r.id, c.cells.filter((cell) => cell.row_id === r.id)]))
      const layout = computeLayout(c.panel, c.rows, byRow, groups, { measureLineWidth: (text: string) => text.length * 6 })
      const rects = cellFillRects(c.rows, byRow, groups, layout).filter((f) => f.color === '#aaccff')
      assert(rects.length === 1, 'a merge produces exactly ONE fill rectangle (its primary cell)')
      const expectedW = layout.columnX[3] - layout.columnX[1] - layout.columnSpacing
      const expectedH = layout.rowY[3] - layout.rowY[1]
      assert(Math.abs(rects[0].rect.width - expectedW) < 1e-6 && Math.abs(rects[0].rect.height - expectedH) < 1e-6, `the fill spans the whole merged rectangle: ${JSON.stringify(rects[0].rect)}`)
    }

    // --- lock rules, as every other style edit ---
    assert(lockFigurePanel(db, created.id).ok, 'lock')
    let blocked = false
    try {
      applyCellStylePatch(db, [a], JSON.stringify({ fillColor: '#000000' }))
    } catch {
      blocked = true
    }
    assert(blocked && fillOf(a) === '#ffeeaa', 'a locked panel refuses a fill edit')
    assert(unlockFigurePanel(db, created.id).ok, 'unlock')

    // --- range copy/paste carries the fill ---
    ;({ rows, cells } = load())
    const clipboard: CellClipboard = {
      width: 1,
      height: 1,
      cells: [
        {
          relativeRow: 0,
          relativeColumn: 0,
          columnSpan: 1,
          rowSpan: 1,
          contentType: 'empty',
          textValue: null,
          cropAnnotationId: null,
          cropFrameJson: null,
          frameHeightPx: null,
          styleJson: styleJsonOf(a),
          bracketValue: null,
          cellShapeType: null,
          cellShapeColor: null
        }
      ],
      rowHeightOverrides: [null]
    }
    pasteRange(db, created.id, 5, 4, clipboard)
    ;({ rows, cells } = load())
    assert(fillOf(at(5, 4).id) === '#ffeeaa', 'range paste carries the fill')

    // --- Duplicate figure carries it ---
    assert(fillOf(primary.id) === '#aaccff', `the merged primary still has its fill before duplicating: ${styleJsonOf(primary.id)}`)
    const copy = createPanelFromSource(db, { sourceId: created.id, parentId: null, title: 'Copy', notes: '', tagNames: [], asTemplate: false, stripImages: false })
    const copyCells = getPanelWithContents(db, copy.id)!.cells
    assert(copyCells.some((c) => fillOf(c.id) === '#ffeeaa') && copyCells.some((c) => fillOf(c.id) === '#aaccff'), `Duplicate figure carries every fill: ${copyCells.length} cells, fills ${[...new Set(copyCells.map((c) => fillOf(c.id)))]}`)

    // --- Fill series carries it ---
    fillRange(db, { panelId: created.id, sourceCellIds: [a], perpendicular: false, axis: 'row', rangeStart: 1, rangeEnd: 1, forceVerbatimCopy: true })
    ;({ rows, cells } = load())
    const carried = cells.filter((c) => c.row_id === rows[0].id && c.column_start > 1 && fillOf(c.id) === '#ffeeaa')
    assert(carried.length >= 1, 'Fill series copies the fill to the filled cells')

    // --- Clear formatting resets it ---
    clearCellFormatting(db, [a])
    assert(fillOf(a) === null, 'Clear formatting resets the fill')
    undo(db)
    assert(fillOf(a) === '#ffeeaa', 'undo of Clear formatting restores it')

    console.log('verify-cell-fill-db: all checks passed')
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
