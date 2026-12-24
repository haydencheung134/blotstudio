// Prompt 164 - export quality: EX-1 (crops drawn at the export resolution, PNG and SVG), EX-2 (every figure PNG opaque white), EX-3 (the passport records the
// crop output scale) and RI-6 (an instrument file is refused as a replacement). The REAL renderer exporter (figureExport.ts) runs in a hidden window, bundled
// with esbuild, its three window.api calls backed by the real main functions on a synthetic library. "Before" = the same exporter bundled with today's two
// changes undone in the bundle only (crop canvas at 1x, no white fill), so the before / after comparison uses identical code otherwise.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-export-quality.js
import { app, BrowserWindow, ipcMain } from 'electron'
import { build, type Plugin } from 'esbuild'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { createAnnotation } from '../src/main/db/annotationRepository'
import { createBlankPanel, getPanelWithContents, insertCropIntoCell, resolveBoundAnnotation } from '../src/main/db/figurePanelRepository'
import { resolveCropSourceImage } from '../src/main/db/cropBrowserRepository'
import { getToneMappedDataUrl } from '../src/main/db/imageRepository'
import { analyseReplacement, replaceImage } from '../src/main/db/replaceImageRepository'
import { writeFigureExport } from '../src/main/passport/exportWithPassport'
import { isLayoutVisible } from '../src/shared/figureLayout'
import { REPLACE_IMPORT_INSTEAD } from '../src/shared/replaceRecord'
import { buildGel } from './helpers/gelBuilder'
import type { ExportLayoutRecord, PassportJson } from '../src/shared/passport/passportTypes'
import type Database from 'better-sqlite3'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const SRC = path.join(__dirname, '../../src')
const posix = (p: string): string => p.split(path.sep).join('/')

interface PageResult {
  png: string // base64
  pngLayout: ExportLayoutRecord
  svg: string
  svgLayout: ExportLayoutRecord
  failed: number
  defaultCropWidth: number
}

// ---------------------------------------------------------------- the page bundles
function entrySource(): string {
  return `
import { exportPanelToPng, exportPanelToSvg, emptyLayoutRecord } from '${posix(path.join(SRC, 'renderer/src/components/figures/figureExport'))}'
import { renderFigureCellFrameForExport } from '${posix(path.join(SRC, 'renderer/src/components/figures/figureCellRender'))}'
async function toB64(blob: Blob): Promise<string> {
  const b = new Uint8Array(await blob.arrayBuffer())
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return btoa(s)
}
;(window as unknown as { runExport: unknown }).runExport = async (contents: any, annotationId: string): Promise<unknown> => {
  const cellsByRow = new Map<string, any[]>()
  for (const r of contents.rows) cellsByRow.set(r.id, [])
  for (const c of contents.cells) cellsByRow.get(c.row_id)?.push(c)
  const groupsById = new Map(contents.groups.map((g: any) => [g.id, g]))
  const pngLayout = emptyLayoutRecord()
  const png = await exportPanelToPng(contents.panel, contents.rows, cellsByRow, groupsById as any, contents.shapes, pngLayout)
  const svgLayout = emptyLayoutRecord()
  const svg = await exportPanelToSvg(contents.panel, contents.rows, cellsByRow, groupsById as any, contents.shapes, svgLayout)
  const crop = contents.cells.find((c: any) => c.content_type === 'crop')
  const source = await (window as any).api.cropBrowser.resolveSourceImage(annotationId)
  const screenLike = await renderFigureCellFrameForExport(source, JSON.parse(crop.crop_frame_json), pngLayout.crops[0].cellWidth, crop.frame_height_px, new Map())
  return { png: await toB64(png.blob), pngLayout, svg: svg.svg, svgLayout, failed: png.failedCropCells + svg.failedCropCells, defaultCropWidth: screenLike.width }
}
`
}

