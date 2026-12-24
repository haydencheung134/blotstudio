// User report 2026-12-17 - "Bt-Tyr looks higher than Bt-Az and Bt-Dz, all centre aligned": lines in a row share one baseline whatever letters they hold
// (a descender no longer lifts its line), and the baseline sits half the cap height below the centre.
import { inkCenteredBaselineY, layoutTextLines, DEFAULT_CELL_STYLE } from '../src/shared/figureCellStyle'

let failures = 0
function check(cond: boolean, label: string): void {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

// a font whose ink depends on the text: capitals reach 10 above the baseline, a y / g / p reaches 3 below it
const ctx = {
  font: '',
  measureText: (text: string) => ({
    width: text.length * 8,
    actualBoundingBoxAscent: /[A-Zt]/.test(text) ? 10 : 7,
    actualBoundingBoxDescent: /[ygpq]/.test(text) ? 3 : 0
  })
}
const a = inkCenteredBaselineY(ctx, 'Bt-Az', 50)
const b = inkCenteredBaselineY(ctx, 'Bt-Tyr', 50)
const c = inkCenteredBaselineY(ctx, 'Bt-Dz', 50)
check(a === b && b === c, `Bt-Az, Bt-Tyr and Bt-Dz share one baseline (${a}, ${b}, ${c})`)
check(a === 55, `the baseline is half the cap height below the centre (${a})`)
check(inkCenteredBaselineY(ctx, '', 50) === a && inkCenteredBaselineY(ctx, 'gyp', 50) === a, 'an empty line and a descender-only line use the same baseline')

const rect = { x: 0, y: 0, width: 100, height: 40 }
const layout = (text: string): number => layoutTextLines(ctx, text, rect, { ...DEFAULT_CELL_STYLE, textAlign: 'center', verticalAlign: 'middle' }).lines[0].baselineY
check(layout('Bt-Az') === layout('Bt-Tyr') && layout('Bt-Tyr') === layout('Bt-Dz'), 'the drawn cells (layoutTextLines) share one baseline')

console.log(failures === 0 ? 'verify-ink-baseline: all checks passed' : `verify-ink-baseline: ${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
