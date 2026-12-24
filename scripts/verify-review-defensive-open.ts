// Prompt 237 (spec Rev 310 IR-7) - a review package's database is checked defensively before anything of it is read, on SYNTHETIC packages in temporary folders
// (userData is a temporary folder too). Each crafted package is re-hashed in its manifest, so only the database check can catch it:
//   - a trigger, a view, an unknown table, an unknown index, an unknown column, a corrupted page, user_version 0, a journal file beside the database:
//     each is refused with the one plain sentence; no cache folder is left; no library is opened (no session, no view-only state); the recent list is not
//     touched; the package file is unchanged;
//   - a user_version newer than this app: RP-7's own sentence (made by a newer BlotStudio), also before anything is read;
//   - the launch flow refuses a pending cache copy that fails the check (opens nothing, removes the copy);
//   - a normal package and an older one (schema - 1, a table fewer) open as before;
//   - SQLite's DEFENSIVE flag is in force on the check's connection kind: with it, `writable_schema` cannot change sqlite_master (without it, it can).
//   npx tsc -p tsconfig.scripts.json && npx electron out-scripts/scripts/verify-review-defensive-open.js
import { app } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import yauzl from 'yauzl'
import { ZipFile } from 'yazl'
import Database from 'better-sqlite3'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { SCHEMA_VERSION } from '../src/main/db/schema'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { createAnnotation } from '../src/main/db/annotationRepository'
import { createBlankPanel, getPanelWithContents, insertCropIntoCell } from '../src/main/db/figurePanelRepository'
import { createFolder } from '../src/main/db/filesystemRepository'
import { createReviewPackage } from '../src/main/reviewPackage/createPackage'
import { newerPackageMessage, unpackReviewPackage } from '../src/main/reviewPackage/openPackage'
import { checkPackageDatabase, UNSAFE_PACKAGE_MESSAGE } from '../src/main/reviewPackage/packageDbCheck'
import { activeReviewPackage, consumePendingReviewPackage, endReviewSession, openReviewPackageFile, reviewCacheBase } from '../src/main/reviewPackage/reviewSession'
import { isProjectOpen } from '../src/main/project/currentProject'
import { isViewOnly } from '../src/main/viewOnly'
import { readSettings } from '../src/main/settings/appSettings'
import { isLayoutVisible } from '../src/shared/figureLayout'
import type { ExportLayoutRecord } from '../src/shared/passport/passportTypes'
import type { ReviewManifest } from '../src/shared/reviewPackageTypes'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const tmp = (p: string): string => fs.mkdtempSync(path.join(os.tmpdir(), p))
const CELL_W = 100
const fileSha = (p: string): string => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')

function layoutOf(db: Database.Database, panelId: string): ExportLayoutRecord {
  const c = getPanelWithContents(db, panelId)!
  const groups = new Map(c.groups.map((g) => [g.id, g]))
  const rowIndex = new Map(c.rows.map((r, i) => [r.id, i]))
  const crops = c.cells
    .filter((x) => x.content_type === 'crop' && x.frame_height_px !== null && isLayoutVisible(x, groups))
    .map((x) => ({ cellId: x.id, rowIndex: rowIndex.get(x.row_id)!, columnStart: x.column_start, rect: { x: x.column_start * CELL_W, y: rowIndex.get(x.row_id)! * 60, width: CELL_W, height: x.frame_height_px! }, cellWidth: CELL_W, rendered: true, cropOutputPxPerFigureUnit: 3 }))
  return { scale: 3, bleedLeft: 0, bleedTop: 0, widthPx: 900, heightPx: 600, crops, mwLabels: [] }
}

function unzipTo(zipPath: string, dest: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const names: string[] = []
    yauzl.open(zipPath, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(err)
      zip.on('entry', (entry: yauzl.Entry) => {
        if (/\/$/.test(entry.fileName)) return zip.readEntry()
        names.push(entry.fileName)
        const out = path.join(dest, ...entry.fileName.split('/'))
        fs.mkdirSync(path.dirname(out), { recursive: true })
        zip.openReadStream(entry, (e2, stream) => {
          if (e2 || !stream) return reject(e2)
          stream.pipe(fs.createWriteStream(out)).on('close', () => zip.readEntry())
        })
      })
      zip.on('end', () => resolve(names))
      zip.on('error', reject)
      zip.readEntry()
    })
  })
}

