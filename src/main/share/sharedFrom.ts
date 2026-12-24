// Prompt 274 (SH-6) - the `Shared from <library> on <date>` record of one image, image set or figure (null = not added from a share). Read by the info / details line
// (share:sharedFrom) and the passport (`sharedFrom`, an optional field). A library without the v33 table (a package cache copy before its migration) has none.
import type Database from 'better-sqlite3'
import type { SharedFromRecord } from '../../shared/shareTypes'

export function sharedFromOf(db: Database.Database, itemId: string): SharedFromRecord | null {
  const has = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'shared_from'").get() !== undefined
  if (!has) return null
  const row = db.prepare('SELECT share_id, source_library, shared_at, added_at, original_id, sha256 FROM shared_from WHERE item_id = ? ORDER BY added_at DESC LIMIT 1').get(itemId) as
    | { share_id: string; source_library: string; shared_at: string; added_at: string; original_id: string; sha256: string | null }
    | undefined
  return row ? { shareId: row.share_id, sourceLibrary: row.source_library, sharedAt: row.shared_at, addedAt: row.added_at, originalId: row.original_id, sha256: row.sha256 } : null
}
