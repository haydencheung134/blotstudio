// Prompt 286 (spec Rev 330 K-19, IR-16) - the watch folder. Settings > Import `Watch a folder` (per library, in settings.json `watchFolders`): while it is on and the
// library is open, a supported image file that appears at the top level of the folder is imported by the ordinary import path (importFiles + commitImport) into `Into`,
// once it is complete (its size has not changed for 2 s and it opens for reading: a scanner may still be writing, a OneDrive file may still be in the cloud). Files that
// arrive within 5 s of each other are one batch, one undo step; a file already in the library (same SHA-256) is skipped and counted. The renderer shows one card that
// stays until acted on (`Go to new import` / `Done`); a second batch while it is open adds to it.
// - At the open of a library: the files that arrived while it was closed (not in the seen list) are imported the same way (`... while BlotStudio was closed`).
// - Paused (OC rules): the watcher stops and the library is not re-taken; the folder is only listed (every 10 s) to count what waits for the idle pill. The re-take
//   opens the library and the files are imported then.
// - The platform watcher (fs.watch) with a 10 s polling fallback when it fails (a network drive); never more than one; stopped when the library closes or pauses.
// - The seen list (file name + size + modified time) lives in settings.json beside the setting: files already in the folder when it is chosen or switched on are
//   put in it (left alone); entries of files no longer in the folder are dropped.
// Test switches (read only when set): BS_WATCH_STABLE_MS, BS_WATCH_BURST_MS, BS_WATCH_POLL_MS, BS_WATCH_FORCE_POLL=1.
import { BrowserWindow, dialog } from 'electron'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { readSettings, writeSettingsPartial } from '../settings/appSettings'
import { getProjectDb, getProjectRoot, isProjectOpen, isProjectPaused, onLibraryLifecycle } from '../project/currentProject'
import { commitImport, importFiles } from '../import/importPipeline'
import { kickImageStats } from '../import/imageStats'
import { gateHandler } from './libraryPause'
import { isViewOnly } from '../viewOnly'
import { isTutorialActive } from '../tutorial/tutorialSession'
import { activeReviewPackage } from '../reviewPackage/reviewSession'
import type { CommitImportFile, ReadyImportResult } from '../../shared/importTypes'
import {
  WATCH_BURST_MS,
  WATCH_INSIDE_LIBRARY_TEXT,
  WATCH_POLL_MS,
  WATCH_STABLE_MS,
  addNotices,
  burstDue,
  isWatchedImageName,
  mergeSeen,
  newFiles,
  normalizeWatchFolder,
  type WatchChooseResult,
  type WatchFolderNotice,
  type WatchFolderSetting,
  type WatchFolderState,
  type WatchSeenFile
} from '../../shared/watchFolder'

const envMs = (name: string, fallback: number): number => {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return fallback
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? n : fallback
}
const stableMs = (): number => envMs('BS_WATCH_STABLE_MS', WATCH_STABLE_MS)
const burstMs = (): number => envMs('BS_WATCH_BURST_MS', WATCH_BURST_MS)
const pollMs = (): number => Math.max(100, envMs('BS_WATCH_POLL_MS', WATCH_POLL_MS))
const CHECK_MS = 500

function log(message: string): void {
  console.error(`[BlotStudio] watch folder: ${message}`)
}

interface Candidate {
  name: string
  file: string
  size: number
  mtimeMs: number
  stableSince: number
  readyAt: number | null
  atOpen: boolean // found by the first look after the library opened (it arrived while BlotStudio was closed)
}

// ---------------------------------------------------------------- state
let root: string | null = null // the open user library being watched for
let setting: WatchFolderSetting = normalizeWatchFolder(undefined)
let mode: WatchFolderState['status'] = 'off'
let watcher: fs.FSWatcher | null = null
let checkTimer: NodeJS.Timeout | null = null
let pollTimer: NodeJS.Timeout | null = null
let scanSoon: NodeJS.Timeout | null = null
let generation = 0 // bumped by every stop: async work of an older start drops its result
const candidates = new Map<string, Candidate>()
let lastArrival = 0
let firstLook = false
let importing = false
let pausedRoot: string | null = null
let queued = 0
// the card (kept until the renderer closes it, so a reload of the page shows it again; a second batch adds to it)
let notice: WatchFolderNotice | null = null
let errorFolder: string | null = null
let seq = 0

