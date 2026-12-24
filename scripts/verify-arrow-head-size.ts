// Prompt 309 (spec Rev 338 FE-4): the arrow's `Arrow head` size and the smaller shape handles.
//   - pure: Medium (100, and a style without the key) is today's head to the bit for every thickness; Small / Large scale it; the number is clamped;
//   - DB: the size is stored in the shape's style_json by the Shapes tab's patch (one undo step), an old row reads as Medium;
//   - render: the REAL exporter (hidden window): the SVG polygon of an old arrow equals the old formula exactly, a Large / Small arrow's head is
//     1.6 / 0.6 times as long; the PNG's head ink grows with the size; the PDF is printed from that same SVG (writeFiguresPdf) and its page holds the
//     head path for each size;
//   - source: the canvas, the SVG and the PNG paths all pass the size; handles are 8 px on screen, hit area 16 px; the Shapes tab has the control.
// Synthetic library in a temp folder.   npm run verify -- --lane 309 --only arrow-head-size --timeout 300
import { app, type BrowserWindow } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createBlankPanel, getPanelWithContents } from '../src/main/db/figurePanelRepository'
import { applyPanelShapeStylePatch, insertPanelShape } from '../src/main/db/panelShapeRepository'
import { undo } from '../src/main/db/mutate'
import { writeFiguresPdf } from '../src/main/export/figurePdf'
import { ARROW_HEAD_PRESETS, ARROW_HEAD_SIZE_DEFAULT, arrowHeadSizeOf, arrowheadTriangle, arrowShaftEndX, parsePanelShapeStyle } from '../src/shared/panelShapeTypes'
import { exportContents, openExporterWindow } from './helpers/realExporterPage'
import { pdfObjects } from './helpers/pdfRead'

let failures = 0
const log: string[] = []
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const near = (a: number, b: number, eps = 1e-9): boolean => Math.abs(a - b) <= eps
const read = (rel: string): string => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8')
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-309-arrow-'))

// the head before Prompt 309, copied from the old arrowheadTriangle
function oldHead(t: number): { length: number; width: number } {
  let length = Math.max(10, Math.min(28, t * 4))
  let width = length * 0.7
  if (width < t) {
    width = t
    length = width / 0.7
  }
  return { length, width }
}

function pureChecks(): void {
  log.push('1. pure geometry')
  let same = true
  for (let t = 0.5; t <= 60; t += 0.5) {
    const o = oldHead(t)
    for (const h of [arrowheadTriangle(t), arrowheadTriangle(t, 100)]) {
      if (h.base1.x !== -o.length || h.base1.y !== o.width / 2 || h.base2.y !== -o.width / 2 || h.tip.x !== 0) same = false
    }
    if (arrowShaftEndX(0, 200, t) !== arrowShaftEndX(0, 200, t, 100)) same = false
  }
  check(same, 'Medium (100, or no size) is the old head exactly for thicknesses 0.5..60')
  check(arrowHeadSizeOf(parsePanelShapeStyle('{}')) === 100 && arrowHeadSizeOf(parsePanelShapeStyle('{"arrowHeadSize":"x"}')) === 100, 'an old style (no key) and an unreadable value mean Medium')
  check(JSON.stringify(ARROW_HEAD_PRESETS.map((p) => [p.label, p.size])) === JSON.stringify([['Small', 60], ['Medium', 100], ['Large', 160]]) && ARROW_HEAD_SIZE_DEFAULT === 100, 'presets Small 60 / Medium 100 / Large 160')
  const m = arrowheadTriangle(2)
  const l = arrowheadTriangle(2, 160)
  const s = arrowheadTriangle(2, 60)
  check(near(l.base1.x, m.base1.x * 1.6) && near(l.base1.y, m.base1.y * 1.6) && near(s.base1.x, m.base1.x * 0.6), 'Large / Small scale the head length and width by 1.6 / 0.6')
  check(arrowHeadSizeOf({ arrowHeadSize: 5 }) === 20 && arrowHeadSizeOf({ arrowHeadSize: 999 }) === 400 && near(arrowheadTriangle(1, 5).base1.x, arrowheadTriangle(1).base1.x * 0.2), 'the number is clamped to 20..400')
  const thick = arrowheadTriangle(20, 20)
  check(thick.base1.y - thick.base2.y >= 20, 'a small head is still never narrower than the stroke (the arrow stays pointed)')
  check(near(arrowShaftEndX(0, 200, 2, 160), 200 + l.base1.x + 0.5), 'the shaft ends at the BASE of the larger head')
}

