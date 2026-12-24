// Prompt 166 (spec 10C RP-1..RP-4, RP-8) - Create review package on a SYNTHETIC library in a temporary folder (never a user library): the closure (one
// channel of a 3-channel set brings the whole set; unrelated images / folders / figures, history, stars / recents and archived rows absent; the private
// acquisition columns NULL; only the folders on the included paths), the package library opening on a COPY with foreign_key_check / integrity_check clean
// and the passport facts collected from it equal to the author's, originals byte-equal, an empty cached quantification value filled in the package and NOT
// in the author's library, the manifest listing every file with correct hashes, the zip round-tripping through yauzl, the .sha256.txt matching, an album
// resolving to the figures its query returns, the standard passport verified against the package library (Prompt 165), a refusal leaving nothing behind,
// and the author's library unchanged byte for byte outside `passports/` (IR-8, Prompt 239: one library copy of the passport per figure).
// Prompt 169 (RP-2 amendment rev 269): the acquisition fields packed as stored; file names as stored (setting off) or bare (setting on, both separators);
// `include every channel` off packs only the channels the figures need plus the set's loading-control channel and a linked loading-control target; a
// packed album loses its Starred / Recent criteria in the package only; every refusal problem listed together.
// Prompt 237 (IR-6): the first package is made with `openReview: true` (everything as stored, as Prompt 169 packed by default); section 7 makes one with the
// private default (bare names, the private acquisition fields NULL). The full private-default proof is verify-review-privacy-defaults.
//   npx tsc -p tsconfig.scripts.json && npx electron out-scripts/scripts/verify-review-package.js
import { app } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import yauzl from 'yauzl'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { SCHEMA_VERSION } from '../src/main/db/schema'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { createAnnotation } from '../src/main/db/annotationRepository'
import { createBlankPanel, getPanelWithContents, insertCropIntoCell, lockFigurePanel } from '../src/main/db/figurePanelRepository'
import { handleImageOnImageDrop } from '../src/main/db/imageSetRepository'
import { archiveItem, createFolder, renameItem } from '../src/main/db/filesystemRepository'
import { createGalleryAlbum, listGalleryFigures, setFigureStarred, recordFigureViewed } from '../src/main/db/galleryRepository'
import { albumQueryForPackage, bareFileName } from '../src/main/reviewPackage/packageLibrary'
import { createQuantRegion } from '../src/main/db/quantificationRepository'
import { createMwMark } from '../src/main/db/mwMarkRepository'
import { getImage } from '../src/main/db/imageRepository'
import { resolveOriginalPath } from '../src/main/storage/originalFiles'
import { collectFigureFacts } from '../src/main/passport/collectFacts'
import { verifyPassport } from '../src/main/passport/verifyPassport'
import { readPngDensity } from '../src/shared/passport/embedCodecs'
import { createReviewPackage } from '../src/main/reviewPackage/createPackage'
import { isLayoutVisible } from '../src/shared/figureLayout'
import { parseAlbumQuery, serializeAlbumQuery } from '../src/shared/galleryOperators'
import { runQuery, sortResults } from '../src/shared/galleryQuery'
import { VERIFY_ALL_MATCH } from '../src/shared/passport/verifyTypes'
import type { ExportLayoutRecord, PassportJson } from '../src/shared/passport/passportTypes'
import type { ReviewManifest } from '../src/shared/reviewPackageTypes'
import type { AcceptedImageMimeType } from '../src/shared/importTypes'
import type Database from 'better-sqlite3'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const CELL_W = 100
const tmp = (p: string): string => fs.mkdtempSync(path.join(os.tmpdir(), p))

async function makeTiff16(file: string, w: number, h: number, value: (x: number, y: number) => number): Promise<void> {
  const data = new Uint16Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = value(x, y)
  await sharp(data, { raw: { width: w, height: h, channels: 1 } }).toColourspace('grey16').tiff({ compression: 'none' }).toFile(file)
}

async function importOne(db: Database.Database, root: string, file: string, mimeType: AcceptedImageMimeType, parentId: string | null): Promise<string> {
  const r = await commitImport(db, root, [{ path: file, fileSizeBytes: fs.statSync(file).size, hash: await sha256Stream(file), mimeType }], parentId)
  if (r.importedCount !== 1) throw new Error(`import failed: ${file} ${JSON.stringify(r.failed)}`)
  return r.imageIds[0]
}

function addCrop(db: Database.Database, panelId: string, rowIndex: number, imageId: string, geometry: { x: number; y: number; width: number; height: number; rotationDeg: number }): string {
  const ann = createAnnotation(db, { imageId, tool: 'rectangle', geometry })
  const c = getPanelWithContents(db, panelId)!
  const groups = new Map(c.groups.map((g) => [g.id, g]))
  const row = c.rows[rowIndex]
  const cell = c.cells.filter((x) => x.row_id === row.id && x.content_type === 'empty' && isLayoutVisible(x, groups)).sort((a, b) => a.column_start - b.column_start)[0]
  insertCropIntoCell(db, cell.id, ann.id, CELL_W)
  return ann.id
}

