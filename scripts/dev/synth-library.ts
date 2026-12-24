// Prompt 148 (SC-1) - DEV-ONLY synthetic library generator. Builds a real BlotStudio project (the real import path, the real repositories) full of plausible content so scale
// can be MEASURED. Never part of the app; the output goes to a temp folder (printed) and must never be committed.
//
//   npx tsc -p tsconfig.scripts.json
//   npx electron out-scripts/scripts/dev/synth-library.js --n 200 [--out <dir>] [--scale 1] [--figures 200] [--seed 1] [--max-gb 40]
//
//   --n        number of images imported (default 200)
//   --out      output project folder (default <tmp>/bs-synth-<n>)
//   --scale    linear multiplier of the PIXEL COUNT of every image (1 = the sizes below; 0.25 = a quarter of the pixels). The sizes at scale 1 are:
//              8-bit blots 2-6 MP (60% of the images), 16-bit scans 10-20 MP (30%), float scans 20-50 MP (10%, imported through the real TIFF float path)
//   --figures  blank figure panels created (default 200, with tags)
//   --legacy-renditions  write the plain preview / display / greyscale files for 16-bit and float images too (the pre-Prompt-156 behaviour), to measure the saving
//   --max-gb   refuse to start when the expected originals exceed this many GB (default 40)
//   --figure-crops  (Prompt 176) also put crops into the figures through the real repository: every figure gets a crop, every 3rd a second cell with the same crop,
//              every 4th a dragged (zoomed) frame, every 5th a wider crop column, every 7th is locked, and every 2nd locked figure's image is then rotated
// Also makes: image sets (every 8th and 9th image become a 2-channel set), ~1 crop per 2 images, quantification regions on ~1 in 5 images.
// The final line is a JSON summary (counts, seconds, bytes) that `measure-library` and the report can read.
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { openOrCreateProjectDatabase } from '../../src/main/db/connection'
import { renditionPolicy } from '../../src/main/import/generateRenditions'
import { commitImport } from '../../src/main/import/importPipeline'
import { sha256Stream } from '../../src/main/import/hash'
import { encodeFloat32Tiff } from '../../src/main/import/tiffReader'
import { createAnnotation } from '../../src/main/db/annotationRepository'
import { createQuantRegion } from '../../src/main/db/quantificationRepository'
import { createBlankPanel, insertCropIntoCell, lockFigurePanel, updateColumnWidth, updateCropFrame } from '../../src/main/db/figurePanelRepository'
import { applyImageOrientation } from '../../src/main/db/imageOrientationRepository'
import { handleImageOnImageDrop } from '../../src/main/db/imageSetRepository'
import { png16 } from '../helpers/syntheticImages'
import type { CommitImportFile } from '../../src/shared/importTypes'

type Kind = 'png8' | 'png16' | 'float'

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}

// a small deterministic generator (mulberry32)
function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function pickKind(index: number): Kind {
  const m = index % 10
  return m < 6 ? 'png8' : m < 9 ? 'png16' : 'float'
}
function megapixels(kind: Kind, r: () => number, scale: number): number {
  const [lo, hi] = kind === 'png8' ? [2, 6] : kind === 'png16' ? [10, 20] : [20, 50]
  return (lo + r() * (hi - lo)) * scale
}
// a blot-like picture: a dim noisy background with a few bright bands (lanes) so the statistics / histograms look real
function field(width: number, height: number, r: () => number, max: number): Float32Array {
  const out = new Float32Array(width * height)
  const lanes = 8
  for (let y = 0; y < height; y++) {
    const band = Math.exp(-Math.pow((y / height - 0.45) / 0.03, 2)) + 0.5 * Math.exp(-Math.pow((y / height - 0.7) / 0.02, 2))
    for (let x = 0; x < width; x++) {
      const lane = Math.max(0, Math.cos(((x / width) * lanes + 0.5) * Math.PI * 2)) * 0.6 + 0.4
      out[y * width + x] = max * (0.04 + 0.03 * ((x * 7 + y * 13) % 17) / 17 + 0.8 * band * lane * (0.6 + 0.4 * r()))
    }
  }
  return out
}

