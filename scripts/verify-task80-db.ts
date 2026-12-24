// Prompt 80 — DB checks (runs under Electron like the other DB scripts):
//   item 1  Trash restore re-runs the §7.3.1 set invariant in the SAME undo step
//   item 4  Paste all edits onto a lone image applies an orphaned carrier as an ordinary visible crop
//   item 5  Paste all edits pairs pasted crops to the target's EXISTING auto MW marks, same undo step
// Run: npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-task80-db.js
import { app } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { captureEditSnapshot, pasteEditSnapshot } from '../src/main/db/editTransferRepository'
import { archiveManyItems, restoreItem } from '../src/main/db/filesystemRepository'
import { redo, undo } from '../src/main/db/mutate'
import type { EditSnapshot, PasteEditsItems } from '../src/shared/editTransferTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const NONE: PasteEditsItems = { crops: false, marks: false, regions: false, adjustments: false, orientation: false, channelAppearance: false, imageTags: false, imageResolution: false }
const CROPS: PasteEditsItems = { ...NONE, crops: true }
const CROPS_MARKS: PasteEditsItems = { ...NONE, crops: true, marks: true }
const rectJson = (x: number, y: number, w: number, h: number): string => JSON.stringify({ x, y, width: w, height: h, rotationDeg: 0 })

