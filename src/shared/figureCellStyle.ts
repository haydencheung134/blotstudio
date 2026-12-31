// §4.1 — figure_cells.style_json's exact shape, parsed once here rather than every call site
// doing its own ad-hoc `JSON.parse(cell.style_json) as {...}` with a different inline shape each
// time (which is what the crop-only code did before this prompt).

// §10.1's VerticalAlign (figureLayout.ts) is the exact same type as this shape's own field —
// imported/re-exported from there rather than redeclared here, so there's one definition, not two
// structurally-identical unions.
import { verticalOffsetFor, type CellPixelRect, type VerticalAlign } from './figureLayout'
import { clampAngle, normalizeAllowOverlap, normalizeAngleAnchor, type AngleAnchor } from './angleAnchor'
export type { VerticalAlign }
// §8.4.2's resolveMwLabelStyle needs both row shapes — figurePanelTypes.ts imports nothing from
// this file (or from figureLayout.ts), so this is a one-directional import, no circularity risk.
import type { FigureCellRow, FigurePanelRow } from './figurePanelTypes'
import { mwUnitPositionOf, type MwLabelLayoutInput } from './mwUnitLayout'
// §10.7.3.1 — per-character sub/superscript ranges, layered over this file's own whole-cell
// verticalScript field, not replacing it. VerticalScript itself is now re-exported from
// verticalScriptRanges.ts (the same "one definition, not two structurally-identical unions"
// principle as VerticalAlign above) rather than redeclared here.
import type { VerticalScript, VerticalScriptRange } from './verticalScriptRanges'
export type { VerticalScript, VerticalScriptRange }
// §10.7.11 — per-character colour / bold / italic / underline, layered over the whole-cell style (styleRanges.ts).
import { sanitiseStyleRanges, splitLineIntoRuns, type AmbientStyle, type StyleRange } from './styleRanges'
import { wrapByMeasure } from './textWrap'
export type { StyleRange }

export type FontFamily = 'Arial' | 'Helvetica' | 'Times New Roman' | 'Georgia' | 'Calibri' | 'Courier New' | 'Verdana'
// §10.7.3's font-family dropdown — the same 7 curated options as the type above, as a plain array
// for rendering <option>/button lists without repeating the literal union by hand at each call site.
export const FONT_FAMILY_OPTIONS: FontFamily[] = ['Arial', 'Helvetica', 'Times New Roman', 'Georgia', 'Calibri', 'Courier New', 'Verdana']
export type FontWeight = 'normal' | 'bold'
export type FontStyleValue = 'normal' | 'italic'
export type TextDecorationValue = 'none' | 'underline'
export type TextAlign = 'left' | 'center' | 'right'

// §4.1 rev — `color`/`thickness` moved from shared-across-all-four-edges (siblings of top/left/
// bottom/right) to living inside each edge object, matching Excel's own per-edge independence
// (§10.7.5) — a user can style each edge of a cell completely differently now (e.g. a solid black
// outline with one dashed internal divider of a different weight).
// An optional tick mark on an edge: a short line from the edge's midpoint, perpendicular to it. It is independent of the edge's own
// line (an edge can have a tick and no border, and vice versa) and is drawn with the edge's colour, thickness and dash. `lengthPx`
// is in pixels, like the bracket value: positive runs INTO the cell, negative runs the other way (out of it). Absent = no tick.
export interface BorderTick {
  lengthPx: number
}
export const TICK_DEFAULT_LENGTH_PX = 5
export const TICK_MIN_LENGTH_PX = -100
export const TICK_MAX_LENGTH_PX = 100
export const TICK_STEP_PX = 1

// Reads a stored tick defensively: anything that is not an object with a finite, non-zero lengthPx means NO tick (a zero-length tick
// is nothing to draw); a length beyond +-100 is capped.
export function normalizeBorderTick(raw: unknown): BorderTick | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined
  const { lengthPx } = raw as { lengthPx?: unknown }
  if (typeof lengthPx !== 'number' || !Number.isFinite(lengthPx) || lengthPx === 0) return undefined
  return { lengthPx: Math.max(TICK_MIN_LENGTH_PX, Math.min(TICK_MAX_LENGTH_PX, lengthPx)) }
}

