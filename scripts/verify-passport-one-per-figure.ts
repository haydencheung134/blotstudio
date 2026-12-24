// Prompt 242 (spec Rev 312 Q-5; IR-8 amended) - ONE library passport per figure, overwritten. A SYNTHETIC library in a temp folder (never a user's library):
//   1. two exports of one figure (and a Copy) leave ONE folder `<library>/passports/<figure name>/` holding the newest passport; no temporary folder is left;
//   2. the older exported PNG still verifies: its embedded copy and its sources, with `The library holds a newer passport for this figure (<date time>).`, not counted;
//   3. a renamed figure's folder takes the new name at its next passport (the old-name folder goes);
//   4. another figure with the same name gets ` (2)`, and keeps it at its next passport;
//   5. a dated folder of the same figure (wave 236's naming) is replaced; a dated folder of a deleted figure and a stray file are left alone;
//   6. an interrupted write (forced failure after the old folder was moved aside, and before the swap) keeps the previous passport whole, says so, leaves no temp folder.
//   npm run verify -- --lane 242 --only passport-one-per-figure --timeout 300
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createBlankPanel } from '../src/main/db/figurePanelRepository'
import { renameItem } from '../src/main/db/filesystemRepository'
import { writeFigureExport, writeLibraryPassport } from '../src/main/passport/exportWithPassport'
import { verifyPassport } from '../src/main/passport/verifyPassport'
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

// every file of a folder with its SHA-256 (the previous passport must stay byte for byte)
const folderPrint = (dir: string): string => listFiles(dir).map((f) => `${f}=${fileSha(path.join(dir, f))}`).join('|')

