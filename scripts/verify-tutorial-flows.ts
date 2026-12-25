// Prompt 198 (spec Rev 297 TU-7, TU-9, TU-10) - the tutorial's pure model, run for real (plain Node, no Electron):
//   - the flows are data: ids unique, every step id unique inside its flow, every step's control and live regions are real, an unknown or missing tour is `The basics`,
//     a step number is kept in range for its own flow, and the timing constants are the DEFAULTs (500 ms poll, 900 ms hold);
//   - each `done` rule's pure part: a result counts only when it is NEW since the baseline (the step's start), so going back to a done step never jumps on;
//   - the label step: `GAP` offers `GAPDH` from the field's own suggestion source (the common protein names), first, so Tab accepts it.
// Prompt 200 (TU-12..TU-14): the picker's order and marks, the basics tour (5 steps), the reviewing and ladder tours, and the five new rules.
//   npm run verify -- --only tutorial-flows
import { rankCandidates } from '../src/shared/textSuggest'
import { COMMON_PROTEIN_NAMES } from '../src/shared/commonProteinNames'
import {
  EMPTY_TUTORIAL_PROGRESS,
  progressDone,
  TUTORIAL_DONE_HOLD_MS,
  TUTORIAL_PROGRESS_EVERY_MS,
  type TutorialDone,
  type TutorialProgress
} from '../src/shared/tutorialProgress'
import { clampTutorialStep, DEFAULT_TUTORIAL_FLOW, liveExpect, nextTutorialFlow, TUTORIAL_ALWAYS_ALLOWED, TUTORIAL_FLOWS, TUTORIAL_IMPORT_FILE, TUTORIAL_NEXT_TOUR, TUTORIAL_QUANT_KEYS, TUTORIAL_START_ALL, TUTORIAL_STEPS, TUTORIAL_UNDO_REFUSED, tutorialFlowFor, tutorialStepCountLabel } from '../src/shared/tutorialSteps'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

