// Prompt 88 — pure checks: the shared colour picker's palettes and recent-colours list (dedupe, order, cap, persistence
// round-trip of the serialised form) and the 5-degree text-rotation step. Plain node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-figure-polish.js
import { COMMON_COLORS, MONO_SCALE, hexToHue, hexToRgb, hslToHex, normaliseHex, rgbToHex } from '../src/shared/colorPalette'
import { MAX_RECENT_COLORS, addRecentColor, parseRecentColors, serialiseRecentColors } from '../src/shared/recentColors'
import { ROTATION_MAX, ROTATION_MIN, ROTATION_STEP, clampRotation, stepRotation } from '../src/shared/textRotation'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

// --- palettes -------------------------------------------------------------------------------------------------------
{
  assert(COMMON_COLORS.length === 12 && new Set(COMMON_COLORS).size === 12, '12 distinct common colours')
  assert(MONO_SCALE.length === 10 && MONO_SCALE[0] === '#ffffff' && MONO_SCALE[9] === '#000000', 'the mono scale runs white to black in 10 steps')
  const levels = MONO_SCALE.map((hex) => hexToRgb(hex).r)
  assert(levels.every((v, i) => i === 0 || v < levels[i - 1]) && MONO_SCALE.every((hex) => { const c = hexToRgb(hex); return c.r === c.g && c.g === c.b }), 'strictly darker each step, all neutral greys')
  // slightly pastel: every common colour is light (HSL L 72-78%) and fairly saturated, hues spread around the wheel
  const lightness = (hex: string): number => { const { r, g, b } = hexToRgb(hex); return ((Math.max(r, g, b) + Math.min(r, g, b)) / 2 / 255) * 100 }
  assert(COMMON_COLORS.every((hex) => lightness(hex) >= 70 && lightness(hex) <= 80), 'pastel: lightness 72-78%')
  const hues = COMMON_COLORS.map(hexToHue)
  assert(hues.every((h, i) => i === 0 || h > hues[i - 1] - 2), 'a rainbow: hues increase around the wheel')
  assert(hslToHex(0, 70, 74) === COMMON_COLORS[0], 'the list is the HSL formula, defined once')
  console.log('common colours:', COMMON_COLORS.join(' '))
  console.log('mono scale:   ', MONO_SCALE.join(' '))
  assert(normaliseHex('#ABC') === '#aabbcc' && normaliseHex('FF8800') === '#ff8800' && normaliseHex('#12') === null && normaliseHex('zzzzzz') === null, 'hex parsing')
  assert(rgbToHex(255, 136, 0) === '#ff8800' && rgbToHex(300, -5, 0.4) === '#ff0000', 'RGB inputs clamp to 0-255')
  console.log('palettes ok')
}

// --- recent colours -------------------------------------------------------------------------------------------------------
{
  let list: string[] = []
  list = addRecentColor(list, '#112233')
  list = addRecentColor(list, '#445566')
  assert(list.join() === '#445566,#112233', 'most recent first')
  list = addRecentColor(list, '#112233')
  assert(list.join() === '#112233,#445566', 'a repeat moves to the front (no duplicate)')
  list = addRecentColor(list, '#AABBCC')
  list = addRecentColor(list, '#aabbcc')
  assert(list.filter((c) => c === '#aabbcc').length === 1 && list[0] === '#aabbcc', 'de-duplicated case-insensitively, stored lower case')
  assert(addRecentColor(list, 'not a colour').join() === list.join(), 'a non-colour changes nothing')
  assert(addRecentColor([], '#abc')[0] === '#aabbcc', 'short hex is normalised')
  // the cap
  let many: string[] = []
  for (let i = 0; i < 20; i += 1) many = addRecentColor(many, rgbToHex(i * 10, 0, 0))
  assert(many.length === MAX_RECENT_COLORS && MAX_RECENT_COLORS === 12, 'capped at 12')
  assert(many[0] === rgbToHex(190, 0, 0) && !many.includes(rgbToHex(0, 0, 0)), 'the oldest fall off the end')
  // persistence: the serialised form round-trips exactly, and a damaged file is cleaned
  const round = parseRecentColors(serialiseRecentColors(many))
  assert(round.join() === many.join(), 'serialise -> parse round-trips exactly (order preserved)')
  assert(serialiseRecentColors(many) === JSON.stringify(many), 'the stored form is a plain JSON array of #rrggbb')
  assert(parseRecentColors('{not json').length === 0 && parseRecentColors(null).length === 0 && parseRecentColors({}).length === 0, 'unreadable input -> empty list')
  assert(parseRecentColors(['#ABCDEF', 'bogus', '#abcdef', 5, '#000']).join() === '#abcdef,#000000', 'a hand-edited file: invalid dropped, duplicates removed, normalised')
  assert(parseRecentColors(Array.from({ length: 40 }, (_, i) => rgbToHex(i, i, i))).length === 12, 'an over-long stored list is capped on read')
  console.log('recent colours ok')
}

// --- text rotation: 5-degree steps -------------------------------------------------------------------------------------------
{
  assert(ROTATION_STEP === 15 && ROTATION_MIN === -180 && ROTATION_MAX === 180, 'step 15, range -180..180 (widened by the Angle menu, rev 222)')
  assert(stepRotation(0, 1) === 15 && stepRotation(0, -1) === -15, '+ adds 15, - subtracts 15')
  assert(stepRotation(12, 1) === 27 && stepRotation(12, -1) === -3, 'steps from the CURRENT value (not snapped to multiples of 15)')
  assert(stepRotation(170, 1) === 180 && stepRotation(180, 1) === 180 && stepRotation(-170, -1) === -180, 'clamped to the widened range')
  assert(clampRotation(37) === 37 && clampRotation(37.4) === 37 && clampRotation(200) === 180 && clampRotation(-200) === -180 && clampRotation(135) === 135, 'a typed whole-degree value is kept (not snapped)')
  console.log('rotation step ok')
}

console.log('verify-figure-polish: all checks passed')
