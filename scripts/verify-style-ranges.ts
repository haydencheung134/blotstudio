// §10.7.11 (rev 205) — pure checks for mixed formatting inside one cell: effectiveStyleAt, applyRangeStyle (split / merge /
// normalise / toggle off), the whole-cell clear, range alignment through edits (including Greek substitution), and the run-aware
// layout: wrapping, row height and rotated height must agree. Plain node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-style-ranges.js
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  applyRangeStyle,
  clearStyleProps,
  effectiveStyleAt,
  normaliseStyleRanges,
  sanitiseStyleRanges,
  selectionAll,
  selectionColor,
  splitLineIntoRuns,
  type AmbientStyle,
  type StyleRange
} from '../src/shared/styleRanges'
import { shiftRangesAcrossEdit } from '../src/shared/verticalScriptRanges'
import { substituteGreekWithRanges } from '../src/shared/greekSubstitution'
import { computeLayout, type LineWidthMeasurer } from '../src/shared/figureLayout'
import { layoutTextLines, measureStyledWidth, parseCellStyle, type MeasureCtx } from '../src/shared/figureCellStyle'
import type { CellGroupRow, FigureCellRow, FigurePanelRow, FigureRowRow } from '../src/shared/figurePanelTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
// Order-insensitive deep equality (a range's keys may be stored in any order).
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([x], [y]) => x.localeCompare(y))) : v
  )
const same = (a: unknown, b: unknown): boolean => canonical(a) === canonical(b)
const near = (a: number, b: number, eps = 1e-6): boolean => Math.abs(a - b) <= eps

const WHOLE: AmbientStyle = { color: '#000000', fontWeight: 'normal', fontStyle: 'normal', textDecoration: 'none' }
const RED = '#ff0000'
const BLUE = '#0000ff'

// ---------- effectiveStyleAt: the single source of truth ----------
{
  const ranges: StyleRange[] = [{ start: 2, end: 5, color: RED, bold: true }, { start: 7, end: 9, underline: true }]
  assert(same(effectiveStyleAt(0, ranges, WHOLE), { color: '#000000', bold: false, italic: false, underline: false }), 'outside every range: the whole-cell style')
  assert(same(effectiveStyleAt(2, ranges, WHOLE), { color: RED, bold: true, italic: false, underline: false }), 'inside: the range over the whole-cell style')
  assert(effectiveStyleAt(5, ranges, WHOLE).color === '#000000', 'the end offset is exclusive')
  assert(effectiveStyleAt(8, ranges, WHOLE).underline && effectiveStyleAt(8, ranges, WHOLE).color === '#000000', 'a property the range does not set falls through')
  const boldCell: AmbientStyle = { ...WHOLE, fontWeight: 'bold' }
  assert(effectiveStyleAt(3, [{ start: 2, end: 5, bold: false }], boldCell).bold === false, 'explicit bold:false switches an ambient bold OFF')
  assert(effectiveStyleAt(0, [], { ...WHOLE, textDecoration: 'underline', fontStyle: 'italic' }).underline, 'no ranges: the ambient is the answer')
}

