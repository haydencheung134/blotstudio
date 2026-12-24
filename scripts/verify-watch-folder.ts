// Prompt 286 (spec Rev 330 K-19, IR-16) - the watch folder in the REAL built app, on a SYNTHETIC library in a temp folder (never a user's), with a temp watched folder.
// A file already in the folder when it is chosen is left alone; a folder inside the library is refused. Two files dropped (one written slowly in chunks over 3 s):
// ONE batch, the card `Imported 2 new files from Watched` that stays (no timer), `Go to new import` opens the later file in the image view and reveals it in the tree.
// A new file and a copy of an imported one: `Imported 1 new file from Watched, 1 was already in your library`; a second batch while the card is open updates the
// same card (counts add up). The seen list is saved in settings.json. Undo removes each batch in one step (the two-file batch: both images at once).
// Needs `npm run build` first.   npm run verify -- --lane 286 --only watch-folder --timeout 300
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'
import { WATCH_INSIDE_LIBRARY_TEXT } from '../src/shared/watchFolder'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-286-watch-'))
prepareRealApp(path.join(root, 'ud-normal'))

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string, detail = ''): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${!cond && detail ? `: ${detail}` : ''}`)
  if (!cond) failures++
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

// a small PNG of random pixels (every call different bytes)
async function png(seed: number): Promise<Buffer> {
  const w = 240
  const h = 120
  const raw = Buffer.alloc(w * h * 3)
  let x = seed * 2654435761
  for (let i = 0; i < raw.length; i++) {
    x = (x * 1103515245 + 12345) >>> 0
    raw[i] = x >>> 24
  }
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer()
}

async function writeSlowly(file: string, data: Buffer, ms: number): Promise<void> {
  const fd = fs.openSync(file, 'w')
  const parts = 4
  const step = Math.ceil(data.length / parts)
  for (let i = 0; i < parts; i++) {
    fs.writeSync(fd, data, i * step, Math.min(step, data.length - i * step))
    fs.fsyncSync(fd)
    if (i < parts - 1) await sleep(ms / (parts - 1))
  }
  fs.closeSync(fd)
}

async function imageNames(a: RealApp): Promise<string[]> {
  return a.js<string[]>(`window.api.filesystem.list().then((items) => items.filter((i) => i.type === 'image').map((i) => i.name))`)
}

const cardText = `(document.querySelector('[data-toast-key="watch-folder"]')?.textContent || '')`

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  const fixture = await buildFixture(root)
  const lib = fixture.library
  const watched = path.join(root, 'Watched')
  fs.mkdirSync(watched)
  fs.writeFileSync(path.join(watched, 'Old scan.png'), await png(1))
  fs.writeFileSync(path.join(watched, 'notes.txt'), 'not an image')
  const a = await launchRealApp(root)

  const inside = await a.js<{ ok: boolean; message?: string }>(`window.api.library.watchFolderUse(${JSON.stringify(path.join(lib, 'Inside'))})`)
  check(!inside.ok && inside.message === WATCH_INSIDE_LIBRARY_TEXT, 'a folder inside the library folder is refused with the plain message', JSON.stringify(inside))
  const chosen = await a.js<{ ok: boolean; state: { on: boolean; folder: string; status: string } }>(`window.api.library.watchFolderUse(${JSON.stringify(watched)})`)
  check(chosen.ok && chosen.state.on && chosen.state.folder === watched && (chosen.state.status === 'watching' || chosen.state.status === 'polling'), 'choosing the folder turns watching on', JSON.stringify(chosen))
  const before = await imageNames(a)

  // the Settings > Import row
  await a.clickEl(`(b) => b.getAttribute('aria-label') === 'Settings'`, 'button')
  await a.waitFor(`document.querySelector('.bs-settings-modal') !== null`, 8000)
  await a.clickEl(`(b) => b.textContent.trim() === 'Import'`, '.bs-settings-nav [role="tab"]')
  check(await a.waitFor(`(document.querySelector('[data-settings-row="watch-folder"]')?.textContent || '').includes('Watch a folder')`, 5000), 'Settings > Import shows `Watch a folder`')
  check(await a.js<boolean>(`(document.querySelector('[data-watch-folder-path]')?.textContent || '') === ${JSON.stringify(watched)}`), 'the row shows the chosen folder')
  check(await a.js<boolean>(`document.querySelector('[data-watch-into]')?.value === ''`), '`Into` is the top of the library by default')
  await a.js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
  await a.clickEl(`(b) => b.textContent.trim() === 'Close'`, '.bs-settings-modal button')

  // 1. two files in one burst, one written slowly over 3 s
  const t0 = Date.now()
  fs.writeFileSync(path.join(watched, 'Scan A.png'), await png(2))
  await sleep(300)
  await writeSlowly(path.join(watched, 'Scan B.png'), await png(3), 3000)
  check(await a.waitFor(`${cardText}.includes('Imported 2 new files from Watched')`, 25000), 'one batch: the card says `Imported 2 new files from Watched`', await a.js<string>(cardText))
  log.push(`    (the card came ${((Date.now() - t0) / 1000).toFixed(1)} s after the first file)`)
  const after1 = await imageNames(a)
  check(after1.length === before.length + 2 && after1.includes('Scan A.png') && after1.includes('Scan B.png'), 'both files are imported; the file there before and the text file are not', JSON.stringify(after1.filter((n) => !before.includes(n))))
  const undo1 = await a.js<{ undo: Array<{ name: string }> }>(`window.api.history.list()`)
  check(undo1.undo[0]?.name === 'Import', 'the newest undo step is `Import`', JSON.stringify(undo1.undo.slice(0, 2)))
  await sleep(11000)
  check((await a.js<string>(cardText)).includes('Imported 2 new files'), 'the card stays (not timed): still there after 11 s')
  const buttons = await a.js<string[]>(`[...document.querySelectorAll('[data-toast-key="watch-folder"] .bs-toast-actions button')].map((b) => b.textContent.trim() + (b.classList.contains('bs-btn--primary') ? '*' : ''))`)
  check(JSON.stringify(buttons) === JSON.stringify(['Go to new import*', 'Done']), '`Go to new import` (primary) and `Done`', JSON.stringify(buttons))
  check(await a.clickEl(`(b) => b.textContent.trim() === 'Go to new import'`, '[data-toast-key="watch-folder"] button'), 'click `Go to new import`')
  check(await a.waitFor(`(document.querySelector('.bs-tree-row--selected')?.textContent || '').includes('Scan B')`, 8000), 'the later file (Scan B) is selected and shown in the tree', await a.js<string>(`document.querySelector('.bs-tree-row--selected')?.textContent || ''`))
  check(await a.js<boolean>(`!document.querySelector('[data-toast-key="watch-folder"]')`), 'the card closes')

  // 2. a new file and a copy of an imported one; then a second batch while the card is open
  fs.writeFileSync(path.join(watched, 'Scan C.png'), await png(4))
  fs.copyFileSync(path.join(watched, 'Scan A.png'), path.join(watched, 'Scan A copy.png'))
  check(await a.waitFor(`${cardText}.includes('Imported 1 new file from Watched, 1 was already in your library')`, 20000), 'a duplicate is skipped and counted: `Imported 1 new file from Watched, 1 was already in your library`', await a.js<string>(cardText))
  fs.writeFileSync(path.join(watched, 'Scan D.png'), await png(5))
  check(await a.waitFor(`${cardText}.includes('Imported 2 new files from Watched, 1 was already in your library')`, 20000), 'a second batch updates the same card: the counts add up', await a.js<string>(cardText))
  check((await a.js<number>(`document.querySelectorAll('[data-toast-key="watch-folder"]').length`)) === 1, 'one card, not two')
  const after2 = await imageNames(a)
  check(after2.length === before.length + 4 && !after2.includes('Scan A copy.png'), 'C and D imported, the copy of A not', JSON.stringify(after2.filter((n) => !before.includes(n))))

  // the seen list is in settings.json
  const settings = JSON.parse(fs.readFileSync(path.join(root, 'ud-normal', 'settings.json'), 'utf8')) as { watchFolders?: Record<string, { seen: Array<{ name: string }> }> }
  const seen = Object.values(settings.watchFolders ?? {})[0]?.seen.map((s) => s.name) ?? []
  check(['Old scan.png', 'Scan A.png', 'Scan B.png', 'Scan C.png', 'Scan A copy.png', 'Scan D.png'].every((n) => seen.includes(n)), 'the seen list (name, size, time) is saved in settings.json', JSON.stringify(seen))

  // 3. Undo removes each batch in one step
  await a.js(`window.api.history.undo()`)
  check(!(await imageNames(a)).includes('Scan D.png'), 'Undo 1: the D batch goes')
  await a.js(`window.api.history.undo()`)
  check(!(await imageNames(a)).includes('Scan C.png'), 'Undo 2: the C batch goes')
  await a.js(`window.api.history.undo()`)
  const after3 = await imageNames(a)
  check(after3.length === before.length && !after3.includes('Scan A.png') && !after3.includes('Scan B.png'), 'Undo 3: the two-file batch goes in ONE step (A and B together)', JSON.stringify(after3.filter((n) => !before.includes(n))))
  await sleep(6000)
  check((await imageNames(a)).length === before.length, 'undone files are not imported again (they are in the seen list)')
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-watch-folder: all checks passed' : `verify-watch-folder: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
