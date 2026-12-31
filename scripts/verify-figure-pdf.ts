// Prompt 269 (spec Rev 326 PDF-1..PDF-4) - `Save · PDF` / the Gallery's `Save as PDF`, on a SYNTHETIC library in a temporary folder (never a user library), through the
// real main-process writer (writeFiguresPdf: the hidden sandboxed print window of the passport report). The SVG handed in has the shape exportPanelToSvg writes
// (root width / height / viewBox in figure units, text with font-family, lines, rects, crops as <image> data-URL PNGs at 3 pixels per unit).
// Checks: one figure -> one page of the figure's size (1 unit = 1/100 inch) and A4 with the setting (scaled down only when wider than 186 mm); the figure's
// text is found after inflating the streams and decoding the ToUnicode map (vector text); a font is embedded; an image object per crop at the crop's own
// pixel size; three figures -> three pages, each its own size, in the order given; the passport folder of each figure in the library (format pdf, the PDF's
// SHA-256); Title / Creator / Keywords; the too-large text through the test hook (and the time limit); nothing left behind on a failure; the UI wiring.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-figure-pdf.js
import { app } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createBlankPanel } from '../src/main/db/figurePanelRepository'
import { writeFiguresPdf } from '../src/main/export/figurePdf'
import { A4_INCHES, PDF_TOO_LARGE_TEXT, buildFigurePdfHtml, fontSubstitutions, pdfErrorText, pdfPageLayout } from '../src/main/export/figurePdfCore'
import { FIGURE_SAVE_FORMATS, FINISH_ENTRIES, copyFormatFor, finishEntryLabel } from '../src/renderer/src/components/figures/finishMenu'
import { DEFAULT_SETTINGS, normalizePdfPageSize } from '../src/shared/appSettingsTypes'
import type { PassportJson } from '../src/shared/passport/passportTypes'
import { mediaBoxes, pdfImageSizes, pdfInfo, pdfObjects, pdfText } from './helpers/pdfRead'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const read = (rel: string): string => fs.readFileSync(path.join(process.cwd(), rel), 'utf8')

// ---------------------------------------------------------------- the figure SVG, shaped as exportPanelToSvg writes it
async function cropPng(w: number, h: number, seed: number): Promise<string> {
  const px = Buffer.alloc(w * h * 3)
  for (let i = 0; i < w * h; i++) {
    px[i * 3] = (i * seed) % 256
    px[i * 3 + 1] = (i * 7 + seed) % 256
    px[i * 3 + 2] = (i * 13) % 256
  }
  return (await sharp(px, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer()).toString('base64')
}
async function figureSvg(widthUnits: number, heightUnits: number, label: string, crops: { x: number; y: number; w: number; h: number; seed: number }[], font = 'Arial'): Promise<string> {
  const images: string[] = []
  for (const c of crops) images.push(`<image x="${c.x}" y="${c.y}" width="${c.w}" height="${c.h}" href="data:image/png;base64,${await cropPng(c.w * 3, c.h * 3, c.seed)}"/>`)
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${widthUnits}" height="${heightUnits}" viewBox="0 0 ${widthUnits} ${heightUnits}">` +
    `<rect x="0" y="0" width="${widthUnits}" height="20" fill="#dde8f5"/>` +
    images.join('') +
    `<text x="4" y="14" font-family="${font}" font-size="10" fill="#000000">${label}</text>` +
    `<line x1="0" y1="${heightUnits - 2}" x2="${widthUnits}" y2="${heightUnits - 2}" stroke="#000000" stroke-width="1" stroke-linecap="square"/>` +
    `</svg>`
  )
}

