// §8.9.15 - the two ways the Quantify chart strip puts the bar graph into a figure, each ONE undo step:
//   * addChartRowToFigure  - ONE new row appended at the bottom of an existing figure, merged across all its columns and sized to the chart, with a
//                            live-linked chart shape placed over it (no crop / lane alignment).
//   * createChartFigure    - a brand-new figure whose grid holds the chart (drawing bars, axes and tick numbers only: `textInCells`) plus the title, the
//                            rotated y-axis title and one x-label cell per bar as ordinary, editable text cells (see shared/quantChartFigure.ts).
// Geometry (column widths, row heights, the chart box) is decided by the renderer from the live layout and passed in; this file only writes.
import crypto from 'node:crypto'
import type Database from 'better-sqlite3'
import { assertFigurePanelUnlocked } from './figurePanelRepository'
import { buildChartStyleJson, type CreateChartInput } from './chartRepository'
import { mutateMany, nextCanonicalFigureEditedAt, type MutationChange } from './mutate'
import type { ChartFigureSpec, SpecRow } from '../../shared/quantChartFigure'
import { NEW_FIGURE_UNIT_POSITION } from '../../shared/mwUnitLayout'
import type { ChartValueKind } from '../../shared/chartTypes'

// `value` = the Value the Quantify bar graph was showing (omitted = the source's default: Normalised / Background Subtracted / Raw integrated).
type ChartStyleInput = Omit<CreateChartInput, 'panelId' | 'x' | 'y' | 'width' | 'height'> & { value?: ChartValueKind }

function now(): string {
  return new Date().toISOString()
}

function shapeChange(db: Database.Database, panelId: string, shapeId: string, rect: { x: number; y: number; width: number; height: number }, styleJson: string): MutationChange {
  return {
    tableName: 'panel_shapes',
    entityId: shapeId,
    updateFn: () =>
      db
        .prepare(
          `INSERT INTO panel_shapes (id, panel_id, shape_type, x, y, width, height, rotation_deg, style_json, created_at, text_value)
           VALUES (?, ?, 'chart', ?, ?, ?, ?, 0, ?, ?, NULL)`
        )
        .run(shapeId, panelId, rect.x, rect.y, rect.width, rect.height, styleJson, now())
  }
}

// One figure row: its figure_rows row, a cell in every column (text cells where the spec has text, otherwise empty) and a merge group for each
// spanning cell (the primary cell spans, every cell it covers points at the group - the same shape mergeCells / createBlankPanel write).
function rowChanges(db: Database.Database, panelId: string, rowOrder: number, columnCount: number, spec: SpecRow): MutationChange[] {
  const rowId = crypto.randomUUID()
  const changes: MutationChange[] = [
    {
      tableName: 'figure_rows',
      entityId: rowId,
      updateFn: () => db.prepare('INSERT INTO figure_rows (id, panel_id, row_order, spacing_override, height_override) VALUES (?,?,?,NULL,?)').run(rowId, panelId, rowOrder, spec.height)
    }
  ]
  const specAt = new Map(spec.cells.map((c) => [c.column, c]))
  const cellIds = Array.from({ length: columnCount }, () => crypto.randomUUID())
  const groupOf = new Array<string | null>(columnCount).fill(null)
  const groups: Array<{ id: string; primary: number; span: number }> = []
  for (const cell of spec.cells) {
    if (cell.span <= 1) continue
    const id = crypto.randomUUID()
    groups.push({ id, primary: cell.column, span: Math.min(cell.span, columnCount - cell.column) })
    for (let c = cell.column; c < Math.min(columnCount, cell.column + cell.span); c += 1) groupOf[c] = id
  }
  for (let c = 0; c < columnCount; c += 1) {
    const cell = specAt.get(c)
    const text = cell?.text && cell.text.length > 0 ? cell.text : null
    const span = cell && cell.span > 1 ? Math.min(cell.span, columnCount - c) : 1
    const style = JSON.stringify(cell ? cell.style : { wrap: false })
    changes.push({
      tableName: 'figure_cells',
      entityId: cellIds[c],
      updateFn: () =>
        db
          .prepare('INSERT INTO figure_cells (id, row_id, column_start, column_span, content_type, text_value, style_json, cell_group_id) VALUES (?,?,?,?,?,?,?,?)')
          .run(cellIds[c], rowId, c, span, text ? 'text' : 'empty', text, style, groupOf[c])
    })
  }
  for (const g of groups) {
    const members = Array.from({ length: g.span - 1 }, (_, i) => ({ cellId: cellIds[g.primary + i + 1], originalColumnStart: g.primary + i + 1, originalRowId: rowId }))
    changes.push({
      tableName: 'cell_groups',
      entityId: g.id,
      updateFn: () => db.prepare('INSERT INTO cell_groups (id, panel_id, primary_cell_id, member_cell_ids_json) VALUES (?,?,?,?)').run(g.id, panelId, cellIds[g.primary], JSON.stringify(members))
    })
  }
  return changes
}

