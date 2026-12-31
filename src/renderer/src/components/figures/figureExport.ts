// §10.9 — SVG and PNG export. Renderer-side (not main): both need OffscreenCanvas/Image decoding
// (renderFigureCellFrameForExport, §6.6) and SVG needs `document`/`XMLSerializer`, none of which
// exist in Electron's main process — same reasoning figureCellRender.ts's own header comment
// gives for why rasterization lives here. Main only does the save-dialog + file-write (exportIpc.ts).
//
// Both exporters share ONE computeLayout() call's worth of geometry per invocation (via their own
// call, same inputs) so on-screen and exported geometry can never diverge, and each gets its OWN
// decodeCache (§6.1) — never shared between an SVG and a PNG export run, even back-to-back, so
// nothing about one leaks into the other.
//
// **Corrected while implementing, flagged here since it's a real behavioural choice, not just a
// typo fix:** §10.9's own SVG/PNG text pseudocode always centers vertically (`cy = rect.y +
// rect.height/2`) and only ever draws ONE line per cell — it doesn't account for `verticalAlign`
// (top/bottom) or multi-line content (Shift+Enter, §10.7.1), both of which are real, reachable,
// already-built on-screen features (§10.1.1's own `drawCellText`). Implementing the literal
// single-line/always-centered pseudocode would make export visibly diverge from the editor for any
// non-default-aligned or multi-line cell, directly contradicting this prompt's own "exported
// geometry matches the on-screen editor view exactly" requirement. Resolved by porting
// `drawCellText`'s actual line-splitting/verticalOffsetFor math here instead — flagged for the
// planning session rather than silently diverging from spec's literal text.
//
// **Also corrected:** §10.9 has SVG export call `bitmap.toDataURL('image/png')` on the result of
// `renderFigureCellFrameForExport` — but that function returns an `OffscreenCanvas` (§6.6), which
// has no `toDataURL()` method (only a regular `HTMLCanvasElement` does). Resolved via
// `convertToBlob()` + a FileReader-based blob-to-data-URL conversion instead, which is the
// OffscreenCanvas-correct equivalent — the resulting embedded data URI is otherwise identical to
// what spec's own pseudocode intended (a self-contained raster image inside the SVG's `<image href>`).
//
// **Also corrected (found during manual verification, not in spec's pseudocode at all):**
// `renderFigureCellFrameForExport`'s own header comment already flagged that Chromium's <img>
// can't decode a TIFF original (§6.1's same known gap) and left it "unresolved... flagged for
// whoever wires up §10.9" — that's this prompt. Originally each crop cell's decode ran with no
// per-cell try/catch, so ONE TIFF-sourced crop threw out of the shared for-loop and silently
// aborted the ENTIRE export — no file written, every other cell (including ones already drawn)
// discarded. Confirmed via manual testing with a real TIFF-sourced crop cell. Fixed by isolating
// each crop cell's decode+draw in its own try/catch: a failing cell is skipped (left blank, its
// borders/bracket still draw normally) and counted, so one bad source image degrades gracefully
// instead of failing the whole panel. Both exporters now return `{ failedCropCells }` alongside
// their output so the caller (FigureGridCanvas.tsx's handleExport) can surface a single summary
// toast when any cells were skipped.

import type { ImageRow } from '../../../../shared/imageTypes'
import { isLineCellShapeType, lineCellShapeGeometry, LINE_SHAPE_WEIGHT, strokeLineCellShape } from '../../../../shared/cellLineShapes'
import {
  arrowVertices,
  bracketTicksFor,
  borderLineFor,
  borderTickFor,
  cellPixelRect,
  computeLayout,
  cornerTriangleVertices,
  findGoverningCropCell,
  gradientLineRect,
  isLayoutVisible,
  opacityGradientFill,
  rotationPivot,
  rotationTransformSvg,
  applyRotationToContext,
  verticalOffsetFor,
  mwUnitRoom,
  type ArrowDirection,
  type CellShapeType,
  type FigureLayout,
  type LineCoords,
  type LineWidthMeasurer,
  type TriangleDirection
} from '../../../../shared/figureLayout'
import { inkCenteredBaselineY, layoutTextLines, measureStyledWidth, parseCellStyle, resolveMwLabelStyle, type CellStyle } from '../../../../shared/figureCellStyle'
import { cellFillRects } from '../../../../shared/figureFill'
import { asMwUnitPosition, layoutMwLabels, type MwLabelLayoutInput } from '../../../../shared/mwUnitLayout'
import { panelInkBleed } from '../../../../shared/figureTickBleed'
import { isOverlapActive } from '../../../../shared/angleAnchor'
import { substituteGreek } from '../../../../shared/greekSubstitution'
import { tryParseBoundAnnotationJson, type SideRelativeToImage } from '../../../../shared/boundAnnotationCell'
import { renderFigureCellFrameForExport, type DecodeCache } from './figureCellRender'

// EX-1 (Prompt 164): the pixel density of every exported crop picture - the PNG's export scale, and the resolution of the crop image the SVG embeds (drawn at
// its figure-unit size, so the SVG's layout is unchanged). Recorded per passport panel as `cropOutputPxPerFigureUnit` (EX-3).
export const CROP_EXPORT_SCALE = 3

// EX-2 (Prompt 164): the ONE place a figure PNG gets its background - opaque white under everything, so no figure PNG has a transparent pixel (My Figures
// Export / Copy as and the Gallery all render through exportPanelToPng). SVG gets no background.
export const FIGURE_PNG_BACKGROUND = '#ffffff'
// BG-2 (Prompt 268): `background: 'transparent'` leaves the canvas empty (cells without their own fill and the space around them have alpha 0); anything else, and no
// option at all, is white as before (the hover preview, the review package, the redraw check and the AI pictures stay white).
export function fillFigurePngBackground(ctx: OffscreenCanvasRenderingContext2D, width: number, height: number, background?: 'transparent' | 'white'): void {
  if (background === 'transparent') return
  ctx.save()
  ctx.fillStyle = FIGURE_PNG_BACKGROUND
  ctx.fillRect(0, 0, width, height)
  ctx.restore()
}
import { cellWidthLookup, chartModelForRow, drawChartCanvas, drawChartSvg, laneWidthFor } from './chartDraw'
import { cropCellHeightPx, type CropFrame } from '../../../../shared/figureCellFrame'
import type { ExportLayoutRecord } from '../../../../shared/passport/passportTypes'
import type { CellGroupRow, FigureCellRow, FigureCropLockSnapshot, FigureLockSnapshotMap, FigurePanelRow, FigureRowRow, MwFrameOverride, ResolvedBoundAnnotation } from '../../../../shared/figurePanelTypes'
import { arrowheadTriangle, arrowHeadSizeOf, arrowShaftEndX, clampPanelShapeCornerRadius, panelShapeTextLayoutStyle, parsePanelShapeStyle, type PanelShapeRow, type PanelShapeStyle } from '../../../../shared/panelShapeTypes'

interface ExportRect {
  x: number
  y: number
  width: number
  height: number
}

const SVG_NS = 'http://www.w3.org/2000/svg'

function svgEl(tag: string, attrs: Record<string, string | number | undefined>): SVGElement {
  const el = document.createElementNS(SVG_NS, tag)
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined) el.setAttribute(k, String(v))
  }
  return el
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read exported crop bitmap'))
    reader.readAsDataURL(blob)
  })
}

// SVG has no `measureText` of its own — this throwaway 1x1 canvas exists purely so
// `inkCenteredBaselineY` (figureCellStyle.ts) can measure a line's real glyph-ink extent before
// the SVG `<text>` element's `y` is fixed, the same way the PNG exporter's own real
// OffscreenCanvasRenderingContext2D already can directly. Lazily created, reused across every
// text measurement within one `exportPanelToSvg` call (safe: `ctx.font` is always set again
// immediately before each `measureText`, so nothing about one line's measurement could leak into
// another's).
let svgMeasureCtx: OffscreenCanvasRenderingContext2D | null = null
function getSvgMeasureCtx(): OffscreenCanvasRenderingContext2D {
  if (!svgMeasureCtx) {
    const ctx = new OffscreenCanvas(1, 1).getContext('2d')
    if (!ctx) throw new Error('Failed to get a 2D context for SVG text measurement')
    svgMeasureCtx = ctx
  }
  return svgMeasureCtx
}

