// §8.2.4 — a drop from the Import strip against a real temp library (real PNGs, real renditions, real history):
// wedge placement + ONE undo step, combine as a set, add as layers, folder import. Runs under Electron.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-import-drop-db.js
import { app } from 'electron'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { redo, undo } from '../src/main/db/mutate'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { wedgeInsertIndex } from '../src/shared/importDrop'
import type { CommitImportFile } from '../src/shared/importTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

async function run(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'bs-drop-'))
  const files = mkdtempSync(join(tmpdir(), 'bs-drop-src-'))
  mkdirSync(join(root, 'assets', 'originals'), { recursive: true })
  const db = openOrCreateProjectDatabase(root)
  try {
    let n = 0
    const makeFile = async (): Promise<CommitImportFile> => {
      n += 1
      const path = join(files, `drop${n}.png`)
      writeFileSync(path, await sharp({ create: { width: 40, height: 30, channels: 3, background: { r: (n * 40) % 255, g: 90, b: 160 } } }).png().toBuffer())
      return { path, fileSizeBytes: 1, hash: await sha256Stream(path), mimeType: 'image/png' }
    }
    const item = (id: string, type: string, parent: string | null, sortOrder = 0): void => {
      db.prepare('INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES (?, ?, ?, ?, 0, ?, ?, ?)').run(id, parent, type, id, sortOrder, '2026-01-01', '2026-01-01')
    }
    let tick = 0
    const image = (id: string, parent: string | null, sortOrder = 0, setId: string | null = null, slot: string | null = null): void => {
      item(id, 'image', parent, sortOrder)
      db.prepare("INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, image_set_id, channel_slot, uploaded_at, last_edited_at) VALUES (?, 'image/png', ?, 10, 10, 1, ?, ?, ?, ?, 'x')").run(id, `${id}.png`, `h-${id}`, setId, slot, `2026-01-01T00:00:0${tick++}`)
    }
    const tip = (): number => (db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM history').get() as { n: number }).n
    const steps = (since: number): number => (db.prepare('SELECT COUNT(DISTINCT command_seq) AS n FROM history WHERE id > ?').get(since) as { n: number }).n
    const order = (parent: string | null): string[] =>
      (db.prepare("SELECT id FROM filesystem_items WHERE is_archived = 0 AND type <> 'folder' AND parent_id IS ? ORDER BY sort_order, name, id").all(parent) as Array<{ id: string }>).map((r) => r.id)
    const snapshot = (): string => JSON.stringify([db.prepare('SELECT * FROM filesystem_items ORDER BY id').all(), db.prepare('SELECT id, image_set_id, channel_slot FROM images ORDER BY id').all()])

    // ---------- wedge placement: the persisted manual order, in the SAME step as the import ----------
    item('F', 'folder', null)
    image('A', 'F', 0)
    image('B', 'F', 1)
    image('C', 'F', 2)
    const siblings = db.prepare('SELECT id, parent_id, type, sort_order, name FROM filesystem_items WHERE parent_id = ?').all('F') as Array<{ id: string; parent_id: string | null; type: 'image'; sort_order: number; name: string }>
    const index = wedgeInsertIndex(siblings, 'B', 'before') // a wedge between A and B
    assert(index === 1, 'the wedge between A and B is index 1')
    const before = snapshot()
    const mark = tip()
    const result = await commitImport(db, root, [await makeFile(), await makeFile()], 'F', undefined, { wedgeIndex: index })
    assert(result.importedCount === 2 && result.failed.length === 0, 'two files imported')
    const [n1, n2] = result.imageIds
    assert(JSON.stringify(order('F')) === JSON.stringify(['A', n1, n2, 'B', 'C']), `new entries sit at the wedge: ${order('F')}`)
    assert(steps(mark) === 1, `wedge import is ONE undo step (${steps(mark)})`)
    assert(undo(db) !== null && snapshot() === before, 'one undo removes the new entries AND restores every sibling position exactly')
    assert(JSON.stringify(order('F')) === JSON.stringify(['A', 'B', 'C']), 'order restored')
    assert(redo(db) !== null && JSON.stringify(order('F')) === JSON.stringify(['A', n1, n2, 'B', 'C']), 'redo restores the placement')
    assert(undo(db) !== null, 'undo (leave clean)')

    // ---------- plain import into a folder (no wedge): unchanged behaviour ----------
    const mark2 = tip()
    const folderImport = await commitImport(db, root, [await makeFile()], 'F')
    assert(steps(mark2) === 1 && (db.prepare('SELECT parent_id AS p FROM filesystem_items WHERE id = ?').get(folderImport.imageIds[0]) as { p: string }).p === 'F', 'folder import: one step, parent is the folder')
    assert(order('F').length === 4 && order('F').includes(folderImport.imageIds[0]), 'it joins the folder')
    assert(undo(db) !== null && order('F').length === 3, 'undo')

    // ---------- combine: drop ON an image -> a set with that image, one step ----------
    image('T', null, 5)
    const snapT = snapshot()
    const mark3 = tip()
    const combine = await commitImport(db, root, [await makeFile(), await makeFile()], null, undefined, { join: { kind: 'combine', targetImageId: 'T' } })
    assert(combine.createdSetId && combine.importedCount === 2, 'a set was created')
    const members = db.prepare('SELECT id, channel_slot AS slot FROM images WHERE image_set_id = ? ORDER BY channel_slot').all(combine.createdSetId) as Array<{ id: string; slot: string }>
    assert(members.length === 3 && members[0].id === 'T' && members[0].slot === 'C1' && members[1].slot === 'C2' && members[2].slot === 'C3', `target is C1, the dropped files C2/C3: ${JSON.stringify(members)}`)
    const setRow = db.prepare("SELECT parent_id AS p, sort_order AS s, type FROM filesystem_items WHERE id = ?").get(combine.createdSetId) as { p: string | null; s: number; type: string }
    assert(setRow.type === 'imageSet' && setRow.p === null && setRow.s === 5, 'the set takes the target image place (parent and sort order)')
    assert(steps(mark3) === 1, `combine is ONE undo step (${steps(mark3)})`)
    assert(undo(db) !== null && snapshot() === snapT, 'one undo: no set, T standalone again, the new images gone')
    assert(redo(db) !== null && (db.prepare('SELECT COUNT(*) AS n FROM images WHERE image_set_id IS NOT NULL').get() as { n: number }).n === 3, 'redo restores the set')
    assert(undo(db) !== null, 'undo (leave clean)')

    // ---------- add as layers: drop ON a set ----------
    item('S', 'imageSet', null, 7)
    image('L1', null, 0, 'S', 'C1')
    image('L2', null, 0, 'S', 'C2')
    const snapS = snapshot()
    const mark4 = tip()
    const added = await commitImport(db, root, [await makeFile()], null, undefined, { join: { kind: 'addLayers', setId: 'S' } })
    assert(added.createdSetId === undefined && added.importedCount === 1, 'no new set is created')
    const layers = db.prepare('SELECT id, channel_slot AS slot FROM images WHERE image_set_id = ? ORDER BY channel_slot').all('S') as Array<{ id: string; slot: string }>
    assert(layers.length === 3 && layers[2].id === added.imageIds[0] && layers[2].slot === 'C3', `the file is a new layer C3: ${JSON.stringify(layers)}`)
    assert(steps(mark4) === 1, 'add-layer is ONE undo step')
    assert(undo(db) !== null && snapshot() === snapS, 'one undo removes the layer')

    // ---------- a target that no longer exists: nothing is copied, nothing written ----------
    const before5 = snapshot()
    const assetsBefore = readdirSync(join(root, 'assets', 'originals')).length
    const gone = await commitImport(db, root, [await makeFile()], null, undefined, { join: { kind: 'combine', targetImageId: 'does-not-exist' } })
    assert(gone.importedCount === 0 && gone.failed.length === 1 && snapshot() === before5 && readdirSync(join(root, 'assets', 'originals')).length === assetsBefore, 'a vanished target: library and files untouched')

    console.log('verify-import-drop-db: all checks passed')
  } finally {
    db.close()
    rmSync(root, { recursive: true, force: true })
    rmSync(files, { recursive: true, force: true })
  }
}

void app.whenReady().then(run).then(
  () => app.quit(),
  (error) => {
    console.error(error)
    app.exit(1)
  }
)
