// Prompt 175 (spec Rev 277 FA-2..FA-5) - opening files from Windows. Electron (the zip check runs the real importer on a SYNTHETIC library in a temp folder).
//   FA-2: the registered types = what the importer accepts; electron-builder.yml (`fileAssociations` = the DEFAULT handler) holds only the default types and
//         build/installer.nsh (OpenWithProgids, never the `.<ext>` default) only the Open-with types; `.inf` / `.g2i` nowhere; uninstall undoes every install write.
//   FA-3: the command line of a launch -> the files (switches dropped, relative paths resolved, only existing registered files, each once); the second instance's
//         hand-off; ONE queue; the lock is taken before start-up and a second launch quits after handing over.
//   FA-4: files arriving in a burst make ONE question (merged, each once); the question's words; the shell asks only with a library open, never in a package.
//   FA-5: a zip with no scanner images -> `This zip has no scanner images: <name>.zip`, and nothing of it is imported.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-open-from-windows.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { buildZip } from './helpers/zipBuilder'
import { APP_FILE_EXTENSIONS, DEFAULT_HANDLER_EXTENSIONS, isRegisteredExtension, NEVER_REGISTERED_EXTENSIONS, OPEN_WITH_ONLY_EXTENSIONS, OPEN_WITH_PROGID } from '../src/shared/fileAssociations'
import { importQuestionText, mergeOpenFiles, OPEN_FILES_IN_PACKAGE, OPEN_FILES_QUIET_MS } from '../src/shared/openFilesQuestion'
import { filesFromCommandLine, filesOfHandoff, OpenFileQueue } from '../src/main/openFiles/openFileQueue'
import { offeredInstrumentExtensions } from '../src/main/import/formatAcquisition'
import { INSTRUMENT_FORMATS } from '../src/main/import/formats/registry'
import { IMAGE_EXTENSION_LIST, SCAN_ARCHIVE_EXTENSIONS } from '../src/shared/fileNavTypes'
import { detectImageMimeType } from '../src/main/import/fileSignature'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { importFiles } from '../src/main/import/importPipeline'
import { analyseAcquisitionZip, noScannerImages } from '../src/main/import/zipImport'

