// Prompt 136 (§8.2.1 rev 242 point 3) - the lazy "what is inside this zip" hint for the Import strip. Reads ONLY the central directory through the existing safe
// `listZipEntries` (no member bytes, no hashing, no extraction) and classifies the names with the pure `describeZipListing`. Results are cached by path + size + mtime (a
// capped LRU-ish map). A broken, unsafe or huge archive yields NO hint - it never throws to the listing.
import fs from 'node:fs/promises'
import path from 'node:path'
import type { ZipPeekResult } from '../../shared/fileNavTypes'
import { describeZipListing } from '../../shared/zipHint'
import { listZipEntries } from './zipReader'

const CACHE_LIMIT = 500
const cache = new Map<string, string | null>()
export const zipPeekStats = { listings: 0, cacheHits: 0 }

export async function peekZip(zipPath: unknown): Promise<ZipPeekResult> {
  if (typeof zipPath !== 'string' || !path.isAbsolute(zipPath) || !/\.zip$/i.test(zipPath)) return { text: null }
  let key: string
  try {
    const stat = await fs.stat(zipPath)
    if (!stat.isFile()) return { text: null }
    key = `${zipPath}|${stat.size}|${stat.mtimeMs}`
  } catch {
    return { text: null }
  }
  if (cache.has(key)) {
    zipPeekStats.cacheHits++
    const hit = cache.get(key)!
    cache.delete(key) // refresh recency
    cache.set(key, hit)
    return { text: hit }
  }
  let text: string | null
  try {
    zipPeekStats.listings++
    text = describeZipListing((await listZipEntries(zipPath)).map((entry) => entry.name))?.text ?? null
  } catch {
    text = null // unreadable / unsafe / too large to list: no hint
  }
  cache.set(key, text)
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value as string)
  return { text }
}