export interface CellBorderEdge {
  lengthPct: number
  dashed: boolean
  color: string
  thickness: number
  // `null` only ever appears in a patch (a JSON null removes the stored key under json_patch's RFC 7396 merge); a parsed style has
  // either a valid tick or no `tick` key at all.
  tick?: BorderTick | null
}

export interface CellBorders {
  top: CellBorderEdge
  left: CellBorderEdge
  bottom: CellBorderEdge
  right: CellBorderEdge
}

export interface CellStyle {
  angle: number
  // 10.7.7.1 (rev 222) - where a ROTATED word is pinned, and whether it may spill out of its cell. Absent = today's behaviour exactly.
  angleAnchor?: AngleAnchor
  allowOverlap?: boolean
  fontSize: number
  fontFamily: FontFamily
  fontWeight: FontWeight
  fontStyle: FontStyleValue
  textDecoration: TextDecorationValue
  verticalScript: VerticalScript
  // §10.7.3.1 — per-character overrides on top of verticalScript above, in text_value's own
  // UTF-16 code-unit offsets, always kept non-overlapping/start-sorted (verticalScriptRanges.ts's
  // own functions preserve this invariant; nothing else in this codebase needs to defend against
  // another function having introduced a violation).
  verticalScriptRanges: VerticalScriptRange[]
  // §10.7.11 (rev 205) — per-character colour / bold / italic / underline over the whole-cell fields below and above (the
  // ambient default), in text_value's own UTF-16 offsets; non-overlapping, start-sorted, normalised (styleRanges.ts).
  styleRanges: StyleRange[]
  color: string
  background: string | null
  // §10.7.10 (rev 205) — the cell's fill colour. null (the default, and what every row saved before this field means) =
  // transparent: nothing is painted, never an implied white. Drawn above the panel background and below the cell's
  // content, borders and gridlines; a merged cell's primary cell fills the whole merged rectangle (see figureFill.ts).
  fillColor: string | null
  // Missing from every panel saved before P55. `parseCellStyle` deliberately defaults this to
  // true so those cells retain their established wrapped rendering; new blank cells persist
  // `wrap:false` at creation time in figurePanelRepository.ts.
  wrap: boolean
  textAlign: TextAlign
  verticalAlign: VerticalAlign
  borders: CellBorders
}

export const DEFAULT_CELL_STYLE: CellStyle = {
  angle: 0,
  fontSize: 12,
  fontFamily: 'Arial',
  fontWeight: 'normal',
  fontStyle: 'normal',
  textDecoration: 'none',
  verticalScript: 'none',
  verticalScriptRanges: [],
  styleRanges: [],
  color: '#000000',
  background: null,
  fillColor: null,
  wrap: true,
  textAlign: 'center',
  verticalAlign: 'middle',
  borders: {
    top: { lengthPct: 0, dashed: false, color: '#000000', thickness: 1 },
    left: { lengthPct: 0, dashed: false, color: '#000000', thickness: 1 },
    bottom: { lengthPct: 0, dashed: false, color: '#000000', thickness: 1 },
    right: { lengthPct: 0, dashed: false, color: '#000000', thickness: 1 }
  }
}

// Every EXISTING cell in this app was created with style_json = '{}' (figurePanelRepository.ts's
// INSERT statements) — a shallow merge over DEFAULT_CELL_STYLE is the normal case for every cell
// until its first formatting write.
//
// **§10.7.5 — `borders` now needs a DEEP merge, not the shallow one this comment used to say was
// sufficient.** A cell created before the §4.1 per-edge `color`/`thickness` change has a `borders`
// object in its stored JSON with edges that only have `lengthPct`/`dashed` — no `color`/
// `thickness` at all. A plain shallow `{ ...DEFAULT_CELL_STYLE, ...stored }` would replace
// DEFAULT_CELL_STYLE's entire `borders` object wholesale with that old-shaped one, silently
// dropping the `color: '#000000', thickness: 1` fallback §4.1 requires for a pre-existing visible
// border to keep rendering identically to before. Every other field stays on the shallow merge —
// only `borders` (and each of its four edges individually) needs the deep treatment.
// One edge: the default under the stored fields, with the tick sanitised (a tick does not depend on the edge having a line).
function parseBorderEdge(defaults: CellBorderEdge, stored: Partial<CellBorderEdge> | undefined): CellBorderEdge {
  const { tick: storedTick, ...rest } = { ...defaults, ...stored }
  const tick = normalizeBorderTick(storedTick)
  return tick ? { ...rest, tick } : rest
}

