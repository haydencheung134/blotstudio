// Documentation pictures (spec Rev 316 DOC-3) - the REAL built app on the tutorial's sample library (a temp folder named `Demo library`), the light theme, the tour closed,
// the app window MAXIMISED (the user asked for this on the 2026-12-15 run; the spec's 1280 x 800 is the fallback when the window cannot maximise).
//   - Without BS_DOCS_SHOTS=write the pictures go to a temp folder and the test only checks that each could be taken: its target found, the picture not blank, the size as set,
//     no user name or user-folder path in the page text.
//   - With BS_DOCS_SHOTS=write they are written to docs/images/<name>.png (PNG, at most 400 KB; wider than 1600 px is scaled to 1600 px wide, then checked again).
//   The list of shots is DOCS_SHOTS below: a new shot is one entry (name, how to get there, the element that must be on screen, an optional crop).
//   Needs `npm run build` first.   npm run verify -- --only docs-shots
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { insertCropIntoCell } from '../src/main/db/figurePanelRepository'
import { buildSampleLibrary } from '../src/main/tutorial/sampleLibrary'
import { buildProblem, launchRealApp, prepareRealApp, showSettingsPage, type RealApp } from './helpers/realApp'

const MAX_BYTES = 400 * 1024
const MAX_WIDTH = 1600
const WRITE = process.env['BS_DOCS_SHOTS'] === 'write'
const OUT = WRITE ? path.resolve('docs/images') : ''

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-docs-shots-'))
const library = path.join(root, 'Demo library')
const SHOTS_DIR = WRITE ? OUT : path.join(root, 'shots')
const log: string[] = []
let failures = 0
function check(cond: boolean, label: string, detail = ''): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${!cond && detail ? `: ${detail}` : ''}`)
  if (!cond) failures++
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const press = (a: RealApp, predicate: string, selector?: string): Promise<boolean> => a.clickEl(predicate, selector)

interface DocShot {
  name: string // docs/images/<name>.png
  target: string // a selector that must be on screen (found and visible)
  prepare: (a: RealApp) => Promise<void> // gets the app to the view
  crop?: string // a selector: the picture is cut to this element (with 8 px around it)
}

// the one list of pictures (Prompt 252's six, then the guide pages' own from Prompt 253; at most 20 in docs/images)
const DOCS_SHOTS: DocShot[] = [
  {
    name: 'start-page',
    target: '[data-testid="welcome-page"]', // Prompt 322 (WN-1): the start page is the welcome page in Prepare (it replaced the workflow map)
    async prepare(a) {
      await press(a, `(b) => b.textContent.trim() === 'Prepare'`)
      // the Import strip shows the folder it browses (a user-folder path): it is collapsed, as a user can do, so no path is on the picture
      await press(a, `(b) => b.getAttribute('aria-label') === 'Collapse Import'`, 'button')
      await a.sleep(800)
    }
  },
  {
    name: 'image-library',
    target: '.bs-tree-row[data-tree-name="Sample blot A (actin).png"]',
    async prepare(a) {
      await a.js(`(() => { for (const n of ['Sample folder']) { const r = document.querySelector('[data-tree-name="' + n + '"] .bs-tree-disclosure'); if (r) r.click() } })()`)
      await a.sleep(500)
      await a.js(`(() => { const r = document.querySelector('[data-tree-name="Sample set F"] .bs-tree-disclosure'); if (r) r.click() })()`)
      await a.sleep(600)
    }
  },
  {
    name: 'crop-editing',
    target: '.bs-image-canvas-stack',
    async prepare(a) {
      await a.js(`(() => { const e = document.querySelector('[data-tree-name="Sample blot A (actin).png"] .bs-tree-name'); if (e) e.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })) })()`)
      await a.waitFor(`document.querySelector('.bs-image-canvas-stack')`, 15000)
      await press(a, `(b) => b.textContent.trim() === 'Fit'`)
      await a.sleep(1500)
    }
  },
  {
    // Prompt 253: the guide's channels section - the sample image set opened as one combined view, its channels in the Channels panel
    name: 'crops-and-display-image-set',
    target: '.bs-channels-panel',
    async prepare(a) {
      await a.js(`(() => { const e = document.querySelector('[data-tree-name="Sample set F"] .bs-tree-name'); if (e) e.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })); const t = document.querySelector('[data-tree-name="Sample set F"] .bs-tree-disclosure'); if (t) t.click() })()`)
      await a.waitFor(`document.querySelector('.bs-channels-panel') !== null && document.querySelector('.bs-image-canvas-stack') !== null`, 15000)
      await press(a, `(b) => b.textContent.trim() === 'Fit'`)
      await a.sleep(1800)
    }
  },
  {
    name: 'figure-builder',
    target: '.bs-figure-grid-finish-wrap',
    async prepare(a) {
      await press(a, `(b) => (b.textContent || '').trim() === 'Assemble'`)
      await a.waitFor(`[...document.querySelectorAll('.bs-tree-cell--name')].some((e) => (e.textContent || '').trim().startsWith('Sample figure'))`, 15000)
      await a.js(`(() => { const r = [...document.querySelectorAll('.bs-tree-cell--name')].filter((e) => (e.textContent || '').trim().startsWith('Sample figure')); r[0].click() })()`)
      await a.waitFor(`document.querySelector('.bs-figure-grid-finish-wrap')`, 15000)
      await a.sleep(2500)
    }
  },
  {
    name: 'finish-menu',
    target: '.bs-figure-grid-export-menu',
    async prepare(a) {
      await press(a, `(b) => (b.getAttribute('aria-label') || '') === 'Finish options'`, '.bs-figure-grid-finish-wrap button')
      await a.waitFor(`document.querySelector('.bs-figure-grid-export-menu')`, 6000)
      await a.sleep(500)
    }
  },
  {
    // Prompt 253: the figures page's borders section - one cell selected, `Borders ▾` open
    name: 'figures-borders',
    target: '.bs-figure-grid-borders-menu',
    async prepare(a) {
      // the Finish list was opened (pinned) by the shot before: its arrow closes it again
      if (await a.js<boolean>(`document.querySelector('.bs-figure-grid-export-menu') !== null`)) await press(a, `(b) => (b.getAttribute('aria-label') || '') === 'Finish options'`, '.bs-figure-grid-finish-wrap button')
      await a.sleep(500)
      await a.waitFor(`document.querySelector('.bs-figure-grid-export-menu') === null`, 3000)
      const box = await a.js<{ left: number; top: number; width: number; height: number } | null>(`window.__BS_TUTORIAL_AREA_BOX ? window.__BS_TUTORIAL_AREA_BOX('merged-cell') : null`)
      if (box) {
        const x = Math.round(box.left + box.width / 2)
        const y = Math.round(box.top + box.height / 2)
        a.win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
        a.win.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 })
        await a.sleep(500)
      }
      await press(a, `(b) => b.getAttribute('aria-label') === 'Borders'`, '.bs-figure-grid-borders-wrap button')
      await a.waitFor(`document.querySelector('.bs-figure-grid-borders-menu') !== null`, 4000)
      await a.sleep(400)
    }
  },
  {
    // Prompt 253: the finish page's Gallery section - the sample figure in the Gallery
    name: 'finish-and-export-gallery',
    target: '.bs-gallery',
    async prepare(a) {
      if (await a.js<boolean>(`document.querySelector('.bs-figure-grid-borders-menu') !== null`)) await press(a, `(b) => b.getAttribute('aria-label') === 'Borders'`, '.bs-figure-grid-borders-wrap button')
      await a.sleep(300)
      await press(a, `(b) => (b.textContent || '').trim() === 'Gallery'`, '.bs-topbar-tabs button')
      await a.waitFor(`document.querySelector('.bs-gallery') !== null`, 10000)
      await a.sleep(3500)
    }
  },
  {
    name: 'settings',
    target: '.bs-settings-modal',
    async prepare(a) {
      await a.js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
      await a.sleep(400)
      await showSettingsPage(a, 'Appearance')
      await a.sleep(600)
    },
    crop: '.bs-settings-modal'
  },
  {
    // Prompt 253: the AI assistants page of Settings (access off, as a new user finds it)
    name: 'ai-assistants-settings',
    target: '.bs-settings-modal',
    async prepare(a) {
      await showSettingsPage(a, 'AI assistants')
      await a.sleep(600)
    },
    crop: '.bs-settings-modal'
  },
  {
    // Prompt 253: the Keyboard shortcuts page of Settings
    name: 'settings-and-shortcuts-shortcuts',
    target: '.bs-settings-modal',
    async prepare(a) {
      await showSettingsPage(a, 'Keyboard shortcuts')
      await a.sleep(600)
    },
    crop: '.bs-settings-modal'
  }
]

// no user name, user folder or temp path in what the window shows
async function privacyProblems(a: RealApp): Promise<string[]> {
  const text = await a.js<string>(`document.body.innerText + ' ' + [...document.querySelectorAll('[title],[aria-label],input')].map((e) => (e.getAttribute('title') || '') + ' ' + (e.getAttribute('aria-label') || '') + ' ' + (e.value || '')).join(' ')`)
  const lower = text.toLowerCase()
  const bad: string[] = []
  const user = os.userInfo().username.toLowerCase()
  if (user.length >= 3 && lower.includes(user)) bad.push(`the user name "${user}"`)
  const at = text.search(/[a-z]:\\users\\/i)
  if (at >= 0) bad.push(`a C:\\Users\\ path near "${text.slice(Math.max(0, at - 60), at + 40).replace(/\s+/g, ' ')}"`)
  if (lower.includes(os.tmpdir().toLowerCase())) bad.push('the temp folder path')
  if (lower.includes('bs-docs-shots-')) bad.push('the test folder name')
  return bad
}

async function take(a: RealApp, shot: DocShot): Promise<void> {
  try {
    await shot.prepare(a)
    const found = await a.waitFor(`(() => { const e = document.querySelector(${JSON.stringify(shot.target)}); if (!e) return false; const b = e.getBoundingClientRect(); return b.width > 20 && b.height > 10 })()`, 12000)
    check(found, `${shot.name}: the target ${shot.target} is on screen`)
    if (!found) return
    const problems = await privacyProblems(a)
    check(problems.length === 0, `${shot.name}: the window shows no user name or path`, problems.join(', '))
    let rect: { x: number; y: number; width: number; height: number } | undefined
    if (shot.crop) {
      const r = await a.js<{ x: number; y: number; width: number; height: number } | null>(`(() => { const e = document.querySelector(${JSON.stringify(shot.crop)}); if (!e) return null; const b = e.getBoundingClientRect(); const x = Math.max(0, Math.floor(b.left) - 8), y = Math.max(0, Math.floor(b.top) - 8); return { x, y, width: Math.min(window.innerWidth - x, Math.ceil(b.width) + 16), height: Math.min(window.innerHeight - y, Math.ceil(b.height) + 16) } })()`)
      rect = r ?? undefined
    }
    const file = path.join(SHOTS_DIR, `${shot.name}.png`)
    await a.shot(file, rect)
    const inner = await a.js<{ w: number; h: number }>(`({ w: window.innerWidth, h: window.innerHeight })`)
    let meta = await sharp(file).metadata()
    check(rect ? meta.width === rect.width && meta.height === rect.height : meta.width === inner.w && meta.height === inner.h, `${shot.name}: the picture has the size of the ${rect ? 'cropped element' : 'window'} (${meta.width} x ${meta.height}; window ${inner.w} x ${inner.h})`)
    const stats = await sharp(file).stats()
    const spread = Math.max(...stats.channels.slice(0, 3).map((c) => c.stdev))
    check(spread > 8, `${shot.name}: the picture is not blank (spread ${spread.toFixed(1)})`)
    if ((meta.width ?? 0) > MAX_WIDTH) {
      const small = await sharp(file).resize({ width: MAX_WIDTH }).png({ compressionLevel: 9 }).toBuffer()
      fs.writeFileSync(file, small)
      meta = await sharp(file).metadata()
    }
    let size = fs.statSync(file).size
    if (size > MAX_BYTES) {
      // a palette PNG is far smaller and still reads well for an interface picture
      fs.writeFileSync(file, await sharp(file).png({ palette: true, quality: 90, compressionLevel: 9 }).toBuffer())
      size = fs.statSync(file).size
    }
    check(size <= MAX_BYTES, `${shot.name}: at most 400 KB (${Math.round(size / 1024)} KB, ${meta.width} x ${meta.height})`)
    log.push(`  shot ${shot.name}.png ${meta.width} x ${meta.height} ${Math.round(size / 1024)} KB`)
  } catch (error) {
    check(false, `${shot.name}: taken`, error instanceof Error ? error.message : String(error))
  }
}

// the crop of the sample figure goes into its first cell, so the figure builder shows a figure and not an empty grid
async function seedFigure(): Promise<void> {
  const lib = await buildSampleLibrary(library, path.join(root, 'files'))
  const db = openOrCreateProjectDatabase(library, { backup: false })
  try {
    const cell = db
      .prepare('SELECT fc.id FROM figure_cells fc JOIN figure_rows fr ON fr.id = fc.row_id WHERE fr.panel_id = ? AND fc.column_start = 0 ORDER BY fr.row_order LIMIT 1')
      .get(lib.panelId) as { id: string } | undefined
    const widths = JSON.parse((db.prepare('SELECT column_widths_json FROM figure_panels WHERE id = ?').get(lib.panelId) as { column_widths_json: string }).column_widths_json) as number[]
    if (cell) insertCropIntoCell(db, cell.id, lib.cropId, widths[0])
  } finally {
    db.close()
  }
}

prepareRealApp(path.join(root, 'ud'))

async function main(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
  } else {
    try {
      await seedFigure()
      fs.mkdirSync(path.join(root, 'ud'), { recursive: true })
      fs.mkdirSync(SHOTS_DIR, { recursive: true })
      fs.writeFileSync(
        path.join(root, 'ud', 'settings.json'),
        JSON.stringify({ lastOpenedLibraryPath: library, recentLibraries: [{ path: library, name: 'Demo library', lastOpenedAt: '2026-12-15T12:00:00.000Z' }], theme: 'lightModern' })
      )
      // run from this script the app reports Electron's own version: it says the app's, as the installed app does (the start page shows it)
      const version = (JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8')) as { version: string }).version
      app.getVersion = () => version
      const a = await launchRealApp(root)
      a.win.maximize()
      await sleep(1200)
      const inner = await a.js<{ w: number; h: number }>(`({ w: window.innerWidth, h: window.innerHeight })`)
      check(a.win.isMaximized(), `the app window is maximised (${inner.w} x ${inner.h})`)
      check(!(await a.js<boolean>(`document.querySelector('.bs-tutorial-card') !== null`)), 'the tour is closed')
      for (const shot of DOCS_SHOTS) await take(a, shot)
      // every entry of the list was taken
      const taken = DOCS_SHOTS.every((s) => fs.existsSync(path.join(SHOTS_DIR, `${s.name}.png`)))
      check(taken, `all ${DOCS_SHOTS.length} pictures exist in ${WRITE ? 'docs/images' : 'the temp folder'}`)
    } catch (error) {
      check(false, 'the run finished', error instanceof Error ? error.stack ?? error.message : String(error))
    }
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-docs-shots: all checks passed' : `verify-docs-shots: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
