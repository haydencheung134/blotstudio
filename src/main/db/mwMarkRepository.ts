import crypto from 'node:crypto'
import type Database from 'better-sqlite3'
import { mutate, mutateMany, type MutationChange } from './mutate'
import { imageSizeOf, reportNotes, reportSizeSkips, splitBySize } from './imageSizeGate'
import type { CreateMwMarkInput, MwMarkRow } from '../../shared/mwMarkTypes'
import { asMwUnit, mwNumberText, mwUnitOfMarks, parseMwValue, sameMwFamily, type MwUnit } from '../../shared/mwUnits'

function row(db: Database.Database, id: string): MwMarkRow | undefined { return db.prepare('SELECT * FROM mw_marks WHERE id = ?').get(id) as MwMarkRow | undefined }

function activeAnnotationIdsForImage(db: Database.Database, imageId: string): string[] {
  return (db.prepare('SELECT id FROM annotations WHERE image_id = ? AND is_orphaned = 0').all(imageId) as Array<{ id: string }>).map((annotation) => annotation.id)
}

function markGroupsForIds(db: Database.Database, requestedIds: readonly string[]): MwMarkRow[][] {
  const groups: MwMarkRow[][] = []
  const seen = new Set<string>()
  for (const id of [...new Set(requestedIds)]) {
    const mark = row(db, id)
    if (!mark) continue
    const key = mark.linked_group_id ?? mark.id
    if (seen.has(key)) continue
    seen.add(key)
    groups.push(mark.linked_group_id === null
      ? [mark]
      : db.prepare('SELECT * FROM mw_marks WHERE linked_group_id = ?').all(mark.linked_group_id) as MwMarkRow[])
  }
  return groups
}

function planSetMwMarkAttachments(
  db: Database.Database,
  marks: readonly MwMarkRow[],
  autoAttach: boolean,
  explicitAnnotationIds: readonly string[] = []
): MutationChange[] {
  if (marks.length === 0) return []
  const markIds = marks.map((mark) => mark.id)
  const explicitByImage = new Map<string, string[]>()
  if (!autoAttach && explicitAnnotationIds.length > 0) {
    const placeholders = explicitAnnotationIds.map(() => '?').join(', ')
    const rows = db.prepare(
      `SELECT id, image_id FROM annotations WHERE id IN (${placeholders}) AND is_orphaned = 0`
    ).all(...explicitAnnotationIds) as Array<{ id: string; image_id: string }>
    for (const annotation of rows) {
      const ids = explicitByImage.get(annotation.image_id)
      if (ids) ids.push(annotation.id)
      else explicitByImage.set(annotation.image_id, [annotation.id])
    }
  }
  const desired = new Set<string>()
  for (const mark of marks) {
    const annotationIds = autoAttach
      ? activeAnnotationIdsForImage(db, mark.image_id)
      : explicitByImage.get(mark.image_id) ?? []
    for (const annotationId of annotationIds) desired.add(`${mark.id}::${annotationId}`)
  }
  const placeholders = markIds.map(() => '?').join(', ')
  const existing = db.prepare(
    `SELECT mw_mark_id, annotation_id FROM mw_mark_crops WHERE mw_mark_id IN (${placeholders})`
  ).all(...markIds) as Array<{ mw_mark_id: string; annotation_id: string }>
  const existingKeys = new Set(existing.map((attachment) => `${attachment.mw_mark_id}::${attachment.annotation_id}`))
  return [
    ...marks.map((mark): MutationChange => ({
      tableName: 'mw_marks',
      entityId: mark.id,
      updateFn: () => db.prepare('UPDATE mw_marks SET auto_attach = ? WHERE id = ?').run(autoAttach ? 1 : 0, mark.id)
    })),
    ...existing.filter((attachment) => !desired.has(`${attachment.mw_mark_id}::${attachment.annotation_id}`)).map((attachment): MutationChange => ({
      tableName: 'mw_mark_crops',
      entityId: `${attachment.mw_mark_id}::${attachment.annotation_id}`,
      updateFn: () => db.prepare('DELETE FROM mw_mark_crops WHERE mw_mark_id = ? AND annotation_id = ?').run(attachment.mw_mark_id, attachment.annotation_id)
    })),
    ...[...desired].filter((key) => !existingKeys.has(key)).map((key): MutationChange => {
      const [markId, annotationId] = key.split('::')
      return {
        tableName: 'mw_mark_crops',
        entityId: key,
        updateFn: () => db.prepare('INSERT INTO mw_mark_crops (mw_mark_id, annotation_id) VALUES (?, ?)').run(markId, annotationId)
      }
    })
  ]
}

