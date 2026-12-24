// Prompt 239 (spec Rev 310 IR-8) - the passport ALWAYS goes into the library, and `Get Figure Passport` gets the full one again. A SYNTHETIC library in a temp folder:
//   1. an export (the IPC's `libraryPassport`) writes exactly one folder `<library>/passports/<figure name>/` (Q-5, Prompt 242: no date) with passport.json / .html / .pdf, no `source/`
//      folder and no copied original; nothing is written beside the exported file; each source is referenced by library path + SHA-256 and the reference resolves to
//      the library's original with that SHA-256; a second export REPLACES that folder (Q-5); `Save to library` records the exported file's library path;
//   2. Copy writes the library copy too (exportedTo clipboard, the figure picture kept for the report);
//   3. a passport that cannot be written never blocks the export (the picture is written; the outcome says why);
//   4. `Get Figure Passport` (writePassportOnly) writes the FULL passport (json / html / pdf AND `source/` copies whose SHA-256 match) to a chosen folder, with a
//      `libraryCopy` line naming the library copy while the figure is unchanged, and none after a change;
//   5. Verify accepts both kinds: the library copy (referenced sources), the full copy (`source/` copies), and the exported PNG (its library copy found by passport id).
//   npm run verify -- --lane 239 --only passport-get-again --timeout 300
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createBlankPanel } from '../src/main/db/figurePanelRepository'
import { getImage } from '../src/main/db/imageRepository'
import { resolveOriginalPath } from '../src/main/storage/originalFiles'
import { writeFigureExport, writeLibraryPassport, writePassportOnly } from '../src/main/passport/exportWithPassport'
import { verifyPassport } from '../src/main/passport/verifyPassport'
import { prepareLibraryExport } from '../src/main/export/libraryExports'
import { VERIFY_ALL_MATCH, type PassportVerifyResult } from '../src/shared/passport/verifyTypes'
import type { PassportJson } from '../src/shared/passport/passportTypes'
import { addCrop, fileSha, importOne, layoutOf, libraryPassportFolders, listFiles, makeTiff16, whitePng } from './helpers/passportLibrary'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const readJson = (p: string): PassportJson => JSON.parse(fs.readFileSync(p, 'utf8')) as PassportJson

