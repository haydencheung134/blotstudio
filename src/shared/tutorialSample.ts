// Prompt 181 (spec Rev 277 TU-1) - names of the tutorial's sample library that both main (which builds it) and the renderer (whose steps open it) use.
export const TUTORIAL_LIBRARY_NAME = 'Sample library (tutorial)'
export const SAMPLE_FIGURE_TITLE = 'Sample figure'
// Prompt 220 (spec Rev 301 TU-52): the ladder tour's own figure, made by its `See it in a figure` step (the ladder crop goes into its merged cell, the MW labels beside it)
export const SAMPLE_LADDER_FIGURE_TITLE = 'Ladder figure'
// Prompt 227 (spec Rev 302 TU-67, L-4): the ladder crop the tour's last step drops into `Ladder figure` is named for the user (protein and entry), so the protein label beside
// the cell reads `Actin`; then the user moves the cell's LEFT alignment handle up: the crop window turns clockwise (the band tilts) and the MW labels follow it.
// The planned turn (the demo's drag, the step's planned result) and the least turn that finishes the step (DEFAULTs).
export const SAMPLE_LADDER_FIGURE_ENTRY = 'Experiment 1'
export const SAMPLE_LADDER_TILT_DEG = 5
export const SAMPLE_LADDER_TILT_MIN_DEG = 3
// a crop frame's clockwise turn in degrees: its left end LOWER than its right end in the picture (y down) is a positive turn, which is what moving the cell's left handle up
// makes (figure cells, spec 10.5: the left handle turns the window about the right edge's middle)
export function cropFrameTiltDeg(frame: { leftEdgeCenter: { x: number; y: number }; rightEdgeCenter: { x: number; y: number } }): number {
  return (Math.atan2(frame.leftEdgeCenter.y - frame.rightEdgeCenter.y, frame.rightEdgeCenter.x - frame.leftEdgeCenter.x) * 180) / Math.PI
}
export const SAMPLE_CROP_PROTEIN = 'Actin'
export const SAMPLE_LIBRARY_FOLDER = 'Sample library'
export const SAMPLE_FILES_FOLDER = 'Sample files'
// Prompt 200 (TU-14): the molecular weight ladder picture (`Sample blot E (ladder).png`). Lane 1 holds the ladder: seven sharp bands, evenly spread
// (fractions of the picture's height, top to bottom) and labelled, in the same order, with these sizes (kDa). The first seven values of the Bio-Rad Precision Plus
// All Blue ladder are these, so the ladder tool's own list gives the same sizes.
// Prompt 209 (SL-1): every synthetic picture is drawn with its blot (lanes, bands, ladder) inside the central half of the picture, at least 25 % empty margin
// on each of the four sides, in the image file itself. The fractions in this file and in the tours (band fractions, lane / box points) are fractions of the BLOT
// (0 = its left / top edge, 1 = its right / bottom edge); `samplePoint` turns one into a fraction of the whole picture, the only mapping any tour point, demo
// point, expect, planned shape or test coordinate goes through.
export const SAMPLE_MARGIN = 0.25
export const SAMPLE_CONTENT_SCALE = 1 - 2 * SAMPLE_MARGIN
export const samplePoint = (fraction: number): number => SAMPLE_MARGIN + SAMPLE_CONTENT_SCALE * fraction
// Prompt 209: the pictures are rebuilt at every tutorial start (the session folder is deleted first), so no old sample is ever kept; this number says which picture
// design the sample has (1 = blot filling the picture, 2 = wide margins, light-on-dark set channels)
export const SAMPLE_VERSION = 2
export const SAMPLE_LADDER_KDA: readonly number[] = [250, 150, 100, 75, 50, 37, 25]
export const SAMPLE_LADDER_BAND_FRACTIONS: readonly number[] = [0.1, 0.22, 0.34, 0.46, 0.58, 0.7, 0.82]
export const SAMPLE_LADDER_NAME = 'Bio-Rad Precision Plus Protein All Blue' // the ladder the tour chooses (its list starts with the same sizes)
// the position of the ladder picture in the sample's imported blots (SAMPLE_IMPORTED: A, B, then E)
export const SAMPLE_LADDER_INDEX = 2
// Prompt 206 (spec Rev 298 TU-22): the `Files and folders` tour's additions. Made after the five pictures above, which do not change.
export const SAMPLE_FOLDER_NAME = 'Sample folder' // a library folder at the top of the tree, holding one picture
export const SAMPLE_FOLDER_IMAGE = 'Sample blot G (in a folder).png'
export const SAMPLE_SET_NAME = 'Sample set F' // an image set: a channel folder of two TIFFs (DEFAULT: `Sample set F_700.tif`, `Sample set F_800.tif`; the stem rule needs a shared stem)
export const SAMPLE_SET_CHANNELS: readonly string[] = ['700', '800']
export const SAMPLE_FOLDER_PROTEIN = 'Tubulin' // the protein of the crop on the folder's picture (its card's name)
export const SAMPLE_SINGLE_NAME = 'Sample blot A (actin).png' // the tree's name of the single picture the tour opens (its file name)
export const SAMPLE_SET_CHANNEL_NAMES: readonly string[] = SAMPLE_SET_CHANNELS.map((channel) => `${SAMPLE_SET_NAME}_${channel}.tif`)
export const SAMPLE_REFUSED_FILE = 'notes.txt' // a file the app does not take, left in the sample files folder for the import step
export const SAMPLE_REFUSED_TEXT = 'A note, not a picture.\n'
// Prompt 219 (spec Rev 301 TU-50, DEFAULT): a copy of `Sample blot A (actin).png` under another name in the sample files folder: the library already holds a picture of its size,
// so the Import strip marks it `possible duplicate` (the files tour's import step points at that pill)
export const SAMPLE_DUPLICATE_FILE = 'Sample blot A (copy).png'

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// Prompt 216 (spec Rev 301 SL-3, SL-4, SL-5, SL-6): the BAND GEOMETRY of the sample blots. The pictures are drawn from it (main/tutorial/sampleLibrary.ts) and every
// planned crop, region, demo drag and expected point is derived from it (tutorialSteps.ts, main/tutorial/tutorialPlan.ts), so a drag can never start in the middle
// of a band or cut one off. x is a fraction of the BLOT's width, y a fraction of its height (as everywhere in this file; `samplePoint` maps one to the picture).
// ---------------------------------------------------------------------------------------------------------------------------------------------------------
export const SAMPLE_BLOT_WIDTH = 480 // the blot in pixels (the picture is twice as wide and high)
export const SAMPLE_BLOT_HEIGHT = 320
export const SAMPLE_LANE_COUNT = 8
export const SAMPLE_TILT_DEG = 3 // SL-3: every band row is tilted 3 degrees, the right end higher
export const SAMPLE_SAG = 0.02 // SL-3: the middle lanes sit this much (of the blot height) lower than the edge lanes: a slight smile
export const SAMPLE_BAND_REACH = 2 // a band reaches this many `width`s above and below its centre line (its ink is gone beyond: exp(-4) is under 2 %)
export const SAMPLE_SPARE = 0.02 // SL-5: a planned shape keeps at least this much (of the blot's width / height) clear of every band, on every side
export const SAMPLE_LANE_BAND_FROM = 0.2 // a band fills this part of its lane's width (lane fractions): the lanes have gaps between them, as a real blot has
export const SAMPLE_LANE_BAND_TO = 0.8
// Prompt 248 (A-3, TU-64 amended): the Turn step turns the rectangle by 30 degrees (it was 3), and the demo's handle also travels SAMPLE_TURN_SIDEWAYS of the blot's width to the left
// (towards the box's far edge) while it rises, so the motion is large and visibly sideways. The row-holding slack of the sample box (sampleTurnSlack) stays at the old 3 degrees: the
// planned turned box is a demonstration of turning, no longer a box that still holds the whole row.
export const SAMPLE_TURN_DEG = 30
export const SAMPLE_TURN_SLACK_DEG = 3 // the angle the sample rectangle's slack (sampleRowRect `slack`) is sized for: the box layout on the picture does not change
export const SAMPLE_TURN_SIDEWAYS = 0.25 // the demo's handle travels this much of the blot's width sideways (to the left) on the Turn step
export const SAMPLE_ADJUST = 0.06 // the Drawing tour's Adjust step grows the rectangle's bottom edge by this (of the blot height)

