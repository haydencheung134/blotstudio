// Prompt 242 (spec Rev 312 Q-2) - a review package whose figures use RAW scanner sources (a Typhoon `.gel` and a Bio-Rad `.scn` from the real corpus, COPIED into a
// temp library; the corpus is only read) is not changed by opening and using it, in the REAL built app:
//   1. this process: a synthetic library in a temp folder with the two raw files imported through the format path, one figure per source, a review package made by
//      the app's own createReviewPackage; the package unpacked as `Open review package` does, and the unpacked folder hashed file by file;
//   2. the real app opens it view-only: each figure shown in My Figures; on each source what the image view and Explore display ask main for (the native pixels,
//      the statistics, the tone-mapped picture with explored numbers, the preview and display pictures); `Finish ▾ > Re-draw and compare` run to the end;
//   3. the package file's bytes, and every file of the unpacked folder (database included), are as before; the caches the app built are in `<copy>.caches/`,
//      OUTSIDE the unpacked folder (they used to go into its `assets/`).
// Skips LOUDLY (as biorad-scn-db does) when the corpus is absent. Needs `npm run build` first.
//   npm run verify -- --lane 242 --only review-raw-sources --timeout 300
import { app } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import Database from 'better-sqlite3'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createAnnotation } from '../src/main/db/annotationRepository'
import { createBlankPanel, getPanelWithContents, insertCropIntoCell } from '../src/main/db/figurePanelRepository'
import { commitFormatFile } from '../src/main/import/formatAcquisition'
import { getImage } from '../src/main/db/imageRepository'
import { createReviewPackage } from '../src/main/reviewPackage/createPackage'
import { unpackReviewPackage } from '../src/main/reviewPackage/openPackage'
import { isLayoutVisible } from '../src/shared/figureLayout'
import type { ExportLayoutRecord } from '../src/shared/passport/passportTypes'
import { buildProblem, launchRealApp, prepareRealApp } from './helpers/realApp'

const GEL = path.join(process.cwd(), 'Raw file examples', 'typhoon', 'gel-zenodo-17516010', 'FIG S3_TRIAL 2.gel')
const SCN = path.join(process.cwd(), 'Raw file examples', 'bio-rad', 'scn', 'zenodo-13882568-chemidoc-mp', 'exposure-series', 'Fig. 1C iN lysoIP endoIP_FT_LAMP1 RAB5 FLAG CoxIV_120.000s.scn')

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-242-raw-'))
const userData = path.join(root, 'ud')
prepareRealApp(userData)

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const sha = (p: string): string => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')

function hashTree(dir: string): Map<string, string> {
  const out = new Map<string, string>()
  const walk = (d: string): void => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p)
      else out.set(path.relative(dir, p).split(path.sep).join('/'), sha(p))
    }
  }
  if (fs.existsSync(dir)) walk(dir)
  return out
}
function treeDifferences(a: Map<string, string>, b: Map<string, string>): string[] {
  const diffs: string[] = []
  for (const [k, v] of a) if (b.get(k) !== v) diffs.push(b.has(k) ? `${k} changed` : `${k} gone`)
  for (const k of b.keys()) if (!a.has(k)) diffs.push(`${k} added`)
  return diffs
}

// what changed inside the database, when its bytes did: each table's rows, and the header fields SQLite keeps
function dbFacts(dbPath: string): Map<string, string> {
  const db = new Database(dbPath, { readonly: true, fileMustExist: true })
  try {
    const out = new Map<string, string>()
    for (const t of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{ name: string }>) {
      out.set(`table ${t.name}`, crypto.createHash('sha256').update(JSON.stringify(db.prepare(`SELECT * FROM "${t.name}"`).all())).digest('hex'))
    }
    for (const p of ['user_version', 'schema_version', 'journal_mode', 'page_count', 'freelist_count', 'auto_vacuum']) out.set(`pragma ${p}`, JSON.stringify(db.pragma(p)))
    const head = fs.readFileSync(dbPath).subarray(0, 100)
    out.set('header 18-19 (WAL)', head.subarray(18, 20).toString('hex'))
    out.set('header 24-27 (change counter)', head.subarray(24, 28).toString('hex'))
    out.set('header 92-99 (version-valid-for, sqlite version)', head.subarray(92, 100).toString('hex'))
    return out
  } finally {
    db.close()
  }
}