// §10.7.7 — the LineWidthMeasurer computeLayout's own rotated-row-height pass needs. Backed by the
// SAME measuring context as getSvgMeasureCtx() above (a pure text-measurement operation, not tied
// to the SVG output itself) — reused for the PNG exporter's own computeLayout call too, rather
// than creating a second throwaway canvas: PNG's own real OffscreenCanvas doesn't exist yet at
// that point (its dimensions depend on computeLayout's own result). Whole-cell font only —
// deliberately ignores verticalScriptRanges/scriptAdjustedFont, see computeLayout's own header
// comment (measureWidestLine) for why.
const exportLineWidthMeasurer: LineWidthMeasurer = {
  measureLineWidth(text, style, startOffset = 0) {
    // Whole-cell font size, each style run (§10.7.11) in its own weight / style — see measureStyledWidth.
    return measureStyledWidth(getSvgMeasureCtx(), text, startOffset, style)
  }
}

// Resolved once, shared by both exporters, so SVG/PNG can never disagree on what a text cell
// actually shows. `tryParseBoundAnnotationJson`/`resolveBoundAnnotation` are the same helpers
// §10.7.1's on-screen editor and §8.4.1's label rendering use — see FigureGridCanvas.tsx's own
// `content_type === 'text'` draw branch for the on-screen equivalent of this resolution.
interface ResolvedCellText {
  kind: 'plain' | 'mwLabels' | 'none'
  displayText?: string
  // §10.7.11 — true for a cell's own stored text (its style ranges are offsets into it); false for a bound cell's computed name.
  ownText?: boolean
  mwLabels?: ResolvedBoundAnnotation['markLabels']
  labelSide?: SideRelativeToImage
}

async function resolveCellText(cell: FigureCellRow, cellsInRow: FigureCellRow[], layout: FigureLayout, rowIndex: number): Promise<ResolvedCellText> {
  if (cell.text_value === null) return { kind: 'none' }
  const boundRef = tryParseBoundAnnotationJson(cell.text_value)
  if (boundRef === null) return { kind: 'plain', displayText: substituteGreek(cell.text_value), ownText: true }
  // §8.4.1/§10.9 — bound-annotation cells. `boundRef.markSide` picks which of the crop's physical
  // edges to pull marks from; `boundRef.labelSide` (second post-launch fix, boundAnnotationCell.ts
  // — kept independent of markSide since "Swap side" moves a label cell's grid position without
  // moving the marks' real world-space position) picks which way the mirrored pointer/label layout
  // should face. Both undefined for a pre-fix or 'left' cell, defaulting to 'right'.
  //
  // **Third post-launch fix — marks must track the governing crop cell's own frame (§10.5), not
  // the referenced annotation's fixed geometry**, exactly matching FigureGridCanvas.tsx's own
  // on-screen resolution (its `boundCellRefs` builder has the identical adjacency lookup, kept in
  // sync deliberately so export can never disagree with the editor) — see
  // figurePanelRepository.ts's resolveBoundAnnotation `frameOverride` comment for the full story.
  let frameOverride: MwFrameOverride | undefined
  if (boundRef.sideRelativeToImage === 'right') {
    const labelSide = boundRef.labelSide ?? boundRef.markSide ?? 'right'
    const cropCell = findGoverningCropCell(cell, cellsInRow, boundRef.annotationId, labelSide)
    if (cropCell && cropCell.crop_frame_json !== null && cropCell.frame_height_px !== null) {
      // cropCell is a HORIZONTALLY adjacent cell in the SAME row as `cell` (findGoverningCropCell's
      // own contract, §4.2/§8.4.1) — sharing rowIndex with it is always correct.
      const cropWidth = cellPixelRect(cropCell, layout, rowIndex).width
      frameOverride = { frame: JSON.parse(cropCell.crop_frame_json) as CropFrame, frameHeightPx: cropCellHeightPx(cropCell, cropWidth)!, cellWidthPx: cropWidth }
    }
  }
  const resolved = await window.api.figurePanels.resolveBoundAnnotation(boundRef.annotationId, boundRef.markSide, frameOverride)
  if (!resolved) return { kind: 'none' }
  if (boundRef.sideRelativeToImage === 'left') {
    return { kind: 'plain', displayText: substituteGreek(boundRef.nameSource === 'protein' ? resolved.proteinTarget : resolved.proteinName) }
  }
  return { kind: 'mwLabels', mwLabels: resolved.markLabels, labelSide: boundRef.labelSide ?? boundRef.markSide ?? 'right' }
}

// Prompt 161 (spec 10B) - what the Figure Passport needs from a render: where each crop was drawn and which MW values were drawn. Measured only (no pixels);
// passing a recorder never changes what is drawn.
function startLayoutRecord(out: ExportLayoutRecord | undefined, scale: number, bleed: { left: number; top: number }, widthPx: number, heightPx: number): void {
  if (!out) return
  out.scale = scale
  out.bleedLeft = bleed.left
  out.bleedTop = bleed.top
  out.widthPx = widthPx
  out.heightPx = heightPx
  out.crops = []
  out.mwLabels = []
}
function recordMwLabels(out: ExportLayoutRecord | undefined, cell: FigureCellRow, labels: ResolvedBoundAnnotation['markLabels']): void {
  if (!out || cell.text_value === null) return
  const ref = tryParseBoundAnnotationJson(cell.text_value)
  if (!ref) return
  const shown = labels.filter((l) => typeof l.valueKda === 'number')
  out.mwLabels.push({ annotationId: ref.annotationId, valuesKda: shown.map((l) => l.valueKda as number), units: shown.map((l) => l.unit) })
}
export function emptyLayoutRecord(): ExportLayoutRecord {
  return { scale: 1, bleedLeft: 0, bleedTop: 0, widthPx: 0, heightPx: 0, crops: [], mwLabels: [] }
}

function lockSnapshotsFor(panel: FigurePanelRow): FigureLockSnapshotMap {
  if (panel.locked_at === null || panel.lock_snapshot_json === null) return {}
  try {
    return JSON.parse(panel.lock_snapshot_json) as FigureLockSnapshotMap
  } catch {
    return {}
  }
}

// ============================== SVG ==============================

