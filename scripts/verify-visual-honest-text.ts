// Prompt 238 (spec Rev 310 IR-1, IR-3, IR-9, IR-13) - the honest wording in the REAL built app, on a SYNTHETIC library and package in a temp folder (never a user's):
//   package  : a review package whose manifest check reports a difference opens view-only: the red bar says `This package's files do not match its manifest: it was damaged
//              or changed after it was made.`; the Library window names the journal's identifier in the compare line (text 12 px or larger, nothing cut off) at 1280 x 800
//              and a non-maximised 1100 x 750;
//   import   : importing a JPEG, a GIF and an SVG (the open dialog answered by the test) shows one plain note per kind after `Imported 3 image(s).`; nothing is refused;
//              importing a PNG shows none;
//   report   : the passport report of a JPEG panel (drawn in a hidden window) carries the scope line, the saturation sentence and the lossy line.
// Pictures go to qa-shots/238/ (BS238_SHOTS overrides) with index.md. Needs `npm run build` first.
//   npm run verify -- --lane 238 --only visual-honest-text --timeout 300
import { app, BrowserWindow, dialog } from 'electron'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { unpackReviewPackage } from '../src/main/reviewPackage/openPackage'
import { buildPassport, orderPanels, type PassportCellFacts, type PassportImageFacts } from '../src/shared/passport/buildPassport'
import { buildPassportHtml, PASSPORT_SCOPE_TEXT } from '../src/shared/passport/reportHtml'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, drawnTextProblems, launchRealApp, prepareRealApp } from './helpers/realApp'

