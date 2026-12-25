// Prompt 204 (spec Rev 298 TU-18, TU-20) - the tour's predefined results. A strict step accepts only the presses it names (renderer: tutorialSpotlight.ts); when the
// step is done, its `canonical` result is written here, so the sample holds exactly the planned state the tour (and any tour that follows) expects. Every write
// is idempotent and sets only what its step makes: a planned crop is created, or its geometry set in place (the id stays), and any other crop of that tool on
// the same blot is removed. Each repository write is one undo step (the tutorial sample's own writes, as sampleActions.ts already did).
// `plannedBefore` applies the results of every step before a start point, so a step started alone (by the card's ‹ ›, or the picker) finds the planned state.
import type Database from 'better-sqlite3'
import { createAnnotation, deleteAnnotationSelection, updateAnnotation } from '../db/annotationRepository'
import { createBlankPanel, insertCropIntoCell, clearCellContent, mergeCells, unlockFigurePanel, updateCropFrame } from '../db/figurePanelRepository'
import { createQuantRegion, createQuantRegions, deleteQuantRegions, listQuantRegions, setImageQuantInverted } from '../db/quantificationRepository'
import { deriveInitialFrame, frameLength, type CropFrame } from '../../shared/figureCellFrame'
import { createMwMark, deleteMwMarks, listMwMarks } from '../db/mwMarkRepository'
import type { AnnotationGeometry, AnnotationTool } from '../../shared/annotationTypes'
import type { QuantRegionDraft } from '../../shared/quantificationTypes'
import { SAMPLE_CONTENT_HEIGHT, SAMPLE_CONTENT_WIDTH, SAMPLE_LANES, SAMPLE_MARGIN_X, SAMPLE_MARGIN_Y } from './samplePixels'
import { BACKGROUND_BOX, BAND_SELECT, FOLDER_CROP, LADDER_CROP, LANE_BOX, RECT_ADJUSTED, BASICS_LINE, RECT_SHAPE, RECT_TURNED, TWO_LINE } from './plannedShapes'
import { sampleLaneCentre, SAMPLE_LADDER_FIGURE_ENTRY, SAMPLE_LADDER_FIGURE_TITLE, SAMPLE_LADDER_TILT_DEG, SAMPLE_CROP_PROTEIN, SAMPLE_FOLDER_IMAGE, SAMPLE_FOLDER_PROTEIN, SAMPLE_LADDER_BAND_FRACTIONS, SAMPLE_LADDER_INDEX, SAMPLE_LADDER_KDA, SAMPLE_SHAPES_INDEX } from '../../shared/tutorialSample'
import { TUTORIAL_ENTRY_NAME, tutorialFlowFor, tutorialFlowOpensPackage, type TutorialCanonical } from '../../shared/tutorialSteps'
import type { TutorialEnsureKind, TutorialSession } from '../../shared/libraryTypes'
import { getProjectDb } from '../project/currentProject'

// the tables a planned write can change (the renderer's views refresh these)
export const PLANNED_TABLES = ['annotations', 'quantification_regions', 'mw_marks', 'figure_cells', 'figure_rows', 'figure_panels', 'images'] as const
export type PlannedOutcome = { ok: true; tables: readonly string[] } | { ok: false; reason: string }

// the blot's size and its place in the padded picture (the planned shapes are in plannedShapes.ts)
const W = SAMPLE_CONTENT_WIDTH
const H = SAMPLE_CONTENT_HEIGHT
const OX = SAMPLE_MARGIN_X
const OY = SAMPLE_MARGIN_Y

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

// one crop of `tool` on `imageId` with `geometry`: created when absent; the first one is set in place; the others are removed
function planCrop(db: Database.Database, imageId: string, tool: AnnotationTool, geometry: AnnotationGeometry): void {
  const rows = db.prepare('SELECT id, geometry_json AS geometry FROM annotations WHERE image_id = ? AND tool = ? ORDER BY rowid').all(imageId, tool) as Array<{ id: string; geometry: string }>
  if (rows.length === 0) {
    createAnnotation(db, { imageId, tool, geometry })
    return
  }
  if (!same(JSON.parse(rows[0].geometry), geometry)) updateAnnotation(db, rows[0].id, { geometry })
  const extra = rows.slice(1).map((r) => r.id)
  if (extra.length > 0) deleteAnnotationSelection(db, extra, [])
}

