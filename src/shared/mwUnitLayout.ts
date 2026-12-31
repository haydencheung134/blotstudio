// Prompt 335 (spec Rev 354 FU-1..FU-5) - where a figure's size labels stand and where their unit is written: the ONE rule of the figure on screen (FigureGridCanvas drawMwLabels)
// and of every export (figureExport.ts drawMwLabelsSvg / drawMwLabelsCanvas: PNG, TIFF, SVG, PDF, copy as image and the figure files of an Open Blot package). Pure: the caller
// gives the resolved labels, the cell's rectangle and a text measurer; it gets back texts and places in figure px. `y` is always the vertical centre of a text or tick.
import { formatMwValue, mwNumberText, type MwUnit } from './mwUnits'

export type MwUnitPosition = 'beside' | 'above' | 'below' | 'each' | 'none'

// FU-1: the choices of `Size unit`, in menu order
export const MW_UNIT_POSITIONS: ReadonlyArray<{ value: MwUnitPosition; label: string }> = [
  { value: 'beside', label: 'Beside the labels, centred' },
  { value: 'above', label: 'Above the labels' },
  { value: 'below', label: 'Below the labels' },
  { value: 'each', label: 'After every number' },
  { value: 'none', label: 'No unit' }
]

// FU-2: what a new figure is stored with (an existing figure stays NULL until the user chooses)
export const NEW_FIGURE_UNIT_POSITION: MwUnitPosition = 'beside'

// a stored or received setting; anything unknown reads as NULL (drawn as before schema v37)
export function asMwUnitPosition(value: unknown): MwUnitPosition | null {
  return MW_UNIT_POSITIONS.find((choice) => choice.value === value)?.value ?? null
}

// Prompt 342 (spec Rev 358 SU-2): a crop's own choice, stored in the style_json of its label cell; without one the crop follows the figure's setting (NULL = as before v37)
export const MW_UNIT_STYLE_KEY = 'mwUnitPosition'

export function ownMwUnitPosition(styleJson: string): MwUnitPosition | null {
  if (!styleJson.includes(MW_UNIT_STYLE_KEY)) return null
  try {
    return asMwUnitPosition((JSON.parse(styleJson) as Record<string, unknown>)[MW_UNIT_STYLE_KEY])
  } catch {
    return null
  }
}

export function mwUnitPositionOf(labelCell: { style_json: string }, panel: { mw_unit_position?: unknown }): MwUnitPosition | null {
  return ownMwUnitPosition(labelCell.style_json) ?? asMwUnitPosition(panel.mw_unit_position)
}

export interface MwLabelInput {
  valueKda: number | null
  unit: MwUnit
  frac: number // 0..1 down the cell
}

export interface MwLabelLayoutInput {
  labels: readonly MwLabelInput[]
  position: MwUnitPosition | null
  rect: { x: number; y: number; width: number; height: number } // the label cell
  labelSide: 'left' | 'right' // the side of the crop the cell stands on: `left` = ticks on the cell's right border, numbers right-aligned beside them
  pointerWidth: number
  labelSpacing: number
  fontSize: number
  measure: (text: string) => number
  room: { above: number; below: number } // the free gap between the rows above and below the cell (mwUnitRoom)
}

export interface MwLabelLayout {
  align: 'left' | 'right'
  labelX: number
  labels: Array<{ text: string; y: number; tickX1: number; tickX2: number }>
  unit: { text: string; x: number; y: number } | null // the unit written once; null = in the label texts, or not written
  placed: MwUnitPosition | null // what was drawn (after a fallback)
}

// in em: from a text's centre up to its ascenders and down to its descenders, the step from a label to the unit above or below it, and the gap between the numbers and the unit
const TEXT_UP = 0.4
const TEXT_DOWN = 0.6
const UNIT_STEP = 1.15
const UNIT_GAP = 0.35

