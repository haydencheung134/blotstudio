// Prompt 299 (spec Rev 337 OB-V2, OB-V5; the design laws) - pictures of the interactive figure, opened from file:// in a hidden Electron window (every non-file request blocked), on the
// contract fixture (scripts/helpers/openBlotFixture.ts): the empty viewer, the signed fixture with panel A's five tabs and panel B's Rebuild, the tampered fixture's banner, at
// 1280 x 800 and 900 x 700 (and 860 x 700 for the sheet below the figure). Every view: nothing wider than the window and no text cut off at its edge, text 12 px or larger, text at
// least 4.5:1 against its background, one standout (the signature banner). The side sheet is 420 px on the right from 900 px up, below the figure under 900 px.
// Pictures go to qa-shots/299/ (BS299_SHOTS overrides) with index.md.
//   npm run verify -- --lane 299 --only visual-openblot-viewer --timeout 300
import { app, BrowserWindow, session } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildViewerHtml } from '../src/main/openblot/buildViewerHtml'
import { makeOpenBlotFixture } from './helpers/openBlotFixture'
import { contrastRatio, parseColour } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const PICTURES = process.env['BS299_SHOTS'] ?? path.resolve('qa-shots/299')
const base = fs.mkdtempSync(path.join(os.tmpdir(), `${process.env.BS_TEMP_PREFIX ?? 'bs-299'}-obvisual-`))
const blocked: string[] = []
const index: string[] = ['# Prompt 299 - the interactive figure (OB-V)', '', 'Made by scripts/verify-visual-openblot-viewer.ts from the contract fixture (scripts/helpers/openBlotFixture.ts).', '']

const MEASURE = `(() => {
  const TEXT = 'h1, h2, h3, p, li, td, th, button, label, summary, legend, .chip, footer, .compare-result'
  const vis = [...document.querySelectorAll(TEXT)].filter((e) => e.offsetParent && (e.innerText || '').trim() && e.getClientRects().length)
  const bgOf = (e) => { for (let x = e; x; x = x.parentElement) { const c = getComputedStyle(x).backgroundColor; if (c && c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') return c } return 'rgb(255, 255, 255)' }
  const fonts = vis.map((e) => ({ t: (e.innerText || '').slice(0, 30), f: parseFloat(getComputedStyle(e).fontSize) }))
  const cut = vis.filter((e) => { const r = e.getBoundingClientRect(); return r.right > window.innerWidth + 1 || r.left < -1 || (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible') }).map((e) => (e.innerText || '').slice(0, 30))
  const pairs = vis.map((e) => ({ text: (e.innerText || '').slice(0, 30), fg: getComputedStyle(e).color, bg: bgOf(e) }))
  const standouts = [...document.querySelectorAll('.signature[data-state=ok], .signature[data-state=changed], .signature[data-state=bad]')].filter((e) => e.offsetParent).length
  const sheet = document.getElementById('sheet'), fig = document.querySelector('.figure-wrap')
  const sr = sheet && !sheet.hidden ? sheet.getBoundingClientRect() : null, fr = fig && fig.offsetParent ? fig.getBoundingClientRect() : null
  return { fonts, cut, pairs, standouts, overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
    sheet: sr ? { width: sr.width, left: sr.left, top: sr.top } : null, figure: fr ? { right: fr.right, bottom: fr.bottom } : null }
})()`
interface Measure {
  fonts: Array<{ t: string; f: number }>
  cut: string[]
  pairs: Array<{ text: string; fg: string; bg: string }>
  standouts: number
  overflowX: boolean
  sheet: { width: number; left: number; top: number } | null
  figure: { right: number; bottom: number } | null
}

