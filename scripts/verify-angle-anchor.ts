// Prompt 106 (§10.7.7.1 rev 222) — pure checks: the anchor data, the generalised rotation pivot (3 text points x 9 cell points x angles,
// merged block, multi-line text, absent anchor = the legacy result exactly), the rotated bounds over -180..180, and the wiring.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-angle-anchor.js
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  ANGLE_MAX,
  ANGLE_MIN,
  ANGLE_POINT_FRACTIONS,
  ANGLE_STEP,
  ANGLE_STEPPER_MAX,
  ANGLE_STEPPER_MIN,
  defaultTextPointFor,
  resolveSteppedAngle,
  anchorInsetSign,
  ANGLE_TEXT_POINTS,
  DEFAULT_ANGLE_ANCHOR,
  clampAngle,
  isAnchorActive,
  isOverlapActive,
  normalizeAllowOverlap,
  normalizeAngleAnchor,
  textPointFraction,
  type AngleAnchor
} from '../src/shared/angleAnchor'
import { alignX, DEFAULT_CELL_STYLE, parseCellStyle, type CellStyle } from '../src/shared/figureCellStyle'
import { ANCHOR_GAP_PT, ANCHOR_GAP_UNITS, applyRotationToContext, rotatedTextBounds, rotationPivot, rotationTransformSvg, verticalOffsetFor, type CellPixelRect } from '../src/shared/figureLayout'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const near = (a: number, b: number, eps = 1e-6): boolean => Math.abs(a - b) < eps

// ---------- data ----------
assert(ANGLE_MIN === -180 && ANGLE_MAX === 180 && ANGLE_STEP === 15, 'the range is -180..180 and the stepper moves in 15-degree intervals')
assert(anchorInsetSign(0) === 1 && anchorInsetSign(1) === -1 && anchorInsetSign(0.5) === 0, 'the pin is pushed one font size INSIDE the border it sits on (none at the middle)')
assert(clampAngle(200) === 180 && clampAngle(-200) === -180 && clampAngle(135.4) === 135 && clampAngle(-45) === -45, 'clamped to -180..180, whole degrees')
assert(DEFAULT_ANGLE_ANCHOR.text === 'start' && DEFAULT_ANGLE_ANCHOR.x === 0.5 && DEFAULT_ANGLE_ANCHOR.y === 0.5, 'defaults: Start pinned to the cell centre')
for (const text of ANGLE_TEXT_POINTS) for (const x of ANGLE_POINT_FRACTIONS) for (const y of ANGLE_POINT_FRACTIONS) {
  assert(JSON.stringify(normalizeAngleAnchor({ text, x, y })) === JSON.stringify({ text, x, y }), `a valid anchor is kept: ${text} ${x} ${y}`)
}
for (const bad of [undefined, null, 5, 'start', [], {}, { text: 'start' }, { text: 'left', x: 0, y: 0 }, { text: 'start', x: 0.3, y: 0 }, { text: 'start', x: 0, y: 2 }, { text: 'start', x: '0', y: 0 }]) {
  assert(normalizeAngleAnchor(bad) === undefined, `not an anchor: ${JSON.stringify(bad)}`)
}
assert(normalizeAllowOverlap(true) === true && normalizeAllowOverlap(false) === undefined && normalizeAllowOverlap('yes') === undefined && normalizeAllowOverlap(1) === undefined, 'allowOverlap is true or absent')
assert(isAnchorActive(45, DEFAULT_ANGLE_ANCHOR) && !isAnchorActive(0, DEFAULT_ANGLE_ANCHOR) && !isAnchorActive(45, undefined), 'an anchor acts only while rotated')
assert(isOverlapActive(10, true) && !isOverlapActive(0, true) && !isOverlapActive(10, false) && !isOverlapActive(10, undefined), 'overlap acts only on a rotated word')
assert(textPointFraction('start') === 0 && textPointFraction('middle') === 0.5 && textPointFraction('end') === 1, 'text point fractions')
{
  const style = parseCellStyle(JSON.stringify({ angle: 135, angleAnchor: { text: 'end', x: 1, y: 0 }, allowOverlap: true }))
  assert(style.angle === 135 && style.angleAnchor?.text === 'end' && style.angleAnchor.x === 1 && style.angleAnchor.y === 0 && style.allowOverlap === true, 'stored values are read back')
  const none = parseCellStyle('{"angle":30}')
  assert(!('angleAnchor' in none) && !('allowOverlap' in none) && none.angle === 30, 'old cells have neither field')
  const bad = parseCellStyle(JSON.stringify({ angle: 30, angleAnchor: { text: 'start', x: 0.7, y: 0 }, allowOverlap: 'yes' }))
  assert(!('angleAnchor' in bad) && !('allowOverlap' in bad), 'invalid stored values mean absent')
  assert(parseCellStyle('{"angle":400}').angle === 180 && parseCellStyle('{"angle":-400}').angle === -180 && parseCellStyle('{"angle":"x"}').angle === 0, 'a damaged angle is clamped / reset; valid values are untouched')
  assert(parseCellStyle('{"angle":-90}').angle === -90 && parseCellStyle('{"angle":90}').angle === 90 && parseCellStyle('{"angle":0}').angle === 0, 'existing valid angles are untouched')
  assert(!('angleAnchor' in parseCellStyle('not json')) && !('angleAnchor' in DEFAULT_CELL_STYLE), 'no anchor by default')
}

