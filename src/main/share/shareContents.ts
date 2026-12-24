// Prompt 273 (spec Rev 326 SH-1, SH-2, SH-10) - what a share holds, read from the open library (SELECT and file stats only; nothing is written): the chosen
// thing (a figure or several, a My Figures folder, an image, an image set, an image-browser folder) turned into seeds for the review package's closure
// (computeClosure: ONE function for both, with options), the counts and size the dialog shows, and the images whose stored file is missing (SH-10).
import fs from 'node:fs'
import path from 'node:path'
import type Database from 'better-sqlite3'
import { isLive } from '../db/liveImages'
import { computeClosure, type PackageClosure } from '../reviewPackage/packageLibrary'
import { resolveOriginalPathSync } from '../storage/originalFiles'
import { channelIndexPath } from '../import/formats/channelIndex'
import type { ShareMissingImage, ShareTarget } from '../../shared/shareTypes'

export interface ResolvedShare {
  name: string
  figureIds: string[] // in the order chosen (a folder: the tree's order)
  imageIds: string[] // image seeds (an image share, a set's channels, the images below a folder)
}

interface FsRow {
  id: string
  parent_id: string | null
  type: string
  name: string
  is_archived: number
  sort_order: number
}

// every live row below `folderId` (an archived row hides everything below it), in tree order
function liveDescendants(db: Database.Database, folderId: string): FsRow[] {
  const out: FsRow[] = []
  const walk = (parent: string): void => {
    const rows = db.prepare('SELECT id, parent_id, type, name, is_archived, sort_order FROM filesystem_items WHERE parent_id = ? ORDER BY sort_order, name').all(parent) as FsRow[]
    for (const r of rows) {
      if (r.is_archived === 1) continue
      out.push(r)
      if (r.type === 'folder' || r.type === 'imageSet') walk(r.id)
    }
  }
  walk(folderId)
  return out
}

function liveFigure(db: Database.Database, id: string): boolean {
  const row = db.prepare("SELECT fi.id FROM filesystem_items fi JOIN figure_panels fp ON fp.id = fi.id WHERE fi.id = ? AND fi.type = 'figurePanel' AND fp.is_template = 0").get(id)
  return row !== undefined && isLive(db, id)
}

function setChannels(db: Database.Database, setId: string): string[] {
  return (db.prepare('SELECT i.id FROM images i JOIN filesystem_items fi ON fi.id = i.id WHERE i.image_set_id = ? ORDER BY fi.sort_order, fi.name').all(setId) as Array<{ id: string }>)
    .map((r) => r.id)
    .filter((id) => isLive(db, id))
}

export function resolveShareTarget(db: Database.Database, target: ShareTarget): ResolvedShare {
  const name = String(target.name ?? '').trim() || 'Shared'
  switch (target.kind) {
    case 'figures':
      return { name, figureIds: [...new Set(target.figureIds.map(String))].filter((id) => liveFigure(db, id)), imageIds: [] }
    case 'images':
      return { name, figureIds: [], imageIds: [...new Set(target.imageIds.map(String))].filter((id) => isLive(db, id)) }
    case 'imageSet':
      return { name, figureIds: [], imageIds: setChannels(db, String(target.setId)) }
    case 'figureFolder':
    case 'imageFolder': {
      // both kinds take everything live below the folder: figures, images and the channels of sets (a My Figures folder simply holds no images)
      const rows = liveDescendants(db, String(target.folderId))
      const figureIds = rows.filter((r) => r.type === 'figurePanel' && liveFigure(db, r.id)).map((r) => r.id)
      const imageIds = rows.filter((r) => r.type === 'image').map((r) => r.id)
      for (const set of rows.filter((r) => r.type === 'imageSet')) for (const id of setChannels(db, set.id)) if (!imageIds.includes(id)) imageIds.push(id)
      return { name, figureIds, imageIds }
    }
    default:
      target satisfies never
      return { name, figureIds: [], imageIds: [] }
  }
}

export function shareClosure(db: Database.Database, resolved: ResolvedShare, everyChannel: boolean, leaveOut?: ReadonlySet<string>): PackageClosure {
  return computeClosure(db, resolved.figureIds, { everyChannel, imageIds: resolved.imageIds, ...(leaveOut ? { leaveOut } : {}) })
}

