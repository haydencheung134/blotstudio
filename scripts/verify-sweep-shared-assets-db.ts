// Prompt 256 (spec Rev 319 RS-4, RS-5) - the originals sweep and a second copy of the database sharing one assets folder.
// The case of the user's library: OneDrive kept `project-<COMPUTER>.sqlite` beside project.sqlite (SD-1), both copies use the one assets/originals folder.
// A versioned original that only the OTHER copy references (an image only that copy has, or a version only that copy points at) was deleted by this copy's
// sweep at open (CONFIRMED on the code before the fix). After the fix the sweep deletes nothing while a copy is in the folder (mayDeleteOriginals), and
// with no copy it still deletes a truly unreferenced version and its renditions (today's retention, section 8.3.4.2 Option A).
// Runs under Electron like the other DB scripts:
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-sweep-shared-assets-db.js
import { app } from 'electron'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import sharp from 'sharp'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { generateRenditions } from '../src/main/import/generateRenditions'
import { sha256Stream } from '../src/main/import/hash'
import { sweepUnreachableOriginals } from '../src/main/storage/originalsSweep'
import { mayDeleteOriginals } from '../src/main/storage/originalsGuard'
import { hash12, renditionsRoot, resolveOriginalPathSync, versionedOriginalName } from '../src/main/storage/originalFiles'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const STAMP = '2026-01-01T00:00:00.000Z'

async function png(path: string, colour: { r: number; g: number; b: number }, noise = 0): Promise<void> {
  const buffer = await sharp({ create: { width: 24, height: 16, channels: 3, background: colour } }).png().toBuffer()
  writeFileSync(path, noise ? Buffer.concat([buffer, Buffer.alloc(noise)]) : buffer)
}

function insertImage(db: Database.Database, id: string, name: string, hash: string): void {
  db.prepare('INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES (?, NULL, ?, ?, 0, 0, ?, ?)').run(id, 'image', name, STAMP, STAMP)
  db.prepare(
    `INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, uploaded_at, last_edited_at, pixel_format, display_min, display_max, display_gamma)
     VALUES (?, 'image/png', ?, 24, 16, 1, ?, ?, ?, 'uchar', 0, 255, 1)`
  ).run(id, `${name}.png`, hash, STAMP, STAMP)
}

// a versioned original (as the v31 upgrade names every pre-v31 image) with its renditions under r<hash12>/
async function versioned(root: string, id: string, colour: { r: number; g: number; b: number }, noise = 0): Promise<{ hash: string; file: string }> {
  const tmp = join(root, `src-${id}-${noise}.png`)
  await png(tmp, colour, noise)
  const hash = await sha256Stream(tmp)
  const file = join(root, 'assets', 'originals', versionedOriginalName(id, hash, '.png'))
  copyFileSync(tmp, file)
  rmSync(tmp)
  await generateRenditions(file, root, id, join(renditionsRoot(root, id), `r${hash12(hash)}`))
  return { hash, file }
}

async function run(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), `${process.env.BS_TEMP_PREFIX ?? 'bs'}-sweep-`))
  let a: Database.Database | null = null
  try {
    mkdirSync(join(root, 'assets', 'originals'), { recursive: true })
    a = openOrCreateProjectDatabase(root) // project.sqlite: this computer's copy
    const shared = await versioned(root, 'IMGSHARED', { r: 200, g: 30, b: 30 })
    insertImage(a, 'IMGSHARED', 'shared', shared.hash)
    a.pragma('wal_checkpoint(TRUNCATE)')
    // the sync app's copy: the same library, then changed on the other computer
    const copyName = 'project-OTHERPC.sqlite'
    copyFileSync(join(root, 'project.sqlite'), join(root, copyName))
    const b = new Database(join(root, copyName))
    const onlyB = await versioned(root, 'IMGONLYB', { r: 30, g: 200, b: 30 }) // an image only the other copy has
    insertImage(b, 'IMGONLYB', 'only in the other copy', onlyB.hash)
    const newer = await versioned(root, 'IMGSHARED', { r: 200, g: 30, b: 30 }, 7) // a version of a shared image only the other copy points at (an in-place replace before Prompt 179)
    b.prepare('UPDATE images SET content_hash = ? WHERE id = ?').run(newer.hash, 'IMGSHARED')
    b.close()
    const onlyBRend = join(renditionsRoot(root, 'IMGONLYB'), `r${hash12(onlyB.hash)}`)
    assert(existsSync(onlyB.file) && existsSync(newer.file) && existsSync(onlyBRend), 'setup: the other copy\'s files are on disk')

    // RS-5: a copy in the folder -> the guard says no, the sweep deletes nothing (each file the other copy needs stays, with its renditions)
    const guard = mayDeleteOriginals(root)
    assert(!guard.ok && /project-OTHERPC\.sqlite/.test(guard.reason), `the guard refuses while a copy is present (${JSON.stringify(guard)})`)
    const kept = sweepUnreachableOriginals(a, root)
    assert(kept.deleted.length === 0, `with a copy present the sweep deletes nothing (deleted: ${kept.deleted.join(', ') || 'none'})`)
    assert(existsSync(onlyB.file) && existsSync(newer.file) && existsSync(onlyBRend) && existsSync(shared.file), 'every file the other copy references is still on disk')
    const bRead = new Database(join(root, copyName), { readonly: true })
    for (const row of bRead.prepare('SELECT id, content_hash FROM images').all() as Array<{ id: string; content_hash: string }>) {
      assert(resolveOriginalPathSync(root, row.id, row.content_hash) !== null, `the other copy's image ${row.id} still resolves to its stored file`)
    }
    bRead.close()

    // a copy whose header is not (yet) readable as SQLite (a sync placeholder, a half-written download) still counts: the name decides
    rmSync(join(root, copyName))
    writeFileSync(join(root, 'project (1).sqlite'), 'not yet downloaded')
    assert(!mayDeleteOriginals(root).ok && sweepUnreachableOriginals(a, root).deleted.length === 0, 'a project*.sqlite that is not readable yet also stops the sweep')
    rmSync(join(root, 'project (1).sqlite'))

    // the app's own files never count as a copy (backups, journal)
    writeFileSync(join(root, 'project.sqlite.pre-v31.bak'), 'backup')
    assert(mayDeleteOriginals(root).ok, 'a backup (.bak) is not a copy: the guard allows the sweep')

    // no copy: today's retention - a version no database references is deleted, with its renditions; the referenced one stays
    const swept = sweepUnreachableOriginals(a, root)
    assert(swept.deleted.length === 2 && !existsSync(onlyB.file) && !existsSync(newer.file) && !existsSync(onlyBRend), `with no copy the truly unreferenced versions go (deleted: ${swept.deleted.join(', ')})`)
    assert(existsSync(shared.file) && resolveOriginalPathSync(root, 'IMGSHARED', shared.hash) === shared.file, 'the version this database references stays')
    assert(sweepUnreachableOriginals(a, root).deleted.length === 0, 'the sweep is idempotent')
    a.close()
    a = null
  } finally {
    a?.close()
    rmSync(root, { recursive: true, force: true })
  }
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(run).then(
  () => {
    console.log('verify-sweep-shared-assets-db: all checks passed')
    app.quit()
  },
  (error) => {
    console.error(error)
    app.exit(1)
  }
)