// ---------- applyRangeStyle: split, merge, normalise, toggle off ----------
{
  // colour a middle span of text with no ranges
  let r = applyRangeStyle([], 2, 5, { color: RED }, WHOLE)
  assert(same(r, [{ start: 2, end: 5, color: RED }]), `a fresh range: ${JSON.stringify(r)}`)
  // a second property over an overlapping span SPLITS the existing range
  r = applyRangeStyle(r, 4, 8, { bold: true }, WHOLE)
  assert(same(r, [{ start: 2, end: 4, color: RED }, { start: 4, end: 5, color: RED, bold: true }, { start: 5, end: 8, bold: true }]), `split at the overlap: ${JSON.stringify(r)}`)
  // adjacent equal ranges merge
  const merged = applyRangeStyle([{ start: 0, end: 3, color: RED }], 3, 6, { color: RED }, WHOLE)
  assert(same(merged, [{ start: 0, end: 6, color: RED }]), `adjacent equal ranges merge: ${JSON.stringify(merged)}`)
  // a patch equal to the ambient leaves nothing behind (and removes what was there)
  assert(same(applyRangeStyle([], 0, 4, { color: '#000000', bold: false }, WHOLE), []), 'a range equal to the ambient style is dropped')
  assert(same(applyRangeStyle([{ start: 1, end: 3, color: RED }], 1, 3, { color: '#000000' }, WHOLE), []), 'setting the ambient colour back removes the range')
  // toggle off: the whole selection already bold -> bold:false removes the range
  const boldRange = applyRangeStyle([], 2, 6, { bold: true }, WHOLE)
  assert(selectionAll(boldRange, 2, 6, WHOLE, (s) => s.bold), 'the whole selection is bold')
  assert(same(applyRangeStyle(boldRange, 2, 6, { bold: false }, WHOLE), []), 'toggling off leaves no range')
  // partial toggle-off leaves the remainders
  assert(same(applyRangeStyle(boldRange, 3, 5, { bold: false }, WHOLE), [{ start: 2, end: 3, bold: true }, { start: 5, end: 6, bold: true }]), 'toggling off the middle keeps both remainders')
  // a span covering several ranges and a gap
  const many = applyRangeStyle([{ start: 0, end: 2, bold: true }, { start: 4, end: 6, italic: true }], 1, 5, { color: BLUE }, WHOLE)
  assert(
    same(many, [{ start: 0, end: 1, bold: true }, { start: 1, end: 2, bold: true, color: BLUE }, { start: 2, end: 4, color: BLUE }, { start: 4, end: 5, italic: true, color: BLUE }, { start: 5, end: 6, italic: true }]),
    `several ranges and a gap: ${JSON.stringify(many)}`
  )
  // an ambient-bold cell: bold:true over a span is a no-op; bold:false is stored
  const boldCell: AmbientStyle = { ...WHOLE, fontWeight: 'bold' }
  assert(same(applyRangeStyle([], 0, 3, { bold: true }, boldCell), []), 'bold over an already-bold cell stores nothing')
  assert(same(applyRangeStyle([], 0, 3, { bold: false }, boldCell), [{ start: 0, end: 3, bold: false }]), 'bold:false over a bold cell is stored')
  assert(same(applyRangeStyle(boldRange, 5, 5, { color: RED }, WHOLE), boldRange), 'an empty span changes nothing')
  assert(same(normaliseStyleRanges([{ start: 3, end: 3, color: RED }, { start: 0, end: 2 }], WHOLE), []), 'empty and property-less ranges are dropped')
}

// ---------- whole-cell change clears the property from every range ----------
{
  const ranges: StyleRange[] = [{ start: 0, end: 3, color: RED, bold: true }, { start: 5, end: 7, color: BLUE }]
  const cleared = clearStyleProps(ranges, ['color'], WHOLE)
  assert(same(cleared, [{ start: 0, end: 3, bold: true }]), `colour cleared everywhere, bold kept: ${JSON.stringify(cleared)}`)
  assert(same(clearStyleProps(cleared, ['bold'], WHOLE), []), 'clearing the last property empties the list (the cell is uniform)')
  assert(selectionColor(ranges, 0, 3, WHOLE) === RED && selectionColor(ranges, 0, 7, WHOLE) === null, 'selection colour: shared or mixed (null)')
  assert(same(sanitiseStyleRanges([{ start: 1, end: 3, color: RED }, { start: 5, end: 2 }, 'x', null, { start: 'a' }]), [{ start: 1, end: 3, color: RED }]), 'corrupt stored ranges are ignored')
  assert(same(sanitiseStyleRanges(undefined), []), 'old rows have none')
}