function flowChecks(): void {
  assert(new Set(TUTORIAL_FLOWS.map((f) => f.id)).size === TUTORIAL_FLOWS.length, 'every tour has its own id')
  for (const flow of TUTORIAL_FLOWS) {
    assert(flow.title.length > 0 && flow.summary.length > 0 && flow.summary.length <= 120, `${flow.id}: a title and one line of summary`)
    assert(flow.steps.length > 0, `${flow.id}: has steps`)
    assert(new Set(flow.steps.map((s) => s.id)).size === flow.steps.length, `${flow.id}: every step id is unique inside the tour`)
    // a step has a control and keeps it live; a card-only step (empty target) has neither
    assert(flow.steps.every((s) => s.title.length > 0 && s.text.length > 0 && (s.target === '' ? s.allow.length === 0 : s.allow.includes(s.target))), `${flow.id}: each step has a title, text, and its own control live`)
  }
  assert(DEFAULT_TUTORIAL_FLOW === 'basics' && tutorialFlowFor('basics').id === 'basics', 'the default tour is basics')
  assert(tutorialFlowFor('basics').title === 'The basics', 'basics is titled `The basics`')
  assert(tutorialFlowFor(undefined).id === 'basics' && tutorialFlowFor(null).id === 'basics' && tutorialFlowFor(42).id === 'basics', 'an old session (no flow) reads as basics')
  assert(tutorialFlowFor('no-such-tour').id === 'basics', 'an unknown tour id reads as basics')
  // Prompt 200 (TU-12): the picker's order (Drawing regions and Quantification come in with Prompt 201, in front of the ladder tour); the ladder tour is optional
  const ids = TUTORIAL_FLOWS.map((f) => f.id)
  assert(ids.join(',') === 'basics,files,drawing,quantify,ladder,reviewing,review', `the picker order: basics, files, drawing, quantify, ladder, reviewing, review (Prompt 311: the review tour after the existing ones) (${ids.join(', ')})`)
  assert(!TUTORIAL_FLOWS.some((f) => f.optional === true), 'no tour is marked optional (Prompt 212, TU-35: the ladder tour is not optional)')
  assert(tutorialFlowFor('ladder').title === 'Molecular weight ladder', 'the ladder tour is titled `Molecular weight ladder`')
  assert(tutorialStepCountLabel(tutorialFlowFor('basics')) === '7 steps' && tutorialStepCountLabel(tutorialFlowFor('reviewing')) === '4 steps', 'the picker shows the step count')
  assert(TUTORIAL_STEPS === tutorialFlowFor('basics').steps && TUTORIAL_STEPS.length === 7, 'the basics tour is the seven steps (Prompt 211: a first card about finding the folder; Prompt 218: the entry name)')
  assert(TUTORIAL_STEPS.map((s) => s.id).join() === 'folder,import,crop,entry,label,figure,export', 'basics: folder, import, crop, entry, label, figure, finish (the stored id `export`)')
  // Prompt 211 (TU-33): every basics step is watched (the card moves on by itself) except the first (a card). Prompt 218 (TU-48): the last step (`Finish`) is watched too: a press on any option finishes the tour
  assert(TUTORIAL_STEPS.slice(1).every((s) => s.done !== undefined), 'every basics step but the first has a `done` rule')
  assert(TUTORIAL_STEPS[0].cardOnly === true && TUTORIAL_STEPS[0].done === undefined && (TUTORIAL_STEPS[0].callouts?.length ?? 0) === 2, 'TU-33: the first step is a card with two callouts and no action')
  assert(TUTORIAL_STEPS[6].title === 'Finish' && TUTORIAL_STEPS[6].done?.kind === 'finishOption' && (TUTORIAL_STEPS[6].callouts?.length ?? 0) === 9, 'TU-33 / TU-48 / IR-17 / SH-1 / OB-D1: the last step is `Finish` with one callout per menu entry (nine: one `Copy` replaced Copy as image and Copy as SVG; Prompt 273 added `Share`; Prompt 300 added the Open Blot package and the interactive figure), done by a press on any option')
  assert(TUTORIAL_STEPS[1].done?.kind === 'importFile' && (TUTORIAL_STEPS[1].done as { fileName: string }).fileName === TUTORIAL_IMPORT_FILE, 'the import step waits for the sample file')
  // the reviewing tour: four steps; the last one is a card with no control and no result to wait for
  const reviewing = tutorialFlowFor('reviewing').steps
  assert(reviewing.map((s) => s.id).join() === 'save,verify,package,reviewer', 'reviewing: save, verify, package, reviewer')
  assert(reviewing.slice(0, 3).every((s) => s.done !== undefined) && reviewing[3].done === undefined && reviewing[3].target === '', 'reviewing: three watched steps, then a card with no control')
  assert(reviewing[2].done?.kind === 'packageFile' && reviewing[2].target === 'export-figure' && reviewing[2].allow.includes('create-package'), 'package: done when a package file is there; its control is Finish ▾ (Prompt 213: the menu item is live, not the ringed control)')
  assert(reviewing[1].prepare === 'saveAndOpenSettings' && reviewing[0].prepare === 'openReviewFigure' && reviewing[3].prepare === 'none', 'the reviewing prepares: figure with a crop, save and Settings, nothing')
  // Prompt 212 (TU-35): the ladder tour, four steps, not optional; no idle first step (it asks for Ladder); the mark step takes two ordered marks, fills the rest, then
  // only the panel's Done ends it; the last step is a card with callouts at the sizes and the crop
  const ladderFlow = tutorialFlowFor('ladder')
  const ladder = ladderFlow.steps
  assert(ladderFlow.optional !== true && !TUTORIAL_FLOWS.some((f) => f.optional === true), 'ladder: not marked optional (no tour is)')
  // Prompt 220 (TU-52): a fifth step shows the crop in a figure with its MW labels (a card-only showcase)
  assert(ladder.map((s) => s.id).join() === 'tool,sizes,mark,crop,figure', 'ladder: tool, sizes, mark, crop, figure (the idle `open` step is gone; Prompt 220 adds the figure)')
  // Prompt 227 (TU-67): every ladder text is 25 words or fewer, so step 1 no longer describes the crop and the seven bands; it names the ladder lane and the choice
  assert(ladder[0].id === 'tool' && ladder[0].cardOnly !== true && /lane 1/.test(ladder[0].text) && /`Ladder`/.test(ladder[0].text) && /`MW marker`/.test(ladder[0].text), 'ladder step 1: the blot has a ladder in lane 1; choose Ladder from MW marker')
  assert(ladder[0].done?.kind === 'ladderTool' && ladder[1].done?.kind === 'ladderPick' && ladder[2].done?.kind === 'ladderDone' && ladder[3].done === undefined && ladder[3].cardOnly === true && ladder[4].done?.kind === 'ladderHandleUp' && ladder[4].cardOnly !== true, 'ladder: each action step waits for its own result; step 4 is a card; step 5 (Prompt 227) waits for the handle moved up')
  assert(ladder.slice(0, 4).every((s) => s.allow.includes('ladder-panel')), 'ladder: the panel is live (never shaded) in every step on the blot (the figure step is on My Figures)')
  assert(/`Manual`/.test(ladder[0].text), 'ladder step 1: the text mentions Manual (Prompt 220, TU-52)')
  // Prompt 227 (TU-67): the figure step is an action in two parts: the crop dropped into the cell (filled to the planned cell), then the left handle moved up
  assert(ladder[4].fill?.when.kind === 'ladderFigureFilled' && ladder[4].fill.ensure === 'ladderFigureCell' && ladder[4].canonical === 'ladderFigureHandle' && (ladder[4].demo ?? []).some((a) => a.do === 'drag') && (ladder[4].fillDemo ?? []).some((a) => a.do === 'drag'), 'ladder figure: part 1 drops the crop into the cell, part 2 moves the left handle up, each with its own demo (Prompt 227)')
  const mark = ladder[2]
  assert(mark.fill?.when.kind === 'ladderMark' && mark.fill.when.count === 2 && mark.fill.ensure === 'ladderMarks' && mark.canonical === 'ladderMarks', 'ladder mark: after two marks the rest are filled; the planned seven when done')
  const markEntries = mark.expect ?? []
  assert(markEntries.length === 3 && markEntries[0].order === 0 && markEntries[1].order === 1 && markEntries.slice(0, 2).every((e) => e.beforeFill === true && e.at !== undefined) && markEntries[2].afterFill === true && markEntries[2].selector === '.bs-ladder-done', 'ladder mark: the top band, then the second (in order, before the fill), then Done (after it)')
  assert(liveExpect(mark.expect, { filled: false, ordered: 0 })?.length === 1 && liveExpect(mark.expect, { filled: false, ordered: 0 })?.[0] === markEntries[0], 'ladder mark: at first only the top band is live')
  assert(liveExpect(mark.expect, { filled: false, ordered: 1 })?.[0] === markEntries[1] && liveExpect(mark.expect, { filled: false, ordered: 2 })?.length === 0, 'ladder mark: then only the second band; after two, nothing until the fill')
  assert(liveExpect(mark.expect, { filled: true, ordered: 2 })?.length === 1 && liveExpect(mark.expect, { filled: true, ordered: 2 })?.[0] === markEntries[2], 'ladder mark: after the fill only Done is live')
  assert(/circle 1/.test(mark.text) && /at 2/.test(mark.text) && /`Done`/.test(mark.text) && /placed for/.test(mark.text), 'ladder mark: the text says all three parts (two marks, the rest filled, Done)')
  // Prompt 220 (TU-52): the two small callout labels are gone; the text says the marks are saved relative to the crop
  assert(ladder[3].title === 'See the sizes on the crop' && (ladder[3].callouts ?? []).length === 0 && /relative/.test(ladder[3].text), 'ladder: the crop step is a card with no callouts that explains relative positions')
  // Prompt 201 (TU-15, TU-16): the drawing tour (five steps: the list, the three shapes, the adjust) and the quantification tour (six steps)
  const drawing = tutorialFlowFor('drawing').steps
  assert(drawing.map((s) => s.id).join() === 'shapes,twoLine,bandSelect,rectangle,adjust,turn', 'drawing: shape list, 2-Line Area, Band Select, Rectangle, adjust, turn (Prompt 205)')
  assert(drawing[0].done?.kind === 'toolChosen' && drawing.every((s) => s.done !== undefined), 'drawing: the list opening is done (Prompt 204), each shape waits for its own crop')
  assert(drawing[1].done?.kind === 'cropShape' && drawing[1].done.tool === 'twoLineRect' && drawing[2].done?.kind === 'cropShape' && drawing[2].done.tool === 'lineCrop' && drawing[3].done?.kind === 'cropShape' && drawing[3].done.tool === 'rectangle', 'drawing: each shape is done by a crop of its own tool')
  assert(drawing[5].done?.kind === 'cropGeometry' && drawing[5].canonical === 'drawTurn' && drawing[4].done?.kind === 'cropGeometry' && drawing.every((s) => s.target === 'crop-tool' || s.target === 'image-canvas'), 'drawing: adjust waits for the geometry of the same crop to change')
  const quant = tutorialFlowFor('quantify').steps
  // Prompt 220 (TU-51): an Invert step after the lanes, so the bands are peaks
  assert(quant.map((s) => s.id).join() === 'on,first,lanes,lanes3,invert,background,numbers,chart', 'quantify: on, first lane, copy to lane 2, copy to lane 3, invert, background, numbers, chart (Prompt 226: the copy is two steps)')
  // Prompt 212 (TU-37): the first lane names the three shapes and uses Rectangle (picked from the Region list); the lanes step is two Alt-drags, then the fill to eight
  assert(quant[0].done?.kind === 'quantOn' && quant[1].done?.kind === 'quantRectangle' && quant[2].done?.kind === 'quantRegions' && quant[2].done.count === 2 && quant[2].canonical === 'quantTwo' && quant[3].done?.kind === 'quantRegions' && quant[3].done.count === 3 && quant[3].canonical === 'quantLanes', 'quantify: one Rectangle region (Prompt 220), then two (the copy to lane 2), then three (the copy to lane 3), then the planned eight')
  assert(/2-Line Area/.test(quant[1].text) && /Band Select/.test(quant[1].text) && /Rectangle/.test(quant[1].text) && /`Rectangle` is chosen/.test(quant[1].text), 'quantify first: the text names the three shapes and says Rectangle is chosen')
  assert(quant[1].target === 'quant-region' && (quant[1].expect ?? []).some((e) => e.selector === '[data-tool-row="rectangle"]') && quant[1].arm === 'rectangle' && !(quant[1].demo ?? []).some((a) => a.do === 'pick'), 'quantify first: Rectangle is armed by the tour, the demo only drags (Prompt 220, C-14)')
  assert(quant[2].title === 'Copy to lane 2' && quant[3].title === 'Copy to lane 3' && [quant[2], quant[3]].every((st) => (st.expect ?? []).every((e) => e.alt === true && e.drag === true) && (st.demo ?? []).filter((a) => a.do === 'drag' && a.key === 'Alt').length === 1), 'quantify copies: one Alt-drag each (the demo shows the Alt key while it drags)')
  assert(!quant[2].text.includes('Alt+2') && !quant.some((s) => (s.demo ?? []).some((a) => a.do === 'type' && a.text === 'Alt+2')), 'quantify: Alt+2 is no longer taught')
  assert(quant[4].done?.kind === 'quantInverted' && quant[4].canonical === 'quantInvert' && quant[5].done?.kind === 'quantBackground' && quant[5].arm === 'rectangle' && quant[6].done === undefined && quant[7].done?.kind === 'chartShape', 'quantify: Invert is watched, a background is watched, the numbers move on by hand, a chart is watched')
  assert(quant.slice(0, 2).every((s) => s.allow.includes(TUTORIAL_QUANT_KEYS)) && quant.slice(2).every((s) => !s.allow.includes(TUTORIAL_QUANT_KEYS)), 'quantify: Alt+1 is live in the first two steps only')
  assert(quant[0].target === 'quantify' && quant[4].target === 'quant-invert' && quant[5].target === 'quant-role' && quant[6].target === 'quant-table' && quant[7].target === 'quant-chart', 'quantify: each control is a data-tutorial hook')
  assert(tutorialFlowFor('drawing').steps.length === 6 && tutorialFlowFor('quantify').steps.length === 8, 'the drawing tour has six steps (Prompt 205: Turn a shape), the quantification tour eight (Prompt 226: two copy steps)')
  // the step number clamps to its own tour
  assert(clampTutorialStep(3, 6) === 3 && clampTutorialStep(-1, 6) === 0 && clampTutorialStep(99, 6) === 5 && clampTutorialStep('x', 6) === 0 && clampTutorialStep(2.7, 6) === 2, 'a step number is kept in range')
  assert(clampTutorialStep(4, 2) === 1, 'a step past a shorter tour is clamped to its last step')
  // timing DEFAULTs (spec TU-7)
  assert(TUTORIAL_PROGRESS_EVERY_MS === 500 && TUTORIAL_DONE_HOLD_MS === 600, 'poll 500 ms, done hold 600 ms (Prompt 224, TU-59)')
  // the label step's words (TU-9)
  const label = TUTORIAL_STEPS.find((s) => s.id === 'label')
  assert(label !== undefined && label.text.includes('`A`') && label.text.includes('`Actin`') && label.text.includes('`Enter`') && !label.text.includes('GAP'), 'the label step asks for A, a pick of Actin, then Enter (Prompt 211: Actin everywhere)')
}

