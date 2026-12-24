// Prompt 278 (spec Rev 328 BTN-1..BTN-4) - the one button system in the REAL built app, on a synthetic library in a temp folder, in Light Modern and Dark Modern:
//   1. a sample of every variant, drawn by the app's own CSS inside the app window: primary, secondary, quiet, danger, disabled and toggle-on at 28 px and 24 px,
//      icon squares, the split button; hover one step at 0 ms, pressed one step further, the keyboard focus ring (2 px --bs-focus, 2 px offset), disabled 0.45
//      and not-allowed, toggle-on accent-soft with accent text; label contrast at least 4.5:1;
//   2. the real buttons of Import and Label, My Figures and Gallery: every visible bs-btn is 24, 28 px (or the tour's 32 px arrows) tall, and every enabled
//      one with a label reads at 4.5:1 or more on what is drawn behind it;
//   3. five dialogs (the Library chooser, Settings, Recycle Bin, the tour chooser, Search library): at most one primary in each, and a footer's primary is its last button
//      (not in the Library chooser: its buttons are a list of starting points, the primary chosen by UI-25, not a dialog footer).
// Needs `npm run build` first.
//   npm run verify -- --lane 278 --only visual-buttons
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { completeTokens, resolveTheme, THEME_TOKEN_NAMES } from '../src/shared/themes'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, contrastRatio, launchRealApp, parseColour, prepareRealApp, type RealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-278-buttons-'))
prepareRealApp(path.join(root, 'ud-normal'))

async function setTheme(a: RealApp, id: string): Promise<void> {
  const theme = resolveTheme(id, false)
  const tokens = completeTokens(theme)
  const entries = THEME_TOKEN_NAMES.map((name) => [`--bs-${name}`, tokens[name]])
  await a.js(`(() => { const root = document.documentElement; for (const [k, v] of ${JSON.stringify(entries)}) root.style.setProperty(k, v); root.style.colorScheme = ${JSON.stringify(theme.type)}; root.dataset.theme = ${JSON.stringify(theme.id)} })()`)
  await a.sleep(300)
}

// in the page: the colour drawn behind an element (the first opaque background up the tree, with translucent layers blended over it)
const BEHIND = `
  window.__bsCtx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  window.__bsRgb = (c) => { const x = window.__bsCtx; x.clearRect(0, 0, 1, 1); x.fillStyle = 'rgba(0, 0, 0, 0)'; x.fillStyle = c; x.fillRect(0, 0, 1, 1); const d = x.getImageData(0, 0, 1, 1).data; return 'rgba(' + d[0] + ', ' + d[1] + ', ' + d[2] + ', ' + (d[3] / 255) + ')' }
  window.__bsParse = (c) => { c = window.__bsRgb(c); const m = c.match(/rgba?\\(([^)]+)\\)/); if (!m) return [0, 0, 0, 0]; const p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1] }
  window.__bsBehind = (el) => {
    const layers = []
    for (let e = el; e; e = e.parentElement) {
      const c = window.__bsParse(getComputedStyle(e).backgroundColor)
      if (c[3] > 0) layers.push(c)
      if (c[3] >= 1) break
    }
    let out = [255, 255, 255]
    for (let i = layers.length - 1; i >= 0; i--) { const [r, g, b, al] = layers[i]; out = [r * al + out[0] * (1 - al), g * al + out[1] * (1 - al), b * al + out[2] * (1 - al)] }
    return 'rgb(' + out.map((v) => Math.round(v)).join(', ') + ')'
  }
  true`

