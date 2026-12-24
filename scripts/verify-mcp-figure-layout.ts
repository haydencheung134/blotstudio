// Prompt 263 (spec Rev 323 FL-1; 10D AI-4, AI-5, AI-14) - `get_figure_layout`, driven as a real MCP client drives it (SDK Client, Electron in node mode on the built
// out/main/mcp.js) on a SYNTHETIC library (helpers/mcpFigureFixture: two crop panels, lane label cells, a text cell, merged ranges, a bracket, a chart, a text box):
//  - figure: title (userText), not locked, the passport id of the library copy; grid: 8 columns, rows, widths, merged ranges;
//  - panel A (Phospho): crop id, entry (userText), source image, display, no MW mark, 6 lanes (entry numbers 1..6) at the right fractions, label cells 1..6 above;
//  - panel B (Lamin 16-bit): MW marks 75 and 50 kDa at 0.2143 / 0.7857 of its height, lanes `not stored`;
//  - the text cell (Figure 4, bold, 14 px, left), the bracket (bracketOpenDown over R4C2..C4), the chart (chartId, over its row), the text box (userText, over R1);
//  - privacy: no sentinel and no absolute path outside userText; a Recycle Bin figure and an unknown id are refused; text permission only (works with every picture
//    permission off); the library folder byte-identical and total_changes() 0 after EVERY call.
//   npm run build && npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-mcp-figure-layout.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { BUILT_SERVER, hashTree, MSG, startServer, stringsOutsideUserText, treeDifferences, writeSettings, type ServerSession } from './helpers/mcpHarness'
import { SENTINEL } from './helpers/mcpFixture'
import { buildFigureFixture, FIG_SENTINEL } from './helpers/mcpFigureFixture'

const log: string[] = []
let failures = 0
function check(ok: boolean, what: string, detail = ''): void {
  if (ok) log.push(`  ok ${what}`)
  else {
    failures++
    log.push(`  FAIL ${what}${detail ? `: ${detail}` : ''}`)
  }
}

