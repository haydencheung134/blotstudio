// Prompt 168 (spec 10C RP-13) - Explore measurement in a review package, on a SYNTHETIC two-channel set in temporary folders (never a user library;
// userData points at a temporary folder). The expected numbers come from a NORMAL editable copy of the same library, edited with the ordinary stored
// paths (moveQuantRegions, createQuantRegion, deleteQuantRegion, setImageQuantInverted, setQuantControl) and read with getQuantResults; the package's
// explored state must give the SAME numbers through getQuantResultsExplored (same measurement code) while nothing in the cache copy changes:
//   - an explored move = the same move in a normal library (values and profile plots identical);
//   - add / delete / replace-Background cases in the explored table (`explored`, `removed (explored)`, the Author column);
//   - the copied text: the first line, the Explored and Author columns;
//   - absorbance and loading control explored in memory only, equal to the stored toggles in the normal copy;
//   - `Back to author's measurement` = the author's results again; Explore display and Explore measurement clear independently;
//   - no user table of the cache copy changes (and none of the normal copy for an explored read); the author's library is byte-identical.
//   npx tsc -p tsconfig.scripts.json && npx electron out-scripts/scripts/verify-explore-measurement.js
import { app } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import type Database from 'better-sqlite3'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { createAnnotation } from '../src/main/db/annotationRepository'
import { createBlankPanel, getPanelWithContents, insertCropIntoCell } from '../src/main/db/figurePanelRepository'
import { createFolder } from '../src/main/db/filesystemRepository'
import { handleImageOnImageDrop } from '../src/main/db/imageSetRepository'
import { getImage } from '../src/main/db/imageRepository'
import {
  createQuantRegion,
  deleteQuantRegion,
  getQuantProfiles,
  getQuantProfilesExplored,
  getQuantResults,
  getQuantResultsExplored,
  listQuantRegions,
  moveQuantRegions,
  setImageQuantInverted,
  setQuantControl
} from '../src/main/db/quantificationRepository'
import { createReviewPackage } from '../src/main/reviewPackage/createPackage'
import { endReviewSession, openReviewPackageFile } from '../src/main/reviewPackage/reviewSession'
import { getProjectDb, getProjectRoot, isProjectOpen } from '../src/main/project/currentProject'
import { isViewOnly } from '../src/main/viewOnly'
import { isLayoutVisible } from '../src/shared/figureLayout'
import {
  EXPLORED_MARK,
  EXPLORED_MEASUREMENT_LINE,
  REMOVED_MARK,
  exploreCreate,
  exploreDelete,
  exploreMove,
  exploredTable,
  exploredTableToTsv,
  sameRegionSet
} from '../src/shared/quantExplore'
import { clearExploreQuant, exploreQuantControl, exploreQuantInverted, exploreQuantRegions, exploreQuantState, isExploringQuant } from '../src/renderer/src/state/exploreQuant'
import { clearExplore, exploreImage, isExploring } from '../src/renderer/src/state/exploreDisplay'
import type { AnnotationGeometry } from '../src/shared/annotationTypes'
import type { ExportLayoutRecord } from '../src/shared/passport/passportTypes'
import type { QuantExploreState, QuantResultRow } from '../src/shared/quantificationTypes'
import type { ImageRow } from '../src/shared/imageTypes'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const tmp = (p: string): string => fs.mkdtempSync(path.join(os.tmpdir(), p))
const CELL_W = 100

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
function tableChecksums(db: Database.Database): Map<string, string> {
  const out = new Map<string, string>()
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>)
    out.set(name, crypto.createHash('sha256').update(JSON.stringify(db.prepare(`SELECT * FROM "${name}"`).all())).digest('hex'))
  return out
}
const changed = (a: Map<string, string>, b: Map<string, string>): string[] => [...a.keys()].filter((k) => a.get(k) !== b.get(k))
const changes = (db: Database.Database): number => (db.prepare('SELECT total_changes() AS n').get() as { n: number }).n

// the comparable part of a results table (cached-vs-fresh bookkeeping aside, every number and label)
const essence = (rows: readonly QuantResultRow[]): string =>
  JSON.stringify(rows.map((r) => [r.regionId, r.entryLabel, r.role, r.channelLabel, r.pixelCount, r.rawIntegratedDensity, r.meanPerPixel, r.backgroundSubtractedValue, r.normalisation ?? null, r.scaled ?? null]))