// Prompt 145: a mark placed in an image set is ONE logical mark stored as one row per channel (a linked group). Its kDa value is a property of the whole group, so every
// reader resolves it through the group: a row's own value, else the first value any row of its group holds. (Before Prompt 145 only the row on the channel that was open
// when the mark was placed / edited carried the value, so any other channel - viewed alone, or hidden-then-shown, or in a figure crop - showed `Unlabelled`.)
// Prompt 333 (LD-6): the value's unit comes from the same row as the value.
export function groupValue(db: Database.Database, mark: Pick<MwMarkRow, 'value_kda' | 'value_unit' | 'linked_group_id'>): { value: number | null; unit: MwUnit } {
  if (mark.value_kda !== null || mark.linked_group_id === null) return { value: mark.value_kda, unit: asMwUnit(mark.value_unit) }
  const sibling = db.prepare('SELECT value_kda, value_unit FROM mw_marks WHERE linked_group_id = ? AND value_kda IS NOT NULL ORDER BY rowid LIMIT 1').get(mark.linked_group_id) as
    | { value_kda: number; value_unit: string }
    | undefined
  return { value: sibling?.value_kda ?? null, unit: asMwUnit(sibling?.value_unit ?? mark.value_unit) }
}
// the same rule as an SQL expression over `mw_marks` aliased `m` (for readers that select rows directly)
export { GROUP_UNIT_SQL, GROUP_VALUE_SQL } from './mwGroupValueSql' // Prompt 230: moved (unchanged) so read-only readers need not import this module

// Prompt 333 (LD-7): the unit of an image's marks, null while none has a value
export function mwUnitOfImage(db: Database.Database, imageId: string): MwUnit | null {
  return mwUnitOfMarks(listMwMarks(db, imageId))
}

// Prompt 335 (UN-3): the images that show one unit together: those joined by linked marks, to any depth; `withSets` also takes every channel of their image sets.
function unitImages(db: Database.Database, imageIds: readonly string[], withSets: boolean): string[] {
  const found = new Set(imageIds)
  const linked = db.prepare('SELECT DISTINCT o.image_id AS id FROM mw_marks m JOIN mw_marks o ON o.linked_group_id = m.linked_group_id WHERE m.image_id = ?')
  const channels = db.prepare('SELECT o.id FROM images i JOIN images o ON o.image_set_id = i.image_set_id WHERE i.id = ?')
  for (const id of found) { // a Set visits what is added while it is walked
    for (const r of linked.all(id) as Array<{ id: string }>) found.add(r.id)
    if (withSets) for (const r of channels.all(id) as Array<{ id: string }>) found.add(r.id)
  }
  return [...found]
}

function valuedMarks(db: Database.Database, imageIds: readonly string[], exceptKey?: string): MwMarkRow[] {
  return imageIds.flatMap((id) => listMwMarks(db, id)).filter((mark) => mark.value_kda !== null && (mark.linked_group_id ?? mark.id) !== exceptKey)
}

const otherUnitError = (unit: MwUnit): string => `This image has ${unit} marks`

// UN-3 / UN-5: the unit a value in `unit` gets on these images: that of the marks already there when they are of the same family (kb and bp), else its own (first value).
// `conflict` = the images have marks of another family: refused. Another channel of the set that is not linked decides kb or bp too, but never refuses.
export function unitOnImages(db: Database.Database, imageIds: readonly string[], unit: MwUnit, exceptKey?: string): { unit: MwUnit; conflict: MwUnit | null } {
  const near = valuedMarks(db, unitImages(db, imageIds, false), exceptKey)
  const other = near.find((mark) => !sameMwFamily(mark.value_unit, unit))
  if (other) return { unit, conflict: other.value_unit }
  const same = near[0] ?? valuedMarks(db, unitImages(db, imageIds, true), exceptKey).find((mark) => sameMwFamily(mark.value_unit, unit))
  return { unit: same?.value_unit ?? unit, conflict: null }
}

