import type Database from 'better-sqlite3'
import { randomUUID } from 'node:crypto'
import { mutate, mutateMany, type MutationChange } from './mutate'
import { planInvalidateQuantResultsForImage } from './quantificationRepository'
import type { ImageRow as FullImageRow, ChannelSlot } from '../../shared/imageTypes'
import { assertCropsDeletable, assertDisplayUnlocked } from './lockGate'
import { planAntibodyDelete } from './cropAntibodyRepository'

function nowIso(): string {
  return new Date().toISOString()
}

interface ImageRow {
  id: string
  pixel_width: number
  pixel_height: number
  image_set_id: string | null
  channel_slot: string | null
  uploaded_at: string
}

interface FsItemRow {
  id: string
  parent_id: string | null
  is_archived: 0 | 1
}

function getImage(db: Database.Database, id: string): ImageRow {
  const row = db.prepare('SELECT * FROM images WHERE id = ?').get(id) as ImageRow | undefined
  if (!row) throw new Error(`Image not found: ${id}`)
  return row
}

function getFsItem(db: Database.Database, id: string): FsItemRow {
  const row = db.prepare('SELECT id, parent_id, is_archived FROM filesystem_items WHERE id = ?').get(id) as
    | FsItemRow
    | undefined
  if (!row) throw new Error(`filesystem_items row not found: ${id}`)
  return row
}

// §7.3.1 Cases 1/2 — dimension-match rejection REMOVED 2026-08-25 (see createImageSet/
// addToImageSet's own comments). The error-message helper that used to back it is gone too, not
// left as dead code.
const MERGE_REJECTED_MESSAGE =
  "This image already belongs to a set. Remove it from its current set before adding it to another."

// §7.3.1's sole invariant algorithm. Callers which are already planning a composite command can
// include the returned changes in that command; the standalone wrapper below preserves existing
// membership-change callers without maintaining a second repair implementation.
function orderedMembers(members: readonly ImageRow[]): ImageRow[] {
  return [...members].sort((a, b) => {
    const aSlot = a.channel_slot === null ? Number.POSITIVE_INFINITY : Number.parseInt(a.channel_slot.slice(1), 10)
    const bSlot = b.channel_slot === null ? Number.POSITIVE_INFINITY : Number.parseInt(b.channel_slot.slice(1), 10)
    return aSlot - bSlot || a.uploaded_at.localeCompare(b.uploaded_at) || a.id.localeCompare(b.id)
  })
}

function planDenseChannelSlotChanges(db: Database.Database, members: readonly ImageRow[]): MutationChange[] {
  return orderedMembers(members).flatMap((member, index): MutationChange[] => {
    const slot = `C${index + 1}`
    if (member.channel_slot === slot) return []
    return [{
      tableName: 'images',
      entityId: member.id,
      updateFn: () => db.prepare('UPDATE images SET channel_slot = ?, last_edited_at = ? WHERE id = ?').run(slot, nowIso(), member.id)
    }]
  })
}

