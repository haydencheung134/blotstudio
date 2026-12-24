// Prompt 284 (spec Rev 330 K-10, K-11) in the REAL built app on a SYNTHETIC library in a temp folder (never a user's): the Gallery's selection controls in the top strip.
//   - two figures ticked: `2 selected`, Copy ▾, Save to folder ▾, the star, bin and clear icon buttons sit in the top strip (no bar under the grid), between the search and Sort;
//   - Compare (the `2 figures` view): the controls are still there;
//   - Star / Unstar and Clear are icons with their words as tooltip and accessible name;
//   - Prompt 294 (H-1): the size bar is back to its old length (about 129 px) and grows leftwards: the views and Select / Done keep their x, the left group gives way (search first, then Sort into More)
//   - the search box is about 220 px and wider while focused;
//   - Prompt 290 (G-1..G-3, G-5): three groups, left (search, Sort, Group) | middle (size, views, Select / Done) | right (the selection); the middle never moves (0, 1, 3 selected, search focused, 1280 and 1100 px); no hint text; narrow: the right folds into More ▾;
//   -  at 1100 x 750 nothing is cut off or outside the strip (what does not fit is in `More ▾`), and the menus open below their buttons.
// Needs `npm run build` first.   npm run verify -- --lane 284 --only verify-gallery-topbar --timeout 300
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, drawnTextProblems, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-284-topbar-'))
prepareRealApp(path.join(root, 'ud-normal'))

