// Prompt 223 (FT-5) - dragging several selected items into a folder moves them ALL, as ONE undo step. moveManyItems: items already in the target stay; an item whose own folder is also moving
// travels with it; an image set's layers move with their set; a folder is never moved into itself or one of its own subfolders (skipped, one line saying so). Synthetic library in a temp folder.
import { app } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { moveManyItems } from '../src/main/db/filesystemRepository'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { redo, undo } from '../src/main/db/mutate'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

type Db = ReturnType<typeof openOrCreateProjectDatabase>

function insertItem(db: Db, id: string, type: 'image' | 'imageSet' | 'folder', parent: string | null, setId: string | null = null): void {
  const now = '2026-01-01T00:00:00.000Z'
  db.prepare(`INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES (?, ?, ?, ?, 0, 0, ?, ?)`).run(id, parent, type, id, now, now)
  if (type === 'image') {
    db.prepare(
      `INSERT INTO images (id, original_filename, mime_type, pixel_width, pixel_height, file_size_bytes, content_hash, uploaded_at, last_edited_at, image_set_id) VALUES (?, ?, 'image/png', 10, 10, 1, ?, ?, ?, ?)`
    ).run(id, `${id}.png`, `hash-${id}`, now, now, setId)
  }
}
const parentOf = (db: Db, id: string): string | null => (db.prepare('SELECT parent_id FROM filesystem_items WHERE id = ?').get(id) as { parent_id: string | null }).parent_id
const commands = (db: Db): number => (db.prepare('SELECT COUNT(DISTINCT command_seq) AS n FROM history').get() as { n: number }).n

async function run(): Promise<void> {
  const projectRoot = mkdtempSync(join(tmpdir(), 'blotstudio-223-move-'))
  const db = openOrCreateProjectDatabase(projectRoot)
  try {
    insertItem(db, 'F', 'folder', null)
    insertItem(db, 'A', 'folder', null)
    insertItem(db, 'A2', 'folder', 'A')
    insertItem(db, 'x-in-A', 'image', 'A')
    for (const id of ['i1', 'i2', 'i3']) insertItem(db, id, 'image', null)
    insertItem(db, 'i4', 'image', 'F')
    insertItem(db, 'S', 'imageSet', null)
    insertItem(db, 'm1', 'image', null, 'S')
    insertItem(db, 'm2', 'image', null, 'S')

    // three selected images into a folder: all three move, in ONE undo step
    const before = commands(db)
    const r1 = moveManyItems(db, ['i1', 'i2', 'i3', 'i4'], 'F')
    assert(r1.ok && r1.moved === 3 && r1.skipped === null, `three move, the one already there stays (${JSON.stringify(r1)})`)
    assert(['i1', 'i2', 'i3', 'i4'].every((id) => parentOf(db, id) === 'F'), 'all four are in the folder')
    assert(commands(db) === before + 1, 'one history command for the whole move')
    undo(db)
    assert(['i1', 'i2', 'i3'].every((id) => parentOf(db, id) === null) && parentOf(db, 'i4') === 'F', 'one undo puts the three back; the one that was there stays there')
    redo(db)
    assert(['i1', 'i2', 'i3'].every((id) => parentOf(db, id) === 'F'), 'redo moves the three again')

    // nothing to move: no history, no error
    const quiet = commands(db)
    const r0 = moveManyItems(db, ['i1', 'i2'], 'F')
    assert(r0.ok && r0.moved === 0 && commands(db) === quiet, 'everything already in the folder: nothing written')

    // a folder into itself / its own child: skipped with one line; the rest still moves
    const r2 = moveManyItems(db, ['A', 'i1'], 'A2')
    assert(r2.ok && r2.moved === 1 && parentOf(db, 'i1') === 'A2' && parentOf(db, 'A') === null, `the folder is skipped, the image moves (${JSON.stringify(r2)})`)
    assert(r2.skipped !== null && r2.skipped.includes('1 folder') && !r2.skipped.includes('\n'), 'one line says what was left')
    const r3 = moveManyItems(db, ['A', 'A2'], 'A2')
    assert(!r3.ok && r3.moved === 0 && r3.error !== undefined && r3.skipped !== null && parentOf(db, 'A2') === 'A', 'only skipped items: nothing moves, the line comes back as the error')

    // an item inside a moving folder travels with it instead of being pulled out
    const r4 = moveManyItems(db, ['A', 'x-in-A'], 'F')
    assert(r4.ok && r4.moved === 1 && parentOf(db, 'A') === 'F' && parentOf(db, 'x-in-A') === 'A', 'the folder moves; its own image stays inside it')

    // an image set moves as one; its layers are never moved on their own
    const r5 = moveManyItems(db, ['S', 'm1', 'm2'], 'F')
    assert(r5.ok && r5.moved === 1 && parentOf(db, 'S') === 'F' && (db.prepare('SELECT image_set_id FROM images WHERE id = ?').get('m1') as { image_set_id: string }).image_set_id === 'S', 'the set moves, its layers stay layers of it')

    // to the top level
    const r6 = moveManyItems(db, ['S', 'A'], null)
    assert(r6.ok && r6.moved === 2 && parentOf(db, 'S') === null && parentOf(db, 'A') === null, 'moving to the top level works')
    console.log('verify-move-many-db: all checks passed')
  } finally {
    db.close()
    rmSync(projectRoot, { recursive: true, force: true })
  }
}

void app.whenReady().then(run).then(() => app.quit(), (error) => {
  console.error(error)
  app.exit(1)
})
