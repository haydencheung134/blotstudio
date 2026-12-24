// Prompt 108 (§10.4.2 rev 225) - at the database level: drawing a crop across cells of one row is ONE undo step (merge + insertion + auto neighbour
// labels + the row stretch) and undo restores everything; overwrite; merged blocks; locked / multi-row refusals; and a new Blank figure's merged
// middle row (odd / even row counts, 1 and 60 lanes) with Duplicate / template creation unchanged. Runs under Electron.
import { app } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createAnnotation } from '../src/main/db/annotationRepository'
import { createBlankPanel, createPanelFromSource, drawCropAcrossCells, getPanelWithContents, insertCropIntoCell, lockFigurePanel, mergeCells, middleRowIndexFor, splitCells } from '../src/main/db/figurePanelRepository'
import { redo, undo } from '../src/main/db/mutate'
import { computeLayout } from '../src/shared/figureLayout'
import { boxPixelRect } from '../src/shared/trendShapeDraw'
import { tryParseBoundAnnotationJson } from '../src/shared/boundAnnotationCell'
import type { CellGroupRow, FigureCellRow, FigureRowRow } from '../src/shared/figurePanelTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

function run(): void {
  const root = mkdtempSync(join(tmpdir(), 'bs-cropdraw-'))
  const db = openOrCreateProjectDatabase(root)
  try {
    db.prepare("INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES ('img', NULL, 'image', 'img', 0, 0, 'x', 'x')").run()
    db.prepare("INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, uploaded_at, last_edited_at) VALUES ('img', 'image/png', 'a.png', 100, 40, 1, 'h', 'x', 'x')").run()
    const wide = createAnnotation(db, { imageId: 'img', tool: 'rectangle', geometry: { x: 0, y: 0, width: 100, height: 40, rotationDeg: 0 } }) // aspect 2.5
    const tall = createAnnotation(db, { imageId: 'img', tool: 'rectangle', geometry: { x: 0, y: 0, width: 20, height: 40, rotationDeg: 0 } }) // aspect 0.5
    const baseline = (): number => (db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM history').get() as { n: number }).n
    const stepsSince = (id: number): number => (db.prepare('SELECT COUNT(DISTINCT command_seq) AS n FROM history WHERE id > ?').get(id) as { n: number }).n
    const snapshot = (panelId: string): string => {
      const cells = db.prepare('SELECT fc.* FROM figure_cells fc JOIN figure_rows fr ON fr.id = fc.row_id WHERE fr.panel_id = ? ORDER BY fr.row_order, fc.column_start, fc.id').all(panelId)
      const groups = db.prepare('SELECT * FROM cell_groups WHERE panel_id = ? ORDER BY id').all(panelId)
      return JSON.stringify({ cells, groups })
    }
    const load = (panelId: string) => {
      const c = getPanelWithContents(db, panelId)!
      const byRow = new Map<string, FigureCellRow[]>(c.rows.map((r) => [r.id, []]))
      for (const cell of c.cells) byRow.get(cell.row_id)?.push(cell)
      return { contents: c, rows: c.rows as FigureRowRow[], byRow, groups: new Map<string, CellGroupRow>(c.groups.map((g) => [g.id, g])) }
    }
    const at = (panelId: string, r: number, col: number): FigureCellRow => {
      const { rows, contents } = load(panelId)
      return contents.cells.find((cell) => cell.row_id === rows[r].id && cell.column_start === col)!
    }
    const widthOf = (panelId: string, box: { r0: number; r1: number; c0: number; c1: number }): number => {
      const l = load(panelId)
      return boxPixelRect(box, computeLayout(l.contents.panel, l.rows, l.byRow, l.groups, { measureLineWidth: (t: string) => t.length * 6 })).width
    }
    const rowHeight = (panelId: string, r: number): number => {
      const l = load(panelId)
      const layout = computeLayout(l.contents.panel, l.rows, l.byRow, l.groups, { measureLineWidth: (t: string) => t.length * 6 })
      return layout.rowY[r + 1] - layout.rowY[r]
    }

    // ---------- a new Blank figure: the middle row's lanes are merged ----------
    assert(middleRowIndexFor(5) === 2 && middleRowIndexFor(4) === 1 && middleRowIndexFor(6) === 2 && middleRowIndexFor(1) === 0 && middleRowIndexFor(2) === 0 && middleRowIndexFor(3) === 1, 'the middle row: odd = the centre, even = the UPPER of the two')
    for (const lanes of [1, 2, 6, 60]) {
      const mark = baseline()
      const p = createBlankPanel(db, { parentId: null, title: `blank ${lanes}`, numLanes: lanes, notes: '', tagNames: [] })
      assert(stepsSince(mark) === 1, `${lanes} lanes: creation is ONE undo step (the merge adds no step)`)
      const l = load(p.id)
      assert(l.rows.length === 5 && l.contents.cells.length === 5 * (lanes + 2), `${lanes} lanes: 5 rows (the default), every slot is a cell`)
      const middle = l.rows[2]
      const mid = l.contents.cells.filter((c) => c.row_id === middle.id)
      const lane1 = mid.find((c) => c.column_start === 1)!
      const left = mid.find((c) => c.column_start === 0)!
      const right = mid.find((c) => c.column_start === lanes + 1)!
      assert(left.column_span === 1 && left.cell_group_id === null && right.column_span === 1 && right.cell_group_id === null, `${lanes} lanes: the two label cells stay separate and unmerged`)
      if (lanes === 1) {
        assert(lane1.column_span === 1 && lane1.cell_group_id === null && l.contents.groups.length === 0, '1 lane: nothing to merge')
      } else {
        assert(lane1.column_span === lanes && lane1.cell_group_id !== null && l.contents.groups.length === 1, `${lanes} lanes: ONE merged cell spanning every lane column`)
        const g = l.contents.groups[0]
        const members = JSON.parse(g.member_cell_ids_json) as Array<{ cellId: string; originalColumnStart: number; originalRowId: string }>
        assert(g.primary_cell_id === lane1.id && members.length === lanes - 1 && members.every((m, i) => m.originalColumnStart === i + 2 && m.originalRowId === middle.id), `${lanes} lanes: group members recorded exactly as mergeCells does`)
        assert(mid.filter((c) => c.cell_group_id === g.id).length === lanes, `${lanes} lanes: every lane cell points at the group`)
        assert(l.contents.cells.filter((c) => c.cell_group_id !== null).every((c) => c.row_id === middle.id), `${lanes} lanes: no other row is merged`)
      }
      assert(undo(db) !== null && getPanelWithContents(db, p.id) === undefined && (db.prepare('SELECT COUNT(*) AS n FROM cell_groups WHERE panel_id = ?').get(p.id) as { n: number }).n === 0, `${lanes} lanes: ONE undo removes the whole figure, merge included`)
      assert(redo(db) !== null && load(p.id).contents.cells.length === 5 * (lanes + 2), `${lanes} lanes: redo brings it back`)
    }
    const six = createBlankPanel(db, { parentId: null, title: 'six', numLanes: 6, notes: '', tagNames: [] })
    // Split works, undo restores the merge
    const midCell = at(six.id, 2, 1)
    const before = snapshot(six.id)
    splitCells(db, midCell.cell_group_id!)
    assert(load(six.id).contents.groups.length === 0 && at(six.id, 2, 1).column_span === 1 && at(six.id, 2, 4).cell_group_id === null, 'the existing Split dissolves it into plain lane cells')
    assert(undo(db) !== null && snapshot(six.id) === before, 'undo of the Split restores the merged row exactly')

    // ---------- the crop goes into the merged middle cell at full width ----------
    {
      const full = createBlankPanel(db, { parentId: null, title: 'full width', numLanes: 6, notes: '', tagNames: [] })
      const cell = at(full.id, 2, 1)
      const width = widthOf(full.id, { r0: 2, r1: 2, c0: 1, c1: 6 })
      assert(width === 240, `the merged cell is 6 x 40 = 240 wide (${width})`)
      insertCropIntoCell(db, cell.id, wide.id, width)
      const after = at(full.id, 2, 1)
      assert(after.content_type === 'crop' && after.column_span === 6 && Math.abs((after.frame_height_px as number) - 96) < 1e-9, 'a crop inserted into the merged middle cell fills the full width (frame height 240 / 2.5 = 96)')
      assert(at(full.id, 2, 0).content_type === 'text' && tryParseBoundAnnotationJson(at(full.id, 2, 0).text_value) !== null && at(full.id, 2, 7).content_type === 'text', 'its neighbour labels were auto-inserted beside the merged block (left and right of the whole width)')
    }

    // ---------- duplicate / template creation unchanged; existing figures not touched ----------
    {
      const src = createBlankPanel(db, { parentId: null, title: 'src', numLanes: 4, notes: '', tagNames: [] })
      splitCells(db, at(src.id, 2, 1).cell_group_id!) // an "old style" figure: no merge
      const srcSnap = snapshot(src.id)
      const dup = createPanelFromSource(db, { sourceId: src.id, parentId: null, title: 'dup', notes: '', tagNames: [], asTemplate: false, stripImages: false })
      assert(load(dup.id).contents.groups.length === 0 && load(dup.id).contents.cells.length === load(src.id).contents.cells.length, 'Based on previous figure / Duplicate of an unmerged figure: still NO merge added')
      const tpl = createPanelFromSource(db, { sourceId: src.id, parentId: null, title: 'tpl', notes: '', tagNames: [], asTemplate: true, stripImages: true })
      assert(load(tpl.id).contents.groups.length === 0, 'From template: still no merge added')
      const merged = createBlankPanel(db, { parentId: null, title: 'merged src', numLanes: 4, notes: '', tagNames: [] })
      const dup2 = createPanelFromSource(db, { sourceId: merged.id, parentId: null, title: 'dup2', notes: '', tagNames: [], asTemplate: false, stripImages: false })
      assert(load(dup2.id).contents.groups.length === 1 && at(dup2.id, 2, 1).column_span === 4, 'a clone of a merged figure keeps its source structure (clone logic unchanged)')
      assert(snapshot(src.id) === srcSnap, 'the source figures are untouched')
    }

    // ---------- the draw: ONE undo step, undo restores everything ----------
    const p = createBlankPanel(db, { parentId: null, title: 'draw', numLanes: 6, notes: '', tagNames: [] })
    {
      const box = { r0: 0, r1: 0, c0: 2, c1: 5 }
      const width = widthOf(p.id, box)
      assert(width === 160, `4 lanes x 40 = 160 (${width})`)
      const snapBefore = snapshot(p.id)
      const rowBefore = rowHeight(p.id, 0)
      const mark = baseline()
      const result = drawCropAcrossCells(db, p.id, wide.id, box, width)
      assert(result.ok && stepsSince(mark) === 1, 'the draw is ONE undo step (merge + insertion + neighbour labels + row stretch)')
      const crop = at(p.id, 0, 2)
      assert(crop.content_type === 'crop' && crop.column_span === 4 && crop.cell_group_id !== null, 'the covered cells are merged into one crop cell')
      assert(crop.frame_height_px === 64, 'frame height = round(160 / 2.5) = 64')
      assert(JSON.parse(crop.crop_frame_json as string).leftEdgeCenter !== undefined && crop.crop_annotation_id === wide.id, 'the crop frame is the normal insertion frame')
      assert(JSON.parse(crop.style_json).borders.top.thickness === 2, 'the normal auto outline is applied')
      const hidden = [3, 4, 5].map((col) => at(p.id, 0, col))
      assert(hidden.every((c) => c.cell_group_id === crop.cell_group_id && c.content_type === 'empty'), 'the hidden members belong to the group and are empty')
      const leftLabel = at(p.id, 0, 1)
      const rightLabel = at(p.id, 0, 6)
      assert(tryParseBoundAnnotationJson(leftLabel.text_value)?.annotationId === wide.id && tryParseBoundAnnotationJson(rightLabel.text_value)?.annotationId === wide.id, 'the auto neighbour labels appear just outside the merged span (left and right)')
      assert(rowHeight(p.id, 0) === 64 && rowBefore !== 64, `the row stretched to the crop's height (${rowBefore} -> 64)`)
      assert(undo(db) !== null && snapshot(p.id) === snapBefore, 'ONE undo restores every cell and group exactly')
      assert(rowHeight(p.id, 0) === rowBefore, 'and the row height')
      assert(redo(db) !== null && at(p.id, 0, 2).content_type === 'crop' && at(p.id, 0, 2).column_span === 4, 'redo re-applies the whole draw')
      assert(undo(db) !== null, 'undo again')
    }

    // a tall crop stretches the row a lot; aspect kept
    {
      const box = { r0: 1, r1: 1, c0: 1, c1: 2 }
      const width = widthOf(p.id, box)
      assert(drawCropAcrossCells(db, p.id, tall.id, box, width).ok, 'tall crop drawn')
      assert(at(p.id, 1, 1).frame_height_px === Math.round(width / 0.5) && rowHeight(p.id, 1) === Math.round(width / 0.5), 'a tall crop (aspect 0.5): frame height = 2 x width, the row stretches to it')
      assert(undo(db) !== null, 'undone')
    }

    // the row never shrinks below what its other cells need
    {
      const tallText = at(p.id, 3, 5)
      db.prepare("UPDATE figure_cells SET content_type = 'text', text_value = ?, style_json = '{\"wrap\":false}' WHERE id = ?").run('a\nb\nc\nd\ne\nf\ng\nh', tallText.id)
      const need = rowHeight(p.id, 3)
      assert(need > 64, `the other cell needs ${need}px`)
      assert(drawCropAcrossCells(db, p.id, wide.id, { r0: 3, r1: 3, c0: 1, c1: 3 }, widthOf(p.id, { r0: 3, r1: 3, c0: 1, c1: 3 })).ok, 'a short crop drawn in that row')
      assert(rowHeight(p.id, 3) === need, 'the row keeps the height its other cell needs (never shrinks)')
      assert(undo(db) !== null, 'undone')
    }

    // overwrite: content (text, a shape, an auto label) inside the span is replaced
    {
      db.prepare("UPDATE figure_cells SET content_type = 'text', text_value = 'hello' WHERE id = ?").run(at(p.id, 4, 2).id)
      db.prepare("UPDATE figure_cells SET cell_shape_type = 'triangleAscending', cell_shape_color = '#000000' WHERE id = ?").run(at(p.id, 4, 3).id)
      // a crop already drawn at columns 0-1? use the auto label route: insert a crop at col 4 so its labels sit at cols 3 and 5
      insertCropIntoCell(db, at(p.id, 4, 4).id, wide.id, 40)
      assert(tryParseBoundAnnotationJson(at(p.id, 4, 5).text_value) !== null, 'setup: an auto label sits at column 5')
      const snap = snapshot(p.id)
      const box = { r0: 4, r1: 4, c0: 2, c1: 5 } // covers the text, the shape, the crop, and the right-hand label
      assert(drawCropAcrossCells(db, p.id, tall.id, box, widthOf(p.id, box)).ok, 'drawn over content')
      const merged = at(p.id, 4, 2)
      assert(merged.content_type === 'crop' && merged.crop_annotation_id === tall.id && merged.cell_shape_type === null && merged.text_value === null, 'the covered text / shape / old crop were replaced')
      assert(at(p.id, 4, 5).content_type === 'empty' && at(p.id, 4, 5).text_value === null, 'a neighbour label that fell INSIDE the span was cleared with the rest (it counts as content)')
      assert(tryParseBoundAnnotationJson(at(p.id, 4, 6).text_value)?.annotationId === tall.id, 'and the new labels land outside, beside the merged block')
      assert(undo(db) !== null && snapshot(p.id) === snap, 'one undo restores the overwritten content exactly')
    }

    // merged blocks already in the way are dissolved into the new one (their group rows go)
    {
      assert(mergeCells(db, p.id, [at(p.id, 3, 2).id, at(p.id, 3, 3).id]).ok, 'setup: columns 2-3 of row 3 merged')
      // a re-grown box is enough: asking for columns 3..4 must take the whole 2-3 block
      assert(drawCropAcrossCells(db, p.id, wide.id, { r0: 3, r1: 3, c0: 3, c1: 4 }, widthOf(p.id, { r0: 3, r1: 3, c0: 2, c1: 4 })).ok, 'drawn into a box that touches a merged block')
      const merged = at(p.id, 3, 2)
      assert(merged.column_span === 3 && merged.content_type === 'crop', 'the touched block was included whole (2..4)')
      assert((db.prepare('SELECT COUNT(*) AS n FROM cell_groups WHERE panel_id = ? AND primary_cell_id = ?').get(p.id, merged.id) as { n: number }).n === 1, 'one group row for the new merge (the inner one was dissolved)')
      assert(load(p.id).contents.groups.filter((g) => g.panel_id === p.id).every((g) => load(p.id).contents.cells.some((c) => c.id === g.primary_cell_id)), 'no dangling group rows')
      undo(db)
      undo(db)
    }

    // refusals
    {
      const spans = createBlankPanel(db, { parentId: null, title: 'spans', numLanes: 6, notes: '', tagNames: [] })
      // a block spanning two rows in the way
      assert(mergeCells(db, spans.id, [at(spans.id, 0, 3).id, at(spans.id, 1, 3).id]).ok, 'setup: a vertical merge')
      const refused = drawCropAcrossCells(db, spans.id, wide.id, { r0: 0, r1: 0, c0: 2, c1: 4 }, 100)
      assert(!refused.ok && /one row/.test(refused.error ?? ''), 'a row-spanning block in the way: refused with a reason, nothing written')
      assert(!drawCropAcrossCells(db, spans.id, wide.id, { r0: 0, r1: 0, c0: 2, c1: 40 }, 100).ok, 'outside the grid: refused')
      assert(!drawCropAcrossCells(db, spans.id, 'nope', { r0: 0, r1: 0, c0: 1, c1: 2 }, 100).ok, 'an unknown crop: refused')
      const lockSnap = snapshot(spans.id)
      lockFigurePanel(db, spans.id)
      let locked = false
      try {
        drawCropAcrossCells(db, spans.id, wide.id, { r0: 3, r1: 3, c0: 1, c1: 3 }, 100)
      } catch {
        locked = true
      }
      assert(locked && snapshot(spans.id) === lockSnap, 'a locked figure refuses the draw and writes nothing')
    }

    // a one-cell box is exactly an ordinary insertion
    {
      const a = createBlankPanel(db, { parentId: null, title: 'one', numLanes: 6, notes: '', tagNames: [] })
      assert(drawCropAcrossCells(db, a.id, wide.id, { r0: 0, r1: 0, c0: 3, c1: 3 }, 40).ok && at(a.id, 0, 3).content_type === 'crop' && at(a.id, 0, 3).column_span === 1 && load(a.id).contents.groups.length === 1, 'one cell: no merge, just the crop (the only group is the default middle row)')
    }
  } finally {
    db.close()
    rmSync(root, { recursive: true, force: true })
  }
}

app
  .whenReady()
  .then(() => {
    try {
      run()
      console.log('verify-crop-draw-db: all checks passed')
      app.exit(0)
    } catch (error) {
      console.error(error)
      app.exit(1)
    }
  })
  .catch((error) => {
    console.error(error)
    app.exit(1)
  })
