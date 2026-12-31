// Prompt 243 (spec Rev 312 IR-11) - pictures of the offline verifier page and its Settings row, from the REAL built app on a SYNTHETIC library (qaFixture, temp folder; never a user's):
//   1. Settings > Export: `Save offline verifier` with its one line of secondary text; the save dialog (answered by the test) proposes `BlotStudio passport verifier.html`; the
//      file the app writes equals the page in the source tree byte for byte; the fixture package's README names the page.
//   2. The page the APP saved, opened from file:// (every non-file request blocked): empty, after the good package, after a damaged copy (one byte flipped), at 1280 x 800 and
//      800 x 900: nothing wider than the window, text 12 px or larger, the overall line and the result words at least 4.5:1 against their background, green / red with the words.
// Pictures go to qa-shots/243/ (BS243_SHOTS overrides) with index.md. Needs `npm run build` first.
//   npm run verify -- --lane 243 --only visual-verifier-page --timeout 300
import { app, BrowserWindow, dialog, session } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import yauzl from 'yauzl'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, contrastRatio, drawnTextProblems, launchRealApp, parseColour, prepareRealApp, showSettingsPage } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const PICTURES = process.env['BS243_SHOTS'] ?? path.resolve('qa-shots/243')
const PAGE = path.resolve('src/main/passport/BlotStudio passport verifier.html')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-243-visual-'))
prepareRealApp(path.join(root, 'ud-normal'))
const index: string[] = ['# Prompt 243 - offline verifier page (IR-11)', '', 'Made by scripts/verify-visual-verifier-page.ts from the real built app on a synthetic library.', '']

function readEntries(zipPath: string): Promise<Map<string, { at: number; size: number; method: number }>> {
  return new Promise((resolve, reject) => {
    const out = new Map<string, { at: number; size: number; method: number }>()
    yauzl.open(zipPath, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(err)
      const fd = fs.openSync(zipPath, 'r')
      zip.on('entry', (e: yauzl.Entry) => {
        const lh = Buffer.alloc(30)
        fs.readSync(fd, lh, 0, 30, e.relativeOffsetOfLocalHeader)
        out.set(e.fileName, { at: e.relativeOffsetOfLocalHeader + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28), size: e.compressedSize, method: e.compressionMethod })
        zip.readEntry()
      })
      zip.on('end', () => {
        fs.closeSync(fd)
        resolve(out)
      })
      zip.on('error', reject)
      zip.readEntry()
    })
  })
}
function readEntryText(zipPath: string, name: string): Promise<string> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(err)
      zip.on('entry', (e: yauzl.Entry) => {
        if (e.fileName !== name) return zip.readEntry()
        zip.openReadStream(e, (e2, s) => {
          if (e2 || !s) return reject(e2)
          const parts: Buffer[] = []
          s.on('data', (c: Buffer) => parts.push(c))
          s.on('end', () => {
            zip.close()
            resolve(Buffer.concat(parts).toString('utf8'))
          })
        })
      })
      zip.on('end', () => reject(new Error(`${name} not found`)))
      zip.readEntry()
    })
  })
}

