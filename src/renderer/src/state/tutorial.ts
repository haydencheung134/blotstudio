// Prompt 181 (spec Rev 277 TU-1..TU-3) - the renderer's tutorial state: the running session (the sample library is open; null = no tutorial), the request
// to start one (the confirmation, from the title bar or Settings), and the one-shot `prepare` requests each step sends to the part of the shell that owns it
// (the Import strip, the tab switch). Opening an image / a crop / a figure reuses navigateToImage / navigateToFigure.
// Prompt 198 (TU-7, TU-8): the start request carries the tour; two counters (figure saves, Verify results) let a step see that its result happened; the refusal
// helper and the folder rule keep the tutorial in its sample folder.
import type { SettingsPageId } from '../../../shared/settingsPages'
import { useSyncExternalStore } from 'react'
import type { TutorialSession } from '../../../shared/libraryTypes'
import type { AnnotationTool } from '../../../shared/annotationTypes'
import { DEFAULT_TUTORIAL_FLOW, TUTORIAL_QUANT_KEYS, TUTORIAL_REFUSED } from '../../../shared/tutorialSteps'
import { SAMPLE_LADDER_INDEX } from '../../../shared/tutorialSample'
import { showToast } from './toast'

let session: TutorialSession | null = null
export interface TutorialStartRequest {
  step: number
  flow: string
  fromSettings?: boolean // R-1 (Prompt 347): the `Start` of a tour's row in Settings > Tutorials
}
let startRequest: TutorialStartRequest | null = null // the step and tour the start confirmation is asking about (null = closed)
const listeners = new Set<() => void>()
const emit = (): void => listeners.forEach((l) => l())
function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function setTutorialSession(next: TutorialSession | null): void {
  session = next
  emit()
}
export function tutorialSession(): TutorialSession | null {
  return session
}
export function isTutorialNow(): boolean {
  return session !== null
}
export function useTutorialSession(): TutorialSession | null {
  return useSyncExternalStore(subscribe, tutorialSession)
}
// Prompt 212 (spec Rev 300 B-4): the Import strip's `Images only` is ignored only while the `Files and folders` tour runs (it shows the greyed files it teaches)
export const TUTORIAL_FILES_FLOW = 'files'
export function tutorialShowsAllFiles(current: TutorialSession | null = session): boolean {
  return current !== null && current.flow === TUTORIAL_FILES_FLOW
}

// `?` (title bar; K-3, Prompt 282: the text `Tutorial` button is gone) and `Start tutorial` (Settings) ask first: starting closes this library and relaunches
export function requestTutorialStart(step = 0, flow: string = DEFAULT_TUTORIAL_FLOW, fromSettings = false): void {
  startRequest = { step, flow, fromSettings }
  emit()
}
export function closeTutorialStartRequest(): void {
  startRequest = null
  emit()
}
// TU-10: the start modal's tour list (shown only with more than one tour)
export function setTutorialStartFlow(flow: string): void {
  if (startRequest) startRequest = { ...startRequest, flow }
  emit()
}
export function useTutorialStartRequest(): TutorialStartRequest | null {
  return useSyncExternalStore(subscribe, () => startRequest)
}

// ----- step preparation -----
export type TutorialShellRequest = { kind: 'tab'; tab: 'uploadAndLabel' | 'myFigures' | 'gallery' } | { kind: 'importFolder'; folder: string } | { kind: 'settings'; open: boolean; page?: SettingsPageId }
const shellListeners = new Set<(request: TutorialShellRequest) => void>()
export function requestTutorialShell(request: TutorialShellRequest): void {
  for (const listener of shellListeners) listener(request)
}
export function subscribeTutorialShell(listener: (request: TutorialShellRequest) => void): () => void {
  shellListeners.add(listener)
  return () => shellListeners.delete(listener)
}

// the title bar's `?` while a tutorial runs: shows the card again (it may be hidden)
const revealListeners = new Set<() => void>()
export function revealTutorialCard(): void {
  for (const listener of revealListeners) listener()
}
export function subscribeTutorialCardReveal(listener: () => void): () => void {
  revealListeners.add(listener)
  return () => revealListeners.delete(listener)
}

