// Prompt 213 (spec Rev 300 TP-5, TP-6; TU-18, TU-19) - the driver that walks a whole tour in the REAL built app with each step's EXPECTED input, sent as real input
// events (sendInputEvent; Alt held where a step needs it) and, for the basics `figure` step, a REAL HTML5 drag through the Chrome DevTools Protocol
// (webContents.debugger: Input.setInterceptDrags + Input.dispatchMouseEvent, then Input.dispatchDragEvent dragEnter / dragOver / drop with the drag's own data).
// Electron's sendInputEvent mouse events start Chromium's native OS drag loop, which blocks the main process; an intercepted drag never enters that loop.
// At every step it checks: the step's control is live, the step's demo starts (its first frame), the step moves on by itself (or by a real press on `›` on a
// card-only step), the demo is gone when the step changes, the step never jumps back (a page-side recorder of the card's kicker), and the planned state is in the
// sample library (the app's own tutorial progress, and the sample database read-only). Used by verify-visual-tutorial-start-all (one `Start all` chain) and
// verify-tutorial-walk (each tour alone). Runs inside an Electron child (scripts/helpers/startAllChild.ts, tutorialWalkChild.ts); nothing here touches a real library.
import { dialog, type WebContents } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import type { RealApp } from './realApp'
import {
  sampleBandCentre, sampleLineWidthPoint, sampleRectangleRows, sampleRowLine, sampleRowRect, SAMPLE_ADJUST, SAMPLE_BACKGROUND, SAMPLE_BLOT_HEIGHT, SAMPLE_BLOT_WIDTH, SAMPLE_ROW_A, SAMPLE_ROWS_B, SAMPLE_ROWS_H, SAMPLE_TURN_DEG, SAMPLE_TURN_SIDEWAYS,
  sampleLaneBand, samplePoint, SAMPLE_CONTENT_SCALE, SAMPLE_CROP_PROTEIN, SAMPLE_FOLDER_NAME, SAMPLE_FOLDER_PROTEIN, SAMPLE_SINGLE_NAME, SAMPLE_LADDER_BAND_FRACTIONS, SAMPLE_LADDER_TILT_DEG, SAMPLE_LIBRARY_FOLDER, SAMPLE_SET_CHANNEL_NAMES, SAMPLE_SET_NAME } from '../../src/shared/tutorialSample'
import { TUTORIAL_FLOWS, TUTORIAL_IMPORT_FILE, TUTORIAL_MERGED_CELL, TUTORIAL_MERGED_HANDLE, nextTutorialFlow, TUTORIAL_REVIEW_PILL, tutorialFlowOpensPackage, type TutorialFlow, type TutorialStep } from '../../src/shared/tutorialSteps'

export interface Pt {
  x: number
  y: number
}
interface Box {
  l: number
  t: number
  r: number
  b: number
}
export type Report = (ok: boolean | 'blocked', label: string) => void

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const STACK = '.bs-image-canvas-pane .bs-image-canvas-stack'
const CURSOR = `document.querySelector('[data-testid="tutorial-demo-cursor"]')`
const DEMO_VISIBLE = `(() => { const c = ${CURSOR}; return !!c && parseFloat(getComputedStyle(c).opacity) > 0.05 })()`

// the sample picture: the blot (480 x 320 px) in the middle of a picture twice its size (SL-1); the planned places of tutorialPlan.ts, in image pixels
const W = 480
const H = 320
const OX = (W / SAMPLE_CONTENT_SCALE - W) / 2
const OY = (H / SAMPLE_CONTENT_SCALE - H) / 2
const near = (a: number | undefined, b: number, tol = 0.6): boolean => a !== undefined && Math.abs(a - b) <= tol

// the page-side recorder: every change of the card's kicker, title and the demo cursor's visibility, with its time (performance.now). Installed once per page load.
const RECORDER = `(() => {
  if (window.__bsWalk) return true
  const w = { seq: [] }
  window.__bsWalk = w
  let last = ''
  setInterval(() => {
    const k = document.querySelector('.bs-tutorial-card-kicker')?.textContent ?? ''
    const t = document.querySelector('.bs-tutorial-card-title')?.textContent ?? ''
    const c = document.querySelector('[data-testid="tutorial-demo-cursor"]')
    const vis = !!c && parseFloat(getComputedStyle(c).opacity) > 0.05
    const key = k + '|' + t + '|' + vis
    if (key !== last) { last = key; w.seq.push({ at: performance.now(), k, t, vis, play: c ? c.getAttribute('data-demo-play') : null }) }
  }, 30)
  return true
})()`
interface Sample {
  at: number
  k: string
  t: string
  vis: boolean
  play: string | null
}

// Prompt 247 (R-2): the navigator's highlight of a source row lasts REVEAL_HIGHLIGHT_MS (2 s) and the step moves on at the same moment, so a check that polls for it after
// the press can come too late (about 1 run in 3 under load: the step moved on, the highlight had been drawn and was gone). A page-side latch, set by a MutationObserver
// before the press, records that the highlight was drawn (and for how long), so the check waits on the state, not on being quick.
export const REVEAL_LATCH = `(() => { const w = window; if (w.__bsRevealObs) w.__bsRevealObs.disconnect(); w.__bsRevealSeen = false; w.__bsRevealFrom = 0; w.__bsRevealMs = -1
  const look = () => { const on = !!document.querySelector('.bs-tree-row--revealed'); if (on && !w.__bsRevealSeen) { w.__bsRevealSeen = true; w.__bsRevealFrom = performance.now() } if (!on && w.__bsRevealSeen && w.__bsRevealMs < 0) w.__bsRevealMs = Math.round(performance.now() - w.__bsRevealFrom) }
  w.__bsRevealObs = new MutationObserver(look); w.__bsRevealObs.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] }); return true })()`
export const REVEAL_SEEN = `(window.__bsRevealSeen === true || !!document.querySelector('.bs-tree-row--revealed'))`

export class TourDriver {
  readonly wc: WebContents
  constructor(
    readonly a: RealApp,
    readonly report: Report,
    readonly opts: { userData: string; shots: string | null; tag: string; note?: (text: string) => void }
  ) {
    this.wc = a.win.webContents
  }

  get sampleRoot(): string {
    return path.join(this.opts.userData, 'tutorial', 'session', SAMPLE_LIBRARY_FOLDER)
  }
  note(text: string): void {
    this.opts.note?.(text)
  }

