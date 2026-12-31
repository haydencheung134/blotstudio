import { app, BrowserWindow, session, shell } from 'electron'
import { readSettings } from './settings/appSettings'
import { registerThemeIpc, themeWindowOptions } from './ipc/themeIpc'
import { join } from 'path'
import Database from 'better-sqlite3'
import sharp from 'sharp'
import { closeProject } from './project/currentProject'
import { setOpenNoteAppVersion } from './library/openNote'
import { startAutoRelease } from './library/autoRelease'
import { installWatchFolder } from './library/watchFolder'
import { flushAllUsage, setCacheLimitProvider } from './storage/cacheBudget'
import { runLibraryLaunchFlow } from './library/libraryLaunch'
import { registerLibraryIpc } from './ipc/libraryIpc'
import { registerFilesystemIpc } from './ipc/filesystemIpc'
import { registerHistoryIpc } from './ipc/historyIpc'
import { registerImportIpc } from './ipc/importIpc'
import { registerAcquisitionIpc } from './ipc/acquisitionIpc'
import { registerStorageIpc } from './ipc/storageIpc'
import { registerFileNavIpc } from './ipc/fileNavIpc'
import { registerImageSetIpc } from './ipc/imageSetIpc'
import { registerImagesIpc } from './ipc/imagesIpc'
import { registerSuggestionsIpc } from './ipc/suggestionsIpc'
import { registerAntibodyIpc } from './ipc/antibodyIpc'
import { registerAiAssistantsIpc } from './ipc/aiAssistantsIpc'
import { registerAiSuggestionsIpc } from './ipc/aiSuggestionsIpc'
import { registerLibrarySearchIpc } from './ipc/librarySearchIpc'
import { registerEditTransferIpc } from './ipc/editTransferIpc'
import { registerReplaceImageIpc } from './ipc/replaceImageIpc'
import { registerRestoreIpc } from './ipc/restoreIpc'
import { registerAnnotationsIpc } from './ipc/annotationsIpc'
import { registerMwMarksIpc } from './ipc/mwMarksIpc'
import { registerQuantificationIpc } from './ipc/quantificationIpc'
import { registerFigurePanelsIpc } from './ipc/figurePanelsIpc'
import { registerExportIpc } from './ipc/exportIpc'
import { registerGalleryIpc } from './ipc/galleryIpc'
import { registerPassportIpc } from './ipc/passportIpc'
import { registerVerifierPageIpc } from './ipc/verifierPageIpc'
import { registerSigningIpc } from './ipc/signingIpc'
import { registerOpenBlotIpc } from './ipc/openBlotIpc'
import { registerReviewPackageIpc } from './ipc/reviewPackageIpc'
import { registerShareIpc } from './ipc/shareIpc'
import { registerWelcomeIpc } from './ipc/welcomeIpc'
import { registerTutorialIpc } from './ipc/tutorialIpc'
import { setTutorialBase } from './tutorial/tutorialSession'
import { installViewOnlyGate } from './ipc/viewOnlyGate'
import { registerShapeIconsIpc } from './ipc/shapeIconsIpc'
import { setDecodeWorkerPath } from './import/decodedCache'
import fs from 'node:fs'
import { libraryIndexAtOpen, libraryIndexAtQuit, libraryIndexPending, markLibraryIndexDirty, setLibraryIndexSource } from './storage/libraryIndex'
import { getProjectDb as currentDb, getProjectRoot as currentRoot, isProjectPaused, onLibraryIndexEdit } from './project/currentProject'
import { bringMainWindowForward, enqueueOpenedFiles, registerOpenFilesIpc } from './ipc/openFilesIpc'
import { filesFromCommandLine, filesOfHandoff, linksOfHandoff, type OpenFilesHandoff } from './openFiles/openFileQueue'
import { showLinksFromCommandLine } from './protocol/showLink'
import { enqueueShowLinks, registerShowLinkIpc, registerShowLinkProtocol } from './ipc/showLinkIpc'
// §8.2.5.3: electron-vite bundles the worker as its own file and gives its path (see electron-vite's `?modulePath`).
import decodeWorkerPath from './import/decodeWorker?modulePath'
// Wave 296 P304 (LG): the window icon for dev and unpacked runs; Vite copies the file into out/main (the installed exe takes its icon from build/icon.ico)
import windowIconPath from '../../build/icon.png?asset'

