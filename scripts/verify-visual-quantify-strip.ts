// Prompt 313 (UQ-1..UQ-5) - the REAL built app on a SYNTHETIC library in a temp folder: the Quantify strip of Import and Label. `Quantify` and `Use as control` are PILLS (computed
// border-radius) in every state (off, on, hover); an image with regions shows the orange outline instead of a dot; in the mode the button has no fill, only the outline;
// the selected Signal / Background segment sits exactly under its label (centres within 2 px).
// BS313_SHOTS=<folder>: also save pictures (not part of the checks). Needs `npm run build` first.   npm run verify -- --lane 313 --only visual-quantify-strip --timeout 300
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { openOrCreateProjectDatabase, projectDbPath } from '../src/main/db/connection'
import { handleImageOnImageDrop } from '../src/main/db/imageSetRepository'
import { listActiveItems } from '../src/main/db/filesystemRepository'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, contrastRatio, launchRealApp, parseColour, prepareRealApp, type RealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS313_SHOTS'] ?? ''
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-313-strip-'))
prepareRealApp(path.join(root, 'ud-normal'))

const ROW = (name: string): string =>
  `[...document.querySelectorAll('.bs-tree-row')].find((x) => ((x.querySelector('.bs-tree-name') || x.querySelector('.bs-tree-cell--name') || {}).textContent || '').startsWith(${JSON.stringify(name)}))`
const altKey = (digit: '1'): string => `window.dispatchEvent(new KeyboardEvent('keydown', { key: '${digit}', code: 'Digit${digit}', altKey: true, bubbles: true }))`