// Undo Prompt 164's two drawing changes in the BUNDLE only (the source file is not touched): crops back at 1x, no white background.
function beforePlugin(): Plugin {
  return {
    name: 'before-prompt-164',
    setup(b) {
      b.onLoad({ filter: /figureExport\.ts$/ }, async (args) => {
        let text = await fs.promises.readFile(args.path, 'utf8')
        const edits: Array<[string, string]> = [
          ['snapshot, CROP_EXPORT_SCALE)', 'snapshot)'],
          ['snapshot, exportScale)', 'snapshot)'],
          ['  fillFigurePngBackground(ctx, canvas.width, canvas.height, options?.background)', '  //']
        ]
        for (const [from, to] of edits) {
          if (text.split(from).length !== 2) throw new Error(`before-bundle: expected exactly one "${from}"`)
          text = text.replace(from, to)
        }
        return { contents: text, loader: 'ts' }
      })
    }
  }
}

async function bundle(dir: string, name: string, plugins: Plugin[]): Promise<string> {
  const entry = path.join(dir, `${name}-entry.ts`)
  fs.writeFileSync(entry, entrySource())
  const out = path.join(dir, `${name}.js`)
  await build({ entryPoints: [entry], bundle: true, format: 'iife', platform: 'browser', target: 'chrome120', outfile: out, plugins, logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } })
  return out
}

async function runInPage(dir: string, script: string, contents: unknown, annotationId: string): Promise<PageResult> {
  const html = path.join(dir, `${path.basename(script, '.js')}.html`)
  fs.writeFileSync(html, `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><script src="${path.basename(script)}"></script></body></html>`)
  const win = new BrowserWindow({ show: false, webPreferences: { preload: path.join(dir, 'preload.js'), sandbox: true, contextIsolation: true } })
  try {
    await win.loadFile(html)
    return (await win.webContents.executeJavaScript(`window.runExport(${JSON.stringify(contents)}, ${JSON.stringify(annotationId)})`)) as PageResult
  } finally {
    win.destroy()
  }
}

