// Prompt 206 (spec Rev 298 TU-22) - the sample library's additions for the `Files and folders` tour, run for real (plain Node, no Electron) on a library in a
// temporary folder:
//   - the pictures A-D are byte-identical to before (pixel digests), and the five-picture import is unchanged (three up front, two left as files);
//   - a library folder `Sample folder` holds one picture (made as the app makes a folder: create, rename, import into it);
//   - an image set `Sample set F` is made by the channel-folder path from two TIFF channels (700, 800), one set, two members;
//   - the sample files folder holds `notes.txt` beside the pictures, and the picture of the folder is not on disk there.
// Prompt 219 (spec Rev 301 TU-50): the sample files folder also holds a copy of blot A under another name, and the Import strip's own stat check (statBatch) marks it
// `possible duplicate`; the tour's twelve steps (data): order, ids, the user's wording, done rules, callouts, no card arrow, no `other files` / `pictures` labels;
// the new done rules and the demo's sideways scroll (pure).
// Prompt 226 (spec Rev 302 TU-65): thirteen steps (the new card-only `combined` after `set`), the shorter wording (25 words at most), `single` unshades its image area, `layers` is one
// sentence with a pointer at `Editing:`, the Gallery tab is allowed on its step, Delete / Rename / Move are refused on `explore`.
//   npm run verify -- --only tutorial-files
import { app } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { buildSampleLibrary, SAMPLE_IMPORTED, SAMPLE_TO_IMPORT, sampleBlotPixels } from '../src/main/tutorial/sampleLibrary'
import { SAMPLE_DUPLICATE_FILE, SAMPLE_FOLDER_IMAGE, SAMPLE_FOLDER_NAME, SAMPLE_REFUSED_FILE, SAMPLE_SET_CHANNELS, SAMPLE_SET_NAME } from '../src/shared/tutorialSample'
import { statBatch } from '../src/main/import/fileNav'
import { tutorialFlowFor, TUTORIAL_CALLOUT_MAX_CHARS, TUTORIAL_GALLERY_TAB, tutorialWordCount } from '../src/shared/tutorialSteps'
import { EMPTY_TUTORIAL_PROGRESS, progressDone, type TutorialProgress } from '../src/shared/tutorialProgress'
import { cursorAt, demoPoints, demoSegments, demoDurationMs, type DemoPoint } from '../src/shared/tutorialDemo'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

const GOLDEN: Record<string, string> = {
  'Sample blot A (actin).png': 'c239d27a5c25a3451269dac631e652e74275f1cf5a08a0a8fc133122c1207e6a',
  'Sample blot B (target).png': 'f66754cb49ff5b50aa1cb222fb82deb7d3725de1b5b2cc1ae779e2c6a6594fdd',
  'Sample blot C.png': '55865305107d6540a44ccc723d7e165c257d5f671739661204acec953507e261',
  'Sample blot D.png': '3761e608f7cbd2f4744ad652eb8f987a35a3dc4226002a5a39aa04185cc78693'
}

