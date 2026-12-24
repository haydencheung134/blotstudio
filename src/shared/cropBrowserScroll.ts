// UI-4 (Prompt 147) - the pure rules of the crop browser's continuous scrolling: the incremental loader's append (no duplicates), when to ask for the next page, the visible
// range from the cards' positions and the `Showing a-b of N` text. No React, no DOM: CropBrowser measures its cards and feeds these functions; the tests pin them.

// Append a freshly loaded page to what is already shown: order kept, an id that is already present is skipped (a library change between two page loads can repeat a row).
export function appendUnique<T extends { annotationId: string }>(existing: readonly T[], incoming: readonly T[]): T[] {
  const seen = new Set(existing.map((item) => item.annotationId))
  const out = [...existing]
  for (const item of incoming) {
    if (seen.has(item.annotationId)) continue
    seen.add(item.annotationId)
    out.push(item)
  }
  return out
}

// How many items to request to REFRESH what is shown (after a crop edit): whole pages, never fewer than one page, so the next page index stays aligned.
export function refreshLimit(shown: number, pageSize: number): number {
  return Math.max(1, Math.ceil(Math.max(shown, 1) / pageSize)) * pageSize
}
// The page index of the next page to load once `shown` items are in the list.
export function nextPageIndex(shown: number, pageSize: number): number {
  return Math.floor(shown / pageSize)
}

export const LOAD_AHEAD_PX = 400
// Ask for the next page when the user is within `ahead` pixels of the end of what is loaded, more exists, and nothing is loading. A list that does not fill its viewport asks at
// once (so a tall pane never stays half empty).
export function needsNextPage(metrics: { scrollTop: number; clientHeight: number; scrollHeight: number }, shown: number, total: number, loading: boolean, ahead: number = LOAD_AHEAD_PX): boolean {
  if (loading || shown >= total) return false
  return metrics.scrollHeight - (metrics.scrollTop + metrics.clientHeight) <= ahead
}

// The first and last card (0-based, inclusive) that intersect the viewport [viewTop, viewBottom]; null when there are no cards. `rects` are the cards' tops / bottoms in the
// scroll container's content coordinates.
export function visibleIndexRange(rects: ReadonlyArray<{ top: number; bottom: number }>, viewTop: number, viewBottom: number): { first: number; last: number } | null {
  let first = -1
  let last = -1
  for (let i = 0; i < rects.length; i++) {
    if (rects[i].bottom > viewTop && rects[i].top < viewBottom) {
      if (first < 0) first = i
      last = i
    }
  }
  if (first < 0) {
    // nothing intersects (an empty gap): the nearest card above, so the indicator never reads blank
    if (rects.length === 0) return null
    let index = 0
    for (let i = 0; i < rects.length; i++) if (rects[i].bottom <= viewTop) index = i
    return { first: index, last: index }
  }
  return { first, last }
}

// `Showing 1-60 of 312`; `Showing 1 of 1`; nothing for an empty library.
export function indicatorText(range: { first: number; last: number } | null, total: number): string {
  if (total <= 0 || range === null) return ''
  const a = Math.min(range.first + 1, total)
  const b = Math.min(range.last + 1, total)
  return a === b ? `Showing ${a} of ${total}` : `Showing ${a}-${b} of ${total}`
}
