import { app } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createBlankPanel, getPanelWithContents, mergeCells, removeRows } from '../src/main/db/figurePanelRepository'
import { redo, undo } from '../src/main/db/mutate'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

function createPanel(db: ReturnType<typeof openOrCreateProjectDatabase>, title: string): string {
  return createBlankPanel(db, { parentId: null, title, numLanes: 1, notes: '', tagNames: [] }).id
}

function rowIds(db: ReturnType<typeof openOrCreateProjectDatabase>, panelId: string): string[] {
  return (db.prepare('SELECT id FROM figure_rows WHERE panel_id = ? ORDER BY row_order').all(panelId) as Array<{ id: string }>).map((row) => row.id)
}

function assertDenseRows(db: ReturnType<typeof openOrCreateProjectDatabase>, panelId: string, expectedCount: number): void {
  const rows = db.prepare('SELECT row_order FROM figure_rows WHERE panel_id = ? ORDER BY row_order').all(panelId) as Array<{ row_order: number }>
  assert(rows.length === expectedCount, `expected ${expectedCount} rows, got ${rows.length}`)
  assert(rows.every((row, index) => row.row_order === index), 'surviving row_order values are not dense')
}

async function run(): Promise<void> {
  const projectRoot = mkdtempSync(join(tmpdir(), 'blotstudio-p44-'))
  let db: ReturnType<typeof openOrCreateProjectDatabase> | null = null
  try {
    db = openOrCreateProjectDatabase(projectRoot)
    if (db === null) throw new Error('database did not open')

    const panelId = createPanel(db, 'multi-remove')
    const originalRows = rowIds(db, panelId)
    const historyBefore = db.prepare('SELECT MAX(command_seq) AS seq FROM history').get() as { seq: number | null }
    assert(removeRows(db, panelId, [originalRows[1], originalRows[3], originalRows[1], 'stale-row']).ok, 'non-adjacent removal failed')
    assertDenseRows(db, panelId, 3)
    const historyAfter = db.prepare('SELECT MAX(command_seq) AS seq FROM history').get() as { seq: number | null }
    assert(historyAfter.seq === (historyBefore.seq ?? 0) + 1, 'duplicate/stale ids did not produce exactly one history command')
    undo(db)
    assertDenseRows(db, panelId, 5)
    assert(rowIds(db, panelId).join(',') === originalRows.join(','), 'undo did not restore every removed row in order')
    redo(db)
    assertDenseRows(db, panelId, 3)

    const mergePanelId = createPanel(db, 'vertical-merge')
    const mergeRows = rowIds(db, mergePanelId)
    const mergeCellsByRow = mergeRows.slice(0, 2).map((rowId) => {
      const cell = db!.prepare('SELECT id FROM figure_cells WHERE row_id = ? AND column_start = 1').get(rowId) as { id: string }
      return cell.id
    })
    assert(mergeCells(db, mergePanelId, mergeCellsByRow).ok, 'vertical merge setup failed')
    // Prompt 222 (MG-2): deleting ONE row of a merge spanning two rows is now done the Excel way (was refused): the merge loses that row, and a
    // merge down to one cell becomes a plain cell. One undo step brings the row and the merge back.
    const groupCount = (): number => (db!.prepare('SELECT COUNT(*) AS count FROM cell_groups WHERE panel_id = ?').get(mergePanelId) as { count: number }).count
    const partial = removeRows(db, mergePanelId, [mergeRows[0]])
    assert(partial.ok, 'partial vertical merge removal (Excel-like) was refused')
    assertDenseRows(db, mergePanelId, 4)
    assert(groupCount() === 0, 'a merge down to one cell became a plain cell')
    undo(db)
    assertDenseRows(db, mergePanelId, 5)
    assert(groupCount() === 1, 'undo restored the merge')

    assert(removeRows(db, mergePanelId, [mergeRows[0], mergeRows[1]]).ok, 'complete vertical merge removal failed')
    assertDenseRows(db, mergePanelId, 3)
    assert((db.prepare('SELECT COUNT(*) AS count FROM cell_groups WHERE panel_id = ?').get(mergePanelId) as { count: number }).count === 0, 'removed merge group survived')
    undo(db)
    const restored = getPanelWithContents(db, mergePanelId)
    assert(restored?.rows.length === 5 && restored.groups.length === 1, 'undo did not restore the complete vertical merge')
    redo(db)
    assertDenseRows(db, mergePanelId, 3)

    const emptyHistoryCount = (db.prepare('SELECT COUNT(*) AS count FROM history').get() as { count: number }).count
    assert(removeRows(db, mergePanelId, ['missing-row']).ok, 'stale-only removal should be a no-op')
    assert((db.prepare('SELECT COUNT(*) AS count FROM history').get() as { count: number }).count === emptyHistoryCount, 'stale-only removal wrote history')
    console.log('P4.4 multi-row removal regression passed')
  } finally {
    db?.close()
    rmSync(projectRoot, { recursive: true, force: true })
  }
}

void app.whenReady().then(run).then(() => app.quit(), (error) => {
  console.error(error)
  app.exit(1)
})
