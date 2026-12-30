// Prompt 297 (wave 296, spec Rev 337 OB-1..OB-5, OB-D3) - the main-process writer of `<figure name>.openblot.zip` and the `.sha256.txt` beside it.
//
// Input: a figure id, the figure PNG (3x, white) and SVG the renderer's exporter already made (figureExport.ts exportPanelToPng / exportPanelToSvg) with the
// PNG's layout record, and the deposit metadata. Nothing is rendered twice: panel.png is CUT from that figure PNG; recipe.json states the steps the app really
// ran to draw it (see shared/openblot/rebuildPanel.ts); region.bin is read through the same native-depth window read as the passport's crop hash
// (readRawWindow, preserveDepth + keepNonFinite + nativeColourspace). The Figure Passport is the existing one (preparePassport), its sources renamed to the
// package's layout. Built in a temporary staging folder; the zip is written to a temporary file beside the target and renamed into place, so a failure
// leaves nothing behind. The library is only read (plus the quantification cache fill every read of the Quantify table does).
//
// Hooks for Prompt 300 (OB-D, OB-S): `extraFiles` and `beforeFinalise` add files (viewer.html) BEFORE ro-crate-metadata.json, .zenodo.json and openblot.json are
// written, so they are listed in `files` and `hasPart`; `afterOpenBlotJson` runs once openblot.json is written and may add files under `signature/` only
// (the signature covers openblot.json, so it cannot be listed in it).

import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { ZipFile } from 'yazl'
import type Database from 'better-sqlite3'
import { preparePassport } from '../passport/writePassport'
import { imageStatisticsFacts, sampleBytes } from '../passport/collectFacts'
import { readRawWindow } from '../export/rasterizeCrop'
import { displayBitmapCached } from '../display/displayEngine'
import { getImage } from '../db/imageRepository'
import { getPanelWithContents } from '../db/figurePanelRepository'
import { parseCellStyle } from '../../shared/figureCellStyle'
import { getQuantResults, listQuantRegions } from '../db/quantificationRepository'
import { groupValue } from '../db/mwMarkRepository'
import type { MwUnit } from '../../shared/mwUnits'
import { ensureImageStats } from '../import/imageStats'
import { sha256Stream } from '../import/hash'
import { nativePath } from '../storage/longPath'
import { embeddedCopy, frameAngleDeg, passportJsonText } from '../../shared/passport/buildPassport'
import { embedPassportInPng, embedPassportInSvg, setPngDensity } from '../../shared/passport/embedCodecs'
import { frameAngle, frameLength } from '../../shared/figureCellFrame'
import { orientationSwapsAxes } from '../../shared/imageOrientation'
import { pointInPolygon, polygonCornersFor } from '../../shared/cropGeometry'
import { QUANT_MIN_REGION_PIXELS, type QuantRegionRow } from '../../shared/quantificationTypes'
import { sourcePixelsPerOutputPixel } from '../../shared/openblot/rebuildPanel'
import { licenceText, readmeText, roCrateMetadata, zenodoMetadata } from '../../shared/openblot/depositFiles'
import {
  OPENBLOT_FIGURE_PNG,
  OPENBLOT_FIGURE_SVG,
  OPENBLOT_FORMAT,
  OPENBLOT_FORMAT_VERSION,
  OPENBLOT_JSON,
  OPENBLOT_LICENSE,
  OPENBLOT_PASSPORT,
  OPENBLOT_README,
  OPENBLOT_RO_CRATE,
  OPENBLOT_SIGNATURE,
  OPENBLOT_SIGNATURE_DIR,
  OPENBLOT_VIEWER,
  OPENBLOT_ZENODO,
  panelDir,
  sourceDir,
  type OpenBlotDeposit,
  type OpenBlotDetectorClipping,
  type OpenBlotDuplicateOf,
  type OpenBlotFileEntry,
  type OpenBlotJson,
  type OpenBlotPanel,
  type OpenBlotQuantification,
  type OpenBlotRecipe,
  type OpenBlotSampleType,
  type OpenBlotSource,
  type RecipeCropStep
} from '../../shared/openblot/openBlotTypes'
import type { CropFrame } from '../../shared/figureCellFrame'
import type { ExportCropRecord, ExportLayoutRecord, PassportJson, PassportPanel } from '../../shared/passport/passportTypes'
import type { ImageRow } from '../../shared/imageTypes'

// ---------------------------------------------------------------- the hooks' view of the staging folder
export interface OpenBlotStage {
  dir: string // the staging folder on disk (the zip's root)
  addFile: (relPath: string, data: Uint8Array | string) => Promise<void> // forward-slash path inside the package
  listFiles: () => Promise<string[]> // every file staged so far (sorted, forward slashes)
  entryOf: (relPath: string) => Promise<OpenBlotFileEntry> // size + SHA-256 of a staged file
}

