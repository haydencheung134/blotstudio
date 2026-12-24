// Prompt 197 (CB-1, FT-1) - in the REAL built app: (1) the crop browser's Cards view: each card's picture sits inside the card with room at the top and sides (so the card's
// rounded corner never cuts it), and the name strip keeps its box inside the card with at least 6 px left, right and bottom, with a protein line and without one; (2) one plain click
// on a collapsed image set in the navigator selects it AND shows its sub images; a second click closes it (FT-2, Prompt 208); a double-click toggles once and renames; the triangle works both ways. Measured on the drawn boxes.
// Synthetic library in a temp folder. BS197_SHOTS=<folder>: also save the pictures (cards; the set before and after one click). BS197_DARK=1: the dark theme's user data.
//   npm run build, then: npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-visual-cards-sets.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { handleImageOnImageDrop } from '../src/main/db/imageSetRepository'
import { listAnnotations, updateAnnotation } from '../src/main/db/annotationRepository'
import { listActiveItems } from '../src/main/db/filesystemRepository'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS197_SHOTS'] ?? ''
const DARK = process.env['BS197_DARK'] === '1'
let sizeTag = '1280x800'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-197-cb-'))
prepareRealApp(path.join(root, DARK ? 'ud-dark' : 'ud-normal'))

interface Box { left: number; right: number; top: number; bottom: number }
const RECT = (sel: string, index: number): string =>
  `(() => { const el = document.querySelectorAll(${JSON.stringify(sel)})[${index}]; if (!el) return null; const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, sw: el.scrollWidth, cw: el.clientWidth } })()`

async function clickAt(a: RealApp, x: number, y: number, clickCount: number): Promise<void> {
  const px = Math.round(x)
  const py = Math.round(y)
  a.win.webContents.sendInputEvent({ type: 'mouseMove', x: px, y: py })
  a.win.webContents.sendInputEvent({ type: 'mouseDown', x: px, y: py, button: 'left', clickCount })
  a.win.webContents.sendInputEvent({ type: 'mouseUp', x: px, y: py, button: 'left', clickCount })
  await a.sleep(400)
}

// the set's row: the row that holds the set's name and a disclosure triangle
const SET_ROW = (name: string): string =>
  `[...document.querySelectorAll('.bs-tree-row')].find((r) => r.querySelector('.bs-tree-disclosure') && ((r.querySelector('.bs-tree-cell--name') || r).textContent || '').includes(${JSON.stringify(name)}))`

async function cardsChecks(a: RealApp): Promise<void> {
  await a.clickEl(`(b) => (b.textContent || '').trim() === 'My Figures'`, '.bs-topbar-tab, button')
  check(await a.waitFor(`document.querySelector('.bs-crop-view-labels')`, 8000), 'My Figures shows the crop view control')
  await a.clickEl(`(b) => (b.textContent || '').trim() === 'Cards'`, '.bs-crop-view-labels button')
  check(await a.waitFor(`document.querySelectorAll('.bs-crop-browser-item--largeCards').length >= 2`, 8000), 'the Cards view lists at least two crops')
  await a.sleep(600)
  const cards = await a.js<number>(`document.querySelectorAll('.bs-crop-browser-item--largeCards').length`)
  for (let i = 0; i < Math.min(cards, 2); i++) {
    const card = await a.js<Box | null>(RECT('.bs-crop-browser-item--largeCards', i))
    const thumb = await a.js<Box | null>(RECT('.bs-crop-browser-item--largeCards .bs-crop-browser-card-thumb', i))
    const name = await a.js<(Box & { sw: number; cw: number }) | null>(RECT('.bs-crop-browser-item--largeCards .bs-crop-browser-item-name', i))
    const hasProtein = await a.js<boolean>(`document.querySelectorAll('.bs-crop-browser-item--largeCards')[${i}].querySelector('.bs-crop-browser-item-protein') !== null`)
    const tag = hasProtein ? 'with a protein line' : 'without a protein line'
    if (!card || !thumb || !name) {
      check(false, `card ${i + 1} (${tag}) has a picture and a name`)
      continue
    }
    check(thumb.top >= card.top + 4 && thumb.left >= card.left + 4 && thumb.right <= card.right - 4, `card ${i + 1} ${tag}: the picture starts at least 4 px inside the top and sides (top ${(thumb.top - card.top).toFixed(1)}, left ${(thumb.left - card.left).toFixed(1)}, right ${(card.right - thumb.right).toFixed(1)})`)
    check(name.left >= card.left + 6 && name.right <= card.right - 6 && name.bottom <= card.bottom - 6, `card ${i + 1} ${tag}: the name box is at least 6 px inside the card left, right and bottom (left ${(name.left - card.left).toFixed(1)}, right ${(card.right - name.right).toFixed(1)}, bottom ${(card.bottom - name.bottom).toFixed(1)})`)
    check(name.sw <= name.cw, `card ${i + 1} ${tag}: the name does not overflow (scrollWidth ${name.sw} <= clientWidth ${name.cw})`)
  }
  // the cards region of the window, for the report
  if (SHOTS !== '') {
    const region = await a.js<Box | null>(RECT('.bs-crop-browser-scroll', 0))
    if (region && region.right > region.left) await a.shot(path.join(SHOTS, `cards-${DARK ? 'dark' : 'light'}.png`), { x: Math.floor(region.left), y: Math.floor(region.top), width: Math.ceil(region.right - region.left), height: Math.ceil(region.bottom - region.top) })
  }
}

