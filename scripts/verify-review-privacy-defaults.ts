// Prompt 237 (spec Rev 310 IR-6) - review packages are private by default, on a SYNTHETIC library in temporary folders (never a user library; userData is a
// temporary folder too):
//   - a package made with the defaults has NO folder path in any file name (images, acquisitions, replacement records) and NO scan user / scan comment / raw
//     metadata: every table of the package library is queried, and every file of the package (the database bytes, README, SOURCES, passports) is searched;
//     its README says `Private details: left out`;
//   - with `Include names, comments and file paths (open review)` on, they are all there as stored, and the README says `included for open review`;
//   - the one-time default switch: a stored old `reviewPackageStripFolderPaths: false` is not read (open review stays off) and is dropped at the next write;
//     a stored `reviewPackageOpenReview: true` is kept.
//   npx tsc -p tsconfig.scripts.json && npx electron out-scripts/scripts/verify-review-privacy-defaults.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import yauzl from 'yauzl'
import Database from 'better-sqlite3'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { createAnnotation } from '../src/main/db/annotationRepository'
import { createBlankPanel, getPanelWithContents, insertCropIntoCell } from '../src/main/db/figurePanelRepository'
import { createFolder, renameItem } from '../src/main/db/filesystemRepository'
import { createReviewPackage, PRIVATE_INCLUDED, PRIVATE_LEFT_OUT } from '../src/main/reviewPackage/createPackage'
import { readSettings, settingsPath, writeSettings } from '../src/main/settings/appSettings'
import { isLayoutVisible } from '../src/shared/figureLayout'
import { DEFAULT_SETTINGS } from '../src/shared/appSettingsTypes'
import type { ExportLayoutRecord } from '../src/shared/passport/passportTypes'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const tmp = (p: string): string => fs.mkdtempSync(path.join(os.tmpdir(), p))
const CELL_W = 100

// every private value the author's library holds: none may reach a default package, all must reach an open-review one
const SECRETS = ['SECRETUSER', 'SECRETCOMMENT', 'SECRETRAW', 'C:\\Users\\me\\blots', '/home/me/blots', 'D:\\scans\\run 3', 'E:\\old scans']

function layoutOf(db: Database.Database, panelId: string): ExportLayoutRecord {
  const c = getPanelWithContents(db, panelId)!
  const groups = new Map(c.groups.map((g) => [g.id, g]))
  const rowIndex = new Map(c.rows.map((r, i) => [r.id, i]))
  const crops = c.cells
    .filter((x) => x.content_type === 'crop' && x.frame_height_px !== null && isLayoutVisible(x, groups))
    .map((x) => ({ cellId: x.id, rowIndex: rowIndex.get(x.row_id)!, columnStart: x.column_start, rect: { x: x.column_start * CELL_W, y: rowIndex.get(x.row_id)! * 60, width: CELL_W, height: x.frame_height_px! }, cellWidth: CELL_W, rendered: true, cropOutputPxPerFigureUnit: 3 }))
  return { scale: 3, bleedLeft: 0, bleedTop: 0, widthPx: 900, heightPx: 600, crops, mwLabels: [] }
}

function unzipTo(zipPath: string, dest: string): Promise<void> {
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

// every string cell of every table: which secrets appear (table.column for each hit)
function secretsInTables(db: Database.Database): string[] {
  const hits: string[] = []
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>
  for (const { name } of tables) {
    for (const row of db.prepare(`SELECT * FROM "${name}"`).all() as Array<Record<string, unknown>>) {
      for (const [col, v] of Object.entries(row)) if (typeof v === 'string') for (const s of SECRETS) if (v.includes(s)) hits.push(`${name}.${col}: ${s}`)
    }
  }
  return [...new Set(hits)]
}

// every file of the unpacked package (latin1 and UTF-16LE, so the database bytes count too): which secrets appear
function secretsInFiles(dir: string): string[] {
  const hits: string[] = []
  const walk = (d: string): void => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p)
      else {
        const bytes = fs.readFileSync(p)
        const text = bytes.toString('latin1') + bytes.toString('utf16le')
        for (const s of SECRETS) if (text.includes(s) || text.includes(s.replace(/\\/g, '\\\\'))) hits.push(`${path.relative(dir, p)}: ${s}`)
      }
    }
  }
  walk(dir)
  return hits
}

