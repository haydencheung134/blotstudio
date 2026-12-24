// §10.6.2 - the `chart` panel shape: settings (inside panel_shapes.style_json under the key `chart`), their tolerant parsing, and the
// resolved data the renderer / exports draw from. No Electron / DB imports: shared by main (resolution), renderer (canvas) and the
// exports (SVG / PNG), and unit-tested directly.

import { RAW_Y_TITLE, valueYTitle } from './quantChartValue'

// 'raw' (Raw integrated, no Background needed) was added in §8.9.15; the order below keeps the older three first.
export type ChartValueKind = 'bs' | 'normalised' | 'scaled' | 'raw'

export const CHART_VALUE_KINDS: readonly ChartValueKind[] = ['bs', 'normalised', 'scaled', 'raw']
export { RAW_Y_TITLE }

// One plotted bar in a stored snapshot (the detached copy, and the "last drawn values" a linked chart keeps).
export interface ChartSnapshotBar {
  regionId: string
  label: string
  value: number | null
  // The Entry colour index (the region's position in the Quantify results table), so detached bars keep their colours.
  colourIndex: number
  // x position of the region's centre inside the aligned cell, as a fraction of the cell width (null = not projectable).
  laneU: number | null
  // Prompt 305 (RS-4): the entry's replicate group (absent / null = none)
  group?: string | null
}

export interface ChartSnapshot {
  bars: ChartSnapshotBar[]
  valueKind: ChartValueKind
  // 'C2' - the loading control channel's label, for the y title of a Normalised chart.
  controlLabel: string | null
}

export interface ChartSettings {
  // null / absent = detached (or never linked): the chart draws its snapshot.
  sourceImageId: string | null
  regionIds: string[] | 'all'
  value: ChartValueKind
  yMin?: number
  yMax?: number
  startAtZero: boolean
  alignCellId: string | null
  barWidthPct: number
  fontSize: number
  barColour: 'entry' | string
  // Prompt 185 (CHT-2): a colour for ONE bar, by the bar's key (chartBarKey: its region id). A bar with no entry here keeps `barColour` / its Entry colour,
  // so a chart that never set one draws exactly as before.
  barColours?: Record<string, string>
  valueLabels: boolean
  // §8.9.15 - the chart draws bars, axes and tick numbers ONLY: its title, y-axis title and x-labels are separate editable cells of the figure (Save as new figure).
  textInCells?: boolean
  snapshot?: ChartSnapshot
  // Prompt 305 (spec Rev 338 RS-4): `Show: Lanes | Groups` (absent = the DEFAULT: Groups when any group has n >= 2), `Error bars: SD | SEM` (absent = SD), `Show ns` (absent = off)
  show?: 'lanes' | 'groups'
  errorBars?: 'sd' | 'sem'
  showNs?: boolean
}

export const CHART_BAR_WIDTH_PCT_MIN = 10
export const CHART_BAR_WIDTH_PCT_MAX = 100
export const CHART_DEFAULT_BAR_WIDTH_PCT = 60
export const CHART_FONT_SIZE_MIN = 4
export const CHART_FONT_SIZE_MAX = 48

// The Quantify plots' Entry colours (QuantificationInspector's ENTRY_COLORS, keyed by the row's position in the full results table).
export const ENTRY_COLOURS = ['#2563eb', '#f97316', '#16a34a', '#db2777', '#7c3aed', '#0891b2', '#ca8a04', '#dc2626'] as const

export function entryColour(index: number): string {
  const n = ENTRY_COLOURS.length
  return ENTRY_COLOURS[((Math.trunc(index) % n) + n) % n]
}

// The key a per-bar colour is stored under: the region id (stable across a refresh); a bar with no region id (an old snapshot) falls back to its position.
export function chartBarKey(bar: { regionId: string }, index: number): string {
  return bar.regionId.length > 0 ? bar.regionId : `#${index}`
}

const HEX_COLOUR = /^#[0-9a-fA-F]{3,8}$/

