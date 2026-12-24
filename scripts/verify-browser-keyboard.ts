// Prompt 261 (spec Rev 322 Q-5, Q-6) in the REAL built app on a SYNTHETIC library in a temp folder (never a user's), the row keyboard of both browsers:
//   the image browser (Import and Label) and My Figures, each driven with real key presses (sendInputEvent) on a row the test clicked:
//   Up / Down move the selection and the focus (one Tab stop: only the selected row has tabindex 0), Shift+Down extends it, Right / Left open / close a folder and go to its
//   first child / back to the folder, Enter opens (a folder opens / closes, an image opens, a figure opens; an arrow alone does not open a figure), F2 starts the rename,
//   keys typed in the rename box do nothing to the rows, Delete removes the row (as the menu's Delete) and Ctrl+Z brings it back; the focus ring shows for the keyboard
//   at 3:1 or more against the row. My Figures `+ New folder` (Q-6) creates a folder inside the selected folder and starts its rename.
//   A second app run (a review package, view only; started by this file with BS261_SESSION=package): the keys do nothing, and My Figures has no `+ New folder`.
// Needs `npm run build` first.   npm run verify -- --lane 261 --only browser-keyboard --timeout 300
import { app } from 'electron'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture, preparePackageSession } from './helpers/qaFixture'
import { buildProblem, contrastRatio, launchRealApp, parseColour, prepareRealApp, type RealApp } from './helpers/realApp'
import { completeTokens, resolveTheme, THEME_TOKEN_NAMES } from '../src/shared/themes'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createFolder, moveItem, renameItem } from '../src/main/db/filesystemRepository'

