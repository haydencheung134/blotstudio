// Prompt 232 (spec 10D AI-17, AI-19) - the READ-ONLY rendering of the AI assistant server. Every picture is drawn by the app's own code:
//   decode       display/nativeRead (sharpNative, resolveFormat: the display engine's native-depth read) and, for float / instrument images, the decoded cache
//                through decodedReadOnly (a valid library sidecar READ without touching it; a missing one decoded into the temp folder);
//   display      shared/displayModel (buildDisplayLUT + applyDisplayLUT: the transfer every view and export uses), orientation as stored, the display numbers
//                resolved as resolveDisplayParams does (a NULL Min / Max = the full data range), the lone tint and the combined-set blend of shared/channelBlend;
//   crops        export/rasterizeCropCore (the exact Copy as Image pipeline) with the read-only decoded cache.
// The ONLY differences from the app: nothing is written into the library (no sidecar, rendition, working picture, touchImage or image_stats row), statistics are
// computed in memory, and a display migration still pending (display_migrated = 0) is NOT run: the stored numbers are drawn (the caption says so).
// Format (AI-17): PNG, 8-bit, grey for one channel, RGB for colour / tints / sets, no alpha; long edge <= 1568 px; a region is never upscaled more than 2 x.
import type Database from 'better-sqlite3'
import sharp from 'sharp'
import { resolveOriginalPath } from '../storage/originalFiles'
import { areaAverageFloat, areaAverageU16, resolveFormat, sharpNative } from '../display/nativeRead'
import type { NativeImage } from '../display/displayEngine'
import { readDecodedAll } from '../import/decodedRead'
import { rasterizeCropWith, readRawWindowWith, type RasterizeSourceImage, type RawWindowRead } from '../export/rasterizeCropCore'
import { applyDisplayLUT, buildDisplayLUT, clampGamma, type DisplayParams } from '../../shared/displayModel'
import { isValidWindow, orientFloat, type PixelFormat } from '../../shared/floatWindow'
import { decodeOrientation } from '../../shared/imageOrientation'
import { applyLoneTint, compositeChannelLayers, loneTintOf, tintPolarity, type ChannelLayer } from '../../shared/channelBlend'
import { isHeatmapTint } from '../../shared/channelColors'
import type { ImageRow } from '../../shared/imageTypes'
import type { DecodedSource } from '../export/rasterizeCropCore'
import { ensureDecodedReadOnly } from './decodedReadOnly'
import { badArgs } from './args'

export const MAX_EDGE = 1568 // AI-17: Claude shrinks anything much larger than about 1.15 megapixels
export const MAX_UPSCALE = 2 // a region is never enlarged more than 2 x (DEFAULT)

export const BIT_DEPTH: Record<PixelFormat, number> = { uchar: 8, ushort: 16, float: 32 }

// ---------------------------------------------------------------- image rows (named columns only; never returned as they are)
const COLUMNS = [
  'id',
  'mime_type',
  'content_hash',
  'pixel_format',
  'orientation',
  'pixel_width',
  'pixel_height',
  'display_min',
  'display_max',
  'display_gamma',
  'inverted',
  'display_migrated',
  'image_set_id',
  'channel_slot',
  'channel_color',
  'channel_tint_off',
  'quant_inverted',
  'saturation_value'
]

export interface RenderImageRow {
  id: string
  mime_type: string
  content_hash: string
  pixel_format: 'uchar' | 'ushort' | 'float' | null
  orientation: number
  pixel_width: number
  pixel_height: number
  display_min: number | null
  display_max: number | null
  display_gamma: number | null
  inverted: number
  display_migrated: number
  image_set_id: string | null
  channel_slot: string | null
  channel_color: string | null
  channel_tint_off: number
  quant_inverted: number
  saturation_value: number | null
}

export function readImageRow(db: Database.Database, id: string): RenderImageRow | null {
  return (db.prepare(`SELECT ${COLUMNS.join(', ')} FROM images WHERE id = ?`).get(id) as RenderImageRow | undefined) ?? null
}

