// Prompt 133 (§8.6B.3 / §8.6B.5 / §8.6B.7) - the pure logic of the minimal display panel (src/shared/displayPanel.ts): field ranges and steps, number formatting and typed parsing,
// the orange "departs from a linear, full-range display" rules, the log gamma slider's native range, the Auto menu's options and the invariant on commit. Plain node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-display-panel-logic.js
import { autoOptions, changedFlags, commitMax, commitMin, fieldScale, formatField, gammaFromLog, gammaToLog, GAMMA_SLIDER, maxFieldRange, minFieldRange, parseField, DISPLAY_WRITE_DEBOUNCE_MS } from '../src/shared/displayPanel'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

// ---- number formatting / parsing (integers with thousands separators; four significant figures for float)
assert(formatField(18377, 'ushort') === '18,377' && formatField(1204, 'uchar') === '1,204' && formatField(0, 'ushort') === '0' && formatField(65535, 'ushort') === '65,535', 'integers carry thousands separators')
assert(formatField(1234.5678, 'float') === '1,235' && formatField(0.012345, 'float') === '0.01235' && formatField(-0.5, 'float') === '-0.5', 'float: four significant figures')
assert(parseField('18,377') === 18377 && parseField(' 1 204 ') === 1204 && parseField('-0.5') === -0.5 && parseField('1e3') === 1000, 'typed input: separators and spaces are ignored')
assert(parseField('') === null && parseField('abc') === null && parseField('12abc') === null && parseField('NaN') === null && parseField('1,2,x') === null, 'anything else reverts (null)')

// ---- ranges and steps (§8.6B.3)
const u16 = fieldScale('ushort', { dataMin: 612, dataMax: 41930 }, 65535)
assert(u16.lo === 0 && u16.hi === 65535 && u16.step === 1 && u16.decimals === 0 && u16.epsilon === 1, 'ushort: range [min(0, data_min), max(nominal_max, data_max)], step 1')
const u8 = fieldScale('uchar', { dataMin: 3, dataMax: 250 }, 255)
assert(u8.lo === 0 && u8.hi === 255 && u8.step === 1, 'uchar')
const over = fieldScale('ushort', { dataMin: 0, dataMax: 70000 }, 65535)
assert(over.hi === 70000, 'the range never excludes the data (max(nominal_max ?? data_max, data_max))')
const f = fieldScale('float', { dataMin: -0.5, dataMax: 1000.5 }, null)
assert(f.lo === -0.5 && f.hi === 1000.5 && Math.abs(f.step - 1.001) < 1e-9 && Math.abs(f.epsilon - 1.001e-3) < 1e-12, `float: step (data_max - data_min) / 1000 (${f.step}), epsilon (data_max - data_min) * 1e-6 (${f.epsilon})`)
assert(minFieldRange(u16, 18377).max === 18376 && maxFieldRange(u16, 1204).min === 1205, 'Min cannot reach Max and Max cannot reach Min (integer: 1 apart)')
assert(commitMin(99999, { min: 10, max: 500 }, u16) === 499 && commitMax(-4, { min: 10, max: 500 }, u16) === 11 && commitMin(-5, { min: 10, max: 500 }, u16) === 0 && commitMax(99999, { min: 10, max: 500 }, u16) === 65535, 'commits are clamped to the range and the invariant (handles never cross)')

// ---- the orange rules (§8.6B.7): "departs from a linear, full-range display"
const stats = { dataMin: 612, dataMax: 41930 }
let flags = changedFlags({ min: 612, max: 41930, gamma: 1, inverted: false }, stats)
assert(!flags.min && !flags.max && !flags.gamma && !flags.inverted, 'full data range, gamma 1, not inverted: nothing orange')
flags = changedFlags({ min: 700, max: 41930, gamma: 1, inverted: false }, stats)
assert(flags.min && !flags.max, 'Min orange when it differs from data_min')
flags = changedFlags({ min: 612, max: 40000, gamma: 1, inverted: false }, stats)
assert(!flags.min && flags.max, 'Max orange when it differs from data_max')
flags = changedFlags({ min: 612, max: 41930, gamma: 1.4, inverted: true }, stats)
assert(flags.gamma && flags.inverted, 'Gamma orange (no tag, DP-3) when gamma != 1.00; Invert when checked')
assert(!changedFlags({ min: 612, max: 41930, gamma: 1.004, inverted: false }, stats).gamma && changedFlags({ min: 612, max: 41930, gamma: 1.01, inverted: false }, stats).gamma, 'gamma compares at two decimals')
flags = changedFlags({ min: 1, max: 2, gamma: 1, inverted: false }, null)
assert(!flags.min && !flags.max, 'without statistics nothing is claimed')

// ---- the log gamma slider (native range input over log10(gamma), 1.00 at the exact centre)
assert(Math.abs(GAMMA_SLIDER.min + GAMMA_SLIDER.max) < 1e-12 && Math.abs(GAMMA_SLIDER.max - 0.69897) < 1e-5, 'the slider range is +-0.699 around log10(1) = 0')
assert(gammaToLog(1) === 0 && Math.abs(gammaToLog(0.5) + gammaToLog(2)) < 1e-12, '0.5 and 2.0 are equidistant from the centre')
assert(gammaFromLog(0) === 1 && gammaFromLog(GAMMA_SLIDER.max) === 5 && gammaFromLog(GAMMA_SLIDER.min) === 0.2 && gammaFromLog(9) === 5, 'the ends map to 5.00 and 0.20 (clamped), two decimals')
for (const g of [0.25, 0.5, 0.8, 1, 1.4, 2, 4]) assert(Math.abs(gammaFromLog(gammaToLog(g)) - g) <= 0.005, `slider round trip ${g}`)

// ---- the Auto menu (the click is `standard`; the menu items are Prompt 135 but the options are pure)
const autoStats = { dataMin: 612, dataMax: 41930, pct: { '0.1': 700, '99.9': 30000 } as Record<string, number> }
let options = autoOptions('ushort', autoStats, 65535, { min: null, max: null })
assert(options.map((o) => o.id).join() === 'standard,fullData,fullNominal' && options[0].min === 700 && options[0].max === 30000 && options[2].label === 'Detector range (0 - 65,535)' && options[0].label === 'Auto (clip 0.1%)' && options[0].tooltip === 'Ignores the brightest and darkest 0.1% of pixels' && options[1].label === 'Full data range', 'standard / full data / detector range, in plain words (DP-5: no "(x% clipped)" text)')
options = autoOptions('float', autoStats, null, { min: null, max: null })
assert(options.map((o) => o.id).join() === 'standard,fullData', 'no detector range when nominal_max is unknown')
options = autoOptions('ushort', autoStats, 65535, { min: 280, max: 19138 })
assert(options[3].id === 'instrument' && options[3].label === 'Instrument window (280 - 19,138)', 'the instrument window only when set')
assert(DISPLAY_WRITE_DEBOUNCE_MS === 100, 'the display write is a true debounce of 100 ms')

console.log('verify-display-panel-logic: all checks passed')
