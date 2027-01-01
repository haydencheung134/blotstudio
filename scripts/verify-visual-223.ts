// Prompt 223 (FT-4, FT-5, LD-1, UI-45) - the five small fixes in the REAL built app, on a synthetic library in a temp folder, at 1280 x 800 and at an unmaximised 1100 x 750:
//   FT-4  Shift / Ctrl clicks on image sets' rows, triangles and icons only change the selection (the sets stay closed); a plain click on a set only selects it (K-8; the arrow opens it)
//   FT-5  three selected images dragged (a REAL HTML5 drag) onto a folder: all three move at once; one undo puts all three back
//   LD-1  the ladder's next size belongs to one image: another image starts at the first size, coming back resumes
//   UI-45 the gallery slot strip's ‹ › × are at least twice their old size (48 px hit box, 32 px glyph), centred on the strip, the padding even, nothing clipped
// BS223_SHOTS=<folder>: also save the pictures (not part of the checks).  Needs `npm run build` first.
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { createFolder, listActiveItems, renameItem } from '../src/main/db/filesystemRepository'
import { handleImageOnImageDrop } from '../src/main/db/imageSetRepository'
import { completeTokens, resolveTheme, THEME_TOKEN_NAMES } from '../src/shared/themes'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'
import { TourDriver } from './helpers/tourDriver'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS223_SHOTS'] ?? ''
let sizeTag = '1280x800'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-223-'))
prepareRealApp(path.join(root, 'ud-normal'))

async function setTheme(a: RealApp, id: string): Promise<void> {
  const theme = resolveTheme(id, false)
  const tokens = completeTokens(theme)
  const entries = THEME_TOKEN_NAMES.map((name) => [`--bs-${name}`, tokens[name]])
  await a.js(`(() => { const root = document.documentElement; for (const [k, v] of ${JSON.stringify(entries)}) root.style.setProperty(k, v); root.style.colorScheme = ${JSON.stringify(theme.type)}; root.dataset.theme = ${JSON.stringify(theme.id)} })()`)
  await a.sleep(300)
}

const ROW = (name: string): string =>
  `(() => { const r = [...document.querySelectorAll('.bs-tree-row')].find((x) => ((x.querySelector('.bs-tree-name') || x.querySelector('.bs-tree-cell--name') || {}).textContent || '').trim().startsWith(${JSON.stringify(name)})); return r || null })()`

// a click with its modifier keys, as one real mouse click event (detail 1 = a single click: FT-2's open / close needs it)
async function clickRow(a: RealApp, name: string, part: 'row' | 'triangle' | 'icon', mods: { ctrl?: boolean; shift?: boolean } = {}): Promise<boolean> {
  const ok = await a.js<boolean>(`(() => {
    const row = ${ROW(name)}
    if (!row) return false
    const target = ${JSON.stringify(part)} === 'triangle' ? row.querySelector('.bs-tree-disclosure') : ${JSON.stringify(part)} === 'icon' ? row.querySelector('.bs-tree-badge') : (row.querySelector('.bs-tree-name') || row.querySelector('.bs-tree-cell--name'))
    if (!target) return false
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window, detail: 1, ctrlKey: ${mods.ctrl === true}, shiftKey: ${mods.shift === true} }))
    return true
  })()`)
  await a.sleep(350)
  return ok
}
const isOpen = (a: RealApp, name: string): Promise<boolean> => a.js<boolean>(`(() => { const r = ${ROW(name)}; const b = r && r.querySelector('.bs-tree-disclosure'); return !!b && b.getAttribute('aria-expanded') === 'true' })()`)
const selectedNames = (a: RealApp): Promise<string[]> =>
  a.js<string[]>(`[...document.querySelectorAll('.bs-tree-row--selected')].map((r) => ((r.querySelector('.bs-tree-name') || r.querySelector('.bs-tree-cell--name') || {}).textContent || '').trim())`)

interface FsRow { id: string; name: string; parent_id: string | null; type: string }
const listFs = (a: RealApp): Promise<FsRow[]> => a.js<FsRow[]>('window.api.filesystem.list()')

let setNames: string[] = []
const has = (sel: string[], name: string): boolean => sel.some((n) => n.startsWith(name))

