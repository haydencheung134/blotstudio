import type Database from 'better-sqlite3'
import { mutateMany, type MutationChange } from './mutate'
import {
  applyOrientationOp,
  opSwapsAxes,
  opsToReset,
  sizeAfterOp,
  transformFrame,
  transformGeometry,
  transformPoint,
  transformVector,
  type OrientationOp,
  type OrientationRequest
} from '../../shared/imageOrientation'
import type { AnnotationGeometry, AnnotationTool } from '../../shared/annotationTypes'
import type { CropFrame } from '../../shared/figureCellFrame'
import { assertDisplayUnlocked } from './lockGate'

interface TargetImage {
  id: string
  pixel_width: number
  pixel_height: number
  orientation: number
}

// §8.7.1 — orientation targets exactly the images passed, so one layer of an image set can be
// oriented on its own. With `wholeSet` every member of each image's set is included instead (the
// set headline's control: all layers at once), archived members too, so one restored from the
// trash later cannot come back in a different orientation. Unknown ids are ignored.
function resolveTargets(db: Database.Database, ids: readonly string[], wholeSet: boolean): TargetImage[] {
  const unique = [...new Set(ids)]
  if (unique.length === 0) return []
  const columns = 'id, pixel_width, pixel_height, orientation'
  const marks = unique.map(() => '?').join(', ')
  if (!wholeSet) return db.prepare(`SELECT ${columns} FROM images WHERE id IN (${marks}) ORDER BY id`).all(...unique) as TargetImage[]
  return db
    .prepare(
      `SELECT ${columns} FROM images
       WHERE id IN (${marks})
          OR (image_set_id IS NOT NULL AND image_set_id IN (SELECT image_set_id FROM images WHERE id IN (${marks})))
       ORDER BY id`
    )
    .all(...unique, ...unique) as TargetImage[]
}

function nowIso(): string {
  return new Date().toISOString()
}

function placeholders(count: number): string {
  return Array.from({ length: count }, () => '?').join(', ')
}

export interface OrientationTransformTarget {
  id: string
  pixel_width: number
  pixel_height: number
  orientation: number
}

// The coordinate half of an orientation change on ONE image: every stored image-space coordinate —
// annotations.geometry_json, mw_marks (position + label offset), quantification_regions.geometry_json
// and figure_cells.crop_frame_json of cells using those crops — carried through `ops`. Plans only;
// the images row itself (orientation, size, last_edited_at) is the caller's, so a caller can fold it
// into a single write. Reads the CURRENT rows, so call it before queuing inserts for that image.
export function planOrientationTransform(
  db: Database.Database,
  target: OrientationTransformTarget,
  ops: readonly OrientationOp[]
): { changes: MutationChange[]; touchFigureIds: string[] } {
  const changes: MutationChange[] = []
  const touchFigureIds = new Set<string>()
  // Maps a value through the whole op sequence, tracking the grid size after each step.
  const through = <T,>(value: T, step: (op: OrientationOp, w: number, h: number, v: T) => T): T => {
    let current = value
    let w = target.pixel_width
    let h = target.pixel_height
    for (const op of ops) {
      current = step(op, w, h, current)
      if (opSwapsAxes(op)) [w, h] = [h, w]
    }
    return current
  }

  const annotations = db.prepare('SELECT id, tool, geometry_json FROM annotations WHERE image_id = ?').all(target.id) as Array<{
    id: string
    tool: AnnotationTool
    geometry_json: string
  }>
  for (const annotation of annotations) {
    const geometry = through(JSON.parse(annotation.geometry_json) as AnnotationGeometry, (op, w, h, g) => transformGeometry(annotation.tool, g, op, w, h))
    changes.push({
      tableName: 'annotations',
      entityId: annotation.id,
      updateFn: () => db.prepare('UPDATE annotations SET geometry_json = ? WHERE id = ?').run(JSON.stringify(geometry), annotation.id)
    })
  }

  if (annotations.length > 0) {
    const cells = db
      .prepare(
        `SELECT fc.id AS id, fc.crop_frame_json AS frame, fr.panel_id AS panel_id
         FROM figure_cells fc JOIN figure_rows fr ON fr.id = fc.row_id
         WHERE fc.crop_annotation_id IN (${placeholders(annotations.length)}) AND fc.crop_frame_json IS NOT NULL`
      )
      .all(...annotations.map((annotation) => annotation.id)) as Array<{ id: string; frame: string; panel_id: string }>
    for (const cell of cells) {
      // §8.7.1 rev 174 — the cell's frame is in this image's pixel space: map both points; flipH
      // also swaps their roles (see transformFrame). Everything else about the cell is untouched.
      const frame = through(JSON.parse(cell.frame) as CropFrame, (op, w, h, f) => transformFrame(f, op, w, h))
      touchFigureIds.add(cell.panel_id)
      changes.push({
        tableName: 'figure_cells',
        entityId: cell.id,
        updateFn: () => db.prepare('UPDATE figure_cells SET crop_frame_json = ? WHERE id = ?').run(JSON.stringify(frame), cell.id)
      })
    }
  }

  const marks = db
    .prepare('SELECT id, position_x, position_y, label_offset_x, label_offset_y FROM mw_marks WHERE image_id = ?')
    .all(target.id) as Array<{ id: string; position_x: number; position_y: number; label_offset_x: number; label_offset_y: number }>
  for (const mark of marks) {
    const position = through({ x: mark.position_x, y: mark.position_y }, (op, w, h, p) => transformPoint(op, w, h, p))
    const offset = through({ x: mark.label_offset_x, y: mark.label_offset_y }, (op, _w, _h, v) => transformVector(op, v))
    changes.push({
      tableName: 'mw_marks',
      entityId: mark.id,
      updateFn: () =>
        db
          .prepare('UPDATE mw_marks SET position_x = ?, position_y = ?, label_offset_x = ?, label_offset_y = ? WHERE id = ?')
          .run(position.x, position.y, offset.x, offset.y, mark.id)
    })
  }

  const regions = db.prepare('SELECT id, tool, geometry_json FROM quantification_regions WHERE image_id = ?').all(target.id) as Array<{
    id: string
    tool: AnnotationTool
    geometry_json: string
  }>
  for (const region of regions) {
    const geometry = through(JSON.parse(region.geometry_json) as AnnotationGeometry, (op, w, h, g) => transformGeometry(region.tool, g, op, w, h))
    changes.push({
      tableName: 'quantification_regions',
      entityId: region.id,
      updateFn: () => db.prepare('UPDATE quantification_regions SET geometry_json = ? WHERE id = ?').run(JSON.stringify(geometry), region.id)
    })
  }

  return { changes, touchFigureIds: [...touchFigureIds] }
}

