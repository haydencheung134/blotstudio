// Prompt 256 (spec Rev 319 RS-1) - Restore a missing stored original from the same original file, against a real temp library.
// Same file + stored file missing -> Restore writes byte-identical content under the readable name (Prompt 272 RN-1; the resolver finds it), rebuilds the
// renditions, changes no row and writes no history row. Stored file present -> the same-file message is unchanged and Restore refuses (never overwrites).
// A different file -> not restorable; the normal Replace still runs. An SVG import's stored PNG comes back from the SVG.
// Runs under Electron like the other DB scripts:
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-restore-missing-db.js
import { app } from 'electron'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import type Database from 'better-sqlite3'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { analyseReplacement, replaceImage } from '../src/main/db/replaceImageRepository'
import { generateRenditions } from '../src/main/import/generateRenditions'
import { sha256Stream } from '../src/main/import/hash'
import { rasterizeSvgToPng } from '../src/main/import/rasterizeSvg'
import { checkRestore, restoreImageFile, restoreRebuildCount, storedFileMissing } from '../src/main/storage/restoreOriginals'
import { hash12, renditionsRoot, resolveOriginalPathSync, versionedOriginalName } from '../src/main/storage/originalFiles'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const STAMP = '2026-01-01T00:00:00.000Z'

async function png(path: string, colour: { r: number; g: number; b: number }, noise = 0): Promise<void> {
  const buffer = await sharp({ create: { width: 40, height: 24, channels: 3, background: colour } }).png().toBuffer()
  writeFileSync(path, noise ? Buffer.concat([buffer, Buffer.alloc(noise)]) : buffer)
}

function insertImage(db: Database.Database, id: string, name: string, hash: string): void {
  db.prepare('INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES (?, NULL, ?, ?, 0, 0, ?, ?)').run(id, 'image', name, STAMP, STAMP)
  db.prepare(
    `INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, gamma, contrast, brightness, inverted, orientation, uploaded_at,
                         last_edited_at, pixel_format, display_min, display_max, display_gamma)
     VALUES (?, 'image/png', ?, 40, 24, 1, ?, 1, 1, 1, 0, 0, ?, ?, 'uchar', 0, 255, 1)`
  ).run(id, `${name}.png`, hash, STAMP, STAMP)
}

