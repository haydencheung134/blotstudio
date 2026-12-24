// §10.7.11 (rev 205) — mixed formatting inside one cell: per-character colour / bold / italic / underline. The template is
// §10.7.3.1's verticalScriptRanges (verticalScriptRanges.ts) and it is REUSED, not copied: the same UTF-16 offsets into
// text_value, the same non-overlapping start-sorted invariant, the same split-the-partial-overlap algorithm, and the same
// edit-shifting primitive (shiftRangesAcrossEdit, generalised over the range type). The ranges are layered over the whole-cell
// style, which is the ambient default; verticalScriptRanges stays a separate list and is unchanged.
//
// Pure and DOM-free. ONE function, `effectiveStyleAt`, answers "what is this character's colour / bold / italic / underline?"
// for the toolbar's active state AND every renderer (on-screen canvas, SVG, PNG, through splitLineIntoRuns), so the button can
// never disagree with what is drawn.
import { effectiveScriptAt, type VerticalScript, type VerticalScriptRange } from './verticalScriptRanges'

// `bold: false` / `italic: false` / `underline: false` are meaningful: they turn the property OFF over an ambient that has it ON.
export interface StyleRange {
  start: number
  end: number
  color?: string
  bold?: boolean
  italic?: boolean
  underline?: boolean
}

// The whole-cell style fields a range is layered over.
export interface AmbientStyle {
  color: string
  fontWeight: 'normal' | 'bold'
  fontStyle: 'normal' | 'italic'
  textDecoration: 'none' | 'underline'
}

export interface EffectiveStyle {
  color: string
  bold: boolean
  italic: boolean
  underline: boolean
}

export type StyleProp = 'color' | 'bold' | 'italic' | 'underline'
export type StylePatch = { color?: string; bold?: boolean; italic?: boolean; underline?: boolean }

const PROPS: readonly StyleProp[] = ['color', 'bold', 'italic', 'underline']

function sameColor(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase()
}

// The ambient (whole-cell) style out of any style-shaped object (a CellStyle, or a CellStyle with a pending patch spread over it).
export function ambientOfStyle(style: AmbientStyle): AmbientStyle {
  return { color: style.color, fontWeight: style.fontWeight, fontStyle: style.fontStyle, textDecoration: style.textDecoration }
}

export function ambientEffective(whole: AmbientStyle): EffectiveStyle {
  return { color: whole.color, bold: whole.fontWeight === 'bold', italic: whole.fontStyle === 'italic', underline: whole.textDecoration === 'underline' }
}

// THE single source of truth for one character's formatting. At most one range matches (non-overlapping invariant); a property
// the range does not set falls through to the whole-cell style.
export function effectiveStyleAt(offset: number, ranges: readonly StyleRange[], whole: AmbientStyle): EffectiveStyle {
  const ambient = ambientEffective(whole)
  const range = ranges.find((r) => r.start <= offset && offset < r.end)
  if (!range) return ambient
  return {
    color: range.color ?? ambient.color,
    bold: range.bold ?? ambient.bold,
    italic: range.italic ?? ambient.italic,
    underline: range.underline ?? ambient.underline
  }
}

// Drops properties equal to the ambient value, drops ranges left with nothing (or no length), sorts, and merges ADJACENT ranges
// whose remaining properties are equal — so the stored form is canonical and a no-op edit stores nothing.
export function normaliseStyleRanges(ranges: readonly StyleRange[], whole: AmbientStyle): StyleRange[] {
  const ambient = ambientEffective(whole)
  const cleaned: StyleRange[] = []
  for (const r of [...ranges].sort((a, b) => a.start - b.start)) {
    if (!(r.end > r.start)) continue
    const next: StyleRange = { start: r.start, end: r.end }
    if (r.color !== undefined && !sameColor(r.color, ambient.color)) next.color = r.color
    if (r.bold !== undefined && r.bold !== ambient.bold) next.bold = r.bold
    if (r.italic !== undefined && r.italic !== ambient.italic) next.italic = r.italic
    if (r.underline !== undefined && r.underline !== ambient.underline) next.underline = r.underline
    if (next.color === undefined && next.bold === undefined && next.italic === undefined && next.underline === undefined) continue
    cleaned.push(next)
  }
  const merged: StyleRange[] = []
  for (const r of cleaned) {
    const last = merged[merged.length - 1]
    if (last && last.end === r.start && samePropValues(last, r)) last.end = r.end
    else merged.push({ ...r })
  }
  return merged
}

function samePropValues(a: StyleRange, b: StyleRange): boolean {
  return (
    (a.color === undefined ? b.color === undefined : b.color !== undefined && sameColor(a.color, b.color)) &&
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.underline === b.underline
  )
}

function definedPatch(patch: StylePatch): StylePatch {
  const result: StylePatch = {}
  for (const key of PROPS) {
    if (patch[key] !== undefined) (result as Record<string, unknown>)[key] = patch[key]
  }
  return result
}

