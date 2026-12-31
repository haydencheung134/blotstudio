// Prompt 181 (spec Rev 277 TU-2) - the tutorial's steps. Each step names the real control it points at (`data-tutorial="<target>"` on that element) and what
// the shell does when the step starts, so any step can be started on its own: the sample library already holds what the earlier steps would have made.
// Prompt 198 (spec Rev 297 TU-7, TU-10): tours (flows) are data - id, title, one line and steps; a step has a `done` rule read from the app (tutorialProgress.ts).
// Prompt 200 (TU-12..TU-14): three tours - `The basics` (5 steps; Verify moved to Reviewing), `Molecular weight ladder` and `Reviewing` (Prompt 212: no tour is optional).
// Prompt 204 (spec Rev 298 TU-18..TU-20): STRICT input. An action step declares `expect` (the presses that reach the app, see TutorialExpect) and, where it makes a
// result, `canonical` (main replaces the user's result with the tour's predefined one when the step is done; main/tutorial/sampleActions.ts). A card-only step
// says so with `cardOnly` and has neither.
import { settingsTabTarget } from './settingsPages'
import type { TutorialDone } from './tutorialProgress'
import type { TutorialEnsureKind } from './libraryTypes'
import type { DemoAction, DemoMenu, DemoPoint, DemoShapeTool } from './tutorialDemo'
import {
  sampleBandCentre, sampleLaneBand, sampleLineWidthPoint, sampleRectangleRows, sampleRowLine, sampleRowRect, SAMPLE_ADJUST, SAMPLE_BACKGROUND, SAMPLE_BLOT_HEIGHT, SAMPLE_BLOT_WIDTH, SAMPLE_ROW_A, SAMPLE_ROWS_B, SAMPLE_ROWS_H,
  SAMPLE_TURN_DEG, SAMPLE_TURN_SIDEWAYS, samplePoint, SAMPLE_CROP_PROTEIN, SAMPLE_LADDER_BAND_FRACTIONS, SAMPLE_LADDER_NAME, SAMPLE_LADDER_TILT_DEG, SAMPLE_LADDER_TILT_MIN_DEG, SAMPLE_FOLDER_NAME, SAMPLE_FOLDER_PROTEIN, SAMPLE_FIGURE_TITLE, SAMPLE_SET_NAME, SAMPLE_SET_CHANNEL_NAMES, SAMPLE_SINGLE_NAME } from './tutorialSample'
export const TUTORIAL_TARGET_ATTRIBUTE = 'data-tutorial'

// step ids are unique inside their tour (the basics ids are the ones the tests and the session have always used)
export type TutorialStepId = string
// what the shell does when a step starts (see TutorialOverlay): show the Import strip at the sample files, open a sample image (and select its crop), open the
// sample figure, or open Settings at Export
// (Prompt 186: `Verify passport` moved there from the Gallery toolbar)
// Prompt 201: `drawingCrop` makes sure the second blot has a crop to adjust; `quantOpen` opens the first blot with Quantify off; `quantOn` opens it with Quantify on;
// `quantRegion` / `quantLanes` make sure it has one region / one region per lane first. Quantify on or off is requested after the picture opens (App).
// Prompt 200: `openReviewFigure` makes sure the sample figure has a crop first (through the real insert); `saveAndOpenSettings` also saves the figure to the library
// when no picture was saved yet (the real Finish path); the ladder prepares open the ladder picture, arm the Ladder tool, choose its ladder, or make its marks.
export type TutorialPrepare =
  | 'importSampleFiles'
  | 'openUncroppedBlot'
  | 'selectSampleCrop'
  | 'selectSampleCropEntry' // Prompt 218 (TU-48): the sample crop is selected with its entry name EMPTY (the entry step)
  | 'openSampleFigure'
  | 'openSettingsExport'
  | 'openReviewFigure'
  | 'saveAndOpenSettings'
  | 'openLadderBlot'
  | 'ladderSizes'
  | 'ladderMarking'
  | 'ladderMarks'
  | 'drawingCrop'
  | 'quantOpen'
  | 'quantOn'
  | 'quantRegion'
  | 'quantTwo' // Prompt 226 (TU-66): Quantify on, two Signal regions (lanes 1 and 2) on the first blot: the second copy step starts so
  | 'quantLanes'
  | 'quantNumbers' // Prompt 204: the planned regions of steps 1 to 3 (lanes and the Background), for the numbers and chart steps
  | 'sourceCrop' // Prompt 206 (TU-22): a crop on the folder's picture (made once), and the My Figures tab that shows the crop cards
  | 'filesTree' // Prompt 219 (TU-50): the Import and Label tab with Spill off (the library tree shows its folders)
  | 'filesLibrary' // Prompt 219 (TU-50): the Import and Label tab (Spill as the user left it)
  | 'openSampleSet' // Prompt 219 (TU-50): Spill off and `Sample set F` open (its channels in the inspector)
  | 'sourceGallery' // Prompt 219 (TU-50): the sample figure holds its crop and the Gallery tab is shown
  | 'ladderFigure' // Prompt 220 (TU-52): the ladder's marks and planned crop, an EMPTY `Ladder figure` (made once), open in My Figures (the showcase step)
  // Prompt 311 (spec Rev 338 TU-R1): the `Review a figure` tour runs in the sample REVIEW PACKAGE (view-only), so its preparations write nothing: the Gallery tab, the
  // package's figure open in My Figures, the sample crop's source blot open on the canvas
  | 'reviewGallery'
  | 'reviewFigure'
  | 'reviewSource'
  | 'none'

// the sample file the import step imports (the sample library's own name for it)
// Prompt 201 (TU-16): an `allow` name that lets Alt+1 / Alt+2 through (no element carries it; the spotlight reads it for the two keys only)
export const TUTORIAL_QUANT_KEYS = 'quant-keys'
// Prompt 226 (TU-65, FL-4): the top bar's Gallery tab button (its `data-tutorial` name)
export const TUTORIAL_GALLERY_TAB = 'tab-gallery'
// Prompt 211 (TU-33): the registered demo area of the Sample figure's merged middle cell (FigureGridCanvas finds it from the figure's data: a cell in a merge group)
export const TUTORIAL_MERGED_CELL = 'merged-cell'
// Prompt 227 (spec Rev 302 TU-67): a registered area round the LEFT alignment handle of the crop in that merged cell: a square as wide as the cell, centred on the handle, so a
// point's y share above the centre is a rise in cell widths (the ladder figure step's handle drag: tan(angle) of the width turns the window by the angle)
export const TUTORIAL_MERGED_HANDLE = 'merged-cell-left-handle'

export const TUTORIAL_IMPORT_FILE = 'Sample blot C.png'
// Prompt 200 (TU-14): the ladder picture's file name (the sample library imports it up front)
export const TUTORIAL_LADDER_FILE = 'Sample blot E (ladder).png'

// Prompt 204 (TU-18): one press the step accepts. `zone` is a data-tutorial value the press must be inside (a menu or picker that is a portal counts when its own
// element is in the zone); `selector` narrows it to an element (with no `zone`, the selector alone decides: a row of a picker list). `at` is the point the press
// must start within `radius` px of (the expected start of a drag, or the expected click); `drag` marks the press that starts a drag (a ring shows `at`, and the
// hint says `Start at the ring`).
export interface TutorialExpect {
  zone?: string
  selector?: string
  at?: DemoPoint
  radius?: number
  drag?: boolean
  // Prompt 211 (TU-33): where a drag is to END, as a demo zone name (a registered area such as `merged-cell`). The press itself is judged by the entry; the drop is not
  // refused by position (an HTML5 drop has no press to refuse): the step's `canonical` result moves a crop dropped elsewhere into this place.
  drop?: string
  // Prompt 212 (TU-35, TU-37): presses in ORDER - an entry with `order` n is live only after n ordered presses of the step were accepted (the ladder's first band,
  // then its second); `beforeFill` / `afterFill` - live only before / after the step's `fill` was written (the two marks, then `Done`); `alt` - the press must hold
  // the Alt key (an Alt-drag duplicate)
  order?: number
  beforeFill?: boolean
  afterFill?: boolean
  alt?: boolean
  // Prompt 226 (TU-66): a press accepted like any other but with no press circle of its own (the second copy step accepts a drag from lane 1 as well as from lane 2)
  quiet?: boolean
  // Prompt 227 (spec Rev 302 TU-67, L-1): the press circle at this entry's `at` stays a CIRCLE even where it lies on text (the ladder's row: the user asked for a circle there,
  // not the ring round the row TU-39 draws over text). Pressing anywhere on the entry's element is still accepted through a second entry without `at`.
  circle?: boolean
  // Prompt 217 (spec Rev 301 TU-39): a press on this entry is accepted (it counts: no hint, no orange border) but taken by the tutorial: it opens the named menu
  // (pinned) instead of running the control's own action (the basics' Finish step: a press on `Finish`, the main part of `Finish ▾`, opens its list and saves nothing)
  opens?: DemoMenu
  // Prompt 218 (TU-48): a press on this entry is a press on an option of the `Finish ▾` list (an element with `data-finish-entry`): it counts (the step's `finishOption` rule); a Copy
  // option runs for real (the app's own action), every other option is taken by the tutorial, which shows what it would do in a toast and does nothing else
  takes?: 'finishOption'
}
export const TUTORIAL_EXPECT_RADIUS = 24 // px (DEFAULT, spec TU-18)

// Prompt 212: the entries of a step's `expect` that are live now (see `order`, `beforeFill`, `afterFill`); pure, so the node test checks it
export function liveExpect(expect: readonly TutorialExpect[] | undefined, state: { filled: boolean; ordered: number }): readonly TutorialExpect[] | undefined {
  if (!expect) return expect
  return expect.filter((e) => (e.beforeFill !== true || !state.filled) && (e.afterFill !== true || state.filled) && (e.order === undefined || e.order === state.ordered))
}

// Prompt 204 (TU-18): the predefined result a step makes (main: sampleActions.ts `canonicalForStep`). Each one is idempotent: it sets what that step makes, nothing more.
export type TutorialCanonical =
  | 'basicsCrop'
  | 'basicsEntry'
  | 'basicsLabel'
  | 'basicsFigure'
  | 'drawTwoLine'
  | 'drawBandSelect'
  | 'drawRectangle'
  | 'drawAdjust'
  | 'drawTurn'
  | 'quantFirst'
  | 'quantTwo' // Prompt 226 (TU-66): the first two lanes' regions (the first copy step's planned result)
  | 'quantLanes'
  | 'quantBackground'
  | 'ladderMarks'
  | 'ladderCrop'
  | 'quantInvert' // Prompt 220 (spec Rev 301 TU-51, A-5): Quantify's Invert on for the first blot (the bands become peaks, the numbers positive)
  | 'ladderFigure' // Prompt 220 (TU-52): showcase state: the ladder crop in the Ladder figure's merged cell (its MW labels made beside it by the insertion)
  | 'ladderFigureHandle' // Prompt 220 (TU-52): showcase state: that cell's right alignment handle dragged inward (the crop's window grows; the labels follow)
// Prompt 217: every planned state, by name (main checks a showcase checkpoint against it)
export const TUTORIAL_CANONICALS: readonly TutorialCanonical[] = [
  'basicsCrop', 'basicsEntry', 'basicsLabel', 'basicsFigure', 'drawTwoLine', 'drawBandSelect', 'drawRectangle', 'drawAdjust', 'drawTurn', 'quantFirst', 'quantTwo', 'quantLanes', 'quantBackground', 'ladderMarks', 'ladderCrop', 'quantInvert', 'ladderFigure', 'ladderFigureHandle'
]

