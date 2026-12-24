// Prompt 302 (spec Rev 337 DU-1) - `Import as a copy`, on a SYNTHETIC library in a temporary folder (never a user library), at the database level, plus the modal's own source:
//   a file that matches a LIVE image is still reported as a duplicate (the row's default unchanged: Skip / Import all anyway as before); committed with `copyOf` it becomes
//   `<name> (copy)` (`(copy 2)` next time) that shares the matched image's stored original (a hard link: no second copy of the bytes), no crops, duplicate_of_image_id = the
//   matched image, and one undo step; a stale or wrong `copyOf` (another hash, an image in the Recycle Bin) imports as an ordinary file; the duplicate modal offers the
//   third choice `Import as a copy` on every row, unticked by default.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-import-as-copy.js
import { app } from 'electron'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { undo } from '../src/main/db/mutate'
import { commitImport, importFiles } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { archiveItem } from '../src/main/db/filesystemRepository'
import { resolveOriginalPath } from '../src/main/storage/originalFiles'
import { png16 } from './helpers/syntheticImages'
import type { CommitImportFile } from '../src/shared/importTypes'
import { encodeFloat32Tiff } from '../src/main/import/tiffReader'
import { commitAcquisition } from '../src/main/import/acquisitionCommit'
import { describeLooseTiffs } from '../src/main/import/describeLooseTiffs'
import { validateAcquisitionRequest } from '../src/main/import/acquisitionValidate'
import { describeAreaOutcome, type AcquisitionPreviewArea } from '../src/shared/acquisitionTypes'

