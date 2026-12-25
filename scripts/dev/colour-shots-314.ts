// Prompt 314 (CS-3) - DEV-ONLY: pictures of every main view of the REAL built app in Light Modern and Dark Modern, on the synthetic qaFixture library in a temp folder, to compare the
// colours before and after a token change. Tabs are clicked by position (their labels change in wave 314). Not a verify test: it checks nothing and only saves pictures.
//   npm run build
//   npx tsc -p tsconfig.scripts.json --outDir out-scripts-314
//   env -u ELECTRON_RUN_AS_NODE CS_SHOTS=<folder> npx electron out-scripts-314/scripts/dev/colour-shots-314.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { completeTokens, resolveTheme, THEME_TOKEN_NAMES } from '../../src/shared/themes'
import { buildFixture } from '../helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from '../helpers/realApp'

const SHOTS = path.resolve(process.env['CS_SHOTS'] ?? 'colour-shots-314')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-314-colours-'))
prepareRealApp(path.join(root, 'ud-normal'))

async function setTheme(a: RealApp, id: string): Promise<void> {
  const theme = resolveTheme(id, false)
  const tokens = completeTokens(theme)
  const entries = THEME_TOKEN_NAMES.map((name) => [`--bs-${name}`, tokens[name]])
  await a.js(`(() => { const root = document.documentElement; for (const [k, v] of ${JSON.stringify(entries)}) root.style.setProperty(k, v); root.style.colorScheme = ${JSON.stringify(theme.type)}; root.dataset.theme = ${JSON.stringify(theme.id)} })()`)
  await a.sleep(300)
}
const tab = (a: RealApp, i: number): Promise<unknown> => a.js(`document.querySelectorAll('.bs-topbar-tab')[${i}].click()`)
const escape = async (a: RealApp): Promise<void> => {
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
  await a.sleep(300)
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) throw new Error(problem)
  await buildFixture(root)
  const a = await launchRealApp(root)
  await a.size(1280, 800)
  for (const theme of ['lightModern', 'darkModern']) {
    await setTheme(a, theme)
    await tab(a, 0)
    await a.sleep(800)
    await a.shot(path.join(SHOTS, `${theme}-1-prepare.png`))
    // an image open: the first image row of the tree
    await a.js(`(() => { const r = [...document.querySelectorAll('.bs-tree-row[data-tree-name]')].find((e) => /\\.png$/i.test(e.getAttribute('data-tree-name') || '')); if (r) r.click(); return !!r })()`)
    await a.sleep(1500)
    await a.shot(path.join(SHOTS, `${theme}-2-prepare-image.png`))
    await tab(a, 1)
    await a.sleep(800)
    await a.shot(path.join(SHOTS, `${theme}-3-assemble-empty.png`))
    await a.js(`(() => { const r = document.querySelector('.bs-panel-list-row'); if (r) { r.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); r.click(); r.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })) } return true })()`)
    await a.sleep(1500)
    await a.shot(path.join(SHOTS, `${theme}-4-assemble-figure.png`))
    await tab(a, 2)
    await a.sleep(1200)
    await a.shot(path.join(SHOTS, `${theme}-5-gallery.png`))
    await tab(a, 0)
    await a.clickEl(`(b) => b.getAttribute('aria-label') === 'Settings'`, 'button')
    await a.sleep(800)
    await a.shot(path.join(SHOTS, `${theme}-6-settings.png`))
    await escape(a)
    await a.clickEl(`(b) => b.getAttribute('aria-label') === 'Search library'`, 'button')
    await a.sleep(800)
    await a.shot(path.join(SHOTS, `${theme}-7-search.png`))
    await escape(a)
  }
}

void app.whenReady().then(async () => {
  let code = 0
  try {
    await run()
    console.log(`colour-shots-314: pictures in ${SHOTS}`)
  } catch (error) {
    console.log(`colour-shots-314: failed: ${error instanceof Error ? error.stack : String(error)}`)
    code = 1
  }
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(code)
})
