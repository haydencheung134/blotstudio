import { useCallback, useRef, useState } from 'react'
import type { ImportDropOptions } from '../../../shared/importDrop'
import { acquisitionToast, type AcquisitionChoices, type AcquisitionPreview, type CommitAcquisitionResult, type FolderAcquisitionAnalysis } from '../../../shared/acquisitionTypes'
import type { AcquisitionImportResult, CommitImportFile, DuplicateImportResult, FolderImportScanResult, ReadyImportResult } from '../../../shared/importTypes'
import { withSaving } from './saveStatus'
import { notifyDataChanged } from './dataInvalidation'
import { showToast } from './toast'
import { notifyLibraryItemCreated } from './libraryItemCreated'
import { userErrorText } from '../../../shared/userErrorText'
import { importSourceNotes } from '../../../shared/sourceKind'

interface DuplicateModalState {
  duplicates: DuplicateImportResult[]
  readyResults: ReadyImportResult[]
  parentId: string | null
  folderRootName?: string
  relativeDestinations: Map<string, string[]>
  // §8.2.4 — a drop from the Import strip: wedge placement / set join, kept while the duplicate modal is open.
  options?: ImportDropOptions
}

// 8.2.5.4 - an instrument acquisition (a LI-COR zip) waiting for the user's decision on the preview card. A drop of several zips queues them.
export interface AcquisitionModalState {
  // mode: a LI-COR / channel-folder zip, a folder of channel TIFFs, or a folder that is NOT grouped (its TIFFs import as separate images)
  queue: Array<{ preview: AcquisitionPreview; parentId: string | null; mode: 'zip' | 'folder' | 'separate' | 'file' }>
  busy: boolean
}

export type ImportOutcomeChoice = 'committed-direct' | 'skip' | 'importAll' | 'cancel'

export interface ImportOutcome {
  id: number
  choice: ImportOutcomeChoice
}

function toCommitFile(r: ReadyImportResult | DuplicateImportResult, relativeDestinations: Map<string, string[]>): CommitImportFile {
  const relativeDestination = relativeDestinations.get(r.path)
  return {
    path: r.path,
    fileSizeBytes: r.fileSizeBytes,
    hash: r.hash,
    mimeType: r.mimeType,
    ...(relativeDestination ? { relativeDestination } : {})
  }
}

