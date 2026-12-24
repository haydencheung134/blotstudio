// Prompt 191 (AB-1..AB-7) - the antibody record of a crop, on SYNTHETIC libraries in temporary folders (never a user library).
//  1. the table: a fresh library has it at v32; a v31 copy opens with it, every other table unchanged, a second open is a no-op (no backup); a v30 library whose crop upgrade is BLOCKED stays v30
//     and still has the table and the feature
//  2. set / clear / undo / redo: one undo step per edit, an unchanged text writes nothing, four empty fields remove the row
//  3. copy / paste / duplicate carry the record (and one undo removes crop and record together), a crop without one makes no row; Copy edits / Replace image carry it; a fork keeps it
//  4. delete (and a Recycle Bin discard) lists the row in the same step: undo brings crop and record back; archiving an image leaves it
//  5. suggestions read this library's earlier entries (most used first, archived images do not count) and the catalogue file (works with no library; refused file changes nothing)
//  6. the search finds a crop by antibody, product code or supplier
//  7. the passport: the field per panel (absent when the crop has none), the readable report line, Verify unchanged (not compared) for an old passport and after the record is edited
//  8. a review package carries the record in its library copy and in its passport
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-antibody-db.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import yauzl from 'yauzl'
import type Database from 'better-sqlite3'
import { lastCropGeometryUpgrade, openOrCreateProjectDatabase, projectDbPath } from '../src/main/db/connection'
import { SCHEMA_VERSION } from '../src/main/db/schema'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { createAnnotation, deleteAnnotation, duplicateAnnotation, listAnnotations, pasteAnnotation } from '../src/main/db/annotationRepository'
import { archiveManyItems, restoreItem } from '../src/main/db/filesystemRepository'
import { createBlankPanel, getPanelWithContents, insertCropIntoCell, updateCropFrame } from '../src/main/db/figurePanelRepository'
import { antibodySuggestions, getAntibody, libraryAntibodyRows, setAntibody } from '../src/main/db/cropAntibodyRepository'
import { getHistoryStatus, redo, undo } from '../src/main/db/mutate'
import { searchLibrary } from '../src/main/db/librarySearchRepository'
import { replaceImage } from '../src/main/db/replaceImageRepository'
import { importCatalogueFile, loadCatalogue, forgetCatalogueCache, CATALOGUE_FILE_NAME, saveCatalogue } from '../src/main/antibody/catalogueStore'
import { writeFigureExport } from '../src/main/passport/exportWithPassport'
import { verifyPassport } from '../src/main/passport/verifyPassport'
import { createReviewPackage } from '../src/main/reviewPackage/createPackage'
import { isLayoutVisible } from '../src/shared/figureLayout'
import { VERIFY_ALL_MATCH } from '../src/shared/passport/verifyTypes'
import { antibodyReportLine } from '../src/shared/antibodyTypes'
import type { ExportLayoutRecord, PassportJson } from '../src/shared/passport/passportTypes'
import type { CropFrame } from '../src/shared/figureCellFrame'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const tmp = (p: string): string => fs.mkdtempSync(path.join(os.tmpdir(), p))
const CELL_W = 100
const rect = (x: number, y: number, width: number, height: number): { x: number; y: number; width: number; height: number; rotationDeg: number } => ({ x, y, width, height, rotationDeg: 0 })
const GAPDH = { antibody: 'anti-GAPDH', productCode: 'sc-47724', dilution: '1:5000', supplier: 'Santa Cruz' }
const count = (db: Database.Database, sql: string, ...args: unknown[]): number => (db.prepare(sql).get(...args) as { n: number }).n
const version = (db: Database.Database): number => db.pragma('user_version', { simple: true }) as number

