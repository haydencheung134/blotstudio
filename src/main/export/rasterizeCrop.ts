import { resolveOriginalPath } from '../storage/originalFiles'
import { ensureDecoded } from '../import/decodedCache'
import {
  decodeImageCachedWith,
  rasterizeCropWith,
  readRawWindowWith,
  type DecodedSource,
  type RasterizeAnnotation,
  type RasterizeResult,
  type RasterizeSourceImage,
  type RawWindowRead
} from './rasterizeCropCore'

// §6.1/§6.2 rasterization. Prompt 232 (spec 10D AI-19): the pipeline itself moved, unchanged, to rasterizeCropCore.ts, where the decoded-pixel cache is passed in.
// This module keeps every name and signature the app's callers use and passes the app's own `ensureDecoded` (it builds a missing library cache and touches a
// valid one, exactly as before). The read-only AI assistant server calls the core with its own reader instead, so both draw the same pixels.
// (The history of the design - one sharp raw-buffer clip + LUT pipeline for Copy as Image and Save as New Image alike - is in rasterizeCropCore.ts.)
export type { RasterizeAnnotation, RasterizeResult, RasterizeSourceImage, RawWindowRead }

// §8.3.4.2 - the original file of an image, keyed on its content_hash (storage/originalFiles.ts); re-exported for the callers that import it from here.
export { resolveOriginalPath }

// §6.1 decodeImageCached - scoped to one export / render operation (the caller passes a fresh Map), never persisted.
export async function decodeImageCached(projectRoot: string, sourceImageId: string, cache: Map<string, DecodedSource>, orientation: number, contentHash: string): Promise<DecodedSource> {
  return decodeImageCachedWith(ensureDecoded, projectRoot, sourceImageId, cache, orientation, contentHash)
}

// §8.9.1 - the raw, axis-aligned, native-bit-depth source-pixel window read under both export and quantification (no resample, no LUT).
export async function readRawWindow(
  projectRoot: string,
  image: {
    id: string
    content_hash: string
    orientation?: number
    mime_type?: string
    pixel_format?: string | null
    display_min?: number | null
    display_max?: number | null
  },
  bbox: { minX: number; maxX: number; minY: number; maxY: number },
  cache: Map<string, DecodedSource>,
  opts: { preserveDepth: boolean; keepNonFinite?: boolean; nativeColourspace?: boolean }
): Promise<RawWindowRead> {
  return readRawWindowWith(ensureDecoded, projectRoot, image, bbox, cache, opts)
}

// §6.2 — used only by Save as New Image. Preserves the source's native bit depth: a 16-bit TIFF
// crop produces a 16-bit TIFF, not an 8-bit PNG.
export async function rasterizeCropLossless(
  projectRoot: string,
  sourceImage: RasterizeSourceImage,
  annotation: RasterizeAnnotation,
  cache: Map<string, DecodedSource> = new Map()
): Promise<RasterizeResult> {
  return rasterizeCropWith(ensureDecoded, projectRoot, sourceImage, annotation, true, cache)
}

// Prompt 134 (R8) - Save as New Image, `Bake display (8-bit)`: the crop as the picture is SHOWN (native -> transfer -> 8-bit PNG), the same bytes Copy as Image produces.
export async function rasterizeCropBaked(
  projectRoot: string,
  sourceImage: RasterizeSourceImage,
  annotation: RasterizeAnnotation,
  cache: Map<string, DecodedSource> = new Map()
): Promise<RasterizeResult> {
  return rasterizeCropWith(ensureDecoded, projectRoot, sourceImage, annotation, false, cache)
}

// §6.1 equivalent — used only by Copy as Image. Always 8-bit, always PNG, per §6.1's own
// documented, accepted limitation (this is an 8-bit clipboard/embedding destination regardless of
// source precision).
export async function rasterizeCropToPngBuffer(
  projectRoot: string,
  sourceImage: RasterizeSourceImage,
  annotation: RasterizeAnnotation,
  cache: Map<string, DecodedSource> = new Map()
): Promise<Buffer> {
  const result = await rasterizeCropWith(ensureDecoded, projectRoot, sourceImage, annotation, false, cache)
  return result.buffer
}

// §10.0.2's `rasterizeCropToPNG(sourceImage, annotation, targetSize: 48)` — same 8-bit/no-16-bit-
// preservation path as rasterizeCropToPngBuffer above (an icon preview has no reason to need
// §6.2's lossless path), just resized down to fit a targetSize x targetSize box first.
export async function rasterizeCropThumbnailPngBuffer(
  projectRoot: string,
  sourceImage: RasterizeSourceImage,
  annotation: RasterizeAnnotation,
  targetSize: number,
  cache: Map<string, DecodedSource> = new Map()
): Promise<Buffer> {
  const result = await rasterizeCropWith(ensureDecoded, projectRoot, sourceImage, annotation, false, cache, targetSize)
  return result.buffer
}
