// §8.9.1/§8.9.2/§8.9.3 regression suite for Q-MEASURE's measureRegion/computeProfiles. Pure
// main-process functions — no DB, no IPC, no Electron app lifecycle — so this runs under plain
// node, following scripts/verify-entry-search.ts's lighter convention rather than the
// app.whenReady() one used by the DB-backed verify-*.ts scripts.
import sharp from 'sharp'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { measureRegion } from '../src/main/quantification/measure'
import { computeProfiles, computeProfilesForGeometry, recommendedDownsampleFactor } from '../src/main/quantification/profile'
import { readRawWindow } from '../src/main/export/rasterizeCrop'
import { polygonCornersFor } from '../src/shared/cropGeometry'
import type { ImageRow } from '../src/shared/imageTypes'
import type { QuantRegionRow } from '../src/shared/quantificationTypes'

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

function approx(a: number, b: number, tolerance: number, message: string): void {
  assert(Math.abs(a - b) <= tolerance, `${message} (got ${a}, expected ~${b}, tolerance ${tolerance})`)
}

let projectRoot: string

function baseImageRow(id: string, overrides: Partial<ImageRow> = {}): ImageRow {
  return {
    id,
    mime_type: 'image/png',
    original_filename: `${id}.png`,
    pixel_width: 0,
    pixel_height: 0,
    file_size_bytes: 0,
    content_hash: '',
    gamma: 1.0,
    contrast: 1.0,
    brightness: 1.0,
    display_gamma: 1.0,
    nominal_max: null,
    saturation_value: null,
    instrument_min: null,
    instrument_max: null,
    display_migrated: 1,
    inverted: 0,
    resolution_x: null,
    resolution_y: null,
    resolution_units: null,
    resolution_unit_name: null,
    image_set_id: null,
    channel_color: null,
    channel_slot: null,
    channel_tint_off: 0,
    channel_title: null,
    rotation_deg: 0,
    uploaded_at: '2026-01-01T00:00:00.000Z',
    last_edited_at: '2026-01-01T00:00:00.000Z',
    quant_inverted: 0,
    orientation: 0,
    quant_is_control: 0,
    pixel_format: null,
    display_min: null,
    display_max: null,
    acquisition_id: null,
    channel_raw_label: null,
    channel_excitation_nm: null,
    channel_emission_nm: null,
    acq_settings_text: null,
    ...overrides
  }
}

function region(id: string, overrides: Partial<QuantRegionRow>): QuantRegionRow {
  return {
    id,
    image_id: 'unused',
    role: 'signal',
    tool: 'rectangle',
    geometry_json: '{}',
    entry_number: 1,
    created_at: '2026-01-01T00:00:00.000Z',
    last_edited_at: '2026-01-01T00:00:00.000Z',
    raw_integrated_density: null,
    pixel_count: null,
    mean_per_pixel: null,
    results_stale: 1,
    ...overrides
  }
}

async function writeSolidFixture(
  id: string,
  width: number,
  height: number,
  channels: 1 | 3 | 4,
  value: number | number[],
  depth: 'uchar' | 'ushort' = 'uchar'
): Promise<void> {
  const dir = join(projectRoot, 'assets', 'originals')
  mkdirSync(dir, { recursive: true })
  const values = Array.isArray(value) ? value : new Array(channels).fill(value)
  // sharp infers raw INPUT depth from the JS typed-array CLASS of the input (see
  // rasterizeCrop.ts's own note), not from a `depth` option — CreateRaw has no such field.
  const pixels: Uint8Array | Uint16Array = depth === 'ushort' ? new Uint16Array(width * height * channels) : new Uint8Array(width * height * channels)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < channels; c++) {
        const idx = (y * width + x) * channels + c
        pixels[idx] = values[c]
      }
    }
  }
  const img = sharp(pixels, { raw: { width, height, channels } })
  const ext = depth === 'ushort' ? 'tiff' : 'png'
  if (depth === 'ushort') {
    await img.toColourspace(channels === 1 ? 'grey16' : 'rgb16').tiff().toFile(join(dir, `${id}.${ext}`))
  } else {
    await img.png().toFile(join(dir, `${id}.${ext}`))
  }
}

