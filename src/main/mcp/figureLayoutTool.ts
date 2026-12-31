// Prompt 263 (spec Rev 323 FL-1, FL-2) - a figure AS DATA for the assistant (`get_figure_layout`, text only, like get_item) and the read model the panel zoom of
// view_figure shares with it. Everything comes from stored rows (read-only SELECTs) and the app's own pure layout code (computeLayout, deriveCropCells: a crop cell
// shows its crop exactly as every reader of a figure gets it). Nothing is guessed: a fact the app does not store reads `not stored`.
//   - the grid: rows, columns, column widths, row heights (computeLayout without a text measurer: text rows are approximate), merged ranges;
//   - every cell in grid order: crop panel (crop, entry / protein, source image, display as drawn, MW marks as kDa + height fraction, stored lanes, label cells),
//     text (userText, font size, bold, alignment), bound labels, empty; per-cell borders, bracket ticks and cell shapes;
//   - brackets (cell line shapes and bracket ticks) with the cells they span, floating shapes and charts with the cells they lie over;
//   - lock state, title, the newest passport id in the library (`<library>/passports/*/passport.json`, read only).
import fs from 'node:fs'
import path from 'node:path'
import type Database from 'better-sqlite3'
import { deriveCropCells } from '../db/cropCellDerive'
import { GROUP_UNIT_SQL, GROUP_VALUE_SQL } from '../db/mwGroupValueSql'
import type { MwUnit } from '../../shared/mwUnits'
import { cellPixelRect, computeLayout, isLayoutVisible, widthForCell, type FigureLayout } from '../../shared/figureLayout'
import { parseCellStyle } from '../../shared/figureCellStyle'
import { frameAngle, frameToRectangleGeometry, type CropFrame } from '../../shared/figureCellFrame'
import { polygonCornersFor } from '../../shared/cropGeometry'
import { decodeOrientation } from '../../shared/imageOrientation'
import { tryParseBoundAnnotationJson } from '../../shared/boundAnnotationCell'
import { LINE_CELL_SHAPE_TYPES } from '../../shared/cellLineShapes'
import type { AnnotationGeometry, AnnotationTool, Point } from '../../shared/annotationTypes'
import type { CellGroupRow, FigureCellRow, FigureCropLockSnapshot, FigurePanelRow, FigureRowRow } from '../../shared/figurePanelTypes'
import type { PanelShapeRow } from '../../shared/panelShapeTypes'
import { LibraryIndex, type FsRow } from './libraryIndex'
import { badArgs, notFound, optionalString, type Args, type Body, type ToolDefinition } from './args'
import { decodeCursor, describeTool, encodeCursor, PAGE_SIZE, userText } from './result'
import type { OpenLibrary } from './gate'

export const NOT_STORED = 'not stored'

export const FIGURE_LAYOUT_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: 'get_figure_layout',
    description: describeTool(
      `BlotStudio (read only): one figure AS DATA, so its lanes, labels and marks need not be read from pixels. figure: title, template or not, locked or not (lockedAt), the newest passport id saved in the library (or "not stored"). units says how to read every number. grid: row and column counts, column widths and row heights in figure px (the figure's own units at 1 x; text rows are approximate), spacing, merged ranges. cells, in grid order (row by row, left to right; a merged range is one cell): row, column, rowSpan, columnSpan (1-based), rectPx {x, y, width, height} in figure px, and kind: "crop" (a blot panel: panelRef such as "R2C3" for view_figure's panel, cropId, entryName, proteinName, sourceImage, the display as drawn (orientation of the source: quarter turns clockwise after an optional mirror; frame rotation in degrees; Min / Max / Gamma / Invert and whether they come from the lock), mwMarks: value (valueKda, in the mark's unit: kDa, bp or nt; in bp when the unit is kb), unit and heightFraction (0 = top edge of the panel, 1 = bottom edge), lanes: the quantification lanes of the source that lie inside the panel (entry number, centreFraction 0 = left edge, 1 = right edge) or "not stored", labelCells: the text cells directly above and below the panel's columns), "text" (text as userText, fontSizePx, bold, italic, alignment, angleDeg), "label" (a cell bound to a crop: its protein name or its MW labels), "empty". Each cell may list borders (edge, length %, dashed, colour, thickness px, tick px), bracketTicksPx and shape. brackets: every bracket / brace shape and bracket tick with the cells it spans. shapes: floating rectangles, ovals, lines, arrows and text boxes (box in figure px, rotation, the cells they lie over). charts: chartId and the cells it lies over; its numbers come from get_chart_data. Fields the app does not store read "not stored". Lists come in pages of ${PAGE_SIZE}: pass nextCursor back as cursor.`
    ),
    inputSchema: {
      type: 'object',
      properties: {
        figureId: { type: 'string', description: 'id of a figure from an earlier result' },
        cursor: { type: 'string', description: 'nextCursor of the previous page' }
      },
      required: ['figureId'],
      additionalProperties: false
    }
  }
]