function ruleChecks(): void {
  const base: TutorialProgress = { ...EMPTY_TUTORIAL_PROGRESS, importedNames: ['Sample blot A.png'], proteinName: 'Actin' }
  const rule = (done: TutorialDone, from: TutorialProgress, to: TutorialProgress): boolean => progressDone(done, from, to)

  const importRule: TutorialDone = { kind: 'importFile', fileName: TUTORIAL_IMPORT_FILE }
  assert(!rule(importRule, base, base), 'import: nothing new, not done')
  assert(rule(importRule, base, { ...base, importedNames: [...base.importedNames, TUTORIAL_IMPORT_FILE] }), 'import: the chosen file is now in the library')
  assert(!rule(importRule, { ...base, importedNames: [...base.importedNames, TUTORIAL_IMPORT_FILE] }, { ...base, importedNames: [...base.importedNames, TUTORIAL_IMPORT_FILE] }), 'import: a file already there at the start does not count')

  const crop: TutorialDone = { kind: 'cropCount' }
  assert(!rule(crop, { ...base, cropCount: 2 }, { ...base, cropCount: 2 }), 'crop: no new crop')
  assert(rule(crop, { ...base, cropCount: 0 }, { ...base, cropCount: 1 }), 'crop: one more crop than at the start')

  const label2: TutorialDone = { kind: 'proteinCommitted' }
  assert(!rule(label2, base, base), 'label: the start value alone is not done')
  assert(!rule(label2, base, { ...base, proteinName: '   ' }), 'label: a blank name is not done')
  assert(rule(label2, base, { ...base, proteinName: 'GAPDH' }), 'label: a committed name that differs from the start is done')
  assert(!rule(label2, { ...base, proteinName: 'GAPDH' }, { ...base, proteinName: 'GAPDH' }), 'label: going back to a done label does not jump on')
  // Prompt 211 (TU-33): the label step starts with an EMPTY name and is done only by `Actin` (any case), not by another name or a half-typed `A`
  const empty: TutorialProgress = { ...base, proteinName: '' }
  const labelActin: TutorialDone = TUTORIAL_STEPS.find((s) => s.id === 'label')!.done!
  assert(labelActin.kind === 'proteinCommitted' && labelActin.equals === 'Actin', 'TU-33: the label step is done by `Actin`')
  // Prompt 218 (TU-48, TU-49): the entry step is done by `Experiment 1` (any case) committed after an empty start; the first drawing step by a CHOSEN shape; Finish by a pressed option
  const entryDone: TutorialDone = TUTORIAL_STEPS.find((s) => s.id === 'entry')!.done!
  assert(entryDone.kind === 'entryCommitted' && entryDone.equals === undefined, 'TU-48 / TU-63: the entry step is done by any committed name (Prompt 225)')
  assert(!rule(entryDone, empty, empty) && !rule(entryDone, empty, { ...empty, entryName: '   ' }) && rule(entryDone, empty, { ...empty, entryName: 'Experiment 1' }) && rule(entryDone, empty, { ...empty, entryName: 'Lysate, 30 min' }) && rule(entryDone, empty, { ...empty, entryName: 'Exp' }) && !rule(entryDone, { ...empty, entryName: 'Exp' }, { ...empty, entryName: 'Exp' }), 'TU-63: any non-empty name after an empty start counts; going back to a done entry step does not jump on')
  assert(!rule({ kind: 'toolChosen' }, empty, empty) && rule({ kind: 'toolChosen' }, empty, { ...empty, toolChoices: 1 }) && !rule({ kind: 'toolChosen' }, empty, { ...empty, toolLists: 1 }), 'TU-49: a shape chosen counts; the list only opening does not')
  assert(!rule({ kind: 'finishOption' }, empty, empty) && rule({ kind: 'finishOption' }, empty, { ...empty, finishOptions: 1 }), 'TU-48: a pressed Finish option counts')
  assert(!rule(labelActin, empty, empty), 'TU-33: an empty name at the start is not done (the step does not skip itself)')
  assert(!rule(labelActin, empty, { ...empty, proteinName: 'A' }) && !rule(labelActin, empty, { ...empty, proteinName: 'GAPDH' }), 'TU-33: `A` alone or another name does not finish the step')
  assert(rule(labelActin, empty, { ...empty, proteinName: 'Actin' }) && rule(labelActin, empty, { ...empty, proteinName: ' actin ' }), 'TU-33: `Actin` committed after the empty start is done')

  const figure: TutorialDone = { kind: 'figureCellFilled' }
  assert(!rule(figure, base, base), 'figure: no filled cell')
  assert(rule(figure, { ...base, filledCells: 0 }, { ...base, filledCells: 1 }), 'figure: a crop in a cell that was empty at the start')
  assert(!rule(figure, { ...base, filledCells: 1 }, { ...base, filledCells: 1 }), 'figure: a crop already there does not count')

  const save: TutorialDone = { kind: 'saveEvent' }
  assert(!rule(save, { ...base, saves: 1 }, { ...base, saves: 1 }) && rule(save, { ...base, saves: 1 }, { ...base, saves: 2 }), 'save: a finished save is new since the start')
  const verify: TutorialDone = { kind: 'verifyShown' }
  assert(!rule(verify, { ...base, verifies: 3 }, { ...base, verifies: 3 }) && rule(verify, { ...base, verifies: 3 }, { ...base, verifies: 4 }), 'verify: a shown result is new since the start')

  // Prompt 200 (TU-13, TU-14): a package file, the ladder tool and pick, a placed size on the ladder picture, a crop on it
  const pkg: TutorialDone = { kind: 'packageFile' }
  assert(!rule(pkg, { ...base, packages: 1 }, { ...base, packages: 1 }) && rule(pkg, { ...base, packages: 0 }, { ...base, packages: 1 }), 'package: a file new since the start (an old one does not count)')
  const tool: TutorialDone = { kind: 'ladderTool' }
  assert(!rule(tool, { ...base, ladderTools: 2 }, { ...base, ladderTools: 2 }) && rule(tool, { ...base, ladderTools: 2 }, { ...base, ladderTools: 3 }), 'ladder tool: chosen since the start')
  const pick: TutorialDone = { kind: 'ladderPick' }
  assert(!rule(pick, base, base) && rule(pick, { ...base, ladderPicks: 0 }, { ...base, ladderPicks: 1 }), 'ladder pick: a ladder chosen since the start')
  const markRule: TutorialDone = { kind: 'ladderMark' }
  assert(!rule(markRule, { ...base, ladderMarks: 7 }, { ...base, ladderMarks: 7 }) && rule(markRule, { ...base, ladderMarks: 7 }, { ...base, ladderMarks: 8 }), 'ladder mark: one more size placed than at the start')
  // Prompt 212 (TU-35, TU-36): two new marks; the panel's Done; an image set opened
  const twoMarks: TutorialDone = { kind: 'ladderMark', count: 2 }
  assert(!rule(twoMarks, { ...base, ladderMarks: 0 }, { ...base, ladderMarks: 1 }) && rule(twoMarks, { ...base, ladderMarks: 0 }, { ...base, ladderMarks: 2 }), 'ladder mark: count 2 needs two new marks')
  const ladderDone: TutorialDone = { kind: 'ladderDone' }
  assert(!rule(ladderDone, { ...base, ladderDones: 1 }, { ...base, ladderDones: 1 }) && rule(ladderDone, { ...base, ladderDones: 1 }, { ...base, ladderDones: 2 }), 'ladder Done: pressed since the start')
  const setOpened: TutorialDone = { kind: 'setOpened' }
  assert(!rule(setOpened, base, base) && rule(setOpened, { ...base, setOpens: 0 }, { ...base, setOpens: 1 }), 'set opened: a set opened since the start')
  // Prompt 201 (TU-15, TU-16): the crop shapes, the adjusted crop, Quantify on, regions, a background, a chart
  const twoLine: TutorialDone = { kind: 'cropShape', tool: 'twoLineRect' }
  assert(!rule(twoLine, { ...base, cropTools: { lineCrop: 0, twoLineRect: 1, rectangle: 0 } }, { ...base, cropTools: { lineCrop: 0, twoLineRect: 1, rectangle: 0 } }) && rule(twoLine, { ...base, cropTools: { lineCrop: 0, twoLineRect: 1, rectangle: 0 } }, { ...base, cropTools: { lineCrop: 0, twoLineRect: 2, rectangle: 0 } }), '2-Line Area: a new twoLineRect crop only')
  assert(!rule(twoLine, base, { ...base, cropTools: { lineCrop: 1, twoLineRect: 0, rectangle: 0 } }), 'a Band Select crop does not finish the 2-Line Area step')
  const geom: TutorialDone = { kind: 'cropGeometry' }
  assert(rule(geom, { ...base, lastShapeId: 'a', lastShapeGeometry: '{"x":1}' }, { ...base, lastShapeId: 'a', lastShapeGeometry: '{"x":2}' }), 'adjust: the same crop, a new geometry')
  assert(!rule(geom, { ...base, lastShapeId: 'a', lastShapeGeometry: '{"x":1}' }, { ...base, lastShapeId: 'b', lastShapeGeometry: '{"x":2}' }), 'adjust: a newly drawn crop is not an adjustment')
  assert(!rule(geom, { ...base, lastShapeId: '', lastShapeGeometry: '' }, { ...base, lastShapeId: 'a', lastShapeGeometry: '{"x":2}' }), 'adjust: no crop at the start is not an adjustment')
  const qOn: TutorialDone = { kind: 'quantOn' }
  assert(!rule(qOn, { ...base, quantOns: 1 }, { ...base, quantOns: 1 }) && rule(qOn, { ...base, quantOns: 1 }, { ...base, quantOns: 2 }), 'Quantify: turned on since the start')
  const qRegions: TutorialDone = { kind: 'quantRegions', count: 8 }
  assert(!rule(qRegions, { ...base, quantRegions: 7 }, { ...base, quantRegions: 7 }) && !rule(qRegions, { ...base, quantRegions: 2 }, { ...base, quantRegions: 7 }) && rule(qRegions, { ...base, quantRegions: 7 }, { ...base, quantRegions: 8 }), 'regions: eight or more, and more than at the start')
  assert(rule(qRegions, { ...base, quantRegions: 1 }, { ...base, quantRegions: 9 }), 'regions: more than eight is done too')
  const qBg: TutorialDone = { kind: 'quantBackground' }
  assert(!rule(qBg, { ...base, quantBackgrounds: 1 }, { ...base, quantBackgrounds: 1 }) && rule(qBg, { ...base, quantBackgrounds: 0 }, { ...base, quantBackgrounds: 1 }), 'background: a Background region that was not there')
  const chart: TutorialDone = { kind: 'chartShape' }
  assert(!rule(chart, { ...base, chartShapes: 2 }, { ...base, chartShapes: 2 }) && rule(chart, { ...base, chartShapes: 2 }, { ...base, chartShapes: 3 }), 'chart: a chart shape made since the start')
  const ladderCrop: TutorialDone = { kind: 'ladderCrop' }
  assert(!rule(ladderCrop, { ...base, ladderCrops: 1 }, { ...base, ladderCrops: 1 }) && rule(ladderCrop, { ...base, ladderCrops: 1 }, { ...base, ladderCrops: 2 }), 'ladder crop: one more crop on the ladder picture')
}

