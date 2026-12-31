// Prompt 166 (spec 10C RP-1, RP-4, RP-8) - Create review package IPC. The save dialog runs here; `create` accepts only a path this session's dialog returned.
// All copying, hashing and zipping run main-side, streamed and async (the renderer stays usable and polls `reviewPackage:progress` for its job toast).
import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { getProjectDb, getProjectRoot } from '../project/currentProject'
import { createReviewPackage, reviewPackageProgress } from '../reviewPackage/createPackage'
import { cleanLayout } from './passportIpc'
import { noteSentForWelcome } from './welcomeIpc'
import { readSettings } from '../settings/appSettings'
import { activeReviewCacheDir, activeReviewPackage, closeReviewPackage, isTutorialReviewPackage, openReviewPackageFile, openReviewPackagePath } from '../reviewPackage/reviewSession'
import { endTutorialSession } from '../tutorial/tutorialSession'
import { openRememberedLibrary } from '../library/libraryLaunch'
import { compareWithStandard, listStandardFigures } from '../reviewPackage/redrawCompare'
import { assertOutsideProtected } from '../viewOnly'
import { activeSampleRoot } from '../tutorial/tutorialSession'
import { safeFileName } from '../../shared/galleryFileNames'
import { REVIEW_PACKAGE_EXTENSION, type RedrawCompareOutcome, type RedrawCompareRequest, type RedrawStartOutcome, type ReviewPackageOutcome, type ReviewPackageRequest } from '../../shared/reviewPackageTypes'

const pickedTargets = new Set<string>()
let lastFolder: string | null = null

