import { LADDERS, type LadderDefinition } from '../../data/ladderDefinitions'
import { mwNumberText } from '../../../../shared/mwUnits'

// LW-1..LW-4 (Prompt 336, spec Rev 354): where the parts of a ladder's label-and-lane column go, as in mock-up 4. Pure numbers: LadderColumn.tsx draws them, and the same
// label sizes are used on the blot (MwValueBubble.tsx, mwUnitHeading.ts).

export const SIZE_LABEL_HEIGHT = 22 // `.bs-size-label` in SizeLabel.css
export const SIZE_LABEL_PITCH = 23 // the closest two labels may come
export const SIZE_LABEL_SIDES = 19 // px a label is wider than its number (padding and border)
export const SIZE_DOT = 7 // `.bs-size-dot`
export const LADDER_HEIGHT = 470
const OUTLINE_ENDS = 0.005 // of the drawing's height: the outline at its top and bottom is never shown
// The outline drawn round a lane is cut off (LW-4): this part of the drawing's width on each side. Two outlines are thicker than the others.
const OUTLINE_SIDES = 0.0375
const THICK_OUTLINES: Readonly<Record<string, number>> = { 'thermo-ibright-prestained': 0.045, 'thermo-seeblue-prestained': 0.08 }
export const outlineCut = (ladder: Pick<LadderDefinition, 'id'>): number => THICK_OUTLINES[ladder.id] ?? OUTLINE_SIDES
const LANE_MARGIN = 0.045 // of the drawing, kept above the first band and below the last

// the part of the drawing's height that is shown (fractions)
export function laneRange(ladder: Pick<LadderDefinition, 'values'>): { from: number; to: number } {
  const at = ladder.values.map((entry) => entry.labelYFrac)
  return { from: Math.max(OUTLINE_ENDS, Math.min(...at) - LANE_MARGIN), to: Math.min(1 - OUTLINE_ENDS, Math.max(...at) + LANE_MARGIN) }
}

// R-3 (Prompt 346, spec Rev 360): the picture keeps its own proportions: its height follows from the lane's, its width from its height, and the lane is as wide as what shows of it
export function lanePicture(ladder: Pick<LadderDefinition, 'id' | 'values' | 'referenceCrop'>, height: number): { width: number; height: number; top: number; laneWidth: number } {
  const { from, to } = laneRange(ladder)
  const full = height / (to - from)
  const width = (full * ladder.referenceCrop.width) / ladder.referenceCrop.height
  return { width, height: full, top: -from * full, laneWidth: Math.round(width * (1 - 2 * outlineCut(ladder))) }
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

export const sizeTexts = (ladder: LadderDefinition): string[] => ladder.values.map((entry) => mwNumberText(entry.value, ladder.unit))
export const labelsWidth = (texts: readonly string[]): number => Math.max(20, ...texts.map((text) => textWidth(text))) + SIZE_LABEL_SIDES

export function columnWidth(ladder: LadderDefinition, height: number): number {
  return labelsWidth(sizeTexts(ladder)) + columnLayout(ladder, height).gap + lanePicture(ladder, height).laneWidth
}

// the room that fits every ladder: the ladder window keeps this one width
export const widestColumn = (): number => Math.max(...LADDERS.map((ladder) => columnWidth(ladder, LADDER_HEIGHT)))

// the lane's height in a room: never more than LADDER_HEIGHT, never less than its labels need; lower where the lane would be too wide for the room
export function fittingHeight(ladder: LadderDefinition, room: { width: number; height: number }): number {
  const least = ladder.values.length * SIZE_LABEL_PITCH
  let height = Math.max(least, Math.min(LADDER_HEIGHT, room.height))
  while (height > least && columnWidth(ladder, height) > room.width) height--
  return height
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
