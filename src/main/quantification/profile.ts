import { polygonCornersFor } from '../../shared/cropGeometry'
import type { QuantProfiles, QuantRegionRow } from '../../shared/quantificationTypes'
import type { ImageRow } from '../../shared/imageTypes'
import type { AnnotationGeometry, AnnotationTool } from '../../shared/annotationTypes'
import { readRawWindow } from '../export/rasterizeCrop'
import type { MeasureRegionOptions } from './measureValues'
import { computeProfilesWith } from './profileCore'

// §8.9.8 item 3 — picks a downsampleFactor for the LIVE-drag caller only (R2-DATA's
// getQuantProfilesForGeometry — the sole caller of computeProfilesForGeometry with geometry that
// isn't already a settled, stored row). Measured on this machine (see verify-quantification.ts's
// performance section): the JS scan+bin loop costs ~20ns/pixel of the region's axis-aligned
// bounding window, on top of a ~54ms fixed readRawWindow floor that downsampling cannot reduce.
// PIXEL_BUDGET keeps the scan itself comfortably under the fixed floor (well inside a throttled
// live-drag's ~100ms/call ceiling) rather than dominating it. Below the budget, factor is 1 (exact)
// — most regions a user actually draws are far smaller than the "biggest realistic case" this was
// tuned against, and stay exact for free. Only a region whose bounding window is large enough to
// genuinely stutter gets downsampled, and the committed/stored path (computeProfiles) never calls
// this at all, so a settled plot is always exact regardless of region size.
const LIVE_DRAG_PIXEL_BUDGET = 1_500_000

export function recommendedDownsampleFactor(tool: AnnotationTool, geometry: AnnotationGeometry): number {
  const corners = polygonCornersFor(tool, geometry)
  const xs = corners.map((p) => p.x)
  const ys = corners.map((p) => p.y)
  const bboxPixels = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys))
  if (bboxPixels <= LIVE_DRAG_PIXEL_BUDGET) return 1
  return Math.max(1, Math.ceil(Math.sqrt(bboxPixels / LIVE_DRAG_PIXEL_BUDGET)))
}

// §8.9.8 — two rotation-aware profile arrays, a verification aid (never the measurement
// mechanism): alongLength[i] is the intensity AVERAGED across the region's width at position i
// along its own length axis; acrossWidth[j] is the intensity averaged along the length at
// position j across the width axis. Computed the same way as measureRegion — real source pixels,
// pixel-centre polygon membership, the same effective (channel-collapsed, inverted-or-not) value —
// so a plot can never contradict the number beside it. Deliberately does NOT resample/bilinear-
// sample onto a deskewed grid the way rasterizeCropCore does for export: that would average
// synthesized interpolated values into the plot, the same trap §8.9.1 forbids for the measurement
// itself. Instead each REAL raw pixel inside the region is projected onto the region's own
// length/width axes (the same edgeU/edgeV rasterizeCropCore derives from the corners) and binned
// by that projection — one bin per pixel of length/width, matching rasterizeCropCore's own output
// resolution, but built from actual pixel values, not interpolated ones.
//
// §8.9.8 item 3 — this is also the entry point for LIVE-DRAG plots: it takes tool+geometry
// directly rather than a stored row, so it can be called with a region's UNCOMMITTED geometry
// mid-drag (R2-DATA's profilesForGeometry IPC endpoint calls this with no DB read/write at all).
// computeProfiles (below) is the stored-row convenience wrapper — it only parses geometry_json and
// delegates here, so the two paths can never compute the math differently.
// §8.9.8 item 3 — measured cost on the biggest realistic case (a 3000x1800 region, rotated 25deg,
// over a 6000x6000 16-bit source — see scripts/verify-quantification.ts's performance section):
// ~260ms/call sustained, well past a throttled live-drag's ~100ms budget before calls start
// backing up (this runs synchronously on the single main-process thread, so a slow call also
// blocks unrelated IPC for that whole window, not just the plot). `downsampleFactor` (default 1 =
// exact, unchanged for every existing caller) strides the pixel scan by that factor in both x and
// y — a 2D grid stride, not a 1D "every Nth pixel in scan order", so spatial coverage stays even
// across both axes. It only thins how many real pixels feed each bin's average; it never
// interpolates a value that didn't exist on the sensor, so it stays on the correct side of
// §8.9.1's trap. factor=3 measured ~30ms/call (about 9x fewer samples, matching factor²) — see the
// verify script's reported numbers for the actual run. Apply this ONLY on the live-drag path
// (R2-DATA's profilesForGeometry caller); the stored/committed path (computeProfiles below) never
// passes it, so a settled region's plot is always the exact computation.
// Prompt 232: the math moved, unchanged, to profileCore.ts (the raw-window reader is passed in); this keeps the name and signature every caller uses.
export async function computeProfilesForGeometry(
  projectRoot: string,
  imageRow: ImageRow,
  tool: AnnotationTool,
  geometry: AnnotationGeometry,
  opts: MeasureRegionOptions,
  downsampleFactor = 1
): Promise<QuantProfiles> {
  return computeProfilesWith(readRawWindow, projectRoot, imageRow, tool, geometry, opts, downsampleFactor)
}

// Stored-row convenience wrapper used by the committed-region path (results(regionId) etc.) —
// parses geometry_json and delegates to computeProfilesForGeometry above. Does not fork the math.
export async function computeProfiles(
  projectRoot: string,
  imageRow: ImageRow,
  region: QuantRegionRow,
  opts: MeasureRegionOptions
): Promise<QuantProfiles> {
  const geometry = JSON.parse(region.geometry_json) as AnnotationGeometry
  return computeProfilesForGeometry(projectRoot, imageRow, region.tool, geometry, opts)
}
