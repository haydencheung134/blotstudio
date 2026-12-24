// Prompt 301 (spec Rev 337 DC-1): the detector-clipping analysis of an image from its FULL-RESOLUTION native samples, in the main process (the renderer's
// thread never decodes or counts). Decoded through the display engine's own path (readNative 'full'), analysed once (shared/detectorClipping.ts) and kept
// in memory by content hash + channel (+ orientation and the stored facts the rule reads), at most 8 images, least recently used first out. Nothing is written.
import fs from 'node:fs'
import path from 'node:path'
import type Database from 'better-sqlite3'
import { readNative } from './displayEngine'
import { getImage } from '../db/imageRepository'
import { resolveOriginalPath } from '../storage/originalFiles'
import { readChannelIndex } from '../import/formats/channelIndex'
import { scanSaturationOfRow } from '../../shared/sourceKind'
import { orientedSize } from '../../shared/imageOrientation'
import { analyseDetectorClipping, countInPolygon, maskOnGrid, summaryOf, type DetectorClippingAnalysis, type DetectorClippingSummary } from '../../shared/detectorClipping'
import type { ImageRow } from '../../shared/imageTypes'
import type { AnnotationGeometry, Point } from '../../shared/annotationTypes'
import { polygonCornersFor } from '../../shared/cropGeometry'
import { listQuantRegions } from '../db/quantificationRepository'

export const DETECTOR_CACHE_SIZE = 8
const cache = new Map<string, DetectorClippingAnalysis>()
const pending = new Map<string, Promise<DetectorClippingAnalysis>>()

function channelOf(originalPath: string): string {
  const index = readChannelIndex(originalPath)
  if (index !== null) return `c${index}`
  // a container channel stored as its own file has no index; its stored file name tells channels apart
  return fs.existsSync(originalPath) ? path.basename(originalPath) : ''
}

export async function detectorClippingOf(projectRoot: string, row: ImageRow, orientation?: number): Promise<DetectorClippingAnalysis> {
  const o = orientation ?? row.orientation
  const originalPath = await resolveOriginalPath(projectRoot, row.id, row.content_hash)
  const key = [row.content_hash, channelOf(originalPath), o, row.pixel_format ?? '', row.nominal_max ?? '', row.saturation_value ?? '', row.mime_type].join('|')
  const hit = cache.get(key)
  if (hit) {
    cache.delete(key)
    cache.set(key, hit) // most recently used last
    return hit
  }
  const running = pending.get(key)
  if (running) return running
  const work = (async () => {
    const scan = scanSaturationOfRow(row)
    let analysis: DetectorClippingAnalysis
    if (scan.kind === 'cannot') {
      // IR-3: an 8-bit export or a lossy source is never counted - no decode needed
      const size = orientedSize(row.pixel_width, row.pixel_height, o)
      analysis = { kind: 'none', maxValue: null, count: 0, fraction: 0, width: size.width, height: size.height, mask: null }
    } else {
      const native = await readNative(projectRoot, row, 'full', o, originalPath)
      analysis = analyseDetectorClipping(native.data, native.channels, native.width, native.height, scan)
    }
    cache.set(key, analysis)
    while (cache.size > DETECTOR_CACHE_SIZE) cache.delete(cache.keys().next().value as string)
    return analysis
  })()
  pending.set(key, work)
  try {
    return await work
  } finally {
    pending.delete(key)
  }
}

export function detectorCacheKeys(): string[] {
  return [...cache.keys()]
}

function rowOf(db: Database.Database, imageId: string): ImageRow {
  const row = getImage(db, imageId)
  if (!row) throw new Error(`Image not found: ${imageId}`)
  return row
}

// images:detectorClipping - the summary (kind, maxValue, count, fraction) of the image at its stored orientation
export async function detectorClippingSummary(db: Database.Database, projectRoot: string, imageId: string): Promise<DetectorClippingSummary> {
  return summaryOf(await detectorClippingOf(projectRoot, rowOf(db, imageId)))
}

// images:detectorClippingMask - the mask on the renderer's working grid (1 = a full-resolution clipped pixel falls inside that grid pixel); null when none
export async function detectorClippingMask(db: Database.Database, projectRoot: string, imageId: string, gridWidth: number, gridHeight: number): Promise<Uint8Array | null> {
  const analysis = await detectorClippingOf(projectRoot, rowOf(db, imageId))
  if (!analysis.mask || !(gridWidth > 0) || !(gridHeight > 0)) return null
  return maskOnGrid(analysis, Math.round(gridWidth), Math.round(gridHeight))
}

// clipped pixels inside polygons (oriented source pixels at the image's stored orientation; pixel centres, as measure.ts)
export async function detectorClippedInPolygons(db: Database.Database, projectRoot: string, imageId: string, polygons: Record<string, Point[]>): Promise<Record<string, number>> {
  const analysis = await detectorClippingOf(projectRoot, rowOf(db, imageId))
  const out: Record<string, number> = {}
  for (const [id, corners] of Object.entries(polygons)) out[id] = countInPolygon(analysis, corners)
  return out
}

// DC-5: the detector-clipped full-resolution pixels inside each quantification region of an image (regionId -> count; same pixel-centre rule as measure.ts)
export async function detectorClippedPerRegion(db: Database.Database, projectRoot: string, imageId: string): Promise<Record<string, number>> {
  const polygons: Record<string, Point[]> = {}
  for (const region of listQuantRegions(db, imageId)) {
    try {
      polygons[region.id] = polygonCornersFor(region.tool, JSON.parse(region.geometry_json) as AnnotationGeometry)
    } catch {
      // an unreadable geometry is not counted
    }
  }
  if (Object.keys(polygons).length === 0) return {}
  return detectorClippedInPolygons(db, projectRoot, imageId, polygons)
}
