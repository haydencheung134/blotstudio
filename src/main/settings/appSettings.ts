import { normalizeQuantStatsViews } from '../../shared/quantStats'
import { normalizeWatchFolders } from '../../shared/watchFolder'
import { normalizeSplitDismissed } from '../../shared/librarySplit'
import { normalizeSaveAsNewImageMode } from '../../shared/annotationTypes'
import { parseRecentColors } from '../../shared/recentColors'
import { defaultTextPrediction, normalizeTextPrediction } from '../../shared/textPredictionSettings'
import { normalizeCropBrowserViewMode } from '../../shared/cropBrowserView'
import { normalizeGallerySettings } from '../../shared/galleryTypes'
import { normalizeFlatViews } from '../../shared/flatViewSettings'
import { DEFAULT_THEME_ID, normalizeThemeId } from '../../shared/themes'
import { DEFAULT_DISPLAY_SECTIONS, normalizeDisplaySections } from '../../shared/displaySections'
import { normalizeCacheLimitGb } from '../../shared/cacheBudget'
import { normalizeShowWorkflowMap } from '../../shared/workflowMap'
import { normalizeReleaseIdleMinutes } from '../../shared/autoRelease'
import { normalizeGreetingMemory } from '../../shared/welcomeGreetings'
import { app } from 'electron'
import fs from 'node:fs/promises'
import path from 'node:path'
import { DEFAULT_SETTINGS, normalizeAiAllow, normalizeAnimationSpeed, normalizeFigureBackground, normalizeFigureEditorBackground, normalizeMotionSetting, normalizePdfPageSize, normalizeShownLadders, withRecentLibrary, withRecentReviewPackage, type AppSettings, type RecentLibraryEntry } from '../../shared/appSettingsTypes'

export type { AppSettings, LastOpenedItemIdsByLibrary, RecentLibraryEntry } from '../../shared/appSettingsTypes'
export { DEFAULT_SETTINGS, withLastOpenedFigure, withLastOpenedImage, withRecentFolder, withRecentLibrary, withRecentReviewPackage } from '../../shared/appSettingsTypes'

// §0.3: app-level settings live outside project.sqlite (which is per-project and doesn't exist
// until a project is opened), as a single JSON file at Electron's per-OS user-data location.
const SETTINGS_FILENAME = 'settings.json'

// Resolves to %APPDATA%\BlotStudio\settings.json on Windows and
// ~/Library/Application Support/BlotStudio/settings.json on macOS, provided app.setName has
// been called with the exact 'BlotStudio' name (done in main/index.ts before this is used).
export function settingsPath(): string {
  return path.join(app.getPath('userData'), SETTINGS_FILENAME)
}

// Bug fix, found via real Playwright-driven verification while testing §0.5's own "manually edit
// settings.json... relaunch... confirm graceful handling" scenario — NOT a hypothetical edge case.
// PowerShell's `Set-Content -Encoding utf8` (used to simulate a hand-edit for that test) writes a
// UTF-8 byte-order-mark by default, and Notepad does the same on Windows — a completely ordinary
// way for a REAL user's own hand-edit of this file to end up BOM-prefixed. `JSON.parse` doesn't
// tolerate a leading BOM at all and throws a SyntaxError, which readSettings() (called from
// runLibraryLaunchFlow at the very start of app.whenReady(), before any window exists) previously
// let propagate as an unhandled promise rejection — the ENTIRE app failed to launch, no window,
// no chooser, nothing on screen, directly contradicting §0.5's own repeated "must be handled
// gracefully, never a crash or a silently empty-looking app" requirement. Fixed two ways: strip a
// leading BOM before parsing (the common case), AND treat ANY JSON.parse failure (BOM stripped or
// not — a genuinely truncated/corrupt file is just as real a possibility) the same as a missing
// file — fall back to DEFAULT_SETTINGS rather than throwing further.
function stripBom(raw: string): string {
  return raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []
}

function recentLibraries(value: unknown): RecentLibraryEntry[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => {
    if (!isRecord(entry) || typeof entry.path !== 'string' || typeof entry.name !== 'string' || typeof entry.lastOpenedAt !== 'string') {
      return []
    }
    const kept: RecentLibraryEntry = { path: entry.path, name: entry.name, lastOpenedAt: entry.lastOpenedAt }
    return [entry.kind === 'reviewPackage' ? { ...kept, kind: 'reviewPackage' as const } : kept] // Prompt 196: the kind is kept only when it is a package; old entries read unchanged
  })
}

