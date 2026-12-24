// Prompt 148 (SC-1) - DEV-ONLY measurement of a (synthetic) library, in the MAIN process: cold open, the list queries behind the file tree / My Figures / Gallery / crop browser /
// global search, first-open latency of an 8-bit / 16-bit / float image (cold = derived files deleted, warm = repeat), time to the first histogram, memory, disk usage by class and
// EXPLAIN QUERY PLAN of every statement those calls ran. It reads the library only through the repositories; the only thing it ever deletes are the derived files of ONE image
// (`--cold` runs, on a COPY you made), so run it on a synthetic library, never on a real one.
//
//   npx tsc -p tsconfig.scripts.json
//   npx electron out-scripts/scripts/dev/measure-library.js --lib <project folder> [--json out.json]
//
// NOT measurable here (no renderer / GUI session): first paint of a list, scrolling frame time, renderer memory. Those are in the report's `Awaiting human` list.
import { app } from 'electron'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import type Database from 'better-sqlite3'
import { openOrCreateProjectDatabase } from '../../src/main/db/connection'
import { listActiveItems } from '../../src/main/db/filesystemRepository'
import { listGalleryFigures } from '../../src/main/db/galleryRepository'
import { listCropsForBrowser } from '../../src/main/db/cropBrowserRepository'
import { searchLibrary } from '../../src/main/db/librarySearchRepository'
import { ensureImageStats } from '../../src/main/import/imageStats'
import { readNative } from '../../src/main/display/displayEngine'
import { computeStorageUsage } from '../../src/main/storage/storageUsage'
import { ensureDecoded } from '../../src/main/import/decodedCache'
import { resolveOriginalPath } from '../../src/main/storage/originalFiles'
import type { ImageRow } from '../../src/shared/imageTypes'

function arg(name: string): string | null {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : null
}
const now = (): number => performance.now()
const ms = (t: number): number => Math.round(t * 10) / 10

async function timed<T>(fn: () => Promise<T> | T): Promise<{ ms: number; value: T }> {
  const t = now()
  const value = await fn()
  return { ms: ms(now() - t), value }
}
async function median(fn: () => Promise<unknown> | unknown, runs = 5): Promise<number> {
  const times: number[] = []
  for (let i = 0; i < runs; i++) times.push((await timed(fn)).ms)
  times.sort((a, b) => a - b)
  return times[Math.floor(times.length / 2)]
}

// record every statement that a call runs so EXPLAIN QUERY PLAN can be asked for each
function recordStatements(db: Database.Database): { sqls: Map<string, unknown[]>; stop: () => void } {
  const sqls = new Map<string, unknown[]>()
  const original = db.prepare.bind(db)
  const patched = ((sql: string) => {
    const stmt = original(sql) as unknown as Record<string, (...a: unknown[]) => unknown>
    for (const method of ['all', 'get', 'run'] as const) {
      const real = stmt[method].bind(stmt)
      stmt[method] = (...args: unknown[]) => {
        if (!sqls.has(sql)) sqls.set(sql, args)
        return real(...args)
      }
    }
    return stmt
  }) as unknown as typeof db.prepare
  ;(db as unknown as { prepare: typeof db.prepare }).prepare = patched
  return {
    sqls,
    stop: () => {
      ;(db as unknown as { prepare: typeof db.prepare }).prepare = original as typeof db.prepare
    }
  }
}

