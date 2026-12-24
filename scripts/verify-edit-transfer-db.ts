// §8.3.4.1 — Copy all edits / Paste all edits against a real database: everything copied lands
// correctly, links are remapped, a paste is ONE history step, undo removes it all and redo restores it,
// locked source crops arrive unlocked, figures are untouched (unless a ticked, differing Orientation
// reorients the target). Runs under Electron like the other DB scripts.
import { app } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { captureEditSnapshot, inspectTransferTarget, pasteEditSnapshot } from '../src/main/db/editTransferRepository'
import { createBlankPanel } from '../src/main/db/figurePanelRepository'
import { getHistoryStatus, redo, undo } from '../src/main/db/mutate'
import type { EditSnapshot, PasteEditsItems } from '../src/shared/editTransferTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const ALL: PasteEditsItems = { crops: true, marks: true, regions: true, adjustments: true, orientation: true, channelAppearance: true, imageTags: true, imageResolution: true }
const NONE: PasteEditsItems = { crops: false, marks: false, regions: false, adjustments: false, orientation: false, channelAppearance: false, imageTags: false, imageResolution: false }
const only = (items: Partial<PasteEditsItems>): PasteEditsItems => ({ ...NONE, ...items })
const rectJson = (x: number, y: number, w: number, h: number): string => JSON.stringify({ x, y, width: w, height: h, rotationDeg: 0 })