// the blot's only crop is the planned one (the basics crop step: whatever shape the user drew is replaced): the first crop is kept (in place) when it has the planned
// tool, the others are removed
function planOnlyCrop(db: Database.Database, imageId: string, tool: AnnotationTool, geometry: AnnotationGeometry): void {
  const rows = db.prepare('SELECT id, tool, geometry_json AS geometry FROM annotations WHERE image_id = ? ORDER BY rowid').all(imageId) as Array<{ id: string; tool: AnnotationTool; geometry: string }>
  const keep = rows.find((r) => r.tool === tool)
  if (keep && !same(JSON.parse(keep.geometry), geometry)) updateAnnotation(db, keep.id, { geometry })
  if (!keep) createAnnotation(db, { imageId, tool, geometry })
  const extra = rows.filter((r) => r !== keep).map((r) => r.id)
  if (extra.length > 0) deleteAnnotationSelection(db, extra, [])
}

// the signal regions of the first blot are exactly the planned boxes, in order (the background region is planned separately)
function planSignalRegions(db: Database.Database, imageId: string, boxes: readonly AnnotationGeometry[]): void {
  const have = listQuantRegions(db, imageId).filter((r) => r.role === 'signal')
  if (have.length === boxes.length && have.every((r, i) => same(JSON.parse(r.geometry_json), boxes[i]))) return
  if (have.length > 0) deleteQuantRegions(db, have.map((r) => r.id))
  const drafts: QuantRegionDraft[] = boxes.map((geometry) => ({ tool: 'rectangle', geometry }))
  if (drafts.length > 0) createQuantRegions(db, imageId, drafts)
}

function planBackground(db: Database.Database, imageId: string): void {
  const backgrounds = listQuantRegions(db, imageId).filter((r) => r.role === 'background')
  if (backgrounds.length === 1 && same(JSON.parse(backgrounds[0].geometry_json), BACKGROUND_BOX)) return
  if (backgrounds.length > 0) deleteQuantRegions(db, backgrounds.map((r) => r.id))
  createQuantRegion(db, { imageId, role: 'background', tool: 'rectangle', geometry: BACKGROUND_BOX })
}

function planLadderMarks(db: Database.Database, imageId: string): void {
  const marks = listMwMarks(db, imageId)
  const x = OX + sampleLaneCentre(0) * W
  const planned = SAMPLE_LADDER_KDA.map((kda, i) => ({ kda, y: OY + SAMPLE_LADDER_BAND_FRACTIONS[i] * H }))
  const exact = marks.length === planned.length && planned.every((p, i) => marks[i].value_kda === p.kda && Math.abs(marks[i].position_y - p.y) < 0.5 && Math.abs(marks[i].position_x - x) < 0.5)
  if (exact) return
  if (marks.length > 0) deleteMwMarks(db, marks.map((m) => m.id))
  for (const p of planned) createMwMark(db, { imageId, position: { x, y: p.y }, valueKda: p.kda })
}

// Prompt 211 (TU-33): the sample figure's only crop is the sample crop, in the figure's MERGED middle cell (a blank figure starts with its middle row's lane columns merged
// into one cell, so the first crop goes straight in at full width). The cell is found from the figure's data: the primary cell of a merge group, never by screen position.
function planFigureCrop(db: Database.Database, session: TutorialSession): void {
  const cells = db
    .prepare(
      `SELECT c.id AS id, c.content_type AS kind, c.crop_annotation_id AS annotation, c.column_start AS column, c.column_span AS span,
              (SELECT 1 FROM cell_groups g WHERE g.primary_cell_id = c.id) AS merged
       FROM figure_cells c JOIN figure_rows r ON r.id = c.row_id WHERE r.panel_id = ? ORDER BY r.row_order, c.column_start`
    )
    .all(session.panelId) as Array<{ id: string; kind: string; annotation: string | null; column: number; span: number; merged: number | null }>
  const merged = cells.find((c) => c.merged === 1)
  if (!merged) throw new Error('The sample figure has no merged cell for the sample crop')
  const crops = cells.filter((c) => c.kind === 'crop')
  if (crops.length === 1 && crops[0].id === merged.id && crops[0].annotation === session.cropId) return
  if (crops.length > 0) clearCellContent(db, crops.map((c) => c.id))
  const panel = db.prepare('SELECT column_widths_json AS widths, column_spacing AS spacing FROM figure_panels WHERE id = ?').get(session.panelId) as { widths: string; spacing: number }
  const widths = JSON.parse(panel.widths) as number[]
  let width = 0
  for (let column = merged.column; column < merged.column + merged.span; column++) width += widths[column] ?? 0
  insertCropIntoCell(db, merged.id, session.cropId, width + panel.spacing * (merged.span - 1))
}

