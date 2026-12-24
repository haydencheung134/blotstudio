// Prompt 107 (§10.6.2 rev 224) - the floating `chart` shape against a real temp library (real PNGs, real history): create / edit / Detach / Relink /
// Refresh / Align + undo / redo (each ONE step), live updates from region edits, trashed / deleted sources keep the last values, lane projection
// through a real crop cell, duplicate / template clone, copy-paste, locked figures, and unusable settings never throwing.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-chart-db.js
import { app } from 'electron'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createAnnotation } from '../src/main/db/annotationRepository'
import { alignChartToCell, attachResolvedCharts, createChartShape, describeChartSource, detachChart, listChartCropCells, listChartSources, refreshChart, relinkChart, resolveChart } from '../src/main/db/chartRepository'
import { archiveManyItems, restoreItem } from '../src/main/db/filesystemRepository'
import { createBlankPanel, createPanelFromSource, getPanelWithContents, insertCropIntoCell, lockFigurePanel, updateCropFrame } from '../src/main/db/figurePanelRepository'
import { redo, undo } from '../src/main/db/mutate'
import { applyPanelShapeStylePatch, insertPanelShape, listPanelShapesForPanel } from '../src/main/db/panelShapeRepository'
import { createQuantRegion, deleteQuantRegion, setQuantControl, updateQuantRegionGeometry } from '../src/main/db/quantificationRepository'
import { sha256Stream } from '../src/main/import/hash'
import { chartBarColour, chartBarKey, entryColour, parseChartSettings, type ResolvedChart } from '../src/shared/chartTypes'
import type { CropFrame } from '../src/shared/figureCellFrame'
import type { PanelShapeRow } from '../src/shared/panelShapeTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const near = (a: number, b: number, eps = 1e-6): boolean => Math.abs(a - b) <= eps
const W = 100
const H = 40

// A horizontal ramp (brighter to the right) so every region has a clearly different, non-zero background-subtracted value.
async function ramp(path: string, base: number, slope: number, step = 0): Promise<void> {
  const raw = Buffer.alloc(W * H)
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) raw[y * W + x] = Math.min(255, Math.round(base + x * slope + (x >= 50 ? step : 0)))
  writeFileSync(path, await sharp(raw, { raw: { width: W, height: H, channels: 1 } }).png().toBuffer())
}

