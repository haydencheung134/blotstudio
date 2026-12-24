// §10.0.2 (rev 213) — the pure rules behind the crop browser's four view modes, the recently-edited marker and grid keyboard
// navigation. No React, no DOM: the pane (CropBrowser.tsx) only renders what these decide, and the tests pin them.

export type CropBrowserViewMode = 'details' | 'list' | 'cards' | 'largeCards'

// The thumbnail size buckets (px) the main process renders: the existing 48 (List / Details), and two larger ones that are about
// twice the displayed size so they stay sharp on a 2x display (Grid ~72 px, Cards ~150 px).
// GA-4 (Prompt 186): the labels are Details, List, Grid (id `cards`), Cards (id `largeCards`). The ids are stored in settings.json and never change; only the labels do.
export type CropThumbnailBucket = 48 | 144 | 300
export const THUMBNAIL_BUCKETS: readonly CropThumbnailBucket[] = [48, 144, 300]

export interface CropBrowserModeSpec {
  mode: CropBrowserViewMode
  label: string
  // Crops per page in this mode (replaces the old single fixed 20). Named constants below.
  pageSize: number
  // Cards per row in this mode (1 = a single column).
  columns: number
  thumbnail: CropThumbnailBucket
}

export const DETAILS_PAGE_SIZE = 30
export const LIST_PAGE_SIZE = 20 // §7.2's original constant: List keeps today's page size
export const CARDS_PAGE_SIZE = 16
export const LARGE_CARDS_PAGE_SIZE = 8

// In slider order (left to right).
export const CROP_BROWSER_MODES: readonly CropBrowserModeSpec[] = [
  { mode: 'details', label: 'Details', pageSize: DETAILS_PAGE_SIZE, columns: 1, thumbnail: 48 },
  { mode: 'list', label: 'List', pageSize: LIST_PAGE_SIZE, columns: 1, thumbnail: 48 },
  { mode: 'cards', label: 'Grid', pageSize: CARDS_PAGE_SIZE, columns: 2, thumbnail: 144 },
  { mode: 'largeCards', label: 'Cards', pageSize: LARGE_CARDS_PAGE_SIZE, columns: 1, thumbnail: 300 }
]

export const DEFAULT_CROP_BROWSER_VIEW_MODE: CropBrowserViewMode = 'list'

export function modeSpec(mode: CropBrowserViewMode): CropBrowserModeSpec {
  return CROP_BROWSER_MODES.find((spec) => spec.mode === mode) ?? CROP_BROWSER_MODES[1]
}

// The 4-stop discrete slider: stop index <-> mode.
export function stopForMode(mode: CropBrowserViewMode): number {
  return Math.max(0, CROP_BROWSER_MODES.findIndex((spec) => spec.mode === mode))
}

export function modeForStop(stop: number): CropBrowserViewMode {
  const index = Math.max(0, Math.min(CROP_BROWSER_MODES.length - 1, Math.round(Number.isFinite(stop) ? stop : 1)))
  return CROP_BROWSER_MODES[index].mode
}

// UI-29 (Prompt 173): where each stop's tick and label sit. A range input's knob centre travels from half a knob in from the left to half a knob in from the right, so
// stop i of n is at  knob / 2 + (width - knob) x i / (n - 1).  The knob is drawn by the app (CropBrowser.css, --bs-crop-view-knob), so this is its REAL width, not an assumed
// inset. Labels: the first starts at its tick, the last ends at its tick, the middle ones are centred on theirs.
export const CROP_VIEW_KNOB_PX = 14
export function viewStopX(index: number, count: number, widthPx: number, knobPx: number = CROP_VIEW_KNOB_PX): number {
  return count < 2 ? widthPx / 2 : knobPx / 2 + ((widthPx - knobPx) * index) / (count - 1)
}
export function viewLabelAnchor(index: number, count: number): 'start' | 'middle' | 'end' {
  return index === 0 ? 'start' : index === count - 1 ? 'end' : 'middle'
}
// The same position as CSS for an element inside the track's box: `calc(var(--bs-crop-view-knob) / 2 + (100% - var(--bs-crop-view-knob)) * i / (n - 1))`.
export function viewStopCss(index: number, count: number): string {
  const f = count < 2 ? 0.5 : index / (count - 1)
  return `calc(var(--bs-crop-view-knob) / 2 + (100% - var(--bs-crop-view-knob)) * ${Number(f.toFixed(6))})`
}

