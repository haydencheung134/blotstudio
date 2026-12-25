// Prompt 311 (spec Rev 338 TU-R1) - the `Review a figure` tour's sample review package. The tour starts in the ordinary tutorial sample library; the renderer draws
// the sample figure (two panels, tutorialPlan.ts planReviewFigure) and hands the drawing here. Main packs it with the app's own Create review package (into the
// tutorial's session folder, never the user's library), unpacks it with the app's own open path, closes the sample library and opens the package VIEW-ONLY in
// this process. The tutorial stays active, so its card goes on; Exit (or the package's `Close package`) ends both and the user's own library opens again.
import { app } from 'electron'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { closeProject, getProjectDb, getProjectRoot, isProjectOpen } from '../project/currentProject'
import { createReviewPackage } from '../reviewPackage/createPackage'
import { unpackReviewPackage } from '../reviewPackage/openPackage'
import { activeReviewPackage, endReviewSession, isTutorialReviewPackage, startTutorialReviewPackage } from '../reviewPackage/reviewSession'
import { activeSampleRoot, activeTutorial, setTutorialEndHook, tutorialReviewDir } from './tutorialSession'
import { TUTORIAL_REVIEW_PACKAGE_NAME, tutorialFlowOpensPackage } from '../../shared/tutorialSteps'
import { REVIEW_PACKAGE_EXTENSION, type ReviewFigureRender } from '../../shared/reviewPackageTypes'
import type { ExportLayoutRecord } from '../../shared/passport/passportTypes'

// the tutorial's end closes the tour's package first (view-only off, its unpacked copy removed)
setTutorialEndHook(async () => {
  if (isTutorialReviewPackage()) await endReviewSession()
})

export type ReviewSampleOutcome = { ok: true } | { ok: false; reason: string }

export async function openTutorialReviewSample(figures: ReadonlyArray<Omit<ReviewFigureRender, 'png' | 'layout'> & { png: Uint8Array; layout: ExportLayoutRecord | null }>, appVersion: string = app.getVersion()): Promise<ReviewSampleOutcome> {
  const session = activeTutorial()
  if (!session || !tutorialFlowOpensPackage(session.flow)) return { ok: false, reason: 'The review tour is not running' }
  if (isTutorialReviewPackage()) return { ok: true } // already open (a second call from a slow page)
  if (activeReviewPackage()) return { ok: false, reason: 'Another review package is open' }
  const sample = activeSampleRoot()
  if (!isProjectOpen() || !sample || path.resolve(getProjectRoot()) !== path.resolve(sample)) return { ok: false, reason: 'The tutorial sample library is not open' }
  if (figures.length === 0) return { ok: false, reason: 'The sample figure was not drawn' }
  const dir = tutorialReviewDir()
  await fsp.rm(dir, { recursive: true, force: true })
  await fsp.mkdir(dir, { recursive: true })
  const file = path.join(dir, `${TUTORIAL_REVIEW_PACKAGE_NAME}${REVIEW_PACKAGE_EXTENSION}`)
  try {
    await createReviewPackage(getProjectDb(), sample, { filePath: file, albumId: null, figures: [...figures], appVersion })
    const unpacked = await unpackReviewPackage(file, path.join(dir, 'open'))
    closeProject()
    startTutorialReviewPackage(unpacked)
    return { ok: true }
  } catch (error) {
    return { ok: false, reason: `The sample review package could not be made: ${error instanceof Error ? error.message : String(error)}` }
  }
}
