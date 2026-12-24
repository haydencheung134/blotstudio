// Prompt 106 (§10.7.7.1 rev 222) — angleAnchor / allowOverlap at the database level: they survive write, undo / redo, range paste, Fill series,
// Duplicate figure and template save / apply, Clear formatting removes them; Allow overlap skips the rotated row-height term; and the export
// bounds include a word that spills past the panel. Runs under Electron.
import { app } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { applyCellStylePatches, clearCellFormatting, createBlankPanel, createPanelFromSource, fillRange, getPanelWithContents, pasteRange } from '../src/main/db/figurePanelRepository'
import { redo, undo } from '../src/main/db/mutate'
import { computeLayout, rotationPivot } from '../src/shared/figureLayout'
import { parseCellStyle } from '../src/shared/figureCellStyle'
import { panelInkBleed } from '../src/shared/figureTickBleed'
import type { CellClipboard, FigureCellRow, FigureRowRow } from '../src/shared/figurePanelTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

// A stand-in for a real canvas: 6 px per character, simple ink metrics. Enough for layout and bounds.
const measureCtx = {
  font: '12px Arial',
  measureText: (text: string) => ({ width: text.length * 6, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 })
}
const lineMeasurer = { measureLineWidth: (text: string) => text.length * 6 }

function run(): void {
  const root = mkdtempSync(join(tmpdir(), 'bs-angle-'))
  const db = openOrCreateProjectDatabase(root)
  try {
    const created = createBlankPanel(db, { parentId: null, title: 'T', numLanes: 8, notes: '', tagNames: [] })
    const load = (id = created.id): { rows: FigureRowRow[]; cells: FigureCellRow[] } => {
      const c = getPanelWithContents(db, id)!
      return { rows: c.rows, cells: c.cells }
    }
    let { rows, cells } = load()
    const at = (r: number, c: number): FigureCellRow => cells.find((cell) => cell.row_id === rows[r].id && cell.column_start === c)!
    const refresh = (): void => {
      ;({ rows, cells } = load())
    }
    const styleJsonOf = (cellId: string): string => (db.prepare('SELECT style_json FROM figure_cells WHERE id = ?').get(cellId) as { style_json: string }).style_json
    const styleOf = (cellId: string) => parseCellStyle(styleJsonOf(cellId))
    const patch = (cellId: string, value: object): void => applyCellStylePatches(db, [{ cellId, patchJson: JSON.stringify(value) }])

    const a = at(1, 1).id
    const b = at(1, 2).id
    db.prepare("UPDATE figure_cells SET content_type = 'text', text_value = ? WHERE id = ?").run('a long rotated label', a)

    // ---------- write: ONE call, two cells, one undo step ----------
    applyCellStylePatches(db, [
      { cellId: a, patchJson: JSON.stringify({ angle: 45, angleAnchor: { text: 'end', x: 0.5, y: 1 }, allowOverlap: true }) },
      { cellId: b, patchJson: JSON.stringify({ angle: -135, angleAnchor: { text: 'start', x: 0, y: 0.5 } }) }
    ])
    assert(styleOf(a).angle === 45 && styleOf(a).angleAnchor?.text === 'end' && styleOf(a).angleAnchor?.y === 1 && styleOf(a).allowOverlap === true, 'cell A: angle, anchor and overlap stored')
    assert(styleOf(b).angle === -135 && styleOf(b).angleAnchor?.x === 0 && styleOf(b).allowOverlap === undefined, 'cell B: angle past -90 and an anchor, no overlap')
    undo(db)
    assert(styleOf(a).angleAnchor === undefined && styleOf(a).allowOverlap === undefined && styleOf(b).angleAnchor === undefined && styleOf(a).angle === 0, 'ONE undo reverts both cells')
    redo(db)
    assert(styleOf(a).angleAnchor?.text === 'end' && styleOf(b).angle === -135, 'redo restores them')

    // ---------- changing one part, and the Reset anchor / overlap-off removals (null removes the key) ----------
    patch(a, { angleAnchor: { text: 'middle', x: 0.5, y: 1 } })
    assert(styleOf(a).angleAnchor?.text === 'middle' && styleOf(a).angleAnchor?.x === 0.5, 'the text point changes, the cell point stays')
    undo(db)
    patch(a, { angleAnchor: null })
    assert(styleOf(a).angleAnchor === undefined && !styleJsonOf(a).includes('angleAnchor'), 'Reset anchor removes the stored key')
    undo(db)
    patch(a, { allowOverlap: null })
    assert(styleOf(a).allowOverlap === undefined && !styleJsonOf(a).includes('allowOverlap'), 'overlap off removes the stored key')
    undo(db)
    assert(styleOf(a).allowOverlap === true && styleOf(a).angleAnchor?.text === 'end', 'undo restores both')

    // ---------- range paste carries both ----------
    const clipboard: CellClipboard = {
      width: 1,
      height: 1,
      cells: [{ relativeRow: 0, relativeColumn: 0, columnSpan: 1, rowSpan: 1, contentType: 'text', textValue: 'x', cropAnnotationId: null, cropFrameJson: null, frameHeightPx: null, styleJson: styleJsonOf(a), bracketValue: null, cellShapeType: null, cellShapeColor: null }],
      rowHeightOverrides: [null]
    }
    pasteRange(db, created.id, 3, 3, clipboard)
    refresh()
    assert(styleOf(at(3, 3).id).angleAnchor?.text === 'end' && styleOf(at(3, 3).id).allowOverlap === true && styleOf(at(3, 3).id).angle === 45, 'range paste carries the anchor, overlap and angle')
    undo(db)
    refresh()

    // ---------- Fill series (verbatim copy) ----------
    fillRange(db, { panelId: created.id, sourceCellIds: [a], perpendicular: false, axis: 'row', rangeStart: 2, rangeEnd: 2, forceVerbatimCopy: true })
    refresh()
    assert(cells.some((c) => c.id !== a && styleOf(c.id).angleAnchor?.text === 'end' && styleOf(c.id).allowOverlap === true), 'Fill series copies the anchor and overlap')
    undo(db)
    refresh()

    // ---------- Duplicate figure and template ----------
    const copy = createPanelFromSource(db, { sourceId: created.id, parentId: null, title: 'Copy', notes: '', tagNames: [], asTemplate: false, stripImages: false })
    assert(getPanelWithContents(db, copy.id)!.cells.some((c) => styleOf(c.id).angleAnchor?.text === 'end' && styleOf(c.id).allowOverlap === true), 'Duplicate figure carries both')
    const template = createPanelFromSource(db, { sourceId: created.id, parentId: null, title: 'Tmpl', notes: '', tagNames: [], asTemplate: true, stripImages: false })
    const fromTemplate = createPanelFromSource(db, { sourceId: template.id, parentId: null, title: 'FromTmpl', notes: '', tagNames: [], asTemplate: false, stripImages: false })
    assert(getPanelWithContents(db, fromTemplate.id)!.cells.some((c) => styleOf(c.id).angleAnchor?.text === 'end' && styleOf(c.id).allowOverlap === true), 'a template, and a figure made from it, carry both')

    // ---------- Clear formatting removes them; undo brings them back ----------
    clearCellFormatting(db, [a])
    assert(styleOf(a).angleAnchor === undefined && styleOf(a).allowOverlap === undefined && styleOf(a).angle === 0, 'Clear formatting removes angle, anchor and overlap')
    undo(db)
    assert(styleOf(a).angleAnchor?.text === 'end' && styleOf(a).allowOverlap === true, 'undo restores them')

    // ---------- Allow overlap: a rotated word does not make its row grow ----------
    const layoutFor = (): number[] => {
      const c = getPanelWithContents(db, created.id)!
      const groups = new Map(c.groups.map((g) => [g.id, g]))
      const byRow = new Map(c.rows.map((r) => [r.id, c.cells.filter((cell) => cell.row_id === r.id)]))
      return computeLayout(c.panel, c.rows, byRow, groups, lineMeasurer).rowHeights
    }
    patch(a, { angle: 90, allowOverlap: null })
    const grown = layoutFor()[1]
    patch(a, { allowOverlap: true })
    const overlap = layoutFor()[1]
    patch(a, { angle: 0, allowOverlap: true })
    const plain = layoutFor()[1]
    assert(grown > overlap, `overlap OFF at 90 degrees makes the row grow (${grown}), overlap ON does not (${overlap})`)
    assert(overlap === plain, `with overlap ON the row is as tall as the unrotated word needs (${overlap} vs ${plain})`)
    patch(a, { angle: -180, allowOverlap: null })
    const half = layoutFor()[1]
    assert(half >= plain && half <= grown, `a -180 word needs no more than its plain height: ${half}`)
    patch(a, { angle: 45, allowOverlap: true, angleAnchor: { text: 'end', x: 0.5, y: 1 } })

    // ---------- export bounds include the spill ----------
    patch(a, { angle: 10, allowOverlap: true, angleAnchor: { text: 'start', x: 0.5, y: 0.5 } })
    const c1 = getPanelWithContents(db, created.id)!
    const groups = new Map(c1.groups.map((g) => [g.id, g]))
    const byRow = new Map(c1.rows.map((r) => [r.id, c1.cells.filter((cell) => cell.row_id === r.id)]))
    const layout = computeLayout(c1.panel, c1.rows, byRow, groups, lineMeasurer)
    const totalWidth = layout.columnX[c1.panel.column_count]
    const totalHeight = layout.rowY[c1.rows.length]
    const inside = panelInkBleed(c1.rows, byRow, groups, layout, totalWidth, totalHeight, measureCtx)
    assert(inside.top === 0 && inside.left === 0 && inside.right === 0 && inside.bottom === 0, `a word pinned mid-grid that stays inside the panel needs no room: ${JSON.stringify(inside)}`)
    // pin the same long word to the top edge of the FIRST row and rotate it up (-60 degrees from its start): it leaves the panel above
    const first = c1.cells.filter((c) => c.row_id === c1.rows[0].id).sort((x, y) => x.column_start - y.column_start)[0]
    db.prepare("UPDATE figure_cells SET content_type = 'text', text_value = ? WHERE id = ?").run('a very long axis label here', first.id)
    patch(first.id, { angle: -60, allowOverlap: true, angleAnchor: { text: 'start', x: 0.5, y: 0 } })
    const c2 = getPanelWithContents(db, created.id)!
    const byRow2 = new Map(c2.rows.map((r) => [r.id, c2.cells.filter((cell) => cell.row_id === r.id)]))
    const spill = panelInkBleed(c2.rows, byRow2, groups, layout, totalWidth, totalHeight, measureCtx)
    assert(spill.top > 40, `the word spilling above the panel reserves room at the top: ${JSON.stringify(spill)}`)
    patch(first.id, { allowOverlap: null })
    const c3 = getPanelWithContents(db, created.id)!
    const byRow3 = new Map(c3.rows.map((r) => [r.id, c3.cells.filter((cell) => cell.row_id === r.id)]))
    const clipped = panelInkBleed(c3.rows, byRow3, groups, layout, totalWidth, totalHeight, measureCtx)
    assert(clipped.top === 0 && clipped.left === 0, `without Allow overlap the word is clipped as before: no room reserved: ${JSON.stringify(clipped)}`)

    // ---------- Prompt 289 (R-2): the stored tick decides the inset; the gap is 2 pt from the border, or from an INWARD tick's end ----------
    {
      const gap = (2 * 96) / 72
      const rect = { x: 0, y: 0, width: 120, height: 80 }
      const lines = [{ lineStartX: 30, totalWidth: 60 }]
      const pinTop = (): number => rotationPivot(rect, rect.y, rect.height, 'label', styleOf(b), { lines }).targetY
      patch(b, { angle: 90, angleAnchor: { text: 'start', x: 0.5, y: 0 }, allowOverlap: null })
      assert(Math.abs(pinTop() - gap) < 1e-9, `90 degrees at the top-edge midpoint: 2 pt below the border (${pinTop()})`)
      patch(b, { borders: { top: { tick: { lengthPx: 5 } } } })
      assert(Math.abs(pinTop() - (5 + gap)) < 1e-9, `an inward top tick of 5: tick length + 2 pt (${pinTop()})`)
      undo(db)
      patch(b, { borders: { top: { tick: { lengthPx: -5 } } } })
      assert(Math.abs(pinTop() - gap) < 1e-9, `an outward tick changes nothing (${pinTop()})`)
      patch(b, { borders: { top: { tick: { lengthPx: 7 } } } })
      assert(Math.abs(pinTop() - (7 + gap)) < 1e-9, 'switching the tick inward moves the text below its end')
      undo(db)
      assert(Math.abs(pinTop() - gap) < 1e-9, 'undo puts the outward tick back, and the text with it')
      patch(b, { angle: -45, angleAnchor: { text: 'end', x: 0.5, y: 0 } })
      const reach = 0.4 * styleOf(b).fontSize * Math.SQRT1_2
      assert(Math.abs(pinTop() - (reach + gap)) < 1e-9 && pinTop() < styleOf(b).fontSize, `-45 degrees: the ascender reach + 2 pt, closer than the old one font size (${pinTop()})`)
    }

    console.log('verify-angle-anchor-db: all checks passed')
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
