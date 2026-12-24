// Prompt 217 (spec Rev 301 TU-41, TU-45..TU-47) - the tutorial's links, UI-only menu demos, closing windows and showcase demos in the REAL built app, on the tutorial's
// sample library (a temp folder), at a 1280 x 800 and at a non-maximised 1100 x 750 window (both sizes run every check and take every picture):
//   - TU-47: a test-only showcase demo on The basics' card-only step 1 (pause, apply basicsCrop, pause) applies its checkpoint on each of its three plays (the crop count
//     on the sample's second blot rises from 0 to 1 three times: the step is prepared again before each play);
//   - TU-41: a test-only link on the card has the link look (13 px, accent text, underlined) and a real press on it starts Reviewing at step 1;
//   - TU-45: Reviewing step 3's demo opens `Finish ▾` (UI-only: the list takes no press) and shows `Create review package`;
//   - TU-46: a real package made on step 3 shows `Review package created`; the step change closes it;
//   - TU-45: Files and folders step 4's demo shows the crop card's right-click menu (UI-only) with `Go to source`.
// Pictures in qa-shots/217 (BS217_SHOTS overrides). Needs `npm run build` first.
//   npm run verify -- --only visual-tutorial-menus-217
import { app, dialog } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'
import { kicker, nextStep, realClickAt, sleep, tutorialRoot } from './helpers/tutorialReworkKit'
import { TourDriver } from './helpers/tourDriver'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS217_SHOTS'] ?? path.resolve('qa-shots/217')
const { root, userData } = tutorialRoot('bs-217-menus-', 'basics', 0)
prepareRealApp(userData)

const TITLE = `(document.querySelector('.bs-tutorial-card-title')?.textContent ?? '')`