export interface TutorialStep {
  id: TutorialStepId
  title: string
  target: string // the `data-tutorial` value of the control the arrow points at; '' = a card with no control (Prompt 200, TU-13 step 4)
  // Prompt 187 (TU-5): the `data-tutorial` values of the regions that stay live while this step is up (the target, and what the step acts on); everything else is dimmed and
  // does nothing. TUTORIAL_ALWAYS_ALLOWED regions are live in every step. Prompt 204: the presses are limited to `expect` (a step that has one).
  allow: readonly string[]
  // TU-4: show the one line of supported file types under the text (built from the importer's own lists, never typed)
  supportedTypes?: boolean
  prepare: TutorialPrepare
  text: string
  // Prompt 198 (TU-7): the result that moves the step on by itself. Absent = the step moves on with `›` (Prompt 200: the card-only step, and the ladder's first step)
  done?: TutorialDone
  // Prompt 199 (TU-11): the demonstration cursor's actions (shared/tutorialDemo.ts); shown once, then `Show me again`. Points name zones of the step's own control.
  demo?: readonly DemoAction[]
  // Prompt 204 (TU-18): the presses that reach the app while the step is up (any entry accepts a press). An action step must have one.
  expect?: readonly TutorialExpect[]
  // Prompt 204 (TU-18): the predefined result main writes when the step is done (it replaces the user's result). Absent = the step makes no result.
  canonical?: TutorialCanonical
  // Prompt 204: a step that asks for no action (it only reads a card); it has no `expect`, `done` or `canonical`
  cardOnly?: boolean
  // Prompt 210 (spec Rev 300 TU-32): a card-only step may point at several things at once: one dotted arrow from the card to each target and a short label beside it
  // (12 px or larger, at most about 40 characters). Such a step needs no demo. Prompts 211-212 add the first ones.
  callouts?: readonly TutorialCallout[]
  // Prompt 211 (TU-33): px under the control that the card keeps clear (the label field's suggestion list opens there, and the card must not hide the rows to pick from)
  keepClearBelow?: number
  // Prompt 212 (TU-35): part of the result is made FOR the user while the step is up: when `when` is met (new since the step's start), main writes the `ensure`
  // preparation (the ladder's other five marks); the step's own `done` rule still ends it (the user's `Done`)
  fill?: { when: TutorialDone; ensure: TutorialEnsureKind }
  // Prompt 227 (spec Rev 302 TU-67, L-4): a step in TWO parts. Part 1 ends when `fill.when` is met (its fill is written); part 2 then has a demo of its own, `fillDemo`, which
  // plays like a step's first demo (after its control is found, held for its first play, TU-60, three plays, `Show me again`); its press circles are numbered from 1 again.
  // `fillSelects` names a registered figure-cell area (`merged-cell`) that is selected when the fill is written, so the cell's alignment handles show for part 2.
  fillDemo?: readonly DemoAction[]
  fillSelects?: string
  // Prompt 212 (TU-36, A-1): the item a refused press is pointed to - the card's hint says `Select <hintSelect>` (absent: the usual hint)
  hintSelect?: string
  // Prompt 226 (TU-66, P-8): boxes (a zone, optionally one element in it) the card keeps clear of, however big they are (the Quantify results table)
  keepClear?: readonly DemoPoint[]
  // Prompt 217 (spec Rev 301 TU-41): text links on the card to other tours; a press starts that tour at its first step, asking nothing (Prompts 218-220 add them)
  links?: readonly TutorialLink[]
  // Prompt 218 (TU-49): the Crop shape this step starts with ALREADY chosen on the open picture (the user draws at once), or `null` = no shape chosen (a step that edits a drawn shape).
  // Absent = the step leaves the tool as it is. Prompt 220 (TU-51): in the Quantification tour it is the Region shape (armed the same way).
  arm?: DemoShapeTool | null
  // Prompt 224 (spec Rev 302 TU-57): every name the step's text puts in backticks, and what it is on screen: `at` = the thing it names (pointed at - a press circle, a
  // callout or a ring of its own - and never shaded while the step is up); `at: null` = a word that is not a thing on screen (a name to type, a key, a state).
  // A node test checks that each backticked name of the text is listed here (the card's own `‹ › Next` need no entry).
  shows?: readonly TutorialShow[]
  // Prompt 224 (spec Rev 302 TU-68): presses that are free on a card-only step (it accepts none otherwise), with the reason. Even in these zones only harmless presses pass:
  // a single left press; no double press, right press, drag, delete, rename, move, import or library change, and no key.
  freePresses?: { zones: readonly string[]; reason: string }
}

// Prompt 224 (TU-57): one backticked name of a step's text and the thing on screen it names (null = not a thing on screen)
export interface TutorialShow {
  name: string
  at: DemoPoint | null
}

// Prompt 217 (TU-41): a link to another tour (its id) and the link's words
export interface TutorialLink {
  tour: string
  text: string
}

// Prompt 210 (TU-32): one callout: the thing it points at (a zone, optionally one element inside it; its whole box) and its label
export interface TutorialCallout {
  at: DemoPoint
  label: string
}
export const TUTORIAL_CALLOUT_MAX_CHARS = 40

export interface TutorialFlow {
  id: string // stored in the session; never changes
  title: string
  summary: string // one line, shown in the start list
  optional?: boolean // Prompt 200 (TU-12): marked `optional` in the start list
  steps: readonly TutorialStep[]
  finishedLinks?: readonly TutorialLink[] // Prompt 217 (TU-41): links on the finished card (`You finished ...`)
  noCardArrow?: boolean // Prompt 219 (spec Rev 301 TU-50, C-24): no step of this tour draws an arrow from the card (callout arrows run from their labels)
}

// Prompt 204 (TU-18): the sample's planned places, in image pixels (the sample blots are 480 x 320; the lanes are 60 px wide) - see sampleActions.ts for their use
export const PLANNED_IMAGE_CANVAS = '.bs-image-canvas-stack'
// Prompt 209 (SL-1): x / y are fractions of the BLOT; the picture has wide empty margins, so `samplePoint` (shared/tutorialSample.ts) maps them to the picture
const stack = (x: number, y: number): DemoPoint => ({ zone: 'image-canvas', selector: PLANNED_IMAGE_CANVAS, x: samplePoint(x), y: samplePoint(y) })
const canvasAt = (x: number, y: number, drag = false, radius?: number): TutorialExpect => ({ zone: 'image-canvas', selector: PLANNED_IMAGE_CANVAS, at: stack(x, y), drag, radius })
const shapeRow = (tool: string): TutorialExpect => ({ selector: `[data-tool-row="${tool}"]` })
// Prompt 218 (TU-49): the three shape rows of the Crop list: a Drawing step accepts a press on any of them (a switch is never refused); the step is done only by its own shape
// Prompt 225 (TU-64, P-1): a press on the Crop button itself is accepted on a shape step too (it opens the list; the step is still done only by its own shape)
const SHAPE_ROWS: readonly TutorialExpect[] = [shapeRow('twoLineRect'), shapeRow('lineCrop'), shapeRow('rectangle')]
const CROP_BUTTON: TutorialExpect = { zone: 'crop-tool' }
const ALL_SHAPE_ROWS: readonly TutorialExpect[] = [...SHAPE_ROWS, CROP_BUTTON]
const CROP_ENTRY_POINT: DemoPoint = { zone: 'crop-tool', selector: '.bs-tool-picker__entry' }
const rowPoint = (tool: string): DemoPoint => ({ zone: 'document', selector: `[data-tool-row="${tool}"]` })
// Prompt 224 (spec Rev 302 TU-57): what a step's text names, and where it is (null: not a thing on screen - a word to type, a key, a folder name)
const named = (name: string, at: DemoPoint | null): TutorialShow => ({ name, at })
const ZONE = (zone: string, selector?: string): DemoPoint => (selector === undefined ? { zone } : { zone, selector })

// Prompt 216 (SL-3 to SL-6): every point below is DERIVED from the sample's band geometry (shared/tutorialSample.ts), the rows the pictures are drawn from, so a demo
// drag or an expected press can never start in the middle of a band or cut one off. Blot fractions; `stack` maps them into the picture.
// Prompt 225 (TU-63, B-1): the basics crop is a 2-Line Area along the first row of blot B: dot 1 just left of the first band, dot 2 just right of the last band (both on the row's
// centre line), dot 3 beside dot 2 at the area's half-width (band half-height + the SL-5 margin, and the smile)
const BASICS_LINE = sampleRowLine(SAMPLE_ROWS_B[0])
const BASICS_WIDTH = sampleLineWidthPoint(BASICS_LINE)
const THICK_LINE = sampleRowLine(SAMPLE_ROWS_H[0])
const THICK_WIDTH = sampleLineWidthPoint(THICK_LINE)
const THIN_LINE = sampleRowLine(SAMPLE_ROWS_H[1])
const LEVEL = sampleRectangleRows(SAMPLE_ROWS_H[2])
const LEVEL_MID_X = (LEVEL.shape.x0 + LEVEL.shape.x1) / 2
const LEVEL_ADJUSTED_MID_Y = (LEVEL.adjusted.y0 + LEVEL.adjusted.y1) / 2
// Prompt 225 (TU-64, B-3): the Turn step drags the right-hand handle straight up. The real handle turns the box about the OPPOSITE (left) edge's middle, so a rise of
// (box length) x tan(angle) turns it by exactly SAMPLE_TURN_DEG, anticlockwise (the rotation the planned result has: plannedShapes.ts RECT_TURNED). The demo path is made from
// the planned angle, so the two can never disagree.
// Prompt 248 (A-3): the handle also travels SAMPLE_TURN_SIDEWAYS of the blot's width to the left, so the rise is that of the SHORTER length from the left edge
const TURN_DEMO_DX = SAMPLE_TURN_SIDEWAYS
const TURN_DEMO_RISE = (((LEVEL.adjusted.x1 - LEVEL.adjusted.x0) - TURN_DEMO_DX) * SAMPLE_BLOT_WIDTH * Math.tan((SAMPLE_TURN_DEG * Math.PI) / 180)) / SAMPLE_BLOT_HEIGHT
const QUANT_FIRST = sampleRowRect(SAMPLE_ROW_A, sampleLaneBand(0))
const QUANT_BAND = (lane: number): { x: number; y: number } => sampleBandCentre(SAMPLE_ROW_A, lane)

// Prompt 211 (TU-33): one callout per entry of the `Finish ▾` menu, in the menu's order (finishMenu.ts), each with a short line (at most 40 characters) of what it does
const finishEntry = (id: string): DemoPoint => ({ zone: 'document', selector: `[data-finish-entry="${id}"]` })
export const TUTORIAL_FINISH_CALLOUTS: readonly TutorialCallout[] = [
  // Prompt 284 (K-12): the menu now starts with `Save to library`, then `Copy` and `Save as`, in the format chosen in the row above them
  { at: finishEntry('saveLibrary'), label: 'Save in your library, with passport' },
  { at: finishEntry('copyImage'), label: 'Copy it, in the format chosen above' },
  { at: finishEntry('saveElsewhere'), label: 'Save as a file, in a folder you choose' },
  { at: finishEntry('createPackage'), label: 'Make a file for a reviewer' },
  { at: finishEntry('share'), label: 'Share an editable copy' }, // SH-1 (Prompt 273)
  { at: finishEntry('savePassport'), label: 'Get the full Figure Passport' },
  { at: finishEntry('exportOpenBlot'), label: 'An open package for a data repository' }, // OB-D1 (Prompt 300)
  { at: finishEntry('exportInteractive'), label: 'One page anyone can open and check' },
  { at: finishEntry('copyLegend'), label: "Copy the figure's legend text" }
]
// Prompt 218 (TU-48): the options of `Finish ▾` that run for real in the tour (they only write the clipboard); every other option shows its toast and does nothing else
export const TUTORIAL_FINISH_REAL: readonly string[] = ['copyImage', 'copyLegend']
export const TUTORIAL_FINISH_TOASTS: Readonly<Record<string, string>> = {
  saveLibrary: 'In your own library this would save the figure to Figures and its passport to passports in your library folder.', // Prompt 311 (TU-P1)
  saveElsewhere: 'In your own library this would save the figure to a folder you choose.',
  createPackage: 'In your own library this would make a review package for a reviewer.',
  share: 'In your own library this would make a share folder: an editable copy for someone with their own library.',
  savePassport: 'In your own library this would write the full Figure Passport.',
  exportOpenBlot: 'In your own library this would write an Open Blot package: the figure, its raw data and a page to check it, for a data repository.',
  exportInteractive: 'In your own library this would write the interactive figure: one HTML file anyone can open to look under every panel.'
}
// Prompt 218 (TU-48): the entry name the basics' entry step asks for, and the three examples its card shows (the name tells crops apart)
export const TUTORIAL_ENTRY_NAME = 'Experiment 1'
export const TUTORIAL_ENTRY_EXAMPLES: readonly string[] = ['Experiment 1', 'Lysate, 30 min LPS', '2026-12-01 HeLa']