// ---------- alignment through edits (typing / deleting / pasting / cutting) ----------
{
  const text = 'abcdefghij'
  const ranges: StyleRange[] = [{ start: 2, end: 5, color: RED }, { start: 7, end: 9, bold: true }]
  const shift = (next: string, r = ranges): StyleRange[] => shiftRangesAcrossEdit(r, text, next, { inheritInsertion: true })
  assert(same(shift('Xabcdefghij'), [{ start: 3, end: 6, color: RED }, { start: 8, end: 10, bold: true }]), 'insert before every range: all shift')
  // typing at the very START of a range does not join it; inside it does; at its END it does (Word-like)
  assert(same(shift('abXcdefghij'), [{ start: 3, end: 6, color: RED }, { start: 8, end: 10, bold: true }]), 'insert at a range start: the range shifts, the new text is not in it')
  assert(same(shift('abcXdefghij'), [{ start: 2, end: 6, color: RED }, { start: 8, end: 10, bold: true }]), 'insert inside a range: it joins')
  assert(same(shift('abcdeXfghij'), [{ start: 2, end: 6, color: RED }, { start: 8, end: 10, bold: true }]), 'insert at a range end: it joins')
  assert(same(shift('abcdefXghij'), [{ start: 2, end: 5, color: RED }, { start: 8, end: 10, bold: true }]), 'insert between ranges: joins neither')
  assert(same(shift('abcdefghijX'), ranges), 'insert at the end of the text after every range: nothing changes')
  // paste several characters inside a range
  assert(same(shift('abcXYZdefghij'), [{ start: 2, end: 8, color: RED }, { start: 10, end: 12, bold: true }]), 'pasting inside a range extends it by the pasted length')
  // delete spanning two ranges (cut 'efgh' -> from offset 4 to 8)
  const spanning = shift('abcdij')
  assert(same(spanning, [{ start: 2, end: 4, color: RED }, { start: 4, end: 5, bold: true }]), `a delete spanning both ranges clips each to what survives: ${JSON.stringify(spanning)}`)
  assert(same(shift('abcdj'), [{ start: 2, end: 4, color: RED }]), 'a delete that swallows the second range entirely drops it')
  assert(same(shift('abcdeghij'), [{ start: 2, end: 5, color: RED }, { start: 6, end: 8, bold: true }]), 'delete between ranges shifts the later one')
  assert(same(shift('abcdefghi'), [{ start: 2, end: 5, color: RED }, { start: 7, end: 9, bold: true }]), 'delete after every range: nothing changes')
  // delete a whole range (cut offsets 2..5): it disappears, no empty range is left behind
  assert(same(shift('abfghij').filter((r) => r.color === RED), []), 'a range deleted in full disappears')
  // replacing a selection that lies inside a range keeps the replacement in it; replacing across the boundary does not
  assert(same(shift('abcQdefghij').filter((r) => r.color === RED), [{ start: 2, end: 6, color: RED }]), 'insertion inside a range stays inside')
  const replaceInside = shiftRangesAcrossEdit([{ start: 2, end: 8, color: RED }], 'abcdefghij', 'abcXYhij', { inheritInsertion: true })
  assert(same(replaceInside, [{ start: 2, end: 6, color: RED }]), `replacing a selection wholly inside a range keeps the new text in it: ${JSON.stringify(replaceInside)}`)
  // the vertical-script rule is unchanged: default options never inherit
  assert(same(shiftRangesAcrossEdit([{ start: 2, end: 5, script: 'superscript' }], text, 'abcXdefghij'), [{ start: 2, end: 3, script: 'superscript' }, { start: 4, end: 6, script: 'superscript' }]), 'verticalScriptRanges keep their own no-inherit behaviour')
}

// ---------- Greek substitution keeps ranges aligned ----------
{
  const text = 'x \\alpha y \\beta z'
  const ranges: StyleRange[] = [{ start: 2, end: 8, color: RED }, { start: 12, end: 17, bold: true }]
  const out = substituteGreekWithRanges(text, ranges, { inheritInsertion: true })
  assert(out.text === 'x α y β z', `substituted text: ${out.text}`)
  assert(out.text.slice(out.ranges[0].start, out.ranges[0].end) === 'α' || out.text.slice(out.ranges[0].start, out.ranges[0].end) === 'α ', `the red range still covers the alpha: ${JSON.stringify(out.ranges)}`)
  assert(out.ranges[0].color === RED && out.ranges[0].start === 2, 'the first range starts at the same letter')
  const plain = substituteGreekWithRanges('a \\alpha b', [], { inheritInsertion: true })
  assert(plain.text === 'a α b' && plain.ranges.length === 0, 'no ranges: only the text changes')
}

