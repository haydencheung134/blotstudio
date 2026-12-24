// Prompt 165 (spec 10B FP-10) - Verify Figure Passport on a SYNTHETIC library in a temporary folder (never a user library): an untouched export matches
// (from the PNG, the folder and the passport.json; the embedded copy alone says the file hash is only in the library passport); a tampered / deleted source copy, an
// edited exported PNG byte; the `.mscn`-style container-channel key and the SVG-sourced image; the crop hash re-read over the RECORDED box (a re-derived box
// would differ); a changed display number names its field old -> new; a Replace image after the export; a passport from another library; and that
// verification writes nothing (every byte of the library folder and of the passport folder unchanged, no database change).
//   npx tsc -p tsconfig.scripts.json && npx electron out-scripts/scripts/verify-passport-verify.js
import { app } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { createAnnotation } from '../src/main/db/annotationRepository'
import { createBlankPanel, getPanelWithContents, insertCropIntoCell } from '../src/main/db/figurePanelRepository'
import { getImage, updateDisplay } from '../src/main/db/imageRepository'
import { resolveOriginalPath } from '../src/main/storage/originalFiles'
import { channelKeyHash, writeChannelIndex } from '../src/main/import/formats/channelIndex'
import { renameStoredToKey } from './helpers/channelKeyName'
import { writeFigureExport } from '../src/main/passport/exportWithPassport'
import { replaceImage } from '../src/main/db/replaceImageRepository'
import { undo } from '../src/main/db/mutate'
import { verifyPassport } from '../src/main/passport/verifyPassport'
import { replacementDateText } from '../src/shared/replaceRecord'
import { isLayoutVisible } from '../src/shared/figureLayout'
import { listPngChunks } from '../src/shared/passport/embedCodecs'
import { frameBoundingBox } from '../src/shared/passport/buildPassport'
import { VERIFY_ALL_MATCH, VERIFY_FILES_ONLY, verifyReportText, type PassportVerifyResult, type VerifyRow } from '../src/shared/passport/verifyTypes'
import type { ExportLayoutRecord, PassportJson } from '../src/shared/passport/passportTypes'
import type { AcceptedImageMimeType } from '../src/shared/importTypes'
import type Database from 'better-sqlite3'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const CELL_W = 100

async function makeTiff16(file: string, w: number, h: number, value: (x: number, y: number) => number): Promise<void> {
  const data = new Uint16Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = value(x, y)
  await sharp(data, { raw: { width: w, height: h, channels: 1 } }).toColourspace('grey16').tiff({ compression: 'none' }).toFile(file)
}

async function importOne(db: Database.Database, root: string, file: string, mimeType: AcceptedImageMimeType): Promise<string> {
  const r = await commitImport(db, root, [{ path: file, fileSizeBytes: fs.statSync(file).size, hash: await sha256Stream(file), mimeType }], null)
  if (r.importedCount !== 1) throw new Error(`import failed: ${file} ${JSON.stringify(r.failed)}`)
  return r.imageIds[0]
}

function addCrop(db: Database.Database, panelId: string, rowIndex: number, imageId: string, geometry: { x: number; y: number; width: number; height: number; rotationDeg: number }): string {
  const ann = createAnnotation(db, { imageId, tool: 'rectangle', geometry })
  const c = getPanelWithContents(db, panelId)!
  const groups = new Map(c.groups.map((g) => [g.id, g]))
  const row = c.rows[rowIndex]
  const cell = c.cells.filter((x) => x.row_id === row.id && x.content_type === 'empty' && isLayoutVisible(x, groups)).sort((a, b) => a.column_start - b.column_start)[0]
  insertCropIntoCell(db, cell.id, ann.id, CELL_W)
  return cell.id
}

function layoutOf(db: Database.Database, panelId: string): ExportLayoutRecord {
  const c = getPanelWithContents(db, panelId)!
  const groups = new Map(c.groups.map((g) => [g.id, g]))
  const rowIndex = new Map(c.rows.map((r, i) => [r.id, i]))
  const crops = c.cells
    .filter((x) => x.content_type === 'crop' && x.frame_height_px !== null && isLayoutVisible(x, groups))
    .map((x) => ({ cellId: x.id, rowIndex: rowIndex.get(x.row_id)!, columnStart: x.column_start, rect: { x: x.column_start * CELL_W, y: rowIndex.get(x.row_id)! * 60, width: CELL_W, height: x.frame_height_px! }, cellWidth: CELL_W, rendered: true }))
  return { scale: 3, bleedLeft: 0, bleedTop: 0, widthPx: 900, heightPx: 600, crops, mwLabels: [] }
}

