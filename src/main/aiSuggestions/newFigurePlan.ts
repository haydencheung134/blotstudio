// Prompt 306 (spec Rev 338 AF-2) - a `new_figure` proposal as the rows BlotStudio stores: ONE builder for the Suggestions card's preview (in memory, nothing saved) and
// for Accept (the same rows, written in ONE mutateMany = one undo step). So the preview is exactly what Accept makes.
// The figure: in the picture's folder, its name made unique among the figures there (DEFAULTED: `<name> 2`, `<name> 3`, ... as no rule existed for figures); a slot per
// row x column (createBlankPanel's cell shape), the proposal's merges (mergeCells' shape: the primary spans, members point at the group), text cells with their runs,
// alignment and rotation, borders (solid black 1 px, DEFAULTED) with bracket ticks, and panels: a new rectangle crop on the picture per panel (entry name made unique as
// Duplicate image names crops: `<name> (copy)`, ...) or an existing crop, framed as insertCropIntoCell frames one (no auto labels, no auto outline: exactly the proposal).
// A sample key goes below the figure as ordinary cells: `Code` | `Description` and one row per entry.
import crypto from 'node:crypto'
import type Database from 'better-sqlite3'
import { nextCanonicalFigureEditedAt, type MutationChange } from '../db/mutate'
import { planMwMarkAttachments } from '../db/annotationRepository'
import { nextCopyName } from '../db/duplicateImage'
import { deriveInitialFrame, derivePerpExtent, frameLength } from '../../shared/figureCellFrame'
import { widthForCell } from '../../shared/figureLayout'
import { cellText, effectiveMerges, type NewFigureProposal, type ProposalMerge } from '../../shared/newFigureProposal'
import type { AnnotationGeometry, AnnotationTool } from '../../shared/annotationTypes'
import type { CellGroupRow, FigureCellRow, FigurePanelContents, FigurePanelRow, FigureRowRow } from '../../shared/figurePanelTypes'
import { NEW_FIGURE_UNIT_POSITION } from '../../shared/mwUnitLayout'
import type { StyleRange } from '../../shared/styleRanges'
import type { VerticalScriptRange } from '../../shared/verticalScriptRanges'

export const NEW_FIGURE_COLUMN_WIDTH = 40 // createBlankPanel's DEFAULT_COLUMN_WIDTH
const BORDER = { lengthPct: 100, dashed: false, color: '#000000', thickness: 1 }

export interface PlannedCrop {
  id: string
  imageId: string
  tool: AnnotationTool
  geometry: AnnotationGeometry
  entryName: string
  proteinName: string
  isNew: boolean
}

export interface NewFigurePlan {
  panelId: string
  name: string
  parentId: string | null
  contents: FigurePanelContents
  crops: PlannedCrop[]
  changes: MutationChange[]
}

type Row = Record<string, unknown>

function insert(db: Database.Database, table: string, row: Row): void {
  const columns = Object.keys(row)
  db.prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...columns.map((c) => row[c]))
}