async function setChecks(a: RealApp, plain: string): Promise<void> {
  const [s1, s2] = setNames
  check((await isOpen(a, s1)) === false && (await isOpen(a, s2)) === false, `${sizeTag}: FT-4 precondition: both sets are closed`)
  // K-8 (Prompt 283, amends FT-2): a plain click on a set row or icon only selects it; the arrow opens and closes it
  await clickRow(a, s1, 'row')
  check(!(await isOpen(a, s1)), `${sizeTag}: a plain click on a set row leaves it closed (K-8)`)
  // UQ-6 (Prompt 313): the icon is part of the expand target again (the triangle, the gap and the icon); the name only selects
  await clickRow(a, s1, 'icon')
  check(await isOpen(a, s1), `${sizeTag}: a plain click on a set icon opens it (UQ-6)`)
  await clickRow(a, s1, 'icon')
  check(!(await isOpen(a, s1)), `${sizeTag}: a second click on the icon closes it (UQ-6)`)
  await clickRow(a, s1, 'triangle')
  check(await isOpen(a, s1), `${sizeTag}: the arrow opens it`)
  await clickRow(a, s1, 'triangle')
  check(!(await isOpen(a, s1)), `${sizeTag}: the arrow closes it again`)
  // Ctrl clicks select without opening
  await clickRow(a, plain, 'row')
  await clickRow(a, s1, 'row', { ctrl: true })
  await clickRow(a, s2, 'row', { ctrl: true })
  let sel = await selectedNames(a)
  check(has(sel, plain) && has(sel, s1) && has(sel, s2), `${sizeTag}: FT-4: Ctrl-clicking two set rows adds both to the selection (${sel.join(' | ')})`)
  check(!(await isOpen(a, s1)) && !(await isOpen(a, s2)), `${sizeTag}: FT-4: both sets are still closed after the Ctrl clicks`)
  if (SHOTS !== '') await a.shot(path.join(SHOTS, `selection-${sizeTag}.png`))
  // the triangle and the icon with a modifier: selection only
  await clickRow(a, s2, 'triangle', { ctrl: true })
  sel = await selectedNames(a)
  check(!has(sel, s2) && !(await isOpen(a, s2)), `${sizeTag}: FT-4: Ctrl on a set's triangle only unselects it, it does not open it`)
  await clickRow(a, s2, 'icon', { ctrl: true })
  sel = await selectedNames(a)
  check(has(sel, s2) && !(await isOpen(a, s2)), `${sizeTag}: FT-4: Ctrl on a set's icon only selects it, it does not open it`)
  // Shift: a range, nothing opens
  await clickRow(a, plain, 'row')
  await clickRow(a, s2, 'row', { shift: true })
  sel = await selectedNames(a)
  check(has(sel, plain) && has(sel, s2), `${sizeTag}: FT-4: Shift-click selects the range up to the set (${sel.length} rows)`)
  check(!(await isOpen(a, s1)) && !(await isOpen(a, s2)), `${sizeTag}: FT-4: both sets are still closed after the Shift click`)
}

async function dragChecks(a: RealApp, d: TourDriver, names: string[], target: string): Promise<void> {
  await clickRow(a, names[0], 'row')
  await clickRow(a, names[1], 'row', { ctrl: true })
  await clickRow(a, names[2], 'row', { ctrl: true })
  const sel = await selectedNames(a)
  check(names.every((n) => has(sel, n)), `${sizeTag}: three images are selected before the drag (${sel.join(' | ')})`)
  const from = await a.centerOf('.bs-tree-row--selected')
  const rowCentre = (name: string): Promise<{ x: number; y: number } | null> => a.js<{ x: number; y: number } | null>(`(() => { const r = ${ROW(name)}; if (!r) return null; const b = r.getBoundingClientRect(); return { x: b.left + 90, y: b.top + b.height / 2 } })()`)
  const first = await rowCentre(names[0])
  const to = await rowCentre(target)
  check(!!from && !!first && !!to, `${sizeTag}: the image rows and the folder row are on screen`)
  if (!first || !to) return
  const dragged = await d.htmlDrag(first, to)
  check(dragged.started, `${sizeTag}: a REAL HTML5 drag started from the first selected row`)
  await a.sleep(900)
  const rows = await listFs(a)
  const folder = rows.find((r) => r.name === target && r.type === 'folder')
  const inFolder = names.map((n) => rows.find((r) => r.name.startsWith(n))?.parent_id === folder?.id)
  check(!!folder && inFolder.every(Boolean), `${sizeTag}: FT-5: all three selected images are now inside the folder (${inFolder.join(', ')})`)
  if (SHOTS !== '') {
    await clickRow(a, target, 'row')
    await a.shot(path.join(SHOTS, `moved-${sizeTag}.png`))
    await clickRow(a, target, 'row')
  }
  // ONE undo puts all three back
  await a.js('window.api.history.undo()')
  await a.sleep(700)
  const back = await listFs(a)
  check(names.every((n) => back.find((r) => r.name.startsWith(n))?.parent_id === null), `${sizeTag}: FT-5: one undo puts all three back at the top level`)
  await a.js('window.api.history.redo()')
  await a.sleep(700)
  const again = await listFs(a)
  check(names.every((n) => again.find((r) => r.name.startsWith(n))?.parent_id === folder?.id), `${sizeTag}: FT-5: redo moves all three again`)
}

