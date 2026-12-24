// Prompt 272 (spec Rev 326 RN-2) - Settings > Storage `Give stored files readable names`: renames existing originals (legacy `<id>.<ext>` and versioned
// `<id>.r<hash12>.<ext>`, with their `.inf` / `.chan` companions) to the RN-1 form `<readable> -- <id>.r<hash12>.<ext>`. No database change and no undo: the
// rename log `assets/originals/rename-log-<YYYY-MM-DD HHmm>.json` (old -> new) is written FIRST and is the record. Stops at the first failure; every file keeps
// working either way, because the resolver reads both forms. Refused while the library is view-only or paused, while another `project*.sqlite` copy is in the
// folder, or while another computer's open-note is fresh (that copy or computer may be looking the files up at the same moment).
import type Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'
import { COMPANION_EXTENSIONS, hash12, MAX_STORED_PATH, originalsDir, parseVersionedName, READABLE_MAX, READABLE_SEPARATOR, readablePart, renditionsRoot } from './originalFiles'
import { mayDeleteOriginals } from './originalsGuard'

export const RENAME_LOG_PREFIX = 'rename-log-'

export interface ReadableRenameEntry {
  from: string // file names in assets/originals
  to: string
}

export interface ReadableRenamePlan {
  entries: ReadableRenameEntry[]
  // legacy originals become versioned: their previews move into the hash-keyed folder (best effort; they are rebuilt when missing)
  renditionMoves: Array<{ imageId: string; hash12: string }>
}

export type ReadableRenameResult =
  | { ok: true; renamed: number; total: number; logName: string | null; message: string }
  | { ok: false; renamed: number; total: number; logName: string | null; message: string }

export { readableRenameConfirmText as renameConfirmText } from '../../shared/storageTypes'
export const renameStoppedText = (n: number, m: number, file: string, reason: string): string =>
  `Renamed ${n} of ${m}; ${file} could not be renamed: ${reason}. The rest keep their old names and still work.`
export const RENAME_NOTHING_TEXT = 'Every stored file already has a readable name.'
export const RENAME_VIEW_ONLY_TEXT = 'Not in a review package: it is view only.'
export const RENAME_PAUSED_TEXT = 'The library is paused: click in the window to take it back first.'

// The refusal (null = allowed) for the folder: another database copy in the folder, or another computer holding the library (the RS-5 rule of deletions)
export function readableRenameRefusal(root: string, state: { viewOnly: boolean; paused: boolean }): string | null {
  if (state.viewOnly) return RENAME_VIEW_ONLY_TEXT
  if (state.paused) return RENAME_PAUSED_TEXT
  const allowed = mayDeleteOriginals(root)
  if (!allowed.ok) return `Stored files are not renamed now: ${allowed.reason}.`
  return null
}

const isCompanion = (name: string): boolean => COMPANION_EXTENSIONS.has(path.extname(name).toLowerCase())
const EXT_ROOM = 8 // the longest extension a stem's files may carry (`.tiff`, `.chan`, `.mscn` ...): one readable part for the whole stem