function drawCellTextSvg(root: SVGElement, displayText: string, rect: ExportRect, style: CellStyle): void {
  // 'alphabetic' + inkCenteredBaselineY (figureCellStyle.ts), not 'middle' — see that helper's
  // own comment for why a font-metrics-based SVG `dominant-baseline="middle"` sits visibly high.
  const measureCtx = getSvgMeasureCtx()
  const { lines, wholeCellFontSize } = layoutTextLines(measureCtx, displayText, rect, style)

  // §10.7.7 — corrected from the cell's own geometric center (cx/cy) to rotationPivot's own
  // alignment-dependent text-edge anchor (this was never actually exercised before this feature —
  // no UI ever set a non-zero angle — so it's unbuilt/unverified behaviour being corrected, not a
  // regression). rect.y/rect.height ARE rowTop/rowHeight here (ExportRect, from cellPixelRect).
  const pivot = rotationPivot(rect, rect.y, rect.height, displayText, style, { lines })
  // 10.7.7.1: a rotated word with Allow overlap is never clipped to its cell (no clipPath at all).
  const overlap = isOverlapActive(style.angle, style.allowOverlap)
  let clipId: string | null = null
  if (!overlap) {
    clipId = `blot-cell-text-clip-${crypto.randomUUID()}`
    const clipPath = svgEl('clipPath', { id: clipId, clipPathUnits: 'userSpaceOnUse' })
    clipPath.append(svgEl('rect', { x: rect.x, y: rect.y, width: rect.width, height: rect.height }))
    root.append(clipPath)
  }
  const group = svgEl('g', {
    transform: style.angle !== 0 ? rotationTransformSvg(style.angle, pivot) : undefined,
    'clip-path': clipId ? `url(#${clipId})` : undefined
  })
  for (const line of lines) {
    for (const run of line.runs) {
      if (run.text.length === 0) continue
      // §10.7.11 — each run carries its own resolved colour / weight / style (effectiveStyleAt: its style range over the
      // whole-cell style); a cell with no style ranges has one run per line that equals the whole-cell values, as before.
      const text = svgEl('text', {
        x: run.x,
        y: line.baselineY + run.baselineShiftPx,
        'font-size': run.fontSize,
        'font-family': style.fontFamily,
        'font-weight': run.bold ? 'bold' : 'normal',
        'font-style': run.italic ? 'italic' : 'normal',
        fill: run.color,
        'text-anchor': 'start', // alignment now handled once via each line's own lineStartX above
        'dominant-baseline': 'alphabetic'
      })
      text.textContent = run.text
      group.append(text)
      // Underline is drawn per run, as a manual <line> in the run's own colour (a native SVG text-decoration would also work
      // per <text> element, but this keeps one drawing rule for SVG, PNG and the screen). Contiguous underlined runs form one
      // continuous line, exactly like the old whole-line underline.
      if (run.underline && run.width > 0) {
        const underlineY = line.baselineY + wholeCellFontSize * 0.15
        group.append(
          svgEl('line', {
            x1: run.x,
            y1: underlineY,
            x2: run.x + run.width,
            y2: underlineY,
            stroke: run.color,
            'stroke-width': Math.max(1, wholeCellFontSize / 14)
          })
        )
      }
    }
  }
  root.append(group)
}

// Mirrored layout — see drawMwLabels's identical comment in FigureGridCanvas.tsx (the on-screen
// equivalent) for the full reasoning; kept in exact sync so export can never visually diverge.
// §8.4.2 — colour/font now come from resolveMwLabelStyle (figureCellStyle.ts), not hardcoded
// '#000000'/`${panel.mw_label_font_size}px sans-serif` — see drawMwLabels's identical comment in
// FigureGridCanvas.tsx for the full reasoning; kept in sync so export can never visually diverge.
function drawMwLabelsSvg(root: SVGElement, cell: FigureCellRow, labels: ResolvedBoundAnnotation['markLabels'], rect: ExportRect, room: MwLabelLayoutInput['room'], panel: FigurePanelRow, labelSide: SideRelativeToImage): void {
  const mwStyle = resolveMwLabelStyle(cell, panel)
  const measureCtx = getSvgMeasureCtx()
  measureCtx.font = `${mwStyle.fontStyle === 'italic' ? 'italic ' : ''}${mwStyle.fontWeight === 'bold' ? 'bold ' : ''}${mwStyle.fontSize}px ${mwStyle.fontFamily}`
  // Prompt 335 (FU-5): texts and places come from the one shared layout, the same for the screen, the PNG and here
  const layout = layoutMwLabels({
    labels, position: asMwUnitPosition(panel.mw_unit_position), rect, labelSide, room, fontSize: mwStyle.fontSize,
    pointerWidth: panel.mw_pointer_width, labelSpacing: panel.mw_label_spacing, measure: (t) => measureCtx.measureText(t).width
  })
  const drawText = (content: string, x: number, centerY: number): void => {
    const text = svgEl('text', {
      x,
      y: inkCenteredBaselineY(measureCtx, content, centerY),
      'font-size': mwStyle.fontSize,
      'font-family': mwStyle.fontFamily,
      'font-weight': mwStyle.fontWeight,
      'font-style': mwStyle.fontStyle,
      'text-anchor': layout.align === 'right' ? 'end' : 'start',
      'dominant-baseline': 'alphabetic',
      fill: mwStyle.color
    })
    text.textContent = content
    root.append(text)
  }
  for (const label of layout.labels) {
    root.append(svgEl('line', { x1: label.tickX1, y1: label.y, x2: label.tickX2, y2: label.y, stroke: mwStyle.color, 'stroke-width': 1 }))
    drawText(label.text, layout.labelX, label.y)
  }
  if (layout.unit) drawText(layout.unit.text, layout.unit.x, layout.unit.y)
}

// §10.6.2 - the y just below the last grid row (a new chart sent to a figure that is not open is placed at the grid's lower-left, under it).
export function panelGridBottom(panel: FigurePanelRow, rows: FigureRowRow[], cellsByRow: Map<string, FigureCellRow[]>, groupsById: Map<string, CellGroupRow>): number {
  const layout = computeLayout(panel, rows, cellsByRow, groupsById, exportLineWidthMeasurer)
  return layout.rowY[rows.length]
}

export interface SvgExportResult {
  svg: string
  failedCropCells: number
  sourceChangedSinceLock: boolean
}

// §10.6.1 (row 46) — Text Box's own SVG text pass, built on the SAME shared layoutTextLines
// primitive drawShapeText (FigureGridCanvas.tsx, the on-screen equivalent) and
// drawPanelShapeTextCanvas (below, the PNG equivalent) are also built on — one real
// implementation, three render surfaces. Drawn at the shape's own UNROTATED rect (same convention
// drawPanelShapeSvg's own line/arrow/oval/rect elements already use above — each gets the SAME
// `transform="rotate(...)"` string applied, here via a wrapping `<g>` since a line can be several
// `<text>` elements, mirroring drawCellTextSvg's own `<g>` wrapper for the identical reason.
function drawPanelShapeTextSvg(root: SVGElement, shape: PanelShapeRow, style: PanelShapeStyle, transform: string | undefined): void {
  if (!shape.text_value) return
  const measureCtx = getSvgMeasureCtx()
  const rect: ExportRect = { x: shape.x, y: shape.y, width: shape.width, height: shape.height }
  const layoutStyle = panelShapeTextLayoutStyle(style)
  const { lines, wholeCellFontSize } = layoutTextLines(measureCtx, shape.text_value, rect, layoutStyle)
  const group = svgEl('g', { transform })
  for (const line of lines) {
    for (const run of line.runs) {
      if (run.text.length === 0) continue
      const text = svgEl('text', {
        x: run.x,
        y: line.baselineY + run.baselineShiftPx,
        'font-size': run.fontSize,
        'font-family': style.textFontFamily,
        'font-weight': style.textFontWeight,
        'font-style': style.textFontStyle,
        fill: style.textColor,
        'text-anchor': 'start',
        'dominant-baseline': 'alphabetic'
      })
      text.textContent = run.text
      group.append(text)
    }
    if (style.textDecoration === 'underline' && line.totalWidth > 0) {
      const underlineY = line.baselineY + wholeCellFontSize * 0.15
      group.append(
        svgEl('line', {
          x1: line.lineStartX,
          y1: underlineY,
          x2: line.lineStartX + line.totalWidth,
          y2: underlineY,
          stroke: style.textColor,
          'stroke-width': Math.max(1, wholeCellFontSize / 14)
        })
      )
    }
  }
  root.append(group)
}