const baseName = (name: string): string => path.basename(String(name).replace(/\\/g, '/'))

// SH-10: the closure's images whose stored original cannot be found
export function missingImages(db: Database.Database, root: string, imageIds: readonly string[]): ShareMissingImage[] {
  const out: ShareMissingImage[] = []
  for (const id of imageIds) {
    const row = db.prepare('SELECT content_hash, original_filename FROM images WHERE id = ?').get(id) as { content_hash: string; original_filename: string } | undefined
    if (!row) continue
    if (resolveOriginalPathSync(root, id, row.content_hash) === null) out.push({ imageId: id, name: baseName(row.original_filename) })
  }
  return out
}

// SH-10: every crop and figure cell that needs a missing image, one plain line each (shown before `Share without them`)
export function droppedLines(db: Database.Database, figureIds: readonly string[], missing: readonly ShareMissingImage[]): string[] {
  const lines: string[] = []
  const missingIds = new Set(missing.map((m) => m.imageId))
  for (const m of missing) {
    const crops = db.prepare("SELECT id, entry_name, name FROM annotations WHERE image_id = ? ORDER BY created_at").all(m.imageId) as Array<{ id: string; entry_name: string; name: string }>
    lines.push(`"${m.name}"${crops.length > 0 ? ` and its ${crops.length} crop${crops.length === 1 ? '' : 's'}` : ''}`)
  }
  for (const fid of figureIds) {
    const title = (db.prepare('SELECT name FROM filesystem_items WHERE id = ?').get(fid) as { name: string } | undefined)?.name ?? 'figure'
    const cells = db
      .prepare(
        `SELECT c.id, c.content_type, c.text_value, a.image_id AS image_id, r.row_order AS row_order, c.column_start AS col FROM figure_cells c JOIN figure_rows r ON r.id = c.row_id
         LEFT JOIN annotations a ON a.id = c.crop_annotation_id WHERE r.panel_id = ?`
      )
      .all(fid) as Array<{ id: string; content_type: string; text_value: string | null; image_id: string | null; row_order: number; col: number }>
    let n = 0
    for (const c of cells) if (c.image_id && missingIds.has(c.image_id)) n++
    for (const c of cells) {
      if (c.content_type !== 'text' || !c.text_value || !c.text_value.includes('annotationId')) continue
      try {
        const ann = (JSON.parse(c.text_value) as { annotationId?: unknown }).annotationId
        const img = typeof ann === 'string' ? (db.prepare('SELECT image_id FROM annotations WHERE id = ?').get(ann) as { image_id: string } | undefined)?.image_id : undefined
        if (img && missingIds.has(img)) n++
      } catch {
        // plain text
      }
    }
    for (const s of db.prepare('SELECT style_json FROM panel_shapes WHERE panel_id = ?').all(fid) as Array<{ style_json: string }>) {
      try {
        const src = (JSON.parse(s.style_json) as { chart?: { sourceImageId?: unknown } }).chart?.sourceImageId
        if (typeof src === 'string' && missingIds.has(src)) lines.push(`"${title}": a chart (its image is missing)`)
      } catch {
        // not a chart
      }
    }
    if (n > 0) lines.push(`"${title}": ${n} cell${n === 1 ? '' : 's'} (left empty)`)
  }
  return lines
}

// the bytes of the raw files a share copies: each stored original and its companions (`.inf`, `.chan`)
export function rawFilesSize(db: Database.Database, root: string, imageIds: readonly string[]): number {
  let total = 0
  for (const id of imageIds) {
    const row = db.prepare('SELECT content_hash FROM images WHERE id = ?').get(id) as { content_hash: string } | undefined
    if (!row) continue
    const stored = resolveOriginalPathSync(root, id, row.content_hash)
    if (!stored) continue
    for (const f of [stored, path.join(path.dirname(stored), `${path.basename(stored, path.extname(stored))}.inf`), channelIndexPath(stored)]) {
      try {
        if (f === stored || fs.existsSync(f)) total += fs.statSync(f).size
      } catch {
        // gone in between: counted as 0
      }
    }
  }
  return total
}

// the set count the dialog shows: the image sets of the closure's images
export function closureSetCount(closure: PackageClosure): number {
  return closure.setIds.length
}
