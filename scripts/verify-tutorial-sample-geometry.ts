// Prompt 216 (spec Rev 301 SL-3, SL-4, SL-5, SL-6) - the sample blots' band rows and everything the tours plan on them. Plain Node (the pictures' pixels are read from
// main/tutorial/samplePixels.ts, the planned shapes from main/tutorial/plannedShapes.ts, both Electron-free):
//   - SL-3: every row is tilted 3 degrees (right end higher) and smiles (the middle lanes lower); the ladder lane follows the same tilt;
//   - SL-4: the Drawing tour's picture (blot H) has three rows: thick + tilted + smiling, thin + tilted + smiling, neat + level; each shape step uses its own row;
//   - SL-5: every planned crop / region holds EVERY visible band pixel of its row (ends included), with 2 % of the blot to spare, and never cuts one; the Turn step's
//     turned box holds them too; every demo drag of a shape step is the planned shape's own corners / ends;
//   - SL-6: in the Quantify sample, background subtraction with Invert on gives a positive value for every lane (bands are peaks); with Invert off the bands are valleys.
//   npm run verify -- --only tutorial-sample-geometry
import { pointInPolygon, polygonCornersFor, resizeRectangleByEdgeWithRotation } from '../src/shared/cropGeometry'
import type { AnnotationGeometry, AnnotationTool } from '../src/shared/annotationTypes'
import {
  sampleBandHalfHeight, sampleLaneBand, sampleLaneCentre, sampleLineWidthPoint, sampleRowLine, sampleRowSpan, sampleRowY, samplePoint, SAMPLE_BLOT_HEIGHT, SAMPLE_BLOT_WIDTH, SAMPLE_LADDER_BAND_FRACTIONS,
  SAMPLE_ROW_A, SAMPLE_ROWS_B, SAMPLE_ROWS_H, SAMPLE_SPARE, SAMPLE_TILT_DEG, SAMPLE_TURN_DEG, type SampleRow, type SampleSpan
} from '../src/shared/tutorialSample'
import { TUTORIAL_FLOWS } from '../src/shared/tutorialSteps'
import { SAMPLE_HEIGHT, SAMPLE_IMPORTED, SAMPLE_LANES, SAMPLE_MARGIN_X, SAMPLE_MARGIN_Y, SAMPLE_FOLDER_SPEC, SAMPLE_TO_IMPORT, SAMPLE_WIDTH, sampleBlotPixels, type SampleBlotSpec } from '../src/main/tutorial/samplePixels'
import { BACKGROUND_BOX, BAND_SELECT, FOLDER_CROP, LADDER_CROP, LANE_BOX, BASICS_LINE, RECT_ADJUSTED, RECT_SHAPE, RECT_TURNED, TWO_LINE } from '../src/main/tutorial/plannedShapes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const W = SAMPLE_BLOT_WIDTH
const H = SAMPLE_BLOT_HEIGHT
const [blotA, blotB, ladder, blotH] = SAMPLE_IMPORTED
const INK = 215 // a pixel darker than this is part of a band (the background is 223 to 235; a band's ink is gone beyond SAMPLE_BAND_REACH widths)

// the picture pixel of a blot point
const px = (x: number, y: number): { x: number; y: number } => ({ x: SAMPLE_MARGIN_X + x * W, y: SAMPLE_MARGIN_Y + y * H })

// the dark (ink) pixels of `spec` whose blot position lies in the box [x0, x1] x [y0, y1] (blot fractions): their picture pixel centres
function inkIn(spec: SampleBlotSpec, x0: number, x1: number, y0: number, y1: number): Array<{ x: number; y: number }> {
  const pixels = sampleBlotPixels(spec)
  const out: Array<{ x: number; y: number }> = []
  for (let y = 0; y < SAMPLE_HEIGHT; y++) {
    for (let x = 0; x < SAMPLE_WIDTH; x++) {
      const fx = (x - SAMPLE_MARGIN_X) / W
      const fy = (y - SAMPLE_MARGIN_Y) / H
      if (fx < x0 || fx >= x1 || fy < y0 || fy >= y1) continue
      if (pixels[y * SAMPLE_WIDTH + x] < INK) out.push({ x: x + 0.5, y: y + 0.5 })
    }
  }
  return out
}

