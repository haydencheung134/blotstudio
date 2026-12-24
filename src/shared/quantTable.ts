// §8.9.7 — the Quantification Results table's columns and its tab-separated copy, as pure functions (no React) so
// they can be checked directly. QuantificationTable.tsx renders from these; behaviour is exactly what it was.
//
//   Copy table (the button)          -> rowsToTsv(columns, ALL rows, includeHeader = true): header row, then every row.
//   Ctrl/Cmd+C on SELECTED rows      -> rowsToTsv(columns, selected rows, includeHeader = false): rows only (user decision).
//
// Headers are the exact visible column titles; numbers are copied full-precision and unformatted; a null value
// copies as an empty cell, never the on-screen em dash.
import type { QuantResultRow } from './quantificationTypes'
import { formatNormalised } from './quantNormalisation'

export const ROLE_LABEL: Record<QuantResultRow['role'], string> = { signal: 'Signal', background: 'Background' }

// Column-driven so a future normalization/loading-control column (§8.9.7: "must not preclude it")
// is an append to this array, not a table redesign. `copyValue` is deliberately separate from the
// on-screen `render` text: numbers must paste into Excel unformatted (no thousands separators) and
// a null value should paste as a blank cell, never the literal "—" glyph.
export interface Column {
  key: string
  header: string
  align: 'left' | 'right'
  render: (row: QuantResultRow) => string
  copyValue: (row: QuantResultRow) => string
  // Hover text for a cell (the §8.9.12 reason a ratio shows `—`).
  title?: (row: QuantResultRow) => string | undefined
}

// §8.9.7 rev 169 — "no decimal places for now... [deliberately revisitable]... one shared
// formatting helper with a single precision constant." Every numeric column's on-screen render
// goes through formatNumber() below; changing the decimal count later is a one-line edit here,
// never a per-column toFixed() scattered across the Column definitions.
const QUANT_DISPLAY_DECIMALS = 0

export function formatNumber(value: number | null): string {
  return value === null
    ? '—'
    : value.toLocaleString(undefined, { minimumFractionDigits: QUANT_DISPLAY_DECIMALS, maximumFractionDigits: QUANT_DISPLAY_DECIMALS })
}

// Deliberately NOT routed through formatNumber() — clipboard copy stays full-precision and
// unformatted (no thousands separators, no rounding) so display rounding never reaches pasted
// data; a null value copies as an empty cell, never the on-screen "—" glyph.
export function copyNumber(value: number | null): string {
  return value === null ? '' : String(value)
}

export const BASE_COLUMNS: Column[] = [
  { key: 'entry', header: 'Entry', align: 'left', render: (r) => r.entryLabel, copyValue: (r) => r.entryLabel },
  { key: 'type', header: 'Type', align: 'left', render: (r) => ROLE_LABEL[r.role], copyValue: (r) => ROLE_LABEL[r.role] }
]

// Prompt 305 (spec Rev 338 RS-1): the replicate group of a Signal entry, right after Entry; empty for Background rows and entries with no group
export const GROUP_COLUMN: Column = {
  key: 'group',
  header: 'Group',
  align: 'left',
  render: (r) => (r.role === 'signal' ? (r.groupName ?? '') : ''),
  copyValue: (r) => (r.role === 'signal' ? (r.groupName ?? '') : '')
}

export const CHANNEL_COLUMN: Column = {
  key: 'channel',
  header: 'Channel',
  align: 'left',
  render: (r) => r.channelLabel ?? '',
  copyValue: (r) => r.channelLabel ?? ''
}

// rev 169 — the region's measured pixel count (not a geometric area from the shape's bounds; for
// a rotated/tapered region those differ, and pixelCount is the one that actually underlies every
// other number in the row). No unit suffix: this project has no pixel-size calibration, so any
// unit would be false precision.
export const AREA_COLUMN: Column = {
  key: 'area',
  header: 'Area',
  align: 'right',
  render: (r) => formatNumber(r.pixelCount),
  copyValue: (r) => copyNumber(r.pixelCount)
}

export const VALUE_COLUMNS: Column[] = [
  {
    key: 'rawIntegratedDensity',
    header: 'Raw Integrated Density',
    align: 'right',
    render: (r) => formatNumber(r.rawIntegratedDensity),
    copyValue: (r) => copyNumber(r.rawIntegratedDensity)
  },
  {
    key: 'backgroundSubtractedValue',
    header: 'Background Subtracted Value',
    align: 'right',
    render: (r) => formatNumber(r.backgroundSubtractedValue),
    copyValue: (r) => copyNumber(r.backgroundSubtractedValue)
  }
]

