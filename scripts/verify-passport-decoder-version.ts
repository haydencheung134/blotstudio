// Prompt 239 (spec Rev 310 IR-4) - each panel records the decoder that made its pixels, and Verify tells a newer decoder from a changed figure. A SYNTHETIC library in a
// temp folder: a 32-bit float TIFF (the app's own reader, `tiff-float`) and a 16-bit TIFF (the image library, `sharp`).
//   1. the registry gives every instrument format and the float reader an integer version (1 today) and the comment that says when to bump it; passport.json records
//      `decoder: { id, version }` per panel (`sharp` with sharp's version for the 16-bit TIFF);
//   2. a test-only version bump with the same pixels changes nothing (Matches);
//   3. the decoded pixels change (the float cache rewritten: what a fixed decoder would produce) while the original file is the same: with the SAME decoder version Verify
//      says `Changed since export`; with the version bumped it says `Decoder updated since export (tiff-float decoder 1 -> 2); the stored settings match.`, which is not
//      counted as a difference;
//   4. an older passport without the field counts as version 1; 5. a real pixel change of the 16-bit original still says `Changed since export`.
//   npm run verify -- --lane 239 --only passport-decoder-version --timeout 300
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createBlankPanel } from '../src/main/db/figurePanelRepository'
import { getImage } from '../src/main/db/imageRepository'
import { resolveOriginalPath } from '../src/main/storage/originalFiles'
import { decodedPaths } from '../src/main/import/decodedRead'
import { writeFigureExport } from '../src/main/passport/exportWithPassport'
import { verifyPassport } from '../src/main/passport/verifyPassport'
import { currentDecoderVersion, overrideDecoderVersionForTest } from '../src/main/passport/decoderInfo'
import { DECODER_VERSIONS, INSTRUMENT_FORMATS } from '../src/main/import/formats/registry'
import { VERIFY_ALL_MATCH, verifyReportText, type PassportVerifyResult, type VerifyRow } from '../src/shared/passport/verifyTypes'
import type { PassportJson } from '../src/shared/passport/passportTypes'
import { addCrop, importOne, layoutOf, makeFloatTiff, makeTiff16, whitePng } from './helpers/passportLibrary'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const readJson = (p: string): PassportJson => JSON.parse(fs.readFileSync(p, 'utf8')) as PassportJson
const panel = (r: PassportVerifyResult, name: string): VerifyRow | undefined => r.panels.find((p) => p.title.startsWith(`${name} ·`))
const show = (row: VerifyRow | undefined): string => (row ? `${row.status}: ${row.statusText}${row.details.length ? ` [${row.details.join(' | ')}]` : ''}` : 'no row')
const DECODER_LINE = 'Decoder updated since export (tiff-float decoder 1 -> 2); the stored settings match.'