// Prompt 206 (TU-22): one crop on the folder's picture (its source for the `Go to source` step); made only when the picture has none
function folderCropId(db: Database.Database): { ok: true; id: string } | { ok: false; reason: string } {
  const picture = db.prepare('SELECT id FROM images WHERE original_filename = ?').get(SAMPLE_FOLDER_IMAGE) as { id: string } | undefined
  if (!picture) return { ok: false, reason: 'The sample folder picture is not in the library' }
  const has = db.prepare('SELECT id FROM annotations WHERE image_id = ? AND is_orphaned = 0 ORDER BY rowid LIMIT 1').get(picture.id) as { id: string } | undefined
  if (has) return { ok: true, id: has.id }
  const crop = createAnnotation(db, { imageId: picture.id, tool: 'rectangle', geometry: FOLDER_CROP })
  updateAnnotation(db, crop.id, { proteinName: SAMPLE_FOLDER_PROTEIN })
  return { ok: true, id: crop.id }
}

// Prompt 311 (spec Rev 338 TU-R1, DEFAULT one figure with two panels): the sample figure as the `Review a figure` tour packs it - the sample crop in the merged middle
// row (as the basics make it) and the folder picture's crop in the row below it, whose lane cells are merged into one first. Idempotent.
export function planReviewFigure(db: Database.Database, session: TutorialSession): void {
  planFigureCrop(db, session)
  const second = folderCropId(db)
  if (!second.ok) throw new Error(second.reason)
  const rows = db.prepare('SELECT id, row_order AS rowOrder FROM figure_rows WHERE panel_id = ? ORDER BY row_order').all(session.panelId) as Array<{ id: string; rowOrder: number }>
  const cellsOf = (rowId: string): Array<{ id: string; kind: string; annotation: string | null; column: number; span: number }> =>
    db.prepare('SELECT id, content_type AS kind, crop_annotation_id AS annotation, column_start AS column, column_span AS span FROM figure_cells WHERE row_id = ? ORDER BY column_start').all(rowId) as Array<{ id: string; kind: string; annotation: string | null; column: number; span: number }>
  const mergedRow = rows.findIndex((r) => cellsOf(r.id).some((c) => c.kind === 'crop' && c.annotation === session.cropId))
  const below = rows[mergedRow + 1]
  if (mergedRow < 0 || !below) throw new Error('The sample figure has no row for its second panel')
  const panel = db.prepare('SELECT column_count AS count, column_widths_json AS widths, column_spacing AS spacing FROM figure_panels WHERE id = ?').get(session.panelId) as { count: number; widths: string; spacing: number }
  const lanes = (): Array<{ id: string; kind: string; annotation: string | null; column: number; span: number }> => cellsOf(below.id).filter((c) => c.column >= 1 && c.column <= panel.count - 2)
  if (lanes().some((c) => c.kind === 'crop' && c.annotation === second.id)) return
  if (lanes().length > 1) {
    const merged = mergeCells(db, session.panelId, lanes().map((c) => c.id))
    if (!merged.ok) throw new Error(`The sample figure's second row could not be merged: ${merged.error}`)
  }
  const target = lanes()[0]
  if (!target) throw new Error('The sample figure has no cell for its second panel')
  const widths = JSON.parse(panel.widths) as number[]
  let width = 0
  for (let column = target.column; column < target.column + target.span; column++) width += widths[column] ?? 0
  insertCropIntoCell(db, target.id, second.id, width + panel.spacing * (target.span - 1))
}

// Prompt 211 (TU-33): the crop the label step names is the one the crop step made: the newest rectangle on the second blot (made first when there is none yet)
function labelCropId(db: Database.Database, blotB: string): string {
  // Prompt 225 (TU-63): the basics crop is a 2-Line Area now; the newest crop of any shape on the second blot is the one the entry and label steps name
  const find = (): { id: string } | undefined => db.prepare('SELECT id FROM annotations WHERE image_id = ? ORDER BY rowid DESC LIMIT 1').get(blotB) as { id: string } | undefined
  let crop = find()
  if (!crop) {
    planOnlyCrop(db, blotB, 'twoLineRect', BASICS_LINE)
    crop = find()
  }
  if (!crop) throw new Error('The sample blot has no crop to label')
  return crop.id
}

