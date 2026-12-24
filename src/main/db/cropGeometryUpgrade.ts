// Prompt 176 (spec rev 277, CG-6 + RN-9 fix 3) - the crop = figure geometry LIBRARY UPGRADE, built as a pure, tested step. NOT run at library open yet: Prompt 177
// registers it (schema v31) together with the model change. Two modes:
//   planCropGeometryUpgrade(db, projectRoot)  - DRY RUN: reads only, returns the plan (crops redrawn, forks made, cells re-pointed, legacy files renamed, blockers).
//   applyCropGeometryUpgrade(db, projectRoot) - APPLY: backup first (project.sqlite.pre-v31.bak), then ONE transaction for every database change, then the file
//                                               moves after the commit. Re-running it afterwards plans nothing.
//
// Rules (CG-6): the figure frame wins. Every crop cell shows exactly one rectangle of its image: frameToRectangleGeometry(frame, frame_height_px, cell width) - the
// renderer draws a cell at its layout width (cellPixelRect) and frame_height_px, scale = width / frame length on both axes, so the visible source thickness is
// frame_height_px * length / width. A cell in a LOCKED figure counts by the frame it shows (its lock snapshot), moved into the image's current orientation when the
// snapshot was taken in another one (rotation only; a mirror is a blocker, see below). Per crop REGION (a crop and its linked channel siblings, which must keep one
// geometry), the cells are grouped by identical rectangle; the group holding the FIRST-inserted cell keeps the original crop (redrawn to that rectangle, siblings with
// it), every other group gets a fork `<name> (2)`, `(3)`, ... carrying what a crop carries, and its cells (and the MW-ladder / protein label cells they govern) are
// re-pointed. Crops in no figure are untouched (a sibling of a redrawn crop follows its region, as every geometry edit does).
//
// "Inserted first" (user decision 2026-12-07): cells record no insertion time, so the order is the figure's filesystem_items.created_at, then row_order, then
// column_start, then the cell id. A duplicated figure therefore loses to its original.
//
// Writes are plain SQL in one db.transaction, NOT mutate() (user decision 2026-12-07, same as the v27 / v28 migrations): an upgrade is not a user action, must not
// become a Ctrl+Z step, must not touch figures' last_edited_at, and must also run on a review package's cache copy (RP-7), which mutate() refuses (assertWritable).
//
// The plan never changes a figure frame or frame_height_px, so every figure renders the same pixels, and a passport exported before the upgrade stays true (CG-8).
// Anything that would break that, or that has no exact answer, is a BLOCKER: apply refuses while the plan has one, and the coding session asks (Prompt 176).
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import type Database from 'better-sqlite3'
import { projectDbPath } from './connection'
import { computeLayout, cellPixelRect, findGoverningCropCell, isLayoutVisible } from '../../shared/figureLayout'
import { frameAngle, frameLength, type CropFrame } from '../../shared/figureCellFrame'
import { areaOfCrop, sameArea, SAME_AREA_EPS, type Area } from './cropCellDerive'
import { polygonCornersFor, scaleAnnotationGeometry } from '../../shared/cropGeometry'
import { decodeOrientation, orientationSwapsAxes, orientedPointToSource, transformPoint } from '../../shared/imageOrientation'
import { tryParseBoundAnnotationJson } from '../../shared/boundAnnotationCell'
import { hash12, originalsDir, parseVersionedName, renditionsRoot, versionedOriginalName } from '../storage/originalFiles'
import type { AnnotationGeometry, AnnotationRow, AnnotationTool, Point } from '../../shared/annotationTypes'
import type { CellGroupRow, FigureCellRow, FigureLockSnapshotMap, FigurePanelRow, FigureRowRow } from '../../shared/figurePanelTypes'

// Prompt 230: SAME_AREA_EPS, Area, sameArea and areaOfCrop live in cropCellDerive.ts (the read side, no write path), re-exported here unchanged
export { SAME_AREA_EPS, sameArea, areaOfCrop, type Area } from './cropCellDerive'

export const PRE_V31_BACKUP_SUFFIX = '.pre-v31.bak'

// Companion files found by name beside an original (Typhoon `.inf`, a container channel's `.chan`): an image that has one keeps its legacy name (user decision
// 2026-12-07) - renaming only the image would separate it from its companion, and a renamed companion would match the versioned-name pattern itself.
const COMPANION_EXTENSIONS = new Set(['.inf', '.chan'])

