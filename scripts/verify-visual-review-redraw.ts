// Prompt 236 (spec Rev 310 IR-2) - `Re-draw and compare` in the REAL built app, on a SYNTHETIC library in a temp folder (never a user's). Three app runs, each its own process:
//   1. `make` (this process): a qaFixture library with three figures (Figure 2 with a chart, Figure 3 locked, Figure 4 a plain crop figure); the app's own Gallery makes the
//      review package of all three (Select, Ctrl+A, `Create review package`; the save dialog answered by the test), so `standard/<figure>.png` is the app's real drawing.
//   2. `open` at 1280 x 800: the package opened view-only; `Finish ▾ > Re-draw and compare` slowed down by the test: `Re-drawing figure 1 of 3`, `Stop` ends it after one
//      figure; then a full run: `Re-drawing figure k of 3` is shown, then all three figures MATCH; the window
//      sits inside the window, its text 12 px or larger; the package's cache folder is byte-identical afterwards and no user table changed (checksums).
//   3. `open` at 1100 x 750 (non-maximised), after the TEST changed a 7 x 7 pixel block inside the Actin crop in the package's library cache (the original Figure 3 alone uses):
//      the review pill's `Re-draw and compare`: Figure 3 DIFFERS with k > 0 pixels inside image areas, Figures 2 and 4 match; `Show differences` draws the picture with
//      magenta pixels; `Save report` writes the text report to a file the test chose; the cache folder byte-identical again.
// Pictures go to qa-shots/236/ (BS236_SHOTS overrides). Needs `npm run build` first.
//   npm run verify -- --lane 236 --only visual-review-redraw --timeout 300
import { app, dialog, ipcMain } from 'electron'
import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import sharp from 'sharp'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createBlankPanel, insertCropIntoCell } from '../src/main/db/figurePanelRepository'
import { unpackReviewPackage } from '../src/main/reviewPackage/openPackage'
import { resolveOriginalPathSync } from '../src/main/storage/originalFiles'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp } from './helpers/realApp'

const SESSION = process.env['BS236_SESSION'] ?? 'make'
const SHOTS = process.env['BS236_SHOTS'] ?? path.resolve('qa-shots/236')
const root = process.env['BS236_ROOT'] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'bs-236-redraw-'))
const RUN = process.env['BS236_RUN'] ?? '1' // 1 = unchanged at 1280 x 800, 2 = one pixel changed at 1100 x 750
const packagePath = path.join(root, 'made', 'Redraw paper.blotreview')
const userData = SESSION === 'make' ? path.join(root, 'ud-normal') : path.join(root, `ud-open-${RUN}`)
prepareRealApp(userData)

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

