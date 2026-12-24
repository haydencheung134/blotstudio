// SC-4 (Prompt 156) - the cache budget in the main process: scan the rebuildable files, remember when each image was last used, and evict the least recently used ones when the cache is over
// its limit. Pure fs + path (the limit comes from an injected provider; no Electron, no database). EVICTION IS NEVER A DATA CHANGE: only rebuildable derived files are removed (decoded `.f32` +
// `.json`, the working picture, `t_*` tone folders, plain renditions); originals, the database, backups and Gallery pictures are never scanned. No history row, no undo.
// Triggers: ONLY (1) after a cache write pushed the total over the limit (`noteCacheWrite`, debounced) and (2) `Clear caches` (storageUsage). NO pass at start-up. A full disk (ENOSPC) on a cache
// write runs ONE pass down to 80% and one retry (`withSpaceRetry`).
import fs from 'node:fs/promises'
import path from 'node:path'
import { ENOSPC_TARGET, effectiveLimitBytes, parseUsageFile, planEviction, USAGE_FLUSH_MS, type CacheEntry, type CacheUsageFile, type EvictionPlan } from '../../shared/cacheBudget'
import type { CacheStatus } from '../../shared/storageTypes'
import { isViewOnly } from '../viewOnly'

const IGNORED = /\.tmp$|\.tmp\.|\.replace-tmp/

interface ProjectState {
  used: Map<string, number>
  dirty: boolean
  lastFlush: number
  lastEviction?: { at: number; freedBytes: number; evictedFiles: number }
  loaded: boolean
  checkTimer: ReturnType<typeof setTimeout> | null
  running: boolean
}
const states = new Map<string, ProjectState>()
let limitProvider: () => Promise<number | null> = async () => null
// the debounce before a write-triggered check (ms); tests set it to 0
export const budgetTiming = { checkDelayMs: 4000 }

export function setCacheLimitProvider(provider: () => Promise<number | null>): void {
  limitProvider = provider
}
function usagePath(projectRoot: string): string {
  return path.join(projectRoot, 'assets', 'cache-usage.json')
}
async function stateFor(projectRoot: string): Promise<ProjectState> {
  let s = states.get(projectRoot)
  if (!s) {
    s = { used: new Map(), dirty: false, lastFlush: 0, loaded: false, checkTimer: null, running: false }
    states.set(projectRoot, s)
  }
  if (!s.loaded) {
    s.loaded = true
    const file = parseUsageFile(await fs.readFile(usagePath(projectRoot), 'utf8').catch(() => null))
    for (const [id, at] of Object.entries(file.used)) if (!s.used.has(id)) s.used.set(id, at)
    if (file.lastEviction) s.lastEviction = file.lastEviction
  }
  return s
}

// ---- `last used`: in memory, flushed at most once a minute and on quit
export function touchImage(projectRoot: string, imageId: string, now: number = Date.now()): void {
  let s = states.get(projectRoot)
  if (!s) {
    s = { used: new Map(), dirty: false, lastFlush: 0, loaded: false, checkTimer: null, running: false }
    states.set(projectRoot, s)
  }
  s.used.set(imageId, now)
  s.dirty = true
}
export async function flushUsage(projectRoot: string, now: number = Date.now(), force: boolean = false): Promise<boolean> {
  // Prompt 236 (IR-2): an open review package's cache copy is never written by the `last used` record (it is deleted on close, and `Re-draw and compare` proves the
  // copy byte-identical around a run)
  if (isViewOnly()) return false
  const s = await stateFor(projectRoot)
  if (!s.dirty && !force) return false
  if (!force && now - s.lastFlush < USAGE_FLUSH_MS) return false
  const file: CacheUsageFile = { v: 1, used: Object.fromEntries(s.used), ...(s.lastEviction ? { lastEviction: s.lastEviction } : {}) }
  try {
    await fs.mkdir(path.dirname(usagePath(projectRoot)), { recursive: true })
    const temp = `${usagePath(projectRoot)}.${process.pid}.tmp`
    await fs.writeFile(temp, JSON.stringify(file))
    await fs.rename(temp, usagePath(projectRoot))
    s.dirty = false
    s.lastFlush = now
    return true
  } catch {
    return false // a usage file that cannot be written is not an error: file mtimes decide next time
  }
}
export async function flushAllUsage(): Promise<void> {
  for (const root of states.keys()) await flushUsage(root, Date.now(), true)
}

