import type { WatchChooseResult, WatchFolderNotice, WatchFolderState } from './watchFolder'
import type { TutorialProgress } from './tutorialProgress'
import type { LibraryOpenCause } from './libraryOpenCause'
import type { LibrarySplitReport, SplitResolveAction } from './librarySplit'
import type { OpenElsewhereReport } from './libraryOpenNote'
import type { AutoReleaseState, RetakeOptions, RetakeResult, SyncWaitReport } from './autoRelease'
// §0.5 (rev 61) — the Library Chooser's own IPC surface. UI-facing copy says "library" throughout
// (this file included) — the underlying code concept is still "project" everywhere else in this
// codebase (projectRoot, project.sqlite, openOrCreateProjectDatabase, getProjectRoot) and stays
// that way; this is purely the new user-facing layer on top, per §0.5's own terminology note.

// One recent-library row as shown in the chooser — `found` is computed fresh on the main-process
// side each time (fs.existsSync on the folder + its own project.sqlite), NOT stored in
// settings.json, since a folder's availability (unmounted network/removable drive, not-yet-synced
// cloud folder) can change between one status fetch and the next.
export interface RecentLibraryStatus {
  path: string
  name: string
  lastOpenedAt: string
  found: boolean
  kind?: 'reviewPackage' // Prompt 196 (RP-27): a review package's `.blotreview` file (its row is tagged `Review package`)
}

export interface LibraryStatus {
  isOpen: boolean
  currentPath: string | null
  currentName: string | null
  // Wave 326 (FR-11): when the open library was last changed (ms; the newest of project.sqlite and its -wal file; null = unknown, a package or the tutorial)
  lastSavedAt?: number | null
  recentLibraries: RecentLibraryStatus[]
  // Prompt 167 (spec 10C RP-5): the review package open VIEW-ONLY in place of a library (null = an ordinary library, or none)
  reviewPackage?: ReviewPackageSession | null
  // Prompt 181 (spec Rev 277 TU-1): the tutorial's sample library is open for this run (null = no tutorial)
  tutorial?: TutorialSession | null
  // Prompt 245 (spec Rev 314 SD-2): a library held, NOT open, because a sync conflict copy sits beside its project.sqlite (the split dialog shows; null = none)
  split?: LibrarySplitReport | null
  // Prompt 257 (spec Rev 319 OC-2): a library held, NOT open, because another computer's open-note is fresh (the warning shows; null = none)
  openElsewhere?: OpenElsewhereReport | null
  // Prompt 258 (spec Rev 319 OC-7): a library held, NOT open, while OneDrive brings a newer version saved on another computer (null = none)
  syncWait?: SyncWaitReport | null
}

// Prompt 198 (TU-7): the database part of the tutorial's progress snapshot
// Prompt 200: the counters the renderer keeps (saves, verifies, ladder tool, ladder pick) are added by the renderer, not read here
export type TutorialDbProgress = Omit<TutorialProgress, 'saves' | 'verifies' | 'ladderTools' | 'ladderPicks' | 'quantOns' | 'toolLists' | 'refusals' | 'imagesOpened' | 'reveals' | 'ladderDones' | 'setOpens' | 'toolChoices' | 'finishOptions' | 'treeImageOpens' | 'folderOpens' | 'channelChoices' | 'channelHides' | 'spillOns' | 'sortNames' | 'sortDates' | 'galleryFigureOpens'>

// Prompt 181: what the tutorial's steps need to open in the sample library
export interface TutorialSession {
  step: number // the step it was started at (0-based)
  flow?: string // Prompt 198 (TU-10): the tour's id; absent = `basics` (an older session)
  sampleFilesPath: string // the folder of blot files the import step imports
  imageIds: string[] // the two imported sample blots (the first has the labelled crop)
  cropId: string
  panelId: string // the empty sample figure
  setId?: string // Prompt 219 (TU-50): the sample image set (`Sample set F`), which the Files and folders tour's channel steps open
  allTours?: boolean // Prompt 204 (TU-19): started by `Start all`: the finished card offers `Next tour` (the tours in the picker's order)
}

// Prompt 201: `drawnCrop` (a rectangle crop on the second blot), `quantRegion` (one region in lane 1), `quantLanes` (a region in each of the eight lanes)
// Prompt 212 (TU-35): `ladderCrop` (the planned crop over lanes 2-4, drawn before the ladder tour's first step) and `ladderNoMarks` (the mark step starts with no marks)
export type TutorialEnsureKind = 'figureCrop' | 'ladderMarks' | 'drawnCrop' | 'quantRegion' | 'quantTwo' | 'quantLanes' | 'quantNumbers' | 'sourceCrop' | 'labelCrop' | 'ladderCrop' | 'ladderNoMarks' | 'quantNone' | 'ladderFigure' | 'ladderFigureCell' | 'reviewFigure' // Prompt 311 (TU-R1): the sample figure with its two panels, before it is packed

