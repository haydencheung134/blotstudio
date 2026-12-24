// A figure grid slot that no drawn cell covers can never be clicked or selected (user report 2026-12-17: one cell of a real figure, row H
// column 16, did nothing on click). Opening the figure (figurePanels:get) now mends such slots in the stored figure: mendUnclickableSlots.
// Checks, on a 3-row figure: a sound grid is left alone (no write); a slot with no cell gets an empty cell; a cell hidden by a merge whose main
// cell does not cover it is freed; afterwards every slot is covered by exactly one drawn cell; nothing enters the undo history; a locked
// figure is left as it is. Runs under Electron like the other DB-backed verify scripts.
import { app } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createBlankPanel, getPanelWithContents, mendUnclickableSlots, mergeCells, removeRows } from '../src/main/db/figurePanelRepository'
import { currentCommandSeq } from '../src/main/db/mutate'
import { checkGridInvariants, repairGridForDrawing } from '../src/shared/figureGridInvariants'
import { cellAt, isLayoutVisible } from '../src/shared/figureLayout'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

function run(): void {
  const root = mkdtempSync(join(tmpdir(), 'bs-dead-slot-'))
  const db = openOrCreateProjectDatabase(root)
  db.pragma('synchronous = OFF')
  try {
    const { id: panelId } = createBlankPanel(db, { parentId: null, title: 'Dead slot', numLanes: 3, notes: '', tagNames: [] })
    db.prepare('UPDATE figure_cells SET column_span = 1, cell_group_id = NULL WHERE cell_group_id IN (SELECT id FROM cell_groups WHERE panel_id = ?)').run(panelId)
    db.prepare('DELETE FROM cell_groups WHERE panel_id = ?').run(panelId)
    const initial = getPanelWithContents(db, panelId)!
    assert(removeRows(db, panelId, initial.rows.slice(3).map((r) => r.id)).ok, 'trim to 3 rows')
    const load = () => getPanelWithContents(db, panelId)!
    const columns = load().panel.column_count
    assert(columns >= 4, `a figure of at least 4 columns (got ${columns})`)

    // What the editor does on a click: the drawn cell at the slot (as FigureGridCanvas's cellAt finds it after the draw repair).
    const clickable = (r: number, c: number): boolean => {
      const drawn = repairGridForDrawing(load()).contents
      const groups = new Map(drawn.groups.map((g) => [g.id, g]))
      const rowIndex = new Map(drawn.rows.map((row, i) => [row.id, i]))
      const visible = drawn.cells.filter((cell) => isLayoutVisible(cell, groups))
      return cellAt(r, c, visible, (cell) => rowIndex.get(cell.row_id) ?? -1) !== null
    }
    const everySlotClickable = (): string[] => {
      const out: string[] = []
      for (let r = 0; r < load().rows.length; r++) for (let c = 0; c < columns; c++) if (!clickable(r, c)) out.push(`${r}:${c}`)
      return out
    }

    // 1. a sound grid: nothing to mend, nothing written
    assert(mendUnclickableSlots(db, panelId).length === 0, 'a sound grid has nothing to mend')
    assert(everySlotClickable().length === 0, 'every slot of a sound grid is clickable')

    // 2. a slot with no cell (row 3, column 2)
    const rows = load().rows
    const victim = load().cells.find((c) => c.row_id === rows[2].id && c.column_start === 2)!
    db.prepare('DELETE FROM figure_cells WHERE id = ?').run(victim.id)
    assert(!clickable(2, 2), 'the hole is not clickable before the mend')
    const filled = mendUnclickableSlots(db, panelId)
    assert(filled.length === 1 && filled[0].includes('row 3, column 3') && filled[0].includes('empty cell added'), `the hole is filled (${filled.join('; ')})`)
    assert(clickable(2, 2), 'the filled slot is clickable')

    // 3. a cell hidden by a merge whose main cell does not cover it: merge row 1 columns 2-3, then point row 2 column 3's cell at that merge
    const r0 = load().cells.filter((c) => c.row_id === rows[0].id && (c.column_start === 1 || c.column_start === 2)).map((c) => c.id)
    assert(mergeCells(db, panelId, r0).ok, 'merge row 1, columns 2-3')
    const group = load().groups[0]
    const stray = load().cells.find((c) => c.row_id === rows[1].id && c.column_start === 2)!
    db.prepare('UPDATE figure_cells SET cell_group_id = ? WHERE id = ?').run(group.id, stray.id)
    assert(!clickable(1, 2), 'the stray merge member is not clickable before the mend')
    const seqBefore = currentCommandSeq(db)
    const freed = mendUnclickableSlots(db, panelId)
    assert(freed.length === 1 && freed[0].includes('row 2, column 3') && freed[0].includes('freed'), `the stray cell is freed (${freed.join('; ')})`)
    assert(clickable(1, 2), 'the freed cell is clickable')
    assert(load().cells.find((c) => c.id === stray.id)?.cell_group_id === null, 'the freed cell keeps its id and leaves the merge')
    assert(load().groups.length === 1 && load().groups[0].id === group.id, 'the real merge stays')
    assert(currentCommandSeq(db) === seqBefore, 'the mend writes no undo step')

    // 4. the whole grid afterwards
    assert(everySlotClickable().length === 0, `every slot is clickable after the mends (dead: ${everySlotClickable().join(', ')})`)
    const problems = checkGridInvariants(load())
    assert(problems.length === 0, `the grid keeps the merge invariants: ${problems.join('; ')}`)
    assert(mendUnclickableSlots(db, panelId).length === 0, 'a second open mends nothing')

    // 5. a locked figure is left as it is
    const hole = load().cells.find((c) => c.row_id === rows[2].id && c.column_start === 0)!
    db.prepare('DELETE FROM figure_cells WHERE id = ?').run(hole.id)
    db.prepare("UPDATE figure_panels SET locked_at = '2026-12-17T00:00:00.000Z' WHERE id = ?").run(panelId)
    assert(mendUnclickableSlots(db, panelId).length === 0, 'a locked figure is not mended')
    assert(!clickable(2, 0), 'the locked figure keeps its hole')
    console.log('verify-dead-slot-mend-db: all checks passed')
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
