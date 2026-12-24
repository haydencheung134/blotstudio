// Prompt 244 (spec Rev 312 Q-6, Q-7) in the REAL built app, on a SYNTHETIC library in a temp folder (never a user's), at 1280 x 800 and a non-maximised 1100 x 750:
//   - Q-7: the crop, MW marker and Region selectors all carry the same small ▾ (one shared control, ToolPicker `arrow`): 12 px or larger, 4.5:1, inside the window, right of the text; a click on it
//     opens the list and never arms or disarms a tool; a quick click on the text keeps its native behaviour (the tool toggles, the list stays closed). Closed and open pictures.
//   - Q-6: the `Finish ▾` format chips (12 px or larger; the selected chip 4.5:1) and the Verify passport window (headings 12 px or larger; the green `Matches` 4.5:1), in all four themes;
//     the measured ratios are written into the output.
// Pictures go to qa-shots/244/ (BS244_SHOTS overrides) with index.md. Needs `npm run build` first.
//   npm run verify -- --lane 244 --only visual-244 --timeout 300
import { app, dialog } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, drawnTextProblems, launchRealApp, prepareRealApp, type RealApp, showSettingsPage } from './helpers/realApp'
import { libraryPassportFolders } from './helpers/passportLibrary'
import { completeTokens, resolveTheme, THEMES, THEME_TOKEN_NAMES } from '../src/shared/themes'

