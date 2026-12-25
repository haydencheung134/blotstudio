// Prompt 211 (spec Rev 300 TU-33, TP-6) - the reworked basics tour in the REAL built app, on the tutorial's sample library (a temp folder), at a 1280 x 800 and at a
// non-maximised 1100 x 750 window:
//   - step 1 (`Find your folder`): a card with two callouts (`Your folders`, `Files in the folder`), one dotted arrow each, labels 12 px or larger, inside the window, off the card;
//   - step 4 (`Label the crop`): the protein field STARTS EMPTY (the tour does not skip itself); the demo (frozen frames) types `A`, the real list shows `Actin` first, the cursor
//     goes to that row; real input: `A` alone and `A` + Enter do not finish the step, picking `Actin` and pressing Enter does;
//   - step 5 (`Put the crop in a figure`): the demo's drag ends over the figure's merged middle cell (its box, found from the figure's data), and the crop pane at its narrowest
//     width (230 px) keeps names and tags inside it;
//   - step 6 (`Finish`): a real press on the arrow opens the menu, one callout per option; a real press on `Copy` (and on `Finish`) is refused with the card's orange
//     border and its hint, nothing is saved; `›` ends the tour.
// Pictures go to qa-shots/218 (BS218_SHOTS overrides the folder). Needs `npm run build` first.
// Prompt 218 (TU-48): the basics have SEVEN steps now (the entry name is step 4: this test passes it with `›`; verify-visual-tutorial-218 drives it): the label step is step 5 (`A`
// appears IN the field while the demo plays: the crop's own name stays empty), the figure step 6, `Finish` 7: a real press on `Copy` (the first pass) or on `Save to library`
// (the second) finishes the tour; Copy really puts a picture on the clipboard, Save only shows its toast and saves nothing.
//   npm run verify -- --only visual-tutorial-basics-rework
import { demoSegments, type DemoSegment } from '../src/shared/tutorialDemo'
import { TUTORIAL_FINISH_TOASTS, TUTORIAL_FLOWS } from '../src/shared/tutorialSteps'
import { app, clipboard } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'
import { boxOf, CURSOR, cursorAtPoint, demoAppears, demoDone, inside, kicker, nextStep, overlaps, prevStep, realClickPast as realClick, realClickAtPast as realClickAt, realKey, realType, setClock, sleep, tutorialRoot, type Box } from './helpers/tutorialReworkKit'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS218_SHOTS'] ?? path.resolve('qa-shots/218')
const { root, userData } = tutorialRoot('bs-211-basics-', 'basics', 0)
prepareRealApp(userData)

const FIELD = 'input[data-tutorial="protein-name"]'
const ACTIN_ROW = '.bs-suggest-option[data-suggest-text="Actin"]'
const basics = TUTORIAL_FLOWS.find((f) => f.id === 'basics')!
const segs = (id: string): DemoSegment[] => demoSegments(basics.steps.find((s) => s.id === id)?.demo ?? [])

async function fieldValue(a: RealApp): Promise<string | null> {
  return a.js<string | null>(`document.querySelector(${JSON.stringify(FIELD)})?.value ?? null`)
}
async function progress(a: RealApp): Promise<Record<string, unknown> | null> {
  return a.js<Record<string, unknown> | null>(`window.api.tutorial.progress()`)
}
async function windowSize(a: RealApp): Promise<{ w: number; h: number }> {
  return a.js<{ w: number; h: number }>(`({ w: window.innerWidth, h: window.innerHeight })`)
}