const ladderActive = (a: RealApp): Promise<string[]> =>
  a.js<string[]>(`[...document.querySelectorAll('.bs-mw-ladder-panel .bs-ladder-value')].map((b, i) => b.classList.contains('bs-ladder-value--active') ? String(i) : '').filter(Boolean)`)
const ladderPlaced = (a: RealApp): Promise<number> => a.js<number>(`document.querySelectorAll('.bs-mw-ladder-panel .bs-ladder-value--placed').length`)

async function openImage(a: RealApp, name: string): Promise<void> {
  await clickRow(a, name, 'row')
  await a.waitFor(`document.querySelector('.bs-image-canvas')`, 8000)
  await a.sleep(900)
}
async function clickAt(a: RealApp, x: number, y: number): Promise<void> {
  const px = Math.round(x)
  const py = Math.round(y)
  a.win.webContents.sendInputEvent({ type: 'mouseMove', x: px, y: py })
  a.win.webContents.sendInputEvent({ type: 'mouseDown', x: px, y: py, button: 'left', clickCount: 1 })
  a.win.webContents.sendInputEvent({ type: 'mouseUp', x: px, y: py, button: 'left', clickCount: 1 })
  await a.sleep(450)
}
// the ladder tool on the open image: the toolbar's MW picker (its remembered entry is Ladder); a ladder is chosen when none is yet
async function armLadder(a: RealApp): Promise<void> {
  if (await a.js<boolean>(`!!document.querySelector('.bs-mw-ladder-panel')`)) return
  const at = await a.centerOf('[data-tutorial="mw-marker"] button')
  if (at) await clickAt(a, at.x, at.y)
  await a.sleep(500)
  if (await a.js<boolean>(`!!document.querySelector('.bs-ladder-chooser')`)) {
    await a.js(`(() => { const b = document.querySelector('.bs-ladder-chooser .bs-ladder-picker-row'); if (b) b.click() })()`)
    await a.sleep(700)
  }
}

async function ladderChecks(a: RealApp, first: string, second: string): Promise<void> {
  await openImage(a, first)
  await armLadder(a)
  check(await a.waitFor(`document.querySelector('.bs-mw-ladder-panel .bs-ladder-value')`, 5000), `${sizeTag}: LD-1: the ladder panel is open on ${first}`)
  const startFirst = await ladderActive(a)
  check(startFirst.join() === '0', `${sizeTag}: LD-1: the ladder starts at its first size on the first image (active ${startFirst.join()})`)
  // choose the third size, then place two marks with real clicks on the canvas: the next size moves on
  await a.js(`(() => { const b = document.querySelectorAll('.bs-mw-ladder-panel .bs-ladder-value')[2]; if (b) b.click() })()`)
  await a.sleep(300)
  const canvas = await a.js<{ x: number; y: number; w: number; h: number } | null>(`(() => { const e = document.querySelector('.bs-image-canvas-stack'); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height } })()`)
  check(!!canvas, `${sizeTag}: the canvas is on screen`)
  if (!canvas) return
  await clickAt(a, canvas.x + canvas.w * 0.08, canvas.y + canvas.h * 0.3)
  await clickAt(a, canvas.x + canvas.w * 0.08, canvas.y + canvas.h * 0.5)
  const afterFirst = await ladderActive(a)
  check((await ladderPlaced(a)) === 2 && afterFirst.join() === '4', `${sizeTag}: LD-1: two sizes placed on the first image, the next size is the fifth (placed ${await ladderPlaced(a)}, active ${afterFirst.join()})`)
  // another image: the ladder tool starts again at the first size
  await openImage(a, second)
  await armLadder(a)
  await a.waitFor(`document.querySelector('.bs-mw-ladder-panel .bs-ladder-value')`, 5000)
  const startSecond = await ladderActive(a)
  check(startSecond.join() === '0' && (await ladderPlaced(a)) === 0, `${sizeTag}: LD-1: the second image starts at the first size, nothing placed (active ${startSecond.join()}, placed ${await ladderPlaced(a)})`)
  await clickAt(a, canvas.x + canvas.w * 0.08, canvas.y + canvas.h * 0.4)
  check((await ladderActive(a)).join() === '1', `${sizeTag}: LD-1: one mark on the second image moves its own next size to the second`)
  // back to the first image: it resumes where it stopped
  await openImage(a, first)
  await armLadder(a)
  await a.waitFor(`document.querySelector('.bs-mw-ladder-panel .bs-ladder-value')`, 5000)
  const resumed = await ladderActive(a)
  check(resumed.join() === '4', `${sizeTag}: LD-1: coming back to the first image resumes at the fifth size (active ${resumed.join()})`)
  await a.js(`(() => { const b = document.querySelector('.bs-mw-ladder-panel .bs-ladder-done'); if (b) b.click() })()`)
  await a.sleep(300)
}

