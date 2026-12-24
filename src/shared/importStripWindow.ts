// SC-7 (Prompt 156) - windowing of the Import strip's folder listing, PURE. Rows have one fixed height, so the mounted range is exact: the rows in the viewport plus a buffer above and
// below; two padding values stand in for the rows that are not mounted so the scrollbar and the scroll position are those of the full list.
export const IMPORT_ROW_HEIGHT = 28 // px: the row's fixed height (`.bs-import-strip-listing .bs-filenav-entry` is forced to it)
export const IMPORT_BUFFER_ROWS = 8

export interface WindowedRows {
  start: number // first mounted index
  end: number // one past the last mounted index
  top: number // px of padding for the rows above
  bottom: number // px of padding for the rows below
  total: number
}
export function windowedRows(scrollTop: number, viewportHeight: number, total: number, rowHeight: number = IMPORT_ROW_HEIGHT, buffer: number = IMPORT_BUFFER_ROWS): WindowedRows {
  if (total <= 0) return { start: 0, end: 0, top: 0, bottom: 0, total: 0 }
  const first = Math.max(0, Math.floor(Math.max(0, scrollTop) / rowHeight))
  const visible = Math.max(1, Math.ceil(Math.max(0, viewportHeight) / rowHeight) + 1)
  const start = Math.min(total - 1, Math.max(0, first - buffer))
  const end = Math.min(total, first + visible + buffer)
  return { start, end: Math.max(end, start + 1), top: start * rowHeight, bottom: (total - Math.max(end, start + 1)) * rowHeight, total }
}
// where to scroll so that row `index` is fully visible (null = already visible); used by keyboard navigation
export function scrollToReveal(index: number, scrollTop: number, viewportHeight: number, rowHeight: number = IMPORT_ROW_HEIGHT): number | null {
  const top = index * rowHeight
  const bottom = top + rowHeight
  if (top < scrollTop) return top
  if (bottom > scrollTop + viewportHeight) return bottom - viewportHeight
  return null
}