// the live members of a set in the app's order (getImageSetMembers / resolveSetLeadImage): slotted channels by slot number, then the rest; the first is the lead
export function readSetMembers(db: Database.Database, setId: string): RenderImageRow[] {
  return db
    .prepare(
      `SELECT ${COLUMNS.map((c) => `i.${c}`).join(', ')} FROM images i JOIN filesystem_items f ON f.id = i.id
       WHERE i.image_set_id = ? AND f.is_archived = 0
       ORDER BY CASE WHEN i.channel_slot IS NULL THEN 1 ELSE 0 END, CAST(SUBSTR(i.channel_slot, 2) AS INTEGER), i.uploaded_at, i.id`
    )
    .all(setId) as RenderImageRow[]
}

// ---------------------------------------------------------------- native pixels and in-memory statistics
export async function readNativeReadOnly(projectRoot: string, row: RenderImageRow): Promise<{ native: NativeImage; format: PixelFormat }> {
  const originalPath = await resolveOriginalPath(projectRoot, row.id, row.content_hash)
  const format = await resolveFormat(row, originalPath)
  if (format === 'float') {
    const entry = await ensureDecodedReadOnly(projectRoot, row.id, row.content_hash, originalPath)
    const { mirror, quarterTurns } = decodeOrientation(row.orientation)
    const oriented = orientFloat(await readDecodedAll(entry), entry.sidecar.w, entry.sidecar.h, mirror, quarterTurns)
    return { native: { format: 'float', width: oriented.width, height: oriented.height, channels: 1, data: oriented.data }, format }
  }
  return { native: await sharpNative(originalPath, row.orientation, format), format }
}

// the full data range (every sample of every channel; finite samples of a float image) - what ensureImageStats stores as data_min / data_max
export function dataRange(native: NativeImage): { min: number; max: number } {
  let min = Infinity
  let max = -Infinity
  const d = native.data
  for (let i = 0; i < d.length; i++) {
    const v = d[i]
    if (!Number.isFinite(v)) continue
    if (v < min) min = v
    if (v > max) max = v
  }
  return Number.isFinite(min) ? { min, max } : { min: 0, max: 1 }
}

// nearest-rank percentiles over every finite sample (imageStats' exactPercentile rule)
export function percentiles(native: NativeImage, list: readonly number[]): number[] {
  const d = native.data
  if (native.format !== 'float') {
    const counts = new Uint32Array(native.format === 'uchar' ? 256 : 65536)
    for (let i = 0; i < d.length; i++) counts[d[i]]++
    return list.map((p) => {
      const target = Math.max(1, Math.ceil((p / 100) * d.length))
      let cumulative = 0
      for (let v = 0; v < counts.length; v++) {
        cumulative += counts[v]
        if (cumulative >= target) return v
      }
      return counts.length - 1
    })
  }
  const finite = new Float32Array(d.length)
  let n = 0
  for (let i = 0; i < d.length; i++) if (Number.isFinite(d[i])) finite[n++] = d[i]
  const sorted = finite.subarray(0, n).sort()
  return list.map((p) => (n === 0 ? 0 : sorted[Math.max(1, Math.ceil((p / 100) * n)) - 1]))
}

// resolveDisplayParams without its two writes: a pending display migration is not run (the stored numbers are drawn), and the full data range of a row without
// Min / Max is computed in memory instead of through ensureImageStats
export function displayParamsOf(row: RenderImageRow, native: NativeImage | null): DisplayParams {
  let min = row.display_min
  let max = row.display_max
  if (min === null || max === null || !isValidWindow(min, max)) {
    const range = native ? dataRange(native) : { min: 0, max: 1 }
    min = range.min
    max = range.max
    if (!isValidWindow(min, max)) max = min + 1
  }
  return { min, max, gamma: clampGamma(row.display_gamma ?? 1), inverted: row.inverted === 1 }
}

export function needsRange(row: RenderImageRow): boolean {
  return row.display_min === null || row.display_max === null || !isValidWindow(row.display_min, row.display_max)
}

