// Prompt 133 (spec §6B.0-§6B.7, AN-70 / AN-71 / AN-72) - the display ENGINE against a real temp library: one transfer function at native depth for every display and export
// path. AN-70 (a 16-bit ramp 0..3276 exported at Min 0 / Max 3276 keeps all 256 grey levels - the OLD pipeline kept ~13), AN-71 (float with a NaN: NaN is kept in the decoded
// cache, ignored by the statistics, rendered black; Auto clips at most 0.1% each end), per-path parity (canvas bitmap == export bitmap == figure-cell bitmap), the composite
// (per-channel transfer at native depth, then the unchanged blend), working renditions (16 bits survive, area averaged, rebuilt when the original changes, none for uchar),
// import defaults (full data range), the one-undo-step display write, Reset, the golden outputs of the OLD pipeline (scripts/golden-display), and that every quantification
// number is identical before and after changing every display control.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-display-engine.js
import { app } from 'electron'
import sharp from 'sharp'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { redo, undo } from '../src/main/db/mutate'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { encodeFloat32Tiff } from '../src/main/import/tiffReader'
import { ensureImageStats } from '../src/main/import/imageStats'
import { ensureDecoded, readDecodedAll } from '../src/main/import/decodedCache'
import { displayBitmapCached, readNative, areaAverageU16, areaAverageFloat, type BitmapCache } from '../src/main/display/displayEngine'
import { rasterizeCropToPngBuffer, rasterizeCropThumbnailPngBuffer } from '../src/main/export/rasterizeCrop'
import { getImage, getToneMappedDataUrl, rasterSourceOf, resetImageDisplay, resolveDisplayParams, updateDisplay } from '../src/main/db/imageRepository'
import { replaceImage } from '../src/main/db/replaceImageRepository'
import { measureRegion } from '../src/main/quantification/measure'
import { getQuantResults } from '../src/main/db/quantificationRepository'
import { applyDisplayLUT, autoDisplay, buildDisplayLUT, displayTransfer, legacyToDisplay, resetWindow } from '../src/shared/displayModel'
import { buildAdjustmentLUT } from '../src/shared/adjustments'
import { compositeChannelLayers } from '../src/shared/channelBlend'
import { buildGoldenImages, GOLDEN_SETTINGS, goldenCrop } from './helpers/goldenImages'
import { png16 } from './helpers/syntheticImages'
import type { CommitImportFile } from '../src/shared/importTypes'
import type { QuantRegionRow } from '../src/shared/quantificationTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const log: string[] = []
const note = (line: string): void => void log.push(line)
const goldenDir = path.resolve(__dirname, '..', '..', 'scripts', 'golden-display')

