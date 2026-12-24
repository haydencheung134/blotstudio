// Prompt 232 (spec 10D AI-16..AI-19) - the SYNTHETIC library of the picture-tool tests: the MCP fixture (two 8-bit blots, crops, quantification areas on
// Phospho) plus, imported through the app's own commitImport and repositories (test setup on a temp library, never a user's):
//  - `Lamin 16-bit`: a 16-bit greyscale TIFF with display settings (Min / Max / Gamma) set, a crop and two MW marks (75 and 50 kDa) attached to it;
//  - `Ponceau colour`: an RGB PNG;
//  - `Typhoon float A` (its decoded sidecar in the library, as after an import) and `Typhoon float B` / `Typhoon float C` (sidecars removed: read through the
//    temp folder), each with a crop;
//  - a two-channel image set (`Set 700` red, `Set 800` green);
//  - `Wide scan`: 2000 x 700 px (larger than 1568) with a long Signal area (profile binning);
//  - `Busy blot` with 17 crops inside folder `Paper 1` (two contact-sheet pages);
//  - an MW mark on Actin; quantification results SAVED for Phospho (getQuantResults, the app's measuring path).
import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import Database from 'better-sqlite3'
import { openOrCreateProjectDatabase } from '../../src/main/db/connection'
import { commitImport } from '../../src/main/import/importPipeline'
import { sha256Stream } from '../../src/main/import/hash'
import { encodeFloat32Tiff } from '../../src/main/import/tiffReader'
import { createAnnotation } from '../../src/main/db/annotationRepository'
import { createMwMark } from '../../src/main/db/mwMarkRepository'
import { createQuantRegion, getQuantResults } from '../../src/main/db/quantificationRepository'
import { handleImageOnImageDrop, updateChannelColor } from '../../src/main/db/imageSetRepository'
import { decodedPaths } from '../../src/main/import/decodedCache'
import { budgetTiming, flushAllUsage } from '../../src/main/storage/cacheBudget'
import type { AcceptedImageMimeType } from '../../src/shared/importTypes'
import { buildMcpFixture, type McpFixture } from './mcpFixture'

export interface VisualFixture extends McpFixture {
  img: { lamin: string; ponceau: string; floatA: string; floatB: string; floatC: string; set700: string; set800: string; wide: string; busy: string }
  setId: string
  crop: { lamin: string; floatB: string; actin: string }
  marks: { lamin75: string; lamin50: string; actin: string }
  regions: { phosphoSignal1: string; phosphoBackground: string; wideSignal: string }
  laminDisplay: { min: number; max: number; gamma: number }
}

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

// a blot-like picture: floor + noise + one gaussian band per lane, values scaled to `peak`
function bands(w: number, h: number, lanes: number[], seed: number, floor: number, noise: number): Float64Array {
  const r = rng(seed)
  const out = new Float64Array(w * h)
  const laneW = w / lanes.length
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const lane = Math.min(lanes.length - 1, Math.floor(x / laneW))
      const dx = (x - (lane + 0.5) * laneW) / (laneW * 0.32)
      const dy = (y - h * 0.5) / (h * 0.11)
      out[y * w + x] = floor + r() * noise + lanes[lane] * Math.exp(-(dx * dx * 0.5 + dy * dy * 0.5))
    }
  return out
}

async function importOne(db: Database.Database, library: string, file: string, mimeType: AcceptedImageMimeType): Promise<string> {
  const r = await commitImport(db, library, [{ path: file, fileSizeBytes: fs.statSync(file).size, hash: await sha256Stream(file), mimeType }], null)
  if (r.importedCount !== 1) throw new Error(`import failed: ${path.basename(file)} ${JSON.stringify(r.failed)}`)
  return r.imageIds[0]
}

