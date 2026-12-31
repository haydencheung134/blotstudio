import type { QuantStatsViewSettings } from './quantStats'
import type { WatchFolderSetting } from './watchFolder'
import type { SplitDismissal } from './librarySplit'
import { DEFAULT_DISPLAY_SECTIONS } from './displaySections'
import { DEFAULT_THEME_ID } from './themes'
import { defaultTextPrediction, type TextPredictionSettings } from './textPredictionSettings'
import { DEFAULT_CROP_BROWSER_VIEW_MODE, type CropBrowserViewMode } from './cropBrowserView'
import { DEFAULT_GALLERY_SETTINGS, type GallerySettings } from './galleryTypes'
import { DEFAULT_SAVE_AS_NEW_IMAGE_MODE, type SaveAsNewImageMode } from './annotationTypes'
import { DEFAULT_FLAT_VIEWS, type FlatViewSettings } from './flatViewSettings'
import { DEFAULT_RELEASE_IDLE_MINUTES } from './autoRelease'
import type { GreetingMemory } from './welcomeGreetings'

// §0.3. Pure types/logic (no Electron/Node imports) so both the main process
// (src/main/settings/appSettings.ts, which re-exports these) and the renderer (the file
// navigator, which needs to compute the same recentFolders update the main process would) can
// use the exact same definitions without duplicating the merge logic.

// §0.5 (rev 61) — one recent-libraries entry. `name` is just the folder's own basename, computed
// once when the entry is added/reopened — there's no separate rename-library feature, so this
// never needs to be recomputed independently of the path itself.
export interface RecentLibraryEntry {
  path: string
  name: string
  lastOpenedAt: string
  // Prompt 196 (RP-27): an opened review package shares the list; its path is the `.blotreview` file. Absent = a library (old files have no key).
  kind?: 'reviewPackage'
}

// §0.3 / PF: settings.json lives outside an individual library, so the two "last opened"
// values must be keyed by library path rather than being one app-wide id that a second library
// would overwrite. The ids themselves remain opaque filesystem/image ids owned by that library.
export type LastOpenedItemIdsByLibrary = Record<string, string>

