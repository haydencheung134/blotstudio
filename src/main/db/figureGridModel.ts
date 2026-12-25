// Prompt 222 (MG-1..MG-4): the figure grid as an in-memory model for the STRUCTURAL edits (rows / columns inserted, deleted or moved; paste;
// split). Each edit loads the stored grid, changes the model, and diffGridModel turns the difference into ONE list of MutationChanges (one
// mutateMany = one undo step). Every merge's member list (member_cell_ids_json) is written fresh from the model's real cell positions, so it can
// never go stale (the cause of the blank-window crash: insert a column inside a merge, then Split, left a grid slot with no cell and moved a
// covered cell onto another; a click on that empty slot made the grid's draw code read a cell that did not exist).
// The order of the changes respects the schema's cascades: groups get their final main cell BEFORE an old main cell is deleted (cell_groups
// .primary_cell_id is ON DELETE CASCADE), cells stop pointing at a group BEFORE the group is deleted (figure_cells.cell_group_id is ON DELETE SET
// NULL, which would bypass the history), and a row's cells are deleted explicitly before the row.
import crypto from 'node:crypto'
import type Database from 'better-sqlite3'
import type { MutationChange } from './mutate'
import type { CellGroupRow, FigureCellRow, FigurePanelRow, FigureRowRow } from '../../shared/figurePanelTypes'
import type { MergeBlocker } from '../../shared/figurePanelTypes'
import { repairGridForDrawing } from '../../shared/figureGridInvariants'

export interface GridSnapshot {
  panel: FigurePanelRow
  rows: FigureRowRow[]
  cells: FigureCellRow[]
  groups: CellGroupRow[]
}

export interface GridModel {
  columnCount: number
  widths: number[]
  // Spec Rev 338 FE-3 (Prompt 308): figure_panels.column_spacings_json as a list (gap after column i; null = column_spacing), or null = the column NULL.
  // Optional so a hand-built model still compiles; insertColumnInModel / removeColumnFromModel keep it in step with the columns.
  columnGaps?: Array<number | null> | null
  rows: FigureRowRow[] // final top-to-bottom order; row_order is rewritten from this order by the diff
  cells: Map<string, FigureCellRow>
  groups: Map<string, string> // group id -> main (primary) cell id
}

export interface MergeBox {
  groupId: string
  primaryId: string
  r0: number
  c0: number
  rowSpan: number
  columnSpan: number
}

export function loadGridSnapshot(db: Database.Database, panelId: string): GridSnapshot {
  const panel = db.prepare('SELECT * FROM figure_panels WHERE id = ?').get(panelId) as FigurePanelRow
  const rows = db.prepare('SELECT * FROM figure_rows WHERE panel_id = ? ORDER BY row_order').all(panelId) as FigureRowRow[]
  const cells = db.prepare('SELECT fc.* FROM figure_cells fc JOIN figure_rows fr ON fr.id = fc.row_id WHERE fr.panel_id = ?').all(panelId) as FigureCellRow[]
  const groups = db.prepare('SELECT * FROM cell_groups WHERE panel_id = ?').all(panelId) as CellGroupRow[]
  return { panel, rows, cells, groups }
}

export function modelFromSnapshot(s: GridSnapshot): GridModel {
  let widths: number[]
  try {
    widths = JSON.parse(s.panel.column_widths_json) as number[]
  } catch {
    widths = []
  }
  return {
    columnCount: s.panel.column_count,
    widths: [...widths],
    columnGaps: parseColumnGapsJson(s.panel.column_spacings_json),
    rows: s.rows.map((r) => ({ ...r })),
    cells: new Map(s.cells.map((c) => [c.id, { ...c }])),
    groups: new Map(s.groups.map((g) => [g.id, g.primary_cell_id]))
  }
}

// FE-3: the stored per-gap list, tolerant like readColumnSpacings (a broken value reads as NULL).
export function parseColumnGapsJson(json: string | null | undefined): Array<number | null> | null {
  if (typeof json !== 'string') return null
  try {
    const parsed = JSON.parse(json) as unknown
    return Array.isArray(parsed) ? parsed.map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)) : null
  } catch {
    return null
  }
}

// FE-3: the JSON to store for a gap list: NULL when no gap has its own value (so an old figure, and one whose range spacing was undone, stays NULL).
export function columnGapsJson(gaps: Array<number | null> | null | undefined): string | null {
  if (!gaps || gaps.every((g) => g === null)) return null
  return JSON.stringify(gaps)
}

export function rowIndexMap(model: GridModel): Map<string, number> {
  return new Map(model.rows.map((r, i) => [r.id, i]))
}

