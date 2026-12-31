// Prompt 161 (spec 10B, FP-3 / FP-5) - the pure Figure Passport builder: plain fact rows in, the version-1 JSON out. No DB, no file system, no clock, no
// randomness (the caller passes the id and the time), so the verify scripts can check it on fixtures. Main collects the facts in one read
// (main/passport/collectFacts.ts); the renderer only measures where each crop was drawn (ExportLayoutRecord).

import type { QuantErrorBars, QuantStatisticsRecord } from '../quantStats'
import { frameAngle, frameLength, frameToRectangleGeometry, type CropFrame } from '../figureCellFrame'
import { rectangleCorners } from '../cropGeometry'
import { decodeOrientation } from '../imageOrientation'
import { disclosureLines, type DisclosureStats } from '../displayModel'
import type { PixelFormat } from '../floatWindow'
import { isEmptyAntibody, type AntibodyRecord } from '../antibodyTypes'
import type { MwUnitPosition } from '../mwUnitLayout'
import { asMwUnit } from '../mwUnits'
import { buildLegend } from './legendText'
import type { DetectorClippingRecord } from '../detectorClipping'
import {
  PASSPORT_APP_NAME,
  PASSPORT_VERSION,
  type ExportLayoutRecord,
  type PassportAcquisition,
  type PassportCropPixels,
  type PassportDecoder,
  type PassportFormat,
  type PassportJson,
  type PassportPanel,
  type PassportReplacement,
  type PassportSource
} from './passportTypes'

// ---------------------------------------------------------------- facts (what main reads from the library)
export interface PassportImageFacts {
  id: string
  originalFileName: string
  fileSizeBytes: number
  contentHash: string
  mimeType: string
  pixelFormat: 'uchar' | 'ushort' | 'float' | null // as stored
  format: PixelFormat // resolved (a NULL pixel_format reads as the file says); used for the disclosure text
  greyscale: boolean // the decoded source has one grey channel (false = RGB: the crop is rendered in colour)
  orientedWidth: number
  orientedHeight: number
  resolution: { x: number | null; y: number | null; units: string | null; unitName: string | null }
  nominalMax: number | null
  saturationValue: number | null
  channel: { title: string | null; rawLabel: string | null; excitationNm: number | null; emissionNm: number | null; color: string | null; tintOff: boolean }
  imageSet: { name: string; channelSlot: string | null } | null
  acquisition: PassportAcquisition | null
  quantificationRegions: number
  stats: DisclosureStats | null
  replacements?: PassportReplacement[] // RI-1 records, oldest first (Prompt 162)
  // Prompt 230 (spec 10D AI-11): set ONLY by the read-only stored-facts path (collectStoredFacts) when a fact needs pixels or a missing cache; the legend then says
  // that part is `not available without opening the figure in BlotStudio`. An export never sets it, so the passport's own text is unchanged.
  missingFacts?: MissingFacts
  decoder?: PassportDecoder // IR-4 (Prompt 239): set by an export (collectFacts); recorded per panel
  statistics?: { record: QuantStatisticsRecord; errorBars: QuantErrorBars } // Prompt 305 (RS-5): set by collectFacts when the image has grouped Quantify entries
}

export interface MissingFacts {
  display?: boolean // the display window / gamma statement (numbers or statistics not stored)
  saturation?: boolean // the detector-saturation statement (the image states a maximum, but its statistics are not stored)
  colour?: boolean // whether the source is greyscale or RGB
}

export interface PassportCellFacts {
  cellId: string
  rowIndex: number
  columnStart: number
  annotation: { id: string; name: string; entryName: string; proteinName: string }
  antibody?: AntibodyRecord | null // Prompt 191 (AB-5): the crop's antibody record; a record, not a file
  duplicateOf?: { imageId: string | null; name: string | null } | null // Prompt 302 (DU-3): the image is a copy of this one (same stored original)
  imageId: string
  frame: CropFrame
  frameHeightPx: number
  orientation: number // the orientation the crop is rendered at (the lock snapshot's, else the image's)
  display: { min: number; max: number; gamma: number; inverted: boolean }
  fromLockSnapshot: boolean // frame + display + orientation come from lock_snapshot_json
  mwUnitPosition?: MwUnitPosition // Prompt 342 (SU-5): the crop's own `Size unit` choice; ABSENT when it follows the figure's
}

export interface PassportCropFacts {
  cropPixels: PassportCropPixels | null
  withinCropBox: number | null
  detectorClipping?: DetectorClippingRecord | null // Prompt 301 (DC-5): counted at export (collectFacts); absent = not counted
}