async function run(): Promise<void> {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-242-one-'))
  const root = path.join(base, 'lib')
  const src = path.join(base, 'src')
  const desktop = path.join(base, 'Desktop')
  for (const d of [root, src, desktop]) fs.mkdirSync(d, { recursive: true })
  const db = openOrCreateProjectDatabase(root)
  const passports = path.join(root, 'passports')
  const idIn = (folder: string): string => readJson(path.join(passports, folder, 'passport.json')).passportId
  const figIn = (folder: string): string => readJson(path.join(passports, folder, 'passport.json')).figure.id
  const noTemp = (): boolean => !fs.readdirSync(passports).some((e) => e.startsWith('.'))
  const verify = async (input: string): Promise<PassportVerifyResult> => {
    const o = await verifyPassport(input, { db, projectRoot: root })
    if (!o.ok) throw new Error(`verify refused: ${o.reason}`)
    return o.result
  }
  try {
    const tif = path.join(src, 'blot one.tif')
    await makeTiff16(tif, 64, 48, (x, y) => 800 + x * 300 + y * 40)
    const id = await importOne(db, root, tif, 'image/tiff')
    const figA = createBlankPanel(db, { parentId: null, title: 'Fig A', numLanes: 2, notes: '', tagNames: [] }).id
    addCrop(db, figA, 0, id, { x: 12, y: 8, width: 24, height: 14, rotationDeg: 0 })
    const png = await whitePng()
    const args = (panelId: string, file: string): Parameters<typeof writeFigureExport>[2] => ({
      panelId,
      filePath: file,
      format: 'png',
      data: png,
      layout: layoutOf(db, panelId),
      failedCropCells: 0,
      sourceChangedSinceLock: false,
      background: 'white',
      appVersion: '0.3.0',
      passportOn: true,
      libraryPassport: true
    })

    log.push('1. two exports and a Copy of one figure: one folder, the newest passport')
    const firstPng = path.join(desktop, 'Fig A.png')
    const o1 = await writeFigureExport(db, root, args(figA, firstPng))
    check(o1.state === 'written' && o1.folderName === 'Fig A' && o1.libraryFolder === 'passports/Fig A', `the first export: passports/Fig A (${o1.state === 'written' ? o1.libraryFolder : o1.state === 'failed' ? o1.reason : ''})`)
    const id1 = idIn('Fig A')
    await new Promise((r) => setTimeout(r, 1100)) // the newer passport's time differs from the first by a second at least
    const o2 = await writeFigureExport(db, root, args(figA, path.join(desktop, 'Fig A second.png')))
    const id2 = idIn('Fig A')
    check(o2.state === 'written' && o2.folderName === 'Fig A' && o2.replaced && libraryPassportFolders(root).join() === 'Fig A' && id2 !== id1, `the second export replaced it: one folder, a new passport id (${libraryPassportFolders(root).join(' | ')})`)
    check(o2.state === 'written' && readJson(path.join(passports, 'Fig A', 'passport.json')).exportedFile?.name === 'Fig A second.png', 'the folder holds the newer passport (Fig A second.png)')
    check(noTemp(), 'no temporary or aside folder left in passports/')
    const oc = await writeLibraryPassport(db, root, { panelId: figA, format: 'png', data: png, exportedFilePath: null, exportedTo: 'clipboard', layout: layoutOf(db, figA), failedCropCells: 0, sourceChangedSinceLock: false, background: 'white', appVersion: '0.3.0' })
    check(oc.state === 'written' && oc.folderName === 'Fig A' && libraryPassportFolders(root).join() === 'Fig A' && readJson(path.join(passports, 'Fig A', 'passport.json')).exportedTo === 'clipboard', 'Copy follows the same rule: the same folder, replaced')
    // two Copies at once (Copy does not wait): one after the other, still one folder
    const [c1, c2] = await Promise.all([0, 1].map(() => writeLibraryPassport(db, root, { panelId: figA, format: 'png', data: png, exportedFilePath: null, exportedTo: 'clipboard', layout: layoutOf(db, figA), failedCropCells: 0, sourceChangedSinceLock: false, background: 'white', appVersion: '0.3.0' })))
    check(c1.state === 'written' && c2.state === 'written' && libraryPassportFolders(root).join() === 'Fig A' && noTemp(), `two Copies at the same time: both written, still one folder (${c1.state}, ${c2.state})`)

    log.push('2. the older exported PNG still verifies')
    const vOld = await verify(firstPng)
    const newestAt = readJson(path.join(passports, 'Fig A', 'passport.json')).exportedAt
    const line = vOld.files.find((r) => r.key === 'library-passport')
    check(vOld.copy === 'embedded' && vOld.passportId === id1, `the PNG's own (embedded) passport is checked (${vOld.copy}, ${vOld.passportId === id1 ? 'its id' : vOld.passportId})`)
    check(line?.status === 'info' && line.statusText === `The library holds a newer passport for this figure (${newestAt.slice(0, 16).replace('T', ' ')}).`, `the newer-passport line: "${line?.statusText}"`)
    const srcRow = vOld.files.find((r) => r.title.startsWith('Source 01'))
    check(srcRow?.statusText === 'Matches', `its source is checked against the library original (${srcRow?.statusText})`)
    check(vOld.summary === VERIFY_ALL_MATCH && vOld.differences === 0 && vOld.figure.status === 'matches' && vOld.panels.every((p) => p.status === 'matches'), `not reported as changed (${vOld.summary}; ${[vOld.figure, ...vOld.panels].map((r) => r.statusText).join(', ')})`)
    const vNew = await verify(path.join(desktop, 'Fig A second.png'))
    check(vNew.copy === 'embedded' && vNew.files.some((r) => r.key === 'library-passport') && vNew.summary === VERIFY_ALL_MATCH, 'a PNG whose library copy was replaced by a Copy: also checked from its embedded copy, with the line')

    log.push('3. a renamed figure: its folder follows the name')
    renameItem(db, figA, 'Fig A renamed')
    const o3 = await writeFigureExport(db, root, args(figA, path.join(desktop, 'Fig A renamed.png')))
    check(o3.state === 'written' && o3.folderName === 'Fig A renamed' && libraryPassportFolders(root).join() === 'Fig A renamed' && figIn('Fig A renamed') === figA, `one folder under the new name; the old-name folder is gone (${libraryPassportFolders(root).join(' | ')})`)

    log.push('4. another figure with the same name gets (2)')
    const figB = createBlankPanel(db, { parentId: null, title: 'Fig A renamed', numLanes: 2, notes: '', tagNames: [] }).id
    addCrop(db, figB, 0, id, { x: 20, y: 14, width: 20, height: 12, rotationDeg: 0 })
    const oB = await writeFigureExport(db, root, args(figB, path.join(desktop, 'B.png')))
    check(oB.state === 'written' && oB.folderName === 'Fig A renamed (2)' && figIn('Fig A renamed (2)') === figB && figIn('Fig A renamed') === figA, `figure B: Fig A renamed (2); figure A's folder untouched (${libraryPassportFolders(root).join(' | ')})`)
    const keepA = folderPrint(path.join(passports, 'Fig A renamed'))
    const oB2 = await writeFigureExport(db, root, args(figB, path.join(desktop, 'B again.png')))
    check(oB2.state === 'written' && oB2.folderName === 'Fig A renamed (2)' && libraryPassportFolders(root).length === 2 && folderPrint(path.join(passports, 'Fig A renamed')) === keepA, 'figure B again: the same (2) folder, replaced; figure A\'s folder byte for byte as it was')

    log.push('5. dated folders: the same figure\'s replaced, a deleted figure\'s kept, other files kept')
    const datedMine = path.join(passports, 'Fig A renamed 2026-12-14 051300')
    fs.cpSync(path.join(passports, 'Fig A renamed'), datedMine, { recursive: true })
    const datedGone = path.join(passports, 'Old figure 2026-12-14 051301')
    fs.cpSync(path.join(passports, 'Fig A renamed'), datedGone, { recursive: true })
    const gone = readJson(path.join(datedGone, 'passport.json'))
    gone.figure.id = 'a-figure-that-was-deleted'
    fs.writeFileSync(path.join(datedGone, 'passport.json'), JSON.stringify(gone, null, 2))
    fs.writeFileSync(path.join(passports, 'notes.txt'), 'not a passport')
    fs.mkdirSync(path.join(passports, 'my own folder'))
    const goneBefore = folderPrint(datedGone)
    const o5 = await writeFigureExport(db, root, args(figA, path.join(desktop, 'Fig A five.png')))
    check(o5.state === 'written' && o5.folderName === 'Fig A renamed' && !fs.existsSync(datedMine), `figure A's dated folder is replaced (${libraryPassportFolders(root).join(' | ')})`)
    check(fs.existsSync(datedGone) && folderPrint(datedGone) === goneBefore && fs.existsSync(path.join(passports, 'notes.txt')) && fs.existsSync(path.join(passports, 'my own folder')), "the deleted figure's dated folder, a stray file and a folder of the user's are left alone")

    log.push('6. an interrupted write keeps the previous passport')
    const before = folderPrint(path.join(passports, 'Fig A renamed'))
    const beforeId = idIn('Fig A renamed')
    const bad = path.join(desktop, 'Fig A interrupted.png')
    const oSwap = await writeFigureExport(db, root, { ...args(figA, bad), failAt: 'swap' })
    check(oSwap.state === 'failed' && /the previous passport is kept/.test(oSwap.reason) && fs.existsSync(bad), `failure after the old folder was moved aside: failed, says the previous passport is kept, the picture written (${oSwap.state === 'failed' ? oSwap.reason : oSwap.state})`)
    check(folderPrint(path.join(passports, 'Fig A renamed')) === before && idIn('Fig A renamed') === beforeId && noTemp(), 'the previous passport is back, byte for byte; no temporary or aside folder left')
    const oFin = await writeFigureExport(db, root, { ...args(figA, bad), failAt: 'finalize' })
    check(oFin.state === 'failed' && /the previous passport is kept/.test(oFin.reason) && folderPrint(path.join(passports, 'Fig A renamed')) === before && noTemp(), `failure before the swap: the previous passport untouched (${oFin.state === 'failed' ? oFin.reason : oFin.state})`)
    const oOk = await writeFigureExport(db, root, args(figA, path.join(desktop, 'Fig A after.png')))
    check(oOk.state === 'written' && idIn('Fig A renamed') !== beforeId && libraryPassportFolders(root).filter((f) => fs.existsSync(path.join(passports, f, 'passport.json')) && figIn(f) === figA).length === 1, 'the next export replaces it normally')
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
  console.log(failures === 0 ? 'verify-passport-one-per-figure: all checks passed' : `verify-passport-one-per-figure: ${failures} FAILED`)
  app.exit(failures === 0 ? 0 : 1)
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(main)
