// Prompt 161 (spec 10B, FP-6) - legend + methods text, generated ONLY from stored facts. A legend statement is written per panel and panels sharing a
// statement are grouped (`P1-P4: ...`). The methods clauses were checked against the code in the Prompt 161 audit (REPORT_161_ONWARDS.md):
//   - display settings are applied to WHOLE images (main tone-maps the full image through one LUT, the crop is cut from that picture afterwards);
//   - crops are NOT taken without resampling: every crop is scaled to its cell with bilinear smoothing (user decision 2026-12-05: say so, list the scale).
// A clause is emitted only when it is true for every panel. Pure.

import { statisticsLegendSentence } from '../quantStats'
import { clippedFractions, formatDisplayNumber } from '../displayModel'
import { replacementDateText } from '../replaceRecord'
import { lossySourceText, saturationCannotText, type SourceKindInput } from '../sourceKind'
import type { PassportImageFacts } from './buildPassport'
import type { PassportJson, PassportPanel } from './passportTypes'
import { legendClippingLine } from '../detectorClipping'
import { sampleKeyLegendLine } from '../sampleKey'

interface Statement {
  key: string
  text: (count: number) => string
}

// Prompt 238 (IR-3 / IR-13): the stored facts the source-kind rules read, the same on the export path and the read-only stored-facts path.
export function sourceKindInputOf(panel: PassportPanel): SourceKindInput {
  const pf = panel.image.pixelFormat
  return { mimeType: panel.image.mimeType, originalFileName: panel.image.originalFileName, pixelFormat: pf === 'uchar' || pf === 'ushort' || pf === 'float' ? pf : null, hasAcquisition: panel.acquisition !== null }
}

// Prompt 230 (spec 10D AI-11, DEFAULT): the words for a part the read-only stored-facts path cannot know (it needs pixels or a missing cache). Never written by an export.
export const NOT_AVAILABLE_TEXT = 'not available without opening the figure in BlotStudio'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// The calendar date of an acquired_at string AS STORED (no time-zone conversion: the text's own date is the instrument's).
export function storedDateText(acquiredAt: string | null): string | null {
  if (!acquiredAt) return null
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(acquiredAt.trim())
  if (!m) return null
  const month = Number(m[2])
  if (month < 1 || month > 12) return null
  return `${Number(m[3])} ${MONTHS[month - 1]} ${m[1]}`
}

const withCommas = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',')

function percentText(fraction: number): string {
  const percent = fraction * 100
  if (percent > 0 && percent < 0.0005) return '<0.001'
  return percent < 0.01 ? percent.toFixed(3) : percent < 1 ? percent.toFixed(2) : percent.toFixed(1)
}

// "P1-P4, P6"
export function panelListText(numbers: number[]): string {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b)
  const parts: string[] = []
  for (let i = 0; i < sorted.length; i++) {
    let j = i
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++
    parts.push(j === i ? `P${sorted[i]}` : j === i + 1 ? `P${sorted[i]}, P${sorted[j]}` : `P${sorted[i]}-P${sorted[j]}`)
    i = j
  }
  return parts.join(', ')
}

