// §6B.1 / Prompt 132 - the per-image statistics cache (`image_stats`), computed from the FULL-resolution data.
//   uchar / ushort : an exact count per value (256 / 65 536 bins), percentiles read exactly, folded into the stored 1 024-bin histogram. RGB sources count all
//                    channels together (min / max / histogram over every sample).
//   float          : read from the decoded `.f32` cache (never sharp's float path): pass 1 min / max ignoring NaN / Inf (counted), pass 2 a 65 536-bin histogram over
//                    [min, max], percentiles interpolated inside the bin, folded to 1 024.
// Derived data, like the decoded cache: written with a plain INSERT OR REPLACE (NOT through mutate - it is never part of undo; undo of a Replace image simply makes
// the row stale and the next ensureImageStats rebuilds it). Stale = source_hash differs from the image's current source. Long scans yield to the event loop every
// few million samples so the UI thread is never blocked for long.
import type Database from 'better-sqlite3'
import sharp from 'sharp'
import { isPixelFormat, type PixelFormat } from '../../shared/floatWindow'
import type { ImageStatsDto } from '../../shared/imageTypes'
import { resolveOriginalPath } from '../storage/originalFiles'
import { ensureDecoded, readDecodedAll } from './decodedCache'
import { isFloatRow } from './floatRenditions'
import { readPixelFormatSync } from './pixelFormatSniff'
import { nativePath } from '../storage/longPath'

export const IMAGE_STATS_ALGO_VERSION = 1
export const STORED_BINS = 1024
const FINE_BINS = 65536
export const PERCENTILE_KEYS = ['0.1', '0.35', '1', '99', '99.65', '99.9'] as const
const YIELD_EVERY = 8_000_000

export interface ComputedStats {
  dataMin: number
  dataMax: number
  histLo: number
  histHi: number
  histBins: Uint32Array // STORED_BINS, linear over [histLo, histHi]
  pct: Record<string, number>
  nPixels: number // samples counted (every channel of an RGB image; finite samples of a float image)
  nAtSaturation: number | null
  nonFinite: number // float only: NaN / Inf samples seen (not counted in nPixels)
}

export interface ImageStats extends Omit<ComputedStats, 'histBins'> {
  imageId: string
  sourceHash: string
  algoVersion: number
  histBins: Uint32Array
}

const yieldNow = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

// Exact percentile from per-value counts: the smallest value whose cumulative count reaches ceil(p% of N) (nearest rank).
function exactPercentile(counts: Uint32Array, total: number, percent: number, min: number): number {
  const target = Math.max(1, Math.ceil((percent / 100) * total))
  let cumulative = 0
  for (let v = min; v < counts.length; v++) {
    cumulative += counts[v]
    if (cumulative >= target) return v
  }
  return counts.length - 1
}

// Folds exact per-value counts into the stored histogram over [lo, hi] (one value -> one bin; a flat image puts everything in bin 0).
function foldIntegerCounts(counts: Uint32Array, lo: number, hi: number): Uint32Array {
  const out = new Uint32Array(STORED_BINS)
  const span = hi - lo
  for (let v = lo; v <= hi; v++) {
    const count = counts[v]
    if (count === 0) continue
    const bin = span === 0 ? 0 : Math.min(STORED_BINS - 1, Math.floor(((v - lo) / span) * STORED_BINS))
    out[bin] += count
  }
  return out
}

export async function computeIntegerStats(samples: Uint8Array | Uint16Array, valueCount: 256 | 65536, saturationValue: number | null): Promise<ComputedStats> {
  const counts = new Uint32Array(valueCount)
  for (let start = 0; start < samples.length; start += YIELD_EVERY) {
    const end = Math.min(samples.length, start + YIELD_EVERY)
    for (let i = start; i < end; i++) counts[samples[i]]++
    if (end < samples.length) await yieldNow()
  }
  const total = samples.length
  let min = 0
  while (min < valueCount - 1 && counts[min] === 0) min++
  let max = valueCount - 1
  while (max > min && counts[max] === 0) max--
  if (total === 0) return { dataMin: 0, dataMax: 0, histLo: 0, histHi: 0, histBins: new Uint32Array(STORED_BINS), pct: Object.fromEntries(PERCENTILE_KEYS.map((k) => [k, 0])), nPixels: 0, nAtSaturation: saturationValue === null ? null : 0, nonFinite: 0 }
  const pct: Record<string, number> = {}
  for (const key of PERCENTILE_KEYS) pct[key] = exactPercentile(counts, total, Number(key), min)
  let nAtSaturation: number | null = null
  if (saturationValue !== null) {
    nAtSaturation = 0
    for (let v = Math.max(0, Math.ceil(saturationValue)); v < valueCount; v++) nAtSaturation += counts[v]
  }
  return { dataMin: min, dataMax: max, histLo: min, histHi: max, histBins: foldIntegerCounts(counts, min, max), pct, nPixels: total, nAtSaturation, nonFinite: 0 }
}