  // ----- real input (sendInputEvent) -----
  move(p: Pt, modifiers: Array<'alt' | 'leftButtonDown'> = []): void {
    this.wc.sendInputEvent({ type: 'mouseMove', x: Math.round(p.x), y: Math.round(p.y), modifiers })
  }
  async click(p: Pt, button: 'left' | 'right' = 'left'): Promise<void> {
    this.move(p)
    await sleep(120)
    this.wc.sendInputEvent({ type: 'mouseDown', x: Math.round(p.x), y: Math.round(p.y), button, clickCount: 1 })
    await sleep(60)
    this.wc.sendInputEvent({ type: 'mouseUp', x: Math.round(p.x), y: Math.round(p.y), button, clickCount: 1 })
    await sleep(300)
  }
  async clickSel(selector: string, label: string, button: 'left' | 'right' = 'left'): Promise<boolean> {
    const p = await this.centre(selector)
    if (!p) {
      this.report(false, `${this.opts.tag}: ${label}: ${selector} is on screen`)
      return false
    }
    await this.click(p, button)
    return true
  }
  async drag(from: Pt, to: Pt, alt = false): Promise<void> {
    const mods: Array<'alt' | 'leftButtonDown'> = alt ? ['alt'] : []
    this.move(from, mods)
    await sleep(150)
    this.wc.sendInputEvent({ type: 'mouseDown', x: Math.round(from.x), y: Math.round(from.y), button: 'left', clickCount: 1, modifiers: mods })
    const steps = 10
    for (let i = 1; i <= steps; i++) {
      this.move({ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps }, [...mods, 'leftButtonDown'])
      await sleep(40)
    }
    this.wc.sendInputEvent({ type: 'mouseUp', x: Math.round(to.x), y: Math.round(to.y), button: 'left', clickCount: 1, modifiers: mods })
    await sleep(400)
  }
  key(keyCode: string): void {
    this.wc.sendInputEvent({ type: 'keyDown', keyCode })
    this.wc.sendInputEvent({ type: 'keyUp', keyCode })
  }
  async typeText(text: string): Promise<void> {
    for (const ch of text) {
      this.wc.sendInputEvent({ type: 'char', keyCode: ch })
      await sleep(80)
    }
    await sleep(250)
  }

  // ----- a REAL HTML5 drag through the DevTools protocol: the page's own dragstart writes the data, the target's own dragover / drop read it -----
  async htmlDrag(from: Pt, to: Pt): Promise<{ started: boolean; types: string[] }> {
    const dbg = this.wc.debugger
    const attachedHere = !dbg.isAttached()
    if (attachedHere) dbg.attach('1.3')
    type DragData = { items?: Array<{ mimeType: string; data: string }>; dragOperationsMask?: number }
    const box: { data: DragData | null } = { data: null }
    const onMessage = (_event: unknown, method: string, params: { data?: DragData }): void => {
      if (method === 'Input.dragIntercepted' && params.data) box.data = params.data
    }
    dbg.on('message', onMessage)
    const mouse = (type: string, p: Pt, buttons: number): Promise<unknown> =>
      dbg.sendCommand('Input.dispatchMouseEvent', { type, x: Math.round(p.x), y: Math.round(p.y), button: 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1 })
    try {
      await dbg.sendCommand('Input.setInterceptDrags', { enabled: true })
      await mouse('mouseMoved', from, 0)
      await sleep(120)
      await mouse('mousePressed', from, 1)
      await sleep(80)
      const steps = 14
      for (let i = 1; i <= steps; i++) {
        await mouse('mouseMoved', { x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps }, 1)
        await sleep(40)
      }
      for (let i = 0; i < 20 && !box.data; i++) await sleep(50)
      const got = box.data
      if (!got) {
        await mouse('mouseReleased', to, 0)
        return { started: false, types: [] }
      }
      const drag = (type: string): Promise<unknown> => dbg.sendCommand('Input.dispatchDragEvent', { type, x: Math.round(to.x), y: Math.round(to.y), data: got })
      await drag('dragEnter')
      await sleep(60)
      await drag('dragOver')
      await sleep(60)
      await drag('drop')
      await sleep(80)
      await mouse('mouseReleased', to, 0)
      return { started: true, types: (got.items ?? []).map((i) => i.mimeType) }
    } finally {
      await dbg.sendCommand('Input.setInterceptDrags', { enabled: false }).catch(() => undefined)
      dbg.removeListener('message', onMessage)
      if (attachedHere) dbg.detach()
    }
  }

  // ----- reading the page -----
  async box(selector: string): Promise<Box | null> {
    return this.a.js<Box | null>(
      `(() => { const e = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => { const r = x.getBoundingClientRect(); return r.width > 0 && r.height > 0 }); if (!e) return null; const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom } })()`
    )
  }
  async centre(selector: string): Promise<Pt | null> {
    const b = await this.box(selector)
    return b ? { x: (b.l + b.r) / 2, y: (b.t + b.b) / 2 } : null
  }
  // a point on the open blot, as a fraction of the BLOT (the same fractions the steps' expects use; the picture's margins are mapped by samplePoint)
  async onBlot(fx: number, fy: number): Promise<Pt | null> {
    const s = await this.box(STACK)
    return s ? { x: s.l + (s.r - s.l) * samplePoint(fx), y: s.t + (s.b - s.t) * samplePoint(fy) } : null
  }
  kicker(): Promise<string> {
    return this.a.js<string>(`document.querySelector('.bs-tutorial-card-kicker')?.textContent ?? ''`).catch(() => '')
  }
  title(): Promise<string> {
    return this.a.js<string>(`document.querySelector('.bs-tutorial-card-title')?.textContent ?? ''`).catch(() => '')
  }
  hint(): Promise<string> {
    return this.a.js<string>(`document.querySelector('[data-testid="tutorial-hint"]')?.textContent ?? ''`).catch(() => '')
  }
  async progress(): Promise<Record<string, unknown>> {
    return (await this.a.js<Record<string, unknown> | null>('window.api.tutorial.progress()').catch(() => null)) ?? {}
  }
  async status(): Promise<{ currentPath: string | null; tutorial: { flow: string; allTours?: boolean; cropId: string; panelId: string } | null } | null> {
    return this.a.js<{ currentPath: string | null; tutorial: { flow: string; allTours?: boolean; cropId: string; panelId: string } | null } | null>('window.api.library.getStatus()').catch(() => null)
  }
  // the sample library's database, read-only (the app keeps writing it; a read never changes it)
  db<T>(read: (db: Database.Database) => T): T | null {
    const file = path.join(this.sampleRoot, 'project.sqlite')
    if (!fs.existsSync(file)) return null
    const db = new Database(file, { readonly: true, fileMustExist: true })
    try {
      return read(db)
    } finally {
      db.close()
    }
  }
  async installRecorder(): Promise<void> {
    await this.a.js(RECORDER)
  }
  async recorded(): Promise<Sample[]> {
    return (await this.a.js<Sample[] | null>('window.__bsWalk ? window.__bsWalk.seq : null').catch(() => null)) ?? []
  }
  async resetRecorder(): Promise<void> {
    await this.a.js('window.__bsWalk && (window.__bsWalk.seq = [])').catch(() => undefined)
  }
  async shot(name: string): Promise<void> {
    if (this.opts.shots) await this.a.shot(path.join(this.opts.shots, name))
  }
  // a real press on the card's title: the tutorial's own card (never refused); a real press stops a running demo (TU-26)
  async pressCard(): Promise<void> {
    const t = await this.centre('.bs-tutorial-card-title')
    if (t) await this.click(t)
  }
  // a real press on the card's `›` (on a card-only step, the last step of a tour without a done rule, and the finished card's `Next tour`)
  async pressNext(label: string): Promise<boolean> {
    const p = await this.centre('.bs-tutorial-card button.bs-tutorial-nav[aria-label^="Next"]')
    const enabled = await this.a.js<boolean>(`(() => { const b = document.querySelector('.bs-tutorial-card button.bs-tutorial-nav[aria-label^="Next"]'); return !!b && !b.disabled })()`)
    if (!p || !enabled) {
      this.report(false, `${this.opts.tag}: ${label}: the card's \`›\` is live`)
      return false
    }
    await this.click(p)
    return true
  }
}