// Prompt 220 (spec Rev 301 TU-52): the ladder tour's own figure (`Ladder figure`, three lane columns: the planned crop spans lanes 2 to 4). Made once, by the showcase step's
// preparation; its cells are found from the figure's data (the merged middle cell, as the sample figure's), never by screen position.
const LADDER_FIGURE_LANES = 3
function findLadderFigure(db: Database.Database): string | null {
  const row = db
    .prepare('SELECT p.id AS id FROM figure_panels p JOIN filesystem_items f ON f.id = p.id WHERE f.name = ? AND p.is_template = 0 ORDER BY f.rowid LIMIT 1')
    .get(SAMPLE_LADDER_FIGURE_TITLE) as { id: string } | undefined
  return row?.id ?? null
}
function ensureLadderFigure(db: Database.Database): string {
  const found = findLadderFigure(db)
  if (found) {
    const locked = db.prepare('SELECT locked_at FROM figure_panels WHERE id = ?').get(found) as { locked_at: string | null } | undefined
    if (locked?.locked_at) unlockFigurePanel(db, found) // a review package made after an earlier ladder tour locked it
    return found
  }
  return createBlankPanel(db, { parentId: null, title: SAMPLE_LADDER_FIGURE_TITLE, numLanes: LADDER_FIGURE_LANES, notes: '', tagNames: [] }).id
}
interface LadderFigureCell {
  id: string
  kind: string
  annotation: string | null
  column: number
  span: number
  merged: number | null
}
function ladderFigureCells(db: Database.Database, panelId: string): LadderFigureCell[] {
  return db
    .prepare(
      `SELECT c.id AS id, c.content_type AS kind, c.crop_annotation_id AS annotation, c.column_start AS column, c.column_span AS span,
              (SELECT 1 FROM cell_groups g WHERE g.primary_cell_id = c.id) AS merged
       FROM figure_cells c JOIN figure_rows r ON r.id = c.row_id WHERE r.panel_id = ? ORDER BY r.row_order, c.column_start`
    )
    .all(panelId) as LadderFigureCell[]
}
// the ladder picture's planned crop (made when it is missing)
function ladderCropId(db: Database.Database, ladder: string): string {
  const find = (): { id: string } | undefined => db.prepare("SELECT id FROM annotations WHERE image_id = ? AND tool = 'rectangle' ORDER BY rowid LIMIT 1").get(ladder) as { id: string } | undefined
  if (!find()) planOnlyCrop(db, ladder, 'rectangle', LADDER_CROP)
  const crop = find()
  if (!crop) throw new Error('The ladder picture has no crop')
  return crop.id
}
// the last step's starting state: the ladder's seven marks, the planned crop (its geometry set back) named `Actin` / `Experiment 1` (Prompt 227, TU-67: the user types nothing)
// and an empty Ladder figure (what an earlier entry of the step dropped in is taken out again)
function prepareLadderFigure(db: Database.Database, session: TutorialSession): void {
  const ladder = session.imageIds[SAMPLE_LADDER_INDEX]
  if (!ladder) throw new Error('The sample has no ladder picture')
  planLadderMarks(db, ladder)
  const panelId = ensureLadderFigure(db)
  const filled = ladderFigureCells(db, panelId).filter((c) => c.kind !== 'empty')
  if (filled.length > 0) clearCellContent(db, filled.map((c) => c.id))
  planOnlyCrop(db, ladder, 'rectangle', LADDER_CROP)
  const cropId = ladderCropId(db, ladder)
  const names = db.prepare('SELECT protein_name AS protein, entry_name AS entry FROM annotations WHERE id = ?').get(cropId) as { protein: string; entry: string }
  if (names.protein !== SAMPLE_CROP_PROTEIN || names.entry !== SAMPLE_LADDER_FIGURE_ENTRY) updateAnnotation(db, cropId, { proteinName: SAMPLE_CROP_PROTEIN, entryName: SAMPLE_LADDER_FIGURE_ENTRY })
}
// the ladder crop in the Ladder figure's merged cell, level (its first frame); the insertion itself writes the MW labels into the empty cell on its left (and the protein text on
// its right). Prompt 227 (TU-67): the user's own drop comes first; a crop dropped into another cell is moved to the merged one (the planned cell)
function planLadderFigure(db: Database.Database, session: TutorialSession): void {
  const ladder = session.imageIds[SAMPLE_LADDER_INDEX]
  if (!ladder) throw new Error('The sample has no ladder picture')
  const panelId = ensureLadderFigure(db)
  const cropId = ladderCropId(db, ladder)
  const cells = ladderFigureCells(db, panelId)
  const merged = cells.find((c) => c.merged === 1)
  if (!merged) throw new Error('The ladder figure has no merged cell')
  const crops = cells.filter((c) => c.kind === 'crop')
  if (crops.length === 1 && crops[0].id === merged.id && merged.annotation === cropId) {
    const level = JSON.stringify(deriveInitialFrame('rectangle', LADDER_CROP))
    const now = (db.prepare('SELECT crop_frame_json AS frame FROM figure_cells WHERE id = ?').get(merged.id) as { frame: string | null }).frame
    if (now !== null && !same(JSON.parse(now), JSON.parse(level))) updateCropFrame(db, merged.id, level)
    return
  }
  const filled = cells.filter((c) => c.kind !== 'empty')
  if (filled.length > 0) clearCellContent(db, filled.map((c) => c.id))
  const panel = db.prepare('SELECT column_widths_json AS widths, column_spacing AS spacing FROM figure_panels WHERE id = ?').get(panelId) as { widths: string; spacing: number }
  const widths = JSON.parse(panel.widths) as number[]
  let width = 0
  for (let column = merged.column; column < merged.column + merged.span; column++) width += widths[column] ?? 0
  insertCropIntoCell(db, merged.id, cropId, width + panel.spacing * (merged.span - 1))
}
// Prompt 227 (spec Rev 302 TU-67, L-4): the cell's LEFT alignment handle moved straight UP by tan(SAMPLE_LADDER_TILT_DEG) of the cell's width, as the figure's own handle drag
// computes it (FigureGridCanvas computeAlignmentPreviewFrame, spec 10.5): the right edge's middle stays (the pivot), the window turns clockwise by the angle and its length becomes
// length x cos(angle) (the pointer is 1 / cos(angle) as far from the pivot). The write is the figure's own (updateCropFrame), so the MW labels beside the cell follow it.
export function ladderFigureHandleFrame(start: CropFrame): CropFrame {
  const a = (SAMPLE_LADDER_TILT_DEG * Math.PI) / 180
  const pivot = start.rightEdgeCenter
  const length = frameLength(start) * Math.cos(a)
  const angle = Math.atan2(start.leftEdgeCenter.y - pivot.y, start.leftEdgeCenter.x - pivot.x) - a
  return { leftEdgeCenter: { x: pivot.x + length * Math.cos(angle), y: pivot.y + length * Math.sin(angle) }, rightEdgeCenter: pivot }
}
function planLadderFigureHandle(db: Database.Database, session: TutorialSession): void {
  planLadderFigure(db, session)
  const panelId = ensureLadderFigure(db)
  const merged = ladderFigureCells(db, panelId).find((c) => c.merged === 1 && c.kind === 'crop')
  if (!merged) throw new Error('The ladder figure has no crop cell')
  updateCropFrame(db, merged.id, JSON.stringify(ladderFigureHandleFrame(deriveInitialFrame('rectangle', LADDER_CROP))))
}

