// Prompt 181 (spec Rev 277 TU-1 / TU-3) - the tutorial session, built like the review package session (reviewSession.ts): `Start` writes a one-run pending file
// and (Prompt 224, TU-53: in the same process, no relaunch) opens it; the launch flow then builds a FRESH sample library under `<userData>/tutorial/` and opens it for
// that one run, without touching `lastOpenedLibraryPath` or the recent libraries. `Exit` (or simply quitting) returns to the user's library, which was only
// closed, never written. The sample is deleted at Exit, and any left-over sample is swept at the next launch.
// Files opened from Windows while the tutorial runs are held: main's queue keeps them (the renderer is given none), they are saved as they arrive, and the
// next launch into the user's library queues them again, so the user is asked once, at home.
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { closeProject, isProjectOpen, openProjectAt } from '../project/currentProject'
import { readSettings, writeSettings } from '../settings/appSettings'
import { buildSampleLibrary } from './sampleLibrary'
import { clampTutorialStep, DEFAULT_TUTORIAL_FLOW, tutorialFlowFor } from '../../shared/tutorialSteps'
import { SAMPLE_FILES_FOLDER, SAMPLE_LIBRARY_FOLDER } from '../../shared/tutorialSample'
import { normalizeFlatViews, type FlatViewSettings } from '../../shared/flatViewSettings'
import type { TutorialSession } from '../../shared/libraryTypes'

interface Pending {
  step: number
  flow?: string // Prompt 198 (TU-10): absent = basics
  allTours?: boolean // Prompt 204 (TU-19): `Start all`
  lastAccessedFolder: string | null // the import strip's folder before the tutorial moved it to the sample files
  flatViews?: FlatViewSettings // Prompt 226 (TU-65, P-4): the Spill switches before the tutorial (the Files and folders tour changes them; Exit puts them back)
}
interface Active extends TutorialSession {
  root: string
  flow: string
  allTours: boolean
  lastAccessedFolder: string | null
  flatViews: FlatViewSettings | null
}

let base: string | null = null
let active: Active | null = null

// set once at start-up (index.ts) to `<userData>/tutorial`; the verify script points it at a temp folder
export function setTutorialBase(folder: string): void {
  base = folder
}
export function tutorialBase(): string {
  if (!base) throw new Error('The tutorial folder is not set.')
  return base
}
const pendingFile = (): string => path.join(tutorialBase(), 'open.json')
const heldFile = (): string => path.join(tutorialBase(), 'held-files.json')
// written while a sample is open: what to put back if the app is quit (or crashes) instead of Exit
const returnFile = (): string => path.join(tutorialBase(), 'return.json')
const sessionDir = (): string => path.join(tutorialBase(), 'session')
export const sampleRoot = (): string => path.join(sessionDir(), SAMPLE_LIBRARY_FOLDER)
// Prompt 311 (spec Rev 338 TU-R1): the `Review a figure` tour's sample package and its unpacked copy (inside the session folder: Exit and the next launch's sweep remove them)
export const tutorialReviewDir = (): string => path.join(sessionDir(), 'review')

// Prompt 311 (TU-R1): what else ends with the tutorial (the sample review package's view-only session); set by tutorial/tutorialReview.ts, which may import both sides
let endHook: (() => Promise<void>) | null = null
export function setTutorialEndHook(hook: (() => Promise<void>) | null): void {
  endHook = hook
}
export const sampleFilesDir = (): string => path.join(sessionDir(), SAMPLE_FILES_FOLDER)