const near = (a: number, b: number, tol = 1): boolean => Math.abs(a - b) <= tol

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-269-lib-'))
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-269-out-'))
  const db = openOrCreateProjectDatabase(root)
  try {
    const figA = createBlankPanel(db, { parentId: null, title: 'Fig PDF A', numLanes: 2, notes: '', tagNames: [] }).id
    const figB = createBlankPanel(db, { parentId: null, title: 'Fig PDF B', numLanes: 2, notes: '', tagNames: [] }).id
    const figC = createBlankPanel(db, { parentId: null, title: 'Fig PDF C', numLanes: 2, notes: '', tagNames: [] }).id
    const page = (panelId: string, svg: string) => ({ panelId, svg, layout: null, failedCropCells: 0, sourceChangedSinceLock: false })

    // ---------------- 1. one figure, Figure size
    log.push('1. one figure -> one page of the figure\'s size')
    const svgA = await figureSvg(300, 120, 'Anti-GAPDH 37 kDa', [{ x: 10, y: 30, w: 90, h: 50, seed: 3 }, { x: 150, y: 30, w: 50, h: 30, seed: 5 }])
    const fileA = path.join(out, 'Fig PDF A.pdf')
    const t0 = Date.now()
    const resA = await writeFiguresPdf(db, root, { filePath: fileA, title: 'Fig PDF A – µ', pages: [page(figA, svgA)], pageSize: 'figure', background: 'white', appVersion: '0.3.4-test' })
    log.push(`     (printed in ${Date.now() - t0} ms, ${fs.statSync(fileA).size} bytes)`)
    const pdfA = fs.readFileSync(fileA)
    const objsA = pdfObjects(pdfA)
    const boxA = mediaBoxes(objsA)
    check(pdfA.subarray(0, 5).toString('latin1') === '%PDF-', 'the file is a PDF')
    check(boxA.length === 1 && near(boxA[0][2] - boxA[0][0], 216) && near(boxA[0][3] - boxA[0][1], 86.4), `one page, 300 x 120 units = 3 x 1.2 in = 216 x 86.4 pt (${JSON.stringify(boxA)})`)
    const shown = pdfText(objsA)
    // Chromium shows each glyph run on its own; the spaces are positions, not glyphs, so the decoded text is compared without them
    check(shown.replace(/\s+/g, '').includes('Anti-GAPDH37kDa'), `the figure's text is text in the PDF (decoded: "${shown.trim().slice(0, 60)}")`)
    check(objsA.some((o) => /\/FontFile[23]?\b/.test(o.dict)) && objsA.some((o) => /\/BaseFont\s*\/[A-Z]{6}\+Arial/.test(o.dict)), 'a font is embedded (a FontFile, BaseFont Arial subset)')
    const imgs = pdfImageSizes(objsA)
    check(imgs.includes('270x150') && imgs.includes('150x90'), `an image object per crop at the crop's own pixel size, 270x150 and 150x90 (${imgs.join(', ')})`)
    check(!/\/Subtype\s*\/Image[\s\S]*?\/Width\s+(?:540|300)\b/.test(objsA.map((o) => o.dict).join('\n')), 'no crop picture was upsampled')
    const vectorOps = objsA.filter((o) => o.stream && /\bBT\b/.test(o.stream.toString('latin1'))).map((o) => o.stream!.toString('latin1')).join('\n')
    check(/\bre\b/.test(vectorOps) && /\b[ml]\b/.test(vectorOps), 'the rectangle and the line are drawn as paths (vector), in the same content stream')
    const info = pdfInfo(pdfA)
    check(resA.outcomes.length === 1 && resA.outcomes[0].state === 'written', `the passport is written (${resA.outcomes[0]?.state}${resA.outcomes[0]?.state === 'failed' ? `: ${resA.outcomes[0].reason}` : ''})`)
    if (resA.outcomes[0]?.state === 'written') {
      const folder = path.join(root, 'passports', resA.outcomes[0].folderName)
      const json = JSON.parse(fs.readFileSync(path.join(folder, 'passport.json'), 'utf8')) as PassportJson
      check(resA.outcomes[0].folderName === 'Fig PDF A' && fs.existsSync(path.join(folder, 'passport.html')), `IR-8: <library>/passports/Fig PDF A/ holds the passport (${resA.outcomes[0].folderName})`)
      check(json.export.format === 'pdf' && json.export.background === 'white', `the passport says format pdf, background white (${json.export.format}, ${json.export.background})`)
      check(json.exportedFile?.name === 'Fig PDF A.pdf' && json.exportedFile.sha256 === crypto.createHash('sha256').update(pdfA).digest('hex'), 'the passport records the PDF and its SHA-256')
      check(json.figurePicture === 'figure.svg' && fs.existsSync(path.join(folder, 'figure.svg')), 'the library copy keeps the figure picture (figure.svg) for its report')
      check(info.Keywords === json.passportId, `PDF-3: Keywords = the passport id (${info.Keywords})`)
    }
    check(info.Title === 'Fig PDF A – µ', `PDF-3: Title = the figure name, any characters (${info.Title})`)
    check(info.Creator === 'BlotStudio 0.3.4-test', `PDF-3: Creator = BlotStudio <version> (${info.Creator})`)
    check(typeof info.Producer === 'string' && info.Producer.length > 0, `Producer kept from Chromium (${info.Producer})`)
    check(!fs.readdirSync(out).some((n) => n.includes('.tmp-')), 'no temporary file is left beside the PDF')

    // ---------------- 2. A4 portrait
    log.push('2. A4 portrait')
    const fileA4 = path.join(out, 'Fig PDF A4.pdf')
    await writeFiguresPdf(db, root, { filePath: fileA4, title: 'A4', pages: [page(figA, svgA)], pageSize: 'a4', background: 'transparent', appVersion: '0.3.4-test' })
    const boxA4 = mediaBoxes(pdfObjects(fs.readFileSync(fileA4)))
    check(boxA4.length === 1 && near(boxA4[0][2] - boxA4[0][0], A4_INCHES.width * 72) && near(boxA4[0][3] - boxA4[0][1], A4_INCHES.height * 72), `one A4 page, 595 x 842 pt (${JSON.stringify(boxA4)})`)
    const small = pdfPageLayout(300, 120, 'a4')
    const wide = pdfPageLayout(1200, 300, 'a4')
    check(small.scale === 1 && near(small.offsetXIn, (A4_INCHES.width - 3) / 2, 0.001), 'A4: a figure narrower than 186 mm keeps its size, centred')
    check(near(wide.drawWidthIn * 25.4, 186, 0.01) && wide.scale < 1, `A4: a 305 mm wide figure is scaled down to 186 mm (${(wide.drawWidthIn * 25.4).toFixed(1)} mm)`)
    check(normalizePdfPageSize(undefined) === 'figure' && normalizePdfPageSize('a4') === 'a4' && DEFAULT_SETTINGS.pdfPageSize === 'figure', 'Settings > Export `PDF page size`: Figure size by default, only exactly a4 is A4')
    const htmlWhite = buildFigurePdfHtml([{ svg: svgA, layout: small }], { title: 't', background: 'white' })
    const htmlClear = buildFigurePdfHtml([{ svg: svgA, layout: small }], { title: 't', background: 'transparent' })
    check(htmlWhite.includes('background:#ffffff') && !htmlClear.includes('background:'), 'BG-1: White draws a white page behind the figure; Transparent draws nothing')

    // ---------------- 3. a Gallery selection of 3 -> 3 pages, in order, each its own size
    log.push('3. three figures -> one PDF of three pages')
    const svgB = await figureSvg(200, 100, 'Second figure', [{ x: 5, y: 25, w: 60, h: 40, seed: 7 }])
    const svgC = await figureSvg(400, 150, 'Third figure', [{ x: 5, y: 25, w: 80, h: 40, seed: 9 }])
    const file3 = path.join(out, 'Album.pdf')
    const res3 = await writeFiguresPdf(db, root, { filePath: file3, title: 'Album', pages: [page(figA, svgA), page(figB, svgB), page(figC, svgC)], pageSize: 'figure', background: 'transparent', appVersion: '0.3.4-test' })
    const pdf3 = fs.readFileSync(file3)
    const objs3 = pdfObjects(pdf3)
    const box3 = mediaBoxes(objs3)
    check(box3.length === 3 && res3.pageCount === 3, `three pages (${box3.length})`)
    const sizes = box3.map((b) => `${Math.round(b[2] - b[0])}x${Math.round(b[3] - b[1])}`)
    check(sizes.join(',') === '216x86,144x72,288x108', `each page has its figure's own size, in the order given (${sizes.join(', ')})`)
    const text3 = pdfText(objs3).replace(/\s+/g, '')
    check(text3.indexOf('Anti-GAPDH') >= 0 && text3.indexOf('Secondfigure') > text3.indexOf('Anti-GAPDH') && text3.indexOf('Thirdfigure') > text3.indexOf('Secondfigure'), 'the pages are in the Gallery\'s order (A, B, C)')
    check(res3.outcomes.length === 3 && res3.outcomes.every((o) => o.state === 'written'), `one passport per figure (${res3.outcomes.map((o) => o.state).join(', ')})`)
    const ids = res3.outcomes.map((o) => (o.state === 'written' ? (JSON.parse(fs.readFileSync(path.join(root, 'passports', o.folderName, 'passport.json'), 'utf8')) as PassportJson).passportId : ''))
    check(pdfInfo(pdf3).Keywords === ids.join(', '), 'Keywords list the three passport ids')
    log.push(`     (sample sizes: one figure ${fs.statSync(fileA).size} bytes; three figures ${pdf3.length} bytes)`)

    // ---------------- 4. PDF-4: the errors
    log.push('4. errors')
    const passportsBefore = fs.readdirSync(path.join(root, 'passports')).sort().join('|')
    const big = path.join(out, 'Too big.pdf')
    let thrown = ''
    try {
      await writeFiguresPdf(db, root, { filePath: big, title: 'Too big', pages: [page(figA, svgA)], pageSize: 'figure', background: 'white', appVersion: '0.3.4-test', maxPageInches: 1 })
    } catch (error) {
      thrown = error instanceof Error ? error.message : String(error)
    }
    check(thrown === PDF_TOO_LARGE_TEXT && PDF_TOO_LARGE_TEXT === 'PDF could not be written: the figure is too large for one page. Save it as PNG instead.', `too large (test hook): "${thrown}"`)
    check(!fs.existsSync(big) && !fs.readdirSync(out).some((n) => n.includes('.tmp-')), 'nothing written for a refused PDF')
    thrown = ''
    try {
      await writeFiguresPdf(db, root, { filePath: big, title: 'Slow', pages: [page(figA, svgA)], pageSize: 'figure', background: 'white', appVersion: '0.3.4-test', pageTimeoutMs: 1 })
    } catch (error) {
      thrown = error instanceof Error ? error.message : String(error)
    }
    check(thrown === PDF_TOO_LARGE_TEXT, `over the time limit: the same text ("${thrown}")`)
    check(!fs.existsSync(big) && !fs.readdirSync(out).some((n) => n.includes('.tmp-')), 'nothing written after the time limit')
    check(fs.readdirSync(path.join(root, 'passports')).sort().join('|') === passportsBefore, 'a failed PDF writes no passport and leaves none half-made')
    check(pdfErrorText('the disk is full') === 'PDF could not be written: the disk is full', 'the general text: `PDF could not be written: <reason>`')
    const subs = fontSubstitutions(['Arial', 'NoSuchFontXyz'], ['Arial'])
    check(subs.length === 1 && subs[0].requested === 'NoSuchFontXyz' && subs[0].used === 'Arial', `a font not on this computer is named with its stand-in (${JSON.stringify(subs)})`)
    const fileF = path.join(out, 'Font.pdf')
    const resF = await writeFiguresPdf(db, root, { filePath: fileF, title: 'Font', pages: [page(figB, await figureSvg(200, 100, 'Missing font', [], 'NoSuchFontXyz'))], pageSize: 'figure', background: 'white', appVersion: '0.3.4-test' })
    check(resF.fontNotes.length === 1 && resF.fontNotes[0].startsWith('Font NoSuchFontXyz is not on this computer; the PDF uses ') && resF.fontNotes[0].endsWith('.'), `the toast text (${resF.fontNotes.join(' | ')})`)

    // ---------------- 5. the UI wiring
    log.push('5. where PDF is offered')
    const saveLib = FINISH_ENTRIES.find((e) => e.id === 'saveLibrary')!
    check(FIGURE_SAVE_FORMATS.includes('pdf') && finishEntryLabel(saveLib, 'pdf') === 'Save to library' && copyFormatFor('pdf') === 'png', 'Finish ▾: PDF is a Save format (Prompt 284: chosen in the format row, the label no longer names it); Copy stays a picture')
    const grid = read('src/renderer/src/components/figures/FigureGridCanvas.tsx')
    check((grid.match(/window\.api\.passport\.writeFigurePdf\(/g) ?? []).length === 2 && /format === 'svg' \|\| format === 'pdf'/.test(grid), 'both Save entries write the PDF from the SVG export')
    const view = read('src/renderer/src/components/gallery/GalleryView.tsx')
    // Prompt 284 (K-12) changed this check: the card menu has one `Save as` that writes the PDF when the format row says PDF (was its own `Save as PDF`)
    check(/f === 'pdf' \? saveAsPdf\(refs\) : saveToFolder\(refs, f\)/.test(view) && /onSavePdf=\{\(\) => void saveAsPdf\(refsFor\(checkedIds\)\)\}/.test(view) && /onSavePdf=\{\(album\) => void saveAsPdf\(albumRefs\(album\), album\.name\)\}/.test(view), 'Gallery: `Save as` with PDF on a card (the checked figures), the selection bar and an album')
    check(/label: 'Save as PDF'/.test(read('src/renderer/src/components/gallery/GalleryAlbums.tsx')), 'the album menu lists `Save as PDF`')
    const settings = read('src/renderer/src/components/settings/ExportSettings.tsx')
    check(/<SegmentedChoice label="PDF page"/.test(settings) && /PDF_PAGE_SIZE_LABELS\[value\]/.test(settings), 'Settings > Export shows `PDF page` (Figure size / A4 portrait)')
    const report = read('src/main/passport/writeReport.ts')
    check(/cancel: !details\.url\.startsWith\('file:'\)/.test(report) && /javascript: false/.test(report), 'the print window is the passport report\'s: file-only, JavaScript off')
  } finally {
    db.close()
    for (const d of [root, out]) fs.rmSync(d, { recursive: true, force: true })
  }
}

app.on('window-all-closed', () => undefined) // the hidden print window opens and closes; that must not end the test
void app.whenReady().then(async () => {
  try {
    await run()
  } catch (error) {
    failures++
    log.push(`  FAIL threw: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-figure-pdf: all checks passed' : `verify-figure-pdf: ${failures} FAILED`)
  app.exit(failures === 0 ? 0 : 1)
})