// ---------------------------------------------------------------- the picture window
export interface Region {
  x: number
  y: number
  w: number
  h: number
}

export interface View {
  left: number
  top: number
  w: number
  h: number
  outW: number
  outH: number
  scale: number // picture px per image px
}

export function viewOf(width: number, height: number, region: Region | null, maxW = MAX_EDGE, maxH = MAX_EDGE): View {
  let left = 0
  let top = 0
  let right = width
  let bottom = height
  if (region) {
    left = Math.max(0, Math.floor(region.x))
    top = Math.max(0, Math.floor(region.y))
    right = Math.min(width, Math.ceil(region.x + region.w))
    bottom = Math.min(height, Math.ceil(region.y + region.h))
    if (right <= left || bottom <= top) throw badArgs(`region is outside the image (it is ${width} x ${height} pixels).`)
  }
  const w = right - left
  const h = bottom - top
  const scale = Math.min(maxW / w, maxH / h, region ? MAX_UPSCALE : 1)
  return { left, top, w, h, outW: Math.max(1, Math.round(w * scale)), outH: Math.max(1, Math.round(h * scale)), scale }
}

function cropNative(native: NativeImage, v: View): NativeImage {
  if (v.left === 0 && v.top === 0 && v.w === native.width && v.h === native.height) return native
  const ch = native.channels
  const Ctor = native.data.constructor as { new (n: number): Uint8Array | Uint16Array | Float32Array }
  const out = new Ctor(v.w * v.h * ch)
  for (let y = 0; y < v.h; y++) out.set(native.data.subarray(((v.top + y) * native.width + v.left) * ch, ((v.top + y) * native.width + v.left + v.w) * ch), y * v.w * ch)
  return { format: native.format, width: v.w, height: v.h, channels: ch, data: out }
}

// shrink at NATIVE depth by area averaging (the display engine's own working-picture averages), before the transfer - as the app's working rendition does
function reduceNative(native: NativeImage, w: number, h: number): NativeImage {
  if (w >= native.width && h >= native.height) return native
  if (native.format === 'float') return { ...native, width: w, height: h, data: areaAverageFloat(native.data as Float32Array, native.width, native.height, w, h) }
  const avg = areaAverageU16(native.data as Uint8Array | Uint16Array, native.width, native.height, native.channels, w, h)
  return { ...native, width: w, height: h, data: native.format === 'uchar' ? Uint8Array.from(avg) : avg }
}

// ---------------------------------------------------------------- drawn pictures (8-bit, grey or RGB, not yet encoded)
export interface Drawn {
  data: Uint8Array
  channels: 1 | 3
  width: number
  height: number
  view: View
}

function rgbaTo(rgba: Uint8ClampedArray | Uint8Array, grey: boolean): Uint8Array {
  const n = rgba.length / 4
  const out = new Uint8Array(n * (grey ? 1 : 3))
  if (grey) for (let p = 0; p < n; p++) out[p] = rgba[p * 4]
  else
    for (let p = 0; p < n; p++) {
      out[p * 3] = rgba[p * 4]
      out[p * 3 + 1] = rgba[p * 4 + 1]
      out[p * 3 + 2] = rgba[p * 4 + 2]
    }
  return out
}

function finishView(view: View, data: Uint8Array, channels: 1 | 3, width: number, height: number): Drawn {
  return { data, channels, width, height, view }
}

export interface ImageDisplayInfo {
  format: PixelFormat
  params: DisplayParams
  tinted: boolean
  migrationPending: boolean
}

