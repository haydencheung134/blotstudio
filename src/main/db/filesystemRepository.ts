import type Database from 'better-sqlite3'
import { randomUUID } from 'node:crypto'
import type {
  ArchiveCropWarning,
  ArchiveManyOptions,
  FilesystemItemRow,
  FilesystemReorderPlacement,
  MoveManyResult,
  ReorderResult,
  TrashItemRow
} from '../../shared/filesystemTypes'
import { compareDefaultFilesystemItems, filesystemTypeRank } from '../../shared/filesystemOrder'
import { encodeEntityId, mutate, mutateMany, nextCanonicalFigureEditedAt, type MutationChange } from './mutate'
import { planSetMemberCropRemovalChanges, planSetMembershipChanges } from './imageSetRepository'
import { assertCropsDeletable } from './lockGate'
import { planAntibodyDelete } from './cropAntibodyRepository'

function nowIso(): string {
  return new Date().toISOString()
}

function activeArchiveItemIds(db: Database.Database, ids: readonly string[]): string[] {
  return [...new Set(ids)].filter((id) => db.prepare('SELECT 1 FROM filesystem_items WHERE id = ? AND is_archived = 0').get(id) !== undefined)
}

interface ArchiveCropPlan {
  crops: ArchiveCropWarning[]
  annotationIds: string[]
}

// §12.3 — determine the crop entities that lose their final LIVE channel after this archive
// batch. The preflight deliberately keeps this independent of the archive mutation so a dialog
// can be shown without creating a history step. A non-set crop is its own one-row region; a
// linked crop region is affected only when every non-orphaned sibling is being archived (or is
// already archived).
function planArchiveCropWarning(db: Database.Database, archiveIds: readonly string[]): ArchiveCropPlan {
  if (archiveIds.length === 0) return { crops: [], annotationIds: [] }

  const placeholders = archiveIds.map(() => '?').join(', ')
  const localRows = db.prepare(
    `SELECT a.id, a.name, a.linked_group_id
     FROM annotations a
     JOIN filesystem_items f ON f.id = a.image_id
     WHERE a.image_id IN (${placeholders}) AND a.is_orphaned = 0 AND f.is_archived = 0
     ORDER BY a.created_at, a.id`
  ).all(...archiveIds) as Array<{ id: string; name: string; linked_group_id: string | null }>

  const affectedRegionIds = new Set<string>()
  const checkedRegionIds = new Set<string>()
  for (const row of localRows) {
    if (row.linked_group_id === null || checkedRegionIds.has(row.linked_group_id)) continue
    checkedRegionIds.add(row.linked_group_id)
    const survivingSibling = db.prepare(
      `SELECT 1
       FROM annotations a
       JOIN filesystem_items f ON f.id = a.image_id
       WHERE a.linked_group_id = ?
         AND a.is_orphaned = 0
         AND f.is_archived = 0
         AND a.image_id NOT IN (${placeholders})
       LIMIT 1`
    ).get(row.linked_group_id, ...archiveIds)
    if (survivingSibling === undefined) affectedRegionIds.add(row.linked_group_id)
  }

  const crops = localRows
    .filter((row) => row.linked_group_id === null || affectedRegionIds.has(row.linked_group_id))
    .map(({ id, name }) => ({ id, name }))
  const annotationIds = new Set<string>()
  for (const row of localRows) {
    if (row.linked_group_id === null) {
      annotationIds.add(row.id)
      continue
    }
    if (!affectedRegionIds.has(row.linked_group_id)) continue
    const regionRows = db.prepare('SELECT id FROM annotations WHERE linked_group_id = ?').all(row.linked_group_id) as Array<{ id: string }>
    for (const regionRow of regionRows) annotationIds.add(regionRow.id)
  }
  return { crops, annotationIds: [...annotationIds] }
}

// §12.3's dialog preflight. The actual discard path recomputes this immediately before its
// mutation, so the action never trusts renderer-side ids or a stale warning response.
export function getArchiveCropWarnings(db: Database.Database, ids: readonly string[]): ArchiveCropWarning[] {
  return planArchiveCropWarning(db, activeArchiveItemIds(db, ids)).crops
}