// Every merge as a box on the grid (a group whose main cell is missing is skipped: drawing ignores it too).
export function mergeBoxes(model: GridModel): MergeBox[] {
  const rowIndex = rowIndexMap(model)
  const boxes: MergeBox[] = []
  for (const [groupId, primaryId] of model.groups) {
    const p = model.cells.get(primaryId)
    const r0 = p ? rowIndex.get(p.row_id) : undefined
    if (!p || r0 === undefined) continue
    boxes.push({ groupId, primaryId, r0, c0: p.column_start, rowSpan: p.row_span, columnSpan: p.column_span })
  }
  return boxes
}

// The physical cell at each slot (the first one found when an old bug left two there).
export function slotIndex(model: GridModel): Map<string, FigureCellRow> {
  const rowIndex = rowIndexMap(model)
  const index = new Map<string, FigureCellRow>()
  for (const cell of model.cells.values()) {
    const r = rowIndex.get(cell.row_id)
    if (r === undefined) continue
    const key = `${r}:${cell.column_start}`
    if (!index.has(key)) index.set(key, cell)
  }
  return index
}

export function emptyCell(rowId: string, column: number, groupId: string | null = null): FigureCellRow {
  return {
    id: crypto.randomUUID(),
    row_id: rowId,
    column_start: column,
    column_span: 1,
    row_span: 1,
    content_type: 'empty',
    text_value: null,
    crop_annotation_id: null,
    crop_frame_json: null,
    frame_height_px: null,
    cell_group_id: groupId,
    style_json: '{"wrap":false}',
    bracket_value: null,
    cell_shape_type: null,
    cell_shape_color: null
  }
}

export function clearContent(cell: FigureCellRow): void {
  cell.content_type = 'empty'
  cell.text_value = null
  cell.crop_annotation_id = null
  cell.crop_frame_json = null
  cell.frame_height_px = null
}

// What a merged cell keeps when another cell takes over as its main cell (MG-2: the next covered cell becomes main and keeps the content).
export function moveContent(from: FigureCellRow, to: FigureCellRow): void {
  to.content_type = from.content_type
  to.text_value = from.text_value
  to.crop_annotation_id = from.crop_annotation_id
  to.crop_frame_json = from.crop_frame_json
  to.frame_height_px = from.frame_height_px
  to.style_json = from.style_json
  to.bracket_value = from.bracket_value
  to.cell_shape_type = from.cell_shape_type
  to.cell_shape_color = from.cell_shape_color
}

// Split one merge in the model: every cell of it becomes a plain 1 x 1 cell at its own slot; a slot of the box with no cell (an old bug) gets an
// empty one, so Split always leaves a whole grid.
export function splitGroupInModel(model: GridModel, groupId: string): void {
  const box = mergeBoxes(model).find((b) => b.groupId === groupId)
  for (const cell of model.cells.values()) {
    if (cell.cell_group_id === groupId || cell.id === model.groups.get(groupId)) {
      cell.cell_group_id = null
      cell.column_span = 1
      cell.row_span = 1
    }
  }
  model.groups.delete(groupId)
  if (box) fillHoles(model, box.r0, box.r0 + box.rowSpan - 1, box.c0, box.c0 + box.columnSpan - 1)
}

export function fillHoles(model: GridModel, r0: number, r1: number, c0: number, c1: number): void {
  const index = slotIndex(model)
  for (let r = Math.max(0, r0); r <= Math.min(r1, model.rows.length - 1); r++) {
    for (let c = Math.max(0, c0); c <= Math.min(c1, model.columnCount - 1); c++) {
      if (index.has(`${r}:${c}`)) continue
      const cell = emptyCell(model.rows[r].id, c)
      model.cells.set(cell.id, cell)
    }
  }
}

// How the warning names a merge, in the grid's own header words: rows by letter (A, B, ..), the lane columns by their number (1, 2, ..), the first and
// last columns as the label columns: `row B, columns 1-3`, `rows B-C, the left label column to column 2`.
function rowLetter(index: number): string {
  let n = index
  let out = ''
  do {
    out = String.fromCharCode(65 + (n % 26)) + out
    n = Math.floor(n / 26) - 1
  } while (n >= 0)
  return out
}

export function describeBox(b: Pick<MergeBox, 'r0' | 'c0' | 'rowSpan' | 'columnSpan'>, columnCount: number): string {
  const rows = b.rowSpan > 1 ? `rows ${rowLetter(b.r0)}-${rowLetter(b.r0 + b.rowSpan - 1)}` : `row ${rowLetter(b.r0)}`
  const isLabel = (c: number): boolean => c === 0 || c === columnCount - 1
  const phrase = (c: number): string => (c === 0 ? 'the left label column' : c === columnCount - 1 ? 'the right label column' : `column ${c}`)
  const first = b.c0
  const last = b.c0 + b.columnSpan - 1
  const cols = first === last ? phrase(first) : !isLabel(first) && !isLabel(last) ? `columns ${first}-${last}` : `${phrase(first)} to ${phrase(last)}`
  return `${rows}, ${cols}`
}