const BASICS_STEPS: readonly TutorialStep[] = [
  {
    // Prompt 211 (TU-33): a card-only first step, like finding a file in any program: nothing to press, two callouts at the Import strip's folder bar and its file list
    id: 'folder',
    title: 'Find your folder',
    target: 'import-strip',
    prepare: 'importSampleFiles',
    allow: ['import-strip'],
    cardOnly: true,
    callouts: [
      { at: { zone: 'import-strip', selector: '.bs-import-strip-pathbar' }, label: 'Your folders' },
      { at: { zone: 'import-strip', selector: '.bs-import-strip-listing' }, label: 'Files in the folder' }
    ],
    text: 'Find your folder in the Import strip, or drag files in from your computer. Nothing to press here: use `Next`.'
  },
  {
    id: 'import',
    shows: [named(TUTORIAL_IMPORT_FILE, ZONE('import-strip', `.bs-filenav-entry-name[title="${TUTORIAL_IMPORT_FILE}"]`)), named('Import', ZONE('import-strip', '.bs-import-strip-footer .bs-filenav-btn--primary'))],
    title: 'Import a blot',
    target: 'import-strip',
    prepare: 'importSampleFiles',
    allow: ['import-strip', 'file-tree'],
    supportedTypes: true,
    done: { kind: 'importFile', fileName: TUTORIAL_IMPORT_FILE },
    expect: [
      { zone: 'import-strip', selector: `.bs-filenav-entry-name[title="${TUTORIAL_IMPORT_FILE}"]` },
      { zone: 'import-strip', selector: '.bs-import-strip-footer .bs-filenav-btn--primary' }
    ],
    demo: [
      { do: 'move', to: { zone: 'import-strip', selector: `.bs-filenav-entry-name[title="${TUTORIAL_IMPORT_FILE}"]` } },
      { do: 'click' },
      { do: 'move', to: { zone: 'import-strip', selector: '.bs-import-strip-footer .bs-filenav-btn--primary' } },
      { do: 'click' }
    ],
    text: `Select \`${TUTORIAL_IMPORT_FILE}\` and press \`Import\`, or drag it onto the tree.`
  },
  {
    id: 'crop',
    shows: [named('Sample blot B', ZONE('image-canvas')), named('Crop', ZONE('crop-tool'))],
    title: 'Draw a crop',
    target: 'crop-tool',
    prepare: 'openUncroppedBlot',
    allow: ['crop-tool', 'image-canvas'],
    arm: 'twoLineRect', // Prompt 225 (TU-63): 2-Line Area is already chosen, so the circles are the gesture's own: 1 press, 2 release, 3 click
    done: { kind: 'cropCount' },
    canonical: 'basicsCrop',
    // the sample image is blot B; Prompt 216: the drag goes round the whole first band row (tilted, smiling; every band, ends included), derived from the row's geometry
    // Prompt 225 (TU-63, B-1): one gesture at the user's three dots: PRESS at dot 1 (left of the first band, on the row's centre line), DRAG along the band centres and RELEASE
    // at dot 2 (right of the last band, same line), then MOVE to dot 3 (the area's half-width beside dot 2) and CLICK: circles 1, 2, 3
    expect: [{ zone: 'crop-tool' }, canvasAt(BASICS_LINE.left.x, BASICS_LINE.left.y, true), canvasAt(BASICS_WIDTH.x, BASICS_WIDTH.y)],
    demo: [
      { do: 'drag', from: stack(BASICS_LINE.left.x, BASICS_LINE.left.y), to: stack(BASICS_LINE.right.x, BASICS_LINE.right.y), shape: 'twoLineRect', endMark: true },
      { do: 'move', to: stack(BASICS_WIDTH.x, BASICS_WIDTH.y) },
      { do: 'click' }
    ],
    // Prompt 218 (TU-41, C-8): the other shapes are one link away
    links: [{ tour: 'drawing', text: 'More shapes: Drawing regions' }],
    text: '`Sample blot B` is open with `Crop` on. Press at 1, drag along the bands, let go at 2, then click 3.'
  },
  {
    // Prompt 218 (TU-48, C-20): the entry name first. It tells crops apart (an experiment number, a description, a date and sample); the card gives three examples and the user
    // types `Experiment 1`. The field starts empty (the step's start state has no name: the previous steps' results only); done when `Experiment 1` is committed.
    id: 'entry',
    shows: [...TUTORIAL_ENTRY_EXAMPLES.map((e) => named(e, null)), named('Enter', null)],
    title: 'Name the entry',
    target: 'entry-name',
    prepare: 'selectSampleCropEntry',
    allow: ['entry-name'],
    done: { kind: 'entryCommitted' }, // Prompt 225 (TU-63, B-2): any name the user types and commits finishes the step
    keepClearBelow: 190,
    canonical: 'basicsEntry',
    expect: [{ zone: 'entry-name' }, { selector: '.bs-suggest-list' }],
    // the letters appear IN the field (the list, when the library has matching entry names, opens under it as you type); Enter keeps the name
    demo: [
      { do: 'move', to: { zone: 'entry-name' } },
      { do: 'click' },
      { do: 'suggest', text: TUTORIAL_ENTRY_NAME, zone: 'entry-name' },
      { do: 'type', text: 'Enter' }
    ],
    text: `Click the name field and type any name, such as ${TUTORIAL_ENTRY_EXAMPLES.map((e) => `\`${e}\``).join(', ')}. Then press \`Enter\`.`
  },
  {
    id: 'label',
    shows: [named('A', null), named(SAMPLE_CROP_PROTEIN, ZONE('document', `.bs-suggest-option[data-suggest-text="${SAMPLE_CROP_PROTEIN}"]`)), named('Tab', null), named('Enter', null)],
    title: 'Label the crop',
    target: 'protein-name',
    prepare: 'selectSampleCrop',
    allow: ['protein-name'],
    // Prompt 211 (TU-33): the crop starts with NO name (the prepare clears it); the step is done only when the user's own typing and pick has committed `Actin`
    done: { kind: 'proteinCommitted', equals: SAMPLE_CROP_PROTEIN },
    keepClearBelow: 190,
    canonical: 'basicsLabel',
    expect: [{ zone: 'protein-name' }, { selector: '.bs-suggest-list' }],
    demo: [
      { do: 'move', to: { zone: 'protein-name' } },
      { do: 'click' },
      // Prompt 218 (TU-48, C-22): `A` appears IN the field and the real list opens in its real place under it; the cursor then moves aside (never over the list) and on to the `Actin` row
      { do: 'suggest', text: 'A' },
      { do: 'move', to: { zone: 'protein-name', x: 0.97, y: 0.15 } },
      { do: 'pick', row: { zone: 'document', selector: `.bs-suggest-option[data-suggest-text="${SAMPLE_CROP_PROTEIN}"]` }, fill: SAMPLE_CROP_PROTEIN },
      { do: 'type', text: 'Enter' }
    ],
    text: `Click the protein field and type \`A\`. Pick \`${SAMPLE_CROP_PROTEIN}\` from the list (click it, or press \`Tab\`), then press \`Enter\`.`
  },
  {
    id: 'figure',
    shows: [named(SAMPLE_FIGURE_TITLE, ZONE('figure-grid'))],
    title: 'Put the crop in a figure',
    target: 'crop-browser',
    prepare: 'openSampleFigure',
    allow: ['crop-browser', 'figure-grid'],
    done: { kind: 'figureCellFilled' },
    canonical: 'basicsFigure',
    // Prompt 211 (TU-33): the crop goes into the figure's merged middle cell (the blank figure's first crop cell, found from the figure's data: area `merged-cell`)
    expect: [{ zone: 'crop-browser', selector: '.bs-crop-browser-item', at: { zone: 'crop-browser', selector: '.bs-crop-browser-item' }, drag: true, drop: TUTORIAL_MERGED_CELL }],
    // Prompt 225 (TU-63, B-3): a start circle (1) on the crop card and an end circle (2) on the merged middle cell, with the dotted path between
    demo: [{ do: 'drag', from: { zone: 'crop-browser', selector: '.bs-crop-browser-item' }, to: { zone: TUTORIAL_MERGED_CELL }, endMark: true }],
    text: '`Sample figure` is open. Drag the crop from circle 1 onto the large middle cell, circle 2.'
  },
  {
    // Prompt 211 (TU-33): the last step teaches `Finish ▾` and explains each option. Prompt 218 (TU-48, C-21): a press on ANY option completes the step, so the tour finishes:
    // `Copy` runs for real (it only writes the clipboard); every other option shows what it would do in your own library and saves nothing. The menu stays open while the
    // callouts show. Prompt 217 (TU-39, C-15): the press circle sits on `Finish`, the main (left) part of the split button, and a press there opens the list (`opens`: the
    // tutorial opens it, so nothing is saved); the arrow part opens it too. The demo presses `Finish` and the list opens UI-only (TU-45).
    id: 'export',
    shows: [named('Finish', ZONE('export-figure', '.bs-figure-grid-finish-main')), named('Copy', finishEntry('copyImage'))],
    title: 'Finish',
    target: 'export-figure',
    prepare: 'openReviewFigure',
    allow: ['export-figure'],
    done: { kind: 'finishOption' },
    expect: [
      { zone: 'export-figure', selector: '.bs-figure-grid-finish-main', opens: 'finish' },
      { zone: 'export-figure', selector: '.bs-figure-grid-finish-arrow' },
      { selector: '[data-finish-entry]', takes: 'finishOption' }
    ],
    demo: [
      { do: 'move', to: { zone: 'export-figure', selector: '.bs-figure-grid-finish-main' } },
      { do: 'click' },
      { do: 'openMenu', menu: 'finish' },
      { do: 'pause', ms: 1200 }
    ],
    callouts: TUTORIAL_FINISH_CALLOUTS,
    text: 'Press `Finish` and its list opens. Press any option: `Copy` really copies, the others only say what they would do.'
  }
]

