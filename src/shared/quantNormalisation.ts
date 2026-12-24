// §8.9.12 (rev 194) — loading-control normalisation, ONE pure function. Nothing here is stored: the
// ratio is derived from each row's already-cached results, so it is stale/pending exactly when a source
// row is, and it follows every change to a region, a Background, an invert state or the control flag.
//
//   normalised(target lane k) = target.backgroundSubtracted(k) / control.backgroundSubtracted(k)
//
// Lane k = the Signal row with Entry number k on each channel (Entry numbers are positional and dense,
// §8.9.7). A negative target value yields a negative ratio (never abs(), §8.9.1). Whenever the ratio
// cannot be formed the cells are null with a `reason` (shown as `—` with a hover) — never an error.
import { QUANT_MIN_REGION_PIXELS } from './quantificationTypes'

export interface NormSignalRow {
  regionId: string
  entryNumber: number
  // The measured pixel count; null (or below QUANT_MIN_REGION_PIXELS) = below the pixel floor.
  pixelCount: number | null
  // Background Subtracted Value (§8.9.1); null = not available (no Background, or unmeasured).
  backgroundSubtracted: number | null
}

export interface NormChannel {
  channelId: string
  hasBackground: boolean
  signals: NormSignalRow[]
}

export interface NormCell {
  controlValue: number | null
  normalised: number | null
  reason: string | null
}

export const NORM_REASONS = {
  isControl: 'This channel is the loading control',
  targetBelowFloor: 'This region is below the minimum size',
  targetNoBackground: 'This channel has no Background',
  targetUnpopulated: 'This row has no value yet',
  noControlLane: 'No matching Entry on the loading control channel',
  controlNoBackground: 'Loading control channel has no Background',
  controlBelowFloor: 'Loading control region is below the minimum size',
  controlUnpopulated: 'Loading control value is not available',
  controlNonPositive: 'Loading control value is zero or negative',
  background: 'Background rows are not normalised'
} as const

const belowFloor = (pixelCount: number | null): boolean => pixelCount === null || pixelCount < QUANT_MIN_REGION_PIXELS

// The cell for one target Signal row against the control channel's rows.
export function normaliseRow(row: NormSignalRow, target: NormChannel, control: NormChannel): NormCell {
  const none = (reason: string): NormCell => ({ controlValue: null, normalised: null, reason })
  if (belowFloor(row.pixelCount)) return none(NORM_REASONS.targetBelowFloor)
  if (row.backgroundSubtracted === null) return none(target.hasBackground ? NORM_REASONS.targetUnpopulated : NORM_REASONS.targetNoBackground)
  const lane = control.signals.find((candidate) => candidate.entryNumber === row.entryNumber)
  if (!lane) return none(NORM_REASONS.noControlLane)
  if (!control.hasBackground) return none(NORM_REASONS.controlNoBackground)
  if (belowFloor(lane.pixelCount)) return none(NORM_REASONS.controlBelowFloor)
  if (lane.backgroundSubtracted === null) return none(NORM_REASONS.controlUnpopulated)
  if (lane.backgroundSubtracted <= 0) return none(NORM_REASONS.controlNonPositive)
  return { controlValue: lane.backgroundSubtracted, normalised: row.backgroundSubtracted / lane.backgroundSubtracted, reason: null }
}

// Every channel of a set: channelId -> (regionId -> cell). The control channel's own rows get the
// "is the loading control" reason. `controlChannelId` null/unknown = no control = empty result.
export function computeNormalisation(channels: readonly NormChannel[], controlChannelId: string | null): Map<string, Map<string, NormCell>> {
  const result = new Map<string, Map<string, NormCell>>()
  const control = controlChannelId === null ? undefined : channels.find((channel) => channel.channelId === controlChannelId)
  if (!control) return result
  for (const channel of channels) {
    const cells = new Map<string, NormCell>()
    for (const row of channel.signals) {
      cells.set(row.regionId, channel.channelId === control.channelId ? { controlValue: null, normalised: null, reason: NORM_REASONS.isControl } : normaliseRow(row, channel, control))
    }
    result.set(channel.channelId, cells)
  }
  return result
}

// `—` cells render the reason as a hover; this is the one place the on-screen / clipboard text is chosen.
export const NORMALISED_DECIMALS = 3
export function formatNormalised(value: number | null): string {
  return value === null ? '—' : value.toFixed(NORMALISED_DECIMALS)
}

// §8.9.14 — 0-1 min-max scaling of ONE channel's column: (x - min) / (max - min) over the rows that have a value. Rows without a
// value stay null. With fewer than two values, or max = min, nothing can be scaled: every row is null and `reason` says why (the hover
// on the `—`). Pure and computed on every read, never stored; the scaled value of the min is 0 and of the max is 1 (negatives scale
// like any other value: they are never abs()'d).
export const SCALE_REASONS = {
  needTwo: 'Need at least two values',
  allEqual: 'All values are equal'
} as const

export interface MinMaxResult {
  scaled: Array<number | null>
  // Why the whole column is `—` (null when it could be scaled).
  reason: string | null
}

export function minMaxScale(values: ReadonlyArray<number | null>): MinMaxResult {
  const present = values.filter((value): value is number => value !== null && Number.isFinite(value))
  if (present.length < 2) return { scaled: values.map(() => null), reason: SCALE_REASONS.needTwo }
  const min = Math.min(...present)
  const max = Math.max(...present)
  if (max === min) return { scaled: values.map(() => null), reason: SCALE_REASONS.allEqual }
  return { scaled: values.map((value) => (value === null || !Number.isFinite(value) ? null : (value - min) / (max - min))), reason: null }
}
