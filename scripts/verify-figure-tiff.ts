// Prompt 175 (spec Rev 277 FA-1) - `Export figure ▾` > `as TIFF`, on a SYNTHETIC library in a temporary folder (never a user library):
//   the TIFF's pixels equal the PNG export's; LZW; RGB on white, no alpha; 300 dpi (user decision); the passport sidecar is written and the SAME passport is
//   in the TIFF's ImageDescription tag (270); the readable report shows a PNG of the same pixels (a browser cannot show a TIFF); `Verify passport` reads a
//   TIFF; setting off = no tag 270 and no folder; the description writer leaves every pixel and tag in place and replaces an older passport; TIFF stays out of
//   Copy as, the Gallery clipboard copy and review packages. Prompt 186 (GA-1): the Gallery's `Save to folder` ALSO offers TIFF (same encoder, 300 dpi, passport embedded), so that
//   part of the old "TIFF stays out of the Gallery" check is replaced by: Save to folder may write TIFF; the clipboard copies and the review package still may not.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-figure-tiff.js
import { app } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { createAnnotation } from '../src/main/db/annotationRepository'
import { createBlankPanel, getPanelWithContents, insertCropIntoCell } from '../src/main/db/figurePanelRepository'
import { writeFigureExport } from '../src/main/passport/exportWithPassport'
import { loadPassportInput } from '../src/main/passport/verifyPassport'
import { FIGURE_TIFF_DPI, figurePngToTiff } from '../src/main/export/figureTiff'
import { backgroundOf, folderFormatOf } from '../src/main/ipc/passportIpc'
import { FIGURE_SAVE_FORMATS } from '../src/renderer/src/components/figures/finishMenu'
import { uniqueFileNames } from '../src/shared/galleryFileNames'
import { readTiffTagTable, tagNumber } from '../src/main/import/formats/tiffTags'
import { embedPassportInTiff, readPassportFromTiff, readTiffDescription } from '../src/shared/passport/tiffPassport'
import { isLayoutVisible } from '../src/shared/figureLayout'
import { PASSPORT_TIFF_PREVIEW_NAME, type ExportLayoutRecord, type PassportJson } from '../src/shared/passport/passportTypes'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const read = (rel: string): string => fs.readFileSync(path.join(process.cwd(), rel), 'utf8')

// The figure PNG as the renderer makes it: opaque, on white, varied pixels (EX-2)
async function figurePng(w: number, h: number): Promise<Uint8Array> {
  const px = Buffer.alloc(w * h * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      const inside = x > 10 && x < w - 10 && y > 8 && y < h - 8
      px[i] = inside ? (x * 7 + y * 3) % 256 : 255
      px[i + 1] = inside ? (x * 11) % 256 : 255
      px[i + 2] = inside ? (y * 13) % 256 : 255
      px[i + 3] = 255
    }
  }
  return new Uint8Array(await sharp(px, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer())
}

async function rgbOf(bytes: Uint8Array | Buffer): Promise<{ data: Buffer; channels: number; width: number; height: number }> {
  const { data, info } = await sharp(Buffer.from(bytes)).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  return { data, channels: info.channels, width: info.width, height: info.height }
}

