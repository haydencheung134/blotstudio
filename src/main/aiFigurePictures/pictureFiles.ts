// Prompt 234 (spec 10D AI-21) - where the app keeps the figure pictures it saves for the AI assistant, and how they are READ. Shared by the app (pictureWriter.ts writes)
// and the read-only MCP server (view_figure / view_folder read). Never inside a library: <userData>/ai-figure-pictures/<library key>/<figure id>.png + .json.
// The library key (DEFAULT) is a hash of the library folder's path, never shown; app and server normalise the path the same way. Reads only (the server's graph
// test checks that this file writes nothing and makes no crypto hash: the key uses the shared pure hashString).
import fs from 'node:fs'
import path from 'node:path'
import { hashString } from '../../shared/galleryHash'

export const AI_FIGURE_PICTURES_DIR = 'ai-figure-pictures'

export interface FigurePictureMeta {
  figureId: string
  fingerprint: string
  savedAt: string // ISO UTC
  width: number
  height: number
  scale?: number // output pixels per figure unit (the PNG export's density; exports use 3)
  figureName: string
  // Prompt 263 (FL-3): the same drawing at up to 4096 px long edge, saved beside it as <figure id>.large.png (written before this note, so a note naming it describes a whole file)
  large?: { width: number; height: number; scale: number }
}

export interface SavedFigurePicture {
  png: Buffer
  meta: FigurePictureMeta
}

function realOrResolved(p: string): string {
  try {
    return fs.realpathSync.native(p)
  } catch {
    return path.resolve(p)
  }
}

export function libraryKey(libraryRoot: string, platform: NodeJS.Platform = process.platform): string {
  let p = realOrResolved(libraryRoot).replace(/[\\/]+$/, '')
  if (platform === 'win32') p = p.replace(/\//g, '\\').toLowerCase()
  return hashString(p)
}

// figure ids are UUIDs: anything else could leave the folder, so it has no picture
export function safeFigureId(id: string): boolean {
  return /^[A-Za-z0-9_-]{1,80}$/.test(id)
}

export function picturesRoot(userData: string): string {
  return path.join(userData, AI_FIGURE_PICTURES_DIR)
}

export function libraryPicturesDir(userData: string, libraryRoot: string): string {
  return path.join(picturesRoot(userData), libraryKey(libraryRoot))
}

export function picturePaths(userData: string, libraryRoot: string, figureId: string): { png: string; json: string; large: string } {
  const dir = libraryPicturesDir(userData, libraryRoot)
  return { png: path.join(dir, `${figureId}.png`), json: path.join(dir, `${figureId}.json`), large: path.join(dir, `${figureId}.large.png`) }
}

function largeOf(v: unknown): FigurePictureMeta['large'] | null {
  const o = v as Record<string, unknown> | null
  if (!o || typeof o !== 'object' || typeof o['width'] !== 'number' || typeof o['height'] !== 'number' || typeof o['scale'] !== 'number') return null
  return { width: o['width'], height: o['height'], scale: o['scale'] }
}

function parseMeta(text: string, figureId: string): FigurePictureMeta | null {
  try {
    const v = JSON.parse(text) as Record<string, unknown>
    if (v['figureId'] !== figureId || typeof v['fingerprint'] !== 'string' || typeof v['savedAt'] !== 'string') return null
    return {
      figureId,
      fingerprint: v['fingerprint'],
      savedAt: v['savedAt'],
      width: typeof v['width'] === 'number' ? v['width'] : 0,
      height: typeof v['height'] === 'number' ? v['height'] : 0,
      ...(typeof v['scale'] === 'number' ? { scale: v['scale'] } : {}),
      figureName: typeof v['figureName'] === 'string' ? v['figureName'] : '',
      ...(largeOf(v['large']) ? { large: largeOf(v['large'])! } : {})
    }
  } catch {
    return null
  }
}

export function readPictureMeta(userData: string, libraryRoot: string, figureId: string): FigurePictureMeta | null {
  if (!safeFigureId(figureId)) return null
  const p = picturePaths(userData, libraryRoot, figureId)
  try {
    return parseMeta(fs.readFileSync(p.json, 'utf8'), figureId)
  } catch {
    return null
  }
}

// the picture and its note, or null when either is missing or unreadable
export function readSavedPicture(userData: string, libraryRoot: string, figureId: string): SavedFigurePicture | null {
  const meta = readPictureMeta(userData, libraryRoot, figureId)
  if (!meta) return null
  try {
    return { png: fs.readFileSync(picturePaths(userData, libraryRoot, figureId).png), meta }
  } catch {
    return null
  }
}

// Prompt 263 (FL-3): the large picture (up to 4096 px) and its note; null when the note names none or the file is missing (an older save: the 1568 px one is used)
export function readSavedLargePicture(userData: string, libraryRoot: string, figureId: string): SavedFigurePicture | null {
  const meta = readPictureMeta(userData, libraryRoot, figureId)
  if (!meta || !meta.large) return null
  try {
    return { png: fs.readFileSync(picturePaths(userData, libraryRoot, figureId).large), meta }
  } catch {
    return null
  }
}

// the figure ids that have a note in this library's folder
export function savedFigureIds(userData: string, libraryRoot: string): string[] {
  try {
    return fs
      .readdirSync(libraryPicturesDir(userData, libraryRoot))
      .filter((f) => f.endsWith('.json'))
      .map((f) => f.slice(0, -5))
      .filter(safeFigureId)
  } catch {
    return []
  }
}
