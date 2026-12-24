// §10.6.2 - the ONE pure layout of the floating `chart` shape: axis, nice ticks, bar rectangles and label positions from numbers +
// style + a text measurer. The on-screen canvas, the SVG export, the PNG export and Copy-as-image all draw THIS result, so the four
// agree; text and lines are returned as primitives (never rasterised here) so the SVG stays vector. No DOM / Electron imports.

export interface ChartLayoutBar {
  label: string
  value: number | null
  colour: string
  // Centre of the bar as a fraction of the aligned plot width (lane alignment); null / undefined = evenly spaced.
  laneU?: number | null
}

export interface ChartLayoutInput {
  // The chart's own box, in its local unrotated frame (origin top-left).
  width: number
  height: number
  bars: ChartLayoutBar[]
  yTitle: string
  fontSize: number
  textColour: string
  lineColour: string
  lineThickness: number
  barWidthPct: number
  valueLabels: boolean
  yMin?: number
  yMax?: number
  startAtZero: boolean
  // Lane alignment: the plot area is this wide (the aligned crop cell's width in panel px); bars sit at laneU * plotWidth. null = off.
  lanePlotWidth?: number | null
  // §8.9.15 - draw bars, axes and tick numbers only: no y title, no x labels (they are separate cells of the figure).
  textInCells?: boolean
  measure: (text: string, fontSize: number) => number
  // Prompt 305 (spec Rev 338 RS-4): `Show: Groups` - when set, `bars` is ignored: one bar per group (the mean), an error bar (SD or SEM), every replicate as a dot,
  // and significance brackets in the top margin (stacked, lowest first, never overlapping). Lane alignment does not apply.
  groups?: ChartLayoutGroups
}

export interface ChartLayoutGroups {
  groups: Array<{ label: string; mean: number | null; error: number | null; values: number[]; colour: string }>
  brackets: Array<{ from: number; to: number; level: number; label: string }>
}

export interface ChartDot {
  x: number
  y: number
  r: number
}

export interface ChartLine {
  x1: number
  y1: number
  x2: number
  y2: number
  role: 'axis' | 'tick' | 'xtick' | 'zero' | 'error' | 'bracket'
}

export interface ChartText {
  text: string
  x: number
  y: number // baseline
  anchor: 'start' | 'middle' | 'end'
  rotate: number // degrees about (x, y); 0 for horizontal text
  role: 'tick' | 'xlabel' | 'title' | 'value' | 'stars'
}

export interface ChartRect {
  x: number
  y: number
  width: number
  height: number
  colour: string
  index: number
  clipped: boolean
}

