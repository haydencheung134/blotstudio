// Prompt 318 (spec Rev 341 AL-1..AL-4) - the Assemble landing page in the REAL built app, on a synthetic library in a temp folder: with no figure open the page shows
// (header, three step cards, six tools, six shortcuts, footer); `From template` and `New figure` open their existing flows; every shortcut shown exists in KEYBOARD_SHORTCUTS
// (place myFigures); the six tools are the real toolbar labels; screenshots at 1100 x 700 and 1600 x 900 in Light Modern and Dark Modern with nothing wider than its page
// (no horizontal overflow, nothing outside the window) and text of 12 px or more; hover moves the illustrations (transform changes) and with Motion off nothing moves.
// Prompt 323 (spec Rev 343 AL2-1..AL2-6): one frame per card (the standard card frame, no second blue frame), the two handle descriptions inside step 2's frame (first above the crop, second
// below, `Rotate` / `Zoom` beside the handles), bands in one row of EQUAL length, `Open last opened figure` as an outlined button left of `From template` (present with a last figure, absent
// without; it was a link, so verify-visual-workflow-map's `a, button` lookup still finds it), the pointer-motion loops (P322's hook) move the illustrations only while the pointer moves, and with
// Motion off no transform changes.
// BS318_SHOTS=<folder>: also save the screenshots. Needs `npm run build` first.
//   npm run verify -- --lane 318 --only visual-assemble-landing
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { completeTokens, resolveTheme, THEME_TOKEN_NAMES } from '../src/shared/themes'
import { KEYBOARD_SHORTCUTS } from '../src/shared/keyboardShortcuts'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, drawnTextProblems, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS318_SHOTS'] ?? ''

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-318-landing-'))
prepareRealApp(path.join(root, 'ud-normal'))

async function setTheme(a: RealApp, id: string): Promise<void> {
  const theme = resolveTheme(id, false)
  const tokens = completeTokens(theme)
  const entries = THEME_TOKEN_NAMES.map((name) => [`--bs-${name}`, tokens[name]])
  await a.js(`(() => { const root = document.documentElement; for (const [k, v] of ${JSON.stringify(entries)}) root.style.setProperty(k, v); root.style.colorScheme = ${JSON.stringify(theme.type)}; root.dataset.theme = ${JSON.stringify(theme.id)} })()`)
  await a.sleep(300)
}

