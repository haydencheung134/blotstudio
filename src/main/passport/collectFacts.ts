// Prompt 161 (spec 10B, FP-3 / FP-8) - every library fact a Figure Passport needs, read main-side in ONE call (no per-cell IPC). Pure facts in plain rows go
// to the shared builder (shared/passport/buildPassport.ts). Privacy: the acquisitions query names its columns and never selects scan_user, scan_comment or
// raw_metadata_text; no absolute path leaves this module except the stored-original paths the writer copies from (never written into the JSON).

import { getQuantStatistics } from '../db/quantificationRepository'
import { readSettings } from '../settings/appSettings'
import { normalizeQuantStatsView, statisticsRecord, type QuantErrorBars, type QuantStatisticsRecord } from '../../shared/quantStats'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type Database from 'better-sqlite3'
import { asMwUnitPosition, ownMwUnitPosition, type MwUnitPosition } from '../../shared/mwUnitLayout'
import { sampleKeyEntries, type SampleKeyEntry } from '../../shared/sampleKey'
import { getPanelWithContents } from '../db/figurePanelRepository'
import { getImage, resolveDisplayParams } from '../db/imageRepository'
import { ensureImageStats } from '../import/imageStats'
import { resolveOriginalPath } from '../storage/originalFiles'
import { decodeImageCached, readRawWindow } from '../export/rasterizeCrop'
import { resolveFormat } from '../display/displayEngine'
import { readChannelIndex } from '../import/formats/channelIndex'
import { detectorClippingOf } from '../display/detectorClippingCache'
import { detectorClippingRecord } from '../../shared/detectorClipping'
import { frameToRectangleGeometry } from '../../shared/figureCellFrame'
import { rectangleCorners } from '../../shared/cropGeometry'
import { replacementRecordsOf } from '../db/replaceImageRepository'
import { getAntibody } from '../db/cropAntibodyRepository'
import { duplicateOfRecord } from '../db/duplicateOf'
import { decoderOf } from './decoderInfo'
import { acquisitionOf, baseName, figureName, imageSetName, isSvgSourced, lockSnapshots, quantRegionCount } from './factRows'
import { isLayoutVisible, mwLabelCellsOf } from '../../shared/figureLayout'
import { orientationSwapsAxes } from '../../shared/imageOrientation'
import { frameBoundingBox, orderPanels, type PassportCellFacts, type PassportCropFacts, type PassportImageFacts } from '../../shared/passport/buildPassport'
import type { CropFrame } from '../../shared/figureCellFrame'
import type { ImageRow } from '../../shared/imageTypes'
import type { PixelFormat } from '../../shared/floatWindow'
import type { ExportLayoutRecord, PassportCropPixels, SourceHashKind } from '../../shared/passport/passportTypes'

export interface SourceFileFacts {
  imageId: string
  originalFileName: string
  contentHash: string
  storedPath: string | null // null = the original is missing on disk
  kind: SourceHashKind
  channelIndex: number | null
  companionPaths: string[] // stored companions needed to decode (a Typhoon .inf); never `.chan`
}

export interface FigureFacts {
  figure: { id: string; name: string; lockedAt: string | null; mwUnitPosition?: MwUnitPosition; sampleKey?: SampleKeyEntry[] }
  cells: PassportCellFacts[] // ordered P1..Pn
  images: Map<string, PassportImageFacts>
  cropFacts: Map<string, PassportCropFacts>
  sources: SourceFileFacts[] // in NN order
}

// Prompt 230: baseName, figureName, lockSnapshots, acquisitionOf, isSvgSourced (and the set-name / region-count reads) live in factRows.ts, shared with collectStoredFacts.ts
export { isSvgSourced } from './factRows'

function companionPathsOf(storedPath: string): string[] {
  const dir = path.dirname(storedPath)
  const stem = path.basename(storedPath, path.extname(storedPath))
  const out: string[] = []
  for (const ext of ['.inf']) {
    const p = path.join(dir, `${stem}${ext}`)
    if (p !== storedPath && fs.existsSync(p)) out.push(p)
  }
  return out
}

// The exact native samples of `box` as bytes in the documented layout (little-endian; channels interleaved; float32 raw bits, NaN kept).
export function sampleBytes(pixels: Uint8Array | Uint16Array | Float32Array): Buffer {
  if (pixels instanceof Uint8Array) return Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength)
  if (os.endianness() === 'LE') return Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength)
  const out = Buffer.alloc(pixels.length * (pixels instanceof Uint16Array ? 2 : 4))
  for (let i = 0; i < pixels.length; i++) {
    if (pixels instanceof Uint16Array) out.writeUInt16LE(pixels[i], i * 2)
    else out.writeFloatLE(pixels[i], i * 4)
  }
  return out
}

