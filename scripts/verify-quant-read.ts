// Prompt 141 (§8.9.1 / §8.9.2, AN-77) - quantification must read what it claims to read. Synthetic images of KNOWN content (a left-to-right ramp, so a read of neighbouring
// pixels is visible; a flat field; a ramp with one NaN) are measured through measureRegion / computeProfiles exactly as the repository calls them
// (`collapseRgb = image_set_id === null`) and compared with the true value.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-quant-read.js            (asserts)
//   REPRO=1 node out-scripts/scripts/verify-quant-read.js                                      (prints the table of got-versus-true and never fails)
import sharp from 'sharp'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { measureRegion } from '../src/main/quantification/measure'
import { computeProfiles } from '../src/main/quantification/profile'
import { readRawWindow } from '../src/main/export/rasterizeCrop'
import { encodeFloat32Tiff } from '../src/main/import/tiffReader'
import { png16, tiff16 } from './helpers/syntheticImages'
import type { PixelFormat } from '../src/shared/floatWindow'
import type { ImageRow } from '../src/shared/imageTypes'
import type { QuantRegionRow } from '../src/shared/quantificationTypes'

const REPRO = process.env.REPRO === '1'
let failures = 0
function check(condition: boolean, message: string): void {
  if (condition) return
  if (REPRO) console.log(`   (differs) ${message}`)
  else throw new Error(`FAIL: ${message}`)
  failures++
}

const W = 200
const H = 100
// the region: a 60 x 40 axis-aligned rectangle at x 50..110, y 20..60 -> 2,400 pixels, columns 50..109
const REGION = { x: 50, y: 20, width: 60, height: 40, rotationDeg: 0 }
const MEAN_X = 79.5 // mean of the column index 50..109

let projectRoot: string

function row(id: string, overrides: Partial<ImageRow>): ImageRow {
  return {
    id,
    mime_type: 'image/png',
    original_filename: `${id}.png`,
    pixel_width: W,
    pixel_height: H,
    file_size_bytes: 0,
    content_hash: '',
    gamma: 1,
    contrast: 1,
    brightness: 1,
    display_gamma: 1,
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
  } as ImageRow
}

function regionRow(): QuantRegionRow {
  return {
    id: 'r',
    image_id: 'x',
    role: 'signal',
    tool: 'rectangle',
    geometry_json: JSON.stringify(REGION),
    entry_number: 1,
    created_at: '2026-01-01T00:00:00.000Z',
    last_edited_at: '2026-01-01T00:00:00.000Z',
    raw_integrated_density: null,
    pixel_count: null,
    mean_per_pixel: null,
    results_stale: 1
  } as QuantRegionRow
}

const dir = (): string => join(projectRoot, 'assets', 'originals')
type Kind = 'grey8png' | 'grey16tiff' | 'grey16png' | 'rgb8png' | 'rgba8png' | 'rgb16png' | 'float'
interface Fixture {
  id: string
  kind: Kind
  ramp: (x: number) => number[] // the per-channel value at column x (the TRUE channels)
  trueOf: (x: number) => number // the value quantification should report at column x for a standalone image (colour collapsed)
}

// What measureRegion returned BEFORE Prompt 141, reproduced independently of the fixed code: the plain read (no native colourspace) and an unconditional three-sample
// average whenever the image is not a set member.
async function legacyMean(image: ImageRow, collapse: boolean): Promise<{ mean: number; count: number; channels: number; maxValue: number }> {
  const raw = await readRawWindow(projectRoot, image, { minX: 50, maxX: 110, minY: 20, maxY: 60 }, new Map(), { preserveDepth: true, keepNonFinite: true })
  let sum = 0
  let count = 0
  for (let y = 0; y < raw.height; y++) {
    for (let x = 0; x < raw.width; x++) {
      const idx = (y * raw.width + x) * raw.channels
      const v = collapse ? (raw.pixels[idx] + raw.pixels[idx + 1] + raw.pixels[idx + 2]) / 3 : raw.pixels[idx]
      if (!Number.isFinite(v)) continue
      sum += v
      count++
    }
  }
  return { mean: sum / count, count, channels: raw.channels, maxValue: raw.maxValue }
}