export interface AddChartRowInput extends ChartStyleInput {
  panelId: string
  rowHeight: number
  // Where the chart sits, in panel px: over the new row (the renderer passes the layout's current bottom as y).
  chart: { x: number; y: number; width: number; height: number }
}

// Locked figure: refused (the shared assertFigurePanelUnlocked error), nothing written.
export async function addChartRowToFigure(db: Database.Database, projectRoot: string, input: AddChartRowInput): Promise<{ shapeId: string; rowId: string }> {
  assertFigurePanelUnlocked(db, input.panelId)
  const panel = db.prepare('SELECT column_count FROM figure_panels WHERE id = ?').get(input.panelId) as { column_count: number } | undefined
  if (!panel) throw new Error('That figure no longer exists.')
  const next = ((db.prepare('SELECT MAX(row_order) AS m FROM figure_rows WHERE panel_id = ?').get(input.panelId) as { m: number | null }).m ?? -1) + 1
  const styleJson = await buildChartStyleJson(db, projectRoot, input, input.value ? { value: input.value } : {})
  const shapeId = crypto.randomUUID()
  const merged: SpecRow = { height: input.rowHeight, cells: [{ column: 0, span: panel.column_count, text: null, style: { wrap: false } }] }
  const rowChangeList = rowChanges(db, input.panelId, next, panel.column_count, merged)
  mutateMany(db, [...rowChangeList, shapeChange(db, input.panelId, shapeId, input.chart, styleJson)], { touchFigureIds: [input.panelId] })
  return { shapeId, rowId: String(rowChangeList[0].entityId) }
}

export interface CreateChartFigureInput extends ChartStyleInput {
  parentId: string | null
  name: string
  spec: ChartFigureSpec
}

export async function createChartFigure(db: Database.Database, projectRoot: string, input: CreateChartFigureInput): Promise<{ id: string; name: string; shapeId: string }> {
  const spec = input.spec
  const panelId = crypto.randomUUID()
  const shapeId = crypto.randomUUID()
  const ts = nextCanonicalFigureEditedAt(db)
  const styleJson = await buildChartStyleJson(db, projectRoot, input, { textInCells: true, ...(input.value ? { value: input.value } : {}) })
  const columnCount = spec.columnWidths.length
  const changes: MutationChange[] = [
    {
      tableName: 'filesystem_items',
      entityId: panelId,
      updateFn: () =>
        db
          .prepare(`INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES (?, ?, 'figurePanel', ?, 0, 0, ?, ?)`)
          .run(panelId, input.parentId, input.name, ts, ts)
    },
    {
      tableName: 'figure_panels',
      entityId: panelId,
      updateFn: () =>
        db
          .prepare(
            `INSERT INTO figure_panels (id, is_template, column_count, column_widths_json, row_spacing, column_spacing, mw_pointer_width, mw_label_spacing, mw_label_font_size, show_gridlines, export_preference, notes, mw_unit_position)
             VALUES (?, 0, ?, ?, 0, 0, 10, 0, 9, 0, 'SVG', '', ?)`
          )
          .run(panelId, columnCount, JSON.stringify(spec.columnWidths), NEW_FIGURE_UNIT_POSITION)
    },
    ...spec.rows.flatMap((row, order) => rowChanges(db, panelId, order, columnCount, row)),
    shapeChange(db, panelId, shapeId, spec.chart, styleJson)
  ]
  mutateMany(db, changes)
  return { id: panelId, name: input.name, shapeId }
}
