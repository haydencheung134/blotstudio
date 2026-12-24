// The ONE word-wrap algorithm behind a cell's text: layoutTextLines (figureCellStyle.ts, which draws) and wrappedLineCount
// (figureLayout.ts, which sizes the row) both call it, so the number of lines a row is made tall for can never differ from the
// number of lines actually drawn (BUILD_LOG Prompt 80 item 3; §10.7.11 extends it to run-aware widths).
//
// `measure(start, end)` returns the width of displayText[start, end) — absolute UTF-16 offsets into the whole display text — so a
// caller can measure with per-run fonts (bold / italic change glyph widths). Pure: no DOM, no fonts here.

export interface WrappedSegment {
  text: string
  // Offset of `text` within the whole display text (style / script ranges use whole-string offsets).
  startOffset: number
}

// Hard newlines always make a visual line. When `wrapOn` (a cell's persisted wrap flag), each hard line is additionally broken
// to `availableWidth`: space-delimited tokens give normal word-wrap, and a too-wide token that follows a break is then split at
// character boundaries so even an unbroken identifier cannot paint into a neighbour.
export function wrapByMeasure(
  displayText: string,
  wrapOn: boolean,
  availableWidth: number,
  measure: (start: number, end: number) => number
): WrappedSegment[] {
  const result: WrappedSegment[] = []
  let hardStart = 0
  for (const hardLine of displayText.split('\n')) {
    if (!wrapOn || availableWidth <= 0 || measure(hardStart, hardStart + hardLine.length) <= availableWidth) {
      result.push({ text: hardLine, startOffset: hardStart })
      hardStart += hardLine.length + 1
      continue
    }
    const abs = (relative: number): number => hardStart + relative
    let segmentStart = 0
    let segment = ''
    let cursor = 0
    const tokens = hardLine.match(/\s+|\S+/g) ?? ['']
    for (const token of tokens) {
      const candidateLength = segment.length + token.length
      if (segment.length === 0 || measure(abs(segmentStart), abs(segmentStart + candidateLength)) <= availableWidth) {
        segment += token
        cursor += token.length
        continue
      }
      result.push({ text: segment, startOffset: abs(segmentStart) })
      segmentStart = cursor
      segment = token
      cursor += token.length

      while (segment.length > 1 && measure(abs(segmentStart), abs(segmentStart + segment.length)) > availableWidth) {
        let cut = 1
        for (let next = 2; next <= segment.length; next++) {
          if (measure(abs(segmentStart), abs(segmentStart + next)) > availableWidth) break
          cut = next
        }
        result.push({ text: segment.slice(0, cut), startOffset: abs(segmentStart) })
        segmentStart += cut
        segment = segment.slice(cut)
      }
    }
    result.push({ text: segment, startOffset: abs(segmentStart) })
    hardStart += hardLine.length + 1
  }
  return result
}