// `<name>`, else `<name> 2`, `<name> 3`, ... among the live figures and templates of that folder (case-insensitive, as the tree compares names)
export function uniqueFigureName(db: Database.Database, parentId: string | null, base: string): string {
  const taken = new Set(
    (db.prepare("SELECT name FROM filesystem_items WHERE type IN ('figurePanel', 'figurePanelTemplate') AND is_archived = 0 AND parent_id IS ?").all(parentId) as Array<{ name: string }>).map((r) => r.name.toLocaleLowerCase())
  )
  if (!taken.has(base.toLocaleLowerCase())) return base
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`.toLocaleLowerCase())) return `${base} ${n}`
}

function allCropNames(db: Database.Database): Set<string> {
  const names = new Set<string>()
  for (const row of db.prepare('SELECT name, entry_name FROM annotations').all() as Array<{ name: string; entry_name: string }>) {
    if (row.entry_name) names.add(row.entry_name.toLocaleLowerCase())
    if (row.name) names.add(row.name.toLocaleLowerCase())
  }
  return names
}

export class PlanError extends Error {}

export function planNewFigure(db: Database.Database, p: NewFigureProposal): NewFigurePlan {
  const picture = db.prepare('SELECT f.parent_id AS parentId FROM filesystem_items f JOIN images i ON i.id = f.id WHERE f.id = ? AND f.is_archived = 0').get(p.imageId) as { parentId: string | null } | undefined
  if (!picture) throw new PlanError('The picture is no longer in the library.')
  const parentId = picture.parentId
  const name = uniqueFigureName(db, parentId, p.name)
  const panelId = crypto.randomUUID()
  const key = p.sampleKey ?? []
  const totalRows = p.rows + (key.length > 0 ? key.length + 1 : 0)
  const cols = p.cols
  const columnWidths = p.colWidths ? [...p.colWidths] : new Array<number>(cols).fill(NEW_FIGURE_COLUMN_WIDTH)

  const panel: FigurePanelRow = {
    id: panelId,
    is_template: 0,
    column_count: cols,
    column_widths_json: JSON.stringify(columnWidths),
    row_spacing: 0,
    column_spacing: 0,
    mw_pointer_width: 10,
    mw_label_spacing: 0,
    mw_label_font_size: 9,
    show_gridlines: 0,
    export_preference: 'SVG',
    notes: '',
    locked_at: null,
    lock_snapshot_json: null,
    mw_unit_position: NEW_FIGURE_UNIT_POSITION
  }
  const rows: FigureRowRow[] = Array.from({ length: totalRows }, (_, i) => ({ id: crypto.randomUUID(), panel_id: panelId, row_order: i, spacing_override: null, height_override: i < p.rows ? (p.rowHeights?.[i] ?? null) : null }))
  const grid: FigureCellRow[][] = rows.map((row) =>
    Array.from({ length: cols }, (_, c) => ({
      id: crypto.randomUUID(),
      row_id: row.id,
      column_start: c,
      column_span: 1,
      row_span: 1,
      content_type: 'empty' as const,
      text_value: null,
      crop_annotation_id: null,
      crop_frame_json: null,
      frame_height_px: null,
      cell_group_id: null,
      style_json: '{"wrap":false}',
      bracket_value: null,
      cell_shape_type: null,
      cell_shape_color: null
    }))
  )
  const slot = (row: number, col: number): FigureCellRow => grid[row - 1][col - 1] // 1-based
  const style = (cell: FigureCellRow, patch: Row): void => {
    cell.style_json = JSON.stringify({ ...(JSON.parse(cell.style_json) as Row), ...patch })
  }

  // merges (the proposal's, one per spanning panel, and the sample key's description cells)
  const merges: ProposalMerge[] = effectiveMerges(p)
  if (key.length > 0 && cols > 2) for (let i = 0; i <= key.length; i++) merges.push({ row: p.rows + 1 + i, col: 2, rowSpan: 1, colSpan: cols - 1 })
  const groups: CellGroupRow[] = []
  for (const m of merges) {
    const primary = slot(m.row, m.col)
    const groupId = crypto.randomUUID()
    const members: Array<{ cellId: string; originalColumnStart: number; originalRowId: string }> = []
    for (let r = m.row; r < m.row + m.rowSpan; r++) {
      for (let c = m.col; c < m.col + m.colSpan; c++) {
        const cell = slot(r, c)
        cell.cell_group_id = groupId
        if (cell !== primary) members.push({ cellId: cell.id, originalColumnStart: cell.column_start, originalRowId: cell.row_id })
      }
    }
    primary.column_span = m.colSpan
    primary.row_span = m.rowSpan
    groups.push({ id: groupId, panel_id: panelId, primary_cell_id: primary.id, member_cell_ids_json: JSON.stringify(members) })
  }

  // text cells
  const writeText = (cell: FigureCellRow, value: string, patch: Row = {}): void => {
    cell.content_type = 'text'
    cell.text_value = value
    if (Object.keys(patch).length > 0) style(cell, patch)
  }
  for (const c of p.cells) {
    const value = cellText(c)
    const patch: Row = {}
    if (c.align) patch['textAlign'] = c.align
    if (c.rotation !== undefined && c.rotation !== 0) patch['angle'] = Math.round(c.rotation)
    if (c.runs) {
      const offset = value.length - c.runs.map((r) => r.text).join('').length // the symbol and its space come first
      const styleRanges: StyleRange[] = []
      const scripts: VerticalScriptRange[] = []
      let at = offset
      for (const run of c.runs) {
        const start = at
        const end = at + run.text.length
        at = end
        if (run.bold || run.italic || run.colour) styleRanges.push({ start, end, ...(run.bold ? { bold: true } : {}), ...(run.italic ? { italic: true } : {}), ...(run.colour ? { color: run.colour } : {}) })
        if (run.sub || run.super) scripts.push({ start, end, script: run.sub ? 'subscript' : 'superscript' })
      }
      if (styleRanges.length) patch['styleRanges'] = styleRanges
      if (scripts.length) patch['verticalScriptRanges'] = scripts
    }
    writeText(slot(c.row, c.col), value, patch)
  }
  if (key.length > 0) {
    const top = p.rows + 1
    writeText(slot(top, 1), 'Code', { fontWeight: 'bold' })
    writeText(slot(top, 2), 'Description', { fontWeight: 'bold', textAlign: 'left' })
    key.forEach((k, i) => {
      writeText(slot(top + 1 + i, 1), k.code)
      if (k.description) writeText(slot(top + 1 + i, 2), k.description, { textAlign: 'left' })
    })
  }

  // borders
  for (const b of p.borders) {
    const cell = slot(b.row, b.col)
    const current = (JSON.parse(cell.style_json) as Row)['borders'] as Row | undefined
    const borders: Row = { ...(current ?? {}) }
    for (const edge of b.edges) borders[edge] = { ...BORDER }
    style(cell, { borders })
    if (b.bracket !== undefined) cell.bracket_value = b.bracket
  }

  // panels
  const taken = allCropNames(db)
  const crops: PlannedCrop[] = []
  for (const panelSpec of p.panels) {
    const cell = slot(panelSpec.row, panelSpec.col)
    let crop: PlannedCrop
    if ('cropId' in panelSpec.source) {
      const row = db.prepare('SELECT a.id, a.image_id AS imageId, a.tool, a.geometry_json AS g, a.entry_name AS e, a.protein_name AS pn FROM annotations a WHERE a.id = ? AND a.is_orphaned = 0').get(panelSpec.source.cropId) as
        | { id: string; imageId: string; tool: AnnotationTool; g: string; e: string; pn: string }
        | undefined
      if (!row) throw new PlanError(`The crop of the panel at R${panelSpec.row}C${panelSpec.col} is no longer in the library.`)
      crop = { id: row.id, imageId: row.imageId, tool: row.tool, geometry: JSON.parse(row.g) as AnnotationGeometry, entryName: row.e, proteinName: row.pn, isNew: false }
    } else {
      const r = panelSpec.source.rect
      let entryName = panelSpec.cropName
      if (taken.has(entryName.toLocaleLowerCase())) entryName = nextCopyName(entryName, taken)
      taken.add(entryName.toLocaleLowerCase())
      crop = { id: crypto.randomUUID(), imageId: panelSpec.source.imageId, tool: 'rectangle', geometry: { x: r.x, y: r.y, width: r.width, height: r.height, rotationDeg: 0 }, entryName, proteinName: panelSpec.protein ?? '', isNew: true }
    }
    crops.push(crop)
    const frame = deriveInitialFrame(crop.tool, crop.geometry)
    const cellWidth = widthForCell(cell, columnWidths, panel.column_spacing)
    cell.content_type = 'crop'
    cell.crop_annotation_id = crop.id
    cell.crop_frame_json = JSON.stringify(frame)
    cell.frame_height_px = cellWidth * (derivePerpExtent(crop.tool, crop.geometry) / (frameLength(frame) || 1))
  }

  const cells = grid.flat()
  const contents: FigurePanelContents = { panel, rows, cells, groups, shapes: [] }

  // the writes (one mutateMany): the item, the figure, its rows and cells, the merges, the new crops (with the MW-mark links a new crop gets)
  const ts = nextCanonicalFigureEditedAt(db)
  const now = new Date().toISOString()
  const changes: MutationChange[] = [
    { tableName: 'filesystem_items', entityId: panelId, updateFn: () => insert(db, 'filesystem_items', { id: panelId, parent_id: parentId, type: 'figurePanel', name, is_archived: 0, sort_order: 0, created_at: ts, last_edited_at: ts }) },
    {
      tableName: 'figure_panels',
      entityId: panelId,
      updateFn: () =>
        insert(db, 'figure_panels', {
          id: panelId,
          is_template: 0,
          column_count: cols,
          column_widths_json: panel.column_widths_json,
          row_spacing: 0,
          column_spacing: 0,
          mw_pointer_width: 10,
          mw_label_spacing: 0,
          mw_label_font_size: 9,
          show_gridlines: 0,
          export_preference: 'SVG',
          notes: '',
          mw_unit_position: NEW_FIGURE_UNIT_POSITION
        })
    }
  ]
  for (const crop of crops.filter((c) => c.isNew)) {
    changes.push({
      tableName: 'annotations',
      entityId: crop.id,
      updateFn: () =>
        insert(db, 'annotations', { id: crop.id, image_id: crop.imageId, name: '', entry_name: crop.entryName, protein_name: crop.proteinName, tool: crop.tool, geometry_json: JSON.stringify(crop.geometry), linked_group_id: null, is_orphaned: 0, created_at: now, last_edited_at: now })
    })
    changes.push(...planMwMarkAttachments(db, crop.id, crop.imageId))
  }
  for (const row of rows) {
    changes.push({ tableName: 'figure_rows', entityId: row.id, updateFn: () => insert(db, 'figure_rows', { id: row.id, panel_id: panelId, row_order: row.row_order, spacing_override: null, height_override: row.height_override }) })
  }
  // cells without their group first; the groups; then the group links (cell_groups.primary_cell_id references a cell)
  for (const cell of cells) {
    const { cell_group_id: _group, ...rest } = cell
    void _group
    changes.push({ tableName: 'figure_cells', entityId: cell.id, updateFn: () => insert(db, 'figure_cells', { ...rest, cell_group_id: null }) })
  }
  for (const g of groups) changes.push({ tableName: 'cell_groups', entityId: g.id, updateFn: () => insert(db, 'cell_groups', { ...g }) })
  for (const cell of cells.filter((c) => c.cell_group_id !== null)) {
    const groupId = cell.cell_group_id
    changes.push({ tableName: 'figure_cells', entityId: cell.id, updateFn: () => db.prepare('UPDATE figure_cells SET cell_group_id = ? WHERE id = ?').run(groupId, cell.id) })
  }
  return { panelId, name, parentId, contents, crops, changes }
}
