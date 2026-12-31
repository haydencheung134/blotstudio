// Prompt 181 (spec Rev 277 TU-2) - the tutorial on screen while the sample library is open: a card with ONE step (Prompt 198, TU-6: `Step x of y`,
// `‹` `›`, the title, the text and `Exit tutorial`), a ring with an arrow on the REAL control of the step (found by its `data-tutorial` attribute; the overlay
// never covers it: everything but the card lets the pointer through). Starting a step first prepares the shell (opens the right tab, image, crop or figure)
// so its control is there. Prompt 198 (TU-7): a step moves on by itself when its `done` rule is met (`Done ✓` for about a second, then the next step); the
// last step ends with `You finished <tour>`.
// Prompt 204 (spec Rev 298 TU-18..TU-23): STRICT input - only a step's `expect` presses reach the app (tutorialSpotlight.ts); a refused press shows one hint line for
// 2 s; a drag step shows a ring on its start point; a done step writes its predefined result first (`canonical`, main); a step started again (or a navigation
// request sent late) never takes the user back; the card sits on the side away from its control; an arrow is drawn only when it has a visible line.
// Prompt 210 (spec Rev 300 TU-24..TU-32): a step's demo starts DEMO_START_DELAY_MS after its control is found EACH time the step is entered (any route), plays three
// times, and stops at once when the step is left; a drag step shows a dotted guide (each drag's path and every press point) under the demo cursor while the step is
// up; the card's arrow is dotted and aims at the start ring (its head 8 px outside it) or at the control; a wrong move turns the card's border orange until the next
// accepted action or step change; a card-only step may carry callouts (one dotted arrow and label per target).
// Prompt 217 (spec Rev 301 TU-38..TU-47): the card's one bottom row `‹ Step x of y ›` (big arrows, anchored to the card's bottom; `Show me again` in a slot of that row from
// the start, so the card never changes size); one press mark (a circle, or a ring round the control where a circle would cover its text) at every press point of the
// step, on a split button's main part; no card arrow where a press mark shows; callout arrows from their labels; links to other tours; `›` on the last step shows the
// finished card (`Done`), `‹` goes back; `Choose a different tour` on every card, with the input gate off while the picker is open; menus the tutorial opened and the
// windows a step opened close on a step change; a card-only step's showcase demo applies planned states at its checkpoints (prepared again before each play).
// Prompt 224 (spec Rev 302 TU-54..TU-62, TU-68): ← → move between steps (outside text fields; the first card of a tour says so); bigger, shorter cards; numbered press
// circles on a step with several presses (later ones dimmer until their turn); a ring on everything the text names (`shows`) that nothing else points at, never shaded;
// a blue `Next` on a step with no action; the demo starts 500 ms after its control is found and the next step 600 ms after done; presses are held back during a step's
// first demo play (`Watch first`); a short confetti burst from the card when a tour is finished; and on EVERY step only the expected input reaches the app (a card-only
// step takes no press outside the card).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  clampTutorialStep,
  nextTutorialFlow,
  liveExpect,
  TUTORIAL_FINISH_TOASTS,
  TUTORIAL_HINT_ALT,
  TUTORIAL_HINT_CARD,
  TUTORIAL_HINT_FREE,
  TUTORIAL_HINT_CONTROL,
  TUTORIAL_HINT_RING,
  TUTORIAL_HINT_SELECT,
  TUTORIAL_NEXT_TOUR,
  TUTORIAL_ARROW_KEYS_LINE,
  TUTORIAL_NEXT,
  TUTORIAL_WATCH_FIRST,
  tutorialStepHasAction,
  TUTORIAL_TARGET_ATTRIBUTE,
  TUTORIAL_UNDO_REFUSED,
  tutorialFlowFor,
  TUTORIAL_FLOWS,
  TUTORIAL_REVIEW_OPENING,
  TUTORIAL_PREPARING,
  tutorialFlowOpensPackage,
  type TutorialCallout,
  type TutorialCanonical,
  type TutorialExpect,
  type TutorialLink,
  type TutorialStep
} from '../../../../shared/tutorialSteps'
import { TUTORIAL_DONE_HOLD_MS } from '../../../../shared/tutorialProgress'
import { demoGuide, demoHasDrag, demoIsShowcase, demoScrollsDown, DEMO_START_DELAY_MS, type DemoAction, type DemoPoint, type Pt } from '../../../../shared/tutorialDemo'
import { tutorialPressPoints, type TutorialPressPoint } from '../../../../shared/tutorialMarks'
import type { TutorialEnsureKind, TutorialSession } from '../../../../shared/libraryTypes'
import { requestNavigateToImage } from '../../state/navigateToImage'
import { requestNavigateToFigure } from '../../state/navigateToFigure'
import {
  noteTutorialFinishOption, noteTutorialStepChange, requestTutorialCropTool, requestTutorialSpill, takeTutorialSpillBefore, TUTORIAL_FILES_FLOW, requestTutorialLadder, requestTutorialQuantify, requestTutorialQuantShape, requestTutorialShell, setTutorialLiveAllow, subscribeTutorialCardReveal, subscribeTutorialWrongMove, useTutorialStartRequest
} from '../../state/tutorial'
import { closeTutorialMenus, requestTutorialMenu } from '../../state/demoMenus'
import { hideDemoContextMenu } from '../../state/contextMenu'
import { SAMPLE_FIGURE_TITLE, SAMPLE_LADDER_FIGURE_TITLE, SAMPLE_LADDER_INDEX, SAMPLE_SHAPES_INDEX } from '../../../../shared/tutorialSample'
import { showToast } from '../../state/toast'
import { closeVerifyPassport } from '../../state/verifyPassport'
import { reviewSession } from '../../state/viewOnly'
import { switchLibraryInPlace } from '../../state/librarySwitch'
import { failureMessage } from '../../../../shared/userErrorText'
import { renderExportPng, renderSvg } from '../gallery/galleryExport'
import { emptyLayoutRecord } from '../figures/figureExport'
import type { ReviewFigureRender } from '../../../../shared/reviewPackageTypes'
import { getPickerMemory, setPickerMemory } from '../../state/toolPickerMemory'
import { notifyDataChanged } from '../../state/dataInvalidation'
import { supportedTypesLine } from '../../../../shared/fileNavTypes'
import { arrowToBox, arrowVisible, cardCornerFor, placeCalloutLabels, CALLOUT_LABEL_GAP_PX, type ArrowLine, type Rect } from './tutorialCardPlacement'
import { clipHole, expectMatch, spotlightHoles, spotlightShaded, startSpotlightBlocking, type HoleRect } from './tutorialSpotlight'
import { resolveDemoBox, resolveDemoElement, resolveDemoPoint, selectDemoCell } from './tutorialDemoPoints'
import { useTutorialStepDone } from './useTutorialStepDone'
import { TutorialDemoCursor } from './TutorialDemoCursor'
import { TutorialConfetti, prefersReducedMotion } from './TutorialConfetti'
import './TutorialOverlay.css'

const FIND_EVERY_MS = 300
const RING_PAD = 4
const HINT_MS = 2000 // Prompt 204 (TU-18): the refusal hint stays this long (DEFAULT, spec TU-18)

// the step's control: the first one with a size (a hidden copy, e.g. a collapsed pane, has none)
export function findTutorialTarget(target: string): HTMLElement | null {
  const all = document.querySelectorAll<HTMLElement>(`[${TUTORIAL_TARGET_ATTRIBUTE}="${target}"]`)
  for (const el of all) {
    const r = el.getBoundingClientRect()
    if (r.width > 0 && r.height > 0) return el
  }
  return null
}

// Prompt 200 (TU-13): the sample figure has a crop (made by the main process, through the repository) before the figure is shown
async function ensureSample(kind: TutorialEnsureKind): Promise<void> {
  const outcome = await window.api.tutorial.ensure(kind)
  if (!outcome.ok) showToast(outcome.reason, 'error')
}

// Prompt 226 (TU-65, P-4): the library tree's Spill switch goes back to what it was before the Files and folders tour (nothing when the tour never changed it)
function putSpillBack(): void {
  const before = takeTutorialSpillBefore()
  if (before !== null) requestTutorialSpill(before)
}

// Prompt 204 (TU-18): the tour's planned state before a step (the steps before it, through main), then the views that changed are refreshed
async function plannedBefore(index: number): Promise<void> {
  const outcome = await window.api.tutorial.planned(index)
  if (outcome.ok) for (const table of outcome.tables) notifyDataChanged(table)
  else showToast(outcome.reason, 'error')
}

// Prompt 200 (TU-13): the Check step needs a saved picture. When none was saved yet, the figure's own `Finish` button saves it (the real save path, to the library);
// then Settings opens at Export. Waits for the figure to show its Finish button, and for the picture to be on disk, a few seconds at most.
async function savePassportIfNone(): Promise<void> {
  const progress = await window.api.tutorial.progress()
  if (progress && progress.savedFigures === 0) {
    const finish = await waitForSelector('.bs-figure-grid-finish-main:not([disabled])', 8000)
    finish?.click()
    await waitUntil(async () => ((await window.api.tutorial.progress())?.savedFigures ?? 0) > 0, 15000)
  }
  requestTutorialShell({ kind: 'settings', open: true, page: 'save' })
}

function waitForSelector(selector: string, ms: number): Promise<HTMLElement | null> {
  return new Promise((resolve) => {
    const t0 = Date.now()
    const look = (): void => {
      const el = document.querySelector<HTMLElement>(selector)
      if (el) return resolve(el)
      if (Date.now() - t0 > ms) return resolve(null)
      window.setTimeout(look, 200)
    }
    look()
  })
}

async function waitUntil(condition: () => Promise<boolean>, ms: number): Promise<void> {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    if (await condition().catch(() => false)) return
    await new Promise((r) => window.setTimeout(r, 300))
  }
}

