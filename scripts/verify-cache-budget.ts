// Prompt 156 (SC-4) - the cache budget: the setting (Automatic = originals clamped to 2-20 GB, or a typed GB, invalid = Automatic), the eviction ORDER (LRU by image; within an image `.f32` + `.json`,
// the working picture, tone folders, plain renditions), the targets (90% after a write, 80% after a full disk), what is NEVER evicted (originals, database, backups, Gallery pictures, in-use
// images, anything written or used in the last minute), the usage file (flush at most once a minute; missing or unreadable = file mtimes), the simulated ENOSPC retry, and the triggers (no
// start-up pass). Real files in a temp folder; plain node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-cache-budget.js
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { GB, autoLimitBytes, effectiveLimitBytes, normalizeCacheLimitGb, parseUsageFile, planEviction, type CacheEntry } from '../src/shared/cacheBudget'
import { NO_SPACE_MESSAGE, budgetTiming, flushUsage, noteCacheWrite, runEviction, scanCacheEntries, touchImage, withSpaceRetry } from '../src/main/storage/cacheBudget'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

// ---- the setting
assert(normalizeCacheLimitGb(5) === 5 && normalizeCacheLimitGb(2.54) === 2.5 && normalizeCacheLimitGb(0.1) === 0.1, 'a typed GB value is kept (rounded to 0.1)')
for (const bad of [undefined, null, 0, -3, NaN, Infinity, '5', '', {}, 1e9]) assert(normalizeCacheLimitGb(bad) === null, `an invalid value (${String(bad)}) is Automatic`)
assert(autoLimitBytes(0) === 2 * GB && autoLimitBytes(1 * GB) === 2 * GB && autoLimitBytes(7 * GB) === 7 * GB && autoLimitBytes(500 * GB) === 20 * GB, 'Automatic = the originals clamped to 2-20 GB')
assert(effectiveLimitBytes(null, 7 * GB) === 7 * GB && effectiveLimitBytes(3, 7 * GB) === 3 * GB, 'a typed limit overrides Automatic')

// ---- the plan (pure)
const NOW = 10_000_000
const OLD = NOW - 3_600_000
const e = (imageId: string, cls: CacheEntry['cls'], bytes: number, mtimeMs: number = OLD, p: string = `${imageId}-${cls}-${bytes}`): CacheEntry => ({ path: p, imageId, cls, bytes, mtimeMs });
{
  const entries = [e('A', 'plain', 100), e('A', 'decoded', 400), e('A', 'tone', 50), e('A', 'working', 200), e('B', 'decoded', 400), e('B', 'plain', 100)]
  const lastUsed = new Map([['A', NOW - 5_000_000], ['B', NOW - 2_000_000]]) // A is the least recently used
  const total = 1250
  const plan = planEviction(entries, 1200, { lastUsed, now: NOW }) // limit 1200, target 90% = 1080: free 170 -> the first class of the LRU image is enough
  assert(plan.totalBefore === total && plan.target === 1080, 'target is 90% of the limit')
  assert(plan.evict.length === 1 && plan.evict[0].imageId === 'A' && plan.evict[0].cls === 'decoded', 'LRU image first, `.f32` / `.json` class first')
  const more = planEviction(entries, 700, { lastUsed, now: NOW }) // target 630: A decoded (400) then working (200) -> 650 left, still over, then tone (50) -> 600
  assert(more.evict.map((x) => `${x.imageId}:${x.cls}`).join() === 'A:decoded,A:working,A:tone', `within one image the order is decoded, working, tone, plain (${more.evict.map((x) => `${x.imageId}:${x.cls}`).join()})`)
  const all = planEviction(entries, 200, { lastUsed, now: NOW })
  assert(all.evict[0].imageId === 'A' && all.evict.findIndex((x) => x.imageId === 'B') > all.evict.findIndex((x) => x.cls === 'plain' && x.imageId === 'A'), 'a more recently used image is evicted only after the older one is exhausted')
  assert(planEviction(entries, 5000, { lastUsed, now: NOW }).evict.length === 0, 'under the limit: nothing is evicted')
  // in-use and recent protection
  const protectedPlan = planEviction(entries, 200, { lastUsed, now: NOW, inUse: new Set(['A']) })
  assert(protectedPlan.evict.every((x) => x.imageId !== 'A'), 'an image in use is never evicted')
  const recent = [e('R', 'decoded', 900, NOW - 10_000), e('S', 'decoded', 900, OLD)]
  const recentPlan = planEviction(recent, 500, { now: NOW })
  assert(recentPlan.evict.map((x) => x.imageId).join() === 'S' && recentPlan.stillOverTarget, 'a file written in the last minute is never evicted (and the plan says it could not reach the target)')
  const usedRecently = planEviction([e('U', 'decoded', 900, OLD)], 500, { lastUsed: new Map([['U', NOW - 10_000]]), now: NOW })
  assert(usedRecently.evict.length === 0, 'an image used in the last minute is never evicted')
  // targets
  const nospace = planEviction([e('A', 'decoded', 500), e('B', 'decoded', 400)], 1000, { now: NOW, targetFraction: 0.8 })
  assert(nospace.target === 800 && nospace.totalAfter <= 800, 'the full-disk pass frees to 80% (even when under the limit)')
}

