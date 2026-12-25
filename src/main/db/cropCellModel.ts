// Prompt 177 (spec rev 277 CG-1..CG-5, CG-7) - a figure crop cell IS its crop. User decision 2026-12-07: DERIVE, not mirror. In a v31 library the area a crop
// cell shows is read from its crop (annotations.geometry_json) every time a figure is read; `figure_cells.crop_frame_json` / `frame_height_px` are kept as
// written, but only as the stored copy a LOCKED figure keeps drawing (lock behaviour is Prompt 178's) and as the v30 model's data (a library whose upgrade is
// blocked stays on v30, user decision 2026-12-07, and keeps the old independent frames until it upgrades).
//
//   deriveCropCells       - the read side (getPanelWithContents and the single-cell readers): frame = the crop's left / right edge centres, crop_aspect = the
//                           crop's thickness / length, frame_height_px = cell width x aspect. Within the upgrade's tolerance of the stored copy the stored numbers
//                           are returned as they are, so a figure right after the upgrade draws bit-for-bit as before and its passport stays true (CG-8).
//   editCropFromCell      - the write side of the cell's own handles (CG-2): the dragged window becomes the crop on the raw image, linked channel siblings follow
//                           exactly as an image-side edit does (§8.5); a crop that other cells use is forked to `<name> (2)` for this cell first (CG-5). ONE
//                           mutateMany = one undo step for the fork + re-point + edit (+ the row's manual height when a height drag moved it).
import crypto from 'node:crypto'
import type Database from 'better-sqlite3'
import { encodeEntityId, mutateMany, type MutationChange } from './mutate'
import { planAntibodyClone } from './cropAntibodyRepository'
import { forkName, geometryForArea } from './cropGeometryUpgrade'
import { deriveCropCell, deriveCropCells } from './cropCellDerive'
import { frameLength, type CropFrame } from '../../shared/figureCellFrame'
import { columnGapsFor, findGoverningCropCell, widthForCell } from '../../shared/figureLayout'
import { scaleAnnotationGeometry } from '../../shared/cropGeometry'
import { tryParseBoundAnnotationJson } from '../../shared/boundAnnotationCell'
import type { AnnotationGeometry, AnnotationRow } from '../../shared/annotationTypes'
import type { FigureCellRow, FigurePanelRow } from '../../shared/figurePanelTypes'

// Prompt 230: the read side (cropIsFigureGeometry, deriveCropCell, deriveCropCells) lives in cropCellDerive.ts (no write path), re-exported here unchanged
export { CROP_IS_FIGURE_SCHEMA_VERSION, cropIsFigureGeometry, deriveCropCell, deriveCropCells } from './cropCellDerive'

// One cell by id, as the figure shows it (Verify, chart lanes): the derived frame and height in a v31 library, the stored copy otherwise.
export function readShownCropCell(
  db: Database.Database,
  cellId: string
): { id: string; content_type: string; crop_frame_json: string | null; frame_height_px: number | null; crop_annotation_id: string | null; panel_id: string } | undefined {
  const cell = db.prepare('SELECT c.*, r.panel_id FROM figure_cells c JOIN figure_rows r ON r.id = c.row_id WHERE c.id = ?').get(cellId) as (FigureCellRow & { panel_id: string }) | undefined
  if (!cell) return undefined
  const panel = db.prepare('SELECT * FROM figure_panels WHERE id = ?').get(cell.panel_id) as FigurePanelRow | undefined
  const shown = panel ? deriveCropCells(db, panel, [cell])[0] : cell
  return { id: cell.id, content_type: cell.content_type, crop_frame_json: shown.crop_frame_json, frame_height_px: shown.frame_height_px, crop_annotation_id: cell.crop_annotation_id, panel_id: cell.panel_id }
}

export interface CropCellEdit {
  frame: CropFrame
  // the window's drawn height after the drag; null = an alignment drag, which keeps the cell's current shown height (§10.5: zoom keeps the cell height)
  frameHeightPx: number | null
  // §10.5.2: undefined = leave the row's manual height alone, null = clear it, number = the new floor
  rowHeightOverride?: number | null
}

export type CropCellEditResult = { forked: false } | { forked: true; newAnnotationId: string; name: string }