// §0.3 resolves settings.json under app.getPath('userData'), which is keyed off the app name.
// Set it explicitly so the path is 'BlotStudio' in both dev and packaged builds, matching the
// spec's table exactly (%APPDATA%\BlotStudio\... / ~/Library/Application Support/BlotStudio/...).
app.setName('BlotStudio')
// Prompt 339 (spec Rev 354 SF-1): no network use nobody asked for. The app makes no web request of its own, so Chromium needs no proxy (without this it looks up `wpad` on the
// local network at start), and the spellchecker is off in every session (without this a language Windows has no dictionary for, e.g. `--lang=vi`, downloads one from Google).
// Links still open in the user's browser and the AI connection is stdin / stdout: neither goes through Chromium's network.
app.commandLine.appendSwitch('no-proxy-server')
// An empty language list is what stops a download that was already on its way when the session appeared; switching off alone did not always.
const noSpellChecker = (target: Electron.Session): void => {
  target.setSpellCheckerEnabled(false)
  target.setSpellCheckerLanguages([])
}
app.on('session-created', noSpellChecker)
setDecodeWorkerPath(decodeWorkerPath)

// FA-3 (Prompt 175): ONE running BlotStudio. A second launch (Open with, a double-click in Explorer) hands its files to the running app and quits; the first
// launch's own files join the same queue. `skip`: the program's own arguments (`electron <app path>` when not packaged).
const isFileOnDisk = (p: string): boolean => {
  try {
    return fs.statSync(p).isFile()
  } catch {
    return false
  }
}
const commandLineSkip = process.defaultApp ? 2 : 1
const launchFiles = filesFromCommandLine(process.argv, { workingDirectory: process.cwd(), skip: commandLineSkip, isFile: isFileOnDisk })
// Prompt 307 (FP-3): a `blotstudio://show` link (from the Library index) comes the same way: on this launch's command line, or handed over by a second launch
const launchLinks = showLinksFromCommandLine(process.argv.slice(commandLineSkip))
const handoff: OpenFilesHandoff = { files: launchFiles, links: launchLinks }
const isPrimaryInstance = app.requestSingleInstanceLock(handoff)
if (!isPrimaryInstance) {
  app.quit()
} else {
  enqueueOpenedFiles(launchFiles)
  enqueueShowLinks(launchLinks)
  app.on('second-instance', (_event, argv, workingDirectory, additionalData) => {
    enqueueOpenedFiles(filesOfHandoff(additionalData) ?? filesFromCommandLine(argv, { workingDirectory, skip: commandLineSkip, isFile: isFileOnDisk }))
    enqueueShowLinks(linksOfHandoff(additionalData) ?? showLinksFromCommandLine(argv.slice(commandLineSkip)))
    bringMainWindowForward()
  })
  app.on('open-url', (event, url) => {
    event.preventDefault()
    enqueueShowLinks([url])
  })
}

function verifyNativeModules(): void {
  // Sanity check that better-sqlite3 and sharp load their native (Electron-ABI) bindings correctly.
  const db = new Database(':memory:')
  db.pragma('journal_mode = WAL')
  db.close()
  console.log(`[BlotStudio] better-sqlite3 OK, sharp OK (libvips ${sharp.versions.vips})`)
}

async function createWindow(): Promise<void> {
  // TH-2: the window opens in the saved theme's background (and native light / dark), so there is no white flash before the page paints
  const themeOptions = await themeWindowOptions(readSettings)
  const mainWindow = new BrowserWindow({
    ...themeOptions,
    width: 1280,
    height: 800,
    show: false,
    icon: windowIconPath,
    // Prompt 195 (KB-1): the menu bar is never shown (Alt used to reveal Electron's default one). The default menu stays so its accelerators
    // (reload, devtools, zoom, copy / paste) keep working; setMenuBarVisibility(false) hides the bar itself.
    autoHideMenuBar: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      spellcheck: false // SF-1
    }
  })

  mainWindow.setMenuBarVisibility(false)

  mainWindow.once('ready-to-show', () => {
    mainWindow.show()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  // A failed navigation or renderer crash previously left an entirely white BrowserWindow with
  // no useful trace in the main-process terminal. Keep the normal UI path unchanged, but surface
  // the real failure to the terminal so a relaunch problem is diagnosable instead of silent.
  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (isMainFrame) console.error(`[BlotStudio] renderer failed to load ${validatedURL}: ${errorCode} ${errorDescription}`)
  })
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error(`[BlotStudio] renderer process gone: ${details.reason} (exit ${details.exitCode})`)
  })
  mainWindow.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    if (level >= 2) console.error(`[BlotStudio] renderer console (${sourceId}:${line}): ${message}`)
  })

  const load = process.env['ELECTRON_RENDERER_URL']
    ? mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
    : mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  void load.catch((error) => console.error('[BlotStudio] renderer navigation failed:', error))
}

