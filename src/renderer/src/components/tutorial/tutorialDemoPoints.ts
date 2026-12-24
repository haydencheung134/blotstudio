// Prompt 199 (spec Rev 297 TU-11) - where the tutorial's demo cursor goes. A point names a `data-tutorial` zone (its first visible match) and, optionally, one element
// inside it (`selector`); a point can also name a registered area, for a thing with no element of its own (a cell of the figure canvas). Resolved at the moment it is
// needed: the layout may have moved since the step was written. Nothing here changes the page.
import { TUTORIAL_TARGET_ATTRIBUTE } from '../../../../shared/tutorialSteps'
import type { DemoPoint, Pt } from '../../../../shared/tutorialDemo'

export interface DemoRect {
  left: number
  top: number
  width: number
  height: number
}

const areas = new Map<string, () => DemoRect | null>()

// a component registers an area it can measure (`first-empty-cell`); the returned function removes it again
export function registerDemoArea(name: string, box: () => DemoRect | null): () => void {
  areas.set(name, box)
  return () => {
    if (areas.get(name) === box) areas.delete(name)
  }
}

// Prompt 211: a read-only seam for the real-app tests (like the demo clock): the box a registered area measures now, in viewport pixels (null when it is not on screen)
if (typeof window !== 'undefined') (window as unknown as { __BS_TUTORIAL_AREA_BOX?: (name: string) => DemoRect | null }).__BS_TUTORIAL_AREA_BOX = (name) => areas.get(name)?.() ?? null

function visibleBox(el: Element): DemoRect | null {
  const r = el.getBoundingClientRect()
  return r.width > 0 && r.height > 0 ? { left: r.left, top: r.top, width: r.width, height: r.height } : null
}

// Prompt 210 (TU-26, TU-32): the element a point names (null for a registered area or nothing on screen), so a point outside the window can be scrolled into view
export function resolveDemoElement(point: DemoPoint): Element | null {
  if (point.zone === 'document') {
    const el = point.selector ? document.querySelector(point.selector) : null
    return el && visibleBox(el) ? el : null
  }
  if (areas.has(point.zone)) return null
  for (const zone of document.querySelectorAll<HTMLElement>(`[${TUTORIAL_TARGET_ATTRIBUTE}="${point.zone}"]`)) {
    if (!visibleBox(zone)) continue
    if (point.selector === undefined) return zone
    const inner = zone.querySelector(point.selector)
    if (inner && visibleBox(inner)) return inner
  }
  return null
}

// the box a point names (its zone, its element inside the zone, or a registered area), or null when it is not on screen; measured now
export function resolveDemoBox(point: DemoPoint): DemoRect | null {
  const area = areas.get(point.zone)
  if (area && point.zone !== 'document') return area()
  const el = resolveDemoElement(point)
  return el ? visibleBox(el) : null
}

// the viewport point a demo point names, or null when its zone (or the element inside it) is not on screen
export function resolveDemoPoint(point: DemoPoint): Pt | null {
  const box = resolveDemoBox(point)
  if (!box) return null
  return { x: box.left + box.width * (point.x ?? 0.5), y: box.top + box.height * (point.y ?? 0.5) }
}

// Prompt 227 (spec Rev 302 TU-67): a figure cell's alignment handle dragged by the demo. The figure registers how it shows that drag (its own live preview of a handle drag: the
// crop window turns and the MW labels follow; nothing is written) and how it selects a cell named by a registered area (the step's `fillSelects`, so the cell's handles show).
// `from` / `at` are viewport points; `null` ends the preview (the figure is drawn from its data again).
type CellDragView = (drag: { from: Pt; at: Pt } | null) => void
let cellDragView: CellDragView | null = null
export function registerDemoCellDrag(view: CellDragView): () => void {
  cellDragView = view
  return () => {
    if (cellDragView === view) cellDragView = null
  }
}
export function showDemoCellDrag(drag: { from: Pt; at: Pt } | null): void {
  cellDragView?.(drag)
}
const cellSelectors = new Map<string, () => boolean>()
export function registerDemoCellSelect(name: string, select: () => boolean): () => void {
  cellSelectors.set(name, select)
  return () => {
    if (cellSelectors.get(name) === select) cellSelectors.delete(name)
  }
}
// selects the cell a registered area names; false when it is not on screen (yet)
export function selectDemoCell(name: string): boolean {
  return cellSelectors.get(name)?.() ?? false
}
