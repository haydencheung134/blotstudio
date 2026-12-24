// Prompt 234 (spec 10D AI-16, AI-21) - the app's background figure pictures for the AI assistant, in the REAL built app (out/main + out/renderer) on a temp user-data folder and a
// SYNTHETIC library (qaFixture: `Figure 2 - Quantification` with a crop row and a chart row; `Figure 3 - For the reviewer`, LOCKED here; 18 more small figures for Prepare):
//  1. access on and `Figures and charts` ticked: opening Figure 2 saves its picture after the quiet delay (>= 3 s), only that figure (the others wait for Prepare), in
//     <userData>/ai-figure-pictures/<library key>/ (PNG + JSON: fingerprint, saved-at UTC, pixel size, scale, name); long edge <= 1568, scale <= 2; the picture equals the
//     PNG export's own drawing (exportPanelToPng) at the same scale, compared pixel by pixel;
//  2. an edit (written, then undo + redo through the app, so the app's own change signal runs): the real MCP server says `older` before the app saves, then `current`
//     after the delay, and the new picture differs; while a mouse button is held (a drag) nothing is saved, after it is released the picture is saved;
//  3. the locked figure: opened, saved, equal to the export drawing at its scale;
//  4. Settings > AI assistants at 1280 x 800 and 1100 x 750: the fifth tick and `Prepare all figures now` (enabled only with access and the tick on), section layout;
//     unticking deletes the ai-figure-pictures folder; `Prepare all figures now` shows `Preparing figures: n of 20`, `Stop` stops (`Stopped: k of 20 ...`, k < 20 pictures),
//     a second run saves all 20 (`Figures prepared: 20 of 20.`); the library folder is byte-identical around Prepare (nothing written in the library);
//  5. a figure moved to the Recycle Bin loses its files at the next sweep; turning access off deletes the folder.
// QA_SHOTS=<folder> saves the Settings rows, the progress line and the saved pictures.
//   npm run build && npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-ai-figure-pictures.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, drawnTextProblems, launchRealApp, prepareRealApp, type RealApp, showSettingsPage } from './helpers/realApp'
import { hashTree, startServer, treeDifferences, type ServerSession } from './helpers/mcpHarness'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createBlankPanel, insertCropIntoCell, lockFigurePanel } from '../src/main/db/figurePanelRepository'
import { libraryKey } from '../src/main/aiFigurePictures/pictureFiles'

const SHOTS = process.env['QA_SHOTS'] ?? ''
const FIGURES_TICK = 'Figures and charts (a picture is saved each time a figure changes)'
const OLDER = "This picture is older than the figure's last change; open the figure in BlotStudio to refresh it."
const EXTRA_FIGURES = 18
const TOTAL_FIGURES = EXTRA_FIGURES + 2

const log: string[] = []
let failures = 0
function check(ok: boolean, what: string, detail = ''): void {
  log.push(`  ${ok ? 'ok  ' : 'FAIL'} ${what}${!ok && detail ? `: ${detail}` : ''}`)
  if (!ok) failures++
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), `${process.env['BS_TEMP_PREFIX'] ?? 'bs'}-234-figpics-`))
const ud = path.join(root, 'ud-normal')
prepareRealApp(ud)

type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const readJson = (file: string): J | null => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as J
  } catch {
    return null
  }
}

async function until(fn: () => boolean | Promise<boolean>, ms: number, step = 200): Promise<boolean> {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    if (await fn()) return true
    await new Promise((r) => setTimeout(r, step))
  }
  return Boolean(await fn())
}

