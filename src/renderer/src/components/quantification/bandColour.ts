import { formatDisplayNumber } from '../../../../shared/displayModel'
// §8.9.3 (rev 235) — the BAND COLOUR control: a two-segment `Bright | Dark` radio group over the stored per-channel `quant_inverted`
// (Bright = 0, Dark = 1). Pure, so the mapping, the "clicking the active segment does nothing" rule and the radio-group keys are testable.
export type BandChoice = 'bright' | 'dark'

export const BAND_CHOICES: readonly BandChoice[] = ['bright', 'dark']
export const BAND_LABEL: Record<BandChoice, string> = { bright: 'Bright', dark: 'Dark' }

export const BAND_HELPER = 'Dark = stain, film or absorbance. Measured values only; the display Invert is separate.'

export function bandToQuantInverted(choice: BandChoice): boolean {
  return choice === 'dark'
}

export function bandFromQuantInverted(quantInverted: boolean): BandChoice {
  return quantInverted ? 'dark' : 'bright'
}

// Selecting the already-active segment is a no-op; otherwise the handler fires exactly once with the new stored value.
export function selectBand(current: BandChoice, chosen: BandChoice, onToggle: (next: boolean) => void): boolean {
  if (chosen === current) return false
  onToggle(bandToQuantInverted(chosen))
  return true
}

// Prompt 134 (R4): a float image's Dark bands are measured from its BRIGHTEST FINITE pixel (image_stats.data_max), never from the display window.
export function floatWhiteLine(dataMax: number | null): string {
  return dataMax === null ? 'Dark is relative to the brightest pixel' : `Dark is relative to the brightest pixel (${formatDisplayNumber(dataMax, 'float')})`
}

export function bandTooltip(isFloat: boolean, dataMax: number | null = null): string {
  const base = 'Applies to the measured pixel values only - independent of the display Invert toggle, which never affects a measurement.'
  return isFloat ? `${base} For this float image, ${floatWhiteLine(dataMax)}: each value becomes brightest pixel - value, in raw instrument units. Moving the display Min / Max does not change it.` : base
}

// Radio-group keys: arrows move the focus (wrapping), Space / Enter select the focused segment. Nothing else is handled.
export function bandKeyAction(key: string, focusedIndex: number): { focus?: number; select?: number } | null {
  const n = BAND_CHOICES.length
  if (key === 'ArrowRight' || key === 'ArrowDown') return { focus: (focusedIndex + 1) % n }
  if (key === 'ArrowLeft' || key === 'ArrowUp') return { focus: (focusedIndex - 1 + n) % n }
  if (key === ' ' || key === 'Enter') return { select: focusedIndex }
  return null
}