// Prompt 201 (TU-15): the drawing tour. The three Crop shapes as the picker lists them (2-Line Area, Band Select, Rectangle), then the adjust and turn steps on the newest crop.
// Prompt 216 (SL-4): it runs on `Sample blot H (shapes)` (SAMPLE_SHAPES_INDEX), three rows: thick + tilted + smiling (2-Line Area), thin + tilted + smiling (Band Select), neat
// and level (Rectangle); each step's drag, expect and planned result are derived from that row's geometry (shared/tutorialSample.ts).
// Prompt 218 (TU-49, C-14, C-36..C-39): step 1 teaches switching shapes (hover opens the list, hovering a row previews it, a click confirms: done when the user has CHOSEN a
// shape); each shape step starts with its shape ALREADY chosen (`arm`), so its demo and the user's first press are the drawing itself, on that step's own band row; the list
// stays allowed in every shape step (a switch is never refused), but a step is done only by its own shape; the Crop button itself is not accepted there (a press on it would
// switch the armed shape off again). Adjust and Turn start with no shape chosen: a press on the box's handle edits it.
const DRAWING_STEPS: readonly TutorialStep[] = [
  {
    id: 'shapes',
    shows: [named('Crop', ZONE('crop-tool')), named('2-Line Area', rowPoint('twoLineRect')), named('Band Select', rowPoint('lineCrop')), named('Rectangle', rowPoint('rectangle'))],
    title: 'Switch shapes',
    target: 'crop-tool',
    prepare: 'openUncroppedBlot',
    allow: ['crop-tool'],
    arm: null,
    done: { kind: 'toolChosen' },
    expect: [CROP_BUTTON, ...SHAPE_ROWS],
    // rests on Crop until the list opens (hover), rests on each row in turn with its hover look (the preview), then clicks one to confirm it
    demo: [
      { do: 'hover', target: CROP_ENTRY_POINT, group: 'crop' },
      { do: 'hoverRow', row: rowPoint('twoLineRect') },
      { do: 'hoverRow', row: rowPoint('lineCrop') },
      { do: 'hoverRow', row: rowPoint('rectangle') },
      { do: 'pick', row: rowPoint('rectangle') }
    ],
    text: 'Hold the pointer on `Crop` until the list opens: `2-Line Area`, `Band Select`, `Rectangle`. Click one to choose it.'
  },
  {
    id: 'twoLine',
    shows: [named('2-Line Area', rowPoint('twoLineRect'))],
    title: 'Draw a 2-Line Area',
    target: 'crop-tool',
    prepare: 'openUncroppedBlot',
    allow: ['crop-tool', 'image-canvas'],
    arm: 'twoLineRect',
    done: { kind: 'cropShape', tool: 'twoLineRect' },
    canonical: 'drawTwoLine',
    expect: [...ALL_SHAPE_ROWS, canvasAt(THICK_LINE.left.x, THICK_LINE.left.y, true), canvasAt(THICK_WIDTH.x, THICK_WIDTH.y)],
    demo: [
      // Prompt 225 (TU-64): the same gesture as the basics' crop: press at 1, drag along the band centres, release at 2, move down and click at 3
      { do: 'drag', from: stack(THICK_LINE.left.x, THICK_LINE.left.y), to: stack(THICK_LINE.right.x, THICK_LINE.right.y), shape: 'twoLineRect', endMark: true },
      { do: 'move', to: stack(THICK_WIDTH.x, THICK_WIDTH.y) },
      { do: 'click' }
    ],
    text: '`2-Line Area` is chosen. Press at 1, drag along the thick row, let go at 2, then click 3 for the width.'
  },
  {
    id: 'bandSelect',
    shows: [named('Band Select', rowPoint('lineCrop'))],
    title: 'Draw a Band Select',
    target: 'crop-tool',
    prepare: 'openUncroppedBlot',
    allow: ['crop-tool', 'image-canvas'],
    arm: 'lineCrop',
    done: { kind: 'cropShape', tool: 'lineCrop' },
    canonical: 'drawBandSelect',
    expect: [...ALL_SHAPE_ROWS, canvasAt(THIN_LINE.left.x, THIN_LINE.left.y, true)],
    demo: [{ do: 'drag', from: stack(THIN_LINE.left.x, THIN_LINE.left.y), to: stack(THIN_LINE.right.x, THIN_LINE.right.y), shape: 'lineCrop' }],
    text: '`Band Select` is chosen. Press at the ring and drag through the middle of the thin row.'
  },
  {
    id: 'rectangle',
    shows: [named('Rectangle', rowPoint('rectangle'))],
    title: 'Draw a Rectangle',
    target: 'crop-tool',
    prepare: 'openUncroppedBlot',
    allow: ['crop-tool', 'image-canvas'],
    arm: 'rectangle',
    done: { kind: 'cropShape', tool: 'rectangle' },
    canonical: 'drawRectangle',
    expect: [...ALL_SHAPE_ROWS, canvasAt(LEVEL.shape.x0, LEVEL.shape.y0, true)],
    demo: [{ do: 'drag', from: stack(LEVEL.shape.x0, LEVEL.shape.y0), to: stack(LEVEL.shape.x1, LEVEL.shape.y1), shape: 'rectangle' }],
    text: '`Rectangle` is chosen. Drag from one corner of the level row to the opposite corner.'
  },
  {
    id: 'adjust',
    title: 'Adjust a shape',
    target: 'image-canvas',
    prepare: 'drawingCrop',
    allow: ['image-canvas'],
    arm: null,
    done: { kind: 'cropGeometry' },
    canonical: 'drawAdjust',
    // the bottom edge of the rectangle (its handle, at the middle of the edge) - the point the demo drags from
    expect: [canvasAt(LEVEL_MID_X, LEVEL.shape.y1, true)],
    demo: [{ do: 'drag', from: stack(LEVEL_MID_X, LEVEL.shape.y1), to: stack(LEVEL_MID_X, LEVEL.shape.y1 + SAMPLE_ADJUST), handle: 'S', seed: { from: stack(LEVEL.shape.x0, LEVEL.shape.y0), to: stack(LEVEL.shape.x1, LEVEL.shape.y1) } }],
    text: 'Drag a handle of the last crop, on an edge or a corner, to change its size.'
  },
  {
    id: 'turn',
    title: 'Turn a shape',
    target: 'image-canvas',
    prepare: 'drawingCrop',
    allow: ['image-canvas'],
    arm: null,
    done: { kind: 'cropGeometry' },
    canonical: 'drawTurn',
    // Prompt 218 (TU-49, C-38): the step starts from the ADJUSTED box (the prepare no longer puts the Rectangle step's box back), and the demo's drag is twice as long: the
    // right-hand end handle (the middle of the right edge) is dragged straight up by TURN_DEMO_RISE, which turns the shape about its centre and stretches it
    expect: [canvasAt(LEVEL.adjusted.x1, LEVEL_ADJUSTED_MID_Y, true)],
    demo: [{ do: 'drag', from: stack(LEVEL.adjusted.x1, LEVEL_ADJUSTED_MID_Y), to: stack(LEVEL.adjusted.x1 - TURN_DEMO_DX, LEVEL_ADJUSTED_MID_Y - TURN_DEMO_RISE), handle: 'E', seed: { from: stack(LEVEL.adjusted.x0, LEVEL.adjusted.y0), to: stack(LEVEL.adjusted.x1, LEVEL.adjusted.y1) } }],
    text: 'Drag the handle at the middle of the right edge up and to the left: the shape turns.'
  }
]

// Prompt 201 (TU-16): the quantification tour, on `Sample blot A (actin)` (eight lanes, one band row at 0.42 of the height). A lane is an eighth of the blot's width,
// so one region drawn in lane 1 about one lane wide is the box an Alt-drag copies from lane to lane (Prompt 212, TU-37).
// Prompt 226 (TU-66): the Quantify inspector's own scroll box (the right pane)
const QUANT_INSPECTOR: DemoPoint = { zone: 'inspector' }
const QUANT_STEPS: readonly TutorialStep[] = [
  {
    // Prompt 220 (spec Rev 301 TU-51, C-40): the text asks for a click on `Quantify`; the key is one short `(or Alt+1)` at the end. The demo presses the button.
    id: 'on',
    shows: [named('Sample blot A (actin)', ZONE('image-canvas')), named('Quantify', ZONE('quantify'))],
    title: 'Turn on Quantify',
    target: 'quantify',
    prepare: 'quantOpen',
    allow: ['quantify', TUTORIAL_QUANT_KEYS],
    done: { kind: 'quantOn' },
    expect: [{ zone: 'quantify' }],
    demo: [
      { do: 'move', to: { zone: 'quantify' } },
      { do: 'click' }
    ],
    text: '`Sample blot A (actin)` is open. Click `Quantify` in the toolbar to turn it on (or press Alt+1).'
  },
  {
    // Prompt 212 (TU-37): the text names the three Region shapes; this tour uses Rectangle.
    // Prompt 220 (spec Rev 301 TU-51, C-14): Rectangle is ARMED for real before the demo (`arm`; Prompt 212's prepare armed 2-Line Area while the demo drew a Rectangle, so
    // the user could not draw); the demo is the drag itself. The Region list stays allowed (a switch is never refused: any row, or the Region button), but the step is done
    // only by a Rectangle (`quantRectangle`). A link names the tour that teaches the shapes (TU-41).
    id: 'first',
    shows: [named('2-Line Area', rowPoint('twoLineRect')), named('Band Select', rowPoint('lineCrop')), named('Rectangle', rowPoint('rectangle')), named('Region', ZONE('quant-region'))],
    title: 'Draw the first lane',
    target: 'quant-region',
    prepare: 'quantOn',
    allow: ['quant-region', 'image-canvas', TUTORIAL_QUANT_KEYS],
    arm: 'rectangle',
    done: { kind: 'quantRectangle' },
    canonical: 'quantFirst',
    expect: [{ zone: 'quant-region' }, ...ALL_SHAPE_ROWS, canvasAt(QUANT_FIRST.x0, QUANT_FIRST.y0, true), canvasAt(QUANT_FIRST.x1, QUANT_FIRST.y1)],
    demo: [{ do: 'drag', from: stack(QUANT_FIRST.x0, QUANT_FIRST.y0), to: stack(QUANT_FIRST.x1, QUANT_FIRST.y1), shape: 'rectangle' }],
    links: [{ tour: 'drawing', text: 'Shapes: Drawing regions' }],
    text: 'Drag across the band in lane 1, from the ring. `Region` offers `2-Line Area`, `Band Select` and `Rectangle`; `Rectangle` is chosen.'
  },
  {
    // Prompt 212 (TU-37): Alt-drag duplicates (Alt+2 is no longer taught; it stays in the app and the shortcut list). Prompt 226 (TU-66, Q-1, Q-2): two copy steps, each with ONE
    // dotted path aimed at the next lane: lane 1 to lane 2 (the first copy ends at lane 2), then lane 2 to lane 3 (a drag from lane 1 to lane 3 is accepted too: the same
    // result). The second step's planned result fills lanes 4 to 8 (eight regions in all).
    id: 'lanes',
    shows: [named('Alt', null)],
    title: 'Copy to lane 2',
    target: 'image-canvas',
    prepare: 'quantRegion',
    allow: ['image-canvas'],
    done: { kind: 'quantRegions', count: 2 },
    canonical: 'quantTwo',
    expect: [{ ...canvasAt(QUANT_BAND(0).x, QUANT_BAND(0).y, true), alt: true }],
    demo: [{ do: 'drag', from: stack(QUANT_BAND(0).x, QUANT_BAND(0).y), to: stack(QUANT_BAND(1).x, QUANT_BAND(1).y), key: 'Alt', endMark: true }],
    text: 'Hold `Alt` and drag the region from circle 1 to circle 2: it is copied to lane 2.'
  },
  {
    id: 'lanes3',
    shows: [named('Alt', null)],
    title: 'Copy to lane 3',
    target: 'image-canvas',
    prepare: 'quantTwo',
    allow: ['image-canvas'],
    done: { kind: 'quantRegions', count: 3 },
    canonical: 'quantLanes',
    // the circle is on lane 2; a press on lane 1 is accepted too (`quiet`: no circle of its own)
    expect: [{ ...canvasAt(QUANT_BAND(1).x, QUANT_BAND(1).y, true), alt: true }, { ...canvasAt(QUANT_BAND(0).x, QUANT_BAND(0).y, true), alt: true, quiet: true }],
    demo: [{ do: 'drag', from: stack(QUANT_BAND(1).x, QUANT_BAND(1).y), to: stack(QUANT_BAND(2).x, QUANT_BAND(2).y), key: 'Alt', endMark: true }],
    text: 'Hold `Alt` and drag the region from circle 1 to circle 2: it is copied to lane 3. The other lanes then fill.'
  },
  {
    // Prompt 220 (TU-51, A-5, C-41): a new step before the background: the sample's bands are dark on a light background, so they are valleys in the profile and their values
    // negative; Quantify's Invert (the `Bands are:` switch, `Dark`) makes them peaks. Done when Invert is on; its planned result is Invert on (the steps after it start so).
    id: 'invert',
    shows: [named('Bands are:', ZONE('quant-invert')), named('Dark', ZONE('quant-invert', '[data-band="dark"]'))],
    title: 'Choose dark bands',
    target: 'quant-invert',
    prepare: 'quantLanes',
    allow: ['quant-invert'],
    done: { kind: 'quantInverted' },
    canonical: 'quantInvert',
    expect: [{ zone: 'quant-invert', selector: '[data-band="dark"]' }],
    demo: [
      { do: 'move', to: { zone: 'quant-invert', selector: '[data-band="dark"]' } },
      { do: 'click' }
    ],
    text: 'The bands are dark, so their values come out negative. Under `Bands are:` choose `Dark`: the bands become peaks.'
  },
  {
    // Prompt 220 (TU-51, C-14): the background box is a Rectangle, so the step starts with Rectangle armed (a step started alone found 2-Line Area armed while its demo drew a box)
    id: 'background',
    shows: [named('Background', ZONE('quant-role'))],
    keepClear: [ZONE('quant-table')], // Prompt 226 (TU-66, P-8): the card never covers the results table's columns (its right ones were under the card at 1100 x 750)
    title: 'Set the background',
    target: 'quant-role',
    prepare: 'quantLanes',
    allow: ['quant-role', 'image-canvas'],
    arm: 'rectangle',
    done: { kind: 'quantBackground' },
    canonical: 'quantBackground',
    expect: [{ zone: 'quant-role' }, canvasAt(SAMPLE_BACKGROUND.x0, SAMPLE_BACKGROUND.y0, true), canvasAt(SAMPLE_BACKGROUND.x1, SAMPLE_BACKGROUND.y1)],
    demo: [
      { do: 'move', to: { zone: 'quant-role', x: 0.75, y: 0.5 } },
      { do: 'click' },
      { do: 'drag', from: stack(SAMPLE_BACKGROUND.x0, SAMPLE_BACKGROUND.y0), to: stack(SAMPLE_BACKGROUND.x1, SAMPLE_BACKGROUND.y1), shape: 'rectangle' }
    ],
    text: 'Choose `Background` in the switch, then draw one box on an empty part of the blot, below the bands.'
  },
  {
    id: 'numbers',
    shows: [named('Background Subtracted Value', ZONE('quant-table')), named('Copy table', ZONE('quant-table'))],
    keepClear: [ZONE('quant-table')],
    title: 'Read the numbers',
    target: 'quant-table',
    prepare: 'quantNumbers',
    allow: ['quant-table'],
    cardOnly: true,
    demo: [{ do: 'move', to: { zone: 'quant-table', selector: '.bs-quant-table tbody tr', x: 0.5, y: 0.5 } }],
    text: 'The table has one row per region. Read the `Background Subtracted Value`; `Copy table` copies it all.'
  },
  {
    id: 'chart',
    shows: [named('Save as new figure', ZONE('quant-chart', '.bs-quant-chart__strip button:last-child'))],
    title: 'Make a chart',
    target: 'quant-chart',
    prepare: 'quantNumbers',
    allow: ['quant-chart'],
    done: { kind: 'chartShape' },
    expect: [{ zone: 'quant-chart', selector: '.bs-quant-chart__strip button:last-child' }],
    // Prompt 226 (TU-66, Q-3): the chart strip is below the inspector's fold. The step does not bring it into view itself: the demo scrolls the inspector down (the user's own wheel
    // works too), then presses the button
    demo: [
      { do: 'move', to: QUANT_INSPECTOR },
      { do: 'scroll', in: QUANT_INSPECTOR, x: 1, axis: 'y' },
      { do: 'pause', ms: 400 },
      { do: 'move', to: { zone: 'quant-chart', selector: '.bs-quant-chart__strip button:last-child' } },
      { do: 'click' }
    ],
    text: 'Scroll the panel down to the bar graph, then press `Save as new figure` under it to make a figure.'
  }
]