async function makeTiff16(file: string, value: (x: number, y: number) => number): Promise<void> {
  const w = 64
  const h = 48
  const data = new Uint16Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = value(x, y)
  await sharp(data, { raw: { width: w, height: h, channels: 1 } }).toColourspace('grey16').tiff({ compression: 'none' }).toFile(file)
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

const rect = (x: number, y: number, width: number, height: number): AnnotationGeometry => ({ x, y, width, height, rotationDeg: 0 }) as AnnotationGeometry
const emptyState = (): QuantExploreState => ({ regions: {}, quantInverted: {}, control: {} })

async function run(): Promise<void> {
  const userData = tmp('bs-em-userdata-')
  app.setPath('userData', userData)
  const root = tmp('bs-em-lib-')
  const src = tmp('bs-em-src-')
  const out = tmp('bs-em-out-')
  const normalRoot = tmp('bs-em-normal-')
  const cleanup = [userData, root, src, out, normalRoot]
  const db = openOrCreateProjectDatabase(root)
  let normal: Database.Database | null = null
  try {
    // ---------------- the author's library: a 2-channel set, 3 regions on C1 (A, B, Background) and 1 on C2
    const blots = createFolder(db, null).id
    const f1 = path.join(src, 'c1.tif')
    const f2 = path.join(src, 'c2.tif')
    await makeTiff16(f1, (x, y) => 300 + x * 70 + y * 15 + ((x * 7 + y * 3) % 11) * 40)
    await makeTiff16(f2, (x, y) => 900 + y * 60 + x * 9)
    const imp = async (f: string): Promise<string> => (await commitImport(db, root, [{ path: f, fileSizeBytes: fs.statSync(f).size, hash: await sha256Stream(f), mimeType: 'image/tiff' }], blots)).imageIds[0]
    const c1 = await imp(f1)
    const c2 = await imp(f2)
    check(handleImageOnImageDrop(db, c2, c1).ok, 'two channels grouped into one set')
    const setId = getImage(db, c1)!.image_set_id!
    const A = createQuantRegion(db, { imageId: c1, role: 'signal', tool: 'rectangle', geometry: rect(4, 4, 12, 8) }).region.id
    const B = createQuantRegion(db, { imageId: c1, role: 'signal', tool: 'rectangle', geometry: rect(30, 10, 10, 10) }).region.id
    const BG = createQuantRegion(db, { imageId: c1, role: 'background', tool: 'rectangle', geometry: rect(50, 36, 10, 8) }).region.id
    createQuantRegion(db, { imageId: c2, role: 'signal', tool: 'rectangle', geometry: rect(6, 6, 10, 10) })
    await getQuantResults(db, root, c1) // the author measured (cached values filled)
    await getQuantResults(db, root, c2)
    const fig = createBlankPanel(db, { parentId: blots, title: 'Figure 1', numLanes: 2, notes: '', tagNames: [] }).id
    const ann = createAnnotation(db, { imageId: c1, tool: 'rectangle', geometry: rect(4, 4, 20, 10) })
    const c0 = getPanelWithContents(db, fig)!
    const g0 = new Map(c0.groups.map((g) => [g.id, g]))
    insertCropIntoCell(db, c0.cells.filter((x) => x.row_id === c0.rows[0].id && x.content_type === 'empty' && isLayoutVisible(x, g0)).sort((a, b) => a.column_start - b.column_start)[0].id, ann.id, CELL_W)

    // ---------------- the expected numbers: a NORMAL editable copy, edited the ordinary (stored) way
    log.push('1. expected (normal library copy)')
    db.pragma('wal_checkpoint(TRUNCATE)')
    fs.cpSync(root, normalRoot, { recursive: true })
    normal = openOrCreateProjectDatabase(normalRoot)
    const moved = rect(9, 7, 12, 8)
    moveQuantRegions(normal, [{ id: A, geometryJson: JSON.stringify(moved) }])
    const expMove = await getQuantResults(normal, normalRoot, c1)
    const expMoveProfiles = await getQuantProfiles(normal, normalRoot, A)
    deleteQuantRegion(normal, B)
    const C = createQuantRegion(normal, { imageId: c1, role: 'signal', tool: 'rectangle', geometry: rect(20, 26, 10, 10) }).region
    const NBG = createQuantRegion(normal, { imageId: c1, role: 'background', tool: 'rectangle', geometry: rect(52, 2, 8, 8) }).region
    const expEdit = await getQuantResults(normal, normalRoot, c1)
    setImageQuantInverted(normal, c1, true)
    const expInv = await getQuantResults(normal, normalRoot, c1)
    setImageQuantInverted(normal, c1, false)
    setQuantControl(normal, c2, true)
    const expCtrl = await getQuantResults(normal, normalRoot, c1)
    check(expMove.length === 3 && expEdit.length === 3 && expCtrl.every((r) => r.normalisation !== undefined), `normal copy: moved (${expMove.length} rows), add / delete / replace BG (${expEdit.length} rows), loading control C2`)
    // an explored read on a NORMAL (editable) library writes nothing either
    const nBefore = tableChecksums(normal)
    const nChanges = changes(normal)
    await getQuantResultsExplored(normal, normalRoot, c1, { ...emptyState(), quantInverted: { [c1]: false } })
    check(changed(nBefore, tableChecksums(normal)).length === 0 && changes(normal) === nChanges, 'an explored read never writes, even in an editable library')
    const C_id = C.id
    const NBG_id = NBG.id

    // ---------------- the package, opened view-only
    log.push('2. explore in the package (view only)')
    const png = new Uint8Array(await sharp({ create: { width: 90, height: 60, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } } }).png().toBuffer())
    const pkg = path.join(out, 'Paper.blotreview')
    await createReviewPackage(db, root, { filePath: pkg, albumId: null, figures: [{ panelId: fig, title: 'Figure 1', png, svg: '<svg xmlns="http://www.w3.org/2000/svg"/>', layout: layoutOf(db, fig), failedCropCells: 0, sourceChangedSinceLock: false }], appVersion: '0.2.2' })
    const authorBefore = folderBytes(root)
    const authorChanges = changes(db)
    const opened = await openReviewPackageFile(pkg)
    check(opened.ok && isViewOnly(), 'package open, view-only')
    const pdb = getProjectDb()
    const proot = getProjectRoot()
    const authorRows = listQuantRegions(pdb, c1)
    const authorResults = await getQuantResults(pdb, proot, c1)
    const before = tableChecksums(pdb)
    const pChanges = changes(pdb)

    // an explored move = the same move in the normal library
    const movedRows = exploreMove(authorRows, [{ id: A, geometry: moved }], '2026-12-06T00:00:00Z')
    const moveRes = await getQuantResultsExplored(pdb, proot, c1, { ...emptyState(), regions: { [c1]: movedRows } })
    check(essence(moveRes) === essence(expMove), `explored move = the same move in a normal library (A: ${moveRes.find((r) => r.regionId === A)?.backgroundSubtractedValue} = ${expMove.find((r) => r.regionId === A)?.backgroundSubtractedValue})`)
    check(moveRes.find((r) => r.regionId === A)?.backgroundSubtractedValue !== authorResults.find((r) => r.regionId === A)?.backgroundSubtractedValue, "the moved value differs from the author's")
    const movedProfiles = await getQuantProfilesExplored(pdb, proot, c1, 'rectangle', moved, false)
    check(JSON.stringify(movedProfiles) === JSON.stringify(expMoveProfiles), `the profile plots of the explored region = the normal library's (${movedProfiles.alongLength.length} + ${movedProfiles.acrossWidth.length} points)`)

    // add / delete / replace Background, with the same ids as the normal copy so the rows line up
    let rows = exploreDelete(movedRows, [B])
    rows = exploreCreate(rows, { id: C_id, imageId: c1, role: 'signal', tool: 'rectangle', geometry: rect(20, 26, 10, 10), now: 'x' }).rows
    const repl = exploreCreate(rows, { id: NBG_id, imageId: c1, role: 'background', tool: 'rectangle', geometry: rect(52, 2, 8, 8), now: 'x' })
    rows = repl.rows
    check(repl.replacedBackground?.id === BG && rows.filter((r) => r.role === 'background').length === 1, 'a new Background replaces the channel Background (in memory)')
    check(rows.find((r) => r.id === A)?.entry_number === 1 && rows.find((r) => r.id === C_id)?.entry_number === 2, 'deleting B renumbers densely; the new Signal region takes the next entry')
    const editRes = await getQuantResultsExplored(pdb, proot, c1, { ...emptyState(), regions: { [c1]: rows } })
    check(essence(editRes) === essence(expEdit), 'add + delete + replace BG = the same edits in a normal library')
    const table = exploredTable(editRes, authorResults, new Set([A, C_id, NBG_id]))
    const info = (id: string): string => `${table.info.get(id)?.mark}|${table.info.get(id)?.authorValue ?? ''}`
    const authorA = authorResults.find((r) => r.regionId === A)!.backgroundSubtractedValue
    const authorB = authorResults.find((r) => r.regionId === B)!.backgroundSubtractedValue
    check(table.info.get(A)?.mark === EXPLORED_MARK && table.info.get(A)?.authorValue === authorA, `moved A: explored, Author ${authorA}`)
    check(table.info.get(C_id)?.mark === EXPLORED_MARK && table.info.get(C_id)?.authorValue === null, `new C: explored, Author empty (${info(C_id)})`)
    check(table.info.get(B)?.mark === REMOVED_MARK && table.info.get(B)?.authorValue === authorB && table.rows.some((r) => r.regionId === B && r.backgroundSubtractedValue === null), `deleted B: listed as "${REMOVED_MARK}" with its Author value ${authorB}`)
    check(table.info.get(BG)?.mark === REMOVED_MARK && table.info.get(NBG_id)?.mark === EXPLORED_MARK, 'the replaced Background: the old one removed (explored), the new one explored')
    check(table.rows.length === editRes.length + 2, `table rows: ${editRes.length} explored + 2 removed`)
    // the copied text
    const tsv = exploredTableToTsv(table).split('\n')
    const header = tsv[1].split('\t')
    check(tsv[0] === EXPLORED_MEASUREMENT_LINE, `copied text, first line: "${tsv[0]}"`)
    check(header[0] === 'Entry' && header[1] === 'Explored' && header[header.indexOf('Background Subtracted Value') + 1] === 'Author', `copied header: ${header.join(' | ')}`)
    check(tsv.length === 2 + table.rows.length && tsv.some((l) => l.split('\t')[1] === REMOVED_MARK && l.split('\t').includes(String(authorB))), 'every row is copied; a removed row carries its mark and the author value')

    // absorbance and loading control, in memory only
    const invRes = await getQuantResultsExplored(pdb, proot, c1, { ...emptyState(), regions: { [c1]: rows }, quantInverted: { [c1]: true } }) // the normal copy had the same edits
    check(essence(invRes) === essence(expInv) && essence(invRes) !== essence(editRes), 'absorbance explored = the stored toggle in a normal library (every region re-measured the other way)')
    const ctrlRes = await getQuantResultsExplored(pdb, proot, c1, { ...emptyState(), regions: { [c1]: rows }, control: { [setId]: c2 } })
    check(ctrlRes.every((r) => r.normalisation !== undefined) && essence(ctrlRes) === essence(expCtrl), 'loading control C2 explored = the stored choice in a normal library (Control value / Normalised)')
    check(getImage(pdb, c1)!.quant_inverted === 0 && getImage(pdb, c2)!.quant_is_control === 0, 'the cache copy still has the author\'s absorbance and no loading control')

    // nothing in the cache copy changed
    check(changed(before, tableChecksums(pdb)).length === 0 && changes(pdb) === pChanges, `no user table of the cache copy changed (total_changes ${pChanges} -> ${changes(pdb)})`)
    // Back: the empty state is the author's results again
    check(essence(await getQuantResultsExplored(pdb, proot, c1, emptyState())) === essence(authorResults), "with nothing explored the values are the author's")

    // ---------------- 3. the renderer stores (in memory): Back, and independence from Explore display
    log.push('3. stores')
    exploreQuantRegions(c1, authorRows, movedRows, [A])
    exploreQuantInverted(c2, false, true)
    exploreQuantControl(setId, null, c2)
    const st = exploreQuantState()
    check(st !== null && st.regions[c1]?.length === 3 && st.quantInverted[c2] === true && st.control[setId] === c2, 'the store carries the explored regions, absorbance and loading control')
    exploreQuantRegions(c1, authorRows, exploreMove(movedRows, [{ id: A, geometry: rect(4, 4, 12, 8) }], 'y'), [A])
    check(exploreQuantState()?.regions[c1] === undefined && sameRegionSet(authorRows, exploreMove(movedRows, [{ id: A, geometry: rect(4, 4, 12, 8) }], 'y')), "moving A back to the author's place: that image is no longer explored")
    exploreImage({ id: c1, display_min: 0, display_max: 100, display_gamma: 1, inverted: 0, channel_color: null, channel_tint_off: 0 } as unknown as ImageRow, { display_max: 50 })
    clearExplore()
    check(!isExploring() && isExploringQuant(), "Back to author's display leaves the explored measurement")
    exploreImage({ id: c1, display_min: 0, display_max: 100, display_gamma: 1, inverted: 0, channel_color: null, channel_tint_off: 0 } as unknown as ImageRow, { display_max: 50 })
    clearExploreQuant()
    check(isExploring() && !isExploringQuant() && exploreQuantState() === null, "Back to author's measurement leaves the explored display")
    clearExplore()

    await endReviewSession()
    check(sameBytes(authorBefore, folderBytes(root)) && changes(db) === authorChanges, "the author's library is byte-identical and has no new change")
  } finally {
    if (isProjectOpen()) await endReviewSession()
    normal?.close()
    db.close()
    for (const d of cleanup) {
      try {
        fs.rmSync(d, { recursive: true, force: true })
      } catch {
        // the temporary userData: Electron keeps its Local Storage open until exit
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
    console.log('\nAll explore-measurement checks passed')
    app.exit(0)
  } catch (error) {
    console.log(log.join('\n'))
    console.error(error)
    app.exit(1)
  }
})
