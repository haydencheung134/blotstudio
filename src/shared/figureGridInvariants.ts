// Prompt 222 (MG-1): the figure grid's merged-cell invariants, in ONE place, shared by the repositories' tests, the renderer's open-time repair and
// the main log. A merge is a cell_groups row: its primary cell carries column_span / row_span and cell_group_id; every other cell it covers (a
// "member") keeps its own physical slot (row_id, column_start, span 1 x 1), points at the group with cell_group_id and is listed in
// member_cell_ids_json with that same slot (what Split restores). The invariants:
//   - cell ids are unique; every cell's row belongs to the figure; row_order is 0..N-1; column_widths_json has column_count entries
//   - every span is at least 1 and the cell's rectangle lies inside the grid
//   - every grid slot holds exactly one physical cell, and is covered by exactly one drawn (layout-visible) cell
//   - a cell wider or taller than 1 x 1 is the primary of an existing group
//   - a group's primary exists in the figure and points back at the group; its members exist, point at the group, lie inside the primary's
//     rectangle, are 1 x 1 and hold no own content; the member list's slots are the members' real slots; nothing else points at the group
// checkGridInvariants returns every broken rule as a short message naming the cell (row / column, 1-based as the user sees them); [] = sound.
import type { CellGroupRow, FigureCellRow, FigurePanelRow, FigureRowRow } from './figurePanelTypes'

export interface GridInvariantInput {
  panel: Pick<FigurePanelRow, 'column_count' | 'column_widths_json'>
  rows: readonly FigureRowRow[]
  cells: readonly FigureCellRow[]
  groups: readonly CellGroupRow[]
}

interface MemberEntry {
  cellId: string
  originalColumnStart: number
  originalRowId: string
}

export function parseGroupMembers(group: CellGroupRow): MemberEntry[] {
  try {
    const parsed = JSON.parse(group.member_cell_ids_json) as unknown
    return Array.isArray(parsed) ? (parsed as MemberEntry[]) : []
  } catch {
    return []
  }
}

// The user-facing name of a slot: `row 2, column 3`.
export function slotName(rowIndex: number, column: number): string {
  return `row ${rowIndex + 1}, column ${column + 1}`
}

function hasOwnContent(cell: FigureCellRow): boolean {
  return cell.content_type !== 'empty' || cell.text_value !== null || cell.crop_annotation_id !== null || cell.crop_frame_json !== null
}

