// Prompt 274 (spec Rev 326 SH-4, SH-5, SH-6, SH-7, SH-11 receiver half) - adding a share (made by createShare.ts) to the open library.
//   openShare      the share folder (or its .blotshare) -> the .blotshare unpacked into a temporary folder (zip-slip safe), share.json read, the cut-down library
//                  checked defensively (packageDbCheck: no triggers, views or unknown objects; integrity) and, when older, migrated in that temporary copy only.
//   inspectShare   what the `Add <name> to this library?` dialog shows (counts, `From <library>, shared <date>`, SH-7: added before / duplicates, the `Into` folders).
//   addShare       every row arrives as an ordinary item with a NEW id and every link renumbered; the originals are copied into assets/originals in the RN-1 form
//                  (checked against share.json's SHA-256 first); then ONE mutateMany (one undo step `Add shared <name>`) whose `verify` runs the integrity and
//                  foreign-key checks inside the transaction: any failure rolls everything back and removes the copied files (nothing is added).
//   prepareLookInside  `Look inside`: the unpacked library plus its raw files as a review package cache copy, opened view-only by reviewSession.ts.
// The share folder is only read. Undo removes every added row (history before = no row); the copied originals stay for the originals sweep, as for an undone import.
import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { openOrCreateProjectDatabase } from '../db/connection'
import { encodeEntityId, mutateMany, type MutationChange } from '../db/mutate'
import { sha256Stream } from '../import/hash'
import { ensureRenditionPath } from '../import/generateRenditions'
import { extractAll } from '../reviewPackage/openPackage'
import { checkPackageDatabase } from '../reviewPackage/packageDbCheck'
import { companionNameFor, originalsDir, protectPendingOriginal, readableOriginalName } from '../storage/originalFiles'
import { SCHEMA_VERSION } from '../db/schema'
import { identifyInstrumentFormat } from '../import/formats/registry'
import { settingsPage } from '../../shared/settingsPages'
export { sharedFromOf } from './sharedFrom'
import {
  NOT_A_SHARE_TEXT,
  SHARE_EXTENSION,
  SHARE_FORMAT_VERSION,
  shareCloudOnlyText,
  shareExperimentalText,
  shareIncompleteText,
  shareNewerLeftOutText,
  shareUnpackLimit,
  SHARE_JSON,
  SHARE_LIBRARY_DIR,
  SHARED_TAG,
  shareCountsText,
  shareDateOnly,
  shareDuplicatesText,
  shareInconsistentText,
  type ShareAddResult,
  type ShareFolderChoice,
  type ShareManifest
} from '../../shared/shareTypes'

export class ShareAddRefusal extends Error {
  details: string | undefined
  constructor(message: string, details?: string) {
    super(message)
    this.details = details
  }
}

export interface OpenedShare {
  token: string
  sharePath: string // the .blotshare file
  folder: string // the share folder (the .blotshare's folder: `Raw files/` is beside it)
  stage: string // the temporary folder it was unpacked into
  libRoot: string // `<stage>/library`
  manifest: ShareManifest
  schemaVersion: number // the cut-down library's version on arrival
  newer: boolean // SH-8: made by a newer app (schema or share format): read without migrating
  leftOut: string[] // SH-8: the tables and columns this app does not know (never read)
}

const opened = new Map<string, OpenedShare>()
export function openedShare(token: string): OpenedShare | null {
  return opened.get(String(token)) ?? null
}

// a dropped share folder -> its one .blotshare; a .blotshare -> itself
export function findShareFile(p: string): string {
  const full = path.resolve(p)
  let stat: fs.Stats
  try {
    stat = fs.statSync(full)
  } catch {
    throw new ShareAddRefusal('That shared file no longer exists.')
  }
  if (stat.isFile()) {
    if (path.extname(full).toLowerCase() !== SHARE_EXTENSION) throw new ShareAddRefusal(NOT_A_SHARE_TEXT)
    return full
  }
  const inside = fs.readdirSync(full).filter((n) => n.toLowerCase().endsWith(SHARE_EXTENSION) && fs.statSync(path.join(full, n)).isFile())
  if (inside.length !== 1) throw new ShareAddRefusal(NOT_A_SHARE_TEXT)
  return path.join(full, inside[0])
}

function validManifest(raw: unknown): raw is ShareManifest {
  if (!raw || typeof raw !== 'object') return false
  const m = raw as Partial<ShareManifest>
  return typeof m.shareId === 'string' && m.shareId.length > 0 && typeof m.name === 'string' && Array.isArray(m.rawFiles) && m.rawFiles.every((f) => f && typeof f.path === 'string' && typeof f.imageId === 'string' && typeof f.sha256 === 'string')
}

