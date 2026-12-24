// Prompt 272 (spec Rev 326 LI-1, RN-3) - `<library>/Library index.html`, against a real temp library (no window):
//   1. the page lists the folder tree with the real names (folders, images, an image set, a figure), says the BlotStudio line first, has no script and no
//      network address, and every href / src is relative and exists on disk (originals, thumbnails, the figure's PDF / PNG in Figures/, its passport folder);
//   2. thumbnails are 160 px JPEGs in `Library index files/`; one of an image no longer listed is removed;
//   3. nothing is written while paused, in a review package (view only) or while another computer holds the library;
//   (Prompt 307, FP-3) each passport link and the originals / Figures / passports mentions have an `Open in File Explorer` blotstudio://show link that resolves inside the library;
//   4. the timing: written after a change, then at most once per interval (test-only BS_LIBRARY_INDEX_MIN_MS), and flushed at release.
//   npm run verify -- --lane 272 --only library-index --timeout 300
import { app } from 'electron'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import type Database from 'better-sqlite3'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { createBlankPanel } from '../src/main/db/figurePanelRepository'
import { createFolder, renameItem } from '../src/main/db/filesystemRepository'
import { setViewOnly } from '../src/main/viewOnly'
import { OPEN_NOTE_FORMAT, openNoteFileName } from '../src/shared/libraryOpenNote'
import { FIGURE_ID_FILE, FIGURES_DIR } from '../src/main/storage/figuresFolder'
import { libraryKey } from '../src/main/aiFigurePictures/pictureFiles'
import { parseShowLink, resolveShowLink } from '../src/main/protocol/showLink'
import { OPEN_IN_FILE_EXPLORER, SHOW_LINK_NOTE } from '../src/shared/showLink'
import { flushLibraryIndex, LIBRARY_INDEX_FILE, LIBRARY_INDEX_FILES_DIR, LIBRARY_INDEX_FIRST_LINE, markLibraryIndexDirty, resetLibraryIndexSchedule, setLibraryIndexSource, writeLibraryIndex } from '../src/main/storage/libraryIndex'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

async function png(file: string, colour: { r: number; g: number; b: number }, width = 320, height = 200): Promise<void> {
  writeFileSync(file, await sharp({ create: { width, height, channels: 3, background: colour } }).png().toBuffer())
}

async function importInto(db: Database.Database, root: string, file: string, parentId: string | null): Promise<string> {
  const result = await commitImport(db, root, [{ path: file, fileSizeBytes: statSync(file).size, hash: await sha256Stream(file), mimeType: 'image/png' }], parentId)
  assert(result.importedCount === 1, `imported ${path.basename(file)}`)
  return result.imageIds[0]
}

const linksOf = (html: string): string[] => [...html.matchAll(/\s(?:href|src)="([^"]+)"/g)].map((m) => m[1])