interface Look { radius: string; shadow: string; bg: string; color: string; dot: boolean; label: string; w: number; h: number }
const look = (a: RealApp, sel: string): Promise<Look | null> =>
  a.js<Look | null>(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b) return null; const c = getComputedStyle(b); const r = b.getBoundingClientRect(); return { radius: c.borderTopLeftRadius, shadow: c.boxShadow, bg: c.backgroundColor, color: c.color, dot: !!b.querySelector('.bs-crop-toolbar-quantify-dot'), label: b.getAttribute('title') || '', w: r.width, h: r.height } })()`)
const isPill = (l: Look | null): boolean => !!l && parseFloat(l.radius) >= l.h / 2 - 0.5
const hasOutline = (l: Look | null): boolean => !!l && l.shadow !== 'none' && /inset/.test(l.shadow)

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  const fixture = await buildFixture(root)
  const ro = new Database(projectDbPath(fixture.library), { readonly: true, fileMustExist: true })
  const withRegions = ro.prepare('SELECT DISTINCT image_id AS id FROM quantification_regions').all() as Array<{ id: string }>
  ro.close()
  const db = openOrCreateProjectDatabase(fixture.library)
  let setName: string
  let regionImage: string
  let plainImage: string
  try {
    const items = listActiveItems(db).filter((i) => i.type === 'image')
    const regionItem = items.find((i) => withRegions.some((w) => w.id === i.id))
    const plain = items.find((i) => !withRegions.some((w) => w.id === i.id))
    if (!regionItem || !plain) throw new Error('the fixture has no image with regions and one without')
    regionImage = regionItem.name
    plainImage = plain.name
    if (!handleImageOnImageDrop(db, regionItem.id, plain.id).ok) throw new Error('could not make the image set')
    setName = listActiveItems(db).find((i) => i.type === 'imageSet')!.name
  } finally {
    db.close()
  }
  const a = await launchRealApp(root)
  await a.size(1280, 800)
  check(await a.waitFor(`document.querySelector('.bs-tree-row')`), 'the navigator lists the library')
  const layerRow = (name: string): string =>
    `[...document.querySelectorAll('.bs-tree-row')].find((x) => !x.querySelector('.bs-tree-disclosure') && ((x.querySelector('.bs-tree-name') || x.querySelector('.bs-tree-cell--name') || {}).textContent || '').includes(${JSON.stringify(name.slice(0, 8))}))`
  // the set's layers: the control toggle shows in a single-layer view of a set member
  await a.js(`(() => { (${ROW(setName)}).querySelector('.bs-tree-disclosure').click() })()`)
  await a.sleep(800)
  const open = async (name: string): Promise<void> => {
    await a.js(`(() => { (${layerRow(name)}).click() })()`)
    await a.waitFor(`document.querySelector('.bs-crop-overlay-canvas') && document.querySelector('.bs-crop-overlay-canvas').offsetParent`)
    await a.sleep(900)
  }
  const Q = '.bs-crop-toolbar-btn--quantify'

  // off, an image without regions
  await open(plainImage)
  let l = await look(a, Q)
  check(l !== null, `the Quantify button is there (${plainImage})`)
  check(isPill(l), `UQ-1 off: pill (radius ${l?.radius}, height ${l?.h})`)
  check(!hasOutline(l) && l?.dot === false, 'off, no regions: no outline, no dot')
  if (SHOTS) await a.shot(path.join(SHOTS, 'strip-off.png'))
  // hover
  const c = await a.js<{ x: number; y: number }>(`(() => { const r = document.querySelector('${Q}').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
  a.win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(c.x), y: Math.round(c.y) })
  await a.sleep(400)
  check(isPill(await look(a, Q)), 'UQ-1 hover: pill')
  if (SHOTS) await a.shot(path.join(SHOTS, 'strip-hover.png'))
  // pressed (mouse held)
  a.win.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(c.x), y: Math.round(c.y), button: 'left', clickCount: 1 })
  await a.sleep(200)
  check(isPill(await look(a, Q)), 'UQ-1 pressed: pill')
  a.win.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(c.x), y: Math.round(c.y), button: 'left', clickCount: 1 })
  await a.sleep(700)
  a.win.webContents.sendInputEvent({ type: 'mouseMove', x: 5, y: 5 })
  await a.sleep(500)
  // on
  l = await look(a, Q)
  check(await a.js<boolean>(`document.querySelector('${Q}').getAttribute('aria-pressed') === 'true'`), 'the click turned Quantify on')
  check(isPill(l), 'UQ-1 on: pill')
  check(hasOutline(l) && l?.dot === false, 'UQ-2/3 on: the orange outline')
  check(!!l && parseColour(l.bg)[3] === 0, `UQ-3 on: not filled (background ${l?.bg})`)
  if (l) {
    const bgPanel = await a.js<string>(`getComputedStyle(document.querySelector('.bs-crop-toolbar')).backgroundColor`)
    const cr = contrastRatio(parseColour(l.color), parseColour(bgPanel))
    check(cr >= 4.5, `UQ-3 on: text contrast ${cr.toFixed(2)}:1 is at least 4.5`)
  }
  if (SHOTS) await a.shot(path.join(SHOTS, 'strip-on.png'))
  // UQ-5: the Signal pill sits under its label
  const centred = async (): Promise<number> =>
    a.js<number>(`(() => { const sw = document.querySelector('.bs-switch'); const th = sw.querySelector('.bs-switch__thumb').getBoundingClientRect(); const o = [...sw.querySelectorAll('.bs-switch__option')].find((x) => x.getAttribute('aria-checked') === 'true'); const t = document.createRange(); t.selectNodeContents(o); const lr = t.getBoundingClientRect(); return Math.abs((th.left + th.right) / 2 - (lr.left + lr.right) / 2) })()`)
  const dSignal = await centred()
  check(dSignal <= 2, `UQ-5: Signal selected, the pill is centred under its label (off by ${dSignal.toFixed(1)} px)`)
  await a.js(`[...document.querySelectorAll('.bs-switch__option')].find((x) => x.textContent.trim() === 'Background').click()`)
  await a.sleep(700)
  const dBack = await centred()
  check(dBack <= 2, `UQ-5: Background selected, the pill is centred under its label (off by ${dBack.toFixed(1)} px)`)
  const widths = await a.js<number[]>(`[...document.querySelectorAll('.bs-switch__option')].map((x) => x.getBoundingClientRect().width)`)
  check(widths.length === 2 && Math.abs(widths[0]! - widths[1]!) <= 1, `UQ-5: equal segment widths (${widths.join(' / ')})`)
  await a.js(`[...document.querySelectorAll('.bs-switch__option')].find((x) => x.textContent.trim() === 'Signal').click()`)
  await a.sleep(500)
  if (SHOTS) await a.shot(path.join(SHOTS, 'strip-switch.png'))

  // an image with regions, Quantify off
  await a.js(`(() => { const b = document.querySelector('${Q}'); if (b.getAttribute('aria-pressed') === 'true') b.click() })()`)
  await open(regionImage)
  await a.js(`(() => { const b = document.querySelector('${Q}'); if (b.getAttribute('aria-pressed') === 'true') b.click() })()`)
  await a.sleep(800)
  l = await look(a, Q)
  check(isPill(l), 'UQ-1 off with regions: pill')
  check(hasOutline(l), 'UQ-2: an image with regions has the orange outline')
  check(l?.dot === false, 'UQ-2: the dot is gone')
  check(/region/i.test(l?.label ?? ''), `UQ-2: the tooltip still says there are regions ("${l?.label}")`)
  if (SHOTS) await a.shot(path.join(SHOTS, 'strip-regions.png'))

  // Use as control: in the single-layer view of a set member with Quantify on
  await a.js(`(() => { const b = document.querySelector('${Q}'); if (b && b.getAttribute('aria-pressed') !== 'true') b.click() })()`)
  await a.sleep(900)
  const u = await look(a, '.bs-crop-toolbar-btn--pill')
  check(u !== null, 'Use as control is in the strip for a set layer')
  check(isPill(u), `UQ-4: Use as control is a pill (radius ${u?.radius}, height ${u?.h})`)
  if (SHOTS) await a.shot(path.join(SHOTS, 'strip-control.png'))
  void altKey
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-quantify-strip: all checks passed' : `verify-visual-quantify-strip: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