export async function computeFloatStats(values: Float32Array, saturationValue: number | null): Promise<ComputedStats> {
  let min = Infinity
  let max = -Infinity
  let nonFinite = 0
  let finite = 0
  for (let start = 0; start < values.length; start += YIELD_EVERY) {
    const end = Math.min(values.length, start + YIELD_EVERY)
    for (let i = start; i < end; i++) {
      const v = values[i]
      if (!Number.isFinite(v)) {
        nonFinite++
        continue
      }
      finite++
      if (v < min) min = v
      if (v > max) max = v
    }
    if (end < values.length) await yieldNow()
  }
  if (finite === 0) return { dataMin: 0, dataMax: 0, histLo: 0, histHi: 0, histBins: new Uint32Array(STORED_BINS), pct: Object.fromEntries(PERCENTILE_KEYS.map((k) => [k, 0])), nPixels: 0, nAtSaturation: saturationValue === null ? null : 0, nonFinite }
  const fine = new Uint32Array(FINE_BINS)
  const span = max - min
  const scale = span === 0 ? 0 : FINE_BINS / span
  let nAtSaturation: number | null = saturationValue === null ? null : 0
  for (let start = 0; start < values.length; start += YIELD_EVERY) {
    const end = Math.min(values.length, start + YIELD_EVERY)
    for (let i = start; i < end; i++) {
      const v = values[i]
      if (!Number.isFinite(v)) continue
      fine[span === 0 ? 0 : Math.min(FINE_BINS - 1, Math.floor((v - min) * scale))]++
      if (nAtSaturation !== null && v >= (saturationValue as number)) nAtSaturation++
    }
    if (end < values.length) await yieldNow()
  }
  const pct: Record<string, number> = {}
  for (const key of PERCENTILE_KEYS) {
    if (span === 0) {
      pct[key] = min
      continue
    }
    const target = (Number(key) / 100) * finite
    let cumulative = 0
    let found = max
    for (let bin = 0; bin < FINE_BINS; bin++) {
      const count = fine[bin]
      if (count > 0 && cumulative + count >= target) {
        const within = Math.min(1, Math.max(0, (target - cumulative) / count))
        found = min + ((bin + within) * span) / FINE_BINS
        break
      }
      cumulative += count
    }
    pct[key] = Math.min(max, Math.max(min, found))
  }
  const folded = new Uint32Array(STORED_BINS)
  const group = FINE_BINS / STORED_BINS
  for (let bin = 0; bin < FINE_BINS; bin++) folded[Math.floor(bin / group)] += fine[bin]
  return { dataMin: min, dataMax: max, histLo: min, histHi: max, histBins: folded, pct, nPixels: finite, nAtSaturation, nonFinite }
}

interface StatsRow {
  id: string
  mime_type: string
  content_hash: string
  pixel_format: string | null
  saturation_value: number | null
}

export function readStoredStats(db: Database.Database, imageId: string): (ImageStats & { nonFinite: number }) | null {
  const row = db.prepare('SELECT * FROM image_stats WHERE image_id = ?').get(imageId) as
    | { image_id: string; source_hash: string; algo_version: number; data_min: number; data_max: number; hist_lo: number; hist_hi: number; hist_bins: Buffer; pct_json: string; n_pixels: number; n_at_saturation: number | null; n_nonfinite: number }
    | undefined
  if (!row) return null
  const bytes = row.hist_bins
  const histBins = new Uint32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
  return {
    imageId: row.image_id,
    sourceHash: row.source_hash,
    algoVersion: row.algo_version,
    dataMin: row.data_min,
    dataMax: row.data_max,
    histLo: row.hist_lo,
    histHi: row.hist_hi,
    histBins,
    pct: JSON.parse(row.pct_json) as Record<string, number>,
    nPixels: row.n_pixels,
    nAtSaturation: row.n_at_saturation,
    nonFinite: row.n_nonfinite ?? 0
  }
}

// True when the stored row describes the image's CURRENT source (same hash and algorithm) - the staleness test of §6B.1.
export function isStatsCurrent(db: Database.Database, imageId: string): boolean {
  const image = db.prepare('SELECT content_hash FROM images WHERE id = ?').get(imageId) as { content_hash: string } | undefined
  const stored = readStoredStats(db, imageId)
  return !!image && !!stored && stored.sourceHash === image.content_hash && stored.algoVersion === IMAGE_STATS_ALGO_VERSION
}

// Counters for tests: how many times the full-resolution data was actually read (a cached call must not).
export const statsReadCounter = { computations: 0 }