// ---------- default text point by edge + direction (until the user pins a text point themselves) ----------
assert(defaultTextPointFor(0, -45) === 'end' && defaultTextPointFor(0, -180) === 'end' && defaultTextPointFor(0, -1) === 'end', 'top edge, angle -180..0: the END of the word is pinned')
assert(defaultTextPointFor(0, 0) === null && defaultTextPointFor(0, 45) === null && defaultTextPointFor(0, 180) === null, 'top edge outside -180..0: no rule')
assert(defaultTextPointFor(1, 45) === 'start' && defaultTextPointFor(1, 180) === 'start' && defaultTextPointFor(1, 1) === 'start', 'bottom edge, angle 0..180: the START of the word is pinned')
assert(defaultTextPointFor(1, 0) === null && defaultTextPointFor(1, -45) === null, 'bottom edge outside 0..180: no rule')
for (const y of [0.5] as const) assert(defaultTextPointFor(y, 45) === null && defaultTextPointFor(y, -45) === null, 'a middle row has no rule')
assert(JSON.stringify(normalizeAngleAnchor({ text: 'end', x: 0.5, y: 0, manual: true })) === JSON.stringify({ text: 'end', x: 0.5, y: 0, manual: true }), 'the manual flag (the user chose the text point) is kept')
assert(!('manual' in (normalizeAngleAnchor({ text: 'end', x: 0.5, y: 0, manual: 'yes' }) ?? {})), 'anything but true is not a manual flag')

// ---------- the stepper is a loop ----------
assert(ANGLE_STEPPER_MAX === 195 && ANGLE_STEPPER_MIN === -195, 'the Stepper is given one step more than +-180, so it can ask for the wrap')
assert(resolveSteppedAngle(0, 15) === 15 && resolveSteppedAngle(165, 180) === 180 && resolveSteppedAngle(-165, -180) === -180, 'ordinary steps, including reaching 180 / -180')
assert(resolveSteppedAngle(180, 195) === 0, 'past +180 the angle goes round to 0')
assert(resolveSteppedAngle(-180, -195) === 0, 'past -180 the angle goes round to 0 (never a dead end)')
assert(resolveSteppedAngle(175, 190) === 180 && resolveSteppedAngle(-175, -190) === -180, 'a step that overshoots stops AT the end first')
assert(resolveSteppedAngle(0, 195) === 180 && resolveSteppedAngle(0, -195) === -180, 'a typed value beyond the end is clamped, not wrapped')
{
  // walking the + button all the way round returns to 0 and keeps going
  let angle = 0
  const seen: number[] = []
  for (let i = 0; i < 16; i += 1) {
    angle = resolveSteppedAngle(angle, Math.min(ANGLE_STEPPER_MAX, angle + ANGLE_STEP))
    seen.push(angle)
  }
  assert(seen[11] === 180 && seen[12] === 0 && seen[13] === 15, `0, 15 ... 165, 180, then 0, 15: ${seen.join()}`)
}

// ---------- the pivot ----------
const rect: CellPixelRect = { x: 100, y: 200, width: 80, height: 40 }
const styleOf = (extra: Partial<CellStyle>): CellStyle => ({ ...DEFAULT_CELL_STYLE, ...extra })

// the LEGACY result, re-derived here independently of the code under test
function legacyPivot(r: CellPixelRect, text: string, style: CellStyle): { x: number; y: number } {
  const lineHeight = style.fontSize * 1.4
  const blockHeight = text.split('\n').length * lineHeight
  const startY = r.y + verticalOffsetFor(style.verticalAlign, r.height, blockHeight)
  return { x: alignX(r, style.textAlign), y: startY + blockHeight / 2 }
}
for (const textAlign of ['left', 'center', 'right'] as const) {
  for (const verticalAlign of ['top', 'middle', 'bottom'] as const) {
    for (const text of ['abc', 'abc\ndef\nghi']) {
      for (const angle of [0, 45, -45, 90, 135, 180]) {
        const style = styleOf({ textAlign, verticalAlign, angle })
        const expected = legacyPivot(rect, text, style)
        const got = rotationPivot(rect, rect.y, rect.height, text, style)
        assert(got.x === expected.x && got.y === expected.y && got.targetX === expected.x && got.targetY === expected.y, `no anchor = the legacy pivot exactly: ${textAlign}/${verticalAlign}/${angle}`)
        // an anchor with angle 0, or without the laid-out lines, is ignored too
        const withAnchor = styleOf({ textAlign, verticalAlign, angle, angleAnchor: { text: 'end', x: 1, y: 1 } })
        const ignored = rotationPivot(rect, rect.y, rect.height, text, withAnchor)
        assert(ignored.x === expected.x && ignored.y === expected.y && ignored.targetX === expected.x, 'an anchor is ignored without the laid-out lines')
        if (angle === 0) {
          const zero = rotationPivot(rect, rect.y, rect.height, text, withAnchor, { lines: [{ lineStartX: 100, totalWidth: 30 }] })
          assert(zero.x === expected.x && zero.targetX === expected.x && zero.targetY === expected.y, 'angle 0 ignores the anchor')
        }
      }
    }
  }
}

