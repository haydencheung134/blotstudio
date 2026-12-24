// Prompt 198 (spec Rev 297 TU-7) - the database part of the tutorial's progress snapshot: a few COUNT / single-value reads on the sample library (read only; the
// writes stay in their repositories). The renderer polls it while a step is up and adds its own counters (saves, verifies, ladder tool and pick).
// Prompt 201 (TU-15, TU-16): crops per shape and the newest crop (second blot), quantification regions and Background regions (first blot), chart shapes.
// Prompt 200 (TU-13, TU-14): also the review packages and saved figures in the sample folder (files counted, not read), and the ladder picture's marks and crops.
import fs from 'node:fs'
import path from 'node:path'
import { getProjectDb, isProjectOpen } from '../project/currentProject'
import { cropFrameTiltDeg, SAMPLE_LADDER_FIGURE_TITLE, SAMPLE_LADDER_INDEX, SAMPLE_SHAPES_INDEX } from '../../shared/tutorialSample'
import type { TutorialDbProgress } from '../../shared/libraryTypes'

// the files under `folder` (to `depth` folders down) whose name matches; a missing folder counts as none
function countFiles(folder: string, match: (name: string) => boolean, depth: number): number {
  let n = 0
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(folder, { withFileTypes: true })
  } catch {
    return 0
  }
  for (const entry of entries) {
    if (entry.isFile() && match(entry.name)) n++
    else if (entry.isDirectory() && depth > 0) n += countFiles(path.join(folder, entry.name), match, depth - 1)
  }
  return n
}

