// Prompt 243 (spec Rev 312 IR-11) - the offline verifier page `BlotStudio passport verifier.html`, opened from file:// in a hidden Electron window whose every non-file request is
// blocked (an attempted one fails the test), fed through its own file inputs (CDP DOM.setFileInputFiles), on a SYNTHETIC library in a temp folder (never a user's):
//   1. the page file: one file, no http(s) URL in a src / href / fetch / import / url(), no external script or style, under 300 KB, the fixed paragraph, the drop area text.
//   2. a review package made by createReviewPackage: every row `Matches`, the overall line green `All N files match the package's manifest.`, the package SHA-256 with the IR-1 line;
//      one byte flipped in one file: that file `Differs` and the overall line red; an extra unlisted file: `Differs`; each compared with the app's own package check
//      (unpackReviewPackage `altered`) and each figure passport with the app's Verify (verifyPassport of `standard/<figure>.png` in the unpacked copy), row by row.
//   3. an exported PNG with its embedded passport plus its source files; an SVG; a TIFF; a `Get Figure Passport` folder (folder input); a library passport folder plus the library's
//      originals; per-file results compared with the app's Verify of the same passport. The facts block shows the 8-bit / lossy lines the app's sourceKind.ts gives.
//   4. a broken passport.json: one plain sentence, no stack trace; a passport with passportVersion 2: the newer-version line and the hashes still checked.
//   npm run verify -- --lane 243 --only passport-verifier-page --timeout 300
import { app, BrowserWindow, session } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import yauzl from 'yauzl'
import { ZipFile } from 'yazl'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createBlankPanel } from '../src/main/db/figurePanelRepository'
import { getImage } from '../src/main/db/imageRepository'
import { sha256Stream } from '../src/main/import/hash'
import { channelKeyHash, writeChannelIndex } from '../src/main/import/formats/channelIndex'
import { renameStoredToKey } from './helpers/channelKeyName'
import { resolveOriginalPath } from '../src/main/storage/originalFiles'
import { writeFigureExport, writePassportOnly } from '../src/main/passport/exportWithPassport'
import { verifyPassport } from '../src/main/passport/verifyPassport'
import { createReviewPackage } from '../src/main/reviewPackage/createPackage'
import { unpackReviewPackage } from '../src/main/reviewPackage/openPackage'
import { lossySourceText, saturationCannotText } from '../src/shared/sourceKind'
import type { PassportJson } from '../src/shared/passport/passportTypes'
import type { VerifyRow } from '../src/shared/passport/verifyTypes'
import { addCrop, importOne, layoutOf, listFiles, makeTiff16, whitePng } from './helpers/passportLibrary'

const PAGE = path.resolve('src/main/passport/BlotStudio passport verifier.html')
const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

interface PageRow {
  key: string
  status: string
  name: string
  detail: string
  group: string
}
interface PageSection {
  kind: string
  title: string
  lines: string[]
  facts: string
  rows: PageRow[]
}
interface PageResult {
  overall: { state: string; text: string; hidden: boolean }
  sections: PageSection[]
}

const READ = `(() => {
  const o = document.getElementById('overall')
  const sections = [...document.querySelectorAll('section.result')].map((s) => ({
    kind: s.getAttribute('data-kind'), title: s.querySelector('h2').textContent,
    lines: [...s.querySelectorAll('p.line')].map((p) => p.textContent), facts: [...s.querySelectorAll('ul.facts')].map((u) => u.textContent).join(' | '),
    rows: [...s.querySelectorAll('tr[data-key]')].map((tr) => ({ key: tr.getAttribute('data-key'), status: tr.getAttribute('data-status'), name: tr.querySelector('.name').textContent,
      detail: tr.querySelector('.detail').textContent, group: tr.closest('table').getAttribute('data-group') || '' }))
  }))
  return { overall: { state: o.getAttribute('data-state'), text: o.textContent, hidden: o.hidden }, sections }
})()`