const SESSION = process.env['BS238_SESSION'] ?? 'make'
const SHOTS = process.env['BS238_SHOTS'] ?? path.resolve('qa-shots/238')
const root = process.env['BS238_ROOT'] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'bs-238-visual-'))
const userData = SESSION === 'package' ? path.join(root, 'ud-open') : path.join(root, 'ud-normal')
prepareRealApp(userData)

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string, detail = ''): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${!cond && detail ? `: ${detail}` : ''}`)
  if (!cond) failures++
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

const RED_BAR = "This package's files do not match its manifest: it was damaged or changed after it was made."
const COMPARE = "Compare this with the identifier the journal's submission system shows for your upload."
const NOTES = [
  'Imported 3 image(s).',
  'JPEG uses lossy compression: fine for figures, use caution for quantification.',
  'GIF has only 256 colours: fine for figures, use caution for quantification.',
  'SVG is a drawing, not a scan: fine for figures, not for quantification.'
]

// ---------------------------------------------------------------- session: package
async function packageSession(): Promise<void> {
  const packagePath = path.join(root, 'pkg', 'QA review paper.blotreview')
  fs.mkdirSync(userData, { recursive: true })
  fs.writeFileSync(path.join(userData, 'settings.json'), fs.readFileSync(path.join(root, 'ud-normal', 'settings.json')))
  const cacheBase = path.join(userData, 'review-packages')
  fs.mkdirSync(cacheBase, { recursive: true })
  const un = await unpackReviewPackage(packagePath, cacheBase)
  // the manifest check's result is what the session carries: two files reported (the bar only reads this list)
  fs.writeFileSync(
    path.join(cacheBase, 'open.json'),
    JSON.stringify({ name: un.name, fileName: path.basename(packagePath), sha256: un.sha256, altered: ['standard/Figure 3 - For the reviewer.png', 'library/assets/originals/x.png (missing)'], madeWith: un.manifest.app?.version ?? null, migratedFromSchema: null, cacheDir: un.cacheDir, libraryRoot: un.libraryRoot })
  )
  const a = await launchRealApp(root)
  for (const [w, h] of [[1280, 800], [1100, 750]] as const) {
    if (a.win.isMaximized()) a.win.unmaximize()
    await a.size(w, h)
    const bar = await a.js<{ text: string; inside: boolean; minFont: number } | null>(`(() => { const e = document.querySelector('.bs-review-bar__altered'); if (!e) return null; const r = e.getBoundingClientRect(); const t = e.querySelector('button'); return { text: t.textContent.replace(/^[▾▸]\\s*/, '').trim(), inside: r.left >= 0 && r.right <= window.innerWidth && t.scrollWidth <= t.clientWidth + 1, minFont: parseFloat(getComputedStyle(t).fontSize) } })()`)
    check(bar !== null && bar.text.startsWith(RED_BAR) && /\(2 files\)$/.test(bar.text), `${w} x ${h}: the red bar reads "${bar?.text}"`)
    check(bar !== null && bar.inside && bar.minFont >= 12, `${w} x ${h}: the red bar is inside the window, its text ${bar?.minFont} px`)
    const problems = (await drawnTextProblems(a, '.bs-review-bar__altered')).filter((p) => !p.includes('is not inside the window'))
    check(problems.length === 0, `${w} x ${h}: the red bar's text is 4.5:1 and nothing is cut off`, problems.slice(0, 3).join(' | '))
    await a.shot(path.join(SHOTS, `red-bar-${w}x${h}.png`), { x: 0, y: 0, width: w, height: 160 })
  }
  await a.size(1280, 800)
  await a.clickEl(`b => b.getAttribute('data-tutorial') === 'library-switch'`, 'button')
  const shown = await a.waitFor(`document.querySelector('.bs-review-details') !== null`, 10000)
  check(shown, 'the Library window shows the open package details')
  const line = await a.js<string>(`[...document.querySelectorAll('.bs-review-details__muted')].map((e) => e.textContent.trim()).find((t) => t.startsWith('Compare')) || ''`)
  check(line === COMPARE, `the compare line reads "${line}"`)
  for (const [w, h] of [[1280, 800], [1100, 750]] as const) {
    if (a.win.isMaximized()) a.win.unmaximize()
    await a.size(w, h)
    const problems = (await drawnTextProblems(a, '.bs-review-details')).filter((p) => !p.includes('is not inside the window'))
    check(problems.length === 0, `${w} x ${h}: the package details (compare line included) are 12 px or larger, 4.5:1, nothing cut off`, problems.slice(0, 3).join(' | '))
    const box = await a.js<{ x: number; y: number; width: number; height: number }>(`(() => { const r = document.querySelector('.bs-review-details').getBoundingClientRect(); return { x: Math.max(0, Math.floor(r.left) - 8), y: Math.max(0, Math.floor(r.top) - 8), width: Math.min(window.innerWidth, Math.ceil(r.width) + 16), height: Math.ceil(r.height) + 16 } })()`)
    await a.shot(path.join(SHOTS, `compare-line-${w}x${h}.png`), box)
  }
}

