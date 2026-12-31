import type { LadderDefinition } from '../../data/ladderDefinitions'

// LW-1..LW-4 (Prompt 336, spec Rev 354): where the parts of a ladder's label-and-lane column go, as in mock-up 4. Pure numbers: LadderColumn.tsx draws them, and the same
// label sizes are used on the blot (MwValueBubble.tsx, mwUnitHeading.ts).

export const SIZE_LABEL_HEIGHT = 22 // `.bs-size-label` in SizeLabel.css
export const SIZE_LABEL_PITCH = 23 // the closest two labels may come
export const SIZE_LABEL_SIDES = 19 // px a label is wider than its number (padding and border)
export const SIZE_DOT = 7 // `.bs-size-dot`
export const LADDER_HEIGHT = 470
const LANE_WIDTH = 78
const WIDE_LANE_WIDTH = 112 // two channels side by side
const LANE_MARGIN = 0.045 // of the drawing, kept above the first band and below the last
const LADDERS_WITH_WIDE_LANE = new Set(['licor-chameleon-duo'])

export function laneWidth(ladder: Pick<LadderDefinition, 'id'>): number {
  return LADDERS_WITH_WIDE_LANE.has(ladder.id) ? WIDE_LANE_WIDTH : LANE_WIDTH
}

// the part of the drawing's height that is shown (fractions)
export function laneRange(ladder: Pick<LadderDefinition, 'values'>): { from: number; to: number } {
  const at = ladder.values.map((entry) => entry.labelYFrac)
  return { from: Math.max(0, Math.min(...at) - LANE_MARGIN), to: Math.min(1, Math.max(...at) + LANE_MARGIN) }
}

export function bandTops(ladder: Pick<LadderDefinition, 'values'>, height: number): number[] {
  const { from, to } = laneRange(ladder)
  return ladder.values.map((entry) => ((entry.labelYFrac - from) / (to - from)) * height)
}

// Each label sits at its band, except that labels closer than the pitch share out the room around their middle (kept inside the height).
export function spreadLabels(bands: readonly number[], height: number): number[] {
  const clusters: Array<{ sum: number; count: number; top: number }> = []
  for (const band of bands) {
    let cluster = { sum: band, count: 1, top: band }
    let previous = clusters[clusters.length - 1]
    while (previous && previous.top + previous.count * SIZE_LABEL_PITCH > cluster.top) {
      clusters.pop()
      const sum = previous.sum + cluster.sum - previous.count * SIZE_LABEL_PITCH * cluster.count
      const count = previous.count + cluster.count
      const lowest = SIZE_LABEL_PITCH / 2
      const highest = Math.max(lowest, height - SIZE_LABEL_PITCH / 2 - (count - 1) * SIZE_LABEL_PITCH)
      cluster = { sum, count, top: Math.min(highest, Math.max(lowest, sum / count)) }
      previous = clusters[clusters.length - 1]
    }
    clusters.push(cluster)
  }
  return clusters.flatMap((c) => Array.from({ length: c.count }, (_, i) => c.top + i * SIZE_LABEL_PITCH))
}

export interface ColumnLayout {
  bands: number[]
  labels: number[]
  gap: number // between the labels and the lane: longer only where crowded labels are spread apart (LW-3)
  bend: number // px the tick runs level before it turns to its band
}

export function columnLayout(ladder: Pick<LadderDefinition, 'values'>, height: number): ColumnLayout {
  const bands = bandTops(ladder, height)
  const labels = spreadLabels(bands, height)
  const off = Math.max(0, ...bands.map((band, i) => Math.abs(band - labels[i])))
  return { bands, labels, gap: off < 2 ? 14 : Math.round(Math.min(34, 18 + off * 0.5)), bend: off < 2 ? 1 : 5 }
}

// the size that comes after `from`: the next one without a mark, else the first one without; -1 when every size has one
export function nextOpenSize(values: readonly number[], placed: ReadonlySet<number>, from: number): number {
  const after = values.findIndex((value, index) => index > from && !placed.has(value))
  return after !== -1 ? after : values.findIndex((value) => !placed.has(value))
}

// The ladder of the open image while its sizes are being placed. `saving`: clicked, its mark not read back yet; it counts as placed. `saved`: only remembered as placed here.
export interface LadderPlacing {
  key: string // image and ladder
  sizes: ReadonlyMap<number, 'saving' | 'saved'>
  chosenAgain: number // the index of a size the user picked in the window or with the arrow keys, -1 = none: only then can a size that has a mark be next
}

export interface LadderState {
  placed: ReadonlySet<number>
  next: number // the index the next click places, -1 = every size has a mark
}

export function ladderState(sizes: readonly number[], marked: ReadonlySet<number>, placing: LadderPlacing, index: number): LadderState {
  const placed = new Set(marked)
  for (const [value, state] of placing.sizes) if (state === 'saving') placed.add(value)
  const at = Math.max(0, Math.min(sizes.length - 1, index))
  if (sizes.every((value) => placed.has(value))) return { placed, next: -1 }
  return { placed, next: placed.has(sizes[at]) && placing.chosenAgain !== at ? nextOpenSize(sizes, placed, at) : at }
}

// the width of a text of the app's UI font, rounded up
let context: CanvasRenderingContext2D | null = null
const widths = new Map<string, number>()
export function textWidth(text: string, weight: 400 | 600 | 700 = 600, px = 13): number {
  const key = `${weight} ${px} ${text}`
  const known = widths.get(key)
  if (known !== undefined) return known
  context ??= document.createElement('canvas').getContext('2d')
  if (!context) return text.length * px * 0.6
  context.font = `${weight} ${px}px ${getComputedStyle(document.documentElement).getPropertyValue('--bs-control-font-family') || 'sans-serif'}`
  const width = Math.ceil(context.measureText(text).width)
  if (widths.size > 2000) widths.clear()
  widths.set(key, width)
  return width
}
