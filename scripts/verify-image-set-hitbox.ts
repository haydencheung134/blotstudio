// Prompt 313 (UQ-6) - the REAL built app on a SYNTHETIC library in a temp folder: the click target that opens / closes an image set is the whole area left of its name
// (the triangle, the gap between triangle and icon, the icon), not only the triangle; a click on the name only selects the set. The review package tree is the same
// TreeRow component (a package fixture has no image set to click), so it is not driven separately.
// Needs `npm run build` first.   npm run verify -- --lane 313 --only image-set-hitbox --timeout 300
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { handleImageOnImageDrop } from '../src/main/db/imageSetRepository'
import { listActiveItems } from '../src/main/db/filesystemRepository'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-313-hit-'))
prepareRealApp(path.join(root, 'ud-normal'))

async function clickAt(a: RealApp, x: number, y: number): Promise<void> {
  const px = Math.round(x)
  const py = Math.round(y)
  a.win.webContents.sendInputEvent({ type: 'mouseMove', x: px, y: py })
  a.win.webContents.sendInputEvent({ type: 'mouseDown', x: px, y: py, button: 'left', clickCount: 1 })
  a.win.webContents.sendInputEvent({ type: 'mouseUp', x: px, y: py, button: 'left', clickCount: 1 })
  await a.sleep(700) // past the double-click time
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
  const db = openOrCreateProjectDatabase(fixture.library)
  try {
    const phospho = listActiveItems(db).find((i) => i.type === 'image' && i.name.startsWith('Phospho-ERK'))!
    const actin = listActiveItems(db).find((i) => i.type === 'image' && i.name.startsWith('Actin'))!
    if (!handleImageOnImageDrop(db, phospho.id, actin.id).ok) throw new Error('could not make the image set for the test')
    setName = listActiveItems(db).find((i) => i.type === 'imageSet')!.name
  } finally {
    db.close()
  }
  const a = await launchRealApp(root)
  await a.size(1280, 800)
  check(await a.waitFor(`(${SET_ROW(setName)}) !== null`, 8000), 'the navigator lists the image set')
  const expanded = (): Promise<string | null> => a.js<string | null>(`(() => { const r = ${SET_ROW(setName)}; const t = r && r.querySelector('.bs-tree-disclosure'); return t ? t.getAttribute('aria-expanded') : null })()`)
  const rects = (): Promise<{ tri: { l: number; r: number }; icon: { l: number; r: number }; name: { x: number }; y: number; rowTop: number; rowH: number } | null> =>
    a.js(`(() => { const r = ${SET_ROW(setName)}; if (!r) return null; const t = r.querySelector('.bs-tree-disclosure').getBoundingClientRect(); const i = r.querySelector('.bs-tree-badge').getBoundingClientRect(); const n = (r.querySelector('.bs-tree-name') || r).getBoundingClientRect(); const rr = r.getBoundingClientRect(); return { tri: { l: t.left, r: t.right }, icon: { l: i.left, r: i.right }, name: { x: n.left + Math.min(40, n.width / 2) }, y: rr.top + rr.height / 2, rowTop: rr.top, rowH: rr.height } })()`)
  const p = await rects()
  check(p !== null, 'the set row has a triangle, an icon and a name')
  if (!p) return
  check((await expanded()) === 'false', 'precondition: the set is closed')

  await clickAt(a, p.name.x, p.y)
  check((await expanded()) === 'false', 'a click on the name only selects it (closed)')
  await clickAt(a, (p.icon.l + p.icon.r) / 2, p.y)
  check((await expanded()) === 'true', 'a click on the icon opens the set')
  const q = (await rects())!
  await clickAt(a, (q.icon.l + q.icon.r) / 2, q.rowTop + 2)
  check((await expanded()) === 'false', 'a click on the icon column at the very top of the row (full row height) closes it')
  const q2 = (await rects())!
  const gap = (q2.tri.r + q2.icon.l) / 2
  await clickAt(a, gap, q2.y)
  check((await expanded()) === 'true', `a click in the gap between triangle and icon opens it (x ${Math.round(gap)})`)
  const q3 = (await rects())!
  await clickAt(a, (q3.tri.l + q3.tri.r) / 2, q3.y)
  check((await expanded()) === 'false', 'the triangle still closes it')
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-image-set-hitbox: all checks passed' : `verify-image-set-hitbox: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