// ----- results the steps wait for (TU-7) -----
// Bumped where the result happens: a figure save finished (both Save paths, after the save toast) and a Verify result was shown. A step reads the count at its
// start (its baseline) and is done when it has moved.
let saveCount = 0
let verifyCount = 0
// Prompt 200 (TU-14): the Ladder tool chosen in the MW marker picker, and a ladder chosen (the chooser or the panel's title menu)
let ladderToolCount = 0
let ladderPickCount = 0
export function noteTutorialFigureSaved(): void {
  saveCount++
}
export function noteTutorialVerifyShown(): void {
  verifyCount++
}
export function noteTutorialLadderTool(): void {
  ladderToolCount++
}
export function noteTutorialLadderPick(): void {
  ladderPickCount++
}
// Prompt 201 (TU-16): Quantify turned on (bumped by App where the tool becomes `quantify`, from the button or Alt+1)
let quantOnCount = 0
export function noteTutorialQuantOn(): void {
  quantOnCount++
}
// Prompt 204 (TU-20): the Crop shape list opened (drawing tour step 1); bumped where the tool picker's list opens
let toolListCount = 0
export function noteTutorialToolList(): void {
  toolListCount++
}
// Prompt 218 (TU-49): a Crop shape CHOSEN from the picker's list by the user (the drawing tour's first step is done on it); the demo's pick chooses nothing
let toolChoiceCount = 0
export function noteTutorialToolChosen(): void {
  toolChoiceCount++
}
// Prompt 218 (TU-48): an option of `Finish ▾` pressed during the basics' last step (the spotlight's option rule bumps it; it counts for every option)
let finishOptionCount = 0
export function noteTutorialFinishOption(): void {
  finishOptionCount++
}
// Prompt 206 (TU-22): a file the Import strip refused (its message is raised), an image set on the canvas (a new image row, not a reload of the same one), and a
// `Go to source` reveal shown in the navigator. The files tour's steps start no image themselves, so only a user's open counts there.
let refusalCount = 0
let imageOpenedCount = 0
let revealCount = 0
export function noteTutorialRefusal(): void {
  refusalCount++
  noteTutorialWrongMove('press') // Prompt 210 (TU-30): a refused file is a wrong move too; Prompt 212 (TU-36): refused like any wrong press (the card shows its hint)
}
// Prompt 212 (TU-35, TU-36): the ladder panel's `Done` was pressed; an image set was opened in the navigator
let ladderDoneCount = 0
let setOpenCount = 0
export function noteTutorialLadderDone(): void {
  ladderDoneCount++
}
export function noteTutorialSetOpened(): void {
  setOpenCount++
}

