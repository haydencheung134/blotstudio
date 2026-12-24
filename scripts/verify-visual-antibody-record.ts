// Prompt 194 (AB-2, AB-3, AB-5, the look of Prompt 191) - the antibody record on a crop in the REAL built app, judged on the DRAWN result:
//   normal library: `Add antibody` on an empty crop; typing `GAP` opens the suggestion list, its box is inside the window, the keyboard highlight is drawn, a pick fills the antibody,
//     product code and supplier; a crop with a record shows its summary line uncut (scrollWidth <= clientWidth).
//   review package (a second app run, started by this file with BS194_SESSION=package): the Antibody fields are disabled and show their values; the summary is uncut.
// Synthetic library in a temp folder; the catalogue CSV is written into the same temp folder. Needs `npm run build` first.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-visual-antibody-record.js
import { app } from 'electron'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { importCatalogueFile } from '../src/main/antibody/catalogueStore'
import { buildFixture, preparePackageSession } from './helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'

const SESSION = process.env['BS194_SESSION'] ?? 'normal'
const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

// BS194_SHOTS=<folder>: also save the pictures the report judges (not part of the checks)
const SHOTS = process.env['BS194_SHOTS'] ?? ''
const snap = async (a: RealApp, name: string): Promise<void> => {
  if (SHOTS === '') return
  // the group sits low in the inspector: bring its header into view first so the picture shows it
  await a.js(`(() => { const t = [...document.querySelectorAll('.bs-crop-card-section-toggle')].find((b) => /Antibody/.test(b.textContent || '')); if (t) t.scrollIntoView({ block: 'center' }) })()`)
  await a.sleep(300)
  await a.shot(path.join(SHOTS, `${name}.png`))
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), `bs-194-antibody-${SESSION}-`))
prepareRealApp(path.join(root, SESSION === 'package' ? 'ud-package' : 'ud-normal'))

const ROW = (name: string): string =>
  `(() => [...document.querySelectorAll('.bs-tree-row')].find((x) => ((x.querySelector('.bs-tree-name') || {}).textContent || '').startsWith(${JSON.stringify(name)})) || null)()`

async function clickAt(a: RealApp, x: number, y: number): Promise<void> {
  const p = { x: Math.round(x), y: Math.round(y) }
  a.win.webContents.sendInputEvent({ type: 'mouseMove', ...p })
  a.win.webContents.sendInputEvent({ type: 'mouseDown', ...p, button: 'left', clickCount: 1 })
  a.win.webContents.sendInputEvent({ type: 'mouseUp', ...p, button: 'left', clickCount: 1 })
  await a.sleep(500)
}

// the crop sits over the middle of each test image: a click on the canvas centre selects it
async function selectCropOf(a: RealApp, name: string): Promise<void> {
  await a.js(`(() => { const r = ${ROW(name)}; if (r) r.click() })()`)
  await a.sleep(1500)
  const at = await a.centerOf('.bs-image-canvas')
  if (at) await clickAt(a, at.x, at.y)
  await a.sleep(500)
}

// the summary line is drawn only while the group is COLLAPSED (InspectorSection): this closes the group first when it is open
const COLLAPSE_ANTIBODY = `(() => { const t = [...document.querySelectorAll('.bs-crop-card-section-toggle')].find((b) => /Antibody/.test(b.textContent || '')); if (t && t.getAttribute('aria-expanded') === 'true') t.click() })()`
const SUMMARY = `(() => { const sec = [...document.querySelectorAll('.bs-crop-card-section')].find((s) => /Antibody/.test((s.querySelector('.bs-crop-card-section-toggle') || {}).textContent || '')); const e = sec ? sec.querySelector('.bs-crop-card-section-summary') : null; if (!e) return null; return { text: (e.textContent || '').trim(), scrollWidth: e.scrollWidth, clientWidth: e.clientWidth, right: e.getBoundingClientRect().right, secRight: sec.getBoundingClientRect().right } })()`