function suggestionChecks(): void {
  // TU-9: the field's own source (`proteinName` = the starter list), typed `GAP`: GAPDH is the first suggestion, so Tab accepts it
  const ranked = rankCandidates('GAP', 3, [], COMMON_PROTEIN_NAMES)
  assert(ranked.length > 0 && ranked[0].text === 'GAPDH', `GAP offers GAPDH first (got ${ranked.slice(0, 3).map((c) => c.text).join(', ')})`)
  // the sample's own name does not hide it
  const withSample = rankCandidates('GAP', 3, [{ text: 'Actin', count: 1, lastUsedAt: '2026-12-01T00:00:00.000Z' }], COMMON_PROTEIN_NAMES)
  assert(withSample[0]?.text === 'GAPDH', 'the sample library name does not push GAPDH down')
  // Prompt 211 (TU-33): typed `A`, the sample library's own `Actin` is the first row (a library name ranks above the starter list); the starter list's `β-actin` does not start
  // with `a` (it starts with `β`), so it is not offered for `A`: the tour's `Actin` row comes from the library, and the text names `Actin`
  const forA = rankCandidates('A', 1, [{ text: 'Actin', count: 1, lastUsedAt: '2026-12-01T00:00:00.000Z' }], COMMON_PROTEIN_NAMES)
  assert(forA[0]?.text === 'Actin' && forA[0].source === 'library', `TU-33: A offers the library's Actin first (got ${forA.slice(0, 3).map((c) => c.text).join(', ')})`)
  assert(!rankCandidates('A', 1, [], COMMON_PROTEIN_NAMES).some((c) => c.text === 'β-actin'), 'TU-33: the starter list alone does not offer β-actin for A')
}