function lastOpenedIds(value: unknown): AppSettings['lastOpenedImageId'] {
  if (!isRecord(value)) return {}
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
}

// AS-1 (Prompt 338): the speed of a profile that has none stored: Relaxed. The real-app tests set BS_ANIMATION_SPEED=standard (scripts/helpers/realApp.ts), so they run at
// the times they were written for; a stored choice always wins.
const unsetAnimationSpeed = (): string | undefined => process.env['BS_ANIMATION_SPEED']

// Settings are user-editable and predate several fields. A syntactically-valid JSON value is not
// necessarily an AppSettings value, so validate every persisted field before it reaches launch or
// renderer IPC. Invalid individual fields fall back independently rather than poisoning the whole
// file or crashing startup.
function normalizeSettings(value: unknown): AppSettings {
  if (!isRecord(value)) return { ...DEFAULT_SETTINGS, animationSpeed: normalizeAnimationSpeed(unsetAnimationSpeed()), recentFolders: [], recentLibraries: [], lastOpenedImageId: {}, lastOpenedFigureId: {}, recentColors: [], textPrediction: defaultTextPrediction(), cropBrowserViewMode: normalizeCropBrowserViewMode(undefined), gallery: normalizeGallerySettings(undefined), flatViews: normalizeFlatViews(undefined), experimentalInstrumentFormats: false, saveAsNewImageMode: 'raw', showDisplayDetails: false, displayShowHistogram: DEFAULT_DISPLAY_SECTIONS.histogram, displayShowBrightnessContrast: DEFAULT_DISPLAY_SECTIONS.brightnessContrast, cacheLimitGb: null, theme: DEFAULT_THEME_ID, reviewPackageOpenReview: false, reviewPackageEveryChannel: true, importShowHiddenFolders: false, aiAccessEnabled: false, aiAllow: normalizeAiAllow(undefined), splitCopiesDismissed: {}, watchFolders: {} }
  // DP-30: the two Display checkboxes; an old `adjustmentStyle` is migrated here and, not being an AppSettings key any more, is dropped by the next write
  const sections = normalizeDisplaySections(value)
  return {
    lastAccessedFolder: stringOrNull(value.lastAccessedFolder),
    defaultUploadFolder: stringOrNull(value.defaultUploadFolder),
    alwaysUseDefaultFolder: typeof value.alwaysUseDefaultFolder === 'boolean' ? value.alwaysUseDefaultFolder : DEFAULT_SETTINGS.alwaysUseDefaultFolder,
    recentFolders: stringArray(value.recentFolders),
    lastOpenedLibraryPath: stringOrNull(value.lastOpenedLibraryPath),
    recentLibraries: recentLibraries(value.recentLibraries),
    lastOpenedImageId: lastOpenedIds(value.lastOpenedImageId),
    lastOpenedFigureId: lastOpenedIds(value.lastOpenedFigureId),
    recentColors: parseRecentColors(value.recentColors),
    textPrediction: normalizeTextPrediction(value.textPrediction),
    cropBrowserViewMode: normalizeCropBrowserViewMode(value.cropBrowserViewMode),
    gallery: normalizeGallerySettings(value.gallery),
    flatViews: normalizeFlatViews(value.flatViews),
    experimentalInstrumentFormats: value.experimentalInstrumentFormats === true,
    saveAsNewImageMode: normalizeSaveAsNewImageMode(value.saveAsNewImageMode),
    showDisplayDetails: value.showDisplayDetails === true,
    displayShowHistogram: sections.histogram,
    displayShowBrightnessContrast: sections.brightnessContrast,
    cacheLimitGb: normalizeCacheLimitGb(value.cacheLimitGb),
    theme: normalizeThemeId(value.theme),
    // IR-8 (Prompt 239): the old `writeFigurePassport` key is not read any more (a passport is always written) and is dropped at the next settings write
    figureSaveFormat: value.figureSaveFormat === 'svg' || value.figureSaveFormat === 'tiff' || value.figureSaveFormat === 'pdf' ? value.figureSaveFormat : 'png', // 'pdf': Prompt 269
    lastFigureSaveFolder: typeof value.lastFigureSaveFolder === 'string' ? value.lastFigureSaveFolder : '',
    reviewPackageOpenReview: value.reviewPackageOpenReview === true, // Prompt 237: the old reviewPackageStripFolderPaths is not read (private by default)
    reviewPackageEveryChannel: value.reviewPackageEveryChannel !== false,
    importShowHiddenFolders: value.importShowHiddenFolders === true,
    showWorkflowMap: normalizeShowWorkflowMap(value.showWorkflowMap),
    aiAccessEnabled: value.aiAccessEnabled === true,
    aiAllow: normalizeAiAllow(value.aiAllow),
    aiSuggestEnabled: value.aiSuggestEnabled === true, // SG-1 (Prompt 266)
    splitCopiesDismissed: normalizeSplitDismissed(value.splitCopiesDismissed), // SD-5 (Prompt 245)
    releaseWhenIdleMinutes: normalizeReleaseIdleMinutes(value.releaseWhenIdleMinutes), // OC-4 (Prompt 258)
    figureBackground: normalizeFigureBackground(value.figureBackground), // BG-1 (Prompt 268)
    pdfPageSize: normalizePdfPageSize(value.pdfPageSize), // PDF-2 (Prompt 269)
    keepFiguresFolder: value.keepFiguresFolder !== false, // FF-1 (Prompt 272)
    shareLastFolder: stringOrNull(value.shareLastFolder), // SH-2 (Prompt 273)
    motion: normalizeMotionSetting(value.motion), // MOT-3 (Prompt 276)
    animationSpeed: normalizeAnimationSpeed(value.animationSpeed ?? unsetAnimationSpeed()), // AS-1 (Prompt 338)
    shownLadders: normalizeShownLadders(value.shownLadders), // LC-2 (Prompt 337)
    figureEditorBackground: normalizeFigureEditorBackground(value.figureEditorBackground), // K-4 (Prompt 285)
    watchFolders: normalizeWatchFolders(value.watchFolders), // K-19 (Prompt 286)
    signExports: value.signExports !== false, // OB-S3 (Prompt 298)
    depositCreators: typeof value.depositCreators === 'string' ? value.depositCreators.slice(0, 20000) : '', // OB-D2 (Prompt 300)
    quantStats: normalizeQuantStatsViews(value.quantStats), // RS-2 (Prompt 305)
    depositLicence: value.depositLicence === 'CC BY 4.0' || value.depositLicence === 'CC0 1.0' || value.depositLicence === 'All rights reserved' ? value.depositLicence : '',
    playfulGreetings: value.playfulGreetings !== false, // WP-3 (Prompt 317)
    ...(value.welcomeGreetings !== undefined ? { welcomeGreetings: normalizeGreetingMemory(value.welcomeGreetings) } : {}) // WP-3 (Prompt 317)
  }
}