export function planSetMembershipChanges(
  db: Database.Database,
  setId: string,
  archivedItemIds: ReadonlySet<string> = new Set(),
  // Items about to be restored in the same command: still is_archived=1 in the DB while planning,
  // but counted as active members here (Trash restore, §12.3).
  restoredItemIds: ReadonlySet<string> = new Set()
): MutationChange[] {
  const activeMembers = (db
    .prepare(
      `SELECT i.*, f.is_archived AS fs_archived FROM images i
       JOIN filesystem_items f ON f.id = i.id
       WHERE i.image_set_id = ?`
    )
    .all(setId) as Array<ImageRow & { fs_archived: 0 | 1 }>)
    .filter((member) => (member.fs_archived === 0 || restoredItemIds.has(member.id)) && !archivedItemIds.has(member.id))

  if (activeMembers.length === 0) {
    return [{
      tableName: 'filesystem_items',
      entityId: setId,
      updateFn: () => db.prepare('UPDATE filesystem_items SET is_archived = 1 WHERE id = ?').run(setId)
    }]
  }

  if (activeMembers.length === 1) {
    const only = activeMembers[0]
    return [
      {
        tableName: 'images',
        entityId: only.id,
        // Task 6b — channel_slot cleared alongside image_set_id: a lone survivor whose set just
        // dissolved is no longer a channel of anything, so it shouldn't keep carrying a slot label.
        updateFn: () => db.prepare('UPDATE images SET image_set_id = NULL, channel_slot = NULL, quant_is_control = 0, last_edited_at = ? WHERE id = ?').run(nowIso(), only.id)
      },
      {
        tableName: 'filesystem_items',
        entityId: setId,
        updateFn: () => db.prepare('UPDATE filesystem_items SET is_archived = 1 WHERE id = ?').run(setId)
      },
      // §8.9.9's third invalidation trigger — the lone survivor flips one-channel-of-a-set ->
      // standalone (the set dissolves under it), same as an explicit removeFromImageSet.
      ...planInvalidateQuantResultsForImage(db, only.id)
    ]
  }

  return planDenseChannelSlotChanges(db, activeMembers)
}

function planAnnotationDeletionChanges(db: Database.Database, annotationIds: readonly string[]): MutationChange[] {
  const ids = [...new Set(annotationIds)]
  if (ids.length === 0) return []
  assertCropsDeletable(db, ids) // Prompt 178 (LK-1)
  const placeholders = ids.map(() => '?').join(', ')
  const cells = db.prepare(
    `SELECT fc.id FROM figure_cells fc WHERE fc.crop_annotation_id IN (${placeholders})`
  ).all(...ids) as Array<{ id: string }>
  const tags = db.prepare(`SELECT annotation_id, tag_id FROM annotation_tags WHERE annotation_id IN (${placeholders})`).all(...ids) as Array<{ annotation_id: string; tag_id: string }>
  const hidden = db.prepare(`SELECT annotation_id, image_id FROM annotation_hidden_channels WHERE annotation_id IN (${placeholders})`).all(...ids) as Array<{ annotation_id: string; image_id: string }>
  const markLinks = db.prepare(`SELECT mw_mark_id, annotation_id FROM mw_mark_crops WHERE annotation_id IN (${placeholders})`).all(...ids) as Array<{ mw_mark_id: string; annotation_id: string }>
  return [
    ...cells.map((cell) => ({ tableName: 'figure_cells', entityId: cell.id, updateFn: () => db.prepare("UPDATE figure_cells SET content_type='empty', crop_annotation_id=NULL, crop_frame_json=NULL, frame_height_px=NULL WHERE id=?").run(cell.id) })),
    ...tags.map((tag) => ({ tableName: 'annotation_tags', entityId: `${tag.annotation_id}::${tag.tag_id}`, updateFn: () => {} })),
    ...planAntibodyDelete(db, ids), // Prompt 191 (AB-6)
    ...hidden.map((row) => ({ tableName: 'annotation_hidden_channels', entityId: `${row.annotation_id}::${row.image_id}`, updateFn: () => {} })),
    ...markLinks.map((row) => ({ tableName: 'mw_mark_crops', entityId: `${row.mw_mark_id}::${row.annotation_id}`, updateFn: () => {} })),
    ...ids.map((id) => ({ tableName: 'annotations', entityId: id, updateFn: () => db.prepare('DELETE FROM annotations WHERE id = ?').run(id) }))
  ]
}