// ---------- step 1: the callouts ----------
async function folderStep(a: RealApp, tag: string, shot: boolean): Promise<void> {
  check(await a.waitFor(kicker(1, 7), 15000), `${tag}: the basics tour is at step 1 of 7 (Find your folder)`)
  check(await a.waitFor(`document.querySelectorAll('[data-testid="tutorial-callout-label"]').length === 2 && [...document.querySelectorAll('[data-testid="tutorial-callout-label"]')].every((e) => getComputedStyle(e).visibility !== 'hidden')`, 15000), `${tag}: step 1 shows its two callout labels`)
  await sleep(500)
  const r = await a.js<{ labels: Array<Box & { text: string; font: number }>; arrows: number }>(`(() => {
    const box = (e) => { const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom } }
    return { labels: [...document.querySelectorAll('[data-testid="tutorial-callout-label"]')].map((e) => ({ ...box(e), text: e.textContent, font: parseFloat(getComputedStyle(e).fontSize) })), arrows: document.querySelectorAll('[data-testid="tutorial-arrow-line"]').length }
  })()`)
  const card = await boxOf(a, '.bs-tutorial-card')
  const path1 = await boxOf(a, '.bs-import-strip-pathbar')
  const list = await boxOf(a, '.bs-import-strip-listing')
  const win = await windowSize(a)
  const whole: Box = { l: 0, t: 0, r: win.w, b: win.h }
  check(r.labels.map((l) => l.text).join('|') === 'Your folders|Files in the folder', `${tag}: the labels read "Your folders" and "Files in the folder" (${r.labels.map((l) => l.text).join('|')})`)
  check(r.labels.every((l) => l.font >= 12), `${tag}: the labels are 12 px or larger`)
  check(r.labels.every((l) => inside(l, whole, 0)), `${tag}: the labels are inside the window`)
  check(card !== null && r.labels.every((l) => !overlaps(l, card)), `${tag}: no label is under the card`)
  check(r.arrows >= 1 && r.arrows <= 2, `${tag}: one dotted arrow per callout the card does not touch (${r.arrows})`)
  check(path1 !== null && list !== null && r.labels[0] !== undefined && r.labels[1] !== undefined && !overlaps(r.labels[0], path1) && !overlaps(r.labels[1], list), `${tag}: each label sits beside its own target (the folder bar, the file list), not on it`)
  check(!(await a.js<boolean>(`!!document.querySelector('.bs-tutorial-startring')`)) && (await a.js<boolean>(`document.querySelector('button[aria-label="Next step"]')?.disabled === false`)), `${tag}: step 1 asks for no action (no start ring) and \`›\` is live`)
  if (shot) await a.shot(path.join(SHOTS, `basics-1-folder-callouts-${tag}.png`))
}