// ---------- runs: boundaries from BOTH lists ----------
{
  const runs = splitLineIntoRuns('abcdefgh', 0, [{ start: 3, end: 5, script: 'superscript' }], 'none', [{ start: 1, end: 4, color: RED }], WHOLE)
  assert(same(runs.map((r) => r.text), ['a', 'bc', 'd', 'e', 'fgh']), `runs split at every boundary: ${runs.map((r) => r.text)}`)
  assert(runs[1].color === RED && runs[2].color === RED && runs[2].script === 'superscript' && runs[3].script === 'superscript' && runs[3].color === '#000000', 'each run carries script and style')
  assert(same(splitLineIntoRuns('abc', 0, [], 'none', [], WHOLE).length, 1), 'no ranges: ONE run (the pre-existing single-run rendering)')
  // a second line uses whole-string offsets
  const second = splitLineIntoRuns('ef', 5, [], 'none', [{ start: 6, end: 8, bold: true }], WHOLE)
  assert(same(second.map((r) => [r.text, r.bold]), [['e', false], ['f', true]]), 'multi-line cells use whole-string offsets')
}

// ---------- layout / measurement agreement with bold runs (extends Prompt 80's equivalence) ----------
{
  const CHAR = 8
  const BOLD_CHAR = 10
  const ctx: MeasureCtx = {
    font: '',
    measureText(text) {
      const perChar = / bold /.test(` ${this.font} `) || this.font.includes('bold ') ? BOLD_CHAR : CHAR
      return { width: text.length * perChar, actualBoundingBoxAscent: 10, actualBoundingBoxDescent: 2 }
    }
  }
  const measurer: LineWidthMeasurer = { measureLineWidth: (text, style, offset = 0) => measureStyledWidth(ctx, text, offset, style) }

  const layoutFor = (style: Record<string, unknown>, text: string, width: number): number => {
    const panel = { column_count: 1, column_widths_json: JSON.stringify([width]), column_spacing: 0, row_spacing: 0 } as unknown as FigurePanelRow
    const row = { id: 'r1', row_spacing: null, spacing_override: null, height_override: null } as unknown as FigureRowRow
    const cell = { id: 'c1', row_id: 'r1', column_start: 0, column_span: 1, row_span: 1, cell_group_id: null, content_type: 'text', text_value: text, style_json: JSON.stringify(style), frame_height_px: null } as unknown as FigureCellRow
    return computeLayout(panel, [row], new Map([['r1', [cell]]]), new Map<string, CellGroupRow>(), measurer).rowHeights[0]
  }

  // bold glyphs are wider: the same text breaks differently
  const plainStyle = { fontSize: 12, wrap: true }
  const boldStyle = { fontSize: 12, wrap: true, styleRanges: [{ start: 0, end: 20, bold: true }] }
  const sample = 'aaaa bbbb cccc dddd eeee' // 24 chars
  const plainLines = layoutTextLines(ctx, sample, { x: 0, y: 0, width: 80, height: 400 }, parseCellStyle(JSON.stringify(plainStyle))).lines.length
  const boldLines = layoutTextLines(ctx, sample, { x: 0, y: 0, width: 80, height: 400 }, parseCellStyle(JSON.stringify(boldStyle))).lines.length
  assert(boldLines > plainLines, `bold runs are measured with the bold font, so they wrap sooner (plain ${plainLines} lines, bold ${boldLines})`)

  const texts = ['short', 'aaaa bbbb cccc dddd eeee', 'one two three four five six seven eight nine ten', 'x\nbold part here\nlast', 'supercalifragilisticexpialidocious', 'α β γ δ ε ζ η θ']
  const styleSets: Array<Record<string, unknown>> = [
    { fontSize: 12, wrap: true },
    { fontSize: 12, wrap: true, styleRanges: [{ start: 2, end: 9, bold: true }] },
    { fontSize: 14, wrap: true, styleRanges: [{ start: 0, end: 30, bold: true }, { start: 31, end: 40, italic: true, color: RED }] },
    { fontSize: 12, wrap: false, styleRanges: [{ start: 0, end: 10, bold: true }] },
    { fontSize: 12, wrap: true, verticalScriptRanges: [{ start: 2, end: 5, script: 'superscript' }], styleRanges: [{ start: 3, end: 12, bold: true, underline: true }] },
    { fontSize: 12, wrap: true, textAlign: 'right', styleRanges: [{ start: 1, end: 6, bold: true }] }
  ]
  let compared = 0
  for (const style of styleSets) {
    for (const text of texts) {
      for (const width of [40, 90, 200, 1000]) {
        const parsed = parseCellStyle(JSON.stringify(style))
        const lines = layoutTextLines(ctx, text, { x: 0, y: 0, width, height: 400 }, parsed).lines.length
        const height = layoutFor(style, text, width)
        assert(near(height, Math.max(lines, 1) * parsed.fontSize * 1.4 + 8), `row height vs drawn lines differ: ${JSON.stringify(text)} width ${width} ${JSON.stringify(style)}: ${lines} lines, height ${height}`)
        compared++
      }
    }
  }
  console.log(`layout: ${compared} wrap / bold / script / alignment cases: row height == drawn line count.`)

  // rotated text: the bounding box uses the run-aware widest line
  {
    const style = { fontSize: 12, wrap: false, angle: 45, styleRanges: [{ start: 0, end: 7, bold: true }] }
    const plain = { fontSize: 12, wrap: false, angle: 45 }
    const rad = (45 * Math.PI) / 180
    const lineHeight = 12 * 1.4
    const expected = (w: number): number => Math.max(lineHeight + 8, w * Math.abs(Math.sin(rad)) + (lineHeight + 8) * Math.abs(Math.cos(rad)))
    assert(near(layoutFor(style, 'abcdefg', 500), expected(7 * BOLD_CHAR)), 'rotated: the widest line is measured with the bold runs')
    assert(near(layoutFor(plain, 'abcdefg', 500), expected(7 * CHAR)), 'rotated without runs: unchanged')
    assert(layoutFor(style, 'abcdefg', 500) > layoutFor(plain, 'abcdefg', 500), 'wider bold text needs a taller rotated row')
  }

  // the runs both exporters and the screen consume carry the resolved formatting
  const laid = layoutTextLines(ctx, 'ab cd ef', { x: 0, y: 0, width: 1000, height: 100 }, parseCellStyle(JSON.stringify({ fontSize: 12, wrap: false, styleRanges: [{ start: 3, end: 5, color: RED, bold: true, underline: true }] })))
  const runs = laid.lines[0].runs
  assert(runs.length === 3 && runs[1].color === RED && runs[1].bold && runs[1].underline && !runs[0].bold && runs[0].color === '#000000', 'layout runs carry colour / bold / underline')
  assert(near(runs[1].x, runs[0].x + runs[0].width) && near(runs[2].x, runs[1].x + runs[1].width), 'runs are laid end to end using their own (bold) widths')
}

