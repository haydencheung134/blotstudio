// §8.3.4.2 retention ("Option A"): a replaced / undone-away original is kept only while some history
// entry can still reach it. A versioned original (and its renditions) is deleted when it is referenced
// neither by an `images` row nor by any history row's before_json / after_json. Idempotent, and it
// only ever looks at versioned names. A legacy `<imageId>.<ext>` original becomes a versioned name the first
// time its image is replaced (it is renamed), after which it is retired like any other version; an image
// that was never replaced keeps its legacy file untouched.
import type Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'
import { hasPendingOriginals, hash12, isPendingOriginal, originalKey, originalsDir, parseVersionedName, renditionsRoot } from './originalFiles'
import { onHistoryRowsRemoved } from '../db/mutate'
import { mayDeleteOriginals } from './originalsGuard'

function collectReferencedKeys(db: Database.Database): Set<string> {
  const keys = new Set<string>()
  const add = (row: { id?: unknown; content_hash?: unknown } | null): void => {
    if (row && typeof row.id === 'string' && typeof row.content_hash === 'string') keys.add(`${row.id}:${hash12(row.content_hash)}`)
  }
  for (const row of db.prepare('SELECT id, content_hash FROM images').all() as Array<{ id: string; content_hash: string }>) add(row)
  const history = db.prepare("SELECT before_json, after_json FROM history WHERE table_name = 'images'").all() as Array<{
    before_json: string | null
    after_json: string | null
  }>
  for (const entry of history) {
    for (const json of [entry.before_json, entry.after_json]) {
      if (json) add(JSON.parse(json) as { id?: unknown; content_hash?: unknown })
    }
  }
  return keys
}

function removeQuietly(target: string): void {
  try {
    fs.rmSync(target, { recursive: true, force: true })
  } catch {
    // a file that cannot be removed now is retried by the next sweep
  }
}

export interface SweepResult {
  deleted: string[]
  // Prompt 256 (RS-5): why nothing was deleted this time (another copy of the database in the folder); the next sweep tries again
  skipped?: string
}

export function sweepUnreachableOriginals(db: Database.Database, projectRoot: string): SweepResult {
  const deleted: string[] = []
  // RS-5: never while another project*.sqlite shares this assets folder (it may reference files this database does not), see originalsGuard.ts
  const allowed = mayDeleteOriginals(projectRoot)
  if (!allowed.ok) return { deleted, skipped: allowed.reason }
  const dir = originalsDir(projectRoot)
  let entries: string[]
  try {
    entries = fs.readdirSync(dir)
  } catch {
    return { deleted }
  }
  const versioned = entries.filter((name) => parseVersionedName(name) !== null)
  const stray = hasPendingOriginals() ? [] : entries.filter((name) => name.includes('.replace-tmp'))
  for (const name of stray) removeQuietly(path.join(dir, name))
  if (versioned.length === 0) return { deleted }

  const referenced = collectReferencedKeys(db)
  for (const name of versioned) {
    const parsed = parseVersionedName(name)!
    const key = `${parsed.imageId}:${parsed.hash12}`
    if (referenced.has(key) || isPendingOriginal(key)) continue
    removeQuietly(path.join(dir, name))
    removeQuietly(path.join(renditionsRoot(projectRoot, parsed.imageId), `r${parsed.hash12}`))
    deleted.push(name)
  }
  // Renditions whose original is gone (e.g. a hand-deleted original) are left alone: only paired deletion.
  return { deleted }
}

// Sweep when history rows that mention images are pruned / discarded, and once now.
export function registerOriginalsSweep(db: Database.Database, projectRoot: string): void {
  onHistoryRowsRemoved(db, () => {
    try {
      sweepUnreachableOriginals(db, projectRoot)
    } catch {
      // retention is housekeeping: it must never fail the user's edit
    }
  })
  try {
    sweepUnreachableOriginals(db, projectRoot)
  } catch {
    // see above
  }
}

export { originalKey }
