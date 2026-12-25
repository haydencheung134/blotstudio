// Prompt 215 (UI-43 amended, UI-44, WM-6) - in the REAL built app, on the DRAWN result, at 1100 x 750 and 1280 x 800 (glyph only) and 1500 x 900 (glyph + name), light and dark:
//   the Library button: below 1400 px wide a glyph only; from 1400 px the glyph and the library name, one line, the same height as the other icon buttons, an ellipsis for a long name, the full
//   name in its tooltip and accessible name; the tab positions do not move when it switches. The pin in the Import strip: a thumbtack (no circle in the drawing), pinned = filled with fixed
//   colours, unpinned = a 1.1 line in the button's text colour, 16 px. The empty canvas: `BlotStudio · Version <app.getVersion()>` under the map, muted, 12 px or larger, 4.5:1, not a button,
//   centred under the boxes and clear of them. Prompt 322 (WN-1): the empty canvas is the welcome page now, so the line is its footer, under and clear of its cards. Pictures go to BS215_SHOTS=<folder> (qa-shots/215): the title bar, the pin states beside the old drawing, the start page.
// Synthetic library in a temp folder. Needs `npm run build` first.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-visual-wave-215.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, contrastRatio, launchRealApp, parseColour, prepareRealApp, type RealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS215_SHOTS'] ?? ''
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-215-'))
prepareRealApp(path.join(root, 'ud-normal'))
const LIBRARY = 'QA blot library'
// the page shows what the main process's app.getVersion() answers (in a built / installed app that is package.json's version; this test runs the app inside the test's Electron, which answers its own)
const pkgVersion = app.getVersion()
const declared = (JSON.parse(fs.readFileSync('package.json', 'utf8')) as { version: string }).version

// TB2-4 (Prompt 320, spec Rev 343): the Library button now shows the name at every width (it shrinks first on a narrow bar), so every size expects the name
const SIZES: Array<[number, number, boolean]> = [[1100, 750, true], [1280, 800, true], [1500, 900, true]]

interface Rect { x: number; y: number; w: number; h: number; sw: number; cw: number }
const RECT = (sel: string): string => `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height, sw: e.scrollWidth, cw: e.clientWidth } })()`
const LIB_BTN = '[data-tutorial="library-switch"]'

async function setTheme(a: RealApp, theme: 'lightModern' | 'darkModern'): Promise<void> {
  await a.js(`window.api.fileNav.writeSettings({ theme: '${theme}' })`)
  const done = new Promise<void>((resolve) => a.win.webContents.once('did-finish-load', () => resolve()))
  a.win.webContents.reload()
  await done
  await a.sleep(2500)
  check(await a.js<boolean>(`document.documentElement.dataset.theme === '${theme}'`), `the page is in ${theme}`)
}