// a navigation request reaches only the view that is mounted: after a relaunch it can be lost before the library listens, so the request is sent
// again while the step's own control is not on screen (once it is, nothing is sent again, so a step the user is typing in is not reset).
// Prompt 204 (TU-20): a resend carries its step's run: it is dropped once the user has moved on (`isCurrent` is false), so it never takes the user back.
// Prompt 247 (R-5, `Looking for the control…` stall): two resends (at 1.2 and 2.6 s) were not enough when the view was slow to mount (a tour started from a finished card on
// another tab, under load): both were lost and the step waited for ever. The request is now sent again every 1.3 s until the control has shown once (then never again),
// at most 12 times (about 15 s).
const AGAIN_EVERY_MS = 1300
const AGAIN_MAX = 12
function again(target: string, send: () => void, isCurrent: () => boolean): void {
  if (!isCurrent()) return
  send()
  if (target === '') return
  let tries = 0
  const retry = (): void => {
    if (!isCurrent()) return
    const shown = [...document.querySelectorAll<HTMLElement>(`[data-tutorial="${target}"]`)].some((e) => e.getBoundingClientRect().width > 0)
    if (shown) return
    send()
    tries += 1
    if (tries < AGAIN_MAX) window.setTimeout(retry, AGAIN_EVERY_MS)
  }
  window.setTimeout(retry, AGAIN_EVERY_MS)
}

// Prompt 212 (TU-35, TU-37): the tables a step's `fill` preparation writes (their views are refreshed when it is done)
const FILL_TABLES: Partial<Record<TutorialEnsureKind, string>> = { ladderMarks: 'mw_marks', quantLanes: 'quantification_regions', ladderFigureCell: 'figure_cells' }

// Prompt 220 (spec Rev 301 TU-51, C-14): a Quantification step with `arm` starts with that Region shape armed for real (the picker shows it; the user draws at once), so its
// demo never draws one shape while another is armed. The Region list stays live: choosing another row switches shape (choosing the armed row switches it off, as in the app).
function armQuantShape(step: TutorialStep): void {
  if (!step.arm) return
  if (getPickerMemory().quantShape !== step.arm) setPickerMemory({ ...getPickerMemory(), quantShape: step.arm })
  requestTutorialQuantShape(step.arm)
}

// Prompt 311 (spec Rev 338 TU-R1): the review tour's start in the sample library: the sample figure gets its two panels, the app's own export renderers draw it (PNG 3x
// on white and SVG, as Create review package does), and main packs it into the tutorial's temp folder and opens that package view-only here (the page then reloads,
// and the tour goes on in the package). Once per page.
let reviewSampleOpening = false
async function openReviewSample(session: TutorialSession): Promise<void> {
  if (reviewSampleOpening) return
  reviewSampleOpening = true
  const outcome = await window.api.tutorial.ensure('reviewFigure')
  if (!outcome.ok) {
    reviewSampleOpening = false
    showToast(outcome.reason, 'error')
    return
  }
  for (const table of ['annotations', 'figure_cells', 'figure_rows', 'figure_panels']) notifyDataChanged(table)
  try {
    const layout = emptyLayoutRecord()
    const png = await renderExportPng(session.panelId, layout)
    const svg = await renderSvg(session.panelId)
    const figure: ReviewFigureRender = { panelId: session.panelId, title: SAMPLE_FIGURE_TITLE, png: await png.blob.arrayBuffer(), svg: svg.svg, layout, failedCropCells: png.failedCropCells, sourceChangedSinceLock: png.sourceChangedSinceLock }
    await switchLibraryInPlace(TUTORIAL_REVIEW_OPENING, async () => {
      const result = await window.api.tutorial.openReviewSample([figure])
      return result.ok ? null : result.reason
    })
  } catch (error) {
    showToast(failureMessage('open the sample review package', error), 'error')
  } finally {
    reviewSampleOpening = false
  }
}

async function prepareStep(step: TutorialStep, session: TutorialSession, index: number, isCurrent: () => boolean, flowId: string): Promise<void> {
  if (tutorialFlowOpensPackage(flowId) && reviewSession() === null) {
    await openReviewSample(session)
    return
  }
  await plannedBefore(index)
  if (!isCurrent()) return
  // Prompt 212 (TU-35): the ladder tour starts with its planned crop over lanes 2 to 4 already on the blot (every step of it, so a step started alone has it too)
  if (flowId === 'ladder') {
    await ensureSample('ladderCrop')
    notifyDataChanged('annotations')
    if (!isCurrent()) return
  }
  // Prompt 211 (TU-34): the Drawing tour teaches 2-Line Area first, as the Crop tool's default shape: if the session's remembered Crop shape was changed, the tour arms 2-Line Area
  // Prompt 218 (TU-49): a step with `arm` starts with that Crop shape already chosen on the Drawing tour's picture (the picker shows it; the user draws at once), or with none (`null`)
  // Prompt 218 (C-14): the basics' crop step demonstrates the Crop button's own shape, 2-Line Area, so that is what the button holds when it starts
  // Prompt 225 (TU-63): the basics' crop step starts with 2-Line Area already chosen on blot B (`arm`), so its circles are 1 = press, 2 = release, 3 = click
  if (flowId === 'basics' && step.id === 'crop') {
    if (getPickerMemory().crop !== 'twoLineRect') setPickerMemory({ ...getPickerMemory(), crop: 'twoLineRect' })
    const blotB = session.imageIds[1]
    if (step.arm !== undefined && blotB) requestTutorialCropTool({ imageId: blotB, tool: step.arm })
  }
  if (flowId === 'drawing') {
    const want = step.arm ?? 'twoLineRect'
    if (getPickerMemory().crop !== want) setPickerMemory({ ...getPickerMemory(), crop: want })
    const picture = session.imageIds[SAMPLE_SHAPES_INDEX]
    if (step.arm !== undefined && picture) requestTutorialCropTool({ imageId: picture, tool: step.arm })
  }
  if (step.prepare !== 'openSettingsExport' && step.prepare !== 'saveAndOpenSettings') requestTutorialShell({ kind: 'settings', open: false }) // a step chosen after the Verify step leaves Settings
  // Prompt 213: the Verify window (rendered at the top of the app, so it outlives Settings) is closed too: left open, it covered the next step's control and
  // was shaded, so a `Start all` walk could not go on (the package step's press on `Finish ▾` hit the window and was refused)
  if (step.prepare !== 'saveAndOpenSettings') closeVerifyPassport()
  const ladderImage = session.imageIds[SAMPLE_LADDER_INDEX]
  const go = (send: () => void): void => again(step.target, send, isCurrent)
  switch (step.prepare) {
    case 'importSampleFiles':
      requestTutorialShell({ kind: 'tab', tab: 'uploadAndLabel' })
      requestTutorialShell({ kind: 'importFolder', folder: session.sampleFilesPath })
      return
    case 'openUncroppedBlot':
      // Prompt 216 (SL-4): the Basics crop step opens blot B; the Drawing tour's steps open blot H (three rows)
      go(() => requestNavigateToImage({ imageId: session.imageIds[flowId === 'drawing' ? SAMPLE_SHAPES_INDEX : 1] }))
      requestTutorialQuantify(false) // Prompt 201: the Crop picker is hidden while Quantify is on
      return
    case 'drawingCrop':
      await ensureSample('drawnCrop')
      go(() => requestNavigateToImage({ imageId: session.imageIds[SAMPLE_SHAPES_INDEX] }))
      requestTutorialQuantify(false)
      return
    case 'quantOpen':
      go(() => requestNavigateToImage({ imageId: session.imageIds[0] }))
      requestTutorialQuantify(false)
      return
    case 'quantOn':
      // Prompt 212 (TU-37): the first-lane step starts with no regions (going back to it after the lanes were filled)
      await ensureSample('quantNone')
      notifyDataChanged('quantification_regions')
      // Prompt 220 (spec Rev 301 TU-51, C-14): the step's own shape (Rectangle, `arm`) is armed for real before its demo (see armQuantShape above)
      armQuantShape(step)
      go(() => requestNavigateToImage({ imageId: session.imageIds[0] }))
      requestTutorialQuantify(true) // waits until the image is open
      return
    case 'quantRegion':
    case 'quantTwo':
    case 'quantLanes':
    case 'quantNumbers':
      await ensureSample(step.prepare)
      armQuantShape(step) // Prompt 220 (TU-51, C-14): the background step draws a Rectangle, so it starts with Rectangle armed
      go(() => requestNavigateToImage({ imageId: session.imageIds[0] }))
      requestTutorialQuantify(true)
      return
    // Prompt 219 (spec Rev 301 TU-50): the Files and folders steps on the library tree. `filesTree`: the Import and Label tab with Spill off (the folders show);
    // `filesLibrary`: the tab only (Spill stays as the user left it); `openSampleSet`: Spill off and Sample set F open, its channels in the inspector;
    // `sourceGallery`: the sample figure holds its crop and the Gallery tab is shown
    case 'filesTree':
      requestTutorialShell({ kind: 'tab', tab: 'uploadAndLabel' })
      requestTutorialSpill(false)
      return
    case 'filesLibrary':
      requestTutorialShell({ kind: 'tab', tab: 'uploadAndLabel' })
      return
    case 'openSampleSet': {
      requestTutorialShell({ kind: 'tab', tab: 'uploadAndLabel' })
      requestTutorialSpill(false)
      requestTutorialQuantify(false)
      const setId = session.setId
      if (setId) go(() => requestNavigateToImage({ imageId: setId }))
      return
    }
    case 'sourceGallery':
      await ensureSample('figureCrop')
      notifyDataChanged('figure_cells')
      if (!isCurrent()) return
      requestTutorialShell({ kind: 'tab', tab: 'gallery' })
      return
    case 'sourceCrop':
      // Prompt 206 (TU-22): the folder picture's crop exists (made once) and the My Figures tab shows the crop cards
      await ensureSample('sourceCrop')
      notifyDataChanged('annotations') // the crop cards list the new crop (their list is read once per view)
      requestTutorialShell({ kind: 'tab', tab: 'myFigures' })
      return
    case 'selectSampleCropEntry': {
      // Prompt 218 (TU-48): the entry step selects the same crop (its entry name and protein name are empty: the planned state before the step only holds the crop); no field is focused
      await ensureSample('labelCrop')
      if (!isCurrent()) return
      notifyDataChanged('annotations')
      const progress = await window.api.tutorial.progress()
      const cropId = progress?.lastCropId ?? ''
      go(() => requestNavigateToImage({ imageId: session.imageIds[1], annotationId: cropId === '' ? undefined : cropId }))
      return
    }
    case 'selectSampleCrop': {
      // Prompt 211 (TU-33): the label step names the crop the crop step made (the second blot's newest rectangle) and starts with its name EMPTY
      await ensureSample('labelCrop')
      if (!isCurrent()) return
      notifyDataChanged('annotations')
      const progress = await window.api.tutorial.progress()
      const cropId = progress?.lastCropId ?? ''
      go(() => requestNavigateToImage({ imageId: session.imageIds[1], annotationId: cropId === '' ? undefined : cropId, then: 'editProteinName' }))
      return
    }
    case 'openSampleFigure':
      go(() => requestNavigateToFigure({ panelId: session.panelId, name: SAMPLE_FIGURE_TITLE, isTemplate: false }))
      return
    case 'openSettingsExport':
      requestTutorialShell({ kind: 'settings', open: true, page: 'save' })
      return
    case 'openReviewFigure':
      await ensureSample('figureCrop')
      go(() => requestNavigateToFigure({ panelId: session.panelId, name: SAMPLE_FIGURE_TITLE, isTemplate: false }))
      return
    case 'saveAndOpenSettings':
      await ensureSample('figureCrop')
      go(() => requestNavigateToFigure({ panelId: session.panelId, name: SAMPLE_FIGURE_TITLE, isTemplate: false }))
      await savePassportIfNone()
      return
    case 'openLadderBlot':
      go(() => requestNavigateToImage({ imageId: ladderImage }))
      requestTutorialQuantify(false) // Prompt 213: the MW marker tool is hidden while Quantify is on (a `Start all` run comes here straight from Quantification)
      requestTutorialLadder({ tool: false, picker: false, firstIfNone: false, off: true })
      return
    case 'ladderSizes':
      go(() => requestNavigateToImage({ imageId: ladderImage }))
      requestTutorialQuantify(false)
      requestTutorialLadder({ tool: true, picker: true, firstIfNone: false })
      return
    case 'ladderMarking':
      // Prompt 212 (TU-35): the mark step starts with no marks, at the ladder's first size (the user places the first two)
      await ensureSample('ladderNoMarks')
      notifyDataChanged('mw_marks')
      go(() => requestNavigateToImage({ imageId: ladderImage }))
      requestTutorialQuantify(false)
      requestTutorialLadder({ tool: true, picker: false, firstIfNone: true, firstValue: true })
      return
    case 'ladderMarks':
      await ensureSample('ladderMarks')
      go(() => requestNavigateToImage({ imageId: ladderImage }))
      requestTutorialQuantify(false)
      return
    case 'ladderFigure': {
      // Prompt 220 (spec Rev 301 TU-52, TU-47): the showcase starts from the ladder's marks, its planned crop and an EMPTY `Ladder figure` (made once), shown in My Figures
      requestTutorialLadder({ tool: false, picker: false, firstIfNone: false, off: true }) // the ladder panel of the earlier steps closes
      await ensureSample('ladderFigure')
      for (const table of ['mw_marks', 'annotations', 'figure_cells', 'figure_rows', 'figure_panels']) notifyDataChanged(table)
      if (!isCurrent()) return
      const progress = await window.api.tutorial.progress()
      const panelId = progress?.ladderPanelId ?? ''
      if (panelId !== '') go(() => requestNavigateToFigure({ panelId, name: SAMPLE_LADDER_FIGURE_TITLE, isTemplate: false }))
      return
    }
    // Prompt 311 (TU-R1): the review tour's steps, in the view-only sample package (nothing is written): the Gallery, the packed figure, the sample crop's source blot
    case 'reviewGallery':
      requestTutorialShell({ kind: 'tab', tab: 'gallery' })
      return
    case 'reviewFigure':
      go(() => requestNavigateToFigure({ panelId: session.panelId, name: SAMPLE_FIGURE_TITLE, isTemplate: false }))
      return
    case 'reviewSource':
      go(() => requestNavigateToImage({ imageId: session.imageIds[0] }))
      return
    case 'none':
      return
    default:
      step.prepare satisfies never
  }
}