// ---------------------------------------------------------------- session: import
async function importSession(): Promise<void> {
  const folder = path.join(root, 'Scanner exports')
  const files = [path.join(folder, 'Lossy blot.jpg'), path.join(folder, 'Palette blot.gif'), path.join(folder, 'Drawing.svg')]
  await sharp({ create: { width: 160, height: 80, channels: 3, background: '#808080' } }).jpeg().toFile(files[0])
  await sharp({ create: { width: 160, height: 80, channels: 3, background: '#707070' } }).gif().toFile(files[1])
  fs.writeFileSync(files[2], '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="80"><rect width="160" height="80" fill="#888888"/><rect x="20" y="20" width="60" height="30" fill="#222222"/></svg>')
  const png = path.join(folder, 'Plain blot.png')
  await sharp({ create: { width: 160, height: 80, channels: 3, background: '#909090' } }).png().toFile(png)
  const a = await launchRealApp(root)
  await a.size(1280, 800)
  let answer: string[] = files
  ;(dialog as unknown as { showOpenDialog: () => Promise<{ canceled: boolean; filePaths: string[] }> }).showOpenDialog = async () => ({ canceled: false, filePaths: answer })
  const toasts = (): Promise<string[]> => a.js<string[]>(`[...document.querySelectorAll('.bs-toast')].map((t) => (t.querySelector('span, div') || t).textContent.trim().replace(/Dismiss$/, ''))`)
  await a.clickEl(`b => b.getAttribute('data-tutorial') === 'tab-uploadAndLabel' || (b.textContent || '').trim() === 'Import and Label'`)
  const browse = await a.waitFor(`document.querySelector('.bs-import-strip-browse') !== null`, 10000)
  check(browse, 'the Import strip has its Browse button')
  await a.js(`document.querySelector('.bs-import-strip-browse').click()`)
  const seen = await a.waitFor(`[...document.querySelectorAll('.bs-toast')].some((t) => t.textContent.includes('SVG is a drawing'))`, 20000)
  const all = (await toasts()).join(' | ')
  check(seen, 'the notes appear after the import', all)
  for (const n of NOTES) check(all.includes(n), `a toast reads "${n}"`)
  check(!(await a.js<boolean>(`document.querySelector('.bs-toast--error') !== null`)), 'no error toast: nothing is refused')
  check((all.match(/JPEG uses lossy/g) ?? []).length === 1, 'the JPEG note shows once')
  const box = await a.js<{ x: number; y: number; width: number; height: number }>(`(() => { const r = document.querySelector('.bs-toast-host').getBoundingClientRect(); return { x: Math.max(0, Math.floor(r.left) - 8), y: Math.max(0, Math.floor(r.top) - 8), width: Math.min(window.innerWidth, Math.ceil(r.width) + 16), height: Math.ceil(r.height) + 16 } })()`)
  const problems = (await drawnTextProblems(a, '.bs-toast-host')).filter((p) => !p.includes('is not inside the window'))
  check(problems.length === 0, 'the notes are 12 px or larger, 4.5:1, nothing cut off', problems.slice(0, 3).join(' | '))
  await a.shot(path.join(SHOTS, 'import-notes-1280x800.png'), box)
  await sleep(4500) // the toasts go away
  answer = [png]
  await a.js(`document.querySelector('.bs-import-strip-browse').click()`)
  await a.waitFor(`[...document.querySelectorAll('.bs-toast')].some((t) => t.textContent.includes('Imported 1 image'))`, 20000)
  const second = (await toasts()).join(' | ')
  check(second.includes('Imported 1 image(s).') && !/lossy|256 colours|drawing/.test(second), `a PNG: no note (${second})`)
}

// ---------------------------------------------------------------- the passport report picture (in the make process)
async function reportPicture(): Promise<void> {
  const im: PassportImageFacts = {
    id: 'jpg1', originalFileName: 'Lossy blot.jpg', fileSizeBytes: 4000, contentHash: 'a'.repeat(64), mimeType: 'image/jpeg', pixelFormat: 'uchar', format: 'uchar', greyscale: false, orientedWidth: 160, orientedHeight: 80,
    resolution: { x: null, y: null, units: null, unitName: null }, nominalMax: 255, saturationValue: null, channel: { title: null, rawLabel: null, excitationNm: null, emissionNm: null, color: null, tintOff: true },
    imageSet: null, acquisition: null, quantificationRegions: 0, stats: null
  }
  const cell: PassportCellFacts = { cellId: 'c1', rowIndex: 0, columnStart: 0, annotation: { id: 'a1', name: 'Actin', entryName: 'E1', proteinName: 'Actin' }, imageId: 'jpg1', frame: { leftEdgeCenter: { x: 10, y: 40 }, rightEdgeCenter: { x: 110, y: 40 } }, frameHeightPx: 20, orientation: 0, display: { min: 0, max: 255, gamma: 1, inverted: false }, fromLockSnapshot: false }
  const imap = new Map([[im.id, im]])
  const json = buildPassport({
    passportId: '11111111-2222-3333-4444-555555555555', appVersion: '0.3.0', exportedAt: '2026-12-14T00:00:00.000+00:00', figure: { id: 'f', name: 'Figure 1', lockedAt: null, sourceChangedSinceLock: false },
    format: 'png', background: 'transparent', failedCropCells: 0, exportedFileName: 'Figure 1.png', layout: null, cells: [cell], images: imap, cropFacts: new Map(),
    sources: [{ index: 1, imageId: 'jpg1', originalFileName: im.originalFileName, status: 'matches', statusNote: null, contentHash: im.contentHash, contentHashKind: 'file', channelIndex: null, file: null, cropsPicture: null, companions: [] }]
  })
  void orderPanels
  const html = buildPassportHtml(json)
  check(html.includes(PASSPORT_SCOPE_TEXT), 'the report carries the scope line')
  check(html.includes('Saturation cannot be assessed: the source is an 8-bit export.') && html.includes('P1: the source is a JPEG (lossy compression); use caution when quantifying.'), 'the report carries the saturation sentence and the lossy line')
  const file = path.join(root, 'passport.html')
  fs.writeFileSync(file, html, 'utf8')
  const win = new BrowserWindow({ show: false, width: 760, height: 900, webPreferences: { offscreen: true } })
  await win.loadFile(file)
  await sleep(600)
  const img = await win.webContents.capturePage()
  fs.mkdirSync(SHOTS, { recursive: true })
  fs.writeFileSync(path.join(SHOTS, 'passport-report-scope.png'), img.toPNG())
  check(img.getSize().width > 0, 'the report picture was drawn')
  win.destroy()
}