async function run(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'bs-chartdb-'))
  mkdirSync(join(root, 'assets', 'originals'), { recursive: true })
  const db = openOrCreateProjectDatabase(root)
  try {
    const item = (id: string, type: string): void => {
      db.prepare('INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES (?, NULL, ?, ?, 0, 0, ?, ?)').run(id, type, id, '2026-01-01', '2026-01-01')
    }
    let tick = 0
    const image = async (id: string, setId: string | null, slot: string | null, base: number, slope: number, step = 0): Promise<void> => {
      const path = join(root, 'assets', 'originals', `${id}.png`)
      await ramp(path, base, slope, step)
      item(id, 'image')
      db.prepare(
        "INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, image_set_id, channel_slot, uploaded_at, last_edited_at) VALUES (?, 'image/png', ?, ?, ?, 1, ?, ?, ?, ?, 'x')"
      ).run(id, `${id}.png`, W, H, await sha256Stream(path), setId, slot, `2026-01-01T00:00:${String(tick++).padStart(2, '0')}`)
    }
    const baseline = (): number => (db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM history').get() as { n: number }).n
    const stepsSince = (id: number): number => (db.prepare('SELECT COUNT(DISTINCT command_seq) AS n FROM history WHERE id > ?').get(id) as { n: number }).n
    const rect = (x: number, y: number, width: number, height: number) => ({ x, y, width, height, rotationDeg: 0 })
    const resolve = async (shapeId: string): Promise<ResolvedChart> => {
      const row = db.prepare('SELECT style_json FROM panel_shapes WHERE id = ?').get(shapeId) as { style_json: string }
      return resolveChart(db, root, parseChartSettings(row.style_json)!)
    }
    const shapeRow = (shapeId: string): PanelShapeRow => db.prepare('SELECT * FROM panel_shapes WHERE id = ?').get(shapeId) as PanelShapeRow
    const settingsOf = (shapeId: string) => parseChartSettings(shapeRow(shapeId).style_json)!
    const values = (r: ResolvedChart): Array<number | null> => r.bars.map((b) => b.value)

    // ---------- library: set S (C1 target, C2 loading control), a lone image N, a second lone image M ----------
    item('S', 'imageSet')
    await image('C1', 'S', 'C1', 20, 1.5)
    await image('C2', 'S', 'C2', 10, 1, 60)
    await image('N', null, null, 20, 1.5)
    await image('M', null, null, 30, 0.8)
    const regions = async (imageId: string): Promise<string[]> => {
      createQuantRegion(db, { imageId, role: 'background', tool: 'rectangle', geometry: rect(0, 30, 6, 8) })
      const a = createQuantRegion(db, { imageId, role: 'signal', tool: 'rectangle', geometry: rect(10, 10, 20, 20) }).region
      const b = createQuantRegion(db, { imageId, role: 'signal', tool: 'rectangle', geometry: rect(65, 10, 20, 20) }).region
      return [a.id, b.id]
    }
    const [n1, n2] = await regions('N')
    await regions('M')
    await regions('C1')
    await regions('C2')

    const panel = createBlankPanel(db, { parentId: null, title: 'Chart figure', numLanes: 6, notes: '', tagNames: [] })
    const line = { borderColor: '#000000', borderThickness: 1, textColor: '#000000', fontFamily: 'Arial' }
    const geom = { x: 20, y: 300, width: 220, height: 120, fontSize: 12 }

    // ---------- sources + defaults ----------
    const sources = listChartSources(db)
    assert(sources.map((s) => s.imageId).sort().join() === ['C1', 'C2', 'M', 'N'].sort().join(), 'every image with Signal regions is a source')
    assert(describeChartSource(db, 'N')!.defaultValue === 'bs' && !describeChartSource(db, 'N')!.normalisedAvailable, 'no loading control: the default Value is Background Subtracted')
    assert(describeChartSource(db, 'C1')!.defaultValue === 'bs', 'a set without a control: Background Subtracted')
    assert(setQuantControl(db, 'C2', true).ok, 'C2 becomes the loading control')
    assert(describeChartSource(db, 'C1')!.defaultValue === 'normalised' && describeChartSource(db, 'C1')!.normalisedAvailable, 'with a loading control the default Value is Normalised')

    // ---------- create: ONE undo step, link + snapshot ----------
    let mark = baseline()
    const created = await createChartShape(db, root, { panelId: panel.id, sourceImageId: 'N', ...geom, ...line })
    assert(stepsSince(mark) === 1, 'creating a chart is one undo step')
    let s = settingsOf(created.id)
    assert(shapeRow(created.id).shape_type === 'chart' && s.sourceImageId === 'N' && s.value === 'bs' && s.regionIds === 'all' && s.startAtZero && s.barWidthPct === 60 && s.barColour === 'entry', 'defaults: linked, BS, all regions, starts at 0, 60 %, Entry colours')
    assert(s.snapshot?.bars.length === 2, 'the snapshot (last drawn values) is stored at creation')
    assert(JSON.parse(shapeRow(created.id).style_json).borderThickness === 1, 'the figure border thickness default is the axis line thickness')
    const r = await resolve(created.id)
    assert(r.state === 'live' && r.bars.length === 2 && r.bars[0].label === '1' && r.bars[1].label === '2' && r.bars[0].colourIndex === 0 && r.bars[1].colourIndex === 1, 'live: one bar per Signal region, labelled by Entry, coloured by table position')
    assert(r.bars[0].value !== null && r.bars[1].value !== null && (r.bars[1].value as number) > (r.bars[0].value as number), 'values come from the cached results (the right-hand region is brighter)')
    assert(r.valueKind === 'bs' && r.normalisedAvailable === false, 'BS chart, no normalisation offered')
    assert(undo(db) !== null && listPanelShapesForPanel(db, panel.id).length === 0, 'undo removes the chart')
    assert(redo(db) !== null && listPanelShapesForPanel(db, panel.id).length === 1, 'redo brings it back')

    // ---------- Prompt 185 (CHT-2): a colour per bar, stored on the chart, one undo step each; a chart without one is unchanged ----------
    {
      const keyA = r.bars[0].regionId
      const keyB = r.bars[1].regionId
      const oldJson = shapeRow(created.id).style_json
      assert(settingsOf(created.id).barColours === undefined && chartBarColour(settingsOf(created.id), r.bars[0], 0) === entryColour(0) && chartBarColour(settingsOf(created.id), r.bars[1], 1) === entryColour(1), 'an old chart has no per-bar colours and keeps its Entry colours')
      mark = baseline()
      applyPanelShapeStylePatch(db, created.id, JSON.stringify({ chart: { barColours: { [chartBarKey(r.bars[0], 0)]: '#112233' } } }))
      assert(stepsSince(mark) === 1, 'one bar colour is ONE undo step')
      let own = settingsOf(created.id)
      assert(own.barColours?.[keyA] === '#112233' && chartBarColour(own, r.bars[0], 0) === '#112233' && chartBarColour(own, r.bars[1], 1) === entryColour(1), 'bar 1 has its own colour, bar 2 keeps the Entry colour')
      mark = baseline()
      applyPanelShapeStylePatch(db, created.id, JSON.stringify({ chart: { barColours: { [chartBarKey(r.bars[1], 1)]: '#445566' } } }))
      own = settingsOf(created.id)
      assert(stepsSince(mark) === 1 && own.barColours?.[keyA] === '#112233' && own.barColours?.[keyB] === '#445566', 'a second bar colour merges into the map and is one undo step')
      assert(undo(db) !== null && settingsOf(created.id).barColours?.[keyB] === undefined && settingsOf(created.id).barColours?.[keyA] === '#112233', 'undo takes back only the last bar colour')
      assert(redo(db) !== null && settingsOf(created.id).barColours?.[keyB] === '#445566', 'redo puts it back')
      mark = baseline()
      applyPanelShapeStylePatch(db, created.id, JSON.stringify({ chart: { barColours: { [keyB]: null } } }))
      own = settingsOf(created.id)
      assert(stepsSince(mark) === 1 && own.barColours?.[keyB] === undefined && chartBarColour(own, r.bars[1], 1) === entryColour(1) && own.barColours?.[keyA] === '#112233', 'Reset removes one bar colour (one undo step); the other bar keeps its own')
      assert(undo(db) !== null && undo(db) !== null && undo(db) !== null && shapeRow(created.id).style_json === oldJson, 'undoing every step returns the chart to exactly what it was')
      assert(redo(db) !== null && redo(db) !== null && redo(db) !== null, 'redo of all three')
      applyPanelShapeStylePatch(db, created.id, JSON.stringify({ chart: { barColours: { [keyA]: null } } }))
      assert(chartBarColour(settingsOf(created.id), r.bars[0], 0) === entryColour(0), 'Reset on the last bar colour: back to the Entry colour')
      const single = parseChartSettings(JSON.stringify({ chart: { barColour: '#abcdef', barColours: { a: '#123456', b: 'red', c: 5 } } }))!
      assert(JSON.stringify(single.barColours) === '{"a":"#123456"}' && chartBarColour(single, { regionId: 'z', colourIndex: 0 }, 0) === '#abcdef' && chartBarColour(single, { regionId: 'a', colourIndex: 0 }, 0) === '#123456', 'a bad colour is dropped; a bar without its own takes the single chart colour')
      assert(chartBarKey({ regionId: '' }, 3) === '#3', 'a bar with no region id is keyed by position')
      // leave the chart as it was for the checks below: undo the three steps and the Reset
      assert(undo(db) !== null && undo(db) !== null && undo(db) !== null && undo(db) !== null && shapeRow(created.id).style_json === oldJson, 'the chart is back to its old settings')
    }

    // ---------- the Value options + y titles ----------
    const normChart = await createChartShape(db, root, { panelId: panel.id, sourceImageId: 'C1', ...geom, ...line })
    s = settingsOf(normChart.id)
    assert(s.value === 'normalised', 'a chart of a set with a loading control starts Normalised')
    let rn = await resolve(normChart.id)
    assert(rn.valueKind === 'normalised' && rn.controlLabel === 'C2' && rn.normalisedAvailable && rn.bars.length === 2, 'normalised: control label C2 for the y title')
    assert(rn.bars.every((b) => b.value !== null), 'normalised values present')
    applyPanelShapeStylePatch(db, normChart.id, JSON.stringify({ chart: { value: 'scaled' } }))
    rn = await resolve(normChart.id)
    assert(rn.valueKind === 'scaled' && rn.bars.every((b) => b.value !== null && b.value >= 0 && b.value <= 1), 'scaled 0-1 values lie in [0, 1]')
    assert(values(rn).includes(0) && values(rn).includes(1), 'min-max scaling puts the smallest at 0 and the largest at 1')
    applyPanelShapeStylePatch(db, normChart.id, JSON.stringify({ chart: { value: 'bs' } }))
    rn = await resolve(normChart.id)
    assert(rn.valueKind === 'bs', 'Background Subtracted again')
    applyPanelShapeStylePatch(db, normChart.id, JSON.stringify({ chart: { value: 'normalised' } }))
    assert(setQuantControl(db, 'C2', false).ok, 'the loading control is unticked')
    rn = await resolve(normChart.id)
    assert(rn.valueKind === 'bs' && !rn.normalisedAvailable, 'Normalised falls back to Background Subtracted when the control goes away')
    assert(setQuantControl(db, 'C2', true).ok, 'control restored')
    assert((await resolve(normChart.id)).valueKind === 'normalised', 'and returns when it comes back')

    // ---------- live update: editing a region changes the chart ----------
    const before = values(await resolve(created.id))
    updateQuantRegionGeometry(db, n1, JSON.stringify(rect(0, 0, 8, 8)))
    const afterEdit = await resolve(created.id)
    assert(afterEdit.state === 'live' && afterEdit.bars[0].value !== before[0], 'editing a region updates the chart')
    createQuantRegion(db, { imageId: 'N', role: 'signal', tool: 'rectangle', geometry: rect(40, 20, 15, 15) })
    assert((await resolve(created.id)).bars.length === 3, 'adding a region adds a bar')

    // ---------- the panel read attaches the resolution and refreshes the cached snapshot WITHOUT history ----------
    mark = baseline()
    const contents = await attachResolvedCharts(db, root, getPanelWithContents(db, panel.id)!)
    assert(stepsSince(mark) === 0, 'reading the panel (cache refresh) adds no undo step')
    const attached = contents.shapes.find((sh) => sh.id === created.id)!
    assert(attached.resolvedChart?.state === 'live' && attached.resolvedChart.bars.length === 3, 'the panel read carries each chart\'s resolved data')
    assert(settingsOf(created.id).snapshot?.bars.length === 3, 'the snapshot cache now holds the three bars')
    assert(shapeRow(created.id).x === geom.x && shapeRow(created.id).width === geom.width, 'the cache write never touches geometry')

    // ---------- trashed source: last values kept + notice; restore -> live ----------
    const lastValues = values(await resolve(created.id))
    archiveManyItems(db, ['N'])
    const gone = await resolve(created.id)
    assert(gone.state === 'sourceChanged' && gone.notice === 'Source changed' && JSON.stringify(values(gone)) === JSON.stringify(lastValues), 'a trashed source keeps the last drawn values and shows Source changed')
    assert(gone.lane.ok === false, 'lane alignment is off while the source is gone')
    const goneContents = await attachResolvedCharts(db, root, getPanelWithContents(db, panel.id)!)
    assert(goneContents.shapes.find((sh) => sh.id === created.id)!.resolvedChart?.state === 'sourceChanged', 'the panel read reports it, without throwing')
    restoreItem(db, 'N')
    assert((await resolve(created.id)).state === 'live', 'restoring the source makes it live again')
    // a deleted source row
    db.pragma('foreign_keys = OFF')
    const ghost = await createChartShape(db, root, { panelId: panel.id, sourceImageId: 'M', ...geom, ...line })
    const mValues = values(await resolve(ghost.id))
    db.prepare("UPDATE filesystem_items SET id = 'M-gone' WHERE id = 'M'").run()
    db.prepare("UPDATE images SET id = 'M-gone' WHERE id = 'M'").run()
    db.pragma('foreign_keys = ON')
    const ghostResolved = await resolve(ghost.id)
    assert(ghostResolved.state === 'sourceChanged' && JSON.stringify(values(ghostResolved)) === JSON.stringify(mValues), 'a source that no longer exists keeps its last values (no error)')
    db.pragma('foreign_keys = OFF')
    db.prepare("UPDATE filesystem_items SET id = 'M' WHERE id = 'M-gone'").run()
    db.prepare("UPDATE images SET id = 'M' WHERE id = 'M-gone'").run()
    db.pragma('foreign_keys = ON')

    // ---------- a chart of chosen regions: a vanished region = Source changed; Refresh = one undo step back to live ----------
    const picked = await createChartShape(db, root, { panelId: panel.id, sourceImageId: 'N', ...geom, ...line })
    applyPanelShapeStylePatch(db, picked.id, JSON.stringify({ chart: { regionIds: [n1, n2] } }))
    assert((await resolve(picked.id)).state === 'live' && (await resolve(picked.id)).bars.length === 2, 'a chart of chosen regions plots just those')
    await attachResolvedCharts(db, root, getPanelWithContents(db, panel.id)!) // the panel read refreshes the cached last-drawn values
    deleteQuantRegion(db, n2)
    const changed = await resolve(picked.id)
    assert(changed.state === 'sourceChanged' && changed.bars.length === 2, 'a vanished region: Source changed, last drawn values kept')
    mark = baseline()
    await refreshChart(db, root, picked.id)
    assert(stepsSince(mark) === 1, 'Refresh is one undo step')
    const refreshed = await resolve(picked.id)
    assert(refreshed.state === 'live' && settingsOf(picked.id).regionIds === 'all' && refreshed.bars.length === 2, 'Refresh re-reads the source: back to all of its regions')
    assert(undo(db) !== null && (await resolve(picked.id)).state === 'sourceChanged', 'undo restores the Source changed state')
    assert(redo(db) !== null && (await resolve(picked.id)).state === 'live', 'redo re-applies Refresh')
    const detachedFromRefresh = await (async () => {
      try {
        await refreshChart(db, root, 'nonexistent')
        return false
      } catch {
        return true
      }
    })()
    assert(detachedFromRefresh, 'Refresh of a missing chart reports an error, never a crash')

    // ---------- Detach: freezes the numbers, one undo step ----------
    const frozenValues = values(await resolve(created.id))
    mark = baseline()
    await detachChart(db, root, created.id)
    assert(stepsSince(mark) === 1, 'Detach is one undo step')
    s = settingsOf(created.id)
    assert(s.sourceImageId === null && s.snapshot !== undefined && JSON.stringify(s.snapshot.bars.map((b) => b.value)) === JSON.stringify(frozenValues), 'Detach stores a snapshot of the current numbers and removes the link')
    updateQuantRegionGeometry(db, n1, JSON.stringify(rect(60, 20, 20, 15)))
    const detached = await resolve(created.id)
    assert(detached.state === 'detached' && JSON.stringify(values(detached)) === JSON.stringify(frozenValues), 'after Detach, editing the source changes nothing')
    assert(detached.lane.ok === false && detached.bars.length === frozenValues.length, 'a detached chart cannot align and keeps all bars')
    assert(undo(db) !== null, 'undo the region edit made after Detach')
    assert(undo(db) !== null && settingsOf(created.id).sourceImageId === 'N', 'undo re-links it')
    assert(redo(db) !== null && settingsOf(created.id).sourceImageId === null, 'redo detaches again')
    assert(redo(db) !== null, 'redo the region edit')

    // ---------- Relink: pick another source, one undo step; alignment dropped ----------
    mark = baseline()
    await relinkChart(db, root, created.id, 'M')
    assert(stepsSince(mark) === 1, 'Relink is one undo step')
    s = settingsOf(created.id)
    assert(s.sourceImageId === 'M' && s.regionIds === 'all' && s.alignCellId === null, 'relinked to M, all regions, alignment cleared')
    const relinked = await resolve(created.id)
    assert(relinked.state === 'live' && relinked.sourceName === 'M' && relinked.bars.length === 2, 'live again, from the new source')
    let relinkRejected = false
    try {
      await relinkChart(db, root, created.id, 'no-such-image')
    } catch {
      relinkRejected = true
    }
    assert(relinkRejected, 'relinking to an image with no regions is rejected')

    // ---------- lane alignment through a real crop cell ----------
    // the annotation covers the whole image, so the crop frame runs along the image's full width: x -> x / 100 exactly
    const ann = createAnnotation(db, { imageId: 'N', tool: 'rectangle', geometry: rect(0, 0, 100, 40) })
    const contents2 = getPanelWithContents(db, panel.id)!
    const rowIds = contents2.rows.map((row) => row.id)
    const cropCell = contents2.cells.find((cell) => cell.row_id === rowIds[0] && cell.column_start === 2)!
    insertCropIntoCell(db, cropCell.id, ann.id, 90)
    const chartAligned = await createChartShape(db, root, { panelId: panel.id, sourceImageId: 'N', ...geom, ...line })
    const options = listChartCropCells(db, panel.id, 'N')
    assert(options.length === 1 && options[0].ok && options[0].cellId === cropCell.id, 'the figure\'s crop of the SAME image is offered')
    assert(listChartCropCells(db, panel.id, 'M')[0].ok === false && /different image/.test(listChartCropCells(db, panel.id, 'M')[0].reason ?? ''), 'a crop of another image is disabled, with a reason')
    mark = baseline()
    alignChartToCell(db, chartAligned.id, cropCell.id, { x: 100, y: 300, width: 250, height: 120 })
    assert(stepsSince(mark) === 1, 'aligning (style + geometry) is one undo step')
    assert(shapeRow(chartAligned.id).x === 100 && shapeRow(chartAligned.id).width === 250, 'the chart is placed over the cell in the same step')
    let ra = await resolve(chartAligned.id)
    assert(ra.lane.ok && ra.bars.every((b) => b.laneU !== null), 'aligned: every region has a lane fraction')
    const centreOf = (id: string): number => {
      const g = JSON.parse((db.prepare('SELECT geometry_json FROM quantification_regions WHERE id = ?').get(id) as { geometry_json: string }).geometry_json) as { x: number; width: number }
      return g.x + g.width / 2
    }
    const regionsOfN = db.prepare("SELECT id FROM quantification_regions WHERE image_id = 'N' AND role = 'signal' ORDER BY entry_number").all() as Array<{ id: string }>
    for (const [i, region] of regionsOfN.entries()) assert(near(ra.bars[i].laneU as number, centreOf(region.id) / 100, 1e-6), `unrotated full-width crop: lane fraction = x / 100 (region ${i + 1})`)
    // pan + zoom the cell: the frame covers x 20..60 -> fractions re-derive
    const zoomedFrame: CropFrame = { leftEdgeCenter: { x: 20, y: 20 }, rightEdgeCenter: { x: 60, y: 20 } }
    updateCropFrame(db, cropCell.id, JSON.stringify(zoomedFrame))
    ra = await resolve(chartAligned.id)
    for (const [i, region] of regionsOfN.entries()) assert(near(ra.bars[i].laneU as number, (centreOf(region.id) - 20) / 40, 1e-6), `panned/zoomed cell: fraction = (x - 20) / 40 (region ${i + 1})`)
    // rotated a quarter turn: still available; the cell's x axis now runs down the image
    updateCropFrame(db, cropCell.id, JSON.stringify({ leftEdgeCenter: { x: 50, y: 0 }, rightEdgeCenter: { x: 50, y: 40 } } satisfies CropFrame))
    ra = await resolve(chartAligned.id)
    assert(ra.lane.ok, 'a quarter turn is allowed')
    // rotated beyond a quarter turn: disabled with a reason; bars fall back to even spacing (no lane fractions)
    updateCropFrame(db, cropCell.id, JSON.stringify({ leftEdgeCenter: { x: 100, y: 20 }, rightEdgeCenter: { x: 0, y: 20 } } satisfies CropFrame))
    ra = await resolve(chartAligned.id)
    assert(!ra.lane.ok && /quarter turn/.test(ra.lane.reason ?? '') && ra.bars.every((b) => b.laneU === null), 'beyond a quarter turn: alignment disabled with a reason, no lane fractions')
    updateCropFrame(db, cropCell.id, JSON.stringify({ leftEdgeCenter: { x: 0, y: 20 }, rightEdgeCenter: { x: 100, y: 20 } } satisfies CropFrame))
    assert((await resolve(chartAligned.id)).lane.ok, 'back to unrotated: available again')
    // a crop of a DIFFERENT image: rejected by the write
    const annM = createAnnotation(db, { imageId: 'M', tool: 'rectangle', geometry: rect(0, 0, 100, 40) })
    const otherCell = contents2.cells.find((cell) => cell.row_id === rowIds[0] && cell.column_start === 3)!
    insertCropIntoCell(db, otherCell.id, annM.id, 90)
    let mismatch = false
    try {
      alignChartToCell(db, chartAligned.id, otherCell.id)
    } catch (error) {
      mismatch = /different image/.test((error as Error).message)
    }
    assert(mismatch, 'aligning to a crop of another image is rejected with the reason')
    let noCrop = false
    try {
      alignChartToCell(db, chartAligned.id, contents2.cells.find((cell) => cell.row_id === rowIds[1] && cell.column_start === 2)!.id)
    } catch (error) {
      noCrop = /no crop/.test((error as Error).message)
    }
    assert(noCrop, 'aligning to an empty cell is rejected with the reason')
    assert(undo(db) !== null, 'undo (the last crop edits are history too)')
    redo(db)

    // ---------- duplicate figure / template: shapes come with it; the aligned cell is remapped ----------
    const dup = createPanelFromSource(db, { sourceId: panel.id, parentId: null, title: 'Dup', notes: '', tagNames: [], asTemplate: false, stripImages: false })
    const dupContents = getPanelWithContents(db, dup.id)!
    const dupCharts = dupContents.shapes.filter((sh) => sh.shape_type === 'chart')
    const srcCharts = listPanelShapesForPanel(db, panel.id).filter((sh) => sh.shape_type === 'chart')
    assert(dupCharts.length === srcCharts.length && srcCharts.length >= 4, `the duplicate carries every chart (${dupCharts.length})`)
    assert(dupContents.shapes.length === listPanelShapesForPanel(db, panel.id).length, 'and every other shape too')
    const dupAligned = dupCharts.find((sh) => parseChartSettings(sh.style_json)?.alignCellId)!
    const dupCrop = dupContents.cells.find((cell) => cell.content_type === 'crop' && cell.crop_annotation_id === ann.id)!
    assert(parseChartSettings(dupAligned.style_json)!.alignCellId === dupCrop.id && dupCrop.id !== cropCell.id, 'the duplicate\'s chart is aligned to the duplicate\'s OWN cell')
    assert(dupAligned.id !== chartAligned.id && dupAligned.created_at === shapeRow(chartAligned.id).created_at, 'new ids, stacking order (created_at) kept')
    const tpl = createPanelFromSource(db, { sourceId: panel.id, parentId: null, title: 'Tpl', notes: '', tagNames: [], asTemplate: true, stripImages: true })
    const tplCharts = getPanelWithContents(db, tpl.id)!.shapes.filter((sh) => sh.shape_type === 'chart')
    assert(tplCharts.length === srcCharts.length && tplCharts.every((sh) => parseChartSettings(sh.style_json)?.alignCellId === null), 'a template keeps the charts; a stripped crop cell cannot stay aligned')
    assert(tplCharts.every((sh) => parseChartSettings(sh.style_json)?.sourceImageId === parseChartSettings(srcCharts.find((c) => c.created_at === sh.created_at)!.style_json)?.sourceImageId), 'the link to the source image is kept')

    // ---------- copy / paste (Ctrl+C / Ctrl+V = insertPanelShape with the copied style) ----------
    const copyOf = shapeRow(chartAligned.id)
    mark = baseline()
    const pasted = insertPanelShape(db, { panelId: panel.id, shapeType: 'chart', x: copyOf.x + 20, y: copyOf.y + 20, width: copyOf.width, height: copyOf.height, rotationDeg: copyOf.rotation_deg, styleJson: copyOf.style_json })
    assert(stepsSince(mark) === 1 && (await resolve(pasted.id)).bars.length === 2, 'a pasted chart is one step and still live-linked')
    assert(undo(db) !== null && db.prepare('SELECT 1 FROM panel_shapes WHERE id = ?').get(pasted.id) === undefined, 'undo removes the pasted chart')

    // ---------- locked figures: every chart write is refused ----------
    const lockPanel = createBlankPanel(db, { parentId: null, title: 'Locked', numLanes: 3, notes: '', tagNames: [] })
    const lockedChart = await createChartShape(db, root, { panelId: lockPanel.id, sourceImageId: 'N', ...geom, ...line })
    lockFigurePanel(db, lockPanel.id)
    let lockedRefused = 0
    for (const attempt of [
      () => detachChart(db, root, lockedChart.id),
      () => relinkChart(db, root, lockedChart.id, 'M'),
      () => refreshChart(db, root, lockedChart.id),
      () => Promise.resolve(alignChartToCell(db, lockedChart.id, null)),
      () => createChartShape(db, root, { panelId: lockPanel.id, sourceImageId: 'N', ...geom, ...line })
    ]) {
      try {
        await attempt()
      } catch {
        lockedRefused += 1
      }
    }
    assert(lockedRefused === 5, `a locked figure refuses Detach / Relink / Refresh / Align / Create (${lockedRefused}/5)`)

    // ---------- unusable settings never throw ----------
    const badPanel = createBlankPanel(db, { parentId: null, title: 'Bad', numLanes: 2, notes: '', tagNames: [] })
    for (const bad of ['{"chart":5}', '{}', 'not json', '{"chart":{"sourceImageId":"N","regionIds":7,"value":9,"snapshot":"x"}}']) {
      insertPanelShape(db, { panelId: badPanel.id, shapeType: 'chart', x: 0, y: 0, width: 100, height: 80, rotationDeg: 0, styleJson: bad })
    }
    const badContents = await attachResolvedCharts(db, root, getPanelWithContents(db, badPanel.id)!)
    assert(badContents.shapes.length === 4, 'four unusable charts load')
    const bads = badContents.shapes.map((sh) => sh.resolvedChart)
    assert(bads.filter((x) => x === null).length === 3 && bads.filter((x) => x?.state === 'live').length === 1, 'three have no settings (Unavailable); the tolerant one resolves live with defaults')
  } finally {
    db.close()
    rmSync(root, { recursive: true, force: true })
  }
}

app
  .whenReady()
  .then(async () => {
    try {
      await run()
      console.log('verify-chart-db: all checks passed')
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