export async function buildVisualFixture(root: string): Promise<VisualFixture> {
  const delay = budgetTiming.checkDelayMs
  budgetTiming.checkDelayMs = 1
  const base = await buildMcpFixture(root)
  const src = path.join(root, 'visual-src')
  fs.mkdirSync(src, { recursive: true })
  // 16-bit greyscale TIFF: a band set in the middle of the range
  const laminFile = path.join(src, 'Lamin 16-bit.tif')
  const lam = bands(900, 300, [9000, 14000, 21000, 30000, 26000], 11, 1800, 900)
  await sharp(Uint16Array.from(lam, (v) => Math.min(65535, Math.round(v))), { raw: { width: 900, height: 300, channels: 1 } }).toColourspace('grey16').tiff({ compression: 'lzw' }).toFile(laminFile)
  // RGB PNG: pink bands on a pale ground (a Ponceau stain)
  const ponFile = path.join(src, 'Ponceau colour.png')
  const pon = bands(500, 200, [120, 160, 90, 140], 21, 0, 12)
  const rgb = Buffer.alloc(500 * 200 * 3)
  for (let i = 0; i < 500 * 200; i++) {
    rgb[i * 3] = Math.max(0, Math.min(255, Math.round(245 - pon[i] * 0.2)))
    rgb[i * 3 + 1] = Math.max(0, Math.min(255, Math.round(235 - pon[i] * 1.2)))
    rgb[i * 3 + 2] = Math.max(0, Math.min(255, Math.round(238 - pon[i] * 0.8)))
  }
  await sharp(rgb, { raw: { width: 500, height: 200, channels: 3 } }).png().toFile(ponFile)
  // float TIFFs (instrument units)
  const floatFile = (name: string, seed: number): string => {
    const f = path.join(src, `${name}.tif`)
    fs.writeFileSync(f, encodeFloat32Tiff(Float32Array.from(bands(400, 160, [1.5, 4.2, 8.8, 3.1], seed, 0.2, 0.15)), 400, 160))
    return f
  }
  // two 8-bit channels of one blot
  const chan = async (name: string, lanes: number[], seed: number): Promise<string> => {
    const f = path.join(src, `${name}.png`)
    const v = bands(300, 120, lanes, seed, 20, 10)
    await sharp(Buffer.from(Uint8Array.from(v, (x) => Math.min(255, Math.round(x)))), { raw: { width: 300, height: 120, channels: 1 } }).png().toFile(f)
    return f
  }
  const wideFile = path.join(src, 'Wide scan.png')
  const wide = bands(2000, 700, [60, 120, 180, 220, 160, 90, 140, 200], 31, 15, 20)
  await sharp(Buffer.from(Uint8Array.from(wide, (x) => Math.min(255, Math.round(x)))), { raw: { width: 2000, height: 700, channels: 1 } }).toColourspace('b-w').png().toFile(wideFile)
  const busyFile = await chan('Busy blot', [100, 140, 180, 120], 41)

  // the app's cache-budget bookkeeping (touchImage / noteCacheWrite during these imports) writes assets/cache-usage.json on a timer: run it now, before the test's
  // baseline, so a late flush of THIS process is never mistaken for a write by the server
  const db = openOrCreateProjectDatabase(base.library)
  try {
    const lamin = await importOne(db, base.library, laminFile, 'image/tiff')
    const ponceau = await importOne(db, base.library, ponFile, 'image/png')
    const floatA = await importOne(db, base.library, floatFile('Typhoon float A', 51), 'image/tiff')
    const floatB = await importOne(db, base.library, floatFile('Typhoon float B', 52), 'image/tiff')
    const floatC = await importOne(db, base.library, floatFile('Typhoon float C', 53), 'image/tiff')
    const set700 = await importOne(db, base.library, await chan('Set 700', [40, 90, 160, 210], 61), 'image/png')
    const set800 = await importOne(db, base.library, await chan('Set 800', [200, 150, 70, 30], 62), 'image/png')
    const wideId = await importOne(db, base.library, wideFile, 'image/png')
    const busy = await importOne(db, base.library, busyFile, 'image/png')
    const drop = handleImageOnImageDrop(db, set800, set700)
    if (!drop.ok) throw new Error('set not made')
    updateChannelColor(db, set700, '#ff0000')
    updateChannelColor(db, set800, '#00ff00')
    const setId = (db.prepare('SELECT image_set_id AS s FROM images WHERE id = ?').get(set700) as { s: string }).s
    // display settings on the 16-bit image (what `display` mode must show and `original` must ignore)
    const laminDisplay = { min: 4000, max: 26000, gamma: 0.7 }
    db.prepare('UPDATE images SET display_min = ?, display_max = ?, display_gamma = ? WHERE id = ?').run(laminDisplay.min, laminDisplay.max, laminDisplay.gamma, lamin)
    const laminCrop = createAnnotation(db, { imageId: lamin, tool: 'rectangle', geometry: { x: 40, y: 80, width: 800, height: 140, rotationDeg: 0 } }).id
    const lamin75 = createMwMark(db, { imageId: lamin, position: { x: 30, y: 110 }, valueKda: 75 }).id
    const lamin50 = createMwMark(db, { imageId: lamin, position: { x: 30, y: 190 }, valueKda: 50 }).id
    const actinMark = createMwMark(db, { imageId: base.images.actin, position: { x: 10, y: 150 }, valueKda: 42 }).id
    const floatBCrop = createAnnotation(db, { imageId: floatB, tool: 'rectangle', geometry: { x: 20, y: 40, width: 360, height: 80, rotationDeg: 0 } }).id
    createAnnotation(db, { imageId: floatC, tool: 'rectangle', geometry: { x: 20, y: 40, width: 360, height: 80, rotationDeg: 0 } })
    for (let i = 0; i < 17; i++) createAnnotation(db, { imageId: busy, tool: 'rectangle', geometry: { x: 10 + i * 4, y: 20 + i * 3, width: 200, height: 50, rotationDeg: 0 } })
    db.prepare('UPDATE filesystem_items SET parent_id = ? WHERE id = ?').run(base.folders.paper, busy)
    const wideSignal = createQuantRegion(db, { imageId: wideId, role: 'signal', tool: 'rectangle', geometry: { x: 80, y: 250, width: 1800, height: 200, rotationDeg: 0 } }).region.id
    // the saved Quantify results of Phospho (the app's own measuring path writes the cached columns)
    await getQuantResults(db, base.library, base.images.phospho)
    const regionIds = db.prepare('SELECT id, role FROM quantification_regions WHERE image_id = ? ORDER BY (entry_number IS NULL), entry_number').all(base.images.phospho) as Array<{ id: string; role: string }>
    const actinCrop = base.crops.actin
    // B and C have no decoded sidecar in the library (as if the cache was cleared): the server must decode them into its temp folder
    for (const id of [floatB, floatC]) {
      const p = decodedPaths(base.library, id)
      fs.rmSync(p.f32Path, { force: true })
      fs.rmSync(p.sidecarPath, { force: true })
    }
    return {
      ...base,
      img: { lamin, ponceau, floatA, floatB, floatC, set700, set800, wide: wideId, busy },
      setId,
      crop: { lamin: laminCrop, floatB: floatBCrop, actin: actinCrop },
      marks: { lamin75, lamin50, actin: actinMark },
      regions: { phosphoSignal1: regionIds.find((r) => r.role === 'signal')!.id, phosphoBackground: regionIds.find((r) => r.role === 'background')!.id, wideSignal },
      laminDisplay
    }
  } finally {
    db.close()
    fs.rmSync(src, { recursive: true, force: true })
    await new Promise((r) => setTimeout(r, 400))
    await flushAllUsage()
    budgetTiming.checkDelayMs = delay
  }
}

// every file's modification / change / birth time under the library's decoded cache (the AI-19 proof: a sidecar READ is never touched)
export function decodedTimes(library: string): Map<string, string> {
  const out = new Map<string, string>()
  const dir = path.join(library, 'assets', 'decoded')
  if (!fs.existsSync(dir)) return out
  for (const f of fs.readdirSync(dir)) {
    const st = fs.statSync(path.join(dir, f))
    out.set(f, `${st.mtimeMs}|${st.ctimeMs}|${st.birthtimeMs}|${st.size}`)
  }
  return out
}

export function openLibraryCopy(library: string, to: string): { db: Database.Database; root: string } {
  fs.cpSync(library, to, { recursive: true })
  return { db: openOrCreateProjectDatabase(to), root: to }
}
