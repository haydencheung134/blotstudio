// Prompt 206 (spec Rev 298 TU-22) - the `Files and folders` tour in the REAL built app, on the tutorial's sample library (a temp folder).
// Prompt 212 (TU-36) rewrote it for four steps. Prompt 219 (spec Rev 301 TU-50) rewrites it again for the twelve-step tour (the TU-36 steps `types`, `library`
// and `source` are gone on purpose), walked twice with REAL mouse input (sendInputEvent, the shared tour driver): at 1280 x 800 and at a non-maximised 1100 x 750.
// At every step:
//   - no arrow from the card: every arrow drawn starts on a callout label (one per label), never on the card;
//   - the callout labels are inside the window and never overlap each other or the card; the card stays clear of the press marks and the callout targets;
//   - the step's own result: the possible-duplicate pill shows (import); a row click opens the single image, the set and the folder; choosing a channel and hiding one
//     completes `channels`; Spill on completes `spill`; presses in the tree are free on `explore` (no hint, no orange border); two sorts complete `sort` and the
//     Tags column came into view during its demo; the Gallery's `Go to figure` opens the figure; each Go to source part highlights the source row; the demo of each
//     right-click part shows the menu opening (demo-owned, UI only).
// Pictures: every step at both sizes (light) and the import and channels steps also in the dark theme, into qa-shots/219 (BS219_SHOTS overrides). Needs `npm run build`.
//   npm run verify -- --only visual-tutorial-files
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'
import { kicker, realClickAt, sleep, stopDemoFirst, tutorialRoot } from './helpers/tutorialReworkKit'
import { REVEAL_SEEN, runStepInput, TourDriver } from './helpers/tourDriver'
import { tutorialFlowFor, type TutorialStep } from '../src/shared/tutorialSteps'
import { SAMPLE_DUPLICATE_FILE, SAMPLE_FOLDER_IMAGE, SAMPLE_SET_NAME } from '../src/shared/tutorialSample'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS219_SHOTS'] ?? path.resolve('qa-shots/219')
fs.mkdirSync(SHOTS, { recursive: true })
const { root, userData } = tutorialRoot('bs-219-files-', 'files', 0)
prepareRealApp(userData)

const FLOW = tutorialFlowFor('files')
const N = FLOW.steps.length
const row = (name: string): string => `document.querySelector('[data-tree-name=${JSON.stringify(name)}]')`
const DEMO_VISIBLE = `(() => { const c = document.querySelector('[data-testid="tutorial-demo-cursor"]'); return !!c && parseFloat(getComputedStyle(c).opacity) > 0.05 })()`
const DEMO_MENU = `document.querySelector('.bs-context-menu[data-demo-owned="true"]')`

interface Geometry {
  arrows: Array<{ x: number; y: number }>
  labels: Array<{ l: number; t: number; r: number; b: number; text: string }>
  card: { l: number; t: number; r: number; b: number } | null
  marks: Array<{ l: number; t: number; r: number; b: number }>
  targets: Array<{ l: number; t: number; r: number; b: number; sel: string }>
  view: { w: number; h: number }
}
// what is drawn now: the arrows' start points, the callout labels, the card, the press marks and the callout targets (the part inside their scrolling list)
async function geometry(a: RealApp, step: TutorialStep): Promise<Geometry> {
  const sels = (step.callouts ?? []).map((c) => `[data-tutorial="${c.at.zone}"] ${c.at.selector ?? ''}`.trim())
  return a.js<Geometry>(`(() => {
    const box = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom } }
    const clip = (e, b) => { for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) { const s = getComputedStyle(p); if (s.overflowX === 'visible' && s.overflowY === 'visible') continue; const q = p.getBoundingClientRect(); if (s.overflowX !== 'visible') { b.l = Math.max(b.l, q.left); b.r = Math.min(b.r, q.right) } if (s.overflowY !== 'visible') { b.t = Math.max(b.t, q.top); b.b = Math.min(b.b, q.bottom) } } return b }
    const arrows = [...document.querySelectorAll('[data-testid="tutorial-arrow-line"]')].map((l) => ({ x: Number(l.getAttribute('x1')), y: Number(l.getAttribute('y1')) }))
    const labels = [...document.querySelectorAll('[data-testid="tutorial-callout-label"]')].filter((l) => l.style.visibility !== 'hidden').map((l) => ({ ...box(l), text: l.textContent || '' }))
    const c = document.querySelector('.bs-tutorial-card')
    const marks = [...document.querySelectorAll('[data-testid="tutorial-press-mark"], [data-testid="tutorial-start-ring"]')].map(box)
    const targets = ${JSON.stringify(sels)}.map((s) => { const e = [...document.querySelectorAll(s)].find((x) => x.getBoundingClientRect().width > 0); return e ? { ...clip(e, box(e)), sel: s } : null }).filter((x) => x && x.r > x.l && x.b > x.t)
    return { arrows, labels, card: c ? box(c) : null, marks, targets, view: { w: window.innerWidth, h: window.innerHeight } }
  })()`)
}
const overlap = (p: { l: number; t: number; r: number; b: number }, q: { l: number; t: number; r: number; b: number }, pad = 0): boolean => p.l < q.r - pad && q.l < p.r - pad && p.t < q.b - pad && q.t < p.b - pad

