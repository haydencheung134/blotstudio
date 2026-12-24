// Prompt 239 - small shared steps for the passport tests of IR-4 / IR-8 (passport-get-again, passport-decoder-version): a synthetic library in a temp folder,
// one-image imports, crops put into a figure, the export layout a renderer would measure. Never a user's library.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import type Database from 'better-sqlite3'
import { commitImport } from '../../src/main/import/importPipeline'
import { sha256Stream } from '../../src/main/import/hash'
import { createAnnotation } from '../../src/main/db/annotationRepository'
import { getPanelWithContents, insertCropIntoCell } from '../../src/main/db/figurePanelRepository'
import { encodeFloat32Tiff } from '../../src/main/import/tiffReader'
import { isLayoutVisible } from '../../src/shared/figureLayout'
import type { ExportLayoutRecord } from '../../src/shared/passport/passportTypes'
import type { AcceptedImageMimeType } from '../../src/shared/importTypes'

export const CELL_W = 100

export async function makeTiff16(file: string, w: number, h: number, value: (x: number, y: number) => number): Promise<void> {
  const data = new Uint16Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = value(x, y)
  await sharp(data, { raw: { width: w, height: h, channels: 1 } }).toColourspace('grey16').tiff({ compression: 'none' }).toFile(file)
}

export function makeFloatTiff(file: string, w: number, h: number, value: (x: number, y: number) => number): void {
  const data = new Float32Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = value(x, y)
  fs.writeFileSync(file, encodeFloat32Tiff(data, w, h))
}

export async function importOne(db: Database.Database, root: string, file: string, mimeType: AcceptedImageMimeType): Promise<string> {
  const r = await commitImport(db, root, [{ path: file, fileSizeBytes: fs.statSync(file).size, hash: await sha256Stream(file), mimeType }], null)
  if (r.importedCount !== 1) throw new Error(`import failed: ${file} ${JSON.stringify(r.failed)}`)
  return r.imageIds[0]
}

export function addCrop(db: Database.Database, panelId: string, rowIndex: number, imageId: string, geometry: { x: number; y: number; width: number; height: number; rotationDeg: number }): string {
  const ann = createAnnotation(db, { imageId, tool: 'rectangle', geometry })
  const c = getPanelWithContents(db, panelId)!
  const groups = new Map(c.groups.map((g) => [g.id, g]))
  const row = c.rows[rowIndex]
  const cell = c.cells.filter((x) => x.row_id === row.id && x.content_type === 'empty' && isLayoutVisible(x, groups)).sort((a, b) => a.column_start - b.column_start)[0]
  insertCropIntoCell(db, cell.id, ann.id, CELL_W)
  return cell.id
}

export function layoutOf(db: Database.Database, panelId: string, scale = 3): ExportLayoutRecord {
  const c = getPanelWithContents(db, panelId)!
  const groups = new Map(c.groups.map((g) => [g.id, g]))
  const rowIndex = new Map(c.rows.map((r, i) => [r.id, i]))
  const crops = c.cells
    .filter((x) => x.content_type === 'crop' && x.frame_height_px !== null && isLayoutVisible(x, groups))
    .map((x) => ({ cellId: x.id, rowIndex: rowIndex.get(x.row_id)!, columnStart: x.column_start, rect: { x: x.column_start * CELL_W, y: rowIndex.get(x.row_id)! * 60, width: CELL_W, height: x.frame_height_px! }, cellWidth: CELL_W, rendered: true }))
  return { scale, bleedLeft: 0, bleedTop: 0, widthPx: 300 * scale, heightPx: 200 * scale, crops, mwLabels: [] }
}

export async function whitePng(w = 90, h = 60): Promise<Uint8Array> {
  return new Uint8Array(await sharp({ create: { width: w, height: h, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } } }).png().toBuffer())
}

export const fileSha = (p: string): string => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')

// every file under a folder (relative path, forward slashes)
export function listFiles(dir: string): string[] {
  const out: string[] = []
  const walk = (d: string): void => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p)
      else out.push(path.relative(dir, p).split(path.sep).join('/'))
    }
  }
  walk(dir)
  return out.sort()
}

// the passport folders in `<library>/passports/` (the temporary ones start with a dot)
export function libraryPassportFolders(root: string): string[] {
  const dir = path.join(root, 'passports')
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((e) => !e.startsWith('.') && fs.statSync(path.join(dir, e)).isDirectory()).sort() : []
}
