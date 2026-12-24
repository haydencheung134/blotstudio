// Prompt 198 (spec Rev 297 TU-7) - when a tutorial step is done. A step's `done` rule is read from the real app state (never from clicks): the renderer takes a
// progress snapshot at the step's start (the baseline) and polls it while the step is up; the step is done when a rule's result is NEW since the baseline.
// This file is pure (no React, no Electron) so the node test can check every rule.
// Prompt 200 (TU-13, TU-14): five more rules - a review package file (db-free: counted in the sample folder), the ladder tool and a ladder pick (renderer counters),
// a placed ladder mark and a crop on the ladder picture (database).
// Prompt 201 (TU-15, TU-16): the drawing tour's shapes (crops per tool and the newest crop's geometry, on the second blot), the quantification tour (Quantify
// turned on, regions and Background regions on the first blot, chart shapes in the library).
export type TutorialDone =
  | { kind: 'importFile'; fileName: string } // the file is in the library now and was not at the step's start
  | { kind: 'cropCount' } // the step's image has more crops than at the start
  | { kind: 'proteinCommitted'; equals?: string } // the label crop's protein name is set and was committed, and it differs from the start value (Prompt 211: and, when `equals` is given, is that name, ignoring case)
  | { kind: 'entryCommitted'; equals?: string } // Prompt 218 (TU-48): the label crop's entry name is set and was committed, differs from the start value, and (with `equals`) is that name, ignoring case
  | { kind: 'figureCellFilled' } // the sample figure has a crop in a cell that was empty at the start
  | { kind: 'saveEvent' } // a figure save finished (renderer counter, bumped where the save toast is raised)
  | { kind: 'verifyShown' } // a Verify result is shown (renderer counter, bumped where the result is set)
  | { kind: 'packageFile' } // a review package file is in the sample library's folder that was not there at the start
  | { kind: 'ladderTool' } // the Ladder tool was chosen in the MW marker picker (renderer counter)
  | { kind: 'ladderPick' } // a ladder was chosen (renderer counter)
  | { kind: 'ladderMark'; count?: number } // a mark with a size was placed on the ladder picture (Prompt 212: `count` = at least that many NEW since the start; default 1)
  | { kind: 'ladderCrop' } // a crop was drawn on the ladder picture
  | { kind: 'cropShape'; tool: 'lineCrop' | 'twoLineRect' | 'rectangle' } // a new crop of that shape on the step's image (Prompt 201, TU-15)
  | { kind: 'cropGeometry' } // the newest crop of the step's image kept its id and its geometry changed (a handle was dragged)
  | { kind: 'quantOn' } // Quantify was turned on (renderer counter, bumped when the tool becomes `quantify`)
  | { kind: 'quantRegions'; count: number } // the step's image has at least `count` regions and more than at the start
  | { kind: 'quantBackground' } // a Background region exists on the step's image that did not at the start
  | { kind: 'quantRectangle' } // Prompt 220 (spec Rev 301 TU-51): a new region drawn as a Rectangle on the step's image (a region of another shape does not count)
  | { kind: 'quantInverted' } // Prompt 220 (TU-51, A-5): Quantify's Invert (`Bands are: Dark`) is on for the step's image and was off at the start
  | { kind: 'chartShape' } // a chart shape was made in a figure (Save as new figure, Add to figure)
  | { kind: 'toolList' } // Prompt 204 (TU-20): the Crop shape list was opened (renderer counter, bumped where the picker opens)
  | { kind: 'refusalShown' } // Prompt 206 (TU-22): the app refused a file in the Import strip (renderer counter, bumped where its refusal message is raised)
  | { kind: 'imageOpened' } // Prompt 206 (TU-22): an image was opened on the canvas by the user (renderer counter, bumped when a new image is set on the canvas)
  | { kind: 'goToSource' } // Prompt 206 (TU-22): a `Go to source` reveal was shown in the navigator (renderer counter, bumped where the highlight starts)
  | { kind: 'ladderDone' } // Prompt 212 (TU-35): `Done` was pressed in the ladder panel (renderer counter, bumped where the panel's Done closes it)
  | { kind: 'toolChosen' } // Prompt 218 (TU-49): a Crop shape was chosen from the picker's list by the user (renderer counter, bumped where the choice is made)
  | { kind: 'finishOption' } // Prompt 218 (TU-48): an option of the `Finish ▾` list was pressed in the tutorial (renderer counter, bumped by the spotlight's option rule)
  | { kind: 'setOpened' } // Prompt 212 (TU-36): a closed image set was opened in the navigator (renderer counter, bumped where the set opens)
  // Prompt 219 (spec Rev 301 TU-50): the Files and folders tour's new steps (renderer counters, each bumped where the user's own press does it)
  | { kind: 'treeImageOpened' } // a plain click on an image row of the library tree (the row is selected, so it opens on the canvas)
  | { kind: 'folderOpened' } // a closed folder of the library tree was opened
  | { kind: 'channelChosenHidden' } // a channel of the open image set was chosen AND a channel was hidden (both since the step's start)
  | { kind: 'spillOn' } // the library tree's Spill switch was switched on
  | { kind: 'sorted' } // the library tree was sorted by Name AND by a date (Edited or Created), both since the step's start
  | { kind: 'figureFromGallery' } // a figure was opened from the Gallery (its `Go to figure`)
  // Prompt 227 (spec Rev 302 TU-67, L-4): the ladder tour's last step, made by the user: a crop cell in `Ladder figure` that was not there at the start (the drop), then the
  // left alignment handle of that cell moved UP: its crop window turned clockwise by at least `minDeg` degrees (and the frame changed since the start)
  | { kind: 'ladderFigureFilled' }
  | { kind: 'ladderHandleUp'; minDeg: number }

