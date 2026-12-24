// §8.6B (Prompt 133) - the PURE logic of the minimal display panel (Min / Max / Gamma / Invert / Auto / Reset): field ranges and steps, number formatting and parsing,
// the orange "departs from a linear, full-range display" rules, the log gamma slider's native range and the Auto menu's options. No React, no DOM: the Adjustments
// panel and the Channels panel strip share these functions and `verify-display-panel-logic` tests them.
import { autoDisplay, clampGamma, formatDisplayNumber, GAMMA_MAX, GAMMA_MIN, minimumWidth, type AutoStats } from './displayModel'
import type { PixelFormat } from './floatWindow'

export interface PanelStats extends AutoStats {
  nAtSaturation?: number | null
}

export interface FieldScale {
  lo: number // the smallest value a Min / Max field accepts
  hi: number // the largest
  step: number
  decimals: number // rounding applied to a committed value
  epsilon: number // the minimum window width (§6B.2)
}

// §8.6B.3: range [min(0, data_min), max(nominal_max ?? data_max, data_max)]; step 1 for integer sources, (data_max - data_min) / 1000 for float.
export function fieldScale(format: PixelFormat, stats: Pick<AutoStats, 'dataMin' | 'dataMax'>, nominalMax: number | null): FieldScale {
  const lo = Math.min(0, stats.dataMin)
  const hi = Math.max(nominalMax ?? stats.dataMax, stats.dataMax)
  if (format !== 'float') return { lo, hi, step: 1, decimals: 0, epsilon: 1 }
  const span = stats.dataMax - stats.dataMin
  const step = span > 0 ? span / 1000 : 1e-6
  return { lo: Math.min(lo, stats.dataMin), hi, step, decimals: 9, epsilon: minimumWidth('float', stats.dataMin, stats.dataMax) }
}

// UI-34 (Prompt 173): the step of one click on a Min / Max field's up / down arrow - 1 raw unit for integer data (8- and 16-bit), 1% of the data range for float data (the
// planner's suggestion; float values have no natural unit). Gamma steps 0.01 (GAMMA_STEPPER_STEP). Holding an arrow repeats the step as ONE gesture (one undo step, DP-10).
export const GAMMA_STEPPER_STEP = 0.01
export function stepperStep(format: PixelFormat, stats: Pick<AutoStats, 'dataMin' | 'dataMax'>): number {
  if (format !== 'float') return 1
  const span = stats.dataMax - stats.dataMin
  return span > 0 && Number.isFinite(span) ? span / 100 : 1e-6
}

// The range a Min field may be moved over (it cannot cross Max), and the same for Max.
export function minFieldRange(scale: FieldScale, max: number): { min: number; max: number } {
  return { min: scale.lo, max: max - scale.epsilon }
}
export function maxFieldRange(scale: FieldScale, min: number): { min: number; max: number } {
  return { min: min + scale.epsilon, max: scale.hi }
}

export const formatField = formatDisplayNumber

// Typed input of a Min / Max field: thousands separators and spaces are ignored; anything that is not a finite number is null (the field then reverts).
export function parseField(text: string): number | null {
  const cleaned = text.replace(/[,\s]/g, '')
  if (cleaned === '' || !/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(cleaned)) return null
  const value = Number(cleaned)
  return Number.isFinite(value) ? value : null
}

export interface ChangedFlags {
  min: boolean
  max: boolean
  gamma: boolean
  inverted: boolean
}
// §8.6B.7: orange + bold means "departs from a linear, full-range display".
export function changedFlags(params: { min: number; max: number; gamma: number; inverted: boolean }, stats: Pick<AutoStats, 'dataMin' | 'dataMax'> | null): ChangedFlags {
  return {
    min: stats !== null && params.min !== stats.dataMin,
    max: stats !== null && params.max !== stats.dataMax,
    gamma: Math.abs(params.gamma - 1) > 0.0049, // two decimals: 1.00 is "linear"
    inverted: params.inverted
  }
}
// (Prompt 142 / DP-3: the small "non-linear" tag after the gamma number is gone; a changed value keeps the orange + bold style via `changedFlags`.)

// The gamma slider: a plain native range over log10(gamma), +-0.699, so 1.00 is the exact centre (§8.6B.3).
export const GAMMA_SLIDER = { min: Math.log10(GAMMA_MIN), max: Math.log10(GAMMA_MAX), step: 0.002 }
export function gammaToLog(gamma: number): number {
  return Math.log10(clampGamma(gamma))
}
export function gammaFromLog(position: number): number {
  return Math.round(clampGamma(Math.pow(10, position)) * 100) / 100 // two decimals, like the number field
}

export type AutoOptionId = 'standard' | 'fullData' | 'fullNominal' | 'instrument'
export interface AutoOption {
  id: AutoOptionId
  label: string
  tooltip?: string // DP-27: the explanation moves to the menu item's tooltip
  min: number
  max: number
}
// §8.6B.5: the click is `standard`; the menu adds Full data range, Full detector range (only when nominal_max is known) and the instrument window (only when set).
export function autoOptions(format: PixelFormat, stats: AutoStats, nominalMax: number | null, instrument: { min: number | null; max: number | null }): AutoOption[] {
  const fmt = (v: number): string => formatField(v, format)
  const out: AutoOption[] = []
  const std = autoDisplay(stats, 'standard', nominalMax)
  out.push({ id: 'standard', label: 'Auto (clip 0.1%)', tooltip: 'Ignores the brightest and darkest 0.1% of pixels', min: std.min, max: std.max }) // DP-27 (Prompt 157): short labels
  const full = autoDisplay(stats, 'fullData', nominalMax)
  out.push({ id: 'fullData', label: 'Full data range', min: full.min, max: full.max })
  if (nominalMax !== null) out.push({ id: 'fullNominal', label: `Detector range (0 - ${fmt(nominalMax)})`, min: 0, max: nominalMax })
  if (instrument.min !== null && instrument.max !== null && instrument.min < instrument.max) out.push({ id: 'instrument', label: `Instrument window (${fmt(instrument.min)} - ${fmt(instrument.max)})`, min: instrument.min, max: instrument.max })
  return out
}

// A candidate (min, max) from a typed / dragged value, with the invariant enforced: Min cannot reach Max and vice versa.
export function commitMin(value: number, params: { min: number; max: number }, scale: FieldScale): number {
  return Math.max(scale.lo, Math.min(value, params.max - scale.epsilon))
}
export function commitMax(value: number, params: { min: number; max: number }, scale: FieldScale): number {
  return Math.min(scale.hi, Math.max(value, params.min + scale.epsilon))
}

// The write debounce of §8.6B.8 (true debounce): one drag = one undo step.
export const DISPLAY_WRITE_DEBOUNCE_MS = 100

// DP-5: where the portalled Auto menu goes. Below the button, right-aligned to it; shifted left / right to stay inside the window; flipped above when there is no room below.
export function placeMenu(anchor: { left: number; right: number; top: number; bottom: number }, menu: { width: number; height: number }, view: { width: number; height: number }, margin = 8): { left: number; top: number } {
  let left = anchor.right - menu.width
  left = Math.max(margin, Math.min(left, view.width - menu.width - margin))
  let top = anchor.bottom + 2
  if (top + menu.height > view.height - margin) top = Math.max(margin, anchor.top - menu.height - 2)
  return { left, top }
}

