// Prompt 267 (MO-1..MO-3) - every multi row / column / cell operation of My Figures on a synthetic figure, at the database level: each one changes
// EVERY selected item, is ONE undo step, one undo restores the stored grid exactly, redo brings the result back, and nothing outside the selection
// changes. Then a locked figure refuses each of them with its message, and 20 rows / columns take one write each (timed). Also the renderer's pure
// rules (figureMultiOps.ts): insert boundaries per run, side-by-side test, Split on several merges. Runs under Electron like the other DB scripts.
import { app } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import {
  applyCellStylePatch,
  applyCellStylePatches,
  clearCellContent,
  clearCellFormatting,
  createBlankPanel,
  deleteColumns,
  getPanelWithContents,
  insertColumns,
  insertRows,
  mergeCells,
  pasteIntoCells,
  pasteRange,
  removeRows,
  reorderColumn,
  reorderRows,
  splitCellGroups,
  updateColumnWidths,
  updateRowHeightOverrides,
  updateRowSpacingOverrides
} from '../src/main/db/figurePanelRepository'
import { loadGridSnapshot } from '../src/main/db/figureGridModel'
import { currentCommandSeq, redo, undo } from '../src/main/db/mutate'
import { buildCellClipboard } from '../src/shared/figureLayout'
import { planBorderPresetForSelection } from '../src/shared/figureBorders'
import { checkGridInvariants } from '../src/shared/figureGridInvariants'
import { canSplitAny, insertionBoundaries, isContiguousRun } from '../src/renderer/src/components/figures/figureMultiOps'
import type { FigureCellRow } from '../src/shared/figurePanelTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

const ROWS = 6
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'