async function titleBar(a: RealApp, tag: string, w: number, wide: boolean, base: { tabX: number } | null): Promise<{ tabX: number; btnH: number }> {
  await a.size(w, w === 1100 ? 750 : w === 1500 ? 900 : 800)
  await a.sleep(500)
  check(await a.js<number>('window.innerWidth') === w || Math.abs((await a.js<number>('window.innerWidth')) - w) <= 2, `${tag}: the window is ${w} px wide`)
  const btn = await a.js<Rect | null>(RECT(LIB_BTN))
  const undo = await a.js<Rect | null>(RECT('[aria-label="Undo"]'))
  const tab = await a.js<Rect | null>(RECT('[data-label="Prepare"]'))
  check(!!btn && !!undo && !!tab, `${tag}: the Library, Undo and tab buttons are drawn`)
  if (!btn || !undo || !tab) return { tabX: 0, btnH: 0 }
  const name = await a.js<(Rect & { text: string; font: string; overflow: string }) | null>(`(() => { const e = document.querySelector('${LIB_BTN} .bs-topbar-library-name'); if (!e) return null; const b = e.getBoundingClientRect(); const cs = getComputedStyle(e); return { x: b.left, y: b.top, w: b.width, h: b.height, sw: e.scrollWidth, cw: e.clientWidth, text: e.textContent, font: cs.fontSize, overflow: cs.textOverflow } })()`)
  check((name !== null) === wide, `${tag}: the library name is ${wide ? 'shown beside the glyph' : 'not shown (glyph only)'}`)
  check(Math.abs(btn.h - undo.h) <= 0.6, `${tag}: the Library button is as high as the Undo button (${btn.h.toFixed(1)} vs ${undo.h.toFixed(1)})`)
  if (name) {
    check(name.text === LIBRARY, `${tag}: the name reads "${name.text}"`)
    check(name.h <= 20 && parseFloat(name.font) >= 12, `${tag}: one line (${name.h.toFixed(1)} px high) at ${name.font}`)
    check(btn.sw <= btn.cw + 1, `${tag}: the button's content fits (${btn.sw}/${btn.cw})`)
    const cols = await a.js<{ ink: string; bg: string }>(`(() => { const e = document.querySelector('${LIB_BTN}'); const cs = getComputedStyle(e); let n = e; let bg = cs.backgroundColor; while (n && /rgba\\(0, 0, 0, 0\\)|transparent/.test(bg)) { n = n.parentElement; bg = n ? getComputedStyle(n).backgroundColor : 'rgb(255, 255, 255)' } return { ink: cs.color, bg } })()`)
    // TB2-2 (Prompt 320): the Library button is a quiet button now (no fill), so the name is measured against the first painted surface behind it (the top bar's strip)
    check(contrastRatio(parseColour(cols.ink), parseColour(cols.bg)) >= 4.5, `${tag}: the name is at least 4.5:1 against the button (${cols.ink} on ${cols.bg})`)
  }
  const full = await a.js<{ title: string; label: string }>(`(() => { const e = document.querySelector('${LIB_BTN}'); return { title: e.getAttribute('title'), label: e.getAttribute('aria-label') } })()`)
  check((full.title ?? '').includes(LIBRARY) && (full.label ?? '').includes(LIBRARY), `${tag}: the tooltip and the accessible name carry the library name`)
  const overflow = await a.js<boolean>(`(() => { const h = document.querySelector('.bs-topbar'); return h.scrollWidth <= h.clientWidth + 1 })()`)
  check(overflow, `${tag}: nothing in the title bar runs past it`)
  if (base) check(Math.abs(tab.x - base.tabX) <= 1, `${tag}: the tabs did not move when the button switched (${tab.x.toFixed(1)} vs ${base.tabX.toFixed(1)})`)
  if (name) {
    // a long name: cut with an ellipsis (about 24 characters), still one line, same height
    await a.js(`(() => { const e = document.querySelector('${LIB_BTN} .bs-topbar-library-name'); e.textContent = 'A very long library name that goes on and on and on' })()`)
    const cut = await a.js<(Rect & { ell: string }) | null>(`(() => { const e = document.querySelector('${LIB_BTN} .bs-topbar-library-name'); const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height, sw: e.scrollWidth, cw: e.clientWidth, ell: getComputedStyle(e).textOverflow } })()`)
    const btn2 = await a.js<Rect | null>(RECT(LIB_BTN))
    check(!!cut && cut.sw > cut.cw && cut.ell === 'ellipsis' && cut.h <= 20, `${tag}: a long name is cut with an ellipsis on one line (${cut?.sw}/${cut?.cw}, ${cut?.ell})`)
    check(!!btn2 && Math.abs(btn2.h - undo.h) <= 0.6 && !!cut && cut.w <= 24 * 8 + 4, `${tag}: and the button keeps its height (${btn2?.h.toFixed(1)}) and the name stays about 24 characters wide (${cut?.w.toFixed(0)} px)`)
    await a.js(`(() => { const e = document.querySelector('${LIB_BTN} .bs-topbar-library-name'); e.textContent = ${JSON.stringify(LIBRARY)} })()`)
  }
  return { tabX: tab.x, btnH: btn.h }
}

