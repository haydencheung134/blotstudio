import type Database from 'better-sqlite3'
import {
  effectiveScale,
  geometryAdapter,
  mwMarkAdapter,
  placeItems,
  scaleResolution,
  sortChannels,
  uniqueEntryName,
  type ChannelRef,
  type Placement
} from '../../shared/editTransfer'
import type {
  EditSnapshot,
  PasteEditsRequest,
  PasteEditsResult,
  SnapshotCrop,
  SnapshotImage,
  SnapshotMwMark,
  SnapshotRegion,
  TransferTargetImage,
  TransferTargetInfo
} from '../../shared/editTransferTypes'
import type { AnnotationGeometry, AnnotationTool } from '../../shared/annotationTypes'
import { asMwUnit, sameMwFamily, type MwUnit } from '../../shared/mwUnits'
import { planCropPlacements, planTransfer } from '../../shared/editTransferPlan'
import { planInvalidateQuantResultsForImage } from './quantificationRepository'
import { ensureImageStats } from '../import/imageStats'
import { autoDisplay } from '../../shared/displayModel'
import { planMwMarkAttachments } from './annotationRepository'
import { planSameUnit, unitOnImages } from './mwMarkRepository'
import { getAntibodies, planAntibodyRecord } from './cropAntibodyRepository'
import { planOrientationTransform } from './imageOrientationRepository'
import { encodeEntityId, mutateMany, type MutationChange } from './mutate'
import { lockedFiguresChartingImages, lockedFiguresShowingImages, lockedTooltip } from './lockGate'

// §8.3.4.1 — Copy all edits / Paste all edits. Capture and inspection are read-only (nothing is
// written when copying); a paste is ONE mutateMany() = one undo step.

export interface ImageRowLite {
  id: string
  name: string
  channel_slot: string | null
  channel_title: string | null
  content_hash: string
  pixel_width: number
  pixel_height: number
  orientation: number
  gamma: number
  contrast: number
  brightness: number
  display_gamma: number
  inverted: number
  quant_inverted: number
  channel_color: string | null
  channel_tint_off: 0 | 1
  resolution_x: number | null
  resolution_y: number | null
  resolution_units: 'px_per_unit' | 'unit_per_px' | null
  resolution_unit_name: string | null
  pixel_format: string | null
  display_min: number | null
  display_max: number | null
}

const IMAGE_COLUMNS = `i.id, f.name, i.channel_slot, i.channel_title, i.content_hash, i.pixel_width, i.pixel_height, i.orientation, i.gamma, i.contrast, i.brightness, i.inverted, i.display_gamma, i.quant_inverted, i.channel_color, i.channel_tint_off, i.resolution_x, i.resolution_y, i.resolution_units, i.resolution_unit_name, i.pixel_format, i.display_min, i.display_max`

function channelLabel(row: { channel_slot: string | null; channel_title: string | null; name: string }): string {
  if (row.channel_slot === null) return row.name
  return row.channel_title ? `${row.channel_slot} – ${row.channel_title}` : row.channel_slot
}

function liveSetMembers(db: Database.Database, setId: string): ImageRowLite[] {
  return db
    .prepare(
      `SELECT ${IMAGE_COLUMNS} FROM images i JOIN filesystem_items f ON f.id = i.id
       WHERE i.image_set_id = ? AND f.is_archived = 0`
    )
    .all(setId) as ImageRowLite[]
}

function asChannel(row: ImageRowLite): ChannelRef & { row: ImageRowLite } {
  return { id: row.id, slot: row.channel_slot, label: channelLabel(row), row }
}