// what the app holds for the tutorial's sample, read at one moment. The database part comes from main (one read); the counters come from the renderer.
export interface TutorialProgress {
  importedNames: string[] // the names of the library's image rows
  cropCount: number // crops on the step's image (the second sample blot)
  proteinName: string // the protein name of the sample crop that the label step selects
  entryName: string // Prompt 218: the entry name of that same crop
  filledCells: number // figure cells that hold a crop, in the sample figure
  packages: number // review package files (`.blotreview`) in the sample library's folder
  savedFigures: number // PNG files in the sample library's `Exports` folder (figures saved to the library)
  ladderMarks: number // marks with a size on the ladder picture
  ladderCrops: number // crops on the ladder picture
  saves: number
  verifies: number
  ladderTools: number
  ladderPicks: number
  quantOns: number // Quantify turned on (renderer counter)
  cropTools: { lineCrop: number; twoLineRect: number; rectangle: number } // crops per shape on the Drawing tour's picture (Prompt 216: blot H, SAMPLE_SHAPES_INDEX; it was the second blot)
  lastCropId: string // the newest RECTANGLE crop on the second blot (the Basics tour's crop, which the label step names; '' = none)
  lastCropGeometry: string // its geometry_json
  lastShapeId: string // Prompt 216: the newest RECTANGLE crop on the Drawing tour's picture (Prompt 204: the adjust step's shape; '' = none)
  lastShapeGeometry: string // its geometry_json
  quantRegions: number // quantification regions on the first blot (the quantification tour's picture)
  quantBackgrounds: number // of those, the Background ones
  quantRectangles: number // Prompt 220 (TU-51): of those, the ones drawn as a Rectangle
  quantInverted: boolean // Prompt 220 (TU-51): Quantify's Invert (images.quant_inverted) of the first blot
  ladderPanelId: string // Prompt 220 (TU-52): the ladder tour's own figure (`Ladder figure`, made by its showcase step; '' = none yet)
  ladderFigureCrops: number // Prompt 227 (TU-67): crop cells in `Ladder figure`
  ladderFigureFrame: string // Prompt 227: the crop_frame_json of its first crop cell ('' = none)
  ladderFigureTilt: number // Prompt 227: that frame's clockwise turn in degrees (its left end lower than its right in the picture: the left handle was moved up)
  chartShapes: number // chart shapes in the library (figure objects)
  toolLists: number // Prompt 204: the shape list opened (renderer counter)
  refusals: number // Prompt 206: refusals of a file in the Import strip (renderer counter)
  imagesOpened: number // Prompt 206: images opened on the canvas by the user (renderer counter)
  reveals: number // Prompt 206: `Go to source` reveals shown in the navigator (renderer counter)
  ladderDones: number // Prompt 212: `Done` presses in the ladder panel (renderer counter)
  setOpens: number // Prompt 212: image sets opened in the navigator (renderer counter)
  toolChoices: number // Prompt 218: Crop shapes chosen from the picker's list (renderer counter)
  finishOptions: number // Prompt 218: `Finish ▾` options pressed during a tutorial (renderer counter)
  // Prompt 219 (TU-50): renderer counters of the Files and folders tour
  treeImageOpens: number // plain clicks on an image row of the library tree
  folderOpens: number // closed folders opened in the library tree
  channelChoices: number // channels chosen in the open image set's channel list
  channelHides: number // channels hidden (the eye) in that list
  spillOns: number // the library tree's Spill switched on
  sortNames: number // the library tree sorted by Name (a press on its header)
  sortDates: number // ...by Edited or Created
  galleryFigureOpens: number // figures opened from the Gallery (`Go to figure`)
}