// what the page shows, measured in the window
const MEASURE = `(() => {
  const vis = [...document.querySelectorAll('h1, h2, h3, p, li, td, th, button')].filter((e) => e.offsetParent && (e.textContent || '').trim())
  const minFont = Math.min(...vis.map((e) => parseFloat(getComputedStyle(e).fontSize)))
  const bgOf = (e) => { for (let x = e; x; x = x.parentElement) { const c = getComputedStyle(x).backgroundColor; if (c && c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') return c } return 'rgb(255, 255, 255)' }
  const pairs = [...document.querySelectorAll('#overall:not([hidden]), td.status, p.line, .proves, .drop p, button, td.detail, th')].filter((e) => e.offsetParent).map((e) => ({ text: (e.textContent || '').slice(0, 40), fg: getComputedStyle(e).color, bg: bgOf(e) }))
  const o = document.getElementById('overall')
  return { minFont, pairs, overflowX: document.documentElement.scrollWidth > window.innerWidth + 1, overall: o.hidden ? null : { state: o.getAttribute('data-state'), text: o.textContent, colour: getComputedStyle(o).color },
    statuses: [...document.querySelectorAll('tr[data-status]')].map((tr) => ({ status: tr.getAttribute('data-status'), text: tr.querySelector('.status').textContent })) }
})()`

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  fs.mkdirSync(PICTURES, { recursive: true })
  const fixture = await buildFixture(root)
  const readme = await readEntryText(fixture.packagePath, 'standard/README.txt')
  check(readme.includes('To check this package without BlotStudio, use the BlotStudio passport verifier page (BlotStudio: Settings > Export > Save offline verifier).'), "the package README names the verifier page")
  const entries = await readEntries(fixture.packagePath)
  check(![...entries.keys()].some((n) => /verifier/i.test(n)), 'the page is not inside the package')

  // ---------------------------------------------------------------- 1. Settings
  log.push('1. Settings > Export: `Save offline verifier`')
  const a = await launchRealApp(root)
  const saved = path.join(root, 'saved', 'BlotStudio passport verifier.html')
  fs.mkdirSync(path.dirname(saved), { recursive: true })
  let proposed = ''
  dialog.showSaveDialog = (async (...args: unknown[]) => {
    const options = (args.length > 1 ? args[1] : args[0]) as { defaultPath?: string }
    proposed = path.basename(options.defaultPath ?? '')
    return { canceled: false, filePath: saved }
  }) as typeof dialog.showSaveDialog
  for (const [w, h] of [[1280, 800], [800, 900]] as const) {
    if (a.win.isMaximized()) a.win.unmaximize()
    await a.size(w, h)
    await a.clickEl(`(b) => b.getAttribute('aria-label') === 'Settings'`, 'button')
    check(await a.waitFor(`document.querySelector('.bs-settings-modal') !== null`, 8000), `${w} x ${h}: Settings opens`)
    await showSettingsPage(a, 'Export')
    await a.js(`document.querySelector('[data-settings-row="offline-verifier"]')?.scrollIntoView({ block: 'center' })`)
    await sleep(400)
    const row = await a.js<{ button: string; note: string; inside: boolean; font: number } | null>(`(() => {
      const r = document.querySelector('#bs-settings-export [data-settings-row="offline-verifier"]'); if (!r) return null
      const b = r.querySelector('button'); const n = r.querySelector('.bs-settings-row-note'); const box = b.getBoundingClientRect(); const m = document.querySelector('.bs-settings-modal').getBoundingClientRect()
      return { button: b.textContent.trim(), note: n ? n.textContent.trim() : '', inside: box.left >= m.left && box.right <= m.right && box.top >= 0 && box.bottom <= window.innerHeight, font: Math.min(parseFloat(getComputedStyle(b).fontSize), parseFloat(getComputedStyle(n).fontSize)) }
    })()`)
    check(row?.button === 'Save offline verifier', `${w} x ${h}: the button \`Save offline verifier\` is in the Settings section that holds Verify passport`)
    check(row?.note === 'A page for editors and reviewers that checks passports and review packages in any browser.', `${w} x ${h}: its one line of secondary text`)
    check(!!row?.inside && (row?.font ?? 0) >= 12, `${w} x ${h}: inside the window, 12 px or larger (${row?.font})`)
    const problems = (await drawnTextProblems(a, '#bs-settings-export')).filter((p) => !p.includes('is not inside the window'))
    check(problems.length === 0, `${w} x ${h}: the section's text is drawn readably (${problems.slice(0, 3).join('; ') || 'ok'})`)
    const m = await a.js<{ x: number; y: number; width: number; height: number }>(`(() => { const b = document.querySelector('.bs-settings-modal').getBoundingClientRect(); return { x: Math.max(0, Math.floor(b.left)), y: Math.max(0, Math.floor(b.top)), width: Math.min(window.innerWidth, Math.ceil(b.width)), height: Math.min(window.innerHeight, Math.ceil(b.height)) } })()`)
    const shot = `settings-save-offline-verifier-${w}x${h}.png`
    await a.shot(path.join(PICTURES, shot), m)
    index.push(`- ${shot}: Settings > Export with \`Save offline verifier\` and its line, ${w} x ${h}.`)
    if (w === 1280) {
      await a.clickEl(`(b) => b.textContent.trim() === 'Save offline verifier'`)
      check(await a.waitFor(`!!document.querySelector('[data-verifier-saved]')`, 8000), 'the row says where the page was saved')
      check(proposed === 'BlotStudio passport verifier.html', `the save dialog proposes \`BlotStudio passport verifier.html\` (${proposed})`)
      check(fs.existsSync(saved) && Buffer.compare(fs.readFileSync(saved), fs.readFileSync(PAGE)) === 0, 'the saved page equals the page in the source tree, byte for byte')
    }
    await a.js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    await a.waitFor(`document.querySelector('.bs-settings-modal') === null`, 4000)
  }
  a.win.hide() // kept open: the app quits when its last window closes, which would end this test early with no result

  // ---------------------------------------------------------------- 2. the page the app saved
  log.push('2. the page the app saved, empty / good package / damaged package')
  const damaged = path.join(root, 'pkg', 'Damaged copy.blotreview')
  fs.copyFileSync(fixture.packagePath, damaged)
  const stored = [...entries.entries()].find(([n, e]) => n.startsWith('library/assets/originals/') && e.method === 0 && e.size > 100)
  check(!!stored, `a stored original to damage (${stored?.[0]})`)
  if (stored) {
    const b = fs.readFileSync(damaged)
    b[stored[1].at + Math.floor(stored[1].size / 2)] ^= 0xff
    fs.writeFileSync(damaged, b)
  }
  const blocked: string[] = []
  const ses = session.fromPartition('bs-243-visual-page')
  ses.webRequest.onBeforeRequest((details, cb) => {
    if (/^(file|devtools|data|blob):/i.test(details.url)) return cb({})
    blocked.push(details.url)
    cb({ cancel: true })
  })
  const pageFile = fs.existsSync(saved) ? saved : PAGE
  for (const [w, h] of [[1280, 800], [800, 900]] as const) {
    // a fresh window per size, the page loaded once in each
    const win = new BrowserWindow({ show: true, width: w, height: h, useContentSize: true, webPreferences: { session: ses } })
    try {
    await win.loadFile(pageFile)
    win.webContents.debugger.attach('1.3')
    await win.webContents.debugger.sendCommand('DOM.enable')
    const feed = async (file: string): Promise<void> => {
      await win.webContents.executeJavaScript(`document.body.setAttribute('data-state', 'idle')`)
      const doc = (await win.webContents.debugger.sendCommand('DOM.getDocument', { depth: 0 })) as { root: { nodeId: number } }
      const q = (await win.webContents.debugger.sendCommand('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#files' })) as { nodeId: number }
      await win.webContents.debugger.sendCommand('DOM.setFileInputFiles', { nodeId: q.nodeId, files: [file] })
      const t0 = Date.now()
      while (Date.now() - t0 < 60000 && (await win.webContents.executeJavaScript(`document.body.getAttribute('data-state')`)) !== 'done') await sleep(100)
      await win.webContents.executeJavaScript('window.scrollTo(0, 0)')
    }
    {
      await sleep(400)
      for (const step of ['empty', 'good-package', 'damaged-package'] as const) {
        if (step === 'good-package') await feed(fixture.packagePath)
        if (step === 'damaged-package') await feed(damaged)
        await sleep(300)
        type Measured = { minFont: number; pairs: Array<{ text: string; fg: string; bg: string }>; overflowX: boolean; overall: { state: string; text: string; colour: string } | null; statuses: Array<{ status: string; text: string }> }
        const m = (await win.webContents.executeJavaScript(MEASURE)) as Measured
        const low = m.pairs.map((p) => ({ ...p, ratio: contrastRatio(parseColour(p.fg), parseColour(p.bg)) })).filter((p) => p.ratio < 4.5)
        check(!m.overflowX, `${step} ${w} x ${h}: nothing is wider than the window`)
        check(m.minFont >= 12, `${step} ${w} x ${h}: text 12 px or larger (${m.minFont})`)
        check(low.length === 0, `${step} ${w} x ${h}: contrast at least 4.5:1 (${low.slice(0, 3).map((p) => `"${p.text}" ${p.ratio.toFixed(2)}`).join('; ') || 'all'})`)
        if (step === 'empty') check(m.overall === null, `empty ${w} x ${h}: no overall line yet`)
        if (step === 'good-package') check(m.overall?.state === 'ok' && /^All \d+ files match the package's manifest\.$/.test(m.overall.text) && m.statuses.every((s) => s.status !== 'differs' && s.status !== 'missing'), `good package ${w} x ${h}: green, "${m.overall?.text}"`)
        if (step === 'damaged-package') check(m.overall?.state === 'bad' && /^1 file does not match: library\/assets\/originals\//.test(m.overall.text) && m.statuses.some((s) => s.text === 'Differs'), `damaged package ${w} x ${h}: red, "${m.overall?.text}"`)
        if (m.overall) {
          const [r, g] = parseColour(m.overall.colour)
          check(m.overall.state === 'ok' ? g > r : r > g, `${step} ${w} x ${h}: the overall line is ${m.overall.state === 'ok' ? 'green' : 'red'} and says it in words`)
        }
        const shot = `verifier-${step}-${w}x${h}.png`
        const img = await win.webContents.capturePage()
        fs.writeFileSync(path.join(PICTURES, shot), img.toPNG())
        index.push(`- ${shot}: the page ${step === 'empty' ? 'before anything is dropped' : step === 'good-package' ? 'after the fixture review package (all files match)' : 'after a copy of the package with one byte flipped in one original'}, ${w} x ${h}.`)
      }
    }
    } finally {
      win.destroy()
    }
  }
  check(blocked.length === 0, `the page asked for nothing but files (${blocked.join(', ') || 'none'})`)
  fs.writeFileSync(path.join(PICTURES, 'index.md'), index.join('\n') + '\n')
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-verifier-page: all checks passed' : `verify-visual-verifier-page: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // the app may still hold a file: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
