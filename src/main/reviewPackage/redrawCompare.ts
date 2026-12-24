// Prompt 236 (spec Rev 310 IR-2) - `Re-draw and compare`, main side. The renderer draws each figure again from the open package's library with the export code
// (exportPanelToPng, the function that drew `standard/<figure>.png`) and sends the PNG here; this file finds the package's own PNG for that figure (through the
// passport.json beside it in `standard/`), decodes both to RGBA and applies the shared rule (src/shared/redrawCompare.ts). READ ONLY: the package's cache folder
// and its database are only read (no file is written, no statement runs). Electron-free so the verify scripts drive it.
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { REVIEW_PACKAGE_STANDARD_DIR } from '../../shared/reviewPackageTypes'
import { compareFigurePixels, differencesPicture, imageAreasFromLayout, type FigureCompareResult, type RgbaPixels } from '../../shared/redrawCompare'
import type { ExportLayoutRecord } from '../../shared/passport/passportTypes'

export interface StandardFigure {
  panelId: string
  name: string
  pngPath: string | null // null: the passport names no PNG, or the file is not there
}

// Every figure the package's `standard/` folder holds: each passport folder's passport.json names its figure and the PNG it describes.
export async function listStandardFigures(cacheDir: string): Promise<StandardFigure[]> {
  const standard = path.join(cacheDir, REVIEW_PACKAGE_STANDARD_DIR)
  let entries: fs.Dirent[]
  try {
    entries = await fsp.readdir(standard, { withFileTypes: true })
  } catch {
    return []
  }
  const out: StandardFigure[] = []
  const seen = new Set<string>()
  for (const e of entries) {
    if (!e.isDirectory()) continue
    let json: { figure?: { id?: unknown; name?: unknown }; exportedFile?: { name?: unknown } | null }
    try {
      json = JSON.parse(await fsp.readFile(path.join(standard, e.name, 'passport.json'), 'utf8'))
    } catch {
      continue
    }
    const panelId = typeof json.figure?.id === 'string' ? json.figure.id : null
    if (!panelId || seen.has(panelId)) continue
    seen.add(panelId)
    const fileName = typeof json.exportedFile?.name === 'string' ? path.basename(json.exportedFile.name) : null
    const pngPath = fileName && /\.png$/i.test(fileName) && fs.existsSync(path.join(standard, fileName)) ? path.join(standard, fileName) : null
    out.push({ panelId, name: typeof json.figure?.name === 'string' && json.figure.name.trim() ? json.figure.name : fileName ?? e.name, pngPath })
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
}

async function decodeRgba(input: Buffer | string): Promise<RgbaPixels> {
  const { data, info } = await sharp(input).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  if (info.channels !== 4) throw new Error(`unexpected channel count ${info.channels}`)
  return { width: info.width, height: info.height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) }
}

export type FigureCompareOutcome =
  | { ok: true; result: FigureCompareResult; differencesPng: Uint8Array | null }
  | { ok: false; reason: string }

// One figure: the re-drawn PNG (bytes from the renderer) against the package's PNG. The differences picture is made only when the sizes agree and pixels differ.
export async function compareWithStandard(figure: StandardFigure, redrawnPng: Uint8Array, layout: ExportLayoutRecord | null): Promise<FigureCompareOutcome> {
  if (!figure.pngPath) return { ok: false, reason: 'the package holds no PNG for this figure' }
  let redrawn: RgbaPixels
  let fromPackage: RgbaPixels
  try {
    redrawn = await decodeRgba(Buffer.from(redrawnPng.buffer, redrawnPng.byteOffset, redrawnPng.byteLength))
  } catch {
    return { ok: false, reason: 'the figure drawn again could not be read' }
  }
  try {
    fromPackage = await decodeRgba(await fsp.readFile(figure.pngPath)) // read into memory: sharp keeps no handle on the package's file
  } catch {
    return { ok: false, reason: "the package's PNG could not be read" }
  }
  const areas = layout ? imageAreasFromLayout(layout, redrawn.width, redrawn.height) : []
  const result = compareFigurePixels(redrawn, fromPackage, areas)
  let differencesPng: Uint8Array | null = null
  if (!result.sizeDiffers && result.differingPixels > 0) {
    const pic = differencesPicture(redrawn, fromPackage)
    differencesPng = new Uint8Array(await sharp(Buffer.from(pic.data.buffer, pic.data.byteOffset, pic.data.byteLength), { raw: { width: pic.width, height: pic.height, channels: 4 } }).png().toBuffer())
  }
  return { ok: true, result, differencesPng }
}
