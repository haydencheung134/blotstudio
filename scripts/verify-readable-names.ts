// Prompt 272 (spec Rev 326 RN-1..RN-3) - readable stored names, against real temp libraries (no window):
//   1. the readable part: Windows-illegal characters and trailing dots replaced by `_`, at most 60 characters cut at a word boundary; both name forms parse;
//   2. an import stores `<readable> -- <imageId>.r<hash12>.<ext>`; a long library path shortens the readable part (240 characters), a 230-character one drops it, and
//      the import never fails over a name;
//   3. every consumer still finds the file: open (resolver, tone-mapped picture), Replace image, Restore, the originals sweep, a review package round trip;
//   4. RN-2: a synthetic library of legacy and versioned files (with a companion) is renamed, the log is written first, every file still resolves; a forced failure
//      stops with the RN-2 message and leaves everything working; the refusals (another database copy, paused, view only).
//   npm run verify -- --lane 272 --only readable-names --timeout 300
import { app } from 'electron'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import type Database from 'better-sqlite3'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { getToneMappedDataUrl, getImage } from '../src/main/db/imageRepository'
import { replaceImage } from '../src/main/db/replaceImageRepository'
import { restoreImageFile } from '../src/main/storage/restoreOriginals'
import { sweepUnreachableOriginals } from '../src/main/storage/originalsSweep'
import { createAnnotation } from '../src/main/db/annotationRepository'
import { createBlankPanel, insertCropIntoCell } from '../src/main/db/figurePanelRepository'
import { createReviewPackage } from '../src/main/reviewPackage/createPackage'
import { unpackReviewPackage } from '../src/main/reviewPackage/openPackage'
import { hash12, MAX_STORED_PATH, originalsDir, parseVersionedName, readableOriginalName, readablePart, resolveOriginalPathSync, versionedOriginalName } from '../src/main/storage/originalFiles'
import { planReadableRename, readableRenameRefusal, RENAME_LOG_PREFIX, runReadableRename } from '../src/main/storage/readableRename'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const STAMP = '2026-01-01T00:00:00.000Z'
const ID = '0f8fad5b-d9cb-469f-a165-70867728950e'
const HASH = 'ab'.repeat(32)

async function png(file: string, colour: { r: number; g: number; b: number }, width = 60, height = 40): Promise<void> {
  writeFileSync(file, await sharp({ create: { width, height, channels: 3, background: colour } }).png().toBuffer())
}

async function importOne(db: Database.Database, root: string, file: string): Promise<string> {
  const { statSync } = await import('node:fs')
  const result = await commitImport(db, root, [{ path: file, fileSizeBytes: statSync(file).size, hash: await sha256Stream(file), mimeType: 'image/png' }], null)
  assert(result.importedCount === 1, `imported ${path.basename(file)} (${JSON.stringify(result.failed)})`)
  return result.imageIds[0]
}

const storedNameOf = (db: Database.Database, root: string, id: string): string | null => {
  const row = getImage(db, id)!
  const found = resolveOriginalPathSync(root, id, row.content_hash)
  return found ? path.basename(found) : null
}

function insertImage(db: Database.Database, id: string, name: string, hash: string, ext = 'png'): void {
  db.prepare('INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES (?, NULL, ?, ?, 0, 0, ?, ?)').run(id, 'image', name, STAMP, STAMP)
  db.prepare(
    `INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, gamma, contrast, brightness, inverted, orientation, uploaded_at,
                         last_edited_at, pixel_format, display_min, display_max, display_gamma)
     VALUES (?, 'image/png', ?, 40, 24, 1, ?, 1, 1, 1, 0, 0, ?, ?, 'uchar', 0, 255, 1)`
  ).run(id, `${name}.${ext}`, hash, STAMP, STAMP)
}