// ---------------------------------------------------------------- the read model (shared with view_figure's panel zoom)
export interface FigureModel {
  item: FsRow
  panel: FigurePanelRow
  rows: FigureRowRow[]
  cells: FigureCellRow[] // as shown (crop cells derived from their crops), layout-visible only, grid order
  groups: CellGroupRow[]
  shapes: PanelShapeRow[]
  layout: FigureLayout
  rowIndex: Map<string, number>
  snapshots: Record<string, FigureCropLockSnapshot>
}

function lockSnapshotsOf(panel: FigurePanelRow): Record<string, FigureCropLockSnapshot> {
  if (panel.locked_at === null || panel.lock_snapshot_json === null) return {}
  try {
    return JSON.parse(panel.lock_snapshot_json) as Record<string, FigureCropLockSnapshot>
  } catch {
    return {}
  }
}

export function readFigureModel(lib: OpenLibrary, figureId: string): FigureModel {
  const index = new LibraryIndex(lib.db)
  const item = index.liveOfType(figureId, ['figurePanel', 'figurePanelTemplate'])
  if (!item) throw notFound('figure')
  const db = lib.db
  const panel = db.prepare('SELECT * FROM figure_panels WHERE id = ?').get(figureId) as FigurePanelRow | undefined
  if (!panel) throw notFound('figure')
  const rows = db.prepare('SELECT * FROM figure_rows WHERE panel_id = ? ORDER BY row_order, id').all(figureId) as FigureRowRow[]
  const raw = db.prepare('SELECT c.* FROM figure_cells c JOIN figure_rows r ON r.id = c.row_id WHERE r.panel_id = ?').all(figureId) as FigureCellRow[]
  const shown = deriveCropCells(db, panel, raw)
  const groups = db.prepare('SELECT * FROM cell_groups WHERE panel_id = ?').all(figureId) as CellGroupRow[]
  const groupsById = new Map(groups.map((g) => [g.id, g]))
  const shapes = db.prepare('SELECT * FROM panel_shapes WHERE panel_id = ? ORDER BY created_at, id').all(figureId) as PanelShapeRow[]
  const rowIndex = new Map(rows.map((r, i) => [r.id, i]))
  const cellsByRow = new Map<string, FigureCellRow[]>()
  for (const r of rows) cellsByRow.set(r.id, [])
  for (const c of shown) cellsByRow.get(c.row_id)?.push(c)
  const layout = computeLayout(panel, rows, cellsByRow, groupsById)
  const cells = shown
    .filter((c) => rowIndex.has(c.row_id) && isLayoutVisible(c, groupsById))
    .sort((a, b) => rowIndex.get(a.row_id)! - rowIndex.get(b.row_id)! || a.column_start - b.column_start)
  return { item, panel, rows, cells, groups, shapes, layout, rowIndex, snapshots: lockSnapshotsOf(panel) }
}

const round = (v: number, digits = 2): number => Number(v.toFixed(digits))

export function panelRefOf(model: FigureModel, cell: FigureCellRow): string {
  return `R${model.rowIndex.get(cell.row_id)! + 1}C${cell.column_start + 1}`
}