export function parseCellStyle(styleJson: string): CellStyle {
  try {
    const parsed = JSON.parse(styleJson) as Partial<CellStyle>
    const parsedBorders = parsed.borders as Partial<CellBorders> | undefined
    const { angleAnchor: rawAnchor, allowOverlap: rawOverlap, ...parsedRest } = parsed
    const angleAnchor = normalizeAngleAnchor(rawAnchor)
    const allowOverlap = normalizeAllowOverlap(rawOverlap)
    return {
      ...DEFAULT_CELL_STYLE,
      ...parsedRest,
      // The widened -180..180 range: a stored value outside it (or not a number) can only be damage, so it is clamped / reset.
      angle: typeof parsed.angle === 'number' && Number.isFinite(parsed.angle) ? clampAngle(parsed.angle) : DEFAULT_CELL_STYLE.angle,
      ...(angleAnchor ? { angleAnchor } : {}),
      ...(allowOverlap ? { allowOverlap } : {}),
      styleRanges: sanitiseStyleRanges(parsed.styleRanges),
      borders: {
        top: parseBorderEdge(DEFAULT_CELL_STYLE.borders.top, parsedBorders?.top),
        left: parseBorderEdge(DEFAULT_CELL_STYLE.borders.left, parsedBorders?.left),
        bottom: parseBorderEdge(DEFAULT_CELL_STYLE.borders.bottom, parsedBorders?.bottom),
        right: parseBorderEdge(DEFAULT_CELL_STYLE.borders.right, parsedBorders?.right)
      }
    }
  } catch {
    return DEFAULT_CELL_STYLE
  }
}

export interface MwLabelStyle {
  fontSize: number
  fontFamily: string // not the curated FontFamily union — 'sans-serif' (today's hardcoded fallback) isn't one of those 7 options
  fontWeight: FontWeight
  fontStyle: FontStyleValue
  color: string
}

// §8.4.2 — an MW-label ('right'-side bound-annotation) cell needs a DIFFERENT fallback chain than
// parseCellStyle's own shallow-merge-over-DEFAULT_CELL_STYLE: that merge always fills in a
// concrete, generic value (fontSize 12, fontFamily 'Arial', ...) the instant it's called, which
// would silently jump EVERY pre-existing, never-customized MW-label cell from
// panel.mw_label_font_size/'sans-serif'/'#000000' (today's hardcoded render values) to those
// generic ordinary-text-cell defaults the moment this ships — there is no "unset, fall back to
// something else" state in parseCellStyle's own return shape. This reads the RAW parsed
// style_json instead (deliberately NOT parseCellStyle) — a field genuinely absent stays
// `undefined` and falls through to the panel-wide/hardcoded value that already governed this
// cell's appearance, only overridden once a cell is explicitly customized via the toolbar.
export function resolveMwLabelStyle(cell: FigureCellRow, panel: FigurePanelRow): MwLabelStyle {
  let raw: Partial<CellStyle>
  try {
    raw = JSON.parse(cell.style_json) as Partial<CellStyle>
  } catch {
    raw = {}
  }
  return {
    fontSize: raw.fontSize ?? panel.mw_label_font_size,
    fontFamily: raw.fontFamily ?? 'sans-serif',
    fontWeight: raw.fontWeight ?? 'normal',
    fontStyle: raw.fontStyle ?? 'normal',
    color: raw.color ?? '#000000'
  }
}

// The canvas `font` of a size label, and everything the shared layout (mwUnitLayout.ts) needs to place a label cell's texts. One builder for the three drawers and the `Size unit` menu.
export function mwLabelFont(style: MwLabelStyle): string {
  return `${style.fontStyle === 'italic' ? 'italic ' : ''}${style.fontWeight === 'bold' ? 'bold ' : ''}${style.fontSize}px ${style.fontFamily}`
}

export function mwLabelLayoutInput(
  cell: FigureCellRow, panel: FigurePanelRow, at: Pick<MwLabelLayoutInput, 'labels' | 'rect' | 'room' | 'labelSide' | 'measure'>
): MwLabelLayoutInput {
  return { ...at, position: mwUnitPositionOf(cell, panel), fontSize: resolveMwLabelStyle(cell, panel).fontSize, pointerWidth: panel.mw_pointer_width, labelSpacing: panel.mw_label_spacing }
}

