// Prompt 236 (spec Rev 310 IR-2) - `Re-draw and compare`: the shared rule on SYNTHETIC buffers, plain Node.
//   Part 1 (rule): equal pictures match; 1- and 2-count noise everywhere is ignored, 3 counts is not; text-only differences outside every image area match up to 0.1 % of
//     the pixels and differ beyond it; ONE changed pixel inside a crop's image area differs (k = 1) although it is far below 0.1 %; another size = `Differs: size`; the
//     wording of each line; the image areas from an export layout (fully covered pixels, 1 px inset, bleed and scale); the differences picture (dimmed, magenta 7 x 7 marks).
//   Part 2 (main side, Electron-free): a fake package `standard/` folder (passport.json + PNG per figure): the figures listed from the passports; a re-drawn PNG equal to
//     the package's matches, one with a changed image pixel differs with a differences picture; a figure without its PNG is `not compared`; the folder is byte-identical
//     afterwards (nothing written); the report text carries figure, result, counts, app version and date.
//   Part 3 (source): the pill and `Finish ▾` (package only) start it; the window is mounted once; the IPC channels are read-only (not in the view-only refusal list).
//   npm run verify -- --lane 236 --only review-redraw-compare
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import {
  compareFigurePixels,
  compareResultText,
  differencesPicture,
  imageAreasFromLayout,
  redrawReportText,
  redrawSummary,
  REDRAW_CHANNEL_TOLERANCE,
  REDRAW_COMPARE_INTRO,
  REDRAW_COMPARE_LIMIT,
  REDRAW_MAX_DIFFERING_FRACTION,
  type RgbaPixels
} from '../src/shared/redrawCompare'
import { compareWithStandard, listStandardFigures } from '../src/main/reviewPackage/redrawCompare'
import { finishEntries } from '../src/renderer/src/components/figures/finishMenu'
import type { ExportLayoutRecord } from '../src/shared/passport/passportTypes'