// ---------------------------------------------------------------- read-only proof helpers (files and user tables of the cache copy)
function hashTree(dir: string): Map<string, string> {
  const out = new Map<string, string>()
  const walk = (d: string): void => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p)
      else out.set(path.relative(dir, p), crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'))
    }
  }
  walk(dir)
  return out
}
function treeDifferences(a: Map<string, string>, b: Map<string, string>): string[] {
  const diffs: string[] = []
  for (const [k, v] of a) if (b.get(k) !== v) diffs.push(b.has(k) ? `${k} changed` : `${k} gone`)
  for (const k of b.keys()) if (!a.has(k)) diffs.push(`${k} added`)
  return diffs
}
function tableChecksums(dbPath: string): Map<string, string> {
  const db = new Database(dbPath, { readonly: true, fileMustExist: true })
  try {
    const out = new Map<string, string>()
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>
    for (const t of tables) {
      const rows = db.prepare(`SELECT * FROM "${t.name}"`).all()
      out.set(t.name, crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex'))
    }
    return out
  } finally {
    db.close()
  }
}

// ---------------------------------------------------------------- session 1: the library, and the package made by the app itself
async function makeSession(): Promise<void> {
  const fixture = await buildFixture(root, 'Fixture package')
  // a third figure: the Phospho-ERK crop alone (so the Actin original is used by Figure 3 only)
  const db = openOrCreateProjectDatabase(fixture.library)
  try {
    const phosphoCrop = (db.prepare("SELECT a.id FROM annotations a JOIN images i ON i.id = a.image_id WHERE i.original_filename LIKE 'Phospho%' AND a.tool = 'rectangle' LIMIT 1").get() as { id: string }).id
    const plain = createBlankPanel(db, { parentId: null, title: 'Figure 4 - Plain crop', numLanes: 4, notes: '', tagNames: [] }).id
    const cell = db.prepare('SELECT fc.id FROM figure_cells fc JOIN figure_rows fr ON fr.id = fc.row_id WHERE fr.panel_id = ? AND fc.column_start = 1 ORDER BY fr.row_order LIMIT 1').get(plain) as { id: string }
    const widths = JSON.parse((db.prepare('SELECT column_widths_json FROM figure_panels WHERE id = ?').get(plain) as { column_widths_json: string }).column_widths_json) as number[]
    insertCropIntoCell(db, cell.id, phosphoCrop, widths[1])
    const locked = db.prepare("SELECT fi.name AS title, fp.locked_at FROM figure_panels fp JOIN filesystem_items fi ON fi.id = fp.id WHERE fi.name LIKE 'Figure 3%'").get() as { title: string; locked_at: string | null }
    check(locked.locked_at !== null, `the fixture's Figure 3 is locked before the package is made (${locked.title})`)
  } finally {
    db.close()
  }
  const a = await launchRealApp(root)
  fs.mkdirSync(path.dirname(packagePath), { recursive: true })
  dialog.showSaveDialog = (async () => ({ canceled: false, filePath: packagePath })) as typeof dialog.showSaveDialog
  await a.clickEl(`b => (b.textContent || '').trim() === 'Gallery'`)
  check(await a.waitFor(`document.querySelectorAll('.bs-gallery-grid [role=gridcell], .bs-gallery-grid .bs-gallery-card').length >= 3 || document.querySelector('.bs-gallery-grid')`, 15000), 'the Gallery shows the figures')
  await sleep(1500)
  await a.clickEl(`b => (b.textContent || '').trim() === 'Select'`)
  await a.js(`(() => { const g = document.querySelector('.bs-gallery-grid'); g.focus(); g.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true })) })()`)
  await sleep(600)
  // Prompt 290 (G-1): at 1280 px with more than one figure ticked, `Create review package` folds into `More ▾` (level 1); press it there then
  let clicked = await a.clickEl(`b => (b.textContent || '').trim() === 'Create review package'`)
  if (!clicked && (await a.clickEl(`b => (b.textContent || '').trim() === 'More ▾'`))) {
    await sleep(300)
    clicked = await a.clickEl(`b => (b.textContent || '').trim() === 'Create review package'`)
  }
  check(clicked, 'the selection bar (or its `More ▾`) offers `Create review package` with the figures ticked')
  const done = await a.waitFor(`!!document.getElementById('bs-review-done-title')`, 90000)
  check(done && fs.existsSync(packagePath), `the app made the review package (${path.basename(packagePath)})`)
  const un = await unpackReviewPackage(packagePath, path.join(root, 'peek'))
  const pngs = fs.readdirSync(path.join(un.cacheDir, 'standard')).filter((n) => n.endsWith('.png'))
  check(pngs.length === 3, `the package's standard/ holds three figure PNGs (${pngs.join(', ')})`)
  for (const p of pngs) {
    const m = await sharp(path.join(un.cacheDir, 'standard', p)).metadata()
    check((m.width ?? 0) > 200 && (m.height ?? 0) > 100, `${p} is a real drawing (${m.width} x ${m.height} px), not a stub`)
  }
  fs.rmSync(path.join(root, 'peek'), { recursive: true, force: true })
}

// ---------------------------------------------------------------- sessions 2 and 3: the package opened, Re-draw and compare
interface Row {
  name: string
  verdict: string
  status: string
  detail: string
}
interface Win {
  rows: Row[]
  summary: string
  intro: string
  inside: boolean
  overflowX: boolean
  minFont: number
  box: { x: number; y: number; width: number; height: number }
}
const WIN = `(() => {
  const d = document.querySelector('.bs-redraw')
  if (!d) return null
  const r = d.getBoundingClientRect()
  const rows = [...d.querySelectorAll('.bs-redraw-row')].map((li) => ({ name: li.querySelector('.bs-redraw-row-name').textContent, verdict: li.getAttribute('data-redraw-verdict'),
    status: li.querySelector('.bs-redraw-row-status').textContent, detail: (li.querySelector('.bs-redraw-row-detail') || {}).textContent || '' }))
  const texts = [...d.querySelectorAll('h2, p, span, button, figcaption')].filter((e) => e.offsetParent && (e.textContent || '').trim())
  return { rows, summary: (d.querySelector('[data-redraw-summary]') || {}).textContent || '', intro: (d.querySelector('.bs-redraw-intro') || {}).textContent || '',
    inside: r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight, overflowX: d.scrollWidth > d.clientWidth + 1,
    minFont: Math.min(...texts.map((e) => parseFloat(getComputedStyle(e).fontSize))), box: { x: Math.max(0, Math.floor(r.left)), y: Math.max(0, Math.floor(r.top)), width: Math.ceil(r.width), height: Math.ceil(r.height) } }
})()`

async function openSession(): Promise<void> {
  const [w, h] = RUN === '1' ? [1280, 800] : [1100, 750]
  // the package unpacked as `Open review package` does before it relaunches, then (run 2) ONE pixel of the Actin original changed by the test
  fs.mkdirSync(userData, { recursive: true })
  fs.writeFileSync(path.join(userData, 'settings.json'), fs.readFileSync(path.join(root, 'ud-normal', 'settings.json')))
  const cacheBase = path.join(userData, 'review-packages')
  fs.mkdirSync(cacheBase, { recursive: true })
  const un = await unpackReviewPackage(packagePath, cacheBase)
  if (RUN === '2') {
    const db = new Database(path.join(un.libraryRoot, 'project.sqlite'), { readonly: true })
    const actin = db.prepare("SELECT id, content_hash FROM images WHERE original_filename LIKE 'Actin%'").get() as { id: string; content_hash: string }
    db.close()
    const file = resolveOriginalPathSync(un.libraryRoot, actin.id, actin.content_hash)!
    const { data, info } = await sharp(file).raw().toBuffer({ resolveWithObject: true })
    // a 7 x 7 block (49 pixels) at the band: the crop is drawn about 4.7 x smaller with bilinear sampling, so ONE changed source pixel can fall between the samples and
    // leave the drawn figure unchanged (a correct Matches); 7 pixels across is wider than the sampling step, so the change reaches the drawn figure
    const x = 300
    const y = 110 // inside the crop (x 20..580, y 55..165)
    const old = data[(y * info.width + x) * info.channels]
    for (let yy = y - 3; yy <= y + 3; yy++) for (let xx = x - 3; xx <= x + 3; xx++) for (let c = 0; c < info.channels; c++) data[(yy * info.width + xx) * info.channels + c] = 255
    await sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } }).png().toFile(`${file}.tmp`)
    fs.renameSync(`${file}.tmp`, file)
    check(true, `the test changed a 7 x 7 pixel block of the Actin original in the package's library cache (around ${x}, ${y}: ${old} -> 255)`)
  }
  fs.writeFileSync(
    path.join(cacheBase, 'open.json'),
    JSON.stringify({ name: un.name, fileName: path.basename(packagePath), sha256: un.sha256, altered: un.altered, madeWith: un.manifest.app?.version ?? null, migratedFromSchema: null, cacheDir: un.cacheDir, libraryRoot: un.libraryRoot })
  )
  const a = await launchRealApp(root)
  await a.size(w, h)
  const status = await a.js<{ reviewPackage: { name: string } | null }>('window.api.library.getStatus()')
  check(status.reviewPackage?.name === 'Redraw paper', `${w} x ${h}: the review package is open view-only ("${status.reviewPackage?.name}")`)
  // a figure open in My Figures (Finish ▾ is the figure toolbar's)
  await a.clickEl(`b => (b.textContent || '').trim() === 'My Figures'`)
  await sleep(800)
  await a.js(`(() => { const rows = [...document.querySelectorAll('.bs-tree-cell--name')].filter((e) => (e.textContent || '').trim().startsWith('Figure 2')); if (rows[0]) rows[0].click() })()`)
  await sleep(3500)
  const before = hashTree(un.cacheDir)
  const tablesBefore = tableChecksums(path.join(un.libraryRoot, 'project.sqlite'))

  // start: run 1 through Finish ▾, run 2 through the review pill
  await a.js(`window.__bs236 = []; window.__bs236w = setInterval(() => { const p = document.querySelector('[data-redraw-progress]'); if (p && !window.__bs236.includes(p.textContent)) window.__bs236.push(p.textContent) }, 20)`)
  if (RUN === '1') {
    // first a run slowed down by the TEST (each comparison waits 1.5 s in main) to see the progress line and `Stop`: it stops after the figure being drawn
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...args: unknown[]) => unknown> })._invokeHandlers
    const real = handlers.get('reviewPackage:redrawCompare')!
    handlers.set('reviewPackage:redrawCompare', async (...args: unknown[]) => {
      await sleep(1500)
      return real(...args)
    })
    await a.clickEl(`b => b.getAttribute('aria-label') === 'Finish options'`)
    await a.waitFor(`!!document.querySelector('[data-finish-entry="redrawCompare"]')`, 5000)
    await a.js(`document.querySelector('[data-finish-entry="redrawCompare"]').click()`)
    const showing = await a.waitFor(`(document.querySelector('[data-redraw-progress]') || {}).textContent === 'Re-drawing figure 1 of 3'`, 8000)
    check(showing, '`Re-drawing figure 1 of 3` is shown while the first figure is drawn')
    await a.shot(path.join(SHOTS, 'progress-1280.png'))
    await a.clickEl(`b => (b.textContent || '').trim() === 'Stop'`, '.bs-redraw button')
    const stoppedAt = await a.waitFor(`!!document.querySelector('[data-redraw-summary]')`, 15000)
    const stopSummary = await a.js<string>(`(document.querySelector('[data-redraw-summary]') || {}).textContent || ''`)
    check(stoppedAt && /^Stopped after 1 of 3 figures: /.test(stopSummary), `\`Stop\` ends the run after the figure being drawn ("${stopSummary}")`)
    handlers.set('reviewPackage:redrawCompare', real)
    await a.clickEl(`b => (b.textContent || '').trim() === 'Close'`, '.bs-redraw button')
    await a.clickEl(`b => b.getAttribute('aria-label') === 'Finish options'`)
    const offered = await a.waitFor(`!!document.querySelector('[data-finish-entry="redrawCompare"]')`, 5000)
    const entries = await a.js<string[]>(`[...document.querySelectorAll('[data-finish-entry]')].map((e) => e.textContent.trim())`)
    check(offered && entries.join(' | ') === 'Copy | Re-draw and compare' /* Prompt 284 (K-12): no format in the label */, `Finish ▾ in a package: ${entries.join(' | ')}`)
    await a.js(`document.querySelector('[data-finish-entry="redrawCompare"]').click()`)
  } else {
    const pill = await a.js<{ text: string; inside: boolean } | null>(`(() => { const b = document.querySelector('[data-redraw-start="pill"]'); if (!b) return null; const r = b.getBoundingClientRect(); const bar = document.querySelector('.bs-topbar').getBoundingClientRect()
      return { text: [...b.querySelectorAll('span')].filter((s) => s.offsetParent).map((s) => s.textContent).join(''), inside: r.left >= bar.left && r.right <= Math.min(bar.right, window.innerWidth) && r.top >= bar.top && r.bottom <= bar.bottom } })()`)
    check(pill !== null && pill.inside, `${w} px: the review pill's button is inside the title bar (reads "${pill?.text}")`)
    await a.js(`document.querySelector('[data-redraw-start="pill"]').click()`)
  }
  const finished = await a.waitFor(`!!document.querySelector('[data-redraw-summary]')`, 60000)
  check(finished, `${w} x ${h}: the run finished`)
  const seen = await a.js<string[]>(`(clearInterval(window.__bs236w), window.__bs236)`)
  check(seen.includes('Re-drawing figure 1 of 3') && seen.some((s) => /^Re-drawing figure [23] of 3$/.test(s)), `progress was shown figure by figure (${seen.join('; ')})`)
  await sleep(300)
  const win = (await a.js<Win | null>(WIN))!
  check(win !== null && win.intro === "Each figure was drawn again from the package's library and compared with the PNG in the package.", 'the window opens with the sentence about how the figures were compared')
  check(win.inside && !win.overflowX, `${w} x ${h}: the window is inside the app window, nothing cut off sideways`)
  check(win.minFont >= 12, `${w} x ${h}: every text in the window is 12 px or larger (smallest ${win.minFont} px)`)
  const line = (r: Row): string => `${r.name}: ${r.status}`
  check(win.rows.length === 3, `three figures listed (${win.rows.map(line).join('; ')})`)
  if (RUN === '1') {
    check(win.rows.every((r) => r.verdict === 'matches' && r.status === 'Matches'), `unchanged package: every figure MATCHES (${win.rows.map(line).join('; ')})`)
    check(win.summary === 'All 3 figures match.', `the summary: "${win.summary}"`)
    await a.shot(path.join(SHOTS, 'all-match-1280.png'))
  } else {
    const fig3 = win.rows.find((r) => r.name.startsWith('Figure 3'))
    const k = fig3 ? Number(/, (\d+) inside image areas$/.exec(fig3.status)?.[1] ?? '0') : 0
    check(!!fig3 && fig3.verdict === 'differs' && k > 0, `changed image pixels: Figure 3 DIFFERS with ${k} pixels inside image areas ("${fig3?.status}")`)
    check(win.rows.filter((r) => !r.name.startsWith('Figure 3')).every((r) => r.status === 'Matches'), 'Figures 2 and 4 (not drawn from that image) still match')
    check(/^1 of 3 figures differs from the PNG in the package\.$/.test(win.summary), `the summary: "${win.summary}"`)
    const colours = await a.js<{ differs: string; matches: string; weight: string }>(`(() => { const d = document.querySelector('.bs-redraw-row--differs .bs-redraw-row-status'); const m = document.querySelector('.bs-redraw-row:not(.bs-redraw-row--differs) .bs-redraw-row-status')
      return { differs: getComputedStyle(d).color, matches: getComputedStyle(m).color, weight: getComputedStyle(d).fontWeight } })()`)
    check(colours.differs !== colours.matches && Number(colours.weight) >= 600, `the DIFFERS line is the one standout (bold, ${colours.differs}; Matches ${colours.matches})`)
    await a.shot(path.join(SHOTS, 'differs-1100.png'))
    // Show differences
    await a.clickEl(`b => (b.textContent || '').trim() === 'Show differences'`)
    const loaded = await a.waitFor(`(() => { const i = document.querySelector('.bs-redraw-picture img'); return i && i.complete && i.naturalWidth > 0 })()`, 8000)
    const magenta = await a.js<{ w: number; h: number; magenta: number; error?: string }>(`(async () => { try { const i = document.querySelector('.bs-redraw-picture img'); const b = await createImageBitmap(i)
      const c = new OffscreenCanvas(b.width, b.height); const x = c.getContext('2d'); x.drawImage(b, 0, 0)
      const d = x.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let p = 0; p < d.length; p += 4) if (d[p] === 255 && d[p + 1] === 0 && d[p + 2] === 255) n++; return { w: c.width, h: c.height, magenta: n } } catch (e) { return { w: 0, h: 0, magenta: 0, error: String(e && e.message || e) } } })()`)
    check(loaded, 'Show differences: the picture is drawn (loaded, with a size)')
    check(magenta.magenta > 0, `Show differences: a ${magenta.w} x ${magenta.h} picture with ${magenta.magenta} magenta pixels${magenta.error ? ` (${magenta.error})` : ''}`)
    const after = (await a.js<Win | null>(WIN))!
    check(after.inside && !after.overflowX, `${w} x ${h}: with the picture shown the window still fits (it scrolls inside)`)
    await a.js(`document.querySelector('.bs-redraw-picture').scrollIntoView({ block: 'center' })`)
    await a.shot(path.join(SHOTS, 'show-differences-1100.png'))
    // Save report
    const reportPath = path.join(root, 'Redraw report.txt')
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: reportPath })) as typeof dialog.showSaveDialog
    await a.clickEl(`b => (b.textContent || '').trim() === 'Save report'`)
    await a.waitFor(`false`, 1500)
    const report = fs.existsSync(reportPath) ? fs.readFileSync(reportPath, 'utf8') : ''
    check(/BlotStudio version: \d+\.\d+\.\d+/.test(report) && /Date: 20\d\d-/.test(report) && /Figure 3[^\n]*: Differs: \d+ pixels \([^)]+ %\), [1-9]\d* inside image areas/.test(report) && /Figure 2[^\n]*: Matches/.test(report),
      `Save report wrote the text report (figure, result, counts, app version, date; ${report.split('\n').length} lines)`)
  }
  // nothing written: the cache folder and every user table of its database
  await sleep(500)
  const diffs = treeDifferences(before, hashTree(un.cacheDir))
  check(diffs.length === 0, `the package's cache folder is byte-identical around the run (${before.size} files${diffs.length ? `; ${diffs.slice(0, 6).join(', ')}` : ''})`)
  const tablesAfter = tableChecksums(path.join(un.libraryRoot, 'project.sqlite'))
  const changedTables = [...tablesBefore].filter(([t, v]) => tablesAfter.get(t) !== v).map(([t]) => t)
  check(changedTables.length === 0, `no table of the package's database changed (${tablesBefore.size} tables${changedTables.length ? `; changed: ${changedTables.join(', ')}` : ''})`)
  await a.clickEl(`b => (b.textContent || '').trim() === 'Close'`, '.bs-redraw button')
  check(!(await a.js<boolean>(`!!document.querySelector('.bs-redraw')`)), '`Close` closes the window')
}

