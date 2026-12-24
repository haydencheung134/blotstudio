// §10.6.2 - the floating `chart` panel shape, main side: resolving a chart's numbers from the cached quantification results (live link),
// the lane fractions through a crop cell's frame, the Detach / Relink / Refresh / Align writes (each ONE undo step), and creating a chart.
// Rendering lives in the renderer; this file never draws.

import type Database from 'better-sqlite3'
import { isViewOnly } from '../viewOnly'
import { getQuantResults, listQuantRegions } from './quantificationRepository'
import { assertFigurePanelUnlocked } from './figurePanelRepository'
import { mutateMany } from './mutate'
import { insertPanelShape } from './panelShapeRepository'
import type { AnnotationGeometry } from '../../shared/annotationTypes'
import type { CropFrame } from '../../shared/figureCellFrame'
import {
  defaultChartSettings,
  defaultChartValue,
  parseChartSettings,
  snapshotFromResolved,
  barsFromSnapshot,
  type ChartBarData,
  type ChartCropCellOption,
  type ChartSettings,
  type ChartValueKind,
  type ResolvedChart
} from '../../shared/chartTypes'
import { availabilityOf, effectiveValueKind, valueOfRow } from '../../shared/quantChartValue'
import { laneAvailability, regionCentre, projectToCellFraction } from '../../shared/chartLanes'
import { DEFAULT_PANEL_SHAPE_STYLE, type PanelShapeRow } from '../../shared/panelShapeTypes'
import type { QuantResultRow } from '../../shared/quantificationTypes'
import { readShownCropCell } from './cropCellModel'

interface SourceImage {
  id: string
  name: string
  archived: boolean
  setId: string | null
  channelSlot: string | null
}

function sourceImage(db: Database.Database, imageId: string): SourceImage | null {
  const row = db
    .prepare('SELECT i.id AS id, f.name AS name, f.is_archived AS archived, i.image_set_id AS setId, i.channel_slot AS channelSlot FROM images i JOIN filesystem_items f ON f.id = i.id WHERE i.id = ?')
    .get(imageId) as { id: string; name: string; archived: number; setId: string | null; channelSlot: string | null } | undefined
  return row ? { id: row.id, name: row.name, archived: row.archived === 1, setId: row.setId, channelSlot: row.channelSlot } : null
}

// The loading-control channel's label for the y title ("Normalised to C2").
function controlLabelFor(db: Database.Database, setId: string | null): string | null {
  if (setId === null) return null
  const row = db
    .prepare(
      `SELECT i.channel_slot AS slot, f.name AS name FROM images i JOIN filesystem_items f ON f.id = i.id
       WHERE i.image_set_id = ? AND i.quant_is_control = 1 AND f.is_archived = 0`
    )
    .get(setId) as { slot: string | null; name: string } | undefined
  return row ? (row.slot ?? row.name) : null
}

interface CellLane {
  frame: CropFrame | null
  cellIsCrop: boolean
  cellImageId: string | null
}

function laneCell(db: Database.Database, cellId: string): CellLane | null {
  const cell = readShownCropCell(db, cellId) // Prompt 177 (CG-7): the lane follows the crop the cell shows
  if (!cell) return null
  let frame: CropFrame | null = null
  if (cell.crop_frame_json) {
    try {
      frame = JSON.parse(cell.crop_frame_json) as CropFrame
    } catch {
      frame = null
    }
  }
  const image = cell.crop_annotation_id
    ? (db.prepare('SELECT image_id FROM annotations WHERE id = ?').get(cell.crop_annotation_id) as { image_id: string } | undefined)?.image_id ?? null
    : null
  return { frame, cellIsCrop: cell.content_type === 'crop' && frame !== null, cellImageId: image }
}

export interface ResolveOptions {
  // Optional pre-fetched results (one getQuantResults per image per read).
  resultsCache?: Map<string, QuantResultRow[]>
}

