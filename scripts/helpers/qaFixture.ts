// Prompt 193 - a small SYNTHETIC library (never a user's), a review package made by the app's own createReviewPackage, and the userData folders the real built app is started on.
// Used by the tests that look at the DRAWN result of the real app (realApp.ts) and by scripts/dev/qa-shots-193.ts.
import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import type Database from 'better-sqlite3'
import { openOrCreateProjectDatabase } from '../../src/main/db/connection'
import { commitImport } from '../../src/main/import/importPipeline'
import { sha256Stream } from '../../src/main/import/hash'
import { addAnnotationTag, createAnnotation, updateAnnotation } from '../../src/main/db/annotationRepository'
import { setAntibody } from '../../src/main/db/cropAntibodyRepository'
import { createQuantRegion } from '../../src/main/db/quantificationRepository'
import { createBlankPanel, getPanelWithContents, insertCropIntoCell } from '../../src/main/db/figurePanelRepository'
import { addChartRowToFigure } from '../../src/main/db/quantFigureRepository'
import { createReviewPackage } from '../../src/main/reviewPackage/createPackage'
import { unpackReviewPackage } from '../../src/main/reviewPackage/openPackage'
import { isLayoutVisible } from '../../src/shared/figureLayout'
import type { ExportLayoutRecord } from '../../src/shared/passport/passportTypes'

type Db = Database.Database
const CELL_W = 100

// a blot-like 8-bit picture: dark noisy ground, one blurred band per lane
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
      const dx = (x - (lane + 0.5) * laneW) / (laneW * 0.32)
      const dy = (y - h * 0.5) / (h * 0.11)
      raw[y * w + x] = Math.max(0, Math.min(255, Math.round(26 + rnd() * 10 + lanes[lane] * Math.exp(-(dx * dx * 0.5 + dy * dy * 0.5)))))
    }
  }
  await sharp(raw, { raw: { width: w, height: h, channels: 1 } }).png().toFile(file)
}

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

export interface Fixture {
  root: string
  library: string
  packagePath: string
  packageName: string
  figures: { chart: string; review: string }
}