// Prompt 311 (spec Rev 338 TU-P1): the steps whose view takes a moment to make ready (the step after a Finish save: Settings opens once the save is on disk; the review
// tour, whose sample package is made and opened first) say so on the card until it is ready. Other steps keep their card as it was (its size and place).
function waitsForView(step: TutorialStep, flowId: string): boolean {
  return step.prepare === 'saveAndOpenSettings' || tutorialFlowOpensPackage(flowId)
}

// Prompt 210 (TU-32): a test may give the step on screen callouts of its own (test-only, like the demo clock; the app never sets it)
function testCallouts(): readonly TutorialCallout[] | null {
  const value = (window as unknown as { __BS_TUTORIAL_TEST_CALLOUTS?: unknown }).__BS_TUTORIAL_TEST_CALLOUTS
  return Array.isArray(value) ? (value as TutorialCallout[]) : null
}

// Prompt 217 (TU-41, TU-47): a test may give the step on screen links or a demo of its own (test-only, like the callouts; the app never sets them)
function testLinks(): readonly TutorialLink[] | null {
  const value = (window as unknown as { __BS_TUTORIAL_TEST_LINKS?: unknown }).__BS_TUTORIAL_TEST_LINKS
  return Array.isArray(value) ? (value as TutorialLink[]) : null
}
function testDemo(): readonly DemoAction[] | null {
  const value = (window as unknown as { __BS_TUTORIAL_TEST_DEMO?: unknown }).__BS_TUTORIAL_TEST_DEMO
  return Array.isArray(value) ? (value as DemoAction[]) : null
}

// Prompt 210 (TU-28): the guide of a drag step, resolved now (viewport pixels). Prompt 217 (TU-39): its press dots are gone (the press marks below replace them).
interface GuideShown {
  paths: Pt[][]
}

// Prompt 217 (spec Rev 301 TU-39): one press mark per press point of the step: a CIRCLE (the start ring's look) on the point, or a RING round the control at the point
// when a circle would cover the control's text (a button such as `Done`, a file row, a field). `start` marks the drag start (the TU-18 start ring).
// Prompt 224 (TU-56): `n` is the press's number in the step (1, 2, 3: the order the user makes them)
export type PressMark = ({ kind: 'circle'; x: number; y: number; r: number; start: boolean } | { kind: 'ring'; left: number; top: number; width: number; height: number; start: boolean }) & { n: number }
const MARK_RING_PAD = 3
const CONTROL_SELECTOR = 'button, [role="button"], [role="menuitem"], [role="menuitemradio"], [role="option"], [role="listitem"], input, textarea, select, a, li'
// the control a press point lands on: the element the point names, narrowed to the control under the point (a canvas has none: the point's element)
function controlAt(point: DemoPoint, at: Pt): Element | null {
  const named = resolveDemoElement(point)
  if (!named) return null
  const deep = document.elementsFromPoint(at.x, at.y).find((e) => named.contains(e)) ?? named
  const control = deep.closest(CONTROL_SELECTOR)
  return control && named.contains(control) ? control : named
}
// whether a circle of radius r at `at` would cover text of `el` (a field always counts as text: its value and placeholder are drawn there)
function coversText(el: Element, at: Pt, r: number): boolean {
  if (el.matches('input, textarea, select')) return true
  const left = at.x - r
  const right = at.x + r
  const top = at.y - r
  const bottom = at.y + r
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if ((node.textContent ?? '').trim() === '') continue
    const range = document.createRange()
    range.selectNodeContents(node)
    for (const b of range.getClientRects()) if (b.width > 0 && b.right > left && b.left < right && b.bottom > top && b.top < bottom) return true
  }
  return false
}
// Prompt 217 (TU-39, C-15): on a split button (main part + ▾) a press point goes to the main part's centre when the step accepts a press there
function splitMain(el: Element, expect: readonly TutorialExpect[] | undefined): Element | null {
  const wrap = el.closest('[data-tutorial-split]')
  const main = wrap?.querySelector('[data-tutorial-split-main]') ?? null
  if (!main || main === el || main.contains(el)) return null
  const accepted = (expect ?? []).some((e) => e.selector !== undefined && main.matches(e.selector))
  return accepted ? main : null
}
// Prompt 224 (TU-56, TU-57): the step's press points come from shared/tutorialMarks.ts (the demo's order first; every action step has one)
function resolvePressMarks(points: readonly TutorialPressPoint[], expect: readonly TutorialExpect[] | undefined): PressMark[] {
  const marks: PressMark[] = []
  for (const { point, r, start, n, hidden, circle } of points) {
    if (hidden) continue // Prompt 227 (TU-67, P-6): a press already made (a placed ladder mark) or not live yet draws nothing; the others keep their numbers
    let at = resolveDemoPoint(point)
    if (!at) continue
    let control = controlAt(point, at)
    const main = control ? splitMain(control, expect) : null
    if (main) {
      control = main
      const b = main.getBoundingClientRect()
      at = { x: b.left + b.width / 2, y: b.top + b.height / 2 }
    }
    let mark: PressMark = { kind: 'circle', x: at.x, y: at.y, r, start, n }
    if (control && !circle && coversText(control, at, r)) {
      const b = control.getBoundingClientRect()
      mark = { kind: 'ring', left: b.left - MARK_RING_PAD, top: b.top - MARK_RING_PAD, width: b.width + 2 * MARK_RING_PAD, height: b.height + 2 * MARK_RING_PAD, start, n }
    }
    const same = marks.findIndex((m) =>
      m.kind === 'circle' && mark.kind === 'circle'
        ? Math.hypot(m.x - mark.x, m.y - mark.y) < 8
        : m.kind === 'ring' && mark.kind === 'ring' && Math.abs(m.left - mark.left) < 2 && Math.abs(m.top - mark.top) < 2 && Math.abs(m.width - mark.width) < 2
    )
    if (same < 0) marks.push(mark)
    else if (start) marks[same] = { ...marks[same], start: true }
  }
  return marks
}
export function pressMarkBox(m: PressMark): Rect {
  return m.kind === 'circle' ? { left: m.x - m.r, top: m.y - m.r, width: 2 * m.r, height: 2 * m.r } : { left: m.left, top: m.top, width: m.width, height: m.height }
}
// Prompt 212 (TU-35): a callout that names a POINT (x or y given: a place on the image, which has no element of its own) points at a small box around that point
const CALLOUT_POINT_BOX = 16
// Prompt 214: a row of a list that scrolls sideways (the navigator) is wider than the pane that shows it; its callout points at the part that is on screen, so the label sits beside
// the visible row and not 200 px away at the row's far end
function clipToScrollParents(el: Element, box: Rect): Rect | null {
  let l = box.left
  let t = box.top
  let r = box.left + box.width
  let b = box.top + box.height
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const s = getComputedStyle(p)
    if (s.overflowX === 'visible' && s.overflowY === 'visible') continue
    const pr = p.getBoundingClientRect()
    if (s.overflowX !== 'visible') {
      l = Math.max(l, pr.left)
      r = Math.min(r, pr.right)
    }
    if (s.overflowY !== 'visible') {
      t = Math.max(t, pr.top)
      b = Math.min(b, pr.bottom)
    }
  }
  return r > l && b > t ? { left: l, top: t, width: r - l, height: b - t } : null
}
function calloutBox(at: TutorialCallout['at']): Rect | null {
  if (at.x === undefined && at.y === undefined) {
    const box = resolveDemoBox(at)
    const el = box ? resolveDemoElement(at) : null
    return box && el ? clipToScrollParents(el, box) : box
  }
  const p = resolveDemoPoint(at)
  return p ? { left: p.x - CALLOUT_POINT_BOX / 2, top: p.y - CALLOUT_POINT_BOX / 2, width: CALLOUT_POINT_BOX, height: CALLOUT_POINT_BOX } : null
}