async function main(): Promise<void> {
  try {
    const problem = buildProblem()
    if (problem) check(false, `the real app can be started: ${problem}`)
    else if (SESSION === 'make') await makeSession()
    else await openSession()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  if (SESSION === 'make' && failures === 0) {
    fs.mkdirSync(SHOTS, { recursive: true })
    for (const run of ['1', '2']) {
      const env: NodeJS.ProcessEnv = { ...process.env, BS236_SESSION: 'open', BS236_ROOT: root, BS236_RUN: run, BS236_SHOTS: SHOTS }
      delete env['ELECTRON_RUN_AS_NODE']
      const child = spawnSync(process.execPath, [__filename], { env, encoding: 'utf8', timeout: 110000, windowsHide: true })
      const out = `${child.stdout ?? ''}${child.stderr ?? ''}`
      const lines = out.split(/\r?\n/).filter((l) => /^\s+(ok|FAIL) /.test(l))
      log.push(`run ${run} (${run === '1' ? '1280 x 800, unchanged' : '1100 x 750, a 7 x 7 pixel block changed'})`, ...lines)
      if (child.status !== 0 || lines.length === 0 || lines.some((l) => /FAIL/.test(l))) {
        if (lines.length === 0) log.push(`  FAIL the run did not finish cleanly (exit ${child.status}): ${out.slice(-600)}`)
        failures++
      }
    }
  }
  console.log(log.join('\n'))
  if (SESSION === 'make') {
    console.log(failures === 0 ? 'verify-visual-review-redraw: all checks passed' : `verify-visual-review-redraw: ${failures} FAILED`)
    try {
      fs.rmSync(root, { recursive: true, force: true })
    } catch {
      // a lock on the temp folder: it is in the OS temp folder
    }
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