// §8.9.12 — appended after Background Subtracted Value ONLY when the open image's set has a control
// channel (rows then carry `normalisation`). Control value uses the same display precision as the value
// columns; Normalised is 3 decimals. Clipboard stays full-precision/unformatted, blank for `—`.
export const NORMALISATION_COLUMNS: Column[] = [
  {
    key: 'controlValue',
    header: 'Control value',
    align: 'right',
    render: (r) => formatNumber(r.normalisation?.controlValue ?? null),
    copyValue: (r) => copyNumber(r.normalisation?.controlValue ?? null),
    title: (r) => (r.normalisation?.controlValue == null ? (r.normalisation?.reason ?? undefined) : undefined)
  },
  {
    key: 'normalised',
    header: 'Normalised',
    align: 'right',
    render: (r) => formatNormalised(r.normalisation?.normalised ?? null),
    copyValue: (r) => copyNumber(r.normalisation?.normalised ?? null),
    title: (r) => (r.normalisation?.normalised == null ? (r.normalisation?.reason ?? undefined) : undefined)
  }
]

// §8.9.14 — the 0-1 min-max columns. Same 3-decimal display as Normalised (a 0-1 value shown to 0 decimals would read 0 or 1 only);
// copied full-precision and unformatted, blank for `—`. Scaled BS is always present; Scaled Normalised only with the Normalised column.
export const SCALED_BS_COLUMN: Column = {
  key: 'scaledBackgroundSubtracted',
  header: 'Scaled BS (0-1)',
  align: 'right',
  render: (r) => formatNormalised(r.scaled?.backgroundSubtracted ?? null),
  copyValue: (r) => copyNumber(r.scaled?.backgroundSubtracted ?? null),
  title: (r) => (r.scaled?.backgroundSubtracted == null ? (r.scaled?.backgroundSubtractedReason ?? undefined) : undefined)
}

export const SCALED_NORMALISED_COLUMN: Column = {
  key: 'scaledNormalised',
  header: 'Scaled Normalised (0-1)',
  align: 'right',
  render: (r) => formatNormalised(r.scaled?.normalised ?? null),
  copyValue: (r) => copyNumber(r.scaled?.normalised ?? null),
  title: (r) => (r.scaled?.normalised == null ? (r.scaled?.normalisedReason ?? undefined) : undefined)
}

export function rowsToTsv(columns: Column[], rows: QuantResultRow[], includeHeader: boolean): string {
  const lines: string[] = []
  if (includeHeader) lines.push(columns.map((c) => c.header).join('\t'))
  for (const row of rows) lines.push(columns.map((c) => c.copyValue(row)).join('\t'))
  return lines.join('\n')
}


// The visible columns for a result set: the Channel column only when a row carries a channel label (a plain
// standalone image has none), and Control value + Normalised only when the open image's set has a loading control.
export function buildQuantColumns(results: readonly QuantResultRow[]): Column[] {
  const showChannelColumn = results.some((r) => r.channelLabel !== null)
  const showNormalisation = results.some((r) => r.normalisation !== undefined)
  return [
    BASE_COLUMNS[0],
    GROUP_COLUMN,
    ...BASE_COLUMNS.slice(1),
    ...(showChannelColumn ? [CHANNEL_COLUMN] : []),
    AREA_COLUMN,
    ...VALUE_COLUMNS,
    SCALED_BS_COLUMN,
    ...(showNormalisation ? [...NORMALISATION_COLUMNS, SCALED_NORMALISED_COLUMN] : [])
  ]
}

// Prompt 301 (DC-5): the export-only column `Detector-clipped px` - the region's full-resolution pixels clipped at the detector (main counts them; blank while
// not counted). Appended as the LAST column of Copy table / Ctrl+C so every existing column keeps its position; not shown on screen (the Entry cell's warning
// glyph says it there).
export const DETECTOR_CLIPPED_HEADER = 'Detector-clipped px'
export function detectorClippedColumn(counts: Readonly<Record<string, number>> | null): Column {
  const value = (r: QuantResultRow): string => (counts === null ? '' : String(counts[r.regionId] ?? 0))
  return { key: 'detectorClipped', header: DETECTOR_CLIPPED_HEADER, align: 'right', render: value, copyValue: value }
}
export function tableToTsvWithClipping(results: readonly QuantResultRow[], counts: Readonly<Record<string, number>> | null): string {
  return rowsToTsv([...buildQuantColumns(results), detectorClippedColumn(counts)], results as QuantResultRow[], true)
}

// The "Copy table" text: the header row first, then every row, in the displayed order (Signal rows, then Background).
export function tableToTsv(results: readonly QuantResultRow[]): string {
  const columns = buildQuantColumns(results)
  return rowsToTsv(columns, results as QuantResultRow[], true)
}
