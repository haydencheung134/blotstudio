// Prompt 236 (spec Rev 310 IR-2) - `Re-draw and compare` in an open review package: the ONE rule that says whether a figure drawn again from the package's library
// matches the package's `standard/<figure>.png`, the differences picture and the plain-text report. Pure (no Node, no DOM), so main, the renderer and the verify
// scripts share it. Pixels are RGBA, 8 bits per channel, row by row (what sharp's `.ensureAlpha().raw()` and a canvas's ImageData give).
import type { ExportLayoutRecord } from './passport/passportTypes'

// ---------------------------------------------------------------- the thresholds (DEFAULT rules of IR-2)
export const REDRAW_CHANNEL_TOLERANCE = 2 // a channel that differs by at most this many counts is not a difference
export const REDRAW_MAX_DIFFERING_FRACTION = 0.001 // 0.1 %: more differing pixels than this = DIFFERS
export const REDRAW_IMAGE_AREA_INSET_PX = 1 // an image area's outermost pixels are blended with what surrounds the crop (anti-aliased edge): not counted as inside
export const REDRAW_MARK_COLOUR: readonly [number, number, number] = [255, 0, 255] // magenta: differing pixels in the differences picture (never orange: orange = temporary)
export const REDRAW_DIM_KEEP = 0.3 // the differences picture keeps 30 % of the figure and 70 % white
export const REDRAW_MARK_RADIUS_PX = 3 // each differing pixel is marked as a 7 x 7 square, so one pixel stays visible when the picture is shown smaller

export const REDRAW_COMPARE_LABEL = 'Re-draw and compare'
export const REDRAW_COMPARE_INTRO = "Each figure was drawn again from the package's library and compared with the PNG in the package."
// Q-1 (Prompt 242, Rev 312): what the comparison proves and what it does not; under the result in the window, and in the saved report
export const REDRAW_COMPARE_LIMIT = "This checks the drawn figure. A very small change in a source image can vanish when a crop is drawn much smaller; the passport's source hashes check the sources themselves."

export interface RgbaPixels {
  width: number
  height: number
  data: Uint8Array // width * height * 4
}

// a crop cell's image area in PNG pixels: [x0, x1) x [y0, y1)
export interface PixelArea {
  x0: number
  y0: number
  x1: number
  y1: number
}

export type FigureCompareVerdict = 'matches' | 'differs'

export interface FigureCompareResult {
  verdict: FigureCompareVerdict
  sizeDiffers: boolean
  redrawnSize: { width: number; height: number }
  packageSize: { width: number; height: number }
  totalPixels: number
  differingPixels: number // beyond the channel tolerance
  differingInImageAreas: number // of those, inside a crop cell's image area
  differingPercent: number // 0..100
}

// The crop cells the export drew, as PNG pixel areas: only the pixels the picture covers fully, less the inset (edges are anti-aliased against the cell around them).
export function imageAreasFromLayout(layout: ExportLayoutRecord, width: number, height: number): PixelArea[] {
  const s = layout.scale
  const areas: PixelArea[] = []
  for (const c of layout.crops) {
    if (!c.rendered) continue
    const left = (c.rect.x + layout.bleedLeft) * s
    const top = (c.rect.y + layout.bleedTop) * s
    const x0 = Math.max(0, Math.ceil(left - 1e-6) + REDRAW_IMAGE_AREA_INSET_PX)
    const y0 = Math.max(0, Math.ceil(top - 1e-6) + REDRAW_IMAGE_AREA_INSET_PX)
    const x1 = Math.min(width, Math.floor(left + c.rect.width * s + 1e-6) - REDRAW_IMAGE_AREA_INSET_PX)
    const y1 = Math.min(height, Math.floor(top + c.rect.height * s + 1e-6) - REDRAW_IMAGE_AREA_INSET_PX)
    if (x1 > x0 && y1 > y0) areas.push({ x0, y0, x1, y1 })
  }
  return areas
}