function positionOf(model: FigureModel, cell: FigureCellRow): Body {
  return { row: model.rowIndex.get(cell.row_id)! + 1, column: cell.column_start + 1, rowSpan: cell.row_span, columnSpan: cell.column_span }
}

function rectOf(model: FigureModel, cell: FigureCellRow): Body {
  const r = cellPixelRect(cell, model.layout, model.rowIndex.get(cell.row_id)!)
  return { x: round(r.x), y: round(r.y), width: round(r.width), height: round(r.height) }
}

// a crop cell's panel as drawn: its frame (the lock snapshot's in a locked figure), the source thickness it shows, and the rectangle that frame covers on the source
export interface PanelGeometry {
  frame: CropFrame
  cellWidthPx: number
  frameHeightPx: number
  corners: Point[] // top-left, top-right, bottom-right, bottom-left on the source (image pixels at the orientation drawn)
  lengthPx: number // source px along the panel's width
  thicknessPx: number // source px along the panel's height
  fromLock: boolean
}

export function panelGeometry(model: FigureModel, cell: FigureCellRow): PanelGeometry | null {
  const snapshot = model.snapshots[cell.id]
  const frameJson = snapshot?.crop_frame_json ?? cell.crop_frame_json
  if (frameJson === null || cell.frame_height_px === null) return null
  let frame: CropFrame
  try {
    frame = JSON.parse(frameJson) as CropFrame
  } catch {
    return null
  }
  const cellWidthPx = widthForCell(cell, model.layout.columnWidths, model.layout.columnGaps ?? model.layout.columnSpacing)
  const frameHeightPx = cell.frame_height_px
  const geometry = frameToRectangleGeometry(frame, frameHeightPx, cellWidthPx)
  if (!(geometry.width > 0) || !(geometry.height > 0)) return null
  return { frame, cellWidthPx, frameHeightPx, corners: polygonCornersFor('rectangle', geometry), lengthPx: geometry.width, thicknessPx: geometry.height, fromLock: snapshot !== undefined }
}

// where a source point falls on the panel: fractions across (0 left .. 1 right) and down (0 top .. 1 bottom)
export function panelFractions(g: PanelGeometry, p: Point): { across: number; down: number } {
  const [tl, tr, , bl] = g.corners
  const eu = { x: tr.x - tl.x, y: tr.y - tl.y }
  const ev = { x: bl.x - tl.x, y: bl.y - tl.y }
  const lu2 = eu.x * eu.x + eu.y * eu.y || 1
  const lv2 = ev.x * ev.x + ev.y * ev.y || 1
  const rx = p.x - tl.x
  const ry = p.y - tl.y
  return { across: (rx * eu.x + ry * eu.y) / lu2, down: (rx * ev.x + ry * ev.y) / lv2 }
}

export interface PanelMark {
  markId: string
  valueKda: number | null
  unit: MwUnit
  heightFraction: number
  withinPanel: boolean
}

export function panelMarks(db: Database.Database, cropId: string, g: PanelGeometry): PanelMark[] {
  const marks = db
    .prepare(`SELECT m.id, m.position_x AS x, m.position_y AS y, ${GROUP_VALUE_SQL} AS kda, ${GROUP_UNIT_SQL} AS unit FROM mw_mark_crops mc JOIN mw_marks m ON m.id = mc.mw_mark_id WHERE mc.annotation_id = ?`)
    .all(cropId) as Array<{ id: string; x: number; y: number; kda: number | null; unit: MwUnit }>
  return marks
    .map((m) => {
      const f = panelFractions(g, { x: m.x, y: m.y })
      return { markId: m.id, valueKda: m.kda, unit: m.unit, heightFraction: round(f.down, 4), withinPanel: f.down >= 0 && f.down <= 1 }
    })
    .sort((a, b) => a.heightFraction - b.heightFraction)
}

export interface PanelLane {
  number: number | null
  regionId: string
  centreFraction: number
  fromFraction: number
  toFraction: number
}

