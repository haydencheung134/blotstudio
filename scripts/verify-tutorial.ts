// Prompt 181 (spec Rev 277 TU-1..TU-3) - the tutorial, on SYNTHETIC libraries in temporary folders (the app's userData is pointed at a temporary folder
// first, so no real settings, library or sample is touched):
//   - the sample library is made fresh, from code (no file is read for its pictures), under `<userData>/tutorial/`, outside the user's library;
//   - it opens at v31 with no upgrade backup or notice, at its first open and at a second one (reading c);
//   - Start writes a one-run pending file and closes the user's library; the launch flow opens the sample at the chosen step without touching the
//     remembered library or the recent libraries; a launch without a pending start sweeps a left-over sample;
//   - files opened from Windows during the tutorial are held (the renderer is given none), saved as they arrive, and queued again once, at home;
//   - Exit deletes the sample, puts back the settings the sample touched, and the next launch opens the user's library with its content unchanged;
//   - every step's control is marked in the renderer source, and nothing starts the tutorial by itself.
//   npx tsc -p tsconfig.scripts.json && npx electron out-scripts/scripts/verify-tutorial.js
import { app } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import sharp from 'sharp'
import { closeProject, getProjectDb, getProjectRoot, isProjectOpen } from '../src/main/project/currentProject'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { SCHEMA_VERSION } from '../src/main/db/schema'
import { UPGRADE_NOTICE_FILENAME } from '../src/main/library/upgradeNotice'
import { runLibraryLaunchFlow } from '../src/main/library/libraryLaunch'
import { fetchLibraryStatus } from '../src/main/library/libraryActions'
import { readSettings, writeSettings, writeSettingsPartial } from '../src/main/settings/appSettings'
import { createBlankPanel } from '../src/main/db/figurePanelRepository'
import { enqueueOpenedFiles, takeOpenedFiles } from '../src/main/ipc/openFilesIpc'
import {
  activeTutorial,
  consumePendingTutorial,
  endTutorialSession,
  isInsideTutorialFolder,
  isTutorialActive,
  sampleFilesDir,
  sampleRoot,
  setTutorialBase,
  startTutorial,
  tutorialBase
} from '../src/main/tutorial/tutorialSession'
import { buildSampleLibrary, SAMPLE_CONTENT_WIDTH, SAMPLE_HEIGHT, SAMPLE_IMPORTED, SAMPLE_MARGIN_X, SAMPLE_TO_IMPORT, SAMPLE_WIDTH, sampleBlotPixels, writeSampleBlot } from '../src/main/tutorial/sampleLibrary'
import { SETTINGS_PAGES } from '../src/shared/settingsPages'
import { clampTutorialStep, TUTORIAL_FLOWS, TUTORIAL_IMPORT_FILE, TUTORIAL_STEPS, TUTORIAL_TARGET_ATTRIBUTE, tutorialFlowFor } from '../src/shared/tutorialSteps'
import { readTutorialDbProgress } from '../src/main/tutorial/tutorialProgress'
import { SAMPLE_CROP_PROTEIN, SAMPLE_DUPLICATE_FILE, SAMPLE_FIGURE_TITLE, SAMPLE_FOLDER_IMAGE, SAMPLE_REFUSED_FILE, SAMPLE_SHAPES_FILE, TUTORIAL_LIBRARY_NAME } from '../src/shared/tutorialSample'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const ROOT = path.join(__dirname, '..', '..')
const read = (p: string): string => fs.readFileSync(path.join(ROOT, p), 'utf8')
const inside = (parent: string, child: string): boolean => {
  const rel = path.relative(path.resolve(parent), path.resolve(child))
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

// a library's logical content: every table's rows (in rowid order) and every file but the database's own
function dumpLibrary(root: string): string {
  const db = new Database(path.join(root, 'project.sqlite'), { readonly: true })
  const out: Record<string, unknown> = { user_version: db.pragma('user_version', { simple: true }) }
  const tables = db.prepare("SELECT name, sql FROM sqlite_master WHERE type IN ('table', 'index') AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string; sql: string | null }>
  out.schema = tables
  for (const t of tables) {
    if (!t.sql?.startsWith('CREATE TABLE')) continue
    out[t.name] = db.prepare(`SELECT * FROM "${t.name}"`).all()
  }
  db.close()
  const files: string[] = []
  const walk = (dir: string): void => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) walk(p)
      else if (!/^project\.sqlite(-wal|-shm)?$/.test(e.name)) files.push(`${path.relative(root, p)} ${fs.statSync(p).size}`)
    }
  }
  walk(root)
  out.files = files.sort()
  return JSON.stringify(out)
}
const settingsKey = async (): Promise<string> => {
  const s = await readSettings()
  return JSON.stringify({ last: s.lastOpenedLibraryPath, recent: s.recentLibraries })
}
const noBackups = (root: string): boolean => fs.readdirSync(root).every((f) => !f.endsWith('.bak') && f !== UPGRADE_NOTICE_FILENAME)

