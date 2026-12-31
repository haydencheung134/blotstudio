// Prompt 230 (spec 10D AI-11 `get_figure_text`, AI-7, AI-14) - the READ-ONLY twin of collectFacts.ts: the Figure Passport facts of a figure from STORED rows only, for
// the AI assistant server. It never decodes a picture, never hashes a file, never fills a cache and never writes: it reads the database (any handle, a read-only one
// in the server) and lists the library's originals folder by NAME only (to know whether a source is missing, as the export does). The figure, its cells (shown
// from their crops, cropCellDerive.ts), lock snapshots, images, acquisitions (named columns, never the private ones), antibody records and replacement records
// are read as collectFacts reads them; the facts collectFacts gets from pixels come from the stored statistics cache instead:
//   - statistics (full range, clipping, saturation): the stored `image_stats` row when it is current (same source hash and algorithm), else NOT AVAILABLE;
//   - greyscale or colour: from that row's sample count (one sample per pixel = greyscale, three = colour), else NOT AVAILABLE;
//   - the sample format: the stored pixel_format, else NOT AVAILABLE;
//   - the display numbers: the lock snapshot's, else the image's stored window (or the statistics' data range when none is stored, as the app resolves it);
//     NOT AVAILABLE while the image's one-time display migration is still pending (finishing it is a write).
// A source whose original is missing gets exactly the export's own fallbacks (no statistics, the stored format), so the text is the same as the export's.
// The legend is built by the SAME shared builder as every export (buildPassport / legendText, layout = none, as `Copy legend text`); a part that is not
// available reads `not available without opening the figure in BlotStudio` (DEFAULT).
import type Database from 'better-sqlite3'
import { asMwUnitPosition, ownMwUnitPosition, type MwUnitPosition } from '../../shared/mwUnitLayout'
import { sampleKeyEntries, type SampleKeyEntry } from '../../shared/sampleKey'
import { deriveCropCells } from '../db/cropCellDerive'
import { resolveOriginalPathSync } from '../storage/originalFiles'
import { acquisitionOf, baseName, figureName, imageSetName, isSvgSourced, lockSnapshots, quantRegionCount } from './factRows'
import { isLayoutVisible, mwLabelCellsOf } from '../../shared/figureLayout'
import { clampGamma, type DisclosureStats } from '../../shared/displayModel'
import { isPixelFormat, isValidWindow, type PixelFormat } from '../../shared/floatWindow'
import { buildPassport, localIsoWithOffset, orderPanels, type MissingFacts, type PassportCellFacts, type PassportImageFacts } from '../../shared/passport/buildPassport'
import { NOT_AVAILABLE_TEXT } from '../../shared/passport/legendText'
import type { CropFrame } from '../../shared/figureCellFrame'
import type { CellGroupRow, FigureCellRow, FigurePanelRow, FigureRowRow } from '../../shared/figurePanelTypes'
import type { ImageRow } from '../../shared/imageTypes'
import type { AntibodyRecord } from '../../shared/antibodyTypes'
import { duplicateOfRecord } from '../db/duplicateOf'
import type { PassportReplacement, PassportSource } from '../../shared/passport/passportTypes'

// The statistics algorithm whose stored rows are current (the import statistics module's IMAGE_STATS_ALGO_VERSION; verify-mcp-tools asserts they are equal).
export const STORED_STATS_ALGO_VERSION = 1

export interface StoredFigureFacts {
  figure: { id: string; name: string; lockedAt: string | null; mwUnitPosition?: MwUnitPosition; sampleKey?: SampleKeyEntry[] }
  cells: PassportCellFacts[] // ordered P1..Pn
  images: Map<string, PassportImageFacts>
  sources: Array<{ imageId: string; originalFileName: string; contentHash: string; present: boolean; svg: boolean }>
  missing: string[] // what is not available, in words (empty = every part of the text is known)
}

interface StatsRow {
  source_hash: string
  algo_version: number
  data_min: number
  data_max: number
  hist_lo: number
  hist_hi: number
  hist_bins: Buffer
  n_pixels: number
  n_at_saturation: number | null
  n_nonfinite: number
}