function insideMask(width: number, height: number, areas: PixelArea[]): Uint8Array {
  const mask = new Uint8Array(width * height)
  for (const a of areas) {
    for (let y = Math.max(0, a.y0); y < Math.min(height, a.y1); y++) mask.fill(1, y * width + Math.max(0, a.x0), y * width + Math.min(width, a.x1))
  }
  return mask
}

// one pixel differs when any of its four channels differs by more than the tolerance
function pixelDiffers(a: Uint8Array, b: Uint8Array, i: number): boolean {
  const o = i * 4
  return (
    Math.abs(a[o] - b[o]) > REDRAW_CHANNEL_TOLERANCE ||
    Math.abs(a[o + 1] - b[o + 1]) > REDRAW_CHANNEL_TOLERANCE ||
    Math.abs(a[o + 2] - b[o + 2]) > REDRAW_CHANNEL_TOLERANCE ||
    Math.abs(a[o + 3] - b[o + 3]) > REDRAW_CHANNEL_TOLERANCE
  )
}

// THE rule: same size required; a figure MATCHES when no more than 0.1 % of its pixels differ beyond the tolerance AND none of them lies inside an image area.
export function compareFigurePixels(redrawn: RgbaPixels, fromPackage: RgbaPixels, imageAreas: PixelArea[]): FigureCompareResult {
  const redrawnSize = { width: redrawn.width, height: redrawn.height }
  const packageSize = { width: fromPackage.width, height: fromPackage.height }
  if (redrawn.width !== fromPackage.width || redrawn.height !== fromPackage.height) {
    return { verdict: 'differs', sizeDiffers: true, redrawnSize, packageSize, totalPixels: 0, differingPixels: 0, differingInImageAreas: 0, differingPercent: 0 }
  }
  const total = redrawn.width * redrawn.height
  const mask = insideMask(redrawn.width, redrawn.height, imageAreas)
  let differing = 0
  let inside = 0
  for (let i = 0; i < total; i++) {
    if (!pixelDiffers(redrawn.data, fromPackage.data, i)) continue
    differing++
    if (mask[i] === 1) inside++
  }
  const matches = differing <= total * REDRAW_MAX_DIFFERING_FRACTION && inside === 0
  return {
    verdict: matches ? 'matches' : 'differs',
    sizeDiffers: false,
    redrawnSize,
    packageSize,
    totalPixels: total,
    differingPixels: differing,
    differingInImageAreas: inside,
    differingPercent: total > 0 ? (differing / total) * 100 : 0
  }
}

export function formatPercent(p: number): string {
  if (p === 0) return '0'
  if (p >= 1) return p.toFixed(1)
  if (p >= 0.001) return String(Number(p.toFixed(3)))
  return '< 0.001'
}

// the words of one figure's line: `Matches`, `Differs: size`, or `Differs: <n> pixels (<p> %), <k> inside image areas`
export function compareResultText(r: FigureCompareResult): string {
  if (r.verdict === 'matches') return 'Matches'
  if (r.sizeDiffers) return 'Differs: size'
  return `Differs: ${r.differingPixels} pixels (${formatPercent(r.differingPercent)} %), ${r.differingInImageAreas} inside image areas`
}

// the muted detail under a line (sizes, or how many pixels the tolerance let through)
export function compareResultDetail(r: FigureCompareResult): string {
  if (r.sizeDiffers) return `Drawn again: ${r.redrawnSize.width} × ${r.redrawnSize.height} px; in the package: ${r.packageSize.width} × ${r.packageSize.height} px.`
  if (r.verdict === 'matches' && r.differingPixels > 0) return `${r.differingPixels} of ${r.totalPixels} pixels differ slightly, none inside an image.`
  return `${r.totalPixels} pixels compared.`
}

