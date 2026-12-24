// §10.7.3.1 — per-character subscript/superscript range model. Pure, DOM-free functions shared by
// the editing surface (FigureGridCanvas.tsx keeps editingScriptRanges in sync with editingText)
// and every render call site (on-screen draw pass, SVG export, PNG export) via
// splitLineIntoScriptRuns — one geometry function shared across all three renderers, matching this
// codebase's established borderLineFor/bracketTicksFor convention of one function, three call sites.

export type VerticalScript = 'none' | 'superscript' | 'subscript'

// start/end are UTF-16 code-unit offsets into text_value (plain JS string indexing/.slice()
// semantics) — kept non-overlapping and start-sorted at all times by every function below.
export interface VerticalScriptRange {
  start: number
  end: number
  script: VerticalScript
}

// The ONE function both the button's "is this range already scripted?" check and every render
// call site use to resolve a character's actual effective script — a single source of truth, so
// the button's own toggle logic can never disagree with what's actually drawn. At most one match,
// by the non-overlapping invariant.
export function effectiveScriptAt(offset: number, ranges: VerticalScriptRange[], wholeCellScript: VerticalScript): VerticalScript {
  const range = ranges.find((r) => r.start <= offset && offset < r.end)
  return range ? range.script : wholeCellScript
}

// §10.7.3.1's CASE 1 — replaces whatever script(s) currently cover [start, end) with newScript,
// splitting any range that only partially overlaps the edited span so the parts outside it keep
// their own prior script untouched. `wholeCellScript` isn't in spec.md's own top-level function
// signature for this, but its pseudocode body references it (to decide whether inserting an
// explicit newScript==='none' range would actually change anything from the ambient default) —
// added as an explicit parameter here since the function can't work without it; flagged as a
// spec.md signature/body inconsistency in the report rather than silently working around it.
export function replaceRangeScript(
  ranges: VerticalScriptRange[],
  start: number,
  end: number,
  newScript: VerticalScript,
  wholeCellScript: VerticalScript
): VerticalScriptRange[] {
  const kept: VerticalScriptRange[] = []
  for (const r of ranges) {
    if (r.end <= start || r.start >= end) {
      kept.push(r) // entirely outside the new range — untouched
      continue
    }
    if (r.start < start) kept.push({ start: r.start, end: start, script: r.script }) // left remainder
    if (r.end > end) kept.push({ start: end, end: r.end, script: r.script }) // right remainder
    // the portion of r actually inside [start, end) is dropped — superseded below
  }
  // Only insert an explicit range if it actually changes something from the ambient default —
  // newScript:'none' when the whole-cell default is ALSO 'none' would be a silently-inert,
  // pointless range object; skip it rather than accumulate no-op bloat.
  if (newScript !== 'none' || wholeCellScript !== 'none') {
    kept.push({ start, end, script: newScript })
  }
  return kept.sort((a, b) => a.start - b.start)
}

// The crux of the feature — keeps `ranges` pointing at the same real characters across an
// ordinary textarea input event (keystroke, paste, cut, IME commit), diffed via common-prefix/
// common-suffix against the edit's own before/after text — the ONE edit region a single native
// textarea input event always represents. Text typed/pasted INTO a scripted range does NOT
// inherit that script [design decision, per spec.md] — conservative and predictable rather than
// guessing the user wants new characters auto-formatted; a range fully inside the edited region
// simply disappears.
//
// §10.7.11 — generalised over the range type (`T` keeps whatever else a range carries: `script` here, colour / bold / italic /
// underline for styleRanges) so ONE edit-shifting primitive serves both lists. `inheritInsertion` is the only behavioural
// difference: false (the default, and the vertical-script rule above) = typed text never joins a range; true (style ranges) =
// text typed or pasted INSIDE a range, or at its end, joins it (Word-like: typing after a coloured word continues the colour,
// typing at its very start does not), and a replacement that lies wholly inside a range stays in it.
export interface ShiftOptions {
  inheritInsertion?: boolean
}

