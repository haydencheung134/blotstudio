// §10A.2 - virtualised grid maths: groups -> a flat list of absolutely positioned rows (a header row per group, then card rows), and which rows are
// on screen. Fixed row heights keep this O(log n) and free of measuring. Pure.

export interface GridRow {
  kind: 'header' | 'cards'
  top: number
  height: number
  groupKey: string
  label: string // headers
  groupCount: number // headers: items in the group
  flatStart: number // cards: index of the first card of the row in the flat item list
  length: number // cards: how many cards in this row
}

export interface GridLayout {
  rows: GridRow[]
  total: number
  columns: number
}

export const GRID_GAP = 14
export const GRID_HEADER_HEIGHT = 34
export const GRID_PAD = 16

export function columnsFor(containerWidth: number, cardWidth: number, gap = GRID_GAP, pad = GRID_PAD): number {
  return Math.max(1, Math.floor((containerWidth - pad * 2 + gap) / (cardWidth + gap)))
}

export function buildGridRows(
  groups: ReadonlyArray<{ key: string; label: string; count: number }>,
  columns: number,
  cardHeight: number,
  showHeaders: boolean,
  gap = GRID_GAP
): GridLayout {
  const rows: GridRow[] = []
  let top = GRID_PAD
  let flat = 0
  for (const g of groups) {
    if (g.count === 0) continue
    if (showHeaders) {
      rows.push({ kind: 'header', top, height: GRID_HEADER_HEIGHT, groupKey: g.key, label: g.label, groupCount: g.count, flatStart: flat, length: 0 })
      top += GRID_HEADER_HEIGHT
    }
    for (let i = 0; i < g.count; i += columns) {
      const length = Math.min(columns, g.count - i)
      rows.push({ kind: 'cards', top, height: cardHeight, groupKey: g.key, label: '', groupCount: g.count, flatStart: flat + i, length })
      top += cardHeight + gap
    }
    flat += g.count
  }
  return { rows, total: top + GRID_PAD - gap, columns }
}

// Indices (inclusive start, exclusive end) of the rows to mount for the viewport, with `overscan` px above and below.
export function visibleRows(layout: GridLayout, scrollTop: number, viewport: number, overscan = 200): { start: number; end: number } {
  const { rows } = layout
  if (rows.length === 0 || viewport <= 0) return { start: 0, end: 0 }
  const from = scrollTop - overscan
  const to = scrollTop + viewport + overscan
  let lo = 0
  let hi = rows.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (rows[mid].top + rows[mid].height < from) lo = mid + 1
    else hi = mid
  }
  const start = lo
  let end = start
  while (end < rows.length && rows[end].top <= to) end += 1
  return { start, end }
}

// The row holding flat card index `index`, and the scrollTop that brings it fully into view (or the current one when it already is).
export function rowForFlatIndex(layout: GridLayout, index: number): GridRow | null {
  for (const row of layout.rows) if (row.kind === 'cards' && index >= row.flatStart && index < row.flatStart + row.length) return row
  return null
}
export function scrollToReveal(row: GridRow, scrollTop: number, viewport: number, headerInset = 0): number {
  if (row.top - headerInset < scrollTop) return Math.max(0, row.top - headerInset - GRID_PAD)
  if (row.top + row.height > scrollTop + viewport) return row.top + row.height - viewport + GRID_PAD
  return scrollTop
}

// The group header that should be pinned at the top for this scroll position (the last header at or above it), or null.
export function stickyHeader(layout: GridLayout, scrollTop: number): GridRow | null {
  let found: GridRow | null = null
  for (const row of layout.rows) {
    if (row.kind !== 'header') continue
    if (row.top <= scrollTop) found = row
    else break
  }
  return found
}