// ----- each step's expected input, as a user gives it (the points are the steps' own expects) -----
type Action = (d: TourDriver, tag: string) => Promise<void>

async function hoverOpen(d: TourDriver, entry: string, row: string): Promise<boolean> {
  const p = await d.centre(entry)
  if (!p) return false
  d.move({ x: p.x + 3, y: p.y })
  await sleep(120)
  d.move(p)
  const open = await d.a.waitFor(`!!document.querySelector(${JSON.stringify(row)})`, 5000)
  await sleep(350) // the list's opening
  return open
}
async function dragOnBlot(d: TourDriver, f: [number, number], t: [number, number], alt = false): Promise<void> {
  const from = await d.onBlot(f[0], f[1])
  const to = await d.onBlot(t[0], t[1])
  if (from && to) await d.drag(from, to, alt)
}
async function clickOnBlot(d: TourDriver, fx: number, fy: number): Promise<void> {
  const p = await d.onBlot(fx, fy)
  if (p) await d.click(p)
}
const CROP_ENTRY = '[data-tutorial="crop-tool"] .bs-tool-picker__entry'
const REGION_ENTRY = '[data-tutorial="quant-region"] .bs-tool-picker__entry'

// the basics figure step: the crop card dragged into the merged middle cell by a REAL HTML5 drag; the drop is checked in the data and in the drawn figure
async function figureDrop(d: TourDriver, tag: string): Promise<void> {
  await d.a.waitFor(`!!document.querySelector('.bs-crop-browser-item') && !!window.__BS_TUTORIAL_AREA_BOX && !!window.__BS_TUTORIAL_AREA_BOX(${JSON.stringify(TUTORIAL_MERGED_CELL)})`, 15000)
  await sleep(400)
  const area = await d.a.js<{ left: number; top: number; width: number; height: number } | null>(`window.__BS_TUTORIAL_AREA_BOX(${JSON.stringify(TUTORIAL_MERGED_CELL)})`)
  const item = await d.centre('.bs-crop-browser-item')
  d.report(area !== null && item !== null, `${tag}: the crop card and the merged cell are on screen (cell ${JSON.stringify(area)})`)
  if (!area || !item) return
  const cell = { x: Math.round(area.left), y: Math.round(area.top), width: Math.max(1, Math.round(area.width)), height: Math.max(1, Math.round(area.height)) }
  const before = await d.wc.capturePage(cell)
  const target = { x: area.left + area.width / 2, y: area.top + area.height / 2 }
  // the first cell that holds a crop, watched while the drop happens (before the step's planned result is written): the real drop's own cell
  const status = await d.status()
  const panelId = status?.tutorial?.panelId ?? ''
  let firstFilled: string | null = null
  let watching = true
  const watch = (async (): Promise<void> => {
    while (watching && firstFilled === null) {
      firstFilled = d.db((db) => (db.prepare(`SELECT c.id AS id FROM figure_cells c JOIN figure_rows r ON r.id = c.row_id WHERE r.panel_id = ? AND c.content_type = 'crop' LIMIT 1`).get(panelId) as { id: string } | undefined)?.id ?? null)
      await sleep(25)
    }
  })()
  const drag = await d.htmlDrag(item, target)
  d.report(drag.started, `${tag}: TP-5: a REAL HTML5 drag started from the crop card (the page's own dragstart; data ${drag.types.join(', ') || 'none'})`)
  const until = Date.now() + 6000
  while (firstFilled === null && Date.now() < until) await sleep(50)
  watching = false
  await watch
  const merged = d.db((db) => (db.prepare(`SELECT c.id AS id, c.crop_annotation_id AS crop, c.content_type AS kind FROM figure_cells c JOIN figure_rows r ON r.id = c.row_id WHERE r.panel_id = ? AND EXISTS (SELECT 1 FROM cell_groups g WHERE g.primary_cell_id = c.id)`).get(panelId) as { id: string; crop: string | null; kind: string } | undefined) ?? null)
  d.report(merged !== null && firstFilled === merged.id, `${tag}: TP-5: the real drop itself put the crop in the merged middle cell (first filled cell ${firstFilled}, merged cell ${merged?.id})`)
  // drawn: the merged cell's pixels changed from the empty cell to a picture
  await sleep(1200)
  const after = await d.wc.capturePage(cell)
  const a = before.toBitmap()
  const b = after.toBitmap()
  let changed = 0
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 30) changed++
  const share = n > 0 ? changed / (n / 4) : 0
  d.report(share > 0.2, `${tag}: TP-5: the crop is DRAWN in the merged cell's box (${Math.round(share * 100)} % of its pixels changed)`)
  await d.shot(`basics-figure-drop-merged-cell-${d.opts.tag}.png`)
}