// Prompt 219 (TU-50): the files tour as data
function tourChecks(): void {
  const flow = tutorialFlowFor('files')
  const ids = flow.steps.map((s) => s.id).join()
  assert(ids === 'import,single,set,combined,channels,layers,folder,spill,explore,sort,sourceGallery,sourceFigure,sourceCrop', `files: the thirteen steps in the user's order, \`combined\` after \`set\` (${ids})`)
  assert(flow.steps.every((s) => tutorialWordCount(s.text) <= 25), 'files: every card text is 25 words or fewer (TU-65)')
  assert((flow.finishedLinks ?? []).length === 1, 'files: the finished card is its title and one link')
  assert(flow.noCardArrow === true, 'files: no step draws an arrow from the card (C-24)')
  const step = (id: string): (typeof flow.steps)[number] => {
    const s = flow.steps.find((x) => x.id === id)
    assert(s !== undefined, `files: step ${id}`)
    return s
  }
  const all = flow.steps.map((s) => `${s.text} ${(s.callouts ?? []).map((c) => c.label).join(' ')}`).join(' ')
  assert(!/other files/i.test(all) && !/\bpictures\b/i.test(all), 'files: no `other files` or `pictures` label or text (C-25)')
  for (const s of flow.steps) for (const c of s.callouts ?? []) assert(c.label.length <= TUTORIAL_CALLOUT_MAX_CHARS, `files/${s.id}: the callout \`${c.label}\` is at most ${TUTORIAL_CALLOUT_MAX_CHARS} characters`)
  const imp = step('import')
  assert(imp.cardOnly === true && imp.supportedTypes !== true && (imp.callouts ?? []).map((c) => c.at.selector).join('|') === '.bs-filenav-pin-btn|.bs-import-strip-browse|.bs-filenav-badge--possible', 'import: a card with callouts at the pin, the file explorer and the possible-duplicate pill')
  assert(/permanent copy/.test(step('single').text) && /never changed/.test(step('single').text) && step('single').done?.kind === 'treeImageOpened', 'single: short wording; done when a click opens it')
  assert(step('single').allow.includes('image-canvas') && step('single').expect?.every((e) => e.zone === 'file-tree') === true && step('single').demo?.some((a) => a.do === 'click') === true, 'single: the image area is allowed (unshaded) once open, only the row is pressable, the demo clicks the row (the press circle)')
  assert(/^Image set: /.test(step('set').text) && step('set').done?.kind === 'setOpened', 'set: the arrow opens it')
  const combined = step('combined')
  assert(combined.cardOnly === true && combined.prepare === 'openSampleSet' && combined.allow.includes('image-canvas') && combined.allow.includes('file-tree'), 'combined: a card-only step on the open set, canvas and tree unshaded')
  assert((combined.callouts ?? []).map((c) => c.label).join('|') === 'Combined view: all channels together|Indented rows are its channels' && combined.callouts?.[0].at.zone === 'image-canvas' && /data-tree-name/.test(combined.callouts?.[1].at.selector ?? ''), 'combined: the two callouts (the combined view on the canvas, the indented channel rows in the tree)')
  const ch = step('channels')
  assert(ch.done?.kind === 'channelChosenHidden' && ch.prepare === 'openSampleSet' && ch.expect?.[0].order === 0 && (ch.expect ?? []).slice(1).every((e) => e.selector === '.bs-channels-panel-visibility' && (e.order ?? 0) >= 1), 'channels: choose first, then hide (ordered presses)')
  assert(step('layers').cardOnly === true && !/\.\s+\S/.test(step('layers').text.replace(/\.$/, '')) && (step('layers').shows ?? []).some((s) => s.name === 'Editing:' && s.at?.zone === 'editing' && step('layers').target === 'editing'), 'layers: ONE sentence about the settings of a channel inside the combined view, with a pointer at `Editing:`')
  assert(flow.steps.findIndex((s) => s.id === 'combined') < flow.steps.findIndex((s) => s.id === 'channels'), 'the combined view is taught before the channel steps')
  assert(/^Folder: /.test(step('folder').text) && step('folder').done?.kind === 'folderOpened', 'folder: done when it opens')
  assert(/^Spill lists all images/.test(step('spill').text) && /turns it off/.test(step('spill').text) && step('spill').done?.kind === 'spillOn', 'spill: switch it on; the text says how to switch it off')
  assert(step('explore').cardOnly === true && /^Click around/.test(step('explore').text) && /Delete, rename and move are refused/.test(step('explore').text) && step('explore').allow.includes('file-tree') && step('explore').expect === undefined, 'explore: a card; presses in the tree are free (no expect list)')
  const sort = step('sort')
  assert(sort.done?.kind === 'sorted' && (sort.demo ?? []).some((a) => a.do === 'scroll' && a.x === 1) && /Tags/.test(sort.text), 'sort: Name then a date; the demo scrolls to the Tags column')
  assert(step('sourceGallery').allow.includes(TUTORIAL_GALLERY_TAB) && step('sourceGallery').allow.includes('gallery'), 'sourceGallery: the Gallery tab button and the gallery area are unshaded (FL-4)')
  assert(step('sourceGallery').done?.kind === 'figureFromGallery' && step('sourceGallery').target === 'gallery' && step('sourceFigure').done?.kind === 'goToSource' && step('sourceCrop').done?.kind === 'goToSource', 'Go to source: gallery -> figure -> crop (A-13)')
  for (const id of ['sourceGallery', 'sourceFigure', 'sourceCrop']) {
    const demo = step(id).demo ?? []
    assert(demo[0]?.do === 'contextMenu' && demo[1]?.do === 'move' && demo[2]?.do === 'click', `${id}: the demo shows the right press, the menu, and the click on its item (C-34)`)
    assert((step(id).expect ?? []).some((e) => /data-menu-label/.test(e.selector ?? '')), `${id}: only the named menu item is accepted`)
  }
  assert(flow.steps.every((s) => s.canonical === undefined), 'files: no step makes a stored result')

  // the new done rules: each needs its own counter to move (both counters for the two-part rules)
  const base: TutorialProgress = { ...EMPTY_TUTORIAL_PROGRESS }
  const bump = (o: Partial<TutorialProgress>): TutorialProgress => ({ ...base, ...o })
  assert(progressDone({ kind: 'treeImageOpened' }, base, bump({ treeImageOpens: 1 })) && !progressDone({ kind: 'treeImageOpened' }, base, base), 'treeImageOpened')
  assert(progressDone({ kind: 'folderOpened' }, base, bump({ folderOpens: 1 })), 'folderOpened')
  assert(progressDone({ kind: 'channelChosenHidden' }, base, bump({ channelChoices: 1, channelHides: 1 })) && !progressDone({ kind: 'channelChosenHidden' }, base, bump({ channelChoices: 2 })), 'channelChosenHidden needs a choice AND a hide')
  assert(progressDone({ kind: 'spillOn' }, base, bump({ spillOns: 1 })), 'spillOn')
  assert(progressDone({ kind: 'sorted' }, base, bump({ sortNames: 1, sortDates: 1 })) && !progressDone({ kind: 'sorted' }, base, bump({ sortNames: 3 })), 'sorted needs Name AND a date')
  assert(progressDone({ kind: 'figureFromGallery' }, base, bump({ galleryFigureOpens: 1 })), 'figureFromGallery')

  // the demo's sideways scroll: its list must be on screen before a play; the frames go 0 -> 1 -> 0 over the scrolls
  const list: DemoPoint = { zone: 'file-tree', selector: '.bs-fstree-scroll' }
  assert(demoPoints(sort.demo ?? []).some((p) => p.selector === list.selector), 'the scroll names its list (checked before a play)')
  const segs = demoSegments(sort.demo ?? [])
  const scrolls = segs.filter((g) => g.kind === 'scroll')
  assert(scrolls.length === 2, 'two scroll segments')
  const resolve = (): { x: number; y: number } => ({ x: 10, y: 10 })
  const mid = cursorAt(segs, (scrolls[0].start + scrolls[0].end) / 2, { x: 0, y: 0 }, resolve)
  const held = cursorAt(segs, scrolls[0].end + 10, { x: 0, y: 0 }, resolve)
  const back = cursorAt(segs, demoDurationMs(segs) - 1, { x: 0, y: 0 }, resolve)
  assert(mid?.scroll && mid.scroll.x > 0.05 && mid.scroll.x < 0.95 && held?.scroll?.x === 1 && back?.scroll !== undefined && (back.scroll?.x ?? 1) < 0.05, `the list scrolls out to the Tags column and back (mid ${mid?.scroll?.x}, held ${held?.scroll?.x}, end ${back?.scroll?.x})`)
}

