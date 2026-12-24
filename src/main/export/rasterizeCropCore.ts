import sharp from 'sharp'
import { resolveOriginalPath } from '../storage/originalFiles'
import { buildDisplayLUT, lookup, type DisplayParams } from '../../shared/displayModel'
import { polygonCornersFor } from '../../shared/cropGeometry'
import { orientedRectToSource, orientedSize } from '../../shared/imageOrientation'
import { applyOrientation } from './orientImage'
import { isFloatRow } from '../import/floatRenditions'
import { readDecodedWindow, type DecodedEntry } from '../import/decodedRead'
import { identifyInstrumentFormat } from '../import/formats/registry'
import { encodeFloat32Tiff } from '../import/tiffReader'
import { decodeOrientation } from '../../shared/imageOrientation'
import { effectiveWindow, orientFloat, type DisplayWindow } from '../../shared/floatWindow'
import type { AnnotationGeometry, AnnotationTool, Point } from '../../shared/annotationTypes'
import { nativePath } from '../storage/longPath'

// Prompt 232 (spec 10D AI-19): the body of rasterizeCrop.ts, moved here unchanged except that the decoded-pixel cache is PASSED IN (`ensureDecoded`): rasterizeCrop.ts
// passes the app's ensureDecoded (builds / touches the library's cache, exactly as before); the read-only AI assistant server passes its own reader (a valid library
// sidecar read without touching it, a missing one decoded into a temp folder). Nothing else differs, so both draw the same pixels.
export type EnsureDecoded = (projectRoot: string, imageId: string, contentHash: string, originalPath: string) => Promise<DecodedEntry>

// §6.1/§6.2 rasterization. Both paths in the spec build on the same visible-region corner/bbox
// math and the same LUT (§6.3); the split is bit-depth handling. §6.2 (Save as New Image) is
// unambiguous: sharp, raw pixel buffers, native bit depth preserved. §6.1 as literally described
// ("Canvas-based... ctx.getImageData()/putImageData()") assumes a DOM Canvas 2D context, which
// does not exist in Electron's main process (no `canvas` npm package is installed here either).
// Copy as Image (§8.3.6) also needs to write the OS clipboard, which — with contextIsolation on,
// as this app already has it — has to happen through a preload-exposed bridge into main anyway.
// Rather than decoding into the renderer's real Canvas (which would additionally fail outright
// for TIFF sources, since Chromium's <img>/canvas cannot decode TIFF at all) and bouncing a
// bitmap across the IPC boundary just to draw it, this reuses §6.2's exact sharp raw-buffer
// clip+LUT pipeline for the 8-bit path too — same polygon-clip/LUT semantics, same output pixels,
// just always downsampled to 8-bit-per-channel and always PNG, matching §6.1's own documented,
// accepted limitation. See BUILD_LOG.md-equivalent report for this session: flagged as a
// deliberate implementation-location judgment call, not a silent deviation.

export interface RasterizeSourceImage {
  id: string
  mime_type: string
  // §8.3.4.2 — decides which original file (legacy or a replacement's versioned one) is decoded.
  content_hash: string
  // §6B.7 (Prompt 133): the numbers the crop is shown through - already RESOLVED by the caller (imageRepository.resolveDisplayParams; NULL display_min / max mean
  // "full data range", which needs the statistics). The rev-231 gamma / contrast / brightness fields are gone from every export path.
  display: DisplayParams
  // §8.7.1 — omitted = 0 (unoriented). Every decode below applies it.
  orientation?: number
  // §8.2.5.3 (rev 234) — float images: decided from pixel_format (or the TIFF header when NULL). display_min / display_max are the stored numbers (only the
  // float quantification invert reference still reads display_max until Prompt 134).
  pixel_format?: string | null
  display_min?: number | null
  display_max?: number | null
}

export interface RasterizeAnnotation {
  tool: AnnotationTool
  geometry_json: string
}