const log: string[] = []
let failures = 0
function check(cond: unknown, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const read = (rel: string): string => fs.readFileSync(path.join(process.cwd(), rel), 'utf8')
const sorted = (xs: Iterable<string>): string => [...new Set(xs)].sort().join(' ')

async function run(): Promise<void> {
  // ---------------- FA-2: the lists
  log.push('FA-2 the registered types')
  const defaults = [...DEFAULT_HANDLER_EXTENSIONS] as string[]
  const openWith = [...OPEN_WITH_ONLY_EXTENSIONS] as string[]
  const never = [...NEVER_REGISTERED_EXTENSIONS] as string[]
  check(INSTRUMENT_FORMATS.every((f) => f.confidence !== 'SYNTHETIC-ONLY'), 'every registry format is REAL-FILE / CONFIRMED (always offered, never behind the experimental setting)')
  const accepted = [...offeredInstrumentExtensions(false), ...IMAGE_EXTENSION_LIST, 'svg', ...SCAN_ARCHIVE_EXTENSIONS]
  check(sorted([...defaults, ...openWith, ...never]) === sorted(accepted), `registered + never = what the importer accepts (${sorted(accepted)})`)
  check(sorted(offeredInstrumentExtensions(true)) === sorted(offeredInstrumentExtensions(false)), 'the experimental setting adds no extension')
  check(detectImageMimeType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"></svg>')) === 'image/svg+xml', '.svg is importable (rasterised on import), so it is in Open with')
  check(defaults.every((e) => !openWith.includes(e)) && never.every((e) => !defaults.includes(e) && !openWith.includes(e)), 'the three lists do not overlap')
  check(sorted(defaults) === sorted(['gel', '1sc', 'scn', 'mscn']), 'DEFAULT: .gel .1sc .scn .mscn (raw, not .img / .set)')
  for (const e of ['tif', 'tiff', 'png', 'svg', 'jpg', 'jpeg', 'img', 'set', 'zip']) check(openWith.includes(e) && !defaults.includes(e), `.${e}: Open with only, never the default`)
  check(never.includes('inf') && !isRegisteredExtension('inf') && !isRegisteredExtension('.INF'), '.inf is never registered')

  const yml = read('electron-builder.yml')
  const ymlExts = [...yml.matchAll(/^\s*- ext: ([a-z0-9]+)\s*$/gim)].map((m) => m[1].toLowerCase())
  const ymlNames = [...yml.matchAll(/^\s*name: (BlotStudio\.[a-z0-9]+)\s*$/gim)].map((m) => m[1])
  // Prompt 275 (SH-12): BlotStudio's own `.blotshare` / `.blotreview` are default-handler types too (not instrument files, so not in the importer's list)
  check(sorted(ymlExts) === sorted([...defaults, ...APP_FILE_EXTENSIONS]), `electron-builder.yml fileAssociations = exactly the default types and BlotStudio's own files (${sorted(ymlExts)})`)
  check(new Set(ymlNames).size === ymlExts.length, 'each default type has its own class name (uninstall restores each separately)')
  check(!/OpenWithProgids/.test(yml), 'no Open-with type goes through fileAssociations (its APP_ASSOCIATE would make it the default)')
  const tpl = read('node_modules/app-builder-lib/templates/nsis/include/FileAssociation.nsh')
  check(/!macro APP_ASSOCIATE EXT[\s\S]*?WriteRegStr SHELL_CONTEXT "Software\\Classes\\\.\$\{EXT\}" "" "\$\{FILECLASS\}"/.test(tpl), 'checked in electron-builder 25: fileAssociations writes the `.<ext>` default value (= default handler)')

  const nsh = read('build/installer.nsh')
  const installed = [...nsh.matchAll(/!insertmacro bsOpenWith "([a-z0-9]+)"/g)].map((m) => m[1])
  const removed = [...nsh.matchAll(/!insertmacro bsNotOpenWith "([a-z0-9]+)"/g)].map((m) => m[1])
  check(sorted(installed) === sorted(openWith) && installed.length === openWith.length, `installer.nsh adds OpenWithProgids for exactly the Open-with types (${sorted(installed)})`)
  check(sorted(removed) === sorted(installed), 'uninstall removes every one of them')
  check(/!macro customInstall[\s\S]*?!macroend/.test(nsh) && /!macro customUnInstall[\s\S]*?DeleteRegKey SHELL_CONTEXT "Software\\Classes\\BlotStudio\.OpenWith"[\s\S]*?!macroend/.test(nsh), 'the BlotStudio.OpenWith class is created on install and deleted on uninstall')
  check(nsh.includes(OPEN_WITH_PROGID) && /OpenWithProgids" "BlotStudio\.OpenWith" ""/.test(nsh), 'the class is listed as an OpenWithProgids value')
  const writes = [...nsh.matchAll(/WriteRegStr SHELL_CONTEXT "([^"]+)" "([^"]*)"/g)]
  check(writes.every(([, key, name]) => !(/^Software\\Classes\\\.(\$\{EXT\}|[a-z0-9]+)$/i.test(key) && name === '')), 'installer.nsh never writes a `.<ext>` default value (the current default program is untouched)')
  check(!/"inf"|"g2i"|\.inf\b|\.g2i\b/.test(nsh.replace(/^;.*$/gm, '')), 'installer.nsh never names .inf / .g2i')
  check(/'"\$appExe" "%1"'/.test(nsh), 'the open command passes the file as one quoted argument')
  const section = read('node_modules/app-builder-lib/templates/nsis/installSection.nsh')
  check(section.indexOf('StrCpy $appExe') < section.indexOf('!insertmacro customInstall'), 'checked in the NSIS template: $appExe is set before customInstall runs')

  // ---------------- FA-3: command line, hand-off, queue
  log.push('FA-3 the command line and the queue')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-175-argv-'))
  try {
    const mk = (name: string): string => {
      const p = path.join(dir, name)
      fs.writeFileSync(p, 'x')
      return p
    }
    const tif = mk('a.tif')
    const scn = mk('b.SCN')
    const txt = mk('c.txt')
    const inf = mk('d.inf')
    const isFile = (p: string): boolean => fs.existsSync(p) && fs.statSync(p).isFile()
    const packaged = filesFromCommandLine(['C:\\Program Files\\BlotStudio\\BlotStudio.exe', tif, scn], { workingDirectory: dir, skip: 1, isFile })
    check(packaged.join('|') === [tif, scn].join('|'), 'packaged: the files after the program')
    const dev = filesFromCommandLine(['electron.exe', 'C:\\app', '--inspect=0', tif], { workingDirectory: dir, skip: 2, isFile })
    check(dev.join('|') === tif, 'not packaged (`electron <app path>`): the app path and switches are skipped')
    const relative = filesFromCommandLine(['BlotStudio.exe', '--allow-file-access-from-files', '-x', 'a.tif', path.join(dir, 'missing.png'), txt, inf, tif.toUpperCase()], { workingDirectory: dir, skip: 1, isFile })
    check(relative.length === 1 && relative[0] === path.resolve(dir, 'a.tif'), `relative paths resolved; switches, missing files, unregistered types (.txt, .inf) and repeats dropped (${relative.join(', ')})`)
    check(filesFromCommandLine(['BlotStudio.exe', dir], { workingDirectory: dir, skip: 1, isFile }).length === 0, 'a folder is not a file')
    check(filesOfHandoff({ files: [tif, 'relative.png', 3] })?.join('|') === tif && filesOfHandoff(null) === null && filesOfHandoff({ nope: 1 }) === null, 'the hand-off keeps absolute paths only; a malformed one is none')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
  const q = new OpenFileQueue()
  check(q.push(['C:\\a.tif']) && q.push(['C:\\b.png', 'c:\\A.TIF']) && q.size === 2, 'the queue takes each file once')
  check(!q.push(['C:\\a.tif']), 'a repeat adds nothing (the renderer is not told again)')
  check(q.take().join('|') === 'C:\\a.tif|C:\\b.png' && q.size === 0 && q.take().length === 0, 'take() returns everything waiting and empties the queue')

  const index = read('src/main/index.ts')
  const lockAt = index.indexOf('app.requestSingleInstanceLock(handoff)')
  check(lockAt > 0 && lockAt < index.indexOf('app.whenReady()'), 'the single-instance lock is taken before start-up, with this launch\'s files as the hand-off')
  check(/if \(!isPrimaryInstance\) \{\s*app\.quit\(\)/.test(index) && /app\.whenReady\(\)\.then\(async \(\) => \{\s*if \(!isPrimaryInstance\) return/.test(index), 'a second launch quits without starting')
  check(/app\.on\('second-instance', \(_event, argv, workingDirectory, additionalData\) => \{\s*enqueueOpenedFiles\(filesOfHandoff\(additionalData\) \?\? filesFromCommandLine\(argv/.test(index) && /bringMainWindowForward\(\)/.test(index), 'a second launch\'s files join the queue and the window comes forward')
  check(/enqueueOpenedFiles\(launchFiles\)/.test(index), 'the first launch\'s own files join the same queue')
  const ipc = read('src/main/ipc/openFilesIpc.ts')
  check(/win\.isMinimized\(\)\) win\.restore\(\)/.test(ipc) && /win\.focus\(\)/.test(ipc), 'bringing forward restores a minimised window and focuses it')

  // ---------------- FA-4: one question
  log.push('FA-4 one question')
  let question: string[] = []
  for (const burst of [['C:\\s\\1.scn'], ['C:\\s\\2.scn'], ['C:\\s\\3.scn', 'C:\\S\\1.SCN']]) question = mergeOpenFiles(question, burst) // three launches of one Explorer selection
  check(question.length === 3, 'three launches in a burst = one question with three files')
  question = mergeOpenFiles(question, ['C:\\s\\4.tif'])
  check(question.length === 4 && question[3] === 'C:\\s\\4.tif', 'a file arriving while the question is open joins it')
  check(importQuestionText(5, 'Lab book') === 'Import 5 files into Lab book?' && importQuestionText(1, 'Lab book') === 'Import 1 file into Lab book?', 'the words: `Import N files into <library>?`')
  check(OPEN_FILES_QUIET_MS >= 200 && OPEN_FILES_QUIET_MS <= 1000, `it asks after a quiet ${OPEN_FILES_QUIET_MS} ms`)
  const hook = read('src/renderer/src/components/import/useOpenFromWindows.ts')
  check(/window\.clearTimeout\(timer\)\s*timer = window\.setTimeout\(/.test(hook) && /setFiles\(\(current\) => mergeOpenFiles\(current, taken\)\)/.test(hook), 'the shell waits for a quiet moment, then merges into the open question')
  check(/if \(isViewOnlyNow\(\)\) return showToast\(OPEN_FILES_IN_PACKAGE\)/.test(hook) && OPEN_FILES_IN_PACKAGE.startsWith('View only'), 'in a review package nothing is asked or imported')
  const appSrc = read('src/renderer/src/App.tsx')
  const shellAt = appSrc.indexOf('function MainAppShell(')
  check(shellAt > 0 && appSrc.indexOf('useOpenFromWindows()') > shellAt, 'only the shell of an OPEN library asks (with none, the files wait in main until the chooser has opened one)')
  check(/void handleImport\(files, getUploadTargetFolderId\(\)\)/.test(appSrc) && /setActiveTab\('uploadAndLabel'\)/.test(appSrc), '`Import` runs the ordinary import into the current Import folder')
  check((appSrc.match(/<OpenFilesQuestionModal/g) ?? []).length === 1, 'one question component')
  const modal = read('src/renderer/src/components/import/OpenFilesQuestionModal.tsx')
  check(/bs-modal-overlay/.test(modal) && !/window\.confirm|showMessageBox/.test(modal), 'the question is app-styled, not a native box')

  // ---------------- FA-5: zip refusal
  log.push('FA-5 a zip with no scanner images')
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-175-zip-'))
  try {
    const zip = path.join(work, 'notes.zip')
    fs.writeFileSync(zip, buildZip([{ name: 'readme.txt', data: Buffer.from('hello') }, { name: 'sub/a.csv', data: Buffer.from('1,2') }]))
    const pic = path.join(work, 'pic.png')
    await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: 1, g: 2, b: 3 } } }).png().toFile(pic)
    const db = openOrCreateProjectDatabase(fs.mkdtempSync(path.join(work, 'lib-')))
    try {
      check(noScannerImages('notes.zip') === 'This zip has no scanner images: notes.zip', 'the words, with the file name (user decision)')
      const a = await analyseAcquisitionZip(db, zip)
      check(a.kind === 'none' && a.message === 'This zip has no scanner images: notes.zip', 'the zip analysis says so')
      const before = (db.prepare('SELECT COUNT(*) AS n FROM images').get() as { n: number }).n
      const results = await importFiles(db, [zip, pic])
      const after = (db.prepare('SELECT COUNT(*) AS n FROM images').get() as { n: number }).n
      check(results[0].status === 'rejected' && results[0].status === 'rejected' && (results[0] as { reason: string }).reason === 'This zip has no scanner images: notes.zip', 'the importer refuses the zip with that message')
      check(results[1].status === 'ready', 'the other file of the same batch is unaffected')
      check(before === after, 'nothing is written while the files are analysed')
    } finally {
      db.close()
    }
  } finally {
    fs.rmSync(work, { recursive: true, force: true })
  }
}

void app.whenReady().then(async () => {
  try {
    await run()
  } catch (error) {
    failures++
    log.push(`  FAIL threw: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-open-from-windows: all checks passed' : `verify-open-from-windows: ${failures} FAILED`)
  app.exit(failures === 0 ? 0 : 1)
})