// Mirrors annotationRepository's crop-deletion planning because this archive command must retain
// every dependent row in the SAME mutateMany() history step. It is intentionally local: the
// archive repository owns the composite Trash operation and must not make a second mutation to
// invoke another repository's public operation.
function planArchiveCropDeletionChanges(db: Database.Database, annotationIds: readonly string[]): MutationChange[] {
  const ids = [...new Set(annotationIds)]
  if (ids.length === 0) return []
  assertCropsDeletable(db, ids) // Prompt 178 (LK-1)
  const placeholders = ids.map(() => '?').join(', ')
  const cells = db.prepare(
    `SELECT id FROM figure_cells WHERE crop_annotation_id IN (${placeholders})`
  ).all(...ids) as Array<{ id: string }>
  const tags = db.prepare(`SELECT annotation_id, tag_id FROM annotation_tags WHERE annotation_id IN (${placeholders})`).all(...ids) as Array<{ annotation_id: string; tag_id: string }>
  const hidden = db.prepare(`SELECT annotation_id, image_id FROM annotation_hidden_channels WHERE annotation_id IN (${placeholders})`).all(...ids) as Array<{ annotation_id: string; image_id: string }>
  const markLinks = db.prepare(`SELECT mw_mark_id, annotation_id FROM mw_mark_crops WHERE annotation_id IN (${placeholders})`).all(...ids) as Array<{ mw_mark_id: string; annotation_id: string }>
  return [
    ...cells.map((cell) => ({ tableName: 'figure_cells', entityId: cell.id, updateFn: () => db.prepare("UPDATE figure_cells SET content_type='empty', crop_annotation_id=NULL, crop_frame_json=NULL, frame_height_px=NULL WHERE id=?").run(cell.id) })),
    ...tags.map((tag) => ({ tableName: 'annotation_tags', entityId: encodeEntityId('annotation_tags', tag), updateFn: () => {} })),
    ...planAntibodyDelete(db, ids), // Prompt 191 (AB-6)
    ...hidden.map((row) => ({ tableName: 'annotation_hidden_channels', entityId: encodeEntityId('annotation_hidden_channels', row), updateFn: () => {} })),
    ...markLinks.map((row) => ({ tableName: 'mw_mark_crops', entityId: encodeEntityId('mw_mark_crops', row), updateFn: () => {} })),
    ...ids.map((id) => ({ tableName: 'annotations', entityId: id, updateFn: () => db.prepare('DELETE FROM annotations WHERE id = ?').run(id) }))
  ]
}

