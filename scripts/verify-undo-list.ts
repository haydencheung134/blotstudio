// Prompt 282 (K-2, spec Rev 330) - the Undo / Redo ▾ lists in the REAL built app on a synthetic library:
//   1. a figure open in the figure editor takes 12 edits (the same IPC calls the editor makes: cell text, style fields, borders, column width, spacing, rename);
//      the Undo ▾ lists exactly 10 entries, newest first, each with its plain-words name;
//   2. choosing the 3rd entry undoes 3 steps in one go (one toast `Undid 3 actions`): the figure equals its state before those 3 edits; the list closes;
//   3. the Redo ▾ then lists those 3 (the next to redo first); the lists are menus (arrows move, Esc closes);
//   4. a review package (a second app run, started by this file with BS282_SESSION=package): both Undo and Redo, main parts and ▾, are disabled.
// Needs `npm run build` first (level 0 does it).
import { app } from 'electron'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createBlankPanel } from '../src/main/db/figurePanelRepository'
import { buildFixture, preparePackageSession } from './helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'

const SESSION = process.env['BS282_SESSION'] ?? 'normal'
const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), `bs-282-undo-${SESSION}-`))
prepareRealApp(path.join(root, SESSION === 'package' ? 'ud-package' : 'ud-normal'))

const FIGURE = 'Undo list figure'

// the figure's content as the app stores it, without the edit times
async function snapshot(a: RealApp, panelId: string): Promise<string> {
  return a.js<string>(`Promise.all([window.api.figurePanels.get(${JSON.stringify(panelId)})]).then(([c]) => JSON.stringify(c, (k, v) => (/(_at|At)$/.test(k) ? undefined : v)))`)
}

interface MenuState {
  open: boolean
  names: string[]
  focused: number
}
const menuState = (kind: 'undo' | 'redo'): string => `(() => {
  const wrap = document.querySelector('[data-history-split="${kind}"]')
  const menu = wrap ? wrap.querySelector('[role="menu"]') : null
  const items = menu ? [...menu.querySelectorAll('[role="menuitem"]')] : []
  return { open: Boolean(menu), names: items.map((e) => (e.textContent || '').trim()), focused: items.indexOf(document.activeElement) }
})()`
const arrow = (kind: 'undo' | 'redo'): string => `[data-history-split="${kind}"] .bs-topbar-history-arrow`
async function key(a: RealApp, keyCode: string): Promise<void> {
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode })
  await a.sleep(200)
}

