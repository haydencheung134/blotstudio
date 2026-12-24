// Prompt 299 (spec Rev 337 OB-V1..OB-V4) - the interactive figure and the verifier page on Open Blot packages, in a real browser (hidden Electron windows loading the built html from a
// temp file, every non-file request blocked: an attempted one fails the test), on the contract fixture (scripts/helpers/openBlotFixture.ts; P300 reruns this on P297's writer):
//   0. scripts/build-openblot-pages.mjs --check: the inlined copies (viewerTemplate.ts, the verifier page's check code) are up to date with their one source.
//   1. buildViewerHtml: the empty viewer; the data block (only the files the viewer reads; no original, no figure.svg); above the raw limit no region.bin and `rawOmitted`;
//      one file, no http(s) text, the network-blocking policy.
//   2. the fixture viewer: the header `Signed, unchanged since signing` (the one standout) with the signer line, the fingerprint field (`Same key` / `Different key`), the files
//      rows; Tab reaches every panel hotspot (aria-label `Panel <label>: <protein>`), Enter opens the side sheet; the five tabs `Source`, `Contrast`, `Measurements`, `Record`,
//      `Rebuild` render for both panels (arrow keys move between them); Contrast's three radios and `Show clipping` (magenta at the plateau); Measurements `Matches`; Record's
//      lines (antibody, MW markers, detector clipping, duplicate); Rebuild `Rebuilt from the raw data: matches the published panel` for both panels (one rotated).
//   3. the tampered fixture (panels/p2/panel.png altered after signing): `Changed after signing: 1 file(s)`, the file row `Changed`, Rebuild of p2 `Rebuilt panel differs ...`.
//   4. the empty viewer (`Drop an .openblot.zip here`): the package given to the page's loader (window.OpenBlotViewer.loadFile, as a drop does) opens it with raw samples;
//      the tampered zip, a re-signed statement, an unsigned package; a file that is not a zip: one plain sentence. Above the raw limit: the `Raw pixels ...` line, then a drop loads them.
//   5. the verifier page: the .openblot.zip (`Signed, unchanged since signing`, every file `Unchanged`), the tampered one (overall red `Changed after signing: 1 file(s)`),
//      a signed PNG, a signed SVG, a TIFF with its .signature.json; the new limit line, word for word.
//   npm run verify -- --lane 299 --only openblot-viewer --timeout 300
import { app, BrowserWindow, session } from 'electron'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildViewerHtml, viewerEmbedPlan } from '../src/main/openblot/buildViewerHtml'
import { makeOpenBlotFixture, type OpenBlotFixture } from './helpers/openBlotFixture'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const VERIFIER = path.resolve('src/main/passport/BlotStudio passport verifier.html')
const blocked: string[] = []
const base = fs.mkdtempSync(path.join(os.tmpdir(), `${process.env.BS_TEMP_PREFIX ?? 'bs-299'}-obviewer-`))

