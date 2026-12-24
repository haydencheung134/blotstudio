// Prompt 297 (wave 296, spec Rev 337 OB-1..OB-6, OB-D3) - the Open Blot package written for real from a SYNTHETIC library in a temp folder (never a user's):
// a 16-bit scan with two crops (one rotated), a colour 8-bit scan with one crop, quantification regions, an antibody record and MW marks. The figure PNG and SVG
// come from the REAL renderer exporter (figureExport.ts, bundled with esbuild into a hidden window, its window.api calls backed by the real main functions).
// Checks: the layout (OB-2), every hash in `files`, the region bounds and bytes (OB-3a, against an independent sharp read), the schemas (OB-6), the RO-Crate shape
// (OB-D3), the Rebuild threshold of OB-V2 for every panel (shared/openblot/rebuildPanel.ts vs panel.png), the quantification recompute (exact), the hooks, and
// that a failed build leaves nothing behind.
//   npm run verify -- --lane 297 --only openblot-package --timeout 300
import { app, BrowserWindow, ipcMain } from 'electron'
import Ajv from 'ajv'
import { build } from 'esbuild'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import yauzl from 'yauzl'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createAnnotation } from '../src/main/db/annotationRepository'
import { createBlankPanel, getPanelWithContents, insertCropIntoCell, resolveBoundAnnotation } from '../src/main/db/figurePanelRepository'
import { resolveCropSourceImage } from '../src/main/db/cropBrowserRepository'
import { getImage, getToneMappedDataUrl, updateDisplay } from '../src/main/db/imageRepository'
import { createQuantRegion } from '../src/main/db/quantificationRepository'
import { createMwMark } from '../src/main/db/mwMarkRepository'
import { setAntibody } from '../src/main/db/cropAntibodyRepository'
import { resolveOriginalPath } from '../src/main/storage/originalFiles'
import { buildOpenBlotPackage } from '../src/main/openblot/buildOpenBlotPackage'
import { readPassportFromPng, readPngDensity } from '../src/shared/passport/embedCodecs'
import { isLayoutVisible } from '../src/shared/figureLayout'
import { comparePanels, decodeRegion, rebuildPanel } from '../src/shared/openblot/rebuildPanel'
import { recomputeQuantRegion } from '../src/shared/openblot/recomputeQuant'
import { importOne, makeTiff16 } from './helpers/passportLibrary'
import type { OpenBlotDeposit, OpenBlotJson, OpenBlotQuantification, OpenBlotRecipe } from '../src/shared/openblot/openBlotTypes'
import type { ExportLayoutRecord, PassportJson } from '../src/shared/passport/passportTypes'
import type Database from 'better-sqlite3'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const SRC = path.join(__dirname, '../../src')
const SCHEMAS = path.resolve('schemas')
const posixPath = (p: string): string => p.split(path.sep).join('/')
type Json = Record<string, unknown>

// ---------------------------------------------------------------- the renderer exporter in a hidden window (as verify-export-quality does)
function entrySource(): string {
  return `
import { exportPanelToPng, exportPanelToSvg, emptyLayoutRecord } from '${posixPath(path.join(SRC, 'renderer/src/components/figures/figureExport'))}'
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
  const pngLayout = emptyLayoutRecord()
  const png = await exportPanelToPng(contents.panel, contents.rows, cellsByRow, groupsById as any, contents.shapes, pngLayout, { background: 'white' })
  const svgLayout = emptyLayoutRecord()
  const svg = await exportPanelToSvg(contents.panel, contents.rows, cellsByRow, groupsById as any, contents.shapes, svgLayout)
  return { png: await toB64(png.blob), pngLayout, svg: svg.svg, failed: png.failedCropCells + svg.failedCropCells }
}
`
}

async function renderFigure(work: string, contents: unknown): Promise<{ png: Uint8Array; pngLayout: ExportLayoutRecord; svg: string; failed: number }> {
  const entry = path.join(work, 'entry.ts')
  fs.writeFileSync(entry, entrySource())
  const js = path.join(work, 'page.js')
  await build({ entryPoints: [entry], bundle: true, format: 'iife', platform: 'browser', target: 'chrome120', outfile: js, logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } })
  const html = path.join(work, 'page.html')
  fs.writeFileSync(html, '<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><script src="page.js"></script></body></html>')
  const win = new BrowserWindow({ show: false, webPreferences: { preload: path.join(work, 'preload.js'), sandbox: true, contextIsolation: true } })
  try {
    await win.loadFile(html)
    const r = (await win.webContents.executeJavaScript(`window.runExport(${JSON.stringify(contents)})`)) as { png: string; pngLayout: ExportLayoutRecord; svg: string; failed: number }
    return { png: new Uint8Array(Buffer.from(r.png, 'base64')), pngLayout: r.pngLayout, svg: r.svg, failed: r.failed }
  } finally {
    win.destroy()
  }
}

