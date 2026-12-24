// DP-30 (Prompt 157) - Settings > Display: which parts of the display panel are shown, two checkboxes `Histogram` and `Brightness and Contrast` (at least one ticked). Replaces DP-14's
// `Adjustment style` radio. PURE: the settings normaliser (main) and the panel (renderer) share it; `verify-display-sections` tests it.
//   Histogram only (default)  = the graph with live handles + Min / Max / Gamma fields
//   both                      = the same + the Brightness and Contrast sliders under the action row
//   Brightness and Contrast   = no graph, no Min / Max fields: Gamma, Brightness and Contrast sliders, then the action row
export interface DisplaySections {
  histogram: boolean
  brightnessContrast: boolean
}
export const DEFAULT_DISPLAY_SECTIONS: DisplaySections = { histogram: true, brightnessContrast: false }

// The persisted keys (`displayShowHistogram`, `displayShowBrightnessContrast`) win when either is present. Otherwise the OLD `adjustmentStyle` key is migrated (once: the next write
// stores only the new keys): `histogram` -> Histogram only, `brightnessContrast` -> both. Missing, invalid or both off -> Histogram only. Never an error.
export function normalizeDisplaySections(stored: { displayShowHistogram?: unknown; displayShowBrightnessContrast?: unknown; adjustmentStyle?: unknown }): DisplaySections {
  const h = stored.displayShowHistogram
  const bc = stored.displayShowBrightnessContrast
  if (typeof h === 'boolean' || typeof bc === 'boolean') {
    const next = { histogram: h === true, brightnessContrast: bc === true }
    return next.histogram || next.brightnessContrast ? next : { ...DEFAULT_DISPLAY_SECTIONS }
  }
  if (stored.adjustmentStyle === 'brightnessContrast') return { histogram: true, brightnessContrast: true }
  return { ...DEFAULT_DISPLAY_SECTIONS }
}

// A checkbox change: the last ticked box cannot be unticked (the change is refused, the box stays ticked).
export function toggleDisplaySection(current: DisplaySections, which: keyof DisplaySections, on: boolean): DisplaySections {
  const next = { ...current, [which]: on }
  return next.histogram || next.brightnessContrast ? next : current
}
// whether a box is the last ticked one (it is shown disabled, tooltip `At least one is needed`)
export function isLastTicked(current: DisplaySections, which: keyof DisplaySections): boolean {
  return current[which] && !(which === 'histogram' ? current.brightnessContrast : current.histogram)
}