// The write side of CG-2 / CG-5. Throws on a locked figure, a non-crop cell or a degenerate window (the IPC caller reports it as the other writes do).
export function editCropFromCell(db: Database.Database, cellId: string, edit: CropCellEdit): CropCellEditResult {
  const cell = db.prepare('SELECT c.*, r.panel_id FROM figure_cells c JOIN figure_rows r ON r.id = c.row_id WHERE c.id = ?').get(cellId) as (FigureCellRow & { panel_id: string }) | undefined
  if (!cell || cell.content_type !== 'crop' || cell.crop_annotation_id === null) throw new Error('Only an inserted crop has handles.')
  const panel = db.prepare('SELECT * FROM figure_panels WHERE id = ?').get(cell.panel_id) as FigurePanelRow
  if (panel.locked_at !== null) throw new Error('This figure is locked.')
  const crop = db.prepare('SELECT * FROM annotations WHERE id = ?').get(cell.crop_annotation_id) as AnnotationRow | undefined
  if (!crop) throw new Error('The crop of this cell no longer exists.')

  const cellWidthPx = widthForCell(cell, JSON.parse(panel.column_widths_json) as number[], columnGapsFor(panel))
  const shown = deriveCropCell(cell, crop, cellWidthPx)
  const heightPx = edit.frameHeightPx ?? shown?.frame_height_px ?? cell.frame_height_px
  const length = frameLength(edit.frame)
  if (!(cellWidthPx > 0) || heightPx === null || !Number.isFinite(heightPx) || !(heightPx > 0) || !(length > 0)) throw new Error('Invalid crop window.')
  // the area the cell shows after the drag (the renderer draws at scale width / length on both axes): this is the new crop
  const area = { frame: edit.frame, thickness: (heightPx * length) / cellWidthPx }

  // the crop's REGION: it and its linked channel siblings keep one geometry (§8.5), so they are edited - or forked - together
  const members =
    crop.linked_group_id !== null && crop.is_orphaned === 0
      ? (db.prepare('SELECT * FROM annotations WHERE linked_group_id = ? AND is_orphaned = 0 ORDER BY created_at, id').all(crop.linked_group_id) as AnnotationRow[])
      : [crop]
  const memberIds = members.map((m) => m.id)
  const usedElsewhere =
    (
      db
        .prepare(`SELECT COUNT(*) AS n FROM figure_cells WHERE content_type = 'crop' AND id != ? AND crop_annotation_id IN (${memberIds.map(() => '?').join(', ')})`)
        .get(cellId, ...memberIds) as { n: number }
    ).n > 0
  // a crop locked on the image is never moved from a figure: like a shared one, this cell gets its own copy
  const fork = usedElsewhere || crop.is_locked === 1

  const imageSize = db.prepare('SELECT pixel_width, pixel_height FROM images WHERE id = ?')
  const sizeOf = (imageId: string): { w: number; h: number } | null => {
    const row = imageSize.get(imageId) as { pixel_width: number; pixel_height: number } | undefined
    return row ? { w: row.pixel_width, h: row.pixel_height } : null
  }
  const reference = sizeOf(crop.image_id)
  if (!reference) throw new Error('The image of this crop no longer exists.')
  // the dragged crop takes the area exactly; a sibling on another channel follows scaled per axis, as updateAnnotation propagates an edit
  const geometryFor = (member: AnnotationRow): AnnotationGeometry => {
    const exact = geometryForArea(member.tool, area)
    const size = sizeOf(member.image_id)
    if (!size || (size.w === reference.w && size.h === reference.h)) return exact
    return scaleAnnotationGeometry(member.tool, exact, size.w / reference.w, size.h / reference.h)
  }

  const stamp = new Date().toISOString()
  const changes: MutationChange[] = []
  let result: CropCellEditResult = { forked: false }
  let cellAnnotationId = crop.id

  if (!fork) {
    for (const member of members) {
      const json = JSON.stringify(geometryFor(member))
      changes.push({
        tableName: 'annotations',
        entityId: member.id,
        updateFn: () => db.prepare('UPDATE annotations SET geometry_json = ?, last_edited_at = ? WHERE id = ?').run(json, stamp, member.id)
      })
    }
  } else {
    const fork = planCropForkChanges(db, members, geometryFor, stamp)
    changes.push(...fork.changes)
    cellAnnotationId = fork.idOf.get(crop.id)!
    result = { forked: true, newAnnotationId: cellAnnotationId, name: fork.nameOf.get(crop.id)! }
    // the MW-ladder / protein label cells this crop cell governs follow it to the fork (the rule the upgrade used for its forks)
    const rowCells = db.prepare('SELECT * FROM figure_cells WHERE row_id = ?').all(cell.row_id) as FigureCellRow[]
    for (const neighbour of rowCells) {
      if (neighbour.content_type !== 'text') continue
      const ref = tryParseBoundAnnotationJson(neighbour.text_value)
      if (!ref || ref.annotationId !== crop.id) continue
      const labelSide = ref.sideRelativeToImage === 'right' ? (ref.labelSide ?? ref.markSide ?? 'right') : 'left'
      if (findGoverningCropCell(neighbour, rowCells, ref.annotationId, labelSide)?.id !== cellId) continue
      const raw = JSON.parse(neighbour.text_value!) as Record<string, unknown>
      const text = JSON.stringify({ ...raw, annotationId: cellAnnotationId })
      changes.push({ tableName: 'figure_cells', entityId: neighbour.id, updateFn: () => db.prepare('UPDATE figure_cells SET text_value = ? WHERE id = ?').run(text, neighbour.id) })
    }
  }

  // the cell's stored copy is brought to what it now shows (a later lock snapshots it; a re-read derives the same numbers)
  const frameJson = JSON.stringify(edit.frame)
  changes.push({
    tableName: 'figure_cells',
    entityId: cellId,
    updateFn: () => db.prepare('UPDATE figure_cells SET crop_annotation_id = ?, crop_frame_json = ?, frame_height_px = ? WHERE id = ?').run(cellAnnotationId, frameJson, heightPx, cellId)
  })
  if (edit.rowHeightOverride !== undefined) {
    const override = edit.rowHeightOverride
    changes.push({ tableName: 'figure_rows', entityId: cell.row_id, updateFn: () => db.prepare('UPDATE figure_rows SET height_override = ? WHERE id = ?').run(override, cell.row_id) })
  }
  mutateMany(db, changes, { touchFigureIds: [cell.panel_id] })
  return result
}

