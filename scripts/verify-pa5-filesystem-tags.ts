import { app } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { getFilesystemItemTagNames, listActiveItems, replaceFilesystemItemTagNames } from '../src/main/db/filesystemRepository'
import { redo, undo } from '../src/main/db/mutate'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

function insertFilesystemItem(
  db: ReturnType<typeof openOrCreateProjectDatabase>,
  id: string,
  type: 'folder' | 'image'
): void {
  const timestamp = '2026-01-01T00:00:00.000Z'
  db.prepare(
    `INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at)
     VALUES (?, NULL, ?, ?, 0, 0, ?, ?)`
  ).run(id, type, type === 'folder' ? 'Tagged folder' : 'Tagged image', timestamp, timestamp)
}

async function run(): Promise<void> {
  const projectRoot = mkdtempSync(join(tmpdir(), 'blotstudio-pa5-'))
  let db: ReturnType<typeof openOrCreateProjectDatabase> | null = null
  try {
    db = openOrCreateProjectDatabase(projectRoot)
    assert(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'filesystem_folder_tags'").get(), 'folder tag table was not created')
    assert(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'filesystem_image_tags'").get(), 'image tag table was not created')

    insertFilesystemItem(db, 'folder-1', 'folder')
    insertFilesystemItem(db, 'image-1', 'image')
    const timestamp = '2026-01-01T00:00:00.000Z'
    db.prepare(
      `INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, uploaded_at, last_edited_at)
       VALUES ('image-1', 'image/png', 'image.png', 1, 1, 1, 'hash', ?, ?)`
    ).run(timestamp, timestamp)
    db.prepare("INSERT INTO tags (id, name) VALUES ('crop-tag', 'Crop tag')").run()
    db.prepare(
      `INSERT INTO annotations (id, image_id, name, tool, geometry_json, created_at, last_edited_at)
       VALUES ('annotation-1', 'image-1', 'crop', 'rectangle', '{}', ?, ?)`
    ).run(timestamp, timestamp)
    db.prepare("INSERT INTO annotation_tags (annotation_id, tag_id) VALUES ('annotation-1', 'crop-tag')").run()

    assert(replaceFilesystemItemTagNames(db, 'image-1', ['Image tag']), 'image tag replacement rejected a valid image')
    assert(getFilesystemItemTagNames(db, 'image-1')?.join(',') === 'Image tag', 'image authoritative tag read returned the wrong set')
    const imageRow = listActiveItems(db).find((item) => item.id === 'image-1')
    assert(imageRow?.tags === 'Crop tag, Image tag', 'image Tags cell did not union crop and image-owned tags')

    const historyBeforeNoOp = (db.prepare('SELECT COUNT(*) AS count FROM history').get() as { count: number }).count
    assert(replaceFilesystemItemTagNames(db, 'image-1', [' image tag ']), 'case/whitespace-only image save was rejected')
    assert((db.prepare('SELECT COUNT(*) AS count FROM history').get() as { count: number }).count === historyBeforeNoOp, 'case/whitespace-only image save wrote history')

    undo(db)
    assert(getFilesystemItemTagNames(db, 'image-1')?.length === 0, 'undo did not remove the image-owned tag')
    assert(listActiveItems(db).find((item) => item.id === 'image-1')?.tags === 'Crop tag', 'undo did not retain the crop-derived tag')
    redo(db)
    assert(getFilesystemItemTagNames(db, 'image-1')?.join(',') === 'Image tag', 'redo did not restore the image-owned tag')

    assert(replaceFilesystemItemTagNames(db, 'folder-1', ['Folder tag']), 'folder tag replacement rejected a valid folder')
    assert(getFilesystemItemTagNames(db, 'folder-1')?.join(',') === 'Folder tag', 'folder authoritative tag read returned the wrong set')
    assert(listActiveItems(db).find((item) => item.id === 'folder-1')?.tags === 'Folder tag', 'folder Tags cell did not show folder-owned tags')

    db.close()
    db = openOrCreateProjectDatabase(projectRoot)
    assert(getFilesystemItemTagNames(db, 'folder-1')?.join(',') === 'Folder tag', 'folder tags did not persist after reopening')
    assert(listActiveItems(db).find((item) => item.id === 'image-1')?.tags === 'Crop tag, Image tag', 'image tag union did not persist after reopening')
    console.log('PA5 filesystem tag regression passed')
  } finally {
    db?.close()
    rmSync(projectRoot, { recursive: true, force: true })
  }
}

void app.whenReady().then(run).then(() => app.quit(), (error) => {
  console.error(error)
  app.exit(1)
})