export interface BuildPassportInput {
  passportId: string
  appVersion: string
  exportedAt: string
  // mwUnitPosition (Prompt 335, FU-5): the figure's `Size unit` setting; ABSENT when it has none
  figure: { id: string; name: string; lockedAt: string | null; sourceChangedSinceLock: boolean; mwUnitPosition?: MwUnitPosition; sampleKey?: Array<{ code: string; description: string }> }
  format: PassportFormat | null
  background: 'transparent' | 'white' | null
  failedCropCells: number
  exportedFileName: string | null // name only; null = passport-only export
  layout: ExportLayoutRecord | null
  cells: PassportCellFacts[]
  images: Map<string, PassportImageFacts>
  cropFacts: Map<string, PassportCropFacts> // by cell id
  sources: Array<Omit<PassportSource, 'panels'>> // in sourceOrder() order
}

// ---------------------------------------------------------------- ordering (used by main BEFORE copying, so file names and the JSON agree)
// P1..Pn = crop cells in reading order (row, then column). With a layout, only the crop cells the renderer actually laid out are panels (a cell absorbed
// into a merged group is not drawn, so it is not a panel).
export function orderPanels(cells: readonly PassportCellFacts[], layout: ExportLayoutRecord | null): PassportCellFacts[] {
  const drawn = layout ? new Set(layout.crops.map((c) => c.cellId)) : null
  return cells.filter((c) => drawn === null || drawn.has(c.cellId)).sort((a, b) => a.rowIndex - b.rowIndex || a.columnStart - b.columnStart || a.cellId.localeCompare(b.cellId))
}

// The distinct source images in order of first use; index = NN (1-based).
export function sourceOrder(ordered: readonly PassportCellFacts[]): string[] {
  const out: string[] = []
  for (const c of ordered) if (!out.includes(c.imageId)) out.push(c.imageId)
  return out
}

// ---------------------------------------------------------------- small pure helpers
const round = (v: number, digits = 3): number => {
  const f = 10 ** digits
  return Math.round(v * f) / f
}

const UM_PER_UNIT: Record<string, number> = { µm: 1, um: 1, micron: 1, microns: 1, nm: 0.001, mm: 1000, cm: 10000, m: 1e6, in: 25400, inch: 25400, inches: 25400 }

export function pixelSizeUm(resolution: PassportImageFacts['resolution']): { x: number; y: number } | null {
  const { x, y, units, unitName } = resolution
  if (x === null || y === null || !(x > 0) || !(y > 0) || unitName === null) return null
  const factor = UM_PER_UNIT[unitName.trim().toLowerCase()] ?? UM_PER_UNIT[unitName.trim()]
  if (factor === undefined) return null
  if (units === 'px_per_unit') return { x: round(factor / x, 6), y: round(factor / y, 6) }
  if (units === 'unit_per_px') return { x: round(factor * x, 6), y: round(factor * y, 6) }
  return null
}

export function bitDepthText(pixelFormat: PassportImageFacts['pixelFormat']): string | null {
  return pixelFormat === 'uchar' ? '8-bit' : pixelFormat === 'ushort' ? '16-bit' : pixelFormat === 'float' ? '32-bit float' : null
}

// Orientation code = mirror * 4 + quarterTurns: mirror the stored pixels left-right first, then turn clockwise.
export function orientationWords(code: number): string {
  const { mirror, quarterTurns } = decodeOrientation(code)
  const turn = quarterTurns === 0 ? '' : quarterTurns === 2 ? 'rotated 180°' : `rotated ${quarterTurns * 90}° clockwise`
  if (mirror === 0) return turn === '' ? 'as stored (not rotated or mirrored)' : turn
  return turn === '' ? 'mirrored left-right' : `mirrored left-right, then ${turn}`
}

export function frameAngleDeg(frame: CropFrame): number {
  return round((frameAngle(frame) * 180) / Math.PI, 4)
}

function derivedGeometry(frame: CropFrame, frameHeightPx: number, cellWidth: number | null): PassportPanel['crop']['derived'] {
  const length = frameLength(frame)
  const centre = { x: round((frame.leftEdgeCenter.x + frame.rightEdgeCenter.x) / 2), y: round((frame.leftEdgeCenter.y + frame.rightEdgeCenter.y) / 2) }
  if (cellWidth === null || !(cellWidth > 0)) return { centre, length: round(length), thickness: null, angleDeg: frameAngleDeg(frame), corners: null }
  const rect = frameToRectangleGeometry(frame, frameHeightPx, cellWidth)
  return { centre, length: round(length), thickness: round(rect.height), angleDeg: frameAngleDeg(frame), corners: rectangleCorners(rect).map((p) => ({ x: round(p.x), y: round(p.y) })) }
}