// the Signal regions of the source whose centre lies inside the panel (the stored lanes); none = `not stored`
export function panelLanes(db: Database.Database, imageId: string, g: PanelGeometry): PanelLane[] {
  const regions = db
    .prepare("SELECT id, tool, geometry_json AS geometry, entry_number AS entry FROM quantification_regions WHERE image_id = ? AND role = 'signal' ORDER BY (entry_number IS NULL), entry_number, created_at")
    .all(imageId) as Array<{ id: string; tool: AnnotationTool; geometry: string; entry: number | null }>
  const out: PanelLane[] = []
  for (const r of regions) {
    let corners: Point[]
    try {
      corners = polygonCornersFor(r.tool, JSON.parse(r.geometry) as AnnotationGeometry)
    } catch {
      continue
    }
    const centre = { x: corners.reduce((s, p) => s + p.x, 0) / corners.length, y: corners.reduce((s, p) => s + p.y, 0) / corners.length }
    const c = panelFractions(g, centre)
    if (c.across < 0 || c.across > 1 || c.down < 0 || c.down > 1) continue
    const across = corners.map((p) => panelFractions(g, p).across)
    out.push({ number: r.entry, regionId: r.id, centreFraction: round(c.across, 4), fromFraction: round(Math.max(0, Math.min(...across)), 4), toFraction: round(Math.min(1, Math.max(...across)), 4) })
  }
  return out.sort((a, b) => a.centreFraction - b.centreFraction)
}

export interface PanelDisplay {
  orientation: number
  min: number | null
  max: number | null
  gamma: number
  inverted: boolean
  fromLock: boolean
}

export function panelDisplay(model: FigureModel, cell: FigureCellRow, image: { orientation: number; display_min: number | null; display_max: number | null; display_gamma: number | null; inverted: number }): PanelDisplay {
  const s = model.snapshots[cell.id]
  if (s && s.display_min !== undefined && s.display_max !== undefined) return { orientation: s.orientation ?? 0, min: s.display_min, max: s.display_max, gamma: s.display_gamma ?? 1, inverted: s.inverted === 1, fromLock: true }
  return { orientation: s ? (s.orientation ?? 0) : image.orientation, min: image.display_min, max: image.display_max, gamma: image.display_gamma ?? 1, inverted: image.inverted === 1, fromLock: false }
}

export function displayBody(d: PanelDisplay, frame: CropFrame): Body {
  const o = decodeOrientation(d.orientation)
  return {
    sourceOrientation: { mirroredHorizontally: o.mirror === 1, quarterTurnsClockwise: o.quarterTurns, note: 'the stored image is mirrored first (if mirrored), then turned' },
    frameRotationDeg: round((frameAngle(frame) * 180) / Math.PI, 3),
    min: d.min ?? 'the full data range (no Min / Max stored)',
    max: d.max ?? 'the full data range (no Min / Max stored)',
    gamma: d.gamma,
    inverted: d.inverted,
    from: d.fromLock ? 'the lock (the figure is locked and shows the display it had then)' : "the source image's display settings"
  }
}

// a crop cell's figure facts: null when it shows no crop
export function findPanelCell(model: FigureModel, ref: string): FigureCellRow | null {
  const m = ref.trim().match(/^R(\d+)C(\d+)$/i)
  const crops = model.cells.filter((c) => c.content_type === 'crop' && c.crop_annotation_id !== null)
  if (m) {
    const row = Number(m[1]) - 1
    const column = Number(m[2]) - 1
    return crops.find((c) => model.rowIndex.get(c.row_id) === row && c.column_start <= column && column < c.column_start + c.column_span) ?? null
  }
  return crops.find((c) => c.crop_annotation_id === ref) ?? null
}

// ---------------------------------------------------------------- get_figure_layout
function bordersOf(style: ReturnType<typeof parseCellStyle>): Body[] {
  const out: Body[] = []
  for (const edge of ['top', 'right', 'bottom', 'left'] as const) {
    const e = style.borders[edge]
    if (!(e.lengthPct > 0) && !e.tick) continue
    out.push({ edge, lengthPercent: e.lengthPct, dashed: e.dashed, colour: e.color, thicknessPx: e.thickness, ...(e.tick ? { tickPx: e.tick.lengthPx } : {}) })
  }
  return out
}

