// Prompt 133 step 0 - deterministic synthetic test images shared by the golden-output capture (taken from the OLD display pipeline) and the display-engine /
// migration tests that compare against it: an 8-bit RGB picture, an 8-bit greyscale picture, a 16-bit blot-like greyscale (dim signal on a low background) and a
// float32 TIFF. No randomness except a fixed-seed generator, so the files are byte-identical on every run.
import sharp from 'sharp'
import { png16 } from './syntheticImages'
import { encodeFloat32Tiff } from '../../src/main/import/tiffReader'

export function seeded(seed: number): () => number {
  let a = seed
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export interface GoldenImage {
  key: 'u8rgb' | 'u8grey' | 'u16' | 'f32'
  fileName: string
  mimeType: 'image/png' | 'image/tiff'
  width: number
  height: number
  bytes: Buffer
}

export async function buildGoldenImages(): Promise<GoldenImage[]> {
  const rand = seeded(133)
  const out: GoldenImage[] = []

  const W1 = 200
  const H1 = 150
  const rgb = Buffer.alloc(W1 * H1 * 3)
  for (let y = 0; y < H1; y++) {
    for (let x = 0; x < W1; x++) {
      const o = (y * W1 + x) * 3
      rgb[o] = Math.min(255, Math.round((x / W1) * 230 + rand() * 25))
      rgb[o + 1] = Math.min(255, Math.round((y / H1) * 200 + rand() * 40 + (x % 17 === 0 ? 15 : 0)))
      rgb[o + 2] = Math.min(255, Math.round(((x + y) / (W1 + H1)) * 255))
    }
  }
  out.push({ key: 'u8rgb', fileName: 'golden_rgb.png', mimeType: 'image/png', width: W1, height: H1, bytes: await sharp(rgb, { raw: { width: W1, height: H1, channels: 3 } }).png().toBuffer() })

  const W2 = 160
  const H2 = 120
  const grey = Buffer.alloc(W2 * H2)
  for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) grey[y * W2 + x] = Math.min(255, Math.round(20 + (x / W2) * 180 + Math.sin(y / 5) * 25 + rand() * 12))
  out.push({ key: 'u8grey', fileName: 'golden_grey.png', mimeType: 'image/png', width: W2, height: H2, bytes: await sharp(grey, { raw: { width: W2, height: H2, channels: 1 } }).toColourspace('b-w').png().toBuffer() })

  const W3 = 256
  const H3 = 128
  const u16 = new Uint16Array(W3 * H3)
  for (let y = 0; y < H3; y++) {
    for (let x = 0; x < W3; x++) {
      const band = (y > 40 && y < 60 && x > 40 && x < 120 ? 2400 : 0) + (y > 80 && y < 100 && x > 130 && x < 220 ? 1200 : 0)
      u16[y * W3 + x] = Math.min(65535, Math.round(300 + (x / W3) * 3000 + band * (0.6 + 0.4 * Math.sin(x / 9)) + rand() * 60))
    }
  }
  out.push({ key: 'u16', fileName: 'golden_blot16.png', mimeType: 'image/png', width: W3, height: H3, bytes: png16(W3, H3, u16) })

  const W4 = 200
  const H4 = 120
  const f32 = new Float32Array(W4 * H4)
  for (let y = 0; y < H4; y++) for (let x = 0; x < W4; x++) f32[y * W4 + x] = (x / W4) * 2400 + ((x + y) % 7 === 0 ? 600 : 0) + (y > 30 && y < 50 && x > 50 && x < 150 ? 900 : 0) + rand() * 20
  out.push({ key: 'f32', fileName: 'golden_float.tif', mimeType: 'image/tiff', width: W4, height: H4, bytes: encodeFloat32Tiff(f32, W4, H4, { x: 99.206, y: 100, unit: 3 }) })
  return out
}

// the old-model settings the goldens cover (gamma = 1 throughout: only those convert EXACTLY, AN-75)
export interface LegacySetting {
  name: string
  contrast: number
  brightness: number
  inverted: 0 | 1
}
export const GOLDEN_SETTINGS: LegacySetting[] = [
  { name: 'neutral', contrast: 1, brightness: 1, inverted: 0 },
  { name: 'c1.5', contrast: 1.5, brightness: 1, inverted: 0 },
  { name: 'c2-b0.8', contrast: 2, brightness: 0.8, inverted: 0 },
  { name: 'c0.7-b1.3', contrast: 0.7, brightness: 1.3, inverted: 0 },
  { name: 'c3-b1.2-inv', contrast: 3, brightness: 1.2, inverted: 1 },
  { name: 'neutral-inv', contrast: 1, brightness: 1, inverted: 1 }
]
// the crop used for the export goldens (fractions of the image) - a rectangle, axis-aligned, covering most of it
export function goldenCrop(width: number, height: number): { x: number; y: number; width: number; height: number; rotationDeg: number } {
  return { x: Math.round(width * 0.08), y: Math.round(height * 0.1), width: Math.round(width * 0.7), height: Math.round(height * 0.7), rotationDeg: 0 }
}