export function planSetMemberCropRemovalChanges(db: Database.Database, imageId: string): MutationChange[] {
  const localRows = db.prepare(
    'SELECT id, linked_group_id, is_orphaned FROM annotations WHERE image_id = ? AND linked_group_id IS NOT NULL'
  ).all(imageId) as Array<{ id: string; linked_group_id: string; is_orphaned: 0 | 1 }>
  const byRegion = new Map<string, Array<{ id: string; linked_group_id: string; is_orphaned: 0 | 1 }>>()
  for (const row of localRows) {
    const rows = byRegion.get(row.linked_group_id) ?? []
    rows.push(row)
    byRegion.set(row.linked_group_id, rows)
  }
  const deletes: string[] = []
  const carrierChanges: MutationChange[] = []
  for (const [regionId, rows] of byRegion) {
    const allRows = db.prepare('SELECT id, image_id, is_orphaned FROM annotations WHERE linked_group_id = ?').all(regionId) as Array<{
      id: string
      image_id: string
      is_orphaned: 0 | 1
    }>
    if (allRows.some((row) => row.image_id !== imageId && row.is_orphaned === 0)) {
      deletes.push(...rows.map((row) => row.id))
      continue
    }
    const carrier = allRows.find((row) => row.is_orphaned === 1) ?? rows[rows.length - 1]
    deletes.push(...rows.filter((row) => row.id !== carrier.id).map((row) => row.id))
    if (carrier.is_orphaned === 0) {
      carrierChanges.push({
        tableName: 'annotations',
        entityId: carrier.id,
        updateFn: () => db.prepare('UPDATE annotations SET is_orphaned = 1, last_edited_at = ? WHERE id = ?').run(nowIso(), carrier.id)
      })
    }
  }
  return [...planAnnotationDeletionChanges(db, deletes), ...carrierChanges]
}


export interface ImageSetDropResult {
  ok: boolean
  error?: string
  createdSetId?: string
}

// §7.3.1 Case 1 — create a new set.
function createImageSet(db: Database.Database, dragged: ImageRow, target: ImageRow): ImageSetDropResult {
  // §7.3.1 Case 1 — dimension-match requirement REMOVED 2026-08-25: §8.5's rewrite makes a crop
  // applied to a second channel a SEPARATE, geometry-synced sibling annotation, scaled to that
  // channel's own pixel dimensions at link time — no longer a shared row assumed to already be in
  // the same coordinate space, so mismatched dimensions are no longer a real risk. Different-
  // dimension members are now fully supported.
  const newSetId = randomUUID()
  const ts = nowIso()
  const targetFsItem = getFsItem(db, target.id)

  const run = db.transaction(() => {
    const activeSetCount = (
      db.prepare(`SELECT COUNT(*) AS n FROM filesystem_items WHERE type = 'imageSet' AND is_archived = 0`).get() as {
        n: number
      }
    ).n

    mutateMany(db, [
      {
        tableName: 'filesystem_items',
        entityId: newSetId,
        updateFn: () => {
          db.prepare(
            `INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at)
             VALUES (?, ?, 'imageSet', ?, 0, 0, ?, ?)`
          ).run(newSetId, targetFsItem.parent_id, `Untitled image set ${activeSetCount + 1}`, ts, ts)
        }
      },
      {
        tableName: 'images',
        entityId: dragged.id,
        updateFn: () => {
          db.prepare("UPDATE images SET image_set_id = ?, channel_slot = 'C2', quant_is_control = 0, last_edited_at = ? WHERE id = ?").run(newSetId, ts, dragged.id)
        }
      },
      {
        tableName: 'images',
        entityId: target.id,
        updateFn: () => {
          db.prepare("UPDATE images SET image_set_id = ?, channel_slot = 'C1', quant_is_control = 0, last_edited_at = ? WHERE id = ?").run(newSetId, ts, target.id)
        }
      },
      // §8.9.9's third invalidation trigger — both images flip standalone -> one-channel-of-a-set,
      // which changes their collapseRgb decision (§8.9.2). Same mutateMany(), same undo step.
      ...planInvalidateQuantResultsForImage(db, dragged.id),
      ...planInvalidateQuantResultsForImage(db, target.id)
    ])
  })
  run()

  return { ok: true, createdSetId: newSetId }
}