// §8.7.1 — ONE mutateMany() command: the images rows (orientation, oriented size, last_edited_at)
// AND every stored image-space coordinate for every affected image (planOrientationTransform).
// Undo/redo therefore restores the picture, the dimensions and every coordinate together. Returns
// false (and writes nothing, so no history entry) when there is nothing to orient.
export function applyImageOrientation(db: Database.Database, ids: readonly string[], request: OrientationRequest, wholeSet = false): boolean {
  const targets = resolveTargets(db, ids, wholeSet).filter((target) => request !== 'reset' || target.orientation !== 0)
  if (targets.length === 0) return false
  assertDisplayUnlocked(db, targets.map((t) => t.id)) // Prompt 178 (LK-2) (planner's addition): rotate / flip of an image shown in a locked figure is refused

  const changes: MutationChange[] = []
  const touchFigureIds = new Set<string>()
  const stamp = nowIso()

  for (const target of targets) {
    // 'reset' = the sequence of real ops that undoes this image's current orientation.
    const ops: OrientationOp[] = request === 'reset' ? opsToReset(target.orientation) : [request]
    const nextOrientation = request === 'reset' ? 0 : applyOrientationOp(target.orientation, request)
    let size = { width: target.pixel_width, height: target.pixel_height }
    for (const op of ops) size = sizeAfterOp(size.width, size.height, op)

    changes.push({
      tableName: 'images',
      entityId: target.id,
      updateFn: () =>
        db
          .prepare('UPDATE images SET orientation = ?, pixel_width = ?, pixel_height = ?, last_edited_at = ? WHERE id = ?')
          .run(nextOrientation, size.width, size.height, stamp, target.id)
    })
    const planned = planOrientationTransform(db, target, ops)
    changes.push(...planned.changes)
    for (const id of planned.touchFigureIds) touchFigureIds.add(id)
  }

  mutateMany(db, changes, { touchFigureIds: [...touchFigureIds] })
  return true
}

// §8.7.1 "Confirmation for flips only" — how many distinct crops that a flip would mirror are
// already referenced by figure cells (the same notion §8.3.1's delete confirmation uses). A reset
// mirrors only images that are currently mirrored.
export function countFigureCropsAffectedByFlip(db: Database.Database, ids: readonly string[], request: OrientationRequest, wholeSet = false): number {
  const targets = resolveTargets(db, ids, wholeSet).filter((target) => request !== 'reset' || target.orientation >= 4)
  if (targets.length === 0) return 0
  const row = db
    .prepare(
      `SELECT COUNT(DISTINCT fc.crop_annotation_id) AS n
       FROM figure_cells fc JOIN annotations a ON a.id = fc.crop_annotation_id
       WHERE a.image_id IN (${placeholders(targets.length)})`
    )
    .get(...targets.map((target) => target.id)) as { n: number }
  return row.n
}
