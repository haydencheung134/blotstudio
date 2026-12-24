import fs from 'node:fs'
import path from 'node:path'
import { projectDbPath } from '../db/connection'
import { defaultDevProjectRoot } from '../project/devProjectPath'
import { openProjectAt } from '../project/currentProject'
import { checkLibraryFolder } from './libraryOpenCheck'
import { holdForSplit, watchSplitCopies } from './splitCopies'
import { holdForOpenNote, takeOpenNote } from './openNote'
import { holdForSyncWait } from './autoRelease'
import { readSettings, writeSettings } from '../settings/appSettings'
import { consumePendingReviewPackage } from '../reviewPackage/reviewSession'
import { consumePendingTutorial, sweepTutorial, takeHeldFiles } from '../tutorial/tutorialSession'
import { enqueueOpenedFiles, holdQueuedFilesForTutorial, openLaunchReviewPackage } from '../ipc/openFilesIpc'

// §0.5's launch-flow pseudocode, verbatim:
//   if recentLibraries is missing/empty: one-time-adopt defaultDevProjectRoot() if it already has
//     a project.sqlite (preserves this session's own real dev/test data rather than orphaning it)
//   if lastOpenedLibraryPath is set AND that folder exists AND its project.sqlite exists:
//     openOrCreateProjectDatabase(...) (via openProjectAt) and proceed straight into the app
//   else: leave nothing open — App.tsx's own library:getStatus fetch shows the Library Chooser
//     screen instead (isOpen:false), never a crash or a silently empty-looking app.
// defaultDevProjectRoot() is not touched again after the one-time adoption above — every future
// launch decision reads lastOpenedLibraryPath exclusively (§0.5's own explicit requirement).
export async function runLibraryLaunchFlow(): Promise<void> {
  let settings = await readSettings()

  // Prompt 196 (RP-27): a review package on the recent list is not a library, so it does not stop the one-time adoption (and is kept)
  if (!settings.recentLibraries || settings.recentLibraries.every((entry) => entry.kind === 'reviewPackage')) {
    const devRoot = defaultDevProjectRoot()
    if (fs.existsSync(projectDbPath(devRoot))) {
      const name = path.basename(devRoot)
      const now = new Date().toISOString()
      settings = {
        ...settings,
        lastOpenedLibraryPath: devRoot,
        recentLibraries: [{ path: devRoot, name, lastOpenedAt: now }, ...(settings.recentLibraries ?? [])]
      }
      await writeSettings(settings)
    }
  }

  // Prompt 167 (RP-5): a review package chosen in the previous run opens now, once, view-only (the remembered library is untouched and opens next time)
  if (await consumePendingReviewPackage()) {
    await sweepTutorial()
    return
  }
  // Prompt 181 (TU-1): a tutorial chosen in the previous run starts now, on a fresh sample library (the remembered library is untouched and opens after it)
  if (await consumePendingTutorial()) {
    holdQueuedFilesForTutorial()
    return
  }
  // Prompt 275 (SH-12): a `.blotreview` double-clicked to start BlotStudio opens now, view only (the remembered library opens next time)
  if (await openLaunchReviewPackage()) {
    await sweepTutorial()
    return
  }
  await openRememberedLibrary()
}

// The tail of the launch flow, also run in the same process when the tutorial ends (Prompt 224, TU-53: Exit returns to the user's library without a relaunch): files
// opened from Windows during a tutorial are queued for the user's own library, and the remembered library opens when it can be opened safely.
export async function openRememberedLibrary(): Promise<void> {
  const settings = await readSettings()
  // Prompt 181: files opened from Windows during a tutorial are asked about now, in the user's own library
  enqueueOpenedFiles(takeHeldFiles())

  const remembered = settings.lastOpenedLibraryPath
  // UI-9 (Prompt 170): a remembered library that cannot be opened safely (locked, unreadable, made by a newer BlotStudio) is left closed; the chooser
  // shows and says why when it is picked
  if (remembered && fs.existsSync(remembered) && fs.existsSync(projectDbPath(remembered)) && checkLibraryFolder(remembered) === null) {
    // Prompt 245 (SD-2): a sync conflict copy beside project.sqlite: nothing opens yet; the renderer shows the split dialog (library:getStatus `split`)
    if (await holdForSplit(remembered)) return
    // Prompt 257 (OC-2): another computer's fresh open-note: nothing opens yet; the renderer shows the warning (library:getStatus `openElsewhere`)
    if (holdForOpenNote(remembered)) return
    // Prompt 258 (OC-7): another computer saved a newer version that is not here yet: nothing opens yet; `Waiting for OneDrive…` shows (library:getStatus `syncWait`)
    if (holdForSyncWait(remembered)) return
    try {
      openProjectAt(remembered)
      watchSplitCopies(remembered) // SD-6
      takeOpenNote(remembered) // OC-1
    } catch {
      // left closed: the chooser shows
    }
  }
  // else: intentionally leave no project open here — the remembered library's folder may just be
  // temporarily unmounted (network/removable drive, not-yet-synced cloud folder), a real expected
  // case for the hand-off workflow this feature exists for, not only a first-run edge case.
}