const SAMPLE = `(() => {
  document.getElementById('bs-278-sample')?.remove()
  const box = document.createElement('div')
  box.id = 'bs-278-sample'
  box.style.cssText = 'position:fixed;left:20px;top:120px;z-index:99999;display:flex;flex-wrap:wrap;align-items:flex-start;gap:12px;padding:16px;width:900px;background:var(--bs-bg-panel)'
  const add = (id, cls, text, extra) => { const b = document.createElement('button'); b.type = 'button'; b.id = 'bs278-' + id; b.className = cls; b.textContent = text; if (extra) extra(b); box.appendChild(b) }
  add('before', 'bs-btn', 'Before')
  add('secondary', 'bs-btn', 'Secondary')
  add('primary', 'bs-btn bs-btn--primary', 'Primary')
  add('quiet', 'bs-btn bs-btn--quiet', 'Quiet')
  add('danger', 'bs-btn bs-btn--danger', 'Delete')
  add('disabled', 'bs-btn', 'Disabled', (b) => { b.disabled = true; b.title = 'Why it is off' })
  add('on', 'bs-btn bs-btn--quiet', 'Toggle', (b) => b.setAttribute('aria-pressed', 'true'))
  add('on-class', 'bs-btn bs-btn--quiet bs-btn--sm bs-btn--on', 'On')
  add('sm', 'bs-btn bs-btn--sm', 'Small')
  add('sm-primary', 'bs-btn bs-btn--sm bs-btn--primary', 'Small primary')
  add('icon', 'bs-btn bs-btn--quiet bs-btn--icon', '+', (b) => b.setAttribute('aria-label', 'Add'))
  add('icon-sm', 'bs-btn bs-btn--sm bs-btn--icon', '+', (b) => b.setAttribute('aria-label', 'Add small'))
  add('split-main', 'bs-btn bs-btn--primary bs-btn--split-main', 'Finish')
  add('split-arrow', 'bs-btn bs-btn--primary bs-btn--split-arrow', '▾', (b) => b.setAttribute('aria-label', 'Finish options'))
  document.body.appendChild(box)
  return true
})()`

interface Look { h: number; w: number; bg: string; fg: string; behind: string; opacity: string; cursor: string; outlineStyle: string; outlineWidth: string; outlineColor: string; outlineOffset: string; transition: string; rTL: string; rTR: string }
const LOOK = (id: string): string => `(() => { const e = document.getElementById('bs278-${id}') || document.querySelector(${JSON.stringify(id)}); if (!e) return null; const s = getComputedStyle(e); const r = e.getBoundingClientRect();
  return { h: r.height, w: r.width, bg: window.__bsRgb(s.backgroundColor), fg: window.__bsRgb(s.color), behind: window.__bsBehind(e), opacity: s.opacity, cursor: s.cursor, outlineStyle: s.outlineStyle, outlineWidth: s.outlineWidth, outlineColor: s.outlineColor, outlineOffset: s.outlineOffset, transition: s.transitionDuration, rTL: s.borderTopLeftRadius, rTR: s.borderTopRightRadius } })()`
const token = (a: RealApp, name: string): Promise<string> => a.js<string>(`(() => { const d = document.createElement('div'); d.style.color = 'var(--bs-${name})'; document.body.appendChild(d); const c = window.__bsRgb(getComputedStyle(d).color); d.remove(); return c })()`)
const ratio = (fg: string, bg: string): number => contrastRatio(parseColour(fg), parseColour(bg))