// The differences picture: the re-drawn figure dimmed towards white, each differing pixel marked in magenta (a square of REDRAW_MARK_RADIUS_PX around it).
export function differencesPicture(redrawn: RgbaPixels, fromPackage: RgbaPixels): RgbaPixels {
  const { width, height } = redrawn
  const out = new Uint8Array(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    const o = i * 4
    for (let c = 0; c < 3; c++) out[o + c] = Math.round(redrawn.data[o + c] * REDRAW_DIM_KEEP + 255 * (1 - REDRAW_DIM_KEEP))
    out[o + 3] = 255
  }
  if (redrawn.width !== fromPackage.width || redrawn.height !== fromPackage.height) return { width, height, data: out }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!pixelDiffers(redrawn.data, fromPackage.data, y * width + x)) continue
      for (let dy = -REDRAW_MARK_RADIUS_PX; dy <= REDRAW_MARK_RADIUS_PX; dy++) {
        for (let dx = -REDRAW_MARK_RADIUS_PX; dx <= REDRAW_MARK_RADIUS_PX; dx++) {
          const xx = x + dx
          const yy = y + dy
          if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue
          const o = (yy * width + xx) * 4
          out[o] = REDRAW_MARK_COLOUR[0]
          out[o + 1] = REDRAW_MARK_COLOUR[1]
          out[o + 2] = REDRAW_MARK_COLOUR[2]
        }
      }
    }
  }
  return { width, height, data: out }
}

// ---------------------------------------------------------------- one figure's outcome as the window and the report show it
export type RedrawFigureOutcome =
  | { kind: 'compared'; panelId: string; name: string; result: FigureCompareResult }
  | { kind: 'failed'; panelId: string; name: string; reason: string } // could not be drawn, or no PNG in the package

export function outcomeText(o: RedrawFigureOutcome): string {
  return o.kind === 'compared' ? compareResultText(o.result) : `Not compared: ${o.reason}`
}

export function outcomeMatches(o: RedrawFigureOutcome): boolean {
  return o.kind === 'compared' && o.result.verdict === 'matches'
}

export function redrawSummary(outcomes: RedrawFigureOutcome[], total: number, stopped: boolean): string {
  const matching = outcomes.filter(outcomeMatches).length
  const head = stopped ? `Stopped after ${outcomes.length} of ${total} figures: ` : ''
  if (outcomes.length === 0) return stopped ? `Stopped after 0 of ${total} figures.` : 'This package has no figures to compare.'
  if (matching === outcomes.length) return `${head}${outcomes.length === 1 ? 'The figure matches' : `All ${outcomes.length} figures match`}.`
  const other = outcomes.length - matching
  return `${head}${other} of ${outcomes.length} figure${outcomes.length === 1 ? '' : 's'} ${other === 1 ? 'differs' : 'differ'} from the PNG in the package.`
}

export interface RedrawReportFacts {
  packageName: string
  packageSha256: string
  appVersion: string
  date: string // local ISO-8601 with offset
  total: number
  stopped: boolean
}

// `Save report`: a short plain-text report (figure, result, counts, app version, date)
export function redrawReportText(facts: RedrawReportFacts, outcomes: RedrawFigureOutcome[]): string {
  const lines = [
    'BlotStudio - Re-draw and compare',
    '',
    `Package: ${facts.packageName}`,
    `Package SHA-256: ${facts.packageSha256}`,
    `BlotStudio version: ${facts.appVersion}`,
    `Date: ${facts.date}`,
    '',
    REDRAW_COMPARE_INTRO,
    `Rule: the same size in pixels; a channel difference of at most ${REDRAW_CHANNEL_TOLERANCE} counts is ignored; a figure matches when no more than ${REDRAW_MAX_DIFFERING_FRACTION * 100} % of its pixels differ and none of them lies inside a crop's image area.`,
    '',
    redrawSummary(outcomes, facts.total, facts.stopped),
    REDRAW_COMPARE_LIMIT,
    ''
  ]
  for (const o of outcomes) {
    lines.push(`${o.name}: ${outcomeText(o)}`)
    if (o.kind === 'compared') {
      const r = o.result
      if (r.sizeDiffers) lines.push(`    drawn again ${r.redrawnSize.width} x ${r.redrawnSize.height} px, in the package ${r.packageSize.width} x ${r.packageSize.height} px`)
      else lines.push(`    ${r.redrawnSize.width} x ${r.redrawnSize.height} px; ${r.differingPixels} of ${r.totalPixels} pixels differ (${formatPercent(r.differingPercent)} %); ${r.differingInImageAreas} inside image areas`)
    }
  }
  return `${lines.join('\n')}\n`
}