// one image as the user sees it alone: its display numbers, orientation and (when it is not in a set) its lone tint
export async function drawImageDisplay(projectRoot: string, row: RenderImageRow, region: Region | null, maxW = MAX_EDGE, maxH = MAX_EDGE): Promise<{ drawn: Drawn; info: ImageDisplayInfo }> {
  const { native, format } = await readNativeReadOnly(projectRoot, row)
  const params = displayParamsOf(row, native)
  const view = viewOf(native.width, native.height, region, maxW, maxH)
  const src = reduceNative(cropNative(native, view), Math.min(view.outW, view.w), Math.min(view.outH, view.h))
  const rgba = new Uint8ClampedArray(src.width * src.height * 4)
  applyDisplayLUT(src.data, src.channels, buildDisplayLUT(format, params), rgba)
  const tint = row.image_set_id === null ? loneTintOf(row, tintPolarity(row.inverted === 1, row.quant_inverted === 1)) : null
  if (tint) applyLoneTint(rgba, tint)
  const grey = src.channels === 1 && !tint
  return { drawn: finishView(view, rgbaTo(rgba, grey), grey ? 1 : 3, src.width, src.height), info: { format, params, tinted: tint !== null, migrationPending: row.display_migrated === 0 } }
}

export interface SetDisplayInfo {
  lead: RenderImageRow
  channels: Array<{ row: RenderImageRow; format: PixelFormat; params: DisplayParams }>
}

// the combined picture of a set as the image view shows it when the set is opened (useChannelComposite): every channel with a slot visible, each through its
// own transfer, resampled to the lead's grid when its size differs, blended by compositeChannelLayers with its tint; then cut to the region and area averaged
export async function drawSetDisplay(projectRoot: string, members: RenderImageRow[], region: Region | null, maxW = MAX_EDGE, maxH = MAX_EDGE): Promise<{ drawn: Drawn; info: SetDisplayInfo } | null> {
  const slotted = members.filter((m) => m.channel_slot !== null)
  if (members.length === 0 || slotted.length === 0) return null
  const lead = members[0]
  const natives = new Map<string, { native: NativeImage; format: PixelFormat }>()
  const nativeOf = async (row: RenderImageRow): Promise<{ native: NativeImage; format: PixelFormat }> => {
    let hit = natives.get(row.id)
    if (!hit) natives.set(row.id, (hit = await readNativeReadOnly(projectRoot, row)))
    return hit
  }
  const leadNative = (await nativeOf(lead)).native
  const W = leadNative.width
  const H = leadNative.height
  const layers: ChannelLayer[] = []
  const channels: SetDisplayInfo['channels'] = []
  for (const m of slotted) {
    const { native, format } = await nativeOf(m)
    const params = displayParamsOf(m, native)
    channels.push({ row: m, format, params })
    let rgba = new Uint8ClampedArray(native.width * native.height * 4)
    applyDisplayLUT(native.data, native.channels, buildDisplayLUT(format, params), rgba)
    if (native.width !== W || native.height !== H) {
      const resized = await sharp(Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength), { raw: { width: native.width, height: native.height, channels: 4 } })
        .resize(W, H, { fit: 'fill', kernel: 'cubic' })
        .raw()
        .toBuffer()
      rgba = Uint8ClampedArray.from(resized)
    }
    const heatmap = isHeatmapTint(m.channel_color)
    layers.push({ pixels: rgba, colorHex: heatmap ? '#ffffff' : (m.channel_color ?? '#ffffff'), tintOff: m.channel_tint_off === 1, inverted: tintPolarity(m.inverted === 1, m.quant_inverted === 1), heatmap })
  }
  const composite = compositeChannelLayers(layers, W * H)
  const view = viewOf(W, H, region, maxW, maxH)
  let rgb = rgbaTo(composite, false)
  let width = W
  let height = H
  if (view.left !== 0 || view.top !== 0 || view.w !== W || view.h !== H) {
    const cut = cropNative({ format: 'uchar', width: W, height: H, channels: 3, data: rgb }, view)
    rgb = cut.data as Uint8Array
    width = view.w
    height = view.h
  }
  if (view.outW < width || view.outH < height) {
    rgb = Uint8Array.from(areaAverageU16(rgb, width, height, 3, view.outW, view.outH))
    width = view.outW
    height = view.outH
  }
  return { drawn: finishView(view, rgb, 3, width, height), info: { lead, channels } }
}

export interface OriginalInfo {
  format: PixelFormat
  stretch: { low: number; high: number; lowPercentile: number; highPercentile: number }
  saturation: { value: number | null; percent: number | null }
}

export const STRETCH_LOW = 0.1
export const STRETCH_HIGH = 99.9

