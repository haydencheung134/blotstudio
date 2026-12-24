// rev 232 - the Gallery's ONE main area: `All` (the thumbnail grid) or 1-4 figure slots. This is the pure slot reducer: fill from the film strip,
// drop / swap / empty, layout changes (filled slots keep their order), the right-click `Compare` mapping. No React, no DB.
export type ViewMode = 'all' | 1 | 2 | 3 | 4 // 4 = 2x2
export const VIEW_MODES: readonly ViewMode[] = ['all', 1, 2, 3, 4]
export const MAX_SLOTS = 4
const VIEW_TOOLTIPS: Record<string, string> = { all: 'All figures', 1: '1 figure', 2: '2 figures', 3: '3 figures', 4: '4 figures' }

export function isViewMode(v: unknown): v is ViewMode {
  return v === 'all' || v === 1 || v === 2 || v === 3 || v === 4
}
export function viewTooltip(mode: ViewMode): string {
  return VIEW_TOOLTIPS[String(mode)]
}

export type SlotList = Array<string | null> // always MAX_SLOTS long; only the first `shownCount(mode)` are on screen

export interface ViewState {
  mode: ViewMode
  slots: SlotList
  active: number
}

export const INITIAL_VIEW: ViewState = { mode: 'all', slots: [null, null, null, null], active: 0 }

export function shownCount(mode: ViewMode): number {
  return mode === 'all' ? 0 : mode
}
export function columnsOf(mode: ViewMode): number {
  return mode === 1 ? 1 : mode === 2 ? 2 : mode === 3 ? 3 : mode === 4 ? 2 : 1
}
export function shownSlots(s: ViewState): Array<string | null> {
  return s.slots.slice(0, shownCount(s.mode))
}

function pad(list: Array<string | null>): SlotList {
  const out = list.slice(0, MAX_SLOTS)
  while (out.length < MAX_SLOTS) out.push(null)
  return out
}

// A layout switch keeps the filled slots, in order, packed to the front; what no longer fits is dropped from view. `All` keeps the slots as they were.
export function setMode(s: ViewState, mode: ViewMode): ViewState {
  if (mode === s.mode) return s
  if (mode === 'all') return { ...s, mode }
  const activeId = s.slots[s.active] ?? null
  const filled = s.slots.filter((x): x is string => x !== null).slice(0, mode)
  const slots = pad(filled)
  const at = activeId ? slots.indexOf(activeId) : -1
  return { mode, slots, active: at >= 0 ? at : Math.min(s.active, mode - 1) }
}

export function activate(s: ViewState, index: number): ViewState {
  const n = shownCount(s.mode)
  return index >= 0 && index < n && index !== s.active ? { ...s, active: index } : s
}

// One click on a strip card: an already-shown figure just becomes active (never in two slots); otherwise the first free slot; all full = the ACTIVE slot.
export function fillFromStrip(s: ViewState, id: string): ViewState {
  const n = shownCount(s.mode)
  if (n === 0) return s
  const shown = s.slots.slice(0, n)
  const existing = shown.indexOf(id)
  if (existing >= 0) return activate(s, existing)
  const free = shown.indexOf(null)
  const target = free >= 0 ? free : Math.min(s.active, n - 1)
  const slots = [...s.slots]
  slots[target] = id
  return { ...s, slots, active: target }
}

// Drag a strip card onto a slot: it occupies / replaces that slot; a figure already shown in ANOTHER slot swaps places instead of appearing twice.
export function dropOnSlot(s: ViewState, id: string, index: number): ViewState {
  const n = shownCount(s.mode)
  if (index < 0 || index >= n) return s
  const slots = [...s.slots]
  const at = slots.slice(0, n).indexOf(id)
  if (at >= 0 && at !== index) slots[at] = slots[index]
  slots[index] = id
  return { ...s, slots, active: index }
}

// Drag one slot onto another.
export function swapSlots(s: ViewState, a: number, b: number): ViewState {
  const n = shownCount(s.mode)
  if (a === b || a < 0 || b < 0 || a >= n || b >= n) return s
  const slots = [...s.slots]
  ;[slots[a], slots[b]] = [slots[b], slots[a]]
  return { ...s, slots, active: s.active === a ? b : s.active === b ? a : s.active }
}

export function emptySlot(s: ViewState, index: number): ViewState {
  const n = shownCount(s.mode)
  if (index < 0 || index >= n || s.slots[index] === null) return s
  const slots = [...s.slots]
  slots[index] = null
  return { ...s, slots }
}

// Double-click a card in `All` (or `Open`): layout 1 with that figure.
export function openSingle(s: ViewState, id: string): ViewState {
  return dropOnSlot(setMode(s, 1), id, 0)
}

// Right-click `Compare`: the layout matching the checked count (2-4; with 0 or 1 checked, 2), the checked figures filling the slots in selection order.
export function compareChecked(s: ViewState, ids: readonly string[]): ViewState {
  void s
  const unique = [...new Set(ids)].slice(0, MAX_SLOTS)
  const mode = (unique.length >= 2 ? unique.length : 2) as ViewMode
  return { mode, slots: pad(unique), active: 0 }
}

// A slot's own previous / next: replaces that slot's figure (a figure shown elsewhere swaps).
export function stepSlotTo(s: ViewState, index: number, id: string): ViewState {
  return dropOnSlot(s, id, index)
}

// Figures that no longer exist are dropped from the slots.
export function pruneSlots(s: ViewState, exists: (id: string) => boolean): ViewState {
  if (s.slots.every((x) => x === null || exists(x))) return s
  return { ...s, slots: s.slots.map((x) => (x !== null && !exists(x) ? null : x)) }
}

// What the history compares: the layout and the slot assignment (the active slot alone is not an undoable change).
export function sameContent(a: ViewState, b: ViewState): boolean {
  return a.mode === b.mode && a.slots.length === b.slots.length && a.slots.every((x, i) => x === b.slots[i])
}
