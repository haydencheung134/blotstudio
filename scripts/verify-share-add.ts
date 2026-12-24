// Prompt 274 (spec Rev 326 SH-4, SH-5, SH-6, SH-7, SH-11) - adding a share to a library, on SYNTHETIC libraries in temporary folders (never a user library;
// userData is a temporary folder too). Library A shares a figure (createShare, Prompt 273); library B adds it (addShare) through the real main code:
//   every figure renders the same in B as in A (the REAL renderer exporter, bundled with esbuild into a hidden window, PNGs compared pixel for pixel); crops,
//   MW marks, regions and their quantification values equal A's; tags and the antibody record arrive (an existing tag of the same name is reused); every image,
//   image set and figure has the `shared` tag and its `Shared from` record (and the passport's `sharedFrom`); B's integrity and foreign-key checks pass;
//   ONE undo removes every added row (the copied originals stay for the sweep); a failure inside the transaction adds nothing; the same share again is
//   recognised (`You added this on <date>`); an image already in B is added as a copy with the after-message; a chosen `Into` folder and the folder rule.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-share-add.js
import { app, BrowserWindow, ipcMain } from 'electron'
import { build } from 'esbuild'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import type Database from 'better-sqlite3'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { addAnnotationTag, createAnnotation } from '../src/main/db/annotationRepository'
import { createBlankPanel, getPanelWithContents, insertCropIntoCell, resolveBoundAnnotation } from '../src/main/db/figurePanelRepository'
import { createFolder, renameItem } from '../src/main/db/filesystemRepository'
import { handleImageOnImageDrop } from '../src/main/db/imageSetRepository'
import { createQuantRegion, getQuantResults } from '../src/main/db/quantificationRepository'
import { createMwMark } from '../src/main/db/mwMarkRepository'
import { setAntibody } from '../src/main/db/cropAntibodyRepository'
import { resolveCropSourceImage } from '../src/main/db/cropBrowserRepository'
import { getToneMappedDataUrl } from '../src/main/db/imageRepository'
import { undo } from '../src/main/db/mutate'
import { createShare, type CreateShareArgs } from '../src/main/share/createShare'
import { addShare, closeShare, inspectShare, openShare, ShareAddRefusal, sharedFromOf } from '../src/main/share/addShare'
import { writePassportOnly } from '../src/main/passport/exportWithPassport'
import { originalsDir } from '../src/main/storage/originalFiles'
import { isLayoutVisible } from '../src/shared/figureLayout'
import { looksLikeSharePath, SHARED_TAG, shareDuplicatesText, shareInconsistentText, type ShareTarget } from '../src/shared/shareTypes'
import type { ExportLayoutRecord, PassportJson } from '../src/shared/passport/passportTypes'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const tmp = (p: string): string => fs.mkdtempSync(path.join(os.tmpdir(), p))
const SRC = path.join(__dirname, '../../src')
const posix = (p: string): string => p.split(path.sep).join('/')

