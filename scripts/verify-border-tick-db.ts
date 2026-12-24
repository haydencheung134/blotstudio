// Tick marks at the DB level: written through applyCellStylePatches (one undo step), independent of the edge's line, undo / redo, Clear formatting, range copy/paste, Fill series, Duplicate figure, template save, and the export bleed
// computed from a real layout. Runs under Electron.
import { app } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { applyCellStylePatches, clearCellFormatting, createBlankPanel, createPanelFromSource, fillRange, getPanelWithContents, mergeCells, pasteRange } from '../src/main/db/figurePanelRepository'
import { redo, undo } from '../src/main/db/mutate'
import { borderTickFor, cellPixelRect, computeLayout } from '../src/shared/figureLayout'
import { parseCellStyle } from '../src/shared/figureCellStyle'
import { panelTickBleed } from '../src/shared/figureTickBleed'
import type { CellClipboard, FigureCellRow, FigureRowRow } from '../src/shared/figurePanelTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

const solid = { lengthPct: 100, dashed: false, color: '#112233', thickness: 3 }

function run(): void {
  const root = mkdtempSync(join(tmpdir(), 'bs-tick-'))
  const db = openOrCreateProjectDatabase(root)
  try {
    const created = createBlankPanel(db, { parentId: null, title: 'T', numLanes: 8, notes: '', tagNames: [] })
    // §10.4.2: a new Blank figure now starts with its middle row's lanes merged; these fixtures predate that and build their own merges, so start from the plain grid.
    db.prepare('UPDATE figure_cells SET column_span = 1, cell_group_id = NULL WHERE cell_group_id IN (SELECT id FROM cell_groups WHERE panel_id = ?)').run(created.id)
    db.prepare('DELETE FROM cell_groups WHERE panel_id = ?').run(created.id)
    const load = (id = created.id): { rows: FigureRowRow[]; cells: FigureCellRow[] } => {
      const c = getPanelWithContents(db, id)!
      return { rows: c.rows, cells: c.cells }
    }
    let { rows, cells } = load()
    const at = (r: number, c: number): FigureCellRow => cells.find((cell) => cell.row_id === rows[r].id && cell.column_start === c)!
    const styleJsonOf = (cellId: string): string => (db.prepare('SELECT style_json FROM figure_cells WHERE id = ?').get(cellId) as { style_json: string }).style_json
    const bordersOf = (cellId: string) => parseCellStyle(styleJsonOf(cellId)).borders
    const patch = (cellId: string, borders: object): void => applyCellStylePatches(db, [{ cellId, patchJson: JSON.stringify({ borders }) }])

    const a = at(0, 1).id
    const b = at(0, 2).id
    // --- write: ticks on edges of two cells in ONE call = ONE undo step; edges WITHOUT a line can carry one ---
    applyCellStylePatches(db, [
      { cellId: a, patchJson: JSON.stringify({ borders: { top: { tick: { lengthPx: 8 } }, left: { tick: { lengthPx: -6 } } } }) },
      { cellId: b, patchJson: JSON.stringify({ borders: { top: { tick: { lengthPx: 12 } } } }) }
    ])
    assert(bordersOf(a).top.tick?.lengthPx === 8 && bordersOf(a).left.tick?.lengthPx === -6, 'ticks are stored on their edges')
    assert(bordersOf(a).top.lengthPct === 0 && bordersOf(a).left.lengthPct === 0, 'with NO border on those edges: the tick does not need one')
    assert(bordersOf(a).bottom.tick === undefined && bordersOf(b).left.tick === undefined, 'other edges stay without a tick')
    assert(bordersOf(b).top.tick?.lengthPx === 12, 'the second cell has its own tick')
    undo(db)
    assert(bordersOf(a).top.tick === undefined && bordersOf(b).top.tick === undefined, 'ONE undo reverts both cells')
    redo(db)
    assert(bordersOf(a).top.tick?.lengthPx === 8 && bordersOf(b).top.tick?.lengthPx === 12, 'redo restores them')

    // --- four borders, one tick: borders on all four sides, a tick on one only ---
    patch(a, { top: solid, left: solid, bottom: solid, right: solid })
    assert(bordersOf(a).top.tick?.lengthPx === 8 && bordersOf(a).left.tick?.lengthPx === -6 && bordersOf(a).bottom.tick === undefined, 'writing the lines leaves the ticks (and untouched sides) alone')
    patch(a, { left: { tick: null } })
    assert(bordersOf(a).left.tick === undefined && bordersOf(a).left.lengthPct === 100 && bordersOf(a).top.tick?.lengthPx === 8, 'removing one tick leaves its border and the other tick')
    undo(db)
    assert(bordersOf(a).left.tick?.lengthPx === -6, 'undo restores it')

    // --- length edit (including sign) is a merge of just the tick ---
    patch(a, { top: { tick: { lengthPx: -10 } } })
    assert(bordersOf(a).top.tick?.lengthPx === -10, 'the length (and direction) update in place')
    undo(db)
    assert(bordersOf(a).top.tick?.lengthPx === 8, 'undo restores the previous tick')

    // --- removing a border does NOT remove its tick (decoupled); Remove borders = lengthPct 0 patch ---
    patch(a, { top: { lengthPct: 0, dashed: false, color: '#000000', thickness: 1 } })
    assert(bordersOf(a).top.lengthPct === 0 && bordersOf(a).top.tick?.lengthPx === 8, 'a removed border keeps its tick')
    undo(db)

    // --- range copy / paste carries the ticks (style_json travels whole) ---
    const clipboard: CellClipboard = {
      width: 1,
      height: 1,
      cells: [{ relativeRow: 0, relativeColumn: 0, columnSpan: 1, rowSpan: 1, contentType: 'empty', textValue: null, cropAnnotationId: null, cropFrameJson: null, frameHeightPx: null, styleJson: styleJsonOf(a), bracketValue: null, cellShapeType: null, cellShapeColor: null }],
      rowHeightOverrides: [null]
    }
    pasteRange(db, created.id, 5, 4, clipboard)
    ;({ rows, cells } = load())
    assert(bordersOf(at(5, 4).id).top.tick?.lengthPx === 8 && bordersOf(at(5, 4).id).left.tick?.lengthPx === -6, 'range paste carries the ticks')
    undo(db)
    ;({ rows, cells } = load())
    assert(!cells.some((c) => c.id !== a && c.id !== b && bordersOf(c.id).top.tick?.lengthPx === 8), 'ONE undo removes the pasted ticks')

    // --- Fill series (verbatim copy) carries them ---
    const pastedSource = a
    fillRange(db, { panelId: created.id, sourceCellIds: [a], perpendicular: false, axis: 'row', rangeStart: 1, rangeEnd: 1, forceVerbatimCopy: true })
    ;({ rows, cells } = load())
    const filled = cells.filter((c) => c.id !== a && c.id !== pastedSource && bordersOf(c.id).top.tick?.lengthPx === 8)
    assert(filled.length >= 1, 'Fill series copies the ticks to the filled cells')

    // --- Duplicate figure and template save carry them ---
    const copy = createPanelFromSource(db, { sourceId: created.id, parentId: null, title: 'Copy', notes: '', tagNames: [], asTemplate: false, stripImages: false })
    assert(getPanelWithContents(db, copy.id)!.cells.some((c) => bordersOf(c.id).left.tick?.lengthPx === -6), 'Duplicate figure carries the ticks')
    const template = createPanelFromSource(db, { sourceId: created.id, parentId: null, title: 'Tmpl', notes: '', tagNames: [], asTemplate: true, stripImages: false })
    const fromTemplate = createPanelFromSource(db, { sourceId: template.id, parentId: null, title: 'FromTmpl', notes: '', tagNames: [], asTemplate: false, stripImages: false })
    assert(getPanelWithContents(db, template.id)!.cells.some((c) => bordersOf(c.id).top.tick?.lengthPx === 8), 'a saved template carries the ticks')
    assert(getPanelWithContents(db, fromTemplate.id)!.cells.some((c) => bordersOf(c.id).top.tick?.lengthPx === 8), 'a figure made from the template carries them too')

    // --- Clear formatting removes them with the borders; undo brings them back ---
    clearCellFormatting(db, [a])
    assert(bordersOf(a).top.tick === undefined && bordersOf(a).left.tick === undefined, 'Clear formatting removes the ticks')
    undo(db)
    assert(bordersOf(a).top.tick?.lengthPx === 8, 'undo of Clear formatting restores them')

    // --- merged range: the merged primary cell's OUTER edges carry the tick, measured against the merged block ---
    ;({ rows, cells } = load())
    assert(mergeCells(db, created.id, [at(2, 1).id, at(2, 2).id, at(3, 1).id, at(3, 2).id]).ok, 'merge 2x2')
    ;({ rows, cells } = load())
    const primary = at(2, 1)
    patch(primary.id, { top: { tick: { lengthPx: 10 } }, right: { tick: { lengthPx: 10 } } })
    const c1 = getPanelWithContents(db, created.id)!
    const groups = new Map(c1.groups.map((g) => [g.id, g]))
    const byRow = new Map(c1.rows.map((r) => [r.id, c1.cells.filter((cell) => cell.row_id === r.id)]))
    const layout = computeLayout(c1.panel, c1.rows, byRow, groups, { measureLineWidth: (text: string) => text.length * 6 })
    const rowIndex = c1.rows.findIndex((r) => r.id === primary.row_id)
    const merged = c1.cells.find((c) => c.id === primary.id)!
    const rect = cellPixelRect(merged, layout, rowIndex)
    const blockBorders = parseCellStyle(merged.style_json).borders
    const top = borderTickFor('top', rect, rect.y, rect.height, blockBorders)!
    const blockHeight = layout.rowY[rowIndex + 2] - layout.rowY[rowIndex]
    assert(Math.abs(rect.height - blockHeight) < 1e-6, 'the merged rect spans both rows')
    assert(Math.abs(top.x1 - (rect.x + rect.width / 2)) < 1e-6 && Math.abs(top.y2 - (rect.y + 10)) < 1e-6, 'the merged top tick is at the BLOCK midpoint (outer edge), 10 px long')

    // --- export bleed: only OUTWARD ticks past the panel's bounds reserve room ---
    const totalWidth = layout.columnX[c1.panel.column_count]
    const totalHeight = layout.rowY[c1.rows.length]
    const first = c1.cells.filter((c) => c.row_id === c1.rows[0].id).sort((x, y) => x.column_start - y.column_start)[0]
    patch(first.id, { top: { tick: { lengthPx: -40 } } })
    const c2 = getPanelWithContents(db, created.id)!
    const byRow2 = new Map(c2.rows.map((r) => [r.id, c2.cells.filter((cell) => cell.row_id === r.id)]))
    const bleed = panelTickBleed(c2.rows, byRow2, groups, layout, totalWidth, totalHeight)
    assert(bleed.top >= 40 && bleed.top <= 42, `a 40 px outward (negative) top tick on the first row reserves 40 px at the top (+ half its thickness): ${bleed.top}`)
    assert(bleed.right === 0 && bleed.bottom === 0 && bleed.left <= 1, `and nothing on the sides it does not reach: ${JSON.stringify(bleed)}`)
    const none = panelTickBleed(c1.rows, byRow, groups, layout, totalWidth, totalHeight)
    assert(none.top <= 2 && none.right === 0 && none.bottom === 0 && none.left === 0, `inward ticks need no room beyond their own stroke's half-thickness: ${JSON.stringify(none)}`)

    console.log('verify-border-tick-db: all checks passed')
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