function layoutOf(db: Database.Database, panelId: string): ExportLayoutRecord {
  const c = getPanelWithContents(db, panelId)!
  const groups = new Map(c.groups.map((g) => [g.id, g]))
  const rowIndex = new Map(c.rows.map((r, i) => [r.id, i]))
  const crops = c.cells
    .filter((x) => x.content_type === 'crop' && x.frame_height_px !== null && isLayoutVisible(x, groups))
    .map((x) => ({ cellId: x.id, rowIndex: rowIndex.get(x.row_id)!, columnStart: x.column_start, rect: { x: x.column_start * CELL_W, y: rowIndex.get(x.row_id)! * 60, width: CELL_W, height: x.frame_height_px! }, cellWidth: CELL_W, rendered: true, cropOutputPxPerFigureUnit: 3 }))
  return { scale: 3, bleedLeft: 0, bleedTop: 0, widthPx: 900, heightPx: 600, crops, mwLabels: [] }
}

function folderBytes(dir: string): Map<string, string> {
  const out = new Map<string, string>()
  const walk = (d: string): void => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p)
      else out.set(path.relative(dir, p).split(path.sep).join('/'), crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'))
    }
  }
  walk(dir)
  return out
}
// IR-8 (Prompt 239): making a package now writes the passport's LIBRARY copy (`<library>/passports/...`, one folder per figure); every other file of the author
// library stays byte for byte as it was, so the comparisons below leave out `passports/` and section 5 checks the new folders on their own
const libraryBytes = (dir: string): Map<string, string> => new Map([...folderBytes(dir)].filter(([k]) => !k.startsWith('passports/')))
const passportFolders = (dir: string): string[] => (fs.existsSync(path.join(dir, 'passports')) ? fs.readdirSync(path.join(dir, 'passports')).filter((e) => !e.startsWith('.')) : [])
const sameBytes = (a: Map<string, string>, b: Map<string, string>): boolean => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v)

function unzip(zipPath: string, dest: string): Promise<Array<{ name: string; size: number; compressed: boolean }>> {
  return new Promise((resolve, reject) => {
    const entries: Array<{ name: string; size: number; compressed: boolean }> = []
    yauzl.open(zipPath, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(err)
      zip.on('entry', (entry: yauzl.Entry) => {
        entries.push({ name: entry.fileName, size: entry.uncompressedSize, compressed: entry.compressionMethod !== 0 })
        if (/\/$/.test(entry.fileName)) return zip.readEntry()
        const out = path.join(dest, ...entry.fileName.split('/'))
        fs.mkdirSync(path.dirname(out), { recursive: true })
        zip.openReadStream(entry, (e2, stream) => {
          if (e2 || !stream) return reject(e2)
          stream.pipe(fs.createWriteStream(out)).on('close', () => zip.readEntry())
        })
      })
      zip.on('end', () => resolve(entries))
      zip.on('error', reject)
      zip.readEntry()
    })
  })
}

const pngBytes = async (): Promise<Uint8Array> => new Uint8Array(await sharp({ create: { width: 90, height: 60, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } } }).png().toBuffer())
const count = (db: Database.Database, sql: string, ...args: unknown[]): number => (db.prepare(sql).get(...args) as { n: number }).n