const ACTIONS: Record<string, Action> = {
  'basics/import': async (d) => {
    await d.a.waitFor(`!!document.querySelector('.bs-filenav-entry-name[title="${TUTORIAL_IMPORT_FILE}"]')`, 15000)
    await sleep(300)
    await d.clickSel(`.bs-filenav-entry-name[title="${TUTORIAL_IMPORT_FILE}"]`, 'the file row')
    await d.clickSel('.bs-import-strip-footer .bs-filenav-btn--primary', 'Import')
  },
  'basics/crop': async (d) => {
    // Prompt 225 (TU-63): `Crop` is on already (2-Line Area is armed when the step starts; a press on the button would switch it off). Press at dot 1, drag along the band centres, release at dot 2, then click dot 3 for the width (all derived from the row's geometry)
    await dragOnBlot(d, [BASICS_LINE.left.x, BASICS_LINE.left.y], [BASICS_LINE.right.x, BASICS_LINE.right.y])
    await clickOnBlot(d, BASICS_WIDTH.x, BASICS_WIDTH.y)
  },
  // Prompt 218 (TU-48): the entry name is its own step now: press the entry field, type `Experiment 1`, Enter
  'basics/entry': async (d, tag) => {
    const field = 'input[data-tutorial="entry-name"]'
    await d.clickSel(field, 'the entry-name field')
    const focused = `document.activeElement === document.querySelector('${field}')`
    if (!(await d.a.waitFor(focused, 1500))) await d.clickSel(field, 'the entry-name field (again)')
    d.report(await d.a.waitFor(focused, 3000), `${tag}: the press puts the caret in the entry-name field`)
    await d.typeText('Experiment 1')
    d.key('Enter')
  },
  'basics/label': async (d, tag) => {
    const field = 'input[data-tutorial="protein-name"]'
    d.report(await d.a.waitFor(`document.querySelector('${field}')?.value === ''`, 10000), `${tag}: the label field starts empty`)
    await d.clickSel(field, 'the protein field')
    // Prompt 216: the first press may only stop the label step's demo (TU-26) while it holds the field's list open; a second press then puts the caret in the field
    const focused = `document.activeElement === document.querySelector('${field}')`
    if (!(await d.a.waitFor(focused, 1500))) await d.clickSel(field, 'the protein field (again)')
    d.report(await d.a.waitFor(focused, 3000), `${tag}: the press puts the caret in the label field`)
    await d.typeText('A')
    const row = `.bs-suggest-option[data-suggest-text="${SAMPLE_CROP_PROTEIN}"]`
    d.report(await d.a.waitFor(`!!document.querySelector('${row}')`, 5000), `${tag}: typing A opens the list with ${SAMPLE_CROP_PROTEIN}`)
    await d.clickSel(row, 'the Actin row')
    d.key('Enter')
  },
  'basics/figure': async (d, tag) => figureDrop(d, tag),
  'basics/export': async (d, tag) => {
    await d.clickSel('[data-tutorial="export-figure"] .bs-figure-grid-finish-arrow', 'Finish ▾')
    d.report(await d.a.waitFor(`document.querySelectorAll('[data-testid="tutorial-callout-label"]').length >= 6`, 8000), `${tag}: Finish ▾ opens with a callout per option`)
    // Prompt 218 (TU-48): a press on any option finishes the tour (this one only toasts and saves nothing)
    await d.clickSel('[data-finish-entry="saveLibrary"]', 'Save to library')
  },
  // Prompt 219 (spec Rev 301 TU-50): the Files and folders tour's twelve steps (the three card steps move on by `›`)
  'files/single': async (d) => {
    await d.clickSel(`[data-tree-name="${SAMPLE_SINGLE_NAME}"] .bs-tree-name`, 'the single image row')
  },
  'files/set': async (d) => {
    // K-8 (Prompt 283): a set opens only from its disclosure arrow
    await d.clickSel(`[data-tree-name="${SAMPLE_SET_NAME}"] .bs-tree-disclosure`, 'the arrow of the image set row')
  },
  'files/channels': async (d, tag) => {
    d.report(await d.a.waitFor(`document.querySelectorAll('[data-tutorial="channels"] .bs-channels-panel-row').length === 2`, 10000), `${tag}: the set's two channels are listed`)
    await sleep(300)
    await d.clickSel('[data-tutorial="channels"] .bs-channels-panel-row:nth-child(2) .bs-channel-chip', 'the second channel')
    await sleep(300)
    await d.clickSel('[data-tutorial="channels"] .bs-channels-panel-visibility:not(.bs-channels-panel-visibility--hidden)', 'the eye of a shown channel')
  },
  'files/folder': async (d) => {
    await d.clickSel(`[data-tree-name="${SAMPLE_FOLDER_NAME}"] .bs-tree-name`, 'the folder row')
  },
  'files/spill': async (d) => {
    await d.clickSel('[data-tutorial="file-tree"] .bs-flat-toggle', 'Spill')
  },
  'files/sort': async (d) => {
    await d.clickSel('[data-tutorial="file-tree"] .bs-tree-col-header.bs-tree-cell--name', 'Name')
    await d.clickSel('[data-tutorial="file-tree"] .bs-tree-col-header.bs-tree-cell--edited', 'Edited')
  },
  'files/sourceGallery': async (d, tag) => {
    d.report(await d.a.waitFor(`!!document.querySelector('[data-tutorial="gallery"] .bs-gallery-card')`, 15000), `${tag}: the Gallery shows the sample figure`)
    await sleep(300)
    await d.clickSel('[data-tutorial="gallery"] .bs-gallery-card', 'the figure card', 'right')
    d.report(await d.a.waitFor(`!!document.querySelector('.bs-context-menu:not([data-demo-owned]) [data-menu-label="Go to figure"]')`, 4000), `${tag}: the card's menu has Go to figure`)
    await d.clickSel('.bs-context-menu:not([data-demo-owned]) [data-menu-label="Go to figure"]', 'Go to figure')
  },
  'files/sourceFigure': async (d, tag) => {
    await d.a.js(REVEAL_LATCH)
    await d.a.waitFor(`!!window.__BS_TUTORIAL_AREA_BOX && !!window.__BS_TUTORIAL_AREA_BOX(${JSON.stringify(TUTORIAL_MERGED_CELL)})`, 15000)
    await sleep(400)
    const area = await d.a.js<{ left: number; top: number; width: number; height: number } | null>(`window.__BS_TUTORIAL_AREA_BOX(${JSON.stringify(TUTORIAL_MERGED_CELL)})`)
    if (area) await d.click({ x: area.left + area.width / 2, y: area.top + area.height / 2 }, 'right')
    d.report(await d.a.waitFor(`!!document.querySelector('.bs-context-menu:not([data-demo-owned]) [data-menu-label="Go to source"]')`, 4000), `${tag}: the crop cell's menu has Go to source`)
    await d.clickSel('.bs-context-menu:not([data-demo-owned]) [data-menu-label="Go to source"]', 'Go to source')
  },
  // Prompt 311 (spec Rev 338 TU-R1): the review tour's two action steps, in the view-only sample package: the same presses as the files tour's Go to source steps
  'review/figure': async (d, tag) => ACTIONS['files/sourceGallery'](d, tag),
  'review/source': async (d, tag) => ACTIONS['files/sourceFigure'](d, tag),
  'files/sourceCrop': async (d, tag) => {
    await d.a.js(REVEAL_LATCH)
    await d.a.waitFor(`[...document.querySelectorAll('.bs-crop-browser-item')].some((n) => (n.textContent || '').includes(${JSON.stringify(SAMPLE_FOLDER_PROTEIN)}))`, 10000)
    const card = await d.a.js<Pt | null>(`(() => { const e = [...document.querySelectorAll('.bs-crop-browser-item')].find((n) => (n.textContent || '').includes(${JSON.stringify(SAMPLE_FOLDER_PROTEIN)})); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 } })()`)
    if (card) await d.click(card, 'right')
    const item = `[...document.querySelectorAll('.bs-context-menu-item')].find((e) => (e.textContent || '').includes('Go to source'))`
    d.report(await d.a.waitFor(`!!${item}`, 4000), `${tag}: the card's menu has Go to source`)
    const p = await d.a.js<Pt | null>(`(() => { const e = ${item}; if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 } })()`)
    if (p) await d.click(p)
  },
  'drawing/shapes': async (d, tag) => {
    d.report(await hoverOpen(d, CROP_ENTRY, '[data-tool-row]'), `${tag}: resting on Crop opens the shape list`)
    // Prompt 218 (TU-49): choosing a shape (a click on a row) completes the step
    await d.clickSel('[data-tool-row="rectangle"]', 'the Rectangle row')
  },
  'drawing/twoLine': async (d) => {
    await dragOnBlot(d, [THICK.left.x, THICK.left.y], [THICK.right.x, THICK.right.y])
    await clickOnBlot(d, THICK_WIDTH.x, THICK_WIDTH.y)
  },
  'drawing/bandSelect': async (d) => {
    await dragOnBlot(d, [THIN.left.x, THIN.left.y], [THIN.right.x, THIN.right.y])
  },
  'drawing/rectangle': async (d) => {
    await dragOnBlot(d, [LEVEL.shape.x0, LEVEL.shape.y0], [LEVEL.shape.x1, LEVEL.shape.y1])
  },
  'drawing/adjust': async (d) => dragOnBlot(d, [LEVEL_MID_X, LEVEL.shape.y1], [LEVEL_MID_X, LEVEL.shape.y1 + SAMPLE_ADJUST]),
  'drawing/turn': async (d) => dragOnBlot(d, [LEVEL.adjusted.x1, LEVEL_MID_Y], [LEVEL.adjusted.x1 - SAMPLE_TURN_SIDEWAYS, LEVEL_MID_Y - TURN_RISE]),
  'quantify/on': async (d) => {
    await d.clickSel('[data-tutorial="quantify"]', 'Quantify')
  },
  // Prompt 220 (TU-51, C-14): Rectangle is armed when the step starts (a pick of the armed row would switch it off), so the input is the drag itself
  'quantify/first': async (d, tag) => {
    d.report(await d.a.waitFor(`(document.querySelector(${JSON.stringify(REGION_ENTRY)})?.textContent ?? '').includes('Rectangle')`, 8000), `${tag}: Rectangle is armed on the Region picker`)
    await dragOnBlot(d, [QUANT_FIRST.x0, QUANT_FIRST.y0], [QUANT_FIRST.x1, QUANT_FIRST.y1])
  },
  // Prompt 226 (TU-66): two copy steps: lane 1 to lane 2, then lane 2 to lane 3 (the circle is on lane 2)
  'quantify/lanes': async (d) => {
    await d.a.waitFor(`window.api.tutorial.progress().then((p) => p && p.quantRegions === 1)`, 8000)
    await dragOnBlot(d, [QUANT_BAND(0).x, QUANT_BAND(0).y], [QUANT_BAND(1).x, QUANT_BAND(1).y], true)
  },
  'quantify/lanes3': async (d) => {
    await d.a.waitFor(`window.api.tutorial.progress().then((p) => p && p.quantRegions === 2)`, 8000)
    await dragOnBlot(d, [QUANT_BAND(1).x, QUANT_BAND(1).y], [QUANT_BAND(2).x, QUANT_BAND(2).y], true)
  },
  // Prompt 220 (TU-51, A-5): Quantify's Invert is the `Dark` segment of `Bands are:`
  'quantify/invert': async (d) => {
    await d.clickSel('[data-tutorial="quant-invert"] [data-band="dark"]', 'Bands are: Dark (Invert)')
  },
  'quantify/background': async (d) => {
    const role = await d.box('[data-tutorial="quant-role"]')
    if (role) await d.click({ x: role.l + (role.r - role.l) * 0.75, y: (role.t + role.b) / 2 })
    await dragOnBlot(d, [SAMPLE_BACKGROUND.x0, SAMPLE_BACKGROUND.y0], [SAMPLE_BACKGROUND.x1, SAMPLE_BACKGROUND.y1])
  },
  // Prompt 226 (TU-66): the chart strip is below the inspector's fold and the step does not scroll it in itself: the user's own scroll (the wheel) brings it into view
  'quantify/chart': async (d) => {
    await d.a.js(`document.querySelector('[data-tutorial="quant-chart"]')?.scrollIntoView({ block: 'center' })`)
    await sleep(400)
    await d.clickSel('[data-tutorial="quant-chart"] button:last-child', 'Save as new figure')
  },
  'ladder/tool': async (d) => {
    await d.clickSel('[data-tutorial="mw-marker"] .bs-tool-picker__entry', 'MW marker')
  },
  'ladder/sizes': async (d) => {
    await d.a.waitFor(`!!document.querySelector('.bs-ladder-picker-row')`, 10000)
    await sleep(500)
    await d.clickSel('.bs-ladder-picker-row', 'the first ladder')
  },
  'ladder/mark': async (d, tag) => {
    await d.a.waitFor(`!!document.querySelector('.bs-mw-ladder-panel .bs-ladder-done')`, 10000)
    await d.a.waitFor(`window.api.tutorial.progress().then((p) => p && p.ladderMarks === 0)`, 10000)
    await sleep(600)
    await clickOnBlot(d, 0.0625, SAMPLE_LADDER_BAND_FRACTIONS[0])
    await d.a.waitFor(`window.api.tutorial.progress().then((p) => p && p.ladderMarks === 1)`, 5000)
    await clickOnBlot(d, 0.0625, SAMPLE_LADDER_BAND_FRACTIONS[1])
    d.report(await d.a.waitFor(`window.api.tutorial.progress().then((p) => p && p.ladderMarks === 7)`, 8000), `${tag}: after two marks the other five are placed (seven marks)`)
    await sleep(600)
    await d.clickSel('.bs-mw-ladder-panel .bs-ladder-done', 'Done')
  },
  // Prompt 227 (TU-67): step 5 in two parts: the crop card dropped into the merged cell (a REAL HTML5 drag, Prompt 213); then its own demo (a held first play, stopped
  // by a press on the card) and the left alignment handle dragged up by real mouse input, a little past the planned tilt
  'ladder/figure': async (d, tag) => {
    const card = '.bs-crop-browser-item[title="Sample blot E (ladder).png"]'
    const areaBox = (name: string): Promise<{ left: number; top: number; width: number; height: number } | null> =>
      d.a.js(`window.__BS_TUTORIAL_AREA_BOX ? window.__BS_TUTORIAL_AREA_BOX(${JSON.stringify(name)}) : null`)
    await d.a.waitFor(`!!document.querySelector(${JSON.stringify(card)}) && !!window.__BS_TUTORIAL_AREA_BOX && !!window.__BS_TUTORIAL_AREA_BOX(${JSON.stringify(TUTORIAL_MERGED_CELL)})`, 15000)
    await sleep(400)
    const from = await d.centre(card)
    const cell = await areaBox(TUTORIAL_MERGED_CELL)
    if (!from || !cell) {
      d.report(false, `${tag}: the ladder crop's card and the merged cell are on screen`)
      return
    }
    const drop = await d.htmlDrag(from, { x: cell.left + cell.width / 2, y: cell.top + cell.height / 2 })
    d.report(drop.started && (await d.a.waitFor(`window.api.tutorial.progress().then((p) => p && p.ladderFigureCrops === 1)`, 8000)), `${tag}: part 1: the crop card dropped into the merged cell`)
    d.report(await d.a.waitFor(`!!window.__BS_TUTORIAL_AREA_BOX(${JSON.stringify(TUTORIAL_MERGED_HANDLE)})`, 8000), `${tag}: part 2: the left alignment handle shows`)
    // part 2's demo is a first play of its own: presses outside the card are held until it is stopped
    await d.a.waitFor(DEMO_VISIBLE, 8000)
    await d.pressCard()
    await d.a.waitFor(`!${DEMO_VISIBLE}`, 3000)
    await sleep(600)
    const h = await areaBox(TUTORIAL_MERGED_HANDLE)
    if (!h) return
    const hc = { x: h.left + h.width / 2, y: h.top + h.height / 2 }
    await d.drag(hc, { x: hc.x, y: hc.y - h.width * Math.tan(((SAMPLE_LADDER_TILT_DEG + 1) * Math.PI) / 180) })
  },
  'reviewing/save': async (d) => {
    await d.clickSel('[data-tutorial="export-figure"] .bs-figure-grid-finish-main', 'Finish')
  },
  'reviewing/verify': async (d) => {
    // the Verify dialog's file picker is answered in the app's own process: the PNG the save step wrote into the sample's Exports folder
    const exports = path.join(d.sampleRoot, 'Exports')
    const png: string[] = []
    const look = (dir: string, depth: number): void => {
      if (!fs.existsSync(dir)) return
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory() && depth > 0) look(path.join(dir, e.name), depth - 1)
        else if (e.isFile() && e.name.toLowerCase().endsWith('.png')) png.push(path.join(dir, e.name))
      }
    }
    look(exports, 2)
    d.note(`verify picks ${png[0] ?? 'nothing'} (${png.length} PNG files in Exports)`)
    dialog.showOpenDialog = (async () => ({ canceled: png.length === 0, filePaths: png.slice(0, 1) })) as typeof dialog.showOpenDialog
    await d.clickSel('[data-tutorial="verify-passport"]', 'Verify passport')
  },
  'reviewing/package': async (d) => {
    const file = path.join(d.sampleRoot, 'Start all package.blotreview')
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: file })) as typeof dialog.showSaveDialog
    await d.clickSel('[data-tutorial="export-figure"] .bs-figure-grid-finish-arrow', 'Finish ▾')
    await d.a.waitFor(`!!document.querySelector('[data-tutorial="create-package"]')`, 5000)
    await sleep(300)
    await d.clickSel('[data-tutorial="create-package"]', 'Create review package')
  }
}

