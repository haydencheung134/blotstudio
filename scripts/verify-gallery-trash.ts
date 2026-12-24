// Prompt 284 (spec Rev 330 K-11) in the REAL built app on a SYNTHETIC library in a temp folder (never a user's): the Gallery's `Move to Recycle Bin` (the spec's Move to Trash; the app's one spelling is Recycle Bin, UI-10).
//   - the selection controls' bin button (icon, `Move to Recycle Bin` as its name): the two ticked figures leave the Gallery, are in the library's Recycle Bin, the toast says
//     `Moved 2 figures to the Recycle Bin` with `Undo`, and Undo brings them back (one undo step, no confirm dialog);
//   - the figure right-click `Move to Recycle Bin`: the same for one figure, Undo brings it back;
//   - a locked figure: the right-click entry and the bin are greyed with the lock tip, and nothing moves;
//   - a review package (a second app run, BS284_SESSION=package): the bin is greyed with `View only` and the right-click menu has no `Move to Recycle Bin`.
// Needs `npm run build` first.   npm run verify -- --lane 284 --only verify-gallery-trash --timeout 300
import { app } from 'electron'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture, preparePackageSession } from './helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'

const SESSION = process.env['BS284_SESSION'] ?? 'normal'
const root = fs.mkdtempSync(path.join(os.tmpdir(), `bs-284-trash-${SESSION}-`))
prepareRealApp(path.join(root, SESSION === 'package' ? 'ud-package' : 'ud-normal'))

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string, detail = ''): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${!cond && detail ? `: ${detail}` : ''}`)
  if (!cond) failures++
}

const cardIds = (a: RealApp): Promise<string[]> => a.js<string[]>(`[...document.querySelectorAll('.bs-gallery-card[data-figure-id]')].map((c) => c.getAttribute('data-figure-id'))`)
const trashIds = (a: RealApp): Promise<string[]> => a.js<string[]>(`window.api.filesystem.listTrash().then((rows) => rows.map((r) => r.id))`)
const toastHas = (text: string): string => `[...document.querySelectorAll('.bs-toast')].some((e) => (e.textContent || '').includes(${JSON.stringify(text)}))`
async function rightClick(a: RealApp, id: string): Promise<boolean> {
  const ok = await a.js<boolean>(`(() => { const c = document.querySelector('.bs-gallery-card[data-figure-id="${id}"]'); if (!c) return false; const r = c.getBoundingClientRect(); c.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top + 20 })); return true })()`)
  await a.sleep(300)
  return ok && (await a.js<boolean>(`Boolean(document.querySelector('.bs-context-menu'))`))
}
const menuItem = (a: RealApp, label: string): Promise<{ disabled: boolean; title: string } | null> =>
  a.js(`(() => { const b = document.querySelector('.bs-context-menu [data-menu-label="${label}"]'); return b ? { disabled: b.disabled, title: b.title || '' } : null })()`)
const closeMenu = async (a: RealApp): Promise<void> => {
  await a.js(`document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))`)
  await a.sleep(200)
}
const tickAll = (a: RealApp): Promise<number> => a.js<number>(`(() => { const boxes = [...document.querySelectorAll('.bs-gallery-check')]; boxes.forEach((b) => b.click()); return boxes.length })()`)
const binButton = (a: RealApp): Promise<{ disabled: boolean; title: string; name: string } | null> =>
  a.js(`(() => { const b = document.querySelector('.bs-gallery-toolbar [data-selbar="trash"]'); return b ? { disabled: b.disabled, title: b.title || '', name: b.getAttribute('aria-label') || '' } : null })()`)
// a lock / unlock sent straight over IPC does not tell the page: showing the Gallery tab again re-reads its list
async function reshowGallery(a: RealApp): Promise<void> {
  await a.clickEl(`b => (b.textContent || '').trim() === 'My Figures'`)
  await a.sleep(500)
  await a.clickEl(`b => (b.textContent || '').trim() === 'Gallery'`)
  await a.sleep(1200)
}
const clickToastUndo = (a: RealApp): Promise<boolean> => a.clickEl(`b => (b.textContent || '').trim() === 'Undo'`, '.bs-toast button')

async function normalSession(): Promise<void> {
  await buildFixture(root)
  const a = await launchRealApp(root)
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(1280, 800)
  await a.clickEl(`b => (b.textContent || '').trim() === 'Gallery'`)
  check(await a.waitFor(`document.querySelectorAll('.bs-gallery-card[data-figure-id]').length >= 2`, 20000), 'the Gallery shows the fixture figures')
  // the fixture locks `Figure 3 - For the reviewer`: unlocked first, so both can move; part 3 locks one again
  const unlocked = await a.js<number>(`window.api.gallery.list().then(async (fs) => { const l = fs.filter((f) => f.locked); for (const f of l) await window.api.figurePanels.unlock(f.id); return l.length })`)
  await reshowGallery(a)
  const before = await cardIds(a)
  log.push(`     (${before.length} figures, ${unlocked} unlocked first)`)
  const trash0 = await trashIds(a)

  log.push('1. the selection bin button')
  const ticked = await tickAll(a)
  await a.sleep(400)
  const bin = await binButton(a)
  check(bin !== null && !bin.disabled && bin.name === 'Move to Recycle Bin', `the bin sits in the top strip, named Move to Recycle Bin, enabled (${JSON.stringify(bin)})`)
  const binText = await a.js<string>(`(document.querySelector('.bs-gallery-toolbar [data-selbar="trash"]')?.textContent || '').trim()`)
  check(binText === '', `the bin is an icon (no words drawn: "${binText}")`)
  await a.clickEl(`b => b.getAttribute('data-selbar') === 'trash'`, '.bs-gallery-toolbar button')
  check(await a.waitFor(toastHas(`Moved ${ticked} figures to the Recycle Bin`), 8000), `the toast "Moved ${ticked} figures to the Recycle Bin"`)
  check(await a.js<boolean>(`!document.querySelector('.bs-modal, [role="dialog"][aria-modal="true"]')`), 'no confirm dialog')
  await a.sleep(800)
  const afterIds = await cardIds(a)
  check(before.every((id) => !afterIds.includes(id)), `the figures left the Gallery (${afterIds.length} cards left)`)
  const trash1 = await trashIds(a)
  check(before.every((id) => trash1.includes(id)) && trash1.length === trash0.length + before.length, `they are in the Recycle Bin (${trash1.length} items)`)
  check(await clickToastUndo(a), 'the toast has Undo, pressed')
  check(await a.waitFor(`document.querySelectorAll('.bs-gallery-card[data-figure-id]').length >= ${before.length}`, 10000), 'Undo brings them back to the Gallery')
  const trash2 = await trashIds(a)
  check(before.every((id) => !trash2.includes(id)), 'and out of the Recycle Bin')

  log.push('2. the right-click entry')
  const one = before[0]
  check(await rightClick(a, one), 'the right-click menu opens')
  const entry = await menuItem(a, 'Move to Recycle Bin')
  check(entry !== null && !entry.disabled, `the menu lists Move to Recycle Bin (${JSON.stringify(entry)})`)
  await a.clickEl(`b => b.getAttribute('data-menu-label') === 'Move to Recycle Bin'`, '.bs-context-menu button')
  check(await a.waitFor(toastHas('Moved 1 figure to the Recycle Bin'), 8000), 'the toast "Moved 1 figure to the Recycle Bin"')
  await a.sleep(800)
  check(!(await cardIds(a)).includes(one) && (await trashIds(a)).includes(one), 'the figure left the Gallery and is in the Recycle Bin')
  check(await clickToastUndo(a), 'Undo pressed')
  check(await a.waitFor(`Boolean(document.querySelector('.bs-gallery-card[data-figure-id="${one}"]'))`, 10000), 'Undo brings it back')

  log.push('3. a locked figure')
  const locked = await a.js<{ ok: boolean }>(`window.api.figurePanels.lock(${JSON.stringify(one)})`)
  check(locked.ok, 'the figure is locked')
  await reshowGallery(a)
  check(await rightClick(a, one), 'the right-click menu opens')
  const lockedEntry = await menuItem(a, 'Move to Recycle Bin')
  check(lockedEntry !== null && lockedEntry.disabled && /locked/i.test(lockedEntry.title), `Move to Recycle Bin is greyed with the lock tip (${JSON.stringify(lockedEntry)})`)
  await closeMenu(a)
  // the bar: tick only the locked figure (Clear first leaves select mode)
  if (await a.js<boolean>(`Boolean(document.querySelector('.bs-gallery-toolbar [data-selbar="clear"]'))`)) await a.clickEl(`b => b.getAttribute('data-selbar') === 'clear'`, '.bs-gallery-toolbar button')
  await a.js(`(() => { const c = document.querySelector('.bs-gallery-card[data-figure-id="${one}"] .bs-gallery-check'); c && c.click() })()`)
  await a.sleep(400)
  const lockedBin = await binButton(a)
  check(lockedBin !== null && lockedBin.disabled && /locked/i.test(lockedBin.title), `the bin is greyed with the lock tip (${JSON.stringify(lockedBin)})`)
  check((await cardIds(a)).includes(one) && !(await trashIds(a)).includes(one), 'the locked figure did not move')
  await a.js(`window.api.figurePanels.unlock(${JSON.stringify(one)})`)
}

async function packageSession(): Promise<void> {
  const fixture = await buildFixture(root)
  await preparePackageSession(fixture)
  const a = await launchRealApp(root)
  await a.size(1280, 800)
  const status = await a.js<{ reviewPackage: { name: string } | null }>('window.api.library.getStatus()')
  check(status.reviewPackage !== null, 'package: the review package is open (view only)')
  await a.clickEl(`b => (b.textContent || '').trim() === 'Gallery'`)
  check(await a.waitFor(`document.querySelectorAll('.bs-gallery-card[data-figure-id]').length >= 1`, 20000), 'package: the Gallery shows the figure')
  const ids = await cardIds(a)
  await tickAll(a)
  await a.sleep(400)
  const bin = await binButton(a)
  check(bin !== null && bin.disabled && bin.title === 'View only', `package: the bin is greyed with the view-only tip (${JSON.stringify(bin)})`)
  check(await rightClick(a, ids[0]), 'package: the right-click menu opens')
  check((await menuItem(a, 'Move to Recycle Bin')) === null, 'package: the right-click menu has no Move to Recycle Bin (a writing entry, RP-20)')
  await closeMenu(a)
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
    const env: NodeJS.ProcessEnv = { ...process.env, BS284_SESSION: 'package' }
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
  if (SESSION === 'normal') console.log(failures === 0 ? 'verify-gallery-trash: all checks passed' : `verify-gallery-trash: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