// ---------- step 4: the label ----------
async function labelStep(a: RealApp, tag: string, shot: boolean): Promise<void> {
  const label = segs('label')
  const suggest = label.find((s) => s.kind === 'suggest')
  // Prompt 218: after the typing the cursor moves ASIDE first, then to the row
  const afterSuggestMoves = label.filter((s) => s.kind === 'move' && suggest !== undefined && s.start >= suggest.end)
  const afterSuggestMove = afterSuggestMoves[afterSuggestMoves.length - 1]
  await setClock(a, 0) // the demo that starts on its own is held at its first frame
  check(await nextStep(a), `${tag}: \`›\` to the entry step`)
  check(await a.waitFor(kicker(4, 7), 8000), `${tag}: the entry step is shown (Step 4 of 7)`)
  check(await nextStep(a), `${tag}: \`›\` to the label step (past the entry step)`)
  check(await a.waitFor(kicker(5, 7), 8000), `${tag}: the label step is shown (Step 5 of 7)`)
  check(await a.waitFor(`!!document.querySelector(${JSON.stringify(FIELD)})`, 15000), `${tag}: the protein field is on screen`)
  await sleep(1500)
  check((await fieldValue(a)) === '', `${tag}: the protein field starts EMPTY (value ${JSON.stringify(await fieldValue(a))})`)
  const p0 = await progress(a)
  check(p0?.['proteinName'] === '', `${tag}: the crop has no name at the start (progress ${JSON.stringify(p0?.['proteinName'])})`)
  check(await a.js<boolean>(`document.querySelector('.bs-tutorial-card-kicker')?.textContent === 'Step 5 of 7' && !document.querySelector('.bs-tutorial-done')`), `${tag}: the step does not skip itself`)
  // the demo at frozen frames
  check(await demoAppears(a), `${tag}: the demonstration cursor appears`)
  await setClock(a, (suggest?.start ?? 0) + 400)
  check(await a.waitFor(`!!document.querySelector('.bs-suggest-list')`, 4000), `${tag}: after the demo types A the suggestion list is open`)
  const rows = await a.js<string[]>(`[...document.querySelectorAll('.bs-suggest-option')].map((e) => e.getAttribute('data-suggest-text'))`)
  check(rows[0] === 'Actin', `${tag}: the list shows Actin first (${rows.slice(0, 4).join(', ')})`)
  // Prompt 218: the demo's typed letter is shown IN the field (UI only): the field reads `A`, the crop's own name and the draft stay empty
  check((await fieldValue(a)) === 'A' && (await progress(a))?.['proteinName'] === '', `${tag}: the demo shows A in the field and changes nothing stored (field ${JSON.stringify(await fieldValue(a))})`)
  if (shot) await a.shot(path.join(SHOTS, `basics-4-label-list-actin-${tag}.png`))
  await setClock(a, (afterSuggestMove?.end ?? 0) - 1)
  const row = await boxOf(a, ACTIN_ROW)
  const cur = await cursorAtPoint(a)
  check(row !== null && cur !== null && Math.abs(cur.x - (row.l + row.r) / 2) <= 8 && Math.abs(cur.y - (row.t + row.b) / 2) <= 8, `${tag}: the cursor is on the Actin row (${JSON.stringify(cur)} in ${JSON.stringify(row)})`)
  if (shot) await a.shot(path.join(SHOTS, `basics-4-label-cursor-on-actin-${tag}.png`))
  await setClock(a, null)
  check(await demoDone(a), `${tag}: the demo runs its course`)
  check(await a.waitFor(`!document.querySelector('.bs-suggest-list')`, 4000) && (await fieldValue(a)) === '', `${tag}: after the demo the list is closed and the field is still empty (a demo writes nothing)`)
  check((await progress(a))?.['proteinName'] === '', `${tag}: the demo named nothing`)
  // real input: `A` alone, `A` + Enter, then the pick and Enter
  check(await realClick(a, FIELD), `${tag}: a real press in the protein field is accepted`)
  await realType(a, 'A')
  check(await a.waitFor(`!!document.querySelector(${JSON.stringify(ACTIN_ROW)})`, 4000), `${tag}: real typing of A opens the real list with an Actin row`)
  await sleep(1500)
  check(await a.js<boolean>(`document.querySelector('.bs-tutorial-card-kicker')?.textContent === 'Step 5 of 7'`), `${tag}: A alone does not finish the step`)
  realKey(a, 'Enter')
  await sleep(2500)
  check(await a.js<boolean>(`document.querySelector('.bs-tutorial-card-kicker')?.textContent === 'Step 5 of 7' && !document.querySelector('.bs-tutorial-done')`), `${tag}: A + Enter (the name \`A\`) does not finish the step either (progress ${JSON.stringify((await progress(a))?.['proteinName'])})`)
  check(await realClick(a, FIELD), `${tag}: a real press in the field again`)
  await sleep(500)
  check(await a.waitFor(`!!document.querySelector(${JSON.stringify(ACTIN_ROW)})`, 4000), `${tag}: the list for A shows Actin again`)
  await setClock(a, 0) // the next step's demo is held at its first frame
  check(await realClick(a, ACTIN_ROW), `${tag}: a real press on the Actin row is accepted`)
  check((await fieldValue(a)) === 'Actin', `${tag}: the field reads Actin (${JSON.stringify(await fieldValue(a))})`)
  await sleep(1200)
  check(await a.js<boolean>(`document.querySelector('.bs-tutorial-card-kicker')?.textContent === 'Step 5 of 7'`), `${tag}: picking is not yet the end: the name is kept with Enter`)
  realKey(a, 'Enter')
  check(await a.waitFor(kicker(6, 7), 12000), `${tag}: Enter after the pick finishes the step (Step 6 of 7)`)
  check((await progress(a))?.['proteinName'] === 'Actin', `${tag}: the crop is named Actin (${JSON.stringify((await progress(a))?.['proteinName'])})`)
}

