// §8.3.4.2 — where an image's original file (and the renditions derived from it) live.
//
// The DB row decides which file is the original: `images.id` + `images.content_hash`.
//   legacy original     assets/originals/<imageId>.<ext>                 renditions: assets/renditions/<imageId>/
//   replaced original   assets/originals/<imageId>.r<hash12>.<ext>       renditions: assets/renditions/<imageId>/r<hash12>/
//   readable original   assets/originals/<readable> -- <imageId>.r<hash12>.<ext>  (Prompt 272, RN-1: every original written from now on; renditions as versioned)
// The readable part is the original file's name (Explorer search finds the scanner name); the id and hash stay, so every lookup works on both forms. A stored file is
// never renamed by an app rename (RN-1); only the one-off `Give stored files readable names` (RN-2, readableRename.ts) renames old ones.
// A replacement NEVER overwrites a file (an undo/redo step may need it); renditions are keyed on the
// original's content hash through the directory they live in, so they can never be stale after an
// undo/redo, and old ones are not deleted eagerly (the retention sweep removes them with their original).
import type Database from 'better-sqlite3'
import fs from 'node:fs/promises'
import fsSync from 'node:fs'
import path from 'node:path'
import { derivedCacheRoot } from '../viewOnly'

// `<imageId>.r<hash12>.<ext>` or `<readable> -- <imageId>.r<hash12>.<ext>` (the readable part may hold dots and ` -- `; the id never holds a dot or a space)
const VERSIONED_RE = /^(?:(.+) -- )?([^.\s]+)\.r([0-9a-f]{12})\.([^.]+)$/
export const READABLE_SEPARATOR = ' -- '
export const READABLE_MAX = 60 // RN-1: at most 60 characters, cut at a word boundary
export const MAX_STORED_PATH = 240 // RN-3: a full path longer than this shortens the readable part first

export function hash12(contentHash: string): string {
  return contentHash.slice(0, 12).toLowerCase()
}

export function originalsDir(projectRoot: string): string {
  return path.join(projectRoot, 'assets', 'originals')
}

export function renditionsRoot(projectRoot: string, imageId: string): string {
  return path.join(derivedCacheRoot(projectRoot), 'assets', 'renditions', imageId) // Q-2: outside an open package's copy
}

export function versionedOriginalName(imageId: string, contentHash: string, ext: string): string {
  const clean = ext.startsWith('.') ? ext : `.${ext}`
  return `${imageId}.r${hash12(contentHash)}${clean.toLowerCase()}`
}

export function parseVersionedName(fileName: string): { imageId: string; hash12: string; readable: string | null; ext: string } | null {
  const match = VERSIONED_RE.exec(fileName)
  return match ? { imageId: match[2], hash12: match[3], readable: match[1] ?? null, ext: `.${match[4]}` } : null
}

// RN-1: the readable part of a stored name, from the original file's name: no extension, Windows-illegal characters (and control characters) and trailing dots /
// spaces replaced by `_`, at most `max` characters cut at a word boundary (a hard cut when the first word is longer). '' when nothing readable is left.
export function readablePart(originalName: string, max = READABLE_MAX): string {
  const base = path.basename(String(originalName).replace(/\\/g, '/'))
  const ext = path.extname(base)
  // eslint-disable-next-line no-control-regex
  let text = (ext && ext !== base ? base.slice(0, -ext.length) : base).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').trim()
  if (max <= 0) return ''
  if (text.length > max) {
    const cut = text.slice(0, max + 1)
    const boundary = Math.max(cut.lastIndexOf(' '), cut.lastIndexOf('_'), cut.lastIndexOf('-'))
    text = (boundary >= Math.min(12, max / 2) ? cut.slice(0, boundary) : text.slice(0, max)).trim()
  }
  text = text.replace(/[. ]+$/, (tail) => '_'.repeat(tail.length))
  return /[^_\s]/.test(text) ? text : ''
}

// RN-1 + RN-3: the stored name of a new original in `dir`. The readable part is shortened until the full path fits in MAX_STORED_PATH characters; when even an
// empty one does not fit, the plain `<imageId>.r<hash12>.<ext>` is used (an import never fails over a name).
export function readableOriginalName(dir: string, originalName: string, imageId: string, contentHash: string, ext: string): string {
  const plain = versionedOriginalName(imageId, contentHash, ext)
  const room = MAX_STORED_PATH - path.join(dir, plain).length - READABLE_SEPARATOR.length
  const readable = readablePart(originalName, Math.min(READABLE_MAX, room))
  return readable ? `${readable}${READABLE_SEPARATOR}${plain}` : plain
}

// the companion of a stored original (Typhoon `.inf`, channel `.chan`): the original's own stem + the companion's extension
export function companionNameFor(storedName: string, companionExt: string): string {
  return `${path.basename(storedName, path.extname(storedName))}${companionExt.toLowerCase()}`
}

// RN-1's rename after a write (renameToReadable) lives in originalFilesRename.ts: this module is reached by the MCP server and only reads.