// every file under a folder -> its SHA-256 (to prove nothing was written)
function folderBytes(dir: string): Map<string, string> {
  const out = new Map<string, string>()
  const walk = (d: string): void => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p)
      else out.set(path.relative(dir, p), crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'))
    }
  }
  walk(dir)
  return out
}
const sameBytes = (a: Map<string, string>, b: Map<string, string>): boolean => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v)

function copyDir(from: string, to: string): void {
  fs.mkdirSync(to, { recursive: true })
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    if (e.isDirectory()) copyDir(path.join(from, e.name), path.join(to, e.name))
    else fs.copyFileSync(path.join(from, e.name), path.join(to, e.name))
  }
}

const rowOf = (rows: VerifyRow[], prefix: string): VerifyRow | undefined => rows.find((r) => r.title.startsWith(prefix))
const show = (r: VerifyRow | undefined): string => (r ? `${r.statusText}${r.details.length ? ` [${r.details.join(' | ')}]` : ''}` : 'no row')

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-verify-lib-'))
  const root2 = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-verify-lib2-'))
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-verify-src-'))
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-verify-out-'))
  const db = openOrCreateProjectDatabase(root)
  const db2 = openOrCreateProjectDatabase(root2)
  const ctx = { db, projectRoot: root }
  const verify = async (input: string, c: { db: Database.Database | null; projectRoot: string | null } = ctx): Promise<PassportVerifyResult> => {
    const o = await verifyPassport(input, c)
    if (!o.ok) throw new Error(`verify refused: ${o.reason}`)
    return o.result
  }
  try {
    // ---------------- fixtures: A 16-bit TIFF (`file` key), E one channel of a container (`.mscn`-style key), D drawn from an SVG
    const tifA = path.join(src, 'blot A.tif')
    await makeTiff16(tifA, 64, 48, (x, y) => 1000 + x * 300 + y * 40)
    const tifA2 = path.join(src, 'blot A rescan.tif')
    await makeTiff16(tifA2, 64, 48, (x, y) => 2000 + x * 250 + y * 30)
    const pngE = path.join(src, 'channel.png')
    await sharp({ create: { width: 30, height: 30, channels: 3, background: { r: 90, g: 90, b: 90 } } }).png().toFile(pngE)
    const svgD = path.join(src, 'drawing.svg')
    fs.writeFileSync(svgD, '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect x="5" y="5" width="30" height="20" fill="#336699"/></svg>')
    const idA = await importOne(db, root, tifA, 'image/tiff')
    const idE = await importOne(db, root, pngE, 'image/png')
    const idD = await importOne(db, root, svgD, 'image/svg+xml')
    const storedE = await resolveOriginalPath(root, idE, getImage(db, idE)!.content_hash)
    writeChannelIndex(storedE, 1)
    const keyidE = channelKeyHash(await sha256Stream(storedE), 1)
    db.prepare('UPDATE images SET content_hash = ? WHERE id = ?').run(keyidE, idE)
    renameStoredToKey(storedE, idE, keyidE) // Prompt 273: the stored name carries the key's hash12, as a container import writes it (RN-1, Prompt 272)

    const fig = createBlankPanel(db, { parentId: null, title: 'Fig V', numLanes: 3, notes: '', tagNames: [] }).id
    addCrop(db, fig, 0, idA, { x: 16, y: 10, width: 20, height: 10, rotationDeg: 0 })
    addCrop(db, fig, 0, idA, { x: 30, y: 20, width: 20, height: 10, rotationDeg: 20 })
    addCrop(db, fig, 1, idE, { x: 4, y: 4, width: 20, height: 10, rotationDeg: 0 })
    addCrop(db, fig, 1, idD, { x: 2, y: 2, width: 20, height: 10, rotationDeg: 0 })
    const png = new Uint8Array(await sharp({ create: { width: 90, height: 60, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } } }).png().toBuffer())
    const file = path.join(out, 'Fig V.png')
    const o = await writeFigureExport(db, root, { panelId: fig, filePath: file, format: 'png', data: png, layout: layoutOf(db, fig), passportOn: true, appVersion: '0.2.2', background: 'white', failedCropCells: 0, sourceChangedSinceLock: false })
    if (o.state !== 'written') throw new Error(`export failed: ${JSON.stringify(o)}`)
    const folder = path.join(out, 'Fig V passport')
    const json = JSON.parse(fs.readFileSync(path.join(folder, 'passport.json'), 'utf8')) as PassportJson

    // the bytes of the library and of the passport folder, and the database's change counter, before any verification
    const libBefore = folderBytes(root)
    const outBefore = folderBytes(out)
    const changesBefore = (db.prepare('SELECT total_changes() AS n').get() as { n: number }).n

    // ---------------- 1. untouched export
    log.push('1. untouched export')
    const r1 = await verify(file)
    check(r1.summary === VERIFY_ALL_MATCH && r1.differences === 0 && r1.copy === 'sidecar', `from the PNG: "${r1.summary}" (sidecar found beside it)`)
    check(rowOf(r1.files, 'Exported file')?.status === 'matches', `exported file: ${show(rowOf(r1.files, 'Exported file'))}`)
    check(rowOf(r1.files, 'Source 01')?.statusText === 'Matches', `source 01 (file key): ${show(rowOf(r1.files, 'Source 01'))}`)
    const e1 = rowOf(r1.files, 'Source 02')
    check(e1?.statusText === 'Matches' && /SHA-256\("<file sha256>:1"\) matches/.test(e1.details.join()), `source 02 (.mscn-style container-channel key): ${show(e1)}`)
    const d1 = rowOf(r1.files, 'Source 03')
    check(d1?.status === 'matches' && d1.statusText === 'Matches (copy only; library key not checkable)', `source 03 (SVG-sourced): ${show(d1)}`)
    check(r1.figure.status === 'matches', `figure: ${show(r1.figure)}`)
    check(r1.panels.length === 4 && r1.panels.every((p) => p.status === 'matches' && p.details.some((d) => /Crop pixels match/.test(d))), `4 panels match, crop pixels re-read over the recorded box (${r1.panels.map((p) => `${p.title}=${p.statusText}`).join(', ')})`)
    const r1folder = await verify(folder)
    const r1json = await verify(path.join(folder, 'passport.json'))
    check(r1folder.summary === VERIFY_ALL_MATCH && r1json.summary === VERIFY_ALL_MATCH && rowOf(r1json.files, 'Exported file')?.status === 'matches', 'from the passport folder and from passport.json: everything matches (the exported file found beside the folder)')
    const text = verifyReportText(r1)
    check(text.includes(`Passport: ${json.passportId}`) && text.includes(`Checked: ${r1.checkedAt}`) && text.includes(VERIFY_ALL_MATCH) && text.includes('P1 · blot A.tif: Matches'), 'Copy report text: passport id, check time, summary, one line per panel')
    log.push(...text.trimEnd().split('\n').map((l) => `      | ${l}`))

    // ---------------- 2. the embedded copy alone
    log.push('2. an exported PNG without its folder')
    const lone = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-verify-lone-'))
    fs.copyFileSync(file, path.join(lone, 'Fig V.png'))
    const r2 = await verify(path.join(lone, 'Fig V.png'))
    check(r2.copy === 'embedded' && rowOf(r2.files, 'Exported file')?.statusText === "Embedded passport read; the file's own hash is only in the library passport", `embedded copy: ${show(rowOf(r2.files, 'Exported file'))}`)
    check(r2.summary === VERIFY_ALL_MATCH && r2.panels.every((p) => p.status === 'matches'), `library checks still run from the embedded copy: "${r2.summary}"`)

    // ---------------- 3. crop hash over the RECORDED box, not a re-derived one
    log.push('3. the recorded box')
    const p1 = json.panels[0]
    const rederived = frameBoundingBox(p1.crop.frame, p1.crop.frameHeightPx, 150) // what a 150-unit column would give
    const recorded = p1.cropPixels!.box
    const boxDiffers = Math.floor(rederived.minY) !== recorded.top || Math.ceil(rederived.maxY) - Math.floor(rederived.minY) !== recorded.height
    const widened = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-verify-width-'))
    copyDir(folder, path.join(widened, 'Fig V passport'))
    const jw = JSON.parse(fs.readFileSync(path.join(widened, 'Fig V passport', 'passport.json'), 'utf8')) as PassportJson
    for (const p of jw.panels) p.crop.cellWidth = 150 // the column width changed: a re-derived box would be another box
    fs.writeFileSync(path.join(widened, 'Fig V passport', 'passport.json'), JSON.stringify(jw, null, 2))
    const r3 = await verify(path.join(widened, 'Fig V passport'))
    check(boxDiffers, `a re-derived box at another column width differs from the recorded one (${JSON.stringify(rederived)} vs ${JSON.stringify(recorded)})`)
    check(r3.panels.every((p) => p.status === 'matches' && p.details.some((d) => /Crop pixels match/.test(d))), 'after a column-width change the crop hash re-read over the recorded box still matches')

    // ---------------- 4. tampered / deleted source copies, an edited exported PNG byte
    log.push('4. file checks')
    const tamper = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-verify-tamper-'))
    copyDir(folder, path.join(tamper, 'Fig V passport'))
    fs.copyFileSync(file, path.join(tamper, 'Fig V.png'))
    const tf = path.join(tamper, 'Fig V passport', json.sources[0].file!.fileName)
    const bytes = fs.readFileSync(tf)
    bytes[bytes.length - 1] ^= 0xff
    fs.writeFileSync(tf, bytes)
    fs.rmSync(path.join(tamper, 'Fig V passport', json.sources[1].file!.fileName))
    const pngBytes = fs.readFileSync(path.join(tamper, 'Fig V.png'))
    const idat = listPngChunks(new Uint8Array(pngBytes)).find((c) => c.type === 'IDAT')!
    pngBytes[idat.offset + 8 + Math.floor(idat.length / 2)] ^= 0x01
    fs.writeFileSync(path.join(tamper, 'Fig V.png'), pngBytes)
    const r4 = await verify(path.join(tamper, 'Fig V.png'))
    check(rowOf(r4.files, 'Source 01')?.statusText === 'Differs', `tampered source copy: ${show(rowOf(r4.files, 'Source 01'))}`)
    check(rowOf(r4.files, 'Source 02')?.statusText === 'Missing', `deleted source copy: ${show(rowOf(r4.files, 'Source 02'))}`)
    check(rowOf(r4.files, 'Exported file')?.statusText === 'Differs' && r4.copy === 'sidecar', `edited exported PNG byte: ${show(rowOf(r4.files, 'Exported file'))}`)
    check(r4.summary === '3 differences' && r4.panels.every((p) => p.status === 'matches'), `summary "${r4.summary}"; the library panels still match`)

    // ---------------- 5. verification wrote nothing
    log.push('5. read-only')
    const changesAfter = (db.prepare('SELECT total_changes() AS n').get() as { n: number }).n
    check(changesAfter === changesBefore, `no database change during verification (total_changes ${changesBefore} -> ${changesAfter})`)
    check(sameBytes(libBefore, folderBytes(root)), `every file of the library folder unchanged, none added (${libBefore.size} files incl. project.sqlite and the originals)`)
    check(sameBytes(outBefore, folderBytes(out)), `the exported file and the passport folder unchanged (${outBefore.size} files)`)

    // ---------------- 6. a passport from another library
    log.push('6. another library')
    const r6 = await verify(file, { db: db2, projectRoot: root2 })
    check(r6.figure.statusText === 'Not in this library' && r6.panels.every((p) => p.statusText === 'Not in this library'), `figure and every panel: Not in this library (${show(r6.figure)})`)
    check(r6.summary === VERIFY_FILES_ONLY && r6.filesOnly && rowOf(r6.files, 'Exported file')?.status === 'matches', `"${r6.summary}"; the file checks still ran`)
    const r6b = await verify(file, { db: null, projectRoot: null })
    check(r6b.summary === VERIFY_FILES_ONLY, 'no library open: files only')

    // ---------------- 7. a changed display number
    log.push('7. changed display')
    const imgA = getImage(db, idA)!
    const oldMin = imgA.display_min!
    updateDisplay(db, idA, { min: oldMin + 100, max: imgA.display_max!, gamma: imgA.display_gamma ?? 1 })
    const r7 = await verify(file)
    const p7 = r7.panels.filter((p) => p.title.endsWith('blot A.tif'))
    check(p7.length === 2 && p7.every((p) => p.statusText === 'Changed since export' && p.details.includes(`Min ${oldMin} -> ${oldMin + 100}`)), `the two panels of A: ${p7.map(show).join(' / ')}`)
    check(p7.every((p) => p.details.some((d) => /Crop pixels match/.test(d))), 'their crop pixels still match (display is not pixels)')
    check(r7.panels.filter((p) => !p.title.endsWith('blot A.tif')).every((p) => p.status === 'matches') && r7.summary === '2 differences', `the other panels match; "${r7.summary}"`)
    updateDisplay(db, idA, { min: oldMin, max: imgA.display_max!, gamma: imgA.display_gamma ?? 1 })
    check((await verify(file)).summary === VERIFY_ALL_MATCH, 'Min set back: everything matches again')

    // ---------------- 8. Replace image after the export (Prompt 179 RN-6: the old image is an ordinary deleted image; the figure shows the new one)
    log.push('8. replaced after export')
    const rep = await replaceImage(db, root, { imageId: idA, filePath: tifA2, mode: 'keep' })
    check(rep.ok, `Replace image A (${JSON.stringify(rep).slice(0, 120)})`)
    check((db.prepare('SELECT COUNT(*) AS n FROM image_replacements').get() as { n: number }).n === 0, 'RN-4: no replacement record written')
    const r8 = await verify(file)
    const p8 = r8.panels.filter((p) => p.title.endsWith('blot A.tif'))
    check(
      p8.length === 2 && p8.every((p) => p.status !== 'matches' && p.details.includes('The image is in the Recycle Bin of this library.') && p.details.includes('The crop now shows another image.')),
      `RN-6: the image is in the Recycle Bin and the crop shows another image: ${p8.map(show).join(' / ')}`
    )
    check(rowOf(r8.files, 'Source 01')?.status === 'matches', 'the passport copy of the old file still matches its own record')
    check(undo(db) !== null && (await verify(file)).summary === VERIFY_ALL_MATCH, 'undo of the Replace: everything matches again')
    // a library replaced in place by a pre-179 Replace (same id, new hash, a record) - simulated by hand: old records are still read
    const hashA = (db.prepare('SELECT content_hash FROM images WHERE id = ?').get(idA) as { content_hash: string }).content_hash
    const replacedAt = '2026-12-01T09:00:00.000Z'
    db.prepare('UPDATE images SET content_hash = ? WHERE id = ?').run('f'.repeat(64), idA)
    db.prepare(
      `INSERT INTO image_replacements (id, image_id, replaced_at, old_file_name, old_sha256, new_file_name, new_sha256, positions, clamped_count)
       VALUES ('rec-old', ?, ?, 'blot A.tif', ?, 'blot A v2.tif', ?, 'kept', 0)`
    ).run(idA, replacedAt, hashA, 'f'.repeat(64))
    const want = `Source file replaced on ${replacementDateText(replacedAt)} after this export`
    const p8o = (await verify(file)).panels.filter((p) => p.title.endsWith('blot A.tif'))
    check(p8o.length === 2 && p8o.every((p) => p.statusText === want), `an old record: ${want}: ${p8o.map(show).join(' / ')}`)
    check(p8o.every((p) => !p.details.some((d) => /Crop pixels/.test(d))), 'no crop pixel comparison against a different file')
    // a source whose library file differs with NO replacement record: `Different source file`
    db.prepare('DELETE FROM image_replacements WHERE image_id = ?').run(idA)
    const r8b = await verify(file)
    check(r8b.panels.filter((p) => p.title.endsWith('blot A.tif')).every((p) => p.statusText === 'Different source file'), 'no record of the change: Different source file')
  } finally {
    db.close()
    db2.close()
    for (const d of [root, root2, src, out]) fs.rmSync(d, { recursive: true, force: true })
  }
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(async () => {
  try {
    await run()
    console.log(log.join('\n'))
    if (failures > 0) {
      console.log(`\n${failures} check(s) FAILED`)
      app.exit(1)
      return
    }
    console.log('\nAll checks passed')
    app.exit(0)
  } catch (error) {
    console.log(log.join('\n'))
    console.error(error)
    app.exit(1)
  }
})