// a path inside the share folder, never leaving it
function insideFolder(folder: string, rel: string): string | null {
  const full = path.resolve(folder, ...String(rel).split('/'))
  const base = path.resolve(folder)
  return full.startsWith(base + path.sep) ? full : null
}

// SH-9: every file share.json names must stay inside the share folder (a `../` path makes the whole file invalid)
function pathsStayInside(m: ShareManifest): boolean {
  const all = m.rawFiles.flatMap((f) => [f.path, ...(Array.isArray(f.companions) ? f.companions.map((c) => c?.path) : [])])
  return all.every((rel) => typeof rel === 'string' && rel.length > 0 && !/^[a-zA-Z]:|^[\\/]/.test(rel) && !rel.split(/[\\/]/).some((part) => part === '..') && insideFolder('/share', rel) !== null)
}

export async function openShare(p: string, tmpBase = os.tmpdir()): Promise<OpenedShare> {
  const sharePath = findShareFile(p)
  const stage = await fsp.mkdtemp(path.join(tmpBase, 'blotshare-add-'))
  try {
    try {
      // SH-9: unpacked only here, at most 20 times the zip's size (and 50 GB); `../` entries are refused by the extractor
      await extractAll(sharePath, stage, { maxBytes: shareUnpackLimit(fs.statSync(sharePath).size) })
    } catch (error) {
      throw new ShareAddRefusal(NOT_A_SHARE_TEXT, error instanceof Error ? error.message : undefined)
    }
    let manifest: unknown
    try {
      manifest = JSON.parse(await fsp.readFile(path.join(stage, SHARE_JSON), 'utf8'))
    } catch {
      throw new ShareAddRefusal(NOT_A_SHARE_TEXT)
    }
    if (!validManifest(manifest)) throw new ShareAddRefusal(NOT_A_SHARE_TEXT)
    if (!pathsStayInside(manifest)) throw new ShareAddRefusal(NOT_A_SHARE_TEXT, 'a raw file path leaves the share folder')
    const libRoot = path.join(stage, SHARE_LIBRARY_DIR)
    const dbPath = path.join(libRoot, 'project.sqlite')
    if (!fs.existsSync(dbPath)) throw new ShareAddRefusal(NOT_A_SHARE_TEXT)
    // SH-8: a share made by a newer app is read (never migrated), taking only the tables and columns this app knows; the rest is listed
    const checked = checkPackageDatabase(dbPath, { allowNewer: true })
    if (!checked.ok) throw new ShareAddRefusal(NOT_A_SHARE_TEXT, checked.kind === 'unsafe' ? checked.reason : undefined)
    const newerFormat = Number(manifest.shareFormatVersion) > SHARE_FORMAT_VERSION
    const newer = checked.newer === true || newerFormat
    const leftOut = checked.newer === true ? checked.leftOut : []
    // an older share: the normal migrations, on this temporary copy only (as RP-7)
    if (checked.newer !== true && checked.schemaVersion < SCHEMA_VERSION) openOrCreateProjectDatabase(libRoot, { backup: false }).close()
    const folder = path.dirname(sharePath)
    const share: OpenedShare = { token: crypto.randomUUID(), sharePath, folder, stage, libRoot, manifest, schemaVersion: checked.schemaVersion, newer, leftOut }
    opened.set(share.token, share)
    return share
  } catch (error) {
    await fsp.rm(stage, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => undefined)
    throw error
  }
}

export async function closeShare(token: string): Promise<void> {
  const share = opened.get(String(token))
  if (!share) return
  opened.delete(share.token)
  await fsp.rm(share.stage, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => undefined)
}

// ---------------------------------------------------------------- reading the share's rows
type Row = Record<string, unknown>
function readShareRows(libRoot: string): Map<string, Row[]> {
  const src = new Database(path.join(libRoot, 'project.sqlite'), { readonly: true, fileMustExist: true })
  try {
    const out = new Map<string, Row[]>()
    for (const t of SHARE_TABLES) {
      const exists = src.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t) !== undefined
      out.set(t, exists ? (src.prepare(`SELECT * FROM ${t}`).all() as Row[]) : [])
    }
    return out
  } finally {
    src.close()
  }
}