function spanOf(model: FigureModel, cell: FigureCellRow): Body {
  const row = model.rowIndex.get(cell.row_id)! + 1
  return { fromRow: row, toRow: row + cell.row_span - 1, fromColumn: cell.column_start + 1, toColumn: cell.column_start + cell.column_span }
}

function cellsUnder(model: FigureModel, box: { x: number; y: number; width: number; height: number }): Body[] {
  const x0 = Math.min(box.x, box.x + box.width)
  const x1 = Math.max(box.x, box.x + box.width)
  const y0 = Math.min(box.y, box.y + box.height)
  const y1 = Math.max(box.y, box.y + box.height)
  const out: Body[] = []
  for (const cell of model.cells) {
    const r = cellPixelRect(cell, model.layout, model.rowIndex.get(cell.row_id)!)
    if (r.x < x1 && r.x + r.width > x0 && r.y < y1 && r.y + r.height > y0) out.push({ row: model.rowIndex.get(cell.row_id)! + 1, column: cell.column_start + 1 })
  }
  return out
}

function newestPassport(root: string, figureId: string): Body | string {
  const dir = path.join(root, 'passports')
  let entries: string[]
  try {
    entries = fs.readdirSync(dir).filter((e) => !e.startsWith('.'))
  } catch {
    return NOT_STORED
  }
  let best: { id: string; at: string; t: number } | null = null
  for (const entry of entries) {
    try {
      const json = JSON.parse(fs.readFileSync(path.join(dir, entry, 'passport.json'), 'utf8')) as { passportId?: unknown; exportedAt?: unknown; figure?: { id?: unknown } }
      if (json?.figure?.id !== figureId || typeof json.passportId !== 'string' || typeof json.exportedAt !== 'string') continue
      const t = Date.parse(json.exportedAt)
      if (Number.isFinite(t) && (!best || t > best.t)) best = { id: json.passportId, at: json.exportedAt, t }
    } catch {
      // not a passport folder
    }
  }
  return best ? { passportId: best.id, exportedAt: best.at } : NOT_STORED
}

type CropRow = { id: string; imageId: string; name: string; entryName: string; proteinName: string }
type ImageFacts = { orientation: number; display_min: number | null; display_max: number | null; display_gamma: number | null; inverted: number }

function labelCellsAround(model: FigureModel, cell: FigureCellRow, textOf: (c: FigureCellRow) => Body | null): Body {
  const top = model.rowIndex.get(cell.row_id)!
  const bottom = top + cell.row_span - 1
  const c0 = cell.column_start
  const c1 = cell.column_start + cell.column_span
  const near = (rowIdx: number): Body[] =>
    model.cells
      .filter((c) => model.rowIndex.get(c.row_id) === rowIdx && c.content_type === 'text' && c.column_start >= c0 && c.column_start + c.column_span <= c1)
      .map((c) => ({ column: c.column_start + 1, columnSpan: c.column_span, ...(textOf(c) ?? {}) }))
      .filter((c) => 'text' in c)
  // the row directly above a vertical span's top row, and the row directly below its last row
  return { above: top > 0 ? near(top - 1) : [], below: bottom + 1 < model.rows.length ? near(bottom + 1) : [] }
}