// The stored statistics of an image when they describe its CURRENT source; null otherwise (never computed here).
function storedStats(db: Database.Database, image: ImageRow): (DisclosureStats & { samples: number }) | null {
  const row = db
    .prepare('SELECT source_hash, algo_version, data_min, data_max, hist_lo, hist_hi, hist_bins, n_pixels, n_at_saturation, n_nonfinite FROM image_stats WHERE image_id = ?')
    .get(image.id) as StatsRow | undefined
  if (!row || row.source_hash !== image.content_hash || row.algo_version !== STORED_STATS_ALGO_VERSION) return null
  const bytes = row.hist_bins
  const histBins = new Uint32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
  return {
    dataMin: row.data_min,
    dataMax: row.data_max,
    histLo: row.hist_lo,
    histHi: row.hist_hi,
    histBins,
    nPixels: row.n_pixels,
    nAtSaturation: row.n_at_saturation,
    nNonFinite: row.n_nonfinite,
    samples: row.n_pixels + row.n_nonfinite
  }
}

// The image's own display numbers as the app resolves them, from stored values only; null = not available without the app.
function storedDisplay(image: ImageRow, stats: DisclosureStats | null): PassportCellFacts['display'] | null {
  if (image.display_migrated === 0) return null // the one-time display migration would run (and write) first
  let min = image.display_min
  let max = image.display_max
  if (min === null || max === null || !isValidWindow(min, max)) {
    if (!stats) return null
    min = stats.dataMin
    max = stats.dataMax
    if (!isValidWindow(min, max)) max = min + 1
  }
  return { min, max, gamma: clampGamma(image.display_gamma ?? 1), inverted: image.inverted === 1 }
}

function antibodyOf(db: Database.Database, annotationId: string): AntibodyRecord | null {
  const r = db.prepare('SELECT antibody, product_code AS productCode, dilution, supplier FROM crop_antibodies WHERE annotation_id = ?').get(annotationId) as AntibodyRecord | undefined
  return r ? { antibody: r.antibody, productCode: r.productCode, dilution: r.dilution, supplier: r.supplier } : null
}

function replacementsOf(db: Database.Database, imageId: string): PassportReplacement[] {
  const rows = db
    .prepare(
      `SELECT replaced_at, old_file_name, old_sha256, old_size_bytes, old_width, old_height, new_file_name, new_sha256, new_size_bytes, new_width, new_height, positions, clamped_count
       FROM image_replacements WHERE image_id = ? ORDER BY replaced_at, rowid`
    )
    .all(imageId) as Array<{
    replaced_at: string
    old_file_name: string | null
    old_sha256: string | null
    old_size_bytes: number | null
    old_width: number | null
    old_height: number | null
    new_file_name: string | null
    new_sha256: string | null
    new_size_bytes: number | null
    new_width: number | null
    new_height: number | null
    positions: 'kept' | 'scaled'
    clamped_count: number
  }>
  return rows.map((r) => ({
    replacedAt: r.replaced_at,
    oldFileName: r.old_file_name,
    oldSha256: r.old_sha256,
    oldSizeBytes: r.old_size_bytes,
    oldWidth: r.old_width,
    oldHeight: r.old_height,
    newFileName: r.new_file_name,
    newSha256: r.new_sha256,
    newSizeBytes: r.new_size_bytes,
    newWidth: r.new_width,
    newHeight: r.new_height,
    positions: r.positions,
    clampedCount: r.clamped_count
  }))
}

// placeholder numbers for a cell whose display is not available (the legend replaces the whole display statement; the numbers are never shown)
const UNKNOWN_DISPLAY: PassportCellFacts['display'] = { min: 0, max: 1, gamma: 1, inverted: false }