async function normalSession(): Promise<void> {
  const fixture = await buildFixture(root)
  const db = openOrCreateProjectDatabase(fixture.library)
  let panelId: string
  try {
    panelId = createBlankPanel(db, { parentId: null, title: FIGURE, numLanes: 3, notes: '', tagNames: [] }).id
  } finally {
    db.close()
  }
  const a = await launchRealApp(root)
  await a.clickEl(`(b) => b.getAttribute('data-label') === 'My Figures'`)
  await a.sleep(800)
  const opened = await a.js<boolean>(`(() => { const rows = [...document.querySelectorAll('.bs-tree-cell--name')].filter((e) => (e.textContent || '').trim() === ${JSON.stringify(FIGURE)}); if (!rows[0]) return false; rows[0].click(); return true })()`)
  await a.sleep(1800)
  check(opened && (await a.js<boolean>(`Boolean(document.querySelector('.bs-figure-grid-canvas'))`)), `the figure "${FIGURE}" opens in the figure editor`)

  const cells = await a.js<string[]>(`window.api.figurePanels.get(${JSON.stringify(panelId)}).then((c) => { const first = c.rows[0].id; return c.cells.filter((x) => x.row_id === first).sort((p, q) => p.column_start - q.column_start).map((x) => x.id) })`)
  const [c0, c1] = cells
  const p = JSON.stringify(panelId)
  const patch = (ids: string[], value: Record<string, unknown>): string => `window.api.figurePanels.applyCellStylePatch(${JSON.stringify(ids)}, ${JSON.stringify(JSON.stringify(value))})`
  // twelve edits, oldest first, with the name each one must carry in the list
  const edits: Array<{ call: string; name: string }> = [
    { call: `window.api.figurePanels.updateCellText(${JSON.stringify(c0)}, 'First', '[]', '[]')`, name: 'Edit cell text' },
    { call: patch([c0], { fontWeight: 'bold' }), name: 'Bold' },
    { call: patch([c0, c1], { borders: { top: { lengthPct: 100 } } }), name: 'Change border' },
    { call: patch([c1], { fontSize: 14 }), name: 'Change font size' },
    { call: patch([c1], { color: '#cc0000' }), name: 'Change text colour' },
    { call: patch([c0], { textAlign: 'center' }), name: 'Align text' },
    { call: `window.api.figurePanels.updateColumnWidth(${p}, 0, 64)`, name: 'Change column width' },
    { call: `window.api.figurePanels.updateRowSpacing(${p}, 6)`, name: 'Change spacing' },
    { call: `window.api.filesystem.rename(${p}, 'Undo list figure renamed')`, name: 'Rename figure' },
    { call: patch([c1], { fontStyle: 'italic' }), name: 'Italic' },
    { call: `window.api.figurePanels.updateCellText(${JSON.stringify(c1)}, 'Second', '[]', '[]')`, name: 'Edit cell text' },
    { call: patch([c0, c1], { fontFamily: 'Times New Roman' }), name: 'Change font' }
  ]
  let before3 = ''
  for (let i = 0; i < edits.length; i++) {
    if (i === edits.length - 3) before3 = await snapshot(a, panelId)
    await a.js(`(${edits[i].call}).then(() => true)`)
    await a.sleep(250) // past nothing: no edit here is merge-keyed, each is its own step
  }
  await a.js(`window.dispatchEvent(new Event('focus'))`)
  await a.sleep(600)
  const afterAll = await snapshot(a, panelId)
  check(afterAll !== before3, 'the 12 edits changed the figure')

  // 1. the Undo ▾ list
  check(await a.js<boolean>(`!document.querySelector(${JSON.stringify(arrow('undo'))}).disabled`), 'the Undo ▾ is enabled after the edits')
  await a.js(`document.querySelector(${JSON.stringify(arrow('undo'))}).click()`)
  await a.sleep(500)
  let m = await a.js<MenuState>(menuState('undo'))
  const expected = edits.slice(2).map((e) => e.name).reverse()
  check(m.open && m.names.length === 10, `the Undo ▾ lists exactly 10 entries (${m.names.length})`)
  check(JSON.stringify(m.names) === JSON.stringify(expected), `newest first, each named (${m.names.join(' | ')})`)
  check(m.focused === 0, `the keyboard lands on the newest entry (focused ${m.focused})`)
  await key(a, 'Down')
  m = await a.js<MenuState>(menuState('undo'))
  check(m.focused === 1, `Down moves to the next entry (focused ${m.focused})`)
  await key(a, 'Escape')
  m = await a.js<MenuState>(menuState('undo'))
  check(!m.open, 'Esc closes the list')

  // 2. the 3rd entry: three steps back in one go
  await a.js(`document.querySelector(${JSON.stringify(arrow('undo'))}).click()`)
  await a.sleep(500)
  await a.clickEl(`(b) => b.getAttribute('data-history-index') === '2'`, '[role="menuitem"]')
  await a.sleep(900)
  m = await a.js<MenuState>(menuState('undo'))
  check(!m.open, 'the list closes after a choice')
  const toasts = await a.js<string[]>(`[...document.querySelectorAll('.bs-toast')].map((e) => (e.textContent || '').trim())`)
  check(toasts.filter((t) => t.includes('Undid 3 actions')).length === 1, `one toast: Undid 3 actions (${toasts.join(' | ') || 'none'})`)
  const now = await snapshot(a, panelId)
  check(now === before3, 'the figure equals its state before the last 3 edits')

  // 3. the Redo ▾ lists those three, the next to redo first
  await a.js(`document.querySelector(${JSON.stringify(arrow('redo'))}).click()`)
  await a.sleep(500)
  m = await a.js<MenuState>(menuState('redo'))
  const redoExpected = edits.slice(-3).map((e) => e.name)
  check(m.open && JSON.stringify(m.names) === JSON.stringify(redoExpected), `the Redo ▾ lists those 3 (${m.names.join(' | ')})`)
  await key(a, 'Escape')
  // the Undo ▾ now starts at the step before them
  await a.js(`document.querySelector(${JSON.stringify(arrow('undo'))}).click()`)
  await a.sleep(500)
  m = await a.js<MenuState>(menuState('undo'))
  check(m.names[0] === 'Rename figure', `the Undo ▾ now starts at the step before them (${m.names[0] ?? 'none'})`)
  await key(a, 'Escape')
  a.win.destroy()
}

async function packageSession(): Promise<void> {
  const fixture = await buildFixture(root)
  await preparePackageSession(fixture)
  const a = await launchRealApp(root)
  await a.sleep(800)
  const s = await a.js<{ found: number; disabled: number; menus: number }>(`(() => {
    const parts = [...document.querySelectorAll('[data-history-split] button')]
    return { found: parts.length, disabled: parts.filter((b) => b.disabled).length, menus: document.querySelectorAll('.bs-topbar-history-menu').length }
  })()`)
  check(s.found === 4 && s.disabled === 4, `package: Undo, Redo and both ▾ are disabled (${s.disabled} of ${s.found})`)
  await a.js(`document.querySelector(${JSON.stringify(arrow('undo'))}).click()`)
  await a.sleep(400)
  check((await a.js<number>(`document.querySelectorAll('.bs-topbar-history-menu').length`)) === 0, 'package: no list opens')
  a.win.destroy()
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
    const env: NodeJS.ProcessEnv = { ...process.env, BS282_SESSION: 'package' }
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
  if (SESSION === 'normal') console.log(failures === 0 ? 'verify-undo-list: all checks passed' : `verify-undo-list: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
