// Prompt 224 (spec Rev 302 TU-53..TU-62, TU-68; TP-6) - tutorial engine round 4 in the REAL built app (fixture library and sample in a temp folder):
//   - TU-53: from a fixture library, a real press on a tour row of the picker opens the sample IN THE SAME process and window (the first card within 4 s; the time is
//     printed); switching tour and Exit keep the window: getBounds() and isMaximized() are unchanged after each, at a non-maximised 1100 x 750 window placed off-centre
//     and at a maximised window; Exit returns to the fixture library;
//   - then at 1280 x 800 and at a non-maximised 1100 x 750 (TP-6), on the sample:
//     TU-58 a card-only step has ONE primary button, a blue `Next` (the accent), and a real press on it moves on; TU-54 its first card says `Use ← → ...`; TU-55 the
//     step text is 20 px and the title 24 px (1.5 x the old 13 / 15 px), the card at most 420 px wide; TU-68 a real press on a file of the Import strip on that step is
//     refused (`Nothing to press here: use Next`, orange border, nothing selected); TU-59 the demo starts about 500 ms after the step's control is found and the next
//     step about 600 ms after `Done ✓`; TU-56 The basics import shows two numbered circles (1 full, 2 dimmer; after the first press 2 is the full one); TU-60 a real press
//     during the first demo play is held back (`Watch first`, no orange border, nothing selected, the play goes on) and one after it works; TU-54 ← and → move steps and are
//     ignored with the focus in a text field; TU-61 confetti on the finished card (present, never over the card, gone after 1.2 s; none with reduced motion, a pulse
//     instead); TU-62 the `‹ ›` chevrons are alike and centred within 1 px on `Step x of y`, the row centred in the card; TU-57 Quantification step 1 names
//     `Sample blot A (actin)`: the image gets a ring and is not shaded.
// Pictures in qa-shots/224 (BS224_SHOTS overrides). Needs `npm run build` first.
//   npm run verify -- --lane 224 --only visual-tutorial-224 --timeout 300
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildProblem, launchRealApp, parseColour, prepareRealApp, type RealApp } from './helpers/realApp'
import { buildFixture } from './helpers/qaFixture'
import { CURSOR, kicker, realClickAt, realKey, sleep } from './helpers/tutorialReworkKit'
import { TUTORIAL_ARROW_KEYS_LINE, TUTORIAL_HINT_CARD, TUTORIAL_IMPORT_FILE, TUTORIAL_NEXT, TUTORIAL_WATCH_FIRST } from '../src/shared/tutorialSteps'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
function note(text: string): void {
  log.push(`  note ${text}`)
}
const SHOTS = process.env['BS224_SHOTS'] ?? path.resolve('qa-shots/224')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-224-'))
const userData = path.join(root, 'ud-normal')
prepareRealApp(userData)