const unitChange = (db: Database.Database, id: string, unit: MwUnit): MutationChange => ({ tableName: 'mw_marks', entityId: id, updateFn: () => db.prepare('UPDATE mw_marks SET value_unit = ? WHERE id = ?').run(unit, id) })

// the writes that show the kb / bp marks of an image (and of the images linked to it) in `unit`, for marks that get linked to marks in that unit
export function planSameUnit(db: Database.Database, imageId: string, unit: MwUnit): MutationChange[] {
  return valuedMarks(db, unitImages(db, [imageId], false)).filter((mark) => mark.value_unit !== unit && sameMwFamily(mark.value_unit, unit)).map((mark) => unitChange(db, mark.id, unit))
}

// UN-4: kb <-> bp changes how every mark of the image, of its other channels and of the images linked to it is shown: one undo step, no number changes. A unit of another family only
// while at most one mark has a value: that mark keeps the number it shows (50 kDa -> 50 bp, 1.5 kb).
export function setMwImageUnit(db: Database.Database, imageId: string, nextUnit: MwUnit): void {
  const unit = asMwUnit(nextUnit)
  const near = valuedMarks(db, unitImages(db, [imageId], false))
  const other = near.find((mark) => !sameMwFamily(mark.value_unit, unit))
  const changes: MutationChange[] = []
  if (other) {
    const key = other.linked_group_id ?? other.id
    if (near.some((mark) => (mark.linked_group_id ?? mark.id) !== key)) throw new Error(otherUnitError(other.value_unit))
    const value = parseMwValue(mwNumberText(other.value_kda as number, other.value_unit), unit)?.value ?? other.value_kda
    for (const mark of markGroupsForIds(db, [other.id])[0]) {
      changes.push({ tableName: 'mw_marks', entityId: mark.id, updateFn: () => db.prepare('UPDATE mw_marks SET value_kda = ?, value_unit = ? WHERE id = ?').run(value, unit, mark.id) })
    }
  } else {
    for (const mark of unitImages(db, [imageId], true).flatMap((id) => listMwMarks(db, id))) {
      if (mark.value_unit !== unit && (mark.value_kda === null || sameMwFamily(mark.value_unit, unit))) changes.push(unitChange(db, mark.id, unit))
    }
  }
  if (changes.length > 0) mutateMany(db, changes)
}

// LD-7: a mark is not copied to a channel whose own marks have a unit of another family (reported like a channel of another size)
function hasOtherUnit(db: Database.Database, imageId: string, source: { value: number | null; unit: MwUnit }): boolean {
  const unit = mwUnitOfImage(db, imageId)
  if (source.value === null || unit === null || sameMwFamily(unit, source.unit)) return false
  reportNotes([`Not applied to ${imageSizeOf(db, imageId)?.name ?? 'the image'}: it has ${unit} marks.`])
  return true
}

export function listMwMarks(db: Database.Database, imageId: string): MwMarkRow[] {
  const marks = db.prepare('SELECT * FROM mw_marks WHERE image_id = ?').all(imageId) as MwMarkRow[]
  const attachments = db.prepare('SELECT annotation_id FROM mw_mark_crops WHERE mw_mark_id = ?')
  return marks.map((mark) => {
    const { value, unit } = groupValue(db, mark)
    return { ...mark, value_kda: value, value_unit: unit, attached_annotation_ids: (attachments.all(mark.id) as Array<{ annotation_id: string }>).map((row) => row.annotation_id) }
  })
}

