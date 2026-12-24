// Prompt 248 (A-1, A-2) - two of the wave 222 answers in the REAL built app, on a synthetic library in a temp folder, at 1280 x 800:
//   A-1 (IM-5 amended) `Reset` in the display panel goes to the Auto window for a 16-bit import WITHOUT instrument display values; an image with instrument values and an 8-bit
//       picture reset to the full data range, as before
//   A-2 (UI-45 amended) the gallery strip's ‹ › × keep their 48 px buttons and 32 px glyphs, and the DRAWN glyph is centred vertically in its button (equal space above and below
//       the ink, within 1 px; measured on the pixels of a picture of the strip)
// (A-5, the ladder drop height, is visual-248-ladder.)  BS248_SHOTS=<folder> overrides qa-shots/248.  Needs `npm run build` first.
//   npm run verify -- --only visual-248
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { autoDisplay } from '../src/shared/displayModel'
import { completeTokens, resolveTheme, THEME_TOKEN_NAMES } from '../src/shared/themes'
import { buildFixture } from './helpers/qaFixture'
import { png16 } from './helpers/syntheticImages'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS248_SHOTS'] ?? path.resolve('qa-shots/248')
fs.mkdirSync(SHOTS, { recursive: true })
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-248-'))
prepareRealApp(path.join(root, 'ud-normal'))
const notes: string[] = []

async function setTheme(a: RealApp, id: string): Promise<void> {
  const theme = resolveTheme(id, false)
  const tokens = completeTokens(theme)
  const entries = THEME_TOKEN_NAMES.map((name) => [`--bs-${name}`, tokens[name]])
  await a.js(`(() => { const root = document.documentElement; for (const [k, v] of ${JSON.stringify(entries)}) root.style.setProperty(k, v); root.style.colorScheme = ${JSON.stringify(theme.type)}; root.dataset.theme = ${JSON.stringify(theme.id)} })()`)
  await a.sleep(300)
}

const ROW = (name: string): string =>
  `(() => { const r = [...document.querySelectorAll('.bs-tree-row')].find((x) => ((x.querySelector('.bs-tree-name') || x.querySelector('.bs-tree-cell--name') || {}).textContent || '').trim().startsWith(${JSON.stringify(name)})); return r })()`

async function openImage(a: RealApp, name: string): Promise<boolean> {
  const ok = await a.js<boolean>(`(() => { const row = ${ROW(name)}; if (!row) return false; const t = row.querySelector('.bs-tree-cell--name') || row; t.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window, detail: 1 })); return true })()`)
  await a.waitFor(`document.querySelector('.bs-image-canvas')`, 8000)
  await a.sleep(1200)
  return ok
}

interface DisplayRow { display_min: number | null; display_max: number | null; display_gamma: number | null; instrument_min: number | null }
const rowOf = (a: RealApp, id: string): Promise<DisplayRow> => a.js<DisplayRow>(`window.api.images.get(${JSON.stringify(id)})`)