// Prompt 224 (spec Rev 302 TU-57): the boxes of what the step's text names (`shows` entries with a place), resolved now (clipped to their scroll panes)
function showBoxes(step: TutorialStep): Rect[] {
  const out: Rect[] = []
  for (const show of step.shows ?? []) {
    if (!show.at) continue
    const box = calloutBox(show.at)
    if (box && box.width > 0 && box.height > 0) out.push(box)
  }
  return out
}
// a named thing is pointed at already when a press mark, a callout target or the step's ring covers at least half of IT (a small mark inside a large named area does not)
function overlapShare(a: Rect, b: Rect): number {
  const w = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left)
  const h = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top)
  if (w <= 0 || h <= 0) return 0
  return (w * h) / Math.max(1, a.width * a.height)
}
export function showRingsFor(shown: readonly Rect[], pointers: readonly Rect[]): Rect[] {
  const out: Rect[] = []
  for (const box of shown) {
    if (pointers.some((p) => overlapShare(box, p) >= 0.5)) continue
    if (out.some((o) => overlapShare(box, o) >= 0.9)) continue
    out.push({ left: box.left - RING_PAD, top: box.top - RING_PAD, width: box.width + 2 * RING_PAD, height: box.height + 2 * RING_PAD })
  }
  return out
}

// Prompt 210 (TU-32): the callouts, resolved now: each target's box and its label's box
interface CalloutsShown {
  labels: string[]
  targets: Rect[]
  boxes: Rect[]
}

interface TutorialOverlayProps {
  session: TutorialSession
  onExit: () => void
  onChooseTour: () => void // TU-7 / Prompt 217 (TU-44): `Choose a different tour` (the start list, shown only with more than one tour), on every card
  onStartTour: (flow: string) => void // Prompt 217 (TU-41): a link on the card starts that tour at its first step (asking nothing)
  onNextTour: () => void // Prompt 204 (TU-19): `Next tour` on a finished tour started by `Start all` (the same sample goes on)
}

// the card's state: a step is being done, `Done ✓` is on screen for a moment, or the tour is finished (its last step is done)
type CardPhase = 'working' | 'done' | 'finished'

// Prompt 193: a step's text marks the names of buttons and files with backticks; the card shows them in bold (the way the rest of the app names a control), never as literal backticks
export function stepTextParts(text: string): React.ReactNode[] {
  return text.split('`').map((part, i) => (i % 2 === 1 ? <strong key={i}>{part}</strong> : part))
}

// Prompt 224 (spec Rev 302 TU-62): the `‹ ›` of the step row are one drawn chevron, mirrored, so both have the same size, weight and height and sit on the middle
// of `Step x of y` (the two text glyphs were drawn at different heights). Its size follows the button's font size (the 30 px glyph of TU-38).
function NavChevron({ back = false }: { back?: boolean }): JSX.Element {
  return (
    <svg className="bs-tutorial-nav-chevron" viewBox="0 0 10 16" aria-hidden="true" style={back ? { transform: 'scaleX(-1)' } : undefined}>
      <path d="M2.5 2 L8 8 L2.5 14" />
    </svg>
  )
}

