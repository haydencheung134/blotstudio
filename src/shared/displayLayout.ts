// DP-19 / DP-21 / DP-24 / DP-25 (Prompt 157) - the ONE layout of the display panel, PURE. The lone-image Adjustments panel and the Channels strip DISPLAY section render the same
// component inside the same content box (12 px padding each side, `DISPLAY_CONTENT_PAD`, the CSS of both panels). Every row spans exactly that content width; the histogram's plot spans
// it too, except for the few pixels the Min / Max handles need: the handles are drawn ON TOP and may overhang the plot ends into the panel padding, but stay `BORDER_CLEAR` px clear of
// the strip border. When the overhang does not fit in the padding, the plot is inset by the difference, equally on both sides. No React, no DOM: `verify-display-panel-layout` tests it.
import { handleOverhang } from './histogramHandles'

export const DISPLAY_CONTENT_PAD = 12 // the content padding of both panels (.bs-adjustments, .bs-set-inspector-section__content) - keep equal to the CSS
export const BORDER_CLEAR = 2 // a handle never comes closer than this to the strip border
export const INSPECTOR_CHROME = { border: 1, gutter: 8 } // the Inspector pane's left border and its scrollbar gutter, reserved on BOTH edges (8 px thin scrollbar, App.css .bs-inspector-stack)

// the content width of a panel in a strip of `strip` px (both panels: strip - border - the gutter on both edges - padding on both sides)
export function contentWidthForStrip(strip: number, chrome: { border: number; gutter: number } = INSPECTOR_CHROME): number {
  return strip - chrome.border - 2 * chrome.gutter - 2 * DISPLAY_CONTENT_PAD
}
// the visible distance from the strip's inner edges to the content, left and right (equal by construction: gutter + padding on each side)
export function contentMargins(chrome: { border: number; gutter: number } = INSPECTOR_CHROME): { left: number; right: number } {
  return { left: chrome.gutter + DISPLAY_CONTENT_PAD, right: chrome.gutter + DISPLAY_CONTENT_PAD }
}

export interface HistogramGeometry {
  bleed: number // how far the svg reaches into the panel padding on each side (CSS: negative margin)
  inset: number // how far the plot is inset from the content edges (0 when the overhang fits in the padding)
  svgWidth: number // contentWidth + 2 x bleed
  plotX: number // the plot's left edge inside the svg
  plotWidth: number // contentWidth - 2 x inset
}
export function histogramGeometry(contentWidth: number, overhang: number = handleOverhang(), pad: number = DISPLAY_CONTENT_PAD): HistogramGeometry {
  const bleed = Math.max(0, pad - BORDER_CLEAR)
  const inset = Math.max(0, overhang - bleed)
  const plotWidth = Math.max(1, contentWidth - 2 * inset)
  return { bleed, inset, svgWidth: contentWidth + 2 * bleed, plotX: bleed + inset, plotWidth }
}

// DP-24: Min, Max and Gamma are three EQUAL columns with equal gaps that together fill the content width (CSS grid `repeat(3, minmax(0, 1fr))`).
export const FIELD_GAP = 6
export function fieldColumns(contentWidth: number, gap: number = FIELD_GAP): { width: number; lefts: number[] } {
  const width = (contentWidth - 2 * gap) / 3
  return { width, lefts: [0, width + gap, 2 * (width + gap)] }
}

// DP-25: the action row `Auto ▾`, Invert, Clipping (both panels since 2026-12-05) and Reset at the right end - fixed widths (CSS), one height, never wraps.
export const ACTION_ROW = { height: 24, autoMain: 44, autoArrow: 18, icon: 24, gap: 6 } as const
export function actionRowMinWidth(withClipping: boolean): number {
  const { autoMain, autoArrow, icon, gap } = ACTION_ROW
  const toggles = withClipping ? 2 : 1
  return autoMain + autoArrow + toggles * (gap + icon) + gap + icon // Auto split button, the toggles, at least one gap, Reset
}