export function blockersOf(boxes: MergeBox[], columnCount: number): MergeBlocker[] {
  return boxes.map((b) => ({ groupId: b.groupId, cells: describeBox(b, columnCount) }))
}

// A grid slot that no drawn cell covers can never be clicked, selected or edited: the editor's cellAt finds nothing there, and the in-memory
// draw repair (repairGridForDrawing) cannot add a cell. An old bug left such slots in two ways: no cell at all at the slot, or a cell that still
// points at a merge whose main cell does not cover it (so it is not drawn). Coverage is judged exactly as the editor draws the figure (after
// repairGridForDrawing). The cell at the slot leaves that merge as a plain 1 x 1 cell; an empty slot gets an empty cell. Nothing else changes.
// Returns the mended slots (0-based), [] when the grid is whole.
export function mendUncoveredSlots(model: GridModel, snapshot: GridSnapshot): Array<{ row: number; column: number; how: 'freed' | 'filled' }> {
  const drawnAs = repairGridForDrawing(snapshot).contents
  const keptGroups = new Map(drawnAs.groups.map((g) => [g.id, g.primary_cell_id]))
  const rowIndex = rowIndexMap(model)
  const covered = new Set<string>()
  for (const cell of drawnAs.cells) {
    if (cell.cell_group_id !== null && keptGroups.get(cell.cell_group_id) !== cell.id) continue
    const r = rowIndex.get(cell.row_id)
    if (r === undefined) continue
    for (let dr = 0; dr < cell.row_span; dr++) for (let dc = 0; dc < cell.column_span; dc++) covered.add(`${r + dr}:${cell.column_start + dc}`)
  }
  const physical = slotIndex(model)
  const mended: Array<{ row: number; column: number; how: 'freed' | 'filled' }> = []
  for (let r = 0; r < model.rows.length; r++) {
    for (let c = 0; c < model.columnCount; c++) {
      if (covered.has(`${r}:${c}`)) continue
      const cell = physical.get(`${r}:${c}`)
      if (cell) {
        cell.cell_group_id = null
        cell.column_span = 1
        cell.row_span = 1
        mended.push({ row: r, column: c, how: 'freed' })
      } else {
        const fresh = emptyCell(model.rows[r].id, c)
        model.cells.set(fresh.id, fresh)
        mended.push({ row: r, column: c, how: 'filled' })
      }
    }
  }
  return mended
}

// After every structural change: a merge that is down to one cell becomes a plain cell (MG-2), and a group with no main cell left is dropped.
export function normaliseGroups(model: GridModel): void {
  for (const [groupId, primaryId] of [...model.groups]) {
    const p = model.cells.get(primaryId)
    if (!p) {
      for (const cell of model.cells.values()) if (cell.cell_group_id === groupId) cell.cell_group_id = null
      model.groups.delete(groupId)
      continue
    }
    p.cell_group_id = groupId
    if (p.column_span <= 1 && p.row_span <= 1) {
      p.column_span = 1
      p.row_span = 1
      p.cell_group_id = null
      for (const cell of model.cells.values()) if (cell.cell_group_id === groupId) cell.cell_group_id = null
      model.groups.delete(groupId)
    }
  }
}

function membersJsonFor(model: GridModel, groupId: string, primaryId: string, rowIndex: Map<string, number>): string {
  const members = [...model.cells.values()]
    .filter((c) => c.cell_group_id === groupId && c.id !== primaryId)
    .sort((a, b) => (rowIndex.get(a.row_id) ?? 0) - (rowIndex.get(b.row_id) ?? 0) || a.column_start - b.column_start)
  return JSON.stringify(members.map((c) => ({ cellId: c.id, originalColumnStart: c.column_start, originalRowId: c.row_id })))
}

const CELL_COLUMNS_SKIPPED = new Set(['id', 'crop_aspect'])

function cellChanged(a: FigureCellRow, b: FigureCellRow): boolean {
  for (const key of Object.keys(b) as Array<keyof FigureCellRow>) {
    if (CELL_COLUMNS_SKIPPED.has(key)) continue
    if (a[key] !== b[key]) return true
  }
  return false
}