async function checkGeometry(a: RealApp, step: TutorialStep, tag: string): Promise<void> {
  const g = await geometry(a, step)
  const want = (step.callouts ?? []).length
  const at = `${tag} ${step.id}`
  check(g.labels.length === want, `${at}: ${want} callout label(s) drawn (${g.labels.map((l) => l.text).join(' | ') || 'none'})`)
  check(g.arrows.length === g.labels.length, `${at}: one arrow per callout label and no card arrow (${g.arrows.length} arrows, ${g.labels.length} labels)`)
  const fromLabel = g.arrows.every((p) => g.labels.some((l) => p.x >= l.l - 3 && p.x <= l.r + 3 && p.y >= l.t - 3 && p.y <= l.b + 3))
  const fromCard = g.card !== null && g.arrows.some((p) => p.x >= g.card!.l && p.x <= g.card!.r && p.y >= g.card!.t && p.y <= g.card!.b)
  check(fromLabel && !fromCard, `${at}: every arrow starts at its label, none at the card (${JSON.stringify(g.arrows.map((p) => [Math.round(p.x), Math.round(p.y)]))})`)
  const inside = g.labels.every((l) => l.l >= 0 && l.t >= 0 && l.r <= g.view.w && l.b <= g.view.h)
  let labelsCross = ''
  for (let i = 0; i < g.labels.length; i++) for (let j = i + 1; j < g.labels.length; j++) if (overlap(g.labels[i], g.labels[j])) labelsCross = `${g.labels[i].text} / ${g.labels[j].text}`
  check(inside && labelsCross === '', `${at}: the labels are inside the window and never overlap each other (${labelsCross || 'none overlap'})`)
  const card = g.card
  check(card !== null && card.l >= 0 && card.t >= 0 && card.r <= g.view.w + 1 && card.b <= g.view.h + 1, `${at}: the card is inside the window`)
  if (card) {
    const hit = [...g.labels.map((l) => `label ${l.text}`).filter((_, i) => overlap(card, g.labels[i])), ...g.marks.filter((m) => overlap(card, m, 1)).map(() => 'a press mark'), ...g.targets.filter((t) => (t.r - t.l) * (t.b - t.t) <= 0.25 * g.view.w * g.view.h && overlap(card, t, 1)).map((t) => `target ${t.sel}`)]
    check(hit.length === 0, `${at}: the card is clear of its labels, press marks and targets (${hit.join(', ') || 'clear'})`)
  }
}

async function shot(a: RealApp, name: string): Promise<void> {
  await a.shot(path.join(SHOTS, name))
}
async function theme(a: RealApp, t: 'lightModern' | 'darkModern'): Promise<void> {
  await a.js(`window.api.fileNav.writeSettings({ theme: '${t}' })`)
  await sleep(900)
}

