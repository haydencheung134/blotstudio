// Tick marks on cell edges — pure checks: the geometry (all four edges, positive = into the cell / negative = out, 1 / 8 / 100 px,
// non-square cells, merged-range outer edges, absent / invalid ticks), the independence from the edge's own line, the stored-data
// normalisation, and the source wiring. Plain node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-border-tick.js
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { borderTickFor } from '../src/shared/figureLayout'
import { DEFAULT_CELL_STYLE, TICK_DEFAULT_LENGTH_PX, TICK_MAX_LENGTH_PX, TICK_MIN_LENGTH_PX, normalizeBorderTick, parseCellStyle, type CellBorderEdge, type CellBorders } from '../src/shared/figureCellStyle'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-9

const edge = (tick?: CellBorderEdge['tick'], lengthPct = 100): CellBorderEdge => ({ lengthPct, dashed: false, color: '#000000', thickness: 2, ...(tick === undefined ? {} : { tick }) })
const bordersWith = (tick?: CellBorderEdge['tick'], lengthPct = 100): CellBorders => ({ top: edge(tick, lengthPct), left: edge(tick, lengthPct), bottom: edge(tick, lengthPct), right: edge(tick, lengthPct) })

// a NON-square cell: 80 wide, 30 tall, at x=100, rowTop=50
const rect = { x: 100, y: 50, width: 80, height: 30 }
const T = (e: 'top' | 'left' | 'bottom' | 'right', tick: CellBorderEdge['tick'], lengthPct = 100) => borderTickFor(e, rect, rect.y, rect.height, bordersWith(tick, lengthPct))

// --- starts at the edge midpoint, perpendicular, positive px = INTO the cell ---
for (const px of [1, 8, 100]) {
  const top = T('top', { lengthPx: px })!
  assert(near(top.x1, 140) && near(top.y1, 50) && near(top.x2, 140) && near(top.y2, 50 + px), `top, ${px}px: from the midpoint, DOWN into the cell`)
  const bottom = T('bottom', { lengthPx: px })!
  assert(near(bottom.x1, 140) && near(bottom.y1, 80) && near(bottom.x2, 140) && near(bottom.y2, 80 - px), `bottom, ${px}px: UP into the cell`)
  const left = T('left', { lengthPx: px })!
  assert(near(left.x1, 100) && near(left.y1, 65) && near(left.x2, 100 + px) && near(left.y2, 65), `left, ${px}px: RIGHT into the cell`)
  const right = T('right', { lengthPx: px })!
  assert(near(right.x1, 180) && near(right.y1, 65) && near(right.x2, 180 - px) && near(right.y2, 65), `right, ${px}px: LEFT into the cell`)
}
// --- negative px goes the other way (out of the cell), by the same amount ---
{
  const out = { top: T('top', { lengthPx: -6 })!, bottom: T('bottom', { lengthPx: -6 })!, left: T('left', { lengthPx: -6 })!, right: T('right', { lengthPx: -6 })! }
  assert(near(out.top.y2, 44) && near(out.bottom.y2, 86) && near(out.left.x2, 94) && near(out.right.x2, 186), 'negative runs OUT of the cell on every edge, by |px|')
  const inn = T('top', { lengthPx: 6 })!
  assert(near(out.top.x1, inn.x1) && near(out.top.y1, inn.y1), 'positive and negative share the same start (the edge midpoint)')
  // the length is in pixels, not a share of the cell: the same px on a tiny and a huge cell
  const small = borderTickFor('top', { x: 0, y: 0, width: 10, height: 10 }, 0, 10, bordersWith({ lengthPx: 8 }))!
  const big = borderTickFor('top', { x: 0, y: 0, width: 500, height: 400 }, 0, 400, bordersWith({ lengthPx: 8 }))!
  assert(near(small.y2 - small.y1, 8) && near(big.y2 - big.y1, 8), 'the same 8 px on a small and a large cell')
}

// --- a merged range: the caller passes the merged BLOCK; the tick sits at the block's outer edge midpoint ---
{
  const block = { x: 0, y: 0, width: 200, height: 120 }
  const top = borderTickFor('top', block, 0, 120, bordersWith({ lengthPx: 10 }))!
  const right = borderTickFor('right', block, 0, 120, bordersWith({ lengthPx: 10 }))!
  assert(near(top.x1, 100) && near(top.y1, 0) && near(top.y2, 10), 'merged: the top tick is at the block midpoint')
  assert(near(right.x1, 200) && near(right.y1, 60) && near(right.x2, 190), 'merged: the right tick is at the block midpoint')
}

// --- decoupled from the line: a tick exists whether or not its edge has a border ---
{
  const noLine = T('top', { lengthPx: 8 }, 0)
  assert(noLine !== null && near(noLine.x1, 140) && near(noLine.y2, 58), 'an edge with NO line (lengthPct 0) still has its tick')
  const mixed: CellBorders = { ...bordersWith(undefined), top: edge({ lengthPx: 8 }, 0), left: edge(undefined, 100) }
  assert(borderTickFor('top', rect, rect.y, rect.height, mixed) !== null, 'tick without a line on one side')
  assert(borderTickFor('left', rect, rect.y, rect.height, mixed) === null, 'a line without a tick on another')
  assert(borderTickFor('bottom', rect, rect.y, rect.height, mixed) === null && borderTickFor('right', rect, rect.y, rect.height, mixed) === null, 'the other sides have neither')
  // four borders, one tick: only that side has a tick
  const four: CellBorders = { top: edge(undefined), left: edge(undefined), bottom: edge({ lengthPx: 5 }), right: edge(undefined) }
  const ticks = (['top', 'left', 'bottom', 'right'] as const).filter((e) => borderTickFor(e, rect, rect.y, rect.height, four) !== null)
  assert(ticks.join() === 'bottom', 'four borders but only the bottom side has a tick mark')
}

