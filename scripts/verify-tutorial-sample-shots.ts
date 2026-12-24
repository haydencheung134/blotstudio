// Prompt 216 (spec Rev 301 SL-3..SL-6) - the pictures for qa-shots/216/ (plain Node, no app: the sample pictures are drawn by main/tutorial/samplePixels.ts, the planned
// shapes by main/tutorial/plannedShapes.ts; each shape is drawn over its picture as an SVG overlay): every sample picture at fit, the Drawing tour's three rows, each planned
// crop / region over its blot, and the Quantify profile with Invert off and on. It checks the files exist and are not empty; the looking is the user's (Awaiting human).
//   npm run verify -- --only tutorial-sample-shots
import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { polygonCornersFor } from '../src/shared/cropGeometry'
import type { AnnotationGeometry, AnnotationTool } from '../src/shared/annotationTypes'
import { sampleLaneBand, SAMPLE_LANE_COUNT } from '../src/shared/tutorialSample'
import { SAMPLE_FOLDER_SPEC, SAMPLE_HEIGHT, SAMPLE_IMPORTED, SAMPLE_MARGIN_X, SAMPLE_MARGIN_Y, SAMPLE_SET_SPECS, SAMPLE_TO_IMPORT, SAMPLE_WIDTH, sampleBlotPixels, type SampleBlotSpec } from '../src/main/tutorial/samplePixels'
import { BACKGROUND_BOX, BAND_SELECT, FOLDER_CROP, LADDER_CROP, LANE_BOX, BASICS_LINE, RECT_ADJUSTED, RECT_SHAPE, RECT_TURNED, TWO_LINE } from '../src/main/tutorial/plannedShapes'

const out = path.resolve('qa-shots', '216')
fs.mkdirSync(out, { recursive: true })
const lines: string[] = ['# Prompt 216 pictures (SL-3 to SL-6)', '', 'Drawn by `npm run verify -- --only tutorial-sample-shots` from the sample generator (not a screenshot of the app). Each blot is shown at fit (960 x 640); the outer 25 % on every side is the empty margin.', '']

const png = async (spec: SampleBlotSpec, shapes: Array<{ tool: AnnotationTool; g: AnnotationGeometry; colour: string }>, file: string, note: string): Promise<void> => {
  const grey = sampleBlotPixels(spec)
  const rgb = Buffer.alloc(grey.length * 3)
  for (let i = 0; i < grey.length; i++) rgb.fill(grey[i], i * 3, i * 3 + 3)
  const base = sharp(rgb, { raw: { width: SAMPLE_WIDTH, height: SAMPLE_HEIGHT, channels: 3 } })
  const paths = shapes
    .map((s) => `<polygon points="${polygonCornersFor(s.tool, s.g).map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}" fill="${s.colour}" fill-opacity="0.12" stroke="${s.colour}" stroke-width="2"/>`)
    .join('')
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${SAMPLE_WIDTH}" height="${SAMPLE_HEIGHT}">${paths}</svg>`)
  await base.composite(shapes.length > 0 ? [{ input: svg }] : []).png().toFile(path.join(out, file))
  lines.push(`- \`${file}\`: ${note}`)
}
const BLUE = '#1f6feb'
const RED = '#d1242f'
const [blotA, blotB, ladder, blotH] = SAMPLE_IMPORTED