export const EMPTY_TUTORIAL_PROGRESS: TutorialProgress = {
  importedNames: [],
  cropCount: 0,
  proteinName: '',
  entryName: '',
  filledCells: 0,
  packages: 0,
  savedFigures: 0,
  ladderMarks: 0,
  ladderCrops: 0,
  saves: 0,
  verifies: 0,
  ladderTools: 0,
  ladderPicks: 0,
  quantOns: 0,
  cropTools: { lineCrop: 0, twoLineRect: 0, rectangle: 0 },
  lastCropId: '',
  lastCropGeometry: '',
  lastShapeId: '',
  lastShapeGeometry: '',
  quantRegions: 0,
  quantBackgrounds: 0,
  quantRectangles: 0,
  quantInverted: false,
  ladderPanelId: '',
  ladderFigureCrops: 0,
  ladderFigureFrame: '',
  ladderFigureTilt: 0,
  chartShapes: 0,
  toolLists: 0,
  refusals: 0,
  imagesOpened: 0,
  reveals: 0,
  ladderDones: 0,
  setOpens: 0,
  toolChoices: 0,
  finishOptions: 0,
  treeImageOpens: 0,
  folderOpens: 0,
  channelChoices: 0,
  channelHides: 0,
  spillOns: 0,
  sortNames: 0,
  sortDates: 0,
  galleryFigureOpens: 0
}

// the one rule: true when the rule's result exists in `to` and is new since `from` (the baseline)
export function progressDone(done: TutorialDone, from: TutorialProgress, to: TutorialProgress): boolean {
  switch (done.kind) {
    case 'importFile':
      return !from.importedNames.includes(done.fileName) && to.importedNames.includes(done.fileName)
    case 'cropCount':
      return to.cropCount > from.cropCount
    case 'proteinCommitted':
      return to.proteinName.trim() !== '' && to.proteinName !== from.proteinName && (done.equals === undefined || to.proteinName.trim().toLowerCase() === done.equals.toLowerCase())
    case 'entryCommitted':
      return to.entryName.trim() !== '' && to.entryName !== from.entryName && (done.equals === undefined || to.entryName.trim().toLowerCase() === done.equals.toLowerCase())
    case 'toolChosen':
      return to.toolChoices > from.toolChoices
    case 'finishOption':
      return to.finishOptions > from.finishOptions
    case 'figureCellFilled':
      return to.filledCells > from.filledCells
    case 'saveEvent':
      return to.saves > from.saves
    case 'verifyShown':
      return to.verifies > from.verifies
    case 'packageFile':
      return to.packages > from.packages
    case 'ladderTool':
      return to.ladderTools > from.ladderTools
    case 'ladderPick':
      return to.ladderPicks > from.ladderPicks
    case 'ladderMark':
      return to.ladderMarks - from.ladderMarks >= Math.max(1, done.count ?? 1)
    case 'ladderCrop':
      return to.ladderCrops > from.ladderCrops
    case 'cropShape':
      return to.cropTools[done.tool] > from.cropTools[done.tool]
    case 'cropGeometry':
      return from.lastShapeId !== '' && to.lastShapeId === from.lastShapeId && to.lastShapeGeometry !== from.lastShapeGeometry
    case 'quantOn':
      return to.quantOns > from.quantOns
    case 'quantRegions':
      return to.quantRegions >= done.count && to.quantRegions > from.quantRegions
    case 'quantBackground':
      return to.quantBackgrounds > from.quantBackgrounds
    case 'quantRectangle':
      return to.quantRectangles > from.quantRectangles
    case 'quantInverted':
      return to.quantInverted && !from.quantInverted
    case 'chartShape':
      return to.chartShapes > from.chartShapes
    case 'toolList':
      return to.toolLists > from.toolLists
    case 'refusalShown':
      return to.refusals > from.refusals
    case 'imageOpened':
      return to.imagesOpened > from.imagesOpened
    case 'goToSource':
      return to.reveals > from.reveals
    case 'ladderDone':
      return to.ladderDones > from.ladderDones
    case 'setOpened':
      return to.setOpens > from.setOpens
    case 'treeImageOpened':
      return to.treeImageOpens > from.treeImageOpens
    case 'folderOpened':
      return to.folderOpens > from.folderOpens
    case 'channelChosenHidden':
      return to.channelChoices > from.channelChoices && to.channelHides > from.channelHides
    case 'spillOn':
      return to.spillOns > from.spillOns
    case 'sorted':
      return to.sortNames > from.sortNames && to.sortDates > from.sortDates
    case 'figureFromGallery':
      return to.galleryFigureOpens > from.galleryFigureOpens
    case 'ladderFigureFilled':
      return to.ladderFigureCrops > from.ladderFigureCrops
    case 'ladderHandleUp':
      return to.ladderFigureFrame !== '' && to.ladderFigureFrame !== from.ladderFigureFrame && to.ladderFigureTilt >= done.minDeg
    default:
      return done satisfies never
  }
}

// the renderer's poll interval (DEFAULT, spec TU-7: a cheap check every 500 ms while the step is up)
export const TUTORIAL_PROGRESS_EVERY_MS = 500
// `Done ✓` stays this long before the next step starts (DEFAULT 900 ms, spec TU-7)
export const TUTORIAL_DONE_HOLD_MS = 600 // Prompt 224 (spec Rev 302 TU-59): the next step starts 600 ms after done (DEFAULT; was 900)