// §8.2's shared import pipeline, driven from the renderer side: analyze -> (duplicate modal, if
// any) -> commit. One instance lives at App level so drag-and-drop from either the canvas, the
// navigator pane, and the file navigator's own Import button all funnel through the same
// duplicate-resolution modal instead of each having its own.
//
// `lastOutcome` exists purely so callers that need to react to "did this batch actually finish,
// and how" (the navigator clears its selection on a real import but keeps it intact on Cancel,
// per §8.2.3) can do so without re-implementing any of the analyze/commit logic above — it's a
// signal on top of the same single pipeline, not a second one.
export function useImportManager(): {
  duplicateState: DuplicateModalState | null
  handleImport: (paths: string[], parentId: string | null, options?: ImportDropOptions) => Promise<void>
  handleFolderImport: (folderPath: string) => Promise<void>
  resolveDuplicates: (choice: 'skip' | 'importAll' | 'cancel', copies?: ReadonlySet<string>) => Promise<void>
  acquisitionState: AcquisitionModalState | null
  confirmAcquisition: (choices: AcquisitionChoices) => Promise<void>
  cancelAcquisition: () => void
  lastOutcome: ImportOutcome | null
} {
  const [duplicateState, setDuplicateState] = useState<DuplicateModalState | null>(null)
  const [lastOutcome, setLastOutcome] = useState<ImportOutcome | null>(null)
  const [acquisitionState, setAcquisitionState] = useState<AcquisitionModalState | null>(null)
  const outcomeIdRef = useRef(0)

  const recordOutcome = useCallback((choice: ImportOutcomeChoice) => {
    outcomeIdRef.current += 1
    setLastOutcome({ id: outcomeIdRef.current, choice })
  }, [])

  const commitReady = useCallback(async (files: CommitImportFile[], parentId: string | null, folderRootName?: string, options?: ImportDropOptions) => {
    if (files.length === 0) return
    const result = await withSaving(() => window.api.import.commit(files, parentId, folderRootName, options))
    if (result.importedCount > 0) {
      notifyLibraryItemCreated('images', result.imageIds)
      notifyDataChanged('filesystem_items')
      // A drop that joined a set changed image rows too (set membership / channel slots).
      if (options?.join) notifyDataChanged('images')
    }

    if (result.failed.length > 0) {
      showToast(`Imported ${result.importedCount} image(s). ${result.failed.length} failed to import.`, 'error')
    } else {
      showToast(`Imported ${result.importedCount} image(s).`)
    }
    // Prompt 238 (IR-13): a JPEG, GIF or SVG is never refused; one non-blocking note per kind says what it means for quantification
    const failedPaths = new Set(result.failed.map((f) => f.path))
    for (const note of importSourceNotes(files.filter((f) => !failedPaths.has(f.path)))) showToast(note)
  }, [])

  const startImport = useCallback(
    async (paths: string[], parentId: string | null, folderScan?: FolderImportScanResult, options?: ImportDropOptions) => {
      if (paths.length === 0) return
      const results = await withSaving(() => window.api.import.analyze(paths))
      const relativeDestinations = new Map(folderScan?.files.map((file) => [file.path, file.relativeDestination]) ?? [])

      const acquisitions = results.filter((r): r is AcquisitionImportResult => r.status === 'acquisition')
      const rejected = results.filter((r) => r.status === 'rejected')
      const duplicates = results.filter((r): r is DuplicateImportResult => r.status === 'duplicate')
      const ready = results.filter((r): r is ReadyImportResult => r.status === 'ready')

      // A zip the router refused or found nothing in carries its own message ("This zip has no scanner images: <name>.zip", FA-5); everything else keeps the old wording.
      const isZip = (p: string): boolean => p.toLowerCase().endsWith('.zip')
      for (const r of rejected) if (isZip(r.path) && r.status === 'rejected') showToast(r.reason, 'error')
      const otherRejected = rejected.filter((r) => !isZip(r.path))
      if (otherRejected.length > 0) {
        const names = otherRejected.map((r) => r.path.split(/[/\\]/).pop()).join(', ')
        showToast(`${otherRejected.length} file(s) skipped: Unsupported file type. (${names})`, 'error')
      }
      if (acquisitions.length > 0) {
        setAcquisitionState((previous) => ({ busy: false, queue: [...(previous?.queue ?? []), ...acquisitions.map((a) => ({ preview: a.preview, parentId, mode: (a.path.toLowerCase().endsWith('.zip') ? 'zip' : 'file') as 'zip' | 'file' }))] }))
      }

      if (duplicates.length > 0) {
        setDuplicateState({
          duplicates,
          readyResults: ready,
          parentId,
          folderRootName: folderScan?.rootName,
          relativeDestinations,
          options
        })
        return
      }

      await commitReady(ready.map((result) => toCommitFile(result, relativeDestinations)), parentId, folderScan?.rootName, options)
      recordOutcome('committed-direct')
    },
    [commitReady, recordOutcome]
  )

  const handleImport = useCallback(
    async (paths: string[], parentId: string | null, options?: ImportDropOptions) => startImport(paths, parentId, undefined, options),
    [startImport]
  )

  // The ordinary folder import (mirrors the folder tree; every accepted image becomes an entry).
  const runFolderImport = useCallback(async (folderPath: string) => {
    const folderScan = await window.api.import.scanFolder(folderPath)
    if (folderScan.files.length === 0) {
      showToast(`No supported image files found in "${folderScan.rootName}".`, 'error')
      return
    }
    // Folder imports always begin at the image-library root, independent of the current tree row.
    await startImport(folderScan.files.map((file) => file.path), null, folderScan)
  }, [startImport])

  // §8.2.5.7: a folder holding 2+ TIFFs is first offered as ONE acquisition (same-stem channel files -> one image set) on the same preview card; a folder
  // that fails the rule shows why and imports its TIFFs as separate images (the ordinary folder import); anything else is the ordinary folder import.
  const handleFolderImport = useCallback(async (folderPath: string) => {
    let analysis: FolderAcquisitionAnalysis
    try {
      analysis = await withSaving(() => window.api.acquisition.analyseFolder(folderPath))
    } catch {
      analysis = { kind: 'none' }
    }
    if (analysis.kind === 'none') {
      await runFolderImport(folderPath)
      return
    }
    setAcquisitionState((previous) => ({ busy: false, queue: [...(previous?.queue ?? []), { preview: analysis.preview, parentId: null, mode: analysis.kind === 'acquisition' ? 'folder' : 'separate' }] }))
  }, [runFolderImport])

  // §8.2.3
  const resolveDuplicates = useCallback(
    async (choice: 'skip' | 'importAll' | 'cancel', copies: ReadonlySet<string> = new Set()) => {
      if (!duplicateState) return
      const { duplicates, readyResults, parentId, folderRootName, relativeDestinations, options } = duplicateState
      setDuplicateState(null)
      recordOutcome(choice)
      if (choice === 'cancel') return

      // Prompt 302 (DU-1): a row ticked `Import as a copy` is imported as a copy of the image it matches, whichever button was pressed
      const asCopies = duplicates.filter((result) => copies.has(result.path)).map((result) => ({ ...toCommitFile(result, relativeDestinations), copyOf: result.existingImageId }))
      const finalFiles =
        choice === 'skip'
          ? [...readyResults.map((result) => toCommitFile(result, relativeDestinations)), ...asCopies]
          : [
              ...readyResults.map((result) => toCommitFile(result, relativeDestinations)),
              ...duplicates.filter((result) => !copies.has(result.path)).map((result) => toCommitFile(result, relativeDestinations)),
              ...asCopies
            ]

      await commitReady(finalFiles, parentId, folderRootName, options)
    },
    [duplicateState, commitReady, recordOutcome]
  )

  // 8.2.5.4 - Import on the preview card: ONE main-process commit for the whole zip (one undo step), then the next queued card, if any.
  const confirmAcquisition = useCallback(
    async (choices: AcquisitionChoices) => {
      const current = acquisitionState?.queue[0]
      if (!current) return
      setAcquisitionState((state) => (state ? { ...state, busy: true } : state))
      const advance = (): void => setAcquisitionState((state) => (state && state.queue.length > 1 ? { busy: false, queue: state.queue.slice(1) } : null))
      if (current.mode === 'separate') {
        advance()
        await runFolderImport(current.preview.sourcePath)
        return
      }
      let result: CommitAcquisitionResult
      try {
        result = await withSaving(() =>
          current.mode === 'folder'
            ? window.api.acquisition.commitFolder(current.preview.sourcePath, choices, current.parentId)
            : current.mode === 'file'
              ? window.api.acquisition.commitFile(current.preview.sourcePath, choices, current.parentId)
              : window.api.acquisition.commitZip(current.preview.sourcePath, choices, current.parentId)
        )
      } catch (error) {
        showToast(userErrorText(error) ?? `${current.preview.sourceName} could not be imported.`, 'error')
        setAcquisitionState((state) => (state && state.queue.length > 1 ? { busy: false, queue: state.queue.slice(1) } : null))
        recordOutcome('cancel')
        return
      }
      if (result.ok && (result.createdImageIds.length > 0 || result.joinedExistingImageIds.length > 0)) {
        notifyLibraryItemCreated('images', result.createdImageIds)
        notifyDataChanged('filesystem_items')
        notifyDataChanged('images')
      }
      const toast = acquisitionToast(current.preview.sourceName, result)
      showToast(toast.message, toast.variant)
      setAcquisitionState((state) => (state && state.queue.length > 1 ? { busy: false, queue: state.queue.slice(1) } : null))
      recordOutcome('committed-direct')
    },
    [acquisitionState, recordOutcome, runFolderImport]
  )

  const cancelAcquisition = useCallback(() => {
    setAcquisitionState((state) => (state && state.queue.length > 1 ? { busy: false, queue: state.queue.slice(1) } : null))
    recordOutcome('cancel')
  }, [recordOutcome])

  return { duplicateState, handleImport, handleFolderImport, resolveDuplicates, acquisitionState, confirmAcquisition, cancelAcquisition, lastOutcome }
}
