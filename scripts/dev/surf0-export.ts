// Prompt 277 (SURF-0) - a dev script, not a verify test: exports the fixture figures as PNG from the REAL built app in one app theme and writes the files plus their hashes
// (file bytes and decoded pixels) into BS_SURF0_DIR, so a run before and a run after the look changes can be compared. Synthetic library in a temp folder only.
//   npx tsc -p tsconfig.scripts.json --outDir out-scripts-277 && env -u ELECTRON_RUN_AS_NODE BS_SURF0_THEME=dark BS_SURF0_DIR=<dir> npx electron out-scripts-277/scripts/dev/surf0-export.js
import { app } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { buildFixture } from '../helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from '../helpers/realApp'

const dark = process.env['BS_SURF0_THEME'] === 'dark'
const outDir = path.resolve(process.env['BS_SURF0_DIR'] ?? 'surf0')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-277-surf0-'))
prepareRealApp(path.join(root, dark ? 'ud-dark' : 'ud-normal'))

const toastHas = (text: string): string => `[...document.querySelectorAll('.bs-toast')].some((e) => (e.textContent || '').includes(${JSON.stringify(text)}))`
async function openMenu(a: RealApp): Promise<boolean> {
  for (let i = 0; i < 3; i++) {
    if (await a.js<boolean>(`Boolean(document.querySelector('.bs-figure-grid-export-menu'))`)) return true
    await a.clickEl(`b => (b.textContent || '').trim() === '▾'`, '.bs-figure-grid-finish-wrap button')
  }
  return a.js<boolean>(`Boolean(document.querySelector('.bs-figure-grid-export-menu'))`)
}
function filesUnder(dir: string): string[] {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(path.join(dir, e.name)) : [path.join(dir, e.name)]))
}
const sha = (b: Buffer): string => crypto.createHash('sha256').update(b).digest('hex')

async function run(): Promise<string[]> {
  const lines: string[] = []
  const problem = buildProblem()
  if (problem) throw new Error(problem)
  const fixture = await buildFixture(root)
  const lib = fixture.library
  const a = await launchRealApp(root)
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(1280, 800)
  const theme = await a.js<string>('document.documentElement.dataset.theme || ""')
  lines.push(`theme ${theme}`)
  await a.clickEl(`b => (b.textContent || '').trim() === 'My Figures'`)
  await a.sleep(700)
  for (const name of ['Figure 2', 'Figure 3']) {
    await a.js(`(() => { const rows = [...document.querySelectorAll('.bs-tree-cell--name')].filter((e) => (e.textContent || '').trim().startsWith(${JSON.stringify(name)})); rows[0]?.click() })()`)
    await a.sleep(2500)
    if (!(await openMenu(a))) throw new Error('the Finish menu did not open')
    await a.clickEl(`b => (b.textContent || '').trim() === 'PNG'`, '.bs-figure-grid-finish-format button')
    await a.sleep(300)
    if (!(await openMenu(a))) await openMenu(a)
    await a.clickEl(`b => (b.textContent || '').trim() === 'Save to library · PNG'`, '.bs-figure-grid-export-menu button')
    await a.waitFor(toastHas('Saved to Exports/'), 60000)
    await a.js(`[...document.querySelectorAll('.bs-toast')].forEach((t) => t.remove())`)
    await a.sleep(500)
  }
  fs.mkdirSync(outDir, { recursive: true })
  for (const f of filesUnder(path.join(lib, 'Exports')).filter((f) => f.endsWith('.png')).sort()) {
    const bytes = fs.readFileSync(f)
    const raw = await sharp(bytes).raw().toBuffer({ resolveWithObject: true })
    const target = `${dark ? 'dark' : 'light'}-${path.basename(f)}`
    fs.writeFileSync(path.join(outDir, target), bytes)
    lines.push(`${target} bytes ${bytes.length} file ${sha(bytes)} pixels ${raw.info.width}x${raw.info.height}x${raw.info.channels} ${sha(raw.data)}`)
  }
  return lines
}

void app.whenReady().then(async () => {
  let code = 0
  try {
    const lines = await run()
    fs.writeFileSync(path.join(outDir, `${dark ? 'dark' : 'light'}-hashes.txt`), lines.join('\n') + '\n')
    console.log(lines.join('\n'))
  } catch (error) {
    console.log(`surf0-export failed: ${error instanceof Error ? error.stack : String(error)}`)
    code = 1
  }
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(code)
})