function sourceChecks(): void {
  log.push('2. source wiring')
  const canvas = read('src/renderer/src/components/figures/FigureGridCanvas.tsx')
  const exp = read('src/renderer/src/components/figures/figureExport.ts')
  const panel = read('src/renderer/src/components/figures/TrendShapesPanel.tsx')
  check(/arrowheadTriangle\(style\.borderThickness, arrowHeadSizeOf\(style\)\)/.test(canvas) && /arrowShaftEndX\([^)]*arrowHeadSizeOf\(style\)\)/.test(canvas), 'the on-screen canvas draws the stored size')
  check((exp.match(/arrowheadTriangle\(style\.borderThickness, arrowHeadSizeOf\(style\)\)/g) ?? []).length === 2 && (exp.match(/arrowShaftEndX\([^)]*arrowHeadSizeOf\(style\)\)/g) ?? []).length === 2, 'the SVG and PNG exports draw the stored size')
  check(/const PANEL_SHAPE_HANDLE_SIZE = 8 \/\/ px, screen/.test(canvas) && /const size = PANEL_SHAPE_HANDLE_SIZE \/ renderScale/.test(canvas), 'shape handles are 8 px squares on screen at every zoom')
  check(/const PANEL_SHAPE_HANDLE_HIT_PX = 16/.test(canvas) && /hitTestHandle\(getRectangleHandles\(geometry\), \{ x: gx, y: gy \}, renderScale, PANEL_SHAPE_HANDLE_HIT_PX\)/.test(canvas), 'a resize handle answers to a 16 px square')
  check(/const ALIGNMENT_HANDLE_HIT_RADIUS = 8/.test(canvas) && /ALIGNMENT_HANDLE_HIT_RADIUS \/ renderScale/.test(canvas), 'line / arrow end handles and the rotation handle keep a 16 px hit circle')
  check((canvas.match(/drawShapeResizeHandleGlyph\(ctx, [^)]*, renderScale\)/g) ?? []).length === 3 && /drawShapeRotationHandleGlyph\(ctx, topCenter, rotPos, renderScale\)/.test(canvas), 'every shape kind draws its handles at the screen size')
  check(/selectedPanelShapeType === 'arrow'/.test(panel) && /Arrow head/.test(panel) && /ariaLabel="Arrow head size"/.test(panel) && /requestPanelShapeStylePatch\(\{ arrowHeadSize: preset\.size \}\)/.test(panel), 'the Shapes tab shows `Arrow head` (Small / Medium / Large + a number) for an arrow')
}

interface Head {
  baseX: number
  halfWidth: number
}
function svgHead(svg: string): Head | null {
  const m = /<polygon points="([^"]+)"/.exec(svg)
  if (!m) return null
  const pts = m[1].split(' ').map((p) => p.split(',').map(Number))
  return { baseX: pts[0][0] - pts[1][0], halfWidth: (pts[1][1] - pts[2][1]) / 2 }
}
async function headInk(pngB64: string): Promise<number> {
  const { data, info } = await sharp(Buffer.from(pngB64, 'base64')).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  let ink = 0
  for (let i = 0; i < info.width * info.height; i++) if (data[i * 4 + 3] > 128 && data[i * 4] < 100) ink++
  return ink
}