// CG-5 fork of a crop REGION (Prompt 177; reused by Prompt 178's `Make a copy`): the changes that create `<name> (N)` for every member at `geometryFor(member)`,
// for the caller to put into its own single mutateMany. `idOf` / `nameOf` map each member to its fork.
export function planCropForkChanges(
  db: Database.Database,
  members: readonly AnnotationRow[],
  geometryFor: (member: AnnotationRow) => AnnotationGeometry,
  stamp: string
): { changes: MutationChange[]; idOf: Map<string, string>; nameOf: Map<string, string> } {
  const changes: MutationChange[] = []
  const idOf = new Map<string, string>()
  const nameOf = new Map<string, string>()
  // CG-5: `<name> (2)` (the next number free on every member's image), carrying what a crop carries: its row (names, protein, MW, notes, loading
  // control, replicate group), tags, hidden channels and MW-mark bindings, and - for a region - a new linked group, so the fork's siblings stay together.
  const namesOn = db.prepare('SELECT name FROM annotations WHERE image_id = ?')
  const taken = new Map(members.map((m) => [m.image_id, new Set((namesOn.all(m.image_id) as Array<{ name: string }>).map((r) => r.name))]))
  let n = 2
  while (members.some((m) => taken.get(m.image_id)!.has(forkName(m.name, n)))) n++
  const linkedGroupId = members.length > 1 ? crypto.randomUUID() : null
  for (const member of members) {
    const newId = crypto.randomUUID()
    const name = forkName(member.name, n)
    const json = JSON.stringify(geometryFor(member))
    idOf.set(member.id, newId)
    nameOf.set(member.id, name)
    changes.push({
      tableName: 'annotations',
      entityId: newId,
      updateFn: () =>
        db
          .prepare(
            `INSERT INTO annotations (id, image_id, name, entry_name, protein_name, tool, geometry_json, replicate_group_id, is_loading_control, linked_loading_control_id,
               expected_mw_kda, is_locked, notes, linked_group_id, created_at, last_edited_at, is_orphaned)
             SELECT ?, image_id, ?, entry_name, protein_name, tool, ?, replicate_group_id, is_loading_control, linked_loading_control_id,
               expected_mw_kda, 0, notes, ?, ?, ?, 0 FROM annotations WHERE id = ?`
          )
          .run(newId, name, json, linkedGroupId, stamp, stamp, member.id)
    })
    changes.push(...planAntibodyClone(db, member.id, newId)) // Prompt 191 (AB-6): a fork keeps the antibody record
    for (const tag of db.prepare('SELECT tag_id FROM annotation_tags WHERE annotation_id = ?').all(member.id) as Array<{ tag_id: string }>) {
      changes.push({
        tableName: 'annotation_tags',
        entityId: encodeEntityId('annotation_tags', { annotation_id: newId, tag_id: tag.tag_id }),
        updateFn: () => db.prepare('INSERT INTO annotation_tags (annotation_id, tag_id) VALUES (?, ?)').run(newId, tag.tag_id)
      })
    }
    for (const hidden of db.prepare('SELECT image_id FROM annotation_hidden_channels WHERE annotation_id = ?').all(member.id) as Array<{ image_id: string }>) {
      changes.push({
        tableName: 'annotation_hidden_channels',
        entityId: encodeEntityId('annotation_hidden_channels', { annotation_id: newId, image_id: hidden.image_id }),
        updateFn: () => db.prepare('INSERT INTO annotation_hidden_channels (annotation_id, image_id) VALUES (?, ?)').run(newId, hidden.image_id)
      })
    }
    for (const mark of db.prepare('SELECT mw_mark_id FROM mw_mark_crops WHERE annotation_id = ?').all(member.id) as Array<{ mw_mark_id: string }>) {
      changes.push({
        tableName: 'mw_mark_crops',
        entityId: encodeEntityId('mw_mark_crops', { mw_mark_id: mark.mw_mark_id, annotation_id: newId }),
        updateFn: () => db.prepare('INSERT INTO mw_mark_crops (mw_mark_id, annotation_id) VALUES (?, ?)').run(mark.mw_mark_id, newId)
      })
    }
  }
  return { changes, idOf, nameOf }
}