export type UpgradeBlockerKind =
  | 'mirroredSinceLock' // a locked cell's snapshot was taken before a flip (mirror bit differs): the area maps exactly, the reading direction does not
  | 'replacedSinceLock' // a locked cell's snapshot content_hash differs from the image's: its frame may be in a different-sized picture's coordinates
  | 'lockedLiveDiffers' // a locked cell's live frame is not its snapshot frame (moved into the current orientation)
  | 'mixedSizeRegion' // a region's cells sit on channels of different pixel sizes: one geometry cannot match both exactly
  | 'pastImageEdge' // the cell shows area beyond the image edge (exact, but the crop would extend past the image)
  | 'unanchoredLabel' // an MW-ladder cell with no adjacent crop cell resolves its marks against the crop itself, which is redrawn
  | 'inexact' // the redrawn crop does not give the cell's frame back (should never happen)

export interface UpgradeBlocker {
  kind: UpgradeBlockerKind
  cellId?: string
  panelId?: string
  annotationId?: string
  detail: string
}

export interface PlannedRedraw {
  annotationId: string
  imageId: string
  name: string
  beforeGeometryJson: string
  afterGeometryJson: string
  cellIds: string[] // empty for a sibling that follows its region
  followsRegion: boolean
}

export interface PlannedFork {
  sourceAnnotationId: string
  newAnnotationId: string
  imageId: string
  name: string
  geometryJson: string
  linkedGroupId: string | null
  cellIds: string[]
}

export interface PlannedRepoint {
  cellId: string
  panelId: string
  kind: 'crop' | 'label'
  fromAnnotationId: string
  toAnnotationId: string
}

export interface PlannedLegacyRename {
  imageId: string
  from: string // absolute
  to: string // absolute
  renditionMoves: Array<{ from: string; to: string }>
}

export interface CropGeometryUpgradePlan {
  counts: {
    figures: number
    templates: number
    archivedFigures: number
    cropCells: number // layout-visible crop cells with a crop, a frame and a height
    hiddenMergeCells: number // crop content on a non-primary merge member (not drawn; ignored)
    cellsDifferingFromCrop: number
    lockedCells: number
    lockedCellsFromSnapshot: number
    lockedCellsRotatedSnapshot: number // snapshot taken in another orientation, rotation only (transformed exactly)
    regionsTouched: number
    cropsRedrawn: number
    siblingsFollowing: number
    forksMade: number
    cropCellsRepointed: number
    labelCellsRepointed: number
    legacyRenames: number
    legacySkippedWithCompanions: number
  }
  redraws: PlannedRedraw[]
  forks: PlannedFork[]
  repoints: PlannedRepoint[]
  legacyRenames: PlannedLegacyRename[]
  legacySkippedWithCompanions: string[] // image ids
  blockers: UpgradeBlocker[]
}

export interface PlanOptions {
  // Allow a cell that shows area past the image edge (the crop then extends past the image, which drawing already allows). Off until the user decides.
  allowPastEdge?: boolean
}

// --- geometry helpers ------------------------------------------------------------------------

// The crop geometry (in the crop's own tool) whose area is exactly `area`, keeping its reading direction (left edge -> right edge).
export function geometryForArea(tool: AnnotationTool, area: Area): AnnotationGeometry {
  const { frame, thickness } = area
  if (tool === 'rectangle') {
    const length = frameLength(frame)
    const midX = (frame.leftEdgeCenter.x + frame.rightEdgeCenter.x) / 2
    const midY = (frame.leftEdgeCenter.y + frame.rightEdgeCenter.y) / 2
    // rotationDeg over the full (-180, 180]: NOT normalised the way toRectangleShape does for line crops, which would reverse a cell's reading direction.
    return { x: midX - length / 2, y: midY - thickness / 2, width: length, height: thickness, rotationDeg: (frameAngle(frame) * 180) / Math.PI }
  }
  return { leftPoint: { ...frame.leftEdgeCenter }, rightPoint: { ...frame.rightEdgeCenter }, halfWidth: thickness / 2 }
}

// Stored-file point -> the image in orientation `orientation` (the inverse of orientedPointToSource).
function sourcePointToOriented(orientation: number, sourceWidth: number, sourceHeight: number, p: Point): Point {
  const { mirror, quarterTurns } = decodeOrientation(orientation)
  let width = sourceWidth
  let height = sourceHeight
  let point = mirror === 1 ? transformPoint('flipH', width, height, p) : p
  for (let i = 0; i < quarterTurns; i++) {
    point = transformPoint('rotateCW', width, height, point)
    ;[width, height] = [height, width]
  }
  return point
}

