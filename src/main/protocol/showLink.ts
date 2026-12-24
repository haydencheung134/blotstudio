// Prompt 307 (spec Rev 338 FP-3) - `blotstudio://show?library=<id>&path=<library-relative path>`: parsing and the path check, Electron-free so a test can drive it
// without the shell. A link is followed only when its library is one this app knows (the open library or the recent-libraries list, matched by its key) and its
// path stays INSIDE that library after every symlink / junction is resolved. The handler (showLinkIpc.ts) then shows a file selected in File Explorer or opens
// a FOLDER; it never opens or runs a file.
import path from 'node:path'
import { SHOW_LINK_HOST, SHOW_LINK_SCHEME } from '../../shared/showLink'

export interface ShowLinkRequest {
  libraryId: string
  segments: string[] // the library-relative path, one name per entry
}

export type ShowLinkParse = { ok: true; request: ShowLinkRequest } | { ok: false; why: string }

const MAX_URL = 4096

export const isShowLinkArg = (arg: string): boolean => arg.toLowerCase().startsWith(`${SHOW_LINK_SCHEME}:`)

// the links among a command line's arguments (Windows starts the app with the link as one argument)
export function showLinksFromCommandLine(argv: readonly string[]): string[] {
  return argv.filter((a) => typeof a === 'string' && isShowLinkArg(a)).slice(0, 10)
}

// one name of the path: no separators, nothing Windows would rewrite into another name (`..`, `...`, a trailing dot or space), no drive / stream colon, no control character
function badSegment(s: string): string | null {
  if (s.length === 0) return 'an empty name'
  if (/^\.+$/.test(s)) return 'a dot name'
  if (/[.\s]$/.test(s)) return 'a name ending in a dot or a space'
  if (/[\\/:*?"<>|]/.test(s)) return 'a character not allowed in a name'
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f]/.test(s)) return 'a control character'
  return null
}

export function parseShowLink(raw: string): ShowLinkParse {
  if (typeof raw !== 'string' || raw.length > MAX_URL || !isShowLinkArg(raw)) return { ok: false, why: 'not a blotstudio link' }
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return { ok: false, why: 'not a well-formed link' }
  }
  if (url.protocol !== `${SHOW_LINK_SCHEME}:` || url.hostname.toLowerCase() !== SHOW_LINK_HOST || (url.pathname !== '' && url.pathname !== '/')) return { ok: false, why: 'not a show link' }
  if (url.username || url.password || url.port) return { ok: false, why: 'not a show link' }
  const libraries = url.searchParams.getAll('library')
  const paths = url.searchParams.getAll('path')
  if (libraries.length !== 1 || paths.length !== 1) return { ok: false, why: 'the link needs one library and one path' }
  const libraryId = libraries[0]
  if (!/^[0-9a-f]{8,64}$/i.test(libraryId)) return { ok: false, why: 'not a library id' }
  const rel = paths[0] // decoded once by URLSearchParams: `%2F` is the separator; a `%252F` stays a literal `%2F` inside one name
  if (rel.length === 0 || rel.length > 1024) return { ok: false, why: 'no path' }
  if (rel.includes('\\')) return { ok: false, why: 'a backslash in the path' }
  if (rel.startsWith('/') || path.win32.isAbsolute(rel) || path.posix.isAbsolute(rel)) return { ok: false, why: 'an absolute path' }
  const segments = rel.replace(/\/$/, '').split('/')
  for (const s of segments) {
    const bad = badSegment(s)
    if (bad) return { ok: false, why: `${bad} in the path` }
  }
  return { ok: true, request: { libraryId: libraryId.toLowerCase(), segments } }
}

export interface ShowLinkDeps {
  knownLibraries: readonly string[] // absolute library folders: the open one first, then the recent list
  keyOf: (root: string) => string // the library id (pictureFiles.libraryKey)
  realpath: (p: string) => string // throws when the path does not exist
  kindOf: (p: string) => 'file' | 'folder' | null
  platform?: NodeJS.Platform
}

export type ShowLinkTarget = { ok: true; kind: 'file' | 'folder'; fullPath: string; libraryRoot: string } | { ok: false; why: string }

// inside: `child` is `parent` or below it (case-insensitive on Windows)
export function isInside(parent: string, child: string, platform: NodeJS.Platform = process.platform): boolean {
  const p = platform === 'win32' ? path.win32 : path.posix
  const norm = (x: string): string => (platform === 'win32' ? p.resolve(x).toLowerCase() : p.resolve(x))
  const rel = p.relative(norm(parent), norm(child))
  return rel === '' || (!rel.startsWith('..') && !p.isAbsolute(rel))
}

export function resolveShowLink(request: ShowLinkRequest, deps: ShowLinkDeps): ShowLinkTarget {
  const platform = deps.platform ?? process.platform
  const p = platform === 'win32' ? path.win32 : path.posix
  const root = deps.knownLibraries.find((r) => {
    try {
      return deps.keyOf(r).toLowerCase() === request.libraryId
    } catch {
      return false
    }
  })
  if (!root) return { ok: false, why: 'unknown library' }
  const full = p.join(root, ...request.segments)
  if (!isInside(root, full, platform) || p.resolve(full) === p.resolve(root)) return { ok: false, why: 'outside the library' }
  let realRoot: string
  let realFull: string
  try {
    realRoot = deps.realpath(root)
    realFull = deps.realpath(full)
  } catch {
    return { ok: false, why: 'not there' }
  }
  if (!isInside(realRoot, realFull, platform)) return { ok: false, why: 'a link that leaves the library' }
  const kind = deps.kindOf(realFull)
  if (!kind) return { ok: false, why: 'not a file or folder' }
  return { ok: true, kind, fullPath: realFull, libraryRoot: root }
}
