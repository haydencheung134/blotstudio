// Prompt 273 (spec Rev 326 SH-1, SH-2, SH-3, SH-10) - sharing an editable copy: the fixed names of a share folder, `share.json` (share format version 1), the
// dialog's words and the IPC shapes. Pure: main, preload, renderer and the verify scripts read it.
import type { ExportLayoutRecord } from './passport/passportTypes'

export const SHARE_EXTENSION = '.blotshare'
export const SHARE_FORMAT_VERSION = 1
export const SHARE_JSON = 'share.json'
export const SHARE_LIBRARY_DIR = 'library' // inside the .blotshare zip: the cut-down library (no originals: they are in `Raw files/`)
export const SHARE_RAW_DIR = 'Raw files'
export const SHARE_FIGURES_DIR = 'Figures'
export const SHARE_PASSPORT_DIR = 'Passport'
export const SHARE_README = 'README.txt'
export const SHARE_LABEL = 'Share'
export const SHARE_EMAIL_LIMIT_BYTES = 25 * 1024 * 1024
export const SHARE_EMAIL_TEXT = 'Too big for most email: share the folder through OneDrive or Teams, or tick the .zip box for a single file.'
export const SHARE_INCLUDE_NAMES_LABEL = 'Include names, comments and file paths'
export const SHARE_EVERY_CHANNEL_LABEL = 'Include every channel of a used image set'
export const SHARE_ZIP_LABEL = 'Also make one .zip file for email'
export const SHARE_WITHOUT_MISSING_LABEL = 'Share without them'
export const SHARE_VIEW_ONLY_TEXT = 'Not in a review package: it is view only.'
export const SHARE_PAUSED_TEXT = 'The library is paused: click in the window to take it back first.'
export const SHARE_CANCELLED_TEXT = 'Share cancelled; nothing was written.'

// SH-10: `<n> images have no stored file: Restore them first, or share without them.`
export function shareMissingText(n: number): string {
  return `${n} image${n === 1 ? ' has' : 's have'} no stored file: Restore ${n === 1 ? 'it' : 'them'} first, or share without ${n === 1 ? 'it' : 'them'}.`
}

// `2 figures, 9 images, 3 image sets` (a count of 0 is left out; nothing at all = `nothing`)
export function shareCountsText(figures: number, images: number, sets: number): string {
  const part = (n: number, one: string, many: string): string | null => (n > 0 ? `${n} ${n === 1 ? one : many}` : null)
  const parts = [part(figures, 'figure', 'figures'), part(images, 'image', 'images'), part(sets, 'image set', 'image sets')].filter((p): p is string => p !== null)
  return parts.length > 0 ? parts.join(', ') : 'nothing'
}

