// Prompt 285 (K-4) - Settings > Appearance `Figure editor background`: `White, classic` (default) / `Grey, themed`. The REAL built app on a synthetic library:
//   1. by default the setting is `White, classic`: the figure editor's surround computes to the pre-Prompt-277 colour (Light Modern #ffffff: the pane's panel colour)
//      and the row / column strip to its pre-277 look (bg-sunken #f3f4f6, a grey band on the white);
//   2. `Grey, themed` gives today's tokens (canvas-surround #f4f5f7), the strip is unchanged, the choice is saved;
//   3. Dark Modern + `White, classic`: the surround is that theme's panel colour (#1f1f1f), as before Prompt 277;
//   4. a PNG export (Finish > Save to library) has the same decoded pixels under both settings (SURF-0: exports never change).
// Needs `npm run build` first (level 0 does it).
import { app, dialog } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp, showSettingsPage, type RealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const d = dialog as unknown as Record<string, unknown>
d.showMessageBox = async () => ({ response: 0, checkboxChecked: false })

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-classic-canvas-'))
prepareRealApp(path.join(root, 'ud-normal'))

function filesUnder(dir: string): string[] {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(path.join(dir, e.name)) : [path.join(dir, e.name)]))
}
const sha = (b: Buffer): string => crypto.createHash('sha256').update(b).digest('hex')

// the editor's surround (computed) and one pixel of the column strip, read from the canvas itself (left of the first column's label)
async function look(a: RealApp): Promise<{ setting: string; surround: string; strip: string }> {
  return a.js(`(() => {
    const c = document.querySelector('.bs-figure-grid-canvas'); const scroll = document.querySelector('.bs-figure-grid-scroll')
    const cols = (c.dataset.columnCenters || '').split(',').map(Number); const y = Math.round(Number(c.dataset.stripOffset))
    const p = c.getContext('2d').getImageData(Math.round(cols[0] - 20), y, 1, 1).data
    return { setting: document.documentElement.dataset.figureEditorBg || '', surround: scroll ? getComputedStyle(scroll).backgroundColor : '', strip: 'rgb(' + p[0] + ', ' + p[1] + ', ' + p[2] + ')' }
  })()`)
}
async function pick(a: RealApp, group: string, label: string): Promise<boolean> {
  if (!(await showSettingsPage(a, 'Appearance'))) return false
  const ok = await a.js<boolean>(`(() => { const g = document.querySelector('[role="radiogroup"][aria-label=${JSON.stringify(group)}]'); if (!g) return false
    const l = [...g.querySelectorAll('label')].find((x) => (x.textContent || '').trim() === ${JSON.stringify(label)}); if (!l) return false; l.querySelector('input').click(); return true })()`)
  await a.sleep(500)
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
  await a.sleep(500)
  return ok
}
async function exportPng(a: RealApp, lib: string): Promise<string | null> {
  const before = new Set(filesUnder(path.join(lib, 'Exports')).filter((f) => f.endsWith('.png')))
  const menuOpen = `Boolean(document.querySelector('.bs-figure-grid-export-menu'))`
  for (let i = 0; i < 3 && !(await a.js<boolean>(menuOpen)); i++) await a.clickEl(`b => (b.textContent || '').trim() === '▾'`, '.bs-figure-grid-finish-wrap button')
  await a.clickEl(`b => (b.textContent || '').trim() === 'PNG'`, '.bs-figure-grid-finish-format button')
  await a.sleep(300)
  for (let i = 0; i < 3 && !(await a.js<boolean>(menuOpen)); i++) await a.clickEl(`b => (b.textContent || '').trim() === '▾'`, '.bs-figure-grid-finish-wrap button')
  if (!(await a.clickEl(`b => b.getAttribute('data-finish-entry') === 'saveLibrary'`, '.bs-figure-grid-export-menu button'))) return null
  // the new file (a toast is left to close by itself: removing React's nodes by hand breaks the page)
  const deadline = Date.now() + 60000
  let file: string | undefined
  while (Date.now() < deadline && !(file = filesUnder(path.join(lib, 'Exports')).find((f) => f.endsWith('.png') && !before.has(f)))) await a.sleep(250)
  await a.sleep(800)
  return file ?? null
}
async function pixels(file: string | null): Promise<string> {
  if (!file) return 'none'
  const raw = await sharp(fs.readFileSync(file)).raw().toBuffer({ resolveWithObject: true })
  return `${raw.info.width}x${raw.info.height}x${raw.info.channels} ${sha(raw.data)}`
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  const fixture = await buildFixture(root)
  const lib = fixture.library
  const a = await launchRealApp(root)
  const errors: string[] = []
  a.win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 3) errors.push(message)
  })
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(1280, 800)
  check((await a.js<string>('document.documentElement.dataset.theme || ""')) === 'lightModern', 'the app starts in Light Modern')
  await a.clickEl(`b => (b.textContent || '').trim() === 'My Figures'`)
  await a.sleep(700)
  await a.js(`(() => { const rows = [...document.querySelectorAll('.bs-tree-cell--name')].filter((e) => (e.textContent || '').trim().startsWith('Figure 2')); rows[0].click() })()`)
  await a.sleep(2500)

  log.push('1. default: White, classic')
  const classic = await look(a)
  check(classic.setting === 'classic', `the default setting is White, classic (${classic.setting || 'none'})`)
  check(classic.surround === 'rgb(255, 255, 255)', `the surround is the pre-277 white #ffffff (${classic.surround})`)
  check(classic.strip === 'rgb(243, 244, 246)', `the row / column strip is the pre-277 grey #f3f4f6 (${classic.strip})`)
  const classicPng = await pixels(await exportPng(a, lib))

  log.push('2. Grey, themed')
  check(await pick(a, 'Figure editor background', 'Grey, themed'), 'Settings > Appearance offers `Grey, themed`')
  const themed = await look(a)
  check(themed.setting === 'themed' && themed.surround === 'rgb(244, 245, 247)', `Grey, themed is today's canvas-surround #f4f5f7 (${themed.setting}, ${themed.surround})`)
  check(themed.strip === classic.strip, `the strip itself is the same token (${themed.strip})`)
  const saved = await a.js<string>('window.api.fileNav.readSettings().then((s) => s.figureEditorBackground)')
  check(saved === 'themed', `the choice is saved as figureEditorBackground (${saved})`)
  const themedPng = await pixels(await exportPng(a, lib))
  check(classicPng !== 'none' && classicPng === themedPng, `a PNG export has the same decoded pixels under both settings (${classicPng.slice(0, 30)} / ${themedPng.slice(0, 30)})`)

  log.push('3. Dark Modern, White, classic')
  check(await pick(a, 'Figure editor background', 'White, classic'), 'back to `White, classic`')
  check(await pick(a, 'Theme', 'Dark Modern'), 'Dark Modern chosen')
  await a.sleep(500)
  const dark = await look(a)
  check(dark.surround === 'rgb(31, 31, 31)', `in Dark Modern the surround is the panel colour #1f1f1f, as before Prompt 277 (${dark.surround})`)
  check(await pick(a, 'Figure editor background', 'Grey, themed'), 'Grey, themed in Dark Modern')
  const darkThemed = await look(a)
  check(darkThemed.surround === 'rgb(24, 24, 24)', `and Grey, themed is Dark Modern's canvas-surround #181818 (${darkThemed.surround})`)
  await pick(a, 'Theme', 'Light Modern')
  check(errors.length === 0, `no renderer error (${errors.join(' | ').slice(0, 300) || 'none'})`)
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-classic-canvas: all checks passed' : `verify-classic-canvas: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