function cellBody(lib: OpenLibrary, model: FigureModel, cell: FigureCellRow, panelNumber: Map<string, number>): Body {
  const base: Body = { ...positionOf(model, cell), rectPx: rectOf(model, cell) }
  const style = parseCellStyle(cell.style_json)
  const borders = bordersOf(style)
  const decorations: Body = {
    ...(borders.length ? { borders } : {}),
    ...(cell.bracket_value !== null && cell.bracket_value !== 0 ? { bracketTicksPx: { lengthPx: Math.abs(cell.bracket_value), pointing: cell.bracket_value > 0 ? 'into the cell' : 'out of the cell' } } : {}),
    ...(cell.cell_shape_type ? { shape: { type: cell.cell_shape_type, colour: cell.cell_shape_color } } : {})
  }
  const cropOf = lib.db.prepare('SELECT id, image_id AS imageId, name, entry_name AS entryName, protein_name AS proteinName FROM annotations WHERE id = ?')
  const textOf = (c: FigureCellRow): Body | null => {
    if (c.text_value === null || c.text_value === '') return null
    const bound = tryParseBoundAnnotationJson(c.text_value)
    if (!bound) return { text: userText(c.text_value) }
    const crop = cropOf.get(bound.annotationId) as CropRow | undefined
    if (bound.sideRelativeToImage === 'left') return { text: crop ? userText(crop.proteinName || crop.entryName) : null, shows: 'the protein name of a crop', cropId: bound.annotationId }
    return { shows: 'the MW labels of a crop', cropId: bound.annotationId }
  }
  if (cell.content_type === 'crop' && cell.crop_annotation_id !== null) {
    const crop = cropOf.get(cell.crop_annotation_id) as CropRow | undefined
    const g = panelGeometry(model, cell)
    if (!crop || !g) return { ...base, kind: 'crop', cropId: cell.crop_annotation_id, note: 'This cell has no crop to show (the crop or its frame is missing).', ...decorations }
    const image = lib.db.prepare('SELECT f.name AS name, i.orientation, i.display_min, i.display_max, i.display_gamma, i.inverted FROM images i JOIN filesystem_items f ON f.id = i.id WHERE i.id = ?').get(crop.imageId) as
      | (ImageFacts & { name: string })
      | undefined
    const lanes = panelLanes(lib.db, crop.imageId, g)
    return {
      ...base,
      kind: 'crop',
      panelRef: panelRefOf(model, cell),
      panelNumber: panelNumber.get(cell.id),
      cropId: crop.id,
      name: userText(crop.name),
      entryName: userText(crop.entryName),
      proteinName: userText(crop.proteinName || crop.entryName),
      sourceImage: { id: crop.imageId, name: image ? userText(image.name) : null },
      frameOnSource: { lengthPx: round(g.lengthPx), thicknessPx: round(g.thicknessPx), figurePxPerSourcePx: round(g.cellWidthPx / g.lengthPx, 4), from: g.fromLock ? 'the lock' : 'the crop' },
      display: image ? displayBody(panelDisplay(model, cell, image), g.frame) : NOT_STORED,
      mwMarks: panelMarks(lib.db, crop.id, g),
      laneCount: lanes.length > 0 ? lanes.length : NOT_STORED,
      lanes: lanes.length > 0 ? { source: 'the quantification lanes (Signal regions) of the source image that lie inside this panel', lanes } : NOT_STORED,
      labelCells: labelCellsAround(model, cell, textOf),
      ...decorations
    }
  }
  if (cell.content_type === 'text' && cell.text_value !== null && cell.text_value !== '') {
    const t = textOf(cell)!
    const kind = 'shows' in t ? 'label' : 'text'
    return {
      ...base,
      kind,
      ...t,
      fontSizePx: style.fontSize,
      fontFamily: style.fontFamily,
      bold: style.fontWeight === 'bold',
      italic: style.fontStyle === 'italic',
      alignment: { horizontal: style.textAlign, vertical: style.verticalAlign },
      angleDeg: style.angle,
      colour: style.color,
      ...decorations
    }
  }
  return { ...base, kind: 'empty', ...decorations }
}