// every ink pixel is inside the shape; returns the count checked
function holdsAllInk(name: string, tool: AnnotationTool, geometry: AnnotationGeometry, ink: Array<{ x: number; y: number }>): number {
  assert(ink.length > 200, `${name}: the row has ink to check (${ink.length} pixels)`)
  const corners = polygonCornersFor(tool, geometry)
  const outside = ink.filter((p) => !pointInPolygon(p, corners))
  assert(outside.length === 0, `${name}: every band pixel is inside the planned shape (${outside.length} of ${ink.length} are outside, e.g. ${JSON.stringify(outside[0])})`)
  return ink.length
}

// the shape also keeps SAMPLE_SPARE (2 % of the blot's width / height) clear of the band outline: the band's ends and its top / bottom edge, moved outwards by it
function holdsWithSpare(name: string, tool: AnnotationTool, geometry: AnnotationGeometry, row: SampleRow, spans: SampleSpan[]): void {
  const corners = polygonCornersFor(tool, geometry)
  const spare = SAMPLE_SPARE - 1e-4 // the shape's own edge is exactly SAMPLE_SPARE away: a point ON the edge is not 'inside'
  for (const span of spans) {
    for (let i = 0; i <= 40; i++) {
      const x = span.from + ((span.to - span.from) * i) / 40
      const y = sampleRowY(row, x)
      const half = sampleBandHalfHeight(row)
      for (const [dx, dy] of [[0, -half - spare], [0, half + spare]]) {
        const p = px(x + dx, y + dy)
        assert(pointInPolygon(p, corners), `${name}: the band edge at x=${x.toFixed(3)} with ${SAMPLE_SPARE} to spare is inside the shape`)
      }
    }
    for (const x of [span.from - spare, span.to + spare]) {
      const p = px(x, sampleRowY(row, x))
      assert(pointInPolygon(p, corners), `${name}: the band's end, ${SAMPLE_SPARE} beyond it (x=${x.toFixed(3)}), is inside the shape`)
    }
  }
}

// the ink-weighted centre height (blot fractions of H) of a lane's band in the row zone [y0, y1]
function laneCentreY(spec: SampleBlotSpec, lane: number, y0: number, y1: number): number {
  const band = sampleLaneBand(lane)
  const ink = inkIn(spec, band.from, band.to, y0, y1)
  assert(ink.length > 50, `${spec.fileName}: lane ${lane + 1} has a band in ${y0}..${y1}`)
  return ink.reduce((s, p) => s + (p.y - SAMPLE_MARGIN_Y) / H, 0) / ink.length
}