async function resultsFor(db: Database.Database, projectRoot: string, imageId: string, options: ResolveOptions): Promise<QuantResultRow[]> {
  const cached = options.resultsCache?.get(imageId)
  if (cached) return cached
  const rows = await getQuantResults(db, projectRoot, imageId)
  options.resultsCache?.set(imageId, rows)
  return rows
}

const NO_LANE = { cellId: null, ok: false, reason: null } as const

// What a chart draws and shows right now. Pure reads (the snapshot cache write is done by the caller, see cacheLiveSnapshots).
export async function resolveChart(db: Database.Database, projectRoot: string, settings: ChartSettings, options: ResolveOptions = {}): Promise<ResolvedChart> {
  const snapshotBars: ChartBarData[] = settings.snapshot ? barsFromSnapshot(settings.snapshot) : []
  const snapshotKind: ChartValueKind = settings.snapshot?.valueKind ?? settings.value
  const snapshotControl = settings.snapshot?.controlLabel ?? null
  const frozen = (state: ResolvedChart['state'], notice: string | null, reason: string | null, name: string | null): ResolvedChart => ({
    state,
    notice,
    valueKind: snapshotKind,
    controlLabel: snapshotControl,
    bars: snapshotBars,
    lane: { cellId: settings.alignCellId, ok: false, reason },
    normalisedAvailable: false,
    hasBackground: true,
    sourceName: name
  })

  if (settings.sourceImageId === null) return frozen('detached', null, 'The chart is detached from its source.', null)
  const image = sourceImage(db, settings.sourceImageId)
  if (!image) return frozen('sourceChanged', 'Source changed', 'The source image no longer exists.', null)
  if (image.archived) return frozen('sourceChanged', 'Source changed', 'The source image is in the Recycle Bin.', image.name)

  const rows = await resultsFor(db, projectRoot, image.id, options)
  const signals = rows.filter((r) => r.role === 'signal')
  const avail = availabilityOf(rows)
  const normalisedAvailable = avail.normalisedAvailable
  if (settings.regionIds !== 'all') {
    const wanted = settings.regionIds
    if (wanted.length > 0 && wanted.some((id) => !signals.some((r) => r.regionId === id))) {
      return { ...frozen('sourceChanged', 'Source changed', 'Some of the chart’s regions no longer exist.', image.name), normalisedAvailable }
    }
  }
  const plotted = settings.regionIds === 'all' ? signals : signals.filter((r) => (settings.regionIds as string[]).includes(r.regionId))
  // §8.9.15 - the shared resolver: Raw integrated is plotted as asked, and is the fallback when the source has no Background (a Normalised chart
  // without a loading control still falls back to Background Subtracted, as before).
  const kind: ChartValueKind = effectiveValueKind(settings.value, avail)
  const controlLabel = normalisedAvailable ? controlLabelFor(db, image.setId) : null

  // Lane fractions through the chosen crop cell's frame.
  let lane: ResolvedChart['lane'] = { ...NO_LANE }
  let fractions = new Map<string, number | null>()
  if (settings.alignCellId !== null) {
    const cell = laneCell(db, settings.alignCellId)
    if (!cell) {
      lane = { cellId: settings.alignCellId, ok: false, reason: 'The aligned cell no longer exists.' }
    } else {
      const availability = laneAvailability({ cellIsCrop: cell.cellIsCrop, cellImageId: cell.cellImageId, sourceImageId: image.id, frame: cell.frame })
      if (availability.ok && cell.frame) {
        lane = { cellId: settings.alignCellId, ok: true, reason: null }
        for (const region of listQuantRegions(db, image.id)) {
          try {
            const centre = regionCentre(region.tool, JSON.parse(region.geometry_json) as AnnotationGeometry)
            fractions.set(region.id, projectToCellFraction(centre, cell.frame))
          } catch {
            fractions.set(region.id, null)
          }
        }
      } else {
        lane = { cellId: settings.alignCellId, ok: false, reason: availability.ok ? null : availability.reason }
      }
    }
  }
  if (!lane.ok) fractions = new Map()

  const bars: ChartBarData[] = plotted.map((row) => ({
    regionId: row.regionId,
    label: row.entryLabel,
    value: valueOfRow(row, kind, avail),
    // colour = the row's position in the full results table, exactly the Quantify plots' keying
    colourIndex: rows.findIndex((r) => r.regionId === row.regionId),
    laneU: fractions.get(row.regionId) ?? null,
    group: row.groupName ?? null // Prompt 305 (RS-4): the entry's replicate group, for `Show: Groups`
  }))
  return { state: 'live', notice: null, valueKind: kind, controlLabel, bars, lane, normalisedAvailable, hasBackground: avail.hasBackground, sourceName: image.name }
}