export function layoutMwLabels(input: MwLabelLayoutInput): MwLabelLayout {
  const { rect, pointerWidth, labelSpacing, fontSize, measure, room } = input
  const mirrored = input.labelSide === 'left'
  const outward = mirrored ? -1 : 1
  const tickX1 = mirrored ? rect.x + rect.width : rect.x
  const tickX2 = tickX1 + outward * pointerWidth
  const labelX = tickX2 + outward * labelSpacing
  const valued = input.labels.filter((label): label is MwLabelInput & { valueKda: number } => label.valueKda !== null)
  const units = new Set(valued.map((label) => label.unit))
  const yOf = (label: MwLabelInput): number => rect.y + label.frac * rect.height
  const ys = valued.map(yOf)
  const first = Math.min(...ys)
  const last = Math.max(...ys)
  const numberWidth = Math.max(0, ...valued.map((label) => measure(mwNumberText(label.valueKda, label.unit))))
  const unitText = valued[0]?.unit ?? 'kDa'

  let placed = input.position
  if (placed === 'beside' || placed === 'above' || placed === 'below') {
    const aboveFits = first - (UNIT_STEP + TEXT_UP) * fontSize >= rect.y - Math.max(0, room.above - TEXT_UP * fontSize)
    const belowFits = last + (UNIT_STEP + TEXT_DOWN) * fontSize <= rect.y + rect.height + Math.max(0, room.below - TEXT_UP * fontSize)
    if (units.size > 1) placed = 'each' // two units in one crop (only in a library from before one unit per image): every number says its own
    else if ((placed === 'above' && !aboveFits) || (placed === 'below' && !belowFits)) placed = 'beside' // FU-4
    else if (placed === 'beside') {
      // a column too narrow for number and unit: the unit would run over the neighbouring cell or off the figure
      const width = pointerWidth + labelSpacing + (valued.length === 1 ? measure(formatMwValue(valued[0].valueKda, unitText)) : numberWidth + UNIT_GAP * fontSize + measure(unitText))
      if (width > rect.width) placed = aboveFits ? 'above' : belowFits ? 'below' : 'beside'
    }
  }

  const textOf = (label: MwLabelInput): string => {
    if (label.valueKda === null) return ''
    if (placed === null) return formatMwValue(label.valueKda, label.unit, { bareKda: true })
    return placed === 'each' || (placed === 'beside' && valued.length === 1) ? formatMwValue(label.valueKda, label.unit) : mwNumberText(label.valueKda, label.unit)
  }
  let unit: MwLabelLayout['unit'] = null
  if (valued.length > 0) {
    if (placed === 'above') unit = { text: unitText, x: labelX, y: first - UNIT_STEP * fontSize }
    else if (placed === 'below') unit = { text: unitText, x: labelX, y: last + UNIT_STEP * fontSize }
    else if (placed === 'beside' && valued.length > 1) unit = { text: unitText, x: labelX + outward * (numberWidth + UNIT_GAP * fontSize), y: (first + last) / 2 }
  }
  return { align: mirrored ? 'right' : 'left', labelX, labels: input.labels.map((label) => ({ text: textOf(label), y: yOf(label), tickX1, tickX2 })), unit, placed }
}

const DRAWN_INSTEAD: Record<MwUnitPosition, string> = {
  beside: 'Shown beside the labels instead.',
  above: 'Shown above the labels instead.',
  below: 'Shown below the labels instead.',
  each: 'Shown after every number instead.',
  none: 'Not shown.'
}

// SU-4: why a choice does not fit these labels (null = it is drawn as chosen), and what is drawn when it is stored all the same. Asks the layout itself, so the menu and the drawing
// can never disagree.
export function mwUnitMisfit(input: Omit<MwLabelLayoutInput, 'position'>, position: MwUnitPosition): { reason: string; instead: string } | null {
  const placed = layoutMwLabels({ ...input, position }).placed ?? position
  if (placed === position) return null
  const reason =
    placed === 'each'
      ? 'These labels have two different units.'
      : position === 'beside'
        ? 'The label column is too narrow.'
        : `No room ${position} the labels of this crop.`
  return { reason, instead: DRAWN_INSTEAD[placed] }
}
