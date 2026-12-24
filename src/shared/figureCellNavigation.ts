// §10.7.1 (rev 236) — Excel-style keyboard navigation of the figure grid, as PURE functions (no React, no DOM, no database).
// A merged group is ONE cell (a `NavBlock`: its top-left raw coordinate plus its spans); everything returns block ids. The grid is addressed
// by raw (row, column) coordinates exactly like the selection model (`cellKey(row, column)`), so a result block converts to the selection
// rectangle with `rectOfBlock` / `snapRect`.
//
// Conventions (documented because they are choices):
//  - A move leaves a block from its edge in the direction of travel, along the row/column of its TOP-LEFT cell (no remembered column intent).
//  - A coordinate with no block (a gap) is skipped in the direction of travel; no block at all in that direction means the edge: stay.
//  - Ctrl+arrow follows the spreadsheet rule over `occupied` blocks (non-empty content): from an occupied cell next to an occupied cell, go
//    to the last occupied one before a gap; otherwise go to the next occupied cell; none means the last block at the grid edge.
//  - Tab / Shift+Tab walk across the row and wrap to the next / previous row; at the very first / last cell they stay.

export interface NavBlock {
  id: string
  row: number
  column: number
  rowSpan: number
  columnSpan: number
  // The cell holds something (text, a crop, a shape): the Ctrl+arrow rule jumps over runs of occupied cells.
  occupied: boolean
}

export interface NavGrid {
  rowCount: number
  columnCount: number
  blocks: readonly NavBlock[]
}

export interface NavRect {
  r0: number
  r1: number
  c0: number
  c1: number
}

export type NavDirection = 'up' | 'down' | 'left' | 'right'

export function rectOfBlock(block: NavBlock): NavRect {
  return { r0: block.row, r1: block.row + block.rowSpan - 1, c0: block.column, c1: block.column + block.columnSpan - 1 }
}

interface Index {
  at: (row: number, column: number) => NavBlock | null
  byId: (id: string) => NavBlock | null
}

function indexOf(grid: NavGrid): Index {
  const cells = new Map<number, NavBlock>()
  const byId = new Map<string, NavBlock>()
  for (const block of grid.blocks) {
    byId.set(block.id, block)
    for (let r = block.row; r < block.row + block.rowSpan; r++) {
      for (let c = block.column; c < block.column + block.columnSpan; c++) cells.set(r * 100000 + c, block)
    }
  }
  return {
    at: (row, column) => (row < 0 || column < 0 || row >= grid.rowCount || column >= grid.columnCount ? null : (cells.get(row * 100000 + column) ?? null)),
    byId: (id) => byId.get(id) ?? null
  }
}

function step(index: Index, grid: NavGrid, from: NavBlock, direction: NavDirection): NavBlock | null {
  let row = from.row
  let column = from.column
  if (direction === 'right') column = from.column + from.columnSpan
  else if (direction === 'left') column = from.column - 1
  else if (direction === 'down') row = from.row + from.rowSpan
  else row = from.row - 1
  const dRow = direction === 'down' ? 1 : direction === 'up' ? -1 : 0
  const dCol = direction === 'right' ? 1 : direction === 'left' ? -1 : 0
  while (row >= 0 && column >= 0 && row < grid.rowCount && column < grid.columnCount) {
    const found = index.at(row, column)
    if (found && found.id !== from.id) return found
    row += dRow
    column += dCol
  }
  return null
}

// One arrow press: the neighbouring block, or null at the edge (the caller leaves the selection where it is).
export function move(grid: NavGrid, activeId: string, direction: NavDirection): string | null {
  const index = indexOf(grid)
  const from = index.byId(activeId)
  if (!from) return null
  return step(index, grid, from, direction)?.id ?? null
}

// Grows the rectangle to whole merged blocks until no block is only partly inside it.
export function snapRect(grid: NavGrid, rect: NavRect): NavRect {
  let current = { ...rect }
  for (;;) {
    let grown = false
    for (const block of grid.blocks) {
      const b = rectOfBlock(block)
      const intersects = b.r0 <= current.r1 && b.r1 >= current.r0 && b.c0 <= current.c1 && b.c1 >= current.c0
      if (!intersects) continue
      const next = { r0: Math.min(current.r0, b.r0), r1: Math.max(current.r1, b.r1), c0: Math.min(current.c0, b.c0), c1: Math.max(current.c1, b.c1) }
      if (next.r0 !== current.r0 || next.r1 !== current.r1 || next.c0 !== current.c0 || next.c1 !== current.c1) {
        current = next
        grown = true
      }
    }
    if (!grown) return current
  }
}

