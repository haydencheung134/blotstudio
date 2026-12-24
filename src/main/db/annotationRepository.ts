import crypto from 'node:crypto'
import { escapeLikePattern } from '../../shared/tagInput'
import path from 'node:path'
import fs from 'node:fs/promises'
import type Database from 'better-sqlite3'
import { encodeEntityId, mutate, mutateMany, type MutationChange } from './mutate'
import { resolveSourceImage } from './imageSetRepository'
import { rasterizeCropBaked, rasterizeCropLossless, rasterizeCropToPngBuffer } from '../export/rasterizeCrop'
import { persistPreparedStats, prepareOriginal } from '../import/prepareOriginal'
import { rasterSourceOf } from './imageRepository'
import { sha256Stream } from '../import/hash'
import { renameToReadable } from '../storage/originalFilesRename'
import { scaleAnnotationGeometry } from '../../shared/cropGeometry'
import type { AnnotationGeometry, AnnotationRow, AnnotationUpdate, AnnotationWithTags, CreateAnnotationInput, RegionChannelMember, SaveAsNewImageMode } from '../../shared/annotationTypes'
import { assertCropsDeletable, assertCropsUnlocked } from './lockGate'
import { reportSizeSkips, splitBySize } from './imageSizeGate'
import { planAntibodyClone, planAntibodyDelete, getAntibodies } from './cropAntibodyRepository'

function now(): string { return new Date().toISOString() }
function row(db: Database.Database, id: string): AnnotationRow | undefined { return db.prepare('SELECT * FROM annotations WHERE id = ?').get(id) as AnnotationRow | undefined }

// Every MW mark present on a channel applies to every crop on that channel. Diffing the join rows
// makes this safe for both a brand-new annotation and an orphan carrier re-homed to another
// channel, while keeping the crop write and its marker attachments in one undo step.
export function planMwMarkAttachments(db: Database.Database, annotationId: string, imageId: string): MutationChange[] {
  const existing = new Set((db.prepare(
    `SELECT mc.mw_mark_id FROM mw_mark_crops mc
     JOIN mw_marks m ON m.id = mc.mw_mark_id
     WHERE mc.annotation_id = ? AND m.auto_attach = 1`
  ).all(annotationId) as Array<{ mw_mark_id: string }>).map((entry) => entry.mw_mark_id))
  // Explicitly bound marks retain exactly the crop links the user picked; only automatic marks
  // participate in the order-independent "new crop attaches to marks already on this channel" rule.
  const desired = new Set((db.prepare('SELECT id FROM mw_marks WHERE image_id = ? AND auto_attach = 1').all(imageId) as Array<{ id: string }>).map((entry) => entry.id))
  return [
    ...[...existing].filter((markId) => !desired.has(markId)).map((markId): MutationChange => ({
      tableName: 'mw_mark_crops',
      entityId: encodeEntityId('mw_mark_crops', { mw_mark_id: markId, annotation_id: annotationId }),
      updateFn: () => db.prepare('DELETE FROM mw_mark_crops WHERE mw_mark_id = ? AND annotation_id = ?').run(markId, annotationId)
    })),
    ...[...desired].filter((markId) => !existing.has(markId)).map((markId): MutationChange => ({
      tableName: 'mw_mark_crops',
      entityId: encodeEntityId('mw_mark_crops', { mw_mark_id: markId, annotation_id: annotationId }),
      updateFn: () => db.prepare('INSERT OR IGNORE INTO mw_mark_crops (mw_mark_id, annotation_id) VALUES (?, ?)').run(markId, annotationId)
    }))
  ]
}
// §10.4/§10.1.1 — the one place other repositories reach into `annotations` by id (crop
// insertion's frame derivation, and the crop browser's source-image resolution for rendering).
// No new public IPC surface needed for this: both callers are main-process-internal and derive
// what they actually need (a frame, a resolved ImageRow) server-side rather than round-tripping
// the raw annotation row out to the renderer.
export function getAnnotation(db: Database.Database, id: string): AnnotationRow | undefined { return row(db, id) }
export function listAnnotations(db: Database.Database, imageId: string): AnnotationWithTags[] {
  // Orphans keep their carrier row and geometry visible on that image so the user can select and
  // reassign them. Figure/crop-browser queries continue to exclude them until a channel is set.
  const annotations = db.prepare(`SELECT a.*, EXISTS(SELECT 1 FROM annotation_hidden_channels ahc WHERE ahc.annotation_id = a.id AND ahc.image_id = ?) AS is_hidden_on_current_image FROM annotations a WHERE a.image_id = ? ORDER BY a.last_edited_at DESC`).all(imageId, imageId) as AnnotationWithTags[]
  const tagsFor = db.prepare('SELECT t.id, t.name FROM tags t JOIN annotation_tags at ON at.tag_id = t.id WHERE at.annotation_id = ? ORDER BY t.name')
  const antibodies = getAntibodies(db, annotations.map((a) => a.id)) // Prompt 191 (AB-2)
  return annotations.map((annotation) => ({ ...annotation, is_hidden_on_current_image: Boolean(annotation.is_hidden_on_current_image), tags: tagsFor.all(annotation.id) as AnnotationWithTags['tags'], antibody: antibodies.get(annotation.id) ?? null }))
}