async function js<T>(win: BrowserWindow, code: string): Promise<T> {
  return (await win.webContents.executeJavaScript(code)) as T
}
async function settle(win: BrowserWindow): Promise<void> {
  await js(win, `window.OpenBlotViewer.ready.then(() => window.OpenBlotViewer.idle())`)
  await sleep(80)
  await js(win, `window.OpenBlotViewer.idle()`)
}
async function view(win: BrowserWindow, name: string, w: number, h: number, expectStandout: number): Promise<Measure> {
  await sleep(60)
  const m = await js<Measure>(win, MEASURE)
  const small = m.fonts.filter((f) => f.f < 12)
  const low = m.pairs.map((p) => ({ ...p, ratio: contrastRatio(parseColour(p.fg), parseColour(p.bg)) })).filter((p) => p.ratio < 4.5)
  check(!m.overflowX && m.cut.length === 0, `${name} ${w}x${h}: nothing wider than the window, no text cut off${m.cut.length ? ` (${m.cut.slice(0, 4).join(' | ')})` : ''}`)
  check(small.length === 0, `${name} ${w}x${h}: text 12 px or larger (smallest ${Math.min(...m.fonts.map((f) => f.f))} px${small.length ? `: ${small.slice(0, 3).map((s) => s.t).join(' | ')}` : ''})`)
  check(low.length === 0, `${name} ${w}x${h}: text at least 4.5:1 (${m.pairs.length} texts${low.length ? `; low: ${low.slice(0, 3).map((l) => `${l.text} ${l.ratio.toFixed(2)}`).join(' | ')}` : ''})`)
  check(m.standouts === expectStandout, `${name} ${w}x${h}: ${expectStandout} standout (${m.standouts})`)
  const img = await win.webContents.capturePage()
  const file = `${name}-${w}x${h}.png`
  fs.writeFileSync(path.join(PICTURES, file), img.toPNG())
  index.push(`- ${file}: ${name} at ${w} x ${h}`)
  return m
}

async function run(): Promise<void> {
  fs.mkdirSync(PICTURES, { recursive: true })
  const ses = session.fromPartition('bs-299-openblot-visual')
  ses.webRequest.onBeforeRequest((details, cb) => {
    if (/^(file|devtools|data|blob):/i.test(details.url)) return cb({})
    blocked.push(details.url)
    cb({ cancel: true })
  })
  const fx = await makeOpenBlotFixture(path.join(base, 'fixture'))
  const pages = {
    empty: buildViewerHtml(null, { appVersion: '0.3.8' }),
    signed: buildViewerHtml({ files: fx.files }),
    tampered: buildViewerHtml({ files: fx.tamperedFiles })
  }
  for (const [w, h] of [[1280, 800], [900, 700], [860, 700]] as const) {
    for (const [name, html] of Object.entries(pages)) {
      const file = path.join(base, `${name}.html`)
      fs.writeFileSync(file, html)
      const win = new BrowserWindow({ show: false, width: w, height: h, useContentSize: true, webPreferences: { session: ses, sandbox: true, contextIsolation: true } })
      try {
        await win.loadFile(file)
        await settle(win)
        if (name === 'empty') {
          await view(win, 'empty', w, h, 0)
          continue
        }
        await view(win, `${name}-figure`, w, h, 1)
        await js(win, `window.OpenBlotViewer.selectPanel('p1')`)
        await settle(win)
        const tabs = name === 'signed' ? ['source', 'contrast', 'measurements', 'record', 'rebuild'] : ['rebuild']
        for (const t of tabs) {
          await js(win, `window.OpenBlotViewer.showTab('${t}')`)
          await settle(win)
          if (t === 'contrast') { await js(win, `document.getElementById('show-clipping').checked || document.getElementById('show-clipping').click()`); await settle(win) }
          await js(win, `document.getElementById('sheet').scrollIntoView({ block: 'start' })`)
          const m = await view(win, `${name}-A-${t}`, w, h, 1)
          if (t === 'source' && m.sheet && m.figure) {
            if (w >= 900) check(Math.abs(m.sheet.width - 420) <= 1 && m.sheet.left >= m.figure.right - 1, `${w}x${h}: the side sheet is 420 px on the right (${m.sheet.width.toFixed(1)} px at x ${m.sheet.left.toFixed(0)})`)
            else check(m.sheet.top >= m.figure.bottom - 1, `${w}x${h}: under 900 px the side sheet is below the figure (top ${m.sheet.top.toFixed(0)}, figure bottom ${m.figure.bottom.toFixed(0)})`)
          }
        }
        if (name === 'signed') {
          await js(win, `window.OpenBlotViewer.selectPanel('p2').then(() => window.OpenBlotViewer.showTab('rebuild'))`)
          await settle(win)
          await view(win, 'signed-B-rebuild', w, h, 1)
        }
      } finally {
        win.destroy()
      }
    }
  }
  check(blocked.length === 0, `no network request was attempted (${blocked.length})`)
  fs.writeFileSync(path.join(PICTURES, 'index.md'), index.join('\n') + '\n')
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  try { fs.rmSync(base, { recursive: true, force: true }) } catch { /* the OS temp folder */ }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-openblot-viewer: all checks passed' : `verify-visual-openblot-viewer: ${failures} FAILED`)
  app.exit(failures === 0 ? 0 : 1)
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(main)