// §7.3.1 Case 2 — add an ungrouped image to an existing set. Also used (roles swapped) for the
// symmetric "drag a set member onto an ungrouped image" gesture — see handleImageOnImageDrop.
//
// Task 6a — previously TWO top-level calls (mutate() for the membership write, then a separate
// mutateMany() for dense-slot renumbering), because the renumbering needed to see the candidate as
// an already-joined member, which required the membership write to have physically landed first.
// Folded into ONE mutateMany() by computing the candidate's HYPOTHETICAL post-join row in JS
// (image_set_id: setId, channel_slot: null — its real pre-command values otherwise) and passing it
// alongside the real current active members straight to planDenseChannelSlotChanges, instead of
// letting planSetMembershipChanges re-query the DB (which would still see the pre-write state at
// changes-array-build time, same as before). One drag is now genuinely one undo command. Matches
// R3-LIBRARY's T9 fix for createImageSet's own "two ungrouped images" path — this is the other half
// of that same class of fix, for "add one to an existing set."
function addToImageSet(db: Database.Database, candidate: ImageRow, existingMember: ImageRow): ImageSetDropResult {
  const setId = existingMember.image_set_id
  if (!setId) throw new Error('addToImageSet: existingMember is not actually in a set')

  // §7.3.1 Case 2 — dimension check REMOVED here too, same reasoning as Case 1 above.
  const run = db.transaction(() => {
    const activeMembers = (
      db.prepare(
        `SELECT i.* FROM images i JOIN filesystem_items f ON f.id = i.id
         WHERE i.image_set_id = ? AND f.is_archived = 0`
      ).all(setId) as ImageRow[]
    )
    const candidateAsJoining: ImageRow = { ...candidate, image_set_id: setId, channel_slot: null }

    mutateMany(db, [
      { tableName: 'images', entityId: candidate.id, updateFn: () => db.prepare('UPDATE images SET image_set_id = ?, quant_is_control = 0, last_edited_at = ? WHERE id = ?').run(setId, nowIso(), candidate.id) },
      // Dense-slot assignment for the candidate (and renumbering for any existing member whose
      // slot needs to shift) computed as one batch, same command as the membership write above.
      ...planDenseChannelSlotChanges(db, [...activeMembers, candidateAsJoining]),
      // §8.9.9's third invalidation trigger — candidate flips standalone -> one-channel-of-a-set.
      // Only the candidate: an EXISTING member's slot shifting (non-NULL -> different non-NULL,
      // via the renumbering above) is a label-only change and must not invalidate (Task 4).
      ...planInvalidateQuantResultsForImage(db, candidate.id)
    ])
  })
  run()

  return { ok: true }
}

// Dispatcher: drag image `draggedId` onto image `targetId` in the navigator. Distinguishes all
// four (grouped?, grouped?) combinations — the spec's Cases 1-3 explicitly cover three of them;
// "drag a member onto an ungrouped image" (the reverse of Case 2) and "drag a member onto
// another member of the SAME set" aren't addressed in the spec text, so:
//   - member-onto-ungrouped is treated symmetrically to Case 2 (same outcome regardless of drag
//     direction) [design decision]
//   - member-onto-same-set-member is a harmless no-op (already exactly what was being asked for)
export function handleImageOnImageDrop(db: Database.Database, draggedId: string, targetId: string): ImageSetDropResult {
  if (draggedId === targetId) return { ok: true }

  const dragged = getImage(db, draggedId)
  const target = getImage(db, targetId)

  if (dragged.image_set_id === null && target.image_set_id === null) {
    return createImageSet(db, dragged, target) // Case 1
  }

  if (dragged.image_set_id === null && target.image_set_id !== null) {
    return addToImageSet(db, dragged, target) // Case 2
  }

  if (dragged.image_set_id !== null && target.image_set_id === null) {
    return addToImageSet(db, target, dragged) // Case 2, roles swapped
  }

  // both grouped
  if (dragged.image_set_id === target.image_set_id) {
    return { ok: true } // already in the same set — nothing to do
  }

  return { ok: false, error: MERGE_REJECTED_MESSAGE } // Case 3
}

