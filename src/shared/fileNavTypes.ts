import type { AppSettings } from './appSettingsTypes'

export interface FileNavEntry {
  name: string
  path: string
  type: 'file' | 'directory'
  sizeBytes: number
  modifiedAt: string
  // UI-20 (Prompt 172): a dot-folder, a `$` / known system folder, or (Windows) a folder with the Hidden or System attribute. The Import strip hides
  // these unless `Show hidden folders` is on. Set for folders only.
  hidden?: boolean
}

export interface ListDirectoryResult {
  entries: FileNavEntry[]
  error?: string
}

// §8.2.2 Stage 1: possibleDuplicate is computed server-side in the SAME statBatch call (the
// pseudocode's `matchingSizes` query immediately follows statBatch as one logical step) rather
// than a second round trip or a separate un-listed IPC channel.
export interface StatBatchEntry {
  path: string
  sizeBytes: number
  possibleDuplicate: boolean
}

// §0.2 — the accepted image extensions (no dot): the one list behind the navigator's `Images only` display filter and the native Browse dialog's `Images` filter.
export const IMAGE_EXTENSION_LIST = ['jpg', 'jpeg', 'png', 'tif', 'tiff'] as const
// Prompt 136 (§8.2.1 rev 242): scan archives (LI-COR Odyssey M zips...) are not images but ARE importable: the ONE list the Import strip, the native Browse dialog and the drop path agree on.
export const SCAN_ARCHIVE_EXTENSIONS = ['zip'] as const

// Prompt 136 (rev 245 point 5): the file extensions of the registered instrument formats that are OFFERED right now (fed from the format registry in the main process - never hard-coded
// in the UI; a format still SYNTHETIC-ONLY is offered only while `Experimental instrument formats` is on). No dot, lower case.
export interface ImportExtensions {
  instrument: string[]
}
// Prompt 187 (TU-4): an extension listed only so a pick gets its plain refusal (the iBright `.g2i`, Prompt 158); it is offered by the lists above but is NOT a supported type.
export const REFUSAL_ONLY_EXTENSIONS = ['g2i'] as const
// Prompt 187 (TU-4): the one line of supported file types (no dots stored; shown with them): images, scan archives, then the instrument formats offered right now. It is built from
// the SAME lists the Import strip, the Browse dialog and the drop path use, never typed by hand. `.svg` is accepted by content but offered by none of them, so it is not shown.
export function supportedTypesLine(instrumentExtensions: readonly string[]): string {
  const all = [...IMAGE_EXTENSION_LIST, ...SCAN_ARCHIVE_EXTENSIONS, ...instrumentExtensions.filter((ext) => !(REFUSAL_ONLY_EXTENSIONS as readonly string[]).includes(ext))]
  return `Supported: ${[...new Set(all)].map((ext) => `.${ext}`).join(' ')}`
}

// Prompt 136: the muted hint after a zip in the listing (null = say nothing). The text comes from `describeZipListing` (src/shared/zipHint.ts).
export interface ZipPeekResult {
  text: string | null
}

// §8.2.1 (rev 235) — the result of the native open dialog. Paths only; the renderer never gets raw dialog access.
export interface BrowseNativeResult {
  canceled: boolean
  paths: string[]
}

export interface FileNavApi {
  browseNative(startDir?: string): Promise<BrowseNativeResult>
  // the system dialog for ONE folder, to open in the Import strip (not to import): canceled, or its path
  browseFolder(startDir?: string): Promise<{ canceled: boolean; path: string | null }>
  // Prompt 255 (FE-1, FE-2): 'folder' opens the folder in the system file manager; 'file' opens its folder with the file selected. '' = done, else the reason (shown as the usual error toast)
  showInExplorer(path: string, kind: 'folder' | 'file'): Promise<string>
  importExtensions(): Promise<ImportExtensions>
  peekZip(path: string): Promise<ZipPeekResult>
  listDirectory(dirPath: string): Promise<ListDirectoryResult>
  getHomeDir(): Promise<string>
  getDrives(): Promise<string[]>
  statBatch(paths: string[]): Promise<StatBatchEntry[]>
  hashFile(path: string): Promise<string>
  generateThumbnail(path: string): Promise<string>
  readSettings(): Promise<AppSettings>
  writeSettings(partial: Partial<AppSettings>): Promise<AppSettings>
}