// every table a share's library holds rows in (createShare / copyClosureRows); image_stats is a derived cache (rebuilt here) and albums are not shared
const SHARE_TABLES = [
  'filesystem_items',
  'acquisitions',
  'images',
  'image_replacements',
  'annotations',
  'tags',
  'annotation_tags',
  'crop_antibodies',
  'filesystem_folder_tags',
  'filesystem_image_tags',
  'mw_marks',
  'mw_mark_crops',
  'annotation_hidden_channels',
  'quantification_regions',
  'figure_panels',
  'figure_panel_tags',
  'figure_rows',
  'figure_cells',
  'cell_groups',
  'panel_shapes'
] as const

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)

// the live folders of the library, as `Into` choices (top level first, then by path)
export function folderChoices(db: Database.Database): ShareFolderChoice[] {
  const rows = db.prepare("SELECT id, parent_id, name FROM filesystem_items WHERE type = 'folder' AND is_archived = 0").all() as Array<{ id: string; parent_id: string | null; name: string }>
  const byId = new Map(rows.map((r) => [r.id, r]))
  const label = (r: { id: string; parent_id: string | null; name: string }): string | null => {
    const parts: string[] = []
    const seen = new Set<string>()
    let cur: typeof r | undefined = r
    while (cur) {
      if (seen.has(cur.id)) return null
      seen.add(cur.id)
      parts.unshift(cur.name)
      if (cur.parent_id === null) break
      cur = byId.get(cur.parent_id) // a parent that is archived (not listed) hides the folder
      if (!cur) return null
    }
    return parts.join(' / ')
  }
  const out = rows.map((r) => ({ id: r.id, label: label(r) })).filter((c): c is ShareFolderChoice & { id: string } => c.label !== null)
  out.sort((a, b) => a.label.localeCompare(b.label))
  return [{ id: null, label: 'Top level' }, ...out]
}

// SH-7: the date this share (same share id) was last added here, while any item of it is still in the library
export function addedBefore(db: Database.Database, shareId: string): string | null {
  const row = db.prepare('SELECT MAX(added_at) AS at FROM shared_from WHERE share_id = ?').get(shareId) as { at: string | null }
  return row.at
}

// SH-7: images of the share whose original (same SHA-256 / content hash) is already in the library
function duplicateCount(db: Database.Database, manifest: ShareManifest): number {
  let n = 0
  const has = db.prepare('SELECT 1 FROM images i JOIN filesystem_items f ON f.id = i.id WHERE i.content_hash = ? AND f.is_archived = 0 LIMIT 1')
  for (const f of manifest.rawFiles) if (has.get(f.contentHash ?? f.sha256)) n++
  return n
}

export function inspectShare(db: Database.Database, share: OpenedShare): {
  name: string
  fromLine: string
  figureCount: number
  imageCount: number
  setCount: number
  addedBefore: string | null
  duplicates: number
  folders: ShareFolderChoice[]
  newerLine: string | null
  newer: boolean
} {
  const m = share.manifest
  const version = String(m.app?.version ?? `schema ${share.schemaVersion}`)
  const figureCount = Number(m.counts?.figures) || 0
  const imageCount = Number(m.counts?.images) || m.rawFiles.length
  const setCount = Number(m.counts?.imageSets) || 0
  const before = addedBefore(db, m.shareId)
  return {
    name: m.name,
    fromLine: `From ${m.sourceLibraryName || 'another library'}, shared ${shareDateOnly(m.createdAt)}: ${shareCountsText(figureCount, imageCount, 0)}.`,
    figureCount,
    imageCount,
    setCount,
    addedBefore: before ? shareDateOnly(before) : null,
    duplicates: duplicateCount(db, m),
    folders: folderChoices(db),
    newerLine: share.newer && share.leftOut.length > 0 ? shareNewerLeftOutText(version, share.leftOut) : null,
    newer: share.newer
  }
}

// ---------------------------------------------------------------- SH-9: the checks before anything is written
// A Windows cloud-file read error (OneDrive Files On-Demand: the provider is not running, the file cannot be downloaded now, ...). libuv has no code for the
// ERROR_CLOUD_FILE_* family (Win32 358-404), so they arrive as UNKNOWN / EIO, or with the word "cloud" in the message.
export function isCloudFileError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const e = error as { code?: unknown; errno?: unknown; message?: unknown }
  if (/cloud/i.test(String(e.message ?? ''))) return true
  if (process.platform !== 'win32') return false
  if (e.code === 'UNKNOWN' || e.code === 'EIO') return true
  const n = Math.abs(Number(e.errno))
  return n >= 358 && n <= 404
}