function tagsOf(file: string): Map<number, number | null> {
  const t = readTiffTagTable(file)
  const out = new Map<number, number | null>()
  if (!t) return out
  for (const tag of t.tags.keys()) out.set(tag, tagNumber(t, tag))
  return out
}

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-175-lib-'))
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-175-src-'))
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-175-out-'))
  const db = openOrCreateProjectDatabase(root)
  try {
    // ---------------- 1. the encoder alone
    log.push('1. PNG -> TIFF (sharp)')
    const png = await figurePng(90, 60)
    const tiff = await figurePngToTiff(png)
    const tFile = path.join(out, 'plain.tif')
    fs.writeFileSync(tFile, tiff)
    const tags = tagsOf(tFile)
    check(tags.get(259) === 5, `LZW (Compression 259 = ${tags.get(259)})`)
    check(tags.get(262) === 2 && tags.get(277) === 3 && !tags.has(338), `RGB, 3 samples, no alpha (262 = ${tags.get(262)}, 277 = ${tags.get(277)}, ExtraSamples ${tags.has(338) ? 'present' : 'absent'})`)
    check(FIGURE_TIFF_DPI === 300 && Math.abs((tags.get(282) ?? 0) - 300) < 0.01 && Math.abs((tags.get(283) ?? 0) - 300) < 0.01 && tags.get(296) === 2, `300 dpi, unit inch (282 = ${tags.get(282)}, 283 = ${tags.get(283)}, 296 = ${tags.get(296)})`)
    const a = await rgbOf(png)
    const b = await rgbOf(tiff)
    check(a.width === b.width && a.height === b.height && b.channels === 3 && a.data.equals(b.data), 'the TIFF pixels equal the PNG pixels exactly')
    check(readTiffDescription(new Uint8Array(tiff)) === null, 'sharp writes no description of its own')

    // ---------------- 2. the description writer
    log.push('2. the ImageDescription writer')
    const text = JSON.stringify({ passportId: 'p-1', note: 'Grüße, µm, 漢字' })
    const once = embedPassportInTiff(new Uint8Array(tiff), text)
    check(readPassportFromTiff(once) === text, 'the passport text reads back (UTF-8 kept)')
    check((await rgbOf(once)).data.equals(b.data), 'embedding changes no pixel (libvips decodes the same)')
    const onceFile = path.join(out, 'once.tif')
    fs.writeFileSync(onceFile, once)
    const t1 = tagsOf(onceFile)
    check([259, 262, 277, 282, 283, 296].every((tag) => t1.get(tag) === tags.get(tag)), 'every other tag keeps its value')
    const twice = embedPassportInTiff(once, JSON.stringify({ passportId: 'p-2' }))
    const twiceFile = path.join(out, 'twice.tif')
    fs.writeFileSync(twiceFile, twice)
    const t2 = readTiffTagTable(twiceFile)
    check(readPassportFromTiff(twice) === '{"passportId":"p-2"}' && t2 !== null && [...t2.tags.keys()].filter((k) => k === 270).length === 1, 'a second passport REPLACES the first (one tag 270)')
    const keys = t2 ? [...t2.tags.keys()] : []
    check(keys.every((k, i) => i === 0 || keys[i - 1] < k), 'the tags stay in ascending order')
    check(readPassportFromTiff(embedPassportInTiff(new Uint8Array(tiff), 'not a passport')) === null, 'a description that is not a passport is not read as one')

    // ---------------- 3. the real export, passport on
    log.push('3. writeFigureExport, format tiff, passport on')
    const scan = path.join(src, 'blot.png')
    await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 80, g: 80, b: 80 } } }).png().toFile(scan)
    const imp = await commitImport(db, root, [{ path: scan, fileSizeBytes: fs.statSync(scan).size, hash: await sha256Stream(scan), mimeType: 'image/png' }], null)
    const imageId = imp.imageIds[0]
    const fig = createBlankPanel(db, { parentId: null, title: 'Fig T', numLanes: 2, notes: '', tagNames: [] }).id
    const c0 = getPanelWithContents(db, fig)!
    const groups = new Map(c0.groups.map((g) => [g.id, g]))
    const cell = c0.cells.filter((x) => x.content_type === 'empty' && isLayoutVisible(x, groups)).sort((x, y) => x.column_start - y.column_start)[0]
    const ann = createAnnotation(db, { imageId, tool: 'rectangle', geometry: { x: 4, y: 4, width: 20, height: 10, rotationDeg: 0 } })
    insertCropIntoCell(db, cell.id, ann.id, 100)
    const c1 = getPanelWithContents(db, fig)!
    const crop = c1.cells.find((x) => x.content_type === 'crop')!
    const layout: ExportLayoutRecord = {
      scale: 3,
      bleedLeft: 0,
      bleedTop: 0,
      widthPx: 90,
      heightPx: 60,
      crops: [{ cellId: crop.id, rowIndex: 0, columnStart: crop.column_start, rect: { x: 0, y: 0, width: 100, height: crop.frame_height_px ?? 50 }, cellWidth: 100, rendered: true, cropOutputPxPerFigureUnit: 3 }],
      mwLabels: []
    }
    const file = path.join(out, 'Fig T.tif')
    const outcome = await writeFigureExport(db, root, { panelId: fig, filePath: file, format: 'tiff', data: png, layout, failedCropCells: 0, sourceChangedSinceLock: false, background: 'white', appVersion: '0.2.2', passportOn: true })
    check(outcome.state === 'written', `the passport is written (${outcome.state}${outcome.state === 'failed' ? `: ${outcome.reason}` : ''})`)
    const written = new Uint8Array(fs.readFileSync(file))
    check((await rgbOf(written)).data.equals(b.data), 'the exported TIFF has the PNG export\'s pixels')
    const wt = tagsOf(file)
    check(wt.get(259) === 5 && wt.get(262) === 2 && Math.abs((wt.get(282) ?? 0) - 300) < 0.01, 'the exported TIFF is LZW, RGB, 300 dpi')
    // GA-1 (Prompt 186): the Gallery's `Save to folder` names each file with uniqueFileNames(titles, 'tif') and calls this same writer for each figure
    const galleryNames = uniqueFileNames(['Fig T', 'Fig T'], 'tif')
    check(galleryNames.join('|') === 'Fig T.tif|Fig T (2).tif', `GA-1: Save to folder names TIFFs <figure>.tif, never overwriting (${galleryNames.join(' | ')})`)
    const folderOut = path.join(out, 'gallery-save')
    fs.mkdirSync(folderOut)
    for (const name of galleryNames) {
      const o = await writeFigureExport(db, root, { panelId: fig, filePath: path.join(folderOut, name), format: 'tiff', data: png, layout, failedCropCells: 0, sourceChangedSinceLock: false, background: 'white', appVersion: '0.2.2', passportOn: true })
      const bytes = new Uint8Array(fs.readFileSync(path.join(folderOut, name)))
      const embedded = readPassportFromTiff(bytes)
      check(o.state === 'written' && (await rgbOf(bytes)).data.equals(b.data) && embedded !== null && embedded.includes('"passportId"'), `GA-1: ${name} in a folder: the PNG's pixels, the passport embedded and a passport folder beside it`)
    }
    if (outcome.state === 'written') {
      const folder = path.join(out, outcome.folderName)
      const sidecar = JSON.parse(fs.readFileSync(path.join(folder, 'passport.json'), 'utf8')) as PassportJson
      const embedded = JSON.parse(readPassportFromTiff(written) ?? 'null') as PassportJson | null
      check(embedded !== null && embedded.passportId === sidecar.passportId && embedded.figure.id === sidecar.figure.id, 'the description holds the same passport as the sidecar (passportId, figure)')
      check(sidecar.export.format === 'tiff', `the passport says format tiff (${sidecar.export.format})`)
      const sha = crypto.createHash('sha256').update(written).digest('hex')
      check(sidecar.exportedFile?.name === 'Fig T.tif' && sidecar.exportedFile.sha256 === sha, 'the sidecar records the TIFF file and its SHA-256 (after embedding)')
      const preview = path.join(folder, PASSPORT_TIFF_PREVIEW_NAME)
      check(fs.existsSync(preview) && Buffer.from(png).equals(fs.readFileSync(preview)), `the passport folder holds ${PASSPORT_TIFF_PREVIEW_NAME} = the PNG of the same pixels`)
      const html = fs.readFileSync(path.join(folder, 'passport.html'), 'utf8')
      check(html.includes(`src="${PASSPORT_TIFF_PREVIEW_NAME}"`) && !html.includes('src="../Fig%20T.tif"'), 'the readable report shows the PNG, not the TIFF')
      const loaded = loadPassportInput(file)
      check(!('error' in loaded) && loaded.json.passportId === sidecar.passportId, '`Verify passport` accepts the TIFF and finds its passport')
    }

    // ---------------- 4. setting off
    log.push('4. passport setting off')
    const offFile = path.join(out, 'Off.tif')
    const off = await writeFigureExport(db, root, { panelId: fig, filePath: offFile, format: 'tiff', data: png, layout, failedCropCells: 0, sourceChangedSinceLock: false, background: 'white', appVersion: '0.2.2', passportOn: false })
    const offBytes = new Uint8Array(fs.readFileSync(offFile))
    check(off.state === 'off' && readTiffDescription(offBytes) === null && !fs.readdirSync(out).some((n) => n.startsWith('Off passport')), 'no tag 270 and no passport folder')
    check((await rgbOf(offBytes)).data.equals(b.data) && tagsOf(offFile).get(259) === 5, 'still the same pixels, LZW')

    // ---------------- 5. where TIFF must not appear
    log.push('5. TIFF only in `Finish ▾` > Save')
    const grid = read('src/renderer/src/components/figures/FigureGridCanvas.tsx')
    // Prompt 188 (FN-1) CHANGED THIS CHECK: `Export figure ▾` > `as TIFF` is now the Format row of `Finish ▾` (PNG | SVG | TIFF), remembered, used by both Save entries
    // Prompt 284 (K-12) CHANGED THIS CHECK: the format row is its own component (FormatRow.tsx), shared with the Gallery's right-click menu
    const formatRow = read('src/renderer/src/components/figures/FormatRow.tsx')
    check(FIGURE_SAVE_FORMATS.includes('tiff') && /FIGURE_SAVE_FORMATS\.map\(\(f\) =>/.test(formatRow) && /<FormatRow /.test(grid) && /writeFigureFile\(\{[^}]*format,/.test(grid) && /writeFigureInLibrary\(\{[^}]*format,/.test(grid), 'the Finish menu offers TIFF as a format and both Save entries write it')
    const ipc = read('src/main/ipc/passportIpc.ts')
    const inFolder = ipc.slice(ipc.indexOf("'passport:writeFigureInFolder'"))
    // GA-1 (Prompt 186) CHANGED THIS CHECK. It used to assert that writeFigureInFolder - the writer behind the Gallery's `Save to folder` - stays PNG / SVG. `Save to folder` now also
    // offers TIFF, through the same writeFigureExport as `as TIFF`. What must STILL be PNG / SVG only: the review package (createPackage.ts calls writeFigureExport itself with format 'png',
    // never this handler) and the clipboard copies.
    check(/const format = folderFormatOf\(request\.format\)/.test(inFolder) && folderFormatOf('tiff') === 'tiff' && folderFormatOf('svg') === 'svg' && folderFormatOf('png') === 'png' && folderFormatOf('gif') === 'png' && folderFormatOf(undefined) === 'png', 'GA-1: `Save to folder` writes png, svg or tiff (anything else is png)')
    // Prompt 268 (BG-2) CHANGED THIS CHECK: the passport's background now comes from backgroundOf(format, request): a TIFF is ALWAYS white (the renderer also draws its PNG on white), SVG has none, a PNG is what was drawn.
    check(/background: backgroundOf\(format, request\)/.test(inFolder) && backgroundOf('tiff', { background: 'transparent' }) === 'white' && backgroundOf('svg', {}) === 'transparent', 'GA-1: a TIFF in a folder is on white, as the PNG it is made from (EX-2; BG-2: whatever the setting says)')
    const pkgSrc = read('src/main/reviewPackage/createPackage.ts')
    check(/format: 'png',/.test(pkgSrc) && !/writeFigureInFolder/.test(pkgSrc), 'GA-1: the review package writes its standard files as PNG itself, never through the Gallery folder writer')
    const actions = read('src/renderer/src/components/gallery/galleryActions.ts')
    check(/export type SaveFormat = 'png' \| 'svg' \| 'tiff'/.test(actions) && /tiff: 'tif'/.test(actions), 'GA-1: the Gallery save action takes tiff and names the file .tif')
    const copies = actions.slice(0, actions.indexOf('export type SaveFormat'))
    check(copies.length > 0 && !/tiff/i.test(copies), 'GA-1: the clipboard copies in the Gallery (Copy, Copy as one image, Copy as SVG) have no TIFF')
    const bar = read('src/renderer/src/components/gallery/GallerySelectionBar.tsx')
    check(/onSave\('tiff'\) \}\}>As TIFF files/.test(bar), 'GA-1: `Save to folder` lists `As TIFF files`')
    const reviewDir = 'src/main/reviewPackage'
    const reviewSrc = fs.existsSync(reviewDir) ? fs.readdirSync(reviewDir).map((f) => read(path.join(reviewDir, f))).join('\n') : ''
    check(!/tiff|'tif'/i.test(reviewSrc), 'the review package code has no TIFF')
    const copyAs = grid.slice(grid.indexOf('const handleCopyAs'), grid.indexOf('const handleCopyAs') + 4000)
    check(copyAs.length > 0 && !/tiff/i.test(copyAs), 'Copy as has no TIFF')
    const galleryCopy = fs.readdirSync('src/renderer/src/components/gallery').map((f) => read(path.join('src/renderer/src/components/gallery', f))).join('\n')
    // Prompt 284 (K-12) CHANGED THIS CHECK: the context menu's one `Save as` saves in the format row's format (TIFF among them); its Copy copies a picture for TIFF
    check(/saveToFolder\(refs, f\)/.test(galleryCopy) && /onSave\('tiff'\)/.test(galleryCopy) && /getFigureSaveFormat\(\) === 'svg' && !several \? copyAsSvg\(refs\[0\]\) : copyFigures\(refs\)/.test(galleryCopy) && !/copy[A-Za-z]*\([^)]*tiff/i.test(galleryCopy), 'GA-1: the Gallery offers TIFF only in Save (context menu and bar), never in a copy')
  } finally {
    db.close()
    for (const d of [root, src, out]) fs.rmSync(d, { recursive: true, force: true })
  }
}

app.on('window-all-closed', () => undefined) // the passport PDF opens and closes a hidden window; that must not end the test
void app.whenReady().then(async () => {
  try {
    await run()
  } catch (error) {
    failures++
    log.push(`  FAIL threw: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-figure-tiff: all checks passed' : `verify-figure-tiff: ${failures} FAILED`)
  app.exit(failures === 0 ? 0 : 1)
})
