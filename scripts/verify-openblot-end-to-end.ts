// Prompt 300 (spec Rev 337 OB-D1..OB-D4 with OB-S and OB-V) - the Open Blot package and the interactive figure END TO END in the REAL built app, on a SYNTHETIC
// library in a temp folder (never a user's; scripts/helpers/openBlotE2eLibrary.ts: a 16-bit scan with a plateau-clipped band, a duplicated image's crop in the
// figure, quantification, antibodies, MW marks). The save / open dialogs are answered by the test.
//   1. no key: `Finish ▾` > `Export Open Blot package` opens `Export for a data repository` with its defaults (Title, Description = the legend, Licence CC BY 4.0,
//      Keywords proteins then antibodies), `Sign this package` disabled with `Create a signing key in Settings > Signing to sign`; Export writes an UNSIGNED zip.
//   2. a key is made: the dialog again: `Sign this package` checked, the signer first in Creators, the remembered Creators and Licence; Export writes a SIGNED zip.
//   3. the package: every JSON valid against schemas/; openblot.json `files` = every file but openblot.json and signature/*; the statement's `files` = every file
//      but signature/*; viewer.html listed in its empty form; detectorClipping (plateau) and duplicateOf on the panels; the in-app check `Signed, unchanged`.
//   4. the package's own viewer.html (P299's viewer checks on THIS package): banner `Signed, unchanged since signing`; every panel's Rebuild `matches`; Measurements
//      `Matches`; Record lines; the zip dropped into it: every file `Unchanged` (viewer.html too).
//   5. the offline verifier page on the zip: every file Unchanged, signed.
//   6. one panel.png changed in a copy of the zip: `Changed after signing: 1 file(s)` in the app's Verify window AND the verifier page (the same verdict), and in the viewer.
//   7. `Export interactive figure (HTML)`: one file; it opens with the same banner and Rebuild verdicts.
// The package and interactive sizes are printed (`info sizes`). Needs `npm run build` first.   npm run verify -- --lane 300 --only openblot-end-to-end --timeout 300
import { app, BrowserWindow, dialog, session } from 'electron'
import Ajv from 'ajv'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import yauzl from 'yauzl'
import { ZipFile } from 'yazl'
import { buildProblem, launchRealApp, prepareRealApp, showSettingsPage, type RealApp } from './helpers/realApp'
import { buildE2eLibrary, E2E_FIGURE, PLATEAU, openE2eFigure, openFinishMenu, runFinishEntry, setFieldJs } from './helpers/openBlotE2eLibrary'
import { verifyOpenBlotZip } from '../src/main/openblot/openBlotExport'
import { viewerListedForm } from '../src/shared/openblot/viewerListedForm'
import { buildViewerHtml } from '../src/main/openblot/buildViewerHtml'
import type { OpenBlotJson } from '../src/shared/openblot/openBlotTypes'
import type { SignatureEnvelope } from '../src/shared/openblot/signatureTypes'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-300-e2e-'))
const userData = path.join(root, 'ud')
prepareRealApp(userData)

