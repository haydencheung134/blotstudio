// Prompt 336 - the ladder window in the REAL built app, for the tests that look at it: open a fixture image, take the Ladder tool, choose a ladder, place marks with real clicks.
import fs from 'node:fs'
import path from 'node:path'
import { completeTokens, resolveTheme, THEME_TOKEN_NAMES } from '../../src/shared/themes'
import type { RealApp } from './realApp'

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}
export const STACK = '.bs-image-canvas-pane .bs-image-canvas-stack'
export const PANEL = '.bs-mw-ladder-panel'

// Prompt 337 (LC-2): the ladder list shows the ladders ticked in Settings > Ladders. For a test that wants every ladder: call it before the app is launched, with its user-data folder.
export function tickEveryLadder(userData: string): void {
  const source = fs.readFileSync(path.resolve('src/renderer/src/data/ladderDefinitions.ts'), 'utf8')
  const ids = [...source.matchAll(/^ {4}id: '([^']+)'/gm)].map((m) => m[1])
  const file = path.join(userData, 'settings.json')
  fs.writeFileSync(file, JSON.stringify({ ...(JSON.parse(fs.readFileSync(file, 'utf8')) as object), shownLadders: ids }))
}

// Prompt 346 (R-3): width / height of a ladder's drawing and how much of it the drawn outline takes (fractions, its left and its bottom side), from its file (an <img>'s
// natural size is rounded to whole px). `src` is the built file: name-hash.svg
export function ladderDrawing(src: string): { ratio: number; outlineX: number; outlineBottom: number } {
  const name = path.basename(new URL(src).pathname).replace(/-.{8}\.svg$/, '.svg')
  const svg = fs.readFileSync(path.resolve('src/renderer/src/assets/ladders', name), 'utf8')
  const [left, top, w, h] = /viewBox="([^"]+)"/.exec(svg)![1].split(/[\s,]+/).map(Number)
  let outlineX = 0
  let outlineBottom = 0
  for (const [tag] of svg.matchAll(/<rect[^>]*outline[^>]*>/g)) {
    const of = (name: string): number => Number(new RegExp(`\\s${name}="([\\d.]+)"`).exec(tag)?.[1] ?? 0)
    if (of('x') < left - 1 || of('stroke-width') === 0) continue // another lane of the same file, or no line round it
    outlineX = (of('x') + of('stroke-width') / 2 - left) / w
    outlineBottom = (top + h - (of('y') + of('height') - of('stroke-width') / 2)) / h
  }
  return { ratio: w / h, outlineX, outlineBottom }
}

export async function setTheme(a: RealApp, id: string): Promise<void> {
  const theme = resolveTheme(id, false)
  const tokens = completeTokens(theme)
  const entries = THEME_TOKEN_NAMES.map((name) => [`--bs-${name}`, tokens[name]])
  await a.js(`(() => { const root = document.documentElement; for (const [k, v] of ${JSON.stringify(entries)}) root.style.setProperty(k, v); root.style.colorScheme = ${JSON.stringify(theme.type)}; root.dataset.theme = ${JSON.stringify(theme.id)} })()`)
  await a.sleep(300)
}

// focus events come as in a window the user works in, also when another window has the focus
export async function holdFocus(a: RealApp): Promise<void> {
  if (!a.win.webContents.debugger.isAttached()) a.win.webContents.debugger.attach('1.3')
  await a.win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
}

export async function clickAt(a: RealApp, x: number, y: number, wait = 450): Promise<void> {
  const at = { x: Math.round(x), y: Math.round(y) }
  a.win.webContents.sendInputEvent({ type: 'mouseMove', ...at })
  a.win.webContents.sendInputEvent({ type: 'mouseDown', ...at, button: 'left', clickCount: 1 })
  a.win.webContents.sendInputEvent({ type: 'mouseUp', ...at, button: 'left', clickCount: 1 })
  if (wait > 0) await a.sleep(wait)
}
export async function clickOn(a: RealApp, selector: string, wait = 450): Promise<boolean> {
  const at = await a.centerOf(selector)
  if (at) await clickAt(a, at.x, at.y, wait)
  return at !== null
}
export async function press(a: RealApp, keyCode: string): Promise<void> {
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode })
  if (keyCode.length === 1 || keyCode === 'Enter') a.win.webContents.sendInputEvent({ type: 'char', keyCode })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode })
  await a.sleep(150)
}