// The statistics of an original file at full resolution (shared by the lazy path above and prepareOriginal, which needs them BEFORE the image row exists
// to choose the default display window). `row.saturation_value` decides whether a saturation count is made.
export async function computeOriginalStats(
  projectRoot: string,
  image: { id: string; mime_type: string; content_hash: string; pixel_format: string | null; saturation_value: number | null },
  originalPath: string
): Promise<{ computed: ComputedStats; sourceHash: string }> {
  statsReadCounter.computations++
  if (isFloatRow(image, originalPath)) {
    const entry = await ensureDecoded(projectRoot, image.id, image.content_hash, originalPath)
    return { computed: await computeFloatStats(await readDecodedAll(entry), image.saturation_value), sourceHash: entry.sidecar.contentHash }
  }
  let format: PixelFormat | null = isPixelFormat(image.pixel_format) ? image.pixel_format : readPixelFormatSync(originalPath)
  if (format === null) {
    const depth = (await sharp(nativePath(originalPath), { limitInputPixels: false }).metadata()).depth
    format = depth === 'ushort' ? 'ushort' : depth === 'uchar' ? 'uchar' : null
  }
  if (format === null || format === 'float') throw new Error(`The sample format of image ${image.id} is not supported for statistics.`)
  // a greyscale source is counted as ONE channel (sharp would otherwise expand it to three identical ones); a colour source counts all three together
  const meta = await sharp(nativePath(originalPath), { limitInputPixels: false }).metadata()
  const grey = (meta.channels ?? 3) <= 2 || ['b-w', 'bw', 'grey16'].includes(String(meta.space))
  let pipeline = sharp(nativePath(originalPath), { limitInputPixels: false }).removeAlpha()
  if (grey) pipeline = pipeline.toColourspace(format === 'ushort' ? 'grey16' : 'b-w')
  const { data } = await pipeline.raw({ depth: format }).toBuffer({ resolveWithObject: true })
  const samples = format === 'ushort' ? new Uint16Array(data.buffer, data.byteOffset, data.byteLength / 2) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  return { computed: await computeIntegerStats(samples, format === 'ushort' ? 65536 : 256, image.saturation_value), sourceHash: image.content_hash }
}

// Writes (or replaces) the stored statistics row. Derived data: a plain INSERT OR REPLACE, never part of undo.
export function persistComputedStats(db: Database.Database, imageId: string, sourceHash: string, computed: ComputedStats): void {
  db.prepare(
    `INSERT OR REPLACE INTO image_stats (image_id, source_hash, algo_version, data_min, data_max, hist_lo, hist_hi, hist_bins, pct_json, n_pixels, n_at_saturation, n_nonfinite)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    imageId,
    sourceHash,
    IMAGE_STATS_ALGO_VERSION,
    computed.dataMin,
    computed.dataMax,
    computed.histLo,
    computed.histHi,
    Buffer.from(computed.histBins.buffer, computed.histBins.byteOffset, computed.histBins.byteLength),
    JSON.stringify(computed.pct),
    computed.nPixels,
    computed.nAtSaturation,
    computed.nonFinite
  )
}

const inFlight = new Map<string, Promise<ImageStats>>()

// Returns the image's statistics, computing them first when missing or stale. Concurrent callers share ONE computation.
export async function ensureImageStats(db: Database.Database, projectRoot: string, imageId: string): Promise<ImageStats> {
  const image = db.prepare('SELECT id, mime_type, content_hash, pixel_format, saturation_value FROM images WHERE id = ?').get(imageId) as StatsRow | undefined
  if (!image) throw new Error(`Image ${imageId} does not exist.`)
  const stored = readStoredStats(db, imageId)
  if (stored && stored.sourceHash === image.content_hash && stored.algoVersion === IMAGE_STATS_ALGO_VERSION) return stored
  const key = `${imageId}:${image.content_hash}`
  const pending = inFlight.get(key)
  if (pending) return pending
  const promise = (async (): Promise<ImageStats> => {
    const originalPath = await resolveOriginalPath(projectRoot, imageId, image.content_hash)
    const { computed, sourceHash } = await computeOriginalStats(projectRoot, image, originalPath)
    const stats: ImageStats = { imageId, sourceHash, algoVersion: IMAGE_STATS_ALGO_VERSION, ...computed }
    persistComputedStats(db, imageId, sourceHash, computed)
    return stats
  })()
  inFlight.set(key, promise)
  try {
    return await promise
  } finally {
    inFlight.delete(key)
  }
}

export function toStatsDto(stats: ImageStats): ImageStatsDto {
  return {
    imageId: stats.imageId,
    sourceHash: stats.sourceHash,
    dataMin: stats.dataMin,
    dataMax: stats.dataMax,
    histLo: stats.histLo,
    histHi: stats.histHi,
    histBins: Array.from(stats.histBins),
    pct: stats.pct,
    nPixels: stats.nPixels,
    nAtSaturation: stats.nAtSaturation,
    nNonFinite: stats.nonFinite
  }
}

// After an import / Replace image: compute and forget errors (the lazy path retries on first need). Never throws.
export async function buildStatsQuietly(db: Database.Database, projectRoot: string, imageId: string): Promise<void> {
  try {
    await ensureImageStats(db, projectRoot, imageId)
  } catch {
    // statistics are derived data: a failure here must never fail an import
  }
}

// Background statistics for freshly imported / replaced images, one after another (a batch must not read fifty originals at once). Fire-and-forget by design.
export function kickImageStats(db: Database.Database, projectRoot: string, imageIds: string[]): void {
  void (async () => {
    for (const id of imageIds) await buildStatsQuietly(db, projectRoot, id)
  })()
}
