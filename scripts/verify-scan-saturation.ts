// Prompt 285 (K-7, spec Rev 330) - saturation in the scan itself, plain Node. The facts a file gives at import (pixel format, nominal_max, a stated saturation value)
// are read the way prepareOriginal reads them (readTiffInfoFromBuffer / nominalMaxFor), the pixels are decoded with sharp, then:
//   1. a synthetic 16-bit TIFF WITHOUT a saturation tag and 200 pixels at 65,535: `fileMax` 65,535, the count from the decoded pixels is 200, the panel line reads
//      `At the file's maximum value: 200 pixels (...%), likely saturated in the scan.`, the badge names the file's maximum, the Clipping overlay paints exactly those
//      200 pixels in the saturation colour whatever Min / Max are (the hatching leaves every other one of a 4-pixel diagonal period);
//   2. an 8-bit PNG export (image/png, uchar): IR-3's `Saturation cannot be assessed: ...`, nothing counted or painted, no line; a lossy JPEG: the same;
//   3. a 16-bit TIFF that STATES its value (SMaxSampleValue 65,535): `Detector saturation: ...` as before;
//   4. 8-bit RAW instrument data (an instrument mime type) counts at 255; a float image has no file maximum.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { sharpNative } from '../src/main/display/nativeRead'
import { readTiffInfoFromBuffer } from '../src/main/import/tiffReader'
import { nominalMaxFor } from '../src/main/import/pixelFormatSniff'
import { applyClippingOverlay, countAtOrAbove, OVERLAY_COLOURS, saturationBadge } from '../src/shared/displayHistogram'
import { disclosureLines } from '../src/shared/displayModel'
import { saturationPaintValue, scanSaturation, scanSaturationOfRow } from '../src/shared/sourceKind'
import { tiff16 } from './helpers/syntheticImages'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const W = 100
const H = 80
const N = W * H

interface Row {
  mime_type: string
  original_filename: string
  pixel_format: 'uchar' | 'ushort' | 'float' | null
  nominal_max: number | null
  saturation_value: number | null
}
// the facts prepareOriginal stores for a TIFF
function tiffRow(buffer: Buffer, name: string): Row {
  const info = readTiffInfoFromBuffer(buffer)
  const format = info.bitsPerSample === 16 ? 'ushort' : info.bitsPerSample === 8 ? 'uchar' : null
  const stated = info.sMaxSampleValue
  return { mime_type: 'image/tiff', original_filename: name, pixel_format: format, nominal_max: nominalMaxFor(format), saturation_value: typeof stated === 'number' && stated > 0 ? stated : null }
}
function lineFor(row: Row, count: number, stated: boolean, value: number): string[] {
  const stats = { dataMin: 0, dataMax: 65535, histLo: 0, histHi: 65535, histBins: new Array(1024).fill(0), nPixels: N, nAtSaturation: count }
  return disclosureLines({ pixelFormat: 'ushort', min: 100, max: 4000, gamma: 1, inverted: false, nominalMax: row.nominal_max, saturationValue: value, saturationStated: stated }, stats)
}

