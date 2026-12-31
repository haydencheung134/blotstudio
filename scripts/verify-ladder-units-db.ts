// Prompt 333 (spec Rev 348 LD-5..LD-9) - the unit of an MW mark (schema v36), on SYNTHETIC libraries in temporary folders (never a user library):
//   the one formatter and the typed values; a v35 library with marks upgrades at open (`project.sqlite.pre-v36.bak`, every mark kDa, opening again a no-op); bp and nt marks
//   round-trip through create / read / undo / redo / channels / copy and paste of edits / a share write and add; a share made before units existed reads as kDa; one unit per
//   image; the AI estimate on a synthetic DNA image gives a bp value and `unit: 'bp'`; the Open Blot viewer's own copy of the formatter (viewer.js mwText) agrees.
// Prompt 335 (spec Rev 354 UN-1..UN-7, schema v37): kb beside bp (the same stored number, shown exactly); a v36 library upgrades at open (`project.sqlite.pre-v37.bak`); an image shows
//   one unit; bp <-> kb changes every mark of the image and its linked images in one undo step.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-ladder-units-db.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import Database from 'better-sqlite3'
import yauzl from 'yauzl'
import { openOrCreateProjectDatabase, PRE_V36_BACKUP_SUFFIX, PRE_V37_BACKUP_SUFFIX, projectDbPath } from '../src/main/db/connection'
import { SCHEMA_VERSION } from '../src/main/db/schema'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { createAnnotation } from '../src/main/db/annotationRepository'
import { handleImageOnImageDrop } from '../src/main/db/imageSetRepository'
import { createMwMark, listMwMarks, mwUnitOfImage, setMwImageUnit, setMwMarkChannelMembership, updateMwMarkValue } from '../src/main/db/mwMarkRepository'
import { captureEditSnapshot, pasteEditSnapshot } from '../src/main/db/editTransferRepository'
import { currentCommandSeq, redo, undo } from '../src/main/db/mutate'
import { createShare } from '../src/main/share/createShare'
import { addShare, closeShare, openShare } from '../src/main/share/addShare'
import { estimateKdaTool } from '../src/main/mcp/kdaTool'
import { asMwUnit, formatMwValue, parseMwValue, type MwUnit } from '../src/shared/mwUnits'
import { buildZip, type ZipSpec } from './helpers/zipBuilder'

