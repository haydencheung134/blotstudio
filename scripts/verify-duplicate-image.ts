// Prompt 302 (spec Rev 337 DU-2 / DU-3) - `Duplicate image`, at the database level, on a SYNTHETIC library in a temporary folder (never a user library):
//   names `<name> (copy)`, `(copy 2)`, `(copy 3)` among siblings; every crop renamed so no two crops of the library share a name (a crop elsewhere already called `Actin (copy)`
//   pushes the first copy's crop to `Actin (copy 2)`); copied: display numbers, orientation, tint, MW marks (crop links remapped), quantification regions, notes, tags, antibody
//   records, the shared-from record, every crop; NOT copied: figure usage, history, locks; placed right after the original (a set member: a lone image after its set); one undo
//   step named `Duplicate image` (undo removes the copy and its crops, redo restores them with the same ids); the stored original is shared (a hard link: one set of bytes);
//   duplicate detection sees the copy as live; the originals sweep never deletes the copy's file, also after the original is deleted for good (its row gone: SET NULL).
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-duplicate-image.js
import { app } from 'electron'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { historyList, redo, undo } from '../src/main/db/mutate'
import { commitImport, importFiles } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { handleImageOnImageDrop } from '../src/main/db/imageSetRepository'
import { archiveItem, createFolder, listActiveItems, renameItem } from '../src/main/db/filesystemRepository'
import { findLiveByHash } from '../src/main/db/liveImages'
import { duplicateImages, nextCopyItemName, nextCopyName } from '../src/main/db/duplicateImage'
import { duplicateOfRecord } from '../src/main/db/duplicateOf'
import { resolveOriginalPath, storedFileMissing } from '../src/main/storage/originalFiles'
import { sweepUnreachableOriginals } from '../src/main/storage/originalsSweep'
import { compareDefaultFilesystemItems, filesystemTypeRank } from '../src/shared/filesystemOrder'
import { png16 } from './helpers/syntheticImages'
import type { CommitImportFile } from '../src/shared/importTypes'
import type { FilesystemItemRow } from '../src/shared/filesystemTypes'

