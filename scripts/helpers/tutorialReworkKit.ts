// Prompt 211 - small helpers the real-app tests of the reworked basics and drawing tours share (real input through sendInputEvent, the demo's test clock, the card's
// buttons, the drawn boxes). Each test is its own Electron process and its own temp userData; nothing here touches a real library.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { RealApp } from './realApp'

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
export const CURSOR = `document.querySelector('[data-testid="tutorial-demo-cursor"]')`
export const kicker = (n: number, of: number): string => `[...document.querySelectorAll('.bs-tutorial-card-kicker')].some((k) => k.textContent === 'Step ${n} of ${of}')`

export interface Box {
  l: number
  t: number
  r: number
  b: number
}
export const overlaps = (p: Box, q: Box): boolean => p.l < q.r && q.l < p.r && p.t < q.b && q.t < p.b
export const inside = (inner: Box | null, outer: Box | null, pad = 2): boolean => !!inner && !!outer && inner.l >= outer.l - pad && inner.t >= outer.t - pad && inner.r <= outer.r + pad && inner.b <= outer.b + pad

// a fresh temp root with the tutorial's pending start file (the way Start does): the tour and the step to open at
export function tutorialRoot(prefix: string, flow: string, step: number): { root: string; userData: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  const userData = path.join(root, 'ud')
  return { root, userData: (fs.mkdirSync(path.join(userData, 'tutorial'), { recursive: true }), fs.writeFileSync(path.join(userData, 'tutorial', 'open.json'), JSON.stringify({ step, flow, lastAccessedFolder: null }), 'utf8'), userData) }
}

export async function setClock(a: RealApp, ms: number | null): Promise<void> {
  await a.js(ms === null ? `delete window.__BS_TUTORIAL_DEMO_CLOCK` : `window.__BS_TUTORIAL_DEMO_CLOCK = ${ms}`)
  await sleep(250)
}

export async function realClickAt(a: RealApp, x: number, y: number): Promise<void> {
  const wc = a.win.webContents
  wc.sendInputEvent({ type: 'mouseMove', x: Math.round(x), y: Math.round(y) })
  await sleep(120)
  wc.sendInputEvent({ type: 'mouseDown', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 })
  await sleep(60)
  wc.sendInputEvent({ type: 'mouseUp', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 })
  await sleep(250)
}
export async function realClick(a: RealApp, selector: string): Promise<boolean> {
  const at = await a.centerOf(selector)
  if (!at) return false
  await realClickAt(a, at.x, at.y)
  return true
}
// Prompt 224 (spec Rev 302 TU-60): presses outside the card are held back during a step's FIRST demo play (`Watch first`). A test that presses the app while a
// demo may run stops it first with a real press on the card's title (a press on the card always stops a demo), then presses. A press on the card itself is not touched.
export async function stopDemoFirst(a: RealApp): Promise<void> {
  const visible = `(() => { const c = ${CURSOR}; return !!c && parseFloat(getComputedStyle(c).opacity) > 0.05 })()`
  const pending = `document.querySelector('.bs-tutorial-card')?.getAttribute('data-first-play') === 'pending'`
  // a step whose first play has not ended: wait for its demo to start (about 500 ms after the control is found), at most 8 s
  if (await a.js<boolean>(pending).catch(() => false)) await a.waitFor(`${visible} || !(${pending})`, 8000)
  if (!(await a.js<boolean>(visible).catch(() => false))) return
  const t = await a.centerOf('.bs-tutorial-card-title')
  if (!t) return
  await realClickAt(a, t.x, t.y)
  await a.waitFor(`!${visible}`, 3000)
  await a.waitFor(`!(${pending})`, 2000) // the overlay has taken the stop in (its gate reads it at the next press)
  await sleep(150)
}
export async function realClickPast(a: RealApp, selector: string): Promise<boolean> {
  if (!selector.includes('bs-tutorial')) await stopDemoFirst(a)
  return realClick(a, selector)
}
export async function realClickAtPast(a: RealApp, x: number, y: number): Promise<void> {
  const onCard = await a.js<boolean>(`!!document.elementFromPoint(${x}, ${y})?.closest('.bs-tutorial-layer')`).catch(() => false)
  if (!onCard) await stopDemoFirst(a)
  return realClickAt(a, x, y)
}
// Prompt 218: a real drag with the left button held (sendInputEvent): press at `from`, ten moves, release at `to`
export async function realDrag(a: RealApp, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  const wc = a.win.webContents
  wc.sendInputEvent({ type: 'mouseMove', x: Math.round(from.x), y: Math.round(from.y) })
  await sleep(150)
  wc.sendInputEvent({ type: 'mouseDown', x: Math.round(from.x), y: Math.round(from.y), button: 'left', clickCount: 1 })
  for (let i = 1; i <= 10; i++) {
    wc.sendInputEvent({ type: 'mouseMove', x: Math.round(from.x + ((to.x - from.x) * i) / 10), y: Math.round(from.y + ((to.y - from.y) * i) / 10), modifiers: ['leftButtonDown'] })
    await sleep(40)
  }
  wc.sendInputEvent({ type: 'mouseUp', x: Math.round(to.x), y: Math.round(to.y), button: 'left', clickCount: 1 })
  await sleep(450)
}
export function realKey(a: RealApp, keyCode: string): void {
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode })
}
export async function realType(a: RealApp, text: string): Promise<void> {
  for (const ch of text) {
    a.win.webContents.sendInputEvent({ type: 'char', keyCode: ch })
    await sleep(80)
  }
  await sleep(250)
}

// the card's own `‹` and `›` (DOM clicks: they are the tutorial's controls, not the app's)
export async function nextStep(a: RealApp): Promise<boolean> {
  return a.js<boolean>(`(() => { const b = document.querySelector('button[aria-label="Next step"]'); if (!b || b.disabled) return false; b.click(); return true })()`)
}
export async function prevStep(a: RealApp): Promise<boolean> {
  return a.js<boolean>(`(() => { const b = document.querySelector('button[aria-label="Previous step"]'); if (!b || b.disabled) return false; b.click(); return true })()`)
}
export const demoAppears = (a: RealApp): Promise<boolean> => a.waitFor(`${CURSOR} !== null`, 15000)
export const demoDone = (a: RealApp): Promise<boolean> => a.waitFor(`${CURSOR} === null`, 60000)

export async function boxOf(a: RealApp, selector: string): Promise<Box | null> {
  return a.js<Box | null>(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => { const r = x.getBoundingClientRect(); return r.width > 0 && r.height > 0 }); if (!e) return null; const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom } })()`)
}
export async function cursorAtPoint(a: RealApp): Promise<{ x: number; y: number } | null> {
  return a.js<{ x: number; y: number } | null>(`(() => { const c = ${CURSOR}; if (!c) return null; return { x: parseFloat(c.style.left), y: parseFloat(c.style.top) } })()`)
}
export async function drawnBox(a: RealApp): Promise<Box | null> {
  return a.js<Box | null>(`(() => {
    const c = document.querySelector('[data-testid="tutorial-demo-shape"]'); if (!c || c.width === 0) return null
    const ctx = c.getContext('2d'); const d = ctx.getImageData(0, 0, c.width, c.height).data
    const dpr = c.width / window.innerWidth
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity
    for (let y = 0; y < c.height; y += 2) for (let x = 0; x < c.width; x += 2) if (d[(y * c.width + x) * 4 + 3] > 0) { const X = x / dpr, Y = y / dpr; if (X < l) l = X; if (X > r) r = X; if (Y < t) t = Y; if (Y > b) b = Y }
    return r < 0 ? null : { l, t, r, b }
  })()`)
}