// ---- real files
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-cachebudget-'))
const put = (rel: string, bytes: number, ageMs: number): string => {
  const file = path.join(root, rel)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, Buffer.alloc(bytes, 7))
  const at = new Date(Date.now() - ageMs)
  fs.utimesSync(file, at, at)
  return file
}
const HOUR = 3_600_000
async function main(): Promise<void> {
  try {
    // originals, database, backup, gallery: never in the scan, never evicted
    const orig = put('assets/originals/img1.tif', 5000, 9 * HOUR)
    const db = put('project.sqlite', 3000, 9 * HOUR)
    const bak = put('project.sqlite.pre-v27.bak', 3000, 9 * HOUR)
    const gal = put('assets/gallery/fig/rendition.jpg', 4000, 9 * HOUR)
    // image X (older), Y (newer); in-use Z
    const xf = put('assets/decoded/X.f32', 3000, 8 * HOUR)
    const xj = put('assets/decoded/X.json', 30, 8 * HOUR)
    const xw = put('assets/working/X/abc123.tif', 2000, 8 * HOUR)
    put('assets/renditions/X/t_aaaa/display.jpg', 500, 8 * HOUR)
    const xp = put('assets/renditions/X/preview.jpg', 400, 8 * HOUR)
    const yf = put('assets/decoded/Y.f32', 3000, 4 * HOUR)
    const zf = put('assets/decoded/Z.f32', 3000, 8 * HOUR)
    const tmp = put('assets/decoded/W.f32.123.tmp', 3000, 8 * HOUR) // a build in progress (temp) is never scanned
    const fresh = put('assets/renditions/V/preview.jpg', 4000, 1000) // written seconds ago
    const entries = await scanCacheEntries(root)
    assert(!entries.some((x) => [orig, db, bak, gal, tmp].includes(x.path)), 'the scan never lists originals, the database, backups, Gallery pictures or temp files')
    assert(entries.find((x) => x.path.endsWith('t_aaaa'))?.cls === 'tone' && entries.find((x) => x.path === xp)?.cls === 'plain' && entries.find((x) => x.path === xw)?.cls === 'working' && entries.find((x) => x.path === xf)?.cls === 'decoded' && entries.find((x) => x.path === xj)?.imageId === 'X', 'classes and image ids are read from the folder layout')
    const total = entries.reduce((s, x) => s + x.bytes, 0)
    // limit: a tiny GB value so the whole cache is over it; Z is in use, V is fresh
    touchImage(root, 'Y', Date.now() - 4 * HOUR)
    const run = await runEviction(root, { limitGb: (total * 0.55) / GB, inUse: new Set(['Z']) })
    assert(run.ran && run.freedBytes > 0 && !fs.existsSync(xf) && !fs.existsSync(xj), 'over the limit: the least recently used image (X) loses its decoded files first')
    assert(fs.existsSync(zf) && fs.existsSync(fresh) && fs.existsSync(orig) && fs.existsSync(db) && fs.existsSync(bak) && fs.existsSync(gal), 'in-use, fresh files, originals, database, backup and Gallery pictures all survive')
    assert(run.totalAfter <= Math.floor(total * 0.55 * 0.9) || fs.existsSync(yf), 'down to 90% of the limit, or only protected / newer files remain')
    const second = await runEviction(root, { limitGb: 50 }) // generous limit
    assert(!second.ran && second.freedBytes === 0, 'under the limit: a pass changes nothing')
    // the full-disk pass: 80%
    const enospc = await runEviction(root, { limitGb: 50, targetFraction: 0.8 })
    assert(enospc.plan !== null && enospc.plan.target === Math.floor(50 * GB * 0.8), 'the full-disk pass targets 80% of the limit')

    // ---- the usage file: flush at most once a minute, and on demand; unreadable = empty
    const usageFile = path.join(root, 'assets', 'cache-usage.json')
    touchImage(root, 'Q', 12345)
    assert((await flushUsage(root, 1_000_000_000, true)) === true && JSON.parse(fs.readFileSync(usageFile, 'utf8')).used.Q === 12345, 'the usage file is written (forced flush = on quit)')
    touchImage(root, 'Q', 22222)
    assert((await flushUsage(root, 1_000_000_000 + 30_000)) === false, 'not flushed again within a minute')
    assert((await flushUsage(root, 1_000_000_000 + 61_000)) === true && JSON.parse(fs.readFileSync(usageFile, 'utf8')).used.Q === 22222, 'flushed after a minute')
    assert(Object.keys(parseUsageFile('{not json').used).length === 0 && Object.keys(parseUsageFile(null).used).length === 0 && parseUsageFile('{"used":{"a":5,"b":"x"}}').used.a === 5 && parseUsageFile('{"used":{"a":5,"b":"x"}}').used.b === undefined, 'a missing or unreadable usage file = empty (file mtimes decide); bad values are dropped')
    assert(JSON.parse(fs.readFileSync(usageFile, 'utf8')).lastEviction?.freedBytes > 0, 'the last eviction (when, how much) is kept in the usage file for Settings')

    // ---- ENOSPC (simulated): one pass to 80% and one retry; a second ENOSPC = the toast text; other errors are not swallowed
    put('assets/decoded/E.f32', 2000, 7 * HOUR)
    let calls = 0
    const enospcError = Object.assign(new Error('no space'), { code: 'ENOSPC' })
    const value = await withSpaceRetry(root, async () => {
      if (++calls === 1) throw enospcError
      return 'written'
    })
    assert(value === 'written' && calls === 2, 'ENOSPC on the first write: one eviction pass, then ONE retry that succeeds')
    let again = 0
    let message = ''
    await withSpaceRetry(root, async () => {
      again++
      throw enospcError
    }).catch((error: Error) => {
      message = error.message
    })
    assert(again === 2 && message === NO_SPACE_MESSAGE && NO_SPACE_MESSAGE === 'Not enough disk space to cache this image', 'a second ENOSPC stops: the message is `Not enough disk space to cache this image` (the caller serves from memory)')
    let other = 0
    await withSpaceRetry(root, async () => {
      other++
      throw new Error('EACCES')
    }).catch(() => undefined)
    assert(other === 1, 'any other error is not retried')

    // ---- triggers: a cache write schedules a check; it evicts only when over the limit; and there is NO start-up pass
    const before = fs.readdirSync(path.join(root, 'assets', 'decoded')).length
    budgetTiming.checkDelayMs = 0
    noteCacheWrite(root, 'Y') // the provider default is Automatic (2 GB minimum): far above this cache -> nothing is evicted
    await new Promise((resolve) => setTimeout(resolve, 150))
    assert(fs.readdirSync(path.join(root, 'assets', 'decoded')).length === before, 'a write that leaves the cache under the (Automatic) limit evicts nothing')
    const index = fs.readFileSync('src/main/index.ts', 'utf8')
    assert(!/runEviction|noteCacheWrite/.test(index) && /setCacheLimitProvider/.test(index) && /flushAllUsage/.test(index), 'main/index.ts only installs the limit provider and flushes on quit: NO eviction pass at start-up')
    const callers = ['src/main/display/displayEngine.ts', 'src/main/import/decodedCache.ts', 'src/main/import/generateRenditions.ts'].map((f) => fs.readFileSync(f, 'utf8'))
    assert(callers.every((text) => /noteCacheWrite/.test(text)) && /withSpaceRetry/.test(callers[0]) && /withSpaceRetry/.test(callers[1]), 'the cache writers (working picture, tone rendition, decoded, plain rendition) report each write and the big ones retry on a full disk')
    console.log('verify-cache-budget: all checks passed')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}
void main().then(() => process.exit(0), (error) => {
  console.error(error)
  process.exit(1)
})