app.whenReady().then(async () => {
  if (!isPrimaryInstance) return // FA-3: this launch only handed its files over
  noSpellChecker(session.defaultSession) // SF-1: the default session can exist before `session-created` is heard
  // SC-4: the cache budget reads its limit from the app settings (Automatic by default). NO eviction pass runs at start-up: only a cache write that pushes the total over the limit, and `Clear caches`.
  setCacheLimitProvider(async () => (await readSettings()).cacheLimitGb)
  verifyNativeModules()
  // §0.5 — replaces the old unconditional openDefaultProject(): reads settings.json, one-time-
  // adopts the legacy dev-project folder as the first recent library if this is the very first
  // launch of this feature, then opens whichever library settings.lastOpenedLibraryPath points at
  // IF it's currently reachable. Deliberately awaited before anything else touches getProjectDb()/
  // getProjectRoot() (every *Ipc.ts handler below is safe to REGISTER either way — they only call
  // those lazily, per-request — but the renderer's own first library:getStatus fetch, right after
  // createWindow() below, must see the final, settled answer, not a still-in-flight one).
  setOpenNoteAppVersion(app.getVersion()) // Prompt 257 (OC-1): the open-note names the app version
  setTutorialBase(join(app.getPath('userData'), 'tutorial')) // Prompt 181: the sample library lives here, never in the user's library
  // Prompt 272 (LI-1): the Library index follows the open library's committed writes
  setLibraryIndexSource(() => {
    try {
      return { db: currentDb(), root: currentRoot(), paused: isProjectPaused() }
    } catch {
      return null
    }
  })
  onLibraryIndexEdit(markLibraryIndexDirty, libraryIndexAtOpen)
  installWatchFolder() // Prompt 286 (K-19): before the launch flow opens the library (files that arrived while closed are imported at the open)
  await runLibraryLaunchFlow()
  installViewOnlyGate() // Prompt 167: before any handler is registered
  registerLibraryIpc()
  registerFilesystemIpc()
  registerHistoryIpc()
  registerImportIpc()
  registerAcquisitionIpc()
  registerStorageIpc()
  registerThemeIpc()
  registerFileNavIpc()
  registerImageSetIpc()
  registerImagesIpc()
  registerSuggestionsIpc()
  registerAntibodyIpc()
  registerAiAssistantsIpc()
  registerAiSuggestionsIpc() // Prompt 266 (SG-3, SG-4)
  registerLibrarySearchIpc()
  registerEditTransferIpc()
  registerReplaceImageIpc()
  registerRestoreIpc()
  registerAnnotationsIpc()
  registerMwMarksIpc()
  registerQuantificationIpc()
  registerFigurePanelsIpc()
  registerGalleryIpc()
  registerExportIpc()
  registerPassportIpc()
  registerVerifierPageIpc() // Prompt 243 (IR-11)
  registerSigningIpc() // Wave 296 OB-S (Prompt 298)
  registerOpenBlotIpc() // Wave 296 OB-D (Prompt 300)
  registerReviewPackageIpc()
  registerShareIpc() // Prompt 273 (SH-1..SH-3, SH-10)
  registerWelcomeIpc() // Prompt 317 (HM-2, WP-3)
  registerShapeIconsIpc()
  registerOpenFilesIpc()
  registerTutorialIpc()
  registerShowLinkProtocol() // Prompt 307 (FP-3): packaged builds only
  await createWindow()
  registerShowLinkIpc() // FP-3: links waiting since the launch are followed now (the launch flow has opened the library)
  startAutoRelease() // Prompt 258 (OC-4): the idle clock, sleep and the minimised window

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

// §0.5 — releases the SQLite file handle promptly on quit (not relying solely on OS-level
// process-exit cleanup), so a cloud-sync client is never left waiting on a lock that outlives the
// visible window closing, and any in-flight rollback journal is properly finalized before the
// folder might get synced/copied. A no-op if no library is currently open (e.g. quitting straight
// from the Library Chooser screen).
// Prompt 257 (OC-1): closeProject also releases this computer's open-note (fingerprint written, then the note removed).
// Prompt 272 (LI-1): a Library index write still pending is done first (at most 5 s), while the database is open
let libraryIndexDoneAtQuit = false
app.on('before-quit', (event) => {
  if (!libraryIndexDoneAtQuit && libraryIndexPending()) {
    libraryIndexDoneAtQuit = true
    event.preventDefault()
    void Promise.race([libraryIndexAtQuit(), new Promise((resolve) => setTimeout(resolve, 5000))]).finally(() => app.quit())
    return
  }
  closeProject()
  void flushAllUsage() // SC-4: the cache `last used` times are written once more on quit
})