async function seed(library: string, review: string): Promise<{ extra: string[] }> {
  const db = openOrCreateProjectDatabase(library)
  try {
    const crop = (db.prepare('SELECT id FROM annotations ORDER BY created_at, id LIMIT 1').get() as { id: string }).id
    const lock = lockFigurePanel(db, review)
    check(lock.ok, 'fixture: Figure 3 is locked', JSON.stringify(lock))
    const extra: string[] = []
    for (let i = 1; i <= EXTRA_FIGURES; i++) {
      const id = createBlankPanel(db, { parentId: null, title: `Extra figure ${String(i).padStart(2, '0')}`, numLanes: 3, notes: '', tagNames: [] }).id
      const panel = db.prepare('SELECT column_widths_json FROM figure_panels WHERE id = ?').get(id) as { column_widths_json: string }
      const cell = db.prepare('SELECT fc.id FROM figure_cells fc JOIN figure_rows fr ON fr.id = fc.row_id WHERE fr.panel_id = ? AND fc.column_start = 1 ORDER BY fr.row_order LIMIT 1').get(id) as { id: string }
      insertCropIntoCell(db, cell.id, crop, (JSON.parse(panel.column_widths_json) as number[])[1])
      extra.push(id)
    }
    return { extra }
  } finally {
    db.close()
  }
}

async function openFigure(a: RealApp, startsWith: string): Promise<boolean> {
  await a.clickEl(`b => (b.textContent || '').trim() === 'My Figures'`)
  await a.sleep(500)
  const ok = await a.js<boolean>(`(() => { const rows = [...document.querySelectorAll('.bs-tree-cell--name')].filter((e) => (e.textContent || '').trim().startsWith(${JSON.stringify(startsWith)})); if (!rows[0]) return false; rows[0].click(); return true })()`)
  await a.sleep(800)
  return ok
}

async function rawPixels(png: Buffer): Promise<{ data: Buffer; width: number; height: number }> {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height }
}

// the saved picture against exportPanelToPng at the saved scale, drawn now in the renderer (the PNG export's own code)
async function compareWithExport(a: RealApp, dir: string, figureId: string, what: string): Promise<void> {
  const meta = readJson(path.join(dir, `${figureId}.json`))
  const png = fs.readFileSync(path.join(dir, `${figureId}.png`))
  const manual = await a.js<{ png: string; width: number; height: number; scale: number } | null>(`window.__BS_AI_FIGURE_TEST.exportAt(${JSON.stringify(figureId)}, ${Number(meta?.scale)})`)
  if (!manual || !meta) {
    check(false, `${what}: the export drawing at the saved scale`, 'no export')
    return
  }
  const x = await rawPixels(png)
  const y = await rawPixels(Buffer.from(manual.png, 'base64'))
  let maxDiff = 0
  if (x.width === y.width && x.height === y.height) for (let i = 0; i < x.data.length; i++) maxDiff = Math.max(maxDiff, Math.abs(x.data[i] - y.data[i]))
  check(x.width === y.width && x.height === y.height && maxDiff <= 1, `${what}: the saved picture equals the PNG export's drawing at the same scale ${meta.scale} (${x.width} x ${x.height}; ${maxDiff === 0 ? 'pixel-equal' : `max difference ${maxDiff} grey level`})`, `${x.width}x${x.height} vs ${y.width}x${y.height}, max diff ${maxDiff}`)
  check(Math.max(x.width, x.height) <= 1568 && meta.scale > 0 && meta.scale <= 2 && meta.width === x.width && meta.height === x.height, `${what}: long edge ${Math.max(x.width, x.height)} <= 1568, scale ${meta.scale} <= 2, the note names the pixel size`)
}

const press = (a: RealApp, label: string): Promise<boolean> => a.clickEl(`(b) => b.textContent.trim() === ${JSON.stringify(label)}`, '#bs-settings-ai button')
const buttonDisabled = (a: RealApp, label: string): Promise<boolean | null> =>
  a.js(`(() => { const b = [...document.querySelectorAll('#bs-settings-ai button')].find((x) => x.textContent.trim() === ${JSON.stringify(label)}); return b ? b.disabled : null })()`)
