// Wave 296 OB-S5 / OB-S6 (Prompt 298) - signed figure exports, on a SYNTHETIC library in a temp folder (never a user's), in two parts:
//   A. the export writer itself (writeFigureExport, no library needed with the passport off): no signer -> the file is byte-identical to what it wrote before signing
//      existed (the renderer's PNG with its 300 dpi chunk, the SVG text, the TIFF and no sidecar); a signer -> the PNG / SVG carry the signature, which strips back
//      to exactly those bytes; a TIFF gets `<file>.signature.json`, which checks;
//   B. the REAL built app: with no key a `Save as` PNG has no signature; after a key is made (`Sign everything I export` on) a PNG and an SVG `Save as` carry one, the
//      library passport folder gets signature.json, and the in-app `Verify passport` window shows `Signed, unchanged since signing` with the signer line; a copy with
//      one changed byte shows `Changed after signing: 1 file(s)`; `Compare with a fingerprint you trust` answers `Same key`; with the switch off the next save is
//      unsigned again and its PNG chunks other than the passport equal the first unsigned save's.
// Needs `npm run build` first.   npm run verify -- --lane 298 --only signed-exports --timeout 300
import { app, dialog } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import type Database from 'better-sqlite3'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, drawnTextProblems, launchRealApp, prepareRealApp, type RealApp, showSettingsPage } from './helpers/realApp'
import { libraryPassportFolders } from './helpers/passportLibrary'
import { writeFigureExport } from '../src/main/passport/exportWithPassport'
import { signerFromKeyPair } from '../src/main/signing/keyStore'
import { checkPassportFolder, checkSidecar, checkSignedPng, checkSignedSvg } from '../src/main/signing/sign'
import { splitSignedPng, splitSignedSvg } from '../src/shared/openblot/signatureEmbed'
import { crc32, listPngChunks, setPngDensity } from '../src/shared/passport/embedCodecs'
import { figurePngToTiff } from '../src/main/export/figureTiff'
import type { PassportJson } from '../src/shared/passport/passportTypes'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-298-signed-'))
prepareRealApp(path.join(root, 'ud-normal'))

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string, detail = ''): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${!cond && detail ? `: ${detail}` : ''}`)
  if (!cond) failures++
}

const asked: string[] = []
let saveAnswer = ''
let openAnswer = ''
const d = dialog as unknown as Record<string, unknown>
d.showSaveDialog = async () => {
  asked.push('save')
  return { canceled: false, filePath: saveAnswer }
}
d.showOpenDialog = async () => {
  asked.push('open')
  return { canceled: false, filePaths: [openAnswer] }
}

function pngOf(w: number, h: number): Uint8Array {
  const chunk = (type: string, data: Buffer): Buffer => {
    const out = Buffer.alloc(12 + data.length)
    out.writeUInt32BE(data.length, 0)
    out.write(type, 4, 'ascii')
    data.copy(out, 8)
    out.writeUInt32BE(crc32(new Uint8Array(out.subarray(4, 8 + data.length))), 8 + data.length)
    return out
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const raw = Buffer.alloc((w * 3 + 1) * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w * 3; x++) raw[y * (w * 3 + 1) + 1 + x] = (x * 11 + y * 5) % 256
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]))
}

// ---------------------------------------------------------------- A. the writer
async function partA(): Promise<void> {
  log.push('A. writeFigureExport with and without a signer (passport off: no library is read)')
  const dir = path.join(root, 'A')
  fs.mkdirSync(dir)
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519')
  const signer = signerFromKeyPair(privateKey, publicKey, 'Ann Example')
  const png = pngOf(40, 20)
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="#123456"/></svg>'
  const base = { panelId: 'x', layout: null, failedCropCells: 0, sourceChangedSinceLock: false, background: 'white' as const, appVersion: '0.0.0', passportOn: false }
  const noDb = null as unknown as Database.Database
  const w = async (name: string, format: 'png' | 'svg' | 'tiff', data: Uint8Array | string, s: typeof signer | null | undefined): Promise<string> => {
    const filePath = path.join(dir, name)
    await writeFigureExport(noDb, dir, { ...base, filePath, format, data, ...(s === undefined ? {} : { signer: s }) })
    return filePath
  }
  const before = setPngDensity(png) // what the writer always wrote for a PNG with the passport off
  const p0 = await w('plain.png', 'png', png, undefined)
  const p1 = await w('null.png', 'png', png, null)
  check(fs.readFileSync(p0).equals(Buffer.from(before)) && fs.readFileSync(p1).equals(Buffer.from(before)), 'PNG, no signer (absent or null): byte-identical to the unsigned writer')
  const p2 = await w('signed.png', 'png', png, signer)
  const signedPng = new Uint8Array(fs.readFileSync(p2))
  check(Buffer.from(splitSignedPng(signedPng).unsigned).equals(Buffer.from(before)) && checkSignedPng(signedPng).status === 'valid', 'PNG with a signer: strips back to exactly those bytes; Signed, unchanged since signing')
  const s0 = await w('plain.svg', 'svg', svg, null)
  const s1 = await w('signed.svg', 'svg', svg, signer)
  const signedSvg = fs.readFileSync(s1, 'utf8')
  check(fs.readFileSync(s0, 'utf8') === svg && splitSignedSvg(signedSvg).unsigned === svg && checkSignedSvg(signedSvg).status === 'valid', 'SVG: unsigned text unchanged; signed strips back exactly and checks')
  const tiffBefore = Buffer.from(await figurePngToTiff(png))
  const t0 = await w('plain.tif', 'tiff', png, null)
  const t1 = await w('signed.tif', 'tiff', png, signer)
  check(fs.readFileSync(t0).equals(tiffBefore) && !fs.existsSync(`${t0}.signature.json`), 'TIFF, no signer: the same bytes as before and no sidecar')
  check(fs.readFileSync(t1).equals(tiffBefore) && fs.existsSync(`${t1}.signature.json`) && checkSidecar(new Uint8Array(fs.readFileSync(t1)), fs.readFileSync(`${t1}.signature.json`, 'utf8')).status === 'valid', 'TIFF with a signer: the file untouched, `signed.tif.signature.json` beside it, which checks')
}

// ---------------------------------------------------------------- B. the real app
async function openMenu(a: RealApp): Promise<boolean> {
  for (let i = 0; i < 3; i++) {
    if (await a.js<boolean>(`Boolean(document.querySelector('.bs-figure-grid-export-menu'))`)) return true
    await a.clickEl(`b => (b.textContent || '').trim() === '▾'`, '.bs-figure-grid-finish-wrap button')
  }
  return a.js<boolean>(`Boolean(document.querySelector('.bs-figure-grid-export-menu'))`)
}
async function waitUntil(test: () => boolean, ms: number): Promise<boolean> {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    if (test()) return true
    await new Promise((r) => setTimeout(r, 250))
  }
  return test()
}
async function saveAs(a: RealApp, file: string, format: 'png' | 'svg'): Promise<boolean> {
  saveAnswer = file
  if (!(await openMenu(a))) return false
  await a.clickEl(`b => b.getAttribute('data-format') === ${JSON.stringify(format)}`, '.bs-figure-grid-export-menu button')
  await a.clickEl(`b => (b.textContent || '').trim().startsWith('Save as')`, '.bs-figure-grid-export-menu button')
  const ok = await waitUntil(() => fs.existsSync(file), 60000)
  await a.sleep(1500) // the library passport is finished after the file
  return ok
}
async function verifyInApp(a: RealApp, file: string): Promise<{ status: string; text: string; signer: string }> {
  openAnswer = file
  await a.clickEl(`b => (b.title || '') === 'Settings'`)
  await showSettingsPage(a, 'Save')
  await a.clickEl(`b => (b.textContent || '').trim() === 'Verify passport'`)
  await a.waitFor(`!!document.querySelector('.bs-verify .bs-verify-signature') || !!document.querySelector('.bs-verify [role="alert"]')`, 30000)
  return a.js(`(() => { const s = document.querySelector('.bs-verify .bs-verify-signature'); return { status: s ? s.getAttribute('data-signature-status') : '', text: s ? s.querySelector('.bs-verify-signature-text').textContent : '', signer: s && s.querySelector('.bs-verify-signature-signer') ? s.querySelector('.bs-verify-signature-signer').textContent : '' } })()`)
}
async function closeVerify(a: RealApp): Promise<void> {
  await a.clickEl(`b => (b.textContent || '').trim() === 'Close'`, '.bs-verify button')
  await a.sleep(400)
  await a.clickEl(`b => (b.textContent || '').trim() === 'Close'`)
  await a.sleep(400)
}
const chunksBut = (png: Uint8Array, skipKeywords: string[]): Buffer[] =>
  listPngChunks(png)
    .filter((c) => !(c.type === 'iTXt' && skipKeywords.some((k) => Buffer.from(png.subarray(c.offset + 8, c.offset + 8 + k.length)).toString('latin1') === k)))
    .map((c) => Buffer.from(png.subarray(c.offset, c.offset + 12 + c.length)))

async function partB(): Promise<void> {
  log.push('B. the real app')
  const fixture = await buildFixture(root)
  const lib = fixture.library
  const a = await launchRealApp(root)
  await a.clickEl(`b => (b.textContent || '').trim() === 'My Figures'`)
  await a.sleep(700)
  await a.js(`(() => { const rows = [...document.querySelectorAll('.bs-tree-cell--name')].filter((e) => (e.textContent || '').trim().startsWith('Figure 3')); rows[0].click() })()`)
  await a.sleep(2500)
  const desk = path.join(root, 'Desktop')
  fs.mkdirSync(desk)
  const newestFolder = (): string => {
    const all = libraryPassportFolders(lib).map((f) => ({ f, at: Date.parse((JSON.parse(fs.readFileSync(path.join(lib, 'passports', f, 'passport.json'), 'utf8')) as PassportJson).exportedAt) }))
    return path.join(lib, 'passports', all.sort((x, y) => y.at - x.at)[0].f)
  }

  const off1 = path.join(desk, 'unsigned 1.png')
  check(await saveAs(a, off1, 'png'), 'no key: Save as PNG')
  const off1Bytes = new Uint8Array(fs.readFileSync(off1))
  check(splitSignedPng(off1Bytes).text === null && !fs.existsSync(path.join(newestFolder(), 'signature.json')), 'no key: no signature in the PNG, no signature.json in the library passport')

  const created = await a.js<{ ok: boolean; status?: { key: { fingerprint: string } | null; signExports: boolean } }>(`window.api.signing.create('Ann Example', '0000-0002-1825-0097')`)
  const fp = created.status?.key?.fingerprint ?? ''
  check(created.ok && created.status?.signExports === true && fp.startsWith('SHA256:'), `a key is made; Sign everything I export is on (${fp})`)

  const signedPath = path.join(desk, 'signed.png')
  check(await saveAs(a, signedPath, 'png'), 'with the key: Save as PNG')
  const signedBytes = new Uint8Array(fs.readFileSync(signedPath))
  const types = listPngChunks(signedBytes).map((c) => c.type)
  const pc = checkSignedPng(signedBytes)
  check(types.slice(-3).join() === 'iTXt,iTXt,IEND' && pc.status === 'valid' && pc.signer?.fingerprint === fp, `the PNG carries a signature before IEND that checks (${types.join(' ')})`)
  const folder = newestFolder()
  const fc = await checkPassportFolder(folder)
  check(fs.existsSync(path.join(folder, 'signature.json')) && fc.status === 'valid', `the library passport folder has signature.json, which checks (${fc.text})`)
  const passportId = (JSON.parse(fs.readFileSync(path.join(folder, 'passport.json'), 'utf8')) as PassportJson).passportId
  const subj = JSON.parse(splitSignedPng(signedBytes).text ?? '{}') as { statement?: { subject?: { passportId?: string } } }
  check(subj.statement?.subject?.passportId === passportId, 'the PNG signature names the passport id')

  const r1 = await verifyInApp(a, signedPath)
  check(r1.status === 'valid' && r1.text === 'Signed, unchanged since signing', `Verify passport: ${r1.text}`)
  check(r1.signer.startsWith('Signed by Ann Example (ORCID 0000-0002-1825-0097, stated, not checked) with key ' + fp + ' on ') && r1.signer.endsWith("(the signer's clock)"), `the signer line (${r1.signer})`)
  await a.js(`(() => { const i = document.querySelector('#bs-verify-trusted-fingerprint'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, ${JSON.stringify(fp.toLowerCase())}); i.dispatchEvent(new Event('input', { bubbles: true })) })()`)
  await a.sleep(300)
  check((await a.js<string>(`(document.querySelector('[data-fingerprint-answer]') || {}).textContent || ''`)) === 'Same key', 'Compare with a fingerprint you trust: Same key')
  const vp = await drawnTextProblems(a, '.bs-verify-signature')
  check(vp.length === 0, 'the signature block: text 12 px or larger, 4.5:1, nothing cut off', vp.join('; '))
  await a.shot(path.join(process.env['BS298_SHOTS'] ?? path.resolve('qa-shots/298'), 'verify-signed.png'), await a.js(`(() => { const b = document.querySelector('.bs-verify').getBoundingClientRect(); return { x: Math.floor(b.left), y: Math.floor(b.top), width: Math.ceil(b.width), height: Math.ceil(b.height) } })()`))
  await closeVerify(a)

  const tampered = path.join(desk, 'tampered.png')
  const t = new Uint8Array(signedBytes)
  const idat = listPngChunks(t).find((c) => c.type === 'IDAT')
  if (idat) t[idat.offset + 8 + Math.floor(idat.length / 2)] ^= 1
  fs.writeFileSync(tampered, t)
  const r2 = await verifyInApp(a, tampered)
  check(r2.status === 'changed' && r2.text === 'Changed after signing: 1 file(s)', `a copy with one changed byte: ${r2.text}`)
  await closeVerify(a)

  const svgPath = path.join(desk, 'signed.svg')
  check(await saveAs(a, svgPath, 'svg'), 'with the key: Save as SVG')
  const svgText = fs.readFileSync(svgPath, 'utf8')
  check(checkSignedSvg(svgText).status === 'valid' && svgText.indexOf('<metadata id="openblot-signature">') > svgText.indexOf('<metadata id="blotstudio-passport">'), 'the SVG carries its signature after the passport metadata, which checks')
  const r3 = await verifyInApp(a, svgPath)
  check(r3.status === 'valid', `Verify passport of the SVG: ${r3.text}`)
  await closeVerify(a)
  const r4 = await verifyInApp(a, path.join(newestFolder(), 'passport.json'))
  check(r4.status === 'valid', `Verify passport of the library passport.json: ${r4.text}`)
  await closeVerify(a)

  const off = await a.js<{ signExports: boolean }>(`window.api.signing.setSignExports(false)`)
  check(off.signExports === false, 'the switch off')
  const off2 = path.join(desk, 'unsigned 2.png')
  check(await saveAs(a, off2, 'png'), 'switch off: Save as PNG')
  const off2Bytes = new Uint8Array(fs.readFileSync(off2))
  check(splitSignedPng(off2Bytes).text === null && !fs.existsSync(path.join(newestFolder(), 'signature.json')), 'switch off: unsigned again, no signature.json')
  const a1 = chunksBut(off1Bytes, ['BlotStudio-Passport'])
  const a2 = chunksBut(off2Bytes, ['BlotStudio-Passport'])
  const a3 = chunksBut(signedBytes, ['BlotStudio-Passport', 'OpenBlot-Signature'])
  check(a1.length === a2.length && a1.every((c, i) => c.equals(a2[i])) && a1.length === a3.length && a1.every((c, i) => c.equals(a3[i])), 'apart from the passport (new id and time each save) the unsigned saves and the signed one have the same chunks, byte for byte')
  check(asked.every((x) => x === 'save' || x === 'open'), `only save / open dialogs (${asked.join(', ')})`)
}

async function main(): Promise<void> {
  try {
    const problem = buildProblem()
    if (problem) check(false, `the real app can be started: ${problem}`)
    else {
      await partA()
      await partB()
    }
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-signed-exports: all checks passed' : `verify-signed-exports: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