async function setChecks(a: RealApp, setName: string): Promise<void> {
  await a.clickEl(`(b) => (b.textContent || '').trim() === 'Import and Label'`, '.bs-topbar-tab, button')
  check(await a.waitFor(`(${SET_ROW(setName)}) !== null`, 8000), 'the navigator lists the image set')
  const expanded = (): Promise<string | null> => a.js<string | null>(`(() => { const r = ${SET_ROW(setName)}; const t = r && r.querySelector('.bs-tree-disclosure'); return t ? t.getAttribute('aria-expanded') : null })()`)
  const rowCount = (): Promise<number> => a.js<number>(`document.querySelectorAll('.bs-tree-row').length`)
  const at = (): Promise<{ x: number; y: number } | null> =>
    a.js<{ x: number; y: number } | null>(`(() => { const r = ${SET_ROW(setName)}; if (!r) return null; const n = r.querySelector('.bs-tree-cell--name') || r; const b = n.getBoundingClientRect(); return { x: b.left + Math.min(60, b.width / 2), y: b.top + b.height / 2 } })()`)
  check((await expanded()) === 'false', 'precondition: the set is collapsed')
  const before = await rowCount()
  if (SHOTS !== '') await a.shot(path.join(SHOTS, `set-${DARK ? 'dark' : 'light'}-${sizeTag}-before.png`))
  const p1 = await at()
  check(p1 !== null, 'the set row has a point to click')
  if (!p1) return
  // K-8 (Prompt 283, amends FT-2): a plain click on the row only selects the set; it stays closed, and so does a double-click (which renames)
  await clickAt(a, p1.x, p1.y, 1)
  check((await expanded()) === 'false', 'K-8: one plain click on the collapsed set leaves it closed')
  check((await rowCount()) === before, `K-8: no sub image rows appeared (rows ${await rowCount()} = ${before})`)
  await a.sleep(700) // past the double-click time of the earlier click
  await clickAt(a, p1.x, p1.y, 1)
  await clickAt(a, p1.x, p1.y, 2)
  check(await a.waitFor(`document.querySelector('.bs-tree-row input')`, 2000), 'FT-2: the double-click starts the rename')
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
  await a.sleep(500)
  check((await expanded()) === 'false', 'K-8: after the rename ends the set is still closed')
  const tri = await a.js<{ x: number; y: number } | null>(`(() => { const t = ${SET_ROW(setName)}.querySelector('.bs-tree-disclosure'); const b = t.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 } })()`)
  if (tri) await clickAt(a, tri.x, tri.y, 1)
  check((await expanded()) === 'true', 'FT-2: the triangle opens the closed set')
  if (SHOTS !== '') await a.shot(path.join(SHOTS, `set-${DARK ? 'dark' : 'light'}-${sizeTag}-after.png`))
  if (tri) await clickAt(a, tri.x, tri.y, 1)
  check((await expanded()) === 'false', 'FT-2: the triangle closes it')
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  const fixture = await buildFixture(root)
  let setName: string
  const db = openOrCreateProjectDatabase(fixture.library)
  try {
    // CB-1: one crop with an entry name and a protein (a tag line), one with an entry name only (no protein line)
    const crops = listAnnotations(db, listActiveItems(db).find((i) => i.type === 'image' && i.name.startsWith('Phospho-ERK'))!.id)
    if (crops[0]) updateAnnotation(db, crops[0].id, { entryName: 'Phospho lane', proteinName: 'ERK1/2' })
    const actin = listActiveItems(db).find((i) => i.type === 'image' && i.name.startsWith('Actin'))!
    const actinCrops = listAnnotations(db, actin.id)
    if (actinCrops[0]) updateAnnotation(db, actinCrops[0].id, { entryName: 'Actin control' })
    // FT-1: the two images become one image set (a multi-channel group) with a collapsed row in the navigator
    const phospho = listActiveItems(db).find((i) => i.type === 'image' && i.name.startsWith('Phospho-ERK'))!
    const drop = handleImageOnImageDrop(db, phospho.id, actin.id)
    if (!drop.ok) throw new Error('could not make the image set for the test')
    const set = listActiveItems(db).find((i) => i.type === 'imageSet')
    if (!set) throw new Error('the image set is not in the library')
    setName = set.name
  } finally {
    db.close()
  }
  const a = await launchRealApp(root)
  await a.size(1280, 800)
  await cardsChecks(a)
  await setChecks(a, setName)
  // TP-6: the same set checks in a non-maximised 1100 x 750 window (the set ended closed, as the first run needs it)
  sizeTag = '1100x750'
  await a.size(1100, 750)
  await setChecks(a, setName)
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-cards-sets: all checks passed' : `verify-visual-cards-sets: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