async function openWindow(file: string, width = 1280, height = 800): Promise<BrowserWindow> {
  const ses = session.fromPartition('bs-299-openblot-viewer')
  const win = new BrowserWindow({ show: false, width, height, webPreferences: { session: ses, sandbox: true, contextIsolation: true } })
  await win.loadFile(file)
  win.webContents.debugger.attach('1.3')
  await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
  await win.webContents.debugger.sendCommand('DOM.enable')
  return win
}
async function js<T>(win: BrowserWindow, code: string): Promise<T> {
  return (await win.webContents.executeJavaScript(code)) as T
}
async function settle(win: BrowserWindow): Promise<void> {
  await js(win, `window.OpenBlotViewer.ready.then(() => window.OpenBlotViewer.idle())`)
  await sleep(50)
  await js(win, `window.OpenBlotViewer.idle()`)
}
async function key(win: BrowserWindow, k: 'Tab' | 'Enter' | 'ArrowRight' | 'ArrowLeft'): Promise<void> {
  const codes = { Tab: 9, Enter: 13, ArrowRight: 39, ArrowLeft: 37 }
  const dbg = win.webContents.debugger
  await dbg.sendCommand('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code: k, windowsVirtualKeyCode: codes[k] })
  if (k === 'Enter') await dbg.sendCommand('Input.dispatchKeyEvent', { type: 'char', key: k, code: k, text: '\r', windowsVirtualKeyCode: 13 })
  await dbg.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: codes[k] })
  await sleep(30)
}
// gives the page a file as a drop does: the bytes become a File handed to the page's own loader
async function loadIntoPage(win: BrowserWindow, file: string): Promise<void> {
  const b64 = fs.readFileSync(file).toString('base64')
  await js(win, `(async () => { const s = atob(${JSON.stringify(b64)}); const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i)
    await window.OpenBlotViewer.loadFile(new File([b], ${JSON.stringify(path.basename(file))}, { type: 'application/zip' })) })()`)
  await settle(win)
}
interface Header { state: string; headline: string; signer: string; note: string; rows: Array<{ path: string; status: string; text: string }>; raw: boolean; empty: boolean; title: string; error: string }
const HEADER = `(() => ({
  state: document.getElementById('signature').getAttribute('data-state'), headline: document.getElementById('sig-headline').textContent,
  signer: document.getElementById('sig-line').hidden ? '' : document.getElementById('sig-line').textContent, note: document.getElementById('sig-note').textContent,
  rows: [...document.querySelectorAll('#file-rows tr')].map((tr) => ({ path: tr.getAttribute('data-path'), status: tr.getAttribute('data-status'), text: tr.querySelector('.status').textContent })),
  raw: !document.getElementById('raw-note').hidden, empty: !document.getElementById('empty').hidden, title: document.getElementById('figure-name').textContent,
  error: document.getElementById('load-error').hidden ? '' : document.getElementById('load-error').textContent
}))()`
const header = (win: BrowserWindow): Promise<Header> => js<Header>(win, HEADER)
async function tab(win: BrowserWindow, panelId: string, name: string): Promise<{ text: string; ready: string; canvases: number }> {
  await js(win, `window.OpenBlotViewer.selectPanel(${JSON.stringify(panelId)}).then(() => window.OpenBlotViewer.showTab(${JSON.stringify(name)}))`)
  await settle(win)
  return js(win, `(() => { const p = document.getElementById('pane-${name}'); return { text: p.innerText, ready: p.getAttribute('data-ready'), canvases: p.querySelectorAll('canvas').length } })()`)
}