const log: string[] = []
let failures = 0
function check(cond: unknown, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const roots: string[] = []
const tmp = (p: string): string => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), p))
  roots.push(d)
  return d
}
type Db = Database.Database
const version = (db: Db): number => Number(db.pragma('user_version', { simple: true }))
const hasUnit = (db: Db): boolean => (db.prepare('PRAGMA table_info(mw_marks)').all() as Array<{ name: string }>).some((c) => c.name === 'value_unit')
const hasUnitPosition = (db: Db): boolean => (db.prepare('PRAGMA table_info(figure_panels)').all() as Array<{ name: string }>).some((c) => c.name === 'mw_unit_position')
const errorOf = (fn: () => unknown): string => {
  try {
    fn()
    return ''
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}
const marksText = (db: Db, imageId: string): string => listMwMarks(db, imageId).map((m) => `${m.value_kda} ${m.value_unit}`).sort().join(', ')

async function importOne(db: Db, root: string, src: string, name: string, seed: number): Promise<string> {
  const f = path.join(src, `${name}.png`)
  const px = Buffer.alloc(200 * 200)
  for (let k = 0; k < px.length; k++) px[k] = (k * seed + 31) % 251
  await sharp(px, { raw: { width: 200, height: 200, channels: 1 } }).png().toFile(f)
  const r = await commitImport(db, root, [{ path: f, fileSizeBytes: fs.statSync(f).size, hash: await sha256Stream(f), mimeType: 'image/png' }], null)
  if (r.importedCount !== 1) throw new Error(`import failed: ${name}`)
  return r.imageIds[0]
}

function readZip(file: string): Promise<ZipSpec[]> {
  return new Promise((resolve, reject) => {
    const out: ZipSpec[] = []
    yauzl.open(file, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(err)
      zip.on('entry', (entry: yauzl.Entry) => {
        if (entry.fileName.endsWith('/')) return zip.readEntry()
        zip.openReadStream(entry, (e2, stream) => {
          if (e2 || !stream) return reject(e2)
          const parts: Buffer[] = []
          stream.on('data', (d: Buffer) => parts.push(d))
          stream.on('end', () => {
            out.push({ name: entry.fileName, data: Buffer.concat(parts) })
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

// this build's tables without the v37 column (as 0.3.12 wrote a library) and, for v35, without the v36 one (0.3.11)
function makeOld(dbFile: string, to: 35 | 36): void {
  const db = new Database(dbFile)
  db.exec('ALTER TABLE figure_panels DROP COLUMN mw_unit_position')
  if (to === 35) db.exec('ALTER TABLE mw_marks DROP COLUMN value_unit')
  db.pragma(`user_version = ${to}`)
  db.pragma('journal_mode = DELETE')
  db.close()
}

function formatter(): void {
  log.push('1. the formatter and typed values (LD-5)')
  const cases: Array<[number, MwUnit, string]> = [
    [500, 'bp', '500 bp'],
    [999, 'bp', '999 bp'],
    [1000, 'bp', '1000 bp'],
    [1500, 'bp', '1500 bp'],
    [1517, 'bp', '1517 bp'],
    [48500, 'bp', '48500 bp'],
    [500, 'kb', '0.5 kb'],
    [999, 'kb', '0.999 kb'],
    [1000, 'kb', '1 kb'],
    [1500, 'kb', '1.5 kb'],
    [1517, 'kb', '1.517 kb'],
    [10000, 'kb', '10 kb'],
    [48500, 'kb', '48.5 kb'],
    [6000, 'nt', '6000 nt'],
    [200, 'nt', '200 nt'],
    [50, 'kDa', '50 kDa'],
    [2.5, 'kDa', '2.5 kDa']
  ]
  for (const [v, u, want] of cases) check(formatMwValue(v, u) === want, `${v} ${u} -> ${formatMwValue(v, u)}`)
  check(formatMwValue(50, 'kDa', { bareKda: true }) === '50' && formatMwValue(1500, 'bp', { bareKda: true }) === '1500 bp' && formatMwValue(1500, 'kb', { bareKda: true }) === '1.5 kb' && formatMwValue(500, 'nt', { bareKda: true }) === '500 nt', 'labels: a kDa value is its number alone, bp, kb and nt always say their unit')
  const viewer = fs.readFileSync(path.resolve('src/main/openblot/viewer/viewer.js'), 'utf8')
  const body = /function mwText\(m\) \{([\s\S]*?)\n {2}\}/.exec(viewer)?.[1]
  const mwText = body ? (new Function('fmt', 'm', body) as (fmt: (n: number) => string, m: { kda: number; unit?: string }) => string) : null
  check(mwText !== null && cases.every(([v, u, want]) => mwText(String, { kda: v, ...(u === 'kDa' ? {} : { unit: u }) }) === want), 'the Open Blot viewer writes every one of these the same; a marker without a unit is kDa')
  check([undefined, null, '', 'mb', 'kDa'].every((v) => asMwUnit(v) === 'kDa') && asMwUnit('kb') === 'kb' && asMwUnit('bp') === 'bp' && asMwUnit('nt') === 'nt', 'a missing or unknown unit reads as kDa')
  const typed = (t: string, u: MwUnit): string => {
    const r = parseMwValue(t, u)
    return r ? `${r.value} ${r.unit}` : 'none'
  }
  check(typed('1500', 'bp') === '1500 bp' && typed('1.5', 'kb') === '1500 kb' && typed('1.5 kb', 'kDa') === '1500 kb' && typed('1.1kb', 'bp') === '1100 kb' && typed('1500 bp', 'kb') === '1500 bp' && typed('200 nt', 'kDa') === '200 nt' && typed('50', 'kDa') === '50 kDa', 'typed: a number is in the field\'s unit; `1.5 kb` is stored as 1500')
  check(typed('', 'bp') === 'none' && typed('abc', 'bp') === 'none' && typed('1.5 mb', 'bp') === 'none', 'typed text that is not a value is refused')
}

async function run(): Promise<void> {
  app.setPath('userData', tmp('bs-333-userdata-'))
  const src = tmp('bs-333-src-')
  formatter()

  log.push('2. a v35 and a v36 library upgrade at open (LD-6, UN-6)')
  const oldRoot = tmp('bs-333-old-')
  let db = openOrCreateProjectDatabase(oldRoot)
  check(SCHEMA_VERSION === 37 && version(db) === 37 && hasUnit(db) && hasUnitPosition(db), 'a fresh library is v37 with mw_marks.value_unit and figure_panels.mw_unit_position')
  const oldImage = await importOne(db, oldRoot, src, 'Old blot', 3)
  createMwMark(db, { imageId: oldImage, position: { x: 5, y: 20 }, annotationIds: [], valueKda: 70 })
  createMwMark(db, { imageId: oldImage, position: { x: 5, y: 60 }, annotationIds: [], valueKda: 35 })
  createMwMark(db, { imageId: oldImage, position: { x: 5, y: 90 }, annotationIds: [] })
  db.close()
  makeOld(projectDbPath(oldRoot), 35)
  db = openOrCreateProjectDatabase(oldRoot)
  const backup = `${projectDbPath(oldRoot)}${PRE_V36_BACKUP_SUFFIX}`
  check(path.basename(backup) === 'project.sqlite.pre-v36.bak' && fs.existsSync(backup), 'project.sqlite.pre-v36.bak was written')
  const bak = new Database(backup, { readonly: true })
  check(version(bak) === 35 && !hasUnit(bak) && (bak.prepare('SELECT COUNT(*) AS n FROM mw_marks').get() as { n: number }).n === 3, 'the backup is the v35 library with its three marks')
  bak.close()
  check(version(db) === 37 && marksText(db, oldImage) === '35 kDa, 70 kDa, null kDa', `v37, every mark kDa, values unchanged (${marksText(db, oldImage)})`)
  undo(db) // the last step before the upgrade (the empty mark), whose history has no unit
  redo(db)
  check(marksText(db, oldImage) === '35 kDa, 70 kDa, null kDa', 'undo and redo of a step recorded before the upgrade: the mark is back, kDa')
  db.close()
  const stamp = fs.statSync(backup).mtimeMs
  db = openOrCreateProjectDatabase(oldRoot)
  check(version(db) === 37 && fs.statSync(backup).mtimeMs === stamp, 'opening again changes nothing')
  db.close()
  const v36Root = tmp('bs-335-v36-')
  db = openOrCreateProjectDatabase(v36Root)
  const gelId = await importOne(db, v36Root, src, 'Old gel', 5)
  createMwMark(db, { imageId: gelId, position: { x: 5, y: 20 }, annotationIds: [], valueKda: 1500, valueUnit: 'bp' })
  createMwMark(db, { imageId: gelId, position: { x: 5, y: 60 }, annotationIds: [], valueKda: 500, valueUnit: 'bp' })
  db.close()
  makeOld(projectDbPath(v36Root), 36)
  db = openOrCreateProjectDatabase(v36Root)
  const backup37 = `${projectDbPath(v36Root)}${PRE_V37_BACKUP_SUFFIX}`
  check(path.basename(backup37) === 'project.sqlite.pre-v37.bak' && fs.existsSync(backup37) && !fs.existsSync(`${projectDbPath(v36Root)}${PRE_V36_BACKUP_SUFFIX}`), 'a v36 library: project.sqlite.pre-v37.bak was written, and no pre-v36 copy')
  const bak37 = new Database(backup37, { readonly: true })
  check(version(bak37) === 36 && !hasUnitPosition(bak37) && (bak37.prepare('SELECT COUNT(*) AS n FROM mw_marks').get() as { n: number }).n === 2, 'the copy is the v36 library with its two marks')
  bak37.close()
  check(version(db) === 37 && hasUnitPosition(db) && marksText(db, gelId) === '1500 bp, 500 bp', `v37, marks unchanged (${marksText(db, gelId)})`)
  db.close()

  const rootA = tmp('bs-333-libA-')
  const rootB = tmp('bs-333-libB-')
  const a = openOrCreateProjectDatabase(rootA)
  const b = openOrCreateProjectDatabase(rootB)
  try {
    log.push('3. bp and nt marks: create, read, undo, redo, channels')
    const dna = await importOne(a, rootA, src, 'DNA gel', 7)
    const rna = await importOne(a, rootA, src, 'RNA gel', 11)
    const blank = await importOne(a, rootA, src, 'Blank gel', 13)
    const protein = await importOne(a, rootA, src, 'Protein blot', 17)
    const dnaCrop = createAnnotation(a, { imageId: dna, tool: 'rectangle', geometry: { x: 20, y: 0, width: 100, height: 200, rotationDeg: 0 } }).id
    createMwMark(a, { imageId: dna, position: { x: 25, y: 50 }, annotationIds: [dnaCrop], valueKda: 2000, valueUnit: 'bp' })
    const low = createMwMark(a, { imageId: dna, position: { x: 25, y: 150 }, annotationIds: [dnaCrop], valueKda: 250, valueUnit: 'bp' })
    createMwMark(a, { imageId: rna, position: { x: 25, y: 40 }, annotationIds: [], valueKda: 6000, valueUnit: 'nt' })
    createMwMark(a, { imageId: protein, position: { x: 25, y: 40 }, annotationIds: [], valueKda: 50 })
    check(marksText(a, dna) === '2000 bp, 250 bp' && marksText(a, rna) === '6000 nt' && marksText(a, protein) === '50 kDa', 'created and read back (DNA stored in bp; no unit given = kDa)')
    check(mwUnitOfImage(a, dna) === 'bp' && mwUnitOfImage(a, rna) === 'nt' && mwUnitOfImage(a, protein) === 'kDa' && mwUnitOfImage(a, blank) === null, 'the unit of an image is that of its marks; none without marks')
    updateMwMarkValue(a, low.id, 500)
    check(marksText(a, dna) === '2000 bp, 500 bp', 'a new value alone keeps the unit')
    undo(a)
    check(marksText(a, dna) === '2000 bp, 250 bp', 'undo gives the old value in bp')
    redo(a)
    check(marksText(a, dna) === '2000 bp, 500 bp', 'redo')
    const passing = createMwMark(a, { imageId: blank, position: { x: 5, y: 5 }, annotationIds: [], valueKda: 1000, valueUnit: 'nt' })
    undo(a)
    redo(a)
    check(marksText(a, blank) === '1000 nt', 'a mark whose creation was undone and redone is still nt')
    updateMwMarkValue(a, passing.id, 1000, 'bp')
    check(marksText(a, blank) === '1000 bp', 'the unit of a lone mark can be changed')
    undo(a)
    undo(a)
    check(marksText(a, blank) === '' && mwUnitOfImage(a, blank) === null, 'undone to no mark')
    const c1 = await importOne(a, rootA, src, 'Chan 1', 19)
    const c2 = await importOne(a, rootA, src, 'Chan 2', 23)
    if (!handleImageOnImageDrop(a, c2, c1).ok) throw new Error('set not made')
    const both = createMwMark(a, { imageId: c1, position: { x: 5, y: 5 }, annotationIds: [], valueKda: 1500, valueUnit: 'bp' })
    check(marksText(a, c1) === '1500 bp' && marksText(a, c2) === '1500 bp', 'an image set: every channel has the unit')
    setMwMarkChannelMembership(a, [both.id], c2, false)
    setMwMarkChannelMembership(a, [both.id], c2, true)
    check(marksText(a, c2) === '1500 bp', 'a channel switched off and on again gets the value with its unit')

    log.push('3b. kb and bp on one image (UN-3..UN-5)')
    const gel = await importOne(a, rootA, src, 'kb gel', 29)
    createMwMark(a, { imageId: gel, position: { x: 5, y: 10 }, annotationIds: [], valueKda: 3000, valueUnit: 'kb' })
    const small = createMwMark(a, { imageId: gel, position: { x: 5, y: 90 }, annotationIds: [], valueKda: 517, valueUnit: 'kb' })
    check(marksText(a, gel) === '3000 kb, 517 kb' && mwUnitOfImage(a, gel) === 'kb', 'kb marks read back: the number stays in bp')
    undo(a)
    redo(a)
    check(marksText(a, gel) === '3000 kb, 517 kb', 'undo and redo keep kb')
    createMwMark(a, { imageId: gel, position: { x: 5, y: 60 }, annotationIds: [], valueKda: 1000, valueUnit: 'bp' })
    check(marksText(a, gel) === '1000 kb, 3000 kb, 517 kb', 'a size from a bp ladder on a kb image is a kb mark')
    const seq = currentCommandSeq(a)
    setMwImageUnit(a, gel, 'bp')
    check(marksText(a, gel) === '1000 bp, 3000 bp, 517 bp' && currentCommandSeq(a) === seq + 1, 'kb -> bp: every mark of the image, no stored number changed, one undo step')
    undo(a)
    check(marksText(a, gel) === '1000 kb, 3000 kb, 517 kb', 'one undo brings all back')
    redo(a)
    createMwMark(a, { imageId: gel, position: { x: 5, y: 30 }, annotationIds: [], valueKda: 2000, valueUnit: 'kb' })
    check(marksText(a, gel) === '1000 bp, 2000 bp, 3000 bp, 517 bp', 'a mark from a kb ladder on a bp image becomes bp')
    updateMwMarkValue(a, small.id, 500, 'kb')
    check(marksText(a, gel) === '1000 bp, 2000 bp, 3000 bp, 500 bp', 'a typed `0.5 kb` on a bp image is 500 bp')
    const full = marksText(a, gel)
    const errors = [
      errorOf(() => createMwMark(a, { imageId: gel, position: { x: 5, y: 40 }, annotationIds: [], valueKda: 50 })),
      errorOf(() => updateMwMarkValue(a, small.id, 50, 'kDa')),
      errorOf(() => updateMwMarkValue(a, small.id, 50, 'nt')),
      errorOf(() => setMwImageUnit(a, gel, 'kDa')),
      errorOf(() => setMwImageUnit(a, gel, 'nt'))
    ]
    check(errors.every((e) => e === 'This image has bp marks') && marksText(a, gel) === full, `kDa and nt are refused there, nothing written (${[...new Set(errors)].join(' | ')})`)
    const s1 = await importOne(a, rootA, src, 'Set gel 1', 31)
    const s2 = await importOne(a, rootA, src, 'Set gel 2', 37)
    if (!handleImageOnImageDrop(a, s2, s1).ok) throw new Error('set not made')
    createMwMark(a, { imageId: s1, position: { x: 5, y: 5 }, annotationIds: [], valueKda: 1500, valueUnit: 'bp' })
    createMwMark(a, { imageId: s1, position: { x: 5, y: 50 }, annotationIds: [], valueKda: 500, valueUnit: 'bp' })
    setMwImageUnit(a, s2, 'kb')
    check(marksText(a, s1) === '1500 kb, 500 kb' && marksText(a, s2) === '1500 kb, 500 kb', 'the linked channel changes with it')
    undo(a)
    check(marksText(a, s1) === '1500 bp, 500 bp' && marksText(a, s2) === '1500 bp, 500 bp', 'and back with one undo')
    const lone = await importOne(a, rootA, src, 'Lone gel', 41)
    const loneMark = createMwMark(a, { imageId: lone, position: { x: 5, y: 5 }, annotationIds: [] })
    updateMwMarkValue(a, loneMark.id, 1500, 'kb')
    check(marksText(a, lone) === '1500 kb', 'on an image without values the typed unit becomes the image\'s')
    setMwImageUnit(a, lone, 'kDa')
    check(marksText(a, lone) === '1.5 kDa', 'another family while only one mark has a value: allowed, the number shown stays')
    undo(a)

    log.push('4. copy and paste of edits')
    const items = { crops: false, marks: true, regions: false, adjustments: false, orientation: false, channelAppearance: false, imageTags: false, imageResolution: false }
    const paste = (from: string, to: string): ReturnType<typeof pasteEditSnapshot> => {
      const snapshot = JSON.parse(JSON.stringify(captureEditSnapshot(a, 'image', from)))
      return pasteEditSnapshot(a, { snapshot, targetId: to, items, mode: 'keep' })
    }
    const ok = paste(dna, blank)
    check(ok.ok && marksText(a, blank) === '2000 bp, 500 bp', `the copied marks keep bp (${ok.ok ? marksText(a, blank) : ok.error})`)
    undo(a)
    check(marksText(a, blank) === '', 'one undo removes them')
    const kbPaste = paste(lone, blank)
    check(kbPaste.ok && marksText(a, blank) === '1500 kb', `copied kb marks stay kb (${kbPaste.ok ? marksText(a, blank) : kbPaste.error})`)
    undo(a)
    const mixPaste = paste(lone, dna)
    check(mixPaste.ok && marksText(a, dna) === '1500 bp, 2000 bp, 500 bp', `onto a bp image they become bp (${mixPaste.ok ? marksText(a, dna) : mixPaste.error})`)
    undo(a)
    const before = marksText(a, protein)
    const refused = paste(dna, protein)
    check(!refused.ok && /has kDa marks and the copied ones are in bp/.test(refused.error) && marksText(a, protein) === before, `onto an image with kDa marks: refused (${refused.ok ? 'pasted' : refused.error})`)
    const oldSnapshot = JSON.parse(JSON.stringify(captureEditSnapshot(a, 'image', protein))) as { images: Array<{ marks: Array<{ valueUnit?: string }> }> }
    for (const m of oldSnapshot.images[0].marks) delete m.valueUnit
    const oldPaste = pasteEditSnapshot(a, { snapshot: oldSnapshot as never, targetId: blank, items, mode: 'keep' })
    check(oldPaste.ok && marksText(a, blank) === '50 kDa', 'copied edits without a unit read as kDa')
    undo(a)

    log.push('5. a share written and added; a share from before units')
    const out = tmp('bs-333-out-')
    const share = await createShare(a, rootA, { target: { kind: 'images', imageIds: [dna, rna, protein, lone], name: 'Gels' }, folder: out, figures: [], includeNames: false, everyChannel: true, zip: false, withoutMissing: false, appVersion: '0.3.12-test', pdfPageSize: 'figure', background: 'white' })
    const addFrom = async (p: string): Promise<string[]> => {
      const opened = await openShare(p)
      try {
        const added = await addShare(b, rootB, opened, { intoFolderId: null })
        return added.imageIds.map((id) => marksText(b, id)).sort()
      } finally {
        await closeShare(opened.token)
      }
    }
    const got = await addFrom(share.folderPath)
    check(got.join(' | ') === '1500 kb | 2000 bp, 500 bp | 50 kDa | 6000 nt', `added with their units (${got.join(' | ')})`)
    undo(b)
    const shareFile = path.join(share.folderPath, fs.readdirSync(share.folderPath).find((f) => f.endsWith('.blotshare'))!)
    const entries = await readZip(shareFile)
    const dbEntry = entries.find((e) => e.name.endsWith('project.sqlite'))!
    const work = path.join(tmp('bs-333-oldshare-'), 'project.sqlite')
    fs.writeFileSync(work, dbEntry.data)
    makeOld(work, 35)
    dbEntry.data = fs.readFileSync(work)
    fs.writeFileSync(shareFile, buildZip(entries))
    const old = await addFrom(share.folderPath)
    check(old.join(' | ') === '1500 kDa | 2000 kDa, 500 kDa | 50 kDa | 6000 kDa', `the same share as a v35 app wrote it (no unit): every mark kDa (${old.join(' | ')})`)

    log.push('6. the AI estimate on a DNA image (LD-9)')
    const lib = { db: a, root: rootA, name: 'A' }
    const e = estimateKdaTool(lib, { cropId: dnaCrop, heightsPx: [100, 50] }) as { unit: string; method: string; estimates: Array<{ estimatedKda: number; unit: string; estimatedSize: string }> }
    check(e.unit === 'bp' && e.estimates[0].unit === 'bp' && Math.abs(e.estimates[0].estimatedKda - 1000) < 1e-6 && e.estimates[0].estimatedSize === '1000 bp' && e.estimates[1].estimatedKda === 2000, `half way between 2000 and 500 bp: ${e.estimates[0].estimatedKda} ${e.estimates[0].unit} (${e.estimates[0].estimatedSize})`)
    check(!/kDa/.test(e.method) && /bp/.test(e.method), `the method names bp: ${e.method}`)
    check([a, b].every((d) => d.pragma('integrity_check', { simple: true }) === 'ok' && (d.prepare('PRAGMA foreign_key_check').all() as unknown[]).length === 0), 'both libraries pass the integrity and foreign-key checks')
  } finally {
    a.close()
    b.close()
  }
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(async () => {
  try {
    await run()
  } catch (error) {
    failures++
    log.push(`  FAIL threw: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
  }
  for (const d of roots) {
    try {
      fs.rmSync(d, { recursive: true, force: true })
    } catch {
      // Electron still holds its userData files: the temporary folder stays
    }
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-ladder-units-db: all checks passed' : `verify-ladder-units-db: ${failures} FAILED`)
  app.exit(failures === 0 ? 0 : 1)
})