// <root>/QA blot library, <root>/pkg/<packageName>.blotreview, <root>/ud-normal (settings seeded to the library, light theme), <root>/ud-package (the package opens on launch)
// Prompt 194: `antibodies` puts an antibody record on the Phospho crop (the Actin crop stays empty) (before the package is made, so the package carries it); `libraryName` names the library folder (and its title).
export async function buildFixture(root: string, packageName = 'Western blot review paper', options: { antibodies?: boolean; libraryName?: string; cardTags?: boolean; manyCrops?: boolean } = {}): Promise<Fixture> {
  const libraryName = options.libraryName ?? 'QA blot library'
  const library = path.join(root, libraryName)
  const src = path.join(root, 'src')
  const importFolder = path.join(root, 'Scanner exports')
  for (const d of [library, src, importFolder]) fs.mkdirSync(d, { recursive: true })
  const db = openOrCreateProjectDatabase(library)
  let chart!: string
  let review!: string
  let packagePath!: string
  try {
    const ids: string[] = []
    const specs = [
      { name: 'Actin loading control', lanes: [150, 160, 148, 155, 152, 158], seed: 7 },
      { name: 'Phospho-ERK 20 min', lanes: [30, 70, 120, 170, 210, 140], seed: 8 }
    ]
    for (const s of specs) {
      const file = path.join(src, `${s.name}.png`)
      await blot(file, 600, 220, s.lanes, s.seed)
      const r = await commitImport(db, library, [{ path: file, fileSizeBytes: fs.statSync(file).size, hash: await sha256Stream(file), mimeType: 'image/png' }], null)
      if (r.importedCount !== 1) throw new Error(`import failed: ${s.name}`)
      ids.push(r.imageIds[0])
    }
    const crops = ids.map((id) => createAnnotation(db, { imageId: id, tool: 'rectangle', geometry: { x: 20, y: 55, width: 560, height: 110, rotationDeg: 0 } }).id)
    if (options.antibodies) {
      setAntibody(db, crops[1], { antibody: 'anti-ERK1/2', productCode: 'sc-514302', dilution: '1:2000', supplier: 'Santa Cruz' })
    }
    // Prompt 203 (CB-2): `cardTags` names the Actin crop and gives both crops tags (one crop stays unnamed, so its card reads `Unlabelled entry N`); a long tag tests the `+N` badge
    if (options.cardTags) {
      updateAnnotation(db, crops[0], { entryName: 'Actin loading control' })
      for (const tag of ['control', 'GAPDH']) addAnnotationTag(db, crops[0], tag)
      for (const tag of ['pERK', 'blot 2', 'ERK1/2 antibody', 'a tag too long for one line in a narrow card']) addAnnotationTag(db, crops[1], tag)
    }
    // Prompt 208 (CB-5): `manyCrops` adds eight crops to the Actin image (10 in all): six with long names and two with none (with the unnamed ERK crop from `cardTags`, three read `Unlabelled entry N`)
    if (options.manyCrops) {
      const longNames = ['20261112 HC043c Bt-tyr 700 Viewing pulldown replicate', '20261112 HC043a Bt-az 700 Viewing pulldown replicate', 'U2-OS FNTX mCherry-FKBP12 nuclear fraction', 'VVR pulldown overnight at four degrees', '20261112 HC043a Bt-dz 700 Viewing', 'Phospho-ERK 20 min long exposure']
      for (let i = 0; i < 8; i++) {
        const id = createAnnotation(db, { imageId: ids[0], tool: 'rectangle', geometry: { x: 20, y: 20 + i * 12, width: 560, height: 60 + i * 8, rotationDeg: 0 } }).id
        if (i < longNames.length) updateAnnotation(db, id, { entryName: longNames[i] })
      }
    }
    const quantImage = ids[1]
    const laneW = 600 / 6
    createQuantRegion(db, { imageId: quantImage, role: 'background', tool: 'rectangle', geometry: { x: 4, y: 4, width: 40, height: 30, rotationDeg: 0 } })
    for (let i = 0; i < 6; i++) createQuantRegion(db, { imageId: quantImage, role: 'signal', tool: 'rectangle', geometry: { x: i * laneW + 12, y: 78, width: laneW - 24, height: 64, rotationDeg: 0 } })
    chart = createBlankPanel(db, { parentId: null, title: 'Figure 2 - Quantification', numLanes: 6, notes: '', tagNames: [] }).id
    insertCropIntoCell(db, cellAt(db, chart, 1).id, crops[1], cellAt(db, chart, 1).width)
    const line = { borderColor: '#000000', borderThickness: 1, textColor: '#000000', fontFamily: 'Arial' }
    await addChartRowToFigure(db, library, { panelId: chart, sourceImageId: quantImage, rowHeight: 180, chart: { x: 70, y: 140, width: 330, height: 170 }, fontSize: 12, ...line })
    review = createBlankPanel(db, { parentId: null, title: 'Figure 3 - For the reviewer', numLanes: 6, notes: '', tagNames: [] }).id
    insertCropIntoCell(db, cellAt(db, review, 1).id, crops[1], cellAt(db, review, 1).width)
    insertCropIntoCell(db, cellAt(db, review, 2).id, crops[0], cellAt(db, review, 2).width)
    fs.mkdirSync(path.join(root, 'pkg'), { recursive: true })
    packagePath = path.join(root, 'pkg', `${packageName}.blotreview`)
    const png = new Uint8Array(await sharp({ create: { width: 90, height: 60, channels: 3, background: '#ffffff' } }).png().toBuffer())
    // the preview picture is a stub: the review view renders from the database
    await createReviewPackage(db, library, {
      filePath: packagePath,
      albumId: null,
      figures: [{ panelId: review, title: 'Figure 3 - For the reviewer', png, svg: '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="60"/>', layout: layoutOf(db, review), failedCropCells: 0, sourceChangedSinceLock: false }],
      appVersion: '0.2.2'
    })
  } finally {
    db.close()
    fs.rmSync(src, { recursive: true, force: true })
  }
  for (let i = 1; i <= 3; i++) await blot(path.join(importFolder, `Scan 00${i}.png`), 480, 180, [60 + i * 20, 120, 90, 160, 100 + i * 10], 40 + i)
  const settings = (theme: string): string =>
    JSON.stringify({ lastAccessedFolder: importFolder, defaultUploadFolder: importFolder, lastOpenedLibraryPath: library, recentLibraries: [{ path: library, name: libraryName, lastOpenedAt: '2026-12-08T12:00:00.000Z' }], theme })
  for (const [name, theme] of [['ud-normal', 'lightModern'], ['ud-dark', 'darkModern']] as const) {
    fs.mkdirSync(path.join(root, name), { recursive: true })
    fs.writeFileSync(path.join(root, name, 'settings.json'), settings(theme))
  }
  fs.mkdirSync(path.join(root, 'ud-package'), { recursive: true })
  fs.writeFileSync(path.join(root, 'ud-package', 'settings.json'), settings('lightModern'))
  return { root, library, packagePath, packageName, figures: { chart, review } }
}

// The launch flow consumes open.json ONCE, so a package session unpacks the package afresh before every launch (what `Open review package` does before it relaunches).
export async function preparePackageSession(fixture: Fixture): Promise<void> {
  const cacheBase = path.join(fixture.root, 'ud-package', 'review-packages')
  fs.rmSync(cacheBase, { recursive: true, force: true })
  fs.mkdirSync(cacheBase, { recursive: true })
  const un = await unpackReviewPackage(fixture.packagePath, cacheBase)
  fs.writeFileSync(
    path.join(cacheBase, 'open.json'),
    JSON.stringify({ name: un.name, fileName: path.basename(fixture.packagePath), sha256: un.sha256, altered: un.altered, madeWith: un.manifest.app?.version ?? null, migratedFromSchema: null, cacheDir: un.cacheDir, libraryRoot: un.libraryRoot })
  )
}
