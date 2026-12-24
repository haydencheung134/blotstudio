// Prompt 302 (spec Rev 337 DU-2 / DU-3) - in the REAL built app, on a synthetic library in a temp folder: the library tree's right-click menu of an image offers `Duplicate image`;
// choosing it adds `<name> (copy)` right after the original in the tree; the copy's details show `Copy of "<original name>"` (a muted line, 12 px or larger, contrast 4.5:1 or
// more); the image canvas's own right-click menu (on the canvas, off any crop) offers `Duplicate image` too, and it makes a copy of the open image; the crop browser card's
// right-click menu offers it. Needs `npm run build` first.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-visual-duplicate-image.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, contrastRatio, launchRealApp, parseColour, prepareRealApp, type RealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const IMAGE_NAME = 'Phospho-ERK 20 min'
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-302-dup-'))
prepareRealApp(path.join(root, 'ud-normal'))

const ROWS = `[...document.querySelectorAll('.bs-tree-row')]`
const NAME_OF = `((x) => ((x.querySelector('.bs-tree-name') || x.querySelector('.bs-tree-cell--name') || {}).textContent || '').trim())`
const ROW = (starts: string, copy: boolean): string =>
  `(() => ${ROWS}.find((x) => { const t = ${NAME_OF}(x); return t.startsWith(${JSON.stringify(starts)}) && (t.includes('(copy') === ${copy}) }) || null)()`
const ROW_NAMES = `${ROWS}.map(${NAME_OF})`
const MENU = `[...document.querySelectorAll('.bs-context-menu-item')].map((e) => (e.textContent || '').trim())`
const CLICK_MENU = (label: string): string => `(() => { const e = [...document.querySelectorAll('.bs-context-menu-item')].find((x) => (x.textContent || '').trim() === ${JSON.stringify(label)}); if (!e) return false; e.click(); return true })()`