// the anchored pivot: the pinned text point lands on the chosen cell point, for every combination
const apply = (pivot: { x: number; y: number; targetX: number; targetY: number }, angle: number, px: number, py: number): { x: number; y: number } => {
  const rad = (angle * Math.PI) / 180
  const dx = px - pivot.x
  const dy = py - pivot.y
  return { x: pivot.targetX + dx * Math.cos(rad) - dy * Math.sin(rad), y: pivot.targetY + dx * Math.sin(rad) + dy * Math.cos(rad) }
}
const single = [{ lineStartX: 110, totalWidth: 60 }] // a 60-wide word, centred in the 80-wide cell
// Prompt 289 (R-2): the pin sits inside a border by the part of the word's ink (across its lines) that the rotation turns toward that border, plus a 2 pt gap
// (plus an inward tick). Re-derived here: without measured ink the ink reaches 0.4 font sizes above the line centre and 0.6 below.
const GAP = (2 * 96) / 72
const expectedInset = (side: number, axis: 'x' | 'y', angle: number, up: number, down: number, tick = 0): number => {
  if (side === 0) return 0
  const rad = (angle * Math.PI) / 180
  const along = (dy: number): number => (axis === 'x' ? -dy * Math.sin(rad) : dy * Math.cos(rad))
  return Math.max(0, side * along(-up), side * along(down)) + GAP + Math.max(0, tick)
}
assert(near(ANCHOR_GAP_PT, 2) && near(ANCHOR_GAP_UNITS, GAP), 'the gap is 2 pt (figure units are 96 per inch)')
for (const text of ANGLE_TEXT_POINTS) {
  for (const x of ANGLE_POINT_FRACTIONS) {
    for (const y of ANGLE_POINT_FRACTIONS) {
      for (const angle of [45, 90, -45, 135, 180, -135, 1]) {
        const style = styleOf({ angle, textAlign: 'center', verticalAlign: 'middle', angleAnchor: { text, x, y } })
        const pivot = rotationPivot(rect, rect.y, rect.height, 'word', style, { lines: single })
        const fontSize = style.fontSize
        const cellX = rect.x + x * rect.width + anchorInsetSign(x) * expectedInset(-anchorInsetSign(x), 'x', angle, 0.4 * fontSize, 0.6 * fontSize)
        const cellY = rect.y + y * rect.height + anchorInsetSign(y) * expectedInset(-anchorInsetSign(y), 'y', angle, 0.4 * fontSize, 0.6 * fontSize)
        assert(near(pivot.targetX, cellX) && near(pivot.targetY, cellY), `the target is the cell point (${x}, ${y}) pulled inside any border it is on by the ink's reach + 2 pt (${angle})`)
        // the word's baseline runs left (start) to right (end) along y = its vertical middle
        const start = apply(pivot, angle, 110, pivot.y)
        const end = apply(pivot, angle, 170, pivot.y)
        const pinned = text === 'start' ? start : text === 'end' ? end : { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }
        assert(near(pinned.x, cellX) && near(pinned.y, cellY), `${text} of the word sits ON cell point (${x}, ${y}) at ${angle} deg: ${JSON.stringify(pinned)}`)
        const rad = (angle * Math.PI) / 180
        assert(near(end.x - start.x, 60 * Math.cos(rad)) && near(end.y - start.y, 60 * Math.sin(rad)), 'the word keeps its length and runs at the angle (positive = clockwise)')
      }
    }
  }
}

// the offset (Prompt 289, was one font size): at 90 degrees the lines run along a top / bottom border, so nothing of the cross-section points at it: the pin is
// exactly 2 pt inside. At 45 degrees, with a 14 px font, the ink below the line (0.6 x 14) turned 45 degrees reaches toward the bottom border.
{
  const fourteen = (anchor: AngleAnchor, angle = 45): ReturnType<typeof rotationPivot> =>
    rotationPivot(rect, rect.y, rect.height, 'word', styleOf({ fontSize: 14, angle, angleAnchor: anchor }), { lines: single })
  assert(near(fourteen({ text: 'start', x: 0.5, y: 0 }, 90).targetY, rect.y + GAP) && near(fourteen({ text: 'start', x: 0.5, y: 1 }, -90).targetY, rect.y + rect.height - GAP), '90 / -90 degrees at the top / bottom border: exactly 2 pt inside')
  assert(near(fourteen({ text: 'start', x: 0, y: 0.5 }, 0.0001).targetX, rect.x + GAP, 1e-3), 'an almost unrotated word at the left border: 2 pt inside')
  const bottom = fourteen({ text: 'end', x: 0.5, y: 1 })
  assert(near(bottom.targetX, rect.x + rect.width / 2) && near(bottom.targetY, rect.y + rect.height - (0.6 * 14 * Math.SQRT1_2 + GAP)), 'bottom border midpoint at 45: the descender side reaches down, + 2 pt')
  const top = fourteen({ text: 'start', x: 0.5, y: 0 })
  assert(near(top.targetY, rect.y + 0.4 * 14 * Math.SQRT1_2 + GAP), 'top border midpoint at 45: the ascender side reaches up, + 2 pt')
  assert(bottom.targetY > rect.y + rect.height - 14 && top.targetY < rect.y + 14, 'both are closer to the border than the old one-font-size rule')
  const centre = fourteen({ text: 'middle', x: 0.5, y: 0.5 })
  assert(near(centre.targetX, rect.x + rect.width / 2) && near(centre.targetY, rect.y + rect.height / 2), 'the centre has no offset')
  const corner = fourteen({ text: 'start', x: 1, y: 1 })
  assert(corner.targetX < rect.x + rect.width - GAP + 1e-9 && corner.targetY < rect.y + rect.height - GAP + 1e-9, 'a corner is pulled in on both axes')
}