// Prompt 311 (spec Rev 338 TU-P1, FP-1): the reviewing tour's save step (a real `Save to library`) says where the files went, with the contract's words
export const TUTORIAL_SAVE_STEP_TEXT = 'Press `Finish`: the figure goes to `Figures` and its passport to `passports` in your library folder. `Show passport` in the message opens it.'

// Prompt 200 (TU-13): the reviewing tour. Everything stays inside the sample library; the sample figure gets the sample's own crop first (so it can be saved).
// Prompt 204 (TU-17 / decision 7): the tour stops at making the package; nothing here says how to open one from the tutorial.
const REVIEWING_STEPS: readonly TutorialStep[] = [
  {
    id: 'save',
    // Prompt 311 (spec Rev 338 TU-P1): the text says where the files went (the picture in `Exports`, as P307's toast says; its passport in `passports`) and names the toast's
    // `Show passport` button (P307, FP-1)
    shows: [named('Finish', ZONE('export-figure', '.bs-figure-grid-finish-main')), named('Figures', null), named('passports', null), named('Show passport', null)],
    title: 'Save with a passport',
    target: 'export-figure',
    prepare: 'openReviewFigure',
    allow: ['export-figure'],
    done: { kind: 'saveEvent' },
    expect: [{ zone: 'export-figure', selector: '.bs-figure-grid-finish-main' }, { zone: 'export-figure', selector: '[role="menu"] *' }],
    demo: [
      { do: 'move', to: { zone: 'export-figure', selector: '.bs-figure-grid-finish-main' } },
      { do: 'click' }
    ],
    text: TUTORIAL_SAVE_STEP_TEXT
  },
  {
    id: 'verify',
    // Prompt 250 (SP-5): Settings opens at its `Export` page; the step points at that list entry first, then at the button on the page
    shows: [named('Export', ZONE(settingsTabTarget('save'))), named('Verify passport', ZONE('verify-passport')), named('Exports', null)],
    title: 'Check a saved figure',
    target: 'verify-passport',
    prepare: 'saveAndOpenSettings',
    // the Settings window that holds the button stays live as a whole (the spotlight allows the modal holding the target); `verify-dialog` is the check window the button opens
    allow: ['verify-passport', 'verify-dialog'],
    done: { kind: 'verifyShown' },
    expect: [{ zone: 'verify-passport' }],
    demo: [
      { do: 'move', to: { zone: settingsTabTarget('save') } },
      { do: 'pause', ms: 700 },
      { do: 'move', to: { zone: 'verify-passport' } },
      { do: 'click' }
    ],
    text:
      'Settings is open at its `Export` page. Choose `Verify passport`, pick the PNG you saved in `Exports`: it checks the picture against its passport.'
  },
  {
    id: 'package',
    shows: [named('Finish ▾', ZONE('export-figure')), named('Create review package', ZONE('create-package'))],
    title: 'Make a review package',
    // Prompt 213: the control is `Finish ▾` (the menu item `create-package` is not on screen until the menu opens, so the step had no ring and its demo never started)
    target: 'export-figure',
    prepare: 'openReviewFigure',
    allow: ['export-figure', 'create-package'],
    done: { kind: 'packageFile' },
    expect: [{ zone: 'export-figure', selector: '.bs-figure-grid-finish-arrow' }, { zone: 'create-package' }],
    // Prompt 217 (TU-45, A-3): the demo presses `Finish ▾`, the list opens UI-only (`openMenu`), and the cursor moves to `Create review package` and clicks it
    // (drawn, never run: the menu the demo opened takes no press)
    demo: [
      { do: 'move', to: { zone: 'export-figure', selector: '.bs-figure-grid-finish-arrow' } },
      { do: 'click' },
      { do: 'openMenu', menu: 'finish' },
      { do: 'move', to: { zone: 'create-package' } },
      { do: 'click' }
    ],
    text:
      "Open `Finish ▾`, choose `Create review package` and save the package in the sample library's folder. It holds figures, images and passports."
  },
  {
    id: 'reviewer',
    shows: [named('View only', null), named('Exploring', null), named("Restore author's settings", null), named('Go to source', null)],
    title: 'What a reviewer sees',
    target: '',
    prepare: 'none',
    allow: [],
    cardOnly: true,
    text:
      "A reviewer sees a package in `View only`. `Exploring` shows measurements, `Restore author's settings` resets the view, `Go to source` opens the image."
  }
]