export interface CropHashInput {
  image: { id: string; content_hash: string; mime_type: string; pixel_format: string | null; display_min: number | null; display_max: number | null }
  orientation: number
  orientedWidth: number
  orientedHeight: number
  frame: CropFrame
  frameHeightPx: number
  cellWidth: number
  saturationValue: number | null
}

// cropPixelsSha256 (user decision 2026-12-05): SHA-256 over the native-depth ORIENTED samples of the frame's axis-aligned bounding box, floor / ceil to whole
// pixels and clamped to the image (readRawWindow's own rounding), no interpolation, no display mapping. The box is returned so the JSON records it.
type RawCache = Parameters<typeof readRawWindow>[3]

export async function hashCropPixels(projectRoot: string, input: CropHashInput, cache: RawCache = new Map()): Promise<PassportCropFacts> {
  const bbox = frameBoundingBox(input.frame, input.frameHeightPx, input.cellWidth)
  const raw = await readRawWindow(
    projectRoot,
    { ...input.image, orientation: input.orientation },
    bbox,
    cache,
    { preserveDepth: true, keepNonFinite: true, nativeColourspace: true }
  )
  const sampleType = raw.depth === 'uchar' ? 'uint8' : raw.depth === 'ushort' ? 'uint16le' : 'float32le'
  const sha256 = crypto.createHash('sha256').update(sampleBytes(raw.pixels)).digest('hex')
  const angle = Math.atan2(input.frame.rightEdgeCenter.y - input.frame.leftEdgeCenter.y, input.frame.rightEdgeCenter.x - input.frame.leftEdgeCenter.x)
  const axisAligned = Math.abs(Math.sin(2 * angle)) < 1e-9
  const clamped = bbox.minX < 0 || bbox.minY < 0 || bbox.maxX > input.orientedWidth || bbox.maxY > input.orientedHeight
  let withinCropBox: number | null = null
  if (input.saturationValue !== null) {
    const sat = input.saturationValue
    const ch = raw.channels
    const colourChannels = ch === 2 || ch === 4 ? ch - 1 : ch // alpha is not a detector reading
    withinCropBox = 0
    for (let p = 0; p < raw.width * raw.height; p++) {
      for (let c = 0; c < colourChannels; c++) {
        if (raw.pixels[p * ch + c] >= sat) {
          withinCropBox++
          break
        }
      }
    }
  }
  const cropPixels: PassportCropPixels = {
    sha256,
    layout: `${sampleType} row-major W x H x C (C=${raw.channels}, channels interleaved${sampleType === 'float32le' ? ', IEEE raw bits, NaN / Inf kept' : ''})`,
    sampleType,
    channels: raw.channels,
    box: { left: raw.left, top: raw.top, width: raw.width, height: raw.height },
    boxIsBoundingBoxOfRotatedFrame: !axisAligned,
    clampedToImage: clamped
  }
  return { cropPixels, withinCropBox }
}

export interface CollectOptions {
  layout: ExportLayoutRecord | null
  hashCrops: boolean // false = the legend only (Copy legend text): no pixel reads
}

// One read of everything the passport of `panelId` needs.
// Prompt 305 (spec Rev 338 RS-5): the statistics of an image's grouped Quantify entries with its saved view (control group, pooled blots, error bars); null when none
export async function imageStatisticsFacts(db: Database.Database, projectRoot: string, imageId: string): Promise<{ record: QuantStatisticsRecord; errorBars: QuantErrorBars } | null> {
  const grouped = db.prepare("SELECT COUNT(*) AS n FROM quantification_regions WHERE image_id = ? AND role = 'signal' AND group_name IS NOT NULL AND TRIM(group_name) <> ''").get(imageId) as { n: number }
  if (grouped.n === 0) return null
  let view = normalizeQuantStatsView(undefined)
  try {
    view = normalizeQuantStatsView((await readSettings()).quantStats?.[imageId])
  } catch {
    // unreadable settings: the defaults
  }
  try {
    const pooled = [imageId, ...view.extraImageIds.filter((id) => id !== imageId)]
    const stats = await getQuantStatistics(db, projectRoot, pooled, view.controlGroup)
    if (stats.groups.length === 0) return null
    return { record: statisticsRecord(stats, pooled), errorBars: view.errorBars }
  } catch {
    return null
  }
}