// §7.3 Delete is a soft-delete flag; children are not physically touched — callers filter
// is_archived=0 recursively (see flattenVisibleTree in the renderer), so an archived folder's
// still-active children simply become unreachable from any visible root.
//
// LEFT JOINs images.image_set_id (null for non-image rows) so the tree can render set membership
// (§7.3.1) without a second query — same single listing channel,
// just enriched, not a parallel one. §7.1.2 adds `tags` the same way: an image row's derived tag
// string is the alphabetically-joined DISTINCT union of annotation tags and image-owned tags;
// folder rows use their own filesystem_folder_tags; a figurePanel/figurePanelTemplate row's is
// that panel's own figure_panel_tags directly; imageSet rows (and any row with none) get '' via
// the outer COALESCE. Each
// per-type branch pre-sorts (COLLATE NOCASE, matching tags.name's own declared collation and the
// spec's own worked example "control, GAPDH") in a subquery before GROUP_CONCAT, rather than
// relying on GROUP_CONCAT's own ORDER BY clause (SQLite 3.44+ only) — the subquery-then-concat
// form has always been the portable way to get an ordered GROUP_CONCAT.
export function listActiveItems(db: Database.Database): FilesystemItemRow[] {
  return db
    .prepare(
      `SELECT f.*, i.image_set_id AS image_set_id, i.channel_slot AS channel_slot,
         COALESCE(
           CASE
             WHEN f.type = 'image' THEN (
               SELECT GROUP_CONCAT(name, ', ') FROM (
                 SELECT DISTINCT t.name AS name
                 FROM annotations a
                 JOIN annotation_tags at ON at.annotation_id = a.id
                 JOIN tags t ON t.id = at.tag_id
                 WHERE a.image_id = f.id
                 UNION
                 SELECT DISTINCT t.name AS name
                 FROM filesystem_image_tags fit
                 JOIN tags t ON t.id = fit.tag_id
                 WHERE fit.image_id = f.id
                 ORDER BY t.name COLLATE NOCASE
               )
             )
             WHEN f.type = 'folder' THEN (
               SELECT GROUP_CONCAT(name, ', ') FROM (
                 SELECT DISTINCT t.name AS name
                 FROM filesystem_folder_tags fft
                 JOIN tags t ON t.id = fft.tag_id
                 WHERE fft.folder_id = f.id
                 ORDER BY t.name COLLATE NOCASE
               )
             )
             WHEN f.type IN ('figurePanel', 'figurePanelTemplate') THEN (
               SELECT GROUP_CONCAT(name, ', ') FROM (
                 SELECT DISTINCT t.name AS name
                 FROM figure_panel_tags fpt
                 JOIN tags t ON t.id = fpt.tag_id
                 WHERE fpt.panel_id = f.id
                 ORDER BY t.name COLLATE NOCASE
               )
             )
             ELSE NULL
           END,
           ''
         ) AS tags
       FROM filesystem_items f
       LEFT JOIN images i ON i.id = f.id
       WHERE f.is_archived = 0`
    )
    .all() as FilesystemItemRow[]
}

type FilesystemTagTargetType = 'folder' | 'image'

interface FilesystemTagTarget {
  type: FilesystemTagTargetType
  tableName: 'filesystem_folder_tags' | 'filesystem_image_tags'
  ownerColumn: 'folder_id' | 'image_id'
}

function filesystemTagTarget(db: Database.Database, itemId: string): FilesystemTagTarget | undefined {
  const row = db.prepare("SELECT type FROM filesystem_items WHERE id = ? AND type IN ('folder', 'image')").get(itemId) as { type: FilesystemTagTargetType } | undefined
  if (!row) return undefined
  return row.type === 'folder'
    ? { type: row.type, tableName: 'filesystem_folder_tags', ownerColumn: 'folder_id' }
    : { type: row.type, tableName: 'filesystem_image_tags', ownerColumn: 'image_id' }
}

function normalizeTagNames(tagNames: readonly string[]): string[] {
  const names: string[] = []
  const seen = new Set<string>()
  for (const raw of tagNames) {
    const trimmed = raw.trim()
    const key = trimmed.toLowerCase()
    if (!trimmed || seen.has(key)) continue
    seen.add(key)
    names.push(trimmed)
  }
  return names
}

// PA5: authoritative values for one folder or image, rather than the formatted Tags-cell text.
export function getFilesystemItemTagNames(db: Database.Database, itemId: string): string[] | undefined {
  const target = filesystemTagTarget(db, itemId)
  if (!target) return undefined
  return db
    .prepare(
      `SELECT t.name
       FROM ${target.tableName} ft
       JOIN tags t ON t.id = ft.tag_id
       WHERE ft.${target.ownerColumn} = ?
       ORDER BY t.name COLLATE NOCASE`
    )
    .all(itemId)
    .map((row) => (row as { name: string }).name)
}