async function main(): Promise<void> {
  const all = sampleRowSpan()
  const lanes = (a: number, b: number): SampleSpan[] => Array.from({ length: b - a + 1 }, (_, i) => sampleLaneBand(a + i))

  // ---------- SL-3: tilted 3 degrees, right end higher, and smiling ----------
  const tiltOf = (spec: SampleBlotSpec, y0: number, y1: number): number => {
    const first = laneCentreY(spec, 0, y0, y1)
    const last = laneCentreY(spec, SAMPLE_LANES - 1, y0, y1)
    const run = (sampleLaneCentre(SAMPLE_LANES - 1) - sampleLaneCentre(0)) * W
    return (Math.atan2((first - last) * H, run) * 180) / Math.PI // positive = the right end is higher
  }
  const smileOf = (spec: SampleBlotSpec, y0: number, y1: number): number => {
    // how far (blot fractions of H) the middle lanes' bands sit BELOW the straight line between the first and last lane's
    const first = laneCentreY(spec, 0, y0, y1)
    const last = laneCentreY(spec, SAMPLE_LANES - 1, y0, y1)
    let worst = -Infinity
    for (let lane = 1; lane < SAMPLE_LANES - 1; lane++) {
      const t = (sampleLaneCentre(lane) - sampleLaneCentre(0)) / (sampleLaneCentre(SAMPLE_LANES - 1) - sampleLaneCentre(0))
      worst = Math.max(worst, laneCentreY(spec, lane, y0, y1) - (first + t * (last - first)))
    }
    return worst
  }
  const zones: Array<[SampleBlotSpec, number, number, string]> = [
    [blotA, 0.25, 0.6, 'A'],
    [blotB, 0.1, 0.45, 'B row 1'],
    [blotB, 0.46, 0.8, 'B row 2'],
    [ladder, 0.3, 0.7, 'E (lanes 2 to 8 are measured on lane 8 and lane 2; see below)'],
    [SAMPLE_FOLDER_SPEC, 0.25, 0.75, 'G'],
    [SAMPLE_TO_IMPORT[0], 0.3, 0.7, 'C'],
    [SAMPLE_TO_IMPORT[1], 0.15, 0.5, 'D row 1'],
    [SAMPLE_TO_IMPORT[1], 0.52, 0.88, 'D row 2'],
    [blotH, 0.0, 0.34, 'H row 1 (thick)'],
    [blotH, 0.35, 0.65, 'H row 2 (thin)']
  ]
  let checked = 0
  for (const [spec, y0, y1, label] of zones) {
    if (spec === ladder) continue // lane 1 holds the ladder: measured separately
    const tilt = tiltOf(spec, y0, y1)
    assert(Math.abs(tilt - SAMPLE_TILT_DEG) < 0.5, `${label}: the row is tilted ${SAMPLE_TILT_DEG} degrees, right end higher (measured ${tilt.toFixed(2)})`)
    const smile = smileOf(spec, y0, y1)
    assert(smile > 0.012 && smile < 0.03, `${label}: the middle lanes sit lower than the edge lanes by about 2 % of the blot height (measured ${smile.toFixed(4)})`)
    checked++
  }
  // the set's channel pictures (light on dark): the bands are bright, so the ink is where the picture is bright
  for (const [i, spec] of [{ ...blotA, fileName: 'set 700', seed: 71, bands: [{ at: 0.4, width: 0.03, strength: 1.4 }], lightOnDark: true }, { ...blotA, fileName: 'set 800', seed: 73, bands: [{ at: 0.6, width: 0.03, strength: 1.4 }], lightOnDark: true }].entries()) {
    const pixels = sampleBlotPixels(spec as SampleBlotSpec)
    const centre = (lane: number): number => {
      const band = sampleLaneBand(lane)
      let sum = 0
      let weight = 0
      for (let y = 0; y < SAMPLE_HEIGHT; y++) {
        for (let x = 0; x < SAMPLE_WIDTH; x++) {
          const fx = (x - SAMPLE_MARGIN_X) / W
          if (fx < band.from || fx >= band.to) continue
          const v = pixels[y * SAMPLE_WIDTH + x]
          if (v > 40) {
            sum += v * y
            weight += v
          }
        }
      }
      return sum / weight
    }
    const tilt = (Math.atan2(centre(0) - centre(SAMPLE_LANES - 1), (sampleLaneCentre(SAMPLE_LANES - 1) - sampleLaneCentre(0)) * W) * 180) / Math.PI
    assert(Math.abs(tilt - SAMPLE_TILT_DEG) < 0.5, `set F channel ${i + 1}: tilted ${SAMPLE_TILT_DEG} degrees (measured ${tilt.toFixed(2)})`)
    checked++
  }
  // the ladder: lane 1's bands sit at the marks (their fractions at lane 1's middle) and follow the tilt; lanes 2 to 8 hold a tilted smiling row
  {
    const pixels = sampleBlotPixels(ladder)
    const lane0 = sampleLaneBand(0)
    const columnY = (xFrac: number, near: number): number => {
      // the darkest pixel of the column nearest `near` (blot fraction of H), within 4 % of the height
      const x = Math.round(SAMPLE_MARGIN_X + xFrac * W)
      let best = 255
      let bestY = -1
      for (let y = Math.round(SAMPLE_MARGIN_Y + (near - 0.04) * H); y <= Math.round(SAMPLE_MARGIN_Y + (near + 0.04) * H); y++) {
        if (pixels[y * SAMPLE_WIDTH + x] < best) {
          best = pixels[y * SAMPLE_WIDTH + x]
          bestY = y
        }
      }
      return (bestY - SAMPLE_MARGIN_Y) / H
    }
    for (const f of SAMPLE_LADDER_BAND_FRACTIONS) {
      assert(Math.abs(columnY(sampleLaneCentre(0), f) - f) < 0.012, `the ladder band at ${f} sits at lane 1's middle (the mark's place)`)
      const left = columnY(lane0.from + 0.004, f + 0.0035)
      const right = columnY(lane0.to - 0.004, f - 0.0035)
      assert(right <= left, `the ladder band at ${f} is no lower at its right end (tilted like the rows)`)
      assert(Math.abs(sampleRowY({ at: f, width: 0.012, strength: 1, anchorX: sampleLaneCentre(0) }, sampleLaneCentre(0)) - f) < 1e-9, `the ladder row at ${f} is anchored at lane 1's middle`)
    }
    const tilt = (() => {
      const first = laneCentreY(ladder, 1, 0.3, 0.7)
      const last = laneCentreY(ladder, SAMPLE_LANES - 1, 0.3, 0.7)
      return (Math.atan2((first - last) * H, (sampleLaneCentre(SAMPLE_LANES - 1) - sampleLaneCentre(1)) * W) * 180) / Math.PI
    })()
    assert(Math.abs(tilt - SAMPLE_TILT_DEG) < 0.6, `E: lanes 2 to 8 are tilted ${SAMPLE_TILT_DEG} degrees (measured ${tilt.toFixed(2)})`)
    checked++
  }
  assert(checked >= 12, `rows checked for tilt and smile (${checked})`)

  // ---------- SL-4: three rows on the Drawing tour's picture ----------
  {
    const thick = SAMPLE_ROWS_H[0].width
    const thin = SAMPLE_ROWS_H[1].width
    assert(thick > 2.5 * thin && SAMPLE_ROWS_H[2].tiltDeg === 0 && SAMPLE_ROWS_H[2].sag === 0, 'row 1 is thick, row 2 is thin, row 3 is level (0 degrees, no smile)')
    // measured on the picture: a column through lane 4's middle
    const pixels = sampleBlotPixels(blotH)
    const thickness = (y0: number, y1: number): number => {
      const x = Math.round(SAMPLE_MARGIN_X + sampleLaneCentre(3) * W)
      let n = 0
      for (let y = Math.round(SAMPLE_MARGIN_Y + y0 * H); y < Math.round(SAMPLE_MARGIN_Y + y1 * H); y++) if (pixels[y * SAMPLE_WIDTH + x] < 150) n++
      return n
    }
    const t1 = thickness(0, 0.34)
    const t2 = thickness(0.35, 0.65)
    const t3 = thickness(0.66, 1)
    assert(t1 > 2 * t2 && t1 > t3, `the thick row's bands are thicker than the thin row's (${t1} px vs ${t2} px) and than the neat row's (${t3} px)`)
    const level = Math.abs(tiltOf(blotH, 0.66, 1))
    assert(level < 0.4 && Math.abs(smileOf(blotH, 0.66, 1)) < 0.006, `row 3 is level and straight (tilt ${level.toFixed(2)} degrees)`)
    // the three rows do not overlap each other's shapes
    const bounds = SAMPLE_ROWS_H.map((row) => {
      let lo = Infinity
      let hi = -Infinity
      for (let i = 0; i <= 100; i++) {
        const y = sampleRowY(row, all.from + ((all.to - all.from) * i) / 100)
        lo = Math.min(lo, y)
        hi = Math.max(hi, y)
      }
      return [lo - sampleBandHalfHeight(row) - SAMPLE_SPARE, hi + sampleBandHalfHeight(row) + SAMPLE_SPARE]
    })
    assert(bounds[0][1] < bounds[1][0] && bounds[1][1] < bounds[2][0], 'the three rows keep their shapes apart')
  }

  // ---------- SL-5: every planned shape holds every band of its row ----------
  let inkChecked = 0
  const rowZone = (row: SampleRow, spec: SampleBlotSpec, span: SampleSpan, half = 0.16): Array<{ x: number; y: number }> => {
    // the ink of the row: a vertical zone around it (wide enough for the tilt, narrow enough to miss the neighbour rows)
    const lo = Math.min(...Array.from({ length: 21 }, (_, i) => sampleRowY(row, span.from + ((span.to - span.from) * i) / 20))) - half
    const hi = Math.max(...Array.from({ length: 21 }, (_, i) => sampleRowY(row, span.from + ((span.to - span.from) * i) / 20))) + half
    return inkIn(spec, span.from - 0.05, span.to + 0.05, Math.max(0, lo), Math.min(1, hi))
  }
  // Prompt 225 (TU-63): the basics crop is a 2-Line Area through the first row's band centres
  inkChecked += holdsAllInk('Basics crop (blot B row 1, 2-Line Area)', 'twoLineRect', BASICS_LINE, rowZone(blotB.bands[0], blotB, all, 0.12))
  holdsWithSpare('Basics crop', 'twoLineRect', BASICS_LINE, blotB.bands[0], [all])
  inkChecked += holdsAllInk('2-Line Area (blot H row 1, thick)', 'twoLineRect', TWO_LINE, rowZone(SAMPLE_ROWS_H[0], blotH, all, 0.12))
  holdsWithSpare('2-Line Area', 'twoLineRect', TWO_LINE, SAMPLE_ROWS_H[0], [all])
  inkChecked += holdsAllInk('Band Select (blot H row 2, thin)', 'lineCrop', BAND_SELECT, rowZone(SAMPLE_ROWS_H[1], blotH, all, 0.08))
  holdsWithSpare('Band Select', 'lineCrop', BAND_SELECT, SAMPLE_ROWS_H[1], [all])
  inkChecked += holdsAllInk('Rectangle (blot H row 3, level)', 'rectangle', RECT_SHAPE, rowZone(SAMPLE_ROWS_H[2], blotH, all, 0.1))
  holdsWithSpare('Rectangle', 'rectangle', RECT_SHAPE, SAMPLE_ROWS_H[2], [all])
  inkChecked += holdsAllInk('Adjusted Rectangle', 'rectangle', RECT_ADJUSTED, rowZone(SAMPLE_ROWS_H[2], blotH, all, 0.1))
  holdsWithSpare('Adjusted Rectangle', 'rectangle', RECT_ADJUSTED, SAMPLE_ROWS_H[2], [all])
  // Prompt 225 (TU-64): the planned turn is anticlockwise (a negative rotation: the right end goes UP), the way the demo's handle drag turns the box
  assert((RECT_TURNED as { rotationDeg: number }).rotationDeg === -SAMPLE_TURN_DEG, `the turned Rectangle is turned by ${SAMPLE_TURN_DEG} degrees, anticlockwise`)
  // Prompt 248 (A-3): the 30 degree turned box is a demonstration of turning and no longer holds the whole row (the row is level); the box it starts from still does
  assert(SAMPLE_TURN_DEG >= 30, `the turned Rectangle turns by at least 30 degrees (${SAMPLE_TURN_DEG})`)
  // the 2-Line Area / Band Select follow the tilt (the line's angle is the row's, about 3 degrees, right end higher)
  for (const [name, g] of [['2-Line Area', TWO_LINE], ['Band Select', BAND_SELECT]] as const) {
    const angle = (Math.atan2(g.leftPoint.y - g.rightPoint.y, g.rightPoint.x - g.leftPoint.x) * 180) / Math.PI
    assert(Math.abs(angle - SAMPLE_TILT_DEG) < 0.3, `${name} follows the tilt (${angle.toFixed(2)} degrees)`)
  }
  // Quantify: each lane's box holds its lane's band, and the boxes do not touch
  for (let lane = 0; lane < SAMPLE_LANES; lane++) {
    const band = sampleLaneBand(lane)
    inkChecked += holdsAllInk(`Quantify lane ${lane + 1}`, 'rectangle', LANE_BOX(lane), inkIn(blotA, band.from - 0.005, band.to + 0.005, 0.15, 0.7))
    holdsWithSpare(`Quantify lane ${lane + 1}`, 'rectangle', LANE_BOX(lane), SAMPLE_ROW_A, [band])
    if (lane > 0) {
      const a = LANE_BOX(lane - 1) as { x: number; width: number }
      const b = LANE_BOX(lane) as { x: number }
      assert(a.x + a.width < b.x, `Quantify lanes ${lane} and ${lane + 1}: the boxes do not touch`)
    }
  }
  // the ladder crop (lanes 2 to 4), the folder picture's crop, and the sample crop of blot A hold their lanes' / row's bands
  inkChecked += holdsAllInk('Ladder crop (lanes 2 to 4)', 'rectangle', LADDER_CROP, inkIn(ladder, sampleLaneBand(1).from - 0.005, sampleLaneBand(3).to + 0.005, 0.25, 0.7))
  holdsWithSpare('Ladder crop', 'rectangle', LADDER_CROP, ladder.bands[0], lanes(1, 3))
  inkChecked += holdsAllInk('Folder picture crop', 'rectangle', FOLDER_CROP, rowZone(SAMPLE_FOLDER_SPEC.bands[0], SAMPLE_FOLDER_SPEC, all, 0.12))
  holdsWithSpare('Folder picture crop', 'rectangle', FOLDER_CROP, SAMPLE_FOLDER_SPEC.bands[0], [all])
  assert(inkChecked > 20000, `band pixels checked against the planned shapes (${inkChecked})`)
  // the Background box has no band in it
  {
    const b = BACKGROUND_BOX as { x: number; y: number; width: number; height: number }
    const pixels = sampleBlotPixels(blotA)
    let darkest = 255
    for (let y = Math.floor(b.y); y < b.y + b.height; y++) for (let x = Math.floor(b.x); x < b.x + b.width; x++) darkest = Math.min(darkest, pixels[y * SAMPLE_WIDTH + x])
    assert(darkest >= 220, `the Background box is empty (darkest pixel ${darkest})`)
  }

  // ---------- the demo drags of the shape steps are the planned shapes' own corners / ends ----------
  {
    const near = (a: number | undefined, b: number, what: string): void => assert(a !== undefined && Math.abs(a - b) < 1e-6, `${what} (${a} vs ${b})`)
    const step = (flow: string, id: string): { demo?: readonly unknown[]; expect?: readonly unknown[] } => {
      const found = TUTORIAL_FLOWS.find((f) => f.id === flow)?.steps.find((s) => s.id === id)
      assert(found, `${flow}/${id} exists`)
      return found as { demo?: readonly unknown[] }
    }
    const drags = (flow: string, id: string): Array<{ from: { x: number; y: number }; to: { x: number; y: number } }> =>
      (step(flow, id).demo ?? []).filter((d) => (d as { do: string }).do === 'drag') as Array<{ from: { x: number; y: number }; to: { x: number; y: number } }>
    const frac = (value: number): number => (value - 0.25) / 0.5 // the picture fraction -> the blot fraction
    const corner = (g: AnnotationGeometry): { x0: number; y0: number; x1: number; y1: number } => {
      const r = g as { x: number; y: number; width: number; height: number }
      return { x0: (r.x - SAMPLE_MARGIN_X) / W, y0: (r.y - SAMPLE_MARGIN_Y) / H, x1: (r.x + r.width - SAMPLE_MARGIN_X) / W, y1: (r.y + r.height - SAMPLE_MARGIN_Y) / H }
    }
    const rectDrag = (flow: string, id: string, g: AnnotationGeometry): void => {
      const d = drags(flow, id)[0]
      const c = corner(g)
      near(frac(d.from.x), c.x0, `${flow}/${id}: the drag starts at the shape's left`)
      near(frac(d.from.y), c.y0, `${flow}/${id}: the drag starts at the shape's top`)
      near(frac(d.to.x), c.x1, `${flow}/${id}: the drag ends at the shape's right`)
      near(frac(d.to.y), c.y1, `${flow}/${id}: the drag ends at the shape's bottom`)
    }
    // Prompt 225 (TU-63): the basics crop demo draws a 2-Line Area through the band centres: press at dot 1 (left end), release at dot 2 (right end), move to dot 3 and click
    {
      const d = drags('basics', 'crop')[0]
      const line = sampleRowLine(SAMPLE_ROWS_B[0])
      const dot3 = sampleLineWidthPoint(line)
      near(frac(d.from.x), line.left.x, 'basics/crop: dot 1 x (the press) is the line\'s left end')
      near(frac(d.from.y), line.left.y, 'basics/crop: dot 1 y is on the row\'s centre line')
      near(frac(d.to.x), line.right.x, 'basics/crop: dot 2 x (the release) is the line\'s right end')
      near(frac(d.to.y), line.right.y, 'basics/crop: dot 2 y is on the same tilted line')
      assert(d.from.y > d.to.y, 'basics/crop: the line runs up to the right (the row is tilted)')
      const demo = step('basics', 'crop').demo ?? []
      const mv = demo[demo.findIndex((x) => (x as { do: string }).do === 'drag') + 1] as { do: string; to: { x: number; y: number } }
      assert(mv.do === 'move', 'basics/crop: a move to dot 3 follows the drag')
      near(frac(mv.to.x), dot3.x, 'basics/crop: dot 3 is beside dot 2')
      near(frac(mv.to.y), dot3.y, 'basics/crop: dot 3 is below dot 2 (the width)')
      assert(mv.to.y > d.to.y, 'basics/crop: dot 3 lies below dot 2')
      near(((BASICS_LINE.leftPoint.x - SAMPLE_MARGIN_X) / W), line.left.x, 'basics/crop: the planned crop starts at dot 1')
      near(((BASICS_LINE.rightPoint.x - SAMPLE_MARGIN_X) / W), line.right.x, 'basics/crop: the planned crop ends at dot 2')
      near(BASICS_LINE.halfWidth, line.halfWidth, 'basics/crop: the planned half-width is the one dot 3 sets')
      assert((demo[demo.findIndex((x) => (x as { do: string }).do === 'drag')] as { endMark?: boolean }).endMark === true, 'basics/crop: the release (dot 2) is a numbered circle')
    }
    // Prompt 225 (TU-64, B-3): the Turn demo's handle path and the planned box turn the same way, by the same angle
    {
      const d = drags('drawing', 'turn')[0]
      const adj = RECT_ADJUSTED as { x: number; y: number; width: number; height: number; rotationDeg: number }
      // the demo points are fractions of the PICTURE: x * (2 W) is the picture pixel (the picture is twice the blot)
      const to = { x: d.to.x * (W / 0.5), y: d.to.y * (H / 0.5) }
      const turned = resizeRectangleByEdgeWithRotation(adj, 'E', to)
      const planned = (RECT_TURNED as { rotationDeg: number }).rotationDeg
      assert(Math.sign(turned.rotationDeg) === Math.sign(planned) && Math.abs(turned.rotationDeg - planned) < 0.25, `drawing/turn: the demo's handle path turns the box by ${turned.rotationDeg.toFixed(2)} degrees, the planned result by ${planned}`)
    }
    rectDrag('drawing', 'rectangle', RECT_SHAPE)
    rectDrag('quantify', 'first', LANE_BOX(0))
    rectDrag('quantify', 'background', BACKGROUND_BOX)
    for (const [id, g, row] of [['twoLine', TWO_LINE, SAMPLE_ROWS_H[0]], ['bandSelect', BAND_SELECT, SAMPLE_ROWS_H[1]]] as const) {
      const d = drags('drawing', id)[0]
      const line = sampleRowLine(row)
      near(frac(d.from.x), line.left.x, `drawing/${id}: the drag starts at the line's left end`)
      near(frac(d.from.y), line.left.y, `drawing/${id}: ... and its height`)
      near(frac(d.to.x), line.right.x, `drawing/${id}: the drag ends at the line's right end`)
      near(frac(d.to.y), line.right.y, `drawing/${id}: ... and its height`)
      near(((g.leftPoint.x - SAMPLE_MARGIN_X) / W), line.left.x, `drawing/${id}: the planned shape has the same left end`)
    }
    const widthStep = (step('drawing', 'twoLine').demo ?? []).find((d) => (d as { do: string }).do === 'move') as { to: { x: number; y: number } }
    const wp = sampleLineWidthPoint(sampleRowLine(SAMPLE_ROWS_H[0]))
    near(frac(widthStep.to.x), wp.x, 'drawing/twoLine: the width click is beside the right end')
    near(frac(widthStep.to.y), wp.y, 'drawing/twoLine: ... at the planned half-width')
    // the planned half-width is the distance of that point from the line
    near(TWO_LINE.halfWidth, sampleRowLine(SAMPLE_ROWS_H[0]).halfWidth, 'the planned 2-Line Area half-width is the geometry\'s')
  }

  // ---------- SL-6: Quantify: background subtraction with Invert on gives a positive value in every lane (bands are peaks); with Invert off, valleys ----------
  {
    const pixels = sampleBlotPixels(blotA)
    const mean = (g: AnnotationGeometry, invert: boolean): { sum: number; count: number } => {
      const corners = polygonCornersFor('rectangle', g)
      let sum = 0
      let count = 0
      for (let y = 0; y < SAMPLE_HEIGHT; y++) {
        for (let x = 0; x < SAMPLE_WIDTH; x++) {
          if (!pointInPolygon({ x: x + 0.5, y: y + 0.5 }, corners)) continue
          sum += invert ? 255 - pixels[y * SAMPLE_WIDTH + x] : pixels[y * SAMPLE_WIDTH + x]
          count++
        }
      }
      return { sum, count }
    }
    for (const invert of [true, false]) {
      const bg = mean(BACKGROUND_BOX, invert)
      const bgMean = bg.sum / bg.count
      const values: number[] = []
      for (let lane = 0; lane < SAMPLE_LANES; lane++) {
        const m = mean(LANE_BOX(lane), invert)
        values.push(m.sum - bgMean * m.count) // the repository's own formula: raw - background mean x pixel count
      }
      if (invert) assert(values.every((v) => v > 0), `Invert on: the background-subtracted value is positive in every lane (${values.map((v) => Math.round(v)).join(', ')})`)
      else assert(values.every((v) => v < 0), `Invert off: the bands are valleys, so the subtracted values are negative (${values.map((v) => Math.round(v)).join(', ')})`)
    }
    // the profile: each lane's column profile (mean over the band row's zone) has a peak at its band when inverted
    const profile = (lane: number, invert: boolean): number[] => {
      const band = sampleLaneBand(lane)
      const out: number[] = []
      for (let y = Math.round(SAMPLE_MARGIN_Y + 0.15 * H); y < Math.round(SAMPLE_MARGIN_Y + 0.7 * H); y++) {
        let s = 0
        let n = 0
        for (let x = Math.round(SAMPLE_MARGIN_X + band.from * W); x < Math.round(SAMPLE_MARGIN_X + band.to * W); x++) {
          s += invert ? 255 - pixels[y * SAMPLE_WIDTH + x] : pixels[y * SAMPLE_WIDTH + x]
          n++
        }
        out.push(s / n)
      }
      return out
    }
    for (let lane = 0; lane < SAMPLE_LANES; lane++) {
      const on = profile(lane, true)
      const off = profile(lane, false)
      const edge = (on[0] + on[on.length - 1]) / 2
      assert(Math.max(...on) > edge + 40, `lane ${lane + 1}: with Invert on the profile has a peak at the band`)
      assert(Math.min(...off) < (off[0] + off[off.length - 1]) / 2 - 40, `lane ${lane + 1}: with Invert off the profile has a valley at the band`)
    }
  }
  void samplePoint
  console.log('verify-tutorial-sample-geometry: all checks passed')
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  }
)