export async function readSettings(): Promise<AppSettings> {
  let raw: string
  try {
    raw = await fs.readFile(settingsPath(), 'utf-8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return { ...DEFAULT_SETTINGS, textPrediction: defaultTextPrediction(), animationSpeed: normalizeAnimationSpeed(unsetAnimationSpeed()) }
    }
    throw err
  }
  try {
    return normalizeSettings(JSON.parse(stripBom(raw)))
  } catch {
    return normalizeSettings(undefined)
  }
}

export async function writeSettings(settings: AppSettings): Promise<void> {
  const target = settingsPath()
  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.writeFile(target, JSON.stringify(normalizeSettings(settings), null, 2), 'utf-8')
}

// fileNav:writeSettings(partial) — read-merge-write on top of the existing read/writeSettings,
// used by the file navigator IPC handler (and directly testable on its own).
export async function writeSettingsPartial(partial: Partial<AppSettings>): Promise<AppSettings> {
  const current = await readSettings()
  const next = normalizeSettings({ ...current, ...partial })
  await writeSettings(next)
  return next
}

// §0.5 — the main-process read-merge-write for recentLibraries/lastOpenedLibraryPath, mirroring
// writeSettingsPartial's own read-merge-write shape but going through withRecentLibrary's dedup/
// cap logic instead of a plain shallow spread (a plain partial merge would silently overwrite the
// whole recentLibraries array with whatever the caller passed, instead of moving-to-front/
// deduplicating against what's already there).
// Prompt 196 (RP-27): the same read-merge-write for an opened review package (no lastOpenedLibraryPath change)
export async function recordReviewPackageOpened(entry: { path: string; name: string }): Promise<AppSettings> {
  const current = await readSettings()
  const next = withRecentReviewPackage(current, entry)
  await writeSettings(next)
  return next
}

export async function recordLibraryOpened(entry: { path: string; name: string }): Promise<AppSettings> {
  const current = await readSettings()
  const next = withRecentLibrary(current, entry)
  await writeSettings(next)
  return next
}