// --- absent / invalid ticks mean no tick ---
for (const bad of [undefined, null, 5, 'tick', [], {}, { lengthPx: 'x' }, { lengthPx: Number.NaN }, { lengthPx: Infinity }, { lengthPx: 0 }, { lengthPct: 20 }, { lengthPct: 20, direction: 'in' }, { direction: 'out' }]) {
  assert(normalizeBorderTick(bad) === undefined, `not a tick: ${JSON.stringify(bad)}`)
  assert(borderTickFor('top', rect, rect.y, rect.height, bordersWith(bad as never)) === null, `no tick drawn for ${JSON.stringify(bad)}`)
}

// --- normalisation of stored values ---
assert(normalizeBorderTick({ lengthPx: 8 })?.lengthPx === 8 && normalizeBorderTick({ lengthPx: -8 })?.lengthPx === -8 && normalizeBorderTick({ lengthPx: 2.5 })?.lengthPx === 2.5, 'a valid length (either sign) is kept')
assert(normalizeBorderTick({ lengthPx: 500 })?.lengthPx === TICK_MAX_LENGTH_PX && normalizeBorderTick({ lengthPx: -500 })?.lengthPx === TICK_MIN_LENGTH_PX, 'a length beyond +-100 is capped')
assert(TICK_DEFAULT_LENGTH_PX === 5 && TICK_MIN_LENGTH_PX === -100 && TICK_MAX_LENGTH_PX === 100, 'default 5 px, range -100..100')

// --- parseCellStyle: ticks read through; bad ones dropped; a tick does NOT depend on the line ---
{
  const style = parseCellStyle(
    JSON.stringify({ borders: { top: { lengthPct: 100, tick: { lengthPx: 12 } }, left: { lengthPct: 100, tick: { lengthPx: 'x' } }, bottom: { lengthPct: 0, tick: { lengthPx: -4 } } } })
  )
  assert(style.borders.top.tick?.lengthPx === 12, 'a stored tick is read back')
  assert(!('tick' in style.borders.left), 'an invalid stored tick is dropped')
  assert(style.borders.bottom.tick?.lengthPx === -4 && style.borders.bottom.lengthPct === 0, 'a tick on an edge with no line is kept')
  assert(!('tick' in style.borders.right), 'an edge never given a tick has none')
  assert(!('tick' in DEFAULT_CELL_STYLE.borders.top), 'the default style has no ticks')
  assert(!('tick' in parseCellStyle('{"borders":{"top":{"lengthPct":100,"dashed":false}}}').borders.top), 'an old row (no tick key) has no tick')
  assert(!('tick' in parseCellStyle('{"borders":{"top":{"lengthPct":100,"tick":{"lengthPct":20,"direction":"in"}}}}').borders.top), 'the old percentage-shaped tick is not a tick')
  assert(!('tick' in parseCellStyle('not json').borders.top), 'unparseable style: no tick')
}

// --- source wiring: one shared helper, drawn with or without a line in canvas / SVG / PNG, not gated on Hide Gridlines ---
{
  const root = join(__dirname, '..', '..')
  const canvas = readFileSync(join(root, 'src/renderer/src/components/figures/FigureGridCanvas.tsx'), 'utf8')
  const exp = readFileSync(join(root, 'src/renderer/src/components/figures/figureExport.ts'), 'utf8')
  const screenFn = canvas.slice(canvas.indexOf('function drawCellBorders('), canvas.indexOf('function drawCellShape('))
  assert(screenFn.includes('borderTickFor(edge, rect, rowTop, rowHeight, style.borders)') && !screenFn.includes('hideGridlines'), 'on-screen border pass draws the tick via the shared helper, not gated on Hide Gridlines')
  assert(/if \(eb\.lengthPct <= 0\) \{\s*drawTickMark\(\)\s*continue/.test(screenFn), 'on-screen: an edge with no line still draws its tick')
  assert((exp.match(/borderTickFor\(edge, rect, rect\.y, rect\.height, style\.borders\)/g) ?? []).length === 2, 'SVG and PNG exports both use the shared helper')
  assert((exp.match(/if \(eb\.lengthPct <= 0\) \{\s*drawTickMark\(\)\s*continue/g) ?? []).length === 2, 'SVG and PNG: an edge with no line still draws its tick')
  assert(exp.includes('panelInkBleed(') && canvas.includes('panelInkBleed('), 'exports and canvas reserve room for outward ticks')
  assert(canvas.includes('Tick mark') && !canvas.includes('Middle tick') && !canvas.includes('Inward') && !canvas.includes('Outward'), 'the panel says Tick mark; no Middle tick wording, no Inward / Outward boxes')
  assert(canvas.includes('TickMarkIcon') && canvas.includes('toggleTickMark('), 'the panel has the row of glyph toggles')
}
console.log('verify-border-tick: all checks passed')
