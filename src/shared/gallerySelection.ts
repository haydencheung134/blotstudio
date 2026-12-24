// §10A.5 - Gallery multi-selection: a set of figure ids, with Ctrl/Cmd toggle, Shift range (in the CURRENT sorted order), select-all, and pruning when the
// result list changes (a selected figure that is filtered away is dropped, so nothing invisible can be copied). Pure.

export interface Selection {
  ids: ReadonlySet<string>
  anchor: string | null // the figure a Shift-click range starts from
}

export const EMPTY_SELECTION: Selection = { ids: new Set(), anchor: null }

export function toggleSelection(sel: Selection, id: string): Selection {
  const ids = new Set(sel.ids)
  if (ids.has(id)) ids.delete(id)
  else ids.add(id)
  return { ids, anchor: id }
}

// Shift-click: every figure between the anchor and `id` (inclusive) in `order`, ADDED to what is already selected. No anchor yet = just `id`.
export function selectRange(sel: Selection, order: readonly string[], id: string): Selection {
  const to = order.indexOf(id)
  if (to < 0) return sel
  const from = sel.anchor === null ? -1 : order.indexOf(sel.anchor)
  if (from < 0) return { ids: new Set([...sel.ids, id]), anchor: id }
  const [lo, hi] = from <= to ? [from, to] : [to, from]
  return { ids: new Set([...sel.ids, ...order.slice(lo, hi + 1)]), anchor: sel.anchor }
}

export function selectAll(order: readonly string[]): Selection {
  return { ids: new Set(order), anchor: order[0] ?? null }
}

// Keeps only the figures still in the result list. Returns the SAME object when nothing changed (so React does not re-render).
export function pruneSelection(sel: Selection, order: readonly string[]): Selection {
  if (sel.ids.size === 0) return sel
  const present = new Set(order)
  const kept = [...sel.ids].filter((id) => present.has(id))
  if (kept.length === sel.ids.size) return sel
  return { ids: new Set(kept), anchor: sel.anchor !== null && present.has(sel.anchor) ? sel.anchor : null }
}

// The selected figures in the current sort order (what Copy / Save / Compare use).
export function orderedSelection(sel: Selection, order: readonly string[]): string[] {
  return order.filter((id) => sel.ids.has(id))
}

// What a right-click acts on: the whole checked set when the clicked figure is in it, otherwise just that figure.
export function actionTargets(sel: Selection, order: readonly string[], clickedId: string): string[] {
  return sel.ids.has(clickedId) ? orderedSelection(sel, order) : [clickedId]
}

// UI-36 (Prompt 173) - Gallery select mode. The toolbar's `Select` turns it on; ticking any figure turns it on too (a tick box shows on every card while it is on).
// While it is on, a plain click on a grid card ticks / unticks it. Leaving it (`Done`, the bar's `Clear`, Escape) clears the ticks.
export function gallerySelecting(selectMode: boolean, checkedCount: number): boolean {
  return selectMode || checkedCount > 0
}
// a plain (no modifier) click on a grid card: in select mode it toggles the tick; otherwise it only moves the focus (null)
export function plainCardClick(selecting: boolean): 'toggle' | null {
  return selecting ? 'toggle' : null
}
