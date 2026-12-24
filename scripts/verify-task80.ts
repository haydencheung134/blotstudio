// Prompt 80 — pure checks (plain node, no DB/Electron): rotated-text row height (+8, item 2), the row-height
// line counter vs the shared text-line layout (item 3), and backwards-drawn Line Crop / 2-Line Rect resize
// (item 7, BUILD_LOG row 11b). Run: npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-task80.js
import type { RectilinearCropGeometry } from '../src/shared/annotationTypes'
import { resizeLineShapeByHandle, toRectangleShape, type LineShapeHandle } from '../src/shared/cropGeometry'
import { computeLayout, type LineWidthMeasurer } from '../src/shared/figureLayout'
import { layoutTextLines, parseCellStyle, type MeasureCtx } from '../src/shared/figureCellStyle'
import { resolveOne } from '../src/shared/mwMarkGeometry'
import { planBorderPreset, type BorderEdgeKey, type BorderPresetKey } from '../src/shared/figureBorders'
import type { CellGroupRow, FigureCellRow, FigurePanelRow, FigureRowRow } from '../src/shared/figurePanelTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const near = (a: number, b: number, eps = 1e-6): boolean => Math.abs(a - b) <= eps

// --- a deterministic measurer shared by both code paths: 8px per character ---------------------------------
const CHAR = 8
const measurer: LineWidthMeasurer = { measureLineWidth: (text) => text.length * CHAR }
const ctx: MeasureCtx = {
  font: '',
  measureText: (text) => ({ width: text.length * CHAR, actualBoundingBoxAscent: 10, actualBoundingBoxDescent: 2 })
}

function layoutFor(style: Record<string, unknown>, text: string, width: number): number[] {
  const panel = { column_count: 1, column_widths_json: JSON.stringify([width]), column_spacing: 0, row_spacing: 0 } as unknown as FigurePanelRow
  const row = { id: 'r1', row_spacing: null, spacing_override: null, height_override: null } as unknown as FigureRowRow
  const cell = {
    id: 'c1', row_id: 'r1', column_start: 0, column_span: 1, row_span: 1, cell_group_id: null,
    content_type: 'text', text_value: text, style_json: JSON.stringify(style), frame_height_px: null
  } as unknown as FigureCellRow
  const groups = new Map<string, CellGroupRow>()
  return computeLayout(panel, [row], new Map([['r1', [cell]]]), groups, measurer).rowHeights
}

// --- item 2: rotated text height carries the same +8 as the plain-text formula (§10.7.7) -------------------
{
  const fontSize = 12
  const lineHeight = fontSize * 1.4
  const text = 'abcdefg' // 7 chars * 8 = 56 wide, one line
  const W = 56
  for (const angle of [30, -30, 45, 60]) {
    const rad = (angle * Math.PI) / 180
    const expected = Math.max(lineHeight + 8, W * Math.abs(Math.sin(rad)) + (lineHeight + 8) * Math.abs(Math.cos(rad)))
    const [height] = layoutFor({ fontSize, angle, wrap: false }, text, 500)
    assert(near(height, expected), `rotated ${angle}deg row height ${height} must equal the spec formula ${expected} (H includes +8)`)
  }
  const [plain] = layoutFor({ fontSize, angle: 0, wrap: false }, text, 500)
  assert(near(plain, lineHeight + 8), 'unrotated height is lineCount * lineHeight + 8')
  // At 5 degrees the unpadded formula would be 56*sin5 + 16.8*cos5 = 21.6 (< plain 24.8): the padded one is what wins.
  const [small] = layoutFor({ fontSize, angle: 5, wrap: false }, text, 500)
  assert(near(small, Math.max(plain, 56 * Math.sin((5 * Math.PI) / 180) + (lineHeight + 8) * Math.cos((5 * Math.PI) / 180))), 'small angles use the padded rotated height')
}
console.log('item 2: rotated-text row height matches the spec formula (+8).')