async function sample(a: RealApp, theme: string): Promise<void> {
  await a.js(SAMPLE)
  await a.sleep(200)
  const L = async (id: string): Promise<Look> => (await a.js<Look | null>(LOOK(id))) as Look
  // sizes
  for (const id of ['secondary', 'primary', 'quiet', 'danger', 'disabled', 'on', 'split-main', 'split-arrow']) {
    const l = await L(id)
    check(Math.abs(l.h - 28) < 0.5, `${theme}: ${id} is 28 px tall (${l.h})`)
  }
  for (const id of ['sm', 'sm-primary', 'on-class']) check(Math.abs((await L(id)).h - 24) < 0.5, `${theme}: ${id} is 24 px tall`)
  const icon = await L('icon')
  const iconSm = await L('icon-sm')
  check(Math.abs(icon.w - 28) < 0.5 && Math.abs(icon.h - 28) < 0.5 && Math.abs(iconSm.w - 24) < 0.5 && Math.abs(iconSm.h - 24) < 0.5, `${theme}: icon squares 28 x 28 and 24 x 24 (${icon.w}x${icon.h}, ${iconSm.w}x${iconSm.h})`)
  const sm = await L('split-main')
  const sa = await L('split-arrow')
  check(sm.rTR === '0px' && sa.rTL === '0px' && sm.h === sa.h, `${theme}: the split button is joined, one height (${sm.rTR} / ${sa.rTL})`)
  // variants
  const accentFill = await token(a, 'accent-fill')
  const danger = await token(a, 'danger')
  const accentSoft = await token(a, 'accent-soft')
  const accentText = await token(a, 'accent-text')
  const focus = await token(a, 'focus')
  const p = await L('primary')
  check(p.bg === accentFill, `${theme}: primary on the accent fill (${p.bg})`)
  check((await L('danger')).bg === danger, `${theme}: danger on the danger colour`)
  const q = await L('quiet')
  check(parseColour(q.bg)[3] === 0, `${theme}: quiet has no fill (${q.bg})`)
  for (const id of ['on', 'on-class']) {
    const o = await L(id)
    check(o.bg === accentSoft && o.fg === accentText, `${theme}: toggle-on (${id}) is accent-soft with accent text (${o.bg} / ${o.fg})`)
  }
  const d = await L('disabled')
  check(d.opacity === '0.45' && d.cursor === 'not-allowed', `${theme}: disabled is 0.45 and not-allowed (${d.opacity}, ${d.cursor})`)
  check(await a.js<string>(`document.getElementById('bs278-disabled').title`) === 'Why it is off', `${theme}: a disabled button keeps its reason tooltip`)
  // contrast of the labels
  for (const id of ['secondary', 'primary', 'quiet', 'danger', 'on', 'on-class', 'sm', 'sm-primary']) {
    const l = await L(id)
    const r = ratio(l.fg, l.behind)
    check(r >= 4.5, `${theme}: ${id} label ${r.toFixed(2)}:1 (at least 4.5)`)
  }
  // hover: one step, in at 0 ms; pressed one step further at 0 ms
  const rest = await L('secondary')
  const c = await a.centerOf('#bs278-secondary')
  if (c) {
    await a.hover(c.x, c.y)
    const hov = await L('secondary')
    check(hov.bg !== rest.bg && hov.transition.split(',')[0].trim() === '0s', `${theme}: hover is one step (${rest.bg} -> ${hov.bg}), in at 0 ms (${hov.transition})`)
    check(ratio(hov.fg, hov.behind) >= 4.5, `${theme}: the hovered label still reads at 4.5:1`)
    a.win.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(c.x), y: Math.round(c.y), button: 'left', clickCount: 1 })
    await a.sleep(150)
    const pr = await L('secondary')
    check(pr.bg !== hov.bg && pr.bg !== rest.bg && Math.abs(pr.h - 28) < 0.5, `${theme}: pressed is one step further (${pr.bg}), no size change (${pr.h})`)
    a.win.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(c.x), y: Math.round(c.y), button: 'left', clickCount: 1 })
    await a.hover(5, 790)
    const out = await L('secondary')
    check(/0\.09s|90ms/.test(out.transition) || out.transition.startsWith('0.09'), `${theme}: the hover leaves in --bs-dur-exit (${out.transition})`)
    const ph = await a.centerOf('#bs278-primary')
    if (ph) {
      await a.hover(ph.x, ph.y)
      const pl = await L('primary')
      check(pl.bg !== p.bg && ratio(pl.fg, pl.behind) >= 4.5, `${theme}: primary hover is one step (${p.bg} -> ${pl.bg}) and reads at ${ratio(pl.fg, pl.behind).toFixed(2)}:1`)
      await a.hover(5, 790)
    }
  }
  // keyboard focus ring: Tab from the button before
  await a.js(`document.getElementById('bs278-before').focus()`)
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' })
  await a.sleep(200)
  const f = await L('secondary')
  const focused = await a.js<string>(`document.activeElement ? document.activeElement.id : ''`)
  check(focused === 'bs278-secondary' && f.outlineStyle === 'solid' && f.outlineWidth === '2px' && f.outlineOffset === '2px' && (await a.js<string>(`window.__bsRgb(${JSON.stringify(f.outlineColor)})`)) === focus, `${theme}: the keyboard focus ring is 2 px --bs-focus at a 2 px offset (${focused}: ${f.outlineStyle} ${f.outlineWidth} ${f.outlineColor} offset ${f.outlineOffset})`)
  await a.js(`document.activeElement && document.activeElement.blur(); document.getElementById('bs-278-sample').remove()`)
}