// the STORED data, linear, stretched from the 0.1 to the 99.9 percentile of the whole image (DEFAULT); no display setting, no tint
export async function drawImageOriginal(projectRoot: string, row: RenderImageRow, region: Region | null): Promise<{ drawn: Drawn; info: OriginalInfo }> {
  const { native, format } = await readNativeReadOnly(projectRoot, row)
  const [low, highRaw] = percentiles(native, [STRETCH_LOW, STRETCH_HIGH])
  const high = highRaw > low ? highRaw : format === 'float' ? low + Math.max(Math.abs(low) * 1e-6, 1e-6) : low + 1
  const satValue = row.saturation_value ?? (format === 'uchar' ? 255 : format === 'ushort' ? 65535 : null)
  let saturated: number | null = null
  if (satValue !== null) {
    let n = 0
    let total = 0
    for (let i = 0; i < native.data.length; i++) {
      const v = native.data[i]
      if (!Number.isFinite(v)) continue
      total++
      if (v >= satValue) n++
    }
    saturated = total === 0 ? 0 : (100 * n) / total
  }
  const view = viewOf(native.width, native.height, region)
  const src = reduceNative(cropNative(native, view), Math.min(view.outW, view.w), Math.min(view.outH, view.h))
  const rgba = new Uint8ClampedArray(src.width * src.height * 4)
  applyDisplayLUT(src.data, src.channels, buildDisplayLUT(format, { min: low, max: high, gamma: 1, inverted: false }), rgba)
  const grey = src.channels === 1
  return {
    drawn: finishView(view, rgbaTo(rgba, grey), grey ? 1 : 3, src.width, src.height),
    info: { format, stretch: { low, high, lowPercentile: STRETCH_LOW, highPercentile: STRETCH_HIGH }, saturation: { value: satValue, percent: saturated } }
  }
}

// ---------------------------------------------------------------- crops: the Copy as Image pipeline with the read-only decoded cache
export async function rasterSourceReadOnly(projectRoot: string, row: RenderImageRow): Promise<RasterizeSourceImage> {
  const native = needsRange(row) ? (await readNativeReadOnly(projectRoot, row)).native : null
  return {
    id: row.id,
    mime_type: row.mime_type,
    content_hash: row.content_hash,
    orientation: row.orientation,
    pixel_format: row.pixel_format,
    display_min: row.display_min,
    display_max: row.display_max,
    display: displayParamsOf(row, native)
  }
}

export async function cropPngReadOnly(projectRoot: string, source: RasterizeSourceImage, crop: { tool: string; geometry_json: string }): Promise<Buffer> {
  const result = await rasterizeCropWith(ensureDecodedReadOnly, projectRoot, source, crop as { tool: never; geometry_json: string }, false, new Map())
  return result.buffer
}

// readRawWindow with the read-only decoded cache (profiles)
export function readRawWindowReadOnly(
  projectRoot: string,
  image: ImageRow,
  bbox: { minX: number; maxX: number; minY: number; maxY: number },
  cache: Map<string, DecodedSource>,
  opts: { preserveDepth: boolean; keepNonFinite?: boolean; nativeColourspace?: boolean }
): Promise<RawWindowRead> {
  return readRawWindowWith(ensureDecodedReadOnly, projectRoot, image, bbox, cache, opts)
}

// ---------------------------------------------------------------- encoding
export interface Encoded {
  png: Buffer
  width: number
  height: number
  channels: 1 | 3
}

async function rawOf(input: sharp.Sharp): Promise<{ data: Uint8Array; width: number; height: number; channels: number }> {
  const { data, info } = await input.raw().toBuffer({ resolveWithObject: true })
  return { data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength), width: info.width, height: info.height, channels: info.channels }
}

function dropAlpha(raw: { data: Uint8Array; width: number; height: number; channels: number }, want: 1 | 3): Uint8Array {
  if (raw.channels === want) return raw.data
  const n = raw.width * raw.height
  const out = new Uint8Array(n * want)
  for (let p = 0; p < n; p++) for (let c = 0; c < want; c++) out[p * want + c] = raw.data[p * raw.channels + Math.min(c, raw.channels - 1)]
  return out
}