type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const near = (a: unknown, b: number, eps = 0.002): boolean => typeof a === 'number' && Math.abs(a - b) <= eps

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `${process.env['BS_TEMP_PREFIX'] ?? 'bs'}-mcp-layout-`))
  try {
    check(fs.existsSync(BUILT_SERVER), 'out/main/mcp.js exists (npm run build)')
    const fx = await buildFigureFixture(root)
    const ud = path.join(root, 'ud-mcp')
    writeSettings(ud, { lastOpenedLibraryPath: fx.library, aiAccessEnabled: true, aiAllow: {} }) // text only: every picture permission off
    const s: ServerSession = await startServer({ userData: ud })
    const baseline = hashTree(fx.library)
    let calls = 0
    const notReadOnly: string[] = []
    const readOnly = async (what: string): Promise<void> => {
      calls++
      const diffs = treeDifferences(baseline, hashTree(fx.library))
      const changes = await s.lastTotalChanges()
      if (diffs.length > 0 || changes !== 0) notReadOnly.push(`${what}: ${diffs.join(', ')} total_changes ${changes}`)
    }
    try {
      const tools = await s.listTools()
      const def = tools.find((t) => t.name === 'get_figure_layout')
      check(Boolean(def) && (def?.description ?? '').endsWith(MSG.userTextSentence) && /heightFraction/.test(def?.description ?? '') && /figure px/.test(def?.description ?? ''), 'tools/list: get_figure_layout, its description names the units and ends with the AI-5 sentence')

      const r = await s.call('get_figure_layout', { figureId: fx.layoutFigure })
      await readOnly('get_figure_layout')
      const j = (r.json ?? {}) as J
      check(!r.isError, 'get_figure_layout answers with only the text permission', r.text.slice(0, 300))
      log.push(`    (example, shortened) ${JSON.stringify({ figure: j.figure, grid: { rows: j.grid?.rows, columns: j.grid?.columns, merged: j.grid?.merged }, cell: (j.cells ?? []).find((c: J) => c.kind === 'crop' && c.mwMarks?.length) }).slice(0, 1400)}`)
      // ---- figure and grid
      check(j.figure?.title?.userText === 'Figure 4 - Layout' && j.figure?.locked === false && j.figure?.lockedAt === null && j.figure?.template === false, 'figure: title (userText), not locked, not a template', JSON.stringify(j.figure))
      check(j.figure?.passport?.passportId === 'p-263-test' && j.figure?.passport?.exportedAt === '2026-12-20T10:00:00.000Z', 'figure: the passport id of its library copy', JSON.stringify(j.figure?.passport))
      check(j.grid?.columns === 8 && j.grid?.rows === 6 && j.grid?.columnWidthsPx?.length === 8 && j.grid?.rowHeightsPx?.length === 6 && typeof j.units === 'string' && /figure px/.test(j.units), 'grid: 8 columns, 6 rows (5 + the chart row), widths and heights, units named', JSON.stringify(j.grid).slice(0, 300))
      const merged = (j.grid?.merged ?? []) as J[]
      const hasMerge = (fromRow: number, fromColumn: number, toColumn: number): boolean => merged.some((m) => m.fromRow === fromRow && m.toRow === fromRow && m.fromColumn === fromColumn && m.toColumn === toColumn)
      check(hasMerge(3, 2, 7) && hasMerge(4, 2, 4) && hasMerge(5, 2, 7), 'grid.merged: R3C2..C7, R4C2..C4, R5C2..C7', JSON.stringify(merged))
      const cells = (j.cells ?? []) as J[]
      check(j.cellsTotal === cells.length && j.nextCursor === null, `cells: one page (${cells.length})`)
      const at = (row: number, column: number): J | undefined => cells.find((c) => c.row === row && c.column === column)
      const order = cells.map((c) => c.row * 100 + c.column)
      check(order.every((v, i) => i === 0 || v > order[i - 1]), 'cells come in grid order (row by row, left to right)')
      check(!at(3, 3) && at(3, 2)?.columnSpan === 6, 'a merged range is one cell (its members are not listed)')
      // ---- the text cell
      const title = at(1, 1)
      check(title?.kind === 'text' && title?.text?.userText === 'Figure 4' && title?.bold === true && title?.fontSizePx === 14 && title?.alignment?.horizontal === 'left', 'text cell: text (userText), bold, 14 px, left', JSON.stringify(title))
      // ---- panel A
      const a = at(3, 2)
      check(a?.kind === 'crop' && a?.cropId === fx.crops.phospho && a?.panelRef === 'R3C2' && a?.panelNumber === 1 && a?.sourceImage?.id === fx.images.phospho, 'panel A: crop id, panelRef R3C2, panel 1, its source image', JSON.stringify(a).slice(0, 300))
      check(a?.entryName?.userText === SENTINEL.entryName && a?.sourceImage?.name?.userText?.startsWith('Phospho'), 'panel A: entry and image names as userText')
      check(a?.display?.inverted === false && a?.display?.sourceOrientation?.quarterTurnsClockwise === 0 && a?.display?.frameRotationDeg === 0 && /source image/.test(a?.display?.from ?? ''), 'panel A: the display as drawn (orientation, rotation, from the image)', JSON.stringify(a?.display))
      check(Array.isArray(a?.mwMarks) && a.mwMarks.length === 0, 'panel A: no MW mark')
      const lanes = (a?.lanes?.lanes ?? []) as J[]
      const want = [0, 1, 2, 3, 4, 5].map((i) => (i * 100 + 50 - 20) / 560)
      check(a?.laneCount === 6 && lanes.length === 6 && lanes.every((l, i) => l.number === i + 1 && near(l.centreFraction, want[i])), 'panel A: the 6 quantification lanes, numbered 1..6, at the right fractions', JSON.stringify(lanes).slice(0, 400))
      const above = (a?.labelCells?.above ?? []) as J[]
      check(above.length === 6 && above.every((c, i) => c.column === i + 2 && c.text?.userText === String(i + 1)), 'panel A: the lane label cells 1..6 above it', JSON.stringify(a?.labelCells))
      // ---- panel B
      const b = at(5, 2)
      check(b?.kind === 'crop' && b?.cropId === fx.crop.lamin && b?.panelNumber === 2, 'panel B: the Lamin crop, panel 2', JSON.stringify(b).slice(0, 200))
      const marks = (b?.mwMarks ?? []) as J[]
      check(marks.length === 2 && marks[0].valueKda === 75 && near(marks[0].heightFraction, 30 / 140) && marks[1].valueKda === 50 && near(marks[1].heightFraction, 110 / 140) && marks.every((m) => m.withinPanel === true), 'panel B: MW marks 75 kDa at 0.2143 and 50 kDa at 0.7857 of its height', JSON.stringify(marks))
      check(b?.laneCount === 'not stored' && b?.lanes === 'not stored', 'panel B: no lanes stored -> `not stored`', JSON.stringify({ c: b?.laneCount, l: b?.lanes }))
      check(b?.display?.min === fx.laminDisplay.min && b?.display?.max === fx.laminDisplay.max && b?.display?.gamma === fx.laminDisplay.gamma, 'panel B: its display numbers (Min, Max, Gamma)', JSON.stringify(b?.display))
      // ---- bracket, chart, text box
      const brackets = (j.brackets ?? []) as J[]
      check(brackets.some((x) => x.type === 'bracketOpenDown' && x.spans?.fromRow === 4 && x.spans?.fromColumn === 2 && x.spans?.toColumn === 4 && x.colour === '#000000'), 'brackets: bracketOpenDown spanning R4C2..C4', JSON.stringify(brackets))
      check(at(4, 2)?.shape?.type === 'bracketOpenDown', 'the bracket cell lists its shape')
      const charts = (j.charts ?? []) as J[]
      check(charts.length === 1 && charts[0].chartId === fx.chartId && (charts[0].overCells as J[]).some((c) => c.row === 6) && /get_chart_data/.test(charts[0].numbers), 'charts: the chart id, the cells it lies over (row 6), numbers through get_chart_data', JSON.stringify(charts))
      const shapes = (j.shapes ?? []) as J[]
      check(shapes.length === 1 && shapes[0].shapeId === fx.shapeId && shapes[0].type === 'textBox' && shapes[0].text?.userText === FIG_SENTINEL.shape && (shapes[0].overCells as J[]).some((c) => c.row === 1), 'shapes: the text box (userText), over row 1', JSON.stringify(shapes))
      const chartData = await s.call('get_chart_data', { id: charts[0]?.chartId ?? 'x' })
      await readOnly('get_chart_data')
      check(!chartData.isError, 'the chartId works in get_chart_data', chartData.text.slice(0, 200))
      // ---- privacy (AI-4, AI-5)
      const outside = stringsOutsideUserText(j)
      const leaks = outside.filter((t) => /SENTINEL/.test(t) || t.includes(root) || t.includes(fx.library))
      check(leaks.length === 0 && r.text.includes(FIG_SENTINEL.cell), 'privacy: sentinels and the library path never appear outside userText (the sentinel cell text is there, as userText)', leaks.join(' | ').slice(0, 300))
      // ---- paging, refusals
      const bad = await s.call('get_figure_layout', { figureId: fx.layoutFigure, cursor: 'nope' })
      await readOnly('bad cursor')
      check(bad.isError && bad.text === MSG.badCursor, 'a bad cursor is refused')
      const binned = await s.call('get_figure_layout', { figureId: fx.figures.review })
      await readOnly('Recycle Bin figure')
      check(binned.isError && /Recycle Bin/.test(binned.text), 'a Recycle Bin figure is refused', binned.text)
      const unknown = await s.call('get_figure_layout', { figureId: fx.crops.phospho })
      await readOnly('a crop id')
      check(unknown.isError, 'a crop id is not a figure: refused')
      const missing = await s.call('get_figure_layout', {})
      await readOnly('no figureId')
      check(missing.isError, 'figureId is required')
      const other = await s.call('get_figure_layout', { figureId: fx.figures.chart })
      await readOnly('the chart figure')
      check(!other.isError && ((other.json as J)?.cells as J[]).some((c) => c.kind === 'label'), 'another figure (with auto labels): bound label cells come as kind `label`', other.text.slice(0, 200))
      check(calls >= 7 && notReadOnly.length === 0, `read-only proof (AI-14): the library folder byte-identical and total_changes() 0 after each of ${calls} calls`, notReadOnly.join('; '))
    } finally {
      await s.close()
    }
    writeSettings(ud, { lastOpenedLibraryPath: fx.library, aiAccessEnabled: false })
    const s2 = await startServer({ userData: ud })
    try {
      const off = await s2.call('get_figure_layout', { figureId: fx.layoutFigure })
      check(off.isError && off.text === MSG.off, 'access off: the off text')
    } finally {
      await s2.close()
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-mcp-figure-layout: all checks passed' : `verify-mcp-figure-layout: ${failures} FAILED`)
  if (process.env['BS_VERIFY_LOG']) fs.writeFileSync(process.env['BS_VERIFY_LOG'], log.join('\n') + '\n')
  app.exit(failures === 0 ? 0 : 1)
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(main)
