// Prompt 209 (spec Rev 300 SL-1, SL-2) - the sample pictures keep their blot in the middle with wide empty margins, and every tour point follows the blot (Electron:
// the sample library is built for real in a temporary folder):
//   - every synthetic picture has at least 25 % empty margin on each of the four sides, in the pixels, and the same background as between the lanes;
//   - `samplePoint` maps the blot fractions into the middle half of the picture; every image-canvas point of every step lies there;
//   - the demo / expect points of the tours still fall on the intended band / lane of the new pictures (ladder bands, blot A's band, blot B's two bands);
//   - every planned shape, region and mark (all the canonical results) lies inside the blot, not in a margin;
//   - the set's channel pictures are light on dark (black background, bright bands), so the red / green tint draws coloured bands on black.
//   npm run verify -- --only tutorial-sample-padding
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { closeProject, getProjectDb, openProjectAt } from '../src/main/project/currentProject'
import { buildSampleLibrary, SAMPLE_CONTENT_HEIGHT, SAMPLE_CONTENT_WIDTH, SAMPLE_FOLDER_SPEC, SAMPLE_HEIGHT, SAMPLE_IMPORTED, SAMPLE_LANES, SAMPLE_MARGIN_X, SAMPLE_MARGIN_Y, SAMPLE_TO_IMPORT, SAMPLE_WIDTH, sampleBlotPixels, type SampleBlotSpec } from '../src/main/tutorial/sampleLibrary'
import { sampleBandCentre, SAMPLE_LADDER_BAND_FRACTIONS, SAMPLE_MARGIN, SAMPLE_ROW_A, SAMPLE_ROWS_B, SAMPLE_SET_CHANNELS, SAMPLE_SET_NAME, samplePoint } from '../src/shared/tutorialSample'
import { TUTORIAL_FLOWS, type TutorialStep } from '../src/shared/tutorialSteps'
import { demoPoints } from '../src/shared/tutorialDemo'
import { applyCanonicalStep, ensurePlanned } from '../src/main/tutorial/tutorialPlan'
import type { TutorialSession } from '../src/shared/libraryTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

const SET_SPECS: SampleBlotSpec[] = SAMPLE_SET_CHANNELS.map((channel, i) => ({ fileName: `${SAMPLE_SET_NAME}_${channel}.tif`, seed: 71 + 2 * i, bands: [], lightOnDark: true }))