const SHOTS = process.env['BS244_SHOTS'] ?? path.resolve('qa-shots/244')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-244-visual-'))
prepareRealApp(path.join(root, 'ud-normal'))

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string, detail = ''): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${!cond && detail ? `: ${detail}` : ''}`)
  if (!cond) failures++
}
const shots: string[] = []
let openAnswer = ''
const d = dialog as unknown as Record<string, unknown>
d.showOpenDialog = async () => ({ canceled: false, filePaths: [openAnswer] })
d.showSaveDialog = async () => ({ canceled: true })
d.showMessageBox = async () => ({ response: 0, checkboxChecked: false })

async function shotOf(a: RealApp, name: string, selector: string, caption: string, pad = 8): Promise<void> {
  const rect = await a.js<{ x: number; y: number; width: number; height: number } | null>(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; const b = e.getBoundingClientRect(); const x = Math.max(0, Math.floor(b.left) - ${pad}); const y = Math.max(0, Math.floor(b.top) - ${pad}); return { x, y, width: Math.min(window.innerWidth - x, Math.ceil(b.width) + ${pad * 2}), height: Math.min(window.innerHeight - y, Math.ceil(b.height) + ${pad * 2}) } })()`)
  await a.shot(path.join(SHOTS, name), rect ?? undefined)
  shots.push(`- \`${name}\`: ${caption}`)
}
async function sizeTo(a: RealApp, w: number, h: number): Promise<void> {
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(w, h)
}
async function setTheme(a: RealApp, id: string): Promise<void> {
  const theme = resolveTheme(id, false)
  const tokens = completeTokens(theme)
  const entries = THEME_TOKEN_NAMES.map((name) => [`--bs-${name}`, tokens[name]])
  await a.js(`(() => { const root = document.documentElement; for (const [k, v] of ${JSON.stringify(entries)}) root.style.setProperty(k, v); root.style.colorScheme = ${JSON.stringify(theme.type)}; root.dataset.theme = ${JSON.stringify(theme.id)} })()`)
  await a.sleep(300)
}
// the drawn contrast ratio and font size of the first element matching `selector` (the colour behind it is composited from its ancestors, white when none is opaque)
const MEASURE = (selector: string): string => `(() => {
  const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null
  const parse = (c) => { const m = c.match(/rgba?\\(([^)]+)\\)/); if (!m) return null; const p = m[1].split(',').map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1] }
  const lum = (c) => { const f = (v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4) }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]) }
  const layers = []
  for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c[3] > 0) { layers.push(c); if (c[3] >= 1) break } }
  let base = [255, 255, 255, 1]
  for (let i = layers.length - 1; i >= 0; i--) { const c = layers[i]; base = [c[0] * c[3] + base[0] * (1 - c[3]), c[1] * c[3] + base[1] * (1 - c[3]), c[2] * c[3] + base[2] * (1 - c[3]), 1] }
  const cs = getComputedStyle(el); const fg = parse(cs.color)
  const mixed = [fg[0] * fg[3] + base[0] * (1 - fg[3]), fg[1] * fg[3] + base[1] * (1 - fg[3]), fg[2] * fg[3] + base[2] * (1 - fg[3]), 1]
  const hi = Math.max(lum(mixed), lum(base)); const lo = Math.min(lum(mixed), lum(base))
  return { ratio: Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100, size: parseFloat(cs.fontSize), text: (el.textContent || '').trim().slice(0, 30) }
})()`
async function measure(a: RealApp, selector: string): Promise<{ ratio: number; size: number; text: string } | null> {
  return a.js<{ ratio: number; size: number; text: string } | null>(MEASURE(selector))
}
const toastHas = (text: string): string => `[...document.querySelectorAll('.bs-toast')].some((e) => (e.textContent || '').includes(${JSON.stringify(text)}))`
async function openMenu(a: RealApp): Promise<boolean> {
  for (let i = 0; i < 3; i++) {
    if (await a.js<boolean>(`Boolean(document.querySelector('.bs-figure-grid-export-menu'))`)) return true
    await a.clickEl(`b => (b.textContent || '').trim() === '▾'`, '.bs-figure-grid-finish-wrap button')
  }
  return a.js<boolean>(`Boolean(document.querySelector('.bs-figure-grid-export-menu'))`)
}
const esc = async (a: RealApp): Promise<void> => {
  await a.js(`(document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
  await a.sleep(400)
}

// Q-7: one selector (a zone's data-tutorial name)
async function selectorPart(a: RealApp, zone: string, label: string, w: number, h: number): Promise<void> {
  const Z = `[data-tutorial="${zone}"]`
  const geo = await a.js<{ fontPx: number; inside: boolean; right: boolean; text: string; h: number } | null>(`(() => { const m = document.querySelector('${Z} .bs-tool-picker__more'); const e = document.querySelector('${Z} .bs-tool-picker__entry'); if (!m || !e) return null; const b = m.getBoundingClientRect(); const eb = e.getBoundingClientRect(); return { fontPx: parseFloat(getComputedStyle(m).fontSize), inside: b.left >= 0 && b.right <= window.innerWidth && b.top >= 0 && b.bottom <= window.innerHeight, right: b.left >= eb.right - 1, text: m.textContent.trim(), h: b.height } })()`)
  check(geo !== null && geo.text === '▾' && geo.fontPx >= 12 && geo.inside && geo.right && geo.h >= 20, `${w}: ${label}: the ▾ sits right of the text, inside the window, ${geo?.fontPx} px`, JSON.stringify(geo))
  const m = await measure(a, `${Z} .bs-tool-picker__more`)
  log.push(`     ${label} ▾ measured ${m?.ratio}:1, ${m?.size} px`)
  const prob = await drawnTextProblems(a, `${Z} .bs-tool-picker__more`)
  check(prob.length === 0 && (m?.ratio ?? 0) >= 4.5, `${w}: ${label}: the ▾ reads at 4.5:1 (${m?.ratio}:1) and is not cut off`, prob.join('; '))
  const state = (): Promise<{ open: boolean; active: boolean }> => a.js(`({ open: !!document.querySelector('.bs-tool-picker__list'), active: !!document.querySelector('${Z} .bs-tool-picker--active') })`)
  await esc(a)
  const s0 = await state()
  check(!s0.open, `${w}: ${label}: the list is closed at the start`)
  await shotOf(a, `${zone}-closed-${w}.png`, Z, `${label} selector with its ▾ (closed) at ${w} x ${h}`)
  check(await a.clickEl(`() => true`, `${Z} .bs-tool-picker__more`), `${w}: ${label}: the ▾ pressed`)
  check(await a.waitFor(`document.querySelectorAll('.bs-tool-picker__list [data-tool-row]').length >= 2`, 4000), `${w}: ${label}: the ▾ opens the list`)
  const rows = await a.js<string[]>(`[...document.querySelectorAll('.bs-tool-picker__list [data-tool-row]')].map((r) => r.getAttribute('data-tool-row'))`)
  log.push(`     ${label} list: ${rows.join(', ')}`)
  check((await state()).active === s0.active, `${w}: ${label}: the ▾ did not arm or disarm the tool (active stays ${s0.active})`)
  await shotOf(a, `${zone}-open-${w}.png`, '.bs-tool-picker__list', `${label} list opened by the ▾ at ${w} x ${h}`, 120)
  await esc(a)
  check(!(await state()).open, `${w}: ${label}: Esc closes the list`)
  // a quick click on the text keeps its native behaviour: the tool toggles and the list stays closed
  await a.js(`document.querySelector('${Z} .bs-tool-picker__entry').click()`)
  await a.sleep(500)
  const s1 = await state()
  check(s1.active !== s0.active && !s1.open, `${w}: ${label}: a quick click on the text toggles the tool and leaves the list closed`, JSON.stringify(s1))
  await a.js(`document.querySelector('${Z} .bs-tool-picker__entry').click()`)
  await a.sleep(500)
  check((await state()).active === s0.active, `${w}: ${label}: a second quick click puts it back`)
}

async function selectorsPart(a: RealApp): Promise<void> {
  await a.clickEl(`b => b.getAttribute('data-tutorial') === 'tab-uploadAndLabel' || (b.textContent || '').trim() === 'Import and Label'`)
  await a.sleep(700)
  await a.js(`(() => { const e = document.querySelector('[data-tree-name="Actin loading control.png"] .bs-tree-name') || document.querySelector('[data-tree-name="Actin loading control.png"]'); if (e) e.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })) })()`)
  check(await a.waitFor(`document.querySelector('[data-tutorial="mw-marker"] .bs-tool-picker__more')`, 15000), 'an image is open: the MW marker selector has a ▾', (await a.js<string[]>(`[...document.querySelectorAll('[data-tree-name]')].map((e) => e.getAttribute('data-tree-name'))`)).join(' | '))
  for (const [w, h] of [[1280, 800], [1100, 750]] as const) {
    log.push(`1. crop and MW marker ▾ at ${w} x ${h}`)
    await sizeTo(a, w, h)
    await selectorPart(a, 'crop-tool', 'Crop', w, h)
    await selectorPart(a, 'mw-marker', 'MW marker', w, h)
  }
  // Quantify opens the sub-bar with the Region selector
  await a.js(`document.querySelector('[data-tutorial="quantify"]').click()`)
  check(await a.waitFor(`document.querySelector('[data-tutorial="quant-region"] .bs-tool-picker__more')`, 8000), 'Quantify is on: the Region selector has a ▾')
  for (const [w, h] of [[1280, 800], [1100, 750]] as const) {
    log.push(`2. Region ▾ at ${w} x ${h}`)
    await sizeTo(a, w, h)
    await selectorPart(a, 'quant-region', 'Region', w, h)
  }
  await a.js(`document.querySelector('[data-tutorial="quantify"]').click()`)
  await a.sleep(500)
}

async function finishPart(a: RealApp): Promise<void> {
  await a.clickEl(`b => (b.textContent || '').trim() === 'My Figures'`)
  await a.sleep(700)
  await a.js(`(() => { const rows = [...document.querySelectorAll('.bs-tree-cell--name')].filter((e) => (e.textContent || '').trim().startsWith('Figure 3')); rows[0].click() })()`)
  await a.sleep(2500)
  for (const [w, h] of [[1280, 800], [1100, 750]] as const) {
    log.push(`3. Finish format chips at ${w} x ${h}`)
    await sizeTo(a, w, h)
    check(await openMenu(a), `${w}: the Finish menu opens`)
    for (const theme of THEMES) {
      await setTheme(a, theme.id)
      const chips = await a.js<number>(`document.querySelectorAll('.bs-figure-grid-finish-format button').length`)
      check(chips >= 3, `${w} ${theme.name}: the format chips are shown (${chips})`)
      const all = await a.js<Array<{ text: string; size: number }>>(`[...document.querySelectorAll('.bs-figure-grid-finish-format button')].map((b) => ({ text: (b.textContent || '').trim(), size: parseFloat(getComputedStyle(b).fontSize) }))`)
      check(all.every((c) => c.size >= 12), `${w} ${theme.name}: every chip is 12 px or larger (${all.map((c) => `${c.text} ${c.size}`).join(', ')})`)
      const sel = await measure(a, '.bs-figure-grid-finish-format--on')
      const plain = await measure(a, '.bs-figure-grid-finish-format button:not(.bs-figure-grid-finish-format--on)')
      log.push(`     ${theme.name}: selected chip "${sel?.text}" ${sel?.ratio}:1 (${sel?.size} px), other chip "${plain?.text}" ${plain?.ratio}:1`)
      check(sel !== null && sel.ratio >= 4.5 && sel.size >= 12, `${w} ${theme.name}: the selected chip reads at 4.5:1 (${sel?.ratio}:1)`)
      check(plain !== null && plain.ratio >= 4.5, `${w} ${theme.name}: an unselected chip reads at 4.5:1 (${plain?.ratio}:1)`)
      const prob = await drawnTextProblems(a, '.bs-figure-grid-finish-format')
      check(prob.length === 0, `${w} ${theme.name}: the chip row is 12 px or larger, 4.5:1, not cut off`, prob.join('; '))
      if (w === 1280 && (theme.id === 'lightModern' || theme.id === 'darkModern')) await shotOf(a, `finish-chips-${theme.type}.png`, '.bs-figure-grid-export-menu', `the \`Finish ▾\` list with its format chips, ${theme.name} at ${w} x ${h}`)
    }
    await setTheme(a, 'lightModern')
    await esc(a)
  }
}

