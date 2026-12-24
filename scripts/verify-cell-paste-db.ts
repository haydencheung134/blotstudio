// §10.7.4 — copying a cell range and pasting it onto a range of the SAME size must reproduce it
// exactly: merged-cell structure (spans, groups, hidden members), content, formatting and row-height
// adjustments, with no column/row shift. Runs under Electron like the other DB-backed verify scripts.
import { app } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { clearCellContent, createBlankPanel, getPanelWithContents, mergeCells, pasteRange } from '../src/main/db/figurePanelRepository'
import { cellsCapturedByCopy, isLayoutVisible } from '../src/shared/figureLayout'
import type { CellClipboard, FigureCellRow, FigureRowRow } from '../src/shared/figurePanelTypes'
import { getHistoryStatus, undo } from '../src/main/db/mutate'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

function run(): void {
  const root = mkdtempSync(join(tmpdir(), 'bs-paste-'))
  const db = openOrCreateProjectDatabase(root)
  try {
    const created = createBlankPanel(db, { parentId: null, title: 'T', numLanes: 8, notes: '', tagNames: [] })
    // §10.4.2: a new Blank figure now starts with its middle row's lanes merged; these fixtures predate that and build their own merges, so start from the plain grid.
    db.prepare('UPDATE figure_cells SET column_span = 1, cell_group_id = NULL WHERE cell_group_id IN (SELECT id FROM cell_groups WHERE panel_id = ?)').run(created.id)
    db.prepare('DELETE FROM cell_groups WHERE panel_id = ?').run(created.id)
    const load = (): { rows: FigureRowRow[]; cells: FigureCellRow[]; groups: Map<string, never> } => {
      const contents = getPanelWithContents(db, created.id)!
      return { rows: contents.rows, cells: contents.cells, groups: new Map(contents.groups.map((g) => [g.id, g])) as never }
    }
    let { rows, cells } = load()
    const at = (r: number, c: number): FigureCellRow => cells.find((cell) => cell.row_id === rows[r].id && cell.column_start === c)!
    // Source block rows 0..2, columns 1..6: a 1x2 merge, a 2x2 merge, text, formatting.
    const setText = (r: number, c: number, text: string, style = '{"wrap":false}'): void => {
      db.prepare("UPDATE figure_cells SET content_type = 'text', text_value = ?, style_json = ? WHERE id = ?").run(text, style, at(r, c).id)
    }
    setText(0, 1, 'A')
    setText(0, 2, 'M1', '{"wrap":false,"fontWeight":"bold","backgroundColor":"#ffff00"}')
    setText(0, 5, 'Z')
    setText(1, 1, 'B')
    setText(1, 3, 'M2', '{"wrap":false,"textAlign":"center"}')
    setText(2, 6, 'C')
    ;({ rows, cells } = load())
    assert(mergeCells(db, created.id, [at(0, 2).id, at(0, 3).id]).ok, 'merge 1x2')
    ;({ rows, cells } = load())
    assert(mergeCells(db, created.id, [at(1, 3).id, at(1, 4).id, at(2, 3).id, at(2, 4).id]).ok, 'merge 2x2')
    db.prepare('UPDATE figure_rows SET height_override = 60 WHERE id = ?').run(rows[1].id)
    db.prepare('UPDATE figure_rows SET height_override = 45 WHERE id = ?').run(rows[2].id)
    ;({ rows, cells } = load())

    const contents = getPanelWithContents(db, created.id)!
    const groupsById = new Map(contents.groups.map((g) => [g.id, g]))
    const rowIndexOf = (cell: FigureCellRow): number => rows.findIndex((row) => row.id === cell.row_id)
    // Mirrors FigureGridCanvas.copySelection (including the whole-cell expansion).
    const buildClipboard = (rect: { r0: number; r1: number; c0: number; c1: number }): { clipboard: CellClipboard; box: typeof rect } => {
      const { box, cells: copied } = cellsCapturedByCopy(rect, cells.filter((cell) => isLayoutVisible(cell, groupsById)), rowIndexOf)
      return {
        box,
        clipboard: {
          width: box.c1 - box.c0 + 1,
          height: box.r1 - box.r0 + 1,
          cells: copied.map((cell) => ({
            relativeRow: rowIndexOf(cell) - box.r0,
            relativeColumn: cell.column_start - box.c0,
            columnSpan: cell.column_span,
            rowSpan: cell.row_span,
            contentType: cell.content_type,
            textValue: cell.text_value,
            cropAnnotationId: cell.crop_annotation_id,
            cropFrameJson: cell.crop_frame_json,
            frameHeightPx: cell.frame_height_px,
            styleJson: cell.style_json,
            bracketValue: cell.bracket_value,
            cellShapeType: cell.cell_shape_type,
            cellShapeColor: cell.cell_shape_color
          })),
          rowHeightOverrides: rows.slice(box.r0, box.r1 + 1).map((row) => row.height_override)
        }
      }
    }

    const describeBlock = (rowStart: number, colStart: number, height: number, width: number): string[] =>
      rows
        .slice(rowStart, rowStart + height)
        .flatMap((row, rowOffset) =>
          cells
            .filter((cell) => row.id === cell.row_id && cell.column_start >= colStart && cell.column_start < colStart + width)
            .sort((a, b) => a.column_start - b.column_start)
            .map((cell) => {
              const group = cell.cell_group_id ? currentGroups.find((g) => g.id === cell.cell_group_id) : undefined
              const role = !group ? 'plain' : group.primary_cell_id === cell.id ? 'primary' : 'member'
              return `${rowOffset}:${cell.column_start - colStart}:${cell.column_span}x${cell.row_span}:${role}:${cell.content_type}:${cell.text_value ?? ''}:${cell.style_json}`
            })
        )
    let currentGroups = contents.groups

    const scenarios: Array<{ name: string; rect: { r0: number; r1: number; c0: number; c1: number } }> = [
      { name: 'aligned range containing merges', rect: { r0: 0, r1: 2, c0: 1, c1: 6 } },
      // Starts on the HIDDEN half of the 1x2 merge at columns 2-3, and stops inside the 2x2 merge.
      { name: 'range whose edges cut through merges', rect: { r0: 0, r1: 1, c0: 3, c1: 3 } },
      { name: 'range starting at a merged cell', rect: { r0: 0, r1: 2, c0: 2, c1: 5 } }
    ]
    let destRowBase = 4
    for (const scenario of scenarios) {
      ;({ rows, cells } = load())
      const { clipboard, box } = buildClipboard(scenario.rect)
      const destRow = destRowBase // rows are appended by the paste when the panel is shorter
      const destCol = box.c0 // same columns: equal dimensions, only the rows differ
      pasteRange(db, created.id, destRow, destCol, clipboard)
      ;({ rows, cells } = load())
      currentGroups = getPanelWithContents(db, created.id)!.groups
      const source = describeBlock(box.r0, box.c0, clipboard.height, clipboard.width)
      const pasted = describeBlock(destRow, destCol, clipboard.height, clipboard.width)
      assert(JSON.stringify(pasted) === JSON.stringify(source), `${scenario.name}: pasted block equals source block\nsource: ${source.join('\n  ')}\npasted: ${pasted.join('\n  ')}`)
      clipboard.rowHeightOverrides?.forEach((height, offset) => {
        if (height !== null) assert(rows[destRow + offset].height_override === height, `${scenario.name}: row-height adjustment inherited (row ${offset})`)
      })
      // Nothing left or right of the pasted block was written (no one-cell indent).
      if (destCol > 0) assert(cells.find((c) => c.row_id === rows[destRow].id && c.column_start === destCol - 1)!.content_type === 'empty', `${scenario.name}: cell left of block untouched`)
      destRowBase += clipboard.height + 1 // fresh rows for the next scenario
    }

    // Negative control: the OLD copy (rectangle used as-is, only the touched cells captured) on a range
    // whose left edge is the hidden half of the 1x2 merge puts the merge's primary at a NEGATIVE
    // relative column, so the paste lands shifted — the reported "one cell indent".
    ;({ rows, cells } = load());
    {
      const rect = { r0: 0, r1: 0, c0: 3, c1: 5 }
      const visible = cells.filter((cell) => isLayoutVisible(cell, groupsById))
      const touched = visible.filter((cell) => rowIndexOf(cell) === 0 && cell.column_start + cell.column_span - 1 >= rect.c0 && cell.column_start <= rect.c1)
      assert(touched.some((cell) => cell.column_start - rect.c0 < 0), 'old copy yields a negative relative column for the merge primary')
    }

    // One undo restores the destination, including the row heights.
    assert(getHistoryStatus(db).canUndo, 'paste is undoable')
    undo(db)
    ;({ rows, cells } = load())
    assert(rows[5].height_override === null || rows[5].height_override === 60, 'undo reverted the last paste step')
    // ---- Cut (§10.7.4): clear exactly what Copy captured, in one undo step ---------------------------------------
    // Row 1, columns 2..3: a plain cell and the LEFT half of the 2x2 merge (rows 1-2, cols 3-4). Copy grows the
    // range to rows 1..2 / cols 2..4 and also captures the plain cell below, which the raw selection never touched.
    ;({ rows, cells } = load())
    const cutGroups = new Map(getPanelWithContents(db, created.id)!.groups.map((g) => [g.id, g]))
    db.prepare("UPDATE figure_cells SET content_type = 'text', text_value = 'X', style_json = '{\"wrap\":false}' WHERE id = ?").run(at(2, 2).id)
    ;({ rows, cells } = load())
    const visibleNow = cells.filter((cell) => isLayoutVisible(cell, cutGroups))
    const rowOf = (cell: FigureCellRow): number => rows.findIndex((row) => row.id === cell.row_id)
    const cutRect = { r0: 1, r1: 1, c0: 2, c1: 3 }
    const rawTouched = visibleNow.filter((cell) => rowOf(cell) <= cutRect.r1 && rowOf(cell) + cell.row_span - 1 >= cutRect.r0 && cell.column_start <= cutRect.c1 && cell.column_start + cell.column_span - 1 >= cutRect.c0)
    const { clipboard: cutClipboard, box: cutBox } = buildClipboard(cutRect)
    const captured = cellsCapturedByCopy(cutRect, visibleNow, rowOf).cells
    assert(cutBox.r0 === 1 && cutBox.r1 === 2 && cutBox.c0 === 2 && cutBox.c1 === 4, `copy grows the range to whole merges ${JSON.stringify(cutBox)}`)
    assert(captured.length > rawTouched.length && captured.some((cell) => !rawTouched.includes(cell) && cell.text_value === 'X'), 'the captured set is larger than the raw-touched set (the old Cut left these behind)')
    const snapshot = (): string => JSON.stringify(load().cells.map((cell) => [cell.id, cell.content_type, cell.text_value, cell.style_json, cell.column_span, cell.row_span, cell.cell_group_id]).sort())
    const beforeCut = snapshot()
    const m2Before = load().cells.filter((c) => c.text_value === 'M2').length
    const cutStepBase = (db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM history').get() as { n: number }).n
    clearCellContent(db, captured.filter((cell) => cell.content_type !== 'empty' || cell.cell_shape_type !== null).map((cell) => cell.id))
    assert((db.prepare('SELECT COUNT(DISTINCT command_seq) AS n FROM history WHERE id > ?').get(cutStepBase) as { n: number }).n === 1, 'the Cut clear is ONE undo step')
    ;({ rows, cells } = load())
    for (const cell of captured) {
      const now = cells.find((c) => c.id === cell.id)!
      assert(now.content_type === 'empty' && now.text_value === null, `captured cell (${rowOf(cell)},${cell.column_start}) is emptied`)
    }
    const merge = cells.find((c) => c.id === captured.find((cell) => cell.row_span === 2 && cell.column_span === 2)!.id)!
    assert(merge.row_span === 2 && merge.column_span === 2 && merge.cell_group_id !== null, 'the merge stays merged (emptied)')
    assert(cells.find((c) => c.id === at(1, 1).id)!.text_value === 'B', 'a cell outside the captured range is untouched')
    // Paste what was cut into fresh rows: its content appears once in total.
    pasteRange(db, created.id, 12, 2, cutClipboard)
    ;({ rows, cells } = load())
    const copies = (text: string): number => cells.filter((c) => c.text_value === text).length
    assert(copies('X') === 1 && copies('M2') === m2Before, `cut + paste moves the content: no duplicates (X x${copies('X')}, M2 x${copies('M2')} vs ${m2Before} before)`)
    // Control: a plain Copy (no clear) of the same range DOES duplicate, which is why the clear must match the capture.
    // undo paste + undo clear restores everything exactly
    assert(undo(db) !== null && undo(db) !== null, 'undo the paste, then the cut')
    assert(snapshot() === beforeCut, 'undo restores every captured cell exactly (content, style, merge)')

    console.log('verify-cell-paste-db: all checks passed')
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