async function startPage(a: RealApp, tag: string): Promise<void> {
  // Prompt 322 (WN-1): the start page is the welcome page in Prepare's canvas; its footer is the version line (scrolled into view: the page scrolls when the canvas is short)
  const ok = await a.waitFor(`document.querySelector('[data-workflow-version]') !== null`, 8000)
  check(ok, `${tag}: the start page shows the app name and version line`)
  if (!ok) return
  await a.js(`document.querySelector('[data-workflow-version]').scrollIntoView({ block: 'nearest' })`)
  await a.sleep(200)
  const v = await a.js<{ text: string; tag: string; font: string; ink: string; x: number; y: number; w: number; h: number; sw: number; cw: number; bg: string; inside: boolean } | null>(`(() => {
    const e = document.querySelector('[data-workflow-version]'); const b = e.getBoundingClientRect(); const cs = getComputedStyle(e)
    let node = e; let bg = 'rgb(255, 255, 255)'
    while (node) { const c = getComputedStyle(node).backgroundColor; if (c && !/rgba\\(0, 0, 0, 0\\)|transparent/.test(c)) { bg = c; break } node = node.parentElement }
    return { text: e.textContent, tag: e.tagName, font: cs.fontSize, ink: cs.color, bg, x: b.left, y: b.top, w: b.width, h: b.height, sw: e.scrollWidth, cw: e.clientWidth, inside: b.bottom <= window.innerHeight && b.top >= 0 && b.right <= window.innerWidth }
  })()`)
  if (!v) return
  check(/^\d+\.\d+\.\d+/.test(pkgVersion) && v.text === `BlotStudio · Version ${pkgVersion}`, `${tag}: the line reads "${v.text}" (app.getVersion() ${pkgVersion}, package.json ${declared})`)
  check(v.tag !== 'BUTTON' && v.tag !== 'A', `${tag}: it is not a button or a link (${v.tag})`)
  check(parseFloat(v.font) >= 12, `${tag}: the text is ${v.font}`)
  check(contrastRatio(parseColour(v.ink), parseColour(v.bg)) >= 4.5, `${tag}: muted but at least 4.5:1 (${v.ink} on ${v.bg})`)
  check(v.sw <= v.cw && v.inside, `${tag}: nothing is cut off and it is inside the window`)
  const boxes = await a.js<Array<{ l: number; r: number; t: number; b: number }>>(`[...document.querySelectorAll('.bs-wp-card')].map((e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom } })`)
  const overlap = boxes.some((b) => v.x < b.r && v.x + v.w > b.l && v.y < b.b && v.y + v.h > b.t)
  check(boxes.length === 4 && !overlap, `${tag}: it does not cover any of the welcome cards`)
  const rowL = Math.min(...boxes.map((b) => b.l))
  const rowR = Math.max(...boxes.map((b) => b.r))
  check(v.y >= Math.max(...boxes.map((b) => b.b)) - 1, `${tag}: it sits below the cards`)
  check(Math.abs(v.x + v.w / 2 - (rowL + rowR) / 2) <= 24, `${tag}: it is centred under the boxes (${(v.x + v.w / 2).toFixed(0)} vs ${((rowL + rowR) / 2).toFixed(0)})`)
}

// the pin: a thumbtack in both states, 16 px
async function pin(a: RealApp, tag: string): Promise<void> {
  const sel = '.bs-filenav-pin-btn'
  check(await a.waitFor(`document.querySelector('${sel} svg') !== null`, 8000), `${tag}: the pin button is drawn`)
  for (const wantPinned of [false, true]) {
    const state = await a.js<boolean>(`document.querySelector('${sel}').getAttribute('aria-pressed') === 'true'`)
    if (state !== wantPinned) {
      await a.js(`document.querySelector('${sel}').click()`)
      await a.sleep(900)
    }
    const d = await a.js<{ pressed: string; circles: number; paths: number; w: number; h: number; stroke: string; sw: string; ink: string; fills: string[]; needle: string } | null>(`(() => {
      const b = document.querySelector('${sel}'); const s = b.querySelector('svg'); if (!s) return null; const r = s.getBoundingClientRect()
      const ps = [...s.querySelectorAll('path')]
      return { pressed: b.getAttribute('aria-pressed'), circles: s.querySelectorAll('circle').length, paths: ps.length, w: r.width, h: r.height, stroke: getComputedStyle(ps[0]).stroke, sw: getComputedStyle(ps[0]).strokeWidth, ink: getComputedStyle(b).color, fills: ps.map((p) => getComputedStyle(p).fill), needle: getComputedStyle(ps[0]).stroke }
    })()`)
    if (!d) {
      check(false, `${tag}: pin svg measured`)
      continue
    }
    check(d.w === 16 && d.h === 16, `${tag}: the pin is 16 px (${d.w} x ${d.h})`)
    check(d.circles === 0 && d.paths === 4, `${tag}: the pin is drawn as cap, barrel, collar and needle, no round head (${d.circles} circles, ${d.paths} paths)`)
    if (wantPinned) check(d.fills.some((f) => /rgb\(220, 38, 38\)/.test(f)) && d.pressed === 'true', `${tag}: pinned is filled with the fixed red (${d.fills.join(' | ')})`)
    else check(d.fills.every((f) => f === 'none') && parseFloat(d.sw) === 1.1 && d.stroke === d.ink && d.pressed === 'false', `${tag}: unpinned is a 1.1 line in the button's text colour (${d.sw}, ${d.stroke} vs ${d.ink})`)
  }
}