// §10.6/§10.6.1 — same algorithm as FigureGridCanvas.tsx's own on-screen drawPanelShape,
// expressed via SVG's own element types and a `rotate(deg, cx, cy)` transform (rotation around
// the shape's own centre — SVG's transform attribute takes the pivot point directly, no manual
// translate/rotate/translate-back the way Canvas 2D requires). Line/Arrow are drawn at their own
// UNROTATED endpoints (x,y)->(x+width,y) — same as the on-screen version's local, pre-rotation
// frame — then rotated into place by the same transform attribute every other shape here already
// uses, so no separate world-space endpoint math is needed for export either. cornerRadius
// clamped defensively here too, same reasoning as the on-screen version.
//
// Row 46 (§10.6.1) — 'textBox' falls through into the SAME `<rect>` path Rectangle already uses
// (unchanged), then additionally appends its own text via drawPanelShapeTextSvg above.
function drawPanelShapeSvg(root: SVGElement, shape: PanelShapeRow): void {
  const style = parsePanelShapeStyle(shape.style_json)
  const cx = shape.x + shape.width / 2
  const cy = shape.y + shape.height / 2
  const transform = shape.rotation_deg !== 0 ? `rotate(${shape.rotation_deg}, ${cx}, ${cy})` : undefined

  if (shape.shape_type === 'line' || shape.shape_type === 'arrow') {
    root.append(
      svgEl('line', {
        x1: shape.x,
        y1: shape.y,
        // An arrow's shaft ends at the head's BASE (shared arrowShaftEndX), so the tip stays at the end point and the butt end
        // never pokes out past the head.
        x2: shape.shape_type === 'arrow' ? arrowShaftEndX(shape.x, shape.x + shape.width, style.borderThickness, arrowHeadSizeOf(style)) : shape.x + shape.width,
        y2: shape.y,
        transform,
        stroke: style.borderColor,
        'stroke-linecap': 'butt',
        'stroke-width': style.borderThickness,
        'stroke-dasharray': style.borderDashed ? '4,3' : undefined
      })
    )
    if (shape.shape_type === 'arrow') {
      // arrowheadTriangle (panelShapeTypes.ts) — the SAME shared formula the on-screen/PNG
      // surfaces use, END-relative; the end point here is the line's own unrotated end (x+width,
      // y), so the resulting polygon rotates into place via the identical transform above.
      const head = arrowheadTriangle(style.borderThickness, arrowHeadSizeOf(style))
      const end = { x: shape.x + shape.width, y: shape.y }
      const points = [head.tip, head.base1, head.base2].map((p) => `${end.x + p.x},${end.y + p.y}`).join(' ')
      root.append(svgEl('polygon', { points, transform, fill: style.borderColor }))
    }
    return
  }

  if (shape.shape_type === 'oval') {
    root.append(
      svgEl('ellipse', {
        cx,
        cy,
        rx: shape.width / 2,
        ry: shape.height / 2,
        transform,
        fill: style.fill ?? 'none', // null -> 'none', genuinely transparent, not a white fill
        stroke: style.borderColor,
        'stroke-width': style.borderThickness,
        'stroke-dasharray': style.borderDashed ? '4,3' : undefined
      })
    )
    return
  }

  const radius = clampPanelShapeCornerRadius(shape.width, shape.height, style.cornerRadius)
  root.append(
    svgEl('rect', {
      x: shape.x,
      y: shape.y,
      width: shape.width,
      height: shape.height,
      rx: radius,
      ry: radius,
      transform,
      fill: style.fill ?? 'none', // null -> 'none', genuinely transparent, not a white fill
      stroke: style.borderColor,
      'stroke-width': style.borderThickness,
      'stroke-dasharray': style.borderDashed ? '4,3' : undefined
    })
  )
  if (shape.shape_type === 'textBox') {
    drawPanelShapeTextSvg(root, shape, style, transform)
  }
}

// §10.7.9 — the SVG-specific half of the shared opacity gradient primitive (figureLayout.ts's own
// opacityGradientFill is the Canvas 2D half, reused by the on-screen draw pass and PNG export
// below — no common gradient API exists between Canvas 2D and SVG to share code through, so this
// is the SVG equivalent, kept behaviourally identical: same colour, same fully-transparent-at-x0/
// fully-opaque-at-x1 fade). Builds a fresh two-stop <linearGradient> DEFS element per shape
// instance (never a shared/reused one, since each shape's own x0/x1 differ) — `gradientUnits:
// userSpaceOnUse` is required here so x1/x2 are interpreted as absolute SVG document coordinates
// (matching Canvas 2D's own createLinearGradient), not the SVG default (objectBoundingBox, 0..1
// relative to the shape's own bounding box, which would silently misplace the fade). Returns the
// `url(#id)` string, ready to use directly as a `fill` attribute value.
function opacityGradientFillSvg(root: SVGElement, colorHex: string, x0: number, x1: number, gradientId: string): string {
  const gradient = svgEl('linearGradient', { id: gradientId, x1: x0, y1: 0, x2: x1, y2: 0, gradientUnits: 'userSpaceOnUse' })
  gradient.append(svgEl('stop', { offset: '0', 'stop-color': colorHex, 'stop-opacity': '0' }))
  gradient.append(svgEl('stop', { offset: '1', 'stop-color': colorHex, 'stop-opacity': '1' }))
  root.append(gradient)
  return `url(#${gradientId})`
}

// §10.7.9 — dispatches a cell's own cell_shape_type to the correct geometry + fill for SVG export,
// the SVG equivalent of FigureGridCanvas.tsx's own on-screen drawCellShape and this file's own
// drawCellShapeCanvas below — kept in sync so all three surfaces can never visually diverge.
// `uniqueId` (the cell's own id — already a UUID, so trivially unique per shape instance across
// the whole export) seeds each gradient's own DOM id, since SVG gradient ids are document-global.
function drawCellShapeSvg(root: SVGElement, shapeType: CellShapeType, color: string, rect: ExportRect, uniqueId: string): void {
  // Prompt 180 (SH-1, SH-2): the shared real-size path, stroked at 1 pt (figure units) with no transform, so the weight is uniform.
  if (isLineCellShapeType(shapeType)) {
    const geometry = lineCellShapeGeometry(rect, shapeType)
    root.append(
      svgEl('path', {
        d: geometry.d,
        fill: 'none',
        stroke: color,
        'stroke-width': LINE_SHAPE_WEIGHT,
        'stroke-linejoin': geometry.lineJoin,
        'stroke-linecap': geometry.lineCap,
        'stroke-miterlimit': 10
      })
    )
    return
  }
  switch (shapeType) {
    case 'triangleAscending':
    case 'triangleDescending':
    case 'triangleAscendingGradient':
    case 'triangleDescendingGradient': {
      const direction: TriangleDirection = shapeType === 'triangleAscending' || shapeType === 'triangleAscendingGradient' ? 'ascending' : 'descending'
      const vertices = cornerTriangleVertices(rect, direction)
      const points = vertices.map((v) => `${v.x},${v.y}`).join(' ')
      const isGradient = shapeType === 'triangleAscendingGradient' || shapeType === 'triangleDescendingGradient'
      if (!isGradient) {
        root.append(svgEl('polygon', { points, fill: color }))
        return
      }
      // vertices[0]/vertices[1] are always the bottom-left/bottom-right x's regardless of
      // direction — same convention the on-screen dispatch uses.
      const leftX = vertices[0].x
      const rightX = vertices[1].x
      const fill =
        direction === 'ascending'
          ? opacityGradientFillSvg(root, color, leftX, rightX, `cellshape-${uniqueId}`)
          : opacityGradientFillSvg(root, color, rightX, leftX, `cellshape-${uniqueId}`)
      root.append(svgEl('polygon', { points, fill }))
      return
    }
    case 'arrowLeft':
    case 'arrowRight':
    case 'arrowLeftGradient':
    case 'arrowRightGradient': {
      const direction: ArrowDirection = shapeType === 'arrowLeft' || shapeType === 'arrowLeftGradient' ? 'left' : 'right'
      const arrow = arrowVertices(rect, direction)
      const points = arrow.points.map((p) => `${p.x},${p.y}`).join(' ')
      const isGradient = shapeType === 'arrowLeftGradient' || shapeType === 'arrowRightGradient'
      const fill = isGradient ? opacityGradientFillSvg(root, color, arrow.tailX, arrow.headX, `cellshape-${uniqueId}`) : color
      root.append(svgEl('polygon', { points, fill }))
      return
    }
    case 'lineGradientLeftSolid':
    case 'lineGradientRightSolid': {
      const barRect = gradientLineRect(rect)
      const fill =
        shapeType === 'lineGradientLeftSolid'
          ? opacityGradientFillSvg(root, color, barRect.x + barRect.width, barRect.x, `cellshape-${uniqueId}`)
          : opacityGradientFillSvg(root, color, barRect.x, barRect.x + barRect.width, `cellshape-${uniqueId}`)
      root.append(svgEl('rect', { x: barRect.x, y: barRect.y, width: barRect.width, height: barRect.height, fill }))
      return
    }
    default:
      shapeType satisfies never // Prompt 180: every CellShapeType has a case
  }
}