// The colour one bar is drawn in: its own stored colour, else the chart's single colour, else the Entry colour.
export function chartBarColour(settings: Pick<ChartSettings, 'barColour' | 'barColours'>, bar: { regionId: string; colourIndex: number }, index: number): string {
  const own = settings.barColours?.[chartBarKey(bar, index)]
  if (own !== undefined) return own
  return settings.barColour === 'entry' ? entryColour(bar.colourIndex) : settings.barColour
}

export function defaultChartSettings(fontSize: number): ChartSettings {
  return {
    sourceImageId: null,
    regionIds: 'all',
    value: 'bs',
    startAtZero: true,
    alignCellId: null,
    barWidthPct: CHART_DEFAULT_BAR_WIDTH_PCT,
    fontSize,
    barColour: 'entry',
    valueLabels: false
  }
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

function parseSnapshot(raw: unknown): ChartSnapshot | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const s = raw as Record<string, unknown>
  if (!Array.isArray(s.bars)) return undefined
  const bars: ChartSnapshotBar[] = []
  for (const item of s.bars) {
    if (typeof item !== 'object' || item === null) continue
    const b = item as Record<string, unknown>
    bars.push({
      regionId: typeof b.regionId === 'string' ? b.regionId : '',
      label: typeof b.label === 'string' ? b.label : '',
      value: isFiniteNumber(b.value) ? b.value : null,
      colourIndex: isFiniteNumber(b.colourIndex) ? Math.trunc(b.colourIndex) : 0,
      laneU: isFiniteNumber(b.laneU) ? b.laneU : null,
      ...(typeof b.group === 'string' && b.group.trim() !== '' ? { group: b.group } : {})
    })
  }
  const valueKind = CHART_VALUE_KINDS.includes(s.valueKind as ChartValueKind) ? (s.valueKind as ChartValueKind) : 'bs'
  return { bars, valueKind, controlLabel: typeof s.controlLabel === 'string' ? s.controlLabel : null }
}