// Prompt 200 (TU-14): the molecular weight ladder tour, written from the MW ladder tool as built (spec 8.4.3): Ladder is an entry of the MW marker picker; the
// chooser (or the panel's own title menu) picks a ladder, which gives the sizes; a click on the blot places the next size on the active band. Its demo places three.
// Prompt 204: the marks are the seven planned ones (one press on any band of lane 1); the crop is the planned one over lanes 2 to 4.
// Prompt 212 (spec Rev 300 TU-35): not optional; no idle first step (the blot is already open, WITH the planned crop over lanes 2 to 4, drawn before step 1); the panel
// and its list are never shaded (`ladder-panel` is live in every step, and the list's own box is left clear); the user places the first TWO marks (the top two
// bands, in order), the other five are then placed for them (`fill`), and the user presses `Done` in the panel, which alone ends the step.
// Prompt 227 (spec Rev 302 TU-67, L-1..L-4, P-6, P-7): a CIRCLE on the ladder's row (step 2); circles 1 and 2 on the first two bands, each gone once its mark is placed, then circle 3
// on `Done` (a ring round the button) once the other five are placed (P-6: a placed mark draws no circle); step 4 has `Next`; step 5 is the user's, in two parts (the prepared crop
// dropped into `Ladder figure`, then the cell's left alignment handle moved up). Every text at most 25 words.
const LADDER_FIRST_TWO: TutorialExpect[] = SAMPLE_LADDER_BAND_FRACTIONS.slice(0, 2).map((y, i) => ({ ...canvasAt(0.0625, y), order: i, beforeFill: true }))
const LADDER_DONE: DemoPoint = { zone: 'ladder-panel', selector: '.bs-ladder-done' }
// Prompt 227 (TU-67, L-1): the ladder's row (the first of the list: Bio-Rad Precision Plus Protein All Blue); its press circle sits at the row's right end, over the end of its words
const LADDER_ROW = '.bs-ladder-picker-row'
const LADDER_ROW_POINT: DemoPoint = { zone: 'ladder-panel', selector: LADDER_ROW, x: 0.9 }
// Prompt 220 (TU-52): the ladder crop's card in My Figures' crop pane (its title is the picture's file name)
const LADDER_CROP_SELECTOR = `.bs-crop-browser-item[title="${TUTORIAL_LADDER_FILE}"]`
const LADDER_CROP_CARD: DemoPoint = { zone: 'crop-browser', selector: LADDER_CROP_SELECTOR }
// Prompt 227 (TU-67, L-4): the left alignment handle of the crop in Ladder figure's merged cell, and the place straight above it that turns the window by SAMPLE_LADDER_TILT_DEG
// (the area is a square as wide as the cell, centred on the handle: a rise of tan(angle) cell widths)
const LADDER_HANDLE: DemoPoint = { zone: TUTORIAL_MERGED_HANDLE }
const LADDER_HANDLE_UP: DemoPoint = { zone: TUTORIAL_MERGED_HANDLE, x: 0.5, y: 0.5 - Math.tan((SAMPLE_LADDER_TILT_DEG * Math.PI) / 180) }
const LADDER_STEPS: readonly TutorialStep[] = [
  {
    id: 'tool',
    shows: [named('Sample blot E (ladder)', ZONE('image-canvas')), named('MW marker', ZONE('mw-marker')), named('Ladder', ZONE('document', '[data-tool-row="mwLadder"]')), named('Manual', ZONE('document', '[data-tool-row="mwMark"]'))],
    title: 'Choose the ladder tool',
    target: 'mw-marker',
    prepare: 'openLadderBlot',
    allow: ['mw-marker', 'ladder-panel'],
    done: { kind: 'ladderTool' },
    expect: [{ zone: 'mw-marker' }, { selector: '[data-tool-row="mwLadder"]' }],
    demo: [
      { do: 'move', to: { zone: 'mw-marker', selector: 'button' } },
      { do: 'click' }
    ],
    text: '`Sample blot E (ladder)` has a ladder in lane 1. Open `MW marker` and choose `Ladder`; `Manual` places single marks by hand.'
  },
  {
    id: 'sizes',
    shows: [named(SAMPLE_LADDER_NAME, ZONE('ladder-panel', LADDER_ROW))],
    title: 'Set the sizes',
    target: 'ladder-panel',
    prepare: 'ladderSizes',
    allow: ['ladder-panel'],
    done: { kind: 'ladderPick' },
    // Prompt 227 (TU-67, L-1): a circle on the row (the list is drawn under the tutorial's layer, in a hole of its dim, so the circle is on top and the row unshaded); a press
    // anywhere on the row is accepted
    expect: [{ zone: 'ladder-panel', selector: LADDER_ROW, at: LADDER_ROW_POINT, circle: true }, { zone: 'ladder-panel', selector: LADDER_ROW }],
    demo: [
      { do: 'move', to: LADDER_ROW_POINT },
      { do: 'click' }
    ],
    text: `Click \`${SAMPLE_LADDER_NAME}\` in the list. Its sizes come with it: 250 kDa at the top, down to 25.`
  },
  {
    id: 'mark',
    shows: [named('Done', LADDER_DONE)],
    title: 'Mark the ladder',
    target: 'image-canvas',
    prepare: 'ladderMarking',
    allow: ['image-canvas', 'ladder-panel'],
    fill: { when: { kind: 'ladderMark', count: 2 }, ensure: 'ladderMarks' },
    done: { kind: 'ladderDone' },
    canonical: 'ladderMarks',
    expect: [...LADDER_FIRST_TWO, { zone: 'ladder-panel', selector: '.bs-ladder-done', afterFill: true }],
    demo: [
      { do: 'move', to: stack(0.0625, SAMPLE_LADDER_BAND_FRACTIONS[0]) },
      { do: 'click' },
      { do: 'move', to: stack(0.0625, SAMPLE_LADDER_BAND_FRACTIONS[1]) },
      { do: 'click' },
      { do: 'move', to: LADDER_DONE },
      { do: 'click' }
    ],
    text: 'Click the top band at circle 1, then the next at 2. The other five sizes are placed for you; then press `Done` at 3.'
  },
  {
    // Prompt 212 (TU-35): was the crop-drawing step; the crop is drawn from the start, so this is a card.
    // Prompt 220 (spec Rev 301 TU-52, C-45, C-46, A-10): the text says where a mark's position is kept: as a y position relative to the crop, recorded on the crop even though
    // the ladder lane itself is outside it. Prompt 227 (TU-58, A-4): a card-only step: its blue `Next` moves on.
    id: 'crop',
    title: 'See the sizes on the crop',
    target: 'image-canvas',
    prepare: 'ladderMarks',
    allow: ['image-canvas', 'ladder-panel'],
    cardOnly: true,
    text: 'Each mark is recorded on the crop as a y position relative to the crop, though the ladder in lane 1 is outside it.'
  },
  {
    // Prompt 227 (spec Rev 302 TU-67, L-4, P-7): the user's own step, in two parts. The preparation makes the tour's own figure (`Ladder figure`, empty; it stays in the sample)
    // and names the ladder crop (`Actin`, `Experiment 1`: nothing to type). Part 1: drag the crop card into a cell (start circle on the card, end circle on the merged cell, a
    // dotted path); the insertion writes the MW labels beside it by itself, and the fill puts the crop in the planned (merged) cell, level, and selects it, so its alignment
    // handles show. Part 2 (its own demo, played the same way): drag the cell's LEFT handle straight up (start circle on the handle, end circle above it): the window turns,
    // the band tilts and the MW labels follow. Done when the window has turned clockwise by SAMPLE_LADDER_TILT_MIN_DEG or more; the planned result is SAMPLE_LADDER_TILT_DEG.
    id: 'figure',
    shows: [named(SAMPLE_CROP_PROTEIN, LADDER_CROP_CARD)],
    title: 'Put it in a figure',
    target: 'figure-grid',
    prepare: 'ladderFigure',
    allow: ['figure-grid', 'crop-browser'],
    fill: { when: { kind: 'ladderFigureFilled' }, ensure: 'ladderFigureCell' },
    fillSelects: TUTORIAL_MERGED_CELL,
    done: { kind: 'ladderHandleUp', minDeg: SAMPLE_LADDER_TILT_MIN_DEG },
    canonical: 'ladderFigureHandle',
    expect: [
      { zone: 'crop-browser', selector: LADDER_CROP_SELECTOR, at: LADDER_CROP_CARD, drag: true, drop: TUTORIAL_MERGED_CELL, beforeFill: true },
      { zone: 'figure-grid', at: LADDER_HANDLE, drag: true, afterFill: true }
    ],
    demo: [{ do: 'drag', from: LADDER_CROP_CARD, to: { zone: TUTORIAL_MERGED_CELL }, endMark: true }],
    fillDemo: [
      { do: 'drag', from: LADDER_HANDLE, to: LADDER_HANDLE_UP, cell: true, endMark: true },
      { do: 'pause', ms: 1500 }
    ],
    text: `First drag the \`${SAMPLE_CROP_PROTEIN}\` crop from 1 into the cell at 2: MW labels appear. Then drag the left handle up: the labels follow.`
  }
]

