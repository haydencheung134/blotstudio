// Prompt 167 (spec 10C RP-5 / RP-6 / RP-7 / RP-11) - Open review package, view only, on a SYNTHETIC library in temporary folders (never a user library; the
// app's userData is pointed at a temporary folder first so no real review cache is touched):
//   - the package opens through the normal library path into a cache copy, view-only, with its SHA-256 and no differences;
//   - every write path refuses (table-driven: the repository writers, undo / redo, the plain-statement writers, exports into the cache copy), and the
//     gate list covers every IPC channel whose name says it writes (exceptions listed and explained below);
//   - reading (figures, Gallery, passport facts, a never-measured quantification region) changes no user table of the cache copy;
//   - a tampered package lists its differences (changed / missing / not in the manifest) and still opens; a package without a manifest, a non-zip file and
//     a package from a newer schema are refused; an older one migrates the CACHE copy only (the package file's SHA-256 unchanged);
//   - the launch flow opens a pending package once and sweeps every other cache folder; closing deletes the cache copy;
//   - Explore display (the renderer's in-memory store): explored values on top of the author's, back to the author's value = no longer explored, clear;
//   - the author's library is byte-identical at the end.
//   npx tsc -p tsconfig.scripts.json && npx electron out-scripts/scripts/verify-review-open.js
import { app, ipcMain } from 'electron'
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
import { createBlankPanel, getPanelWithContents, insertCropIntoCell, updateCellText } from '../src/main/db/figurePanelRepository'
import { archiveItem, createFolder, renameItem } from '../src/main/db/filesystemRepository'
import { createGalleryAlbum, deleteGalleryAlbum, listGalleryAlbums, listGalleryFigures, recordFigureViewed, renameGalleryAlbum, reorderGalleryAlbums, setFigureStarred } from '../src/main/db/galleryRepository'
import { createQuantRegion, getQuantResults } from '../src/main/db/quantificationRepository'
import { createMwMark } from '../src/main/db/mwMarkRepository'
import { updateChannelAdjustments, updateChannelColor } from '../src/main/db/imageSetRepository'
import { dismissDisplayMigrationNotice } from '../src/main/db/displayMigration'
import { redo, undo } from '../src/main/db/mutate'
import { collectFigureFacts } from '../src/main/passport/collectFacts'
import { createReviewPackage } from '../src/main/reviewPackage/createPackage'
import { NOT_A_REVIEW_PACKAGE, newerPackageMessage, unpackReviewPackage } from '../src/main/reviewPackage/openPackage'
import { activeReviewPackage, consumePendingReviewPackage, endReviewSession, openReviewPackageFile, reviewCacheBase } from '../src/main/reviewPackage/reviewSession'
import { getProjectDb, getProjectRoot, isProjectOpen } from '../src/main/project/currentProject'
import { assertOutsideProtected, isViewOnly, ViewOnlyError } from '../src/main/viewOnly'
import { installViewOnlyGate, VIEW_ONLY_REFUSED, VIEW_ONLY_SKIPPED } from '../src/main/ipc/viewOnlyGate'
import { clearExplore, exploreImage, exploredFields, isExploring, subscribeExplore, withExplore } from '../src/renderer/src/state/exploreDisplay'
import { isLayoutVisible } from '../src/shared/figureLayout'
import { serializeAlbumQuery, parseAlbumQuery } from '../src/shared/galleryOperators'
import type { ExportLayoutRecord } from '../src/shared/passport/passportTypes'
import type { ReviewManifest } from '../src/shared/reviewPackageTypes'
import type { ImageRow } from '../src/shared/imageTypes'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const tmp = (p: string): string => fs.mkdtempSync(path.join(os.tmpdir(), p))
const CELL_W = 100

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
const sameBytes = (a: Map<string, string>, b: Map<string, string>): boolean => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v)
const fileSha = (p: string): string => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')

// every user table of a library, as one checksum per table (rowid order)
function tableChecksums(db: Database.Database): Map<string, string> {
  const out = new Map<string, string>()
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>
  for (const { name } of tables) out.set(name, crypto.createHash('sha256').update(JSON.stringify(db.prepare(`SELECT * FROM "${name}"`).all())).digest('hex'))
  return out
}
const changedTables = (a: Map<string, string>, b: Map<string, string>): string[] => [...new Set([...a.keys(), ...b.keys()])].filter((k) => a.get(k) !== b.get(k))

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