// A frame drawn on the image in orientation `from` -> the same pixels in orientation `to` (the image's current one; `width` x `height` is its current size).
// Exact for a pure rotation (the same pixels, the same reading direction). Returns null when the mirror bit differs.
export function frameIntoOrientation(frame: CropFrame, from: number, to: number, width: number, height: number): CropFrame | null {
  if (decodeOrientation(from).mirror !== decodeOrientation(to).mirror) return null
  const sourceWidth = orientationSwapsAxes(to) ? height : width
  const sourceHeight = orientationSwapsAxes(to) ? width : height
  const move = (p: Point): Point => sourcePointToOriented(to, sourceWidth, sourceHeight, orientedPointToSource(from, sourceWidth, sourceHeight, p))
  return { leftEdgeCenter: move(frame.leftEdgeCenter), rightEdgeCenter: move(frame.rightEdgeCenter) }
}

function framesEqual(a: CropFrame, b: CropFrame): boolean {
  return sameArea({ frame: a, thickness: 0 }, { frame: b, thickness: 0 })
}

// CG-5 / CG-6: `<name> (2)`; an unnamed crop's fork is just `(2)`.
export function forkName(name: string, n: number): string {
  return name.trim() === '' ? `(${n})` : `${name} (${n})`
}

// --- reading the library ----------------------------------------------------------------------

interface PanelInfo {
  panel: FigurePanelRow
  createdAt: string
  isTemplate: boolean
  archived: boolean
  rows: FigureRowRow[]
  cellsByRow: Map<string, FigureCellRow[]>
  groupsById: Map<string, CellGroupRow>
  snapshots: FigureLockSnapshotMap | null
}

interface CellTarget {
  cell: FigureCellRow
  panelId: string
  order: [string, number, number, string] // panel created_at, row_order, column_start, cell id
  annotationId: string
  area: Area
}

interface ImageInfo {
  id: string
  pixel_width: number
  pixel_height: number
  orientation: number
  content_hash: string
}

function compareOrder(a: CellTarget['order'], b: CellTarget['order']): number {
  if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1
  if (a[1] !== b[1]) return a[1] - b[1]
  if (a[2] !== b[2]) return a[2] - b[2]
  return a[3] < b[3] ? -1 : a[3] > b[3] ? 1 : 0
}

function loadPanels(db: Database.Database): PanelInfo[] {
  const panels = db
    .prepare(
      `SELECT fp.*, fi.created_at AS fi_created_at, fi.is_archived AS fi_archived FROM figure_panels fp JOIN filesystem_items fi ON fi.id = fp.id
       ORDER BY fi.created_at, fp.id`
    )
    .all() as Array<FigurePanelRow & { fi_created_at: string; fi_archived: number }>
  const rowsFor = db.prepare('SELECT * FROM figure_rows WHERE panel_id = ? ORDER BY row_order, id')
  const cellsFor = db.prepare('SELECT * FROM figure_cells WHERE row_id = ?')
  const groupsFor = db.prepare('SELECT * FROM cell_groups WHERE panel_id = ?')
  return panels.map((panel) => {
    const rows = rowsFor.all(panel.id) as FigureRowRow[]
    const cellsByRow = new Map(rows.map((row) => [row.id, cellsFor.all(row.id) as FigureCellRow[]]))
    const groupsById = new Map((groupsFor.all(panel.id) as CellGroupRow[]).map((group) => [group.id, group]))
    let snapshots: FigureLockSnapshotMap | null = null
    if (panel.locked_at !== null && panel.lock_snapshot_json) {
      try {
        snapshots = JSON.parse(panel.lock_snapshot_json) as FigureLockSnapshotMap
      } catch {
        snapshots = {}
      }
    }
    return { panel, createdAt: panel.fi_created_at, isTemplate: panel.is_template === 1, archived: panel.fi_archived === 1, rows, cellsByRow, groupsById, snapshots }
  })
}

// --- the plan ---------------------------------------------------------------------------------