// the planned result of one canonical kind (its writes), inside the tutorial sample only
function applyKind(db: Database.Database, kind: TutorialCanonical, session: TutorialSession): void {
  const blotA = session.imageIds[0]
  const blotB = session.imageIds[1]
  const ladder = session.imageIds[SAMPLE_LADDER_INDEX]
  const shapes = session.imageIds[SAMPLE_SHAPES_INDEX] // Prompt 216 (SL-4): the Drawing tour's picture
  if (!blotA || !blotB || !ladder || !shapes) throw new Error('The sample has no picture')
  switch (kind) {
    case 'basicsCrop':
      planOnlyCrop(db, blotB, 'twoLineRect', BASICS_LINE) // Prompt 225 (TU-63): whatever the user drew is replaced by the planned 2-Line Area through the band centres
      return
    case 'basicsEntry': {
      // Prompt 218 (TU-48): the entry step's planned result. Prompt 225 (TU-63, B-2): any name is accepted, so the name the user typed stays; `Experiment 1` only when there is none
      const id = labelCropId(db, blotB)
      const typed = (db.prepare('SELECT entry_name AS name FROM annotations WHERE id = ?').get(id) as { name: string }).name
      if (typed.trim() === '') updateAnnotation(db, id, { entryName: TUTORIAL_ENTRY_NAME })
      return
    }
    case 'basicsLabel':
      updateAnnotation(db, labelCropId(db, blotB), { proteinName: SAMPLE_CROP_PROTEIN })
      return
    case 'basicsFigure':
      planFigureCrop(db, session)
      return
    case 'drawTwoLine':
      planCrop(db, shapes, 'twoLineRect', TWO_LINE)
      return
    case 'drawBandSelect':
      planCrop(db, shapes, 'lineCrop', BAND_SELECT)
      return
    case 'drawRectangle':
      planCrop(db, shapes, 'rectangle', RECT_SHAPE)
      return
    case 'drawAdjust':
      planCrop(db, shapes, 'rectangle', RECT_ADJUSTED)
      return
    case 'drawTurn':
      planCrop(db, shapes, 'rectangle', RECT_TURNED)
      return
    case 'quantFirst':
      planSignalRegions(db, blotA, [LANE_BOX(0)])
      return
    case 'quantTwo':
      planSignalRegions(db, blotA, [LANE_BOX(0), LANE_BOX(1)]) // Prompt 226 (TU-66): the first copy step's result (lane 1 and its copy in lane 2)
      return
    case 'quantLanes':
      planSignalRegions(db, blotA, Array.from({ length: SAMPLE_LANES }, (_, lane) => LANE_BOX(lane)))
      return
    case 'quantBackground':
      planBackground(db, blotA)
      return
    case 'ladderMarks':
      planLadderMarks(db, ladder)
      return
    case 'ladderCrop':
      planOnlyCrop(db, ladder, 'rectangle', LADDER_CROP)
      return
    case 'quantInvert':
      setImageQuantInverted(db, blotA, true) // Prompt 220 (TU-51): a no-op when it is on already
      return
    case 'ladderFigure':
      planLadderFigure(db, session)
      return
    case 'ladderFigureHandle':
      planLadderFigureHandle(db, session)
      return
    default:
      kind satisfies never
  }
}