// ---------------------------------------------------------------- the real exporter in a hidden window, its api backed by whichever library is active
let active: { db: Database.Database; root: string } | null = null
function registerApi(): void {
  ipcMain.handle('images:getToneMapped', (_e, id: string, source: 'preview' | 'full', orientation?: number, override?: null) => getToneMappedDataUrl(active!.db, active!.root, id, source === 'full' ? 'full' : 'preview', orientation, override ?? null))
  ipcMain.handle('cropBrowser:resolveSourceImage', (_e, id: string) => resolveCropSourceImage(active!.db, id))
  ipcMain.handle('figurePanels:resolveBoundAnnotation', (_e, a: string, m?: never, f?: never) => resolveBoundAnnotation(active!.db, a, m, f))
}
async function bundlePage(dir: string): Promise<string> {
  const entry = path.join(dir, 'page-entry.ts')
  fs.writeFileSync(
    entry,
    `import { exportPanelToPng, emptyLayoutRecord } from '${posix(path.join(SRC, 'renderer/src/components/figures/figureExport'))}'
async function toB64(blob: Blob): Promise<string> {
  const b = new Uint8Array(await blob.arrayBuffer())
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return btoa(s)
}
;(window as unknown as { runExport: unknown }).runExport = async (contents: any): Promise<unknown> => {
  const cellsByRow = new Map<string, any[]>()
  for (const r of contents.rows) cellsByRow.set(r.id, [])
  for (const c of contents.cells) cellsByRow.get(c.row_id)?.push(c)
  const groupsById = new Map(contents.groups.map((g: any) => [g.id, g]))
  const layout = emptyLayoutRecord()
  const png = await exportPanelToPng(contents.panel, contents.rows, cellsByRow, groupsById as any, contents.shapes, layout)
  return { png: await toB64(png.blob), failed: png.failedCropCells, layout }
}
`
  )
  const out = path.join(dir, 'page.js')
  await build({ entryPoints: [entry], bundle: true, format: 'iife', platform: 'browser', target: 'chrome120', outfile: out, logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } })
  fs.writeFileSync(
    path.join(dir, 'preload.js'),
    `const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('api', {
  images: { getToneMapped: (...a) => ipcRenderer.invoke('images:getToneMapped', ...a) },
  cropBrowser: { resolveSourceImage: (id) => ipcRenderer.invoke('cropBrowser:resolveSourceImage', id) },
  figurePanels: { resolveBoundAnnotation: (...a) => ipcRenderer.invoke('figurePanels:resolveBoundAnnotation', ...a) }
})`
  )
  fs.writeFileSync(path.join(dir, 'page.html'), '<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><script src="page.js"></script></body></html>')
  return dir
}
async function renderFigure(dir: string, lib: { db: Database.Database; root: string }, panelId: string): Promise<{ png: Buffer; failed: number; layout: ExportLayoutRecord }> {
  active = lib
  const win = new BrowserWindow({ show: false, webPreferences: { preload: path.join(dir, 'preload.js'), sandbox: true, contextIsolation: true } })
  try {
    await win.loadFile(path.join(dir, 'page.html'))
    const r = (await win.webContents.executeJavaScript(`window.runExport(${JSON.stringify(getPanelWithContents(lib.db, panelId))})`)) as { png: string; failed: number; layout: ExportLayoutRecord }
    return { png: Buffer.from(r.png, 'base64'), failed: r.failed, layout: r.layout }
  } finally {
    win.destroy()
  }
}
async function samePixels(a: Buffer, b: Buffer): Promise<{ same: boolean; note: string }> {
  const ra = await sharp(a).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const rb = await sharp(b).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  if (ra.info.width !== rb.info.width || ra.info.height !== rb.info.height) return { same: false, note: `sizes ${ra.info.width}x${ra.info.height} / ${rb.info.width}x${rb.info.height}` }
  let diff = 0
  for (let i = 0; i < ra.data.length; i++) if (ra.data[i] !== rb.data[i]) diff++
  return { same: diff === 0, note: `${ra.info.width}x${ra.info.height}, ${diff} differing bytes` }
}

// ---------------------------------------------------------------- helpers
function cellAt(db: Database.Database, panelId: string, column: number): { id: string; width: number } {
  const panel = db.prepare('SELECT column_widths_json FROM figure_panels WHERE id = ?').get(panelId) as { column_widths_json: string }
  const cell = db.prepare('SELECT fc.id FROM figure_cells fc JOIN figure_rows fr ON fr.id = fc.row_id WHERE fr.panel_id = ? AND fc.column_start = ? ORDER BY fr.row_order LIMIT 1').get(panelId, column) as { id: string }
  return { id: cell.id, width: (JSON.parse(panel.column_widths_json) as number[])[column] }
}
function layoutOf(db: Database.Database, panelId: string): ExportLayoutRecord {
  const c = getPanelWithContents(db, panelId)!
  const groups = new Map(c.groups.map((g) => [g.id, g]))
  const rowIndex = new Map(c.rows.map((r, i) => [r.id, i]))
  const crops = c.cells
    .filter((x) => x.content_type === 'crop' && x.frame_height_px !== null && isLayoutVisible(x, groups))
    .map((x) => ({ cellId: x.id, rowIndex: rowIndex.get(x.row_id)!, columnStart: x.column_start, rect: { x: x.column_start * 100, y: rowIndex.get(x.row_id)! * 60, width: 100, height: x.frame_height_px! }, cellWidth: 100, rendered: true, cropOutputPxPerFigureUnit: 3 }))
  return { scale: 3, bleedLeft: 0, bleedTop: 0, widthPx: 900, heightPx: 600, crops, mwLabels: [] }
}
const TABLES = ['filesystem_items', 'images', 'annotations', 'mw_marks', 'mw_mark_crops', 'quantification_regions', 'tags', 'annotation_tags', 'filesystem_image_tags', 'figure_panel_tags', 'figure_panels', 'figure_rows', 'figure_cells', 'cell_groups', 'panel_shapes', 'crop_antibodies', 'acquisitions', 'shared_from']
const counts = (db: Database.Database): string => TABLES.map((t) => `${t}=${(db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n}`).join(' ')
const n = (db: Database.Database, sql: string, ...a: unknown[]): number => (db.prepare(sql).get(...a) as { n: number }).n
const geometryKey = (db: Database.Database, sql: string, ...a: unknown[]): string => (db.prepare(sql).all(...a) as Array<{ g: string }>).map((r) => r.g).sort().join('|')

