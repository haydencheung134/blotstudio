// Prompt 297 (wave 296, spec Rev 337 OB-5 / OB-V2 `Measurements`) - the REFERENCE recompute of a stored measurement from region.bin, exactly as the app's
// quantification (src/main/quantification/measure.ts + measureValues.ts) does it: pure TypeScript on typed arrays (no Node, no DOM); the viewer (P299) inlines it.
//
// The rule, in the app's own order: the region's corners are in ORIENTED source pixels; the pixels visited are the window floor(minX)..ceil(maxX) x
// floor(minY)..ceil(maxY) of the corners, clamped to the image, row by row; a pixel is inside when its CENTRE (x + 0.5, y + 0.5) is inside the polygon by the
// even-odd crossing test below; its value is the sample (colour: the unweighted mean of the three channels), or `white - sample` when the image is measured
// inverted (Dark bands); a non-finite value is left out of the sum and the count; fewer than `minimumPixels` pixels = no value.

import type { OpenBlotQuantRegion, OpenBlotQuantRules } from './openBlotTypes'
import type { RegionSamples } from './rebuildPanel'

export interface RecomputedMeasurement {
  rawIntegratedDensity: number | null
  pixelCount: number
  meanPerPixel: number | null
  nonFiniteCount: number
}

// The app's even-odd test (shared/cropGeometry.ts pointInPolygon), copied unchanged so the answer is bit-for-bit the same.
export function pointInPolygon(px: number, py: number, corners: ReadonlyArray<readonly [number, number]>): boolean {
  let inside = false
  for (let i = 0; i < corners.length; i += 1) {
    const j = (i + corners.length - 1) % corners.length
    const a = corners[i]
    const b = corners[j]
    if ((a[1] > py) !== (b[1] > py) && px < ((b[0] - a[0]) * (py - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside
  }
  return inside
}

// `region` = the decoded region.bin; `origin` = region.x / region.y (where the region sits in the oriented source); `imageSize` = the oriented full size.
export function recomputeQuantRegion(
  region: RegionSamples,
  origin: { x: number; y: number },
  imageSize: { width: number; height: number },
  quantRegion: Pick<OpenBlotQuantRegion, 'geometry'>,
  rules: Pick<OpenBlotQuantRules, 'quantInverted' | 'white' | 'collapseColour' | 'minimumPixels'>
): RecomputedMeasurement {
  // back to source pixels (an integer offset: exact)
  const corners = quantRegion.geometry.corners.map(([x, y]) => [x + origin.x, y + origin.y] as const)
  const xs = corners.map((p) => p[0])
  const ys = corners.map((p) => p[1])
  const left = Math.max(0, Math.floor(Math.min(...xs)))
  const top = Math.max(0, Math.floor(Math.min(...ys)))
  const width = Math.max(1, Math.min(Math.ceil(Math.max(...xs)), imageSize.width) - left)
  const height = Math.max(1, Math.min(Math.ceil(Math.max(...ys)), imageSize.height) - top)
  const ch = region.channels
  const collapse = rules.collapseColour && ch >= 3
  const white = rules.white ?? 0
  let sum = 0
  let count = 0
  let nonFinite = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sx = left + x
      const sy = top + y
      if (!pointInPolygon(sx + 0.5, sy + 0.5, corners)) continue
      const rx = sx - origin.x
      const ry = sy - origin.y
      if (rx < 0 || ry < 0 || rx >= region.width || ry >= region.height) throw new Error('the measured region reaches outside region.bin')
      const idx = (ry * region.width + rx) * ch
      const s = region.samples
      const raw = collapse ? (s[idx] + s[idx + 1] + s[idx + 2]) / 3 : s[idx]
      const v = rules.quantInverted ? white - raw : raw
      if (!Number.isFinite(v)) {
        nonFinite++
        continue
      }
      sum += v
      count++
    }
  }
  if (count < rules.minimumPixels) return { rawIntegratedDensity: null, pixelCount: count, meanPerPixel: null, nonFiniteCount: nonFinite }
  return { rawIntegratedDensity: sum, pixelCount: count, meanPerPixel: sum / count, nonFiniteCount: nonFinite }
}

// OB-V2 `Measurements`: `Matches` when equal (relative difference below 1e-9), else the difference in per cent of the stored value.
export function measurementVerdict(stored: number | null, recomputed: number | null): { matches: boolean; differsByPct: number | null } {
  if (stored === null || recomputed === null) return { matches: stored === recomputed, differsByPct: null }
  const scale = Math.max(Math.abs(stored), 1e-12)
  const rel = Math.abs(recomputed - stored) / scale
  return { matches: rel < 1e-9, differsByPct: rel < 1e-9 ? 0 : rel * 100 }
}