export interface OpenBlotBuildArgs {
  panelId: string // the figure id
  zipPath: string // absolute target, `<figure name>.openblot.zip`
  png: Uint8Array // the figure PNG exactly as exportPanelToPng made it (white background, export scale 3)
  pngLayout: ExportLayoutRecord // the layout record of THAT PNG
  svg: string // the figure SVG exactly as exportPanelToSvg made it
  failedCropCells: number
  sourceChangedSinceLock: boolean
  appVersion: string
  deposit: OpenBlotDeposit
  willAddSignature?: boolean // P300: a signature/signature.json will be added in afterOpenBlotJson (named in ro-crate-metadata.json)
  extraFiles?: Array<{ path: string; data: Uint8Array | string }>
  beforeFinalise?: (stage: OpenBlotStage) => Promise<void>
  afterOpenBlotJson?: (stage: OpenBlotStage, json: OpenBlotJson) => Promise<void>
  now?: Date
  packageId?: string
  jobId?: string
}

export interface OpenBlotBuildResult {
  zipPath: string
  sha256Path: string
  sha256: string
  sizeBytes: number
  json: OpenBlotJson
  warnings: string[]
}

export const OPENBLOT_PREVIEW_MAX_EDGE = 2000
export const REGION_MARGIN = 0.1
const ZIP_LEVEL = 6

const round = (v: number, digits = 4): number => {
  const f = 10 ** digits
  return Math.round(v * f) / f
}
const posix = (p: string): string => p.split(path.sep).join('/')

async function writeStaged(stage: string, rel: string, data: Uint8Array | string): Promise<void> {
  const full = path.join(stage, ...rel.split('/'))
  await fsp.mkdir(path.dirname(full), { recursive: true })
  await fsp.writeFile(full, typeof data === 'string' ? data : Buffer.from(data.buffer, data.byteOffset, data.byteLength), typeof data === 'string' ? 'utf8' : undefined)
}

async function listStaged(stage: string): Promise<string[]> {
  const out: string[] = []
  const walk = async (dir: string): Promise<void> => {
    for (const e of await fsp.readdir(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) await walk(p)
      else out.push(posix(path.relative(stage, p)))
    }
  }
  await walk(stage)
  return out.sort()
}

async function entryOf(stage: string, rel: string): Promise<OpenBlotFileEntry> {
  const full = path.join(stage, ...rel.split('/'))
  return { path: rel, sizeBytes: (await fsp.stat(full)).size, sha256: await sha256Stream(full) }
}

// ---------------------------------------------------------------- geometry: figure.png pixels <-> oriented source pixels
// The app's real drawing (renderer figureCellRender.renderFigureCellFrame + figureExport.exportPanelToPng): the crop canvas is round(cellWidth * s) x
// round(height * s) px; canvas point (u, v) shows source point mid + R(angle) * ((u, v) - canvas centre) / k, k = cellWidth * s / frame length; that canvas is
// drawn into the figure at ((rect.x + bleedLeft) * s, (rect.y + bleedTop) * s), size rect.width * s x rect.height * s.
export interface PanelMapping {
  toSource: (X: number, Y: number) => { x: number; y: number } // figure.png pixel coordinates (continuous) -> oriented source pixels
  toFigure: (x: number, y: number) => { X: number; Y: number }
  drawn: { left: number; top: number; right: number; bottom: number } // the crop's drawn box in figure.png pixels (fractional)
}

export function panelMapping(record: ExportCropRecord, layout: ExportLayoutRecord, frame: CropFrame): PanelMapping {
  const s = layout.scale
  const left = (record.rect.x + layout.bleedLeft) * s
  const top = (record.rect.y + layout.bleedTop) * s
  const dw = record.rect.width * s
  const dh = record.rect.height * s
  const cw = Math.max(1, Math.round(record.cellWidth * s))
  const ch = Math.max(1, Math.round(record.rect.height * s))
  const length = frameLength(frame)
  const k = length === 0 ? 1 : (record.cellWidth * s) / length
  const angle = frameAngle(frame)
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const mid = { x: (frame.leftEdgeCenter.x + frame.rightEdgeCenter.x) / 2, y: (frame.leftEdgeCenter.y + frame.rightEdgeCenter.y) / 2 }
  return {
    toSource: (X, Y) => {
      const u = ((X - left) * cw) / dw - cw / 2
      const v = ((Y - top) * ch) / dh - ch / 2
      return { x: mid.x + (u * cos - v * sin) / k, y: mid.y + (u * sin + v * cos) / k }
    },
    toFigure: (x, y) => {
      const dx = (x - mid.x) * k
      const dy = (y - mid.y) * k
      const u = dx * cos + dy * sin + cw / 2
      const v = -dx * sin + dy * cos + ch / 2
      return { X: left + (u * dw) / cw, Y: top + (v * dh) / ch }
    },
    drawn: { left, top, right: left + dw, bottom: top + dh }
  }
}