// ---------- the three renderers read the shared runs (SVG segments / PNG / screen) ----------
{
  const root = join(__dirname, '..', '..')
  const exportSource = readFileSync(join(root, 'src/renderer/src/components/figures/figureExport.ts'), 'utf8')
  const canvasSource = readFileSync(join(root, 'src/renderer/src/components/figures/FigureGridCanvas.tsx'), 'utf8')
  const svg = exportSource.slice(exportSource.indexOf('function drawCellTextSvg'), exportSource.indexOf('function drawMwLabelsSvg'))
  assert(svg.includes('fill: run.color') && svg.includes("'font-weight': run.bold") && svg.includes("'font-style': run.italic") && svg.includes('run.underline'), 'SVG: each run is its own <text> with fill / font-weight / font-style, plus an underline <line> per underlined run')
  const png = exportSource.slice(exportSource.indexOf('function drawCellTextCanvas'), exportSource.indexOf('function drawMwLabelsCanvas'))
  assert(png.includes('ctx.fillStyle = run.color') && png.includes('run.bold') && png.includes('run.italic') && png.includes('run.underline'), 'PNG: per-run colour / weight / style / underline')
  const screen = canvasSource.slice(canvasSource.indexOf('function drawCellText('), canvasSource.indexOf('function drawMwLabels('))
  assert(screen.includes('ctx.fillStyle = run.color') && screen.includes('run.bold') && screen.includes('run.underline'), 'screen: per-run colour / weight / style / underline')
  assert(exportSource.includes('measureStyledWidth(getSvgMeasureCtx()') && canvasSource.includes('measureStyledWidth(getLineWidthMeasureCtx()'), 'both width measurers use the shared run-aware arithmetic')
}

console.log('verify-style-ranges: all checks passed')