export function toggleAnnotationHiddenOnChannel(db: Database.Database, annotationId: string, imageId: string): void {
  const exists = db.prepare('SELECT 1 FROM annotation_hidden_channels WHERE annotation_id = ? AND image_id = ?').get(annotationId, imageId) !== undefined
  mutate(db, 'annotation_hidden_channels', `${annotationId}::${imageId}`, () => {
    if (exists) db.prepare('DELETE FROM annotation_hidden_channels WHERE annotation_id = ? AND image_id = ?').run(annotationId, imageId)
    else db.prepare('INSERT INTO annotation_hidden_channels (annotation_id, image_id) VALUES (?, ?)').run(annotationId, imageId)
  })
}
export function createAnnotation(db: Database.Database, input: CreateAnnotationInput): AnnotationRow {
  const requestedImageIds = [...new Set(input.targetImageIds?.length ? input.targetImageIds : [input.imageId])]
  const requestedImages = requestedImageIds
    .map((id) => db.prepare(`SELECT i.id, i.image_set_id, i.channel_slot, i.pixel_width, i.pixel_height
      FROM images i JOIN filesystem_items f ON f.id = i.id
      WHERE i.id = ? AND f.is_archived = 0`).get(id) as {
      id: string; image_set_id: string | null; channel_slot: string | null; pixel_width: number; pixel_height: number
    } | undefined)
    .filter((image): image is NonNullable<typeof image> => image !== undefined)
  const sourceImage = requestedImages.find((image) => image.id === input.imageId)
  if (!sourceImage) throw new Error('Image not found.')

  // A multiple-channel creation is meaningful only within one set. Sort here as well as in the
  // renderer so C1 is always the carrier even if a caller supplies ids in click order.
  const targets = sourceImage.image_set_id
    ? requestedImages
      .filter((image) => image.image_set_id === sourceImage.image_set_id && image.channel_slot !== null)
      .sort((a, b) => Number(a.channel_slot!.slice(1)) - Number(b.channel_slot!.slice(1)) || a.id.localeCompare(b.id))
    : [sourceImage]
  // IS-1: only members of the same oriented size join the new crop
  const sizeSplit = splitBySize(db, sourceImage.id, targets.map((target) => target.id))
  const sizeOk = new Set(sizeSplit.allowed)
  reportSizeSkips(sizeSplit.skipped)
  const sameSized = targets.filter((target) => sizeOk.has(target.id))
  const primary = sameSized[0] ?? sourceImage
  const regionId = primary.image_set_id ? crypto.randomUUID() : null
  const timestamp = now()
  const primaryId = crypto.randomUUID()
  const changes: MutationChange[] = (sameSized.length > 0 ? sameSized : [sourceImage]).flatMap((target): MutationChange[] => {
    const id = target.id === primary.id ? primaryId : crypto.randomUUID()
    const geometry = target.id === primary.id
      ? input.geometry
      : scaleAnnotationGeometry(input.tool, input.geometry, target.pixel_width / primary.pixel_width, target.pixel_height / primary.pixel_height)
    // Entry name identifies a new crop; channel membership is represented by the region itself.
    // Keep existing stored names intact, but do not assign a generated Cn name to new rows.
    const name = ''
    return [
      {
        tableName: 'annotations',
        entityId: id,
        updateFn: () => db.prepare(`INSERT INTO annotations (id,image_id,name,entry_name,protein_name,tool,geometry_json,linked_group_id,is_orphaned,created_at,last_edited_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(id, target.id, name, '', '', input.tool, JSON.stringify(geometry), regionId, 0, timestamp, timestamp)
      },
      ...planMwMarkAttachments(db, id, target.id)
    ]
  })
  mutateMany(db, changes)
  return row(db, primaryId)!
}
export function updateAnnotation(db: Database.Database, id: string, update: AnnotationUpdate): void {
  const current = row(db, id); if (!current) return
  if (update.geometry !== undefined) assertCropsUnlocked(db, [id]) // Prompt 178 (LK-1): a crop in a locked figure (or its linked sibling) does not move
  const sets: string[] = []; const values: unknown[] = []
  if (update.geometry !== undefined) { sets.push('geometry_json = ?'); values.push(JSON.stringify(update.geometry)) }
  if (update.entryName !== undefined) { sets.push('entry_name = ?'); values.push(update.entryName) }
  if (update.proteinName !== undefined) { sets.push('protein_name = ?'); values.push(update.proteinName) }
  if (update.notes !== undefined) { sets.push('notes = ?'); values.push(update.notes) }
  if (update.isLocked !== undefined) { sets.push('is_locked = ?'); values.push(update.isLocked ? 1 : 0) }
  if (!sets.length) return
  sets.push('last_edited_at = ?'); values.push(now())

  const changes: MutationChange[] = [
    { tableName: 'annotations', entityId: id, updateFn: () => db.prepare(`UPDATE annotations SET ${sets.join(', ')} WHERE id = ?`).run(...values, id) }
  ]

  // §8.5 — propagate a geometry edit through an already-linked group, scaled per sibling's own
  // pixel dimensions relative to THIS annotation's own image. Only a geometry edit propagates —
  // metadata (entryName/proteinName/notes/isLocked) stays independent per sibling, per spec's own
  // "otherwise fully independent" framing. Composed into this SAME mutateMany() call below, so the
  // primary edit and every propagated sibling write land in one undo step.
  if (update.geometry !== undefined && current.linked_group_id !== null) {
    const sourceImage = db.prepare('SELECT pixel_width, pixel_height FROM images WHERE id = ?').get(current.image_id) as
      | { pixel_width: number; pixel_height: number }
      | undefined
    if (sourceImage) {
      const siblings = db.prepare('SELECT * FROM annotations WHERE linked_group_id = ? AND id != ? AND is_orphaned = 0').all(current.linked_group_id, id) as AnnotationRow[]
      for (const sibling of siblings) {
        const targetImage = db.prepare('SELECT pixel_width, pixel_height FROM images WHERE id = ?').get(sibling.image_id) as
          | { pixel_width: number; pixel_height: number }
          | undefined
        if (!targetImage) continue
        const siblingSplit = splitBySize(db, current.image_id, [sibling.image_id]) // IS-1: a sibling of another size is not moved
        if (siblingSplit.skipped.length > 0) { reportSizeSkips(siblingSplit.skipped); continue }
        const scaleX = targetImage.pixel_width / sourceImage.pixel_width
        const scaleY = targetImage.pixel_height / sourceImage.pixel_height
        const scaledGeometry = scaleAnnotationGeometry(current.tool, update.geometry, scaleX, scaleY)
        changes.push({
          tableName: 'annotations',
          entityId: sibling.id,
          updateFn: () => db.prepare('UPDATE annotations SET geometry_json = ?, last_edited_at = ? WHERE id = ?').run(JSON.stringify(scaledGeometry), now(), sibling.id)
        })
      }
    }
  }

  mutateMany(db, changes)
}

// §8.5 — "Apply to channel(s)": creates linked sibling annotation rows on the chosen target
// images, geometry scaled by each target's own pixel dimensions relative to the source. The
// source is retroactively joined into its own new group the first time it's linked to anything.
// One mutateMany() covering the group-id retrofit (if any) plus every new sibling insert — one
// undo step for the whole action, regardless of how many targets.
export function applyAnnotationToChannels(db: Database.Database, sourceAnnotationId: string, targetImageIds: string[]): void {
  const source = row(db, sourceAnnotationId)
  if (!source || targetImageIds.length === 0) return
  const sourceImage = db.prepare('SELECT pixel_width, pixel_height FROM images WHERE id = ?').get(source.image_id) as
    | { pixel_width: number; pixel_height: number }
    | undefined
  if (!sourceImage) return

  const groupId = source.linked_group_id ?? crypto.randomUUID()
  const changes: MutationChange[] = []
  if (source.linked_group_id === null) {
    changes.push({ tableName: 'annotations', entityId: sourceAnnotationId, updateFn: () => db.prepare('UPDATE annotations SET linked_group_id = ? WHERE id = ?').run(groupId, sourceAnnotationId) })
  }

  // Defensive: skip a target image that already has a sibling in this group (the picker's own
  // "already-linked channels excluded" UI should already prevent this, but a duplicate sibling on
  // the same channel would be a genuine data bug worth guarding against directly, not just at the
  // UI layer).
  const alreadyLinkedImageIds =
    source.linked_group_id !== null
      ? new Set((db.prepare('SELECT image_id FROM annotations WHERE linked_group_id = ?').all(source.linked_group_id) as Array<{ image_id: string }>).map((r) => r.image_id))
      : new Set<string>()

  const sourceGeometry = JSON.parse(source.geometry_json) as AnnotationGeometry
  const timestamp = now()
  const applySplit = splitBySize(db, source.image_id, targetImageIds) // IS-1
  reportSizeSkips(applySplit.skipped)
  for (const targetImageId of applySplit.allowed) {
    if (alreadyLinkedImageIds.has(targetImageId)) continue
    const targetImage = db.prepare('SELECT channel_slot, pixel_width, pixel_height FROM images WHERE id = ?').get(targetImageId) as
      | { channel_slot: string | null; pixel_width: number; pixel_height: number }
      | undefined
    if (!targetImage) continue
    const scaleX = targetImage.pixel_width / sourceImage.pixel_width
    const scaleY = targetImage.pixel_height / sourceImage.pixel_height
    const scaledGeometry = scaleAnnotationGeometry(source.tool, sourceGeometry, scaleX, scaleY)
    // Same defaultName convention createAnnotation already uses (a per-image running count of
    // existing crops -> "C{n}") — independent of the source's own current name, per spec.
    const newName = ''
    const newId = crypto.randomUUID()
    changes.push(
      {
        tableName: 'annotations',
        entityId: newId,
        updateFn: () =>
          db
            .prepare(
              `INSERT INTO annotations (id,image_id,name,entry_name,protein_name,tool,geometry_json,linked_group_id,is_orphaned,notes,created_at,last_edited_at)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
            )
            .run(newId, targetImageId, newName, '', '', source.tool, JSON.stringify(scaledGeometry), groupId, 0, '', timestamp, timestamp)
      },
      ...planMwMarkAttachments(db, newId, targetImageId)
    )
  }
  if (changes.length === 0 || (changes.length === 1 && source.linked_group_id === null)) return
  mutateMany(db, changes)
}

// §8.5 — for the "Apply to channel(s)" picker: which image ids already have a sibling in this
// annotation's own linked group, so the picker can exclude them ("already-linked channels
// excluded", per spec). Empty for an unlinked annotation (linked_group_id null) — nothing to
// exclude yet.
export function getLinkedSiblingImageIds(db: Database.Database, annotationId: string): string[] {
  const source = row(db, annotationId)
  if (!source || source.linked_group_id === null) return []
  return (db.prepare('SELECT image_id FROM annotations WHERE linked_group_id = ?').all(source.linked_group_id) as Array<{ image_id: string }>).map((r) => r.image_id)
}

export function getRegionChannels(db: Database.Database, annotationId: string): RegionChannelMember[] {
  const source = row(db, annotationId)
  if (!source) return []
  const set = db.prepare('SELECT image_set_id FROM images WHERE id = ?').get(source.image_id) as { image_set_id: string | null } | undefined
  if (!set?.image_set_id) return []
  if (source.linked_group_id === null) {
    const members = db.prepare(
      `SELECT i.id AS imageId, i.channel_slot AS channelSlot
       FROM images i JOIN filesystem_items f ON f.id = i.id
       WHERE i.image_set_id = ? AND f.is_archived = 0
       ORDER BY CAST(SUBSTR(i.channel_slot, 2) AS INTEGER), i.uploaded_at, i.id`
    ).all(set.image_set_id) as Array<{ imageId: string; channelSlot: string }>
    return members.map((member) => ({ ...member, annotationId: member.imageId === source.image_id ? source.id : null }))
  }
  return db.prepare(
    `SELECT i.id AS imageId, i.channel_slot AS channelSlot, a.id AS annotationId
     FROM images i JOIN filesystem_items f ON f.id = i.id
     LEFT JOIN annotations a ON a.image_id = i.id AND a.linked_group_id = ? AND a.is_orphaned = 0
     WHERE i.image_set_id = ? AND f.is_archived = 0
     ORDER BY CAST(SUBSTR(i.channel_slot, 2) AS INTEGER), i.uploaded_at, i.id`
  ).all(source.linked_group_id, set.image_set_id) as RegionChannelMember[]
}

export function listOrphanedAnnotationsForSet(db: Database.Database, setId: string): AnnotationRow[] {
  return db.prepare(
    `SELECT a.* FROM annotations a JOIN images i ON i.id = a.image_id
     WHERE a.is_orphaned = 1 AND a.linked_group_id IS NOT NULL AND i.image_set_id = ?
     ORDER BY a.last_edited_at DESC`
  ).all(setId) as AnnotationRow[]
}

function planDeleteAnnotationRows(db: Database.Database, annotationIds: readonly string[]): MutationChange[] {
  const ids = [...new Set(annotationIds)]
  if (ids.length === 0) return []
  assertCropsDeletable(db, ids) // Prompt 178 (LK-1)
  const placeholders = ids.map(() => '?').join(', ')
  const cells = db.prepare(
    `SELECT fc.id, fr.panel_id FROM figure_cells fc JOIN figure_rows fr ON fr.id = fc.row_id
     WHERE fc.crop_annotation_id IN (${placeholders})`
  ).all(...ids) as Array<{ id: string; panel_id: string }>
  const tags = db.prepare(`SELECT annotation_id, tag_id FROM annotation_tags WHERE annotation_id IN (${placeholders})`).all(...ids) as Array<{ annotation_id: string; tag_id: string }>
  const hidden = db.prepare(`SELECT annotation_id, image_id FROM annotation_hidden_channels WHERE annotation_id IN (${placeholders})`).all(...ids) as Array<{ annotation_id: string; image_id: string }>
  const markLinks = db.prepare(`SELECT mw_mark_id, annotation_id FROM mw_mark_crops WHERE annotation_id IN (${placeholders})`).all(...ids) as Array<{ mw_mark_id: string; annotation_id: string }>
  return [
    ...cells.map((cell) => ({ tableName: 'figure_cells', entityId: cell.id, updateFn: () => db.prepare("UPDATE figure_cells SET content_type='empty', crop_annotation_id=NULL, crop_frame_json=NULL, frame_height_px=NULL WHERE id=?").run(cell.id) })),
    ...tags.map((tag) => ({ tableName: 'annotation_tags', entityId: encodeEntityId('annotation_tags', tag), updateFn: () => {} })),
    ...planAntibodyDelete(db, ids), // Prompt 191 (AB-6)
    ...hidden.map((entry) => ({ tableName: 'annotation_hidden_channels', entityId: encodeEntityId('annotation_hidden_channels', entry), updateFn: () => {} })),
    ...markLinks.map((entry) => ({ tableName: 'mw_mark_crops', entityId: encodeEntityId('mw_mark_crops', entry), updateFn: () => {} })),
    ...ids.map((id) => ({ tableName: 'annotations', entityId: id, updateFn: () => db.prepare('DELETE FROM annotations WHERE id=?').run(id) }))
  ]
}

export function setAnnotationChannelMembership(
  db: Database.Database,
  annotationId: string,
  targetImageId: string,
  applied: boolean
): AnnotationRow | undefined {
  const source = row(db, annotationId)
  if (!source) return undefined
  const sourceImage = db.prepare('SELECT image_set_id, channel_slot, pixel_width, pixel_height FROM images WHERE id = ?').get(source.image_id) as
    | { image_set_id: string | null; channel_slot: string | null; pixel_width: number; pixel_height: number }
    | undefined
  if (!sourceImage?.image_set_id) return undefined
  const target = db.prepare(
    `SELECT i.channel_slot, i.pixel_width, i.pixel_height
     FROM images i JOIN filesystem_items f ON f.id = i.id
     WHERE i.id = ? AND i.image_set_id = ? AND f.is_archived = 0`
  ).get(targetImageId, sourceImage.image_set_id) as { channel_slot: string | null; pixel_width: number; pixel_height: number } | undefined
  if (!target?.channel_slot) return undefined

  const regionId = source.linked_group_id ?? crypto.randomUUID()
  const regionRows = source.linked_group_id === null
    ? [source]
    : db.prepare('SELECT * FROM annotations WHERE linked_group_id = ?').all(regionId) as AnnotationRow[]
  const sourceForGeometry = regionRows.find((entry) => entry.is_orphaned === 0) ?? source
  const sourceGeometryImage = db.prepare('SELECT pixel_width, pixel_height FROM images WHERE id = ?').get(sourceForGeometry.image_id) as {
    pixel_width: number; pixel_height: number
  }
  const existing = regionRows.find((entry) => entry.image_id === targetImageId && entry.is_orphaned === 0)

  if (applied) {
    if (!existing) {
      // IS-1: a member of another size gets nothing (nothing written, a note says why)
      const sizeSplit = splitBySize(db, sourceForGeometry.image_id, [targetImageId])
      if (sizeSplit.skipped.length > 0) { reportSizeSkips(sizeSplit.skipped); return undefined }
    }
    if (existing) {
      if (source.linked_group_id === null) {
        mutate(db, 'annotations', source.id, () => db.prepare('UPDATE annotations SET linked_group_id = ? WHERE id = ?').run(regionId, source.id))
      }
      return row(db, existing.id)
    }
    const carrier = regionRows.find((entry) => entry.is_orphaned === 1)
    const geometry = scaleAnnotationGeometry(
      sourceForGeometry.tool,
      JSON.parse(sourceForGeometry.geometry_json) as AnnotationGeometry,
      target.pixel_width / sourceGeometryImage.pixel_width,
      target.pixel_height / sourceGeometryImage.pixel_height
    )
    if (carrier) {
      mutateMany(db, [
        ...(source.linked_group_id === null ? [{ tableName: 'annotations', entityId: source.id, updateFn: () => db.prepare('UPDATE annotations SET linked_group_id = ? WHERE id = ?').run(regionId, source.id) }] : []),
        // Re-homing modifies an existing carrier, so preserve its stored name exactly.
        { tableName: 'annotations', entityId: carrier.id, updateFn: () => db.prepare('UPDATE annotations SET image_id = ?, geometry_json = ?, is_orphaned = 0, last_edited_at = ? WHERE id = ?').run(targetImageId, JSON.stringify(geometry), now(), carrier.id) },
        ...planMwMarkAttachments(db, carrier.id, targetImageId)
      ])
      return row(db, carrier.id)
    }
    const id = crypto.randomUUID()
    const timestamp = now()
    mutateMany(db, [
      ...(source.linked_group_id === null ? [{ tableName: 'annotations', entityId: source.id, updateFn: () => db.prepare('UPDATE annotations SET linked_group_id = ? WHERE id = ?').run(regionId, source.id) }] : []),
      { tableName: 'annotations', entityId: id, updateFn: () => db.prepare(`INSERT INTO annotations (id,image_id,name,entry_name,protein_name,tool,geometry_json,linked_group_id,is_orphaned,notes,created_at,last_edited_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, targetImageId, '', '', '', sourceForGeometry.tool, JSON.stringify(geometry), regionId, 0, '', timestamp, timestamp) },
      ...planMwMarkAttachments(db, id, targetImageId)
    ])
    return row(db, id)
  }

  if (!existing) return undefined
  const appliedRows = regionRows.filter((entry) => entry.is_orphaned === 0)
  if (appliedRows.length === 1) {
    mutateMany(db, [{ tableName: 'annotations', entityId: existing.id, updateFn: () => db.prepare('UPDATE annotations SET is_orphaned = 1, last_edited_at = ? WHERE id = ?').run(now(), existing.id) }])
    return row(db, existing.id)
  }
  mutateMany(db, planDeleteAnnotationRows(db, [existing.id]))
  return undefined
}

// §8.5 — "Unlink from other channels": cheap, spec explicitly calls for including it. Clears
// linked_group_id on just the one selected sibling; every other sibling in the group stays linked
// to each other.
export function unlinkAnnotationFromGroup(db: Database.Database, id: string): void {
  mutate(db, 'annotations', id, () => db.prepare('UPDATE annotations SET linked_group_id = NULL WHERE id = ?').run(id))
}
function planAnnotationClone(
  db: Database.Database,
  source: AnnotationRow,
  id: string,
  imageId: string,
  geometryJson: string,
  name: string,
  linkedGroupId: string | null,
  timestamp: string
): MutationChange[] {
  const tags = db.prepare('SELECT tag_id FROM annotation_tags WHERE annotation_id = ?').all(source.id) as Array<{ tag_id: string }>
  return [
    {
      tableName: 'annotations',
      entityId: id,
      updateFn: () => db.prepare(
        `INSERT INTO annotations (id,image_id,name,entry_name,protein_name,tool,geometry_json,replicate_group_id,is_loading_control,linked_loading_control_id,expected_mw_kda,is_locked,notes,linked_group_id,is_orphaned,created_at,last_edited_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      ).run(id, imageId, name, source.entry_name, source.protein_name, source.tool, geometryJson, source.replicate_group_id, source.is_loading_control, null, source.expected_mw_kda, 0, source.notes, linkedGroupId, 0, timestamp, timestamp),
    },
    ...tags.map((tag): MutationChange => ({
      tableName: 'annotation_tags',
      entityId: encodeEntityId('annotation_tags', { annotation_id: id, tag_id: tag.tag_id }),
      updateFn: () => db.prepare('INSERT INTO annotation_tags (annotation_id,tag_id) VALUES (?,?)').run(id, tag.tag_id)
    })),
    ...planAntibodyClone(db, source.id, id), // Prompt 191 (AB-6): a copy / paste / duplicate carries the antibody record
    ...planMwMarkAttachments(db, id, imageId)
  ]
}

function clone(db: Database.Database, source: AnnotationRow, imageId: string, geometryJson: string, duplicate: boolean): AnnotationRow {
  const appliedSiblings = source.linked_group_id === null
    ? []
    : db.prepare('SELECT * FROM annotations WHERE linked_group_id = ? AND is_orphaned = 0').all(source.linked_group_id) as AnnotationRow[]
  const destinationSource = appliedSiblings.find((sibling) => sibling.image_id === imageId)

  // §8.5: a region copy remains a region. This only applies when the destination is one of the
  // source region's currently applied channels; a paste onto a different image retains the
  // established single-crop behaviour.
  if (!destinationSource) {
    const id = crypto.randomUUID()
    mutateMany(db, planAnnotationClone(db, source, id, imageId, geometryJson, duplicate ? `${source.name} copy` : source.name, null, now()))
    return row(db, id)!
  }

  const destinationImage = db.prepare('SELECT pixel_width, pixel_height FROM images WHERE id = ?').get(imageId) as
    | { pixel_width: number; pixel_height: number }
    | undefined
  if (!destinationImage) throw new Error('Destination image not found.')

  const linkedGroupId = crypto.randomUUID()
  const timestamp = now()
  const idsByImageId = new Map<string, string>()
  const changes: MutationChange[] = []
  const pasteSplit = splitBySize(db, imageId, appliedSiblings.map((sibling) => sibling.image_id)) // IS-1: the region copy follows same-sized channels only
  reportSizeSkips(pasteSplit.skipped)
  const pasteOk = new Set(pasteSplit.allowed)
  for (const sibling of appliedSiblings) {
    if (!pasteOk.has(sibling.image_id)) continue
    const targetImage = db.prepare('SELECT pixel_width, pixel_height FROM images WHERE id = ?').get(sibling.image_id) as
      | { pixel_width: number; pixel_height: number }
      | undefined
    if (!targetImage) continue
    const id = crypto.randomUUID()
    idsByImageId.set(sibling.image_id, id)
    const geometry = sibling.image_id === imageId
      ? geometryJson
      : JSON.stringify(scaleAnnotationGeometry(
          sibling.tool,
          JSON.parse(geometryJson) as AnnotationGeometry,
          targetImage.pixel_width / destinationImage.pixel_width,
          targetImage.pixel_height / destinationImage.pixel_height
        ))
    changes.push(...planAnnotationClone(
      db,
      sibling,
      id,
      sibling.image_id,
      geometry,
      duplicate ? `${sibling.name} copy` : sibling.name,
      linkedGroupId,
      timestamp
    ))
  }
  mutateMany(db, changes)
  return row(db, idsByImageId.get(imageId)!)!
}

export function duplicateAnnotation(db: Database.Database, id: string, geometryJson: string): AnnotationRow | undefined {
  const source = row(db, id)
  return source ? clone(db, source, source.image_id, geometryJson, true) : undefined
}

export function pasteAnnotation(db: Database.Database, imageId: string, sourceId: string, geometryJson: string): AnnotationRow | undefined {
  const source = row(db, sourceId)
  return source ? clone(db, source, imageId, geometryJson, false) : undefined
}
// §8.3.1's confirmation modal: "This crop is used in <refCount> figure cell(s)."
export function figureCellRefCount(db: Database.Database, annotationId: string): number {
  const annotation = row(db, annotationId)
  const rows = annotation?.linked_group_id
    ? db.prepare('SELECT id FROM annotations WHERE linked_group_id = ?').all(annotation.linked_group_id) as Array<{ id: string }>
    : [{ id: annotationId }]
  const placeholders = rows.map(() => '?').join(', ')
  const result = db.prepare(`SELECT COUNT(*) AS count FROM figure_cells WHERE crop_annotation_id IN (${placeholders})`).get(...rows.map((entry) => entry.id)) as {
    count: number
  }
  return result.count
}
export function deleteAnnotation(db: Database.Database, id: string): void {
  deleteAnnotationSelection(db, [id], [])
}

// §8.3/§8.4 — a crop marquee can contain both crops and MW marks. Keep every dependent
// figure-cell/tag update and each deletion in one mutateMany() so the entire selection is one
// reversible command, rather than composing the old per-entity delete calls into multiple undo
// steps.
export function deleteAnnotationSelection(db: Database.Database, annotationIds: string[], markIds: string[]): void {
  const requestedAnnotationIds = [...new Set(annotationIds)]
  const regionIds = requestedAnnotationIds
    .map((id) => row(db, id)?.linked_group_id)
    .filter((id): id is string => id !== null && id !== undefined)
  const uniqueAnnotationIds = [...new Set([
    ...requestedAnnotationIds,
    ...regionIds.flatMap((regionId) => (db.prepare('SELECT id FROM annotations WHERE linked_group_id = ?').all(regionId) as Array<{ id: string }>).map((entry) => entry.id))
  ])]
  const uniqueMarkIds = [...new Set(markIds)]
  if (uniqueAnnotationIds.length === 0 && uniqueMarkIds.length === 0) return
  const placeholders = uniqueAnnotationIds.map(() => '?').join(', ')
  const cells = uniqueAnnotationIds.length === 0
    ? []
    : db.prepare(
        `SELECT fc.id, fr.panel_id
         FROM figure_cells fc
         JOIN figure_rows fr ON fr.id = fc.row_id
         WHERE fc.crop_annotation_id IN (${placeholders})`
      ).all(...uniqueAnnotationIds) as Array<{ id: string; panel_id: string }>
  mutateMany(
    db,
    [
      ...planDeleteAnnotationRows(db, uniqueAnnotationIds),
      ...uniqueMarkIds.map((id) => ({ tableName: 'mw_marks', entityId: id, updateFn: () => db.prepare('DELETE FROM mw_marks WHERE id=?').run(id) }))
    ],
    { touchFigureIds: [...new Set(cells.map((cell) => cell.panel_id))] }
  )
}

/*
  const cells = db.prepare(
    `SELECT fc.id, fr.panel_id
     FROM figure_cells fc
     JOIN figure_rows fr ON fr.id = fc.row_id
     WHERE fc.crop_annotation_id = ?`
  ).all(id) as Array<{ id: string; panel_id: string }>
  const tags = db.prepare('SELECT annotation_id, tag_id FROM annotation_tags WHERE annotation_id = ?').all(id) as Array<{ annotation_id: string; tag_id: string }>
  mutateMany(
    db,
    [...cells.map((cell) => ({ tableName: 'figure_cells', entityId: cell.id, updateFn: () => db.prepare("UPDATE figure_cells SET content_type='empty', crop_annotation_id=NULL, crop_frame_json=NULL, frame_height_px=NULL WHERE id=?").run(cell.id) })), ...tags.map((tag) => ({ tableName: 'annotation_tags', entityId: encodeEntityId('annotation_tags', tag), updateFn: () => {} })), { tableName: 'annotations', entityId: id, updateFn: () => db.prepare('DELETE FROM annotations WHERE id=?').run(id) }],
    { touchFigureIds: [...new Set(cells.map((cell) => cell.panel_id))] }
  )
*/
// §8.5's exact cross-image-set query, applied to `annotations` — used by the MW-mark connector
// check (§5.3/§8.4) so a mark's green/black colour also considers annotations on OTHER members of
// the same image set, not just its own image_id. Not built for any earlier prompt; also the exact
// routine §8.4.1 (My Figures, not built yet) will need for figure-cell MW-label rendering, so it's
// named/scoped generally rather than folded into this prompt's one caller.
export function listAnnotationsVisibleToImage(db: Database.Database, imageId: string): AnnotationRow[] {
  return db
    .prepare(
      `SELECT * FROM annotations WHERE image_id IN (
         SELECT id FROM images WHERE id = ?
            OR image_set_id = (SELECT image_set_id FROM images WHERE id = ?)
       )`
    )
    .all(imageId, imageId) as AnnotationRow[]
}

// §8.3.8.1 — LIKE wildcards in the typed text are escaped so they match literally; an exact match
// sorts first, then prefix matches, then other substring matches. Returns a generous candidate list
// (50): the shared tag input drops tags the item already has and trims to 10 itself, so exclusions
// never leave the list short.
export function tagSuggestions(db: Database.Database, query: string): Array<{ id: string; name: string }> {
  const text = query.trim()
  if (text === '') return []
  const escaped = escapeLikePattern(text)
  return db.prepare(
    `SELECT id, name FROM tags
     WHERE name LIKE '%' || ? || '%' ESCAPE '\\' COLLATE NOCASE
     ORDER BY (name = ? COLLATE NOCASE) DESC, (name LIKE ? || '%' ESCAPE '\\' COLLATE NOCASE) DESC, name COLLATE NOCASE
     LIMIT 50`
  ).all(escaped, text, escaped) as Array<{ id: string; name: string }>
}
export function addAnnotationTag(db: Database.Database, annotationId: string, name: string): void {
  const trimmed = name.trim(); if (!trimmed) return; const existing = db.prepare('SELECT id FROM tags WHERE name = ? COLLATE NOCASE').get(trimmed) as { id: string } | undefined; const tagId = existing?.id ?? crypto.randomUUID()
  const changes = [{ tableName: 'annotation_tags', entityId: encodeEntityId('annotation_tags', { annotation_id: annotationId, tag_id: tagId }), updateFn: () => { if (!existing) db.prepare('INSERT INTO tags (id,name) VALUES (?,?)').run(tagId, trimmed); db.prepare('INSERT OR IGNORE INTO annotation_tags (annotation_id,tag_id) VALUES (?,?)').run(annotationId,tagId) } }]
  // New tag creation is intentionally captured as part of the same command too.
  if (!existing) changes.unshift({ tableName: 'tags', entityId: tagId, updateFn: () => {} })
  mutateMany(db, changes)
}
export function removeAnnotationTag(db: Database.Database, annotationId: string, tagId: string): void { mutate(db, 'annotation_tags', encodeEntityId('annotation_tags', { annotation_id: annotationId, tag_id: tagId }), () => db.prepare('DELETE FROM annotation_tags WHERE annotation_id=? AND tag_id=?').run(annotationId,tagId)) }

// §8.3.6 Save as New Image — rasterizeCropLossless (§6.2) writes the file(s) to disk (outside any
// transaction, since mutateMany's transaction must only contain the DB writes it can roll back),
// then one mutateMany() commits the filesystem_items + images rows as a single undo step. Per
// §12.2's documented limitation, undoing this removes the two DB rows but not the written files.
export async function saveAnnotationAsNewImage(
  db: Database.Database,
  projectRoot: string,
  annotationId: string,
  mode: SaveAsNewImageMode = 'raw'
): Promise<{ id: string; name: string } | undefined> {
  const ann = row(db, annotationId)
  if (!ann) return undefined
  const sourceImage = resolveSourceImage(db, ann)
  const baked = mode === 'bake'
  const rasterSource = await rasterSourceOf(db, projectRoot, sourceImage)
  const result = baked ? await rasterizeCropBaked(projectRoot, rasterSource, ann) : await rasterizeCropLossless(projectRoot, rasterSource, ann)

  const newImageId = crypto.randomUUID()
  const originalsDir = path.join(projectRoot, 'assets', 'originals')
  await fs.mkdir(originalsDir, { recursive: true })
  const writtenPath = path.join(originalsDir, `${newImageId}.${result.format}`)
  await fs.writeFile(writtenPath, result.buffer)
  const contentHash = await sha256Stream(writtenPath)
  // Prompt 272 (RN-1): the readable part is the new image's own name (`<crop> (from <source>)`)
  const destPath = await renameToReadable(writtenPath, `${ann.protein_name || ann.entry_name || ann.name || 'Cropped region'} (from ${sourceImage.original_filename}).${result.format}`, newImageId, contentHash)
  // R8: the crop keeps its RAW native values (a float crop is a 32-bit float TIFF, a 16-bit crop a 16-bit file) and the new image carries the SOURCE's four display numbers.
  // Prompt 134 (R8) `Bake display (8-bit)`: the picture is already through the transfer, so the new 8-bit image starts at ITS full data range, gamma 1, not inverted (no `display` given = the import default).
  const prepared = await prepareOriginal(projectRoot, newImageId, contentHash, destPath, result.format === 'tiff' ? 'image/tiff' : 'image/png', baked ? {} : { display: { min: result.display.min, max: result.display.max, gamma: result.display.gamma } })

  const sourceFsItem = db.prepare('SELECT parent_id FROM filesystem_items WHERE id = ?').get(sourceImage.id) as
    | { parent_id: string | null }
    | undefined
  const timestamp = now()
  const mimeType = result.format === 'tiff' ? 'image/tiff' : 'image/png'
  const name = `${ann.protein_name || ann.entry_name || ann.name || 'Cropped region'} (from ${sourceImage.original_filename})`
  const originalFilename = `${name}.${result.format}`

  mutateMany(db, [
    {
      tableName: 'filesystem_items',
      entityId: newImageId,
      updateFn: () =>
        db
          .prepare(
            `INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at)
             VALUES (?, ?, 'image', ?, 0, 0, ?, ?)`
          )
          .run(newImageId, sourceFsItem?.parent_id ?? null, name, timestamp, timestamp)
    },
    {
      tableName: 'images',
      entityId: newImageId,
      updateFn: () =>
        db
          .prepare(
            `INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, gamma, contrast, brightness, inverted, uploaded_at, last_edited_at,
                                 pixel_format, display_min, display_max, nominal_max, saturation_value, display_gamma)
             VALUES (?, ?, ?, ?, ?, ?, ?, 1.0, 1.0, 1.0, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            newImageId,
            mimeType,
            originalFilename,
            result.pixelWidth,
            result.pixelHeight,
            result.buffer.length,
            contentHash,
            !baked && result.display.inverted ? 1 : 0,
            timestamp,
            timestamp,
            prepared.pixelFormat,
            prepared.displayMin,
            prepared.displayMax,
            prepared.nominalMax,
            prepared.saturationValue,
            prepared.displayGamma
          )
    }
  ])
  persistPreparedStats(db, newImageId, prepared)

  return { id: newImageId, name }
}

// §8.3.6 Copy as Image — read-only, no DB write, not tracked in undo history. The clipboard write
// itself happens in the IPC layer (annotationsIpc.ts), since Electron's `clipboard`/`nativeImage`
// modules are used there, not in this file (kept sharp/better-sqlite3-only, like every other
// repository module).
export async function rasterizeAnnotationForClipboard(
  db: Database.Database,
  projectRoot: string,
  annotationId: string
): Promise<Buffer | undefined> {
  const ann = row(db, annotationId)
  if (!ann) return undefined
  const sourceImage = resolveSourceImage(db, ann)
  return rasterizeCropToPngBuffer(projectRoot, await rasterSourceOf(db, projectRoot, sourceImage), ann)
}
