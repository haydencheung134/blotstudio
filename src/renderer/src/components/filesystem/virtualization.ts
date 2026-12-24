// §7.1.1 Tree virtualization — exact algorithm.

export const ROW_HEIGHT = 28 // px, fixed [design decision]
export const BUFFER_ROWS = 5 // extra rows mounted above/below the visible range

export interface RowRange {
  start: number
  end: number
}

export function visibleRowRange(scrollTop: number, viewportHeight: number, totalRows: number): RowRange {
  const firstVisible = Math.floor(scrollTop / ROW_HEIGHT)
  const visibleCount = Math.ceil(viewportHeight / ROW_HEIGHT)
  const start = Math.max(0, firstVisible - BUFFER_ROWS)
  const end = Math.min(totalRows, firstVisible + visibleCount + BUFFER_ROWS)
  return { start, end }
}