// ---------- step 5: the figure ----------
async function figureStep(a: RealApp, tag: string, shot: boolean): Promise<void> {
  const demo = segs('figure')
  const drag = demo.find((s) => s.kind === 'drag')
  check(await a.waitFor(kicker(6, 7), 8000), `${tag}: the figure step is shown (Step 6 of 7)`)
  check(await a.waitFor(`!!document.querySelector('[data-tutorial="figure-grid"]') && !!document.querySelector('.bs-crop-browser-item')`, 20000), `${tag}: the figure and the crop pane are on screen`)
  check(await demoAppears(a), `${tag}: the demonstration cursor appears`)
  await sleep(600)
  const area = await a.js<{ left: number; top: number; width: number; height: number } | null>(`window.__BS_TUTORIAL_AREA_BOX('merged-cell')`)
  const grid = await boxOf(a, '[data-tutorial="figure-grid"] canvas')
  check(area !== null && grid !== null, `${tag}: the merged cell has a box (${JSON.stringify(area)})`)
  if (area && grid) {
    const cy = area.top + area.height / 2
    check(cy > grid.t + 0.3 * (grid.b - grid.t) && cy < grid.t + 0.7 * (grid.b - grid.t), `${tag}: the merged cell is in the middle of the figure, not a corner (centre y ${Math.round(cy)} in ${Math.round(grid.t)}..${Math.round(grid.b)})`)
    check(area.width > 0.5 * (grid.r - grid.l) && area.width > 3 * area.height, `${tag}: the merged cell is the wide cell of the lane columns (${Math.round(area.width)} x ${Math.round(area.height)})`)
  }
  await setClock(a, (drag?.end ?? 0) - 1)
  const cur = await cursorAtPoint(a)
  const area2 = await a.js<{ left: number; top: number; width: number; height: number } | null>(`window.__BS_TUTORIAL_AREA_BOX('merged-cell')`)
  check(cur !== null && area2 !== null && cur.x >= area2.left && cur.x <= area2.left + area2.width && cur.y >= area2.top && cur.y <= area2.top + area2.height, `${tag}: the demo's drag ends over the merged cell's box (${JSON.stringify(cur)} in ${JSON.stringify(area2)})`)
  if (shot) await a.shot(path.join(SHOTS, `basics-5-figure-drop-merged-cell-${tag}.png`))
  await setClock(a, null)
  check(await demoDone(a), `${tag}: the demo runs its course`)
  check(/large middle cell/.test(await a.js<string>(`document.querySelector('.bs-tutorial-card-text')?.textContent ?? ''`)), `${tag}: the card says to drop the crop on the large middle cell`)
}

// the crop pane at its narrowest (about 230 px): its crops show their names and tags inside the pane, and it reaches the last crop
async function narrowPane(a: RealApp, tag: string, shot: boolean): Promise<void> {
  await a.js(`(() => { const el = document.querySelector('.bs-pane--crop-browser'); if (el) el.style.width = '230px' })()`)
  await sleep(700)
  const m = await a.js<{ pane: Box; scrollW: number; clientW: number; items: Array<Box & { name: Box | null; fits: boolean; titled: boolean }>; last: Box | null; list: Box | null }>(`(() => {
    const box = (e) => { const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom } }
    const pane = document.querySelector('.bs-pane--crop-browser'); const scroller = document.querySelector('.bs-pane--crop-browser .bs-crop-browser-scroll')
    const items = [...document.querySelectorAll('.bs-pane--crop-browser .bs-crop-browser-item')].map((it) => { const n = it.querySelector('.bs-crop-browser-item-name'); return { ...box(it), name: n ? box(n) : null, fits: n ? n.scrollWidth <= n.clientWidth + 1 : true, titled: n ? (n.getAttribute('title') || '') === (n.textContent || '') : true } })
    if (scroller) scroller.scrollTop = scroller.scrollHeight
    const all = [...document.querySelectorAll('.bs-pane--crop-browser .bs-crop-browser-item')]
    return { pane: box(pane), scrollW: scroller ? scroller.scrollWidth : 0, clientW: scroller ? scroller.clientWidth : 0, items, last: all.length ? box(all[all.length - 1]) : null, list: scroller ? box(scroller) : null }
  })()`)
  check(m.pane.r - m.pane.l >= 229 && m.pane.r - m.pane.l <= 232, `${tag}: the crop pane is about 230 px wide (${Math.round(m.pane.r - m.pane.l)})`)
  check(m.items.length >= 2 && m.items.every((i) => inside(i, m.pane, 1)), `${tag}: every crop (${m.items.length}) is inside the pane`)
  check(m.items.every((i) => i.name !== null && inside(i.name, i, 1) && (i.fits || i.titled)), `${tag}: every crop's name is inside its item, whole or cut with its full name as the hover title`)
  check(m.scrollW <= m.clientW + 1, `${tag}: the pane does not scroll sideways (${m.scrollW} of ${m.clientW})`)
  await sleep(300)
  const last = await boxOf(a, '.bs-pane--crop-browser .bs-crop-browser-item:last-of-type')
  check(m.list !== null && last !== null && last.b <= m.list.b + 1, `${tag}: the last crop is reachable (bottom ${Math.round(last?.b ?? -1)} of ${Math.round(m.list?.b ?? -1)})`)
  if (shot) await a.shot(path.join(SHOTS, `basics-5-crop-pane-230-${tag}.png`), { x: Math.floor(m.pane.l), y: Math.floor(m.pane.t), width: Math.ceil(m.pane.r - m.pane.l), height: Math.ceil(m.pane.b - m.pane.t) })
  await a.js(`(() => { const el = document.querySelector('.bs-pane--crop-browser'); if (el) el.style.width = '' })()`)
  await sleep(300)
}