// §7.3.1 Case 4 — remove one member from a set without deleting it.
export function removeFromImageSet(db: Database.Database, imageId: string): void {
  const image = getImage(db, imageId)
  const setId = image.image_set_id
  if (!setId) return // not in a set — nothing to do

  mutateMany(db, [
    // Task 6b — channel_slot cleared alongside image_set_id, same command: a removed member is no
    // longer a channel of anything and shouldn't keep carrying a stale slot label indefinitely.
    { tableName: 'images', entityId: imageId, updateFn: () => db.prepare('UPDATE images SET image_set_id = NULL, channel_slot = NULL, quant_is_control = 0, last_edited_at = ? WHERE id = ?').run(nowIso(), imageId) },
    ...planSetMemberCropRemovalChanges(db, imageId),
    ...planSetMembershipChanges(db, setId, new Set([imageId])),
    // §8.9.9's third invalidation trigger — the leaving image flips one-channel-of-a-set ->
    // standalone. (Any remaining member renumbered by planSetMembershipChanges above stays
    // non-NULL -> non-NULL — a label-only change, correctly NOT invalidated, unless it's the
    // lone-survivor case, which planSetMembershipChanges's own length===1 branch now invalidates
    // itself.)
    ...planInvalidateQuantResultsForImage(db, imageId)
  ])
}

// Ungroup an image set: every member becomes a standalone image again (in the folder it already
// lives in) and the set's own row is archived — ONE mutateMany() command, so one undo step brings
// the whole set back. Cross-channel links cannot survive: each member's crops and MW marks stop
// being linked siblings of the other channels' (linked_group_id cleared, each keeps its own
// geometry), hidden-channel markers and cross-image mark attachments are dropped, and an orphaned
// carrier (a crop applied to no channel) is deleted with the same helper the set-removal path uses.
export function ungroupImageSet(db: Database.Database, setId: string): boolean {
  const isSet = db.prepare("SELECT 1 FROM filesystem_items WHERE id = ? AND type = 'imageSet'").get(setId) !== undefined
  if (!isSet) return false
  const members = db.prepare('SELECT id FROM images WHERE image_set_id = ? ORDER BY id').all(setId) as Array<{ id: string }>
  const memberIds = members.map((member) => member.id)
  const marks = memberIds.map(() => '?').join(', ')

  const changes: MutationChange[] = []
  if (memberIds.length > 0) {
    const annotations = db
      .prepare(`SELECT id, is_orphaned FROM annotations WHERE image_id IN (${marks})`)
      .all(...memberIds) as Array<{ id: string; is_orphaned: 0 | 1 }>
    const orphanIds = annotations.filter((row) => row.is_orphaned === 1).map((row) => row.id)
    const orphanSet = new Set(orphanIds)
    const keptIds = annotations.filter((row) => !orphanSet.has(row.id)).map((row) => row.id)

    const hidden = keptIds.length === 0
      ? []
      : (db
          .prepare(`SELECT annotation_id, image_id FROM annotation_hidden_channels WHERE annotation_id IN (${keptIds.map(() => '?').join(', ')})`)
          .all(...keptIds) as Array<{ annotation_id: string; image_id: string }>)
    const crossLinks = (db
      .prepare(
        `SELECT mc.mw_mark_id, mc.annotation_id FROM mw_mark_crops mc
         JOIN mw_marks m ON m.id = mc.mw_mark_id JOIN annotations a ON a.id = mc.annotation_id
         WHERE m.image_id != a.image_id AND (m.image_id IN (${marks}) OR a.image_id IN (${marks}))`
      )
      .all(...memberIds, ...memberIds) as Array<{ mw_mark_id: string; annotation_id: string }>)

    for (const memberId of memberIds) {
      changes.push({
        tableName: 'images',
        entityId: memberId,
        updateFn: () =>
          db.prepare('UPDATE images SET image_set_id = NULL, channel_slot = NULL, quant_is_control = 0, last_edited_at = ? WHERE id = ?').run(nowIso(), memberId)
      })
    }
    changes.push(...planAnnotationDeletionChanges(db, orphanIds))
    for (const id of keptIds) {
      changes.push({
        tableName: 'annotations',
        entityId: id,
        updateFn: () => db.prepare('UPDATE annotations SET linked_group_id = NULL, last_edited_at = ? WHERE id = ?').run(nowIso(), id)
      })
    }
    for (const row of hidden) {
      changes.push({
        tableName: 'annotation_hidden_channels',
        entityId: `${row.annotation_id}::${row.image_id}`,
        updateFn: () => db.prepare('DELETE FROM annotation_hidden_channels WHERE annotation_id = ? AND image_id = ?').run(row.annotation_id, row.image_id)
      })
    }
    for (const row of crossLinks) {
      changes.push({
        tableName: 'mw_mark_crops',
        entityId: `${row.mw_mark_id}::${row.annotation_id}`,
        updateFn: () => db.prepare('DELETE FROM mw_mark_crops WHERE mw_mark_id = ? AND annotation_id = ?').run(row.mw_mark_id, row.annotation_id)
      })
    }
    const markRows = db.prepare(`SELECT id FROM mw_marks WHERE image_id IN (${marks}) AND linked_group_id IS NOT NULL`).all(...memberIds) as Array<{ id: string }>
    for (const mark of markRows) {
      changes.push({
        tableName: 'mw_marks',
        entityId: mark.id,
        updateFn: () => db.prepare('UPDATE mw_marks SET linked_group_id = NULL WHERE id = ?').run(mark.id)
      })
    }
    // §8.9.9 — each member flips one-channel-of-a-set -> standalone.
    for (const memberId of memberIds) changes.push(...planInvalidateQuantResultsForImage(db, memberId))
  }
  changes.push({
    tableName: 'filesystem_items',
    entityId: setId,
    updateFn: () => db.prepare('UPDATE filesystem_items SET is_archived = 1, last_edited_at = ? WHERE id = ?').run(nowIso(), setId)
  })
  mutateMany(db, changes)
  return true
}

