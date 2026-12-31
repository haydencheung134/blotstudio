// Prompt 264 (spec Rev 323 KD-1, KD-2) - `estimate_kda` (a text tool) and the kDa estimates other results add where they give heights. Read-only SELECTs of the
// stored MW marks of a crop (or of a figure panel's crop, through the panel's frame); the arithmetic is kdaEstimate.ts. Nothing is measured or stored.
import type Database from 'better-sqlite3'
import { GROUP_UNIT_SQL, GROUP_VALUE_SQL } from '../db/mwGroupValueSql'
import { formatMwValue, type MwUnit } from '../../shared/mwUnits'
import { polygonCornersFor } from '../../shared/cropGeometry'
import type { AnnotationGeometry, AnnotationTool, Point } from '../../shared/annotationTypes'
import { estimateKdaAt, KDA_METHOD, KDA_OUTSIDE_FLAG, kdaLadder, kdaMethod, roundKda, type KdaLadder, type KdaLadderResult } from './kdaEstimate'
import { findPanelCell, panelFractions, panelGeometry, panelRefOf, readFigureModel, type PanelGeometry } from './figureLayoutTool'
import { LibraryIndex } from './libraryIndex'
import { badArgs, notFound, optionalString, type Args, type Body, type ToolDefinition } from './args'
import { describeTool, userText } from './result'
import { Refusal } from './messages'
import type { OpenLibrary } from './gate'

export const KDA_MAX_HEIGHTS = 50

export const KDA_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: 'estimate_kda',
    description: describeTool(
      `BlotStudio (read only): the estimated size (kDa for a protein ladder, kb or bp for DNA, nt for RNA: the unit of the crop's MW marks, given as unit; with unit kb every number is in bp, so 1500 is 1.5 kb) at one or more heights of a crop, from the crop's stored MW marks (arithmetic only: nothing is measured or stored). Give cropId, or figureId and panel (a panelRef such as "R2C3" or a crop id, from get_figure_layout) for a blot panel as the figure shows it. Give the heights as heightsPx (crop pixels from the crop's top edge: the cropSize of view_crop, or for a panel the source pixels down the panel, frameOnSource.thicknessPx of get_figure_layout) or as heightFractions (0 = top edge, 1 = bottom edge); at most ${KDA_MAX_HEIGHTS}. Each estimate gives the size as a number in that unit (estimatedKda; the field keeps this name for every unit, so read it with unit) and as text with its unit (estimatedSize), the two marks it lies between (size and height) and the method: ${KDA_METHOD} (bp or nt in place of kDa). A height outside the marks is flagged "${KDA_OUTSIDE_FLAG}". Marks with the same value (two ladders) are averaged. Needs two marks with values in one unit; marks whose size does not fall from top to bottom give no number.`
    ),
    inputSchema: {
      type: 'object',
      properties: {
        cropId: { type: 'string', description: 'id of a crop from an earlier result' },
        figureId: { type: 'string', description: 'id of a figure (with panel)' },
        panel: { type: 'string', description: 'a panelRef such as "R2C3" or a crop id, from get_figure_layout (with figureId)' },
        heightsPx: { type: 'array', items: { type: 'number' }, description: 'heights in crop pixels from the top edge' },
        heightFractions: { type: 'array', items: { type: 'number' }, description: 'heights as fractions of the crop height (0 top, 1 bottom)' }
      },
      additionalProperties: false
    }
  }
]

// ---------------------------------------------------------------- the marks of a crop, as heights down it
export interface CropKdaFacts {
  heightPx: number // the crop's height in its own (source) pixels
  marks: Array<{ markId: string; kda: number | null; unit: MwUnit; heightPx: number }>
  ladder: KdaLadderResult
}

function marksOf(db: Database.Database, cropId: string): Array<{ id: string; x: number; y: number; kda: number | null; unit: MwUnit }> {
  return db
    .prepare(`SELECT m.id, m.position_x AS x, m.position_y AS y, ${GROUP_VALUE_SQL} AS kda, ${GROUP_UNIT_SQL} AS unit FROM mw_mark_crops mc JOIN mw_marks m ON m.id = mc.mw_mark_id WHERE mc.annotation_id = ?`)
    .all(cropId) as Array<{ id: string; x: number; y: number; kda: number | null; unit: MwUnit }>
}

function factsFrom(marks: CropKdaFacts['marks'], heightPx: number): CropKdaFacts {
  const sorted = [...marks].sort((a, b) => a.heightPx - b.heightPx)
  return { heightPx, marks: sorted, ladder: kdaLadder(sorted.map((m) => ({ kda: m.kda, unit: m.unit, height: m.heightPx }))) }
}

