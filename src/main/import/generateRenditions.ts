import { noteCacheWrite, touchImage } from '../storage/cacheBudget'
import sharp from 'sharp'
import path from 'node:path'
import { derivedCacheRoot } from '../viewOnly'
import fs from 'node:fs/promises'
import { applyOrientation } from '../export/orientImage'
import { orientedSize } from '../../shared/imageOrientation'
import { renditionDirFor } from '../storage/originalFiles'
import { nativePath } from '../storage/longPath'

// §6B.6 (Prompt 133): a ushort / float original is never cast to 8 bits by libvips. The caller tone-maps it THROUGH the display transfer at native depth
// (displayEngine / displayModel) and passes the finished 8-bit picture; preview.jpg and display.jpg are made from it (display products, used for thumbnails
// and the navigator only). `greyscale16` = keep greyscale.png as the 16-bit PNG of the ORIGINAL data (ushort: no tone mapping); otherwise greyscale.png is made
// from the tone-mapped picture (float has no 16-bit form).
export interface ToneRenditionSource {
  rgba: Uint8ClampedArray // width * height * 4
  width: number
  height: number
  greyscale16: boolean
}

// SC-5 (Prompt 156): for a ushort / float image the plain `preview.jpg` / `display.jpg` / `greyscale.png` are NEVER read (every reader of them is the uchar path: `getRenditionDataUrl` and
// `readNative` call `ensureRenditionPath` only for an 8-bit image; a 16-bit / float image is shown through `ensureToneRendition` (the `t_*` folders), `ensureWorkingTiff` and the decoded
// cache), so import no longer writes them. Existing files are left for eviction / `Clear caches`. The dev scripts flip `writePlainForDeepImages` to measure the saving.
export const renditionPolicy = { writePlainForDeepImages: false }

export interface RenditionResult {
  pixelWidth: number
  pixelHeight: number
}

// §0.2 exact algorithm. originalPath must already be the copy under assets/originals/<imageId>.<ext>
// — the original bytes themselves are never touched here, only read from, per §0.1's fidelity
// guarantee (original file retained unmodified).
// §8.3.4.2: every rendition is written to a temporary name and only moved into place once all three
// exist, so a failure part-way leaves no half-set behind. `renditionsDir` defaults to the legacy
// assets/renditions/<imageId>/; a replaced (versioned) original passes its own hash-keyed directory.
export async function generateRenditions(
  originalPath: string,
  projectRoot: string,
  imageId: string,
  renditionsDirOverride?: string,
  tone?: ToneRenditionSource
): Promise<RenditionResult> {
  if (tone && !renditionPolicy.writePlainForDeepImages) return { pixelWidth: tone.width, pixelHeight: tone.height } // SC-5: the dimensions are all that is needed
  const openSource = (): sharp.Sharp =>
    tone ? sharp(Buffer.from(tone.rgba.buffer, tone.rgba.byteOffset, tone.rgba.byteLength), { raw: { width: tone.width, height: tone.height, channels: 4 } }).removeAlpha() : sharp(nativePath(originalPath))
  const meta = tone ? { width: tone.width, height: tone.height } : await sharp(nativePath(originalPath)).metadata()
  const width = meta.width
  const height = meta.height
  if (!width || !height) {
    throw new Error(`Could not read image dimensions for ${originalPath}`)
  }

  const renditionsDir = renditionsDirOverride ?? path.join(derivedCacheRoot(projectRoot), 'assets', 'renditions', imageId)
  await fs.mkdir(renditionsDir, { recursive: true })
  const stamp = `${process.pid}-${Date.now()}`
  const pending: Array<{ temp: string; final: string }> = []
  const target = (name: string): string => {
    const entry = { temp: path.join(renditionsDir, `${name}.${stamp}.tmp`), final: path.join(renditionsDir, name) }
    pending.push(entry)
    return entry.temp
  }

  try {
    // preview: longest edge capped at 1600px, aspect-preserved
    const previewScale = Math.min(1, 1600 / Math.max(width, height))
    await openSource()
      .resize(Math.round(width * previewScale), Math.round(height * previewScale))
      .jpeg({ quality: 85 })
      .toFile(nativePath(target('preview.jpg')))

    // display: longest edge capped at 800px
    const displayScale = Math.min(1, 800 / Math.max(width, height))
    await openSource()
      .resize(Math.round(width * displayScale), Math.round(height * displayScale))
      .jpeg({ quality: 85 })
      .toFile(nativePath(target('display.jpg')))

    // greyscale: full resolution, for MW/densitometry-adjacent visual reference
    await (tone && !tone.greyscale16 ? openSource() : sharp(nativePath(originalPath))).greyscale().png().toFile(nativePath(target('greyscale.png')))

    for (const entry of pending) await fs.rename(entry.temp, entry.final)
  } catch (error) {
    for (const entry of pending) await fs.rm(entry.temp, { force: true })
    throw error
  }

  return { pixelWidth: width, pixelHeight: height }
}

export type RenditionKind = 'preview' | 'display'
const RENDITION_LONGEST_EDGE: Record<RenditionKind, number> = { preview: 1600, display: 800 }

// §8.7.1 — renditions are derived data, keyed on (imageId, orientation) rather than imageId
// alone. Orientation 0 is the file written at import (`display.jpg` / `preview.jpg`, unchanged
// name, so every pre-v20 project is already valid); any other orientation lives beside it as
// `<kind>.o<orientation>.jpg` and is generated lazily from the untouched original the first time
// it is needed. Because the cache key includes the orientation, undo/redo of an orientation
// change simply selects the other file — nothing is invalidated or regenerated.
export async function ensureRenditionPath(
  projectRoot: string,
  imageId: string,
  originalPath: string,
  kind: RenditionKind,
  orientation: number
): Promise<string> {
  // §8.3.4.2 — the directory is keyed on the original's content hash (see originalFiles.ts), so a
  // replacement, an undo or a redo selects the right set without anything being invalidated.
  const renditionsDir = renditionDirFor(projectRoot, imageId, originalPath)
  if (orientation === 0) {
    const base = path.join(renditionsDir, `${kind}.jpg`)
    try {
      await fs.access(base)
      touchImage(projectRoot, imageId)
    } catch {
      // never generated (or deleted by hand, or evicted by the cache budget): regenerate lazily from the original
      await generateRenditions(originalPath, projectRoot, imageId, renditionsDir)
      noteCacheWrite(projectRoot, imageId)
    }
    return base
  }
  const target = path.join(renditionsDir, `${kind}.o${orientation}.jpg`)
  try {
    await fs.access(target)
    return target
  } catch {
    // not generated yet
  }
  const meta = await sharp(nativePath(originalPath)).metadata()
  if (!meta.width || !meta.height) throw new Error(`Could not read image dimensions for ${originalPath}`)
  const oriented = orientedSize(meta.width, meta.height, orientation)
  const scale = Math.min(1, RENDITION_LONGEST_EDGE[kind] / Math.max(oriented.width, oriented.height))
  await fs.mkdir(renditionsDir, { recursive: true })
  const temp = `${target}.${process.pid}.tmp`
  await applyOrientation(sharp(nativePath(originalPath)), orientation)
    .resize(Math.round(oriented.width * scale), Math.round(oriented.height * scale))
    .jpeg({ quality: 85 })
    .toFile(nativePath(temp))
  await fs.rename(temp, target)
  return target
}