export function checkGridInvariants(input: GridInvariantInput): string[] {
  const problems: string[] = []
  const { panel, rows, cells, groups } = input
  const columnCount = panel.column_count
  let widths: unknown
  try {
    widths = JSON.parse(panel.column_widths_json)
  } catch {
    widths = null
  }
  if (!Array.isArray(widths) || widths.length !== columnCount) problems.push(`column widths list has ${Array.isArray(widths) ? widths.length : 'no'} entries for ${columnCount} columns`)
  const rowIndexById = new Map(rows.map((r, i) => [r.id, i]))
  rows.forEach((r, i) => {
    if (r.row_order !== i) problems.push(`row ${i + 1} has row_order ${r.row_order}`)
  })
  const seen = new Set<string>()
  for (const cell of cells) {
    if (seen.has(cell.id)) problems.push(`cell id ${cell.id} appears twice`)
    seen.add(cell.id)
  }
  const cellById = new Map(cells.map((c) => [c.id, c]))
  const groupById = new Map(groups.map((g) => [g.id, g]))
  const where = (cell: FigureCellRow): string => {
    const r = rowIndexById.get(cell.row_id)
    return r === undefined ? `cell ${cell.id} (no row)` : `the cell at ${slotName(r, cell.column_start)}`
  }

  // physical slots and drawn coverage
  const physical = new Map<string, FigureCellRow[]>()
  const covered = new Map<string, FigureCellRow[]>()
  const key = (r: number, c: number): string => `${r}:${c}`
  for (const cell of cells) {
    const r = rowIndexById.get(cell.row_id)
    if (r === undefined) {
      problems.push(`cell ${cell.id} belongs to no row of this figure`)
      continue
    }
    if (cell.column_span < 1 || cell.row_span < 1) problems.push(`${where(cell)} has a span below 1`)
    if (cell.column_start < 0 || cell.column_start + Math.max(1, cell.column_span) > columnCount || r + Math.max(1, cell.row_span) > rows.length) {
      problems.push(`${where(cell)} reaches past the edge of the grid`)
    }
    const list = physical.get(key(r, cell.column_start)) ?? []
    list.push(cell)
    physical.set(key(r, cell.column_start), list)
    const group = cell.cell_group_id === null ? undefined : groupById.get(cell.cell_group_id)
    const drawn = cell.cell_group_id === null || group === undefined || group.primary_cell_id === cell.id
    if (drawn) {
      for (let dr = 0; dr < Math.max(1, cell.row_span); dr++) {
        for (let dc = 0; dc < Math.max(1, cell.column_span); dc++) {
          const k = key(r + dr, cell.column_start + dc)
          const l = covered.get(k) ?? []
          l.push(cell)
          covered.set(k, l)
        }
      }
    }
    if ((cell.column_span > 1 || cell.row_span > 1) && (group === undefined || group.primary_cell_id !== cell.id)) {
      problems.push(`${where(cell)} spans ${cell.column_span} x ${cell.row_span} but is not the main cell of a merge`)
    }
    if (cell.cell_group_id !== null && group === undefined) problems.push(`${where(cell)} points at a merge that no longer exists`)
  }
  for (let r = 0; r < rows.length; r++) {
    for (let c = 0; c < columnCount; c++) {
      const n = physical.get(key(r, c))?.length ?? 0
      if (n !== 1) problems.push(`${slotName(r, c)} holds ${n} cells`)
      const m = covered.get(key(r, c))?.length ?? 0
      if (m !== 1) problems.push(`${slotName(r, c)} is covered by ${m} drawn cells`)
    }
  }

  // groups
  for (const group of groups) {
    const primary = cellById.get(group.primary_cell_id)
    if (!primary) {
      problems.push(`a merge's main cell ${group.primary_cell_id} is missing`)
      continue
    }
    if (primary.cell_group_id !== group.id) problems.push(`${where(primary)} is a merge's main cell but does not point at it`)
    const r0 = rowIndexById.get(primary.row_id) ?? -1
    const members = parseGroupMembers(group)
    const memberIds = new Set<string>()
    for (const m of members) {
      memberIds.add(m.cellId)
      const cell = cellById.get(m.cellId)
      if (!cell) {
        problems.push(`a merge at ${slotName(r0, primary.column_start)} lists a missing cell`)
        continue
      }
      if (cell.cell_group_id !== group.id) problems.push(`${where(cell)} is listed in a merge but does not point at it`)
      const r = rowIndexById.get(cell.row_id) ?? -1
      if (r < r0 || r >= r0 + primary.row_span || cell.column_start < primary.column_start || cell.column_start >= primary.column_start + primary.column_span) {
        problems.push(`${where(cell)} is listed in the merge at ${slotName(r0, primary.column_start)} but lies outside it`)
      }
      if (cell.column_span !== 1 || cell.row_span !== 1) problems.push(`${where(cell)} is covered by a merge but has its own span`)
      if (hasOwnContent(cell)) problems.push(`${where(cell)} is covered by a merge but still has its own content`)
      if (m.originalColumnStart !== cell.column_start || m.originalRowId !== cell.row_id) problems.push(`${where(cell)} would go back to the wrong place on Split`)
    }
    if (members.length !== primary.column_span * primary.row_span - 1) {
      problems.push(`the merge at ${slotName(r0, primary.column_start)} lists ${members.length} covered cells for a ${primary.column_span} x ${primary.row_span} block`)
    }
    for (const cell of cells) {
      if (cell.cell_group_id === group.id && cell.id !== primary.id && !memberIds.has(cell.id)) problems.push(`${where(cell)} points at a merge that does not list it`)
    }
  }
  return problems
}

