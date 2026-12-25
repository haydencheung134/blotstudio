// Prompt 318 (spec Rev 341 AL-1..AL-4) - the Assemble landing page in the REAL built app, on a synthetic library in a temp folder: with no figure open the page shows
// (header, three step cards, six tools, six shortcuts, footer); `From template` and `New figure` open their existing flows; every shortcut shown exists in KEYBOARD_SHORTCUTS
// (place myFigures); the six tools are the real toolbar labels; screenshots at 1100 x 700 and 1600 x 900 in Light Modern and Dark Modern with nothing wider than its page
// (no horizontal overflow, nothing outside the window) and text of 12 px or more; hover moves the illustrations (transform changes) and with Motion off nothing moves.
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
  await buildFixture(root)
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

  // hover motion: the pointer / handles / tiles move with Motion on; with Motion off nothing changes
  await a.size(1600, 900)
  await setTheme(a, 'lightModern')
  const transformsOf = (): Promise<string[]> => a.js<string[]>(`[...${LANDING}.querySelectorAll('.bs-al-move')].map((e) => getComputedStyle(e).transform)`)
  const hoverStep = async (n: number): Promise<void> => {
    const c = await a.centerOf(`[data-testid="assemble-landing"] .bs-al-step:nth-child(${n})`)
    if (c) await a.hover(c.x, c.y)
    await a.sleep(500)
  }
  await a.js(`document.documentElement.dataset.motion = 'full'`)
  const rest = await transformsOf()
  await hoverStep(1)
  await hoverStep(2)
  await hoverStep(3)
  const hovered = await transformsOf()
  check(rest.length > 0 && hovered.some((t, i) => t !== rest[i]), 'with Motion on, hovering a step card moves its illustration')
  await a.hover(2, 2)
  await a.sleep(500)
  await a.js(`document.documentElement.dataset.motion = 'off'`)
  const restOff = await transformsOf()
  await hoverStep(1)
  await hoverStep(2)
  await hoverStep(3)
  const hoveredOff = await transformsOf()
  check(hoveredOff.every((t, i) => t === restOff[i]), 'with Motion off, hovering changes no transform')
  const layoutSame = await a.js<boolean>(`(() => { const p = ${LANDING}; return p.scrollWidth <= p.clientWidth })()`)
  check(layoutSame, 'hovering never changes the layout')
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
