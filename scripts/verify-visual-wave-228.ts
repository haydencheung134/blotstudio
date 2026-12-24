// Prompt 228 (wave 222's look at the drawn result; TP-3, TP-6) - every step of every tour in the REAL built app, in the DARK theme (the earlier waves' pictures are light), at
// 1280 x 800 and at a non-maximised 1100 x 750 window. Each step, once it has settled, is judged on the DRAWN card:
//   - the card, its text, buttons, links and counter: text 12 px or larger, 4.5:1 or more (computed colours), nothing cut off sideways, the card inside the window (drawnTextProblems);
//   - TU-38: the bottom row `‹ Step x of y ›` is the card's last element, its arrows are 32 px buttons with a glyph of 30 px or more;
//   - the callout labels of a callout step: inside the window, never over each other, never over the card, 12 px or more;
//   - notes (not failures): the card over its own target's box (listed for the report).
// Theme: BS228_THEME=lightModern or darkModern (default). Pictures go to qa-shots/228/<theme> (BS228_SHOTS overrides the folder). Tours: BS228_TOURS=<ids> (default all, in the order of Tutorial > Start all). Needs `npm run build` first.
//   npm run verify -- --only visual-wave-221
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { TUTORIAL_FLOWS } from '../src/shared/tutorialSteps'
import { buildProblem, drawnTextProblems, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'
import { boxOf, nextStep, overlaps, prevStep, realClickAt, sleep, tutorialRoot, type Box } from './helpers/tutorialReworkKit'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const note = (s: string): void => void log.push(`  note ${s}`)
const THEME = process.env['BS228_THEME'] ?? 'darkModern'
const SHOTS = process.env['BS228_SHOTS'] ?? path.resolve(`qa-shots/228/${THEME === 'darkModern' ? 'dark' : 'light'}`)
fs.mkdirSync(SHOTS, { recursive: true })
const named = process.env['BS228_TOURS']?.split(',').filter(Boolean) ?? null
const tours = TUTORIAL_FLOWS.filter((f) => !named || named.includes(f.id))
const { root, userData } = tutorialRoot('bs-228-', tours[0]?.id ?? 'basics', 0)
fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({ theme: THEME }), 'utf8')
prepareRealApp(userData)

const CARD = '.bs-tutorial-card'
const KICKER = `(document.querySelector('.bs-tutorial-card-kicker')?.textContent ?? '')`