async function freeBytesOf(dir: string): Promise<number> {
  const s = await fsp.statfs(dir)
  return Number(s.bavail) * Number(s.bsize)
}
function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`
}

export interface ShareCheckHooks {
  freeBytes?: (dir: string) => Promise<number> // verify scripts: a full disk
  cloudOnly?: (file: string) => boolean // verify scripts: a file still only in OneDrive's cloud (its read fails with a cloud-file error)
}

// Every raw file (and companion) against share.json (present, same size, same SHA-256), a cloud-only file named on its own, then the free space for the copies.
// Reads only; throws the SH-9 sentence.
export async function checkShareBeforeAdding(root: string, share: OpenedShare, hooks: ShareCheckHooks = {}): Promise<void> {
  const m = share.manifest
  const entries = m.rawFiles.flatMap((f) => [{ path: f.path, sizeBytes: f.sizeBytes, sha256: f.sha256 }, ...(Array.isArray(f.companions) ? f.companions : [])])
  const bad: string[] = []
  let needed = 1024 * 1024
  for (const e of entries) {
    const src = insideFolder(share.folder, e.path)
    if (!src || !fs.existsSync(src)) {
      bad.push(`${e.path} (missing)`)
      continue
    }
    let hash: string
    try {
      if (hooks.cloudOnly?.(src)) throw Object.assign(new Error('The cloud file provider is not running.'), { code: 'UNKNOWN', errno: -4094 })
      const size = fs.statSync(src).size
      needed += size
      if (Number.isFinite(Number(e.sizeBytes)) && size !== Number(e.sizeBytes)) {
        bad.push(e.path)
        continue
      }
      hash = await sha256Stream(src)
    } catch (error) {
      if (isCloudFileError(error)) throw new ShareAddRefusal(shareCloudOnlyText(path.basename(src)))
      bad.push(`${e.path} (unreadable)`)
      continue
    }
    if (typeof e.sha256 !== 'string' || hash !== e.sha256) bad.push(e.path)
  }
  if (bad.length > 0) throw new ShareAddRefusal(shareIncompleteText(bad))
  const dir = originalsDir(root)
  const probe = fs.existsSync(dir) ? dir : root
  const free = await (hooks.freeBytes ?? freeBytesOf)(probe)
  if (free < needed) throw new ShareAddRefusal(`Not enough free space: ${m.name} needs ${formatBytes(needed)}; ${formatBytes(free)} is free.`)
}

// ---------------------------------------------------------------- the folder structure rule (SH-5)
// The share's library holds each item's folders up to its top. Pass-through folders at the top (one folder holding only one folder) are dropped first; then, when
// more than one folder is left, the structure is kept below `Into`; one folder or none: every item goes straight into `Into`.
function planFolders(fsRows: Row[]): { keep: Set<string> } {
  const children = new Map<string | null, Row[]>()
  for (const r of fsRows) {
    const parent = str(r.parent_id)
    const key = parent !== null && fsRows.some((x) => x.id === parent) ? parent : null
    if (!children.has(key)) children.set(key, [])
    children.get(key)!.push(r)
  }
  const dropped = new Set<string>()
  let top = children.get(null) ?? []
  while (top.length === 1 && top[0].type === 'folder') {
    const kids = children.get(String(top[0].id)) ?? []
    if (kids.length !== 1 || kids[0].type !== 'folder') break
    dropped.add(String(top[0].id))
    top = kids
  }
  const folders = fsRows.filter((r) => r.type === 'folder' && !dropped.has(String(r.id)))
  const keep = folders.length > 1 ? new Set(folders.map((r) => String(r.id))) : new Set<string>()
  return { keep }
}

// ---------------------------------------------------------------- JSON fields: every id string of the share replaced by its new id
function remapJson(text: unknown, ids: Map<string, string>): unknown {
  if (typeof text !== 'string' || text.length === 0) return text
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return text
  }
  if (parsed === null || typeof parsed !== 'object') return text
  let changed = false
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') {
      const n = ids.get(v)
      if (n !== undefined) {
        changed = true
        return n
      }
      return v
    }
    if (Array.isArray(v)) return v.map(walk)
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, walk(x)]))
    return v
  }
  const out = walk(parsed)
  return changed ? JSON.stringify(out) : text
}

export interface AddShareOptions {
  intoFolderId: string | null
  now?: Date
  // verify scripts: fail inside the transaction (after every row is written) to prove nothing is kept
  failInside?: boolean
  hooks?: ShareCheckHooks // verify scripts (SH-9)
  experimentalFormats?: boolean // the `Experimental instrument formats` setting (SH-11)
}

// ---------------------------------------------------------------- adding
export async function addShare(db: Database.Database, root: string, share: OpenedShare, options: AddShareOptions): Promise<ShareAddResult> {
  const m = share.manifest
  const name = m.name
  const inconsistent = (details: string): ShareAddRefusal => new ShareAddRefusal(shareInconsistentText(name), details)
  const into = options.intoFolderId
  if (into !== null && db.prepare("SELECT 1 FROM filesystem_items WHERE id = ? AND type = 'folder' AND is_archived = 0").get(into) === undefined) throw new ShareAddRefusal('The folder to add it into no longer exists.')
  // SH-9: every check before anything is written (raw files, OneDrive cloud-only files, free space)
  await checkShareBeforeAdding(root, share, options.hooks)
  const rows = readShareRows(share.libRoot)
  const t = (table: string): Row[] => rows.get(table) ?? []
  const nowIso = (options.now ?? new Date()).toISOString()
  const duplicates = duplicateCount(db, m)

  // 1. new ids (the renumbering order: figures -> rows -> cells -> cell groups -> crops -> images -> sets / folders -> regions -> charts -> MW marks -> acquisitions ->
  //    replacement records -> crop-region and MW group ids; tags are matched by name)
  const ids = new Map<string, string>()
  const fresh = (old: unknown): void => {
    if (typeof old === 'string' && old.length > 0 && !ids.has(old)) ids.set(old, crypto.randomUUID())
  }
  for (const r of t('filesystem_items').filter((x) => x.type === 'figurePanel')) fresh(r.id)
  for (const table of ['figure_rows', 'figure_cells', 'cell_groups', 'annotations']) for (const r of t(table)) fresh(r.id)
  for (const r of t('filesystem_items')) fresh(r.id) // images, sets, folders
  for (const table of ['quantification_regions', 'panel_shapes', 'mw_marks', 'acquisitions', 'image_replacements']) for (const r of t(table)) fresh(r.id)
  for (const r of t('annotations')) fresh(r.linked_group_id)
  for (const r of t('mw_marks')) fresh(r.linked_group_id)
  const id = (old: unknown): string | null => (typeof old === 'string' ? (ids.get(old) ?? null) : null)
  const must = (old: unknown, what: string): string => {
    const n = id(old)
    if (n === null) throw inconsistent(`${what} refers to ${String(old)}, which the share does not hold`)
    return n
  }
  const mapped = (old: unknown): string | null => (old === null || old === undefined ? null : id(old))

  // SH-11: tags by name (the same name = the same tag here: reused); the `shared` tag (SH-6)
  const tagIds = new Map<string, string>()
  const reused: string[] = []
  const newTags: Array<{ id: string; name: string }> = []
  const tagFor = (tagName: string): string => {
    const key = tagName.toLowerCase()
    const known = tagIds.get(key)
    if (known) return known
    const existing = db.prepare('SELECT id, name FROM tags WHERE name = ? COLLATE NOCASE').get(tagName) as { id: string; name: string } | undefined
    let tid: string
    if (existing) {
      tid = existing.id
      if (key !== SHARED_TAG) reused.push(`tag "${existing.name}"`)
    } else {
      tid = crypto.randomUUID()
      newTags.push({ id: tid, name: tagName })
    }
    tagIds.set(key, tid)
    return tid
  }
  const shareTagIds = new Map<string, string>()
  for (const r of t('tags')) shareTagIds.set(String(r.id), tagFor(String(r.name)))
  const sharedTagId = tagFor(SHARED_TAG)
  const tagOf = (old: unknown): string => {
    const n = shareTagIds.get(String(old))
    if (!n) throw inconsistent(`a tag link refers to ${String(old)}, which the share does not hold`)
    return n
  }

  // 2. the folder rule and where the top goes
  const fsRows = t('filesystem_items')
  const fsIds = new Set(fsRows.map((r) => String(r.id)))
  const plan = planFolders(fsRows)
  const parentOf = (r: Row): string | null => {
    // the nearest kept ancestor (an image set always keeps its channels), else `Into`
    let cur = str(r.parent_id)
    const seen = new Set<string>()
    while (cur !== null && fsIds.has(cur) && !seen.has(cur)) {
      seen.add(cur)
      const row = fsRows.find((x) => x.id === cur)!
      if (row.type !== 'folder' || plan.keep.has(cur)) return id(cur)
      cur = str(row.parent_id)
    }
    return into
  }
  const placed = fsRows.filter((r) => r.type !== 'folder' || plan.keep.has(String(r.id)))
  const topOrder = ((db.prepare('SELECT MAX(sort_order) AS m FROM filesystem_items WHERE parent_id IS ?').get(into) as { m: number | null }).m ?? -1) + 1

  // 3. the originals: checked against share.json, copied in the RN-1 form under the NEW id (before the transaction; removed again on any failure)
  const imageRows = t('images')
  const rawByImage = new Map(m.rawFiles.map((f) => [f.imageId, f]))
  const dir = originalsDir(root)
  await fsp.mkdir(dir, { recursive: true })
  const written: string[] = []
  const releases: Array<() => void> = []
  const storedOf = new Map<string, string>()
  try {
    for (const img of imageRows) {
      const raw = rawByImage.get(String(img.id))
      if (!raw) throw inconsistent(`no raw file for the image ${String(img.original_filename)}`)
      const src = insideFolder(share.folder, raw.path)
      if (!src || !fs.existsSync(src)) throw new ShareAddRefusal(shareIncompleteText([raw.path]))
      if ((await sha256Stream(src)) !== raw.sha256) throw new ShareAddRefusal(shareIncompleteText([raw.path]))
      const newId = must(img.id, 'an image')
      const contentHash = String(img.content_hash)
      releases.push(protectPendingOriginal(newId, contentHash))
      const stored = readableOriginalName(dir, String(img.original_filename), newId, contentHash, path.extname(src))
      await fsp.copyFile(src, path.join(dir, stored), fs.constants.COPYFILE_EXCL)
      written.push(path.join(dir, stored))
      storedOf.set(newId, path.join(dir, stored))
      for (const c of raw.companions ?? []) {
        const csrc = insideFolder(share.folder, c.path)
        if (!csrc || !fs.existsSync(csrc)) throw new ShareAddRefusal(shareIncompleteText([c.path]))
        const cName = companionNameFor(stored, path.extname(csrc))
        await fsp.copyFile(csrc, path.join(dir, cName), fs.constants.COPYFILE_EXCL)
        written.push(path.join(dir, cName))
      }
    }

    // 4. the rows, as ONE command
    const changes: MutationChange[] = []
    const destCols = new Map<string, Set<string>>()
    const colsOf = (table: string): Set<string> => {
      let c = destCols.get(table)
      if (!c) {
        c = new Set((db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((x) => x.name))
        destCols.set(table, c)
      }
      return c
    }
    const insert = (table: string, row: Row): void => {
      const cols = Object.keys(row).filter((c) => colsOf(table).has(c))
      const values = cols.map((c) => row[c] ?? null)
      changes.push({
        tableName: table,
        entityId: encodeEntityId(table, row),
        updateFn: () => db.prepare(`INSERT INTO ${table} (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...values)
      })
    }
    for (const r of placed) {
      const parent = parentOf(r)
      insert('filesystem_items', { ...r, id: must(r.id, 'an item'), parent_id: parent, sort_order: parent === into ? topOrder + Number(r.sort_order ?? 0) : r.sort_order, is_archived: 0 })
    }
    for (const r of t('acquisitions')) insert('acquisitions', { ...r, id: must(r.id, 'an acquisition') })
    // Prompt 302 (DU-3): a copy's pointer follows its original when the share holds it, else it is cleared (the original stayed behind)
    for (const r of imageRows) insert('images', { ...r, id: must(r.id, 'an image'), image_set_id: mapped(r.image_set_id), acquisition_id: mapped(r.acquisition_id), duplicate_of_image_id: mapped(r.duplicate_of_image_id) })
    for (const r of t('image_replacements')) insert('image_replacements', { ...r, id: must(r.id, 'a replacement record'), image_id: must(r.image_id, 'a replacement record') })
    for (const r of t('annotations'))
      insert('annotations', { ...r, id: must(r.id, 'a crop'), image_id: must(r.image_id, 'a crop'), linked_loading_control_id: mapped(r.linked_loading_control_id), linked_group_id: mapped(r.linked_group_id) })
    for (const r of t('mw_marks')) insert('mw_marks', { ...r, id: must(r.id, 'an MW mark'), image_id: must(r.image_id, 'an MW mark'), linked_group_id: mapped(r.linked_group_id) })
    for (const r of t('mw_mark_crops')) insert('mw_mark_crops', { mw_mark_id: must(r.mw_mark_id, 'an MW mark link'), annotation_id: must(r.annotation_id, 'an MW mark link') })
    for (const r of t('annotation_hidden_channels')) insert('annotation_hidden_channels', { annotation_id: must(r.annotation_id, 'a hidden channel'), image_id: must(r.image_id, 'a hidden channel') })
    for (const r of t('quantification_regions')) insert('quantification_regions', { ...r, id: must(r.id, 'a region'), image_id: must(r.image_id, 'a region') })
    for (const r of t('crop_antibodies')) insert('crop_antibodies', { ...r, annotation_id: must(r.annotation_id, 'an antibody record'), updated_at: r.updated_at ?? nowIso })
    for (const tag of newTags) insert('tags', { id: tag.id, name: tag.name })
    for (const r of t('annotation_tags')) insert('annotation_tags', { annotation_id: must(r.annotation_id, 'a crop tag'), tag_id: tagOf(r.tag_id) })
    for (const r of t('filesystem_folder_tags')) {
      const owner = String(r.folder_id)
      if (fsRows.some((x) => x.id === owner && x.type === 'folder') && !plan.keep.has(owner)) continue // a folder that is not kept takes its tags with it
      insert('filesystem_folder_tags', { folder_id: must(r.folder_id, 'a folder tag'), tag_id: tagOf(r.tag_id) })
    }
    const imageTagKeys = new Set<string>()
    for (const r of t('filesystem_image_tags')) {
      const row = { image_id: must(r.image_id, 'an image tag'), tag_id: tagOf(r.tag_id) }
      imageTagKeys.add(`${row.image_id}::${row.tag_id}`)
      insert('filesystem_image_tags', row)
    }
    const figureRows = t('figure_panels')
    for (const r of figureRows) insert('figure_panels', { ...r, id: must(r.id, 'a figure'), locked_at: null, lock_snapshot_json: null, is_template: 0 })
    const panelTagKeys = new Set<string>()
    for (const r of t('figure_panel_tags')) {
      const row = { panel_id: must(r.panel_id, 'a figure tag'), tag_id: tagOf(r.tag_id) }
      panelTagKeys.add(`${row.panel_id}::${row.tag_id}`)
      insert('figure_panel_tags', row)
    }
    for (const r of t('figure_rows')) insert('figure_rows', { ...r, id: must(r.id, 'a figure row'), panel_id: must(r.panel_id, 'a figure row') })
    for (const r of t('figure_cells'))
      insert('figure_cells', {
        ...r,
        id: must(r.id, 'a figure cell'),
        row_id: must(r.row_id, 'a figure cell'),
        crop_annotation_id: mapped(r.crop_annotation_id),
        cell_group_id: mapped(r.cell_group_id),
        text_value: remapJson(r.text_value, ids), // a bound label names its crop
        style_json: remapJson(r.style_json, ids)
      })
    for (const r of t('cell_groups'))
      insert('cell_groups', { ...r, id: must(r.id, 'a cell group'), panel_id: must(r.panel_id, 'a cell group'), primary_cell_id: must(r.primary_cell_id, 'a cell group'), member_cell_ids_json: remapJson(r.member_cell_ids_json, ids) })
    for (const r of t('panel_shapes')) insert('panel_shapes', { ...r, id: must(r.id, 'a shape'), panel_id: must(r.panel_id, 'a shape'), style_json: remapJson(r.style_json, ids) }) // a chart names its image and regions

    // SH-6: the record and the `shared` tag on each image, image set and figure
    const record = (itemId: string, kind: 'image' | 'imageSet' | 'figure', originalId: string, sha256: string | null): void =>
      insert('shared_from', { id: crypto.randomUUID(), item_id: itemId, item_kind: kind, share_id: m.shareId, source_library: m.sourceLibraryName || 'another library', shared_at: m.createdAt, added_at: nowIso, original_id: originalId, sha256 })
    const imageIds: string[] = []
    const setIds: string[] = []
    const figureIds: string[] = []
    for (const r of imageRows) {
      const nid = must(r.id, 'an image')
      imageIds.push(nid)
      record(nid, 'image', String(r.id), rawByImage.get(String(r.id))?.sha256 ?? null)
      if (!imageTagKeys.has(`${nid}::${sharedTagId}`)) insert('filesystem_image_tags', { image_id: nid, tag_id: sharedTagId })
    }
    for (const r of fsRows.filter((x) => x.type === 'imageSet')) {
      const nid = must(r.id, 'an image set')
      setIds.push(nid)
      record(nid, 'imageSet', String(r.id), null)
    }
    for (const r of figureRows) {
      const nid = must(r.id, 'a figure')
      figureIds.push(nid)
      record(nid, 'figure', String(r.id), null)
      if (!panelTagKeys.has(`${nid}::${sharedTagId}`)) insert('figure_panel_tags', { panel_id: nid, tag_id: sharedTagId })
    }

    mutateMany(db, changes, {
      verify: () => {
        if (options.failInside) throw inconsistent('stopped by the test inside the transaction')
        const broken = db.prepare('PRAGMA foreign_key_check').all() as Array<Record<string, unknown>>
        if (broken.length > 0) throw inconsistent(`${broken.length} broken reference(s): ${JSON.stringify(broken.slice(0, 3))}`)
        const integrity = db.pragma('integrity_check', { simple: true })
        if (integrity !== 'ok') throw inconsistent(`integrity check: ${String(integrity)}`)
      }
    })

    // renditions as for an import (best effort: a missing one is made again when first needed)
    for (const r of imageRows) {
      const nid = id(r.id)
      const stored = nid ? storedOf.get(nid) : undefined
      if (!nid || !stored) continue
      const kind = rawByImage.get(String(r.id))?.kind
      if (kind !== 'file') continue
      await ensureRenditionPath(root, nid, stored, 'preview', 0).catch(() => undefined)
    }
    const message = `Added ${name}.${duplicates > 0 ? ` ${shareDuplicatesText(duplicates)}` : ''}`
    // SH-11: the fonts the added figures ask for (the renderer says which are missing here) and the formats that need the experimental switch
    const fonts = new Set<string>()
    const jsonTexts = [...t('figure_cells').map((r) => r.style_json), ...t('panel_shapes').map((r) => r.style_json), ...figureRows.flatMap((r) => Object.values(r))]
    for (const text of jsonTexts) if (typeof text === 'string') for (const f of text.matchAll(/"(?:fontFamily|textFontFamily)"\s*:\s*"([^"]+)"/g)) fonts.add(f[1])
    const experimental: Array<{ imageId: string; text: string }> = []
    if (options.experimentalFormats !== true)
      for (const [nid, stored] of storedOf) {
        const format = identifyInstrumentFormat(stored)
        if (format && format.confidence === 'SYNTHETIC-ONLY') experimental.push({ imageId: nid, text: shareExperimentalText(format.label, settingsPage('formats').title) })
      }
    return { name, figureIds, imageIds, setIds, rowCount: changes.length, duplicates, message, reused, renamed: [], fonts: [...fonts].sort(), experimental }
  } catch (error) {
    for (const f of written) await fsp.rm(f, { force: true }).catch(() => undefined)
    if (error instanceof ShareAddRefusal) throw error
    throw new ShareAddRefusal(shareInconsistentText(name), error instanceof Error ? error.message : String(error))
  } finally {
    for (const release of releases) release()
  }
}