// ---------------------------------------------------------------- zip reading
function unzip(zipPath: string): Promise<Map<string, Buffer>> {
  return new Promise((resolve, reject) => {
    const out = new Map<string, Buffer>()
    yauzl.open(zipPath, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(err)
      zip.on('entry', (entry: yauzl.Entry) => {
        zip.openReadStream(entry, (e2, stream) => {
          if (e2 || !stream) return reject(e2)
          const parts: Buffer[] = []
          stream.on('data', (d: Buffer) => parts.push(d))
          stream.on('end', () => {
            out.set(entry.fileName, Buffer.concat(parts))
            zip.readEntry()
          })
        })
      })
      zip.on('end', () => resolve(out))
      zip.on('error', reject)
      zip.readEntry()
    })
  })
}
function zipEntryOrder(zipPath: string): Promise<Array<{ name: string; method: number }>> {
  return new Promise((resolve, reject) => {
    const out: Array<{ name: string; method: number }> = []
    yauzl.open(zipPath, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(err)
      zip.on('entry', (e: yauzl.Entry) => {
        out.push({ name: e.fileName, method: e.compressionMethod })
        zip.readEntry()
      })
      zip.on('end', () => resolve(out))
      zip.readEntry()
    })
  })
}
const sha = (b: Buffer | Uint8Array): string => crypto.createHash('sha256').update(b).digest('hex')

// ---------------------------------------------------------------- schema helpers (as verify-json-schemas)
function undescribedKeys(value: unknown, schema: Json, at: string, out: string[]): void {
  if (Array.isArray(value)) {
    const items = schema['items'] as Json | undefined
    if (!items) return
    value.forEach((v, i) => undescribedKeys(v, items, `${at}[${i}]`, out))
    return
  }
  if (value === null || typeof value !== 'object') return
  const props = schema['properties'] as Record<string, Json> | undefined
  const any = schema['anyOf'] as Json[] | undefined
  if (!props && any) {
    // a union (recipe steps): the branch whose `op` matches
    const op = (value as Json)['op']
    const branch = any.find((b) => ((b['properties'] as Record<string, Json> | undefined)?.['op']?.['const'] ?? null) === op) ?? any[0]
    undescribedKeys(value, branch, at, out)
    return
  }
  if (!props) {
    if (schema['additionalProperties'] === true || typeof schema['additionalProperties'] === 'object') return // a free map (quant table rows)
    out.push(`${at} (no properties in the schema)`)
    return
  }
  for (const [k, v] of Object.entries(value as Json)) {
    const sub = props[k]
    if (!sub) out.push(`${at}.${k}`)
    else undescribedKeys(v, sub, `${at}.${k}`, out)
  }
}

// ---------------------------------------------------------------- fixtures
const gauss = (x: number, c: number, s: number): number => Math.exp(-((x - c) ** 2) / (2 * s * s))

function nextEmptyCell(db: Database.Database, panelId: string, rowIndex: number): string {
  const c = getPanelWithContents(db, panelId)!
  const groups = new Map(c.groups.map((g) => [g.id, g]))
  const row = c.rows[rowIndex]
  const cell = c.cells.filter((x) => x.row_id === row.id && x.content_type === 'empty' && isLayoutVisible(x, groups)).sort((a, b) => a.column_start - b.column_start)[0]
  if (!cell) throw new Error(`no empty cell in row ${rowIndex}`)
  return cell.id
}
function addCrop(db: Database.Database, panelId: string, rowIndex: number, imageId: string, geometry: { x: number; y: number; width: number; height: number; rotationDeg: number }): { cellId: string; annotationId: string } {
  const ann = createAnnotation(db, { imageId, tool: 'rectangle', geometry })
  const cellId = nextEmptyCell(db, panelId, rowIndex)
  insertCropIntoCell(db, cellId, ann.id, 100)
  return { cellId, annotationId: ann.id }
}

const deposit: OpenBlotDeposit = {
  title: 'Fig O',
  creators: [{ name: 'A. Tester', orcid: '0000-0002-1825-0097' }, { name: 'B. Second', orcid: null }],
  description: 'Synthetic figure for the Open Blot package test.',
  licence: 'CC BY 4.0',
  keywords: ['GAPDH', 'anti-GAPDH']
}