export interface RasterizeResult {
  buffer: Buffer
  format: 'tiff' | 'png'
  pixelWidth: number
  pixelHeight: number
  // §6B.7 / R8 (Prompt 133): the four numbers the crop was shown through. A Save-as-New-Image keeps RAW values and gives the new image these same numbers.
  display: DisplayParams
}

export interface DecodedSource {
  path: string
  depth: string
  // greyscale source (1 or 2 channels / grey colour space): its 16-bit pixels need the explicit grey16 colourspace (see readRawWindow's `nativeColourspace`)
  grey: boolean
  // ORIENTED dimensions (§8.7.1) — what every coordinate in the caller's space refers to.
  width: number
  height: number
  // The stored file's own dimensions, needed to map an oriented window back into file space.
  sourceWidth: number
  sourceHeight: number
  orientation: number
}

// §6.1 decodeImageCached — scoped to one export/render operation's lifetime only (caller passes
// a fresh Map per operation), never persisted. Caches the resolved path + sharp metadata probe
// (not a fully-decoded pixel buffer — each crop still needs its own `extract()` region), so a
// figure with several crops from one source image (§10.9, future) doesn't repeat the directory
// read/metadata probe per crop. This prompt's own callers (Save as New Image, Copy as Image) each
// rasterize exactly one crop, so the cache is a no-op in practice here, but exists as the same
// reusable primitive the spec describes for later multi-crop export.
export async function decodeImageCachedWith(
  ensureDecoded: EnsureDecoded,
  projectRoot: string,
  sourceImageId: string,
  cache: Map<string, DecodedSource>,
  orientation: number,
  contentHash: string
): Promise<DecodedSource> {
  // Keyed on (image, content, orientation), never the image alone (§8.7.1, §8.3.4.2).
  const cacheKey = `${sourceImageId}:${contentHash}:${orientation}`
  const cached = cache.get(cacheKey)
  if (cached) return cached
  const filePath = await resolveOriginalPath(projectRoot, sourceImageId, contentHash)
  // An original of a registered INSTRUMENT format that libvips cannot open (a Typhoon .img, a Bio-Rad .1sc) is read through its decoded float cache: its size comes from the cache.
  // (Found by Prompt 137's import test: a crop / Copy as Image / quantification region of such an image failed here before.)
  let meta: { width?: number; height?: number; depth?: string; channels?: number; space?: string }
  if (identifyInstrumentFormat(filePath) !== null) {
    try {
      meta = await sharp(nativePath(filePath)).metadata()
    } catch {
      const entry = await ensureDecoded(projectRoot, sourceImageId, contentHash, filePath)
      meta = { width: entry.sidecar.w, height: entry.sidecar.h, depth: 'float', channels: 1, space: 'b-w' }
    }
  } else {
    meta = await sharp(nativePath(filePath)).metadata()
  }
  const sourceWidth = meta.width ?? 0
  const sourceHeight = meta.height ?? 0
  const oriented = orientedSize(sourceWidth, sourceHeight, orientation)
  const decoded: DecodedSource = {
    path: filePath,
    depth: meta.depth ?? 'uchar',
    grey: (meta.channels ?? 3) <= 2 || ['b-w', 'bw', 'grey16'].includes(String(meta.space)),
    width: oriented.width,
    height: oriented.height,
    sourceWidth,
    sourceHeight,
    orientation
  }
  cache.set(cacheKey, decoded)
  return decoded
}

interface CropBbox {
  minX: number
  maxX: number
  minY: number
  maxY: number
  corners: Point[]
}

function computeCropBbox(annotation: RasterizeAnnotation): CropBbox {
  const geometry = JSON.parse(annotation.geometry_json) as AnnotationGeometry
  const corners = polygonCornersFor(annotation.tool, geometry)
  const xs = corners.map((p) => p.x)
  const ys = corners.map((p) => p.y)
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys), corners }
}