function captureImage(db: Database.Database, row: ImageRowLite): SnapshotImage {
  const antibodyOf = getAntibodies(db, (db.prepare('SELECT id FROM annotations WHERE image_id = ?').all(row.id) as Array<{ id: string }>).map((a) => a.id)) // Prompt 191 (AB-6)
  const crops = (
    db.prepare('SELECT * FROM annotations WHERE image_id = ? ORDER BY created_at, id').all(row.id) as Array<{
      id: string; tool: AnnotationTool; geometry_json: string; name: string; entry_name: string; protein_name: string; notes: string
      replicate_group_id: string | null; is_loading_control: 0 | 1; linked_loading_control_id: string | null; expected_mw_kda: number | null; linked_group_id: string | null; is_locked: 0 | 1; is_orphaned: 0 | 1
    }>
  ).map((a): SnapshotCrop => ({
    antibody: antibodyOf.get(a.id) ?? null, // Prompt 191 (AB-6)
    id: a.id,
    tool: a.tool,
    geometry: JSON.parse(a.geometry_json) as AnnotationGeometry,
    name: a.name,
    entryName: a.entry_name,
    proteinName: a.protein_name,
    notes: a.notes,
    replicateGroupId: a.replicate_group_id,
    isLoadingControl: a.is_loading_control,
    linkedLoadingControlId: a.linked_loading_control_id,
    expectedMwKda: a.expected_mw_kda,
    linkedGroupId: a.linked_group_id,
    isLocked: a.is_locked,
    isOrphaned: a.is_orphaned,
    tagIds: (db.prepare('SELECT tag_id FROM annotation_tags WHERE annotation_id = ? ORDER BY tag_id').all(a.id) as Array<{ tag_id: string }>).map((t) => t.tag_id)
  }))
  const cropIds = new Set(crops.map((crop) => crop.id))
  const marks = (
    db.prepare('SELECT * FROM mw_marks WHERE image_id = ? ORDER BY id').all(row.id) as Array<{
      id: string; position_x: number; position_y: number; value_kda: number | null; value_unit: string; label_offset_x: number; label_offset_y: number; auto_attach: 0 | 1; linked_group_id: string | null
    }>
  ).map((m): SnapshotMwMark => ({
    id: m.id,
    x: m.position_x,
    y: m.position_y,
    valueKda: m.value_kda,
    valueUnit: asMwUnit(m.value_unit),
    labelOffsetX: m.label_offset_x,
    labelOffsetY: m.label_offset_y,
    autoAttach: m.auto_attach,
    linkedGroupId: m.linked_group_id,
    // Links to crops outside the bundle are dropped here, at capture.
    cropIds: (db.prepare('SELECT annotation_id FROM mw_mark_crops WHERE mw_mark_id = ?').all(m.id) as Array<{ annotation_id: string }>)
      .map((link) => link.annotation_id)
      .filter((id) => cropIds.has(id))
  }))
  const regions = (
    db.prepare('SELECT id, role, tool, geometry_json, entry_number FROM quantification_regions WHERE image_id = ? ORDER BY (entry_number IS NULL), entry_number, created_at, id').all(row.id) as Array<{
      id: string; role: 'signal' | 'background'; tool: AnnotationTool; geometry_json: string; entry_number: number | null
    }>
  ).map((r): SnapshotRegion => ({ id: r.id, role: r.role, tool: r.tool, geometry: JSON.parse(r.geometry_json) as AnnotationGeometry, entryNumber: r.entry_number }))
  const hiddenOn = crops.flatMap((crop) =>
    (db.prepare('SELECT image_id FROM annotation_hidden_channels WHERE annotation_id = ?').all(crop.id) as Array<{ image_id: string }>).map((h) => ({ cropId: crop.id, imageId: h.image_id }))
  )
  return {
    imageId: row.id,
    name: row.name,
    channelSlot: row.channel_slot,
    channelLabel: channelLabel(row),
    contentHash: row.content_hash,
    pixelWidth: row.pixel_width,
    pixelHeight: row.pixel_height,
    orientation: row.orientation,
    // Prompt 133 (§6B): the Adjustments item now carries the NEW display numbers. `gamma` is display_gamma; contrast / brightness no longer exist (kept at 1 for the
    // unchanged snapshot shape). Prompt 134 adds the Auto-on-a-different-pixel_format rule.
    adjustments: { gamma: row.display_gamma, contrast: 1, brightness: 1, inverted: row.inverted === 1 },
    displayWindow: row.display_min !== null && row.display_max !== null ? { min: row.display_min, max: row.display_max } : null,
    pixelFormat: row.pixel_format,
    quantInverted: row.quant_inverted === 1,
    channelTitle: row.channel_title,
    channelColor: row.channel_color,
    channelTintOff: row.channel_tint_off,
    resolution: row.resolution_x === null && row.resolution_y === null ? null : { x: row.resolution_x, y: row.resolution_y, units: row.resolution_units, unitName: row.resolution_unit_name },
    tagNames: (db.prepare('SELECT t.name FROM filesystem_image_tags x JOIN tags t ON t.id = x.tag_id WHERE x.image_id = ? ORDER BY t.name COLLATE NOCASE').all(row.id) as Array<{ name: string }>).map((t) => t.name),
    crops,
    hiddenOn,
    marks,
    regions
  }
}