// one band row: `at` is the height of the row's baseline at the middle of the blot; `tiltDeg` / `sag` default to SL-3's; `anchorX` (the ladder) makes `at` the height
// at that x instead (the baseline still tilts and smiles)
export interface SampleRow {
  at: number
  width: number // the band's thickness: its half-height is SAMPLE_BAND_REACH x width
  strength: number
  tiltDeg?: number
  sag?: number
  anchorX?: number
}
export interface SampleSpan {
  from: number
  to: number
}
const rowShift = (row: SampleRow, x: number): number => {
  const tilt = Math.tan(((row.tiltDeg ?? SAMPLE_TILT_DEG) * Math.PI) / 180) * (SAMPLE_BLOT_WIDTH / SAMPLE_BLOT_HEIGHT)
  return -tilt * (x - 0.5) + (row.sag ?? SAMPLE_SAG) * (1 - (2 * x - 1) * (2 * x - 1))
}
// the centre line of a row at x (fraction of the blot's height)
export const sampleRowY = (row: SampleRow, x: number): number => row.at + rowShift(row, x) - (row.anchorX === undefined ? 0 : rowShift(row, row.anchorX))
export const sampleBandHalfHeight = (row: SampleRow): number => SAMPLE_BAND_REACH * row.width
export const sampleLaneCentre = (lane: number): number => (lane + 0.5) / SAMPLE_LANE_COUNT
// the part of the width a lane's band fills
export const sampleLaneBand = (lane: number): SampleSpan => ({ from: (lane + SAMPLE_LANE_BAND_FROM) / SAMPLE_LANE_COUNT, to: (lane + SAMPLE_LANE_BAND_TO) / SAMPLE_LANE_COUNT })
// every band of a row, first lane to last
export const sampleRowSpan = (): SampleSpan => ({ from: sampleLaneBand(0).from, to: sampleLaneBand(SAMPLE_LANE_COUNT - 1).to })
// the middle of a lane's band: the point a press on it lands on
export const sampleBandCentre = (row: SampleRow, lane: number): { x: number; y: number } => ({ x: sampleLaneCentre(lane), y: sampleRowY(row, sampleLaneCentre(lane)) })