async function noisePng(file: string, w: number, h: number, seed: number): Promise<void> {
  const raw = Buffer.alloc(w * h * 3)
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 31 + seed * 17 + ((i >> 5) % 11) * 9) % 251
  await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png().toFile(file)
}
async function importOne(db: Database.Database, root: string, file: string): Promise<string> {
  const r = await commitImport(db, root, [{ path: file, fileSizeBytes: fs.statSync(file).size, hash: await sha256Stream(file), mimeType: 'image/png' }], null)
  if (r.importedCount !== 1) throw new Error(`import failed: ${file} ${JSON.stringify(r.failed)}`)
  return r.imageIds[0]
}
function addCrop(db: Database.Database, panelId: string, rowIndex: number, imageId: string, geometry = rect(10, 10, 60, 20)): { annotationId: string; cellId: string } {
  const ann = createAnnotation(db, { imageId, tool: 'rectangle', geometry })
  const c = getPanelWithContents(db, panelId)!
  const groups = new Map(c.groups.map((g) => [g.id, g]))
  const cell = c.cells.filter((x) => x.row_id === c.rows[rowIndex].id && x.content_type === 'empty' && isLayoutVisible(x, groups)).sort((a, b) => a.column_start - b.column_start)[0]
  insertCropIntoCell(db, cell.id, ann.id, CELL_W)
  return { annotationId: ann.id, cellId: cell.id }
}
function layoutOf(db: Database.Database, panelId: string): ExportLayoutRecord {
  const c = getPanelWithContents(db, panelId)!
  const groups = new Map(c.groups.map((g) => [g.id, g]))
  const rowIndex = new Map(c.rows.map((r, i) => [r.id, i]))
  const crops = c.cells
    .filter((x) => x.content_type === 'crop' && x.frame_height_px !== null && isLayoutVisible(x, groups))
    .map((x) => ({ cellId: x.id, rowIndex: rowIndex.get(x.row_id)!, columnStart: x.column_start, rect: { x: x.column_start * CELL_W, y: rowIndex.get(x.row_id)! * 60, width: CELL_W, height: x.frame_height_px! }, cellWidth: CELL_W, rendered: true }))
  return { scale: 3, bleedLeft: 0, bleedTop: 0, widthPx: 900, heightPx: 600, crops, mwLabels: [] }
}
const whitePng = async (): Promise<Uint8Array> => new Uint8Array(await sharp({ create: { width: 90, height: 60, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } } }).png().toBuffer())

// every table's rows (except those named) as one string: "nothing else changed"
function fingerprint(db: Database.Database, skip: string[] = []): string {
  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>).map((t) => t.name).filter((n) => !skip.includes(n))
  return tables.map((t) => `${t}:${JSON.stringify(db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all())}`).join('\n')
}
const hasTable = (db: Database.Database): boolean => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'crop_antibodies'").get() !== undefined

function unzip(zipPath: string, dest: string): Promise<void> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(err)
      zip.on('entry', (entry: yauzl.Entry) => {
        if (/\/$/.test(entry.fileName)) return zip.readEntry()
        const out = path.join(dest, ...entry.fileName.split('/'))
        fs.mkdirSync(path.dirname(out), { recursive: true })
        zip.openReadStream(entry, (e2, stream) => {
          if (e2 || !stream) return reject(e2)
          stream.pipe(fs.createWriteStream(out)).on('close', () => zip.readEntry())
        })
      })
      zip.on('end', () => resolve())
      zip.on('error', reject)
      zip.readEntry()
    })
  })
}