// §8.7 "Assign Channels" modal: full active members of a set, with every column the modal needs
// (gamma/contrast/brightness/inverted for the per-channel preview adjustment, channel_slot/
// channel_color for the assignment table) — a superset of this file's own trimmed local
// `ImageRow`, so it returns the full shared type rather than reusing that narrower interface.
// §8.7's persistent panel own title ("▾ Channels (set: <set name>)") — a small, separate lookup
// rather than folding the name onto every member row.
export function getImageSetName(db: Database.Database, setId: string): string | undefined {
  const row = db.prepare("SELECT name FROM filesystem_items WHERE id = ? AND type = 'imageSet'").get(setId) as { name: string } | undefined
  return row?.name
}

export function getImageSetMembers(db: Database.Database, setId: string): FullImageRow[] {
  return db
    .prepare(
      `SELECT i.* FROM images i
       JOIN filesystem_items f ON f.id = i.id
       WHERE i.image_set_id = ? AND f.is_archived = 0
       ORDER BY CASE WHEN i.channel_slot IS NULL THEN 1 ELSE 0 END,
                CAST(SUBSTR(i.channel_slot, 2) AS INTEGER), i.uploaded_at, i.id`
    )
    .all(setId) as FullImageRow[]
}

// §8.7, rewritten 2026-08-25 — the old one-shot "Assign Channels" modal's batched Apply
// (`assignChannels`, taking an array of pending assignments) is GONE, replaced by the persistent
// panel's own individual, immediately-committed field updates below: one mutate()-backed write per
// field per change, not one big transaction assembled from client-side pending state. Slot
// reassign-on-collision (still unchanged in behaviour — "still reassign-on-collision," §8.7's own
// prerequisite note) now has to happen HERE, server-side, in the same mutateMany() as the target
// write, since there's no more client-side pending table to resolve collisions against before a
// single Apply.
export function updateChannelSlot(db: Database.Database, imageId: string, slot: ChannelSlot | null): void {
  const image = db.prepare('SELECT image_set_id, channel_slot FROM images WHERE id = ?').get(imageId) as
    | { image_set_id: string | null; channel_slot: ChannelSlot | null }
    | undefined
  if (!image || image.channel_slot === slot) return
  const changes: MutationChange[] = [
    { tableName: 'images', entityId: imageId, updateFn: () => db.prepare('UPDATE images SET channel_slot = ?, last_edited_at = ? WHERE id = ?').run(slot, nowIso(), imageId) }
  ]
  if (slot !== null && image.image_set_id !== null) {
    const collision = db.prepare('SELECT id FROM images WHERE image_set_id = ? AND channel_slot = ? AND id != ?').get(image.image_set_id, slot, imageId) as
      | { id: string }
      | undefined
    if (collision) {
      changes.push({
        tableName: 'images',
        entityId: collision.id,
        updateFn: () => db.prepare('UPDATE images SET channel_slot = NULL, last_edited_at = ? WHERE id = ?').run(nowIso(), collision.id)
      })
    }
  }
  mutateMany(db, changes)
}