// the real buttons of a view
interface Real { label: string; cls: string; h: number; ratio: number; disabled: boolean; text: boolean }
const REAL = `(() => [...document.querySelectorAll('button.bs-btn')].filter((b) => b.offsetParent && b.getBoundingClientRect().width > 0 && !b.closest('#bs-278-sample')).map((b) => {
  const s = getComputedStyle(b)
  return { label: (b.getAttribute('aria-label') || b.textContent || '').trim().slice(0, 40), cls: b.className, h: b.getBoundingClientRect().height, fg: window.__bsRgb(s.color), behind: window.__bsBehind(b), disabled: b.disabled || b.getAttribute('aria-disabled') === 'true' || parseFloat(s.opacity) < 1, text: (b.textContent || '').trim().length > 0 }
}))()`
async function realButtons(a: RealApp, theme: string, view: string): Promise<void> {
  const rows = await a.js<Array<Omit<Real, 'ratio'> & { fg: string; behind: string }>>(REAL)
  check(rows.length >= 3, `${theme} ${view}: the view shows bs-btn buttons (${rows.length})`)
  const badH = rows.filter((r) => ![24, 28].some((h) => Math.abs(r.h - h) < 0.5) && !(/bs-tutorial-nav/.test(r.cls) && Math.abs(r.h - 32) < 0.5))
  check(badH.length === 0, `${theme} ${view}: every visible button is 24 or 28 px tall (${badH.map((r) => `${r.label} ${r.h}`).join('; ') || rows.length + ' buttons'})`)
  const low = rows.filter((r) => !r.disabled && r.text).map((r) => ({ ...r, ratio: ratio(r.fg, r.behind) })).filter((r) => r.ratio < 4.5)
  check(low.length === 0, `${theme} ${view}: every enabled button label reads at 4.5:1 or more (${low.map((r) => `${r.label} ${r.ratio.toFixed(2)}`).join('; ') || 'all'})`)
}

