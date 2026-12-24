import crypto from 'node:crypto'
import path from 'node:path'
import type Database from 'better-sqlite3'
import sharp from 'sharp'
import { mutate } from './mutate'
import type { ShapeIcon } from '../../shared/shapeIconTypes'
import { nativePath } from '../storage/longPath'

interface ShapeIconRow {
  id: string
  name: string
  mime_type: 'image/png'
  width: number
  height: number
  data: Buffer
  created_at: string
}

function toShapeIcon(row: ShapeIconRow): ShapeIcon {
  return {
    id: row.id,
    name: row.name,
    mimeType: row.mime_type,
    width: row.width,
    height: row.height,
    thumbnailDataUrl: `data:image/png;base64,${row.data.toString('base64')}`,
    createdAt: row.created_at
  }
}

export function listShapeIcons(db: Database.Database): ShapeIcon[] {
  return (db.prepare('SELECT * FROM shape_icons ORDER BY created_at').all() as ShapeIconRow[]).map(toShapeIcon)
}

// A shape icon is deliberately normalised once to PNG. The source file is never retained, and
// no duplicate-hash lookup runs here: icons are a private palette, not image-library entries.
export async function createShapeIconFromPath(db: Database.Database, filePath: string): Promise<ShapeIcon> {
  const { data, info } = await sharp(nativePath(filePath)).rotate().png().toBuffer({ resolveWithObject: true })
  if (!info.width || !info.height) throw new Error('Could not read icon dimensions.')

  const id = crypto.randomUUID()
  const createdAt = new Date().toISOString()
  const name = path.basename(filePath, path.extname(filePath)) || 'Icon'
  mutate(db, 'shape_icons', id, () =>
    db
      .prepare('INSERT INTO shape_icons (id, name, mime_type, width, height, data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, name, 'image/png', info.width, info.height, data, createdAt)
  )
  return toShapeIcon({ id, name, mime_type: 'image/png', width: info.width, height: info.height, data, created_at: createdAt })
}

export function getShapeIconPngData(db: Database.Database, id: string): ArrayBuffer | undefined {
  const row = db.prepare('SELECT data FROM shape_icons WHERE id = ?').get(id) as { data: Buffer } | undefined
  if (!row) return undefined
  return row.data.buffer.slice(row.data.byteOffset, row.data.byteOffset + row.data.byteLength) as ArrayBuffer
}

export function deleteShapeIcon(db: Database.Database, id: string): void {
  mutate(db, 'shape_icons', id, () => db.prepare('DELETE FROM shape_icons WHERE id = ?').run(id))
}