// Read-only. `id` is the open image (kind 'image', a lone image or one layer of a set) or an open set
// (kind 'set': every non-archived layer, in channel order).
export function captureEditSnapshot(db: Database.Database, kind: 'image' | 'set', id: string): EditSnapshot | undefined {
  const itemName = (db.prepare('SELECT name FROM filesystem_items WHERE id = ? AND is_archived = 0').get(id) as { name: string } | undefined)?.name
  if (itemName === undefined) return undefined
  if (kind === 'image') {
    const row = db.prepare(`SELECT ${IMAGE_COLUMNS} FROM images i JOIN filesystem_items f ON f.id = i.id WHERE i.id = ?`).get(id) as ImageRowLite | undefined
    return row ? { kind, sourceId: id, sourceName: row.name, images: [captureImage(db, row)] } : undefined
  }
  const members = sortChannels(liveSetMembers(db, id).map(asChannel))
  if (members.length === 0) return undefined
  return { kind, sourceId: id, sourceName: itemName, images: members.map((member) => captureImage(db, member.row)) }
}

export function currentContentHashes(db: Database.Database, imageIds: readonly string[]): Record<string, string | null> {
  const result: Record<string, string | null> = {}
  for (const id of imageIds) {
    result[id] = (db.prepare('SELECT content_hash FROM images WHERE id = ?').get(id) as { content_hash: string } | undefined)?.content_hash ?? null
  }
  return result
}

function targetImageInfo(db: Database.Database, row: ImageRowLite): TransferTargetImage {
  return {
    id: row.id,
    channelSlot: row.channel_slot,
    channelLabel: channelLabel(row),
    pixelWidth: row.pixel_width,
    pixelHeight: row.pixel_height,
    orientation: row.orientation,
    cropCount: (db.prepare('SELECT COUNT(*) AS n FROM annotations WHERE image_id = ? AND is_orphaned = 0').get(row.id) as { n: number }).n,
    hasBackground: db.prepare("SELECT 1 FROM quantification_regions WHERE image_id = ? AND role = 'background'").get(row.id) !== undefined,
    quantInverted: row.quant_inverted === 1,
    figureCellCount: (
      db
        .prepare('SELECT COUNT(*) AS n FROM figure_cells fc JOIN annotations a ON a.id = fc.crop_annotation_id WHERE a.image_id = ? AND fc.crop_frame_json IS NOT NULL')
        .get(row.id) as { n: number }
    ).n
  }
}

// What the dialog describes: the open image, or the open set's live layers in channel order.
export function inspectTransferTarget(db: Database.Database, id: string): TransferTargetInfo | undefined {
  const item = db.prepare('SELECT type, name FROM filesystem_items WHERE id = ? AND is_archived = 0').get(id) as { type: string; name: string } | undefined
  if (!item) return undefined
  if (item.type === 'image') {
    const row = db.prepare(`SELECT ${IMAGE_COLUMNS} FROM images i JOIN filesystem_items f ON f.id = i.id WHERE i.id = ?`).get(id) as ImageRowLite | undefined
    return row ? { kind: 'image', id, name: item.name, images: [targetImageInfo(db, row)] } : undefined
  }
  if (item.type === 'imageSet') {
    const members = sortChannels(liveSetMembers(db, id).map(asChannel))
    return { kind: 'set', id, name: item.name, images: members.map((member) => targetImageInfo(db, member.row)) }
  }
  return undefined
}


