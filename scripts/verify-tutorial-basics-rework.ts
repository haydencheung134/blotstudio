// Prompt 211 (spec Rev 300 TU-33, TU-34) - the reworked basics and drawing tours, in the data (Electron: the sample library is built for real in a temporary folder):
//   - basics: `folder` first (a card, two callouts at the Import strip's folder bar and file list), the label step starts on a NAMELESS crop and is done only by `Actin`,
//     the figure step names the merged middle cell, the last step is `Finish` with one callout per entry of the `Finish ▾` menu and accepts only the arrow;
//   - the planned results: the label result names the crop the crop step made (blot B), the figure result puts the sample crop into the merged cell (found from the
//     figure's data), also when a crop was dropped in another cell first; `labelCrop` clears the name again;
//   - drawing: 2-Line Area first and called the default, then Band Select, then Rectangle; every shape demo starts by resting on the Crop button (the list opens by hover),
//     then picks its own row, then draws.
// Prompt 218 (spec Rev 301 TU-48, TU-49): the basics gain the `entry` step (3 examples, `Experiment 1`, planned entry name), the label demo types `A` IN the field and moves aside before the pick,
// `Finish` is done by a press on any option (Copy runs for real, the others toast), the finished card links to Drawing regions; the Drawing steps start with their shape armed.
//   npm run verify -- --only tutorial-basics-rework
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { closeProject, getProjectDb, openProjectAt } from '../src/main/project/currentProject'
import { buildSampleLibrary } from '../src/main/tutorial/sampleLibrary'
import { applyCanonicalStep, applyPlannedBefore } from '../src/main/tutorial/tutorialPlan'
import { RECT_ADJUSTED, RECT_SHAPE } from '../src/main/tutorial/plannedShapes'
import { ensureTutorialSample } from '../src/main/tutorial/sampleActions'
import { readTutorialDbProgress } from '../src/main/tutorial/tutorialProgress'
import { insertCropIntoCell, middleRowIndexFor } from '../src/main/db/figurePanelRepository'
import { updateAnnotation } from '../src/main/db/annotationRepository'
import { SAMPLE_SHAPES_INDEX, sampleRectangleRows, SAMPLE_BLOT_HEIGHT, SAMPLE_BLOT_WIDTH, SAMPLE_CROP_PROTEIN, SAMPLE_ROWS_H, SAMPLE_TURN_DEG, SAMPLE_TURN_SIDEWAYS } from '../src/shared/tutorialSample'
import { progressDone, type TutorialProgress } from '../src/shared/tutorialProgress'
import { tutorialFlowFor, TUTORIAL_CALLOUT_MAX_CHARS, TUTORIAL_ENTRY_EXAMPLES, TUTORIAL_ENTRY_NAME, TUTORIAL_FINISH_REAL, TUTORIAL_FINISH_TOASTS, TUTORIAL_MERGED_CELL } from '../src/shared/tutorialSteps'
import { FINISH_ENTRIES } from '../src/renderer/src/components/figures/finishMenu'
import type { TutorialSession } from '../src/shared/libraryTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const read = (file: string): string => fs.readFileSync(path.join(process.cwd(), file), 'utf8')