export function readTutorialDbProgress(session: { imageIds: readonly string[]; cropId: string; panelId: string }, sampleRoot: string | null): TutorialDbProgress | null {
  if (!isProjectOpen()) return null
  const db = getProjectDb()
  const importedNames = (db.prepare(`SELECT name FROM filesystem_items WHERE type = 'image' AND is_archived = 0`).all() as Array<{ name: string }>).map((row) => row.name)
  const cropCount = (db.prepare('SELECT COUNT(*) AS n FROM annotations WHERE image_id = ?').get(session.imageIds[1] ?? '') as { n: number }).n
  const filledCells = (
    db
      .prepare(`SELECT COUNT(*) AS n FROM figure_cells c JOIN figure_rows r ON r.id = c.row_id WHERE r.panel_id = ? AND c.content_type = 'crop'`)
      .get(session.panelId) as { n: number }
  ).n
  const ladderId = session.imageIds[SAMPLE_LADDER_INDEX] ?? ''
  const ladderMarks = (db.prepare('SELECT COUNT(*) AS n FROM mw_marks WHERE image_id = ? AND value_kda IS NOT NULL').get(ladderId) as { n: number }).n
  const ladderCrops = (db.prepare('SELECT COUNT(*) AS n FROM annotations WHERE image_id = ?').get(ladderId) as { n: number }).n
  const packages = sampleRoot ? countFiles(sampleRoot, (name) => name.toLowerCase().endsWith('.blotreview'), 0) : 0
  const savedFigures = sampleRoot ? countFiles(path.join(sampleRoot, 'Exports'), (name) => name.toLowerCase().endsWith('.png'), 2) : 0
  // Prompt 201 (TU-15, TU-16): crops per shape and the newest crop on the second blot; regions and Background regions on the first; chart shapes in the library
  const cropTools = { lineCrop: 0, twoLineRect: 0, rectangle: 0 }
  for (const row of db.prepare('SELECT tool, COUNT(*) AS n FROM annotations WHERE image_id = ? GROUP BY tool').all(session.imageIds[SAMPLE_SHAPES_INDEX] ?? '') as Array<{ tool: keyof typeof cropTools; n: number }>) {
    if (row.tool in cropTools) cropTools[row.tool] = row.n
  }
  // Prompt 204 (TU-20): the label step's crop is the newest crop on the second blot (the Basics crop; Prompt 225: a 2-Line Area, so any shape)
  const last = db.prepare('SELECT id, geometry_json AS geometry, protein_name AS name, entry_name AS entry FROM annotations WHERE image_id = ? ORDER BY rowid DESC LIMIT 1').get(session.imageIds[1] ?? '') as
    | { id: string; geometry: string; name: string; entry: string }
    | undefined
  // Prompt 216 (SL-4): the Drawing tour's adjust / turn steps work on the newest rectangle of ITS picture (blot H), the label step on blot B's
  const shape = db.prepare("SELECT id, geometry_json AS geometry FROM annotations WHERE image_id = ? AND tool = 'rectangle' ORDER BY rowid DESC LIMIT 1").get(session.imageIds[SAMPLE_SHAPES_INDEX] ?? '') as
    | { id: string; geometry: string }
    | undefined
  const blotA = session.imageIds[0] ?? ''
  const quantRegions = (db.prepare('SELECT COUNT(*) AS n FROM quantification_regions WHERE image_id = ?').get(blotA) as { n: number }).n
  const quantBackgrounds = (db.prepare(`SELECT COUNT(*) AS n FROM quantification_regions WHERE image_id = ? AND role = 'background'`).get(blotA) as { n: number }).n
  // Prompt 220 (spec Rev 301 TU-51, TU-52): the first-lane step counts Rectangle regions; the Invert step reads Quantify's Invert of the first blot; the ladder figure's id
  const quantRectangles = (db.prepare(`SELECT COUNT(*) AS n FROM quantification_regions WHERE image_id = ? AND tool = 'rectangle'`).get(blotA) as { n: number }).n
  const quantInverted = ((db.prepare('SELECT quant_inverted AS q FROM images WHERE id = ?').get(blotA) as { q: number } | undefined)?.q ?? 0) === 1
  const ladderPanelId = (db.prepare('SELECT p.id AS id FROM figure_panels p JOIN filesystem_items f ON f.id = p.id WHERE f.name = ? AND p.is_template = 0 ORDER BY f.rowid LIMIT 1').get(SAMPLE_LADDER_FIGURE_TITLE) as { id: string } | undefined)?.id ?? ''
  const chartShapes = (db.prepare(`SELECT COUNT(*) AS n FROM panel_shapes WHERE shape_type = 'chart'`).get() as { n: number }).n
  // Prompt 227 (spec Rev 302 TU-67): the ladder tour's last step: the crop cells of `Ladder figure` (the drop), and the frame of the first one (the left handle moved up)
  const ladderCells = ladderPanelId === '' ? [] : (db
    .prepare(`SELECT c.crop_frame_json AS frame FROM figure_cells c JOIN figure_rows r ON r.id = c.row_id WHERE r.panel_id = ? AND c.content_type = 'crop' ORDER BY r.row_order, c.column_start`)
    .all(ladderPanelId) as Array<{ frame: string | null }>)
  const ladderFigureFrame = ladderCells[0]?.frame ?? ''
  let ladderFigureTilt = 0
  try {
    if (ladderFigureFrame !== '') ladderFigureTilt = cropFrameTiltDeg(JSON.parse(ladderFigureFrame))
  } catch {
    ladderFigureTilt = 0
  }
  return {
    importedNames,
    cropCount,
    proteinName: last?.name ?? '', // Prompt 211 (TU-33): the label step names the crop the crop step made (the newest rectangle on the second blot)
    entryName: last?.entry ?? '', // Prompt 218 (TU-48): the entry step's crop is the same crop
    filledCells,
    packages,
    savedFigures,
    ladderMarks,
    ladderCrops,
    cropTools,
    lastCropId: last?.id ?? '',
    lastCropGeometry: last?.geometry ?? '',
    lastShapeId: shape?.id ?? '',
    lastShapeGeometry: shape?.geometry ?? '',
    quantRegions,
    quantBackgrounds,
    quantRectangles,
    quantInverted,
    ladderPanelId,
    ladderFigureCrops: ladderCells.length,
    ladderFigureFrame,
    ladderFigureTilt,
    chartShapes
  }
}
