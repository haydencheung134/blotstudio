// Prompt 302 (spec Rev 337 DU-3) - read only (the MCP server and the passport collectors reach it): the `Copy of "<name>"` record of an image.
import type Database from 'better-sqlite3'
import { isLive } from './liveImages'

// DU-3: the record a copy shows (`Copy of "<name>"` / `Copy of a deleted image`) and the passport's `duplicateOf`. null = not a copy. `name` null = the original is gone.
export interface DuplicateOfRecord {
  imageId: string | null
  name: string | null
}
export function duplicateOfRecord(db: Database.Database, imageId: string): DuplicateOfRecord | null {
  const columns = db.prepare('PRAGMA table_info(images)').all() as Array<{ name: string }>
  if (!columns.some((c) => c.name === 'duplicate_of_image_id')) return null
  const row = db.prepare('SELECT duplicate_of_image_id AS of FROM images WHERE id = ?').get(imageId) as { of: string | null } | undefined
  if (!row?.of) return null // not a copy (or its original was deleted for good: the column is SET NULL then, and nothing records that it was one)
  const original = db.prepare('SELECT name FROM filesystem_items WHERE id = ?').get(row.of) as { name: string } | undefined
  // an original in the Recycle Bin (its own row, its set or a folder above it) counts as deleted
  return { imageId: row.of, name: original && isLive(db, row.of) ? original.name : null }
}