interface Metrics {
  headTop: number
  headBottom: number
  headLeft: number
  headRight: number
  headSW: number
  headCW: number
  buttons: Array<{ label: string; left: number; right: number; top: number; bottom: number; fontSize: string; display: string }>
}
const SLOT_METRICS = `[...document.querySelectorAll('.bs-gallery-slot-head')].filter((h) => h.getBoundingClientRect().width > 0).map((h) => {
  const hb = h.getBoundingClientRect()
  return { headTop: hb.top, headBottom: hb.bottom, headLeft: hb.left, headRight: hb.right, headSW: h.scrollWidth, headCW: h.clientWidth,
    buttons: [...h.querySelectorAll('button')].map((b) => { const r = b.getBoundingClientRect(); const cs = getComputedStyle(b); return { label: b.getAttribute('aria-label') || '', left: r.left, right: r.right, top: r.top, bottom: r.bottom, fontSize: cs.fontSize, display: cs.display } }) }
})`

async function galleryChecks(a: RealApp): Promise<void> {
  await a.js(`document.querySelectorAll('.bs-topbar-tab')[2].click()`)
  await a.sleep(700)
  for (const view of ['2 figures', '4 figures']) {
    await a.clickEl(`b => b.getAttribute('aria-label') === ${JSON.stringify(view)}`, '.bs-gallery-glyphs button')
    await a.sleep(500)
    const heads = await a.js<Metrics[]>(SLOT_METRICS)
    check(heads.length === (view === '2 figures' ? 2 : 4), `${sizeTag}: UI-45: ${view}: ${heads.length} slot strips are drawn`)
    for (const [i, h] of heads.entries()) {
      const tag = `${sizeTag}: UI-45: ${view} strip ${i + 1}`
      check(h.buttons.length === 3, `${tag}: three buttons (‹ › ×)`)
      const mid = (h.headTop + h.headBottom) / 2
      const big = h.buttons.every((b) => b.right - b.left >= 47.5 && b.bottom - b.top >= 47.5)
      check(big, `${tag}: every button is at least 48 x 48 px, twice the old 24 px (${h.buttons.map((b) => `${Math.round(b.right - b.left)}x${Math.round(b.bottom - b.top)}`).join(', ')})`)
      check(h.buttons.every((b) => b.fontSize === '32px'), `${tag}: the glyphs are 32 px, twice the old 16 px (${h.buttons.map((b) => b.fontSize).join(', ')})`)
      check(h.buttons.every((b) => Math.abs((b.top + b.bottom) / 2 - mid) <= 0.6), `${tag}: every button is centred on the strip's vertical middle`)
      const topGap = Math.min(...h.buttons.map((b) => b.top - h.headTop))
      const bottomGap = Math.min(...h.buttons.map((b) => h.headBottom - b.bottom))
      check(Math.abs(topGap - bottomGap) <= 1.5 && topGap >= 3, `${tag}: padding above and below is even (${topGap.toFixed(1)} / ${bottomGap.toFixed(1)} px)`)
      check(h.buttons.every((b) => b.left >= h.headLeft - 0.5 && b.right <= h.headRight + 0.5) && h.headSW <= h.headCW + 1, `${tag}: nothing is cut off (strip ${Math.round(h.headSW)} <= ${Math.round(h.headCW)} px wide)`)
    }
    if (SHOTS !== '') {
      const area = await a.js<{ x: number; y: number; width: number; height: number } | null>(`(() => { const e = document.querySelector('.bs-gallery-slots'); if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.floor(b.left), y: Math.floor(b.top), width: Math.ceil(b.width), height: Math.min(Math.ceil(b.height), 260) } })()`)
      if (area && view === '2 figures') {
        for (const theme of ['lightModern', 'darkModern']) {
          await setTheme(a, theme)
          // the strip as it was before this prompt (24 px / 16 px, 2 px padding above and below), drawn by the same page
          await a.js(`(() => { const s = document.createElement('style'); s.id = 'bs223-before'; s.textContent = '.bs-gallery-slot-head { padding: var(--bs-space-2) var(--bs-space-4) !important } .bs-gallery-slot-head .bs-gallery-slot-step { width: 24px !important; height: 24px !important; font-size: 16px !important } .bs-gallery-slot-head .bs-gallery-slot-x { width: auto !important; height: auto !important; padding: var(--bs-space-2) var(--bs-space-4) !important; font-size: 16px !important }'; document.head.appendChild(s) })()`)
          await a.shot(path.join(SHOTS, `gallery-strip-${theme === 'lightModern' ? 'light' : 'dark'}-${sizeTag}-before.png`), area)
          await a.js(`document.getElementById('bs223-before')?.remove()`)
          await a.shot(path.join(SHOTS, `gallery-strip-${theme === 'lightModern' ? 'light' : 'dark'}-${sizeTag}-after.png`), area)
        }
        await setTheme(a, 'lightModern')
      }
    }
  }
  await a.clickEl(`b => b.getAttribute('aria-label') === 'All figures'`, '.bs-gallery-glyphs button')
  await a.js(`document.querySelectorAll('.bs-topbar-tab')[0].click()`)
  await a.sleep(600)
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  const fixture = await buildFixture(root)
  const db = openOrCreateProjectDatabase(fixture.library)
  const plainNames = ['Plain A1', 'Plain A2', 'Plain A3', 'Plain B1', 'Plain B2', 'Plain B3']
  try {
    const src = path.join(root, 'extra')
    fs.mkdirSync(src, { recursive: true })
    const ids = new Map<string, string>()
    const names = [...plainNames, 'Set one a', 'Set one b', 'Set two a', 'Set two b']
    for (const [i, name] of names.entries()) {
      const file = path.join(src, `${name}.png`)
      const raw = Buffer.alloc(240 * 120)
      for (let p = 0; p < raw.length; p++) raw[p] = 30 + ((p * (i + 3)) % 150)
      await sharp(raw, { raw: { width: 240, height: 120, channels: 1 } }).png().toFile(file)
      const r = await commitImport(db, fixture.library, [{ path: file, fileSizeBytes: fs.statSync(file).size, hash: await sha256Stream(file), mimeType: 'image/png' }], null)
      if (r.importedCount !== 1) throw new Error(`import failed: ${name}`)
      ids.set(name, r.imageIds[0])
    }
    for (const [a1, a2] of [['Set one a', 'Set one b'], ['Set two a', 'Set two b']]) {
      const drop = handleImageOnImageDrop(db, ids.get(a1) as string, ids.get(a2) as string)
      if (!drop.ok) throw new Error(`could not make the set for ${a1}`)
    }
    const target = createFolder(db, null)
    renameItem(db, target.id, 'Target folder')
    setNames = listActiveItems(db).filter((i) => i.type === 'imageSet').map((i) => i.name)
    if (setNames.length !== 2) throw new Error(`expected two sets, found ${setNames.length}`)
  } finally {
    db.close()
  }

  const a = await launchRealApp(root)
  const d = new TourDriver(a, (ok, label) => check(ok === true, label), { userData: path.join(root, 'ud-normal'), shots: null, tag: '223' })
  check(await a.waitFor(`document.querySelectorAll('.bs-tree-row').length > 8`), 'the navigator lists the library')
  const sizes: Array<[number, number, string, string[], [string, string]]> = [
    [1280, 800, '1280x800', ['Plain A1', 'Plain A2', 'Plain A3'], ['Actin loading control', 'Phospho-ERK 20 min']],
    [1100, 750, '1100x750', ['Plain B1', 'Plain B2', 'Plain B3'], ['Plain B1', 'Plain B2']]
  ]
  for (const [w, h, tag, trio, pair] of sizes) {
    sizeTag = tag
    await a.size(w, h)
    await a.js(`document.querySelectorAll('.bs-topbar-tab')[0].click()`)
    await a.sleep(500)
    await setChecks(a, trio[0])
    await ladderChecks(a, pair[0], pair[1])
    await galleryChecks(a)
    await dragChecks(a, d, trio, 'Target folder')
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
  console.log(failures === 0 ? 'verify-visual-223: all checks passed' : `verify-visual-223: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