async function run(): Promise<void> {
  const userData = tmp('bs-274-userdata-')
  app.setPath('userData', userData)
  const rootA = tmp('bs-274-libA-')
  const rootB = tmp('bs-274-libB-')
  const src = tmp('bs-274-src-')
  const outBase = tmp('bs-274-out-')
  const page = tmp('bs-274-page-')
  const cleanup = [userData, rootA, rootB, src, outBase, page]
  const a = openOrCreateProjectDatabase(rootA)
  const b = openOrCreateProjectDatabase(rootB)
  registerApi()
  await bundlePage(page)
  try {
    // ---------------- library A
    const importOne = async (db: Database.Database, root: string, name: string, parent: string | null, seed: number): Promise<string> => {
      const f = path.join(src, `${name}.png`)
      if (!fs.existsSync(f)) {
        const px = Buffer.alloc(80 * 50)
        for (let k = 0; k < px.length; k++) px[k] = (k * seed + 31) % 251
        await sharp(px, { raw: { width: 80, height: 50, channels: 1 } }).png().toFile(f)
      }
      const r = await commitImport(db, root, [{ path: f, fileSizeBytes: fs.statSync(f).size, hash: await sha256Stream(f), mimeType: 'image/png' }], parent)
      if (r.importedCount !== 1) throw new Error(`import failed: ${name}`)
      return r.imageIds[0]
    }
    const scans = createFolder(a, null).id
    renameItem(a, scans, 'Scans')
    const day2 = createFolder(a, scans).id
    renameItem(a, day2, 'Day 2')
    const actin = await importOne(a, rootA, 'Actin blot', null, 3)
    const ch1 = await importOne(a, rootA, 'Chan 1', null, 7)
    const ch2 = await importOne(a, rootA, 'Chan 2', null, 11)
    const scanA = await importOne(a, rootA, 'Scan A', scans, 13)
    await importOne(a, rootA, 'Scan B', day2, 17)
    const set = handleImageOnImageDrop(a, ch2, ch1)
    if (!set.ok || !set.createdSetId) throw new Error(`set not made: ${set.error}`)
    renameItem(a, set.createdSetId, 'Two channels')
    const cActin = createAnnotation(a, { imageId: actin, tool: 'rectangle', geometry: { x: 6, y: 5, width: 60, height: 24, rotationDeg: 0 } }).id
    const cCh1 = createAnnotation(a, { imageId: ch1, tool: 'rectangle', geometry: { x: 10, y: 8, width: 50, height: 20, rotationDeg: 0 } }).id
    addAnnotationTag(a, cActin, 'loading')
    setAntibody(a, cActin, { antibody: 'anti-actin', productCode: 'A1978', dilution: '1:5000', supplier: 'Sigma' })
    createMwMark(a, { imageId: actin, position: { x: 3, y: 12 }, annotationIds: [cActin], valueKda: 42 })
    createQuantRegion(a, { imageId: actin, role: 'signal', tool: 'rectangle', geometry: { x: 10, y: 10, width: 20, height: 10, rotationDeg: 0 } })
    createQuantRegion(a, { imageId: actin, role: 'signal', tool: 'rectangle', geometry: { x: 40, y: 10, width: 20, height: 10, rotationDeg: 0 } })
    createQuantRegion(a, { imageId: actin, role: 'background', tool: 'rectangle', geometry: { x: 2, y: 40, width: 70, height: 6, rotationDeg: 0 } })
    const papers = createFolder(a, null).id
    renameItem(a, papers, 'Paper figures')
    const fig1 = createBlankPanel(a, { parentId: papers, title: 'Figure 1', numLanes: 4, notes: 'from A', tagNames: ['paper'] }).id
    insertCropIntoCell(a, cellAt(a, fig1, 1).id, cActin, cellAt(a, fig1, 1).width)
    insertCropIntoCell(a, cellAt(a, fig1, 2).id, cCh1, cellAt(a, fig1, 2).width)
    const quantA = await getQuantResults(a, rootA, actin)

    // ---------------- library B: the Actin file already imported (SH-7), a tag `paper` already there (SH-11 reuse), a folder to add into
    const actinInB = await importOne(b, rootB, 'Actin blot', null, 3)
    const inbox = createFolder(b, null).id
    renameItem(b, inbox, 'Inbox')
    createBlankPanel(b, { parentId: null, title: 'B figure', numLanes: 2, notes: '', tagNames: ['Paper'] })

    // ---------------- the share (Prompt 273's writer)
    const shareOf = async (target: ShareTarget, figures: CreateShareArgs['figures']): Promise<string> => {
      const out = fs.mkdtempSync(path.join(outBase, 'o'))
      const r = await createShare(a, rootA, { target, folder: out, figures, includeNames: false, everyChannel: true, zip: false, withoutMissing: false, appVersion: '0.3.4-test', pdfPageSize: 'figure', background: 'white' })
      return r.folderPath
    }
    const stub = new Uint8Array(await sharp({ create: { width: 90, height: 60, channels: 3, background: '#ffffff' } }).png().toBuffer())
    const figShare = await shareOf({ kind: 'figures', figureIds: [fig1], name: 'Figure 1' }, [{ panelId: fig1, title: 'Figure 1', png: stub, svg: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>', layout: layoutOf(a, fig1), failedCropCells: 0, sourceChangedSinceLock: false }])
    check(looksLikeSharePath(figShare) && looksLikeSharePath(path.join(figShare, 'Figure 1.blotshare')) && !looksLikeSharePath(path.join(src, 'Actin blot.png')), 'a dropped share folder or .blotshare is recognised; an image file is not')

    log.push('1. inspect (SH-4, SH-7)')
    const opened = await openShare(figShare) // the folder, as dropped
    const p = inspectShare(b, opened)
    check(p.name === 'Figure 1' && p.fromLine.startsWith(`From ${path.basename(rootA)}, shared `) && p.fromLine.endsWith(': 1 figure, 3 images.'), `the dialog line: ${p.fromLine}`)
    check(p.addedBefore === null && p.duplicates === 1, `not added before; 1 image already in B (${p.duplicates})`)
    check(p.folders[0].id === null && p.folders.some((f) => f.id === inbox && f.label === 'Inbox'), '`Into` offers the top level and the folders')

    log.push('2. a failure inside the transaction adds nothing (SH-5)')
    const before = counts(b)
    const filesBefore = fs.readdirSync(originalsDir(rootB)).length
    let refused: unknown = null
    try {
      await addShare(b, rootB, opened, { intoFolderId: null, failInside: true })
    } catch (e) {
      refused = e
    }
    check(refused instanceof ShareAddRefusal && refused.message === shareInconsistentText('Figure 1'), `refused with "${refused instanceof Error ? refused.message : String(refused)}"`)
    check(counts(b) === before && fs.readdirSync(originalsDir(rootB)).length === filesBefore, 'no row and no file was added')

    log.push('3. add (SH-5, SH-6, SH-7, SH-11)')
    const added = await addShare(b, rootB, opened, { intoFolderId: null })
    await closeShare(opened.token)
    check(added.figureIds.length === 1 && added.imageIds.length === 3 && added.setIds.length === 1, `1 figure, 3 images, 1 set added (${added.rowCount} rows)`)
    check(added.duplicates === 1 && added.message === `Added Figure 1. ${shareDuplicatesText(1)}`, `after-message: ${added.message}`)
    const figB = added.figureIds[0]
    check(figB !== fig1 && !added.imageIds.includes(actin) && added.imageIds.every((id) => n(a, 'SELECT COUNT(*) AS n FROM images WHERE id = ?', id) === 0), 'every item has a new id')
    check((b.prepare('SELECT parent_id FROM filesystem_items WHERE id = ?').get(figB) as { parent_id: string | null }).parent_id === null, 'one folder in the share (Paper figures): the figure goes straight into `Into` (the top level)')
    check(n(b, 'SELECT COUNT(*) AS n FROM figure_panels WHERE id = ? AND locked_at IS NULL', figB) === 1, 'the figure is editable (not locked)')
    const newActin = added.imageIds.find((id) => n(b, "SELECT COUNT(*) AS n FROM images WHERE id = ? AND original_filename = 'Actin blot.png'", id) === 1)!
    check(newActin !== undefined && newActin !== actinInB, 'the Actin image is its own copy beside the one already in B')
    check(fs.readdirSync(originalsDir(rootB)).some((f) => f.startsWith('Actin blot -- ') && f.includes(newActin)), 'its original is stored in the RN-1 form under the new id')
    check(geometryKey(a, 'SELECT geometry_json AS g FROM annotations WHERE image_id IN (?, ?, ?)', actin, ch1, ch2) === geometryKey(b, `SELECT geometry_json AS g FROM annotations WHERE image_id IN (${added.imageIds.map(() => '?').join(',')})`, ...added.imageIds), 'crops: the same geometry')
    check(geometryKey(a, 'SELECT geometry_json AS g FROM quantification_regions WHERE image_id = ?', actin) === geometryKey(b, 'SELECT geometry_json AS g FROM quantification_regions WHERE image_id = ?', newActin), 'regions: the same geometry')
    const quantB = await getQuantResults(b, rootB, newActin)
    const qKey = (rows: typeof quantA): string => JSON.stringify(rows.map((r) => [r.entryLabel, r.role, r.pixelCount, r.rawIntegratedDensity, r.meanPerPixel, r.backgroundSubtractedValue]))
    check(quantA.length === 3 && qKey(quantA) === qKey(quantB), `quantification values equal A's (${quantB.map((r) => r.backgroundSubtractedValue).join(', ')})`)
    const markB = b.prepare('SELECT m.id, m.value_kda FROM mw_marks m WHERE m.image_id = ?').get(newActin) as { id: string; value_kda: number } | undefined
    check(markB?.value_kda === 42 && n(b, 'SELECT COUNT(*) AS n FROM mw_mark_crops mc JOIN annotations an ON an.id = mc.annotation_id WHERE mc.mw_mark_id = ? AND an.image_id = ?', markB.id, newActin) === 1, 'the MW mark (42 kDa) and its crop link arrive')
    const cropB = b.prepare('SELECT id FROM annotations WHERE image_id = ?').get(newActin) as { id: string }
    check((b.prepare('SELECT antibody FROM crop_antibodies WHERE annotation_id = ?').get(cropB.id) as { antibody: string } | undefined)?.antibody === 'anti-actin', 'the antibody record arrives')
    check(n(b, "SELECT COUNT(*) AS n FROM annotation_tags at JOIN tags t ON t.id = at.tag_id WHERE at.annotation_id = ? AND t.name = 'loading'", cropB.id) === 1, 'the crop tag `loading` arrives')
    check(n(b, "SELECT COUNT(*) AS n FROM tags WHERE name = 'paper' COLLATE NOCASE") === 1 && n(b, "SELECT COUNT(*) AS n FROM figure_panel_tags ft JOIN tags t ON t.id = ft.tag_id WHERE ft.panel_id = ? AND t.name = 'Paper'", figB) === 1, 'the figure tag `paper` reuses B\'s own tag `Paper` (SH-11)')
    const taggedShared = (table: string, col: string, id: string): boolean => n(b, `SELECT COUNT(*) AS n FROM ${table} x JOIN tags t ON t.id = x.tag_id WHERE x.${col} = ? AND t.name = ?`, id, SHARED_TAG) === 1
    check(added.imageIds.every((id) => taggedShared('filesystem_image_tags', 'image_id', id)) && taggedShared('figure_panel_tags', 'panel_id', figB), 'every image and the figure has the tag `shared`')
    const rec = sharedFromOf(b, figB)
    check(rec !== null && rec.sourceLibrary === path.basename(rootA) && rec.originalId === fig1 && added.imageIds.every((id) => sharedFromOf(b, id)?.sha256) && sharedFromOf(b, added.setIds[0])?.originalId === set.createdSetId, 'the `Shared from` records: figure, images (with SHA-256) and the set')
    check(n(b, 'SELECT COUNT(*) AS n FROM shared_from') === 5, 'five records (1 figure, 3 images, 1 set)')
    check(b.pragma('integrity_check', { simple: true }) === 'ok' && (b.prepare('PRAGMA foreign_key_check').all() as unknown[]).length === 0, 'B: integrity and foreign-key checks pass')

    log.push('4. the figure renders the same in B as in A (pixel for pixel)')
    const ra = await renderFigure(page, { db: a, root: rootA }, fig1)
    const rb = await renderFigure(page, { db: b, root: rootB }, figB)
    const cmp = await samePixels(ra.png, rb.png)
    check(ra.failed === 0 && rb.failed === 0 && ra.layout.crops.length === 2 && cmp.same, `every crop drawn; identical PNGs (${cmp.note})`)

    log.push('5. the passport says where it came from (sharedFrom, optional)')
    const ppDir = fs.mkdtempSync(path.join(outBase, 'pp'))
    const pp = await writePassportOnly(b, rootB, { panelId: figB, folder: ppDir, layout: layoutOf(b, figB), failedCropCells: 0, sourceChangedSinceLock: false, appVersion: '0.3.4-test' })
    const json = pp.state === 'written' ? (JSON.parse(fs.readFileSync(path.join(pp.folderPath, 'passport.json'), 'utf8')) as PassportJson) : null
    check(json?.sharedFrom?.library === path.basename(rootA) && json.sharedFrom.originalId === fig1 && json.sources.every((s) => s.sharedFrom?.sha256), 'passport.json: `sharedFrom` on the figure and on each source')
    const schema = JSON.parse(fs.readFileSync(path.join(__dirname, '../../schemas/passport.schema.json'), 'utf8')) as { properties: Record<string, unknown>; required: string[] }
    check('sharedFrom' in schema.properties && !schema.required.includes('sharedFrom'), 'the schema describes `sharedFrom` as optional')

    log.push('6. removing the tag keeps the record; adding again is recognised (SH-6, SH-7)')
    b.prepare("DELETE FROM figure_panel_tags WHERE panel_id = ? AND tag_id = (SELECT id FROM tags WHERE name = 'shared')").run(figB)
    check(sharedFromOf(b, figB) !== null, 'the record stays without the tag')
    const again = await openShare(path.join(figShare, 'Figure 1.blotshare'))
    const p2 = inspectShare(b, again)
    check(p2.addedBefore !== null && /^\d{4}-\d{2}-\d{2}$/.test(p2.addedBefore), `the same share id: "You added this on ${p2.addedBefore}."`)
    await closeShare(again.token)

    log.push('7. one undo removes every added row (the originals stay for the sweep)')
    const storedFiles = fs.readdirSync(originalsDir(rootB)).length
    b.prepare("INSERT INTO figure_panel_tags (panel_id, tag_id) SELECT ?, id FROM tags WHERE name = 'shared'").run(figB) // put back what step 6 removed outside history
    undo(b)
    check(counts(b) === before, `B is as before the add (${counts(b) === before ? 'every table' : `${counts(b)} vs ${before}`})`)
    check(fs.readdirSync(originalsDir(rootB)).length === storedFiles, 'the copied originals are left for the sweep')
    const p3Share = await openShare(figShare)
    check(inspectShare(b, p3Share).addedBefore === null, 'after the undo the share is no longer recorded as added')

    log.push('8. a folder share into a chosen folder keeps its structure (more than one folder)')
    const added2 = await addShare(b, rootB, p3Share, { intoFolderId: inbox })
    await closeShare(p3Share.token)
    void added2
    const folderShare = await shareOf({ kind: 'imageFolder', folderId: scans, name: 'Scans' }, [])
    const o3 = await openShare(folderShare)
    const added3 = await addShare(b, rootB, o3, { intoFolderId: inbox })
    await closeShare(o3.token)
    const pathOf = (id: string): string => {
      const parts: string[] = []
      let cur: string | null = id
      while (cur) {
        const row = b.prepare('SELECT name, parent_id FROM filesystem_items WHERE id = ?').get(cur) as { name: string; parent_id: string | null }
        parts.unshift(row.name)
        cur = row.parent_id
      }
      return parts.join('/')
    }
    const paths = added3.imageIds.map(pathOf).sort()
    check(paths.join(', ') === 'Inbox/Scans/Day 2/Scan B.png, Inbox/Scans/Scan A.png', `the structure below Into: ${paths.join(', ')}`)
    check(n(b, "SELECT COUNT(*) AS n FROM filesystem_items WHERE type = 'figurePanel' AND parent_id = ?", inbox) === 1, 'the figure added into Inbox sits directly in it')
    void scanA
    check(b.pragma('integrity_check', { simple: true }) === 'ok' && (b.prepare('PRAGMA foreign_key_check').all() as unknown[]).length === 0, 'B still passes both checks')
  } finally {
    a.close()
    b.close()
    for (const d of cleanup) {
      try {
        fs.rmSync(d, { recursive: true, force: true })
      } catch {
        // Electron still holds its userData files: the temporary folder stays
      }
    }
  }
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(async () => {
  try {
    await run()
  } catch (error) {
    failures++
    log.push(`  FAIL threw: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-share-add: all checks passed' : `verify-share-add: ${failures} FAILED`)
  app.exit(failures === 0 ? 0 : 1)
})