// ticks: an INWARD tick on the pinned border adds its length (the gap is measured from the tick's inner end); an outward tick, or a tick on another border, changes nothing
{
  const withTick = (edge: 'top' | 'bottom' | 'left' | 'right', lengthPx: number): CellStyle['borders'] => ({ ...DEFAULT_CELL_STYLE.borders, [edge]: { ...DEFAULT_CELL_STYLE.borders[edge], tick: { lengthPx } } })
  const at = (anchor: AngleAnchor, angle: number, borders = DEFAULT_CELL_STYLE.borders) => rotationPivot(rect, rect.y, rect.height, 'word', styleOf({ fontSize: 12, angle, angleAnchor: anchor, borders }), { lines: single })
  const top = { text: 'start', x: 0.5, y: 0 } as const
  assert(near(at(top, 90, withTick('top', 5)).targetY, rect.y + 5 + GAP), 'inward top tick 5: the pin is tick length + 2 pt below the border')
  assert(near(at(top, 90, withTick('top', -5)).targetY, rect.y + GAP), 'outward top tick: no change')
  assert(near(at(top, 90, withTick('bottom', 5)).targetY, rect.y + GAP), 'a tick on another border: no change')
  assert(near(at({ text: 'end', x: 1, y: 0 }, -45, withTick('right', 6)).targetX, at({ text: 'end', x: 1, y: 0 }, -45).targetX - 6), 'an inward right tick moves a right-corner pin in by its length')
  assert(near(at({ text: 'start', x: 0.5, y: 1 }, -90, withTick('bottom', 8)).targetY, rect.y + rect.height - 8 - GAP), 'inward bottom tick 8, -90 degrees')
}

// the GAP itself, measured on the drawn geometry: with measured ink (inkTop / inkBottom per line, as layoutTextLines gives them), turn the ink box's corners by the
// rotation and find the nearest one to the border: it is exactly 2 pt (+ an inward tick) away, for the axis-label cases of the prompt (-45 and 90, top-edge midpoint and corner).
{
  const lines = [{ lineStartX: 110, totalWidth: 60, inkTop: 215.5, inkBottom: 226.4 }] // a 12 px word: line centre 220 (middle of the 40-tall cell)
  const nearestGap = (anchor: AngleAnchor, angle: number, tickTop = 0, tickSide = 0): { top: number; side: number } => {
    const borders = { ...DEFAULT_CELL_STYLE.borders, top: { ...DEFAULT_CELL_STYLE.borders.top, tick: tickTop ? { lengthPx: tickTop } : null }, left: { ...DEFAULT_CELL_STYLE.borders.left, tick: tickSide ? { lengthPx: tickSide } : null }, right: { ...DEFAULT_CELL_STYLE.borders.right, tick: tickSide ? { lengthPx: tickSide } : null } }
    const style = parseCellStyle(JSON.stringify({ ...styleOf({ fontSize: 12, angle, angleAnchor: anchor }), borders }))
    const pivot = rotationPivot(rect, rect.y, rect.height, 'word', style, { lines })
    const corners = [[110, 215.5], [170, 215.5], [110, 226.4], [170, 226.4]].map(([px, py]) => apply(pivot, angle, px, py))
    const top = Math.min(...corners.map((c) => c.y)) - rect.y - Math.max(0, tickTop)
    const side = anchor.x === 0 ? Math.min(...corners.map((c) => c.x)) - rect.x - Math.max(0, tickSide) : anchor.x === 1 ? rect.x + rect.width - Math.max(0, tickSide) - Math.max(...corners.map((c) => c.x)) : Number.NaN
    return { top, side }
  }
  for (const tick of [0, 5, -5]) {
    assert(near(nearestGap({ text: 'end', x: 0.5, y: 0 }, -45, tick).top, GAP), `-45, top-edge midpoint, tick ${tick}: the nearest ink is 2 pt from the border / inward tick end`)
    assert(near(nearestGap({ text: 'start', x: 0.5, y: 0 }, 90, tick).top, GAP), `90, top-edge midpoint, tick ${tick}: 2 pt`)
    const c45 = nearestGap({ text: 'end', x: 1, y: 0 }, -45, tick, tick)
    assert(near(c45.top, GAP) && c45.side >= GAP - 1e-9, `-45, top-right corner, tick ${tick}: 2 pt from the top, at least 2 pt from the side (${c45.side})`)
    const c90 = nearestGap({ text: 'start', x: 0, y: 0 }, 90, tick, tick)
    assert(near(c90.top, GAP) && near(c90.side, GAP), `90, top-left corner, tick ${tick}: 2 pt from both borders`)
  }
}