async function write(f: Fixture, setMember: boolean, nanAt?: { x: number; y: number }): Promise<{ image: ImageRow; opts: { quantInverted: boolean; collapseRgb: boolean } }> {
  mkdirSync(dir(), { recursive: true })
  const channelsOf = f.ramp(0).length
  const file = (ext: string): string => join(dir(), `${f.id}.${ext}`)
  let mime = 'image/png'
  let format: PixelFormat | null
  if (f.kind === 'grey16tiff') {
    // sharp's TIFF writer is 8-bit only, so a true 16-bit greyscale TIFF is written by hand
    const px = new Uint16Array(W * H)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) px[y * W + x] = f.ramp(x)[0]
    writeFileSync(file('tiff'), tiff16(W, H, px, null))
    mime = 'image/tiff'
    format = 'ushort'
  } else if (f.kind === 'grey16png') {
    const px = new Uint16Array(W * H)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) px[y * W + x] = f.ramp(x)[0]
    writeFileSync(file('png'), png16(W, H, px))
    format = 'ushort'
  } else if (f.kind === 'float') {
    const data = new Float32Array(W * H)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) data[y * W + x] = f.ramp(x)[0]
    if (nanAt) data[nanAt.y * W + nanAt.x] = NaN
    writeFileSync(file('tiff'), encodeFloat32Tiff(data, W, H, { x: 99.206, y: 100, unit: 3 }))
    mime = 'image/tiff'
    format = 'float'
  } else {
    const sixteen = f.kind === 'rgb16png'
    const px: Uint8Array | Uint16Array = sixteen ? new Uint16Array(W * H * channelsOf) : new Uint8Array(W * H * channelsOf)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) f.ramp(x).forEach((v, c) => (px[(y * W + x) * channelsOf + c] = v))
    const img = sharp(px, { raw: { width: W, height: H, channels: channelsOf as 1 | 3 | 4 } })
    if (sixteen) {
      await img.toColourspace('rgb16').png().toFile(file('png'))
      format = 'ushort'
    } else {
      await img.png().toFile(file('png'))
      format = 'uchar'
    }
  }
  const image = row(f.id, {
    mime_type: mime,
    pixel_format: format,
    image_set_id: setMember ? 'set-1' : null,
    channel_slot: setMember ? 'C1' : null,
    display_min: format === 'float' ? 0 : null,
    display_max: format === 'float' ? 100 : null
  })
  // exactly what quantificationRepository.measureOptsFor passes: the colour-collapse intent comes from the image set only
  return { image, opts: { quantInverted: false, collapseRgb: image.image_set_id === null } }
}

const FIXTURES: Fixture[] = [
  { id: 'grey8', kind: 'grey8png', ramp: (x) => [x], trueOf: (x) => x },
  { id: 'grey16tiff', kind: 'grey16tiff', ramp: (x) => [x * 300], trueOf: (x) => x * 300 },
  { id: 'grey16png', kind: 'grey16png', ramp: (x) => [x * 300], trueOf: (x) => x * 300 },
  { id: 'rgb8', kind: 'rgb8png', ramp: (x) => [x, x + 30, x + 60], trueOf: (x) => x + 30 },
  { id: 'rgba8', kind: 'rgba8png', ramp: (x) => [x, x + 30, x + 60, 7], trueOf: (x) => x + 30 }, // alpha (7) is never in the mean
  { id: 'rgb16', kind: 'rgb16png', ramp: (x) => [x * 300, x * 300 + 3000, x * 300 + 6000], trueOf: (x) => x * 300 + 3000 },
  { id: 'float', kind: 'float', ramp: (x) => [x * 0.5 + 0.25], trueOf: (x) => x * 0.5 + 0.25 }
]