// §8.4/§8.4.3: single click, not drag. Standalone marks start unlabelled; ladder marks may supply
// the source channel's value atomically. Label offsets always start at zero.
export function createMwMark(db: Database.Database, input: CreateMwMarkInput): MwMarkRow {
  const sourceImage = db.prepare('SELECT id, image_set_id, pixel_width, pixel_height FROM images WHERE id = ?').get(input.imageId) as
    | { id: string; image_set_id: string | null; pixel_width: number; pixel_height: number }
    | undefined
  if (!sourceImage) throw new Error(`Image not found: ${input.imageId}`)
  let members = sourceImage.image_set_id
    ? db.prepare(`SELECT i.id, i.pixel_width, i.pixel_height FROM images i
        JOIN filesystem_items f ON f.id = i.id
        WHERE i.image_set_id = ? AND f.is_archived = 0 AND i.channel_slot IS NOT NULL
        ORDER BY CAST(SUBSTR(i.channel_slot, 2) AS INTEGER), i.uploaded_at, i.id`).all(sourceImage.image_set_id) as Array<{ id: string; pixel_width: number; pixel_height: number }>
    : [sourceImage]
  // IS-1: the ladder / mark goes onto the members of the same oriented size only
  const sizeSplit = splitBySize(db, sourceImage.id, members.map((member) => member.id))
  reportSizeSkips(sizeSplit.skipped)
  const sizeOk = new Set(sizeSplit.allowed)
  members = members.filter((member) => sizeOk.has(member.id))
  // UN-3: a size from a kb ladder on a bp image is a bp mark, and the other way round; another family is refused
  const valueKda = input.valueKda ?? null // every channel row of the mark carries the value (Prompt 145) and its unit (Prompt 333)
  let valueUnit = asMwUnit(input.valueUnit)
  if (valueKda !== null) {
    const fit = unitOnImages(db, members.map((member) => member.id), valueUnit)
    if (fit.conflict) throw new Error(otherUnitError(fit.conflict))
    valueUnit = fit.unit
  }
  const groupId = members.length > 1 ? crypto.randomUUID() : null
  const sourceMarkId = crypto.randomUUID()
  const changes: MutationChange[] = []
  let sourceAttachments: string[] = []

  for (const member of members) {
    const markId = member.id === input.imageId ? sourceMarkId : crypto.randomUUID()
    const targetAnnotationIds = activeAnnotationIdsForImage(db, member.id)
    if (member.id === input.imageId) sourceAttachments = targetAnnotationIds
    const x = input.position.x * (member.pixel_width / sourceImage.pixel_width)
    const y = input.position.y * (member.pixel_height / sourceImage.pixel_height)
    changes.push(
      { tableName: 'mw_marks', entityId: markId, updateFn: () => db.prepare('INSERT INTO mw_marks (id, image_id, position_x, position_y, value_kda, value_unit, label_offset_x, label_offset_y, linked_group_id) VALUES (?,?,?,?,?,?,0,0,?)').run(markId, member.id, x, y, valueKda, valueUnit, groupId) },
      ...targetAnnotationIds.map((annotationId) => ({ tableName: 'mw_mark_crops', entityId: `${markId}::${annotationId}`, updateFn: () => db.prepare('INSERT OR IGNORE INTO mw_mark_crops (mw_mark_id, annotation_id) VALUES (?, ?)').run(markId, annotationId) }))
    )
  }
  mutateMany(db, changes)
  return { ...row(db, sourceMarkId)!, attached_annotation_ids: sourceAttachments }
}