async function run(): Promise<void> {
  const root = tmp('bs-rp-lib-')
  const src = tmp('bs-rp-src-')
  const out = tmp('bs-rp-out-')
  const db = openOrCreateProjectDatabase(root)
  const cleanup: string[] = [root, src, out]
  try {
    // ---------------- the author's library
    const paper = createFolder(db, null).id
    renameItem(db, paper, 'Paper 2026')
    const sub = createFolder(db, paper).id
    renameItem(db, sub, 'Fig folder')
    const blots = createFolder(db, null).id
    renameItem(db, blots, 'Blots')
    const unrelatedFolder = createFolder(db, null).id
    renameItem(db, unrelatedFolder, 'Other project')

    const files: string[] = []
    for (let i = 0; i < 4; i++) {
      const f = path.join(src, `channel ${i + 1}.tif`)
      await makeTiff16(f, 48, 40, (x, y) => 500 + i * 700 + x * 90 + y * 30)
      files.push(f)
    }
    const c1 = await importOne(db, root, files[0], 'image/tiff', blots)
    const c2 = await importOne(db, root, files[1], 'image/tiff', blots)
    const c3 = await importOne(db, root, files[2], 'image/tiff', blots)
    const unrelated = await importOne(db, root, files[3], 'image/tiff', unrelatedFolder)
    const lone = path.join(src, 'lone.png')
    await sharp({ create: { width: 40, height: 30, channels: 3, background: { r: 120, g: 30, b: 200 } } }).png().toFile(lone)
    const loneId = await importOne(db, root, lone, 'image/png', blots)
    const binned = path.join(src, 'binned.png')
    await sharp({ create: { width: 30, height: 30, channels: 3, background: { r: 10, g: 10, b: 10 } } }).png().toFile(binned)
    const binnedId = await importOne(db, root, binned, 'image/png', blots)
    // c1 + c2 + c3 = one 3-channel set
    check(handleImageOnImageDrop(db, c2, c1).ok && handleImageOnImageDrop(db, c3, c1).ok, 'three channels grouped into one set')
    const setId = getImage(db, c1)!.image_set_id!
    // c2 carries an acquisition with the private fields
    db.prepare(
      `INSERT INTO acquisitions (id, source_kind, source_name, source_sha256, instrument_vendor, instrument_model, acquired_at, scan_user, scan_comment, scan_area_name, raw_metadata_text, imported_at)
       VALUES ('acqP', 'licor-zip', 'D:\\scans\\run 3/scan.zip', 'f00d', 'LI-COR', 'Odyssey', '2026-11-03T10:00:00+01:00', 'SECRETUSER', 'SECRETCOMMENT', 'Area 1', 'SECRETRAW', '2026-11-04')`
    ).run()
    db.prepare("UPDATE images SET acquisition_id = 'acqP' WHERE id = ?").run(c2)
    // Prompt 169: file names stored with their folders (as an import from a full path would), one per separator
    const c2Name = 'C:\\Users\\me\\blots\\channel 2.tif'
    db.prepare('UPDATE images SET original_filename = ? WHERE id = ?').run(c2Name, c2)
    db.prepare('UPDATE images SET original_filename = ? WHERE id = ?').run('/home/me/blots/lone.png', loneId)
    // c3 has a quantification region whose cached values are empty (never measured) and an MW mark
    const region = createQuantRegion(db, { imageId: c3, role: 'signal', tool: 'rectangle', geometry: { x: 5, y: 5, width: 20, height: 10, rotationDeg: 0 } })
    const regionId = (region as { region?: { id: string } }).region?.id ?? (db.prepare('SELECT id FROM quantification_regions WHERE image_id = ?').get(c3) as { id: string }).id
    createMwMark(db, { imageId: c1, position: { x: 2, y: 20 }, valueKda: 55 })

    // figures: A uses ONE channel (c2) and the lone image; B (same title, other folder) uses c1; an unrelated figure; a figure using the binned image
    const figA = createBlankPanel(db, { parentId: sub, title: 'Figure 1', numLanes: 2, notes: '', tagNames: [] }).id
    const cropA = addCrop(db, figA, 0, c2, { x: 10, y: 10, width: 20, height: 10, rotationDeg: 0 })
    addCrop(db, figA, 1, loneId, { x: 5, y: 5, width: 20, height: 10, rotationDeg: 0 })
    const figB = createBlankPanel(db, { parentId: paper, title: 'Figure 1', numLanes: 2, notes: '', tagNames: [] }).id
    addCrop(db, figB, 0, c1, { x: 12, y: 12, width: 20, height: 10, rotationDeg: 0 })
    const figU = createBlankPanel(db, { parentId: unrelatedFolder, title: 'Unrelated', numLanes: 2, notes: '', tagNames: [] }).id
    addCrop(db, figU, 0, unrelated, { x: 12, y: 12, width: 20, height: 10, rotationDeg: 0 })
    const figBin = createBlankPanel(db, { parentId: unrelatedFolder, title: 'Uses binned', numLanes: 2, notes: '', tagNames: [] }).id
    addCrop(db, figBin, 0, binnedId, { x: 2, y: 2, width: 20, height: 10, rotationDeg: 0 })
    archiveItem(db, binnedId)
    setFigureStarred(db, figA, true)
    recordFigureViewed(db, figA)
    // an album: the saved query "Figure 1" returns A and B (not the unrelated ones)
    const all = listGalleryFigures(db)
    const blank = parseAlbumQuery('{}')
    const album = createGalleryAlbum(db, 'My paper', serializeAlbumQuery({ ...blank, text: 'Figure 1' }))!
    const q = parseAlbumQuery(album.queryJson)
    const albumIds = [...new Set(sortResults(runQuery(all, q.text, q.filters), q.sort, q.ascending).map((r) => r.figure.id))]
    check(albumIds.length === 2 && albumIds.includes(figA) && albumIds.includes(figB), `the album resolves to the figures its query returns (${albumIds.length}: Figure 1 x2)`)
    check(count(db, 'SELECT COUNT(*) AS n FROM history') > 0, 'the author library has history rows')
    // Prompt 178 (LK-3): creating a package locks its figures in the author's library. They are locked here, before the byte snapshot, so the checks below
    // keep testing that the package job itself writes nothing else (a package of figures already locked locks none: lockedFigureCount 0). The lock on
    // unlocked figures, its one undo step and the take-back on failure are tested in verify-locks.
    for (const id of [figA, figB, figU, figBin]) lockFigurePanel(db, id)

    // the author's passport facts (collected BEFORE the byte snapshot: collecting may build statistics)
    const layouts = new Map(albumIds.map((id) => [id, layoutOf(db, id)]))
    const authorFacts = new Map<string, string>()
    for (const id of albumIds) {
      const f = await collectFigureFacts(db, root, id, { layout: layouts.get(id)!, hashCrops: true })
      authorFacts.set(id, JSON.stringify({ figure: f.figure, cells: f.cells, images: [...f.images], crops: [...f.cropFacts], sources: f.sources.map((s) => ({ ...s, storedPath: path.basename(s.storedPath ?? '') })) }))
    }
    const authorBefore = libraryBytes(root)
    const changesBefore = (db.prepare('SELECT total_changes() AS n').get() as { n: number }).n
    const historyBefore = count(db, 'SELECT COUNT(*) AS n FROM history')

    // ---------------- 1. create the package
    log.push('1. create')
    const png = await pngBytes()
    const target = path.join(out, 'My paper.blotreview')
    const figures = albumIds.map((id) => ({ panelId: id, title: 'Figure 1', png, svg: '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="60"/>', layout: layouts.get(id)!, failedCropCells: 0, sourceChangedSinceLock: false }))
    // Prompt 237 (IR-6): this first package is made with `open review` ON (names, comments and paths as stored); section 7 makes one with the private default
    const result = await createReviewPackage(db, root, { filePath: target, albumId: album.id, figures, appVersion: '0.2.2', openReview: true })
    check(fs.existsSync(target) && result.sizeBytes === fs.statSync(target).size, `package written: ${result.sizeBytes} bytes, ${result.figureCount} figures, ${result.imageCount} images`)
    check(result.lockedFigureCount === 0, 'Prompt 178: figures already locked are not locked again (lockedFigureCount 0)')
    const shaTxt = fs.readFileSync(`${target}.sha256.txt`, 'utf8')
    check(shaTxt === `${await sha256Stream(target)}  My paper.blotreview\n` && result.sha256 === shaTxt.slice(0, 64), `.sha256.txt beside it matches the file (${shaTxt.trim()})`)
    check(fs.readdirSync(out).sort().join() === 'My paper.blotreview,My paper.blotreview.sha256.txt', `nothing else left in the destination folder (${fs.readdirSync(out).join(', ')})`)

    // ---------------- 2. the zip and the manifest
    log.push('2. zip + manifest')
    const unz = tmp('bs-rp-unz-')
    cleanup.push(unz)
    const entries = await unzip(target, unz)
    const manifest = JSON.parse(fs.readFileSync(path.join(unz, 'manifest.json'), 'utf8')) as ReviewManifest
    const onDisk = folderBytes(unz)
    onDisk.delete('manifest.json')
    check(manifest.files.length === onDisk.size && manifest.files.every((f) => onDisk.get(f.path) === f.sha256 && fs.statSync(path.join(unz, ...f.path.split('/'))).size === f.sizeBytes), `manifest lists every other file (${manifest.files.length}) with its size and SHA-256`)
    check(entries.length === manifest.files.length + 1 && entries[0].name === 'manifest.json', 'the zip round-trips through yauzl (manifest.json first)')
    check(manifest.packageFormatVersion === 1 && manifest.figureCount === 2 && manifest.imageCount === 4 && manifest.schemaVersion === SCHEMA_VERSION && manifest.albumName === 'My paper' && manifest.app.version === '0.2.2', `manifest facts: format 1, 2 figures, 4 images, schema ${manifest.schemaVersion}, album "${manifest.albumName}"`)
    check(entries.filter((e) => e.name.endsWith('.png')).every((e) => !e.compressed) && entries.filter((e) => /\.(json|txt|sqlite)$/.test(e.name)).every((e) => e.compressed), 'PNG stored, text / json / sqlite deflated')
    const names = [...onDisk.keys()]
    check(!names.some((n) => /assets\/(renditions|working|gallery|decoded)|cache-usage|sqlite-(wal|shm|journal)/.test(n)), 'no caches, renditions, decoded files or journal files')
    log.push('    package listing:')
    for (const e of entries) log.push(`      ${e.name}  ${e.size} B`)

    // ---------------- 3. the package library, opened on a COPY
    log.push('3. the package library')
    const copyRoot = tmp('bs-rp-open-')
    cleanup.push(copyRoot)
    fs.cpSync(path.join(unz, 'library'), copyRoot, { recursive: true })
    const pkg = openOrCreateProjectDatabase(copyRoot)
    try {
      check(pkg.pragma('integrity_check', { simple: true }) === 'ok' && pkg.prepare('PRAGMA foreign_key_check').all().length === 0, 'opens; integrity_check ok; foreign_key_check empty')
      check(pkg.pragma('user_version', { simple: true }) === SCHEMA_VERSION, `user_version = ${SCHEMA_VERSION}`)
      const imgs = (pkg.prepare('SELECT id FROM images').all() as Array<{ id: string }>).map((r) => r.id).sort()
      check(JSON.stringify(imgs) === JSON.stringify([c1, c2, c3, loneId].sort()), 'images: the whole 3-channel set (only c2 / c1 are used) + the lone image; not the unrelated or binned one')
      check(count(pkg, "SELECT COUNT(*) AS n FROM filesystem_items WHERE type = 'figurePanel'") === 2 && count(pkg, 'SELECT COUNT(*) AS n FROM figure_panels WHERE id IN (?, ?)', figU, figBin) === 0, 'figures: the two chosen; not the unrelated ones')
      const folders = (pkg.prepare("SELECT name FROM filesystem_items WHERE type = 'folder' ORDER BY name").all() as Array<{ name: string }>).map((r) => r.name)
      check(JSON.stringify(folders) === JSON.stringify(['Blots', 'Fig folder', 'Paper 2026']), `folders only on the included paths (${folders.join(', ')})`)
      check(count(pkg, 'SELECT COUNT(*) AS n FROM filesystem_items WHERE id = ?', setId) === 1, 'the image set row is there')
      check(count(pkg, 'SELECT COUNT(*) AS n FROM history') === 0 && count(pkg, 'SELECT COUNT(*) AS n FROM gallery_stars') === 0 && count(pkg, 'SELECT COUNT(*) AS n FROM gallery_recent') === 0, 'no history, no stars, no recents')
      check(count(pkg, 'SELECT COUNT(*) AS n FROM filesystem_items WHERE is_archived = 1') === 0, 'no archived rows')
      check(count(pkg, 'SELECT COUNT(*) AS n FROM gallery_albums') === 1, 'the album used is copied')
      const acq = pkg.prepare("SELECT scan_user, scan_comment, raw_metadata_text, instrument_vendor FROM acquisitions WHERE id = 'acqP'").get() as Record<string, unknown>
      check(acq.scan_user === 'SECRETUSER' && acq.scan_comment === 'SECRETCOMMENT' && acq.raw_metadata_text === 'SECRETRAW' && acq.instrument_vendor === 'LI-COR', 'open review ON: acquisition kept with scan_user / scan_comment / raw_metadata_text as stored')
      const names1 = pkg.prepare('SELECT original_filename AS n FROM images WHERE id IN (?, ?) ORDER BY id = ? DESC').all(c2, loneId, c2) as Array<{ n: string }>
      const source1 = (pkg.prepare("SELECT source_name AS n FROM acquisitions WHERE id = 'acqP'").get() as { n: string }).n
      check(names1[0].n === c2Name && names1[1].n === '/home/me/blots/lone.png' && source1 === 'D:\\scans\\run 3/scan.zip', `open review ON: file names as stored (${names1.map((r) => r.n).join(' | ')} | ${source1})`)
      check(count(pkg, 'SELECT COUNT(*) AS n FROM images WHERE image_set_id = ?', setId) === 3, 'every channel ON (default): all 3 channels of the used set')
      check(count(pkg, 'SELECT COUNT(*) AS n FROM mw_marks WHERE image_id = ?', c1) === 1, 'MW mark of a set channel included')
      const pr = pkg.prepare('SELECT raw_integrated_density, pixel_count, results_stale FROM quantification_regions WHERE id = ?').get(regionId) as { raw_integrated_density: number | null; pixel_count: number | null; results_stale: number }
      const ar = db.prepare('SELECT raw_integrated_density, pixel_count, results_stale FROM quantification_regions WHERE id = ?').get(regionId) as { raw_integrated_density: number | null; pixel_count: number | null; results_stale: number }
      check(pr.raw_integrated_density !== null && pr.pixel_count === 200 && pr.results_stale === 0, `empty cached quant value filled in the package (RawIntDen ${pr.raw_integrated_density}, ${pr.pixel_count} px)`)
      check(ar.raw_integrated_density === null && ar.results_stale === 1, 'and NOT in the author library (still empty / stale)')
      for (const id of [c1, c2, c3, loneId]) {
        const h = getImage(db, id)!.content_hash
        const a = await resolveOriginalPath(root, id, h)
        const p = await resolveOriginalPath(copyRoot, id, h)
        check(fs.readFileSync(a).equals(fs.readFileSync(p)), `original ${path.basename(a)} byte-equal`)
      }
      for (const id of albumIds) {
        const f = await collectFigureFacts(pkg, copyRoot, id, { layout: layouts.get(id)!, hashCrops: true })
        const pj = JSON.stringify({ figure: f.figure, cells: f.cells, images: [...f.images], crops: [...f.cropFacts], sources: f.sources.map((s) => ({ ...s, storedPath: path.basename(s.storedPath ?? '') })) })
        check(pj === authorFacts.get(id), `passport facts from the package = the author's (${id.slice(0, 8)})`)
      }

      // ---------------- 4. standard files
      log.push('4. standard files')
      const std = fs.readdirSync(path.join(unz, 'standard')).sort()
      check(JSON.stringify(std) === JSON.stringify(['Figure 1 (2) passport', 'Figure 1 (2).png', 'Figure 1 (2).svg', 'Figure 1 passport', 'Figure 1.png', 'Figure 1.svg', 'README.txt', 'SOURCES.txt']), `standard/: ${std.join(', ')}`)
      const pp = JSON.parse(fs.readFileSync(path.join(unz, 'standard', 'Figure 1 passport', 'passport.json'), 'utf8')) as PassportJson
      check(pp.sources.every((s) => s.packagePath?.startsWith('library/assets/originals/') && s.file?.fileName === `../../${s.packagePath}` && s.status === 'matches'), `passport sources point into the package (${pp.sources.map((s) => s.packagePath).join(', ')})`)
      const passFiles = fs.readdirSync(path.join(unz, 'standard', 'Figure 1 passport', 'source'))
      check(passFiles.every((n) => n.endsWith('_crops.png')), `no source copied into the passport folder, only the maps (${passFiles.join(', ')})`)
      check(['passport.json', 'passport.html', 'passport.pdf', 'legend.txt'].every((n) => fs.existsSync(path.join(unz, 'standard', 'Figure 1 passport', n))), 'passport.json, .html, .pdf and legend.txt present')
      const sourcesTxt = fs.readFileSync(path.join(unz, 'standard', 'SOURCES.txt'), 'utf8')
      check([c1, c2, c3, loneId].every((id) => sourcesTxt.includes(`-> ${getImage(db, id)!.content_hash}`)) && sourcesTxt.includes('channel 2.tif -> library/assets/originals/'), 'SOURCES.txt: name -> package path -> SHA-256 for each original')
      const readme = fs.readFileSync(path.join(unz, 'standard', 'README.txt'), 'utf8')
      check(/view-only/.test(readme) && /never changes a measured value/.test(readme) && /certutil -hashfile/.test(readme) && /zip/.test(readme), 'README.txt: the two ways to read it, the hash check, display never changes measured values')
      // Prompt 238 (IR-1, IR-9): the journal's identifier, the .sha256.txt only a convenience, the manifest a corruption check, the scope line
      check(/identifier the journal's submission system shows for your upload/.test(readme) && /only a\s+convenience/.test(readme) && /corruption check: it detects damage and simple changes/.test(readme) && readme.includes('Scope: this passport supports submission and peer review. Journals re-encode figures, so after publication the deposited source data is the record.'), 'README.txt: compare with the journal identifier, .sha256.txt only a convenience, manifest = corruption check, the scope line')
      for (const n of ['Figure 1.png', 'Figure 1 (2).png']) {
        const d = readPngDensity(new Uint8Array(fs.readFileSync(path.join(unz, 'standard', n))))
        check(d?.x === 11811 && d.y === 11811, `Prompt 192: standard/${n} declares 300 dpi`)
      }
      const v = await verifyPassport(path.join(unz, 'standard', 'Figure 1.png'), { db: pkg, projectRoot: copyRoot })
      check(v.ok && v.result.summary === VERIFY_ALL_MATCH, `Verify passport on standard/Figure 1.png against the package library: "${v.ok ? v.result.summary : v.reason}"`)
      if (v.ok && v.result.summary !== VERIFY_ALL_MATCH) log.push(JSON.stringify(v.result, null, 1).slice(0, 2000))
    } finally {
      pkg.close()
    }

    // ---------------- 5. the author's library was not written
    log.push('5. author library unchanged')
    const changesAfter = (db.prepare('SELECT total_changes() AS n').get() as { n: number }).n
    check(changesAfter === changesBefore && count(db, 'SELECT COUNT(*) AS n FROM history') === historyBefore, `no database change (total_changes ${changesBefore} -> ${changesAfter}; history ${historyBefore})`)
    check(sameBytes(authorBefore, libraryBytes(root)), `every file of the author library unchanged, none added (${authorBefore.size} files) outside passports/`)
    const libCopies = passportFolders(root).map((f) => JSON.parse(fs.readFileSync(path.join(root, 'passports', f, 'passport.json'), 'utf8')) as PassportJson)
    check(libCopies.length === figures.length && libCopies.every((j) => j.exportedTo === 'review-package' && j.sources.every((x) => typeof x.libraryPath === 'string')) && passportFolders(root).every((f) => !fs.existsSync(path.join(root, 'passports', f, 'source'))), `IR-8: one library copy of the passport per figure (${libCopies.length}), exportedTo review-package, sources referenced, no source/ folder`)
    const copiesAfterFirst = passportFolders(root).length

    // ---------------- 6. a refusal leaves nothing behind
    log.push('6. refusal')
    const out2 = tmp('bs-rp-out2-')
    cleanup.push(out2)
    let refused = ''
    try {
      await createReviewPackage(db, root, { filePath: path.join(out2, 'Bad.blotreview'), albumId: null, figures: [{ ...figures[0], panelId: figBin, layout: layoutOf(db, figBin) }], appVersion: '0.2.2' })
    } catch (e) {
      refused = e instanceof Error ? e.message : String(e)
    }
    check(/Recycle Bin/.test(refused) && fs.readdirSync(out2).length === 0, `a figure using a binned image is refused and nothing is left (${refused})`)
    check(sameBytes(authorBefore, libraryBytes(root)) && passportFolders(root).length === copiesAfterFirst, 'author library still unchanged (a refused package writes no library passport)')

    // ---------------- 7. Prompt 169: strip paths ON, every channel OFF, a Starred / Recent album
    log.push('7. private default (Prompt 237), every channel off, Starred album')
    // author-side setup (before a NEW byte snapshot): c3 is the set's loading control; figure A's crop links to a loading-control band on the unrelated
    // image; figure A is no longer starred; an album built on Starred + Recent
    db.prepare('UPDATE images SET quant_is_control = 1 WHERE id = ?').run(c3)
    const lcBand = createAnnotation(db, { imageId: unrelated, tool: 'rectangle', geometry: { x: 3, y: 3, width: 10, height: 6, rotationDeg: 0 } })
    db.prepare('UPDATE annotations SET linked_loading_control_id = ? WHERE id = ?').run(lcBand.id, cropA)
    setFigureStarred(db, figA, false)
    const starredAlbum = createGalleryAlbum(db, 'Starred paper', serializeAlbumQuery({ ...blank, text: 'Figure 1', filters: { ...blank.filters, starred: true, recent: true } }))!
    const sq = parseAlbumQuery(starredAlbum.queryJson)
    const authorStarredHits = runQuery(listGalleryFigures(db), sq.text, sq.filters).length
    const authorBefore2 = libraryBytes(root)
    const changesBefore2 = (db.prepare('SELECT total_changes() AS n').get() as { n: number }).n
    const target2 = path.join(out, 'Stripped.blotreview')
    await createReviewPackage(db, root, { filePath: target2, albumId: starredAlbum.id, figures: [{ ...figures[0], panelId: figA, layout: layouts.get(figA)! }], appVersion: '0.2.2', everyChannel: false })
    const unz2 = tmp('bs-rp-unz2-')
    const copy2 = tmp('bs-rp-open2-')
    cleanup.push(unz2, copy2)
    await unzip(target2, unz2)
    fs.cpSync(path.join(unz2, 'library'), copy2, { recursive: true })
    const pkg2 = openOrCreateProjectDatabase(copy2)
    try {
      check(pkg2.pragma('integrity_check', { simple: true }) === 'ok' && pkg2.prepare('PRAGMA foreign_key_check').all().length === 0, 'opens; integrity_check ok; foreign_key_check empty')
      const imgs2 = (pkg2.prepare('SELECT id FROM images').all() as Array<{ id: string }>).map((r) => r.id).sort()
      check(JSON.stringify(imgs2) === JSON.stringify([c2, c3, loneId, unrelated].sort()), `every channel OFF: the used channel c2 + the set's loading-control channel c3 + the lone image + the linked loading-control target; not c1 (${imgs2.length} images)`)
      check(count(pkg2, 'SELECT COUNT(*) AS n FROM images WHERE image_set_id = ?', setId) === 2, 'the set packs 2 of its 3 channels')
      const setRowA = JSON.stringify(db.prepare('SELECT * FROM filesystem_items WHERE id = ?').get(setId))
      const setRowP = JSON.stringify(pkg2.prepare('SELECT * FROM filesystem_items WHERE id = ?').get(setId))
      const c2RowA = db.prepare('SELECT * FROM images WHERE id = ?').get(c2) as Record<string, unknown>
      const c2RowP = pkg2.prepare('SELECT * FROM images WHERE id = ?').get(c2) as Record<string, unknown>
      check(setRowA === setRowP && JSON.stringify({ ...c2RowA, original_filename: '' }) === JSON.stringify({ ...c2RowP, original_filename: '' }), 'the set row and a packed channel keep their own data unchanged (the name aside)')
      check(count(pkg2, 'SELECT COUNT(*) AS n FROM annotations WHERE id = ? AND linked_loading_control_id = ?', cropA, lcBand.id) === 1, 'the loading-control link is kept')
      const names2 = pkg2.prepare('SELECT original_filename AS n FROM images WHERE id IN (?, ?) ORDER BY id = ? DESC').all(c2, loneId, c2) as Array<{ n: string }>
      const acq2 = pkg2.prepare("SELECT source_name, scan_user, scan_comment, raw_metadata_text FROM acquisitions WHERE id = 'acqP'").get() as { source_name: string; scan_user: string | null; scan_comment: string | null; raw_metadata_text: string | null }
      check(names2[0].n === 'channel 2.tif' && names2[1].n === 'lone.png' && acq2.source_name === 'scan.zip' && acq2.scan_user === null && acq2.scan_comment === null && acq2.raw_metadata_text === null, `private default: bare names, no scan user / comment / raw metadata in the package (${names2.map((r) => r.n).join(' | ')} | ${acq2.source_name})`)
      check(bareFileName('a\\b/c' + '\\d.tif') === 'd.tif' && bareFileName('plain.tif') === 'plain.tif', 'bareFileName: both separators')
      const pq = parseAlbumQuery((pkg2.prepare('SELECT query_json AS q FROM gallery_albums').get() as { q: string }).q)
      const pkgHits = runQuery(listGalleryFigures(pkg2), pq.text, pq.filters).map((r) => r.figure.id)
      check(!pq.filters.starred && !pq.filters.recent && pq.text === 'Figure 1', 'packed album: Starred and Recent removed, the text criterion kept')
      check(authorStarredHits === 0 && pkgHits.length === 1 && pkgHits[0] === figA, `the album shows the chosen figure in the package (${pkgHits.length}; in the author's library it matches ${authorStarredHits})`)
      const authorQ = parseAlbumQuery((db.prepare('SELECT query_json AS q FROM gallery_albums WHERE id = ?').get(starredAlbum.id) as { q: string }).q)
      check(authorQ.filters.starred && authorQ.filters.recent, "the author's album keeps its Starred / Recent criteria")
      const typed = JSON.parse(albumQueryForPackage(JSON.stringify({ v: 1, text: 'blot starred:yes  tag:x', filters: { starred: true, recent: true, tags: ['a'] } }))) as { text: string; filters: Record<string, unknown> }
      check(typed.text === 'blot tag:x' && typed.filters.starred === false && typed.filters.recent === false && JSON.stringify(typed.filters.tags) === '["a"]' && albumQueryForPackage('not json') === 'not json', 'albumQueryForPackage: a typed starred: word removed, other criteria kept, junk left as is')
    } finally {
      pkg2.close()
    }
    const changesAfter2 = (db.prepare('SELECT total_changes() AS n').get() as { n: number }).n
    check(changesAfter2 === changesBefore2 && sameBytes(authorBefore2, libraryBytes(root)), `author library unchanged by the second package (total_changes ${changesBefore2} -> ${changesAfter2})`)

    // ---------------- 8. Prompt 169: every refusal problem listed together
    log.push('8. every problem listed')
    archiveItem(db, figU) // a chosen figure in the Recycle Bin, beside the figure that needs a binned image
    const authorBefore3 = libraryBytes(root)
    const out3 = tmp('bs-rp-out3-')
    cleanup.push(out3)
    let refused2 = ''
    try {
      await createReviewPackage(db, root, { filePath: path.join(out3, 'Bad2.blotreview'), albumId: null, figures: [{ ...figures[0], panelId: figBin, layout: layoutOf(db, figBin) }, { ...figures[0], panelId: figU, layout: layoutOf(db, figU) }], appVersion: '0.2.2' })
    } catch (e) {
      refused2 = e instanceof Error ? e.message : String(e)
    }
    const lines = refused2.split('\n')
    check(/2 problems:$/.test(lines[0]) && lines.length === 3 && lines.some((l) => /"binned\.png" is used by a chosen figure but is in the Recycle Bin/.test(l)) && lines.some((l) => /The figure "Unrelated" is in the Recycle Bin/.test(l)), `two problems refused once, one per line: ${JSON.stringify(refused2)}`)
    check(fs.readdirSync(out3).length === 0 && sameBytes(authorBefore3, libraryBytes(root)), 'nothing left in the destination; author library unchanged')
  } finally {
    db.close()
    for (const d of cleanup) fs.rmSync(d, { recursive: true, force: true })
  }
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(async () => {
  try {
    await run()
    console.log(log.join('\n'))
    if (failures > 0) {
      console.log(`\n${failures} check(s) FAILED`)
      app.exit(1)
      return
    }
    console.log('\nAll checks passed')
    app.exit(0)
  } catch (error) {
    console.log(log.join('\n'))
    console.error(error)
    app.exit(1)
  }
})