// panel.png = the whole pixels of figure.png that the crop covers fully (the partly covered edge pixels are blended with the background), less `inset` px on each
// side: the cell border lines the figure paints over the crop's edges (centred on the cell edge, half their thickness inside) are not part of the crop.
export function panelBox(m: PanelMapping, figW: number, figH: number, inset = 0): { x: number; y: number; width: number; height: number } {
  const x0 = Math.max(0, Math.ceil(m.drawn.left - 1e-6) + inset)
  const y0 = Math.max(0, Math.ceil(m.drawn.top - 1e-6) + inset)
  const x1 = Math.min(figW, Math.floor(m.drawn.right + 1e-6) - inset)
  const y1 = Math.min(figH, Math.floor(m.drawn.bottom + 1e-6) - inset)
  return { x: x0, y: y0, width: Math.max(0, x1 - x0), height: Math.max(0, y1 - y0) }
}

// The widest border line any cell of the figure paints, as whole figure.png pixels inside a cell edge (half the line, rounded up, plus one antialiased pixel); 0 when none.
export function borderInsetPx(db: Database.Database, panelId: string, scale: number): number {
  const contents = getPanelWithContents(db, panelId)
  let widest = 0
  for (const cell of contents?.cells ?? []) {
    const borders = parseCellStyle(cell.style_json).borders
    for (const edge of ['top', 'left', 'bottom', 'right'] as const) if (borders[edge].lengthPct > 0 || borders[edge].tick) widest = Math.max(widest, borders[edge].thickness)
  }
  return widest > 0 ? Math.ceil((widest * scale) / 2) + 1 : 0
}

const RECIPE_NOTE =
  'How BlotStudio drew this panel: the display transfer is applied to every native sample of the oriented source first (8-bit result), then the web browser ' +
  "canvas (Chromium, image smoothing on, imageSmoothingQuality 'low') draws that 8-bit picture through the crop frame onto a crop canvas at the export " +
  'resolution (bilinear; when the panel is drawn smaller than its source, trilinear mipmapping), and draws the crop canvas into the figure (a second, near ' +
  '1:1 step). The recipe states the canvas resampling as one step on the 8-bit picture, so a rebuild matches within a level or two, not bit for bit. Outside ' +
  'the source image the app stretches the outermost row / column; this recipe clamps to the region edge. panel.png leaves out a margin as wide as the ' +
  'thickest cell border line of the figure (the lines are drawn over the crop edges); a tick, bracket, line or text drawn further inside a panel is in ' +
  'panel.png and not in the recipe.'

export const DISPLAY_FORMULA = 'out = round(255 * (inverted ? 1 - t : t)), t = clamp((v - min) / (max - min), 0, 1) ^ (1 / gamma)'

// ---------------------------------------------------------------- zip
async function writePackageZip(stage: string, files: string[], zipPath: string): Promise<void> {
  const zip = new ZipFile()
  const out = fs.createWriteStream(zipPath, { flags: 'wx' })
  const done = new Promise<void>((resolve, reject) => {
    out.on('close', () => resolve())
    out.on('error', reject)
    zip.outputStream.on('error', reject)
  })
  zip.outputStream.pipe(out)
  const options = { compress: true, compressionLevel: ZIP_LEVEL } // yazl 3 reads compressionLevel per entry (its typings do not list it)
  for (const rel of files) zip.addFile(path.join(stage, ...rel.split('/')), rel, options)
  zip.end()
  await done
}

// ---------------------------------------------------------------- the builder
interface SourceWork {
  sourceId: string
  imageId: string
  image: ImageRow
  orientation: number
  panels: Array<{ panel: PassportPanel; mapping: PanelMapping; corners: Array<{ x: number; y: number }> }>
  passportIndex: number
}

const reasonOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export async function buildOpenBlotPackage(db: Database.Database, projectRoot: string, args: OpenBlotBuildArgs): Promise<OpenBlotBuildResult> {
  if (!args.zipPath.toLowerCase().endsWith('.openblot.zip')) throw new Error('An Open Blot package file name ends with .openblot.zip')
  const now = args.now ?? new Date()
  const createdAt = now.toISOString()
  const base = await fsp.mkdtemp(path.join(os.tmpdir(), 'bs-openblot-'))
  const stage = path.join(base, 'package')
  const work = path.join(base, 'work')
  await fsp.mkdir(stage, { recursive: true })
  await fsp.mkdir(work, { recursive: true })
  const warnings: string[] = []
  const tempZip = path.join(path.dirname(args.zipPath), `.${path.basename(args.zipPath)}.tmp-${crypto.randomBytes(4).toString('hex')}`)
  const stageApi: OpenBlotStage = {
    dir: stage,
    addFile: (rel, data) => {
      if (!/^[^/\\][^\\]*$/.test(rel) || rel.split('/').includes('..')) throw new Error(`Not a package path: ${rel}`)
      return writeStaged(stage, rel, data)
    },
    listFiles: () => listStaged(stage),
    entryOf: (rel) => entryOf(stage, rel)
  }
  try {
    // ---- 1. the Figure Passport of THIS figure.png (sources copied into the work folder, then moved into the package layout)
    const prepared = await preparePassport(db, projectRoot, {
      panelId: args.panelId,
      destFolder: work,
      baseName: 'figure',
      exportedFileName: 'figure.png',
      format: 'png',
      background: 'white',
      layout: args.pngLayout,
      failedCropCells: args.failedCropCells,
      sourceChangedSinceLock: args.sourceChangedSinceLock,
      appVersion: args.appVersion,
      jobId: args.jobId,
      now
    })
    const passport: PassportJson = prepared.json
    const passportTemp = (await fsp.readdir(work)).find((n) => n.startsWith('.figure passport.tmp-'))
    const sourceIdOf = (contentHash: string): string => contentHash.slice(0, 12).toLowerCase()
    const placedBySha = new Map<string, string>()
    for (const s of passport.sources) {
      if (!s.file || !passportTemp) {
        await prepared.abort()
        throw new Error(`The original file of "${s.originalFileName}" is missing from the library, so the package cannot hold it`)
      }
      const sid = sourceIdOf(s.contentHash)
      const ext = path.extname(s.file.fileName).toLowerCase() || '.bin'
      let target = placedBySha.get(s.file.sha256)
      if (!target) {
        target = `${sourceDir(sid)}/original${ext}`
        await fsp.mkdir(path.join(stage, ...sourceDir(sid).split('/')), { recursive: true })
        await fsp.rename(path.join(work, passportTemp, ...s.file.fileName.split('/')), path.join(stage, ...target.split('/')))
        placedBySha.set(s.file.sha256, target)
      }
      s.file = { ...s.file, fileName: `../${target}` }
      const companions = []
      for (const c of s.companions) {
        const cTarget = `${sourceDir(sid)}/original${path.extname(c.fileName).toLowerCase()}`
        if (!fs.existsSync(path.join(stage, ...cTarget.split('/')))) await fsp.rename(path.join(work, passportTemp, ...c.fileName.split('/')), path.join(stage, ...cTarget.split('/')))
        companions.push({ ...c, fileName: `../${cTarget}` })
      }
      s.companions = companions
      s.cropsPicture = null // the package's preview.png has no boxes drawn (the viewer draws them, OB-2)
    }
    await prepared.abort() // the work copy (the originals are already moved out)

    // ---- 2. figure/figure.png (300 dpi, passport embedded) and figure/figure.svg
    const pngInfo = await sharp(Buffer.from(args.png.buffer, args.png.byteOffset, args.png.byteLength)).metadata()
    const figW = pngInfo.width ?? 0
    const figH = pngInfo.height ?? 0
    const pngPlain = setPngDensity(args.png)
    // the embedded copy names the PNG; its hash goes in the sidecar copy (a file cannot hold its own hash)
    const figurePng = embedPassportInPng(pngPlain, passportJsonText(embeddedCopy(passport)))
    await writeStaged(stage, OPENBLOT_FIGURE_PNG, figurePng)
    await writeStaged(stage, OPENBLOT_FIGURE_SVG, embedPassportInSvg(args.svg, passportJsonText(embeddedCopy(passport))))
    const figureEntry = await entryOf(stage, OPENBLOT_FIGURE_PNG)
    passport.exportedFile = { name: 'figure.png', sizeBytes: figureEntry.sizeBytes, sha256: figureEntry.sha256 }
    await writeStaged(stage, OPENBLOT_PASSPORT, passportJsonText(passport))

    // ---- 3. per panel: the mapping and the box it covers in figure.png; grouped by source
    const recordOf = new Map(args.pngLayout.crops.map((c) => [c.cellId, c]))
    const inset = borderInsetPx(db, args.panelId, args.pngLayout.scale)
    const works = new Map<string, SourceWork>()
    for (const p of passport.panels) {
      const record = recordOf.get(p.cellId)
      if (!record || !p.rendered) {
        warnings.push(`${p.panel}: not drawn in the figure, left out of the package`)
        continue
      }
      const image = getImage(db, p.image.id)
      if (!image) throw new Error(`${p.panel}: its image is no longer in the library`)
      const sid = sourceIdOf(p.image.contentHash)
      let w = works.get(sid)
      if (!w) {
        w = { sourceId: sid, imageId: image.id, image, orientation: p.orientation.code, panels: [], passportIndex: p.sourceIndex }
        works.set(sid, w)
      }
      if (p.orientation.code !== w.orientation) throw new Error(`${p.panel}: locked at another orientation than the other panels of "${p.image.originalFileName}"; unlock the figure or export it again`)
      const mapping = panelMapping(record, args.pngLayout, p.crop.frame)
      const d = mapping.drawn
      const corners = [mapping.toSource(d.left, d.top), mapping.toSource(d.right, d.top), mapping.toSource(d.right, d.bottom), mapping.toSource(d.left, d.bottom)]
      w.panels.push({ panel: p, mapping, corners })
    }

    // ---- 4. per source: the region (crops + 10 %, plus the measured regions it lists), region.bin, preview.png
    const sources: OpenBlotSource[] = []
    const panels: OpenBlotPanel[] = []
    for (const w of works.values()) {
      const image = w.image
      const swapped = orientationSwapsAxes(w.orientation) !== orientationSwapsAxes(image.orientation)
      const fullW = swapped ? image.pixel_height : image.pixel_width
      const fullH = swapped ? image.pixel_width : image.pixel_height
      const all = w.panels.flatMap((p) => p.corners)
      let minX = Math.min(...all.map((c) => c.x))
      let maxX = Math.max(...all.map((c) => c.x))
      let minY = Math.min(...all.map((c) => c.y))
      let maxY = Math.max(...all.map((c) => c.y))
      const mx = (maxX - minX) * REGION_MARGIN
      const my = (maxY - minY) * REGION_MARGIN
      minX -= mx
      maxX += mx
      minY -= my
      maxY += my
      // quantification: only when the panel shows the image in its current orientation (the regions are stored in that space)
      const quantOn = w.orientation === image.orientation
      let quantRegions: QuantRegionRow[] = []
      let quantResults: Awaited<ReturnType<typeof getQuantResults>> = []
      const includedByPanel = new Map<string, QuantRegionRow[]>()
      if (quantOn && listQuantRegions(db, image.id).length > 0) {
        quantResults = await getQuantResults(db, projectRoot, image.id) // fills the cache as the Quantify table does
        quantRegions = listQuantRegions(db, image.id)
        const bg = quantRegions.find((r) => r.role === 'background') ?? null
        for (const p of w.panels) {
          const inside = quantRegions.filter((r) => {
            if (r.role !== 'signal') return false
            const c = polygonCornersFor(r.tool, JSON.parse(r.geometry_json))
            const cx = c.reduce((a, b) => a + b.x, 0) / c.length
            const cy = c.reduce((a, b) => a + b.y, 0) / c.length
            return pointInPolygon({ x: cx, y: cy }, p.corners)
          })
          if (inside.length === 0) continue
          const list = bg ? [...inside, bg] : inside
          includedByPanel.set(p.panel.cellId, list)
          for (const r of list) {
            const c = polygonCornersFor(r.tool, JSON.parse(r.geometry_json))
            minX = Math.min(minX, ...c.map((q) => q.x))
            maxX = Math.max(maxX, ...c.map((q) => q.x))
            minY = Math.min(minY, ...c.map((q) => q.y))
            maxY = Math.max(maxY, ...c.map((q) => q.y))
          }
        }
      }
      const rx = Math.max(0, Math.floor(minX))
      const ry = Math.max(0, Math.floor(minY))
      const rw = Math.max(1, Math.min(fullW, Math.ceil(maxX)) - rx)
      const rh = Math.max(1, Math.min(fullH, Math.ceil(maxY)) - ry)
      const raw = await readRawWindow(projectRoot, { ...image, orientation: w.orientation }, { minX: rx, maxX: rx + rw, minY: ry, maxY: ry + rh }, new Map(), { preserveDepth: true, keepNonFinite: true, nativeColourspace: true })
      if (raw.left !== rx || raw.top !== ry || raw.width !== rw || raw.height !== rh) throw new Error(`${image.original_filename}: the region read back as ${raw.width} x ${raw.height} at ${raw.left}, ${raw.top}, not ${rw} x ${rh} at ${rx}, ${ry}`)
      // alpha is not a reading: 2 -> 1 and 4 -> 3 channels
      const inCh = raw.channels
      const outCh: 1 | 3 = inCh >= 3 ? 3 : 1
      let samples = raw.pixels
      if (inCh !== outCh) {
        const n = raw.width * raw.height
        const ctor = samples.constructor as new (n: number) => Uint8Array | Uint16Array | Float32Array
        const stripped = new ctor(n * outCh)
        for (let i = 0; i < n; i++) for (let c = 0; c < outCh; c++) stripped[i * outCh + c] = samples[i * inCh + c]
        samples = stripped
      }
      const sampleType: OpenBlotSampleType = raw.depth === 'uchar' ? 'uint8' : raw.depth === 'ushort' ? 'uint16' : 'float32'
      const regionPath = `${sourceDir(w.sourceId)}/region.bin`
      await writeStaged(stage, regionPath, new Uint8Array(sampleBytes(samples)))
      const regionEntry = await entryOf(stage, regionPath)

      // preview.png: the whole oriented scan through the published display (the first panel's numbers), longest side at most 2,000 px, no boxes
      const first = w.panels[0].panel
      const display = { min: first.display.min, max: first.display.max, gamma: first.display.gamma, inverted: first.display.inverted }
      const bitmap = await displayBitmapCached(projectRoot, { ...image, orientation: w.orientation }, 'full', display, new Map(), w.orientation)
      const scale = Math.min(1, OPENBLOT_PREVIEW_MAX_EDGE / Math.max(bitmap.width, bitmap.height))
      const previewPath = `${sourceDir(w.sourceId)}/preview.png`
      const previewFull = path.join(stage, ...previewPath.split('/'))
      await sharp(Buffer.from(bitmap.rgba.buffer, bitmap.rgba.byteOffset, bitmap.rgba.byteLength), { raw: { width: bitmap.width, height: bitmap.height, channels: 4 } })
        .resize(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)), { fit: 'fill' })
        .removeAlpha()
        .png()
        .toFile(nativePath(previewFull))
      if (w.panels.some((p) => p.panel.display.min !== display.min || p.panel.display.max !== display.max || p.panel.display.gamma !== display.gamma || p.panel.display.inverted !== display.inverted)) {
        warnings.push(`${image.original_filename}: panels shown through different display numbers; preview.png uses those of ${first.panel}`)
      }

      const ps = passport.sources.find((s) => s.imageId === w.imageId)!
      const originalPath = ps.file!.fileName.slice(3)
      const det = image.saturation_value !== null ? { maxValue: image.saturation_value, maxValueKind: 'stated' as const } : image.nominal_max !== null ? { maxValue: image.nominal_max, maxValueKind: 'file-max' as const } : { maxValue: null, maxValueKind: 'unknown' as const }
      sources.push({
        sourceId: w.sourceId,
        original: { path: originalPath, fileName: ps.originalFileName, mediaType: ps.contentHashKind === 'svg-source' ? 'image/png' : image.mime_type, sizeBytes: ps.file!.sizeBytes, sha256: ps.file!.sha256 },
        channelIndex: ps.channelIndex,
        contentHash: ps.contentHash,
        fullSize: { width: fullW, height: fullH },
        orientation: first.orientation.words,
        acquisition: first.acquisition ? { ...first.acquisition } : null,
        detector: det,
        region: { path: regionPath, x: rx, y: ry, width: rw, height: rh, sampleType, channels: outCh, byteOrder: 'little', sha256: regionEntry.sha256 },
        preview: previewPath
      })

      // ---- 5. per panel: panel.png, recipe.json, quantification.json, MW markers
      for (const { panel: p, mapping } of w.panels) {
        const box = panelBox(mapping, figW, figH, inset)
        if (box.width < 1 || box.height < 1) throw new Error(`${p.panel}: the panel covers no whole pixel of the figure`)
        const dir = panelDir(p.cellId)
        await fsp.mkdir(path.join(stage, ...dir.split('/')), { recursive: true })
        await sharp(Buffer.from(args.png.buffer, args.png.byteOffset, args.png.byteLength))
          .extract({ left: box.x, top: box.y, width: box.width, height: box.height })
          .removeAlpha()
          .png()
          .toFile(nativePath(path.join(stage, ...dir.split('/'), 'panel.png')))
        const c = [mapping.toSource(box.x, box.y), mapping.toSource(box.x + box.width, box.y), mapping.toSource(box.x + box.width, box.y + box.height), mapping.toSource(box.x, box.y + box.height)]
        const recipe: OpenBlotRecipe = {
          space: 'region',
          steps: [
            {
              op: 'display',
              min: p.display.min,
              max: p.display.max,
              gamma: p.display.gamma,
              inverted: p.display.inverted,
              formula: DISPLAY_FORMULA,
              nonFinite: 'NaN and infinite samples become 0 (black), inverted or not'
            },
            {
              op: 'crop',
              corners: c.map((q) => [round(q.x - rx, 6), round(q.y - ry, 6)]) as RecipeCropStep['corners'],
              angleDeg: frameAngleDeg(p.crop.frame),
              outputWidth: box.width,
              outputHeight: box.height,
              sampling: 'bilinear', // replaced below by trilinear-mipmap when the panel is drawn smaller than its source
              pixelCentres: 'output pixel (i, j) samples the point corner0 + (corner1 - corner0) * (i + 0.5) / outputWidth + (corner3 - corner0) * (j + 0.5) / outputHeight; region sample (x, y) has its centre at (x + 0.5, y + 0.5)',
              edges: 'a sample outside the region repeats the nearest edge sample'
            }
          ],
          renderedAs: p.renderedAs,
          note: RECIPE_NOTE
        }
        const cropStep = recipe.steps[1] as RecipeCropStep
        if (sourcePixelsPerOutputPixel(cropStep) > 1) cropStep.sampling = 'trilinear-mipmap'
        await writeStaged(stage, `${dir}/recipe.json`, `${JSON.stringify(recipe, null, 2)}\n`)

        let quantPath: string | null = null
        const included = includedByPanel.get(p.cellId)
        if (included) {
          const white = image.quant_inverted === 1 ? (raw.depth === 'float' ? (await ensureImageStats(db, projectRoot, image.id)).dataMax : raw.depth === 'ushort' ? 65535 : 255) : null
          const ids = new Set(included.map((r) => r.id))
          const quant: OpenBlotQuantification = {
            regions: included.map((r) => ({
              entryNumber: r.role === 'background' ? null : r.entry_number,
              role: r.role,
              tool: r.tool,
              geometry: { corners: polygonCornersFor(r.tool, JSON.parse(r.geometry_json)).map((q) => [q.x - rx, q.y - ry] as [number, number]) },
              pixelCount: r.pixel_count,
              rawIntegratedDensity: r.raw_integrated_density,
              meanPerPixel: r.mean_per_pixel
            })),
            results: quantResults.filter((row) => ids.has(row.regionId)).map((row) => ({ ...row }) as Record<string, unknown>),
            rules: {
              inclusion:
                'A pixel is inside a region when its centre (x + 0.5, y + 0.5), in oriented source pixels (region pixel + region.x / region.y), is inside the polygon of the four corners by the even-odd crossing test: for each edge (a, b), with b the previous corner, the centre crosses it when (a.y > py) differs from (b.y > py) and px < (b.x - a.x) * (py - a.y) / (b.y - a.y) + a.x. Only the pixels of the window floor(min x) .. ceil(max x), floor(min y) .. ceil(max y) of the corners, clamped to the image, are tested, row by row.',
              background:
                'Background-subtracted value = raw integrated density - (the Background region\'s mean per pixel x the pixel count of the region). The image has at most one Background region; without one the value is empty.',
              value:
                'A pixel\'s value is its native sample (no display transfer, no resampling); a colour image that is not part of an image set uses the unweighted mean of its three channels; measured inverted (Dark bands): white - value; non-finite values are left out of the sum and the count; a region with fewer than minimumPixels pixels has no value.',
              quantInverted: image.quant_inverted === 1,
              white,
              collapseColour: image.image_set_id === null,
              minimumPixels: QUANT_MIN_REGION_PIXELS
            }
          }
          const statistics = await imageStatisticsFacts(db, projectRoot, image.id) // Prompt 305 (RS-5): the same record as the passport panel's
          if (statistics) quant.statistics = statistics.record
          quantPath = `${dir}/quantification.json`
          await writeStaged(stage, quantPath, `${JSON.stringify(quant, null, 2)}\n`)
        }

        // MW markers attached to the crop (mw_mark_crops) whose row the panel shows: their y in panel.png pixels (only in the image's current orientation, where the marks are stored)
        const annotationId = (db.prepare('SELECT crop_annotation_id AS a FROM figure_cells WHERE id = ?').get(p.cellId) as { a: string | null } | undefined)?.a ?? null
        const mwMarkers: OpenBlotPanel['mwMarkers'] = []
        if (annotationId && w.orientation === image.orientation) {
          const marks = db.prepare('SELECT m.* FROM mw_marks m JOIN mw_mark_crops c ON c.mw_mark_id = m.id WHERE c.annotation_id = ? ORDER BY m.position_y').all(annotationId) as Array<{ value_kda: number | null; value_unit: MwUnit; linked_group_id: string | null; position_x: number; position_y: number }>
          for (const mk of marks) {
            const { value: kda, unit } = groupValue(db, mk)
            const yInPanel = round(mapping.toFigure(mk.position_x, mk.position_y).Y - box.y, 2)
            if (kda === null || yInPanel < 0 || yInPanel > box.height) continue // a mark of the image whose row this panel does not show
            mwMarkers.push({ kda, ...(unit === 'kDa' ? {} : { unit }), yInPanel }) // Prompt 333: absent = kDa
          }
        }

        panels.push({
          panelId: p.cellId,
          cell: { row: p.grid.row, col: p.grid.column },
          rectInFigure: box,
          cropName: p.label.cropName,
          protein: p.label.protein,
          entryName: p.label.entryName,
          label: p.panel,
          sourceId: w.sourceId,
          recipe: `${dir}/recipe.json`,
          panelImage: `${dir}/panel.png`,
          quantification: quantPath,
          antibody: p.antibody ? { antibody: p.antibody.antibody, productCode: p.antibody.productCode, dilution: p.antibody.dilution, supplier: p.antibody.supplier, rrid: null } : null,
          mwMarkers,
          // DC-5 / DU-3: copied from the passport panel (P301 writes detectorClipping when counted, P302 duplicateOf when the image is a copy; absent = null)
          detectorClipping: p.detectorClipping ? ({ ...p.detectorClipping } satisfies OpenBlotDetectorClipping) : null,
          duplicateOf: p.duplicateOf ? ({ imageId: p.duplicateOf.imageId, name: p.duplicateOf.name, sameOriginal: true } satisfies OpenBlotDuplicateOf) : null
        })
      }
    }
    const order = new Map(passport.panels.map((p, i) => [p.cellId, i]))
    panels.sort((a, b) => (order.get(a.panelId) ?? 0) - (order.get(b.panelId) ?? 0))

    // ---- 6. the plain-words files, the hooks, then the metadata and openblot.json
    const hasViewer = (args.extraFiles ?? []).some((f) => f.path === OPENBLOT_VIEWER)
    await writeStaged(stage, OPENBLOT_README, readmeText({ figureName: passport.figure.name, appVersion: args.appVersion, createdAt, panelCount: panels.length, sourceCount: sources.length, licence: args.deposit.licence, hasViewer }))
    await writeStaged(stage, OPENBLOT_LICENSE, licenceText(args.deposit, now.getUTCFullYear()))
    for (const f of args.extraFiles ?? []) await stageApi.addFile(f.path, f.data)
    if (args.beforeFinalise) await args.beforeFinalise(stageApi)
    await writeStaged(stage, OPENBLOT_ZENODO, `${JSON.stringify(zenodoMetadata(args.deposit), null, 2)}\n`)
    const before = await listStaged(stage)
    if (before.some((f) => f === OPENBLOT_JSON || f === OPENBLOT_RO_CRATE || f.startsWith(OPENBLOT_SIGNATURE_DIR))) throw new Error('openblot.json, ro-crate-metadata.json and signature/ are written by the package itself')
    const crateFiles = await Promise.all(before.map(async (f) => ({ path: f, sizeBytes: (await fsp.stat(path.join(stage, ...f.split('/')))).size as number | null })))
    crateFiles.push({ path: OPENBLOT_JSON, sizeBytes: null })
    if (args.willAddSignature) crateFiles.push({ path: OPENBLOT_SIGNATURE, sizeBytes: null })
    await writeStaged(stage, OPENBLOT_RO_CRATE, `${JSON.stringify(roCrateMetadata(args.deposit, createdAt.slice(0, 10), crateFiles), null, 2)}\n`)

    const listed = (await listStaged(stage)).filter((f) => f !== OPENBLOT_JSON && !f.startsWith(OPENBLOT_SIGNATURE_DIR))
    const json: OpenBlotJson = {
      format: OPENBLOT_FORMAT,
      formatVersion: OPENBLOT_FORMAT_VERSION,
      packageId: args.packageId ?? crypto.randomUUID(),
      createdAt,
      createdWith: { app: 'BlotStudio', version: args.appVersion },
      figure: { id: passport.figure.id, name: passport.figure.name, legend: passport.legend.legendText, methods: passport.legend.methodsText, widthPx: figW, heightPx: figH, files: [OPENBLOT_FIGURE_PNG, OPENBLOT_FIGURE_SVG, OPENBLOT_PASSPORT] },
      panels,
      sources,
      files: await Promise.all(listed.map((f) => entryOf(stage, f))),
      passport: OPENBLOT_PASSPORT
    }
    await writeStaged(stage, OPENBLOT_JSON, `${JSON.stringify(json, null, 2)}\n`)
    if (args.afterOpenBlotJson) {
      await args.afterOpenBlotJson(stageApi, json)
      const after = await listStaged(stage)
      const unlisted = after.filter((f) => f !== OPENBLOT_JSON && !f.startsWith(OPENBLOT_SIGNATURE_DIR) && !listed.includes(f))
      if (unlisted.length > 0) throw new Error(`Files added after openblot.json must be under signature/: ${unlisted.join(', ')}`)
      const reread = JSON.parse(await fsp.readFile(path.join(stage, OPENBLOT_JSON), 'utf8')) as OpenBlotJson
      if (JSON.stringify(reread) !== JSON.stringify(json)) throw new Error('openblot.json was changed after it was written')
    }

    // ---- 7. the zip (openblot.json first), renamed into place, and its SHA-256 beside it
    const files = await listStaged(stage)
    const zipOrder = [OPENBLOT_JSON, ...files.filter((f) => f !== OPENBLOT_JSON)]
    await writePackageZip(stage, zipOrder, tempZip)
    await fsp.rm(args.zipPath, { force: true })
    await fsp.rename(tempZip, args.zipPath)
    const sha256 = await sha256Stream(args.zipPath)
    const sha256Path = `${args.zipPath}.sha256.txt`
    try {
      await fsp.writeFile(sha256Path, `${sha256}  ${path.basename(args.zipPath)}\n`, 'utf8')
    } catch (error) {
      warnings.push(`The .sha256.txt file was not written: ${reasonOf(error)}`)
    }
    return { zipPath: args.zipPath, sha256Path, sha256, sizeBytes: (await fsp.stat(args.zipPath)).size, json, warnings }
  } catch (error) {
    await fsp.rm(tempZip, { force: true }).catch(() => undefined)
    throw error
  } finally {
    await fsp.rm(base, { recursive: true, force: true }).catch(() => undefined)
  }
}
