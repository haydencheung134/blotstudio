// Prompt 105 (§10.7.12 rev 221) — drawing a Trend Shape across a cell range at the database level: ONE undo step over mixed content
// (text, a crop cell, an existing shape, an inner merge), undo restores everything exactly, whole-merge growth, single cell, lock,
// out-of-grid. Runs under Electron.
import { app } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createBlankPanel, fillRangeWithCellShape, getPanelWithContents, lockFigurePanel, mergeCells, unlockFigurePanel, updateCellShape } from '../src/main/db/figurePanelRepository'
import { redo, undo } from '../src/main/db/mutate'
import type { FigureCellRow, FigureRowRow } from '../src/shared/figurePanelTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

function run(): void {
  const root = mkdtempSync(join(tmpdir(), 'bs-trenddraw-'))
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
    const refresh = (): void => {
      ;({ rows, cells } = load())
    }
    const baseline = (): number => (db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM history').get() as { n: number }).n
    const stepsSince = (id: number): number => (db.prepare('SELECT COUNT(DISTINCT command_seq) AS n FROM history WHERE id > ?').get(id) as { n: number }).n
    // Everything the draw can touch, in a stable order, so "undo restores exactly" is a plain string comparison.
    const snapshot = (): string => {
      const cellRows = db
        .prepare('SELECT fc.* FROM figure_cells fc JOIN figure_rows fr ON fr.id = fc.row_id WHERE fr.panel_id = ? ORDER BY fr.row_order, fc.column_start, fc.id')
        .all(created.id)
      const groups = db.prepare('SELECT * FROM cell_groups WHERE panel_id = ? ORDER BY id').all(created.id)
      return JSON.stringify({ cellRows, groups })
    }
    const group = (cellId: string): unknown => db.prepare('SELECT * FROM cell_groups WHERE primary_cell_id = ?').get(cellId)
    const groupCount = (): number => (db.prepare('SELECT COUNT(*) AS n FROM cell_groups WHERE panel_id = ?').get(created.id) as { n: number }).n

    // ---------- the library: a text cell, a "crop" cell, an existing shape, an inner merge ----------
    assert(rows.length >= 4, `the blank panel has enough rows: ${rows.length}`)
    db.prepare("UPDATE figure_cells SET content_type = 'text', text_value = 'Lane 1' WHERE id = ?").run(at(1, 1).id)
    db.prepare("UPDATE figure_cells SET content_type = 'crop', crop_frame_json = '{}', frame_height_px = 40 WHERE id = ?").run(at(1, 2).id)
    updateCellShape(db, at(2, 1).id, 'triangleAscending', '#112233')
    assert(mergeCells(db, created.id, [at(2, 2).id, at(2, 3).id]).ok, 'an inner merge (row 2, columns 2-3)')
    db.prepare("UPDATE figure_cells SET content_type = 'text', text_value = 'merged text' WHERE id = ?").run(at(2, 2).id)
    refresh()
    assert(groupCount() === 1, 'one merge to begin with')

    // ---------- draw over mixed content: ONE undo step ----------
    const before = snapshot()
    let mark = baseline()
    const result = fillRangeWithCellShape(db, created.id, { r0: 1, r1: 2, c0: 1, c1: 3 }, 'arrowRight', '#ff0000')
    assert(result.ok, 'the draw is accepted')
    assert(stepsSince(mark) === 1, `ONE undo step for the whole draw (got ${stepsSince(mark)})`)
    refresh()
    const primary = at(1, 1)
    assert(primary.column_span === 3 && primary.row_span === 2 && primary.cell_group_id !== null, `the range became ONE merged cell spanning 3 x 2: ${primary.column_span} x ${primary.row_span}`)
    assert(primary.cell_shape_type === 'arrowRight' && primary.cell_shape_color === '#ff0000', 'the primary holds the shape and the swatch colour')
    assert(primary.content_type === 'empty' && primary.text_value === null, 'the primary\'s own text was overwritten')
    const slots = cells.filter((c) => [1, 2].includes(rows.findIndex((r) => r.id === c.row_id)) && c.column_start >= 1 && c.column_start <= 3)
    assert(slots.length === 6, 'six physical cells in the box')
    for (const c of slots) {
      assert(c.content_type === 'empty' && c.text_value === null && c.crop_frame_json === null && c.frame_height_px === null, `cell ${c.id}: content cleared`)
      assert(c.cell_group_id === primary.cell_group_id, 'every cell of the box belongs to the NEW merge')
      if (c.id !== primary.id) assert(c.cell_shape_type === null && c.column_span === 1 && c.row_span === 1, 'non-primary cells: no shape, span 1')
    }
    assert(groupCount() === 1 && (group(primary.id) as { id: string }).id === primary.cell_group_id, 'the inner merge was dissolved: exactly one merge, the new one')
    const after = snapshot()
    assert(after !== before, 'the draw changed the panel')
    undo(db)
    assert(snapshot() === before, 'ONE undo restores every cell, shape, text and the inner merge exactly')
    redo(db)
    assert(snapshot() === after, 'redo repeats the draw exactly')
    undo(db)
    assert(snapshot() === before, 'and undo again')

    // ---------- a range that only partly touches the inner merge is grown to the whole block ----------
    refresh()
    mark = baseline()
    assert(fillRangeWithCellShape(db, created.id, { r0: 2, r1: 3, c0: 3, c1: 4 }, 'triangleDescending', '#00ff00').ok, 'a range cutting through the merge')
    refresh()
    const grown = at(2, 2)
    assert(grown.column_span === 3 && grown.row_span === 2 && grown.cell_shape_type === 'triangleDescending', `the box grew to the whole merge (columns 2-4, rows 2-3): ${grown.column_span} x ${grown.row_span}`)
    assert(stepsSince(mark) === 1 && groupCount() === 1, 'one step, one merge')
    undo(db)
    assert(snapshot() === before, 'undo restores it')

    // ---------- an empty range, any direction of drawing: the same box ----------
    refresh()
    mark = baseline()
    assert(fillRangeWithCellShape(db, created.id, { r0: 3, r1: 3, c0: 4, c1: 6 }, 'lineGradientLeftSolid', '#0000ff').ok, 'an empty range')
    refresh()
    assert(at(3, 4).column_span === 3 && at(3, 4).row_span === 1 && at(3, 4).cell_shape_type === 'lineGradientLeftSolid', 'merged across the range and filled')
    assert(stepsSince(mark) === 1, 'ONE undo step')
    undo(db)
    assert(snapshot() === before, 'undo')

    // ---------- a single-cell box: the shape only, content untouched, no merge ----------
    refresh()
    mark = baseline()
    assert(fillRangeWithCellShape(db, created.id, { r0: 1, r1: 1, c0: 1, c1: 1 }, 'arrowLeft', '#abcdef').ok, 'a single cell')
    refresh()
    assert(at(1, 1).cell_shape_type === 'arrowLeft' && at(1, 1).text_value === 'Lane 1' && at(1, 1).column_span === 1 && at(1, 1).cell_group_id === null, 'only the shape was set: text kept, no merge')
    assert(stepsSince(mark) === 1, 'one step')
    undo(db)
    assert(snapshot() === before, 'undo')

    // ---------- out of the grid ----------
    const bad = fillRangeWithCellShape(db, created.id, { r0: 0, r1: rows.length + 5, c0: 0, c1: 2 }, 'arrowLeft', '#000000')
    assert(!bad.ok && snapshot() === before, 'a range outside the grid is refused and changes nothing')

    // ---------- a locked figure refuses it, as it refuses a merge ----------
    assert(lockFigurePanel(db, created.id).ok, 'lock')
    let refused = false
    try {
      fillRangeWithCellShape(db, created.id, { r0: 3, r1: 3, c0: 4, c1: 6 }, 'arrowLeft', '#000000')
    } catch {
      refused = true
    }
    assert(refused, 'a locked figure refuses the draw')
    assert(unlockFigurePanel(db, created.id).ok, 'unlock')
    refresh()
    assert(snapshot().includes('"text_value":"Lane 1"'), 'nothing changed while locked')

    console.log('verify-trend-shape-draw-db: all checks passed')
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
