// Prompt 301 (spec Rev 337 DC-1..DC-3) - detector-level clipping on synthetic scans, plain Node:
//   DC-2 rule: a Gaussian band peaking below the maximum is NOT flagged; the same band clipped flat at 48,213 is (`plateau`); one hot pixel is not; a flat saturated
//   background is; 8-bit instrument data at 255 is `file-max`; a stated value is `stated`; precedence stated > file-max > plateau; float by exact equality.
//   DC-1: the full-resolution mask on a 4,000 x 3,000 image, mapped onto a 1,600 x 1,200 working grid, keeps clipped pixels the area average would lose; counts in a
//   rectangle and a rotated polygon (pixel centres, as measure.ts). DC-3: the three wordings exactly.
import { analyseDetectorClipping, countInPolygon, countInRect, detectorClippingLine, legendChipRows, legendClippingLine, maskOnGrid, regionClippedTooltip } from '../src/shared/detectorClipping'
import { scanSaturation, type ScanSaturation } from '../src/shared/sourceKind'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

let seed = 12345
function rand(): number {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff
  return seed / 0x7fffffff
}
function noise(): number {
  return (rand() + rand() + rand() - 1.5) * 60
}

const W = 400
const H = 300
// a blot band: Gaussian across (sigma 6 px), soft-edged along (sigma 60 px), on a noisy background of 1,000
function band(amplitude: number, clipAt: number | null, background = 1000): Uint16Array {
  const out = new Uint16Array(W * H)
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let v = background + noise() + amplitude * Math.exp(-((y - 150) ** 2) / (2 * 36)) * Math.exp(-((x - 200) ** 2) / (2 * 3600))
      if (clipAt !== null) v = Math.min(v, clipAt)
      out[y * W + x] = Math.max(0, Math.min(65535, Math.round(v)))
    }
  return out
}
const tiff16Scan: ScanSaturation = scanSaturation({ mimeType: 'image/tiff', originalFileName: 'scan.tif', pixelFormat: 'ushort', hasAcquisition: false, nominalMax: 65535, saturationValue: null })

// 1. a clean Gaussian band peaking below the maximum: not flagged
const clean = analyseDetectorClipping(band(40000, null), 1, W, H, tiff16Scan)
check(clean.kind === 'none' && clean.count === 0 && clean.mask === null, `clean band (peak about 41,000): not flagged (${clean.kind}, ${clean.count})`)

// 2. the same band clipped flat at 48,213: plateau at 48,213
const clippedBand = band(60000, 48213)
const clipped = analyseDetectorClipping(clippedBand, 1, W, H, tiff16Scan)
let expected = 0
for (const v of clippedBand) if (v === 48213) expected++
check(clipped.kind === 'plateau' && clipped.maxValue === 48213 && clipped.count === expected && expected >= 20, `band clipped at 48,213: plateau, ${clipped.count} px (expected ${expected})`)

// 3. one hot pixel at a high value on the clean band: not flagged
const hot = band(40000, null)
hot[10 * W + 10] = 60000
const hotResult = analyseDetectorClipping(hot, 1, W, H, tiff16Scan)
check(hotResult.kind === 'none' && hotResult.count === 0, `one hot pixel at 60,000: not flagged (${hotResult.kind})`)
// a few scattered hot pixels at the same value (20+, but never 3 touching): not flagged either
const scattered = band(40000, null)
for (let i = 0; i < 30; i++) scattered[(5 + 7 * (i % 10)) * W + 5 + 9 * Math.floor(i / 10)] = 60000
check(analyseDetectorClipping(scattered, 1, W, H, tiff16Scan).kind === 'none', '30 isolated hot pixels at 60,000 (no 4-connected group of 3): not flagged')

// 4. a flat saturated background (dark bands on a background clipped flat at 52,000): flagged
const bg = new Uint16Array(W * H)
for (let y = 0; y < H; y++)
  for (let x = 0; x < W; x++) {
    const v = 51900 + noise() * 3 - 30000 * Math.exp(-((y - 150) ** 2) / (2 * 36))
    bg[y * W + x] = Math.round(Math.min(52000, Math.max(0, v)))
  }