export function planReadableRename(db: Database.Database, root: string): ReadableRenamePlan {
  const dir = originalsDir(root)
  let names: string[]
  try {
    names = fs.readdirSync(dir).filter((name) => fs.statSync(path.join(dir, name)).isFile())
  } catch {
    return { entries: [], renditionMoves: [] }
  }
  const rows = new Map((db.prepare('SELECT id, original_filename, content_hash FROM images').all() as Array<{ id: string; original_filename: string; content_hash: string }>).map((r) => [r.id, r]))
  const taken = new Set(names.map((n) => n.toLowerCase()))
  const entries: ReadableRenameEntry[] = []
  const renditionMoves: ReadableRenamePlan['renditionMoves'] = []
  const versionedIds = new Set(names.map((n) => parseVersionedName(n)?.imageId).filter((id): id is string => typeof id === 'string'))
  // group the files by the stem they share with their companions
  const stems = new Map<string, { plainStem: string; imageId: string; legacy: boolean; files: string[] }>()
  for (const name of names) {
    if (name.includes('.tmp') || name.includes('.replace-tmp') || name.startsWith(RENAME_LOG_PREFIX)) continue
    const parsed = parseVersionedName(name)
    if (parsed) {
      if (parsed.readable !== null || !rows.has(parsed.imageId)) continue
      const plainStem = path.basename(name, path.extname(name))
      const group = stems.get(plainStem) ?? { plainStem, imageId: parsed.imageId, legacy: false, files: [] }
      group.files.push(name)
      stems.set(plainStem, group)
      continue
    }
    const id = name.split('.')[0]
    const row = rows.get(id)
    // a legacy `<id>.<ext>` is the original only while no versioned file exists for that id (originalFiles.ts); otherwise it is left alone
    if (!row || versionedIds.has(id) || name !== `${id}${path.extname(name)}`) continue
    const plainStem = `${id}.r${hash12(row.content_hash)}`
    const group = stems.get(plainStem) ?? { plainStem, imageId: id, legacy: true, files: [] }
    group.files.push(name)
    stems.set(plainStem, group)
  }
  for (const group of stems.values()) {
    if (!group.files.some((name) => !isCompanion(name))) continue // a companion without its original: left as it is
    const row = rows.get(group.imageId)!
    const room = MAX_STORED_PATH - path.join(dir, group.plainStem).length - EXT_ROOM - READABLE_SEPARATOR.length
    const readable = readablePart(row.original_filename, Math.min(READABLE_MAX, room))
    if (!readable) continue // RN-3: no room for a readable part; the file keeps its name
    const stem = `${readable}${READABLE_SEPARATOR}${group.plainStem}`
    // the original first, its companions after it (so a stop half-way never leaves a renamed companion beside an old-named original)
    const ordered = [...group.files].sort((a, b) => Number(isCompanion(a)) - Number(isCompanion(b)))
    for (const from of ordered) {
      const to = `${stem}${path.extname(from).toLowerCase()}`
      if (taken.has(to.toLowerCase())) continue
      taken.add(to.toLowerCase())
      entries.push({ from, to })
    }
    if (group.legacy) renditionMoves.push({ imageId: group.imageId, hash12: group.plainStem.slice(-12) })
  }
  return { entries, renditionMoves }
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

// `rename-log-<YYYY-MM-DD HHmm>.json` (local time); ` (2)` when one with that minute is already there
export function renameLogName(dir: string, at = new Date()): string {
  const stamp = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}${pad(at.getMinutes())}`
  let name = `${RENAME_LOG_PREFIX}${stamp}.json`
  for (let n = 2; fs.existsSync(path.join(dir, name)); n++) name = `${RENAME_LOG_PREFIX}${stamp} (${n}).json`
  return name
}

export interface RunReadableRenameOptions {
  failAt?: number // verify scripts only: the n-th rename (0-based) fails as if the file were in use
  onProgress?: (done: number, total: number) => void
}

export function runReadableRename(db: Database.Database, root: string, plan: ReadableRenamePlan = planReadableRename(db, root), options: RunReadableRenameOptions = {}): ReadableRenameResult {
  const dir = originalsDir(root)
  const total = plan.entries.length
  if (total === 0) return { ok: true, renamed: 0, total: 0, logName: null, message: RENAME_NOTHING_TEXT }
  const logName = renameLogName(dir)
  try {
    const log = { format: 1, madeBy: 'BlotStudio', createdAt: new Date().toISOString(), note: 'Stored files renamed to readable names (Settings > Storage). old -> new, in assets/originals.', renames: plan.entries.map((e) => ({ old: e.from, new: e.to })) }
    fs.writeFileSync(path.join(dir, `${logName}.tmp`), JSON.stringify(log, null, 2), 'utf8')
    fs.renameSync(path.join(dir, `${logName}.tmp`), path.join(dir, logName))
  } catch (error) {
    return { ok: false, renamed: 0, total, logName: null, message: `Nothing was renamed: the rename log could not be written (${error instanceof Error ? error.message : String(error)}).` }
  }
  let renamed = 0
  for (const entry of plan.entries) {
    try {
      if (options.failAt === renamed) throw new Error('the file is in use')
      if (fs.existsSync(path.join(dir, entry.to))) throw new Error('a file with the new name is already there')
      fs.renameSync(path.join(dir, entry.from), path.join(dir, entry.to))
    } catch (error) {
      const reason = error instanceof Error ? error.message.replace(/^[A-Z]+: /, '').replace(/,.*$/, '') : String(error)
      return { ok: false, renamed, total, logName, message: renameStoppedText(renamed, total, entry.from, reason) }
    }
    renamed++
    options.onProgress?.(renamed, total)
  }
  for (const move of plan.renditionMoves) moveLegacyRenditions(root, move.imageId, move.hash12)
  return { ok: true, renamed, total, logName, message: `Renamed ${total} stored files to readable names. The list of old and new names is in assets/originals/${logName}.` }
}

// the previews of a legacy original lived in renditions/<id>/; its new versioned name reads them from renditions/<id>/r<hash12>/ (missing ones are rebuilt anyway)
function moveLegacyRenditions(root: string, imageId: string, h12: string): void {
  const from = renditionsRoot(root, imageId)
  const to = path.join(from, `r${h12}`)
  try {
    const files = fs.readdirSync(from, { withFileTypes: true }).filter((e) => e.isFile())
    if (files.length === 0) return
    fs.mkdirSync(to, { recursive: true })
    for (const f of files) if (!fs.existsSync(path.join(to, f.name))) fs.renameSync(path.join(from, f.name), path.join(to, f.name))
  } catch {
    // previews are rebuilt when missing
  }
}