// printed as it goes, so a timeout still shows how far the run got
const log = { push: (line: string): void => console.log(line) }
let failures = 0
function check(cond: boolean, label: string, detail = ''): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${!cond && detail ? `: ${detail}` : ''}`)
  if (!cond) failures++
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const sha = (b: Uint8Array): string => crypto.createHash('sha256').update(b).digest('hex')
type Json = Record<string, unknown>

let saveAnswer = ''
let openAnswer = ''
const d = dialog as unknown as Record<string, unknown>
d.showSaveDialog = async () => ({ canceled: false, filePath: saveAnswer })
d.showOpenDialog = async () => ({ canceled: false, filePaths: [openAnswer] })

function unzip(zipPath: string): Promise<Map<string, Buffer>> {
  return new Promise((resolve, reject) => {
    const out = new Map<string, Buffer>()
    yauzl.open(zipPath, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(err)
      zip.on('entry', (entry: yauzl.Entry) => {
        zip.openReadStream(entry, (e2, stream) => {
          if (e2 || !stream) return reject(e2)
          const parts: Buffer[] = []
          stream.on('data', (c: Buffer) => parts.push(c))
          stream.on('end', () => {
            out.set(entry.fileName, Buffer.concat(parts))
            zip.readEntry()
          })
        })
      })
      zip.on('end', () => resolve(out))
      zip.on('error', reject)
      zip.readEntry()
    })
  })
}
function rezip(files: Map<string, Buffer>, target: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const z = new ZipFile()
    const out = fs.createWriteStream(target)
    out.on('close', () => resolve())
    out.on('error', reject)
    z.outputStream.pipe(out)
    for (const [name, data] of files) z.addBuffer(data, name)
    z.end()
  })
}

// ---------------------------------------------------------------- the viewer / verifier pages in hidden windows (every non-file request blocked and counted)
const blocked: string[] = []
const PARTITION = 'bs-300-openblot-pages'
async function openPage(file: string): Promise<BrowserWindow> {
  const win = new BrowserWindow({ show: false, width: 1280, height: 800, webPreferences: { session: session.fromPartition(PARTITION), sandbox: true, contextIsolation: true } })
  await win.loadFile(file)
  win.webContents.debugger.attach('1.3')
  await win.webContents.debugger.sendCommand('DOM.enable')
  return win
}
const pjs = <T>(win: BrowserWindow, code: string): Promise<T> => win.webContents.executeJavaScript(code) as Promise<T>
async function settle(win: BrowserWindow): Promise<void> {
  await pjs(win, `window.OpenBlotViewer.ready.then(() => window.OpenBlotViewer.idle())`)
  await sleep(50)
  await pjs(win, `window.OpenBlotViewer.idle()`)
}
interface Header { state: string; headline: string; signer: string; rows: Array<{ path: string; status: string; text: string }> }
const header = (win: BrowserWindow): Promise<Header> =>
  pjs<Header>(win, `(() => ({ state: document.getElementById('signature').getAttribute('data-state'), headline: document.getElementById('sig-headline').textContent,
  signer: document.getElementById('sig-line').hidden ? '' : document.getElementById('sig-line').textContent,
  rows: [...document.querySelectorAll('#file-rows tr')].map((tr) => ({ path: tr.getAttribute('data-path'), status: tr.getAttribute('data-status'), text: tr.querySelector('.status').textContent })) }))()`)
async function tab(win: BrowserWindow, panelId: string, name: string): Promise<string> {
  await pjs(win, `window.OpenBlotViewer.selectPanel(${JSON.stringify(panelId)}).then(() => window.OpenBlotViewer.showTab(${JSON.stringify(name)}))`)
  await settle(win)
  return pjs<string>(win, `document.getElementById('pane-${name}').innerText`)
}
async function loadIntoPage(win: BrowserWindow, file: string): Promise<void> {
  const b64 = fs.readFileSync(file).toString('base64')
  await pjs(win, `(async () => { const s = atob(${JSON.stringify(b64)}); const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i)
    await window.OpenBlotViewer.loadFile(new File([b], ${JSON.stringify(path.basename(file))}, { type: 'application/zip' })) })()`)
  await settle(win)
}
// P299's viewer checks, on a package from the real writer and signer
async function viewerChecks(label: string, file: string, json: OpenBlotJson, expectSigned: boolean): Promise<void> {
  const win = await openPage(file)
  try {
    await settle(win)
    const h = await header(win)
    check(expectSigned ? h.state === 'ok' && h.headline === 'Signed, unchanged since signing' : h.headline === 'Not signed', `${label}: banner "${h.headline}"`)
    if (expectSigned) check(h.signer.startsWith('Signed by Ann Example (ORCID 0000-0002-1825-0097, stated, not checked) with key SHA256:'), `${label}: the signer line (${h.signer.slice(0, 80)}…)`)
    for (const p of json.panels) {
      const reb = await tab(win, p.panelId, 'rebuild')
      const nums = /Mean difference [^\n]+/.exec(reb)?.[0] ?? ''
      check(reb.includes('Rebuilt from the raw data: matches the published panel'), `${label}: panel ${p.label} Rebuild matches (${nums})`)
      if (p.quantification) {
        await tab(win, p.panelId, 'measurements')
        const rows = await pjs<string[]>(win, `[...document.querySelectorAll('#pane-measurements table.measure:not(.results) tbody tr .m-status')].map((td) => td.textContent)`)
        check(rows.length > 0 && rows.every((r) => r === 'Matches'), `${label}: panel ${p.label} Measurements ${rows.join(', ')}`)
      }
    }
    const a = json.panels.find((p) => p.protein === 'GAPDH')
    const b = json.panels.find((p) => p.protein === 'Actin')
    if (a) check(/pixels clipped at the detector\./.test(await tab(win, a.panelId, 'record')), `${label}: Record of ${a.label} has the detector clipping line`)
    if (b) check(/Copy of "/.test(await tab(win, b.panelId, 'record')), `${label}: Record of ${b.label} has the duplicate line`)
  } finally {
    win.destroy()
  }
}

// ---------------------------------------------------------------- the offline verifier page (P299)
const VERIFIER = path.resolve('src/main/passport/BlotStudio passport verifier.html')
interface VerifierResult { overall: { state: string; text: string }; rows: Array<{ key: string; result: string }> }
async function verifierOn(zipPath: string): Promise<VerifierResult> {
  const win = await openPage(VERIFIER)
  try {
    const wc = win.webContents
    await pjs(win, `document.body.setAttribute('data-state', 'idle')`)
    const doc = (await wc.debugger.sendCommand('DOM.getDocument', { depth: 0 })) as { root: { nodeId: number } }
    const q = (await wc.debugger.sendCommand('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#files' })) as { nodeId: number }
    await wc.debugger.sendCommand('DOM.setFileInputFiles', { nodeId: q.nodeId, files: [zipPath] })
    const t0 = Date.now()
    while (Date.now() - t0 < 60000 && (await pjs<string>(win, `document.body.getAttribute('data-state')`)) !== 'done') await sleep(100)
    log.push(`  info the verifier page took ${Date.now() - t0} ms (${await pjs<string>(win, `document.body.getAttribute('data-state')`)})`)
    const read = pjs<VerifierResult>(win, `(() => ({ overall: { state: document.getElementById('overall').getAttribute('data-state'), text: document.getElementById('overall').textContent },
      rows: [...document.querySelectorAll('section.result[data-kind=openblot] tr[data-key]')].map((tr) => ({ key: tr.getAttribute('data-key'), result: tr.querySelector('.status').textContent })) }))()`)
    const timeout = new Promise<VerifierResult>((resolve) => setTimeout(() => resolve({ overall: { state: 'timeout', text: 'the page did not answer' }, rows: [] }), 15000))
    const r = await Promise.race([read, timeout])
    log.push(`  info verifier read: ${r.overall.text}`)
    return r
  } finally {
    log.push('  info closing the verifier window')
    win.destroy()
  }
}

// ---------------------------------------------------------------- the app
async function waitUntil(test: () => boolean, ms: number): Promise<boolean> {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    if (test()) return true
    await sleep(250)
  }
  return test()
}
interface DialogState { open: boolean; title: string; creators: string; description: string; licence: string; keywords: string; signChecked: boolean; signDisabled: boolean; hint: string; primaries: number }
const DIALOG_STATE = `(() => { const d = document.querySelector('[data-deposit-dialog]'); if (!d) return { open: false }; const f = (k) => d.querySelector('[data-deposit-field="' + k + '"]')
  return { open: true, title: f('title').value, creators: f('creators').value, description: f('description').value, licence: f('licence').value, keywords: f('keywords').value, signChecked: f('sign').checked, signDisabled: f('sign').disabled,
    hint: (d.querySelector('[data-deposit-sign-hint]') || {}).textContent || '', primaries: d.querySelectorAll('.bs-btn--primary').length } })()`
async function openDeposit(a: RealApp): Promise<DialogState> {
  await runFinishEntry(a, 'exportOpenBlot')
  await a.waitFor(`!!document.querySelector('[data-deposit-dialog]')`, 20000)
  return a.js<DialogState>(DIALOG_STATE)
}
async function exportDeposit(a: RealApp, target: string): Promise<boolean> {
  saveAnswer = target
  await a.js(`document.querySelector('[data-deposit-export]').click()`)
  const ok = await waitUntil(() => fs.existsSync(target), 120000)
  await a.waitFor(`!document.querySelector('[data-deposit-dialog]')`, 20000)
  return ok
}
async function verifyInApp(a: RealApp, file: string): Promise<{ status: string; text: string; rows: Array<{ title: string; status: string }>; summary: string }> {
  openAnswer = file
  await a.clickEl(`b => (b.title || '') === 'Settings'`)
  await showSettingsPage(a, 'Save')
  await a.clickEl(`b => (b.textContent || '').trim() === 'Verify passport'`)
  await a.waitFor(`!!document.querySelector('.bs-verify .bs-verify-signature') || !!document.querySelector('.bs-verify [role="alert"]')`, 30000)
  const r = await a.js<{ status: string; text: string; rows: Array<{ title: string; status: string }>; summary: string }>(`(() => { const s = document.querySelector('.bs-verify .bs-verify-signature'); return { status: s ? s.getAttribute('data-signature-status') : '', text: s ? s.querySelector('.bs-verify-signature-text').textContent : '',
    rows: [...document.querySelectorAll('.bs-verify .bs-verify-row')].map((li) => ({ title: li.querySelector('.bs-verify-row-title').textContent, status: li.querySelector('.bs-verify-row-status').textContent })), summary: (document.querySelector('.bs-verify-summary') || {}).textContent || '' } })()`)
  await a.clickEl(`b => (b.textContent || '').trim() === 'Close'`, '.bs-verify button')
  await a.sleep(400)
  await a.clickEl(`b => (b.textContent || '').trim() === 'Close'`)
  await a.sleep(400)
  return r
}

function schemaChecks(files: Map<string, Buffer>, json: OpenBlotJson): void {
  const ajv = new Ajv({ allErrors: true })
  const schemaOf = (n: string): Json => JSON.parse(fs.readFileSync(path.resolve('schemas', n), 'utf8')) as Json
  const docs: Array<[string, unknown[]]> = [
    ['openblot.schema.json', [json]],
    ['openblot-recipe.schema.json', json.panels.map((p) => JSON.parse(files.get(p.recipe)!.toString('utf8')))],
    ['openblot-quantification.schema.json', json.panels.filter((p) => p.quantification).map((p) => JSON.parse(files.get(p.quantification!)!.toString('utf8')))],
    ['openblot-signature.schema.json', files.has('signature/signature.json') ? [JSON.parse(files.get('signature/signature.json')!.toString('utf8'))] : []],
    ['passport.schema.json', [JSON.parse(files.get('figure/passport.json')!.toString('utf8'))]]
  ]
  for (const [name, list] of docs) {
    const v = ajv.compile(schemaOf(name))
    for (const doc of list) {
      const ok = v(doc) as boolean
      check(ok, `${name}: valid`, (v.errors ?? []).slice(0, 3).map((e) => `${(e as { dataPath?: string }).dataPath} ${e.message}`).join('; '))
    }
  }
  for (const n of ['ro-crate-metadata.json', '.zenodo.json']) {
    let ok = true
    try {
      JSON.parse(files.get(n)!.toString('utf8'))
    } catch {
      ok = false
    }
    check(ok, `${n}: parses`)
  }
}

async function run(): Promise<void> {
  const lib = await buildE2eLibrary(root, [{ dir: userData, theme: 'lightModern' }])
  const out = path.join(root, 'out')
  fs.mkdirSync(out, { recursive: true })
  session.fromPartition(PARTITION).webRequest.onBeforeRequest((details, cb) => {
    if (/^(file|devtools|data|blob):/i.test(details.url)) return cb({})
    blocked.push(details.url)
    cb({ cancel: true })
  })
  const a = await launchRealApp(root)
  check(await openE2eFigure(a), `the figure "${E2E_FIGURE}" is open in My Figures`)

  // ---- 1. no key
  log.push('1. no signing key: the dialog and an unsigned package')
  check(await openFinishMenu(a), 'the Finish menu opens')
  const menu = await a.js<string[]>(`[...document.querySelectorAll('.bs-figure-grid-export-menu [data-finish-entry]')].map((b) => b.getAttribute('data-finish-entry') + '=' + b.textContent.trim())`)
  const at = menu.findIndex((m) => m.startsWith('savePassport='))
  check(at >= 0 && menu[at + 1] === 'exportOpenBlot=Export Open Blot package' && menu[at + 2] === 'exportInteractive=Export interactive figure (HTML)', `Finish menu: the two entries right after Get Figure Passport (${menu.join(' | ')})`)
  await a.sleep(400)
  const d1 = await openDeposit(a)
  check(d1.open, 'Export Open Blot package opens `Export for a data repository`')
  check(d1.title === E2E_FIGURE && d1.licence === 'CC BY 4.0' && d1.description.length > 20, `defaults: Title "${d1.title}", Licence ${d1.licence}, Description = the legend (${d1.description.slice(0, 60)}…)`)
  check(d1.keywords === 'GAPDH, Actin, anti-GAPDH, anti-Actin', `Keywords: proteins then antibodies, de-duplicated ("${d1.keywords}")`)
  check(d1.signDisabled && !d1.signChecked && d1.hint === 'Create a signing key in Settings > Signing to sign', `Sign this package disabled with "${d1.hint}"`)
  check(d1.primaries === 1, `one primary button (${d1.primaries})`)
  await a.js(setFieldJs('creators', 'Bea Tester; 0000-0001-5109-3700'))
  await a.js(setFieldJs('licence', 'CC0 1.0'))
  await a.sleep(200)
  const unsignedZip = path.join(out, 'unsigned', `${E2E_FIGURE}.openblot.zip`)
  fs.mkdirSync(path.dirname(unsignedZip), { recursive: true })
  check(await exportDeposit(a, unsignedZip), 'Export writes the unsigned zip')
  const uFiles = await unzip(unsignedZip)
  const uJson = JSON.parse(uFiles.get('openblot.json')!.toString('utf8')) as OpenBlotJson
  check(!uFiles.has('signature/signature.json') && uFiles.has('viewer.html') && fs.existsSync(`${unsignedZip}.sha256.txt`), 'unsigned: no signature/, viewer.html and the .sha256.txt are there')
  const uZen = JSON.parse(uFiles.get('.zenodo.json')!.toString('utf8')) as Json
  check(uZen['license'] === 'cc0-1.0' && JSON.stringify(uZen['creators']) === JSON.stringify([{ name: 'Bea Tester', orcid: '0000-0001-5109-3700' }]), `the dialog's fields reach .zenodo.json (${JSON.stringify(uZen['creators'])}, ${String(uZen['license'])})`)
  const uv = await verifyOpenBlotZip(unsignedZip)
  check(uv.ok && uv.result.signature?.text === 'Not signed' && uv.result.files.every((r) => r.statusText === 'Unchanged'), `in-app check of the unsigned zip: ${uv.ok ? `${uv.result.signature?.text}, ${uv.result.summary}` : uv.reason}`)
  schemaChecks(uFiles, uJson)

  // ---- 2. a key, then the signed package
  log.push('2. a signing key: the remembered fields and a signed package')
  const created = await a.js<{ ok: boolean }>(`window.api.signing.create('Ann Example', '0000-0002-1825-0097')`)
  check(created.ok, 'a signing key is made (Ann Example)')
  const d2 = await openDeposit(a)
  check(d2.signChecked && !d2.signDisabled && d2.hint === '', 'Sign this package: checked and enabled')
  check(d2.creators === 'Ann Example; 0000-0002-1825-0097\nBea Tester; 0000-0001-5109-3700', `Creators: the signer first, then the remembered list ("${d2.creators.replace(/\n/g, ' / ')}")`)
  check(d2.licence === 'CC0 1.0', `Licence remembered (${d2.licence})`)
  const settings = JSON.parse(fs.readFileSync(path.join(userData, 'settings.json'), 'utf8')) as Json
  check(settings['depositCreators'] === 'Bea Tester; 0000-0001-5109-3700' && settings['depositLicence'] === 'CC0 1.0', `app settings depositCreators / depositLicence (${JSON.stringify([settings['depositCreators'], settings['depositLicence']])})`)
  await a.js(setFieldJs('creators', 'Ann Example; 0000-0002-1825-0097\nBea Tester'))
  await a.js(setFieldJs('licence', 'CC BY 4.0'))
  await a.sleep(200)
  const zipPath = path.join(out, `${E2E_FIGURE}.openblot.zip`)
  const t0 = Date.now()
  check(await exportDeposit(a, zipPath), 'Export writes the signed zip')
  log.push(`  info written in about ${Date.now() - t0} ms`)
  const files = await unzip(zipPath)
  const json = JSON.parse(files.get('openblot.json')!.toString('utf8')) as OpenBlotJson
  const env = JSON.parse(files.get('signature/signature.json')!.toString('utf8')) as SignatureEnvelope

  // ---- 3. the package
  log.push('3. the package')
  schemaChecks(files, json)
  const all = [...files.keys()].filter((f) => !f.endsWith('/')).sort()
  const listed = json.files.map((f) => f.path).sort()
  check(JSON.stringify(listed) === JSON.stringify(all.filter((f) => f !== 'openblot.json' && !f.startsWith('signature/'))), 'openblot.json `files` = every file except openblot.json and signature/*')
  const stated = (env.statement.files ?? []).map((f) => f.path).sort()
  check(JSON.stringify(stated) === JSON.stringify(all.filter((f) => !f.startsWith('signature/'))), `the signature's files = every file except signature/* (openblot.json included; ${stated.length} files)`)
  check(env.statement.subject.kind === 'openblot-package' && 'openblotJsonSha256' in env.statement.subject && env.statement.subject.openblotJsonSha256 === sha(files.get('openblot.json')!) && env.statement.packageId === json.packageId, 'the subject: openblot-package, the openblot.json hash, the packageId')
  const viewer = files.get('viewer.html')!
  const vEntry = json.files.find((f) => f.path === 'viewer.html')!
  const listedForm = viewerListedForm(new Uint8Array(viewer))
  check(vEntry.sha256 === sha(listedForm) && vEntry.sizeBytes === listedForm.length && Buffer.from(listedForm).toString('utf8') === buildViewerHtml(null, { appVersion: json.createdWith.version }), 'viewer.html is listed in its empty form (data block null) = the empty viewer of this version')
  check(viewer.toString('utf8').includes('"openblot.json"') && viewer.toString('utf8').includes('"signature/signature.json"'), 'the package viewer.html embeds openblot.json and the signature')
  const pa = json.panels.find((p) => p.protein === 'GAPDH')
  const pb = json.panels.find((p) => p.protein === 'Actin')
  check(!!pa && !!pa.detectorClipping && pa.detectorClipping.kind === 'plateau' && pa.detectorClipping.maxValue === PLATEAU && pa.detectorClipping.pixelsInCrop > 0, `panel ${pa?.label}: detectorClipping ${JSON.stringify(pa?.detectorClipping)}`)
  check(!!pb && !!pb.duplicateOf && pb.duplicateOf.imageId === lib.imageId && pb.duplicateOf.sameOriginal === true && !pa?.duplicateOf, `panel ${pb?.label}: duplicateOf ${JSON.stringify(pb?.duplicateOf)}`)
  check(!!pa?.quantification && !!pa.antibody && pa.mwMarkers.length === 2, `panel ${pa?.label}: quantification, antibody, ${pa?.mwMarkers.length} MW markers`)
  const iv = await verifyOpenBlotZip(zipPath)
  check(iv.ok && iv.result.signature?.status === 'valid' && iv.result.files.every((r) => r.statusText === 'Unchanged'), `in-app check: ${iv.ok ? `${iv.result.signature?.text}; ${iv.result.files.length} files ${iv.result.summary}` : iv.reason}`)

  // ---- 4. the viewer of this package
  log.push('4. the package viewer.html')
  const viewerFile = path.join(out, 'viewer.html')
  fs.writeFileSync(viewerFile, viewer)
  await viewerChecks('package viewer.html', viewerFile, json, true)
  const vw = await openPage(viewerFile)
  try {
    await settle(vw)
    await loadIntoPage(vw, zipPath)
    const h = await header(vw)
    check(h.headline === 'Signed, unchanged since signing' && h.rows.length === json.files.length && h.rows.every((r) => r.text === 'Unchanged'), `the zip dropped into its viewer: ${h.headline}; ${h.rows.filter((r) => r.text === 'Unchanged').length} of ${h.rows.length} Unchanged (viewer.html: ${h.rows.find((r) => r.path === 'viewer.html')?.text})`)
  } finally {
    vw.destroy()
  }

  // ---- 5. the offline verifier page
  log.push('5. the offline verifier page')
  const good = await verifierOn(zipPath)
  check(good.overall.state === 'ok' && good.overall.text.startsWith('Signed, unchanged since signing') && good.rows.length > 0 && good.rows.every((r) => r.result === 'Unchanged'), `verifier page: ${good.overall.text} (${good.rows.length} rows)`)

  // ---- 6. tampered
  log.push('6. one panel.png changed after signing')
  const tampered = path.join(out, `${E2E_FIGURE} changed.openblot.zip`)
  const changed = new Map(files)
  const target = pa!.panelImage
  const raw = await sharp(files.get(target)!).raw().toBuffer({ resolveWithObject: true })
  raw.data[0] = raw.data[0] ^ 0x40
  changed.set(target, await sharp(raw.data, { raw: { width: raw.info.width, height: raw.info.height, channels: raw.info.channels } }).png().toBuffer())
  await rezip(changed, tampered)
  const tv = await verifyOpenBlotZip(tampered)
  check(tv.ok && tv.result.signature?.text === 'Changed after signing: 1 file(s)' && tv.result.signature.changedFiles.join() === target, `in-app check (main): ${tv.ok ? tv.result.signature?.text : tv.reason}`)
  const appView = await verifyInApp(a, tampered)
  check(appView.status === 'changed' && appView.text === 'Changed after signing: 1 file(s)', `the app's Verify window: ${appView.text}`)
  check(appView.rows.some((r) => r.title === target && r.status === 'Changed'), `the Verify window's file row: ${target} Changed`)
  const appGood = await verifyInApp(a, zipPath)
  check(appGood.status === 'valid' && appGood.text === 'Signed, unchanged since signing' && appGood.summary === 'Everything matches', `the app's Verify window on the untouched zip: ${appGood.text}; ${appGood.summary}`)
  const bad = await verifierOn(tampered)
  check(bad.overall.text === 'Changed after signing: 1 file(s)' && bad.rows.some((r) => r.key === `openblot:${target}` && r.result === 'Changed'), `the verifier page: ${bad.overall.text}`)
  check(bad.overall.text === appView.text && (good.overall.text.startsWith(appGood.text)), 'the app and the offline verifier page give the same verdict on the same files')

  // ---- 7. the interactive figure
  log.push('7. Export interactive figure (HTML)')
  const htmlPath = path.join(out, `${E2E_FIGURE} - interactive.html`)
  saveAnswer = htmlPath
  await runFinishEntry(a, 'exportInteractive')
  check(await waitUntil(() => fs.existsSync(htmlPath), 120000), `one file: ${path.basename(htmlPath)}`)
  await a.sleep(500)
  check(fs.readdirSync(out).filter((n) => n.includes('interactive')).length === 1, 'nothing else is left beside it')
  await viewerChecks('interactive.html', htmlPath, json, true)

  const pkgSize = fs.statSync(zipPath).size
  const htmlSize = fs.statSync(htmlPath).size
  log.push(`  info sizes: package ${pkgSize} bytes (${(pkgSize / 1024).toFixed(0)} KB), unsigned package ${fs.statSync(unsignedZip).size} bytes, interactive ${htmlSize} bytes (${(htmlSize / 1024).toFixed(0)} KB)`)
  check(blocked.length === 0, `no network request from the pages (${blocked.length})`)
}

async function main(): Promise<void> {
  try {
    const problem = buildProblem()
    if (problem) check(false, `the real app can be started: ${problem}`)
    else await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(failures === 0 ? 'verify-openblot-end-to-end: all checks passed' : `verify-openblot-end-to-end: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