function index(): void {
  const text = `# Prompt 238 pictures (honest wording)

All made by scripts/verify-visual-honest-text.ts on a synthetic library and package in a temp folder.

- red-bar-1280x800.png, red-bar-1100x750.png: the red bar of a review package whose files do not match its manifest ("... it was damaged or changed after it was made.").
- compare-line-1280x800.png, compare-line-1100x750.png: the open package's details in the Library window; the line under the identifier names the journal's submission system.
- import-notes-1280x800.png: the notes after importing a JPEG, a GIF and an SVG (one plain toast per kind, after \`Imported 3 image(s).\`).
- passport-report-scope.png: the passport report of a JPEG panel: the scope line under the header, the Saturation row and the Source note row (the report drawn in a hidden window).
`
  fs.writeFileSync(path.join(SHOTS, 'index.md'), text)
}

async function main(): Promise<void> {
  try {
    const problem = buildProblem()
    if (problem) check(false, `the real app can be started: ${problem}`)
    else if (SESSION === 'make') {
      fs.mkdirSync(SHOTS, { recursive: true })
      await buildFixture(root, 'QA review paper')
      await reportPicture()
      for (const s of ['package', 'import']) {
        const env: NodeJS.ProcessEnv = { ...process.env, BS238_SESSION: s, BS238_ROOT: root, BS238_SHOTS: SHOTS }
        delete env['ELECTRON_RUN_AS_NODE']
        const child = spawnSync(process.execPath, [__filename], { env, encoding: 'utf8', timeout: 120000, windowsHide: true })
        const out = `${child.stdout ?? ''}${child.stderr ?? ''}`
        const lines = out.split(/\r?\n/).filter((l) => /^\s+(ok|FAIL) /.test(l))
        log.push(`session ${s}`, ...lines)
        if (child.status !== 0 || lines.length === 0 || lines.some((l) => /FAIL/.test(l))) {
          if (lines.length === 0) log.push(`  FAIL the ${s} session did not finish cleanly (exit ${child.status}): ${out.slice(-600)}`)
          failures++
        }
      }
      index()
    } else if (SESSION === 'package') await packageSession()
    else await importSession()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  if (SESSION === 'make') {
    console.log(failures === 0 ? 'verify-visual-honest-text: all checks passed' : `verify-visual-honest-text: ${failures} FAILED`)
    try {
      fs.rmSync(root, { recursive: true, force: true })
    } catch {
      // a lock on the temp folder: it is in the OS temp folder
    }
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