// Prompt 206 (spec Rev 298 TU-22): the files tour, on the sample files folder and the library's own tree.
// Prompt 212 (spec Rev 300 TU-36, A-1, C-23, C-25): a press on a greyed file in ANY tour is refused like any wrong press (no import, no toast; the card's hint and orange border).
// Prompt 219 (spec Rev 301 TU-50, C-24..C-35, A-9, A-13, A-14): twelve steps. The Import strip (callouts at the pin, the file explorer and a `possible duplicate` mark);
// a single image, an image set, its channels (choose, hide) and a card on channel-specific marks, a folder (each with the user's wording); Spill; a free explore step;
// sorting (Name, then a date; the demo scrolls sideways to the Tags column); Go to source from broad to narrow: the Gallery opens the figure, the figure's crop cell
// and a crop card each reveal the blot (the right-click menu shown by the demo). No card arrow on any step (callout arrows run from their labels); no labels for the
// obvious (`other files`, `pictures`). No step makes a stored result, so none has `canonical`.
const treeRow = (name: string): DemoPoint => ({ zone: 'file-tree', selector: `[data-tree-name="${name}"]` })
const treeName = (name: string): DemoPoint => ({ zone: 'file-tree', selector: `[data-tree-name="${name}"] .bs-tree-name` })
const treeDisclosure = (name: string): DemoPoint => ({ zone: 'file-tree', selector: `[data-tree-name="${name}"] .bs-tree-disclosure` })
const treeHeader = (cell: string): DemoPoint => ({ zone: 'file-tree', selector: `.bs-tree-col-header.bs-tree-cell--${cell}` })
// the one item of a right-click menu a step accepts (its label, as the menu shows it)
export const menuItem = (label: string): string => `.bs-context-menu-item[data-menu-label="${label}"]`
const GO_TO_SOURCE_ITEM = menuItem('Go to source')
const GO_TO_FIGURE_ITEM = menuItem('Go to figure')
const CHANNEL_ROW = (n: number, part: string): DemoPoint => ({ zone: 'channels', selector: `.bs-channels-panel-row:nth-child(${n}) ${part}` })
// Prompt 219 (TU-50): the files tour's callouts (at most 40 characters each)
export const TUTORIAL_FILES_IMPORT_CALLOUTS: readonly TutorialCallout[] = [
  { at: { zone: 'import-strip', selector: '.bs-filenav-pin-btn' }, label: 'Pin a folder you use often' },
  { at: { zone: 'import-strip', selector: '.bs-import-strip-browse' }, label: "Open your computer's file explorer" },
  { at: { zone: 'import-strip', selector: '.bs-filenav-badge--possible' }, label: 'Possible duplicate: already in library' }
]
// Prompt 226 (TU-65, FL-3): the combined view on the canvas, and the indented rows (the set's channels) under the set in the tree
export const TUTORIAL_FILES_COMBINED_CALLOUTS: readonly TutorialCallout[] = [
  { at: { zone: 'image-canvas', selector: PLANNED_IMAGE_CANVAS }, label: 'Combined view: all channels together' },
  { at: treeRow(SAMPLE_SET_CHANNEL_NAMES[0]), label: 'Indented rows are its channels' }
]
const FILES_STEPS: readonly TutorialStep[] = [
  {
    id: 'import',
    shows: [named('possible duplicate', ZONE('import-strip', '.bs-filenav-badge--possible'))],
    title: 'The Import strip',
    target: 'import-strip',
    prepare: 'importSampleFiles',
    allow: ['import-strip'],
    cardOnly: true,
    callouts: TUTORIAL_FILES_IMPORT_CALLOUTS,
    text: "The Import strip shows a folder's files. Pin a folder, or open the file explorer. `possible duplicate` marks a file the library may hold."
  },
  {
    // Prompt 226 (TU-65, FL-1, FL-2): the press circle is on the image row (the demo's click); once the image is open its area is unshaded (`image-canvas` is allowed, but only the row is pressable)
    id: 'single',
    shows: [named(SAMPLE_SINGLE_NAME, treeRow(SAMPLE_SINGLE_NAME))],
    title: 'A single image',
    target: 'file-tree',
    prepare: 'filesTree',
    allow: ['file-tree', 'image-canvas'],
    done: { kind: 'treeImageOpened' },
    hintSelect: SAMPLE_SINGLE_NAME,
    expect: [{ zone: 'file-tree', selector: `[data-tree-name="${SAMPLE_SINGLE_NAME}"]` }],
    callouts: [{ at: treeRow(SAMPLE_SINGLE_NAME), label: 'Single image' }],
    demo: [{ do: 'move', to: treeName(SAMPLE_SINGLE_NAME) }, { do: 'click' }],
    text: `Single image: kept here as a permanent copy; your original file is never changed. Click \`${SAMPLE_SINGLE_NAME}\` to open it.`
  },
  {
    id: 'set',
    shows: [named(SAMPLE_SET_NAME, treeRow(SAMPLE_SET_NAME))],
    title: 'An image set',
    target: 'file-tree',
    prepare: 'filesTree',
    allow: ['file-tree'],
    done: { kind: 'setOpened' },
    hintSelect: SAMPLE_SET_NAME,
    expect: [{ zone: 'file-tree', selector: `[data-tree-name="${SAMPLE_SET_NAME}"]` }],
    callouts: [{ at: treeRow(SAMPLE_SET_NAME), label: 'Image set' }],
    demo: [{ do: 'move', to: treeDisclosure(SAMPLE_SET_NAME) }, { do: 'click' }],
    text: `Image set: channels, or scans of one blot, stored together. Click the arrow beside \`${SAMPLE_SET_NAME}\` to open it.`
  },
  {
    // Prompt 226 (TU-65, FL-3): the set is taught first as ONE combined view with indented channel rows under it (two callouts); the channel steps come next
    id: 'combined',
    title: 'Combined view and channels',
    target: 'file-tree',
    prepare: 'openSampleSet',
    allow: ['file-tree', 'image-canvas'],
    cardOnly: true,
    callouts: TUTORIAL_FILES_COMBINED_CALLOUTS,
    text: 'The set opens as one combined view. The indented rows under it are its channels.'
  },
  {
    // Prompt 219 (TU-50, C-32): choose the other channel, then hide one (in that order); done when a channel was chosen and one hidden.
    // Prompt 226 (TU-65): the two circles are numbered 1 (choose) and 2 (hide) and the text uses those numbers
    id: 'channels',
    title: 'Choose and hide channels',
    target: 'channels',
    prepare: 'openSampleSet',
    allow: ['channels'],
    done: { kind: 'channelChosenHidden' },
    expect: [
      { zone: 'channels', selector: '.bs-channel-chip, .bs-channels-panel-details-content', order: 0 },
      // the eye after the choice (a second and third press stay live, so an eye that showed a hidden channel can still hide one)
      ...[1, 2, 3].map((order) => ({ zone: 'channels', selector: '.bs-channels-panel-visibility', order }))
    ],
    demo: [
      { do: 'move', to: CHANNEL_ROW(2, '.bs-channel-chip') },
      { do: 'click' },
      { do: 'move', to: CHANNEL_ROW(1, '.bs-channels-panel-visibility') },
      { do: 'click' }
    ],
    text: 'Click the second channel (1) to choose it: your edits go to it. Then click an eye (2) to hide a channel.'
  },
  {
    // Prompt 226 (TU-65, FL-3): ONE sentence about the settings that belong to a channel inside the combined view, with a ring on the control it names
    id: 'layers',
    shows: [named('Editing:', ZONE('editing'))],
    title: 'Settings per channel',
    target: 'editing',
    prepare: 'openSampleSet',
    allow: ['editing'],
    cardOnly: true,
    text: 'Inside the combined view, `Editing:` picks which channels a setting changes: all of them, or one.'
  },
  {
    id: 'folder',
    shows: [named(SAMPLE_FOLDER_NAME, treeRow(SAMPLE_FOLDER_NAME))],
    title: 'A folder',
    target: 'file-tree',
    prepare: 'filesTree',
    allow: ['file-tree'],
    done: { kind: 'folderOpened' },
    hintSelect: SAMPLE_FOLDER_NAME,
    expect: [{ zone: 'file-tree', selector: `[data-tree-name="${SAMPLE_FOLDER_NAME}"]` }],
    callouts: [{ at: treeRow(SAMPLE_FOLDER_NAME), label: 'Folder' }],
    demo: [{ do: 'move', to: treeName(SAMPLE_FOLDER_NAME) }, { do: 'click' }],
    text: `Folder: holds many images, for projects and big experiments. Click \`${SAMPLE_FOLDER_NAME}\` to open it.`
  },
  {
    // Prompt 219 (TU-50, A-9, C-29): the image library's Spill switch
    id: 'spill',
    shows: [named('Spill', ZONE('file-tree', '.bs-flat-toggle'))],
    title: 'Spill',
    target: 'file-tree',
    prepare: 'filesTree',
    allow: ['file-tree'],
    done: { kind: 'spillOn' },
    hintSelect: 'the Spill switch',
    expect: [{ zone: 'file-tree', selector: '.bs-flat-toggle' }],
    callouts: [{ at: { zone: 'file-tree', selector: '.bs-flat-toggle' }, label: 'All images, no folders' }],
    demo: [{ do: 'move', to: { zone: 'file-tree', selector: '.bs-flat-toggle' } }, { do: 'click' }],
    text: 'Spill lists all images in one list, out of their folders. Switch `Spill` on; the same switch turns it off.'
  },
  {
    // Prompt 219 (TU-50, C-30): presses in the library tree are free here (nothing is refused there); `›` moves on
    id: 'explore',
    freePresses: { zones: ['file-tree'], reason: 'Prompt 224 (TU-68): the user clicks around the library tree (open, close, sort); single clicks only, nothing that changes the library' },
    title: 'Explore',
    target: 'file-tree',
    prepare: 'filesLibrary',
    allow: ['file-tree'],
    cardOnly: true,
    text: 'Click around: open and close folders and sets. Delete, rename and move are refused here.'
  },
  {
    // Prompt 219 (TU-50, C-31): sort by Name, then by a date; the demo scrolls the tree sideways to its Tags column and back. Done after both sorts.
    id: 'sort',
    shows: [named('Name', treeHeader('name')), named('Edited', treeHeader('edited')), named('Created', treeHeader('created')), named('Tags', treeHeader('tags'))],
    title: 'Sort the list',
    target: 'file-tree',
    prepare: 'filesLibrary',
    allow: ['file-tree'],
    done: { kind: 'sorted' },
    expect: [{ zone: 'file-tree', selector: '.bs-tree-col-header' }, { zone: 'file-tree', selector: '.bs-fstree-scroll' }],
    demo: [
      { do: 'move', to: treeHeader('name') },
      { do: 'click' },
      { do: 'move', to: treeHeader('edited') },
      { do: 'click' },
      { do: 'scroll', in: { zone: 'file-tree', selector: '.bs-fstree-scroll' }, x: 1 },
      { do: 'pause', ms: 900 },
      { do: 'scroll', in: { zone: 'file-tree', selector: '.bs-fstree-scroll' }, x: 0 }
    ],
    text: 'Click `Name`, then `Edited` or `Created`, to sort. Scroll the list right to see `Tags`.'
  },
  {
    // Prompt 219 (TU-50, A-13, C-35): Go to source, broad to narrow. The Gallery has no Go to source: its part opens the figure (`Go to figure`)
    id: 'sourceGallery',
    shows: [named(SAMPLE_FIGURE_TITLE, ZONE('gallery', '.bs-gallery-card')), named('Go to figure', ZONE('document', GO_TO_FIGURE_ITEM))],
    title: 'From the Gallery to a figure',
    target: 'gallery',
    prepare: 'sourceGallery',
    allow: ['gallery', TUTORIAL_GALLERY_TAB], // Prompt 226 (TU-65, FL-4): the Gallery tab button is not grey while the Gallery shows (the press on it is still refused: `expect` names the card and the menu item only)
    done: { kind: 'figureFromGallery' },
    hintSelect: `the ${SAMPLE_FIGURE_TITLE} card`,
    expect: [{ zone: 'gallery', selector: '.bs-gallery-card' }, { selector: GO_TO_FIGURE_ITEM }],
    demo: [
      { do: 'contextMenu', at: { zone: 'gallery', selector: '.bs-gallery-card' } },
      { do: 'move', to: { zone: 'document', selector: GO_TO_FIGURE_ITEM } },
      { do: 'click' }
    ],
    text: `The Gallery shows finished figures. Right-click \`${SAMPLE_FIGURE_TITLE}\`, then choose \`Go to figure\`.`
  },
  {
    id: 'sourceFigure',
    shows: [named('Go to source', ZONE('document', GO_TO_SOURCE_ITEM))],
    title: 'From a figure to its blot',
    target: 'figure-grid',
    prepare: 'openReviewFigure',
    allow: ['figure-grid'],
    done: { kind: 'goToSource' },
    hintSelect: 'the crop in the figure',
    expect: [{ zone: 'figure-grid', at: { zone: TUTORIAL_MERGED_CELL }, radius: 40 }, { selector: GO_TO_SOURCE_ITEM }],
    // Prompt 217 (TU-45, C-34): the demo shows the right press on the crop cell, its menu opening (UI-only) and the click on `Go to source` (drawn, never run)
    demo: [
      { do: 'contextMenu', at: { zone: TUTORIAL_MERGED_CELL } },
      { do: 'move', to: { zone: 'document', selector: GO_TO_SOURCE_ITEM } },
      { do: 'click' }
    ],
    text: 'Right-click the crop in the figure and choose `Go to source`: it opens the blot the crop came from.'
  },
  {
    id: 'sourceCrop',
    shows: [named(SAMPLE_FOLDER_PROTEIN, ZONE('crop-browser', '.bs-crop-browser-item')), named('Go to source', ZONE('document', GO_TO_SOURCE_ITEM))],
    title: 'From a crop to its blot',
    target: 'crop-browser',
    prepare: 'sourceCrop',
    allow: ['crop-browser'],
    done: { kind: 'goToSource' },
    hintSelect: `the ${SAMPLE_FOLDER_PROTEIN} crop card`,
    expect: [{ zone: 'crop-browser', selector: '.bs-crop-browser-item' }, { selector: GO_TO_SOURCE_ITEM }],
    demo: [
      { do: 'contextMenu', at: { zone: 'crop-browser', selector: '.bs-crop-browser-item' } },
      { do: 'move', to: { zone: 'document', selector: GO_TO_SOURCE_ITEM } },
      { do: 'click' }
    ],
    text: `Right-click the crop card \`${SAMPLE_FOLDER_PROTEIN}\` and choose \`Go to source\`: it opens its image, inside its folder.`
  }
]

// Prompt 311 (spec Rev 338 TU-R1): the `Review a figure` tour. At its start the renderer draws the sample figure (two panels: the sample crop and the folder picture's
// crop), main packs it into a sample review package in the tutorial's own temp folder (never the user's library) and opens it VIEW-ONLY in this window; the tour
// then walks a reviewer's path through it. Nothing in the package can change, so no step has `canonical`; Exit (or `Close package`) brings back the user's library.
export const TUTORIAL_REVIEW_FLOW = 'review'
export const TUTORIAL_REVIEW_PILL = 'review-pill' // the title bar's `View only` pill (ReviewPill.tsx)
export const TUTORIAL_DISPLAY_NUMBERS = 'display-numbers' // the display controls of the open image (DisplayControls.tsx)
export const TUTORIAL_REVIEW_PACKAGE_NAME = 'Sample review package'
// the line the screen shows while the sample package is made and opened
export const TUTORIAL_REVIEW_OPENING = 'Opening the sample review package…'
const REDRAW_PILL_BUTTON: DemoPoint = { zone: TUTORIAL_REVIEW_PILL, selector: '[data-redraw-start="pill"]' }
const REVIEW_STEPS: readonly TutorialStep[] = [
  {
    id: 'package',
    shows: [named('View only', null)],
    title: 'A review package',
    target: '',
    prepare: 'reviewGallery',
    allow: [],
    cardOnly: true,
    text: 'This is a review package: figures with their blots and passports, made for a reviewer. It opens `View only`: nothing here can be changed.'
  },
  {
    id: 'banner',
    shows: [named('View only', ZONE(TUTORIAL_REVIEW_PILL)), named('Exploring', null), named("Restore author's settings", null)],
    title: 'The View only pill',
    target: TUTORIAL_REVIEW_PILL,
    prepare: 'reviewGallery',
    allow: [TUTORIAL_REVIEW_PILL],
    cardOnly: true,
    text: "`View only` says a package is open. Changing the display shows `Exploring`; `Restore author's settings` puts the author's view back."
  },
  {
    id: 'figure',
    shows: [named(SAMPLE_FIGURE_TITLE, ZONE('gallery', '.bs-gallery-card')), named('Go to figure', ZONE('document', GO_TO_FIGURE_ITEM))],
    title: 'Open a figure',
    target: 'gallery',
    prepare: 'reviewGallery',
    allow: ['gallery', TUTORIAL_GALLERY_TAB],
    done: { kind: 'figureFromGallery' },
    hintSelect: `the ${SAMPLE_FIGURE_TITLE} card`,
    expect: [{ zone: 'gallery', selector: '.bs-gallery-card' }, { selector: GO_TO_FIGURE_ITEM }],
    demo: [
      { do: 'contextMenu', at: { zone: 'gallery', selector: '.bs-gallery-card' } },
      { do: 'move', to: { zone: 'document', selector: GO_TO_FIGURE_ITEM } },
      { do: 'click' }
    ],
    text: `The package's figures are in the Gallery. Right-click \`${SAMPLE_FIGURE_TITLE}\`, then choose \`Go to figure\`.`
  },
  {
    id: 'source',
    shows: [named('Go to source', ZONE('document', GO_TO_SOURCE_ITEM))],
    title: 'From a panel to its blot',
    target: 'figure-grid',
    prepare: 'reviewFigure',
    allow: ['figure-grid'],
    done: { kind: 'goToSource' },
    hintSelect: 'the large panel of the figure',
    expect: [{ zone: 'figure-grid', at: { zone: TUTORIAL_MERGED_CELL }, radius: 40 }, { selector: GO_TO_SOURCE_ITEM }],
    demo: [
      { do: 'contextMenu', at: { zone: TUTORIAL_MERGED_CELL } },
      { do: 'move', to: { zone: 'document', selector: GO_TO_SOURCE_ITEM } },
      { do: 'click' }
    ],
    text: 'Right-click the large panel and choose `Go to source`: the blot it was cut from opens, as the author left it.'
  },
  {
    id: 'numbers',
    title: 'Read the display numbers',
    target: TUTORIAL_DISPLAY_NUMBERS,
    prepare: 'reviewSource',
    allow: [TUTORIAL_DISPLAY_NUMBERS],
    cardOnly: true,
    text: "These are the author's display numbers for this blot. Changing them in a package is never saved; measurements always read the original pixels."
  },
  {
    id: 'passport',
    shows: [named('Export', ZONE(settingsTabTarget('save'))), named('Verify passport', ZONE('verify-passport'))],
    title: 'The passport and Verify',
    target: 'verify-passport',
    prepare: 'openSettingsExport',
    allow: ['verify-passport'],
    cardOnly: true,
    text: 'Each figure carries its passport: where every panel came from. Settings > `Export` > `Verify passport` checks a figure file against it.'
  },
  {
    id: 'redraw',
    shows: [named('Re-draw and compare', REDRAW_PILL_BUTTON)],
    title: 'Re-draw and compare',
    target: TUTORIAL_REVIEW_PILL,
    prepare: 'reviewFigure',
    allow: [TUTORIAL_REVIEW_PILL],
    cardOnly: true,
    text: "`Re-draw and compare` draws every figure again from the package's blots and compares it with the author's picture, pixel by pixel."
  },
  {
    id: 'leave',
    shows: [named('Library ▾', ZONE('library-switch')), named('Close package', null), named('Exit tutorial', null)],
    title: 'Leave the package',
    target: '',
    prepare: 'none',
    allow: [],
    cardOnly: true,
    text: 'Your own packages close with `Library ▾` > `Close package`. Here, `Exit tutorial` closes this one and opens your library again.'
  }
]
// a tour that runs in the sample review package (its start and any switch to or from it open another library in this window)
export function tutorialFlowOpensPackage(id: string | null | undefined): boolean {
  return id === TUTORIAL_REVIEW_FLOW
}