// ONE mutateMany() = one undo step. Fresh ids, lock state preserved (rev 189), orphaned carriers
// pasted still orphaned, fresh linked-group ids with the grouping preserved, links remapped inside the
// bundle only, cached quantification results NULL, protein name unchanged, entry names made unique.
// Existing target edits are never changed or removed, except (a) a ticked, differing Orientation
// reorients the target exactly like the rotate/flip buttons (its existing edits and figure-cell frames
// follow the picture), and (b) `backgroundChoice: 'copied'` deletes the target's Background, as drawing
// a new Background does. Both are inside the same step.
// Prompt 134 (R10): the Adjustments item onto an image of a DIFFERENT pixel_format (8-bit / 16-bit / float) cannot copy raw Min / Max - those numbers mean nothing in the
// other unit - so the target gets `Auto` (0.1% clipped) from its own statistics instead. The statistics are read first (async, may compute them); the write below stays
// ONE synchronous mutateMany(). Gamma and Invert always travel. `pasteEditSnapshot` (no statistics) is the same write with an explicit map of those windows.
export async function pasteEditSnapshotAuto(db: Database.Database, projectRoot: string, request: PasteEditsRequest): Promise<PasteEditsResult> {
  const autoWindows = new Map<string, { min: number; max: number }>()
  if (request.items.adjustments) {
    const target = inspectTransferTarget(db, request.targetId)
    if (target) {
      const plan = planTransfer(request.snapshot, target, request.items, request.layerMap)
      for (const pair of plan.pairs) {
        const row = db.prepare('SELECT pixel_format, nominal_max FROM images WHERE id = ?').get(pair.target.id) as { pixel_format: string | null; nominal_max: number | null } | undefined
        if (!row || sameFormatWindow(pair.source, row.pixel_format)) continue
        const stats = await ensureImageStats(db, projectRoot, pair.target.id)
        autoWindows.set(pair.target.id, autoDisplay(stats, 'standard', row.nominal_max))
      }
    }
  }
  return pasteEditSnapshot(db, request, autoWindows)
}

// Min / Max travel only between images of the SAME pixel format, and only when the source states a window.
function sameFormatWindow(source: { displayWindow?: { min: number; max: number } | null; pixelFormat?: string | null }, targetFormat: string | null): boolean {
  return !!source.displayWindow && source.pixelFormat !== undefined && source.pixelFormat === targetFormat
}

export function pasteEditSnapshot(db: Database.Database, request: PasteEditsRequest, autoWindows: ReadonlyMap<string, { min: number; max: number }> = new Map()): PasteEditsResult {
  const plan = planPasteEdits(db, request, autoWindows)
  if (!plan.ok) return plan
  mutateMany(db, plan.changes, { touchFigureIds: plan.touchFigureIds })
  return { ok: true, ...plan.counts }
}

// Prompt 179 (RN-1): the paste as a PLAN, so Replace image can fold it into its own single undo step.
//   newTarget    - the target is a NEW image whose rows are inserted earlier in that same step (not in the database yet while planning): its row is given here
//                  and read nowhere else (it has no crops, marks, regions or tags yet, so every other read of the target id finds nothing, as for a fresh image).
//   keepIdentity - Replace keeps who each crop is: its entry name, its linked group (a replaced channel rejoins its set's regions), its orphan state, and a
//                  loading-control link to a crop outside the bundle (a plain paste drops that link and makes entry names unique).
export interface PastePlanOptions {
  newTarget?: ImageRowLite
  keepIdentity?: boolean
}

export type PastePlan =
  | {
      ok: true
      changes: MutationChange[]
      touchFigureIds: string[]
      counts: { crops: number; marks: number; regions: number; orphansApplied: number; pairedMarks: number }
      cropIdMap: Map<string, string> // source crop id -> pasted crop id
      regionIdMap: Map<string, string> // source quantification region id -> pasted region id
    }
  | { ok: false; error: string }