async function main(): Promise<void> {
  tourChecks()
  // Prompt 209 (SL-1): the pictures changed on purpose (wide empty margins): these are the new pixel digests
  for (const spec of SAMPLE_IMPORTED.concat(SAMPLE_TO_IMPORT).filter((s) => s.fileName in GOLDEN)) {
    const digest = crypto.createHash('sha256').update(Buffer.from(sampleBlotPixels(spec))).digest('hex')
    assert(digest === GOLDEN[spec.fileName], `${spec.fileName} is the Prompt 216 picture (tilted, smiling band rows; blot in the middle, wide margins)`)
  }

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-tutorial-files-'))
  try {
    const root = path.join(work, 'sample')
    const filesDir = path.join(work, 'files')
    const sample = await buildSampleLibrary(root, filesDir)
    assert(sample.imageIds.length === SAMPLE_IMPORTED.length, 'the four pictures up front (Prompt 216: A, B, E and the Drawing tour H)')
    assert(fs.existsSync(path.join(filesDir, SAMPLE_REFUSED_FILE)), 'the refused file is in the sample files folder')
    assert(!fs.readdirSync(filesDir).includes(SAMPLE_FOLDER_IMAGE), 'the folder picture is not on disk in the sample files folder')
    const onDisk = fs.readdirSync(filesDir).sort()
    assert(onDisk.join('|') === ['Sample blot C.png', 'Sample blot D.png', SAMPLE_DUPLICATE_FILE, SAMPLE_REFUSED_FILE].sort().join('|'), `the sample files folder holds the two pictures, the duplicate copy and the refused file (${onDisk.join(', ')})`)

    const db = new Database(path.join(root, 'project.sqlite'), { readonly: true })
    try {
      db.pragma('foreign_keys = ON')
      const folder = db.prepare("SELECT id, type, name, parent_id FROM filesystem_items WHERE name = ? AND type = 'folder'").get(SAMPLE_FOLDER_NAME) as { id: string; type: string; name: string; parent_id: string | null } | undefined
      assert(folder !== undefined && folder.parent_id === null && folder.id === sample.folderId, 'Sample folder is a library folder at the top of the tree')
      const folderImage = db.prepare('SELECT i.id, f.parent_id AS parent FROM images i JOIN filesystem_items f ON f.id = i.id WHERE i.original_filename = ?').get(SAMPLE_FOLDER_IMAGE) as { id: string; parent: string } | undefined
      assert(folderImage !== undefined && folderImage.id === sample.folderImageId && folderImage.parent === sample.folderId, 'the folder picture sits inside Sample folder')
      const set = db.prepare("SELECT id, name FROM filesystem_items WHERE type = 'imageSet' AND name = ?").get(SAMPLE_SET_NAME) as { id: string; name: string } | undefined
      assert(set !== undefined && set.id === sample.setId, `${SAMPLE_SET_NAME} is one image set`)
      const channels = db.prepare('SELECT id, original_filename AS name, channel_title AS label FROM images WHERE image_set_id = ? ORDER BY channel_slot').all(sample.setId) as Array<{ id: string; name: string; label: string }>
      assert(channels.length === SAMPLE_SET_CHANNELS.length, `the set has ${SAMPLE_SET_CHANNELS.length} channels (${channels.map((c) => c.name).join(', ')})`)
      const setNames = channels.map((c) => `${c.label}=${c.name}`)
      assert(channels.map((c) => c.label).join('|') === SAMPLE_SET_CHANNELS.join('|'), 'the channels are the 700 and 800 pictures, in channel order')
      const images = db.prepare('SELECT COUNT(*) AS n FROM images').get() as { n: number }
      assert(images.n === SAMPLE_IMPORTED.length + 1 + SAMPLE_SET_CHANNELS.length, `the library holds the pictures, the folder picture and the two channels (${images.n})`)
      console.log(`  set channels: ${setNames.join(', ')}`)
      // Prompt 219 (TU-50): the Import strip's own stat check marks the copy `possible duplicate` (the library holds a picture of the same size), and not the others
      const stats = await statBatch(db, onDisk.filter((n) => n.endsWith('.png')).map((n) => path.join(filesDir, n)))
      const marked = stats.filter((x) => x.possibleDuplicate).map((x) => path.basename(x.path))
      assert(marked.join('|') === SAMPLE_DUPLICATE_FILE, `only the copy shows the possible-duplicate pill (${marked.join(', ') || 'none'})`)
      const names = db.prepare('SELECT f.name AS name, f.type AS type, f.parent_id AS parent FROM filesystem_items f ORDER BY f.created_at').all() as Array<{ name: string; type: string; parent: string | null }>
      for (const row of names) console.log(`  item ${row.type} '${row.name}' parent=${row.parent === null ? 'root' : row.parent.slice(0, 8)}`)
    } finally {
      db.close()
    }
  } finally {
    fs.rmSync(work, { recursive: true, force: true })
  }
  console.log('verify-tutorial-files: all checks passed')
}

// runs under Electron (better-sqlite3 is built for it): the runner picks Electron for a test that names the module
app.whenReady().then(() => main()).then(
  () => app.exit(0),
  (error) => {
    console.error(error instanceof Error ? error.message : error)
    app.exit(1)
  }
)