// §8.7 rev-158: a row drag gives an explicit current-member order. Rewriting every member in one
// composite mutation makes slots dense (C1..Cn) and keeps one drag gesture as one undo step.
export function reorderChannels(db: Database.Database, setId: string, orderedImageIds: string[]): void {
  const members = getImageSetMembers(db, setId)
  const memberIds = new Set(members.map((member) => member.id))
  if (orderedImageIds.length !== members.length || new Set(orderedImageIds).size !== members.length || orderedImageIds.some((id) => !memberIds.has(id))) {
    throw new Error('Channel reorder must include every active set member exactly once')
  }
  const changes = orderedImageIds.flatMap((imageId, index): MutationChange[] => {
    const member = members.find((row) => row.id === imageId)!
    const slot = `C${index + 1}`
    if (member.channel_slot === slot) return []
    return [{
      tableName: 'images',
      entityId: imageId,
      updateFn: () => db.prepare('UPDATE images SET channel_slot = ?, last_edited_at = ? WHERE id = ?').run(slot, nowIso(), imageId)
    }]
  })
  if (changes.length > 0) mutateMany(db, changes)
}

export function updateChannelTitle(db: Database.Database, imageId: string, title: string | null): void {
  mutate(db, 'images', imageId, () => db.prepare('UPDATE images SET channel_title = ?, last_edited_at = ? WHERE id = ?').run(title, nowIso(), imageId))
}

// §8.7 — "no uniqueness constraint, confirmed neither existed before nor is added now" — colour
// never has collision logic, unlike slot above. Picking a real colour also clears channel_tint_off
// in the same write (2026-08-26: the old separate "tint off" checkbox folded into the colour
// picker itself — "Original" is the untinted choice, any real colour always implies tinted — so
// this stays a single undo step instead of two).
export function updateChannelColor(db: Database.Database, imageId: string, color: string | null): void {
  assertDisplayUnlocked(db, [imageId]) // Prompt 178 (LK-2) tint
  mutate(db, 'images', imageId, () => db.prepare('UPDATE images SET channel_color = ?, channel_tint_off = 0, last_edited_at = ? WHERE id = ?').run(color, nowIso(), imageId))
}

// §8.7's new tint toggle — still stored even while off, so switching tint back on doesn't lose
// the colour choice (the colour column itself is untouched by this).
export function updateChannelTintOff(db: Database.Database, imageId: string, tintOff: boolean): void {
  assertDisplayUnlocked(db, [imageId]) // Prompt 178 (LK-2) tint
  mutate(db, 'images', imageId, () => db.prepare('UPDATE images SET channel_tint_off = ?, last_edited_at = ? WHERE id = ?').run(tintOff ? 1 : 0, nowIso(), imageId))
}