export function shiftRangesAcrossEdit<T extends { start: number; end: number }>(
  ranges: T[],
  oldText: string,
  newText: string,
  options: ShiftOptions = {}
): T[] {
  const maxPrefix = Math.min(oldText.length, newText.length)
  let commonPrefixLen = 0
  while (commonPrefixLen < maxPrefix && oldText[commonPrefixLen] === newText[commonPrefixLen]) commonPrefixLen++

  // Guards the degenerate case where oldText/newText share their entire length in both
  // directions (e.g. a same-length replacement in the middle) — the suffix scan must not
  // overlap characters the prefix scan already counted.
  const maxSuffix = Math.min(oldText.length, newText.length) - commonPrefixLen
  let commonSuffixLen = 0
  while (commonSuffixLen < maxSuffix && oldText[oldText.length - 1 - commonSuffixLen] === newText[newText.length - 1 - commonSuffixLen]) commonSuffixLen++

  const oldEditEnd = oldText.length - commonSuffixLen
  const newEditEnd = newText.length - commonSuffixLen
  const delta = newEditEnd - oldEditEnd
  const isPureInsertion = oldEditEnd === commonPrefixLen

  const result: T[] = []
  for (const r of ranges) {
    if (options.inheritInsertion && newEditEnd > commonPrefixLen) {
      const inside = isPureInsertion
        ? r.start < commonPrefixLen && commonPrefixLen <= r.end
        : r.start <= commonPrefixLen && oldEditEnd <= r.end
      if (inside) {
        result.push({ ...r, end: r.end + delta }) // the inserted text joins this range
        continue
      }
    }
    if (r.end <= commonPrefixLen) {
      result.push(r) // entirely before the edit — untouched
    } else if (r.start >= oldEditEnd) {
      result.push({ ...r, start: r.start + delta, end: r.end + delta }) // entirely after — shift both ends
    } else {
      // Overlaps the edited region — clip to whatever portion still exists OUTSIDE the edit.
      // Both, one, or neither may fire — a range fully inside the edited region simply disappears.
      if (r.start < commonPrefixLen) result.push({ ...r, start: r.start, end: commonPrefixLen })
      if (r.end > oldEditEnd) result.push({ ...r, start: newEditEnd, end: r.end + delta })
    }
  }
  return result
}

// §10.7.3.1's shared rendering primitive — produces the ordered list of same-script runs for ONE
// line of already-line-split text (displayText.split('\n')[i]), given that line's own starting
// offset within the FULL string (`ranges` are whole-string offsets, not per-line-local — needed to
// correctly place a multi-line cell's ranges against each line). A line with no ranges touching it
// returns exactly ONE run spanning the whole line, script === wholeCellScript — the pre-existing
// single-run rendering behaviour, unchanged, for the overwhelmingly common case of a cell with no
// per-character formatting at all.
export function splitLineIntoScriptRuns(
  line: string,
  lineStartOffset: number,
  ranges: VerticalScriptRange[],
  wholeCellScript: VerticalScript
): Array<{ text: string; script: VerticalScript }> {
  const lineEndOffset = lineStartOffset + line.length
  const boundarySet = new Set<number>([lineStartOffset, lineEndOffset])
  for (const r of ranges) {
    if (r.start > lineStartOffset && r.start < lineEndOffset) boundarySet.add(r.start)
    if (r.end > lineStartOffset && r.end < lineEndOffset) boundarySet.add(r.end)
  }
  const boundaries = Array.from(boundarySet).sort((a, b) => a - b)
  const runs: Array<{ text: string; script: VerticalScript }> = []
  for (let i = 0; i < boundaries.length - 1; i++) {
    const a = boundaries[i]
    const b = boundaries[i + 1]
    if (a === b) continue // zero-length, skip
    runs.push({ text: line.slice(a - lineStartOffset, b - lineStartOffset), script: effectiveScriptAt(a, ranges, wholeCellScript) })
  }
  return runs
}