const SESSION = process.env['BS261_SESSION'] ?? 'normal'
const root = fs.mkdtempSync(path.join(os.tmpdir(), `bs-261-keys-${SESSION}-`))
prepareRealApp(path.join(root, SESSION === 'package' ? 'ud-package' : 'ud-normal'))

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string, detail = ''): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${!cond && detail ? `: ${detail}` : ''}`)
  if (!cond) failures++
}

const ALPHA = 'Alpha folder'
const ALPHA_CHILD = 'Alpha child'
const DELETE_ME = 'Delete me'

interface Browser {
  label: string
  rows: string // a selector for the item rows of this browser
}
const IMAGES: Browser = { label: 'image browser', rows: '.bs-fstree .bs-tree-row[data-tree-name]' }
const FIGURES: Browser = { label: 'My Figures', rows: '.bs-panel-list .bs-panel-list-row:not(.bs-panel-list-row--empty-folder)' }

// in the page: the name of a row of either browser
const NAME_FN = `(r) => r ? (r.getAttribute('data-tree-name') ?? ((r.querySelector('.bs-panel-list-name') || {}).textContent || '').trim()) : null`
interface State {
  names: string[]
  active: string | null
  activeIsRow: boolean
  selected: string[]
  tabStops: string[]
  renameBox: boolean
  focusVisible: boolean
}
const state = (a: RealApp, b: Browser): Promise<State> => a.js<State>(`(() => {
  const name = ${NAME_FN}
  const rows = [...document.querySelectorAll(${JSON.stringify(b.rows)})].filter((r) => r.offsetParent)
  const act = document.activeElement
  const row = act && act.closest ? act.closest(${JSON.stringify(b.rows)}) : null
  return {
    names: rows.map(name),
    active: name(row),
    activeIsRow: row !== null && row === act,
    selected: rows.filter((r) => /--selected/.test(r.className)).map(name),
    tabStops: rows.filter((r) => r.getAttribute('tabindex') === '0').map(name),
    renameBox: !!(act && act.tagName === 'INPUT' && act.closest(${JSON.stringify(b.rows)})),
    focusVisible: row !== null && row === act && row.matches(':focus-visible')
  }
})()`)
const rowExpr = (b: Browser, name: string): string => `[...document.querySelectorAll(${JSON.stringify(b.rows)})].find((r) => (${NAME_FN})(r) === ${JSON.stringify(name)})`

async function key(a: RealApp, keyCode: string, modifiers: Array<'shift' | 'control'> = []): Promise<void> {
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
  await a.sleep(350)
}
// a real mouse click on the row's Edited cell (not the triangle, icon or name)
async function clickRow(a: RealApp, b: Browser, name: string): Promise<boolean> {
  const at = await a.js<{ x: number; y: number } | null>(`(() => { const r = ${rowExpr(b, name)}; if (!r) return null; r.scrollIntoView({ block: 'nearest' }); const c = r.querySelector('.bs-tree-cell--edited') || r; const q = c.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 } })()`)
  if (!at) return false
  const p = { x: Math.round(at.x), y: Math.round(at.y) }
  a.win.webContents.sendInputEvent({ type: 'mouseMove', ...p })
  a.win.webContents.sendInputEvent({ type: 'mouseDown', ...p, button: 'left', clickCount: 1 })
  a.win.webContents.sendInputEvent({ type: 'mouseUp', ...p, button: 'left', clickCount: 1 })
  await a.sleep(600)
  return true
}
// Up / Down until the focused row is `name` (at most 12 presses)
async function goTo(a: RealApp, b: Browser, name: string): Promise<boolean> {
  for (let i = 0; i < 12; i++) {
    const s = await state(a, b)
    if (s.active === name) return true
    const from = s.names.indexOf(s.active ?? '')
    const to = s.names.indexOf(name)
    if (from < 0 || to < 0) return false
    await key(a, to > from ? 'Down' : 'Up')
  }
  return (await state(a, b)).active === name
}
async function ringContrast(a: RealApp): Promise<number> {
  const c = await a.js<{ ring: string; bg: string; style: string }>(`(() => { const r = document.activeElement; const cs = getComputedStyle(r); let bg = 'rgba(0, 0, 0, 0)'; for (let e = r; e; e = e.parentElement) { const b = getComputedStyle(e).backgroundColor; if (!/rgba\\(0, 0, 0, 0\\)|transparent/.test(b)) { bg = b; break } } return { ring: cs.outlineColor, bg, style: cs.outlineStyle + ' ' + cs.outlineWidth } })()`)
  log.push(`  info focus ring ${c.style} ${c.ring} on ${c.bg}`)
  if (!/solid|auto/.test(c.style)) return 0
  return contrastRatio(parseColour(c.ring), parseColour(c.bg))
}
const archived = (a: RealApp, name: string): Promise<boolean> =>
  a.js<boolean>(`(async () => { const rows = await window.api.filesystem.list(); return !rows.some((r) => r.name === ${JSON.stringify(name)}) })()`)

// the part both browsers share: arrows, Shift, Left / Right, Enter on a folder, F2 + the rename box, Delete + Ctrl+Z
async function commonPart(a: RealApp, b: Browser, start: string): Promise<void> {
  log.push(`(${b.label})`)
  check(await clickRow(a, b, start), `${b.label}: a click on the row "${start}"`)
  let s = await state(a, b)
  check(s.activeIsRow && s.active === start, `${b.label}: the clicked row has the focus (${s.active})`)
  check(s.tabStops.length === 1 && s.tabStops[0] === start, `${b.label}: one Tab stop, the selected row (tabindex 0 on: ${s.tabStops.join(', ')})`)
  const i = s.names.indexOf(start)
  await key(a, i > 0 ? 'Up' : 'Down')
  s = await state(a, b)
  const moved = s.names[i > 0 ? i - 1 : i + 1]
  // (My Figures draws the OPEN figure with the selected look too, as before: there the clicked row stays highlighted while it is the open figure)
  check(s.active === moved && s.activeIsRow && s.selected.includes(moved) && (b === FIGURES || !s.selected.includes(start)), `${b.label}: ${i > 0 ? 'Up' : 'Down'} moves the selection and the focus to "${moved}"`, JSON.stringify(s))
  check(s.tabStops.length === 1 && s.tabStops[0] === moved, `${b.label}: the Tab stop follows the selection (${s.tabStops.join(', ')})`)
  check(s.focusVisible, `${b.label}: the keyboard focus shows the focus ring (:focus-visible)`)
  const ratio = await ringContrast(a)
  check(ratio >= 3, `${b.label}: the focus ring is at 3:1 or more against the row (${ratio.toFixed(2)}:1)`)
  // Shift+Down extends the selection (both browsers have multi-select)
  const s0 = await state(a, b)
  const j = s0.names.indexOf(s0.active ?? '')
  if (j >= 0 && j + 1 < s0.names.length) {
    await key(a, 'Down', ['shift'])
    s = await state(a, b)
    check(s.selected.length === 2 && s.selected.includes(s0.names[j]) && s.selected.includes(s0.names[j + 1]) && s.active === s0.names[j + 1], `${b.label}: Shift+Down extends the selection (${s.selected.join(', ')})`)
    await key(a, 'Up')
  }
  // Left / Right / Enter on a folder
  check(await goTo(a, b, ALPHA), `${b.label}: Up / Down reach "${ALPHA}"`)
  s = await state(a, b)
  check(!s.names.includes(ALPHA_CHILD), `${b.label}: "${ALPHA}" starts closed`)
  await key(a, 'Right')
  s = await state(a, b)
  check(s.names.includes(ALPHA_CHILD) && s.active === ALPHA, `${b.label}: Right opens the folder (the focus stays on it)`)
  await key(a, 'Right')
  s = await state(a, b)
  const firstChild = s.names[s.names.indexOf(ALPHA) + 1]
  check(s.active === firstChild && s.activeIsRow, `${b.label}: Right on an open folder goes to its first child ("${s.active}")`)
  await key(a, 'Left')
  s = await state(a, b)
  check(s.active === ALPHA && s.names.includes(ALPHA_CHILD), `${b.label}: Left on a child goes to its folder (as in File Explorer)`)
  await key(a, 'Left')
  s = await state(a, b)
  check(s.active === ALPHA && !s.names.includes(ALPHA_CHILD), `${b.label}: Left on an open folder closes it`)
  await key(a, 'Return')
  s = await state(a, b)
  check(s.names.includes(ALPHA_CHILD), `${b.label}: Enter on a folder opens it`)
  await key(a, 'Return')
  s = await state(a, b)
  check(!s.names.includes(ALPHA_CHILD) && s.active === ALPHA, `${b.label}: Enter again closes it`)
  // F2: the rename box; keys typed in it do nothing to the rows
  check(await goTo(a, b, DELETE_ME), `${b.label}: Up / Down reach "${DELETE_ME}"`)
  await key(a, 'F2')
  s = await state(a, b)
  check(s.renameBox, `${b.label}: F2 starts the rename (the rename box has the focus)`)
  const before = s.selected.join('|')
  await key(a, 'Down')
  await key(a, 'Delete')
  await key(a, 'F2')
  s = await state(a, b)
  check(s.renameBox && s.selected.join('|') === before && !(await archived(a, DELETE_ME)), `${b.label}: Down, Delete and F2 in the rename box do nothing to the rows (still renaming "${DELETE_ME}", nothing deleted)`)
  await key(a, 'Escape')
  s = await state(a, b)
  check(!s.renameBox && s.names.includes(DELETE_ME), `${b.label}: Esc leaves the rename box, the name unchanged`)
  // Delete (as the menu's Delete: to the Recycle Bin, one undo step), then Ctrl+Z
  await clickRow(a, b, DELETE_ME)
  await key(a, 'Delete')
  await a.sleep(500)
  s = await state(a, b)
  check(!s.names.includes(DELETE_ME) && (await archived(a, DELETE_ME)), `${b.label}: Delete removes "${DELETE_ME}" (as the menu's Delete)`)
  await key(a, 'Z', ['control'])
  const back = await a.waitFor(`${rowExpr(b, DELETE_ME)}`, 6000)
  check(back, `${b.label}: Ctrl+Z brings "${DELETE_ME}" back`)
}

