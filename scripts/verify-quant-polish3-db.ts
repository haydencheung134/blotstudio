// Prompt 113 (§8.9.15) - at the database level: a group move, an arrow-key nudge RUN, an Alt-drag duplicate, Add to figure and Save as new figure are each ONE
// undo step and undo restores everything exactly; a nudge run folds into one step (and any other write / a pause / another selection ends it); a locked
// figure is refused; Raw integrated is the chart's default and fallback with no Background (live-linked); the new chart figure's cells, merges and chart flag.
// Runs under Electron.
import { app } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createBlankPanel, getPanelWithContents, lockFigurePanel } from '../src/main/db/figurePanelRepository'
import { createQuantRegion, createQuantRegions, listQuantRegions, moveQuantRegions } from '../src/main/db/quantificationRepository'
import { describeChartSource, resolveChart } from '../src/main/db/chartRepository'
import { addChartRowToFigure, createChartFigure } from '../src/main/db/quantFigureRepository'
import { getHistoryStatus, mutateMany, redo, undo } from '../src/main/db/mutate'
import { moveRegionsAsGroup, nudgeDelta, nudgeMergeKey, planDuplicates, type MovableRegion } from '../src/shared/quantRegionMove'
import { defaultChartSettings, parseChartSettings } from '../src/shared/chartTypes'
import { parseCellStyle } from '../src/shared/figureCellStyle'
import { planChartFigure, planChartRow } from '../src/shared/quantChartFigure'
import { computeLayout } from '../src/shared/figureLayout'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