const CARD = '.bs-tutorial-card'
const KICKER = `(document.querySelector('.bs-tutorial-card-kicker')?.textContent ?? '')`
const FILE_ROW = `.bs-filenav-entry-name[title="${TUTORIAL_IMPORT_FILE}"]`
interface Box {
  l: number
  t: number
  r: number
  b: number
}
const boxOf = (a: RealApp, sel: string): Promise<Box | null> =>
  a.js<Box | null>(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom } })()`)
const centre = (b: Box): { x: number; y: number } => ({ x: (b.l + b.r) / 2, y: (b.t + b.b) / 2 })
const windowState = (a: RealApp): string => JSON.stringify({ bounds: a.win.getBounds(), max: a.win.isMaximized() })
async function cardShot(a: RealApp, name: string): Promise<void> {
  const c = await boxOf(a, CARD)
  if (c) await a.shot(path.join(SHOTS, name), { x: Math.max(0, Math.round(c.l - 12)), y: Math.max(0, Math.round(c.t - 12)), width: Math.round(c.r - c.l + 24), height: Math.round(c.b - c.t + 24) })
}
async function pressSel(a: RealApp, sel: string): Promise<boolean> {
  const b = await boxOf(a, sel)
  if (!b) return false
  const p = centre(b)
  await realClickAt(a, p.x, p.y)
  return true
}
const pressCardTitle = (a: RealApp): Promise<boolean> => pressSel(a, '.bs-tutorial-card-title')

// the picker (title bar `Tutorial`, or the card's `Choose a different tour`) and a real press on a tour row; returns ms from the press to that tour's first card
async function startTourFromPicker(a: RealApp, title: string, steps: number, fromCard: boolean): Promise<number> {
  const opened = fromCard
    ? await a.clickEl(`(b) => b.textContent === 'Choose a different tour'`, 'button')
    : await a.clickEl(`(b) => b.getAttribute('title') === 'A guided tour on a sample library of made-up blots'`, 'button')
  if (!opened) return -2 // Prompt 247: -2 no picker button, -3 no tour row, -1 no first card within 20 s
  // Prompt 247 (R-3): under full-suite load the picker's list was read before it had rendered (no row: -1 ms, then a page error on the missing card); wait for the row first
  const rowThere = `[...document.querySelectorAll('.bs-tutorial-flow-list button')].some((x) => x.querySelector('strong')?.textContent === ${JSON.stringify(title)})`
  if (!(await a.waitFor(rowThere, 10000))) return -3
  const row = await a.js<{ x: number; y: number } | null>(
    `(() => { const b = [...document.querySelectorAll('.bs-tutorial-flow-list button')].find((x) => x.querySelector('strong')?.textContent === ${JSON.stringify(title)}); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`
  )
  if (!row) return -1
  const t0 = Date.now()
  await realClickAt(a, row.x, row.y)
  while (Date.now() - t0 < 20000) {
    if (await a.js<boolean>(`${KICKER} === 'Step 1 of ${steps}' && (document.querySelector('.bs-tutorial-card-title')?.textContent ?? '') !== ''`).catch(() => false)) return Date.now() - t0
    await sleep(40)
  }
  return -1
}

// ----- TU-53: open at once, keep the window -----
async function windowKept(a: RealApp, mode: 'offcentre' | 'maximised', fixtureLibrary: string): Promise<void> {
  if (mode === 'maximised') {
    a.win.maximize()
    await sleep(800)
  } else {
    if (a.win.isMaximized()) a.win.unmaximize()
    a.win.setContentSize(1100, 750)
    a.win.setPosition(60, 40)
    await sleep(600)
  }
  const before = windowState(a)
  check(mode === 'maximised' ? a.win.isMaximized() : !a.win.isMaximized(), `TU-53 ${mode}: the window is ${mode === 'maximised' ? 'maximised' : 'not maximised, at (60, 40)'} (${before})`)
  const startMs = await startTourFromPicker(a, 'The basics', 7, false)
  check(startMs >= 0 && startMs <= 4000, `TU-53 ${mode}: a tour row opens The basics in this window; first card after ${startMs} ms (target 2 s, fail above 4 s)`)
  note(`TU-53 ${mode}: Start -> first card ${startMs} ms`)
  const s = await a.js<{ currentPath: string | null; tutorial: unknown } | null>('window.api.library.getStatus()').catch(() => null)
  check(!!s?.tutorial && (s.currentPath ?? '').toLowerCase().startsWith(path.join(userData, 'tutorial').toLowerCase()), `TU-53 ${mode}: the sample library is open (${s?.currentPath})`)
  check(windowState(a) === before, `TU-53 ${mode}: starting keeps the window (${before} -> ${windowState(a)})`)
  const switchMs = await startTourFromPicker(a, 'Drawing regions', 6, true)
  check(switchMs >= 0, `TU-53 ${mode}: switching to Drawing regions from the card (${switchMs} ms)`)
  check(windowState(a) === before, `TU-53 ${mode}: switching tour keeps the window (${windowState(a)})`)
  const t0 = Date.now()
  await a.clickEl(`(b) => b.textContent === 'Exit tutorial'`, 'button')
  let back = false
  while (Date.now() - t0 < 20000) {
    const st = await a.js<{ currentPath: string | null; tutorial: unknown } | null>('window.api.library.getStatus()').catch(() => null)
    if (st && !st.tutorial && st.currentPath === fixtureLibrary && (await a.js<boolean>(`!document.querySelector('${CARD}') && !!document.querySelector('[data-tutorial="import-strip"], .bs-app-shell, #root > *')`).catch(() => false))) {
      back = true
      break
    }
    await sleep(50)
  }
  check(back, `TU-53 ${mode}: Exit returns to the fixture library in this window (${Date.now() - t0} ms)`)
  note(`TU-53 ${mode}: Exit -> own library ${Date.now() - t0} ms`)
  await sleep(500)
  check(windowState(a) === before, `TU-53 ${mode}: Exit keeps the window (${windowState(a)})`)
}

// the page-side recorder of the step's timings: when the ring is found, when the demo cursor shows, when `Done ✓` shows, when the kicker changes
async function installTimes(a: RealApp): Promise<void> {
  await a.js(`(() => {
    const w = window; if (w.__bs224) clearInterval(w.__bs224.timer)
    const rec = { ring: null, cursor: null, done: null, kickers: [], last: '' }
    rec.timer = setInterval(() => {
      const now = performance.now(); const k = document.querySelector('.bs-tutorial-card-kicker')?.textContent ?? ''
      if (k !== rec.last) { rec.last = k; rec.kickers.push({ k, at: now }); rec.ring = null; rec.cursor = null }
      if (rec.ring === null && document.querySelector('.bs-tutorial-ring')) rec.ring = now
      if (rec.cursor === null && document.querySelector('[data-testid="tutorial-demo-cursor"]')) rec.cursor = now
      if (rec.done === null && document.querySelector('.bs-tutorial-done')) rec.done = now
    }, 10)
    w.__bs224 = rec
  })()`)
}

async function cardPass(a: RealApp, w: number, h: number): Promise<void> {
  const tag = `${w}x${h}`
  if (a.win.isMaximized()) a.win.unmaximize()
  await sleep(400)
  await a.size(w, h)
  check(!a.win.isMaximized() && (await a.js<number>('window.innerWidth')) === w && (await a.js<number>('window.innerHeight')) === h, `${tag}: the window is ${w} x ${h}, not maximised`)
  const ms = await startTourFromPicker(a, 'The basics', 7, false)
  check(ms >= 0 && ms <= 4000, `${tag}: TU-53: The basics opens at step 1 in ${ms} ms`)
  note(`${tag}: Start -> first card ${ms} ms`)
  await a.waitFor(`!!document.querySelector('.bs-tutorial-ring')`, 15000)
  await sleep(800)

  // ----- step 1 (card-only): Next, keys line, text sizes, TU-68 refusal -----
  const card1 = await a.js<{ next: number; primaries: number; bg: string; accent: string; keys: string; text: number; title: number; width: number }>(`(() => {
    const card = document.querySelector('${CARD}'); const next = card.querySelectorAll('[data-testid="tutorial-next"]')
    const primaries = [...card.querySelectorAll('button')].filter((b) => b.classList.contains('bs-tutorial-btn--primary')).length
    const probe = document.createElement('span'); probe.style.color = 'var(--bs-accent)'; document.body.appendChild(probe); const accent = getComputedStyle(probe).color; probe.remove()
    return { next: next.length, primaries, bg: next[0] ? getComputedStyle(next[0]).backgroundColor : '', accent, keys: card.querySelector('[data-testid="tutorial-keys-line"]')?.textContent ?? '',
      text: parseFloat(getComputedStyle(card.querySelector('.bs-tutorial-card-text')).fontSize), title: parseFloat(getComputedStyle(card.querySelector('.bs-tutorial-card-title')).fontSize), width: card.getBoundingClientRect().width }
  })()`)
  check(card1.next === 1 && card1.primaries === 1, `${tag}: TU-58: the card-only step has one \`${TUTORIAL_NEXT}\` and it is the card's one primary button (${card1.next} / ${card1.primaries})`)
  const bg = parseColour(card1.bg)
  const ac = parseColour(card1.accent)
  check(Math.abs(bg[0] - ac[0]) + Math.abs(bg[1] - ac[1]) + Math.abs(bg[2] - ac[2]) < 6, `${tag}: TU-58: \`Next\` is drawn in the accent blue (${card1.bg} vs ${card1.accent})`)
  check(card1.keys === TUTORIAL_ARROW_KEYS_LINE, `${tag}: TU-54: the first card says \`${TUTORIAL_ARROW_KEYS_LINE}\` (${card1.keys})`)
  check(card1.text >= 19.5 && card1.title >= 22.5, `${tag}: TU-55: the step text is ${card1.text} px and the title ${card1.title} px (at least 1.5 x 13 and 15)`)
  check(card1.width <= 420.5, `${tag}: TU-55: the card is at most 420 px wide (${card1.width})`)
  await cardShot(a, `next-card-only-${tag}.png`)
  // TU-62: the step row
  const row = await a.js<{ l: Box; r: Box; text: Box; card: Box; rowBox: Box } | null>(`(() => {
    const nav = document.querySelector('[data-testid="tutorial-nav-row"]'); const ch = nav.querySelectorAll('.bs-tutorial-nav-chevron'); const k = nav.querySelector('.bs-tutorial-card-kicker')
    if (ch.length !== 2 || !k) return null
    const box = (b) => ({ l: b.left, t: b.top, r: b.right, b: b.bottom }); const range = document.createRange(); range.selectNodeContents(k)
    return { l: box(ch[0].getBoundingClientRect()), r: box(ch[1].getBoundingClientRect()), text: box(range.getBoundingClientRect()), card: box(document.querySelector('${CARD}').getBoundingClientRect()), rowBox: box(k.getBoundingClientRect()) }
  })()`)
  if (row) {
    const mid = (b: Box): number => (b.t + b.b) / 2
    check(Math.abs(mid(row.l) - mid(row.text)) <= 1 && Math.abs(mid(row.r) - mid(row.text)) <= 1, `${tag}: TU-62: ‹ and › are centred on \`Step x of y\` within 1 px (${mid(row.l).toFixed(1)}, ${mid(row.r).toFixed(1)} vs ${mid(row.text).toFixed(1)})`)
    check(Math.abs(row.l.b - row.l.t - (row.r.b - row.r.t)) < 0.5 && Math.abs(row.l.r - row.l.l - (row.r.r - row.r.l)) < 0.5, `${tag}: TU-62: ‹ and › are the same size`)
    const groupMid = (row.l.l + row.r.r) / 2
    check(Math.abs(groupMid - (row.card.l + row.card.r) / 2) <= 2, `${tag}: TU-62: \`‹ Step x of y ›\` is centred in the card (${groupMid.toFixed(1)} vs ${((row.card.l + row.card.r) / 2).toFixed(1)})`)
    await a.shot(path.join(SHOTS, `step-row-${tag}.png`), { x: Math.round(row.card.l), y: Math.round(row.rowBox.t - 10), width: Math.round(row.card.r - row.card.l), height: Math.round(row.rowBox.b - row.rowBox.t + 20) })
  } else check(false, `${tag}: TU-62: the step row has two chevrons and the counter`)
  // TU-68: a press on a file in the Import strip on the card-only step is refused
  const fileBox = await boxOf(a, `[data-tutorial="import-strip"] .bs-filenav-entry-name`)
  if (fileBox) {
    const selBefore = await a.js<number>(`document.querySelectorAll('.bs-filenav-entry--selected').length`)
    await realClickAt(a, centre(fileBox).x, centre(fileBox).y)
    const after = await a.js<{ hint: string; wrong: string | null; sel: number; k: string }>(`({ hint: document.querySelector('[data-testid="tutorial-hint"]')?.textContent ?? '', wrong: document.querySelector('${CARD}')?.getAttribute('data-wrong') ?? null, sel: document.querySelectorAll('.bs-filenav-entry--selected').length, k: ${KICKER} })`)
    check(after.hint === TUTORIAL_HINT_CARD && after.wrong === 'true' && after.sel === selBefore && after.k === 'Step 1 of 7', `${tag}: TU-68: a press on a file on the card-only step is refused (${JSON.stringify(after)})`)
  } else check(false, `${tag}: the Import strip lists files on step 1`)

  // ----- Next -> step 2; TU-59 demo delay; TU-56 numbers; TU-60 watch first -----
  await installTimes(a)
  await a.js('window.__BS_TUTORIAL_DEMO_CLOCK = 400') // the first play holds its frame (inside play 1) until the clock is let go
  check(await pressSel(a, '[data-testid="tutorial-next"]'), `${tag}: a real press on \`Next\``)
  check(await a.waitFor(kicker(2, 7), 5000), `${tag}: TU-58: \`Next\` moves to step 2`)
  check(await a.js<boolean>(`!document.querySelector('[data-testid="tutorial-keys-line"]') && !document.querySelector('[data-testid="tutorial-next"]')`), `${tag}: step 2 (an action step) has no keys line and no \`Next\``)
  check(await a.waitFor(`${CURSOR} !== null`, 15000), `${tag}: the import demo starts`)
  const t = await a.js<{ ring: number | null; cursor: number | null }>(`({ ring: window.__bs224.ring, cursor: window.__bs224.cursor })`)
  const delay = t.ring !== null && t.cursor !== null ? Math.round(t.cursor - t.ring) : -1
  check(delay >= 400 && delay <= 900, `${tag}: TU-59: the demo starts ${delay} ms after its control is found (500 ms)`)
  const marks = await a.js<Array<{ n: string | null; later: boolean }>>(`[...document.querySelectorAll('.bs-tutorial-press-mark')].map((m) => ({ n: m.getAttribute('data-mark-n'), later: m.classList.contains('bs-tutorial-press-mark--later') }))`)
  check(marks.length === 2 && marks[0].n === '1' && marks[1].n === '2' && !marks[0].later && marks[1].later, `${tag}: TU-56: two numbered circles, 1 full and 2 dimmer (${JSON.stringify(marks)})`)
  const numbers = await a.js<string[]>(`[...document.querySelectorAll('.bs-tutorial-press-number')].map((e) => e.textContent)`)
  check(numbers.join(',') === '1,2', `${tag}: TU-56: the numbers 1 and 2 are drawn in the marks (${numbers.join(',')})`)
  await a.shot(path.join(SHOTS, `numbered-circles-${tag}.png`))
  // a press during the first play: held back
  const rowBox = await boxOf(a, FILE_ROW)
  const play = await a.js<string | null>(`${CURSOR}?.getAttribute('data-demo-play') ?? null`)
  check(rowBox !== null && play === '1', `${tag}: the first play is on (play ${play})`)
  if (rowBox) {
    await realClickAt(a, centre(rowBox).x, centre(rowBox).y)
    const held = await a.js<{ watch: string; wrong: string | null; sel: boolean; cursor: boolean }>(`({ watch: document.querySelector('[data-testid="tutorial-watch"]')?.textContent ?? '', wrong: document.querySelector('${CARD}')?.getAttribute('data-wrong') ?? null,
      sel: !!document.querySelector('.bs-filenav-entry--selected ${FILE_ROW}') || [...document.querySelectorAll('.bs-filenav-entry--selected')].some((e) => e.textContent.includes(${JSON.stringify(TUTORIAL_IMPORT_FILE)})), cursor: ${CURSOR} !== null && getComputedStyle(${CURSOR}).opacity !== '0' })`)
    check(held.watch === TUTORIAL_WATCH_FIRST && held.wrong === null && !held.sel && held.cursor, `${tag}: TU-60: a press during the first play is held back (\`Watch first\`, no orange border, nothing selected, the play goes on: ${JSON.stringify(held)})`)
    await cardShot(a, `watch-first-${tag}.png`)
    await a.js('delete window.__BS_TUTORIAL_DEMO_CLOCK')
    check(await a.waitFor(`(${CURSOR}?.getAttribute('data-demo-play') ?? '1') !== '1' || !document.querySelector('[data-testid="tutorial-watch"]')`, 15000), `${tag}: TU-60: the first play ends (\`Watch first\` goes)`)
    await a.waitFor(`(${CURSOR}?.getAttribute('data-demo-play') ?? '2') !== '1'`, 8000)
    await realClickAt(a, centre(rowBox).x, centre(rowBox).y)
    const works = await a.js<{ sel: boolean; marks: Array<{ n: string | null; later: boolean }> }>(`({ sel: [...document.querySelectorAll('.bs-filenav-entry--selected')].some((e) => e.textContent.includes(${JSON.stringify(TUTORIAL_IMPORT_FILE)})),
      marks: [...document.querySelectorAll('.bs-tutorial-press-mark')].map((m) => ({ n: m.getAttribute('data-mark-n'), later: m.classList.contains('bs-tutorial-press-mark--later') })) })`)
    check(works.sel, `${tag}: TU-60: a press after the first play works (the file is selected)`)
    check(await a.waitFor(`${CURSOR} === null || getComputedStyle(${CURSOR}).opacity === '0'`, 2000), `${tag}: TU-60: that press stops the remaining plays`)
    check(works.marks.length === 2 && works.marks[0].later && !works.marks[1].later, `${tag}: TU-56: after press 1, circle 2 is the full one (${JSON.stringify(works.marks)})`)
  }
  // `Import`: done, then the next step 600 ms after `Done ✓`
  await installTimes(a)
  check(await pressSel(a, '.bs-import-strip-footer .bs-filenav-btn--primary'), `${tag}: a real press on \`Import\``)
  check(await a.waitFor(kicker(3, 7), 15000), `${tag}: the import step is done and step 3 starts`)
  // Prompt 247 (R-3): the page-side recorder samples every 10 ms; read right after the card changed, it had not yet logged step 3 (-1 ms). Wait until it has (state)
  await a.waitFor(`window.__bs224.kickers.some((x) => x.k === 'Step 3 of 7')`, 3000)
  const d = await a.js<{ done: number | null; kickers: Array<{ k: string; at: number }> }>(`({ done: window.__bs224.done, kickers: window.__bs224.kickers })`)
  const k3 = d.kickers.find((x) => x.k === 'Step 3 of 7')
  const hold = d.done !== null && k3 ? Math.round(k3.at - d.done) : -1
  check(hold >= 500 && hold <= 800, `${tag}: TU-59: the next step starts ${hold} ms after \`Done ✓\` (600 ms; done at ${d.done === null ? 'never seen' : Math.round(d.done)}, kickers ${JSON.stringify(d.kickers.map((x) => [x.k, Math.round(x.at)]))})`)

  // ----- TU-54: arrow keys -----
  await a.js('document.activeElement && document.activeElement.blur && document.activeElement.blur()')
  realKey(a, 'Left')
  check(await a.waitFor(kicker(2, 7), 3000), `${tag}: TU-54: ← moves to the previous step`)
  realKey(a, 'Right')
  check(await a.waitFor(kicker(3, 7), 3000), `${tag}: TU-54: → moves to the next step`)
  realKey(a, 'Right')
  check(await a.waitFor(kicker(4, 7), 3000), `${tag}: TU-54: → again (step 4, the entry name)`)
  const ENTRY = 'input[data-tutorial="entry-name"], [data-tutorial="entry-name"] input'
  await a.waitFor(`!!document.querySelector('${ENTRY}')`, 10000)
  await a.waitFor(`${CURSOR} !== null`, 10000)
  await pressCardTitle(a) // stops the first play (a press on the card is never held back)
  await sleep(300)
  check(await pressSel(a, ENTRY), `${tag}: a real press in the entry name field`)
  const focused = await a.js<boolean>(`document.activeElement?.matches('${ENTRY}') ?? false`)
  check(focused, `${tag}: the entry name field has the focus`)
  realKey(a, 'Left')
  await sleep(400)
  check(await a.js<boolean>(kicker(4, 7)), `${tag}: TU-54: ← in a text field moves the caret, not the step (still step 4)`)
  await a.js('document.activeElement && document.activeElement.blur && document.activeElement.blur()')

  // ----- TU-57: what the text names is pointed at and unshaded (Quantification step 1: `Sample blot A (actin)`, the image) -----
  const qms = await startTourFromPicker(a, 'Quantification', 8, true)
  check(qms >= 0, `${tag}: Quantification starts from the card (${qms} ms)`)
  await a.waitFor(`!!document.querySelector('.bs-tutorial-ring') && !!document.querySelector('[data-tutorial="image-canvas"]')`, 15000)
  check(await a.waitFor(`!!document.querySelector('[data-testid="tutorial-show-ring"]')`, 8000), `${tag}: TU-57: the image the text names gets a ring of its own`)
  await sleep(500)
  const shown = await a.js<{ ring: Box | null; canvas: Box | null; hole: boolean }>(`(() => {
    const box = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom } }
    const canvas = [...document.querySelectorAll('[data-tutorial="image-canvas"]')].find((e) => e.getBoundingClientRect().width > 0) ?? null; const cb = box(canvas)
    const cx = cb ? (cb.l + cb.r) / 2 : -1; const cy = cb ? (cb.t + cb.b) / 2 : -1
    const hole = [...document.querySelectorAll('#bs-tutorial-dim-mask rect[fill="black"]')].some((r) => { const x = +r.getAttribute('x'), y = +r.getAttribute('y'), w = +r.getAttribute('width'), h = +r.getAttribute('height'); return cx >= x && cx <= x + w && cy >= y && cy <= y + h })
    return { ring: box(document.querySelector('[data-testid="tutorial-show-ring"]')), canvas: cb, hole }
  })()`)
  const ringHolds = !!shown.ring && !!shown.canvas && shown.ring.l <= shown.canvas.l + 1 && shown.ring.t <= shown.canvas.t + 1 && shown.ring.r >= shown.canvas.r - 1 && shown.ring.b >= shown.canvas.b - 1
  check(ringHolds && shown.hole, `${tag}: TU-57: the ring goes round the image and the image is not shaded (${JSON.stringify(shown)})`)
  await a.shot(path.join(SHOTS, `named-image-unshaded-${tag}.png`))
  await cardShot(a, `card-after-${tag}.png`)
  // back to The basics, on to its last step
  check((await startTourFromPicker(a, 'The basics', 7, true)) >= 0, `${tag}: back to The basics`)
  for (let i = 0; i < 6; i++) {
    await sleep(350)
    await a.js('document.activeElement && document.activeElement.blur && document.activeElement.blur()')
    realKey(a, 'Right')
  }
  check(await a.waitFor(kicker(7, 7), 5000), `${tag}: → six times reaches step 7`)
  // ----- TU-61: confetti at the tour's end -----
  // (a step whose preparation puts the caret in its field - the label step - takes the keys as text: the focus is moved off the field first, as a user would click away)
  await sleep(350)
  realKey(a, 'Right')
  check(await a.waitFor(`(document.querySelector('.bs-tutorial-card-title')?.textContent ?? '').startsWith('You finished')`, 5000), `${tag}: → past the last step shows the finished card`)
  check(await a.waitFor(`!!document.querySelector('[data-testid="tutorial-confetti"]')`, 1000), `${tag}: TU-61: a confetti burst on the finished card`)
  await sleep(350)
  const burst = await a.js<{ pieces: number; card: Box; over: number; events: string } | null>(`(() => {
    const c = document.querySelector('[data-testid="tutorial-confetti"]'); if (!c) return null; const card = document.querySelector('${CARD}').getBoundingClientRect(); const box = c.getBoundingClientRect()
    let over = 0; for (const p of c.querySelectorAll('.bs-tutorial-confetti-piece')) { const b = p.getBoundingClientRect(); const top = Math.max(b.top, box.top); const bottom = Math.min(b.bottom, box.bottom); if (bottom > top && bottom > card.top + 0.5) over++ }
    return { pieces: c.querySelectorAll('.bs-tutorial-confetti-piece').length, card: { l: card.left, t: card.top, r: card.right, b: card.bottom }, over, events: getComputedStyle(c).pointerEvents }
  })()`)
  check(!!burst && burst.pieces >= 50 && burst.pieces <= 70 && burst.over === 0 && burst.events === 'none', `${tag}: TU-61: about 60 pieces, none drawn over the card, no pointer (${JSON.stringify(burst && { pieces: burst.pieces, over: burst.over, events: burst.events })})`)
  const c = await boxOf(a, CARD)
  if (c) await a.shot(path.join(SHOTS, `confetti-mid-burst-${tag}.png`), { x: Math.max(0, Math.round(c.l - 40)), y: Math.max(0, Math.round(c.t - 260)), width: Math.round(Math.min(w - Math.max(0, c.l - 40), c.r - c.l + 80)), height: Math.round(c.b - Math.max(0, c.t - 260) + 8) })
  check(await a.waitFor(`!document.querySelector('[data-testid="tutorial-confetti"]')`, 2500), `${tag}: TU-61: the burst is gone after about 1.2 s`)
  // reduced motion: no confetti, a pulse
  await a.win.webContents.debugger.attach('1.3')
  await a.win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
  realKey(a, 'Left')
  check(await a.waitFor(kicker(7, 7), 3000), `${tag}: ← goes back to the last step`)
  realKey(a, 'Right')
  await a.waitFor(`(document.querySelector('.bs-tutorial-card-title')?.textContent ?? '').startsWith('You finished')`, 3000)
  await sleep(200)
  const reduced = await a.js<{ confetti: boolean; pulse: boolean }>(`({ confetti: !!document.querySelector('[data-testid="tutorial-confetti"]'), pulse: document.querySelector('${CARD}').classList.contains('bs-tutorial-card--pulse') })`)
  check(!reduced.confetti && reduced.pulse, `${tag}: TU-61: with reduced motion no confetti, a pulse of the card instead (${JSON.stringify(reduced)})`)
  await a.win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [] })
  a.win.webContents.debugger.detach()

  // the finished card's `Choose a different tour` starts another tour whose first step opens its picture (Import and Label)
  const fms = await startTourFromPicker(a, 'Quantification', 8, true)
  check(fms >= 0 && (await a.waitFor(`!!document.querySelector('.bs-tutorial-ring')`, 15000)), `${tag}: from the finished card, Quantification starts and its step 1 control is found (${fms} ms)`)
  await cardShot(a, `card-after-${tag}.png`)
}

