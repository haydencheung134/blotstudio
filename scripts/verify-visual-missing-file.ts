// Prompt 256 (spec Rev 319 RS-1, RS-2) - in the REAL built app: an image whose stored original is gone (file and renditions deleted, as the sweep of another
// copy of the database deleted them) shows `Stored file missing` and `Restore image` where its picture would be (12 px or larger, calm: neither orange nor red,
// contrast at least 4.5:1); its right-click menu offers `Restore image`; picking the same original (the open dialog answered by the test) shows the RS-1
// text with `Restore` and `Cancel`; after Restore the picture is on the canvas again and the file is back. Synthetic library in a temp folder. Needs
// `npm run build` first.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-visual-missing-file.js
import { app, dialog } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { listActiveItems } from '../src/main/db/filesystemRepository'
import { renditionsRoot, resolveOriginalPathSync } from '../src/main/storage/originalFiles'
import { RESTORE_SAME_FILE_TEXT } from '../src/shared/restoreTypes'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, contrastRatio, launchRealApp, parseColour, prepareRealApp, showSettingsPage, type RealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
// BS256_SHOTS=<folder>: also save the pictures the report judges (not part of the checks)
const SHOTS = process.env['BS256_SHOTS'] ?? ''

const root = fs.mkdtempSync(path.join(os.tmpdir(), `${process.env['BS_TEMP_PREFIX'] ?? 'bs'}-256-missing-`))
prepareRealApp(path.join(root, 'ud-normal'))

const ROW = (name: string): string =>
  `(() => { const r = [...document.querySelectorAll('.bs-tree-row')].find((x) => ((x.querySelector('.bs-tree-name') || x.querySelector('.bs-tree-cell--name') || {}).textContent || '').startsWith(${JSON.stringify(name)})); return r || null })()`

async function rightClickAt(a: RealApp, x: number, y: number): Promise<void> {
  a.win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(x), y: Math.round(y) })
  a.win.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(x), y: Math.round(y), button: 'right', clickCount: 1 })
  a.win.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(x), y: Math.round(y), button: 'right', clickCount: 1 })
  await a.sleep(500)
}