// ---------------------------------------------------------------- the page driver
async function feed(win: BrowserWindow, inputId: 'files' | 'folder', paths: string[]): Promise<PageResult> {
  const wc = win.webContents
  await wc.executeJavaScript(`document.body.setAttribute('data-state', 'idle')`)
  const doc = (await wc.debugger.sendCommand('DOM.getDocument', { depth: 0 })) as { root: { nodeId: number } }
  const q = (await wc.debugger.sendCommand('DOM.querySelector', { nodeId: doc.root.nodeId, selector: `#${inputId}` })) as { nodeId: number }
  await wc.debugger.sendCommand('DOM.setFileInputFiles', { nodeId: q.nodeId, files: paths })
  const t0 = Date.now()
  while (Date.now() - t0 < 60000) {
    if ((await wc.executeJavaScript(`document.body.getAttribute('data-state')`)) === 'done') break
    await sleep(100)
  }
  return (await wc.executeJavaScript(READ)) as PageResult
}

// app status -> page status (info rows are notes in the page; `not-checkable` is `Not checkable here`)
const APP_TO_PAGE: Record<string, string> = { matches: 'matches', differs: 'differs', missing: 'missing', 'not-checkable': 'not-checkable' }
function compareRows(label: string, appRows: VerifyRow[], pageRows: PageRow[]): void {
  const compared: string[] = []
  const mismatched: string[] = []
  for (const a of appRows) {
    const want = APP_TO_PAGE[a.status]
    if (!want) continue
    const p = pageRows.find((r) => r.key === a.key)
    compared.push(a.key)
    if (!p || p.status !== want) mismatched.push(`${a.key}: app ${a.status}, page ${p ? p.status : 'no row'}`)
  }
  check(compared.length > 0 && mismatched.length === 0, `${label}: the page's per-file results equal the app's Verify (${compared.length} rows${mismatched.length ? `; ${mismatched.join('; ')}` : ''})`)
}

function unzip(zipPath: string, dest: string): Promise<void> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(err)
      zip.on('entry', (entry: yauzl.Entry) => {
        if (/\/$/.test(entry.fileName)) return zip.readEntry()
        const out = path.join(dest, ...entry.fileName.split('/'))
        fs.mkdirSync(path.dirname(out), { recursive: true })
        zip.openReadStream(entry, (e2, stream) => {
          if (e2 || !stream) return reject(e2)
          stream.pipe(fs.createWriteStream(out)).on('close', () => zip.readEntry())
        })
      })
      zip.on('end', () => resolve())
      zip.on('error', reject)
      zip.readEntry()
    })
  })
}
function zipFolder(dir: string, target: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const zip = new ZipFile()
    const out = fs.createWriteStream(target)
    out.on('close', () => resolve())
    out.on('error', reject)
    zip.outputStream.pipe(out)
    for (const rel of listFiles(dir)) zip.addFile(path.join(dir, ...rel.split('/')), rel, { compress: !/\.png$/i.test(rel) })
    zip.end()
  })
}
// The data offset of a stored zip entry (local header 30 bytes + name + extra), from the central directory yauzl reads.
function storedEntryOffset(zipPath: string, name: string): Promise<{ at: number; size: number }> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(err)
      zip.on('entry', (entry: yauzl.Entry) => {
        if (entry.fileName !== name) return zip.readEntry()
        const fd = fs.openSync(zipPath, 'r')
        const lh = Buffer.alloc(30)
        fs.readSync(fd, lh, 0, 30, entry.relativeOffsetOfLocalHeader)
        fs.closeSync(fd)
        zip.close()
        resolve({ at: entry.relativeOffsetOfLocalHeader + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28), size: entry.compressedSize })
      })
      zip.on('end', () => reject(new Error(`${name} not in the zip`)))
      zip.readEntry()
    })
  })
}