function run(): void {
  const root = mkdtempSync(join(tmpdir(), 'bs-multi-ops-'))
  const db = openOrCreateProjectDatabase(root)
  db.pragma('synchronous = OFF')
  let checks = 0
  try {
    // ---------- the renderer's pure rules ----------
    assert(JSON.stringify(insertionBoundaries([1, 2, 4], 'before')) === '[1,1,4]', 'runs: 2 rows before row 1, 1 before row 4')
    assert(JSON.stringify(insertionBoundaries([4, 1, 2], 'after')) === '[3,3,5]', 'runs: 2 rows after row 2, 1 after row 4 (any order in)')
    assert(JSON.stringify(insertionBoundaries([3], 'before')) === '[3]', 'one row: one boundary')
    assert(isContiguousRun([3, 1, 2]) && !isContiguousRun([1, 3]) && !isContiguousRun([]), 'side-by-side test')
    checks += 4

    // A ROWS x (numLanes + 2) figure with text in every cell: A1 .. F6 (row letter, column number), no merges.
    const fresh = (title: string, numLanes = 4, rowCount = ROWS): string => {
      const id = createBlankPanel(db, { parentId: null, title, numLanes, notes: '', tagNames: [] }).id
      db.prepare('UPDATE figure_cells SET column_span = 1, cell_group_id = NULL WHERE cell_group_id IN (SELECT id FROM cell_groups WHERE panel_id = ?)').run(id)
      db.prepare('DELETE FROM cell_groups WHERE panel_id = ?').run(id)
      let c = getPanelWithContents(db, id)!
      if (c.rows.length < rowCount) insertRows(db, id, Array.from({ length: rowCount - c.rows.length }, () => c.rows.length))
      c = getPanelWithContents(db, id)!
      if (c.rows.length > rowCount) removeRows(db, id, c.rows.slice(rowCount).map((r) => r.id))
      const d = getPanelWithContents(db, id)!
      d.rows.forEach((row, r) => {
        for (const cell of d.cells.filter((x) => x.row_id === row.id)) db.prepare("UPDATE figure_cells SET content_type = 'text', text_value = ? WHERE id = ?").run(`${LETTERS[r]}${cell.column_start + 1}`, cell.id)
      })
      return id
    }
    let panelId = ''
    const grid = () => loadGridSnapshot(db, panelId)
    const at = (r: number, c: number): FigureCellRow => {
      const g = grid()
      const cell = g.cells.find((x) => x.row_id === g.rows[r]?.id && x.column_start === c)
      assert(cell, `a cell at ${r}:${c}`)
      return cell
    }
    const text = (r: number, c: number): string | null => at(r, c).text_value
    const rowTexts = (): string[] => grid().rows.map((_, r) => text(r, 0) ?? '-')
    const columnTexts = (): string[] => Array.from({ length: grid().panel.column_count }, (_, c) => text(0, c) ?? '-')
    const stored = (): string => {
      const g = grid()
      const sortById = <T extends { id: string }>(list: T[]): T[] => [...list].sort((a, b) => a.id.localeCompare(b.id))
      return JSON.stringify([g.panel.column_count, g.panel.column_widths_json, sortById(g.rows), sortById(g.cells), sortById(g.groups)])
    }
    const sound = (label: string): void => {
      const problems = checkGridInvariants(grid())
      assert(problems.length === 0, `${label}: the grid keeps its rules (${problems.join('; ')})`)
    }
    // One edit = ONE undo step; undo restores exactly; redo restores the result exactly; the grid keeps its rules.
    const oneStep = (label: string, edit: () => unknown): void => {
      const before = stored()
      const seq = currentCommandSeq(db)
      edit()
      assert(currentCommandSeq(db) === seq + 1, `${label}: one undo step (${currentCommandSeq(db) - seq})`)
      sound(label)
      const after = stored()
      assert(after !== before, `${label}: something changed`)
      undo(db)
      assert(stored() === before, `${label}: one undo restores everything`)
      redo(db)
      assert(stored() === after, `${label}: redo brings the result back`)
      checks += 1
    }

    // ---------- delete Ctrl-picked rows / columns ----------
    panelId = fresh('Delete')
    oneStep('delete rows B, D, E (Ctrl)', () => assert(removeRows(db, panelId, [1, 3, 4].map((r) => grid().rows[r].id)).ok, 'removeRows'))
    assert(rowTexts().join(',') === 'A1,C1,F1', `only the picked rows went (${rowTexts().join(',')})`)
    oneStep('delete columns 2 and 4 (Ctrl)', () => assert(deleteColumns(db, panelId, [3, 1]).ok, 'deleteColumns'))
    assert(columnTexts().join(',') === 'A1,A3,A5,A6', `only the picked columns went (${columnTexts().join(',')})`)
    const seqAll = currentCommandSeq(db)
    const allRows = removeRows(db, panelId, grid().rows.map((r) => r.id))
    assert(!allRows.ok && allRows.error === 'A figure keeps at least one row.' && currentCommandSeq(db) === seqAll, 'deleting every row is refused, nothing written')
    checks += 1

    // ---------- insert above / below / left / right on several items ----------
    panelId = fresh('Insert')
    oneStep('+ row above rows B, C, E', () => assert(insertRows(db, panelId, insertionBoundaries([1, 2, 4], 'before')).ok, 'insertRows'))
    assert(rowTexts().join(',') === 'A1,-,-,B1,C1,D1,-,E1,F1', `two rows above B-C, one above E (${rowTexts().join(',')})`)
    oneStep('+ row below rows A and the last', () => assert(insertRows(db, panelId, insertionBoundaries([0, grid().rows.length - 1], 'after')).ok, 'insertRows below'))
    assert(rowTexts().join(',') === 'A1,-,-,-,B1,C1,D1,-,E1,F1,-', `one below A, one below the last (${rowTexts().join(',')})`)
    panelId = fresh('Insert columns')
    oneStep('+ column left of columns 2-3 and 5', () => insertColumns(db, panelId, insertionBoundaries([1, 2, 4], 'before')))
    assert(columnTexts().join(',') === 'A1,-,-,A2,A3,A4,-,A5,A6', `two columns left of 2-3, one left of 5 (${columnTexts().join(',')})`)
    oneStep('+ column right of column 1', () => insertColumns(db, panelId, insertionBoundaries([0], 'after')))
    assert(columnTexts()[1] === '-' && grid().panel.column_count === 10, 'one column right of column 1')

    // ---------- move a block of rows / columns ----------
    panelId = fresh('Move')
    oneStep('drag rows B-D below F', () => assert(reorderRows(db, panelId, 1, 3, ROWS).ok, 'reorderRows down'))
    assert(rowTexts().join(',') === 'A1,E1,F1,B1,C1,D1', `the block moved whole (${rowTexts().join(',')})`)
    oneStep('drag rows B-D (now 4-6) to the top', () => assert(reorderRows(db, panelId, 3, 3, 0).ok, 'reorderRows up'))
    assert(rowTexts().join(',') === 'B1,C1,D1,A1,E1,F1', `the block moved to the top (${rowTexts().join(',')})`)
    const seqNoop = currentCommandSeq(db)
    assert(reorderRows(db, panelId, 1, 3, 2).ok && currentCommandSeq(db) === seqNoop, 'a drop inside the block writes nothing')
    oneStep('drag columns 2-3 right of column 5', () => assert(reorderColumn(db, panelId, 1, 5, 2).ok, 'reorderColumn block'))
    assert(columnTexts().join(',') === 'B1,B4,B5,B2,B3,B6', `the column block moved whole (${columnTexts().join(',')})`)
    // a block cutting a merge is refused with the merge named; splitting it moves the block in one step
    assert(mergeCells(db, panelId, [at(2, 4).id, at(3, 4).id]).ok, 'merge rows C-D in column 5')
    const cut = reorderRows(db, panelId, 0, 3, ROWS)
    assert(!cut.ok && (cut.mergeBlockers?.length ?? 0) === 1, 'a row block cutting a merge is refused, naming it')
    oneStep('the same move, splitting the merge', () => assert(reorderRows(db, panelId, 0, 3, ROWS, { splitBlockingMerges: true }).ok, 'split and move'))
    assert(grid().groups.length === 0, 'the cut merge was split')
    checks += 2

    // ---------- formatting on Ctrl-picked cells ----------
    panelId = fresh('Format')
    const picked = [at(0, 1), at(2, 3), at(4, 2)]
    const pickedIds = new Set(picked.map((c) => c.id))
    const othersBefore = () =>
      JSON.stringify(
        grid()
          .cells.filter((c) => !pickedIds.has(c.id))
          .map((c) => [c.id, c.style_json, c.text_value])
          .sort()
      )
    const untouched = othersBefore()
    for (const [label, patch] of [
      ['fill colour', { fillColor: '#ffcc00' }],
      ['bold', { fontWeight: 'bold' }],
      ['italic', { fontStyle: 'italic' }],
      ['font size', { fontSize: 18 }],
      ['font colour', { color: '#0055aa' }],
      ['alignment', { textAlign: 'right', verticalAlign: 'bottom' }]
    ] as const) {
      oneStep(`${label} on three Ctrl-picked cells`, () => applyCellStylePatch(db, picked.map((c) => c.id), JSON.stringify(patch)))
      for (const c of picked) {
        const s = JSON.parse(grid().cells.find((x) => x.id === c.id)!.style_json) as Record<string, unknown>
        for (const [k, v] of Object.entries(patch)) assert(s[k] === v, `${label}: ${k} on every picked cell`)
      }
      assert(othersBefore() === untouched, `${label}: no other cell changed`)
    }
    oneStep('clear formatting on the picked cells', () => clearCellFormatting(db, picked.map((c) => c.id)))
    for (const c of picked) assert(grid().cells.find((x) => x.id === c.id)!.style_json === '{}', 'formatting cleared on every picked cell')
    oneStep('clear content on the picked cells', () => clearCellContent(db, picked.map((c) => c.id)))
    for (const c of picked) assert(grid().cells.find((x) => x.id === c.id)!.content_type === 'empty', 'content cleared on every picked cell')
    assert(othersBefore() === untouched, 'clear: no other cell changed')

    // ---------- width / height / spacing of several rows / columns ----------
    oneStep('width of columns 2, 4 (Ctrl)', () => updateColumnWidths(db, panelId, [1, 3], 77))
    const widths = JSON.parse(grid().panel.column_widths_json) as number[]
    assert(widths[1] === 77 && widths[3] === 77 && widths[2] !== 77 && widths[0] !== 77, `only the picked widths (${widths.join(',')})`)
    const hRows = [0, 2, 5].map((r) => grid().rows[r].id)
    oneStep('height of rows A, C, F (Ctrl)', () => updateRowHeightOverrides(db, hRows, 55))
    assert(grid().rows.filter((r) => r.height_override === 55).length === 3, 'every picked row got the height')
    oneStep('row spacing override of rows A, C, F (Ctrl)', () => updateRowSpacingOverrides(db, hRows, 12))
    assert(grid().rows.filter((r) => r.spacing_override === 12).map((r) => r.id).join() === hRows.join(), 'only the picked rows got the spacing')

    // ---------- borders, every preset, on an L of three cells plus one apart (Ctrl), through the planner Borders uses for such a selection ----------
    panelId = fresh('Borders')
    const lCells = [at(1, 1), at(1, 2), at(2, 1), at(4, 4)]
    const lIds = new Set(lCells.map((c) => c.id))
    const othersStyle = () =>
      JSON.stringify(
        grid()
          .cells.filter((c) => !lIds.has(c.id))
          .map((c) => [c.id, c.style_json])
          .sort()
      )
    const othersAtStart = othersStyle()
    const plannedPatches = (preset: 'all' | 'outside' | 'inside' | 'top' | 'bottom' | 'left' | 'right' | 'none') => {
      const rowsNow = grid().rows
      const selected = lCells.map((p) => {
        const cell = grid().cells.find((x) => x.id === p.id)!
        return { cell, rowIndex: rowsNow.findIndex((r) => r.id === cell.row_id) }
      })
      return planBorderPresetForSelection(preset, selected).map(({ cell, edges }) => {
        const borders: Record<string, unknown> = {}
        for (const [edge, onOff] of Object.entries(edges)) borders[edge] = onOff === 'on' ? { lengthPct: 100, dashed: false, color: '#000000', thickness: 1 } : { lengthPct: 0 }
        return { cellId: cell.id, patchJson: JSON.stringify({ borders }) }
      })
    }
    const edgesOn = (): number =>
      lCells.reduce((n, p) => {
        const b = (JSON.parse(grid().cells.find((x) => x.id === p.id)!.style_json) as { borders?: Record<string, { lengthPct?: number }> }).borders ?? {}
        return n + ['top', 'left', 'bottom', 'right'].filter((e) => (b[e]?.lengthPct ?? 0) > 0).length
      }, 0)
    const expectedOn = { all: 16, outside: 12, inside: 4, top: 3, bottom: 3, left: 3, right: 3 } as const
    for (const preset of ['all', 'outside', 'inside', 'top', 'bottom', 'left', 'right'] as const) {
      applyCellStylePatches(db, plannedPatches('none')) // start from no border (not a checked step)
      oneStep(`Borders ${preset} on an L of cells plus one apart`, () => applyCellStylePatches(db, plannedPatches(preset)))
      assert(edgesOn() === expectedOn[preset], `Borders ${preset}: ${expectedOn[preset]} edges on (got ${edgesOn()})`)
      assert(othersStyle() === othersAtStart, `Borders ${preset}: no other cell changed`)
    }
    oneStep('Borders none on the same cells', () => applyCellStylePatches(db, plannedPatches('none')))
    assert(edgesOn() === 0 && othersStyle() === othersAtStart, 'Borders none clears every edge of the selection only')

    // ---------- merge / split ----------
    panelId = fresh('Merge')
    assert(mergeCells(db, panelId, [at(0, 1).id, at(0, 2).id]).ok && mergeCells(db, panelId, [at(2, 1).id, at(3, 1).id]).ok && mergeCells(db, panelId, [at(4, 3).id, at(4, 4).id, at(5, 3).id, at(5, 4).id]).ok, 'three merges')
    const merged = grid().cells.filter((c) => c.cell_group_id !== null)
    assert(canSplitAny(merged) && !canSplitAny([at(1, 1)]), 'Split is offered for any selection holding a merge, not for plain cells')
    oneStep('split three merges at once', () => splitCellGroups(db, panelId, grid().groups.map((g) => g.id)))
    assert(grid().groups.length === 0, 'every merge was split')
    oneStep('merge a block of 2 x 3', () => assert(mergeCells(db, panelId, [0, 1].flatMap((r) => [1, 2, 3].map((c) => at(r, c).id))).ok, 'merge block'))
    const apart = mergeCells(db, panelId, [at(3, 1).id, at(5, 3).id])
    assert(!apart.ok && apart.error === 'Selected cells must form a solid rectangle, with no gaps.', 'merging cells apart is refused with the reason')
    checks += 2

    // ---------- copy / paste ----------
    panelId = fresh('Paste')
    let g = grid()
    const one = buildCellClipboard({ r0: 0, r1: 0, c0: 0, c1: 0 }, g.rows, g.cells, new Map(g.groups.map((x) => [x.id, x])))
    const targets = [at(1, 2), at(3, 4), at(5, 1)]
    const targetIds = new Set(targets.map((c) => c.id))
    const before = JSON.stringify(grid().cells.filter((c) => !targetIds.has(c.id)).map((c) => [c.id, c.text_value]).sort())
    oneStep('paste one copied cell into three Ctrl-picked cells', () => assert(pasteIntoCells(db, panelId, targets.map((c) => c.id), one).ok, 'pasteIntoCells'))
    for (const c of targets) assert(grid().cells.find((x) => x.id === c.id)!.text_value === 'A1', 'the copied cell went into every target')
    assert(JSON.stringify(grid().cells.filter((c) => !targetIds.has(c.id)).map((c) => [c.id, c.text_value]).sort()) === before, 'paste: no other cell changed')
    g = grid()
    const block = buildCellClipboard({ r0: 0, r1: 1, c0: 0, c1: 1 }, g.rows, g.cells, new Map(g.groups.map((x) => [x.id, x])))
    assert(!pasteIntoCells(db, panelId, [at(2, 2).id], block).ok, 'a block is not pasted cell by cell')
    oneStep('paste a 2 x 2 block onto a block', () => assert(pasteRange(db, panelId, 3, 2, block).ok, 'pasteRange'))
    assert(text(3, 2) === 'A1' && text(4, 3) === 'B2', 'the block arrived')
    // Rev 326 B-12 (Prompt 270): one copied cell onto a whole figure fills every cell
    oneStep('paste one copied cell onto the whole figure', () => assert(pasteIntoCells(db, panelId, grid().cells.map((c) => c.id), one).ok, 'pasteIntoCells'))
    assert(grid().cells.every((c) => c.text_value === 'A1'), 'B-12: one copied cell pasted onto the whole figure fills every cell')
    checks += 1

    // ---------- a locked figure refuses every one of them ----------
    panelId = fresh('Locked')
    assert(mergeCells(db, panelId, [at(5, 1).id, at(5, 2).id]).ok, 'a merge to split on the locked figure')
    const lockedGroup = grid().groups[0].id
    db.prepare("UPDATE figure_panels SET locked_at = '2026-12-20T00:00:00.000Z' WHERE id = ?").run(panelId)
    const lockedBefore = stored()
    const lockedSeq = currentCommandSeq(db)
    const ids2 = [at(1, 1).id, at(2, 2).id]
    g = grid()
    const oneLocked = buildCellClipboard({ r0: 0, r1: 0, c0: 0, c1: 0 }, g.rows, g.cells, new Map())
    const attempts: Array<[string, () => unknown]> = [
      ['delete rows', () => removeRows(db, panelId, [g.rows[1].id, g.rows[3].id])],
      ['delete columns', () => deleteColumns(db, panelId, [1, 3])],
      ['insert rows', () => insertRows(db, panelId, [1, 1])],
      ['insert columns', () => insertColumns(db, panelId, [1, 1])],
      ['move rows', () => reorderRows(db, panelId, 1, 2, ROWS)],
      ['move columns', () => reorderColumn(db, panelId, 1, 4, 2)],
      ['format', () => applyCellStylePatch(db, ids2, '{"fontWeight":"bold"}')],
      ['borders', () => applyCellStylePatches(db, ids2.map((cellId) => ({ cellId, patchJson: '{"borders":{"top":{"lengthPct":100}}}' })))],
      ['clear content', () => clearCellContent(db, ids2)],
      ['clear formatting', () => clearCellFormatting(db, ids2)],
      ['widths', () => updateColumnWidths(db, panelId, [1, 2], 90)],
      ['heights', () => updateRowHeightOverrides(db, [g.rows[0].id, g.rows[2].id], 50)],
      ['spacing', () => updateRowSpacingOverrides(db, [g.rows[0].id, g.rows[2].id], 10)],
      ['merge', () => mergeCells(db, panelId, [at(0, 1).id, at(0, 2).id])],
      ['split', () => splitCellGroups(db, panelId, [lockedGroup])],
      ['paste into cells', () => pasteIntoCells(db, panelId, ids2, oneLocked)],
      ['paste a block', () => pasteRange(db, panelId, 2, 2, oneLocked)]
    ]
    for (const [label, attempt] of attempts) {
      let message = ''
      try {
        const result = attempt() as { ok?: boolean; error?: string } | undefined
        if (result && result.ok === false) message = result.error ?? ''
      } catch (error) {
        message = (error as Error).message
      }
      const refused = message === 'This figure is locked.'
      assert(refused, `locked: ${label} is refused with the lock message (got "${message}")`)
      assert(stored() === lockedBefore && currentCommandSeq(db) === lockedSeq, `locked: ${label} changed nothing`)
      checks += 1
    }

    // ---------- MO-3: 20 rows / columns = one write each ----------
    panelId = fresh('Twenty', 20, 24)
    const timings: string[] = []
    const timed = (label: string, edit: () => unknown): void => {
      const seq = currentCommandSeq(db)
      const t0 = performance.now()
      edit()
      const ms = performance.now() - t0
      assert(currentCommandSeq(db) === seq + 1, `${label}: one write (one undo step) for 20 items`)
      timings.push(`${label} ${ms.toFixed(1)} ms`)
      checks += 1
    }
    const twenty = Array.from({ length: 20 }, (_, i) => i)
    timed('insert 20 rows', () => insertRows(db, panelId, insertionBoundaries(twenty, 'before')))
    timed('delete 20 rows', () => removeRows(db, panelId, grid().rows.slice(0, 20).map((r) => r.id)))
    timed('insert 20 columns', () => insertColumns(db, panelId, insertionBoundaries(twenty.map((i) => i + 1), 'after')))
    timed('delete 20 columns', () => deleteColumns(db, panelId, twenty.map((i) => i + 2)))
    timed('move 20 rows', () => reorderRows(db, panelId, 0, 20, 24))
    timed('width of 20 columns', () => updateColumnWidths(db, panelId, twenty.map((i) => i + 1), 60))
    timed('height of 20 rows', () => updateRowHeightOverrides(db, grid().rows.slice(0, 20).map((r) => r.id), 40))
    timed('bold on 20 x 20 cells', () => applyCellStylePatch(db, grid().cells.filter((c) => c.column_start >= 1 && c.column_start <= 20).slice(0, 400).map((c) => c.id), '{"fontWeight":"bold"}'))
    sound('after the 20-item edits')
    console.log(`verify-figure-multi-ops: timings for 20 items: ${timings.join('; ')}`)
    console.log(`verify-figure-multi-ops: all ${checks} checks passed`)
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
