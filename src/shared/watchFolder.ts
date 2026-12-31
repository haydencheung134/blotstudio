// Prompt 286 (K-19, IR-16) - the watch folder: what is stored, the texts, and the pure rules (what is new, when a burst ends). No Electron, no fs (main/library/watchFolder.ts
// does the watching; the renderer shows the card and the Settings > Import row).

// one file of the watched folder that was dealt with (imported, skipped as already in the library, ignored), or was there when the folder was chosen
export interface WatchSeenFile {
  name: string
  size: number
  mtimeMs: number
}

// per library (keyed by the library folder in settings.json `watchFolders`)
export interface WatchFolderSetting {
  on: boolean
  folder: string | null
  intoId: string | null // a library folder (filesystem_items id); null = the top of the library, where a plain import goes
  seen: WatchSeenFile[]
}

export const DEFAULT_WATCH_FOLDER: WatchFolderSetting = { on: false, folder: null, intoId: null, seen: [] }
export const MAX_SEEN_FILES = 5000

// timings (main reads test overrides from the environment)
export const WATCH_STABLE_MS = 2_000 // a file whose size has not changed this long (and opens for reading) is complete
export const WATCH_BURST_MS = 5_000 // files within this time of each other are one batch
export const WATCH_POLL_MS = 10_000 // the polling fallback (a network drive, or the watcher failed)
export const WATCH_LONE_READY_MS = 60_000 // complete files do not wait longer than this for one still being written

// the image files the watch folder takes (top level only); anything else is ignored silently. Instrument files open the import card, so they are left for the Import strip.
export const WATCH_IMAGE_EXTENSIONS = ['.tif', '.tiff', '.png', '.jpg', '.jpeg', '.gif', '.svg'] as const