async function run(): Promise<void> {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-239-get-'))
  const root = path.join(base, 'lib')
  const src = path.join(base, 'src')
  const desktop = path.join(base, 'Desktop')
  const chosen = path.join(base, 'chosen')
  for (const d of [root, src, desktop, chosen]) fs.mkdirSync(d, { recursive: true })
  const db = openOrCreateProjectDatabase(root)
  const ctx = { db, projectRoot: root }
  const verify = async (input: string): Promise<PassportVerifyResult> => {
    const o = await verifyPassport(input, ctx)
    if (!o.ok) throw new Error(`verify refused: ${o.reason}`)
    return o.result
  }
  try {
    const tif = path.join(src, 'blot G.tif')
    await makeTiff16(tif, 64, 48, (x, y) => 900 + x * 310 + y * 45)
    const id = await importOne(db, root, tif, 'image/tiff')
    const fig = createBlankPanel(db, { parentId: null, title: 'Fig G', numLanes: 2, notes: '', tagNames: [] }).id
    addCrop(db, fig, 0, id, { x: 14, y: 10, width: 22, height: 12, rotationDeg: 0 })
    const png = await whitePng()
    const base0 = { panelId: fig, format: 'png' as const, data: png, layout: layoutOf(db, fig), failedCropCells: 0, sourceChangedSinceLock: false, background: 'white' as const, appVersion: '0.2.2', passportOn: true }

    log.push('1. an export writes one passport folder into the library, nothing beside the file')
    const file = path.join(desktop, 'Fig G.png')
    const o1 = await writeFigureExport(db, root, { ...base0, filePath: file, libraryPassport: true })
    check(o1.state === 'written', `the export wrote its passport (${o1.state === 'failed' ? o1.reason : o1.state})`)
    if (o1.state !== 'written') return
    check(fs.readdirSync(desktop).join() === 'Fig G.png', `only the picture is beside the exported file (${fs.readdirSync(desktop).join(', ')})`)
    const folders = libraryPassportFolders(root)
    check(folders.length === 1 && folders[0] === o1.folderName && o1.folderName === 'Fig G', `exactly one folder <figure name> (Q-5: no date) (${folders.join(', ')})`)
    check(o1.libraryFolder === `passports/${o1.folderName}` && o1.folderPath === path.join(root, 'passports', o1.folderName), `the outcome says where in the library (${o1.libraryFolder})`)
    const folder = o1.folderPath
    const files = listFiles(folder)
    check(['passport.json', 'passport.html', 'passport.pdf', 'legend.txt', 'figure.png'].every((f) => files.includes(f)), `passport.json, passport.html, passport.pdf (+ legend.txt, figure.png) are there (${files.join(', ')})`)
    check(!fs.existsSync(path.join(folder, 'source')) && !files.some((f) => f.startsWith('source/')), 'no source/ folder in the library copy')
    const original = await resolveOriginalPath(root, id, getImage(db, id)!.content_hash)
    check(!files.some((f) => f.endsWith('.tif')), 'no copy of the original anywhere in the passport folder')
    check(!fs.readdirSync(path.join(root, 'passports')).some((e) => e.startsWith('.')), 'no temporary folder is left in passports/')
    const json = readJson(path.join(folder, 'passport.json'))
    const s = json.sources[0]
    const resolved = s?.file ? path.resolve(folder, s.file.fileName) : ''
    check(s?.libraryPath === path.relative(root, original).split(path.sep).join('/') && s?.file?.fileName === `../../${s.libraryPath}`, `the source is referenced by library path (${s?.libraryPath}; ${s?.file?.fileName})`)
    check(resolved === original && fileSha(resolved) === s?.file?.sha256 && s?.file?.sha256 === getImage(db, id)!.content_hash && s?.status === 'matches', 'the reference resolves to the library original and its SHA-256 matches the record and the library hash')
    check(json.exportedFile?.name === 'Fig G.png' && json.exportedFile.sha256 === fileSha(file) && json.exportedFile.libraryPath === undefined, 'the exported file (outside the library) is recorded by name and SHA-256, no library path')
    check(json.figurePicture === 'figure.png' && json.panels[0]?.decoder?.id === 'sharp', `the report keeps its own figure picture; the panel records its decoder (${JSON.stringify(json.panels[0]?.decoder)})`)
    const html = fs.readFileSync(path.join(folder, 'passport.html'), 'utf8')
    check(html.includes('src="figure.png"') && html.includes('crops/01_blot%20G_crops.png'), 'the readable report shows the kept figure picture and the crop map from crops/')

    log.push('2. a second export, Save to library, Copy')
    const o2 = await writeFigureExport(db, root, { ...base0, filePath: file, libraryPassport: true })
    // Q-5 (Prompt 242): one library passport per figure - the second export replaces the first (was: a second folder, kept)
    check(o2.state === 'written' && libraryPassportFolders(root).join() === 'Fig G' && o2.folderPath === folder && readJson(path.join(folder, 'passport.json')).passportId !== json.passportId, `a second export replaces the figure's folder (${libraryPassportFolders(root).join(' | ')})`)
    const target = prepareLibraryExport(root, 'Fig G', 'png')
    const o3 = await writeFigureExport(db, root, { ...base0, filePath: target.filePath, libraryPassport: true })
    const j3 = o3.state === 'written' ? readJson(path.join(o3.folderPath, 'passport.json')) : null
    check(j3?.exportedFile?.libraryPath === 'Exports/Fig G/Fig G.png' && fs.readdirSync(target.dirPath).join() === 'Fig G.png', `Save to library: the file's library path is recorded and the Exports folder holds only the picture (${j3?.exportedFile?.libraryPath})`)
    const oc = await writeLibraryPassport(db, root, { panelId: fig, format: 'png', data: png, exportedFilePath: null, exportedTo: 'clipboard', layout: layoutOf(db, fig), failedCropCells: 0, sourceChangedSinceLock: false, background: 'white', appVersion: '0.2.2' })
    const jc = oc.state === 'written' ? readJson(path.join(oc.folderPath, 'passport.json')) : null
    check(jc !== null && jc.exportedTo === 'clipboard' && jc.exportedFile === null && jc.export.format === 'png' && jc.figurePicture === 'figure.png' && !fs.existsSync(path.join(oc.state === 'written' ? oc.folderPath : '', 'source')), 'Copy: a library copy with exportedTo clipboard, no file, the copied picture kept')
    const vc = oc.state === 'written' ? await verify(path.join(oc.folderPath, 'passport.json')) : null
    check(vc !== null && vc.files[0].statusText === 'Copied to the clipboard: no figure file' && vc.summary === VERIFY_ALL_MATCH, `Verify of a Copy's library copy: ${vc ? `${vc.files[0].statusText}; ${vc.summary}` : 'not run'}`)

    log.push('3. a passport that cannot be written never blocks the export')
    const blockRoot = path.join(base, 'blocked')
    fs.mkdirSync(blockRoot)
    fs.writeFileSync(path.join(blockRoot, 'passports'), 'a file where the passports folder would be')
    const blockedFile = path.join(desktop, 'blocked.png')
    const ob = await writeFigureExport(db, blockRoot, { ...base0, filePath: blockedFile, libraryPassport: true })
    check(ob.state === 'failed' && fs.existsSync(blockedFile) && fs.statSync(blockedFile).size > 0, `the picture is written and the outcome is failed with its reason (${ob.state === 'failed' ? ob.reason.slice(0, 80) : ob.state})`)

    log.push('4. Get Figure Passport: the full passport, with the sources, in a chosen folder')
    const before = libraryPassportFolders(root).length
    const og = await writePassportOnly(db, root, { panelId: fig, folder: chosen, layout: layoutOf(db, fig, 1), failedCropCells: 0, sourceChangedSinceLock: false, appVersion: '0.2.2' })
    check(og.state === 'written', `written (${og.state === 'failed' ? og.reason : og.state})`)
    if (og.state !== 'written') return
    const full = og.folderPath
    const fullFiles = listFiles(full)
    const fj = readJson(path.join(full, 'passport.json'))
    const copy = fj.sources[0]?.file
    check(path.dirname(full) === chosen && ['passport.json', 'passport.html', 'passport.pdf'].every((f) => fullFiles.includes(f)), `passport.json / html / pdf in the chosen folder (${og.folderName})`)
    check(copy !== null && copy !== undefined && copy.fileName.startsWith('source/') && fs.existsSync(path.join(full, copy.fileName)) && fileSha(path.join(full, copy.fileName)) === getImage(db, id)!.content_hash && fj.sources[0].libraryPath === undefined, `source/ holds a copy of the original with the library's SHA-256 (${copy?.fileName})`)
    const latest = libraryPassportFolders(root).sort().filter((f) => readJson(path.join(root, 'passports', f, 'passport.json')).figure.id === fig).map((f) => ({ f, at: Date.parse(readJson(path.join(root, 'passports', f, 'passport.json')).exportedAt) })).sort((a, b) => b.at - a.at)[0]
    check(fj.libraryCopy?.folder === `passports/${latest?.f}` && fj.libraryCopy?.passportId === readJson(path.join(root, 'passports', latest!.f, 'passport.json')).passportId, `passport.json names the library copy it matches (${fj.libraryCopy?.folder})`)
    check(libraryPassportFolders(root).length === before, 'Get Figure Passport adds nothing to the library')
    db.prepare('UPDATE images SET display_gamma = 1.6 WHERE id = ?').run(id) // a display change (test only; the app writes through mutate)
    const chosen2 = path.join(base, 'chosen2')
    fs.mkdirSync(chosen2)
    const og2 = await writePassportOnly(db, root, { panelId: fig, folder: chosen2, layout: layoutOf(db, fig, 1), failedCropCells: 0, sourceChangedSinceLock: false, appVersion: '0.2.2' })
    const fj2 = og2.state === 'written' ? readJson(path.join(og2.folderPath, 'passport.json')) : null
    check(fj2 !== null && fj2.libraryCopy === undefined, 'after a change (gamma) the full passport names no library copy')
    db.prepare('UPDATE images SET display_gamma = 1 WHERE id = ?').run(id)

    log.push('5. Verify accepts both kinds')
    // Q-5 (Prompt 242): the folder now holds the newest passport of the figure, so a fresh export to the Desktop is made first (was: the first export's folder, kept)
    const file5 = path.join(desktop, 'Fig G again.png')
    const o5 = await writeFigureExport(db, root, { ...base0, filePath: file5, libraryPassport: true })
    check(o5.state === 'written' && o5.folderPath === folder, 'a fresh export to the Desktop replaces the folder again')
    const vLib = await verify(path.join(folder, 'passport.json'))
    const srcRow = vLib.files.find((r) => r.title.startsWith('Source 01'))
    check(vLib.summary === VERIFY_ALL_MATCH && srcRow?.statusText === 'Matches', `the library copy (referenced sources): ${vLib.summary}; source ${srcRow?.statusText}`)
    check(vLib.files[0].statusText === 'Not checked: choose the exported file itself to check it', `its exported file is elsewhere: "${vLib.files[0].statusText}"`)
    const vFull = await verify(path.join(og.folderPath, 'passport.json'))
    check(vFull.summary === VERIFY_ALL_MATCH && vFull.files.some((r) => r.title.startsWith('Source 01') && r.statusText === 'Matches'), `the full copy (source/ copies): ${vFull.summary} ${[...vFull.files, vFull.figure, ...vFull.panels].filter((r) => !['matches', 'info'].includes(r.status)).map((r) => `${r.title}: ${r.statusText} ${r.details.join(' | ')}`).join('; ')}`)
    const vPng = await verify(file5)
    check(vPng.copy === 'sidecar' && vPng.files[0].statusText === 'Matches' && vPng.passportId === readJson(path.join(folder, 'passport.json')).passportId && vPng.summary === VERIFY_ALL_MATCH, `the exported PNG finds its library copy by passport id and its own hash matches (${vPng.copy}; ${vPng.files[0].statusText}; ${vPng.summary})`)
    // Q-5: the older PNG's library copy was replaced: its embedded copy and its sources are checked, with the `newer passport` line
    const vOld = await verify(file)
    check(vOld.copy === 'embedded' && vOld.files.some((r) => r.key === 'library-passport' && r.statusText.startsWith('The library holds a newer passport for this figure (')) && vOld.files.some((r) => r.title.startsWith('Source 01') && r.statusText === 'Matches') && vOld.summary === VERIFY_ALL_MATCH, `the older PNG still verifies, with the newer-passport line (${vOld.copy}; ${vOld.summary})`)
    const o6 = await writeFigureExport(db, root, { ...base0, filePath: prepareLibraryExport(root, 'Fig G', 'png').filePath, libraryPassport: true })
    const vSaved = await verify(path.join(o6.state === 'written' ? o6.folderPath : folder, 'passport.json'))
    check(vSaved.files[0].statusText === 'Matches', `the library copy of a Save to library finds the file in Exports (${vSaved.files[0].statusText})`)
  } finally {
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
  console.log(failures === 0 ? 'verify-passport-get-again: all checks passed' : `verify-passport-get-again: ${failures} FAILED`)
  app.exit(failures === 0 ? 0 : 1)
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(main)