// PA5: a material-change-gated full-set replacement mirroring P4.6's figure-panel operation.
// The filesystem row shares the same mutation so its Edited value participates in undo/redo too.
export function replaceFilesystemItemTagNames(db: Database.Database, itemId: string, requestedNames: readonly string[]): boolean {
  const target = filesystemTagTarget(db, itemId)
  if (!target) return false

  const desiredNames = normalizeTagNames(requestedNames)
  const stored = db
    .prepare(
      `SELECT t.id, t.name
       FROM ${target.tableName} ft
       JOIN tags t ON t.id = ft.tag_id
       WHERE ft.${target.ownerColumn} = ?`
    )
    .all(itemId) as Array<{ id: string; name: string }>
  const storedByKey = new Map(stored.map((tag) => [tag.name.toLowerCase(), tag]))
  const desiredKeys = new Set(desiredNames.map((name) => name.toLowerCase()))

  if (storedByKey.size === desiredKeys.size && [...desiredKeys].every((key) => storedByKey.has(key))) return true

  const changes: MutationChange[] = []
  for (const tag of stored) {
    if (desiredKeys.has(tag.name.toLowerCase())) continue
    changes.push({
      tableName: target.tableName,
      entityId: encodeEntityId(target.tableName, { [target.ownerColumn]: itemId, tag_id: tag.id }),
      updateFn: () => db.prepare(`DELETE FROM ${target.tableName} WHERE ${target.ownerColumn} = ? AND tag_id = ?`).run(itemId, tag.id)
    })
  }
  for (const name of desiredNames) {
    const key = name.toLowerCase()
    if (storedByKey.has(key)) continue
    const existing = db.prepare('SELECT id FROM tags WHERE name = ? COLLATE NOCASE').get(name) as { id: string } | undefined
    const tagId = existing?.id ?? randomUUID()
    if (!existing) {
      changes.push({
        tableName: 'tags',
        entityId: tagId,
        updateFn: () => db.prepare('INSERT INTO tags (id, name) VALUES (?, ?)').run(tagId, name)
      })
    }
    changes.push({
      tableName: target.tableName,
      entityId: encodeEntityId(target.tableName, { [target.ownerColumn]: itemId, tag_id: tagId }),
      updateFn: () => db.prepare(`INSERT INTO ${target.tableName} (${target.ownerColumn}, tag_id) VALUES (?, ?)`).run(itemId, tagId)
    })
  }
  changes.push({
    tableName: 'filesystem_items',
    entityId: itemId,
    updateFn: () => db.prepare('UPDATE filesystem_items SET last_edited_at = ? WHERE id = ?').run(nowIso(), itemId)
  })
  mutateMany(db, changes)
  return true
}

// §7.3 Create folder: INSERT ... (type='folder', parent_id=<current>, name='New Folder'), then
// the caller enters rename mode immediately. Routed through §12.2's mutate() so the insert is
// undoable (undo of an insert = delete the row, per mutate's before_json === null case).
export function createFolder(db: Database.Database, parentId: string | null): FilesystemItemRow {
  const id = randomUUID()
  const ts = nowIso()
  mutate(db, 'filesystem_items', id, () => {
    db.prepare(
      `INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at)
       VALUES (?, ?, 'folder', 'New Folder', 0, 0, ?, ?)`
    ).run(id, parentId, ts, ts)
  })
  return db.prepare('SELECT * FROM filesystem_items WHERE id = ?').get(id) as FilesystemItemRow
}

// §7.3 Rename: UPDATE filesystem_items SET name=?, last_edited_at=now() WHERE id=?
export function renameItem(db: Database.Database, id: string, name: string): void {
  const item = db.prepare('SELECT type, name FROM filesystem_items WHERE id = ?').get(id) as { type: string; name: string } | undefined
  if (item && (item.type === 'figurePanel' || item.type === 'figurePanelTemplate')) {
    if (item.name === name) return
    mutate(db, 'filesystem_items', id, () => {
      db.prepare('UPDATE filesystem_items SET name = ?, last_edited_at = ? WHERE id = ?').run(name, nextCanonicalFigureEditedAt(db), id)
    })
    return
  }
  mutate(db, 'filesystem_items', id, () => {
    db.prepare('UPDATE filesystem_items SET name = ?, last_edited_at = ? WHERE id = ?').run(name, nowIso(), id)
  })
}