export function setMwMarkChannelMembership(db: Database.Database, sourceMarkIds: string[], targetImageId: string, applied: boolean): void {
  const changes: MutationChange[] = []
  const unitChanges = new Map<string, MutationChange>() // UN-3: linked marks have one unit, so a kb / bp target takes the source's
  const processedGroups = new Set<string>()
  for (const sourceMarkId of [...new Set(sourceMarkIds)]) {
    const source = db.prepare('SELECT * FROM mw_marks WHERE id = ?').get(sourceMarkId) as MwMarkRow | undefined
    if (!source) continue
    const sourceImage = db.prepare('SELECT image_set_id, pixel_width, pixel_height FROM images WHERE id = ?').get(source.image_id) as
      | { image_set_id: string | null; pixel_width: number; pixel_height: number }
      | undefined
    const target = db.prepare('SELECT image_set_id, pixel_width, pixel_height FROM images WHERE id = ?').get(targetImageId) as
      | { image_set_id: string | null; pixel_width: number; pixel_height: number }
      | undefined
    if (!sourceImage?.image_set_id || !target || target.image_set_id !== sourceImage.image_set_id) continue

    const groupKey = source.linked_group_id ?? source.id
    if (processedGroups.has(groupKey)) continue
    processedGroups.add(groupKey)
    const groupRows = source.linked_group_id
      ? db.prepare('SELECT * FROM mw_marks WHERE linked_group_id = ?').all(source.linked_group_id) as MwMarkRow[]
      : [source]
    const existing = groupRows.find((mark) => mark.image_id === targetImageId)

    if (!applied) {
      if (!existing || groupRows.length <= 1) continue
      changes.push({ tableName: 'mw_marks', entityId: existing.id, updateFn: () => db.prepare('DELETE FROM mw_marks WHERE id = ?').run(existing.id) })
      continue
    }
    if (existing) continue
    const sizeSplit = splitBySize(db, source.image_id, [targetImageId]) // IS-1
    if (sizeSplit.skipped.length > 0) { reportSizeSkips(sizeSplit.skipped); continue }

    const sourceValue = groupValue(db, source)
    if (hasOtherUnit(db, targetImageId, sourceValue)) continue
    if (sourceValue.value !== null) for (const change of planSameUnit(db, targetImageId, sourceValue.unit)) unitChanges.set(change.entityId, change)
    const groupId = source.linked_group_id ?? crypto.randomUUID()
    if (!source.linked_group_id) {
      changes.push({ tableName: 'mw_marks', entityId: source.id, updateFn: () => db.prepare('UPDATE mw_marks SET linked_group_id = ? WHERE id = ?').run(groupId, source.id) })
    }
    const newId = crypto.randomUUID()
    // An explicit mark can be applied to another channel, but gets no automatic crop links there;
    // its crop set stays exactly what Bind to crop… established.
    const attachments = source.auto_attach === 1 ? activeAnnotationIdsForImage(db, targetImageId) : []
    changes.push(
      { tableName: 'mw_marks', entityId: newId, updateFn: () => db.prepare('INSERT INTO mw_marks (id, image_id, position_x, position_y, value_kda, value_unit, label_offset_x, label_offset_y, auto_attach, linked_group_id) VALUES (?,?,?,?,?,?,?,?,?,?)').run(newId, targetImageId, source.position_x * (target.pixel_width / sourceImage.pixel_width), source.position_y * (target.pixel_height / sourceImage.pixel_height), sourceValue.value, sourceValue.unit, source.label_offset_x, source.label_offset_y, source.auto_attach, groupId) },
      ...attachments.map((annotationId) => ({ tableName: 'mw_mark_crops', entityId: `${newId}::${annotationId}`, updateFn: () => db.prepare('INSERT OR IGNORE INTO mw_mark_crops (mw_mark_id, annotation_id) VALUES (?, ?)').run(newId, annotationId) }))
    )
  }
  if (changes.length > 0) mutateMany(db, [...unitChanges.values(), ...changes])
}

export function attachMwMarksToCrop(db: Database.Database, markIds: string[], annotationId: string): void {
  const ids = [...new Set(markIds)]
  if (ids.length === 0) return
  mutateMany(db, ids.map((id) => ({ tableName: 'mw_mark_crops', entityId: `${id}::${annotationId}`, updateFn: () => db.prepare('INSERT OR IGNORE INTO mw_mark_crops (mw_mark_id, annotation_id) VALUES (?, ?)').run(id, annotationId) })))
}

// §8.4/§8.5: binding turns off automatic attachment for every channel row of each selected mark
// region, then makes the selected crop rows its complete explicit membership.
export function bindMwMarksToCrops(db: Database.Database, markIds: string[], annotationIds: string[]): void {
  const changes = markGroupsForIds(db, markIds).flatMap((group) => planSetMwMarkAttachments(db, group, false, annotationIds))
  if (changes.length > 0) mutateMany(db, changes)
}