function run(): void {
  const root = mkdtempSync(join(tmpdir(), 'bs-transfer-'))
  const db = openOrCreateProjectDatabase(root)
  try {
    const item = (id: string, type: string, name: string, parent: string | null = null): void => {
      db.prepare('INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES (?, ?, ?, ?, 0, 0, ?, ?)').run(id, parent, type, name, '2026-01-01', '2026-01-01')
    }
    const image = (id: string, name: string, w: number, h: number, extra: { setId?: string; slot?: string; orientation?: number; hash?: string; gamma?: number } = {}): void => {
      item(id, 'image', name)
      db.prepare(
        "INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, gamma, contrast, brightness, inverted, orientation, image_set_id, channel_slot, uploaded_at, last_edited_at) VALUES (?, 'image/png', ?, ?, ?, 1, ?, ?, 1, 1, 0, ?, ?, ?, 'x', 'x')"
      ).run(id, `${id}.png`, w, h, extra.hash ?? `hash-${id}`, extra.gamma ?? 1, extra.orientation ?? 0, extra.setId ?? null, extra.slot ?? null)
      db.prepare('UPDATE images SET display_gamma = ? WHERE id = ?').run(extra.gamma ?? 1, id) // Prompt 133: the Adjustments item carries display_gamma
    }
    const crop = (id: string, imageId: string, tool: string, geometry: string, extra: { entry?: string; protein?: string; locked?: number; group?: string | null; linked?: string | null; lc?: number; lcLink?: string | null; mw?: number | null; notes?: string } = {}): void => {
      db.prepare(
        "INSERT INTO annotations (id, image_id, name, entry_name, protein_name, tool, geometry_json, replicate_group_id, is_loading_control, linked_loading_control_id, expected_mw_kda, is_locked, notes, linked_group_id, is_orphaned, created_at, last_edited_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'x', 'x')"
      ).run(id, imageId, '', extra.entry ?? '', extra.protein ?? '', tool, geometry, extra.group ?? null, extra.lc ?? 0, extra.lcLink ?? null, extra.mw ?? null, extra.locked ?? 0, extra.notes ?? '', extra.linked ?? null)
    }
    const steps = (): number => (db.prepare('SELECT COUNT(DISTINCT command_seq) AS n FROM history').get() as { n: number }).n
    const count = (sql: string, ...args: unknown[]): number => (db.prepare(sql).get(...args) as { n: number }).n
    const rows = <T,>(sql: string, ...args: unknown[]): T[] => db.prepare(sql).all(...args) as T[]
    const paste = (snapshot: EditSnapshot, targetId: string, items: PasteEditsItems = ALL, mode: 'keep' | 'scale' = 'keep', extra: { layerMap?: Record<string, string | null>; backgroundChoice?: 'keep' | 'copied' } = {}) =>
      pasteEditSnapshot(db, { snapshot, targetId, items, mode, ...extra })

    // --- source A: 3000x2000, gamma 1.7, locked + tagged crops, a loading-control link, marks, regions ----
    db.prepare("INSERT INTO tags (id, name) VALUES ('t1', 'treated')").run()
    db.prepare("INSERT INTO tags (id, name) VALUES ('t2', 'Mouse')").run()
    image('A', 'blot_A', 3000, 2000, { gamma: 1.7 })
    db.prepare("UPDATE images SET quant_inverted = 1, resolution_x = 4, resolution_y = 4, resolution_units = 'px_per_unit', resolution_unit_name = 'µm' WHERE id = 'A'").run()
    db.prepare("INSERT INTO filesystem_image_tags (image_id, tag_id) VALUES ('A', 't1'), ('A', 't2')").run()
    crop('a1', 'A', 'rectangle', rectJson(100, 100, 400, 200), { entry: 'p53', protein: 'p53', locked: 1, group: 'g1', mw: 53, notes: 'note one' })
    crop('a2', 'A', 'lineCrop', JSON.stringify({ leftPoint: { x: 600, y: 300 }, rightPoint: { x: 1000, y: 300 }, halfWidth: 60 }), { entry: 'p53 (1)', protein: 'GAPDH', lc: 1 })
    crop('a3', 'A', 'twoLineRect', JSON.stringify({ leftPoint: { x: 1200, y: 300 }, rightPoint: { x: 1600, y: 300 }, halfWidth: 80 }), { entry: 'Untitled crop', lcLink: 'a2' })
    crop('aOutside', 'A', 'rectangle', rectJson(2500, 1500, 400, 300), { entry: 'far crop' })
    db.prepare("INSERT INTO annotation_tags (annotation_id, tag_id) VALUES ('a1', 't1')").run()
    db.prepare("INSERT INTO mw_marks (id, image_id, position_x, position_y, value_kda, label_offset_x, label_offset_y, auto_attach) VALUES ('m1', 'A', 200, 400, 55, 30, -10, 1)").run()
    db.prepare("INSERT INTO mw_marks (id, image_id, position_x, position_y, value_kda, label_offset_x, label_offset_y, auto_attach) VALUES ('m2', 'A', 2800, 1900, 25, 0, 0, 0)").run()
    db.prepare("INSERT INTO mw_mark_crops (mw_mark_id, annotation_id) VALUES ('m1', 'a1')").run()
    db.prepare("INSERT INTO quantification_regions (id, image_id, role, tool, geometry_json, entry_number, created_at, last_edited_at, raw_integrated_density, pixel_count, mean_per_pixel, results_stale) VALUES ('q1', 'A', 'signal', 'rectangle', ?, 1, 'x', 'x', 123.0, 80000, 1.5, 0)").run(rectJson(100, 100, 400, 200))
    db.prepare("INSERT INTO quantification_regions (id, image_id, role, tool, geometry_json, entry_number, created_at, last_edited_at) VALUES ('q2', 'A', 'signal', 'rectangle', ?, 2, 'x', 'x')").run(rectJson(600, 100, 400, 200))
    db.prepare("INSERT INTO quantification_regions (id, image_id, role, tool, geometry_json, entry_number, created_at, last_edited_at) VALUES ('qbg', 'A', 'background', 'rectangle', ?, NULL, 'x', 'x')").run(rectJson(0, 0, 100, 100))

    // A figure that uses the source crop: it must stay untouched by a paste.
    const figure = createBlankPanel(db, { parentId: null, title: 'Fig', numLanes: 1, notes: '', tagNames: [] })
    const cellId = (db.prepare('SELECT c.id FROM figure_cells c JOIN figure_rows r ON r.id = c.row_id WHERE r.panel_id = ? LIMIT 1').get(figure.id) as { id: string }).id
    db.prepare("UPDATE figure_cells SET content_type = 'crop', crop_annotation_id = 'a1', crop_frame_json = ? WHERE id = ?").run(JSON.stringify({ leftEdgeCenter: { x: 100, y: 200 }, rightEdgeCenter: { x: 500, y: 200 } }), cellId)

    // --- capture is read-only, deep, and records source facts -------------------------------------------------
    const stepsBeforeCopy = steps()
    const snapshot = captureEditSnapshot(db, 'image', 'A')!
    assert(steps() === stepsBeforeCopy, 'copy writes nothing')
    assert(snapshot.images[0].crops.length === 4 && snapshot.images[0].marks.length === 2 && snapshot.images[0].regions.length === 3, 'bundle counts')
    assert(snapshot.images[0].contentHash === 'hash-A' && snapshot.images[0].pixelWidth === 3000 && snapshot.images[0].orientation === 0 && snapshot.sourceName === 'blot_A', 'source hash, size, orientation, name recorded')
    assert(snapshot.images[0].marks.find((m) => m.id === 'm1')!.cropIds.join() === 'a1', 'in-bundle crop link kept at capture')
    db.prepare("UPDATE annotations SET entry_name = 'changed later' WHERE id = 'a1'").run()
    assert(snapshot.images[0].crops.find((c) => c.id === 'a1')!.entryName === 'p53', 'the snapshot is a deep clone: later edits do not affect it')
    db.prepare("UPDATE annotations SET entry_name = 'p53' WHERE id = 'a1'").run()

    // --- paste onto a same-size target B -----------------------------------------------------------------------
    image('B', 'blot_B', 3000, 2000)
    db.prepare("INSERT INTO tags (id, name) VALUES ('t3', 'other')").run()
    db.prepare("INSERT INTO filesystem_image_tags (image_id, tag_id) VALUES ('B', 't3'), ('B', 't1')").run()
    crop('b1', 'B', 'rectangle', rectJson(50, 50, 100, 100), { entry: 'existing' })
    const figureEditedBefore = (db.prepare('SELECT last_edited_at FROM filesystem_items WHERE id = ?').get(figure.id) as { last_edited_at: string }).last_edited_at
    const figureCellsBefore = JSON.stringify(rows('SELECT * FROM figure_cells ORDER BY id'))
    const before = steps()
    const result = paste(snapshot, 'B')
    assert(result.ok && result.crops === 4 && result.marks === 2 && result.regions === 3, `paste result: ${JSON.stringify(result)}`)
    assert(steps() === before + 1, `one history step (${steps() - before})`)
    assert(count('SELECT COUNT(*) AS n FROM annotations WHERE image_id = ?', 'B') === 5, 'pasted crops are added; the existing one stays')
    assert((db.prepare('SELECT entry_name FROM annotations WHERE id = ?').get('b1') as { entry_name: string }).entry_name === 'existing', 'nothing existing is changed')
    const pasted = rows<{ id: string; entry_name: string; protein_name: string; is_locked: number; tool: string; notes: string; replicate_group_id: string | null; expected_mw_kda: number | null; is_loading_control: number; linked_loading_control_id: string | null; geometry_json: string }>(
      "SELECT * FROM annotations WHERE image_id = 'B' AND id <> 'b1' ORDER BY entry_name"
    )
    assert(pasted.filter((p) => p.is_locked === 1).length === 1 && pasted.find((p) => p.notes === 'note one')!.is_locked === 1, 'rev 189: a locked source crop arrives LOCKED (lock state is preserved); the others stay unlocked')
    assert(pasted.every((p) => !['a1', 'a2', 'a3', 'aOutside'].includes(p.id)), 'fresh ids')
    const names = pasted.map((p) => p.entry_name).sort().join('|')
    assert(names === ['Untitled crop', 'far crop (1)', 'p53 (2)', 'p53 (3)'].sort().join('|'), `entry names: unique, (k) stripped, Untitled unchanged: ${names}`)
    const p53 = pasted.find((p) => p.entry_name === 'p53 (2)' || p.entry_name === 'p53 (3)')!
    assert(pasted.some((p) => p.protein_name === 'GAPDH') && pasted.some((p) => p.protein_name === 'p53'), 'protein names unchanged')
    const first = pasted.find((p) => p.notes === 'note one')!
    assert(first.replicate_group_id === 'g1' && first.expected_mw_kda === 53, 'group, expected MW and notes copied')
    assert(count('SELECT COUNT(*) AS n FROM annotation_tags WHERE annotation_id = ?', first.id) === 1, 'tags copied')
    const lcSource = pasted.find((p) => p.is_loading_control === 1)!
    const lcDependent = pasted.find((p) => p.entry_name === 'Untitled crop')!
    assert(lcDependent.linked_loading_control_id === lcSource.id, 'loading-control link remapped inside the bundle')
    assert(p53.geometry_json.length > 0, 'geometry stored')
    const marks = rows<{ id: string; position_x: number; value_kda: number | null; label_offset_x: number }>("SELECT * FROM mw_marks WHERE image_id = 'B' ORDER BY value_kda")
    assert(marks.length === 2 && marks[1].value_kda === 55 && marks[1].label_offset_x === 30, 'MW marks copied with value and label offset')
    const link = rows<{ mw_mark_id: string; annotation_id: string }>("SELECT * FROM mw_mark_crops WHERE mw_mark_id = ?", marks[1].id)
    assert(link.length === 1 && link[0].annotation_id === first.id, 'MW mark link points at the PASTED crop')
    const regions = rows<{ role: string; entry_number: number | null; raw_integrated_density: number | null; pixel_count: number | null; results_stale: number }>(
      "SELECT * FROM quantification_regions WHERE image_id = 'B' ORDER BY entry_number"
    )
    assert(regions.length === 3 && regions.filter((r) => r.role === 'background').length === 1, 'signal + background regions copied')
    assert(regions.every((r) => r.raw_integrated_density === null && r.pixel_count === null && r.results_stale === 1), 'cached quantification results are NOT copied')
    assert(regions.filter((r) => r.role === 'signal').map((r) => r.entry_number).join() === '1,2', 'signal entry numbers are dense')
    const bImage = db.prepare('SELECT display_gamma FROM images WHERE id = ?').get('B') as { display_gamma: number }
    assert(bImage.display_gamma === 1.7, 'adjustments copied (display_gamma)')
    const bExtra = db.prepare('SELECT quant_inverted, resolution_x, resolution_units, resolution_unit_name FROM images WHERE id = ?').get('B') as { quant_inverted: number; resolution_x: number; resolution_units: string; resolution_unit_name: string }
    assert(bExtra.quant_inverted === 1, 'quant_inverted copied with the regions')
    assert(bExtra.resolution_x === 4 && bExtra.resolution_units === 'px_per_unit' && bExtra.resolution_unit_name === 'µm', 'equal sizes: resolution copied as it is')
    const bTags = rows<{ name: string }>('SELECT t.name FROM filesystem_image_tags x JOIN tags t ON t.id = x.tag_id WHERE x.image_id = ? ORDER BY t.name', 'B').map((r) => r.name)
    assert(bTags.join() === 'Mouse,other,treated' || bTags.join() === 'Mouse,other,treated'.split(',').sort().join(), `tag union: added Mouse, kept other + treated, no duplicate: ${bTags}`)
    assert(JSON.stringify(rows('SELECT * FROM figure_cells ORDER BY id')) === figureCellsBefore, 'no figure cell touched')
    assert((db.prepare('SELECT last_edited_at FROM filesystem_items WHERE id = ?').get(figure.id) as { last_edited_at: string }).last_edited_at === figureEditedBefore, 'figures untouched (Date Edited unchanged)')
    assert(count('SELECT COUNT(*) AS n FROM annotations WHERE id IN (?, ?, ?, ?)', 'a1', 'a2', 'a3', 'aOutside') === 4 && count("SELECT is_locked AS n FROM annotations WHERE id = 'a1'") === 1, 'the source is unchanged (still locked)')

    // undo removes it all; redo restores it
    const afterPaste = JSON.stringify([rows('SELECT * FROM annotations ORDER BY id'), rows('SELECT * FROM mw_marks ORDER BY id'), rows('SELECT * FROM mw_mark_crops ORDER BY mw_mark_id, annotation_id'), rows('SELECT * FROM quantification_regions ORDER BY id'), rows('SELECT * FROM annotation_tags ORDER BY annotation_id'), rows('SELECT display_gamma, last_edited_at FROM images ORDER BY id')])
    assert(undo(db) !== null, 'undo')
    assert(count('SELECT COUNT(*) AS n FROM annotations WHERE image_id = ?', 'B') === 1 && count('SELECT COUNT(*) AS n FROM mw_marks WHERE image_id = ?', 'B') === 0 && count('SELECT COUNT(*) AS n FROM quantification_regions WHERE image_id = ?', 'B') === 0, 'one undo removes every pasted crop, mark and region')
    assert((db.prepare('SELECT display_gamma FROM images WHERE id = ?').get('B') as { display_gamma: number }).display_gamma === 1, 'undo restores the adjustments')
    assert(getHistoryStatus(db).canRedo, 'redo available')
    assert(redo(db) !== null, 'redo')
    const afterRedo = JSON.stringify([rows('SELECT * FROM annotations ORDER BY id'), rows('SELECT * FROM mw_marks ORDER BY id'), rows('SELECT * FROM mw_mark_crops ORDER BY mw_mark_id, annotation_id'), rows('SELECT * FROM quantification_regions ORDER BY id'), rows('SELECT * FROM annotation_tags ORDER BY annotation_id'), rows('SELECT display_gamma, last_edited_at FROM images ORDER BY id')])
    assert(afterRedo === afterPaste, 'redo restores exactly what the paste wrote')
    assert(undo(db) !== null, 'undo again (leave B as it was)')

    // --- item checkboxes: only the ticked items are pasted ------------------------------------------------------
    const crude = paste(snapshot, 'B', only({ marks: true }))
    assert(crude.ok && crude.crops === 0 && crude.marks === 2 && crude.regions === 0, 'unticked items are not pasted')
    assert(count('SELECT COUNT(*) AS n FROM mw_mark_crops WHERE mw_mark_id IN (SELECT id FROM mw_marks WHERE image_id = ?)', 'B') === 0, 'with Crops unticked no MW link is made (out-of-bundle links dropped)')
    assert((db.prepare('SELECT gamma FROM images WHERE id = ?').get('B') as { gamma: number }).gamma === 1, 'Adjustments unticked leaves them alone')
    undo(db)

    // --- target already has a Background: it is kept, the copied one skipped; entry numbers follow --------------------
    db.prepare("INSERT INTO quantification_regions (id, image_id, role, tool, geometry_json, entry_number, created_at, last_edited_at) VALUES ('bq1', 'B', 'signal', 'rectangle', ?, 1, 'x', 'x')").run(rectJson(1, 1, 5, 5))
    db.prepare("INSERT INTO quantification_regions (id, image_id, role, tool, geometry_json, entry_number, created_at, last_edited_at) VALUES ('bbg', 'B', 'background', 'rectangle', ?, NULL, 'x', 'x')").run(rectJson(9, 9, 5, 5))
    const withBackground = paste(snapshot, 'B', only({ regions: true }))
    assert(withBackground.ok && withBackground.regions === 2, `default Keep: the copied Background is skipped when the target has one: ${JSON.stringify(withBackground)}`)
    assert(db.prepare("SELECT id FROM quantification_regions WHERE id = 'bbg'").get() !== undefined, 'Keep leaves the target Background untouched')
    assert(rows<{ entry_number: number }>("SELECT entry_number FROM quantification_regions WHERE image_id = 'B' AND role = 'signal' ORDER BY entry_number").map((r) => r.entry_number).join() === '1,2,3', 'pasted signals are numbered after the existing ones')
    assert(count("SELECT COUNT(*) AS n FROM quantification_regions WHERE image_id = 'B' AND role = 'background'") === 1, 'still exactly one Background')
    undo(db)
    const useCopied = paste(snapshot, 'B', only({ regions: true }), 'keep', { backgroundChoice: 'copied' })
    assert(useCopied.ok && useCopied.regions === 3, `Use copied: all three regions pasted: ${JSON.stringify(useCopied)}`)
    assert(db.prepare("SELECT id FROM quantification_regions WHERE id = 'bbg'").get() === undefined, "Use copied deletes the target's Background")
    assert(count("SELECT COUNT(*) AS n FROM quantification_regions WHERE image_id = 'B' AND role = 'background'") === 1, 'still exactly one Background')
    undo(db)
    assert(db.prepare("SELECT id FROM quantification_regions WHERE id = 'bbg'").get() !== undefined && count("SELECT COUNT(*) AS n FROM quantification_regions WHERE image_id = 'B'") === 2, 'ONE undo restores the original Background and removes the pasted regions')
    db.prepare("DELETE FROM quantification_regions WHERE id IN ('bq1', 'bbg')").run()

    // --- different size: keep + clamp vs scale ---------------------------------------------------------------------
    image('C', 'blot_C', 1500, 1000) // same aspect, half size
    const keepResult = paste(snapshot, 'C', only({ crops: true, marks: true }), 'keep')
    assert(keepResult.ok, 'keep paste')
    const keptFar = JSON.parse((db.prepare("SELECT geometry_json FROM annotations WHERE image_id = 'C' AND entry_name LIKE 'far crop%'").get() as { geometry_json: string }).geometry_json) as { x: number; y: number; width: number }
    assert(keptFar.x === 1100 && keptFar.width === 400, `keep: clamped inside, never resized: ${JSON.stringify(keptFar)}`)
    undo(db)
    const scaleResult = paste(snapshot, 'C', only({ crops: true, marks: true, regions: true }), 'scale')
    assert(scaleResult.ok, 'scale paste')
    const scaledFar = JSON.parse((db.prepare("SELECT geometry_json FROM annotations WHERE image_id = 'C' AND entry_name LIKE 'far crop%'").get() as { geometry_json: string }).geometry_json) as { x: number; y: number; width: number; height: number }
    assert(scaledFar.x === 1250 && scaledFar.y === 750 && scaledFar.width === 200 && scaledFar.height === 150, `scale: coordinates AND size halved: ${JSON.stringify(scaledFar)}`)
    const scaledMark = db.prepare("SELECT position_x, label_offset_x FROM mw_marks WHERE image_id = 'C' AND value_kda = 55").get() as { position_x: number; label_offset_x: number }
    assert(scaledMark.position_x === 100 && scaledMark.label_offset_x === 15, 'mark position and label offset scaled')
    undo(db)

    // --- orientation: a differing target is reoriented like the buttons, in the same single step ------------------------
    image('D', 'blot_D', 2000, 3000, { orientation: 1 }) // oriented size is 2000x3000 (a quarter turn of 3000x2000)
    crop('d1', 'D', 'rectangle', rectJson(100, 200, 300, 100), { entry: 'on D' })
    const sourceRotated = captureEditSnapshot(db, 'image', 'A')!
    sourceRotated.images[0].orientation = 0
    const oriented = paste(sourceRotated, 'D')
    assert(oriented.ok, 'orientation paste')
    const dRow = db.prepare('SELECT orientation, pixel_width, pixel_height FROM images WHERE id = ?').get('D') as { orientation: number; pixel_width: number; pixel_height: number }
    assert(dRow.orientation === 0 && dRow.pixel_width === 3000 && dRow.pixel_height === 2000, `target brought to the source orientation and size: ${JSON.stringify(dRow)}`)
    const d1 = JSON.parse((db.prepare("SELECT geometry_json FROM annotations WHERE id = 'd1'").get() as { geometry_json: string }).geometry_json) as { x: number; y: number; width: number; height: number }
    assert(d1.width === 300 && d1.height === 100 && !(d1.x === 100 && d1.y === 200), `the target's existing crop followed the picture: ${JSON.stringify(d1)}`)
    undo(db)
    const dBack = db.prepare('SELECT orientation, pixel_width FROM images WHERE id = ?').get('D') as { orientation: number; pixel_width: number }
    assert(dBack.orientation === 1 && dBack.pixel_width === 2000, 'undo restores orientation and size')
    assert(JSON.parse((db.prepare("SELECT geometry_json FROM annotations WHERE id = 'd1'").get() as { geometry_json: string }).geometry_json).x === 100, 'undo restores the existing crop')
    assert(count("SELECT COUNT(*) AS n FROM annotations WHERE image_id = 'D'") === 1, 'ONE undo reverts the reorientation and every pasted crop together (a single history step)')

    // --- image sets: channel order mapping, fresh linked groups, hidden channels -----------------------------------------
    item('S1', 'imageSet', 'set source')
    image('s1c1', 'src C1', 1000, 800, { setId: 'S1', slot: 'C1' })
    image('s1c2', 'src C2', 1000, 800, { setId: 'S1', slot: 'C2' })
    image('s1c3', 'src C3', 1000, 800, { setId: 'S1', slot: 'C3' })
    crop('sa1', 's1c1', 'rectangle', rectJson(10, 10, 100, 100), { entry: 'region', linked: 'G1' })
    crop('sa2', 's1c2', 'rectangle', rectJson(10, 10, 100, 100), { entry: 'region', linked: 'G1' })
    crop('sa3', 's1c3', 'rectangle', rectJson(10, 10, 100, 100), { entry: 'region', linked: 'G1' })
    db.prepare("INSERT INTO annotation_hidden_channels (annotation_id, image_id) VALUES ('sa1', 's1c2')").run()
    db.prepare("INSERT INTO annotation_hidden_channels (annotation_id, image_id) VALUES ('sa1', 's1c3')").run()
    db.prepare("INSERT INTO mw_marks (id, image_id, position_x, position_y, value_kda, linked_group_id) VALUES ('sm1', 's1c1', 5, 5, 40, 'MG'), ('sm2', 's1c2', 5, 5, 40, 'MG')").run()
    item('S2', 'imageSet', 'set target')
    image('s2c1', 'tgt C1', 1000, 800, { setId: 'S2', slot: 'C1' })
    image('s2c2', 'tgt C2', 1000, 800, { setId: 'S2', slot: 'C2' })
    const setSnapshot = captureEditSnapshot(db, 'set', 'S1')!
    assert(setSnapshot.images.length === 3 && setSnapshot.images.map((i) => i.channelSlot).join() === 'C1,C2,C3', 'set snapshot in channel order')
    const target = inspectTransferTarget(db, 'S2')!
    assert(target.kind === 'set' && target.images.length === 2, 'target set layers')
    assert(paste(setSnapshot, 's2c1').ok === false, 'a set bundle is refused on a lone image')
    assert(paste(captureEditSnapshot(db, 'image', 'A')!, 'S2').ok === false, 'an image bundle is refused on a set')
    const setResult = paste(setSnapshot, 'S2')
    assert(setResult.ok && setResult.crops === 2 && setResult.marks === 2, `source layer C3 has no target and is skipped: ${JSON.stringify(setResult)}`)
    const groups = rows<{ linked_group_id: string | null; image_id: string }>("SELECT linked_group_id, image_id FROM annotations WHERE image_id IN ('s2c1', 's2c2')")
    assert(groups.length === 2 && groups[0].linked_group_id !== null && groups[0].linked_group_id === groups[1].linked_group_id && groups[0].linked_group_id !== 'G1', 'fresh linked group id, grouping preserved')
    const names2 = rows<{ entry_name: string }>("SELECT entry_name FROM annotations WHERE image_id IN ('s2c1', 's2c2')").map((r) => r.entry_name)
    assert(names2[0] === names2[1] && names2[0] === 'region (1)', `one region keeps one name across its channels: ${names2}`)
    const hidden = rows<{ annotation_id: string; image_id: string }>('SELECT * FROM annotation_hidden_channels WHERE annotation_id IN (SELECT id FROM annotations WHERE image_id IN (?, ?))', 's2c1', 's2c2')
    assert(hidden.length === 1 && hidden[0].image_id === 's2c2', `hidden-channel rows travel only when both channels are mapped (C3 had no target): ${JSON.stringify(hidden)}`)
    const mg = rows<{ linked_group_id: string | null }>("SELECT linked_group_id FROM mw_marks WHERE image_id IN ('s2c1', 's2c2')")
    assert(mg.length === 2 && mg[0].linked_group_id !== null && mg[0].linked_group_id === mg[1].linked_group_id && mg[0].linked_group_id !== 'MG', 'MW mark linked groups remapped')
    undo(db)
    assert(count("SELECT COUNT(*) AS n FROM annotations WHERE image_id IN ('s2c1', 's2c2')") === 0 && count("SELECT COUNT(*) AS n FROM mw_marks WHERE image_id IN ('s2c1', 's2c2')") === 0, 'ONE undo removes the whole set paste (a single history step)')

    // --- rev 189: orphaned carriers, lock state, layer mapping, appearance, per-layer tags/resolution ---------------------
    item('S3', 'imageSet', 'set source 3')
    image('s3c1', 'src3 C1', 1000, 800, { setId: 'S3', slot: 'C1' })
    image('s3c2', 'src3 C2', 1000, 800, { setId: 'S3', slot: 'C2' })
    image('s3c3', 'src3 C3', 1000, 800, { setId: 'S3', slot: 'C3' })
    db.prepare("UPDATE images SET channel_title = 'DAPI', channel_color = '#0000ff', channel_tint_off = 0 WHERE id = 's3c1'").run()
    db.prepare("UPDATE images SET channel_title = 'GFP', channel_color = '#00ff00', channel_tint_off = 0 WHERE id = 's3c2'").run()
    db.prepare("UPDATE images SET channel_title = 'RFP', channel_color = '#ff0000', channel_tint_off = 1 WHERE id = 's3c3'").run()
    db.prepare("INSERT INTO filesystem_image_tags (image_id, tag_id) VALUES ('s3c1', 't1'), ('s3c2', 't2')").run()
    db.prepare("UPDATE images SET resolution_x = 2, resolution_y = 2, resolution_units = 'px_per_unit', resolution_unit_name = 'µm' WHERE id = 's3c1'").run()
    // region R1 on C1+C2 (locked on C1); region R2 only on C3; an orphaned carrier on C2 (region R3)
    crop('r1c1', 's3c1', 'rectangle', rectJson(10, 10, 100, 100), { entry: 'R1', linked: 'R1G', locked: 1 })
    crop('r1c2', 's3c2', 'rectangle', rectJson(10, 10, 100, 100), { entry: 'R1', linked: 'R1G' })
    crop('r2c3', 's3c3', 'rectangle', rectJson(20, 20, 100, 100), { entry: 'R2', linked: 'R2G' })
    crop('r3c2', 's3c2', 'rectangle', rectJson(30, 30, 100, 100), { entry: 'R3', linked: 'R3G' })
    db.prepare("UPDATE annotations SET is_orphaned = 1 WHERE id = 'r3c2'").run()
    const set3 = captureEditSnapshot(db, 'set', 'S3')!
    assert(set3.images.flatMap((i) => i.crops).length === 4 && set3.images[1].crops.some((c) => c.isOrphaned === 1), 'the snapshot now INCLUDES orphaned carriers')
    assert(set3.images[0].crops.find((c) => c.id === 'r1c1')!.isLocked === 1, 'lock state captured')
    assert(set3.images[0].channelTitle === 'DAPI' && set3.images[2].channelTintOff === 1 && set3.images[0].tagNames.join() === 'treated', 'appearance and image tags captured per layer')

    item('S4', 'imageSet', 'target 4')
    image('s4c1', 'tgt4 C1', 1000, 800, { setId: 'S4', slot: 'C1' })
    image('s4c2', 'tgt4 C2', 1000, 800, { setId: 'S4', slot: 'C2' })
    image('s4c3', 'tgt4 C3', 1000, 800, { setId: 'S4', slot: 'C3' })
    db.prepare("INSERT INTO filesystem_image_tags (image_id, tag_id) VALUES ('s4c1', 't1')").run()
    const snapshotOf4 = (): string => JSON.stringify([rows('SELECT * FROM annotations ORDER BY id'), rows('SELECT * FROM images ORDER BY id'), rows('SELECT * FROM filesystem_image_tags ORDER BY image_id, tag_id'), rows('SELECT * FROM annotation_hidden_channels'), rows('SELECT id, last_edited_at FROM filesystem_items ORDER BY id')])
    const before4 = snapshotOf4()

    // (a) default channel-order mapping, everything ticked
    const r4 = paste(set3, 'S4')
    assert(r4.ok && r4.crops === 4, `all four crops arrive (two regions applied, one applied, one orphan carrier): ${JSON.stringify(r4)}`)
    const pastedLocked = rows<{ is_locked: number; entry_name: string; image_id: string }>("SELECT is_locked, entry_name, image_id FROM annotations WHERE image_id IN ('s4c1','s4c2','s4c3')")
    assert(pastedLocked.filter((r) => r.is_locked === 1).length === 1 && pastedLocked.find((r) => r.is_locked === 1)!.image_id === 's4c1', 'the locked source crop arrives locked, on the mapped layer')
    const carrier = rows<{ image_id: string; is_orphaned: number; linked_group_id: string | null; entry_name: string }>("SELECT image_id, is_orphaned, linked_group_id, entry_name FROM annotations WHERE is_orphaned = 1 AND image_id IN ('s4c1','s4c2','s4c3')")
    assert(carrier.length === 1 && carrier[0].image_id === 's4c2' && carrier[0].linked_group_id !== null && carrier[0].entry_name === 'R3 (1)', `the orphaned carrier arrives still orphaned, on the mapped layer (C2), with a fresh group: ${JSON.stringify(carrier)}`)
    const appearance = rows<{ id: string; channel_title: string | null; channel_color: string | null; channel_tint_off: number; channel_slot: string | null; image_set_id: string | null }>("SELECT id, channel_title, channel_color, channel_tint_off, channel_slot, image_set_id FROM images WHERE image_set_id = 'S4' ORDER BY channel_slot")
    assert(appearance.map((a) => a.channel_title).join() === 'DAPI,GFP,RFP' && appearance[0].channel_color === '#0000ff' && appearance[2].channel_tint_off === 1, 'channel appearance copied per mapped layer')
    assert(appearance.map((a) => a.channel_slot).join() === 'C1,C2,C3' && appearance.every((a) => a.image_set_id === 'S4'), 'channel slot and membership never change')
    const t4tags = rows<{ image_id: string; name: string }>("SELECT x.image_id, t.name FROM filesystem_image_tags x JOIN tags t ON t.id = x.tag_id WHERE x.image_id IN ('s4c1','s4c2','s4c3') ORDER BY x.image_id, t.name")
    assert(t4tags.map((t) => t.image_id + ':' + t.name).join() === 's4c1:treated,s4c2:Mouse', `image tags added per mapped layer, none duplicated (s4c1 already had 'treated'): ${JSON.stringify(t4tags)}`)
    assert((db.prepare("SELECT resolution_x FROM images WHERE id = 's4c1'").get() as { resolution_x: number }).resolution_x === 2, 'equal sizes: per-layer resolution copied')
    assert(undo(db) !== null && snapshotOf4() === before4, 'ONE undo restores every table to the exact prior state (a single history step)')
    assert(redo(db) !== null && rows("SELECT id FROM annotations WHERE image_id IN ('s4c1','s4c2','s4c3')").length === 4, 'redo restores the whole paste')
    undo(db)

    // (b) dropdown overrides: swap C1<->C3, C2 -> Skip. Region R1 (C1+C2) keeps its C1 channel only; R3's carrier is on C2 (Skip) -> parked as a carrier
    const overrides = paste(set3, 'S4', ALL, 'keep', { layerMap: { s3c1: 's4c3', s3c2: null, s3c3: 's4c1' } })
    assert(overrides.ok && overrides.crops === 3, `regions with a mapped channel are pasted on those channels only; the carrier is kept: ${JSON.stringify(overrides)}`)
    const swapped = rows<{ image_id: string; entry_name: string; is_orphaned: number }>("SELECT image_id, entry_name, is_orphaned FROM annotations WHERE image_id IN ('s4c1','s4c2','s4c3') ORDER BY entry_name")
    assert(swapped.find((r) => r.entry_name.startsWith('R1'))!.image_id === 's4c3' && swapped.find((r) => r.entry_name.startsWith('R2'))!.image_id === 's4c1', 'the dropdown mapping decides the layer')
    const parked = swapped.find((r) => r.entry_name.startsWith('R3'))!
    assert(parked.is_orphaned === 1, 'an orphaned carrier on a Skipped layer is still pasted (as a carrier, on the host layer)')
    undo(db)

    // (c) every channel Skip: nothing is dropped silently, every region becomes an orphaned carrier
    const allSkip = paste(set3, 'S4', only({ crops: true }), 'keep', { layerMap: { s3c1: null, s3c2: null, s3c3: null } })
    assert(allSkip.ok && allSkip.crops === 3, `one carrier per region (R1, R2, R3): ${JSON.stringify(allSkip)}`)
    const parkedAll = rows<{ is_orphaned: number; linked_group_id: string | null }>("SELECT is_orphaned, linked_group_id FROM annotations WHERE image_id IN ('s4c1','s4c2','s4c3')")
    assert(parkedAll.length === 3 && parkedAll.every((r) => r.is_orphaned === 1 && r.linked_group_id !== null), 'all orphaned carriers with group ids')
    undo(db)

    // (d) a target with fewer layers: the unmatched source layer's region still arrives (as a carrier)
    item('S5', 'imageSet', 'target 5')
    image('s5c1', 'tgt5 C1', 1000, 800, { setId: 'S5', slot: 'C1' })
    image('s5c2', 'tgt5 C2', 1000, 800, { setId: 'S5', slot: 'C2' })
    const fewer = paste(set3, 'S5', only({ crops: true }))
    assert(fewer.ok && fewer.crops === 4 - 0, `C3's region R2 has no target layer: pasted as a carrier, not dropped: ${JSON.stringify(fewer)}`)
    const r2 = rows<{ is_orphaned: number }>("SELECT is_orphaned FROM annotations WHERE entry_name LIKE 'R2%' AND image_id IN ('s5c1','s5c2')")
    assert(r2.length === 1 && r2[0].is_orphaned === 1, 'R2 became an orphaned carrier')
    undo(db)

    // (e) the same target layer can never be used twice (a duplicate becomes Skip)
    const dup = paste(set3, 'S4', only({ crops: true }), 'keep', { layerMap: { s3c1: 's4c1', s3c2: 's4c1', s3c3: null } })
    assert(dup.ok, 'duplicate-target request is made safe')
    assert(count("SELECT COUNT(*) AS n FROM annotations WHERE image_id = 's4c1' AND is_orphaned = 0") === 1, 'only the first source layer got s4c1; the duplicate was treated as Skip')
    undo(db)

    // (f) resolution: scaled together with the positions (physical size preserved), per unit kind
    image('Z1', 'half size', 1500, 1000)
    const scaledRes = paste(snapshot, 'Z1', only({ imageResolution: true }), 'scale')
    assert(scaledRes.ok, 'scaled resolution paste')
    assert((db.prepare("SELECT resolution_x FROM images WHERE id = 'Z1'").get() as { resolution_x: number }).resolution_x === 2, 'px/unit: a half-size image has half the pixels per unit (4 -> 2)')
    undo(db)
    db.prepare("UPDATE images SET resolution_units = 'unit_per_px', resolution_unit_name = 'µm' WHERE id = 'A'").run()
    const snapshotUnitPerPx = captureEditSnapshot(db, 'image', 'A')!
    paste(snapshotUnitPerPx, 'Z1', only({ imageResolution: true }), 'scale')
    assert((db.prepare("SELECT resolution_x FROM images WHERE id = 'Z1'").get() as { resolution_x: number }).resolution_x === 8, 'unit/px: a half-size image has twice the units per pixel (4 -> 8)')
    undo(db)
    // Keep pixel positions with differing sizes: the dialog leaves it unticked, and an explicit tick copies as is
    paste(snapshotUnitPerPx, 'Z1', only({ imageResolution: true }), 'keep')
    assert((db.prepare("SELECT resolution_x FROM images WHERE id = 'Z1'").get() as { resolution_x: number }).resolution_x === 4, 'ticked under Keep: copied as it is (the user override)')
    undo(db)
    paste(snapshotUnitPerPx, 'Z1', only({ crops: true }), 'keep')
    assert((db.prepare("SELECT resolution_x FROM images WHERE id = 'Z1'").get() as { resolution_x: number | null }).resolution_x === null, 'unticked: the target resolution is not touched')
    undo(db)

    // --- missing target ---------------------------------------------------------------------------------------------------
    assert(paste(snapshot, 'nope').ok === false, 'missing target is refused without writing')

    console.log('verify-edit-transfer-db: all checks passed')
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
