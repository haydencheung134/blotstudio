// Prompt 233 (spec 10D AI-11 / AI-18) - `get_chart_data`, the text tool for charts: every chart of a figure (or one chart) with the title, axis titles, bars with labels,
// values, normalisation and control, EXACTLY AS STORED. A chart is a floating `chart` shape of a figure (panel_shapes row, style_json.chart); the numbers a chart draws are
// kept in its snapshot (the values it last drew), so this tool reads them from the stored row and never measures or opens the renderer. Text permission only (no picture).
// Text written by people (figure name, bar labels, title cells) is wrapped as userText (AI-5).
import { parseChartSettings } from '../../shared/chartTypes'
import { valueYTitle } from '../../shared/quantChartValue'
import { notFound, optionalString, badArgs, type Args, type Body, type ToolDefinition } from './args'
import { LibraryIndex } from './libraryIndex'
import { decodeCursor, describeTool, pageOf, PAGE_SIZE, userText } from './result'
import type { OpenLibrary } from './gate'

export const NOT_STORED = 'not stored yet - open the figure in BlotStudio once'

export const CHART_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: 'get_chart_data',
    description: describeTool(
      `BlotStudio (read only): the charts of one figure, or one chart, as numbers and text: the figure's name, the chart's title and axis titles, each bar with its label, its position across the aligned lane (0 = left edge, 1 = right edge, null when not aligned) and its value, which kind of value is plotted (raw integrated, background-subtracted, normalised, scaled), the loading control it is normalised to, and where the values come from. Values are the ones BlotStudio last stored for the chart (nothing is measured); a chart that has none yet says so. Give id = a figure id (all its charts) or a chart id from an earlier result. Pages of ${PAGE_SIZE} charts: pass nextCursor back as cursor. To see the chart as a picture use view_figure, when it is available.`
    ),
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'a figure id, or a chart id from an earlier get_chart_data result' },
        cursor: { type: 'string', description: 'nextCursor of the previous page' }
      },
      required: ['id'],
      additionalProperties: false
    }
  }
]

interface ShapeRow {
  id: string
  panelId: string
  styleJson: string
  createdAt: string
}

interface CellText {
  row: number
  column: number
  text: string
}

// the text cells of a figure in grid order (1-based row and column, as the figure's own cell text is listed by get_item)
function textCells(lib: OpenLibrary, panelId: string): CellText[] {
  const rows = new Map<number, number>()
  for (const r of lib.db.prepare('SELECT row_order AS o FROM figure_rows WHERE panel_id = ? ORDER BY row_order').all(panelId) as Array<{ o: number }>) rows.set(r.o, rows.size + 1)
  const cells = lib.db
    .prepare(
      `SELECT r.row_order AS rowOrder, c.column_start AS col, c.text_value AS text FROM figure_cells c JOIN figure_rows r ON r.id = c.row_id
       WHERE r.panel_id = ? AND c.content_type = 'text' AND c.text_value IS NOT NULL AND c.text_value <> '' ORDER BY r.row_order, c.column_start`
    )
    .all(panelId) as Array<{ rowOrder: number; col: number; text: string }>
  // a cell bound to a crop's protein name / MW labels stores JSON, not text a person wrote: left out
  return cells.filter((c) => !c.text.startsWith('{')).map((c) => ({ row: rows.get(c.rowOrder) ?? 0, column: c.col + 1, text: c.text }))
}

function chartBody(lib: OpenLibrary, shape: ShapeRow, figureName: string, cells: CellText[]): Body {
  const settings = parseChartSettings(shape.styleJson)
  if (!settings) return { chartId: shape.id, figure: userText(figureName), available: false, note: 'This chart has no usable settings.' }
  const snap = settings.snapshot
  const source = settings.sourceImageId ? (lib.db.prepare('SELECT f.name AS name, f.is_archived AS archived FROM filesystem_items f WHERE f.id = ?').get(settings.sourceImageId) as { name: string; archived: number } | undefined) : undefined
  const sourceBody = settings.sourceImageId === null ? { linked: false } : { linked: true, imageId: settings.sourceImageId, imageName: source ? userText(source.name) : null, inRecycleBin: source ? source.archived !== 0 : null }
  if (!snap) return { chartId: shape.id, figure: userText(figureName), available: false, note: `The chart's values are ${NOT_STORED}.`, source: sourceBody }
  // a chart built with `Save as new figure` keeps its title, y-axis title and x labels as ordinary text cells of the figure (shared/quantChartFigure.ts: row 1 the title, row 2 the y title in column 1)
  const inCells = settings.textInCells === true
  const titleCell = inCells ? cells.find((c) => c.row === 1) : undefined
  const yTitleCell = inCells ? cells.find((c) => c.row === 2 && c.column === 1) : undefined
  const derivedY = valueYTitle(snap.valueKind, snap.controlLabel)
  return {
    chartId: shape.id,
    figure: userText(figureName),
    available: true,
    title: titleCell ? userText(titleCell.text) : null,
    yAxisTitle: userText(yTitleCell ? yTitleCell.text : derivedY),
    textIsInFigureCells: inCells,
    value: {
      kind: snap.valueKind,
      plotted: derivedY,
      normalisedTo: snap.valueKind === 'normalised' ? (snap.controlLabel === null ? null : userText(snap.controlLabel)) : null,
      loadingControl: snap.controlLabel === null ? null : userText(snap.controlLabel),
      requestedKind: settings.value
    },
    bars: snap.bars.map((b, i) => ({
      number: i + 1,
      label: userText(b.label),
      value: b.value,
      positionAcrossLane: b.laneU,
      regionId: b.regionId
    })),
    axis: { startAtZero: settings.startAtZero, yMin: settings.yMin ?? null, yMax: settings.yMax ?? null },
    source: sourceBody,
    storedValuesNote: 'These are the values BlotStudio last stored for this chart; open the figure in BlotStudio to refresh them.'
  }
}

export function chartData(lib: OpenLibrary, args: Args): Body {
  const id = optionalString(args, 'id')
  if (id === null) throw badArgs('id is required.')
  const offset = decodeCursor('get_chart_data', JSON.stringify([id]), args['cursor'])
  const index = new LibraryIndex(lib.db)
  const shapeOf = lib.db.prepare("SELECT id, panel_id AS panelId, style_json AS styleJson, created_at AS createdAt FROM panel_shapes WHERE id = ? AND shape_type = 'chart'")
  const shape = shapeOf.get(id) as ShapeRow | undefined
  const figureId = shape ? shape.panelId : id
  const figure = index.liveOfType(figureId, ['figurePanel', 'figurePanelTemplate'])
  if (!figure) throw notFound(shape ? 'chart' : 'figure or chart')
  const shapes = shape
    ? [shape]
    : (lib.db.prepare("SELECT id, panel_id AS panelId, style_json AS styleJson, created_at AS createdAt FROM panel_shapes WHERE panel_id = ? AND shape_type = 'chart' ORDER BY created_at, id").all(figure.id) as ShapeRow[])
  const cells = textCells(lib, figure.id)
  const page = pageOf(shapes, 'get_chart_data', JSON.stringify([id]), offset)
  return {
    figure: { id: figure.id, title: userText(figure.name) },
    charts: page.items.map((s) => chartBody(lib, s, figure.name, cells)),
    chartCount: page.total,
    note: page.total === 0 ? 'This figure holds no charts.' : undefined,
    nextCursor: page.nextCursor
  }
}