const bgResult = analyseDetectorClipping(bg, 1, W, H, tiff16Scan)
check(bgResult.kind === 'plateau' && bgResult.maxValue === 52000 && bgResult.count > 1000, `flat saturated background at 52,000: plateau (${bgResult.kind}, ${bgResult.count})`)
// a completely flat image: flagged (no value below M: median 0)
check(analyseDetectorClipping(new Uint16Array(W * H).fill(30000), 1, W, H, tiff16Scan).kind === 'plateau', 'a uniform image: plateau')

// 5. 8-bit instrument data at 255: file-max as today
const raw8Scan = scanSaturation({ mimeType: 'application/x-biorad-scn', originalFileName: 'gel.scn', pixelFormat: 'uchar', hasAcquisition: false, nominalMax: 255, saturationValue: null })
const raw8 = new Uint8Array(W * H).fill(20)
for (let i = 0; i < 37; i++) raw8[100 * W + 50 + i] = 255
const raw8Result = analyseDetectorClipping(raw8, 1, W, H, raw8Scan)
check(raw8Result.kind === 'file-max' && raw8Result.maxValue === 255 && raw8Result.count === 37, `8-bit instrument data at 255: file-max, 37 px (${raw8Result.kind}, ${raw8Result.count})`)
// an 8-bit export: never counted (IR-3), even with a plateau
const exportScan = scanSaturation({ mimeType: 'image/png', originalFileName: 'blot.png', pixelFormat: 'uchar', hasAcquisition: false, nominalMax: 255, saturationValue: null })
check(analyseDetectorClipping(raw8, 1, W, H, exportScan).kind === 'none', 'an 8-bit PNG export: never counted')

// 6. a stated value: stated, counted at or above it
const statedScan = scanSaturation({ mimeType: 'image/tiff', originalFileName: 'scan.tif', pixelFormat: 'ushort', hasAcquisition: false, nominalMax: 65535, saturationValue: 40000 })
const statedOnClipped = analyseDetectorClipping(clippedBand, 1, W, H, statedScan)
let atOrAbove = 0
for (const v of clippedBand) if (v >= 40000) atOrAbove++
check(statedOnClipped.kind === 'stated' && statedOnClipped.maxValue === 40000 && statedOnClipped.count === atOrAbove, `stated 40,000 on the clipped band: stated wins over plateau (${statedOnClipped.kind}, ${statedOnClipped.count} = ${atOrAbove})`)
const statedClean = analyseDetectorClipping(band(20000, null), 1, W, H, statedScan)
check(statedClean.kind === 'stated' && statedClean.count === 0, 'stated value, nothing reaches it: stated, 0 px')

// 7. precedence file-max > plateau: the clipped band plus 5 pixels at 65,535
const both = band(60000, 48213)
for (let i = 0; i < 5; i++) both[20 * W + i] = 65535
const bothResult = analyseDetectorClipping(both, 1, W, H, tiff16Scan)
check(bothResult.kind === 'file-max' && bothResult.count === 5 && bothResult.maxValue === 65535, `pixels at 65,535 and a plateau: file-max (${bothResult.kind}, ${bothResult.count})`)

// 8. float: exact equality
const floatScan = scanSaturation({ mimeType: 'image/tiff', originalFileName: 'f.tif', pixelFormat: 'float', hasAcquisition: false, nominalMax: null, saturationValue: null })
const fl = new Float32Array(W * H)
for (let p = 0; p < fl.length; p++) fl[p] = clippedBand[p] / 65535
const flResult = analyseDetectorClipping(fl, 1, W, H, floatScan)
check(flResult.kind === 'plateau' && flResult.count === expected && flResult.maxValue === Math.fround(48213 / 65535), `float clipped band: plateau by exact equality (${flResult.count})`)
const flClean = new Float32Array(W * H)
for (let p = 0; p < flClean.length; p++) flClean[p] = 0.1 + rand() * 0.5
check(analyseDetectorClipping(flClean, 1, W, H, floatScan).kind === 'none', 'float noise: not flagged')

// 9. colour: the brightest channel
const rgb = new Uint16Array(W * H * 3)
for (let p = 0; p < W * H; p++) {
  rgb[p * 3] = 500
  rgb[p * 3 + 1] = clippedBand[p]
  rgb[p * 3 + 2] = 700
}
check(analyseDetectorClipping(rgb, 3, W, H, tiff16Scan).count === expected, 'colour: judged on the brightest channel')

