// Prompt 122 — the BAND COLOUR control's logic (pure): Bright -> 0, Dark -> 1, the handler fires once per change and never for the active segment,
// radio-group keys, and the float tooltip clause. Plain node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-band-colour.js
import { BAND_HELPER, bandFromQuantInverted, bandKeyAction, bandToQuantInverted, bandTooltip, floatWhiteLine, selectBand } from '../src/renderer/src/components/quantification/bandColour'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

assert(bandToQuantInverted('bright') === false && bandToQuantInverted('dark') === true, 'Bright -> 0 (false), Dark -> 1 (true)')
assert(bandFromQuantInverted(false) === 'bright' && bandFromQuantInverted(true) === 'dark', 'stored value maps back')

const calls: boolean[] = []
const count = (): number => calls.length
assert(selectBand('bright', 'dark', (v) => calls.push(v)) === true && count() === 1 && calls[0] === true, 'Bright -> Dark fires once with true')
assert(selectBand('dark', 'bright', (v) => calls.push(v)) === true && count() === 2 && calls[1] === false, 'Dark -> Bright fires once with false')
assert(selectBand('dark', 'dark', (v) => calls.push(v)) === false && count() === 2, 'clicking the active segment does nothing')
assert(selectBand('bright', 'bright', (v) => calls.push(v)) === false && count() === 2, 'same for Bright')

assert(bandKeyAction('ArrowRight', 0)?.focus === 1 && bandKeyAction('ArrowRight', 1)?.focus === 0, 'right arrow moves focus, wrapping')
assert(bandKeyAction('ArrowLeft', 0)?.focus === 1 && bandKeyAction('ArrowLeft', 1)?.focus === 0, 'left arrow moves focus, wrapping')
assert(bandKeyAction('ArrowDown', 0)?.focus === 1 && bandKeyAction('ArrowUp', 1)?.focus === 0, 'down/up behave like right/left')
assert(bandKeyAction(' ', 1)?.select === 1 && bandKeyAction('Enter', 0)?.select === 0, 'Space and Enter select the focused segment')
assert(bandKeyAction('ArrowRight', 0)?.select === undefined, 'arrows do not select')
assert(bandKeyAction('a', 0) === null && bandKeyAction('Tab', 0) === null, 'other keys are left alone (Tab leaves the group)')

assert(!bandTooltip(false).includes('brightest pixel'), 'no float clause for a non-float image')
assert(bandTooltip(true, 1234.5).includes('relative to the brightest pixel (1,235)') && bandTooltip(true).startsWith(bandTooltip(false)) && bandTooltip(true).includes('Moving the display Min / Max does not change it'), 'float clause (the brightest pixel, R4) is appended only for float images')
assert(floatWhiteLine(null) === 'Dark is relative to the brightest pixel' && floatWhiteLine(250) === 'Dark is relative to the brightest pixel (250)', 'the Band colour card line for a float image')
assert(bandTooltip(false).includes('independent of the display Invert toggle'), 'tooltip says it is independent of display Invert')
assert(BAND_HELPER === 'Dark = stain, film or absorbance. Measured values only; the display Invert is separate.', 'helper line wording')
console.log('verify-band-colour: all checks passed')