// The model's difference from the stored grid, as ONE ordered change list (see the header for the order).
export function diffGridModel(db: Database.Database, panelId: string, before: GridSnapshot, model: GridModel): MutationChange[] {
  const changes: MutationChange[] = []
  const rowIndex = rowIndexMap(model)
  const beforeRows = new Map(before.rows.map((r) => [r.id, r]))
  const beforeCells = new Map(before.cells.map((c) => [c.id, c]))
  const beforeGroups = new Map(before.groups.map((g) => [g.id, g]))
  const finalRowIds = new Set(model.rows.map((r) => r.id))

  // 1. new rows (their cells need them)
  model.rows.forEach((row, order) => {
    if (beforeRows.has(row.id)) return
    changes.push({
      tableName: 'figure_rows',
      entityId: row.id,
      updateFn: () =>
        db.prepare('INSERT INTO figure_rows (id, panel_id, row_order, spacing_override, height_override) VALUES (?,?,?,?,?)').run(row.id, panelId, order, row.spacing_override, row.height_override)
    })
  })
  // 2. groups that stay or are new, with their final main cell and member list
  for (const [groupId, primaryId] of model.groups) {
    const json = membersJsonFor(model, groupId, primaryId, rowIndex)
    const old = beforeGroups.get(groupId)
    if (!old) {
      changes.push({
        tableName: 'cell_groups',
        entityId: groupId,
        updateFn: () => db.prepare('INSERT INTO cell_groups (id, panel_id, primary_cell_id, member_cell_ids_json) VALUES (?,?,?,?)').run(groupId, panelId, primaryId, json)
      })
    } else if (old.primary_cell_id !== primaryId || old.member_cell_ids_json !== json) {
      changes.push({
        tableName: 'cell_groups',
        entityId: groupId,
        updateFn: () => db.prepare('UPDATE cell_groups SET primary_cell_id = ?, member_cell_ids_json = ? WHERE id = ?').run(primaryId, json, groupId)
      })
    }
  }
  // 3. new and changed cells
  for (const cell of model.cells.values()) {
    const old = beforeCells.get(cell.id)
    const columns = (Object.keys(cell) as Array<keyof FigureCellRow>).filter((k) => !CELL_COLUMNS_SKIPPED.has(k))
    if (!old) {
      changes.push({
        tableName: 'figure_cells',
        entityId: cell.id,
        updateFn: () =>
          db.prepare(`INSERT INTO figure_cells (id, ${columns.join(', ')}) VALUES (?, ${columns.map(() => '?').join(', ')})`).run(cell.id, ...columns.map((k) => cell[k] as unknown))
      })
    } else if (cellChanged(old, cell)) {
      changes.push({
        tableName: 'figure_cells',
        entityId: cell.id,
        updateFn: () => db.prepare(`UPDATE figure_cells SET ${columns.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...columns.map((k) => cell[k] as unknown), cell.id)
      })
    }
  }
  // 4. cells that go (explicitly, never by a row's cascade)
  for (const old of before.cells) {
    if (model.cells.has(old.id)) continue
    changes.push({ tableName: 'figure_cells', entityId: old.id, updateFn: () => db.prepare('DELETE FROM figure_cells WHERE id = ?').run(old.id) })
  }
  // 5. groups that go
  for (const old of before.groups) {
    if (model.groups.has(old.id)) continue
    changes.push({ tableName: 'cell_groups', entityId: old.id, updateFn: () => db.prepare('DELETE FROM cell_groups WHERE id = ?').run(old.id) })
  }
  // 6. rows that go, then every surviving row's order
  for (const old of before.rows) {
    if (finalRowIds.has(old.id)) continue
    changes.push({ tableName: 'figure_rows', entityId: old.id, updateFn: () => db.prepare('DELETE FROM figure_rows WHERE id = ?').run(old.id) })
  }
  model.rows.forEach((row, order) => {
    const old = beforeRows.get(row.id)
    if (!old) return
    if (old.row_order !== order || old.height_override !== row.height_override || old.spacing_override !== row.spacing_override) {
      changes.push({
        tableName: 'figure_rows',
        entityId: row.id,
        updateFn: () => db.prepare('UPDATE figure_rows SET row_order = ?, height_override = ?, spacing_override = ? WHERE id = ?').run(order, row.height_override, row.spacing_override, row.id)
      })
    }
  })
  // 7. the figure's column count and widths
  const widthsJson = JSON.stringify(model.widths)
  // FE-3 (Prompt 308): the per-gap column spacings move with inserted / deleted columns; written only when they changed, so every old write is as before
  const gapsJson = model.columnGaps === undefined ? (before.panel.column_spacings_json ?? null) : columnGapsJson(model.columnGaps)
  const gapsChanged = gapsJson !== (before.panel.column_spacings_json ?? null)
  if (model.columnCount !== before.panel.column_count || widthsJson !== before.panel.column_widths_json || gapsChanged) {
    changes.push({
      tableName: 'figure_panels',
      entityId: panelId,
      updateFn: () =>
        gapsChanged
          ? db.prepare('UPDATE figure_panels SET column_count = ?, column_widths_json = ?, column_spacings_json = ? WHERE id = ?').run(model.columnCount, widthsJson, gapsJson, panelId)
          : db.prepare('UPDATE figure_panels SET column_count = ?, column_widths_json = ? WHERE id = ?').run(model.columnCount, widthsJson, panelId)
    })
  }
  return changes
}