// Prompt 210 (spec Rev 300 TU-30): a wrong move (a refused press, key or file) turns the tutorial card's border orange until the next accepted action or a step
// change. The overlay listens; a refusal made outside the overlay (the Import strip, a refused folder, the shell's refusal toast) tells it here.
// Prompt 212 (TU-36): `press` = a press refused like one the spotlight stops (the card shows its one-line hint too); `border` (the default) = the orange border only.
export type TutorialWrongMove = 'border' | 'press'
const wrongMoveListeners = new Set<(kind: TutorialWrongMove) => void>()
export function noteTutorialWrongMove(kind: TutorialWrongMove = 'border'): void {
  if (!isTutorialNow()) return
  for (const listener of wrongMoveListeners) listener(kind)
}
export function subscribeTutorialWrongMove(listener: (kind: TutorialWrongMove) => void): () => void {
  wrongMoveListeners.add(listener)
  return () => wrongMoveListeners.delete(listener)
}
// Prompt 219 (spec Rev 301 TU-50): the Files and folders tour's results, each bumped where the user's own press does it: an image row clicked in the library tree, a
// folder opened there, a channel of the open set chosen and one hidden, Spill switched on, the tree sorted by Name and by a date, a figure opened from the Gallery
let treeImageOpenCount = 0
let folderOpenCount = 0
let channelChoiceCount = 0
let channelHideCount = 0
let spillOnCount = 0
let sortNameCount = 0
let sortDateCount = 0
let galleryFigureOpenCount = 0
export function noteTutorialTreeImageOpened(): void {
  treeImageOpenCount++
}
export function noteTutorialFolderOpened(): void {
  folderOpenCount++
}
export function noteTutorialChannelChosen(): void {
  channelChoiceCount++
}
export function noteTutorialChannelHidden(): void {
  channelHideCount++
}
export function noteTutorialSpillOn(): void {
  spillOnCount++
}
export function noteTutorialSort(field: string): void {
  if (field === 'name') sortNameCount++
  else if (field === 'edited' || field === 'created') sortDateCount++
}
export function noteTutorialGalleryFigure(): void {
  galleryFigureOpenCount++
}
// Prompt 219 (TU-50): a files tour step asks the library tree to show Spill off (the folder steps need the folders; a step started again, or gone back to, finds them). Taken once.
let spillRequest: boolean | null = null
const spillListeners = new Set<() => void>()
export function requestTutorialSpill(on: boolean): void {
  spillRequest = on
  spillListeners.forEach((l) => l())
}
export function takeTutorialSpillRequest(): boolean | null {
  const r = spillRequest
  spillRequest = null
  return r
}
export function subscribeTutorialSpill(listener: () => void): () => void {
  spillListeners.add(listener)
  return () => spillListeners.delete(listener)
}
// Prompt 226 (spec Rev 302 TU-65, P-4): what the library tree's Spill switch was before the Files and folders tour first changed it (the tour's own request, or the user's press).
// When the tour ends (its finished card, another tour, Exit) the switch goes back to it. Taken once (null = the tour changed nothing).
let spillBefore: boolean | null = null
export function noteTutorialSpillBefore(current: boolean): void {
  if (spillBefore === null && tutorialShowsAllFiles()) spillBefore = current // only while the Files and folders tour runs
}
export function takeTutorialSpillBefore(): boolean | null {
  const value = spillBefore
  spillBefore = null
  return value
}
export function noteTutorialImageOpened(): void {
  imageOpenedCount++
}
export function noteTutorialReveal(): void {
  revealCount++
}
export function tutorialResultCounts(): { saves: number; verifies: number; ladderTools: number; ladderPicks: number; quantOns: number; toolLists: number; refusals: number; imagesOpened: number; reveals: number; ladderDones: number; setOpens: number; toolChoices: number; finishOptions: number; treeImageOpens: number; folderOpens: number; channelChoices: number; channelHides: number; spillOns: number; sortNames: number; sortDates: number; galleryFigureOpens: number } {
  return {
    saves: saveCount,
    verifies: verifyCount,
    ladderTools: ladderToolCount,
    ladderPicks: ladderPickCount,
    quantOns: quantOnCount,
    toolLists: toolListCount,
    refusals: refusalCount,
    imagesOpened: imageOpenedCount,
    reveals: revealCount,
    ladderDones: ladderDoneCount,
    setOpens: setOpenCount,
    toolChoices: toolChoiceCount,
    finishOptions: finishOptionCount,
    treeImageOpens: treeImageOpenCount,
    folderOpens: folderOpenCount,
    channelChoices: channelChoiceCount,
    channelHides: channelHideCount,
    spillOns: spillOnCount,
    sortNames: sortNameCount,
    sortDates: sortDateCount,
    galleryFigureOpens: galleryFigureOpenCount
  }
}

// Prompt 201 (TU-16): a step asks App to turn Quantify on (after its image is open, the same way Alt+1 does) or off. One request at a time; taken once.
let quantRequest: { on: boolean } | null = null
const quantListeners = new Set<() => void>()
export function requestTutorialQuantify(on: boolean): void {
  quantRequest = { on }
  quantListeners.forEach((l) => l())
}
// an `on` request waits until an image is open (`imageOpen`); an `off` request is taken at once
export function takeTutorialQuantifyRequest(imageOpen: boolean): { on: boolean } | null {
  const r = quantRequest
  if (!r || (r.on && !imageOpen)) return null
  quantRequest = null
  return r
}
export function subscribeTutorialQuantify(listener: () => void): () => void {
  quantListeners.add(listener)
  return () => quantListeners.delete(listener)
}

// Prompt 201 (TU-16): the `allow` list of the step on screen (the overlay publishes it). Alt+1 / Alt+2 are let through only in a step that allows the Quantify keys.
let liveAllow: readonly string[] = []
export function setTutorialLiveAllow(allow: readonly string[]): void {
  liveAllow = allow
}
export function tutorialAllowsQuantKeys(): boolean {
  return !isTutorialNow() || liveAllow.includes(TUTORIAL_QUANT_KEYS)
}

// Prompt 212 (TU-37): the quantification tour's `Draw the first lane` starts with the default Region shape (2-Line Area) armed, so picking `Rectangle` arms it
// (picking the shape that is already armed switches it off: going back to the step after it was done left Rectangle armed). Taken once, by the open canvas.
let quantShapeRequest: AnnotationTool | null = null
const quantShapeListeners = new Set<() => void>()
export function requestTutorialQuantShape(shape: AnnotationTool): void {
  quantShapeRequest = shape
  quantShapeListeners.forEach((l) => l())
}
export function takeTutorialQuantShapeRequest(): AnnotationTool | null {
  const r = quantShapeRequest
  quantShapeRequest = null
  return r
}
export function subscribeTutorialQuantShape(listener: () => void): () => void {
  quantShapeListeners.add(listener)
  return () => quantShapeListeners.delete(listener)
}