async function normalSession(): Promise<void> {
  const fixture = await buildFixture(root)
  const db = openOrCreateProjectDatabase(fixture.library)
  try {
    const mk = (name: string, parent: string | null): string => {
      const f = createFolder(db, parent)
      renameItem(db, f.id, name)
      return f.id
    }
    const alpha = mk(ALPHA, null)
    mk(ALPHA_CHILD, alpha)
    mk(DELETE_ME, null)
    const actin = (db.prepare("SELECT id FROM filesystem_items WHERE type = 'image' AND name LIKE 'Actin%'").get() as { id: string }).id
    moveItem(db, actin, alpha)
  } finally {
    db.close()
  }
  const a = await launchRealApp(root)
  await a.size(1280, 800)
  a.win.focus()
  a.win.webContents.focus()

  // ---- the image browser
  await a.clickEl(`b => b.getAttribute('data-tutorial') === 'tab-uploadAndLabel' || (b.textContent || '').trim() === 'Import and Label'`)
  check(await a.waitFor(`${rowExpr(IMAGES, ALPHA)} && ${rowExpr(IMAGES, DELETE_ME)}`, 15000), 'the image browser lists the folders')
  const phospho = await a.js<string | null>(`(() => { const r = [...document.querySelectorAll(${JSON.stringify(IMAGES.rows)})].find((x) => (x.getAttribute('data-tree-name') || '').startsWith('Phospho')); return r ? r.getAttribute('data-tree-name') : null })()`)
  check(phospho !== null, `the image browser lists the image (${phospho})`)
  await commonPart(a, IMAGES, phospho ?? DELETE_ME)
  // Enter on an image opens it
  await clickRow(a, IMAGES, DELETE_ME)
  check(await goTo(a, IMAGES, phospho ?? ''), `image browser: Up / Down reach "${phospho}"`)
  await key(a, 'Return')
  check(await a.waitFor(`document.querySelector('.bs-image-canvas')`, 8000), 'image browser: Enter on an image opens it (the image canvas shows)')

  // ---- My Figures
  await a.clickEl(`b => (b.textContent || '').trim() === 'My Figures'`)
  check(await a.waitFor(`${rowExpr(FIGURES, ALPHA)} && ${rowExpr(FIGURES, 'Figure 3 - For the reviewer')}`, 15000), 'My Figures lists the folders and the figures')
  await commonPart(a, FIGURES, 'Figure 2 - Quantification')
  // Enter on a figure opens it; an arrow alone only moves the selection
  check(await clickRow(a, FIGURES, 'Figure 2 - Quantification'), 'My Figures: a click opens Figure 2')
  await a.sleep(1500)
  check(await goTo(a, FIGURES, 'Figure 3 - For the reviewer'), 'My Figures: Up / Down reach Figure 3')
  const openBefore = await a.js<boolean>(`/--open/.test((${rowExpr(FIGURES, 'Figure 2 - Quantification')}).className)`)
  check(openBefore, 'My Figures: an arrow press does not open the figure (Figure 2 is still the open one)')
  // Rev 326 A-3 (Prompt 270): the open figure is a thin accent bar at the left edge; the selected row has the full highlight - two looks, in both themes
  for (const themeId of ['lightModern', 'darkModern']) {
    const theme = resolveTheme(themeId, false)
    const tokens = completeTokens(theme)
    const entries = THEME_TOKEN_NAMES.map((name) => [`--bs-${name}`, tokens[name]])
    await a.js(`(() => { const root = document.documentElement; for (const [k, v] of ${JSON.stringify(entries)}) root.style.setProperty(k, v); root.style.colorScheme = ${JSON.stringify(theme.type)} })()`)
    await a.sleep(300)
    const look = await a.js<{ openCls: string; selCls: string; bar: string; barW: string; openBg: string; selBg: string; selBar: string; listBg: string }>(`(() => {
      const open = ${rowExpr(FIGURES, 'Figure 2 - Quantification')}
      const sel = ${rowExpr(FIGURES, 'Figure 3 - For the reviewer')}
      let listBg = 'rgba(0, 0, 0, 0)'
      for (let e = open; e; e = e.parentElement) { const b = getComputedStyle(e).backgroundColor; if (!/rgba\\(0, 0, 0, 0\\)|transparent/.test(b)) { listBg = b; break } }
      const ob = getComputedStyle(open, '::before')
      return { openCls: open.className, selCls: sel.className, bar: ob.backgroundColor, barW: ob.width, openBg: getComputedStyle(open).backgroundColor, selBg: getComputedStyle(sel).backgroundColor, selBar: getComputedStyle(sel, '::before').content, listBg }
    })()`)
    const barVsRow = contrastRatio(parseColour(look.bar), parseColour(look.listBg))
    log.push(`  info A-3 ${themeId}: bar ${look.bar} (${look.barW}) on row ${look.listBg} = ${barVsRow.toFixed(2)}:1; selected highlight ${look.selBg}`)
    check(/--open/.test(look.openCls) && !/--selected/.test(look.openCls) && /--selected/.test(look.selCls) && !/--open/.test(look.selCls), `A-3 (${themeId}): the open row and the selected row carry different looks`)
    check(look.selBar === 'none' && parseFloat(look.barW) >= 2 && parseFloat(look.barW) <= 4, `A-3 (${themeId}): the open row has a thin bar; the selected row has the highlight and no bar`)
    check(barVsRow >= 3, `A-3 (${themeId}): the accent bar is at least 3:1 against the row (${barVsRow.toFixed(2)}:1)`)
  }
  await a.js(`(() => { const root = document.documentElement; for (const [k, v] of ${JSON.stringify(THEME_TOKEN_NAMES.map((name) => [`--bs-${name}`, completeTokens(resolveTheme('lightModern', false))[name]]))}) root.style.setProperty(k, v); root.style.colorScheme = 'light' })()`)
  await key(a, 'Return')
  await a.sleep(1500)
  const after = await state(a, FIGURES)
  check(after.selected.length === 1 && after.selected[0] === 'Figure 3 - For the reviewer', `My Figures: Enter opens Figure 3 (selected / open rows: ${after.selected.join(', ')})`)

  // ---- My Figures `+ New folder` (Q-6)
  log.push('(My Figures + New folder)')
  const button = await a.js<{ label: string; sameLook: boolean } | null>(`(() => { const b = document.querySelector('.bs-panel-list .bs-fstree-new-folder'); if (!b || !b.offsetParent) return null; return { label: b.textContent.trim(), sameLook: b.closest('.bs-fstree-toolbar') !== null } })()`)
  check(button !== null && button.label === '+ New folder' && button.sameLook, `My Figures has \`+ New folder\` in its search row, as the image browser (${JSON.stringify(button)})`)
  const cut = await a.js<boolean>(`(() => { const b = document.querySelector('.bs-panel-list .bs-fstree-new-folder'); const p = document.querySelector('.bs-panel-list').getBoundingClientRect(); const q = b.getBoundingClientRect(); return q.right <= p.right + 0.5 && b.scrollWidth <= b.clientWidth + 1 })()`)
  check(cut, 'My Figures: `+ New folder` is not cut off at the default pane width')
  await clickRow(a, FIGURES, ALPHA) // selects the folder (and opens it)
  await a.clickEl(`b => b.classList.contains('bs-fstree-new-folder') && b.closest('.bs-panel-list') !== null`, 'button')
  await a.sleep(800)
  const made = await a.js<{ inAlpha: boolean; renaming: boolean }>(`(async () => {
    const rows = await window.api.filesystem.list()
    const alpha = rows.find((r) => r.name === ${JSON.stringify(ALPHA)})
    const act = document.activeElement
    return { inAlpha: rows.some((r) => r.type === 'folder' && r.name === 'New Folder' && r.parent_id === alpha.id), renaming: !!(act && act.tagName === 'INPUT' && act.closest('.bs-panel-list-row')) }
  })()`)
  check(made.inAlpha, 'My Figures `+ New folder`: the new folder is inside the selected folder')
  check(made.renaming, 'My Figures `+ New folder`: its rename starts at once (the rename box has the focus)')
  await key(a, 'Escape')
  await a.sleep(1000)
}