// Prompt 178 (LK-1): `Make a copy` - a drag on a crop that a locked figure uses leaves the crop where it is and forks its region at the dragged geometry (the
// copy is the dragged crop; linked channel siblings get copies scaled to their channel, as an edit would move them). One undo step. Returns the new crop id.
export function makeCropCopy(db: Database.Database, annotationId: string, geometry: AnnotationGeometry): { id: string; name: string } {
  const crop = db.prepare('SELECT * FROM annotations WHERE id = ?').get(annotationId) as AnnotationRow | undefined
  if (!crop) throw new Error('That crop no longer exists.')
  const members =
    crop.linked_group_id !== null && crop.is_orphaned === 0
      ? (db.prepare('SELECT * FROM annotations WHERE linked_group_id = ? AND is_orphaned = 0 ORDER BY created_at, id').all(crop.linked_group_id) as AnnotationRow[])
      : [crop]
  const size = db.prepare('SELECT pixel_width, pixel_height FROM images WHERE id = ?')
  const sizeOf = (imageId: string): { w: number; h: number } | null => {
    const row = size.get(imageId) as { pixel_width: number; pixel_height: number } | undefined
    return row ? { w: row.pixel_width, h: row.pixel_height } : null
  }
  const reference = sizeOf(crop.image_id)
  const geometryFor = (member: AnnotationRow): AnnotationGeometry => {
    if (member.id === crop.id) return geometry
    const s = sizeOf(member.image_id)
    if (!reference || !s || (s.w === reference.w && s.h === reference.h)) return geometry
    return scaleAnnotationGeometry(member.tool, geometry, s.w / reference.w, s.h / reference.h)
  }
  const fork = planCropForkChanges(db, members, geometryFor, new Date().toISOString())
  mutateMany(db, fork.changes)
  return { id: fork.idOf.get(crop.id)!, name: fork.nameOf.get(crop.id)! }
}