// a zip of `dir`'s files, in `names` order (forward-slash entry names)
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

// re-hash one file of an unpacked package in its manifest (so the package is "unaltered" apart from what a case changes on purpose)
function rehash(dir: string, entry: string): void {
  const mp = path.join(dir, 'manifest.json')
  const m = JSON.parse(fs.readFileSync(mp, 'utf8')) as ReviewManifest
  const f = m.files.find((x) => x.path === entry)!
  const p = path.join(dir, ...entry.split('/'))
  f.sha256 = fileSha(p)
  f.sizeBytes = fs.statSync(p).size
  fs.writeFileSync(mp, JSON.stringify(m, null, 2))
}

async function refusedWith(fn: () => unknown): Promise<string> {
  try {
    await fn()
    return ''
  } catch (e) {
    return e instanceof ViewOnlyError ? 'ViewOnlyError' : `${(e as Error).name}: ${(e as Error).message}`
  }
}

async function run(): Promise<void> {
  const userData = tmp('bs-ro-userdata-')
  app.setPath('userData', userData) // the review cache lives under userData: a temporary one, never the real app's
  const root = tmp('bs-ro-lib-')
  const src = tmp('bs-ro-src-')
  const out = tmp('bs-ro-out-')
  const work = tmp('bs-ro-work-')
  const cleanup = [userData, root, src, out, work]
  const db = openOrCreateProjectDatabase(root)
  try {
    // ---------------- the author's library + its package
    const blots = createFolder(db, null).id
    renameItem(db, blots, 'Blots')
    const tif = path.join(src, 'blot.tif')
    const data = new Uint16Array(48 * 40)
    for (let i = 0; i < data.length; i++) data[i] = 600 + (i % 48) * 80 + Math.floor(i / 48) * 25
    await sharp(data, { raw: { width: 48, height: 40, channels: 1 } }).toColourspace('grey16').tiff({ compression: 'none' }).toFile(tif)
    const imp = await commitImport(db, root, [{ path: tif, fileSizeBytes: fs.statSync(tif).size, hash: await sha256Stream(tif), mimeType: 'image/tiff' }], blots)
    const imageId = imp.imageIds[0]
    const fig = createBlankPanel(db, { parentId: blots, title: 'Figure 1', numLanes: 2, notes: '', tagNames: [] }).id
    const ann = createAnnotation(db, { imageId, tool: 'rectangle', geometry: { x: 5, y: 5, width: 20, height: 10, rotationDeg: 0 } })
    const c0 = getPanelWithContents(db, fig)!
    const groups0 = new Map(c0.groups.map((g) => [g.id, g]))
    const cropCell = c0.cells.filter((x) => x.row_id === c0.rows[0].id && x.content_type === 'empty' && isLayoutVisible(x, groups0)).sort((a, b) => a.column_start - b.column_start)[0]
    insertCropIntoCell(db, cropCell.id, ann.id, CELL_W)
    createQuantRegion(db, { imageId, role: 'signal', tool: 'rectangle', geometry: { x: 4, y: 4, width: 20, height: 12, rotationDeg: 0 } })
    const album = createGalleryAlbum(db, 'Paper', serializeAlbumQuery({ ...parseAlbumQuery('{}'), text: 'Figure 1' }))!
    const png = new Uint8Array(await sharp({ create: { width: 90, height: 60, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } } }).png().toBuffer())
    const pkgPath = path.join(out, 'Paper.blotreview')
    await createReviewPackage(db, root, { filePath: pkgPath, albumId: album.id, figures: [{ panelId: fig, title: 'Figure 1', png, svg: '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="60"/>', layout: layoutOf(db, fig), failedCropCells: 0, sourceChangedSinceLock: false }], appVersion: '0.2.2' })
    const pkgSha = await sha256Stream(pkgPath)
    const authorBefore = folderBytes(root)
    const authorChanges = (db.prepare('SELECT total_changes() AS n').get() as { n: number }).n

    // ---------------- 1. open (no library open yet: in-process, as the launch-time chooser does)
    log.push('1. open')
    const opened = await openReviewPackageFile(pkgPath)
    const session = activeReviewPackage()
    check(opened.ok && isProjectOpen() && isViewOnly(), 'the package opens through the normal library path, view-only')
    check(session !== null && session.name === 'Paper' && session.sha256 === pkgSha && session.altered.length === 0 && session.migratedFromSchema === null && session.madeWith === '0.2.2', `session: "${session?.name}", SHA-256 ${session?.sha256.slice(0, 12)}…, 0 differences, made with ${session?.madeWith}`)
    const cacheRoot = getProjectRoot()
    const cacheDir = path.dirname(cacheRoot)
    check(path.relative(reviewCacheBase(), cacheRoot).split(path.sep)[0] === pkgSha.slice(0, 12) && path.basename(cacheRoot) === 'library', `opened from the cache copy <userData>/review-packages/${pkgSha.slice(0, 12)}/library`)
    const pdb = getProjectDb()
    const pImage = (pdb.prepare('SELECT id FROM images').get() as { id: string }).id
    const pFolder = (pdb.prepare("SELECT id FROM filesystem_items WHERE type = 'folder'").get() as { id: string }).id
    const pFig = (pdb.prepare('SELECT id FROM figure_panels').get() as { id: string }).id
    const pCell = (pdb.prepare("SELECT id FROM figure_cells WHERE content_type = 'crop'").get() as { id: string }).id
    const pAlbum = listGalleryAlbums(pdb)[0]?.id ?? 'none'
    // a never-measured region (its cached value emptied BEFORE the snapshot, test-only, with a plain statement): reading it must not fill it in
    rawExec(pdb, "UPDATE quantification_regions SET raw_integrated_density = NULL, pixel_count = NULL, mean_per_pixel = NULL, results_stale = 1")
    const before = tableChecksums(pdb)
    const changesBefore = (pdb.prepare('SELECT total_changes() AS n').get() as { n: number }).n

    // ---------------- 2. reading changes no user table
    log.push('2. reading')
    const figs = listGalleryFigures(pdb)
    const contents = getPanelWithContents(pdb, pFig)
    const facts = await collectFigureFacts(pdb, cacheRoot, pFig, { layout: layoutOf(pdb, pFig), hashCrops: true })
    const results = await getQuantResults(pdb, cacheRoot, pImage)
    check(figs.length === 1 && contents !== null && facts.cells.length > 0, `Gallery (${figs.length} figure), the figure and its passport facts read`)
    check(results.length === 1 && typeof results[0].rawIntegratedDensity === 'number' && (results[0].rawIntegratedDensity ?? 0) > 0, `a never-measured region is measured in memory (${results[0]?.rawIntegratedDensity})`)
    const afterReads = tableChecksums(pdb)
    check(changedTables(before, afterReads).length === 0, `no user table changed by reading (changed: ${changedTables(before, afterReads).join(', ') || 'none'})`)
    check((pdb.prepare('SELECT raw_integrated_density AS v FROM quantification_regions').get() as { v: number | null }).v === null, "the region's cached value stays empty in the cache copy")

    // ---------------- 3. every write path refuses
    log.push('3. write paths refuse')
    const geometry = { x: 1, y: 1, width: 5, height: 5, rotationDeg: 0 }
    const writes: Array<[string, () => unknown]> = [
      ['createFolder (mutate)', () => createFolder(pdb, null)],
      ['renameItem', () => renameItem(pdb, pFolder, 'x')],
      ['archiveItem', () => archiveItem(pdb, pImage)],
      ['createAnnotation', () => createAnnotation(pdb, { imageId: pImage, tool: 'rectangle', geometry })],
      ['createBlankPanel', () => createBlankPanel(pdb, { parentId: null, title: 'x', numLanes: 1, notes: '', tagNames: [] })],
      ['updateCellText', () => updateCellText(pdb, pCell, 'x', '[]')],
      ['createQuantRegion', () => createQuantRegion(pdb, { imageId: pImage, role: 'signal', tool: 'rectangle', geometry })],
      ['createMwMark', () => createMwMark(pdb, { imageId: pImage, position: { x: 1, y: 1 } })],
      ['updateChannelAdjustments (display)', () => updateChannelAdjustments(pdb, [pImage], { inverted: 1 })],
      ['updateChannelColor (tint)', () => updateChannelColor(pdb, pImage, '#ff0000')],
      ['undo', () => undo(pdb)],
      ['redo', () => redo(pdb)],
      ['setFigureStarred (plain statement)', () => setFigureStarred(pdb, pFig, true)],
      ['recordFigureViewed (plain statement)', () => recordFigureViewed(pdb, pFig)],
      ['createGalleryAlbum (plain statement)', () => createGalleryAlbum(pdb, 'x', '{}')],
      ['renameGalleryAlbum (plain statement)', () => renameGalleryAlbum(pdb, pAlbum, 'x')],
      ['deleteGalleryAlbum (plain statement)', () => deleteGalleryAlbum(pdb, pAlbum)],
      ['reorderGalleryAlbums (plain statement)', () => reorderGalleryAlbums(pdb, [pAlbum])],
      ['dismissDisplayMigrationNotice (plain statement)', () => dismissDisplayMigrationNotice(pdb, pImage)],
      ['commitImport', () => commitImport(pdb, cacheRoot, [{ path: tif, fileSizeBytes: fs.statSync(tif).size, hash: 'x', mimeType: 'image/tiff' }], null)],
      ['an export into the cache copy', () => assertOutsideProtected(path.join(cacheRoot, 'figure.png'))]
    ]
    for (const [label, fn] of writes) {
      const r = await refusedWith(fn)
      check(r === 'ViewOnlyError', `${label}: ${r || 'NOT refused'}`)
    }
    check((await refusedWith(() => assertOutsideProtected(path.join(out, 'figure.png')))) === '', 'an export outside the package is allowed')
    const afterWrites = tableChecksums(pdb)
    const changesAfter = (pdb.prepare('SELECT total_changes() AS n').get() as { n: number }).n
    check(changedTables(before, afterWrites).length === 0 && changesAfter === changesBefore, `after every refused write: no user table changed, total_changes ${changesBefore} -> ${changesAfter}`)

    // the IPC gate: every listed channel exists, and every channel whose name says it writes is listed (or is a known, explained exception)
    const srcMain = path.resolve(__dirname, '../../src/main')
    const registered = new Set<string>()
    const walk = (d: string): void => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name)
        if (e.isDirectory()) walk(p)
        else if (p.endsWith('.ts')) for (const m of fs.readFileSync(p, 'utf8').matchAll(/ipcMain\.handle\(\s*'([^']+)'/g)) registered.add(m[1])
      }
    }
    walk(srcMain)
    const listed = [...Object.keys(VIEW_ONLY_REFUSED), ...Object.keys(VIEW_ONLY_SKIPPED)]
    const unregistered = listed.filter((c) => !registered.has(c))
    check(registered.size > 150 && unregistered.length === 0, `every gated channel is registered (${registered.size} channels found; missing: ${unregistered.join(', ') || 'none'})`)
    const EXCEPTIONS: Record<string, string> = {
      'export:writeBinaryFile': 'a file the user picked; refused inside the package folder (assertOutsideProtected)',
      'export:writeTextFile': 'as above',
      'passport:writeFigureFile': 'as above',
      'passport:writeFigureInLibrary': 'as above (assertOutsideProtected on the library root)',
      'passport:writeFigureInFolder': 'as above',
      'passport:saveOfflineVerifier': 'the offline verifier page, written to a file the user picked; refused inside the package folder (assertOutsideProtected) (Prompt 243)',
      'passport:writeForCopy': 'the library copy of a Copy\'s passport (Prompt 239, IR-8); in a package it writes nothing (assertOutsideProtected on the library root -> off)',
      'gallery:writeFileInFolder': 'as above',
      'passport:writeFigurePdf': 'a PDF file the user picked, or the library Exports folder; refused inside the package folder (assertOutsideProtected) (Prompt 269)',
      'storage:writeFigureFolder': 'the library Figures folder (FF-1); in a package it writes nothing (libraryFilesBlocked: view only -> skipped) (Prompt 272)',
      'storage:restoredFigures': 'the Figures folder after a Recycle Bin restore (FF-1); in a package it returns nothing and writes nothing (Prompt 272)',
      'share:create': 'a share folder (and its .zip) in a folder the user picked, never the library; refused in a package (isViewOnly) and while paused (Prompt 273, SH-1)',
      'gallery:saveMeta': 'a derived Gallery cache file, inside the cache copy',
      'gallery:saveRendition': 'a derived Gallery rendition, inside the cache copy',
      'storage:clearCaches': 'derived caches of the open library (the cache copy)',
      'fileNav:importExtensions': 'app settings',
      'fileNav:writeSettings': 'app settings',
      'theme:apply': 'app settings',
      'library:createLibrary': 'a NEW library elsewhere (the app relaunches into it)',
      'library:removeRecentLibrary': 'app settings (the recent list)',
      'library:splitDetails': 'read-only: the split report of the held or open library; returns null in a package (Prompt 245, SD-2)',
      'history:setActiveFigurePanel': 'in memory only',
      'autoRelease:setBusy': 'in memory only: the renderer says a long job is running, so auto-release waits (setRendererBusy sets a flag); writes nothing to the library',
      'antibodyCatalogue:import': 'app data folder file (the user\'s own antibody list); never the open library (Prompt 191)',
      'antibodyCatalogue:clear': 'as above',
      'images:locks': 'read-only: which locked figures freeze this image (Prompt 178)',
      'ai:add': 'Claude Desktop\'s own config file (Add to Claude Desktop); never the open library (Prompt 231)',
      'ai:addTo': 'an AI app\'s own config file (Claude Desktop / Codex / Copilot / Cursor / Gemini); never the open library (Prompt 235)',
      'ai:saveFigurePicture': 'a figure picture in the app data folder, never the library; in a package it writes nothing (picturesOn() is false while view-only -> off) (Prompt 234)',
      'signing:create': 'the signing key store in <userData>/signing and the app settings file; never the open library (Prompt 298, OB-S1)',
      'signing:delete': 'the signing key store in <userData>/signing; never the open library (Prompt 298, OB-S1)',
      'signing:setSignExports': 'the app settings file (Sign everything I export); never the open library (Prompt 298, OB-S3)',
      'signing:importBackup': 'the signing key store in <userData>/signing, from the backup the user picked; never the open library (Prompt 298, OB-S1)',
      'openblot:writePackage': 'an Open Blot package the user picked (refused inside the package folder by assertOutsideProtected at pick time) and app settings (Creators, Licence); never the open library (Prompt 300, OB-D1)',
      'openblot:writeInteractive': 'an interactive figure HTML file the user picked (refused inside the package folder, as above); never the open library (Prompt 300, OB-D4)'
    }
    const verb = /:(create|update|delete|set|rename|move|archive|restore|commit|insert|apply|reorder|remove|add|paste|replace|merge|split|lock|unlock|fill|clear|duplicate|ungroup|swap|bind|unbind|attach|detach|relink|refresh|align|draw|handleDrop|save|write|dismiss|record|toggle|reset|import|link|unlink|mark)/i
    const missing = [...registered].filter((c) => verb.test(c) && !listed.includes(c) && !(c in EXCEPTIONS) && !c.startsWith('reviewPackage:'))
    check(missing.length === 0, `every channel whose name says it writes is gated or an explained exception (unexplained: ${missing.join(', ') || 'none'})`)

    // the gate wrapper itself: handlers registered after it is installed (captured through a stub, no window needed)
    const captured = new Map<string, (...args: unknown[]) => unknown>()
    const realHandle = ipcMain.handle
    ipcMain.handle = ((channel: string, listener: (...args: unknown[]) => unknown) => void captured.set(channel, listener)) as typeof ipcMain.handle
    installViewOnlyGate()
    let ran = 0
    // every refused and skipped channel, plus one read, registered with a counting stand-in handler THROUGH the gate
    for (const c of [...Object.keys(VIEW_ONLY_REFUSED), ...Object.keys(VIEW_ONLY_SKIPPED), 'gallery:list']) ipcMain.handle(c, () => ++ran)
    ipcMain.handle = realHandle
    const call = async (c: string): Promise<string> => {
      try {
        return String(await captured.get(c)!({}))
      } catch (e) {
        return e instanceof ViewOnlyError ? 'ViewOnlyError' : String(e)
      }
    }
    const notRefused: string[] = []
    for (const c of Object.keys(VIEW_ONLY_REFUSED)) if ((await call(c)) !== 'ViewOnlyError') notRefused.push(c)
    check(notRefused.length === 0 && ran === 0, `gate: all ${Object.keys(VIEW_ONLY_REFUSED).length} write channels throw ViewOnlyError before their handler runs (not refused: ${notRefused.join(', ') || 'none'}; handlers run: ${ran})`)
    const skipped = await Promise.all(Object.keys(VIEW_ONLY_SKIPPED).map((c) => call(c)))
    check(skipped.every((r) => r === 'undefined') && ran === 0, `gate: the ${skipped.length} look-side-effect channels return nothing without running`)
    check((await call('gallery:list')) === '1' && ran === 1, 'gate: a read channel runs normally')

    // ---------------- 4. close: the cache copy is deleted
    log.push('4. close')
    await endReviewSession()
    check(!fs.existsSync(cacheDir) && !isViewOnly() && !isProjectOpen() && activeReviewPackage() === null, 'closing deletes the cache copy and ends view-only')
    check((await sha256Stream(pkgPath)) === pkgSha, 'the package file is unchanged')

    // ---------------- 5. a tampered package: differences listed, still opens
    log.push('5. altered')
    const unz = path.join(work, 'unz')
    const names = await unzipTo(pkgPath, unz)
    const variant = async (name: string, change: (dir: string, list: string[]) => string[]): Promise<string> => {
      const dir = path.join(work, name)
      fs.cpSync(unz, dir, { recursive: true })
      const list = change(dir, [...names])
      const file = path.join(work, `${name}.blotreview`)
      await zipDir(dir, list, file)
      return file
    }
    const readme = names.find((n) => n.endsWith('README.txt'))!
    const sources = names.find((n) => n.endsWith('SOURCES.txt'))!
    const tampered = await variant('tampered', (dir, list) => {
      const rp = path.join(dir, ...readme.split('/'))
      const bytes = fs.readFileSync(rp)
      bytes[0] ^= 0x01 // ONE changed byte, same size
      fs.writeFileSync(rp, bytes)
      fs.rmSync(path.join(dir, ...sources.split('/')))
      fs.writeFileSync(path.join(dir, 'extra.txt'), 'not packed by BlotStudio')
      return [...list.filter((n) => n !== sources), 'extra.txt']
    })
    const t = await unpackReviewPackage(tampered, path.join(work, 'cacheT'))
    check(t.altered.length === 3 && t.altered.includes(readme) && t.altered.includes(`${sources} (missing)`) && t.altered.includes('extra.txt (not in the manifest)'), `3 differences listed: ${t.altered.join(' | ')}`)
    check(fs.existsSync(path.join(t.libraryRoot, 'project.sqlite')), 'an altered package is still unpacked (viewable)')

    // ---------------- 6. refused packages
    log.push('6. refused')
    const noManifest = await variant('nomanifest', (dir, list) => {
      fs.rmSync(path.join(dir, 'manifest.json'))
      return list.filter((n) => n !== 'manifest.json')
    })
    const cacheR = path.join(work, 'cacheR')
    check((await unpackReviewPackage(noManifest, cacheR).then(() => '', (e: Error) => e.message)) === NOT_A_REVIEW_PACKAGE, `no manifest: "${NOT_A_REVIEW_PACKAGE}"`)
    const notZip = path.join(work, 'notzip.blotreview')
    fs.writeFileSync(notZip, 'plain text, not a zip')
    check((await unpackReviewPackage(notZip, cacheR).then(() => '', (e: Error) => e.message)) === NOT_A_REVIEW_PACKAGE, 'a file that is not a zip: refused the same way')
    const newer = await variant('newer', (dir, list) => {
      const p = path.join(dir, 'library', 'project.sqlite')
      const d = new Database(p)
      d.pragma(`user_version = ${SCHEMA_VERSION + 1}`)
      d.close()
      rehash(dir, 'library/project.sqlite')
      return list
    })
    const newerMsg = await unpackReviewPackage(newer, cacheR).then(() => '', (e: Error) => e.message)
    check(newerMsg === newerPackageMessage('0.2.2'), `newer schema: "${newerMsg}"`)
    check(!fs.existsSync(cacheR) || fs.readdirSync(cacheR).length === 0, 'a refused package leaves no cache folder')

    // ---------------- 7. an older package migrates the cache copy only
    log.push('7. older')
    const older = await variant('older', (dir, list) => {
      const p = path.join(dir, 'library', 'project.sqlite')
      const d = new Database(p)
      d.exec('DROP TABLE image_replacements')
      d.pragma(`user_version = ${SCHEMA_VERSION - 1}`)
      d.pragma('journal_mode = DELETE')
      d.close()
      rehash(dir, 'library/project.sqlite')
      return list
    })
    const olderSha = await sha256Stream(older)
    const o = await openReviewPackageFile(older)
    const os2 = activeReviewPackage()
    const odb = getProjectDb()
    check(o.ok && os2?.migratedFromSchema === SCHEMA_VERSION - 1 && os2.altered.length === 0, `schema ${SCHEMA_VERSION - 1} package opens (migratedFromSchema ${os2?.migratedFromSchema}, 0 differences)`)
    check(Number(odb.pragma('user_version', { simple: true })) === SCHEMA_VERSION && odb.prepare("SELECT name FROM sqlite_master WHERE name = 'image_replacements'").get() !== undefined, `the cache copy was migrated to schema ${SCHEMA_VERSION}`)
    check((await sha256Stream(older)) === olderSha, 'the older package FILE is unchanged (same SHA-256)')
    await endReviewSession()

    // ---------------- 8. the launch flow: a pending package opens once; every other cache folder is swept
    log.push('8. launch')
    const u = await unpackReviewPackage(pkgPath, reviewCacheBase())
    const stale = path.join(reviewCacheBase(), 'stale0000000')
    fs.mkdirSync(stale, { recursive: true })
    fs.writeFileSync(path.join(reviewCacheBase(), 'open.json'), JSON.stringify({ name: u.name, fileName: 'Paper.blotreview', sha256: u.sha256, altered: u.altered, madeWith: '0.2.2', migratedFromSchema: null, cacheDir: u.cacheDir, libraryRoot: u.libraryRoot }))
    const consumed = await consumePendingReviewPackage()
    check(consumed && isViewOnly() && activeReviewPackage()?.sha256 === pkgSha && !fs.existsSync(stale) && fs.existsSync(u.cacheDir) && !fs.existsSync(path.join(reviewCacheBase(), 'open.json')), 'the pending package opens view-only; the stale cache folder is swept; open.json is consumed')
    await endReviewSession()
    check(!(await consumePendingReviewPackage()) && !isProjectOpen(), 'the next launch opens nothing (the package was for one run)')

    // ---------------- 9. Explore display (renderer store, in memory)
    log.push('9. explore')
    const author = { id: 'img1', display_min: 100, display_max: 4000, display_gamma: 1, inverted: 0, channel_color: '#00ff00', channel_tint_off: 0 } as unknown as ImageRow
    let notified = 0
    const unsubscribe = subscribeExplore(() => notified++)
    exploreImage(author, { display_min: 300, display_max: 2000 })
    check(withExplore(author).display_min === 300 && withExplore(author).display_max === 2000 && author.display_min === 100 && isExploring(), 'explored values sit on top of the author row (the row itself untouched)')
    exploreImage(author, { display_min: 100 })
    check(exploredFields('img1').join() === 'display_max', 'a field set back to the author value is no longer explored')
    exploreImage(author, { channel_color: '#ff00ff', channel_tint_off: 0 })
    check(exploredFields('img1').sort().join() === 'channel_color,display_max', 'a temporary tint: only the colour differs (Original stays as the author had it)')
    exploreImage({ ...author, id: 'img2' }, { inverted: 1 })
    clearExplore()
    check(!isExploring() && withExplore(author).display_max === 4000 && exploredFields('img2').length === 0, "Back to author's display clears every image")
    check(notified === 5, `listeners notified on each change (${notified})`)
    unsubscribe()

    // ---------------- the author's library
    check(sameBytes(authorBefore, folderBytes(root)) && (db.prepare('SELECT total_changes() AS n').get() as { n: number }).n === authorChanges, "the author's library is byte-identical and has no new change")
  } finally {
    if (isProjectOpen()) await endReviewSession()
    db.close()
    for (const d of cleanup) {
      try {
        fs.rmSync(d, { recursive: true, force: true })
      } catch {
        // the temporary userData: Electron keeps its Local Storage open until exit (left in the temp folder)
      }
    }
  }
}

// a test-only plain statement on the cache copy BEFORE the snapshot (view-only guards sit in the repository functions, not in SQLite)
function rawExec(db: Database.Database, sql: string): void {
  db.exec(sql)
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
    console.log('\nAll review-package open checks passed')
    app.exit(0)
  } catch (error) {
    console.log(log.join('\n'))
    console.error(error)
    app.exit(1)
  }
})