// §10.9's horizontal text-anchor helper (`alignX`) — lives here (importing CellPixelRect from
// figureLayout.ts, one direction only) rather than in figureLayout.ts itself, since the latter
// would need TextAlign from here, and figureCellStyle already needs VerticalAlign from
// figureLayout.ts — putting `alignX` in figureLayout.ts too would make the two modules import
// each other. Matches Canvas 2D's own `ctx.textAlign` semantics exactly (left/center/right anchor
// from rect.x / the rect's centre / rect.x+rect.width respectively), so a caller can set
// `ctx.textAlign = style.textAlign` and use this as the `x` argument to `fillText` directly.
export function alignX(rect: CellPixelRect, textAlign: TextAlign): number {
  switch (textAlign) {
    case 'left':
      return rect.x
    case 'right':
      return rect.x + rect.width
    case 'center':
    default:
      return rect.x + rect.width / 2
  }
}

export interface ScriptAdjustedFont {
  fontSize: number
  baselineShiftPx: number
}

// **Vertical-centering fix, found via a real user report ("middle alignment still feels a bit
// off, too high").** `ctx.textBaseline = 'middle'` (Canvas 2D) and `dominant-baseline="middle"`
// (SVG) both centre on the FONT's own box metrics (roughly half of `ascent + descent` from its
// font-table numbers), not the actual glyph ink — most fonts reserve noticeably more space above
// the baseline (accents, tall ascenders) than below (only descenders like g/y/p need it), so a
// font-metrics "middle" sits visibly higher than the glyph's own visual centre. Every text draw
// call in this codebase (on-screen, SVG export, PNG export, plain cell text and MW-label numbers
// alike) used exactly this metrics-based centring, so all of them shared the same complaint.
// Fixed by measuring the line's ACTUAL ink extent (`measureText().actualBoundingBoxAscent/Descent`
// — real glyph-ink measurements, not font-table metrics) and placing the alphabetic baseline so
// that ink's own midpoint lands exactly on the desired centre, instead of trusting the browser's
// 'middle' baseline to do it. An empty line has no ink to centre — its (0-valued) metrics would
// otherwise pull the baseline to exactly `centerY`, which is already the correct no-op answer, so
// no special-casing is needed for it.
export interface MeasuresText {
  measureText(text: string): { actualBoundingBoxAscent: number; actualBoundingBoxDescent: number }
}

// 2026-12-17 user report ("Bt-Tyr looks higher than Bt-Az and Bt-Dz, all centre aligned"): the ink of the LINE's own letters was centred, so a line with a
// descender (the y of Bt-Tyr) sat higher than its neighbours. Every line is now centred on the cap height of the same font (the ink of "H": no descender),
// whatever the line says, so all lines in a row share one baseline and a descender hangs below it, as in Word or Excel. `line` is kept for callers; an empty
// line has nothing to place, and its baseline is the same.
export function inkCenteredBaselineY(ctx: MeasuresText, line: string, centerY: number): number {
  void line
  const m = ctx.measureText('H')
  return centerY + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2
}

// §10.7.3's rendering formula, taking a single `verticalScript` value — used both for the
// whole-cell case (called with `style` as-is) and, since §10.7.3.1, per run (called with
// `{ ...style, verticalScript: run.script }` at each of splitLineIntoScriptRuns's own runs) — one
// formula, reused per-call rather than duplicated for the per-character case.
export function scriptAdjustedFont(style: CellStyle): ScriptAdjustedFont {
  if (style.verticalScript === 'none') return { fontSize: style.fontSize, baselineShiftPx: 0 }
  const scaledSize = style.fontSize * 0.65 // standard-feeling reduction, matches typical word-processor sub/superscript sizing
  const shift = style.verticalScript === 'superscript' ? -style.fontSize * 0.35 : style.fontSize * 0.15 // superscript moves UP (negative Y), subscript moves DOWN (positive Y)
  return { fontSize: scaledSize, baselineShiftPx: shift }
}

