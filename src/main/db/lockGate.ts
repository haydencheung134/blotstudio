// Prompt 178 (spec rev 277 LK-1, LK-2) - what a LOCKED figure freezes on its sources, asked in one place. A figure is locked when figure_panels.locked_at is set
// (section 10.11). The figure draws its lock snapshot, but the images and crops behind it stayed editable; from now on:
//   LK-1  a crop shown in a locked figure (or a linked channel sibling of one: siblings share one geometry, section 8.5) refuses move / resize / rotate / delete;
//   LK-2  an image shown in a locked figure refuses display changes (Min / Max / Gamma / Invert / tint / Auto / Reset / Brightness and Contrast, the display part of
//         Paste all edits) and rotate / flip;
//   LK-2+ (user decision 2026-12-07, "Refuse all three") an image CHARTED by a locked figure refuses Dark bands, the Quantify control toggle (for any image of its
//         set: the control normalises the whole set) and quantification region edits, because a chart cell reads live quantification.
// Every refusal names the figure: `Used in locked figure "Fig 2"` (`and N more`). The renderer asks the same functions (locks:forImage) to disable its controls.
// Works the same on v30 and v31 libraries: it reads only which cells / charts a locked figure has, never a cell frame.
import type Database from 'better-sqlite3'
import { assertWritable } from '../viewOnly'
import { areaOfCrop, sameArea } from './cropGeometryUpgrade'
import type { AnnotationGeometry, AnnotationTool } from '../../shared/annotationTypes'
import type { FigureLockSnapshotMap } from '../../shared/figurePanelTypes'

export class LockedSourceError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LockedSourceError'
  }
}

// `Used in locked figure "Fig 2"`, `Used in locked figure "Fig 2" and 1 more`
export function lockedTooltip(names: readonly string[]): string | null {
  if (names.length === 0) return null
  const more = names.length - 1
  return `Used in locked figure "${names[0]}"${more > 0 ? ` and ${more} more` : ''}`
}

function figureNames(rows: Array<{ name: string }>): string[] {
  return [...new Set(rows.map((r) => r.name))].sort((a, b) => a.localeCompare(b))
}

// A crop and its linked channel siblings (non-orphaned), which move together.
export function regionOf(db: Database.Database, annotationId: string): string[] {
  const row = db.prepare('SELECT linked_group_id, is_orphaned FROM annotations WHERE id = ?').get(annotationId) as { linked_group_id: string | null; is_orphaned: number } | undefined
  if (!row) return [annotationId]
  if (row.linked_group_id === null || row.is_orphaned === 1) return [annotationId]
  return (db.prepare('SELECT id FROM annotations WHERE linked_group_id = ? AND is_orphaned = 0').all(row.linked_group_id) as Array<{ id: string }>).map((r) => r.id)
}

// Planner's reading (b): ONE query answers "which locked figures use this crop" - here for every crop of the given regions.
// `region` false = only these crops (a delete: removing a sibling does not move the locked crop; a geometry edit of a sibling does).
export function lockedFiguresUsingCrops(db: Database.Database, annotationIds: readonly string[], region = true): string[] {
  const ids = [...new Set(region ? annotationIds.flatMap((id) => regionOf(db, id)) : annotationIds)]
  if (ids.length === 0) return []
  const rows = db
    .prepare(
      `SELECT DISTINCT fi.name FROM figure_cells fc
       JOIN figure_rows fr ON fr.id = fc.row_id
       JOIN figure_panels fp ON fp.id = fr.panel_id
       JOIN filesystem_items fi ON fi.id = fp.id
       WHERE fp.locked_at IS NOT NULL AND fc.content_type = 'crop' AND fc.crop_annotation_id IN (${ids.map(() => '?').join(', ')})`
    )
    .all(...ids) as Array<{ name: string }>
  return figureNames(rows)
}