export function planPasteEdits(db: Database.Database, request: PasteEditsRequest, autoWindows: ReadonlyMap<string, { min: number; max: number }> = new Map(), options: PastePlanOptions = {}): PastePlan {
  const { snapshot, targetId, items, mode } = request
  const newTarget = options.newTarget?.id === targetId ? options.newTarget : undefined
  const keepIdentity = options.keepIdentity === true
  const target: TransferTargetInfo | undefined = newTarget ? { kind: 'image', id: newTarget.id, name: newTarget.name, images: [targetImageInfo(db, newTarget)] } : inspectTransferTarget(db, targetId)
  if (!target) return { ok: false, error: 'The target is no longer available.' }
  const plan = planTransfer(snapshot, target, items, request.layerMap)
  if (!plan.kindMatches) {
    return { ok: false, error: snapshot.kind === 'image' ? 'Copied image edits can only be pasted onto an open image.' : 'Copied set edits can only be pasted onto an open image set.' }
  }
  if (plan.pairs.length === 0 && !(items.crops && plan.host)) return { ok: false, error: 'There is nothing to paste onto.' }
  const pairs = plan.pairs
  // Prompt 178 (LK-2): the display part (adjustments, orientation, channel appearance) and the measuring part (regions; Dark bands travels with them) are refused
  // for a target image that a locked figure shows / charts - the whole paste is refused, nothing changes, and the message names the figure
  const targetIds = pairs.map((pair) => pair.target.id)
  const displayLock = items.adjustments || items.orientation || items.channelAppearance ? lockedTooltip(lockedFiguresShowingImages(db, targetIds)) : null
  if (displayLock) return { ok: false, error: `${displayLock}. Unlock the figure, or paste without Adjustments / Orientation / Channel appearance.` }
  const quantLock = items.regions ? lockedTooltip(lockedFiguresChartingImages(db, targetIds)) : null
  if (quantLock) return { ok: false, error: `${quantLock}. Unlock the figure, or paste without the quantification regions.` }
  // Prompt 333 (LD-7), Prompt 335 (UN-3): one unit per image. Copied kb / bp marks take the unit of the image's marks; another family is refused
  const markUnits = new Map<string, MwUnit>() // target image id -> the unit its pasted marks get
  for (const pair of items.marks ? pairs : []) {
    const copied = pair.source.marks.find((mark) => mark.valueKda !== null)
    if (!copied) continue
    const fit = unitOnImages(db, [pair.target.id], asMwUnit(copied.valueUnit))
    if (fit.conflict) return { ok: false, error: `This image has ${fit.conflict} marks and the copied ones are in ${asMwUnit(copied.valueUnit)}. Paste without the MW marks.` }
    markUnits.set(pair.target.id, [...markUnits.values()].find((unit) => sameMwFamily(unit, fit.unit)) ?? fit.unit) // marks linked across the pasted channels have one unit
  }
  const backgroundChoice = request.backgroundChoice ?? 'keep'
  const targetBySourceImage = new Map(pairs.map((pair) => [pair.source.imageId, pair.target.id]))

  const takenNames = new Set((db.prepare("SELECT entry_name FROM annotations WHERE entry_name <> ''").all() as Array<{ entry_name: string }>).map((row) => row.entry_name.toLowerCase()))
  const namesByRegion = new Map<string, string>()
  const groupMap = new Map<string, string>() // source region key -> fresh linked_group_id
  const markGroupMap = new Map<string, string>()
  const freshGroup = (map: Map<string, string>, key: string): string => {
    let value = map.get(key)
    if (!value) {
      value = crypto.randomUUID()
      map.set(key, value)
    }
    return value
  }
  const isSet = snapshot.kind === 'set'
  const stamp = new Date().toISOString()
  const changes: MutationChange[] = []
  const touchFigureIds = new Set<string>()
  const counts = { crops: 0, marks: 0, regions: 0, orphansApplied: 0, pairedMarks: 0 }
  const regionIdMap = new Map<string, string>()

  // Crops first (ids are needed to remap loading-control and MW links), placed per planCropPlacements.
  const cropPlacements = items.crops ? planCropPlacements(snapshot, plan) : []
  const cropIdMap = new Map<string, string>() // source crop id -> new crop id (applied AND carriers)
  const appliedPasted = new Set<string>() // source crop ids pasted as normal (non-orphaned) crops
  for (const placement of cropPlacements) {
    cropIdMap.set(placement.crop.id, crypto.randomUUID())
    if (!placement.asOrphan) appliedPasted.add(placement.crop.id)
  }

  const tagKey = (name: string): string => name.toLowerCase()

  for (const pair of pairs) {
    const targetRow = newTarget && newTarget.id === pair.target.id ? newTarget : (db.prepare(`SELECT ${IMAGE_COLUMNS} FROM images i JOIN filesystem_items f ON f.id = i.id WHERE i.id = ?`).get(pair.target.id) as ImageRowLite)
    const source = pair.source
    const { orientationChange, ops, targetSize: size } = pair
    const placement: Placement = { mode, source: pair.sourceSize, target: size }
    const factor = effectiveScale(placement)

    // The target's own image row: ONE combined write (orientation/size, adjustments, quant inversion,
    // channel appearance, resolution) that also stamps last_edited_at.
    const imageSets: string[] = []
    const imageValues: unknown[] = []
    if (orientationChange) {
      imageSets.push('orientation = ?', 'pixel_width = ?', 'pixel_height = ?')
      imageValues.push(source.orientation, size.width, size.height)
    }
    if (items.adjustments) {
      imageSets.push('display_gamma = ?', 'inverted = ?')
      imageValues.push(source.adjustments.gamma, source.adjustments.inverted ? 1 : 0)
      // Min / Max are raw pixel units: they travel only onto a target of the SAME pixel format (a 16-bit window means nothing on 8-bit data).
      if (sameFormatWindow(source, targetRow.pixel_format)) {
        imageSets.push('display_min = ?', 'display_max = ?')
        imageValues.push(source.displayWindow!.min, source.displayWindow!.max)
      } else {
        const auto = autoWindows.get(pair.target.id)
        if (auto) {
          imageSets.push('display_min = ?', 'display_max = ?')
          imageValues.push(auto.min, auto.max)
        }
      }
    }
    if (isSet && items.channelAppearance) {
      imageSets.push('channel_title = ?', 'channel_color = ?', 'channel_tint_off = ?')
      imageValues.push(source.channelTitle, source.channelColor, source.channelTintOff)
    }
    if (items.imageResolution && source.resolution) {
      const scaled = scaleResolution(source.resolution, factor)
      imageSets.push('resolution_x = ?', 'resolution_y = ?', 'resolution_units = ?', 'resolution_unit_name = ?')
      imageValues.push(scaled.x, scaled.y, scaled.units, scaled.unitName)
    }
    // quant_inverted travels with the regions (a layer that contributes none leaves the target alone).
    const regionsToPaste = items.regions
      ? source.regions.filter((region) => !(region.role === 'background' && pair.target.hasBackground && backgroundChoice === 'keep'))
      : []
    const quantInvertedChanges = items.regions && source.regions.length > 0 && pair.target.quantInverted !== source.quantInverted
    if (quantInvertedChanges) {
      imageSets.push('quant_inverted = ?')
      imageValues.push(source.quantInverted ? 1 : 0)
    }
    if (imageSets.length > 0) {
      changes.push({
        tableName: 'images',
        entityId: pair.target.id,
        updateFn: () => db.prepare(`UPDATE images SET ${imageSets.join(', ')}, last_edited_at = ? WHERE id = ?`).run(...imageValues, stamp, pair.target.id)
      })
    }
    // Changing quant_inverted invalidates the target's EXISTING cached results (same as the toggle).
    if (quantInvertedChanges) changes.push(...planInvalidateQuantResultsForImage(db, pair.target.id))
    // Existing edits follow the picture (read now, before any insert below).
    if (orientationChange && ops.length > 0) {
      const planned = planOrientationTransform(db, targetRow, ops)
      changes.push(...planned.changes)
      for (const figureId of planned.touchFigureIds) touchFigureIds.add(figureId)
    }

    // Image tags: ADD the source's, never remove; case-insensitive, the existing spelling wins.
    if (items.imageTags && source.tagNames.length > 0) {
      const have = new Set(
        (db.prepare('SELECT t.name FROM filesystem_image_tags x JOIN tags t ON t.id = x.tag_id WHERE x.image_id = ?').all(pair.target.id) as Array<{ name: string }>).map((row) => tagKey(row.name))
      )
      let added = false
      for (const name of source.tagNames) {
        if (have.has(tagKey(name))) continue
        have.add(tagKey(name))
        const existing = db.prepare('SELECT id FROM tags WHERE name = ? COLLATE NOCASE').get(name) as { id: string } | undefined
        const tagId = existing?.id ?? crypto.randomUUID()
        if (!existing) changes.push({ tableName: 'tags', entityId: tagId, updateFn: () => db.prepare('INSERT INTO tags (id, name) VALUES (?, ?)').run(tagId, name) })
        changes.push({
          tableName: 'filesystem_image_tags',
          entityId: encodeEntityId('filesystem_image_tags', { image_id: pair.target.id, tag_id: tagId }),
          updateFn: () => db.prepare('INSERT INTO filesystem_image_tags (image_id, tag_id) VALUES (?, ?)').run(pair.target.id, tagId)
        })
        added = true
      }
      // The same touch the tag editor makes, so the row's Edited value follows (and undoes with it).
      if (added) {
        changes.push({
          tableName: 'filesystem_items',
          entityId: pair.target.id,
          updateFn: () => db.prepare('UPDATE filesystem_items SET last_edited_at = ? WHERE id = ?').run(stamp, pair.target.id)
        })
      }
    }

    if (items.marks) {
      const markUnit = markUnits.get(pair.target.id)
      if (markUnit) changes.push(...planSameUnit(db, pair.target.id, markUnit))
      const placedMarks = placeItems(
        source.marks.map((mark) => ({ x: mark.x, y: mark.y, labelOffsetX: mark.labelOffsetX, labelOffsetY: mark.labelOffsetY })),
        mwMarkAdapter,
        placement
      ).items
      source.marks.forEach((mark, index) => {
        const id = crypto.randomUUID()
        const placed = placedMarks[index]
        const linkedGroupId = isSet && mark.linkedGroupId !== null ? freshGroup(markGroupMap, mark.linkedGroupId) : null
        counts.marks += 1
        changes.push({
          tableName: 'mw_marks',
          entityId: id,
          updateFn: () =>
            db
              .prepare('INSERT INTO mw_marks (id,image_id,position_x,position_y,value_kda,value_unit,label_offset_x,label_offset_y,auto_attach,linked_group_id) VALUES (?,?,?,?,?,?,?,?,?,?)')
              .run(id, pair.target.id, placed.x, placed.y, mark.valueKda, mark.valueKda !== null && markUnit && sameMwFamily(markUnit, asMwUnit(mark.valueUnit)) ? markUnit : asMwUnit(mark.valueUnit), placed.labelOffsetX, placed.labelOffsetY, mark.autoAttach, linkedGroupId)
        })
        // Only links whose crop is also in the bundle (and was pasted).
        for (const sourceCropId of mark.cropIds) {
          const newCropId = cropIdMap.get(sourceCropId)
          if (!newCropId) continue
          changes.push({
            tableName: 'mw_mark_crops',
            entityId: encodeEntityId('mw_mark_crops', { mw_mark_id: id, annotation_id: newCropId }),
            updateFn: () => db.prepare('INSERT INTO mw_mark_crops (mw_mark_id, annotation_id) VALUES (?, ?)').run(id, newCropId)
          })
        }
      })
    }

    if (items.regions) {
      // One Background per image. 'keep' (default) leaves the target's and skips the copied one;
      // 'copied' deletes the target's first, in this same mutateMany (as drawing a new Background does).
      let backgroundTaken = db.prepare("SELECT 1 FROM quantification_regions WHERE image_id = ? AND role = 'background'").get(pair.target.id) !== undefined
      if (backgroundTaken && backgroundChoice === 'copied' && source.regions.some((region) => region.role === 'background')) {
        const existing = db.prepare("SELECT id FROM quantification_regions WHERE image_id = ? AND role = 'background'").get(pair.target.id) as { id: string }
        changes.push({ tableName: 'quantification_regions', entityId: existing.id, updateFn: () => db.prepare('DELETE FROM quantification_regions WHERE id = ?').run(existing.id) })
        backgroundTaken = false
      }
      let nextEntryNumber =
        ((db.prepare("SELECT MAX(entry_number) AS n FROM quantification_regions WHERE image_id = ? AND role = 'signal'").get(pair.target.id) as { n: number | null }).n ?? 0) + 1
      for (const region of regionsToPaste) {
        if (region.role === 'background' && backgroundTaken) continue
        const id = crypto.randomUUID()
        regionIdMap.set(region.id, id)
        const geometry = placeItems([region.geometry], geometryAdapter(region.tool), placement).items[0]
        const entryNumber = region.role === 'signal' ? nextEntryNumber++ : null
        if (region.role === 'background') backgroundTaken = true
        counts.regions += 1
        changes.push({
          tableName: 'quantification_regions',
          entityId: id,
          updateFn: () =>
            db
              .prepare(
                `INSERT INTO quantification_regions (id,image_id,role,tool,geometry_json,entry_number,created_at,last_edited_at,raw_integrated_density,pixel_count,mean_per_pixel,results_stale)
                 VALUES (?,?,?,?,?,?,?,?,NULL,NULL,NULL,1)`
              )
              .run(id, pair.target.id, region.role, region.tool, JSON.stringify(geometry), entryNumber, stamp, stamp)
        })
      }
    }
  }

  // Crops (and orphaned carriers), after the per-layer writes so existing rows were read first.
  for (const placement of cropPlacements) {
    const { crop } = placement
    const id = cropIdMap.get(crop.id)!
    const geometry = placeItems([crop.geometry], geometryAdapter(crop.tool), { mode, source: placement.sourceSize, target: placement.targetSize }).items[0]
    let entryName = namesByRegion.get(placement.regionKey)
    if (entryName === undefined) {
      entryName = keepIdentity ? crop.entryName : uniqueEntryName(crop.entryName, takenNames)
      namesByRegion.set(placement.regionKey, entryName)
    }
    // Applied crops of a set keep their grouping with fresh ids; an orphaned carrier always needs a
    // group id (it is listed through it); an applied crop of a lone image has none.
    const linkedGroupId = keepIdentity ? crop.linkedGroupId : placement.asOrphan || (isSet && crop.linkedGroupId !== null) ? freshGroup(groupMap, placement.regionKey) : null
    const linkedLoadingControl = crop.linkedLoadingControlId !== null ? (cropIdMap.get(crop.linkedLoadingControlId) ?? (keepIdentity ? crop.linkedLoadingControlId : null)) : null
    const isOrphaned = keepIdentity ? crop.isOrphaned : placement.asOrphan ? 1 : 0
    counts.crops += 1
    if (placement.orphanApplied) counts.orphansApplied += 1
    changes.push({
      tableName: 'annotations',
      entityId: id,
      updateFn: () =>
        db
          .prepare(
            `INSERT INTO annotations (id,image_id,name,entry_name,protein_name,tool,geometry_json,replicate_group_id,is_loading_control,linked_loading_control_id,expected_mw_kda,is_locked,notes,linked_group_id,is_orphaned,created_at,last_edited_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
          )
          .run(id, placement.target.id, crop.name, entryName, crop.proteinName, crop.tool, JSON.stringify(geometry), crop.replicateGroupId, crop.isLoadingControl, linkedLoadingControl, crop.expectedMwKda, crop.isLocked, crop.notes, linkedGroupId, isOrphaned, stamp, stamp)
    })
    changes.push(...planAntibodyRecord(db, id, crop.antibody)) // Prompt 191 (AB-6): the antibody record travels with the crop
    for (const tagId of crop.tagIds) {
      if (db.prepare('SELECT 1 FROM tags WHERE id = ?').get(tagId) === undefined) continue
      changes.push({
        tableName: 'annotation_tags',
        entityId: encodeEntityId('annotation_tags', { annotation_id: id, tag_id: tagId }),
        updateFn: () => db.prepare('INSERT INTO annotation_tags (annotation_id,tag_id) VALUES (?,?)').run(id, tagId)
      })
    }
  }
  // Rev 192: pasted VISIBLE crops pair with the TARGET's marks that already existed before this paste, by
  // the app's own rule (annotationRepository.planMwMarkAttachments: every automatic mark on the image
  // links to every active crop; explicit marks keep exactly the crops their user bound; nearest-crop
  // resolution then happens at render time among the linked crops). Planned here, before any insert, so
  // it reads only marks that existed already: marks pasted in this same step are never seen, hence no
  // duplicate of the bundle's own in-bundle links, and no existing link is ever changed or removed.
  const pairedMarkIds = new Set<string>()
  for (const placement of cropPlacements) {
    if (placement.asOrphan) continue
    const newCropId = cropIdMap.get(placement.crop.id)!
    for (const change of planMwMarkAttachments(db, newCropId, placement.target.id)) {
      changes.push(change)
    }
    for (const mark of db.prepare('SELECT id FROM mw_marks WHERE image_id = ? AND auto_attach = 1').all(placement.target.id) as Array<{ id: string }>) pairedMarkIds.add(mark.id)
  }
  counts.pairedMarks = pairedMarkIds.size

  // Hidden-on-channel rows travel with an applied crop when both channels are in the mapping.
  for (const placement of cropPlacements) {
    if (!appliedPasted.has(placement.crop.id)) continue
    const newCropId = cropIdMap.get(placement.crop.id)!
    for (const hidden of placement.source.hiddenOn.filter((row) => row.cropId === placement.crop.id)) {
      const hiddenTarget = targetBySourceImage.get(hidden.imageId)
      if (!hiddenTarget) continue
      changes.push({
        tableName: 'annotation_hidden_channels',
        entityId: encodeEntityId('annotation_hidden_channels', { annotation_id: newCropId, image_id: hiddenTarget }),
        updateFn: () => db.prepare('INSERT INTO annotation_hidden_channels (annotation_id, image_id) VALUES (?, ?)').run(newCropId, hiddenTarget)
      })
    }
  }

  return { ok: true, changes, touchFigureIds: [...touchFigureIds], counts, cropIdMap, regionIdMap }
}