// §7.3 Delete: UPDATE filesystem_items SET is_archived=1 WHERE id=?
// Soft delete is an UPDATE, not a physical DELETE, so mutate()'s before/after snapshots are both
// non-null and undo restores the prior (is_archived=0) row, matching the spec's generic "restore
// prior row" undo path — no special-casing needed for delete vs. update.
//
// §7.3.1 Case 5: if the archived item is an image that belongs to a set, its membership lifecycle
// runs in the same command. This is the ONE place
// deletion and image-set logic touch: generic delete stays generic, image-set awareness is a
// small conditional check bolted on, not a rewrite of archiveItem's purpose.
export function archiveManyItems(db: Database.Database, ids: readonly string[], options: ArchiveManyOptions = {}): void {
  const activeIds = new Set(activeArchiveItemIds(db, ids))
  if (activeIds.size === 0) return

  // `Discard crops` is recomputed at commit time and added before the existing set-member
  // removal plan. Map de-duplication therefore retains a hard delete for a would-be carrier,
  // rather than allowing the normal Keep path's is_orphaned update to win for that same row.
  const discardPlan = options.discardAffectedCrops ? planArchiveCropWarning(db, [...activeIds]) : undefined
  const changes = new Map<string, MutationChange>()
  const addChange = (change: MutationChange): void => {
    const key = `${change.tableName}:${change.entityId}`
    if (!changes.has(key)) changes.set(key, change)
  }
  for (const id of activeIds) {
    addChange({
      tableName: 'filesystem_items',
      entityId: id,
      updateFn: () => db.prepare('UPDATE filesystem_items SET is_archived = 1 WHERE id = ?').run(id)
    })
  }
  // §8.9.12 — an archived (Recycle Bin) channel must not stay the set's loading control: the flag is
  // cleared in the same command, so restoring it later cannot collide with a control chosen meanwhile.
  for (const id of activeIds) {
    const flagged = db.prepare('SELECT 1 FROM images WHERE id = ? AND quant_is_control = 1').get(id) !== undefined
    if (flagged) {
      addChange({ tableName: 'images', entityId: id, updateFn: () => db.prepare('UPDATE images SET quant_is_control = 0, last_edited_at = ? WHERE id = ?').run(nowIso(), id) })
    }
  }
  if (discardPlan) {
    for (const change of planArchiveCropDeletionChanges(db, discardPlan.annotationIds)) addChange(change)
  }

  const affectedSetIds = new Set<string>()
  for (const id of activeIds) {
    const image = db.prepare('SELECT image_set_id FROM images WHERE id = ?').get(id) as { image_set_id: string | null } | undefined
    if (image?.image_set_id) affectedSetIds.add(image.image_set_id)
  }
  for (const setId of affectedSetIds) {
    for (const id of activeIds) {
      const image = db.prepare('SELECT image_set_id FROM images WHERE id = ?').get(id) as { image_set_id: string | null } | undefined
      if (image?.image_set_id === setId) {
        for (const change of planSetMemberCropRemovalChanges(db, id)) addChange(change)
      }
    }
    for (const change of planSetMembershipChanges(db, setId, activeIds)) addChange(change)
  }
  mutateMany(db, [...changes.values()])
}

export function archiveItem(db: Database.Database, id: string): void {
  archiveManyItems(db, [id])
}

// §12.3 — Trash view. `is_archived` is already fully wired for soft-delete (archiveItem above,
// every listing query already filtering is_archived=0); this section only adds the INVERSE: a
// flat is_archived=1 listing plus a restore action. Deliberately does not touch archiveItem/the
// delete path at all.