// 10. DC-1 at 4,000 x 3,000: a 3 x 3 clipped spot (65,535) on a dark background vanishes in a 1,600 x 1,200 area average; the full-resolution mask keeps it
const BW = 4000
const BH = 3000
const big = new Uint16Array(BW * BH).fill(2000)
const spots = [
  [1001, 1201],
  [3500, 400],
  [12, 2990]
]
for (const [sx, sy] of spots) for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 3; dx++) big[(sy + dy) * BW + sx + dx] = 65535
const t0 = Date.now()
const bigResult = analyseDetectorClipping(big, 1, BW, BH, tiff16Scan)
const ms = Date.now() - t0
check(bigResult.kind === 'file-max' && bigResult.count === 27, `4,000 x 3,000: file-max, 27 px at full resolution (${bigResult.count}) in ${ms} ms`)
check(ms < 5000, `the 4,000 x 3,000 analysis takes under 5 s (${ms} ms)`)
const grid = maskOnGrid(bigResult, 1600, 1200)
let marked = 0
for (const v of grid) marked += v
const at = (x: number, y: number): number => grid[Math.floor((y * 1200) / BH) * 1600 + Math.floor((x * 1600) / BW)]
check(spots.every(([sx, sy]) => at(sx + 1, sy + 1) === 1) && marked >= 3 && marked <= 3 * 4, `the 1,600 x 1,200 grid mask marks each spot (${marked} grid px)`)
check(countInRect(bigResult, { x: 1000, y: 1200, width: 10, height: 10 }) === 9, 'a rectangle around one spot: 9 px')
const rotated = [
  { x: 1002.5, y: 1195 },
  { x: 1009, y: 1202.5 },
  { x: 1002.5, y: 1210 },
  { x: 996, y: 1202.5 }
]
check(countInPolygon(bigResult, rotated) === 9, `a rotated (diamond) polygon around the spot: 9 px (${countInPolygon(bigResult, rotated)})`)
check(countInPolygon(bigResult, [{ x: 0, y: 0 }, { x: 900, y: 0 }, { x: 900, y: 900 }]) === 0, 'a polygon without clipped pixels: 0')

// 11. DC-3 wording, exactly as the contract writes it
const N = 5_000_000
check(detectorClippingLine({ kind: 'stated', maxValue: 65535, count: 214, fraction: 214 / N }) === "At the detector's maximum (65,535, stated by the instrument): 214 pixels (0.004%)", 'DC-3 stated')
check(detectorClippingLine({ kind: 'file-max', maxValue: 65535, count: 214, fraction: 214 / N }) === "At the file's maximum value (65,535): 214 pixels (0.004%), likely saturated in the scan", 'DC-3 file-max')
check(detectorClippingLine({ kind: 'plateau', maxValue: 48213, count: 214, fraction: 214 / N }) === 'Flat-topped at 48,213: 214 pixels (0.004%), likely clipped by the detector (no maximum stated)', 'DC-3 plateau')
check(detectorClippingLine({ kind: 'none', maxValue: null, count: 0, fraction: 0 }) === null, 'no line when nothing is clipped')
check(detectorClippingLine({ kind: 'file-max', maxValue: 65535, count: 1234567, fraction: 0.5 }) === "At the file's maximum value (65,535): 1,234,567 pixels (50.000%), likely saturated in the scan", 'thousands separators')
check(regionClippedTooltip(214) === '214 pixels in this region are clipped at the detector: its value is a lower bound', 'DC-5 region tooltip')
check(legendClippingLine('P2', 1500) === 'Panel P2: 1,500 pixels clipped at the detector.', 'DC-5 legend line')
check(JSON.stringify(legendChipRows({ saturated: 1200, high: 0, low: 5 })) === JSON.stringify(['Magenta: clipped at the detector 1,200', 'Blue: below Min 5']), 'DC-4 legend chip: rows only for non-zero classes')

console.log(log.join('\n'))
console.log(failures === 0 ? 'verify-detector-clipping: all checks passed' : `verify-detector-clipping: ${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
