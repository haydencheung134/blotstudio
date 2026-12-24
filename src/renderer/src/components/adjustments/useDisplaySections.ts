import { useEffect, useState } from 'react'
import { DEFAULT_DISPLAY_SECTIONS, normalizeDisplaySections, type DisplaySections } from '../../../../shared/displaySections'

// DP-30 (Prompt 157, replaces DP-14's useAdjustmentStyle): the Settings > Display checkboxes `Histogram` / `Brightness and Contrast`, read from settings.json when a panel mounts; the
// Settings window announces a change through this event so an open panel switches at once, without reopening an image. Missing / invalid = Histogram only (never an error).
const EVENT = 'bs-display-sections'

export function announceDisplaySections(sections: DisplaySections): void {
  window.dispatchEvent(new CustomEvent<DisplaySections>(EVENT, { detail: sections }))
}

export function useDisplaySections(): DisplaySections {
  const [sections, setSections] = useState<DisplaySections>(DEFAULT_DISPLAY_SECTIONS)
  useEffect(() => {
    let cancelled = false
    void window.api.fileNav
      .readSettings()
      .then((settings) => {
        if (!cancelled) setSections(normalizeDisplaySections(settings))
      })
      .catch(() => undefined)
    const listener = (event: Event): void => {
      const detail = (event as CustomEvent<DisplaySections>).detail
      setSections(normalizeDisplaySections({ displayShowHistogram: detail?.histogram, displayShowBrightnessContrast: detail?.brightnessContrast }))
    }
    window.addEventListener(EVENT, listener)
    return () => {
      cancelled = true
      window.removeEventListener(EVENT, listener)
    }
  }, [])
  return sections
}