async function normalSession(): Promise<void> {
  await buildFixture(root, 'Western blot review paper', { antibodies: true })
  // the catalogue is app-level (userData): one CSV with GAPDH entries, imported the way the Settings button does (add)
  const csv = path.join(root, 'catalogue.csv')
  fs.writeFileSync(csv, 'antibody,product code,supplier\nanti-GAPDH,sc-47724,Santa Cruz\nanti-GAPDH (6C5),MAB374,Merck\nanti-GAPDH,ab9485,Abcam\n')
  const imported = importCatalogueFile(path.join(root, 'ud-normal'), csv, 'add')
  check(imported.ok === true, 'the catalogue CSV imports')
  const a = await launchRealApp(root)
  await a.size(1280, 800)
  check(await a.waitFor(`document.querySelectorAll('.bs-tree-row').length > 0`), 'the navigator lists the library')

  // (1) an empty crop: the group is collapsed and says `Add antibody`
  await selectCropOf(a, 'Actin loading control')
  const empty = await a.js<{ text: string } | null>(SUMMARY)
  check(empty !== null && empty.text === 'Add antibody', `an empty crop: the Antibody group says Add antibody (${empty?.text ?? 'no group'})`)
  check(await a.js<boolean>(`document.querySelector('.bs-antibody-fields') === null`), 'an empty crop: the group starts collapsed')
  await snap(a, '01-antibody-empty-collapsed')

  // (2) open it, type GAP in the antibody field: the list appears inside the window, the arrow key draws a highlight
  await a.js(`(() => { const t = [...document.querySelectorAll('.bs-crop-card-section-toggle')].find((b) => /Antibody/.test(b.textContent || '')); if (t) t.click() })()`)
  await a.sleep(400)
  await a.js(`(() => { const i = document.querySelector('.bs-antibody-fields input.bs-crop-field-input'); if (i) i.focus() })()`)
  await a.sleep(200)
  await snap(a, '02-antibody-four-fields')
  a.win.webContents.insertText('GAP')
  await a.sleep(900)
  const list = await a.js<{ options: number; top: number; bottom: number; left: number; right: number; win: number; winH: number; text: string[] } | null>(`(() => {
    const ul = document.querySelector('.bs-antibody-suggest-list')
    if (!ul) return null
    const r = ul.getBoundingClientRect()
    return { options: ul.querySelectorAll('[role=option]').length, top: r.top, bottom: r.bottom, left: r.left, right: r.right, win: window.innerWidth, winH: window.innerHeight, text: [...ul.querySelectorAll('[role=option]')].map((o) => (o.textContent || '').trim()) }
  })()`)
  check(list !== null && list.options >= 1, `typing GAP lists suggestions (${list?.options ?? 0}: ${(list?.text ?? []).join(' | ')})`)
  if (list) {
    check(list.left >= 0 && list.top >= 0 && list.right <= list.win && list.bottom <= list.winH, `the suggestion box is inside the window (${Math.round(list.left)},${Math.round(list.top)} to ${Math.round(list.right)},${Math.round(list.bottom)} of ${list.win}x${list.winH})`)
  }
  await snap(a, '03-suggestions-GAP')
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Down' })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Down' })
  await a.sleep(300)
  const active = await a.js<number>(`document.querySelectorAll('.bs-antibody-suggest-list .bs-suggest-option--active').length`)
  check(active === 1, 'the keyboard highlight is drawn on one suggestion after the arrow key')

  // (3) Enter picks the highlighted row: antibody, product code and supplier are filled together
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Return' })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Return' })
  await a.sleep(900)
  const filled = await a.js<{ antibody: string; code: string; supplier: string }>(`(() => {
    const v = [...document.querySelectorAll('.bs-antibody-fields input.bs-crop-field-input')].map((i) => i.value)
    return { antibody: v[0] || '', code: v[1] || '', supplier: v[3] || '' }
  })()`)
  check(filled.antibody.startsWith('anti-GAPDH') && filled.code !== '' && filled.supplier !== '', `a pick fills the antibody, product code and supplier (${filled.antibody} | ${filled.code} | ${filled.supplier})`)
  await a.js(COLLAPSE_ANTIBODY)
  await a.sleep(300)
  const picked = await a.js<{ text: string; scrollWidth: number; clientWidth: number } | null>(SUMMARY)
  check(picked !== null && picked.scrollWidth <= picked.clientWidth, `the group summary is not cut after a pick (${picked?.text ?? 'none'})`)

  // (4) a crop with a record: the summary line is shown, uncut, when the group is collapsed too
  await selectCropOf(a, 'Phospho-ERK 20 min')
  const withRecord = await a.js<{ text: string; scrollWidth: number; clientWidth: number; right: number; secRight: number } | null>(SUMMARY)
  check(withRecord !== null && /anti-ERK1\/2/.test(withRecord.text), `a crop with a record shows its summary line (${withRecord?.text ?? 'none'})`)
  check(withRecord !== null && withRecord.scrollWidth <= withRecord.clientWidth && withRecord.right <= withRecord.secRight + 1, 'the summary line of a crop with a record is not cut (drawn inside its section)')
  await snap(a, '04-antibody-summary-line')
  await a.sleep(3000)
}

