// Prompt 148 (SC-2) - Settings > Storage: sizes by category and `Clear caches` touch ONLY rebuildable derived files. A temp library tree; plain node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-storage-usage.js
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { clearRebuildableCaches, computeStorageUsage, IN_USE_WINDOW_MS } from '../src/main/storage/storageUsage'
import { formatBytes } from '../src/shared/storageTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-storage-'))
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-storage-outside-'))
  try {
    const put = (rel: string, bytes: number, ageMs: number = 10 * 60_000): string => {
      const file = path.join(root, rel)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, Buffer.alloc(bytes, 1))
      const t = new Date(Date.now() - ageMs)
      fs.utimesSync(file, t, t)
      return file
    }
    put('assets/originals/a.png', 1000)
    put('assets/originals/b.tif', 2000)
    put('assets/decoded/a.f32', 4000)
    put('assets/decoded/a.json', 100)
    put('assets/renditions/a/preview.jpg', 300)
    put('assets/renditions/a/t_abc123/display.jpg', 200)
    put('assets/renditions/a/preview.jpg.123.tmp', 50) // a write in progress: skipped
    put('assets/working/a/h.tif', 500)
    put('assets/gallery/f1/0123456789abcdef0123/thumb.png', 700)
    put('assets/decoded/fresh.f32', 900, 1000) // written one second ago: in use, skipped
    put('project.sqlite', 8000)
    put('project.sqlite-wal', 100)
    put('project.sqlite.pre-v27.bak', 7000)
    // a symbolic link out of the library must never be followed (skipped silently where links cannot be made)
    const outsideFile = path.join(outside, 'precious.bin')
    fs.writeFileSync(outsideFile, 'do not delete')
    try {
      fs.mkdirSync(path.join(root, 'assets', 'renditions', 'a'), { recursive: true })
      fs.symlinkSync(outside, path.join(root, 'assets', 'renditions', 'link'), 'junction')
    } catch {
      // no permission to make links on this machine
    }

    const usage = await computeStorageUsage(root)
    assert(usage.originals === 3000 && usage.fileCounts.originals === 2, `originals ${usage.originals}`)
    assert(usage.database === 8100 && usage.backups === 7000, `database ${usage.database} / backups ${usage.backups}`)
    assert(usage.decoded === 5000 && usage.renditions === 550 && usage.working === 500 && usage.gallery === 700, `derived: ${usage.decoded} ${usage.renditions} ${usage.working} ${usage.gallery}`)
    assert(usage.rebuildable === 5000 + 550 + 500 + 700, 'rebuildable = the four derived directories')
    assert(formatBytes(0) === '0 B' && formatBytes(1536) === '1.5 KB' && formatBytes(61_936 * 1024) === '60.5 MB', 'size text')

    const cleared = await clearRebuildableCaches(root)
    assert(cleared.deletedFiles === 6 && cleared.freedBytes === 4000 + 100 + 300 + 200 + 500 + 700, `deleted ${cleared.deletedFiles} files, ${cleared.freedBytes} bytes`)
    assert(cleared.skippedFiles >= 2, 'the temp file and the file written a second ago were left (skipped)')
    assert(fs.existsSync(path.join(root, 'assets/originals/a.png')) && fs.existsSync(path.join(root, 'assets/originals/b.tif')), 'originals untouched')
    assert(fs.existsSync(path.join(root, 'project.sqlite')) && fs.existsSync(path.join(root, 'project.sqlite-wal')) && fs.existsSync(path.join(root, 'project.sqlite.pre-v27.bak')), 'database and backup untouched')
    assert(fs.existsSync(path.join(root, 'assets/decoded/fresh.f32')) && fs.existsSync(path.join(root, 'assets/renditions/a/preview.jpg.123.tmp')), 'a file in use / being written is left')
    assert(!fs.existsSync(path.join(root, 'assets/decoded/a.f32')) && !fs.existsSync(path.join(root, 'assets/gallery/f1')) && !fs.existsSync(path.join(root, 'assets/working/a')), 'old derived files and their emptied folders are gone')
    assert(fs.existsSync(outsideFile), 'nothing outside the library was touched (links are not followed)')
    assert(IN_USE_WINDOW_MS === 60_000, 'the in-use window is one minute')
    const after = await computeStorageUsage(root)
    assert(after.originals === 3000 && after.rebuildable === 900 + 50, `after: originals ${after.originals}, rebuildable ${after.rebuildable}`)
    // a library with no assets folder at all
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-storage-empty-'))
    const none = await computeStorageUsage(empty)
    assert(none.rebuildable === 0 && none.originals === 0, 'an empty folder measures as zero')
    assert((await clearRebuildableCaches(empty)).deletedFiles === 0, 'clearing an empty library is a no-op')
    fs.rmSync(empty, { recursive: true, force: true })
    console.log('verify-storage-usage: all checks passed')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
    fs.rmSync(outside, { recursive: true, force: true })
  }
}

void run().catch((error) => {
  console.error(error)
  process.exit(1)
})
