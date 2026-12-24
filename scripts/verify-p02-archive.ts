import { app } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { archiveManyItems, listArchivedItems, restoreItem } from '../src/main/db/filesystemRepository'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { redo, undo } from '../src/main/db/mutate'
import {
  emptyFileBrowserSelection,
  selectFileBrowserItem
} from '../src/renderer/src/components/filesystem/fileBrowserSelection'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

function insertItem(
  db: ReturnType<typeof openOrCreateProjectDatabase>,
  id: string,
  type: 'image' | 'imageSet' | 'folder'
): void {
  const now = '2026-01-01T00:00:00.000Z'
  db.prepare(
    `INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at)
     VALUES (?, NULL, ?, ?, 0, 0, ?, ?)`
  ).run(id, type, id, now, now)
}

async function run(): Promise<void> {
  const projectRoot = mkdtempSync(join(tmpdir(), 'blotstudio-p02-'))
  let db: ReturnType<typeof openOrCreateProjectDatabase> | null = null
  try {
    const visibleIds = ['a', 'b', 'c', 'd']
    const plain = selectFileBrowserItem(emptyFileBrowserSelection(), 'b', { shiftKey: false, ctrlKey: false }, visibleIds)
    const range = selectFileBrowserItem(plain, 'd', { shiftKey: true, ctrlKey: false }, visibleIds)
    const toggled = selectFileBrowserItem(range, 'a', { shiftKey: false, ctrlKey: true }, visibleIds)
    const hiddenAnchor = selectFileBrowserItem(toggled, 'c', { shiftKey: true, ctrlKey: false }, ['c', 'd'])
    assert([...range.selectedIds].join(',') === 'b,c,d' && range.activeId === 'd', 'inclusive range selection is incorrect')
    assert(toggled.selectedIds.has('a') && toggled.selectedIds.has('b') && toggled.selectionAnchorId === 'b', 'Ctrl selection did not retain its anchor')
    assert(hiddenAnchor.selectedIds.size === 1 && hiddenAnchor.activeId === 'c' && hiddenAnchor.selectionAnchorId === 'c', 'hidden-anchor fallback is incorrect')

    db = openOrCreateProjectDatabase(projectRoot)
    insertItem(db, 'set', 'imageSet')
    insertItem(db, 'image-a', 'image')
    insertItem(db, 'image-b', 'image')
    insertItem(db, 'image-c', 'image')
    insertItem(db, 'plain-folder', 'folder')
    const imageInsert = db.prepare(
      `INSERT INTO images (id, original_filename, mime_type, pixel_width, pixel_height, file_size_bytes,
       content_hash, uploaded_at, last_edited_at, image_set_id, is_starred)
       VALUES (?, ?, 'image/png', 10, 10, 1, ?, ?, ?, 'set', ?)`
    )
    imageInsert.run('image-a', 'a.png', 'hash-a', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', 1)
    imageInsert.run('image-b', 'b.png', 'hash-b', '2026-01-02T00:00:00.000Z', '2026-01-02T00:00:00.000Z', 0)
    imageInsert.run('image-c', 'c.png', 'hash-c', '2026-01-03T00:00:00.000Z', '2026-01-03T00:00:00.000Z', 0)

    // Duplicate ids must not produce duplicate writes/history. Archiving a member also
    // verifies the batch plans its image-set repair before the single mutateMany() command runs.
    archiveManyItems(db, ['image-a', 'plain-folder', 'image-a'])
    const archived = listArchivedItems(db).map((row) => row.id)
    assert(archived.includes('image-a') && archived.includes('plain-folder'), 'batch targets were not both archived')
    const commandRows = db.prepare('SELECT table_name, entity_id, command_seq FROM history').all() as Array<{ table_name: string; entity_id: string; command_seq: number }>
    assert(commandRows.length === 4, 'duplicate ids or batch repair produced incorrect history rows')
    assert(new Set(commandRows.map((row) => `${row.table_name}:${row.entity_id}`)).size === commandRows.length, 'history contains duplicate entity work')
    assert(new Set(commandRows.map((row) => row.command_seq)).size === 1, 'batch archive did not use one undo command')

    undo(db)
    assert((db.prepare('SELECT is_archived FROM filesystem_items WHERE id = ?').get('image-a') as { is_archived: 0 }).is_archived === 0, 'undo did not restore image-a')
    assert((db.prepare('SELECT is_archived FROM filesystem_items WHERE id = ?').get('plain-folder') as { is_archived: 0 }).is_archived === 0, 'undo did not restore the second target')

    redo(db)
    assert((db.prepare('SELECT is_archived FROM filesystem_items WHERE id = ?').get('image-a') as { is_archived: 1 }).is_archived === 1, 'redo did not rearchive image-a')

    restoreItem(db, 'image-a')
    assert(!listArchivedItems(db).some((row) => row.id === 'image-a'), 'Recycle Bin restore did not recover image-a')
    console.log('P0.2 archive/history regression passed')
  } finally {
    db?.close()
    rmSync(projectRoot, { recursive: true, force: true })
  }
}

void app.whenReady().then(run).then(() => app.quit(), (error) => {
  console.error(error)
  app.exit(1)
})
