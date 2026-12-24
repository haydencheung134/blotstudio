// Prompt 245 (spec Rev 314 SD-1..SD-6) - split detection at open: a sync app (OneDrive, Google Drive, Dropbox, iCloud) kept a second copy of a library's
// project.sqlite beside it. The app names it plainly and lets the user choose which version to use; it never merges. Shared by main (detection, reading, the swap)
// and the renderer (the dialog and the banner), so the sentences live in one place.

// SD-1: a file directly in the library folder, not project.sqlite itself, named `project*.sqlite` in any case. The SQLite header is checked separately (main).
// The app's own files there never match: project.sqlite-journal / -wal / -shm, project.sqlite.pre-v27.bak / .pre-v31.bak, project.upgrade-notice.json, assets/, passports/.
export function isSplitCopyName(name: string): boolean {
  const lower = name.toLowerCase()
  return lower !== 'project.sqlite' && lower.startsWith('project') && lower.endsWith('.sqlite')
}

export interface SplitVersion {
  fileName: string
  inUse: boolean // project.sqlite
  modifiedMs: number // the file's own modified time
  sizeBytes: number
  readable: boolean // false: `This copy cannot be read: it may be damaged or still syncing.`
  made: 'same' | 'older' | 'newer' // its schema version against this BlotStudio's
  images: number | null // null: this schema version cannot give the count (or the copy cannot be read)
  crops: number | null
  figures: number | null
  newest: string[] // up to 3 names of the most recently changed figures or images
  canUse: boolean // `Use … instead` is offered (readable and not newer)
}

export interface LibrarySplitReport {
  libraryPath: string
  libraryName: string
  versions: SplitVersion[] // project.sqlite first, then each copy by name
}

export type SplitResolveAction = { kind: 'open'; dontShowAgain: boolean } | { kind: 'cancel' } | { kind: 'use'; fileName: string; dontShowAgain: boolean; keptName?: string }

export const SPLIT_TITLE = 'This library has two versions'
export const SPLIT_INTRO = "OneDrive or another sync app kept a second copy of this library's database. This happens when the library was changed on two computers before syncing finished. BlotStudio uses only one of them. Nothing has been deleted."
export const SPLIT_UNDER_ROWS =
  'Work done in the other version is not in this one. BlotStudio cannot merge versions yet: to keep the work from both, redo it in one version. To avoid this, close BlotStudio on one computer and let a sync app (for example OneDrive) finish syncing before opening the library on the other.'
export const SPLIT_UNREADABLE = 'This copy cannot be read: it may be damaged or still syncing.'
export const SPLIT_OLDER = 'Made by an older BlotStudio'
export const SPLIT_NEWER = 'Made by a newer BlotStudio'
export const SPLIT_OPEN_IN_USE = 'Open with project.sqlite'
export const SPLIT_DONT_SHOW = "Don't show this again for this copy"
export const SPLIT_SWAP_FAILED = (reason: string): string => `The versions could not be swapped: ${reason}. Nothing was changed.`

export function splitUseLabel(fileName: string): string {
  return `Use ${fileName} instead`
}

// SD-4: the name project.sqlite is kept under (it still matches isSplitCopyName, so the dialog names it next time: two versions still exist)
export function replacedName(when: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `project (replaced ${when.getFullYear()}-${p(when.getMonth() + 1)}-${p(when.getDate())} ${p(when.getHours())}${p(when.getMinutes())}).sqlite`
}

// a kept name the renderer may propose (the one its confirm showed)
export const KEPT_NAME_PATTERN = /^project \(replaced \d{4}-\d{2}-\d{2} \d{4}\)( \(\d+\))?\.sqlite$/

export function splitConfirmText(keptName: string, otherName: string): string {
  return `project.sqlite will be kept as "${keptName}", and "${otherName}" becomes project.sqlite. Nothing is deleted.`
}

// SD-6: the banner while the library is open (Prompt 259, Q-2: the sync app named generically)
export function splitBannerText(fileName: string): string {
  return `A sync app (for example OneDrive) kept a second version of this library: ${fileName}.`
}

// `<N> images, <M> crops, <K> figures`; a count the copy's schema cannot give is left out
export function splitCountsText(v: Pick<SplitVersion, 'images' | 'crops' | 'figures'>): string {
  const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`
  const parts: string[] = []
  if (v.images !== null) parts.push(plural(v.images, 'image', 'images'))
  if (v.crops !== null) parts.push(plural(v.crops, 'crop', 'crops'))
  if (v.figures !== null) parts.push(plural(v.figures, 'figure', 'figures'))
  return parts.join(', ')
}

// SD-5: don't-show-again is kept per library, by the copy's name, size and modified time (a changed or new copy shows the dialog again)
export interface SplitDismissal {
  name: string
  size: number
  mtimeMs: number
}

export function normalizeSplitDismissed(value: unknown): Record<string, SplitDismissal[]> {
  const out: Record<string, SplitDismissal[]> = {}
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return out
  for (const [library, list] of Object.entries(value as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue
    const entries = list
      .filter((e): e is Record<string, unknown> => e !== null && typeof e === 'object')
      .filter((e) => typeof e['name'] === 'string' && typeof e['size'] === 'number' && typeof e['mtimeMs'] === 'number')
      .map((e) => ({ name: e['name'] as string, size: e['size'] as number, mtimeMs: e['mtimeMs'] as number }))
      .slice(-50)
    if (entries.length > 0) out[library] = entries
  }
  return out
}