async function dbAndExportChecks(win: BrowserWindow): Promise<void> {
  log.push('3. stored in the shape style, one undo step')
  const root = path.join(TMP, 'lib')
  const db = openOrCreateProjectDatabase(root)
  try {
    const sizes: Array<number | null> = [null, 60, 160, 250]
    const figs: string[] = []
    for (const size of sizes) {
      const fig = createBlankPanel(db, { parentId: null, title: `Arrow ${size ?? 'old'}`, numLanes: 2, notes: '', tagNames: [] }).id
      const shape = insertPanelShape(db, { panelId: fig, shapeType: 'arrow', x: 10, y: 20, width: 120, height: 0, rotationDeg: 0, styleJson: JSON.stringify({ borderColor: '#000000', borderThickness: 2 }) })
      if (size !== null) {
        applyPanelShapeStylePatch(db, shape.id, JSON.stringify({ arrowHeadSize: size }))
        const stored = JSON.parse((db.prepare('SELECT style_json FROM panel_shapes WHERE id = ?').get(shape.id) as { style_json: string }).style_json) as Record<string, unknown>
        check(stored['arrowHeadSize'] === size && stored['borderThickness'] === 2, `size ${size}: stored as arrowHeadSize in style_json, the other keys kept`)
      }
      figs.push(fig)
    }
    const probe = insertPanelShape(db, { panelId: figs[0], shapeType: 'arrow', x: 0, y: 0, width: 50, height: 0, rotationDeg: 0 })
    applyPanelShapeStylePatch(db, probe.id, JSON.stringify({ arrowHeadSize: 160 }))
    undo(db)
    const back = JSON.parse((db.prepare('SELECT style_json FROM panel_shapes WHERE id = ?').get(probe.id) as { style_json: string }).style_json) as Record<string, unknown>
    check(!('arrowHeadSize' in back), 'one undo takes the size away again')
    db.prepare('DELETE FROM panel_shapes WHERE id = ?').run(probe.id)

    log.push('4. the real exporter: SVG, PNG, PDF')
    const o = oldHead(2)
    const heads: Head[] = []
    const inks: number[] = []
    const svgs: string[] = []
    for (let i = 0; i < sizes.length; i++) {
      const contents = getPanelWithContents(db, figs[i])!
      const out = await exportContents(win, contents)
      const head = svgHead(out.svg)
      check(head !== null, `size ${sizes[i] ?? 'none'}: the SVG has the arrow head polygon`)
      if (!head) continue
      heads.push(head)
      inks.push(await headInk(out.png))
      svgs.push(out.svg)
    }
    if (heads.length === sizes.length) {
      check(near(heads[0].baseX, o.length, 1e-9) && near(heads[0].halfWidth, o.width / 2, 1e-9), `an old arrow (no size) exports today's head exactly (length ${heads[0].baseX}, half width ${heads[0].halfWidth})`)
      check(near(heads[1].baseX, o.length * 0.6, 1e-9) && near(heads[2].baseX, o.length * 1.6, 1e-9) && near(heads[3].baseX, o.length * 2.5, 1e-9), `the SVG carries the size: ${heads.map((h) => h.baseX.toFixed(2)).join(' / ')}`)
      check(inks[1] < inks[0] && inks[0] < inks[2] && inks[2] < inks[3], `the PNG head grows with the size (ink ${inks.join(' / ')})`)
      const lineX2 = svgs.map((svg) => Number(/<line [^>]*x2="([\d.]+)"/.exec(svg)?.[1]))
      check(lineX2[2] < lineX2[0] && lineX2[0] < lineX2[1], 'the SVG shaft ends at each head\'s base')
      // PDF: printed by the app's own writer from these SVGs, one page each; the head is a filled path in each page's content
      const file = path.join(TMP, 'arrows.pdf')
      await writeFiguresPdf(db, root, { filePath: file, title: 'Arrows', pages: figs.map((panelId, i) => ({ panelId, svg: svgs[i], layout: null, failedCropCells: 0, sourceChangedSinceLock: false })), pageSize: 'figure', background: 'white', appVersion: '0.3.9-test', noPassport: true })
      const objs = pdfObjects(fs.readFileSync(file))
      const contentStreams = objs.filter((ob) => ob.stream && /\bf\b|\bf\*/.test(ob.stream.toString('latin1')))
      check(fs.existsSync(file) && contentStreams.length >= sizes.length, `the PDF draws a filled head on each of the ${sizes.length} pages (${contentStreams.length} content streams with fills)`)
    }
  } finally {
    db.close()
  }
}

app.whenReady().then(async () => {
  let win: BrowserWindow | null = null
  try {
    pureChecks()
    sourceChecks()
    win = await openExporterWindow(path.join(TMP, 'page'))
    await dbAndExportChecks(win)
  } catch (error) {
    failures++
    log.push(`  FAIL threw: ${error instanceof Error ? error.stack : String(error)}`)
  }
  win?.destroy()
  console.log(log.join('\n'))
  fs.rmSync(TMP, { recursive: true, force: true })
  if (failures === 0) console.log('verify-arrow-head-size: all checks passed')
  else console.log(`verify-arrow-head-size: ${failures} check(s) FAILED`)
  app.exit(failures === 0 ? 0 : 1)
})