function boundingRect(a: NavRect, b: NavRect): NavRect {
  return { r0: Math.min(a.r0, b.r0), r1: Math.max(a.r1, b.r1), c0: Math.min(a.c0, b.c0), c1: Math.max(a.c1, b.c1) }
}

export interface ExtendResult {
  focusId: string
  rect: NavRect
}

// Shift+arrow: the FOCUS end moves one block, the anchor stays; the range is the snapped bounding box of both. At the edge nothing changes
// (the current range is returned so the caller can still repaint it).
export function extend(grid: NavGrid, anchorId: string, focusId: string, direction: NavDirection): ExtendResult | null {
  const index = indexOf(grid)
  const anchor = index.byId(anchorId)
  const focus = index.byId(focusId)
  if (!anchor || !focus) return null
  const next = step(index, grid, focus, direction) ?? focus
  return { focusId: next.id, rect: snapRect(grid, boundingRect(rectOfBlock(anchor), rectOfBlock(next))) }
}

// The range for an anchor and focus that are already known (used to repaint without moving).
export function rangeOf(grid: NavGrid, anchorId: string, focusId: string): NavRect | null {
  const index = indexOf(grid)
  const anchor = index.byId(anchorId)
  const focus = index.byId(focusId)
  if (!anchor || !focus) return null
  return snapRect(grid, boundingRect(rectOfBlock(anchor), rectOfBlock(focus)))
}

// Ctrl+arrow (and, with Shift, the target of an extending jump). Always returns a block; it is `activeId` itself when already at the edge.
export function jump(grid: NavGrid, activeId: string, direction: NavDirection): string | null {
  const index = indexOf(grid)
  const from = index.byId(activeId)
  if (!from) return null
  const first = step(index, grid, from, direction)
  if (!first) return from.id
  if (from.occupied && first.occupied) {
    let last = first
    for (;;) {
      const next = step(index, grid, last, direction)
      if (!next || !next.occupied) return last.id
      last = next
    }
  }
  let probe: NavBlock | null = first
  let last = first
  while (probe) {
    if (probe.occupied) return probe.id
    last = probe
    probe = step(index, grid, probe, direction)
  }
  return last.id
}

export type NavEdge = 'rowStart' | 'rowEnd' | 'gridStart' | 'gridEnd'

// Home / End (the row's first / last cell) and Ctrl+Home / Ctrl+End (the grid's first / last cell).
export function edge(grid: NavGrid, activeId: string, which: NavEdge): string | null {
  const index = indexOf(grid)
  const from = index.byId(activeId)
  if (!from) return null
  if (which === 'rowStart') {
    for (let c = 0; c < grid.columnCount; c++) {
      const b = index.at(from.row, c)
      if (b) return b.id
    }
    return from.id
  }
  if (which === 'rowEnd') {
    for (let c = grid.columnCount - 1; c >= 0; c--) {
      const b = index.at(from.row, c)
      if (b) return b.id
    }
    return from.id
  }
  if (which === 'gridStart') {
    for (let r = 0; r < grid.rowCount; r++) for (let c = 0; c < grid.columnCount; c++) {
      const b = index.at(r, c)
      if (b) return b.id
    }
    return from.id
  }
  for (let r = grid.rowCount - 1; r >= 0; r--) for (let c = grid.columnCount - 1; c >= 0; c--) {
    const b = index.at(r, c)
    if (b) return b.id
  }
  return from.id
}

// Tab (backwards = Shift+Tab): next block along the row, wrapping to the next row's first block; null at the very last (first) cell.
export function tab(grid: NavGrid, activeId: string, backwards: boolean): string | null {
  const index = indexOf(grid)
  const from = index.byId(activeId)
  if (!from) return null
  const sideways = step(index, grid, from, backwards ? 'left' : 'right')
  if (sideways) return sideways.id
  if (!backwards) {
    for (let r = from.row + 1; r < grid.rowCount; r++) for (let c = 0; c < grid.columnCount; c++) {
      const b = index.at(r, c)
      if (b && b.id !== from.id) return b.id
    }
    return null
  }
  for (let r = from.row - 1; r >= 0; r--) for (let c = grid.columnCount - 1; c >= 0; c--) {
    const b = index.at(r, c)
    if (b && b.id !== from.id) return b.id
  }
  return null
}

// The block covering a raw (row, column) coordinate (a click can land on any cell of a merge), or null.
export function blockAtCoordinate(grid: NavGrid, row: number, column: number): NavBlock | null {
  for (const block of grid.blocks) {
    if (row >= block.row && row < block.row + block.rowSpan && column >= block.column && column < block.column + block.columnSpan) return block
  }
  return null
}
