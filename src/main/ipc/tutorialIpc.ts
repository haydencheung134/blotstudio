// Prompt 181 (spec Rev 277 TU-1 / TU-3) - the tutorial's calls: start (at a step; a fresh sample library) and exit (the user's library, which was never changed);
// Prompt 224 (TU-53): both in the same process and window, no relaunch. Refused in a review package: close the package first.
// Prompt 198 (TU-7, TU-10): `start` takes the tour's id as well; `progress` is the one read the card polls (counts on the sample, no writes).
// Prompt 200 (TU-13, TU-14): `ensure` makes a sample preparation a step needs (the sample figure's crop, the ladder picture's marks), through the repositories.
// Prompt 204 (TU-18, TU-19, TU-20): `planned` (the steps before a start point), `canonical` (the step's own result, after it is done) and `nextTour` (`Start all`'s
// next tour, in the same sample). Every write is refused unless a tutorial sample is open.
import { ipcMain } from 'electron'
import { openRememberedLibrary } from '../library/libraryLaunch'
import { holdQueuedFilesForTutorial } from './openFilesIpc'
import { activeReviewPackage, isTutorialReviewPackage } from '../reviewPackage/reviewSession'
import { openTutorialReviewSample } from '../tutorial/tutorialReview'
import { cleanLayout } from './passportIpc'
import type { ReviewFigureRender } from '../../shared/reviewPackageTypes'
import { activeSampleRoot, activeTutorial, consumePendingTutorial, endTutorialSession, isTutorialActive, setActiveFlow, startTutorial } from '../tutorial/tutorialSession'
import { readTutorialDbProgress } from '../tutorial/tutorialProgress'
import { ensureTutorialSample, type EnsureOutcome } from '../tutorial/sampleActions'
import { applyCanonicalStep, applyPlannedBefore, applyShowcase, type PlannedOutcome } from '../tutorial/tutorialPlan'
import { TUTORIAL_CANONICALS, TUTORIAL_FLOWS, TUTORIAL_IN_PACKAGE, nextTutorialFlow, tutorialFlowFor, type TutorialCanonical } from '../../shared/tutorialSteps'
import type { TutorialDbProgress, TutorialEnsureKind, TutorialSession } from '../../shared/libraryTypes'

const ENSURE_KINDS: readonly string[] = ['figureCrop', 'ladderMarks', 'drawnCrop', 'quantRegion', 'quantTwo', 'quantLanes', 'quantNumbers', 'sourceCrop', 'labelCrop', 'ladderCrop', 'ladderNoMarks', 'quantNone', 'ladderFigure', 'ladderFigureCell', 'reviewFigure']

// a step index inside the running tour (anything else is refused)
function stepIndex(value: unknown): number | null {
  const session = activeTutorial()
  if (!session || typeof value !== 'number' || !Number.isInteger(value)) return null
  return value >= 0 && value < tutorialFlowFor(session.flow).steps.length ? value : null
}

// Prompt 224 (spec Rev 302 TU-53): the tutorial opens IN THIS PROCESS and window (no relaunch; the window keeps its size, place and maximised state): startTutorial
// has closed the user's library and written the pending start; the sample is built and opened here, as the launch flow would have done. If the sample cannot be
// made, the user's own library opens again. The renderer then loads its page again (state/tutorialSwitch.ts), so nothing of the other library stays in its stores.
async function openTutorialHere(): Promise<void> {
  if (await consumePendingTutorial()) holdQueuedFilesForTutorial()
  else await openRememberedLibrary()
}

