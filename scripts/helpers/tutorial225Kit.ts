// Prompt 225 (spec Rev 302 TU-63, TU-64) - what the two real-app tests of the basics and Drawing regions rounds share: where the three dots of a 2-Line Area are on screen, the
// numbered circles and the dotted path the card draws, and where the demonstration cursor is (and whether its button is held) at a given moment of the demo.
import { DEMO_PRESS_SCALE, demoSegments, type DemoAction, type DemoSegment } from '../../src/shared/tutorialDemo'
import { samplePoint, sampleLineWidthPoint, type SampleLine } from '../../src/shared/tutorialSample'
import type { RealApp } from './realApp'
import path from 'node:path'
import { tutorialWordCount, TUTORIAL_WORD_LIMIT } from '../../src/shared/tutorialSteps'
import { boxOf, CURSOR, cursorAtPoint, inside, setClock, stopDemoFirst } from './tutorialReworkKit'

export const STACK = '.bs-image-canvas-pane .bs-image-canvas-stack'
export interface Pt {
  x: number
  y: number
}
export const dist = (p: Pt, q: Pt): number => Math.hypot(p.x - q.x, p.y - q.y)

// a blot fraction on screen (the picture is padded: samplePoint maps it into the stack's box)
export async function onBlot(a: RealApp, fx: number, fy: number): Promise<Pt | null> {
  const s = await boxOf(a, STACK)
  return s ? { x: s.l + (s.r - s.l) * samplePoint(fx), y: s.t + (s.b - s.t) * samplePoint(fy) } : null
}
// dots 1, 2 and 3 of a 2-Line Area line (press, release, click) on screen
export async function dotsOf(a: RealApp, line: SampleLine): Promise<[Pt, Pt, Pt] | null> {
  const w = sampleLineWidthPoint(line)
  const d1 = await onBlot(a, line.left.x, line.left.y)
  const d2 = await onBlot(a, line.right.x, line.right.y)
  const d3 = await onBlot(a, w.x, w.y)
  return d1 && d2 && d3 ? [d1, d2, d3] : null
}

// the numbered circles on screen: the centre of each mark by its number
export async function marksByNumber(a: RealApp): Promise<Array<{ n: number; x: number; y: number }>> {
  return a.js<Array<{ n: number; x: number; y: number }>>(`[...document.querySelectorAll('[data-mark-n]')].map((e) => { const r = e.getBoundingClientRect(); return { n: Number(e.getAttribute('data-mark-n')), x: r.left + r.width / 2, y: r.top + r.height / 2 } }).sort((p, q) => p.n - q.n)`)
}
// the dotted path pieces on screen: [[x,y], ...] per path
export async function guidePaths(a: RealApp): Promise<Pt[][]> {
  const raw = await a.js<string[]>(`[...document.querySelectorAll('[data-testid="tutorial-guide-path"]')].map((e) => e.getAttribute('data-points') || '')`)
  return raw.map((s) => s.split(' ').filter(Boolean).map((p) => ({ x: Number(p.split(',')[0]), y: Number(p.split(',')[1]) })))
}

// the cursor's place at demo time t, and whether its button is held (the cursor is drawn at DEMO_PRESS_SCALE while pressed)
export async function cursorAt(a: RealApp, t: number): Promise<{ x: number; y: number; held: boolean } | null> {
  await setClock(a, Math.round(t))
  const p = await cursorAtPoint(a)
  if (!p) return null
  const scale = await a.js<number>(`(() => { const c = ${CURSOR}; const s = c ? c.querySelector('svg') : null; if (!s) return 1; const m = /scale\\(([0-9.]+)\\)/.exec(s.style.transform || ''); return m ? Number(m[1]) : 1 })()`)
  return { x: p.x, y: p.y, held: scale < 0.99 }
}

// the segments of a 2-Line Area demo (the one drag, then the move to the width point, then the click): the pieces the checks look at
export function gestureSegments(demo: readonly DemoAction[]): { drag: DemoSegment & { kind: 'drag' }; move: DemoSegment & { kind: 'move' }; press: DemoSegment & { kind: 'press' }; release: DemoSegment & { kind: 'release' } } | null {
  const segs = demoSegments(demo)
  const di = segs.findIndex((s) => s.kind === 'drag')
  if (di < 0) return null
  const drag = segs[di] as DemoSegment & { kind: 'drag' }
  const after = segs.slice(di + 1)
  const move = after.find((s) => s.kind === 'move') as (DemoSegment & { kind: 'move' }) | undefined
  const press = after.find((s) => s.kind === 'press') as (DemoSegment & { kind: 'press' }) | undefined
  const release = after.filter((s) => s.kind === 'release').pop() as (DemoSegment & { kind: 'release' }) | undefined
  return move && press && release ? { drag, move, press, release } : null
}
export const HELD_SCALE = DEMO_PRESS_SCALE

// a card of a tour: its text has at most TUTORIAL_WORD_LIMIT words, the card is inside the window and its text is not cut off (the text's own box is inside the card's)
export async function cardFits(a: RealApp, check: (cond: boolean, label: string) => void, shots: string, tag: string, id: string, shotName: string | null): Promise<void> {
  const r = await a.js<{ text: string; card: { l: number; t: number; r: number; b: number }; textBox: { l: number; t: number; r: number; b: number }; win: { w: number; h: number } } | null>(`(() => {
    const card = document.querySelector('.bs-tutorial-card'); const text = document.querySelector('.bs-tutorial-card-text'); if (!card || !text) return null
    const c = card.getBoundingClientRect(); const t = text.getBoundingClientRect()
    return { text: text.textContent || '', card: { l: c.left, t: c.top, r: c.right, b: c.bottom }, textBox: { l: t.left, t: t.top, r: t.right, b: t.bottom }, win: { w: window.innerWidth, h: window.innerHeight } }
  })()`)
  check(r !== null, `${tag}: ${id}: the card is on screen`)
  if (!r) return
  const words = tutorialWordCount(r.text)
  check(words <= TUTORIAL_WORD_LIMIT, `${tag}: ${id}: the card text has ${words} words (at most ${TUTORIAL_WORD_LIMIT})`)
  check(inside(r.card, { l: 0, t: 0, r: r.win.w, b: r.win.h }, 1), `${tag}: ${id}: the card is inside the window`)
  check(inside(r.textBox, r.card, 1), `${tag}: ${id}: the text is not cut off (its box is inside the card)`)
  if (shotName) await a.shot(path.join(shots, shotName))
}

// a step has just opened (its demo clock may be frozen): let the first demo play run to its end (the card then takes presses), or stop it with a press on the card
export async function settleStep(a: RealApp): Promise<void> {
  await setClock(a, null)
  await a.waitFor(`document.querySelector('.bs-tutorial-card')?.getAttribute('data-first-play') !== 'none'`, 10000)
  await a.waitFor(`document.querySelector('.bs-tutorial-card')?.getAttribute('data-first-play') === 'done'`, 40000)
  await stopDemoFirst(a) // a replay may be running (three plays): the first press on the app would only stop it (TU-26)
}
