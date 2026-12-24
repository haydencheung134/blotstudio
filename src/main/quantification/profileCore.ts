// Prompt 232 (spec 10D AI-19) - the body of computeProfilesForGeometry (profile.ts), moved here unchanged except that the raw-window reader is PASSED IN: profile.ts passes
// the app's readRawWindow (exactly as before); the read-only AI assistant server passes its own (no write into the library's decoded cache). The math is one copy.
import { pointInPolygon, polygonCornersFor } from '../../shared/cropGeometry'
import type { QuantProfiles } from '../../shared/quantificationTypes'
import type { ImageRow } from '../../shared/imageTypes'
import type { AnnotationGeometry, AnnotationTool } from '../../shared/annotationTypes'
import type { DecodedSource, RawWindowRead } from '../export/rasterizeCropCore'
import { effectivePixelValue, whitePointOf, type MeasureRegionOptions } from './measureValues'

export type RawWindowReader = (
  projectRoot: string,
  image: ImageRow,
  bbox: { minX: number; maxX: number; minY: number; maxY: number },
  cache: Map<string, DecodedSource>,
  opts: { preserveDepth: boolean; keepNonFinite?: boolean; nativeColourspace?: boolean }
) => Promise<RawWindowRead>

export async function computeProfilesWith(
  readRaw: RawWindowReader,
  projectRoot: string,
  imageRow: ImageRow,
  tool: AnnotationTool,
  geometry: AnnotationGeometry,
  opts: MeasureRegionOptions,
  downsampleFactor = 1
): Promise<QuantProfiles> {
  const corners = polygonCornersFor(tool, geometry) // §5.2.1, unchanged

  // Same edge-vector derivation rasterizeCropCore uses: corners are [topLeft, topRight,
  // bottomRight, bottomLeft]; edgeU is the region's own "length" axis, edgeV its "width" axis.
  const [tl, tr, , bl] = corners
  const edgeU = { x: tr.x - tl.x, y: tr.y - tl.y }
  const edgeV = { x: bl.x - tl.x, y: bl.y - tl.y }
  const lenU = Math.hypot(edgeU.x, edgeU.y)
  const lenV = Math.hypot(edgeV.x, edgeV.y)
  const dirU = lenU > 0 ? { x: edgeU.x / lenU, y: edgeU.y / lenU } : { x: 0, y: 0 }
  const dirV = lenV > 0 ? { x: edgeV.x / lenV, y: edgeV.y / lenV } : { x: 0, y: 0 }
  const binsU = Math.max(1, Math.round(lenU))
  const binsV = Math.max(1, Math.round(lenV))

  const xs = corners.map((p) => p.x)
  const ys = corners.map((p) => p.y)
  const bbox = { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) }
  const raw = await readRaw(projectRoot, imageRow, bbox, new Map(), { preserveDepth: true, keepNonFinite: true, nativeColourspace: true })

  const alongLengthSum = new Array<number>(binsU).fill(0)
  const alongLengthCount = new Array<number>(binsU).fill(0)
  const acrossWidthSum = new Array<number>(binsV).fill(0)
  const acrossWidthCount = new Array<number>(binsV).fill(0)

  const white = whitePointOf(raw, opts)
  const stride = Math.max(1, Math.round(downsampleFactor))
  for (let y = 0; y < raw.height; y += stride) {
    for (let x = 0; x < raw.width; x += stride) {
      const worldPoint = { x: raw.left + x + 0.5, y: raw.top + y + 0.5 } // pixel centre, §8.9.1
      if (!pointInPolygon(worldPoint, corners)) continue
      const idx = (y * raw.width + x) * raw.channels
      const v = effectivePixelValue(raw.pixels, idx, white, opts, raw.channels)
      if (!Number.isFinite(v)) continue // Prompt 133: NaN / +-Inf are not part of a profile either

      const relX = worldPoint.x - tl.x
      const relY = worldPoint.y - tl.y
      const u = relX * dirU.x + relY * dirU.y // distance along the length axis
      const vProj = relX * dirV.x + relY * dirV.y // distance along the width axis
      const binU = Math.min(binsU - 1, Math.max(0, Math.floor(u)))
      const binV = Math.min(binsV - 1, Math.max(0, Math.floor(vProj)))

      alongLengthSum[binU] += v
      alongLengthCount[binU] += 1
      acrossWidthSum[binV] += v
      acrossWidthCount[binV] += 1
    }
  }

  // §8.9.8 — AVERAGE, never sum, across each slice, so the plot's scale isn't inflated by
  // however wide/long the region happens to be. An empty bin (can occur at a tapered/rotated
  // region's own extreme corners) reports 0 rather than NaN.
  const alongLength = alongLengthSum.map((s, i) => (alongLengthCount[i] ? s / alongLengthCount[i] : 0))
  const acrossWidth = acrossWidthSum.map((s, i) => (acrossWidthCount[i] ? s / acrossWidthCount[i] : 0))

  return { alongLength, acrossWidth }
}