// 8-bit PNG, grey or RGB, NO alpha; `svg` (same size as the picture) is drawn on top (overlays, labels)
export async function encodePicture(drawn: Pick<Drawn, 'data' | 'channels' | 'width' | 'height'> & { outW?: number; outH?: number }, svg: string | null = null): Promise<Encoded> {
  let data = drawn.data
  let channels: 1 | 3 = drawn.channels
  let width = drawn.width
  let height = drawn.height
  const outW = drawn.outW ?? width
  const outH = drawn.outH ?? height
  if (outW !== width || outH !== height) {
    const up = await rawOf(sharp(data, { raw: { width, height, channels } }).resize(outW, outH, { fit: 'fill', kernel: 'nearest' }))
    data = dropAlpha(up, channels)
    width = outW
    height = outH
  }
  if (svg) {
    const rgb = channels === 3 ? data : dropAlpha({ data, width, height, channels: 1 }, 3)
    const drawnOn = await rawOf(sharp(rgb, { raw: { width, height, channels: 3 } }).composite([{ input: Buffer.from(svg, 'utf8'), top: 0, left: 0 }]))
    data = dropAlpha(drawnOn, 3)
    channels = 3
  }
  // sharp writes a 1-channel raw input as RGB unless told it is grey
  const input = sharp(data, { raw: { width, height, channels } })
  const png = await (channels === 1 ? input.toColourspace('b-w') : input).png().toBuffer()
  return { png, width, height, channels }
}

export async function encodeDrawn(drawn: Drawn, svg: string | null = null): Promise<Encoded> {
  return encodePicture({ ...drawn, outW: drawn.view.outW, outH: drawn.view.outH }, svg)
}

// a PNG from elsewhere (a crop) made to obey AI-17: no alpha, long edge <= `maxEdge` (area averaged)
export async function conformPng(png: Buffer, maxW = MAX_EDGE, maxH = MAX_EDGE): Promise<Encoded> {
  const meta = await sharp(png).metadata()
  const width = meta.width ?? 1
  const height = meta.height ?? 1
  const channels = (meta.channels ?? 3) <= 2 ? 1 : 3
  const scale = Math.min(1, maxW / width, maxH / height)
  if (scale === 1 && !meta.hasAlpha && ((meta.channels as number) === 1 || meta.channels === 3)) return { png, width, height, channels }
  const raw = await rawOf(sharp(png))
  let data = dropAlpha(raw, channels)
  let w = width
  let h = height
  if (scale < 1) {
    const tw = Math.max(1, Math.round(width * scale))
    const th = Math.max(1, Math.round(height * scale))
    data = Uint8Array.from(areaAverageU16(data, width, height, channels, tw, th))
    w = tw
    h = th
  }
  return encodePicture({ data, channels, width: w, height: h })
}

// ---------------------------------------------------------------- overlays (outlines with labels; only for the assistant: figures and exports are untouched)
export const OVERLAY_COLOURS = { crop: '#00ffff', quantSignal: '#ffff00', quantBackground: '#ff00ff', mw: '#ffffff' } as const