function broadcast(): void {
  seq++
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('library:watchFolderChanged')
}

const libraryKey = (r: string): string => path.resolve(r)

function userLibraryOpen(): boolean {
  return isProjectOpen() && !isProjectPaused() && !isViewOnly() && !activeReviewPackage() && !isTutorialActive()
}

// ---------------------------------------------------------------- settings (one write at a time)
let writeChain: Promise<unknown> = Promise.resolve()
function updateSetting(r: string, change: (current: WatchFolderSetting) => WatchFolderSetting): Promise<WatchFolderSetting> {
  const run = writeChain.then(async () => {
    const all = (await readSettings()).watchFolders
    const key = libraryKey(r)
    const next = normalizeWatchFolder(change(normalizeWatchFolder(all[key])))
    await writeSettingsPartial({ watchFolders: { ...all, [key]: next } })
    return next
  })
  writeChain = run.catch(() => undefined)
  return run
}

async function readSetting(r: string): Promise<WatchFolderSetting> {
  return normalizeWatchFolder((await readSettings()).watchFolders[libraryKey(r)])
}

// ---------------------------------------------------------------- the folder
async function listFolder(folder: string): Promise<WatchSeenFile[]> {
  const entries = await fsp.readdir(folder, { withFileTypes: true }) // throws: the folder is missing or unreadable
  const out: WatchSeenFile[] = []
  for (const e of entries) {
    if (!e.isFile() || !isWatchedImageName(e.name)) continue
    try {
      const st = await fsp.stat(path.join(folder, e.name))
      out.push({ name: e.name, size: st.size, mtimeMs: st.mtimeMs })
    } catch {
      // gone between the listing and the stat
    }
  }
  return out
}

// complete = it opens for reading and its first bytes can be read (a OneDrive file still only in the cloud is fetched here, or the read fails and it is waited for)
async function canRead(file: string): Promise<boolean> {
  let fh: fsp.FileHandle | null = null
  try {
    fh = await fsp.open(file, 'r')
    const buf = Buffer.alloc(64)
    await fh.read(buf, 0, 64, 0)
    return true
  } catch {
    return false
  } finally {
    await fh?.close().catch(() => undefined)
  }
}

