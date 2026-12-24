// §10.4/§6.6 — a figure cell's independent, post-insertion crop frame: a plain (unrotated-in-
// its-own-frame) rectangle in source-image pixel space, stored as `figure_cells.crop_frame_json`.
// Shared between main (§10.4's insertion write, figurePanelRepository.ts) and renderer (§6.6's
// rendering pipeline, figureCellRender.ts) — one derivation, not reimplemented per side.

import { distance, rectangleCorners } from './cropGeometry'
import type { AnnotationGeometry, AnnotationTool, Point, RectangleGeometry, RectilinearCropGeometry } from './annotationTypes'

export interface CropFrame {
  leftEdgeCenter: Point
  rightEdgeCenter: Point
}

export function frameLength(frame: CropFrame): number {
  return distance(frame.leftEdgeCenter, frame.rightEdgeCenter)
}

export function frameAngle(frame: CropFrame): number {
  return Math.atan2(frame.rightEdgeCenter.y - frame.leftEdgeCenter.y, frame.rightEdgeCenter.x - frame.leftEdgeCenter.x)
}

// §10.4 — a one-time conversion at insertion; the frame is independent of the annotation from
// this point on (§10.5). lineCrop/twoLineRect share one case (§5.1: identical geometry shape).
export function deriveInitialFrame(tool: AnnotationTool, geometry: AnnotationGeometry): CropFrame {
  if (tool === 'rectangle') {
    const corners = rectangleCorners(geometry as RectangleGeometry) // [topLeft, topRight, botRight, botLeft], §5.2.1
    return {
      leftEdgeCenter: { x: (corners[0].x + corners[3].x) / 2, y: (corners[0].y + corners[3].y) / 2 },
      rightEdgeCenter: { x: (corners[1].x + corners[2].x) / 2, y: (corners[1].y + corners[2].y) / 2 }
    }
  }
  const g = geometry as RectilinearCropGeometry
  return { leftEdgeCenter: g.leftPoint, rightEdgeCenter: g.rightPoint }
}

export function derivePerpExtent(tool: AnnotationTool, geometry: AnnotationGeometry): number {
  if (tool === 'rectangle') return (geometry as RectangleGeometry).height
  return (geometry as RectilinearCropGeometry).halfWidth * 2 // full thickness, §5.1
}

// **MW-mark live-tracking fix, found via a real user report:** a figure cell's frame is an
// independent post-insertion pan/zoom/rotate window (this file's own header comment) — but a
// bound-annotation 'right' cell's MW marks (§4.2/§8.4.1) were computed purely against the ORIGINAL
// annotation's fixed geometry (mwMarkGeometry.ts's resolveOne, fed from the `annotations` table),
// with zero awareness of any cell's own frame. At insertion the two coincide exactly
// (deriveInitialFrame above), so this was invisible until a user actually dragged a handle — after
// that, the marks stayed frozen at their pre-drag positions instead of tracking the now-adjusted
// crop window, on-screen AND after commit (crop_frame_json persisted, but never read by mark
// resolution at all).
//
// Fixed by converting a `CropFrame` (+ its cell's own `frameHeightPx`/`cellWidthPx`) into a
// synthetic `RectangleGeometry` — same local-frame convention resolveOne already assumes (origin
// at centre, `x`/`y` the UNROTATED top-left corner, rotation applied around that centre) — so
// callers can feed it into the EXISTING mwMarkGeometry.ts pipeline as a single crop candidate,
// with no duplicated per-mark math. The perpendicular (thickness) extent is derived, not stored:
// `renderFigureCellFrame` (figureCellRender.ts) applies ONE uniform `scale = cellWidthPx / length`
// to both axes when rasterizing, so the SOURCE-space thickness actually visible in a
// `frameHeightPx`-tall output is `frameHeightPx / scale` — i.e. it grows/shrinks in lockstep with
// `length` as a handle drag zooms in/out, exactly mirroring what's actually rendered.
export function frameToRectangleGeometry(frame: CropFrame, frameHeightPx: number, cellWidthPx: number): RectangleGeometry {
  const length = frameLength(frame)
  const thickness = cellWidthPx > 0 ? (frameHeightPx * length) / cellWidthPx : 0
  const midX = (frame.leftEdgeCenter.x + frame.rightEdgeCenter.x) / 2
  const midY = (frame.leftEdgeCenter.y + frame.rightEdgeCenter.y) / 2
  return {
    x: midX - length / 2,
    y: midY - thickness / 2,
    width: length,
    height: thickness,
    rotationDeg: (frameAngle(frame) * 180) / Math.PI
  }
}

// Prompt 177 (rev 277 CG-4): the height a crop cell is drawn at, for a cell `cellWidthPx` wide. A cell read from a v31 library carries `crop_aspect` (its crop's
// thickness / length), so a column-width change keeps the crop AREA and scales the picture: height = width x aspect. Within 1e-6 px of the stored
// `frame_height_px` the stored number is returned as it is, so a figure at rest draws bit-for-bit as before. Without an aspect (a locked figure keeps its
// lock, a v30 library, an older caller) it is the stored height. Null = not a drawn crop.
export const CROP_HEIGHT_SAME_EPS = 1e-6
export function cropCellHeightPx(cell: { frame_height_px: number | null; crop_aspect?: number | null }, cellWidthPx: number): number | null {
  if (cell.frame_height_px === null) return null
  const aspect = cell.crop_aspect
  if (aspect === undefined || aspect === null || !(aspect > 0) || !(cellWidthPx > 0)) return cell.frame_height_px
  const height = cellWidthPx * aspect
  return Math.abs(height - cell.frame_height_px) <= CROP_HEIGHT_SAME_EPS ? cell.frame_height_px : height
}