export interface ChartLayout {
  plot: { x: number; y: number; width: number; height: number }
  scale: { min: number; max: number; ticks: number[] }
  lines: ChartLine[]
  texts: ChartText[]
  bars: ChartRect[]
  // x of the vertical axis (== plot.x) and y of the value zero (null when zero is outside the scale).
  zeroY: number | null
  // Prompt 305 (RS-4): the replicate dots of `Show: Groups` (empty otherwise)
  dots: ChartDot[]
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Nice scale

function niceStepsAround(rawStep: number): number[] {
  const exp = Math.floor(Math.log10(rawStep))
  const out: number[] = []
  for (let e = exp - 2; e <= exp + 2; e += 1) for (const m of [1, 2, 5]) out.push(m * 10 ** e)
  return out
}

function roundTo(value: number, step: number): number {
  const digits = Math.max(0, 12 - Math.floor(Math.log10(Math.abs(step) || 1)))
  return Number(value.toFixed(Math.min(15, Math.max(0, digits))))
}

function cleanZero(v: number): number {
  return Object.is(v, -0) || Math.abs(v) < 1e-12 ? 0 : v
}

export interface NiceScale {
  min: number
  max: number
  step: number
  ticks: number[]
}

// 1 / 2 / 5 x 10^k steps, 4-6 ticks (nearest 5 wins), the range grown to whole steps. With `fixedMin` / `fixedMax` those ends are used
// exactly (ticks only at whole steps inside them). `includeZero` forces 0 into the automatic range (all-positive and all-negative
// charts then hang from the zero line).
export function niceScale(dataMin: number, dataMax: number, options: { fixedMin?: number; fixedMax?: number; includeZero: boolean }): NiceScale {
  let lo = Number.isFinite(dataMin) ? dataMin : 0
  let hi = Number.isFinite(dataMax) ? dataMax : 1
  if (options.includeZero) {
    lo = Math.min(lo, 0)
    hi = Math.max(hi, 0)
  }
  const fixedMin = options.fixedMin !== undefined && Number.isFinite(options.fixedMin) ? options.fixedMin : undefined
  const fixedMax = options.fixedMax !== undefined && Number.isFinite(options.fixedMax) ? options.fixedMax : undefined
  if (fixedMin !== undefined) lo = fixedMin
  if (fixedMax !== undefined) hi = fixedMax
  if (fixedMin !== undefined && fixedMax !== undefined && fixedMin >= fixedMax) {
    // An impossible pair is ignored: the scale is the automatic one.
    return niceScale(dataMin, dataMax, { includeZero: options.includeZero })
  }
  if (hi - lo < 1e-12) {
    // equal values (or a single value) and no zero requested: open the range around it.
    if (options.includeZero && lo === 0 && fixedMin === undefined) {
      // nothing but zeros: a range above zero (the bars would all be empty anyway)
      if (fixedMax === undefined) hi = 1
    } else {
      const pad = Math.abs(lo) > 0 ? Math.abs(lo) * 0.1 : 1
      if (fixedMin === undefined) lo -= pad
      if (fixedMax === undefined) hi += pad
    }
    if (hi - lo < 1e-12) hi = lo + 1
  }
  if (fixedMin !== undefined && fixedMax === undefined && hi <= lo) hi = lo + Math.max(1, Math.abs(lo) * 0.1)
  if (fixedMax !== undefined && fixedMin === undefined && lo >= hi) lo = hi - Math.max(1, Math.abs(hi) * 0.1)

  const span = hi - lo
  let best: { step: number; n: number; niceLo: number; niceHi: number } | null = null
  for (const step of niceStepsAround(span / 5)) {
    const niceLo = fixedMin !== undefined ? lo : Math.floor(lo / step + 1e-9) * step
    const niceHi = fixedMax !== undefined ? hi : Math.ceil(hi / step - 1e-9) * step
    const first = Math.ceil(niceLo / step - 1e-9)
    const last = Math.floor(niceHi / step + 1e-9)
    const n = last - first + 1
    if (n < 2) continue
    const inRange = n >= 4 && n <= 6
    const score = Math.abs(n - 5) + (inRange ? 0 : 100)
    const bestScore = best ? Math.abs(best.n - 5) + (best.n >= 4 && best.n <= 6 ? 0 : 100) : Infinity
    // On a tie prefer the step that wastes least room (the smaller grown range), then the smaller n.
    const waste = niceHi - niceLo
    const bestWaste = best ? best.niceHi - best.niceLo : Infinity
    if (score < bestScore || (score === bestScore && waste < bestWaste)) best = { step, n, niceLo, niceHi }
  }
  if (!best) {
    const step = span
    return { min: lo, max: hi, step, ticks: [lo, hi] }
  }
  const ticks: number[] = []
  const first = Math.ceil(best.niceLo / best.step - 1e-9)
  const last = Math.floor(best.niceHi / best.step + 1e-9)
  for (let i = first; i <= last; i += 1) ticks.push(cleanZero(roundTo(i * best.step, best.step)))
  return { min: cleanZero(roundTo(best.niceLo, best.step)), max: cleanZero(roundTo(best.niceHi, best.step)), step: best.step, ticks }
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Number formatting

const SCI_HIGH = 1e5
const SCI_LOW = 1e-3

function trimMantissa(m: number): string {
  return String(Number(m.toPrecision(6)))
}

// `1e6` / `2.5e6` / `5e-4` style.
function scientific(v: number): string {
  if (v === 0) return '0'
  const exp = Math.floor(Math.log10(Math.abs(v)) + 1e-12)
  const mant = v / 10 ** exp
  return `${trimMantissa(mant)}e${exp}`
}

export function isScientificAxis(ticks: readonly number[]): boolean {
  const maxAbs = Math.max(0, ...ticks.map((t) => Math.abs(t)))
  const minNonZero = Math.min(Infinity, ...ticks.filter((t) => t !== 0).map((t) => Math.abs(t)))
  return maxAbs >= SCI_HIGH || (Number.isFinite(minNonZero) && minNonZero < SCI_LOW)
}

// The fewest decimals that keep the ticks distinct (decided by the tick STEP, so every label of one axis has the same count).
export function tickDecimals(step: number): number {
  if (!(step > 0) || !Number.isFinite(step)) return 0
  const exp = Math.floor(Math.log10(step) + 1e-9)
  return Math.max(0, -exp)
}

export function formatTicks(ticks: readonly number[], step: number): string[] {
  if (isScientificAxis(ticks)) return ticks.map((t) => scientific(t))
  const d = tickDecimals(step)
  return ticks.map((t) => (t === 0 ? '0' : t.toFixed(d)))
}

// A bar's value label: three significant digits, scientific when the axis is.
export function formatValueLabel(value: number, scientificAxis: boolean): string {
  if (!Number.isFinite(value)) return ''
  if (value === 0) return '0'
  if (scientificAxis || Math.abs(value) >= SCI_HIGH || Math.abs(value) < SCI_LOW) return scientific(Number(value.toPrecision(3)))
  return String(Number(value.toPrecision(3)))
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Layout

const TICK_LENGTH = 4
const GAP = 3
// Prompt 185 (CHT-1): one short tick on the x axis at each bar's centre, the label just under it. The label's baseline is the tick, a small gap and the
// height of a digit (CAP_HEIGHT x font size) below the axis; the bottom margin also keeps room for descenders. One geometry for the editor, SVG, PNG, TIFF.
export const X_TICK_LENGTH = 3
export const X_LABEL_GAP = 2
const CAP_HEIGHT = 0.72
export function xLabelBaselineOffset(fontSize: number): number {
  return X_TICK_LENGTH + X_LABEL_GAP + fontSize * CAP_HEIGHT
}

// A chart's natural size for `barCount` bars: the size a freshly-sent chart takes ("sized to the plot").
export function defaultChartSize(barCount: number, fontSize: number): { width: number; height: number } {
  const perBar = Math.max(14, fontSize * 1.6)
  return { width: Math.round(Math.min(420, Math.max(150, 70 + fontSize * 2 + perBar * Math.max(1, barCount)))), height: Math.round(Math.max(110, fontSize * 10)) }
}

function fitTitle(title: string, maxWidth: number, fontSize: number, measure: ChartLayoutInput['measure']): string {
  if (measure(title, fontSize) <= maxWidth) return title
  let text = title
  while (text.length > 1 && measure(`${text}…`, fontSize) > maxWidth) text = text.slice(0, -1)
  return text.length > 1 ? `${text}…` : ''
}

// Prompt 193 (CHT-1 follow-up): the y axis title WRAPS onto up to three lines (at spaces and after hyphens) instead of being cut to `Background-subtracted ...`; only a title that still does not fit
// in three lines ends in an ellipsis. The editor, SVG, PNG and TIFF all draw the lines this returns, so they match.
export const CHART_TITLE_MAX_LINES = 3
export function wrapChartTitle(title: string, maxWidth: number, fontSize: number, measure: ChartLayoutInput['measure'], maxLines = CHART_TITLE_MAX_LINES): string[] {
  if (!title) return []
  if (measure(title, fontSize) <= maxWidth) return [title]
  const tokens: Array<{ text: string; space: boolean }> = []
  for (const m of title.matchAll(/(\S+?)(-(?=\S)|(?=\s)|$)(\s*)/g)) tokens.push({ text: m[1] + m[2], space: m[3].length > 0 })
  const lines: string[] = []
  let current = ''
  let pendingSpace = false
  for (const t of tokens) {
    const candidate = current ? current + (pendingSpace ? ' ' : '') + t.text : t.text
    if (!current || measure(candidate, fontSize) <= maxWidth) {
      current = candidate
    } else {
      lines.push(current)
      current = t.text
    }
    pendingSpace = t.space
  }
  if (current) lines.push(current)
  // a line that is still too wide (one very long word) or more lines than allowed: the last allowed line is cut with an ellipsis, so the reader can tell
  const kept = lines.slice(0, maxLines)
  if (lines.length > maxLines) kept[maxLines - 1] = `${kept[maxLines - 1]} ${lines.slice(maxLines).join(' ')}`
  return kept.map((line) => fitTitle(line, maxWidth, fontSize, measure)).filter((line) => line !== '')
}

// The chart-box margins the layout uses (left = y axis gutter, right = pad) - the Save as new figure grid is built from these so the x-label cells
// line up under the bars.
export const CHART_RIGHT_MARGIN = 6

export function layoutChart(input: ChartLayoutInput): ChartLayout {
  if (input.groups) return layoutGroupChart(input, input.groups)
  const { fontSize, measure } = input
  const values = input.bars.map((b) => b.value).filter((v): v is number => v !== null && Number.isFinite(v))
  const dataMin = values.length > 0 ? Math.min(...values) : 0
  const dataMax = values.length > 0 ? Math.max(...values) : 1
  const scale = niceScale(dataMin, dataMax, { fixedMin: input.yMin, fixedMax: input.yMax, includeZero: input.startAtZero })
  const tickLabels = formatTicks(scale.ticks, scale.step)
  const scientificAxis = isScientificAxis(scale.ticks)
  const maxTickWidth = Math.max(0, ...tickLabels.map((t) => measure(t, fontSize)))
  const top = Math.max(4, fontSize * 0.6) + (input.valueLabels ? fontSize * 1.3 : 0)
  // textInCells: the x axis sits ON the bottom border of the plot cell (the chart box's bottom edge), the y axis on its left border (plot.x = the gutter cell's right edge).
  const bottom = input.textInCells ? 0 : xLabelBaselineOffset(fontSize) + fontSize * 0.3 + 2
  const right = CHART_RIGHT_MARGIN
  // the title's lines (it is as long as the plot is tall); each line takes one line height of the left gutter
  const titleLines = input.textInCells ? [] : wrapChartTitle(input.yTitle, Math.max(8, input.height - top - bottom), fontSize, measure)
  const titleHeight = titleLines.length > 0 ? fontSize * 1.2 * titleLines.length : input.textInCells ? 0 : fontSize * 1.2

  const left = (input.textInCells ? 0 : titleHeight + GAP) + maxTickWidth + GAP + TICK_LENGTH
  const aligned = input.lanePlotWidth != null && input.lanePlotWidth > 0
  const plotWidth = aligned ? (input.lanePlotWidth as number) : Math.max(8, input.width - left - right)
  const plot = { x: left, y: top, width: plotWidth, height: Math.max(8, input.height - top - bottom) }

  const span = scale.max - scale.min || 1
  const yOf = (v: number): number => plot.y + plot.height - ((Math.min(scale.max, Math.max(scale.min, v)) - scale.min) / span) * plot.height
  const baseValue = scale.min > 0 ? scale.min : scale.max < 0 ? scale.max : 0
  const baseY = yOf(baseValue)
  const zeroInside = scale.min <= 0 && scale.max >= 0
  const zeroY = zeroInside ? yOf(0) : null

  const lines: ChartLine[] = []
  const texts: ChartText[] = []
  lines.push({ x1: plot.x, y1: plot.y, x2: plot.x, y2: plot.y + plot.height, role: 'axis' })
  scale.ticks.forEach((t, i) => {
    const y = yOf(t)
    lines.push({ x1: plot.x - TICK_LENGTH, y1: y, x2: plot.x, y2: y, role: 'tick' })
    texts.push({ text: tickLabels[i], x: plot.x - TICK_LENGTH - GAP, y: y + fontSize * 0.35, anchor: 'end', rotate: 0, role: 'tick' })
  })
  if (zeroY !== null) lines.push({ x1: plot.x, y1: zeroY, x2: plot.x + plot.width, y2: zeroY, role: 'zero' })
  else lines.push({ x1: plot.x, y1: plot.y + plot.height, x2: plot.x + plot.width, y2: plot.y + plot.height, role: 'zero' })

  // (the lines are as long as the plot is tall, so `plot.height` is what they were wrapped to: the plot height does not depend on the gutter)
  titleLines.forEach((line, i) => texts.push({ text: line, x: fontSize * 0.96 + i * fontSize * 1.2, y: plot.y + plot.height / 2, anchor: 'middle', rotate: -90, role: 'title' }))

  // Bar centres: evenly spaced, or at the projected lane positions.
  const n = input.bars.length
  let centres: number[]
  let pitch: number
  if (aligned) {
    centres = input.bars.map((b, i) => {
      const u = b.laneU
      if (u === null || u === undefined || !Number.isFinite(u)) return plot.x + ((i + 0.5) / Math.max(1, n)) * plot.width
      return plot.x + Math.min(1, Math.max(0, u)) * plot.width
    })
    const sorted = [...centres].sort((a, b) => a - b)
    let minGap = Infinity
    for (let i = 1; i < sorted.length; i += 1) {
      const gap = sorted[i] - sorted[i - 1]
      if (gap > 1e-6) minGap = Math.min(minGap, gap)
    }
    pitch = Number.isFinite(minGap) ? minGap : plot.width
  } else {
    pitch = plot.width / Math.max(1, n)
    centres = input.bars.map((_, i) => plot.x + pitch * (i + 0.5))
  }
  const barWidth = Math.max(1, (pitch * input.barWidthPct) / 100)

  // The x axis the ticks hang from is the bottom edge of the plot. With zero inside the scale the 'zero' line is mid-plot, so a bottom axis line is added.
  const bottomY = plot.y + plot.height
  if (!input.textInCells && zeroY !== null && Math.abs(zeroY - bottomY) > 1e-6) lines.push({ x1: plot.x, y1: bottomY, x2: plot.x + plot.width, y2: bottomY, role: 'axis' })

  const bars: ChartRect[] = []
  input.bars.forEach((b, i) => {
    const cx = centres[i]
    if (!input.textInCells) {
      lines.push({ x1: cx, y1: bottomY, x2: cx, y2: bottomY + X_TICK_LENGTH, role: 'xtick' })
      texts.push({ text: b.label, x: cx, y: bottomY + xLabelBaselineOffset(fontSize), anchor: 'middle', rotate: 0, role: 'xlabel' })
    }
    if (b.value === null || !Number.isFinite(b.value)) return
    const valueY = yOf(b.value)
    const top2 = Math.min(baseY, valueY)
    const height = Math.abs(baseY - valueY)
    const clipped = b.value > scale.max || b.value < scale.min
    bars.push({ x: cx - barWidth / 2, y: top2, width: barWidth, height, colour: b.colour, index: i, clipped })
    if (input.valueLabels) {
      const text = formatValueLabel(b.value, scientificAxis)
      if (text) {
        const negative = b.value < baseValue
        texts.push({ text, x: cx, y: negative ? valueY + fontSize * 1.05 : valueY - 3, anchor: 'middle', rotate: 0, role: 'value' })
      }
    }
  })

  return { plot, scale: { min: scale.min, max: scale.max, ticks: scale.ticks }, lines, texts, bars, zeroY, dots: [] }
}

// Prompt 305 (RS-4): `Show: Groups`. The same axes, ticks, title and x labels as the bar layout (the group names under the bars); the scale also holds every
// replicate dot and the top of every error bar; the brackets sit above the plot in their own rows of the top margin, so they never cover a bar or a dot.
export const BRACKET_ROW = (fontSize: number): number => fontSize * 1.35 + 4
function layoutGroupChart(input: ChartLayoutInput, g: ChartLayoutGroups): ChartLayout {
  const { fontSize, measure } = input
  const values: number[] = []
  for (const group of g.groups) {
    if (group.mean !== null && Number.isFinite(group.mean)) {
      values.push(group.mean)
      if (group.error !== null && Number.isFinite(group.error)) values.push(group.mean + group.error, group.mean - group.error)
    }
    for (const v of group.values) if (Number.isFinite(v)) values.push(v)
  }
  const dataMin = values.length > 0 ? Math.min(...values) : 0
  const dataMax = values.length > 0 ? Math.max(...values) : 1
  const scale = niceScale(dataMin, dataMax, { fixedMin: input.yMin, fixedMax: input.yMax, includeZero: input.startAtZero })
  const tickLabels = formatTicks(scale.ticks, scale.step)
  const maxTickWidth = Math.max(0, ...tickLabels.map((t) => measure(t, fontSize)))
  const levels = g.brackets.length > 0 ? Math.max(...g.brackets.map((b) => b.level)) + 1 : 0
  const top = Math.max(4, fontSize * 0.6) + levels * BRACKET_ROW(fontSize)
  // group names that do not fit under their bar are turned 45 degrees (never cut off); the bottom margin then holds the longest one
  const roughPitch = Math.max(8, input.width - fontSize * 4) / Math.max(1, g.groups.length)
  const labelWidths = g.groups.map((group) => measure(group.label, fontSize))
  const turned = !input.textInCells && labelWidths.some((w) => w > roughPitch - 4)
  const bottom = input.textInCells ? 0 : turned ? X_TICK_LENGTH + X_LABEL_GAP + Math.max(...labelWidths) * Math.SQRT1_2 + fontSize * 0.9 : xLabelBaselineOffset(fontSize) + fontSize * 0.3 + 2
  const titleLines = input.textInCells ? [] : wrapChartTitle(input.yTitle, Math.max(8, input.height - top - bottom), fontSize, measure)
  const titleHeight = titleLines.length > 0 ? fontSize * 1.2 * titleLines.length : input.textInCells ? 0 : fontSize * 1.2
  const left = (input.textInCells ? 0 : titleHeight + GAP) + maxTickWidth + GAP + TICK_LENGTH
  const plot = { x: left, y: top, width: Math.max(8, input.width - left - CHART_RIGHT_MARGIN), height: Math.max(8, input.height - top - bottom) }
  const span = scale.max - scale.min || 1
  const yOf = (v: number): number => plot.y + plot.height - ((Math.min(scale.max, Math.max(scale.min, v)) - scale.min) / span) * plot.height
  const baseValue = scale.min > 0 ? scale.min : scale.max < 0 ? scale.max : 0
  const baseY = yOf(baseValue)
  const zeroY = scale.min <= 0 && scale.max >= 0 ? yOf(0) : null
  const lines: ChartLine[] = []
  const texts: ChartText[] = []
  lines.push({ x1: plot.x, y1: plot.y, x2: plot.x, y2: plot.y + plot.height, role: 'axis' })
  scale.ticks.forEach((t, i) => {
    const y = yOf(t)
    lines.push({ x1: plot.x - TICK_LENGTH, y1: y, x2: plot.x, y2: y, role: 'tick' })
    texts.push({ text: tickLabels[i], x: plot.x - TICK_LENGTH - GAP, y: y + fontSize * 0.35, anchor: 'end', rotate: 0, role: 'tick' })
  })
  const bottomY = plot.y + plot.height
  if (zeroY !== null) lines.push({ x1: plot.x, y1: zeroY, x2: plot.x + plot.width, y2: zeroY, role: 'zero' })
  else lines.push({ x1: plot.x, y1: bottomY, x2: plot.x + plot.width, y2: bottomY, role: 'zero' })
  if (!input.textInCells && zeroY !== null && Math.abs(zeroY - bottomY) > 1e-6) lines.push({ x1: plot.x, y1: bottomY, x2: plot.x + plot.width, y2: bottomY, role: 'axis' })
  titleLines.forEach((line, i) => texts.push({ text: line, x: fontSize * 0.96 + i * fontSize * 1.2, y: plot.y + plot.height / 2, anchor: 'middle', rotate: -90, role: 'title' }))

  const n = g.groups.length
  const pitch = plot.width / Math.max(1, n)
  const centres = g.groups.map((_, i) => plot.x + pitch * (i + 0.5))
  const barWidth = Math.max(1, (pitch * input.barWidthPct) / 100)
  const cap = Math.max(2, barWidth * 0.25)
  const r = Math.max(1.5, fontSize * 0.2)
  const bars: ChartRect[] = []
  const dots: ChartDot[] = []
  g.groups.forEach((group, i) => {
    const cx = centres[i]
    if (!input.textInCells) {
      lines.push({ x1: cx, y1: bottomY, x2: cx, y2: bottomY + X_TICK_LENGTH, role: 'xtick' })
      if (turned) texts.push({ text: group.label, x: cx + fontSize * 0.35, y: bottomY + X_TICK_LENGTH + X_LABEL_GAP + fontSize * 0.5, anchor: 'end', rotate: -45, role: 'xlabel' })
      else texts.push({ text: group.label, x: cx, y: bottomY + xLabelBaselineOffset(fontSize), anchor: 'middle', rotate: 0, role: 'xlabel' })
    }
    if (group.mean !== null && Number.isFinite(group.mean)) {
      const valueY = yOf(group.mean)
      bars.push({ x: cx - barWidth / 2, y: Math.min(baseY, valueY), width: barWidth, height: Math.abs(baseY - valueY), colour: group.colour, index: i, clipped: group.mean > scale.max || group.mean < scale.min })
      if (group.error !== null && Number.isFinite(group.error) && group.error > 0) {
        const hi = yOf(group.mean + group.error)
        const lo = yOf(group.mean - group.error)
        lines.push({ x1: cx, y1: hi, x2: cx, y2: lo, role: 'error' })
        lines.push({ x1: cx - cap, y1: hi, x2: cx + cap, y2: hi, role: 'error' })
        lines.push({ x1: cx - cap, y1: lo, x2: cx + cap, y2: lo, role: 'error' })
      }
    }
    // the replicate dots, spread across the bar's middle (one column when they fit, deterministic)
    const k = group.values.length
    const spread = Math.min(barWidth * 0.7, (k - 1) * r * 2.4)
    group.values.forEach((v, j) => {
      if (!Number.isFinite(v)) return
      dots.push({ x: k > 1 ? cx - spread / 2 + (spread * j) / (k - 1) : cx, y: yOf(v), r })
    })
  })
  // brackets: level 0 just above the plot, higher levels above it
  for (const b of g.brackets) {
    if (b.from < 0 || b.to >= n || b.from === b.to) continue
    const y = plot.y - 3 - b.level * BRACKET_ROW(fontSize)
    const x1 = centres[b.from]
    const x2 = centres[b.to]
    const drop = Math.min(4, fontSize * 0.3)
    lines.push({ x1, y1: y, x2, y2: y, role: 'bracket' })
    lines.push({ x1, y1: y, x2: x1, y2: y + drop, role: 'bracket' })
    lines.push({ x1: x2, y1: y, x2, y2: y + drop, role: 'bracket' })
    texts.push({ text: b.label, x: (x1 + x2) / 2, y: y - 2, anchor: 'middle', rotate: 0, role: 'stars' })
  }
  return { plot, scale: { min: scale.min, max: scale.max, ticks: scale.ticks }, lines, texts, bars, zeroY, dots }
}