async function run(): Promise<void> {
  const lib = arg('lib')
  if (!lib) throw new Error('--lib <project folder> is required')
  const result: Record<string, unknown> = { lib }
  const rssMb = (): number => Math.round(process.memoryUsage().rss / 1048576)

  // 1. cold open
  const open = await timed(() => openOrCreateProjectDatabase(lib))
  const db = open.value
  result.coldOpenMs = open.ms
  result.rssAfterOpenMb = rssMb()
  const counts = {
    images: (db.prepare('SELECT COUNT(*) AS n FROM images').get() as { n: number }).n,
    items: (db.prepare('SELECT COUNT(*) AS n FROM filesystem_items').get() as { n: number }).n,
    annotations: (db.prepare('SELECT COUNT(*) AS n FROM annotations').get() as { n: number }).n,
    history: (db.prepare('SELECT COUNT(*) AS n FROM history').get() as { n: number }).n
  }
  result.counts = counts
  result.databaseMb = Math.round(fs.statSync(path.join(lib, 'project.sqlite')).size / 1048576)

  // 2. the list queries (median of 5; the crop browser also cold, because its first page rasterises thumbnails)
  const recorder = recordStatements(db)
  const q: Record<string, number> = {}
  q.fileTreeRows = await median(() => listActiveItems(db))
  q.galleryList = await median(() => listGalleryFigures(db))
  q.searchFigures = await median(() => searchLibrary(db, { q: 'figure 1', kinds: ['imagesAndSets', 'folders', 'figures', 'crops', 'figureText'], limit: 25 }))
  q.searchImages = await median(() => searchLibrary(db, { q: 'img', kinds: ['imagesAndSets', 'folders', 'figures', 'crops', 'figureText'], limit: 25 }))
  const coldCrops = await timed(() => listCropsForBrowser(db, lib, 0, 20, [], ''))
  q.cropBrowserPage20Cold = coldCrops.ms
  q.cropBrowserPage20Warm = await median(() => listCropsForBrowser(db, lib, 0, 20, [], ''))
  result.queriesMs = q
  result.rowsReturned = { fileTree: listActiveItems(db).length, gallery: listGalleryFigures(db).length }
  recorder.stop()
  const plans: Array<{ sql: string; scans: string[] }> = []
  for (const [sql, args] of recorder.sqls) {
    if (!/^\s*(select|with)/i.test(sql)) continue
    try {
      const rows = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args) as Array<{ detail: string }>
      const scans = rows.map((r) => r.detail).filter((d) => /^SCAN /i.test(d) && !/USING (COVERING )?INDEX/i.test(d))
      if (scans.length > 0) plans.push({ sql: sql.replace(/\s+/g, ' ').slice(0, 160), scans })
    } catch {
      // statement needs a different parameter shape: not analysed
    }
  }
  result.fullScanStatements = plans
  result.rssAfterListsMb = rssMb()

  // 3. first open of one 8-bit / 16-bit / float image: cold (derived files deleted) vs warm
  const rows = db.prepare('SELECT * FROM images WHERE image_set_id IS NULL ORDER BY pixel_width * pixel_height DESC').all() as ImageRow[]
  const pick = (format: string): ImageRow | undefined => rows.find((r) => (r.pixel_format ?? 'uchar') === format)
  const open1: Record<string, unknown> = {}
  for (const format of ['uchar', 'ushort', 'float']) {
    const row = pick(format)
    if (!row) continue
    // cold: remove this image's derived files
    for (const dir of ['decoded', 'renditions', 'working']) {
      const target = dir === 'decoded' ? null : path.join(lib, 'assets', dir, row.id)
      if (target) await fsp.rm(target, { recursive: true, force: true })
    }
    for (const f of [`${row.id}.f32`, `${row.id}.json`]) await fsp.rm(path.join(lib, 'assets', 'decoded', f), { force: true })
    db.prepare('DELETE FROM image_stats WHERE image_id = ?').run(row.id)
    const megapixels = Math.round(((row.pixel_width * row.pixel_height) / 1e6) * 10) / 10
    const cold = await timed(() => readNative(lib, row, 'display'))
    const coldStats = await timed(() => ensureImageStats(db, lib, row.id))
    const warm = await timed(() => readNative(lib, row, 'display'))
    const warmStats = await timed(() => ensureImageStats(db, lib, row.id))
    open1[format] = { megapixels, firstOpenColdMs: cold.ms, firstOpenWarmMs: warm.ms, firstHistogramColdMs: coldStats.ms, firstHistogramWarmMs: warmStats.ms }
  }
  if (pick('float')) {
    const row = pick('float') as ImageRow
    await fsp.rm(path.join(lib, 'assets', 'decoded', `${row.id}.f32`), { force: true })
    const original = await resolveOriginalPath(lib, row.id, row.content_hash)
    const rebuild = await timed(() => ensureDecoded(lib, row.id, row.content_hash, original))
    ;(open1.float as Record<string, unknown>).decodedRebuildMs = rebuild.ms
  }
  result.firstOpen = open1
  result.rssAfterOpensMb = rssMb()

  // 4. disk by class
  result.disk = await computeStorageUsage(lib)
  // the largest single files (what a budget would care about)
  result.heapUsedMb = Math.round(process.memoryUsage().heapUsed / 1048576)
  db.close()
  const text = JSON.stringify(result, null, 2)
  const jsonOut = arg('json')
  if (jsonOut) fs.writeFileSync(jsonOut, text)
  console.log(text)
}

void app.whenReady().then(async () => {
  try {
    await run()
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  }
})