// one primary per dialog: the newest dialog surface on the page
const DIALOG_PRIMARIES = `(() => {
  const dialogs = [...document.querySelectorAll('[role="dialog"], [aria-modal="true"], .bs-modal-overlay, .bs-library-chooser')].filter((d) => d.offsetParent || getComputedStyle(d).position === 'fixed')
  const d = dialogs[dialogs.length - 1]
  if (!d) return null
  const prim = [...d.querySelectorAll('button.bs-btn--primary')].filter((b) => b.offsetParent)
  const footers = !d.matches('[role="dialog"], [aria-modal="true"]') ? [] : [...d.querySelectorAll('[class*="-actions"], [class*="-footer"]')].map((f) => { const bs = [...f.querySelectorAll(':scope > button')].filter((b) => b.offsetParent); const i = bs.findIndex((b) => b.classList.contains('bs-btn--primary')); return i < 0 ? true : i === bs.length - 1 })
  return { primaries: prim.length, labels: prim.map((b) => (b.textContent || '').trim()), footersOk: footers.every(Boolean), name: d.getAttribute('aria-label') || d.className.split(' ')[0] }
})()`
async function dialog(a: RealApp, theme: string, name: string, open: () => Promise<boolean>, close: () => Promise<void>): Promise<void> {
  const opened = await open()
  await a.sleep(400)
  const r = opened ? await a.js<{ primaries: number; labels: string[]; footersOk: boolean; name: string } | null>(DIALOG_PRIMARIES) : null
  check(r !== null, `${theme}: the ${name} dialog opens (clicked: ${opened})`)
  if (r) {
    check(r.primaries <= 1, `${theme}: ${name}: at most one primary (${r.primaries}: ${r.labels.join(', ') || 'none'})`)
    check(r.footersOk, `${theme}: ${name}: a footer's primary is its last button`)
  }
  await close()
  await a.sleep(300)
}
const escape = async (a: RealApp): Promise<void> => {
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
  await a.sleep(300)
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  await buildFixture(root)
  const a = await launchRealApp(root)
  await a.size(1280, 800)
  await a.js(BEHIND)
  for (const theme of ['lightModern', 'darkModern']) {
    await setTheme(a, theme)
    await a.clickEl(`b => (b.textContent || '').trim() === 'Import and Label'`, '.bs-topbar-tab')
    await sample(a, theme)
    await realButtons(a, theme, 'Import and Label')
    await a.clickEl(`b => (b.textContent || '').trim() === 'My Figures'`, '.bs-topbar-tab')
    await a.sleep(800)
    // open the first figure so the editor toolbar and Finish show
    await a.js(`(() => { const r = document.querySelector('.bs-panel-list-row'); if (r) { r.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); r.click(); r.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })) } return true })()`)
    await a.sleep(1200)
    await realButtons(a, theme, 'My Figures')
    const finish = await a.js<{ h1: number; h2: number; bg: string } | null>(`(() => { const m = document.querySelector('.bs-figure-grid-finish-main'); const r = document.querySelector('.bs-figure-grid-finish-arrow'); return m && r ? { h1: m.getBoundingClientRect().height, h2: r.getBoundingClientRect().height, bg: getComputedStyle(m).backgroundColor } : null })()`)
    check(finish !== null && finish.h1 === finish.h2 && Math.abs(finish.h1 - 28) < 0.5, `${theme}: Finish ▾ is one split button, both parts 28 px (${finish?.h1} / ${finish?.h2})`)
    await a.clickEl(`b => (b.textContent || '').trim() === 'Gallery'`, '.bs-topbar-tab')
    await a.sleep(1200)
    await realButtons(a, theme, 'Gallery')
    await a.clickEl(`b => (b.textContent || '').trim() === 'Import and Label'`, '.bs-topbar-tab')
    await dialog(a, theme, 'Library', () => a.clickEl(`b => b.getAttribute('data-tutorial') === 'library-switch'`, 'button'), async () => { await a.clickEl(`b => b.getAttribute('aria-label') === 'Close'`, '.bs-library-chooser-close'); await escape(a) })
    await dialog(a, theme, 'Settings', () => a.clickEl(`b => b.getAttribute('aria-label') === 'Settings'`, 'button'), () => escape(a))
    await dialog(a, theme, 'Recycle Bin', () => a.clickEl(`b => b.getAttribute('aria-label') === 'Recycle Bin'`, 'button'), () => escape(a))
    await dialog(a, theme, 'tour chooser', () => a.clickEl(`b => b.getAttribute('aria-label') === 'Help'`, 'button'), () => escape(a))
    await dialog(a, theme, 'Search library', () => a.clickEl(`b => b.getAttribute('aria-label') === 'Search library'`, 'button'), () => escape(a))
    await escape(a)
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
  console.log(failures === 0 ? 'verify-visual-buttons: all checks passed' : `verify-visual-buttons: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
