// §10.0.5 — locateCropSourceImage: the crop's source image id, or undefined when it is trashed,
// its image set / an ancestor folder is trashed, or the annotation / image no longer exists.
import { app } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { locateCropSourceImage } from '../src/main/db/cropBrowserRepository'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

function run(): void {
  const root = mkdtempSync(join(tmpdir(), 'bs-locate-'))
  const db = openOrCreateProjectDatabase(root)
  try {
    const item = (id: string, type: string, parent: string | null, archived = 0): void => {
      db.prepare('INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)').run(id, parent, type, id, archived, 'x', 'x')
    }
    const image = (id: string, parent: string | null, archived = 0, setId: string | null = null): void => {
      item(id, 'image', parent, archived)
      db.prepare(
        "INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, uploaded_at, last_edited_at, image_set_id) VALUES (?, 'image/png', ?, 1, 1, 1, ?, 'x', 'x', ?)"
      ).run(id, `${id}.png`, `h-${id}`, setId)
    }
    const crop = (id: string, imageId: string): void => {
      db.prepare("INSERT INTO annotations (id, image_id, name, tool, geometry_json, created_at, last_edited_at) VALUES (?, ?, ?, 'rectangle', '{}', 'x', 'x')").run(id, imageId, id)
    }

    item('top', 'folder', null)
    item('inner', 'folder', 'top')
    item('deadFolder', 'folder', null, 1)
    item('set', 'imageSet', 'inner')
    item('deadSet', 'imageSet', null, 1)
    image('plain', null)
    image('nested', 'inner')
    image('member', 'inner', 0, 'set')
    image('trashed', null, 1)
    image('inDeadFolder', 'deadFolder')
    image('inDeadSet', null, 0, 'deadSet')
    for (const id of ['plain', 'nested', 'member', 'trashed', 'inDeadFolder', 'inDeadSet']) crop(`c-${id}`, id)

    assert(locateCropSourceImage(db, 'c-plain') === 'plain', 'root image')
    assert(locateCropSourceImage(db, 'c-nested') === 'nested', 'image in nested folders')
    assert(locateCropSourceImage(db, 'c-member') === 'member', 'set member resolves to the member itself')
    assert(locateCropSourceImage(db, 'c-trashed') === undefined, 'trashed image')
    assert(locateCropSourceImage(db, 'c-inDeadFolder') === undefined, 'image under a trashed folder')
    assert(locateCropSourceImage(db, 'c-inDeadSet') === undefined, 'member of a trashed set')
    assert(locateCropSourceImage(db, 'no-such-crop') === undefined, 'missing annotation')

    console.log('verify-crop-source-locate-db: all checks passed')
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