export interface OverlayShape {
  label: string
  kind: keyof typeof OVERLAY_COLOURS
  polygon?: Array<{ x: number; y: number }>
  point?: { x: number; y: number }
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const FONT = 'font-family="Arial, Helvetica, sans-serif" font-weight="bold"'

export function overlaySvg(shapes: readonly OverlayShape[], view: View, width: number, height: number): string {
  const map = (p: { x: number; y: number }): { x: number; y: number } => ({ x: (p.x - view.left) * view.scale, y: (p.y - view.top) * view.scale })
  const parts: string[] = []
  const labels: string[] = []
  for (const s of shapes) {
    const colour = OVERLAY_COLOURS[s.kind]
    const labelW = 8 + s.label.length * 9
    if (s.polygon && s.polygon.length > 1) {
      const pts = s.polygon.map(map)
      parts.push(`<polygon points="${pts.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ')}" fill="none" stroke="${colour}" stroke-width="3"/>`)
      const lx = Math.min(Math.max(0, Math.min(...pts.map((p) => p.x))), Math.max(0, width - labelW))
      const ly = Math.min(Math.max(0, Math.min(...pts.map((p) => p.y))), Math.max(0, height - 18))
      labels.push(`<rect x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" width="${labelW}" height="18" fill="${colour}"/><text x="${(lx + 4).toFixed(1)}" y="${(ly + 14).toFixed(1)}" ${FONT} font-size="14" fill="#000000">${esc(s.label)}</text>`)
    } else if (s.point) {
      const p = map(s.point)
      parts.push(`<line x1="${(p.x - 14).toFixed(2)}" y1="${p.y.toFixed(2)}" x2="${(p.x + 14).toFixed(2)}" y2="${p.y.toFixed(2)}" stroke="#000000" stroke-width="6"/>`)
      parts.push(`<line x1="${(p.x - 13).toFixed(2)}" y1="${p.y.toFixed(2)}" x2="${(p.x + 13).toFixed(2)}" y2="${p.y.toFixed(2)}" stroke="${colour}" stroke-width="2"/>`)
      const lx = Math.min(Math.max(0, p.x + 16), Math.max(0, width - labelW))
      const ly = Math.min(Math.max(0, p.y - 9), Math.max(0, height - 18))
      labels.push(`<rect x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" width="${labelW}" height="18" fill="#000000"/><text x="${(lx + 4).toFixed(1)}" y="${(ly + 14).toFixed(1)}" ${FONT} font-size="14" fill="${colour}">${esc(s.label)}</text>`)
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${parts.join('')}${labels.join('')}</svg>`
}

// ---------------------------------------------------------------- contact sheet (view_folder) and line plot (get_profile)
export const SHEET_COLUMNS = 4
export const SHEET_ROWS = 4
const CELL_W = MAX_EDGE / SHEET_COLUMNS // 392
const CELL_H = 300
export const TILE_W = CELL_W - 16
export const TILE_H = CELL_H - 40

export async function contactSheet(tiles: ReadonlyArray<{ number: number; picture: Encoded | null }>): Promise<Encoded> {
  const rows = Math.max(1, Math.ceil(tiles.length / SHEET_COLUMNS))
  const width = CELL_W * SHEET_COLUMNS
  const height = CELL_H * rows
  const composites: sharp.OverlayOptions[] = []
  const svg: string[] = []
  tiles.forEach((t, i) => {
    const cx = (i % SHEET_COLUMNS) * CELL_W
    const cy = Math.floor(i / SHEET_COLUMNS) * CELL_H
    svg.push(`<rect x="${cx + 2}" y="${cy + 2}" width="${CELL_W - 4}" height="${CELL_H - 4}" fill="none" stroke="#5a5a5a" stroke-width="2"/>`)
    svg.push(`<rect x="${cx + 8}" y="${cy + 6}" width="${16 + String(t.number).length * 10}" height="22" fill="#ffffff"/><text x="${cx + 14}" y="${cy + 23}" ${FONT} font-size="17" fill="#000000">${t.number}</text>`)
    if (t.picture) {
      const left = cx + 8 + Math.floor((TILE_W - t.picture.width) / 2)
      const top = cy + 32 + Math.floor((TILE_H - t.picture.height) / 2)
      composites.push({ input: t.picture.png, left, top })
    } else svg.push(`<text x="${cx + 20}" y="${cy + 150}" ${FONT} font-size="16" fill="#bbbbbb">not available</text>`)
  })
  composites.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${svg.join('')}</svg>`, 'utf8'), left: 0, top: 0 })
  const raw = await rawOf(sharp({ create: { width, height, channels: 3, background: '#1e1e1e' } }).composite(composites))
  return encodePicture({ data: dropAlpha(raw, 3), channels: 3, width, height })
}

export const PLOT_W = 800
export const PLOT_H = 400

