// §8.9.12 — schema v21 migration against COPIES of real libraries (never the originals).
// BS_REAL_LIBS = ';'-separated library folders (each containing project.sqlite). Only project.sqlite (+ -wal/-shm)
// is copied to a temp folder; the migration runs on the copy.
//   BS_REAL_LIBS="C:\lib1;C:\lib2" env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-quant-control-migration.js
import { app } from 'electron'
import Database from 'better-sqlite3'
import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { SCHEMA_VERSION } from '../src/main/db/schema'
import { setQuantControl } from '../src/main/db/quantificationRepository'
import { undo } from '../src/main/db/mutate'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

function run(): void {
  const libs = (process.env.BS_REAL_LIBS ?? '').split(';').filter(Boolean)
  assert(libs.length > 0, 'set BS_REAL_LIBS to at least one library folder')
  const reopened: Array<{ open: boolean; close(): void }> = []
  for (const lib of libs) {
    const copy = mkdtempSync(join(tmpdir(), 'bs-migrate-'))
    try {
      for (const name of ['project.sqlite', 'project.sqlite-wal', 'project.sqlite-shm']) {
        if (existsSync(join(lib, name))) copyFileSync(join(lib, name), join(copy, name))
      }
      // BEFORE: read the copy with a plain connection (no migration)
      const raw = new Database(join(copy, 'project.sqlite'), { readonly: true })
      const versionBefore = raw.pragma('user_version', { simple: true }) as number
      const hadColumn = (raw.prepare('PRAGMA table_info(images)').all() as Array<{ name: string }>).some((c) => c.name === 'quant_is_control')
      const imagesBefore = raw.prepare('SELECT COUNT(*) AS n FROM images').get() as { n: number }
      const idsBefore = (raw.prepare('SELECT id, content_hash, image_set_id, channel_slot FROM images ORDER BY id').all() as Array<Record<string, unknown>>)
      raw.close()

      const db = openOrCreateProjectDatabase(copy)
      try {
        assert((db.pragma('user_version', { simple: true }) as number) === SCHEMA_VERSION && SCHEMA_VERSION >= 23, `${lib}: user_version is ${SCHEMA_VERSION} after opening (was ${versionBefore}, column ${hadColumn ? 'already there' : 'absent'})`)
        const columns = db.prepare('PRAGMA table_info(images)').all() as Array<{ name: string; notnull: number; dflt_value: string | null }>
        const column = columns.find((c) => c.name === 'quant_is_control')
        assert(column && column.notnull === 1 && column.dflt_value === '0', `${lib}: images.quant_is_control INTEGER NOT NULL DEFAULT 0`)
        const index = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_images_one_quant_control'").get() as { sql: string } | undefined
        assert(index && /WHERE quant_is_control = 1 AND image_set_id IS NOT NULL/.test(index.sql), `${lib}: the partial unique index exists`)
        const imagesAfter = db.prepare('SELECT COUNT(*) AS n FROM images').get() as { n: number }
        assert(imagesAfter.n === imagesBefore.n, `${lib}: no image row lost (${imagesBefore.n})`)
        // Only a library that did NOT have the column yet must start with no controls; one already used in a v21+ build has real loading controls (Prompt 113: this assertion was stale).
        if (!hadColumn) assert((db.prepare('SELECT COUNT(*) AS n FROM images WHERE quant_is_control <> 0').get() as { n: number }).n === 0, `${lib}: every existing image starts as not-a-control`)
        const idsAfter = db.prepare('SELECT id, content_hash, image_set_id, channel_slot FROM images ORDER BY id').all()
        assert(JSON.stringify(idsAfter) === JSON.stringify(idsBefore), `${lib}: existing image data untouched`)
        // idempotent: opening again changes nothing and does not fail
        db.close()
        const again = openOrCreateProjectDatabase(copy)
        reopened.push(again)
        assert((again.pragma('user_version', { simple: true }) as number) === SCHEMA_VERSION, `${lib}: reopening is a no-op`)
        // storage-level uniqueness on real data, if the library has a set with two active members
        const set = again.prepare(
          `SELECT i.image_set_id AS setId, GROUP_CONCAT(i.id) AS ids FROM images i JOIN filesystem_items f ON f.id = i.id
           WHERE i.image_set_id IS NOT NULL AND f.is_archived = 0
             AND NOT EXISTS (SELECT 1 FROM images c WHERE c.image_set_id = i.image_set_id AND c.quant_is_control = 1) -- a set already used in a v21+ build may have a real control: exercise one that has none
           GROUP BY i.image_set_id HAVING COUNT(*) >= 2 LIMIT 1`
        ).get() as { setId: string; ids: string } | undefined
        if (set) {
          const [a, b] = set.ids.split(',')
          const first = setQuantControl(again, a, true)
          assert(first.ok && first.changed, `${lib}: control set on a real set member`)
          let violated = false
          try {
            again.prepare('UPDATE images SET quant_is_control = 1 WHERE id = ?').run(b)
          } catch {
            violated = true
          }
          assert(violated, `${lib}: a second control in the same set is impossible in storage`)
          const swap = setQuantControl(again, b, true)
          assert(swap.ok && swap.replacedImageId === a, `${lib}: replacing reports the replaced channel`)
          assert(undo(again) !== null && (again.prepare('SELECT quant_is_control AS c FROM images WHERE id = ?').get(a) as { c: number }).c === 1, `${lib}: undo restores the first control`)
          assert(undo(again) !== null && (again.prepare('SELECT COUNT(*) AS n FROM images WHERE quant_is_control = 1 AND image_set_id = ?').get(set.setId) as { n: number }).n === 0, `${lib}: undo again clears it (in that set)`)
        }
        console.log(`${lib}: migrated copy OK (user_version ${versionBefore} -> 23, ${imagesBefore.n} images${set ? ', set control exercised on real data' : ', no multi-member set to exercise'})`)
        again.close()
      } finally {
        if (db.open) db.close()
        // an assertion that fails after the reopen must report ITSELF, not a locked temp file
        for (const handle of reopened) if (handle.open) handle.close()
      }
    } finally {
      rmSync(copy, { recursive: true, force: true })
    }
  }
}

app.whenReady().then(() => {
  try {
    run()
    console.log('verify-quant-control-migration: all checks passed')
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  }
})