// §10.7.11 CASE (a) — sets the given properties over [start, end), splitting any range that only partly overlaps the span so the
// parts outside it keep their own formatting untouched (the same algorithm as replaceRangeScript), then normalises. Gaps inside
// the span (characters with no range yet) get a new range. A patch equal to the ambient style leaves nothing behind.
export function applyRangeStyle(ranges: readonly StyleRange[], start: number, end: number, patch: StylePatch, whole: AmbientStyle): StyleRange[] {
  if (!(end > start)) return normaliseStyleRanges(ranges, whole)
  const set = definedPatch(patch)
  const out: StyleRange[] = []
  let cursor = start
  for (const r of [...ranges].sort((a, b) => a.start - b.start)) {
    if (r.end <= start || r.start >= end) {
      out.push(r) // entirely outside the span — untouched
      continue
    }
    if (r.start < start) out.push({ ...r, end: start }) // left remainder keeps its formatting
    if (r.end > end) out.push({ ...r, start: end }) // right remainder keeps its formatting
    const s = Math.max(r.start, start)
    const e = Math.min(r.end, end)
    if (s > cursor) out.push({ start: cursor, end: s, ...set }) // an unformatted gap inside the span
    out.push({ ...r, start: s, end: e, ...set })
    cursor = Math.max(cursor, e)
  }
  if (cursor < end) out.push({ start: cursor, end, ...set })
  return normaliseStyleRanges(out, whole)
}

// §10.7.11 CASE (b) — a whole-cell change of a property clears that property from EVERY range, so the cell becomes uniform in it
// (select-all-then-colour behaves like Word).
export function clearStyleProps(ranges: readonly StyleRange[], props: readonly StyleProp[], whole: AmbientStyle): StyleRange[] {
  const stripped = ranges.map((r) => {
    const next: StyleRange = { ...r }
    for (const p of props) delete next[p]
    return next
  })
  return normaliseStyleRanges(stripped, whole)
}

// Whether EVERY character of [start, end) satisfies `test` (the toolbar's "is the whole selection already bold?"). Uses
// effectiveStyleAt, so it can never disagree with the renderers.
export function selectionAll(
  ranges: readonly StyleRange[],
  start: number,
  end: number,
  whole: AmbientStyle,
  test: (style: EffectiveStyle) => boolean
): boolean {
  if (!(end > start)) return false
  for (let offset = start; offset < end; offset++) {
    if (!test(effectiveStyleAt(offset, ranges, whole))) return false
  }
  return true
}

// The colour shared by every character of [start, end), or null when mixed (the picker then applies whatever is chosen).
export function selectionColor(ranges: readonly StyleRange[], start: number, end: number, whole: AmbientStyle): string | null {
  if (!(end > start)) return null
  const first = effectiveStyleAt(start, ranges, whole).color
  return selectionAll(ranges, start, end, whole, (s) => sameColor(s.color, first)) ? first : null
}

// Reads stored JSON defensively (old rows have no key; hand-edited or corrupt data must never crash a render).
export function sanitiseStyleRanges(raw: unknown): StyleRange[] {
  if (!Array.isArray(raw)) return []
  const result: StyleRange[] = []
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue
    const r = item as Record<string, unknown>
    if (typeof r.start !== 'number' || typeof r.end !== 'number' || !(r.end > r.start) || r.start < 0) continue
    const range: StyleRange = { start: r.start, end: r.end }
    if (typeof r.color === 'string') range.color = r.color
    if (typeof r.bold === 'boolean') range.bold = r.bold
    if (typeof r.italic === 'boolean') range.italic = r.italic
    if (typeof r.underline === 'boolean') range.underline = r.underline
    result.push(range)
  }
  return result.sort((a, b) => a.start - b.start)
}

export interface StyledRun extends EffectiveStyle {
  text: string
  script: VerticalScript
}

// The shared rendering primitive: the ordered runs of ONE already-line-split line, split wherever EITHER the vertical-script
// ranges or the style ranges change. (splitLineIntoScriptRuns' boundary logic, over both lists.) A line no range touches is
// exactly ONE run — the pre-existing single-run rendering, unchanged.
export function splitLineIntoRuns(
  line: string,
  lineStartOffset: number,
  scriptRanges: readonly VerticalScriptRange[],
  wholeScript: VerticalScript,
  styleRanges: readonly StyleRange[],
  whole: AmbientStyle
): StyledRun[] {
  const lineEnd = lineStartOffset + line.length
  const boundarySet = new Set<number>([lineStartOffset, lineEnd])
  for (const r of [...scriptRanges, ...styleRanges]) {
    if (r.start > lineStartOffset && r.start < lineEnd) boundarySet.add(r.start)
    if (r.end > lineStartOffset && r.end < lineEnd) boundarySet.add(r.end)
  }
  const boundaries = Array.from(boundarySet).sort((a, b) => a - b)
  const runs: StyledRun[] = []
  for (let i = 0; i < boundaries.length - 1; i++) {
    const a = boundaries[i]
    const b = boundaries[i + 1]
    if (a === b) continue
    runs.push({
      text: line.slice(a - lineStartOffset, b - lineStartOffset),
      script: effectiveScriptAt(a, scriptRanges as VerticalScriptRange[], wholeScript),
      ...effectiveStyleAt(a, styleRanges, whole)
    })
  }
  return runs
}