// merged block: the rect passed in IS the whole merged block
{
  const block: CellPixelRect = { x: 0, y: 0, width: 200, height: 120 }
  const style = styleOf({ angle: 45, angleAnchor: { text: 'end', x: 0.5, y: 1 } })
  const pivot = rotationPivot(block, block.y, block.height, 'word', style, { lines: [{ lineStartX: 70, totalWidth: 60 }] })
  assert(near(pivot.targetX, 100) && near(pivot.targetY, 120 - expectedInset(1, 'y', 45, 0.4 * 12, 0.6 * 12)), 'a merged block: the bottom-border MIDPOINT of the whole block, the ink reach + 2 pt above the border')
}

// multi-line text: ALONG the lines the block's own start / end / centre edge; ACROSS the lines the line nearest the border the word is pinned to.
{
  const base = { textAlign: 'center' as const, verticalAlign: 'top' as const, fontSize: 10 }
  // a three-line, centre-aligned word: widths 40, 60 (widest), 30 in a cell 80 wide (x 100..180); line centres at y 207, 221, 235
  const lines = [
    { lineStartX: 120, totalWidth: 40 },
    { lineStartX: 110, totalWidth: 60 },
    { lineStartX: 125, totalWidth: 30 }
  ]
  const centreY = [207, 221, 235]
  const pin = (anchor: AngleAnchor, angle: number, ls = lines) => rotationPivot(rect, rect.y, rect.height, 'a\nb\nc', styleOf({ ...base, angle, angleAnchor: anchor }), { lines: ls })

  // ALONG: the block edges, not one line's own start / end
  assert(near(pin({ text: 'start', x: 0.5, y: 0.5 }, 45).x, 110), 'START = the left edge of the whole block (its widest line), not the first line\'s own start')
  assert(near(pin({ text: 'end', x: 0.5, y: 0.5 }, 45).x, 170), 'END = the right edge of the whole block, not the short last line\'s end')
  assert(near(pin({ text: 'middle', x: 0.5, y: 0.5 }, 45).x, 140), 'MIDDLE = the centre of the block')

  // ACROSS: the line nearest the border (the four cases of the reference picture)
  assert(near(pin({ text: 'start', x: 0.5, y: 1 }, -45).y, centreY[2]), 'bottom border, rising up-right (-45): the LAST line (it is the lower one)')
  assert(near(pin({ text: 'start', x: 0.5, y: 1 }, -40).y, centreY[2]), 'bottom border at -40: still the last line')
  assert(near(pin({ text: 'start', x: 0.5, y: 0 }, 45).y, centreY[0]), 'top border, falling down-right (+45): the FIRST line (it is the upper one)')
  assert(near(pin({ text: 'start', x: 0.5, y: 0 }, 40).y, centreY[0]), 'top border at +40: the first line')
  assert(near(pin({ text: 'start', x: 0.5, y: 0.5 }, 45).y, centreY[1]), 'a centre pin has no border: the middle of the block')
  assert(near(pin({ text: 'start', x: 0.5, y: 1 }, 90).y, centreY[1]), 'lines parallel to the border (90 degrees): no line is nearer, the block middle')
  const half = pin({ text: 'start', x: 0.5, y: 1 }, 60).y
  assert(half > centreY[1] && half < centreY[2], 'between: the pin moves smoothly (60 degrees is partway), never jumping')
  assert(near(pin({ text: 'start', x: 0, y: 0.5 }, 45).y, centreY[0]) || near(pin({ text: 'start', x: 0, y: 0.5 }, 45).y, centreY[2]), 'a left-border pin chooses by the side the lines stack toward')
  assert(near(pin({ text: 'start', x: 0, y: 0.5 }, 45).y, centreY[2]) && near(pin({ text: 'start', x: 1, y: 0.5 }, 45).y, centreY[0]), 'at +45 the lines stack down-left: a left pin takes the last line, a right pin the first')

  // the reference picture, bottom row: first line LONG, second short (centred) and the other way round - the pin is the same place on the block
  const longFirst = [
    { lineStartX: 100, totalWidth: 70 },
    { lineStartX: 120, totalWidth: 30 }
  ]
  const shortFirst = [
    { lineStartX: 120, totalWidth: 30 },
    { lineStartX: 100, totalWidth: 70 }
  ]
  const two = (anchor: AngleAnchor, angle: number, ls: typeof longFirst) => rotationPivot(rect, rect.y, rect.height, 'a\nb', styleOf({ ...base, angle, angleAnchor: anchor }), { lines: ls })
  assert(near(two({ text: 'start', x: 0.5, y: 0 }, 45, longFirst).x, 100) && near(two({ text: 'start', x: 0.5, y: 0 }, 45, shortFirst).x, 100), 'top border, START: the block start edge whichever line is longer')
  assert(near(two({ text: 'start', x: 0.5, y: 0 }, 45, shortFirst).y, 207) && near(two({ text: 'start', x: 0.5, y: 1 }, -45, shortFirst).y, 221), 'the line nearest the border: first at the top border, last at the bottom border')
  // right-aligned and left-aligned blocks: the block edge is still the widest line's
  const leftBlock = [
    { lineStartX: 100, totalWidth: 70 },
    { lineStartX: 100, totalWidth: 20 }
  ]
  assert(near(two({ text: 'end', x: 0.5, y: 1 }, -45, leftBlock).x, 170), 'left-aligned: END is where the LONG line ends, not the short last line')
  // blank lines at either end do not stretch the block
  const blanks = [
    { lineStartX: 140, totalWidth: 0 },
    { lineStartX: 110, totalWidth: 60 },
    { lineStartX: 190, totalWidth: 0 }
  ]
  const blank = rotationPivot(rect, rect.y, rect.height, '\nword\n', styleOf({ ...base, angle: 30, angleAnchor: { text: 'end', x: 0.5, y: 0.5 } }), { lines: blanks })
  assert(near(blank.x, 170) && near(rotationPivot(rect, rect.y, rect.height, '\nword\n', styleOf({ ...base, angle: 30, angleAnchor: { text: 'start', x: 0.5, y: 0.5 } }), { lines: blanks }).x, 110), 'blank lines are ignored for the block edges')
  assert(near(pin({ text: 'start', x: 0, y: 0 }, 45).targetX, 100 + expectedInset(-1, 'x', 45, 18, 20)) && near(pin({ text: 'start', x: 0, y: 0 }, 45).targetY, 200 + expectedInset(-1, 'y', 45, 18, 20)), 'top-left corner, three lines: the pin (block middle at 45) is inside both borders by the whole block\'s ink reach (18 up, 20 down) + 2 pt')
}