function statementsFor(panel: PassportPanel, image: PassportImageFacts | undefined): Statement[] {
  const out: Statement[] = []
  // 1. what it was cut from
  const depth = panel.image.bitDepth
  const acq = panel.acquisition
  const instrument = acq ? [acq.vendor, acq.model].filter((s): s is string => !!s && s.trim() !== '').join(' ') : ''
  const date = acq ? storedDateText(acq.acquiredAt) : null
  const detail = [instrument, date].filter((s): s is string => !!s).join(', ')
  const noun = acq ? 'scan' : 'image'
  out.push({
    key: `src|${depth}|${noun}|${detail}`,
    text: (n) => {
      const words = depth ? `${depth} ${noun}` : noun
      const article = n === 1 ? (/^[8aeiou]/i.test(words) ? 'an ' : 'a ') : ''
      return `cropped from ${article}${words}${n === 1 ? '' : 's'}${detail ? ` (${detail})` : ''}`
    }
  })
  const missing = image?.missingFacts
  // 2. display window / gamma (applied to the whole image)
  const d = panel.display
  const fmt = image?.format ?? 'uchar'
  const num = (v: number): string => formatDisplayNumber(v, fmt)
  const bits = fmt === 'uchar' ? '8-bit' : fmt === 'ushort' ? '16-bit' : 'float'
  const stats = image?.stats ?? null
  if (missing?.display) {
    out.push({ key: 'na|display', text: () => `display window ${NOT_AVAILABLE_TEXT}` })
  } else if (d.gamma !== 1) {
    const g = d.gamma.toFixed(2)
    out.push({ key: `gamma|${g}`, text: () => `display gamma ${g} (output = input^(1/${g})), applied to the whole image` })
  } else {
    const fullRange = stats !== null && d.min === stats.dataMin && d.max === stats.dataMax
    let text = fullRange ? 'displayed linearly over the full data range' : `displayed linearly over ${num(d.min)}–${num(d.max)}${image && image.nominalMax !== null ? ` of 0–${num(image.nominalMax)}` : ''} (${bits})`
    if (stats && !fullRange) {
      const { below, above } = clippedFractions(stats.histBins, stats.histLo, stats.histHi, d.min, d.max, stats.nPixels)
      const parts: string[] = []
      if (below > 0) parts.push(`${percentText(below)}% of pixels shown as black`)
      if (above > 0) parts.push(`${percentText(above)}% of pixels shown as white`)
      if (parts.length > 0) text += `; ${parts.join(', ')}`
    }
    out.push({ key: `lin|${text}`, text: () => text })
  }
  if (d.inverted && !missing?.display) out.push({ key: 'inv', text: () => 'displayed inverted' })
  // 3. detector saturation (only when the file / instrument states the maximum and the statistics counted it)
  const sat = panel.saturation
  // Prompt 238 (IR-3): a non-raw 8-bit or lossy source cannot show saturation: say so instead of any `no saturated pixels` claim (decided from stored facts alone)
  const cannot = saturationCannotText(sourceKindInputOf(panel))
  if (cannot) out.push({ key: `satna|${cannot}`, text: () => cannot.charAt(0).toLowerCase() + cannot.slice(1, -1) })
  else if (missing?.saturation) out.push({ key: 'na|sat', text: () => `detector saturation ${NOT_AVAILABLE_TEXT}` })
  else if (sat.wholeImage !== null && sat.value !== null) {
    if (sat.wholeImage.count === 0) out.push({ key: 'sat0', text: () => 'no saturated pixels' })
    else {
      const c = sat.wholeImage.count
      const t = `${withCommas(c)} ${c === 1 ? 'pixel' : 'pixels'} (${percentText(sat.wholeImage.fraction)}%) at the detector maximum (${num(sat.value)})`
      out.push({ key: `sat|${t}`, text: () => t })
    }
  }
  // Prompt 238 (IR-13): the lossy / palette / drawing line (the legend puts the panel list in front: `P3: ...; the source is a JPEG (lossy compression); use caution when quantifying.`)
  const lossy = lossySourceText(panel.image)
  if (lossy) out.push({ key: `lossy|${lossy}`, text: () => lossy.slice(0, -1) })
  // 4. geometry and colour
  if (panel.orientation.code !== 0) out.push({ key: `orient|${panel.orientation.words}`, text: () => `image ${panel.orientation.words}` })
  const angle = panel.crop.derived?.angleDeg ?? 0
  if (Math.abs(angle) >= 0.05) {
    const a = `${Math.abs(angle).toFixed(1)}° ${angle > 0 ? 'clockwise' : 'counter-clockwise'}`
    out.push({ key: `angle|${a}`, text: () => `crop rotated ${a}` })
  }
  // 5. RI-1 (rev 261, Prompt 162): one statement per replacement record, oldest first (`source file replaced on <date>; crop positions kept.`)
  for (const r of panel.replacements ?? []) {
    const t = `source file replaced on ${replacementDateText(r.replacedAt) ?? r.replacedAt}; crop positions ${r.positions}`
    out.push({ key: `repl|${t}`, text: () => t })
  }
  if (missing?.colour) out.push({ key: 'na|colour', text: () => `greyscale or colour ${NOT_AVAILABLE_TEXT}` })
  else if (panel.renderedAs === 'colour') out.push({ key: 'colour', text: () => 'shown in colour (RGB source)' })
  if (!panel.rendered) out.push({ key: 'blank', text: () => 'could not be rendered and is blank in the figure' })
  return out
}