// The crop frame's axis-aligned bounding box in oriented source pixels (unclamped, fractional): what cropPixelsSha256 reads (after floor / ceil / clamp).
export function frameBoundingBox(frame: CropFrame, frameHeightPx: number, cellWidth: number): { minX: number; maxX: number; minY: number; maxY: number } {
  const corners = rectangleCorners(frameToRectangleGeometry(frame, frameHeightPx, cellWidth))
  return { minX: Math.min(...corners.map((p) => p.x)), maxX: Math.max(...corners.map((p) => p.x)), minY: Math.min(...corners.map((p) => p.y)), maxY: Math.max(...corners.map((p) => p.y)) }
}

export function localIsoWithOffset(date: Date): string {
  const pad = (n: number, w = 2): string => String(Math.abs(n)).padStart(w, '0')
  const offsetMin = -date.getTimezoneOffset()
  const sign = offsetMin >= 0 ? '+' : '-'
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}${sign}${pad(Math.floor(Math.abs(offsetMin) / 60))}:${pad(Math.abs(offsetMin) % 60)}`
}

// ---------------------------------------------------------------- the builder
export function buildPassport(input: BuildPassportInput): PassportJson {
  const ordered = orderPanels(input.cells, input.layout)
  const order = sourceOrder(ordered)
  const layoutByCell = new Map((input.layout?.crops ?? []).map((c) => [c.cellId, c]))
  const panels: PassportPanel[] = ordered.map((cell, i) => {
    const image = input.images.get(cell.imageId)
    if (!image) throw new Error(`Passport: no facts for image ${cell.imageId}`)
    const measured = layoutByCell.get(cell.cellId) ?? null
    const layout = input.layout
    const cellWidth = measured ? measured.cellWidth : null
    const length = frameLength(cell.frame)
    const crop = input.cropFacts.get(cell.cellId) ?? { cropPixels: null, withinCropBox: null }
    const stats = image.stats
    const mw = input.layout?.mwLabels.filter((m) => m.annotationId === cell.annotation.id).flatMap((m) => m.valuesKda.map((value, i) => ({ value, unit: asMwUnit(m.units?.[i]) }))) ?? []
    return {
      panel: `P${i + 1}`,
      cellId: cell.cellId,
      grid: { row: cell.rowIndex + 1, column: cell.columnStart + 1 },
      rectInExport:
        measured && layout && input.format !== null
          ? { x: round((measured.rect.x + layout.bleedLeft) * layout.scale), y: round((measured.rect.y + layout.bleedTop) * layout.scale), width: round(measured.rect.width * layout.scale), height: round(measured.rect.height * layout.scale) }
          : null,
      rendered: measured ? measured.rendered : true,
      sourceIndex: order.indexOf(cell.imageId) + 1,
      image: {
        id: image.id,
        originalFileName: image.originalFileName,
        fileSizeBytes: image.fileSizeBytes,
        contentHash: image.contentHash,
        mimeType: image.mimeType,
        pixelFormat: image.pixelFormat,
        bitDepth: bitDepthText(image.pixelFormat),
        orientedWidth: image.orientedWidth,
        orientedHeight: image.orientedHeight,
        pixelSizeUm: pixelSizeUm(image.resolution)
      },
      acquisition: image.acquisition,
      channel:
        image.channel.title !== null || image.channel.rawLabel !== null || image.channel.excitationNm !== null || image.channel.emissionNm !== null
          ? { label: image.channel.title, rawLabel: image.channel.rawLabel, excitationNm: image.channel.excitationNm, emissionNm: image.channel.emissionNm }
          : null,
      imageSet: image.imageSet,
      orientation: { code: cell.orientation, words: orientationWords(cell.orientation) },
      crop: {
        frame: cell.frame,
        frameHeightPx: cell.frameHeightPx,
        fromLockSnapshot: cell.fromLockSnapshot,
        cellWidth: cellWidth === null ? null : round(cellWidth),
        derived: derivedGeometry(cell.frame, cell.frameHeightPx, cellWidth),
        nativePxPerFigureUnit: cellWidth !== null && cellWidth > 0 ? round(length / cellWidth, 6) : null,
        cropOutputPxPerFigureUnit: measured && input.format !== null ? (measured.cropOutputPxPerFigureUnit ?? null) : null
      },
      cropPixels: crop.cropPixels,
      display: {
        min: cell.display.min,
        max: cell.display.max,
        gamma: cell.display.gamma,
        inverted: cell.display.inverted,
        fromLockSnapshot: cell.fromLockSnapshot,
        disclosureLines: disclosureLines({ pixelFormat: image.format, min: cell.display.min, max: cell.display.max, gamma: cell.display.gamma, inverted: cell.display.inverted, nominalMax: image.nominalMax, saturationValue: image.saturationValue }, stats)
      },
      saturation: {
        value: image.saturationValue,
        wholeImage: image.saturationValue !== null && stats && stats.nAtSaturation !== null ? { count: stats.nAtSaturation, fraction: stats.nPixels > 0 ? stats.nAtSaturation / stats.nPixels : 0 } : null,
        withinCropBox: crop.withinCropBox
      },
      renderedAs: image.greyscale ? 'greyscale' : 'colour',
      tintOnCanvasOnly: !image.channel.tintOff && image.channel.color ? image.channel.color : null,
      label: { protein: cell.annotation.proteinName, entryName: cell.annotation.entryName, cropName: cell.annotation.name },
      mwValuesShownKda: mw.map((v) => v.value),
      ...(mw.some((v) => v.unit !== 'kDa') ? { mwValuesShownUnits: mw.map((v) => v.unit) } : {}), // Prompt 333: ABSENT when all are kDa
      ...(cell.mwUnitPosition ? { mwUnitPosition: cell.mwUnitPosition } : {}), // Prompt 342 (SU-5): ABSENT when the crop follows the figure's setting
      quantificationRegions: image.quantificationRegions,
      ...(image.replacements && image.replacements.length > 0 ? { replacements: image.replacements.map((r) => ({ ...r })) } : {}),
      ...(image.decoder ? { decoder: { ...image.decoder } } : {}), // IR-4 (Prompt 239)
      ...(cell.antibody && !isEmptyAntibody(cell.antibody) ? { antibody: { ...cell.antibody } } : {}), // AB-5: ABSENT when the crop has none (an optional field - passportVersion stays 1)
      ...(crop.detectorClipping ? { detectorClipping: { ...crop.detectorClipping } } : {}), // Prompt 301 (DC-5): ABSENT when not counted (an optional field - passportVersion stays 1)
      ...(cell.duplicateOf ? { duplicateOf: { imageId: cell.duplicateOf.imageId, name: cell.duplicateOf.name, sameOriginal: true as const } } : {}), // DU-3: ABSENT when the image is not a copy
      ...(image.statistics ? { statistics: structuredCloneRecord(image.statistics.record) } : {}) // RS-5 (Prompt 305): ABSENT when the image has no grouped entries
    }
  })
  const sources: PassportSource[] = input.sources.map((s) => ({ ...s, panels: panels.filter((p) => p.image.id === s.imageId).map((p) => p.panel) }))
  const json: PassportJson = {
    passportVersion: PASSPORT_VERSION,
    passportId: input.passportId,
    copy: 'sidecar',
    app: { name: PASSPORT_APP_NAME, version: input.appVersion },
    exportedAt: input.exportedAt,
    figure: figureRecord(input.figure),
    export: {
      format: input.format,
      scale: input.layout ? input.layout.scale : null,
      background: input.background,
      widthPx: input.layout ? input.layout.widthPx : null,
      heightPx: input.layout ? input.layout.heightPx : null,
      failedCropCells: input.failedCropCells
    },
    exportedFile: input.exportedFileName === null ? null : { name: input.exportedFileName, sizeBytes: null, sha256: null },
    panels,
    sources,
    legend: { legendText: '', methodsText: '' }
  }
  json.legend = buildLegend(json, input.images)
  return json
}

// FP-4: the copy embedded in the exported image = the sidecar minus the exported file's own hash and size (a file cannot hold its own hash).
export function embeddedCopy(json: PassportJson): PassportJson {
  return { ...json, copy: 'embedded', exportedFile: json.exportedFile === null ? null : { name: json.exportedFile.name, sizeBytes: null, sha256: null } }
}

export function passportJsonText(json: PassportJson): string {
  return `${JSON.stringify(json, null, 2)}\n`
}

// FE-6 (Prompt 309): the figure record; `sampleKey` only when the figure has a non-empty key
function figureRecord(f: BuildPassportInput['figure']): PassportJson['figure'] {
  const { sampleKey, ...rest } = f
  return sampleKey && sampleKey.length > 0 ? { ...rest, sampleKey: sampleKey.map((e) => ({ code: e.code, description: e.description })) } : { ...rest }
}

function structuredCloneRecord(r: QuantStatisticsRecord): QuantStatisticsRecord {
  return { groups: r.groups.map((g) => ({ ...g })), test: r.test, comparisons: r.comparisons.map((c) => ({ ...c })), controlGroup: r.controlGroup, pooledImages: [...r.pooledImages] }
}

export function legendFileText(json: PassportJson): string {
  return `Figure legend\n\n${json.legend.legendText}\n\nMethods\n\n${json.legend.methodsText}\n`
}
