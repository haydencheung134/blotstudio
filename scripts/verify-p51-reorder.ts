import { app } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { reorderSiblingItems } from '../src/main/db/filesystemRepository'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { redo, undo } from '../src/main/db/mutate'
import { compareDefaultFilesystemItems } from '../src/shared/filesystemOrder'
import type { FilesystemItemRow } from '../src/shared/filesystemTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

function insertItem(
  db: ReturnType<typeof openOrCreateProjectDatabase>,
  id: string,
  name: string,
  type: 'folder' | 'image' | 'figurePanel',
  parentId: string | null = null,
  sortOrder = 0
): void {
  const timestamp = '2026-01-01T00:00:00.000Z'
  db.prepare(
    `INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at)
     VALUES (?, ?, ?, ?, 0, ?, ?, ?)`
  ).run(id, parentId, type, name, sortOrder, timestamp, timestamp)
}

function orderFor(db: ReturnType<typeof openOrCreateProjectDatabase>, parentId: string | null, type: 'folder' | 'image'): string[] {
  return (db.prepare('SELECT * FROM filesystem_items WHERE parent_id IS ? AND type = ? AND is_archived = 0').all(parentId, type) as FilesystemItemRow[])
    .sort(compareDefaultFilesystemItems)
    .map((item) => item.id)
}

async function run(): Promise<void> {
  const projectRoot = mkdtempSync(join(tmpdir(), 'blotstudio-p51-'))
  let db: ReturnType<typeof openOrCreateProjectDatabase> | null = null
  try {
    db = openOrCreateProjectDatabase(projectRoot)
    insertItem(db, 'folder-a', 'A folder', 'folder')
    insertItem(db, 'folder-z', 'z folder', 'folder')
    insertItem(db, 'image-a', 'Alpha', 'image')
    insertItem(db, 'image-b', 'bravo', 'image')
    insertItem(db, 'image-c', 'Charlie', 'image')
    insertItem(db, 'nested-folder', 'Nested', 'folder')
    insertItem(db, 'nested-image', 'Nested image', 'image', 'nested-folder')

    assert(orderFor(db, null, 'image').join(',') === 'image-a,image-b,image-c', 'legacy all-zero image order is not case-insensitive name order')
    assert(orderFor(db, null, 'folder').join(',') === 'folder-a,nested-folder,folder-z', 'legacy all-zero folder order is not deterministic')

    const beforeTimestamp = (db.prepare('SELECT last_edited_at FROM filesystem_items WHERE id = ?').get('image-a') as { last_edited_at: string }).last_edited_at
    const changed = reorderSiblingItems(db, 'image-c', 'image-a', 'before')
    assert(changed.ok && changed.changed, 'valid same-parent/same-rank reorder was not reported as changed')
    assert(orderFor(db, null, 'image').join(',') === 'image-c,image-a,image-b', 'reorder did not persist the expected dense order')
    assert(orderFor(db, null, 'folder').join(',') === 'folder-a,nested-folder,folder-z', 'leaf reorder rewrote the folder rank')
    const rows = db.prepare('SELECT id, sort_order, parent_id, last_edited_at FROM filesystem_items WHERE id IN (?, ?, ?) ORDER BY id').all('image-a', 'image-b', 'image-c') as Array<{ id: string; sort_order: number; parent_id: string | null; last_edited_at: string }>
    assert(rows.map((row) => row.sort_order).join(',') === '1,2,0', 'changed rank was not densely reindexed')
    assert(rows.every((row) => row.parent_id === null && row.last_edited_at === beforeTimestamp), 'reorder changed parentage or timestamps')
    const historyAfterChange = db.prepare('SELECT command_seq, entity_id FROM history ORDER BY id').all() as Array<{ command_seq: number; entity_id: string }>
    assert(
      historyAfterChange.length === 2 && new Set(historyAfterChange.map((row) => row.command_seq)).size === 1,
      `reorder did not produce one complete-rank history command: ${JSON.stringify(historyAfterChange)}`
    )
    assert(new Set(historyAfterChange.map((row) => row.entity_id)).size === 2, 'reorder history did not contain only changed sibling rows')

    undo(db)
    assert(orderFor(db, null, 'image').join(',') === 'image-a,image-b,image-c', 'undo did not restore the complete prior rank order')
    redo(db)
    assert(orderFor(db, null, 'image').join(',') === 'image-c,image-a,image-b', 'redo did not restore the complete reordered rank')

    const historyCountBeforeNoOp = (db.prepare('SELECT COUNT(*) AS count FROM history').get() as { count: number }).count
    const noOp = reorderSiblingItems(db, 'image-a', 'image-c', 'after')
    assert(noOp.ok && !noOp.changed, 'already-adjacent placement was not a successful no-op')
    assert((db.prepare('SELECT COUNT(*) AS count FROM history').get() as { count: number }).count === historyCountBeforeNoOp, 'no-op reorder wrote history')

    const invalidPlacement = reorderSiblingItems(db, 'image-a', 'image-b', 'beside')
    assert(!invalidPlacement.ok && !invalidPlacement.changed && Boolean(invalidPlacement.error), 'invalid placement was accepted')
    assert((db.prepare('SELECT COUNT(*) AS count FROM history').get() as { count: number }).count === historyCountBeforeNoOp, 'invalid placement wrote history')

    const invalidRequests: Array<[string, string, 'before' | 'after']> = [
      ['image-a', 'image-a', 'before'],
      ['image-a', 'folder-a', 'before'],
      ['image-a', 'nested-image', 'before']
    ]
    for (const [draggedId, targetId, placement] of invalidRequests) {
      const rejected = reorderSiblingItems(db, draggedId, targetId, placement)
      assert(!rejected.ok && !rejected.changed, `invalid reorder ${draggedId} -> ${targetId} was accepted`)
    }
    assert((db.prepare('SELECT COUNT(*) AS count FROM history').get() as { count: number }).count === historyCountBeforeNoOp, 'rejected reorder wrote history')

    db.prepare('UPDATE filesystem_items SET is_archived = 1 WHERE id = ?').run('image-b')
    const archivedRejected = reorderSiblingItems(db, 'image-a', 'image-b', 'before')
    assert(!archivedRejected.ok && !archivedRejected.changed, 'archived target was accepted')
    assert((db.prepare('SELECT COUNT(*) AS count FROM history').get() as { count: number }).count === historyCountBeforeNoOp, 'archived rejection wrote history')
    console.log('P5.1 same-parent sibling reorder regression passed')
  } finally {
    db?.close()
    rmSync(projectRoot, { recursive: true, force: true })
  }
}

void app.whenReady().then(run).then(() => app.quit(), (error) => {
  console.error(error)
  app.exit(1)
})