// a picture of the pin states, enlarged, beside the old (pushpin) drawing; the old drawing is injected from its markup only for the picture
async function pinPicture(a: RealApp, file: string): Promise<void> {
  // the live pin is pinned when this runs: keep a copy, click to unpin, then the live one is the unpinned drawing
  await a.js(`(() => { window.__bs215Other = document.querySelector('.bs-filenav-pin-btn svg').cloneNode(true) })()`)
  await a.js(`document.querySelector('.bs-filenav-pin-btn').click()`)
  await a.sleep(900)
  const html = (): string => `<div id="bs215-pins" style="position:fixed;left:40px;top:120px;z-index:99999;padding:16px;background:var(--bs-bg-panel);border:1px solid var(--bs-divider);color:var(--bs-text-3);font:12px sans-serif;display:flex;gap:28px;align-items:flex-end">
    ${['new unpinned', 'new pinned', 'old unpinned', 'old pinned'].map((n) => `<div style="text-align:center"><div class="slot" data-n="${n}" style="width:96px;height:96px;display:flex;align-items:center;justify-content:center;color:var(--bs-text-3)"></div>${n}</div>`).join('')}</div>`
  const oldOutline = `<svg viewBox="0 0 16 16" width="96" height="96" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"><path d="M8.3 7.7 2.2 13.8"/><circle cx="10.6" cy="5.4" r="3.6"/></svg>`
  const oldFilled = `<svg viewBox="0 0 16 16" width="96" height="96"><path d="M8.3 7.7 2.2 13.8" fill="none" stroke="#8b95a1" stroke-width="1.5" stroke-linecap="round"/><circle cx="10.6" cy="5.4" r="3.6" fill="#dc2626" stroke="#991b1b" stroke-width="0.8"/><circle cx="9.3" cy="4.1" r="1" fill="#fff" fill-opacity="0.75"/></svg>`
  await a.js(`(() => {
    document.getElementById('bs215-pins')?.remove()
    const wrap = document.createElement('div'); wrap.innerHTML = ${JSON.stringify(html())}; document.body.appendChild(wrap.firstElementChild)
    const slots = document.querySelectorAll('#bs215-pins .slot')
    const live = document.querySelector('.bs-filenav-pin-btn svg')
    const big = (svg) => { const c = svg.cloneNode(true); c.setAttribute('width', '96'); c.setAttribute('height', '96'); return c }
    slots[0].appendChild(big(live)); slots[1].appendChild(big(window.__bs215Other))
    slots[2].innerHTML = ${JSON.stringify(oldOutline)}; slots[3].innerHTML = ${JSON.stringify(oldFilled)}
  })()`)
  await a.shot(file, undefined)
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  await buildFixture(root)
  const a = await launchRealApp(root)
  for (const theme of ['lightModern', 'darkModern'] as const) {
    if (theme === 'darkModern') await setTheme(a, theme)
    const t = theme === 'lightModern' ? 'light' : 'dark'
    let base: { tabX: number } | null = null
    for (const [w, h, wide] of SIZES) {
      const tag = `${t} ${w} x ${h}`
      const r = await titleBar(a, tag, w, wide, base)
      base = base ?? { tabX: r.tabX }
      await startPage(a, tag)
      if (SHOTS !== '') {
        await a.shot(path.join(SHOTS, `titlebar-${w}-${t}.png`), { x: 0, y: 0, width: w, height: 64 })
        await a.shot(path.join(SHOTS, `start-page-${w}x${h}-${t}.png`))
      }
    }
    await a.size(1280, 800)
    await pin(a, `${t} pin`)
    if (SHOTS !== '') {
      await pinPicture(a, path.join(SHOTS, `pin-states-${t}.png`))
      await a.js(`document.getElementById('bs215-pins')?.remove()`)
    }
  }
  // the real window's pin button, zoomed: crop of the Import strip around the pin
  if (SHOTS !== '') {
    const c = await a.js<{ x: number; y: number } | null>(`(() => { const b = document.querySelector('.bs-filenav-pin-btn'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left, y: r.top } })()`)
    if (c) await a.shot(path.join(SHOTS, 'pin-in-import-strip.png'), { x: Math.max(0, Math.round(c.x) - 260), y: Math.max(0, Math.round(c.y) - 20), width: 320, height: 60 })
  }
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-wave-215: all checks passed' : `verify-visual-wave-215: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