async function makeFile(dir: string, index: number, kind: Kind, r: () => number, scale: number): Promise<{ file: CommitImportFile; bytes: number }> {
  const mp = megapixels(kind, r, scale)
  const aspect = 1.2 + r() * 0.6
  const height = Math.max(64, Math.round(Math.sqrt((mp * 1e6) / aspect)))
  const width = Math.max(64, Math.round(height * aspect))
  const base = path.join(dir, `img-${String(index).padStart(5, '0')}`)
  let buffer: Buffer
  let mimeType: CommitImportFile['mimeType']
  let file: string
  if (kind === 'png8') {
    const f = field(width, height, r, 255)
    const raw = Buffer.alloc(width * height)
    for (let i = 0; i < raw.length; i++) raw[i] = Math.min(255, f[i])
    buffer = await sharp(raw, { raw: { width, height, channels: 1 } }).png({ compressionLevel: 1 }).toBuffer()
    mimeType = 'image/png'
    file = `${base}.png`
  } else if (kind === 'png16') {
    const f = field(width, height, r, 65535)
    const px = new Uint16Array(width * height)
    for (let i = 0; i < px.length; i++) px[i] = Math.min(65535, f[i])
    buffer = png16(width, height, px)
    mimeType = 'image/png'
    file = `${base}.png`
  } else {
    const f = field(width, height, r, 4000)
    buffer = encodeFloat32Tiff(f, width, height, { x: 99.2, y: 99.2, unit: 3 })
    mimeType = 'image/tiff'
    file = `${base}.tif`
  }
  fs.writeFileSync(file, buffer)
  return { file: { path: file, fileSizeBytes: buffer.length, hash: await sha256Stream(file), mimeType }, bytes: buffer.length }
}

async function run(): Promise<void> {
  const n = Number(arg('n', '200'))
  const scale = Number(arg('scale', '1'))
  const figures = Number(arg('figures', '200'))
  const seed = Number(arg('seed', '1'))
  const maxGb = Number(arg('max-gb', '40'))
  const out = arg('out', path.join(os.tmpdir(), `bs-synth-${n}`))
  if (process.argv.includes('--legacy-renditions')) renditionPolicy.writePlainForDeepImages = true
  // expected originals (rough): png8 ~ 0.5 byte/px, png16 ~ 1.3 byte/px, float 4 byte/px
  const expectedBytes = Array.from({ length: n }, (_, i) => pickKind(i)).reduce((sum, kind) => sum + (kind === 'png8' ? 4 : kind === 'png16' ? 15 : 35) * 1e6 * (kind === 'png8' ? 0.5 : kind === 'png16' ? 1.3 : 4) * scale, 0)
  if (expectedBytes / 1e9 > maxGb) throw new Error(`The expected originals are about ${(expectedBytes / 1e9).toFixed(1)} GB, above --max-gb ${maxGb}. Lower --n or --scale, or raise --max-gb.`)
  if (fs.existsSync(path.join(out, 'project.sqlite'))) throw new Error(`${out} already holds a library; choose another --out.`)
  fs.mkdirSync(out, { recursive: true })
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-synth-src-'))
  const r = rng(seed)
  const t0 = Date.now()
  const db = openOrCreateProjectDatabase(out)
  const ids: string[] = []
  const kinds: Kind[] = []
  let sourceBytes = 0
  try {
    for (let start = 0; start < n; start += 20) {
      const batch: CommitImportFile[] = []
      const batchKinds: Kind[] = []
      for (let i = start; i < Math.min(n, start + 20); i++) {
        const kind = pickKind(i)
        const made = await makeFile(scratch, i, kind, r, scale)
        batch.push(made.file)
        batchKinds.push(kind)
        sourceBytes += made.bytes
      }
      const result = await commitImport(db, out, batch, null)
      if (result.failed.length > 0) throw new Error(`import failed: ${JSON.stringify(result.failed.slice(0, 2))}`)
      ids.push(...result.imageIds)
      kinds.push(...batchKinds)
      for (const f of batch) fs.rmSync(f.path, { force: true })
      process.stdout.write(`\rimported ${ids.length}/${n} (${((Date.now() - t0) / 1000).toFixed(0)} s)   `)
    }
    process.stdout.write('\n')
    // sets: images 8k and 8k+1 of the SAME kind and size would be a real channel pair; the drop rule accepts any two images
    let sets = 0
    for (let i = 8; i + 1 < ids.length; i += 8) {
      try {
        handleImageOnImageDrop(db, ids[i], ids[i + 1])
        sets++
      } catch {
        // already part of a set: skip
      }
    }
    // crops: ~1 per 2 images
    let crops = 0
    const cropIds: string[] = []
    for (let i = 0; i < ids.length; i += 2) {
      try {
        cropIds.push(createAnnotation(db, { imageId: ids[i], tool: 'rectangle', geometry: { x: 40, y: 40, width: 120, height: 60, rotationDeg: 0 } }).id)
        crops++
      } catch {
        // set member etc.
      }
    }
    // quantification regions: ~1 in 5
    let regions = 0
    for (let i = 0; i < ids.length; i += 5) {
      try {
        createQuantRegion(db, { imageId: ids[i], role: 'signal', tool: 'rectangle', geometry: { x: 60, y: 60, width: 80, height: 40, rotationDeg: 0 } })
        regions++
      } catch {
        // skip
      }
    }
    // figures with tags
    let made = 0
    const panelIds: string[] = []
    for (let i = 0; i < figures; i++) {
      panelIds.push(createBlankPanel(db, { parentId: null, title: `Figure ${i + 1}`, numLanes: 4 + (i % 6), notes: i % 3 === 0 ? 'synthetic' : '', tagNames: [`run-${i % 12}`, i % 2 === 0 ? 'blot' : 'gel'] }).id)
      made++
    }
    const figureCrops = process.argv.includes('--figure-crops') && cropIds.length > 0 ? addFigureCrops(db, panelIds, cropIds) : null
    const summary = { n, scale, seed, out, images: ids.length, kinds: { png8: kinds.filter((k) => k === 'png8').length, png16: kinds.filter((k) => k === 'png16').length, float: kinds.filter((k) => k === 'float').length }, sets, crops, regions, figures: made, figureCrops, sourceBytes, seconds: Math.round((Date.now() - t0) / 1000) }
    console.log(JSON.stringify(summary))
  } finally {
    try {
      db.close()
    } catch {
      // closed
    }
    fs.rmSync(scratch, { recursive: true, force: true })
  }
}

