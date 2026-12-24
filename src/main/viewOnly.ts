// Prompt 167 (spec 10C RP-6) - the main-side VIEW-ONLY flag, set while a review package is open. Every user-data writer refuses with a typed `ViewOnlyError`:
// mutate() / mutateMany() / undo / redo (db/mutate.ts), the plain-statement writers (Gallery stars / recents / albums, the display-migration notice), and
// every IPC channel that writes user data (ipc/viewOnlyGate.ts). Derived caches (statistics, renditions, decoded files, the Gallery's renditions) may still be
// written - only inside the package's cache copy, which is the open library. Reading caches that live in user tables (a region's cached measurement, a chart's
// last drawn values) are computed in memory and never written while this is on.
import { isAbsolute as isAbsolutePath, relative as pathRelative, resolve as pathResolve } from 'node:path'

export const VIEW_ONLY_MESSAGE = 'View only'

export class ViewOnlyError extends Error {
  constructor(what?: string) {
    super(what ? `${VIEW_ONLY_MESSAGE}: ${what}` : VIEW_ONLY_MESSAGE)
    this.name = 'ViewOnlyError'
  }
}

let viewOnly = false

export function setViewOnly(on: boolean): void {
  viewOnly = on
}

export function isViewOnly(): boolean {
  return viewOnly
}

export function assertWritable(what?: string): void {
  if (viewOnly) throw new ViewOnlyError(what)
}

// Q-2 (Prompt 242, Rev 312): the caches the app builds for itself (working TIFFs, renditions, decoded float pixels, Gallery pictures) are written OUTSIDE the
// package's unpacked copy while it is open: into a temp folder beside it, deleted when the package closes (and swept at the next launch). So opening and using a
// package leaves every file it holds as it was. Every cache path goes through derivedCacheRoot(projectRoot); a normal library is its own root.
let derivedCaches: { libraryRoot: string; dir: string } | null = null
export function setDerivedCacheRoot(libraryRoot: string | null, dir: string | null = null): void {
  derivedCaches = libraryRoot && dir ? { libraryRoot: pathResolve(libraryRoot), dir: pathResolve(dir) } : null
}
export function derivedCacheRoot(projectRoot: string): string {
  return derivedCaches && pathResolve(projectRoot) === derivedCaches.libraryRoot ? derivedCaches.dir : projectRoot
}

// RP-6: exports are allowed in a package, but only OUTSIDE the package's cache copy (the folder the package was unpacked into).
let protectedFolder: string | null = null
export function setProtectedFolder(dir: string | null): void {
  protectedFolder = dir
}
export function assertOutsideProtected(filePath: string): void {
  if (!viewOnly || !protectedFolder) return
  const rel = pathRelative(protectedFolder, filePath)
  if (!rel.startsWith('..') && !isAbsolutePath(rel)) throw new ViewOnlyError('choose a folder outside the review package')
}