const CELL_W = 100
function layoutOf(db: Database.Database, panelId: string): ExportLayoutRecord {
  const c = getPanelWithContents(db, panelId)!
  const groups = new Map(c.groups.map((g) => [g.id, g]))
  const rowIndex = new Map(c.rows.map((r, i) => [r.id, i]))
  const crops = c.cells
    .filter((x) => x.content_type === 'crop' && x.frame_height_px !== null && isLayoutVisible(x, groups))
    .map((x) => ({ cellId: x.id, rowIndex: rowIndex.get(x.row_id)!, columnStart: x.column_start, rect: { x: x.column_start * CELL_W, y: rowIndex.get(x.row_id)! * 60, width: CELL_W, height: x.frame_height_px! }, cellWidth: CELL_W, rendered: true }))
  return { scale: 3, bleedLeft: 0, bleedTop: 0, widthPx: 900, heightPx: 600, crops, mwLabels: [] }
}

// one figure with one crop of the image (the middle half of it)
function figureOf(db: Database.Database, title: string, imageId: string): string {
  const image = getImage(db, imageId)!
  const w = image.pixel_width || 400
  const h = image.pixel_height || 300
  const crop = createAnnotation(db, { imageId, tool: 'rectangle', geometry: { x: Math.round(w * 0.25), y: Math.round(h * 0.3), width: Math.round(w * 0.5), height: Math.round(h * 0.3), rotationDeg: 0 } }).id
  const panel = createBlankPanel(db, { parentId: null, title, numLanes: 3, notes: '', tagNames: [] }).id
  const cell = db.prepare('SELECT fc.id FROM figure_cells fc JOIN figure_rows fr ON fr.id = fc.row_id WHERE fr.panel_id = ? AND fc.column_start = 1 ORDER BY fr.row_order LIMIT 1').get(panel) as { id: string }
  const widths = JSON.parse((db.prepare('SELECT column_widths_json FROM figure_panels WHERE id = ?').get(panel) as { column_widths_json: string }).column_widths_json) as number[]
  insertCropIntoCell(db, cell.id, crop, widths[1])
  return panel
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  // ---------------------------------------------------------------- 1. the library and the package (the corpus is only read: copied first)
  const src = path.join(root, 'src')
  const library = path.join(root, 'Raw library')
  fs.mkdirSync(src, { recursive: true })
  const gel = path.join(src, path.basename(GEL))
  const scn = path.join(src, path.basename(SCN))
  fs.copyFileSync(GEL, gel)
  fs.copyFileSync(SCN, scn)
  const corpusBefore = [sha(GEL), sha(SCN)]
  const packagePath = path.join(root, 'made', 'Raw paper.blotreview')
  fs.mkdirSync(path.dirname(packagePath), { recursive: true })
  const db = openOrCreateProjectDatabase(library)
  const imageIds: string[] = []
  try {
    for (const file of [gel, scn]) {
      const committed = await commitFormatFile(db, library, file, { scanAreas: [{ channels: [{ include: true, duplicate: 'use-existing' }] }] }, null, true)
      check(committed.ok && committed.createdImageIds.length === 1, `${path.extname(file)} imported through the format path (${committed.ok ? getImage(db, committed.createdImageIds[0])?.mime_type : committed.error})`)
      if (!committed.ok) return
      imageIds.push(committed.createdImageIds[0])
    }
    const figures = [figureOf(db, 'Figure 1 - Typhoon gel', imageIds[0]), figureOf(db, 'Figure 2 - Bio-Rad scn', imageIds[1])]
    const png = new Uint8Array(await sharp({ create: { width: 90, height: 60, channels: 3, background: '#ffffff' } }).png().toBuffer())
    // the package's figure PNGs are stubs (the review view renders from the database): `Re-draw and compare` then reports the sizes as different, which is expected here
    await createReviewPackage(db, library, {
      filePath: packagePath,
      albumId: null,
      figures: figures.map((panelId, i) => ({ panelId, title: i === 0 ? 'Figure 1 - Typhoon gel' : 'Figure 2 - Bio-Rad scn', png, svg: '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="60"/>', layout: layoutOf(db, panelId), failedCropCells: 0, sourceChangedSinceLock: false })),
      appVersion: '0.3.0'
    })
  } finally {
    db.close()
  }
  check(fs.existsSync(packagePath), 'the review package was made')
  const packageSha = sha(packagePath)

  const cacheBase = path.join(userData, 'review-packages')
  fs.mkdirSync(cacheBase, { recursive: true })
  fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({ theme: 'lightModern' }))
  const un = await unpackReviewPackage(packagePath, cacheBase)
  const originals = fs.readdirSync(path.join(un.libraryRoot, 'assets', 'originals'))
  check(originals.some((n) => n.toLowerCase().endsWith('.gel')) && originals.some((n) => n.toLowerCase().endsWith('.scn')), `the package holds the raw originals (${originals.join(', ')})`)
  const before = hashTree(un.cacheDir)
  const dbBefore = dbFacts(path.join(un.libraryRoot, 'project.sqlite'))
  fs.writeFileSync(
    path.join(cacheBase, 'open.json'),
    JSON.stringify({ name: un.name, fileName: path.basename(packagePath), sha256: un.sha256, altered: un.altered, madeWith: un.manifest.app?.version ?? null, migratedFromSchema: null, cacheDir: un.cacheDir, libraryRoot: un.libraryRoot })
  )

  // ---------------------------------------------------------------- 2. the real app: open, show each figure, Explore display on each source, Re-draw and compare
  const a = await launchRealApp(root)
  const counter = (): string => fs.readFileSync(path.join(un.libraryRoot, 'project.sqlite')).subarray(24, 28).toString('hex')
  const steps: string[] = [`unpacked ${counter()}`]
  steps.push(`opened ${counter()}`)
  const status = await a.js<{ reviewPackage: { name: string } | null }>('window.api.library.getStatus()')
  check(status.reviewPackage?.name === 'Raw paper', `the package is open view-only ("${status.reviewPackage?.name}")`)
  await a.clickEl(`b => (b.textContent || '').trim() === 'My Figures'`)
  await sleep(800)
  for (const name of ['Figure 1', 'Figure 2']) {
    const shown = await a.js<boolean>(`(() => { const rows = [...document.querySelectorAll('.bs-tree-cell--name')].filter((e) => (e.textContent || '').trim().startsWith(${JSON.stringify(name)})); if (!rows[0]) return false; rows[0].click(); return true })()`)
    await sleep(4000)
    const drawn = await a.js<boolean>(`!!document.querySelector('[aria-label="Finish options"]')`)
    check(shown && drawn, `${name} is shown in My Figures`)
  }
  steps.push(`figures shown ${counter()}`)
  for (const [i, id] of imageIds.entries()) {
    const kind = i === 0 ? '.gel' : '.scn'
    const out = await a.js<{ ok: boolean; detail: string }>(`(async () => {
      try {
        const row = await window.api.images.get(${JSON.stringify(id)})
        const native = await window.api.images.getNativeDisplay(${JSON.stringify(id)}, 'display')
        const stats = await window.api.images.getStats(${JSON.stringify(id)})
        const lo = stats && typeof stats.dataMin === 'number' ? stats.dataMin : 0
        const hi = stats && typeof stats.dataMax === 'number' ? stats.dataMax : 1000
        const explored = await window.api.images.getToneMapped(${JSON.stringify(id)}, 'full', undefined, { min: lo + (hi - lo) * 0.1, max: lo + (hi - lo) * 0.6, gamma: 1.4, inverted: !row.inverted })
        const preview = await window.api.images.getPreviewImage(${JSON.stringify(id)})
        const display = await window.api.images.getDisplayImage(${JSON.stringify(id)})
        return { ok: !!row && !!native && typeof explored === 'string' && explored.startsWith('data:') && !!preview && !!display, detail: row.mime_type + '; stats ' + (stats ? 'yes' : 'no') }
      } catch (e) { return { ok: false, detail: String(e && e.message || e) } }
    })()`)
    check(out.ok, `${kind}: the image view and Explore display were served (${out.detail})`)
  }
  steps.push(`explored ${counter()}`)
  await a.clickEl(`b => b.getAttribute('aria-label') === 'Finish options'`)
  await a.waitFor(`!!document.querySelector('[data-finish-entry="redrawCompare"]')`, 5000)
  const started = await a.js<boolean>(`(() => { const e = document.querySelector('[data-finish-entry="redrawCompare"]'); if (!e) return false; e.click(); return true })()`)
  const finished = await a.waitFor(`!!document.querySelector('[data-redraw-summary]')`, 120000)
  const summary = await a.js<string>(`(document.querySelector('[data-redraw-summary]') || {}).textContent || ''`)
  const limit = await a.js<string>(`(document.querySelector('[data-redraw-limit]') || {}).textContent || ''`)
  check(started && finished && /2 figures/.test(summary), `Re-draw and compare ran to the end ("${summary}"; the PNGs in this package are stubs, so a size difference is expected)`)
  check(limit.startsWith('This checks the drawn figure.'), 'the window shows the limit sentence under the result (Q-1)')
  await a.clickEl(`b => (b.textContent || '').trim() === 'Close'`, '.bs-redraw button')
  await sleep(1500)

  steps.push(`re-drawn ${counter()}`)
  log.push(`  info the database's change counter step by step: ${steps.join(', ')}`)
  // ---------------------------------------------------------------- 3. nothing changed
  check(sha(packagePath) === packageSha, 'the package file is byte for byte as before')
  const diffs = treeDifferences(before, hashTree(un.cacheDir))
  check(diffs.length === 0, `every file of the unpacked package is as before (${before.size} files${diffs.length ? `; ${diffs.slice(0, 8).join(', ')}` : ''})`)
  const dbAfter = dbFacts(path.join(un.libraryRoot, 'project.sqlite'))
  const dbDiffs = [...dbBefore].filter(([k, v]) => dbAfter.get(k) !== v).map(([k, v]) => `${k}: ${v.slice(0, 16)} -> ${(dbAfter.get(k) ?? 'gone').slice(0, 16)}`)
  check(dbDiffs.length === 0, `nothing inside the package's database changed (${dbDiffs.join('; ') || 'tables, pragmas and header the same'})`)
  const derived = `${path.resolve(un.cacheDir)}.caches`
  const built = hashTree(derived)
  check(built.size > 0 && path.relative(un.cacheDir, derived).startsWith('..'), `the caches the app built are outside the unpacked folder (${built.size} files in ${path.basename(derived)}: ${[...new Set([...built.keys()].map((k) => k.split('/').slice(0, 2).join('/')))].join(', ')})`)
  check(sha(GEL) === corpusBefore[0] && sha(SCN) === corpusBefore[1], 'the corpus files were only read')
}

async function main(): Promise<void> {
  if (!fs.existsSync(GEL) || !fs.existsSync(SCN)) {
    console.log(`SKIP: the raw corpus is not present on this machine (${fs.existsSync(GEL) ? '' : 'Raw file examples/typhoon/gel-zenodo-17516010 '}${fs.existsSync(SCN) ? '' : 'Raw file examples/bio-rad/scn/zenodo-13882568-chemidoc-mp'})`)
    app.exit(0)
    return
  }
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-review-raw-sources: all checks passed' : `verify-review-raw-sources: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
