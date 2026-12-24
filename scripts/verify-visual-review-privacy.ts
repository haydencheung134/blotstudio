// Prompt 237 (spec Rev 310 IR-6, IR-7) - in the REAL built app (a development run) on a synthetic library and packages in a temp folder, at 1280 x 800 and a
// non-maximised 1100 x 750:
//   - Settings > Save: the one review-package privacy line `Include names, comments and file paths (open review)` replaces `strip folder paths`; it is OFF by
//     default; ticking / unticking writes `reviewPackageOpenReview` to settings.json; the section's text is 12 px or larger, 4.5:1, nothing cut off;
//   - a crafted package (a trigger added; manifest re-hashed) on the recent list: clicking it shows `This review package could not be opened safely: ...`
//     in the Library window; the open library stays open (no relaunch, no view-only state) and the renderer logs no error.
// Pictures (qa-shots/237/ or BS237_SHOTS): the Settings line at both sizes, the refusal message. Needs `npm run build` first.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-visual-review-privacy.js
import { app } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import yauzl from 'yauzl'
import { ZipFile } from 'yazl'
import Database from 'better-sqlite3'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, drawnTextProblems, launchRealApp, prepareRealApp, type RealApp, showSettingsPage } from './helpers/realApp'
import { UNSAFE_PACKAGE_MESSAGE } from '../src/main/reviewPackage/packageDbCheck'
import type { ReviewManifest } from '../src/shared/reviewPackageTypes'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string, detail = ''): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${!cond && detail ? `: ${detail}` : ''}`)
  if (!cond) failures++
}

const LINE = 'Include names, comments and file paths (open review)'
const PICTURES = process.env['BS237_SHOTS'] ?? path.resolve('qa-shots/237')
const SIZES: Array<[number, number]> = [[1280, 800], [1100, 750]]
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-237-visual-'))
const ud = path.join(root, 'ud-normal')
prepareRealApp(ud)

const readJson = (file: string): Record<string, unknown> => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>
  } catch {
    return {}
  }
}
const fileSha = (p: string): string => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')

function unzipTo(zipPath: string, dest: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const names: string[] = []
    yauzl.open(zipPath, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(err)
      zip.on('entry', (entry: yauzl.Entry) => {
        if (/\/$/.test(entry.fileName)) return zip.readEntry()
        names.push(entry.fileName)
        const out = path.join(dest, ...entry.fileName.split('/'))
        fs.mkdirSync(path.dirname(out), { recursive: true })
        zip.openReadStream(entry, (e2, stream) => {
          if (e2 || !stream) return reject(e2)
          stream.pipe(fs.createWriteStream(out)).on('close', () => zip.readEntry())
        })
      })
      zip.on('end', () => resolve(names))
      zip.on('error', reject)
      zip.readEntry()
    })
  })
}

// the fixture's package with a trigger added to its database; the manifest re-hashed so only the database check can catch it
async function craftPackage(good: string, out: string): Promise<void> {
  const dir = path.join(root, 'craft')
  const names = await unzipTo(good, dir)
  const dbFile = path.join(dir, 'library', 'project.sqlite')
  const d = new Database(dbFile)
  d.exec('CREATE TRIGGER bs_evil AFTER UPDATE ON filesystem_items BEGIN DELETE FROM images; END')
  d.pragma('journal_mode = DELETE')
  d.close()
  const mp = path.join(dir, 'manifest.json')
  const m = JSON.parse(fs.readFileSync(mp, 'utf8')) as ReviewManifest
  const f = m.files.find((x) => x.path === 'library/project.sqlite')!
  f.sha256 = fileSha(dbFile)
  f.sizeBytes = fs.statSync(dbFile).size
  fs.writeFileSync(mp, JSON.stringify(m, null, 2))
  await new Promise<void>((resolve, reject) => {
    const zip = new ZipFile()
    for (const n of names) zip.addFile(path.join(dir, ...n.split('/')), n)
    zip.end()
    const w = fs.createWriteStream(out)
    w.on('close', () => resolve())
    w.on('error', reject)
    zip.outputStream.pipe(w)
  })
}

async function openSettings(a: RealApp): Promise<void> {
  await a.clickEl(`(b) => b.getAttribute('aria-label') === 'Settings'`, 'button')
  check(await a.waitFor(`document.querySelector('.bs-settings-modal') !== null`, 8000), 'Settings opens')
  await showSettingsPage(a, 'Save')
  await a.js(`document.getElementById('bs-settings-export')?.scrollIntoView({ block: 'start' })`)
  await a.sleep(400)
}

const lineBox = (a: RealApp): Promise<{ checked: boolean; text: string } | null> =>
  a.js(`(() => { const l = [...document.querySelectorAll('#bs-settings-export label')].find((x) => x.innerText.trim() === ${JSON.stringify(LINE)}); return l ? { checked: l.querySelector('input').checked, text: l.innerText.trim() } : null })()`)

async function storedOpenReview(a: RealApp, want: boolean): Promise<boolean> {
  for (let i = 0; i < 30; i++) {
    if (readJson(path.join(ud, 'settings.json'))['reviewPackageOpenReview'] === want) return true
    await a.sleep(100)
  }
  return false
}

async function setSize(a: RealApp, size: [number, number]): Promise<void> {
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(size[0], size[1])
  check((await a.js<number>('window.innerWidth')) === size[0] && (await a.js<number>('window.innerHeight')) === size[1] && !a.win.isMaximized(), `window is ${size[0]} x ${size[1]}, not maximised`)
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  fs.mkdirSync(PICTURES, { recursive: true })
  const fixture = await buildFixture(root)
  const crafted = path.join(root, 'pkg', 'Crafted paper.blotreview')
  await craftPackage(fixture.packagePath, crafted)
  const craftedSha = fileSha(crafted)
  const seeded = readJson(path.join(ud, 'settings.json')) as { recentLibraries: Array<Record<string, unknown>> }
  seeded.recentLibraries.push({ path: crafted, name: 'Crafted paper', lastOpenedAt: '2026-12-13T09:00:00.000Z', kind: 'reviewPackage' })
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify(seeded))
  const a = await launchRealApp(root)
  const rendererErrors: string[] = []
  a.win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 3) rendererErrors.push(message)
  })
  await a.size(1280, 800)

  // ---------------- 1. Settings > Save: the privacy line
  log.push('1. Settings line')
  await openSettings(a)
  const text = await a.js<string>(`document.getElementById('bs-settings-export')?.innerText ?? ''`)
  const box = await lineBox(a)
  check(box !== null && box.text === LINE, `the line reads "${LINE}"`, box?.text ?? 'absent')
  check(box !== null && !box.checked, 'it is OFF by default')
  check(!text.includes('strip folder paths'), 'the old `strip folder paths` switch is gone')
  check(text.includes('leaves out the folders of each file name, the scanner user name, scan comments and raw instrument metadata'), 'the note says what a package leaves out')
  for (const size of SIZES) {
    await setSize(a, size)
    await a.js(`document.getElementById('bs-settings-export')?.scrollIntoView({ block: 'start' })`)
    await a.sleep(300)
    const problems = (await drawnTextProblems(a, '#bs-settings-export')).filter((p) => !p.includes('is not inside the window'))
    check(problems.length === 0, `${size[0]} x ${size[1]}: the section's text is 12 px or larger, 4.5:1, nothing cut off`, problems.slice(0, 3).join(' | '))
    const inside = await a.js<boolean>(`(() => { const l = [...document.querySelectorAll('#bs-settings-export label')].find((x) => x.innerText.trim() === ${JSON.stringify(LINE)}); const r = l.getBoundingClientRect(); const m = document.querySelector('.bs-settings-modal').getBoundingClientRect(); return r.width > 0 && r.left >= m.left && r.right <= m.right && m.left >= 0 && m.right <= window.innerWidth && m.bottom <= window.innerHeight })()`)
    check(inside, `${size[0]} x ${size[1]}: the line is inside the Settings window, inside the app window`)
    const m = await a.js<{ x: number; y: number; width: number; height: number }>(`(() => { const b = document.querySelector('.bs-settings-modal').getBoundingClientRect(); return { x: Math.max(0, Math.floor(b.left)), y: Math.max(0, Math.floor(b.top)), width: Math.ceil(b.width), height: Math.ceil(b.height) } })()`)
    await a.shot(path.join(PICTURES, `settings-privacy-line-${size[0]}x${size[1]}.png`), m)
  }
  await setSize(a, SIZES[0])
  await a.clickEl(`(l) => l.innerText.trim() === ${JSON.stringify(LINE)}`, '#bs-settings-export label')
  check(await storedOpenReview(a, true), 'ticking it writes reviewPackageOpenReview: true')
  await a.clickEl(`(l) => l.innerText.trim() === ${JSON.stringify(LINE)}`, '#bs-settings-export label')
  check(await storedOpenReview(a, false), 'unticking it writes reviewPackageOpenReview: false')
  await a.clickEl(`(b) => b.textContent.trim() === 'Close'`, 'button')
  await a.waitFor(`document.querySelector('.bs-settings-modal') === null`, 4000)

  // ---------------- 2. a crafted package is refused with the plain sentence
  log.push('2. refusal')
  const libraryBefore = await a.libraryPath()
  await a.clickEl(`b => b.getAttribute('data-tutorial') === 'library-switch'`, 'button')
  check(await a.waitFor(`document.querySelector('.bs-library-chooser-row')`, 8000), 'the Library window lists the recent entries')
  const clicked = await a.clickEl(`(r) => (r.querySelector('.bs-library-chooser-row-name') || {}).textContent === 'Crafted paper'`, '.bs-library-chooser-row')
  check(clicked, 'the crafted package entry is clicked')
  const shown = await a.waitFor(`(document.querySelector('.bs-library-chooser-error') || {}).textContent === ${JSON.stringify(UNSAFE_PACKAGE_MESSAGE)}`, 15000)
  check(shown, 'the Library window shows the refusal sentence', await a.js<string>(`(document.querySelector('.bs-library-chooser-error') || {}).textContent || ''`))
  const status = await a.js<{ currentPath: string | null; reviewPackage: unknown }>('window.api.library.getStatus()')
  check(status.currentPath === libraryBefore && status.reviewPackage === null, `the library stays open, no review session (${status.currentPath})`)
  check(!(await a.js<boolean>(`document.querySelector('.bs-review-pill') !== null`)), 'no view-only pill appears')
  check(fileSha(crafted) === craftedSha, 'the crafted package file is unchanged')
  const cacheBase = path.join(ud, 'review-packages')
  check(!fs.existsSync(cacheBase) || fs.readdirSync(cacheBase).length === 0, 'no cache copy is left')
  for (const size of SIZES) {
    await setSize(a, size)
    const problems = (await drawnTextProblems(a, '.bs-library-chooser-error')).filter((p) => !p.includes('is not inside the window'))
    check(problems.length === 0, `${size[0]} x ${size[1]}: the refusal text is 12 px or larger, 4.5:1, nothing cut off`, problems.slice(0, 3).join(' | '))
    await a.shot(path.join(PICTURES, `refusal-${size[0]}x${size[1]}.png`))
  }
  check(rendererErrors.length === 0, 'the renderer logged no error', rendererErrors.slice(0, 3).join(' | '))
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-review-privacy: all checks passed' : `verify-visual-review-privacy: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