async function run(): Promise<void> {
  const prefix = process.env.BS_TEMP_PREFIX ?? 'bs'
  const base = mkdtempSync(path.join(tmpdir(), `${prefix}-272-index-`))
  const root = path.join(base, 'My # library')
  const files = path.join(base, 'src')
  mkdirSync(files, { recursive: true })
  let db: Database.Database | null = null
  try {
    db = openOrCreateProjectDatabase(root)
    const d = db
    const folder = createFolder(d, null).id
    renameItem(d, folder, 'Western blots 2026')
    const sub = createFolder(d, folder).id
    renameItem(d, sub, 'HEK & HeLa')
    const a = path.join(files, 'GAPDH exposure 30s.png')
    const b = path.join(files, 'Actin 100% #2.png')
    await png(a, { r: 200, g: 50, b: 50 })
    await png(b, { r: 40, g: 160, b: 90 })
    const idA = await importInto(d, root, a, folder)
    const idB = await importInto(d, root, b, sub)
    const figure = createBlankPanel(d, { parentId: folder, title: 'Figure 1 <draft>', numLanes: 3, notes: '', tagNames: [] }).id
    // the figure's Figures folder as FF-1 writes it (files made by hand here; verify-figures-folder writes real ones)
    const figDir = path.join(root, FIGURES_DIR, 'Western blots 2026', 'Figure 1 _draft_')
    mkdirSync(figDir, { recursive: true })
    writeFileSync(path.join(figDir, FIGURE_ID_FILE), figure)
    writeFileSync(path.join(figDir, 'Figure 1 _draft_.pdf'), '%PDF-1.4')
    writeFileSync(path.join(figDir, 'Figure 1 _draft_.png'), 'png')
    // its passport folder (passport.json names the figure)
    const passport = path.join(root, 'passports', 'Figure 1 _draft_')
    mkdirSync(passport, { recursive: true })
    writeFileSync(path.join(passport, 'passport.json'), JSON.stringify({ figure: { id: figure } }))

    // ---------------------------------------------------------------- 1. the page
    const first = await writeLibraryIndex(d, root)
    assert(first.written && first.images === 2 && first.figures === 1 && first.thumbnails === 2, `written: ${JSON.stringify(first)}`)
    const html = readFileSync(path.join(root, LIBRARY_INDEX_FILE), 'utf8')
    const lines = html.split('\n')
    if (process.env['BS_PRINT_INDEX']) console.log(html) // the report's example section
    assert(lines[1].includes(LIBRARY_INDEX_FIRST_LINE) && html.includes(`<p class="note">${LIBRARY_INDEX_FIRST_LINE}</p>`), 'the first lines say it is made by BlotStudio and rewritten automatically')
    for (const name of ['Western blots 2026', 'HEK &amp; HeLa', 'GAPDH exposure 30s.png', 'Actin 100% #2.png', 'Figure 1 &lt;draft&gt;']) assert(html.includes(name), `the page shows "${name}"`)
    assert(html.indexOf('Western blots 2026') < html.indexOf('HEK &amp; HeLa') && html.indexOf('HEK &amp; HeLa') < html.indexOf('Actin 100% #2.png'), 'the folder tree is nested in order')
    assert(!/<script/i.test(html) && !/https?:\/\//i.test(html.replace(/<!--[\s\S]*?-->/g, '')), 'no script and no network address')
    // Prompt 307 (FP-3): the `Open in File Explorer` links are blotstudio://show links (followed by the installed app); every other link stays relative
    const all = linksOf(html)
    const explorer = all.filter((l) => l.startsWith('blotstudio://'))
    const links = all.filter((l) => !l.startsWith('blotstudio://'))
    assert(links.length >= 7, `links found (${links.length})`)
    const libraryId = libraryKey(root)
    const explorerTargets = explorer.map((l) => {
      const parsed = parseShowLink(l.replace(/&amp;/g, '&'))
      assert(parsed.ok, `an Open in File Explorer link parses: ${l} (${parsed.ok ? '' : parsed.why})`)
      assert(parsed.request.libraryId === libraryId, `it names this library: ${l}`)
      const target = resolveShowLink(parsed.request, { knownLibraries: [root], keyOf: libraryKey, realpath: (p) => realpathSync.native(p), kindOf: (p) => (statSync(p).isDirectory() ? 'folder' : 'file') })
      assert(target.ok && target.kind === 'folder', `it resolves to a folder inside the library: ${l}`)
      return parsed.request.segments.join('/')
    })
    for (const rel of ['assets/originals', FIGURES_DIR, 'passports', 'passports/Figure 1 _draft_']) assert(explorerTargets.includes(rel), `an Open in File Explorer link for ${rel} (${explorerTargets.join(', ')})`)
    assert((html.match(new RegExp(`>${OPEN_IN_FILE_EXPLORER}</a>`, 'g')) ?? []).length === explorer.length, 'each of them reads Open in File Explorer')
    assert(html.includes(`<p class="note">${SHOW_LINK_NOTE}</p>`), 'the note line says where the links work')
    for (const href of links) {
      assert(!href.startsWith('/') && !/^[a-z]+:/i.test(href) && !href.includes('\\'), `relative link: ${href}`)
      const target = path.join(root, ...decodeURIComponent(href.replace(/\/$/, '')).split('/'))
      assert(existsSync(target), `the link exists on disk: ${href}`)
    }
    assert(links.some((l) => l.startsWith('assets/originals/') && decodeURIComponent(l).includes('GAPDH exposure 30s -- ')), 'a link to the readable stored original')
    assert(links.some((l) => decodeURIComponent(l) === `${FIGURES_DIR}/Western blots 2026/Figure 1 _draft_/Figure 1 _draft_.pdf`) && links.some((l) => l.endsWith('.png') && l.startsWith(FIGURES_DIR)), "links to the figure's PDF and PNG")
    assert(links.some((l) => decodeURIComponent(l) === 'passports/Figure 1 _draft_/'), "a link to the figure's passport folder")
    // ---------------------------------------------------------------- 2. thumbnails
    const thumbs = links.filter((l) => l.startsWith(encodeURIComponent(LIBRARY_INDEX_FILES_DIR)))
    assert(thumbs.length === 2, `one thumbnail per image (${thumbs.length})`)
    for (const t of thumbs) {
      const meta = await sharp(path.join(root, LIBRARY_INDEX_FILES_DIR, decodeURIComponent(t.split('/')[1]))).metadata()
      assert(meta.format === 'jpeg' && Math.max(meta.width ?? 0, meta.height ?? 0) === 160, `a 160 px JPEG (${meta.format} ${meta.width}x${meta.height})`)
    }
    d.prepare('UPDATE filesystem_items SET is_archived = 1 WHERE id = ?').run(idB)
    const second = await writeLibraryIndex(d, root)
    assert(second.written && second.images === 1 && !readFileSync(path.join(root, LIBRARY_INDEX_FILE), 'utf8').includes('Actin 100%'), 'an image in the Recycle Bin is not listed')
    assert(!existsSync(path.join(root, LIBRARY_INDEX_FILES_DIR, decodeURIComponent(thumbs.find((t) => !t.includes(idA))!.split('/')[1]))), 'its thumbnail is removed')
    d.prepare('UPDATE filesystem_items SET is_archived = 0 WHERE id = ?').run(idB)

    // ---------------------------------------------------------------- 3. never while paused, view only or held by another computer
    rmSync(path.join(root, LIBRARY_INDEX_FILE))
    const paused = await writeLibraryIndex(d, root, { paused: true })
    assert(!paused.written && !existsSync(path.join(root, LIBRARY_INDEX_FILE)), `nothing written while paused (${paused.reason})`)
    setViewOnly(true)
    const pkg = await writeLibraryIndex(d, root)
    setViewOnly(false)
    assert(!pkg.written && !existsSync(path.join(root, LIBRARY_INDEX_FILE)), `nothing written in a review package (${pkg.reason})`)
    const note = path.join(root, openNoteFileName('OTHER-PC'))
    const now = new Date().toISOString()
    writeFileSync(note, JSON.stringify({ format: OPEN_NOTE_FORMAT, computer: 'OTHER-PC', openedAt: now, appVersion: '0.3.4', heartbeatAt: now, saves: 0, lastSaveAt: null, fingerprint: null }))
    const held = await writeLibraryIndex(d, root)
    assert(!held.written && !existsSync(path.join(root, LIBRARY_INDEX_FILE)) && /another computer/.test(held.reason ?? ''), `nothing written while another computer holds the library (${held.reason})`)
    rmSync(note)

    // ---------------------------------------------------------------- 4. timing: after a change, then at most once per interval; flushed at release
    process.env['BS_LIBRARY_INDEX'] = 'on'
    process.env['BS_LIBRARY_INDEX_DELAY_MS'] = '50'
    process.env['BS_LIBRARY_INDEX_MIN_MS'] = '1500'
    resetLibraryIndexSchedule()
    setLibraryIndexSource(() => ({ db: d, root, paused: false }))
    markLibraryIndexDirty()
    for (let i = 0; i < 40 && !existsSync(path.join(root, LIBRARY_INDEX_FILE)); i++) await wait(50)
    assert(existsSync(path.join(root, LIBRARY_INDEX_FILE)), 'written shortly after a change')
    await wait(200)
    const firstAt = statSync(path.join(root, LIBRARY_INDEX_FILE)).mtimeMs
    markLibraryIndexDirty()
    await wait(500)
    assert(statSync(path.join(root, LIBRARY_INDEX_FILE)).mtimeMs === firstAt, 'not rewritten again within the interval')
    for (let i = 0; i < 60 && statSync(path.join(root, LIBRARY_INDEX_FILE)).mtimeMs === firstAt; i++) await wait(50)
    assert(statSync(path.join(root, LIBRARY_INDEX_FILE)).mtimeMs > firstAt, 'rewritten once the interval has passed')
    const beforeFlush = statSync(path.join(root, LIBRARY_INDEX_FILE)).mtimeMs
    markLibraryIndexDirty()
    await flushLibraryIndex()
    assert(statSync(path.join(root, LIBRARY_INDEX_FILE)).mtimeMs > beforeFlush, 'a pending change is written at release (flush), without waiting for the interval')
    resetLibraryIndexSchedule()
    setLibraryIndexSource(() => null)
  } finally {
    try {
      db?.close()
    } catch {
      // closed
    }
    rmSync(base, { recursive: true, force: true })
  }
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(run).then(
  () => {
    console.log('verify-library-index: all checks passed')
    app.quit()
  },
  (error) => {
    console.error(error)
    app.exit(1)
  }
)