// §8.4/§8.5: unbinding restores automatic attachment and re-derives every channel row's complete
// non-orphan crop membership in the same undoable mutation.
export function unbindMwMarks(db: Database.Database, markIds: string[]): void {
  const changes = markGroupsForIds(db, markIds).flatMap((group) => planSetMwMarkAttachments(db, group, true))
  if (changes.length > 0) mutateMany(db, changes)
}

// §8.4: commit-on-blur from the value bubble. mw_marks has no last_edited_at column (unlike
// annotations) — position/creation time is all this table tracks.
// Prompt 145: the value belongs to the whole linked group (every channel row of the mark): ONE undo step writes all of them.
// Prompt 333: with its unit; left out = the mark keeps the unit it has (a mark without a value: the image's).
// Prompt 335 (UN-3 / UN-5): a value of the same family is stored in the image's unit; one of another family is refused while another mark of the image has a value.
export function updateMwMarkValue(db: Database.Database, id: string, valueKda: number | null, valueUnit?: MwUnit): void {
  const current = row(db, id)
  if (!current) return
  const had = groupValue(db, current)
  let unit = asMwUnit(valueUnit ?? (had.value === null ? (valuedMarks(db, unitImages(db, [current.image_id], true))[0]?.value_unit ?? had.unit) : had.unit))
  if (valueKda !== null) {
    const fit = unitOnImages(db, [current.image_id], unit, current.linked_group_id ?? current.id)
    if (fit.conflict) throw new Error(otherUnitError(fit.conflict))
    unit = fit.unit
  }
  const ids = current.linked_group_id ? (db.prepare('SELECT id FROM mw_marks WHERE linked_group_id = ?').all(current.linked_group_id) as Array<{ id: string }>).map((r) => r.id) : [id]
  if (ids.length <= 1) {
    mutate(db, 'mw_marks', id, () => db.prepare('UPDATE mw_marks SET value_kda = ?, value_unit = ? WHERE id = ?').run(valueKda, unit, id))
    return
  }
  mutateMany(db, ids.map((markId): MutationChange => ({ tableName: 'mw_marks', entityId: markId, updateFn: () => db.prepare('UPDATE mw_marks SET value_kda = ?, value_unit = ? WHERE id = ?').run(valueKda, unit, markId) })))
}

// Dragging the dot (or its edge-connector line) repositions the mark — one write per drag
// gesture, one undo step.
//
// §8.5 — propagates through an already-linked group, same scaling logic as annotations'
// updateAnnotation, composed into the SAME mutateMany() so the primary move and every propagated
// sibling write land in one undo step.
export function updateMwMarkPosition(db: Database.Database, id: string, positionX: number, positionY: number): void {
  const current = db.prepare('SELECT * FROM mw_marks WHERE id = ?').get(id) as MwMarkRow | undefined
  if (!current) return
  const changes: MutationChange[] = [
    { tableName: 'mw_marks', entityId: id, updateFn: () => db.prepare('UPDATE mw_marks SET position_x = ?, position_y = ? WHERE id = ?').run(positionX, positionY, id) }
  ]
  if (current.linked_group_id !== null) {
    const sourceImage = db.prepare('SELECT pixel_width, pixel_height FROM images WHERE id = ?').get(current.image_id) as
      | { pixel_width: number; pixel_height: number }
      | undefined
    if (sourceImage) {
      const siblings = db.prepare('SELECT * FROM mw_marks WHERE linked_group_id = ? AND id != ?').all(current.linked_group_id, id) as MwMarkRow[]
      for (const sibling of siblings) {
        const targetImage = db.prepare('SELECT pixel_width, pixel_height FROM images WHERE id = ?').get(sibling.image_id) as
          | { pixel_width: number; pixel_height: number }
          | undefined
        if (!targetImage) continue
        const siblingSplit = splitBySize(db, current.image_id, [sibling.image_id]) // IS-1: a mark on a different size does not follow
        if (siblingSplit.skipped.length > 0) { reportSizeSkips(siblingSplit.skipped); continue }
        const scaleX = targetImage.pixel_width / sourceImage.pixel_width
        const scaleY = targetImage.pixel_height / sourceImage.pixel_height
        changes.push({
          tableName: 'mw_marks',
          entityId: sibling.id,
          updateFn: () => db.prepare('UPDATE mw_marks SET position_x = ?, position_y = ? WHERE id = ?').run(positionX * scaleX, positionY * scaleY, sibling.id)
        })
      }
    }
  }
  mutateMany(db, changes)
}

