// Prompt 190 - DEV-ONLY: builds the SYNTHETIC library, the review package and the per-session app folders the screenshot script (qa-shots-190) opens. Never the user's library.
//   npx tsc -p tsconfig.scripts.json --outDir out-scripts-190 && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts-190/scripts/dev/qa-lib-190.js --out <temp folder>
// Makes <out>/library (images with crops, a quantified blot with six regions, figures incl. one with a chart), <out>/pkg/My paper.blotreview (made by the app's own createReviewPackage),
// and <out>/ud-light, ud-dark, ud-review, ud-tutorial (userData folders: settings.json seeded to the library; ud-review also holds the open.json the launch flow consumes).
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import type Database from 'better-sqlite3'
import { openOrCreateProjectDatabase } from '../../src/main/db/connection'
import { commitImport } from '../../src/main/import/importPipeline'
import { sha256Stream } from '../../src/main/import/hash'
import { createAnnotation } from '../../src/main/db/annotationRepository'
import { createQuantRegion } from '../../src/main/db/quantificationRepository'
import { createBlankPanel, getPanelWithContents, insertCropIntoCell } from '../../src/main/db/figurePanelRepository'
import { addChartRowToFigure } from '../../src/main/db/quantFigureRepository'
import { createReviewPackage } from '../../src/main/reviewPackage/createPackage'
import { unpackReviewPackage } from '../../src/main/reviewPackage/openPackage'
import { isLayoutVisible } from '../../src/shared/figureLayout'
import type { ExportLayoutRecord } from '../../src/shared/passport/passportTypes'

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}

// A blot-like 8-bit picture: dark noisy ground, one blurred band per lane (heights differ per lane so a chart has different bars).
async function blot(file: string, w: number, h: number, lanes: number[], seed: number): Promise<void> {
  const raw = Buffer.alloc(w * h)
  let a = seed >>> 0
  const rnd = (): number => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const laneW = w / lanes.length
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const lane = Math.min(lanes.length - 1, Math.floor(x / laneW))
      const cx = (lane + 0.5) * laneW
      const dx = (x - cx) / (laneW * 0.32)
      const dy = (y - h * 0.5) / (h * 0.11)
      const band = lanes[lane] * Math.exp(-(dx * dx * 0.5 + dy * dy * 0.5))
      raw[y * w + x] = Math.max(0, Math.min(255, Math.round(26 + rnd() * 10 + band)))
    }
  }
  await sharp(raw, { raw: { width: w, height: h, channels: 1 } }).png().toFile(file)
}

type Db = Database.Database
const CELL_W = 100

function layoutOf(db: Db, panelId: string): ExportLayoutRecord {
  const c = getPanelWithContents(db, panelId)!
  const groups = new Map(c.groups.map((g) => [g.id, g]))
  const rowIndex = new Map(c.rows.map((r, i) => [r.id, i]))
  const crops = c.cells
    .filter((x) => x.content_type === 'crop' && x.frame_height_px !== null && isLayoutVisible(x, groups))
    .map((x) => ({ cellId: x.id, rowIndex: rowIndex.get(x.row_id)!, columnStart: x.column_start, rect: { x: x.column_start * CELL_W, y: rowIndex.get(x.row_id)! * 60, width: CELL_W, height: x.frame_height_px! }, cellWidth: CELL_W, rendered: true, cropOutputPxPerFigureUnit: 3 }))
  return { scale: 3, bleedLeft: 0, bleedTop: 0, widthPx: 900, heightPx: 600, crops, mwLabels: [] }
}

function cellAt(db: Db, panelId: string, column: number): { id: string; width: number } {
  const panel = db.prepare('SELECT column_widths_json FROM figure_panels WHERE id = ?').get(panelId) as { column_widths_json: string }
  const cell = db
    .prepare('SELECT fc.id FROM figure_cells fc JOIN figure_rows fr ON fr.id = fc.row_id WHERE fr.panel_id = ? AND fc.column_start = ? ORDER BY fr.row_order LIMIT 1')
    .get(panelId, column) as { id: string }
  return { id: cell.id, width: (JSON.parse(panel.column_widths_json) as number[])[column] }
}

