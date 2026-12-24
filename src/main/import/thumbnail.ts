import sharp from 'sharp'
import { isValidWindow, windowToUint8 } from '../../shared/floatWindow'
import { ensureDecodedForPath, readDecodedAll } from './decodedCache'
import { readTiffInfo } from './tiffReader'
import { nativePath } from '../storage/longPath'

// §8.2.1's fileNav:generateThumbnail contract (≤120×120, in-memory only, not written to disk) —
// reused here for the duplicate-resolution modal's thumbnails ahead of the file navigator itself
// (deferred to a follow-up prompt) being built.
// §8.2.5.3: a float TIFF is decoded by the app's own reader and shown through its default window; libvips would colour-convert and rescale it
// into a near-black picture. A float layout the reader cannot decode falls through to the old path (a thumbnail is only a picture, never data).
async function floatThumbnail(filePath: string): Promise<Buffer | null> {
  try {
    if (!/\.tiff?$/i.test(filePath)) return null
    const info = readTiffInfo(filePath)
    if (info.pixelFormat !== 'float' || !info.decodeSupport.ok) return null
    const entry = await ensureDecodedForPath(filePath)
    // the same picture the import will show: the FULL DATA RANGE (R3), linear
    const window = isValidWindow(entry.sidecar.min, entry.sidecar.max) ? { min: entry.sidecar.min, max: entry.sidecar.max } : { min: entry.sidecar.min, max: entry.sidecar.min + 1 }
    const bytes = windowToUint8(await readDecodedAll(entry), window.min, window.max)
    return await sharp(bytes, { raw: { width: entry.sidecar.w, height: entry.sidecar.h, channels: 1 } })
      .resize(120, 120, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 80 })
      .toBuffer()
  } catch {
    return null
  }
}

export async function generateThumbnailDataUrl(filePath: string): Promise<string> {
  const buffer =
    (await floatThumbnail(filePath)) ??
    (await sharp(nativePath(filePath))
      .resize(120, 120, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 80 })
      .toBuffer())
  return `data:image/jpeg;base64,${buffer.toString('base64')}`
}