export interface AppSettings {
  // Prompt 305 (spec Rev 338 RS-2 DEFAULT): the Quantify statistics' per-image UI state (control group, pooled blots, chart mode), keyed by image id. Optional: absent = defaults.
  quantStats?: Record<string, QuantStatsViewSettings>
  lastAccessedFolder: string | null
  defaultUploadFolder: string | null
  alwaysUseDefaultFolder: boolean
  recentFolders: string[]
  // §0.5 — a DIFFERENT concept from the four fields above: those are about where the upload FILE
  // PICKER starts, scoped to the currently-open library's own upload workflow; these are about
  // which LIBRARY (project-root folder) the app itself opens, a level above the file picker. Do
  // not conflate the two.
  lastOpenedLibraryPath: string | null
  recentLibraries: RecentLibraryEntry[]
  lastOpenedImageId: LastOpenedItemIdsByLibrary
  lastOpenedFigureId: LastOpenedItemIdsByLibrary
  // §3.3.1 (rev 203) — the colour pickers' shared recent colours, most recent first (app-wide, never in a library).
  recentColors: string[]
  // §3.7 (rev 209) — text prediction on/off: a master switch plus one flag per field kind. App-wide, never in a library.
  textPrediction: TextPredictionSettings
  // §10.0.2 (rev 213) — the crop browser's view mode (Details / List / Cards / Large cards), remembered across restarts.
  cropBrowserViewMode: CropBrowserViewMode
  // §10A.2 (rev 228) — the Gallery's remembered sort, group, card size / info and sidebar state.
  gallery: GallerySettings
  // §7.1.11 (rev 227) - the Spill switch of the Upload-and-Label tree and of My Figures (each independent; default off).
  flatViews: FlatViewSettings
  // §8.2.6 (rev 240) - the `Experimental instrument formats` switch (default OFF): formats whose reader has not been confirmed against a real file + the
  // vendor's own export are only offered for import while this is on. Only exactly `true` is on; anything else = off.
  experimentalInstrumentFormats: boolean
  // §6B.7 / R8 (Prompt 134) - the last Save as New Image mode used ('raw' = keep raw values, the default; 'bake' = the displayed 8-bit picture).
  saveAsNewImageMode: SaveAsNewImageMode
  // §8.6B.1 / DP-1 (Prompt 142) - `Show display details` (default OFF): brings back the clipped-percentage readout and the `Display: ...` disclosure lines under the histogram.
  // (The old `histogramLogY` key is gone: the histogram is always log-y; a stale key in settings.json is ignored.)
  showDisplayDetails: boolean
  // DP-30 (Prompt 157, replaces DP-14's `adjustmentStyle`) - Settings > Display checkboxes `Histogram` and `Brightness and Contrast` (at least one on; default Histogram only). An old
  // `adjustmentStyle` key is migrated on read (shared/displaySections.ts) and dropped by the next write. Nothing is stored on an image.
  displayShowHistogram: boolean
  displayShowBrightnessContrast: boolean
  // SC-4 (Prompt 156) - `Cache size limit` in GB; null = Automatic (the originals' size clamped to 2-20 GB). Normalised: anything invalid is Automatic.
  cacheLimitGb: number | null
  // TH-2 (Prompt 149) - the chosen theme id (a registry id from shared/themes.ts, or `system`); an unknown or missing value is the default theme.
  theme: string
  // FN-1 / FN-4 (Prompt 188) - `Finish ▾`: the format the Save entries write (png | svg | tiff; anything else is png) and the folder of the last `Save to another folder` ('' = none yet).
  figureSaveFormat: 'png' | 'svg' | 'tiff' | 'pdf' // 'pdf': Prompt 269 (PDF-1)
  lastFigureSaveFolder: string
  // RP-2 amendment rev 269 (Prompt 169) - Settings > Export, read by main when a review package is created: `include every channel of a used image set`
  // (default ON; only exactly `false` is off). Prompt 237 (IR-6): `Include names, comments and file paths (open review)` (default OFF; only exactly `true` is
  // on) replaces Prompt 169's `strip folder paths` switch. It is a NEW key: the old `reviewPackageStripFolderPaths` is no longer read (and is dropped at the
  // next settings write), so the private default applies once to everyone after the update, whatever the old switch said.
  reviewPackageOpenReview: boolean
  reviewPackageEveryChannel: boolean
  // UI-20 (Prompt 172) - the Import strip's places menu `Show hidden folders` (default OFF; only exactly `true` is on).
  importShowHiddenFolders: boolean
  // WM-2 (Prompt 189) - `Show the workflow map` (default ON): the five-step map on the empty Upload-and-Label canvas. Only exactly `false` hides it.
  showWorkflowMap: boolean
  // AI-2 (Prompt 229 / 231, spec 10D) - Settings > AI assistants `Let AI assistants read my libraries` (default OFF; only exactly `true` is on). The read-only MCP server reads this file on every call.
  aiAccessEnabled: boolean
  // AI-16 (Prompt 232, spec 10D) - what an assistant may SEE besides text: each picture permission is OFF by default (a missing key or anything but exactly `true` is off). The MCP server reads it on every call.
  aiAllow: AiAllow
  // SG-1 (Prompt 266, spec Rev 323) - `Suggest changes (you accept each one in BlotStudio)` (default OFF; only exactly `true` is on). The MCP server reads it on every call.
  aiSuggestEnabled: boolean
  // SD-5 (Prompt 245): `Don't show this again for this copy`, per library path: the copies (name, size, modified time) the split dialog is not shown for
  splitCopiesDismissed: Record<string, SplitDismissal[]>
  // OC-4 (Prompt 258): Settings > Storage `Release the library when idle`, in minutes (0 = Off; 2, 5, 10, 15, 30). Only a listed value is used; anything else = 5.
  releaseWhenIdleMinutes: number
  // BG-1 (Prompt 268, spec EX-2 amended): Settings > Export `Figure background` for copied figures and saved PNG files (TIFF is always white, SVG has no background). Default transparent; only exactly `white` is white.
  figureBackground: FigureBackground
  // PDF-2 (Prompt 269, spec Rev 326): Settings > Export `PDF page size`: `Figure size` (default) or `A4 portrait`. Only exactly `a4` is A4.
  pdfPageSize: PdfPageSize
  // FF-1 (Prompt 272, spec Rev 326): Settings > Export `Keep a Figures folder in the library` (default on; only exactly `false` is off)
  keepFiguresFolder: boolean
  // SH-2 (Prompt 273): the `Save to` folder of the last share (the dialog's default; none = the Desktop)
  shareLastFolder: string | null
  // MOT-3 (Prompt 276, spec Rev 328), ST-6 (Prompt 344, spec Rev 358): how much moves. One half of Settings > Appearance `Speed` (see SpeedChoice below): `follow` (default) =
  // everything, or only fades while Windows' animation effects are off; `full` = everything, whatever Windows says; `reduced` = only fades; `off` = nothing.
  motion: MotionSetting
  // AS-1 (Prompt 338, spec Rev 354): the other half: `standard` / `relaxed` (default) / `slow`. Motion `reduced` or `off` wins.
  animationSpeed: AnimationSpeed
  // LC-2 (Prompt 337, spec Rev 354): Settings > Ladders, the ids of the ticked ladders. null = never chosen: the default 10, so a ladder added in a later version does not appear
  // by itself. An empty list = none ticked. Ids this version does not know are kept but ignored.
  shownLadders: string[] | null
  // K-4 (Prompt 285, spec Rev 330): Settings > Appearance `Figure editor background`: `White, classic` (default: the editor's surround as before Prompt 277) or
  // `Grey, themed` (the theme's page grey, Prompt 277). Only exactly `themed` is grey. The editor only: figures and exports never change.
  figureEditorBackground: FigureEditorBackground
  // K-19 (Prompt 286): Settings > Import `Watch a folder`, per library path: on / off, the folder, `Into`, and the files already dealt with (the seen list)
  watchFolders: Record<string, WatchFolderSetting>
  // Wave 296 OB-S3 (Prompt 298): Settings > Signing `Sign everything I export` (default ON; only exactly `false` is off). It signs only while a signing key exists.
  signExports: boolean
  // OB-D2 (Prompt 300): the `Export for a data repository` dialog's last Creators (one per line, `Name; ORCID iD`) and Licence, remembered app-wide ('' = never used)
  depositCreators: string
  depositLicence: string
  // WP-3 (Prompt 317): Settings > General `Playful greetings` (default ON; only exactly `false` is off: then always `Welcome to BlotStudio.`)
  playfulGreetings: boolean
  // WP-3 (Prompt 317): what the greeting rotation remembers (lines shown, the counts seen at the last start, packages sent). App-wide, never in a library. Absent = nothing yet.
  welcomeGreetings?: GreetingMemory
}

