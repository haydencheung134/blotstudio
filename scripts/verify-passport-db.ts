// Prompt 161 (spec 10B) - the Figure Passport written for real, on a SYNTHETIC library in a temporary folder (never a user library): folder naming
// (`<stem> passport`, same-figure replacement, ` (2)`), copied source bytes hash = content_hash, the `.mscn`-style container-channel key and the SVG-sourced
// image (user decision 2026-12-05), a missing original, cropPixelsSha256 stable across two runs and changed by a 1-sample change (and only by a change inside
// the box), temp-folder cleanup on a forced failure, setting off = no passport and no metadata, the embedded copies (PNG / SVG), a passport-only export, a
// locked figure reporting its snapshot numbers, the privacy rules, and that Copy as never reaches the passport code.
//   npx tsc -p tsconfig.scripts.json && npx electron out-scripts/scripts/verify-passport-db.js
import { app, BrowserWindow } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { createAnnotation } from '../src/main/db/annotationRepository'
import { createBlankPanel, getPanelWithContents, insertCropIntoCell, lockFigurePanel, unlockFigurePanel } from '../src/main/db/figurePanelRepository'
import { updateDisplay } from '../src/main/db/imageRepository'
import { resolveOriginalPath } from '../src/main/storage/originalFiles'
import { channelKeyHash, writeChannelIndex } from '../src/main/import/formats/channelIndex'
import { renameStoredToKey } from './helpers/channelKeyName'
import { figureLegendText, writeFigureExport, writePassportOnly } from '../src/main/passport/exportWithPassport'
import { replaceImage } from '../src/main/db/replaceImageRepository'
import { replacementDateText } from '../src/shared/replaceRecord'
import { cellPixelRect, computeLayout, isLayoutVisible } from '../src/shared/figureLayout'
import { readPassportFromPng, readPassportFromSvg, listPngChunks, readPngDensity, setPngDensity } from '../src/shared/passport/embedCodecs'
import type { ExportLayoutRecord, PassportJson } from '../src/shared/passport/passportTypes'
import type { AcceptedImageMimeType } from '../src/shared/importTypes'
import type Database from 'better-sqlite3'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const CELL_W = 100

async function makeTiff16(file: string, w: number, h: number, value: (x: number, y: number) => number): Promise<void> {
  const data = new Uint16Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = value(x, y)
  await sharp(data, { raw: { width: w, height: h, channels: 1 } }).toColourspace('grey16').tiff({ compression: 'none' }).toFile(file)
}

async function importOne(db: Database.Database, root: string, file: string, mimeType: AcceptedImageMimeType): Promise<string> {
  const r = await commitImport(db, root, [{ path: file, fileSizeBytes: fs.statSync(file).size, hash: await sha256Stream(file), mimeType }], null)
  if (r.importedCount !== 1) throw new Error(`import failed: ${file} ${JSON.stringify(r.failed)}`)
  return r.imageIds[0]
}

// The next empty, visible cell of the figure (re-read every time: inserting a crop may add label cells).
function nextEmptyCell(db: Database.Database, panelId: string, rowIndex: number): string {
  const c = getPanelWithContents(db, panelId)!
  const groups = new Map(c.groups.map((g) => [g.id, g]))
  const row = c.rows[rowIndex]
  const cell = c.cells.filter((x) => x.row_id === row.id && x.content_type === 'empty' && isLayoutVisible(x, groups)).sort((a, b) => a.column_start - b.column_start)[0]
  if (!cell) throw new Error(`no empty cell in row ${rowIndex}`)
  return cell.id
}

function addCrop(db: Database.Database, panelId: string, rowIndex: number, imageId: string, geometry: { x: number; y: number; width: number; height: number; rotationDeg: number }): string {
  const ann = createAnnotation(db, { imageId, tool: 'rectangle', geometry })
  const cellId = nextEmptyCell(db, panelId, rowIndex)
  insertCropIntoCell(db, cellId, ann.id, realCellWidth(db, panelId, cellId)) // Prompt 177: the width the renderer measures (a crop cell is read from its crop at it)
  return cellId
}

// The cell's laid-out width (cellPixelRect), as the renderer passes it at insertion and records it at export.
function realCellWidth(db: Database.Database, panelId: string, cellId: string): number {
  const c = getPanelWithContents(db, panelId)!
  const groups = new Map(c.groups.map((g) => [g.id, g]))
  const layout = computeLayout(c.panel, c.rows, new Map(c.rows.map((r) => [r.id, c.cells.filter((x) => x.row_id === r.id)])), groups)
  const cell = c.cells.find((x) => x.id === cellId)!
  return cellPixelRect(cell, layout, c.rows.findIndex((r) => r.id === cell.row_id)).width
}

