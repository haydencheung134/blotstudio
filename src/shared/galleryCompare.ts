// §10A.5 - Compare (up to 4): the layout switcher (1 / 2 side by side / 3 in a row / 2x2), slot assignment (fill in selection order, replace, swap, step
// through the list, the fifth figure refused), and the synced zoom / pan + `Same scale` maths. Pure.
import type { Size } from './galleryStitch'

export const MAX_COMPARE = 4
export type CompareLayout = 1 | 2 | 3 | 4 // 4 = 2x2
export const COMPARE_LAYOUTS: ReadonlyArray<{ layout: CompareLayout; label: string; columns: number }> = [
  { layout: 1, label: '1', columns: 1 },
  { layout: 2, label: '2 side by side', columns: 2 },
  { layout: 3, label: '3 in a row', columns: 3 },
  { layout: 4, label: '2 × 2', columns: 2 }
]
export const COMPARE_FULL_MESSAGE = 'Compare shows up to 4 figures. Remove one first.'

export type Slots = Array<string | null>

export function layoutForCount(count: number): CompareLayout {
  return Math.min(MAX_COMPARE, Math.max(1, Math.round(count))) as CompareLayout
}
export function columnsFor(layout: CompareLayout): number {
  return COMPARE_LAYOUTS.find((l) => l.layout === layout)?.columns ?? 1
}

// Starting a compare from checked figures (in selection order): 2-4 figures, one slot each. More than 4 is refused; none is refused too.
export function startCompare(ids: readonly string[]): { ok: true; layout: CompareLayout; slots: Slots } | { ok: false; message: string } {
  const unique = [...new Set(ids)]
  if (unique.length === 0) return { ok: false, message: 'Check at least one figure to compare.' }
  if (unique.length > MAX_COMPARE) return { ok: false, message: COMPARE_FULL_MESSAGE }
  const layout = layoutForCount(unique.length)
  return { ok: true, layout, slots: unique }
}

// Layout switch: shrinking keeps the first figures (the ones dropped are not lost - the caller still has the selection); growing adds empty slots.
export function changeLayout(slots: Slots, layout: CompareLayout): Slots {
  const next: Slots = slots.slice(0, layout)
  while (next.length < layout) next.push(null)
  return next
}

export function filledCount(slots: Slots): number {
  return slots.filter((s) => s !== null).length
}

// Adding a figure to a compare that is already open (e.g. via the picker on an empty slot): the first empty slot, else a new slot if the layout can grow.
export function addToCompare(slots: Slots, layout: CompareLayout, id: string): { ok: true; layout: CompareLayout; slots: Slots } | { ok: false; message: string } {
  if (slots.includes(id)) return { ok: true, layout, slots }
  const empty = slots.indexOf(null)
  if (empty >= 0) return { ok: true, layout, slots: slots.map((s, i) => (i === empty ? id : s)) }
  if (slots.length >= MAX_COMPARE) return { ok: false, message: COMPARE_FULL_MESSAGE }
  const grown = layoutForCount(slots.length + 1)
  return { ok: true, layout: grown, slots: [...slots, id] }
}

// Click a slot, pick a figure: it replaces that slot. A figure already shown in another slot swaps places instead of appearing twice.
export function replaceSlot(slots: Slots, index: number, id: string): Slots {
  if (index < 0 || index >= slots.length) return slots
  const at = slots.indexOf(id)
  const next = [...slots]
  if (at >= 0 && at !== index) next[at] = slots[index]
  next[index] = id
  return next
}

export function swapSlots(slots: Slots, a: number, b: number): Slots {
  if (a === b || a < 0 || b < 0 || a >= slots.length || b >= slots.length) return slots
  const next = [...slots]
  ;[next[a], next[b]] = [next[b], next[a]]
  return next
}

export function removeFromSlot(slots: Slots, index: number): Slots {
  return slots.map((s, i) => (i === index ? null : s))
}

// A slot's own `<-` / `->`: the neighbouring figure in the current list that is not already shown in another slot. Null at the ends.
export function stepSlot(slots: Slots, index: number, delta: -1 | 1, order: readonly string[]): string | null {
  const current = slots[index]
  const shown = new Set(slots.filter((s, i): s is string => s !== null && i !== index))
  let at = current === null ? (delta === 1 ? -1 : order.length) : order.indexOf(current)
  if (current !== null && at < 0) return null
  for (;;) {
    at += delta
    if (at < 0 || at >= order.length) return null
    if (!shown.has(order[at])) return order[at]
  }
}

// ---------- zoom / pan ----------
export interface ViewState {
  zoom: number // multiplier on the slot's base scale
  panX: number // px offset of the image centre from the cell centre
  panY: number
}
export const FIT_VIEW: ViewState = { zoom: 1, panX: 0, panY: 0 }
export const MIN_ZOOM = 0.25
export const MAX_ZOOM = 40
const CELL_PAD = 8

function fit(size: Size, cell: Size): number {
  const w = Math.max(1, cell.width - CELL_PAD * 2)
  const h = Math.max(1, cell.height - CELL_PAD * 2)
  return Math.min(w / Math.max(1, size.width), h / Math.max(1, size.height))
}

// The scale (screen px per FULL-resolution image px) each slot is drawn at when zoom = 1. Normally each figure is fitted to its own cell.
// `Same scale`: ONE scale for every slot - the one that fits the largest figure - so a figure that is physically smaller is drawn smaller
// (equal pixels per figure unit, because every full render is the same number of pixels per figure unit).
export function baseScales(sizes: ReadonlyArray<Size | null>, cell: Size, sameScale: boolean): number[] {
  const fits = sizes.map((s) => (s ? fit(s, cell) : 1))
  if (!sameScale) return fits
  const known = sizes.map((s, i) => (s ? fits[i] : null)).filter((v): v is number => v !== null)
  const common = known.length > 0 ? Math.min(...known) : 1
  return sizes.map(() => common)
}

export function slotPlacement(size: Size, base: number, cell: Size, view: ViewState): { x: number; y: number; scale: number } {
  const scale = base * view.zoom
  return { scale, x: (cell.width - size.width * scale) / 2 + view.panX, y: (cell.height - size.height * scale) / 2 + view.panY }
}

// Zoom about a point given relative to the CELL CENTRE (the point under the cursor stays put).
export function zoomView(view: ViewState, factor: number, px: number, py: number): ViewState {
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, view.zoom * factor))
  const k = zoom / view.zoom
  return { zoom, panX: px - (px - view.panX) * k, panY: py - (py - view.panY) * k }
}

export function panView(view: ViewState, dx: number, dy: number): ViewState {
  return { ...view, panX: view.panX + dx, panY: view.panY + dy }
}

// Synced: one view drives every slot. Unsynced: each slot has its own, and an interaction changes only that slot's.
export function applyToViews(views: readonly ViewState[], index: number, next: ViewState, synced: boolean): ViewState[] {
  return views.map((v, i) => (synced || i === index ? next : v))
}