async function run(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'bs-qpolish3-'))
  const db = openOrCreateProjectDatabase(root)
  try {
    db.prepare("INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES ('img', NULL, 'image', 'blot', 0, 0, 'x', 'x')").run()
    db.prepare("INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, uploaded_at, last_edited_at) VALUES ('img', 'image/png', 'a.png', 400, 200, 1, 'h', 'x', 'x')").run()
    const rectGeo = (x: number, y: number) => ({ x, y, width: 30, height: 20, rotationDeg: 0 })
    // The number of undo steps in effect (steps that have been undone are not counted): undo everything, then redo it all back.
    const steps = (): number => {
      let n = 0
      while (getHistoryStatus(db).canUndo) {
        undo(db)
        n += 1
      }
      for (let i = 0; i < n; i += 1) redo(db)
      return n
    }
    const regionsNow = () => listQuantRegions(db, 'img')
    const geometries = (): string => JSON.stringify(regionsNow().map((r) => [r.id, r.role, r.entry_number, r.geometry_json]))
    const cache = (): void => {
      // measured values are cached (results_stale = 0) so no image decoding is needed: raw integrated density 100 * (entry+1) for signals, 30 for the Background
      let n = 0
      for (const r of regionsNow()) {
        const raw = r.role === 'background' ? 3000 : 1000 * (++n)
        db.prepare('UPDATE quantification_regions SET raw_integrated_density = ?, pixel_count = 600, mean_per_pixel = ?, results_stale = 0 WHERE id = ?').run(raw, raw / 600, r.id)
      }
    }

    // ---- three Signal regions ----
    createQuantRegions(db, 'img', [{ tool: 'rectangle', geometry: rectGeo(20, 20) }, { tool: 'rectangle', geometry: rectGeo(80, 20) }, { tool: 'rectangle', geometry: rectGeo(140, 20) }])
    const ids = regionsNow().map((r) => r.id)
    assert(ids.length === 3 && regionsNow().map((r) => r.entry_number).join() === '1,2,3', 'three Signal regions, entries 1,2,3')
    const movable = (): MovableRegion[] => regionsNow().map((r) => ({ id: r.id, tool: r.tool, geometry: JSON.parse(r.geometry_json), entryNumber: r.entry_number }))
    const toMoves = (m: ReturnType<typeof moveRegionsAsGroup>['moved']) => m.map((x) => ({ id: x.id, geometryJson: JSON.stringify(x.geometry) }))

    // ---- GROUP MOVE: one step; undo restores all ----
    const before = geometries()
    const mark = steps()
    moveQuantRegions(db, toMoves(moveRegionsAsGroup(movable(), { x: 25, y: 30 }, 400, 200).moved))
    assert(steps() === mark + 1, 'a group move is ONE undo step (not one per region)')
    const moved = regionsNow().map((r) => JSON.parse(r.geometry_json) as { x: number; y: number })
    assert(moved.map((g) => g.x).join() === '45,105,165' && moved.every((g) => g.y === 50), 'all three moved by the same delta, layout kept')
    assert(regionsNow().every((r) => r.results_stale === 1), 'their cached results are invalidated')
    undo(db)
    assert(geometries() === before.replace(/"results_stale":\d/g, '') || geometries() === before, 'undo restores every region exactly')
    redo(db)
    assert(regionsNow().map((r) => (JSON.parse(r.geometry_json) as { x: number }).x).join() === '45,105,165', 'redo re-applies the whole group')
    undo(db)

    // ---- NUDGE RUN: many presses -> one step ----
    const key = nudgeMergeKey('img', ids)
    const markRun = steps()
    for (let i = 0; i < 7; i += 1) moveQuantRegions(db, toMoves(moveRegionsAsGroup(movable(), nudgeDelta('ArrowRight', false), 400, 200).moved), key)
    assert(steps() === markRun + 1, `seven arrow presses on the same selection = ONE undo step (got ${steps() - markRun})`)
    assert(regionsNow().map((r) => (JSON.parse(r.geometry_json) as { x: number }).x).join() === '27,87,147', 'all seven nudges applied (1 px each)')
    moveQuantRegions(db, toMoves(moveRegionsAsGroup(movable(), nudgeDelta('ArrowDown', true), 400, 200).moved), key)
    assert(steps() === markRun + 1 && regionsNow().every((r) => (JSON.parse(r.geometry_json) as { y: number }).y === 30), 'a Shift-press (10 px) joins the same run')
    undo(db)
    assert(geometries() === before.replace(/"results_stale":\d/g, '') || geometries() === before, 'ONE undo reverts the whole nudge run to where it started')
    assert(regionsNow().map((r) => (JSON.parse(r.geometry_json) as { x: number }).x).join() === '20,80,140', 'back at the original positions')
    redo(db)
    undo(db)
    // after an undo a new nudge is a NEW step (the run does not reach back across an undo)
    moveQuantRegions(db, toMoves(moveRegionsAsGroup(movable(), nudgeDelta('ArrowLeft', false), 400, 200).moved), key)
    assert(steps() === markRun + 1, 'after undo, the next nudge starts a fresh step in place of the undone one')
    undo(db)
    // a different selection / a different write / a pause ends the run
    const markB = steps()
    moveQuantRegions(db, toMoves(moveRegionsAsGroup(movable().slice(0, 1), nudgeDelta('ArrowRight', false), 400, 200).moved), nudgeMergeKey('img', [ids[0]]))
    moveQuantRegions(db, toMoves(moveRegionsAsGroup(movable(), nudgeDelta('ArrowRight', false), 400, 200).moved), key)
    assert(steps() === markB + 2, 'nudging a DIFFERENT selection starts a new step')
    moveQuantRegions(db, toMoves(moveRegionsAsGroup(movable(), nudgeDelta('ArrowRight', false), 400, 200).moved), key)
    db.prepare("UPDATE quantification_regions SET results_stale = 1 WHERE id = ?").run(ids[0])
    mutateMany(db, [{ tableName: 'quantification_regions', entityId: ids[2], updateFn: () => db.prepare('UPDATE quantification_regions SET results_stale = 1 WHERE id = ?').run(ids[2]) }])
    moveQuantRegions(db, toMoves(moveRegionsAsGroup(movable(), nudgeDelta('ArrowRight', false), 400, 200).moved), key)
    assert(steps() === markB + 4, 'any other write in between ends the run (the key run restarts as a new step)')
    // the window: a pause longer than the window ends the run
    const markW = steps()
    const firstOf = (): MovableRegion[] => movable().slice(0, 1)
    const mv = (): void => mutateMany(db, [{ tableName: 'quantification_regions', entityId: ids[0], updateFn: () => db.prepare('UPDATE quantification_regions SET geometry_json = ? WHERE id = ?').run(JSON.stringify(moveRegionsAsGroup(firstOf(), { x: 1, y: 0 }, 400, 200).moved[0].geometry), ids[0]) }], { mergeKey: 'w', mergeWindowMs: 20 })
    mv()
    mv()
    assert(steps() === markW + 1, 'within the window: merged')
    await new Promise((r) => setTimeout(r, 40))
    mv()
    assert(steps() === markW + 2, 'after a pause longer than the window: a new step')
    while (steps() > mark) undo(db) // back to the start
    assert(regionsNow().map((r) => (JSON.parse(r.geometry_json) as { x: number }).x).join() === '20,80,140', 'everything undoes back to the start')

    // ---- ALT-DRAG DUPLICATE: copies are Signal, consecutive Entry numbers, ONE step ----
    const base = geometries()
    const markD = steps()
    const selection = movable().filter((m) => m.id !== ids[1]) // two of the three (entries 1 and 3)
    const plan = planDuplicates(selection, { x: 0, y: 60 }, 400, 200)
    createQuantRegions(db, 'img', plan)
    assert(steps() === markD + 1, 'Alt-drag duplicate of several regions = ONE undo step')
    const after = regionsNow()
    assert(after.length === 5 && after.map((r) => r.entry_number).join() === '1,2,3,4,5' && after.every((r) => r.role === 'signal'), 'five Signal regions; the copies are numbered 4 and 5 (consecutive)')
    assert(after.slice(0, 3).map((r) => r.geometry_json).join() === regionsNow().slice(0, 3).map((r) => r.geometry_json).join() && geometries().startsWith(base.slice(0, base.length - 1)), 'the originals are untouched')
    assert(after.slice(3).map((r) => (JSON.parse(r.geometry_json) as { x: number }).x).join() === '20,140' && after.slice(3).every((r) => (JSON.parse(r.geometry_json) as { y: number }).y === 80), 'copies sit at the dragged position, in the source Entry order (1 then 3)')
    undo(db)
    assert(geometries() === base, 'undo removes both copies and leaves the originals exactly as they were')
    // a Background duplicated becomes a Signal
    const bg = createQuantRegion(db, { imageId: 'img', role: 'background', tool: 'rectangle', geometry: rectGeo(200, 100) })
    const markBg = steps()
    createQuantRegions(db, 'img', planDuplicates([{ id: bg.region.id, tool: 'rectangle', geometry: rectGeo(200, 100), entryNumber: null }], { x: 10, y: 10 }, 400, 200))
    assert(steps() === markBg + 1 && regionsNow().filter((r) => r.role === 'signal').length === 4 && regionsNow().filter((r) => r.role === 'background').length === 1, 'a Background duplicated is created as a Signal; the Background stays')
    undo(db)

    // ---- RAW INTEGRATED: default and fallback with no Background; live-linked ----
    undo(db) // remove the Background again
    assert(regionsNow().every((r) => r.role === 'signal'), 'no Background')
    cache()
    const source = describeChartSource(db, 'img')!
    assert(source.defaultValue === 'raw', `the chart source defaults to Raw integrated with no Background (got ${source.defaultValue})`)
    const settings = { ...defaultChartSettings(12), sourceImageId: 'img', value: 'bs' as const }
    const resolvedNoBg = await resolveChart(db, root, settings)
    assert(resolvedNoBg.valueKind === 'raw' && resolvedNoBg.hasBackground === false, 'a Background-Subtracted chart FALLS BACK to Raw integrated when there is no Background')
    assert(resolvedNoBg.bars.map((b) => b.value).join() === '1000,2000,3000', 'the bars plot the raw integrated densities')
    assert((await resolveChart(db, root, { ...settings, value: 'normalised' })).valueKind === 'raw' && (await resolveChart(db, root, { ...settings, value: 'scaled' })).valueKind === 'raw', 'Normalised / Scaled with no Background fall back to raw too')
    assert((await resolveChart(db, root, { ...settings, value: 'raw' })).valueKind === 'raw', 'Raw chosen explicitly')
    // a Background appears: the SAME stored chart (value 'bs') now plots Background Subtracted - live link, no stored change
    createQuantRegion(db, { imageId: 'img', role: 'background', tool: 'rectangle', geometry: rectGeo(300, 120) })
    cache()
    const withBg = await resolveChart(db, root, settings)
    assert(withBg.valueKind === 'bs' && withBg.hasBackground && withBg.bars.every((b) => b.value !== null) && withBg.bars.map((b) => b.value).join() !== '1000,2000,3000', 'with a Background the same chart plots Background Subtracted again (existing behaviour kept)')
    assert(describeChartSource(db, 'img')!.defaultValue === 'bs', 'with a Background the default stays Background Subtracted')
    assert((await resolveChart(db, root, { ...settings, value: 'raw' })).bars.map((b) => b.value).join() === '1000,2000,3000', 'Raw integrated is still choosable with a Background')
    undo(db) // remove the Background
    cache()

    // ---- ADD TO FIGURE: ONE new merged row at the bottom + the chart, ONE step ----
    const fig = createBlankPanel(db, { parentId: null, title: 'Fig', numLanes: 4, notes: '', tagNames: [] })
    const style = { fontSize: 12, borderColor: '#000000', borderThickness: 1, textColor: '#000000', fontFamily: 'Arial' }
    const rowsBefore = (db.prepare('SELECT COUNT(*) AS n FROM figure_rows WHERE panel_id = ?').get(fig.id) as { n: number }).n
    const cellsBefore = (db.prepare('SELECT COUNT(*) AS n FROM figure_cells').get() as { n: number }).n
    const editedBefore = (db.prepare('SELECT last_edited_at FROM filesystem_items WHERE id = ?').get(fig.id) as { last_edited_at: string }).last_edited_at
    const markA = steps()
    cache() // steps() undoes / redoes everything, which restores snapshots with stale cached results: re-cache the measurements
    const plan2 = planChartRow(400, { width: 200, height: 110 })
    const added = await addChartRowToFigure(db, root, { panelId: fig.id, sourceImageId: 'img', rowHeight: plan2.rowHeight, chart: plan2.chart, ...style })
    assert(steps() === markA + 1, 'Add to figure = ONE undo step (row + cells + merge + chart together)')
    const c = getPanelWithContents(db, fig.id)!
    assert(c.rows.length === rowsBefore + 1, 'one new row')
    const newRow = c.rows[c.rows.length - 1]
    assert(newRow.id === added.rowId && newRow.row_order === rowsBefore && newRow.height_override === plan2.rowHeight, 'appended at the BOTTOM, sized to the chart')
    const newCells = c.cells.filter((x) => x.row_id === newRow.id)
    const primary = newCells.find((x) => x.column_start === 0)!
    assert(newCells.length === 6 && primary.column_span === 6 && newCells.every((x) => x.cell_group_id === primary.cell_group_id && x.cell_group_id !== null), 'merged across ALL 6 columns (4 lanes + 2 label columns): one primary spanning 6, five members in the same group')
    assert(c.groups.some((g) => g.id === primary.cell_group_id && g.primary_cell_id === primary.id && (JSON.parse(g.member_cell_ids_json) as unknown[]).length === 5), 'a proper merge group')
    const shape = c.shapes.find((s) => s.id === added.shapeId)!
    const chartSettings = parseChartSettings(shape.style_json)!
    assert(shape.shape_type === 'chart' && shape.x === plan2.chart.x && shape.y === plan2.chart.y && chartSettings.sourceImageId === 'img' && chartSettings.alignCellId === null, 'the chart is placed over the new row and is NOT tied to any crop / lane alignment')
    assert(chartSettings.value === 'raw' && chartSettings.textInCells !== true, 'it takes the source default (Raw here); its text is part of the chart (not in cells)')
    const layout = computeLayout(c.panel, c.rows, new Map(c.rows.map((r) => [r.id, c.cells.filter((x) => x.row_id === r.id)])), new Map(c.groups.map((g) => [g.id, g])), { measureLineWidth: (t: string) => t.length * 6 })
    assert(near(layout.rowY[c.rows.length] - layout.rowY[c.rows.length - 1], plan2.rowHeight, 1), 'the new row is as tall as planned in the layout')
    assert((db.prepare('SELECT last_edited_at FROM filesystem_items WHERE id = ?').get(fig.id) as { last_edited_at: string }).last_edited_at > editedBefore, "the figure's Date Edited advanced (one canonical touch, same step)")
    undo(db)
    const c2 = getPanelWithContents(db, fig.id)!
    assert(c2.rows.length === rowsBefore && c2.shapes.length === 0 && (db.prepare('SELECT COUNT(*) AS n FROM figure_cells').get() as { n: number }).n === cellsBefore && c2.groups.length === 1, 'undo removes the row, its cells, its merge group and the chart - the figure is exactly as before')
    assert((db.prepare('SELECT last_edited_at FROM filesystem_items WHERE id = ?').get(fig.id) as { last_edited_at: string }).last_edited_at === editedBefore, 'and Date Edited is restored')
    redo(db)
    assert(getPanelWithContents(db, fig.id)!.rows.length === rowsBefore + 1, 'redo brings it back')
    undo(db)
    // locked: refused, nothing written
    lockFigurePanel(db, fig.id)
    const markL = steps()
    cache() // steps() undoes / redoes everything, which restores snapshots with stale cached results: re-cache the measurements
    let refused = false
    try {
      await addChartRowToFigure(db, root, { panelId: fig.id, sourceImageId: 'img', rowHeight: 100, chart: { x: 0, y: 0, width: 100, height: 80 }, ...style })
    } catch {
      refused = true
    }
    assert(refused && steps() === markL && getPanelWithContents(db, fig.id)!.rows.length === rowsBefore, 'a LOCKED figure is refused and nothing is written')
    undo(db) // unlock

    // ---- SAVE AS NEW FIGURE ----
    const labels = regionsNow().map((r) => String(r.entry_number))
    const spec = planChartFigure({ fontSize: 12, title: 'blot - C1', yTitle: 'Raw integrated density (a.u.)', barLabels: labels, leftMargin: 24 })
    const figCountBefore = (db.prepare("SELECT COUNT(*) AS n FROM filesystem_items WHERE type = 'figurePanel'").get() as { n: number }).n
    const markN = steps()
    cache() // steps() undoes / redoes everything, which restores snapshots with stale cached results: re-cache the measurements
    const created = await createChartFigure(db, root, { parentId: null, name: 'blot - C1 chart', sourceImageId: 'img', value: 'raw', spec, ...style })
    assert(steps() === markN + 1, 'Save as new figure = ONE undo step (the figure, its grid, the text cells and the chart)')
    const item = db.prepare('SELECT type, name, parent_id, is_archived FROM filesystem_items WHERE id = ?').get(created.id) as { type: string; name: string; parent_id: string | null; is_archived: number }
    assert(item.type === 'figurePanel' && item.name === 'blot - C1 chart' && item.is_archived === 0, 'a NEW figure entity with the default name')
    const nf = getPanelWithContents(db, created.id)!
    const columns = spec.columnWidths.length
    assert(nf.panel.column_count === columns && JSON.stringify(JSON.parse(nf.panel.column_widths_json)) === JSON.stringify(spec.columnWidths), 'the planned columns')
    assert(nf.rows.length === 3 && nf.cells.length === 3 * columns, 'three rows, a cell in every column')
    assert(nf.rows.map((r) => r.height_override).join() === spec.rows.map((r) => r.height).join(), 'planned row heights')
    const cellAt = (row: number, col: number) => nf.cells.find((x) => x.row_id === nf.rows[row].id && x.column_start === col)!
    const titleCell = cellAt(0, 0)
    assert(titleCell.content_type === 'text' && titleCell.text_value === 'blot - C1' && titleCell.column_span === columns && titleCell.cell_group_id !== null, 'the title cell: editable text, merged across the whole row')
    const yCell = cellAt(1, 0)
    assert(yCell.content_type === 'text' && yCell.text_value === 'Raw integrated density (a.u.)' && parseCellStyle(yCell.style_json).angle === -90, 'the y-axis title: a rotated text cell at the left')
    const plot = cellAt(1, 2)
    assert(cellAt(1, 1).column_span === 1 && cellAt(1, 1).cell_group_id === null && cellAt(1, 1).content_type === 'empty', 'column 1 is its own unmerged tick-number cell')
    assert(plot.content_type === 'empty' && plot.text_value === null && plot.column_span === columns - 2 && plot.cell_group_id !== null, 'the plot area is ONE empty merged cell starting at column 2 and spanning columns - 2')
    assert(cellAt(1, 0).column_span === 1 && cellAt(1, 0).cell_group_id === null, 'the y title cell is a separate unmerged cell')
    const rowGroups = nf.groups.filter((g) => g.primary_cell_id === plot.id)
    assert(nf.groups.length === 2 && rowGroups.length === 1 && (JSON.parse(rowGroups[0].member_cell_ids_json) as unknown[]).length === columns - 3, 'cell_groups: the title group and exactly one plot group with columns - 3 members')
    for (let c = 3; c < columns; c += 1) assert(cellAt(1, c).cell_group_id === plot.cell_group_id && cellAt(1, c).content_type === 'empty', `row 1 column ${c} is a covered member of the plot group`)
    for (let i = 0; i < labels.length; i += 1) {
      const cell = cellAt(2, spec.barColumns[i])
      assert(cell.content_type === 'text' && cell.text_value === labels[i] && cell.column_span === 1 && cell.cell_group_id === null, `x-label cell ${i + 1} (column ${spec.barColumns[i]}) holds Entry ${labels[i]} as an ordinary unmerged text cell`)
    }
    assert(cellAt(2, 0).content_type === 'empty' && cellAt(2, 1).content_type === 'empty' && cellAt(2, columns - 1).content_type === 'empty', 'the other cells of the label row are empty')
    const chartShape = nf.shapes[0]
    const cs = parseChartSettings(chartShape.style_json)!
    assert(nf.shapes.length === 1 && chartShape.shape_type === 'chart' && cs.textInCells === true && cs.sourceImageId === 'img' && cs.value === 'raw', 'the chart draws bars / axes / ticks only (textInCells), stays LIVE-LINKED to the source')
    const lay = computeLayout(nf.panel, nf.rows, new Map(nf.rows.map((r) => [r.id, nf.cells.filter((x) => x.row_id === r.id)])), new Map(nf.groups.map((g) => [g.id, g])), { measureLineWidth: (t: string) => t.length * 6 })
    assert(near(chartShape.x, lay.columnX[1], 1), 'the chart starts at the axis gutter column (right after the y-title column)')
    assert(near(chartShape.y, lay.rowY[1], 1) && near(chartShape.height, lay.rowY[2] - lay.rowY[1], 1), 'and exactly covers the chart row')
    undo(db)
    assert(db.prepare('SELECT 1 FROM filesystem_items WHERE id = ?').get(created.id) === undefined && (db.prepare("SELECT COUNT(*) AS n FROM filesystem_items WHERE type = 'figurePanel'").get() as { n: number }).n === figCountBefore, 'undo removes the whole new figure')
    assert((db.prepare('SELECT COUNT(*) AS n FROM figure_cells WHERE row_id IN (SELECT id FROM figure_rows WHERE panel_id = ?)').get(created.id) as { n: number }).n === 0 && (db.prepare('SELECT COUNT(*) AS n FROM panel_shapes WHERE panel_id = ?').get(created.id) as { n: number }).n === 0, 'no rows / cells / chart left behind')
    redo(db)
    assert(db.prepare('SELECT 1 FROM filesystem_items WHERE id = ?').get(created.id) !== undefined, 'redo brings the figure back')
    assert((db.pragma('foreign_key_check') as unknown[]).length === 0 && db.pragma('integrity_check', { simple: true }) === 'ok', 'foreign_key_check + integrity_check clean')
  } finally {
    db.close()
    rmSync(root, { recursive: true, force: true })
  }
}

function near(a: number, b: number, eps = 1e-6): boolean {
  return Math.abs(a - b) <= eps
}

void app.whenReady().then(async () => {
  try {
    await run()
    console.log('verify-quant-polish3-db: all checks passed')
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  }
})
