// Prompt 173 - UI-37 (display changes reach figures) and UI-30 (fit before the first paint), on a SYNTHETIC library in a lane-named temporary folder (never a user library).
// UI-37 reproduction: a crop of a lone image and a crop of a set channel are put in a figure; Min / Max / Gamma are changed on the lone image (updateDisplay) and on the channel
// (updateChannelAdjustments). The figure's own rows (cells, frames, heights) do not change, so nothing in the figure data says "redraw"; the image row the canvas re-resolves
// DOES change in every number the cell cache key holds (display numbers and last_edited_at), so a re-resolve is all that is needed. The cause in the renderer: My Figures stays
// mounted while another tab edits an image, `useFigurePanel` re-fetches on an `images` change only for a figure with a chart, and the crop-bitmap prefetch re-resolves the rows only
// when the cells / locks / figure change. The fix subscribes the prefetch to the `images` notification (figureOpenRefresh.ts); this test FAILS on the code before the fix (the
// wiring checks at the end: no subscription, no tick in the prefetch's dependencies). A locked figure renders its snapshot by design (checked: its key ignores the live numbers).
//   npx tsc -p tsconfig.scripts.json && npx electron out-scripts/scripts/verify-figure-display-refresh.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { createAnnotation } from '../src/main/db/annotationRepository'
import { createBlankPanel, getPanelWithContents, insertCropIntoCell } from '../src/main/db/figurePanelRepository'
import { updateDisplay } from '../src/main/db/imageRepository'
import { handleImageOnImageDrop, updateChannelAdjustments } from '../src/main/db/imageSetRepository'
import { resolveCropSourceImage } from '../src/main/db/cropBrowserRepository'
import { isLayoutVisible } from '../src/shared/figureLayout'
import { notifyDataChanged, subscribeDataChanged } from '../src/renderer/src/state/dataInvalidation'
import { FIGURE_SOURCE_TABLES, shouldFitOnOpen, subscribeFigureSources, type FitOnOpenState } from '../src/renderer/src/components/figures/figureOpenRefresh'
import type Database from 'better-sqlite3'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const root = path.join(__dirname, '..', '..')

async function makeTiff16(file: string, w: number, h: number, value: (x: number, y: number) => number): Promise<void> {
  const data = new Uint16Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = value(x, y)
  await sharp(data, { raw: { width: w, height: h, channels: 1 } }).toColourspace('grey16').tiff({ compression: 'none' }).toFile(file)
}
async function importOne(db: Database.Database, lib: string, file: string): Promise<string> {
  const r = await commitImport(db, lib, [{ path: file, fileSizeBytes: fs.statSync(file).size, hash: await sha256Stream(file), mimeType: 'image/tiff' }], null)
  if (r.importedCount !== 1) throw new Error(`import failed: ${file} ${JSON.stringify(r.failed)}`)
  return r.imageIds[0]
}
function addCrop(db: Database.Database, panelId: string, imageId: string): string {
  const ann = createAnnotation(db, { imageId, tool: 'rectangle', geometry: { x: 4, y: 4, width: 40, height: 20, rotationDeg: 0 } })
  const c = getPanelWithContents(db, panelId)!
  const groups = new Map(c.groups.map((g) => [g.id, g]))
  const cell = c.cells.filter((x) => x.content_type === 'empty' && isLayoutVisible(x, groups)).sort((a, b) => a.column_start - b.column_start)[0]
  insertCropIntoCell(db, cell.id, ann.id, 100)
  return ann.id
}
// the image half of the cell cache key (figureCellRender.ts cellFrameCacheKeyFor, unlocked branch)
const keyPart = (r: { orientation: number; last_edited_at: string; content_hash: string; display_min: number | null; display_max: number | null; display_gamma: number | null; inverted: number }): string =>
  `${r.orientation}:${r.last_edited_at}:${r.content_hash}:${r.display_min}:${r.display_max}:${r.display_gamma}:${r.inverted}`
const figureRows = (db: Database.Database, panelId: string): string => {
  const c = getPanelWithContents(db, panelId)!
  return JSON.stringify({ cells: c.cells, rows: c.rows, groups: c.groups })
}