export async function exportPanelToSvg(
  panel: FigurePanelRow,
  rows: FigureRowRow[],
  cellsByRow: Map<string, FigureCellRow[]>,
  groupsById: Map<string, CellGroupRow>,
  shapes: PanelShapeRow[],
  layoutOut?: ExportLayoutRecord,
  // Prompt 306 (AF-2): the Suggestions card draws a proposed figure whose new crops exist only in memory: this says which image each crop cell is drawn from
  sourceImageFor?: (annotationId: string) => Promise<ImageRow | null>
): Promise<SvgExportResult> {
  const layout = computeLayout(panel, rows, cellsByRow, groupsById, exportLineWidthMeasurer)
  const totalWidth = layout.columnX[panel.column_count]
  const totalHeight = layout.rowY[rows.length]
  // §10.7.5.1 — room for OUTWARD middle ticks that reach past the panel's bounds (none = exactly today's size and viewBox).
  const bleed = panelInkBleed(rows, cellsByRow, groupsById, layout, totalWidth, totalHeight, getSvgMeasureCtx())
  const root = svgEl('svg', {
    width: totalWidth + bleed.left + bleed.right,
    height: totalHeight + bleed.top + bleed.bottom,
    viewBox: `${-bleed.left} ${-bleed.top} ${totalWidth + bleed.left + bleed.right} ${totalHeight + bleed.top + bleed.bottom}`,
    xmlns: SVG_NS
  })
  const decodeCache: DecodeCache = new Map() // one per export call — never shared with a PNG export run
  startLayoutRecord(layoutOut, 1, bleed, totalWidth + bleed.left + bleed.right, totalHeight + bleed.top + bleed.bottom)
  let failedCropCells = 0
  let sourceChangedSinceLock = false
  const lockSnapshots = lockSnapshotsFor(panel)

  // §10.7.10 — cell fills: ONE pass before any cell content or border (a merged cell fills its whole rectangle; no fill
  // paints nothing), so every text, crop, border and bracket below sits on top of every fill.
  for (const fill of cellFillRects(rows, cellsByRow, groupsById, layout)) {
    root.append(svgEl('rect', { x: fill.rect.x, y: fill.rect.y, width: fill.rect.width, height: fill.rect.height, fill: fill.color }))
  }

  for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    const row = rows[rowIndex]
    const cells = (cellsByRow.get(row.id) ?? []).filter((c) => isLayoutVisible(c, groupsById))
    for (const cell of cells) {
      // §10.3.1 — cellPixelRect now returns the FULL rect (including a row-spanning merge's true,
      // summed height), so rect.y/rect.height replace the old separate layout.rowY[rowIndex]/
      // layout.rowHeights[rowIndex] lookups (which only ever gave the cell's own starting row's
      // height — wrong for a vertical merge).
      const rect: ExportRect = cellPixelRect(cell, layout, rowIndex)
      const style = parseCellStyle(cell.style_json)

      if (cell.content_type === 'text' && cell.text_value !== null) {
        const resolved = await resolveCellText(cell, cells, layout, rowIndex)
        if (resolved.kind === 'mwLabels' && resolved.mwLabels) {
          recordMwLabels(layoutOut, cell, resolved.mwLabels)
          drawMwLabelsSvg(root, cell, resolved.mwLabels, rect, mwUnitRoom(cell, rowIndex, rows, panel), panel, resolved.labelSide ?? 'right')
        } else if (resolved.kind === 'plain' && resolved.displayText !== undefined) {
          drawCellTextSvg(root, resolved.displayText, rect, resolved.ownText ? style : { ...style, styleRanges: [] })
        }
      } else if (cell.content_type === 'crop' && cell.crop_annotation_id && cell.crop_frame_json && cell.frame_height_px !== null) {
        const shownHeight = cropCellHeightPx(cell, rect.width)! // Prompt 177 (CG-4): the crop's height at this width (the stored height at rest)
        const drawnAt = { x: rect.x, y: rect.y + verticalOffsetFor(style.verticalAlign, rect.height, shownHeight), width: rect.width, height: shownHeight }
        const record = layoutOut ? { cellId: cell.id, rowIndex, columnStart: cell.column_start, rect: drawnAt, cellWidth: rect.width, rendered: false, cropOutputPxPerFigureUnit: CROP_EXPORT_SCALE } : null
        if (record) layoutOut?.crops.push(record)
        try {
          const sourceImage = sourceImageFor ? await sourceImageFor(cell.crop_annotation_id) : await window.api.cropBrowser.resolveSourceImage(cell.crop_annotation_id)
          if (sourceImage) {
            const snapshot: FigureCropLockSnapshot | undefined = lockSnapshots[cell.id]
            if (snapshot && snapshot.content_hash !== sourceImage.content_hash) sourceChangedSinceLock = true
            const frame = JSON.parse(snapshot?.crop_frame_json ?? cell.crop_frame_json) as CropFrame
            const bitmap = await renderFigureCellFrameForExport(sourceImage, frame, rect.width, shownHeight, decodeCache, snapshot, CROP_EXPORT_SCALE)
            const blob = await bitmap.convertToBlob({ type: 'image/png' })
            const pngDataUrl = await blobToDataUrl(blob)
            const drawY = rect.y + verticalOffsetFor(style.verticalAlign, rect.height, shownHeight)
            root.append(svgEl('image', { x: rect.x, y: drawY, width: rect.width, height: shownHeight, href: pngDataUrl }))
            if (record) record.rendered = true
          }
        } catch {
          // A source image this Canvas-based pipeline can't decode (e.g. a TIFF original — see this
          // file's header comment) shouldn't take down the whole panel's export — skip just this
          // cell (left blank; its own borders/bracket below still draw normally) and count it.
          failedCropCells++
        }
      }

      // §4.1 rev — per-edge color/thickness (§10.7.5), not the old shared style.borders.color/
      // .thickness (which no longer exist on CellBorders at all).
      for (const edge of ['top', 'left', 'bottom', 'right'] as const) {
        const eb = style.borders[edge]
        // The edge's tick mark: independent of its line, drawn with the edge's colour, thickness and dash right after the line.
        const drawTickMark = (): void => {
          const tickMark = borderTickFor(edge, rect, rect.y, rect.height, style.borders)
          if (!tickMark) return
          root.append(
            svgEl('line', {
              x1: tickMark.x1,
              y1: tickMark.y1,
              x2: tickMark.x2,
              y2: tickMark.y2,
              stroke: eb.color,
              'stroke-width': eb.thickness,
              'stroke-dasharray': eb.dashed ? '4,3' : undefined,
              'stroke-linecap': 'square'
            })
          )
        }
        if (eb.lengthPct <= 0) {
          drawTickMark()
          continue
        }
        const coords = borderLineFor(edge, rect, rect.y, rect.height, style.borders)
        root.append(
          svgEl('line', {
            x1: coords.x1,
            y1: coords.y1,
            x2: coords.x2,
            y2: coords.y2,
            stroke: eb.color,
            'stroke-width': eb.thickness,
            'stroke-dasharray': eb.dashed ? '4,3' : undefined,
            // Corner-join fix — see FigureGridCanvas.tsx's drawCellBorders own identical comment
            // for the full reasoning; kept in sync so export can never visually diverge.
            'stroke-linecap': 'square'
          })
        )
        if (cell.bracket_value) {
          const [tick1, tick2] = bracketTicksFor(edge, coords, cell.bracket_value)
          for (const tick of [tick1, tick2]) {
            root.append(svgEl('line', { x1: tick.x1, y1: tick.y1, x2: tick.x2, y2: tick.y2, stroke: eb.color, 'stroke-width': eb.thickness }))
          }
        }
        drawTickMark()
      }
      // §10.7.9 — the Shapes ▾ palette's own marker, same layer/order as the border edges just
      // above (order relative to them doesn't matter — see cornerTriangleVertices' own comment).
      // Same shared geometry function FigureGridCanvas.tsx's on-screen drawCellShape and
      // drawCellShapeCanvas below both use, so all three surfaces can never visually disagree.
      if (cell.cell_shape_type) {
        drawCellShapeSvg(root, cell.cell_shape_type, cell.cell_shape_color ?? '#000000', rect, cell.id)
      }
    }
  }

  // §10.6 — shapes render as a whole separate pass AFTER every cell's own content/borders, always
  // on top, in panel_shapes.created_at order (oldest first — the caller's own query already
  // ordered them; appended to the SVG document in that same order, so later elements paint on top
  // of earlier ones per normal SVG document-order stacking).
  // §10.6.2 - a chart shape draws through the shared chart layout (vector lines / rects / text), the same model the canvas and PNG use.
  const chartCellWidths = cellWidthLookup(rows, cellsByRow, groupsById, layout)
  for (const shape of shapes) {
    if (shape.shape_type === 'chart') drawChartSvg(root, shape, chartModelForRow(shape, { lanePlotWidth: laneWidthFor(shape, chartCellWidths) }), parsePanelShapeStyle(shape.style_json))
    else drawPanelShapeSvg(root, shape)
  }

  return { svg: new XMLSerializer().serializeToString(root), failedCropCells, sourceChangedSinceLock }
}