async function packageSession(): Promise<void> {
  const fixture = await buildFixture(root)
  await preparePackageSession(fixture)
  const a = await launchRealApp(root)
  await a.size(1280, 800)
  a.win.focus()
  a.win.webContents.focus()
  const status = await a.js<{ reviewPackage: { name: string } | null }>('window.api.library.getStatus()')
  check(status.reviewPackage !== null, 'package: the review package is open (view only)')
  check(await a.waitFor(`document.querySelectorAll(${JSON.stringify(IMAGES.rows)}).length > 1`, 15000), 'package: the image browser lists the package')
  const names = (await state(a, IMAGES)).names
  check(await clickRow(a, IMAGES, names[0]), `package: a click on "${names[0]}"`)
  await key(a, 'Down')
  await key(a, 'F2')
  await key(a, 'Delete')
  let s = await state(a, IMAGES)
  check(s.selected.join('|') === names[0] && !s.renameBox && s.names.join('|') === names.join('|'), `package, image browser: Down, F2 and Delete do nothing (${JSON.stringify(s.selected)}, rename box ${s.renameBox})`)
  await a.clickEl(`b => (b.textContent || '').trim() === 'My Figures'`)
  check(await a.waitFor(`${rowExpr(FIGURES, 'Figure 3 - For the reviewer')}`, 15000), 'package: My Figures lists the figure')
  check(await a.js<boolean>(`!document.querySelector('.bs-panel-list .bs-fstree-new-folder')`), 'package: My Figures has no `+ New folder` (view only)')
  check(await clickRow(a, FIGURES, 'Figure 3 - For the reviewer'), 'package: a click on Figure 3')
  await a.sleep(1500)
  await key(a, 'F2')
  await key(a, 'Delete')
  s = await state(a, FIGURES)
  check(!s.renameBox && s.names.includes('Figure 3 - For the reviewer'), 'package, My Figures: F2 and Delete do nothing')
  await a.sleep(800)
}