async function chooseTour(a: RealApp, title: string): Promise<boolean> {
  if (!(await a.clickEl(`(b) => b.textContent === 'Choose a different tour'`, `${CARD} button`))) return false
  if (!(await a.waitFor(`!!document.querySelector('.bs-tutorial-picker-overlay .bs-tutorial-flow-list')`, 5000))) return false
  const p = await a.js<{ x: number; y: number } | null>(`(() => { const b = [...document.querySelectorAll('.bs-tutorial-flow-list button')].find((e) => (e.textContent || '').includes(${JSON.stringify(title)})); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
  if (!p) return false
  await realClickAt(a, p.x, p.y)
  return a.waitFor(`!document.querySelector('.bs-tutorial-picker-overlay') && /^Step 1 of/.test(${KICKER})`, 15000)
}

async function judgeStep(a: RealApp, flow: string, n: number, total: number, tag: string): Promise<void> {
  const label = `${tag} ${flow} step ${n}/${total}`
  const problems = await drawnTextProblems(a, CARD)
  check(problems.length === 0, `${label}: the card reads (12 px, 4.5:1, nothing cut, inside the window)${problems.length ? ': ' + problems.join('; ') : ''}`)
  const geo = await a.js<{ last: boolean; w: number; h: number; font: number } | null>(`(() => {
    const card = document.querySelector('${CARD}'); const nav = document.querySelector('[data-testid="tutorial-nav-row"]'); if (!card || !nav) return null
    const btn = nav.querySelector('.bs-tutorial-nav'); const b = btn.getBoundingClientRect()
    return { last: card.lastElementChild === nav, w: b.width, h: b.height, font: parseFloat(getComputedStyle(btn).fontSize) }
  })()`)
  check(!!geo && geo.last && geo.w >= 32 && geo.h >= 32 && geo.font >= 30, `${label}: TU-38 the nav row is the card's last element, 32 px buttons with a 30 px glyph (${JSON.stringify(geo)})`)
  // Prompt 228: TU-55 text sizes (body 20 px, title 24 px), exactly one primary (blue) button on the card, numbered circles inside the window and never over each other or the card
  const sz = await a.js<{ text: number; title: number; primaries: number; w: number }>(`(() => {
    const card = document.querySelector('${CARD}'); const t = card.querySelector('.bs-tutorial-card-text'); const ti = card.querySelector('.bs-tutorial-card-title')
    return { text: t ? parseFloat(getComputedStyle(t).fontSize) : 99, title: ti ? parseFloat(getComputedStyle(ti).fontSize) : 99, primaries: [...card.querySelectorAll('button')].filter((b) => b.classList.contains('bs-tutorial-btn--primary')).length, w: card.getBoundingClientRect().width }
  })()`)
  check(sz.text >= 19.5 && sz.title >= 22.5 && sz.w <= 420.5, `${label}: TU-55 body ${sz.text} px, title ${sz.title} px, card ${Math.round(sz.w)} px wide`)
  check(sz.primaries <= 1, `${label}: one blue button on the card (${sz.primaries})`)
  const marks = await a.js<Box[]>(`[...document.querySelectorAll('[data-testid="tutorial-press-mark"], [data-testid="tutorial-start-ring"]')].filter((e) => getComputedStyle(e).visibility !== 'hidden' && e.getBoundingClientRect().width > 0).map((e) => { const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom } })`)
  const win2 = await a.js<{ w: number; h: number }>(`({ w: window.innerWidth, h: window.innerHeight })`)
  const cardBox = await boxOf(a, CARD)
  // Quantification step 8 points at `Save as new figure`, which is below the fold of the panel on purpose (the step asks the user to scroll to it)
  const scrollsTo = flow === 'quantify' && n === 8
  const onScreen = marks.every((b) => b.r > 0 && b.b > 0 && b.l < win2.w && b.t < win2.h)
  if (scrollsTo) note(`${label}: the press mark is ${onScreen ? 'on screen' : 'below the fold (the step says to scroll)'}`)
  else check(onScreen, `${label}: ${marks.length} press marks are on screen`)
  if (cardBox) note(`${label}: ${marks.filter((b) => overlaps(b, cardBox)).length} of ${marks.length} press marks touch the card`)
  const card = await boxOf(a, CARD)
  const labels = await a.js<Box[]>(`[...document.querySelectorAll('[data-testid="tutorial-callout-label"]')].filter((e) => getComputedStyle(e).visibility !== 'hidden').map((e) => { const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom } })`)
  const win = await a.js<{ w: number; h: number }>(`({ w: window.innerWidth, h: window.innerHeight })`)
  if (labels.length > 0) {
    const fonts = await a.js<number[]>(`[...document.querySelectorAll('[data-testid="tutorial-callout-label"]')].filter((e) => getComputedStyle(e).visibility !== 'hidden').map((e) => parseFloat(getComputedStyle(e).fontSize))`)
    check(labels.every((b) => b.l >= 0 && b.t >= 0 && b.r <= win.w && b.b <= win.h), `${label}: every callout label is inside the window`)
    check(fonts.every((f) => f >= 12), `${label}: callout labels are 12 px or larger`)
    let clash = 0
    for (let i = 0; i < labels.length; i++) {
      if (card && overlaps(labels[i], card)) clash++
      for (let j = i + 1; j < labels.length; j++) if (overlaps(labels[i], labels[j])) clash++
    }
    check(clash === 0, `${label}: ${labels.length} callout labels never overlap each other or the card (${clash} overlaps)`)
  }
  const target = await a.js<string | null>(`(() => { const r = document.querySelector('.bs-tutorial-ring'); return r ? 'ring' : null })()`)
  if (target && card) {
    const ring = await boxOf(a, '.bs-tutorial-ring')
    if (ring && overlaps(ring, card)) note(`${label}: the card overlaps the ring round its target`)
  }
}

async function walkTour(a: RealApp, flow: string, tag: string): Promise<void> {
  for (let g = 0; g < 14 && !(await a.js<boolean>(`/^Step 1 of/.test(${KICKER})`)); g++) {
    await prevStep(a)
    await sleep(400)
  }
  const m = await a.js<string>(KICKER)
  const total = Number(/of (\d+)/.exec(m)?.[1] ?? '0')
  check(total > 0, `${tag} ${flow}: starts at ${m}`)
  for (let n = 1; n <= total; n++) {
    check(await a.waitFor(`${KICKER} === 'Step ${n} of ${total}'`, 8000), `${tag} ${flow}: Step ${n} of ${total} is on screen`)
    await sleep(1300)
    await judgeStep(a, flow, n, total, tag)
    await a.shot(path.join(SHOTS, `${flow}-${String(n).padStart(2, '0')}-${tag}.png`))
    if (n < total) check(await nextStep(a), `${tag} ${flow}: \`›\` from step ${n}`)
  }
  check(await nextStep(a), `${tag} ${flow}: \`›\` on the last step`)
  await sleep(700)
  const fin = await a.js<{ title: string; kicker: string }>(`({ title: document.querySelector('.bs-tutorial-card-title')?.textContent ?? '', kicker: ${KICKER} })`)
  check(fin.kicker === 'Done', `${tag} ${flow}: the finished card says Done (${fin.title})`)
  await judgeStep(a, flow, total + 1, total, tag)
  await a.shot(path.join(SHOTS, `${flow}-finished-${tag}.png`))
}

async function run(a: RealApp): Promise<void> {
  check(await a.js<boolean>(`document.documentElement.dataset.theme === ${JSON.stringify(THEME)}`), `the page is in the ${THEME} theme`)
  for (let i = 0; i < tours.length; i++) {
    const f = tours[i]
    if (i > 0) {
      for (let g = 0; g < 14; g++) {
        // from the previous tour's finished card or any step, the picker is on the card
        if (await a.js<boolean>(`[...document.querySelectorAll('${CARD} button')].some((b) => b.textContent === 'Choose a different tour')`)) break
        await sleep(300)
      }
      check(await chooseTour(a, f.title), `the picker starts ${f.title}`)
    }
    for (const [w, h] of [[1280, 800], [1100, 750]] as const) {
      if (a.win.isMaximized()) a.win.unmaximize()
      await a.size(w, h)
      check(!a.win.isMaximized() && (await a.js<number>('window.innerWidth')) === w, `${w}x${h}: the window is ${w} x ${h}, not maximised`)
      await walkTour(a, f.id, `${w}x${h}`)
      if (w === 1280) {
        // back to step 1 for the second size
        for (let g = 0; g < 20 && !(await a.js<boolean>(`/^Step 1 of/.test(${KICKER})`)); g++) {
          await prevStep(a)
          await sleep(350)
        }
      }
    }
  }
}

async function main(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    log.push(`  FAIL ${problem}`)
    failures++
  } else {
    try {
      const a = await launchRealApp(root)
      await a.waitFor(`/^Step 1 of/.test(${KICKER})`, 20000)
      await run(a)
    } catch (error) {
      log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
      failures++
    }
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-wave-228: all checks passed' : `verify-visual-wave-228: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