// §10.6.1 (row 46) — the shared measurement/positioning half of drawCellText's own algorithm
// (line-splitting on '\n', per-line verticalOffsetFor block placement, per-RUN
// splitLineIntoScriptRuns/scriptAdjustedFont sizing+baseline-shift, ink-centered shared line
// baseline), promoted to a standalone, exported function so it has exactly ONE implementation.
// Every text surface calls it: drawCellText and drawShapeText (FigureGridCanvas.tsx) on screen, and
// drawCellTextSvg/Canvas and drawPanelShapeTextSvg/Canvas (figureExport.ts) for export, so none of
// them can visually diverge. (Task 80: drawCellText was already routed through here; this comment
// used to say otherwise.) Row-height line COUNTING (figureLayout.ts wrappedLineCount) is a separate
// measurer-injected twin of wrapSourceLines; scripts/verify-task80.ts pins the two together.
// Takes a narrow STRUCTURAL style
// (ShapeTextLayoutStyle) rather than the full CellStyle so a PanelShapeStyle's own text* fields
// can be adapted into it directly (panelShapeTypes.ts's panelShapeTextLayoutStyle) without a
// redundant second type — CellStyle itself already satisfies this shape structurally, unchanged.
export interface ShapeTextLayoutStyle {
  fontSize: number
  fontFamily: FontFamily
  fontWeight: FontWeight
  fontStyle: FontStyleValue
  textAlign: TextAlign
  verticalAlign: VerticalAlign
  verticalScript: VerticalScript
  verticalScriptRanges: VerticalScriptRange[]
  // §10.7.11 — grid cells only (a Text Box keeps whole-shape formatting): per-character style ranges and the whole-cell
  // fields they are layered over. Absent on a Text Box, whose runs then carry just its own weight / style.
  styleRanges?: StyleRange[]
  color?: string
  textDecoration?: TextDecorationValue
  // Panel text boxes do not expose the cell-only P55 Wrap text control. Leaving this absent
  // retains their existing explicit-newline-only layout; cells always provide the boolean above.
  wrap?: boolean
}

export interface TextRunLayout {
  text: string
  x: number
  width: number
  fontSize: number
  baselineShiftPx: number
  // §10.7.11 — this run's resolved formatting (effectiveStyleAt: the range over the whole-cell style).
  bold: boolean
  italic: boolean
  underline: boolean
  color: string
}

export interface TextLineLayout {
  text: string
  runs: TextRunLayout[]
  baselineY: number
  totalWidth: number
  lineStartX: number
  // Prompt 289 (R-2): the line's measured glyph ink, top and bottom (absolute y), over its runs (each at its own size and baseline shift). NaN when the line has
  // no ink or the measurer gives no ink metrics. rotationPivot uses it to keep an anchored rotated word a fixed gap from the border.
  inkTop: number
  inkBottom: number
}

function ambientOf(style: ShapeTextLayoutStyle): AmbientStyle {
  return { color: style.color ?? '#000000', fontWeight: style.fontWeight, fontStyle: style.fontStyle, textDecoration: style.textDecoration ?? 'none' }
}

function fontString(style: ShapeTextLayoutStyle, fontSize: number, bold: boolean, italic: boolean): string {
  return `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}${fontSize}px ${style.fontFamily}`
}

function baseFontString(style: ShapeTextLayoutStyle): string {
  return fontString(style, style.fontSize, style.fontWeight === 'bold', style.fontStyle === 'italic')
}

/**
 * The width of `text` (which sits at `startOffset` in the whole display text) at the cell's WHOLE-CELL font size, with each style
 * run measured in its own weight and style (bold / italic change glyph widths). Vertical-script size scaling is deliberately NOT
 * applied when deciding where lines break (as before); only weight / style are. With no style ranges this is the old single
 * measureText call. Shared by layoutTextLines' wrapping and by every LineWidthMeasurer (on-screen, SVG, PNG) that sizes rows, so
 * the two sides of the row-height / drawn-lines agreement use one arithmetic.
 */
export function measureStyledWidth(measureCtx: MeasureCtx, text: string, startOffset: number, style: ShapeTextLayoutStyle): number {
  const ranges = style.styleRanges ?? []
  if (ranges.length === 0) {
    measureCtx.font = baseFontString(style)
    return measureCtx.measureText(text).width
  }
  let width = 0
  for (const run of splitLineIntoRuns(text, startOffset, [], 'none', ranges, ambientOf(style))) {
    measureCtx.font = fontString(style, style.fontSize, run.bold, run.italic)
    width += measureCtx.measureText(run.text).width
  }
  return width
}

export interface MeasureCtx {
  font: string
  measureText(text: string): { width: number; actualBoundingBoxAscent: number; actualBoundingBoxDescent: number }
}