async function run(): Promise<void> {
  const prefix = process.env.BS_TEMP_PREFIX ?? 'bs'
  const root = mkdtempSync(join(tmpdir(), `${prefix}-restore-`))
  const files = mkdtempSync(join(tmpdir(), `${prefix}-restore-src-`))
  let db: Database.Database | null = null
  try {
    const originals = join(root, 'assets', 'originals')
    mkdirSync(originals, { recursive: true })
    db = openOrCreateProjectDatabase(root)
    const d = db
    const state = (): string => JSON.stringify([d.prepare('SELECT * FROM images ORDER BY id').all(), d.prepare('SELECT * FROM filesystem_items ORDER BY id').all()])
    const historyRows = (): number => (d.prepare('SELECT COUNT(*) AS n FROM history').get() as { n: number }).n

    // 1. a legacy-named image (imported after the v31 upgrade): <id>.png + renditions in renditions/<id>/
    const srcA = join(files, 'blot A.png')
    await png(srcA, { r: 210, g: 40, b: 40 })
    const hashA = await sha256Stream(srcA)
    const storedA = join(originals, 'IMGA.png')
    copyFileSync(srcA, storedA)
    await generateRenditions(storedA, root, 'IMGA')
    insertImage(d, 'IMGA', 'blot A', hashA)
    // the file vanishes (with its renditions, as the sweep removes them)
    rmSync(storedA)
    rmSync(renditionsRoot(root, 'IMGA'), { recursive: true, force: true })
    assert(storedFileMissing(d, root, 'IMGA'), 'setup: IMGA is missing its stored file')

    const before = state()
    const history = historyRows()
    const check = await checkRestore(d, root, 'IMGA', srcA)
    assert(check.restorable && check.storedMissing && check.imageName === 'blot A', `RS-1: the same original is restorable when the stored file is missing (${JSON.stringify(check)})`)
    const rebuildsBefore = restoreRebuildCount()
    const restored = await restoreImageFile(d, root, 'IMGA', srcA)
    // Prompt 272 (RN-1): every original written from now on, a restored one too, gets the readable `<file name> -- <id>.r<hash12>.<ext>` (was: the legacy name back)
    const readableA = `blot A -- ${versionedOriginalName('IMGA', hashA, '.png')}`
    assert(restored.ok && restored.fileName === readableA, `RS-1: Restore writes the readable name (${JSON.stringify(restored)})`)
    const restoredA = join(originals, readableA)
    assert(readFileSync(restoredA).equals(readFileSync(srcA)), 'RS-1: the restored file is byte-identical to the original')
    assert(resolveOriginalPathSync(root, 'IMGA', hashA) === restoredA && !storedFileMissing(d, root, 'IMGA'), 'RS-1: the resolver finds it again')
    assert(restoreRebuildCount() === rebuildsBefore + 1 && existsSync(join(renditionsRoot(root, 'IMGA'), `r${hash12(hashA)}`, 'preview.jpg')) && existsSync(join(renditionsRoot(root, 'IMGA'), `r${hash12(hashA)}`, 'display.jpg')), 'RS-1: renditions rebuilt as an import builds them (hash-keyed folder)')
    assert(state() === before && historyRows() === history, 'RS-1: no row changed and no history row written (no undo step)')
    assert(!readdirSync(originals).some((n) => n.includes('.tmp')), 'RS-1: no temporary file left behind')

    // 2. present file: the same-file message stays, Restore refuses and never overwrites
    const mtime = statSync(restoredA).mtimeMs
    const present = await checkRestore(d, root, 'IMGA', srcA)
    assert(!present.restorable && !present.storedMissing, 'present: not offered as a restore')
    const analysis = await analyseReplacement(d, root, 'IMGA', srcA)
    assert(analysis.ok && analysis.sameFile, 'present: Replace image still says it is the same file (sameFile)')
    const again = await restoreImageFile(d, root, 'IMGA', srcA)
    assert(!again.ok && statSync(restoredA).mtimeMs === mtime, 'present: Restore refuses and the stored file is untouched')

    // 3. a versioned image (renamed at the v31 upgrade) whose older version is still on disk: restored under its versioned name
    const srcB = join(files, 'blot B.png')
    await png(srcB, { r: 40, g: 200, b: 40 })
    const hashB = await sha256Stream(srcB)
    const olderB = join(files, 'blot B old.png')
    await png(olderB, { r: 40, g: 200, b: 40 }, 5)
    copyFileSync(olderB, join(originals, versionedOriginalName('IMGB', await sha256Stream(olderB), '.png')))
    insertImage(d, 'IMGB', 'blot B', hashB)
    assert(storedFileMissing(d, root, 'IMGB'), 'setup: IMGB (versioned) is missing its file for the current hash')
    const restoredB = await restoreImageFile(d, root, 'IMGB', srcB)
    const expectedB = `blot B -- ${versionedOriginalName('IMGB', hashB, '.png')}` // Prompt 272 (RN-1)
    assert(restoredB.ok && restoredB.fileName === expectedB && readFileSync(join(originals, expectedB)).equals(readFileSync(srcB)), `versioned: restored as ${expectedB} (${JSON.stringify(restoredB)})`)
    assert(existsSync(join(renditionsRoot(root, 'IMGB'), `r${hash12(hashB)}`, 'preview.jpg')), 'versioned: renditions rebuilt in the hash-keyed folder')

    // 4. a different file: not restorable; the normal Replace runs (a new image in the old one's place)
    const srcC = join(files, 'blot C.png')
    await png(srcC, { r: 40, g: 40, b: 210 })
    const hashC = await sha256Stream(srcC)
    copyFileSync(srcC, join(originals, 'IMGC.png'))
    insertImage(d, 'IMGC', 'blot C', hashC)
    rmSync(join(originals, 'IMGC.png'))
    const other = join(files, 'other.png')
    await png(other, { r: 120, g: 120, b: 20 })
    const differs = await checkRestore(d, root, 'IMGC', other)
    assert(!differs.restorable && differs.storedMissing, 'different file: not restorable')
    const refused = await restoreImageFile(d, root, 'IMGC', other)
    assert(!refused.ok && !existsSync(join(originals, 'IMGC.png')), 'different file: Restore refuses and writes nothing')
    const replaceAnalysis = await analyseReplacement(d, root, 'IMGC', other)
    assert(replaceAnalysis.ok && !replaceAnalysis.sameFile, 'different file: the Replace analysis is the normal one')
    const replaced = await replaceImage(d, root, { imageId: 'IMGC', filePath: other, mode: 'keep' })
    assert(replaced.ok, `different file: the normal Replace runs (${JSON.stringify(replaced)})`)

    // 5. an SVG import stored its PNG rasterisation (the row's hash is the SVG's): Restore from the SVG writes that PNG back
    const svg = join(files, 'drawing.svg')
    writeFileSync(svg, '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="20"><rect width="30" height="20" fill="#3060c0"/></svg>')
    const hashSvg = await sha256Stream(svg)
    insertImage(d, 'IMGSVG', 'drawing', hashSvg)
    const restoredSvg = await restoreImageFile(d, root, 'IMGSVG', svg)
    const svgName = `drawing -- ${versionedOriginalName('IMGSVG', hashSvg, '.png')}` // Prompt 272 (RN-1)
    assert(restoredSvg.ok && restoredSvg.fileName === svgName && readFileSync(join(originals, svgName)).equals(await rasterizeSvgToPng(readFileSync(svg))), 'SVG: the stored PNG comes back as the import wrote it')
  } finally {
    db?.close()
    rmSync(root, { recursive: true, force: true })
    rmSync(files, { recursive: true, force: true })
  }
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(run).then(
  () => {
    console.log('verify-restore-missing-db: all checks passed')
    app.quit()
  },
  (error) => {
    console.error(error)
    app.exit(1)
  }
)