const log: string[] = []
let failures = 0
function check(cond: unknown, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-302-copy-'))
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-302-copy-src-'))
  const db = openOrCreateProjectDatabase(root)
  const one = <T>(sql: string, ...args: unknown[]): T => db.prepare(sql).get(...args) as T
  const count = (sql: string, ...args: unknown[]): number => (db.prepare(sql).get(...args) as { n: number }).n
  const mk = async (name: string, scale: number): Promise<CommitImportFile> => {
    const g = new Uint16Array(80 * 40)
    for (let i = 0; i < g.length; i++) g[i] = ((i % 80) * scale) % 60000
    const file = path.join(src, name)
    const buffer = png16(80, 40, g)
    fs.writeFileSync(file, buffer)
    return { path: file, fileSizeBytes: buffer.length, hash: await sha256Stream(file), mimeType: 'image/png' }
  }
  try {
    log.push('1. a library with scan.png and a crop on it')
    const f = await mk('scan.png', 300)
    const first = await commitImport(db, root, [f], null)
    const original = first.imageIds[0]
    const ts = new Date().toISOString()
    db.prepare("INSERT INTO annotations (id, image_id, name, entry_name, protein_name, tool, geometry_json, created_at, last_edited_at) VALUES (?, ?, '', 'Actin', '', 'rectangle', '{}', ?, ?)").run(randomUUID(), original, ts, ts)

    log.push('2. the same file again: still a duplicate row (the default unchanged)')
    const [analysis] = await importFiles(db, [f.path])
    check(analysis.status === 'duplicate' && analysis.existingImageId === original, `status ${analysis.status}, matching the live image`)

    log.push('3. Import as a copy')
    const historyBefore = count('SELECT COALESCE(MAX(command_seq), 0) AS n FROM history')
    const asCopy = await commitImport(db, root, [{ ...f, copyOf: original }], null)
    const copy = asCopy.imageIds[0]
    const row = one<Record<string, unknown>>('SELECT i.*, f.name AS itemName FROM images i JOIN filesystem_items f ON f.id = i.id WHERE i.id = ?', copy)
    check(asCopy.importedCount === 1 && row.itemName === 'scan (copy).png', `a new image item "${String(row.itemName)}"`)
    check(row.duplicate_of_image_id === original && row.content_hash === f.hash, 'duplicate_of_image_id = the matched image; the same content hash')
    check(count('SELECT COUNT(*) AS n FROM annotations WHERE image_id = ?', copy) === 0, 'no crops (a fresh import has none)')
    check(count('SELECT COALESCE(MAX(command_seq), 0) AS n FROM history') === historyBefore + 1, 'one undo step')
    const po = await resolveOriginalPath(root, original, f.hash)
    const pc = await resolveOriginalPath(root, copy, f.hash)
    check(po !== pc && fs.statSync(po, { bigint: true }).ino === fs.statSync(pc, { bigint: true }).ino, 'the stored original is shared (a hard link of the matched image\'s file)')
    const again = await commitImport(db, root, [{ ...f, copyOf: original }], null)
    check(one<{ name: string }>('SELECT name FROM filesystem_items WHERE id = ?', again.imageIds[0]).name === 'scan (copy 2).png', 'a second copy is `scan (copy 2).png`')
    undo(db)
    check(!one('SELECT 1 AS x FROM images WHERE id = ?', again.imageIds[0]), 'undo removes the second copy')

    log.push('4. a wrong or stale copyOf imports as an ordinary file')
    const other = await mk('other.png', 170)
    const wrong = await commitImport(db, root, [{ ...other, copyOf: original }], null)
    const w = one<Record<string, unknown>>('SELECT i.duplicate_of_image_id AS d, f.name AS n FROM images i JOIN filesystem_items f ON f.id = i.id WHERE i.id = ?', wrong.imageIds[0])
    check(w.d === null && w.n === 'other.png', 'another file\'s hash: an ordinary import')
    archiveItem(db, original)
    const binned = await commitImport(db, root, [{ ...f, copyOf: original }], null)
    const b = one<Record<string, unknown>>('SELECT i.duplicate_of_image_id AS d, f.name AS n FROM images i JOIN filesystem_items f ON f.id = i.id WHERE i.id = ?', binned.imageIds[0])
    check(b.d === null && b.n === 'scan.png', 'the matched image in the Recycle Bin: an ordinary import')

    log.push('5. an acquisition: an existing channel row ticked `Import as a copy`')
    const t1 = path.join(src, 'scan_700.tif')
    const t2 = path.join(src, 'scan_800.tif')
    fs.writeFileSync(t1, encodeFloat32Tiff(Float32Array.from({ length: 24 * 16 }, (_, i) => (i * 7) % 997), 24, 16))
    fs.writeFileSync(t2, encodeFloat32Tiff(Float32Array.from({ length: 24 * 16 }, (_, i) => (i * 13) % 991), 24, 16))
    const lone = await commitImport(db, root, [{ path: t1, fileSizeBytes: fs.statSync(t1).size, hash: await sha256Stream(t1), mimeType: 'image/tiff' }], null)
    const existing = lone.imageIds[0]
    const d = describeLooseTiffs([t1, t2], { labels: ['700', '800'], areaName: 'scanA' })
    d.source = { path: src, name: 'scanA.zip', sha256: 'ab'.repeat(32), sizeBytes: 123 }
    const choices = { scanAreas: [{ channels: [{ include: true, duplicate: 'copy' as const }, { include: true, duplicate: 'use-existing' as const }] }] }
    let valid = true
    try {
      validateAcquisitionRequest(d, choices, null)
    } catch {
      valid = false
    }
    check(valid, 'the request validator accepts the `copy` resolution')
    const acq = await commitAcquisition(db, root, d, choices, null)
    const setRows = acq.createdSetIds[0] ? (db.prepare('SELECT i.id, i.duplicate_of_image_id AS d, f.name FROM images i JOIN filesystem_items f ON f.id = i.id WHERE i.image_set_id = ? ORDER BY i.channel_slot').all(acq.createdSetIds[0]) as Array<{ id: string; d: string | null; name: string }>) : []
    check(acq.ok && acq.createdImageIds.length === 2 && setRows.length === 2, `two new images in one new set (${acq.createdImageIds.length} created)`)
    check(setRows[0]?.d === existing && setRows[0]?.name === 'scan_700 (copy).tif' && setRows[1]?.d === null, `the copied channel is "${setRows[0]?.name}", a copy of the library's image; the new channel is not a copy`)
    check(one<{ s: string | null }>('SELECT image_set_id AS s FROM images WHERE id = ?', existing).s === null, 'the library\'s own image is not moved into the set')
    const pe = await resolveOriginalPath(root, existing, String(one<{ h: string }>('SELECT content_hash AS h FROM images WHERE id = ?', existing).h))
    const pcopy = await resolveOriginalPath(root, setRows[0].id, String(one<{ h: string }>('SELECT content_hash AS h FROM images WHERE id = ?', setRows[0].id).h))
    check(fs.statSync(pe, { bigint: true }).ino === fs.statSync(pcopy, { bigint: true }).ino, 'the copied channel shares the stored original')
    const area: AcquisitionPreviewArea = { name: 'scanA', channels: [{ status: 'existing', existingSetName: null }, { status: 'new', existingSetName: null }] } as unknown as AcquisitionPreviewArea
    check(describeAreaOutcome(area, [false, true]).creates === 'set' && describeAreaOutcome(area, [false, true]).joinedExisting === 1 && describeAreaOutcome(area, [false, true], [true, false]).newImages === 2, 'the preview card counts a copy row as a new image (default: it stands in, as before)')
    check((db.prepare('PRAGMA foreign_key_check').all() as unknown[]).length === 0, 'foreign keys ok')
    db.close()

    log.push('6. the duplicate modal: the third choice on every row, unticked by default')
    const modal = fs.readFileSync(path.resolve('src/renderer/src/components/import/DuplicateResolutionModal.tsx'), 'utf8')
    check(modal.includes("export const IMPORT_AS_COPY_LABEL = 'Import as a copy'") && /<li key=\{d\.path\}[\s\S]*IMPORT_AS_COPY_LABEL[\s\S]*<\/li>/.test(modal), 'each row carries `Import as a copy`')
    check(/useState<ReadonlySet<string>>\(\(\) => new Set\(\)\)/.test(modal), 'no row is ticked when the modal opens (the default unchanged)')
    check(modal.includes('Skip duplicates') && modal.includes('Import all anyway'), 'the two buttons are as before')
    const manager = fs.readFileSync(path.resolve('src/renderer/src/state/useImportManager.ts'), 'utf8')
    check(/copyOf: result\.existingImageId/.test(manager), 'a ticked row is committed with copyOf = the matched image')
    const card = fs.readFileSync(path.resolve('src/renderer/src/components/import/AcquisitionPreviewModal.tsx'), 'utf8')
    check(/channel\.status === 'existing' && !restored[\s\S]*IMPORT_AS_COPY_LABEL/.test(card) && /area\.channels\.map\(\(\) => false\)/.test(card), 'the acquisition card offers it on every existing row, unticked by default')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
    fs.rmSync(src, { recursive: true, force: true })
  }
}

void app.whenReady().then(async () => {
  try {
    await run()
  } catch (error) {
    failures++
    log.push(`  FAIL threw: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-import-as-copy: all checks passed' : `verify-import-as-copy: ${failures} FAILED`)
  app.exit(failures === 0 ? 0 : 1)
})