export function registerTutorialIpc(): void {
  ipcMain.handle('tutorial:start', async (_event, step: unknown, flow: unknown, allTours: unknown): Promise<{ ok: true } | { ok: false; reason: string }> => {
    if (activeReviewPackage() && !isTutorialReviewPackage()) return { ok: false, reason: TUTORIAL_IN_PACKAGE } // Prompt 311: the review tour's own package is the tutorial's
    await startTutorial(typeof step === 'number' ? step : 0, openTutorialHere, typeof flow === 'string' ? flow : undefined, allTours === true)
    return isTutorialActive() ? { ok: true } : { ok: false, reason: 'The sample library could not be made' }
  })
  ipcMain.handle('tutorial:progress', (): TutorialDbProgress | null => {
    const session = activeTutorial()
    return session ? readTutorialDbProgress(session, activeSampleRoot()) : null
  })
  ipcMain.handle('tutorial:ensure', (_event, kind: unknown): EnsureOutcome => {
    const session = activeTutorial()
    if (!session) return { ok: false, reason: 'No tutorial is running' }
    if (typeof kind !== 'string' || !ENSURE_KINDS.includes(kind)) return { ok: false, reason: 'Unknown sample preparation' }
    try {
      return ensureTutorialSample(kind as TutorialEnsureKind, session)
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) }
    }
  })
  ipcMain.handle('tutorial:planned', (_event, index: unknown): PlannedOutcome => {
    const session = activeTutorial()
    const at = stepIndex(index)
    if (!session || at === null) return { ok: false, reason: 'No tutorial step is running' }
    try {
      return applyPlannedBefore(session, tutorialFlowFor(session.flow).id, at)
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) }
    }
  })
  ipcMain.handle('tutorial:canonical', (_event, index: unknown): PlannedOutcome => {
    const session = activeTutorial()
    const at = stepIndex(index)
    if (!session || at === null) return { ok: false, reason: 'No tutorial step is running' }
    try {
      return applyCanonicalStep(session, tutorialFlowFor(session.flow).id, at)
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) }
    }
  })
  ipcMain.handle('tutorial:nextTour', (): { ok: true; session: TutorialSession } | { ok: false; reason: string } => {
    const session = activeTutorial()
    if (!session) return { ok: false, reason: 'No tutorial is running' }
    const next = nextTutorialFlow(tutorialFlowFor(session.flow).id)
    if (!next) return { ok: false, reason: 'There is no next tour' }
    const updated = setActiveFlow(next.id)
    return updated ? { ok: true, session: updated } : { ok: false, reason: 'No tutorial is running' }
  })
  // Prompt 217 (spec Rev 301 TU-41, TU-44): a tour link, or a row of the picker opened inside a tour: the same sample goes on with that tour (no relaunch)
  ipcMain.handle('tutorial:switchTour', (_event, flow: unknown, step: unknown, allTours: unknown): { ok: true; session: TutorialSession } | { ok: false; reason: string } => {
    if (!activeTutorial()) return { ok: false, reason: 'No tutorial is running' }
    if (typeof flow !== 'string' || !TUTORIAL_FLOWS.some((f) => f.id === flow)) return { ok: false, reason: 'Unknown tour' }
    const updated = setActiveFlow(flow, typeof step === 'number' ? step : 0, typeof allTours === 'boolean' ? allTours : false)
    return updated ? { ok: true, session: updated } : { ok: false, reason: 'No tutorial is running' }
  })
  // Prompt 217 (spec Rev 301 TU-47): a showcase checkpoint of the card-only step at `index` (refused for any other step)
  ipcMain.handle('tutorial:showcase', (_event, index: unknown, kind: unknown): PlannedOutcome => {
    const session = activeTutorial()
    const at = stepIndex(index)
    if (!session || at === null) return { ok: false, reason: 'No tutorial step is running' }
    if (typeof kind !== 'string' || !TUTORIAL_CANONICALS.includes(kind as TutorialCanonical)) return { ok: false, reason: 'Unknown planned state' }
    try {
      return applyShowcase(session, tutorialFlowFor(session.flow).id, at, kind as TutorialCanonical)
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) }
    }
  })
  // Prompt 311 (spec Rev 338 TU-R1): the review tour's sample package, from the renderer's drawing of the sample figure; opens view-only here (the page then reloads)
  ipcMain.handle('tutorial:openReviewSample', async (_event, figures: unknown): Promise<{ ok: true } | { ok: false; reason: string }> => {
    if (!Array.isArray(figures)) return { ok: false, reason: 'The sample figure was not drawn' }
    const clean = (figures as ReviewFigureRender[]).map((f) => ({
      panelId: String(f.panelId),
      title: String(f.title),
      png: new Uint8Array(f.png),
      svg: String(f.svg),
      layout: cleanLayout(f.layout),
      failedCropCells: Number(f.failedCropCells) || 0,
      sourceChangedSinceLock: f.sourceChangedSinceLock === true
    }))
    return openTutorialReviewSample(clean)
  })
  // Prompt 224 (TU-53): back to the user's library in the same process and window (lastOpenedLibraryPath was never changed); the renderer then loads its page again
  ipcMain.handle('tutorial:exit', async (): Promise<void> => {
    if (!isTutorialActive()) return
    await endTutorialSession()
    await openRememberedLibrary()
  })
}