export function planCropGeometryUpgrade(db: Database.Database, projectRoot: string | null, options: PlanOptions = {}): CropGeometryUpgradePlan {
  const plan: CropGeometryUpgradePlan = {
    counts: {
      figures: 0,
      templates: 0,
      archivedFigures: 0,
      cropCells: 0,
      hiddenMergeCells: 0,
      cellsDifferingFromCrop: 0,
      lockedCells: 0,
      lockedCellsFromSnapshot: 0,
      lockedCellsRotatedSnapshot: 0,
      regionsTouched: 0,
      cropsRedrawn: 0,
      siblingsFollowing: 0,
      forksMade: 0,
      cropCellsRepointed: 0,
      labelCellsRepointed: 0,
      legacyRenames: 0,
      legacySkippedWithCompanions: 0
    },
    redraws: [],
    forks: [],
    repoints: [],
    legacyRenames: [],
    legacySkippedWithCompanions: [],
    blockers: []
  }

  const annotationById = new Map((db.prepare('SELECT * FROM annotations').all() as AnnotationRow[]).map((a) => [a.id, a]))
  const imageById = new Map((db.prepare('SELECT id, pixel_width, pixel_height, orientation, content_hash FROM images').all() as ImageInfo[]).map((i) => [i.id, i]))
  const panels = loadPanels(db)

  // 1. every drawn crop cell -> the area it shows
  const targets: CellTarget[] = []
  for (const info of panels) {
    if (info.isTemplate) plan.counts.templates++
    else plan.counts.figures++
    if (info.archived) plan.counts.archivedFigures++
    const layout = computeLayout(info.panel, info.rows, info.cellsByRow, info.groupsById)
    info.rows.forEach((row, rowIndex) => {
      for (const cell of info.cellsByRow.get(row.id) ?? []) {
        if (cell.content_type !== 'crop' || cell.crop_annotation_id === null || cell.crop_frame_json === null || cell.frame_height_px === null) continue
        if (!isLayoutVisible(cell, info.groupsById)) {
          plan.counts.hiddenMergeCells++
          continue
        }
        const annotation = annotationById.get(cell.crop_annotation_id)
        const image = annotation ? imageById.get(annotation.image_id) : undefined
        if (!annotation || !image) continue
        plan.counts.cropCells++
        const width = cellPixelRect(cell, layout, rowIndex).width
        let frame = JSON.parse(cell.crop_frame_json) as CropFrame
        if (info.panel.locked_at !== null) {
          plan.counts.lockedCells++
          const snapshot = info.snapshots?.[cell.id]
          if (snapshot) {
            plan.counts.lockedCellsFromSnapshot++
            if (snapshot.content_hash !== image.content_hash) {
              plan.blockers.push({ kind: 'replacedSinceLock', cellId: cell.id, panelId: info.panel.id, annotationId: annotation.id, detail: 'the image was replaced after the figure was locked' })
              continue
            }
            const snapFrame = JSON.parse(snapshot.crop_frame_json) as CropFrame
            const from = snapshot.orientation ?? 0
            const moved = frameIntoOrientation(snapFrame, from, image.orientation, image.pixel_width, image.pixel_height)
            if (moved === null) {
              plan.blockers.push({ kind: 'mirroredSinceLock', cellId: cell.id, panelId: info.panel.id, annotationId: annotation.id, detail: `snapshot orientation ${from}, image orientation ${image.orientation}` })
              continue
            }
            if (from !== image.orientation) plan.counts.lockedCellsRotatedSnapshot++
            if (!framesEqual(moved, frame)) {
              plan.blockers.push({ kind: 'lockedLiveDiffers', cellId: cell.id, panelId: info.panel.id, annotationId: annotation.id, detail: 'the live frame of a locked cell is not its snapshot frame' })
              continue
            }
            frame = moved
          }
        }
        const length = frameLength(frame)
        if (!(length > 0) || !(width > 0)) {
          plan.blockers.push({ kind: 'inexact', cellId: cell.id, panelId: info.panel.id, annotationId: annotation.id, detail: `degenerate frame (length ${length}, cell width ${width})` })
          continue
        }
        const area: Area = { frame, thickness: (cell.frame_height_px * length) / width }
        const corners = polygonCornersFor('rectangle', geometryForArea('rectangle', area))
        const outside = corners.some((p) => p.x < -SAME_AREA_EPS || p.y < -SAME_AREA_EPS || p.x > image.pixel_width + SAME_AREA_EPS || p.y > image.pixel_height + SAME_AREA_EPS)
        if (outside && !options.allowPastEdge) {
          plan.blockers.push({ kind: 'pastImageEdge', cellId: cell.id, panelId: info.panel.id, annotationId: annotation.id, detail: 'the cell shows area beyond the image edge' })
        }
        targets.push({ cell, panelId: info.panel.id, order: [info.createdAt, row.row_order, cell.column_start, cell.id], annotationId: annotation.id, area })
      }
    })
  }
  for (const t of targets) {
    const annotation = annotationById.get(t.annotationId)!
    if (!sameArea(areaOfCrop(annotation.tool, JSON.parse(annotation.geometry_json) as AnnotationGeometry), t.area)) plan.counts.cellsDifferingFromCrop++
  }

  // 2. regions: a crop and its non-orphaned linked siblings share one geometry (§8.5), so they are planned together
  const regionKey = (a: AnnotationRow): string => (a.linked_group_id !== null && a.is_orphaned === 0 ? `g:${a.linked_group_id}` : `a:${a.id}`)
  const membersOf = new Map<string, AnnotationRow[]>()
  for (const a of annotationById.values()) {
    const key = regionKey(a)
    if (key.startsWith('g:')) (membersOf.get(key) ?? membersOf.set(key, []).get(key)!).push(a)
  }
  const regionMembers = (key: string, a: AnnotationRow): AnnotationRow[] => (key.startsWith('g:') ? membersOf.get(key)! : [a])
  const targetsByRegion = new Map<string, CellTarget[]>()
  for (const t of targets) {
    const key = regionKey(annotationById.get(t.annotationId)!)
    ;(targetsByRegion.get(key) ?? targetsByRegion.set(key, []).get(key)!).push(t)
  }

  const takenNames = new Map<string, Set<string>>() // image id -> crop names on it (including planned forks)
  for (const a of annotationById.values()) (takenNames.get(a.image_id) ?? takenNames.set(a.image_id, new Set()).get(a.image_id)!).add(a.name)
  const crossTargets = new Map<string, string>() // cell id -> new annotation id (for label re-pointing)

  for (const [key, regionTargets] of targetsByRegion) {
    const members = regionMembers(key, annotationById.get(regionTargets[0].annotationId)!)
    const sizeOf = (a: AnnotationRow): { w: number; h: number } => {
      const image = imageById.get(a.image_id)!
      return { w: image.pixel_width, h: image.pixel_height }
    }
    const bearing = new Set(regionTargets.map((t) => t.annotationId))
    const sizes = new Set([...bearing].map((id) => {
      const s = sizeOf(annotationById.get(id)!)
      return `${s.w}x${s.h}`
    }))
    if (sizes.size > 1) {
      plan.blockers.push({ kind: 'mixedSizeRegion', annotationId: [...bearing][0], detail: `cells use channels of different sizes (${[...sizes].join(', ')})` })
      continue
    }
    // group the region's cells by identical area (all bearing members share one pixel size, so their areas compare directly)
    const groups: Array<{ area: Area; cells: CellTarget[] }> = []
    for (const t of [...regionTargets].sort((a, b) => compareOrder(a.order, b.order))) {
      const group = groups.find((g) => sameArea(g.area, t.area))
      if (group) group.cells.push(t)
      else groups.push({ area: t.area, cells: [t] })
    }
    const touched = groups.length > 1 || members.some((m) => bearing.has(m.id) && !sameArea(areaOfCrop(m.tool, JSON.parse(m.geometry_json) as AnnotationGeometry), groups[0].area))
    if (!touched) continue
    plan.counts.regionsTouched++
    const reference = sizeOf(annotationById.get(regionTargets[0].annotationId)!)
    const geometryFor = (member: AnnotationRow, area: Area): AnnotationGeometry => {
      const exact = geometryForArea(member.tool, area)
      const size = sizeOf(member)
      if (size.w === reference.w && size.h === reference.h) return exact
      // a sibling on a channel of another size follows the region exactly as updateAnnotation propagates an edit (scaled per axis)
      return scaleAnnotationGeometry(member.tool, exact, size.w / reference.w, size.h / reference.h)
    }
    const check = (member: AnnotationRow, geometry: AnnotationGeometry, area: Area, cellIds: string[]): void => {
      const size = sizeOf(member)
      if (size.w !== reference.w || size.h !== reference.h) return // a scaled sibling follows as updateAnnotation scales it; exactness is not claimed for it
      if (!sameArea(areaOfCrop(member.tool, geometry), area)) plan.blockers.push({ kind: 'inexact', annotationId: member.id, detail: `the redrawn crop does not give back the frame of ${cellIds.join(', ') || 'its region'}` })
    }

    // the first group keeps the original region
    const first = groups[0]
    for (const member of members) {
      const geometry = geometryFor(member, first.area)
      const afterJson = JSON.stringify(geometry)
      const cellIds = first.cells.filter((t) => t.annotationId === member.id).map((t) => t.cell.id)
      check(member, geometry, first.area, cellIds)
      if (sameArea(areaOfCrop(member.tool, JSON.parse(member.geometry_json) as AnnotationGeometry), areaOfCrop(member.tool, geometry))) continue
      const followsRegion = !bearing.has(member.id)
      plan.redraws.push({ annotationId: member.id, imageId: member.image_id, name: member.name, beforeGeometryJson: member.geometry_json, afterGeometryJson: afterJson, cellIds, followsRegion })
      if (followsRegion) plan.counts.siblingsFollowing++
      else plan.counts.cropsRedrawn++
    }

    // every other group: a fork of the whole region
    for (const group of groups.slice(1)) {
      let n = 2
      while (members.some((m) => takenNames.get(m.image_id)?.has(forkName(m.name, n)))) n++
      const linkedGroupId = members.length > 1 ? crypto.randomUUID() : null
      for (const member of members) {
        const name = forkName(member.name, n)
        ;(takenNames.get(member.image_id) ?? takenNames.set(member.image_id, new Set()).get(member.image_id)!).add(name)
        const geometry = geometryFor(member, group.area)
        const cellIds = group.cells.filter((t) => t.annotationId === member.id).map((t) => t.cell.id)
        check(member, geometry, group.area, cellIds)
        const newAnnotationId = crypto.randomUUID()
        plan.forks.push({ sourceAnnotationId: member.id, newAnnotationId, imageId: member.image_id, name, geometryJson: JSON.stringify(geometry), linkedGroupId, cellIds })
        plan.counts.forksMade++
        for (const t of group.cells.filter((c) => c.annotationId === member.id)) {
          plan.repoints.push({ cellId: t.cell.id, panelId: t.panelId, kind: 'crop', fromAnnotationId: member.id, toAnnotationId: newAnnotationId })
          crossTargets.set(t.cell.id, newAnnotationId)
          plan.counts.cropCellsRepointed++
        }
      }
    }
  }

  // 3. bound label cells: re-point those whose governing crop cell moved to a fork; an MW ladder with no governing cell on a redrawn crop would change
  const redrawn = new Set(plan.redraws.map((r) => r.annotationId))
  for (const info of panels) {
    for (const row of info.rows) {
      const cells = info.cellsByRow.get(row.id) ?? []
      for (const cell of cells) {
        if (cell.content_type !== 'text' || !isLayoutVisible(cell, info.groupsById)) continue
        const ref = tryParseBoundAnnotationJson(cell.text_value)
        if (!ref) continue
        const labelSide = ref.sideRelativeToImage === 'right' ? (ref.labelSide ?? ref.markSide ?? 'right') : 'left'
        const governing = findGoverningCropCell(cell, cells, ref.annotationId, labelSide)
        const to = governing ? crossTargets.get(governing.id) : undefined
        if (to) {
          plan.repoints.push({ cellId: cell.id, panelId: info.panel.id, kind: 'label', fromAnnotationId: ref.annotationId, toAnnotationId: to })
          plan.counts.labelCellsRepointed++
        } else if (!governing && ref.sideRelativeToImage === 'right' && redrawn.has(ref.annotationId)) {
          plan.blockers.push({ kind: 'unanchoredLabel', cellId: cell.id, panelId: info.panel.id, annotationId: ref.annotationId, detail: 'an MW-marker cell with no adjacent crop cell, on a crop that is redrawn' })
        }
      }
    }
  }

  // 4. legacy originals (RN-9 fix 3)
  if (projectRoot !== null) planLegacyRenames(projectRoot, [...imageById.values()], plan)
  plan.counts.legacyRenames = plan.legacyRenames.length
  plan.counts.legacySkippedWithCompanions = plan.legacySkippedWithCompanions.length
  return plan
}