// every stored file of one image id, in either form (legacy `<id>.<ext>` / `<id>_...`, versioned, readable): used to remove an image's just-written files
export function isStoredFileOf(fileName: string, imageId: string): boolean {
  return fileName.startsWith(`${imageId}.`) || fileName.startsWith(`${imageId}_`) || parseVersionedName(fileName)?.imageId === imageId
}

// The row's original: the versioned file for its hash. The legacy `<imageId>.<ext>` is used ONLY for an
// image that has never been replaced, i.e. when NO versioned original exists on disk for that image id:
// the first replacement renames the legacy file to its versioned name, so from then on every hash the
// image ever had has its own versioned file. If versioned originals exist but none matches the row's
// hash, the file is missing: that is an error, never a silently wrong picture. Nothing is hashed here.
// Companion files stored beside an original (Prompt 137: the Typhoon `.inf` next to its `.img`) are never THE original. The legacy lookup takes the first `<imageId>.<ext>`
// that is not a companion, so `<id>.inf` can never be mistaken for the image whatever order the directory lists them in.
export const COMPANION_EXTENSIONS = new Set(['.inf', '.chan'])
const isCompanion = (name: string): boolean => COMPANION_EXTENSIONS.has(path.extname(name).toLowerCase())
function legacyOriginalName(entries: string[], imageId: string): string | undefined {
  const own = entries.filter((name) => name.startsWith(`${imageId}.`) && !name.includes('.tmp') && !name.includes('.replace-tmp'))
  return own.find((name) => !COMPANION_EXTENSIONS.has(path.extname(name).toLowerCase())) ?? own[0]
}

export const MISSING_ORIGINAL_MESSAGE = 'The image file for this entry is missing'

export async function resolveOriginalPath(projectRoot: string, imageId: string, contentHash: string): Promise<string> {
  const dir = originalsDir(projectRoot)
  let entries: string[]
  try {
    entries = await fs.readdir(dir)
  } catch {
    throw new Error(`${MISSING_ORIGINAL_MESSAGE} (image ${imageId}).`)
  }
  const wanted = hash12(contentHash)
  const own = entries.filter((name) => parseVersionedName(name)?.imageId === imageId)
  // a readable or versioned companion (`<stem>.inf`, `<stem>.chan`) has the same id and hash as its original: never THE original
  const versioned = own.find((name) => parseVersionedName(name)!.hash12 === wanted && !isCompanion(name))
  if (versioned) return path.join(dir, versioned)
  if (own.length === 0) {
    const legacy = legacyOriginalName(entries, imageId)
    if (legacy) return path.join(dir, legacy)
  }
  throw new Error(`${MISSING_ORIGINAL_MESSAGE} (image ${imageId}).`)
}

// Synchronous twin of resolveOriginalPath for the schema migration (a better-sqlite3 open is synchronous). Returns null instead of throwing.
export function resolveOriginalPathSync(projectRoot: string, imageId: string, contentHash: string): string | null {
  const dir = originalsDir(projectRoot)
  let entries: string[]
  try {
    entries = fsSync.readdirSync(dir)
  } catch {
    return null
  }
  const wanted = hash12(contentHash)
  const own = entries.filter((name) => parseVersionedName(name)?.imageId === imageId)
  // a readable or versioned companion (`<stem>.inf`, `<stem>.chan`) has the same id and hash as its original: never THE original
  const versioned = own.find((name) => parseVersionedName(name)!.hash12 === wanted && !isCompanion(name))
  if (versioned) return path.join(dir, versioned)
  if (own.length === 0) {
    const legacy = legacyOriginalName(entries, imageId)
    if (legacy) return path.join(dir, legacy)
  }
  return null
}

// Prompt 256 (RS-2): the image's stored original cannot be found (its row stays; the views say `Stored file missing`)
export function storedFileMissing(db: Database.Database, projectRoot: string, imageId: string): boolean {
  const row = db.prepare('SELECT content_hash FROM images WHERE id = ?').get(imageId) as { content_hash: string } | undefined
  return row !== undefined && resolveOriginalPathSync(projectRoot, imageId, row.content_hash) === null
}

// Renditions live beside the original they were derived from.
export function renditionDirFor(projectRoot: string, imageId: string, originalPath: string): string {
  const parsed = parseVersionedName(path.basename(originalPath))
  const root = renditionsRoot(projectRoot, imageId)
  return parsed ? path.join(root, `r${parsed.hash12}`) : root
}

// Files an in-flight replacement has written but whose images row is not committed yet: the retention
// sweep must not treat them as unreferenced.
const pendingKeys = new Map<string, number>()

export function originalKey(imageId: string, contentHash: string): string {
  return `${imageId}:${hash12(contentHash)}`
}

export function protectPendingOriginal(imageId: string, contentHash: string): () => void {
  const key = originalKey(imageId, contentHash)
  pendingKeys.set(key, (pendingKeys.get(key) ?? 0) + 1)
  return () => {
    const count = (pendingKeys.get(key) ?? 1) - 1
    if (count <= 0) pendingKeys.delete(key)
    else pendingKeys.set(key, count)
  }
}

export function isPendingOriginal(key: string): boolean {
  return pendingKeys.has(key)
}

export function hasPendingOriginals(): boolean {
  return pendingKeys.size > 0
}