// Prompt 204 (TU-18..TU-20): every action step declares what it accepts and has a done rule; a card-only step has neither; a canonical result is named
function strictChecks(): void {
  for (const flow of TUTORIAL_FLOWS) {
    for (const step of flow.steps) {
      const where = `${flow.id}/${step.id}`
      if (step.cardOnly === true) {
        assert(step.expect === undefined && step.done === undefined && step.canonical === undefined, `${where}: a card-only step has no expect, done or canonical`)
        continue
      }
      // Prompt 211 (TU-33): the one action step without a done rule is a callouts step that ends the tour with `›` (basics `Finish`: a done rule would end the tour as soon as
      // the menu opened, before the callouts could be read)
      assert(step.done !== undefined || (step.callouts !== undefined && step.callouts.length > 0 && flow.steps[flow.steps.length - 1] === step), `${where}: an action step has a done rule (TU-20)`)
      assert(step.expect !== undefined && step.expect.length > 0, `${where}: an action step names the presses it accepts (TU-18)`)
      for (const entry of step.expect ?? []) {
        assert(entry.zone !== undefined || entry.selector !== undefined, `${where}: an expect entry names a zone or a selector`)
        assert(entry.radius === undefined || entry.radius > 0, `${where}: a radius is positive`)
        assert(entry.drag !== true || entry.at !== undefined, `${where}: a drag entry names its start point`)
      }
    }
  }
  assert(TUTORIAL_FLOWS.flatMap((f) => f.steps).filter((s) => s.canonical !== undefined).length >= 10, 'the planned results are named on the action steps of the tours')
  assert(nextTutorialFlow('basics')?.id === 'files' && nextTutorialFlow('files')?.id === 'drawing' && nextTutorialFlow('reviewing')?.id === 'review' && nextTutorialFlow('review') === null, 'Start all: each tour hands over to the next one in the picker order, the last (Prompt 311: `review`) hands over to none')
  // Prompt 219 (spec Rev 301 TU-50, replaces TU-36): the files tour is second in the picker order, twelve steps; its own checks are in verify-tutorial-files
  // (this test asserted the four-step TU-36 tour, which TU-50 replaces on purpose)
  const files = tutorialFlowFor('files')
  assert(TUTORIAL_FLOWS[1].id === 'files' && files.title === 'Files and folders' && files.steps.length === 13, 'the files tour is second in the picker order, titled Files and folders, thirteen steps (Prompt 226: combined)')
  assert(files.steps.every((s) => s.canonical === undefined), 'files: no step makes a stored result, so none names a canonical result')
  assert(files.steps.filter((s) => s.cardOnly !== true).every((s) => (s.expect ?? []).length > 0 && s.allow.length > 0), 'files: every action step names the presses it accepts and its zone')
  assert(files.steps[files.steps.length - 1].prepare === 'sourceCrop' && files.steps[files.steps.length - 1].target === 'crop-browser', 'files: the last Go to source starts with its crop card on screen')
  assert(TUTORIAL_START_ALL === 'Start all' && TUTORIAL_NEXT_TOUR('Drawing regions') === 'Next tour: Drawing regions', 'the picker footer and the next tour are named')
  assert(TUTORIAL_UNDO_REFUSED === 'Not during the tutorial' && !TUTORIAL_ALWAYS_ALLOWED.includes('library-switch'), 'undo is refused in words; the Library button is not always live')
}

try {
  strictChecks()
  flowChecks()
  ruleChecks()
  suggestionChecks()
  console.log('verify-tutorial-flows: all checks passed')
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
}