// more than two lines, with the three line alignments (the menu's Lines row): flush side exact, ragged side the outermost line, across = first / last line
{
  const four = (textAlign: 'left' | 'center' | 'right', widths: number[]) => {
    // lay the lines out the way layoutTextLines does for a cell 80 wide at x 100
    return widths.map((w) => ({ lineStartX: textAlign === 'left' ? 100 : textAlign === 'center' ? 140 - w / 2 : 180 - w, totalWidth: w }))
  }
  const widths = [50, 20, 70, 35] // four lines, the widest in the middle
  const at = (textAlign: 'left' | 'center' | 'right', text: 'start' | 'middle' | 'end', y: 0 | 0.5 | 1, angle: number) =>
    rotationPivot(rect, rect.y, rect.height, 'a\nb\nc\nd', styleOf({ textAlign, verticalAlign: 'top', fontSize: 10, angle, angleAnchor: { text, x: 0.5, y } }), { lines: four(textAlign, widths) })
  // left aligned: START is the exact shared edge, END is the widest line's end
  assert(near(at('left', 'start', 1, -45).x, 100) && near(at('left', 'end', 1, -45).x, 170), 'left-aligned, 4 lines: Start = the shared left edge, End = the widest line\'s end')
  // right aligned: END is the exact shared edge, START is the widest line's start
  assert(near(at('right', 'end', 1, -45).x, 180) && near(at('right', 'start', 1, -45).x, 110), 'right-aligned, 4 lines: End = the shared right edge, Start = the widest line\'s start')
  // centred: both edges are the widest line's
  assert(near(at('center', 'start', 1, -45).x, 105) && near(at('center', 'end', 1, -45).x, 175), 'centred, 4 lines: both ends are the widest line\'s')
  // across: the OUTER line - the widest line (the 3rd) is never what the word hangs from
  const centres = [207, 221, 235, 249]
  assert(near(at('left', 'start', 1, -45).y, centres[3]) && near(at('left', 'start', 0, 45).y, centres[0]), 'bottom border -> the last of the four lines; top border -> the first (never a middle line)')
  assert(near(at('left', 'start', 0.5, 45).y, (centres[0] + centres[3]) / 2), 'a centre pin: the middle of the block')
  // alignment decides how the lines sit against each other, so the same anchor gives a different block position
    assert(near(at('left', 'middle', 0.5, 45).x, 135) && near(at('right', 'middle', 0.5, 45).x, 145), 'Middle follows the block: left-aligned (100..170) = 135, right-aligned (110..180) = 145')
  // verticalAlign is irrelevant under an anchor: the pinned point lands on the cell point for any of them
  for (const verticalAlign of ['top', 'middle', 'bottom'] as const) {
    const style = styleOf({ textAlign: 'left', verticalAlign, fontSize: 10, angle: -45, angleAnchor: { text: 'start', x: 0.5, y: 1 } })
    const pivot = rotationPivot(rect, rect.y, rect.height, 'a\nb\nc\nd', style, { lines: four('left', widths).map((l) => ({ ...l })) })
    assert(near(pivot.targetX, 140) && near(pivot.targetY, 240 - expectedInset(1, 'y', -45, 46, 6)), 'the target is the cell point whatever the vertical alignment (pinned at the last line: 46 of ink above, 6 below)')
  }
}