const log: string[] = []
const pos: string[] = []
let failures = 0
function check(cond: boolean, label: string, detail = ''): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${!cond && detail ? `: ${detail}` : ''}`)
  if (!cond) failures++
}

interface Strip {
  inStrip: boolean
  bottomBar: boolean
  count: string
  buttons: string[]
  overflow: number
  outside: string[]
  level: number
  leftGap: number
  rightGap: number
  order: string[]
  left: Box
  mid: Box
  right: Box
  midCentreOff: number
  hint: boolean
  inRight: boolean
  moreText: string
}
interface Box { x: number; y: number; w: number; h: number }
// the strip: where the selection controls are, what overflows, the gaps either side of the row (centred = about equal)
const strip = (a: RealApp): Promise<Strip> =>
  a.js<Strip>(`(() => {
    const t = document.querySelector('.bs-gallery-toolbar')
    const sel = t && t.querySelector('.bs-gallery-selbar')
    const tr = t.getBoundingClientRect()
    const kids = [...t.children].filter((c) => c.getBoundingClientRect().width > 0)
    const first = kids[0].getBoundingClientRect(), last = kids[kids.length - 1].getBoundingClientRect()
    const outside = [...t.querySelectorAll('button, select, input, label, strong, span')].filter((e) => e.offsetParent && !e.closest('.bs-gallery-savemenu')).filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.left < tr.left - 0.5 || r.right > tr.right + 0.5) }).map((e) => (e.getAttribute('aria-label') || e.textContent || e.tagName).trim().slice(0, 30))
    const cls = (c) => c.classList.contains('bs-gallery-tb-left') ? 'left' : c.classList.contains('bs-gallery-tb-mid') ? 'middle' : c.classList.contains('bs-gallery-tb-right') ? 'right' : c.classList.contains('bs-gallery-searchwrap') ? 'search' : null
    const cls0 = (c) => c.classList.contains('bs-gallery-searchwrap') ? 'search' : c.classList.contains('bs-gallery-selbar') ? 'selection' : c.classList.contains('bs-gallery-glyphs') ? 'views' : c.classList.contains('bs-gallery-more') ? 'more' : (c.textContent || '').trim().split(/\\s/)[0]
    const box = (sel) => { const e = t.querySelector(sel); if (!e) return { x: 0, y: 0, w: 0, h: 0 }; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } }
    const mid = box('.bs-gallery-tb-mid')
    return {
      left: box('.bs-gallery-tb-left'), mid, right: box('.bs-gallery-tb-right'),
      midCentreOff: Math.abs((mid.x + mid.w / 2) - (tr.left + tr.width / 2)),
      hint: /Tick figures to copy/.test(t.textContent || ''),
      inRight: Boolean(sel && sel.closest('.bs-gallery-tb-right')),
      moreText: (t.querySelector('.bs-gallery-moremenu')?.textContent || '').slice(0, 300),
      inStrip: Boolean(sel),
      bottomBar: Boolean(document.querySelector('.bs-gallery-all > .bs-gallery-selbar, .bs-gallery-main > .bs-gallery-selbar')),
      count: (sel?.querySelector('strong')?.textContent || '').trim(),
      buttons: sel ? [...sel.querySelectorAll('button')].map((b) => (b.getAttribute('aria-label') || b.textContent || '').trim()) : [],
      overflow: t.scrollWidth - t.clientWidth,
      outside,
      level: Number(t.getAttribute('data-more-level') || '0'),
      leftGap: Math.round(first.left - tr.left),
      rightGap: Math.round(tr.right - last.right),
      order: kids.map(cls)
    }
  })()`)
const sameBox = (a: Box, b: Box): boolean => Math.abs(a.x - b.x) <= 0.5 && Math.abs(a.y - b.y) <= 0.5 && Math.abs(a.w - b.w) <= 0.5 && Math.abs(a.h - b.h) <= 0.5
const fmt = (b: Box): string => `x ${b.x.toFixed(1)} w ${b.w.toFixed(1)}`
const searchWidth = (a: RealApp): Promise<number> => a.js<number>(`Math.round(document.querySelector('.bs-gallery-toolbar .bs-gallery-searchwrap').getBoundingClientRect().width)`)

// Prompt 294 (H-1): the size bar's length and where it, the window views and Select / Done sit; `old` measures the same strip with the Prompt 290 slider (64 px, no leftward growth) for comparison
interface SizePos { sliderL: number; sliderR: number; sliderW: number; viewsX: number; selectX: number; searchW: number; leftEnd: number }
const sizePos = (a: RealApp): Promise<SizePos> =>
  a.js<SizePos>(`(() => {
    const t = document.querySelector('.bs-gallery-toolbar')
    const sl = t.querySelector('input[type="range"]').getBoundingClientRect()
    const views = t.querySelector('.bs-gallery-glyphs').getBoundingClientRect()
    const sel = t.querySelector('.bs-gallery-selectbtn').getBoundingClientRect()
    const kids = [...t.querySelector('.bs-gallery-tb-left').children].filter((c) => c.getBoundingClientRect().width > 0)
    const leftEnd = Math.max(0, ...kids.map((c) => c.getBoundingClientRect().right))
    return { sliderL: sl.left, sliderR: sl.right, sliderW: sl.width, viewsX: views.left, selectX: sel.left, searchW: t.querySelector('.bs-gallery-searchwrap').getBoundingClientRect().width, leftEnd }
  })()`)
const oldPos = async (a: RealApp): Promise<SizePos> => {
  await a.js(`(() => { const st = document.createElement('style'); st.id = 'bs-old-slider'; st.textContent = '.bs-gallery-control input[type="range"] { width: 64px !important } .bs-gallery-tb-mid > .bs-gallery-control--size { margin-left: 0 !important } .bs-gallery-tb-left { margin-right: 0 !important }'; document.head.appendChild(st) })()`)
  await a.sleep(200)
  const p = await sizePos(a)
  await a.js(`document.getElementById('bs-old-slider')?.remove()`)
  await a.sleep(200)
  return p
}
const sizeChecks = async (a: RealApp, name: string): Promise<void> => {
  const o = await oldPos(a)
  const n = await sizePos(a)
  check(Math.abs(n.sliderW - 129) <= 2, `${name}: the size bar is back to its old length (${n.sliderW.toFixed(1)} px, was ${o.sliderW.toFixed(1)} in Prompt 290)`)
  check(Math.abs(n.viewsX - o.viewsX) <= 1 && Math.abs(n.selectX - o.selectX) <= 1, `${name}: the window views and Select / Done keep their x (views ${o.viewsX.toFixed(1)} -> ${n.viewsX.toFixed(1)}, Select ${o.selectX.toFixed(1)} -> ${n.selectX.toFixed(1)})`)
  check(Math.abs(n.sliderR - o.sliderR) <= 1 && n.sliderL < o.sliderL - 50, `${name}: the size bar's right end stays and its left end moves left (L ${o.sliderL.toFixed(1)} -> ${n.sliderL.toFixed(1)}, R ${o.sliderR.toFixed(1)} -> ${n.sliderR.toFixed(1)})`)
  check(n.leftEnd <= n.sliderL - 1, `${name}: the left group ends before the size bar starts (${n.leftEnd.toFixed(1)} <= ${n.sliderL.toFixed(1)}; search ${n.searchW.toFixed(0)} px)`)
  pos.push(`${name}: slider L ${n.sliderL.toFixed(1)} R ${n.sliderR.toFixed(1)} W ${n.sliderW.toFixed(1)}, views ${n.viewsX.toFixed(1)}, Select ${n.selectX.toFixed(1)}, search ${n.searchW.toFixed(0)} (before: slider L ${o.sliderL.toFixed(1)} W ${o.sliderW.toFixed(1)})`)
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  await buildFixture(root)
  const a = await launchRealApp(root)
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(1280, 800)
  await a.clickEl(`b => (b.textContent || '').trim() === 'Gallery'`)
  check(await a.waitFor(`document.querySelectorAll('.bs-gallery-card[data-figure-id]').length >= 2`, 20000), 'the Gallery shows the fixture figures')

  log.push('1. nothing ticked: the strip as before, centred')
  let s = await strip(a)
  check(!s.inStrip && s.overflow <= 0, `no selection controls, nothing overflows (${JSON.stringify({ order: s.order, overflow: s.overflow })})`)
  check(s.midCentreOff <= 1 && s.left.x < s.mid.x && s.mid.x < s.right.x, `three groups, left | middle | right, the middle at the strip's centre (off by ${s.midCentreOff.toFixed(1)} px; ${s.order.join(' | ')})`)
  check(!s.hint, 'no select hint text in the strip')
  s = await strip(a)
  const mid0 = s.mid
  log.push('     (left children: ' + (await a.js<string>(`[...document.querySelectorAll('.bs-gallery-tb-left > *, .bs-gallery-tb-mid > *')].map((e) => (e.className || e.tagName).toString().slice(0, 24) + '=' + Math.round(e.getBoundingClientRect().width)).join(', ')`)) + ')')
  pos.push(`1280 / 0 selected: left ${fmt(s.left)}, middle ${fmt(s.mid)}, right ${fmt(s.right)}`)
  await sizeChecks(a, '1280 / 0 selected')
  const narrow = await searchWidth(a)
  check(narrow >= 118 && narrow <= 230, `the search box is 120 to 220 px: it shortens to leave the sides room (${narrow})`)
  await a.js(`document.querySelector('.bs-gallery-toolbar .bs-gallery-search')?.focus()`)
  await a.sleep(300)
  const wide = await searchWidth(a)
  check(wide >= narrow, `the search box does not shrink while focused; it widens as far as the left group has room (${narrow} -> ${wide} px)`)
  s = await strip(a)
  check(s.overflow <= 0 && s.outside.length === 0, `focused: nothing outside the strip (${s.outside.join(', ')}; level ${s.level})`)
  check(sameBox(s.mid, mid0), `the middle group does not move while the search widens (${fmt(mid0)} -> ${fmt(s.mid)})`)
  await a.js(`document.activeElement && document.activeElement.blur()`)
  await a.sleep(300)

  log.push('2. two figures ticked')
  await a.js(`[...document.querySelectorAll('.bs-gallery-check')].slice(0, 2).forEach((b) => b.click())`)
  await a.sleep(500)
  s = await strip(a)
  check(s.inStrip && !s.bottomBar && s.count === '2 selected', `the selection controls are in the top strip, none under the grid (${s.count}; ${s.buttons.join(' | ')})`)
  check(s.inRight && s.right.x > s.mid.x + s.mid.w - 1, `the selection details are the right group (${fmt(s.right)})`)
  check(sameBox(s.mid, mid0), `the middle group did not move with 2 selected (${fmt(mid0)} -> ${fmt(s.mid)})`)
  check(!s.hint, 'no hint text with figures selected')
  pos.push(`1280 / 2 selected: left ${fmt(s.left)}, middle ${fmt(s.mid)}, right ${fmt(s.right)}`)
  // Prompt 287: Copy and Save are named by their aria-label (icon + word + ▾)
  for (const name of ['Copy', 'Save to folder', 'Star', 'Move to Recycle Bin', 'Clear']) check(s.buttons.includes(name), `the strip has ${name}`)
  const icons = await a.js<Array<{ name: string; title: string; text: string }>>(`[...document.querySelectorAll('.bs-gallery-selbar [data-selbar="star"], .bs-gallery-selbar [data-selbar="trash"], .bs-gallery-selbar [data-selbar="clear"]')].map((b) => ({ name: b.getAttribute('aria-label'), title: b.title, text: (b.textContent || '').trim() }))`)
  check(icons.length === 3 && icons.every((i) => i.name && i.title && i.text.length <= 1), `Star, Move to Recycle Bin and Clear are icons with a tooltip and an accessible name (${JSON.stringify(icons)})`)
  check(s.overflow <= 0 && s.outside.length === 0, `1280 x 800: nothing outside the strip (level ${s.level}; ${s.outside.join(', ')})`)
  await a.clickEl(`b => (b.textContent || '').trim() === 'Copy ▾'`, '.bs-gallery-selbar button')
  const below = await a.js<boolean>(`(() => { const m = document.querySelector('.bs-gallery-selbar .bs-gallery-savemenu'); const t = document.querySelector('.bs-gallery-toolbar'); return Boolean(m) && m.getBoundingClientRect().top >= t.getBoundingClientRect().top + 10 })()`)
  check(below, 'Copy ▾ opens below its button')
  await a.clickEl(`b => (b.textContent || '').trim() === 'Copy ▾'`, '.bs-gallery-selbar button')

  log.push('2b. 1 and 3 selected, search focused')
  const boxes: Array<[string, Box]> = []
  await a.js(`[...document.querySelectorAll('.bs-gallery-check')].slice(1, 2).forEach((b) => b.click())`) // untick the second: 1 selected
  await a.sleep(400)
  s = await strip(a)
  boxes.push([`${s.count}`, s.mid])
  pos.push(`1280 / 1 selected: left ${fmt(s.left)}, middle ${fmt(s.mid)}, right ${fmt(s.right)}`)
  await sizeChecks(a, '1280 / 1 selected')
  await a.js(`[...document.querySelectorAll('.bs-gallery-check')].slice(1, 3).forEach((b) => b.click())`) // tick two more: 3 selected
  await a.sleep(400)
  s = await strip(a)
  boxes.push([`${s.count}`, s.mid])
  await a.js(`document.querySelector('.bs-gallery-toolbar .bs-gallery-search')?.focus()`)
  await a.sleep(300)
  s = await strip(a)
  boxes.push([`${s.count}, search focused`, s.mid])
  await a.js(`document.activeElement && document.activeElement.blur()`)
  await a.sleep(300)
  for (const [name, b] of boxes) check(sameBox(b, mid0), `middle group identical with ${name} (${fmt(b)} vs ${fmt(mid0)})`)
  await a.js(`[...document.querySelectorAll('.bs-gallery-check')].forEach((b) => { if (b.classList.contains('is-on')) b.click() })`)
  await a.sleep(300)
  await a.js(`[...document.querySelectorAll('.bs-gallery-check')].slice(0, 2).forEach((b) => b.click())`) // back to 2 for the Compare step
  await a.sleep(400)

  log.push('3. Compare (2 figures)')
  await a.clickEl(`b => b.getAttribute('aria-label') === '2 figures'`, '.bs-gallery-glyphs button')
  await a.sleep(1200)
  const compare = await a.js<boolean>(`Boolean(document.querySelector('.bs-gallery-slot, .bs-gallery-slots'))`)
  s = await strip(a)
  check(compare && s.inStrip && s.count === '2 selected', `Compare shows the selection controls (${s.count}; slots ${compare})`)
  await a.clickEl(`b => b.getAttribute('aria-label') === 'All figures'`, '.bs-gallery-glyphs button')
  await a.sleep(800)

  const shots = process.env['BS284_SHOTS'] // optional: a folder for pictures of the strip (for a person to look at)
  if (shots) await a.shot(path.join(shots, 'topbar-1280.png'), { x: 0, y: 0, width: 1280, height: 140 })
  log.push('4. 1100 x 750')
  await a.size(1100, 750)
  await a.sleep(600)
  s = await strip(a)
  check(s.level >= 1 && s.mid.w > 0, `at 1100 px the right group is folded into More ▾ (level ${s.level})`)
  check(s.inStrip === false && !s.hint, 'the selection buttons are not inline at 1100 px (they are in More ▾)')
  pos.push(`1100 / 2 selected: left ${fmt(s.left)}, middle ${fmt(s.mid)}, right ${fmt(s.right)}`)
  await a.js(`[...document.querySelectorAll('.bs-gallery-check')].forEach((b) => { if (b.classList.contains('is-on')) b.click() })`)
  await a.sleep(500)
  const none1100 = await strip(a)
  pos.push(`1100 / 0 selected: left ${fmt(none1100.left)}, middle ${fmt(none1100.mid)}, right ${fmt(none1100.right)}`)
  await sizeChecks(a, '1100 / 0 selected')
  check(sameBox(none1100.mid, s.mid), `the middle does not move at 1100 px between 0 and 2 selected (${fmt(s.mid)} vs ${fmt(none1100.mid)})`)
  await a.js(`[...document.querySelectorAll('.bs-gallery-check')].slice(0, 1).forEach((b) => b.click())`)
  await a.sleep(500)
  await sizeChecks(a, '1100 / 1 selected')
  await a.js(`[...document.querySelectorAll('.bs-gallery-check')].slice(1, 2).forEach((b) => b.click())`)
  await a.sleep(500)
  s = await strip(a)
  check(s.overflow <= 0 && s.outside.length === 0, `nothing is cut off or outside the strip (level ${s.level}; ${s.order.join(' | ')}; ${s.outside.join(', ')})`)
  const textProblems = await drawnTextProblems(a, '.bs-gallery-toolbar')
  check(textProblems.length === 0, 'the strip\'s words: 12 px or larger, 4.5:1, nothing cut off', textProblems.join('; '))
  if (s.level > 0) {
    await a.clickEl(`b => (b.textContent || '').trim() === 'More ▾'`, '.bs-gallery-toolbar button')
    const more = await a.js<string[]>(`[...document.querySelectorAll('.bs-gallery-moremenu label, .bs-gallery-moremenu button')].map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim().split('\\n')[0].slice(0, 30))`)
    log.push(`     (More ▾ at 1100 px, level ${s.level}: ${more.join(' | ')})`)
    if (shots) await a.shot(path.join(shots, 'topbar-1100-more.png'), { x: 0, y: 0, width: 1100, height: 360 })
    const inWindow = await a.js<boolean>(`(() => { const m = document.querySelector('.bs-gallery-moremenu'); if (!m) return false; const r = m.getBoundingClientRect(); return r.left >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight })()`)
    check(more.length > 0 && inWindow, 'More ▾ holds the rest and stays inside the window')
    check(/2 selected/.test(await a.js<string>(`document.querySelector('.bs-gallery-moremenu')?.textContent || ''`)) && /Deselect/.test(await a.js<string>(`document.querySelector('.bs-gallery-moremenu')?.textContent || ''`)), 'More ▾ holds the selection details (2 selected ... Deselect)')
    await a.clickEl(`b => (b.textContent || '').trim() === 'More ▾'`, '.bs-gallery-toolbar button')
  }
  await a.js(`document.querySelector('.bs-gallery-toolbar .bs-gallery-search')?.focus()`)
  await a.sleep(300)
  s = await strip(a)
  check(s.overflow <= 0 && s.outside.length === 0, `1100 px, search focused: nothing outside the strip (level ${s.level}; ${s.outside.join(', ')})`)
  check(sameBox(s.mid, none1100.mid), `1100 px, search focused: the middle did not move (${fmt(s.mid)})`)
  await a.js(`document.activeElement && document.activeElement.blur()`)
  log.push('     positions: ' + pos.join(' // '))
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-gallery-topbar: all checks passed' : `verify-gallery-topbar: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