export const rectOf = (a: RealApp, selector: string): Promise<Rect | null> =>
  a.js<Rect | null>(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height } })()`)

export async function openImage(a: RealApp, name: string): Promise<boolean> {
  await a.js(`(() => {
    const r = [...document.querySelectorAll('.bs-tree-row')].find((x) => ((x.querySelector('.bs-tree-name') || x.querySelector('.bs-tree-cell--name') || {}).textContent || '').trim().startsWith(${JSON.stringify(name)}))
    const t = r && (r.querySelector('.bs-tree-name') || r.querySelector('.bs-tree-cell--name'))
    if (t) t.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window, detail: 1 }))
  })()`)
  const open = await a.waitFor(`!!document.querySelector('.bs-image-canvas')`, 8000)
  await a.sleep(900)
  return open
}

// takes the Ladder tool (its list opens when no ladder is chosen yet)
export async function takeLadderTool(a: RealApp): Promise<void> {
  if (await a.js<boolean>(`!!document.querySelector('${PANEL}') || !!document.querySelector('.bs-ladder-chooser')`)) return
  await clickOn(a, '[data-tutorial="mw-marker"] button', 600)
}

// Prompt 341 (FX-5): the list shows one type at a time. Every ladder in it, over the types that can be chosen; the type shown stays.
export const LADDER_LIST = '.bs-ladder-picker:not(.bs-motion-ghost)'
export const listedLadders = (a: RealApp): Promise<string[]> =>
  a.js<string[]>(`(async () => {
    const list = document.querySelector('${LADDER_LIST}'); if (!list) return []
    const drawn = () => new Promise((done) => setTimeout(done, 40))
    const was = list.querySelector('.bs-ladder-types [aria-checked="true"]'), names = []
    for (const type of list.querySelectorAll('.bs-ladder-types [data-type]:not(:disabled)')) {
      type.click(); await drawn()
      names.push(...[...list.querySelectorAll('.bs-ladder-picker-row__name')].map((e) => e.firstChild.textContent))
    }
    was.click(); await drawn()
    return names
  })()`)
export const showLadderType = (a: RealApp, type: 'protein' | 'dna' | 'rna'): Promise<boolean> => clickOn(a, `${LADDER_LIST} .bs-ladder-types [data-type="${type}"]`, 200)

// chooses a ladder by its short name, from the list as it opens first or from the window's title
export async function chooseLadder(a: RealApp, shortName: string): Promise<boolean> {
  await takeLadderTool(a)
  if (!(await a.js<boolean>(`!!document.querySelector('.bs-ladder-picker')`))) await clickOn(a, '.bs-ladder-title-picker', 300)
  const ok = await a.js<boolean>(`(async () => {
    const list = document.querySelector('${LADDER_LIST}')
    for (const type of list?.querySelectorAll('.bs-ladder-types [data-type]:not(:disabled)') ?? []) {
      type.click(); await new Promise((done) => setTimeout(done, 40))
      const row = [...list.querySelectorAll('.bs-ladder-picker-row')].find((r) => r.querySelector('.bs-ladder-picker-row__name')?.firstChild?.textContent === ${JSON.stringify(shortName)})
      if (row) { row.click(); return true }
    }
    return false
  })()`)
  await a.waitFor(`!document.querySelector('.bs-ladder-picker:not(.bs-motion-ghost)') && document.querySelector('.bs-ladder-title-label b')?.textContent === ${JSON.stringify(shortName)}`, 4000)
  await a.sleep(150)
  return ok
}

// a real click on the picture, at a fraction of its box
export async function placeAt(a: RealApp, fx: number, fy: number, wait = 450): Promise<void> {
  const s = await rectOf(a, STACK)
  if (s) await clickAt(a, s.x + s.w * fx, s.y + s.h * fy, wait)
}