// Prompt 176 (--figure-crops): crop cells made the way the app makes them, then the edits that make a cell differ from its crop.
function addFigureCrops(db: ReturnType<typeof openOrCreateProjectDatabase>, panelIds: string[], cropIds: string[]): Record<string, number> {
  const counts = { cells: 0, shared: 0, dragged: 0, widened: 0, locked: 0, rotatedAfterLock: 0 }
  const cellAt = (panelId: string, column: number): { id: string; width: number } | null => {
    const panel = db.prepare('SELECT column_widths_json FROM figure_panels WHERE id = ?').get(panelId) as { column_widths_json: string }
    const cell = db
      .prepare('SELECT fc.id FROM figure_cells fc JOIN figure_rows fr ON fr.id = fc.row_id WHERE fr.panel_id = ? AND fc.column_start = ? ORDER BY fr.row_order LIMIT 1')
      .get(panelId, column) as { id: string } | undefined
    return cell ? { id: cell.id, width: (JSON.parse(panel.column_widths_json) as number[])[column] } : null
  }
  panelIds.forEach((panelId, i) => {
    const crop = cropIds[i % cropIds.length]
    const first = cellAt(panelId, 1)
    if (!first) return
    insertCropIntoCell(db, first.id, crop, first.width)
    counts.cells++
    if (i % 3 === 0) {
      const second = cellAt(panelId, 2)
      if (second && second.width === first.width) {
        insertCropIntoCell(db, second.id, crop, second.width)
        counts.cells++
        counts.shared++
      }
    }
    if (i % 4 === 0) {
      const frame = JSON.parse((db.prepare('SELECT crop_frame_json FROM figure_cells WHERE id = ?').get(first.id) as { crop_frame_json: string }).crop_frame_json)
      const mid = { x: (frame.leftEdgeCenter.x + frame.rightEdgeCenter.x) / 2, y: (frame.leftEdgeCenter.y + frame.rightEdgeCenter.y) / 2 }
      const zoom = (p: { x: number; y: number }): { x: number; y: number } => ({ x: mid.x + (p.x - mid.x) * 0.8, y: mid.y + (p.y - mid.y) * 0.8 })
      updateCropFrame(db, first.id, JSON.stringify({ leftEdgeCenter: zoom(frame.leftEdgeCenter), rightEdgeCenter: zoom(frame.rightEdgeCenter) }))
      counts.dragged++
    }
    if (i % 5 === 0) {
      updateColumnWidth(db, panelId, 1, first.width + 20)
      counts.widened++
    }
  })
  panelIds.forEach((panelId, i) => {
    if (i % 7 !== 0) return
    if (!lockFigurePanel(db, panelId).ok) return
    counts.locked++
    if (i % 14 === 0) {
      const image = db.prepare('SELECT image_id FROM annotations WHERE id = ?').get(cropIds[i % cropIds.length]) as { image_id: string }
      if (applyImageOrientation(db, [image.image_id], 'rotateCW')) counts.rotatedAfterLock++
    }
  })
  return counts
}

void app.whenReady().then(async () => {
  try {
    await run()
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  }
})