async function run(): Promise<void> {
  projectRoot = mkdtempSync(join(tmpdir(), 'blotstudio-quantread-'))
  try {
    console.log('case                      read now (ch,max)  mean now         mean true        mean BEFORE (old read + old collapse)    count   profile[0] now / true')
    for (const f of FIXTURES) {
      for (const member of [false, true]) {
        if (member && f.kind === 'rgba8png') continue
        const label = `${f.id}${member ? ' (set channel)' : ''}`
        const { image, opts } = await write({ ...f, id: member ? `${f.id}-set` : f.id }, member)
        const raw = await readRawWindow(projectRoot, image, { minX: 50, maxX: 110, minY: 20, maxY: 60 }, new Map(), { preserveDepth: true, keepNonFinite: true, nativeColourspace: true })
        const before = await legacyMean(image, opts.collapseRgb)
        const m = await measureRegion(projectRoot, image, regionRow(), opts)
        const p = await computeProfiles(projectRoot, image, regionRow(), opts)
        // TRUE value: a standalone colour image collapses to the unweighted mean of R, G, B; a set channel and any single-channel image is used directly
        const colour = f.ramp(0).length >= 3
        const trueAt = (x: number): number => (colour && member ? f.ramp(x)[0] : f.trueOf(x))
        const trueMean = (colour && member ? f.ramp(0)[0] : f.trueOf(0)) + (trueAt(1) - trueAt(0)) * MEAN_X
        const profileTrue = trueAt(50)
        console.log(
          `${label.padEnd(25)} ${String(raw.channels).padStart(2)}, ${String(raw.maxValue).padEnd(8)}    ${String(m?.meanPerPixel).padEnd(16)} ${String(trueMean).padEnd(16)} ${String(before.mean).padEnd(16)} (${before.channels} ch, max ${before.maxValue}, ${before.count} px)   ${m?.pixelCount}   ${p.alongLength[0]} / ${profileTrue}`
        )
        check(m !== null && m.pixelCount === 2400, `${label}: pixel count 2,400`)
        check(m !== null && Math.abs(m.meanPerPixel - trueMean) < 1e-6, `${label}: mean ${m?.meanPerPixel} === true ${trueMean}`)
        check(m !== null && Math.abs(m.rawIntegratedDensity - trueMean * 2400) < 1e-3, `${label}: raw integrated density ${m?.rawIntegratedDensity} === ${trueMean * 2400}`)
        check(Math.abs(p.alongLength[0] - profileTrue) < 1e-6 && Math.abs(p.alongLength[59] - trueAt(109)) < 1e-6 && Math.abs(p.alongLength[10] - trueAt(60)) < 1e-6, `${label}: profile points ${p.alongLength[0]},${p.alongLength[10]},${p.alongLength[59]} === ${trueAt(50)},${trueAt(60)},${trueAt(109)}`)
        check(Math.abs(p.acrossWidth[0] - trueMean) < 1e-6 && Math.abs(p.acrossWidth[39] - trueMean) < 1e-6, `${label}: across-width profile ${p.acrossWidth[0]} === the mean ${trueMean}`)
        const expectedMax = f.kind === 'float' ? 100 : f.ramp(0)[0] !== undefined && (f.kind.includes('16')) ? 65535 : 255
        check(raw.maxValue === expectedMax, `${label}: maxValue ${raw.maxValue} === ${expectedMax}`)
        if (!REPRO && !member) {
          // 8-bit sources are expanded to 3 (or 4 with alpha) channels by sharp and stay so (byte-for-byte unchanged); 16-bit greyscale and float are ONE channel; 16-bit RGB is 3 (alpha removed)
          const expectedChannels = f.kind === 'float' || f.kind === 'grey16tiff' || f.kind === 'grey16png' ? 1 : f.kind === 'rgba8png' ? 4 : 3
          check(raw.channels === expectedChannels, `${label}: the read has ${expectedChannels} channel(s), got ${raw.channels}`)
        }
      }
    }

    // ---- 8-bit reads are byte-for-byte unchanged by the native-colourspace option (grey, RGB, RGBA)
    for (const f of FIXTURES.filter((x) => x.kind === 'grey8png' || x.kind === 'rgb8png' || x.kind === 'rgba8png')) {
      const { image } = await write({ ...f, id: `${f.id}-bytes` }, false)
      const box = { minX: 40, maxX: 120, minY: 10, maxY: 70 }
      const a = await readRawWindow(projectRoot, image, box, new Map(), { preserveDepth: true, keepNonFinite: true })
      const b = await readRawWindow(projectRoot, image, box, new Map(), { preserveDepth: true, keepNonFinite: true, nativeColourspace: true })
      check(a.channels === b.channels && a.maxValue === b.maxValue && Buffer.compare(Buffer.from(a.pixels), Buffer.from(b.pixels)) === 0, `${f.id}: the 8-bit read is byte-for-byte unchanged (${a.channels} channels, ${a.pixels.length} bytes)`)
    }

    // ---- a flat rectangle of a known value (flat 16-bit grey 3276 was read as 12)
    {
      const f: Fixture = { id: 'flat16', kind: 'grey16tiff', ramp: () => [3276], trueOf: () => 3276 }
      const { image, opts } = await write(f, false)
      const m = await measureRegion(projectRoot, image, regionRow(), opts)
      console.log(`flat 16-bit grey 3276       mean ${m?.meanPerPixel} (true 3276)`)
      check(m !== null && m.meanPerPixel === 3276 && m.rawIntegratedDensity === 3276 * 2400, 'flat 16-bit grey: mean exactly 3,276')
    }

    // ---- invert (§8.2.5.3): white - v, white = 65,535 for 16-bit grey; 255 for 8-bit; for float it is the data maximum (Prompt 134)
    {
      for (const [id, kind, white] of [['inv16', 'grey16tiff', 65535], ['inv8', 'grey8png', 255], ['invf', 'float', 99.75]] as Array<[string, Kind, number]>) {
        const f: Fixture = { id, kind, ramp: kind === 'float' ? (x) => [x * 0.5 + 0.25] : kind === 'grey16tiff' ? (x) => [x * 300] : (x) => [x], trueOf: (x) => x }
        const { image } = await write(f, false)
        // Prompt 134: a float image's Dark reference is its data maximum (image_stats.data_max); 99.75 is the brightest sample of this ramp
        const inverted = { quantInverted: true, collapseRgb: true, invertWhite: kind === 'float' ? 99.75 : undefined }
        const m = await measureRegion(projectRoot, image, regionRow(), inverted)
        const trueMean = kind === 'float' ? 0.25 + 0.5 * MEAN_X : kind === 'grey16tiff' ? 300 * MEAN_X : MEAN_X
        console.log(`invert ${id.padEnd(6)} mean ${m?.meanPerPixel} (true ${white - trueMean})`)
        check(m !== null && Math.abs(m.meanPerPixel - (white - trueMean)) < 1e-6, `invert ${id}: ${white} - mean`)
      }
    }

    // ---- non-finite pixels (Prompt 133 amendment): a float image with ONE NaN inside the region excludes exactly that pixel, not its neighbours
    {
      const f: Fixture = { id: 'floatnan', kind: 'float', ramp: () => [10], trueOf: () => 10 }
      const { image, opts } = await write(f, false, { x: 60, y: 30 })
      const m = await measureRegion(projectRoot, image, regionRow(), opts)
      console.log(`float with one NaN          count ${m?.pixelCount}, non-finite ${m?.nonFiniteCount} (true 2399, 1)`)
      check(m !== null && m.nonFiniteCount === 1 && m.pixelCount === 2399 && m.meanPerPixel === 10, 'one NaN pixel: excluded count 1, pixel count 2,399, mean 10 (no neighbour is excluded)')
    }
    console.log(failures === 0 ? 'verify-quant-read: all checks passed' : `verify-quant-read (REPRO): ${failures} differing`)
  } finally {
    try {
      rmSync(projectRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    } catch {
      // temp cleanup only
    }
  }
}

run().catch((error) => {
  console.error(error)
  process.exit(1)
})