async function run(): Promise<void> {
  projectRoot = mkdtempSync(join(tmpdir(), 'blotstudio-quant-'))

  // --- (a) a solid-value rectangle returns rawIntegratedDensity == value * pixelCount exactly ---
  {
    await writeSolidFixture('solid-a', 200, 150, 1, 100)
    const image = baseImageRow('solid-a')
    const r = region('r-a', { tool: 'rectangle', geometry_json: JSON.stringify({ x: 50, y: 40, width: 60, height: 30, rotationDeg: 0 }) })
    const result = await measureRegion(projectRoot, image, r, { quantInverted: false, collapseRgb: false })
    assert(result !== null, '(a) axis-aligned 60x30 region measured as null')
    assert(result.pixelCount === 1800, `(a) expected exact pixelCount 1800 for an axis-aligned integer-bounded rectangle, got ${result.pixelCount}`)
    assert(result.rawIntegratedDensity === 100 * result.pixelCount, `(a) rawIntegratedDensity ${result.rawIntegratedDensity} !== value*pixelCount ${100 * result.pixelCount}`)
    assert(result.meanPerPixel === 100, `(a) meanPerPixel ${result.meanPerPixel} !== 100`)
    console.log('(a) solid-value rectangle: rawIntegratedDensity == value * pixelCount — PASS')
  }

  // --- (b) the SAME region rotated 30 deg over a uniform field returns the same meanPerPixel
  //         (no resample artefact) and a pixelCount close to its true area ---
  {
    await writeSolidFixture('uniform-b', 300, 300, 1, 150)
    const image = baseImageRow('uniform-b')
    const straight = region('r-b-straight', {
      tool: 'rectangle',
      geometry_json: JSON.stringify({ x: 120, y: 135, width: 60, height: 30, rotationDeg: 0 })
    })
    const rotated = region('r-b-rotated', {
      tool: 'rectangle',
      geometry_json: JSON.stringify({ x: 120, y: 135, width: 60, height: 30, rotationDeg: 30 })
    })
    const opts = { quantInverted: false, collapseRgb: false }
    const straightResult = await measureRegion(projectRoot, image, straight, opts)
    const rotatedResult = await measureRegion(projectRoot, image, rotated, opts)
    assert(straightResult !== null && rotatedResult !== null, '(b) straight/rotated region measured as null')
    assert(straightResult.meanPerPixel === 150 && rotatedResult.meanPerPixel === 150, `(b) meanPerPixel changed with rotation over a uniform field: straight=${straightResult.meanPerPixel} rotated=${rotatedResult.meanPerPixel}`)
    const trueArea = 60 * 30
    approx(straightResult.pixelCount, trueArea, 5, '(b) straight pixelCount not close to true area')
    approx(rotatedResult.pixelCount, trueArea, trueArea * 0.03, '(b) rotated pixelCount not close to true area — possible resample artefact')
    console.log(`(b) rotated-region uniform-field check: straight pixelCount=${straightResult.pixelCount}, rotated pixelCount=${rotatedResult.pixelCount}, both meanPerPixel=150 — PASS`)
  }

  // --- (c) quantInverted flips a known value to maxValue - v at pixel level ---
  {
    await writeSolidFixture('invert-c', 100, 100, 1, 60)
    const image = baseImageRow('invert-c')
    const r = region('r-c', { tool: 'rectangle', geometry_json: JSON.stringify({ x: 10, y: 10, width: 40, height: 40, rotationDeg: 0 }) })
    const normal = await measureRegion(projectRoot, image, r, { quantInverted: false, collapseRgb: false })
    const inverted = await measureRegion(projectRoot, image, r, { quantInverted: true, collapseRgb: false })
    assert(normal !== null && inverted !== null, '(c) region measured as null')
    assert(normal.meanPerPixel === 60, `(c) uninverted meanPerPixel ${normal.meanPerPixel} !== 60`)
    assert(inverted.meanPerPixel === 255 - 60, `(c) inverted meanPerPixel ${inverted.meanPerPixel} !== maxValue(255) - 60`)
    assert(inverted.rawIntegratedDensity === (255 - 60) * inverted.pixelCount, '(c) inverted rawIntegratedDensity did not match (maxValue - v) * pixelCount')
    console.log('(c) quantInverted flips to maxValue - v at pixel level — PASS')
  }

  // --- (d) an RGB(A) fixture collapses as (R+G+B)/3 and ignores alpha ---
  {
    await writeSolidFixture('rgba-d', 100, 100, 4, [30, 90, 180, 5]) // alpha=5, deliberately far from (R+G+B)/3
    const image = baseImageRow('rgba-d', { mime_type: 'image/png' })
    const r = region('r-d', { tool: 'rectangle', geometry_json: JSON.stringify({ x: 10, y: 10, width: 40, height: 40, rotationDeg: 0 }) })
    const result = await measureRegion(projectRoot, image, r, { quantInverted: false, collapseRgb: true })
    assert(result !== null, '(d) RGBA region measured as null')
    const expectedGray = (30 + 90 + 180) / 3
    assert(result.meanPerPixel === expectedGray, `(d) RGB-collapsed meanPerPixel ${result.meanPerPixel} !== (R+G+B)/3 = ${expectedGray} (alpha leaked in if different)`)
    console.log(`(d) RGBA fixture collapses as (R+G+B)/3=${expectedGray} and ignores alpha — PASS`)
  }

  // --- (e) a region below 16 px returns null ---
  {
    await writeSolidFixture('tiny-e', 50, 50, 1, 42)
    const image = baseImageRow('tiny-e')
    const r = region('r-e', { tool: 'rectangle', geometry_json: JSON.stringify({ x: 5, y: 5, width: 3, height: 3, rotationDeg: 0 }) }) // 9 px < 16
    const result = await measureRegion(projectRoot, image, r, { quantInverted: false, collapseRgb: false })
    assert(result === null, `(e) 9px region (< QUANT_MIN_REGION_PIXELS=16) did not measure as null, got ${JSON.stringify(result)}`)
    console.log('(e) region below 16 px returns null — PASS')
  }

  // --- (f) gamma/contrast/brightness/inverted on the image row change NOTHING about any result —
  //         the regression guard for the LUT trap ---
  {
    await writeSolidFixture('lut-f', 100, 100, 1, 77)
    const r = region('r-f', { tool: 'rectangle', geometry_json: JSON.stringify({ x: 10, y: 10, width: 30, height: 30, rotationDeg: 12 }) })
    const opts = { quantInverted: false, collapseRgb: false }
    const neutral = await measureRegion(projectRoot, baseImageRow('lut-f'), r, opts)
    const adjusted = await measureRegion(
      projectRoot,
      baseImageRow('lut-f', { gamma: 2.4, contrast: 2.1, brightness: 1.8, inverted: 1 }),
      r,
      opts
    )
    assert(neutral !== null && adjusted !== null, '(f) region measured as null')
    assert(
      neutral.rawIntegratedDensity === adjusted.rawIntegratedDensity &&
        neutral.pixelCount === adjusted.pixelCount &&
        neutral.meanPerPixel === adjusted.meanPerPixel,
      `(f) display gamma/contrast/brightness/inverted changed a quantification result: neutral=${JSON.stringify(neutral)} adjusted=${JSON.stringify(adjusted)}`
    )
    console.log('(f) display gamma/contrast/brightness/inverted change NOTHING about a result — PASS')
  }

  // --- bonus: computeProfiles sanity — uniform field over a rotated region yields flat profiles
  //     at the known value, honours quantInverted, and never resamples (no NaNs). ---
  {
    await writeSolidFixture('profile-bonus', 300, 300, 1, 200)
    const image = baseImageRow('profile-bonus')
    const r = region('r-profile', {
      tool: 'rectangle',
      geometry_json: JSON.stringify({ x: 100, y: 120, width: 60, height: 30, rotationDeg: 30 })
    })
    const profiles = await computeProfiles(projectRoot, image, r, { quantInverted: false, collapseRgb: false })
    assert(profiles.alongLength.length > 0 && profiles.acrossWidth.length > 0, 'profiles came back empty for a real region')
    assert(profiles.alongLength.every((v) => v === 200), `alongLength not flat at 200 over a uniform field: ${JSON.stringify(profiles.alongLength)}`)
    assert(profiles.acrossWidth.every((v) => v === 200), `acrossWidth not flat at 200 over a uniform field: ${JSON.stringify(profiles.acrossWidth)}`)
    const invertedProfiles = await computeProfiles(projectRoot, image, r, { quantInverted: true, collapseRgb: false })
    assert(invertedProfiles.alongLength.every((v) => v === 255 - 200), 'inverted profile did not reflect maxValue - v')
    console.log(`(bonus) computeProfiles: alongLength[${profiles.alongLength.length}] / acrossWidth[${profiles.acrossWidth.length}] flat at 200, invert honoured — PASS`)
  }

  // --- R2-MEASURE Task 1: computeProfilesForGeometry must agree exactly with computeProfiles for
  //     the same stored geometry (it's a delegation, not a fork) ---
  {
    await writeSolidFixture('geom-delegate', 200, 200, 1, 88)
    const image = baseImageRow('geom-delegate')
    const geometry = { x: 20, y: 20, width: 50, height: 25, rotationDeg: 15 }
    const r = region('r-geom', { tool: 'rectangle', geometry_json: JSON.stringify(geometry) })
    const opts = { quantInverted: false, collapseRgb: false }
    const viaRow = await computeProfiles(projectRoot, image, r, opts)
    const viaGeometry = await computeProfilesForGeometry(projectRoot, image, 'rectangle', geometry, opts)
    assert(JSON.stringify(viaRow) === JSON.stringify(viaGeometry), 'computeProfilesForGeometry disagreed with computeProfiles for the same geometry — the delegation forked the math')
    console.log('(geometry-delegation) computeProfiles(region) === computeProfilesForGeometry(tool, geometry) — PASS')
  }

  // --- R2-MEASURE Task 1: measure the REAL cost of computeProfilesForGeometry on the biggest
  //     realistic case, since this is now called on a throttled live-drag path (§8.9.8 item 3).
  //     "Biggest realistic" fixture: a 6000x6000 16-bit single-channel source (36 megapixels —
  //     comfortably above a LI-COR Odyssey CLx's ~21MP native scan, the largest common real
  //     scanner sensor in this domain) with a large region (3000x1800, rotated 25 deg so its
  //     axis-aligned bounding window is even bigger than the region itself) — bigger than any
  //     single lane box, closer to "most of a large gel". ---
  {
    console.log('\n--- performance: computeProfilesForGeometry on a large 16-bit region ---')
    const fixtureStart = process.hrtime.bigint()
    await writeSolidFixture('perf-16bit', 6000, 6000, 1, 30000, 'ushort')
    const fixtureMs = Number(process.hrtime.bigint() - fixtureStart) / 1e6
    console.log(`fixture generation (6000x6000 16-bit TIFF): ${fixtureMs.toFixed(1)} ms (one-time cost, not part of the live-drag path)`)

    const image = baseImageRow('perf-16bit', { mime_type: 'image/tiff' })
    const bigGeometry = { x: 1200, y: 1800, width: 3000, height: 1800, rotationDeg: 25 }
    const opts = { quantInverted: false, collapseRgb: false }

    // Decompose the cost: readRawWindow (sharp decode+extract, fixed regardless of downsampling)
    // vs. the JS scan+bin loop (the part downsampleFactor actually shrinks). 8 trials, report
    // median (less sensitive to one-off GC/OS scheduling blips than a plain mean) and max.
    const corners = polygonCornersFor('rectangle', bigGeometry)
    const xs = corners.map((p) => p.x)
    const ys = corners.map((p) => p.y)
    const bbox = { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) }
    const extractTimings: number[] = []
    for (let i = 0; i < 8; i++) {
      const start = process.hrtime.bigint()
      await readRawWindow(projectRoot, image, bbox, new Map(), { preserveDepth: true })
      extractTimings.push(Number(process.hrtime.bigint() - start) / 1e6)
    }
    console.log(
      `readRawWindow alone (decode+extract, fixed cost regardless of downsampling): median ${median(extractTimings).toFixed(1)} ms, max ${Math.max(...extractTimings).toFixed(1)} ms`
    )

    // Single full-resolution call.
    const singleStart = process.hrtime.bigint()
    const singleResult = await computeProfilesForGeometry(projectRoot, image, 'rectangle', bigGeometry, opts)
    const singleMs = Number(process.hrtime.bigint() - singleStart) / 1e6
    console.log(
      `single call (factor=1, exact): ${singleMs.toFixed(1)} ms (alongLength[${singleResult.alongLength.length}], acrossWidth[${singleResult.acrossWidth.length}])`
    )

    // Sustained ~10/sec, 10 calls back to back (what a throttled drag with latest-wins semantics
    // produces: never overlapping, but back-to-back at the throttle interval).
    const sustainedTimings: number[] = []
    for (let i = 0; i < 10; i++) {
      const start = process.hrtime.bigint()
      await computeProfilesForGeometry(projectRoot, image, 'rectangle', bigGeometry, opts)
      sustainedTimings.push(Number(process.hrtime.bigint() - start) / 1e6)
    }
    const total = sustainedTimings.reduce((a, b) => a + b, 0)
    const avg = total / sustainedTimings.length
    const max = Math.max(...sustainedTimings)
    console.log(`10 sustained calls (factor=1): total ${total.toFixed(1)} ms, avg ${avg.toFixed(1)} ms/call, median ${median(sustainedTimings).toFixed(1)} ms, max ${max.toFixed(1)} ms/call`)
    console.log(`per-call timings (ms): ${sustainedTimings.map((t) => t.toFixed(1)).join(', ')}`)

    // A throttled live-drag at ~10/sec has a ~100ms budget per call before requests start
    // queuing up (main process is single-threaded — a slow call blocks other IPC too). This ceiling
    // is deliberately loose (not a strict perf gate) — a shared dev machine under concurrent load
    // (other builds, other Electron/dev-server instances) has measured 2-3x slower than an idle
    // one for this exact call, so a tight ceiling here would be a flaky assertion about system
    // load, not about this code. It exists only to catch an actual multi-second regression.
    assert(avg < 2000, `sustained avg ${avg.toFixed(1)} ms is unexpectedly high even for a loaded-machine sanity check — investigate before trusting the "fast enough" conclusion`)

    // Exact-compute is well past a throttled live-drag's ~100ms budget, so this DOES genuinely
    // stutter per the task's own criterion — measure candidate downsample factors for real rather
    // than estimating (8 trials each, median), and report fidelity cost (samples/bin) alongside.
    console.log('\ndownsampling candidates (2D grid stride — see profile.ts), 8 trials each, median reported:')
    for (const factor of [2, 3, 4, 6, 8]) {
      const timings: number[] = []
      let sampleAcrossWidthLen = 0
      for (let i = 0; i < 8; i++) {
        const start = process.hrtime.bigint()
        const result = await computeProfilesForGeometry(projectRoot, image, 'rectangle', bigGeometry, opts, factor)
        timings.push(Number(process.hrtime.bigint() - start) / 1e6)
        sampleAcrossWidthLen = result.acrossWidth.length
      }
      // Rough samples-per-bin at this factor, for the SHORTER axis's bins (acrossWidth, the more
      // sample-starved of the two here since it only gets ~length/factor samples per bin vs.
      // alongLength's ~width/factor) — the honest "fidelity cost" number.
      const approxSamplesPerBinAcrossWidth = Math.round((bigGeometry.width * bigGeometry.height) / (sampleAcrossWidthLen * factor * factor))
      console.log(
        `  factor=${factor}: median ${median(timings).toFixed(1)} ms/call, max ${Math.max(...timings).toFixed(1)} ms, ~${approxSamplesPerBinAcrossWidth} samples/bin on the tighter (acrossWidth) axis`
      )
    }

    // The ACTUAL wired behaviour: recommendedDownsampleFactor (quantificationRepository.ts's
    // getQuantProfilesForGeometry calls this, not a hand-picked constant) auto-sizes the factor
    // from the region's own bounding window, so this exercises exactly what the live-drag IPC
    // endpoint will do for this region, not a factor chosen after the fact.
    const chosenFactor = recommendedDownsampleFactor('rectangle', bigGeometry)
    const autoTimings: number[] = []
    for (let i = 0; i < 8; i++) {
      const start = process.hrtime.bigint()
      await computeProfilesForGeometry(projectRoot, image, 'rectangle', bigGeometry, opts, chosenFactor)
      autoTimings.push(Number(process.hrtime.bigint() - start) / 1e6)
    }
    console.log(
      `\nrecommendedDownsampleFactor('rectangle', bigGeometry) = ${chosenFactor} -> median ${median(autoTimings).toFixed(1)} ms/call, max ${Math.max(...autoTimings).toFixed(1)} ms (this is what the live-drag IPC endpoint actually runs for this region)`
    )

    // A small region should NOT be downsampled at all — confirm the budget-based cutoff actually
    // keeps typical small drags at factor=1 (exact).
    const smallGeometry = { x: 10, y: 10, width: 120, height: 60, rotationDeg: 10 }
    const smallFactor = recommendedDownsampleFactor('rectangle', smallGeometry)
    assert(smallFactor === 1, `a small 120x60 region was downsampled (factor=${smallFactor}) — the budget cutoff is wrong`)
    console.log(`recommendedDownsampleFactor on a small 120x60 region = ${smallFactor} (exact, as expected)`)

    console.log('--- end performance section ---\n')
  }

  console.log('All §8.9 quantification measurement checks passed.')
}

run()
  .then(() => {
    rmSync(projectRoot, { recursive: true, force: true })
  })
  .catch((err) => {
    console.error(err)
    if (projectRoot) rmSync(projectRoot, { recursive: true, force: true })
    process.exitCode = 1
  })
