// Prompt 195 (UI-40, UI-41, KB-1) - the DRAWN title bar and the menu bar of the REAL built app, on a synthetic library in a temp folder, at 1280 and 900 px, light and dark:
//   UI-40: the three tabs keep the same left edge and width whatever tab is active (every tab's box within 0.5 px of its box at the start, after each click);
//   UI-41: Undo and Redo are icon buttons with no word, drawn at 16 px, tooltips and accessible names unchanged;
//   KB-1: Alt down / up and Alt+F never show the menu bar, and the content size does not change. The menu accelerators left in place are listed (not asserted).
// BS195_SHOTS=<folder>: also save the title-bar pictures the report judges (not part of the checks). Synthetic events only: a physical Alt press is not tested here.
// Needs `npm run build` first.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-visual-titlebar-tabs.js
import { app, Menu } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { completeTokens, resolveTheme, THEME_TOKEN_NAMES } from '../src/shared/themes'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const SHOTS = process.env['BS195_SHOTS'] ?? ''
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-195-tabs-'))
prepareRealApp(path.join(root, 'ud-normal'))

interface TabBox {
  label: string
  left: number
  width: number
}
const TABS = `[...document.querySelectorAll('.bs-topbar-tab')].map((b) => { const r = b.getBoundingClientRect(); return { label: (b.textContent || '').trim(), left: r.left, width: r.width } })`
const GLYPH = (label: string): string => `(() => {
  const b = document.querySelector('.bs-topbar [aria-label="${label}"]')
  if (!b) return null
  const svg = b.querySelector('svg')
  const r = svg ? svg.getBoundingClientRect() : null
  return { text: (b.textContent || '').trim(), title: b.getAttribute('title') || '', svgW: r ? r.width : 0, svgH: r ? r.height : 0, visible: !!b.offsetParent, words: b.querySelectorAll('.bs-topbar-btn-word').length }
})()`

// the same painting as the app's own applyTheme (state/theme.ts): every token as a CSS variable on :root, colour-scheme, data-theme
async function setTheme(a: RealApp, id: string): Promise<void> {
  const theme = resolveTheme(id, false)
  const tokens = completeTokens(theme)
  const entries = THEME_TOKEN_NAMES.map((name) => [`--bs-${name}`, tokens[name]])
  await a.js(`(() => { const root = document.documentElement; for (const [k, v] of ${JSON.stringify(entries)}) root.style.setProperty(k, v); root.style.colorScheme = ${JSON.stringify(theme.type)}; root.dataset.theme = ${JSON.stringify(theme.id)} })()`)
  await a.sleep(300)
}