// §12.3's "the item's ORIGINAL parent's path as breadcrumb context... walking up" — a plain
// parent_id walk, DELIBERATELY not scoped to is_archived=0 (unlike listActiveItems/the tree
// builder): Trash wants to show where an item used to live even if that original parent has
// itself since been archived too (the exact case §12.3's restore algorithm handles specially,
// below) — filtering the breadcrumb walk to only-active parents would make an archived parent
// silently vanish from the path instead of showing it. No existing path-breadcrumb helper was
// found anywhere in the navigator (treeModel.ts's own functions all operate on an already-
// filtered, already-built TreeNode structure, not a raw id -> path walk) — this is new.
function breadcrumbForParent(db: Database.Database, parentId: string | null): string {
  if (parentId === null) return '(root)'
  const names: string[] = []
  let cursor: string | null = parentId
  const visited = new Set<string>() // defensive: don't infinite-loop on pre-existing corrupt cyclic data
  while (cursor !== null) {
    if (visited.has(cursor)) break
    visited.add(cursor)
    const row = db.prepare('SELECT name, parent_id FROM filesystem_items WHERE id = ?').get(cursor) as { name: string; parent_id: string | null } | undefined
    if (!row) break // parent row itself missing — see restoreItem's own comment: unreachable today (nothing hard-deletes filesystem_items), defensive only
    names.unshift(row.name)
    cursor = row.parent_id
  }
  return names.length > 0 ? names.join(' / ') : '(root)'
}

// §12.3's exact listing query — `figure_panels.id` (and images/image sets/folders) is itself a
// filesystem_items row, so this one flat query already covers every archived type; no per-module
// union needed. Breadcrumb computed per row here (not a separate IPC round trip) since a Trash
// listing is small and flat by design (§12.3's own "why a flat list, not a tree" reasoning).
export function listArchivedItems(db: Database.Database): TrashItemRow[] {
  const rows = db.prepare('SELECT * FROM filesystem_items WHERE is_archived = 1 ORDER BY last_edited_at DESC').all() as FilesystemItemRow[]
  return rows.map((row) => ({ ...row, originalParentPath: breadcrumbForParent(db, row.parent_id) }))
}

// §12.3's exact restore algorithm: `UPDATE filesystem_items SET is_archived = 0 WHERE id = ?`,
// via the existing single-row mutate() (§12.2) — same shape as every other single-row write in
// this file. If the item's original parent has ITSELF since been archived too, the child is
// reparented to NULL (root) rather than restored back under a still-invisible parent — spec's own
// "literally reparent it to NULL... cleaner given the existing tree-query shape" choice, since
// buildTree()/listActiveItems already treat parent_id IS NULL as "root" with no extra logic
// needed, versus teaching the tree builder a second "orphaned, treat as root" case.
//
// The `!parent` branch (original parent row missing entirely, not just archived) is defensive
// only — checked directly: no code path anywhere in this app issues `DELETE FROM
// filesystem_items` (confirmed via search), only ever `UPDATE ... SET is_archived`, so a
// parent_id pointing at a genuinely nonexistent row is unreachable in this app's current state.
// Kept anyway since it costs nothing and matches this file's own existing defensive-guard
// convention (wouldCreateCycle's identical "don't infinite-loop on pre-existing corrupt data" note).
//
// (Earlier versions deliberately skipped §7.3.1's membership lifecycle here, which could leave a
// restored image pointing at a still-archived set; see the Task 80 note below.)
//
// Task 80 item 1: a restored IMAGE that still points at an image set now re-runs §7.3.1's invariant
// (planSetMembershipChanges, counting the restored image as active) in the SAME command as the
// restore, so one undo reverts both. A lone returning member of a dissolved set becomes standalone
// (image_set_id/channel_slot cleared); returning into a live set renumbers channel slots.
export function restoreItem(db: Database.Database, id: string): void {
  const row = db.prepare('SELECT parent_id FROM filesystem_items WHERE id = ?').get(id) as { parent_id: string | null } | undefined
  if (!row) return
  let newParentId = row.parent_id
  if (newParentId !== null) {
    const parent = db.prepare('SELECT is_archived FROM filesystem_items WHERE id = ?').get(newParentId) as { is_archived: 0 | 1 } | undefined
    if (!parent || parent.is_archived === 1) newParentId = null
  }
  const changes: MutationChange[] = [{
    tableName: 'filesystem_items',
    entityId: id,
    updateFn: () => db.prepare('UPDATE filesystem_items SET is_archived = 0, parent_id = ? WHERE id = ?').run(newParentId, id)
  }]
  const image = db.prepare('SELECT image_set_id FROM images WHERE id = ?').get(id) as { image_set_id: string | null } | undefined
  if (image?.image_set_id) {
    changes.push(...planSetMembershipChanges(db, image.image_set_id, new Set(), new Set([id])))
  }
  mutateMany(db, changes)
}