// §6B.2 / R9 (Prompt 133) + CH-2 (Prompt 143): a channel's display numbers - the SAME four numbers as a lone image (Min, Max, Gamma, Invert). ONLY the fields present in `patch`
// are written; every other field keeps each channel's OWN value. A patch carrying just Min (or just Max) is checked against each channel's own other bound: a channel whose own
// Max would not stay above the new Min keeps its Min unchanged (never an inverted window). One mutateMany = one undo step for however many channels are patched.
export function updateChannelAdjustments(
  db: Database.Database,
  imageIds: readonly string[],
  patch: Partial<Pick<FullImageRow, 'display_min' | 'display_max' | 'display_gamma' | 'inverted'>>
): void {
  assertDisplayUnlocked(db, imageIds) // Prompt 178 (LK-2)
  const both = 'display_min' in patch && 'display_max' in patch
  if (both && typeof patch.display_min === 'number' && typeof patch.display_max === 'number' && !(patch.display_min < patch.display_max)) throw new Error('Min must be below Max.')
  if (patch.display_gamma !== undefined && !(patch.display_gamma >= 0.2 - 1e-9 && patch.display_gamma <= 5 + 1e-9)) throw new Error('Gamma must be between 0.20 and 5.00.')
  const ids = [...new Set(imageIds)]
  if (ids.length === 0) return
  const changes = ids.flatMap((imageId): MutationChange[] => [{
    tableName: 'images',
    entityId: imageId,
    updateFn: () => {
      const current = getFullImage(db, imageId)
      const sets: string[] = ['last_edited_at = ?']
      const values: Array<string | number | null> = [nowIso()]
      if (patch.display_gamma !== undefined) { sets.push('display_gamma = ?'); values.push(patch.display_gamma) }
      if (patch.inverted !== undefined) { sets.push('inverted = ?'); values.push(patch.inverted) }
      if ('display_min' in patch || 'display_max' in patch) {
        const nextMin = 'display_min' in patch ? patch.display_min ?? null : current.display_min
        const nextMax = 'display_max' in patch ? patch.display_max ?? null : current.display_max
        const ordered = typeof nextMin !== 'number' || typeof nextMax !== 'number' || nextMin < nextMax
        if (both || ordered) {
          if ('display_min' in patch) { sets.push('display_min = ?'); values.push(nextMin) }
          if ('display_max' in patch) { sets.push('display_max = ?'); values.push(nextMax) }
        }
      }
      db.prepare(`UPDATE images SET ${sets.join(', ')} WHERE id = ?`).run(...values, imageId)
    }
  },
  // a float image's white point is what Quant Invert is relative to (until Prompt 134 retires that): an INVERTED float image's cached results go stale with it (same undo step).
  ...(('display_min' in patch || 'display_max' in patch) && (db.prepare('SELECT quant_inverted, pixel_format FROM images WHERE id = ?').get(imageId) as { quant_inverted: number; pixel_format: string | null } | undefined)?.quant_inverted === 1 && getFullImage(db, imageId).pixel_format === 'float' ? planInvalidateQuantResultsForImage(db, imageId) : [])
  ])
  mutateMany(db, changes)
}

// §8.5. `annotation` is duck-typed to just the one field this needs. Returns the full shared
// `ImageRow` (not this file's own trimmed local `ImageRow`) — Prompt 7's rasterization callers
// (§6.1/§6.2, via Save as New Image / Copy as Image) need mime_type/gamma/contrast/brightness/
// inverted, none of which the local interface carries.
function getFullImage(db: Database.Database, id: string): FullImageRow {
  const row = db.prepare('SELECT * FROM images WHERE id = ?').get(id) as FullImageRow | undefined
  if (!row) throw new Error(`Image not found: ${id}`)
  return row
}

export function resolveSourceImage(db: Database.Database, annotation: { image_id: string }): FullImageRow {
  return getFullImage(db, annotation.image_id)
}

export function resolveSetLeadImage(db: Database.Database, setId: string): FullImageRow | undefined {
  return db
    .prepare(
      `SELECT i.* FROM images i JOIN filesystem_items f ON f.id = i.id
       WHERE i.image_set_id = ? AND f.is_archived = 0
       ORDER BY CASE WHEN i.channel_slot IS NULL THEN 1 ELSE 0 END,
                CAST(SUBSTR(i.channel_slot, 2) AS INTEGER), i.uploaded_at, i.id LIMIT 1`
    )
    .get(setId) as FullImageRow | undefined
}