async function verifyPart(a: RealApp, lib: string): Promise<void> {
  // a real passport of this figure, saved to the library by the app itself, so every row matches
  await sizeTo(a, 1280, 800)
  const before = new Set(libraryPassportFolders(lib))
  check(await openMenu(a), 'the Finish menu opens for Save to library')
  check(await a.clickEl(`b => (b.textContent || '').trim().startsWith('Save to library')`, '.bs-figure-grid-export-menu button'), 'Save to library pressed')
  check(await a.waitFor(toastHas('Saved to'), 60000), 'saved to the library')
  await a.sleep(1000)
  const folders = libraryPassportFolders(lib)
  const fresh = folders.find((f) => !before.has(f)) ?? folders[folders.length - 1]
  openAnswer = path.join(lib, 'passports', fresh, 'passport.json')
  for (const [w, h] of [[1280, 800], [1100, 750]] as const) {
    log.push(`4. Verify passport window at ${w} x ${h}`)
    await sizeTo(a, w, h)
    await a.clickEl(`b => (b.title || '') === 'Settings'`)
    await showSettingsPage(a, 'Save')
    await a.js(`document.querySelector('#bs-settings-export').scrollIntoView({ block: 'start' })`)
    check(await a.clickEl(`b => (b.textContent || '').trim() === 'Verify passport'`), `${w}: Verify passport pressed`)
    check(await a.waitFor(`document.querySelectorAll('.bs-verify .bs-verify-row').length > 0 && !document.querySelector('.bs-verify-summary')?.textContent?.includes('Checking')`, 30000), `${w}: the result is shown`)
    check(await a.waitFor(`!!document.querySelector('.bs-verify-row--matches')`, 5000), `${w}: a row says Matches`)
    for (const theme of THEMES) {
      await setTheme(a, theme.id)
      const head = await measure(a, '.bs-verify-heading')
      const matches = await measure(a, '.bs-verify-row--matches .bs-verify-row-status')
      const summary = await measure(a, '.bs-verify-summary--ok')
      log.push(`     ${theme.name}: heading "${head?.text}" ${head?.size} px ${head?.ratio}:1; Matches "${matches?.text}" ${matches?.ratio}:1; summary ${summary?.ratio}:1`)
      check(head !== null && head.size >= 12 && head.ratio >= 4.5, `${w} ${theme.name}: the headings are 12 px or larger at 4.5:1 (${head?.size} px, ${head?.ratio}:1)`)
      check(matches !== null && matches.ratio >= 4.5, `${w} ${theme.name}: the green Matches reads at 4.5:1 (${matches?.ratio}:1)`)
      check(summary === null || summary.ratio >= 4.5, `${w} ${theme.name}: the green summary reads at 4.5:1 (${summary?.ratio}:1)`)
      const sizes = await a.js<string[]>(`[...document.querySelectorAll('.bs-verify *')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && (n.textContent || '').trim()) && parseFloat(getComputedStyle(e).fontSize) < 12).map((e) => (e.textContent || '').trim().slice(0, 30))`)
      check(sizes.length === 0, `${w} ${theme.name}: no text in the window is under 12 px`, sizes.join('; '))
      if (w === 1280 && (theme.id === 'lightModern' || theme.id === 'darkModern')) await shotOf(a, `verify-${theme.type}.png`, '.bs-verify', `the Verify passport window, ${theme.name} at ${w} x ${h}`)
    }
    await setTheme(a, 'lightModern')
    await a.clickEl(`b => (b.textContent || '').trim() === 'Close'`, '.bs-verify button')
    await a.sleep(400)
    await a.clickEl(`b => (b.textContent || '').trim() === 'Close'`)
    await a.sleep(400)
  }
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  const fixture = await buildFixture(root)
  const a = await launchRealApp(root)
  await selectorsPart(a)
  await finishPart(a)
  await verifyPart(a, fixture.library)
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  if (shots.length > 0) {
    fs.mkdirSync(SHOTS, { recursive: true })
    fs.writeFileSync(path.join(SHOTS, 'index.md'), `# Prompt 244 - the shared ▾ on the MW marker and Region selectors; Finish chips and Verify window contrast\n\nMade by scripts/verify-visual-244.ts on a synthetic library (a temp folder), at 1280 x 800 and a non-maximised 1100 x 750.\n\n${shots.join('\n')}\n\n## Measured\n\n${log.filter((l) => l.startsWith('     ')).map((l) => '- ' + l.trim()).join('\n')}\n`)
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-244: all checks passed' : `verify-visual-244: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