// ---- scanning: only the rebuildable directories (never originals, database, backups, gallery)
async function dirBytes(dir: string): Promise<{ bytes: number; newest: number }> {
  let bytes = 0
  let newest = 0
  let entries: Array<import('node:fs').Dirent>
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return { bytes, newest }
  }
  for (const e of entries) {
    const full = path.join(dir, e.name)
    if (e.isSymbolicLink()) continue
    if (e.isDirectory()) {
      const inner = await dirBytes(full)
      bytes += inner.bytes
      newest = Math.max(newest, inner.newest)
    } else if (e.isFile() && !IGNORED.test(e.name)) {
      const st = await fs.stat(full).catch(() => null)
      if (st) {
        bytes += st.size
        newest = Math.max(newest, st.mtimeMs)
      }
    }
  }
  return { bytes, newest }
}
const imageIdOf = (name: string): string => name.split('.')[0]

export async function scanCacheEntries(projectRoot: string): Promise<CacheEntry[]> {
  const assets = path.join(projectRoot, 'assets')
  const out: CacheEntry[] = []
  const addFiles = async (dir: string, imageId: string, cls: CacheEntry['cls']): Promise<void> => {
    let entries: Array<import('node:fs').Dirent>
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const full = path.join(dir, e.name)
      if (e.isSymbolicLink()) continue
      if (e.isDirectory()) {
        if (cls === 'plain' && e.name.startsWith('t_')) {
          const { bytes, newest } = await dirBytes(full)
          out.push({ path: full, imageId, cls: 'tone', bytes, mtimeMs: newest })
        } else await addFiles(full, imageId, cls)
      } else if (e.isFile() && !IGNORED.test(e.name)) {
        const st = await fs.stat(full).catch(() => null)
        if (st) out.push({ path: full, imageId, cls, bytes: st.size, mtimeMs: st.mtimeMs })
      }
    }
  }
  // decoded/<id>.f32 + <id>.json
  try {
    for (const e of await fs.readdir(path.join(assets, 'decoded'), { withFileTypes: true })) {
      if (!e.isFile() || e.isSymbolicLink() || IGNORED.test(e.name)) continue
      const st = await fs.stat(path.join(assets, 'decoded', e.name)).catch(() => null)
      if (st) out.push({ path: path.join(assets, 'decoded', e.name), imageId: imageIdOf(e.name), cls: 'decoded', bytes: st.size, mtimeMs: st.mtimeMs })
    }
  } catch {
    // no decoded folder
  }
  // working/<id>/...  (or working/<id>.<ext>)
  try {
    for (const e of await fs.readdir(path.join(assets, 'working'), { withFileTypes: true })) {
      if (e.isSymbolicLink()) continue
      const full = path.join(assets, 'working', e.name)
      if (e.isDirectory()) await addFiles(full, e.name, 'working')
      else if (e.isFile() && !IGNORED.test(e.name)) {
        const st = await fs.stat(full).catch(() => null)
        if (st) out.push({ path: full, imageId: imageIdOf(e.name), cls: 'working', bytes: st.size, mtimeMs: st.mtimeMs })
      }
    }
  } catch {
    // no working folder
  }
  // renditions/<id>/... : t_* folders = tone, everything else = plain
  try {
    for (const e of await fs.readdir(path.join(assets, 'renditions'), { withFileTypes: true })) {
      if (!e.isDirectory() || e.isSymbolicLink()) continue
      await addFiles(path.join(assets, 'renditions', e.name), e.name, 'plain')
    }
  } catch {
    // no renditions folder
  }
  return out
}

