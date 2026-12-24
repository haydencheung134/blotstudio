// Prompt 222 (MG-2, MG-3, MG-4): rows and columns through merged cells the Excel way, range copy / paste with whole and partial merges, and the
// `Split these cells` choice, through the real repositories. After EVERY step the grid keeps its rules (checkGridInvariants), every edit is ONE
// undo step, and one undo restores the stored grid exactly. Runs under Electron like the other DB-backed verify scripts.
import { app } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createBlankPanel, deleteColumn, getPanelWithContents, insertColumn, insertRow, mergeCells, pasteRange, removeRows, reorderColumn, reorderRow, splitCells } from '../src/main/db/figurePanelRepository'
import { loadGridSnapshot } from '../src/main/db/figureGridModel'
import { currentCommandSeq, undo } from '../src/main/db/mutate'
import { buildCellClipboard } from '../src/shared/figureLayout'
import { checkGridInvariants } from '../src/shared/figureGridInvariants'
import type { FigureCellRow } from '../src/shared/figurePanelTypes'

let checks = 0
function assert(condition: unknown, message: string): asserts condition {
  checks++
  if (!condition) throw new Error(`FAIL: ${message}`)
}

function run(): void {
  const root = mkdtempSync(join(tmpdir(), 'bs-merge-edit-'))
  const db = openOrCreateProjectDatabase(root)
  try {
    // A 4-row x 6-column figure with text in every cell: `A1`..`D6` (row letter, column number).
    const fresh = (title: string): string => {
      const id = createBlankPanel(db, { parentId: null, title, numLanes: 4, notes: '', tagNames: [] }).id
      db.prepare('UPDATE figure_cells SET column_span = 1, cell_group_id = NULL WHERE cell_group_id IN (SELECT id FROM cell_groups WHERE panel_id = ?)').run(id)
      db.prepare('DELETE FROM cell_groups WHERE panel_id = ?').run(id)
      const c = getPanelWithContents(db, id)!
      removeRows(db, id, [c.rows[4].id])
      const d = getPanelWithContents(db, id)!
      d.rows.forEach((row, r) => {
        for (const cell of d.cells.filter((x) => x.row_id === row.id)) db.prepare("UPDATE figure_cells SET content_type = 'text', text_value = ? WHERE id = ?").run(`${'ABCD'[r]}${cell.column_start + 1}`, cell.id)
      })
      return id
    }
    let panelId = ''
    const grid = () => loadGridSnapshot(db, panelId)
    const sound = (label: string): void => {
      const problems = checkGridInvariants(grid())
      assert(problems.length === 0, `${label}: the grid keeps its rules (${problems.join('; ')})`)
    }
    const at = (r: number, c: number): FigureCellRow | undefined => {
      const g = grid()
      return g.cells.find((x) => x.row_id === g.rows[r]?.id && x.column_start === c)
    }
    const ids = (r0: number, r1: number, c0: number, c1: number): string[] => {
      const out: string[] = []
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) out.push(at(r, c)!.id)
      return out
    }
    // The drawn cell covering slot (r, c): text, and its spans.
    const drawnAt = (r: number, c: number): { text: string | null; cs: number; rs: number } | null => {
      const g = grid()
      const groups = new Map(g.groups.map((x) => [x.id, x]))
      const rowIndex = new Map(g.rows.map((x, i) => [x.id, i]))
      for (const cell of g.cells) {
        if (cell.cell_group_id && groups.get(cell.cell_group_id)?.primary_cell_id !== cell.id) continue
        const r0 = rowIndex.get(cell.row_id)!
        if (r >= r0 && r < r0 + cell.row_span && c >= cell.column_start && c < cell.column_start + cell.column_span) return { text: cell.text_value, cs: cell.column_span, rs: cell.row_span }
      }
      return null
    }
    const stored = (): string => {
      const g = grid()
      const sortById = <T extends { id: string }>(list: T[]): T[] => [...list].sort((a, b) => a.id.localeCompare(b.id))
      return JSON.stringify([g.panel.column_count, g.panel.column_widths_json, sortById(g.rows), sortById(g.cells), sortById(g.groups)])
    }
    // runs one edit: it must be ONE undo step, keep the rules, and one undo must restore the stored grid exactly; then redoes nothing (re-runs it)
    const oneStep = (label: string, edit: () => unknown): unknown => {
      const before = stored()
      const seq = currentCommandSeq(db)
      const result = edit()
      assert(currentCommandSeq(db) === seq + 1, `${label}: one undo step`)
      sound(label)
      undo(db)
      assert(stored() === before, `${label}: one undo restores the grid exactly`)
      const again = edit()
      sound(`${label} (again)`)
      void result
      return again
    }
    const groupCount = (): number => grid().groups.length

    // ---------- MG-2: delete a column through a merge ----------
    panelId = fresh('Delete column')
    assert(mergeCells(db, panelId, ids(1, 1, 1, 3)).ok, 'merge B2:B4')
    assert(mergeCells(db, panelId, ids(2, 3, 2, 2)).ok, 'merge C3:D3 (one column, two rows)')
    sound('setup')
    // the column holds the merge's main cell: the next covered cell becomes main and keeps the content
    oneStep('delete column 2 (the main cell of B2:B4)', () => assert(deleteColumn(db, panelId, 1).ok, 'deleteColumn through a merge is no longer refused'))
    let d = drawnAt(1, 1)
    assert(d !== null && d.text === 'B2' && d.cs === 2, `the merge lost one column and kept its content (${JSON.stringify(d)})`)
    // the merge lying wholly in one column goes with it; the 2-wide merge shrinks to one cell = a plain cell
    oneStep('delete column 2 again (C3:D3 wholly in it; B2 merge loses its main column)', () => assert(deleteColumn(db, panelId, 1).ok, 'second delete'))
    d = drawnAt(1, 1)
    assert(d !== null && d.text === 'B2' && d.cs === 1, `a merge down to one cell is a plain cell with the content (${JSON.stringify(d)})`)
    assert(groupCount() === 0, 'no merge left')
    // the column holds a covered cell only
    panelId = fresh('Delete column 2')
    assert(mergeCells(db, panelId, ids(0, 1, 1, 3)).ok, 'merge A2:B4 (2 x 3)')
    oneStep('delete column 4 (covered cells only)', () => assert(deleteColumn(db, panelId, 3).ok, 'delete'))
    d = drawnAt(0, 1)
    assert(d !== null && d.text === 'A2' && d.cs === 2 && d.rs === 2, `2 x 3 merge became 2 x 2 (${JSON.stringify(d)})`)

    // ---------- MG-2: insert a column inside / at the edge of a merge ----------
    panelId = fresh('Insert column')
    assert(mergeCells(db, panelId, ids(1, 2, 1, 3)).ok, 'merge B2:C4 (2 x 3)')
    oneStep('insert column inside the merge', () => insertColumn(db, panelId, 2))
    d = drawnAt(1, 1)
    assert(d !== null && d.cs === 4 && d.rs === 2, `inside: the merge widened to 4 columns (${JSON.stringify(d)})`)
    assert(drawnAt(0, 2)?.text === null && drawnAt(3, 2)?.text === null, 'rows outside the merge got a new empty cell')
    oneStep('insert column at the merge\'s left edge', () => insertColumn(db, panelId, 1))
    d = drawnAt(1, 2)
    assert(d !== null && d.cs === 4 && d.text === 'B2', `at the edge: the merge kept its width and moved right (${JSON.stringify(d)})`)
    // the cause of the blank window: insert inside a merge, then Split, left an empty slot and two cells on one slot
    const group = grid().groups[0]
    splitCells(db, group.id)
    sound('insert inside a merge, then Split (the crash sequence)')
    assert(grid().cells.length === grid().rows.length * grid().panel.column_count, 'Split leaves exactly one cell per slot')

    // ---------- MG-2: rows ----------
    panelId = fresh('Rows')
    assert(mergeCells(db, panelId, ids(0, 2, 1, 2)).ok, 'merge A2:C3 (3 x 2)')
    oneStep('insert row inside the merge', () => insertRow(db, panelId, 1))
    assert(drawnAt(0, 1)?.rs === 4, `inside: the merge grew to 4 rows (${JSON.stringify(drawnAt(0, 1))})`)
    oneStep('insert row at the merge\'s top edge', () => insertRow(db, panelId, 0))
    assert(drawnAt(1, 1)?.rs === 4 && drawnAt(0, 1)?.rs === 1, 'at the edge: the merge kept its height')
    oneStep('delete the merge\'s main-cell row', () => assert(removeRows(db, panelId, [grid().rows[1].id]).ok, 'removeRows through a merge is no longer refused'))
    d = drawnAt(1, 1)
    assert(d !== null && d.text === 'A2' && d.rs === 3 && d.cs === 2, `the cell below became main with the content (${JSON.stringify(d)})`)

    // ---------- MG-3: copy / paste of ranges with merges ----------
    panelId = fresh('Paste')
    assert(mergeCells(db, panelId, ids(0, 0, 1, 2)).ok, 'merge A2:A3')
    assert(mergeCells(db, panelId, ids(0, 1, 4, 5)).ok, 'merge A5:B6 (2 x 2)')
    const contents = () => {
      const g = grid()
      return { rows: g.rows, cells: g.cells, groups: new Map(g.groups.map((x) => [x.id, x])) }
    }
    let c = contents()
    // a range whose edge cuts a merge grows to the whole merge (copy never cuts)
    const clip = buildCellClipboard({ r0: 0, r1: 0, c0: 0, c1: 4 }, c.rows, c.cells, c.groups)
    assert(clip.width === 6 && clip.height === 2, `copy grew to whole merges (${clip.width} x ${clip.height})`)
    assert(clip.cells.filter((s) => s.columnSpan > 1).length === 2, 'both merges are in the clipboard')
    // paste onto plain rows: merges arrive at the same offsets
    oneStep('paste the range on rows 3-4', () => assert(pasteRange(db, panelId, 2, 0, clip).ok, 'paste'))
    assert(drawnAt(2, 1)?.cs === 2 && drawnAt(2, 1)?.text === 'A2', 'the 1 x 2 merge arrived at the same offset')
    assert(drawnAt(2, 4)?.cs === 2 && drawnAt(2, 4)?.rs === 2 && drawnAt(2, 4)?.text === 'A5', 'the 2 x 2 merge arrived at the same offset')
    // pasting where a WHOLE merge lies inside the target range overwrites it
    oneStep('paste over rows 3-4 again (whole merges inside the target)', () => assert(pasteRange(db, panelId, 2, 0, clip).ok, 'paste over whole merges'))
    // a target that cuts a merge in part is refused, naming it; nothing is written
    c = contents()
    const small = buildCellClipboard({ r0: 3, r1: 3, c0: 0, c1: 0 }, c.rows, c.cells, c.groups)
    const seqBefore = currentCommandSeq(db)
    const beforeRefusal = stored()
    const smallWide = { ...small, width: 2, cells: [...small.cells, { ...small.cells[0], relativeColumn: 1 }] }
    const refused = pasteRange(db, panelId, 2, 0, smallWide)
    assert(!refused.ok && refused.mergeBlockers?.length === 1 && refused.mergeBlockers[0].cells === 'row C, columns 1-2', `a paste cutting a merge is refused and names it (${JSON.stringify(refused)})`)
    assert(currentCommandSeq(db) === seqBefore && stored() === beforeRefusal, 'a refused paste writes nothing')
    // MG-4: Split these cells = split exactly the blocking merges and paste, one undo step
    oneStep('paste with Split these cells', () => assert(pasteRange(db, panelId, 2, 0, smallWide, { splitBlockingMerges: true }).ok, 'paste after split'))
    assert(drawnAt(2, 2)?.cs === 1 && drawnAt(2, 4)?.cs === 2, 'only the blocking merge was split; the other merge stays')
    // DEFAULTED: one plain cell pasted onto a merged cell's main cell fills it and keeps the merge
    c = contents()
    const one = buildCellClipboard({ r0: 3, r1: 3, c0: 0, c1: 0 }, c.rows, c.cells, c.groups)
    oneStep('paste one cell onto a merged cell', () => assert(pasteRange(db, panelId, 2, 4, one).ok, 'paste one cell onto a merge'))
    assert(drawnAt(2, 4)?.cs === 2 && drawnAt(2, 4)?.rs === 2 && drawnAt(2, 4)?.text === one.cells[0].textValue, `the merge kept its size and took the text (${JSON.stringify(drawnAt(2, 4))})`)
    // a stale clipboard with overlapping snapshots never breaks the grid
    const bad = { width: 2, height: 1, cells: [{ ...one.cells[0], columnSpan: 3 }, { ...one.cells[0], relativeColumn: 1 }] }
    assert(pasteRange(db, panelId, 3, 0, bad).ok, 'a malformed clipboard pastes what it can')
    sound('paste of a malformed clipboard')

    // ---------- MG-4: moves that would cut a merge ----------
    panelId = fresh('Moves')
    assert(mergeCells(db, panelId, ids(1, 2, 2, 3)).ok, 'merge B3:C4 (2 x 2)')
    const moveCol = reorderColumn(db, panelId, 2, 0)
    assert(!moveCol.ok && moveCol.mergeBlockers?.[0]?.cells === 'rows B-C, columns 2-3', `moving one column out of a merge is refused, naming it (${JSON.stringify(moveCol)})`)
    oneStep('move the column with Split these cells', () => assert(reorderColumn(db, panelId, 2, 0, 1, { splitBlockingMerges: true }).ok, 'move after split'))
    assert(groupCount() === 0 && drawnAt(1, 0)?.text === 'B3', 'the merge was split and the column moved')
    panelId = fresh('Moves 2')
    assert(mergeCells(db, panelId, ids(1, 2, 2, 3)).ok, 'merge B3:C4 (2 x 2)')
    const moveRow = reorderRow(db, panelId, grid().rows[1].id, 1, 0)
    assert(!moveRow.ok && moveRow.mergeBlockers?.length === 1, `moving one row out of a merge is refused (${JSON.stringify(moveRow)})`)
    oneStep('move the row with Split these cells', () => assert(reorderRow(db, panelId, grid().rows[1].id, 1, 0, { splitBlockingMerges: true }).ok, 'row move after split'))
    // a whole merge moving with its block, and a move inside a merge, need no split
    assert(reorderColumn(db, panelId, 0, 5).ok, 'an unrelated column moves past the merge')
    sound('unrelated column move')

    console.log(`verify-merge-edit-db: all ${checks} checks passed`)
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
