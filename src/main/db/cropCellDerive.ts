// Prompt 230 - the READ side of "a figure crop cell IS its crop" (Prompt 177, CG-1 / CG-7), moved here unchanged from cropCellModel.ts (deriveCropCell, deriveCropCells,
// cropIsFigureGeometry) and cropGeometryUpgrade.ts (SAME_AREA_EPS, Area, sameArea, areaOfCrop), so a reader that must never reach the write path (the read-only AI
// assistant server, spec 10D AI-14) can show a figure exactly as the app does. Both old modules re-export these names: every caller is unchanged.
// This module reads only (one pragma read, one SELECT) and imports only pure shared code.
import type Database from 'better-sqlite3'
import { deriveInitialFrame, derivePerpExtent, frameLength, type CropFrame } from '../../shared/figureCellFrame'
import { columnGapsFor, widthForCell } from '../../shared/figureLayout'
import type { AnnotationGeometry, AnnotationRow, AnnotationTool, Point } from '../../shared/annotationTypes'
import type { FigureCellRow, FigurePanelRow } from '../../shared/figurePanelTypes'

// Two rectangles closer than this (source pixels, on every point and on the thickness) are the same area. Frames come from JSON numbers, so identical frames
// compare exactly; the tolerance only absorbs the cos / sin round trip of a rectangle crop's rotationDeg (about 1e-13 px) so a re-run plans nothing.
export const SAME_AREA_EPS = 1e-6

export interface Area {
  frame: CropFrame
  thickness: number
}

export function sameArea(a: Area, b: Area): boolean {
  const close = (p: Point, q: Point): boolean => Math.abs(p.x - q.x) <= SAME_AREA_EPS && Math.abs(p.y - q.y) <= SAME_AREA_EPS
  return close(a.frame.leftEdgeCenter, b.frame.leftEdgeCenter) && close(a.frame.rightEdgeCenter, b.frame.rightEdgeCenter) && Math.abs(a.thickness - b.thickness) <= SAME_AREA_EPS
}

export function areaOfCrop(tool: AnnotationTool, geometry: AnnotationGeometry): Area {
  return { frame: deriveInitialFrame(tool, geometry), thickness: derivePerpExtent(tool, geometry) }
}

export const CROP_IS_FIGURE_SCHEMA_VERSION = 31

// True once the library has had the crop = figure upgrade (CG-6). Below it, every crop cell keeps its own independent frame (the v30 model).
export function cropIsFigureGeometry(db: Database.Database): boolean {
  return (db.pragma('user_version', { simple: true }) as number) >= CROP_IS_FIGURE_SCHEMA_VERSION
}

interface DerivedCropCell {
  crop_frame_json: string
  frame_height_px: number
  crop_aspect: number
}

function parseFrame(json: string | null): CropFrame | null {
  if (json === null) return null
  try {
    return JSON.parse(json) as CropFrame
  } catch {
    return null
  }
}

// One crop cell, `cellWidthPx` wide, shown from its crop. Null when the crop is missing or degenerate (the cell then draws from its stored copy, as before).
export function deriveCropCell(
  cell: Pick<FigureCellRow, 'crop_frame_json' | 'frame_height_px'>,
  annotation: Pick<AnnotationRow, 'tool' | 'geometry_json'> | undefined,
  cellWidthPx: number
): DerivedCropCell | null {
  if (!annotation || !(cellWidthPx > 0)) return null
  let geometry: AnnotationGeometry
  try {
    geometry = JSON.parse(annotation.geometry_json) as AnnotationGeometry
  } catch {
    return null
  }
  const area = areaOfCrop(annotation.tool, geometry)
  const length = frameLength(area.frame)
  if (!(length > 0) || !(area.thickness > 0)) return null
  const aspect = area.thickness / length
  const height = cellWidthPx * aspect
  // The stored copy, when it already shows this area (the state right after the upgrade, or right after a handle drag), is kept verbatim.
  const stored = parseFrame(cell.crop_frame_json)
  if (stored && cell.frame_height_px !== null && cell.frame_height_px > 0) {
    const storedArea = { frame: stored, thickness: (cell.frame_height_px * frameLength(stored)) / cellWidthPx }
    if (sameArea(storedArea, area) && Math.abs(cell.frame_height_px - height) <= SAME_AREA_EPS) {
      return { crop_frame_json: cell.crop_frame_json!, frame_height_px: cell.frame_height_px, crop_aspect: aspect }
    }
  }
  return { crop_frame_json: JSON.stringify(area.frame), frame_height_px: height, crop_aspect: aspect }
}

// The read side for a whole figure. A locked figure is returned as stored (it draws its lock snapshot; Prompt 178), as is every figure of a v30 library.
export function deriveCropCells(db: Database.Database, panel: FigurePanelRow, cells: FigureCellRow[]): FigureCellRow[] {
  if (panel.locked_at !== null || !cropIsFigureGeometry(db)) return cells
  const columnWidths = JSON.parse(panel.column_widths_json) as number[]
  const readAnnotation = db.prepare('SELECT tool, geometry_json FROM annotations WHERE id = ?')
  return cells.map((cell) => {
    if (cell.content_type !== 'crop' || cell.crop_annotation_id === null || cell.crop_frame_json === null || cell.frame_height_px === null) return cell
    const annotation = readAnnotation.get(cell.crop_annotation_id) as Pick<AnnotationRow, 'tool' | 'geometry_json'> | undefined
    const derived = deriveCropCell(cell, annotation, widthForCell(cell, columnWidths, columnGapsFor(panel)))
    return derived ? { ...cell, ...derived } : cell
  })
}