// §8.5 — "Apply to channel(s)" for one or more selected marks (§8.4's marquee multi-select
// batches N source marks into this same call). Each source mark forms its OWN independent group
// with its own siblings — marks are independent point annotations, not one composite entity — but
// every resulting write across every source/target pair is composed into ONE mutateMany(), one
// undo step for the whole batched action.
export function applyMwMarksToChannels(db: Database.Database, sourceMarkIds: string[], targetImageIds: string[]): void {
  if (sourceMarkIds.length === 0 || targetImageIds.length === 0) return
  const changes: MutationChange[] = []
  const unitChanges = new Map<string, MutationChange>() // UN-3, as in setMwMarkChannelMembership
  for (const sourceMarkId of sourceMarkIds) {
    const source = db.prepare('SELECT * FROM mw_marks WHERE id = ?').get(sourceMarkId) as MwMarkRow | undefined
    if (!source) continue
    const sourceImage = db.prepare('SELECT pixel_width, pixel_height FROM images WHERE id = ?').get(source.image_id) as
      | { pixel_width: number; pixel_height: number }
      | undefined
    if (!sourceImage) continue

    const sourceValue = groupValue(db, source)
    const groupId = source.linked_group_id ?? crypto.randomUUID()
    if (source.linked_group_id === null) {
      changes.push({ tableName: 'mw_marks', entityId: sourceMarkId, updateFn: () => db.prepare('UPDATE mw_marks SET linked_group_id = ? WHERE id = ?').run(groupId, sourceMarkId) })
    }
    // Defensive: skip a target that already has a sibling in THIS source mark's own group — same
    // reasoning as applyAnnotationToChannels' identical guard.
    const alreadyLinkedImageIds =
      source.linked_group_id !== null
        ? new Set((db.prepare('SELECT image_id FROM mw_marks WHERE linked_group_id = ?').all(source.linked_group_id) as Array<{ image_id: string }>).map((r) => r.image_id))
        : new Set<string>()
    const applySplit = splitBySize(db, source.image_id, targetImageIds) // IS-1
    reportSizeSkips(applySplit.skipped)
    for (const targetImageId of applySplit.allowed) {
      if (alreadyLinkedImageIds.has(targetImageId)) continue
      if (hasOtherUnit(db, targetImageId, sourceValue)) continue
      if (sourceValue.value !== null) for (const change of planSameUnit(db, targetImageId, sourceValue.unit)) unitChanges.set(change.entityId, change)
      const targetImage = db.prepare('SELECT pixel_width, pixel_height FROM images WHERE id = ?').get(targetImageId) as
        | { pixel_width: number; pixel_height: number }
        | undefined
      if (!targetImage) continue
      const scaleX = targetImage.pixel_width / sourceImage.pixel_width
      const scaleY = targetImage.pixel_height / sourceImage.pixel_height
      const newId = crypto.randomUUID()
      const targetAnnotationIds = source.auto_attach === 1 ? activeAnnotationIdsForImage(db, targetImageId) : []
      changes.push(
        {
          tableName: 'mw_marks',
          entityId: newId,
          updateFn: () =>
            db
              .prepare('INSERT INTO mw_marks (id, image_id, position_x, position_y, value_kda, value_unit, label_offset_x, label_offset_y, auto_attach, linked_group_id) VALUES (?,?,?,?,?,?,0,0,?,?)')
              .run(newId, targetImageId, source.position_x * scaleX, source.position_y * scaleY, sourceValue.value, sourceValue.unit, source.auto_attach, groupId)
        },
        ...targetAnnotationIds.map((annotationId) => ({ tableName: 'mw_mark_crops', entityId: `${newId}::${annotationId}`, updateFn: () => db.prepare('INSERT OR IGNORE INTO mw_mark_crops (mw_mark_id, annotation_id) VALUES (?, ?)').run(newId, annotationId) }))
      )
    }
  }
  if (changes.length === 0) return
  mutateMany(db, [...unitChanges.values(), ...changes])
}