let failures = 0
function check(cond: boolean, label: string): void {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const W = 200
const H = 100
// a figure-like picture: white, a grey "crop" block at x 20..120, y 10..90 with a gradient, a black "text" bar at y 92..96
function figure(): RgbaPixels {
  const data = new Uint8Array(W * H * 4).fill(255)
  for (let y = 10; y < 90; y++) for (let x = 20; x < 120; x++) data.fill((x * 2 + y) % 256, (y * W + x) * 4, (y * W + x) * 4 + 3)
  for (let y = 92; y < 96; y++) for (let x = 130; x < 190; x++) data.fill(0, (y * W + x) * 4, (y * W + x) * 4 + 3)
  return { width: W, height: H, data }
}
const copy = (p: RgbaPixels): RgbaPixels => ({ width: p.width, height: p.height, data: new Uint8Array(p.data) })
const setPixel = (p: RgbaPixels, x: number, y: number, v: number): void => {
  p.data.fill(v, (y * p.width + x) * 4, (y * p.width + x) * 4 + 3)
}
const area = { x0: 21, y0: 11, x1: 119, y1: 89 } // the crop block less 1 px

async function main(): Promise<void> {
  // ---------------------------------------------------------------- Part 1: the rule
  check(REDRAW_CHANNEL_TOLERANCE === 2 && REDRAW_MAX_DIFFERING_FRACTION === 0.001, 'the thresholds are named constants: 2 counts, 0.1 %')
  const base = figure()
  let r = compareFigurePixels(base, copy(base), [area])
  check(r.verdict === 'matches' && r.differingPixels === 0 && compareResultText(r) === 'Matches', `equal pictures: Matches (${compareResultText(r)})`)

  for (const n of [1, 2, 3]) {
    const noisy = copy(base)
    for (let i = 0; i < noisy.data.length; i += 4) noisy.data[i] = noisy.data[i] >= 128 ? noisy.data[i] - n : noisy.data[i] + n // every pixel's red off by n counts
    r = compareFigurePixels(noisy, base, [area])
    if (n <= 2) check(r.verdict === 'matches' && r.differingPixels === 0, `${n}-count noise on every pixel is ignored (${compareResultText(r)})`)
    else check(r.verdict === 'differs' && r.differingPixels === W * H, `3-count noise counts: every pixel differs (${compareResultText(r)})`)
  }

  // text-only: anti-aliasing of the text bar outside every image area
  const textFew = copy(base)
  for (let x = 130; x < 150; x++) setPixel(textFew, x, 91, 140) // 20 pixels = 0.1 % of 20 000
  r = compareFigurePixels(textFew, base, [area])
  check(r.verdict === 'matches' && r.differingPixels === 20 && r.differingInImageAreas === 0, `text-only differences on 0.1 % of the pixels, none inside an image: Matches (${r.differingPixels} differ)`)
  const textMany = copy(textFew)
  setPixel(textMany, 150, 91, 140) // 21 pixels > 0.1 %
  r = compareFigurePixels(textMany, base, [area])
  check(r.verdict === 'differs' && compareResultText(r) === 'Differs: 21 pixels (0.105 %), 0 inside image areas', `text differences beyond 0.1 %: "${compareResultText(r)}"`)

  // ONE pixel inside the image area
  const onePixel = copy(base)
  setPixel(onePixel, 60, 50, (base.data[(50 * W + 60) * 4] + 40) % 256)
  r = compareFigurePixels(onePixel, base, [area])
  check(r.verdict === 'differs' && r.differingPixels === 1 && r.differingInImageAreas === 1, `one changed image pixel (0.005 % of the picture) differs: "${compareResultText(r)}"`)
  check(compareResultText(r) === 'Differs: 1 pixels (0.005 %), 1 inside image areas', 'its words name the count, the percentage and how many lie inside image areas')
  // the same pixel on the image's 1 px edge (blended with the cell around it) is not inside
  const edge = copy(base)
  setPixel(edge, 20, 50, 255)
  r = compareFigurePixels(edge, base, [area])
  check(r.verdict === 'matches' && r.differingPixels === 1 && r.differingInImageAreas === 0, 'a pixel on the image\'s outermost (anti-aliased) edge does not count as inside')

  // size
  const bigger: RgbaPixels = { width: W + 3, height: H, data: new Uint8Array((W + 3) * H * 4).fill(255) }
  r = compareFigurePixels(bigger, base, [area])
  check(r.verdict === 'differs' && r.sizeDiffers && compareResultText(r) === 'Differs: size', `another size: "${compareResultText(r)}"`)

  // image areas from an export layout: (rect + bleed) x scale, fully covered pixels, 1 px inset
  const layout: ExportLayoutRecord = {
    scale: 3, bleedLeft: 2, bleedTop: 0, widthPx: 600, heightPx: 300, mwLabels: [],
    crops: [
      { cellId: 'a', rowIndex: 0, columnStart: 0, rect: { x: 10, y: 5.5, width: 50, height: 20 }, cellWidth: 50, rendered: true },
      { cellId: 'b', rowIndex: 0, columnStart: 1, rect: { x: 70, y: 5, width: 50, height: 20 }, cellWidth: 50, rendered: false }
    ]
  }
  const areas = imageAreasFromLayout(layout, 600, 300)
  check(areas.length === 1 && JSON.stringify(areas[0]) === JSON.stringify({ x0: 37, y0: 18, x1: 185, y1: 75 }), `image areas from the layout: ${JSON.stringify(areas)} (a crop not drawn has none)`)

  // the differences picture
  const pic = differencesPicture(onePixel, base)
  const px = (x: number, y: number): number[] => Array.from(pic.data.slice((y * W + x) * 4, (y * W + x) * 4 + 4))
  check(px(60, 50).join() === '255,0,255,255' && px(63, 53).join() === '255,0,255,255', 'the differences picture: the differing pixel and a 7 x 7 square around it are magenta')
  check(px(0, 0).join() === '255,255,255,255' && px(140, 93).join() === '179,179,179,255', 'the differences picture: the rest is the figure dimmed towards white (black text -> 179)')
  check(!px(64, 54).join().startsWith('255,0,255') && !px(56, 50).join().startsWith('255,0,255'), 'the mark is no bigger than 7 x 7 pixels around a single difference')

  // ---------------------------------------------------------------- Part 2: main side on a fake `standard/` folder
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-236-redraw-'))
  try {
    const standard = path.join(root, 'standard')
    fs.mkdirSync(standard, { recursive: true })
    const png = async (p: RgbaPixels): Promise<Uint8Array> => new Uint8Array(await sharp(Buffer.from(p.data), { raw: { width: p.width, height: p.height, channels: 4 } }).png().toBuffer())
    const writeFigure = async (id: string, name: string, pixels: RgbaPixels | null): Promise<void> => {
      fs.mkdirSync(path.join(standard, `${name} passport`))
      fs.writeFileSync(path.join(standard, `${name} passport`, 'passport.json'), JSON.stringify({ figure: { id, name }, exportedFile: { name: `${name}.png`, sizeBytes: 1, sha256: 'x' } }))
      if (pixels) fs.writeFileSync(path.join(standard, `${name}.png`), await png(pixels))
    }
    await writeFigure('fig-10', 'Figure 10', base)
    await writeFigure('fig-2', 'Figure 2', base)
    await writeFigure('fig-3', 'Figure 3', null)
    fs.writeFileSync(path.join(standard, 'README.txt'), 'not a figure')
    const hashTree = (dir: string): Map<string, string> => {
      const out = new Map<string, string>()
      const walk = (d: string): void => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          const p = path.join(d, e.name)
          if (e.isDirectory()) walk(p)
          else out.set(path.relative(dir, p), crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') + ':' + fs.statSync(p).mtimeMs)
        }
      }
      walk(dir)
      return out
    }
    const before = hashTree(root)
    const figures = await listStandardFigures(root)
    check(figures.map((f) => `${f.name}:${f.pngPath ? 'png' : '-'}`).join() === 'Figure 2:png,Figure 3:-,Figure 10:png', `figures listed from the passports, in natural order (${figures.map((f) => f.name).join(', ')})`)
    const layoutHere: ExportLayoutRecord = { scale: 1, bleedLeft: 0, bleedTop: 0, widthPx: W, heightPx: H, mwLabels: [], crops: [{ cellId: 'c', rowIndex: 0, columnStart: 0, rect: { x: 20, y: 10, width: 100, height: 80 }, cellWidth: 100, rendered: true }] }
    const same = await compareWithStandard(figures[0], await png(base), layoutHere)
    check(same.ok && same.result.verdict === 'matches' && same.differencesPng === null, 'main: the re-drawn PNG equal to the package\'s matches (no differences picture)')
    const changed = await compareWithStandard(figures[2], await png(onePixel), layoutHere)
    check(changed.ok && changed.result.verdict === 'differs' && changed.result.differingInImageAreas === 1 && changed.differencesPng !== null, 'main: a changed image pixel differs, 1 inside image areas, with a differences picture')
    if (changed.ok && changed.differencesPng) {
      const meta = await sharp(Buffer.from(changed.differencesPng)).metadata()
      check(meta.width === W && meta.height === H, `the differences picture is a ${meta.width} x ${meta.height} PNG (the figure's size)`)
    }
    const missing = await compareWithStandard(figures[1], await png(base), layoutHere)
    check(!missing.ok && missing.reason === 'the package holds no PNG for this figure', `a figure whose PNG is missing is not compared ("${missing.ok ? '' : missing.reason}")`)
    const after = hashTree(root)
    check(before.size === after.size && [...before].every(([k, v]) => after.get(k) === v), `nothing was written: all ${before.size} files byte-identical with the same times, no file added`)

    // the report
    const outcomes = [
      { kind: 'compared' as const, panelId: 'fig-2', name: 'Figure 2', result: same.ok ? same.result : compareFigurePixels(base, base, []) },
      { kind: 'compared' as const, panelId: 'fig-10', name: 'Figure 10', result: changed.ok ? changed.result : compareFigurePixels(base, base, []) },
      { kind: 'failed' as const, panelId: 'fig-3', name: 'Figure 3', reason: 'the package holds no PNG for this figure' }
    ]
    const report = redrawReportText({ packageName: 'Paper', packageSha256: 'ab'.repeat(32), appVersion: '9.9.9', date: '2026-12-14T03:00:00+00:00', total: 3, stopped: false }, outcomes)
    check(report.includes('BlotStudio version: 9.9.9') && report.includes('Date: 2026-12-14T03:00:00+00:00') && report.includes(REDRAW_COMPARE_INTRO), 'the report names the app version, the date and how the figures were compared')
    // Q-1 (Prompt 242): the limit sentence, word for word, in the saved report
    check(REDRAW_COMPARE_LIMIT === "This checks the drawn figure. A very small change in a source image can vanish when a crop is drawn much smaller; the passport's source hashes check the sources themselves." && report.includes(REDRAW_COMPARE_LIMIT), 'the report carries the limit sentence (Q-1)')
    check(report.includes('Figure 2: Matches') && report.includes('Figure 10: Differs: 1 pixels (0.005 %), 1 inside image areas') && report.includes('Figure 3: Not compared: the package holds no PNG for this figure'), 'the report has one line per figure with its result')
    check(/1 of 20000 pixels differ/.test(report), 'the report gives the counts')
    check(redrawSummary(outcomes, 3, false) === '2 of 3 figures differ from the PNG in the package.' && redrawSummary(outcomes.slice(0, 1), 3, true) === 'Stopped after 1 of 3 figures: The figure matches.', 'the summary line (all / some / stopped)')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }

  // ---------------------------------------------------------------- Part 3: source
  const read = (f: string): string => fs.readFileSync(path.join(process.cwd(), f), 'utf8')
  check(finishEntries(true).map((e) => e.id).join() === 'copyImage,redrawCompare' && !finishEntries(false).some((e) => e.id === 'redrawCompare'), 'Finish ▾: `Re-draw and compare` only in an open review package')
  check(/data-redraw-start="pill"[\s\S]*startRedrawCompare\(\)/.test(read('src/renderer/src/components/reviewPackage/ReviewPill.tsx')), 'the review pill has the `Re-draw and compare` button')
  check(/<RedrawCompareHost \/>/.test(read('src/renderer/src/App.tsx')), 'the result window is mounted once, at the top of the app')
  const gate = read('src/main/ipc/viewOnlyGate.ts')
  check(!/reviewPackage:redraw|reviewPackage:saveRedrawReport/.test(gate), 'the three IPC channels are not on the view-only refusal list (they write no user data)')
  const mainSrc = read('src/main/reviewPackage/redrawCompare.ts')
  check(!/writeFile|mkdir|rename|\.prepare\(|\.exec\(|toFile\(/.test(mainSrc), 'main/reviewPackage/redrawCompare.ts writes no file and runs no statement')
  const ipc = read('src/main/ipc/reviewPackageIpc.ts')
  check(/assertOutsideProtected\(picked\.filePath\)\s*\n\s*await fsp\.writeFile/.test(ipc), '`Save report` refuses a file inside the package\'s cache folder before writing')

  console.log(failures === 0 ? 'verify-review-redraw-compare: all checks passed' : `verify-review-redraw-compare: ${failures} FAILED`)
  process.exit(failures === 0 ? 0 : 1)
}

void main().catch((e) => {
  console.log(`  FAIL ${e instanceof Error ? e.stack : String(e)}`)
  process.exit(1)
})
