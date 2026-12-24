// Prompt 216 (SL-5) - the tutorial's planned crop / region geometries, in image pixels of the (padded) sample pictures, DERIVED from the band geometry in
// shared/tutorialSample.ts (the rows the pictures are drawn from): each holds every band of its row, ends included, with SAMPLE_SPARE to spare, and the 2-Line Area /
// Band Select follow their row's tilt. No database and no Electron, so a plain-Node test checks them against the picture's pixels. tutorialPlan.ts writes them.
import type { AnnotationGeometry, RectilinearCropGeometry } from '../../shared/annotationTypes'
import {
  sampleLadderCrop, sampleLaneBand, sampleRectangleRows, sampleRowLine, sampleRowRect, SAMPLE_BACKGROUND, SAMPLE_ROW_A, SAMPLE_ROW_G, SAMPLE_ROWS_B, SAMPLE_ROWS_H, SAMPLE_TURN_DEG, type SampleRect, type SampleRow
} from '../../shared/tutorialSample'
import { SAMPLE_CONTENT_HEIGHT, SAMPLE_CONTENT_WIDTH, SAMPLE_MARGIN_X, SAMPLE_MARGIN_Y } from './samplePixels'

// Prompt 209 (SL-1): the sample pictures hold the blot (W x H, 8 lanes of LANE px) in their middle, with wide margins; every planned place is written relative to the
// blot and moved into the picture by `box` / `at` (the pixel form of the shared `samplePoint`)
const W = SAMPLE_CONTENT_WIDTH
const H = SAMPLE_CONTENT_HEIGHT
const OX = SAMPLE_MARGIN_X
const OY = SAMPLE_MARGIN_Y
export const box = (x: number, y: number, width: number, height: number, rotationDeg = 0): AnnotationGeometry => ({ x: OX + x, y: OY + y, width, height, rotationDeg })

// Prompt 216 (SL-5): every planned place is DERIVED from the band geometry in shared/tutorialSample.ts (the rows the pictures are drawn from), never typed by hand:
// each box / line holds every band of its row, ends included, with SAMPLE_SPARE to spare, and follows the row's tilt. Blot fractions -> picture pixels.
const rectBox = (r: SampleRect, rotationDeg = 0): AnnotationGeometry => box(r.x0 * W, r.y0 * H, (r.x1 - r.x0) * W, (r.y1 - r.y0) * H, rotationDeg)
const lineOf = (row: SampleRow): RectilinearCropGeometry => {
  const line = sampleRowLine(row)
  return { leftPoint: { x: OX + line.left.x * W, y: OY + line.left.y * H }, rightPoint: { x: OX + line.right.x * W, y: OY + line.right.y * H }, halfWidth: line.halfWidth }
}
const [ROW_B1] = SAMPLE_ROWS_B
const [ROW_H_THICK, ROW_H_THIN, ROW_H_LEVEL] = SAMPLE_ROWS_H
// Prompt 225 (TU-63, B-1): the basics crop is a 2-Line Area along blot B's first row: the line from just left of the first band to just right of the last, through the band
// centres (the user's three dots), and the width that holds every band
export const BASICS_LINE: RectilinearCropGeometry = lineOf(ROW_B1)
export const TWO_LINE: RectilinearCropGeometry = lineOf(ROW_H_THICK)
export const BAND_SELECT: RectilinearCropGeometry = lineOf(ROW_H_THIN)
const LEVEL_ROWS = sampleRectangleRows(ROW_H_LEVEL)
export const RECT_SHAPE: AnnotationGeometry = rectBox(LEVEL_ROWS.shape)
export const RECT_ADJUSTED: AnnotationGeometry = rectBox(LEVEL_ROWS.adjusted)
// Prompt 205 (TU-21): the Turn step's planned result (the adjusted box, turned about its centre; Prompt 216: by SAMPLE_TURN_DEG so the turned box still holds the whole row)
// Prompt 225 (TU-64, B-3): turned ANTICLOCKWISE, the way the demo's handle drag (the right-hand end handle pulled up) turns it: the crop rotation is the angle of the box's x axis in
// the picture (y down), so a right end that goes up is a NEGATIVE angle
export const RECT_TURNED: AnnotationGeometry = rectBox(LEVEL_ROWS.adjusted, -SAMPLE_TURN_DEG)
export const LANE_BOX = (lane: number): AnnotationGeometry => rectBox(sampleRowRect(SAMPLE_ROW_A, sampleLaneBand(lane)))
export const BACKGROUND_BOX: AnnotationGeometry = rectBox(SAMPLE_BACKGROUND)
export const FOLDER_CROP: AnnotationGeometry = rectBox(sampleRowRect(SAMPLE_ROW_G)) // Prompt 206 (TU-22): the crop on the folder's picture (one band row)
export const LADDER_CROP: AnnotationGeometry = rectBox(sampleLadderCrop())

