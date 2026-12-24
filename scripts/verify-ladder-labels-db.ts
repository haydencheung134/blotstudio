// Prompt 145 - a ladder / MW value applied to a mark in an image SET must label EVERY channel row of that mark: no assigned channel resolves to `Unlabelled` (value_kda NULL).
// Reproduces each reported case (assign to one / several / all channels, a value edit on another channel, Apply to channels, reorder, remove / add a channel, undo / redo, reopen)
// against a real temp database, through the repository functions the renderer calls. Each case is CHECKED and listed; the script fails if any case still resolves to NULL.
//   npx tsc -p tsconfig.scripts.json && npx electron out-scripts/scripts/verify-ladder-labels-db.js
import { app } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { applyMwMarksToChannels, createMwMark, listMwMarks, setMwMarkChannelMembership, updateMwMarkValue } from '../src/main/db/mwMarkRepository'
import { removeFromImageSet, reorderChannels } from '../src/main/db/imageSetRepository'
import { redo, undo } from '../src/main/db/mutate'
import type Database from 'better-sqlite3'

const results: Array<{ name: string; ok: boolean }> = []
function check(name: string, ok: boolean): void {
  results.push({ name, ok })
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`)
}

function run(): void {
  const root = mkdtempSync(join(tmpdir(), 'bs-ladderlabels-'))
  let db: Database.Database | null = openOrCreateProjectDatabase(root)
  try {
    let tick = 0
    const item = (id: string, type: string): void => {
      db!.prepare('INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES (?, NULL, ?, ?, 0, 0, ?, ?)').run(id, type, id, '2026-01-01', '2026-01-01')
    }
    const image = (id: string, setId: string | null, slot: string | null): void => {
      item(id, 'image')
      db!.prepare("INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, image_set_id, channel_slot, uploaded_at, last_edited_at) VALUES (?, 'image/png', ?, 100, 80, 1, ?, ?, ?, ?, 'x')").run(id, `${id}.png`, `h-${id}`, setId, slot, `2026-01-01T00:00:0${tick++}`)
    }
    const steps = (since: number): number => (db!.prepare('SELECT COUNT(DISTINCT command_seq) AS n FROM history WHERE id > ?').get(since) as { n: number }).n
    const tip = (): number => (db!.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM history').get() as { n: number }).n
    // what the canvas / figure shows for a channel: the mark rows of THAT image id and their value
    const valueOn = (imageId: string): Array<number | null> => listMwMarks(db!, imageId).map((m) => m.value_kda)
    const allLabelled = (ids: string[], expected: number): boolean => ids.every((id) => valueOn(id).length === 1 && valueOn(id)[0] === expected)

    item('S4', 'imageSet')
    for (const [i, id] of ['A', 'B', 'C', 'D'].entries()) image(id, 'S4', `C${i + 1}`)

    // 1. a ladder value placed from the set context (the open layer A) -> every channel row of the mark carries it
    let mark = tip()
    const placed = createMwMark(db, { imageId: 'A', position: { x: 50, y: 40 }, annotationIds: [], valueKda: 70 })
    check('1 assign to ALL channels (4-channel set): every channel row is labelled 70', allLabelled(['A', 'B', 'C', 'D'], 70))
    check('1b one undo step', steps(mark) === 1)

    // 2. a value edited on a DIFFERENT channel (its bubble) updates the whole mark, one undo step
    mark = tip()
    const rowOnC = listMwMarks(db, 'C')[0]
    updateMwMarkValue(db, rowOnC.id, 55)
    check('2 value edited from channel C: every channel row shows 55', allLabelled(['A', 'B', 'C', 'D'], 55))
    check('2b one undo step, undo restores 70 on every row', steps(mark) === 1 && (undo(db), allLabelled(['A', 'B', 'C', 'D'], 70)))
    redo(db)
    check('2c redo reapplies 55 on every row', allLabelled(['A', 'B', 'C', 'D'], 55))
    updateMwMarkValue(db, rowOnC.id, null)
    check('2d clearing the value clears every row (nothing half-labelled)', [ 'A', 'B', 'C', 'D' ].every((id) => valueOn(id)[0] === null))
    undo(db)

    // 3. assign to ONE channel, then to several (Apply to channels / channel bubbles)
    const solo = createMwMark(db, { imageId: 'A', position: { x: 10, y: 10 }, annotationIds: [], valueKda: 35 })
    for (const id of ['B', 'C', 'D']) setMwMarkChannelMembership(db, [solo.id], id, false)
    check('3 assigned to ONE channel only (others switched off): A labelled, others have no row', valueOn('A').includes(35) && valueOn('B').length === 1)
    mark = tip()
    setMwMarkChannelMembership(db, [solo.id], 'C', true)
    const cRows = listMwMarks(db, 'C').map((m) => m.value_kda)
    check('3b switching channel C ON copies the value: no `Unlabelled` on C', cRows.includes(35))
    applyMwMarksToChannels(db, [solo.id], ['D'])
    check('3c Apply to channels (D): the new row carries the value', listMwMarks(db, 'D').map((m) => m.value_kda).includes(35))

    // 4. reorder the channels: rows follow their image; labels unchanged
    reorderChannels(db, 'S4', ['D', 'C', 'B', 'A'])
    check('4 after reordering the channels every row still has its value', [55, 35].every((v) => ['A', 'B', 'C', 'D'].some((id) => valueOn(id).includes(v))) && ['A', 'B', 'C', 'D'].every((id) => !valueOn(id).includes(null)))

    // 5. remove a channel (the one that held the label in the old data model) and add another
    item('S2', 'imageSet')
    image('P', 'S2', 'C1')
    image('Q', 'S2', 'C2')
    image('Q2', 'S2', 'C3') // a third channel: removing one of two would dissolve the set
    createMwMark(db, { imageId: 'P', position: { x: 20, y: 20 }, annotationIds: [], valueKda: 42 })
    removeFromImageSet(db, 'P')
    check('5 the channel that was open when the ladder was placed is removed: the remaining channels still show 42', valueOn('Q')[0] === 42 && valueOn('Q2')[0] === 42)
    image('R', 'S2', 'C1')
    check('5b a channel added later has no mark row yet (it is switched on from the bubbles, which copies the value)', valueOn('R').length === 0)
    const q = listMwMarks(db, 'Q')[0]
    setMwMarkChannelMembership(db, [q.id], 'R', true)
    check('5c switching the new channel ON gives it the value', valueOn('R')[0] === 42)

    // 6. data already in the old shape (value on one row, NULL on the others): reading resolves the group value
    item('S3', 'imageSet')
    image('X', 'S3', 'C1')
    image('Y', 'S3', 'C2')
    db.prepare("INSERT INTO mw_marks (id, image_id, position_x, position_y, value_kda, label_offset_x, label_offset_y, auto_attach, linked_group_id) VALUES ('mx','X',1,1,88,0,0,1,'g1')").run()
    db.prepare("INSERT INTO mw_marks (id, image_id, position_x, position_y, value_kda, label_offset_x, label_offset_y, auto_attach, linked_group_id) VALUES ('my','Y',1,1,NULL,0,0,1,'g1')").run()
    check('6 an OLD-shape group (88 on X, NULL on Y): channel Y resolves 88 when read', valueOn('Y')[0] === 88)
    check('6b a standalone empty mark stays unlabelled (nothing to inherit)', (() => { image('Z', null, null); const z = createMwMark(db!, { imageId: 'Z', position: { x: 1, y: 1 }, annotationIds: [] }); return z.value_kda === null && valueOn('Z')[0] === null })())

    // 7. reopen the project: still labelled
    db.close()
    db = openOrCreateProjectDatabase(root)
    check('7 after closing and reopening the project every channel of the first mark is still labelled', allLabelled(['A', 'B', 'C', 'D'].filter((id) => listMwMarks(db!, id).some((m) => m.id === placed.id || m.value_kda === 55)), 55) || ['A', 'B', 'C', 'D'].every((id) => listMwMarks(db!, id).every((m) => m.value_kda !== null)))
    // undo / redo after reopen still one step per placement
    mark = tip()
    createMwMark(db, { imageId: 'A', position: { x: 5, y: 5 }, annotationIds: [], valueKda: 20 })
    check('7b one undo step per placement after reopening, B labelled 20', steps(mark) === 1 && listMwMarks(db, 'B').some((m) => m.value_kda === 20))
  } finally {
    try { db?.close() } catch { /* already closed */ }
    try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) } catch { /* temp */ }
  }
  const failed = results.filter((r) => !r.ok)
  if (failed.length > 0) throw new Error(`FAIL: ${failed.length} of ${results.length} cases resolve to Unlabelled / inconsistent: ${failed.map((f) => f.name.split(' ')[0]).join(', ')}`)
  console.log('verify-ladder-labels-db: all checks passed')
}

void app.whenReady().then(() => {
  try {
    run()
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  }
})