// ============================== PNG ==============================

function drawLineCanvas(ctx: OffscreenCanvasRenderingContext2D, coords: LineCoords, color: string, thickness: number, dashed: boolean): void {
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = thickness
  ctx.setLineDash(dashed ? [4, 3] : [])
  // Corner-join fix — see FigureGridCanvas.tsx's drawCellBorders own identical comment.
  ctx.lineCap = 'square'
  ctx.beginPath()
  ctx.moveTo(coords.x1, coords.y1)
  ctx.lineTo(coords.x2, coords.y2)
  ctx.stroke()
  ctx.restore()
}

// §10.7.9 — dispatches a cell's own cell_shape_type to the correct geometry + fill for PNG export,
// the OffscreenCanvasRenderingContext2D equivalent of FigureGridCanvas.tsx's own on-screen
// drawCellShape and this file's own drawCellShapeSvg above — kept in sync so all three surfaces
// can never visually diverge. figureLayout.ts's shared opacityGradientFill works unchanged here
// (its own `ctx` parameter is a minimal structural type satisfied by BOTH CanvasRenderingContext2D
// and OffscreenCanvasRenderingContext2D — no separate PNG-specific gradient helper needed).
function drawCellShapeCanvas(ctx: OffscreenCanvasRenderingContext2D, shapeType: CellShapeType, color: string, rect: ExportRect): void {
  if (isLineCellShapeType(shapeType)) {
    strokeLineCellShape(ctx, shapeType, color, rect) // Prompt 180: same path and weight as on screen and in the SVG
    return
  }
  switch (shapeType) {
    case 'triangleAscending':
    case 'triangleDescending':
    case 'triangleAscendingGradient':
    case 'triangleDescendingGradient': {
      const direction: TriangleDirection = shapeType === 'triangleAscending' || shapeType === 'triangleAscendingGradient' ? 'ascending' : 'descending'
      const vertices = cornerTriangleVertices(rect, direction)
      ctx.beginPath()
      ctx.moveTo(vertices[0].x, vertices[0].y)
      ctx.lineTo(vertices[1].x, vertices[1].y)
      ctx.lineTo(vertices[2].x, vertices[2].y)
      ctx.closePath()
      const isGradient = shapeType === 'triangleAscendingGradient' || shapeType === 'triangleDescendingGradient'
      if (isGradient) {
        const leftX = vertices[0].x
        const rightX = vertices[1].x
        ctx.fillStyle = direction === 'ascending' ? opacityGradientFill(ctx, color, leftX, rightX) : opacityGradientFill(ctx, color, rightX, leftX)
      } else {
        ctx.fillStyle = color
      }
      ctx.fill()
      return
    }
    case 'arrowLeft':
    case 'arrowRight':
    case 'arrowLeftGradient':
    case 'arrowRightGradient': {
      const direction: ArrowDirection = shapeType === 'arrowLeft' || shapeType === 'arrowLeftGradient' ? 'left' : 'right'
      const arrow = arrowVertices(rect, direction)
      ctx.beginPath()
      ctx.moveTo(arrow.points[0].x, arrow.points[0].y)
      for (let i = 1; i < arrow.points.length; i++) ctx.lineTo(arrow.points[i].x, arrow.points[i].y)
      ctx.closePath()
      const isGradient = shapeType === 'arrowLeftGradient' || shapeType === 'arrowRightGradient'
      ctx.fillStyle = isGradient ? opacityGradientFill(ctx, color, arrow.tailX, arrow.headX) : color
      ctx.fill()
      return
    }
    case 'lineGradientLeftSolid':
    case 'lineGradientRightSolid': {
      const barRect = gradientLineRect(rect)
      ctx.fillStyle =
        shapeType === 'lineGradientLeftSolid'
          ? opacityGradientFill(ctx, color, barRect.x + barRect.width, barRect.x)
          : opacityGradientFill(ctx, color, barRect.x, barRect.x + barRect.width)
      ctx.fillRect(barRect.x, barRect.y, barRect.width, barRect.height)
      return
    }
    default:
      shapeType satisfies never // Prompt 180: every CellShapeType has a case
  }
}

function drawCellTextCanvas(ctx: OffscreenCanvasRenderingContext2D, displayText: string, rect: ExportRect, style: CellStyle): void {
  const { lines, wholeCellFontSize } = layoutTextLines(ctx, displayText, rect, style)

  ctx.save()
  // 10.7.7.1: a rotated word with Allow overlap is never clipped to its cell.
  if (!isOverlapActive(style.angle, style.allowOverlap)) {
    ctx.beginPath()
    ctx.rect(rect.x, rect.y, rect.width, rect.height)
    ctx.clip()
  }
  // §10.7.7 — corrected from the cell's own geometric center to rotationPivot's own
  // alignment-dependent text-edge anchor — see drawCellTextSvg's identical comment for the full
  // reasoning; kept in sync so PNG export can never visually diverge from SVG export or on-screen.
  if (style.angle !== 0) {
    const pivot = rotationPivot(rect, rect.y, rect.height, displayText, style, { lines })
    applyRotationToContext(ctx, style.angle, pivot)
  }
  ctx.textAlign = 'left' // alignment now handled once via each line's own lineStartX, not per fillText call
  ctx.textBaseline = 'alphabetic' // inkCenteredBaselineY — see FigureGridCanvas.tsx's drawCellText for the full reasoning

  for (const line of lines) {
    for (const run of line.runs) {
      if (run.text.length === 0) continue
      // §10.7.11 — per-run colour / weight / style / underline, resolved by the shared layout (the same values the SVG
      // exporter and the screen use).
      ctx.fillStyle = run.color
      ctx.font = `${run.italic ? 'italic ' : ''}${run.bold ? 'bold ' : ''}${run.fontSize}px ${style.fontFamily}`
      ctx.fillText(run.text, run.x, line.baselineY + run.baselineShiftPx)
      if (run.underline && run.width > 0) {
        const underlineY = line.baselineY + wholeCellFontSize * 0.15
        ctx.beginPath()
        ctx.strokeStyle = run.color
        ctx.lineWidth = Math.max(1, wholeCellFontSize / 14)
        ctx.moveTo(run.x, underlineY)
        ctx.lineTo(run.x + run.width, underlineY)
        ctx.stroke()
      }
    }
  }
  ctx.restore()
}