// a crop: heights are image px down the crop's own height axis (as view_crop's mwMarks, before any picture scaling)
export function cropKdaFacts(db: Database.Database, cropId: string, tool: AnnotationTool, geometry: AnnotationGeometry): CropKdaFacts {
  const [tl, , , bl] = polygonCornersFor(tool, geometry)
  const ev = { x: bl.x - tl.x, y: bl.y - tl.y }
  const lv = Math.hypot(ev.x, ev.y) || 1
  const down = (p: Point): number => ((p.x - tl.x) * ev.x + (p.y - tl.y) * ev.y) / lv
  return factsFrom(marksOf(db, cropId).map((m) => ({ markId: m.id, kda: m.kda, unit: m.unit, heightPx: down(m) })), lv)
}

// a figure panel: heights are source px down the panel's frame (its thickness), as get_figure_layout's frameOnSource
export function panelKdaFacts(db: Database.Database, cropId: string, g: PanelGeometry): CropKdaFacts {
  return factsFrom(marksOf(db, cropId).map((m) => ({ markId: m.id, kda: m.kda, unit: m.unit, heightPx: panelFractions(g, m).down * g.thicknessPx })), g.thicknessPx)
}

const r2 = (v: number): number => Number(v.toFixed(2))
const r4 = (v: number): number => Number(v.toFixed(4))

// one estimate as every result gives it
export function kdaEstimateBody(ladder: KdaLadder, heightPx: number, cropHeightPx: number): Body {
  const e = estimateKdaAt(ladder, heightPx)
  return {
    estimatedKda: roundKda(e.estimatedKda),
    unit: ladder.unit,
    estimatedSize: formatMwValue(roundKda(e.estimatedKda), ladder.unit),
    between: e.between.map((m) => ({ kda: m.kda, heightPx: r2(m.height), heightFraction: r4(m.height / cropHeightPx) })),
    ...(e.outsideMarkerRange ? { flag: KDA_OUTSIDE_FLAG } : {})
  }
}

// KD-2: the kDa scale of a crop or panel picture: an estimate at its top and bottom edges and every tenth of its height in between, with picture px when the
// picture is given; null when the crop has fewer than two marks with values (nothing is added then)
export function kdaScaleBody(facts: CropKdaFacts, picture?: { top: number; height: number }): Body | null {
  if (facts.marks.filter((m) => typeof m.kda === 'number').length < 2) return null
  if (!facts.ladder.ok) return { note: facts.ladder.reason }
  const ladder = facts.ladder
  const at: Body[] = []
  for (let k = 0; k <= 10; k++) {
    const f = k / 10
    const e = kdaEstimateBody(ladder, f * facts.heightPx, facts.heightPx)
    at.push({ heightFraction: f, cropPx: r2(f * facts.heightPx), ...(picture ? { yPicturePx: r2(picture.top + f * picture.height) } : {}), estimatedKda: e['estimatedKda'], unit: ladder.unit, ...(e['flag'] ? { flag: e['flag'] } : {}) })
  }
  return { unit: ladder.unit, method: kdaMethod(ladder.unit), marksUsed: ladder.marks.map((m) => ({ kda: m.kda, heightPx: r2(m.height), heightFraction: r4(m.height / facts.heightPx) })), at, more: `estimate_kda gives the size at any other height` }
}

// ---------------------------------------------------------------- estimate_kda
function heightsArg(args: Args): { values: number[]; unit: 'px' | 'fraction' } {
  const px = args['heightsPx']
  const fr = args['heightFractions']
  const has = (v: unknown): boolean => v !== undefined && v !== null
  if (has(px) === has(fr)) throw badArgs('Give the heights as heightsPx or as heightFractions (one of them).')
  const v = (has(px) ? px : fr) as unknown
  if (!Array.isArray(v) || v.length === 0 || v.length > KDA_MAX_HEIGHTS || v.some((n) => typeof n !== 'number' || !Number.isFinite(n)))
    throw badArgs(`The heights must be a list of 1 to ${KDA_MAX_HEIGHTS} numbers.`)
  return { values: v as number[], unit: has(px) ? 'px' : 'fraction' }
}