async function main(): Promise<void> {
  // 1. the mapping
  assert(samplePoint(0) === 0.25 && samplePoint(1) === 0.75 && samplePoint(0.5) === 0.5, 'samplePoint maps 0..1 to 0.25..0.75')
  assert(SAMPLE_WIDTH === 2 * SAMPLE_CONTENT_WIDTH && SAMPLE_HEIGHT === 2 * SAMPLE_CONTENT_HEIGHT && SAMPLE_MARGIN_X === SAMPLE_WIDTH * SAMPLE_MARGIN && SAMPLE_MARGIN_Y === SAMPLE_HEIGHT * SAMPLE_MARGIN, 'the picture is twice the blot, margin 25 % per side')

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-tutorial-pad-'))
  try {
    const sample = await buildSampleLibrary(path.join(work, 'sample'), path.join(work, 'files'))
    // 2. margins of every synthetic picture (the pixels the library writes)
    const specs: SampleBlotSpec[] = [...SAMPLE_IMPORTED, ...SAMPLE_TO_IMPORT, SAMPLE_FOLDER_SPEC]
    for (const spec of specs) {
      const px = sampleBlotPixels(spec)
      let marginInk = 0
      let contentInk = 0
      for (let y = 0; y < SAMPLE_HEIGHT; y++) {
        for (let x = 0; x < SAMPLE_WIDTH; x++) {
          const inside = x >= SAMPLE_MARGIN_X && x < SAMPLE_WIDTH - SAMPLE_MARGIN_X && y >= SAMPLE_MARGIN_Y && y < SAMPLE_HEIGHT - SAMPLE_MARGIN_Y
          const v = px[y * SAMPLE_WIDTH + x]
          if (v < 120) {
            if (inside) contentInk++
            else marginInk++
          }
        }
      }
      assert(marginInk === 0 && contentInk > 100, `${spec.fileName}: no ink in the margins (${marginInk}), bands in the middle (${contentInk})`)
      assert(px[0] >= 223 && px[px.length - 1] >= 223 && px[5 * SAMPLE_WIDTH + 5] >= 223, `${spec.fileName}: the margin is the light background`)
    }
    const setSpecs = [
      { ...SET_SPECS[0], bands: [{ at: 0.4, width: 0.03, strength: 1.4 }] },
      { ...SET_SPECS[1], bands: [{ at: 0.6, width: 0.03, strength: 1.4 }] }
    ]
    for (const spec of setSpecs) {
      const px = sampleBlotPixels(spec)
      let marginMax = 0
      let contentMax = 0
      for (let y = 0; y < SAMPLE_HEIGHT; y++) {
        for (let x = 0; x < SAMPLE_WIDTH; x++) {
          const inside = x >= SAMPLE_MARGIN_X && x < SAMPLE_WIDTH - SAMPLE_MARGIN_X && y >= SAMPLE_MARGIN_Y && y < SAMPLE_HEIGHT - SAMPLE_MARGIN_Y
          const v = px[y * SAMPLE_WIDTH + x]
          if (inside) contentMax = Math.max(contentMax, v)
          else marginMax = Math.max(marginMax, v)
        }
      }
      assert(marginMax < 40 && contentMax > 120, `${spec.fileName}: black margin (${marginMax}), bright bands (${contentMax})`)
    }

    // 3. every image-canvas point of every step lies in the middle half
    let points = 0
    for (const flow of TUTORIAL_FLOWS) {
      for (const step of flow.steps as readonly TutorialStep[]) {
        const all = [...demoPoints(step.demo ?? []), ...(step.expect ?? []).flatMap((e) => (e.at ? [e.at] : []))].filter((p) => p.zone === 'image-canvas' && p.x !== undefined && p.y !== undefined)
        for (const p of all) {
          // Prompt 216 (SL-5): a planned drag keeps 2 % of the blot (0.01 of the picture) clear of the first / last band, so a point may lie that far (and the turn slack) outside the blot's edge
          const tol = 0.012
          assert(p.x! >= 0.25 - tol && p.x! <= 0.75 + tol && p.y! >= 0.25 - tol && p.y! <= 0.75 + tol, `${flow.id}/${step.id}: the point (${p.x}, ${p.y}) is inside the blot (to 2 % of its size), not in a margin`)
          points++
        }
      }
    }
    assert(points >= 30, `image-canvas points checked (${points})`)

    // 4. the points still fall on the intended bands (same fractions of the blot as before)
    const at = (spec: SampleBlotSpec, x: number, y: number): number => {
      const px = sampleBlotPixels(spec)
      return px[Math.round(samplePoint(y) * SAMPLE_HEIGHT) * SAMPLE_WIDTH + Math.round(samplePoint(x) * SAMPLE_WIDTH)]
    }
    const [blotA, blotB, ladder] = SAMPLE_IMPORTED
    for (const f of SAMPLE_LADDER_BAND_FRACTIONS) assert(at(ladder, 0.0625, f) < 120, `the ladder band at ${f} is under the mapped point`)
    assert(at(ladder, 0.0625, 0.16) > 200, 'between two ladder bands the picture is light')
    // Prompt 216 (SL-3): the rows are tilted and smile, so a point on a band is found with the geometry (the middle of the lane's band), not at a fixed height
    const centre = sampleBandCentre(SAMPLE_ROW_A, 0)
    assert(at(blotA, centre.x, centre.y) < 200 && at(blotA, centre.x, 0.8) > 200, "blot A's band is under the quantify step's point (the middle of lane 1's band)")
    const b1 = sampleBandCentre(SAMPLE_ROWS_B[0], 3)
    const b2 = sampleBandCentre(SAMPLE_ROWS_B[1], 3)
    assert(at(blotB, b1.x, b1.y) < 200, "blot B's first band is under its row's point (lane 4)")
    assert(at(blotB, b2.x, b2.y) < 200, "blot B's second band is under its row's point (lane 4)")

    // 5. every planned result lies inside the blot
    openProjectAt(path.join(work, 'sample'))
    const session: TutorialSession = { step: 0, sampleFilesPath: sample.filesDir, imageIds: sample.imageIds, cropId: sample.cropId, panelId: sample.panelId }
    const db = getProjectDb()
    for (const flow of TUTORIAL_FLOWS) {
      flow.steps.forEach((step, i) => {
        if (step.canonical) applyCanonicalStep(session, flow.id, i)
      })
    }
    // Prompt 212 (TU-35): the ladder tour's crop is no longer a step's result: its prepare draws it before step 1 (the same planned crop)
    ensurePlanned(session, 'ladderCrop')
    const lo = (n: number): number => SAMPLE_MARGIN * n - 6 // Prompt 216: the planned shapes keep 2 % to spare round the bands, which can reach a few pixels past the blot's edge
    const hi = (n: number): number => (1 - SAMPLE_MARGIN) * n + 6
    const inX = (x: number): boolean => x >= lo(SAMPLE_WIDTH) && x <= hi(SAMPLE_WIDTH)
    const inY = (y: number): boolean => y >= lo(SAMPLE_HEIGHT) && y <= hi(SAMPLE_HEIGHT)
    const inGeometry = (json: string): boolean => {
      const g = JSON.parse(json) as { x?: number; y?: number; width?: number; height?: number; leftPoint?: { x: number; y: number }; rightPoint?: { x: number; y: number }; halfWidth?: number }
      if (g.leftPoint && g.rightPoint) return inX(g.leftPoint.x) && inX(g.rightPoint.x) && inY(g.leftPoint.y - (g.halfWidth ?? 0)) && inY(g.leftPoint.y + (g.halfWidth ?? 0))
      return inX(g.x!) && inX(g.x! + g.width!) && inY(g.y!) && inY(g.y! + g.height!)
    }
    const crops = db.prepare('SELECT geometry_json AS g FROM annotations WHERE is_orphaned = 0').all() as Array<{ g: string }>
    assert(crops.length >= 5 && crops.every((c) => inGeometry(c.g)), `every crop lies inside the blot (${crops.length})`)
    const regions = db.prepare('SELECT geometry_json AS g FROM quantification_regions').all() as Array<{ g: string }>
    assert(regions.length >= 9 && regions.every((c) => inGeometry(c.g)), `every region lies inside the blot (${regions.length})`)
    const marks = db.prepare('SELECT position_x AS x, position_y AS y FROM mw_marks').all() as Array<{ x: number; y: number }>
    assert(marks.length === SAMPLE_LADDER_BAND_FRACTIONS.length && marks.every((m) => inX(m.x) && inY(m.y)), `every ladder mark lies inside the blot (${marks.length})`)
    const laneOne = marks.every((m) => m.x > SAMPLE_MARGIN_X && m.x < SAMPLE_MARGIN_X + SAMPLE_CONTENT_WIDTH / SAMPLE_LANES)
    assert(laneOne, 'every ladder mark is in lane 1')
    const ladderPx = sampleBlotPixels(ladder)
    for (const m of marks) assert(ladderPx[Math.round(m.y) * SAMPLE_WIDTH + Math.round(m.x)] < 120, `the mark at y=${m.y} is on a ladder band`)
    closeProject()
  } finally {
    fs.rmSync(work, { recursive: true, force: true })
  }
  console.log('verify-tutorial-sample-padding: all checks passed')
}

app.whenReady().then(() => main()).then(
  () => app.exit(0),
  (error) => {
    console.error(error instanceof Error ? error.message : error)
    app.exit(1)
  }
)