// ... and "which locked figures show this image" (through a crop cell).
export function lockedFiguresShowingImages(db: Database.Database, imageIds: readonly string[]): string[] {
  const ids = [...new Set(imageIds)]
  if (ids.length === 0) return []
  const rows = db
    .prepare(
      `SELECT DISTINCT fi.name FROM figure_cells fc
       JOIN figure_rows fr ON fr.id = fc.row_id
       JOIN figure_panels fp ON fp.id = fr.panel_id
       JOIN filesystem_items fi ON fi.id = fp.id
       JOIN annotations a ON a.id = fc.crop_annotation_id
       WHERE fp.locked_at IS NOT NULL AND fc.content_type = 'crop' AND a.image_id IN (${ids.map(() => '?').join(', ')})`
    )
    .all(...ids) as Array<{ name: string }>
  return figureNames(rows)
}

// ... and "which locked figures chart this image" (a chart shape whose source is the image).
export function lockedFiguresChartingImages(db: Database.Database, imageIds: readonly string[]): string[] {
  const ids = [...new Set(imageIds)]
  if (ids.length === 0) return []
  const rows = db
    .prepare(
      `SELECT DISTINCT fi.name FROM panel_shapes ps
       JOIN figure_panels fp ON fp.id = ps.panel_id
       JOIN filesystem_items fi ON fi.id = fp.id
       WHERE fp.locked_at IS NOT NULL AND ps.shape_type = 'chart'
         AND json_valid(ps.style_json) AND json_extract(ps.style_json, '$.chart.sourceImageId') IN (${ids.map(() => '?').join(', ')})`
    )
    .all(...ids) as Array<{ name: string }>
  return figureNames(rows)
}

// The images of an image set (the image alone when it is in none).
function setMembers(db: Database.Database, imageId: string): string[] {
  const row = db.prepare('SELECT image_set_id FROM images WHERE id = ?').get(imageId) as { image_set_id: string | null } | undefined
  if (!row || row.image_set_id === null) return [imageId]
  return (db.prepare('SELECT id FROM images WHERE image_set_id = ?').all(row.image_set_id) as Array<{ id: string }>).map((r) => r.id)
}

export function assertCropsUnlocked(db: Database.Database, annotationIds: readonly string[]): void {
  assertWritable() // a review package is view only: that refusal comes first (its figures are locked, LK-3)
  const tip = lockedTooltip(lockedFiguresUsingCrops(db, annotationIds))
  if (tip) throw new LockedSourceError(`${tip}. Unlock the figure to change this crop, or make a copy.`)
}

export function assertCropsDeletable(db: Database.Database, annotationIds: readonly string[]): void {
  assertWritable() // a review package is view only: that refusal comes first (its figures are locked, LK-3)
  const tip = lockedTooltip(lockedFiguresUsingCrops(db, annotationIds, false))
  if (tip) throw new LockedSourceError(`${tip}. Unlock the figure to delete this crop.`)
}

export function assertDisplayUnlocked(db: Database.Database, imageIds: readonly string[]): void {
  assertWritable() // a review package is view only: that refusal comes first (its figures are locked, LK-3)
  const tip = lockedTooltip(lockedFiguresShowingImages(db, imageIds))
  if (tip) throw new LockedSourceError(`${tip}. Unlock the figure to change how this image is displayed.`)
}

export function assertQuantUnlocked(db: Database.Database, imageIds: readonly string[]): void {
  assertWritable() // a review package is view only: that refusal comes first (its figures are locked, LK-3)
  const tip = lockedTooltip(lockedFiguresChartingImages(db, imageIds))
  if (tip) throw new LockedSourceError(`${tip}. Unlock the figure to change what its chart measures.`)
}

// The control image normalises its whole set, so the toggle is refused when any image of the set is charted by a locked figure.
export function assertQuantControlUnlocked(db: Database.Database, imageId: string): void {
  assertQuantUnlocked(db, setMembers(db, imageId))
}