const progressText = (a: RealApp): Promise<string> => a.js<string>(`document.querySelector('#bs-settings-ai .bs-ai-prepare-progress')?.innerText ?? ''`)
const tickFigures = (a: RealApp): Promise<boolean> => a.clickEl(`(l) => l.innerText.trim() === ${JSON.stringify(FIGURES_TICK)}`, '#bs-settings-ai [aria-label="What assistants can use"] label')
const figuresTicked = (a: RealApp): Promise<boolean> =>
  a.js<boolean>(`[...document.querySelectorAll('#bs-settings-ai [aria-label="What assistants can use"] label')].find((l) => l.innerText.trim() === ${JSON.stringify(FIGURES_TICK)})?.querySelector('input').checked === true`)

async function settingsShot(a: RealApp, name: string): Promise<void> {
  if (!SHOTS) return
  await a.js(`document.querySelector('#bs-settings-ai [aria-label="What assistants can use"]')?.scrollIntoView({ block: 'center' })`)
  const box = await a.js<{ x: number; y: number; width: number; height: number }>(`(() => { const b = document.querySelector('.bs-settings-modal').getBoundingClientRect(); return { x: Math.max(0, Math.floor(b.left)), y: Math.max(0, Math.floor(b.top)), width: Math.ceil(Math.min(b.width, window.innerWidth - b.left)), height: Math.ceil(Math.min(b.height, window.innerHeight - b.top)) } })()`)
  await a.shot(path.join(SHOTS, `${name}.png`), box)
}

async function setSize(a: RealApp, w: number, h: number): Promise<void> {
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(w, h)
  check((await a.js<number>('window.innerWidth')) === w && (await a.js<number>('window.innerHeight')) === h && !a.win.isMaximized(), `window is ${w} x ${h}, not maximised`)
}