function dataChecks(): void {
  const basics = tutorialFlowFor('basics').steps
  assert(basics.map((s) => s.id).join() === 'folder,import,crop,entry,label,figure,export', 'basics: folder, import, crop, entry, label, figure, export')
  // step 1: a card with two callouts at the Import strip
  const folder = basics[0]
  assert(folder.cardOnly === true && folder.target === 'import-strip' && folder.prepare === 'importSampleFiles' && folder.done === undefined && folder.canonical === undefined, 'folder: a card-only step on the Import strip')
  const labels = (folder.callouts ?? []).map((c) => c.label)
  assert(labels.join('|') === 'Your folders|Files in the folder', `folder: callouts "Your folders" and "Files in the folder" (${labels.join('|')})`)
  const strip = read('src/renderer/src/components/fileNav/ImportStrip.tsx')
  for (const c of folder.callouts ?? []) {
    assert(c.at.zone === 'import-strip' && c.at.selector !== undefined && strip.includes(c.at.selector.slice(1)), `folder: the callout "${c.label}" points at an element of the Import strip (${c.at.selector})`)
  }
  assert(/computer/.test(folder.text) && /folder/.test(folder.text), 'folder: the text names the folder and the computer (Prompt 225: short text)')
  // label: Actin everywhere, an empty start, the demo types A then picks the Actin row
  // entry (Prompt 218, TU-48): three examples on the card, `Experiment 1` typed IN the field by the demo, done when it is committed, planned result `Experiment 1`
  const entry = basics[3]
  assert(entry.id === 'entry' && entry.target === 'entry-name' && entry.done?.kind === 'entryCommitted' && entry.done.equals === undefined && TUTORIAL_ENTRY_NAME === 'Experiment 1' && entry.canonical === 'basicsEntry', 'entry: done by any committed name (Prompt 225, TU-63), planned result basicsEntry')
  assert(TUTORIAL_ENTRY_EXAMPLES.length === 3 && TUTORIAL_ENTRY_EXAMPLES.every((e) => entry.text.includes(`\`${e}\``)), 'entry: the card gives the three examples')
  assert(entry.demo?.map((a) => a.do).join() === 'move,click,suggest,type' && entry.demo.some((a) => a.do === 'suggest' && a.zone === 'entry-name'), 'entry: the demo clicks the field and types in it')
  assert(read('src/renderer/src/components/canvas/CropCard.tsx').includes('data-tutorial="entry-name"'), 'entry: the crop card\'s entry name field is the step\'s control')
  const label = basics[4]
  assert(label.id === 'label' && label.done?.kind === 'proteinCommitted' && label.done.equals === SAMPLE_CROP_PROTEIN && SAMPLE_CROP_PROTEIN === 'Actin', 'label: done only by Actin')
  assert(!/GAP/.test(label.text) && label.text.includes('`Actin`') && label.text.includes('`A`'), 'label: the text says A and Actin, not GAPDH')
  const kinds = (label.demo ?? []).map((a) => a.do).join()
  assert(kinds === 'move,click,suggest,move,pick,type', `label: the demo clicks the field, types A IN it (the list opens), moves the cursor aside, picks the row, presses Enter (${kinds})`)
  const suggest = (label.demo ?? []).find((a) => a.do === 'suggest')
  const pick = (label.demo ?? []).find((a) => a.do === 'pick')
  assert(suggest?.do === 'suggest' && suggest.text === 'A' && pick?.do === 'pick' && (pick.row.selector ?? '').includes('Actin') && pick.fill === 'Actin', 'label: the demo types `A` and picks the `Actin` row (the field then shows it)')
  assert(label.expect?.some((e) => e.zone === 'protein-name') === true && label.expect?.some((e) => e.selector === '.bs-suggest-list') === true, 'label: the field and its list are accepted')
  // figure: the merged middle cell
  const figure = basics[5]
  const drag = (figure.demo ?? []).find((a) => a.do === 'drag')
  assert(drag?.do === 'drag' && drag.to.zone === TUTORIAL_MERGED_CELL && TUTORIAL_MERGED_CELL === 'merged-cell', 'figure: the demo drags onto the merged cell')
  assert(figure.expect?.[0].drop === TUTORIAL_MERGED_CELL, 'figure: the expected drag names the merged cell as its drop')
  assert(!(figure.demo ?? []).some((a) => a.do === 'drag' && a.to.zone === 'first-empty-cell') && /large middle cell/.test(figure.text) && /circle 1/.test(figure.text) && /circle 2/.test(figure.text) && drag.endMark === true, 'figure: not the first empty cell; the text says the large middle cell and names circles 1 and 2 (Prompt 225)')
  assert(read('src/renderer/src/components/figures/FigureGridCanvas.tsx').includes("registerDemoArea('merged-cell'"), 'figure: the figure grid registers the merged cell')
  // finish: one callout per menu entry, in the menu's order, no result written. Prompt 217 (TU-39): a press on `Finish` (the main part, which opens the list and saves
  // nothing) or on the arrow is accepted; an option is still refused
  const finish = basics[6]
  assert(finish.id === 'export' && finish.title === 'Finish' && finish.done?.kind === 'finishOption' && finish.canonical === undefined, 'finish: id export, title Finish, done by a press on any option (Prompt 218), no canonical result')
  assert(finish.expect?.length === 3 && finish.expect[0].selector === '.bs-figure-grid-finish-main' && finish.expect[0].opens === 'finish' && finish.expect[1].selector === '.bs-figure-grid-finish-arrow' && finish.expect[2].selector === '[data-finish-entry]' && finish.expect[2].takes === 'finishOption', 'finish: Finish (opens the list), the arrow and any option are accepted')
  assert(FINISH_ENTRIES.every((e) => TUTORIAL_FINISH_REAL.includes(e.id) || (TUTORIAL_FINISH_TOASTS[e.id] ?? '').startsWith('In your own library this would ')), 'finish: every option is either a real Copy or has its `In your own library this would ...` toast')
  assert(TUTORIAL_FINISH_REAL.includes('copyImage') && !TUTORIAL_FINISH_REAL.includes('saveLibrary') && !TUTORIAL_FINISH_REAL.includes('createPackage'), 'finish: Copy runs for real, the saves and the package do not')
  assert(tutorialFlowFor('basics').finishedLinks?.some((l) => l.tour === 'drawing' && l.text === 'Next: Drawing regions') === true && basics[2].links?.some((l) => l.tour === 'drawing' && l.text === 'More shapes: Drawing regions') === true, 'basics: the crop step and the finished card link to Drawing regions')
  const entries = (finish.callouts ?? []).map((c) => /data-finish-entry="([A-Za-z]+)"/.exec(c.at.selector ?? '')?.[1])
  assert(entries.join() === FINISH_ENTRIES.map((e) => e.id).join(), `finish: one callout per menu entry, in order (${entries.join()})`)
  for (const c of finish.callouts ?? []) assert(c.label.length <= TUTORIAL_CALLOUT_MAX_CHARS && c.label.length > 0, `finish: the callout "${c.label}" is short`)
  assert(!/Save with a passport/.test(finish.title) && /really copies/.test(finish.text) && !/arrow/.test(finish.text), 'finish: says Copy really copies; no arrow beside Finish (Prompt 225, P-2)')
  // drawing: 2-Line Area first and the default, then Band Select, then Rectangle; every shape demo starts with a hover on Crop, then its own row, then the drawing
  const drawing = tutorialFlowFor('drawing').steps
  assert(drawing.slice(0, 4).map((s) => s.id).join() === 'shapes,twoLine,bandSelect,rectangle', 'drawing: the list, 2-Line Area, Band Select, Rectangle')
  // Prompt 218 (TU-49): the shape steps start with their shape ARMED, so their demos start with the drawing; the first step switches shapes by hover (preview) and click (confirm)
  const tools = ['twoLineRect', 'lineCrop', 'rectangle']
  drawing.slice(1, 4).forEach((step, i) => {
    const demo = step.demo ?? []
    assert(step.arm === tools[i], `drawing/${step.id}: the step arms ${tools[i]} before the user's first press`)
    assert(demo[0]?.do === 'drag' && demo[0].shape === tools[i], `drawing/${step.id}: the demo starts at the drawing of that shape (${demo[0]?.do})`)
    assert(!demo.some((a) => a.do === 'hover' || a.do === 'pick'), `drawing/${step.id}: no hover on Crop and no pick before the drawing`)
    const rows = (step.expect ?? []).filter((e) => (e.selector ?? '').startsWith('[data-tool-row=')).map((e) => e.selector).sort().join()
    assert(rows.split(',').length === 3, `drawing/${step.id}: the list stays allowed: all three shape rows are accepted (${rows})`)
    assert((step.expect ?? []).some((e) => e.zone === 'crop-tool' && e.selector === undefined && e.at === undefined), `drawing/${step.id}: a press on the Crop button itself is accepted (Prompt 225, TU-64, P-1)`)
  })
  const shapes = drawing[0]
  assert(shapes.done?.kind === 'toolChosen' && shapes.arm === null, 'drawing/shapes: done when the user has CHOSEN a shape; no shape armed at its start')
  assert((shapes.demo ?? []).map((a) => a.do).join() === 'hover,hoverRow,hoverRow,hoverRow,pick', `drawing/shapes: rest on Crop (hover opens), rest on each row (preview), click one (${(shapes.demo ?? []).map((a) => a.do).join()})`)
  assert(drawing[4].arm === null && drawing[5].arm === null && drawing[4].id === 'adjust' && drawing[5].id === 'turn', 'drawing: adjust and turn start with no shape armed')
  const two = drawing[1].demo ?? []
  assert(two.map((a) => a.do).join() === 'drag,move,click', `drawing/twoLine: the line, then the width, then the click that commits (${two.map((a) => a.do).join()})`)
  // Turn: its demo drag is twice the length it was (the rise of the drag is twice the turn's own rise)
  const turnDrag = (drawing[5].demo ?? []).find((a) => a.do === 'drag')
  const adjustDrag = (drawing[4].demo ?? []).find((a) => a.do === 'drag')
  assert(turnDrag?.do === 'drag' && adjustDrag?.do === 'drag' && turnDrag.handle === 'E' && turnDrag.from.y !== undefined && turnDrag.to.y !== undefined, 'drawing/turn: the demo drags the E handle')
  if (turnDrag?.do === 'drag' && turnDrag.from.y !== undefined && turnDrag.to.y !== undefined) {
    const level = sampleRectangleRows(SAMPLE_ROWS_H[2])
    // Prompt 248 (A-3): the drag turns the box about its left edge's middle by SAMPLE_TURN_DEG (at least 30 degrees) and also travels SAMPLE_TURN_SIDEWAYS of the blot's width sideways
    const anchorX = 0.25 + 0.5 * level.adjusted.x0
    const vx = ((turnDrag.to.x ?? 0) - anchorX) * 2 * SAMPLE_BLOT_WIDTH
    const vy = (turnDrag.from.y - turnDrag.to.y) * 2 * SAMPLE_BLOT_HEIGHT
    const angle = (Math.atan2(vy, vx) * 180) / Math.PI
    assert(SAMPLE_TURN_DEG >= 30 && Math.abs(angle - SAMPLE_TURN_DEG) < 1e-6, `drawing/turn: the demo's drag turns the box by ${SAMPLE_TURN_DEG} degrees (at least 30; measured ${angle.toFixed(3)})`)
    const sideways = Math.abs((turnDrag.from.x ?? 0) - (turnDrag.to.x ?? 0)) * 2
    assert(Math.abs(sideways - SAMPLE_TURN_SIDEWAYS) < 1e-9, `drawing/turn: the demo's handle also travels ${SAMPLE_TURN_SIDEWAYS} of the blot's width sideways (${sideways.toFixed(4)})`)
    assert(Math.abs(turnDrag.from.y - (0.25 + 0.5 * (level.adjusted.y0 + level.adjusted.y1) / 2)) < 1e-9, 'drawing/turn: the drag starts on the ADJUSTED box (the end handle of its middle)')
  }
}