async function run(): Promise<void> {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-173-refresh-'))
  const lib = path.join(base, 'lib')
  const src = path.join(base, 'src')
  fs.mkdirSync(lib)
  fs.mkdirSync(src)
  const db = openOrCreateProjectDatabase(lib)
  try {
    await makeTiff16(path.join(src, 'lone.tif'), 64, 32, (x) => 1000 + x * 500)
    await makeTiff16(path.join(src, 'chA.tif'), 64, 32, (x, y) => 2000 + y * 300)
    await makeTiff16(path.join(src, 'chB.tif'), 64, 32, (x) => 3000 + x * 200)
    const lone = await importOne(db, lib, path.join(src, 'lone.tif'))
    const chA = await importOne(db, lib, path.join(src, 'chA.tif'))
    const chB = await importOne(db, lib, path.join(src, 'chB.tif'))
    const drop = handleImageOnImageDrop(db, chB, chA)
    check(drop.ok === true, 'a two-channel set is made from two images')
    const fig = createBlankPanel(db, { parentId: null, title: 'Fig 173', numLanes: 3, notes: '', tagNames: [] }).id
    const loneCrop = addCrop(db, fig, lone)
    const chanCrop = addCrop(db, fig, chA)

    // ---- reproduce: lone image
    const before = resolveCropSourceImage(db, loneCrop)!
    const cellsBefore = figureRows(db, fig)
    await new Promise((r) => setTimeout(r, 5)) // a later last_edited_at
    updateDisplay(db, lone, { min: 1500, max: 20000, gamma: 0.8 })
    const after = resolveCropSourceImage(db, loneCrop)!
    check(figureRows(db, fig) === cellsBefore, 'lone image: a Min / Max / Gamma change leaves every figure row unchanged (nothing in the figure data says "redraw")')
    check(after.display_min === 1500 && after.display_max === 20000 && Math.abs((after.display_gamma ?? 0) - 0.8) < 1e-9, 'lone image: the re-resolved source row carries the new Min / Max / Gamma')
    check(keyPart(after) !== keyPart(before), 'lone image: the cell cache key of a RE-RESOLVED row differs, so the cell would re-render (candidate 2, the decode key, is not the cause)')

    // ---- reproduce: a set channel
    const chBefore = resolveCropSourceImage(db, chanCrop)!
    await new Promise((r) => setTimeout(r, 5))
    updateChannelAdjustments(db, [chA], { display_min: 2500, display_max: 9000, display_gamma: 1.5 })
    const chAfter = resolveCropSourceImage(db, chanCrop)!
    check(figureRows(db, fig) === cellsBefore, 'set channel: the change leaves every figure row unchanged')
    check(chAfter.display_min === 2500 && chAfter.display_max === 9000 && keyPart(chAfter) !== keyPart(chBefore), 'set channel: the re-resolved row and its cache key change')

    // ---- the trigger: an `images` notification re-resolves the figure's sources (and only that table is needed)
    let fired = 0
    const off = subscribeFigureSources(subscribeDataChanged, () => fired++)
    notifyDataChanged('images')
    check(fired === 1, 'an `images` change (display edit, Auto, Reset, Invert, undo / redo of them) reaches the figure canvas')
    notifyDataChanged('figure_cells')
    check(fired === 1, 'other tables keep their own refresh path (no extra re-resolve)')
    off()
    notifyDataChanged('images')
    check(fired === 1, 'unsubscribing (unmount / figure change) stops it')
    check(FIGURE_SOURCE_TABLES.includes('images'), 'the figure source tables include `images`')

    // ---- the renderer wiring (fails before the fix)
    const grid = fs.readFileSync(path.join(root, 'src', 'renderer', 'src', 'components', 'figures', 'FigureGridCanvas.tsx'), 'utf8')
    check(/subscribeFigureSources\(subscribeDataChanged, /.test(grid), 'FigureGridCanvas subscribes the crop-bitmap prefetch to the figure source tables')
    check(/\}, \[cropCells, lockSnapshots, panelId, sourcesTick\]\)/.test(grid), 'the prefetch re-runs (re-resolving every source row) when a source table changes')
    const render = fs.readFileSync(path.join(root, 'src', 'renderer', 'src', 'components', 'figures', 'figureCellRender.ts'), 'utf8')
    check(/snapshot \? JSON\.stringify\(snapshot\) : `\$\{sourceImage\.orientation\}:\$\{sourceImage\.last_edited_at\}:\$\{sourceImage\.content_hash\}:\$\{sourceImage\.display_min\}:\$\{sourceImage\.display_max\}:\$\{sourceImage\.display_gamma\}:\$\{sourceImage\.inverted\}`/.test(render), 'the cell cache key: the live numbers when unlocked, the lock snapshot when locked (a locked figure keeps its look, by design)')

    // ---- UI-30: fit once per opened figure, before paint, and never on the previous figure's contents
    const s: FitOnOpenState = { panelId: 'B', contentsPanelId: 'A', hasLayout: true, viewport: { width: 800, height: 600 }, footprint: { width: 400, height: 900 }, lastFittedPanelId: 'A' }
    check(!shouldFitOnOpen(s), 'UI-30: while figure A\'s contents are still shown after opening B, B is NOT fitted (the old code fitted A\'s size and marked B fitted)')
    check(shouldFitOnOpen({ ...s, contentsPanelId: 'B' }), 'UI-30: B is fitted once its own contents are loaded')
    check(!shouldFitOnOpen({ ...s, contentsPanelId: 'B', lastFittedPanelId: 'B' }), 'UI-30: only once (later renders keep the user\'s zoom)')
    check(!shouldFitOnOpen({ ...s, contentsPanelId: 'B', viewport: { width: 0, height: 600 } }) && !shouldFitOnOpen({ ...s, contentsPanelId: 'B', footprint: { width: 0, height: 900 } }), 'UI-30: not before the viewport and the footprint exist')
    check(!shouldFitOnOpen({ ...s, panelId: null }), 'UI-30: no figure, no fit')
    check(/useLayoutEffect\(\(\) => \{\s*if \(!panelId\) \{\s*lastFittedPanelIdRef\.current = null[\s\S]{0,400}shouldFitOnOpen\(/.test(grid), 'UI-30: the fit runs in a layout effect (before the browser paints) through shouldFitOnOpen')
  } finally {
    db.close()
    fs.rmSync(base, { recursive: true, force: true })
  }
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(async () => {
  try {
    await run()
    console.log(log.join('\n'))
    if (failures > 0) {
      console.log(`\n${failures} check(s) FAILED`)
      app.exit(1)
      return
    }
    console.log('\nAll checks passed')
    app.exit(0)
  } catch (error) {
    console.log(log.join('\n'))
    console.error(error)
    app.exit(1)
  }
})