// the tables a canonical kind may change
function tablesFor(kind: TutorialCanonical): readonly string[] {
  if (kind === 'quantInvert') return ['images', 'quantification_regions']
  if (kind === 'ladderFigure' || kind === 'ladderFigureHandle') return ['figure_cells', 'figure_rows', 'figure_panels', 'annotations']
  if (kind.startsWith('basicsFigure')) return ['figure_cells', 'figure_rows', 'figure_panels', 'images']
  if (kind.startsWith('quant')) return ['quantification_regions']
  if (kind.startsWith('ladder') && kind !== 'ladderCrop') return ['mw_marks']
  return ['annotations']
}

// Writes the result of ONE step (after it is done). Refused outside a tutorial sample; the canonical kind must be the step's own.
export function applyCanonicalStep(session: TutorialSession, flowId: string, index: number): PlannedOutcome {
  const flow = tutorialFlowFor(flowId)
  const kind = flow.steps[index]?.canonical
  if (!kind) return { ok: true, tables: [] }
  const db = getProjectDb()
  applyKind(db, kind, session)
  return { ok: true, tables: tablesFor(kind) }
}

// Prompt 217 (spec Rev 301 TU-42): what ONE canonical kind's step made is removed again (entering an earlier step takes the sample back to that step's start:
// the crops, regions, marks, names and cells the later steps made go). Each kind removes only what its step makes, through the repositories.
function unplanKind(db: Database.Database, kind: TutorialCanonical, session: TutorialSession): void {
  const blotA = session.imageIds[0]
  const blotB = session.imageIds[1]
  const ladder = session.imageIds[SAMPLE_LADDER_INDEX]
  const shapes = session.imageIds[SAMPLE_SHAPES_INDEX]
  const cropsOf = (imageId: string | undefined, tool?: AnnotationTool): string[] => {
    if (!imageId) return []
    const rows = (tool
      ? db.prepare('SELECT id FROM annotations WHERE image_id = ? AND tool = ?').all(imageId, tool)
      : db.prepare('SELECT id FROM annotations WHERE image_id = ?').all(imageId)) as Array<{ id: string }>
    return rows.map((r) => r.id)
  }
  const removeCrops = (ids: string[]): void => {
    if (ids.length > 0) deleteAnnotationSelection(db, ids, [])
  }
  switch (kind) {
    case 'basicsCrop':
      removeCrops(cropsOf(blotB)) // the crop step is the first to draw on the second blot
      return
    case 'basicsEntry': {
      if (!blotB) return
      const named = db.prepare("SELECT id FROM annotations WHERE image_id = ? AND entry_name <> ''").all(blotB) as Array<{ id: string }>
      for (const r of named) updateAnnotation(db, r.id, { entryName: '' })
      return
    }
    case 'basicsLabel': {
      if (!blotB) return
      const named = db.prepare("SELECT id FROM annotations WHERE image_id = ? AND protein_name <> ''").all(blotB) as Array<{ id: string }>
      for (const r of named) updateAnnotation(db, r.id, { proteinName: '' })
      return
    }
    case 'basicsFigure': {
      const cells = db
        .prepare("SELECT c.id AS id FROM figure_cells c JOIN figure_rows r ON r.id = c.row_id WHERE r.panel_id = ? AND c.content_type = 'crop'")
        .all(session.panelId) as Array<{ id: string }>
      if (cells.length > 0) clearCellContent(db, cells.map((c) => c.id))
      return
    }
    case 'drawTwoLine':
      removeCrops(cropsOf(shapes, 'twoLineRect'))
      return
    case 'drawBandSelect':
      removeCrops(cropsOf(shapes, 'lineCrop'))
      return
    case 'drawRectangle':
      removeCrops(cropsOf(shapes, 'rectangle'))
      return
    case 'drawAdjust':
    case 'drawTurn':
      return // a geometry change of the Rectangle step's crop: the planned state before the step sets it back
    case 'quantFirst':
    case 'quantTwo':
    case 'quantLanes': {
      if (!blotA) return
      const signal = listQuantRegions(db, blotA).filter((r) => r.role === 'signal')
      if (signal.length > 0) deleteQuantRegions(db, signal.map((r) => r.id))
      return
    }
    case 'quantBackground': {
      if (!blotA) return
      const background = listQuantRegions(db, blotA).filter((r) => r.role === 'background')
      if (background.length > 0) deleteQuantRegions(db, background.map((r) => r.id))
      return
    }
    case 'ladderMarks': {
      if (!ladder) return
      const marks = listMwMarks(db, ladder)
      if (marks.length > 0) deleteMwMarks(db, marks.map((m) => m.id))
      return
    }
    case 'ladderCrop':
      return // made before the ladder tour's first step: never a later step's result
    case 'quantInvert':
      if (blotA) setImageQuantInverted(db, blotA, false) // Prompt 220 (TU-51): entering the Invert step (or an earlier one) starts with Invert off
      return
    case 'ladderFigure':
      return // the fill state of the last step (its own preparation empties the figure)
    case 'ladderFigureHandle': {
      // Prompt 227 (TU-67, P-7): entering an earlier step takes the crop out of `Ladder figure` again; the figure itself stays in the sample
      const panelId = findLadderFigure(db)
      if (!panelId) return
      const filled = ladderFigureCells(db, panelId).filter((c) => c.kind !== 'empty')
      if (filled.length > 0) clearCellContent(db, filled.map((c) => c.id))
      return
    }
    default:
      kind satisfies never
  }
}