// ---------- SVG transform text ----------
{
  const legacy = rotationPivot(rect, rect.y, rect.height, 'abc', styleOf({ angle: 30 }))
  assert(rotationTransformSvg(30, legacy) === `rotate(30 ${legacy.x} ${legacy.y})`, 'without an anchor the SVG transform is byte-for-byte the old rotate(angle x y)')
  const anchored = rotationPivot(rect, rect.y, rect.height, 'abc', styleOf({ angle: 30, angleAnchor: { text: 'end', x: 1, y: 0.5 } }), { lines: single })
  const text = rotationTransformSvg(30, anchored)
  assert(text.startsWith('translate(') && text.includes('rotate(30)') && text.includes(') translate('), `anchored: translate / rotate / translate: ${text}`)
}

// ---------- Prompt 289: the SVG export and the canvas (screen and PNG) put the anchored word in the same place (within 0.5 pt) ----------
{
  const PT = 72 / 96
  const lines = [{ lineStartX: 110, totalWidth: 60, inkTop: 215.5, inkBottom: 226.4 }]
  const tick = (lengthPx: number) => ({ ...DEFAULT_CELL_STYLE.borders, top: { ...DEFAULT_CELL_STYLE.borders.top, tick: { lengthPx } } })
  for (const angle of [-45, 90, 30, -135]) {
    for (const anchor of [{ text: 'end', x: 0.5, y: 0 }, { text: 'start', x: 0, y: 0 }, { text: 'end', x: 1, y: 0 }] as const) {
      for (const borders of [DEFAULT_CELL_STYLE.borders, tick(5), tick(-5)]) {
        const pivot = rotationPivot(rect, rect.y, rect.height, 'word', styleOf({ angle, angleAnchor: anchor, borders }), { lines })
        // canvas: record the context calls and compose them
        let m = [1, 0, 0, 1, 0, 0]
        const mul = (a: number[], b: number[]): number[] => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]]
        applyRotationToContext({ translate: (x, y) => { m = mul(m, [1, 0, 0, 1, x, y]) }, rotate: (r) => { m = mul(m, [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0]) } }, angle, pivot)
        // SVG: parse the transform text the export writes
        let s = [1, 0, 0, 1, 0, 0]
        for (const part of rotationTransformSvg(angle, pivot).matchAll(/(translate|rotate)\(([^)]*)\)/g)) {
          const n = part[2].trim().split(/[\s,]+/).map(Number)
          if (part[1] === 'translate') s = mul(s, [1, 0, 0, 1, n[0], n[1]])
          else {
            const r = (n[0] * Math.PI) / 180
            const [cx, cy] = [n[1] ?? 0, n[2] ?? 0]
            s = mul(mul(mul(s, [1, 0, 0, 1, cx, cy]), [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0]), [1, 0, 0, 1, -cx, -cy])
          }
        }
        for (const [px, py] of [[110, 215.5], [170, 215.5], [110, 226.4], [170, 226.4]]) {
          const a = [m[0] * px + m[2] * py + m[4], m[1] * px + m[3] * py + m[5]]
          const b = [s[0] * px + s[2] * py + s[4], s[1] * px + s[3] * py + s[5]]
          assert(Math.hypot(a[0] - b[0], a[1] - b[1]) * PT < 0.5, `SVG and canvas agree within 0.5 pt at ${angle} ${JSON.stringify(anchor)}`)
        }
      }
    }
  }
}

// ---------- rotated bounds, the whole -180..180 range ----------
{
  const r: CellPixelRect = { x: 0, y: 0, width: 100, height: 50 }
  const lines = [{ lineStartX: 0, totalWidth: 60 }]
  const style = (angle: number, anchor: AngleAnchor): CellStyle => styleOf({ angle, textAlign: 'left', verticalAlign: 'middle', fontSize: 12, angleAnchor: anchor })
  const h = 12 * 1.4
  // start pinned to the cell centre
  const at = (angle: number) => rotatedTextBounds(r, 'word', style(angle, { text: 'start', x: 0.5, y: 0.5 }), { lines })!
  const b180 = at(180)
  assert(near(b180.minX, 50 - 60) && near(b180.maxX, 50) && near(b180.minY, 25 - h / 2) && near(b180.maxY, 25 + h / 2), `180 degrees: the word runs LEFT of the pin: ${JSON.stringify(b180)}`)
  const b90 = at(90)
  assert(near(b90.minX, 50 - h / 2) && near(b90.maxX, 50 + h / 2) && near(b90.minY, 25) && near(b90.maxY, 85), `90 degrees: the word runs DOWN: ${JSON.stringify(b90)}`)
  const bm90 = at(-90)
  assert(near(bm90.minY, 25 - 60) && near(bm90.maxY, 25), '-90 degrees: the word runs UP')
  const b135 = at(135)
  assert(near(b135.minX, 50 - (60 * Math.SQRT1_2 + (h / 2) * Math.SQRT1_2)) && b135.maxY > 25, '135 degrees: up past the vertical, down-left')
  const bm135 = at(-135)
  assert(bm135.minY < 25 - 40 && bm135.minX < 50 - 40, '-135 degrees: up-left')
  // spill past the cell: a word pinned at the bottom-border midpoint and rotated 45 goes below the cell
  const spill = rotatedTextBounds(r, 'word', style(45, { text: 'start', x: 0.5, y: 1 }), { lines })!
  assert(spill.maxY > 50 && spill.maxX > 50, 'the bounds reach past the cell edge (what the export bleed uses)')
  assert(rotatedTextBounds(r, 'word', style(45, { text: 'start', x: 0.5, y: 1 }), { lines: [] }) === null, 'no lines: no bounds')
}

