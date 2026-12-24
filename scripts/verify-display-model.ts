// Prompt 132 (spec §6B, AN-70 / AN-71 / AN-73 / AN-75) - the PURE display model (src/shared/displayModel.ts). Plain node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-display-model.js
import {
  applyDisplayLUT,
  autoDisplay,
  brightnessWindow,
  buildDisplayLUT,
  clampGamma,
  clampMaxHandle,
  clampMinHandle,
  clippedFractions,
  contrastWindow,
  disclosureLines,
  displayTransfer,
  enforceMinimumWidth,
  fitLegacyWithGamma,
  formatDisplayNumber,
  gammaFromHandleFraction,
  gammaHandleFraction,
  gammaToSlider,
  legacyFloatOld8,
  legacyFloatToDisplay,
  legacyOld8,
  legacyToDisplay,
  lookup,
  minimumWidth,
  sliderToGamma
} from '../src/shared/displayModel'
import { computeFloatStats, computeIntegerStats } from '../src/main/import/imageStats'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
function mulberry32(seed: number): () => number {
  let a = seed
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

async function run(): Promise<void> {
  // ---- AN-70: a 16-bit ramp 0..3276 at min 0 / max 3276 uses all 256 grey levels (no 8-bit cast before the transfer)
  {
    const ramp = new Uint16Array(3277)
    for (let i = 0; i < ramp.length; i++) ramp[i] = i
    const lut = buildDisplayLUT('ushort', { min: 0, max: 3276, gamma: 1, inverted: false })
    assert(lut.kind === 'exact' && lut.table.length === 65536, 'ushort LUT is an exact 65 536-entry table')
    const rgba = new Uint8ClampedArray(ramp.length * 4)
    applyDisplayLUT(ramp, 1, lut, rgba)
    const levels = new Set<number>()
    for (let p = 0; p < ramp.length; p++) levels.add(rgba[p * 4])
    assert(levels.size === 256, `AN-70: the ramp shows ${levels.size} of 256 grey levels`)
    assert(rgba[3] === 255 && rgba[0] === 0 && rgba[(ramp.length - 1) * 4] === 255, 'ramp ends black..white, alpha 255')
  }

  // ---- AN-71: float -0.5 .. 1000.5 plus one NaN
  {
    const values = new Float32Array(1003) // 1 002 values -0.5 .. 1000.5, then one NaN
    for (let i = 0; i < 1002; i++) values[i] = -0.5 + i
    values[1002] = NaN
    const stats = await computeFloatStats(values, null)
    assert(stats.dataMin === -0.5 && stats.dataMax === 1000.5, `float min / max ignore the NaN (${stats.dataMin}, ${stats.dataMax})`)
    assert(stats.nonFinite === 1 && stats.nPixels === 1002, 'the NaN is counted, not part of the 1002 samples')
    const auto = autoDisplay(stats, 'standard', null)
    let below = 0
    let above = 0
    for (let i = 0; i < 1002; i++) {
      if (values[i] < auto.min) below++
      if (values[i] > auto.max) above++
    }
    assert(below / 1002 <= 0.001 + 1e-12 && above / 1002 <= 0.001 + 1e-12, `AN-71: Auto clips at most 0.1% each end (${below} below, ${above} above of 1002)`)
    const lut = buildDisplayLUT('float', { min: auto.min, max: auto.max, gamma: 1, inverted: false })
    const out = new Uint8ClampedArray(values.length * 4)
    applyDisplayLUT(values, 1, lut, out)
    assert(out[1002 * 4] === 0 && out[1002 * 4 + 3] === 255, 'AN-71: NaN renders black')
    const flat = await computeFloatStats(new Float32Array([5, 5, 5]), null)
    assert(flat.dataMin === 5 && flat.dataMax === 5 && flat.histBins[0] === 3, 'a flat float image: everything in bin 0')
    const inf = await computeFloatStats(new Float32Array([1, 2, Infinity, -Infinity, 3]), null)
    assert(inf.dataMin === 1 && inf.dataMax === 3 && inf.nonFinite === 2, '+-Inf are counted and ignored')
  }

  // ---- the gamma convention: output = input^(1/gamma)
  assert(displayTransfer(25, 0, 100, 2, false) === 128, 'gamma 2: t = 0.25 -> 0.25^(1/2) = 0.5 -> 128')
  assert(displayTransfer(25, 0, 100, 0.5, false) === Math.round(255 * 0.25 ** 2), 'gamma 0.5 darkens the midtones')
  assert(displayTransfer(-10, 0, 100, 1, false) === 0 && displayTransfer(500, 0, 100, 1, false) === 255, 'below min black, above max white')
  assert(displayTransfer(50, 0, 100, 1, true) === 128 && displayTransfer(0, 0, 100, 1, true) === 255, 'invert last')

  // ---- the float table: 255 exact raw-unit boundaries + binary search (Prompt 133 amendment) - EXACTLY equal to per-pixel displayTransfer at every gamma
  {
    const rand = mulberry32(7)
    let checked = 0
    for (let trial = 0; trial < 120; trial++) {
      const min = (rand() - 0.5) * 1000
      const max = min + 1e-3 + rand() * rand() * 5000
      const gamma = trial < 4 ? [0.2, 1, 2, 5][trial] : sliderToGamma(rand()) // the extremes and the unit gamma are always covered
      const inverted = rand() < 0.4
      const lut = buildDisplayLUT('float', { min, max, gamma, inverted })
      assert(lut.kind === 'thresholds' && lut.bounds.length === 255, 'float LUT is the 255 boundaries')
      const width = max - min
      const samples: number[] = []
      for (let k = 0; k < 600; k++) samples.push(min - 0.2 * width + rand() * 1.4 * width)
      // plus points just either side of every boundary (1e-7 of the window: well outside the floating-point noise of the boundary itself)
      for (const b of lut.bounds) samples.push(b - 1e-7 * width, b + 1e-7 * width)
      for (const x of samples) {
        const expected = displayTransfer(x, min, max, gamma, inverted)
        const got = lookup(lut, x)
        assert(got === expected, `float LUT == displayTransfer: x ${x}, gamma ${gamma.toFixed(3)}, inverted ${inverted}: ${got} vs ${expected}`)
        checked++
      }
      for (const nonFinite of [NaN, Infinity, -Infinity]) assert(lookup(lut, nonFinite) === 0, `non-finite (${nonFinite}) renders black at gamma ${gamma.toFixed(2)}, inverted ${inverted}`)
    }
    // monotone and complete: every one of the 256 output levels is reachable, the ends are 0 / 255
    const flat = buildDisplayLUT('float', { min: 0, max: 255, gamma: 1, inverted: false })
    const seen = new Set<number>()
    for (let x = -1; x <= 256; x += 0.25) seen.add(lookup(flat, x))
    assert(seen.size === 256 && lookup(flat, -1e9) === 0 && lookup(flat, 1e9) === 255, 'all 256 levels reachable, clamped at the ends')
    console.log(`  float LUT: ${checked} samples (random + both sides of every boundary), 120 windows / gammas (0.2 .. 5, inverted and not): EXACTLY equal to per-pixel displayTransfer; NaN / +-Inf black`)
  }

  // ---- the invariant
  assert(minimumWidth('uchar', 0, 255) === 1 && minimumWidth('ushort', 0, 65535) === 1, 'epsilon 1 for integer formats')
  assert(Math.abs(minimumWidth('float', 0, 1000) - 1e-3) < 1e-12, 'epsilon (max - min) * 1e-6 for float')
  assert(enforceMinimumWidth(10, 10, 1).max - enforceMinimumWidth(10, 10, 1).min === 1, 'a collapsed window is widened about its centre')
  assert(clampMinHandle(200, 100, 1) === 99 && clampMaxHandle(50, 100, 1) === 101, 'handles never cross')
  assert(clampGamma(0.01) === 0.2 && clampGamma(99) === 5, 'gamma clamps to 0.20-5.00')

  // ---- Auto from a histogram (exact percentiles for integers)
  {
    const data = new Uint16Array(100000)
    for (let i = 0; i < data.length; i++) data[i] = i < 50 ? 10 : i < 99950 ? 1000 : 60000 // 0.05% low tail, 0.05% high tail
    const stats = await computeIntegerStats(data, 65536, 60000)
    assert(stats.dataMin === 10 && stats.dataMax === 60000, 'integer min / max exact')
    assert(stats.pct['0.1'] === 1000 && stats.pct['99.9'] === 1000, `percentiles exact: p0.1 = ${stats.pct['0.1']}, p99.9 = ${stats.pct['99.9']}`)
    assert(stats.nAtSaturation === 50 && stats.nPixels === 100000, 'n_at_saturation counts pixels >= saturation_value')
    let total = 0
    for (const c of stats.histBins) total += c
    assert(total === 100000 && stats.histBins.length === 1024, 'the 1 024-bin histogram keeps every sample')
    assert(autoDisplay(stats, 'fullData', 65535).max === 60000 && autoDisplay(stats, 'fullNominal', 65535).max === 65535 && autoDisplay(stats, 'fullNominal', null).max === 60000, 'Auto modes')
    const degenerate = autoDisplay(stats, 'standard', null)
    assert(degenerate.min === 10 && degenerate.max === 60000, 'a degenerate 0.1-99.9 range falls back to full data')
    const none = await computeIntegerStats(data, 65536, null)
    assert(none.nAtSaturation === null, 'no saturation count when saturation_value is unknown')
  }

  // ---- Brightness / Contrast (§6B.5)
  {
    const b = brightnessWindow(1000, 2000, 0.1, 10000, 1)
    assert(b.min === 0 && b.max === 1000, 'brightness drag +0.1 over a 10 000 span moves the window down by 1 000')
    const c = contrastWindow(1000, 2000, 0.25, 1)
    assert(Math.abs(c.max - c.min - 500) < 1e-9 && Math.abs((c.min + c.max) / 2 - 1500) < 1e-9, 'contrast +0.25 halves the width about the centre')
    assert(contrastWindow(1000, 1002, 5, 1).max - contrastWindow(1000, 1002, 5, 1).min >= 1, 'contrast respects the minimum width')
  }

  // ---- the log slider and the gamma handle
  {
    assert(Math.abs(gammaToSlider(1) - 0.5) < 1e-12 && gammaToSlider(0.2) === 0 && gammaToSlider(5) === 1, 'slider: 0.2 / 1.0 / 5.0 at 0 / 0.5 / 1')
    assert(Math.abs(Math.abs(gammaToSlider(0.5) - 0.5) - Math.abs(gammaToSlider(2) - 0.5)) < 1e-12, '0.5 and 2.0 are equidistant from 1.0')
    for (const g of [0.2, 0.5, 1, 1.4, 2, 5]) assert(Math.abs(sliderToGamma(gammaToSlider(g)) - g) < 1e-9, `slider round trip ${g}`)
    assert(gammaHandleFraction(1) === 0.5 && gammaHandleFraction(2) === 0.25, 'diamond fraction m = 0.5^gamma')
    for (const g of [0.2, 0.7, 1, 1.4, 3, 5]) assert(Math.abs(gammaFromHandleFraction(gammaHandleFraction(g)) - g) < 1e-9, `diamond round trip ${g}`)
    assert(gammaFromHandleFraction(0.9999999999) === 0.2 && gammaFromHandleFraction(1e-12) === 5, 'the diamond clamps to 0.20-5.00')
  }

  // ---- §6B.8 the exact strings
  {
    const bins = new Uint32Array(1024)
    const total = 5_350_000
    // 0.08% (4 280 samples) in the top bin, the rest in bin 100: nothing below 1 204, nothing between the window and the top bin
    bins[1023] = 4280
    bins[100] = total - 4280
    const stats = { dataMin: 612, dataMax: 41930, histLo: 612, histHi: 41930, histBins: bins, nPixels: total, nAtSaturation: 214 }
    const base = { pixelFormat: 'ushort' as const, nominalMax: 65535, saturationValue: 65535, inverted: false }
    assert(disclosureLines({ ...base, min: 1204, max: 18377, gamma: 1 }, stats)[0] === 'Display: linear, 1,204–18,377 of 0–65,535 (16-bit). 0.08% of pixels shown as white.', `line 1: ${disclosureLines({ ...base, min: 1204, max: 18377, gamma: 1 }, stats)[0]}`)
    assert(disclosureLines({ ...base, min: 612, max: 41930, gamma: 1 }, stats)[0] === 'Display: linear, full data range (612–41,930, 16-bit). No pixels clipped.', 'line 2 (full data range)')
    assert(disclosureLines({ ...base, min: 1204, max: 18377, gamma: 1.4 }, stats)[0] === 'Display: 1,204–18,377 (16-bit), midtone gamma 1.40 (output = input^(1/1.40)) — non-linear; disclose in legend.', 'line 3 (gamma, non-linear)')
    const inverted = disclosureLines({ ...base, inverted: true, min: 1204, max: 18377, gamma: 1 }, stats)
    assert(inverted[1] === 'Display: inverted.', 'inverted line')
    assert(inverted[2] === 'Detector saturation: 214 pixels (0.004%) at 65,535.', `saturation line: ${inverted[2]}`)
    assert(disclosureLines({ ...base, min: 1204, max: 18377, gamma: 1 }, { ...stats, nAtSaturation: 0 }).length === 1, 'no saturation line when none saturate')
    assert(disclosureLines({ ...base, min: 1204, max: 18377, gamma: 1 }, null)[0] === 'Display: linear, 1,204–18,377 of 0–65,535 (16-bit).', 'without statistics no clipping claim is made')
    assert(disclosureLines({ pixelFormat: 'float', min: 0.5, max: 1234.5678, gamma: 1, inverted: false, nominalMax: null, saturationValue: null }, null)[0] === 'Display: linear, 0.5–1,235 (float).', 'float: four significant figures')
    assert(formatDisplayNumber(1234567, 'ushort') === '1,234,567' && formatDisplayNumber(-5, 'uchar') === '-5', 'integer formatting')
    const cf = clippedFractions(bins, 612, 41930, 612 + 0.5 * (41930 - 612) / 1024 * 1024, 41930, total)
    assert(cf.above === 0 && cf.below >= 0, 'clipped fractions at the data edges')
  }

  // ---- AN-75 core: gamma = 1 rows reproduce the OLD formula's 8-bit output pixel for pixel
  {
    const rand = mulberry32(2026)
    for (const M of [255, 65535] as const) {
      let mismatches = 0
      let trials = 0
      let worst = 0
      for (let t = 0; t < 120; t++) {
        const contrast = 0.15 + rand() * 3.5
        const brightness = 0.2 + rand() * 1.6
        const inverted = rand() < 0.3
        const conv = legacyToDisplay(1, contrast, brightness, M)
        assert(conv.kind === 'exact', 'gamma 1 and contrast > 0 converts exactly')
        const old8 = legacyOld8(1, contrast, brightness, inverted, M)
        trials++
        for (let i = 0; i <= M; i += M === 255 ? 1 : 7) {
          const o = old8(i)
          const n = displayTransfer(i, conv.min, conv.max, 1, inverted)
          if (o !== n) {
            mismatches++
            worst = Math.max(worst, Math.abs(o - n))
          }
        }
      }
      assert(mismatches === 0, `AN-75: ${M === 255 ? 'uchar' : 'ushort'} gamma = 1 - ${mismatches} differing values over ${trials} random (contrast, brightness) pairs (worst ${worst} grey level)`)
    }
    // the exact worked case: neutral
    const neutral = legacyToDisplay(1, 1, 1, 255)
    assert(neutral.kind === 'exact' && neutral.min === 0 && neutral.max === 255, 'neutral contrast / brightness -> 0..255')
    assert(legacyToDisplay(1, 0, 1, 255).kind === 'reset' && legacyToDisplay(2, 0, 1, 255).kind === 'reset', 'contrast = 0 -> reset (full data range)')
    const clamped = legacyToDisplay(9, 1, 1, 255)
    assert(clamped.kind === 'provisional' && clamped.gamma === 5 && clamped.gammaClamped && clamped.min === 0 && clamped.max === 255, 'gamma != 1: the gamma = 1 window + the clamped legacy gamma, flagged')
    assert(legacyToDisplay(2, 1, 1, 255).kind === 'provisional' && !(legacyToDisplay(2, 1, 1, 255) as { gammaClamped: boolean }).gammaClamped, 'an in-range gamma is not flagged clamped')

    // float rows: the chain acted in window space; the converted window maps back to raw units
    let floatMismatch = 0
    const window = { min: 100, max: 1100 }
    for (let t = 0; t < 40; t++) {
      const contrast = 0.4 + rand() * 2.5
      const brightness = 0.5 + rand()
      const conv = legacyFloatToDisplay(window, 1, contrast, brightness)
      assert(conv.kind === 'exact', 'float gamma 1 is exact')
      const old8 = legacyFloatOld8(window, 1, contrast, brightness, false)
      for (let x = window.min; x <= window.max; x += 3) if (old8(x) !== displayTransfer(x, conv.min, conv.max, 1, false)) floatMismatch++
    }
    assert(floatMismatch === 0, `float rows (window space): ${floatMismatch} differing values inside the old window`)
  }

  // ---- the gamma != 1 fit
  {
    const bins = new Uint32Array(1024)
    for (let i = 0; i < 1024; i++) bins[i] = Math.round(2000 * Math.exp(-(((i - 380) / 220) ** 2)) + 5) // a broad hump with a floor, like a blot
    const hist = { histogram: bins, histLo: 0, histHi: 255 }
    // contrast 1, brightness 1, gamma 2: the old chain is exactly x^(1/2): representable, the fit must find it
    const exactOld = legacyOld8(2, 1, 1, false, 255)
    const start = legacyToDisplay(2, 1, 1, 255)
    assert(start.kind === 'provisional', 'provisional start')
    const exact = fitLegacyWithGamma({ ...hist, old8: exactOld, start: { min: start.min, max: start.max, gamma: start.gamma }, epsilon: 1 })
    assert(exact.maxDeviation <= 1 && !exact.changed && Math.abs(exact.gamma - 2) < 0.05, `gamma = 2 histogram: the fit keeps (0..255, gamma 2) (deviation ${exact.maxDeviation}, gamma ${exact.gamma.toFixed(3)})`)
    // contrast 1.3 / brightness 1.1 / gamma 2: gamma-first order is not representable; the fit must be no worse than the provisional start, deterministic, <= 200 iterations
    const old8 = legacyOld8(2, 1.3, 1.1, false, 255)
    const p = legacyToDisplay(2, 1.3, 1.1, 255)
    assert(p.kind === 'provisional', 'provisional')
    const startInput = { min: p.min, max: p.max, gamma: p.gamma }
    let startDeviation = 0
    for (let i = 0; i < 1024; i++) if (bins[i] > 0) startDeviation = Math.max(startDeviation, Math.abs(old8((i + 0.5) / 1024 * 255) - displayTransfer((i + 0.5) / 1024 * 255, startInput.min, startInput.max, startInput.gamma, false)))
    const a = fitLegacyWithGamma({ ...hist, old8, start: startInput, epsilon: 1 })
    const b = fitLegacyWithGamma({ ...hist, old8, start: startInput, epsilon: 1 })
    assert(a.min === b.min && a.max === b.max && a.gamma === b.gamma && a.iterations === b.iterations, 'the fit is deterministic')
    assert(a.iterations <= 200, `at most 200 iterations (${a.iterations})`)
    assert(a.maxDeviation <= startDeviation, `the fit is no worse than the provisional start (${a.maxDeviation} <= ${startDeviation})`)
    assert(a.gamma >= 0.2 && a.gamma <= 5 && a.max - a.min >= 1, 'the fitted numbers respect gamma range and the invariant')
    console.log(`  fit (contrast 1.3, brightness 1.1, gamma 2): provisional deviation ${startDeviation} -> fitted ${a.maxDeviation} grey levels in ${a.iterations} iterations (changed = ${a.changed})`)
  }

  console.log('verify-display-model: all checks passed')
}

run().catch((error) => {
  console.error(error)
  process.exit(1)
})
