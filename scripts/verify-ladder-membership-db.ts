// §8.4.3 rev 203 — a mark placed by the ladder in an image SET defaults to ALL of the set's layers (every channel
// membership on, §8.5); non-set images are unchanged; one history step per placement. Runs under Electron.
import { app } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createMwMark, listMwMarks, setMwMarkChannelMembership } from '../src/main/db/mwMarkRepository'
import { redo, undo } from '../src/main/db/mutate'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

function run(): void {
  const root = mkdtempSync(join(tmpdir(), 'bs-ladder-'))
  const db = openOrCreateProjectDatabase(root)
  try {
    const item = (id: string, type: string): void => {
      db.prepare('INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES (?, NULL, ?, ?, 0, 0, ?, ?)').run(id, type, id, '2026-01-01', '2026-01-01')
    }
    let tick = 0
    const image = (id: string, setId: string | null, slot: string | null, w = 100, h = 80): void => {
      item(id, 'image')
      db.prepare("INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, image_set_id, channel_slot, uploaded_at, last_edited_at) VALUES (?, 'image/png', ?, ?, ?, 1, ?, ?, ?, ?, 'x')").run(id, `${id}.png`, w, h, `h-${id}`, setId, slot, `2026-01-01T00:00:0${tick++}`)
    }
    const steps = (since: number): number => (db.prepare('SELECT COUNT(DISTINCT command_seq) AS n FROM history WHERE id > ?').get(since) as { n: number }).n
    const tip = (): number => (db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM history').get() as { n: number }).n
    const markCount = (): number => (db.prepare('SELECT COUNT(*) AS n FROM mw_marks').get() as { n: number }).n

    item('S', 'imageSet')
    image('L1', 'S', 'C1')
    image('L2', 'S', 'C2')
    image('L3', 'S', 'C3')
    // Prompt 310 (spec Rev 338 IS-1): a layer of another pixel size gets nothing copied (it used to get a scaled copy)
    image('L4', 'S', 'C4', 200, 160)
    image('N', null, null)

    // the ladder places a mark on the OPEN layer (L1), with its kDa value, atomically
    const before = tip()
    const placed = createMwMark(db, { imageId: 'L1', position: { x: 50, y: 40 }, annotationIds: [], valueKda: 55 })
    assert(steps(before) === 1, 'one history step per placement')
    assert(markCount() === 3, `a mark on EACH of the three layers (${markCount()})`)
    const onLayer = (id: string) => listMwMarks(db, id)
    assert(onLayer('L1').length === 1 && onLayer('L2').length === 1 && onLayer('L3').length === 1, 'every layer of the set carries the mark (all memberships on)')
    const group = new Set(db.prepare('SELECT linked_group_id AS g FROM mw_marks').all().map((r) => (r as { g: string | null }).g))
    assert(group.size === 1 && !group.has(null), 'the three marks form ONE linked group (the channel memberships)')
    assert(placed.image_id === 'L1' && placed.value_kda === 55, 'the open layer keeps the ladder value')
    const l2 = onLayer('L2')[0]
    assert(l2.position_x === 50 && l2.position_y === 40, 'a same-sized layer gets the mark at the same position')
    assert(onLayer('L4').length === 0, 'the layer of another size gets no mark (IS-1)')

    // toggling a layer off per mark afterwards still works
    setMwMarkChannelMembership(db, [placed.id], 'L3', false)
    assert(onLayer('L3').length === 0 && onLayer('L2').length === 1, 'a layer can be switched off per mark')
    assert(undo(db) !== null && onLayer('L3').length === 1, 'and back on with undo')

    // undo removes the mark entirely; redo brings all three back
    assert(undo(db) !== null && markCount() === 0 && (db.prepare('SELECT COUNT(*) AS n FROM mw_mark_crops').get() as { n: number }).n === 0, 'undo removes the placement entirely')
    assert(redo(db) !== null && markCount() === 3, 'redo restores all three')
    assert(undo(db) !== null && markCount() === 0, 'undo again')

    // a non-set image is unchanged: one mark, no group
    const lone = createMwMark(db, { imageId: 'N', position: { x: 10, y: 10 }, annotationIds: [], valueKda: 25 })
    assert(markCount() === 1 && lone.linked_group_id === null && onLayer('N').length === 1, 'a non-set image gets exactly one mark and no group')
    console.log('verify-ladder-membership-db: all checks passed')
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