// the picker, from inside a tour: a real press on the tour's row (the second pass starts the tour again at step 1, on the same sample)
async function chooseTour(a: RealApp, title: string): Promise<boolean> {
  await a.clickEl(`(b) => b.textContent === 'Choose a different tour'`, '.bs-tutorial-card button')
  if (!(await a.waitFor(`!!document.querySelector('.bs-tutorial-picker-overlay .bs-tutorial-flow-list')`, 5000))) return false
  const p = await a.js<{ x: number; y: number } | null>(`(() => { const b = [...document.querySelectorAll('.bs-tutorial-flow-list button')].find((e) => (e.textContent || '').includes(${JSON.stringify(title)})); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
  if (!p) return false
  await realClickAt(a, p.x, p.y)
  return a.waitFor(`!document.querySelector('.bs-tutorial-picker-overlay') && ${kicker(1, N)}`, 15000)
}

async function pass(a: RealApp, d: TourDriver, w: number, h: number, darkToo: boolean): Promise<void> {
  const tag = `${w}x${h}`
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(w, h)
  check(!a.win.isMaximized() && (await a.js<number>('window.innerWidth')) === w && (await a.js<number>('window.innerHeight')) === h, `${tag}: the window is ${w} x ${h}, not maximised`)
  for (let i = 0; i < N; i++) {
    const s = FLOW.steps[i]
    const at = `${tag} step ${i + 1} (${s.id})`
    const nn = String(i + 1).padStart(2, '0')
    if (!(await a.waitFor(`${kicker(i + 1, N)} && (document.querySelector('.bs-tutorial-card-title')?.textContent ?? '') === ${JSON.stringify(s.title)}`, 20000))) {
      check(false, `${at}: the card shows Step ${i + 1} of ${N} \`${s.title}\` (it shows ${await d.kicker()} ${await d.title()})`)
      await shot(a, `FAIL-${nn}-${s.id}-${tag}.png`)
      return
    }
    check(await a.waitFor(`!!document.querySelector('.bs-tutorial-ring')`, 15000), `${at}: the step's control is found and ringed`)
    if (s.id === 'sort') await a.js(`(() => { window.__bsTags = false; clearInterval(window.__bsTagsWatch); window.__bsTagsWatch = setInterval(() => { const t = document.querySelector('[data-tutorial="file-tree"] .bs-tree-col-header.bs-tree-cell--tags'); const v = document.querySelector('[data-tutorial="file-tree"] .bs-fstree-header-viewport'); if (!t || !v) return; const a = t.getBoundingClientRect(); const b = v.getBoundingClientRect(); if (a.width > 0 && a.left >= b.left - 1 && a.right <= b.right + 1) window.__bsTags = true }, 40) })()`)
    if (s.callouts) await a.waitFor(`document.querySelectorAll('[data-testid="tutorial-callout-label"]').length === ${s.callouts.length} && [...document.querySelectorAll('[data-testid="tutorial-callout-label"]')].every((l) => l.style.visibility !== 'hidden')`, 8000)
    if (s.demo) check(await a.waitFor(DEMO_VISIBLE, 15000), `${at}: the demo starts by itself`)
    await sleep(700)
    await checkGeometry(a, s, tag)
    // the step's own picture (the import step's and the channels step's in the dark theme too, on one pass)
    if (s.id === 'import') {
      check(await a.waitFor(`!!document.querySelector('.bs-filenav-entry-name[title=${JSON.stringify(SAMPLE_DUPLICATE_FILE)}]')?.closest('.bs-filenav-entry')?.querySelector('.bs-filenav-badge--possible')`, 8000), `${at}: the copy of blot A shows the \`possible duplicate\` pill`)
      const g = await geometry(a, s)
      check(['Pin a folder you use often', "Open your computer's file explorer", 'Possible duplicate: already in library'].every((t) => g.labels.some((l) => l.text === t)), `${at}: the three callouts: the pin, the file explorer and the duplicate pill`)
    }
    await shot(a, `files-${nn}-${s.id}-${tag}.png`)
    if (darkToo && (s.id === 'import' || s.id === 'channels')) {
      await theme(a, 'darkModern')
      await checkGeometry(a, s, `${tag} dark`)
      await shot(a, `files-${nn}-${s.id}-${tag}-dark.png`)
      await theme(a, 'lightModern')
    }
    // the right-click parts: the demo shows the right press and the menu opening (demo-owned, takes no press), then the click on the item
    if (s.id.startsWith('source') && s.demo) {
      const label = s.id === 'sourceGallery' ? 'Go to figure' : 'Go to source'
      const seen = await a.waitFor(`!!${DEMO_MENU} && !!${DEMO_MENU}.querySelector('[data-menu-label=${JSON.stringify(label)}]')`, 25000)
      check(seen, `${at}: the demo's right press opens the menu with \`${label}\``)
      if (seen) {
        check(await a.js<boolean>(`getComputedStyle(${DEMO_MENU}).pointerEvents === 'none'`), `${at}: the menu the demo opened takes no press`)
        // Prompt 247 (R-5): the figure's demo menu opens at its crop cell (it once stayed where it first opened, over the toolbar's `Borders`)
        if (s.id === 'sourceFigure') {
          const m = await a.js<{ menu: number[]; borders: number[] | null; cell: number[] | null }>(`(() => { const r = (b) => [b.left, b.top, b.right, b.bottom]; const bw = document.querySelector('.bs-figure-grid-borders-wrap'); const c = window.__BS_TUTORIAL_AREA_BOX ? window.__BS_TUTORIAL_AREA_BOX('merged-cell') : null
            return { menu: r(${DEMO_MENU}.getBoundingClientRect()), borders: bw ? r(bw.getBoundingClientRect()) : null, cell: c ? [c.left, c.top, c.left + c.width, c.top + c.height] : null } })()`)
          const [ml, mt, mr, mb] = m.menu
          const overBorders = m.borders !== null && ml < m.borders[2] && m.borders[0] < mr && mt < m.borders[3] && m.borders[1] < mb
          const atCell = m.cell !== null && ml >= m.cell[0] - 2 && ml <= m.cell[2] + 2 && mt >= m.cell[1] - 2 && mt <= m.cell[3] + 2
          check(!overBorders && atCell, `${at}: the demo's menu opens at its crop cell, clear of \`Borders\` (menu ${JSON.stringify(m.menu.map(Math.round))}, cell ${JSON.stringify(m.cell?.map(Math.round))})`)
        }
        await shot(a, `files-${nn}-${s.id}-demo-menu-${tag}.png`)
      }
      await d.pressCard()
      await a.waitFor(`!${DEMO_MENU}`, 4000)
    }
    // the second pass finds the set and the folder still open from the first: a row press closes each first (FT-2; the step counts an OPENING).
    // Prompt 247 (R-1, found by a press trace): this press came BEFORE the demo was stopped, so during the step's first demo play it was held back (TU-60, `Watch first`) and the
    // row stayed open; the step's own press then CLOSED it (and a quick retry on the same row became a double press: rename). The demo is stopped first, and the test waits
    // for the row to be closed (state), then lets the double-click time pass (two presses on one row inside it are a double press, not two clicks).
    for (const [id, inner] of [['set', `${SAMPLE_SET_NAME}_700.tif`], ['folder', SAMPLE_FOLDER_IMAGE]] as const) {
      if (s.id !== id || (await a.js<boolean>(`${row(inner)} === null`))) continue
      await stopDemoFirst(a)
      await runStepInput(d, `files/${id}`, at)
      check(await a.waitFor(`${row(inner)} === null`, 5000), `${at}: second pass: a press first closes the ${id} the first pass left open`)
      await sleep(1200)
    }
    // the sort demo clicks the two headers, then scrolls the list sideways to the Tags column and back: watched before the user's own presses stop the demo
    if (s.id === 'sort') check(await a.waitFor('window.__bsTags === true', 20000), `${at}: the Tags column came into view (the demo's sideways scroll)`)
    // ... and back to the Name column before the user's own presses (a press stops the demo where it is)
    if (s.id === 'sort') check(await a.waitFor(`(document.querySelector('[data-tutorial="file-tree"] .bs-fstree-scroll')?.scrollLeft ?? 0) === 0`, 10000), `${at}: the demo scrolls the list back to the Name column`)
    // the step's input; Prompt 224 (TU-60): presses are held back during the step's first demo play, so the demo is stopped first by a press on the card
    await stopDemoFirst(a)
    if (s.id === 'explore') {
      const before = await a.js<boolean>(`document.querySelector('.bs-tutorial-card')?.getAttribute('data-wrong') === 'true'`)
      check(await d.clickSel('[data-tree-name="Sample blot B (target).png"] .bs-tree-name', 'blot B'), `${at}: a real press on a tree row`)
      await sleep(600)
      const wrong = await a.js<boolean>(`document.querySelector('.bs-tutorial-card')?.getAttribute('data-wrong') === 'true'`)
      check(!before && !wrong && (await d.hint()) === '' && (await a.js<boolean>(`!!document.querySelector('[data-tree-name="Sample blot B (target).png"].bs-tree-row--selected')`)), `${at}: the press is free: the row is selected, no hint, no orange border`)
    }
    if (s.cardOnly) check(await d.pressNext(`${at} \`›\``), `${at}: \`›\` moves on`)
    else {
      const ok = await runStepInput(d, `files/${s.id}`, at)
      check(ok, `${at}: the step's input`)
    }
    // the step's result
    const results: Record<string, string> = {
      single: `!!document.querySelector('[data-tree-name="Sample blot A (actin).png"].bs-tree-row--selected')`,
      set: `${row(`${SAMPLE_SET_NAME}_700.tif`)} !== null && ${row(`${SAMPLE_SET_NAME}_800.tif`)} !== null`,
      channels: `document.querySelectorAll('[data-tutorial="channels"] .bs-channels-panel-visibility--hidden').length === 1`,
      folder: `${row(SAMPLE_FOLDER_IMAGE)} !== null`,
      spill: `document.querySelector('[data-tutorial="file-tree"] .bs-flat-toggle')?.getAttribute('aria-checked') === 'true'`,
      sort: `!!document.querySelector('[data-tutorial="file-tree"] .bs-tree-col-header--primary')`,
      sourceGallery: `(() => { const g = document.querySelector('[data-tutorial="figure-grid"]'); return !!g && g.getBoundingClientRect().width > 0 })()`,
      sourceFigure: REVEAL_SEEN, // Prompt 247 (R-2): the 2 s highlight, latched from before the press (tourDriver REVEAL_LATCH)
      sourceCrop: REVEAL_SEEN
    }
    const result = results[s.id]
    if (result) check(await a.waitFor(result, 8000), `${at}: the step's result shows (${s.id})`)
    if (result) await shot(a, `files-${nn}-${s.id}-done-${tag}.png`)
    if (s.id === 'sourceFigure' || s.id === 'sourceCrop') {
      await a.waitFor('window.__bsRevealMs >= 0', 4000)
      log.push(`  note ${at}: the source row's highlight was drawn for ${await a.js<number>('window.__bsRevealMs')} ms (-1 = still on after 4 s)`)
    }
    const moved = await a.waitFor(i === N - 1 ? `(document.querySelector('.bs-tutorial-card-title')?.textContent ?? '') === 'You finished ${FLOW.title}'` : kicker(i + 2, N), 12000)
    check(moved, `${at}: the step moves on ${s.cardOnly ? 'by `›`' : 'by itself'} (card: ${await d.kicker()} ${await d.title()}; hint ${JSON.stringify(await d.hint())})`)
    if (!moved) {
      await shot(a, `FAIL-${nn}-${s.id}-${tag}.png`)
      return
    }
  }
  await shot(a, `files-finished-${tag}.png`)
}

async function main(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    log.push(`  FAIL ${problem}`)
    failures++
  } else {
    try {
      const a = await launchRealApp(root)
      const d = new TourDriver(a, (ok, label) => check(ok === true, label), { userData, shots: null, tag: 'files-219' })
      check(await a.waitFor(kicker(1, N), 25000), `the files tour opens at Step 1 of ${N}`)
      await pass(a, d, 1280, 800, false)
      check(await chooseTour(a, FLOW.title), 'the picker starts Files and folders again (second window size)')
      await pass(a, d, 1100, 750, true)
    } catch (error) {
      log.push(`  FAIL the run stopped: ${error instanceof Error ? error.stack : String(error)}`)
      failures++
    }
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-tutorial-files: all checks passed' : `verify-visual-tutorial-files: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
