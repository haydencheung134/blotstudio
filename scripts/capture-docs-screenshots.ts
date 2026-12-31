// Tutorial website pictures (spec Rev 338 GH-S2): the REAL built app on a synthetic sample library (a temp folder named `Demo library`, made by the same helpers the tutorial uses; no personal paths or names),
// the light theme, a 1280 x 800 window, one picture per view the tutorial pages show. PNG into docs/images/tutorial/, each at most 400 KB (an interface picture is reduced to a palette PNG when it is larger).
// Take them again after a change to the screens:   npm run build   then   npm run verify -- --only capture-docs-screenshots --timeout 400        (about 2 minutes)
//   BS_DOCS_OUT=<folder>: write them there instead.   BS_DOCS_ONLY=a,b: only these.   BS_ANIMATION_SPEED=standard|relaxed|slow: any speed gives the same pictures; not set = Relaxed, as a new
//   user has it, so the Settings picture shows the default. Start it through the runner: it deletes its compile folder at the end of every run, and Electron started by hand on the
//   deleted file waits behind an error window and prints nothing (spec Rev 358 FX-7).
// A picture whose view cannot be reached is reported and skipped; the others are still written. The run fails when a picture could not be taken or when the window shows a user name or a user-folder path.
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createBlankPanel, insertCropIntoCell, applyCellStylePatches, getPanelWithContents } from '../src/main/db/figurePanelRepository'
import { createQuantRegion, setQuantGroups } from '../src/main/db/quantificationRepository'
import { addSampleKey } from '../src/main/db/sampleKeyRepository'
import { SAMPLE_CONTENT_HEIGHT, SAMPLE_CONTENT_WIDTH, SAMPLE_MARGIN_X, SAMPLE_MARGIN_Y } from '../src/main/tutorial/samplePixels'
import { SAMPLE_ROWS_B, sampleRowRect } from '../src/shared/tutorialSample'
import { buildSampleLibrary, type SampleLibrary } from '../src/main/tutorial/sampleLibrary'
import { buildProblem, launchRealApp, prepareRealApp, showSettingsPage, type RealApp } from './helpers/realApp'