// Mirrored layout — see drawMwLabels's identical comment in FigureGridCanvas.tsx (the on-screen
// equivalent) for the full reasoning; kept in exact sync so export can never visually diverge.
// §8.4.2 — colour/font now come from resolveMwLabelStyle (figureCellStyle.ts), not hardcoded
// '#000000'/`${panel.mw_label_font_size}px sans-serif` — see drawMwLabels's identical comment in
// FigureGridCanvas.tsx for the full reasoning; kept in sync so export can never visually diverge.
function drawMwLabelsCanvas(
  ctx: OffscreenCanvasRenderingContext2D,
  cell: FigureCellRow,
  labels: ResolvedBoundAnnotation['markLabels'],
  rect: ExportRect,
  room: MwLabelLayoutInput['room'],
  panel: FigurePanelRow,
  labelSide: SideRelativeToImage
): void {
  const mwStyle = resolveMwLabelStyle(cell, panel)
  ctx.save()
  ctx.fillStyle = mwStyle.color
  ctx.strokeStyle = mwStyle.color
  ctx.lineWidth = 1
  ctx.setLineDash([])
  ctx.textBaseline = 'alphabetic'
  ctx.font = `${mwStyle.fontStyle === 'italic' ? 'italic ' : ''}${mwStyle.fontWeight === 'bold' ? 'bold ' : ''}${mwStyle.fontSize}px ${mwStyle.fontFamily}`
  // Prompt 335 (FU-5): texts and places come from the one shared layout, the same on screen, in the PNG and in the SVG
  const layout = layoutMwLabels({
    labels, position: asMwUnitPosition(panel.mw_unit_position), rect, labelSide, room, fontSize: mwStyle.fontSize,
    pointerWidth: panel.mw_pointer_width, labelSpacing: panel.mw_label_spacing, measure: (t) => ctx.measureText(t).width
  })
  ctx.textAlign = layout.align
  for (const label of layout.labels) {
    ctx.beginPath()
    ctx.moveTo(label.tickX1, label.y)
    ctx.lineTo(label.tickX2, label.y)
    ctx.stroke()
    ctx.fillText(label.text, layout.labelX, inkCenteredBaselineY(ctx, label.text, label.y))
  }
  if (layout.unit) ctx.fillText(layout.unit.text, layout.unit.x, inkCenteredBaselineY(ctx, layout.unit.text, layout.unit.y))
  ctx.restore()
}

// §10.6.1 (row 46) — the PNG equivalent of drawPanelShapeTextSvg above / FigureGridCanvas.tsx's
// own on-screen drawShapeText, all three built on figureCellStyle.ts's shared layoutTextLines.
// Draws in the CALLER's already-translated+rotated local frame, same convention as this file's own
// line/arrow segment drawing just above.
function drawPanelShapeTextCanvas(ctx: OffscreenCanvasRenderingContext2D, text: string, localRect: { x: number; y: number; width: number; height: number }, style: PanelShapeStyle): void {
  const layoutStyle = panelShapeTextLayoutStyle(style)
  const { lines, wholeCellFontSize } = layoutTextLines(ctx, text, localRect, layoutStyle)
  ctx.save()
  ctx.fillStyle = style.textColor
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  for (const line of lines) {
    for (const run of line.runs) {
      if (run.text.length === 0) continue
      ctx.font = `${style.textFontStyle === 'italic' ? 'italic ' : ''}${style.textFontWeight === 'bold' ? 'bold ' : ''}${run.fontSize}px ${style.textFontFamily}`
      ctx.fillText(run.text, run.x, line.baselineY + run.baselineShiftPx)
    }
    if (style.textDecoration === 'underline' && line.totalWidth > 0) {
      const underlineY = line.baselineY + wholeCellFontSize * 0.15
      ctx.beginPath()
      ctx.strokeStyle = style.textColor
      ctx.lineWidth = Math.max(1, wholeCellFontSize / 14)
      ctx.moveTo(line.lineStartX, underlineY)
      ctx.lineTo(line.lineStartX + line.totalWidth, underlineY)
      ctx.stroke()
    }
  }
  ctx.restore()
}

// §10.6/§10.6.1 — same algorithm as drawPanelShapeSvg above / FigureGridCanvas.tsx's own
// on-screen drawPanelShape, expressed via Canvas 2D's translate/rotate/translate-back around the
// shape's own centre (OffscreenCanvasRenderingContext2D has no SVG-style pivot-point transform
// shorthand, unlike drawPanelShapeSvg above). Line/Arrow stroke a segment in the LOCAL frame
// (already translated+rotated), from (-width/2,0) to (width/2,0) — the same local-frame
// construction the on-screen version and the SVG version's own unrotated-endpoints both use, kept
// in sync so all three surfaces can never visually diverge.
//
// Row 46 (§10.6.1) — 'textBox' falls through into the SAME roundRect border/fill path Rectangle
// already uses (unchanged), then additionally draws its own text via drawPanelShapeTextCanvas
// above, in this function's own local frame.
function drawPanelShapeCanvas(ctx: OffscreenCanvasRenderingContext2D, shape: PanelShapeRow): void {
  const style = parsePanelShapeStyle(shape.style_json)
  const cx = shape.x + shape.width / 2
  const cy = shape.y + shape.height / 2
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate((shape.rotation_deg * Math.PI) / 180)

  if (shape.shape_type === 'line' || shape.shape_type === 'arrow') {
    ctx.beginPath()
    ctx.moveTo(-shape.width / 2, 0)
    ctx.lineTo(shape.shape_type === 'arrow' ? arrowShaftEndX(-shape.width / 2, shape.width / 2, style.borderThickness, arrowHeadSizeOf(style)) : shape.width / 2, 0)
    ctx.strokeStyle = style.borderColor
    ctx.lineWidth = style.borderThickness
    ctx.lineCap = 'butt'
    ctx.setLineDash(style.borderDashed ? [4, 3] : [])
    ctx.stroke()
    if (shape.shape_type === 'arrow') {
      const head = arrowheadTriangle(style.borderThickness, arrowHeadSizeOf(style))
      const end = { x: shape.width / 2, y: 0 }
      ctx.beginPath()
      ctx.moveTo(end.x + head.tip.x, end.y + head.tip.y)
      ctx.lineTo(end.x + head.base1.x, end.y + head.base1.y)
      ctx.lineTo(end.x + head.base2.x, end.y + head.base2.y)
      ctx.closePath()
      ctx.fillStyle = style.borderColor
      ctx.setLineDash([])
      ctx.fill()
    }
    ctx.restore()
    return
  }

  ctx.beginPath()
  if (shape.shape_type === 'oval') {
    ctx.ellipse(0, 0, shape.width / 2, shape.height / 2, 0, 0, Math.PI * 2)
  } else {
    const radius = clampPanelShapeCornerRadius(shape.width, shape.height, style.cornerRadius)
    ctx.roundRect(-shape.width / 2, -shape.height / 2, shape.width, shape.height, radius)
  }
  if (style.fill !== null) {
    ctx.fillStyle = style.fill
    ctx.fill()
  }
  ctx.strokeStyle = style.borderColor
  ctx.lineWidth = style.borderThickness
  ctx.setLineDash(style.borderDashed ? [4, 3] : [])
  ctx.stroke()
  if (shape.shape_type === 'textBox' && shape.text_value) {
    drawPanelShapeTextCanvas(ctx, shape.text_value, { x: -shape.width / 2, y: -shape.height / 2, width: shape.width, height: shape.height }, style)
  }
  ctx.restore()
}

export interface PngExportResult {
  blob: Blob
  failedCropCells: number
  sourceChangedSinceLock: boolean
  scale: number // Prompt 234: the pixel density it was drawn at (CROP_EXPORT_SCALE unless the caller chose another)
  width: number
  height: number
}

// Prompt 234 (AI-21): the figure picture for the AI assistant is drawn by this SAME function at another density. Without options (every export, copy, Gallery and
// preview caller) nothing changes: CROP_EXPORT_SCALE. `scale` fixes the density; `maxLongEdgePx` picks the density that makes the long edge at most that many pixels,
// never above `maxScale` (a small figure is not enlarged further).
export interface PngExportOptions {
  scale?: number
  maxLongEdgePx?: number
  maxScale?: number
  background?: 'transparent' | 'white' // BG-2: default white
}