export interface TutorialApi {
  start: (step: number, flow?: string, allTours?: boolean) => Promise<{ ok: true } | { ok: false; reason: string }>
  exit: () => Promise<void>
  // Prompt 198 (TU-7): what the sample holds now, read by the card's poll (the database part; null when no tutorial runs)
  progress: () => Promise<TutorialDbProgress | null>
  // Prompt 200 (TU-13, TU-14): a sample preparation a step needs (`figureCrop`: the sample figure has a crop; `ladderMarks`: the ladder picture has its marks), made through the repositories
  ensure: (kind: TutorialEnsureKind) => Promise<{ ok: true } | { ok: false; reason: string }>
  // Prompt 204 (TU-18, TU-20): the planned state of the steps before `index` (the step's own starting state), and the result of the step at `index` (after it is done).
  // Both return the tables a write changed (the renderer refreshes those views).
  planned: (index: number) => Promise<{ ok: true; tables: string[] } | { ok: false; reason: string }>
  canonical: (index: number) => Promise<{ ok: true; tables: string[] } | { ok: false; reason: string }>
  // Prompt 204 (TU-19): the finished card's `Next tour` (the same sample, the next tour in the picker's order); returns the new session
  nextTour: () => Promise<{ ok: true; session: TutorialSession } | { ok: false; reason: string }>
  // Prompt 217 (TU-41, TU-44): a tour link or an in-tour picker row: the same sample goes on with `flow` at `step` (no relaunch); `allTours` = a `Start all` run from there
  switchTour: (flow: string, step?: number, allTours?: boolean) => Promise<{ ok: true; session: TutorialSession } | { ok: false; reason: string }>
  // Prompt 217 (TU-47): a showcase checkpoint of the card-only step at `index`: the planned state `kind` is applied
  showcase: (index: number, kind: string) => Promise<{ ok: true; tables: string[] } | { ok: false; reason: string }>
  // Prompt 311 (spec Rev 338 TU-R1): the `Review a figure` tour's start: the renderer's drawing of the sample figure is packed into a sample review package in the
  // tutorial's temp folder, and that package opens view-only in this window (the renderer then loads its page again)
  openReviewSample: (figures: import('./reviewPackageTypes').ReviewFigureRender[]) => Promise<{ ok: true } | { ok: false; reason: string }>
}

export interface ReviewPackageSession {
  name: string // the package file name without `.blotreview`
  fileName: string
  sha256: string // of the package FILE (the status bar's `Copy`)
  altered: string[] // files that differ from manifest.json (empty = intact)
  madeWith: string | null // the BlotStudio version that made it
  migratedFromSchema: number | null // an OLDER package: the schema version its cache copy was migrated from
}

export interface LibraryActionResult {
  ok: boolean
  error?: string
  // UI-9 (Prompt 170): why an existing library could not be opened (the chooser shows the matching sentence, shared/libraryOpenCause.ts)
  cause?: LibraryOpenCause
  format?: number // `newer`: the library's format number
  supported?: number // `newer`: the newest format this BlotStudio reads
  split?: boolean // Prompt 245 (SD-2): not opened yet, held for the split dialog (library:getStatus carries its report)
  openElsewhere?: boolean // Prompt 257 (OC-2): not opened yet, held for the open-on-another-computer warning (library:getStatus carries its report)
  syncWait?: boolean // Prompt 258 (OC-7): not opened yet, held for `Waiting for OneDrive…` (library:getStatus carries its report)
}

// Prompt 133 (R7): shown once after the v27 upgrade cleared the undo history.
export interface UpgradeNotice {
  // 'undo-reset' (Prompt 133): the display-model upgrade cleared the undo history. 'quant-corrected' (Prompt 141): only the quantification read fix applies (clearedRows is 0).
  kind: 'undo-reset' | 'quant-corrected' | 'crop-geometry'
  clearedRows: number // undo entries that were removed
  backupFile: string | null // the file name of the copy of project.sqlite made just before the upgrade (beside it), if one was made
  // Prompt 141 (AN-77): quantification of 16-bit and standalone float images was corrected; this many cached results were marked stale and recompute on demand.
  quantCorrected?: { staleRegions: number }
  // Prompt 177 (CG-6): the crop = figure upgrade to v31 ran at this open (shown as ONE toast with the counts and the backup)...
  cropGeometry?: CropGeometryUpgradeCounts
  // ...or could not run: the library stays on v30, unchanged, and the next open tries again (user decision 2026-12-07)
  cropGeometryBlocked?: { blockers: number; byKind: Record<string, number>; reason: string }
}

