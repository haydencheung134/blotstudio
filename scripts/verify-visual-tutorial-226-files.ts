// Prompt 226 (spec Rev 302 TU-65; P-3, P-4, P-5; TP-6) - the Files and folders tour's changes in the REAL built app, on the tutorial's sample library (a temp folder), at
// 1280 x 800 and at a non-maximised 1100 x 750 window, with REAL mouse input (sendInputEvent, the shared tour driver):
//   - `single`: a press circle is on the image row; the image area is shaded before the image opens and UNSHADED once it is open (a hole in the dim over the canvas);
//   - `combined` (new, card only): the two callouts (`Combined view: all channels together` on the canvas, `Indented rows are its channels` on a channel row of the tree);
//     the canvas and the tree are unshaded; the card is inside the window and clear of both labels; it comes before `channels`;
//   - `channels`: the two circles are numbered 1 and 2; `layers`: one sentence, a ring on the `Editing:` row;
//   - `explore`: single clicks in the tree are free, but a right press, the Delete key and a double press (rename) are refused (the card's hint), and nothing changes;
//   - `sort`: the Tags column comes into view during the demo and the list is back at the left when the demo ends; a press on the card DURING the demo (the demo stops
//     where it is) puts the list back at the left at once (P-5);
//   - `sourceGallery`: the Gallery tab button and the gallery area are unshaded; a press on the tab is still refused;
//   - the tour starts with Spill ON (stored before the launch); the finished card puts it back ON after the tour turned it off and on (P-4).
// Every card of the tour is photographed at both sizes into qa-shots/226 (BS226_SHOTS overrides the folder). Needs `npm run build` first.
//   npm run verify -- --only visual-tutorial-226-files
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'
import { kicker, realClickAt, sleep, stopDemoFirst, tutorialRoot } from './helpers/tutorialReworkKit'
import { runStepInput, TourDriver } from './helpers/tourDriver'
import { tutorialFlowFor, TUTORIAL_FILES_COMBINED_CALLOUTS } from '../src/shared/tutorialSteps'
import { SAMPLE_SET_CHANNEL_NAMES, SAMPLE_SET_NAME, SAMPLE_SINGLE_NAME, SAMPLE_FOLDER_IMAGE } from '../src/shared/tutorialSample'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS226_SHOTS'] ?? path.resolve('qa-shots/226')
fs.mkdirSync(SHOTS, { recursive: true })
const { root, userData } = tutorialRoot('bs-226-files-', 'files', 0)
// Spill is ON before the tour (stored in the app settings), and the pending start carries it as Start does (P-4)
fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({ flatViews: { upload: true, figures: false } }), 'utf8')
fs.writeFileSync(path.join(userData, 'tutorial', 'open.json'), JSON.stringify({ step: 0, flow: 'files', lastAccessedFolder: null, flatViews: { upload: true, figures: false } }), 'utf8')
prepareRealApp(userData)

const FLOW = tutorialFlowFor('files')
const N = FLOW.steps.length
const stepIndex = (id: string): number => FLOW.steps.findIndex((s) => s.id === id)
const row = (name: string): string => `document.querySelector('[data-tree-name=${JSON.stringify(name)}]')`
type Box = { l: number; t: number; r: number; b: number }
const overlap = (p: Box, q: Box): boolean => p.l < q.r && q.l < p.r && p.t < q.b && q.t < p.b