export function pngExportScale(inkWidth: number, inkHeight: number, options?: PngExportOptions): number {
  if (options?.scale !== undefined && options.scale > 0) return options.scale
  if (options?.maxLongEdgePx !== undefined && options.maxLongEdgePx > 0) {
    const longEdge = Math.max(1, inkWidth, inkHeight)
    return Math.min(options.maxScale ?? CROP_EXPORT_SCALE, Math.floor((options.maxLongEdgePx / longEdge) * 10000) / 10000)
  }
  return CROP_EXPORT_SCALE // [design decision, §10.9] — 3x pixel density
}

export async function exportPanelToPng(
  panel: FigurePanelRow,
  rows: FigureRowRow[],
  cellsByRow: Map<string, FigureCellRow[]>,
  groupsById: Map<string, CellGroupRow>,
  shapes: PanelShapeRow[],
  layoutOut?: ExportLayoutRecord,
  options?: PngExportOptions
): Promise<PngExportResult> {
  const layout = computeLayout(panel, rows, cellsByRow, groupsById, exportLineWidthMeasurer)
  const totalWidth = layout.columnX[panel.column_count]
  const totalHeight = layout.rowY[rows.length]
  // §10.7.5.1 — room for OUTWARD middle ticks that reach past the panel's bounds (none = exactly today's canvas).
  const bleed = panelInkBleed(rows, cellsByRow, groupsById, layout, totalWidth, totalHeight, getSvgMeasureCtx())
  const exportScale = pngExportScale(totalWidth + bleed.left + bleed.right, totalHeight + bleed.top + bleed.bottom, options)
  const canvas = new OffscreenCanvas(
    Math.max(1, Math.round((totalWidth + bleed.left + bleed.right) * exportScale)),
    Math.max(1, Math.round((totalHeight + bleed.top + bleed.bottom) * exportScale))
  )
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Failed to get a 2D context for PNG export')
  fillFigurePngBackground(ctx, canvas.width, canvas.height, options?.background) // EX-2 / BG-2: white unless the caller asks for transparent (Settings > Export `Figure background`)
  ctx.scale(exportScale, exportScale)
  ctx.translate(bleed.left, bleed.top)
  const decodeCache: DecodeCache = new Map() // separate instance from SVG export's own — §6.1
  startLayoutRecord(layoutOut, exportScale, bleed, canvas.width, canvas.height)
  let failedCropCells = 0
  let sourceChangedSinceLock = false
  const lockSnapshots = lockSnapshotsFor(panel)

  // §10.7.10 — the same single fill pass as the SVG exporter, before any content or border.
  for (const fill of cellFillRects(rows, cellsByRow, groupsById, layout)) {
    ctx.fillStyle = fill.color
    ctx.fillRect(fill.rect.x, fill.rect.y, fill.rect.width, fill.rect.height)
  }

  for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    const row = rows[rowIndex]
    const cells = (cellsByRow.get(row.id) ?? []).filter((c) => isLayoutVisible(c, groupsById))
    for (const cell of cells) {
      // §10.3.1 — rect.y/rect.height now come straight from cellPixelRect (row-span-aware), not
      // the old separate layout.rowY[rowIndex]/layout.rowHeights[rowIndex] lookups.
      const rect: ExportRect = cellPixelRect(cell, layout, rowIndex)
      const style = parseCellStyle(cell.style_json)

      if (cell.content_type === 'text' && cell.text_value !== null) {
        const resolved = await resolveCellText(cell, cells, layout, rowIndex)
        if (resolved.kind === 'mwLabels' && resolved.mwLabels) {
          recordMwLabels(layoutOut, cell, resolved.mwLabels)
          drawMwLabelsCanvas(ctx, cell, resolved.mwLabels, rect, mwUnitRoom(cell, rowIndex, rows, panel), panel, resolved.labelSide ?? 'right')
        } else if (resolved.kind === 'plain' && resolved.displayText !== undefined) {
          drawCellTextCanvas(ctx, resolved.displayText, rect, resolved.ownText ? style : { ...style, styleRanges: [] })
        }
      } else if (cell.content_type === 'crop' && cell.crop_annotation_id && cell.crop_frame_json && cell.frame_height_px !== null) {
        const shownHeight = cropCellHeightPx(cell, rect.width)! // Prompt 177 (CG-4): the crop's height at this width (the stored height at rest)
        const drawnAt = { x: rect.x, y: rect.y + verticalOffsetFor(style.verticalAlign, rect.height, shownHeight), width: rect.width, height: shownHeight }
        const record = layoutOut ? { cellId: cell.id, rowIndex, columnStart: cell.column_start, rect: drawnAt, cellWidth: rect.width, rendered: false, cropOutputPxPerFigureUnit: exportScale } : null
        if (record) layoutOut?.crops.push(record)
        try {
          const sourceImage = await window.api.cropBrowser.resolveSourceImage(cell.crop_annotation_id)
          if (sourceImage) {
            const snapshot: FigureCropLockSnapshot | undefined = lockSnapshots[cell.id]
            if (snapshot && snapshot.content_hash !== sourceImage.content_hash) sourceChangedSinceLock = true
            const frame = JSON.parse(snapshot?.crop_frame_json ?? cell.crop_frame_json) as CropFrame
            // EX-1: rendered at the export resolution and drawn into its figure-unit rectangle under ctx.scale(exportScale) = one source -> output resampling
            const bitmap = await renderFigureCellFrameForExport(sourceImage, frame, rect.width, shownHeight, decodeCache, snapshot, exportScale)
            const drawY = rect.y + verticalOffsetFor(style.verticalAlign, rect.height, shownHeight)
            ctx.drawImage(bitmap, rect.x, drawY, rect.width, shownHeight)
            if (record) record.rendered = true
          }
        } catch {
          // See exportPanelToSvg's identical catch — same reasoning, kept in sync.
          failedCropCells++
        }
      }

      // §4.1 rev — per-edge color/thickness (§10.7.5), not the old shared style.borders.color/
      // .thickness (which no longer exist on CellBorders at all).
      for (const edge of ['top', 'left', 'bottom', 'right'] as const) {
        const eb = style.borders[edge]
        // The edge's tick mark: independent of its line, drawn with the edge's colour, thickness and dash right after the line.
        const drawTickMark = (): void => {
          const tickMark = borderTickFor(edge, rect, rect.y, rect.height, style.borders)
          if (tickMark) drawLineCanvas(ctx, tickMark, eb.color, eb.thickness, eb.dashed)
        }
        if (eb.lengthPct <= 0) {
          drawTickMark()
          continue
        }
        const coords = borderLineFor(edge, rect, rect.y, rect.height, style.borders)
        drawLineCanvas(ctx, coords, eb.color, eb.thickness, eb.dashed)
        if (cell.bracket_value) {
          const [tick1, tick2] = bracketTicksFor(edge, coords, cell.bracket_value)
          drawLineCanvas(ctx, tick1, eb.color, eb.thickness, false)
          drawLineCanvas(ctx, tick2, eb.color, eb.thickness, false)
        }
        drawTickMark()
      }
      // §10.7.9 — same shared dispatch/geometry as the SVG exporter/on-screen draw pass above.
      if (cell.cell_shape_type) {
        drawCellShapeCanvas(ctx, cell.cell_shape_type, cell.cell_shape_color ?? '#000000', rect)
      }
    }
  }

  // §10.6 — shapes render as a whole separate pass AFTER every cell's own content/borders, always
  // on top, in panel_shapes.created_at order (oldest first, so a later shape's own draw call
  // paints over an earlier one at any overlap — plain 2D canvas painter's-algorithm stacking).
  const chartCellWidths = cellWidthLookup(rows, cellsByRow, groupsById, layout)
  for (const shape of shapes) {
    if (shape.shape_type === 'chart') drawChartCanvas(ctx, shape, chartModelForRow(shape, { lanePlotWidth: laneWidthFor(shape, chartCellWidths) }), parsePanelShapeStyle(shape.style_json), false)
    else drawPanelShapeCanvas(ctx, shape)
  }

  return { blob: await canvas.convertToBlob({ type: 'image/png' }), failedCropCells, sourceChangedSinceLock, scale: exportScale, width: canvas.width, height: canvas.height }
}