// `<name> - shared <YYYY-MM-DD>` (the local date)
export function shareFolderBaseName(safeName: string, now: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${safeName} - shared ${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`
}

// SH-1: what `Share` was chosen on. An album and a Gallery selection come as `figures` (the renderer knows the album's figures and their order).
export type ShareTarget =
  | { kind: 'figures'; figureIds: string[]; name: string }
  | { kind: 'figureFolder'; folderId: string; name: string } // a My Figures folder: every live figure below it
  | { kind: 'images'; imageIds: string[]; name: string }
  | { kind: 'imageSet'; setId: string; name: string }
  | { kind: 'imageFolder'; folderId: string; name: string } // an image-browser folder: every live image, set and figure below it

export interface ShareMissingImage {
  imageId: string
  name: string
}

export type SharePreview =
  | {
      ok: true
      name: string
      figures: Array<{ id: string; title: string }> // in the order chosen (they are drawn by the renderer in this order; the PDF follows it)
      figureCount: number
      imageCount: number
      setCount: number
      sizeBytes: number // the raw files (originals and companions) plus an allowance for the figures
      missing: ShareMissingImage[] // SH-10: images whose stored file is missing
      dropped: string[] // SH-10: what `Share without them` leaves out (crops and figure cells that need a missing image), one line each
      defaultFolder: string // SH-2 `Save to`: the last one used, else the Desktop
    }
  | { ok: false; reason: string }

// One figure as the renderer drew it (the Export renderers: PNG 3x, SVG).
export interface ShareFigureRender {
  panelId: string
  title: string
  png: ArrayBuffer
  svg: string
  layout: ExportLayoutRecord | null
  failedCropCells: number
  sourceChangedSinceLock: boolean
}

export interface ShareRequest {
  jobId: string
  target: ShareTarget
  folder: string
  includeNames: boolean // SH-2 DEFAULT off
  everyChannel: boolean // SH-2 DEFAULT on
  zip: boolean // SH-2 DEFAULT off
  withoutMissing: boolean // SH-10 `Share without them`
  figures: ShareFigureRender[]
}

export interface ShareResult {
  folderPath: string
  folderName: string
  zipPath: string | null
  figureCount: number
  imageCount: number
  setCount: number
  sizeBytes: number
  warnings: string[]
}

export type ShareOutcome = { ok: true; result: ShareResult } | { ok: false; reason: string; cancelled?: boolean }

// ---------------------------------------------------------------- share.json (share format version 1)
export interface ShareRawFileEntry {
  path: string // `Raw files/<name>` (relative to the share folder, `/` separators)
  sizeBytes: number
  sha256: string
}
export interface ShareRawFile extends ShareRawFileEntry {
  imageId: string // the image's id in the cut-down library
  contentHash: string // images.content_hash (= sha256 for a plain file; the channel key for a channel of a multi-channel file)
  kind: 'file' | 'container-channel' | 'svg-source'
  channelIndex: number | null
  companions: ShareRawFileEntry[] // `.inf` / `.chan` files the original needs, beside it in `Raw files/`
}

export interface ShareManifest {
  shareId: string
  shareFormatVersion: number
  app: { name: 'BlotStudio'; version: string }
  schemaVersion: number
  createdAt: string
  sourceLibraryName: string
  name: string
  chosen: ShareTarget['kind']
  includesNames: boolean
  everyChannel: boolean
  counts: { figures: number; images: number; imageSets: number; crops: number; folders: number }
  figures: Array<{ id: string; name: string; png: string; passport: string }>
  rawFiles: ShareRawFile[]
  leftOut: string[] // SH-10: what `Share without them` dropped (empty otherwise)
}

// ---------------------------------------------------------------- Prompt 274 (SH-4..SH-7, SH-11): adding a share to this library
export const OPEN_SHARED_FILE_LABEL = 'Open shared file'
export const SHARE_ADD_PRIMARY = 'Add to library'
export const SHARE_LOOK_INSIDE = 'Look inside'
export const SHARE_ADD_AGAIN = 'Add again as a copy'
export const SHARED_TAG = 'shared' // SH-6: an ordinary tag; removing it keeps the record
export const NOT_A_SHARE_TEXT = 'This file is not a valid BlotStudio share.'
export const SHARE_ADD_NO_LIBRARY_TEXT = 'Open the library to add the shared file to: choose it below.'
export const shareAddTitle = (name: string): string => `Add ${name} to this library?`
export const shareAddUndoLabel = (name: string): string => `Add shared ${name}`
export const shareInconsistentText = (name: string): string => `Could not add ${name}: the shared file is inconsistent. Nothing was added.`
export const shareAddedBeforeText = (date: string): string => `You added this on ${date}.`
export const sharedFromLine = (library: string, date: string): string => `Shared from ${library} on ${date}`
// SH-7: `3 images were already in your library: added as copies.`
export function shareDuplicatesText(n: number): string {
  return `${n} image${n === 1 ? ' was' : 's were'} already in your library: added as ${n === 1 ? 'a copy' : 'copies'}.`
}
// `2021-03-04T10:11:12+01:00` -> `2021-03-04` (the date as written by the sender; an unreadable value is shown as it is)
export function shareDateOnly(iso: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(iso))
  return m ? m[1] : String(iso)
}
// SH-4 / SH-5 (DEFAULTED): a dropped folder is taken for a share folder by its name (`<name> - shared <YYYY-MM-DD>`, ` (2)`...); main checks it holds a .blotshare
export function looksLikeSharePath(p: string): boolean {
  const base = String(p).replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? ''
  return base.toLowerCase().endsWith(SHARE_EXTENSION) || / - shared \d{4}-\d{2}-\d{2}( \(\d+\))?$/.test(base)
}

// ---------------------------------------------------------------- Prompt 275 (SH-8, SH-9, SH-11 messages)
// SH-9: `This share is incomplete or changed: <n> files do not match (list). Ask the sender to share it again.`
export function shareIncompleteText(files: string[]): string {
  const n = files.length
  return `This share is incomplete or changed: ${n} ${n === 1 ? 'file does' : 'files do'} not match (${files.join(', ')}). Ask the sender to share it again.`
}
export const shareCloudOnlyText = (file: string): string => `${file} is still in OneDrive's cloud: right-click it in File Explorer > Always keep on this device, then try again.`
// SH-8: `Made by a newer BlotStudio (<version>): <n> things it holds were left out: <list>.`
export function shareNewerLeftOutText(version: string, leftOut: string[]): string {
  const n = leftOut.length
  return `Made by a newer BlotStudio (${version}): ${n} ${n === 1 ? 'thing it holds was' : 'things it holds were'} left out: ${leftOut.join(', ')}.`
}
// SH-9 caps: the unpacked .blotshare may be at most 20 times the zip's size (DEFAULTED: never below 16 MB, so a well-compressed small library is not refused) and 50 GB
export const SHARE_UNPACK_RATIO = 20
export const SHARE_UNPACK_FLOOR_BYTES = 16 * 1024 * 1024
export const SHARE_UNPACK_MAX_BYTES = 50 * 1024 * 1024 * 1024
export function shareUnpackLimit(zipBytes: number): number {
  return Math.min(SHARE_UNPACK_MAX_BYTES, Math.max(SHARE_UNPACK_FLOOR_BYTES, zipBytes * SHARE_UNPACK_RATIO))
}
// SH-11: the receiving side
export const shareFontMissingText = (font: string, shownIn: string): string => `Font ${font} is not on this computer; shown in ${shownIn}.`
export const shareExperimentalText = (format: string, page: string): string => `Needs the experimental ${format} import: turn it on in Settings > ${page}.`

export interface SharedFromRecord {
  shareId: string
  sourceLibrary: string
  sharedAt: string
  addedAt: string
  originalId: string
  sha256: string | null
}

export interface ShareFolderChoice {
  id: string | null // null = the top level
  label: string // `Top level` or the folder path `A / B / C`
}

export type ShareAddPreview =
  | {
      ok: true
      token: string // the unpacked share in main (dropped by `close`)
      name: string
      fromLine: string // `From <library>, shared <date>: 2 figures, 9 images.`
      figureCount: number
      imageCount: number
      setCount: number
      addedBefore: string | null // SH-7: the date this share (same share id) was added before, else null
      duplicates: number // images whose original is already in the library (SH-7)
      folders: ShareFolderChoice[] // `Into`: the top level, then every live folder
      newerLine: string | null // SH-8: `Made by a newer BlotStudio (...): <n> things it holds were left out: ...` (null: nothing left out)
      newer: boolean // SH-8: made by a newer app (schema or share format): `Look inside` is not offered (it would need migrating)
    }
  | { ok: false; reason: string }

export interface ShareAddResult {
  name: string
  figureIds: string[]
  imageIds: string[]
  setIds: string[]
  rowCount: number
  duplicates: number
  message: string // the after-message: `Added <name>.` (+ the SH-7 duplicates sentence)
  reused: string[] // SH-11: what was reused (tags with the same name)
  renamed: string[] // SH-11: what was added as `<name> (shared)`
  fonts: string[] // SH-11 (Prompt 275): the font families the added figures use (the renderer checks which are missing here)
  experimental: Array<{ imageId: string; text: string }> // SH-11: images whose format needs the experimental switch (said at their first opening)
}
export type ShareAddOutcome = { ok: true; result: ShareAddResult } | { ok: false; reason: string; details?: string }

export interface ShareApi {
  preview(target: ShareTarget, everyChannel: boolean): Promise<SharePreview>
  pickFolder(current: string): Promise<string | null>
  create(request: ShareRequest): Promise<ShareOutcome>
  progress(jobId: string): Promise<{ phase: string; done: number; total: number } | null>
  cancel(jobId: string): Promise<void>
  // Prompt 274 (SH-4..SH-7)
  pickToAdd(): Promise<string | null> // `Open shared file`: a .blotshare (null = cancelled); kept in main as the pending share
  requestAdd(sharePath: string): Promise<void> // a dropped share folder or .blotshare (and the open-from-Windows queue, main side): kept as the pending share
  takePending(): Promise<string | null> // the pending share, taken once a library is open
  onAddPending(listener: () => void): () => void
  inspect(sharePath: string): Promise<ShareAddPreview>
  add(token: string, intoFolderId: string | null): Promise<ShareAddOutcome>
  lookInside(token: string): Promise<{ ok: true } | { ok: false; reason: string }>
  close(token: string): Promise<void>
  sharedFrom(itemId: string): Promise<SharedFromRecord | null>
}