// the picker, from inside a tour: a real press on the tour's row
async function chooseTour(a: RealApp, title: string): Promise<boolean> {
  await a.clickEl(`(b) => b.textContent === 'Choose a different tour'`, '.bs-tutorial-card button')
  if (!(await a.waitFor(`!!document.querySelector('.bs-tutorial-picker-overlay .bs-tutorial-flow-list')`, 5000))) return false
  const row = await a.js<{ x: number; y: number } | null>(`(() => { const b = [...document.querySelectorAll('.bs-tutorial-flow-list button')].find((e) => (e.textContent || '').includes(${JSON.stringify(title)})); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
  if (!row) return false
  await realClickAt(a, row.x, row.y)
  return a.waitFor(`!document.querySelector('.bs-tutorial-picker-overlay') && [...document.querySelectorAll('.bs-tutorial-card-kicker')].some((k) => (k.textContent || '').startsWith('Step 1 of'))`, 15000)
}

async function pass(a: RealApp, d: TourDriver, w: number, h: number): Promise<void> {
  const tag = `${w}x${h}`
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(w, h)
  check(!a.win.isMaximized() && (await a.js<number>('window.innerWidth')) === w, `${tag}: the window is ${w} x ${h}, not maximised`)

  // ----- TU-47: a showcase demo on a card-only step applies its checkpoint on each play -----
  await a.js(`window.__BS_TUTORIAL_TEST_DEMO = [{ do: 'pause', ms: 400 }, { do: 'apply', state: 'basicsCrop' }, { do: 'pause', ms: 1200 }]; window.__BS_TUTORIAL_TEST_LINKS = [{ tour: 'reviewing', text: 'Open the Reviewing tour' }]`)
  check(await chooseTour(a, 'The basics'), `${tag}: The basics starts again (with the test-only showcase demo and link)`)
  check(await a.waitFor(`${kicker(1, 7)} && ${TITLE} === 'Find your folder'`, 10000), `${tag}: The basics is at step 1 (card-only)`)
  const rises = await a.js<{ rises: number; seen: string }>(`new Promise((resolve) => {
    let last = -1, rises = 0, seen = ""; const t0 = Date.now()
    const look = async () => {
      const p = await window.api.tutorial.progress(); const n = p ? p.cropCount : -1
      if (last === 0 && n >= 1) rises++
      if (n !== last) seen += n + "@" + (Date.now() - t0) + " "; last = n
      if (rises >= 3 || Date.now() - t0 > 30000) return resolve({ rises, seen: seen + [...document.querySelectorAll(".bs-toast")].map((e) => e.textContent).join("|") })
      setTimeout(look, 80)
    }
    look()
  })`)
  check(rises.rises >= 3, `${tag}: each of the three plays prepares the step and applies the checkpoint (the crop count rose from 0 to 1 ${rises.rises} times: ${rises.seen})`)
  await a.js(`delete window.__BS_TUTORIAL_TEST_DEMO`)

  // ----- TU-41: a link on the card starts that tour -----
  const look = await a.js<{ font: number; color: string; accent: string; underline: boolean; x: number; y: number } | null>(`(() => {
    const l = document.querySelector('.bs-tutorial-tour-link[data-tour-link="reviewing"]'); if (!l) return null
    const s = getComputedStyle(l); const r = l.getBoundingClientRect()
    const probe = document.createElement('span'); probe.style.color = 'var(--bs-accent-text)'; document.body.appendChild(probe); const accent = getComputedStyle(probe).color; probe.remove()
    return { font: parseFloat(s.fontSize), color: s.color, accent, underline: s.textDecorationLine.includes('underline'), x: r.left + r.width / 2, y: r.top + r.height / 2 }
  })()`)
  check(!!look && look.font >= 12 && look.color === look.accent && look.underline, `${tag}: the link reads as a link (${JSON.stringify(look)})`)
  if (look) await realClickAt(a, look.x, look.y)
  check(await a.waitFor(`${kicker(1, 4)} && ${TITLE} === 'Save with a passport'`, 15000), `${tag}: a real press on the link starts Reviewing at step 1`)
  await a.js(`delete window.__BS_TUTORIAL_TEST_LINKS`)

  // ----- TU-45: Reviewing step 3's demo opens Finish ▾ (UI-only) -----
  check(await nextStep(a), `${tag}: reviewing: \`›\` to step 2`)
  check(await a.waitFor(kicker(2, 4), 15000), `${tag}: reviewing step 2`)
  await sleep(1500)
  check(await nextStep(a), `${tag}: reviewing: \`›\` to step 3`)
  check(await a.waitFor(`${kicker(3, 4)} && ${TITLE} === 'Make a review package'`, 15000), `${tag}: reviewing step 3 (Make a review package)`)
  const MENU = `document.querySelector('.bs-figure-grid-export-menu[data-demo-owned="true"]')`
  check(await a.waitFor(`!!${MENU} && !!${MENU}.querySelector('[data-tutorial="create-package"]')`, 25000), `${tag}: the demo opens \`Finish ▾\` and shows \`Create review package\``)
  check(await a.js<boolean>(`(() => { const m = ${MENU}; return !!m && getComputedStyle(m).pointerEvents === "none" })()`), `${tag}: the list the demo opened takes no press (UI-only)`)
  await sleep(500)
  await a.shot(path.join(SHOTS, `demo-finish-menu-mid-play-${tag}.png`))

  // ----- TU-46: the package window closes on the step change -----
  await d.pressCard() // stops the demo (its list closes)
  check(await a.waitFor(`!${MENU}`, 5000), `${tag}: stopping the demo closes the list it opened`)
  await sleep(500)
  await a.js(`window.__bsPkgSeen = false; window.__bsPkgWatch = setInterval(() => { if (document.getElementById('bs-review-done-title')) window.__bsPkgSeen = true }, 30)`)
  // the step's own input (as tourDriver's reviewing/package), with a package name of this size (a file already there would not be a new package)
  dialog.showSaveDialog = (async () => ({ canceled: false, filePath: path.join(d.sampleRoot, `Package ${tag}.blotreview`) })) as typeof dialog.showSaveDialog
  await d.clickSel('[data-tutorial="export-figure"] .bs-figure-grid-finish-arrow', 'Finish ▾')
  check(await a.waitFor(`!!document.querySelector('[data-tutorial="create-package"]')`, 5000), `${tag}: a real press on \`Finish ▾\` opens the list`)
  await sleep(300)
  await d.clickSel('[data-tutorial="create-package"]', 'Create review package')
  check(await a.waitFor(`window.__bsPkgSeen === true`, 15000), `${tag}: the real package shows \`Review package created\``)
  const moved = await a.waitFor(`${kicker(4, 4)} && !document.getElementById("bs-review-done-title")`, 10000)
  const state = await a.js<string>(`(document.querySelector(".bs-tutorial-card-kicker")?.textContent ?? "") + " / window " + !!document.getElementById("bs-review-done-title") + " / " + (document.querySelector(".bs-tutorial-hint")?.textContent ?? "")`)
  check(moved, `${tag}: the step moves on and \`Review package created\` is closed (${state})`)
  await a.js(`clearInterval(window.__bsPkgWatch)`)
  await sleep(500)
  await a.shot(path.join(SHOTS, `package-window-closed-${tag}.png`))

  // ----- TU-45: Files and folders' last step: the crop card's right-click demo (Prompt 219, TU-50: the tour has thirteen steps; the crop card is the last) -----
  check(await chooseTour(a, 'Files and folders'), `${tag}: the picker starts Files and folders`)
  for (let i = 0; i < 12; i++) {
    check(await nextStep(a), `${tag}: files: \`›\` to step ${i + 2}`)
    await a.waitFor(kicker(i + 2, 13), 10000)
    await sleep(400)
  }
  check(await a.waitFor(`${kicker(13, 13)} && ${TITLE} === 'From a crop to its blot'`, 10000), `${tag}: files step 13 (From a crop to its blot)`)
  const CTX = `document.querySelector('.bs-context-menu[data-demo-owned="true"]')`
  check(await a.waitFor(`!!${CTX} && (${CTX}.textContent || '').includes('Go to source')`, 25000), `${tag}: the demo's right-click opens the card's menu with \`Go to source\``)
  check(await a.js<boolean>(`(() => { const m = ${CTX}; return !!m && getComputedStyle(m).pointerEvents === "none" })()`), `${tag}: the menu the demo opened takes no press (UI-only)`)
  await sleep(400)
  await a.shot(path.join(SHOTS, `demo-right-click-menu-mid-play-${tag}.png`))
  await d.pressCard()
  check(await a.waitFor(`!${CTX}`, 5000), `${tag}: stopping the demo closes its menu`)
}

async function main(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    log.push(`  FAIL ${problem}`)
    failures++
  } else {
    try {
      const a = await launchRealApp(root)
      const d = new TourDriver(a, (ok, label) => check(ok === true, label), { userData, shots: null, tag: 'menus-217' })
      check(await a.waitFor(kicker(1, 7), 25000), 'The basics opens at step 1')
      fs.mkdirSync(SHOTS, { recursive: true })
      await pass(a, d, 1280, 800)
      await pass(a, d, 1100, 750)
    } catch (error) {
      log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
      failures++
    }
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-tutorial-menus-217: all checks passed' : `verify-visual-tutorial-menus-217: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