// Prompt 217: one step's expected input alone (`<flow>/<step id>`), for the engine tests that drive a single step
export async function runStepInput(d: TourDriver, key: string, tag: string): Promise<boolean> {
  const action = ACTIONS[key]
  if (!action) return false
  await action(d, tag)
  return true
}

// steps whose first action is a hover or a handle drag: the demo is stopped first by a real press on the card (a moving pointer does not stop it, TU-26), so the
// demo's own picker list or stretched shape is not mixed with the user's. Every other step's demo is stopped by the user's own expected press.
// Prompt 216 (SL-3..SL-5): the points the tours' steps use are derived from the sample's band geometry (shared/tutorialSample.ts), the same functions the steps use
const THICK = sampleRowLine(SAMPLE_ROWS_H[0])
const THICK_WIDTH = sampleLineWidthPoint(THICK)
const THIN = sampleRowLine(SAMPLE_ROWS_H[1])
const LEVEL = sampleRectangleRows(SAMPLE_ROWS_H[2])
const LEVEL_MID_X = (LEVEL.shape.x0 + LEVEL.shape.x1) / 2
const LEVEL_MID_Y = (LEVEL.adjusted.y0 + LEVEL.adjusted.y1) / 2
// Prompt 225 (TU-64): the full rise the demo's drag has (the handle turns the box about the opposite edge's middle: rise = length x tan(angle), anticlockwise)
const TURN_RISE = (((LEVEL.adjusted.x1 - LEVEL.adjusted.x0) - SAMPLE_TURN_SIDEWAYS) * SAMPLE_BLOT_WIDTH * Math.tan((SAMPLE_TURN_DEG * Math.PI) / 180)) / SAMPLE_BLOT_HEIGHT
const QUANT_FIRST = sampleRowRect(SAMPLE_ROW_A, sampleLaneBand(0))
const QUANT_BAND = (lane: number): { x: number; y: number } => sampleBandCentre(SAMPLE_ROW_A, lane)
// Prompt 225 (TU-63): the basics crop is a 2-Line Area through the first row's band centres (press at 1, release at 2, click 3 for the width)
const BASICS_LINE = sampleRowLine(SAMPLE_ROWS_B[0])
const BASICS_WIDTH = sampleLineWidthPoint(BASICS_LINE)

