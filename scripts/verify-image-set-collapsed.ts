// Prompt 283 (spec Rev 330 K-8, amends FT-2) - an image set never opens by itself, in the REAL built app on a SYNTHETIC library in a temp folder:
//   selecting the set (a row click, an icon click, a double-click that renames), a right-click menu on it, importing a new channel INTO it (the Import strip's drop
//   path) and the library refreshing after that all leave its row closed; the disclosure arrow opens it, and the arrow closes it again.
//   (Go to source and the tutorial's `combined` step still reveal a member on purpose: they are asked for.)
// Needs `npm run build` first.   npm run verify -- --lane 283 --only image-set-collapsed --timeout 300
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { handleImageOnImageDrop } from '../src/main/db/imageSetRepository'
import { listActiveItems } from '../src/main/db/filesystemRepository'
import { sha256Stream } from '../src/main/import/hash'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-283-set-'))
prepareRealApp(path.join(root, 'ud-normal'))

async function clickAt(a: RealApp, x: number, y: number, clickCount: number, button: 'left' | 'right' = 'left'): Promise<void> {
  const px = Math.round(x)
  const py = Math.round(y)
  a.win.webContents.sendInputEvent({ type: 'mouseMove', x: px, y: py })
  a.win.webContents.sendInputEvent({ type: 'mouseDown', x: px, y: py, button, clickCount })
  a.win.webContents.sendInputEvent({ type: 'mouseUp', x: px, y: py, button, clickCount })
  await a.sleep(400)
}

const SET_ROW = (name: string): string =>
  `[...document.querySelectorAll('.bs-tree-row')].find((r) => r.querySelector('.bs-tree-disclosure') && ((r.querySelector('.bs-tree-cell--name') || r).textContent || '').includes(${JSON.stringify(name)}))`

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  const fixture = await buildFixture(root)
  let setName = ''
  let setId: string
  const db = openOrCreateProjectDatabase(fixture.library)
  try {
    const phospho = listActiveItems(db).find((i) => i.type === 'image' && i.name.startsWith('Phospho-ERK'))!
    const actin = listActiveItems(db).find((i) => i.type === 'image' && i.name.startsWith('Actin'))!
    if (!handleImageOnImageDrop(db, phospho.id, actin.id).ok) throw new Error('could not make the image set for the test')
    const set = listActiveItems(db).find((i) => i.type === 'imageSet')
    if (!set) throw new Error('the image set is not in the library')
    setName = set.name
    setId = set.id
  } finally {
    db.close()
  }
  const newFile = path.join(root, 'third channel.png')
  fs.writeFileSync(newFile, await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 90, g: 30, b: 160 } } }).png().toBuffer())
  const hash = await sha256Stream(newFile)
  const size = fs.statSync(newFile).size

  const a = await launchRealApp(root)
  await a.size(1280, 800)
  await a.clickEl(`(b) => (b.textContent || '').trim() === 'Import and Label'`, '.bs-topbar-tab, button')
  check(await a.waitFor(`(${SET_ROW(setName)}) !== null`, 8000), 'the navigator lists the image set')
  const expanded = (): Promise<string | null> => a.js<string | null>(`(() => { const r = ${SET_ROW(setName)}; const t = r && r.querySelector('.bs-tree-disclosure'); return t ? t.getAttribute('aria-expanded') : null })()`)
  const rowCount = (): Promise<number> => a.js<number>(`document.querySelectorAll('.bs-tree-row').length`)
  const point = (sel: string): Promise<{ x: number; y: number } | null> =>
    a.js<{ x: number; y: number } | null>(`(() => { const r = ${SET_ROW(setName)}; const e = r && (${JSON.stringify(sel)} === 'row' ? (r.querySelector('.bs-tree-name') || r) : r.querySelector(${JSON.stringify(sel)})); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 } })()`)
  check((await expanded()) === 'false', 'precondition: the set is collapsed')
  const before = await rowCount()

  // select: row, icon
  const row = await point('row')
  const icon = await point('.bs-tree-badge')
  const tri = await point('.bs-tree-disclosure')
  check(!!row && !!icon && !!tri, 'the set row has a name, an icon and an arrow to press')
  if (!row || !icon || !tri) return
  await clickAt(a, row.x, row.y, 1)
  check((await expanded()) === 'false' && (await rowCount()) === before, 'selecting by the row leaves it collapsed')
  check(await a.js<boolean>(`!!(${SET_ROW(setName)}).classList.contains('bs-tree-row--selected')`), 'the set is selected')
  await clickAt(a, icon.x, icon.y, 1)
  // UQ-6 (Prompt 313): the icon (with the triangle and the gap) opens and closes the set; the name only selects it
  check((await expanded()) === 'true' && (await rowCount()) >= before + 2, 'a click on the icon opens the set (UQ-6)')
  await clickAt(a, icon.x, icon.y, 1)
  check((await expanded()) === 'false' && (await rowCount()) === before, 'a second click on the icon closes it again')

  // an action on it: the right-click menu, then Escape
  await clickAt(a, row.x, row.y, 1, 'right')
  check(await a.waitFor(`document.querySelector('.bs-context-menu') !== null`, 3000), 'a right-click menu opens on the set (an action)')
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
  await a.sleep(400)
  check((await expanded()) === 'false' && (await rowCount()) === before, 'after the menu the set is still collapsed')

  // import a new channel INTO the set (the Import strip's drop path), then the library refreshes
  const imported = await a.js<{ importedCount: number }>(
    `window.api.import.commit([{ path: ${JSON.stringify(newFile)}, fileSizeBytes: ${size}, hash: ${JSON.stringify(hash)}, mimeType: 'image/png' }], null, undefined, { join: { kind: 'addLayers', setId: ${JSON.stringify(setId)} } })`
  )
  check(imported.importedCount === 1, `a new channel was imported into the set (${imported.importedCount})`)
  await a.sleep(1500)
  check((await expanded()) === 'false' && (await rowCount()) === before, 'after importing into the set it is still collapsed')

  // the arrow opens and closes it
  const tri2 = await point('.bs-tree-disclosure')
  if (tri2) await clickAt(a, tri2.x, tri2.y, 1)
  check((await expanded()) === 'true' && (await rowCount()) >= before + 2, `the arrow opens it (${await rowCount()} rows, was ${before})`)
  if (tri2) await clickAt(a, tri2.x, tri2.y, 1)
  check((await expanded()) === 'false' && (await rowCount()) === before, 'the arrow closes it again')
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-image-set-collapsed: all checks passed' : `verify-image-set-collapsed: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