export function isWatchedImageName(name: string): boolean {
  if (name.startsWith('.') || name.startsWith('~$')) return false
  const lower = name.toLowerCase()
  return WATCH_IMAGE_EXTENSIONS.some((ext) => lower.endsWith(ext))
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function normalizeWatchFolder(value: unknown): WatchFolderSetting {
  if (!isRecord(value)) return { ...DEFAULT_WATCH_FOLDER, seen: [] }
  const seen = Array.isArray(value['seen'])
    ? value['seen']
        .filter(isRecord)
        .filter((e) => typeof e['name'] === 'string' && typeof e['size'] === 'number' && typeof e['mtimeMs'] === 'number')
        .map((e) => ({ name: e['name'] as string, size: e['size'] as number, mtimeMs: e['mtimeMs'] as number }))
        .slice(-MAX_SEEN_FILES)
    : []
  return {
    on: value['on'] === true,
    folder: typeof value['folder'] === 'string' && value['folder'].length > 0 ? value['folder'] : null,
    intoId: typeof value['intoId'] === 'string' && value['intoId'].length > 0 ? value['intoId'] : null,
    seen
  }
}

export function normalizeWatchFolders(value: unknown): Record<string, WatchFolderSetting> {
  if (!isRecord(value)) return {}
  const out: Record<string, WatchFolderSetting> = {}
  for (const [library, setting] of Object.entries(value)) out[library] = normalizeWatchFolder(setting)
  return out
}

export const seenKey = (f: WatchSeenFile): string => `${f.name}\u0000${f.size}\u0000${Math.round(f.mtimeMs)}`

// the files of a listing not yet dealt with
export function newFiles(listing: readonly WatchSeenFile[], seen: readonly WatchSeenFile[]): WatchSeenFile[] {
  const known = new Set(seen.map(seenKey))
  return listing.filter((f) => isWatchedImageName(f.name) && !known.has(seenKey(f)))
}

// the seen list after a batch: what was dealt with is added; entries for files no longer in the folder are dropped (the list stays the size of the folder)
export function mergeSeen(seen: readonly WatchSeenFile[], handled: readonly WatchSeenFile[], listing: readonly WatchSeenFile[] | null): WatchSeenFile[] {
  const present = listing ? new Set(listing.map(seenKey)) : null
  const out = new Map<string, WatchSeenFile>()
  for (const f of [...seen, ...handled]) if (!present || present.has(seenKey(f))) out.set(seenKey(f), f)
  return [...out.values()].slice(-MAX_SEEN_FILES)
}

// a burst ends when every file is complete and none arrived for WATCH_BURST_MS; complete files do not wait for ever on one still being written
export function burstDue(now: number, lastArrival: number, readyCount: number, waitingCount: number, oldestReadyAt: number | null, burstMs = WATCH_BURST_MS): boolean {
  if (readyCount === 0) return false
  if (now - lastArrival < burstMs) return false
  if (waitingCount === 0) return true
  return oldestReadyAt !== null && now - oldestReadyAt >= WATCH_LONE_READY_MS
}

// ---------------------------------------------------------------- the card (main accumulates it; the renderer shows and updates it)
export interface WatchFolderNotice {
  folderName: string
  imported: number
  skipped: number // already in the library (same SHA-256)
  left: number // instrument files the watch folder does not import (the Import strip does)
  failed: number
  whileClosed: boolean
  latestImageId: string | null // the newest imported image by file time
  latestMtimeMs: number
  imageIds: string[] // the images of the batch just added (the renderer's highlight and tree refresh)
}

export interface WatchFolderError {
  folder: string
}

const files = (n: number): string => `${n} new ${n === 1 ? 'file' : 'files'}`
const were = (n: number): string => `${n} ${n === 1 ? 'was' : 'were'}`

export function watchNoticeText(n: WatchFolderNotice): string {
  const head = n.imported > 0 ? `Imported ${files(n.imported)} from ${n.folderName}` : `No new files imported from ${n.folderName}`
  const extra: string[] = []
  if (n.skipped > 0) extra.push(`${were(n.skipped)} already in your library`)
  if (n.left > 0) extra.push(`${n.left} instrument ${n.left === 1 ? 'file needs' : 'files need'} Import`)
  if (n.failed > 0) extra.push(`${n.failed} could not be imported`)
  return `${head}${n.whileClosed ? ' while BlotStudio was closed' : ''}${extra.length > 0 ? `, ${extra.join(', ')}` : ''}`
}

export const watchErrorText = (folder: string): string => `The watched folder ${folder} cannot be read: watching paused.`
export const watchQueuedText = (count: number, folderName: string): string => `${files(count)} in ${folderName}: Import now`
export const WATCH_INSIDE_LIBRARY_TEXT = 'The watched folder cannot be inside the library folder. Choose a folder outside it.'
export const WATCH_GO_LABEL = 'Go to new import'
export const WATCH_DONE_LABEL = 'Done'
export const WATCH_CHOOSE_LABEL = 'Choose folder'
export const WATCH_ROW_LABEL = 'Watch a folder'
export const WATCH_SWITCH_LABEL = 'Import new files automatically'
export const WATCH_SWITCH_NOTE = 'Files that appear in the folder are imported by themselves.'
export const WATCH_NOTE =
  'A file is imported once it is complete, and a card says how many came in. Files already in the folder when you choose it are left alone, and its subfolders are not watched. Stored for this library only.'

// two cards of the same session add up (the card is updated, not stacked); the newest image wins
export function addNotices(a: WatchFolderNotice | null, b: WatchFolderNotice): WatchFolderNotice {
  if (!a) return b
  const newer = b.latestImageId !== null && (a.latestImageId === null || b.latestMtimeMs >= a.latestMtimeMs)
  return {
    folderName: b.folderName,
    imported: a.imported + b.imported,
    skipped: a.skipped + b.skipped,
    left: a.left + b.left,
    failed: a.failed + b.failed,
    whileClosed: a.whileClosed && b.whileClosed,
    latestImageId: newer ? b.latestImageId : a.latestImageId,
    latestMtimeMs: newer ? b.latestMtimeMs : a.latestMtimeMs,
    imageIds: b.imageIds
  }
}

// the Settings row's view of it (main -> renderer)
export interface WatchFolderState {
  available: boolean // a user library is open (not a review package, not the tutorial)
  on: boolean
  folder: string | null
  intoId: string | null
  intoName: string | null // null = the top of the library
  status: 'off' | 'watching' | 'polling' | 'unreadable' | 'paused'
  queued: number // files waiting while the library is paused
}

export type WatchChooseResult = { ok: true; state: WatchFolderState } | { ok: false; canceled?: true; message?: string; state: WatchFolderState }