const ORANGE_OR_RED = ([r, g, b]: [number, number, number, number]): boolean => r > 180 && b < 120 && g < 170

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  const fixture = await buildFixture(root)
  // the stored original of one image goes missing (with its renditions); a copy of it is "the user's original file" to restore from
  const db = openOrCreateProjectDatabase(fixture.library)
  let name: string
  let stored: string
  let storedKey: { id: string; hash: string }
  const original = path.join(root, 'my originals', 'the original.png')
  try {
    const item = listActiveItems(db).find((i) => i.type === 'image')
    if (!item) throw new Error('no image in the fixture')
    name = item.name
    const row = db.prepare('SELECT content_hash FROM images WHERE id = ?').get(item.id) as { content_hash: string }
    stored = resolveOriginalPathSync(fixture.library, item.id, row.content_hash) ?? ''
    storedKey = { id: item.id, hash: row.content_hash }
    if (!stored) throw new Error('the fixture image has no stored file')
    fs.mkdirSync(path.dirname(original), { recursive: true })
    fs.copyFileSync(stored, original)
    fs.rmSync(stored)
    fs.rmSync(renditionsRoot(fixture.library, item.id), { recursive: true, force: true })
  } finally {
    db.close()
  }
  ;(dialog as unknown as { showOpenDialog: () => Promise<{ canceled: boolean; filePaths: string[] }> }).showOpenDialog = async () => ({ canceled: false, filePaths: [original] })

  const a = await launchRealApp(root)
  await a.size(1280, 800)
  check(await a.waitFor(`document.querySelectorAll('.bs-tree-row').length > 0`), 'the navigator lists the library')
  await a.js(`(() => { (${ROW(name)}).click() })()`)
  check(await a.waitFor(`document.querySelector('.bs-stored-missing') !== null`, 8000), 'RS-2: the image view shows the missing-file empty state')
  const look = await a.js<{ title: string; size: number; colour: string; bg: string; button: string; titleColour: string } | null>(`(() => {
    const box = document.querySelector('.bs-stored-missing')
    if (!box) return null
    const title = box.querySelector('.bs-stored-missing__title')
    const button = box.querySelector('button')
    let bgEl = box
    let bg = getComputedStyle(bgEl).backgroundColor
    while (bgEl && (bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent')) { bgEl = bgEl.parentElement; bg = bgEl ? getComputedStyle(bgEl).backgroundColor : 'rgb(255, 255, 255)' }
    return { title: (title?.textContent || '').trim(), size: parseFloat(getComputedStyle(box).fontSize), colour: getComputedStyle(box).color, titleColour: getComputedStyle(title).color, bg, button: (button?.textContent || '').trim() }
  })()`)
  check(look !== null && look.title === 'Stored file missing', `RS-2: it says \`Stored file missing\` (${look?.title})`)
  check(look !== null && look.button === 'Restore image', `RS-2: with \`Restore image\` (${look?.button})`)
  check(look !== null && look.size >= 12, `RS-2: text 12 px or larger (${look?.size})`)
  if (look) {
    const fg = parseColour(look.colour)
    const bg = parseColour(look.bg)
    check(!ORANGE_OR_RED(fg) && !ORANGE_OR_RED(parseColour(look.titleColour)), `RS-2: calm text, not orange or red (${look.colour}, ${look.titleColour})`)
    check(contrastRatio(fg, bg) >= 4.5, `RS-2: contrast at least 4.5:1 (${contrastRatio(fg, bg).toFixed(2)})`)
  }
  check(await a.js<boolean>(`document.querySelector('.bs-image-canvas') === null`), 'RS-2: no picture (not the previous image, not the start map) in its place')
  if (SHOTS !== '') await a.shot(path.join(SHOTS, '256-stored-file-missing.png'))

  // the right-click menu offers Restore image (only while the file is missing)
  const at = await a.js<{ x: number; y: number } | null>(`(() => { const r = (${ROW(name)}); if (!r) return null; const b = r.getBoundingClientRect(); return { x: b.left + 30, y: b.top + b.height / 2 } })()`)
  if (at) await rightClickAt(a, at.x, at.y)
  const offered = await a.js<string[]>(`[...document.querySelectorAll('.bs-context-menu-item')].map((e) => (e.textContent || '').trim())`)
  check(offered.includes('Restore image'), `RS-2: the right-click menu offers Restore image (menu: ${offered.join(' | ')})`)
  await a.js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
  await a.sleep(300)
  await a.js(`(() => { const m = document.querySelector('.bs-context-menu'); if (m) document.body.click() })()`)
  await a.sleep(200)

  // RS-3: Settings > Storage counts it and offers Restore from a folder (counted when the window opens)
  check(await showSettingsPage(a, 'Storage'), 'Settings shows its Storage page')
  const storage = await a.js<string>(`(document.querySelector('[data-restore-missing]')?.textContent || '').trim()`)
  check(storage.includes('Missing stored files: 1') && storage.includes('Restore from a folder'), `RS-3: \`Missing stored files: 1\` and \`Restore from a folder\` (${storage})`)
  await a.clickEl(`(b) => b.textContent.trim() === 'Close'`, '.bs-settings-footer button')
  await a.waitFor(`document.querySelector('.bs-settings-modal') === null`, 4000)

  // Restore image -> the open dialog (answered with the same original) -> the RS-1 dialog -> Restore
  await a.js(`(() => { const b = document.querySelector('.bs-stored-missing button'); if (b) b.click() })()`)
  check(await a.waitFor(`document.querySelector('[data-restore-dialog]') !== null`, 8000), 'RS-1: picking the same original opens the Restore dialog')
  const dlg = await a.js<{ text: string; buttons: string[]; primary: string } | null>(`(() => {
    const d = document.querySelector('[data-restore-dialog]')
    if (!d) return null
    return { text: (d.querySelector('[role=status]')?.textContent || '').trim(), buttons: [...d.querySelectorAll('button')].map((b) => (b.textContent || '').trim()), primary: (d.querySelector('.bs-paste-edits-btn--primary')?.textContent || '').trim() }
  })()`)
  check(dlg !== null && dlg.text === RESTORE_SAME_FILE_TEXT, `RS-1: the dialog text (${dlg?.text})`)
  check(dlg !== null && dlg.buttons.join('|') === 'Cancel|Restore' && dlg.primary === 'Restore', `RS-1: Cancel and Restore, Restore the standout (${dlg?.buttons.join('|')})`)
  if (SHOTS !== '') await a.shot(path.join(SHOTS, '256-restore-dialog.png'))
  await a.js(`(() => { const b = document.querySelector('[data-restore-dialog] .bs-paste-edits-btn--primary'); if (b) b.click() })()`)
  check(await a.waitFor(`document.querySelector('.bs-stored-missing') === null && document.querySelector('.bs-image-canvas') !== null`, 10000), 'RS-1: after Restore the picture is on the canvas again')
  // Prompt 272 (RN-1): Restore writes the readable stored name (`<readable> -- <id>.r<hash12>.<ext>`), so the file is looked up again rather than expected under its old name
  const restored = resolveOriginalPathSync(fixture.library, storedKey.id, storedKey.hash)
  check(restored !== null && fs.existsSync(restored) && fs.readFileSync(restored).equals(fs.readFileSync(original)), `RS-1: the stored file is back (${restored ? path.basename(restored) : 'not found'}), byte-identical`)
  if (SHOTS !== '') await a.shot(path.join(SHOTS, '256-restored.png'))
  // RS-3: with nothing missing the Storage page shows neither line
  check(await showSettingsPage(a, 'Storage'), 'Settings shows its Storage page again')
  await a.sleep(500)
  check(await a.js<boolean>(`document.querySelector('[data-restore-missing]') === null`), 'RS-3: nothing missing -> no `Missing stored files` line')
  await a.clickEl(`(b) => b.textContent.trim() === 'Close'`, '.bs-settings-footer button')
  await a.waitFor(`document.querySelector('.bs-settings-modal') === null`, 4000)
  // the menu no longer offers Restore image
  if (at) await rightClickAt(a, at.x, at.y)
  const after = await a.js<string[]>(`[...document.querySelectorAll('.bs-context-menu-item')].map((e) => (e.textContent || '').trim())`)
  check(after.length > 0 && !after.includes('Restore image'), `RS-2: with the file back the menu has no Restore image (menu: ${after.join(' | ')})`)
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-missing-file: all checks passed' : `verify-visual-missing-file: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