// Bilinear-sample one channel from a raw pixel buffer, edge-clamped.
function sampleBilinear(
  src: Uint8Array | Uint16Array | Float32Array,
  srcWidth: number,
  srcHeight: number,
  channels: number,
  channel: number,
  fx: number,
  fy: number
): number {
  const x0 = Math.floor(fx)
  const y0 = Math.floor(fy)
  const tx = fx - x0
  const ty = fy - y0
  const cx0 = x0 < 0 ? 0 : x0 >= srcWidth ? srcWidth - 1 : x0
  const cy0 = y0 < 0 ? 0 : y0 >= srcHeight ? srcHeight - 1 : y0
  const cx1 = x0 + 1 < 0 ? 0 : x0 + 1 >= srcWidth ? srcWidth - 1 : x0 + 1
  const cy1 = y0 + 1 < 0 ? 0 : y0 + 1 >= srcHeight ? srcHeight - 1 : y0 + 1
  const p00 = src[(cy0 * srcWidth + cx0) * channels + channel]
  const p10 = src[(cy0 * srcWidth + cx1) * channels + channel]
  const p01 = src[(cy1 * srcWidth + cx0) * channels + channel]
  const p11 = src[(cy1 * srcWidth + cx1) * channels + channel]
  return p00 * (1 - tx) * (1 - ty) + p10 * tx * (1 - ty) + p01 * (1 - tx) * ty + p11 * tx * ty
}

// §8.9.1 — the raw, axis-aligned, native-bit-depth source-pixel window read that both export
// (rasterizeCropCore below, which goes on to resample + LUT it) and quantification
// (src/main/quantification/measure.ts, which must see NEITHER of those) sit on top of. Factored
// out so the two callers cannot drift apart on depth/clamp/byte-alignment handling. NO resample,
// NO LUT — purely decode + `sharp(...).extract(window).raw({depth})` at the source's own native
// depth, clamped to real image bounds.
export interface RawWindowRead {
  pixels: Uint8Array | Uint16Array | Float32Array
  left: number // resolved window origin, source-pixel space, clamped to image bounds
  top: number
  width: number // resolved window dimensions (sharp's own returned info.width/height)
  height: number
  channels: number
  depth: 'uchar' | 'ushort' | 'float'
  // 255 / 65535 for integer data. For a FLOAT image it is the effective WHITE POINT (display_max) in raw units: invert is relative to it
  // (§8.2.5.3 - "white - v"), and it is the only place a 0-1 scale is needed.
  maxValue: number
  // float images only: the window the picture is shown through.
  window?: DisplayWindow
}