async function packageSession(): Promise<void> {
  const fixture = await buildFixture(root, 'Western blot review paper', { antibodies: true })
  await preparePackageSession(fixture)
  const a = await launchRealApp(root)
  await a.size(1280, 800)
  const status = await a.js<{ reviewPackage: { name: string } | null }>('window.api.library.getStatus()')
  check(status.reviewPackage !== null, 'the review package is open')
  check(await a.waitFor(`document.querySelectorAll('.bs-tree-row').length > 0`), 'the navigator lists the package')
  await selectCropOf(a, 'Phospho-ERK 20 min')
  const fields = await a.js<{ n: number; disabled: number; values: string[] }>(`(() => {
    const inputs = [...document.querySelectorAll('.bs-antibody-fields input.bs-crop-field-input')]
    return { n: inputs.length, disabled: inputs.filter((i) => i.matches(':disabled')).length, values: inputs.map((i) => i.value) }
  })()`)
  check(fields.n === 4, `the Antibody group has its four fields in a package (${fields.n})`)
  await snap(a, '06-package-antibody-greyed')
  check(fields.disabled === 4, `in a package the four Antibody fields are disabled (${fields.disabled} of ${fields.n})`)
  check(fields.values.includes('anti-ERK1/2') && fields.values.includes('sc-514302') && fields.values.includes('1:2000'), `in a package the Antibody fields show their values (${fields.values.join(' | ')})`)
  await a.js(COLLAPSE_ANTIBODY)
  await a.sleep(300)
  const summary = await a.js<{ text: string; scrollWidth: number; clientWidth: number } | null>(SUMMARY)
  check(summary !== null && summary.scrollWidth <= summary.clientWidth, `in a package the group summary is not cut (${summary?.text ?? 'none'})`)
  await a.sleep(1500)
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  if (SESSION === 'package') await packageSession()
  else await normalSession()
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  if (SESSION === 'normal' && failures === 0 && process.env['BS194_NO_PACKAGE'] !== '1') {
    // the second session (a review package) is its own app run: this process starts it and reads its result
    const exe = process.execPath // inside Electron this is the Electron binary
    const env: NodeJS.ProcessEnv = { ...process.env, BS194_SESSION: 'package' }
    delete env['ELECTRON_RUN_AS_NODE']
    const child = spawnSync(exe, [__filename], { env, encoding: 'utf8', timeout: 200000, windowsHide: true })
    const out = `${child.stdout ?? ''}${child.stderr ?? ''}`
    const lines = out.split(/\r?\n/).filter((l) => /^\s+(ok|FAIL) /.test(l))
    log.push(...lines)
    if (child.status !== 0 || lines.length === 0) {
      log.push(`  FAIL the package session did not finish cleanly (exit ${child.status}): ${out.slice(-400)}`)
      failures++
    }
    if (lines.some((l) => /FAIL/.test(l))) failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-antibody-record: all checks passed' : `verify-visual-antibody-record: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