async function main(): Promise<void> {
  try {
    const problem = buildProblem()
    if (problem) check(false, `the real app can be started: ${problem}`)
    else if (SESSION === 'package') await packageSession()
    else await normalSession()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  if (SESSION === 'normal' && failures === 0) {
    // the review package is its own app run: this process starts it and reads its result
    const env: NodeJS.ProcessEnv = { ...process.env, BS261_SESSION: 'package' }
    delete env['ELECTRON_RUN_AS_NODE']
    const child = spawnSync(process.execPath, [__filename], { env, encoding: 'utf8', timeout: 150000, windowsHide: true })
    const out = `${child.stdout ?? ''}${child.stderr ?? ''}`
    const lines = out.split(/\r?\n/).filter((l) => /^\s+(ok|FAIL) /.test(l))
    log.push('(review package)', ...lines)
    if (child.status !== 0 || lines.length === 0 || lines.some((l) => /FAIL/.test(l))) {
      if (lines.length === 0) log.push(`  FAIL the package session did not finish cleanly (exit ${child.status}): ${out.slice(-600)}`)
      failures++
    }
  }
  console.log(log.join('\n'))
  if (SESSION === 'normal') console.log(failures === 0 ? 'verify-browser-keyboard: all checks passed' : `verify-browser-keyboard: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