// --- item 3: row-height line counting == the shared layout's line count, on varied inputs -------------------
{
  const texts = [
    'short', 'two words here', 'line one\nline two', 'a very long unbroken identifier that cannot fit anywhere',
    'supercalifragilisticexpialidocious', 'trailing space  \nnext', '', 'α β γ\n\nδ', 'one two three four five six seven eight nine ten'
  ]
  const styles: Array<Record<string, unknown>> = [
    { fontSize: 12, wrap: true }, { fontSize: 12, wrap: false }, { fontSize: 16, wrap: true, textAlign: 'center' },
    { fontSize: 12, wrap: true, textAlign: 'right', verticalAlign: 'bottom' }, { fontSize: 12, wrap: true, verticalScript: 'subscript' },
    { fontSize: 14, wrap: true, verticalScriptRanges: [{ start: 2, end: 5, script: 'superscript' }] }
  ]
  let compared = 0
  for (const style of styles) {
    for (const text of texts) {
      for (const width of [40, 90, 200, 1000]) {
        const parsed = parseCellStyle(JSON.stringify(style))
        const lines = layoutTextLines(ctx, text, { x: 0, y: 0, width, height: 400 }, parsed).lines.length
        const [height] = layoutFor(style, text, width)
        const expected = Math.max(lines, 1) * parsed.fontSize * 1.4 + 8
        assert(near(height, expected), `line count differs for ${JSON.stringify(text)} width ${width} ${JSON.stringify(style)}: layout ${lines} lines -> ${expected}, row height ${height}`)
        compared++
      }
    }
  }
  console.log(`item 3: ${compared} wrap/multi-line/alignment/script cases: wrappedLineCount == layoutTextLines line count.`)
}

// --- item 7: backwards-drawn Line Crop / 2-Line Rect resize (BUILD_LOG row 11b) ---------------------------
{
  const dir = (g: RectilinearCropGeometry): { x: number; y: number } => ({ x: g.rightPoint.x - g.leftPoint.x, y: g.rightPoint.y - g.leftPoint.y })
  const dot = (a: { x: number; y: number }, b: { x: number; y: number }): number => a.x * b.x + a.y * b.y
  // drawn forwards (left-to-right, top-to-bottom) and BACKWARDS (right-to-left, bottom-to-top, diagonal)
  const shapes: Record<string, RectilinearCropGeometry> = {
    'forward L->R': { leftPoint: { x: 100, y: 300 }, rightPoint: { x: 400, y: 300 }, halfWidth: 30 },
    'backward R->L': { leftPoint: { x: 400, y: 300 }, rightPoint: { x: 100, y: 300 }, halfWidth: 30 },
    'forward T->B': { leftPoint: { x: 200, y: 100 }, rightPoint: { x: 200, y: 500 }, halfWidth: 30 },
    'backward B->T': { leftPoint: { x: 200, y: 500 }, rightPoint: { x: 200, y: 100 }, halfWidth: 30 },
    'backward diagonal': { leftPoint: { x: 500, y: 500 }, rightPoint: { x: 100, y: 200 }, halfWidth: 25 }
  }
  const handles: LineShapeHandle[] = ['NW', 'NE', 'SE', 'SW', 'N', 'S']
  let swaps = 0
  let checked = 0
  for (const [name, g] of Object.entries(shapes)) {
    const rect = toRectangleShape(g)
    const center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
    for (const handle of handles) {
      // drag the handle slightly outward from the shape's centre
      for (const world of [{ x: center.x + 350, y: center.y + 300 }, { x: center.x - 350, y: center.y - 300 }, { x: center.x + 120, y: center.y - 90 }]) {
        const result = resizeLineShapeByHandle(g, handle, world, false).geometry
        if (!result) continue
        checked++
        if (dot(dir(g), dir(result)) < 0) {
          swaps++
          if (swaps <= 3) console.log(`  swap seen: ${name} via ${handle} -> leftPoint/rightPoint exchanged`)
        }
      }
    }
  }
  assert(swaps === 0, `${swaps} of ${checked} corner/N-S resizes swapped the stored leftPoint/rightPoint of a backwards-drawn shape`)

  // E/W endpoint handles never swap (they assign the dragged endpoint directly)
  const backward = shapes['backward R->L']
  const w = resizeLineShapeByHandle(backward, 'W', { x: 450, y: 320 }, false).geometry!
  assert(w.leftPoint.x === 450 && w.rightPoint.x === 100, 'W moves leftPoint only')
  const e = resizeLineShapeByHandle(backward, 'E', { x: 60, y: 280 }, false).geometry!
  assert(e.rightPoint.x === 60 && e.leftPoint.x === 400, 'E moves rightPoint only')

  // What MW pairing / the name bubble use is derived through toRectangleShape, which normalises the order:
  // the pairing result is identical whichever way the points are stored, so the swap never changed it.
  const mark = { id: 'm', position: { x: 90, y: 310 } }
  const a = resolveOne(mark, [{ id: 'c', tool: 'lineCrop', geometry: backward }])
  const b = resolveOne(mark, [{ id: 'c', tool: 'lineCrop', geometry: { leftPoint: backward.rightPoint, rightPoint: backward.leftPoint, halfWidth: backward.halfWidth } }])
  assert(a.side === b.side && a.valid === b.valid && a.cropId === b.cropId, 'MW pairing is independent of the stored point order')
  console.log(`item 7: ${checked} backwards/forwards corner and N/S resizes keep the drawn leftPoint/rightPoint order; E/W unchanged; MW pairing order-independent.`)
}