async function viewerChecks(fx: OpenBlotFixture): Promise<void> {
  // ---------------------------------------------------------------- 1. the builder
  log.push('1. buildViewerHtml')
  const empty = buildViewerHtml(null, { appVersion: '9.9.9' })
  check(empty.includes('<script type="application/json" id="openblot-data">null</script>') && empty.includes('Drop an .openblot.zip here') && empty.includes('Made with BlotStudio <span id="made-with">9.9.9</span>.'), 'the empty viewer: no data, the drop line, the footer version')
  check(!/https?:\/\//i.test(empty) && /connect-src 'none'/.test(empty) && /default-src 'none'/.test(empty) && !/<script[^>]+src\s*=/i.test(empty) && !/<link[^>]+href/i.test(empty), 'one file: no http(s) text, no external script or style, a policy that blocks every request')
  const full = buildViewerHtml({ files: fx.files })
  const block = /<script type="application\/json" id="openblot-data">([\s\S]*?)<\/script>/.exec(full)
  const data = block ? (JSON.parse(block[1]) as { format: string; rawOmitted: boolean; files: Record<string, string> }) : null
  const embedded = data ? Object.keys(data.files).sort() : []
  check(!!data && data.format === 'openblot-viewer-data' && !data.rawOmitted, 'the data block: openblot-viewer-data, raw samples embedded')
  check(embedded.includes('sources/s1/region.bin') && embedded.includes('openblot.json') && embedded.includes('signature/signature.json') && embedded.includes('panels/p2/panel.png') &&
    !embedded.includes('sources/s1/original.tif') && !embedded.includes('figure/figure.svg') && !embedded.includes('viewer.html'), `only the files the viewer reads are embedded (${embedded.length}: ${embedded.join(', ')})`)
  check(!!data && Buffer.from(data.files['openblot.json'], 'base64').equals(fx.files['openblot.json']), 'embedded bytes are the package bytes (openblot.json)')
  const plan = viewerEmbedPlan({ files: fx.files }, { rawLimitBytes: 1000 })
  check(plan.rawOmitted && !plan.embedded.includes('sources/s1/region.bin') && plan.embedded.includes('sources/s1/preview.png'), `above the raw limit: region.bin left out, 8-bit renderings kept (${plan.rawBytes} bytes of raw samples)`)
  check(viewerEmbedPlan({ files: fx.files }).rawOmitted === false, 'the default limit (60 MB) keeps the fixture\'s raw samples')

  // ---------------------------------------------------------------- 2. the fixture viewer
  log.push('2. the fixture viewer')
  const goodFile = path.join(base, 'Fixture figure - interactive.html')
  fs.writeFileSync(goodFile, full)
  const win = await openWindow(goodFile)
  try {
    const caps = await js<{ subtle: boolean; ds: string; origin: string }>(win, `({ subtle: !!(window.crypto && crypto.subtle), ds: typeof DecompressionStream, origin: location.protocol })`)
    check(caps.subtle && caps.origin === 'file:', `opened from file:// (${JSON.stringify(caps)})`)
    await settle(win)
    const h = await header(win)
    check(h.title === fx.figureName, `the figure name in the header: ${h.title}`)
    check(h.state === 'ok' && h.headline === 'Signed, unchanged since signing', `the signature banner: "${h.headline}" (${h.state})`)
    check(h.signer === `Signed by ${fx.signerName} (ORCID ${fx.orcid}, stated, not checked) with key ${fx.fingerprint} on ${fx.signedAt} (the signer's clock)`, `the signer line: ${h.signer}`)
    check(/drop the \.openblot\.zip here to check them too/.test(h.note), `the embedded copy says which files it could not check here: ${h.note}`)
    const unchanged = h.rows.filter((r) => r.status === 'unchanged').length
    check(unchanged > 0 && h.rows.every((r) => r.status === 'unchanged' || r.status === 'not-here') && h.rows.filter((r) => r.status === 'unchanged').every((r) => r.text === 'Unchanged'), `files rows: ${unchanged} Unchanged, the rest not in this page`)
    const standouts = await js<number>(win, `[...document.querySelectorAll('.signature[data-state=ok], .signature[data-state=changed], .signature[data-state=bad]')].filter((e) => e.offsetParent).length`)
    check(standouts === 1, 'the signature is the one standout of the header')
    await js(win, `(() => { const i = document.getElementById('trusted-fp'); i.value = ${JSON.stringify(fx.fingerprint.toLowerCase())}; i.dispatchEvent(new Event('input')) })()`)
    const same = await js<string>(win, `document.getElementById('compare-result').textContent`)
    await js(win, `(() => { const i = document.getElementById('trusted-fp'); i.value = 'SHA256:1234 5678 9abc def0 1234 5678 9abc def0'; i.dispatchEvent(new Event('input')) })()`)
    const diff = await js<string>(win, `document.getElementById('compare-result').textContent`)
    check(same === 'Same key' && diff === 'Different key', `Compare with a fingerprint you trust: ${same} / ${diff}`)
    const label = await js<string>(win, `document.querySelector('label[for=trusted-fp]').textContent`)
    check(label === 'Compare with a fingerprint you trust', 'the field label, exactly')

    // keyboard: Tab reaches every hotspot, Enter opens the sheet
    const hotspots = await js<Array<{ panel: string; label: string }>>(win, `[...document.querySelectorAll('.hotspot')].map((b) => ({ panel: b.getAttribute('data-panel'), label: b.getAttribute('aria-label') }))`)
    check(hotspots.length === 2 && hotspots[0].label === 'Panel A: GAPDH' && hotspots[1].label === 'Panel B: Actin', `hotspots: ${hotspots.map((x) => x.label).join(', ')}`)
    await js(win, `document.activeElement && document.activeElement.blur(); window.scrollTo(0, 0)`)
    const reached = new Set<string>()
    for (let i = 0; i < 12 && reached.size < hotspots.length; i++) {
      await key(win, 'Tab')
      const p = await js<string | null>(win, `document.activeElement ? document.activeElement.getAttribute('data-panel') : null`)
      if (p) reached.add(p)
    }
    check(reached.size === hotspots.length, `Tab reaches every hotspot (${[...reached].join(', ')})`)
    await js(win, `document.querySelector('.hotspot[data-panel=p2]').focus()`)
    await key(win, 'Enter')
    await settle(win)
    const sheet = await js<{ hidden: boolean; title: string; tabs: string[] }>(win, `({ hidden: document.getElementById('sheet').hidden, title: document.getElementById('sheet-title').textContent, tabs: [...document.querySelectorAll('[role=tab]')].map((t) => t.textContent) })`)
    check(!sheet.hidden && sheet.title === 'Panel B: Actin', `Enter on a hotspot opens its side sheet (${sheet.title})`)
    check(sheet.tabs.join('|') === 'Source|Contrast|Measurements|Record|Rebuild', `the five tabs: ${sheet.tabs.join(', ')}`)
    await js(win, `document.getElementById('tab-source').click(); document.getElementById('tab-source').focus()`)
    await key(win, 'ArrowRight')
    const sel = await js<string>(win, `document.querySelector('[role=tab][aria-selected=true]').textContent + '|' + document.activeElement.textContent`)
    check(sel === 'Contrast|Contrast', `ArrowRight moves to the next tab (${sel})`)
    await settle(win)

    for (const panel of ['p1', 'p2']) {
      const src = await tab(win, panel, 'source')
      check(src.ready === 'true' && src.canvases === 1 && /Full size 240 x 140 px/.test(src.text) && /Crop angle (0|8)°/.test(src.text) && /Orientation: As scanned/.test(src.text), `${panel} Source: the scan with the crop boxes, full size, angle, orientation`)
      const con = await tab(win, panel, 'contrast')
      check(con.ready === 'true' && con.canvases === 1 && /As published/.test(con.text) && /Linear, full range/.test(con.text) && /Auto \(ignore 0\.1%\)/.test(con.text) && /Show clipping/.test(con.text), `${panel} Contrast: the three radios, Show clipping, a live rendering`)
      const rec = await tab(win, panel, 'record')
      check(rec.ready === 'true' && /anti-(GAPDH|Actin), AB-1234, 1:5000/.test(rec.text) && /50 kDa at 12 px/.test(rec.text) && /Synthetic scan made by the test fixture/.test(rec.text), `${panel} Record: antibody, MW markers, methods`)
      const reb = await tab(win, panel, 'rebuild')
      check(reb.ready === 'true' && reb.canvases === 3 && reb.text.includes('Rebuilt from the raw data: matches the published panel'), `${panel} Rebuild: ${reb.text.split('\n').slice(0, 2).join(' / ')}`)
    }
    const rec1 = await tab(win, 'p1', 'record')
    check(/Panel A: \d+ pixels clipped at the detector\./.test(rec1.text), `p1 Record: the detector clipping line (${(/Panel A: \d+ pixels clipped at the detector\./.exec(rec1.text) ?? ['none'])[0]})`)
    const rec2 = await tab(win, 'p2', 'record')
    check(/Copy of "Blot 1" \(the same original file\)/.test(rec2.text), 'p2 Record: the duplicate record')
    const m1 = await tab(win, 'p1', 'measurements')
    const mrows = await js<Array<{ status: string; match: string }>>(win, `[...document.querySelectorAll('#pane-measurements table.measure:not(.results) tbody tr')].map((tr) => ({ status: tr.querySelector('.m-status').textContent, match: tr.querySelector('.m-status').getAttribute('data-match') }))`)
    check(m1.ready === 'true' && mrows.length === 3 && mrows.every((r) => r.status === 'Matches' && r.match === 'true'), `p1 Measurements: ${mrows.map((r) => r.status).join(', ')}`)
    const m2 = await tab(win, 'p2', 'measurements')
    check(/No quantification for this panel\./.test(m2.text), 'p2 Measurements: no quantification')
    // clipping on p1: the plateau band is magenta, hatched
    await tab(win, 'p1', 'contrast')
    await js(win, `(() => { const c = document.getElementById('show-clipping'); c.click() })()`)
    await settle(win)
    const chips = await js<Array<{ kind: string; text: string }>>(win, `[...document.querySelectorAll('#pane-contrast .chip')].map((c) => ({ kind: c.getAttribute('data-kind'), text: c.textContent }))`)
    const magenta = chips.find((c) => c.kind === 'saturated')
    check(!!magenta && /^Magenta: clipped at the detector \d/.test(magenta.text), `Show clipping: ${chips.map((c) => c.text).join(' · ')}`)
    const px = await js<number>(win, `(() => { const c = document.getElementById('contrast-canvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] === 255 && d[i + 1] === 0 && d[i + 2] === 255) n++; return n })()`)
    check(px > 0, `magenta pixels painted on the canvas (${px})`)
    for (const mode of ['linear', 'auto']) {
      await js(win, `document.querySelector('input[name=contrast][value=${mode}]').click()`)
      await settle(win)
      const nums = await js<string>(win, `document.querySelector('#pane-contrast .numbers').textContent`)
      check(/^Min [\d,.]+, Max [\d,.]+, gamma 1/.test(nums), `Contrast ${mode}: ${nums}`)
    }
    await js(win, `document.querySelector('input[name=contrast][value=published]').click(); document.getElementById('show-clipping').click()`)
  } finally {
    win.destroy()
  }

  // ---------------------------------------------------------------- 3. the tampered fixture, embedded
  log.push('3. the tampered package (panels/p2/panel.png altered after signing)')
  const badFile = path.join(base, 'Fixture tampered - interactive.html')
  fs.writeFileSync(badFile, buildViewerHtml({ files: fx.tamperedFiles }))
  const win2 = await openWindow(badFile)
  try {
    await settle(win2)
    const h = await header(win2)
    check(h.state === 'changed' && h.headline === 'Changed after signing: 1 file(s)', `banner: "${h.headline}" (${h.state})`)
    check(h.rows.some((r) => r.path === fx.tamperedPath && r.status === 'changed' && r.text === 'Changed'), `the file row: ${fx.tamperedPath} Changed`)
    const reb = await tab(win2, 'p2', 'rebuild')
    check(reb.text.includes('Rebuilt panel differs from the published panel') && /Mean difference [\d.]+ levels; [\d.]+ % of pixels within 4 levels/.test(reb.text), `p2 Rebuild: ${reb.text.split('\n').slice(0, 2).join(' / ')}`)
    const reb1 = await tab(win2, 'p1', 'rebuild')
    check(reb1.text.includes('Rebuilt from the raw data: matches the published panel'), 'p1 (not altered) still matches')
  } finally {
    win2.destroy()
  }

  // ---------------------------------------------------------------- 4. the empty viewer
  log.push('4. the empty viewer and dropped packages')
  const emptyFile = path.join(base, 'Empty viewer.html')
  fs.writeFileSync(emptyFile, empty)
  const win3 = await openWindow(emptyFile)
  try {
    await settle(win3)
    const h0 = await header(win3)
    const dropText = await js<string>(win3, `document.querySelector('.drop-title').textContent`)
    check(h0.empty && dropText === 'Drop an .openblot.zip here', `the empty viewer says "${dropText}"`)
    await loadIntoPage(win3, fx.zipPath)
    const h1 = await header(win3)
    check(!h1.empty && h1.title === fx.figureName && h1.headline === 'Signed, unchanged since signing' && h1.rows.length > 0 && h1.rows.every((r) => r.text === 'Unchanged'), `a dropped package: ${h1.headline}, ${h1.rows.length} files Unchanged`)
    const foot = await js<string>(win3, `document.getElementById('footer').textContent`)
    check(foot === 'Open Blot format 1.0 draft. Made with BlotStudio 0.3.8.', `footer: ${foot}`)
    const reb = await tab(win3, 'p2', 'rebuild')
    check(reb.text.includes('Rebuilt from the raw data: matches the published panel'), 'the dropped package: Rebuild of the rotated panel matches (raw samples from the zip)')
    const m = await tab(win3, 'p1', 'measurements')
    check(/Matches/.test(m.text) && !/Differs/.test(m.text), 'the dropped package: Measurements Matches')
    await loadIntoPage(win3, fx.tamperedZipPath)
    const h2 = await header(win3)
    check(h2.headline === 'Changed after signing: 1 file(s)' && h2.rows.filter((r) => r.status === 'changed').length === 1, `the tampered zip dropped: ${h2.headline}`)
    await loadIntoPage(win3, fx.badStatementZipPath)
    check((await header(win3)).headline === 'Signature does not match', 'a statement edited after signing: Signature does not match')
    await loadIntoPage(win3, fx.unsignedZipPath)
    const hu = await header(win3)
    check(hu.headline === 'Not signed' && hu.state === 'none', `an unsigned package: ${hu.headline} (neutral)`)
    await loadIntoPage(win3, fx.unknownFormatZipPath)
    check((await header(win3)).headline === 'Signature format not recognised', 'another signature format: Signature format not recognised')
    const notZip = path.join(base, 'not a package.zip')
    fs.writeFileSync(notZip, 'this is not a zip file at all, just text to see what the page says')
    await loadIntoPage(win3, notZip)
    const he = await header(win3)
    check(/^This file is not an Open Blot package this page can read/.test(he.error) && !/Error|at \w+ \(/.test(he.error), `not a zip: "${he.error}"`)
  } finally {
    win3.destroy()
  }
  const rawFile = path.join(base, 'Fixture no raw - interactive.html')
  fs.writeFileSync(rawFile, buildViewerHtml({ files: fx.files }, { rawLimitBytes: 1000 }))
  const win4 = await openWindow(rawFile)
  try {
    await settle(win4)
    const h = await header(win4)
    const rawText = await js<string>(win4, `document.getElementById('raw-note').textContent`)
    check(h.raw && rawText === 'Raw pixels are in the package. Drop the .openblot.zip here to load them.', `above the raw limit: "${rawText}"`)
    const con = await tab(win4, 'p1', 'contrast')
    check(/Raw pixels are in the package/.test(con.text) && con.canvases === 0, 'Contrast without raw samples says where they are')
    await loadIntoPage(win4, fx.zipPath)
    const con2 = await tab(win4, 'p1', 'contrast')
    check(!(await header(win4)).raw && con2.canvases === 1, 'after the drop: the raw samples are loaded, Contrast renders')
  } finally {
    win4.destroy()
  }
}

// ---------------------------------------------------------------- 5. the verifier page
interface VerifierResult { overall: { state: string; text: string }; sections: Array<{ kind: string; title: string; lines: string[]; rows: Array<{ key: string; status: string; result: string }> }> }
const READ_VERIFIER = `(() => ({ overall: { state: document.getElementById('overall').getAttribute('data-state'), text: document.getElementById('overall').textContent },
  sections: [...document.querySelectorAll('section.result')].map((s) => ({ kind: s.getAttribute('data-kind'), title: s.querySelector('h2').textContent, lines: [...s.querySelectorAll('p.line')].map((p) => p.textContent),
    rows: [...s.querySelectorAll('tr[data-key]')].map((tr) => ({ key: tr.getAttribute('data-key'), status: tr.getAttribute('data-status'), result: tr.querySelector('.status').textContent })) })) }))()`
async function feedVerifier(win: BrowserWindow, paths: string[]): Promise<VerifierResult> {
  const wc = win.webContents
  await wc.executeJavaScript(`document.body.setAttribute('data-state', 'idle')`)
  const doc = (await wc.debugger.sendCommand('DOM.getDocument', { depth: 0 })) as { root: { nodeId: number } }
  const q = (await wc.debugger.sendCommand('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#files' })) as { nodeId: number }
  await wc.debugger.sendCommand('DOM.setFileInputFiles', { nodeId: q.nodeId, files: paths })
  const t0 = Date.now()
  while (Date.now() - t0 < 60000) {
    if ((await wc.executeJavaScript(`document.body.getAttribute('data-state')`)) === 'done') break
    await sleep(100)
  }
  return (await wc.executeJavaScript(READ_VERIFIER)) as VerifierResult
}
async function verifierChecks(fx: OpenBlotFixture): Promise<void> {
  log.push('5. the verifier page')
  const html = fs.readFileSync(VERIFIER, 'utf8')
  check(html.includes('Unsigned files: someone who changes a file and rewrites its hashes would not be caught. Signed files: any change after signing shows, but a signature only tells you which key signed, not who owns it.'), 'the new limit line (OB-V4), word for word')
  check(!html.includes('Someone who changes a file and rewrites the hashes would not be caught'), 'the old limit sentence is gone')
  const win = await openWindow(VERIFIER)
  try {
    const good = await feedVerifier(win, [fx.zipPath])
    const sec = good.sections.find((s) => s.kind === 'openblot')
    check(!!sec && sec.lines.includes('Signed, unchanged since signing') && sec.rows.length > 0 && sec.rows.every((r) => r.result === 'Unchanged'), `the .openblot.zip: ${sec ? sec.lines.slice(0, 3).join(' / ') : 'no section'} (${sec?.rows.length ?? 0} rows Unchanged)`)
    check(!!sec && sec.lines.some((l) => l === `Signed by ${fx.signerName} (ORCID ${fx.orcid}, stated, not checked) with key ${fx.fingerprint} on ${fx.signedAt} (the signer's clock)`), 'the signer line')
    check(good.overall.state === 'ok' && good.overall.text.startsWith('Signed, unchanged since signing.'), `overall: ${good.overall.text}`)
    const bad = await feedVerifier(win, [fx.tamperedZipPath])
    const bs = bad.sections.find((s) => s.kind === 'openblot')
    check(bad.overall.state === 'bad' && bad.overall.text === 'Changed after signing: 1 file(s)' && !!bs && bs.rows.some((r) => r.key === `openblot:${fx.tamperedPath}` && r.result === 'Changed'), `the tampered zip: overall "${bad.overall.text}", the file row Changed`)
    const singles = await feedVerifier(win, [fx.signedPngPath, fx.signedSvgPath, fx.sidecarFilePath, fx.sidecarSigPath])
    const sigs = singles.sections.filter((s) => s.kind === 'signature')
    check(sigs.length === 3 && sigs.every((s) => s.lines.includes('Signed, unchanged since signing')), `signed PNG, SVG and a TIFF with its sidecar: ${sigs.map((s) => s.title + ': ' + s.lines[0]).join('; ')}`)
    check(singles.overall.state === 'ok' && singles.overall.text.startsWith('Signed, unchanged since signing.'), `overall: ${singles.overall.text}`)
    const changedPng = path.join(base, 'Changed figure.png')
    const b = fs.readFileSync(fx.signedPngPath)
    b[40] ^= 1
    fs.writeFileSync(changedPng, b)
    const cp = await feedVerifier(win, [changedPng])
    check(cp.overall.state === 'bad' && cp.overall.text === 'Changed after signing: 1 file(s)', `a signed PNG changed after signing: ${cp.overall.text}`)
    const plain = await feedVerifier(win, [fx.unsignedPngPath])
    check(!plain.sections.some((s) => s.kind === 'signature'), 'an unsigned PNG: no signature section (the passport is checked as before)')
  } finally {
    win.destroy()
  }
}

async function run(): Promise<void> {
  log.push('0. the pages are built from their one source')
  const built = spawnSync(process.execPath, ['scripts/build-openblot-pages.mjs', '--check'], { encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
  check(built.status === 0, `build-openblot-pages --check: ${(built.stdout || built.stderr || String(built.error)).trim()}`)
  const ses = session.fromPartition('bs-299-openblot-viewer')
  ses.webRequest.onBeforeRequest((details, cb) => {
    if (/^(file|devtools|data|blob):/i.test(details.url)) return cb({})
    blocked.push(details.url)
    cb({ cancel: true })
  })
  const fx = await makeOpenBlotFixture(path.join(base, 'fixture'))
  await viewerChecks(fx)
  await verifierChecks(fx)
  check(blocked.length === 0, `no network request was attempted (${blocked.length}${blocked.length ? ': ' + blocked.slice(0, 3).join(', ') : ''})`)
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
  console.log(failures === 0 ? 'verify-openblot-viewer: all checks passed' : `verify-openblot-viewer: ${failures} FAILED`)
  app.exit(failures === 0 ? 0 : 1)
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(main)