// ---------- step 6: Finish ----------
async function finishStep(a: RealApp, tag: string, shot: boolean, option: string): Promise<void> {
  check(await nextStep(a), `${tag}: \`›\` to the last step`)
  check(await a.waitFor(kicker(7, 7), 8000), `${tag}: the last step is shown (Step 7 of 7)`)
  check((await a.js<string>(`document.querySelector('.bs-tutorial-card-title')?.textContent ?? ''`)) === 'Finish', `${tag}: its title is Finish`)
  check(await a.waitFor(`!!document.querySelector('.bs-figure-grid-finish-arrow:not([disabled])')`, 20000), `${tag}: the Finish split button is on screen`)
  check(await a.js<boolean>(`document.querySelectorAll('[data-testid="tutorial-callout-label"]').length === 0 || [...document.querySelectorAll('[data-testid="tutorial-callout-label"]')].every((e) => getComputedStyle(e).visibility === 'hidden')`), `${tag}: no callout shows while the menu is closed`)
  check(await realClick(a, '.bs-figure-grid-finish-arrow'), `${tag}: a real press on the arrow is accepted`)
  // Prompt 273 (SH-1) added `Share`: the menu has seven options and seven callouts now (counted from the step, not written in)
  const optionCount = basics.steps[6].callouts!.length
  check(await a.waitFor(`document.querySelectorAll('[data-finish-entry]').length === ${optionCount}`, 5000), `${tag}: the menu opens with its ${optionCount} options`)
  check(await a.js<boolean>(`document.querySelector('.bs-tutorial-card-kicker')?.textContent === 'Step 7 of 7' && !document.querySelector('.bs-tutorial-done')`), `${tag}: opening the list does not finish the step`)
  check(await a.waitFor(`[...document.querySelectorAll('[data-testid="tutorial-callout-label"]')].filter((e) => getComputedStyle(e).visibility !== 'hidden').length === ${optionCount}`, 6000), `${tag}: ${optionCount} callout labels show, one per option`)
  await sleep(500)
  const r = await a.js<{ labels: Array<Box & { text: string; font: number }>; entries: Array<Box & { id: string }>; arrows: number }>(`(() => {
    const box = (e) => { const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom } }
    return { labels: [...document.querySelectorAll('[data-testid="tutorial-callout-label"]')].map((e) => ({ ...box(e), text: e.textContent, font: parseFloat(getComputedStyle(e).fontSize) })),
      entries: [...document.querySelectorAll('[data-finish-entry]')].map((e) => ({ ...box(e), id: e.getAttribute('data-finish-entry') })), arrows: document.querySelectorAll('[data-testid="tutorial-arrow-line"]').length }
  })()`)
  const card = await boxOf(a, '.bs-tutorial-card')
  const win = await windowSize(a)
  const whole: Box = { l: 0, t: 0, r: win.w, b: win.h }
  check(r.labels.every((l) => l.font >= 12), `${tag}: the labels are 12 px or larger`)
  check(r.labels.every((l) => inside(l, whole, 0)), `${tag}: the labels are inside the window`)
  check(card !== null && r.labels.every((l) => !overlaps(l, card)), `${tag}: no label is under the card`)
  check(r.labels.every((l, i) => r.labels.every((m, j) => i === j || !overlaps(l, m))), `${tag}: no two labels overlap`)
  check(r.labels.every((l) => r.entries.every((e) => !overlaps(l, e))), `${tag}: no label covers a menu option`)
  // Prompt 217 (TU-40): callout arrows run from their labels, one per label (was one arrow at the box around the options)
  check(r.arrows === r.labels.length, `${tag}: one dotted arrow from each label to its option (${r.arrows} arrows, ${r.labels.length} labels)`)
  check(r.labels.map((l) => l.text).join('|') === basics.steps[6].callouts!.map((c) => c.label).join('|'), `${tag}: the labels are the step's lines, in the menu's order`)
  if (shot) await a.shot(path.join(SHOTS, `basics-6-finish-callouts-${tag}.png`))
  // Prompt 218 (TU-48, C-21): a real press on ANY option completes the step. `Copy` runs for real (a picture is on the clipboard), every other option shows what it would do and
  // saves nothing. `Finish` itself (the main part) only opens the list.
  const before = JSON.stringify((await progress(a))?.['savedFigures'])
  clipboard.clear()
  const real = option === 'copyImage'
  check(await realClick(a, `[data-finish-entry="${option}"]`), `${tag}: a real press on the option \`${option}\``)
  if (real) {
    check(await a.waitFor('document.body.textContent.includes("Copied PNG to clipboard")', 15000), `${tag}: Copy ran for real: the app says it copied`)
    check(!clipboard.readImage().isEmpty(), `${tag}: the clipboard holds an image (${JSON.stringify(clipboard.readImage().getSize())})`)
  } else {
    check(await a.waitFor('document.body.textContent.includes("In your own library this would")', 5000), `${tag}: the option shows its toast "In your own library this would ..."`)
    check(clipboard.readImage().isEmpty(), `${tag}: nothing was copied`)
    // Prompt 311 (spec Rev 338 TU-P1): `Save to library` says where the files would go (`Figures` and `passports` in the library folder)
    if (option === 'saveLibrary') check(await a.js<boolean>(`document.body.textContent.includes(${JSON.stringify(TUTORIAL_FINISH_TOASTS['saveLibrary'])})`), `${tag}: the toast names Figures and passports`)
  }
  if (shot) await a.shot(path.join(SHOTS, `basics-7-finish-${option}-pressed-${tag}.png`))
  check(await a.waitFor(`(document.querySelector('.bs-tutorial-card-title')?.textContent ?? '') === 'You finished The basics'`, 8000), `${tag}: the press finished the tour: the finished card follows`)
  await sleep(500)
  check(JSON.stringify((await progress(a))?.['savedFigures']) === before && before === '0', `${tag}: nothing is saved (savedFigures ${before} then ${JSON.stringify((await progress(a))?.['savedFigures'])})`)
  // the finished card links to Drawing regions (TU-41): a text link, no arrow on the card (TU-43)
  const link = await a.js<{ text: string; underline: string } | null>(`(() => { const l = document.querySelector('.bs-tutorial-card [data-tour-link="drawing"]'); return l ? { text: l.textContent, underline: getComputedStyle(l).textDecorationLine } : null })()`)
  check(link !== null && link.text === 'Next: Drawing regions' && link.underline.includes('underline'), `${tag}: the finished card has the link "Next: Drawing regions" (${JSON.stringify(link)})`)
  check(!(await a.js<boolean>(`!!document.querySelector('[data-testid="tutorial-arrow-line"]')`)), `${tag}: the finished card has no arrow`)
  if (shot) await a.shot(path.join(SHOTS, `basics-7-finished-card-link-${tag}.png`))
}