const STOP_DEMO_FIRST = new Set(['drawing/shapes', 'drawing/twoLine', 'drawing/bandSelect', 'drawing/rectangle', 'drawing/adjust', 'drawing/turn', 'quantify/first', 'quantify/lanes', 'quantify/lanes3'])

// ----- the planned state each step leaves in the sample library (null = the step makes no stored result) -----
type Planned = (d: TourDriver) => Promise<[boolean, string]>
const shapeGeo = (p: Record<string, unknown>): { x?: number; y?: number; width?: number; height?: number; rotationDeg?: number } => JSON.parse(String(p['lastShapeGeometry'] || 'null')) ?? {}
const geo = (p: Record<string, unknown>): { x?: number; y?: number; width?: number; height?: number; rotationDeg?: number } => JSON.parse(String(p['lastCropGeometry'] || 'null')) ?? {}
const tools = (p: Record<string, unknown>): Record<string, number> => (p['cropTools'] as Record<string, number>) ?? {}
const PLANNED: Record<string, Planned> = {
  'basics/import': async (d) => {
    const names = ((await d.progress())['importedNames'] as string[]) ?? []
    return [names.some((n) => n.startsWith('Sample blot C')), `Sample blot C is in the library (${names.length} images)`]
  },
  'basics/crop': async (d) => {
    const p = await d.progress()
    const g = geo(p)
    const l = g as { leftPoint?: { x: number; y: number }; rightPoint?: { x: number; y: number }; halfWidth?: number }
    return [p['cropCount'] === 1 && near(l.leftPoint?.x, OX + BASICS_LINE.left.x * W) && near(l.leftPoint?.y, OY + BASICS_LINE.left.y * H) && near(l.rightPoint?.x, OX + BASICS_LINE.right.x * W) && near(l.halfWidth, BASICS_LINE.halfWidth), `the planned 2-Line Area on blot B (${JSON.stringify(g)})`]
  },
  'basics/entry': async (d) => {
    const p = await d.progress()
    return [p['entryName'] === 'Experiment 1', `the crop's entry is named Experiment 1 (${String(p['entryName'])})`]
  },
  'basics/label': async (d) => {
    const p = await d.progress()
    return [p['proteinName'] === SAMPLE_CROP_PROTEIN, `the crop is named ${SAMPLE_CROP_PROTEIN} (${String(p['proteinName'])})`]
  },
  'basics/figure': async (d) => {
    const s = await d.status()
    const panelId = s?.tutorial?.panelId ?? ''
    const cropId = s?.tutorial?.cropId ?? ''
    const r = d.db((db) => {
      const cells = db.prepare(`SELECT c.id AS id, c.crop_annotation_id AS crop, (SELECT 1 FROM cell_groups g WHERE g.primary_cell_id = c.id) AS merged FROM figure_cells c JOIN figure_rows r ON r.id = c.row_id WHERE r.panel_id = ? AND c.content_type = 'crop'`).all(panelId) as Array<{ id: string; crop: string; merged: number | null }>
      return cells
    })
    return [r !== null && r.length === 1 && r[0].merged === 1 && r[0].crop === cropId, `the sample crop is the one crop of the figure, in its merged middle cell (${JSON.stringify(r)})`]
  },
  'basics/export': async (d) => {
    const p = await d.progress()
    return [p['savedFigures'] === 0, `nothing was saved (${String(p['savedFigures'])} saved figures)`]
  },
  'files/single': async (d) => [await d.a.js<boolean>(`!!document.querySelector('[data-tree-name=${JSON.stringify(SAMPLE_SINGLE_NAME)}].bs-tree-row--selected')`), `${SAMPLE_SINGLE_NAME} is selected (open)`],
  'files/set': async (d) => {
    const open = await d.a.js<boolean>(SAMPLE_SET_CHANNEL_NAMES.map((n) => `!!document.querySelector('[data-tree-name=${JSON.stringify(n)}]')`).join(' && '))
    return [open, `${SAMPLE_SET_NAME} is open with its two channels`]
  },
  'files/channels': async (d) => [await d.a.js<boolean>(`document.querySelectorAll('[data-tutorial="channels"] .bs-channels-panel-visibility--hidden').length === 1`), 'one channel is hidden'],
  'files/folder': async (d) => [await d.a.js<boolean>(`!!document.querySelector('[data-tree-name="Sample blot G (in a folder).png"]')`), 'the folder is open (its picture is listed)'],
  'files/spill': async (d) => [await d.a.js<boolean>(`document.querySelector('[data-tutorial="file-tree"] .bs-flat-toggle')?.getAttribute('aria-checked') === 'true'`), 'Spill is on'],
  'files/sort': async (d) => [await d.a.js<boolean>(`!!document.querySelector('[data-tutorial="file-tree"] .bs-tree-col-header--primary')`), 'the tree is sorted by a column'],
  'files/sourceGallery': async (d) => [await d.a.js<boolean>(`!!document.querySelector('[data-tutorial="figure-grid"]')`), 'the figure is open in My Figures'],
  'files/sourceFigure': async (d) => [await d.a.js<boolean>(REVEAL_SEEN), 'the navigator highlights the source row'],
  'files/sourceCrop': async (d) => [await d.a.js<boolean>(REVEAL_SEEN), 'the navigator highlights the source row'],
  'review/figure': async (d) => [await d.a.js<boolean>(`!!document.querySelector('[data-tutorial="figure-grid"]')`), 'the package figure is open in My Figures'],
  'review/source': async (d) => [await d.a.js<boolean>(REVEAL_SEEN), 'the navigator highlights the source row'],
  'drawing/twoLine': async (d) => [tools(await d.progress())['twoLineRect'] === 1, 'one 2-Line Area (the planned one)'],
  'drawing/bandSelect': async (d) => [tools(await d.progress())['lineCrop'] === 1, 'one Band Select (the planned one)'],
  'drawing/rectangle': async (d) => {
    const g = shapeGeo(await d.progress())
    return [near(g.y, OY + LEVEL.shape.y0 * H) && near(g.height, (LEVEL.shape.y1 - LEVEL.shape.y0) * H) && near(g.width, (LEVEL.shape.x1 - LEVEL.shape.x0) * W), `the planned rectangle (${JSON.stringify(g)})`]
  },
  'drawing/adjust': async (d) => {
    const g = shapeGeo(await d.progress())
    return [near(g.height, (LEVEL.adjusted.y1 - LEVEL.adjusted.y0) * H) && !g.rotationDeg, `the adjusted rectangle: the bottom edge moved down (${JSON.stringify(g)})`]
  },
  'drawing/turn': async (d) => {
    const g = shapeGeo(await d.progress())
    return [near(g.rotationDeg, -SAMPLE_TURN_DEG, 0.01) && near(g.height, (LEVEL.adjusted.y1 - LEVEL.adjusted.y0) * H), `the turned rectangle: ${SAMPLE_TURN_DEG} degrees anticlockwise (${JSON.stringify(g)})`]
  },
  'quantify/first': async (d) => {
    const p = await d.progress()
    return [p['quantRegions'] === 1, `one region in lane 1 (${String(p['quantRegions'])})`]
  },
  'quantify/lanes': async (d) => {
    const p = await d.progress()
    return [p['quantRegions'] === 2, `two regions, lane 1 and its copy in lane 2 (${String(p['quantRegions'])})`]
  },
  'quantify/lanes3': async (d) => {
    const p = await d.progress()
    return [p['quantRegions'] === 8, `eight regions (${String(p['quantRegions'])})`]
  },
  'quantify/invert': async (d) => {
    const p = await d.progress()
    return [p['quantInverted'] === true, `Quantify's Invert is on for Sample blot A (${String(p['quantInverted'])})`]
  },
  'quantify/background': async (d) => {
    const p = await d.progress()
    return [p['quantBackgrounds'] === 1, `one Background region (${String(p['quantBackgrounds'])})`]
  },
  'quantify/chart': async (d) => {
    const p = await d.progress()
    return [(p['chartShapes'] as number) >= 1, `a chart in a figure (${String(p['chartShapes'])})`]
  },
  'ladder/mark': async (d) => {
    const p = await d.progress()
    return [p['ladderMarks'] === 7 && p['ladderCrops'] === 1, `seven marks and the planned crop (${String(p['ladderMarks'])}, ${String(p['ladderCrops'])})`]
  },
  'ladder/figure': async (d) => {
    const p = await d.progress()
    const tilt = Number(p['ladderFigureTilt'] ?? 0)
    return [p['ladderFigureCrops'] === 1 && Math.abs(tilt - SAMPLE_LADDER_TILT_DEG) < 0.05, `the ladder crop in Ladder figure, its left handle up (${String(p['ladderFigureCrops'])} crop cells, ${tilt.toFixed(2)} degrees)`]
  },
  'reviewing/save': async (d) => {
    const p = await d.progress()
    return [(p['savedFigures'] as number) >= 1, `a saved figure in Exports (${String(p['savedFigures'])})`]
  },
  'reviewing/package': async (d) => {
    const p = await d.progress()
    return [(p['packages'] as number) >= 1, `a review package in the sample's folder (${String(p['packages'])})`]
  }
}