async function shotBar(a: RealApp, name: string): Promise<void> {
  if (!SHOTS) return
  const h = await a.js<number>(`document.querySelector('.bs-topbar').getBoundingClientRect().height`)
  await a.shot(path.join(SHOTS, name), { x: 0, y: 0, width: (await a.js<number>('window.innerWidth')), height: Math.ceil(h) })
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  await buildFixture(root)
  const a = await launchRealApp(root)
  const labels = ['Prepare', 'Assemble', 'Gallery']
  for (const theme of ['lightModern', 'darkModern']) {
    await setTheme(a, theme)
    for (const width of [1280, 900]) {
      await a.size(width, 800)
      await a.clickEl(`b => (b.textContent || '').trim() === 'Prepare'`, '.bs-topbar-tab')
      const base = await a.js<TabBox[]>(TABS)
      check(base.length === 3 && base.map((t) => t.label).join('|') === labels.join('|'), `${theme} ${width} px: three tabs in order (${base.map((t) => t.label).join(' | ')})`)
      await shotBar(a, `tabs-${theme}-${width}-0-before.png`)
      for (let i = 0; i < labels.length; i++) {
        await a.js(`document.querySelectorAll('.bs-topbar-tab')[${i}].click()`)
        await a.sleep(350)
        const now = await a.js<TabBox[]>(TABS)
        const active = await a.js<string>(`document.querySelector('.bs-topbar-tab--active') ? document.querySelector('.bs-topbar-tab--active').textContent.trim() : ''`)
        check(active === labels[i], `${theme} ${width} px: ${labels[i]} is the active tab after its click`)
        const moved = now.filter((t, j) => Math.abs(t.left - base[j].left) > 0.5 || Math.abs(t.width - base[j].width) > 0.5)
        check(moved.length === 0, `${theme} ${width} px: no tab moves or resizes after clicking ${labels[i]} (${now.map((t) => `${t.label} ${t.left.toFixed(1)}/${t.width.toFixed(1)}`).join(', ')})`)
        await shotBar(a, `tabs-${theme}-${width}-${i + 1}-after-${labels[i].replace(/ /g, '-')}.png`)
      }
      const fit = await a.js<{ overflow: boolean; right: number; win: number }>(`(() => { const bar = document.querySelector('.bs-topbar'); const kids = [...document.querySelectorAll('.bs-topbar-actions > *')].filter((e) => e.offsetParent); return { overflow: bar.scrollWidth > bar.clientWidth + 1, right: Math.max(...kids.map((e) => e.getBoundingClientRect().right)), win: window.innerWidth } })()`)
      check(!fit.overflow && fit.right <= fit.win, `${theme} ${width} px: the title bar fits and its right-hand buttons are inside the window (right edge ${Math.round(fit.right)} of ${fit.win})`)
      await a.clickEl(`b => (b.textContent || '').trim() === 'Prepare'`, '.bs-topbar-tab')
    }
  }
  await setTheme(a, 'lightModern')

  // UI-41: Undo and Redo are icons at every width (the words are gone, the tooltips and accessible names stay)
  for (const width of [1280, 900]) {
    await a.size(width, 800)
    for (const [label, title] of [['Undo', 'Undo (Ctrl/Cmd+Z)'], ['Redo', 'Redo (Ctrl/Cmd+Shift+Z)']] as const) {
      const g = await a.js<{ text: string; title: string; svgW: number; svgH: number; visible: boolean; words: number } | null>(GLYPH(label))
      check(g !== null && g.visible && g.text === '' && g.words === 0, `${width} px: ${label} is an icon with no word (text "${g?.text}")`)
      check(g !== null && g.svgW === 16 && g.svgH === 16, `${width} px: ${label} glyph is drawn at 16 px (${g?.svgW}x${g?.svgH})`)
      check(g !== null && g.title === title, `${width} px: ${label} keeps its tooltip (${g?.title})`)
    }
    // UI-43 (Prompt 203): its tooltip and accessible name carry the library name; it is as tall as Undo. TB2-4 (Prompt 320, spec Rev 343): the button now carries the glyph
    // AND the name at every width (the name shrinks with an ellipsis on a narrow bar), so the old `glyph only` check reads the name instead
    const lib = await a.js<{ text: string; title: string; label: string; svgW: number; svgH: number; h: number; undoH: number; visible: boolean } | null>(`(() => { const b = document.querySelector('.bs-topbar [data-tutorial="library-switch"]'); const u = document.querySelector('.bs-topbar [aria-label="Undo"]'); const svg = b && b.querySelector('svg'); const r = svg ? svg.getBoundingClientRect() : null; return b ? { text: (b.textContent || '').trim(), title: b.getAttribute('title') || '', label: b.getAttribute('aria-label') || '', svgW: r ? r.width : 0, svgH: r ? r.height : 0, h: b.getBoundingClientRect().height, undoH: u ? u.getBoundingClientRect().height : 0, visible: !!b.offsetParent } : null })()`)
    check(lib !== null && lib.visible && lib.text === lib.label.slice('Library: '.length) && lib.svgW === 16 && lib.svgH === 16, `${width} px: the Library button is the glyph and the library name (text "${lib?.text}", glyph ${lib?.svgW}x${lib?.svgH})`)
    check(lib !== null && lib.label.startsWith('Library: ') && lib.title === lib.label, `${width} px: the Library tooltip and accessible name carry the library name ("${lib?.label}")`)
    check(lib !== null && Math.abs(lib.h - lib.undoH) < 0.5, `${width} px: the Library button is as tall as Undo (${lib?.h} / ${lib?.undoH})`)
  }
  await a.size(1280, 800)

  // KB-1: Alt never shows the menu bar and never resizes the content
  const menuBefore = a.win.isMenuBarVisible()
  const sizeBefore = a.win.getContentSize()
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Alt' })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Alt' })
  await a.sleep(400)
  check(!a.win.isMenuBarVisible(), 'Alt pressed and released: the menu bar is not shown')
  check(JSON.stringify(a.win.getContentSize()) === JSON.stringify(sizeBefore), `Alt pressed: the content size is unchanged (${sizeBefore.join('x')} before, ${a.win.getContentSize().join('x')} after)`)
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Alt', modifiers: ['alt'] })
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'F', modifiers: ['alt'] })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'F', modifiers: ['alt'] })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Alt' })
  await a.sleep(400)
  check(!a.win.isMenuBarVisible(), 'Alt+F: the menu bar is not shown')
  check(JSON.stringify(a.win.getContentSize()) === JSON.stringify(sizeBefore), 'Alt+F: the content size is unchanged')
  check(menuBefore === false, 'the menu bar was hidden before any key (setMenuBarVisibility(false) at creation)')
  if (SHOTS) await a.shot(path.join(SHOTS, 'alt-pressed-no-menu-bar.png'))
  // the default menu stays for its accelerators (its accelerators are not readable from JS: they are listed here by name only)
  const top = Menu.getApplicationMenu()?.items ?? []
  log.push(`  info application menu: ${top.length === 0 ? 'none set' : top.map((item) => `${item.label} (${item.submenu?.items.length ?? 0})`).join(', ')}`)
  const viewItems = top.find((item) => item.label === 'View')?.submenu?.items ?? []
  log.push(`  info View items: ${viewItems.map((item) => `${item.label || item.role}=${String(item.accelerator ?? '')}`).join('; ')}`)
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-titlebar-tabs: all checks passed' : `verify-visual-titlebar-tabs: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
