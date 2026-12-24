// Prompt 301 (spec Rev 337 DC-5) - detector clipping in quantification and in the passport, on a SYNTHETIC library in a temporary folder (never a user library):
//   - a 16-bit TIFF (no stated maximum) with a 6 x 4 block at 65,535 (24 px, file-max) and a second TIFF clipped flat at 48,213 (plateau);
//   - quantification: per region the full-resolution clipped pixels (24 / 0, pixel centres as measure.ts), the region tooltip, Copy table's LAST column
//     `Detector-clipped px` with every earlier column unchanged;
//   - the PNG export's passport: each panel's `detectorClipping` {maxValue, kind, pixelsInCrop, fractionInCrop, pixelsInImage} counted inside the crop's frame (an
//     axis-aligned crop, a rotated crop by its polygon, a clean crop), the old saturation fields still there, and the legend line
//     `Panel P1: 24 pixels clipped at the detector.` only for the panels with clipped pixels; the passport schema describes the new field.
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { createAnnotation } from '../src/main/db/annotationRepository'
import { createBlankPanel, getPanelWithContents, insertCropIntoCell } from '../src/main/db/figurePanelRepository'
import { createQuantRegion, getQuantResults } from '../src/main/db/quantificationRepository'
import { detectorClippedPerRegion, detectorClippingSummary } from '../src/main/display/detectorClippingCache'
import { writeFigureExport } from '../src/main/passport/exportWithPassport'
import { cellPixelRect, computeLayout, isLayoutVisible } from '../src/shared/figureLayout'
import { pointInPolygon } from '../src/shared/cropGeometry'
import { tableToTsv, tableToTsvWithClipping } from '../src/shared/quantTable'
import { regionClippedTooltip } from '../src/shared/detectorClipping'
import type { ExportLayoutRecord, PassportJson } from '../src/shared/passport/passportTypes'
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
async function importOne(db: Database.Database, root: string, file: string): Promise<string> {
  const r = await commitImport(db, root, [{ path: file, fileSizeBytes: fs.statSync(file).size, hash: await sha256Stream(file), mimeType: 'image/tiff' }], null)
  if (r.importedCount !== 1) throw new Error(`import failed: ${file} ${JSON.stringify(r.failed)}`)
  return r.imageIds[0]
}
function realCellWidth(db: Database.Database, panelId: string, cellId: string): number {
  const c = getPanelWithContents(db, panelId)!
  const groups = new Map(c.groups.map((g) => [g.id, g]))
  const layout = computeLayout(c.panel, c.rows, new Map(c.rows.map((r) => [r.id, c.cells.filter((x) => x.row_id === r.id)])), groups)
  const cell = c.cells.find((x) => x.id === cellId)!
  return cellPixelRect(cell, layout, c.rows.findIndex((r) => r.id === cell.row_id)).width
}
function addCrop(db: Database.Database, panelId: string, imageId: string, geometry: { x: number; y: number; width: number; height: number; rotationDeg: number }): void {
  const ann = createAnnotation(db, { imageId, tool: 'rectangle', geometry })
  const c = getPanelWithContents(db, panelId)!
  const groups = new Map(c.groups.map((g) => [g.id, g]))
  const row = c.rows[0]
  const cell = c.cells.filter((x) => x.row_id === row.id && x.content_type === 'empty' && isLayoutVisible(x, groups)).sort((a, b) => a.column_start - b.column_start)[0]
  insertCropIntoCell(db, cell.id, ann.id, realCellWidth(db, panelId, cell.id))
}
function layoutOf(db: Database.Database, panelId: string): ExportLayoutRecord {
  const c = getPanelWithContents(db, panelId)!
  const groups = new Map(c.groups.map((g) => [g.id, g]))
  const rowIndex = new Map(c.rows.map((r, i) => [r.id, i]))
  const crops = c.cells
    .filter((x) => x.content_type === 'crop' && x.frame_height_px !== null && isLayoutVisible(x, groups))
    .map((x) => ({ cellId: x.id, rowIndex: rowIndex.get(x.row_id)!, columnStart: x.column_start, rect: { x: x.column_start * CELL_W, y: 0, width: realCellWidth(db, panelId, x.id), height: x.frame_height_px! }, cellWidth: realCellWidth(db, panelId, x.id), rendered: true }))
  return { scale: 3, bleedLeft: 0, bleedTop: 0, widthPx: 900, heightPx: 600, crops, mwLabels: [] }
}