// MG-1 safety net: a copy of the figure that is safe to DRAW, never written back. Only drawing-relevant breakage is mended: a group whose main
// cell is missing or does not point at it is dropped (its cells drawn as plain cells); a span reaching past the grid is cut to the grid; a drawn
// cell that overlaps a slot an earlier drawn cell already covers is shrunk to 1 x 1, and a 1 x 1 drawn cell on an already-covered slot is hidden.
// Returns the repaired contents, one message per mended cell and every broken rule (both for the main log).
export function repairGridForDrawing<T extends GridInvariantInput>(input: T): { contents: T; repaired: string[]; problems: string[] } {
  const problems = checkGridInvariants(input)
  if (problems.length === 0) return { contents: input, repaired: [], problems }
  const repaired: string[] = []
  const rowIndexById = new Map(input.rows.map((r, i) => [r.id, i]))
  const groupById = new Map(input.groups.map((g) => [g.id, g]))
  const seenIds = new Set<string>()
  const cells: FigureCellRow[] = []
  for (const cell of input.cells) {
    if (seenIds.has(cell.id) || !rowIndexById.has(cell.row_id)) continue
    seenIds.add(cell.id)
    cells.push({ ...cell })
  }
  const cellById = new Map(cells.map((c) => [c.id, c]))
  const groups = input.groups.filter((g) => {
    const primary = cellById.get(g.primary_cell_id)
    const ok = primary !== undefined && primary.cell_group_id === g.id
    if (!ok) repaired.push(`a merge whose main cell is missing was dropped for drawing`)
    return ok
  })
  const keptGroupIds = new Set(groups.map((g) => g.id))
  const columnCount = input.panel.column_count
  for (const cell of cells) {
    if (cell.cell_group_id !== null && !keptGroupIds.has(cell.cell_group_id)) {
      cell.cell_group_id = null
    }
    const r = rowIndexById.get(cell.row_id)!
    const where = slotName(r, cell.column_start)
    const isPrimary = cell.cell_group_id !== null && groupById.get(cell.cell_group_id)?.primary_cell_id === cell.id
    if ((cell.column_span > 1 || cell.row_span > 1) && !isPrimary) {
      cell.column_span = 1
      cell.row_span = 1
      repaired.push(`the cell at ${where} spanned without a merge; drawn as one cell`)
    }
    const maxCols = Math.max(1, columnCount - cell.column_start)
    const maxRows = Math.max(1, input.rows.length - r)
    if (cell.column_span > maxCols || cell.row_span > maxRows || cell.column_span < 1 || cell.row_span < 1) {
      cell.column_span = Math.min(Math.max(1, cell.column_span), maxCols)
      cell.row_span = Math.min(Math.max(1, cell.row_span), maxRows)
      repaired.push(`the cell at ${where} reached past the grid; cut to fit`)
    }
  }
  // drawn coverage: first come (top-left order) keeps the slot
  const sorted = [...cells].sort((a, b) => rowIndexById.get(a.row_id)! - rowIndexById.get(b.row_id)! || a.column_start - b.column_start)
  const covered = new Set<string>()
  const hidden = new Set<string>()
  const keptGroupById = new Map(groups.map((g) => [g.id, g]))
  const drawn = (c: FigureCellRow): boolean => c.cell_group_id === null || keptGroupById.get(c.cell_group_id)?.primary_cell_id === c.id
  for (const cell of sorted) {
    if (!drawn(cell)) continue
    const r = rowIndexById.get(cell.row_id)!
    const slots: string[] = []
    for (let dr = 0; dr < cell.row_span; dr++) for (let dc = 0; dc < cell.column_span; dc++) slots.push(`${r + dr}:${cell.column_start + dc}`)
    if (slots.every((s) => !covered.has(s))) {
      slots.forEach((s) => covered.add(s))
      continue
    }
    const own = `${r}:${cell.column_start}`
    if (!covered.has(own)) {
      cell.column_span = 1
      cell.row_span = 1
      covered.add(own)
      repaired.push(`the cell at ${slotName(r, cell.column_start)} overlapped another cell; drawn as one cell`)
    } else {
      hidden.add(cell.id)
      repaired.push(`the cell at ${slotName(r, cell.column_start)} sat under another cell; not drawn`)
    }
  }
  const finalCells = cells.filter((c) => !hidden.has(c.id))
  return { contents: { ...input, cells: finalCells, groups }, repaired, problems }
}