async function run(): Promise<void> {
  // ---------------------------------------------------------------- 1. the page file
  log.push('1. the page file')
  const html = fs.readFileSync(PAGE, 'utf8')
  const size = fs.statSync(PAGE).size
  check(size < 300 * 1024, `the page is under 300 KB (${Math.round(size / 1024)} KB)`)
  const urlUses = html.match(/(?:src|href|action)\s*=\s*["']?\s*https?:|fetch\s*\(\s*["'`]\s*https?:|url\(\s*["']?https?:|@import|import\s*\(\s*["'`]https?:/gi) ?? []
  check(urlUses.length === 0, `no http: / https: URL in a src, href, fetch, import or url() (${urlUses.join(', ') || 'none'})`)
  check(!/https?:\/\//i.test(html), 'no http:// or https:// text anywhere in the page')
  check(!/<script[^>]+src\s*=/i.test(html) && !/<link[^>]+href/i.test(html) && !/<img[^>]+src/i.test(html), 'no external script, style or image element')
  check(/connect-src 'none'/.test(html), "the page's own Content-Security-Policy forbids every connection")
  check(html.includes('<h1>BlotStudio passport verifier</h1>') && html.includes('Drop a review package, an exported figure, or a passport folder here') && html.includes('Choose files') && html.includes('Choose a folder'), 'the heading, the drop area sentence and the two buttons')
  const PROVES = "This page checks that files match the SHA-256 hashes written in the passport or package. It shows damage and simple changes. Unsigned files: someone who changes a file and rewrites its hashes would not be caught. Signed files: any change after signing shows, but a signature only tells you which key signed, not who owns it. Compare the package's SHA-256 with the identifier the journal's submission system shows. It cannot re-draw a figure from its sources: open the package in BlotStudio and use Re-draw and compare. The passport supports submission and peer review; after publication the deposited source data is the record."
  // Prompt 299 (OB-V4): the limit sentence now names unsigned and signed files
  check(html.includes(PROVES), 'the fixed paragraph on what the page proves, word for word')

  // ---------------------------------------------------------------- the library and the files the app writes
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-243-verifier-'))
  const root = path.join(base, 'lib')
  const src = path.join(base, 'src')
  const out = path.join(base, 'out')
  const chosen = path.join(base, 'chosen')
  const pkgOut = path.join(base, 'pkg')
  for (const d of [root, src, out, chosen, pkgOut]) fs.mkdirSync(d, { recursive: true })
  const db = openOrCreateProjectDatabase(root)
  const blocked: string[] = []
  let win: BrowserWindow | null = null
  try {
    const tif = path.join(src, 'blot A.tif')
    await makeTiff16(tif, 64, 48, (x, y) => 1000 + x * 300 + y * 40)
    const colour = path.join(src, 'colour.png')
    await sharp({ create: { width: 50, height: 40, channels: 3, background: { r: 30, g: 60, b: 90 } } }).png().toFile(colour)
    const jpg = path.join(src, 'photo.jpg')
    await sharp({ create: { width: 50, height: 40, channels: 3, background: { r: 200, g: 120, b: 30 } } }).jpeg().toFile(jpg)
    const svgFile = path.join(src, 'drawing.svg')
    fs.writeFileSync(svgFile, '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect x="5" y="5" width="30" height="20" fill="#336699"/></svg>')
    const chan = path.join(src, 'channel.png')
    await sharp({ create: { width: 30, height: 30, channels: 3, background: { r: 90, g: 90, b: 90 } } }).png().toFile(chan)
    const idA = await importOne(db, root, tif, 'image/tiff')
    const idC = await importOne(db, root, colour, 'image/png')
    const idJ = await importOne(db, root, jpg, 'image/jpeg')
    const idS = await importOne(db, root, svgFile, 'image/svg+xml')
    const idH = await importOne(db, root, chan, 'image/png')
    const storedH = await resolveOriginalPath(root, idH, getImage(db, idH)!.content_hash)
    writeChannelIndex(storedH, 1)
    const keyidH = channelKeyHash(await sha256Stream(storedH), 1)
    db.prepare('UPDATE images SET content_hash = ? WHERE id = ?').run(keyidH, idH)
    renameStoredToKey(storedH, idH, keyidH) // Prompt 273: the stored name carries the key's hash12, as a container import writes it (RN-1, Prompt 272)
    const fig = createBlankPanel(db, { parentId: null, title: 'Fig V', numLanes: 3, notes: '', tagNames: [] }).id
    addCrop(db, fig, 0, idA, { x: 16, y: 10, width: 20, height: 10, rotationDeg: 0 })
    addCrop(db, fig, 0, idC, { x: 5, y: 5, width: 20, height: 10, rotationDeg: 0 })
    addCrop(db, fig, 1, idJ, { x: 5, y: 5, width: 20, height: 10, rotationDeg: 0 })
    const fig2 = createBlankPanel(db, { parentId: null, title: 'Fig W', numLanes: 3, notes: '', tagNames: [] }).id
    addCrop(db, fig2, 0, idS, { x: 2, y: 2, width: 20, height: 10, rotationDeg: 0 })
    addCrop(db, fig2, 0, idH, { x: 2, y: 2, width: 20, height: 10, rotationDeg: 0 })
    const png = await whitePng()
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="20" viewBox="0 0 30 20"><rect width="10" height="10"/></svg>'
    const common = { panelId: fig, failedCropCells: 0, sourceChangedSinceLock: false, appVersion: '0.3.0' }
    const files: Record<string, string> = {}
    for (const [fmt, data, ext] of [['png', png, 'png'], ['svg', svg, 'svg'], ['tiff', png, 'tif']] as const) {
      const file = path.join(out, `plain ${fmt}.${ext}`)
      const o = await writeFigureExport(db, root, { ...common, format: fmt, data, filePath: file, background: 'white', layout: layoutOf(db, fig, fmt === 'svg' ? 1 : 3), passportOn: true })
      check(o.state === 'written', `${fmt}: plain export with its passport folder`)
      files[fmt] = file
    }
    const lib2 = await writeFigureExport(db, root, { ...common, panelId: fig2, format: 'png', data: png, filePath: path.join(out, 'two.png'), background: 'white', layout: layoutOf(db, fig2), passportOn: true, libraryPassport: true })
    const libFolder = lib2.state === 'written' ? lib2.folderPath : ''
    check(libFolder !== '' && fs.existsSync(path.join(libFolder, 'passport.json')), 'a library passport folder (passports/<figure>/)')
    const og = await writePassportOnly(db, root, { ...common, folder: chosen, layout: layoutOf(db, fig, 1) })
    const getFolder = og.state === 'written' ? og.folderPath : ''
    check(getFolder !== '' && fs.existsSync(path.join(getFolder, 'source')), 'a `Get Figure Passport` folder with its source/ copies')
    const pkg = path.join(pkgOut, 'Paper.blotreview')
    const figures = [fig, fig2].map((id) => ({ panelId: id, title: id === fig ? 'Fig V' : 'Fig W', png, svg, layout: layoutOf(db, id), failedCropCells: 0, sourceChangedSinceLock: false }))
    const made = await createReviewPackage(db, root, { filePath: pkg, albumId: null, figures, appVersion: '0.3.0', openReview: false })
    check(fs.existsSync(pkg) && made.figureCount === 2, 'a review package of two figures')

    // damaged copy: one byte flipped inside a stored original (the colour PNG); extra copy: one unlisted file added
    const unz = path.join(base, 'unz')
    await unzip(pkg, unz)
    const packedSources = listFiles(unz).filter((f) => /^standard\/[^/]+\/passport\.json$/.test(f)).flatMap((f) => (JSON.parse(fs.readFileSync(path.join(unz, f), 'utf8')) as PassportJson).sources)
    const colourEntry = packedSources.find((s) => s.originalFileName === 'colour.png')?.packagePath ?? ''
    check(/^library\/assets\/originals\/.+\.png$/.test(colourEntry), `the colour PNG original is stored in the package (${colourEntry})`)
    const damaged = path.join(pkgOut, 'Paper damaged.blotreview')
    fs.copyFileSync(pkg, damaged)
    const at = await storedEntryOffset(damaged, colourEntry)
    const bytes = fs.readFileSync(damaged)
    bytes[at.at + Math.floor(at.size / 2)] ^= 0xff
    fs.writeFileSync(damaged, bytes)
    const extraDir = path.join(base, 'extra')
    await unzip(pkg, extraDir)
    fs.writeFileSync(path.join(extraDir, 'standard', 'note from someone.txt'), 'added after the package was made\n')
    const extra = path.join(pkgOut, 'Paper extra.blotreview')
    await zipFolder(extraDir, extra)

    // the broken JSON and the newer passport
    const broken = path.join(base, 'broken')
    fs.mkdirSync(broken)
    fs.writeFileSync(path.join(broken, 'passport.json'), '{"passportVersion": 1, "passportId": "abc", "panels": [')
    const newer = path.join(base, 'newer', 'Fig V passport')
    fs.cpSync(getFolder, newer, { recursive: true })
    const nj = JSON.parse(fs.readFileSync(path.join(newer, 'passport.json'), 'utf8')) as Record<string, unknown>
    nj.passportVersion = 2
    fs.writeFileSync(path.join(newer, 'passport.json'), JSON.stringify(nj, null, 2))

    // ---------------------------------------------------------------- the page in a hidden window, every non-file request blocked
    const ses = session.fromPartition('bs-243-verifier')
    ses.webRequest.onBeforeRequest((details, cb) => {
      if (/^(file|devtools|data|blob):/i.test(details.url)) return cb({})
      blocked.push(details.url)
      cb({ cancel: true })
    })
    win = new BrowserWindow({ show: false, width: 1280, height: 800, webPreferences: { session: ses, sandbox: true, contextIsolation: true } })
    await win.loadFile(PAGE)
    win.webContents.debugger.attach('1.3')
    await win.webContents.debugger.sendCommand('DOM.enable')
    const caps = (await win.webContents.executeJavaScript(`({ subtle: !!(window.crypto && crypto.subtle), ds: typeof DecompressionStream, origin: location.protocol })`)) as { subtle: boolean; ds: string; origin: string }
    check(caps.subtle && caps.ds === 'function' && caps.origin === 'file:', `opened from file:// with crypto.subtle and DecompressionStream (${JSON.stringify(caps)})`)
    const empty = (await win.webContents.executeJavaScript(READ)) as PageResult
    check(empty.overall.hidden && empty.sections.length === 0, 'empty page: no result, no overall line')

    // ---------------------------------------------------------------- 2. packages
    log.push('2. review packages')
    const appPkg = await unpackReviewPackage(pkg, path.join(base, 'cache'))
    const good = await feed(win, 'files', [pkg])
    const sec = good.sections.find((s) => s.kind === 'package')
    const manifestRows = sec?.rows.filter((r) => r.group === 'manifest') ?? []
    check(manifestRows.length === appPkg.manifest.files.length && manifestRows.every((r) => r.status === 'matches'), `good package: every manifest file Matches (${manifestRows.length} of ${appPkg.manifest.files.length})`)
    check(appPkg.altered.length === 0, `the app's package check agrees: nothing altered (${appPkg.altered.length})`)
    check(good.overall.state === 'ok' && good.overall.text === `All ${appPkg.manifest.files.length} files match the package's manifest.`, `overall line green: "${good.overall.text}"`)
    check(!!sec && sec.lines.some((l) => l.includes(appPkg.sha256)) && sec.lines.some((l) => l === "Compare this with the identifier the journal's submission system shows for your upload."), "the package's own SHA-256 equals the app's, with the IR-1 line")
    const figureGroups = [...new Set(sec?.rows.filter((r) => r.group.startsWith('figure:')).map((r) => r.group) ?? [])]
    check(figureGroups.length === 2, `each figure's passport is checked (${figureGroups.join(', ')})`)
    for (const pngName of fs.readdirSync(path.join(appPkg.cacheDir, 'standard')).filter((n) => n.endsWith('.png'))) {
      const v = await verifyPassport(path.join(appPkg.cacheDir, 'standard', pngName), { db: null, projectRoot: null })
      if (!v.ok) {
        check(false, `the app verifies ${pngName} (${v.reason})`)
        continue
      }
      const rows = sec?.rows.filter((r) => r.group === `figure:${v.result.figureName}`) ?? []
      compareRows(`package ${pngName}`, v.result.files, rows)
      check(rows.some((r) => r.key.startsWith('pixels-') && r.status === 'not-checkable' && r.name.includes('crop pixels')), `${pngName}: crop pixel hashes are \`Not checkable here\``)
    }

    const dam = await feed(win, 'files', [damaged])
    const appDam = await unpackReviewPackage(damaged, path.join(base, 'cache-d'))
    const damRows = dam.sections.find((s) => s.kind === 'package')?.rows ?? []
    const pageBad = damRows.filter((r) => r.group === 'manifest' && r.status !== 'matches').map((r) => r.name)
    check(pageBad.length === 1 && pageBad[0] === colourEntry, `damaged package: only ${colourEntry.split('/').pop()} Differs in the manifest (${pageBad.join(', ')})`)
    check(JSON.stringify(appDam.altered) === JSON.stringify(pageBad), `the app's package check names the same file (${appDam.altered.join(', ')})`)
    check(dam.overall.state === 'bad' && dam.overall.text === `1 file does not match: ${colourEntry}`, `overall line red: "${dam.overall.text}"`)
    for (const pngName of fs.readdirSync(path.join(appDam.cacheDir, 'standard')).filter((n) => n.endsWith('.png'))) {
      const v = await verifyPassport(path.join(appDam.cacheDir, 'standard', pngName), { db: null, projectRoot: null })
      if (v.ok) compareRows(`damaged package ${pngName}`, v.result.files, damRows.filter((r) => r.group === `figure:${v.result.figureName}`))
    }
    check(damRows.some((r) => r.group.startsWith('figure:') && r.status === 'differs' && r.name.endsWith('colour.png')), 'the damaged original also Differs in its figure passport')
    check(!/\.\.\//.test(dam.overall.text), 'the overall line names the file once, by its path in the package')

    const ext = await feed(win, 'files', [extra])
    const appExt = await unpackReviewPackage(extra, path.join(base, 'cache-e'))
    const extBad = ext.sections.find((s) => s.kind === 'package')?.rows.filter((r) => r.group === 'manifest' && r.status !== 'matches') ?? []
    check(extBad.length === 1 && extBad[0].name === 'standard/note from someone.txt' && extBad[0].status === 'differs' && /not listed/.test(extBad[0].detail), `extra file: \`Differs\`, not listed in the manifest (${extBad.map((r) => `${r.name} ${r.status}`).join(', ')})`)
    check(appExt.altered.length === 1 && appExt.altered[0] === 'standard/note from someone.txt (not in the manifest)', `the app's package check agrees (${appExt.altered.join(', ')})`)
    check(ext.overall.state === 'bad', `overall red: "${ext.overall.text}"`)

    // ---------------------------------------------------------------- 3. exported figures and passport folders
    log.push('3. exported figures and passport folders')
    const plainFolder = path.join(out, 'plain png passport')
    const sourceCopies = fs.readdirSync(path.join(plainFolder, 'source')).filter((n) => !n.endsWith('_crops.png')).map((n) => path.join(plainFolder, 'source', n))
    const appPlain = await verifyPassport(files['png'], { db: null, projectRoot: null })
    const embPng = await feed(win, 'files', [files['png'], ...sourceCopies])
    const embSec = embPng.sections.find((s) => s.kind === 'embedded')
    check(!!embSec, `PNG: the embedded passport is read (${embPng.sections.map((s) => s.kind).join(', ')})`)
    if (appPlain.ok && embSec) {
      compareRows('PNG + its sources', appPlain.result.files.filter((r) => r.key.startsWith('source-')), embSec.rows)
      check(embSec.rows.find((r) => r.key === 'exported')?.status === 'not-checkable', "PNG alone: its own hash is `Not checkable here` (it is only in the passport folder)")
    }
    check(embPng.overall.state === 'ok', `overall: "${embPng.overall.text}"`)
    const facts = embSec?.facts ?? ''
    check(/Fig V/.test(facts) && /900 x 600 px/.test(facts) && /dpi/.test(facts) && /blot A\.tif/.test(facts) && /Display min/.test(facts), `the facts: figure, size, dpi, source, display numbers (${facts.slice(0, 160)}…)`)
    const plainJson = JSON.parse(fs.readFileSync(path.join(plainFolder, 'passport.json'), 'utf8')) as PassportJson
    const expectedLines = plainJson.panels.flatMap((p) => [saturationCannotText({ mimeType: p.image.mimeType, originalFileName: p.image.originalFileName, pixelFormat: p.image.pixelFormat as 'uchar' | 'ushort' | 'float' | null, hasAcquisition: p.acquisition !== null }), lossySourceText(p.image)].filter((l): l is string => l !== null))
    check(expectedLines.length >= 2 && expectedLines.every((l) => facts.toLowerCase().includes(l.toLowerCase())), `the 8-bit / lossy lines equal the app's sourceKind.ts (${expectedLines.join(' / ')})`)
    check(expectedLines.some((l) => /JPEG/.test(l)), 'the JPEG source has its lossy line')

    // the PNG with its passport folder, chosen as a folder
    const folderRun = await feed(win, 'folder', [out])
    const passSecs = folderRun.sections.filter((s) => s.kind === 'passport')
    const plainSec = passSecs.find((s) => s.title.includes('plain png passport/passport.json'))
    if (appPlain.ok && plainSec) compareRows('PNG with its passport folder (folder input)', appPlain.result.files, plainSec.rows)
    else check(false, `the folder input reads plain png passport/passport.json (${folderRun.sections.map((s) => s.title).join(' | ')})`)
    check(plainSec?.rows.find((r) => r.key === 'exported')?.status === 'matches', 'with its passport folder the PNG itself Matches')

    // SVG and TIFF with their sources
    for (const fmt of ['svg', 'tiff'] as const) {
      const r = await feed(win, 'files', [files[fmt], ...sourceCopies])
      const s = r.sections.find((x) => x.kind === 'embedded')
      const v = await verifyPassport(files[fmt], { db: null, projectRoot: null })
      check(!!s, `${fmt.toUpperCase()}: the embedded passport is read`)
      if (s && v.ok) compareRows(`${fmt.toUpperCase()} + its sources`, v.result.files.filter((x) => x.key.startsWith('source-')), s.rows)
    }

    // Get Figure Passport folder (folder input) and its newer-version copy
    const appGet = await verifyPassport(getFolder, { db: null, projectRoot: null })
    const getRun = await feed(win, 'folder', [getFolder])
    const getSec = getRun.sections.find((s) => s.kind === 'passport')
    if (appGet.ok && getSec) compareRows('`Get Figure Passport` folder', appGet.result.files, getSec.rows)
    else check(false, 'the `Get Figure Passport` folder is read')
    check(getRun.overall.state === 'ok', `overall: "${getRun.overall.text}"`)

    // library passport folder: alone (sources Not provided), then with the library's originals
    const libAlone = await feed(win, 'folder', [libFolder])
    const libSec = libAlone.sections.find((s) => s.kind === 'passport')
    check(!!libSec && libSec.rows.filter((r) => r.key.startsWith('source-')).every((r) => r.status === 'not-provided'), `library passport folder alone: its sources are \`Not provided\` (${libSec?.rows.map((r) => r.status).join(', ')})`)
    const fig2Json = JSON.parse(fs.readFileSync(path.join(libFolder, 'passport.json'), 'utf8')) as PassportJson
    const originals = fig2Json.sources.filter((s) => s.libraryPath).map((s) => path.join(root, ...s.libraryPath!.split('/')))
    const libRun = await feed(win, 'files', [path.join(libFolder, 'passport.json'), ...originals])
    const appLib = await verifyPassport(libFolder, { db: null, projectRoot: null })
    const libSec2 = libRun.sections.find((s) => s.kind === 'passport')
    if (appLib.ok && libSec2) compareRows('library passport folder + originals', appLib.result.files, libSec2.rows)
    else check(false, 'the library passport is read with its originals')

    // ---------------------------------------------------------------- 4. broken and newer
    log.push('4. a broken passport.json and a newer passport')
    const br = await feed(win, 'folder', [broken])
    const brText = [br.overall.text, ...br.sections.flatMap((s) => s.lines)].join(' ')
    check(br.overall.state === 'error' && /is not valid JSON/.test(br.overall.text), `broken JSON: one plain sentence ("${br.overall.text}")`)
    check(!/\bat \w+ \(|Error:|SyntaxError|undefined|\[object/.test(brText), 'no stack trace or raw error text')
    const nw = await feed(win, 'folder', [newer])
    const nwSec = nw.sections.find((s) => s.kind === 'passport')
    check(!!nwSec && nwSec.lines.some((l) => l === 'Made by a newer BlotStudio (passport version 2): the hashes are checked; other facts may not be shown.'), 'passport version 2: the newer-version line')
    check(!!nwSec && nwSec.rows.some((r) => r.status === 'matches') && nw.overall.state === 'ok', `passport version 2: the hashes are still checked (${nw.overall.text})`)
    const notZip = path.join(base, 'not a package.blotreview')
    fs.writeFileSync(notZip, 'this is not a zip file')
    const nz = await feed(win, 'files', [notZip])
    check(nz.overall.state === 'error' && /not a review package this page can read/.test(nz.overall.text), `a file that is not a zip: a plain sentence ("${nz.overall.text}")`)

    check(blocked.length === 0, `no request other than file:// was attempted (${blocked.join(', ') || 'none'})`)
  } finally {
    if (win && !win.isDestroyed()) win.destroy()
    db.close()
    try {
      fs.rmSync(base, { recursive: true, force: true })
    } catch {
      // a lock on the temp folder: it is in the OS temp folder
    }
  }
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-passport-verifier-page: all checks passed' : `verify-passport-verifier-page: ${failures} FAILED`)
  app.exit(failures === 0 ? 0 : 1)
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(main)