export async function readRawWindowWith(
  ensureDecoded: EnsureDecoded,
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
  // `nativeColourspace` (Prompt 133 for display / export / Save-as-New-Image, Prompt 141 for quantification): read a 16-bit source through the explicit grey16 / rgb16 colourspace.
  // Without it sharp (0.33) returns a 16-bit grey image as THREE channels of 8-bit-scaled values. It changes nothing for 8-bit sources (and is ignored for float).
  opts: { preserveDepth: boolean; keepNonFinite?: boolean; nativeColourspace?: boolean }
): Promise<RawWindowRead> {
  const decoded = await decodeImageCachedWith(ensureDecoded, projectRoot, image.id, cache, image.orientation ?? 0, image.content_hash)
  const floatRow = {
    id: image.id,
    mime_type: image.mime_type ?? 'image/tiff',
    content_hash: image.content_hash,
    pixel_format: image.pixel_format ?? null,
    display_min: image.display_min ?? null,
    display_max: image.display_max ?? null
  }
  const isFloat = isFloatRow(floatRow, decoded.path) && (image.mime_type === undefined || image.mime_type === 'image/tiff' || image.pixel_format === 'float') // a registered instrument format (Prompt 131) stores its own mime type but is float all the same
  const extractDepth: 'uchar' | 'ushort' = opts.preserveDepth && decoded.depth === 'ushort' ? 'ushort' : 'uchar'

  // Extract only the crop's axis-aligned bounding box from the source (clamped to image bounds so
  // a slightly-out-of-bounds rotated corner can't make sharp throw).
  const srcW = decoded.width || bbox.maxX
  const srcH = decoded.height || bbox.maxY
  const winLeft = Math.max(0, Math.floor(bbox.minX))
  const winTop = Math.max(0, Math.floor(bbox.minY))
  const winWidth = Math.max(1, Math.min(Math.ceil(bbox.maxX), srcW) - winLeft)
  const winHeight = Math.max(1, Math.min(Math.ceil(bbox.maxY), srcH) - winTop)

  // §8.7.1 — the window above is in ORIENTED space. Map it back to the stored file, cut that
  // window out of the file (cheap — never decode-and-orient the whole image), then orient just the
  // window. Equivalent to orienting first and extracting after (scripts/verify-image-orientation.ts).
  const sourceWindow =
    decoded.orientation === 0
      ? { left: winLeft, top: winTop, width: winWidth, height: winHeight }
      : orientedRectToSource(decoded.orientation, decoded.sourceWidth, decoded.sourceHeight, {
          left: winLeft,
          top: winTop,
          width: winWidth,
          height: winHeight
        })
  if (isFloat) {
    // §8.2.5.3 - true float values from the decoded-pixel cache (libvips would colour-convert and rescale them). Only the rows the window needs
    // are read; the window is then oriented in plain JS (the same mirror-then-rotate algebra as the sharp path).
    const entry = await ensureDecoded(projectRoot, floatRow.id, floatRow.content_hash, decoded.path)
    const window = effectiveWindow(floatRow, entry.sidecar)
    const stored = await readDecodedWindow(entry, sourceWindow.left, sourceWindow.top, sourceWindow.width, sourceWindow.height)
    // Prompt 133 keeps NaN / Inf in the decoded cache; quantification has always seen them as 0 (and must keep doing so: its numbers may not change)
    if (!opts.keepNonFinite) for (let i = 0; i < stored.length; i++) if (!Number.isFinite(stored[i])) stored[i] = 0
    const { mirror, quarterTurns } = decodeOrientation(decoded.orientation)
    const oriented = orientFloat(stored, sourceWindow.width, sourceWindow.height, mirror, quarterTurns)
    return {
      pixels: oriented.data,
      left: winLeft,
      top: winTop,
      width: oriented.width,
      height: oriented.height,
      channels: 1,
      depth: 'float',
      maxValue: window.max,
      window
    }
  }
  let pipeline = applyOrientation(sharp(nativePath(decoded.path)).extract(sourceWindow), decoded.orientation)
  if (opts.nativeColourspace && extractDepth === 'ushort') pipeline = pipeline.removeAlpha().toColourspace(decoded.grey ? 'grey16' : 'rgb16')
  const { data, info } = await pipeline.raw({ depth: extractDepth }).toBuffer({ resolveWithObject: true })

  const maxValue: 255 | 65535 = extractDepth === 'ushort' ? 65535 : 255

  // Uint16Array requires 2-byte-aligned memory; sharp's returned Buffer may come from Node's
  // internal pool with an arbitrary byteOffset, so copy into a fresh, aligned ArrayBuffer rather
  // than viewing `data`'s memory directly.
  const pixels: Uint8Array | Uint16Array =
    extractDepth === 'ushort' ? new Uint16Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.length)) : data

  return {
    pixels,
    left: winLeft,
    top: winTop,
    width: info.width,
    height: info.height,
    channels: info.channels,
    depth: extractDepth,
    maxValue
  }
}