export function collectStoredFacts(db: Database.Database, projectRoot: string, panelId: string): StoredFigureFacts | null {
  const panel = db.prepare('SELECT * FROM figure_panels WHERE id = ?').get(panelId) as FigurePanelRow | undefined
  if (!panel) return null
  const rows = db.prepare('SELECT * FROM figure_rows WHERE panel_id = ? ORDER BY row_order').all(panelId) as FigureRowRow[]
  const rawCells: FigureCellRow[] = []
  const cellsOfRow = db.prepare('SELECT * FROM figure_cells WHERE row_id = ?')
  for (const row of rows) rawCells.push(...(cellsOfRow.all(row.id) as FigureCellRow[]))
  const shownCells = deriveCropCells(db, panel, rawCells) // a crop cell shows its crop, exactly as every reader of a figure gets it
  const groups = db.prepare('SELECT * FROM cell_groups WHERE panel_id = ?').all(panelId) as CellGroupRow[]
  const groupsById = new Map(groups.map((g) => [g.id, g]))
  const rowIndex = new Map(rows.map((r, i) => [r.id, i]))
  const snapshots = lockSnapshots(panel.lock_snapshot_json, panel.locked_at)
  const readAnnotation = db.prepare('SELECT id, image_id, name, entry_name, protein_name FROM annotations WHERE id = ?')
  const readImage = db.prepare('SELECT * FROM images WHERE id = ?')
  const imageRows = new Map<string, ImageRow>()
  const statsOf = new Map<string, ReturnType<typeof storedStats>>()
  const displayMissing = new Set<string>() // image ids with a cell whose display numbers are not available
  const cells: PassportCellFacts[] = []
  for (const cell of shownCells) {
    if (cell.content_type !== 'crop' || !cell.crop_annotation_id || cell.crop_frame_json === null || cell.frame_height_px === null) continue
    if (!isLayoutVisible(cell, groupsById)) continue
    const ann = readAnnotation.get(cell.crop_annotation_id) as { id: string; image_id: string; name: string; entry_name: string; protein_name: string } | undefined
    if (!ann) continue
    const image = imageRows.get(ann.image_id) ?? (readImage.get(ann.image_id) as ImageRow | undefined)
    if (!image) continue
    imageRows.set(image.id, image)
    if (!statsOf.has(image.id)) statsOf.set(image.id, storedStats(db, image))
    const snapshot = snapshots[cell.id]
    const frame = JSON.parse(snapshot?.crop_frame_json ?? cell.crop_frame_json) as CropFrame
    let display: PassportCellFacts['display'] | null
    if (snapshot && snapshot.display_min !== undefined && snapshot.display_max !== undefined) {
      display = { min: snapshot.display_min, max: snapshot.display_max, gamma: snapshot.display_gamma ?? 1, inverted: snapshot.inverted === 1 }
    } else {
      display = storedDisplay(image, statsOf.get(image.id) ?? null)
    }
    if (display === null || display.gamma === 1) displayMissing.add(image.id) // provisional: kept below only when the image's statistics are missing too, or the numbers are
    if (display === null) displayMissing.add(`${image.id}:numbers`)
    // Prompt 342 (SU-5): this crop's own `Size unit` choice; ABSENT when it follows the figure's
    const mwUnitPosition = mwLabelCellsOf(cell, rawCells.filter((c) => c.row_id === cell.row_id)).map((c) => ownMwUnitPosition(c.style_json)).find((v) => v !== null)
    cells.push({
      cellId: cell.id,
      rowIndex: rowIndex.get(cell.row_id) ?? 0,
      columnStart: cell.column_start,
      annotation: { id: ann.id, name: ann.name, entryName: ann.entry_name, proteinName: ann.protein_name },
      antibody: antibodyOf(db, ann.id),
      duplicateOf: duplicateOfRecord(db, image.id), // Prompt 302 (DU-3)
      imageId: image.id,
      frame,
      frameHeightPx: cell.frame_height_px,
      orientation: snapshot ? (snapshot.orientation ?? 0) : image.orientation,
      display: display ?? UNKNOWN_DISPLAY,
      fromLockSnapshot: snapshot !== undefined,
      ...(mwUnitPosition ? { mwUnitPosition } : {})
    })
  }
  const ordered = orderPanels(cells, null)

  const images = new Map<string, PassportImageFacts>()
  const sources: StoredFigureFacts['sources'] = []
  const missingWords = new Set<string>()
  for (const cell of ordered) {
    if (images.has(cell.imageId)) continue
    const image = imageRows.get(cell.imageId) as ImageRow
    const present = resolveOriginalPathSync(projectRoot, image.id, image.content_hash) !== null // a name lookup in assets/originals: no byte is read
    const missingFacts: MissingFacts = {}
    let format: PixelFormat = (image.pixel_format ?? 'uchar') as PixelFormat
    let greyscale = image.pixel_format === 'ushort' || image.pixel_format === 'float'
    let stats: DisclosureStats | null = null
    if (present) {
      // the export reads these from the file; here they come from stored rows, or are not available
      const stored = statsOf.get(image.id) ?? null
      if (!isPixelFormat(image.pixel_format)) missingFacts.display = true
      else format = image.pixel_format
      if (stored) {
        const { samples, ...disclosure } = stored
        stats = disclosure
        const pixels = image.pixel_width * image.pixel_height
        if (samples === pixels) greyscale = true
        else if (samples === pixels * 3) greyscale = false
        else missingFacts.colour = true
      } else {
        missingFacts.colour = true
        if (displayMissing.has(image.id)) missingFacts.display = true // a linear window's full-range / clipping words need the statistics
        if (image.saturation_value !== null) missingFacts.saturation = true
      }
    }
    if (displayMissing.has(`${image.id}:numbers`)) missingFacts.display = true
    if (missingFacts.display) missingWords.add('display window')
    if (missingFacts.saturation) missingWords.add('detector saturation')
    if (missingFacts.colour) missingWords.add('greyscale or colour')
    const setName = imageSetName(db, image)
    const replacements = replacementsOf(db, image.id)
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
      quantificationRegions: quantRegionCount(db, image.id),
      stats,
      replacements,
      ...(Object.keys(missingFacts).length > 0 ? { missingFacts } : {})
    })
    sources.push({ imageId: image.id, originalFileName: baseName(image.original_filename), contentHash: image.content_hash, present, svg: isSvgSourced(image) })
  }
  const sampleKey = sampleKeyEntries(rows, rawCells) // FE-6: ABSENT when the figure has no key
  const mwUnitPosition = asMwUnitPosition(panel.mw_unit_position) // Prompt 335 (FU-5): ABSENT when the figure has no setting
  return { figure: { id: panel.id, name: figureName(db, panel.id, 'figure'), lockedAt: panel.locked_at, ...(mwUnitPosition ? { mwUnitPosition } : {}), ...(sampleKey.length > 0 ? { sampleKey } : {}) }, cells: ordered, images, sources, missing: [...missingWords] }
}