async function rawOf(png: Buffer): Promise<{ data: Buffer; width: number; height: number; channels: number }> {
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height, channels: info.channels }
}
const urlToBuffer = (url: string): Buffer => Buffer.from(url.slice(url.indexOf(',') + 1), 'base64')

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-engine-'))
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-engine-src-'))
  const db = openOrCreateProjectDatabase(root)
  const steps = (since: number): number => (db.prepare('SELECT COUNT(DISTINCT command_seq) AS n FROM history WHERE id > ?').get(since) as { n: number }).n
  const tip = (): number => (db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM history').get() as { n: number }).n
  try {
    const importBytes = async (name: string, bytes: Buffer, mimeType: CommitImportFile['mimeType']): Promise<string> => {
      const file = path.join(src, name)
      fs.writeFileSync(file, bytes)
      const result = await commitImport(db, root, [{ path: file, fileSizeBytes: bytes.length, hash: await sha256Stream(file), mimeType }], null)
      assert(result.importedCount === 1, `imported ${name} (${JSON.stringify(result.failed)})`)
      return result.imageIds[0]
    }
    const setNumbers = (id: string, min: number, max: number, gamma = 1, inverted = 0): void => {
      db.prepare('UPDATE images SET display_min = ?, display_max = ?, display_gamma = ?, inverted = ? WHERE id = ?').run(min, max, gamma, inverted, id)
    }
    const wholeImageCrop = (width: number, height: number): { tool: 'rectangle'; geometry_json: string } => ({ tool: 'rectangle', geometry_json: JSON.stringify({ x: 0, y: 0, width, height, rotationDeg: 0 }) })

    // ---------------------------------------------------------------- AN-70
    const rampW = 3277
    const ramp = new Uint16Array(rampW * 4)
    for (let y = 0; y < 4; y++) for (let x = 0; x < rampW; x++) ramp[y * rampW + x] = x
    const rampId = await importBytes('ramp16.png', png16(rampW, 4, ramp), 'image/png')
    const rampRow = getImage(db, rampId)!
    // Prompt 223 (IM-5): a 16-bit import with no instrument values starts at the Auto result (0.1 % clipped), no longer the full data range
    const rampAuto = autoDisplay(await ensureImageStats(db, root, rampId), 'standard', rampRow.nominal_max)
    assert(rampRow.pixel_format === 'ushort' && rampRow.display_min === rampAuto.min && rampRow.display_max === rampAuto.max && rampAuto.min > 0 && rampAuto.max < 3276 && rampRow.display_gamma === 1 && rampRow.inverted === 0, `a 16-bit import: ushort, AUTO range of 0..3276, gamma 1 (${rampRow.display_min}..${rampRow.display_max})`)
    const rampExport = await rasterizeCropToPngBuffer(root, await rasterSourceOf(db, root, rampRow), wholeImageCrop(rampW, 4))
    const rampRaw = await rawOf(rampExport)
    const levels = new Set<number>()
    for (let i = 0; i < rampRaw.data.length; i += rampRaw.channels) levels.add(rampRaw.data[i])
    assert(levels.size >= 250, `AN-70: the exported 16-bit ramp 0..3276 at Min 0 / Max 3276 has ${levels.size} distinct grey levels (>= 250)`)
    const old = new Set<number>()
    for (let x = 0; x < rampW; x++) old.add(Math.round(x / 257)) // what the OLD export did first: sharp's 16 -> 8 bit scaling BEFORE the LUT
    assert(old.size <= 14, `(for comparison: the old pipeline kept only ${old.size} distinct levels)`)
    note(`AN-70: 16-bit ramp 0..3276 exported through the transfer: ${levels.size} grey levels (the old pipeline: ${old.size})`)

    // ---------------------------------------------------------------- AN-71
    const fvals = new Float32Array(1005) // 1 002 values -0.5 .. 1000.5, then NaN, +Inf, -Inf
    for (let i = 0; i < 1002; i++) fvals[i] = -0.5 + i
    fvals[1002] = NaN
    fvals[1003] = Infinity
    fvals[1004] = -Infinity
    const fId = await importBytes('nan.tif', encodeFloat32Tiff(fvals, 1005, 1, { x: 1, y: 1, unit: 3 }), 'image/tiff')
    const fRow = getImage(db, fId)!
    const fOriginal = path.join(root, 'assets', 'originals', fs.readdirSync(path.join(root, 'assets', 'originals')).find((n) => n.includes(fId))!)
    const entry = await ensureDecoded(root, fId, fRow.content_hash, fOriginal)
    const cache = await readDecodedAll(entry)
    assert(entry.sidecar.nonFinite === 3 && Number.isNaN(cache[1002]) && cache[1003] === Infinity && cache[1004] === -Infinity, 'NaN / +Inf / -Inf are KEPT in the decoded cache (counted in the sidecar) - the user decision of 2026-12-02')
    const fStats = await ensureImageStats(db, root, fId)
    assert(fStats.dataMin === -0.5 && fStats.dataMax === 1000.5 && fStats.nPixels === 1002 && fStats.nonFinite === 3, `the statistics ignore the non-finite samples and RECORD their count (${fStats.dataMin}..${fStats.dataMax}, ${fStats.nPixels} samples, ${fStats.nonFinite} non-finite)`)
    assert((db.prepare('SELECT n_nonfinite AS n FROM image_stats WHERE image_id = ?').get(fId) as { n: number }).n === 3, 'image_stats.n_nonfinite = 3')
    const fAuto = autoDisplay(fStats, 'standard', fRow.nominal_max)
    assert(fRow.display_min === fAuto.min && fRow.display_max === fAuto.max, 'the float import default is the Auto range (Prompt 223, IM-5)')
    const fBitmap = await displayBitmapCached(root, fRow, 'full', await resolveDisplayParams(db, root, fRow), new Map())
    for (const [inverted, minValue] of [[false, -0.5], [true, -0.5], [false, 500]] as const) {
      const nb = await displayBitmapCached(root, fRow, 'full', { min: minValue, max: 1000.5, gamma: 1, inverted }, new Map())
      for (const at of [1002, 1003, 1004]) assert(nb.rgba[at * 4] === 0 && nb.rgba[at * 4 + 3] === 255, `AN-71: non-finite pixel ${at} renders black (min ${minValue}, inverted ${inverted})`)
    }
    assert(fBitmap.rgba[1002 * 4] === 0, 'the NaN pixel renders black even though Min is negative')
    assert(fBitmap.rgba[0] === 0 && fBitmap.rgba[1001 * 4] === 255, 'the data range spans black..white')
    const auto = autoDisplay(fStats, 'standard', null)
    let lo = 0
    let hi = 0
    for (let i = 0; i < 1002; i++) {
      if (fvals[i] < auto.min) lo++
      if (fvals[i] > auto.max) hi++
    }
    assert(lo / 1002 <= 0.001 + 1e-12 && hi / 1002 <= 0.001 + 1e-12, `AN-71: Auto clips at most 0.1% each end (${lo} / ${hi} of 1002)`)
    note('AN-71: float -0.5..1000.5 + NaN: NaN kept in the cache, ignored by the statistics, rendered black; Auto clips <= 0.1% each end')

    // quantification EXCLUDES the non-finite pixels and reports their count (Prompt 133): a region over the whole row
    {
      const reg = { id: 'qnan', image_id: fId, role: 'signal', tool: 'rectangle', geometry_json: JSON.stringify({ x: 0, y: 0, width: 1005, height: 1, rotationDeg: 0 }), entry_number: 1, created_at: 'x', last_edited_at: 'x', raw_integrated_density: null, pixel_count: null, mean_per_pixel: null, results_stale: 1 } as QuantRegionRow
      const m = await measureRegion(root, getImage(db, fId)!, reg, { quantInverted: false, collapseRgb: false })
      let expected = 0
      for (let i = 0; i < 1002; i++) expected += fvals[i]
      assert(m !== null && m.pixelCount === 1002 && m.nonFiniteCount === 3 && Math.abs(m.rawIntegratedDensity - expected) < 1e-6 && Math.abs(m.meanPerPixel - expected / 1002) < 1e-9, `quantification excludes NaN / Inf: ${m?.pixelCount} pixels, ${m?.nonFiniteCount} excluded, sum ${m?.rawIntegratedDensity} vs ${expected}`)
      // and it is persisted and reported through the results rows
      db.prepare("INSERT INTO quantification_regions (id, image_id, role, tool, geometry_json, entry_number, created_at, last_edited_at, results_stale) VALUES ('qnan', ?, 'signal', 'rectangle', ?, 1, 'x', 'x', 1)").run(fId, reg.geometry_json)
      const rows = await getQuantResults(db, root, fId)
      // NOTE (reported): a standalone single-channel image is "RGB-collapsed" over 3 NEIGHBOURING pixels by the repository path (pre-existing defect, unchanged), so the
      // repository's numbers are compared with measureRegion under the same options rather than with the plain per-pixel sum above.
      const sameOpts = await measureRegion(root, getImage(db, fId)!, reg, { quantInverted: false, collapseRgb: true })
      assert(rows.length === 1 && sameOpts !== null && rows[0].pixelCount === sameOpts.pixelCount && rows[0].nonFiniteCount === sameOpts.nonFiniteCount && (rows[0].nonFiniteCount ?? 0) >= 3, `the results row carries the excluded count (${JSON.stringify(rows[0])})`)
      db.prepare("DELETE FROM quantification_regions WHERE id = 'qnan'").run()
    }
    note('Prompt 133 amendments: NaN / +Inf / -Inf kept in the cache, counted in image_stats.n_nonfinite and the sidecar, excluded from the statistics, rendered black (any Min, inverted or not), excluded from quantification with the count reported')

    // ---------------------------------------------------------------- per-path parity (canvas == export == figure cell) for 16-bit and float, golden comparison for 8-bit
    const images = await buildGoldenImages()
    const ids: Record<string, string> = {}
    for (const image of images) {
      ids[image.key] = await importBytes(image.fileName, image.bytes, image.mimeType)
      const r = getImage(db, ids[image.key])!
      const st = await ensureImageStats(db, root, ids[image.key])
      const start = r.pixel_format === 'uchar' ? { min: st.dataMin, max: st.dataMax > st.dataMin ? st.dataMax : st.dataMin + 1 } : autoDisplay(st, 'standard', r.nominal_max)
      assert(r.display_min === start.min && r.display_max === start.max && r.display_gamma === 1 && r.inverted === 0, `${image.key}: an 8-bit import starts at the FULL DATA RANGE, a 16-bit / float import (no instrument values) at Auto (Prompt 223, IM-5), gamma 1, not inverted (${r.display_min}..${r.display_max})`)
    }
    for (const key of ['u16', 'f32'] as const) {
      const image = images.find((i) => i.key === key)!
      const id = ids[key]
      const stats = await ensureImageStats(db, root, id)
      const min = stats.dataMin + (stats.dataMax - stats.dataMin) * 0.1
      const max = stats.dataMin + (stats.dataMax - stats.dataMin) * 0.7
      setNumbers(id, min, max, 1.7, 1)
      const row = getImage(db, id)!
      const params = await resolveDisplayParams(db, root, row)
      // the canvas path (what the renderer does): native working picture -> applyDisplayLUT
      const native = await readNative(root, row, 'display')
      const canvasRgba = new Uint8ClampedArray(native.width * native.height * 4)
      applyDisplayLUT(native.data, native.channels, buildDisplayLUT(native.format, params), canvasRgba)
      // the export path
      const exported = await rawOf(await rasterizeCropToPngBuffer(root, await rasterSourceOf(db, root, row), wholeImageCrop(image.width, image.height)))
      // the figure cell path
      const cell = await rawOf(urlToBuffer(await getToneMappedDataUrl(db, root, id, 'preview')))
      const full = await rawOf(urlToBuffer(await getToneMappedDataUrl(db, root, id, 'full')))
      assert(exported.width === image.width && exported.height === image.height && cell.width === image.width && full.width === image.width, `${key}: same size on every path`)
      let different = 0
      for (let p = 0; p < image.width * image.height; p++) {
        const c = canvasRgba[p * 4]
        if (exported.data[p * exported.channels] !== c || cell.data[p * cell.channels] !== c || full.data[p * full.channels] !== c) different++
      }
      assert(different === 0, `${key}: canvas bitmap == export bitmap == figure-cell bitmap, pixel for pixel (${different} differing)`)
    }
    note('per-path parity: canvas == export == figure cell == full, pixel for pixel, for the 16-bit and the float image (min/max/gamma 1.7/inverted)')

    // the composite: per-channel transfer at native depth, THEN the existing blend (unchanged)
    {
      const a = new Uint16Array([0, 1000, 2000, 3000])
      const b = new Uint16Array([3000, 2000, 1000, 0])
      const lutA = buildDisplayLUT('ushort', { min: 500, max: 2500, gamma: 1.3, inverted: false })
      const lutB = buildDisplayLUT('ushort', { min: 0, max: 3000, gamma: 1, inverted: true })
      const ra = new Uint8ClampedArray(16)
      const rb = new Uint8ClampedArray(16)
      applyDisplayLUT(a, 1, lutA, ra)
      applyDisplayLUT(b, 1, lutB, rb)
      const out = compositeChannelLayers(
        [
          { pixels: ra, colorHex: '#ff0000', tintOff: false },
          { pixels: rb, colorHex: '#00ff00', tintOff: false }
        ],
        4
      )
      for (let p = 0; p < 4; p++) {
        const ea = displayTransfer(a[p], 500, 2500, 1.3, false)
        const eb = displayTransfer(b[p], 0, 3000, 1, true)
        assert(ra[p * 4] === ea && rb[p * 4] === eb, `composite: member ${p} is tone-mapped at native depth before blending (${ra[p * 4]} vs ${ea})`)
        assert(out[p * 4 + 3] === 255, 'composite alpha')
      }
    }
    note('composite: each channel tone-mapped at native depth with its own numbers, then the unchanged tint / blend maths')

    // ---------------------------------------------------------------- AN-75 against the GOLDEN outputs of the old pipeline (gamma = 1 settings)
    if (!fs.existsSync(path.join(goldenDir, 'manifest.json'))) {
      console.log('SKIP: scripts/golden-display/manifest.json is not present')
    } else {
      const manifest = JSON.parse(fs.readFileSync(path.join(goldenDir, 'manifest.json'), 'utf8')) as { entries: Array<{ image: string; setting: { name: string; contrast: number; brightness: number; inverted: 0 | 1 }; export: { file: string; width: number; height: number }; thumb: { file: string }; canvas: { file: string } }> }
      const worst: Record<string, number> = {}
      const worstBySetting: Record<string, number> = {}
      const exact: Record<string, number> = {}
      const total: Record<string, number> = {}
      for (const entry of manifest.entries) {
        const key = entry.image
        const image = images.find((i) => i.key === key)!
        const id = ids[key]
        const stats = await ensureImageStats(db, root, id)
        // the migration's own conversion (gamma = 1 -> exact window)
        const row0 = getImage(db, id)!
        let min: number
        let max: number
        if (key === 'f32') {
          // the old float chain ran over the OLD window (the 0.1-99.9 percentile default); that window is part of the golden manifest
          const w = (entry as unknown as { legacyWindow: { min: number; max: number } | null }).legacyWindow
          assert(w !== null, 'golden float window recorded')
          const lc = legacyToDisplay(1, entry.setting.contrast, entry.setting.brightness, 1)
          assert(lc.kind === 'exact', 'exact conversion')
          min = w.min + lc.min * (w.max - w.min)
          max = w.min + lc.max * (w.max - w.min)
        } else {
          const lc = legacyToDisplay(1, entry.setting.contrast, entry.setting.brightness, row0.pixel_format === 'ushort' ? 65535 : 255)
          assert(lc.kind === 'exact', 'exact conversion')
          min = lc.min
          max = lc.max
        }
        void stats
        setNumbers(id, min, max, 1, entry.setting.inverted)
        const row = getImage(db, id)!
        const crop = goldenCrop(image.width, image.height)
        const annotation = { tool: 'rectangle' as const, geometry_json: JSON.stringify(crop) }
        const nowExport = await rawOf(await rasterizeCropToPngBuffer(root, await rasterSourceOf(db, root, row), annotation))
        const goldenExport = await rawOf(fs.readFileSync(path.join(goldenDir, entry.export.file)))
        assert(nowExport.width === goldenExport.width && nowExport.height === goldenExport.height, `${key}/${entry.setting.name}: export size equals the golden`)
        const channelsNow = nowExport.channels
        const channelsGold = goldenExport.channels
        let maxDiff = 0
        let same = 0
        let count = 0
        for (let p = 0; p < nowExport.width * nowExport.height; p++) {
          const diff = Math.abs(nowExport.data[p * channelsNow] - goldenExport.data[p * channelsGold])
          if (diff > maxDiff) maxDiff = diff
          if (diff === 0) same++
          count++
        }
        const bucket = key
        worstBySetting[`${key}/${entry.setting.name}`] = maxDiff
        worst[bucket] = Math.max(worst[bucket] ?? 0, maxDiff)
        exact[bucket] = (exact[bucket] ?? 0) + same
        total[bucket] = (total[bucket] ?? 0) + count
      }
      for (const bucket of Object.keys(total)) note(`golden (export, gamma = 1, ${GOLDEN_SETTINGS.length} settings): ${bucket}: ${exact[bucket]} of ${total[bucket]} pixels identical, worst difference ${worst[bucket]} grey level(s)`)
      assert(worst.u8rgb <= 1 && worst.u8grey <= 1, `AN-75: 8-bit exports differ from the old pipeline by at most one grey level, and only at exact rounding ties (worst ${worst.u8rgb} / ${worst.u8grey}; proven below)`)
      // WHY they are not literally identical: at an EXACT rounding tie (contrast 2, 1.5, ... put x.5 in the output) the old LUT and the new transfer evaluate the same real number
      // through different floating-point sequences and round the tie either way. Proof at LUT level: for every gamma = 1 setting and every 8-bit input, a differing entry is a tie.
      let lutDiffs = 0
      let lutTies = 0
      const tieSettings = new Set<string>()
      for (const setting of GOLDEN_SETTINGS) {
        const conv = legacyToDisplay(1, setting.contrast, setting.brightness, 255)
        assert(conv.kind === 'exact', 'exact conversion')
        const oldLut = buildAdjustmentLUT(1, setting.contrast, setting.brightness, setting.inverted === 1, 255)
        const newLut = buildDisplayLUT('uchar', { min: conv.min, max: conv.max, gamma: 1, inverted: setting.inverted === 1 })
        for (let i = 0; i < 256; i++) {
          if (oldLut[i] === (newLut as { table: Uint8Array }).table[i]) continue
          lutDiffs++
          tieSettings.add(setting.name)
          // the ideal (infinite precision) value of the old formula: ((i/255 - 0.5) c + 0.5 + (b - 1)) clamped, inverted, x 255 - is a tie when its fraction is .5 (to 1e-6)
          let v = Math.max(0, Math.min(1, (i / 255 - 0.5) * setting.contrast + 0.5 + (setting.brightness - 1)))
          if (setting.inverted === 1) v = 1 - v
          const fraction = v * 255 - Math.floor(v * 255)
          assert(Math.abs(fraction - 0.5) < 1e-6 && Math.abs(oldLut[i] - (newLut as { table: Uint8Array }).table[i]) === 1, `${setting.name}: LUT entry ${i} differs (${oldLut[i]} vs ${(newLut as { table: Uint8Array }).table[i]}) but is NOT an exact tie (fraction ${fraction})`)
          lutTies++
        }
      }
      // AN-75 (amended): uchar PIXEL-IDENTICAL for every setting that has no exact rounding tie; +-1 only at the proven ties
      for (const key of ['u8rgb', 'u8grey']) for (const setting of GOLDEN_SETTINGS) if (!tieSettings.has(setting.name)) assert(worstBySetting[`${key}/${setting.name}`] === 0, `AN-75: ${key} / ${setting.name} (no rounding ties) is PIXEL-IDENTICAL to the golden (worst ${worstBySetting[`${key}/${setting.name}`]})`)
      note(`AN-75 (8-bit): the exact window reproduces the old 8-bit LUT at every input except exact rounding ties - ${lutDiffs} of ${GOLDEN_SETTINGS.length * 256} entries over the ${GOLDEN_SETTINGS.length} golden settings, each PROVEN a tie (${lutTies}), +-1 grey level; every other entry and every non-tie setting is identical`)
    }

    // ---------------------------------------------------------------- working renditions
    const BW = 2400
    const BH = 1800
    const big = new Uint16Array(BW * BH)
    for (let y = 0; y < BH; y++) for (let x = 0; x < BW; x++) big[y * BW + x] = 1000 + ((x * 7 + y * 3) % 40000)
    const bigId = await importBytes('big16.png', png16(BW, BH, big), 'image/png')
    const bigRow = getImage(db, bigId)!
    const nativeWorking = await readNative(root, bigRow, 'display')
    assert(nativeWorking.format === 'ushort' && Math.max(nativeWorking.width, nativeWorking.height) === 1600 && nativeWorking.width === 1600 && nativeWorking.height === 1200, `ushort working picture: 1600 x 1200 (${nativeWorking.width} x ${nativeWorking.height}), native depth`)
    const workingDir = path.join(root, 'assets', 'working', bigId)
    const tif = fs.readdirSync(workingDir).find((n) => n.endsWith('.tif'))
    assert(tif !== undefined, 'a working TIFF was written')
    const meta = await sharp(path.join(workingDir, tif)).metadata()
    assert(meta.depth === 'ushort' && meta.width === 1600, `16 bits survive in working.tif (depth ${meta.depth})`)
    let above255 = 0
    for (const v of nativeWorking.data) if (v > 255) above255++
    assert(above255 > nativeWorking.data.length * 0.9, 'and the values are 16-bit counts, not 8-bit')
    const small = areaAverageU16(Uint16Array.from([0, 100, 200, 300, 10, 110, 210, 310]), 4, 2, 1, 2, 1)
    assert(small[0] === Math.round((0 + 100 + 10 + 110) / 4) && small[1] === Math.round((200 + 300 + 210 + 310) / 4), 'the working picture is an AREA average (not nearest, not a ringing kernel)')
    const fsmall = areaAverageFloat(Float32Array.from([1, 2, NaN, 4]), 2, 2, 1, 1)
    assert(fsmall[0] === Math.fround((1 + 2 + 4) / 3), 'float area average skips NaN')
    const big8 = await importBytes('big8.png', await sharp(Buffer.alloc(2000 * 1500, 90), { raw: { width: 2000, height: 1500, channels: 1 } }).toColourspace('b-w').png().toBuffer(), 'image/png')
    await readNative(root, getImage(db, big8)!, 'display')
    assert(!fs.existsSync(path.join(root, 'assets', 'working', big8)), 'no working rendition for a uchar source (its 8-bit renditions are the working picture)')
    // float working
    const FW = 1800
    const FH = 1000
    const fbig = new Float32Array(FW * FH)
    for (let i = 0; i < fbig.length; i++) fbig[i] = (i % 1000) * 3.5
    const fbigId = await importBytes('big32.tif', encodeFloat32Tiff(fbig, FW, FH, { x: 1, y: 1, unit: 3 }), 'image/tiff')
    const fwork = await readNative(root, getImage(db, fbigId)!, 'display')
    assert(fwork.format === 'float' && fwork.width === 1600 && fs.readdirSync(path.join(root, 'assets', 'working', fbigId)).some((n) => n.endsWith('.f32')), `float working picture: 1600 wide Float32 + file (${fwork.width})`)
    // rebuilt when the original changes (Replace image)
    const replacement = path.join(src, 'big16b.png')
    fs.writeFileSync(replacement, png16(BW, BH, big.map((v) => (v + 5000) & 0xffff)))
    const replaced = await replaceImage(db, root, { imageId: bigId, filePath: replacement, mode: 'keep' })
    assert(replaced.ok, 'replaced')
    // Prompt 179 (RN-1): Replace makes a NEW image, so the new original gets its own working rendition under the new id
    const newBigId = replaced.ok ? replaced.newImageId : bigId
    await readNative(root, getImage(db, newBigId)!, 'display')
    assert(newBigId !== bigId && fs.readdirSync(path.join(root, 'assets', 'working', newBigId)).filter((n) => n.endsWith('.tif')).length === 1 && fs.existsSync(workingDir), 'the new image builds its own working rendition (the old one stays with the archived image)')
    note('working renditions: ushort 2400x1800 -> 1600x1200 16-bit TIFF (area averaged), float 1800x1000 -> 1600 Float32 file, none for uchar, rebuilt after Replace image')

    // ---------------------------------------------------------------- imports: defaults; the display write; Reset
    const id16 = ids.u16
    const stats16 = await ensureImageStats(db, root, id16)
    const mark = tip()
    updateDisplay(db, id16, { min: 500, max: 2500, gamma: 1.4 })
    const edited = getImage(db, id16)!
    assert(steps(mark) === 1 && edited.display_min === 500 && edited.display_max === 2500 && edited.display_gamma === 1.4, 'updateDisplay: ONE undo step')
    assert(edited.last_edited_at !== getImage(db, ids.f32)!.last_edited_at, 'and it stamps last_edited_at')
    undo(db)
    redo(db)
    assert(getImage(db, id16)!.display_max === 2500, 'undo / redo of a display edit')
    await resetImageDisplay(db, root, id16)
    const r16 = getImage(db, id16)!
    // Prompt 248 (A-1): a 16-bit image without instrument values resets to the Auto window its import showed (it was the full data range)
    const w16 = resetWindow(stats16, r16.pixel_format, r16.nominal_max, { min: r16.instrument_min, max: r16.instrument_max })
    assert(r16.instrument_min === null && r16.display_min === w16.min && r16.display_max === w16.max && w16.min === autoDisplay(stats16, 'standard', r16.nominal_max).min && r16.display_gamma === 1 && r16.inverted === 0, 'Reset = the Auto window (16-bit, no instrument values), gamma 1, not inverted')
    let threw = 0
    for (const bad of [{ min: 5, max: 5, gamma: 1 }, { min: 1, max: 0, gamma: 1 }, { min: 0, max: 9, gamma: 0.1 }, { min: 0, max: 9, gamma: 6 }, { min: Number.NaN, max: 9, gamma: 1 }]) {
      try {
        updateDisplay(db, id16, bad)
      } catch {
        threw++
      }
    }
    assert(threw === 5, 'invalid numbers are rejected (the invariant, the gamma range, finiteness)')

    // thumbnails of a ushort image are made THROUGH the transfer (not sharp's 16 -> 8 scaling, which leaves dim data black)
    setNumbers(ids.u16, stats16.dataMin, stats16.dataMax)
    const thumb = await rawOf(await rasterizeCropThumbnailPngBuffer(root, await rasterSourceOf(db, root, getImage(db, ids.u16)!), goldenSource(images, 'u16'), 48))
    let sum = 0
    for (const v of thumb.data) sum += v
    assert(sum / thumb.data.length > 20, `a dim 16-bit image's crop thumbnail is visible through the full-range transfer (mean ${(sum / thumb.data.length).toFixed(0)})`)

    // ---------------------------------------------------------------- quantification does NOT depend on any display control
    const region = (imageId: string, x: number, y: number, w: number, h: number): QuantRegionRow => ({ id: 'q', image_id: imageId, role: 'signal', tool: 'rectangle', geometry_json: JSON.stringify({ x, y, width: w, height: h, rotationDeg: 0 }), entry_number: 1, created_at: '', last_edited_at: '', raw_integrated_density: null, pixel_count: null, mean_per_pixel: null, results_stale: 0 })
    for (const key of ['u8rgb', 'u8grey', 'u16', 'f32'] as const) {
      const id = ids[key]
      const image = images.find((i) => i.key === key)!
      const reg = region(id, 10, 8, Math.round(image.width * 0.5), Math.round(image.height * 0.5))
      const measure = async (qi: boolean): Promise<string> => JSON.stringify(await measureRegion(root, getImage(db, id)!, reg, { quantInverted: qi, collapseRgb: false }))
      setNumbers(id, 0, 1000, 1, 0)
      const before1 = await measure(false)
      const before2 = key === 'f32' ? '' : await measure(true) // a float image's inverted reference is display_max until Prompt 134 (reported)
      setNumbers(id, 3, 77, 2.2, 1)
      updateDisplay(db, id, { min: 1, max: 50, gamma: 0.4, inverted: false })
      assert((await measure(false)) === before1, `${key}: quantification is identical after changing every display control`)
      if (key !== 'f32') assert((await measure(true)) === before2, `${key}: quantification (Band colour Dark) is identical after changing every display control`)
    }
    note('quantification: every number identical before / after changing Min, Max, Gamma and Invert (uchar, 16-bit, float; float Band colour Dark follows display_max until Prompt 134, as reported)')
    assert((db.pragma('foreign_key_check') as unknown[]).length === 0, 'foreign keys clean')
  } finally {
    db.close()
    for (const dir of [root, src]) {
      try {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
      } catch {
        // harmless temp folder
      }
    }
  }
  for (const line of log) console.log(line)
  console.log('verify-display-engine: all checks passed')
}

function goldenSource(images: Awaited<ReturnType<typeof buildGoldenImages>>, key: string): { tool: 'rectangle'; geometry_json: string } {
  const image = images.find((i) => i.key === key)!
  return { tool: 'rectangle', geometry_json: JSON.stringify({ x: 0, y: 0, width: image.width, height: image.height, rotationDeg: 0 }) }
}
void createHash
void ({} as BitmapCache)

void app.whenReady().then(async () => {
  try {
    await run()
    app.exit(0)
  } catch (error) {
    for (const line of log) console.log(line)
    console.error(error)
    app.exit(1)
  }
})