async function run(): Promise<void> {
  const out = path.resolve(arg('out', ''))
  if (!arg('out', '')) throw new Error('--out <temp folder> is required')
  if (fs.existsSync(path.join(out, 'QA blot library'))) throw new Error(`${out} already holds a library; choose another --out.`)
  const lib = path.join(out, 'QA blot library')
  const importFolder = path.join(out, 'Scanner exports')
  const src = path.join(out, 'src')
  fs.mkdirSync(lib, { recursive: true })
  fs.mkdirSync(src, { recursive: true })
  fs.mkdirSync(importFolder, { recursive: true })
  const db = openOrCreateProjectDatabase(lib)
  try {
    console.log('lib: start')
    // ---- images (file names become the image names)
    const specs: Array<{ name: string; lanes: number[]; w: number; h: number }> = [
      { name: 'Actin loading control', lanes: [150, 160, 148, 155, 152, 158], w: 600, h: 220 },
      { name: 'Phospho-ERK 20 min', lanes: [30, 70, 120, 170, 210, 140], w: 600, h: 220 },
      { name: 'Total ERK 20 min', lanes: [120, 125, 118, 122, 128, 121], w: 600, h: 220 },
      { name: 'HSP70 heat shock', lanes: [40, 60, 90, 150, 200, 230], w: 600, h: 220 },
      { name: 'Tubulin', lanes: [140, 150, 145, 138, 152, 146], w: 600, h: 220 },
      { name: 'GAPDH repeat', lanes: [110, 118, 120, 116, 112, 119], w: 600, h: 220 }
    ]
    const ids: string[] = []
    let seed = 7
    for (const s of specs) {
      const file = path.join(src, `${s.name}.png`)
      await blot(file, s.w, s.h, s.lanes, seed++)
      const r = await commitImport(db, lib, [{ path: file, fileSizeBytes: fs.statSync(file).size, hash: await sha256Stream(file), mimeType: 'image/png' }], null)
      if (r.importedCount !== 1) throw new Error(`import failed: ${s.name} ${JSON.stringify(r.failed)}`)
      ids.push(r.imageIds[0])
    }
    // ---- crops: one band-strip crop per image (a lane-wide rectangle across all six lanes)
    const cropOf: string[] = ids.map((id) => createAnnotation(db, { imageId: id, tool: 'rectangle', geometry: { x: 20, y: 55, width: 560, height: 110, rotationDeg: 0 } }).id)
    // ---- Quantify regions on the phospho-ERK image: one background + six signal regions (a six-bar chart); a few on the actin image too
    const quantImage = ids[1]
    const laneW = 600 / 6
    createQuantRegion(db, { imageId: quantImage, role: 'background', tool: 'rectangle', geometry: { x: 4, y: 4, width: 40, height: 30, rotationDeg: 0 } })
    for (let i = 0; i < 6; i++) createQuantRegion(db, { imageId: quantImage, role: 'signal', tool: 'rectangle', geometry: { x: i * laneW + 12, y: 78, width: laneW - 24, height: 64, rotationDeg: 0 } })
    for (let i = 0; i < 3; i++) createQuantRegion(db, { imageId: ids[0], role: 'signal', tool: 'rectangle', geometry: { x: i * laneW + 12, y: 78, width: laneW - 24, height: 64, rotationDeg: 0 } })
    createQuantRegion(db, { imageId: ids[0], role: 'background', tool: 'rectangle', geometry: { x: 4, y: 4, width: 40, height: 30, rotationDeg: 0 } })

    console.log('lib: images+quant done')
    // ---- figures
    const fig1 = createBlankPanel(db, { parentId: null, title: 'Figure 1 - ERK signalling', numLanes: 6, notes: 'Phospho-ERK and total ERK, 20 min.', tagNames: ['ERK'] }).id
    insertCropIntoCell(db, cellAt(db, fig1, 1).id, cropOf[1], cellAt(db, fig1, 1).width)
    const fig2 = createBlankPanel(db, { parentId: null, title: 'Figure 2 - Quantification', numLanes: 6, notes: '', tagNames: ['ERK'] }).id
    insertCropIntoCell(db, cellAt(db, fig2, 1).id, cropOf[1], cellAt(db, fig2, 1).width)
    const line = { borderColor: '#000000', borderThickness: 1, textColor: '#000000', fontFamily: 'Arial' }
    await addChartRowToFigure(db, lib, { panelId: fig2, sourceImageId: quantImage, rowHeight: 180, chart: { x: 70, y: 140, width: 330, height: 170 }, fontSize: 12, ...line })
    const fig3 = createBlankPanel(db, { parentId: null, title: 'Figure 3 - For the reviewer', numLanes: 6, notes: '', tagNames: [] }).id
    insertCropIntoCell(db, cellAt(db, fig3, 1).id, cropOf[1], cellAt(db, fig3, 1).width)
    insertCropIntoCell(db, cellAt(db, fig3, 2).id, cropOf[0], cellAt(db, fig3, 2).width)
    createBlankPanel(db, { parentId: null, title: 'Figure 4 - empty', numLanes: 4, notes: '', tagNames: [] })

    for (let i = 1; i <= 3; i++) await blot(path.join(importFolder, `Scan 00${i}.png`), 480, 180, [60 + i * 20, 120, 90, 160, 100 + i * 10], 40 + i)
    console.log('lib: figures done')
    // ---- the review package, made by the app's own createReviewPackage from fig3 (the figure it locks), with a stub preview picture (the review view renders from the database)
    const pkgDir = path.join(out, 'pkg')
    fs.mkdirSync(pkgDir, { recursive: true })
    const png = new Uint8Array(await sharp({ create: { width: 90, height: 60, channels: 3, background: '#ffffff' } }).png().toBuffer())
    const target = path.join(pkgDir, 'My paper.blotreview')
    await createReviewPackage(db, lib, {
      filePath: target,
      albumId: null,
      figures: [{ panelId: fig3, title: 'Figure 3 - For the reviewer', png, svg: '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="60"/>', layout: layoutOf(db, fig3), failedCropCells: 0, sourceChangedSinceLock: false }],
      appVersion: '0.2.2'
    })
    db.close()

    // ---- the per-session app folders (userData)
    const settings = (theme: string): string =>
      JSON.stringify({ lastAccessedFolder: importFolder, defaultUploadFolder: importFolder, lastOpenedLibraryPath: lib, recentLibraries: [{ path: lib, name: 'QA blot library', lastOpenedAt: '2026-12-08T12:00:00.000Z' }], theme })
    for (const [name, theme] of [['ud-light', 'lightModern'], ['ud-dark', 'darkModern'], ['ud-tutorial', 'lightModern']] as const) {
      fs.mkdirSync(path.join(out, name), { recursive: true })
      fs.writeFileSync(path.join(out, name, 'settings.json'), settings(theme))
    }
    // the review session: the unpacked cache + the open.json the launch flow consumes (the same thing `Open review package` writes before it relaunches)
    const ud = path.join(out, 'ud-review')
    const cacheBase = path.join(ud, 'review-packages')
    fs.mkdirSync(cacheBase, { recursive: true })
    const un = await unpackReviewPackage(target, cacheBase)
    fs.writeFileSync(path.join(ud, 'settings.json'), settings('lightModern'))
    fs.writeFileSync(
      path.join(cacheBase, 'open.json'),
      JSON.stringify({ name: un.name, fileName: path.basename(target), sha256: un.sha256, altered: un.altered, madeWith: un.manifest.app?.version ?? null, migratedFromSchema: null, cacheDir: un.cacheDir, libraryRoot: un.libraryRoot })
    )
    console.log(JSON.stringify({ out, library: lib, package: target, figures: { fig1, fig2, fig3 }, images: ids.length }))
  } finally {
    try {
      db.close()
    } catch {
      // already closed
    }
    fs.rmSync(src, { recursive: true, force: true })
  }
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(async () => {
  try {
    await run()
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  }
})