export function estimateKdaTool(lib: OpenLibrary, args: Args): Body {
  const cropId = optionalString(args, 'cropId')
  const figureId = optionalString(args, 'figureId')
  const panelArg = optionalString(args, 'panel')
  if ((cropId === null) === (figureId === null)) throw badArgs('Give cropId, or figureId with panel.')
  if (figureId !== null && panelArg === null) throw badArgs('panel is required with figureId (a panelRef such as "R2C3" or a crop id, from get_figure_layout).')
  const heights = heightsArg(args)
  const index = new LibraryIndex(lib.db)
  let facts: CropKdaFacts
  let about: Body
  if (cropId !== null) {
    const crop = lib.db.prepare('SELECT id, image_id AS imageId, tool, geometry_json AS geometry, name, entry_name AS entryName FROM annotations WHERE id = ? AND is_orphaned = 0').get(cropId) as
      | { id: string; imageId: string; tool: AnnotationTool; geometry: string; name: string; entryName: string }
      | undefined
    if (!crop || !index.liveOfType(crop.imageId, ['image'])) throw notFound('crop')
    facts = cropKdaFacts(lib.db, crop.id, crop.tool, JSON.parse(crop.geometry) as AnnotationGeometry)
    about = { crop: { id: crop.id, name: userText(crop.name), entryName: userText(crop.entryName) }, heightUnits: 'crop pixels from the crop’s top edge (its own image pixels, as view_crop’s cropSize)' }
  } else {
    const model = readFigureModel(lib, figureId!)
    const cell = findPanelCell(model, panelArg!)
    const g = cell ? panelGeometry(model, cell) : null
    if (!cell || !g || cell.crop_annotation_id === null) throw new Refusal('not-found', 'This figure has no blot panel there (see get_figure_layout for its panelRefs and crop ids).')
    const crop = lib.db.prepare('SELECT id, name, entry_name AS entryName FROM annotations WHERE id = ?').get(cell.crop_annotation_id) as { id: string; name: string; entryName: string } | undefined
    if (!crop) throw notFound('crop')
    facts = panelKdaFacts(lib.db, crop.id, g)
    about = {
      figure: { id: model.item.id, name: userText(model.item.name) },
      panelRef: panelRefOf(model, cell),
      crop: { id: crop.id, name: userText(crop.name), entryName: userText(crop.entryName) },
      heightUnits: 'source pixels down the panel as the figure shows it (frameOnSource.thicknessPx of get_figure_layout)'
    }
  }
  if (!facts.ladder.ok) throw new Refusal('kda-marks', facts.ladder.reason)
  const ladder = facts.ladder
  const estimates = heights.values.map((h) => {
    const px = heights.unit === 'px' ? h : h * facts.heightPx
    return { heightPx: r2(px), heightFraction: r4(px / facts.heightPx), ...kdaEstimateBody(ladder, px, facts.heightPx) }
  })
  return {
    ...about,
    heightPx: r2(facts.heightPx),
    unit: ladder.unit,
    method: kdaMethod(ladder.unit),
    marks: ladder.marks.map((m) => ({ kda: m.kda, heightPx: r2(m.height), heightFraction: r4(m.height / facts.heightPx) })),
    estimates,
    note: 'Arithmetic on the stored MW marks only; nothing is measured or stored.'
  }
}

// ---------------------------------------------------------------- get_quantification_table: the kDa at each Signal region's centre
// KD-2: a region's centre height on the first crop (in creation order) of its image that holds it and has two marks or more
export function regionKdaList(db: Database.Database, imageId: string): Body[] {
  const crops = db
    .prepare('SELECT id, tool, geometry_json AS geometry FROM annotations WHERE image_id = ? AND is_orphaned = 0 ORDER BY created_at, id')
    .all(imageId) as Array<{ id: string; tool: AnnotationTool; geometry: string }>
  const withMarks: Array<{ id: string; corners: Point[]; facts: CropKdaFacts }> = []
  for (const c of crops) {
    try {
      const geometry = JSON.parse(c.geometry) as AnnotationGeometry
      const facts = cropKdaFacts(db, c.id, c.tool, geometry)
      if (facts.marks.filter((m) => typeof m.kda === 'number').length >= 2) withMarks.push({ id: c.id, corners: polygonCornersFor(c.tool, geometry), facts })
    } catch {
      // a crop whose geometry cannot be read adds nothing
    }
  }
  if (withMarks.length === 0) return []
  const regions = db
    .prepare("SELECT id, tool, geometry_json AS geometry, entry_number AS entry FROM quantification_regions WHERE image_id = ? AND role = 'signal' ORDER BY (entry_number IS NULL), entry_number, created_at")
    .all(imageId) as Array<{ id: string; tool: AnnotationTool; geometry: string; entry: number | null }>
  const out: Body[] = []
  for (const r of regions) {
    let corners: Point[]
    try {
      corners = polygonCornersFor(r.tool, JSON.parse(r.geometry) as AnnotationGeometry)
    } catch {
      continue
    }
    const centre = { x: corners.reduce((s, p) => s + p.x, 0) / corners.length, y: corners.reduce((s, p) => s + p.y, 0) / corners.length }
    for (const c of withMarks) {
      const [tl, tr, , bl] = c.corners
      const eu = { x: tr.x - tl.x, y: tr.y - tl.y }
      const ev = { x: bl.x - tl.x, y: bl.y - tl.y }
      const across = ((centre.x - tl.x) * eu.x + (centre.y - tl.y) * eu.y) / (eu.x * eu.x + eu.y * eu.y || 1)
      const down = ((centre.x - tl.x) * ev.x + (centre.y - tl.y) * ev.y) / (ev.x * ev.x + ev.y * ev.y || 1)
      if (across < 0 || across > 1 || down < 0 || down > 1) continue
      const px = down * c.facts.heightPx
      out.push({
        entry: r.entry,
        regionId: r.id,
        cropId: c.id,
        at: 'the region’s centre',
        heightPx: r2(px),
        heightFraction: r4(down),
        ...(c.facts.ladder.ok ? kdaEstimateBody(c.facts.ladder, px, c.facts.heightPx) : { note: c.facts.ladder.reason })
      })
      break
    }
  }
  return out
}