async function run(): Promise<void> {
  // ---------- 1. 16-bit TIFF, no saturation tag, 200 pixels at 65,535
  const px = new Uint16Array(N)
  for (let i = 0; i < N; i++) px[i] = 500 + ((i * 37) % 3000)
  const hot: number[] = []
  for (let i = 0; i < 200; i++) hot.push(1000 + i * 13)
  for (const i of hot) px[i] = 65535
  const buf = tiff16(W, H, px, null)
  const row = tiffRow(buf, 'blot.tif')
  check(row.pixel_format === 'ushort' && row.nominal_max === 65535 && row.saturation_value === null, `the TIFF's facts: ushort, nominal_max 65,535, no stated value (${row.pixel_format}, ${row.nominal_max}, ${row.saturation_value})`)
  const scan = scanSaturationOfRow(row)
  check(scan.kind === 'fileMax' && scan.value === 65535, `no stated value: pixels at the file's maximum value count (${JSON.stringify(scan)})`)
  // decoded the way the app decodes the picture it displays (sharpNative, the working picture of an image this small is the original)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-scan-sat-'))
  const file = path.join(dir, 'blot.tif')
  fs.writeFileSync(file, buf)
  const decoded = await sharpNative(file, 0, 'ushort')
  fs.rmSync(dir, { recursive: true, force: true })
  const data = decoded.data as Uint16Array
  check(decoded.channels === 1 && data.length === N && data instanceof Uint16Array, `the decoded picture is the file's ${N} grey 16-bit pixels (${decoded.channels} channel(s), ${data.length})`)
  const count = countAtOrAbove(data, 1, 65535)
  check(count === 200, `the count from the decoded pixels is 200 (${count})`)
  const lines = lineFor(row, count, false, 65535)
  const expected = "At the file's maximum value: 200 pixels (2.500%), likely saturated in the scan."
  check(lines.includes(expected), `the display panel line: "${expected}" (${lines.join(' / ')})`)
  check(!lines.some((l) => l.startsWith('Detector saturation')), 'no `Detector saturation` line without a stated value')
  const small = lineFor(row, 214, false, 65535)
  check(small.some((l) => /^At the file's maximum value: 214 pixels \(2\.675%\), likely saturated in the scan\.$/.test(l)), `214 pixels reads in the same words (${small.find((l) => l.startsWith('At')) ?? 'none'})`)
  const badge = saturationBadge(count, true)
  check(badge !== null && badge.text === "200 pixels at the file's maximum" && /likely saturated in the scan/.test(badge.tooltip), `the badge names the file's maximum (${badge?.text})`)
  // the overlay: magenta at exactly those pixels, independent of Min / Max (Max far above the data, and Max below it)
  for (const max of [65535 * 2, 3000]) {
    const rgba = new Uint8ClampedArray(N * 4)
    applyClippingOverlay(data, 1, W, { min: -1, max }, saturationPaintValue(scan), rgba)
    let magenta = 0
    let wrong = 0
    for (let p = 0; p < N; p++) {
      const isMag = rgba[p * 4] === OVERLAY_COLOURS.saturated[0] && rgba[p * 4 + 1] === OVERLAY_COLOURS.saturated[1] && rgba[p * 4 + 2] === OVERLAY_COLOURS.saturated[2]
      if (isMag) {
        magenta++
        if (data[p] !== 65535) wrong++
      }
    }
    let hatchedOn = 0
    for (let p = 0; p < N; p++) if (data[p] === 65535 && (((p % W) + Math.floor(p / W)) & 3) < 2) hatchedOn++
    check(magenta === hatchedOn && wrong === 0, `Max ${max}: the overlay paints the saturation colour on the file-maximum pixels only (${magenta} painted, ${hatchedOn} expected on the hatching, ${wrong} wrong)`)
  }

  // ---------- 2. 8-bit PNG export and a lossy JPEG: cannot be assessed, never counted or painted
  const png = await sharp(Buffer.alloc(N, 255), { raw: { width: W, height: H, channels: 1 } }).png().toBuffer()
  const pngMeta = await sharp(png).metadata()
  const pngRow: Row = { mime_type: 'image/png', original_filename: 'export.png', pixel_format: pngMeta.depth === 'uchar' ? 'uchar' : null, nominal_max: 255, saturation_value: null }
  const pngScan = scanSaturationOfRow(pngRow)
  check(pngScan.kind === 'cannot' && pngScan.text === 'Saturation cannot be assessed: the source is an 8-bit export.', `an 8-bit PNG export: "${pngScan.kind === 'cannot' ? pngScan.text : pngScan.kind}"`)
  check(saturationPaintValue(pngScan) === null, 'nothing is painted as saturated (every pixel is 255 in it)')
  const jpgScan = scanSaturationOfRow({ ...pngRow, mime_type: 'image/jpeg', original_filename: 'photo.jpg' })
  check(jpgScan.kind === 'cannot' && saturationPaintValue(jpgScan) === null, `a JPEG: cannot be assessed, never painted (${jpgScan.kind === 'cannot' ? jpgScan.text : jpgScan.kind})`)

  // ---------- 3. a stated value keeps `Detector saturation`
  const statedBuf = tiff16(W, H, px, 65535)
  const statedRow = tiffRow(statedBuf, 'stated.tif')
  const statedScan = scanSaturationOfRow(statedRow)
  check(statedScan.kind === 'stated' && statedScan.value === 65535, `a TIFF stating SMaxSampleValue: the stated value (${JSON.stringify(statedScan)})`)
  const statedLines = lineFor(statedRow, 200, true, 65535)
  check(statedLines.includes('Detector saturation: 200 pixels (2.500%) at 65,535.'), `it keeps "Detector saturation: 200 pixels (2.500%) at 65,535." (${statedLines.join(' / ')})`)
  check(saturationBadge(200)?.text === '200 saturated pixels', 'and its badge is unchanged')

  // ---------- 4. 8-bit RAW instrument data counts at 255; float has no file maximum; a 12-bit maximum stated by a format is used
  const raw8 = scanSaturation({ mimeType: 'application/x-biorad-scn', originalFileName: 'gel.scn', pixelFormat: 'uchar', hasAcquisition: false, nominalMax: 255, saturationValue: null })
  check(raw8.kind === 'fileMax' && raw8.value === 255, `8-bit RAW instrument data: the file's maximum 255 (${JSON.stringify(raw8)})`)
  const twelve = scanSaturation({ mimeType: 'application/x-instrument', originalFileName: 'x.raw', pixelFormat: 'ushort', hasAcquisition: true, nominalMax: 4095, saturationValue: null })
  check(twelve.kind === 'fileMax' && twelve.value === 4095, `12-bit data in 16-bit files when the file says 12-bit: 4,095 (${JSON.stringify(twelve)})`)
  const float = scanSaturation({ mimeType: 'image/tiff', originalFileName: 'f.tif', pixelFormat: 'float', hasAcquisition: false, nominalMax: null, saturationValue: null })
  check(float.kind === 'none' && saturationPaintValue(float) === null, `float: no file maximum (${float.kind})`)
}

void run()
  .catch((error: unknown) => {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  })
  .then(() => {
    console.log(log.join('\n'))
    console.log(failures === 0 ? 'verify-scan-saturation: all checks passed' : `verify-scan-saturation: ${failures} FAILED`)
    process.exit(failures === 0 ? 0 : 1)
  })