export interface StoredFigureText {
  legendText: string
  methodsText: string
  notAvailable: string[] // the parts that read NOT_AVAILABLE_TEXT (empty = the text is exactly what an export writes)
}

// The FP-6 legend paragraph and methods sentence of a figure, through the shared passport builder, from stored facts only. Null = no such figure.
export function storedFigureText(db: Database.Database, projectRoot: string, panelId: string, appVersion: string): StoredFigureText | null {
  const facts = collectStoredFacts(db, projectRoot, panelId)
  if (!facts) return null
  const json = buildPassport({
    passportId: 'legend-only',
    appVersion,
    exportedAt: localIsoWithOffset(new Date()),
    figure: { ...facts.figure, sourceChangedSinceLock: false },
    format: null,
    background: null,
    failedCropCells: 0,
    exportedFileName: null,
    layout: null,
    cells: facts.cells,
    images: facts.images,
    cropFacts: new Map(),
    sources: facts.sources.map(
      (s, i): Omit<PassportSource, 'panels'> => ({
        index: i + 1,
        imageId: s.imageId,
        originalFileName: s.originalFileName,
        status: s.present ? 'matches' : 'missing',
        statusNote: null,
        contentHash: s.contentHash,
        contentHashKind: s.svg ? 'svg-source' : 'file',
        channelIndex: null,
        file: null,
        companions: [],
        cropsPicture: null
      })
    )
  })
  return { legendText: json.legend.legendText, methodsText: json.legend.methodsText, notAvailable: facts.missing.map((m) => `${m}: ${NOT_AVAILABLE_TEXT}`) }
}