export interface SampleRect {
  x0: number
  y0: number
  x1: number
  y1: number
}
const SAMPLES = 200
// the upright box (blot fractions) around the bands of `row` over `span`: the lowest and highest the bands reach, SAMPLE_SPARE clear on all four sides, and `slack` more above and below
export function sampleRowRect(row: SampleRow, span: SampleSpan = sampleRowSpan(), slack = 0, slackX = 0): SampleRect {
  let low = Infinity
  let high = -Infinity
  for (let i = 0; i <= SAMPLES; i++) {
    const y = sampleRowY(row, span.from + ((span.to - span.from) * i) / SAMPLES)
    low = Math.min(low, y)
    high = Math.max(high, y)
  }
  const half = sampleBandHalfHeight(row)
  return { x0: span.from - SAMPLE_SPARE - slackX, y0: low - half - SAMPLE_SPARE - slack, x1: span.to + SAMPLE_SPARE + slackX, y1: high + half + SAMPLE_SPARE + slack }
}

// the Drawing tour's rectangle row (straight, level): the upright box, with the vertical slack the Turn step's angle needs (the turned box still holds every band, with SAMPLE_SPARE to spare)
export function sampleTurnSlack(rect: SampleRect): number {
  const halfLength = (0.5 * (rect.x1 - rect.x0) * SAMPLE_BLOT_WIDTH)
  return (1.15 * halfLength * Math.sin((SAMPLE_TURN_SLACK_DEG * Math.PI) / 180)) / SAMPLE_BLOT_HEIGHT
}
export function sampleRectangleRows(row: SampleRow): { shape: SampleRect; adjusted: SampleRect } {
  const slack = sampleTurnSlack(sampleRowRect(row))
  const tall = sampleRowRect(row, sampleRowSpan(), slack)
  // turned about the adjusted box's centre, its upright sides lean in by (half its height) x sin(turn): the same extra room at the ends
  const slackX = (1.15 * 0.5 * (tall.y1 + SAMPLE_ADJUST - tall.y0) * SAMPLE_BLOT_HEIGHT * Math.sin((SAMPLE_TURN_SLACK_DEG * Math.PI) / 180)) / SAMPLE_BLOT_WIDTH
  const shape = sampleRowRect(row, sampleRowSpan(), slack, slackX)
  return { shape, adjusted: { ...shape, y1: shape.y1 + SAMPLE_ADJUST } }
}

