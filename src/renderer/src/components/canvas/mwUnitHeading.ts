import type { MwUnit } from '../../../../shared/mwUnits'
import type { MwMarkLayoutItem } from '../../../../shared/mwMarkGeometry'
import { SIZE_LABEL_HEIGHT, SIZE_LABEL_SIDES, textWidth } from './ladderLayout'

// LW-5 (Prompt 336, spec Rev 354): on the blot the unit stands above a column of size labels (the labels of one crop side). FX-2 (Prompt 341, Rev 358): once per blot, as an
// image has one unit: above the topmost column (equal: the left one) of those with a label in view. It is looked for above the column's top label, moving up past any label in
// the way; where that is cut off by the top of the canvas it stands beside that label on its outer side, else under the column. It never
// covers a label. Labels the user dragged away do not carry the heading while the column has another one, but it keeps clear of them. Pure: pane pixels in, pane pixels out.

export const NO_SIZE = 'No size'
const HEADING_HEIGHT = 26
const HEADING_SIDES = 12 // padding (SizeLabel.css, MwValueBubble.css)
const SPACE = 4
const EQUAL = 1 // px: columns that start this close count as equally high

export interface HeadingLabel {
  layout: MwMarkLayoutItem
  x: number // the label's inner edge, vertically its middle, in the pane
  y: number
  text: string // what the label shows
  valued: boolean
  dragged: boolean
}

export interface UnitHeading {
  x: number // the heading's middle in the pane
  y: number
  width: number
  rotationDeg: number
}

interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

const turn = (x: number, y: number, deg: number): { x: number; y: number } => {
  const rad = (deg * Math.PI) / 180
  return { x: x * Math.cos(rad) - y * Math.sin(rad), y: x * Math.sin(rad) + y * Math.cos(rad) }
}
const around = (points: Array<{ x: number; y: number }>): Box => ({
  left: Math.min(...points.map((p) => p.x)),
  top: Math.min(...points.map((p) => p.y)),
  right: Math.max(...points.map((p) => p.x)),
  bottom: Math.max(...points.map((p) => p.y))
})
const corners = (b: Box): Array<{ x: number; y: number }> => [{ x: b.left, y: b.top }, { x: b.right, y: b.top }, { x: b.right, y: b.bottom }, { x: b.left, y: b.bottom }]
const meet = (a: Box, b: Box): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

export function sizeLabelWidth(text: string): number {
  return Math.max(16, textWidth(text, 400)) + SIZE_LABEL_SIDES
}

// the label's box in a frame turned by `deg` (the labels of one crop are upright in the crop's own frame)
function labelBox(label: HeadingLabel, deg: number): Box {
  const w = sizeLabelWidth(label.text)
  const own: Box = { left: label.layout.side === 'left' ? -w : 0, right: label.layout.side === 'left' ? 0 : w, top: -SIZE_LABEL_HEIGHT / 2, bottom: SIZE_LABEL_HEIGHT / 2 }
  return around(corners(own).map((c) => {
    const p = turn(c.x, c.y, label.layout.rotationDeg)
    return turn(label.x + p.x, label.y + p.y, -deg)
  }))
}

export function mwUnitHeading(labels: readonly HeadingLabel[], unit: MwUnit | null, pane: { width: number; height: number; top: number }): UnitHeading | null {
  if (unit === null) return null
  const width = Math.max(22, textWidth(unit, 700, 17)) + HEADING_SIDES
  const columns = new Map<string, HeadingLabel[]>()
  for (const label of labels) {
    const key = `${label.layout.cropId ?? 'none'}:${label.layout.side}`
    columns.set(key, [...(columns.get(key) ?? []), label])
  }
  const inView = (label: HeadingLabel): boolean => label.y >= pane.top && label.y <= pane.height && label.x >= 0 && label.x <= pane.width
  const valued = [...columns.values()].filter((column) => column.some((label) => label.valued))
  const shown = valued.filter((column) => column.some(inView))
  const starts = (shown.length > 0 ? shown : valued).map((column) => {
    const still = column.filter((label) => !label.dragged)
    const own = still.length > 0 ? still : column
    return { column, top: Math.min(...own.map((label) => label.y)), left: Math.min(...own.map((label) => label.x)) }
  })
  if (starts.length === 0) return null
  const highest = Math.min(...starts.map((start) => start.top))
  const { column } = starts.filter((start) => start.top <= highest + EQUAL).reduce((a, b) => (b.left < a.left ? b : a))

  const deg = column[0].layout.rotationDeg
  const own = column.map((label) => ({ label, box: labelBox(label, deg) })).sort((a, b) => a.box.top - b.box.top)
  const onScreen = own.filter(({ label }) => inView(label))
  const first = onScreen.find(({ label }) => !label.dragged) ?? own.find(({ label }) => !label.dragged) ?? onScreen[0] ?? own[0]
  const blocks = labels.map((label) => labelBox(label, deg))
  const isLeft = first.label.layout.side === 'left'
  const at = (left: number, top: number): Box => ({ left, top, right: left + width, bottom: top + HEADING_HEIGHT })
  // moved past every label in the way, one direction only, so it always ends
  const clear = (start: Box, past: (block: Box) => Box): Box => {
    let box = start
    for (let hit = blocks.find((b) => meet(box, b)); hit; hit = blocks.find((b) => meet(box, b))) box = past(hit)
    return box
  }
  const seen = (box: Box): boolean => {
    const s = around(corners(box).map((c) => turn(c.x, c.y, deg)))
    return s.top >= pane.top && s.left >= 0 && s.right <= pane.width && s.bottom <= pane.height
  }
  const inner = isLeft ? first.box.right - width : first.box.left
  const above = clear(at(inner, first.box.top - SPACE - HEADING_HEIGHT), (b) => at(inner, b.top - SPACE - HEADING_HEIGHT))
  const middle = (first.box.top + first.box.bottom - HEADING_HEIGHT) / 2
  const beside = clear(at(isLeft ? first.box.left - SPACE - width : first.box.right + SPACE, middle), (b) => at(isLeft ? b.left - SPACE - width : b.right + SPACE, middle))
  const last = own[own.length - 1].box
  const under = clear(at(isLeft ? last.right - width : last.left, last.bottom + SPACE), (b) => at(isLeft ? last.right - width : last.left, b.bottom + SPACE))
  const box = [above, beside, under].find(seen) ?? above
  const centre = turn((box.left + box.right) / 2, (box.top + box.bottom) / 2, deg)
  return { x: centre.x, y: centre.y, width, rotationDeg: deg }
}