function niceTicks(lo: number, hi: number, count: number): number[] {
  if (!(hi > lo)) return [lo]
  const raw = (hi - lo) / count
  const mag = Math.pow(10, Math.floor(Math.log10(raw)))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw
  const out: number[] = []
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Number(v.toPrecision(12)))
  return out
}

const fmt = (v: number): string => (Math.abs(v) >= 1e5 || (Math.abs(v) < 1e-3 && v !== 0) ? v.toExponential(2) : String(Number(v.toPrecision(6))))

// a line plot of one profile: x = position (image pixels from the region's start), y = intensity; white background, labelled axes
export async function linePlot(points: readonly number[], positions: readonly number[], title: string, xLabel: string, yLabel: string): Promise<Encoded> {
  const L = 84
  const R = 24
  const T = 36
  const B = 56
  const pw = PLOT_W - L - R
  const ph = PLOT_H - T - B
  const finite = points.filter((v) => Number.isFinite(v))
  let lo = finite.length ? Math.min(...finite) : 0
  let hi = finite.length ? Math.max(...finite) : 1
  if (!(hi > lo)) {
    lo -= 1
    hi += 1
  }
  const pad = (hi - lo) * 0.05
  lo -= pad
  hi += pad
  const xMax = positions.length ? Math.max(positions[positions.length - 1], 1) : 1
  const X = (x: number): number => L + (x / xMax) * pw
  const Y = (y: number): number => T + ph - ((y - lo) / (hi - lo)) * ph
  const parts: string[] = [`<rect x="0" y="0" width="${PLOT_W}" height="${PLOT_H}" fill="#ffffff"/>`]
  for (const t of niceTicks(lo, hi, 5)) {
    parts.push(`<line x1="${L}" y1="${Y(t).toFixed(1)}" x2="${L + pw}" y2="${Y(t).toFixed(1)}" stroke="#e4e4e4" stroke-width="1"/>`)
    parts.push(`<text x="${L - 8}" y="${(Y(t) + 4).toFixed(1)}" font-family="Arial, Helvetica, sans-serif" font-size="12" fill="#333333" text-anchor="end">${fmt(t)}</text>`)
  }
  for (const t of niceTicks(0, xMax, 8)) {
    parts.push(`<line x1="${X(t).toFixed(1)}" y1="${T + ph}" x2="${X(t).toFixed(1)}" y2="${T + ph + 5}" stroke="#333333" stroke-width="1"/>`)
    parts.push(`<text x="${X(t).toFixed(1)}" y="${T + ph + 19}" font-family="Arial, Helvetica, sans-serif" font-size="12" fill="#333333" text-anchor="middle">${fmt(t)}</text>`)
  }
  parts.push(`<line x1="${L}" y1="${T}" x2="${L}" y2="${T + ph}" stroke="#333333" stroke-width="1.5"/><line x1="${L}" y1="${T + ph}" x2="${L + pw}" y2="${T + ph}" stroke="#333333" stroke-width="1.5"/>`)
  const path = points.map((v, i) => `${X(positions[i]).toFixed(2)},${Y(Number.isFinite(v) ? v : lo).toFixed(2)}`).join(' ')
  parts.push(`<polyline points="${path}" fill="none" stroke="#1f5fbf" stroke-width="2"/>`)
  parts.push(`<text x="${L + pw / 2}" y="22" ${FONT} font-size="15" fill="#111111" text-anchor="middle">${esc(title)}</text>`)
  parts.push(`<text x="${L + pw / 2}" y="${PLOT_H - 12}" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#111111" text-anchor="middle">${esc(xLabel)}</text>`)
  parts.push(`<text x="18" y="${T + ph / 2}" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#111111" text-anchor="middle" transform="rotate(-90 18 ${T + ph / 2})">${esc(yLabel)}</text>`)
  const raw = await rawOf(sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${PLOT_W}" height="${PLOT_H}">${parts.join('')}</svg>`, 'utf8')).flatten({ background: '#ffffff' }))
  return encodePicture({ data: dropAlpha(raw, 3), channels: 3, width: raw.width, height: raw.height })
}