// What the renderer would measure: every visible crop cell, laid out at CELL_W.
function layoutOf(db: Database.Database, panelId: string, scale = 3): ExportLayoutRecord {
  const c = getPanelWithContents(db, panelId)!
  const groups = new Map(c.groups.map((g) => [g.id, g]))
  const rowIndex = new Map(c.rows.map((r, i) => [r.id, i]))
  const crops = c.cells
    .filter((x) => x.content_type === 'crop' && x.frame_height_px !== null && isLayoutVisible(x, groups))
    .map((x) => ({ cellId: x.id, rowIndex: rowIndex.get(x.row_id)!, columnStart: x.column_start, rect: { x: x.column_start * CELL_W, y: rowIndex.get(x.row_id)! * 60, width: realCellWidth(db, panelId, x.id), height: x.frame_height_px! }, cellWidth: realCellWidth(db, panelId, x.id), rendered: true }))
  return { scale, bleedLeft: 0, bleedTop: 0, widthPx: 900, heightPx: 600, crops, mwLabels: [] }
}

const exportedPng = async (): Promise<Uint8Array> => new Uint8Array(await sharp({ create: { width: 90, height: 60, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer())
const readJson = (dir: string): PassportJson => JSON.parse(fs.readFileSync(path.join(dir, 'passport.json'), 'utf8')) as PassportJson
const listDir = (dir: string): string[] => fs.readdirSync(dir).sort()

function listing(dir: string, prefix = ''): string[] {
  const out: string[] = []
  for (const name of listDir(dir)) {
    const p = path.join(dir, name)
    if (fs.statSync(p).isDirectory()) out.push(`${prefix}${name}/`, ...listing(p, `${prefix}  `))
    else out.push(`${prefix}${name}  ${fs.statSync(p).size} B`)
  }
  return out
}

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-passport-lib-'))
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-passport-src-'))
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-passport-out-'))
  const db = openOrCreateProjectDatabase(root)
  const base = { appVersion: '0.2.2', background: 'transparent' as const, failedCropCells: 0, sourceChangedSinceLock: false }
  try {
    // ---------------- fixtures
    const ramp = (x: number, y: number): number => (x >= 20 && x < 24 && y >= 14 && y < 16 ? 65535 : 1000 + x * 300 + y * 40)
    const tifA = path.join(src, 'blot A.tif')
    const tifB = path.join(src, 'blot B.tif')
    await makeTiff16(tifA, 64, 48, ramp)
    await makeTiff16(tifB, 64, 48, (x, y) => (x === 25 && y === 15 ? 4242 : ramp(x, y))) // ONE sample differs, inside crop A's box
    const pngC = path.join(src, 'colour.png')
    const rgb = Buffer.alloc(50 * 40 * 3)
    for (let i = 0; i < rgb.length; i++) rgb[i] = (i * 13) % 251
    await sharp(rgb, { raw: { width: 50, height: 40, channels: 3 } }).png().toFile(pngC)
    const svgD = path.join(src, 'drawing.svg')
    fs.writeFileSync(svgD, '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect x="5" y="5" width="30" height="20" fill="#336699"/></svg>')
    const pngE = path.join(src, 'channel.png')
    await sharp({ create: { width: 30, height: 30, channels: 3, background: { r: 90, g: 90, b: 90 } } }).png().toFile(pngE)
    const pngF = path.join(src, 'to be lost.png')
    await sharp({ create: { width: 30, height: 30, channels: 3, background: { r: 10, g: 200, b: 10 } } }).png().toFile(pngF)

    const idA = await importOne(db, root, tifA, 'image/tiff')
    const idB = await importOne(db, root, tifB, 'image/tiff')
    const idC = await importOne(db, root, pngC, 'image/png')
    const idD = await importOne(db, root, svgD, 'image/svg+xml')
    const idE = await importOne(db, root, pngE, 'image/png')
    const idF = await importOne(db, root, pngF, 'image/png')
    // the detector maximum is known for A (statistics recomputed with it), and A has an acquisition carrying the private fields
    db.prepare('UPDATE images SET saturation_value = 65535 WHERE id = ?').run(idA)
    db.prepare('DELETE FROM image_stats WHERE image_id = ?').run(idA)
    db.prepare(
      `INSERT INTO acquisitions (id, source_kind, source_name, source_sha256, instrument_vendor, instrument_model, acquired_at, scan_user, scan_comment, scan_area_name, raw_metadata_text, imported_at)
       VALUES ('acq1', 'licor-zip', ?, 'f00d', 'LI-COR', 'Odyssey CLx', '2026-11-03T10:00:00+01:00', 'SECRETUSER', 'SECRETCOMMENT', 'Area 1', 'SECRETRAW', '2026-11-04')`
    ).run(path.join(src, 'scan.zip'))
    db.prepare('UPDATE images SET acquisition_id = ? WHERE id = ?').run('acq1', idA)
    // E pretends to be one channel (index 1) of a multi-channel container: `.chan` beside it, the key = SHA-256("<file sha>:1")
    const storedE = await resolveOriginalPath(root, idE, (db.prepare('SELECT content_hash FROM images WHERE id = ?').get(idE) as { content_hash: string }).content_hash)
    writeChannelIndex(storedE, 1)
    const keyidE = channelKeyHash(await sha256Stream(storedE), 1)
    db.prepare('UPDATE images SET content_hash = ? WHERE id = ?').run(keyidE, idE)
    renameStoredToKey(storedE, idE, keyidE) // Prompt 273: the stored name carries the key's hash12, as a container import writes it (RN-1, Prompt 272)

    // ---------------- figure 1: A (axis-aligned, saturated pixels inside), A rotated 20°, C (colour), D (from SVG); figure 2: B at A's place, A elsewhere
    const fig1 = createBlankPanel(db, { parentId: null, title: 'Fig 1', numLanes: 3, notes: '', tagNames: [] }).id
    const geomA = { x: 16, y: 10, width: 20, height: 10, rotationDeg: 0 }
    const cA = addCrop(db, fig1, 0, idA, geomA)
    const cRot = addCrop(db, fig1, 0, idA, { x: 30, y: 20, width: 20, height: 10, rotationDeg: 20 })
    addCrop(db, fig1, 1, idC, { x: 5, y: 5, width: 20, height: 10, rotationDeg: 0 })
    addCrop(db, fig1, 1, idD, { x: 2, y: 2, width: 20, height: 10, rotationDeg: 0 })
    const fig2 = createBlankPanel(db, { parentId: null, title: 'Fig 2', numLanes: 3, notes: '', tagNames: [] }).id
    const cB = addCrop(db, fig2, 0, idB, geomA)
    const cFarA = addCrop(db, fig2, 0, idA, { x: 40, y: 30, width: 15, height: 8, rotationDeg: 0 })
    const cFarB = addCrop(db, fig2, 1, idB, { x: 40, y: 30, width: 15, height: 8, rotationDeg: 0 })

    // ---------------- 1. PNG export with its passport
    log.push('1. PNG export + passport')
    const file1 = path.join(out, 'Fig 1.png')
    const png = await exportedPng()
    const o1 = await writeFigureExport(db, root, { ...base, panelId: fig1, filePath: file1, format: 'png', data: png, layout: layoutOf(db, fig1), passportOn: true })
    check(o1.state === 'written' && o1.folderName === 'Fig 1 passport' && !o1.replaced, `outcome written to "Fig 1 passport" (${JSON.stringify(o1).slice(0, 160)})`)
    const dir1 = path.join(out, 'Fig 1 passport')
    const j1 = readJson(dir1)
    check(listDir(dir1).join() === 'legend.txt,passport.html,passport.json,passport.pdf,source', `folder holds passport.json, legend.txt, passport.html, passport.pdf, source/ (${listDir(dir1).join()})`)

    // ---------------- 1b. Prompt 163 (FP-9): the readable report
    const pdf = fs.readFileSync(path.join(dir1, 'passport.pdf'))
    const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length
    check(pdf.subarray(0, 5).toString('latin1') === '%PDF-', 'passport.pdf starts with %PDF')
    check(pages >= Math.ceil(j1.panels.length / 3), `passport.pdf has at least one page per 3 panels: ${pages} page(s) for ${j1.panels.length} panels (asserted >= ${Math.ceil(j1.panels.length / 3)})`)
    check(JSON.stringify(j1.reportFiles) === JSON.stringify(['passport.html', 'passport.pdf']) && j1.warnings === undefined && j1.passportVersion === 1, 'passport.json lists reportFiles; no warnings; passportVersion 1')
    const embeddedJ1 = JSON.parse(readPassportFromPng(new Uint8Array(fs.readFileSync(file1)))!) as PassportJson
    check(embeddedJ1.reportFiles === undefined, 'the embedded copy has no reportFiles (written before the report)')
    const viewer = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } })
    await viewer.loadFile(path.join(dir1, 'passport.html'))
    const opened = JSON.parse(String(await viewer.webContents.executeJavaScript('JSON.stringify({ title: document.title, panels: document.querySelectorAll(".panel").length, markers: document.querySelectorAll(".marker").length, imgs: [...document.images].map((i) => [i.getAttribute("src"), i.complete && i.naturalWidth > 0]) })'))) as { title: string; panels: number; markers: number; imgs: Array<[string, boolean]> }
    viewer.destroy()
    check(opened.title === 'Figure Passport - Fig 1' && opened.panels === 4 && opened.markers === 4, `passport.html opens: title, 4 panel blocks, 4 markers (${opened.title}, ${opened.panels}, ${opened.markers})`)
    check(opened.imgs.length > 0 && opened.imgs.every(([, ok]) => ok), `every image in passport.html loads from the folder by relative path (${opened.imgs.map(([src, ok]) => `${src}=${ok}`).join(', ')})`)
    log.push(`    (the PDF of 4 panels has ${pages} pages, ${pdf.length} bytes)`)
    check(j1.panels.length === 4 && j1.panels.map((p) => p.panel).join() === 'P1,P2,P3,P4' && j1.panels[0].cellId === cA && j1.panels[1].cellId === cRot, 'P1..P4 in reading order')
    check(j1.sources.length === 3 && j1.sources.map((s) => s.contentHashKind).join() === 'file,file,svg-source', `three distinct sources (${j1.sources.map((s) => s.contentHashKind).join()})`)
    const sA = j1.sources[0]
    const copiedA = path.join(dir1, sA.file!.fileName)
    check(sA.file!.fileName === 'source/01_blot A.tif' && fs.existsSync(copiedA), 'source/01_blot A.tif copied')
    check((await sha256Stream(copiedA)) === (db.prepare('SELECT content_hash FROM images WHERE id = ?').get(idA) as { content_hash: string }).content_hash && sA.status === 'matches', 'copied bytes SHA-256 = content_hash (status matches)')
    check(fs.readFileSync(copiedA).equals(fs.readFileSync(tifA)), 'the copy is the original file, unchanged')
    check(j1.sources[2].status === 'not-checkable' && /SVG was not kept/.test(j1.sources[2].statusNote ?? '') && j1.sources[2].file!.fileName.endsWith('.png'), 'the SVG-sourced image: copied PNG, not checkable, said so')
    for (const s of j1.sources) {
      const pic = path.join(dir1, s.cropsPicture!)
      const meta = await sharp(pic).metadata()
      check(fs.existsSync(pic) && meta.format === 'png' && Math.max(meta.width ?? 0, meta.height ?? 0) <= 2000, `${s.cropsPicture} written (${meta.width}x${meta.height})`)
    }
    const plainA = await sharp(path.join(dir1, sA.cropsPicture!)).raw().toBuffer()
    check(plainA.length > 0 && sA.panels.join() === 'P1,P2', 'the crops picture of A carries P1 and P2')
    const p1 = j1.panels[0]
    check(p1.cropPixels !== null && p1.cropPixels.sampleType === 'uint16le' && p1.cropPixels.channels === 1 && p1.cropPixels.box.width === 20 && p1.cropPixels.box.height === 10 && !p1.cropPixels.boxIsBoundingBoxOfRotatedFrame, `crop A: native uint16 box 20x10 (${JSON.stringify(p1.cropPixels?.box)})`)
    check(j1.panels[1].cropPixels?.boxIsBoundingBoxOfRotatedFrame === true && (j1.panels[1].cropPixels?.box.width ?? 0) > 20, 'rotated crop: the bounding box, flagged')
    check(p1.saturation.withinCropBox === 8 && (p1.saturation.wholeImage?.count ?? -1) === 8, `saturation: 8 samples at 65,535 in the box and in the image (${p1.saturation.withinCropBox} / ${p1.saturation.wholeImage?.count})`)
    check(j1.panels[2].renderedAs === 'colour' && p1.renderedAs === 'greyscale', 'RGB source rendered in colour, 16-bit grey in greyscale')
    check(p1.acquisition?.vendor === 'LI-COR' && p1.acquisition.sourceFileName === 'scan.zip', 'acquisition facts present; source file name without its folder')
    const sidecar = fs.readFileSync(path.join(dir1, 'passport.json'), 'utf8')
    const paths = [root, src, out, os.tmpdir()].flatMap((p) => [p, p.replace(/\\/g, '/'), p.replace(/\\/g, '\\\\')])
    check(!/SECRETUSER|SECRETCOMMENT|SECRETRAW/.test(sidecar), 'privacy: scan_user / scan_comment / raw_metadata_text never written')
    check(paths.every((p) => !sidecar.includes(p)), 'privacy: no absolute path in passport.json')
    const fileBytes = fs.readFileSync(file1)
    check(j1.exportedFile?.name === 'Fig 1.png' && j1.exportedFile.sizeBytes === fileBytes.length && j1.exportedFile.sha256 === (await sha256Stream(file1)), 'exportedFile: name, size and SHA-256 of the written file')
    const embedded = JSON.parse(readPassportFromPng(new Uint8Array(fileBytes))!) as PassportJson
    check(embedded.copy === 'embedded' && embedded.exportedFile?.sha256 === null && JSON.stringify({ ...embedded, copy: 'sidecar', exportedFile: j1.exportedFile, reportFiles: j1.reportFiles }) === JSON.stringify(j1), 'embedded PNG copy = passport.json minus the file hash / size and the folder-only reportFiles (Prompt 163)')
    check(listPngChunks(new Uint8Array(fileBytes)).every((c) => c.crcOk), 'exported PNG: every CRC valid')
    const dens = readPngDensity(new Uint8Array(fileBytes))
    check(dens?.x === 11811 && dens.y === 11811 && (await sharp(fileBytes).metadata()).density === 300, 'Prompt 192: the exported PNG declares 300 dpi (pHYs 11811 x 11811 per metre)')
    check((await sharp(fileBytes).raw().toBuffer()).equals(await sharp(Buffer.from(png)).raw().toBuffer()), 'exported PNG pixels identical to the rendered PNG')
    const legend = fs.readFileSync(path.join(dir1, 'legend.txt'), 'utf8')
    check(legend.includes('P1, P2: cropped from 16-bit scans (LI-COR Odyssey CLx, 3 Nov 2026)') && legend.includes('Uncropped source images are provided.') && legend.includes('8 pixels'), `legend.txt (${legend.split('\n')[2]})`)
    check(listDir(out).filter((n) => n.startsWith('.')).length === 0, 'no temporary folder left behind')

    // ---------------- 2. same figure, same file: replaced; cropPixelsSha256 stable
    log.push('2. re-export replaces; hashes stable')
    const o2 = await writeFigureExport(db, root, { ...base, panelId: fig1, filePath: file1, format: 'png', data: png, layout: layoutOf(db, fig1), passportOn: true })
    const j2 = readJson(dir1)
    check(o2.state === 'written' && o2.replaced && o2.folderName === 'Fig 1 passport' && j2.passportId !== j1.passportId, 'same figure to the same file: the folder is replaced (new passportId)')
    check(listDir(out).filter((n) => n.includes('passport')).join() === 'Fig 1 passport', 'still exactly one passport folder')
    check(j2.panels.every((p, i) => p.cropPixels?.sha256 === j1.panels[i].cropPixels?.sha256), 'cropPixelsSha256 identical across two runs')

    // ---------------- 3. another figure to the same file name: ` (2)`; a 1-sample change changes the hash, only inside the box
    log.push('3. another figure -> (2); 1-sample change')
    const o3 = await writeFigureExport(db, root, { ...base, panelId: fig2, filePath: file1, format: 'png', data: png, layout: layoutOf(db, fig2), passportOn: true })
    check(o3.state === 'written' && o3.folderName === 'Fig 1 passport (2)' && !o3.replaced, `another figure's passport gets " (2)" (${o3.state === 'written' ? o3.folderName : o3.state})`)
    check(readJson(dir1).figure.id === fig1, 'the first figure\'s passport is untouched')
    const j3 = readJson(path.join(out, 'Fig 1 passport (2)'))
    const hashOf = (j: PassportJson, cellId: string): string | undefined => j.panels.find((p) => p.cellId === cellId)?.cropPixels?.sha256
    check(hashOf(j3, cB) !== undefined && hashOf(j3, cB) !== hashOf(j1, cA), 'one sample changed inside the box: cropPixelsSha256 differs')
    check(hashOf(j3, cFarA) !== undefined && hashOf(j3, cFarA) === hashOf(j3, cFarB), 'same region of A and B away from the change: equal hashes')

    // ---------------- 4. setting off: no passport, no metadata
    log.push('4. setting off')
    const fileOff = path.join(out, 'off.png')
    const oOff = await writeFigureExport(db, root, { ...base, panelId: fig1, filePath: fileOff, format: 'png', data: png, layout: layoutOf(db, fig1), passportOn: false })
    check(oOff.state === 'off' && fs.readFileSync(fileOff).equals(Buffer.from(setPngDensity(png))) && readPngDensity(new Uint8Array(fs.readFileSync(fileOff)))?.x === 11811 && !fs.existsSync(path.join(out, 'off passport')), 'setting off: the bytes as rendered plus the 300 dpi tag (Prompt 192: the one change the writer makes to a figure PNG), no folder')
    check(readPassportFromPng(new Uint8Array(fs.readFileSync(fileOff))) === null, 'setting off: no embedded passport')

    // ---------------- 5. forced failure: the image stays, no half folder
    log.push('5. forced failure')
    const fileFail = path.join(out, 'fail.png')
    const oFail = await writeFigureExport(db, root, { ...base, panelId: fig1, filePath: fileFail, format: 'png', data: png, layout: layoutOf(db, fig1), passportOn: true, failAt: 'finalize' })
    check(oFail.state === 'failed' && /forced failure/.test(oFail.reason), 'the passport failure is reported')
    check(fs.existsSync(fileFail) && fs.statSync(fileFail).size > 0, 'the figure file is still written')
    check(!listDir(out).some((n) => n.startsWith('fail passport') || n.startsWith('.')), `no passport folder and no temporary folder left (${listDir(out).join(' | ')})`)

    // ---------------- 6. SVG
    log.push('6. SVG export')
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="20" viewBox="0 0 30 20"><rect width="10" height="10"/></svg>'
    const oSvg = await writeFigureExport(db, root, { ...base, panelId: fig1, filePath: path.join(out, 'Fig 1.svg'), format: 'svg', data: svg, layout: layoutOf(db, fig1, 1), passportOn: true })
    const svgText = fs.readFileSync(path.join(out, 'Fig 1.svg'), 'utf8')
    const svgJson = JSON.parse(readPassportFromSvg(svgText)!) as PassportJson
    check(oSvg.state === 'written' && oSvg.folderName === 'Fig 1 passport' && oSvg.replaced, 'Fig 1.svg shares the stem: same figure, so the folder is replaced')
    check(svgJson.export.format === 'svg' && svgJson.export.scale === 1 && svgText.replace(/<metadata id="blotstudio-passport">[\s\S]*?<\/metadata>/, '') === svg, 'SVG: the metadata is the only change')

    // ---------------- 7. container-channel and missing original
    log.push('7. container channel; missing original')
    const fig3 = createBlankPanel(db, { parentId: null, title: 'Fig 3', numLanes: 3, notes: '', tagNames: [] }).id
    addCrop(db, fig3, 0, idE, { x: 2, y: 2, width: 10, height: 5, rotationDeg: 0 })
    addCrop(db, fig3, 0, idF, { x: 2, y: 2, width: 10, height: 5, rotationDeg: 0 })
    fs.rmSync(await resolveOriginalPath(root, idF, (db.prepare('SELECT content_hash FROM images WHERE id = ?').get(idF) as { content_hash: string }).content_hash))
    const o7 = await writeFigureExport(db, root, { ...base, panelId: fig3, filePath: path.join(out, 'Fig 3.png'), format: 'png', data: png, layout: layoutOf(db, fig3), passportOn: true })
    const j7 = readJson(path.join(out, 'Fig 3 passport'))
    check(j7.sources[0].contentHashKind === 'container-channel' && j7.sources[0].channelIndex === 1 && j7.sources[0].status === 'matches', `container channel: SHA-256("<file>:1") = content_hash (${j7.sources[0].status})`)
    check(j7.sources[1].status === 'missing' && j7.sources[1].file === null && j7.panels[1].cropPixels === null, 'missing original: listed as missing, nothing copied')
    check(o7.state === 'written' && o7.warnings.some((w) => /missing/.test(w)) && /except 1 missing/.test(j7.legend.legendText), 'missing original: warned (toast) and stated in the legend; the rest written')

    // ---------------- 8. passport-only export
    log.push('8. passport-only')
    const only = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-passport-only-'))
    const o8 = await writePassportOnly(db, root, { panelId: fig1, folder: only, layout: layoutOf(db, fig1, 1), failedCropCells: 0, sourceChangedSinceLock: false, appVersion: '0.2.2' })
    const j8 = readJson(path.join(only, 'Fig 1 passport'))
    check(o8.state === 'written' && j8.exportedFile === null && j8.export.format === null && j8.panels[0].rectInExport === null && j8.panels[0].cropPixels !== null, 'passport-only: exportedFile null, no format, pixels still hashed')
    const html8 = fs.readFileSync(path.join(only, 'Fig 1 passport', 'passport.html'), 'utf8')
    check(JSON.stringify(j8.reportFiles) === JSON.stringify(['passport.html', 'passport.pdf']) && html8.includes('Passport-only export') && !html8.includes('src="../'), 'passport-only: html + pdf written; the figure is replaced by one line; panels show their maps')
    fs.rmSync(only, { recursive: true, force: true })

    // ---------------- 9. locked figure reports the numbers it renders with
    log.push('9. locked figure')
    const before = readJson(dir1).panels[0].display
    check(lockFigurePanel(db, fig1).ok, 'figure locked')
    // an edit made behind a lock - possible before Prompt 178, refused since (LK-2); the fixture lifts locked_at around it and keeps the snapshot
    const lockedAt9 = (db.prepare('SELECT locked_at FROM figure_panels WHERE id = ?').get(fig1) as { locked_at: string }).locked_at
    db.prepare('UPDATE figure_panels SET locked_at = NULL WHERE id = ?').run(fig1)
    updateDisplay(db, idA, { min: before.min + 500, max: before.max - 500, gamma: 1.5 })
    db.prepare('UPDATE figure_panels SET locked_at = ? WHERE id = ?').run(lockedAt9, fig1)
    await writeFigureExport(db, root, { ...base, panelId: fig1, filePath: path.join(out, 'locked.png'), format: 'png', data: png, layout: layoutOf(db, fig1), passportOn: true })
    const j9 = readJson(path.join(out, 'locked passport'))
    check(j9.figure.lockedAt !== null && j9.panels[0].display.fromLockSnapshot && j9.panels[0].display.min === before.min && j9.panels[0].display.gamma === 1, 'locked: the snapshot numbers, not the edited ones')

    // ---------------- 10. Copy legend text; Copy as never reaches the passport
    log.push('10. legend text; Copy as untouched')
    const text = await figureLegendText(db, root, fig1, null, '0.2.2')
    check(text.startsWith('Figure legend\n\nP1') && text.includes('Methods') && text.includes('Uncropped source images are provided.'), 'Copy legend text: legend + methods')
    const grid = fs.readFileSync(path.join(__dirname, '../../src/renderer/src/components/figures/FigureGridCanvas.tsx'), 'utf8')
    const copyAs = grid.slice(grid.indexOf('const handleCopyAs = async'), grid.indexOf('const toggleLock = (): void'))
    // IR-8 (Prompt 239) changed this deliberately: a Copy now writes the LIBRARY copy of its passport (after the clipboard write); the clipboard picture still carries no metadata
    check(copyAs.length > 100 && /copyImageToClipboard\(buffer(, background === 'transparent')?\)/.test(copyAs) && !/embedPassport/.test(copyAs) && /window\.api\.passport\s*\.writeForCopy\(/.test(copyAs), 'My Figures Copy as: no metadata on the clipboard; IR-8: the library copy of its passport is written')
    const gallery = fs.readFileSync(path.join(__dirname, '../../src/renderer/src/components/gallery/galleryActions.ts'), 'utf8')
    const galleryCopy = gallery.slice(gallery.indexOf('export async function copyFigures'), gallery.indexOf('export type SaveFormat'))
    check(galleryCopy.length > 100 && !/passport/i.test(galleryCopy), 'Gallery Copy / Copy as one image / Copy as SVG: no passport')
    const exportIpc = fs.readFileSync(path.join(__dirname, '../../src/main/ipc/exportIpc.ts'), 'utf8')
    check(!/passport/i.test(exportIpc), 'clipboard IPC untouched')

    // ---------------- 12. Prompt 163: the PDF timeout path (forced) still finalizes with html + json and a warning; no temp folder, no window left
    log.push('12. PDF timeout (forced)')
    const oT = await writeFigureExport(db, root, { ...base, panelId: fig2, filePath: path.join(out, 'timeout.png'), format: 'png', data: png, layout: layoutOf(db, fig2), passportOn: true, pdfTimeoutMs: 1 })
    const dirT = path.join(out, 'timeout passport')
    const jT = readJson(dirT)
    check(oT.state === 'written' && oT.warnings.some((w) => /^PDF not written: timed out/.test(w)), `outcome written, its warnings carry the PDF failure (${oT.state === 'written' ? oT.warnings.join(' | ') : oT.state})`)
    check(JSON.stringify(jT.reportFiles) === JSON.stringify(['passport.html']) && (jT.warnings ?? []).some((w) => /^PDF not written: timed out/.test(w)), `passport.json: reportFiles = [passport.html] and the warning (${JSON.stringify(jT.warnings)})`)
    check(fs.existsSync(path.join(dirT, 'passport.html')) && !fs.existsSync(path.join(dirT, 'passport.pdf')) && fs.existsSync(path.join(dirT, 'legend.txt')), 'html + json + legend written, no pdf')
    await new Promise((resolve) => setTimeout(resolve, 300))
    check(BrowserWindow.getAllWindows().length === 0, `no printing window left open (${BrowserWindow.getAllWindows().length})`)
    check(listDir(out).every((n) => !n.includes('.tmp-') && !n.includes('.old-')), `no temporary folder left (${listDir(out).join(', ')})`)

    // ---------------- 11. Prompt 179 (RN-1, RN-4): Replace makes a NEW image and writes no replacement record; records written before 179 still reach the passport
    log.push('11. Replace as a new image (Prompt 179); old replacement records (Prompt 162)')
    const pngC2 = path.join(src, 'colour v2.png')
    await sharp({ create: { width: 50, height: 40, channels: 3, background: { r: 30, g: 60, b: 90 } } }).png().toFile(pngC2)
    const refused = await replaceImage(db, root, { imageId: idC, filePath: pngC2, mode: 'keep' })
    check(!refused.ok && refused.reason === 'Unlock "Fig 1" first', `RN-7: refused while Fig 1 (locked in 9) shows the image (${refused.ok ? 'ok' : refused.reason})`)
    check(unlockFigurePanel(db, fig1).ok, 'Fig 1 unlocked')
    const rC = await replaceImage(db, root, { imageId: idC, filePath: pngC2, mode: 'keep' })
    check(rC.ok, `colour.png replaced by "colour v2.png" (${rC.ok ? 'ok' : rC.reason})`)
    const newC = rC.ok ? rC.newImageId : idC
    check((db.prepare('SELECT COUNT(*) AS n FROM image_replacements').get() as { n: number }).n === 0, 'RN-4: no replacement record is written')
    await writeFigureExport(db, root, { ...base, panelId: fig1, filePath: path.join(out, 'replaced.png'), format: 'png', data: png, layout: layoutOf(db, fig1), passportOn: true })
    const j11 = readJson(path.join(out, 'replaced passport'))
    const pC = j11.panels.find((p) => p.image.id === newC)
    check(newC !== idC && pC?.image.originalFileName === 'colour v2.png' && !j11.panels.some((p) => p.image.id === idC), `the figure's panel now shows the new image (${pC?.image.originalFileName})`)
    check(j11.panels.every((p) => !('replacements' in p)) && !j11.legend.legendText.includes('source file replaced'), 'no replacements field and no legend clause for a 179 Replace')
    // a record written by a pre-179 Replace (inserted by hand here, as RI-1 wrote it) is still read into the panel and the legend
    const replacedAt = '2026-11-30T10:00:00.000Z'
    db.prepare(
      `INSERT INTO image_replacements (id, image_id, replaced_at, old_file_name, old_sha256, old_size_bytes, old_width, old_height, new_file_name, new_sha256, new_size_bytes, new_width, new_height, positions, clamped_count)
       VALUES ('rec-old', ?, ?, 'colour.png', ?, 100, 50, 40, 'colour v2.png', ?, 120, 50, 40, 'kept', 0)`
    ).run(newC, replacedAt, 'a'.repeat(64), pC?.image.contentHash ?? '')
    await writeFigureExport(db, root, { ...base, panelId: fig1, filePath: path.join(out, 'oldrecord.png'), format: 'png', data: png, layout: layoutOf(db, fig1), passportOn: true })
    const jOld = readJson(path.join(out, 'oldrecord passport'))
    const pOld = jOld.panels.find((p) => p.image.id === newC)
    const rec = pOld?.replacements?.[0]
    check(pOld?.replacements?.length === 1 && rec?.oldFileName === 'colour.png' && rec?.newFileName === 'colour v2.png' && rec?.positions === 'kept' && !('id' in (rec ?? {})), `an old record still reaches the passport (${JSON.stringify(rec)})`)
    const legendOld = fs.readFileSync(path.join(out, 'oldrecord passport', 'legend.txt'), 'utf8')
    check(legendOld.includes(`source file replaced on ${replacementDateText(replacedAt)}; crop positions kept`), `and its legend clause (${legendOld.split(/\r?\n/).find((l) => l.includes('replaced'))})`)
    check(!readJson(dir1).legend.legendText.includes('replaced'), 'the earlier passport (before the replacement) has no such clause')

    // the report sample: the folder listing with sizes and the JSON (trimmed)
    log.push('--- sample: Fig 1 passport/ (after the SVG export replaced it)')
    log.push(...listing(dir1).map((l) => `    ${l}`))
    const sample = readJson(dir1)
    log.push('--- sample passport.json (trimmed: first panel, first source)')
    log.push(JSON.stringify({ ...sample, panels: [sample.panels[0]], sources: [sample.sources[0]] }, null, 2))
  } finally {
    db.close()
    // BS_PASSPORT_KEEP=1 keeps the temporary output folder (to look at the marked-up pictures); the library and sources are always removed
    if (process.env.BS_PASSPORT_KEEP === '1') log.push(`kept: ${out}`)
    for (const d of process.env.BS_PASSPORT_KEEP === '1' ? [root, src] : [root, src, out]) fs.rmSync(d, { recursive: true, force: true })
  }
}

// the printing / viewing windows are the only windows here: closing the last one must not quit the test (the app always has its main window)
app.on('window-all-closed', () => undefined)
void app.whenReady().then(async () => {
  try {
    await run()
    for (const line of log) console.log(line)
    if (failures > 0) {
      console.log(`verify-passport-db: ${failures} check(s) FAILED`)
      app.exit(1)
      return
    }
    console.log('verify-passport-db: all checks passed')
    app.exit(0)
  } catch (error) {
    for (const line of log) console.log(line)
    console.error(error)
    app.exit(1)
  }
})