// Writes the planned results of every step BEFORE `index` in the flow (a step started alone gets the state the tour would have made). Idempotent.
// Prompt 217 (spec Rev 301 TU-42): first, what the step at `index` and every later step make is removed (going back a step takes away what was drawn after it),
// so the sample holds exactly the planned state of the step's start, whatever route entered it.
export function applyPlannedBefore(session: TutorialSession, flowId: string, index: number): PlannedOutcome {
  const flow = tutorialFlowFor(flowId)
  // Prompt 311 (TU-R1): the review tour runs in the view-only sample package: it has no planned states, and nothing may be written there
  if (tutorialFlowOpensPackage(flow.id)) return { ok: true, tables: [] }
  const db = getProjectDb()
  const tables = new Set<string>()
  // a review package locks the sample figure (LK-3), and a locked figure's crops and cells cannot be removed: before the package step of the tour (or in another
  // tour, entered through a link or the picker on the same sample) the planned state has the figure unlocked
  if (!flow.steps.slice(0, Math.max(0, index)).some((s) => s.done?.kind === 'packageFile')) {
    const locked = db.prepare('SELECT locked_at FROM figure_panels WHERE id = ?').get(session.panelId) as { locked_at: string | null } | undefined
    if (locked?.locked_at) {
      unlockFigurePanel(db, session.panelId)
      tables.add('figure_panels')
    }
  }
  for (const step of flow.steps.slice(Math.max(0, index)).reverse()) {
    if (!step.canonical) continue
    unplanKind(db, step.canonical, session)
    for (const t of tablesFor(step.canonical)) tables.add(t)
  }
  for (const step of flow.steps.slice(0, Math.max(0, index))) {
    if (!step.canonical) continue
    applyKind(db, step.canonical, session)
    for (const t of tablesFor(step.canonical)) tables.add(t)
  }
  return { ok: true, tables: [...tables] }
}

// Prompt 217 (spec Rev 301 TU-47): a showcase checkpoint of a card-only step's demo: the planned state `kind` is applied (as a canonical result would be). Refused
// for a step that is not card-only (only a card-only step may change the sample during its demo).
export function applyShowcase(session: TutorialSession, flowId: string, index: number, kind: TutorialCanonical): PlannedOutcome {
  const step = tutorialFlowFor(flowId).steps[index]
  if (!step || step.cardOnly !== true) return { ok: false, reason: 'Only a card-only step may show a planned result' }
  applyKind(getProjectDb(), kind, session)
  return { ok: true, tables: tablesFor(kind) }
}