export function buildLegend(json: PassportJson, images: Map<string, PassportImageFacts>): { legendText: string; methodsText: string } {
  const panels = json.panels
  const lines: string[] = []
  if (panels.length === 0) lines.push('This figure contains no image crops.')
  else {
    // statement key -> its panels (and the statement), in first-seen order
    const byKey = new Map<string, { st: Statement; panels: number[]; order: number }>()
    let order = 0
    panels.forEach((p, i) => {
      for (const st of statementsFor(p, images.get(p.image.id))) {
        const entry = byKey.get(st.key) ?? { st, panels: [], order: order++ }
        entry.panels.push(i + 1)
        byKey.set(st.key, entry)
      }
    })
    // statements with the SAME panel set share one line
    const lineMap = new Map<string, { panels: number[]; parts: string[]; first: number; order: number }>()
    for (const { st, panels: nums, order: o } of [...byKey.values()].sort((a, b) => a.order - b.order)) {
      const key = nums.join(',')
      const line = lineMap.get(key) ?? { panels: nums, parts: [], first: Math.min(...nums), order: o }
      line.parts.push(st.text(nums.length))
      lineMap.set(key, line)
    }
    for (const line of [...lineMap.values()].sort((a, b) => a.first - b.first || a.order - b.order)) lines.push(`${panelListText(line.panels)}: ${line.parts.join('; ')}.`)
    // Prompt 301 (DC-5): one disclosure line per panel whose crop holds pixels clipped at the detector (counted at export at full resolution)
    for (const p of panels) if (p.detectorClipping && p.detectorClipping.pixelsInCrop > 0) lines.push(legendClippingLine(p.panel, p.detectorClipping.pixelsInCrop))
    // Prompt 305 (RS-5): one sentence per distinct statistics of the figure's images (e.g. `Bars show mean ± SD of n = 3 replicates; Welch's t-test.`)
    const sentences = new Set<string>()
    for (const p of panels) {
      const facts = images.get(p.image.id)?.statistics
      const sentence = facts ? statisticsLegendSentence(facts.record, facts.errorBars) : null
      if (sentence) sentences.add(sentence)
    }
    for (const sentence of sentences) lines.push(sentence)
    const provided = json.sources.filter((s) => s.status !== 'missing').length
    const missing = json.sources.length - provided
    if (json.sources.length > 0) {
      if (missing === 0) lines.push('Uncropped source images are provided.')
      else if (provided > 0) lines.push(`Uncropped source images are provided, except ${missing} missing from the library.`)
      else lines.push('Uncropped source images could not be provided (missing from the library).')
    }
  }
  // Spec Rev 338 FE-6 (Prompt 309): the figure's sample key, `Samples: 1, Control; 2, LPS 30 min.` (also for a figure without crops)
  const samples = sampleKeyLegendLine(json.figure.sampleKey)
  if (samples) lines.push(samples)
  const methods: string[] = [`Figures were assembled in ${json.app.name} ${json.app.version}.`]
  if (panels.length > 0) {
    methods.push('Display settings (black / white points, gamma, inversion) were applied to whole images.')
    const anyRotation = panels.some((p) => Math.abs(p.crop.derived?.angleDeg ?? 0) >= 0.05 || p.orientation.code !== 0)
    methods.push(`Crops were scaled to fit the figure with smooth (bilinear) interpolation${anyRotation ? ' and rotated where shown' : ''}; the scale of each panel is listed in the Figure Passport.`)
    methods.push('Source files are identified by SHA-256 in the Figure Passport.')
  }
  return { legendText: lines.join('\n'), methodsText: methods.join(' ') }
}