// Prompt 218 (TU-49): a Drawing tour step asks the canvas of its picture to have a Crop shape armed (the tool already chosen: the user draws at once) or none (`null`).
// The request waits for the canvas of `imageId` and is taken once, like the ladder's.
export interface TutorialCropToolRequest {
  imageId: string
  tool: AnnotationTool | null
}
let cropToolRequest: TutorialCropToolRequest | null = null
const cropToolListeners = new Set<() => void>()
export function requestTutorialCropTool(request: TutorialCropToolRequest | null): void {
  cropToolRequest = request
  cropToolListeners.forEach((l) => l())
}
export function takeTutorialCropToolRequest(imageId: string): TutorialCropToolRequest | null {
  const r = cropToolRequest
  if (!r || r.imageId !== imageId) return null
  cropToolRequest = null
  return r
}
export function subscribeTutorialCropTool(listener: () => void): () => void {
  cropToolListeners.add(listener)
  return () => cropToolListeners.delete(listener)
}

// Prompt 200 (TU-14): the ladder picture's steps ask the canvas to do something the step needs (the request waits until that picture's canvas is there, so it
// is taken once, by the canvas of the sample's ladder picture): `tool` arms the Ladder tool, `picker` opens the ladder list, `firstIfNone` chooses the first ladder
// when the picture has none yet (a remembered choice is never cleared).
export interface TutorialLadderRequest {
  tool: boolean
  picker: boolean
  firstIfNone: boolean
  firstValue?: boolean // Prompt 212 (TU-35): the active size goes back to the ladder's first (the mark step starts with no marks)
  off?: boolean // Prompt 212 (TU-35): step 1 starts with the Ladder tool off and its window closed (also when the user goes back to it)
}
let ladderRequest: TutorialLadderRequest | null = null
const ladderListeners = new Set<() => void>()
export function requestTutorialLadder(request: TutorialLadderRequest): void {
  ladderRequest = request
  ladderListeners.forEach((l) => l())
}
export function takeTutorialLadderRequest(): TutorialLadderRequest | null {
  const r = ladderRequest
  ladderRequest = null
  return r
}
export function subscribeTutorialLadder(listener: () => void): () => void {
  ladderListeners.add(listener)
  return () => ladderListeners.delete(listener)
}
// the sample's ladder picture (the canvas that shows it takes the request), or null when no tutorial runs
export function tutorialLadderImageId(): string | null {
  return session?.imageIds[SAMPLE_LADDER_INDEX] ?? null
}

// ----- no wandering (TU-8) -----
// The one sentence for a refused action; true when a tutorial runs (the caller then does nothing else)
export function refuseDuringTutorial(): boolean {
  if (!isTutorialNow()) return false
  showToast(TUTORIAL_REFUSED, 'error')
  noteTutorialWrongMove()
  return true
}
// TU-8: a folder the Import strip is asked to show while the tutorial runs is refused (same sentence) unless it is the sample files folder or inside it
export function refuseFolderDuringTutorial(folder: string | null | undefined): boolean {
  if (!isTutorialNow() || tutorialAllowsFolder(folder)) return false
  showToast(TUTORIAL_REFUSED, 'error')
  noteTutorialWrongMove()
  return true
}
const normalisePath = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
// whether the tutorial allows the Import strip to show this folder: the sample files folder and what is inside it (no session = no rule)
export function tutorialAllowsFolder(folder: string | null | undefined): boolean {
  const sample = session?.sampleFilesPath
  if (!sample) return true
  if (!folder) return false
  const target = normalisePath(folder)
  const root = normalisePath(sample)
  return target === root || target.startsWith(`${root}/`)
}
export function tutorialSampleFolder(): string | null {
  return session?.sampleFilesPath ?? null
}

// Prompt 217 (spec Rev 301 TU-46, A-4): the step on screen changed (any route, the finished card, a tour switch or the end). The windows a step opened (`Review package
// created`, the Verify result, a menu the tutorial opened) listen and close, so none stays over a later step.
const stepChangeListeners = new Set<() => void>()
export function noteTutorialStepChange(): void {
  for (const listener of stepChangeListeners) listener()
}
export function subscribeTutorialStepChange(listener: () => void): () => void {
  stepChangeListeners.add(listener)
  return () => stepChangeListeners.delete(listener)
}