// --- Prompt 81 item 4: Borders presets are merge-aware on the ROW side too (§10.7.5, rev 193) ---------------
{
  const mk = (id: string, row: number, col: number, rowSpan = 1, colSpan = 1): FigureCellRow =>
    ({ id, row_id: `r${row}`, column_start: col, row_span: rowSpan, column_span: colSpan }) as unknown as FigureCellRow
  const rowOf = (cell: FigureCellRow): number => Number(cell.row_id.slice(1))
  const run = (preset: BorderPresetKey, selected: FigureCellRow[], visible: FigureCellRow[]): Map<string, string> => {
    const out = new Map<string, string>()
    for (const { cell, edges } of planBorderPreset(preset, selected.map((cell) => ({ cell, rowIndex: rowOf(cell) })), visible, rowOf)) {
      const text = (['top', 'bottom', 'left', 'right'] as BorderEdgeKey[]).filter((edge) => edges[edge]).map((edge) => `${edge}:${edges[edge]}`).join(',')
      if (text) out.set(cell.id, text)
    }
    return out
  }
  const expectEdges = (actual: Map<string, string>, expected: Record<string, string>, label: string): void => {
    assert(JSON.stringify([...actual].sort()) === JSON.stringify(Object.entries(expected).sort()), `${label}: ${JSON.stringify([...actual])}`)
  }
  // the OLD algorithm (row side ignoring row_span), kept here to prove the unchanged cases are unchanged
  const oldEdges = (preset: BorderPresetKey, selected: FigureCellRow[]): Map<string, string> => {
    let r0 = Infinity, r1 = -Infinity, c0 = Infinity, c1 = -Infinity
    for (const cell of selected) {
      r0 = Math.min(r0, rowOf(cell)); r1 = Math.max(r1, rowOf(cell)); c0 = Math.min(c0, cell.column_start); c1 = Math.max(c1, cell.column_start + cell.column_span - 1)
    }
    const out = new Map<string, string>()
    for (const cell of selected) {
      const top = rowOf(cell) === r0, bottom = rowOf(cell) === r1, left = cell.column_start === c0, right = cell.column_start + cell.column_span === c1 + 1
      const e: string[] = []
      const add = (edge: string, on: boolean, mode = 'on'): void => { if (on) e.push(`${edge}:${mode}`) }
      switch (preset) {
        case 'none': ;['top', 'bottom', 'left', 'right'].forEach((edge) => add(edge, true, 'off')); break
        case 'all': ;['top', 'bottom', 'left', 'right'].forEach((edge) => add(edge, true)); break
        case 'outside': add('top', top); add('bottom', bottom); add('left', left); add('right', right); break
        case 'inside': add('top', !top); add('bottom', !bottom); add('left', !left); add('right', !right); break
        case 'top': add('top', top); break
        case 'bottom': add('bottom', bottom); break
        case 'left': add('left', left); break
        case 'right': add('right', right); break
      }
      if (e.length) out.set(cell.id, e.sort((a, b) => (a < b ? -1 : 1)).join(','))
    }
    return out
  }
  const sortedEdges = (m: Map<string, string>): string => JSON.stringify([...m].map(([id, text]) => [id, text.split(',').sort().join(',')]).sort())
  const presets: BorderPresetKey[] = ['none', 'all', 'outside', 'inside', 'top', 'bottom', 'left', 'right']

  // no merge: identical to the old algorithm for every preset
  const plain = [mk('a', 0, 0), mk('b', 0, 1), mk('c', 1, 0), mk('d', 1, 1)]
  for (const preset of presets) assert(sortedEdges(run(preset, plain, plain)) === sortedEdges(oldEdges(preset, plain)), `no merge, ${preset}: unchanged`)
  expectEdges(run('outside', plain, plain), { a: 'top:on,left:on', b: 'top:on,right:on', c: 'bottom:on,left:on', d: 'bottom:on,right:on' }, 'no-merge Outside')

  // horizontal merge: unchanged for every preset (single row, and two rows where the merge does not grow the range)
  const hRow = [mk('p', 0, 0), mk('h', 0, 1, 1, 2)]
  for (const preset of presets) assert(sortedEdges(run(preset, hRow, hRow)) === sortedEdges(oldEdges(preset, hRow)), `horizontal merge, ${preset}: unchanged`)
  const hGrid = [mk('p', 0, 0), mk('h', 0, 1, 1, 2), mk('q', 1, 0), mk('r', 1, 1), mk('s', 1, 2)]
  for (const preset of presets) assert(sortedEdges(run(preset, hGrid, hGrid)) === sortedEdges(oldEdges(preset, hGrid)), `horizontal merge in a 2-row selection, ${preset}: unchanged`)
  expectEdges(run('outside', hRow, hRow), { p: 'top:on,bottom:on,left:on', h: 'top:on,bottom:on,right:on' }, 'horizontal merge Outside')

  // wrong case 1: a vertical merge reaching the bottom of the selection gets its bottom border
  const tall = mk('m', 1, 0, 2, 1)
  const case1 = [mk('a', 0, 0), mk('b', 0, 1), tall, mk('d', 1, 1), mk('e', 2, 1)]
  expectEdges(run('outside', case1, case1), { a: 'top:on,left:on', b: 'top:on,right:on', m: 'bottom:on,left:on', d: 'right:on', e: 'bottom:on,right:on' }, 'tall merge at the bottom edge: Outside')
  expectEdges(run('bottom', case1, case1), { m: 'bottom:on', e: 'bottom:on' }, 'tall merge at the bottom edge: Bottom (merge AND its neighbour)')
  assert(sortedEdges(oldEdges('bottom', case1)) === JSON.stringify([['e', 'bottom:on']]), 'control: the old algorithm gave the tall merge NO bottom border')

  // wrong case 2: the selection ends inside a vertical merge -> grown to the whole merge; nothing outside it
  const tall2 = mk('m2', 1, 1, 2, 1)
  const visible2 = [mk('a', 0, 0), mk('b', 0, 1), mk('c', 1, 0), tall2, mk('u', 2, 0)]
  const selected2 = [visible2[0], visible2[1], visible2[2], tall2] // 'u' (row 2, col 0) is NOT selected
  const out2 = run('outside', selected2, visible2)
  expectEdges(out2, { a: 'top:on,left:on', b: 'top:on,right:on', c: 'left:on', m2: 'bottom:on,right:on', u: 'bottom:on,left:on' }, 'selection ending inside a tall merge: grown range, bottom on the grown edge')
  for (const { cell, edges } of planBorderPreset('outside', selected2.map((cell) => ({ cell, rowIndex: rowOf(cell) })), visible2, rowOf)) {
    if (edges.bottom) assert(rowOf(cell) + cell.row_span - 1 === 2, 'no bottom border is drawn above or outside the grown range')
  }
  // a merge-free selection stopping at row 1 still ends at row 1 (nothing grows)
  const noGrow = run('bottom', [visible2[0], visible2[1], visible2[2]], [visible2[0], visible2[1], visible2[2]])
  expectEdges(noGrow, { c: 'bottom:on' }, 'control: without a tall merge the bottom stays at the selection (row 1 here, b is under nothing selected)')
  console.log('item 4 (Borders): no-merge and horizontal-merge results identical to the old algorithm; tall merge at / across the bottom edge fixed.')
}
console.log('verify-task80: all checks passed')