async function run(): Promise<void> {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-181-tutorial-'))
  const userData = path.join(work, 'userData')
  app.setPath('userData', userData) // settings, the review cache and the tutorial all live under this temporary folder
  setTutorialBase(path.join(userData, 'tutorial'))

  // ---------- pure ----------
  // Prompt 200 (TU-12, TU-13): The basics has five steps (Verify moved to Reviewing); the tours are in the picker's order. Prompt 211 (TU-33): a first card, `folder`: six steps
  check(TUTORIAL_STEPS.map((s) => s.id).join(',') === 'folder,import,crop,entry,label,figure,export', 'TU-2: the seven basics steps, in order (Prompt 211: folder first; Prompt 218: the entry name before the label)')
  check(TUTORIAL_FLOWS.map((f) => f.id).join(',') === 'basics,files,drawing,quantify,ladder,reviewing,review', 'TU-12 / TU-22: the tours in the picker order (basics, files, drawing, quantify, ladder, reviewing; Prompt 311: review)')
  check(clampTutorialStep(3) === 3 && clampTutorialStep(-1) === 0 && clampTutorialStep(99) === 6 && clampTutorialStep('x') === 0 && clampTutorialStep(2.7) === 2, 'a step number is kept in range')

  // ---------- the user's own library (a synthetic one made here; never a real library) ----------
  const userLib = path.join(work, 'My library')
  await buildSampleLibrary(userLib, path.join(work, 'user-files'))
  {
    const db = openOrCreateProjectDatabase(userLib)
    createBlankPanel(db, { parentId: null, title: 'My own figure', numLanes: 6, notes: '', tagNames: ['mine'] })
    db.close()
  }
  const userFolder = path.join(work, 'user-files')
  const heldFile = await writeSampleBlot(work, { fileName: 'held from Windows.png', seed: 5, bands: [{ at: 0.5, width: 0.03, strength: 1 }] })
  await writeSettings({
    ...(await readSettings()),
    lastOpenedLibraryPath: userLib,
    recentLibraries: [{ path: userLib, name: 'My library', lastOpenedAt: '2026-12-01T00:00:00.000Z' }],
    lastAccessedFolder: userFolder,
    recentFolders: [userFolder],
    lastOpenedImageId: { [userLib]: 'user-image' },
    lastOpenedFigureId: { [userLib]: 'user-figure' }
  })
  const settingsBefore = await settingsKey()
  const fullSettingsBefore = JSON.stringify(await readSettings())

  // the user's run
  await runLibraryLaunchFlow()
  check(isProjectOpen() && getProjectRoot() === userLib && !isTutorialActive(), 'the launch opens the remembered library (no tutorial pending)')

  // ---------- Start (at step 4, alone) ----------
  let relaunches = 0
  await startTutorial(3, async () => {
    relaunches++
  })
  check(relaunches === 1 && !isProjectOpen(), 'Start closes the user library and relaunches')
  const pending = JSON.parse(fs.readFileSync(path.join(tutorialBase(), 'open.json'), 'utf8')) as { step: number; lastAccessedFolder: string }
  check(pending.step === 3 && pending.lastAccessedFolder === userFolder, 'the pending start carries the step and the import folder to put back')
  const userBefore = dumpLibrary(userLib) // the user's library as the tutorial leaves it
  check((await settingsKey()) === settingsBefore, 'Start leaves the remembered library and the recent libraries as they were')

  // ---------- the relaunch: the sample opens ----------
  await runLibraryLaunchFlow()
  const session = activeTutorial()
  check(isTutorialActive() && session !== null && session.step === 3, 'the launch flow opens the tutorial at the chosen step (step 4 alone)')
  check(isProjectOpen() && getProjectRoot() === sampleRoot(), 'the open library is the sample')
  check(inside(userData, sampleRoot()) && !inside(userLib, sampleRoot()) && !inside(sampleRoot(), userLib), 'TU-1: the sample is in the app data folder, outside the user library')
  check(isInsideTutorialFolder(sampleRoot()) && !isInsideTutorialFolder(userLib), 'the tutorial-folder test tells them apart')
  check((await settingsKey()) === settingsBefore, 'opening the sample records nothing as the last-opened or a recent library')
  const status = await fetchLibraryStatus()
  check(status.currentName === TUTORIAL_LIBRARY_NAME && status.tutorial?.panelId === session?.panelId && status.reviewPackage === null, `the status names the sample and carries the session (${status.currentName})`)

  // the sample's content: what steps 2-6 need, made fresh
  {
    const db = getProjectDb()
    const images = db.prepare('SELECT id, original_filename FROM images ORDER BY original_filename').all() as Array<{ id: string; original_filename: string }>
    // Prompt 206 (TU-22): the three pictures up front come first; the folder's picture and the two channels of the set follow them
    // Prompt 216 (SL-4): four pictures up front (A, B, E and the Drawing tour's H), in the order of SAMPLE_IMPORTED (the tree sorts by name: A, B, E, G (folder), H, then the set)
    const wanted = [...SAMPLE_IMPORTED.slice(0, 3).map((s) => s.fileName), SAMPLE_FOLDER_IMAGE, SAMPLE_SHAPES_FILE]
    check(images.length === 7 && images.slice(0, 5).map((i) => i.original_filename).join('|') === wanted.join('|'), `four sample pictures imported, then the folder picture and the set (${images.map((i) => i.original_filename).join(', ')})`)
    const crop = db.prepare('SELECT image_id, protein_name FROM annotations WHERE id = ?').get(session?.cropId) as { image_id: string; protein_name: string } | undefined
    check(crop?.protein_name === SAMPLE_CROP_PROTEIN && crop.image_id === session?.imageIds[0], 'one labelled crop on the first blot (steps 3-4)')
    check((db.prepare('SELECT COUNT(*) AS n FROM annotations WHERE image_id = ?').get(session?.imageIds[1]) as { n: number }).n === 0, 'the second blot has no crop yet (step 2)')
    const panel = db.prepare('SELECT name AS title FROM filesystem_items WHERE id = ?').get(session?.panelId) as { title: string } | undefined
    check(panel?.title === SAMPLE_FIGURE_TITLE, 'an empty sample figure (steps 4-5)')
    check(db.pragma('user_version', { simple: true }) === SCHEMA_VERSION && SCHEMA_VERSION === 37, 'reading c: the sample is at v37 (Prompt 335; v36 Prompt 333; v35 Prompt 305; v34 Prompt 302; v33 Prompt 274; v32 Prompt 191)')
  }
  check(noBackups(sampleRoot()), 'reading c: no .pre-v27 / .pre-v31 backup and no upgrade notice at its first open')
  // Prompt 198 (TU-7, TU-9): the progress snapshot the card polls, on the fresh sample: the baseline each step's rule compares with
  {
    const snap = session ? readTutorialDbProgress(session, sampleRoot()) : null
    check(snap !== null && snap.importedNames.length === 7 && !snap.importedNames.includes(TUTORIAL_IMPORT_FILE), 'TU-7: the snapshot lists the imported pictures (Prompt 216: seven, the four pictures, the folder picture and the set channels), not the file the import step adds')
    check(snap?.packages === 0 && snap.savedFigures === 0 && snap.ladderMarks === 0 && snap.ladderCrops === 0, 'TU-13/14: no package, saved figure, ladder mark or ladder crop on the fresh sample')
    check(snap?.cropCount === 0 && snap.proteinName === '' && snap.filledCells === 0, 'TU-7: the snapshot has no crop on blot B, no name for the label step (Prompt 211: it names the crop of blot B), no filled cell')
    check(String(SAMPLE_CROP_PROTEIN) !== 'GAPDH', 'TU-9: the sample name is not GAPDH, so the label step has a change to see')
  }
  check(activeTutorial()?.flow === 'basics', 'TU-10: the session names the basics tour')
  check(tutorialFlowFor('reviewing').steps.length === 4 && tutorialFlowFor('ladder').steps.length === 5, 'TU-13/14: the reviewing tour has 4 steps, the ladder tour 5 (Prompt 212, TU-35: no idle first step; Prompt 220, TU-52: plus the figure step)')
  const files = fs.readdirSync(sampleFilesDir()).sort()
  check(files.join('|') === SAMPLE_TO_IMPORT.map((s) => s.fileName).concat(SAMPLE_REFUSED_FILE, SAMPLE_DUPLICATE_FILE).sort().join('|'), `the import step's files (${files.join(', ')})`) // Prompt 206: plus the refused file; Prompt 219 (TU-50): plus the copy of blot A (the possible-duplicate pill)
  // synthetic: the pictures ARE the generator's output, pixel for pixel
  for (const spec of SAMPLE_TO_IMPORT) {
    const file = path.join(sampleFilesDir(), spec.fileName)
    const meta = await sharp(file).metadata()
    const { data, info } = await sharp(file).toColourspace('b-w').raw().toBuffer({ resolveWithObject: true })
    const want = sampleBlotPixels(spec)
    check(Number(meta.channels) === 1 && info.width === SAMPLE_WIDTH && info.height === SAMPLE_HEIGHT && Buffer.compare(data, Buffer.from(want)) === 0, `${spec.fileName} is the generator's one-channel picture, pixel for pixel`)
  }
  check(new Set(SAMPLE_IMPORTED.concat(SAMPLE_TO_IMPORT).map((s) => sampleBlotPixels(s).join(','))).size === 6, 'the six sample pictures differ')
  // Prompt 209 (SL-1): the digests are the padded pictures' (the blot in the middle of a picture twice as wide and high); they were Prompt 199's before
  const golden: Record<string, string> = {
    'Sample blot A (actin).png': 'c239d27a5c25a3451269dac631e652e74275f1cf5a08a0a8fc133122c1207e6a',
    'Sample blot B (target).png': 'f66754cb49ff5b50aa1cb222fb82deb7d3725de1b5b2cc1ae779e2c6a6594fdd',
    'Sample blot C.png': '55865305107d6540a44ccc723d7e165c257d5f671739661204acec953507e261',
    'Sample blot D.png': '3761e608f7cbd2f4744ad652eb8f987a35a3dc4226002a5a39aa04185cc78693'
  }
  for (const spec of SAMPLE_IMPORTED.concat(SAMPLE_TO_IMPORT).filter((s) => s.fileName in golden)) {
    const digest = crypto.createHash('sha256').update(Buffer.from(sampleBlotPixels(spec))).digest('hex')
    check(digest === golden[spec.fileName], `${spec.fileName} is the Prompt 216 picture (tilted, smiling band rows; blot in the middle, wide margins)`)
  }
  // the ladder picture: lane 1 holds the seven ladder bands and lanes 2-8 the target band, with lane 1 empty of the target
  const ladder = SAMPLE_IMPORTED.find((s) => s.fileName === 'Sample blot E (ladder).png')
  const ladderPx = ladder ? sampleBlotPixels(ladder) : new Uint8Array()
  const column = (x: number): number[] => Array.from({ length: SAMPLE_HEIGHT }, (_, y) => ladderPx[y * SAMPLE_WIDTH + x])
  const dark = (values: number[]): number => values.filter((v) => v < 120).length
  check(ladder !== undefined && dark(column(Math.floor(SAMPLE_MARGIN_X + SAMPLE_CONTENT_WIDTH / 16))) >= 7 && dark(column(Math.floor(SAMPLE_MARGIN_X + SAMPLE_CONTENT_WIDTH / 16))) < 7 * 9, 'Prompt 200: the ladder picture lane 1 has seven sharp bands')

  // reading c, the second open (the relaunch at Exit would reopen nothing here, but a crash-and-restart could)
  closeProject()
  {
    const db = openOrCreateProjectDatabase(sampleRoot())
    check(db.pragma('user_version', { simple: true }) === SCHEMA_VERSION, 'reading c: still v33 at a second open')
    db.close()
  }
  check(noBackups(sampleRoot()), 'reading c: still no backup or notice after a second open')
  // back to the running tutorial state for the rest (the same library)
  const { openProjectAt } = await import('../src/main/project/currentProject')
  openProjectAt(sampleRoot())

  // ---------- files opened from Windows during the tutorial ----------
  enqueueOpenedFiles([heldFile])
  check(takeOpenedFiles().length === 0, 'reading d: during the tutorial the renderer is given no file (the sample never imports it)')
  const heldPath = path.join(tutorialBase(), 'held-files.json')
  check(fs.existsSync(heldPath) && (JSON.parse(fs.readFileSync(heldPath, 'utf8')) as string[]).includes(heldFile), 'reading d: a held file is saved as it arrives (a quit or crash keeps it)')

  // the sample run touches settings the way the app would (the import strip at the sample files, the last image / figure of the sample)
  await writeSettingsPartial({
    lastAccessedFolder: sampleFilesDir(),
    recentFolders: [sampleFilesDir(), userFolder],
    lastOpenedImageId: { [userLib]: 'user-image', [sampleRoot()]: 'sample-image' },
    lastOpenedFigureId: { [userLib]: 'user-figure', [sampleRoot()]: 'sample-figure' }
  })

  // ---------- Restart from inside the tutorial: a fresh sample ----------
  const firstCrop = session?.cropId
  await startTutorial(0, async () => undefined)
  check(!isTutorialActive() && !fs.existsSync(sampleRoot()), 'a restart from inside ends the session and deletes the sample')
  await runLibraryLaunchFlow()
  check(isTutorialActive() && activeTutorial()?.step === 0 && activeTutorial()?.cropId !== firstCrop, 'the restart opens a FRESH sample at step 1')

  // ---------- Exit ----------
  await endTutorialSession()
  check(!isTutorialActive() && !isProjectOpen(), 'Exit closes the sample')
  check(!fs.existsSync(path.join(tutorialBase(), 'session')), 'Exit deletes the sample library and its files')
  {
    const s = await readSettings()
    check(s.lastAccessedFolder === userFolder && JSON.stringify(s.recentFolders) === JSON.stringify([userFolder]), 'Exit puts back the import folder and the recent folders')
    check(!Object.keys(s.lastOpenedImageId).some((k) => isInsideTutorialFolder(k)) && !Object.keys(s.lastOpenedFigureId).some((k) => isInsideTutorialFolder(k)), 'Exit removes the sample\'s last image / figure entries')
    check(JSON.stringify(s) === fullSettingsBefore, 'settings.json is as it was before the tutorial')
  }
  check(fs.existsSync(heldPath), 'the held files wait for the next launch')

  // the relaunch home
  await runLibraryLaunchFlow()
  check(isProjectOpen() && getProjectRoot() === userLib && !isTutorialActive(), 'the next launch opens the user library')
  const handed = takeOpenedFiles()
  check(handed.length === 1 && handed[0] === heldFile && !fs.existsSync(heldPath), `reading d: the held file is queued again at home, once (${handed.length})`)
  check(takeOpenedFiles().length === 0, 'and only once')
  closeProject()
  check(dumpLibrary(userLib) === userBefore, 'TU-1: the user library is unchanged (every table, every file)')
  check(!fs.readdirSync(userLib).some((f) => f.endsWith('.bak') || f === UPGRADE_NOTICE_FILENAME), 'nothing was added beside the user library')

  // a second launch home does not queue the held file again
  await runLibraryLaunchFlow()
  check(takeOpenedFiles().length === 0, 'a later launch hands over nothing more')
  closeProject()

  // ---------- a left-over sample (a crash, or another library chosen in the chooser) is swept at the next launch ----------
  fs.mkdirSync(path.join(tutorialBase(), 'session', 'Sample library'), { recursive: true })
  fs.writeFileSync(path.join(tutorialBase(), 'session', 'Sample library', 'project.sqlite'), '')
  await runLibraryLaunchFlow()
  check(!fs.existsSync(path.join(tutorialBase(), 'session')) && getProjectRoot() === userLib, 'a launch without a pending start removes a left-over sample and opens the user library')
  closeProject()
  check(!(await consumePendingTutorial()), 'no pending start: nothing opens')

  // ---------- quitting (or a crash) instead of Exit: the next launch puts back what the sample run touched ----------
  {
    const leftSample = path.join(tutorialBase(), 'session', 'Sample library')
    const leftFiles = path.join(tutorialBase(), 'session', 'Sample files')
    fs.mkdirSync(leftFiles, { recursive: true })
    fs.writeFileSync(path.join(tutorialBase(), 'return.json'), JSON.stringify({ lastAccessedFolder: userFolder }), 'utf8')
    await writeSettingsPartial({
      lastAccessedFolder: leftFiles,
      recentFolders: [leftFiles, userFolder],
      lastOpenedImageId: { [userLib]: 'user-image', [leftSample]: 'sample-image' },
      lastOpenedFigureId: { [userLib]: 'user-figure', [leftSample]: 'sample-figure' }
    })
    await runLibraryLaunchFlow()
    check(getProjectRoot() === userLib && !fs.existsSync(path.join(tutorialBase(), 'session')) && !fs.existsSync(path.join(tutorialBase(), 'return.json')), 'after a quit in the tutorial, the next launch opens the user library and removes the sample')
    check(JSON.stringify(await readSettings()) === fullSettingsBefore, 'after a quit in the tutorial, settings.json is put back as Exit would')
    closeProject()
  }

  // ---------- source checks ----------
  const rendererFiles: string[] = []
  const walk = (dir: string): void => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) walk(p)
      else if (/\.tsx?$/.test(e.name)) rendererFiles.push(p)
    }
  }
  walk('src/renderer/src')
  const sources = new Map(rendererFiles.map((f) => [f, read(f)]))
  for (const step of TUTORIAL_STEPS) {
    const marked = [...sources].filter(([, text]) => text.includes(`${TUTORIAL_TARGET_ATTRIBUTE}="${step.target}"`)).map(([f]) => path.basename(f))
    check(marked.length >= 1 && !marked.includes('TutorialOverlay.tsx'), `TU-2: step ${step.id}'s control is marked (${marked.join(', ') || 'nowhere'})`)
  }
  const expected: Record<string, string> = {
    'import-strip': 'ImportStrip.tsx',
    'crop-tool': 'CropToolbar.tsx',
    'protein-name': 'CropCard.tsx',
    'crop-browser': 'CropBrowser.tsx',
    'export-figure': 'FigureGridCanvas.tsx',
    'verify-passport': 'ExportSettings.tsx' // Prompt 186 (GA-3): moved from the Gallery toolbar
  }
  for (const [target, file] of Object.entries(expected)) {
    const text = [...sources].find(([f]) => path.basename(f) === file)?.[1] ?? ''
    check(text.includes(`data-tutorial="${target}"`), `${target} sits on the real control in ${file}`)
  }
  const grid = sources.get(path.join('src/renderer/src/components/figures/FigureGridCanvas.tsx')) ?? ''
  check(/className="bs-figure-grid-export-wrap bs-figure-grid-finish-wrap"\s*data-tutorial="export-figure"/.test(grid) && (grid.match(/data-tutorial="export-figure"/g) ?? []).length === 1, 'the export mark is on the `Finish ▾` split button as a whole (both halves stay live in the spotlight), once')
  const gallery = sources.get(path.join('src/renderer/src/components/gallery/GalleryView.tsx')) ?? ''
  check(!gallery.includes('verify-passport') && !gallery.includes('Verify passport'), "GA-3: the Gallery no longer has `Verify passport` (the step's target moved to Settings)")
  const settingsSrc = sources.get(path.join('src/renderer/src/components/settings/ExportSettings.tsx')) ?? ''
  check(/data-tutorial="verify-passport" onClick=\{openVerifyPassport\}/.test(settingsSrc), "GA-3: the Settings `Verify passport` button is the step's target and opens the app-level window")
  // Prompt 200 (TU-13): the Check step is in the reviewing tour, and it saves a picture first when none was saved
  const verifyStep = tutorialFlowFor('reviewing').steps.find((s) => s.id === 'verify')
  check(verifyStep?.prepare === 'saveAndOpenSettings' && verifyStep.target === 'verify-passport' && verifyStep.allow.includes('verify-passport') && verifyStep.allow.includes('verify-dialog'), 'GA-3: the Verify step opens Settings at Export, points at the new button and lets the check window through')
  const overlayText = sources.get(path.join('src/renderer/src/components/tutorial/TutorialOverlay.tsx')) ?? ''
  check(/case 'openSettingsExport':\s*requestTutorialShell\(\{ kind: 'settings', open: true, page: 'save' \}\)/.test(overlayText) && /kind: 'settings', open: false/.test(overlayText), 'GA-3: the Verify step opens Settings, every other step closes it')
  const appSrc = sources.get(path.join('src/renderer/src/App.tsx')) ?? ''
  check(/<VerifyPassportHost \/>/.test(appSrc) && /request\.kind === 'settings'|kind === 'settings'/.test(appSrc), 'GA-3: the check window is mounted once at the top of the app and the shell opens / closes Settings for the tutorial')
  check(/data-tutorial="verify-dialog"/.test(sources.get(path.join('src/renderer/src/components/passport/VerifyPassportDialog.tsx')) ?? ''), 'GA-3: the check window carries the `verify-dialog` zone')
  // TU-3: opened from the title bar and Settings, never by itself
  const calls = [...sources].flatMap(([f, text]) => [...text.matchAll(/requestTutorialStart\(/g)].map(() => path.basename(f)))
  check([...new Set(calls.filter((f) => f !== 'tutorial.ts'))].sort().join(',') === 'App.tsx,TutorialSettings.tsx', `requestTutorialStart is called only by the title bar and the card's Choose another tour (both App) and Settings (${calls.join(', ')})`)
  const appText = sources.get(path.join('src/renderer/src/App.tsx')) ?? ''
  check(/const openTutorial = useCallback\(\(\) => \(tutorial \? revealTutorialCard\(\) : requestTutorialStart\(0\)\)/.test(appText) && appText.includes('onHelp={openTutorial}') && !appText.includes('onTutorial='), 'the title bar `?` (K-3: the one tutorial button) asks before starting')
  check(!/useEffect\([^)]*requestTutorialStart/.test(appText.replace(/\s+/g, ' ')), 'no effect starts the tutorial')
  const topBar = sources.get(path.join('src/renderer/src/components/TopBar.tsx')) ?? ''
  // K-3 (Prompt 282): the text `Tutorial` button is gone; `?` carries its title (the tours and tests find it by it)
  check(!/>\s*Tutorial\s*</.test(topBar) && /onClick=\{onHelp\}[^>]*title="A guided tour on a sample library of made-up blots"/.test(topBar), 'one tutorial button in the title bar: `?`, no `Tutorial` text button')
  const settingsText = sources.get(path.join('src/renderer/src/components/settings/TutorialSettings.tsx')) ?? ''
  const pageAt = (id: string): number => SETTINGS_PAGES.findIndex((p) => p.id === id)
  check(pageAt('tutorial') === pageAt('shortcuts') + 1 && pageAt('tutorial') < pageAt('prediction'), 'ST-3: the Tutorials page is right after Keyboard shortcuts, before Text prediction (UI-21)')
  check(settingsText.includes('requestTutorialStart(basics ? startAt : 0, flow.id)') && settingsText.includes('aria-label="Start at"') && settingsText.includes('TUTORIAL_FLOWS.map('), 'ST-7: Settings starts every tour, and The basics at any step')
  const overlay = sources.get(path.join('src/renderer/src/components/tutorial/TutorialOverlay.tsx')) ?? ''
  // Prompt 198 (TU-6): the card shows one step: `Step x of y`, `‹` `›` (no step list, no Skip), `Exit tutorial`
  check(overlay.includes('Exit tutorial') && overlay.includes('aria-label="Previous step"') && overlay.includes("'Next step'") && overlay.includes('`Step ${index + 1} of ${steps.length}`'), 'TU-6 (Prompt 217 TU-38: the counter is in the bottom row, `Done` on the finished card): the card shows `Step x of y` with the previous / next buttons and Exit tutorial')
  check(!overlay.includes('aria-label="Tutorial steps"') && !overlay.includes('>Skip<') && !overlay.includes('bs-tutorial-steps'), 'TU-6: no step list and no Skip')
  check(overlay.includes('Done ✓') && overlay.includes('TUTORIAL_DONE_HOLD_MS') && overlay.includes('useTutorialStepDone('), 'TU-7: the card shows `Done ✓` for the hold, and the step\'s rule drives it')
  // Prompt 187 (TU-4, TU-5): each step names the regions that stay live (its own control among them), each marked in the source; step 1 shows the supported types; the spotlight is wired in
  for (const step of TUTORIAL_STEPS) {
    check(step.allow.includes(step.target), `TU-5: step ${step.id} keeps its own control live`)
    for (const name of step.allow) check([...sources].some(([, text]) => text.includes(`${TUTORIAL_TARGET_ATTRIBUTE}="${name}"`)), `TU-5: step ${step.id}'s live region \`${name}\` is marked in the renderer`)
  }
  check(TUTORIAL_STEPS[1].supportedTypes === true && overlay.includes('supportedTypesLine(') && overlay.includes('startSpotlightBlocking'), 'TU-4 / TU-5: the import step (step 2 since Prompt 211) shows the supported types; the overlay runs the spotlight (their own checks are in verify-tutorial-targets since Prompt 262)')
  // synthetic only
  for (const f of ['src/main/tutorial/sampleLibrary.ts', 'src/main/tutorial/tutorialSession.ts']) {
    const text = read(f)
    check(!/Raw file examples|G2I project|readFileSync\(.*\.(png|tif|tiff|jpg)|createReadStream|\.\.\/\.\.\/resources|assets\//i.test(text), `${path.basename(f)} reads no picture from disk (no sample file is shipped)`)
  }
  check(!fs.existsSync(path.join(ROOT, 'resources', 'tutorial')), 'no tutorial picture folder is shipped')
  const ipc = read('src/main/ipc/tutorialIpc.ts')
  check(ipc.includes('if (activeReviewPackage() && !isTutorialReviewPackage()) return { ok: false, reason: TUTORIAL_IN_PACKAGE }'), 'Start is refused in a review package (Prompt 311: except the review tour\'s own sample package)')
  const launch = read('src/main/library/libraryLaunch.ts')
  check(launch.indexOf('consumePendingReviewPackage()') < launch.indexOf('consumePendingTutorial()') && launch.indexOf('consumePendingTutorial()') < launch.indexOf('const remembered = settings.lastOpenedLibraryPath'), 'launch order: a review package, then the tutorial, then the remembered library')

  fs.rmSync(work, { recursive: true, force: true })
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(async () => {
  try {
    await run()
    console.log(log.join('\n'))
    if (failures > 0) {
      console.log(`\n${failures} check(s) FAILED`)
      app.exit(1)
      return
    }
    console.log('\nverify-tutorial: all checks passed')
    app.exit(0)
  } catch (error) {
    console.log(log.join('\n'))
    console.error(error)
    app.exit(1)
  }
})