async function planChecks(): Promise<void> {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-tutorial-basics-'))
  try {
    const sample = await buildSampleLibrary(path.join(work, 'sample'), path.join(work, 'files'))
    openProjectAt(path.join(work, 'sample'))
    const session: TutorialSession = { step: 0, sampleFilesPath: sample.filesDir, imageIds: sample.imageIds, cropId: sample.cropId, panelId: sample.panelId }
    const db = getProjectDb()
    const nameOf = (id: string): string => (db.prepare('SELECT protein_name AS n FROM annotations WHERE id = ?').get(id) as { n: string }).n
    const progress = (): TutorialProgress => ({ ...(readTutorialDbProgress(session, null) as unknown as TutorialProgress) })

    // the crop step's result: one 2-Line Area on blot B (Prompt 225, TU-63), nameless; the label step starts on it with an empty name (progress is empty)
    assert(applyCanonicalStep(session, 'basics', 2).ok, 'the crop step writes its planned crop')
    const cropTool = db.prepare('SELECT tool FROM annotations WHERE image_id = ?').all(sample.imageIds[1]) as Array<{ tool: string }>
    assert(cropTool.length === 1 && cropTool[0].tool === 'twoLineRect', `the planned basics crop is one 2-Line Area on blot B (${cropTool.map((c) => c.tool).join()})`)
    assert(ensureTutorialSample('labelCrop', session).ok, 'labelCrop: ok')
    assert(progress().proteinName === '' && progress().lastCropId !== '', 'the label step starts with an empty name on the crop of blot B')
    assert(nameOf(sample.cropId) === SAMPLE_CROP_PROTEIN, 'the sample crop of blot A keeps its name: the library offers `Actin` for `A`')
    // the entry step (Prompt 218): it starts with an empty entry name; its result is `Experiment 1` on that crop, done only by that name
    assert(progress().entryName === '', 'the entry step starts with an empty entry name')
    const entryStart = progress()
    assert(!progressDone({ kind: 'entryCommitted' }, entryStart, entryStart), 'the entry step does not finish on the empty start')
    assert(applyCanonicalStep(session, 'basics', 3).ok, 'the entry step writes its planned entry name')
    const entryNamed = progress()
    assert(entryNamed.entryName === TUTORIAL_ENTRY_NAME && progressDone({ kind: 'entryCommitted' }, entryStart, entryNamed), '`Experiment 1` after the empty start is done')
    assert(progressDone({ kind: 'entryCommitted' }, entryStart, { ...entryNamed, entryName: 'Experiment 2' }), 'TU-63: any other entry name finishes the step too')
    // TU-63 (B-2): the planned result keeps what the user typed; `Experiment 1` is written only when the crop has no entry name
    updateAnnotation(db, progress().lastCropId, { entryName: 'Lysate, 2 hr' })
    assert(applyCanonicalStep(session, 'basics', 3).ok && progress().entryName === 'Lysate, 2 hr', 'TU-63: the entry step keeps the name the user typed')
    updateAnnotation(db, progress().lastCropId, { entryName: '' })
    assert(applyCanonicalStep(session, 'basics', 3).ok && progress().entryName === TUTORIAL_ENTRY_NAME, 'TU-63: with no name typed the entry step writes `Experiment 1`')
    assert(ensureTutorialSample('labelCrop', session).ok && progress().entryName === TUTORIAL_ENTRY_NAME, 'the label step keeps the entry name (it clears only the protein name)')
    const start = progress()
    // the label step's result: Actin on that crop (done by the rule), the crop of blot A untouched
    assert(!progressDone({ kind: 'proteinCommitted', equals: 'Actin' }, start, start), 'the step does not finish on the empty start')
    assert(applyCanonicalStep(session, 'basics', 4).ok, 'the label step writes its planned name')
    const named = progress()
    assert(named.proteinName === 'Actin' && nameOf(named.lastCropId) === 'Actin', 'the planned label is Actin, on the crop of blot B')
    assert(progressDone({ kind: 'proteinCommitted', equals: 'Actin' }, start, named), 'Actin after the empty start is done')
    // entering the label step again starts empty again
    assert(ensureTutorialSample('labelCrop', session).ok && progress().proteinName === '', 'labelCrop clears the name again')
    assert(applyCanonicalStep(session, 'basics', 4).ok && applyCanonicalStep(session, 'basics', 4).ok && progress().proteinName === 'Actin', 'the label result is idempotent')

    // the figure step's result: the sample crop in the merged cell (a cell of a merge group, found from the data), nowhere else
    const rowsOf = db.prepare('SELECT COUNT(*) AS n FROM figure_rows WHERE panel_id = ?').get(sample.panelId) as { n: number }
    const mergedRow = (): { id: string; row_order: number; column_start: number; column_span: number; kind: string; crop: string | null } => {
      return db
        .prepare(
          `SELECT c.id AS id, r.row_order AS row_order, c.column_start AS column_start, c.column_span AS column_span, c.content_type AS kind, c.crop_annotation_id AS crop
           FROM figure_cells c JOIN figure_rows r ON r.id = c.row_id JOIN cell_groups g ON g.primary_cell_id = c.id WHERE r.panel_id = ?`
        )
        .get(sample.panelId) as { id: string; row_order: number; column_start: number; column_span: number; kind: string; crop: string | null }
    }
    const before = mergedRow()
    assert(before.kind === 'empty' && before.row_order === middleRowIndexFor(rowsOf.n) && before.column_span === 8 && before.column_start === 1, `the sample figure has a merged middle cell (row ${before.row_order} of ${rowsOf.n}, span ${before.column_span})`)
    assert(before.row_order > 0 && before.row_order < rowsOf.n - 1, 'the merged cell is a middle row, not the top-left corner')
    const cropCells = (): Array<{ id: string }> => db.prepare(`SELECT c.id AS id FROM figure_cells c JOIN figure_rows r ON r.id = c.row_id WHERE r.panel_id = ? AND c.content_type = 'crop'`).all(sample.panelId) as Array<{ id: string }>
    assert(applyCanonicalStep(session, 'basics', 5).ok, 'the figure step writes its planned result')
    const after = mergedRow()
    assert(after.kind === 'crop' && after.crop === sample.cropId && cropCells().length === 1 && cropCells()[0].id === after.id, 'the sample crop is in the merged cell and in no other cell')
    // a crop dropped in another cell first (the top-left cell) is moved into the merged cell
    db.prepare(`UPDATE figure_cells SET content_type = 'empty', crop_annotation_id = NULL, crop_frame_json = NULL, frame_height_px = NULL WHERE id = ?`).run(after.id)
    const corner = db.prepare(`SELECT c.id AS id FROM figure_cells c JOIN figure_rows r ON r.id = c.row_id WHERE r.panel_id = ? AND r.row_order = 0 AND c.column_start = 1`).get(sample.panelId) as { id: string }
    insertCropIntoCell(db, corner.id, sample.cropId, 100)
    assert(cropCells().length === 1 && cropCells()[0].id === corner.id, 'setup: the crop sits in the top-left cell')
    assert(applyCanonicalStep(session, 'basics', 5).ok, 'the figure result runs again')
    const moved = mergedRow()
    assert(moved.kind === 'crop' && moved.crop === sample.cropId && cropCells().length === 1 && cropCells()[0].id === moved.id, 'the crop dropped in the corner is moved into the merged cell')
    assert(applyCanonicalStep(session, 'basics', 5).ok && cropCells().length === 1, 'the figure result is idempotent')
    // the Reviewing tour's figure (the same result) has its crop in the merged cell too
    assert(ensureTutorialSample('figureCrop', session).ok && mergedRow().kind === 'crop', 'the review figure keeps the crop in the merged cell')
    // Prompt 218 (TU-49, the 212 question): the Turn step starts from the ADJUSTED box (its prepare no longer puts the Rectangle step's box back); the Adjust step starts from the Rectangle step's
    const rect = (): unknown => {
      const r = db.prepare("SELECT geometry_json AS g FROM annotations WHERE image_id = ? AND tool = 'rectangle' ORDER BY rowid DESC LIMIT 1").get(sample.imageIds[SAMPLE_SHAPES_INDEX]) as { g: string } | undefined
      return r ? JSON.parse(r.g) : null
    }
    assert(applyPlannedBefore(session, 'drawing', 5).ok && ensureTutorialSample('drawnCrop', session).ok, 'the Turn step is prepared')
    assert(JSON.stringify(rect()) === JSON.stringify(RECT_ADJUSTED), 'the Turn step starts from the adjusted box')
    assert(applyPlannedBefore(session, 'drawing', 4).ok && ensureTutorialSample('drawnCrop', session).ok && JSON.stringify(rect()) === JSON.stringify(RECT_SHAPE), 'the Adjust step starts from the Rectangle step\'s box')
    assert(ensureTutorialSample('drawnCrop', session).ok && JSON.stringify(rect()) === JSON.stringify(RECT_SHAPE), 'preparing a step again changes no geometry')
    closeProject()
  } finally {
    fs.rmSync(work, { recursive: true, force: true })
  }
}

async function main(): Promise<void> {
  dataChecks()
  await planChecks()
  console.log('verify-tutorial-basics-rework: all checks passed')
}

app.whenReady().then(() => main()).then(
  () => app.exit(0),
  (error) => {
    console.error(error instanceof Error ? error.message : error)
    app.exit(1)
  }
)
