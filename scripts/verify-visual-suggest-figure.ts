// Prompt 306 (spec Rev 338 AF-2, AF-3) - converting an old figure in the REAL built app (a development run) on the synthetic MCP library in a temp folder. The proposal is made by
// a real MCP client through the built server (suggest_figure), so the file is the one the server writes. Then, in the app:
//  - `Suggestions (1)`; the panel shows the new_figure card: the name, `4 × 4`, `2 panels`, the reason, and a preview drawn by the figure renderer (an image, at most 480 px
//    wide, with ink in it: the panels from the picture's rects and the text); text 12 px or larger, 4.5:1, nothing cut off;
//  - Accept: the panel closes and the new figure opens in My Figures (its grid canvas, its name); the figure has the proposal's text; the title bar's Undo takes all of it back;
//  - AF-3: the image's right-click menu in the library tree offers `Convert to figure with AI…`; it opens `Convert an old figure with AI` with the name in step 2, and
//    `Copy request` copies `Convert the image "<name>" in BlotStudio into a BlotStudio figure.`; the `?` window links to the page (no name: no Copy request).
// The test spawns its own child (the app needs its user-data folder set before it is ready).
//   npm run build && npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-visual-suggest-figure.js
import { app, clipboard } from 'electron'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { buildMcpFixture, type McpFixture } from './helpers/mcpFixture'
import { buildProblem, drawnTextProblems, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'
import { startServer, writeSettings, type ServerSession } from './helpers/mcpHarness'

const isChild = process.env['BS_SF_CHILD'] === '1'
const lines: string[] = []
let failures = 0
function check(ok: boolean, what: string, detail = ''): void {
  lines.push(`  ${ok ? 'ok  ' : 'FAIL'} ${what}${!ok && detail ? `: ${detail}` : ''}`)
  if (!ok) failures++
}

type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const FIGURE = 'Figure 1 (converted)'
const MENU = `[...document.querySelectorAll('.bs-context-menu-item')].map((e) => (e.textContent || '').trim())`
const CLICK_MENU = (label: string): string => `(() => { const e = [...document.querySelectorAll('.bs-context-menu-item')].find((x) => (x.textContent || '').trim() === ${JSON.stringify(label)}); if (!e) return false; e.click(); return true })()`
const ROW = (starts: string): string =>
  `[...document.querySelectorAll('.bs-tree-row')].find((x) => (((x.querySelector('.bs-tree-name') || x.querySelector('.bs-tree-cell--name') || {}).textContent) || '').trim().startsWith(${JSON.stringify(starts)})) || null`

async function rightClickEl(a: RealApp, code: string): Promise<boolean> {
  const at = await a.js<{ x: number; y: number } | null>(`(() => { const e = ${code}; if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const b = e.getBoundingClientRect(); return { x: b.left + Math.min(60, b.width / 2), y: b.top + b.height / 2 } })()`)
  if (!at) return false
  const wc = a.win.webContents
  wc.sendInputEvent({ type: 'mouseMove', x: Math.round(at.x), y: Math.round(at.y) })
  wc.sendInputEvent({ type: 'mouseDown', x: Math.round(at.x), y: Math.round(at.y), button: 'right', clickCount: 1 })
  wc.sendInputEvent({ type: 'mouseUp', x: Math.round(at.x), y: Math.round(at.y), button: 'right', clickCount: 1 })
  await a.sleep(500)
  return true
}

const figureIdByName = (a: RealApp, name: string): Promise<string | null> =>
  a.js<string | null>(`window.api.filesystem.list().then((rows) => rows.find((r) => r.type === 'figurePanel' && r.name === ${JSON.stringify(name)})?.id ?? null)`)

async function child(): Promise<void> {
  const root = process.env['BS_SF_ROOT'] ?? ''
  const fx = JSON.parse(process.env['BS_SF_FX'] ?? '{}') as McpFixture
  const size = JSON.parse(process.env['BS_SF_SIZE'] ?? '{}') as { w: number; h: number; name: string }
  const ud = path.join(root, 'ud-normal')
  prepareRealApp(ud)
  await app.whenReady()
  let server: ServerSession | null = null
  try {
    const a = await launchRealApp(root)
    await a.size(1280, 800)
    server = await startServer({ userData: ud })
    const proposal: J = {
      name: FIGURE,
      imageId: fx.images.actin,
      rows: 4,
      cols: 4,
      colWidths: [70, 60, 60, 70],
      cells: [
        { row: 1, col: 2, text: 'Control', rotation: -45, align: 'left' },
        { row: 1, col: 3, runs: [{ text: 'LPS' }, { text: '30', sub: true }, { text: ' min', bold: true }] },
        { row: 2, col: 1, text: '42 kDa', align: 'right' },
        { row: 2, col: 4, text: 'β-actin', symbol: 'pointer-left' },
        { row: 3, col: 4, text: 'pERK' }
      ],
      merges: [],
      borders: [{ row: 1, col: 2, edges: ['bottom'], bracket: 4 }],
      panels: [
        { row: 2, col: 2, colSpan: 2, cropName: 'Actin blot', protein: 'β-actin', source: { imageId: fx.images.actin, rect: { x: 10, y: 40, width: Math.floor(size.w * 0.8), height: Math.floor(size.h / 2) } } },
        { row: 3, col: 2, colSpan: 2, cropName: 'Reused', source: { cropId: fx.crops.phospho } }
      ],
      reason: 'Your old Figure 1, rebuilt from its picture.'
    }
    const r = await server.call('suggest_figure', proposal)
    check(!r.isError && /1 suggestion is waiting for you in BlotStudio\./.test(r.text), 'the server stored the proposed figure', r.text.slice(0, 200))
    check(await a.waitFor(`document.querySelector('.bs-ai-suggestions-btn')?.textContent === 'Suggestions (1)'`, 9000), 'the title bar shows `Suggestions (1)`')
    await a.clickEl(`(b) => b.classList.contains('bs-ai-suggestions-btn')`, 'button')
    check(await a.waitFor(`document.querySelector('[data-suggestion-kind="new_figure"]') !== null`, 6000), 'the panel shows the new_figure card')
    const text = await a.js<string>(`document.querySelector('[data-suggestion-kind="new_figure"]')?.innerText ?? ''`)
    check(['New figure', FIGURE, '4 × 4', '2 panels', 'Your old Figure 1, rebuilt from its picture.', 'Accept', 'Reject'].every((t) => text.includes(t)), 'the card: New figure, the name, 4 × 4, 2 panels, the reason, Accept / Reject', text.slice(0, 300))
    check(await a.waitFor(`(() => { const i = document.querySelector('[data-ai-figure-preview]'); return !!i && i.complete && i.naturalWidth > 0 })()`, 12000), 'the preview is drawn (an image of the figure)')
    const preview = await a.js<J>(`(async () => {
      const i = document.querySelector('[data-ai-figure-preview]')
      const b = i.getBoundingClientRect()
      const c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(i, 0, 0)
      const d = g.getImageData(0, 0, c.width, c.height).data
      let ink = 0, grey = 0
      for (let k = 0; k < d.length; k += 4) { if (d[k] < 200 || d[k + 1] < 200 || d[k + 2] < 200) ink++; if (Math.abs(d[k] - d[k + 1]) < 8 && d[k] > 20 && d[k] < 235) grey++ }
      return { w: b.width, natural: i.naturalWidth, h: i.naturalHeight, ink, grey, px: d.length / 4 }
    })()`)
    check(preview.w > 0 && preview.w <= 480, 'the preview is at most 480 px wide', JSON.stringify(preview))
    check(preview.ink > preview.px * 0.05 && preview.grey > 200, 'the preview has ink: the blot panels from the picture and the text', JSON.stringify(preview))
    const problems = (await drawnTextProblems(a, '[data-suggestion-kind="new_figure"]')).filter((p) => !p.includes('is not inside the window'))
    check(problems.length === 0, 'the card: text 12 px or larger, 4.5:1, nothing cut off', problems.slice(0, 3).join(' | '))
    if (process.env['QA_SHOTS']) await a.shot(path.join(process.env['QA_SHOTS'], 'suggest-figure-card-1280x800.png'))

    // ---- Accept opens the figure
    await a.clickEl(`(b) => b.textContent.trim() === 'Accept' && b.closest('[data-suggestion-kind="new_figure"]') !== null`, '.bs-ai-suggestions button')
    check(await a.waitFor(`document.querySelector('.bs-ai-suggestions') === null`, 6000), 'Accept closes the panel')
    const opened = await a.waitFor(`!!document.querySelector('.bs-figure-grid-canvas') && document.body.innerText.includes(${JSON.stringify(FIGURE)})`, 12000)
    check(opened, 'the new figure opens in My Figures')
    const id = await figureIdByName(a, FIGURE)
    const contents = id ? await a.js<J>(`window.api.figurePanels.get(${JSON.stringify(id)})`) : null
    const texts: string[] = (contents?.cells ?? []).map((c: J) => c.text_value).filter((t: unknown) => typeof t === 'string')
    check(!!id && ['Control', 'LPS30 min', '42 kDa', '◀ β-actin', 'pERK'].every((t) => texts.includes(t)) && (contents?.cells ?? []).filter((c: J) => c.content_type === 'crop').length === 2, 'the figure holds the proposal: its text cells and its two panels', JSON.stringify(texts))
    if (process.env['QA_SHOTS']) await a.shot(path.join(process.env['QA_SHOTS'], 'suggest-figure-opened-1280x800.png'))
    check(await a.clickEl(`(b) => b.getAttribute('aria-label') === 'Undo'`, 'header button'), 'the title bar Undo')
    check(await a.waitFor(`window.api.filesystem.list().then((rows) => !rows.some((r) => r.type === 'figurePanel' && r.name === ${JSON.stringify(FIGURE)}))`, 8000), 'one Undo takes the whole new figure back')
    check(await a.waitFor(`window.api.annotations.list(${JSON.stringify(fx.images.actin)}).then((rows) => !rows.some((r) => r.entry_name === 'Actin blot'))`, 6000), 'and its new crop')

    // ---- AF-3: the image's right-click menu and the help page
    await a.clickEl(`(b) => (b.textContent || '').trim() === 'Import and Label'`, '.bs-topbar-tab')
    await a.sleep(600)
    check(await a.waitFor(`(${ROW(size.name)}) !== null`, 8000), 'the library tree shows the picture')
    check(await rightClickEl(a, ROW(size.name)), 'right-clicked the picture in the library tree')
    const menu = await a.js<string[]>(MENU)
    check(menu.includes('Convert to figure with AI…'), `the image's menu offers Convert to figure with AI… (${menu.join(' | ')})`)
    await a.js(CLICK_MENU('Convert to figure with AI…'))
    check(await a.waitFor(`document.querySelector('[aria-label="Convert an old figure with AI"]') !== null`, 4000), 'it opens the page `Convert an old figure with AI`')
    const page = await a.js<string>(`document.querySelector('[aria-label="Convert an old figure with AI"]')?.innerText ?? ''`)
    const request = `Convert the image "${size.name}" in BlotStudio into a BlotStudio figure.`
    check(page.includes('Import the picture of your old figure.') && page.includes(`ask: ${request}`) && page.includes('Check every label: AI can misread text.'), 'the page has the three steps with the image name filled in', page.slice(0, 400))
    const pageProblems = (await drawnTextProblems(a, '[aria-label="Convert an old figure with AI"]')).filter((p) => !p.includes('is not inside the window'))
    check(pageProblems.length === 0, 'the page: text 12 px or larger, 4.5:1, nothing cut off', pageProblems.slice(0, 3).join(' | '))
    if (process.env['QA_SHOTS']) await a.shot(path.join(process.env['QA_SHOTS'], 'convert-help-1280x800.png'))
    clipboard.writeText('before')
    await a.clickEl(`(b) => b.textContent.trim() === 'Copy request'`, '[aria-label="Convert an old figure with AI"] button')
    await a.sleep(500)
    check(clipboard.readText() === request, '`Copy request` copies the sentence of step 2', clipboard.readText())
    await a.clickEl(`(b) => b.textContent.trim() === 'Close'`, '[aria-label="Convert an old figure with AI"] button')
    check(await a.waitFor(`document.querySelector('[aria-label="Convert an old figure with AI"]') === null`, 3000), 'Close closes it')
    // from the `?` window
    await a.clickEl(`(b) => b.getAttribute('aria-label') === 'Help'`, 'button')
    check(await a.waitFor(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Convert an old figure with AI')`, 5000), 'the `?` window links to the page')
    await a.clickEl(`(b) => b.textContent.trim() === 'Convert an old figure with AI'`, 'button')
    check(await a.waitFor(`document.querySelector('[aria-label="Convert an old figure with AI"]') !== null`, 4000), 'the link opens the page')
    const noName = await a.js<J>(`(() => { const d = document.querySelector('[aria-label="Convert an old figure with AI"]'); return { text: d?.innerText ?? '', copy: [...(d?.querySelectorAll('button') ?? [])].some((b) => b.textContent.trim() === 'Copy request') } })()`)
    check(noName.text.includes('Convert the image "<name>" in BlotStudio') && !noName.copy && !(await a.js<boolean>(`document.querySelector('.bs-tutorial-flow-list') !== null`)), 'without an image: `<name>` in step 2, no Copy request; the tour window closed', JSON.stringify(noName))
  } catch (error) {
    check(false, 'the run failed', error instanceof Error ? error.stack ?? error.message : String(error))
  } finally {
    await server?.close().catch(() => undefined)
  }
  fs.writeFileSync(process.env['BS_SF_OUT'] ?? '', lines.join('\n') + '\n')
  app.exit(failures === 0 ? 0 : 1)
}

async function parent(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `${process.env['BS_TEMP_PREFIX'] ?? 'bs'}-306-sf-`))
  try {
    const fx = await buildMcpFixture(root)
    const ro = new Database(path.join(fx.library, 'project.sqlite'), { readonly: true })
    const size = ro.prepare('SELECT i.pixel_width AS w, i.pixel_height AS h, f.name FROM images i JOIN filesystem_items f ON f.id = i.id WHERE i.id = ?').get(fx.images.actin) as { w: number; h: number; name: string }
    ro.close()
    const ud = path.join(root, 'ud-normal')
    const seeded = JSON.parse(fs.readFileSync(path.join(ud, 'settings.json'), 'utf8')) as Record<string, unknown>
    writeSettings(ud, { ...seeded, aiAccessEnabled: true, aiAllow: { images: true }, aiSuggestEnabled: true })
    const out = path.join(root, 'child.txt')
    const env: NodeJS.ProcessEnv = { ...process.env, BS_SF_CHILD: '1', BS_SF_ROOT: root, BS_SF_FX: JSON.stringify(fx), BS_SF_SIZE: JSON.stringify(size), BS_SF_OUT: out }
    delete env['ELECTRON_RUN_AS_NODE']
    const run = spawnSync(process.execPath, [process.argv[1]], { env, cwd: path.resolve('.'), windowsHide: true, timeout: 240000, stdio: 'ignore' })
    if (fs.existsSync(out)) {
      const text = fs.readFileSync(out, 'utf8').trimEnd()
      lines.push(text)
      failures += text.split('\n').filter((l) => l.includes('FAIL')).length
    } else check(false, 'the app run wrote no result', `exit ${run.status}`)
  } finally {
    try {
      fs.rmSync(root, { recursive: true, force: true })
    } catch {
      // a lock on the temp folder
    }
  }
}

app.on('window-all-closed', () => undefined)
if (isChild) void child()
else {
  void app.whenReady().then(async () => {
    try {
      await parent()
    } catch (error) {
      check(false, 'the run failed', error instanceof Error ? error.stack ?? error.message : String(error))
    }
    console.log(lines.join('\n'))
    console.log(failures === 0 ? 'verify-visual-suggest-figure: all checks passed' : `verify-visual-suggest-figure: ${failures} FAILED`)
    if (process.env['BS_VERIFY_LOG']) fs.writeFileSync(process.env['BS_VERIFY_LOG'], lines.join('\n') + '\n')
    app.exit(failures === 0 ? 0 : 1)
  })
}