function TutorialOverlay({ session, onExit, onChooseTour, onStartTour, onNextTour }: TutorialOverlayProps): JSX.Element {
  const flow = tutorialFlowFor(session.flow)
  const steps = flow.steps
  const [index, setIndex] = useState(() => clampTutorialStep(session.step, steps.length))
  const [phase, setPhase] = useState<CardPhase>('working')
  const [startCount, setStartCount] = useState(0) // a step chosen again (even the current one) is prepared again
  const [ring, setRing] = useState<Rect | null>(null)
  const [marks, setMarks] = useState<PressMark[]>([]) // Prompt 217 (TU-39): the step's press marks (the drag start's is the TU-18 start ring)
  const [hint, setHint] = useState<string | null>(null) // Prompt 204 (TU-18): the one refusal line, for HINT_MS
  const [hidden, setHidden] = useState(false)
  const [cardBox, setCardBox] = useState<DOMRect | null>(null)
  const [placed, setPlaced] = useState<{ left: number; top: number } | null>(null) // Prompt 204 (TU-23): where the card sits (null = its default corner)
  const [holes, setHoles] = useState<HoleRect[]>([])
  const [shaded, setShaded] = useState<HoleRect[]>([]) // Prompt 210 (TU-31): the zoom pill, dimmed again inside the image's hole
  const [supported, setSupported] = useState<string | null>(null) // TU-4: the one line of supported file types
  const [viewport, setViewport] = useState({ width: window.innerWidth, height: window.innerHeight })
  // Prompt 199 (TU-11): the demonstration cursor. `demo` is the play now on (or the last one ended); `demoLog` says per step whether its demo has played
  // (true) or could not (false: a point was not on screen). `Show me again` appears only after a play.
  const [demo, setDemo] = useState<{ index: number; n: number; live: boolean; first?: boolean } | null>(null) // Prompt 224 (TU-60): `first` = the step's own first run (held)
  const [demoLog, setDemoLog] = useState<Record<number, boolean>>({})
  const autoStarted = useRef(new Set<string>()) // Prompt 210 (TU-25): a step's demo starts by itself once per ENTRY of the step (`index:startCount`), so going back replays it
  const [wrong, setWrong] = useState(false) // Prompt 210 (TU-30): the last press was refused (the card's border is orange)
  const [guide, setGuide] = useState<GuideShown | null>(null)
  const [callouts, setCallouts] = useState<CalloutsShown | null>(null)
  const [showRings, setShowRings] = useState<Rect[]>([]) // Prompt 224 (TU-57): rings on the named things nothing else points at
  const [turn, setTurn] = useState({ entry: '', n: 0 }) // Prompt 224 (TU-56): how many of the step's numbered presses were made (the next one is shown full)
  const [watchNote, setWatchNote] = useState(false) // Prompt 224 (TU-60): a press was held back during the first demo play (`Watch first`)
  const [firstPlayDone, setFirstPlayDone] = useState('')
  const [firstPlayOn, setFirstPlayOn] = useState('') // Prompt 224 (TU-60): the entry whose first play has started (its points were found) // Prompt 224 (TU-60): the entry whose first demo play has ended (presses work from then on)
  const [confetti, setConfetti] = useState(0) // Prompt 224 (TU-61): a burst per finished tour (0 = none yet)
  const labelRefs = useRef<Array<HTMLSpanElement | null>>([])
  const scrolledFor = useRef('') // Prompt 201: the step start whose control was last brought into view
  const runKey = useRef('') // Prompt 204 (TU-20): the step and start that are on screen; a late navigation request is dropped when it is not this one
  const hintTimer = useRef<number | null>(null)
  const playCount = useRef(0)
  const cardRef = useRef<HTMLDivElement>(null)
  const step = steps[index]
  const last = index === steps.length - 1
  // Prompt 217 (TU-44): the tour picker is open over the tour (`Choose a different tour`): the input gate is off while it is up (its rows must work)
  const pickerOpen = useTutorialStartRequest() !== null
  const nextFlow = session.allTours === true ? nextTutorialFlow(flow.id) : null
  // Prompt 201 (TU-16): the step's allow list, for the key gate (Alt+1 / Alt+2) in App and the spotlight
  useEffect(() => {
    setTutorialLiveAllow(step.allow)
    return () => setTutorialLiveAllow([])
  }, [step])
  // the sample's ids never change while this overlay is up (App remounts it for a new sample), so a status reload's new, equal session object does not
  // prepare the step again: a step is prepared when it is chosen
  const [sample] = useState(session)

  useEffect(() => subscribeTutorialCardReveal(() => setHidden(false)), [])
  useEffect(
    () => () => {
      if (hintTimer.current !== null) window.clearTimeout(hintTimer.current)
    },
    []
  )

  // TU-4: built from the importer's own lists (the offered instrument formats come from the main process's format registry), never typed here
  useEffect(() => {
    let live = true
    void window.api.fileNav.importExtensions().then((ext) => {
      if (live) setSupported(supportedTypesLine(ext.instrument))
    })
    return () => {
      live = false
    }
  }, [])

  // TU-7 / TU-18: the step moves on by itself. The rule is watched while the card is `working`; a new start of the step (startCount) takes a new baseline.
  // The step's result is then written as its predefined one (main, `canonical`), before `Done ✓` shows.
  const markDone = useCallback(() => {
    setPhase('done')
    void window.api.tutorial.canonical(index).then((outcome) => {
      if (outcome.ok) for (const table of outcome.tables) notifyDataChanged(table)
      else showToast(outcome.reason, 'error')
    })
  }, [index])
  // Prompt 212: a step's rules are watched once its preparation has finished (a baseline taken while the prepare still clears or writes the sample would be stale:
  // the ladder's mark step clears its marks first). `prepared` holds the entry (`index:startCount`) whose preparation is done.
  const [prepared, setPrepared] = useState('')
  const entry = `${index}:${startCount}`
  useTutorialStepDone(step.done, entry, phase === 'working' && prepared === entry, markDone)
  // Prompt 212 (TU-35): `fill` - when its rule is met, main writes the rest of the step's result for the user (the ladder's other five marks); presses marked
  // `afterFill` (the panel's Done) are accepted from then on. `ordered` counts the step's accepted ORDERED presses (the first band, then the second).
  const [filled, setFilled] = useState('')
  const [ordered, setOrdered] = useState({ entry: '', n: 0 })
  const isFilled = filled === entry
  const orderedNow = ordered.entry === entry ? ordered.n : 0
  const fillStep = step.fill
  const markFilled = useCallback(() => {
    if (!fillStep) return
    const key = entry
    void window.api.tutorial.ensure(fillStep.ensure).then((outcome) => {
      if (!outcome.ok) {
        showToast(outcome.reason, 'error')
        return
      }
      const table = FILL_TABLES[fillStep.ensure]
      if (table) notifyDataChanged(table)
      setFilled(key)
    })
  }, [fillStep, entry])
  // Prompt 227 (TU-67): while part 2 is on, the cell it works on stays the selected cell (its alignment handles show): selected again after the figure has read the fill
  // back, and after a press elsewhere cleared the selection (a no-op while it is already the one selected cell)
  const fillSelects = step.fillSelects
  useEffect(() => {
    if (!isFilled || fillSelects === undefined || phase !== 'working') return
    selectDemoCell(fillSelects)
    const timer = window.setInterval(() => selectDemoCell(fillSelects), 500)
    return () => window.clearInterval(timer)
  }, [isFilled, fillSelects, phase])
  useTutorialStepDone(fillStep?.when, `${entry}:fill`, phase === 'working' && prepared === entry && !isFilled, markFilled)
  const expectNow: readonly TutorialExpect[] | undefined = useMemo(() => liveExpect(step.expect, { filled: isFilled, ordered: orderedNow }), [step.expect, isFilled, orderedNow])
  // Prompt 217 (TU-47): the demo of the step on screen (a test may give one of its own; read when the step is entered)
  // Prompt 227 (spec Rev 302 TU-67): a two-part step has a demo of its own for part 2 (`fillDemo`), from the moment its fill is written
  const fillPart = isFilled && step.fillDemo !== undefined
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stepDemo = useMemo(() => testDemo() ?? (fillPart ? step.fillDemo : step.demo), [step, startCount, fillPart])
  // Prompt 227: the key of the numbered presses (they count again from the fill: the ladder's `Done` is the next one then, and part 2's circles start at 1)
  const markKey = isFilled ? `${entry}:fill` : entry

  // TU-7: `Done ✓` stays about a second, then the next step starts; on the last step the tour is finished
  const stepCount = steps.length
  const go = useCallback(
    (next: number) => {
      setIndex(Math.max(0, Math.min(stepCount - 1, next)))
      setStartCount((n) => n + 1)
      setPhase('working')
      setHint(null)
      setWrong(false)
    },
    [stepCount]
  )
  useEffect(() => {
    if (phase !== 'done') return
    const timer = window.setTimeout(() => {
      if (last) setPhase('finished')
      else go(index + 1)
    }, TUTORIAL_DONE_HOLD_MS)
    return () => window.clearTimeout(timer)
  }, [phase, last, index, go])

  // Prompt 224 (spec Rev 302 TU-54): `‹` / ← and `›` / → move between steps (on the finished card ‹ goes back to the last step and › starts a `Start all` run's next
  // tour). The keys work whenever the focus is not in a text field; they are taken before the input gate (registered first), so they never reach the app.
  const stepBack = (): void => {
    if (phase === 'finished') go(stepCount - 1)
    else if (index > 0) go(index - 1)
  }
  const stepForward = (): void => {
    if (phase === 'finished') {
      if (nextFlow) onNextTour()
    } else if (last) setPhase('finished')
    else go(index + 1)
  }
  const navRef = useRef({ back: stepBack, forward: stepForward, live: true })
  useEffect(() => {
    navRef.current = { back: stepBack, forward: stepForward, live: !hidden && !pickerOpen }
  })
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !navRef.current.live) return
      const focus = document.activeElement
      if (focus instanceof HTMLElement && focus.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()
      if (event.repeat) return
      if (event.key === 'ArrowLeft') navRef.current.back()
      else navRef.current.forward()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
  // Prompt 224 (spec Rev 302 TU-61): a tour that is finished (its last step done, or `›` / `Next` on it) gets one short confetti burst from the card
  useEffect(() => {
    if (phase === 'finished') setConfetti((n) => n + 1)
  }, [phase])

  // Prompt 226 (spec Rev 302 TU-65, P-4): Spill goes back to what it was before the Files and folders tour when the tour ends: its finished card, another tour (`Start all` moving on,
  // a link, the picker) or leaving the tutorial (Exit: main puts the stored switch back too, see tutorialSession). The tree took the value down when the tour first changed it.
  useEffect(() => {
    if (flow.id === TUTORIAL_FILES_FLOW && phase === 'finished') putSpillBack()
  }, [flow.id, phase])
  useEffect(() => {
    if (flow.id !== TUTORIAL_FILES_FLOW) return
    return putSpillBack
  }, [flow.id])
  // Prompt 226 (TU-65, P-5): a step whose demo scrolled a list sideways (the sort step's Tags column) leaves it at the left again when the step is left
  useEffect(() => {
    const scrolled = (step.demo ?? []).filter((a) => a.do === 'scroll' && a.axis !== 'y')
    if (scrolled.length === 0) return
    return () => {
      for (const a of scrolled) {
        if (a.do !== 'scroll') continue
        const el = resolveDemoElement(a.in)
        if (el) el.scrollLeft = 0
      }
    }
  }, [step])

  // TU-5 / TU-18: the spotlight. Blocking is on only while the step's control is on screen (a step whose control is not found yet never traps the user; Back / Exit are always live).
  // Prompt 224 (spec Rev 302 TU-68): on EVERY step only the expected input reaches the app: the gate is on from the step's start (not only once its control is found),
  // a step with no action takes no press outside the card (`expect: []`; a card-only step's `freePresses` zones take single left presses), a right press only where the
  // step's demo shows a context menu. `allow` decides the shading only. TU-60: `watch` while the step's first demo play is on.
  const noAction = !tutorialStepHasAction(step)
  const freeZones = noAction ? step.freePresses?.zones : undefined
  const spotlightRef = useRef<{ allow: readonly string[]; target: string; active: boolean; expect?: readonly TutorialExpect[]; free?: readonly string[]; right?: boolean; watch?: boolean }>({ allow: step.allow, target: step.target, active: false, expect: expectNow })
  useEffect(() => {
    spotlightRef.current = {
      allow: step.allow,
      target: step.target,
      active: !pickerOpen && (phase !== 'finished' || ring !== null),
      expect: noAction ? (freeZones ? undefined : []) : expectNow,
      free: freeZones,
      right: (stepDemo ?? []).some((a) => a.do === 'contextMenu')
    }
  })
  const showHint = useCallback((text: string) => {
    setHint(text)
    if (hintTimer.current !== null) window.clearTimeout(hintTimer.current)
    hintTimer.current = window.setTimeout(() => {
      hintTimer.current = null
      setHint(null)
    }, HINT_MS)
  }, [])
  const hasDragStart = step.expect?.some((e) => e.drag === true && e.at !== undefined) === true
  // Prompt 212 (TU-36, TU-37): the hint names what to press: an Alt-drag pressed without Alt, a card-only step (nothing to press), a named item (`Select <item>`),
  // else the usual hint (the ring of a drag step, or the highlighted control)
  const refuse = useCallback(
    (kind: 'press' | 'undo', event?: Event): void => {
      setWrong(true) // Prompt 210 (TU-30): any refused press or key
      if (kind === 'undo') {
        showToast(TUTORIAL_UNDO_REFUSED, 'error')
        return
      }
      const altDrag = step.expect?.some((e) => e.alt === true) === true
      if (altDrag && event instanceof MouseEvent && !event.altKey) showHint(TUTORIAL_HINT_ALT)
      else if (step.cardOnly === true && step.freePresses) showHint(TUTORIAL_HINT_FREE)
      else if (step.cardOnly === true || !tutorialStepHasAction(step)) showHint(TUTORIAL_HINT_CARD)
      else if (step.hintSelect !== undefined) showHint(TUTORIAL_HINT_SELECT(step.hintSelect))
      else showHint(hasDragStart ? TUTORIAL_HINT_RING : TUTORIAL_HINT_CONTROL)
    },
    [hasDragStart, showHint, step]
  )
  const refuseRef = useRef(refuse)
  useEffect(() => {
    refuseRef.current = refuse
  })
  const watchingRef = useRef(false) // Prompt 224 (TU-60): read by the input gate at each event
  const marksRef = useRef<PressMark[]>([])
  useEffect(() => {
    marksRef.current = marks
  })
  const turnNow = turn.entry === markKey ? turn.n : 0
  // Prompt 212 (TU-35): an accepted press that matches a live ORDERED entry moves the step's order on (the first band's mark, then the second's)
  const acceptRef = useRef<(event: Event) => void>(() => undefined)
  useEffect(() => {
    acceptRef.current = (event: Event): void => {
      setWrong(false)
      if (!(event instanceof MouseEvent) || event.type !== 'pointerdown') return
      const live = (expectNow ?? []).filter((e) => e.order !== undefined)
      const el = event.target instanceof Element ? event.target : null
      if (live.length > 0 && el && expectMatch(el, event.clientX, event.clientY, live, event.altKey) !== null) setOrdered({ entry, n: orderedNow + 1 })
      // Prompt 224 (TU-56): a press on a numbered mark makes the next one the full one
      const hit = marksRef.current.find((m) => {
        const b = pressMarkBox(m)
        return event.clientX >= b.left - 8 && event.clientX <= b.left + b.width + 8 && event.clientY >= b.top - 8 && event.clientY <= b.top + b.height + 8
      })
      if (hit && hit.n > turnNow) setTurn({ entry: markKey, n: hit.n })
    }
  })
  useEffect(
    () =>
      startSpotlightBlocking(
        () => ({ ...spotlightRef.current, watch: watchingRef.current }),
        (kind, event) => refuseRef.current(kind, event),
        (event) => acceptRef.current(event),
        (menu) => requestTutorialMenu({ menu, open: true, demo: false }), // Prompt 217 (TU-39): a press the step takes for itself opens its menu (pinned)
        // Prompt 218 (TU-48): a press on an option of `Finish ▾` counts (the step is done); a Copy option runs for real, every other one says what it would do and does nothing else
        (id, real) => {
          noteTutorialFinishOption()
          if (!real) showToast(TUTORIAL_FINISH_TOASTS[id] ?? 'In your own library this would do that.')
        },
        () => setWatchNote(true) // Prompt 224 (TU-60): a press held back during the first demo play
      ),
    []
  )
  // a refused file or folder (Prompt 210, TU-30): the orange border; Prompt 212 (TU-36): a refused greyed file is a refused press (the hint too)
  useEffect(() => subscribeTutorialWrongMove((kind) => (kind === 'press' ? refuseRef.current('press') : setWrong(true))), [])
  useEffect(() => {
    if (phase !== 'working') setWrong(false)
  }, [phase])
  useEffect(() => {
    let frame = 0
    const measure = (): void => {
      frame = 0
      setViewport((v) => (v.width === window.innerWidth && v.height === window.innerHeight ? v : { width: window.innerWidth, height: window.innerHeight }))
      // Prompt 224 (TU-57): what the text names is never shaded (a hole of its own; only shading - it stays as pressable as the step says)
      const next = [...spotlightHoles(step.allow, step.target, RING_PAD), ...showBoxes(step).map((b) => ({ left: b.left - RING_PAD, top: b.top - RING_PAD, right: b.left + b.width + RING_PAD, bottom: b.top + b.height + RING_PAD }))]
      setHoles((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next))
      const nextShaded = spotlightShaded(step.allow)
      setShaded((old) => (JSON.stringify(old) === JSON.stringify(nextShaded) ? old : nextShaded))
    }
    const schedule = (): void => {
      if (frame === 0) frame = window.requestAnimationFrame(measure)
    }
    schedule()
    const timer = window.setInterval(schedule, FIND_EVERY_MS)
    const observer = new MutationObserver(schedule) // a menu or picker opening or closing under <body>, a pane appearing
    observer.observe(document.body, { childList: true, subtree: true })
    window.addEventListener('resize', schedule)
    window.addEventListener('scroll', schedule, true)
    return () => {
      if (frame !== 0) window.cancelAnimationFrame(frame)
      window.clearInterval(timer)
      observer.disconnect()
      window.removeEventListener('resize', schedule)
      window.removeEventListener('scroll', schedule, true)
    }
  }, [step, startCount])

  // starting a step: prepare the shell once, then follow its control (it may appear later, move or scroll). Prompt 204: the rings of the step before are
  // cleared first, so the demo and the spotlight only ever follow this step's control.
  useEffect(() => {
    const key = `${index}:${startCount}`
    runKey.current = key
    const isCurrent = (): boolean => runKey.current === key
    setRing(null)
    setMarks([])
    void prepareStep(step, sample, index, isCurrent, flow.id)
      .catch(() => undefined)
      .finally(() => {
        if (isCurrent()) setPrepared(key) // Prompt 212: the step's rules are watched from here on
      })
    const find = (): void => {
      if (!isCurrent()) return
      const el = findTutorialTarget(step.target)
      if (!el) {
        setRing(null)
        return
      }
      let r = el.getBoundingClientRect()
      // Prompt 201 (TU-16): a control below the fold of its pane (the chart strip under the Quantify bar graph) is brought into view once per start of the step
      // Prompt 226 (TU-66): a step whose demo scrolls a box down (the chart step) shows that scroll; it does not scroll the control into view first
      if (!demoScrollsDown(step.demo) && scrolledFor.current !== key && (r.bottom > window.innerHeight || r.top < 0 || r.right > window.innerWidth || r.left < 0)) {
        scrolledFor.current = key
        el.scrollIntoView({ block: 'center', inline: 'nearest' })
        r = el.getBoundingClientRect()
      }
      // Prompt 220 (spec Rev 301 TU-52, C-42): a part of the control drawn in a layer of its own (the ladder panel's title list) is inside the frame too, so the frame goes round
      // the panel AND its open list and never runs through the list
      let box = { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
      for (const part of document.querySelectorAll(`[data-tutorial-ring-part="${step.target}"]`)) {
        const p = part.getBoundingClientRect()
        if (p.width > 0 && p.height > 0) box = { left: Math.min(box.left, p.left), top: Math.min(box.top, p.top), right: Math.max(box.right, p.right), bottom: Math.max(box.bottom, p.bottom) }
      }
      setRing((old) => {
        const next = { left: box.left - RING_PAD, top: box.top - RING_PAD, width: box.right - box.left + 2 * RING_PAD, height: box.bottom - box.top + 2 * RING_PAD }
        return old && old.left === next.left && old.top === next.top && old.width === next.width && old.height === next.height ? old : next
      })
    }
    find()
    const timer = window.setInterval(find, FIND_EVERY_MS)
    return () => window.clearInterval(timer)
  }, [step, startCount, sample, index, flow.id])

  useLayoutEffect(() => {
    const box = cardRef.current?.getBoundingClientRect() ?? null
    setCardBox((old) => (old && box && old.left === box.left && old.top === box.top && old.width === box.width ? old : box))
  }, [index, ring, marks, hidden, placed, phase])

  // Prompt 204 (TU-23): the card's size changes with its text (a line appears or goes): the card is placed again when its size changes, so its edge never leaves the window
  const [cardSize, setCardSize] = useState(0)
  useEffect(() => {
    const card = cardRef.current
    if (!card || hidden || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => setCardSize((n) => n + 1))
    observer.observe(card)
    return () => observer.disconnect()
  }, [hidden])

  // Prompt 204 (TU-23): the card goes to the side away from its control and the start ring (re-placed when either moves, or the card's size changes)
  useLayoutEffect(() => {
    const card = cardRef.current
    if (!card || hidden) return
    // the card must not cover the start point of a drag (its handle or ring), nor the control itself when that is a small box (a whole canvas or table is
    // too big to go round: the start point is what the step asks the user to reach)
    const avoid: Rect[] = []
    for (const m of marks) avoid.push(pressMarkBox(m)) // Prompt 217 (TU-39): every press mark (the drag start's too) stays clear of the card
    // Prompt 224 (TU-68): and where each guided drag ENDS (the bigger card of TU-55 came down over the Rectangle's far corner: the release landed on the card)
    for (const path of guide?.paths ?? []) {
      const end = path[path.length - 1]
      avoid.push({ left: end.x - 24, top: end.y - 24, width: 48, height: 48 })
    }
    if (ring && ring.width * ring.height <= 0.25 * window.innerWidth * window.innerHeight) avoid.push({ left: ring.left + RING_PAD, top: ring.top + RING_PAD, width: ring.width - 2 * RING_PAD, height: ring.height - 2 * RING_PAD + (step.keepClearBelow ?? 0) })
    // Prompt 210 (TU-32): the callouts' targets (the small ones) are kept clear too
    for (const t of callouts?.targets ?? []) if (t.width * t.height <= 0.25 * window.innerWidth * window.innerHeight) avoid.push(t)
    // Prompt 226 (TU-66, P-8): boxes the step names with `keepClear` (the Quantify results table) are kept clear whatever their size
    for (const point of step.keepClear ?? []) {
      const box = resolveDemoBox(point)
      if (box) avoid.push({ left: box.left, top: box.top, width: box.width, height: box.height })
    }
    if (avoid.length === 0) {
      setPlaced(null)
      return
    }
    const r = card.getBoundingClientRect()
    if (r.width <= 0 || r.height <= 0) return // not laid out yet: a zero-size card would be placed off the window's edge
    const spot = cardCornerFor({ width: r.width, height: r.height }, { width: window.innerWidth, height: window.innerHeight }, avoid)
    setPlaced((old) => (old && old.left === spot.left && old.top === spot.top ? old : { left: spot.left, top: spot.top }))
  }, [index, step, ring, marks, guide, hidden, phase, viewport, cardSize, callouts])

  // Prompt 210 (TU-28, TU-32): the guide and the callouts are resolved on every frame while they are shown, so they follow a pan, a zoom, a scroll or a resize
  // Prompt 212 (TU-35): a step whose presses are at given points (the ladder's two marks) shows its press markers too, like a drag step
  // Prompt 217 (TU-39): the press marks are resolved on the same frames (they follow the image and the controls), while the step is working
  // Prompt 220 (spec Rev 301 TU-52): a card-only showcase (its demo applies planned states, TU-47) asks for no press: its drags draw no dotted guide and no press marks
  const showcaseOnly = step.cardOnly === true && demoIsShowcase(stepDemo)
  const guideDef = phase === 'working' && !hidden && ring !== null && demoHasDrag(stepDemo) && !showcaseOnly ? stepDemo ?? null : null
  const showCallouts = phase === 'working' && !hidden
  // Prompt 227 (TU-67): every press point of the step with its number, those not live now hidden (they keep their numbers: the ladder's `Done` is 3 after the fill)
  const markPoints = useMemo(() => (showcaseOnly ? [] : tutorialPressPoints(step, step.expect, stepDemo, { filled: isFilled, ordered: orderedNow })), [step, stepDemo, showcaseOnly, isFilled, orderedNow])
  useEffect(() => {
    if (!guideDef && !showCallouts) {
      setGuide(null)
      setCallouts(null)
      setMarks([])
      setShowRings([])
      return
    }
    const g = guideDef ? demoGuide(guideDef) : null
    let raf = 0
    const tick = (): void => {
      if (g) {
        const paths = g.paths.map((path) => path.map((p) => resolveDemoPoint(p)).filter((p): p is Pt => p !== null)).filter((path) => path.length > 1)
        const next = { paths }
        setGuide((old) => (old && JSON.stringify(old) === JSON.stringify(next) ? old : next))
      } else setGuide(null)
      const nextMarks = showCallouts ? resolvePressMarks(markPoints, expectNow) : []
      setMarks((old) => (JSON.stringify(old) === JSON.stringify(nextMarks) ? old : nextMarks))
      const defs = showCallouts ? testCallouts() ?? step.callouts ?? null : null
      if (defs && defs.length > 0) {
        const found = defs.map((d) => ({ label: d.label, box: calloutBox(d.at) })).filter((d): d is { label: string; box: Rect } => d.box !== null)
        const sizes = found.map((_, i) => {
          const el = labelRefs.current[i]
          return el ? { width: el.offsetWidth, height: el.offsetHeight } : { width: 0, height: 0 }
        })
        const card = cardRef.current?.getBoundingClientRect() ?? null
        const cardRect = card ? { left: card.left, top: card.top, width: card.width, height: card.height } : null
        const targets = found.map((d) => ({ left: d.box.left, top: d.box.top, width: d.box.width, height: d.box.height }))
        const boxes = placeCalloutLabels(targets, sizes, cardRect, { width: window.innerWidth, height: window.innerHeight }, CALLOUT_LABEL_GAP_PX)
        const next = { labels: found.map((d) => d.label), targets, boxes }
        setCallouts((old) => (old && JSON.stringify(old) === JSON.stringify(next) ? old : next))
      } else setCallouts(null)
      // Prompt 224 (TU-57): a ring on each named thing that no press mark, callout or the step's own ring points at already
      if (showCallouts) {
        const pointers: Rect[] = nextMarks.map(pressMarkBox)
        for (const d of defs ?? []) {
          const b = calloutBox(d.at)
          if (b) pointers.push(b)
        }
        const target = findTutorialTarget(step.target)
        if (target) {
          const r = target.getBoundingClientRect()
          pointers.push({ left: r.left, top: r.top, width: r.width, height: r.height })
        }
        const rings = showRingsFor(showBoxes(step), pointers)
        setShowRings((old) => (JSON.stringify(old) === JSON.stringify(rings) ? old : rings))
      } else setShowRings([])
      raf = window.requestAnimationFrame(tick)
    }
    raf = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(raf)
  }, [guideDef, showCallouts, step, markPoints, expectNow])

  // Prompt 210 (TU-29): the card's dotted arrows. A callout step: one per callout target. A drag step: to the start ring, its head ARROW_GAP_PX outside the ring's
  // edge. Any other step: to the control's ring box, ARROW_GAP_PX outside it. TU-20: an arrow is drawn only with a visible line whose end is not under the card.
  // Prompt 217 (spec Rev 301 TU-40, TU-29 and TU-32 amended): a step that shows a press mark has NO card arrow (the mark shows the place); a callout step has no card arrow
  // either: each callout's arrow runs from its own label to its target. Only a step with neither points the card's arrow at its control. The finished card has none (TU-43).
  const arrows: ArrowLine[] = []
  if (cardBox && !hidden && phase === 'working') {
    if (callouts && callouts.targets.length > 0) {
      callouts.targets.forEach((t, i) => {
        const label = callouts.boxes[i]
        const line = label ? arrowToBox(label, t) : null
        if (line && arrowVisible(line, label)) arrows.push(line)
      })
    } else if (marks.length === 0 && ring && flow.noCardArrow !== true) { // Prompt 219 (TU-50): a tour may have no card arrow on any step
      const line = arrowToBox(cardBox, ring)
      if (line && arrowVisible(line, cardBox)) arrows.push(line)
    }
  }

  // TU-11 / Prompt 210 (TU-24, TU-25): the step's demo plays DEMO_START_DELAY_MS after its control is found, each time the step is entered, while the card is working
  const demoAllowed = phase === 'working' && !hidden && stepDemo !== undefined && stepDemo.length > 0
  const demoFound = ring !== null
  const entryKey = `${index}:${startCount}${fillPart ? ':fill' : ''}` // Prompt 227: part 2 of a two-part step is a new entry for its demo (it plays, held at first, again)
  useEffect(() => {
    if (!demoAllowed || !demoFound || autoStarted.current.has(entryKey)) return
    const timer = window.setTimeout(() => {
      if (autoStarted.current.has(entryKey)) return
      autoStarted.current.add(entryKey)
      playCount.current += 1
      setDemo({ index, n: playCount.current, live: true, first: true })
    }, DEMO_START_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [demoAllowed, demoFound, index, entryKey])
  // a play left running when the step changes is stopped at once (Prompt 210, TU-25); that step may offer `Show me again` from now on
  useEffect(() => {
    if (!demo || !demo.live || demo.index === index) return
    setDemoLog((log) => ({ ...log, [demo.index]: true }))
    setDemo({ ...demo, live: false })
  }, [demo, index])
  useEffect(() => {
    setDemo((d) => (d && d.live ? { ...d, live: false } : d)) // a new entry (even of the same step) stops a run in progress; its own run starts after the delay
  }, [entryKey])
  const demoActive = demo !== null && demo.live && demo.index === index && phase === 'working' && !hidden
  // Prompt 224 (spec Rev 302 TU-60): the step's FIRST play (its own run, not `Show me again`) holds presses back until it ends
  const watching = demoActive && demo?.first === true && firstPlayDone !== entryKey && firstPlayOn === entryKey
  useEffect(() => {
    watchingRef.current = watching
  })
  const firstPlayStarted = (): void => setFirstPlayOn(entryKey)
  const firstPlayEnded = (): void => {
    setFirstPlayDone(entryKey)
    setWatchNote(false)
  }
  useEffect(() => {
    setWatchNote(false)
  }, [entryKey])
  useEffect(() => {
    if (!watching) setWatchNote(false)
  }, [watching])
  const demoEnded = (played: boolean): void => {
    setDemoLog((log) => ({ ...log, [index]: played }))
    setDemo((d) => (d && d.index === index ? { ...d, live: false } : d))
  }
  const demoStopped = (): void => {
    setDemoLog((log) => ({ ...log, [index]: true }))
    setDemo((d) => (d && d.index === index ? { ...d, live: false } : d))
  }
  const replayDemo = (): void => {
    playCount.current += 1
    setDemo({ index, n: playCount.current, live: true, first: false })
  }
  const canReplay = demoAllowed && demoLog[index] === true && !demoActive
  // Prompt 217 (spec Rev 301 TU-47): a card-only step's showcase demo: before each play the step is prepared again (so every play starts from the same state), and each
  // checkpoint applies its planned state; the two run in order (one queue), so a slow preparation never lands after the checkpoint it precedes
  const showcase = phase === 'working' && step.cardOnly === true && demoIsShowcase(stepDemo)
  const showcaseQueue = useRef<Promise<void>>(Promise.resolve())
  const showcasePlayStart = (): void => {
    const key = runKey.current
    showcaseQueue.current = showcaseQueue.current.then(() => prepareStep(step, sample, index, () => runKey.current === key, flow.id)).catch(() => undefined)
  }
  const showcaseApply = (state: TutorialCanonical): void => {
    const key = runKey.current
    showcaseQueue.current = showcaseQueue.current
      .then(async () => {
        if (runKey.current !== key) return
        const outcome = await window.api.tutorial.showcase(index, state)
        if (outcome.ok) for (const table of outcome.tables) notifyDataChanged(table)
        else showToast(outcome.reason, 'error')
      })
      .catch(() => undefined)
  }

  // Prompt 217 (spec Rev 301 TU-46, A-4): a step change (any route, the finished card) closes what the step opened: the tutorial's menus and the windows that listen
  const finished = phase === 'finished'
  useEffect(() => {
    noteTutorialStepChange()
    closeTutorialMenus()
    hideDemoContextMenu()
    if (step.prepare !== 'saveAndOpenSettings') closeVerifyPassport() // the Verify result belongs to its own step
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry, finished])
  useEffect(
    () => () => {
      noteTutorialStepChange()
      closeTutorialMenus()
    },
    []
  )

  const cardStyle = placed && !hidden ? { left: placed.left, top: placed.top, right: 'auto', bottom: 'auto' } : undefined
  const calloutDefs = showCallouts ? testCallouts() ?? step.callouts ?? [] : []
  const links = testLinks() ?? (phase === 'finished' ? flow.finishedLinks : step.links) ?? []
  const hasDemoSlot = phase !== 'finished' && stepDemo !== undefined && stepDemo.length > 0

  return (
    <div className="bs-tutorial-layer" aria-live="polite">
      {ring && (
        <svg className="bs-tutorial-dim" aria-hidden="true" data-testid="tutorial-dim">
          <defs>
            <mask id="bs-tutorial-dim-mask" maskUnits="userSpaceOnUse" x="0" y="0" width={viewport.width} height={viewport.height}>
              <rect x="0" y="0" width={viewport.width} height={viewport.height} fill="white" />
              {holes.map((h, i) => {
                const c = clipHole(h, viewport.width, viewport.height)
                return c ? <rect key={i} x={c.left} y={c.top} width={c.right - c.left} height={c.bottom - c.top} fill="black" /> : null
              })}
              {shaded.map((h, i) => {
                const c = clipHole(h, viewport.width, viewport.height)
                return c ? <rect key={`s${i}`} data-shaded="true" x={c.left} y={c.top} width={c.right - c.left} height={c.bottom - c.top} rx={(c.bottom - c.top) / 2} fill="white" /> : null
              })}
            </mask>
          </defs>
          <rect x="0" y="0" width={viewport.width} height={viewport.height} mask="url(#bs-tutorial-dim-mask)" />
        </svg>
      )}
      {ring && phase !== 'finished' && <div className="bs-tutorial-ring" style={{ left: ring.left, top: ring.top, width: ring.width, height: ring.height }} />}
      {/* Prompt 217 (TU-39): one press mark per press point (the drag start's carries the TU-18 test id); never on the finished card (TU-43) */}
      {!hidden &&
        phase === 'working' &&
        marks.map((m, i) => {
          const box = pressMarkBox(m)
          // Prompt 224 (spec Rev 302 TU-56): with more than one press each mark shows its number; only the next one to make is full, the others dimmer
          // Prompt 227 (TU-67): the number is the press's place in the whole step (a press made already draws nothing); the next one is the first still on screen
          const numbered = markPoints.length > 1
          const later = numbered && m.n !== Math.max(turnNow + 1, Math.min(...marks.map((x) => x.n)))
          return (
            <div
              key={`mark${i}`}
              className={`bs-tutorial-startring bs-tutorial-press-mark bs-tutorial-press-mark--${m.kind}${later ? ' bs-tutorial-press-mark--later' : ''}`}
              data-testid={m.start ? 'tutorial-start-ring' : 'tutorial-press-mark'}
              data-mark={m.kind}
              data-mark-n={numbered ? m.n : undefined}
              style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
            >
              {numbered && <span className="bs-tutorial-press-number">{m.n}</span>}
            </div>
          )
        })}
      {guide && guide.paths.length > 0 && (
        <svg className="bs-tutorial-guide" aria-hidden="true" data-testid="tutorial-guide">
          {guide.paths.map((path, i) => (
            <g key={`p${i}`} data-testid="tutorial-guide-path" data-points={path.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join(' ')}>
              <polyline className="bs-tutorial-guide-halo" points={path.map((p) => `${p.x},${p.y}`).join(' ')} />
              <polyline className="bs-tutorial-guide-line" points={path.map((p) => `${p.x},${p.y}`).join(' ')} />
            </g>
          ))}
        </svg>
      )}
      <TutorialDemoCursor
        actions={stepDemo ?? null}
        playKey={demo?.n ?? 0}
        active={demoActive}
        onEnd={demoEnded}
        onStop={demoStopped}
        onPlayStart={showcase ? showcasePlayStart : undefined}
        onApply={showcase ? showcaseApply : undefined}
        holdFirst={demo?.first === true && firstPlayDone !== entryKey}
        onFirstPlayStart={firstPlayStarted}
        onFirstPlayEnd={firstPlayEnded}
        stepIndex={demo?.index}
      />
      {arrows.length > 0 && (
        <svg className="bs-tutorial-arrow" aria-hidden="true">
          <defs>
            <marker id="bs-tutorial-head" viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="12" markerHeight="12" orient="auto-start-reverse">
              <path d="M0 0 L10 5 L0 10 z" />
            </marker>
          </defs>
          {arrows.map((a, i) => (
            <g key={i}>
              <line className="bs-tutorial-arrow-halo" x1={a.x1} y1={a.y1} x2={a.x2} y2={a.y2} />
              <line className="bs-tutorial-arrow-line" data-testid="tutorial-arrow-line" x1={a.x1} y1={a.y1} x2={a.x2} y2={a.y2} markerEnd="url(#bs-tutorial-head)" />
            </g>
          ))}
        </svg>
      )}
      {calloutDefs.map((c, i) => {
        const box = callouts && callouts.labels[i] === c.label ? callouts.boxes[i] : undefined
        return (
          <span
            key={i}
            ref={(el) => {
              labelRefs.current[i] = el
            }}
            className="bs-tutorial-callout-label"
            data-testid="tutorial-callout-label"
            style={box ? { left: box.left, top: box.top } : { left: 0, top: 0, visibility: 'hidden' }}
          >
            {c.label}
          </span>
        )
      })}
      {phase === 'finished' && confetti > 0 && cardBox && !hidden && <TutorialConfetti key={confetti} card={cardBox} />}
      {/* Prompt 224 (TU-57): a ring on each thing the text names that nothing else points at */}
      {!hidden &&
        phase === 'working' &&
        showRings.map((r, i) => <div key={`show${i}`} className="bs-tutorial-show-ring" data-testid="tutorial-show-ring" style={{ left: r.left, top: r.top, width: r.width, height: r.height }} />)}
      {hidden ? (
        <button type="button" className="bs-btn-bare bs-tutorial-pill" onClick={() => setHidden(false)}>
          Tutorial · step {index + 1} of {steps.length}
        </button>
      ) : (
        <div
          ref={cardRef}
          className={`bs-tutorial-card${wrong && phase === 'working' ? ' bs-tutorial-card--wrong' : ''}${phase === 'finished' && prefersReducedMotion() ? ' bs-tutorial-card--pulse' : ''}`} 
          role="dialog"
          aria-label="Tutorial"
          style={cardStyle}
          data-wrong={wrong && phase === 'working' ? 'true' : undefined}
          data-first-play={!demoAllowed ? 'none' : firstPlayDone === entryKey ? 'done' : 'pending'} // Prompt 224 (TU-60): read by the tests (presses are held until 'done')
        >
          <div className="bs-tutorial-card-head">
            <h3 className="bs-tutorial-card-title">{phase === 'finished' ? `You finished ${flow.title}` : step.title}</h3>
            <button type="button" className="bs-btn-bare bs-tutorial-link" onClick={() => setHidden(true)} title="Hide the tutorial card">
              Hide
            </button>
          </div>
          {phase === 'finished' ? (
            nextFlow && <p className="bs-tutorial-card-text">{TUTORIAL_NEXT_TOUR(nextFlow.title)}</p>
          ) : (
            <p className="bs-tutorial-card-text">{stepTextParts(step.text)}</p>
          )}
          {/* Prompt 224 (TU-54): the first card of each tour says how to move with the keys (muted, small) */}
          {phase === 'working' && index === 0 && <p className="bs-tutorial-card-keys" data-testid="tutorial-keys-line">{TUTORIAL_ARROW_KEYS_LINE}</p>}
          {phase === 'working' && step.supportedTypes && supported && <p className="bs-tutorial-card-types">{supported}</p>}
          {/* Prompt 311 (spec Rev 338 TU-P1): until the step's view is ready (Settings after a save, the next tab, the review package) the card says so, so it never looks frozen */}
          {phase === 'working' && prepared !== entry && waitsForView(step, flow.id) && <p className="bs-tutorial-card-wait" data-tutorial-preparing="">{TUTORIAL_PREPARING}</p>}
          {phase === 'working' && (prepared === entry || !waitsForView(step, flow.id)) && !ring && step.target !== '' && <p className="bs-tutorial-card-wait">Looking for the control… (it shows once the step&apos;s tab has opened)</p>}
          {/* Prompt 224 (TU-60): a press held back during the first demo play (muted; not a wrong move: no orange border) */}
          {phase === 'working' && watchNote && !hint && (
            <p className="bs-tutorial-watch" role="status" data-testid="tutorial-watch">
              {TUTORIAL_WATCH_FIRST}
            </p>
          )}
          {phase === 'working' && hint && (
            <p className="bs-tutorial-hint" role="status" data-testid="tutorial-hint">
              {hint}
            </p>
          )}
          {phase === 'done' && <p className="bs-tutorial-done" role="status">Done ✓</p>}
          {/* Prompt 217 (spec Rev 301 TU-41): links to other tours (text links; a press starts that tour at its first step, asking nothing) */}
          {links.length > 0 && (
            <p className="bs-tutorial-links">
              {links.map((link) => (
                <button key={`${link.tour}:${link.text}`} type="button" className="bs-btn-bare bs-tutorial-tour-link" data-tour-link={link.tour} onClick={() => onStartTour(link.tour)}>
                  {link.text}
                </button>
              ))}
            </p>
          )}
          <div className="bs-tutorial-actions">
            {TUTORIAL_FLOWS.length > 1 && (
              <button type="button" className="bs-btn bs-tutorial-btn" onClick={onChooseTour}>
                Choose a different tour
              </button>
            )}
            <button type="button" className={`bs-btn bs-tutorial-btn${phase === 'finished' && nextFlow === null ? ' bs-tutorial-btn--primary bs-btn--primary' : ''}`} onClick={onExit}>
              Exit tutorial
            </button>
          </div>
          {/* Prompt 217 (spec Rev 301 TU-38, TU-43): ONE bottom row, anchored to the card's bottom edge: `‹  Step x of y  ›` (32 px buttons, 20 px arrows) and the slot of
              `Show me again` (there from the start, disabled until the first play ends: the card never changes size). `›` on the last step shows the finished card,
              whose counter reads `Done`; `‹` there goes back to the last step; `›` on the finished card of a `Start all` run starts the next tour. */}
          <div className="bs-tutorial-nav-row" data-testid="tutorial-nav-row">
            <button type="button" className="bs-btn bs-btn--quiet bs-btn--icon bs-btn--glyph bs-tutorial-nav" aria-label="Previous step" disabled={phase !== 'finished' && index === 0} onClick={stepBack}>
              <NavChevron back />
            </button>
            <span className="bs-tutorial-card-kicker">{phase === 'finished' ? 'Done' : `Step ${index + 1} of ${steps.length}`}</span>
            <button
              type="button"
              className="bs-btn bs-btn--quiet bs-btn--icon bs-btn--glyph bs-tutorial-nav"
              aria-label={phase === 'finished' && nextFlow ? `Next tour: ${nextFlow.title}` : 'Next step'}
              disabled={phase === 'finished' && nextFlow === null}
              onClick={stepForward}
            >
              <NavChevron />
            </button>
            {hasDemoSlot && (
              <button type="button" className="bs-btn-bare bs-tutorial-link bs-tutorial-show-again" disabled={!canReplay} onClick={replayDemo}>
                Show me again
              </button>
            )}
            {/* Prompt 224 (spec Rev 302 TU-58): a step with no action has the card's one primary button, `Next` (‹ › and ← → still work) */}
            {phase === 'working' && noAction && (
              <button type="button" className="bs-btn bs-btn--primary bs-tutorial-btn bs-tutorial-btn--primary bs-tutorial-next" data-testid="tutorial-next" onClick={stepForward}>
                {TUTORIAL_NEXT}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export default TutorialOverlay