// a 2-Line Area / Band Select that follows the row: a straight thick line (blot fractions for the ends, blot PIXELS for the half-width) whose ends are SAMPLE_SPARE beyond the
// first and last band, tilted like the row, and wide enough for the smile and the band's own thickness. `halfWidth` is perpendicular to the line.
export interface SampleLine {
  left: { x: number; y: number }
  right: { x: number; y: number }
  halfWidth: number // pixels of the blot
}
export function sampleRowLine(row: SampleRow, span: SampleSpan = sampleRowSpan()): SampleLine {
  const W = SAMPLE_BLOT_WIDTH
  const H = SAMPLE_BLOT_HEIGHT
  const a = { x: span.from - SAMPLE_SPARE, y: sampleRowY(row, span.from - SAMPLE_SPARE) }
  const b = { x: span.to + SAMPLE_SPARE, y: sampleRowY(row, span.to + SAMPLE_SPARE) }
  const dx = (b.x - a.x) * W
  const dy = (b.y - a.y) * H
  const length = Math.hypot(dx, dy)
  const nx = -dy / length
  const ny = dx / length // the normal (pointing down the picture)
  let dMin = Infinity
  let dMax = -Infinity
  for (let i = 0; i <= SAMPLES; i++) {
    const x = span.from + ((span.to - span.from) * i) / SAMPLES
    const d = ((x - a.x) * W) * nx + ((sampleRowY(row, x) - a.y) * H) * ny
    dMin = Math.min(dMin, d)
    dMax = Math.max(dMax, d)
  }
  const shift = (dMin + dMax) / 2 // centre the line on the row's curve
  const halfWidth = (dMax - dMin) / 2 + sampleBandHalfHeight(row) * H + SAMPLE_SPARE * H
  return { left: { x: a.x + (shift * nx) / W, y: a.y + (shift * ny) / H }, right: { x: b.x + (shift * nx) / W, y: b.y + (shift * ny) / H }, halfWidth }
}
// the point of a 2-Line Area's second gesture (the click that sets its width): beside the line's right end, `halfWidth` away from it
export function sampleLineWidthPoint(line: SampleLine): { x: number; y: number } {
  const W = SAMPLE_BLOT_WIDTH
  const H = SAMPLE_BLOT_HEIGHT
  const dx = (line.right.x - line.left.x) * W
  const dy = (line.right.y - line.left.y) * H
  const length = Math.hypot(dx, dy)
  return { x: line.right.x + ((-dy / length) * line.halfWidth) / W, y: line.right.y + ((dx / length) * line.halfWidth) / H }
}

// the sample pictures' band rows (SL-3, SL-4), the one place they are written; sampleLibrary.ts draws them, the tours point at them
export const SAMPLE_ROW_A: SampleRow = { at: 0.42, width: 0.03, strength: 1 } // Quantify's blot: eight lanes, one tilted smiling row
export const SAMPLE_ROWS_B: readonly SampleRow[] = [
  { at: 0.3, width: 0.025, strength: 0.8 },
  { at: 0.62, width: 0.02, strength: 0.5 }
] // the Basics blot: the crop goes round the first row
export const SAMPLE_ROW_E: SampleRow = { at: 0.45, width: 0.03, strength: 0.9 } // the ladder picture's lanes 2 to 8
export const SAMPLE_LADDER_ROWS: readonly SampleRow[] = SAMPLE_LADDER_BAND_FRACTIONS.map((at) => ({ at, width: 0.012, strength: 1.6, anchorX: sampleLaneCentre(0) })) // lane 1: sharp, in the same tilt
// SL-4: the Drawing tour's picture, three rows: thick + tilted + smiling (2-Line Area), thin + tilted + smiling (Band Select), neat and level at 0 degrees (Rectangle)
export const SAMPLE_ROWS_H: readonly SampleRow[] = [
  { at: 0.16, width: 0.04, strength: 0.9 },
  { at: 0.5, width: 0.012, strength: 0.9 },
  { at: 0.78, width: 0.025, strength: 0.9, tiltDeg: 0, sag: 0 }
]
export const SAMPLE_ROW_C: SampleRow = { at: 0.5, width: 0.03, strength: 0.9 }
export const SAMPLE_ROWS_D: readonly SampleRow[] = [
  { at: 0.35, width: 0.02, strength: 0.7 },
  { at: 0.7, width: 0.025, strength: 0.6 }
]
export const SAMPLE_ROW_G: SampleRow = { at: 0.5, width: 0.03, strength: 0.8 } // the picture in the sample folder
// the empty strip below Quantify's band row where the Background box goes (blot fractions)
export const SAMPLE_BACKGROUND: SampleRect = { x0: 0.3, y0: 0.82, x1: 0.45, y1: 0.92 }
// the ladder picture's planned crop over lanes 2 to 4: its top stays where it was (0.05), its bottom follows the bands
export const sampleLadderCrop = (): SampleRect => {
  const rect = sampleRowRect(SAMPLE_ROW_E, { from: sampleLaneBand(1).from, to: sampleLaneBand(3).to })
  return { ...rect, y0: 0.05 }
}
// the planned crop of the first blot (Prompt 181's labelled crop): the whole band row
export const SAMPLE_ROW_CROP = (row: SampleRow): SampleRect => sampleRowRect(row)
// the position of the Drawing tour's picture among the sample's imported blots (SAMPLE_IMPORTED: A, B, E, then H)
export const SAMPLE_SHAPES_INDEX = 3
export const SAMPLE_SHAPES_FILE = 'Sample blot H (shapes).png'