export function registerReviewPackageIpc(): void {
  ipcMain.handle('reviewPackage:pickSavePath', async (_event, defaultName: string): Promise<string | null> => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const name = `${safeFileName(String(defaultName || 'Review package'), 'Review package')}${REVIEW_PACKAGE_EXTENSION}`
    const options = {
      title: 'Create review package',
      // Prompt 200 (TU-13): during the tutorial the dialog opens in the sample library's folder
      defaultPath: path.join(activeSampleRoot() ?? lastFolder ?? app.getPath('documents'), name),
      filters: [{ name: 'BlotStudio review package', extensions: ['blotreview'] }]
    }
    const picked = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (picked.canceled || !picked.filePath) return null
    const target = picked.filePath.toLowerCase().endsWith(REVIEW_PACKAGE_EXTENSION) ? picked.filePath : `${picked.filePath}${REVIEW_PACKAGE_EXTENSION}`
    lastFolder = path.dirname(target)
    pickedTargets.add(target)
    return target
  })

  ipcMain.handle('reviewPackage:create', async (_event, request: ReviewPackageRequest): Promise<ReviewPackageOutcome> => {
    const filePath = String(request.filePath)
    if (!pickedTargets.has(filePath)) return { ok: false, reason: 'That file was not chosen' }
    try {
      const settings = await readSettings() // Prompt 169: the two Settings > Export choices, read at every package (live)
      const result = await createReviewPackage(getProjectDb(), getProjectRoot(), {
        filePath,
        albumId: typeof request.albumId === 'string' ? request.albumId : null,
        figures: (Array.isArray(request.figures) ? request.figures : []).map((f) => ({
          panelId: String(f.panelId),
          title: String(f.title),
          png: new Uint8Array(f.png),
          svg: String(f.svg),
          layout: cleanLayout(f.layout),
          failedCropCells: Number(f.failedCropCells) || 0,
          sourceChangedSinceLock: f.sourceChangedSinceLock === true
        })),
        appVersion: app.getVersion(),
        jobId: String(request.jobId),
        openReview: settings.reviewPackageOpenReview, // Prompt 237 (IR-6): off = no paths, no scanner user / comment / raw metadata
        everyChannel: settings.reviewPackageEveryChannel
      })
      await noteSentForWelcome() // Prompt 317 (WP-3): `Package sent` at the next start
      return { ok: true, result }
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) }
    }
  })

  ipcMain.handle('reviewPackage:progress', (_event, jobId: string) => reviewPackageProgress(String(jobId)))

  // Prompt 167 (RP-5): `Open review package` - the picker, then unpack + check + open view-only (the app relaunches when a library is open). null = cancelled.
  ipcMain.handle('reviewPackage:open', async (): Promise<{ ok: true } | { ok: false; reason: string } | null> => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const options = { title: 'Open review package', properties: ['openFile' as const], filters: [{ name: 'BlotStudio review package', extensions: ['blotreview'] }] }
    const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (picked.canceled || picked.filePaths.length === 0) return null
    return openReviewPackageFile(picked.filePaths[0])
  })
  // Prompt 196 (RP-27): a recent-list entry for a package (its `.blotreview` path); the same open path, no picker
  ipcMain.handle('reviewPackage:openPath', (_event, packagePath: string) => openReviewPackagePath(String(packagePath)))
  ipcMain.handle('reviewPackage:close', async (event) => {
    // Prompt 311 (spec Rev 338 TU-R1): the `Review a figure` tour's own package: closing it ends the tutorial and opens the user's library again in this window
    if (isTutorialReviewPackage()) {
      await endTutorialSession()
      await openRememberedLibrary()
      event.sender.reload()
      return
    }
    return closeReviewPackage()
  })

  // Prompt 236 (IR-2): `Re-draw and compare` - read only. The figures come from the package's own `standard/` (each passport names its figure and PNG); the renderer
  // draws each one again and main compares it with that PNG. Nothing is written into the package, its cache folder or its database.
  ipcMain.handle('reviewPackage:redrawStart', async (): Promise<RedrawStartOutcome> => {
    const session = activeReviewPackage()
    const cacheDir = activeReviewCacheDir()
    if (!session || !cacheDir) return { ok: false, reason: 'No review package is open.' }
    const figures = await listStandardFigures(cacheDir)
    return { ok: true, packageName: session.name, packageSha256: session.sha256, appVersion: app.getVersion(), figures: figures.map((f) => ({ panelId: f.panelId, name: f.name, hasPng: f.pngPath !== null })) }
  })
  ipcMain.handle('reviewPackage:redrawCompare', async (_event, request: RedrawCompareRequest): Promise<RedrawCompareOutcome> => {
    const cacheDir = activeReviewCacheDir()
    if (!cacheDir) return { ok: false, reason: 'No review package is open.' }
    const figure = (await listStandardFigures(cacheDir)).find((f) => f.panelId === String(request?.panelId))
    if (!figure) return { ok: false, reason: 'the package holds no PNG for this figure' }
    try {
      const outcome = await compareWithStandard(figure, new Uint8Array(request.png), cleanLayout(request.layout))
      if (!outcome.ok) return outcome
      const differencesDataUrl = outcome.differencesPng ? `data:image/png;base64,${Buffer.from(outcome.differencesPng).toString('base64')}` : null
      return { ok: true, result: outcome.result, differencesDataUrl }
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) }
    }
  })
  // `Save report`: a plain-text file the reviewer picks, never inside the package's cache folder (RP-6)
  ipcMain.handle('reviewPackage:saveRedrawReport', async (_event, text: string, defaultName: string): Promise<{ ok: true; filePath: string } | { ok: false; reason: string } | null> => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const options = {
      title: 'Save the re-draw report',
      defaultPath: path.join(lastFolder ?? app.getPath('documents'), `${safeFileName(String(defaultName || 'Re-draw and compare'), 'Re-draw and compare')}.txt`),
      filters: [{ name: 'Text', extensions: ['txt'] }]
    }
    const picked = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (picked.canceled || !picked.filePath) return null
    try {
      assertOutsideProtected(picked.filePath)
      await fsp.writeFile(picked.filePath, String(text), 'utf8')
      lastFolder = path.dirname(picked.filePath)
      return { ok: true, filePath: picked.filePath }
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) }
    }
  })
}
