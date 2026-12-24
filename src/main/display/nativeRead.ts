// Prompt 232 (spec 10D AI-19) - the READ-ONLY half of the display engine, split out of displayEngine.ts unchanged (displayEngine imports and re-exports every
// name): the sample format of an image, the native-depth sharp read and the two area averages. No rendition, no cache, no file written, no touchImage, so a
// read-only reader (the AI assistant server) can draw through the app's own code.
import sharp from 'sharp'
import { applyOrientation } from '../export/orientImage'
import { isPixelFormat, type PixelFormat } from '../../shared/floatWindow'
import { isFloatRow } from '../import/floatRenditions'
import { readPixelFormatSync } from '../import/pixelFormatSniff'
import type { DisplayImageRow, NativeImage } from './displayEngine'
import { nativePath } from '../storage/longPath'

// The sample format an image is displayed in: float from the row (or the TIFF header for a legacy NULL), otherwise the recorded / sniffed depth.
export async function resolveFormat(row: DisplayImageRow, originalPath: string): Promise<PixelFormat> {
  if (isFloatRow(row, originalPath)) return 'float'
  if (isPixelFormat(row.pixel_format) && row.pixel_format !== 'float') return row.pixel_format
  const sniffed = readPixelFormatSync(originalPath)
  if (sniffed === 'uchar' || sniffed === 'ushort') return sniffed
  const depth = (await sharp(nativePath(originalPath), { limitInputPixels: false }).metadata()).depth
  return depth === 'ushort' ? 'ushort' : 'uchar'
}

export function alignedU16(buffer: Buffer): Uint16Array {
  return new Uint16Array(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.length))
}

export async function isGrey(file: string): Promise<boolean> {
  const meta = await sharp(nativePath(file), { limitInputPixels: false }).metadata()
  return (meta.channels ?? 3) <= 2 || ['b-w', 'bw', 'grey16'].includes(String(meta.space))
}

// uchar / ushort pixels of a file at native depth, oriented, ONE channel (grey) or THREE (colour); alpha is dropped.
export async function sharpNative(file: string, orientation: number, depth: 'uchar' | 'ushort'): Promise<NativeImage> {
  const grey = await isGrey(file)
  const space = depth === 'ushort' ? (grey ? 'grey16' : 'rgb16') : grey ? 'b-w' : 'srgb'
  const { data, info } = await applyOrientation(sharp(nativePath(file), { limitInputPixels: false }), orientation)
    .removeAlpha()
    .toColourspace(space)
    .raw({ depth })
    .toBuffer({ resolveWithObject: true })
  const channels = info.channels === 1 ? 1 : 3
  return { format: depth, width: info.width, height: info.height, channels, data: depth === 'ushort' ? alignedU16(data) : new Uint8Array(data) }
}

// ---- ushort working rendition: a 16-bit TIFF, longest edge <= 1600, AREA AVERAGED in JS (the installed sharp 0.33 has no 'linear' resize kernel; 'nearest' aliases
// bands and 'lanczos3' rings at band edges, so the box average is done here, in 32-bit sums, and written back as 16 bits).
export function areaAverageU16(data: Uint8Array | Uint16Array, width: number, height: number, channels: 1 | 3, targetWidth: number, targetHeight: number): Uint16Array {
  const out = new Uint16Array(targetWidth * targetHeight * channels)
  for (let ty = 0; ty < targetHeight; ty++) {
    const y0 = Math.floor((ty * height) / targetHeight)
    const y1 = Math.max(y0 + 1, Math.floor(((ty + 1) * height) / targetHeight))
    for (let tx = 0; tx < targetWidth; tx++) {
      const x0 = Math.floor((tx * width) / targetWidth)
      const x1 = Math.max(x0 + 1, Math.floor(((tx + 1) * width) / targetWidth))
      const count = (y1 - y0) * (x1 - x0)
      for (let c = 0; c < channels; c++) {
        let sum = 0
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) sum += data[(y * width + x) * channels + c]
        out[(ty * targetWidth + tx) * channels + c] = Math.round(sum / count)
      }
    }
  }
  return out
}

// ---- float working rendition: an area-averaged Float32 file (non-finite samples are skipped; a block with none stays NaN)
export function areaAverageFloat(data: Float32Array, width: number, height: number, targetWidth: number, targetHeight: number): Float32Array {
  const out = new Float32Array(targetWidth * targetHeight)
  for (let ty = 0; ty < targetHeight; ty++) {
    const y0 = Math.floor((ty * height) / targetHeight)
    const y1 = Math.max(y0 + 1, Math.floor(((ty + 1) * height) / targetHeight))
    for (let tx = 0; tx < targetWidth; tx++) {
      const x0 = Math.floor((tx * width) / targetWidth)
      const x1 = Math.max(x0 + 1, Math.floor(((tx + 1) * width) / targetWidth))
      let sum = 0
      let count = 0
      for (let y = y0; y < y1; y++) {
        const base = y * width
        for (let x = x0; x < x1; x++) {
          const v = data[base + x]
          if (Number.isFinite(v)) {
            sum += v
            count++
          }
        }
      }
      out[ty * targetWidth + tx] = count === 0 ? NaN : sum / count
    }
  }
  return out
}
