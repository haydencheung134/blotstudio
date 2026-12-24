// §7.1.2 (rev 205) — what a sortable column header's triangle indicator shows. Pure; the header (TreeColumnHeader.tsx) only
// renders this. Not the active sort: BOTH triangles (▲ over ▼, muted). Active ascending: a single ▲. Active descending: a
// single ▼ (both in the stronger colour). Clicking is unchanged (treeSort.clickColumn).

export type SortIndicatorState = 'inactive' | 'asc' | 'desc'
export type AriaSortValue = 'none' | 'ascending' | 'descending'

export interface SortIndicator {
  state: SortIndicatorState
  ariaSort: AriaSortValue
  showUp: boolean
  showDown: boolean
  // true = the stronger colour (the active column); false = muted.
  strong: boolean
}

export function sortIndicatorFor(
  sortColumns: readonly { field: string; direction: 'asc' | 'desc' }[],
  field: string
): SortIndicator {
  const column = sortColumns.find((c) => c.field === field)
  if (!column) return { state: 'inactive', ariaSort: 'none', showUp: true, showDown: true, strong: false }
  return column.direction === 'asc'
    ? { state: 'asc', ariaSort: 'ascending', showUp: true, showDown: false, strong: true }
    : { state: 'desc', ariaSort: 'descending', showUp: false, showDown: true, strong: true }
}