async function figureSection(a: RealApp, size: string): Promise<void> {
  await a.js(`document.querySelector('#bs-settings-ai [aria-label="What assistants can use"]')?.scrollIntoView({ block: 'center' })`)
  await a.sleep(300)
  const problems = (await drawnTextProblems(a, '#bs-settings-ai [aria-label="What assistants can use"]')).filter((p) => !p.includes('is not inside the window'))
  check(problems.length === 0, `${size}: the ticks and Prepare row: text 12 px or larger, 4.5:1, nothing cut off`, problems.slice(0, 3).join(' | '))
  const inside = await a.js<boolean>(`(() => { const m = document.querySelector('.bs-settings-modal').getBoundingClientRect(); const b = [...document.querySelectorAll('#bs-settings-ai .bs-ai-prepare button')]; return b.length > 0 && b.every((x) => { const r = x.getBoundingClientRect(); return r.width > 0 && r.left >= m.left && r.right <= m.right }) })()`)
  check(inside, `${size}: Prepare all figures now is inside the Settings window`)
  const below = await a.js<boolean>(`(() => { const labels = [...document.querySelectorAll('#bs-settings-ai [aria-label="What assistants can use"] label')]; const last = labels[labels.length - 1].getBoundingClientRect(); const btn = document.querySelector('#bs-settings-ai .bs-ai-prepare button').getBoundingClientRect(); return btn.top >= last.bottom - 1 && btn.top - last.bottom < 30 })()`)
  check(below, `${size}: Prepare all figures now sits right under the Figures and charts tick`)
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  const fx = await buildFixture(root)
  const { extra } = await seed(fx.library, fx.figures.review)
  const settingsFile = path.join(ud, 'settings.json')
  fs.writeFileSync(settingsFile, JSON.stringify({ ...(readJson(settingsFile) ?? {}), aiAccessEnabled: true, aiAllow: { figures: true } }))
  const dir = path.join(ud, 'ai-figure-pictures', libraryKey(fx.library))
  // Prompt 263 (FL-3): a figure also has <id>.large.png (up to 4096 px) beside <id>.png: one picture per figure is counted
  const pngCount = (): number => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.png') && !f.endsWith('.large.png')).length : 0)
  const metaOf = (id: string): J | null => readJson(path.join(dir, `${id}.json`))

  const a = await launchRealApp(root)
  await a.size(1280, 800)
  let server: ServerSession | null = null
  try {
    log.push('1. opening a figure saves its picture after the quiet delay')
    const chart = fx.figures.chart
    const opened = Date.now()
    check(await openFigure(a, 'Figure 2'), 'Figure 2 (crop row + chart row) opens')
    check(await until(() => metaOf(chart) !== null, 20000), 'its picture and note appear in <userData>/ai-figure-pictures/<library key>/')
    const firstMeta = metaOf(chart)
    const after = firstMeta ? Date.parse(firstMeta.savedAt) - opened : 0
    check(after >= 2800, `not before the quiet delay (${after} ms after the figure opened, >= 3 s)`)
    check(typeof firstMeta?.fingerprint === 'string' && firstMeta.figureName === 'Figure 2 - Quantification' && /Z$/.test(firstMeta.savedAt) && firstMeta.width > 0, 'the note: fingerprint, saved-at (UTC), pixel size, figure name', JSON.stringify(firstMeta))
    check(pngCount() === 1, `only the figure on screen is saved (others wait for Prepare): ${pngCount()} picture(s)`)
    check(!fs.readdirSync(fx.library).some((f) => /ai-figure|\.png$/i.test(f)), 'nothing of it in the library folder')
    // Prompt 263 (FL-3): the large picture beside it, named in the note, at most 4096 px, larger than the standard one, drawn by the same export code
    const big = fs.existsSync(path.join(dir, `${chart}.large.png`)) ? await sharp(fs.readFileSync(path.join(dir, `${chart}.large.png`))).metadata() : null
    check(big !== null && firstMeta?.large?.width === big.width && firstMeta?.large?.height === big.height && Math.max(big.width ?? 0, big.height ?? 0) <= 4096 && (big.width ?? 0) > (firstMeta?.width ?? 0) && (firstMeta?.large?.scale ?? 99) <= 6, `the large picture (FL-3) is saved beside it and named in the note: ${big?.width} x ${big?.height}, scale ${firstMeta?.large?.scale}`, JSON.stringify(firstMeta?.large))
    await compareWithExport(a, dir, chart, 'Figure 2 (chart)')
    if (SHOTS) fs.copyFileSync(path.join(dir, `${chart}.png`), path.join(SHOTS, '03-saved-figure-2-chart.png'))

    log.push('2. the server: current; an edit makes it older until the app saves again; nothing is saved during a drag')
    server = await startServer({ userData: ud })
    let r = await server.callRaw('view_figure', { figureId: chart })
    check(!r.isError && r.images.length === 1 && (r.json as J)?.captions?.[0]?.status === 'current', 'view_figure: the saved picture, `current`', JSON.stringify(r.json).slice(0, 200))
    const cells = await a.js<Array<{ id: string; content_type: string }>>(`window.api.figurePanels.get(${JSON.stringify(chart)}).then((c) => c.cells.map((x) => ({ id: x.id, content_type: x.content_type })))`)
    const empty = cells.filter((c) => c.content_type === 'empty')
    const editText = async (cellId: string, text: string): Promise<void> => {
      await a.js(`window.api.figurePanels.updateCellText(${JSON.stringify(cellId)}, ${JSON.stringify(text)}, '[]')`)
      // undo + redo through the app (Ctrl+Z, Ctrl+Shift+Z): the edit stays, and the app's own change signal runs as for any edit
      await a.js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))`)
      await a.sleep(400)
      await a.js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, shiftKey: true, bubbles: true }))`)
    }
    const savedBefore = firstMeta?.savedAt
    const pngBefore = fs.readFileSync(path.join(dir, `${chart}.png`))
    await editText(empty[0].id, 'Edited for the assistant')
    const edited = Date.now()
    r = await server.callRaw('view_figure', { figureId: chart })
    const cap = (r.json as J)?.captions?.[0] as J | undefined
    check(!r.isError && r.images.length === 1 && cap?.status === 'older' && cap?.note === OLDER, 'right after an edit (before the app saves): the older picture with the older-picture text', JSON.stringify(cap).slice(0, 300))
    check(await until(() => metaOf(chart)?.savedAt !== savedBefore, 20000), 'the app saves the figure again after the edit')
    const second = metaOf(chart)
    check(second !== null && Date.parse(second.savedAt) - edited >= 2500, `the new picture waited for the quiet delay (${second ? Date.parse(second.savedAt) - edited : '?'} ms)`)
    check(!fs.readFileSync(path.join(dir, `${chart}.png`)).equals(pngBefore), 'the new picture differs (the edited text is drawn)')
    r = await server.callRaw('view_figure', { figureId: chart })
    check((r.json as J)?.captions?.[0]?.status === 'current', 'view_figure: `current` again', JSON.stringify(r.json).slice(0, 200))
    await compareWithExport(a, dir, chart, 'Figure 2 after the edit')
    // a drag: a mouse button held
    await a.js(`window.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))`)
    const savedHeld = metaOf(chart)?.savedAt
    await editText(empty[1].id, 'Second edit during a drag')
    await a.sleep(6500)
    check(metaOf(chart)?.savedAt === savedHeld && (await a.js<J>('window.__BS_AI_FIGURE_TEST.state()')).pointerHeld === true, 'while a mouse button is held (a drag) nothing is saved, 6 s after the edit')
    await a.js(`window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))`)
    check(await until(() => metaOf(chart)?.savedAt !== savedHeld, 15000), 'after the button is released the figure is saved')

    log.push('3. the locked figure')
    check(await openFigure(a, 'Figure 3'), 'Figure 3 (locked) opens')
    check(await until(() => metaOf(fx.figures.review) !== null, 20000), 'the locked figure\'s picture is saved')
    await compareWithExport(a, dir, fx.figures.review, 'Figure 3 (locked)')
    if (SHOTS) fs.copyFileSync(path.join(dir, `${fx.figures.review}.png`), path.join(SHOTS, '04-saved-figure-3-locked.png'))
    r = await server.callRaw('view_figure', { figureId: fx.figures.review })
    check((r.json as J)?.captions?.[0]?.status === 'current', 'view_figure on the locked figure: current')

    log.push('4. Settings > AI assistants: the fifth tick, Prepare all figures now, Stop')
    await a.clickEl(`(b) => b.getAttribute('aria-label') === 'Settings'`, 'button')
    check(await a.waitFor(`document.querySelector('.bs-settings-modal') !== null`, 8000), 'Settings opens')
    check(await showSettingsPage(a, 'AI assistants'), 'Settings shows its AI assistants page')
    check(await figuresTicked(a), `the tick \`${FIGURES_TICK}\` is shown, ticked (settings.json)`)
    check((await buttonDisabled(a, 'Prepare all figures now')) === false, 'Prepare all figures now is enabled (access and the tick on)')
    for (const [w, h] of [[1280, 800], [1100, 750]] as const) {
      await setSize(a, w, h)
      await figureSection(a, `${w} x ${h}`)
      await settingsShot(a, `01-settings-rows-${w}x${h}`)
    }
    await setSize(a, 1280, 800)
    await tickFigures(a)
    check(await until(() => readJson(settingsFile)?.aiAllow?.figures === false, 5000), 'unticking writes aiAllow.figures: false')
    check(await until(() => !fs.existsSync(path.join(ud, 'ai-figure-pictures')), 5000), 'unticking deletes the whole ai-figure-pictures folder')
    check((await buttonDisabled(a, 'Prepare all figures now')) === true, 'with the tick off Prepare all figures now is disabled')
    r = await server.callRaw('view_figure', { figureId: chart })
    check(r.isError && (r.content[0]?.text ?? '') === 'Figures and charts are turned off in BlotStudio Settings > AI assistants.', 'the server: Figures and charts are turned off', r.content[0]?.text ?? '')
    await settingsShot(a, '01-settings-rows-unticked-1280x800')
    await a.sleep(4000) // nothing pending: the background saver is quiet
    const libBefore = hashTree(fx.library)
    // Prompt 240 (Rev 309 AI-21, deliberately changed: this used to press `Prepare all figures now` by hand): ticking `Figures and charts` again starts Prepare by itself
    await tickFigures(a)
    check(await until(() => readJson(settingsFile)?.aiAllow?.figures === true, 5000), 'ticked again: aiAllow.figures is true in settings.json')
    check(await until(async () => Number(/^Preparing figures: (\d+) of 20$/.exec(await progressText(a))?.[1] ?? -1) >= 2, 20000, 50), `the progress line counts: \`${await progressText(a)}\``)
    await settingsShot(a, '02-progress-line')
    await a.js(`window.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))`) // hold the mouse so the next figure waits, then Stop
    check(await press(a, 'Stop'), '`Stop` is shown while preparing and was pressed')
    await a.js(`window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))`)
    check(await until(async () => /^Stopped: \d+ of 20 figures prepared\.$/.test(await progressText(a)), 15000), `Stop stops: \`${await progressText(a)}\``)
    const stoppedAt = Number(/^Stopped: (\d+)/.exec(await progressText(a))?.[1] ?? -1)
    check(stoppedAt >= 2 && stoppedAt < TOTAL_FIGURES && pngCount() === stoppedAt, `pictures saved when stopped: ${pngCount()} (the line says ${stoppedAt}), fewer than ${TOTAL_FIGURES}`)
    await settingsShot(a, '02-progress-stopped')
    await press(a, 'Prepare all figures now')
    check(await until(async () => (await progressText(a)) === `Figures prepared: ${TOTAL_FIGURES} of ${TOTAL_FIGURES}.`, 90000), `a second run prepares every figure: \`${await progressText(a)}\``)
    check(pngCount() === TOTAL_FIGURES && [chart, fx.figures.review, ...extra].every((id) => metaOf(id) !== null), `every figure of the library has a picture (${pngCount()} of ${TOTAL_FIGURES})`)
    await settingsShot(a, '02-progress-done')
    const diffs = treeDifferences(libBefore, hashTree(fx.library))
    check(diffs.length === 0, 'no file in the library changed while Prepare saved every figure', diffs.join(', '))

    log.push('5. a figure in the Recycle Bin loses its files; access off deletes the folder')
    await a.clickEl(`(b) => b.textContent.trim() === 'Close'`, 'button')
    await a.js(`window.api.filesystem.archive(${JSON.stringify(extra[0])})`)
    await a.js(`window.api.aiAssistants.sweepFigurePictures()`)
    check(metaOf(extra[0]) === null && !fs.existsSync(path.join(dir, `${extra[0]}.png`)) && pngCount() === TOTAL_FIGURES - 1, 'the binned figure\'s picture and note are gone, the others stay')
    await a.clickEl(`(b) => b.getAttribute('aria-label') === 'Settings'`, 'button')
    await a.waitFor(`document.querySelector('.bs-settings-modal') !== null`, 8000)
    await showSettingsPage(a, 'AI assistants')
    await a.js(`document.querySelector('#bs-settings-ai input[type=checkbox]').click()`)
    check(await until(() => readJson(settingsFile)?.aiAccessEnabled === false && !fs.existsSync(path.join(ud, 'ai-figure-pictures')), 5000), 'turning access off deletes the ai-figure-pictures folder')
  } finally {
    if (server) await server.close()
  }
}

async function main(): Promise<void> {
  try {
    if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true })
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-ai-figure-pictures: all checks passed' : `verify-ai-figure-pictures: ${failures} FAILED`)
  if (process.env['BS_VERIFY_LOG']) fs.writeFileSync(process.env['BS_VERIFY_LOG'], log.join('\n') + '\n')
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