async function run(): Promise<void> {
  const root = tmp('bs-ab-lib-')
  const src = tmp('bs-ab-src-')
  const out = tmp('bs-ab-out-')
  const dataDir = tmp('bs-ab-data-')
  const cleanup = [root, src, out, dataDir]
  let db = openOrCreateProjectDatabase(root)
  try {
    // ================= 1. the table
    log.push('1. the table and the open-time step')
    check(SCHEMA_VERSION === 33 && version(db) === 33 && hasTable(db), `a fresh library is v${version(db)} and has crop_antibodies`)
    const cols = (db.prepare('PRAGMA table_info(crop_antibodies)').all() as Array<{ name: string; pk: number }>).map((c) => c.name).join(',')
    check(cols === 'annotation_id,antibody,product_code,dilution,supplier,updated_at', `columns: ${cols}`)
    check((db.prepare('PRAGMA foreign_key_list(crop_antibodies)').all() as Array<{ table: string; on_delete: string }>).some((f) => f.table === 'annotations' && f.on_delete === 'CASCADE'), 'annotation_id references annotations ON DELETE CASCADE')

    // the working fixture
    await noisePng(path.join(src, 'Actin blot.png'), 200, 100, 1)
    await noisePng(path.join(src, 'GAPDH blot.png'), 200, 100, 2)
    await noisePng(path.join(src, 'Third blot.png'), 200, 100, 3)
    const A = await importOne(db, root, path.join(src, 'Actin blot.png'))
    const B = await importOne(db, root, path.join(src, 'GAPDH blot.png'))
    const C = await importOne(db, root, path.join(src, 'Third blot.png'))
    const fig = createBlankPanel(db, { parentId: null, title: 'Figure A', numLanes: 3, notes: '', tagNames: [] }).id
    const a1 = addCrop(db, fig, 0, A)
    const b1 = addCrop(db, fig, 0, B)
    const c1 = addCrop(db, fig, 1, C)

    // a v31 copy: the table dropped and the version put back
    db.close()
    {
      const dbFile = projectDbPath(root)
      const raw = openOrCreateProjectDatabase(root)
      raw.exec('DROP TABLE crop_antibodies')
      raw.pragma('user_version = 31')
      const before = fingerprint(raw)
      raw.close()
      const bytesBefore = fs.statSync(dbFile).size
      const opened = openOrCreateProjectDatabase(root)
      check(version(opened) === SCHEMA_VERSION && hasTable(opened), `a v31 library opens at v${version(opened)} with the table`)
      check(fingerprint(opened, ['crop_antibodies']) === before && count(opened, 'SELECT COUNT(*) AS n FROM crop_antibodies') === 0, 'every other table is unchanged and the table is empty')
      opened.close()
      const again = openOrCreateProjectDatabase(root)
      check(version(again) === SCHEMA_VERSION && fingerprint(again, ['crop_antibodies']) === before, 'a second open is a no-op')
      check(!fs.existsSync(`${dbFile}.pre-v32.bak`) && !fs.existsSync(`${dbFile}.pre-v31.bak`) && bytesBefore > 0, 'no backup is made for the additive step (v29 / v30 rule)')
      again.close()
    }
    db = openOrCreateProjectDatabase(root)

    // a library whose v31 crop upgrade is BLOCKED (a crop frame past the image edge): it stays v30 and still has the table
    {
      const bRoot = tmp('bs-ab-blocked-')
      cleanup.push(bRoot)
      const bdb = openOrCreateProjectDatabase(bRoot)
      await noisePng(path.join(src, 'Blocked.png'), 200, 100, 9)
      const img = await importOne(bdb, bRoot, path.join(src, 'Blocked.png'))
      const p = createBlankPanel(bdb, { parentId: null, title: 'Old model', numLanes: 2, notes: '', tagNames: [] }).id
      const crop = addCrop(bdb, p, 0, img)
      const edge: CropFrame = { leftEdgeCenter: { x: -20, y: 50 }, rightEdgeCenter: { x: 160, y: 50 } }
      bdb.prepare('UPDATE figure_cells SET crop_frame_json = ? WHERE id = ?').run(JSON.stringify(edge), crop.cellId)
      bdb.exec('DROP TABLE crop_antibodies')
      bdb.pragma('user_version = 30')
      const fp = fingerprint(bdb)
      bdb.close()
      const re = openOrCreateProjectDatabase(bRoot)
      check(lastCropGeometryUpgrade.blocked && version(re) === 30, `a blocked library stays on v${version(re)} (blocked: ${lastCropGeometryUpgrade.blocked})`)
      check(hasTable(re) && fingerprint(re, ['crop_antibodies']) === fp, 'it has the table and nothing else changed')
      setAntibody(re, crop.annotationId, GAPDH)
      check(getAntibody(re, crop.annotationId)?.antibody === 'anti-GAPDH', 'the antibody record works there (the table does not depend on the crop upgrade)')
      re.close()
      const re2 = openOrCreateProjectDatabase(bRoot)
      check(version(re2) === 30 && getAntibody(re2, crop.annotationId)?.productCode === 'sc-47724', 'still v30 and the record kept at the next open')
      re2.close()
    }

    // ================= 2. set / clear / undo / redo
    log.push('2. set, clear, undo, redo')
    check(getAntibody(db, a1.annotationId) === null && listAnnotations(db, A)[0].antibody === null, 'a crop starts with no record (no row)')
    setAntibody(db, a1.annotationId, GAPDH)
    check(JSON.stringify(getAntibody(db, a1.annotationId)) === JSON.stringify(GAPDH), 'set: the four fields are stored')
    check(JSON.stringify(listAnnotations(db, A).find((x) => x.id === a1.annotationId)?.antibody) === JSON.stringify(GAPDH), 'the crop list (the inspector) carries the record')
    undo(db)
    check(getAntibody(db, a1.annotationId) === null, 'undo removes the record: ONE step for the first entry')
    redo(db)
    check(getAntibody(db, a1.annotationId)?.dilution === '1:5000', 'redo brings it back')
    const seqProbe = (): boolean => getHistoryStatus(db).canRedo
    setAntibody(db, a1.annotationId, { ...GAPDH })
    check(!seqProbe(), 'the same text again writes nothing')
    setAntibody(db, a1.annotationId, { ...GAPDH, dilution: '1:2000' })
    check(getAntibody(db, a1.annotationId)?.dilution === '1:2000', 'an edit changes one field')
    undo(db)
    check(getAntibody(db, a1.annotationId)?.dilution === '1:5000' && getAntibody(db, a1.annotationId)?.antibody === 'anti-GAPDH', 'undo reverts exactly that edit (one step per edit)')
    redo(db)
    setAntibody(db, a1.annotationId, { antibody: '  ', productCode: '', dilution: '', supplier: '' })
    check(getAntibody(db, a1.annotationId) === null && count(db, 'SELECT COUNT(*) AS n FROM crop_antibodies WHERE annotation_id = ?', a1.annotationId) === 0, 'four empty fields remove the row')
    undo(db)
    check(getAntibody(db, a1.annotationId)?.dilution === '1:2000', 'undo of a clear brings the record back')
    redo(db)
    setAntibody(db, a1.annotationId, { antibody: ' anti-GAPDH ', productCode: ' sc-47724', dilution: '1:5000 ', supplier: 'Santa Cruz' })
    check(JSON.stringify(getAntibody(db, a1.annotationId)) === JSON.stringify(GAPDH), 'the text is trimmed')
    setAntibody(db, 'no-such-crop', GAPDH)
    check(count(db, 'SELECT COUNT(*) AS n FROM crop_antibodies') === 1, 'a crop that does not exist gets no row')

    // ================= 3. copy / paste / duplicate / Copy edits / Replace / fork
    log.push('3. copy, paste, replace, fork')
    const pasted = pasteAnnotation(db, B, a1.annotationId, JSON.stringify(rect(50, 40, 60, 20)))!
    check(JSON.stringify(getAntibody(db, pasted.id)) === JSON.stringify(GAPDH), 'paste: the new crop has the record')
    const dup = duplicateAnnotation(db, a1.annotationId, JSON.stringify(rect(20, 20, 60, 20)))!
    check(getAntibody(db, dup.id)?.productCode === 'sc-47724', 'duplicate: the copy has the record')
    undo(db)
    check(count(db, 'SELECT COUNT(*) AS n FROM annotations WHERE id = ?', dup.id) === 0 && getAntibody(db, dup.id) === null, 'undo of a duplicate removes the crop and its record together')
    redo(db)
    check(getAntibody(db, dup.id)?.antibody === 'anti-GAPDH', 'redo restores both')
    const plain = pasteAnnotation(db, B, b1.annotationId, JSON.stringify(rect(5, 5, 40, 20)))!
    check(getAntibody(db, plain.id) === null && count(db, 'SELECT COUNT(*) AS n FROM crop_antibodies WHERE annotation_id = ?', plain.id) === 0, 'a crop without a record: its copy has no row')
    // a fork: two cells share crop a1; dragging one forks it, and the fork keeps the record
    const second = addCropCellFor(db, fig, 1, a1.annotationId)
    const frame: CropFrame = { leftEdgeCenter: { x: 12, y: 22 }, rightEdgeCenter: { x: 62, y: 22 } }
    updateCropFrame(db, second, JSON.stringify(frame))
    const forkId = (db.prepare('SELECT crop_annotation_id AS id FROM figure_cells WHERE id = ?').get(second) as { id: string }).id
    check(forkId !== a1.annotationId && JSON.stringify(getAntibody(db, forkId)) === JSON.stringify(GAPDH), 'a fork (a drag of a shared crop) keeps the record')
    check(JSON.stringify(getAntibody(db, a1.annotationId)) === JSON.stringify(GAPDH), 'and the original keeps its own')
    undo(db)
    check(getAntibody(db, forkId) === null && getAntibody(db, a1.annotationId) !== null, 'one undo removes the fork and its record, the original keeps its record')
    // Replace image: the crops are pasted onto the new image (new ids); the record travels
    await noisePng(path.join(src, 'Actin rescan.png'), 200, 100, 4)
    setAntibody(db, c1.annotationId, { antibody: 'anti-actin', productCode: 'A5441', dilution: '1:2000', supplier: 'Sigma' })
    const rep = await replaceImage(db, root, { imageId: C, filePath: path.join(src, 'Actin rescan.png'), mode: 'keep' })
    check(rep.ok, `Replace image ran (${JSON.stringify(rep).slice(0, 80)})`)
    const cellNow = (db.prepare('SELECT crop_annotation_id AS id FROM figure_cells WHERE id = ?').get(c1.cellId) as { id: string }).id
    check(cellNow !== c1.annotationId && getAntibody(db, cellNow)?.antibody === 'anti-actin' && getAntibody(db, cellNow)?.dilution === '1:2000', 'Replace image: the figure cell now uses a crop on the new image, which has the record')
    undo(db)
    check(getAntibody(db, cellNow) === null && getAntibody(db, c1.annotationId)?.productCode === 'A5441', 'undo of Replace image removes the copy and its record; the original keeps its own')

    // ================= 4. delete and the Recycle Bin
    log.push('4. delete, Recycle Bin')
    deleteAnnotation(db, dup.id)
    check(getAntibody(db, dup.id) === null && count(db, 'SELECT COUNT(*) AS n FROM annotations WHERE id = ?', dup.id) === 0, 'delete: the crop and its record are gone')
    undo(db)
    check(getAntibody(db, dup.id)?.antibody === 'anti-GAPDH' && count(db, 'SELECT COUNT(*) AS n FROM annotations WHERE id = ?', dup.id) === 1, 'undo of a delete restores the crop AND its record')
    redo(db)
    undo(db)
    // a Recycle Bin discard (the dialog's "Discard crops") deletes the crops of the image: one step, undone as one
    const before = count(db, 'SELECT COUNT(*) AS n FROM crop_antibodies')
    archiveManyItems(db, [A], { discardAffectedCrops: true })
    check(getAntibody(db, a1.annotationId) === null, 'discarding an image with its crops removes their records')
    undo(db)
    check(count(db, 'SELECT COUNT(*) AS n FROM crop_antibodies') === before && getAntibody(db, a1.annotationId)?.antibody === 'anti-GAPDH', 'undo brings the crops and their records back')
    // a plain archive keeps the crop, so the record stays; restoring changes nothing
    const usesTotal = (): number => libraryAntibodyRows(db).reduce((n, r) => n + r.count, 0)
    const usesBefore = usesTotal()
    const onA = count(db, 'SELECT COUNT(*) AS n FROM crop_antibodies WHERE annotation_id IN (SELECT id FROM annotations WHERE image_id = ?)', A)
    archiveManyItems(db, [A])
    check(getAntibody(db, a1.annotationId)?.antibody === 'anti-GAPDH', "an image in the Recycle Bin keeps its crops' records")
    check(onA >= 2 && usesTotal() === usesBefore - onA, `an archived image's entries are not offered (${usesBefore} uses, ${usesTotal()} while it is in the Recycle Bin)`)
    restoreItem(db, A)
    check(getAntibody(db, a1.annotationId)?.antibody === 'anti-GAPDH' && usesTotal() === usesBefore, 'restored from the Recycle Bin: the record is there and its entries count again')

    // ================= 5. suggestions and the catalogue file
    log.push('5. suggestions and the catalogue')
    setAntibody(db, b1.annotationId, { antibody: 'anti-GAPDH', productCode: 'sc-47724', dilution: '1:1000', supplier: 'Santa Cruz' })
    setAntibody(db, pasted.id, { antibody: 'anti-GAP43', productCode: 'ab75810', dilution: '1:500', supplier: 'Abcam' })
    const csv = path.join(out, 'my antibodies.csv')
    fs.writeFileSync(csv, 'Antibody,Cat No,Vendor\nanti-GAPDH,ab9485,Abcam\nanti-ERK,9102,CST\n"GAPDH, rabbit mAb",2118,CST\n')
    check(loadCatalogue(dataDir).length === 0, 'no catalogue file: an empty catalogue (no library involved)')
    const imp = importCatalogueFile(dataDir, csv, 'add')
    check(imp.ok && imp.count === 3 && fs.existsSync(path.join(dataDir, CATALOGUE_FILE_NAME)), `Import list (CSV): ${imp.count} entries, the file is in the data folder`)
    const sug = antibodySuggestions(db, loadCatalogue(dataDir), 'antibody', 'GAP', '')
    check(sug.length === 4 && sug[0].source === 'library' && sug[0].productCode === 'sc-47724' && sug[1].antibody === 'anti-GAP43' && sug.slice(2).every((s) => s.source === 'catalogue'), `earlier entries first (most used first), then the catalogue: ${sug.map((s) => `${s.source}:${s.antibody}/${s.productCode}`).join(', ')}`)
    check(sug[0].dilution === '1:5000' || sug[0].dilution === '1:1000', `the dilution last used comes with the antibody (${sug[0].dilution})`)
    check(antibodySuggestions(db, loadCatalogue(dataDir), 'productCode', '9102', '')[0]?.antibody === 'anti-ERK', 'a product code in the catalogue offers its antibody')
    const before2 = fs.readFileSync(path.join(dataDir, CATALOGUE_FILE_NAME), 'utf8')
    fs.writeFileSync(csv, 'antibody,supplier\n"anti-x,Abcam\n')
    const refused = importCatalogueFile(dataDir, csv, 'replace')
    check(!refused.ok && /quoted value/.test(refused.message ?? '') && refused.count === 3 && fs.readFileSync(path.join(dataDir, CATALOGUE_FILE_NAME), 'utf8') === before2, 'a malformed file is refused with one sentence and the catalogue is unchanged')
    fs.writeFileSync(csv, '')
    check(!importCatalogueFile(dataDir, csv, 'add').ok && loadCatalogue(dataDir).length === 3, 'an empty file is refused and changes nothing')
    fs.writeFileSync(csv, 'name,sku\nanti-ERK,9102\nanti-new,N1\n')
    const added = importCatalogueFile(dataDir, csv, 'add')
    check(added.ok && added.count === 4 && added.added === 1, `adding a list merges (4 entries, 1 new): ${added.count}/${added.added}`)
    const replaced = importCatalogueFile(dataDir, csv, 'replace')
    check(replaced.ok && replaced.count === 2, `Replace loads the list in place of the catalogue (${replaced.count})`)
    forgetCatalogueCache()
    check(loadCatalogue(dataDir).length === 2, 'the file is read again from the data folder')
    saveCatalogue(dataDir, [])
    check(loadCatalogue(dataDir).length === 0 && !fs.existsSync(path.join(dataDir, CATALOGUE_FILE_NAME)), 'Clear empties it and removes the file')
    fs.writeFileSync(path.join(dataDir, CATALOGUE_FILE_NAME), '{ broken')
    forgetCatalogueCache()
    check(loadCatalogue(dataDir).length === 0, 'an unreadable catalogue file reads as empty')
    fs.rmSync(path.join(dataDir, CATALOGUE_FILE_NAME), { force: true })

    // ================= 6. search
    log.push('6. search')
    const find = (q: string): number => searchLibrary(db, { q, kinds: ['crops'], limit: 50 }).rows.length
    check(find('GAPDH') >= 1 && find('sc-47724') >= 1 && find('Santa Cruz') >= 1 && find('Abcam') >= 1, 'the search finds crops by antibody, product code and supplier text')
    check(find('zzz-no-such-antibody') === 0, 'and nothing for text no crop has')

    // ================= 7. the passport
    log.push('7. the passport')
    const png = await whitePng()
    const pfig = createBlankPanel(db, { parentId: null, title: 'Passport fig', numLanes: 3, notes: '', tagNames: [] }).id
    addCrop(db, pfig, 0, A, rect(10, 10, 60, 20)) // a fresh crop with no record
    const pc2 = addCrop(db, pfig, 0, B, rect(30, 30, 60, 20))
    setAntibody(db, pc2.annotationId, GAPDH)
    const file = path.join(out, 'Passport fig.png')
    const o = await writeFigureExport(db, root, { panelId: pfig, filePath: file, format: 'png', data: png, layout: layoutOf(db, pfig), passportOn: true, appVersion: '0.2.2', background: 'white', failedCropCells: 0, sourceChangedSinceLock: false })
    check(o.state === 'written', `the figure was exported with a passport (${o.state})`)
    const folder = path.join(out, 'Passport fig passport')
    const pj = JSON.parse(fs.readFileSync(path.join(folder, 'passport.json'), 'utf8')) as PassportJson
    const withRecord = pj.panels.filter((p) => p.antibody !== undefined)
    const without = pj.panels.filter((p) => p.antibody === undefined)
    check(withRecord.length === 1 && JSON.stringify(withRecord[0].antibody) === JSON.stringify(GAPDH), 'the passport lists the antibody record on the panel of that crop')
    check(without.length === 1 && !('antibody' in without[0]), 'a panel whose crop has no record has no antibody field at all (an additive field)')
    const html = fs.readFileSync(path.join(folder, 'passport.html'), 'utf8')
    check(html.includes('<th>Antibody</th>') && html.includes(antibodyReportLine(GAPDH)), 'the readable report has an Antibody line with the antibody, product code and dilution')
    check((html.match(/<th>Antibody<\/th>/g) ?? []).length === 1, 'and only on the panel that has one')
    const verify = async (p: string): Promise<{ summary: string; differences: number }> => {
      const r = await verifyPassport(p, { db, projectRoot: root })
      if (!r.ok) throw new Error(`verify refused: ${r.reason}`)
      return r.result
    }
    const v1 = await verify(file)
    check(v1.summary === VERIFY_ALL_MATCH && v1.differences === 0, `Verify: all match with the record in the passport ("${v1.summary}")`)
    setAntibody(db, pc2.annotationId, { ...GAPDH, dilution: '1:100' })
    const v2 = await verify(file)
    check(v2.summary === VERIFY_ALL_MATCH && v2.differences === 0, 'Verify does not compare the record: editing it afterwards is not a difference')
    // an OLD passport (made before any crop had a record): the same figure with no records exported, then a record added
    const ofig = createBlankPanel(db, { parentId: null, title: 'Old passport fig', numLanes: 3, notes: '', tagNames: [] }).id
    addCrop(db, ofig, 0, C, rect(10, 10, 60, 20))
    const oldFile = path.join(out, 'Old passport fig.png')
    const o2 = await writeFigureExport(db, root, { panelId: ofig, filePath: oldFile, format: 'png', data: png, layout: layoutOf(db, ofig), passportOn: true, appVersion: '0.2.2', background: 'white', failedCropCells: 0, sourceChangedSinceLock: false })
    check(o2.state === 'written', 'a figure exported before any record')
    const oldJson = JSON.parse(fs.readFileSync(path.join(out, 'Old passport fig passport', 'passport.json'), 'utf8')) as PassportJson
    check(oldJson.panels.every((p) => !('antibody' in p)) && oldJson.passportVersion === pj.passportVersion, 'that passport has no antibody field and the same passportVersion')
    const cell = getPanelWithContents(db, ofig)!.cells.find((x) => x.crop_annotation_id)!
    setAntibody(db, cell.crop_annotation_id!, GAPDH)
    const v3 = await verify(oldFile)
    check(v3.summary === VERIFY_ALL_MATCH && v3.differences === 0, 'an old passport still verifies after its crop got a record')

    // ================= 8. a review package
    log.push('8. a review package')
    const target = path.join(out, 'Paper.blotreview')
    const lastLayout = layoutOf(db, pfig)
    const res = await createReviewPackage(db, root, { filePath: target, albumId: null, figures: [{ panelId: pfig, title: 'Passport fig', png, svg: '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="60"/>', layout: lastLayout, failedCropCells: 0, sourceChangedSinceLock: false }], appVersion: '0.2.2' })
    check(fs.existsSync(target) && res.figureCount === 1, 'the package was written')
    const unz = tmp('bs-ab-unz-')
    cleanup.push(unz)
    await unzip(target, unz)
    const pkgRoot = tmp('bs-ab-pkgcopy-')
    cleanup.push(pkgRoot)
    fs.cpSync(path.join(unz, 'library'), pkgRoot, { recursive: true })
    const pkg = openOrCreateProjectDatabase(pkgRoot)
    try {
      const rows = pkg.prepare('SELECT annotation_id, antibody, dilution FROM crop_antibodies').all() as Array<{ annotation_id: string; antibody: string; dilution: string }>
      const mine = rows.filter((r) => r.annotation_id === pc2.annotationId) // the package copies every crop of the figure's images, so other records may be there too
      check(mine.length === 1 && mine[0].dilution === '1:100', `the package's library carries the record of the figure's crop (${mine.length} of ${rows.length} rows)`)
      check(pkg.prepare('PRAGMA foreign_key_check').all().length === 0, 'foreign_key_check is clean')
    } finally {
      pkg.close()
    }
    const ppFolder = fs.readdirSync(path.join(unz, 'standard')).find((n) => n.endsWith('passport'))!
    const pp = JSON.parse(fs.readFileSync(path.join(unz, 'standard', ppFolder, 'passport.json'), 'utf8')) as PassportJson
    check(pp.panels.some((p) => p.antibody?.productCode === 'sc-47724' && p.antibody.dilution === '1:100'), 'the package\'s passport lists the record')
  } finally {
    try {
      db.close()
    } catch {
      // already closed
    }
    for (const d of cleanup) fs.rmSync(d, { recursive: true, force: true })
  }
}

// a second crop cell showing an existing crop (a figure cell that shares the crop)
function addCropCellFor(db: Database.Database, panelId: string, rowIndex: number, annotationId: string): string {
  const c = getPanelWithContents(db, panelId)!
  const groups = new Map(c.groups.map((g) => [g.id, g]))
  const cell = c.cells.filter((x) => x.row_id === c.rows[rowIndex].id && x.content_type === 'empty' && isLayoutVisible(x, groups)).sort((a, b) => a.column_start - b.column_start)[0]
  insertCropIntoCell(db, cell.id, annotationId, CELL_W)
  return cell.id
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-antibody-db: all checks passed' : `verify-antibody-db: ${failures} FAILED`)
  if (process.env['BS_VERIFY_LOG']) fs.writeFileSync(process.env['BS_VERIFY_LOG'], log.join('\n') + '\n') // an Electron process may not show its stdout: a file shows every check
  app.exit(failures === 0 ? 0 : 1)
}

// an export opens and closes a hidden window; with none left Electron would quit before the checks end
app.on('window-all-closed', () => undefined)
void app.whenReady().then(main)
