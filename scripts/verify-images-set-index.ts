// Prompt 156 (SC-6) - schema v29 adds ONE index, images(image_set_id). Tested on a v28 copy: opening it adds the index, sets user_version 29, changes no row, is idempotent, and the planner uses
// it for the set lookups the global search runs. A fresh library has it too. Real temp database.
//   npx tsc -p tsconfig.scripts.json && npx electron out-scripts/scripts/verify-images-set-index.js
import { app } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { SCHEMA_VERSION } from '../src/main/db/schema'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const hasIndex = (db: ReturnType<typeof openOrCreateProjectDatabase>): boolean => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_images_set'").get() !== undefined

function run(): void {
  const root = mkdtempSync(join(tmpdir(), 'bs-setindex-'))
  try {
    assert(SCHEMA_VERSION >= 29, 'the schema version is 29 or later (v30 = Prompt 162)')
    let db = openOrCreateProjectDatabase(root)
    assert(hasIndex(db) && db.pragma('user_version', { simple: true }) === SCHEMA_VERSION, 'a fresh library has the index at the current version')
    db.prepare('INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES (?, NULL, ?, ?, 0, 0, ?, ?)').run('I1', 'image', 'one', '2026-01-01', '2026-01-01')
    db.prepare("INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, uploaded_at, last_edited_at) VALUES ('I1', 'image/png', 'a.png', 10, 10, 1, 'h', 'x', 'x')").run()
    // make it a v28 library: no index, user_version 28
    db.exec('DROP INDEX idx_images_set')
    db.pragma('user_version = 28')
    const before = JSON.stringify(db.prepare('SELECT * FROM images').all())
    db.close()
    db = openOrCreateProjectDatabase(root)
    assert(hasIndex(db) && db.pragma('user_version', { simple: true }) === SCHEMA_VERSION, 'a v28 copy gets the index and the current version on open')
    assert(JSON.stringify(db.prepare('SELECT * FROM images').all()) === before, 'no image row changed')
    const plan = (db.prepare('EXPLAIN QUERY PLAN SELECT id FROM images WHERE image_set_id = ?').all('S') as Array<{ detail: string }>).map((r) => r.detail).join(' | ')
    assert(/idx_images_set/.test(plan), `the planner uses it for a set lookup (${plan})`)
    db.close()
    db = openOrCreateProjectDatabase(root)
    assert(hasIndex(db) && db.pragma('user_version', { simple: true }) === SCHEMA_VERSION, 'opening again is idempotent')
    db.close()
    console.log('verify-images-set-index: all checks passed')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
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