// the planned state of a whole tour is never needed by the renderer, but the ensure kinds (tutorial:ensure) use the same writes for the sample figure, the
// second blot's shapes, the first blot's regions and the ladder's marks
export function ensurePlanned(session: TutorialSession, kind: TutorialEnsureKind): PlannedOutcome {
  const db = getProjectDb()
  switch (kind) {
    case 'figureCrop':
      applyKind(db, 'basicsFigure', session)
      return { ok: true, tables: tablesFor('basicsFigure') }
    case 'labelCrop': {
      // Prompt 211 (TU-33): the label step starts on a crop with NO name (also when the step is entered again after it was done)
      const blotB = session.imageIds[1]
      if (!blotB) return { ok: false, reason: 'The sample has no picture' }
      const id = labelCropId(db, blotB)
      const named = db.prepare('SELECT protein_name AS name FROM annotations WHERE id = ?').get(id) as { name: string }
      if (named.name !== '') updateAnnotation(db, id, { proteinName: '' })
      return { ok: true, tables: ['annotations'] }
    }
    case 'drawnCrop': {
      // Prompt 218 (TU-49, C-38, the 212 question): a crop of each shape exists, but an existing one is NOT set back to its first planned box: the adjust and turn steps start
      // from the state the steps before them made (the Turn step starts from the ADJUSTED box; planned-before already applied the earlier steps in order)
      const shapes = session.imageIds[SAMPLE_SHAPES_INDEX]
      if (!shapes) return { ok: false, reason: 'The sample has no picture' }
      const have = new Set((db.prepare('SELECT DISTINCT tool FROM annotations WHERE image_id = ?').all(shapes) as Array<{ tool: string }>).map((r) => r.tool))
      if (!have.has('twoLineRect')) applyKind(db, 'drawTwoLine', session)
      if (!have.has('lineCrop')) applyKind(db, 'drawBandSelect', session)
      if (!have.has('rectangle')) applyKind(db, 'drawRectangle', session)
      return { ok: true, tables: ['annotations'] }
    }
    case 'quantRegion':
      applyKind(db, 'quantFirst', session)
      return { ok: true, tables: ['quantification_regions'] }
    case 'quantTwo':
      applyKind(db, 'quantTwo', session)
      return { ok: true, tables: ['quantification_regions'] }
    case 'quantLanes':
      applyKind(db, 'quantLanes', session)
      return { ok: true, tables: ['quantification_regions'] }
    case 'quantNumbers':
      applyKind(db, 'quantLanes', session)
      applyKind(db, 'quantBackground', session)
      return { ok: true, tables: ['quantification_regions'] }
    case 'ladderMarks':
      applyKind(db, 'ladderMarks', session)
      return { ok: true, tables: ['mw_marks'] }
    case 'ladderFigure':
      // Prompt 220 (TU-52): the figure step starts with the marks, the planned crop (Prompt 227: named) and an empty Ladder figure
      prepareLadderFigure(db, session)
      return { ok: true, tables: ['mw_marks', 'annotations', 'figure_cells', 'figure_rows', 'figure_panels'] }
    case 'ladderFigureCell':
      // Prompt 227 (TU-67): the step's first part is done (the crop was dropped): the crop is in the planned (merged) cell, level, before the handle part
      applyKind(db, 'ladderFigure', session)
      return { ok: true, tables: tablesFor('ladderFigure') }
    case 'ladderCrop':
      // Prompt 212 (TU-35): the ladder tour starts with its planned crop over lanes 2 to 4 already drawn (made before its first step)
      applyKind(db, 'ladderCrop', session)
      return { ok: true, tables: ['annotations'] }
    case 'quantNone': {
      // Prompt 212 (TU-37): `Draw the first lane` starts with no regions on the first blot (also when it is entered again after later steps filled it)
      const blotA = session.imageIds[0]
      if (!blotA) return { ok: false, reason: 'The sample has no picture' }
      const regions = listQuantRegions(db, blotA)
      if (regions.length > 0) deleteQuantRegions(db, regions.map((r) => r.id))
      return { ok: true, tables: ['quantification_regions'] }
    }
    case 'ladderNoMarks': {
      // Prompt 212 (TU-35): the mark step starts with no marks on the ladder picture (also when it is entered again after it was done)
      const ladder = session.imageIds[SAMPLE_LADDER_INDEX]
      if (!ladder) return { ok: false, reason: 'The sample has no picture' }
      const marks = listMwMarks(db, ladder)
      if (marks.length > 0) deleteMwMarks(db, marks.map((m) => m.id))
      return { ok: true, tables: ['mw_marks'] }
    }
    case 'sourceCrop': {
      const made = folderCropId(db)
      return made.ok ? { ok: true, tables: ['annotations'] } : made
    }
    case 'reviewFigure':
      planReviewFigure(db, session)
      return { ok: true, tables: ['annotations', 'figure_cells', 'figure_rows', 'figure_panels', 'cell_groups'] }
    default:
      kind satisfies never
      return { ok: false, reason: 'Unknown sample preparation' }
  }
}

