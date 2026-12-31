// Prompt 151 (DP-14) - the Brightness and Contrast view of the display window: the pure round trip (window -> b, c -> window) over random windows, the clamps, tiny / huge spans, a float
// range with negatives, the degenerate range; the thumbs follow a Min / Max change made anywhere else; the Display setting default (Prompt 157 replaced the Adjustment style radio by two
// checkboxes - their normaliser and migration are tested in verify-display-sections); source checks (the read-only histogram is gone, the sliders follow the setting). Plain node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-brightness-contrast.js
import { readFileSync } from 'node:fs'
import { BC_LIMIT, brightnessContrastToWindow, brightnessDragTo, contrastDragTo, windowToBrightnessContrast } from '../src/shared/brightnessContrast'
import { DEFAULT_SETTINGS } from '../src/shared/appSettingsTypes'
import { brightnessWindow, contrastWindow } from '../src/shared/displayModel'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const close = (a: number, b: number, scale: number): boolean => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(scale))

// ---- B = C = 0 is the full data range
for (const [lo, hi] of [[0, 65535], [-12.5, 480.25], [100, 100.001], [0, 255], [-3e6, 8e6]] as Array<[number, number]>) {
  const w = brightnessContrastToWindow({ b: 0, c: 0 }, lo, hi)
  assert(close(w.min, lo, hi - lo) && close(w.max, hi, hi - lo), `b = c = 0 is the full range ${lo}..${hi}`)
  const v = windowToBrightnessContrast({ min: lo, max: hi }, lo, hi)
  assert(Math.abs(v.b) < 1e-9 && Math.abs(v.c) < 1e-9, 'and the full range reads b = c = 0')
}
// ---- the round trip over random windows inside the clamp range
{
  const r = rng(3)
  let n = 0
  for (let i = 0; i < 4000; i++) {
    const lo = (r() - 0.5) * 1e4 * (r() < 0.3 ? 1000 : 1)
    const span = Math.pow(10, r() * 8 - 3)
    const hi = lo + span
    const b = (r() - 0.5) * 2 * BC_LIMIT * 0.999
    const c = (r() - 0.5) * 2 * BC_LIMIT * 0.999
    const w = brightnessContrastToWindow({ b, c }, lo, hi)
    const back = windowToBrightnessContrast(w, lo, hi)
    assert(Math.abs(back.b - b) < 1e-6 && Math.abs(back.c - c) < 1e-6, `(b, c) -> window -> (b, c) (${b}, ${c}) vs (${back.b}, ${back.c}) span ${span}`)
    const again = brightnessContrastToWindow(back, lo, hi)
    assert(close(again.min, w.min, span) && close(again.max, w.max, span), 'window -> (b, c) -> window equals the input within floating-point tolerance')
    n++
  }
  console.log(`round trip: ${n} random windows (spans 1e-3 .. 1e5, offsets to +-5e6)`)
}
// ---- the clamps: a window outside the range reads as the limit and maps back to the limit window
{
  const lo = 0
  const hi = 1000
  const wide = windowToBrightnessContrast({ min: -5000, max: 9000 }, lo, hi)
  assert(wide.c === -BC_LIMIT, `a window much wider than the data clamps contrast to -0.5 (${wide.c})`)
  const narrow = windowToBrightnessContrast({ min: 500, max: 500.0001 }, lo, hi)
  assert(narrow.c === BC_LIMIT, 'a very narrow window clamps contrast to +0.5')
  const high = windowToBrightnessContrast({ min: 5000, max: 6000 }, lo, hi)
  assert(high.b === -BC_LIMIT, 'a window far above the data clamps brightness to -0.5')
  assert(windowToBrightnessContrast({ min: -9000, max: -8000 }, lo, hi).b === BC_LIMIT, 'and far below to +0.5')
  const w = brightnessContrastToWindow({ b: 9, c: -9 }, lo, hi)
  assert(Number.isFinite(w.min) && Number.isFinite(w.max) && w.max > w.min, 'out-of-range b, c are clamped, never NaN')
}
// ---- float range with negatives; integer minimum width; degenerate range; non-finite input
{
  const w = brightnessContrastToWindow({ b: 0.2, c: 0.1 }, -250.5, 90.25)
  const back = windowToBrightnessContrast(w, -250.5, 90.25)
  assert(Math.abs(back.b - 0.2) < 1e-9 && Math.abs(back.c - 0.1) < 1e-9, 'a float range with negatives round-trips')
  const tiny = brightnessContrastToWindow({ b: 0, c: 0.5 }, 0, 10, 1)
  assert(tiny.max - tiny.min >= 1 - 1e-9, 'the integer minimum width (1) is enforced at the contrast limit')
  for (const [lo, hi] of [[5, 5], [10, 2], [Number.NaN, 4], [0, Infinity]] as Array<[number, number]>) {
    const a = brightnessContrastToWindow({ b: 0.3, c: -0.2 }, lo, hi)
    const b = windowToBrightnessContrast({ min: 1, max: 3 }, lo, hi)
    assert([a.min, a.max, b.b, b.c].every((x) => Number.isFinite(x)) && a.max > a.min, `a degenerate data range (${lo}..${hi}) never gives NaN`)
  }
  assert(Number.isFinite(brightnessContrastToWindow({ b: Number.NaN, c: Number.NaN }, 0, 100).min), 'NaN b / c are treated as 0')
  assert(windowToBrightnessContrast({ min: 50, max: 50 }, 0, 100).c === BC_LIMIT && windowToBrightnessContrast({ min: 9, max: 3 }, 0, 100).c === BC_LIMIT, 'a zero or inverted window reads as the contrast limit')
}
// ---- the same maths as the old spring-return sliders (`brightnessWindow` / `contrastWindow` stay as the model's own tested functions)
{
  const lo = 0
  const hi = 1000
  const start = { min: 200, max: 700 }
  // old brightness step d moves the window centre by -d x F; the absolute view b = (Fc - centre) / F therefore rises by d
  const b0 = windowToBrightnessContrast(start, lo, hi).b
  const moved = brightnessWindow(start.min, start.max, 0.1, hi - lo, 1)
  assert(Math.abs(windowToBrightnessContrast(moved, lo, hi).b - (b0 + 0.1)) < 1e-9, 'a brightness step of d (old formula) moves the absolute view by +d: the same maths, relative vs absolute')
  const c0 = windowToBrightnessContrast(start, lo, hi).c
  const squeezed = contrastWindow(start.min, start.max, 0.1, 1)
  assert(Math.abs(windowToBrightnessContrast(squeezed, lo, hi).c - (c0 + 0.1)) < 1e-9, 'a contrast step d (old formula, width x 2^(-4d)) moves the absolute view by +d')
}
// ---- one axis at a time: dragging brightness keeps the contrast the drag started from (and vice versa)
{
  const start = { min: 300, max: 600 }
  const c = windowToBrightnessContrast(start, 0, 1000).c
  for (const b of [-0.3, 0, 0.17, 0.45]) {
    const w = brightnessDragTo(start, b, 0, 1000)
    const v = windowToBrightnessContrast(w, 0, 1000)
    assert(Math.abs(v.c - c) < 1e-9 && Math.abs(v.b - b) < 1e-9, `brightness drag to ${b} keeps contrast`)
  }
  const b = windowToBrightnessContrast(start, 0, 1000).b
  for (const cc of [-0.4, 0, 0.2]) {
    const v = windowToBrightnessContrast(contrastDragTo(start, cc, 0, 1000), 0, 1000)
    assert(Math.abs(v.b - b) < 1e-9 && Math.abs(v.c - cc) < 1e-9, `contrast drag to ${cc} keeps brightness`)
  }
  // double-click = that axis to 0 only
  const reset = windowToBrightnessContrast(brightnessDragTo(start, 0, 0, 1000), 0, 1000)
  assert(Math.abs(reset.b) < 1e-9 && Math.abs(reset.c - c) < 1e-9, 'double-click Brightness: b -> 0, contrast untouched')
}
// ---- the thumbs follow any change of Min / Max made elsewhere (Auto, Reset, undo / redo, paste, the other style): a pure function of the window, nothing held
{
  const data = { lo: 0, hi: 65535 }
  const windows = [{ min: 0, max: 65535 }, { min: 1200, max: 30000 }, { min: 20000, max: 21000 }, { min: 0, max: 65535 }]
  const thumbs = windows.map((w) => windowToBrightnessContrast(w, data.lo, data.hi))
  assert(thumbs[0].b === 0 && thumbs[0].c === 0 && thumbs[3].b === thumbs[0].b && thumbs[3].c === thumbs[0].c, 'Reset to the full range puts both thumbs at 0, whatever came between')
  assert(thumbs[1].b !== thumbs[0].b && thumbs[2].c > thumbs[1].c, 'a new window (Auto / undo / paste) moves the thumbs')
}
// ---- the setting
assert(DEFAULT_SETTINGS.displayShowHistogram === true && DEFAULT_SETTINGS.displayShowBrightnessContrast === false, 'the default is Histogram only (DP-30)')
{
  const app = readFileSync('src/main/settings/appSettings.ts', 'utf8')
  assert(/normalizeDisplaySections\(value\)/.test(app) && !/adjustmentStyle:/.test(app), 'the persisted value is normalised on read; the old key is no longer written')
}
// ---- source checks (Prompt 157: no read-only graph; the sliders follow the Display checkboxes)
{
  const hist = readFileSync('src/renderer/src/components/adjustments/DisplayHistogram.tsx', 'utf8')
  const ctl = readFileSync('src/renderer/src/components/adjustments/DisplayControls.tsx', 'utf8')
  const settings = readFileSync('src/renderer/src/components/settings/DisplaySettings.tsx', 'utf8')
  assert(!/readOnly/.test(hist) && !/readOnly/.test(ctl), 'the read-only histogram path is gone (DP-30: in the `both` layout the graph is live)')
  assert(!/Brightness and Contrast are relative sliders/.test(ctl) && !/useBrightnessContrast/.test(ctl), 'the old spring-return section and its explanation are gone')
  assert(/useDisplaySections/.test(ctl) && /sections\.histogram && sections\.brightnessContrast && <div className="bs-display-bcsliders">\{bcSliders\}/.test(ctl), 'both ticked: the Brightness / Contrast sliders under the action row')
  assert(/<GammaSlider[\s\S]*?\{bcSliders\}/.test(ctl), 'Brightness and Contrast only: Gamma, Brightness, Contrast sliders')
  assert(!/bs-display-readout__value/.test(ctl), 'no Min / Max read-outs remain')
  assert(/Brightness and Contrast/.test(settings) && /announceDisplaySections/.test(settings) && !/Adjustment style/.test(settings), 'Settings > Display has the two checkboxes and applies them live')
  assert(/onDoubleClick/.test(ctl), 'double-click resets a slider')
  assert(!/className="bs-display-bc"/.test(ctl), 'no `More` fold')
}
console.log('verify-brightness-contrast: all checks passed')