async function rasterizeCropCore(
  ensureDecoded: EnsureDecoded,
  projectRoot: string,
  sourceImage: RasterizeSourceImage,
  bbox: CropBbox,
  preserveDepth: boolean,
  cache: Map<string, DecodedSource>,
  // §10.0.2 — thumbnail-only: when set, the DESKEWED output is scaled down to fit within a
  // targetSize x targetSize box (uniform scale, aspect ratio preserved), so a 48px preview never
  // pays full-resolution per-pixel cost. Omitted (Copy as Image / Save as New Image) = full res.
  targetSize?: number
): Promise<RasterizeResult> {
  // §6.1/§6.2 — the output is the crop's OWN rectangle, deskewed: its own edges become the image
  // edges (no black corners), sampled along the crop's own (possibly rotated) axes. `bbox.corners`
  // are [topLeft, topRight, botRight, botLeft] in source-image pixel space.
  const [tl, tr, , bl] = bbox.corners
  const edgeU = { x: tr.x - tl.x, y: tr.y - tl.y } // full crop-width vector
  const edgeV = { x: bl.x - tl.x, y: bl.y - tl.y } // full crop-height vector
  const cropW = Math.hypot(edgeU.x, edgeU.y)
  const cropH = Math.hypot(edgeV.x, edgeV.y)
  let outWidth = Math.max(1, Math.round(cropW))
  let outHeight = Math.max(1, Math.round(cropH))
  if (targetSize) {
    const scale = Math.min(1, targetSize / outWidth, targetSize / outHeight)
    outWidth = Math.max(1, Math.round(outWidth * scale))
    outHeight = Math.max(1, Math.round(outHeight * scale))
  }

  // Prompt 133 (§6B.7, P3): the source window is ALWAYS read at native depth (a 16-bit image is never reduced to 8 bits before the transfer); NaN / Inf of a float
  // image are kept (they render black).
  const raw = await readRawWindowWith(ensureDecoded, projectRoot, sourceImage, bbox, cache, { preserveDepth: true, keepNonFinite: true, nativeColourspace: true })
  const display = sourceImage.display

  if (raw.depth === 'float') {
    const samples = new Float32Array(outWidth * outHeight)
    for (let y = 0; y < outHeight; y++) {
      const fy = (y + 0.5) / outHeight
      for (let x = 0; x < outWidth; x++) {
        const fx = (x + 0.5) / outWidth
        const worldX = tl.x + edgeU.x * fx + edgeV.x * fy
        const worldY = tl.y + edgeU.y * fx + edgeV.y * fy
        samples[y * outWidth + x] = sampleBilinear(raw.pixels, raw.width, raw.height, 1, 0, worldX - raw.left - 0.5, worldY - raw.top - 0.5)
      }
    }
    if (preserveDepth) {
      // Save as New Image (§6.2 / R8): LOSSLESS 32-bit float TIFF in raw instrument units; the display numbers are copied to the new image, never baked in.
      return { buffer: encodeFloat32Tiff(samples, outWidth, outHeight), format: 'tiff', pixelWidth: outWidth, pixelHeight: outHeight, display }
    }
    // Copy as Image / thumbnails: the 8-bit picture THROUGH the transfer, evaluated on the float sample (binned table, NaN -> black)
    const floatLut = buildDisplayLUT('float', display)
    const bytes = new Uint8Array(samples.length)
    for (let i = 0; i < samples.length; i++) bytes[i] = lookup(floatLut, samples[i])
    const png = await sharp(bytes, { raw: { width: outWidth, height: outHeight, channels: 1 } }).png().toBuffer()
    return { buffer: png, format: 'png', pixelWidth: outWidth, pixelHeight: outHeight, display }
  }

  const channels = raw.channels
  // The last channel of a 2- (grey+alpha) or 4- (RGBA) channel image is alpha — it must pass
  // through untouched. An inverting/darkening LUT applied to it would make the whole output
  // transparent (→ reads as black).
  const alphaChannel = channels === 2 || channels === 4 ? channels - 1 : -1
  const sixteen = raw.depth === 'ushort'
  const lut = preserveDepth ? null : buildDisplayLUT(sixteen ? 'ushort' : 'uchar', display)
  const outPixels: Uint8Array | Uint16Array = preserveDepth && sixteen ? new Uint16Array(outWidth * outHeight * channels) : new Uint8Array(outWidth * outHeight * channels)

  for (let y = 0; y < outHeight; y++) {
    const fy = (y + 0.5) / outHeight
    for (let x = 0; x < outWidth; x++) {
      const fx = (x + 0.5) / outWidth
      // World point on the (possibly rotated) crop rectangle, then into the extract window.
      const worldX = tl.x + edgeU.x * fx + edgeV.x * fy
      const worldY = tl.y + edgeU.y * fx + edgeV.y * fy
      const localX = worldX - raw.left - 0.5
      const localY = worldY - raw.top - 0.5
      const outIdx = (y * outWidth + x) * channels
      for (let c = 0; c < channels; c++) {
        const sampled = Math.round(sampleBilinear(raw.pixels, raw.width, raw.height, channels, c, localX, localY))
        // Save as New Image keeps RAW native values (R8); every other output is 8-bit THROUGH the transfer (alpha passes through, scaled to 8 bits)
        outPixels[outIdx + c] = lut === null ? sampled : c === alphaChannel ? (sixteen ? Math.round(sampled / 257) : sampled) : lookup(lut, sampled)
      }
    }
  }

  const outputFormat: 'tiff' | 'png' = preserveDepth && sourceImage.mime_type === 'image/tiff' ? 'tiff' : 'png'
  // sharp infers raw INPUT depth from the JS typed-array CLASS of the input, not from a `depth`
  // option (node_modules/sharp/lib/input.js: `switch (input.constructor)`) — a `raw.depth` option
  // is only ever read for raw OUTPUT. A plain Buffer (a Uint8Array subclass) is always treated as
  // 8-bit regardless of any depth option passed alongside it, so the 16-bit case must hand sharp
  // an actual Uint16Array instance, not a Buffer view over the same bytes.
  const rawInputOptions = { width: outWidth, height: outHeight, channels } as sharp.CreateRaw
  let pipeline = sharp(outPixels, { raw: rawInputOptions })
  // PNG/TIFF output default to 8-bit regardless of input depth unless the pipeline is explicitly
  // told to output 16-bit-per-channel via toColourspace('rgb16'/'grey16') first (sharp's own
  // pngsave doc: "For 16 bits per pixel output, convert to `rgb16` via toColourspace").
  if (preserveDepth && sixteen) pipeline = pipeline.toColourspace(channels === 1 ? 'grey16' : 'rgb16')
  // TIFF's default compression ('jpeg') is an 8-bit-only codec — encoding a 16-bit pipeline
  // through it would silently truncate the depth we just went out of our way to preserve above.
  // 'lzw' is lossless and has no such bit-depth ceiling.
  const outputBuffer = await (outputFormat === 'tiff' ? pipeline.tiff({ compression: 'lzw' }) : pipeline.png()).toBuffer()

  return { buffer: outputBuffer, format: outputFormat, pixelWidth: outWidth, pixelHeight: outHeight, display }
}

// The one entry of every crop picture (rasterizeCrop.ts wraps it per caller): preserveDepth = Save as New Image's lossless output, else the 8-bit PNG through the transfer.
export async function rasterizeCropWith(
  ensureDecoded: EnsureDecoded,
  projectRoot: string,
  sourceImage: RasterizeSourceImage,
  annotation: RasterizeAnnotation,
  preserveDepth: boolean,
  cache: Map<string, DecodedSource>,
  targetSize?: number
): Promise<RasterizeResult> {
  return rasterizeCropCore(ensureDecoded, projectRoot, sourceImage, computeCropBbox(annotation), preserveDepth, cache, targetSize)
}