// Tolerant: any missing / invalid field falls back to its default; a style_json with no usable `chart` object returns null (the
// renderer then draws the `Unavailable` placeholder). Never throws.
export function parseChartSettings(styleJson: string, fallbackFontSize = 12): ChartSettings | null {
  let root: unknown
  try {
    root = JSON.parse(styleJson)
  } catch {
    return null
  }
  if (typeof root !== 'object' || root === null) return null
  const raw = (root as Record<string, unknown>).chart
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const c = raw as Record<string, unknown>
  const base = defaultChartSettings(fallbackFontSize)
  const regionIds = c.regionIds === 'all' ? 'all' : Array.isArray(c.regionIds) ? c.regionIds.filter((x): x is string => typeof x === 'string') : 'all'
  const settings: ChartSettings = {
    sourceImageId: typeof c.sourceImageId === 'string' && c.sourceImageId.length > 0 ? c.sourceImageId : null,
    regionIds,
    value: CHART_VALUE_KINDS.includes(c.value as ChartValueKind) ? (c.value as ChartValueKind) : base.value,
    startAtZero: typeof c.startAtZero === 'boolean' ? c.startAtZero : base.startAtZero,
    alignCellId: typeof c.alignCellId === 'string' && c.alignCellId.length > 0 ? c.alignCellId : null,
    barWidthPct: isFiniteNumber(c.barWidthPct) ? Math.min(CHART_BAR_WIDTH_PCT_MAX, Math.max(CHART_BAR_WIDTH_PCT_MIN, c.barWidthPct)) : base.barWidthPct,
    fontSize: isFiniteNumber(c.fontSize) ? Math.min(CHART_FONT_SIZE_MAX, Math.max(CHART_FONT_SIZE_MIN, c.fontSize)) : base.fontSize,
    barColour: typeof c.barColour === 'string' && (c.barColour === 'entry' || /^#[0-9a-fA-F]{3,8}$/.test(c.barColour)) ? c.barColour : 'entry',
    valueLabels: typeof c.valueLabels === 'boolean' ? c.valueLabels : base.valueLabels
  }
  if (typeof c.barColours === 'object' && c.barColours !== null && !Array.isArray(c.barColours)) {
    const own: Record<string, string> = {}
    for (const [key, value] of Object.entries(c.barColours as Record<string, unknown>)) if (typeof value === 'string' && HEX_COLOUR.test(value)) own[key] = value
    if (Object.keys(own).length > 0) settings.barColours = own
  }
  if (c.textInCells === true) settings.textInCells = true
  if (c.show === 'lanes' || c.show === 'groups') settings.show = c.show
  if (c.errorBars === 'sd' || c.errorBars === 'sem') settings.errorBars = c.errorBars
  if (c.showNs === true) settings.showNs = true
  if (isFiniteNumber(c.yMin)) settings.yMin = c.yMin
  if (isFiniteNumber(c.yMax)) settings.yMax = c.yMax
  const snapshot = parseSnapshot(c.snapshot)
  if (snapshot) settings.snapshot = snapshot
  return settings
}

export function chartYTitle(kind: ChartValueKind, controlLabel: string | null): string {
  return valueYTitle(kind, controlLabel)
}

// Default Value: Normalised when a loading control exists, otherwise Background Subtracted (§10.6.2); Raw integrated when the source has no Background (§8.9.15).
export function defaultChartValue(normalisedAvailable: boolean, hasBackground = true): ChartValueKind {
  if (!hasBackground) return 'raw'
  return normalisedAvailable ? 'normalised' : 'bs'
}

// What the renderer draws from, resolved in main on every read of the panel (never stored except as the snapshot cache).
export interface ChartBarData {
  regionId: string
  label: string
  value: number | null
  colourIndex: number
  laneU: number | null
  group?: string | null // Prompt 305 (RS-4)
}

export type ChartState = 'live' | 'detached' | 'sourceChanged'

export interface ChartLaneInfo {
  // Whether the alignment can be used right now, and (when it cannot) the reason shown beside the disabled control.
  cellId: string | null
  ok: boolean
  reason: string | null
}

export interface ResolvedChart {
  state: ChartState
  // The in-place notice drawn / shown for `detached` + `sourceChanged` ('Source changed', 'Detached').
  notice: string | null
  valueKind: ChartValueKind
  controlLabel: string | null
  bars: ChartBarData[]
  lane: ChartLaneInfo
  // Inspector aids (never drawn): whether Normalised can be chosen, the source image's name.
  normalisedAvailable: boolean
  // §8.9.15 - whether the source channel has a Background region (Raw integrated is the fallback when it does not).
  hasBackground: boolean
  sourceName: string | null
}

// A crop cell of the figure that the chart could align to (inspector's picker).
export interface ChartCropCellOption {
  cellId: string
  label: string
  // Whether this cell can be used with the chart's source image, and why not.
  ok: boolean
  reason: string | null
}

export const CHART_UNAVAILABLE_TEXT = 'Unavailable'

// The parts of a snapshot / resolved chart the layout needs, in one shape.
export function barsFromSnapshot(snapshot: ChartSnapshot): ChartBarData[] {
  return snapshot.bars.map((b) => ({ regionId: b.regionId, label: b.label, value: b.value, colourIndex: b.colourIndex, laneU: b.laneU, ...(b.group ? { group: b.group } : {}) }))
}

export function snapshotFromResolved(resolved: Pick<ResolvedChart, 'bars' | 'valueKind' | 'controlLabel'>): ChartSnapshot {
  return {
    bars: resolved.bars.map((b) => ({ regionId: b.regionId, label: b.label, value: b.value, colourIndex: b.colourIndex, laneU: b.laneU, ...(b.group ? { group: b.group } : {}) })),
    valueKind: resolved.valueKind,
    controlLabel: resolved.controlLabel
  }
}