export const normalizeShownLadders = (value: unknown): string[] | null => (Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === 'string'))] : null)

export type MotionSetting = 'follow' | 'full' | 'reduced' | 'off'
export const normalizeMotionSetting = (value: unknown): MotionSetting => (value === 'full' || value === 'reduced' || value === 'off' ? value : 'follow')

export type AnimationSpeed = 'standard' | 'relaxed' | 'slow'
export const normalizeAnimationSpeed = (value: unknown): AnimationSpeed => (value === 'standard' || value === 'slow' ? value : 'relaxed')

// ST-6 (Prompt 344, spec Rev 358): Settings shows the two stored values as one choice, `Speed`, and a switch, `Follow Windows`. `Off` and `Fades only` leave the stored speed alone.
export type SpeedChoice = 'off' | 'fades' | AnimationSpeed
export const SPEED_CHOICE_LABELS: Record<SpeedChoice, string> = { off: 'Off', fades: 'Fades only', standard: 'Standard', relaxed: 'Relaxed', slow: 'Slow' }
type MotionPair = Pick<AppSettings, 'motion' | 'animationSpeed'>
export const speedChoice = ({ motion, animationSpeed }: MotionPair): SpeedChoice => (motion === 'off' ? 'off' : motion === 'reduced' ? 'fades' : animationSpeed)
// what a choice stores: a speed chosen from `Off` or `Fades only` follows Windows again, else the switch stays as it is
export const withSpeedChoice = ({ motion, animationSpeed }: MotionPair, choice: SpeedChoice): MotionPair =>
  choice === 'off' ? { motion: 'off', animationSpeed } : choice === 'fades' ? { motion: 'reduced', animationSpeed } : { motion: motion === 'full' ? 'full' : 'follow', animationSpeed: choice }

export type FigureEditorBackground = 'classic' | 'themed'
export const normalizeFigureEditorBackground = (value: unknown): FigureEditorBackground => (value === 'themed' ? 'themed' : 'classic')
export const FIGURE_EDITOR_BACKGROUND_LABELS: Record<FigureEditorBackground, string> = { classic: 'White', themed: 'Match the theme' }

export type PdfPageSize = 'figure' | 'a4'
export const normalizePdfPageSize = (value: unknown): PdfPageSize => (value === 'a4' ? 'a4' : 'figure')
export const PDF_PAGE_SIZE_LABELS: Record<PdfPageSize, string> = { figure: 'Figure size', a4: 'A4 portrait' }

export type FigureBackground = 'transparent' | 'white'
export const normalizeFigureBackground = (value: unknown): FigureBackground => (value === 'white' ? 'white' : 'transparent')

export interface AiAllow {
  images: boolean // Images, as you see them
  original: boolean // Original image data
  overlays: boolean // Crops, size marks and regions
  profiles: boolean // Quantification profiles
  figures: boolean // Prompt 234 (AI-21): Figures and charts (a picture is saved each time a figure changes)
}

export function normalizeAiAllow(value: unknown): AiAllow {
  const v = value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  return { images: v['images'] === true, original: v['original'] === true, overlays: v['overlays'] === true, profiles: v['profiles'] === true, figures: v['figures'] === true }
}