// §8.5 — for the "Apply to channel(s)" picker: union of image ids that already have a sibling
// in ANY of the given source marks' own linked groups (a marquee multi-select can span marks with
// different/no existing groups) — excluded from the picker, same "already-linked channels
// excluded" convention as the crop version.
export function getMwMarkLinkedSiblingImageIds(db: Database.Database, sourceMarkIds: string[]): string[] {
  const result = new Set<string>()
  for (const id of sourceMarkIds) {
    const source = db.prepare('SELECT linked_group_id FROM mw_marks WHERE id = ?').get(id) as { linked_group_id: string | null } | undefined
    if (!source || source.linked_group_id === null) continue
    for (const r of db.prepare('SELECT image_id FROM mw_marks WHERE linked_group_id = ?').all(source.linked_group_id) as Array<{ image_id: string }>) {
      result.add(r.image_id)
    }
  }
  return [...result]
}

// §8.5 — "Unlink from other channels" for a mark: cheap, spec explicitly calls for including it.
export function unlinkMwMarkFromGroup(db: Database.Database, id: string): void {
  mutate(db, 'mw_marks', id, () => db.prepare('UPDATE mw_marks SET linked_group_id = NULL WHERE id = ?').run(id))
}

// Dragging the value bubble away from its auto-repel position — stored as a LOCAL (crop-frame)
// offset added on top of the auto-computed position, so it rotates correctly if the crop's own
// angle later changes. One write per drag gesture, one undo step.
export function updateMwMarkLabelOffset(db: Database.Database, id: string, offsetX: number, offsetY: number): void {
  mutate(db, 'mw_marks', id, () => db.prepare('UPDATE mw_marks SET label_offset_x = ?, label_offset_y = ? WHERE id = ?').run(offsetX, offsetY, id))
}

// A delete removes the whole cross-channel mark, not just the channel row clicked on. The
// attachment rows are included as no-op changes so their ON DELETE CASCADE removal is preserved
// by undo/redo as well.
function planDeleteMwMarks(db: Database.Database, requestedIds: readonly string[]): MutationChange[] {
  const markIds = new Set<string>()
  for (const requestedId of requestedIds) {
    const mark = row(db, requestedId)
    if (!mark) continue
    if (mark.linked_group_id === null) {
      markIds.add(mark.id)
      continue
    }
    for (const sibling of db.prepare('SELECT id FROM mw_marks WHERE linked_group_id = ?').all(mark.linked_group_id) as Array<{ id: string }>) {
      markIds.add(sibling.id)
    }
  }
  const ids = [...markIds]
  if (ids.length === 0) return []
  const placeholders = ids.map(() => '?').join(', ')
  const attachments = db.prepare(
    `SELECT mw_mark_id, annotation_id FROM mw_mark_crops WHERE mw_mark_id IN (${placeholders})`
  ).all(...ids) as Array<{ mw_mark_id: string; annotation_id: string }>
  return [
    ...attachments.map((attachment): MutationChange => ({
      tableName: 'mw_mark_crops',
      entityId: `${attachment.mw_mark_id}::${attachment.annotation_id}`,
      updateFn: () => {}
    })),
    ...ids.map((id): MutationChange => ({
      tableName: 'mw_marks',
      entityId: id,
      updateFn: () => db.prepare('DELETE FROM mw_marks WHERE id = ?').run(id)
    }))
  ]
}

// §8.4/§8.5: no confirmation modal — deleting one visible sibling deletes its whole mark region.
export function deleteMwMark(db: Database.Database, id: string): void {
  const changes = planDeleteMwMarks(db, [id])
  if (changes.length > 0) mutateMany(db, changes)
}

// §8.4/§8.5's marquee multi-select — Delete/Backspace or right-click "Delete markers" with 2+
// marks removes every selected mark's channel siblings in ONE mutateMany()/one undo step.
export function deleteMwMarks(db: Database.Database, ids: string[]): void {
  const changes = planDeleteMwMarks(db, ids)
  if (changes.length > 0) mutateMany(db, changes)
}
