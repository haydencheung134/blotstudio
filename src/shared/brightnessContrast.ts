// DP-14 (Prompt 151) - Brightness and Contrast as ABSOLUTE VIEWS of the display window, PURE. Nothing about them is stored: both Adjustment styles edit the same display_min / display_max.
// With F = the full span (data max - data min) and Fc = the full-range centre:
//   window -> (b, c):  b = clamp((Fc - centre) / F, -0.5, 0.5)    c = clamp(log2(F / width) / 4, -0.5, 0.5)
//   (b, c) -> window:  width = F x 2^(-4c)    centre = Fc - b x F        (the minimum width used everywhere is enforced)
// b = c = 0 is the full data range. The same maths as the old spring-return sliders (`brightnessWindow` / `contrastWindow` in displayModel stay: they are tested functions of their own).
import { enforceMinimumWidth } from './displayModel'

export const BC_LIMIT = 0.5

// (DP-30, Prompt 157: the `Adjustment style` setting is replaced by the two Display checkboxes in shared/displaySections.ts.)

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

// the span F: a degenerate (zero, negative or non-finite) data range falls back to a fixed epsilon, so nothing below is ever NaN
function span(dataMin: number, dataMax: number): number {
  const f = dataMax - dataMin
  return Number.isFinite(f) && f > 0 ? f : 1e-6
}

export function windowToBrightnessContrast(window: { min: number; max: number }, dataMin: number, dataMax: number): { b: number; c: number } {
  const f = span(dataMin, dataMax)
  const fc = Number.isFinite(dataMin + dataMax) ? (dataMin + dataMax) / 2 : 0
  const width = window.max - window.min
  const centre = (window.min + window.max) / 2
  const b = Number.isFinite(centre) ? clamp((fc - centre) / f, -BC_LIMIT, BC_LIMIT) : 0
  const c = Number.isFinite(width) && width > 0 ? clamp(Math.log2(f / width) / 4, -BC_LIMIT, BC_LIMIT) : BC_LIMIT
  return { b, c }
}

// `epsilon` is the minimum window width (1 for integer formats, span x 1e-6 for float - `minimumWidth` in displayModel); the default is the float rule on this range.
export function brightnessContrastToWindow(bc: { b: number; c: number }, dataMin: number, dataMax: number, epsilon?: number): { min: number; max: number } {
  const f = span(dataMin, dataMax)
  const fc = Number.isFinite(dataMin + dataMax) ? (dataMin + dataMax) / 2 : 0
  const b = clamp(Number.isFinite(bc.b) ? bc.b : 0, -BC_LIMIT, BC_LIMIT)
  const c = clamp(Number.isFinite(bc.c) ? bc.c : 0, -BC_LIMIT, BC_LIMIT)
  const width = f * Math.pow(2, -4 * c)
  const centre = fc - b * f
  return enforceMinimumWidth(centre - width / 2, centre + width / 2, epsilon ?? f * 1e-6)
}

// Dragging ONE slider keeps the other axis where the drag started (so a clamp on one axis never moves the other thumb during the drag).
export function brightnessDragTo(startWindow: { min: number; max: number }, b: number, dataMin: number, dataMax: number, epsilon?: number): { min: number; max: number } {
  return brightnessContrastToWindow({ b, c: windowToBrightnessContrast(startWindow, dataMin, dataMax).c }, dataMin, dataMax, epsilon)
}
export function contrastDragTo(startWindow: { min: number; max: number }, c: number, dataMin: number, dataMax: number, epsilon?: number): { min: number; max: number } {
  return brightnessContrastToWindow({ b: windowToBrightnessContrast(startWindow, dataMin, dataMax).b, c }, dataMin, dataMax, epsilon)
}