const MAX_BYTES = 400 * 1024
const MAX_WIDTH = 1600
const OUT = path.resolve(process.env['BS_DOCS_OUT'] ?? 'docs/images/tutorial')

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-docs-site-'))
const library = path.join(root, 'Demo library')
const started = Date.now()
let failures = 0
function check(cond: boolean, label: string, detail = ''): void {
  // printed at once: a run that is stopped still says how far it got
  console.log(`${String(Math.round((Date.now() - started) / 1000)).padStart(4)} s  ${cond ? 'ok  ' : 'FAIL'} ${label}${!cond && detail ? `: ${detail}` : ''}`)
  if (!cond) failures++
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const press = (a: RealApp, predicate: string, selector?: string): Promise<boolean> => a.clickEl(predicate, selector)
const byText = (text: string): string => `(b) => (b.textContent || '').trim() === ${JSON.stringify(text)}`
const byLabel = (label: string): string => `(b) => (b.getAttribute('aria-label') || '') === ${JSON.stringify(label)}`

interface Shot {
  name: string // docs/images/tutorial/<name>.png
  target: string // a selector that must be on screen
  prepare: (a: RealApp) => Promise<void>
  crop?: string // a selector: the picture is cut to this element
  cropPad?: number
  scope?: string // the privacy check reads only this element (a picture cut to it shows nothing else)
}

let lib: SampleLibrary
const bRegions: string[] = []

const closeAll = async (a: RealApp): Promise<void> => {
  for (let i = 0; i < 3; i++) {
    a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
    a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
    await a.sleep(300)
  }
  // a window that does not take Esc (the Recycle Bin, the help page) is closed by its own button
  for (let i = 0; i < 3; i++) {
    const open = await a.js<boolean>(`document.querySelector('.bs-modal-overlay') !== null`)
    if (!open) break
    await press(a, `(b) => (b.getAttribute('aria-label') || '') === 'Close' || (b.textContent || '').trim() === 'Close'`, '.bs-modal-overlay button')
    await a.sleep(300)
  }
}
const openTreeItem = async (a: RealApp, name: string): Promise<void> => {
  await a.js(
    `(() => { const e = document.querySelector('[data-tree-name=${JSON.stringify(name)}] .bs-tree-name'); if (e) e.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })) })()`
  )
}
// a page that is not there fails its picture (it used to show the page before it again)
const settingsPage = async (a: RealApp, title: string): Promise<void> => {
  if (!(await showSettingsPage(a, title))) throw new Error(`Settings has no page ${title}`)
}
const gotoTab = async (a: RealApp, tab: string): Promise<void> => {
  await press(a, byText(tab), '.bs-topbar-tabs button')
  await a.sleep(900)
}
const openImage = async (a: RealApp, name: string): Promise<void> => {
  await closeAll(a)
  await gotoTab(a, 'Prepare')
  await a.js(`(() => { for (const n of ['Sample folder']) { const r = document.querySelector('[data-tree-name="' + n + '"] .bs-tree-disclosure'); if (r) r.click() } })()`)
  await openTreeItem(a, name)
  await a.waitFor(`document.querySelector('.bs-image-canvas-stack') !== null`, 15000)
  await press(a, byText('Fit'))
  await a.sleep(1500)
}
const openFigure = async (a: RealApp, title: string): Promise<void> => {
  await closeAll(a)
  await gotoTab(a, 'Assemble')
  await a.waitFor(`[...document.querySelectorAll('.bs-tree-cell--name')].some((e) => (e.textContent || '').trim().startsWith(${JSON.stringify(title)}))`, 15000)
  await a.js(`(() => { const r = [...document.querySelectorAll('.bs-tree-cell--name')].filter((e) => (e.textContent || '').trim().startsWith(${JSON.stringify(title)})); r[0].click() })()`)
  await a.waitFor(`document.querySelector('.bs-figure-grid-canvas') !== null`, 15000)
  await a.sleep(2200)
}
const clickAt = async (a: RealApp, x: number, y: number, shift = false): Promise<void> => {
  const wc = a.win.webContents
  const modifiers: Array<'shift'> = shift ? ['shift'] : []
  wc.sendInputEvent({ type: 'mouseMove', x: Math.round(x), y: Math.round(y), modifiers })
  await a.sleep(60)
  wc.sendInputEvent({ type: 'mouseDown', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1, modifiers })
  wc.sendInputEvent({ type: 'mouseUp', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1, modifiers })
  await a.sleep(400)
}
const gridCell = async (a: RealApp, col: number, row: number): Promise<{ x: number; y: number }> =>
  a.js(`(() => { const c = document.querySelector('.bs-figure-grid-canvas'); const b = c.getBoundingClientRect(); const n = (s) => (s ? s.split(',').map(Number) : []); const cx = n(c.dataset.columnCenters); const ry = n(c.dataset.rowCenters); return { x: b.left + cx[${col}], y: b.top + ry[${row}] } })()`)

const SHOTS: Shot[] = [
  {
    name: 'start-page',
    target: '[data-testid="welcome-page"]', // Prompt 322 (WN-1): the start page is the welcome page in Prepare (it replaced the workflow map)
    async prepare(a) {
      await closeAll(a)
      await gotoTab(a, 'Prepare')
      await press(a, `(b) => b.getAttribute('aria-label') === 'Collapse Import'`, 'button')
      await a.sleep(600)
    }
  },
  {
    name: 'welcome-page',
    target: '[data-testid="welcome-page"]',
    async prepare(a) {
      await closeAll(a)
      await press(a, `(b) => b.getAttribute('data-testid') === 'topbar-home'`, 'button')
      await a.sleep(1200)
    }
  },
  {
    name: 'assemble-landing',
    target: '[data-testid="assemble-landing"]',
    async prepare(a) {
      await closeAll(a)
      await gotoTab(a, 'Assemble')
      await a.sleep(900)
    }
  },
  {
    name: 'tour-list',
    target: '.bs-modal-overlay',
    async prepare(a) {
      await closeAll(a)
      await press(a, byLabel('Help'), '.bs-topbar-help')
      await a.waitFor(`document.body.innerText.includes('Start the tutorial?')`, 8000)
      await a.sleep(700)
    },
    crop: '.bs-modal-overlay .bs-modal'
  },
  {
    name: 'image-library',
    target: '.bs-tree-row[data-tree-name="Sample blot A (actin).png"]',
    async prepare(a) {
      await closeAll(a)
      await gotoTab(a, 'Prepare')
      await a.js(`(() => { for (const n of ['Sample folder', 'Sample set F']) { const r = document.querySelector('[data-tree-name="' + n + '"] .bs-tree-disclosure'); if (r) r.click() } })()`)
      await a.sleep(800)
    }
  },
  {
    name: 'image-open',
    target: '.bs-image-canvas-stack',
    async prepare(a) {
      await openImage(a, 'Sample blot A (actin).png')
    }
  },
  {
    name: 'image-set-channels',
    target: '.bs-channels-panel',
    async prepare(a) {
      await closeAll(a)
      await gotoTab(a, 'Prepare')
      await openTreeItem(a, 'Sample set F')
      await a.waitFor(`document.querySelector('.bs-channels-panel') !== null && document.querySelector('.bs-image-canvas-stack') !== null`, 15000)
      await press(a, byText('Fit'))
      await a.sleep(1800)
    }
  },
  {
    name: 'display-adjustments',
    target: '.bs-adjustments-panel, [class*="adjustments"]',
    async prepare(a) {
      await openImage(a, 'Sample blot A (actin).png')
    }
  },
  {
    name: 'quantify-regions',
    target: '.bs-image-canvas-stack',
    async prepare(a) {
      await openImage(a, 'Sample blot B (target).png')
      await press(a, byText('Quantify'), '.bs-crop-toolbar button')
      await a.sleep(2500)
    }
  },
  {
    name: 'quantify-groups',
    target: '.bs-quant-inspector',
    async prepare(a) {
      await a.sleep(600)
      await a.js(`(() => { const e = document.querySelector('.bs-quant-inspector'); if (e) e.scrollIntoView() })()`)
      await a.sleep(500)
    }
  },
  {
    name: 'quantify-statistics',
    target: '.bs-quant-stats, [class*="QuantStat"], [class*="quant-stat"]',
    async prepare(a) {
      await a.js(`(() => { const h = [...document.querySelectorAll('*')].find((e) => e.children.length === 0 && (e.textContent || '').trim() === 'Statistics'); if (h) h.scrollIntoView({ block: 'start' }) })()`)
      await a.sleep(800)
    }
  },
  {
    name: 'mw-marker-toolbar',
    target: '.bs-image-canvas-stack',
    async prepare(a) {
      await openImage(a, 'Sample blot E (ladder).png')
      if (await a.js<boolean>(`document.querySelector('.bs-quant-inspector') !== null`)) await press(a, byText('Quantify'), '.bs-crop-toolbar button')
      await a.sleep(600)
      await press(a, (`(b) => (b.textContent || '').trim().startsWith('MW marker')`), '.bs-crop-toolbar button')
      await a.sleep(900)
    }
  },
  {
    name: 'figure-builder',
    target: '.bs-figure-grid-finish-wrap',
    async prepare(a) {
      await openFigure(a, 'Sample figure')
    }
  },
  {
    name: 'figure-cell-size',
    target: '.bs-figure-grid-canvas',
    async prepare(a) {
      await openFigure(a, 'Sample key figure')
      const p = await gridCell(a, 1, 0)
      await clickAt(a, p.x, p.y)
      const q = await gridCell(a, 2, 0)
      await clickAt(a, q.x, q.y, true)
      await press(a, byLabel('Cell size'))
      await a.sleep(900)
    }
  },
  {
    // Prompt 324 (SY-2): the symbols are the Shapes tab's `Symbols` group now (the picture keeps its name for the docs that show it)
    name: 'figure-insert-symbol',
    target: '[data-symbols-group]',
    async prepare(a) {
      await closeAll(a)
      const p = await gridCell(a, 1, 1)
      await clickAt(a, p.x, p.y)
      await a.js(`document.getElementById('bs-trend-shapes-tab')?.click()`)
      await a.sleep(500)
      await a.js(`document.querySelector('[data-symbols-group]')?.scrollIntoView({ block: 'center' })`)
      await a.sleep(500)
    }
  },
  {
    name: 'figure-sample-key',
    target: '.bs-figure-grid-canvas',
    async prepare(a) {
      await closeAll(a)
      await openFigure(a, 'Sample key figure')
    }
  },
  {
    name: 'finish-menu',
    target: '.bs-figure-grid-export-menu',
    async prepare(a) {
      await openFigure(a, 'Sample figure')
      await press(a, byLabel('Finish options'), '.bs-figure-grid-finish-wrap button')
      await a.waitFor(`document.querySelector('.bs-figure-grid-export-menu')`, 6000)
      await a.sleep(500)
    }
  },
  {
    name: 'gallery',
    target: '.bs-gallery',
    async prepare(a) {
      await closeAll(a)
      await gotoTab(a, 'Gallery')
      await a.waitFor(`document.querySelector('.bs-gallery') !== null`, 10000)
      await a.sleep(3500)
    }
  },
  {
    name: 'settings-appearance',
    target: '.bs-settings-modal',
    async prepare(a) {
      await closeAll(a)
      await settingsPage(a, 'Appearance')
      await a.sleep(600)
    },
    crop: '.bs-settings-modal'
  },
  {
    name: 'settings-ai-assistants',
    target: '.bs-settings-modal',
    async prepare(a) {
      await settingsPage(a, 'AI assistants')
      await a.sleep(600)
    },
    crop: '.bs-settings-modal'
  },
  {
    name: 'settings-shortcuts',
    target: '.bs-settings-modal',
    async prepare(a) {
      await settingsPage(a, 'Keyboard shortcuts')
      await a.sleep(600)
    },
    crop: '.bs-settings-modal'
  },
  {
    name: 'settings-save', // the page `Export` (Prompt 343; the picture keeps its name for the docs that show it)
    target: '.bs-settings-modal',
    async prepare(a) {
      await settingsPage(a, 'Export')
      await a.sleep(600)
    },
    crop: '.bs-settings-modal'
  },
  {
    name: 'settings-import',
    target: '.bs-settings-modal',
    async prepare(a) {
      await settingsPage(a, 'Import')
      await a.sleep(600)
    },
    crop: '.bs-settings-modal'
  },
  {
    name: 'settings-display',
    target: '.bs-settings-modal',
    async prepare(a) {
      await settingsPage(a, 'Display')
      await a.sleep(600)
    },
    crop: '.bs-settings-modal'
  },
  {
    name: 'search-library',
    target: '[role="dialog"], .bs-search-modal, .bs-modal',
    async prepare(a) {
      await closeAll(a)
      await press(a, byLabel('Search library'))
      await a.sleep(900)
      await a.js(`(() => { const i = document.activeElement; if (i && i.tagName === 'INPUT') { const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; s.call(i, 'actin'); i.dispatchEvent(new Event('input', { bubbles: true })) } })()`)
      await a.sleep(1200)
    }
  },
  {
    name: 'recycle-bin',
    target: '.bs-trash-modal',
    async prepare(a) {
      await closeAll(a)
      await press(a, byLabel('Recycle Bin'))
      await a.sleep(1200)
    }
  },
  {
    name: 'convert-with-ai',
    target: '[role="dialog"], .bs-modal',
    async prepare(a) {
      await closeAll(a)
      await gotoTab(a, 'Prepare')
      await a.js(`(() => { const e = document.querySelector('[data-tree-name="Sample blot A (actin).png"]'); if (e) { const b = e.getBoundingClientRect(); e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: b.left + 60, clientY: b.top + 8 })) } })()`)
      await a.sleep(700)
      await press(a, (`(b) => (b.textContent || '').trim().startsWith('Convert to figure with AI')`))
      await a.sleep(1000)
    }
  },
  {
    name: 'tree-menu',
    target: '[role="menu"]',
    async prepare(a) {
      await closeAll(a)
      await gotoTab(a, 'Prepare')
      await a.js(`(() => { const e = document.querySelector('[data-tree-name="Sample blot A (actin).png"]'); if (e) { const b = e.getBoundingClientRect(); e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: b.left + 60, clientY: b.top + 8 })) } })()`)
      await a.sleep(800)
    }
  },
  {
    name: 'tour-card',
    target: '.bs-tutorial-card',
    async prepare(a) {
      await closeAll(a)
      await press(a, byLabel('Help'), '.bs-topbar-help')
      await a.waitFor(`document.body.innerText.includes('Start the tutorial?')`, 8000)
      await a.sleep(500)
      await press(a, `(b) => (b.textContent || '').includes('The basics')`, '.bs-modal-overlay button')
      await a.waitFor(`document.querySelector('.bs-tutorial-card') !== null`, 40000)
      await a.sleep(3500)
    },
    crop: '.bs-tutorial-card',
    scope: '.bs-tutorial-card'
  }
]

// no user name, user folder or temp path in what the window shows
async function privacyProblems(a: RealApp, scope?: string): Promise<string[]> {
  const text = await a.js<string>(
    `(() => { const r = ${scope ? `document.querySelector(${JSON.stringify(scope)})` : 'document.body'}; return r.innerText + ' ' + [...r.querySelectorAll('[title],[aria-label],input')].map((e) => (e.getAttribute('title') || '') + ' ' + (e.getAttribute('aria-label') || '') + ' ' + (e.value || '')).join(' ') })()`
  )
  const lower = text.toLowerCase()
  const bad: string[] = []
  const user = os.userInfo().username.toLowerCase()
  if (user.length >= 3 && lower.includes(user)) bad.push(`the user name "${user}"`)
  const at = text.search(/[a-z]:\\users\\/i)
  if (at >= 0) bad.push(`a C:\\Users\\ path near "${text.slice(Math.max(0, at - 60), at + 40).replace(/\s+/g, ' ')}"`)
  if (lower.includes(os.tmpdir().toLowerCase())) bad.push('the temp folder path')
  if (lower.includes('bs-docs-site-')) bad.push('the test folder name')
  return bad
}

const only = (process.env['BS_DOCS_ONLY'] ?? '').split(',').filter((s) => s.length > 0)

async function take(a: RealApp, shot: Shot): Promise<void> {
  try {
    await shot.prepare(a)
    const found = await a.waitFor(
      `(() => { for (const e of document.querySelectorAll(${JSON.stringify(shot.target)})) { const b = e.getBoundingClientRect(); if (b.width > 20 && b.height > 10) return true } return false })()`,
      12000
    )
    check(found, `${shot.name}: the target ${shot.target} is on screen`)
    if (!found) {
      await a.shot(path.join(root, `${shot.name}-missing.png`))
      return
    }
    const problems = await privacyProblems(a, shot.scope)
    check(problems.length === 0, `${shot.name}: the window shows no user name or path`, problems.join(', '))
    if (problems.length > 0) return
    let rect: { x: number; y: number; width: number; height: number } | undefined
    if (shot.crop) {
      const pad = shot.cropPad ?? 8
      rect =
        (await a.js<{ x: number; y: number; width: number; height: number } | null>(
          `(() => { const e = document.querySelector(${JSON.stringify(shot.crop)}); if (!e) return null; const b = e.getBoundingClientRect(); const x = Math.max(0, Math.floor(b.left) - ${pad}); const y = Math.max(0, Math.floor(b.top) - ${pad}); return { x, y, width: Math.min(window.innerWidth - x, Math.ceil(b.width) + ${pad * 2}), height: Math.min(window.innerHeight - y, Math.ceil(b.height) + ${pad * 2}) } })()`
        )) ?? undefined
    }
    const file = path.join(OUT, `${shot.name}.png`)
    await a.shot(file, rect)
    const stats = await sharp(file).stats()
    const spread = Math.max(...stats.channels.slice(0, 3).map((c) => c.stdev))
    check(spread > 8, `${shot.name}: the picture is not blank (spread ${spread.toFixed(1)})`)
    let meta = await sharp(file).metadata()
    if ((meta.width ?? 0) > MAX_WIDTH) {
      fs.writeFileSync(file, await sharp(file).resize({ width: MAX_WIDTH }).png({ compressionLevel: 9 }).toBuffer())
      meta = await sharp(file).metadata()
    }
    let size = fs.statSync(file).size
    if (size > MAX_BYTES) {
      fs.writeFileSync(file, await sharp(file).png({ palette: true, quality: 90, compressionLevel: 9 }).toBuffer())
      size = fs.statSync(file).size
    }
    check(size <= MAX_BYTES, `${shot.name}: at most 400 KB (${Math.round(size / 1024)} KB, ${meta.width} x ${meta.height})`)
  } catch (error) {
    check(false, `${shot.name}: taken`, error instanceof Error ? error.message : String(error))
  }
}

// the sample library gets what the pictures need: the crop in the first cell of the sample figure; regions and groups on blot B; a second figure with symbols and a sample key
async function seed(): Promise<void> {
  lib = await buildSampleLibrary(library, path.join(root, 'files'))
  const db = openOrCreateProjectDatabase(library, { backup: false })
  try {
    const cell = db
      .prepare('SELECT fc.id FROM figure_cells fc JOIN figure_rows fr ON fr.id = fc.row_id WHERE fr.panel_id = ? AND fc.column_start = 0 ORDER BY fr.row_order LIMIT 1')
      .get(lib.panelId) as { id: string } | undefined
    const widths = JSON.parse((db.prepare('SELECT column_widths_json FROM figure_panels WHERE id = ?').get(lib.panelId) as { column_widths_json: string }).column_widths_json) as number[]
    if (cell) insertCropIntoCell(db, cell.id, lib.cropId, widths[0])
    // blot B: a background box and six lanes (two groups of three), so the Quantify table, the groups and the statistics have something to show
    const row = sampleRowRect(SAMPLE_ROWS_B[0])
    const x0 = SAMPLE_MARGIN_X + row.x0 * SAMPLE_CONTENT_WIDTH
    const y0 = SAMPLE_MARGIN_Y + row.y0 * SAMPLE_CONTENT_HEIGHT
    const w = (row.x1 - row.x0) * SAMPLE_CONTENT_WIDTH
    const h = (row.y1 - row.y0) * SAMPLE_CONTENT_HEIGHT
    const lanes = 6
    createQuantRegion(db, { imageId: lib.imageIds[1], role: 'background', tool: 'rectangle', geometry: { x: SAMPLE_MARGIN_X + 4, y: SAMPLE_MARGIN_Y + 4, width: 40, height: 24, rotationDeg: 0 } })
    for (let i = 0; i < lanes; i++) {
      const r = createQuantRegion(db, { imageId: lib.imageIds[1], role: 'signal', tool: 'rectangle', geometry: { x: x0 + (i * w) / lanes + 2, y: y0, width: w / lanes - 4, height: h, rotationDeg: 0 } })
      bRegions.push(r.region.id)
    }
    setQuantGroups(db, bRegions.slice(0, 3), 'Control')
    setQuantGroups(db, bRegions.slice(3), 'Treated')
    // a figure with lane labels, a symbol and a sample key
    const keyPanel = createBlankPanel(db, { parentId: null, title: 'Sample key figure', numLanes: 3, notes: '', tagNames: [] }).id
    db.prepare('UPDATE figure_cells SET column_span = 1, row_span = 1, cell_group_id = NULL WHERE cell_group_id IN (SELECT id FROM cell_groups WHERE panel_id = ?)').run(keyPanel)
    db.prepare('DELETE FROM cell_groups WHERE panel_id = ?').run(keyPanel)
    const content = getPanelWithContents(db, keyPanel)!
    const full = { lengthPct: 100, dashed: false, color: '#000000', thickness: 1 }
    for (const c of content.cells) db.prepare("UPDATE figure_cells SET content_type = 'text', text_value = ? WHERE id = ?").run(String(c.column_start + 1), c.id)
    applyCellStylePatches(db, content.cells.map((c) => ({ cellId: c.id, patchJson: JSON.stringify({ borders: { bottom: full } }) })))
    addSampleKey(db, keyPanel)
    const descriptions = ['Control', 'Treated, 5 min', 'Treated, 20 min', 'Treated, 60 min', 'Untreated']
    const descCells = db
      .prepare(`SELECT fc.id FROM figure_cells fc JOIN figure_rows fr ON fr.id = fc.row_id WHERE fr.panel_id = ? AND fc.style_json LIKE '%"sampleKey":"description"%' ORDER BY fr.row_order`)
      .all(keyPanel) as Array<{ id: string }>
    descCells.forEach((c, i) => db.prepare("UPDATE figure_cells SET content_type = 'text', text_value = ? WHERE id = ?").run(descriptions[i] ?? '', c.id))
  } finally {
    db.close()
  }
}

process.env['BS_ANIMATION_SPEED'] ||= 'relaxed'
prepareRealApp(path.join(root, 'ud'))

async function main(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
  } else {
    try {
      await seed()
      fs.mkdirSync(path.join(root, 'ud'), { recursive: true })
      fs.mkdirSync(OUT, { recursive: true })
      fs.writeFileSync(
        path.join(root, 'ud', 'settings.json'),
        JSON.stringify({ lastOpenedLibraryPath: library, recentLibraries: [{ path: library, name: 'Demo library', lastOpenedAt: '2026-12-15T12:00:00.000Z' }], theme: 'lightModern' })
      )
      const version = (JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8')) as { version: string }).version
      app.getVersion = () => version
      const a = await launchRealApp(root)
      await a.size(1280, 800)
      await sleep(1200)
      const inner = await a.js<{ w: number; h: number }>(`({ w: window.innerWidth, h: window.innerHeight })`)
      check(inner.w === 1280 && inner.h === 800, `the window is 1280 x 800 (${inner.w} x ${inner.h})`)
      check(!(await a.js<boolean>(`document.querySelector('.bs-tutorial-card') !== null`)), 'the tour is closed')
      // the Import strip shows the folder it browses (a user-folder path): it is collapsed, as a user can do, so no picture carries a path
      await press(a, `(b) => b.getAttribute('aria-label') === 'Collapse Import'`, 'button')
      await sleep(600)
      for (const shot of SHOTS) if (only.length === 0 || only.includes(shot.name)) await take(a, shot)
    } catch (error) {
      check(false, 'the run finished', error instanceof Error ? (error.stack ?? error.message) : String(error))
    }
  }
  console.log(failures === 0 ? 'capture-docs-screenshots: all checks passed, all pictures taken' : `capture-docs-screenshots: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