export class CycleError extends Error {}

// §7.3 Move: "reject (no-op, show inline error) if the target is a descendant of the moved
// item (cycle check via recursive parent walk before the update)". Also rejects newParentId
// === id itself (moving a folder to be its own parent), the degenerate 1-hop case of the same
// check.
function wouldCreateCycle(db: Database.Database, id: string, newParentId: string | null): boolean {
  if (newParentId === null) return false
  if (newParentId === id) return true

  let cursor: string | null = newParentId
  const visited = new Set<string>()
  while (cursor !== null) {
    if (cursor === id) return true
    if (visited.has(cursor)) return false // defensive: don't infinite-loop on pre-existing corrupt data
    visited.add(cursor)
    const row = db.prepare('SELECT parent_id FROM filesystem_items WHERE id = ?').get(cursor) as
      | { parent_id: string | null }
      | undefined
    cursor = row ? row.parent_id : null
  }
  return false
}

// §7.3 Move: UPDATE filesystem_items SET parent_id=? WHERE id=? (no last_edited_at bump — the
// spec's Move row omits it, unlike Rename's). The cycle check throws BEFORE mutate() is called,
// so a rejected (no-op) move never touches history — there's nothing to undo for a move that
// never happened.
export function moveItem(db: Database.Database, id: string, newParentId: string | null): void {
  if (wouldCreateCycle(db, id, newParentId)) {
    throw new CycleError("Can't move a folder into itself or one of its own subfolders.")
  }
  mutate(db, 'filesystem_items', id, () => {
    db.prepare('UPDATE filesystem_items SET parent_id = ? WHERE id = ?').run(newParentId, id)
  })
}

// FT-5: move several items into one folder (or the top level) as ONE history step. Items already in the target stay; an item whose own folder (or a folder
// above it) is also moving travels with it; an image set's layers move with their set; a folder is never moved into itself or one of its own subfolders:
// those are skipped and counted in one line. Nothing is written when nothing moves.
export function moveManyItems(db: Database.Database, ids: readonly string[], newParentId: string | null): MoveManyResult {
  const unique = [...new Set(ids)]
  const rows = new Map<string, { id: string; parent_id: string | null; image_set_id: string | null }>()
  for (const id of unique) {
    const row = db.prepare('SELECT f.id AS id, f.parent_id AS parent_id, i.image_set_id AS image_set_id FROM filesystem_items f LEFT JOIN images i ON i.id = f.id WHERE f.id = ? AND f.is_archived = 0').get(id) as
      | { id: string; parent_id: string | null; image_set_id: string | null }
      | undefined
    if (row) rows.set(id, row)
  }
  const selected = new Set(rows.keys())
  const parentOf = (id: string): string | null => (db.prepare('SELECT parent_id FROM filesystem_items WHERE id = ?').get(id) as { parent_id: string | null } | undefined)?.parent_id ?? null
  const hasSelectedAncestor = (id: string): boolean => {
    const seen = new Set<string>()
    let cursor = parentOf(id)
    while (cursor !== null && !seen.has(cursor)) {
      if (selected.has(cursor)) return true
      seen.add(cursor)
      cursor = parentOf(cursor)
    }
    return false
  }
  let cycleSkipped = 0
  const toMove: string[] = []
  for (const row of rows.values()) {
    if (row.image_set_id !== null) continue
    if (row.parent_id === newParentId) continue
    if (wouldCreateCycle(db, row.id, newParentId)) {
      cycleSkipped += 1
      continue
    }
    if (hasSelectedAncestor(row.id)) continue
    toMove.push(row.id)
  }
  const skipped = cycleSkipped === 0 ? null : `${cycleSkipped === 1 ? '1 folder was' : `${cycleSkipped} folders were`} left where ${cycleSkipped === 1 ? 'it is' : 'they are'}: a folder cannot move into itself or one of its own subfolders.`
  if (toMove.length === 0) return cycleSkipped > 0 ? { ok: false, moved: 0, skipped, error: skipped as string } : { ok: true, moved: 0, skipped }
  mutateMany(
    db,
    toMove.map((id) => ({
      tableName: 'filesystem_items',
      entityId: id,
      updateFn: () => {
        db.prepare('UPDATE filesystem_items SET parent_id = ? WHERE id = ?').run(newParentId, id)
      }
    }))
  )
  return { ok: true, moved: toMove.length, skipped }
}

