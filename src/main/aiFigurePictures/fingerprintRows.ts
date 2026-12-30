// Prompt 234 (spec 10D AI-21, reading b) - reads the stored rows a figure's drawing depends on (SELECT only) and hashes them with the shared pure figureFingerprint.
// Used by BOTH the app (when it saves a figure picture) and the read-only MCP server (view_figure: is the saved picture current?), so both always agree.
// Imports no electron, no repository, no writer: the server's read-only graph test (verify-mcp-no-pixels) walks into this file.
import type Database from 'better-sqlite3'
import { tryParseBoundAnnotationJson } from '../../shared/boundAnnotationCell'
import { parseChartSettings } from '../../shared/chartTypes'
import { figureFingerprint, type FigureFingerprintRows, type Row } from '../../shared/figureFingerprint'

function placeholders(n: number): string {
  return new Array(n).fill('?').join(', ')
}

function allIn(db: Database.Database, sql: (marks: string) => string, ids: readonly string[]): Row[] {
  if (ids.length === 0) return []
  const out: Row[] = []
  for (let i = 0; i < ids.length; i += 400) {
    const part = ids.slice(i, i + 400)
    out.push(...(db.prepare(sql(placeholders(part.length))).all(...part) as Row[]))
  }
  return out
}

// null = no such figure (or a figure whose panel row is missing)
export function readFigureFingerprintRows(db: Database.Database, panelId: string): FigureFingerprintRows | null {
  const panel = db.prepare('SELECT * FROM figure_panels WHERE id = ?').get(panelId) as Row | undefined
  if (!panel) return null
  const rows = db.prepare('SELECT * FROM figure_rows WHERE panel_id = ?').all(panelId) as Row[]
  const cells = db.prepare('SELECT c.* FROM figure_cells c JOIN figure_rows r ON r.id = c.row_id WHERE r.panel_id = ?').all(panelId) as Row[]
  const groups = db.prepare('SELECT * FROM cell_groups WHERE panel_id = ?').all(panelId) as Row[]
  const shapes = db.prepare('SELECT * FROM panel_shapes WHERE panel_id = ?').all(panelId) as Row[]

  // the crops the figure draws: crop cells, and the crops a bound MW-label / protein-name cell reads
  const cropIds = new Set<string>()
  for (const c of cells) {
    if (typeof c['crop_annotation_id'] === 'string') cropIds.add(c['crop_annotation_id'])
    if (c['content_type'] === 'text' && typeof c['text_value'] === 'string') {
      const bound = tryParseBoundAnnotationJson(c['text_value'])
      if (bound) cropIds.add(bound.annotationId)
    }
  }
  const annotations = allIn(db, (m) => `SELECT * FROM annotations WHERE id IN (${m})`, [...cropIds])
  // the images: each crop's image and every channel of its image set (a set draws blended); a chart's source image and its set
  const imageIds = new Set<string>(annotations.map((a) => String(a['image_id'])))
  const chartSources = new Set<string>()
  for (const s of shapes) {
    if (s['shape_type'] !== 'chart') continue
    const settings = parseChartSettings(String(s['style_json'] ?? '{}'))
    if (settings?.sourceImageId) chartSources.add(settings.sourceImageId)
  }
  for (const id of chartSources) imageIds.add(id)
  const firstImages = allIn(db, (m) => `SELECT id, image_set_id FROM images WHERE id IN (${m})`, [...imageIds])
  const setIds = [...new Set(firstImages.map((r) => r['image_set_id']).filter((v): v is string => typeof v === 'string'))]
  for (const r of allIn(db, (m) => `SELECT id FROM images WHERE image_set_id IN (${m})`, setIds)) imageIds.add(String(r['id']))
  const images = allIn(db, (m) => `SELECT * FROM images WHERE id IN (${m})`, [...imageIds])
  // Prompt 333: a kDa mark hashes as it did before units existed (its picture stays current after the v36 upgrade)
  const mwMarks = allIn(db, (m) => `SELECT * FROM mw_marks WHERE image_id IN (${m})`, [...imageIds]).map((mark) => {
    const { value_unit: unit, ...rest } = mark
    return unit === 'kDa' ? rest : mark
  })
  const mwMarkCrops = allIn(db, (m) => `SELECT * FROM mw_mark_crops WHERE annotation_id IN (${m})`, [...cropIds])
  const hiddenChannels = allIn(db, (m) => `SELECT * FROM annotation_hidden_channels WHERE annotation_id IN (${m})`, [...cropIds])
  // a chart's numbers: the quantification areas (and their saved results) of its source image and of the other channels of that set (the loading control)
  const chartImages = new Set<string>(chartSources)
  const chartSets = images.filter((r) => chartSources.has(String(r['id'])) && typeof r['image_set_id'] === 'string').map((r) => String(r['image_set_id']))
  for (const r of images) if (typeof r['image_set_id'] === 'string' && chartSets.includes(r['image_set_id'])) chartImages.add(String(r['id']))
  const quantRegions = allIn(db, (m) => `SELECT * FROM quantification_regions WHERE image_id IN (${m})`, [...chartImages])
  return { panel, rows, cells, groups, shapes, annotations, images, mwMarks, mwMarkCrops, hiddenChannels, quantRegions }
}

export function currentFigureFingerprint(db: Database.Database, panelId: string): string | null {
  const rows = readFigureFingerprintRows(db, panelId)
  return rows ? figureFingerprint(rows) : null
}