async function run(): Promise<void> {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-297-openblot-'))
  const root = path.join(base, 'lib')
  const src = path.join(base, 'src')
  const work = path.join(base, 'work')
  const out = path.join(base, 'out')
  for (const d of [root, src, work, out]) fs.mkdirSync(d, { recursive: true })
  const db: Database.Database = openOrCreateProjectDatabase(root)
  try {
    // ---- the sources: a 16-bit scan with smooth bands, an 8-bit colour scan
    const W = 300
    const H = 200
    const tifA = path.join(src, 'blot A.tif')
    await makeTiff16(tifA, W, H, (x, y) => Math.round(3000 + x * 8 + y * 5 + 30000 * [60, 120, 180, 240].reduce((a, c) => a + gauss(x, c, 12), 0) * gauss(y, 80, 6) + 20000 * gauss(x, 160, 30) * gauss(y, 130, 7)))
    const pngB = path.join(src, 'colour B.png')
    const BW = 200
    const BH = 120
    const rgb = Buffer.alloc(BW * BH * 3)
    for (let y = 0; y < BH; y++) for (let x = 0; x < BW; x++) {
      const band = gauss(y, 60, 8) * (0.5 + 0.5 * gauss(x, 100, 40))
      rgb[(y * BW + x) * 3] = Math.round(30 + 200 * band)
      rgb[(y * BW + x) * 3 + 1] = Math.round(40 + 150 * band + x * 0.2)
      rgb[(y * BW + x) * 3 + 2] = Math.round(60 + 100 * band)
    }
    await sharp(rgb, { raw: { width: BW, height: BH, channels: 3 } }).png().toFile(pngB)
    const idA = await importOne(db, root, tifA, 'image/tiff')
    const idB = await importOne(db, root, pngB, 'image/png')
    updateDisplay(db, idA, { min: 2500, max: 36000, gamma: 1.3 })

    // ---- the figure: two crops on A (one rotated 15 deg), one crop on B
    const fig = createBlankPanel(db, { parentId: null, title: 'Fig O', numLanes: 2, notes: '', tagNames: [] }).id
    const c1 = addCrop(db, fig, 0, idA, { x: 40, y: 62, width: 230, height: 36, rotationDeg: 0 })
    const c2 = addCrop(db, fig, 0, idA, { x: 95, y: 112, width: 130, height: 36, rotationDeg: 15 })
    const c3 = addCrop(db, fig, 1, idB, { x: 30, y: 40, width: 140, height: 40, rotationDeg: 0 })
    setAntibody(db, c1.annotationId, { antibody: 'anti-GAPDH', productCode: 'sc-47724', dilution: '1:5000', supplier: 'Santa Cruz' })
    // quantification on A: two signals inside crop 1 and a background outside every crop
    createQuantRegion(db, { imageId: idA, role: 'signal', tool: 'rectangle', geometry: { x: 48.3, y: 70.6, width: 24, height: 19.2, rotationDeg: 0 } })
    createQuantRegion(db, { imageId: idA, role: 'signal', tool: 'rectangle', geometry: { x: 108, y: 70, width: 24.5, height: 20, rotationDeg: 7 } })
    createQuantRegion(db, { imageId: idA, role: 'background', tool: 'rectangle', geometry: { x: 150, y: 20, width: 30, height: 15, rotationDeg: 0 } })
    // MW marks on crop 1
    createMwMark(db, { imageId: idA, position: { x: 45, y: 70 }, annotationIds: [c1.annotationId], valueKda: 55 })
    createMwMark(db, { imageId: idA, position: { x: 45, y: 90 }, annotationIds: [c1.annotationId], valueKda: 35 })

    // ---- the real renderer exporter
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
    const rendered = await renderFigure(work, getPanelWithContents(db, fig))
    check(rendered.failed === 0 && rendered.pngLayout.crops.length === 3 && rendered.pngLayout.scale === 3, `the real exporter drew 3 crops at 3x (failed ${rendered.failed}, ${rendered.pngLayout.crops.length} crops, scale ${rendered.pngLayout.scale})`)
    for (const c of rendered.pngLayout.crops) log.push(`  info crop ${c.cellId.slice(0, 8)}: cell width ${c.cellWidth.toFixed(2)} units, drawn ${c.rect.width.toFixed(2)} x ${c.rect.height.toFixed(2)} at ${c.rect.x.toFixed(2)}, ${c.rect.y.toFixed(2)}`)

    // ---- 1. build
    log.push('1. build the package')
    const zipPath = path.join(out, 'Fig O.openblot.zip')
    const t0 = Date.now()
    const result = await buildOpenBlotPackage(db, root, { panelId: fig, zipPath, png: rendered.png, pngLayout: rendered.pngLayout, svg: rendered.svg, failedCropCells: 0, sourceChangedSinceLock: false, appVersion: '0.3.7', deposit })
    log.push(`  info built in ${Date.now() - t0} ms, ${result.sizeBytes} bytes; warnings: ${result.warnings.join(' | ') || 'none'}`)
    check(fs.existsSync(zipPath) && fs.readdirSync(out).sort().join('|') === 'Fig O.openblot.zip|Fig O.openblot.zip.sha256.txt', `the zip and its .sha256.txt, nothing else in the folder (${fs.readdirSync(out).join(', ')})`)
    check(fs.readFileSync(`${zipPath}.sha256.txt`, 'utf8') === `${sha(fs.readFileSync(zipPath))}  Fig O.openblot.zip\n`, '.sha256.txt holds the zip\'s SHA-256 and its name')
    const entries = await zipEntryOrder(zipPath)
    check(entries[0]?.name === 'openblot.json' && entries.every((e) => e.method === 8), `openblot.json is the first entry; every entry deflated (${entries.filter((e) => e.method !== 8).map((e) => e.name).join(', ') || 'all'})`)
    const files = await unzip(zipPath)
    const json = JSON.parse(files.get('openblot.json')!.toString('utf8')) as OpenBlotJson

    // ---- 2. OB-2 layout
    log.push('2. layout (OB-2)')
    const sidA = getImage(db, idA)!.content_hash.slice(0, 12)
    const sidB = getImage(db, idB)!.content_hash.slice(0, 12)
    const expected = [
      'openblot.json', 'README.txt', 'LICENSE.txt', 'figure/figure.png', 'figure/figure.svg', 'figure/passport.json', 'ro-crate-metadata.json', '.zenodo.json',
      ...[c1, c2, c3].flatMap((c) => [`panels/${c.cellId}/panel.png`, `panels/${c.cellId}/recipe.json`]), `panels/${c1.cellId}/quantification.json`,
      ...[[sidA, '.tif'], [sidB, '.png']].flatMap(([s, ext]) => [`sources/${s}/original${ext}`, `sources/${s}/region.bin`, `sources/${s}/preview.png`])
    ].sort()
    const got = [...files.keys()].sort()
    check(JSON.stringify(got) === JSON.stringify(expected), `exactly the OB-2 files (no viewer.html, no signature/) (${got.filter((f) => !expected.includes(f)).join(', ') || 'no extra'}; missing ${expected.filter((f) => !got.includes(f)).join(', ') || 'none'})`)
    check(json.format === 'openblot' && json.formatVersion === '1.0-draft' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(json.packageId) && /Z$/.test(json.createdAt) && json.createdWith.app === 'BlotStudio' && json.passport === 'figure/passport.json', 'format, version, a v4 packageId, createdAt in UTC (Z), createdWith, passport path')
    check(json.panels.map((p) => p.panelId).join() === [c1, c2, c3].map((c) => c.cellId).join() && json.panels.map((p) => p.label).join() === 'P1,P2,P3', 'panels in reading order, panelId = the cell id, label = P1..P3')
    check(json.sources.map((s) => s.sourceId).join() === `${sidA},${sidB}`, 'sourceId = the first 12 hex of the content hash')

    // ---- 3. files[]: every file but openblot.json, hashes and sizes right
    log.push('3. files and hashes')
    const listed = new Map(json.files.map((f) => [f.path, f]))
    const shouldList = got.filter((f) => f !== 'openblot.json')
    check(json.files.length === shouldList.length && shouldList.every((f) => listed.has(f)), `files lists every file except openblot.json (${json.files.length} of ${shouldList.length})`)
    const bad = json.files.filter((f) => !files.has(f.path) || files.get(f.path)!.length !== f.sizeBytes || sha(files.get(f.path)!) !== f.sha256)
    check(bad.length === 0, `every listed size and SHA-256 matches the zip entry (${bad.map((f) => f.path).join(', ') || 'all'})`)
    const storedA = await resolveOriginalPath(root, idA, getImage(db, idA)!.content_hash)
    const sA = json.sources[0]
    check(files.get(sA.original.path)!.equals(fs.readFileSync(storedA)) && sA.original.sha256 === getImage(db, idA)!.content_hash && sA.original.fileName === 'blot A.tif' && sA.original.mediaType === 'image/tiff', 'original.tif is byte-identical to the stored original; sha256 = content hash; name and media type')

    // ---- 4. the figure and its passport
    log.push('4. figure/')
    const figPng = new Uint8Array(files.get('figure/figure.png')!)
    const embedded = readPassportFromPng(figPng)
    const sidecar = JSON.parse(files.get('figure/passport.json')!.toString('utf8')) as PassportJson
    check(embedded !== null && (JSON.parse(embedded) as PassportJson).copy === 'embedded' && sidecar.copy === 'sidecar', 'figure.png carries the embedded passport; passport.json is the sidecar copy')
    check(Math.round((readPngDensity(figPng)?.x ?? 0) * 0.0254) === 300,`figure.png is 300 dpi (${JSON.stringify(readPngDensity(figPng))})`)
    check(sidecar.exportedFile?.sha256 === sha(figPng) && sidecar.sources.every((s) => s.file !== null && files.has(s.file.fileName.replace(/^\.\.\//, '')) && sha(files.get(s.file.fileName.replace(/^\.\.\//, ''))!) === s.file.sha256), 'the passport names figure.png by its SHA-256 and each source by its path in the package')
    check(/<metadata id="blotstudio-passport">/.test(files.get('figure/figure.svg')!.toString('utf8')), 'figure.svg carries the passport metadata')
    const meta = await sharp(figPng).metadata()
    check(json.figure.widthPx === meta.width && json.figure.heightPx === meta.height && json.figure.name === 'Fig O' && json.figure.files.join() === 'figure/figure.png,figure/figure.svg,figure/passport.json', `figure: name, size ${json.figure.widthPx} x ${json.figure.heightPx}, files`)

    // ---- 5. regions
    log.push('5. regions (OB-3a)')
    const regionOf = (sid: string): OpenBlotJson['sources'][number] => json.sources.find((s) => s.sourceId === sid)!
    const rA = regionOf(sidA).region
    const rB = regionOf(sidB).region
    check(rA.sampleType === 'uint16' && rA.channels === 1 && rB.sampleType === 'uint8' && rB.channels === 3 && rA.byteOrder === 'little', `A: uint16 x 1, B: uint8 x 3, little-endian (${rA.sampleType}/${rA.channels}, ${rB.sampleType}/${rB.channels})`)
    check(files.get(rA.path)!.length === rA.width * rA.height * 2 && files.get(rB.path)!.length === rB.width * rB.height * 3 && sha(files.get(rA.path)!) === rA.sha256, 'region.bin sizes = width x height x channels x bytes; region.sha256 right')
    const indep = await sharp(fs.readFileSync(storedA)).extract({ left: rA.x, top: rA.y, width: rA.width, height: rA.height }).toColourspace('grey16').raw({ depth: 'ushort' }).toBuffer()
    check(indep.equals(files.get(rA.path)!), 'region.bin of A = an independent sharp read of the original (16-bit, no display, no resampling)')
    // every crop's corners (passport derived) inside the region; the region = union + 10 % (clipped to the image), widened only for the measured regions
    for (const p of sidecar.panels) {
      const sid = p.image.contentHash.slice(0, 12)
      const r = regionOf(sid).region
      const cs = p.crop.derived?.corners ?? []
      check(cs.length === 4 && cs.every((c) => c.x >= r.x - 0.5 && c.x <= r.x + r.width + 0.5 && c.y >= r.y - 0.5 && c.y <= r.y + r.height + 0.5), `${p.panel}: every crop corner lies inside the region of its source`)
    }
    const cornersB = sidecar.panels[2].crop.derived!.corners!
    const bx0 = Math.min(...cornersB.map((c) => c.x))
    const bx1 = Math.max(...cornersB.map((c) => c.x))
    const by0 = Math.min(...cornersB.map((c) => c.y))
    const by1 = Math.max(...cornersB.map((c) => c.y))
    const expB = { x: Math.max(0, Math.floor(bx0 - 0.1 * (bx1 - bx0))), y: Math.max(0, Math.floor(by0 - 0.1 * (by1 - by0))), x1: Math.min(BW, Math.ceil(bx1 + 0.1 * (bx1 - bx0))), y1: Math.min(BH, Math.ceil(by1 + 0.1 * (by1 - by0))) }
    log.push(`  info region B ${rB.x},${rB.y} ${rB.width}x${rB.height}; crop box ${bx0},${by0}..${bx1},${by1}; expected ${JSON.stringify(expB)}`)
    check(Math.abs(rB.x - expB.x) <= 1 && Math.abs(rB.y - expB.y) <= 1 && Math.abs(rB.x + rB.width - expB.x1) <= 1 && Math.abs(rB.y + rB.height - expB.y1) <= 1, 'region of B = the crop box + 10 % on each side (within the 1 px of rounding between the drawn and the stored frame)')
    check(regionOf(sidA).fullSize.width === W && regionOf(sidA).fullSize.height === H && regionOf(sidA).detector.maxValueKind === 'file-max' && regionOf(sidA).detector.maxValue === 65535, 'A: full size, detector file-max 65,535 (no stated maximum)')
    const previewMeta = await sharp(files.get(regionOf(sidA).preview)!).metadata()
    check(previewMeta.width === W && previewMeta.height === H && previewMeta.format === 'png', `preview.png of A: the whole scan (${previewMeta.width} x ${previewMeta.height})`)

    // ---- 6. panels: records, rebuild threshold (OB-V2)
    log.push('6. panels: rebuild from region.bin + recipe.json (OB-V2 threshold: mean <= 2, 99 % within 4)')
    for (const p of json.panels) {
      const recipe = JSON.parse(files.get(p.recipe)!.toString('utf8')) as OpenBlotRecipe
      const src = regionOf(p.sourceId).region
      const region = decodeRegion(new Uint8Array(files.get(src.path)!), src.width, src.height, src.channels, src.sampleType)
      const rebuilt = rebuildPanel(region, recipe)
      const pub = await sharp(files.get(p.panelImage)!).raw().toBuffer({ resolveWithObject: true })
      const d = comparePanels(rebuilt, { width: pub.info.width, height: pub.info.height, channels: pub.info.channels, pixels: pub.data })
      log.push(`  info ${p.label}: ${rebuilt.width} x ${rebuilt.height}, mean |diff| ${d.meanAbsDiff.toFixed(3)}, within 4 levels ${(d.shareWithin4 * 100).toFixed(2)} %, max ${d.maxAbsDiff}`)
      check(d.matches, `${p.label}: rebuilt panel matches panel.png (mean ${d.meanAbsDiff.toFixed(3)} <= 2, ${(d.shareWithin4 * 100).toFixed(2)} % >= 99 %)`)
      check(p.rectInFigure.width === pub.info.width && p.rectInFigure.height === pub.info.height, `${p.label}: rectInFigure is the size of panel.png`)
      // panel.png = exactly those pixels of figure.png
      const cut = await sharp(figPng).extract({ left: p.rectInFigure.x, top: p.rectInFigure.y, width: p.rectInFigure.width, height: p.rectInFigure.height }).removeAlpha().raw().toBuffer()
      check(cut.equals(pub.data), `${p.label}: panel.png = the figure.png pixels at rectInFigure`)
    }
    const rec2 = JSON.parse(files.get(json.panels[1].recipe)!.toString('utf8')) as OpenBlotRecipe
    check(rec2.steps.map((s) => s.op).join() === 'display,crop' && Math.abs((rec2.steps[1] as { angleDeg: number }).angleDeg - 15) < 0.01 && rec2.space === 'region' && /bilinear/.test(rec2.note), `P2 recipe: display then crop, angle 15 deg (${(rec2.steps[1] as { angleDeg: number }).angleDeg}), note states the canvas resampling`)
    const p1 = json.panels[0]
    check(p1.antibody?.antibody === 'anti-GAPDH' && p1.antibody.rrid === null && json.panels[1].antibody === null, 'P1 carries the antibody record (rrid null); P2 none')
    check(p1.mwMarkers.length === 2 && p1.mwMarkers[0].kda === 55 && p1.mwMarkers[1].kda === 35 && p1.mwMarkers[0].yInPanel < p1.mwMarkers[1].yInPanel && p1.mwMarkers.every((m) => m.yInPanel >= 0 && m.yInPanel <= p1.rectInFigure.height), `P1 MW markers 55 above 35, inside the panel (${JSON.stringify(p1.mwMarkers)})`)
    const yExpected = ((70 - 62) / 36) * p1.rectInFigure.height
    check(Math.abs(p1.mwMarkers[0].yInPanel - yExpected) < 3, `the 55 kDa mark sits where its source row maps (${p1.mwMarkers[0].yInPanel} vs about ${yExpected.toFixed(1)})`)
    // DC-5 (P301): each panel's detectorClipping is the passport panel's record copied as is (null when the passport has none); duplicateOf likewise (P302; this fixture has no copy, so null)
    const passportClipping = new Map(sidecar.panels.map((sp) => [sp.cellId, sp.detectorClipping ?? null]))
    check(json.panels.every((p) => JSON.stringify(p.detectorClipping) === JSON.stringify(passportClipping.get(p.panelId) ?? null)), `detectorClipping = the passport panel's record (${JSON.stringify(json.panels.map((p) => p.detectorClipping))})`)
    check(json.panels.some((p) => p.detectorClipping !== null), 'at least one panel has a counted detectorClipping')
    const passportDuplicateOf = new Map(sidecar.panels.map((sp) => [sp.cellId, sp.duplicateOf ?? null]))
    check(json.panels.every((p) => JSON.stringify(p.duplicateOf) === JSON.stringify(passportDuplicateOf.get(p.panelId) ?? null)), `duplicateOf = the passport panel's record, null when absent (${JSON.stringify(json.panels.map((p) => p.duplicateOf))})`)
    check(p1.quantification === `panels/${c1.cellId}/quantification.json` && json.panels[1].quantification === null && json.panels[2].quantification === null, 'quantification.json only for the panel with regions inside it')

    // ---- 7. quantification recompute (exact)
    log.push('7. quantification recompute')
    const quant = JSON.parse(files.get(p1.quantification!)!.toString('utf8')) as OpenBlotQuantification
    const regionA = decodeRegion(new Uint8Array(files.get(rA.path)!), rA.width, rA.height, rA.channels, rA.sampleType)
    check(quant.regions.length === 3 && quant.regions.filter((r) => r.role === 'signal').length === 2 && quant.regions[2].role === 'background', `two signals and the background (${quant.regions.map((r) => r.role).join(', ')})`)
    for (const r of quant.regions) {
      const m = recomputeQuantRegion(regionA, { x: rA.x, y: rA.y }, regionOf(sidA).fullSize, r, quant.rules)
      check(m.rawIntegratedDensity === r.rawIntegratedDensity && m.pixelCount === r.pixelCount && m.meanPerPixel === r.meanPerPixel, `${r.role} ${r.entryNumber ?? ''}: recomputed raw integrated density ${m.rawIntegratedDensity} = stored ${r.rawIntegratedDensity} exactly (${m.pixelCount} px)`)
    }
    check(quant.results.length === 3 && quant.results.every((row) => 'backgroundSubtractedValue' in row) && /centre/.test(quant.rules.inclusion), 'the quant table rows the user sees, and the inclusion rule in words')

    // ---- 8. schemas
    log.push('8. schemas (OB-6)')
    const ajv = new Ajv({ allErrors: true })
    const schemaOf = (n: string): Json => JSON.parse(fs.readFileSync(path.join(SCHEMAS, n), 'utf8')) as Json
    const validators: Array<[string, Json, unknown[]]> = [
      ['openblot.schema.json', schemaOf('openblot.schema.json'), [json]],
      ['openblot-recipe.schema.json', schemaOf('openblot-recipe.schema.json'), json.panels.map((p) => JSON.parse(files.get(p.recipe)!.toString('utf8')))],
      ['openblot-quantification.schema.json', schemaOf('openblot-quantification.schema.json'), [quant]]
    ]
    for (const [name, schema, docs] of validators) {
      const v = ajv.compile(schema)
      for (const doc of docs) {
        const ok = v(doc) as boolean
        check(ok, `${name}: valid${ok ? '' : ` - ${(v.errors ?? []).slice(0, 3).map((e) => `${(e as { dataPath?: string }).dataPath} ${e.message}`).join('; ')}`}`)
        const missing: string[] = []
        undescribedKeys(doc, schema, name, missing)
        check(missing.length === 0, `${name}: every key described${missing.length ? ` - ${missing.slice(0, 5).join(', ')}` : ''}`)
      }
    }

    // ---- 9. RO-Crate (OB-D3) and .zenodo.json
    log.push('9. RO-Crate and Zenodo')
    const crate = JSON.parse(files.get('ro-crate-metadata.json')!.toString('utf8')) as { '@context': unknown; '@graph': Json[] }
    const byId = new Map(crate['@graph'].map((e) => [e['@id'] as string, e]))
    const descriptor = byId.get('ro-crate-metadata.json')
    const rootDs = byId.get('./')
    check(crate['@context'] === 'https://w3id.org/ro/crate/1.1/context', '@context is the RO-Crate 1.1 context URL as a string')
    check(descriptor?.['@type'] === 'CreativeWork' && (descriptor['about'] as Json)?.['@id'] === './' && (descriptor['conformsTo'] as Json)?.['@id'] === 'https://w3id.org/ro/crate/1.1', 'the metadata descriptor: CreativeWork, about ./, conformsTo RO-Crate 1.1')
    check(rootDs?.['@type'] === 'Dataset' && rootDs['name'] === 'Fig O' && typeof rootDs['datePublished'] === 'string' && (rootDs['license'] as Json)?.['@id'] === 'https://creativecommons.org/licenses/by/4.0/', 'the root ./ Dataset: name, datePublished, license CC BY 4.0')
    const parts = ((rootDs?.['hasPart'] as Json[]) ?? []).map((p) => p['@id'] as string)
    const shouldPart = got.filter((f) => f !== 'ro-crate-metadata.json')
    check(shouldPart.every((f) => parts.includes(f)) && parts.length === shouldPart.length, `hasPart names every file in the zip (${parts.length} of ${shouldPart.length}; missing ${shouldPart.filter((f) => !parts.includes(f)).join(', ') || 'none'})`)
    check(shouldPart.every((f) => typeof byId.get(f)?.['encodingFormat'] === 'string') && shouldPart.filter((f) => f !== 'openblot.json').every((f) => byId.get(f)?.['contentSize'] === String(files.get(f)!.length)), 'every file has an entity with encodingFormat and its contentSize')
    const authors = (rootDs?.['author'] as Json[]).map((a) => a['@id'])
    check(authors[0] === 'https://orcid.org/0000-0002-1825-0097' && byId.get(authors[0] as string)?.['@type'] === 'Person' && String(authors[1]).startsWith('#'), 'authors: Person entities, the ORCID URL as @id when given')
    const zen = JSON.parse(files.get('.zenodo.json')!.toString('utf8')) as Json
    check(zen['upload_type'] === 'dataset' && zen['license'] === 'cc-by-4.0' && zen['access_right'] === 'open' && (zen['creators'] as Json[])[0]['orcid'] === '0000-0002-1825-0097' && (zen['keywords'] as string[]).join() === 'GAPDH,anti-GAPDH', '.zenodo.json: dataset, cc-by-4.0, open, creators with ORCID, keywords')
    const licence = files.get('LICENSE.txt')!.toString('utf8')
    check(/CC BY 4\.0/.test(licence) && licence.includes('https://creativecommons.org/licenses/by/4.0/') && /A\. Tester/.test(licence), 'LICENSE.txt: the CC BY 4.0 notice with its URL and the creators')
    check(/viewer\.html|image viewer/.test(files.get('README.txt')!.toString('utf8')) && /1\.0-draft/.test(files.get('README.txt')!.toString('utf8')), 'README.txt: how to open, the format version')

    // ---- 10. the hooks (P300): viewer.html before openblot.json (listed), a signature after (not listed)
    log.push('10. hooks')
    const zip2 = path.join(out, 'Fig O hooks.openblot.zip')
    const r2 = await buildOpenBlotPackage(db, root, {
      panelId: fig, zipPath: zip2, png: rendered.png, pngLayout: rendered.pngLayout, svg: rendered.svg, failedCropCells: 0, sourceChangedSinceLock: false, appVersion: '0.3.7',
      deposit: { ...deposit, licence: 'All rights reserved' },
      willAddSignature: true,
      extraFiles: [{ path: 'viewer.html', data: '<!DOCTYPE html><html><body>viewer</body></html>' }],
      afterOpenBlotJson: async (stage, j) => {
        const entry = await stage.entryOf('openblot.json')
        await stage.addFile('signature/signature.json', JSON.stringify({ format: 'openblot-signature', packageId: j.packageId, openblotJsonSha256: entry.sha256 }))
      }
    })
    const files2 = await unzip(zip2)
    const crate2 = JSON.parse(files2.get('ro-crate-metadata.json')!.toString('utf8')) as { '@graph': Json[] }
    const parts2 = ((crate2['@graph'].find((e) => e['@id'] === './')!['hasPart'] as Json[]) ?? []).map((p) => p['@id'])
    check(files2.has('viewer.html') && r2.json.files.some((f) => f.path === 'viewer.html') && files2.has('signature/signature.json') && !r2.json.files.some((f) => f.path.startsWith('signature/')), 'viewer.html (extraFiles) is listed in files; signature/signature.json (afterOpenBlotJson) is in the zip and not listed')
    check(parts2.includes('viewer.html') && parts2.includes('signature/signature.json') && /viewer\.html/.test(files2.get('README.txt')!.toString('utf8')), 'RO-Crate names the viewer and the signature; README tells how to open viewer.html')
    const zen2 = JSON.parse(files2.get('.zenodo.json')!.toString('utf8')) as Json
    check(zen2['license'] === undefined && zen2['access_right'] === 'closed' && /All rights reserved/.test(files2.get('LICENSE.txt')!.toString('utf8')) && /A\. Tester, B\. Second/.test(files2.get('LICENSE.txt')!.toString('utf8')), 'All rights reserved: no Zenodo licence, closed access, LICENSE.txt names the creators')
    const zip3 = path.join(out, 'Fig O bad.openblot.zip')
    let refused = ''
    try {
      await buildOpenBlotPackage(db, root, {
        panelId: fig, zipPath: zip3, png: rendered.png, pngLayout: rendered.pngLayout, svg: rendered.svg, failedCropCells: 0, sourceChangedSinceLock: false, appVersion: '0.3.7', deposit,
        afterOpenBlotJson: async (stage) => stage.addFile('late.txt', 'not listed')
      })
    } catch (error) {
      refused = error instanceof Error ? error.message : String(error)
    }
    check(/signature\//.test(refused) && !fs.existsSync(zip3) && fs.readdirSync(out).every((n) => !n.startsWith('.')), `a file added after openblot.json outside signature/ is refused, and no zip or temporary file is left ("${refused}")`)

    // ---- 11. a strong DOWNSCALE (a 1,150 px crop into one cell): is the canvas still plain bilinear? (Chromium may filter large downscales differently)
    log.push('11. a crop drawn much smaller than its source')
    const figD = createBlankPanel(db, { parentId: null, title: 'Fig D', numLanes: 3, notes: '', tagNames: [] }).id
    const tifC = path.join(src, 'wide C.tif')
    await makeTiff16(tifC, 1200, 160, (x, y) => Math.round(2000 + 25000 * gauss(y, 80, 10) * (0.6 + 0.4 * Math.sin(x / 9))))
    const idC = await importOne(db, root, tifC, 'image/tiff')
    addCrop(db, figD, 0, idC, { x: 20, y: 50, width: 1150, height: 60, rotationDeg: 0 })
    const renderedD = await renderFigure(work, getPanelWithContents(db, figD))
    const zipD = path.join(out, 'Fig D.openblot.zip')
    const rD = await buildOpenBlotPackage(db, root, { panelId: figD, zipPath: zipD, png: renderedD.png, pngLayout: renderedD.pngLayout, svg: renderedD.svg, failedCropCells: 0, sourceChangedSinceLock: false, appVersion: '0.3.7', deposit })
    const filesD = await unzip(zipD)
    const pD = rD.json.panels[0]
    const srcD = rD.json.sources[0].region
    const recD = JSON.parse(filesD.get(pD.recipe)!.toString('utf8')) as OpenBlotRecipe
    const rebuiltD = rebuildPanel(decodeRegion(new Uint8Array(filesD.get(srcD.path)!), srcD.width, srcD.height, srcD.channels, srcD.sampleType), recD)
    const pubD = await sharp(filesD.get(pD.panelImage)!).raw().toBuffer({ resolveWithObject: true })
    const dD = comparePanels(rebuiltD, { width: pubD.info.width, height: pubD.info.height, channels: pubD.info.channels, pixels: pubD.data })
    const cropStep = recD.steps[1] as { corners: number[][]; outputWidth: number }
    log.push(`  info downscale ${((cropStep.corners[1][0] - cropStep.corners[0][0]) / cropStep.outputWidth).toFixed(2)} source px per output px: mean |diff| ${dD.meanAbsDiff.toFixed(3)}, within 4 levels ${(dD.shareWithin4 * 100).toFixed(2)} %, max ${dD.maxAbsDiff}`)
    check(dD.matches, `the downscaled panel also meets the Rebuild threshold (mean ${dD.meanAbsDiff.toFixed(3)}, ${(dD.shareWithin4 * 100).toFixed(2)} %)`)

    const tmpLeft = fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('bs-openblot-'))
    log.push(`  info staging folders left in the temp folder by any run: ${tmpLeft.length}`)
  } finally {
    db.close()
    try {
      fs.rmSync(base, { recursive: true, force: true })
    } catch {
      // a lock in the temp folder
    }
  }
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(async () => {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-openblot-package: all checks passed' : `verify-openblot-package: ${failures} check(s) FAILED`)
  app.exit(failures === 0 ? 0 : 1)
})