export const DEFAULT_SETTINGS: AppSettings = {
  lastAccessedFolder: null,
  defaultUploadFolder: null,
  alwaysUseDefaultFolder: false,
  recentFolders: [],
  lastOpenedLibraryPath: null,
  recentLibraries: [],
  lastOpenedImageId: {},
  lastOpenedFigureId: {},
  recentColors: [],
  textPrediction: defaultTextPrediction(),
  cropBrowserViewMode: DEFAULT_CROP_BROWSER_VIEW_MODE,
  gallery: DEFAULT_GALLERY_SETTINGS,
  flatViews: DEFAULT_FLAT_VIEWS,
  experimentalInstrumentFormats: false,
  saveAsNewImageMode: DEFAULT_SAVE_AS_NEW_IMAGE_MODE,
  showDisplayDetails: false,
  displayShowHistogram: DEFAULT_DISPLAY_SECTIONS.histogram,
  displayShowBrightnessContrast: DEFAULT_DISPLAY_SECTIONS.brightnessContrast,
  cacheLimitGb: null,
  theme: DEFAULT_THEME_ID,
  figureSaveFormat: 'png',
  lastFigureSaveFolder: '',
  reviewPackageOpenReview: false,
  reviewPackageEveryChannel: true,
  importShowHiddenFolders: false,
  showWorkflowMap: true,
  aiAccessEnabled: false,
  aiAllow: { images: false, original: false, overlays: false, profiles: false, figures: false },
  aiSuggestEnabled: false,
  splitCopiesDismissed: {},
  releaseWhenIdleMinutes: DEFAULT_RELEASE_IDLE_MINUTES,
  figureBackground: 'transparent',
  pdfPageSize: 'figure',
  keepFiguresFolder: true,
  shareLastFolder: null,
  motion: 'follow',
  animationSpeed: 'relaxed',
  shownLadders: null,
  figureEditorBackground: 'classic',
  watchFolders: {},
  signExports: true,
  depositCreators: '',
  depositLicence: '',
  playfulGreetings: true
}

const MAX_RECENT_FOLDERS = 8
const MAX_RECENT_LIBRARIES = 8

// recentFolders: most-recently-used first, capped at 8, deduplicated by moving an existing
// entry to the front rather than inserting a second copy.
export function withRecentFolder(settings: AppSettings, folder: string): AppSettings {
  const deduped = settings.recentFolders.filter((f) => f !== folder)
  return {
    ...settings,
    recentFolders: [folder, ...deduped].slice(0, MAX_RECENT_FOLDERS)
  }
}

// §0.5 — same dedup-by-moving-to-front-and-updating-timestamp convention withRecentFolder already
// established above, applied to recentLibraries: most-recently-opened first, capped at 8,
// deduplicated by path (an existing entry is moved to the front and its lastOpenedAt refreshed,
// never inserted as a second copy). Also updates lastOpenedLibraryPath to match — every real open/
// create action always sets both together (§0.5's own launch-flow/chooser pseudocode), so bundling
// them into one function avoids the two ever being written out of step with each other.
export function withRecentLibrary(settings: AppSettings, entry: { path: string; name: string }, openedAt: string = new Date().toISOString()): AppSettings {
  const deduped = settings.recentLibraries.filter((r) => r.path !== entry.path)
  const recentLibraries = [{ path: entry.path, name: entry.name, lastOpenedAt: openedAt }, ...deduped].slice(0, MAX_RECENT_LIBRARIES)
  return { ...settings, lastOpenedLibraryPath: entry.path, recentLibraries }
}

// Prompt 196 (RP-27): an opened review package goes on the same list (same dedupe and cap) with kind 'reviewPackage'. It never becomes lastOpenedLibraryPath:
// the app must not start in a package.
export function withRecentReviewPackage(settings: AppSettings, entry: { path: string; name: string }, openedAt: string = new Date().toISOString()): AppSettings {
  const deduped = settings.recentLibraries.filter((r) => r.path !== entry.path)
  const recentLibraries = [{ path: entry.path, name: entry.name, lastOpenedAt: openedAt, kind: 'reviewPackage' as const }, ...deduped].slice(0, MAX_RECENT_LIBRARIES)
  return { ...settings, recentLibraries }
}

export function withLastOpenedImage(settings: AppSettings, libraryPath: string, imageId: string): AppSettings {
  return { ...settings, lastOpenedImageId: { ...settings.lastOpenedImageId, [libraryPath]: imageId } }
}

export function withLastOpenedFigure(settings: AppSettings, libraryPath: string, figureId: string): AppSettings {
  return { ...settings, lastOpenedFigureId: { ...settings.lastOpenedFigureId, [libraryPath]: figureId } }
}