// Attaches `resolvedChart` to every chart row of a panel read. Never throws: a failure leaves the row without a resolution (the renderer
// then draws the stored snapshot, or the Unavailable placeholder).
export async function attachResolvedCharts<T extends { shapes: Array<PanelShapeRow & { resolvedChart?: ResolvedChart | null }> }>(db: Database.Database, projectRoot: string, contents: T): Promise<T> {
  const charts = contents.shapes.filter((s) => s.shape_type === 'chart')
  if (charts.length === 0) return contents
  const options: ResolveOptions = { resultsCache: new Map() }
  for (const shape of charts) {
    const settings = parseChartSettings(shape.style_json)
    if (!settings) {
      shape.resolvedChart = null
      continue
    }
    try {
      const resolved = await resolveChart(db, projectRoot, settings, options)
      shape.resolvedChart = resolved
      cacheLiveSnapshot(db, shape, settings, resolved)
    } catch (error) {
      console.error('Could not resolve a chart:', error)
      shape.resolvedChart = null
    }
  }
  return contents
}

// "Keeps the last drawn values": a live chart stores what it last drew (`chart.snapshot`) so that if its source later vanishes it still has
// numbers. [design decision - same reasoning as getQuantResults' own lazy cache] this is a CACHE refresh triggered by reading, not a user
// action, so it is deliberately NOT routed through mutate(): doing so would insert a phantom undo step after whatever the user last did.
// It touches no history and no geometry; every user-driven chart write (create / settings / Detach / Relink / Align) goes through mutate.
function cacheLiveSnapshot(db: Database.Database, shape: PanelShapeRow, settings: ChartSettings, resolved: ResolvedChart): void {
  if (resolved.state !== 'live' || isViewOnly()) return // Prompt 167: never written in a review package
  const next = snapshotFromResolved(resolved)
  if (JSON.stringify(settings.snapshot ?? null) === JSON.stringify(next)) return
  db.prepare('UPDATE panel_shapes SET style_json = json_patch(style_json, ?) WHERE id = ?').run(JSON.stringify({ chart: { snapshot: next } }), shape.id)
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Pickers

export interface ChartSourceOption {
  imageId: string
  name: string
  signalCount: number
  normalisedAvailable: boolean
  defaultValue: ChartValueKind
}

// Every live image that has at least one Signal region (the sources a chart can be linked to).
export function listChartSources(db: Database.Database): ChartSourceOption[] {
  const rows = db
    .prepare(
      `SELECT q.image_id AS imageId, f.name AS name, COUNT(*) AS signalCount
       FROM quantification_regions q JOIN filesystem_items f ON f.id = q.image_id
       WHERE q.role = 'signal' AND f.is_archived = 0
       GROUP BY q.image_id ORDER BY f.name COLLATE NOCASE`
    )
    .all() as Array<{ imageId: string; name: string; signalCount: number }>
  return rows.map((r) => {
    const set = (db.prepare('SELECT image_set_id AS setId FROM images WHERE id = ?').get(r.imageId) as { setId: string | null } | undefined)?.setId ?? null
    const normalisedAvailable = controlLabelFor(db, set) !== null
    const hasBackground = (db.prepare("SELECT COUNT(*) AS n FROM quantification_regions WHERE image_id = ? AND role = 'background'").get(r.imageId) as { n: number }).n > 0
    return { imageId: r.imageId, name: r.name, signalCount: r.signalCount, normalisedAvailable, defaultValue: defaultChartValue(normalisedAvailable, hasBackground) }
  })
}

export function describeChartSource(db: Database.Database, imageId: string): ChartSourceOption | null {
  return listChartSources(db).find((s) => s.imageId === imageId) ?? null
}

// The figure's crop cells, each with whether it can be used for lane alignment with the chart's source image.
export function listChartCropCells(db: Database.Database, panelId: string, sourceImageId: string | null): ChartCropCellOption[] {
  const rows = db
    .prepare(
      `SELECT c.id AS id, r.row_order AS rowOrder, c.column_start AS col
       FROM figure_cells c JOIN figure_rows r ON r.id = c.row_id
       WHERE r.panel_id = ? AND c.content_type = 'crop' ORDER BY r.row_order, c.column_start`
    )
    .all(panelId) as Array<{ id: string; rowOrder: number; col: number }>
  return rows.map((r) => {
    const cell = laneCell(db, r.id)
    const availability = cell ? laneAvailability({ cellIsCrop: cell.cellIsCrop, cellImageId: cell.cellImageId, sourceImageId, frame: cell.frame }) : ({ ok: false, reason: 'That cell has no crop.' } as const)
    return { cellId: r.id, label: `Row ${r.rowOrder + 1}, lane ${r.col + 1}`, ok: availability.ok, reason: availability.ok ? null : availability.reason }
  })
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Writes (each one undo step)

export interface CreateChartInput {
  panelId: string
  sourceImageId: string
  x: number
  y: number
  width: number
  height: number
  fontSize: number
  // The figure's border defaults for the axis / tick lines.
  borderColor: string
  borderThickness: number
  textColor: string
  fontFamily: string
}

// The style_json of a new live-linked chart (settings + the snapshot of what it draws now). Shared by every way a chart is created: a lone shape,
// a new bottom row (§8.9.15 Add to figure) and a whole new chart figure (Save as new figure, `textInCells`).
export async function buildChartStyleJson(
  db: Database.Database,
  projectRoot: string,
  input: Omit<CreateChartInput, 'panelId' | 'x' | 'y' | 'width' | 'height'>,
  overrides: Partial<ChartSettings> = {}
): Promise<string> {
  const source = describeChartSource(db, input.sourceImageId)
  if (!source) throw new Error('That image has no quantification regions to chart.')
  const settings: ChartSettings = { ...defaultChartSettings(input.fontSize), sourceImageId: input.sourceImageId, value: source.defaultValue, ...overrides }
  const resolved = await resolveChart(db, projectRoot, settings)
  settings.snapshot = snapshotFromResolved(resolved)
  return JSON.stringify({
    ...DEFAULT_PANEL_SHAPE_STYLE,
    borderColor: input.borderColor,
    borderThickness: input.borderThickness,
    textColor: input.textColor,
    textFontFamily: input.fontFamily,
    textFontSize: input.fontSize,
    chart: settings
  })
}

export async function createChartShape(db: Database.Database, projectRoot: string, input: CreateChartInput): Promise<{ id: string }> {
  const styleJson = await buildChartStyleJson(db, projectRoot, input)
  return insertPanelShape(db, { panelId: input.panelId, shapeType: 'chart', x: input.x, y: input.y, width: input.width, height: input.height, rotationDeg: 0, styleJson })
}

interface ChartRow {
  id: string
  panel_id: string
  style_json: string
}

function chartRow(db: Database.Database, shapeId: string): { row: ChartRow; settings: ChartSettings } {
  const row = db.prepare("SELECT id, panel_id, style_json FROM panel_shapes WHERE id = ? AND shape_type = 'chart'").get(shapeId) as ChartRow | undefined
  if (!row) throw new Error('That chart no longer exists.')
  const settings = parseChartSettings(row.style_json)
  if (!settings) throw new Error('That chart has no usable settings.')
  return { row, settings }
}

function patchChart(db: Database.Database, row: ChartRow, chartPatch: Record<string, unknown>, geometry?: { x: number; y: number; width: number; height: number }): void {
  assertFigurePanelUnlocked(db, row.panel_id)
  const patch = JSON.stringify({ chart: chartPatch })
  mutateMany(
    db,
    [
      {
        tableName: 'panel_shapes',
        entityId: row.id,
        updateFn: () => {
          db.prepare('UPDATE panel_shapes SET style_json = json_patch(style_json, ?) WHERE id = ?').run(patch, row.id)
          if (geometry) db.prepare('UPDATE panel_shapes SET x = ?, y = ?, width = ?, height = ? WHERE id = ?').run(geometry.x, geometry.y, geometry.width, geometry.height, row.id)
        }
      }
    ],
    { touchFigureIds: [row.panel_id] }
  )
}

// Detach: freeze a copy of the CURRENT numbers and remove the link.
export async function detachChart(db: Database.Database, projectRoot: string, shapeId: string): Promise<void> {
  const { row, settings } = chartRow(db, shapeId)
  const resolved = await resolveChart(db, projectRoot, settings)
  patchChart(db, row, { sourceImageId: null, alignCellId: null, snapshot: snapshotFromResolved(resolved) })
}

// Relink: pick a (new) source; regions reset to 'all' and any lane alignment is dropped (it belonged to the old source).
export async function relinkChart(db: Database.Database, projectRoot: string, shapeId: string, sourceImageId: string): Promise<void> {
  const { row, settings } = chartRow(db, shapeId)
  const source = describeChartSource(db, sourceImageId)
  if (!source) throw new Error('That image has no quantification regions to chart.')
  const next: ChartSettings = { ...settings, sourceImageId, regionIds: 'all', alignCellId: null }
  const value: ChartValueKind = next.value === 'normalised' && !source.normalisedAvailable ? 'bs' : next.value
  const resolved = await resolveChart(db, projectRoot, { ...next, value })
  patchChart(db, row, { sourceImageId, regionIds: 'all', value, alignCellId: null, snapshot: snapshotFromResolved(resolved) })
}

// Refresh: re-read the source in place - forget a vanished region list (back to all regions) and store what is drawn now.
export async function refreshChart(db: Database.Database, projectRoot: string, shapeId: string): Promise<void> {
  const { row, settings } = chartRow(db, shapeId)
  if (settings.sourceImageId === null) throw new Error('This chart is detached - relink it to a source first.')
  const next: ChartSettings = { ...settings, regionIds: 'all' }
  const resolved = await resolveChart(db, projectRoot, next)
  if (resolved.state !== 'live') throw new Error('The chart’s source is still unavailable.')
  patchChart(db, row, { regionIds: 'all', snapshot: snapshotFromResolved(resolved) })
}

// Align to a crop cell (or off with null). `geometry` repositions the chart over the cell's columns in the SAME undo step.
export function alignChartToCell(db: Database.Database, shapeId: string, cellId: string | null, geometry?: { x: number; y: number; width: number; height: number }): void {
  const { row, settings } = chartRow(db, shapeId)
  if (cellId !== null) {
    const cell = laneCell(db, cellId)
    const availability = cell ? laneAvailability({ cellIsCrop: cell.cellIsCrop, cellImageId: cell.cellImageId, sourceImageId: settings.sourceImageId, frame: cell.frame }) : ({ ok: false, reason: 'That cell no longer exists.' } as const)
    if (!availability.ok) throw new Error(availability.reason)
  }
  patchChart(db, row, { alignCellId: cellId }, cellId !== null ? geometry : undefined)
}