// ---------------------------------------------------------------- measures
async function rgba(pngB64: string): Promise<{ data: Buffer; width: number; height: number }> {
  const { data, info } = await sharp(Buffer.from(pngB64, 'base64')).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height }
}
// mean |grey(x) - grey(x+1)| over a box (grey composited over white so transparent and white read the same)
function neighbourDiff(img: { data: Buffer; width: number }, box: { x: number; y: number; w: number; h: number }): number {
  const grey = (x: number, y: number): number => {
    const i = (y * img.width + x) * 4
    const a = img.data[i + 3] / 255
    return ((img.data[i] + img.data[i + 1] + img.data[i + 2]) / 3) * a + 255 * (1 - a)
  }
  let sum = 0
  let n = 0
  for (let y = box.y; y < box.y + box.h; y++) for (let x = box.x; x < box.x + box.w - 1; x++) {
    sum += Math.abs(grey(x, y) - grey(x + 1, y))
    n++
  }
  return n > 0 ? sum / n : 0
}

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-exportq-lib-'))
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-exportq-work-'))
  const db: Database.Database = openOrCreateProjectDatabase(root)
  try {
    // a 1-px checkerboard, 8-bit grey
    const W = 600
    const H = 300
    const px = Buffer.alloc(W * H)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) px[y * W + x] = (x + y) % 2 === 0 ? 0 : 255
    const checker = path.join(work, 'checker.png')
    await sharp(px, { raw: { width: W, height: H, channels: 1 } }).png().toFile(checker)
    const r = await commitImport(db, root, [{ path: checker, fileSizeBytes: fs.statSync(checker).size, hash: await sha256Stream(checker), mimeType: 'image/png' }], null)
    const imageId = r.imageIds[0]
    ipcMain.handle('images:getToneMapped', (_e, id: string, source: 'preview' | 'full', orientation?: number, override?: null) => getToneMappedDataUrl(db, root, id, source === 'full' ? 'full' : 'preview', orientation, override ?? null))
    ipcMain.handle('cropBrowser:resolveSourceImage', (_e, id: string) => resolveCropSourceImage(db, id))
    ipcMain.handle('figurePanels:resolveBoundAnnotation', (_e, a: string, m?: never, f?: never) => resolveBoundAnnotation(db, a, m, f))
    fs.writeFileSync(
      path.join(work, 'preload.js'),
      `const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('api', {
  images: { getToneMapped: (...a) => ipcRenderer.invoke('images:getToneMapped', ...a) },
  cropBrowser: { resolveSourceImage: (id) => ipcRenderer.invoke('cropBrowser:resolveSourceImage', id) },
  figurePanels: { resolveBoundAnnotation: (...a) => ipcRenderer.invoke('figurePanels:resolveBoundAnnotation', ...a) }
})`
    )

    // one figure, one crop cell; the crop frame is then set to 3 source px per figure unit = 1 native px per OUTPUT px in a 3x PNG
    const fig = createBlankPanel(db, { parentId: null, title: 'Q', numLanes: 1, notes: '', tagNames: [] }).id
    const ann = createAnnotation(db, { imageId, tool: 'rectangle', geometry: { x: 20, y: 20, width: 60, height: 30, rotationDeg: 0 }, })
    const c0 = getPanelWithContents(db, fig)!
    const groups = new Map(c0.groups.map((g) => [g.id, g]))
    const cellId = c0.cells.filter((x) => x.content_type === 'empty' && isLayoutVisible(x, groups)).sort((a, b) => a.column_start - b.column_start)[0].id
    insertCropIntoCell(db, cellId, ann.id, 100)

    const afterJs = await bundle(work, 'after', [])
    const beforeJs = await bundle(work, 'before', [beforePlugin()])
    // measure the laid-out cell width, then set the frame: length = 3 x cellWidth, frame height even (whole-pixel rows), centred on whole pixels
    const probe = await runInPage(work, afterJs, getPanelWithContents(db, fig), ann.id)
    const cellWidth = probe.pngLayout.crops[0].cellWidth
    const length = Math.round(3 * cellWidth)
    // Prompt 177 (CG-1): a crop cell IS its crop, so the window is set on the crop (and the cell's stored copy kept equal), not on the cell alone
    const thickness = (20 * length) / cellWidth
    db.prepare('UPDATE annotations SET geometry_json = ? WHERE id = ?').run(JSON.stringify({ x: 40, y: 150 - thickness / 2, width: length, height: thickness, rotationDeg: 0 }), ann.id)
    db.prepare('UPDATE figure_cells SET crop_frame_json = ?, frame_height_px = ? WHERE id = ?').run(JSON.stringify({ leftEdgeCenter: { x: 40, y: 150 }, rightEdgeCenter: { x: 40 + length, y: 150 } }), 20, cellId)
    const contents = getPanelWithContents(db, fig)

    const after = await runInPage(work, afterJs, contents, ann.id)
    const before = await runInPage(work, beforeJs, contents, ann.id)
    check(after.failed === 0 && before.failed === 0, 'both exports rendered every crop')

    log.push('1. audit numbers (one synthetic figure, one panel)')
    const nativePerUnit = length / cellWidth
    log.push(`    cell width ${cellWidth} figure units, frame length ${length} native px -> ${nativePerUnit.toFixed(3)} native px per figure unit`)
    log.push(`    BEFORE: crop canvas ${Math.round(cellWidth)} px wide for ${length} native px = ${(length / Math.round(cellWidth)).toFixed(3)} native px per intermediate px, then x3 -> each output px carries ${(length / Math.round(cellWidth) / 3).toFixed(3)} native px of position but only 1/3 output px of detail`)
    log.push(`    AFTER:  crop canvas ${Math.round(cellWidth * 3)} px wide = ${(length / Math.round(cellWidth * 3)).toFixed(3)} native px per OUTPUT px, no 1x intermediate`)

    log.push('2. EX-1 sharpness (mean |neighbour difference| inside the crop, 0..255)')
    const a = await rgba(after.png)
    const b = await rgba(before.png)
    check(a.width === b.width && a.height === b.height, `same PNG size before / after (${a.width} x ${a.height})`)
    const rc = after.pngLayout.crops[0].rect
    const s = after.pngLayout.scale
    const box = { x: Math.ceil((rc.x + after.pngLayout.bleedLeft) * s) + 3, y: Math.ceil((rc.y + after.pngLayout.bleedTop) * s) + 3, w: Math.floor(rc.width * s) - 6, h: Math.floor(rc.height * s) - 6 }
    const dA = neighbourDiff(a, box)
    const dB = neighbourDiff(b, box)
    log.push(`    after ${dA.toFixed(1)}, before ${dB.toFixed(1)} (crop box ${box.w} x ${box.h} output px)`)
    check(dA > 150, `after: the 1-px checker survives in the 3x PNG (mean neighbour difference ${dA.toFixed(1)} > 150)`)
    check(dB < 30, `before: it did not (${dB.toFixed(1)} < 30 - the 1x intermediate averaged it to grey)`)

    log.push('3. layout unchanged; EX-2 white')
    check(JSON.stringify(after.pngLayout.crops.map((c) => c.rect)) === JSON.stringify(before.pngLayout.crops.map((c) => c.rect)) && after.pngLayout.widthPx === before.pngLayout.widthPx && after.pngLayout.bleedLeft === before.pngLayout.bleedLeft, 'every recorded crop rectangle and the picture size are identical')
    // outside the crop (+2 px margin), the new PNG = the old PNG composited over white
    let maxOutside = 0
    const outer = { x0: Math.floor((rc.x + after.pngLayout.bleedLeft) * s) - 2, y0: Math.floor((rc.y + after.pngLayout.bleedTop) * s) - 2, x1: Math.ceil((rc.x + rc.width + after.pngLayout.bleedLeft) * s) + 2, y1: Math.ceil((rc.y + rc.height + after.pngLayout.bleedTop) * s) + 2 }
    for (let y = 0; y < a.height; y++) for (let x = 0; x < a.width; x++) {
      if (x >= outer.x0 && x < outer.x1 && y >= outer.y0 && y < outer.y1) continue
      const i = (y * a.width + x) * 4
      const al = b.data[i + 3] / 255
      for (let k = 0; k < 3; k++) maxOutside = Math.max(maxOutside, Math.abs(a.data[i + k] - (b.data[i + k] * al + 255 * (1 - al))))
    }
    check(maxOutside <= 2, `outside the crop every pixel equals the old export on white (max difference ${maxOutside.toFixed(1)} / 255): borders, text and positions unchanged`)
    let minAlpha = 255
    for (let i = 3; i < a.data.length; i += 4) minAlpha = Math.min(minAlpha, a.data[i])
    let minAlphaBefore = 255
    for (let i = 3; i < b.data.length; i += 4) minAlphaBefore = Math.min(minAlphaBefore, b.data[i])
    check(minAlpha === 255 && minAlphaBefore < 255, `after: alpha 255 everywhere (min ${minAlpha}); before: transparent pixels (min ${minAlphaBefore})`)
    const exportSrc = fs.readFileSync(path.join(SRC, 'renderer/src/components/figures/figureExport.ts'), 'utf8')
    const callers = ['renderer/src/components/figures/FigureGridCanvas.tsx', 'renderer/src/components/gallery/galleryExport.ts'].map((f) => (fs.readFileSync(path.join(SRC, f), 'utf8').match(/exportPanelToPng\(/g) ?? []).length)
    check(exportSrc.includes('fillFigurePngBackground(ctx, canvas.width, canvas.height, options?.background)') && callers[0] >= 2 && callers[1] >= 1, `every figure PNG (My Figures Export + Copy as: ${callers[0]} calls; Gallery: ${callers[1]}) goes through exportPanelToPng, which fills white first`)

    log.push('4. SVG')
    const hrefOf = (svg: string): string => /<image[^>]*href="data:image\/png;base64,([^"]+)"/.exec(svg)?.[1] ?? ''
    const svgImgA = await sharp(Buffer.from(hrefOf(after.svg), 'base64')).metadata()
    const svgImgB = await sharp(Buffer.from(hrefOf(before.svg), 'base64')).metadata()
    check(svgImgA.width === Math.round(cellWidth * 3) && svgImgB.width === Math.round(cellWidth), `the SVG's crop image is ${svgImgA.width} px wide (export resolution; was ${svgImgB.width})`)
    // the crop image's data is the one intended change; clip-path ids are random per render (a fresh UUID every export, before and after alike)
    const strip = (svg: string): string => svg.replace(/href="data:image\/png;base64,[^"]+"/g, 'href=""').replace(/blot-cell-text-clip-[0-9a-f-]+/g, 'clip-id')
    check(strip(after.svg) === strip(before.svg), 'the SVG is otherwise byte-identical apart from its random clip-path ids (structure, sizes, positions); no background added')
    log.push(`    SVG size ${before.svg.length} -> ${after.svg.length} bytes (${(((after.svg.length - before.svg.length) / before.svg.length) * 100).toFixed(0)}%); PNG ${Buffer.from(before.png, 'base64').length} -> ${Buffer.from(after.png, 'base64').length} bytes`)

    log.push('5. on-screen path untouched')
    const renderSrc = fs.readFileSync(path.join(SRC, 'renderer/src/components/figures/figureCellRender.ts'), 'utf8')
    const editorBody = renderSrc.slice(renderSrc.indexOf('export async function renderFigureCellFrameForEditor'), renderSrc.indexOf('export type DecodeCache'))
    check(/renderFigureCellFrame\(\s*bitmap,[^)]*frameHeightPx\s*\)/.test(editorBody.replace(/\s+/g, ' ')), 'the editor (on-screen) render passes no output scale (default 1)')
    check(after.defaultCropWidth === Math.round(cellWidth), `without an output scale the crop canvas is still cellWidth wide (${after.defaultCropWidth})`)

    log.push('6. EX-3 passport field')
    check(after.pngLayout.crops[0].cropOutputPxPerFigureUnit === 3 && after.svgLayout.crops[0].cropOutputPxPerFigureUnit === 3, 'the renderer records 3 output px per figure unit for the crop (PNG and SVG)')
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-exportq-out-'))
    try {
      await writeFigureExport(db, root, { panelId: fig, filePath: path.join(out, 'Q.png'), format: 'png', data: new Uint8Array(Buffer.from(after.png, 'base64')), layout: after.pngLayout, failedCropCells: 0, sourceChangedSinceLock: false, background: 'white', appVersion: '0.2.2', passportOn: true, pdfTimeoutMs: 1 })
      const j = JSON.parse(fs.readFileSync(path.join(out, 'Q passport', 'passport.json'), 'utf8')) as PassportJson
      check(j.panels[0].crop.cropOutputPxPerFigureUnit === 3 && j.passportVersion === 1 && j.export.background === 'white', `passport panel: cropOutputPxPerFigureUnit 3, passportVersion 1, background white (${j.panels[0].crop.cropOutputPxPerFigureUnit})`)
    } finally {
      fs.rmSync(out, { recursive: true, force: true })
    }

    log.push('7. RI-6')
    const gel = path.join(work, 'scan.gel')
    fs.writeFileSync(gel, buildGel({ width: 20, height: 10, pixels: new Uint16Array(200).fill(100) }))
    const an = await analyseReplacement(db, root, imageId, gel)
    const rep = await replaceImage(db, root, { imageId, filePath: gel, mode: 'keep' })
    check(!an.ok && an.reason === REPLACE_IMPORT_INSTEAD && !rep.ok && rep.reason === REPLACE_IMPORT_INSTEAD, `a Typhoon-tagged TIFF as the NEW file: "${an.ok ? 'ok' : an.reason}" (analyse and replace)`)
    check((db.prepare('SELECT COUNT(*) AS n FROM image_replacements').get() as { n: number }).n === 0, 'nothing replaced, no record')
    const plainTif = path.join(work, 'plain.tif')
    await sharp(px, { raw: { width: W, height: H, channels: 1 } }).tiff().toFile(plainTif)
    const plainOk = await analyseReplacement(db, root, imageId, plainTif)
    check(plainOk.ok, 'an ordinary TIFF is still accepted as a replacement')
  } finally {
    db.close()
    fs.rmSync(root, { recursive: true, force: true })
    fs.rmSync(work, { recursive: true, force: true })
  }
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(async () => {
  try {
    await run()
    for (const line of log) console.log(line)
    if (failures > 0) {
      console.log(`verify-export-quality: ${failures} check(s) FAILED`)
      app.exit(1)
      return
    }
    console.log('verify-export-quality: all checks passed')
    app.exit(0)
  } catch (error) {
    for (const line of log) console.log(line)
    console.error(error)
    app.exit(1)
  }
})