function planLegacyRenames(projectRoot: string, images: ImageInfo[], plan: CropGeometryUpgradePlan): void {
  let entries: string[]
  try {
    entries = fs.readdirSync(originalsDir(projectRoot))
  } catch {
    return
  }
  const byImage = new Map<string, string[]>()
  for (const name of entries) {
    const versioned = parseVersionedName(name)
    const id = versioned ? versioned.imageId : name.split('.')[0]
    ;(byImage.get(id) ?? byImage.set(id, []).get(id)!).push(name)
  }
  for (const image of images) {
    const own = byImage.get(image.id) ?? []
    if (own.some((name) => parseVersionedName(name)?.imageId === image.id)) continue // already versioned (replaced, or renamed by an earlier run)
    const legacy = own.filter((name) => name.startsWith(`${image.id}.`) && !name.includes('.tmp') && !name.includes('.replace-tmp') && parseVersionedName(name) === null)
    const original = legacy.find((name) => !COMPANION_EXTENSIONS.has(path.extname(name).toLowerCase()))
    if (!original) continue
    if (legacy.some((name) => COMPANION_EXTENSIONS.has(path.extname(name).toLowerCase()))) {
      plan.legacySkippedWithCompanions.push(image.id)
      continue
    }
    const from = path.join(originalsDir(projectRoot), original)
    const to = path.join(originalsDir(projectRoot), versionedOriginalName(image.id, image.content_hash, path.extname(original)))
    const root = renditionsRoot(projectRoot, image.id)
    const versionDir = path.join(root, `r${hash12(image.content_hash)}`)
    let renditionFiles: string[]
    try {
      renditionFiles = fs.readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name)
    } catch {
      renditionFiles = []
    }
    plan.legacyRenames.push({ imageId: image.id, from, to, renditionMoves: renditionFiles.map((name) => ({ from: path.join(root, name), to: path.join(versionDir, name) })) })
  }
}