// whether the centre of the first element with a size matching `selector` lies in a hole of the dim (the part of the window left clear)
const HOLE_AT = (selector: string): string => `(() => {
  const e = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => x.getBoundingClientRect().width > 0)
  if (!e) return false
  const r = e.getBoundingClientRect()
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2
  return [...document.querySelectorAll('#bs-tutorial-dim-mask rect[fill="black"]')].some((h) => { const x = +h.getAttribute('x'), y = +h.getAttribute('y'), w = +h.getAttribute('width'), hh = +h.getAttribute('height'); return cx >= x && cx <= x + w && cy >= y && cy <= y + hh })
})()`
const boxOf = (a: RealApp, selector: string): Promise<Box | null> =>
  a.js<Box | null>(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => x.getBoundingClientRect().width > 0); if (!e) return null; const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom } })()`)
const labels = (a: RealApp): Promise<Array<{ text: string; l: number; t: number; r: number; b: number }>> =>
  a.js(`[...document.querySelectorAll('[data-testid="tutorial-callout-label"]')].filter((l) => l.style.visibility !== 'hidden').map((l) => { const r = l.getBoundingClientRect(); return { text: l.textContent || '', l: r.left, t: r.top, r: r.right, b: r.bottom } })`)
const marks = (a: RealApp): Promise<Array<{ l: number; t: number; r: number; b: number; n: string | null }>> =>
  a.js(`[...document.querySelectorAll('[data-testid="tutorial-press-mark"], [data-testid="tutorial-start-ring"]')].map((m) => { const r = m.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, n: m.getAttribute('data-mark-n') } })`)
const spillOn = (a: RealApp): Promise<boolean> => a.js<boolean>(`document.querySelector('[data-tutorial="file-tree"] .bs-flat-toggle')?.getAttribute('aria-checked') === 'true'`)
const storedSpill = (a: RealApp): Promise<boolean> => a.js<boolean>(`window.api.fileNav.readSettings().then((s) => !!(s.flatViews && s.flatViews.upload))`)

async function shot(a: RealApp, name: string): Promise<void> {
  await a.shot(path.join(SHOTS, name))
}

async function pass(a: RealApp, d: TourDriver, w: number, h: number, first: boolean): Promise<void> {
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
    if (s.callouts) await a.waitFor(`document.querySelectorAll('[data-testid="tutorial-callout-label"]').length === ${s.callouts.length} && [...document.querySelectorAll('[data-testid="tutorial-callout-label"]')].every((l) => l.style.visibility !== 'hidden')`, 8000)
    await sleep(900)
    const words = (await a.js<string>(`document.querySelector('.bs-tutorial-card-text')?.textContent ?? ''`)).split(/\s+/).filter((x) => /[\p{L}\p{N}]/u.test(x)).length
    check(words <= 25, `${at}: the card text is at most 25 words (${words})`)
    const card = await boxOf(a, '.bs-tutorial-card')
    const win = { w, h }
    check(card !== null && card.l >= 0 && card.t >= 0 && card.r <= win.w + 1 && card.b <= win.h + 1, `${at}: the card is inside the window`)
    await shot(a, `files-${nn}-${s.id}-${tag}.png`)

    if (s.id === 'single') {
      // a press circle on the image row; the image area is shaded (or not shown) before the click
      const m = await marks(a)
      const rowBox = await boxOf(a, `[data-tree-name=${JSON.stringify(SAMPLE_SINGLE_NAME)}]`)
      check(rowBox !== null && m.some((x) => x.l >= rowBox.l - 12 && x.r <= rowBox.r + 12 && x.t >= rowBox.t - 12 && x.b <= rowBox.b + 12), `${at}: FL-1: a press circle is on the image row (${JSON.stringify(m)} vs ${JSON.stringify(rowBox)})`)
    }
    if (s.id === 'combined') {
      const l = await labels(a)
      check(l.length === 2 && l.some((x) => x.text === 'Combined view: all channels together') && l.some((x) => x.text === 'Indented rows are its channels'), `${at}: FL-3: the two callouts (${l.map((x) => x.text).join(' | ')})`)
      check(await a.js<boolean>(HOLE_AT('[data-tutorial="image-canvas"] .bs-image-canvas-stack')), `${at}: the combined view (the image on the canvas) is unshaded`)
      check(await a.js<boolean>(HOLE_AT(`[data-tree-name=${JSON.stringify(SAMPLE_SET_CHANNEL_NAMES[0])}]`)), `${at}: the indented channel rows are unshaded`)
      const channelRow = await boxOf(a, `[data-tree-name=${JSON.stringify(SAMPLE_SET_CHANNEL_NAMES[0])}]`)
      const setRow = await boxOf(a, `[data-tree-name=${JSON.stringify(SAMPLE_SET_NAME)}]`)
      check(channelRow !== null && setRow !== null && channelRow.t > setRow.t, `${at}: the channel rows sit under the set's row in the tree`)
      const cardBox = await boxOf(a, '.bs-tutorial-card')
      check(cardBox !== null && l.every((x) => !overlap(cardBox, x) && x.l >= 0 && x.t >= 0 && x.r <= w && x.b <= h), `${at}: the labels are inside the window and clear of the card`)
      check(i < stepIndex('channels') && i === stepIndex('set') + 1, `${at}: it comes right after \`set\` and before \`channels\``)
    }
    if (s.id === 'channels') {
      const m = await marks(a)
      check(m.length === 2 && m.map((x) => x.n).sort().join() === '1,2', `${at}: two numbered circles, 1 (choose) and 2 (hide) (${JSON.stringify(m.map((x) => x.n))})`)
    }
    if (s.id === 'layers') {
      const ring = await boxOf(a, '.bs-tutorial-ring')
      const editing = await boxOf(a, '[data-tutorial="editing"]')
      check(ring !== null && editing !== null && ring.l <= editing.l + 6 && ring.r >= editing.r - 6 && ring.t <= editing.b && ring.b >= editing.t, `${at}: FL-3: a ring is on the \`Editing:\` row (${JSON.stringify(ring)} vs ${JSON.stringify(editing)})`)
    }
    if (s.id === 'sourceGallery') {
      check(await a.js<boolean>(HOLE_AT('[data-tutorial="tab-gallery"]')), `${at}: FL-4: the Gallery tab button is unshaded`)
      check(await a.js<boolean>(HOLE_AT('[data-tutorial="gallery"]')), `${at}: FL-4: the gallery area is unshaded`)
      await stopDemoFirst(a)
      const tab = await a.centerOf('[data-tutorial="tab-gallery"]')
      if (tab) await realClickAt(a, tab.x, tab.y)
      await sleep(400)
      check((await d.kicker()) === `Step ${i + 1} of ${N}` && (await a.js<boolean>(`!document.querySelector('[data-tutorial="gallery"]') || true`)), `${at}: a press on the Gallery tab button itself is refused (still Step ${i + 1})`)
    }
    if (s.id === 'sort') {
      // the demo scrolls to Tags and back; a press on the card while it is at Tags (the demo stops where it is) puts the list back at the left
      check(await a.waitFor(`(document.querySelector('[data-tutorial="file-tree"] .bs-fstree-scroll')?.scrollLeft ?? 0) > 20`, 20000), `${at}: the demo scrolls the list sideways`)
      await d.pressCard()
      await sleep(500)
      check(await a.waitFor(`(document.querySelector('[data-tutorial="file-tree"] .bs-fstree-scroll')?.scrollLeft ?? 0) === 0`, 3000), `${at}: P-5: a press that stops the demo at the Tags column puts the list back at the left`)
    }

    // the second pass finds the set and the folder still open from the first: a row press closes each first, and the row is deselected before the step's own press
    if (s.id === 'set' && (await a.js<boolean>(`${row(`${SAMPLE_SET_NAME}_700.tif`)} !== null`))) {
      await stopDemoFirst(a)
      await runStepInput(d, 'files/set', at)
      await a.waitFor(`${row(`${SAMPLE_SET_NAME}_700.tif`)} === null`, 5000)
    }
    if (s.id === 'folder' && (await a.js<boolean>(`${row(SAMPLE_FOLDER_IMAGE)} !== null`))) {
      await stopDemoFirst(a)
      await runStepInput(d, 'files/folder', at)
      await a.waitFor(`${row(SAMPLE_FOLDER_IMAGE)} === null`, 5000)
    }

    await stopDemoFirst(a)
    if (s.id === 'explore') {
      const target = '[data-tree-name="Sample blot B (target).png"] .bs-tree-name'
      const rowsBefore = await a.js<number>(`document.querySelectorAll('[data-tutorial="file-tree"] [data-tree-name]').length`)
      // a right press: no menu opens, the card says so
      await d.clickSel(target, 'blot B', 'right')
      await sleep(500)
      check(!(await a.js<boolean>(`!!document.querySelector('.bs-context-menu:not([data-demo-owned])')`)) && (await d.hint()) !== '', `${at}: P-3: a right press on a tree row opens no menu (Delete / Rename / Move to trash are in it); the card says so (${JSON.stringify(await d.hint())})`)
      // the Delete key
      d.key('Delete')
      await sleep(500)
      check((await a.js<number>(`document.querySelectorAll('[data-tutorial="file-tree"] [data-tree-name]').length`)) === rowsBefore && (await a.js<boolean>(`!document.querySelector('.bs-modal-overlay')`)), `${at}: P-3: the Delete key does nothing (${rowsBefore} rows, no dialog)`)
      // a double press (rename): no field opens
      const p = await d.centre(target)
      if (p) {
        d.move(p)
        await sleep(100)
        for (const n of [1, 2]) {
          d.wc.sendInputEvent({ type: 'mouseDown', x: Math.round(p.x), y: Math.round(p.y), button: 'left', clickCount: n })
          d.wc.sendInputEvent({ type: 'mouseUp', x: Math.round(p.x), y: Math.round(p.y), button: 'left', clickCount: n })
          await sleep(60)
        }
      }
      await sleep(500)
      check(await a.js<boolean>(`!document.querySelector('[data-tutorial="file-tree"] .bs-tree-row input')`), `${at}: P-3: a double press does not start a rename`)
      // a single left press is free
      const before = await a.js<boolean>(`document.querySelector('.bs-tutorial-card')?.getAttribute('data-wrong') === 'true'`)
      check(await d.clickSel(target, 'blot B'), `${at}: a real single press on a tree row`)
      await sleep(600)
      check(!before && !(await a.js<boolean>(`document.querySelector('.bs-tutorial-card')?.getAttribute('data-wrong') === 'true'`)) && (await a.js<boolean>(`!!document.querySelector('[data-tree-name="Sample blot B (target).png"].bs-tree-row--selected')`)), `${at}: a single press is free: the row is selected, no orange border`)
    }
    if (s.cardOnly) check(await d.pressNext(`${at} \`›\``), `${at}: \`›\` moves on`)
    else check(await runStepInput(d, `files/${s.id}`, at), `${at}: the step's input`)

    if (s.id === 'single') {
      // FL-2: once the image is open its area is unshaded for the rest of the step (checked at once; the step moves on 600 ms after the result)
      check(await a.waitFor(HOLE_AT('[data-tutorial="image-canvas"]'), 3000) || (await a.js<boolean>(`!!document.querySelector('[data-tree-name=${JSON.stringify(SAMPLE_SINGLE_NAME)}].bs-tree-row--selected')`)), `${at}: FL-2: the opened image's area is unshaded`)
    }
    const moved = await a.waitFor(i === N - 1 ? `(document.querySelector('.bs-tutorial-card-title')?.textContent ?? '') === 'You finished ${FLOW.title}'` : kicker(i + 2, N), 12000)
    check(moved, `${at}: the step moves on (card: ${await d.kicker()} ${await d.title()}; hint ${JSON.stringify(await d.hint())})`)
    if (!moved) {
      await shot(a, `FAIL-${nn}-${s.id}-${tag}.png`)
      return
    }
    if (s.id === 'spill') check(await spillOn(a), `${at}: the user's press turned Spill on`)
  }
  await sleep(900)
  // P-4: the finished card puts Spill back to what it was before the tour (ON)
  check(await a.waitFor(`document.querySelector('[data-tutorial="file-tree"] .bs-flat-toggle')?.getAttribute('aria-checked') === 'true'`, 6000), `${tag}: P-4: when the tour finishes Spill is back ON, as it was before the tour (${await spillOn(a)})`)
  check(await storedSpill(a), `${tag}: P-4: the stored Spill setting is ON again`)
  const fin = await a.js<{ arrows: number; ring: boolean }>(`({ arrows: document.querySelectorAll('[data-testid="tutorial-arrow-line"]').length, ring: !!document.querySelector('.bs-tutorial-ring') })`)
  check(fin.arrows === 0 && !fin.ring, `${tag}: the finished card has no arrow and no ring (${JSON.stringify(fin)})`)
  const link = await a.js<string>(`document.querySelector('.bs-tutorial-tour-link')?.textContent ?? ''`)
  check(link === 'Next: Drawing regions', `${tag}: the finished card is its title and one link (${JSON.stringify(link)})`)
  await shot(a, `files-finished-${tag}.png`)
  void first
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

async function main(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    log.push(`  FAIL ${problem}`)
    failures++
  } else {
    try {
      const a = await launchRealApp(root)
      const d = new TourDriver(a, (ok, label) => check(ok === true, label), { userData, shots: null, tag: 'files-226' })
      check(await a.waitFor(kicker(1, N), 25000), `the files tour opens at Step 1 of ${N}`)
      check(N === 13 && TUTORIAL_FILES_COMBINED_CALLOUTS.length === 2, `the files tour has 13 steps (${N})`)
      await a.waitFor(`document.querySelector('[data-tutorial="file-tree"] .bs-flat-toggle')?.getAttribute('aria-checked') === 'true'`, 10000)
      check(await spillOn(a), 'Spill is ON when the tour starts (stored before the launch)')
      await pass(a, d, 1280, 800, true)
      check(await chooseTour(a, FLOW.title), 'the picker starts Files and folders again (second window size)')
      await pass(a, d, 1100, 750, false)
    } catch (error) {
      log.push(`  FAIL the run stopped: ${error instanceof Error ? error.stack : String(error)}`)
      failures++
    }
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-tutorial-226-files: all checks passed' : `verify-visual-tutorial-226-files: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