function fontStringForScript(style: ShapeTextLayoutStyle, script: VerticalScript, bold: boolean, italic: boolean): string {
  const { fontSize } = scriptAdjustedFont({ ...DEFAULT_CELL_STYLE, ...style, verticalScript: script })
  return fontString(style, fontSize, bold, italic)
}

const INK_MEASURE_SCALE = 16

export function layoutTextLines(
  measureCtx: MeasureCtx,
  displayText: string,
  rect: CellPixelRect,
  style: ShapeTextLayoutStyle
): { lines: TextLineLayout[]; wholeCellFontSize: number } {
  // The ONE wrap algorithm (textWrap.ts), shared with figureLayout's row-height line count, measured run-aware.
  const lines = wrapByMeasure(displayText, style.wrap === true, rect.width, (start, end) =>
    measureStyledWidth(measureCtx, displayText.slice(start, end), start, style)
  )
  const ambient = ambientOf(style)
  const styleRanges = style.styleRanges ?? []
  const lineHeight = style.fontSize * 1.4
  const textBlockHeight = lines.length * lineHeight
  const startY = rect.y + verticalOffsetFor(style.verticalAlign, rect.height, textBlockHeight)
  const { fontSize: wholeCellFontSize } = scriptAdjustedFont({ ...DEFAULT_CELL_STYLE, ...style })

  const result: TextLineLayout[] = lines.map((line, i) => {
    const runs = splitLineIntoRuns(line.text, line.startOffset, style.verticalScriptRanges, style.verticalScript, styleRanges, ambient)
    let totalWidth = 0
    const measuredRuns = runs.map((run) => {
      measureCtx.font = fontStringForScript(style, run.script, run.bold, run.italic)
      const width = measureCtx.measureText(run.text).width
      totalWidth += width
      // The ink is measured at INK_MEASURE_SCALE times the size and scaled back: Chromium rounds a small font's ink box to whole pixels (12 px Arial: descent 2
      // instead of 2.5), while the drawn glyphs are the exact outline (every renderer draws through a scaled context).
      const { fontSize: runSize } = scriptAdjustedFont({ ...DEFAULT_CELL_STYLE, ...style, verticalScript: run.script })
      measureCtx.font = fontString(style, runSize * INK_MEASURE_SCALE, run.bold, run.italic)
      const ink = measureCtx.measureText(run.text)
      return { ...run, width, inkAscent: ink.actualBoundingBoxAscent / INK_MEASURE_SCALE, inkDescent: ink.actualBoundingBoxDescent / INK_MEASURE_SCALE }
    })
    let lineStartX = rect.x
    if (style.textAlign === 'center') lineStartX = rect.x + rect.width / 2 - totalWidth / 2
    else if (style.textAlign === 'right') lineStartX = rect.x + rect.width - totalWidth

    measureCtx.font = `${style.fontStyle === 'italic' ? 'italic ' : ''}${style.fontWeight === 'bold' ? 'bold ' : ''}${wholeCellFontSize}px ${style.fontFamily}`
    const lineCenterY = startY + i * lineHeight + lineHeight / 2
    const baselineY = inkCenteredBaselineY(measureCtx, line.text, lineCenterY)

    let currentX = lineStartX
    let inkTop = Number.NaN
    let inkBottom = Number.NaN
    const runLayouts: TextRunLayout[] = measuredRuns.map((run) => {
      const { fontSize, baselineShiftPx } = scriptAdjustedFont({ ...DEFAULT_CELL_STYLE, ...style, verticalScript: run.script })
      const x = currentX
      currentX += run.width
      if (run.text.trim().length > 0 && Number.isFinite(run.inkAscent) && Number.isFinite(run.inkDescent)) {
        const top = baselineY + baselineShiftPx - run.inkAscent
        const bottom = baselineY + baselineShiftPx + run.inkDescent
        inkTop = Number.isNaN(inkTop) ? top : Math.min(inkTop, top)
        inkBottom = Number.isNaN(inkBottom) ? bottom : Math.max(inkBottom, bottom)
      }
      return { text: run.text, x, width: run.width, fontSize, baselineShiftPx, bold: run.bold, italic: run.italic, underline: run.underline, color: run.color }
    })

    return { text: line.text, runs: runLayouts, baselineY, totalWidth, lineStartX, inkTop, inkBottom }
  })
  return { lines: result, wholeCellFontSize }
}