function insideLibrary(folder: string, r: string): boolean {
  const rel = path.relative(path.resolve(r), path.resolve(folder))
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

// ---------------------------------------------------------------- watching
function clearTimers(): void {
  if (checkTimer) clearInterval(checkTimer)
  if (pollTimer) clearInterval(pollTimer)
  if (scanSoon) clearTimeout(scanSoon)
  checkTimer = null
  pollTimer = null
  scanSoon = null
  if (watcher) {
    try {
      watcher.close()
    } catch {
      // already closed
    }
  }
  watcher = null
}

function stop(): void {
  generation++
  clearTimers()
  candidates.clear()
  mode = 'off'
}

function unreadable(folder: string): void {
  if (mode === 'unreadable') return
  log(`the folder cannot be read: ${folder}`)
  clearTimers()
  candidates.clear()
  mode = 'unreadable'
  errorFolder = folder
  broadcast()
  // checked again every 10 s; watching goes on by itself when the folder is back
  const gen = generation
  pollTimer = setInterval(() => {
    void listFolder(folder)
      .then(() => {
        if (gen !== generation || !root) return
        errorFolder = null
        void start(root, false)
      })
      .catch(() => undefined)
  }, pollMs())
  pollTimer.unref?.()
}

async function scan(): Promise<void> {
  const folder = setting.folder
  if (!folder || !root || mode === 'unreadable' || mode === 'off' || mode === 'paused') return
  const gen = generation
  let listing: WatchSeenFile[]
  try {
    listing = await listFolder(folder)
  } catch {
    if (gen === generation) unreadable(folder)
    return
  }
  if (gen !== generation) return
  const now = Date.now()
  const present = new Set(listing.map((f) => f.name))
  for (const name of [...candidates.keys()]) if (!present.has(name)) candidates.delete(name)
  for (const f of newFiles(listing, setting.seen)) {
    if (candidates.has(f.name)) continue
    candidates.set(f.name, { name: f.name, file: path.join(folder, f.name), size: f.size, mtimeMs: f.mtimeMs, stableSince: now, readyAt: null, atOpen: firstLook })
    lastArrival = now
  }
  firstLook = false
}

function scheduleScan(): void {
  if (scanSoon) return
  scanSoon = setTimeout(() => {
    scanSoon = null
    void scan()
  }, 250)
}

let checking = false
async function check(): Promise<void> {
  if (checking || importing || candidates.size === 0) return
  checking = true
  const gen = generation
  try {
    const now = Date.now()
    for (const c of [...candidates.values()]) {
      let st: fs.Stats
      try {
        st = await fsp.stat(c.file)
      } catch {
        candidates.delete(c.name)
        continue
      }
      if (st.size !== c.size || st.mtimeMs !== c.mtimeMs) {
        c.size = st.size
        c.mtimeMs = st.mtimeMs
        c.stableSince = now
        c.readyAt = null
      } else if (c.readyAt === null && c.size > 0 && now - c.stableSince >= stableMs() && (await canRead(c.file))) {
        c.readyAt = Date.now()
      }
    }
    if (gen !== generation) return
    const all = [...candidates.values()]
    const ready = all.filter((c) => c.readyAt !== null)
    const oldest = ready.length > 0 ? Math.min(...ready.map((c) => c.readyAt as number)) : null
    if (burstDue(Date.now(), lastArrival, ready.length, all.length - ready.length, oldest, burstMs())) {
      for (const c of ready) candidates.delete(c.name)
      await importBatch(ready, gen)
    }
  } finally {
    checking = false
  }
}

function startPolling(): void {
  if (pollTimer) clearInterval(pollTimer)
  mode = 'polling'
  pollTimer = setInterval(() => void scan(), pollMs())
  pollTimer.unref?.()
}

async function start(r: string, atOpen: boolean): Promise<void> {
  stop()
  const gen = generation
  root = r
  queued = 0
  if (!userLibraryOpen()) return
  let s: WatchFolderSetting
  try {
    s = await readSetting(r)
  } catch {
    return
  }
  if (gen !== generation) return
  setting = s
  if (!s.on || !s.folder) {
    broadcast()
    return
  }
  const folder = s.folder
  try {
    await fsp.readdir(folder)
  } catch {
    if (gen === generation) {
      mode = 'watching'
      unreadable(folder)
    }
    return
  }
  if (gen !== generation) return
  mode = 'watching'
  firstLook = atOpen
  if (process.env['BS_WATCH_FORCE_POLL'] === '1') startPolling()
  else {
    try {
      watcher = fs.watch(folder, { persistent: false }, () => scheduleScan())
      watcher.on('error', (error) => {
        if (gen !== generation) return
        log(`the watcher failed (${error.message}): polling every ${pollMs() / 1000} s`)
        try {
          watcher?.close()
        } catch {
          // already closed
        }
        watcher = null
        startPolling()
        void scan()
      })
    } catch (error) {
      log(`the watcher could not start (${error instanceof Error ? error.message : String(error)}): polling every ${pollMs() / 1000} s`)
      watcher = null
      startPolling()
    }
  }
  checkTimer = setInterval(() => void check(), CHECK_MS)
  checkTimer.unref?.()
  await scan()
  broadcast()
}

// ---------------------------------------------------------------- one batch = one import = one undo step
function intoFolder(intoId: string | null): string | null {
  if (!intoId) return null
  const row = getProjectDb().prepare("SELECT 1 FROM filesystem_items WHERE id = ? AND type = 'folder' AND is_archived = 0").get(intoId)
  return row ? intoId : null // a folder that is gone: the top of the library
}

async function importBatch(batch: Candidate[], gen: number): Promise<void> {
  const r = root
  const folder = setting.folder
  if (!r || !folder || batch.length === 0) return
  importing = true
  try {
    const run = gateHandler(true, async () => {
      if (gen !== generation || !userLibraryOpen() || getProjectRoot() !== r) throw new Error('The library is not open.')
      const db = getProjectDb()
      const experimental = (await readSettings()).experimentalInstrumentFormats === true
      const results = await importFiles(db, batch.map((c) => c.file), { experimentalFormats: experimental })
      const seenHashes = new Set<string>()
      const ready: ReadyImportResult[] = []
      let skipped = 0
      let left = 0
      for (const res of results) {
        if (res.status === 'duplicate') skipped++
        else if (res.status === 'acquisition') left++
        else if (res.status === 'ready') {
          if (seenHashes.has(res.hash)) skipped++ // the same scan saved twice in one burst
          else {
            seenHashes.add(res.hash)
            ready.push(res)
          }
        }
        // rejected: not an image after all (ignored silently)
      }
      const files: CommitImportFile[] = ready.map((res) => ({ path: res.path, fileSizeBytes: res.fileSizeBytes, hash: res.hash, mimeType: res.mimeType }))
      const result = files.length > 0 ? await commitImport(db, r, files, intoFolder(setting.intoId)) : { importedCount: 0, imageIds: [], failed: [] }
      if (result.imageIds.length > 0) kickImageStats(db, r, result.imageIds)
      return { result, files, skipped, left }
    })
    const { result, files, skipped, left } = await run()
    const failedPaths = new Set(result.failed.map((f) => f.path))
    const importedFiles = files.filter((f) => !failedPaths.has(f.path))
    let latestImageId: string | null = null
    let latestMtimeMs = -Infinity
    importedFiles.forEach((f, i) => {
      const c = batch.find((b) => b.file === f.path)
      const t = c?.mtimeMs ?? 0
      if (t >= latestMtimeMs) {
        latestMtimeMs = t
        latestImageId = result.imageIds[i] ?? latestImageId
      }
    })
    // every file of the batch is dealt with (imported, skipped, left or refused): the seen list keeps it from coming back
    const handled = batch.map((c) => ({ name: c.name, size: c.size, mtimeMs: c.mtimeMs }))
    let listing: WatchSeenFile[] | null = null
    try {
      listing = await listFolder(folder)
    } catch {
      listing = null
    }
    setting = { ...setting, seen: mergeSeen(setting.seen, handled, listing) }
    const seen = setting.seen
    await updateSetting(r, (current) => ({ ...current, seen: mergeSeen(current.seen, seen, listing) })).catch((error: unknown) => log(`the seen list could not be saved: ${String(error)}`))
    const batchNotice: WatchFolderNotice = {
      folderName: path.basename(folder) || folder,
      imported: result.imageIds.length,
      skipped,
      left,
      failed: result.failed.length,
      whileClosed: batch.every((c) => c.atOpen),
      latestImageId,
      latestMtimeMs: latestImageId ? latestMtimeMs : 0,
      imageIds: result.imageIds
    }
    log(`batch of ${batch.length}: imported ${batchNotice.imported}, already in the library ${skipped}, left ${left}, failed ${batchNotice.failed}`)
    if (batchNotice.imported + batchNotice.skipped + batchNotice.left + batchNotice.failed > 0) {
      notice = addNotices(notice, batchNotice)
      broadcast()
    }
  } catch (error) {
    // the library closed or paused under it: the files are not in the seen list, so the next look finds them again
    log(`the batch was not imported: ${error instanceof Error ? error.message : String(error)}`)
    if (gen === generation) scheduleScan()
  } finally {
    importing = false
  }
}

// ---------------------------------------------------------------- paused: count what waits (the folder only; the library stays released)
async function countQueued(r: string): Promise<void> {
  try {
    const s = await readSetting(r)
    if (!s.on || !s.folder) {
      queued = 0
      return
    }
    const n = newFiles(await listFolder(s.folder), s.seen).length
    if (n !== queued) {
      queued = n
      broadcast()
    }
  } catch {
    // unreadable while paused: the re-take shows it
  }
}

function onPaused(r: string): void {
  stop()
  mode = 'paused'
  pausedRoot = r
  const gen = generation
  void countQueued(r)
  pollTimer = setInterval(() => {
    if (gen === generation) void countQueued(r)
  }, pollMs())
  pollTimer.unref?.()
}

// ---------------------------------------------------------------- wiring
let installed = false
export function installWatchFolder(): void {
  if (installed) return
  installed = true
  onLibraryLifecycle((event, r) => {
    if (event === 'opened' && r) {
      const retaken = pausedRoot !== null && libraryKey(pausedRoot) === libraryKey(r)
      pausedRoot = null
      void start(r, !retaken)
    } else if (event === 'paused' && r) onPaused(r)
    else {
      stop()
      root = null
      pausedRoot = null
      queued = 0
    }
  })
}

// ---------------------------------------------------------------- the IPC side (library:watchFolder*; exempt from the pause gate: none of it reads the library while paused)
function intoName(intoId: string | null): string | null {
  if (!intoId || !userLibraryOpen()) return null
  try {
    const row = getProjectDb().prepare("SELECT name FROM filesystem_items WHERE id = ? AND type = 'folder' AND is_archived = 0").get(intoId) as { name: string } | undefined
    return row?.name ?? null
  } catch {
    return null
  }
}

export async function watchFolderState(): Promise<WatchFolderState> {
  const available = userLibraryOpen() || (isProjectPaused() && pausedRoot !== null)
  const r = root ?? pausedRoot
  const s = r ? await readSetting(r).catch(() => normalizeWatchFolder(undefined)) : normalizeWatchFolder(undefined)
  return { available, on: s.on, folder: s.folder, intoId: s.intoId, intoName: intoName(s.intoId), status: s.on && s.folder ? mode : 'off', queued: mode === 'paused' ? queued : 0 }
}

// files already in the folder are left alone: they become the seen list
async function baseline(folder: string): Promise<WatchSeenFile[]> {
  return listFolder(folder)
}

export async function chooseWatchFolder(): Promise<WatchChooseResult> {
  if (!userLibraryOpen() || !root) return { ok: false, message: 'Open a library first.', state: await watchFolderState() }
  const r = root
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  const options = { title: 'Choose a folder to watch', properties: ['openDirectory' as const] }
  const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  if (picked.canceled || picked.filePaths.length === 0) return { ok: false, canceled: true, state: await watchFolderState() }
  return setWatchFolderPath(r, picked.filePaths[0])
}

// the chosen folder (also the tests' way in, through library:watchFolderUse)
export async function setWatchFolderPath(r: string, folder: string): Promise<WatchChooseResult> {
  if (!userLibraryOpen()) return { ok: false, message: 'Watching a folder needs your own library open (not a review package or the tutorial).', state: await watchFolderState() }
  if (insideLibrary(folder, r)) return { ok: false, message: WATCH_INSIDE_LIBRARY_TEXT, state: await watchFolderState() }
  let seen: WatchSeenFile[]
  try {
    seen = await baseline(folder)
  } catch {
    return { ok: false, message: `The folder ${folder} cannot be read.`, state: await watchFolderState() }
  }
  errorFolder = null
  await updateSetting(r, (current) => ({ ...current, on: true, folder, seen }))
  await start(r, false)
  return { ok: true, state: await watchFolderState() }
}

export async function setWatchFolderOptions(patch: { on?: boolean; intoId?: string | null }): Promise<WatchFolderState> {
  if (!userLibraryOpen() || !root) return watchFolderState()
  const r = root
  const current = await readSetting(r)
  let seen = current.seen
  // switched on again: what is in the folder now is left alone (as when it is chosen)
  if (patch.on === true && !current.on && current.folder) seen = await baseline(current.folder).catch(() => current.seen)
  await updateSetting(r, (s) => ({ ...s, ...(patch.on !== undefined ? { on: patch.on } : {}), ...(patch.intoId !== undefined ? { intoId: patch.intoId } : {}), seen }))
  if (patch.on === false) errorFolder = null
  await start(r, false)
  return watchFolderState()
}

export function watchFolderNotice(): { seq: number; notice: WatchFolderNotice | null; errorFolder: string | null } {
  return { seq, notice, errorFolder }
}

export function dismissWatchNotice(which: 'notice' | 'error'): void {
  if (which === 'notice') notice = null
  else errorFolder = null
}

// tests: the inside at a glance
export function watchFolderSnapshot(): { mode: string; root: string | null; candidates: number; watcher: boolean; queued: number } {
  return { mode, root, candidates: candidates.size, watcher: watcher !== null, queued }
}