async function run(): Promise<void> {
  // ---------------------------------------------------------------- 1. the readable part (pure)
  assert(readablePart('a<b>c:d"e|f?g*h.tif') === 'a_b_c_d_e_f_g_h', `illegal characters -> _ (${readablePart('a<b>c:d"e|f?g*h.tif')})`)
  assert(readablePart('scan 1..png') === 'scan 1_', `trailing dots -> _ (${readablePart('scan 1..png')})`)
  const long = 'Western blot of HEK293 lysates anti-GAPDH exposure 30 seconds membrane two.tif'
  const cut = readablePart(long)
  assert(cut.length <= 60 && long.startsWith(cut) && long[cut.length] === ' ', `60 characters, cut at a word boundary (${cut.length}: "${cut}")`)
  assert(readablePart('x'.repeat(80) + '.png').length === 60, 'one word longer than 60: a hard cut')
  assert(readablePart('   .png') === '', 'nothing readable left: no readable part')
  const plain = versionedOriginalName(ID, HASH, '.TIF')
  assert(plain === `${ID}.r${hash12(HASH)}.tif`, 'the versioned name is unchanged')
  const readable = `Blot 2026.12.21 -- left -- ${plain}`
  assert(JSON.stringify(parseVersionedName(readable)) === JSON.stringify({ imageId: ID, hash12: hash12(HASH), readable: 'Blot 2026.12.21 -- left', ext: '.tif' }), `the readable form parses (dots and " -- " in the readable part): ${JSON.stringify(parseVersionedName(readable))}`)
  assert(parseVersionedName(plain)?.imageId === ID && parseVersionedName(plain)?.readable === null, 'the versioned form still parses')
  assert(parseVersionedName(`${ID}.png`) === null, 'the legacy form is not versioned')

  const prefix = process.env.BS_TEMP_PREFIX ?? 'bs'
  const base = mkdtempSync(path.join(tmpdir(), `${prefix}-272-names-`))
  const files = path.join(base, 'src')
  mkdirSync(files, { recursive: true })
  const opened: Database.Database[] = []
  try {
    // ---------------------------------------------------------------- 2. imports
    const root = path.join(base, 'Library')
    const db = openOrCreateProjectDatabase(root)
    opened.push(db)
    const srcA = path.join(files, `${long.replace(/\.tif$/, '')}.png`)
    await png(srcA, { r: 200, g: 60, b: 60 })
    const idA = await importOne(db, root, srcA)
    const nameA = storedNameOf(db, root, idA)
    const parsedA = nameA ? parseVersionedName(nameA) : null
    assert(parsedA && parsedA.imageId === idA && parsedA.hash12 === hash12(getImage(db, idA)!.content_hash) && parsedA.readable === readablePart(srcA), `an import gets the readable form (${nameA})`)
    assert(nameA === `${readablePart(srcA)} -- ${idA}.r${hash12(getImage(db, idA)!.content_hash)}.png`, 'exactly `<readable> -- <id>.r<hash12>.<ext>`')

    // a long library path: the readable part is shortened so the full path stays within 240 characters
    const deepRoot = path.join(base, 'd'.repeat(Math.max(10, 140 - base.length - 1)))
    const deepDb = openOrCreateProjectDatabase(deepRoot)
    opened.push(deepDb)
    const idDeep = await importOne(deepDb, deepRoot, srcA)
    const deepName = storedNameOf(deepDb, deepRoot, idDeep)!
    const deepFull = path.join(originalsDir(deepRoot), deepName)
    assert(deepFull.length <= MAX_STORED_PATH && parseVersionedName(deepName)?.imageId === idDeep, `a long library path: ${deepFull.length} <= 240 characters (${deepName})`)
    assert((parseVersionedName(deepName)?.readable ?? '').length < readablePart(srcA).length, 'the readable part was shortened first')

    // a 230-character library path: no room for a readable part, the plain versioned name (the name decision only: past Windows' 260-character limit the
    // picture library (sharp) cannot open any stored file, whatever its name - reported as an open defect, not a naming question)
    let farRoot = base
    while (farRoot.length < 230) farRoot = path.join(farRoot, 'f'.repeat(Math.min(40, 230 - farRoot.length - 1)))
    assert(farRoot.length >= 229 && farRoot.length <= 231, `the library path is 230 characters (${farRoot.length})`)
    assert(readableOriginalName(originalsDir(farRoot), srcA, ID, HASH, '.png') === versionedOriginalName(ID, HASH, '.png'), 'a 230-character library path: the plain versioned name (never a failure over a name)')

    // ---------------------------------------------------------------- 3. every consumer finds the file
    const picture = await getToneMappedDataUrl(db, root, idA, 'preview')
    assert(picture.startsWith('data:image/png;base64,') && picture.length > 100, 'open: the image is drawn from its readable stored file')
    // Replace image: the new file is imported (readable) and the old image goes to the Recycle Bin
    const srcB = path.join(files, 'Second exposure 60s.png')
    await png(srcB, { r: 60, g: 60, b: 200 })
    const replaced = await replaceImage(db, root, { imageId: idA, filePath: srcB, mode: 'keep' })
    assert(replaced.ok, `Replace image works on a readable original (${replaced.ok ? '' : replaced.reason})`)
    const idB = replaced.ok ? replaced.newImageId : ''
    assert(storedNameOf(db, root, idB)?.startsWith('Second exposure 60s -- ') === true, `the replacement is stored readable (${storedNameOf(db, root, idB)})`)
    assert(storedNameOf(db, root, idA) === nameA, 'the replaced image keeps its file (undo needs it)')
    // Restore: the stored file goes missing, then comes back under a readable name the resolver finds
    rmSync(path.join(originalsDir(root), storedNameOf(db, root, idB)!))
    assert(storedNameOf(db, root, idB) === null, 'the stored file is missing')
    const restored = await restoreImageFile(db, root, idB, srcB)
    assert(restored.ok && storedNameOf(db, root, idB) === restored.fileName && restored.fileName.startsWith('Second exposure 60s -- '), `Restore writes the readable name (${restored.ok ? restored.fileName : restored.reason})`)
    assert(readFileSync(path.join(originalsDir(root), restored.ok ? restored.fileName : '')).equals(readFileSync(srcB)), 'Restore: byte-identical')
    // the sweep: an unreferenced readable version is removed with its renditions; referenced readable files stay
    const stray = `Old scan -- ${idB}.r${hash12('cd'.repeat(32))}.png`
    copyFileSync(srcB, path.join(originalsDir(root), stray))
    const swept = sweepUnreachableOriginals(db, root)
    assert(swept.deleted.includes(stray) && !existsSync(path.join(originalsDir(root), stray)), `the sweep reads readable names (${swept.deleted.join(', ') || swept.skipped})`)
    assert(storedNameOf(db, root, idA) === nameA && storedNameOf(db, root, idB) !== null, 'the sweep kept the referenced readable originals')
    // a review package round trip: the readable file goes in unchanged and is found in the package
    const crop = createAnnotation(db, { imageId: idB, tool: 'rectangle', geometry: { x: 5, y: 5, width: 30, height: 20, rotationDeg: 0 } }).id
    const panel = createBlankPanel(db, { parentId: null, title: 'Readable figure', numLanes: 3, notes: '', tagNames: [] }).id
    const cell = db.prepare('SELECT fc.id FROM figure_cells fc JOIN figure_rows fr ON fr.id = fc.row_id WHERE fr.panel_id = ? AND fc.column_start = 1 ORDER BY fr.row_order LIMIT 1').get(panel) as { id: string }
    const widths = JSON.parse((db.prepare('SELECT column_widths_json FROM figure_panels WHERE id = ?').get(panel) as { column_widths_json: string }).column_widths_json) as number[]
    insertCropIntoCell(db, cell.id, crop, widths[1])
    const packagePath = path.join(base, 'made', 'Readable.blotreview')
    mkdirSync(path.dirname(packagePath), { recursive: true })
    const stub = new Uint8Array(await sharp({ create: { width: 30, height: 20, channels: 3, background: '#ffffff' } }).png().toBuffer())
    await createReviewPackage(db, root, {
      filePath: packagePath,
      albumId: null,
      figures: [{ panelId: panel, title: 'Readable figure', png: stub, svg: '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="20"/>', layout: { scale: 3, bleedLeft: 0, bleedTop: 0, widthPx: 90, heightPx: 60, crops: [], mwLabels: [] }, failedCropCells: 0, sourceChangedSinceLock: false }],
      appVersion: '0.3.4'
    })
    const un = await unpackReviewPackage(packagePath, path.join(base, 'review-cache'))
    const packed = readdirSync(originalsDir(un.libraryRoot))
    assert(packed.includes(storedNameOf(db, root, idB)!), `the package holds the readable stored file unchanged (${packed.join(', ')})`)
    const packDb = openOrCreateProjectDatabase(un.libraryRoot, { backup: false })
    opened.push(packDb)
    assert(resolveOriginalPathSync(un.libraryRoot, idB, getImage(db, idB)!.content_hash) !== null && (await getToneMappedDataUrl(packDb, un.libraryRoot, idB, 'preview')).length > 100, 'opened package: the readable original is found and drawn')

    // ---------------------------------------------------------------- 4. RN-2 the one-off rename
    const makeLegacyLibrary = async (name: string): Promise<{ lib: string; ldb: Database.Database; ids: string[] }> => {
      const lib = path.join(base, name)
      const ldb = openOrCreateProjectDatabase(lib)
      opened.push(ldb)
      const dir = originalsDir(lib)
      mkdirSync(dir, { recursive: true })
      const ids: string[] = []
      for (const [i, label] of ['Gel one', 'Blot: two', 'Scan three'].entries()) {
        const file = path.join(files, `${name}-${i}.png`)
        await png(file, { r: 40 * i, g: 120, b: 80 })
        const hash = await sha256Stream(file)
        const id = `${name.toUpperCase()}${i}`
        insertImage(ldb, id, label, hash)
        // 0: legacy `<id>.png`; 1: versioned `<id>.r<h>.png` plus an older version; 2: legacy with a `.chan` companion
        if (i === 1) {
          copyFileSync(file, path.join(dir, versionedOriginalName(id, hash, '.png')))
          copyFileSync(file, path.join(dir, versionedOriginalName(id, 'ef'.repeat(32), '.png')))
        } else copyFileSync(file, path.join(dir, `${id}.png`))
        if (i === 2) writeFileSync(path.join(dir, `${id}.chan`), '0')
        ids.push(id)
      }
      return { lib, ldb, ids }
    }
    const allResolve = (lib: string, ldb: Database.Database, ids: string[]): boolean => ids.every((id) => resolveOriginalPathSync(lib, id, getImage(ldb, id)!.content_hash) !== null)

    const one = await makeLegacyLibrary('rename')
    const plan = planReadableRename(one.ldb, one.lib)
    assert(plan.entries.length === 5, `the plan renames 2 legacy, 2 versioned and 1 companion (${JSON.stringify(plan.entries)})`)
    assert(plan.entries.every((e) => parseVersionedName(e.to)?.readable !== null), 'every new name is in the readable form')
    assert(plan.entries.find((e) => e.from === 'RENAME2.chan')?.to === plan.entries.find((e) => e.from === 'RENAME2.png')!.to.replace(/\.png$/, '.chan'), 'a companion keeps the stem of its original')
    assert(plan.entries.filter((e) => e.from.startsWith('RENAME1.')).every((e) => e.to.startsWith('Blot_ two -- RENAME1.r')), 'the readable part comes from the original file name (illegal `:` replaced)')
    const done = runReadableRename(one.ldb, one.lib, plan)
    assert(done.ok && done.renamed === 5 && done.logName !== null, `all renamed (${done.message})`)
    const logs = readdirSync(originalsDir(one.lib)).filter((n) => n.startsWith(RENAME_LOG_PREFIX))
    assert(logs.length === 1 && /^rename-log-\d{4}-\d{2}-\d{2} \d{4}\.json$/.test(logs[0]), `the rename log is named rename-log-<YYYY-MM-DD HHmm>.json (${logs.join(', ')})`)
    const log = JSON.parse(readFileSync(path.join(originalsDir(one.lib), logs[0]), 'utf8')) as { renames: Array<{ old: string; new: string }> }
    assert(log.renames.length === 5 && log.renames.every((r) => existsSync(path.join(originalsDir(one.lib), r.new)) && !existsSync(path.join(originalsDir(one.lib), r.old))), 'the log lists old -> new for every file')
    assert(allResolve(one.lib, one.ldb, one.ids), 'every image still finds its stored file after the rename')
    assert(planReadableRename(one.ldb, one.lib).entries.length === 0, 'a second run has nothing to rename (the log is never renamed)')

    // a forced failure stops at once with the RN-2 message; the log was written first; every file still works
    const two = await makeLegacyLibrary('stop')
    const plan2 = planReadableRename(two.ldb, two.lib)
    const stopped = runReadableRename(two.ldb, two.lib, plan2, { failAt: 2 })
    const expected = `Renamed 2 of ${plan2.entries.length}; ${plan2.entries[2].from} could not be renamed: the file is in use. The rest keep their old names and still work.`
    assert(!stopped.ok && stopped.message === expected, `the stop message (${stopped.message})`)
    assert(readdirSync(originalsDir(two.lib)).some((n) => n.startsWith(RENAME_LOG_PREFIX)), 'the log was written before the first rename')
    assert(existsSync(path.join(originalsDir(two.lib), plan2.entries[2].from)) && existsSync(path.join(originalsDir(two.lib), plan2.entries[1].to)), 'renamed files have new names, the rest keep their old ones')
    assert(allResolve(two.lib, two.ldb, two.ids), 'after a stop every image still finds its stored file (both forms)')

    // refusals: another database copy in the folder, paused, view only
    assert(readableRenameRefusal(two.lib, { viewOnly: false, paused: false }) === null, 'allowed normally')
    assert(readableRenameRefusal(two.lib, { viewOnly: true, paused: false }) !== null && readableRenameRefusal(two.lib, { viewOnly: false, paused: true }) !== null, 'refused while view only or paused')
    writeFileSync(path.join(two.lib, 'project-OTHERPC.sqlite'), 'x')
    const refused = readableRenameRefusal(two.lib, { viewOnly: false, paused: false })
    assert(refused !== null && refused.includes('project-OTHERPC.sqlite'), `refused with another project*.sqlite in the folder (${refused})`)
  } finally {
    for (const d of opened) {
      try {
        d.close()
      } catch {
        // closed already
      }
    }
    rmSync(base, { recursive: true, force: true })
  }
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(run).then(
  () => {
    console.log('verify-readable-names: all checks passed')
    app.quit()
  },
  (error) => {
    console.error(error)
    app.exit(1)
  }
)
