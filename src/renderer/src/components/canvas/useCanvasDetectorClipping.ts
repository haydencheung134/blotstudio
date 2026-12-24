import { useMemo } from 'react'
import { useDetectorClipping, useDetectorClippingMask } from '../adjustments/useDetectorClipping'
import { legendChipRows } from '../../../../shared/detectorClipping'
import { clippedFractions, type DisplayParams } from '../../../../shared/displayModel'
import { OVERLAY_COLOURS, type ClipColours, type SaturatedMask } from '../../../../shared/displayHistogram'
import type { ImageRow, ImageStatsDto, NativeDisplayBuffer } from '../../../../shared/imageTypes'

type ClipCounts = { saturated: number; high: number; low: number }

// Prompt 301 (DC-1 / DC-4): the image canvas's part of detector-level clipping. Once main has counted the FULL-RESOLUTION samples, the overlay's magenta comes from
// that mask mapped onto the working picture (a grid pixel is magenta when any full-resolution pixel inside it is clipped); until then (`Counting…`) the working
// picture's own count, as before. The legend chip: magenta = the full-resolution detector count; red / blue = the statistics' pixels at or above Max / at or below
// Min (the Display details percentages, from the current numbers); a set gives its composite's counts (setClipLegend).
export function useCanvasDetectorClipping(input: {
  image: ImageRow
  native: NativeDisplayBuffer | null
  showClipping: boolean
  liveSource: unknown
  setClipLegend: ClipCounts | null
  display: DisplayParams | null
  stats: ImageStatsDto | null
  clipColours: ClipColours
}): { saturationMask: SaturatedMask | null; detectorDone: boolean; legendCounts: ClipCounts | null; legendRows: Array<{ text: string; colour: string }> } {
  const { image, native, showClipping, liveSource, setClipLegend, display, stats, clipColours } = input
  const detector = useDetectorClipping(native ? image : null)
  const detectorMask = useDetectorClippingMask(native ? image : null, detector, native?.width ?? 0, native?.height ?? 0, showClipping)
  const saturationMask = useMemo(() => (detectorMask && native ? { data: detectorMask, width: native.width, height: native.height } : null), [detectorMask, native])
  const detectorDone = detector?.status === 'done'
  const detectorCount = detector?.status === 'done' ? detector.summary.count : 0
  const detectorMax = detector?.status === 'done' ? detector.summary.maxValue : null
  const isSet = liveSource !== null && liveSource !== undefined
  const legendCounts = useMemo((): ClipCounts | null => {
    if (!showClipping) return null
    if (isSet) return setClipLegend
    if (!display) return null
    let high = 0
    let low = 0
    if (stats && stats.nPixels > 0) {
      const f = clippedFractions(stats.histBins, stats.histLo, stats.histHi, display.min, display.max, stats.nPixels)
      low = Math.round(f.below * stats.nPixels)
      high = Math.round(f.above * stats.nPixels)
    }
    if (detectorMax !== null && detectorMax >= display.max) high = Math.max(0, high - detectorCount) // a clipped pixel is painted magenta, not red
    return { saturated: detectorCount, high, low }
  }, [showClipping, isSet, setClipLegend, display, stats, detectorCount, detectorMax])
  const legendColours = isSet ? OVERLAY_COLOURS : clipColours
  const legendRows = legendCounts
    ? legendChipRows(legendCounts).map((text) => {
        const c = text.startsWith('Magenta') ? legendColours.saturated : text.startsWith('Red') ? legendColours.high : legendColours.low
        return { text, colour: `rgb(${c[0]}, ${c[1]}, ${c[2]})` }
      })
    : []
  return { saturationMask, detectorDone, legendCounts, legendRows }
}