export interface CropGeometryUpgradeCounts {
  cropsRedrawn: number
  siblingsFollowing: number
  forksMade: number
  cellsRepointed: number
  legacyRenames: number
  historyCleared: number
  backupFile: string | null
}

export interface LibraryApi {
  // The one-time upgrade notice (null when there is none or it was already taken).
  takeUpgradeNotice(): Promise<UpgradeNotice | null>
  getStatus(): Promise<LibraryStatus>
  // Native folder picker (dialog.showOpenDialog, properties:['openDirectory']) — returns the
  // chosen absolute path, or null if the user cancelled.
  chooseFolder(): Promise<string | null>
  // §0.5's "Open Existing Library" — rejects (ok:false) if `folderPath` has no project.sqlite
  // directly inside it; never creates one. If a library is already open, this relaunches the whole
  // app (writes settings, closes the old db, app.relaunch()+app.exit(0)) rather than hot-swapping
  // in place — the IPC call may never resolve in that case, by design.
  openLibrary(folderPath: string): Promise<LibraryActionResult>
  // §0.5's "Create New Library" — creates `<parentFolder>/<sanitized name>/`, rejecting if that
  // path already exists and is non-empty. Same already-open-relaunches-instead behaviour as
  // openLibrary above.
  createLibrary(parentFolder: string, name: string): Promise<LibraryActionResult>
  // The chooser's own per-row `[×]` — removes one stale entry from recentLibraries; never called
  // automatically, only via an explicit user click (§0.5: "nothing is auto-removed").
  removeRecentLibrary(path: string): Promise<LibraryStatus>
  // Prompt 245 (SD-2..SD-6): the split dialog's report (the held library's, or the open library's for the banner's `Details`), its answer, `Show in folder`,
  // and the focus check while a library is open (the names of copies that appeared since; at most one directory listing a minute)
  splitDetails(): Promise<LibrarySplitReport | null>
  resolveSplit(action: SplitResolveAction): Promise<{ ok: boolean; error?: string; status: LibraryStatus }>
  showSplitInFolder(fileName: string): Promise<void>
  checkSplitOnFocus(): Promise<string[]>
  // Prompt 257 (OC-2): the warning's answer (`open` = Open anyway), and the `Also open on <COMPUTER>` banner's check (`force` at once, else at most once a minute
  // on focus; `checked` false = inside that limit, keep what is shown)
  resolveOpenElsewhere(kind: 'open' | 'cancel'): Promise<{ ok: boolean; error?: string; status: LibraryStatus }>
  checkOpenElsewhereOnFocus(force: boolean): Promise<{ checked: boolean; computer: string | null }>
  // Prompt 258 (OC-4..OC-8): the wait at open (`check` every few seconds, `open` = Open this copy anyway, `cancel`), the re-take after an auto-release, the
  // paused state (and its change event), and the renderer's `busy` (a typed-input dialog or a drag postpones the release)
  resolveSyncWait(kind: 'check' | 'open' | 'cancel'): Promise<{ ok: boolean; error?: string; status: LibraryStatus }>
  retake(options: RetakeOptions): Promise<RetakeResult>
  autoReleaseState(): Promise<AutoReleaseState>
  onAutoReleaseChanged(listener: (state: AutoReleaseState) => void): () => void
  setAutoReleaseBusy(busy: boolean): Promise<void>
  // Prompt 259 (Y-2): a click, key press or scroll in the window restarts the idle clock (mouse moves alone do not)
  noteAutoReleaseActivity(): Promise<void>
  // Prompt 286 (K-19): the watch folder - Settings > Import's row, the card (main keeps it until it is closed; `seq` changes with every update) and its change event
  watchFolderState(): Promise<WatchFolderState>
  watchFolderChoose(): Promise<WatchChooseResult>
  watchFolderUse(folder: string): Promise<WatchChooseResult>
  watchFolderSet(patch: { on?: boolean; intoId?: string | null }): Promise<WatchFolderState>
  watchFolderNotice(): Promise<{ seq: number; notice: WatchFolderNotice | null; errorFolder: string | null }>
  watchFolderDismiss(which: 'notice' | 'error'): Promise<void>
  onWatchFolderChanged(listener: () => void): () => void
}