async function main(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    log.push(`  FAIL ${problem}`)
    failures++
  } else {
    try {
      const fx = await buildFixture(root)
      const a = await launchRealApp(root)
      fs.mkdirSync(SHOTS, { recursive: true })
      const fixtureLibrary = (await a.libraryPath()) ?? ''
      note(`fixture library ${fixtureLibrary} (${fx ? 'built' : ''})`)
      await windowKept(a, 'offcentre', fixtureLibrary)
      await windowKept(a, 'maximised', fixtureLibrary)
      await cardPass(a, 1280, 800)
      await a.clickEl(`(b) => b.textContent === 'Exit tutorial'`, 'button')
      await a.waitFor(`!document.querySelector('${CARD}')`, 15000)
      // Prompt 247 (R-3): Exit switches back to the fixture library; under load the switch was still going on after a fixed 1.5 s, and the picker press of the
      // 1100 x 750 pass was lost (`opens at step 1 in -1 ms`). Wait for the state Exit leads to (the fixture library open, no tutorial), as windowKept does
      let home = false
      for (const t0 = Date.now(); !home && Date.now() - t0 < 20000; await sleep(100)) {
        const st = await a.js<{ currentPath: string | null; tutorial: unknown } | null>('window.api.library.getStatus()').catch(() => null)
        home = !!st && !st.tutorial && st.currentPath === fixtureLibrary
      }
      check(home, 'Exit returns to the fixture library before the 1100 x 750 pass')
      await a.waitFor(`!!document.querySelector('button[title="A guided tour on a sample library of made-up blots"]')?.offsetParent`, 10000)
      await sleep(1500)
      await cardPass(a, 1100, 750)
    } catch (error) {
      log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
      failures++
    }
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-tutorial-224: all checks passed' : `verify-visual-tutorial-224: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