const kickerIs = (n: number, of: number): string => `(document.querySelector('.bs-tutorial-card-kicker')?.textContent ?? '') === 'Step ${n} of ${of}'`
const finishedIs = (flow: TutorialFlow): string => `(document.querySelector('.bs-tutorial-card-title')?.textContent ?? '') === ${JSON.stringify(`You finished ${flow.title}`)}`

export interface WalkOptions {
  chain: boolean // a `Start all` run: the finished card offers the next tour
  lastShot: boolean // the picture of the tour's last step at the end of the walk
  stepTimeoutMs?: number
  // Prompt 224 (TU-68): run before each step's own input, once its demo is stopped (the stray-press test presses its off-target places here)
  beforeInput?: (step: TutorialStep, index: number, at: string) => Promise<void>
}

// one whole tour, from its first step to its finished card; every step by its expected input
export async function walkTour(d: TourDriver, flowId: string, opts: WalkOptions): Promise<void> {
  const flow = TUTORIAL_FLOWS.find((f) => f.id === flowId)
  if (!flow) {
    d.report(false, `no tour ${flowId}`)
    return
  }
  const tag = `${d.opts.tag} ${flow.id}`
  const N = flow.steps.length
  const t0 = Date.now()
  // Prompt 311 (TU-R1): the review tour first packs and opens its sample package (the page loads again), so the walk starts once the package's pill shows
  if (tutorialFlowOpensPackage(flow.id)) d.report(await d.a.waitFor(`!!document.querySelector('[data-tutorial="${TUTORIAL_REVIEW_PILL}"]')`, 60000), `${tag}: the sample review package is open (its View only pill shows)`)
  d.report(await d.a.waitFor(kickerIs(1, N), 30000), `${tag}: the tour opens at Step 1 of ${N}`)
  await d.installRecorder()
  await d.resetRecorder()
  for (let i = 0; i < N; i++) {
    const s: TutorialStep = flow.steps[i]
    const key = `${flow.id}/${s.id}`
    const at = `${tag} step ${i + 1} (${s.id})`
    d.note(`${at}: start`)
    if (!(await d.a.waitFor(kickerIs(i + 1, N), 15000))) {
      d.report(false, `${at}: the card shows Step ${i + 1} of ${N} (it shows ${await d.kicker()} ${await d.title()})`)
      return
    }
    d.report((await d.title()) === s.title, `${at}: the step's title is \`${s.title}\``)
    if (s.target !== '') {
      const ringed = await d.a.waitFor(`!!document.querySelector('.bs-tutorial-ring')`, 15000)
      d.report(ringed, `${at}: the step's control \`${s.target}\` is found and ringed`)
      if (!ringed) await d.shot(`FAIL-${flow.id}-${s.id}-${d.opts.tag}.png`)
    }
    if (s.demo) {
      const started = await d.a.waitFor(DEMO_VISIBLE, 12000)
      const play = await d.a.js<string | null>(`${CURSOR}?.getAttribute('data-demo-play') ?? null`).catch(() => null)
      d.report(started, `${at}: the demo starts by itself (its cursor is drawn; play ${play} of 3 when first seen)`)
      // Prompt 224 (spec Rev 302 TU-60): presses outside the card are held back during a step's first demo play, so every demo is first stopped by a real press on the
      // card (the steps of STOP_DEMO_FIRST always were); the step's own input follows
      if (STOP_DEMO_FIRST.has(key) || started) {
        await d.pressCard()
        d.report(await d.a.waitFor(`!${DEMO_VISIBLE}`, 3000), `${at}: a real press stops the demo`)
      }
    }
    const action = ACTIONS[key]
    const last = i === N - 1
    const byArrow = s.cardOnly === true || (last && s.done === undefined)
    if (last && opts.lastShot && !byArrow) await d.shot(`${flow.id}-last-step-${d.opts.tag}.png`)
    if (opts.beforeInput) await opts.beforeInput(s, i, at)
    if (action) await action(d, at)
    else if (!s.cardOnly) d.report(false, `${at}: the driver has an input for this action step`)
    // card-only steps (and a last step without a done rule) move on by `›`; the other steps by themselves
    if (byArrow) {
      await sleep(400)
      if (last && opts.lastShot) await d.shot(`${flow.id}-last-step-${d.opts.tag}.png`)
      await d.pressNext(`${at} \`›\``)
    }
    const planned = PLANNED[key]
    let plannedSeen: [boolean, string] | null = null
    const nextCond = last ? finishedIs(flow) : kickerIs(i + 2, N)
    const until = Date.now() + (opts.stepTimeoutMs ?? 20000)
    let moved = false
    while (Date.now() < until) {
      if (planned && !(plannedSeen && plannedSeen[0])) plannedSeen = await planned(d)
      if (await d.a.js<boolean>(`Boolean(${nextCond})`).catch(() => false)) {
        moved = true
        break
      }
      await sleep(120)
    }
    d.report(moved, `${at}: the step moves on ${byArrow ? 'by `›`' : 'by itself'} to ${last ? `\`You finished ${flow.title}\`` : `Step ${i + 2} of ${N}`} (card: ${await d.kicker()} ${await d.title()}; hint ${JSON.stringify(await d.hint())})`)
    if (!moved) {
      await d.shot(`FAIL-${flow.id}-${s.id}-${d.opts.tag}.png`)
      return
    }
    const changedAt = Date.now()
    if (planned) {
      if (!plannedSeen || !plannedSeen[0]) plannedSeen = await planned(d)
      d.report(plannedSeen[0], `${at}: TU-18: the planned state is in the sample library: ${plannedSeen[1]}`)
    }
    // the demo is not left running into the next step (the next step's own demo starts a second after its control is found)
    await sleep(Math.max(0, 450 - (Date.now() - changedAt)))
    // Prompt 224 (TU-59): the next step's demo now starts 500 ms after its control is found, so a cursor seen here may be the NEW step's own (`data-demo-step`)
    const stale = await d.a.js<{ vis: boolean; t: string | null; step: string | null }>(`(() => { const c = ${CURSOR}; return { vis: ${DEMO_VISIBLE}, t: c ? c.getAttribute('data-demo-t') : null, step: c ? c.getAttribute('data-demo-step') : null } })()`).catch(() => ({ vis: false, t: null, step: null }))
    d.report(!stale.vis || stale.step !== String(i) || Number(stale.t ?? '0') < 500, `${at}: the demo is stopped when the step changes (cursor visible ${stale.vis}, demo time ${stale.t}, its step ${stale.step === null ? '-' : Number(stale.step) + 1})`)
    if (last && opts.lastShot) await d.shot(`${flow.id}-finished-${d.opts.tag}.png`)
  }
  // the finished card; in a `Start all` run it names the next tour
  const next = opts.chain ? nextTutorialFlow(flow.id) : null
  const text = await d.a.js<string>(`document.querySelector('.bs-tutorial-card')?.textContent ?? ''`)
  if (next) d.report(text.includes(`Next tour: ${next.title}`), `${tag}: TU-19: the finished card says \`Next tour: ${next.title}\``)
  else if (opts.chain) d.report(!text.includes('Next tour'), `${tag}: TU-19: the last tour's finished card shows, with no next tour`)
  // never back: the kicker's step numbers only grow during the tour
  const seq = await d.recorded()
  let back = ''
  let prev = 0
  for (const smp of seq) {
    const m = /^Step (\d+) of/.exec(smp.k)
    if (!m) continue
    const n = Number(m[1])
    if (n < prev) back = `${prev} -> ${n} ("${smp.t}")`
    prev = Math.max(prev, n)
  }
  d.report(back === '', `${tag}: TU-20: no step ever jumps back (${back || `${seq.length} recorded changes`})`)
  const demoSteps = new Set(seq.filter((x) => x.vis).map((x) => x.k))
  const wanted = flow.steps.map((s, i) => (s.demo ? `Step ${i + 1} of ${N}` : null)).filter((x): x is string => x !== null)
  d.report(wanted.every((k) => demoSteps.has(k)), `${tag}: every step with a demo showed it (${wanted.filter((k) => !demoSteps.has(k)).join(', ') || 'all'})`)
  d.note(`${tag}: walked in ${Math.round((Date.now() - t0) / 1000)} s`)
}

// the finished card's `›` (Next tour) by a real press: the same sample goes on with the next tour
export async function nextTour(d: TourDriver, from: string): Promise<boolean> {
  const next = nextTutorialFlow(from)
  if (!next) return false
  const label = await d.a.js<string>(`document.querySelector('.bs-tutorial-card button.bs-tutorial-nav[aria-label^="Next"]')?.getAttribute('aria-label') ?? ''`)
  d.report(label === `Next tour: ${next.title}`, `${d.opts.tag}: the finished card's \`›\` is \`Next tour: ${next.title}\` (${label})`)
  if (!(await d.pressNext(`${from} finished: Next tour`))) return false
  const ok = await d.a.waitFor(kickerIs(1, next.steps.length), 20000)
  const s = await d.status()
  d.report(ok && s?.tutorial?.flow === next.id && s.tutorial.allTours === true, `${d.opts.tag}: \`Next tour\` goes on with ${next.title} in the same sample, no relaunch (session ${JSON.stringify(s?.tutorial?.flow)}, allTours ${String(s?.tutorial?.allTours)})`)
  return ok
}