async function pass(a: RealApp, w: number, h: number, first: boolean): Promise<void> {
  const tag = `${w}x${h}`
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(w, h)
  check(!a.win.isMaximized() && (await windowSize(a)).w === w, `${tag}: the window is ${w} x ${h}, not maximised`)
  await folderStep(a, tag, first)
  // step 2 and 3 are passed with `›` (their results are not the subject here): the crop step's planned crop is written when the label step starts
  check(await nextStep(a), `${tag}: \`›\` to step 2`)
  check(await a.waitFor(kicker(2, 7), 5000), `${tag}: step 2 is shown`)
  check(await nextStep(a), `${tag}: \`›\` to step 3`)
  check(await a.waitFor(kicker(3, 7), 5000), `${tag}: step 3 is shown`)
  await sleep(800)
  await labelStep(a, tag, first)
  await figureStep(a, tag, first)
  await narrowPane(a, tag, first)
  await finishStep(a, tag, first, w === 1280 ? 'copyImage' : 'saveLibrary')
}

async function run(a: RealApp): Promise<void> {
  await setClock(a, 0) // the first demo of the tour is held at its first frame
  await pass(a, 1280, 800, true)
  // second pass at the smaller window: back to step 1 with `‹` (the label step starts empty again, the planned results stay)
  await setClock(a, null)
  let guard = 0
  while (guard++ < 12 && !(await a.js<boolean>(`document.querySelector('.bs-tutorial-card-kicker')?.textContent === 'Step 1 of 7'`))) {
    if (!(await prevStep(a))) break
    await sleep(400)
  }
  await setClock(a, 0)
  await pass(a, 1100, 750, true)
}

async function main(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    log.push(`  FAIL ${problem}`)
    failures++
  } else {
    try {
      const a = await launchRealApp(root)
      await run(a)
    } catch (error) {
      log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
      failures++
    }
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-tutorial-basics-rework: all checks passed' : `verify-visual-tutorial-basics-rework: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
void CURSOR
void realClickAt
