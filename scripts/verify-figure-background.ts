// Prompt 268 (spec EX-2 amended, BG-1..BG-4) - the figure background setting. The REAL renderer exporter (figureExport.ts, bundled with esbuild) runs in a hidden window on a
// SYNTHETIC library: Transparent = alpha 0 outside the filled cells, alpha 255 inside the crop and the filled cell; White = every pixel opaque, everything else the same; the default
// (no option) is white; the Settings > Export control and the setting; the callers read the setting; TIFF is always white; the passport records the background; the clipboard formats
// (test hook BS_TEST_CLIPBOARD_LOG, never the real clipboard); package.json 0.3.3.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-figure-background.js
import { app, BrowserWindow, ipcMain } from 'electron'
import { build } from 'esbuild'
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
import { writeFigureExport } from '../src/main/passport/exportWithPassport'
import { isLayoutVisible } from '../src/shared/figureLayout'
import type { ExportLayoutRecord, PassportJson } from '../src/shared/passport/passportTypes'
import type Database from 'better-sqlite3'

import { loadPassportInput } from '../src/main/passport/verifyPassport'
import { backgroundOf } from '../src/main/ipc/passportIpc'
import { copyTransparentFigure } from '../src/main/export/figureClipboard'
import { figurePngToTiff } from '../src/main/export/figureTiff'
import { normalizeFigureBackground, DEFAULT_SETTINGS } from '../src/shared/appSettingsTypes'
const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const SRC = path.join(__dirname, '../../src')
const posix = (p: string): string => p.split(path.sep).join('/')
const read = (rel: string): string => fs.readFileSync(path.join(SRC, rel), 'utf8')

interface PageResult {
  transparent: string // base64 PNG, { background: 'transparent' }
  white: string // { background: 'white' }
  plain: string // no option at all
  layout: ExportLayoutRecord
}

function entrySource(): string {
  return `
import { exportPanelToPng, emptyLayoutRecord } from '${posix(path.join(SRC, 'renderer/src/components/figures/figureExport'))}'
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
  const transparent = await exportPanelToPng(contents.panel, contents.rows, cellsByRow, groupsById as any, contents.shapes, layout, { background: 'transparent' })
  const white = await exportPanelToPng(contents.panel, contents.rows, cellsByRow, groupsById as any, contents.shapes, undefined, { background: 'white' })
  const plain = await exportPanelToPng(contents.panel, contents.rows, cellsByRow, groupsById as any, contents.shapes)
  return { transparent: await toB64(transparent.blob), white: await toB64(white.blob), plain: await toB64(plain.blob), layout }
}
`
}

async function bundle(dir: string): Promise<string> {
  const entry = path.join(dir, 'bg-entry.ts')
  fs.writeFileSync(entry, entrySource())
  const out = path.join(dir, 'bg.js')
  await build({ entryPoints: [entry], bundle: true, format: 'iife', platform: 'browser', target: 'chrome120', outfile: out, logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } })
  return out
}

async function runInPage(dir: string, script: string, contents: unknown): Promise<PageResult> {
  const html = path.join(dir, 'bg.html')
  fs.writeFileSync(html, `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><script src="${path.basename(script)}"></script></body></html>`)
  const win = new BrowserWindow({ show: false, webPreferences: { preload: path.join(dir, 'preload.js'), sandbox: true, contextIsolation: true } })
  try {
    await win.loadFile(html)
    return (await win.webContents.executeJavaScript(`window.runExport(${JSON.stringify(contents)})`)) as PageResult
  } finally {
    win.destroy()
  }
}