async function rightClickAt(a: RealApp, x: number, y: number): Promise<void> {
  a.win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(x), y: Math.round(y) })
  a.win.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(x), y: Math.round(y), button: 'right', clickCount: 1 })
  a.win.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(x), y: Math.round(y), button: 'right', clickCount: 1 })
  await a.sleep(500)
}
async function rightClickEl(a: RealApp, code: string): Promise<boolean> {
  const at = await a.js<{ x: number; y: number } | null>(`(() => { const e = ${code}; if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const b = e.getBoundingClientRect(); return { x: b.left + Math.min(60, b.width / 2), y: b.top + b.height / 2 } })()`)
  if (!at) return false
  await rightClickAt(a, at.x, at.y)
  return true
}
const copyCount = (a: RealApp): Promise<number> => a.js<number>(`${ROW_NAMES}.filter((t) => t.includes('(copy')).length`)

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  await buildFixture(root)
  const a = await launchRealApp(root)
  await a.size(1280, 800)
  check(await a.waitFor(`${ROWS}.length > 0`), 'the navigator lists the library')
  check(await a.waitFor(`(${ROW(IMAGE_NAME, false)}) !== null`), `the tree shows ${IMAGE_NAME}`)

  log.push('1. the library tree: right-click the image')
  check(await rightClickEl(a, ROW(IMAGE_NAME, false)), 'right-clicked the image row')
  const treeMenu = await a.js<string[]>(MENU)
  check(treeMenu.includes('Duplicate image'), `the image's menu offers Duplicate image (menu: ${treeMenu.join(' | ')})`)
  check(treeMenu.indexOf('Duplicate image') === treeMenu.indexOf('Replace image') + 1, 'it sits right after Replace image')
  await a.js(CLICK_MENU('Duplicate image'))
  check(await a.waitFor(`(${ROW(IMAGE_NAME, true)}) !== null`, 8000), 'the copy appears in the tree')
  const names = await a.js<string[]>(ROW_NAMES)
  const at = names.findIndex((t) => t.startsWith(IMAGE_NAME) && !t.includes('(copy'))
  const copyName = names.find((t) => t.startsWith(IMAGE_NAME) && t.includes('(copy')) ?? ''
  check(/\(copy\)/.test(copyName), `named with (copy): "${copyName}"`)
  check(names.indexOf(copyName) === at + 1, `right after the original in the tree (rows ${at} and ${names.indexOf(copyName)})`)

  log.push('2. the copy\'s details: Copy of "<original>"')
  await a.js(`(() => { const r = ${ROW(IMAGE_NAME, true)}; if (r) r.click() })()`)
  check(await a.waitFor(`document.querySelector('.bs-image-canvas')`, 10000), 'the copy is open on the canvas')
  check(await a.waitFor(`(document.querySelector('[data-copy-of]') || {}).textContent === ${JSON.stringify(`Copy of "${names[at]}"`)}`, 8000), `the details read Copy of "${names[at]}"`)
  const style = await a.js<{ size: number; fg: string; bg: string } | null>(`(() => {
    const e = document.querySelector('[data-copy-of]'); if (!e) return null
    let p = e, bg = 'rgba(0, 0, 0, 0)'
    while (p && (bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent')) { bg = getComputedStyle(p).backgroundColor; p = p.parentElement }
    const cs = getComputedStyle(e); return { size: parseFloat(cs.fontSize), fg: cs.color, bg }
  })()`)
  check(style !== null && style.size >= 12, `the line is ${style?.size ?? '?'} px (12 or larger)`)
  if (style) {
    const ratio = contrastRatio(parseColour(style.fg), parseColour(style.bg))
    check(ratio >= 4.5, `its contrast is ${ratio.toFixed(2)}:1 (4.5 or more)`)
  }
  await a.js(`(() => { const r = ${ROW(IMAGE_NAME, false)}; if (r) r.click() })()`)
  await a.sleep(1500)
  check(await a.js<boolean>(`document.querySelector('[data-copy-of]') === null`), 'the original shows no Copy of line')

  log.push('3. the image canvas: right-click off any crop')
  const box = await a.js<{ left: number; top: number; width: number; height: number } | null>(`(() => { const e = document.querySelector('.bs-image-canvas'); if (!e) return null; const b = e.getBoundingClientRect(); return { left: b.left, top: b.top, width: b.width, height: b.height } })()`)
  check(box !== null, 'the canvas is on screen')
  if (box) {
    const before = await copyCount(a)
    // a corner of the canvas, away from the crops in the middle of the blot
    await rightClickAt(a, box.left + 8, box.top + 8)
    let canvasMenu = await a.js<string[]>(MENU)
    if (!canvasMenu.includes('Duplicate image')) {
      await a.js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`)
      await rightClickAt(a, box.left + box.width - 8, box.top + box.height - 8)
      canvasMenu = await a.js<string[]>(MENU)
    }
    check(canvasMenu.includes('Duplicate image'), `the canvas's menu offers Duplicate image (menu: ${canvasMenu.join(' | ')})`)
    await a.js(CLICK_MENU('Duplicate image'))
    check(await a.waitFor(`${ROW_NAMES}.filter((t) => t.includes('(copy')).length === ${before + 1}`, 8000), 'it makes one more copy of the open image')
    const now = await a.js<string[]>(ROW_NAMES)
    check(now.some((t) => t.startsWith(IMAGE_NAME) && /\(copy 2\)/.test(t)), `the second copy is named (copy 2): ${now.filter((t) => t.includes('(copy')).join(' | ')}`)
  }

  log.push('4. the crop browser card (My Figures)')
  await a.clickEl(`(b) => (b.textContent || '').trim() === 'My Figures'`, '.bs-topbar-tab, button')
  const CARD = `[...document.querySelectorAll('.bs-pane--crop-browser .bs-crop-browser-item')].find((c) => c.offsetParent !== null) || null`
  check(await a.waitFor(`(${CARD}) !== null`, 8000), 'the crop browser lists crops')
  check(await rightClickEl(a, CARD), 'right-clicked a crop card')
  const cardMenu = await a.js<string[]>(MENU)
  check(cardMenu.includes('Duplicate image'), `the card's menu offers Duplicate image (menu: ${cardMenu.join(' | ')})`)
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-duplicate-image: all checks passed' : `verify-visual-duplicate-image: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