export function figureLayoutTool(lib: OpenLibrary, args: Args): Body {
  const figureId = optionalString(args, 'figureId')
  if (figureId === null) throw badArgs('figureId is required.')
  const model = readFigureModel(lib, figureId)
  const key = JSON.stringify([figureId])
  const offset = decodeCursor('get_figure_layout', key, args['cursor'])
  const panelNumber = new Map<string, number>()
  for (const c of model.cells) if (c.content_type === 'crop' && c.crop_annotation_id !== null) panelNumber.set(c.id, panelNumber.size + 1)
  const cells = model.cells.map((c) => cellBody(lib, model, c, panelNumber))
  const brackets: Body[] = []
  for (const c of model.cells) {
    const line = c.cell_shape_type !== null && (LINE_CELL_SHAPE_TYPES as readonly string[]).includes(c.cell_shape_type)
    if (line) brackets.push({ type: c.cell_shape_type, colour: c.cell_shape_color, at: { row: model.rowIndex.get(c.row_id)! + 1, column: c.column_start + 1 }, spans: spanOf(model, c), rectPx: rectOf(model, c) })
    if (c.bracket_value !== null && c.bracket_value !== 0) {
      const style = parseCellStyle(c.style_json)
      const edges = (['top', 'bottom', 'left', 'right'] as const).filter((e) => style.borders[e].lengthPct > 0)
      brackets.push({ type: 'borderBracketTicks', ticksPx: Math.abs(c.bracket_value), pointing: c.bracket_value > 0 ? 'into the cell' : 'out of the cell', onBorders: edges, at: { row: model.rowIndex.get(c.row_id)! + 1, column: c.column_start + 1 }, spans: spanOf(model, c) })
    }
  }
  const shapes: Body[] = []
  const charts: Body[] = []
  for (const s of model.shapes) {
    const box = { x: round(s.x), y: round(s.y), width: round(s.width), height: round(s.height) }
    if (s.shape_type === 'chart') charts.push({ chartId: s.id, boxPx: box, overCells: cellsUnder(model, s), numbers: 'get_chart_data with this chartId' })
    else shapes.push({ shapeId: s.id, type: s.shape_type, boxPx: box, rotationDeg: s.rotation_deg, ...(s.shape_type === 'textBox' ? { text: userText(s.text_value ?? '') } : {}), overCells: cellsUnder(model, s) })
  }
  const merged = model.cells.filter((c) => c.cell_group_id !== null && (c.row_span > 1 || c.column_span > 1)).map((c) => spanOf(model, c))
  const lists: Record<string, unknown[]> = { cells, brackets, shapes, charts }
  const page: Body = {}
  let more = false
  for (const [name, list] of Object.entries(lists)) {
    page[name] = list.slice(offset, offset + PAGE_SIZE)
    page[`${name}Total`] = list.length
    if (offset + PAGE_SIZE < list.length) more = true
  }
  const columnWidths = model.layout.columnWidths
  return {
    figure: {
      id: model.item.id,
      title: userText(model.item.name),
      template: model.item.type === 'figurePanelTemplate',
      locked: model.panel.locked_at !== null,
      lockedAt: model.panel.locked_at,
      passport: newestPassport(lib.root, model.item.id)
    },
    units:
      'Positions and sizes (rectPx, boxPx, widthsPx, heightsPx) are figure px: the figure’s own units at 1 x (a PNG export multiplies them by its scale); x grows to the right, y downwards, from the figure’s top-left corner. Rows and columns are numbered from 1. Fractions run from 0 to 1. valueKda is an MW mark’s stored value in its unit (kDa for protein, bp for DNA, nt for RNA; unit kb = shown in kb, the number is in bp). Source px are pixels of the source image.',
    grid: {
      rows: model.rows.length,
      columns: model.panel.column_count,
      columnWidthsPx: columnWidths.map((w) => round(w)),
      rowHeightsPx: model.layout.rowHeights.map((h) => round(h)),
      rowHeightsNote: 'row heights are computed as BlotStudio lays the figure out; a row sized by its text is approximate (the text is not measured here)',
      columnSpacingPx: model.panel.column_spacing,
      rowSpacingPx: model.panel.row_spacing,
      sizePx: { width: round(model.layout.columnX[model.panel.column_count] ?? 0), height: round(model.layout.rowY[model.rows.length] ?? 0) },
      merged
    },
    ...page,
    nextCursor: more ? encodeCursor('get_figure_layout', key, offset + PAGE_SIZE) : null
  }
}
