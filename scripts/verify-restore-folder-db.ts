// Prompt 256 (spec Rev 319 RS-3) - Settings > Storage `Restore from a folder` against a real temp library: every file directly in the folder (not
// subfolders) whose SHA-256 matches a missing image restores it (every image sharing that content); non-matching and duplicate files restore nothing more; an
// image whose stored file is present is skipped (never overwritten); the Recycle Bin is not counted; cancelling stops between files; the summary text.
// Runs under Electron like the other DB scripts:
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-restore-folder-db.js
import { app } from 'electron'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import sharp from 'sharp'
import type Database from 'better-sqlite3'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { sha256Stream } from '../src/main/import/hash'
import { missingSummary, restoreFromFolder } from '../src/main/storage/restoreOriginals'
import { restoreSummaryText } from '../src/shared/restoreTypes'
import { resolveOriginalPathSync } from '../src/main/storage/originalFiles'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const STAMP = '2026-01-01T00:00:00.000Z'

async function png(path: string, colour: { r: number; g: number; b: number }, noise = 0): Promise<string> {
  const buffer = await sharp({ create: { width: 32, height: 20, channels: 3, background: colour } }).png().toBuffer()
  writeFileSync(path, noise ? Buffer.concat([buffer, Buffer.alloc(noise)]) : buffer)
  return sha256Stream(path)
}

function insertImage(db: Database.Database, id: string, name: string, hash: string, archived = 0): void {
  db.prepare('INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES (?, NULL, ?, ?, ?, 0, ?, ?)').run(id, 'image', name, archived, STAMP, STAMP)
  db.prepare(
    `INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, uploaded_at, last_edited_at, pixel_format, display_min, display_max, display_gamma)
     VALUES (?, 'image/png', ?, 32, 20, 1, ?, ?, ?, 'uchar', 0, 255, 1)`
  ).run(id, `${name}.png`, hash, STAMP, STAMP)
}

async function run(): Promise<void> {
  const prefix = process.env.BS_TEMP_PREFIX ?? 'bs'
  const root = mkdtempSync(join(tmpdir(), `${prefix}-restorefolder-`))
  const folder = mkdtempSync(join(tmpdir(), `${prefix}-restorefolder-src-`))
  let db: Database.Database | null = null
  try {
    const originals = join(root, 'assets', 'originals')
    mkdirSync(originals, { recursive: true })
    mkdirSync(join(folder, 'sub'))
    db = openOrCreateProjectDatabase(root)
    const d = db
    const history = (): number => (d.prepare('SELECT COUNT(*) AS n FROM history').get() as { n: number }).n

    const h1 = await png(join(folder, 'one.png'), { r: 200, g: 20, b: 20 })
    copyFileSync(join(folder, 'one.png'), join(folder, 'one copy.png')) // a duplicate of a matching file
    const h23 = await png(join(folder, 'two.png'), { r: 20, g: 200, b: 20 }) // two images hold this content (imported twice)
    await png(join(folder, 'unrelated.png'), { r: 20, g: 20, b: 200 })
    const hp = await png(join(folder, 'present.png'), { r: 200, g: 200, b: 20 })
    const h4 = await png(join(folder, 'sub', 'four.png'), { r: 20, g: 200, b: 200 }) // in a subfolder: not looked at
    const hBin = await png(join(folder, 'binned.png'), { r: 120, g: 60, b: 200 })
    insertImage(d, 'M1', 'Missing one', h1)
    insertImage(d, 'M2', 'Missing two', h23)
    insertImage(d, 'M3', 'Missing two again', h23)
    insertImage(d, 'M4', 'Missing four', h4)
    insertImage(d, 'P', 'Present', hp)
    copyFileSync(join(folder, 'present.png'), join(originals, 'P.png'))
    insertImage(d, 'BIN', 'In the Recycle Bin', hBin, 1)
    const presentMtime = statSync(join(originals, 'P.png')).mtimeMs

    const before = missingSummary(d, root)
    assert(before.count === 4 && !before.names.includes('Present') && !before.names.includes('In the Recycle Bin'), `count: 4 missing, present and binned images not counted (${JSON.stringify(before)})`)

    // cancel before the first file: nothing restored
    const stopped = await restoreFromFolder(d, root, folder, { cancelled: () => true })
    assert(stopped.cancelled && stopped.restored === 0 && missingSummary(d, root).count === 4, 'Cancel stops between files (nothing restored)')

    const steps: number[] = []
    const historyBefore = history()
    const result = await restoreFromFolder(d, root, folder, { onProgress: (done) => steps.push(done) })
    assert(result.ok && result.restored === 3 && result.missingBefore === 4, `restored 3 of 4 (${JSON.stringify(result)})`)
    assert(JSON.stringify(result.stillMissing) === JSON.stringify(['Missing four']), `still missing: the subfolder's match is not used (${result.stillMissing.join(', ')})`)
    // Prompt 272 (RN-1): a restored original gets the readable name; the resolver finds it
    const storedOf = (id: string): string => resolveOriginalPathSync(root, id, (d.prepare('SELECT content_hash FROM images WHERE id = ?').get(id) as { content_hash: string }).content_hash) ?? join(originals, 'missing')
    assert(readFileSync(storedOf('M1')).equals(readFileSync(join(folder, 'one.png'))) && /^one(?: copy)? -- M1\.r[0-9a-f]{12}\.png$/.test(basename(storedOf('M1'))), `M1 restored byte-identical (${basename(storedOf('M1'))})`)
    assert(readFileSync(storedOf('M2')).equals(readFileSync(join(folder, 'two.png'))) && readFileSync(storedOf('M3')).equals(readFileSync(join(folder, 'two.png'))), 'one file restores every image holding its content (M2, M3)')
    assert(statSync(join(originals, 'P.png')).mtimeMs === presentMtime, 'a present stored file is never overwritten')
    assert(steps.length > 0 && history() === historyBefore, 'progress reported; no history row')
    assert(missingSummary(d, root).count === 1, 'the count follows')
    assert(restoreSummaryText(result) === 'Restored 3 of 4. Still missing: Missing four', `summary text (${restoreSummaryText(result)})`)
    const many = Array.from({ length: 12 }, (_, i) => `img${i + 1}`)
    assert(restoreSummaryText({ restored: 0, missingBefore: 12, stillMissing: many }) === `Restored 0 of 12. Still missing: ${many.slice(0, 10).join(', ')} and 2 more`, 'summary: at most 10 names, then "and K more"')
    assert(restoreSummaryText({ restored: 2, missingBefore: 2, stillMissing: [] }) === 'Restored 2 of 2.', 'summary: nothing still missing')
  } finally {
    db?.close()
    rmSync(root, { recursive: true, force: true })
    rmSync(folder, { recursive: true, force: true })
  }
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(run).then(
  () => {
    console.log('verify-restore-folder-db: all checks passed')
    app.quit()
  },
  (error) => {
    console.error(error)
    app.exit(1)
  }
)