const W = 120
const H = 80
const inBlock = (x: number, y: number): boolean => x >= 40 && x < 46 && y >= 30 && y < 34
const base = (x: number, y: number): number => 1000 + ((x * 37 + y * 11) % 900)

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-301q-lib-'))
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-301q-src-'))
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-301q-out-'))
  const db = openOrCreateProjectDatabase(root)
  try {
    const tifA = path.join(src, 'clipped block.tif')
    await makeTiff16(tifA, W, H, (x, y) => (inBlock(x, y) ? 65535 : base(x, y)))
    const tifP = path.join(src, 'flat top.tif')
    await makeTiff16(tifP, W, H, (x, y) => Math.min(48213, Math.round(base(x, y) + 60000 * Math.exp(-((y - 40) ** 2) / 50) * Math.exp(-((x - 60) ** 2) / 800))))
    const idA = await importOne(db, root, tifA)
    const idP = await importOne(db, root, tifP)

    // ---- the analysis
    const a = await detectorClippingSummary(db, root, idA)
    check(a.kind === 'file-max' && a.maxValue === 65535 && a.count === 24 && a.width === W && a.height === H, `A: file-max 65,535, 24 px (${JSON.stringify(a)})`)
    const p = await detectorClippingSummary(db, root, idP)
    check(p.kind === 'plateau' && p.maxValue === 48213 && p.count > 20, `P: plateau at 48,213 (${p.kind}, ${p.count} px)`)

    // ---- quantification
    const r1 = createQuantRegion(db, { imageId: idA, role: 'signal', tool: 'rectangle', geometry: { x: 35, y: 25, width: 20, height: 15, rotationDeg: 0 } })
    const r2 = createQuantRegion(db, { imageId: idA, role: 'signal', tool: 'rectangle', geometry: { x: 80, y: 50, width: 20, height: 15, rotationDeg: 0 } })
    const r3 = createQuantRegion(db, { imageId: idA, role: 'background', tool: 'rectangle', geometry: { x: 2, y: 2, width: 10, height: 10, rotationDeg: 0 } })
    const ids = [r1, r2, r3].map((r) => r.region.id)
    const counts = await detectorClippedPerRegion(db, root, idA)
    check(counts[ids[0]] === 24 && counts[ids[1]] === 0 && counts[ids[2]] === 0, `per region: 24 / 0 / 0 (${JSON.stringify(Object.values(counts))})`)
    check(regionClippedTooltip(24) === '24 pixels in this region are clipped at the detector: its value is a lower bound', 'the region tooltip')
    const results = await getQuantResults(db, root, idA)
    const plain = tableToTsv(results).split('\n')
    const withCol = tableToTsvWithClipping(results, counts).split('\n')
    check(withCol.length === plain.length && withCol.every((line, i) => line === `${plain[i]}\t${i === 0 ? 'Detector-clipped px' : String(counts[results[i - 1].regionId] ?? 0)}`), 'Copy table: `Detector-clipped px` appended as the last column; every earlier column unchanged')
    const entry1 = results.findIndex((r) => r.regionId === ids[0])
    check(entry1 >= 0 && withCol[entry1 + 1].endsWith('\t24'), `the clipped region's row ends with 24 (${JSON.stringify(withCol[entry1 + 1])})`)
    check(tableToTsvWithClipping(results, null).split('\n').slice(1).every((l) => l.endsWith('\t')), 'not counted yet: the cells are blank')

    // ---- the passport
    const fig = createBlankPanel(db, { parentId: null, title: 'Fig clip', numLanes: 4, notes: '', tagNames: [] }).id
    addCrop(db, fig, idA, { x: 30, y: 20, width: 30, height: 20, rotationDeg: 0 }) // P1: the whole block
    addCrop(db, fig, idA, { x: 36, y: 22, width: 20, height: 12, rotationDeg: 25 }) // P2: rotated
    addCrop(db, fig, idA, { x: 80, y: 50, width: 30, height: 20, rotationDeg: 0 }) // P3: clean
    const png = new Uint8Array(await sharp({ create: { width: 90, height: 60, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer())
    const o = await writeFigureExport(db, root, { appVersion: '0.3.8', background: 'transparent', failedCropCells: 0, sourceChangedSinceLock: false, panelId: fig, filePath: path.join(out, 'Fig clip.png'), format: 'png', data: png, layout: layoutOf(db, fig), passportOn: true })
    check(o.state === 'written', `the export is written (${o.state})`)
    const j = JSON.parse(fs.readFileSync(path.join(out, 'Fig clip passport', 'passport.json'), 'utf8')) as PassportJson
    const [p1, p2, p3] = j.panels
    const expected = (panel: PassportJson['panels'][number]): { clipped: number; total: number } => {
      const corners = panel.crop.derived!.corners!
      let clipped = 0
      let total = 0
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++)
          if (pointInPolygon({ x: x + 0.5, y: y + 0.5 }, corners)) {
            total++
            if (inBlock(x, y)) clipped++
          }
      return { clipped, total }
    }
    const e1 = expected(p1)
    check(!!p1.detectorClipping && p1.detectorClipping.kind === 'file-max' && p1.detectorClipping.maxValue === 65535 && p1.detectorClipping.pixelsInCrop === 24 && p1.detectorClipping.pixelsInImage === 24 && Math.abs(p1.detectorClipping.fractionInCrop - 24 / e1.total) < 1e-12, `P1: ${JSON.stringify(p1.detectorClipping)} (frame pixels ${e1.total})`)
    const e2 = expected(p2)
    check(!!p2.detectorClipping && p2.detectorClipping.pixelsInCrop === e2.clipped && e2.clipped > 0 && e2.clipped < 24, `P2 (rotated 25°): counted by its polygon, ${p2.detectorClipping?.pixelsInCrop} = ${e2.clipped} of 24`)
    check(!!p3.detectorClipping && p3.detectorClipping.pixelsInCrop === 0 && p3.detectorClipping.fractionInCrop === 0 && p3.detectorClipping.pixelsInImage === 24, `P3 (clean crop): 0 in the crop, 24 in the image (${JSON.stringify(p3.detectorClipping)})`)
    check(p1.saturation !== undefined && 'wholeImage' in p1.saturation && 'withinCropBox' in p1.saturation, 'the existing saturation fields stay')
    const legend = j.legend.legendText.split('\n')
    check(legend.includes(`Panel ${p1.panel}: 24 pixels clipped at the detector.`), `the legend line for P1 (${JSON.stringify(legend)})`)
    check(legend.includes(`Panel ${p2.panel}: ${e2.clipped} pixels clipped at the detector.`) && !legend.some((l) => l.startsWith(`Panel ${p3.panel}:`)), 'a line for P2, none for the clean P3')
    const legendTxt = fs.readFileSync(path.join(out, 'Fig clip passport', 'legend.txt'), 'utf8')
    check(legendTxt.includes(`Panel ${p1.panel}: 24 pixels clipped at the detector.`), 'legend.txt carries the line')

    // ---- the schema
    const schema = JSON.parse(fs.readFileSync(path.resolve('schemas/passport.schema.json'), 'utf8')) as { properties: { panels: { items: { properties: Record<string, { properties?: Record<string, unknown>; required?: string[] }>; required: string[] } } } }
    const field = schema.properties.panels.items.properties['detectorClipping']
    check(!!field && JSON.stringify(field.required) === JSON.stringify(['maxValue', 'kind', 'pixelsInCrop', 'fractionInCrop', 'pixelsInImage']) && !schema.properties.panels.items.required.includes('detectorClipping'), 'the schema describes detectorClipping (optional, the contract fields)')
  } finally {
    db.close()
    for (const d of [root, src, out]) fs.rmSync(d, { recursive: true, force: true })
  }
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-clipping-quant: all checks passed' : `verify-clipping-quant: ${failures} FAILED`)
  app.exit(failures === 0 ? 0 : 1)
}

// the printing windows are the only windows here: closing the last one must not quit the test
app.on('window-all-closed', () => undefined)
void app.whenReady().then(main)
