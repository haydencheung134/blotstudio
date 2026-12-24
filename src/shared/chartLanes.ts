// §10.6.2 / §10.5 - lane alignment: where a quantification region's centre falls across a crop cell. A figure cell shows its source image
// through a frame (CropFrame: the left / right edge centres in source-image pixels; figureCellRender.renderFigureCellFrame): the cell's
// x axis runs along leftEdgeCenter -> rightEdgeCenter and ONE uniform scale maps the frame length onto the cell's width. So a source
// point's x position as a FRACTION of the cell width depends only on the frame - never on the cell's pixel size or the cell height -
// which is what lets main resolve it once and the renderer multiply by the cell's current width.

import type { AnnotationGeometry, AnnotationTool, Point, RectangleGeometry, RectilinearCropGeometry } from './annotationTypes'
import { frameAngle, frameLength, type CropFrame } from './figureCellFrame'

export function regionCentre(tool: AnnotationTool, geometry: AnnotationGeometry): Point {
  if (tool === 'rectangle') {
    const g = geometry as RectangleGeometry
    return { x: g.x + g.width / 2, y: g.y + g.height / 2 }
  }
  const g = geometry as RectilinearCropGeometry
  return { x: (g.leftPoint.x + g.rightPoint.x) / 2, y: (g.leftPoint.y + g.rightPoint.y) / 2 }
}

// 0 = the cell's left edge, 1 = its right edge (values outside [0, 1] are regions beyond the crop). null = a degenerate frame.
export function projectToCellFraction(point: Point, frame: CropFrame): number | null {
  const length = frameLength(frame)
  if (!(length > 0)) return null
  const angle = frameAngle(frame)
  const midX = (frame.leftEdgeCenter.x + frame.rightEdgeCenter.x) / 2
  const midY = (frame.leftEdgeCenter.y + frame.rightEdgeCenter.y) / 2
  // renderFigureCellFrame: translate(-mid), rotate(-angle), scale(cellWidth / length), then the cell centre.
  const along = (point.x - midX) * Math.cos(angle) + (point.y - midY) * Math.sin(angle)
  return along / length + 0.5
}

// More than a quarter turn from the source image's axes (the frame's own rotation) cannot be aligned: the lanes would read backwards
// or sideways. A tolerance covers float noise at exactly 90 degrees.
export const LANE_MAX_ROTATION_DEG = 90.0001

export function frameRotationDegrees(frame: CropFrame): number {
  return (frameAngle(frame) * 180) / Math.PI
}

export type LaneAvailability = { ok: true } | { ok: false; reason: string }

export function laneAvailability(input: { cellIsCrop: boolean; cellImageId: string | null; sourceImageId: string | null; frame: CropFrame | null }): LaneAvailability {
  if (!input.cellIsCrop || input.frame === null) return { ok: false, reason: 'That cell has no crop.' }
  if (input.sourceImageId === null) return { ok: false, reason: 'The chart is detached; relink it to a source first.' }
  if (input.cellImageId !== input.sourceImageId) return { ok: false, reason: 'That cell shows a different image than the chart’s source.' }
  const degrees = Math.abs(frameRotationDegrees(input.frame))
  if (degrees > LANE_MAX_ROTATION_DEG) return { ok: false, reason: 'That cell is rotated more than a quarter turn.' }
  return { ok: true }
}

// The alignment of a chart to a cell's columns, in the chart's own box: the plot area starts at the chart's left margin (set by the
// layout) and is `cellWidth` wide. Moving the chart moves the plot with it; a changed cell width / frame re-flows the bars.
export function laneBarFractions(centres: ReadonlyArray<Point>, frame: CropFrame): Array<number | null> {
  return centres.map((c) => projectToCellFraction(c, frame))
}
