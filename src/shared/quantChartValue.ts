// §8.9.15 - the ONE pure resolver for which VALUE a Quantify bar graph / figure chart plots, and its number for a result row. `Raw integrated` needs no
// Background (it is the measured integrated density itself); it is the automatic default, and the fallback, whenever there is no Background to
// subtract. Everything that plotted a value before keeps its behaviour when a Background exists. Used by the Quantify bar graph (renderer) and the
// chart shape's live resolution (main), so the two never disagree.
import type { QuantResultRow } from './quantificationTypes'

export type ValueKind = 'raw' | 'bs' | 'normalised' | 'scaled'
export const VALUE_KINDS: readonly ValueKind[] = ['raw', 'bs', 'normalised', 'scaled']

export interface ValueAvailability {
  // The channel has a Background region (so Background Subtracted values exist).
  hasBackground: boolean
  // A loading control exists for the set and the Normalised column can be formed.
  normalisedAvailable: boolean
}

export const VALUE_LABELS: Record<ValueKind, string> = {
  raw: 'Raw integrated',
  bs: 'Background Subtracted',
  normalised: 'Normalised',
  scaled: 'Scaled 0-1'
}

export const RAW_Y_TITLE = 'Raw integrated density (a.u.)'

// What a fresh chart / bar graph plots: Raw integrated with no Background; otherwise Normalised when a loading control exists, else Background Subtracted.
export function defaultValueKind(avail: ValueAvailability): ValueKind {
  if (!avail.hasBackground) return 'raw'
  return avail.normalisedAvailable ? 'normalised' : 'bs'
}

// The value actually plotted for a requested one: anything that needs a Background falls back to Raw integrated when there is none (Normalised also
// needs a loading control; without one it falls back to Background Subtracted, as it always did).
export function effectiveValueKind(requested: ValueKind, avail: ValueAvailability): ValueKind {
  if (requested === 'raw') return 'raw'
  if (!avail.hasBackground) return 'raw'
  if (requested === 'normalised' && !avail.normalisedAvailable) return 'bs'
  return requested
}

// Which choices are offered (the others are shown disabled with a reason).
export function valueChoiceReason(kind: ValueKind, avail: ValueAvailability): string | null {
  if (kind === 'raw') return null
  if (!avail.hasBackground) return 'Needs a Background region'
  if (kind === 'normalised' && !avail.normalisedAvailable) return 'Needs a loading control'
  return null
}

type ValueRow = Pick<QuantResultRow, 'rawIntegratedDensity' | 'backgroundSubtractedValue' | 'normalisation' | 'scaled'>

// The plotted number of one Signal row for an EFFECTIVE kind (call effectiveValueKind first). null = not available (the bar is left out).
export function valueOfRow(row: ValueRow, kind: ValueKind, avail: ValueAvailability): number | null {
  if (kind === 'raw') return row.rawIntegratedDensity
  if (kind === 'normalised' && avail.normalisedAvailable) return row.normalisation?.normalised ?? null
  if (kind === 'scaled') return avail.normalisedAvailable ? (row.scaled?.normalised ?? null) : (row.scaled?.backgroundSubtracted ?? null)
  return row.backgroundSubtractedValue
}

export function availabilityOf(rows: ReadonlyArray<Pick<QuantResultRow, 'role' | 'normalisation'>>): ValueAvailability {
  return {
    hasBackground: rows.some((r) => r.role === 'background'),
    normalisedAvailable: rows.some((r) => r.role === 'signal' && r.normalisation !== undefined)
  }
}

export function valueYTitle(kind: ValueKind, controlLabel: string | null): string {
  if (kind === 'raw') return RAW_Y_TITLE
  if (kind === 'normalised') return controlLabel ? `Normalised to ${controlLabel}` : 'Normalised'
  if (kind === 'scaled') return 'Scaled (0-1)'
  return 'Background-subtracted signal (a.u.)'
}
