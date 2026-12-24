// Prompt 229 (spec 10D AI-4, AI-11) - the server's own read model of a library's folders and items, from ONE read of filesystem_items per call.
// The app's repositories cannot be reused here: most of them import mutate() or file decoders in the same module (AI-14), so the server reads named
// columns with its own SQL. Recycle Bin rules as liveImages.ts (IM-4): an item is live when its own row and every folder above it are not archived; an image
// in a set lives where its set lives (deleting a set archives only the set's row). The folder path is library-relative, names joined by ' / ' (as the app).
import type Database from 'better-sqlite3'
import { userText } from './result'

export type FsType = 'folder' | 'image' | 'imageSet' | 'figurePanel' | 'figurePanelTemplate'

export interface FsRow {
  id: string
  parentId: string | null
  type: FsType
  name: string
  archived: number
  sortOrder: number
  createdAt: string
  lastEditedAt: string
  imageSetId: string | null
  channelSlot: string | null
}

export class LibraryIndex {
  readonly rows = new Map<string, FsRow>()
  private readonly chainLive = new Map<string, boolean>()

  constructor(db: Database.Database) {
    const all = db
      .prepare(
        `SELECT f.id, f.parent_id AS parentId, f.type, f.name, f.is_archived AS archived, f.sort_order AS sortOrder, f.created_at AS createdAt, f.last_edited_at AS lastEditedAt,
                i.image_set_id AS imageSetId, i.channel_slot AS channelSlot
         FROM filesystem_items f LEFT JOIN images i ON i.id = f.id`
      )
      .all() as FsRow[]
    for (const row of all) this.rows.set(row.id, row)
  }

  // the row and every folder above it are live (a missing parent is the root, as ON DELETE SET NULL leaves it)
  private liveFrom(id: string | null): boolean {
    const seen: string[] = []
    let cursor = id
    let live = true
    while (cursor !== null) {
      const known = this.chainLive.get(cursor)
      if (known !== undefined) {
        live = known
        break
      }
      if (seen.includes(cursor)) {
        live = false
        break
      }
      seen.push(cursor)
      const row = this.rows.get(cursor)
      if (!row) break
      if (row.archived !== 0) {
        live = false
        break
      }
      cursor = row.parentId
    }
    for (const s of seen) this.chainLive.set(s, live)
    return live
  }

  // the folder an item is shown in (an image of a set: the set's folder)
  locationOf(row: FsRow): string | null {
    if (row.type === 'image' && row.imageSetId !== null && this.rows.has(row.imageSetId)) return this.rows.get(row.imageSetId)!.parentId
    return row.parentId
  }

  isLive(id: string): boolean {
    const row = this.rows.get(id)
    if (!row || row.archived !== 0) return false
    if (row.type === 'image' && row.imageSetId !== null && this.rows.has(row.imageSetId)) return this.liveFrom(row.imageSetId)
    return this.liveFrom(row.parentId)
  }

  liveOfType(id: string, types: readonly FsType[]): FsRow | null {
    const row = this.rows.get(id)
    return row && types.includes(row.type) && this.isLive(id) ? row : null
  }

  // the library-relative path of a folder ('' = the library's top level); never a file system path
  folderPath(folderId: string | null): string {
    const names: string[] = []
    const seen = new Set<string>()
    let cursor = folderId
    while (cursor !== null && !seen.has(cursor)) {
      seen.add(cursor)
      const row = this.rows.get(cursor)
      if (!row) break
      names.unshift(row.name)
      cursor = row.parentId
    }
    return names.join(' / ')
  }

  // the live children shown under a folder (null = top level) or under a set (its channels), in the app's default order: folders first, then sort_order, name
  childrenOf(parent: FsRow | null): FsRow[] {
    const out: FsRow[] = []
    if (parent && parent.type === 'imageSet') {
      for (const row of this.rows.values()) if (row.type === 'image' && row.imageSetId === parent.id && row.archived === 0) out.push(row)
      return out.sort((a, b) => (a.channelSlot ?? '').localeCompare(b.channelSlot ?? '', undefined, { numeric: true }) || a.name.localeCompare(b.name))
    }
    const parentId = parent ? parent.id : null
    for (const row of this.rows.values()) {
      if (row.archived !== 0) continue
      if (row.type === 'image' && row.imageSetId !== null && this.rows.has(row.imageSetId)) continue // shown under its set
      if ((row.parentId !== null && this.rows.has(row.parentId) ? row.parentId : null) !== parentId) continue
      out.push(row)
    }
    const rank = (r: FsRow): number => (r.type === 'folder' ? 0 : 1)
    return out.sort((a, b) => rank(a) - rank(b) || a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id))
  }

  countLive(types: readonly FsType[]): number {
    let n = 0
    for (const row of this.rows.values()) if (types.includes(row.type) && this.isLive(row.id)) n++
    return n
  }
}

// the live figures (and templates) with a cell holding one of these crops (a crop of a set is a linked group: a cell using any sibling counts, as the app's `Go to figure`)
export function figuresUsingCrops(db: Database.Database, index: LibraryIndex, cropIds: readonly string[]): Array<Record<string, unknown>> {
  if (cropIds.length === 0) return []
  const ids = new Set(cropIds)
  const groups = db.prepare(`SELECT DISTINCT linked_group_id AS g FROM annotations WHERE linked_group_id IS NOT NULL AND id IN (${cropIds.map(() => '?').join(', ')})`).all(...cropIds) as Array<{ g: string }>
  const sibling = db.prepare('SELECT id FROM annotations WHERE linked_group_id = ?')
  for (const { g } of groups) for (const r of sibling.all(g) as Array<{ id: string }>) ids.add(r.id)
  const list = [...ids]
  const rows = db
    .prepare(
      `SELECT DISTINCT r.panel_id AS panelId FROM figure_cells c JOIN figure_rows r ON r.id = c.row_id
       WHERE c.content_type = 'crop' AND c.crop_annotation_id IN (${list.map(() => '?').join(', ')})`
    )
    .all(...list) as Array<{ panelId: string }>
  return rows
    .map((r) => index.liveOfType(r.panelId, ['figurePanel', 'figurePanelTemplate']))
    .filter((r): r is FsRow => r !== null)
    .sort((a, b) => Number(a.type === 'figurePanelTemplate') - Number(b.type === 'figurePanelTemplate') || (a.lastEditedAt < b.lastEditedAt ? 1 : a.lastEditedAt > b.lastEditedAt ? -1 : 0))
    .map((r) => ({ id: r.id, title: userText(r.name), ...(r.type === 'figurePanelTemplate' ? { template: true } : {}) }))
}