// §7.1.1.1 phase 1: persistent ordering only. This intentionally has no relationship to the
// existing moveItem/image-set paths: it never writes parent_id and only accepts active siblings
// in the same folder-versus-leaf rank.
export function reorderSiblingItems(
  db: Database.Database,
  draggedId: string,
  targetId: string,
  placement: FilesystemReorderPlacement | string
): ReorderResult {
  // IPC payloads are runtime data: do not let an unknown placement fall through to the implicit
  // "after" branch below, where it could reorder an otherwise valid sibling group.
  if (placement !== 'before' && placement !== 'after') {
    return { ok: false, changed: false, error: 'Reorder placement must be before or after.' }
  }

  const dragged = db.prepare('SELECT * FROM filesystem_items WHERE id = ?').get(draggedId) as FilesystemItemRow | undefined
  const target = db.prepare('SELECT * FROM filesystem_items WHERE id = ?').get(targetId) as FilesystemItemRow | undefined

  if (!dragged || !target) return { ok: false, changed: false, error: 'The item no longer exists.' }
  if (dragged.is_archived === 1 || target.is_archived === 1) return { ok: false, changed: false, error: 'Archived items cannot be reordered.' }
  if (dragged.id === target.id) return { ok: false, changed: false, error: 'An item cannot be reordered onto itself.' }
  if (dragged.parent_id !== target.parent_id) return { ok: false, changed: false, error: 'Items must have the same parent.' }
  if (filesystemTypeRank(dragged) !== filesystemTypeRank(target)) {
    return { ok: false, changed: false, error: 'Folders and items are ordered separately.' }
  }

  const siblings = (db
    .prepare('SELECT * FROM filesystem_items WHERE is_archived = 0 AND parent_id IS ?')
    .all(dragged.parent_id) as FilesystemItemRow[])
    .filter((item) => filesystemTypeRank(item) === filesystemTypeRank(dragged))
    .sort(compareDefaultFilesystemItems)
  const draggedIndex = siblings.findIndex((item) => item.id === dragged.id)
  if (draggedIndex < 0 || !siblings.some((item) => item.id === target.id)) {
    return { ok: false, changed: false, error: 'The item is no longer reorderable.' }
  }

  const reordered = [...siblings]
  const [removed] = reordered.splice(draggedIndex, 1)
  const targetIndexAfterRemoval = reordered.findIndex((item) => item.id === target.id)
  const insertionIndex = placement === 'before' ? targetIndexAfterRemoval : targetIndexAfterRemoval + 1
  reordered.splice(insertionIndex, 0, removed)

  const changes: MutationChange[] = reordered.flatMap((item, index) =>
    item.sort_order === index
      ? []
      : [{
          tableName: 'filesystem_items',
          entityId: item.id,
          updateFn: () => db.prepare('UPDATE filesystem_items SET sort_order = ? WHERE id = ?').run(index, item.id)
        }]
  )
  if (changes.length === 0) return { ok: true, changed: false }

  mutateMany(db, changes)
  return { ok: true, changed: true }
}
