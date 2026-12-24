// IM-4 (Prompt 154) - "is this image LIVE?" The Recycle Bin hides an image in three ways, and only the first is the image's own row: its own `filesystem_items` row is archived, the IMAGE
// SET it belongs to is archived (deleting a set archives only the set's row - its channels keep is_archived = 0), or an ancestor FOLDER is archived (the same). A duplicate check that
// looked only at the image's own row therefore called the channels of a deleted set or folder `already in the library`, although nothing is visible. Every duplicate check uses this.
import type Database from 'better-sqlite3'

export interface BinHider {
  id: string
  name: string
  type: string // 'image' | 'imageSet' | 'folder' | 'figurePanel' ...
}

// The archived entry that hides this image (its own row, then its set's chain, nearest first), or null when the image is live.
export function archivedHider(db: Database.Database, imageId: string): BinHider | null {
  const image = db.prepare('SELECT image_set_id AS setId FROM images WHERE id = ?').get(imageId) as { setId: string | null } | undefined
  const starts = [imageId, ...(image?.setId ? [image.setId] : [])]
  for (const start of starts) {
    const visited = new Set<string>()
    let cursor: string | null = start
    while (cursor !== null && !visited.has(cursor)) {
      visited.add(cursor)
      const row = db.prepare('SELECT id, name, type, parent_id AS parentId, is_archived AS archived FROM filesystem_items WHERE id = ?').get(cursor) as
        | { id: string; name: string; type: string; parentId: string | null; archived: number }
        | undefined
      if (!row) break
      if (row.archived === 1) return { id: row.id, name: row.name, type: row.type }
      cursor = row.parentId
    }
  }
  return null
}
export function isLive(db: Database.Database, imageId: string): boolean {
  return archivedHider(db, imageId) === null
}

export interface HashMatch {
  id: string
  imageSetId: string | null
}
export interface BinnedMatch extends HashMatch {
  imageName: string | null
  hider: BinHider
}
// The oldest LIVE image holding these bytes.
export function findLiveByHash(db: Database.Database, hash: string): HashMatch | null {
  const rows = db.prepare('SELECT id, image_set_id AS imageSetId FROM images WHERE content_hash = ? ORDER BY uploaded_at').all(hash) as HashMatch[]
  return rows.find((row) => isLive(db, row.id)) ?? null
}
// A match found ONLY in the Recycle Bin (no live image holds the bytes): the entry that hides it (a set, a folder or the image itself) is what `Restore` brings back.
export function findBinnedByHash(db: Database.Database, hash: string): BinnedMatch | null {
  const rows = db.prepare('SELECT id, image_set_id AS imageSetId FROM images WHERE content_hash = ? ORDER BY uploaded_at').all(hash) as HashMatch[]
  if (rows.some((row) => isLive(db, row.id))) return null
  for (const row of rows) {
    const hider = archivedHider(db, row.id)
    if (hider) {
      const name = (db.prepare('SELECT name FROM filesystem_items WHERE id = ?').get(row.id) as { name: string } | undefined)?.name ?? null
      return { ...row, imageName: name, hider }
    }
  }
  return null
}