async function run(): Promise<void> {
  log.push('1. decoder ids and versions')
  const registry = fs.readFileSync(path.resolve('src/main/import/formats/registry.ts'), 'utf8')
  check(INSTRUMENT_FORMATS.every((f) => DECODER_VERSIONS[f.id] === 1) && DECODER_VERSIONS['tiff-float'] === 1, `every registered format and the float reader is version 1 (${Object.entries(DECODER_VERSIONS).map(([k, v]) => `${k} ${v}`).join(', ')})`)
  check(/BUMP THE VERSION whenever a change to a decoder can alter the decoded pixels/.test(registry), 'the registry says when to bump a version')
  check(currentDecoderVersion('sharp') === (sharp as unknown as { versions: { sharp: string } }).versions.sharp, `the image library's version is sharp's own (${currentDecoderVersion('sharp')})`)

  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-239-dec-'))
  const root = path.join(base, 'lib')
  const src = path.join(base, 'src')
  const out = path.join(base, 'out')
  for (const d of [root, src, out]) fs.mkdirSync(d, { recursive: true })
  const db = openOrCreateProjectDatabase(root)
  const verify = async (input: string): Promise<PassportVerifyResult> => {
    const o = await verifyPassport(input, { db, projectRoot: root })
    if (!o.ok) throw new Error(`verify refused: ${o.reason}`)
    return o.result
  }
  try {
    const fltFile = path.join(src, 'float scan.tif')
    makeFloatTiff(fltFile, 60, 40, (x, y) => 100 + x * 7.5 + y * 3.25)
    const t16File = path.join(src, 'scan 16.tif')
    await makeTiff16(t16File, 60, 40, (x, y) => 500 + x * 400 + y * 60)
    const idF = await importOne(db, root, fltFile, 'image/tiff')
    const id16 = await importOne(db, root, t16File, 'image/tiff')
    check(getImage(db, idF)!.pixel_format === 'float', 'the float TIFF is a float image')
    const fig = createBlankPanel(db, { parentId: null, title: 'Fig D', numLanes: 2, notes: '', tagNames: [] }).id
    addCrop(db, fig, 0, idF, { x: 10, y: 8, width: 24, height: 12, rotationDeg: 0 })
    addCrop(db, fig, 1, id16, { x: 12, y: 10, width: 24, height: 12, rotationDeg: 0 })
    const o = await writeFigureExport(db, root, { panelId: fig, filePath: path.join(out, 'Fig D.png'), format: 'png', data: await whitePng(), layout: layoutOf(db, fig), failedCropCells: 0, sourceChangedSinceLock: false, background: 'white', appVersion: '0.2.2', passportOn: true, libraryPassport: true })
    if (o.state !== 'written') throw new Error(`export failed: ${JSON.stringify(o)}`)
    const jsonPath = path.join(o.folderPath, 'passport.json')
    const json = readJson(jsonPath)
    const p1 = json.panels.find((p) => p.image.id === idF)
    const p2 = json.panels.find((p) => p.image.id === id16)
    check(p1?.decoder?.id === 'tiff-float' && p1.decoder.version === 1, `the float panel records { id: tiff-float, version: 1 } (${JSON.stringify(p1?.decoder)})`)
    check(p2?.decoder?.id === 'sharp' && p2.decoder.version === currentDecoderVersion('sharp'), `the 16-bit panel records the image library with its version (${JSON.stringify(p2?.decoder)})`)
    check(fs.readFileSync(path.join(o.folderPath, 'passport.html'), 'utf8').includes('tiff-float, version 1'), 'the readable report names the decoder of each panel')
    const fName = p1!.panel
    const sName = p2!.panel
    check((await verify(jsonPath)).summary === VERIFY_ALL_MATCH, 'untouched: Everything matches')

    log.push('2. a version bump alone (same pixels) changes nothing')
    overrideDecoderVersionForTest('tiff-float', 2)
    const r2 = await verify(jsonPath)
    check(r2.summary === VERIFY_ALL_MATCH && panel(r2, fName)?.statusText === 'Matches', `same pixels, newer decoder: ${show(panel(r2, fName))}`)
    overrideDecoderVersionForTest('tiff-float', null)

    log.push('3. the decoded pixels change, the original file does not')
    const f32 = decodedPaths(root, idF).f32Path
    check(fs.existsSync(f32), 'the float image has its decoded cache')
    const bytes = fs.readFileSync(f32)
    const values = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length))
    for (let i = 0; i < values.length; i++) values[i] = values[i] * 1.01 // what a corrected decoder might produce
    fs.writeFileSync(f32, Buffer.from(values.buffer))
    const same = await verify(jsonPath)
    check(panel(same, fName)?.status === 'changed' && panel(same, fName)?.statusText === 'Changed since export' && panel(same, fName)!.details.some((d) => d.startsWith('The crop pixels differ')), `same decoder version: ${show(panel(same, fName))}`)
    check(same.summary === '1 difference', `counted as a difference (${same.summary})`)
    overrideDecoderVersionForTest('tiff-float', 2)
    const bumped = await verify(jsonPath)
    check(panel(bumped, fName)?.status === 'decoder-updated' && panel(bumped, fName)?.statusText === DECODER_LINE, `newer decoder: ${show(panel(bumped, fName))}`)
    check(bumped.summary === VERIFY_ALL_MATCH && bumped.differences === 0, `not counted as a difference (${bumped.summary})`)
    check(verifyReportText(bumped).includes(DECODER_LINE), '`Copy report` carries the decoder line')
    check(bumped.files.every((r) => r.status === 'matches' || r.status === 'info'), 'the source files still match (the original was never touched)')

    log.push('4. an older passport without the decoder field counts as version 1')
    const oldFolder = path.join(root, 'passports', 'Fig D older passport')
    fs.mkdirSync(oldFolder)
    const old = readJson(jsonPath)
    for (const p of old.panels) delete p.decoder
    fs.writeFileSync(path.join(oldFolder, 'passport.json'), JSON.stringify(old, null, 2))
    const oldBumped = await verify(path.join(oldFolder, 'passport.json'))
    check(panel(oldBumped, fName)?.statusText === DECODER_LINE, `bumped: ${show(panel(oldBumped, fName))}`)
    check(panel(oldBumped, sName)?.statusText === 'Matches', `the image-library panel without the field is not called updated: ${show(panel(oldBumped, sName))}`)
    overrideDecoderVersionForTest('tiff-float', null)
    const oldSame = await verify(path.join(oldFolder, 'passport.json'))
    check(panel(oldSame, fName)?.statusText === 'Changed since export', `today's version 1: ${show(panel(oldSame, fName))}`)

    log.push('5. a real pixel change of the 16-bit original, same decoder version')
    const stored16 = await resolveOriginalPath(root, id16, getImage(db, id16)!.content_hash)
    await makeTiff16(path.join(base, 'swap.tif'), 60, 40, (x, y) => 900 + x * 380 + y * 70)
    fs.copyFileSync(path.join(base, 'swap.tif'), stored16)
    const real = await verify(jsonPath)
    check(panel(real, sName)?.statusText === 'Changed since export' && panel(real, sName)!.details.some((d) => d.startsWith('The crop pixels differ')), `16-bit original changed: ${show(panel(real, sName))}`)
    check(real.files.some((r) => r.title.startsWith('Source') && r.status === 'differs'), 'and its source file row says Differs')
  } finally {
    overrideDecoderVersionForTest('tiff-float', null)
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
  console.log(failures === 0 ? 'verify-passport-decoder-version: all checks passed' : `verify-passport-decoder-version: ${failures} FAILED`)
  app.exit(failures === 0 ? 0 : 1)
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(main)
