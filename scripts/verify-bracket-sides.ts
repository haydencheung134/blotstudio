// Prompt 295 (B-1, B-2) - brackets on every border edge, one sign rule: positive = the end ticks point INTO the cell, negative = OUT of it.
//   1. bracketTicksFor (src/shared/figureLayout.ts) for each edge and sign: top + down, bottom + up, left + right, right + left; negatives the reverse;
//      |value| px long, at both ends of the border line;
//   2. the real SVG exporter (figureExport.ts, bundled with esbuild in a hidden window, the verify-line-shapes-column-fit precedent) draws, for a cell
//      with one painted edge and a bracket, exactly the helper's two ticks at the ends of that edge's line (right +10, left +10, top +10, bottom -10);
//   3. the on-screen canvas (FigureGridCanvas.tsx drawCellBorders) and the PNG exporter pass the edge and the same border line to the same helper.
// Synthetic library only, in <tmp>/bs-295-brackets.
import { app, BrowserWindow } from 'electron'
import { build } from 'esbuild'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type Database from 'better-sqlite3'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { getPanelWithContents } from '../src/main/db/figurePanelRepository'
import { bracketTicksFor, type LineCoords } from '../src/shared/figureLayout'

let checks = 0
function assert(condition: unknown, message: string): asserts condition {
  checks++
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const TMP = path.join(os.tmpdir(), 'bs-295-brackets')
const ROOT = path.join(__dirname, '..', '..')
const SRC = path.join(ROOT, 'src')
const posix = (p: string): string => p.split(path.sep).join('/')
const T0 = '2026-01-01T00:00:00.000Z'
type Edge = 'top' | 'left' | 'bottom' | 'right'
const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6
const sameLine = (a: LineCoords, b: LineCoords): boolean => near(a.x1, b.x1) && near(a.y1, b.y1) && near(a.x2, b.x2) && near(a.y2, b.y2)

// ---------------------------------------------------------------- 1. the helper
function helperChecks(): void {
  // a cell 100..200 x 50..90; each edge's line as borderLineFor gives it at 100 %
  const lines: Record<Edge, LineCoords> = {
    top: { x1: 100, y1: 50, x2: 200, y2: 50 },
    bottom: { x1: 100, y1: 90, x2: 200, y2: 90 },
    left: { x1: 100, y1: 50, x2: 100, y2: 90 },
    right: { x1: 200, y1: 50, x2: 200, y2: 90 }
  }
  // the direction (dx, dy) a POSITIVE tick runs, into the cell
  const into: Record<Edge, [number, number]> = { top: [0, 1], bottom: [0, -1], left: [1, 0], right: [-1, 0] }
  for (const edge of ['top', 'bottom', 'left', 'right'] as const) {
    for (const value of [10, -10, 3.5]) {
      const line = lines[edge]
      const [t1, t2] = bracketTicksFor(edge, line, value)
      const s = value > 0 ? 1 : -1
      const [dx, dy] = into[edge]
      const len = Math.abs(value)
      assert(sameLine(t1, { x1: line.x1, y1: line.y1, x2: line.x1 + s * dx * len, y2: line.y1 + s * dy * len }), `${edge} ${value}: the first tick starts at the line's first end and runs ${value > 0 ? 'into' : 'out of'} the cell (${JSON.stringify(t1)})`)
      assert(sameLine(t2, { x1: line.x2, y1: line.y2, x2: line.x2 + s * dx * len, y2: line.y2 + s * dy * len }), `${edge} ${value}: the second tick at the other end, same way (${JSON.stringify(t2)})`)
      // perpendicular to the line: a vertical border gets horizontal ticks and the other way round
      const vertical = edge === 'left' || edge === 'right'
      assert(vertical ? near(t1.y1, t1.y2) && near(t2.y1, t2.y2) : near(t1.x1, t1.x2) && near(t2.x1, t2.x2), `${edge} ${value}: the ticks are perpendicular to the border`)
    }
  }
  // the words of the rule: + right = `]` (ticks to the left of the line), + left = `[`, + bottom up, + top down
  assert(bracketTicksFor('right', lines.right, 10)[0].x2 < 200 && bracketTicksFor('left', lines.left, 10)[0].x2 > 100, 'right + looks like ], left + like [')
  assert(bracketTicksFor('bottom', lines.bottom, 10)[0].y2 < 90 && bracketTicksFor('top', lines.top, 10)[0].y2 > 50, 'bottom + points up, top + points down (reversed from before 0.3.7)')
}

// ---------------------------------------------------------------- 3. the canvas and the PNG use the same helper with the edge
function sourceChecks(): void {
  const canvas = fs.readFileSync(path.join(SRC, 'renderer/src/components/figures/FigureGridCanvas.tsx'), 'utf8')
  const exporter = fs.readFileSync(path.join(SRC, 'renderer/src/components/figures/figureExport.ts'), 'utf8')
  const draw = canvas.slice(canvas.indexOf('function drawCellBorders('), canvas.indexOf('function drawCellShape('))
  assert(/const coords = borderLineFor\(edge, rect, rowTop, rowHeight, style\.borders\)/.test(draw) && /bracketTicksFor\(edge, coords, cell\.bracket_value\)/.test(draw), 'the canvas draws the helper\'s ticks for the edge from the same border line')
  assert((exporter.match(/bracketTicksFor\(edge, coords, cell\.bracket_value\)/g) ?? []).length === 2, 'the SVG and the PNG exporters both call the helper with the edge')
  assert(!/bracketTicksFor\(coords/.test(canvas + exporter), 'no caller left on the old edge-less signature')
  assert(/title="Positive: ticks into the cell\. Negative: out of the cell\."/.test(canvas), 'the Bracket row says the rule in its tooltip')
}

// ---------------------------------------------------------------- 2. the SVG exporter
function pageEntry(): string {
  return `
import { exportPanelToSvg, emptyLayoutRecord } from '${posix(path.join(SRC, 'renderer/src/components/figures/figureExport'))}'
;(window as any).runExport = async (contents: any): Promise<string> => {
  const cellsByRow = new Map<string, any[]>()
  for (const r of contents.rows) cellsByRow.set(r.id, [])
  for (const c of contents.cells) cellsByRow.get(c.row_id)?.push(c)
  const groupsById = new Map(contents.groups.map((g: any) => [g.id, g]))
  const svg = await exportPanelToSvg(contents.panel, contents.rows, cellsByRow, groupsById as any, contents.shapes, emptyLayoutRecord())
  return svg.svg
}
`
}

async function bundlePage(dir: string): Promise<string> {
  const entry = path.join(dir, 'page-entry.ts')
  fs.writeFileSync(entry, pageEntry())
  const out = path.join(dir, 'page.js')
  await build({ entryPoints: [entry], bundle: true, format: 'iife', platform: 'browser', target: 'chrome120', outfile: out, logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } })
  const html = path.join(dir, 'page.html')
  fs.writeFileSync(html, '<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><script src="page.js"></script></body></html>')
  return html
}

interface SvgLine extends LineCoords {
  stroke: string
}
function svgLines(svg: string): SvgLine[] {
  return [...svg.matchAll(/<line\b([^>]*)\/?>/g)].map((m) => {
    const attr = (name: string): string => new RegExp(`\\s${name}="([^"]*)"`).exec(m[1])?.[1] ?? ''
    return { x1: Number(attr('x1')), y1: Number(attr('y1')), x2: Number(attr('x2')), y2: Number(attr('y2')), stroke: attr('stroke').toLowerCase() }
  })
}

async function exportChecks(win: BrowserWindow): Promise<void> {
  fs.rmSync(path.join(TMP, 'lib'), { recursive: true, force: true })
  const db: Database.Database = openOrCreateProjectDatabase(path.join(TMP, 'lib'))
  try {
    const cases: Array<{ edge: Edge; value: number; colour: string }> = [
      { edge: 'right', value: 10, colour: '#ff0000' },
      { edge: 'left', value: 10, colour: '#00aa00' },
      { edge: 'top', value: 10, colour: '#0000ff' },
      { edge: 'bottom', value: -10, colour: '#aa00aa' }
    ]
    db.prepare("INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES ('P', NULL, 'figurePanel', 'P', 0, 0, ?, ?)").run(T0, T0)
    db.prepare("INSERT INTO figure_panels (id, column_count, column_widths_json) VALUES ('P', 4, '[80,80,80,80]')").run()
    db.prepare("INSERT INTO figure_rows (id, panel_id, row_order, height_override) VALUES ('r0', 'P', 0, 60)").run()
    cases.forEach(({ edge, value, colour }, i) => {
      const borders = { [edge]: { lengthPct: 100, dashed: false, color: colour, thickness: 2 } }
      db.prepare("INSERT INTO figure_cells (id, row_id, column_start, column_span, content_type, style_json, bracket_value) VALUES (?, 'r0', ?, 1, 'empty', ?, ?)").run(`c${i}`, i, JSON.stringify({ borders }), value)
    })
    const contents = getPanelWithContents(db, 'P')!
    const svg = (await win.webContents.executeJavaScript(`window.runExport(${JSON.stringify(contents)})`)) as string
    const lines = svgLines(svg)
    for (const { edge, value, colour } of cases) {
      const mine = lines.filter((l) => l.stroke === colour)
      const vertical = edge === 'left' || edge === 'right'
      const border = mine.find((l) => (vertical ? near(l.x1, l.x2) && Math.abs(l.y2 - l.y1) > 30 : near(l.y1, l.y2) && Math.abs(l.x2 - l.x1) > 30))
      assert(border, `${edge}: the SVG has the ${edge} border line (${JSON.stringify(mine)})`)
      const ticks = mine.filter((l) => l !== border)
      assert(ticks.length === 2, `${edge}: the SVG draws two bracket ticks on it (${ticks.length})`)
      const [e1, e2] = bracketTicksFor(edge, border, value)
      assert(ticks.some((t) => sameLine(t, e1)) && ticks.some((t) => sameLine(t, e2)), `${edge} ${value}: the SVG ticks are exactly the helper's (${JSON.stringify(ticks)} vs ${JSON.stringify([e1, e2])})`)
      const cellLeft = Math.min(border.x1, border.x2)
      const cellTop = Math.min(border.y1, border.y2)
      if (edge === 'right') assert(ticks.every((t) => t.x2 < t.x1 && near(t.x1 - t.x2, 10)), 'right +10 in the SVG: both ticks 10 px to the left, into the cell (`]`)')
      if (edge === 'left') assert(ticks.every((t) => t.x2 > t.x1 && near(t.x2 - t.x1, 10) && near(t.x1, cellLeft)), 'left +10 in the SVG: both ticks 10 px to the right, into the cell (`[`)')
      if (edge === 'top') assert(ticks.every((t) => t.y2 > t.y1 && near(t.y1, cellTop)), 'top +10 in the SVG: the ticks point down, into the cell')
      if (edge === 'bottom') assert(ticks.every((t) => t.y2 > t.y1 && near(t.y2 - t.y1, 10)), 'bottom -10 in the SVG: the ticks point down, out of the cell')
    }
  } finally {
    db.close()
  }
}

app.whenReady().then(async () => {
  fs.rmSync(TMP, { recursive: true, force: true })
  fs.mkdirSync(TMP, { recursive: true })
  let win: BrowserWindow | null = null
  try {
    helperChecks()
    sourceChecks()
    const html = await bundlePage(TMP)
    win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } })
    await win.loadFile(html)
    await exportChecks(win)
    console.log(`verify-bracket-sides: ${checks} checks passed`)
    win.destroy()
    fs.rmSync(TMP, { recursive: true, force: true })
    app.exit(0)
  } catch (error) {
    console.error(error)
    console.log(`verify-bracket-sides: failed after ${checks} checks`)
    win?.destroy()
    app.exit(1)
  }
})