// What the renderer needs for one image (locks:forImage): per crop on it, and for its display and its quantification. null = editable.
export interface ImageLocks {
  crops: Record<string, string>
  display: string | null
  quant: string | null
  quantControl: string | null
}

export function locksForImage(db: Database.Database, imageId: string): ImageLocks {
  const crops: Record<string, string> = {}
  // every crop drawn on this image (its own and the set crops visible on it share ids with their region)
  const annotationIds = (
    db.prepare('SELECT id FROM annotations WHERE image_id IN (SELECT id FROM images WHERE id = ? OR image_set_id = (SELECT image_set_id FROM images WHERE id = ?))').all(imageId, imageId) as Array<{ id: string }>
  ).map((r) => r.id)
  for (const id of annotationIds) {
    const tip = lockedTooltip(lockedFiguresUsingCrops(db, [id]))
    if (tip) crops[id] = tip
  }
  return {
    crops,
    display: lockedTooltip(lockedFiguresShowingImages(db, [imageId])),
    quant: lockedTooltip(lockedFiguresChartingImages(db, [imageId])),
    quantControl: lockedTooltip(lockedFiguresChartingImages(db, setMembers(db, imageId)))
  }
}

// Prompt 178 audit (user decision 2026-12-07, "Accept, leave as is"): what a lock would freeze that its figure does not show - locked crop cells whose crop has
// moved since the lock (the snapshot's crop geometry is not the live crop's area), and images whose live display (Min / Max / Gamma / Invert / orientation)
// differs from a locked figure's snapshot. Nothing is rewritten; the figure keeps drawing its snapshot and shows the live state once unlocked. Read-only.
export interface LockDrift {
  cropCells: number
  images: number
}

export function lockDrift(db: Database.Database): LockDrift {
  const panels = db.prepare('SELECT id, lock_snapshot_json FROM figure_panels WHERE locked_at IS NOT NULL AND lock_snapshot_json IS NOT NULL').all() as Array<{ id: string; lock_snapshot_json: string }>
  const cellCrop = db.prepare('SELECT a.tool, a.geometry_json, a.image_id FROM figure_cells fc JOIN annotations a ON a.id = fc.crop_annotation_id WHERE fc.id = ?')
  const imageRow = db.prepare('SELECT display_min, display_max, display_gamma, inverted, orientation FROM images WHERE id = ?')
  let cropCells = 0
  const images = new Set<string>()
  for (const panel of panels) {
    let snapshot: FigureLockSnapshotMap
    try {
      snapshot = JSON.parse(panel.lock_snapshot_json) as FigureLockSnapshotMap
    } catch {
      continue
    }
    for (const [cellId, s] of Object.entries(snapshot)) {
      const live = cellCrop.get(cellId) as { tool: AnnotationTool; geometry_json: string; image_id: string } | undefined
      if (!live) continue
      try {
        if (!sameArea(areaOfCrop(live.tool, JSON.parse(s.geometry_json) as AnnotationGeometry), areaOfCrop(live.tool, JSON.parse(live.geometry_json) as AnnotationGeometry))) cropCells++
      } catch {
        cropCells++
      }
      const img = imageRow.get(live.image_id) as { display_min: number | null; display_max: number | null; display_gamma: number; inverted: number; orientation: number } | undefined
      if (!img) continue
      const near = (a: number | null | undefined, b: number | null | undefined): boolean => (a ?? null) === (b ?? null) || (a != null && b != null && Math.abs(a - b) <= 1e-9)
      const same =
        (s.display_min === undefined || (near(s.display_min, img.display_min) && near(s.display_max, img.display_max))) &&
        (s.display_gamma === undefined || near(s.display_gamma, img.display_gamma)) &&
        s.inverted === img.inverted &&
        (s.orientation ?? 0) === img.orientation
      if (!same) images.add(live.image_id)
    }
  }
  return { cropCells, images: images.size }
}