export async function collectFigureFacts(db: Database.Database, projectRoot: string, panelId: string, options: CollectOptions): Promise<FigureFacts> {
  const contents = getPanelWithContents(db, panelId)
  if (!contents) throw new Error('The figure no longer exists')
  const { panel, rows } = contents
  const groupsById = new Map(contents.groups.map((g) => [g.id, g]))
  const rowIndex = new Map(rows.map((r, i) => [r.id, i]))
  const snapshots = lockSnapshots(panel.lock_snapshot_json, panel.locked_at)
  const imageRows = new Map<string, ImageRow>()
  const cells: PassportCellFacts[] = []
  for (const cell of contents.cells) {
    if (cell.content_type !== 'crop' || !cell.crop_annotation_id || cell.crop_frame_json === null || cell.frame_height_px === null) continue
    if (!isLayoutVisible(cell, groupsById)) continue
    const ann = db.prepare('SELECT id, image_id, name, entry_name, protein_name FROM annotations WHERE id = ?').get(cell.crop_annotation_id) as
      | { id: string; image_id: string; name: string; entry_name: string; protein_name: string }
      | undefined
    if (!ann) continue
    const image = imageRows.get(ann.image_id) ?? getImage(db, ann.image_id)
    if (!image) continue
    imageRows.set(image.id, image)
    const snapshot = snapshots[cell.id]
    const frame = JSON.parse(snapshot?.crop_frame_json ?? cell.crop_frame_json) as CropFrame
    // the numbers the crop is SHOWN through, as figureCellRender.displayFor resolves them: the snapshot's own when it has them, else the image's
    let display: PassportCellFacts['display']
    if (snapshot && snapshot.display_min !== undefined && snapshot.display_max !== undefined) {
      display = { min: snapshot.display_min, max: snapshot.display_max, gamma: snapshot.display_gamma ?? 1, inverted: snapshot.inverted === 1 }
    } else {
      const p = await resolveDisplayParams(db, projectRoot, image)
      display = { min: p.min, max: p.max, gamma: p.gamma, inverted: p.inverted }
    }
    // Prompt 342 (SU-5): this crop's own `Size unit` choice; ABSENT when it follows the figure's
    const mwUnitPosition = mwLabelCellsOf(cell, contents.cells.filter((c) => c.row_id === cell.row_id)).map((c) => ownMwUnitPosition(c.style_json)).find((v) => v !== null)
    cells.push({
      cellId: cell.id,
      rowIndex: rowIndex.get(cell.row_id) ?? 0,
      columnStart: cell.column_start,
      annotation: { id: ann.id, name: ann.name, entryName: ann.entry_name, proteinName: ann.protein_name },
      antibody: getAntibody(db, ann.id), // Prompt 191 (AB-5): read live, never from the lock snapshot (a record, not a frame)
      duplicateOf: duplicateOfRecord(db, image.id), // Prompt 302 (DU-3): read live, like the antibody record
      imageId: image.id,
      frame,
      frameHeightPx: cell.frame_height_px,
      orientation: snapshot ? (snapshot.orientation ?? 0) : image.orientation,
      display,
      fromLockSnapshot: snapshot !== undefined,
      ...(mwUnitPosition ? { mwUnitPosition } : {})
    })
  }
  const ordered = orderPanels(cells, options.layout)

  // per image facts, in first-use order
  const images = new Map<string, PassportImageFacts>()
  const sources: SourceFileFacts[] = []
  const decodeCache: RawCache = new Map()
  const replacementsByImage = replacementRecordsOf(db, [...imageRows.keys()]) // one read for every image of the figure
  for (const cell of ordered) {
    if (images.has(cell.imageId)) continue
    const image = imageRows.get(cell.imageId) as ImageRow
    let storedPath: string | null
    try {
      const resolved = await resolveOriginalPath(projectRoot, image.id, image.content_hash)
      storedPath = fs.existsSync(resolved) ? resolved : null
    } catch {
      storedPath = null
    }
    let format: PixelFormat = (image.pixel_format ?? 'uchar') as PixelFormat
    let greyscale = image.pixel_format === 'ushort' || image.pixel_format === 'float'
    let stats: PassportImageFacts['stats'] = null
    if (storedPath) {
      try {
        format = await resolveFormat(image, storedPath)
      } catch {
        // keep the stored pixel_format
      }
      try {
        greyscale = (await decodeImageCached(projectRoot, image.id, decodeCache, 0, image.content_hash)).grey
      } catch {
        // unknown: keep the guess from pixel_format
      }
      try {
        const s = await ensureImageStats(db, projectRoot, image.id)
        stats = { dataMin: s.dataMin, dataMax: s.dataMax, histLo: s.histLo, histHi: s.histHi, histBins: s.histBins, nPixels: s.nPixels, nAtSaturation: s.nAtSaturation, nNonFinite: s.nonFinite }
      } catch {
        stats = null
      }
    }
    const setName = imageSetName(db, image)
    const quant = quantRegionCount(db, image.id)
    const statistics = await imageStatisticsFacts(db, projectRoot, image.id) // Prompt 305 (RS-5)
    const replacements = (replacementsByImage.get(image.id) ?? []).map(({ id: _id, ...record }) => record) // RI-1 (Prompt 162), oldest first
    images.set(image.id, {
      id: image.id,
      originalFileName: baseName(image.original_filename),
      fileSizeBytes: image.file_size_bytes,
      contentHash: image.content_hash,
      mimeType: image.mime_type,
      pixelFormat: image.pixel_format,
      format,
      greyscale,
      orientedWidth: image.pixel_width,
      orientedHeight: image.pixel_height,
      resolution: { x: image.resolution_x, y: image.resolution_y, units: image.resolution_units, unitName: image.resolution_unit_name },
      nominalMax: image.nominal_max,
      saturationValue: image.saturation_value,
      channel: { title: image.channel_title, rawLabel: image.channel_raw_label, excitationNm: image.channel_excitation_nm, emissionNm: image.channel_emission_nm, color: image.channel_color, tintOff: image.channel_tint_off === 1 },
      imageSet: setName !== null ? { name: setName, channelSlot: image.channel_slot } : null,
      acquisition: acquisitionOf(db, image.acquisition_id),
      quantificationRegions: quant,
      stats,
      replacements,
      ...(statistics ? { statistics } : {}),
      ...(storedPath ? { decoder: decoderOf(storedPath, image.pixel_format) } : {}) // IR-4 (Prompt 239)
    })
    const channelIndex = storedPath ? readChannelIndex(storedPath) : null
    sources.push({
      imageId: image.id,
      originalFileName: baseName(image.original_filename),
      contentHash: image.content_hash,
      storedPath,
      kind: isSvgSourced(image) ? 'svg-source' : channelIndex !== null ? 'container-channel' : 'file',
      channelIndex,
      companionPaths: storedPath ? companionPathsOf(storedPath) : []
    })
  }

  // crop pixel hashes (need the cell width the renderer laid the crop out at)
  const cropFacts = new Map<string, PassportCropFacts>()
  if (options.hashCrops && options.layout) {
    const widthOf = new Map(options.layout.crops.map((c) => [c.cellId, c.cellWidth]))
    const pixelCache: RawCache = new Map()
    for (const cell of ordered) {
      const cellWidth = widthOf.get(cell.cellId)
      const source = sources.find((s) => s.imageId === cell.imageId)
      if (cellWidth === undefined || !(cellWidth > 0) || !source?.storedPath) continue
      const image = imageRows.get(cell.imageId) as ImageRow
      const swapped = orientationSwapsAxes(cell.orientation) !== orientationSwapsAxes(image.orientation)
      try {
        cropFacts.set(
          cell.cellId,
          await hashCropPixels(
            projectRoot,
            {
              image,
              orientation: cell.orientation,
              orientedWidth: swapped ? image.pixel_height : image.pixel_width,
              orientedHeight: swapped ? image.pixel_width : image.pixel_height,
              frame: cell.frame,
              frameHeightPx: cell.frameHeightPx,
              cellWidth,
              saturationValue: image.saturation_value
            },
            pixelCache
          )
        )
      } catch {
        // the crop's pixels could not be read: cropPixels stays null
      }
      // Prompt 301 (DC-5): detector clipping inside the crop's frame (the rotated frame's polygon), counted on the full-resolution samples at the crop's orientation
      try {
        const analysis = await detectorClippingOf(projectRoot, { ...image, orientation: cell.orientation }, cell.orientation)
        const facts = cropFacts.get(cell.cellId)
        const record = detectorClippingRecord(analysis, rectangleCorners(frameToRectangleGeometry(cell.frame, cell.frameHeightPx, cellWidth)))
        cropFacts.set(cell.cellId, { ...(facts ?? { cropPixels: null, withinCropBox: null }), detectorClipping: record })
      } catch {
        // not counted: the panel has no detectorClipping
      }
    }
  }
  const sampleKey = sampleKeyEntries(rows, contents.cells) // FE-6: ABSENT when the figure has no key
  const mwUnitPosition = asMwUnitPosition(panel.mw_unit_position) // Prompt 335 (FU-5): ABSENT when the figure has no setting
  return { figure: { id: panel.id, name: figureName(db, panel.id, 'figure'), lockedAt: panel.locked_at, ...(mwUnitPosition ? { mwUnitPosition } : {}), ...(sampleKey.length > 0 ? { sampleKey } : {}) }, cells: ordered, images, cropFacts, sources }
}