function zipDir(dir: string, names: string[], out: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const zip = new ZipFile()
    for (const n of names) zip.addFile(path.join(dir, ...n.split('/')), n)
    zip.end()
    const w = fs.createWriteStream(out)
    w.on('close', () => resolve())
    w.on('error', reject)
    zip.outputStream.pipe(w)
  })
}

// re-hash (or add) one file of an unpacked package in its manifest, so the package is NOT "altered": only the database check can catch the change
function rehash(dir: string, entry: string): void {
  const mp = path.join(dir, 'manifest.json')
  const m = JSON.parse(fs.readFileSync(mp, 'utf8')) as ReviewManifest
  const p = path.join(dir, ...entry.split('/'))
  const f = m.files.find((x) => x.path === entry)
  if (f) {
    f.sha256 = fileSha(p)
    f.sizeBytes = fs.statSync(p).size
  } else m.files.push({ path: entry, sizeBytes: fs.statSync(p).size, sha256: fileSha(p) })
  fs.writeFileSync(mp, JSON.stringify(m, null, 2))
}

async function run(): Promise<void> {
  const userData = tmp('bs-rdo-userdata-')
  app.setPath('userData', userData)
  const root = tmp('bs-rdo-lib-')
  const src = tmp('bs-rdo-src-')
  const work = tmp('bs-rdo-work-')
  const cleanup = [userData, root, src, work]
  const db = openOrCreateProjectDatabase(root)
  try {
    // ---------------- a normal package
    const folder = createFolder(db, null).id
    const tif = path.join(src, 'blot.tif')
    const data = new Uint16Array(48 * 40)
    for (let i = 0; i < data.length; i++) data[i] = 600 + (i % 48) * 80
    await sharp(data, { raw: { width: 48, height: 40, channels: 1 } }).toColourspace('grey16').tiff({ compression: 'none' }).toFile(tif)
    const imp = await commitImport(db, root, [{ path: tif, fileSizeBytes: fs.statSync(tif).size, hash: await sha256Stream(tif), mimeType: 'image/tiff' }], folder)
    const fig = createBlankPanel(db, { parentId: folder, title: 'Figure 1', numLanes: 2, notes: '', tagNames: [] }).id
    const ann = createAnnotation(db, { imageId: imp.imageIds[0], tool: 'rectangle', geometry: { x: 5, y: 5, width: 20, height: 10, rotationDeg: 0 } })
    const c0 = getPanelWithContents(db, fig)!
    const groups0 = new Map(c0.groups.map((g) => [g.id, g]))
    const cell = c0.cells.filter((x) => x.row_id === c0.rows[0].id && x.content_type === 'empty' && isLayoutVisible(x, groups0)).sort((a, b) => a.column_start - b.column_start)[0]
    insertCropIntoCell(db, cell.id, ann.id, CELL_W)
    const png = new Uint8Array(await sharp({ create: { width: 90, height: 60, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } } }).png().toBuffer())
    const pkgPath = path.join(work, 'Paper.blotreview')
    await createReviewPackage(db, root, { filePath: pkgPath, albumId: null, figures: [{ panelId: fig, title: 'Figure 1', png, svg: '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="60"/>', layout: layoutOf(db, fig), failedCropCells: 0, sourceChangedSinceLock: false }], appVersion: '0.2.3' })
    const unz = path.join(work, 'unz')
    const names = await unzipTo(pkgPath, unz)
    const variant = async (name: string, change: (dbFile: string, dir: string) => string[] | void): Promise<string> => {
      const dir = path.join(work, name)
      fs.cpSync(unz, dir, { recursive: true })
      const extra = change(path.join(dir, 'library', 'project.sqlite'), dir) ?? []
      rehash(dir, 'library/project.sqlite')
      for (const e of extra) rehash(dir, e)
      const file = path.join(work, `${name}.blotreview`)
      await zipDir(dir, ['manifest.json', ...names.filter((n) => n !== 'manifest.json'), ...extra], file)
      return file
    }
    const sqlChange = (sql: string, version?: number) => (p: string): void => {
      const d = new Database(p)
      d.exec(sql)
      if (version !== undefined) d.pragma(`user_version = ${version}`)
      d.pragma('journal_mode = DELETE')
      d.close()
    }

    // ---------------- 1. the check on the plain database, case by case
    log.push('1. crafted packages')
    const cases: Array<[string, (p: string, dir: string) => string[] | void]> = [
      ['a trigger', sqlChange('CREATE TRIGGER bs_evil AFTER UPDATE ON filesystem_items BEGIN DELETE FROM images; END')],
      ['a view', sqlChange('CREATE VIEW bs_view AS SELECT * FROM images')],
      ['an unknown table', sqlChange('CREATE TABLE bs_extra (x TEXT)')],
      ['an unknown index', sqlChange('CREATE INDEX bs_extra_idx ON images(mime_type)')],
      ['an unknown column', sqlChange('ALTER TABLE images ADD COLUMN bs_evil TEXT')],
      ['user_version 0', sqlChange('SELECT 1', 0)],
      [
        'a corrupted page',
        (p) => {
          // the root page of the images table (a page every read of the library reaches): its cells overwritten, its 8-byte header kept
          const d = new Database(p, { readonly: true })
          const rootPage = (d.prepare("SELECT rootpage FROM sqlite_master WHERE type = 'table' AND name = 'images'").get() as { rootpage: number }).rootpage
          d.close()
          const bytes = fs.readFileSync(p)
          const pageSize = bytes.readUInt16BE(16) === 1 ? 65536 : bytes.readUInt16BE(16)
          bytes.fill(0xab, (rootPage - 1) * pageSize + 8, rootPage * pageSize)
          fs.writeFileSync(p, bytes)
        }
      ],
      [
        'a journal file beside the database',
        (p) => {
          fs.writeFileSync(`${p}-journal`, Buffer.alloc(512, 7))
          return ['library/project.sqlite-journal']
        }
      ]
    ]
    const settingsBefore = JSON.stringify((await readSettings()).recentLibraries)
    for (const [label, change] of cases) {
      const file = await variant(label.replace(/\W+/g, '-'), change)
      const fileShaBefore = fileSha(file)
      const cacheX = path.join(work, `cache-${label.replace(/\W+/g, '-')}`)
      const msg = await unpackReviewPackage(file, cacheX).then(() => '', (e: Error) => e.message)
      check(msg === UNSAFE_PACKAGE_MESSAGE, `${label}: refused with the plain sentence ("${msg.slice(0, 60)}…")`)
      check(!fs.existsSync(cacheX) || fs.readdirSync(cacheX).length === 0, `${label}: no cache folder left`)
      const opened = await openReviewPackageFile(file)
      check(!opened.ok && opened.reason === UNSAFE_PACKAGE_MESSAGE && !isProjectOpen() && !isViewOnly() && activeReviewPackage() === null, `${label}: Open review package refuses it; no library opened, no view-only state, no session`)
      check(fileSha(file) === fileShaBefore, `${label}: the package file is unchanged`)
      if (isProjectOpen()) await endReviewSession() // a wrongly opened package must not make the next open relaunch the test (a relaunch exits 0)
    }
    check(JSON.stringify((await readSettings()).recentLibraries) === settingsBefore, 'no refused package went on the recent list')
    check(!fs.existsSync(reviewCacheBase()) || fs.readdirSync(reviewCacheBase()).length === 0, 'the review cache holds nothing after the refusals')
    const newer = await variant('newer', sqlChange('SELECT 1', SCHEMA_VERSION + 1))
    const newerMsg = await unpackReviewPackage(newer, path.join(work, 'cache-newer')).then(() => '', (e: Error) => e.message)
    check(newerMsg === newerPackageMessage('0.2.3'), `a newer user_version: RP-7's sentence ("${newerMsg}")`)
    const newerTrigger = await variant('newer-trigger', sqlChange('CREATE TRIGGER bs_evil2 AFTER INSERT ON images BEGIN DELETE FROM images; END', SCHEMA_VERSION + 1))
    const ntMsg = await unpackReviewPackage(newerTrigger, path.join(work, 'cache-nt')).then(() => '', (e: Error) => e.message)
    check(ntMsg === newerPackageMessage('0.2.3'), 'a newer package is refused before its schema is read (the version comes first)')
    // the reason is logged (main-side only, never shown)
    const direct = checkPackageDatabase(path.join(work, 'a-trigger', 'library', 'project.sqlite'))
    check(!direct.ok && direct.kind === 'unsafe' && /trigger "bs_evil"/.test(direct.reason), `the logged reason names what was found (${!direct.ok && direct.kind === 'unsafe' ? direct.reason : ''})`)

    // ---------------- 2. the launch flow re-checks a pending cache copy
    log.push('2. launch')
    const pendingDir = path.join(reviewCacheBase(), 'crafted00000')
    fs.mkdirSync(pendingDir, { recursive: true })
    fs.cpSync(path.join(work, 'a-view'), pendingDir, { recursive: true })
    fs.writeFileSync(path.join(reviewCacheBase(), 'open.json'), JSON.stringify({ name: 'x', fileName: 'x.blotreview', sha256: '0'.repeat(64), altered: [], madeWith: '0.2.3', migratedFromSchema: null, cacheDir: pendingDir, libraryRoot: path.join(pendingDir, 'library') }))
    const consumed = await consumePendingReviewPackage()
    check(!consumed && !isProjectOpen() && !fs.existsSync(pendingDir), 'a pending cache copy that fails the check opens nothing and is removed')

    // ---------------- 3. normal and older packages open as before
    log.push('3. normal packages')
    const ok = await openReviewPackageFile(pkgPath)
    check(ok.ok && isProjectOpen() && isViewOnly() && activeReviewPackage()?.altered.length === 0, 'a normal package opens view-only, 0 differences')
    await endReviewSession()
    const older = await variant('older', sqlChange('DROP TABLE image_replacements', SCHEMA_VERSION - 1))
    const o = await openReviewPackageFile(older)
    check(o.ok && activeReviewPackage()?.migratedFromSchema === SCHEMA_VERSION - 1, `an older package (schema ${SCHEMA_VERSION - 1}, a table fewer) still opens and migrates its cache copy`)
    await endReviewSession()
    const plain = checkPackageDatabase(path.join(unz, 'library', 'project.sqlite'))
    check(plain.ok && plain.schemaVersion === SCHEMA_VERSION, 'the check passes the normal package database')

    // ---------------- 4. the DEFENSIVE flag (better-sqlite3 sets it at open; unsafeMode(false) = on)
    log.push('4. DEFENSIVE')
    const probeFile = path.join(work, 'probe.sqlite')
    fs.copyFileSync(path.join(unz, 'library', 'project.sqlite'), probeFile)
    const probe = new Database(probeFile)
    try {
      probe.unsafeMode(false)
      probe.pragma('writable_schema = ON')
      const refused = (() => {
        try {
          probe.exec("UPDATE sqlite_master SET sql = sql WHERE name = 'images'")
          return false
        } catch {
          return true
        }
      })()
      check(refused, 'DEFENSIVE on: sqlite_master cannot be written even with writable_schema')
      probe.unsafeMode(true)
      probe.pragma('writable_schema = ON') // ignored while DEFENSIVE was on: set again
      const allowed = (() => {
        try {
          probe.exec("UPDATE sqlite_master SET sql = sql WHERE name = 'images'")
          return true
        } catch {
          return false
        }
      })()
      check(allowed, 'DEFENSIVE off (unsafe mode): the same statement runs, so the flag is what stops it')
      probe.pragma('writable_schema = OFF')
      probe.unsafeMode(false)
    } finally {
      probe.close()
    }
  } finally {
    if (isProjectOpen()) await endReviewSession()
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
// the log is written with a callback before the exit, so a piped stdout is flushed first
const finish = (text: string, code: number): void => {
  process.stdout.write(`${text}\n`, () => app.exit(code))
}
void app.whenReady().then(async () => {
  try {
    await run()
    if (failures > 0) return finish(`${log.join('\n')}\n\n${failures} check(s) FAILED`, 1)
    finish(`${log.join('\n')}\n\nAll defensive-open checks passed`, 0)
  } catch (error) {
    finish(`${log.join('\n')}\n${error instanceof Error ? error.stack : String(error)}`, 1)
  }
})