export function isTutorialActive(): boolean {
  return active !== null
}
// Prompt 200: the sample library folder of the running tutorial (null = none); the review package dialog opens there
export function activeSampleRoot(): string | null {
  return active ? active.root : null
}
export function activeTutorial(): TutorialSession | null {
  return active
    ? { step: active.step, flow: active.flow, sampleFilesPath: active.sampleFilesPath, imageIds: active.imageIds, cropId: active.cropId, panelId: active.panelId, setId: active.setId, allTours: active.allTours }
    : null
}
export function isInsideTutorialFolder(p: string | null | undefined): boolean {
  if (!p || !base) return false
  const rel = path.relative(path.resolve(base), path.resolve(p))
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

// The launch flow: a tutorial chosen in the previous run starts now, on a fresh sample; with none, any left-over sample is removed.
export async function consumePendingTutorial(): Promise<boolean> {
  if (!base) return false
  let pending: Pending | null
  try {
    pending = JSON.parse(await fsp.readFile(pendingFile(), 'utf8')) as Pending
  } catch {
    pending = null
  }
  await fsp.rm(pendingFile(), { force: true }).catch(() => undefined)
  if (!pending) {
    await sweepTutorial()
    return false
  }
  await fsp.rm(sessionDir(), { recursive: true, force: true }).catch(() => undefined)
  let sample
  try {
    sample = await buildSampleLibrary(sampleRoot(), sampleFilesDir())
    openProjectAt(sampleRoot())
    await fsp.writeFile(returnFile(), JSON.stringify({ lastAccessedFolder: pending.lastAccessedFolder ?? null, flatViews: pending.flatViews ?? null }), 'utf8')
  } catch (error) {
    // the sample could not be made: the user's own library opens instead (the launch flow goes on), and nothing is left behind
    console.error('[BlotStudio] the tutorial sample library could not be made:', error)
    closeProject()
    await sweepTutorial()
    return false
  }
  const flow = tutorialFlowFor(pending.flow)
  active = {
    step: clampTutorialStep(pending.step, flow.steps.length),
    flow: flow.id,
    allTours: pending.allTours === true,
    sampleFilesPath: sample.filesDir,
    imageIds: sample.imageIds,
    cropId: sample.cropId,
    panelId: sample.panelId,
    setId: sample.setId,
    root: sample.root,
    lastAccessedFolder: pending.lastAccessedFolder ?? null,
    flatViews: pending.flatViews ? normalizeFlatViews(pending.flatViews) : null
  }
  return true
}

// A launch that is not a tutorial: any left-over sample and pending start are removed, and when the last tutorial ended by quitting (or a crash), the
// settings its sample touched are put back as Exit would have.
export async function sweepTutorial(): Promise<void> {
  if (!base) return
  await fsp.rm(pendingFile(), { force: true }).catch(() => undefined)
  await fsp.rm(sessionDir(), { recursive: true, force: true }).catch(() => undefined)
  let left: { lastAccessedFolder?: string | null; flatViews?: unknown } | null
  try {
    left = JSON.parse(await fsp.readFile(returnFile(), 'utf8')) as { lastAccessedFolder?: string | null; flatViews?: unknown }
  } catch {
    left = null
  }
  if (left) await restoreSettingsAfterTutorial(left.lastAccessedFolder ?? null, left.flatViews ? normalizeFlatViews(left.flatViews) : null).catch(() => undefined)
  await fsp.rm(returnFile(), { force: true }).catch(() => undefined)
}

// Start: remember where to come back to (nothing - the remembered library is untouched), then open the sample. `relaunch` is injected (the verify script
// counts it). Prompt 224 (spec Rev 302 TU-53): the app's own one no longer relaunches: it opens the pending start in the same process and window
// (tutorialIpc.ts openTutorialHere); the launch flow still consumes a pending start written before a quit.
export async function startTutorial(step: number, relaunch: () => Promise<void>, flow: string = DEFAULT_TUTORIAL_FLOW, allTours = false): Promise<void> {
  const settings = await readSettings()
  const keepFolder = active ? active.lastAccessedFolder : (settings.lastAccessedFolder ?? null)
  const keepFlat = active ? active.flatViews : normalizeFlatViews(settings.flatViews) // Prompt 226 (TU-65, P-4)
  await fsp.mkdir(tutorialBase(), { recursive: true })
  const chosen = tutorialFlowFor(flow)
  await fsp.writeFile(pendingFile(), JSON.stringify({ step: clampTutorialStep(step, chosen.steps.length), flow: chosen.id, allTours, lastAccessedFolder: keepFolder, ...(keepFlat ? { flatViews: keepFlat } : {}) } satisfies Pending), 'utf8')
  if (active) await endTutorialSession() // a restart from inside the tutorial: a fresh sample
  else if (isProjectOpen()) closeProject()
  await relaunch()
}

// Prompt 204 (TU-19): the finished card's `Next tour`: the running sample goes on with the next tour of the picker's order, from its first step (no relaunch: it is
// the same sample). Refused outside a tutorial or past the last tour.
// Prompt 217 (spec Rev 301 TU-41, TU-44): a link on the card, or a row of the tour picker opened from inside a tour, switches the running sample to that tour (at `step`,
// its first by default), with no relaunch; `allTours` set = a `Start all` run from there (unset = keep the run's own)
export function setActiveFlow(flowId: string, step = 0, allTours?: boolean): TutorialSession | null {
  if (!active) return null
  const flow = tutorialFlowFor(flowId)
  active = { ...active, flow: flow.id, step: clampTutorialStep(step, flow.steps.length), allTours: allTours ?? active.allTours }
  return activeTutorial()
}

// Exit (separate from the relaunch so the verify script drives it): the sample closes and is deleted, and the settings the sample touched are put back.
export async function endTutorialSession(): Promise<void> {
  const ending = active
  if (!ending) return
  if (endHook) await endHook().catch((error: unknown) => console.error('[BlotStudio] the tutorial review package did not close cleanly:', error))
  closeProject()
  active = null
  await fsp.rm(sessionDir(), { recursive: true, force: true }).catch(() => undefined)
  await restoreSettingsAfterTutorial(ending.lastAccessedFolder, ending.flatViews)
  await fsp.rm(returnFile(), { force: true }).catch(() => undefined)
}

// the settings a sample run touches by design: the Import strip's folder, the recent folders, and the sample's last image / figure
async function restoreSettingsAfterTutorial(lastAccessedFolder: string | null, flatViews: FlatViewSettings | null): Promise<void> {
  const settings = await readSettings()
  const dropSample = (byLibrary: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(byLibrary).filter(([library]) => !isInsideTutorialFolder(library)))
  await writeSettings({
    ...settings,
    lastOpenedImageId: dropSample(settings.lastOpenedImageId),
    lastOpenedFigureId: dropSample(settings.lastOpenedFigureId),
    recentFolders: settings.recentFolders.filter((f) => !isInsideTutorialFolder(f)),
    lastAccessedFolder: isInsideTutorialFolder(settings.lastAccessedFolder) ? lastAccessedFolder : settings.lastAccessedFolder,
    flatViews: flatViews ?? settings.flatViews // Prompt 226 (TU-65, P-4): the Spill switches as they were before the tutorial
  })
}

// ----- files opened from Windows while the tutorial runs -----
// Saved at each arrival (not only at Exit), so quitting the sample or a crash keeps them.
export function saveHeldFiles(files: readonly string[]): void {
  if (!base) return
  try {
    fs.mkdirSync(tutorialBase(), { recursive: true })
    fs.writeFileSync(heldFile(), JSON.stringify(files), 'utf8')
  } catch {
    // the files stay in this run's queue
  }
}
// At the next launch into a real library: the held files, once (the file is removed).
export function takeHeldFiles(): string[] {
  if (!base) return []
  try {
    const parsed = JSON.parse(fs.readFileSync(heldFile(), 'utf8')) as unknown
    fs.rmSync(heldFile(), { force: true })
    return Array.isArray(parsed) ? parsed.filter((f): f is string => typeof f === 'string' && path.isAbsolute(f) && fs.existsSync(f)) : []
  } catch {
    return []
  }
}