// UI-29 follow-up (user decision 2026-12-07: "Nudge only on collision"): the labels' left edges in px. Each label sits on its tick (first starts at it, last ends at it, middle
// ones centred) whenever it fits; when two would come closer than `gap`, the MIDDLE label moves left just enough to clear (then right, if it would hit its left neighbour), and
// returns to its tick as the track widens. The first and last labels never move. With no room at all the labels may still touch (nothing is hidden).
export const CROP_VIEW_LABEL_GAP_PX = 4
export function placeViewLabels(trackWidthPx: number, labelWidthsPx: readonly number[], knobPx: number = CROP_VIEW_KNOB_PX, gapPx: number = CROP_VIEW_LABEL_GAP_PX): number[] {
  const n = labelWidthsPx.length
  const left = labelWidthsPx.map((w, i) => {
    const x = viewStopX(i, n, trackWidthPx, knobPx)
    const anchor = viewLabelAnchor(i, n)
    return anchor === 'start' ? x : anchor === 'end' ? x - w : x - w / 2
  })
  for (let i = n - 2; i >= 1; i--) left[i] = Math.min(left[i], left[i + 1] - gapPx - labelWidthsPx[i]) // clear the right neighbour (move left)
  for (let i = 1; i <= n - 2; i++) left[i] = Math.max(left[i], left[i - 1] + labelWidthsPx[i - 1] + gapPx) // clear the left neighbour (move right)
  return left
}

// Persisted value (app settings): anything missing or not one of the four modes means List.
export function normalizeCropBrowserViewMode(value: unknown): CropBrowserViewMode {
  return CROP_BROWSER_MODES.some((spec) => spec.mode === value) ? (value as CropBrowserViewMode) : DEFAULT_CROP_BROWSER_VIEW_MODE
}

// --- the recently-edited marker -------------------------------------------------------------------------------------------------
// The 3 most recently edited crops of the WHOLE library (the main process supplies their ids, newest first). Rank 1 is the newest.
export const RECENT_MARKER_COUNT = 3
const RECENT_OUTLINE_OPACITY: readonly number[] = [0.95, 0.6, 0.32]

export interface CropCardStates {
  // Armed for insertion (selectedId, §10.4).
  selected: boolean
  // "Pointed at" from a grid-cell click.
  highlighted: boolean
  // Just created (`--new`).
  isNew: boolean
}

export interface RecentMarker {
  rank: 1 | 2 | 3 | null
  // The teal outline's strength (0 = none). The outline is SUPPRESSED whenever another state already outlines / marks the card:
  // precedence, highest first — selected (armed) > highlighted > new > recent.
  outlineOpacity: number
  // The italic name is not an outline, so it survives every other state: it only says "recently edited".
  italic: boolean
}

export function recentMarker(recentIds: readonly string[], annotationId: string, states: CropCardStates): RecentMarker {
  const index = recentIds.slice(0, RECENT_MARKER_COUNT).indexOf(annotationId)
  if (index < 0) return { rank: null, outlineOpacity: 0, italic: false }
  const rank = (index + 1) as 1 | 2 | 3
  const otherState = states.selected || states.highlighted || states.isNew
  return { rank, outlineOpacity: otherState ? 0 : RECENT_OUTLINE_OPACITY[index], italic: true }
}

// --- arrow-key navigation over the page's cards ------------------------------------------------------------------------------
export type NavKey = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown' | 'Home' | 'End'
export const NAV_KEYS: readonly string[] = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']

// The next focused index for a key. `columns` = cards per row (1 in List / Details / Large cards, 2 in Cards). It never leaves the
// page [0, count): left / right move along a row and stop at its ends; up / down move by a whole row, and from a column that does
// not exist in a partial last row they land on that row's last card; Home / End are the first / last card of the page. A key that
// cannot move returns the same index.
export function nextCardIndex(index: number, key: NavKey, count: number, columns: number): number {
  if (count <= 0) return -1
  const cols = Math.max(1, columns)
  const current = Math.max(0, Math.min(count - 1, index))
  const row = Math.floor(current / cols)
  const lastRow = Math.floor((count - 1) / cols)
  switch (key) {
    case 'Home':
      return 0
    case 'End':
      return count - 1
    case 'ArrowLeft':
      return current % cols === 0 ? current : current - 1
    case 'ArrowRight':
      return current % cols === cols - 1 || current + 1 >= count ? current : current + 1
    case 'ArrowUp':
      return row === 0 ? current : current - cols
    case 'ArrowDown':
      if (row >= lastRow) return current
      return Math.min(current + cols, count - 1)
  }
}