async function main(): Promise<void> {
  lines.push('## Every sample picture at fit', '')
  for (const [spec, name] of [[blotA, 'A'], [blotB, 'B'], [ladder, 'E'], [blotH, 'H'], [SAMPLE_TO_IMPORT[0], 'C'], [SAMPLE_TO_IMPORT[1], 'D'], [SAMPLE_FOLDER_SPEC, 'G'], [SAMPLE_SET_SPECS[0], 'F-700'], [SAMPLE_SET_SPECS[1], 'F-800']] as const) {
    await png(spec, [], `fit-${name}.png`, `${spec.fileName}`)
  }
  lines.push('', '## The Drawing tour: three rows (blot H)', '')
  await png(blotH, [], 'drawing-three-rows.png', 'row 1 thick, tilted 3 degrees and smiling (2-Line Area); row 2 thin, tilted and smiling (Band Select); row 3 neat, level, 0 degrees (Rectangle)')
  lines.push('', '## Every planned crop / region over its blot (every band end inside)', '')
  await png(blotB, [{ tool: 'twoLineRect', g: BASICS_LINE, colour: BLUE }], 'planned-basics-crop-B.png', 'Basics: the 2-Line Area through the first band row of blot B')
  await png(blotH, [{ tool: 'twoLineRect', g: TWO_LINE, colour: BLUE }], 'planned-two-line-H.png', 'Drawing: the 2-Line Area follows the thick, tilted, smiling row')
  await png(blotH, [{ tool: 'lineCrop', g: BAND_SELECT, colour: BLUE }], 'planned-band-select-H.png', 'Drawing: the Band Select follows the thin, tilted, smiling row')
  await png(blotH, [{ tool: 'rectangle', g: RECT_SHAPE, colour: BLUE }], 'planned-rectangle-H.png', 'Drawing: the Rectangle round the level row')
  await png(blotH, [{ tool: 'rectangle', g: RECT_ADJUSTED, colour: BLUE }], 'planned-adjusted-H.png', 'Drawing: the Rectangle after the Adjust step (bottom edge lower)')
  await png(blotH, [{ tool: 'rectangle', g: RECT_TURNED, colour: BLUE }], 'planned-turned-H.png', 'Drawing: the Rectangle after the Turn step (3 degrees; still holds every band)')
  await png(blotH, [{ tool: 'twoLineRect', g: TWO_LINE, colour: BLUE }, { tool: 'lineCrop', g: BAND_SELECT, colour: BLUE }, { tool: 'rectangle', g: RECT_SHAPE, colour: BLUE }], 'planned-all-three-H.png', 'Drawing: the three planned shapes together')
  await png(blotA, Array.from({ length: SAMPLE_LANE_COUNT }, (_, lane) => ({ tool: 'rectangle' as const, g: LANE_BOX(lane), colour: BLUE })).concat([{ tool: 'rectangle' as const, g: BACKGROUND_BOX, colour: RED }]), 'planned-quantify-A.png', 'Quantify: eight lane regions (blue) and the Background box (red)')
  await png(ladder, [{ tool: 'rectangle', g: LADDER_CROP, colour: BLUE }], 'planned-ladder-crop-E.png', 'Ladder: the crop over lanes 2 to 4')
  await png(SAMPLE_FOLDER_SPEC, [{ tool: 'rectangle', g: FOLDER_CROP, colour: BLUE }], 'planned-folder-crop-G.png', 'Files: the crop on the folder picture')
  // the Quantify profile: the mean of each row of the lane's band (a vertical profile), Invert off and on
  lines.push('', '## Quantify profile (blot A, lane 4)', '')
  const pixels = sampleBlotPixels(blotA)
  const band = sampleLaneBand(3)
  const profile = (invert: boolean): number[] => {
    const values: number[] = []
    for (let y = Math.round(SAMPLE_MARGIN_Y + 0.1 * 320); y < Math.round(SAMPLE_MARGIN_Y + 0.8 * 320); y++) {
      let sum = 0
      let n = 0
      for (let x = Math.round(SAMPLE_MARGIN_X + band.from * 480); x < Math.round(SAMPLE_MARGIN_X + band.to * 480); x++) {
        sum += invert ? 255 - pixels[y * SAMPLE_WIDTH + x] : pixels[y * SAMPLE_WIDTH + x]
        n++
      }
      values.push(sum / n)
    }
    return values
  }
  for (const invert of [false, true]) {
    const v = profile(invert)
    const w = 600
    const h = 260
    const pts = v.map((value, i) => `${(40 + (i / (v.length - 1)) * (w - 60)).toFixed(1)},${(h - 30 - (value / 255) * (h - 60)).toFixed(1)}`).join(' ')
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="#ffffff"/><line x1="40" y1="${h - 30}" x2="${w - 20}" y2="${h - 30}" stroke="#555"/><line x1="40" y1="20" x2="40" y2="${h - 30}" stroke="#555"/><polyline points="${pts}" fill="none" stroke="${BLUE}" stroke-width="2"/><text x="50" y="18" font-family="Segoe UI, Arial" font-size="14" fill="#222">Lane 4 profile, Invert ${invert ? 'on: the band is a peak' : 'off: the band is a valley'}</text></svg>`
    const file = `quantify-profile-invert-${invert ? 'on' : 'off'}.png`
    await sharp(Buffer.from(svg)).png().toFile(path.join(out, file))
    lines.push(`- \`${file}\`: lane 4 of blot A, Invert ${invert ? 'on' : 'off'}`)
  }
  fs.writeFileSync(path.join(out, 'index.md'), lines.join('\n') + '\n')
  const files = fs.readdirSync(out).filter((f) => f.endsWith('.png'))
  if (files.length < 22 || files.some((f) => fs.statSync(path.join(out, f)).size < 1000)) throw new Error(`FAIL: the pictures are written (${files.length} files)`)
  console.log(`verify-tutorial-sample-shots: all checks passed (${files.length} pictures in qa-shots/216)`)
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  }
)