export async function originalsBytes(projectRoot: string): Promise<number> {
  return (await dirBytes(path.join(projectRoot, 'assets', 'originals'))).bytes
}

export interface EvictionRun {
  ran: boolean
  limitBytes: number
  totalBefore: number
  totalAfter: number
  freedBytes: number
  evictedFiles: number
  plan: EvictionPlan | null
}

// One pass. `force` = run even when under the limit (the ENOSPC pass frees to its own target regardless). Returns what was freed.
export async function runEviction(projectRoot: string, opts: { limitGb?: number | null; targetFraction?: number; now?: number; inUse?: ReadonlySet<string> } = {}): Promise<EvictionRun> {
  const s = await stateFor(projectRoot)
  const now = opts.now ?? Date.now()
  const limitGb = opts.limitGb === undefined ? await limitProvider() : opts.limitGb
  const limit = effectiveLimitBytes(limitGb, await originalsBytes(projectRoot))
  const entries = await scanCacheEntries(projectRoot)
  const plan = planEviction(entries, limit, { lastUsed: s.used, now, ...(opts.inUse ? { inUse: opts.inUse } : {}), ...(opts.targetFraction !== undefined ? { targetFraction: opts.targetFraction } : {}) })
  let freed = 0
  let files = 0
  for (const entry of plan.evict) {
    try {
      await fs.rm(entry.path, { recursive: true, force: true })
      freed += entry.bytes
      files++
    } catch {
      // in use / already gone: left alone
    }
  }
  if (files > 0) {
    s.lastEviction = { at: now, freedBytes: freed, evictedFiles: files }
    await flushUsage(projectRoot, now, true)
  }
  return { ran: plan.evict.length > 0, limitBytes: limit, totalBefore: plan.totalBefore, totalAfter: plan.totalBefore - freed, freedBytes: freed, evictedFiles: files, plan }
}

// A cache write happened: remember the image was used and, after a quiet moment, check the total (a pass runs only if it is over the limit). Never at start-up.
export function noteCacheWrite(projectRoot: string, imageId: string | null): void {
  if (imageId) touchImage(projectRoot, imageId)
  let s = states.get(projectRoot)
  if (!s) {
    s = { used: new Map(), dirty: false, lastFlush: 0, loaded: false, checkTimer: null, running: false }
    states.set(projectRoot, s)
  }
  if (s.checkTimer) clearTimeout(s.checkTimer)
  const state = s
  state.checkTimer = setTimeout(() => {
    state.checkTimer = null
    if (state.running) return
    state.running = true
    void runEviction(projectRoot)
      .catch(() => undefined)
      .finally(() => {
        state.running = false
      })
    void flushUsage(projectRoot)
  }, budgetTiming.checkDelayMs)
  state.checkTimer.unref?.()
}

// A cache write that hit a full disk: ONE pass down to 80% and one retry; a second failure rethrows (the caller serves from memory and the renderer shows the toast).
export const NO_SPACE_MESSAGE = 'Not enough disk space to cache this image'
export async function withSpaceRetry<T>(projectRoot: string, write: () => Promise<T>): Promise<T> {
  try {
    return await write()
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOSPC') throw error
    await runEviction(projectRoot, { targetFraction: ENOSPC_TARGET })
    try {
      return await write()
    } catch (second) {
      if ((second as NodeJS.ErrnoException)?.code === 'ENOSPC') throw new Error(NO_SPACE_MESSAGE, { cause: second })
      throw second
    }
  }
}

export async function getCacheStatus(projectRoot: string, limitGb: number | null): Promise<CacheStatus> {
  const s = await stateFor(projectRoot)
  const entries = await scanCacheEntries(projectRoot)
  const orig = await originalsBytes(projectRoot)
  return { limitBytes: effectiveLimitBytes(limitGb, orig), automatic: limitGb === null, cacheBytes: entries.reduce((sum, e) => sum + e.bytes, 0), lastEviction: s.lastEviction ?? null }
}