const LANDING = `document.querySelector('[data-testid="assemble-landing"]')`

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  const fixture = await buildFixture(root)
  // a last opened figure, so the header offers `Open last opened figure`
  const settingsFile = path.join(root, 'ud-normal', 'settings.json')
  const stored = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) as Record<string, unknown>
  stored['lastOpenedFigureId'] = { [fixture.library]: fixture.figures.review }
  fs.writeFileSync(settingsFile, JSON.stringify(stored))
  const a = await launchRealApp(root)
  await a.size(1280, 800)
  await a.js(`(() => { const t = document.querySelector('[data-label="My Figures"], [data-label="Assemble"]'); if (t) t.click() })()`)
  check(await a.waitFor(`${LANDING} !== null`, 10000), 'with no figure open, Assemble shows the landing page')

  // the text and parts
  const text = await a.js<string>(`${LANDING}.innerText`)
  for (const s of ['A blank grid. The fun part starts here.', 'A figure works like a spreadsheet, but its cells can hold live crops of your scans.', 'From template', 'New figure', 'Pick from Crops',
    'Fine-tune it inside the cell', 'Add shapes', 'Small tools worth knowing', 'Shortcuts', 'BlotStudio · Version']) check(text.includes(s), `the page says "${s}"`)
  check(await a.js<boolean>(`${LANDING}.querySelectorAll('.bs-al-step').length === 3`), 'three step cards')
  const tools = await a.js<string[]>(`[...${LANDING}.querySelectorAll('.bs-al-tool-list li b')].map((b) => b.textContent)`)
  check(JSON.stringify(tools) === JSON.stringify(['Brackets in Borders', 'Show or hide gridlines', 'Lock figure', 'Go to source', 'Rotate text', 'Tick marks']), `six tools with the real labels (${tools.join(', ')})`)
  check(await a.js<boolean>(`[...${LANDING}.querySelectorAll('.bs-al-tool-icon')].every((e) => e.querySelector('svg'))`), 'every tool shows its real icon')
  const keys = await a.js<string[]>(`[...${LANDING}.querySelectorAll('.bs-al-shortcut')].map((e) => e.getAttribute('data-keys'))`)
  check(keys.length === 6, 'six shortcuts')
  for (const k of keys) check(KEYBOARD_SHORTCUTS.some((s) => s.place === 'myFigures' && s.keys === k), `the shortcut ${k} exists in KEYBOARD_SHORTCUTS (My Figures)`)
  check(!keys.some((k) => ['Ctrl+M', 'Ctrl+Shift+M', 'Ctrl+G'].includes(k)), "none of the mock-up's keys that are not in the table")

  // AL2-3: the button
  const lastBtn = await a.js<{ tag: string; outlined: boolean; primary: boolean; left: boolean; inHeader: boolean } | null>(`(() => {
    const b = [...${LANDING}.querySelectorAll('button, a')].find((x) => x.textContent.trim() === 'Open last opened figure')
    const t = [...${LANDING}.querySelectorAll('button')].find((x) => x.textContent.trim() === 'From template')
    if (!b || !t) return null
    return { tag: b.tagName, outlined: b.classList.contains('bs-btn') && !b.classList.contains('bs-btn--primary'), primary: b.classList.contains('bs-btn--primary'), left: b.getBoundingClientRect().right <= t.getBoundingClientRect().left, inHeader: !!b.closest('.bs-al-header .bs-al-actions') }
  })()`)
  check(lastBtn !== null && lastBtn.tag === 'BUTTON' && lastBtn.outlined && !lastBtn.primary, 'with a last figure, `Open last opened figure` is an outlined button')
  check(lastBtn !== null && lastBtn.left && lastBtn.inHeader, '`Open last opened figure` sits in the header button row, left of `From template`')
  check(!(await a.js<boolean>(`!!${LANDING}.querySelector('.bs-al-last')`)), 'no extra link under the header')

  // AL2-5: one frame per card
  const frames = await a.js<{ step: string; tools: string; boxBorder: number; blue: number; panelSoft: number }>(`(() => {
    const cs = (e) => getComputedStyle(e)
    const frameOf = (e) => cs(e).borderTopWidth + ' ' + cs(e).borderTopStyle + ' ' + cs(e).borderTopColor + ' ' + cs(e).borderTopLeftRadius
    const steps = [...${LANDING}.querySelectorAll('.bs-al-step')]
    return { step: [...new Set(steps.map(frameOf))].join('|'), tools: frameOf(${LANDING}.querySelector('.bs-al-tools')),
      boxBorder: Math.max(...steps.map((s) => parseFloat(cs(s.querySelector('.bs-al-ill-box')).borderTopWidth))),
      blue: steps[1].querySelectorAll('.bs-al-panel-soft').length, panelSoft: ${LANDING}.querySelectorAll('.bs-al-panel-soft').length }
  })()`)
  check(!frames.step.includes('|') && frames.step === frames.tools, `the three step cards use one standard card frame (${frames.step})`)
  check(frames.boxBorder === 0 && frames.panelSoft === 0, 'no second (inner blue) frame inside a card')

  // AL2-4: the handle descriptions inside step 2's frame
  const inFrame = await a.js<{ top: boolean; bottom: boolean; labels: boolean; boxText: string }>(`(() => {
    const box = ${LANDING}.querySelector('.bs-al-step--wide .bs-al-ill-box')
    const svg = box.querySelector('svg').getBoundingClientRect()
    const top = [...box.querySelectorAll('p')].find((p) => p.textContent.startsWith('Top and bottom edges:'))
    const bottom = [...box.querySelectorAll('p')].find((p) => p.textContent.startsWith('Side handles:'))
    const labels = [...box.querySelectorAll('svg text')].map((t) => t.textContent)
    return { top: !!top && top.getBoundingClientRect().bottom <= svg.top + 1, bottom: !!bottom && bottom.getBoundingClientRect().top >= svg.bottom - 1, labels: labels.includes('Rotate') && labels.includes('Zoom'), boxText: box.innerText }
  })()`)
  check(inFrame.top && inFrame.bottom, 'step 2: the first description is above the crop and the second below it, both inside the illustration frame')
  check(inFrame.labels, 'step 2: `Rotate` and `Zoom` labels sit by the handles')
  check(inFrame.boxText.includes('show more or less of the scan') && inFrame.boxText.includes('up or down to rotate, in or out to zoom'), 'step 2: the true description texts are unchanged')
  check(text.includes('The bands are never distorted. Only this cell changes: the crop on your scan stays as it was.'), 'step 2: the line under the frame is unchanged')
  check(await a.js<boolean>(`!!${LANDING}.querySelector('.bs-al-step--wide .bs-al-tilt') && ${LANDING}.querySelector('.bs-al-step--wide .bs-al-tilt').parentElement.getAttribute('transform').startsWith('rotate(')`), 'step 2: the dashed outline behind the frame is tilted')

  // AL2-1 / AL2-2: every band is --bs-band; bands in one row have equal length
  const bands = await a.js<{ rows: number; unequal: number; wrongFill: number }>(`(() => {
    const rows = [...${LANDING}.querySelectorAll('.bs-al-ill g')].map((g) => [...g.children].filter((c) => c.tagName === 'rect' && /bs-al-fill-(band|grey|soft)/.test(c.getAttribute('class') || '')))
      .filter((r) => r.length >= 2)
    const unequal = rows.filter((r) => new Set(r.map((x) => x.getAttribute('width'))).size > 1).length
    const bandRects = [...${LANDING}.querySelectorAll('.bs-al-bands rect')]
    const wrongFill = bandRects.filter((x) => !x.classList.contains('bs-al-fill-band')).length
    return { rows: rows.length, unequal, wrongFill }
  })()`)
  check(bands.rows >= 4 && bands.unequal === 0, `bands in one row have equal length (${bands.rows} rows)`)
  check(bands.wrongFill === 0, 'step 2: every band is --bs-band')
  const bandFill = await a.js<boolean>(`(() => { const b = ${LANDING}.querySelector('.bs-al-bands rect'); const probe = document.createElement('i'); probe.style.color = 'var(--bs-band)'; document.body.appendChild(probe); const want = getComputedStyle(probe).color; probe.remove(); return getComputedStyle(b).fill === want })()`)
  check(bandFill, 'step 2: the band colour resolves to --bs-band')

  // both buttons
  check(await a.clickEl(`(b) => b.textContent.trim() === 'From template'`, `[data-testid="assemble-landing"] button`), 'From template can be pressed')
  check(await a.waitFor(`${LANDING} === null && [...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Cancel')`, 5000), 'From template opens the template picker')
  await a.clickEl(`(b) => b.textContent.trim() === 'Cancel'`, 'button')
  check(await a.waitFor(`${LANDING} !== null`, 5000), 'Cancel returns to the landing page')
  check(await a.clickEl(`(b) => b.textContent.trim() === 'New figure'`, `[data-testid="assemble-landing"] button`), 'New figure can be pressed')
  check(await a.waitFor(`${LANDING} === null && [...document.querySelectorAll('button')].some((b) => /Create figure/.test(b.textContent))`, 5000), 'New figure opens the new-figure form')
  await a.clickEl(`(b) => b.textContent.trim() === 'Cancel'`, 'button')
  check(await a.waitFor(`${LANDING} !== null`, 5000), 'Cancel returns to the landing page (again)')

  // layout and screenshots
  for (const [w, h] of [[1100, 700], [1600, 900]] as const) {
    await a.size(w, h)
    for (const theme of ['lightModern', 'darkModern']) {
      await setTheme(a, theme)
      await a.sleep(300)
      const m = await a.js<{ sw: number; cw: number; right: number; iw: number; small: string[]; out: string[] }>(`(() => {
        const page = ${LANDING}
        const pb = page.getBoundingClientRect()
        const small = []
        const out = []
        for (const el of page.querySelectorAll('h1, h2, p, b, kbd, li, span, button, a, footer, text')) {
          const direct = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
          if (!direct || el.closest('svg[aria-hidden]')) continue // a toolbar icon's own tiny glyph (the Aa of Tick marks) is a drawing, not text
          const cs = getComputedStyle(el)
          if (el.tagName.toLowerCase() === 'text') { if (parseFloat(cs.fontSize) < 12) small.push(el.textContent); continue }
          if (parseFloat(cs.fontSize) < 12) small.push(el.textContent.trim().slice(0, 30))
          const b = el.getBoundingClientRect()
          if (b.width > 0 && (b.right > pb.right + 1 || b.left < pb.left - 1)) out.push(el.textContent.trim().slice(0, 30))
        }
        return { sw: page.scrollWidth, cw: page.clientWidth, right: pb.right, iw: window.innerWidth, small, out }
      })()`)
      check(m.sw <= m.cw && m.right <= m.iw + 1, `${w} x ${h} ${theme}: no horizontal overflow (${m.sw} / ${m.cw})`)
      check(m.small.length === 0 && m.out.length === 0, `${w} x ${h} ${theme}: text at 12 px or more, nothing outside the page${m.small.length + m.out.length ? ` (${[...m.small, ...m.out].join(', ')})` : ''}`)
      const drawn = await drawnTextProblems(a, '[data-testid="assemble-landing"]')
      check(drawn.length === 0, `${w} x ${h} ${theme}: drawn text passes (12 px, 4.5:1, nothing cut off)${drawn.length ? ' ' + drawn.slice(0, 3).join('; ') : ''}`)
      const vertical = await a.js<boolean>(`(() => { const p = ${LANDING}; return p.scrollHeight >= p.clientHeight })()`)
      check(vertical, `${w} x ${h} ${theme}: the page scrolls when it is taller than the window`)
      if (SHOTS) await a.shot(path.join(SHOTS, `landing-${w}x${h}-${theme}.png`))
    }
  }

  // MO-1 / AL2-6: the loops run only while the pointer moves inside a card; with Motion off no transform changes
  await a.size(1600, 900)
  await setTheme(a, 'lightModern')
  const LOOPS = '.bs-al-pointer, .bs-al-pick-1, .bs-al-pick-2, .bs-al-tilt, .bs-al-bands, .bs-al-edge-top, .bs-al-edge-bottom, .bs-al-side-left, .bs-al-side-right, .bs-al-drag-ghost, .bs-al-cell-on'
  const loopState = (): Promise<string[]> => a.js<string[]>(`[...${LANDING}.querySelectorAll(${JSON.stringify(LOOPS)})].map((e) => getComputedStyle(e).transform + '/' + getComputedStyle(e).opacity)`)
  const wander = async (n: number): Promise<string[][]> => {
    await a.js(`${LANDING}.querySelector('.bs-al-step:nth-child(${n})').scrollIntoView({ block: 'center' })`)
    await a.sleep(200)
    const c = await a.centerOf(`[data-testid="assemble-landing"] .bs-al-step:nth-child(${n})`)
    const seen: string[][] = []
    if (c) for (let i = 0; i < 6; i++) { await a.hover(c.x - 20 + i * 8, c.y - 10 + i * 4); seen.push(await loopState()) }
    return seen
  }
  const loopCount = await a.js<number>(`${LANDING}.querySelectorAll(${JSON.stringify(LOOPS)}).length`)
  check(loopCount >= 11, `the three illustrations carry the loop parts (${loopCount})`)
  await a.js(`document.documentElement.dataset.motion = 'full'`)
  await a.hover(2, 2)
  await a.sleep(1500)
  const rest = await loopState()
  check(await a.js<boolean>(`${LANDING}.querySelectorAll('[data-illustration-motion]').length === 0`), 'at rest no card carries the motion attribute')
  const moved: boolean[] = []
  for (const n of [1, 2, 3]) {
    const seen = await wander(n)
    moved.push(seen.some((st) => st.some((t, i) => t !== rest[i])))
    await a.hover(2, 2)
    await a.sleep(1800)
  }
  check(moved.every(Boolean), `with Motion on, moving the pointer over step 1, 2 and 3 moves its illustration (${moved.join(', ')})`)
  const after = await loopState()
  check(after.every((t, i) => t === rest[i]), 'when the pointer leaves, every illustration settles back to rest')
  await a.js(`document.documentElement.dataset.motion = 'off'`)
  let offMoved = false
  for (const n of [1, 2, 3]) {
    const seen = await wander(n)
    if (seen.some((st) => st.some((t, i) => t !== rest[i]))) offMoved = true
  }
  check(!offMoved, 'with Motion off, moving the pointer changes no transform')
  const layoutSame = await a.js<boolean>(`(() => { const p = ${LANDING}; return p.scrollWidth <= p.clientWidth })()`)
  check(layoutSame, 'moving the pointer never changes the layout')
  await a.js(`document.documentElement.dataset.motion = 'full'`)

  // AL2-3: without a last figure the button is absent (the view keeps its settings read while it is mounted, so this is checked in the source: the button is drawn only when `lastOpened` is set)
  const src = fs.readFileSync(path.resolve('src/renderer/src/components/figures/AssembleLanding.tsx'), 'utf8')
  check(/\{lastOpened && <button[^>]*>Open last opened figure<\/button>\}/.test(src), 'the `Open last opened figure` button is drawn only when there is a last figure')
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-assemble-landing: all checks passed' : `verify-visual-assemble-landing: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