// --- backup -----------------------------------------------------------------------------------

// Copies project.sqlite beside itself as project.sqlite.pre-v31.bak (the v27 precedent, connection.ts): the write-ahead log is folded in first so the copy is
// complete, and an existing backup is never overwritten (an earlier, interrupted run already kept the pre-upgrade state). Returns the backup's file name, or null
// when the copy failed (apply then refuses - unlike v27, which opened anyway).
export function backupBeforeCropGeometryUpgrade(db: Database.Database, projectRoot: string): string | null {
  const target = `${projectDbPath(projectRoot)}${PRE_V31_BACKUP_SUFFIX}`
  try {
    if (fs.existsSync(target)) return path.basename(target)
    db.pragma('wal_checkpoint(TRUNCATE)')
    fs.copyFileSync(projectDbPath(projectRoot), target)
    return path.basename(target)
  } catch {
    return null
  }
}

// --- apply ------------------------------------------------------------------------------------

export interface ApplyOptions extends PlanOptions {
  // false only for a review package's cache copy (RP-7: the package file is the original). Default true.
  backup?: boolean
  // Prompt 177: run at library open (connection.ts), this is called last INSIDE the one transaction (the undo-history clear and the user_version stamp), so a
  // failure anywhere leaves the library exactly as it was. Given, the transaction runs even when the plan has no work.
  inTransaction?: () => void
}