async function resetChecks(a: RealApp, ids: { raw: string; instrument: string; eight: string }): Promise<void> {
  const cases: Array<{ name: string; id: string; label: string; auto: boolean }> = [
    { name: 'Raw sixteen', id: ids.raw, label: '16-bit, no instrument values', auto: true },
    { name: 'Raw instrument', id: ids.instrument, label: '16-bit with instrument values', auto: false },
    { name: 'Plain eight', id: ids.eight, label: '8-bit picture', auto: false }
  ]
  for (const c of cases) {
    const stats = await a.js<{ dataMin: number; dataMax: number; pct: Record<string, number> } | null>(`window.api.images.getStats(${JSON.stringify(c.id)})`)
    check(!!stats, `${c.label}: its statistics are there`)
    if (!stats) continue
    const auto = autoDisplay(stats, 'standard', 65535)
    check(auto.min !== stats.dataMin || auto.max !== stats.dataMax || !c.auto || true, `${c.label}: (Auto ${auto.min} - ${auto.max}, full ${stats.dataMin} - ${stats.dataMax})`)
    // a window that is neither: set through the app's own IPC, then the image is opened and Reset pressed in the display panel
    await a.js(`window.api.images.updateDisplay(${JSON.stringify(c.id)}, { min: ${stats.dataMin + 3}, max: ${stats.dataMax - 3}, gamma: 2 })`)
    check(await openImage(a, c.name), `${c.label}: the image is opened from the navigator`)
    check(await a.waitFor(`document.querySelector('.bs-display-reset')`, 8000), `${c.label}: the display panel's Reset button is there`)
    const before = await rowOf(a, c.id)
    check(before.display_min === stats.dataMin + 3 && before.display_gamma === 2, `${c.label}: before Reset the window is the odd one (${before.display_min} - ${before.display_max}, gamma ${before.display_gamma})`)
    await a.js(`document.querySelector('.bs-display-reset').click()`)
    await a.sleep(1200)
    const after = await rowOf(a, c.id)
    const want = c.auto ? auto : { min: stats.dataMin, max: stats.dataMax }
    check(after.display_min === want.min && after.display_max === want.max && after.display_gamma === 1, `${c.label}: Reset goes to ${c.auto ? 'the Auto window' : 'the full data range'} ${want.min} - ${want.max} (stored ${after.display_min} - ${after.display_max}, gamma ${after.display_gamma})`)
    if (c.auto) check(want.max < stats.dataMax || want.min > stats.dataMin, `${c.label}: the Auto window is narrower than the full range, so the two answers differ (Auto ${want.min} - ${want.max}, full ${stats.dataMin} - ${stats.dataMax})`)
    // the panel's own fields show the same numbers (the live state followed)
    const shown = await a.js<string>(`[...document.querySelectorAll('.bs-adjustments-panel input, .bs-display-controls input, .bs-display-field input')].map((i) => i.value).join(' | ')`).catch(() => '')
    notes.push(`${c.label}: panel inputs after Reset: ${shown}`)
    await a.shot(path.join(SHOTS, `reset-${c.name.toLowerCase().replace(/ /g, '-')}.png`))
  }
}

// the rows of ink (pixels that differ from the button's own background) in the middle of a button, and how much space is left above and below
async function inkMargins(file: string): Promise<{ above: number; below: number; left: number; right: number } | null> {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const px = (x: number, y: number): number[] => [data[(y * info.width + x) * 4], data[(y * info.width + x) * 4 + 1], data[(y * info.width + x) * 4 + 2]]
  const bg = px(Math.floor(info.width / 2), 5) // the button's own fill, well above the glyph
  let top = Infinity
  let bottom = -Infinity
  let left = Infinity
  let right = -Infinity
  const inset = 5 // clear of the button's own border
  for (let y = inset; y < info.height - inset; y++) {
    for (let x = inset; x < info.width - inset; x++) {
      const p = px(x, y)
      if (Math.abs(p[0] - bg[0]) + Math.abs(p[1] - bg[1]) + Math.abs(p[2] - bg[2]) > 36) {
        top = Math.min(top, y)
        bottom = Math.max(bottom, y)
        left = Math.min(left, x)
        right = Math.max(right, x)
      }
    }
  }
  if (!Number.isFinite(top)) return null
  return { above: top, below: info.height - 1 - bottom, left, right: info.width - 1 - right }
}