// ---------------------------------------------------------------- `Look inside` (view only, as a review package)
// The unpacked library and its raw files (under their stored names, so the library finds them) are copied into `<cacheBase>/<sha12 of the .blotshare>/library`;
// reviewSession.ts opens that copy view-only. Nothing is written to the share folder or to the open library.
export async function prepareLookInside(share: OpenedShare, cacheBase: string): Promise<{ cacheDir: string; libraryRoot: string; sha256: string }> {
  const sha256 = await sha256Stream(share.sharePath)
  const cacheDir = path.join(cacheBase, `share-${sha256.slice(0, 12)}`)
  await fsp.rm(cacheDir, { recursive: true, force: true })
  await fsp.mkdir(cacheDir, { recursive: true })
  try {
    const libraryRoot = path.join(cacheDir, SHARE_LIBRARY_DIR)
    await fsp.cp(share.libRoot, libraryRoot, { recursive: true })
    const dir = originalsDir(libraryRoot)
    await fsp.mkdir(dir, { recursive: true })
    const lib = new Database(path.join(libraryRoot, 'project.sqlite'), { readonly: true, fileMustExist: true })
    try {
      for (const raw of share.manifest.rawFiles) {
        const src = insideFolder(share.folder, raw.path)
        if (!src || !fs.existsSync(src)) continue // shown as `Stored file missing`, as in any library
        const img = lib.prepare('SELECT original_filename, content_hash FROM images WHERE id = ?').get(raw.imageId) as { original_filename: string; content_hash: string } | undefined
        if (!img) continue
        const stored = readableOriginalName(dir, img.original_filename, raw.imageId, img.content_hash, path.extname(src))
        await fsp.copyFile(src, path.join(dir, stored))
        for (const c of raw.companions ?? []) {
          const csrc = insideFolder(share.folder, c.path)
          if (csrc && fs.existsSync(csrc)) await fsp.copyFile(csrc, path.join(dir, companionNameFor(stored, path.extname(csrc))))
        }
      }
    } finally {
      lib.close()
    }
    return { cacheDir, libraryRoot, sha256 }
  } catch (error) {
    await fsp.rm(cacheDir, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }
}