export type ApplyResult =
  | { ok: true; plan: CropGeometryUpgradePlan; backupFile: string | null; fileMoveErrors: string[] }
  | { ok: false; reason: string; plan: CropGeometryUpgradePlan }

export function planHasWork(plan: CropGeometryUpgradePlan): boolean {
  return plan.redraws.length + plan.forks.length + plan.repoints.length + plan.legacyRenames.length > 0
}

export function applyCropGeometryUpgrade(db: Database.Database, projectRoot: string, options: ApplyOptions = {}): ApplyResult {
  const preview = planCropGeometryUpgrade(db, projectRoot, options)
  if (preview.blockers.length > 0) return { ok: false, reason: `${preview.blockers.length} blocker(s); nothing changed`, plan: preview }
  if (!planHasWork(preview) && !options.inTransaction) return { ok: true, plan: preview, backupFile: null, fileMoveErrors: [] }
  let backupFile: string | null = null
  if (options.backup !== false && planHasWork(preview)) {
    backupFile = backupBeforeCropGeometryUpgrade(db, projectRoot)
    if (backupFile === null) return { ok: false, reason: 'the backup project.sqlite.pre-v31.bak could not be written; nothing changed', plan: preview }
  }

  let plan = preview
  db.transaction(() => {
    plan = planCropGeometryUpgrade(db, projectRoot, options) // re-planned inside the transaction: exactly what is written
    if (plan.blockers.length > 0) throw new Error('blockers appeared between plan and apply')
    const stamp = new Date().toISOString()
    const setGeometry = db.prepare('UPDATE annotations SET geometry_json = ?, last_edited_at = ? WHERE id = ?')
    for (const r of plan.redraws) setGeometry.run(r.afterGeometryJson, stamp, r.annotationId)

    const insert = db.prepare(
      `INSERT INTO annotations (id, image_id, name, entry_name, protein_name, tool, geometry_json, replicate_group_id, is_loading_control, linked_loading_control_id,
         expected_mw_kda, is_locked, notes, linked_group_id, created_at, last_edited_at, is_orphaned)
       SELECT ?, image_id, ?, entry_name, protein_name, tool, ?, replicate_group_id, is_loading_control, linked_loading_control_id,
         expected_mw_kda, is_locked, notes, ?, ?, ?, 0 FROM annotations WHERE id = ?`
    )
    const copyTags = db.prepare('INSERT INTO annotation_tags (annotation_id, tag_id) SELECT ?, tag_id FROM annotation_tags WHERE annotation_id = ?')
    const copyHidden = db.prepare('INSERT INTO annotation_hidden_channels (annotation_id, image_id) SELECT ?, image_id FROM annotation_hidden_channels WHERE annotation_id = ?')
    const copyMarks = db.prepare('INSERT INTO mw_mark_crops (mw_mark_id, annotation_id) SELECT mw_mark_id, ? FROM mw_mark_crops WHERE annotation_id = ?')
    for (const f of plan.forks) {
      insert.run(f.newAnnotationId, f.name, f.geometryJson, f.linkedGroupId, stamp, stamp, f.sourceAnnotationId)
      copyTags.run(f.newAnnotationId, f.sourceAnnotationId)
      copyHidden.run(f.newAnnotationId, f.sourceAnnotationId)
      copyMarks.run(f.newAnnotationId, f.sourceAnnotationId)
    }

    const repointCrop = db.prepare('UPDATE figure_cells SET crop_annotation_id = ? WHERE id = ? AND crop_annotation_id = ?')
    const readText = db.prepare('SELECT text_value FROM figure_cells WHERE id = ?')
    const writeText = db.prepare('UPDATE figure_cells SET text_value = ? WHERE id = ?')
    for (const p of plan.repoints) {
      if (p.kind === 'crop') {
        repointCrop.run(p.toAnnotationId, p.cellId, p.fromAnnotationId)
        continue
      }
      const row = readText.get(p.cellId) as { text_value: string | null } | undefined
      const ref = row ? (JSON.parse(row.text_value ?? 'null') as Record<string, unknown> | null) : null
      if (!ref || ref.annotationId !== p.fromAnnotationId) continue
      writeText.run(JSON.stringify({ ...ref, annotationId: p.toAnnotationId }), p.cellId)
    }
    options.inTransaction?.()
  })()

  // after the commit: the legacy-original renames. Each image: renditions first, the original last, never over an existing file, so a re-run resumes.
  const fileMoveErrors: string[] = []
  for (const r of plan.legacyRenames) {
    try {
      for (const move of r.renditionMoves) {
        if (!fs.existsSync(move.from) || fs.existsSync(move.to)) continue
        fs.mkdirSync(path.dirname(move.to), { recursive: true })
        fs.renameSync(move.from, move.to)
      }
      if (fs.existsSync(r.from) && !fs.existsSync(r.to)) fs.renameSync(r.from, r.to)
    } catch (error) {
      fileMoveErrors.push(`${r.imageId}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return { ok: true, plan, backupFile, fileMoveErrors }
}

// A short printable summary (the dry-run script and the reports use it).
export function describeCropGeometryUpgradePlan(plan: CropGeometryUpgradePlan): string {
  const c = plan.counts
  const blockerCounts = new Map<string, number>()
  for (const b of plan.blockers) blockerCounts.set(b.kind, (blockerCounts.get(b.kind) ?? 0) + 1)
  return [
    `figures ${c.figures} (templates ${c.templates}, archived ${c.archivedFigures}); crop cells ${c.cropCells} (hidden merge members ignored ${c.hiddenMergeCells})`,
    `cells that differ from their crop: ${c.cellsDifferingFromCrop}; locked cells ${c.lockedCells} (from snapshot ${c.lockedCellsFromSnapshot}, snapshot rotated into the current orientation ${c.lockedCellsRotatedSnapshot})`,
    `regions touched ${c.regionsTouched}: crops redrawn ${c.cropsRedrawn}, siblings following their region ${c.siblingsFollowing}, forks made ${c.forksMade}`,
    `cells re-pointed: crop ${c.cropCellsRepointed}, label ${c.labelCellsRepointed}`,
    `legacy originals renamed ${c.legacyRenames}; kept (have .inf / .chan companions) ${c.legacySkippedWithCompanions}`,
    `blockers ${plan.blockers.length}${blockerCounts.size ? ` (${[...blockerCounts].map(([k, n]) => `${k} ${n}`).join(', ')})` : ''}`
  ].join('\n')
}
