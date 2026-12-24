// Prompt 256 (spec Rev 319 RS-1..RS-3) - restoring a missing stored original from the same original file.

export const RESTORE_SAME_FILE_TEXT = 'The stored copy of this image is missing. This is the same original file: Restore puts it back.'
export const STORED_FILE_MISSING_TEXT = 'Stored file missing'
export const RESTORE_IMAGE_LABEL = 'Restore image'

export interface RestoreCheck {
  restorable: boolean // the stored file is missing AND the picked file's SHA-256 equals the image's
  storedMissing: boolean
  imageName?: string
  fileName?: string
}

export type RestoreResult = { ok: true; imageId: string; fileName: string } | { ok: false; reason: string }

export interface RestoreFolderResult {
  ok: boolean
  reason?: string
  restored: number
  missingBefore: number // M: the images missing their stored file when the restore started
  stillMissing: string[] // names of the images still missing afterwards
  cancelled: boolean
  filesChecked: number
}

export interface RestoreProgress {
  done: number
  total: number
  fileName: string
}

export interface RestoreApi {
  // RS-1: is this file the image's missing original? (hashes the file only when the stored file is missing)
  check(imageId: string, filePath: string): Promise<RestoreCheck>
  restore(imageId: string, filePath: string): Promise<RestoreResult>
  storedFileMissing(imageId: string): Promise<boolean>
  // RS-3: Settings > Storage
  missingCount(): Promise<number | null>
  pickAndRestoreFolder(): Promise<RestoreFolderResult | null> // null: the folder picker was cancelled
  cancelFolder(): Promise<void>
  progress(): Promise<RestoreProgress | null> // polled while a folder restore runs (as the passport and review-package jobs are); null when none runs
}

// `Restored N of M. Still missing: <names, at most 10, then "and K more">`
export function restoreSummaryText(result: Pick<RestoreFolderResult, 'restored' | 'missingBefore' | 'stillMissing'>): string {
  const head = `Restored ${result.restored} of ${result.missingBefore}.`
  if (result.stillMissing.length === 0) return head
  const shown = result.stillMissing.slice(0, 10).join(', ')
  const more = result.stillMissing.length > 10 ? ` and ${result.stillMissing.length - 10} more` : ''
  return `${head} Still missing: ${shown}${more}`
}