function run(): void {
  const root = mkdtempSync(join(tmpdir(), 'bs-task80-'))
  const db = openOrCreateProjectDatabase(root)
  try {
    const item = (id: string, type: string, parent: string | null = null): void => {
      db.prepare('INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES (?, ?, ?, ?, 0, 0, ?, ?)').run(id, parent, type, id, '2026-01-01', '2026-01-01')
    }
    let uploaded = 0
    const image = (id: string, setId: string | null = null, slot: string | null = null): void => {
      item(id, 'image')
      db.prepare(
        "INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, image_set_id, channel_slot, uploaded_at, last_edited_at) VALUES (?, 'image/png', ?, 1000, 800, 1, ?, ?, ?, ?, 'x')"
      ).run(id, `${id}.png`, `hash-${id}`, setId, slot, `2026-01-01T00:00:0${uploaded++}`)
    }
    const crop = (id: string, imageId: string, geometry: string, orphan = false): void => {
      db.prepare(
        "INSERT INTO annotations (id, image_id, name, entry_name, protein_name, tool, geometry_json, is_loading_control, is_locked, notes, linked_group_id, is_orphaned, created_at, last_edited_at) VALUES (?, ?, '', ?, '', 'rectangle', ?, 0, 0, '', ?, ?, 'x', 'x')"
      ).run(id, imageId, `crop ${id}`, geometry, orphan ? `lg-${id}` : null, orphan ? 1 : 0)
    }
    const mark = (id: string, imageId: string, auto: boolean, x = 50, y = 50): void => {
      db.prepare('INSERT INTO mw_marks (id, image_id, position_x, position_y, value_kda, label_offset_x, label_offset_y, auto_attach) VALUES (?, ?, ?, ?, 25, 0, 0, ?)').run(id, imageId, x, y, auto ? 1 : 0)
    }
    // A write discards the redo branch, so count only the history rows added since a baseline id.
    const baseline = (): number => (db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM history').get() as { n: number }).n
    const stepsSince = (id: number): number => (db.prepare('SELECT COUNT(DISTINCT command_seq) AS n FROM history WHERE id > ?').get(id) as { n: number }).n
    const rows = <T,>(sql: string, ...args: unknown[]): T[] => db.prepare(sql).all(...args) as T[]
    const state = (): string =>
      JSON.stringify([rows('SELECT * FROM filesystem_items ORDER BY id'), rows('SELECT id, image_set_id, channel_slot FROM images ORDER BY id'), rows('SELECT * FROM annotations ORDER BY id'), rows('SELECT * FROM mw_marks ORDER BY id'), rows('SELECT * FROM mw_mark_crops ORDER BY mw_mark_id, annotation_id')])
    const paste = (snapshot: EditSnapshot, targetId: string, items: PasteEditsItems) => pasteEditSnapshot(db, { snapshot, targetId, items, mode: 'keep' })

    // ======================= item 1: Trash restore + set invariant =======================
    // (a) a 3-member set: archive one (the set lives on), restore it -> slots are dense again, ONE undo step.
    item('S3', 'imageSet')
    image('A3', 'S3', 'C1')
    image('B3', 'S3', 'C2')
    image('C3', 'S3', 'C3')
    archiveManyItems(db, ['A3'])
    assert(rows<{ id: string; channel_slot: string }>("SELECT id, channel_slot FROM images WHERE image_set_id = 'S3' AND id <> 'A3' ORDER BY channel_slot").map((r) => `${r.id}:${r.channel_slot}`).join() === 'B3:C1,C3:C2', 'archiving renumbers the remaining members')
    let before = state()
    let stepsBefore = baseline()
    restoreItem(db, 'A3')
    assert(stepsSince(stepsBefore) === 1, 'restore is one history step')
    const members = rows<{ id: string; channel_slot: string }>("SELECT i.id, i.channel_slot FROM images i JOIN filesystem_items f ON f.id = i.id WHERE i.image_set_id = 'S3' AND f.is_archived = 0 ORDER BY i.channel_slot")
    assert(members.length === 3 && members.map((m) => m.channel_slot).join() === 'C1,C2,C3', `restored into a live set: slots dense ${JSON.stringify(members)}`)
    assert((db.prepare("SELECT is_archived FROM filesystem_items WHERE id = 'S3'").get() as { is_archived: number }).is_archived === 0, 'the live set stays live')
    assert(undo(db) !== null && state() === before, 'one undo reverts the restore AND the renumbering exactly')
    assert(redo(db) !== null && rows<{ n: number }>("SELECT COUNT(*) AS n FROM filesystem_items WHERE id = 'A3' AND is_archived = 0")[0].n === 1, 'redo restores again')
    assert(undo(db) !== null, 'leave state as before')

    // (b) a 2-member set dissolves when one member is archived; restoring that member must not leave it
    //     pointing at the still-archived set (the old bug).
    item('S2', 'imageSet')
    image('A2', 'S2', 'C1')
    image('B2', 'S2', 'C2')
    archiveManyItems(db, ['A2'])
    assert((db.prepare("SELECT image_set_id FROM images WHERE id = 'B2'").get() as { image_set_id: string | null }).image_set_id === null, 'archiving dissolved the set (B2 standalone)')
    assert((db.prepare("SELECT is_archived FROM filesystem_items WHERE id = 'S2'").get() as { is_archived: number }).is_archived === 1, 'the dissolved set is archived')
    assert((db.prepare("SELECT image_set_id FROM images WHERE id = 'A2'").get() as { image_set_id: string | null }).image_set_id === 'S2', 'precondition: the archived member still points at the archived set')
    before = state()
    stepsBefore = baseline()
    restoreItem(db, 'A2')
    assert(stepsSince(stepsBefore) === 1, 'restore of a dissolved-set member is one history step')
    const restored = db.prepare("SELECT image_set_id, channel_slot FROM images WHERE id = 'A2'").get() as { image_set_id: string | null; channel_slot: string | null }
    assert(restored.image_set_id === null && restored.channel_slot === null, `the restored member is standalone, not attached to the archived set ${JSON.stringify(restored)}`)
    assert((db.prepare("SELECT is_archived FROM filesystem_items WHERE id = 'A2'").get() as { is_archived: number }).is_archived === 0, 'and is active')
    assert((db.prepare("SELECT is_archived FROM filesystem_items WHERE id = 'S2'").get() as { is_archived: number }).is_archived === 1, 'the dissolved set stays archived')
    assert(undo(db) !== null && state() === before, 'one undo returns to the archived member still pointing at the set, exactly')
    assert(redo(db) !== null, 'redo')
    assert(undo(db) !== null, 'leave state as before')

    // (c) a plain image / folder restore is unchanged (one step, no set work)
    image('P1')
    archiveManyItems(db, ['P1'])
    stepsBefore = baseline()
    restoreItem(db, 'P1')
    assert(stepsSince(stepsBefore) === 1 && (db.prepare("SELECT is_archived FROM filesystem_items WHERE id = 'P1'").get() as { is_archived: number }).is_archived === 0, 'plain restore still works in one step')
    console.log('item 1: Trash restore re-runs the set invariant in the same undo step (live set renumbers; dissolved set -> standalone).')

    // ======================= item 4: lone-image paste applies orphans =======================
    image('SRC')
    crop('s1', 'SRC', rectJson(10, 10, 100, 100))
    crop('s2', 'SRC', rectJson(300, 300, 100, 100), true) // an orphaned carrier
    const snapshot = captureEditSnapshot(db, 'image', 'SRC')!
    assert(snapshot.images[0].crops.length === 2 && snapshot.images[0].crops.some((c) => c.isOrphaned === 1), 'the bundle holds an orphaned carrier')

    image('LONE')
    before = state()
    stepsBefore = baseline()
    const lone = paste(snapshot, 'LONE', CROPS)
    assert(lone.ok && lone.crops === 2 && lone.orphansApplied === 1, `lone image: result reports the applied orphan ${JSON.stringify(lone)}`)
    assert(stepsSince(stepsBefore) === 1, 'one step')
    const loneRows = rows<{ is_orphaned: number; linked_group_id: string | null }>("SELECT is_orphaned, linked_group_id FROM annotations WHERE image_id = 'LONE'")
    assert(loneRows.length === 2 && loneRows.every((r) => r.is_orphaned === 0 && r.linked_group_id === null), `both pasted crops are ordinary visible crops ${JSON.stringify(loneRows)}`)
    assert(undo(db) !== null && state() === before, 'undo removes them exactly')

    item('SETX', 'imageSet')
    image('L1', 'SETX', 'C1')
    image('L2', 'SETX', 'C2')
    const layer = paste(snapshot, 'L1', CROPS)
    assert(layer.ok && layer.orphansApplied === 0, `a set layer target is unchanged: no orphan is applied ${JSON.stringify(layer)}`)
    const layerRows = rows<{ is_orphaned: number; linked_group_id: string | null }>("SELECT is_orphaned, linked_group_id FROM annotations WHERE image_id = 'L1' ORDER BY is_orphaned")
    assert(layerRows.length === 2 && layerRows[1].is_orphaned === 1 && layerRows[1].linked_group_id !== null, 'the carrier stays an orphaned carrier on a set layer')
    assert(undo(db) !== null, 'undo')
    console.log('item 4: lone image -> orphan applied as a normal crop (reported); set layer unchanged; undo exact.')

    // ======================= item 5: pair pasted crops to the target's existing MW marks =======================
    const linksOf = (): string => JSON.stringify(rows('SELECT * FROM mw_mark_crops ORDER BY mw_mark_id, annotation_id'))

    // (a) marks present: an automatic mark and an explicitly-bound mark, both already linked to e1.
    image('T1')
    crop('e1', 'T1', rectJson(500, 500, 100, 100))
    mark('mAuto', 'T1', true)
    mark('mExp', 'T1', false)
    db.prepare("INSERT INTO mw_mark_crops (mw_mark_id, annotation_id) VALUES ('mAuto', 'e1'), ('mExp', 'e1')").run()
    const linksBefore = linksOf()
    before = state()
    stepsBefore = baseline()
    const withMarks = paste(snapshot, 'T1', CROPS)
    assert(withMarks.ok && withMarks.crops === 2 && withMarks.pairedMarks === 1, `one existing (automatic) mark paired ${JSON.stringify(withMarks)}`)
    assert(stepsSince(stepsBefore) === 1, 'crops + pairing are ONE undo step')
    const pastedIds = rows<{ id: string }>("SELECT id FROM annotations WHERE image_id = 'T1' AND id <> 'e1'").map((r) => r.id)
    assert(pastedIds.length === 2, 'two pasted crops (the orphan is applied on a lone image)')
    const autoLinks = rows<{ annotation_id: string }>("SELECT annotation_id FROM mw_mark_crops WHERE mw_mark_id = 'mAuto' ORDER BY annotation_id").map((r) => r.annotation_id)
    assert(autoLinks.length === 3 && pastedIds.every((id) => autoLinks.includes(id)) && autoLinks.includes('e1'), 'the automatic mark links to both pasted crops and still to e1')
    assert(rows<{ annotation_id: string }>("SELECT annotation_id FROM mw_mark_crops WHERE mw_mark_id = 'mExp'").map((r) => r.annotation_id).join() === 'e1', 'an explicitly-bound mark keeps exactly its own crops (nothing added)')
    assert(rows('SELECT * FROM mw_mark_crops WHERE annotation_id = \'e1\'').length === 2, 'existing links of the existing crop are untouched')
    assert(undo(db) !== null && state() === before && linksOf() === linksBefore, 'undo restores marks, links and crops exactly')
    assert(redo(db) !== null && rows<{ n: number }>("SELECT COUNT(*) AS n FROM mw_mark_crops WHERE mw_mark_id = 'mAuto'")[0].n === 3, 'redo re-applies the pairing')
    assert(undo(db) !== null, 'leave as before')

    // (b) no marks on the target: no links, nothing reported
    image('T0')
    const none = paste(snapshot, 'T0', CROPS)
    assert(none.ok && none.pairedMarks === 0 && rows<{ n: number }>("SELECT COUNT(*) AS n FROM mw_mark_crops WHERE annotation_id IN (SELECT id FROM annotations WHERE image_id = 'T0')")[0].n === 0, 'no marks on the target -> no links')
    assert(undo(db) !== null, 'undo')

    // (c) the bundle's own marks are pasted too: their in-bundle links stay exact, existing marks pair, no duplicates.
    image('SRCM')
    crop('sm1', 'SRCM', rectJson(10, 10, 100, 100))
    crop('sm2', 'SRCM', rectJson(300, 300, 100, 100))
    mark('bm1', 'SRCM', false, 5, 5)
    db.prepare("INSERT INTO mw_mark_crops (mw_mark_id, annotation_id) VALUES ('bm1', 'sm1')").run()
    const snapshotM = captureEditSnapshot(db, 'image', 'SRCM')!
    before = state()
    const bundle = paste(snapshotM, 'T1', CROPS_MARKS)
    assert(bundle.ok && bundle.marks === 1 && bundle.crops === 2 && bundle.pairedMarks === 1, `bundle marks + pairing ${JSON.stringify(bundle)}`)
    const newMark = rows<{ id: string }>("SELECT id FROM mw_marks WHERE image_id = 'T1' AND id NOT IN ('mAuto', 'mExp')")[0].id
    const newMarkLinks = rows<{ annotation_id: string }>('SELECT annotation_id FROM mw_mark_crops WHERE mw_mark_id = ?', newMark)
    assert(newMarkLinks.length === 1, 'the pasted mark keeps only its in-bundle link (one crop), no extra auto-pairing for it')
    const pastedNow = rows<{ id: string }>("SELECT id FROM annotations WHERE image_id = 'T1' AND id <> 'e1'").map((r) => r.id)
    const autoNow = rows<{ annotation_id: string }>("SELECT annotation_id FROM mw_mark_crops WHERE mw_mark_id = 'mAuto'").map((r) => r.annotation_id)
    assert(pastedNow.every((id) => autoNow.includes(id)), 'the existing automatic mark pairs with both pasted crops')
    assert(rows<{ n: number }>('SELECT COUNT(*) AS n FROM (SELECT mw_mark_id, annotation_id FROM mw_mark_crops GROUP BY mw_mark_id, annotation_id HAVING COUNT(*) > 1)')[0].n === 0, 'no duplicate links')
    assert(undo(db) !== null && state() === before, 'undo exact')
    console.log('item 5: pasted crops pair with the target\'s existing automatic marks in the same undo step; explicit marks and existing links untouched; bundle marks keep their own links.')

    console.log('verify-task80-db: all checks passed')
  } finally {
    db.close()
    rmSync(root, { recursive: true, force: true })
  }
}

app.whenReady().then(() => {
  try {
    run()
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  }
})