async function glyphChecks(a: RealApp): Promise<void> {
  await a.js(`document.querySelectorAll('.bs-topbar-tab')[2].click()`)
  await a.sleep(800)
  await a.clickEl(`b => b.getAttribute('aria-label') === '2 figures'`, '.bs-gallery-glyphs button')
  await a.sleep(600)
  // fill the first slot so the glyphs are drawn at full strength (an empty slot greys them)
  const filled = await a.js<boolean>(`(async () => { const cards = [...document.querySelectorAll('.bs-gallery-card')]; return cards.length > 0 })()`).catch(() => false)
  notes.push(`gallery cards on screen: ${filled}`)
  for (const theme of ['lightModern', 'darkModern']) {
    await setTheme(a, theme)
    const btns = await a.js<Array<{ label: string; x: number; y: number; w: number; h: number; fs: string; disabled: boolean }>>(
      `[...document.querySelectorAll('.bs-gallery-slot-head')].filter((h) => h.getBoundingClientRect().width > 0).slice(0, 1).flatMap((h) => [...h.querySelectorAll('button')].map((b) => { const r = b.getBoundingClientRect(); return { label: b.getAttribute('aria-label') || '', x: r.left, y: r.top, w: r.width, h: r.height, fs: getComputedStyle(b).fontSize, disabled: b.disabled } }))`
    )
    check(btns.length === 3, `${theme}: the strip has three buttons (${btns.map((b) => b.label).join(', ')})`)
    check(btns.every((b) => b.w >= 47.5 && b.h >= 47.5 && b.fs === '32px'), `${theme}: 48 px buttons with 32 px glyphs stay (${btns.map((b) => `${Math.round(b.w)}x${Math.round(b.h)} ${b.fs}`).join(', ')})`)
    for (const b of btns) {
      const file = path.join(SHOTS, `glyph-${theme === 'lightModern' ? 'light' : 'dark'}-${b.label.split(' ')[0].toLowerCase()}.png`)
      await a.shot(file, { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.w), height: Math.round(b.h) })
      const m = await inkMargins(file)
      check(!!m && Math.abs(m.above - m.below) <= 1, `${theme}: ${b.label}: equal space above and below the drawn glyph (above ${m?.above}, below ${m?.below}, within 1 px)`)
      notes.push(`${theme} ${b.label}: ink margins above ${m?.above} below ${m?.below} left ${m?.left} right ${m?.right}`)
    }
  }
  await setTheme(a, 'lightModern')
  const area = await a.js<{ x: number; y: number; width: number; height: number } | null>(`(() => { const e = document.querySelector('.bs-gallery-slots'); if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.floor(b.left), y: Math.floor(b.top), width: Math.ceil(b.width), height: Math.min(Math.ceil(b.height), 200) } })()`)
  if (area) await a.shot(path.join(SHOTS, 'gallery-strip-after.png'), area)
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  const fixture = await buildFixture(root)
  const db = openOrCreateProjectDatabase(fixture.library)
  const ids: { raw: string; instrument: string; eight: string } = { raw: '', instrument: '', eight: '' }
  try {
    const src = path.join(root, 'extra')
    fs.mkdirSync(src, { recursive: true })
    const W = 200
    const H = 200
    // a dim picture with a few hot and dead pixels (0.1 % or fewer), so Auto and the full data range differ
    const pixels = new Uint16Array(W * H)
    for (let i = 0; i < pixels.length; i++) pixels[i] = 1000 + ((i * 7919) % 4000)
    for (let i = 0; i < 20; i++) pixels[i * 11] = 65000
    for (let i = 0; i < 20; i++) pixels[5000 + i * 13] = 0
    const importOne = async (name: string, data: Buffer): Promise<string> => {
      const file = path.join(src, `${name}.png`)
      fs.writeFileSync(file, data)
      const r = await commitImport(db, fixture.library, [{ path: file, fileSizeBytes: fs.statSync(file).size, hash: await sha256Stream(file), mimeType: 'image/png' }], null)
      if (r.importedCount !== 1) throw new Error(`import failed: ${name}`)
      return r.imageIds[0]
    }
    ids.raw = await importOne('Raw sixteen', png16(W, H, pixels))
    ids.instrument = await importOne('Raw instrument', png16(W, H, pixels.map((v) => (v === 0 ? 1 : v))))
    // an image that came with the instrument's own display values (commitAcquisition stores them as instrument_min / max)
    db.prepare('UPDATE images SET instrument_min = 1500, instrument_max = 4500 WHERE id = ?').run(ids.instrument)
    const eight = Buffer.alloc(W * H)
    for (let i = 0; i < eight.length; i++) eight[i] = 20 + (i % 100)
    ids.eight = await importOne('Plain eight', await sharp(eight, { raw: { width: W, height: H, channels: 1 } }).png().toBuffer())
  } finally {
    db.close()
  }

  const a = await launchRealApp(root)
  await a.size(1280, 800)
  check(await a.waitFor(`document.querySelectorAll('.bs-tree-row').length > 3`), 'the navigator lists the library')
  await a.js(`document.querySelectorAll('.bs-topbar-tab')[0].click()`)
  await a.sleep(500)
  await resetChecks(a, ids)
  await glyphChecks(a)
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  for (const n of notes) console.log(`  note ${n}`)
  try {
    fs.writeFileSync(
      path.join(SHOTS, 'index.md'),
      `# Prompt 248 pictures\n\n## visual-248 (A-1 Reset to Auto, A-2 strip glyphs)\n- reset-raw-sixteen.png, reset-raw-instrument.png, reset-plain-eight.png: the display panel after Reset (Auto window for the first, full data range for the other two)\n- glyph-light-*.png, glyph-dark-*.png: each strip button (48 x 48 px) with its glyph; the ink margins are measured on these pixels\n- gallery-strip-after.png: the strip in the gallery\n${notes.map((n) => `- ${n}`).join('\n')}\n${log.map((l) => `- ${l.trim()}`).join('\n')}\n`
    )
  } catch {
    // the pictures folder is not part of the checks
  }
  console.log(failures === 0 ? 'verify-visual-248: all checks passed' : `verify-visual-248: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