async function rgba(pngB64: string | Buffer): Promise<{ data: Buffer; width: number; height: number }> {
  const { data, info } = await sharp(typeof pngB64 === 'string' ? Buffer.from(pngB64, 'base64') : pngB64).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height }
}
const alphaAt = (img: { data: Buffer; width: number }, x: number, y: number): number => img.data[(y * img.width + x) * 4 + 3]

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-bg-lib-'))
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-bg-work-'))
  const db: Database.Database = openOrCreateProjectDatabase(root)
  try {
    const W = 200
    const H = 100
    const px = Buffer.alloc(W * H)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) px[y * W + x] = (x * 3 + y) % 256
    const src = path.join(work, 'grey.png')
    await sharp(px, { raw: { width: W, height: H, channels: 1 } }).png().toFile(src)
    const r = await commitImport(db, root, [{ path: src, fileSizeBytes: fs.statSync(src).size, hash: await sha256Stream(src), mimeType: 'image/png' }], null)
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

    // one figure: its first cell holds a crop, its second cell has its own fill, the rest is empty (no fill)
    const fig = createBlankPanel(db, { parentId: null, title: 'BG', numLanes: 3, notes: '', tagNames: [] }).id
    const ann = createAnnotation(db, { imageId, tool: 'rectangle', geometry: { x: 20, y: 20, width: 60, height: 30, rotationDeg: 0 } })
    const c0 = getPanelWithContents(db, fig)!
    const groups = new Map(c0.groups.map((g) => [g.id, g]))
    const firstRow = c0.rows[0].id
    const rowCells = c0.cells.filter((x) => x.row_id === firstRow && isLayoutVisible(x, groups)).sort((a, b) => a.column_start - b.column_start)
    insertCropIntoCell(db, rowCells[0].id, ann.id, 100)
    db.prepare('UPDATE figure_cells SET style_json = ? WHERE id = ?').run(JSON.stringify({ fillColor: '#ffeeaa' }), rowCells[1].id)
    const contents = getPanelWithContents(db, fig)

    const js = await bundle(work)
    const page = await runInPage(work, js, contents)

    log.push('1. the renderer: Transparent / White / default')
    const t = await rgba(page.transparent)
    const w = await rgba(page.white)
    const p = await rgba(page.plain)
    check(t.width === w.width && t.height === w.height && t.width === p.width, `the same size in every setting (${t.width} x ${t.height})`)
    let minW = 255
    for (let i = 3; i < w.data.length; i += 4) minW = Math.min(minW, w.data[i])
    let minP = 255
    for (let i = 3; i < p.data.length; i += 4) minP = Math.min(minP, p.data[i])
    check(minW === 255, `White: every pixel is opaque (min alpha ${minW})`)
    check(minP === 255, `no option at all (the review package, hover preview, AI pictures): still opaque white (min alpha ${minP})`)
    const s = page.layout.scale
    const crop = page.layout.crops[0].rect
    const cx = Math.floor((crop.x + page.layout.bleedLeft + crop.width / 2) * s)
    const cy = Math.floor((crop.y + page.layout.bleedTop + crop.height / 2) * s)
    check(alphaAt(t, cx, cy) === 255, `Transparent: the crop is opaque (alpha ${alphaAt(t, cx, cy)})`)
    // the filled cell is to the right of the crop: find a pixel with the fill colour
    let filled = 0
    let emptyAlpha0 = 0
    for (let y = 0; y < t.height; y++) for (let x = 0; x < t.width; x++) {
      const i = (y * t.width + x) * 4
      if (t.data[i] === 0xff && t.data[i + 1] === 0xee && t.data[i + 2] === 0xaa && t.data[i + 3] === 255) filled++
      if (t.data[i + 3] === 0) emptyAlpha0++
    }
    check(filled > 100, `Transparent: the cell with its own fill keeps it, opaque (${filled} pixels of #ffeeaa)`)
    check(emptyAlpha0 > 1000, `Transparent: cells without a fill and the space around are fully transparent (${emptyAlpha0} pixels with alpha 0)`)
    check(alphaAt(t, t.width - 1, t.height - 1) === 0 && alphaAt(t, t.width - 1, 0) === 0, 'Transparent: the outer right-hand corners (no cell there) are alpha 0')
    // everything that is not transparent is the same as the white render (nothing else changed)
    let maxDiff = 0
    for (let i = 0; i < t.data.length; i += 4) {
      const a = t.data[i + 3] / 255
      for (let k = 0; k < 3; k++) maxDiff = Math.max(maxDiff, Math.abs(w.data[i + k] - (t.data[i + k] * a + 255 * (1 - a))))
    }
    check(maxDiff <= 2, `Transparent composited over white = the White render (max difference ${maxDiff.toFixed(1)} / 255): fills, text, crops and lines unchanged`)
    check(Buffer.compare(Buffer.from(page.plain, 'base64'), Buffer.from(page.white, 'base64')) === 0, 'no option = the White render, byte for byte')

    log.push('2. TIFF is always white')
    const tiff = await figurePngToTiff(new Uint8Array(Buffer.from(page.transparent, 'base64')))
    const tm = await sharp(tiff).metadata()
    const tr = await sharp(tiff).raw().toBuffer({ resolveWithObject: true })
    check(tm.channels === 3 && tm.hasAlpha === false, `a TIFF made from a transparent PNG has no alpha (${tm.channels} channels)`)
    const last = tr.data.length - 3
    check(tr.data[last] === 255 && tr.data[last + 1] === 255 && tr.data[last + 2] === 255, 'its bottom-right pixel (transparent in the PNG) is white (flattened), not black')
    check(backgroundOf('tiff', { background: 'transparent' }) === 'white' && backgroundOf('svg', { background: 'transparent' }) === 'transparent', 'the passport: TIFF = white; SVG = transparent (no background)')
    check(backgroundOf('png', { background: 'transparent' }) === 'transparent' && backgroundOf('png', {}) === 'white' && backgroundOf('png', { background: 'white' }) === 'white', 'the passport records the PNG as drawn: transparent / white, white when not said')

    log.push('3. the passport records the background and still verifies')
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-bg-out-'))
    try {
      for (const bg of ['transparent', 'white'] as const) {
        const file = path.join(out, `${bg}.png`)
        const o = await writeFigureExport(db, root, { panelId: fig, filePath: file, format: 'png', data: new Uint8Array(Buffer.from(bg === 'transparent' ? page.transparent : page.white, 'base64')), layout: page.layout, failedCropCells: 0, sourceChangedSinceLock: false, background: bg, appVersion: '0.0.0-test', passportOn: true, pdfTimeoutMs: 1 })
        const j = JSON.parse(fs.readFileSync(path.join(out, `${bg} passport`, 'passport.json'), 'utf8')) as PassportJson
        check(o.state === 'written' && j.export.background === bg && j.passportVersion === 1, `${bg}: passport written, export.background = ${j.export.background}, passportVersion ${j.passportVersion} (the optional field already exists: older verifiers are unaffected)`)
        const meta = await sharp(file).metadata()
        check(meta.hasAlpha === true, `${bg}: the saved file keeps an alpha channel (${meta.channels} channels)`)
        const input = await loadPassportInput(file)
        check(input !== null && !('error' in (input as object)), `${bg}: Verify passport reads the saved PNG`)
      }
    } finally {
      fs.rmSync(out, { recursive: true, force: true })
    }

    log.push('4. the clipboard (test hook, not the real clipboard)')
    const logFile = path.join(work, 'clip.log')
    process.env['BS_TEST_CLIPBOARD_LOG'] = logFile
    await copyTransparentFigure(Buffer.from(page.transparent, 'base64'))
    await copyTransparentFigure(Buffer.from(page.transparent, 'base64'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
    delete process.env['BS_TEST_CLIPBOARD_LOG']
    const lines = fs.readFileSync(logFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { formats: string[]; pngAlpha: boolean; bitmapOpaque: boolean; svg: boolean })
    check(lines.length === 2, 'two copies = two single writes (a second write cannot clear the first: each is ONE write with every format)')
    check(lines[0].formats.includes('PNG') && lines[0].pngAlpha && lines[0].bitmapOpaque && (process.platform !== 'win32' || lines[0].formats.includes('Bitmap')), `a transparent copy: ${lines[0].formats.join(', ')} - PNG keeps alpha, the bitmap is flattened on white`)
    check(lines[1].svg && (process.platform !== 'win32' || (lines[1].formats.includes('UnicodeText') && lines[1].formats.includes('HTML Format'))), `Copy as SVG with a transparent PNG: ${lines[1].formats.join(', ')}`)
    const ipc = read('main/ipc/exportIpc.ts')
    check(/copyImageToClipboard[\s\S]{0,200}transparent === true[\s\S]{0,80}copyTransparentFigure/.test(ipc) && /copySvgToClipboard[\s\S]{0,260}copyTransparentFigure\(Buffer\.from\(pngFallback\), svgText\)/.test(ipc), 'main: a transparent copy (PNG or SVG fallback) goes through the one-write helper; an opaque copy is today\'s write')

    log.push('5. the setting and its callers')
    check(DEFAULT_SETTINGS.figureBackground === 'transparent' && normalizeFigureBackground(undefined) === 'transparent' && normalizeFigureBackground('white') === 'white' && normalizeFigureBackground('x') === 'transparent', 'the setting: default Transparent; only `white` is white')
    const settingsSrc = read('renderer/src/components/settings/ExportSettings.tsx')
    check(/label="Background" note="For copied figures and PNG files\. TIFF is always white\."/.test(settingsSrc) && /label: 'Transparent'/.test(settingsSrc) && /label: 'White'/.test(settingsSrc) && /write\(\{ figureBackground: value \}\)/.test(settingsSrc), 'Settings > Export: `Background`, Transparent / White, the help line')
    const grid = read('renderer/src/components/figures/FigureGridCanvas.tsx')
    check((grid.match(/readFigureBackground\(\)/g) ?? []).length >= 2 && /format === 'png' \? await readFigureBackground\(\) : 'white'/.test(grid), 'My Figures: Finish copy, Copy as SVG and the PNG save read the setting; TIFF = white')
    const gal = read('renderer/src/components/gallery/galleryActions.ts')
    check((gal.match(/readFigureBackground\(\)/g) ?? []).length >= 4 && /format === 'png' \? await readFigureBackground\(\) : 'white'/.test(gal), 'Gallery: Copy (one, several, SVG fallback) and Save to folder read the setting; TIFF = white')
    check(!/readFigureBackground/.test(read('renderer/src/components/figures/aiFigurePictures.ts')) && !/readFigureBackground/.test(read('renderer/src/components/figures/PanelHoverPreview.tsx')) && !/readFigureBackground/.test(read('renderer/src/components/gallery/galleryReviewPackage.ts')), 'the AI pictures, the hover preview and the review package stay white')
    check(/background: 'white'/.test(read('renderer/src/components/figures/figureExport.ts')) || /options\?\.background/.test(read('renderer/src/components/figures/figureExport.ts')), 'the exporter takes the background as an option')

    // Prompt 275: the version moved on (0.3.4, A-4); checked as "the same version everywhere, with its CHANGELOG section", not one fixed number
    log.push('6. the version (0.3.3 when written)')
    const pkg = JSON.parse(fs.readFileSync(path.join(SRC, '../package.json'), 'utf8')) as { version: string; license?: string }
    const lock = JSON.parse(fs.readFileSync(path.join(SRC, '../package-lock.json'), 'utf8')) as { version: string; packages: Record<string, { version?: string }> }
    // Wave 331: compared number by number (as text, '0.3.12' sorts before '0.3.3')
    const [major, minor, patch] = pkg.version.split('.').map(Number)
    const atLeast033 = major > 0 || minor > 3 || (minor === 3 && patch >= 3)
    check(/^\d+\.\d+\.\d+$/.test(pkg.version) && atLeast033 && lock.version === pkg.version, `package.json ${pkg.version}, package-lock.json ${lock.version}`)
    check(fs.readFileSync(path.join(SRC, '../CHANGELOG.md'), 'utf8').includes(`## [${pkg.version}] - `), `CHANGELOG.md has a ${pkg.version} section`)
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
      console.log(`verify-figure-background: ${failures} check(s) FAILED`)
      app.exit(1)
      return
    }
    console.log('verify-figure-background: all checks passed')
    app.exit(0)
  } catch (error) {
    for (const line of log) console.log(line)
    console.error(error)
    app.exit(1)
  }
})
