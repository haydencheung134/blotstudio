// SC-2 (Prompt 148) - Settings > Storage: sizes by category and `Clear caches`. REBUILDABLE = derived files the app recreates on demand (decoded float cache, renditions incl. tone
// renditions, working pictures, Gallery renditions); IRREPLACEABLE = the originals, the database and its backups (never deleted by this feature).
export interface StorageUsage {
  originals: number // bytes: assets/originals (irreplaceable)
  database: number // project*.sqlite (+ -wal / -shm) (irreplaceable)
  backups: number // *.bak next to the database (irreplaceable)
  decoded: number // assets/decoded (rebuildable)
  renditions: number // assets/renditions (rebuildable, incl. tone renditions)
  working: number // assets/working (rebuildable)
  gallery: number // assets/gallery (rebuildable)
  rebuildable: number // decoded + renditions + working + gallery
  fileCounts: { originals: number; decoded: number; renditions: number; working: number; gallery: number }
}

export interface ClearCachesResult {
  freedBytes: number
  deletedFiles: number
  // files left alone because they were written in the last minute or could not be deleted (in use)
  skippedFiles: number
}

export interface StorageApi {
  getUsage(): Promise<StorageUsage | null>
  clearCaches(): Promise<ClearCachesResult | null>
  // SC-4: the effective limit, the cache size the budget governs and the last eviction
  getCacheStatus(): Promise<CacheStatus | null>
  // Prompt 259 (Z-1): true while another project*.sqlite copy in the library folder holds the clean-up of old versions back
  cleanupPausedByCopy(): Promise<boolean>
  // Prompt 272 (RN-2): `Give stored files readable names`
  readableRenamePreview(): Promise<ReadableRenamePreview | null>
  readableRename(): Promise<ReadableRenameOutcome>
  // Prompt 272 (FF-1): the library's Figures folder
  writeFigureFolder(request: { panelId: string; svg: string; layout: unknown; png: ArrayBuffer }): Promise<FigureFolderWriteResult>
  figuresForFolder(): Promise<FiguresFolderList>
  restoredFigures(): Promise<Array<{ id: string; name: string }>>
}

export interface ReadableRenamePreview {
  count: number // stored files that would be renamed
  refusal: string | null // why not now (paused, view only, another copy or computer)
}
export interface ReadableRenameOutcome {
  ok: boolean
  message: string
  renamed: number
  total: number
}
export type FigureFolderWriteResult = { state: 'written'; folder: string } | { state: 'skipped'; reason: string } | { state: 'failed'; reason: string }
export interface FiguresFolderList {
  enabled: boolean
  blocked: string | null
  figures: Array<{ id: string; name: string }>
}

export const readableRenameConfirmText = (n: number): string => `Rename ${n} stored files to readable names? OneDrive will sync the renames. The library keeps working during and after.`
export const FIGURES_FOLDER_LABEL = 'Keep a Figures folder in the library'

export const CLEANUP_PAUSED_TEXT = 'Clean-up of old versions is paused while another copy of the library is in its folder.'

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${value >= 100 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`
}

// SC-4 (Prompt 156): what Settings > Storage shows about the cache budget.
export interface CacheStatus {
  limitBytes: number // the effective limit (Automatic: the originals, clamped to 2-20 GB; or the typed GB)
  automatic: boolean
  cacheBytes: number // the rebuildable files the budget governs (decoded, working, tone, plain renditions)
  lastEviction: { at: number; freedBytes: number; evictedFiles: number } | null
}