export const DEFAULT_TUTORIAL_FLOW = 'basics'

// Prompt 198 (TU-10): the tours. Prompt 200 (TU-12): the list order is the order here (Prompt 201 adds the drawing and quantification tours to it)
export const TUTORIAL_FLOWS: readonly TutorialFlow[] = [
  {
    id: DEFAULT_TUTORIAL_FLOW,
    title: 'The basics',
    summary: 'Import a blot, draw a crop, name and label it, put it in a figure and finish it.',
    steps: BASICS_STEPS,
    // Prompt 218 (TU-41, TU-48, C-23): the finished card links to the next tour
    finishedLinks: [{ tour: 'drawing', text: 'Next: Drawing regions' }]
  },
  {
    id: 'files',
    title: 'Files and folders',
    summary: 'The Import strip, single images, image sets and their channels, folders, Spill, sorting and Go to source.',
    steps: FILES_STEPS,
    finishedLinks: [{ tour: 'drawing', text: 'Next: Drawing regions' }], // Prompt 226 (TU-65): the finished card is its title and one link
    noCardArrow: true
  },
  {
    id: 'drawing',
    title: 'Drawing regions',
    summary: 'The three crop shapes (2-Line Area, Band Select, Rectangle) and how to adjust and turn one.',
    steps: DRAWING_STEPS
  },
  {
    id: 'quantify',
    title: 'Quantification',
    summary: 'Turn on Quantify, draw regions across the lanes, set the background, read the numbers and make a chart.',
    steps: QUANT_STEPS,
    finishedLinks: [{ tour: 'ladder', text: 'Next: Molecular weight ladder' }] // Prompt 226 (TU-66): the finished card is its title and one link
  },
  {
    id: 'ladder',
    title: 'Molecular weight ladder',
    summary: 'Mark a ladder on a blot, set its sizes, read them on a crop and see them in a figure.',
    steps: LADDER_STEPS,
    finishedLinks: [{ tour: 'reviewing', text: 'Next: Reviewing' }] // Prompt 227 (TU-67): the finished card is its title and one link
  },
  {
    id: 'reviewing',
    title: 'Reviewing',
    summary: 'Save with a passport, check it, make a review package and see what a reviewer sees.',
    steps: REVIEWING_STEPS,
    finishedLinks: [{ tour: TUTORIAL_REVIEW_FLOW, text: 'Next: Review a figure' }] // Prompt 311 (TU-R1)
  },
  {
    // Prompt 311 (spec Rev 338 TU-R1): listed after the existing tours
    id: TUTORIAL_REVIEW_FLOW,
    title: 'Review a figure',
    summary: 'A sample review package as a reviewer sees it: a figure, Go to source, display numbers, passport, Re-draw.',
    steps: REVIEW_STEPS
  }
]

// the flow a stored id names; an unknown or missing id (an older session) is `The basics`
export function tutorialFlowFor(id: unknown): TutorialFlow {
  return TUTORIAL_FLOWS.find((flow) => flow.id === id) ?? TUTORIAL_FLOWS[0]
}

// the basics steps, as before Prompt 198 (the Settings `Start at` list and the step numbers of the old tests)
export const TUTORIAL_STEPS: readonly TutorialStep[] = BASICS_STEPS

// Prompt 187 (TU-5): live in every step - the view controls (magnification: Fit, zoom steppers). Scrolling, zooming with the wheel and panning are never blocked either.
// Prompt 204 (TU-20 / shaded Library): `library-switch` (Library ▾) is no longer live: it is disabled and shaded during a tutorial (TopBar).
// Prompt 210 (spec Rev 300 TU-31): the fit / zoom pill (`view-controls`) stays live in every step (Fit is what a user in a small window needs), but it is SHADED like
// the controls outside the step: never a hole in the dim, never ringed, spotlit or pointed at, unless a step names it in its own `allow`.
export const TUTORIAL_SHADED_VIEW_CONTROLS = 'view-controls'
export const TUTORIAL_ALWAYS_ALLOWED: readonly string[] = [TUTORIAL_SHADED_VIEW_CONTROLS]

// a step number kept in range for the flow it belongs to (default: the basics flow)
export function clampTutorialStep(step: unknown, count: number = TUTORIAL_STEPS.length): number {
  const n = typeof step === 'number' && Number.isFinite(step) ? Math.trunc(step) : 0
  return Math.max(0, Math.min(count - 1, n))
}

// Prompt 200 (TU-12): the start list's words for a tour: `5 steps`, `1 step`
export function tutorialStepCountLabel(flow: TutorialFlow): string {
  return flow.steps.length === 1 ? '1 step' : `${flow.steps.length} steps`
}

// TU-8: the one refusal sentence (folder changes, switching or opening a library during the tutorial)
export const TUTORIAL_REFUSED = 'Not during the tutorial: exit it first'
// Prompt 204 (TU-18): undo and redo (keys and buttons) during the tutorial
export const TUTORIAL_UNDO_REFUSED = 'Not during the tutorial'
// Prompt 204 (TU-18): the one-line hints under the card for a press the step does not accept
export const TUTORIAL_HINT_RING = 'Start at the ring'
export const TUTORIAL_HINT_CONTROL = 'Use the highlighted control'
// Prompt 212 (TU-36, A-1): a refused press in a card-only step (nothing to press there), the hint for a named item, and an Alt-drag pressed without Alt
// Prompt 224 (spec Rev 302 TU-68): on a card-only step every press outside the card is refused with this hint (DEFAULT)
export const TUTORIAL_HINT_CARD = 'Nothing to press here: use Next'
// Prompt 224 (TU-68): a refused press on a card-only step with free presses (`explore`): only single clicks in its zone pass
export const TUTORIAL_HINT_FREE = 'Only single clicks work here'
export const TUTORIAL_HINT_SELECT = (item: string): string => `Select ${item}`
export const TUTORIAL_HINT_ALT = 'Hold Alt, then drag from the ring'
// Prompt 204 (TU-19): the picker's footer button, and the finished card's next tour
export const TUTORIAL_START_ALL = 'Start all'
export const TUTORIAL_NEXT_TOUR = (title: string): string => `Next tour: ${title}`

// the tour after this one in the picker's order (null after the last); `Start all` and the finished card's `Next tour` use it
export function nextTutorialFlow(id: string): TutorialFlow | null {
  const i = TUTORIAL_FLOWS.findIndex((flow) => flow.id === id)
  return i >= 0 && i + 1 < TUTORIAL_FLOWS.length ? TUTORIAL_FLOWS[i + 1] : null
}

export const TUTORIAL_IN_PACKAGE = 'Close the review package first: the tutorial opens its own sample library'

export const TUTORIAL_HELD_FILES_TOAST = (count: number): string =>
  `${count === 1 ? '1 file' : `${count} files`} opened from Windows will be asked about when the tutorial ends, in your own library`

// ----- Prompt 224 (spec Rev 302 TU-54..TU-60): the card's words and limits -----
// TU-54: the first card of each tour says how to move with the keyboard (muted, small)
export const TUTORIAL_ARROW_KEYS_LINE = 'Use ← → to move between steps'
// Prompt 311 (spec Rev 338 TU-P1): the card's line while a step's view is being made ready (after a Finish save, Settings opening; the review package opening)
export const TUTORIAL_PREPARING = 'Getting the next step ready…'
// TU-58: the primary button of a step that asks for no action
export const TUTORIAL_NEXT = 'Next'
// TU-60: a press held back during a step's first demo play
export const TUTORIAL_WATCH_FIRST = 'Watch first'
// TU-55: at most this many words in a step's text (DEFAULT 25). Until Prompt 228 sets STRICT, the node test lists the steps over it as warnings.
export const TUTORIAL_WORD_LIMIT = 25
export const TUTORIAL_WORD_LIMIT_STRICT = true
// Prompt 225 (TU-63, TU-64): the tours whose texts are rewritten to the limit are checked strictly now (Prompts 226 and 227 add theirs, Prompt 228 sets them all)
export const TUTORIAL_WORD_LIMIT_STRICT_TOURS: readonly string[] = ['basics', 'drawing', 'files', 'quantify', 'ladder', 'review'] // Prompt 227: the ladder tour's texts are rewritten (TU-67); Prompt 311: the review tour is written to the limit
export function tutorialWordCount(text: string): number {
  return text.replace(/`/g, ' ').split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length
}
// TU-57: the names a step's text puts in backticks, in order (each once)
export function tutorialTextNames(text: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(/`([^`]+)`/g)) if (!out.includes(m[1])) out.push(m[1])
  return out
}
// TU-57: the card's own controls need no pointer of their own
export const TUTORIAL_CARD_NAMES: readonly string[] = ['›', '‹', TUTORIAL_NEXT, 'Hide']
// TU-58 / TU-68: a step that asks for an action (it has expected presses); every other step is card-only (its `Next` moves on; no press outside the card is taken)
export function tutorialStepHasAction(step: TutorialStep): boolean {
  return step.cardOnly !== true && step.expect !== undefined
}
