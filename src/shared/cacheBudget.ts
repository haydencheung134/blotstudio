// SC-4 (Prompt 156) - the cache budget, PURE: the setting, the automatic limit, and the eviction PLAN. Nothing here touches a file; `src/main/storage/cacheBudget.ts` scans, applies the plan and
// keeps the usage file. Eviction is never a data change: only rebuildable files (decoded `.f32` + `.json`, the working picture, tone folders, plain renditions) are ever planned.
// NEVER planned: originals, the database, backups, Gallery pictures, a file written in the last minute, an image in use.
export const GB = 1024 * 1024 * 1024
export const AUTO_LIMIT_MIN_GB = 2
export const AUTO_LIMIT_MAX_GB = 20
export const EVICT_TARGET = 0.9 // a pass frees down to 90% of the limit
export const ENOSPC_TARGET = 0.8 // the pass after a full disk frees down to 80%
export const RECENT_WINDOW_MS = 60_000 // never evict a file written or used in the last minute
export const USAGE_FLUSH_MS = 60_000 // `last used` is flushed to assets/cache-usage.json at most once a minute (and on quit)

// The setting `Cache size limit`: Automatic (null) or a typed number of GB. Anything else (missing, NaN, negative, zero, text, absurd) is Automatic.
export function normalizeCacheLimitGb(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > 100_000) return null
  return Math.round(value * 10) / 10
}
// Automatic = the size of the originals, clamped to 2-20 GB.
export function autoLimitBytes(originalsBytes: number): number {
  return Math.min(AUTO_LIMIT_MAX_GB * GB, Math.max(AUTO_LIMIT_MIN_GB * GB, Math.max(0, originalsBytes)))
}
export function effectiveLimitBytes(limitGb: number | null, originalsBytes: number): number {
  return limitGb === null ? autoLimitBytes(originalsBytes) : limitGb * GB
}

export type CacheClass = 'decoded' | 'working' | 'tone' | 'plain'
// eviction order WITHIN one image
export const CLASS_ORDER: readonly CacheClass[] = ['decoded', 'working', 'tone', 'plain']

export interface CacheEntry {
  path: string // a file, or for `tone` a whole `t_*` folder
  imageId: string
  cls: CacheClass
  bytes: number
  mtimeMs: number
}
export interface EvictionPlan {
  evict: CacheEntry[]
  freedBytes: number
  totalBefore: number
  totalAfter: number
  target: number
  // true when the target could not be reached because everything left is protected
  stillOverTarget: boolean
}

// `lastUsed`: image id -> ms (the in-memory / usage-file value); a missing image falls back to its newest file's mtime. `inUse`: image ids that must not be touched.
export function planEviction(entries: readonly CacheEntry[], limitBytes: number, opts: { lastUsed?: ReadonlyMap<string, number>; inUse?: ReadonlySet<string>; now: number; targetFraction?: number }): EvictionPlan {
  const targetFraction = opts.targetFraction ?? EVICT_TARGET
  const target = Math.floor(limitBytes * targetFraction)
  const total = entries.reduce((sum, e) => sum + e.bytes, 0)
  const plan: EvictionPlan = { evict: [], freedBytes: 0, totalBefore: total, totalAfter: total, target, stillOverTarget: false }
  if (total <= limitBytes && opts.targetFraction === undefined) return plan // under the limit: nothing to do
  const byImage = new Map<string, CacheEntry[]>()
  for (const entry of entries) {
    const list = byImage.get(entry.imageId)
    if (list) list.push(entry)
    else byImage.set(entry.imageId, [entry])
  }
  const lastUsedOf = (id: string, list: CacheEntry[]): number => Math.max(opts.lastUsed?.get(id) ?? 0, ...list.map((e) => e.mtimeMs))
  const images = [...byImage.entries()].map(([id, list]) => ({ id, list, last: lastUsedOf(id, list) })).sort((a, b) => a.last - b.last || a.id.localeCompare(b.id))
  let current = total
  for (const image of images) {
    if (current <= target) break
    if (opts.inUse?.has(image.id)) continue
    if (opts.now - image.last < RECENT_WINDOW_MS) continue // used or written in the last minute
    const ordered = [...image.list].sort((a, b) => CLASS_ORDER.indexOf(a.cls) - CLASS_ORDER.indexOf(b.cls) || a.path.localeCompare(b.path))
    for (const entry of ordered) {
      if (current <= target) break
      if (opts.now - entry.mtimeMs < RECENT_WINDOW_MS) continue // being written
      plan.evict.push(entry)
      plan.freedBytes += entry.bytes
      current -= entry.bytes
    }
  }
  plan.totalAfter = current
  plan.stillOverTarget = current > target
  return plan
}

// the persisted `last used` file (assets/cache-usage.json): { v: 1, used: { imageId: ms }, last?: { at, freedBytes, count } }
export interface CacheUsageFile {
  v: 1
  used: Record<string, number>
  lastEviction?: { at: number; freedBytes: number; evictedFiles: number }
}
export function parseUsageFile(text: string | null): CacheUsageFile {
  const empty: CacheUsageFile = { v: 1, used: {} }
  if (!text) return empty
  try {
    const raw = JSON.parse(text) as { used?: unknown; lastEviction?: unknown }
    const used: Record<string, number> = {}
    if (raw && typeof raw.used === 'object' && raw.used !== null) for (const [k, v] of Object.entries(raw.used as Record<string, unknown>)) if (typeof v === 'number' && Number.isFinite(v)) used[k] = v
    const le = raw?.lastEviction as { at?: unknown; freedBytes?: unknown; evictedFiles?: unknown } | undefined
    const last = le && typeof le.at === 'number' && typeof le.freedBytes === 'number' && typeof le.evictedFiles === 'number' ? { at: le.at, freedBytes: le.freedBytes, evictedFiles: le.evictedFiles } : undefined
    return { v: 1, used, ...(last ? { lastEviction: last } : {}) }
  } catch {
    return empty // unreadable = missing: file mtimes decide
  }
}