// ---------- wiring ----------
{
  const root = join(__dirname, '..', '..')
  const read = (p: string): string => readFileSync(join(root, p), 'utf8')
  const grid = read('src/renderer/src/components/figures/FigureGridCanvas.tsx')
  const exp = read('src/renderer/src/components/figures/figureExport.ts')
  assert(grid.includes('rotationPivot(rect, rowTop, rowHeight, displayText, style, { lines })') && grid.includes('applyRotationToContext(ctx, style.angle, pivot)'), 'canvas: one rotationPivot call site, one transform helper')
  assert((exp.match(/rotationPivot\(rect, rect\.y, rect\.height, displayText, style, \{ lines \}\)/g) ?? []).length === 2 && exp.includes('rotationTransformSvg(style.angle, pivot)'), 'SVG and PNG: one rotationPivot call site each')
  assert(/if \(!isOverlapActive\(style\.angle, style\.allowOverlap\)\) \{\s*ctx\.beginPath\(\)/.test(grid), 'canvas: the cell clip is skipped only for a rotated Allow-overlap word')
  assert((exp.match(/isOverlapActive\(style\.angle, style\.allowOverlap\)/g) ?? []).length === 2, 'SVG and PNG: the clip is skipped only for a rotated Allow-overlap word')
  assert(exp.includes('panelInkBleed(') && grid.includes('panelInkBleed('), 'exports and canvas reserve room for spilling ink')
  // Prompt 287 (K-13, I-6 option 1): the toolbar unit is ONE `Rotate text` icon button with a ▾; its list holds 0° / 90° / 270°, then `Angle` (the stepper and reset)
  assert(grid.includes('aria-label="Rotate text"') && grid.includes('<PickedIcon name="rotateText" />') && !grid.includes('Angle ▾') && !grid.includes('ROTATION_STEP'), 'the toolbar has one Rotate text icon button that opens the menu (no Angle word)')
  assert(grid.includes("{ stored: 90, label: '90°'") && grid.includes("{ stored: -90, label: '270°'") && grid.includes('onClick={() => applyAngle(choice.stored)}'), 'the list offers 0°, 90° and 270° (stored -90, as the stepper wrote it) through applyAngle')
  assert(grid.includes('applyAngle = (requested: number)') && grid.includes('onChange={applyAngle}'), 'the toolbar stepper goes through applyAngle (wrap + default text point)')
  assert(grid.includes('angle: DEFAULT_CELL_STYLE.angle, angleAnchor: null, allowOverlap: null'), 'the reset button resets the angle AND the anchor AND Allow overlap')
  const menuStart = grid.indexOf('className="bs-figure-grid-angle-menu"')
  const menu = grid.slice(menuStart, grid.indexOf('</ToolbarPopover>', menuStart))
  assert((grid.match(/\{renderAngleStepper\(\)\}/g) ?? []).length === 1 && menu.includes('{renderAngleStepper()}') && menu.includes('>Angle</span>'), 'the stepper is once, in the menu as `Angle` (Prompt 287: was on the toolbar)')
  // Prompt 289/293: Angle, the quick angles (no divider between), divider, `Anchor text`, `Position of text` (Text point), `To position in cell` (Cell point)
  const order = ['>Angle</span>', 'aria-label="Text angle"', 'bs-figure-grid-angle-divider', 'Anchor text', 'aria-label="Text point"', 'Position of text', 'To position in cell', 'aria-label="Cell point"', 'Reset anchor', 'Allow overlap']
  let from = 0
  for (const marker of order) {
    const at = menu.indexOf(marker, from)
    assert(at >= 0, `the menu has ${marker} in order`)
    from = at + marker.length
  }
  assert(!menu.includes('>Other angle<') && !/heading[^>]*>\s*Angle\s*</.test(menu) && !menu.includes('>Pin<') && !menu.includes('>To<'), 'no `Angle` heading (the `Angle` row word is not one), no `Other angle`, and the old `Pin` / `To` labels are gone')
  assert(!grid.includes('Line alignment within the word') && !grid.includes('>Lines<'), 'no new line-alignment options in the Angle menu')
  assert(grid.includes('const alignmentAnchored =') && grid.includes('(alignmentAnchored && v !== \'middle\')'), 'the existing alignment grid greys out its top / bottom options while the selection is anchored')
  assert(grid.includes('applyStylePatch(alignmentAnchored ? { textAlign: h } : { textAlign: h, verticalAlign: v })'), 'while anchored, the alignment buttons change only the horizontal alignment (the stored vertical one is left alone)')
  assert(grid.includes('bs-figure-grid-anchored-hint') && grid.includes('Reset anchor') && grid.includes('Allow overlap') && grid.includes('Text point') && grid.includes('Cell point'), 'the menu has its controls and the Anchored hint')
}
console.log('verify-angle-anchor: all checks passed')