async function run(): Promise<void> {
  const userData = tmp('bs-rpp-userdata-')
  app.setPath('userData', userData)
  const root = tmp('bs-rpp-lib-')
  const src = tmp('bs-rpp-src-')
  const out = tmp('bs-rpp-out-')
  const cleanup = [userData, root, src, out]
  const db = openOrCreateProjectDatabase(root)
  try {
    // ---------------- the author's library: two images whose names carry folders, an acquisition with the private fields, a replacement record
    const blots = createFolder(db, null).id
    renameItem(db, blots, 'Blots')
    const ids: string[] = []
    for (let i = 0; i < 2; i++) {
      const f = path.join(src, `blot ${i + 1}.tif`)
      const data = new Uint16Array(48 * 40)
      for (let k = 0; k < data.length; k++) data[k] = 500 + i * 900 + (k % 48) * 60
      await sharp(data, { raw: { width: 48, height: 40, channels: 1 } }).toColourspace('grey16').tiff({ compression: 'none' }).toFile(f)
      const r = await commitImport(db, root, [{ path: f, fileSizeBytes: fs.statSync(f).size, hash: await sha256Stream(f), mimeType: 'image/tiff' }], blots)
      ids.push(r.imageIds[0])
    }
    db.prepare(
      `INSERT INTO acquisitions (id, source_kind, source_name, source_sha256, instrument_vendor, instrument_model, acquired_at, scan_user, scan_comment, scan_area_name, raw_metadata_text, imported_at)
       VALUES ('acqP', 'licor-zip', 'D:\\scans\\run 3/scan.zip', 'f00d', 'LI-COR', 'Odyssey', '2026-11-03T10:00:00+01:00', 'SECRETUSER', 'SECRETCOMMENT', 'Area 1', 'SECRETRAW', '2026-11-04')`
    ).run()
    db.prepare("UPDATE images SET acquisition_id = 'acqP' WHERE id = ?").run(ids[0])
    db.prepare('UPDATE images SET original_filename = ? WHERE id = ?').run('C:\\Users\\me\\blots\\blot 1.tif', ids[0])
    db.prepare('UPDATE images SET original_filename = ? WHERE id = ?').run('/home/me/blots/blot 2.tif', ids[1])
    db.prepare(
      `INSERT INTO image_replacements (id, image_id, replaced_at, old_file_name, old_sha256, new_file_name, new_sha256, positions) VALUES ('rep1', ?, '2026-11-05T10:00:00+01:00', 'E:\\old scans\\first.tif', 'aa', 'C:\\Users\\me\\blots\\blot 1.tif', 'bb', 'kept')`
    ).run(ids[0])
    const fig = createBlankPanel(db, { parentId: blots, title: 'Figure 1', numLanes: 2, notes: '', tagNames: [] }).id
    for (let i = 0; i < 2; i++) {
      const ann = createAnnotation(db, { imageId: ids[i], tool: 'rectangle', geometry: { x: 5, y: 5, width: 20, height: 10, rotationDeg: 0 } })
      const c = getPanelWithContents(db, fig)!
      const groups = new Map(c.groups.map((g) => [g.id, g]))
      const cell = c.cells.filter((x) => x.row_id === c.rows[0].id && x.content_type === 'empty' && isLayoutVisible(x, groups)).sort((a, b) => a.column_start - b.column_start)[0]
      insertCropIntoCell(db, cell.id, ann.id, CELL_W)
    }
    check(secretsInTables(db).length >= SECRETS.length, `the author's library holds every private value (${secretsInTables(db).length} hits)`)
    const png = new Uint8Array(await sharp({ create: { width: 90, height: 60, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } } }).png().toBuffer())
    const figure = () => ({ panelId: fig, title: 'Figure 1', png, svg: '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="60"/>', layout: layoutOf(db, fig), failedCropCells: 0, sourceChangedSinceLock: false })

    // ---------------- 1. the defaults: private
    log.push('1. defaults')
    const p1 = path.join(out, 'Private.blotreview')
    await createReviewPackage(db, root, { filePath: p1, albumId: null, figures: [figure()], appVersion: '0.2.3' })
    const u1 = path.join(out, 'u1')
    await unzipTo(p1, u1)
    const pkg1 = new Database(path.join(u1, 'library', 'project.sqlite'), { readonly: true })
    try {
      const hits = secretsInTables(pkg1)
      check(hits.length === 0, `no path, scan user, comment or raw metadata in any table of the package (${hits.join(' | ') || 'none'})`)
      const acq = pkg1.prepare("SELECT source_name, scan_user, scan_comment, raw_metadata_text, instrument_vendor, scan_area_name FROM acquisitions WHERE id = 'acqP'").get() as Record<string, unknown>
      check(acq.scan_user === null && acq.scan_comment === null && acq.raw_metadata_text === null, 'scan_user, scan_comment, raw_metadata_text are NULL in the package')
      check(acq.source_name === 'scan.zip' && acq.instrument_vendor === 'LI-COR' && acq.scan_area_name === 'Area 1', `the other acquisition facts stay; the source name is bare (${String(acq.source_name)})`)
      const names = (pkg1.prepare('SELECT original_filename AS n FROM images ORDER BY n').all() as Array<{ n: string }>).map((r) => r.n)
      check(names.join('|') === 'blot 1.tif|blot 2.tif', `image file names are bare (${names.join(' | ')})`)
      const rep = pkg1.prepare("SELECT old_file_name, new_file_name FROM image_replacements WHERE id = 'rep1'").get() as { old_file_name: string; new_file_name: string }
      check(rep.old_file_name === 'first.tif' && rep.new_file_name === 'blot 1.tif', `replacement record names are bare (${rep.old_file_name} | ${rep.new_file_name})`)
    } finally {
      pkg1.close()
    }
    const fileHits1 = secretsInFiles(u1)
    check(fileHits1.length === 0, `no private value in any file of the package, the database bytes included (${fileHits1.join(' | ') || 'none'})`)
    check(fs.readFileSync(path.join(u1, 'standard', 'README.txt'), 'utf8').includes(PRIVATE_LEFT_OUT), `README: "${PRIVATE_LEFT_OUT.slice(0, 32)}…"`)

    // ---------------- 2. open review: everything as stored
    log.push('2. open review on')
    const p2 = path.join(out, 'Open.blotreview')
    await createReviewPackage(db, root, { filePath: p2, albumId: null, figures: [figure()], appVersion: '0.2.3', openReview: true })
    const u2 = path.join(out, 'u2')
    await unzipTo(p2, u2)
    const pkg2 = new Database(path.join(u2, 'library', 'project.sqlite'), { readonly: true })
    try {
      const hits = secretsInTables(pkg2)
      const missing = SECRETS.filter((s) => !hits.some((h) => h.endsWith(`: ${s}`)))
      check(missing.length === 0, `every private value is in the package (${hits.length} hits; missing: ${missing.join(', ') || 'none'})`)
      const acq = pkg2.prepare("SELECT scan_user, scan_comment, raw_metadata_text, source_name FROM acquisitions WHERE id = 'acqP'").get() as Record<string, unknown>
      check(acq.scan_user === 'SECRETUSER' && acq.scan_comment === 'SECRETCOMMENT' && acq.raw_metadata_text === 'SECRETRAW' && acq.source_name === 'D:\\scans\\run 3/scan.zip', 'acquisition fields as stored')
      const rep = pkg2.prepare("SELECT old_file_name FROM image_replacements WHERE id = 'rep1'").get() as { old_file_name: string }
      check(rep.old_file_name === 'E:\\old scans\\first.tif', 'replacement record as stored')
    } finally {
      pkg2.close()
    }
    check(fs.readFileSync(path.join(u2, 'standard', 'README.txt'), 'utf8').includes(PRIVATE_INCLUDED), `README: "${PRIVATE_INCLUDED.slice(0, 40)}…"`)

    // ---------------- 3. the one-time default switch (settings.json)
    log.push('3. settings')
    check(DEFAULT_SETTINGS.reviewPackageOpenReview === false, 'default: open review OFF')
    fs.mkdirSync(path.dirname(settingsPath()), { recursive: true })
    fs.writeFileSync(settingsPath(), JSON.stringify({ reviewPackageStripFolderPaths: false, reviewPackageEveryChannel: false }))
    const s1 = await readSettings()
    check(s1.reviewPackageOpenReview === false && s1.reviewPackageEveryChannel === false, 'a stored old `reviewPackageStripFolderPaths: false` is not read: the package is private (the other switch kept)')
    await writeSettings(s1)
    const written = fs.readFileSync(settingsPath(), 'utf8')
    check(!written.includes('reviewPackageStripFolderPaths') && /"reviewPackageOpenReview": false/.test(written), 'the old key is dropped at the next write; the new key is stored')
    fs.writeFileSync(settingsPath(), JSON.stringify({ reviewPackageStripFolderPaths: false, reviewPackageOpenReview: true }))
    check((await readSettings()).reviewPackageOpenReview === true, 'a stored `reviewPackageOpenReview: true` (chosen after the update) is kept')
    fs.writeFileSync(settingsPath(), JSON.stringify({ reviewPackageOpenReview: 'yes' }))
    check((await readSettings()).reviewPackageOpenReview === false, 'only exactly `true` turns open review on')
  } finally {
    db.close()
    for (const d of cleanup) {
      try {
        fs.rmSync(d, { recursive: true, force: true })
      } catch {
        // the temporary userData: Electron may keep a file open until exit
      }
    }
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
    console.log('\nAll review privacy checks passed')
    app.exit(0)
  } catch (error) {
    console.log(log.join('\n'))
    console.error(error)
    app.exit(1)
  }
})
