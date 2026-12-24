// §10A.1 - the Gallery renditions store: derived, rebuildable pictures of finished figures, hash-keyed under the library's assets:
//   assets/gallery/<figureId>/<contentHash>/{thumb,view,full}.png
// A figure's folder holds its CURRENT hash and (until the sweep) the previous one, so a stale card can keep showing the old render with an
// `Updating` mark. Writes are atomic (temp file, then rename). Pure fs + path: no Electron, no DB (the sweep takes the live figure ids).
import fs from 'node:fs'
import path from 'node:path'
import { derivedCacheRoot } from '../viewOnly'
import type { GalleryFigureMeta, GalleryRenditionKind } from '../../shared/galleryTypes'

const KINDS: readonly GalleryRenditionKind[] = ['thumb', 'view', 'full']
const HASH_RE = /^[0-9a-f]{20,64}$/
const ID_RE = /^[A-Za-z0-9._-]+$/

export function galleryRoot(projectRoot: string): string {
  return path.join(derivedCacheRoot(projectRoot), 'assets', 'gallery') // Q-2: outside an open package's copy
}

// Ids and hashes arrive over IPC: refuse anything that could leave the store.
function assertSafe(figureId: string, hash: string): void {
  if (!ID_RE.test(figureId) || !HASH_RE.test(hash)) throw new Error('Invalid gallery rendition key')
}

export function renditionDir(projectRoot: string, figureId: string, hash: string): string {
  assertSafe(figureId, hash)
  return path.join(galleryRoot(projectRoot), figureId, hash)
}

export function renditionPath(projectRoot: string, figureId: string, hash: string, kind: GalleryRenditionKind): string {
  return path.join(renditionDir(projectRoot, figureId, hash), `${kind}.png`)
}

export function haveRenditions(projectRoot: string, figureId: string, hash: string): GalleryRenditionKind[] {
  return KINDS.filter((kind) => fs.existsSync(renditionPath(projectRoot, figureId, hash, kind)))
}

// The newest hash folder for the figure other than `currentHash` (by modified time) that has at least a thumb or view: the "previous render".
export function previousHash(projectRoot: string, figureId: string, currentHash: string): string | null {
  if (!ID_RE.test(figureId)) return null
  const dir = path.join(galleryRoot(projectRoot), figureId)
  let names: string[]
  try {
    names = fs.readdirSync(dir)
  } catch {
    return null
  }
  let best: { name: string; time: number } | null = null
  for (const name of names) {
    if (name === currentHash || !HASH_RE.test(name)) continue
    if (haveRenditions(projectRoot, figureId, name).length === 0) continue
    let time: number
    try {
      time = fs.statSync(path.join(dir, name)).mtimeMs
    } catch {
      continue
    }
    if (!best || time > best.time) best = { name, time }
  }
  return best?.name ?? null
}

export function writeRendition(projectRoot: string, figureId: string, hash: string, kind: GalleryRenditionKind, bytes: Uint8Array): void {
  if (!KINDS.includes(kind)) throw new Error('Invalid gallery rendition kind')
  const dir = renditionDir(projectRoot, figureId, hash)
  fs.mkdirSync(dir, { recursive: true })
  const final = renditionPath(projectRoot, figureId, hash, kind)
  const temp = `${final}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(temp, bytes)
  fs.renameSync(temp, final)
}

export function metaPath(projectRoot: string, figureId: string, hash: string): string {
  return path.join(renditionDir(projectRoot, figureId, hash), 'meta.json')
}

export function writeMeta(projectRoot: string, figureId: string, hash: string, meta: GalleryFigureMeta): void {
  if (!(Number.isFinite(meta.fullWidth) && Number.isFinite(meta.fullHeight) && meta.fullWidth > 0 && meta.fullHeight > 0)) throw new Error('Invalid gallery meta')
  fs.mkdirSync(renditionDir(projectRoot, figureId, hash), { recursive: true })
  fs.writeFileSync(metaPath(projectRoot, figureId, hash), JSON.stringify({ fullWidth: Math.round(meta.fullWidth), fullHeight: Math.round(meta.fullHeight) }))
}

export function readMeta(projectRoot: string, figureId: string, hash: string): GalleryFigureMeta | null {
  try {
    const raw = JSON.parse(fs.readFileSync(metaPath(projectRoot, figureId, hash), 'utf8')) as Partial<GalleryFigureMeta>
    return typeof raw.fullWidth === 'number' && typeof raw.fullHeight === 'number' && raw.fullWidth > 0 && raw.fullHeight > 0 ? { fullWidth: raw.fullWidth, fullHeight: raw.fullHeight } : null
  } catch {
    return null
  }
}

export function readRendition(projectRoot: string, figureId: string, hash: string, kind: GalleryRenditionKind): Buffer | null {
  try {
    return fs.readFileSync(renditionPath(projectRoot, figureId, hash, kind))
  } catch {
    return null
  }
}

function removeQuietly(target: string): void {
  try {
    fs.rmSync(target, { recursive: true, force: true })
  } catch {
    // retried by the next sweep
  }
}

export interface GallerySweepResult {
  removedFigures: string[]
  removedHashes: string[]
}

// Retention: a figure's folder is removed when the figure is gone, a template or trashed (`liveFigureIds` = the non-template, non-trashed set);
// inside a live figure's folder only the `keep` newest hash folders survive (its current render and the previous one). Also drops stray temp files.
// `currentHashes` (when known) is always kept regardless of age.
export function sweepGalleryRenditions(projectRoot: string, liveFigureIds: ReadonlySet<string>, currentHashes: ReadonlyMap<string, string> = new Map(), keep = 2): GallerySweepResult {
  const result: GallerySweepResult = { removedFigures: [], removedHashes: [] }
  const root = galleryRoot(projectRoot)
  let figureDirs: string[]
  try {
    figureDirs = fs.readdirSync(root)
  } catch {
    return result
  }
  for (const figureId of figureDirs) {
    const figureDir = path.join(root, figureId)
    if (!liveFigureIds.has(figureId)) {
      removeQuietly(figureDir)
      result.removedFigures.push(figureId)
      continue
    }
    let hashes: Array<{ name: string; time: number }>
    try {
      hashes = fs
        .readdirSync(figureDir)
        .filter((n) => HASH_RE.test(n))
        .map((name) => ({ name, time: fs.statSync(path.join(figureDir, name)).mtimeMs }))
        .sort((a, b) => b.time - a.time)
    } catch {
      continue
    }
    const current = currentHashes.get(figureId)
    const kept = new Set<string>(hashes.slice(0, keep).map((h) => h.name))
    if (current) kept.add(current)
    for (const h of hashes) {
      if (kept.has(h.name)) continue
      removeQuietly(path.join(figureDir, h.name))
      result.removedHashes.push(`${figureId}/${h.name}`)
    }
    // stray temp files from an interrupted write
    for (const h of hashes) {
      if (!kept.has(h.name)) continue
      try {
        for (const f of fs.readdirSync(path.join(figureDir, h.name))) if (f.endsWith('.tmp')) removeQuietly(path.join(figureDir, h.name, f))
      } catch {
        // ignore
      }
    }
  }
  return result
}
