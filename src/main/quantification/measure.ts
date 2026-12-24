import { pointInPolygon, polygonCornersFor } from '../../shared/cropGeometry'
import { QUANT_MIN_REGION_PIXELS } from '../../shared/quantificationTypes'
import type { QuantMeasurement, QuantRegionRow } from '../../shared/quantificationTypes'
import type { ImageRow } from '../../shared/imageTypes'
import type { AnnotationGeometry } from '../../shared/annotationTypes'
import { readRawWindow } from '../export/rasterizeCrop'

// Prompt 232: the value rules live in measureValues.ts (moved unchanged); re-exported for every caller of this module
import { effectivePixelValue, whitePointOf, type MeasureRegionOptions } from './measureValues'
export { collapsesColour, effectivePixelValue, whitePointOf, type MeasureRegionOptions } from './measureValues'

// §8.9.1 — measures RAW SOURCE PIXELS at native bit depth, entirely bypassing the §6 display-
// adjustment pipeline. **Deliberately does NOT call `rasterizeCropLossless`/`rasterizeCropCore`**
// (bilinear-resamples to deskew rotated crops AND applies the display adjustment LUT — either
// alone corrupts a measurement); reuses only the layer beneath: `readRawWindow` (decode + native-
// depth raw extract, no resample, no LUT), factored out of `rasterizeCropCore` for exactly this.
export async function measureRegion(
  projectRoot: string,
  imageRow: ImageRow,
  region: QuantRegionRow,
  opts: MeasureRegionOptions
): Promise<QuantMeasurement | null> {
  const geometry = JSON.parse(region.geometry_json) as AnnotationGeometry
  const corners = polygonCornersFor(region.tool, geometry) // §5.2.1, unchanged
  const xs = corners.map((p) => p.x)
  const ys = corners.map((p) => p.y)
  const bbox = { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) }

  // Prompt 141: `nativeColourspace` reads a 16-bit source as true 16-bit values (ONE channel for greyscale); 8-bit reads are unchanged
  const raw = await readRawWindow(projectRoot, imageRow, bbox, new Map(), { preserveDepth: true, keepNonFinite: true, nativeColourspace: true })

  const white = whitePointOf(raw, opts)
  let sum = 0
  let count = 0
  let nonFiniteCount = 0
  for (let y = 0; y < raw.height; y++) {
    for (let x = 0; x < raw.width; x++) {
      // §8.9.1 — pixel CENTRE is the membership test point, in source-image world space.
      const worldPoint = { x: raw.left + x + 0.5, y: raw.top + y + 0.5 }
      if (!pointInPolygon(worldPoint, corners)) continue // §5.4, unchanged
      const idx = (y * raw.width + x) * raw.channels
      const v = effectivePixelValue(raw.pixels, idx, white, opts, raw.channels)
      // Prompt 133: a NaN / +-Inf pixel of a float image is not a measurement - excluded from the sum AND from the count, and reported
      if (!Number.isFinite(v)) {
        nonFiniteCount += 1
        continue
      }
      sum += v
      count += 1
    }
  }

  // §8.9.1 — a region below the pixel floor measures as unpopulated rather than producing a
  // statistically meaningless number; the caller renders "—".
  if (count < QUANT_MIN_REGION_PIXELS) return null

  // §8.9.1 — negative values are real (misconfigured invert, badly placed background) and must
  // never be clamped or abs()'d; they are a useful diagnostic that abs() would destroy.
  return { rawIntegratedDensity: sum, pixelCount: count, meanPerPixel: sum / count, nonFiniteCount }
}