const log: string[] = []
let failures = 0
function check(cond: unknown, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-302-dup-'))
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-302-dup-src-'))
  const db = openOrCreateProjectDatabase(root)
  let seq = 0
  const mk = async (name: string, scale: number): Promise<CommitImportFile> => {
    const g = new Uint16Array(120 * 60)
    for (let i = 0; i < g.length; i++) g[i] = ((i % 120) * scale + seq * 11) % 60000
    seq++
    const file = path.join(src, name)
    const buffer = png16(120, 60, g)
    fs.writeFileSync(file, buffer)
    return { path: file, fileSizeBytes: buffer.length, hash: await sha256Stream(file), mimeType: 'image/png' }
  }
  const one = <T>(sql: string, ...args: unknown[]): T => db.prepare(sql).get(...args) as T
  const all = <T>(sql: string, ...args: unknown[]): T[] => db.prepare(sql).all(...args) as T[]
  const count = (sql: string, ...args: unknown[]): number => (db.prepare(sql).get(...args) as { n: number }).n
  const ts = new Date().toISOString()
  try {
    log.push('0. names')
    check(nextCopyName('Actin', new Set()) === 'Actin (copy)' && nextCopyName('Actin', new Set(['actin (copy)'])) === 'Actin (copy 2)' && nextCopyName('Actin', new Set(['actin (copy)', 'actin (copy 2)'])) === 'Actin (copy 3)', 'crop names: (copy), (copy 2), (copy 3)')
    check(nextCopyItemName('blot.png', new Set()) === 'blot (copy).png' && nextCopyItemName('blot.png', new Set(['blot (copy).png'])) === 'blot (copy 2).png' && nextCopyItemName('Scan A', new Set()) === 'Scan A (copy)', 'item names keep the extension at the end')

    log.push('1. a library: folder Blots with a.png, b.png, c.png (b + c made a set), a crop on b called `Actin (copy)`')
    const folder = createFolder(db, null).id
    renameItem(db, folder, 'Blots')
    const fa = await mk('a.png', 300)
    const fb = await mk('b.png', 200)
    const fc = await mk('c.png', 150)
    const imported = await commitImport(db, root, [fa, fb, fc], folder)
    const [A, B, C] = imported.imageIds
    handleImageOnImageDrop(db, C, B)
    const setId = one<{ s: string }>('SELECT image_set_id AS s FROM images WHERE id = ?', B).s
    check(setId && one<{ s: string }>('SELECT image_set_id AS s FROM images WHERE id = ?', C).s === setId, 'b and c are one set')
    // the content of a (raw fixture rows, the shape the app writes)
    db.prepare("UPDATE images SET display_min = 100, display_max = 40000, display_gamma = 1.5, inverted = 1, orientation = 5, channel_color = '#00ff00', channel_tint_off = 0, resolution_x = 2.5, resolution_units = 'px_per_unit', resolution_unit_name = 'mm' WHERE id = ?").run(A)
    const crop1 = randomUUID()
    const crop2 = randomUUID()
    const cropB = randomUUID()
    const geom = JSON.stringify({ x: 10, y: 10, width: 40, height: 20 })
    const insCrop = db.prepare("INSERT INTO annotations (id, image_id, name, entry_name, protein_name, tool, geometry_json, notes, is_locked, created_at, last_edited_at) VALUES (?, ?, '', ?, ?, 'rectangle', ?, ?, ?, ?, ?)")
    insCrop.run(crop1, A, 'Actin', 'beta-actin', geom, 'loading control lane 1', 1, ts, ts)
    insCrop.run(crop2, A, 'pERK', 'ERK1/2', geom, '', 0, ts, ts)
    insCrop.run(cropB, B, 'Actin (copy)', 'beta-actin', geom, '', 0, ts, ts)
    db.prepare('UPDATE annotations SET linked_loading_control_id = ? WHERE id = ?').run(crop1, crop2)
    const tagId = randomUUID()
    db.prepare("INSERT INTO tags (id, name) VALUES (?, 'liver')").run(tagId)
    db.prepare('INSERT INTO annotation_tags (annotation_id, tag_id) VALUES (?, ?)').run(crop1, tagId)
    db.prepare('INSERT INTO filesystem_image_tags (image_id, tag_id) VALUES (?, ?)').run(A, tagId)
    db.prepare("INSERT INTO crop_antibodies (annotation_id, antibody, product_code, dilution, supplier, updated_at) VALUES (?, 'anti-actin', 'AB123', '1:5000', 'Acme', ?)").run(crop1, ts)
    const mark = randomUUID()
    db.prepare('INSERT INTO mw_marks (id, image_id, position_x, position_y, value_kda, auto_attach) VALUES (?, ?, 5, 30, 42, 0)').run(mark, A)
    db.prepare('INSERT INTO mw_mark_crops (mw_mark_id, annotation_id) VALUES (?, ?)').run(mark, crop1)
    db.prepare("INSERT INTO quantification_regions (id, image_id, role, tool, geometry_json, entry_number, created_at, last_edited_at, raw_integrated_density, pixel_count, mean_per_pixel, results_stale) VALUES (?, ?, 'signal', 'rectangle', ?, 1, ?, ?, 1234, 800, 1.5, 0)").run(randomUUID(), A, geom, ts, ts)
    db.prepare("INSERT INTO shared_from (id, item_id, item_kind, share_id, source_library, shared_at, added_at, original_id, sha256) VALUES (?, ?, 'image', 'share-1', 'Lab library', ?, ?, 'orig-1', ?)").run(randomUUID(), A, ts, ts, fa.hash)

    log.push('2. Duplicate image on a.png: one undo step')
    const seqBefore = count('SELECT COALESCE(MAX(command_seq), 0) AS n FROM history')
    const r1 = duplicateImages(db, root, [A])
    const copy1 = r1.copies[0]?.copyId
    check(r1.copies.length === 1 && r1.failed.length === 0 && r1.copies[0].name === 'a (copy).png', `the copy is named "${r1.copies[0]?.name}"`)
    check(count('SELECT COALESCE(MAX(command_seq), 0) AS n FROM history') === seqBefore + 1 && historyList(db).undo[0]?.name === 'Duplicate image', `one undo step named "${historyList(db).undo[0]?.name}"`)
    const img = (id: string): Record<string, unknown> => one<Record<string, unknown>>('SELECT * FROM images WHERE id = ?', id)
    const a = img(A)
    const c1 = img(copy1)
    check(c1.duplicate_of_image_id === A && c1.content_hash === a.content_hash && c1.file_size_bytes === a.file_size_bytes, 'duplicate_of_image_id = the original; same content hash and size')
    const copiedColumns = ['display_min', 'display_max', 'display_gamma', 'inverted', 'orientation', 'channel_color', 'channel_tint_off', 'resolution_x', 'resolution_units', 'resolution_unit_name', 'pixel_width', 'pixel_height', 'pixel_format', 'quant_inverted', 'mime_type', 'original_filename']
    check(copiedColumns.every((k) => c1[k] === a[k]), `display numbers, orientation, tint, resolution copied (${copiedColumns.filter((k) => c1[k] !== a[k]).join(', ') || 'all equal'})`)
    const crops = all<Record<string, unknown>>('SELECT * FROM annotations WHERE image_id = ? ORDER BY entry_name', copy1)
    const names = crops.map((c) => c.entry_name).join(', ')
    check(crops.length === 2 && names === 'Actin (copy 2), pERK (copy)', `every crop copied and renamed past "Actin (copy)" on b: ${names}`)
    const copyActin = crops.find((c) => String(c.entry_name).startsWith('Actin'))!
    const copyErk = crops.find((c) => String(c.entry_name).startsWith('pERK'))!
    check(copyActin.notes === 'loading control lane 1' && copyActin.protein_name === 'beta-actin' && copyActin.geometry_json === geom, 'crop notes, protein name and geometry copied')
    check(copyActin.is_locked === 0, 'locks are not copied (the crop lock flag starts off)')
    check(copyErk.linked_loading_control_id === copyActin.id, 'the loading-control link is remapped onto the copied crop')
    check(count('SELECT COUNT(*) AS n FROM annotation_tags WHERE annotation_id = ? AND tag_id = ?', copyActin.id, tagId) === 1, 'crop tags copied')
    check(one<{ a: string }>('SELECT antibody AS a FROM crop_antibodies WHERE annotation_id = ?', copyActin.id)?.a === 'anti-actin', 'the antibody record copied')
    const copyMarks = all<{ id: string; value_kda: number }>('SELECT id, value_kda FROM mw_marks WHERE image_id = ?', copy1)
    check(copyMarks.length === 1 && copyMarks[0].value_kda === 42 && copyMarks[0].id !== mark, 'the MW mark copied with a new id')
    const links = all<{ annotation_id: string }>('SELECT annotation_id FROM mw_mark_crops WHERE mw_mark_id = ?', copyMarks[0]?.id)
    check(links.length === 1 && links[0].annotation_id === copyActin.id, 'the MW mark links the COPIED crop (remapped), not the original')
    check(count('SELECT COUNT(*) AS n FROM mw_mark_crops WHERE mw_mark_id = ?', mark) === 1, 'the original mark keeps its own link')
    check(count('SELECT COUNT(*) AS n FROM quantification_regions WHERE image_id = ? AND raw_integrated_density = 1234', copy1) === 1, 'quantification regions copied')
    check(count('SELECT COUNT(*) AS n FROM filesystem_image_tags WHERE image_id = ? AND tag_id = ?', copy1, tagId) === 1, 'image tags copied as they are')
    check(one<{ s: string }>("SELECT source_library AS s FROM shared_from WHERE item_id = ? AND item_kind = 'image'", copy1)?.s === 'Lab library', 'the shared-from record copied')
    check(count('SELECT COUNT(*) AS n FROM figure_cells WHERE crop_annotation_id IN (SELECT id FROM annotations WHERE image_id = ?)', copy1) === 0, 'figure usage is not copied (no figure cell shows a copied crop)')
    check(count("SELECT COUNT(*) AS n FROM history WHERE table_name = 'annotations' AND entity_id IN (SELECT id FROM annotations WHERE image_id = ?) AND command_seq <= ?", copy1, seqBefore) === 0, 'no earlier history is copied')
    const crops0 = all<{ entry_name: string }>('SELECT entry_name FROM annotations WHERE image_id = ?', A).map((c) => c.entry_name).sort().join(', ')
    check(crops0 === 'Actin, pERK' && img(A).duplicate_of_image_id === null, 'the original is untouched')

    log.push('3. placement: right after the original in Blots')
    const leaves = (parent: string): string[] =>
      (listActiveItems(db) as FilesystemItemRow[])
        .filter((i) => i.parent_id === parent && filesystemTypeRank(i) === 1 && !one<{ s: string | null } | undefined>('SELECT image_set_id AS s FROM images WHERE id = ?', i.id)?.s)
        .sort(compareDefaultFilesystemItems)
        .map((i) => i.id)
    const order1 = leaves(folder)
    check(order1.indexOf(copy1) === order1.indexOf(A) + 1, `the copy sits right after a.png (${order1.indexOf(A)} -> ${order1.indexOf(copy1)})`)

    log.push('4. the stored original is shared (one set of bytes)')
    const pa = await resolveOriginalPath(root, A, String(a.content_hash))
    const pc = await resolveOriginalPath(root, copy1, String(a.content_hash))
    const sa = fs.statSync(pa, { bigint: true })
    const sc = fs.statSync(pc, { bigint: true })
    check(r1.storage[0] === 'linked' && pa !== pc && sa.ino === sc.ino && sa.nlink >= 2n, `the copy's stored file is a hard link of the original's (${r1.storage[0]}, links ${sc.nlink})`)
    check(!storedFileMissing(db, root, copy1) && !storedFileMissing(db, root, A), 'neither image reads `Stored file missing`')

    log.push('5. a second and a third copy: (copy 2), (copy 3); crops unique across the library')
    const r2 = duplicateImages(db, root, [A])
    const r3 = duplicateImages(db, root, [A])
    check(r2.copies[0]?.name === 'a (copy 2).png' && r3.copies[0]?.name === 'a (copy 3).png', `names: ${r2.copies[0]?.name}, ${r3.copies[0]?.name}`)
    const dupNames = all<{ n: string; k: number }>("SELECT lower(entry_name) AS n, COUNT(*) AS k FROM annotations WHERE entry_name != '' AND image_id NOT IN (SELECT id FROM images WHERE image_set_id IS NOT NULL) GROUP BY lower(entry_name) HAVING k > 1")
    check(dupNames.length === 0, `no two crops of the library (outside a set's own channel rows) share a name${dupNames.length ? `: ${dupNames.map((d) => d.n).join(', ')}` : ''}`)
    const actins = all<{ e: string }>("SELECT entry_name AS e FROM annotations WHERE entry_name LIKE 'Actin%'").map((r) => r.e).sort((x, y) => x.length - y.length || x.localeCompare(y)).join(', ')
    check(actins === 'Actin, Actin (copy), Actin (copy 2), Actin (copy 3), Actin (copy 4)', `the Actin crops: ${actins}`)

    log.push('6. undo removes the copy and its crops; redo restores them with the same ids')
    const third = r3.copies[0].copyId
    const thirdCrops = all<{ id: string }>('SELECT id FROM annotations WHERE image_id = ? ORDER BY id', third).map((r) => r.id)
    undo(db)
    check(!one('SELECT 1 AS x FROM images WHERE id = ?', third) && !one('SELECT 1 AS x FROM filesystem_items WHERE id = ?', third), 'undo: the copy is gone')
    check(count('SELECT COUNT(*) AS n FROM annotations WHERE image_id = ?', third) === 0 && count('SELECT COUNT(*) AS n FROM mw_marks WHERE image_id = ?', third) === 0 && count('SELECT COUNT(*) AS n FROM quantification_regions WHERE image_id = ?', third) === 0, 'undo: its crops, marks and regions are gone')
    redo(db)
    const back = all<{ id: string }>('SELECT id FROM annotations WHERE image_id = ? ORDER BY id', third).map((r) => r.id)
    check(img(third)?.duplicate_of_image_id === A && back.join() === thirdCrops.join() && back.length === 2, 'redo: the copy and its crops are back with the same ids')
    check((db.prepare('PRAGMA foreign_key_check').all() as unknown[]).length === 0, 'foreign keys ok')

    log.push('7. a set member is copied as a lone image right after its set; a multi-selection duplicates each')
    const rm = duplicateImages(db, root, [C, copy1])
    const cCopy = rm.copies.find((x) => x.sourceId === C)!
    const copyOfCopy = rm.copies.find((x) => x.sourceId === copy1)!
    check(rm.copies.length === 2 && historyList(db).undo[0]?.name === 'Duplicate image', 'two copies in one undo step')
    const cc = img(cCopy.copyId)
    const ccItem = one<{ parent_id: string }>('SELECT parent_id FROM filesystem_items WHERE id = ?', cCopy.copyId)
    check(cc.image_set_id === null && cc.channel_slot === null && ccItem.parent_id === folder && cCopy.name === 'c (copy).png', `the channel copy is a lone image "${cCopy.name}" in Blots`)
    const order2 = leaves(folder)
    check(order2.indexOf(cCopy.copyId) === order2.indexOf(setId) + 1, `it sits right after the set (${order2.indexOf(setId)} -> ${order2.indexOf(cCopy.copyId)})`)
    check(order2.indexOf(copyOfCopy.copyId) === order2.indexOf(copy1) + 1, `and the copy of the copy right after its own original (${order2.indexOf(copy1)} -> ${order2.indexOf(copyOfCopy.copyId)})`)
    check(img(copyOfCopy.copyId).duplicate_of_image_id === copy1 && copyOfCopy.name === 'a (copy) (copy).png', `a copy of a copy points to the copy it was made from (DEFAULT): "${copyOfCopy.name}"`)

    log.push('8. the Details record and duplicate detection')
    check(JSON.stringify(duplicateOfRecord(db, copy1)) === JSON.stringify({ imageId: A, name: 'a.png' }) && duplicateOfRecord(db, A) === null, 'Copy of "a.png"; the original is not a copy')
    renameItem(db, A, 'blot A.png')
    check(duplicateOfRecord(db, copy1)?.name === 'blot A.png', 'the record follows the original\'s current name')
    check(findLiveByHash(db, fa.hash)?.id === A, 'duplicate detection: the oldest live image holding the bytes')
    archiveItem(db, A)
    check(duplicateOfRecord(db, copy1)?.name === null, 'the original in the Recycle Bin: `Copy of a deleted image`')
    const live = findLiveByHash(db, fa.hash)
    check(live !== null && live.id !== A && [copy1, r2.copies[0].copyId, third, copyOfCopy.copyId].includes(live.id), 'with the original deleted, the copy is the live image holding the bytes')
    const [again] = await importFiles(db, [fa.path])
    check(again.status === 'duplicate' && again.existingImageId === live?.id, 'importing the file again: a duplicate of the copy (a copy counts like any live image)')

    log.push('9. the originals sweep keeps the shared file while either image lives, also after the original is deleted for good')
    let sweep = sweepUnreachableOriginals(db, root)
    check(fs.existsSync(pa) && fs.existsSync(pc) && sweep.deleted.length === 0, `original in the Recycle Bin: the sweep deletes nothing (${sweep.deleted.length}${sweep.skipped ? `, skipped: ${sweep.skipped}` : ''})`)
    const copyBytes = fs.readFileSync(pc)
    db.prepare('DELETE FROM filesystem_items WHERE id = ?').run(A) // the original's rows gone for good (cascade), and no history reaching them
    db.prepare('DELETE FROM history').run()
    check(img(copy1).duplicate_of_image_id === null, 'ON DELETE SET NULL: the copy no longer points at the deleted row')
    sweep = sweepUnreachableOriginals(db, root)
    check(!fs.existsSync(pa) && sweep.deleted.includes(path.basename(pa)), 'the sweep removes only the deleted original\'s own name')
    const pc2 = await resolveOriginalPath(root, copy1, String(a.content_hash))
    check(pc2 === pc && fs.existsSync(pc) && Buffer.compare(fs.readFileSync(pc), copyBytes) === 0 && !storedFileMissing(db, root, copy1), 'the copy\'s stored file is still there, the same bytes, and not `missing`')
    check(fs.statSync(pc).size === fa.fileSizeBytes, 'and holds the whole original')
    check((db.prepare('PRAGMA foreign_key_check').all() as unknown[]).length === 0 && db.pragma('integrity_check', { simple: true }) === 'ok', 'integrity and foreign keys ok')
    db.close()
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
  console.log(failures === 0 ? 'verify-duplicate-image: all checks passed' : `verify-duplicate-image: ${failures} FAILED`)
  app.exit(failures === 0 ? 0 : 1)
})
