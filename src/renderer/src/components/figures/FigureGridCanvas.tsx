import { COPY_APART_REFUSAL, MOVE_APART_COLUMNS_REFUSAL, MOVE_APART_ROWS_REFUSAL, PASTE_APART_REFUSAL, SPLIT_NONE_REASON, canSplitAny, insertionBoundaries, isContiguousRun } from './figureMultiOps'
import ColorPicker from '../common/ColorPicker'
import { isLineCellShapeType, strokeLineCellShape } from '../../../../shared/cellLineShapes'
import { columnFitWidth, type ShownCellText } from '../../../../shared/columnFit'
import CellSuggestList from './CellSuggestList'
import { useCellTextSuggest } from './useCellTextSuggest'
import { acceptWholeCandidate, cellEscapeDismisses, suggestKeyAction, type TextCandidate } from '../../../../shared/textSuggest'
import { isInClipboardWindow, isInColourPickerPopover } from '../../../../shared/selectionScope'
import { publishClipboardContext, recordCellRangeCopy, recordShapeCopy, registerClipboardPaster } from '../../state/clipboardHistoryStore'
import { cellFillRects } from '../../../../shared/figureFill'
import { NO_TICK_BLEED, panelInkBleed } from '../../../../shared/figureTickBleed'
import { ANGLE_POINT_FRACTIONS, ANGLE_STEP, ANGLE_TEXT_POINTS, DEFAULT_ANGLE_ANCHOR, anchorInsetSign, ANGLE_STEPPER_MAX, ANGLE_STEPPER_MIN, anglesAnchorEqual, defaultTextPointFor, resolveSteppedAngle, isOverlapActive, type AngleAnchor, type AnglePointFraction, type AngleTextPoint } from '../../../../shared/angleAnchor'
import { boxPixelRect, cellAtPosition, cellsToReplaceCount, snapDrawBox, type CellPos } from '../../../../shared/trendShapeDraw'
import { lineEndWithShift, snapTo45 } from '../../../../shared/lineSnap'
import { BracketIcon, FigureMenuIcon } from './figureMenuIcons'
import { PickedIcon } from '../pickedIcons'
import { planBorderPreset, planBorderPresetForSelection, type BorderPresetKey } from '../../../../shared/figureBorders'
import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import SuggestInput from '../common/SuggestInput'
import { computeHeightHandleFrame, inwardDeltaFor, rowOverrideAfterHeightDrag, type HeightEdge } from '../../../../shared/cropHeightHandle'
import { blockAtCoordinate, edge as navEdge, extend as navExtend, jump as navJump, move as navMove, rangeOf as navRangeOf, tab as navTab, type NavBlock, type NavDirection, type NavGrid, type NavRect } from '../../../../shared/figureCellNavigation'
import { createPortal } from 'react-dom'
import {
  arrowVertices,
  borderLineFor,
  borderTickFor,
  bracketTicksFor,
  cellAt as sharedCellAt,
  cellPixelRect,
  cellsForSelection,
  computeLayout,
  contiguousRectangleOf,
  buildCellClipboard,
  cornerTriangleVertices,
  DEFAULT_EMPTY_ROW_HEIGHT,
  findGoverningCropCell,
  gradientLineRect,
  isCellShapeType,
  isLayoutVisible,
  mergeHardValidationError,
  mwLabelCellsOf,
  mwUnitRoom,
  columnGapAfter,
  columnGapsFor,
  nearestColumnBoundary,
  nearestRowBoundary,
  nonPrimaryCellsWithContent,
  opacityGradientFill,
  rotationPivot,
  applyRotationToContext,
  verticalOffsetFor,
  type ArrowDirection,
  type CellPixelRect,
  type CellShapeType,
  type FigureLayout,
  type LineWidthMeasurer,
  type TriangleDirection,
  type VerticalAlign
} from '../../../../shared/figureLayout'
import { draggedSize, hitTestResizeEdge, resizeCursor, resizeLabelText, type ResizeEdgeHit } from './dragResize'
import { computeFitToPaneZoomPercent } from '../../../../shared/coordinates'
import {
  cursorForHandle,
  distance,
  distanceToSegment,
  fromRectangleShape,
  MIN_CROP_SIZE,
  pointInPolygon,
  rectangleCorners,
  resizeRectangleByCorner,
  resizeBoxShapeByHandle,
  resizeRectangleByEdge,
  resizeRectangleByEdgeWithRotation,
  rotate,
  type RectCornerHandle,
  type RectEWHandle,
  type RectHandle,
  type RectNSHandle
} from '../../../../shared/cropGeometry'
import type { RectangleGeometry } from '../../../../shared/annotationTypes'
import { SHAPE_ICON_DRAG_MIME_TYPE } from '../../../../shared/shapeIconTypes'
import { getRectangleHandles, hitTestHandle } from '../canvas/cropRender'
import {
  arrowheadTriangle,
  arrowHeadSizeOf,
  arrowShaftEndX,
  shapeTextToDraw,
  clampPanelShapeCornerRadius,
  DEFAULT_PANEL_SHAPE_STYLE,
  panelShapeRotationHandlePosition,
  panelShapeTextLayoutStyle,
  parsePanelShapeStyle,
  rotationDegFromPointer,
  type PanelShapeRow,
  type PanelShapeStyle,
  type PanelShapeType
} from '../../../../shared/panelShapeTypes'
import { cropCellHeightPx, frameToRectangleGeometry, type CropFrame } from '../../../../shared/figureCellFrame'
import { layoutMwLabels, MW_UNIT_POSITIONS, mwUnitMisfit, mwUnitPositionOf, type MwLabelLayoutInput, type MwUnitPosition } from '../../../../shared/mwUnitLayout'
import { marksForCropSide, type MwMarkCropCandidate, type MwMarkWithValue } from '../../../../shared/mwMarkGeometry'
import {
  DEFAULT_CELL_STYLE,
  inkCenteredBaselineY,
  layoutTextLines,
  measureStyledWidth,
  mwLabelFont,
  mwLabelLayoutInput,
  parseCellStyle,
  resolveMwLabelStyle,
  scriptAdjustedFont,
  FONT_FAMILY_OPTIONS,
  TICK_DEFAULT_LENGTH_PX,
  TICK_MAX_LENGTH_PX,
  TICK_MIN_LENGTH_PX,
  TICK_STEP_PX,
  type BorderTick,
  type CellBorderEdge,
  type CellBorders,
  type CellStyle,
  type FontFamily,
  type TextAlign,
  type VerticalScript
} from '../../../../shared/figureCellStyle'
import { substituteGreek, substituteGreekWithRanges } from '../../../../shared/greekSubstitution'
import {
  ambientOfStyle,
  applyRangeStyle,
  clearStyleProps,
  normaliseStyleRanges,
  selectionAll,
  selectionColor,
  type StyleProp,
  type StyleRange
} from '../../../../shared/styleRanges'
import { effectiveScriptAt, replaceRangeScript, shiftRangesAcrossEdit, splitLineIntoScriptRuns, type VerticalScriptRange } from '../../../../shared/verticalScriptRanges'
import { tryParseBoundAnnotationJson, type SideRelativeToImage } from '../../../../shared/boundAnnotationCell'
import { useMagnification } from '../magnification/useMagnification'
import MagnificationControl from '../magnification/MagnificationControl'
import Stepper from '../common/Stepper'
import { useCellSelection, parseCellKey, cellKey } from './useCellSelection'
import { useTrendShapesBridge } from './TrendShapesBridge'
import { runMutation } from '../../state/mutationRunner'
import { isOsFileDrag } from '../../state/dragUtils'
import { notifyDataChanged, subscribeDataChanged } from '../../state/dataInvalidation'
import { clearableCellIds, shouldFitOnOpen, subscribeFigureSources } from './figureOpenRefresh'
import { showToast } from '../../state/toast'
import { startRedrawCompare } from '../../state/redrawCompare'
import { COPYING_TEXT, exportToastActions, FINISH_TOAST_MS, SAVE_TO_LIBRARY_NOTE, saveToastActions, savedToLibraryMessage, SAVING_TEXT, SAVING_TO_LIBRARY_TEXT, showMergeUndoToast } from './figureToasts'
import { FINISH_ARROW, FINISH_LABEL, copyFormatFor, EXPORTED_LABEL, EXPORTED_MS, finishDefaultAction, finishEntries, finishEntryFormatHint, finishEntryLabel, formatName, type FigureSaveFormat, type FinishEntryId } from './finishMenu'
import FormatRow, { FormatHint } from './FormatRow'
import { SAMPLE_KEY_EXISTS_TEXT, hasSampleKey } from '../../../../shared/sampleKey'
import { FIGURE_SYMBOL_DRAG_MIME_TYPE, figureSymbolById, insertSymbolText, type FigureSymbol } from '../../../../shared/figureSymbols'
import { useFigureSaveFormat } from '../../state/figureSaveFormat'
import { moveMenuFocus } from '../../state/menuArrows'
import { createReviewPackage } from '../gallery/galleryReviewPackage'
import { requestShare } from '../../state/shareRequest'
import ReviewPackageDoneDialog from '../gallery/ReviewPackageDoneDialog'
import DepositDialog from './DepositDialog'
import { WRITING_PACKAGE_TEXT, type DepositDefaults, type DepositForm, type OpenBlotRenderPayload } from '../../../../shared/openblot/openBlotExportApi'
import type { ReviewPackageResult } from '../../../../shared/reviewPackageTypes'
import type { FigurePdfRequest, FigurePdfResultDto, PassportOutcomeDto } from '../../../../shared/passport/passportApi'
import type { ToastAction } from '../../state/toast'
import { noteTutorialFigureSaved, subscribeTutorialStepChange } from '../../state/tutorial'
import { registerDemoContextMenu, subscribeTutorialMenu } from '../../state/demoMenus'
import { registerDemoArea, registerDemoCellDrag, registerDemoCellSelect } from '../tutorial/tutorialDemoPoints'
import { EXPORTED_WITH_AUTHOR_DISPLAY, isExploring } from '../../state/exploreDisplay'
import { useViewOnly, VIEW_ONLY_TIP } from '../../state/viewOnly'
import ViewOnlyFieldset from '../common/ViewOnlyFieldset'
import { showContextMenu, type ContextMenuItem } from '../../state/contextMenu'
import { boundLabelEditMenuItem, goToSourceImageMenuItem } from '../../state/navigateToImage'
import { subscribeNavigateToFigure, takePendingFigureTarget } from '../../state/navigateToFigure'
import { getOrRenderFigureCellBitmap, renderFigureCellFrameForEditor, type RenditionCache } from './figureCellRender'
import { emptyLayoutRecord, exportPanelToSvg, exportPanelToPng } from './figureExport'
import { readFigureBackground } from './figureBackground'
import { writeFigureFolderAfterSave } from './figuresFolder'
import { passportSuffix, reportPassportProblems, showWorkingToast, whenIdle, withPassportProgress } from './passportClient'
import { formatBytes } from '../../../../shared/storageTypes'
import { formatTimestampFull } from '../filesystem/treeFormat'
import PasteImageConfirmModal from './PasteImageConfirmModal'
import MergeBlockedModal from './MergeBlockedModal'
import { cropTargetSize, singleRowDrawBox } from '../../../../shared/cropDraw'
import { alignedChartBox, cellWidthLookup, chartModelForRow, drawChartCanvas, laneWidthFor } from './chartDraw'
import { defaultChartSize } from '../../../../shared/chartLayout'
import { FIGURE_DEFAULT_BORDER_COLOUR, FIGURE_DEFAULT_BORDER_THICKNESS, FIGURE_DEFAULT_FONT_FAMILY, FIGURE_DEFAULT_TEXT_COLOUR, typicalCellFontSize } from '../../../../shared/chartDefaults'
import ReplaceBoundAnnotationConfirmModal from './ReplaceBoundAnnotationConfirmModal'
import type { UseFigurePanelResult } from './useFigurePanel'
import type { CellClipboard, CellStylePatchEntry, FigureCellRow, FigureLockSnapshotMap, FigurePanelRow, FigureRowRow, MergeBlocker, MwFrameOverride, OkOrError, ResolvedBoundAnnotation } from '../../../../shared/figurePanelTypes'
import type { ImageRow } from '../../../../shared/imageTypes'
import './FigureGridCanvas.css'
import { showFailure } from '../../state/failureToast'
import { userErrorText } from '../../../../shared/userErrorText'
import { FIGURE_PAGE_FILL, LIGHT_EDITOR_CHROME, editorChromeFrom, withAlpha, type EditorChrome } from '../../../../shared/figurePage'
import { useThemeRevision } from '../../state/theme'
import { STORED_FILE_MISSING_TEXT } from '../../../../shared/restoreTypes'
import { durationMs, effectiveMotion } from '../../state/motion'
import { changeToShowPending, markChangeToShow, takeChangeToShow } from '../../state/motionFlash'

// UI-14 (Prompt 172): the chrome colours of the current draw (headers, selection, handles), read from the theme tokens at the start of each
// full redraw. Module-level so the module-level glyph helpers read the same values. Never used by an export.
let chrome: EditorChrome = LIGHT_EDITOR_CHROME
// Prompt 256 (RS-2): a crop cell whose image is missing its stored original. A calm light-grey area with `Stored file missing` in dark grey (7:1 on the page's
// white), 12 px; on two lines when one does not fit, and only the grey area when even that would be cut off. Screen only: an export of such a figure fails
// as it did before (it cannot draw a picture it does not have).
const STORED_MISSING_FILL = '#f2f2f2'
const STORED_MISSING_TEXT = '#595959'
function drawStoredFileMissing(ctx: CanvasRenderingContext2D, rect: { x: number; y: number; width: number; height: number }): void {
  ctx.save()
  ctx.fillStyle = STORED_MISSING_FILL
  ctx.fillRect(rect.x, rect.y, rect.width, rect.height)
  ctx.font = '12px system-ui, sans-serif'
  ctx.fillStyle = STORED_MISSING_TEXT
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const pad = 4
  const lines = ctx.measureText(STORED_FILE_MISSING_TEXT).width + pad * 2 <= rect.width ? [STORED_FILE_MISSING_TEXT] : ['Stored file', 'missing']
  const fits = lines.every((line) => ctx.measureText(line).width + pad * 2 <= rect.width) && lines.length * 15 + pad * 2 <= rect.height
  if (fits) lines.forEach((line, i) => ctx.fillText(line, rect.x + rect.width / 2, rect.y + rect.height / 2 + (i - (lines.length - 1) / 2) * 15))
  ctx.restore()
}

function readEditorChrome(): EditorChrome {
  const style = getComputedStyle(document.documentElement)
  return editorChromeFrom((token) => style.getPropertyValue(`--bs-${token}`))
}

interface FigureGridCanvasProps {
  panel: UseFigurePanelResult
  panelName: string | null
  // §10.0 — the open panel's filesystem last_edited_at (ISO), shown in grey italics next to the
  // title. Null while unknown/unopened.
  lastEditedAt: string | null
  onRenamed: (newName: string) => void
  // §10.4 — the crop browser's currently-selected crop, lifted up by MyFiguresView so a grid
  // click can insert it. Null when nothing's selected in the crop browser.
  selectedCropAnnotationId: string | null
  // Escape while a crop is selected must exit insertion mode (deselect it in the crop browser),
  // not just clear cell selection — otherwise every subsequent cell click keeps inserting the
  // still-selected crop with no visible way out. Owned by MyFiguresView (selectedCropAnnotationId
  // lives there too), so exiting is a callback rather than local state here.
  onExitCropInsertion: () => void
  // 2026-08-26 feedback — clicking a cell that already holds a crop highlights the matching card
  // in the crop browser. Deliberately a SEPARATE callback/id from selectedCropAnnotationId above:
  // that one means "armed for insertion" (and while set, clicking an already-populated cell is a
  // silent no-op, §10.4) — conflating the two would make an ordinary click-to-view re-arm
  // insertion with whatever was just clicked instead of leaving the armed crop alone.
  onCropCellClicked: (annotationId: string) => void
}

// Matches nextUntitledPanelName's own exact format (figurePanelRepository.ts) — used purely to
// decide the title bubble's "still on its default name" styling, not to validate anything.
const DEFAULT_PANEL_NAME_PATTERN = /^Untitled figure (panel )?\d+$/ // UI-17: `Untitled figure N`; older figures keep `Untitled figure panel N`
const FONT_SIZE_LADDER = [6, 7, 8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 48, 56, 64, 72]

const AXIS_STRIP_THICKNESS = 24 // px; label-only row/column axis strip
const REORDER_GRIP_BAND_THICKNESS = 16 // px; empty outer margin that carries the row/column reorder grips
const GRID_ORIGIN = AXIS_STRIP_THICKNESS + REORDER_GRIP_BAND_THICKNESS
// Prompt 180 (UI-38): how long a column-strip boundary click waits for a second press before inserting a column (Windows' default double-click time).
const COLUMN_BOUNDARY_DOUBLE_CLICK_MS = 500
const DEFAULT_COLUMN_WIDTH = 40 // px — §10.7.2's own documented default; what Width's revert button restores
const PLUS_ICON_RADIUS = 7 // px, screen-space fixed
const GRIP_GLYPH_WIDTH = 10 // px
const ROW_GRIP_CENTER_X = REORDER_GRIP_BAND_THICKNESS / 2 // px, in the outer row-grip band
const COLUMN_GRIP_CENTER_Y = REORDER_GRIP_BAND_THICKNESS / 2 // px, in the outer column-grip band
const ROW_LABEL_CENTER_X = REORDER_GRIP_BAND_THICKNESS + AXIS_STRIP_THICKNESS / 2 // px, centered in the label-only row strip
const INSERTION_LINE_WIDTH = 3 // px, screen-space fixed — solid, distinct from the dashed gridlines toggle (§10.0) and §10.5.1's dashed alignment lines

// Alignment-handle glyph, sized to match this file's own PLUS_ICON_RADIUS/BOUNDARY_HIT_ZONE-style
// hit-target convention (the nearest existing precedent in this file — cropRender.ts's 8x8/12x12
// corner-handle convention, in Upload-and-Label, is the next-nearest but a different screen).
const ALIGNMENT_HANDLE_SIZE = 8 // px, screen-space fixed — matches PLUS_ICON_RADIUS*2 roughly
const ALIGNMENT_HANDLE_HIT_RADIUS = 8 // px, matches BOUNDARY_HIT_ZONE's hit-target convention
const ALIGNMENT_DASH_PATTERN = [5, 4] // px — dashed column/midline feedback while a handle is held

// §10.7.6's fill handle — same BOUNDARY_HIT_ZONE-style hit-target convention as
// ALIGNMENT_HANDLE_HIT_RADIUS above (spec.md §10.7.6 deliberately doesn't pin an exact pixel
// radius, "use this codebase's own existing conventions"). Deliberately SMALLER and SOLID-filled
// (drawFillHandleGlyph, below) rather than matching ALIGNMENT_HANDLE_SIZE's own white-fill/
// blue-outline look — spec.md's own text describes the alignment handles as "black," but the
// actual glyph (drawAlignmentHandleGlyph) is white-filled with a blue (#2563eb) outline, not
// black at all; flagged back rather than silently trusted. Given that, "clearly distinct from the
// alignment handles" (§10.7.6's own explicit visibility requirement) is met by shape/fill
// treatment (solid blue square vs. outlined white square), not by hue alone.
const FILL_HANDLE_SIZE = 6 // px, screen-space fixed — smaller than ALIGNMENT_HANDLE_SIZE, solid fill
const FILL_HANDLE_HIT_RADIUS = 8 // px, matches ALIGNMENT_HANDLE_HIT_RADIUS/BOUNDARY_HIT_ZONE
// Direct 1:1 cursor tracking (see computeAlignmentPreviewFrame) divides by this ratio to get the
// new captured length — floored so dragging the handle all the way onto (or past) the pivot's
// screen position can't divide by ~0 and send the captured length to infinity/NaN.
const MIN_ZOOM_RATIO = 0.05

function ToolbarPopover({
  anchorRef,
  popoverRef,
  align,
  onHoverChange,
  children
}: {
  anchorRef: RefObject<HTMLElement | null>
  popoverRef: RefObject<HTMLDivElement | null>
  align: 'start' | 'end'
  // Hover state of the portalled popover itself (its own subtree is detached from the toolbar
  // anchor). The CSS `::before` bridge on .bs-figure-grid-toolbar-popover extends this element's
  // hit area up over the gap to the trigger button, so moving the pointer from the button into the
  // menu keeps `hovered` true the whole way — the dropdowns no longer close mid-transition.
  onHoverChange?: (hovered: boolean) => void
  children: ReactNode
}): JSX.Element | null {
  const [position, setPosition] = useState<{ top: number; side: number } | null>(null)

  const updatePosition = useCallback(() => {
    const rect = anchorRef.current?.getBoundingClientRect()
    if (!rect) return
    const side = align === 'start' ? rect.left : Math.max(0, window.innerWidth - rect.right)
    // Flush against the trigger's bottom edge (no gap) so the invisible `::before` bridge only has
    // to reach UP over the button, never span an empty strip below it too.
    setPosition({ top: rect.bottom, side })
  }, [align, anchorRef])

  useLayoutEffect(() => {
    updatePosition()
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    const observer = new ResizeObserver(updatePosition)
    if (anchorRef.current) observer.observe(anchorRef.current)
    return () => {
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
      observer.disconnect()
    }
  }, [anchorRef, updatePosition])

  if (typeof document === 'undefined' || position === null) return null
  return createPortal(
    <div
      ref={popoverRef as RefObject<HTMLDivElement>}
      className="bs-figure-grid-toolbar-popover"
      style={align === 'start' ? { top: position.top, left: position.side } : { top: position.top, right: position.side }}
      onMouseEnter={onHoverChange ? () => onHoverChange(true) : undefined}
      onMouseLeave={onHoverChange ? () => onHoverChange(false) : undefined}
    >
      {children}
    </div>,
    document.body
  )
}

// §10.7.1's docked entry-bar constants. These deliberately match the control font in the CSS so
// the placeholder, an idle selected cell, and an active edit session never change visual size.
const ENTRY_BAR_FONT_SIZE = 13 // px; matches --bs-control-font-size
const ENTRY_BAR_LINE_HEIGHT = 18 // px; 18px content + 12px vertical padding + 2px borders = 32px

// §10.7's exact 3x3 grid, top row first.
const ALIGNMENT_GRID: Array<{ h: TextAlign; v: VerticalAlign }> = [
  { h: 'left', v: 'top' },
  { h: 'center', v: 'top' },
  { h: 'right', v: 'top' },
  { h: 'left', v: 'middle' },
  { h: 'center', v: 'middle' },
  { h: 'right', v: 'middle' },
  { h: 'left', v: 'bottom' },
  { h: 'center', v: 'bottom' },
  { h: 'right', v: 'bottom' }
]

// Post-launch addition, per explicit user request — the toolbar only shows these 3 (the middle
// row: left/centre/right, all vertically centred — by far the most common alignment) by default;
// the full 3x3 ALIGNMENT_GRID above is reachable via a dropdown, same "compact by default, expand
// for the full set" shape as the Borders ▾/Cell Size ▾ dropdowns.
const ALIGNMENT_DEFAULT_ROW = ALIGNMENT_GRID.filter((a) => a.v === 'middle')

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable
}

// P4.3 — distinguish the formatting chords from the grid's ordinary Ctrl/Cmd +/- zoom
// shortcuts by their physical keys *and* Shift modifier. `key` fallbacks retain the existing
// synthetic/layout-dependent compatibility (some synthetic events report '=' for Shift+=).
function verticalScriptShortcut(event: Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'code' | 'key'>): 'superscript' | 'subscript' | null {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || !event.shiftKey) return null
  if (event.code === 'Equal' || event.key === '+' || event.key === '=') return 'superscript'
  if (event.code === 'Minus' || event.key === '_' || event.key === '-') return 'subscript'
  return null
}

// A word with a sub/superscript run is drawn SMALLER than the textarea's own (full-size) glyphs, so the native caret and native click
// hit-testing - both laid out from the textarea's unscaled text - land beside the characters the user sees. While any run differs
// from the whole text, the preview draws its own caret from the logical selection offsets and resolves mouse clicks / drags against its own glyph
// rectangles (ScriptTextPreview below); the native caret is hidden. With no scripted run nothing changes: the native caret and mouse are used.
function hasScriptedRuns(ranges: VerticalScriptRange[], wholeTextScript: VerticalScript): boolean {
  return ranges.some((range) => range.end > range.start && range.script !== wholeTextScript)
}

// The logical text offset (UTF-16, as the textarea counts) nearest to a client point, read off the preview's own rendered glyphs. The ghost
// completion and the drawn caret are not text of the field and are skipped.
function previewOffsetFromPoint(preview: HTMLElement, clientX: number, clientY: number): number {
  const walker = document.createTreeWalker(preview, NodeFilter.SHOW_TEXT)
  const chars: Array<{ offset: number; left: number; right: number; top: number; bottom: number }> = []
  let offset = 0
  const range = document.createRange()
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text
    if (text.parentElement?.closest('.bs-figure-grid-script-preview-ghost')) continue
    for (let i = 0; i < text.length; i++) {
      range.setStart(text, i)
      range.setEnd(text, i + 1)
      const rect = range.getClientRects()[0]
      if (rect && (rect.width > 0 || text.data[i] !== '\n')) chars.push({ offset, left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom })
      else chars.push({ offset, left: Number.NaN, right: Number.NaN, top: Number.NaN, bottom: Number.NaN })
      offset += 1
    }
  }
  const placed = chars.filter((c) => !Number.isNaN(c.left))
  if (placed.length === 0) return offset
  // the visual line: the glyph whose vertical band is nearest the pointer, then every glyph sharing that band
  const centreY = (c: { top: number; bottom: number }): number => (c.top + c.bottom) / 2
  let nearest = placed[0]
  for (const c of placed) if (Math.abs(centreY(c) - clientY) < Math.abs(centreY(nearest) - clientY)) nearest = c
  const band = nearest.bottom - nearest.top
  const line = placed.filter((c) => Math.abs(centreY(c) - centreY(nearest)) <= band * 0.5)
  for (const c of line) if (clientX < (c.left + c.right) / 2) return c.offset
  const last = line[line.length - 1]
  const lastIsNewline = chars.find((c) => c.offset === last.offset) && last.right - last.left <= 0
  return lastIsNewline ? last.offset : last.offset + 1
}

// P4.3 — a deliberately non-interactive rendering companion for native textareas. It uses the
// exact shared range splitting/font adjustment primitives as Canvas/SVG/PNG, while the textarea
// above it remains the sole owner of selection, caret, IME, clipboard and edit events.
function ScriptTextPreview({
  text,
  ranges,
  wholeTextScript,
  selection,
  style,
  textareaRef,
  className,
  wrap,
  ghostText = null
}: {
  // §8.3.10 rev 209 — the greyed completion of the top suggestion, appended after the text (caret at the end of the text only).
  ghostText?: string | null
  text: string
  ranges: VerticalScriptRange[]
  wholeTextScript: VerticalScript
  selection: { start: number; end: number } | null
  style: CSSProperties
  textareaRef: RefObject<HTMLTextAreaElement | null>
  className: string
  wrap: 'off' | 'soft'
}): JSX.Element {
  const previewRef = useRef<HTMLDivElement>(null)
  const scripted = hasScriptedRuns(ranges, wholeTextScript)
  const [focused, setFocused] = useState(false)

  // Scripted text only: the textarea's own caret / mouse placement are laid out from full-size glyphs, so mouse input is resolved here,
  // against the preview's real glyph positions (see hasScriptedRuns). Keyboard input stays native - its offsets are logical, hence right.
  useEffect(() => {
    const textarea = textareaRef.current
    const preview = previewRef.current
    if (!textarea || !preview) return
    const onFocus = (): void => setFocused(true)
    const onBlur = (): void => setFocused(false)
    setFocused(document.activeElement === textarea)
    textarea.addEventListener('focus', onFocus)
    textarea.addEventListener('blur', onBlur)
    if (!scripted) {
      return () => {
        textarea.removeEventListener('focus', onFocus)
        textarea.removeEventListener('blur', onBlur)
      }
    }
    let anchor = 0
    let dragging = false
    const place = (offset: number, extendFromAnchor: boolean): void => {
      const start = extendFromAnchor ? Math.min(anchor, offset) : offset
      const end = extendFromAnchor ? Math.max(anchor, offset) : offset
      textarea.setSelectionRange(start, end, offset < anchor ? 'backward' : 'forward')
    }
    const onMouseDown = (event: MouseEvent): void => {
      if (event.button !== 0) return
      event.preventDefault()
      textarea.focus()
      const offset = previewOffsetFromPoint(preview, event.clientX, event.clientY)
      if (!event.shiftKey) anchor = offset
      else anchor = textarea.selectionDirection === 'backward' ? textarea.selectionEnd : textarea.selectionStart
      place(offset, true)
      dragging = true
    }
    const onMouseMove = (event: MouseEvent): void => {
      if (dragging) place(previewOffsetFromPoint(preview, event.clientX, event.clientY), true)
    }
    const onMouseUp = (): void => {
      dragging = false
    }
    const onDoubleClick = (event: MouseEvent): void => {
      const offset = previewOffsetFromPoint(preview, event.clientX, event.clientY)
      const value = textarea.value
      let start = offset
      let end = offset
      const isWordChar = (ch: string | undefined): boolean => ch !== undefined && /[\p{L}\p{N}_]/u.test(ch)
      while (start > 0 && isWordChar(value[start - 1])) start -= 1
      while (end < value.length && isWordChar(value[end])) end += 1
      textarea.setSelectionRange(start, end)
    }
    textarea.addEventListener('mousedown', onMouseDown)
    textarea.addEventListener('dblclick', onDoubleClick)
    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mouseup', onMouseUp)
    return () => {
      textarea.removeEventListener('focus', onFocus)
      textarea.removeEventListener('blur', onBlur)
      textarea.removeEventListener('mousedown', onMouseDown)
      textarea.removeEventListener('dblclick', onDoubleClick)
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('mouseup', onMouseUp)
    }
  }, [textareaRef, scripted])

  useEffect(() => {
    const textarea = textareaRef.current
    const preview = previewRef.current
    if (!textarea || !preview) return
    const syncScroll = (): void => {
      preview.scrollLeft = textarea.scrollLeft
      preview.scrollTop = textarea.scrollTop
    }
    syncScroll()
    textarea.addEventListener('scroll', syncScroll)
    return () => textarea.removeEventListener('scroll', syncScroll)
  }, [textareaRef, text])

  // The native textarea remains the only selection owner. Its UTF-16 offsets are used only to
  // paint a visually matching, transformed selection beneath it; clamping keeps a just-reset
  // editor or a value-changing IME/input render from leaving a stale preview fragment behind.
  const selectionStart = selection === null ? 0 : Math.max(0, Math.min(text.length, selection.start))
  const selectionEnd = selection === null ? 0 : Math.max(0, Math.min(text.length, selection.end))
  const selectionLowerBound = Math.min(selectionStart, selectionEnd)
  const selectionUpperBound = Math.max(selectionStart, selectionEnd)
  const hasSelection = selectionLowerBound !== selectionUpperBound
  // The preview's own caret (scripted text only): a collapsed selection in a focused field.
  const caretOffset = scripted && focused && selection !== null && !hasSelection ? selectionStart : null
  const caretNode = <span className="bs-figure-grid-script-preview-caret" aria-hidden="true" />
  const lines = text.split('\n')
  return (
    <div ref={previewRef} className={`${className} ${wrap === 'off' ? 'bs-figure-grid-script-preview--no-wrap' : ''}`} style={style} aria-hidden="true">
      {lines.map((line, lineIndex) => {
        const lineStartOffset = lines.slice(0, lineIndex).reduce((offset, precedingLine) => offset + precedingLine.length + 1, 0)
        const runs = splitLineIntoScriptRuns(line, lineStartOffset, ranges, wholeTextScript)
        return (
          <span key={`${lineStartOffset}-${lineIndex}`} className="bs-figure-grid-script-preview-line">
            {runs.map((run, runIndex) => {
              const { fontSize, baselineShiftPx } = scriptAdjustedFont({ ...DEFAULT_CELL_STYLE, verticalScript: run.script })
              // The parent supplies the current whole-text size; scale this run relative to the
              // same 0.65 script formula so cell and Text Box previews need no separate model.
              const wholeFontSize = scriptAdjustedFont({ ...DEFAULT_CELL_STYLE, verticalScript: wholeTextScript }).fontSize
              const runStart = lineStartOffset + runs.slice(0, runIndex).reduce((offset, precedingRun) => offset + precedingRun.text.length, 0)
              const runEnd = runStart + run.text.length
              // Keep every selected fragment inside its original effective-script run. This
              // preserves that run's reduced size and baseline shift for partial/mixed ranges.
              const fragmentBoundaries = [runStart]
              if (caretOffset !== null && caretOffset > runStart && caretOffset < runEnd) fragmentBoundaries.push(caretOffset)
              if (hasSelection && selectionLowerBound > runStart && selectionLowerBound < runEnd) fragmentBoundaries.push(selectionLowerBound)
              if (hasSelection && selectionUpperBound > runStart && selectionUpperBound < runEnd) fragmentBoundaries.push(selectionUpperBound)
              fragmentBoundaries.push(runEnd)
              return fragmentBoundaries.slice(0, -1).map((fragmentStart, fragmentIndex) => {
                const fragmentEnd = fragmentBoundaries[fragmentIndex + 1]
                const isSelected = hasSelection && selectionLowerBound < fragmentEnd && selectionUpperBound > fragmentStart
                const isLastFragmentOfLine = runIndex === runs.length - 1 && fragmentIndex === fragmentBoundaries.length - 2
                const lineEndOffset = lineStartOffset + line.length
                return (
                  <Fragment key={`${lineIndex}-${runIndex}-${fragmentStart}`}>
                    {caretOffset === fragmentStart ? caretNode : null}
                    <span
                      className={'bs-figure-grid-script-preview-run' + (isSelected ? ' bs-figure-grid-script-preview-run--selected' : '')}
                      style={{
                        fontSize: `calc(1em * ${fontSize / wholeFontSize})`,
                        top: `calc(1em * ${baselineShiftPx / wholeFontSize})`
                      }}
                    >
                      {run.text.slice(fragmentStart - runStart, fragmentEnd - runStart)}
                    </span>
                    {isLastFragmentOfLine && caretOffset === lineEndOffset ? caretNode : null}
                  </Fragment>
                )
              })
            })}
            {runs.length === 0 && caretOffset === lineStartOffset ? caretNode : null}
            {lineIndex === lines.length - 1 && ghostText ? <span className="bs-figure-grid-script-preview-ghost">{ghostText}</span> : null}
            {lineIndex < lines.length - 1 ? '\n' : null}
          </span>
        )
      })}
    </div>
  )
}

// §10.7.7 — a dedicated (never drawn to), lazily-created OffscreenCanvas measuring context, same
// getSvgMeasureCtx()-style precedent figureExport.ts already established for the identical "pure
// geometry module needs real glyph measurement without owning a canvas itself" problem —
// computeLayout (figureLayout.ts) is intentionally pure/context-free, so its own LineWidthMeasurer
// is built here, at the one on-screen call site, rather than inside that module.
let lineWidthMeasureCtx: OffscreenCanvasRenderingContext2D | null = null
function getLineWidthMeasureCtx(): OffscreenCanvasRenderingContext2D {
  if (!lineWidthMeasureCtx) {
    const ctx = new OffscreenCanvas(1, 1).getContext('2d')
    if (!ctx) throw new Error('Failed to get a 2D context for line-width measurement')
    lineWidthMeasureCtx = ctx
  }
  return lineWidthMeasureCtx
}
// Whole-cell font only — deliberately ignores verticalScriptRanges/scriptAdjustedFont scaling, see
// computeLayout's own header comment (measureWidestLine) for why.
const lineWidthMeasurer: LineWidthMeasurer = {
  measureLineWidth(text, style, startOffset = 0) {
    // Whole-cell font size, each style run (§10.7.11) in its own weight / style — see measureStyledWidth.
    return measureStyledWidth(getLineWidthMeasureCtx(), text, startOffset, style)
  }
}

// §10.7.1's edit-entry/direct-typing block list: a crop cell (nothing to edit — §10.3's `Set
// image` is the relevant action instead), or a bound-annotation cell whose `sideRelativeToImage`
// is 'right' (the MW-label display, §4.2/§8.4.1 — entirely computed from live mark data, no
// coherent single string to type in its place). A 'left'-side bound cell IS editable (direct-
// typing overwrites it, same as any plain text cell) — asymmetric by design, per §10.7.1.
function isEditBlockedCell(cell: FigureCellRow): boolean {
  if (cell.content_type === 'crop') return true
  const boundRef = tryParseBoundAnnotationJson(cell.text_value)
  return boundRef !== null && boundRef.sideRelativeToImage === 'right'
}

// §10.7's 9-position alignment-grid icon: a small square outline with 2 short horizontal lines
// positioned at the button's own h/v combination — flat monochrome (`currentColor`, so it follows
// the button's own text colour, including its disabled/hover states for free).
function AlignmentIcon({ h, v }: { h: TextAlign; v: VerticalAlign }): JSX.Element {
  const ys = v === 'top' ? [3, 5.5] : v === 'bottom' ? [8.5, 11] : [5.75, 8.25]
  const lineLength = 6
  const x1 = h === 'left' ? 2 : h === 'right' ? 12 - 2 - lineLength : (12 - lineLength) / 2
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <rect x="1" y="1" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1" />
      {ys.map((y) => (
        <line key={y} x1={x1 + 1} y1={y} x2={x1 + 1 + lineLength} y2={y} stroke="currentColor" strokeWidth="1.2" />
      ))}
    </svg>
  )
}

// "Clear formatting" toolbar tool — a small broom (angled handle + fanned bristles), line art in
// the same 14px currentColor-stroke convention as AlignmentIcon above.
function ClearFormattingIcon(): JSX.Element {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 16 16"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M13.5 2.5 7.4 8.6" />
      <path d="M4.1 7.4 3 11.5 7.4 13 10.8 9.7Z" />
      <path d="M4.8 6.7 9.6 11.4" />
      <path d="M4.5 9.4 5.7 12.2M6.2 8.6 7.4 11.6M7.9 8 9 10.8" />
    </svg>
  )
}

// §10.7.10 — the Fill colour button's glyph: a small tilted bucket with a drop, 14px like the other toolbar icons.
function FillColourGlyph(): JSX.Element {
  return (
    <svg width="14" height="13" viewBox="0 0 14 13" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" strokeLinecap="round">
        <path d="M2.2 6.6 6.4 2.4 11 7l-4.2 4.2a1 1 0 0 1-1.4 0L2.2 8a1 1 0 0 1 0-1.4Z" />
        <path d="M5 3.8 6.4 2.4" />
      </g>
      <path d="M12.2 8.6c.7 1 1.1 1.6 1.1 2.1a1.1 1.1 0 0 1-2.2 0c0-.5.4-1.1 1.1-2.1Z" fill="currentColor" />
    </svg>
  )
}

// §10.6's panelShapeClipboard payload (also what the Clipboard window keeps for a shape card).
interface ShapeClipboardData {
  shapeType: PanelShapeType
  width: number
  height: number
  rotationDeg: number
  styleJson: string
  lastX: number
  lastY: number
  // §10.6.1 (row 46) — Text Box's own text_value, carried alongside styleJson/geometry exactly the same way; null (not '') for
  // every non-textBox shape type, a true no-op on paste since insertPanelShape's own textValue param treats undefined/null alike.
  textValue: string | null
}

function WrapIcon(): JSX.Element {
  const maskId = `wrap-${useId()}`
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <mask id={maskId}>
        <rect width="14" height="14" fill="#fff" />
      </mask>
      <g mask={`url(#${maskId})`} fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
        <path d="M1.5 2.5h11M1.5 5.25h8.8a1.1 1.1 0 0 1 1.1 1.1v1.2a1.1 1.1 0 0 1-1.1 1.1H4" />
        <path d="m5.7 7.2-1.7 1.45L5.7 10.1M1.5 11.5h6.8" />
      </g>
    </svg>
  )
}

// Formatting steppers need an at-a-glance cue even when the toolbar wraps. Keep their mask ids
// instance-local for the same reason as Merge/Split/Wrap above: multiple figure editors can share
// one document without their SVG definitions colliding.
function FontSizeIcon(): JSX.Element {
  const maskId = `font-size-${useId()}`
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <mask id={maskId}>
        <rect width="14" height="14" fill="#fff" />
      </mask>
      <g mask={`url(#${maskId})`} fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
        <path d="m1.4 11.8 2.5-9.5 2.5 9.5M2.25 8.55h3.3" />
        <path d="M8.1 8.2c0-1.25.9-2.05 2.05-2.05s2.05.8 2.05 2.05v3.6M8.1 9.75h4.1M8.1 9.75v1.05" />
      </g>
    </svg>
  )
}

// "Hide gridlines" toolbar icon — a mini 2x2 cell grid with dotted borders, flat monochrome
// (`currentColor`), matching AlignmentIcon's own convention immediately above.
export function GridlinesIcon({ hidden }: { hidden: boolean }): JSX.Element {
  // Gridlines with a small EYE at the top-right. Shown: SOLID mid-grey gridlines, open eye. Hidden: DASHED, lighter grey
  // gridlines, closed eye. The eye is always a thin black line so it reads as an eye at 16px; the gridlines are thin.
  const maskId = `gridlines-eye-${useId()}`
  const grid = hidden ? '#c3c8d0' : '#8b919b'
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <mask id={maskId}>
        <rect width="16" height="16" fill="#fff" />
        <ellipse cx="11.6" cy="4.6" rx="5.2" ry="4" fill="#000" />
      </mask>
      <g mask={`url(#${maskId})`} fill="none" stroke={grid} strokeWidth="0.8" strokeDasharray={hidden ? '1.6 1.4' : undefined}>
        <rect x="1" y="3" width="11" height="11" />
        <line x1="6.5" y1="3" x2="6.5" y2="14" />
        <line x1="1" y1="8.5" x2="12" y2="8.5" />
      </g>
      {hidden ? (
        <g fill="none" stroke="#111" strokeWidth="0.9" strokeLinecap="round">
          <path d="M7.6 4.4Q11.6 7.6 15.6 4.4" />
          <path d="M9.2 6.3 8.5 7.4M11.6 7.2V8.5M14 6.3 14.7 7.4" />
        </g>
      ) : (
        <g fill="none" stroke="#111" strokeWidth="0.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M7.6 4.6Q11.6 0.2 15.6 4.6Q11.6 9 7.6 4.6Z" />
          <circle cx="11.6" cy="4.6" r="1.35" />
        </g>
      )}
    </svg>
  )
}

// §10.7.5's 8 border-preset icons — a small 2x2-cell mini-grid (same visual language as
// GridlinesIcon immediately above: flat monochrome `currentColor`, dashed/faint for "not part of
// this preset"), with whichever edges the preset actually touches drawn bold/solid instead. Makes
// Outside/Inside/All visually distinct from each other (outer perimeter only / inner cross only /
// everything) — a single fixed square outline (AlignmentIcon's own convention) couldn't convey that.
function BorderPresetIcon({ preset }: { preset: 'none' | 'all' | 'outside' | 'inside' | 'top' | 'bottom' | 'left' | 'right' }): JSX.Element {
  const bold = { stroke: 'currentColor', strokeWidth: 1.5 }
  const faint = { stroke: 'currentColor', strokeWidth: 1, strokeDasharray: '1.5,1.5', opacity: 0.35 }
  const top = preset === 'all' || preset === 'outside' || preset === 'top'
  const bottom = preset === 'all' || preset === 'outside' || preset === 'bottom'
  const left = preset === 'all' || preset === 'outside' || preset === 'left'
  const right = preset === 'all' || preset === 'outside' || preset === 'right'
  const mid = preset === 'all' || preset === 'inside'
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <line x1="1" y1="1" x2="13" y2="1" {...(top ? bold : faint)} />
      <line x1="1" y1="13" x2="13" y2="13" {...(bottom ? bold : faint)} />
      <line x1="1" y1="1" x2="1" y2="13" {...(left ? bold : faint)} />
      <line x1="13" y1="1" x2="13" y2="13" {...(right ? bold : faint)} />
      <line x1="7" y1="1" x2="7" y2="13" {...(mid ? bold : faint)} />
      <line x1="1" y1="7" x2="13" y2="7" {...(mid ? bold : faint)} />
    </svg>
  )
}

// A tick-mark glyph: the cell's outline (faint) with a short bold tick at the midpoint of one side, pointing into the cell.
function TickMarkIcon({ edge }: { edge: 'top' | 'bottom' | 'left' | 'right' }): JSX.Element {
  const faint = { stroke: 'currentColor', strokeWidth: 1, strokeDasharray: '1.5,1.5', opacity: 0.35 }
  const bold = { stroke: 'currentColor', strokeWidth: 1.5 }
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <rect x="1" y="1" width="12" height="12" fill="none" {...faint} />
      {edge === 'top' && <line x1="7" y1="1" x2="7" y2="6" {...bold} />}
      {edge === 'bottom' && <line x1="7" y1="13" x2="7" y2="8" {...bold} />}
      {edge === 'left' && <line x1="1" y1="7" x2="6" y2="7" {...bold} />}
      {edge === 'right' && <line x1="13" y1="7" x2="8" y2="7" {...bold} />}
    </svg>
  )
}

// 10.7.7.1 - the Angle menu's mini diagram: a cell, the chosen cell point as a dot, and an arrow for the word's direction at the current
// angle, placed so the pinned text point (start / middle / end) is at the dot. SVG rotation is clockwise-positive, like the canvas.
// Prompt 287 (K-13, I-6): the three common angles of the rotate list. Positive is clockwise (as stored and as the canvas draws), so 270° is stored -90: the values a cell
// keeps are exactly the ones the old stepper wrote.
const ANGLE_QUICK_CHOICES = [
  { stored: 0, label: '0°', tip: 'No rotation' },
  { stored: 90, label: '90°', tip: 'A quarter turn clockwise: the text reads top to bottom' },
  { stored: -90, label: '270°', tip: 'Three quarters clockwise (stored as -90°): the text reads bottom to top' }
] as const
function angleChoiceLabel(angle: number): string {
  return angle === -90 ? '270°' : `${angle}°`
}

function AnglePreview({ angle, anchor, mixed }: { angle: number; anchor: AngleAnchor | null; mixed: boolean }): JSX.Element {
  const width = 56
  const height = 34
  const inset = 3 // stands in for the small gap inside the border (Prompt 289)
  const px = anchor ? anchor.x * width + anchorInsetSign(anchor.x) * inset : width / 2
  const py = anchor ? anchor.y * height + anchorInsetSign(anchor.y) * inset : height / 2
  const length = 26
  const rad = (angle * Math.PI) / 180
  const dx = Math.cos(rad)
  const dy = Math.sin(rad)
  const along = anchor ? (anchor.text === 'start' ? 0 : anchor.text === 'middle' ? 0.5 : 1) : 0.5
  const x1 = px - dx * length * along
  const y1 = py - dy * length * along
  const x2 = x1 + dx * length
  const y2 = y1 + dy * length
  const head = 5
  const hx1 = x2 - dx * head - dy * head * 0.55
  const hy1 = y2 - dy * head + dx * head * 0.55
  const hx2 = x2 - dx * head + dy * head * 0.55
  const hy2 = y2 - dy * head - dx * head * 0.55
  return (
    <svg className="bs-figure-grid-angle-preview" viewBox="-22 -20 100 74" width="64" height="48" role="img" aria-label={mixed ? 'Anchor preview: mixed anchors' : anchor ? 'Anchor preview' : 'Anchor preview: no anchor'}>
      <rect x="0" y="0" width={width} height={height} fill="#ffffff" stroke="#9ca3af" strokeWidth="1" />
      <g opacity={anchor ? 1 : 0.35}>
        <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#2563eb" strokeWidth="2" strokeLinecap="round" />
        <polygon points={`${x2},${y2} ${hx1},${hy1} ${hx2},${hy2}`} fill="#2563eb" />
        {anchor && <circle cx={px} cy={py} r="3" fill="#dc2626" stroke="#ffffff" strokeWidth="1" />}
      </g>
    </svg>
  )
}

const BORDER_EDGE_LABELS: Record<'top' | 'left' | 'bottom' | 'right', string> = { top: 'Top', left: 'Left', bottom: 'Bottom', right: 'Right' }

const BORDER_PRESETS: Array<{ key: 'none' | 'all' | 'outside' | 'inside' | 'top' | 'bottom' | 'left' | 'right'; label: string }> = [
  { key: 'none', label: 'None' },
  { key: 'all', label: 'All' },
  { key: 'outside', label: 'Outside' },
  { key: 'inside', label: 'Inside' },
  { key: 'top', label: 'Top' },
  { key: 'bottom', label: 'Bottom' },
  { key: 'left', label: 'Left' },
  { key: 'right', label: 'Right' }
]

function findColumnIndex(x: number, columnX: number[]): number {
  for (let i = 0; i < columnX.length - 1; i++) {
    if (x >= columnX[i] && x < columnX[i + 1]) return i
  }
  return columnX.length - 2
}

function findRowIndex(y: number, rowY: number[]): number {
  for (let i = 0; i < rowY.length - 1; i++) {
    if (y >= rowY[i] && y < rowY[i + 1]) return i
  }
  return rowY.length - 2
}

// §10.7.6's fill handle — unlike findColumnIndex/findRowIndex above (which CLAMP to the current
// grid's last column/row, correct for every other pointer-position use in this file), the fill
// drag needs to know how far PAST the current last column/row the pointer actually is, so it can
// tell how many new ones to auto-insert (§10.7.4's own auto-expand precedent). Extrapolates past
// the known `boundaries` array using its own last known column/row size as the unit — the same
// axis-generic array (columnX or rowY) works for both, so one function serves both axes. Pos
// before the first boundary (dragging up/left past the grid's own start) clamps to index 0 rather
// than extrapolating negative — there's no "insert before row/column 0" concept for this feature.
function extrapolatedIndex(pos: number, boundaries: number[]): number {
  const lastKnownIndex = boundaries.length - 2
  if (pos < boundaries[boundaries.length - 1]) {
    for (let i = 0; i <= lastKnownIndex; i++) {
      if (pos >= boundaries[i] && pos < boundaries[i + 1]) return i
    }
    return 0
  }
  const lastSize = boundaries[boundaries.length - 1] - boundaries[boundaries.length - 2]
  const overshoot = pos - boundaries[boundaries.length - 1]
  return lastKnownIndex + 1 + Math.floor(overshoot / Math.max(1, lastSize))
}

// Inverse of extrapolatedIndex above — a column/row INDEX's own pixel boundary position,
// extrapolating past the array's current known bounds with the same "last known size" unit, so
// the live dashed preview outline can be drawn even while dragging past the grid's current edge
// (where the destination row/column doesn't exist in `boundaries` yet).
function extrapolatedBoundary(index: number, boundaries: number[]): number {
  if (index < boundaries.length) return boundaries[index]
  const lastSize = boundaries[boundaries.length - 1] - boundaries[boundaries.length - 2]
  return boundaries[boundaries.length - 1] + (index - (boundaries.length - 1)) * Math.max(1, lastSize)
}

// Row axis strip (left of the grid) lettering — A, B, C, ... Z, AA, AB, ... — purely positional,
// recomputed from the row's array index every render, so relabeling after an insert/delete/reorder
// is automatic and the sequence never has gaps or repeats.
function rowLetter(index: number): string {
  let n = index
  let out = ''
  do {
    out = String.fromCharCode(65 + (n % 26)) + out
    n = Math.floor(n / 26) - 1
  } while (n >= 0)
  return out
}

// Used only while actively dragging a row/column to reorder — the live insertion-line indicator
// tracks whichever boundary is CLOSEST, with no minimum-distance threshold (unlike the static
// hover "+" icon, which only appears within BOUNDARY_HIT_ZONE) — a drag in progress should always
// show feedback somewhere, not blink on and off as the cursor crosses the 8px hit zones.
function closestBoundaryIndex(pos: number, positions: number[]): number {
  let best = 0
  let bestDist = Infinity
  positions.forEach((p, i) => {
    const d = Math.abs(pos - p)
    if (d < bestDist) {
      bestDist = d
      best = i
    }
  })
  return best
}

// §10.5 — the two handles' screen positions: the vertical midpoint of the CROP's own rendered
// rect (drawY..drawY+frame_height_px, per verticalOffsetFor — the same rect the bitmap itself is
// drawn into), not the row's full height, so the handles stay glued to the visible content even
// when another cell in the same row is taller. Returns null for a cell that isn't a rendered crop
// (no frame_height_px yet).
interface AlignmentHandlePositions {
  left: { x: number; y: number }
  right: { x: number; y: number }
}

function alignmentHandlePositionsFor(cell: FigureCellRow, layout: FigureLayout, rowIndex: number): AlignmentHandlePositions | null {
  const rect = cellPixelRect(cell, layout, rowIndex)
  const shownHeight = cropCellHeightPx(cell, rect.width) // Prompt 177 (CG-4): the crop's height at this cell width
  if (shownHeight === null) return null
  const drawY = rect.y + verticalOffsetFor(parseCellStyle(cell.style_json).verticalAlign, rect.height, shownHeight)
  const midY = drawY + shownHeight / 2
  return { left: { x: rect.x, y: midY }, right: { x: rect.x + rect.width, y: midY } }
}

// §10.7.6 — the fill handle's own fixed position: the bottom-right corner of the sole selected
// cell's rect (its TRUE resolved span via cellPixelRect, not a raw clicked position — the exact
// merge-aware-bounding-box discipline §10.7.5's own retroactive bug fix established, applied here
// from the start rather than waiting for the same bug class to be found again in testing). §10.3.1
// — `rect.y + rect.height` (not `layout.rowY[rowIndex + 1]`, which only ever gave the cell's own
// STARTING row's bottom edge) now correctly reaches a row-spanning merge's true bottom-right corner.
function fillHandlePositionFor(cell: FigureCellRow, layout: FigureLayout, rowIndex: number): { x: number; y: number } {
  const rect = cellPixelRect(cell, layout, rowIndex)
  return { x: rect.x + rect.width, y: rect.y + rect.height }
}

// §10.6.1 (row 46) — Text Box's own shape-agnostic text-drawing entry point. NOT drawCellText
// itself (its signature assumes a cell's own rowTop/rowHeight, which a floating panel shape has no
// equivalent for) but built on the SAME shared primitive drawCellText's line-splitting/
// scriptAdjustedFont/splitLineIntoScriptRuns math was promoted into (figureCellStyle.ts's
// layoutTextLines — see that function's own comment), so all three text surfaces (this, and
// figureExport.ts's drawPanelShapeTextSvg/Canvas) share one real implementation, not three. Draws
// in the CALLER's already-rotated/translated local frame (same convention line/arrow's own segment
// drawing already established above) — `localRect` is the shape's own bounding box centered on
// (0, 0), e.g. {x: -width/2, y: -height/2, width, height}. Rotation is therefore NOT this
// function's concern at all: unlike §10.7.7's rotationPivot (a cell's own textAlign-dependent
// text-edge, which has no equivalent for a shape outside the grid), the caller already rotated
// around the shape's own center before this ever runs.
function drawShapeText(ctx: CanvasRenderingContext2D, text: string, localRect: { x: number; y: number; width: number; height: number }, style: PanelShapeStyle): void {
  const layoutStyle = panelShapeTextLayoutStyle(style)
  const { lines, wholeCellFontSize } = layoutTextLines(ctx, text, localRect, layoutStyle)
  ctx.save()
  ctx.fillStyle = style.textColor
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  for (const line of lines) {
    for (const run of line.runs) {
      if (run.text.length === 0) continue
      ctx.font = `${style.textFontStyle === 'italic' ? 'italic ' : ''}${style.textFontWeight === 'bold' ? 'bold ' : ''}${run.fontSize}px ${style.textFontFamily}`
      ctx.fillText(run.text, run.x, line.baselineY + run.baselineShiftPx)
    }
    if (style.textDecoration === 'underline' && line.totalWidth > 0) {
      const underlineY = line.baselineY + wholeCellFontSize * 0.15
      ctx.beginPath()
      ctx.strokeStyle = style.textColor
      ctx.lineWidth = Math.max(1, wholeCellFontSize / 14)
      ctx.moveTo(line.lineStartX, underlineY)
      ctx.lineTo(line.lineStartX + line.totalWidth, underlineY)
      ctx.stroke()
    }
  }
  ctx.restore()
}

// §10.6/§10.6.1's shared drawPanelShape (on-screen call site — see figureExport.ts's
// drawPanelShapeSvg/drawPanelShapeCanvas for the export call sites, same algorithm, extend
// together not forked). Rotates around the shape's own centre (same translate/rotate/translate-
// back pattern as every other rotated element in this module, rotationPivot/§10.7.7/§6.6).
// cornerRadius is clamped defensively HERE too (not just at the style panel's own input clamp),
// so a shape resized smaller after a large radius was set never produces a self-intersecting path.
//
// Row 45 (§10.6.1) — extended by shape_type: 'oval' uses ctx.ellipse() instead of roundRect(),
// cornerRadius ignored; 'line'/'arrow' stroke one segment between the two endpoints (always at
// local y=0, x from -width/2 to +width/2, since height is always 0 for these two — the SAME local
// frame this function already rotates/translates into, no separate geometry needed), fill and
// cornerRadius meaningless for them; 'arrow' additionally fills a triangular arrowhead at the
// local +x end (arrowheadTriangle, panelShapeTypes.ts — shared with the SVG/PNG export call sites
// so all three surfaces can never visually diverge).
//
// Row 46 (§10.6.1) — 'textBox' falls through into the SAME border/fill roundRect path Rectangle
// already uses (unchanged — Text Box reuses Rectangle's border/fill/cornerRadius fields directly,
// per spec), then additionally draws its own text on top via drawShapeText above, in this
// function's own local (already-rotated/translated) frame. `textValue` is optional (undefined for
// every non-textBox call site, and for the live draw-preview which never has committed text yet)
// so this signature stays backward compatible with every existing call.
function drawPanelShape(
  ctx: CanvasRenderingContext2D,
  shape: { x: number; y: number; width: number; height: number; rotation_deg: number; shape_type: PanelShapeType },
  style: PanelShapeStyle,
  textValue?: string | null
): void {
  const cx = shape.x + shape.width / 2
  const cy = shape.y + shape.height / 2
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate((shape.rotation_deg * Math.PI) / 180)

  if (shape.shape_type === 'line' || shape.shape_type === 'arrow') {
    ctx.beginPath()
    ctx.moveTo(-shape.width / 2, 0)
    // An arrow's shaft stops at the head's BASE (butt cap): the tip stays exactly at the end point and the blunt stroke end
    // never pokes past the head (arrowShaftEndX, shared with both exports).
    ctx.lineTo(shape.shape_type === 'arrow' ? arrowShaftEndX(-shape.width / 2, shape.width / 2, style.borderThickness, arrowHeadSizeOf(style)) : shape.width / 2, 0)
    ctx.strokeStyle = style.borderColor
    ctx.lineWidth = style.borderThickness
    ctx.lineCap = 'butt'
    ctx.setLineDash(style.borderDashed ? [4, 3] : [])
    ctx.stroke()
    if (shape.shape_type === 'arrow') {
      const head = arrowheadTriangle(style.borderThickness, arrowHeadSizeOf(style))
      const end = { x: shape.width / 2, y: 0 }
      ctx.beginPath()
      ctx.moveTo(end.x + head.tip.x, end.y + head.tip.y)
      ctx.lineTo(end.x + head.base1.x, end.y + head.base1.y)
      ctx.lineTo(end.x + head.base2.x, end.y + head.base2.y)
      ctx.closePath()
      ctx.fillStyle = style.borderColor
      ctx.setLineDash([])
      ctx.fill()
    }
    ctx.restore()
    return
  }

  ctx.beginPath()
  if (shape.shape_type === 'oval') {
    ctx.ellipse(0, 0, shape.width / 2, shape.height / 2, 0, 0, Math.PI * 2)
  } else {
    const radius = clampPanelShapeCornerRadius(shape.width, shape.height, style.cornerRadius)
    ctx.roundRect(-shape.width / 2, -shape.height / 2, shape.width, shape.height, radius)
  }
  if (style.fill !== null) {
    ctx.fillStyle = style.fill
    ctx.fill()
  }
  ctx.strokeStyle = style.borderColor
  ctx.lineWidth = style.borderThickness
  ctx.setLineDash(style.borderDashed ? [4, 3] : [])
  ctx.stroke()
  if (shape.shape_type === 'textBox' && textValue) {
    drawShapeText(ctx, textValue, { x: -shape.width / 2, y: -shape.height / 2, width: shape.width, height: shape.height }, style)
  }
  ctx.restore()
}

// Plain cell border — every cell's own 4 edges, always solid. Factored out of the main draw pass
// (rather than one strokeRect call inline) purely so redrawCell (§10.5, below) can redraw one
// cell's own borders identically during a live drag.
function drawCellBordersPlain(ctx: CanvasRenderingContext2D, rect: CellPixelRect, rowTop: number, rowHeight: number): void {
  ctx.strokeStyle = '#e0e0e0'
  ctx.lineWidth = 1
  ctx.setLineDash([])
  ctx.strokeRect(rect.x, rowTop, rect.width, rowHeight)
}

// §10.1.1's `drawCellBorders` — explicit `style_json.borders`/`bracket_value` (§4.1/§10.7.5), NOT
// the plain always-on gray gridlines above (`drawCellBordersPlain`, a separate, purely cosmetic
// editing aid). Reuses the exact same `borderLineFor`/`bracketTicksFor` geometry helpers §10.9's
// export draw pass already uses — see this function's own call site for why it was missing
// entirely until now. Ticks always draw solid (no dash), matching export's own SVG tick construction
// (`stroke-dasharray` is only ever set on the border LINE itself, never on its ticks).
function drawCellBorders(ctx: CanvasRenderingContext2D, cell: FigureCellRow, rect: CellPixelRect, rowTop: number, rowHeight: number, style: CellStyle): void {
  ctx.save()
  // **Cosmetic fix, found via a real user report ("the four corners look disjointed... looks like
  // the rectangle is missing a corner"):** each edge is its own independent beginPath()/stroke()
  // call, not one connected path — Canvas 2D's default 'butt' cap ends a stroke EXACTLY at its
  // path endpoint, so at thickness >1 two perpendicular edges meeting at a shared corner point
  // (lengthPct 100 on both) leave a visible diamond-shaped gap there instead of a clean joint.
  // 'square' extends each stroke by half its own width PAST its endpoint, in the direction of the
  // line — for two perpendicular edges sharing a corner point, both extensions land on and fully
  // cover the exact same square region, closing the gap. (A partial-length edge, lengthPct < 100,
  // gets very slightly longer than its literal percentage as a side effect — half the border
  // thickness at most, imperceptible next to the corner-join fix it buys.)
  ctx.lineCap = 'square'
  for (const edge of ['top', 'left', 'bottom', 'right'] as const) {
    const eb = style.borders[edge]
    // The edge's tick mark: independent of its line, drawn with the edge's colour, thickness and dash (after the line, if any).
    const drawTickMark = (): void => {
      const tickMark = borderTickFor(edge, rect, rowTop, rowHeight, style.borders)
      if (!tickMark) return
      ctx.strokeStyle = eb.color
      ctx.lineWidth = eb.thickness
      ctx.setLineDash(eb.dashed ? [4, 3] : [])
      ctx.beginPath()
      ctx.moveTo(tickMark.x1, tickMark.y1)
      ctx.lineTo(tickMark.x2, tickMark.y2)
      ctx.stroke()
    }
    if (eb.lengthPct <= 0) {
      drawTickMark()
      continue
    }
    const coords = borderLineFor(edge, rect, rowTop, rowHeight, style.borders)
    ctx.strokeStyle = eb.color
    ctx.lineWidth = eb.thickness
    ctx.setLineDash(eb.dashed ? [4, 3] : [])
    ctx.beginPath()
    ctx.moveTo(coords.x1, coords.y1)
    ctx.lineTo(coords.x2, coords.y2)
    ctx.stroke()
    if (cell.bracket_value) {
      ctx.setLineDash([])
      const [tick1, tick2] = bracketTicksFor(edge, coords, cell.bracket_value)
      for (const tick of [tick1, tick2]) {
        ctx.beginPath()
        ctx.moveTo(tick.x1, tick.y1)
        ctx.lineTo(tick.x2, tick.y2)
        ctx.stroke()
      }
    }
    drawTickMark()
  }
  // §10.7.9 — cell-shape markers are drawn in this SAME layer/pass as borders (order
  // relative to the border edges above doesn't matter — a border traces the cell's own edges, a
  // shape sits well inset within them (or, for a future edge-to-edge shape, doesn't meaningfully
  // compete with the border line itself), so the two never visibly overlap). Independent of
  // `rect`'s own row height/rowTop — a shape is never row-span-aware, it always sits within this
  // one cell's own rect exactly as cellPixelRect computed it.
  if (cell.cell_shape_type) {
    drawCellShape(ctx, cell.cell_shape_type, cell.cell_shape_color ?? '#000000', rect)
  }
  ctx.restore()
}

// §10.7.9 — dispatches a cell's own cell_shape_type to the correct geometry + fill for the
// on-screen surface. Row 48 builds the 4 triangle variants (solid: fixed flat `color`, per
// explicit product decision no user-adjustable thickness/outline-vs-filled controls, matching
// §10.7.8's own original triangles unchanged; gradient: the shared opacityGradientFill primitive,
// §10.7.9, never a colour-to-colour blend) — row 49 extends this SAME switch with the six arrow/
// gradient-line variants, no other on-screen call site needs to change for that. See
// figureExport.ts's own drawCellShapeSvg/drawCellShapeCanvas for the SVG/PNG equivalents of this
// exact dispatch — kept in sync so all three surfaces can never visually diverge.
function drawCellShape(ctx: CanvasRenderingContext2D, shapeType: CellShapeType, color: string, rect: CellPixelRect): void {
  // Prompt 180 (SH-1, SH-2): brace / bracket shapes are strokes of the shared real-size path (cellLineShapes.ts), never scaled.
  if (isLineCellShapeType(shapeType)) {
    strokeLineCellShape(ctx, shapeType, color, rect)
    return
  }
  switch (shapeType) {
    case 'triangleAscending':
    case 'triangleDescending':
    case 'triangleAscendingGradient':
    case 'triangleDescendingGradient': {
      const direction: TriangleDirection = shapeType === 'triangleAscending' || shapeType === 'triangleAscendingGradient' ? 'ascending' : 'descending'
      const vertices = cornerTriangleVertices(rect, direction)
      ctx.beginPath()
      ctx.moveTo(vertices[0].x, vertices[0].y)
      ctx.lineTo(vertices[1].x, vertices[1].y)
      ctx.lineTo(vertices[2].x, vertices[2].y)
      ctx.closePath()
      const isGradient = shapeType === 'triangleAscendingGradient' || shapeType === 'triangleDescendingGradient'
      if (isGradient) {
        // vertices[0]/vertices[1] are always the bottom-left/bottom-right x's regardless of
        // direction (cornerTriangleVertices' own construction always starts with those two) —
        // ascending fades transparent at the thin/pointed LEFT end to opaque at the thick RIGHT
        // end (reinforcing the same "rising left-to-right" reading the geometry already has);
        // descending mirrors it.
        const leftX = vertices[0].x
        const rightX = vertices[1].x
        ctx.fillStyle = direction === 'ascending' ? opacityGradientFill(ctx, color, leftX, rightX) : opacityGradientFill(ctx, color, rightX, leftX)
      } else {
        ctx.fillStyle = color
      }
      ctx.fill()
      return
    }
    case 'arrowLeft':
    case 'arrowRight':
    case 'arrowLeftGradient':
    case 'arrowRightGradient': {
      const direction: ArrowDirection = shapeType === 'arrowLeft' || shapeType === 'arrowLeftGradient' ? 'left' : 'right'
      const arrow = arrowVertices(rect, direction)
      // The stalk rectangle and arrowhead triangle as ONE combined filled path (arrowVertices'
      // own 5-point outline already assembles them into a single ordered polygon, per explicit
      // requirement — no separate fill calls, so a gradient spans both continuously with no seam).
      ctx.beginPath()
      ctx.moveTo(arrow.points[0].x, arrow.points[0].y)
      for (let i = 1; i < arrow.points.length; i++) ctx.lineTo(arrow.points[i].x, arrow.points[i].y)
      ctx.closePath()
      const isGradient = shapeType === 'arrowLeftGradient' || shapeType === 'arrowRightGradient'
      // "arrow head side 100% solid colour" — the tip end is always fully OPAQUE, the stalk's own
      // far tail end always fully TRANSPARENT, regardless of direction.
      ctx.fillStyle = isGradient ? opacityGradientFill(ctx, color, arrow.tailX, arrow.headX) : color
      ctx.fill()
      return
    }
    case 'lineGradientLeftSolid':
    case 'lineGradientRightSolid': {
      const barRect = gradientLineRect(rect)
      // No solid (non-gradient) sibling — a "gradient line" is only ever a gradient by
      // definition, per explicit product decision (unlike the triangles/arrows above).
      ctx.fillStyle =
        shapeType === 'lineGradientLeftSolid'
          ? opacityGradientFill(ctx, color, barRect.x + barRect.width, barRect.x) // opaque LEFT, fading to transparent RIGHT
          : opacityGradientFill(ctx, color, barRect.x, barRect.x + barRect.width) // opaque RIGHT, fading to transparent LEFT
      ctx.fillRect(barRect.x, barRect.y, barRect.width, barRect.height)
      return
    }
    default:
      shapeType satisfies never // Prompt 180: a new CellShapeType must get a case here (and in figureExport.ts), or this stops compiling
  }
}

// §10.1.1's `drawCellText`. Multi-line (Shift+Enter, §10.7.1) is supported — split on '\n', block
// vertically positioned via the SAME verticalOffsetFor used for crop cells so a text cell's content
// lands consistently with the rest of this draw pass's vertical-alignment convention. §10.7.7 —
// rotation (style.angle) is now applied here too, around the shared rotationPivot — previously
// completely absent on-screen despite both export paths already rotating (around the cell's own
// center, corrected by that same section) the instant a non-zero angle was ever actually set.
//
// §10.7.3.1 — redesigned from one `fillText` call per line to per-RUN, via the shared
// splitLineIntoScriptRuns (verticalScriptRanges.ts, also used by drawCellTextSvg/drawCellTextCanvas
// in figureExport.ts — one geometry function, three call sites). `ctx.textAlign` is now forced to
// 'left' for every run — alignment is handled once via `lineStartX`, computed against the WHOLE
// line's total run-summed width (Pass 1, each run measured at its OWN scriptAdjustedFont), not a
// single string's width — critical for center/right alignment to still land the whole line
// correctly when part of it is scripted (and narrower as a result).
//
// The line's SHARED baseline Y (Pass 2) is still computed exactly as before this feature —
// ink-centered against the line's own PLAIN text, at the CELL's whole-cell scriptAdjustedFont size
// (`wholeCellFontSize` below) — unaffected by any per-run scripting; each run's OWN
// scriptAdjustedFont `baselineShiftPx` (0 for a 'none' run) then nudges just that run relative to
// the shared line baseline, same relationship as before, just per-run now. A line with no ranges
// touching it (splitLineIntoScriptRuns's own single-run guarantee) reduces to exactly this
// function's pre-§10.7.3.1 behaviour, unchanged.
// Prompt 285 (K-9): how far (CSS px) the canvas draws a line's baseline below where a DOM text line of the same font and line height puts it. The canvas
// centres the cap height in the line (inkCenteredBaselineY, with Canvas's own measured metrics at the LOGICAL size); the DOM centres the font's ascent +
// descent. The in-cell editor and the invite of an empty cell add this to their top padding, so the typed text sits where it is drawn after Enter.
let baselineMeasureCtx: CanvasRenderingContext2D | null = null
const domBaselineCache = new Map<string, number>()
function canvasBaselineShiftPx(style: CellStyle, fontSizeLogical: number, lineHeightLogical: number, renderScale: number): number {
  if (typeof document === 'undefined') return 0
  baselineMeasureCtx ??= document.createElement('canvas').getContext('2d')
  if (!baselineMeasureCtx) return 0
  const font = (size: number): string => `${style.fontStyle === 'italic' ? 'italic ' : ''}${style.fontWeight === 'bold' ? 'bold ' : ''}${size}px ${style.fontFamily}`
  baselineMeasureCtx.font = font(fontSizeLogical)
  const canvasBaseline = inkCenteredBaselineY(baselineMeasureCtx, 'H', lineHeightLogical / 2) * renderScale
  const cssFont = font(fontSizeLogical * renderScale)
  const cssLineHeight = lineHeightLogical * renderScale
  const key = `${cssFont}|${cssLineHeight}`
  let domBaseline = domBaselineCache.get(key)
  if (domBaseline === undefined) {
    // the top of a zero-height inline-block sits on the baseline of its line
    const probe = document.createElement('div')
    probe.style.cssText = `position:absolute;left:-9999px;top:0;visibility:hidden;white-space:pre;font:${cssFont};line-height:${cssLineHeight}px`
    const mark = document.createElement('span')
    mark.style.cssText = 'display:inline-block;width:1px;height:0'
    probe.append(mark, 'H')
    document.body.appendChild(probe)
    domBaseline = mark.getBoundingClientRect().top - probe.getBoundingClientRect().top
    probe.remove()
    domBaselineCache.set(key, domBaseline)
  }
  return canvasBaseline - domBaseline
}

// Prompt 285 (K-9): returns the first line's box in logical px (its start, width and the font's own ascent / descent around the baseline), which the canvas
// publishes for tests as `data-text-boxes` (where the text is drawn after editing).
interface DrawnTextBox {
  left: number
  right: number
  top: number
  bottom: number
}
function drawCellText(ctx: CanvasRenderingContext2D, displayText: string, rect: CellPixelRect, rowTop: number, rowHeight: number, style: CellStyle): DrawnTextBox | null {
  // P55 — this is deliberately the same measured soft-/hard-line layout used by both exports.
  // In particular, `style.wrap:false` yields only explicit Shift+Enter lines; wrap:true (and the
  // compatibility default for an absent JSON key) word-wraps within rect.width.
  const { lines, wholeCellFontSize } = layoutTextLines(ctx, displayText, rect, style)
  let firstBox: DrawnTextBox | null = null
  if (lines.length > 0 && style.angle === 0) {
    ctx.save()
    ctx.font = `${style.fontStyle === 'italic' ? 'italic ' : ''}${style.fontWeight === 'bold' ? 'bold ' : ''}${wholeCellFontSize}px ${style.fontFamily}`
    const m = ctx.measureText(lines[0].text || 'H')
    ctx.restore()
    firstBox ={ left: lines[0].lineStartX, right: lines[0].lineStartX + lines[0].totalWidth, top: lines[0].baselineY - m.fontBoundingBoxAscent, bottom: lines[0].baselineY + m.fontBoundingBoxDescent }
  }

  ctx.save()
  // A long unwrapped line must never draw into an adjacent grid cell. Clip before applying the
  // text rotation so the visible region remains the cell's actual box. 10.7.7.1: a rotated word with Allow overlap is the one
  // exception - it is never clipped (not to its cell, in either gridline mode).
  if (!isOverlapActive(style.angle, style.allowOverlap)) {
    ctx.beginPath()
    ctx.rect(rect.x, rect.y, rect.width, rect.height)
    ctx.clip()
  }
  // §10.7.7 — NEW: on-screen rotation, previously completely absent (this function's own former
  // comment said outright that angle:0 was "still the only case that can be produced by anything
  // built so far," unlike both export paths, which already rotated around the cell's own center —
  // a real editor/export disagreement the moment a non-zero angle could actually be set). Rotates
  // the WHOLE per-line loop below as one rigid block, around the shared rotationPivot (the text's
  // own alignment-dependent edge, not the cell's center) — same save/rotate/translate-back pattern
  // already used elsewhere in this file for angled content.
  if (style.angle !== 0) {
    const pivot = rotationPivot(rect, rowTop, rowHeight, displayText, style, { lines })
    applyRotationToContext(ctx, style.angle, pivot)
  }
  ctx.textAlign = 'left'
  // 'alphabetic' + inkCenteredBaselineY (figureCellStyle.ts) — anchors each line's actual glyph
  // ink (not the font's own box metrics) to the visual center of ITS OWN lineHeight-tall slot. A
  // plain 'middle' baseline sits visibly high for most fonts (see that helper's own comment) —
  // this is what made 'middle'-aligned text look like it was riding above the row's true center.
  ctx.textBaseline = 'alphabetic'

  for (const line of lines) {
    for (const run of line.runs) {
      if (run.text.length === 0) continue
      // §10.7.11 — per-run colour / weight / style / underline, resolved by the shared layout (the same values both
      // exporters use). Canvas 2D has no native text-decoration, so the underline is drawn manually under the run, at the
      // ORIGINAL (unscaled) font size's offset — a scripted run's underline offset shouldn't shrink just because the glyph did.
      ctx.fillStyle = run.color
      ctx.font = `${run.italic ? 'italic ' : ''}${run.bold ? 'bold ' : ''}${run.fontSize}px ${style.fontFamily}`
      ctx.fillText(run.text, run.x, line.baselineY + run.baselineShiftPx)
      if (run.underline && run.width > 0) {
        const underlineY = line.baselineY + wholeCellFontSize * 0.15
        ctx.beginPath()
        ctx.strokeStyle = run.color
        ctx.lineWidth = Math.max(1, style.fontSize / 14)
        ctx.moveTo(run.x, underlineY)
        ctx.lineTo(run.x + run.width, underlineY)
        ctx.stroke()
      }
    }
  }
  ctx.restore()
  return firstBox
}

// §4.2/§8.4.1 — a 'right'-side bound-annotation cell's pointer/label set. Same visual convention
// figureExport.ts's `drawMwLabelsCanvas` already established for export (fixed #000000/1px/solid
// pointer, panel-level pointer width/label spacing/font size) — a separate local function rather
// than a shared one since this file's on-screen draw pass uses a real `CanvasRenderingContext2D`/
// `CellPixelRect`, not export's `OffscreenCanvasRenderingContext2D`/`ExportRect`, matching this
// codebase's existing on-screen/export split for every other draw helper (drawCellText here vs.
// drawCellTextSvg/Canvas there).
//
// **Mirrored layout, post-launch addition:** `labelSide` (boundAnnotationCell.ts) says which side
// of the crop THIS CELL sits on in the grid, which decides which way the pointer/label pair
// should face — deliberately independent of `markSide` (which of the crop's physical edges the
// marks are actually queried from, a separate field since the "Swap side" bug fix: moving a label
// cell to the other grid side doesn't move the marks' real world-space position). `labelSide ===
// 'left'` means this cell sits to the LEFT of its crop in the grid: the tick belongs on the
// cell's RIGHT border (touching the crop) with the number to the tick's LEFT, right-aligned — the
// mirror image of the `'right'`/default case (tick on the LEFT border, number to its right,
// left-aligned), which is what a right-side MW cell already looked like before this addition.
// §8.4.2 — colour/font now come from resolveMwLabelStyle (figureCellStyle.ts), not hardcoded
// '#000000'/`${panel.mw_label_font_size}px sans-serif`: the toolbar's Bold/Italic/font-family/
// font-size/colour controls already wrote to this cell's own style_json unconditionally, they
// simply had no visible effect until now. Applied to BOTH the pointer line (strokeStyle) and the
// number text (fillStyle/font) — a colour change affects the whole visual unit, not just the digits.
function drawMwLabels(ctx: CanvasRenderingContext2D, cell: FigureCellRow, labels: ResolvedBoundAnnotation['markLabels'], rect: CellPixelRect, room: MwLabelLayoutInput['room'], panel: FigurePanelRow, labelSide: SideRelativeToImage): void {
  const mwStyle = resolveMwLabelStyle(cell, panel)
  ctx.save()
  ctx.fillStyle = mwStyle.color
  ctx.strokeStyle = mwStyle.color
  ctx.lineWidth = 1
  ctx.setLineDash([])
  ctx.textBaseline = 'alphabetic'
  ctx.font = mwLabelFont(mwStyle)
  // Prompt 335 (FU-5): texts and places come from the one shared layout, the same on screen, in the PNG and in the SVG
  const layout = layoutMwLabels(mwLabelLayoutInput(cell, panel, { labels, rect, room, labelSide, measure: (t) => ctx.measureText(t).width }))
  ctx.textAlign = layout.align
  for (const label of layout.labels) {
    ctx.beginPath()
    ctx.moveTo(label.tickX1, label.y)
    ctx.lineTo(label.tickX2, label.y)
    ctx.stroke()
    ctx.fillText(label.text, layout.labelX, inkCenteredBaselineY(ctx, label.text, label.y))
  }
  if (layout.unit) ctx.fillText(layout.unit.text, layout.unit.x, inkCenteredBaselineY(ctx, layout.unit.text, layout.unit.y))
  ctx.restore()
}

// §10.5.1's alignment-drag guides — scoped to ONLY the cell actually being dragged (unlike an
// earlier version of this that dashed every column boundary grid-wide): if that cell is a merge
// of several original columns, this reveals exactly those original column boundaries as dashed
// vertical lines within the cell's own span, plus one stationary dashed horizontal guide at the
// cell's own vertical middle (the same Y the two handles sit at) — both purely a visual alignment
// aid while a handle is held, no effect on any other cell/row in the grid.
function drawAlignmentGuides(
  ctx: CanvasRenderingContext2D,
  cell: FigureCellRow,
  columnX: number[],
  rect: CellPixelRect,
  rowTop: number,
  rowHeight: number,
  midY: number
): void {
  ctx.strokeStyle = '#9ca3af'
  ctx.lineWidth = 1
  ctx.setLineDash(ALIGNMENT_DASH_PATTERN)
  ctx.beginPath()
  for (let col = cell.column_start + 1; col < cell.column_start + cell.column_span; col++) {
    const x = columnX[col]
    ctx.moveTo(x, rowTop)
    ctx.lineTo(x, rowTop + rowHeight)
  }
  ctx.moveTo(rect.x, midY)
  ctx.lineTo(rect.x + rect.width, midY)
  ctx.stroke()
  ctx.setLineDash([])
}

// §10.5's Left/Right handle glyph — a small square, matching cropRender.ts's resize-handle
// convention (the nearest existing precedent for a draggable square handle in this codebase).
function drawAlignmentHandleGlyph(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  const half = ALIGNMENT_HANDLE_SIZE / 2
  ctx.fillStyle = '#ffffff'
  ctx.strokeStyle = chrome.accent
  ctx.lineWidth = 1.5
  ctx.fillRect(x - half, y - half, ALIGNMENT_HANDLE_SIZE, ALIGNMENT_HANDLE_SIZE)
  ctx.strokeRect(x - half, y - half, ALIGNMENT_HANDLE_SIZE, ALIGNMENT_HANDLE_SIZE)
}

// §10.7.6's fill handle glyph — a small SOLID blue square with a thin white edge, the opposite
// visual treatment from drawAlignmentHandleGlyph's white-fill/blue-outline squares immediately
// above (see FILL_HANDLE_SIZE's own comment on why solid-vs-outlined, not hue, is what keeps the
// two affordances unambiguous when both can render on the same selected crop cell at once).
function drawFillHandleGlyph(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  const half = FILL_HANDLE_SIZE / 2
  ctx.fillStyle = chrome.accent
  ctx.strokeStyle = '#ffffff'
  ctx.lineWidth = 1
  ctx.fillRect(x - half, y - half, FILL_HANDLE_SIZE, FILL_HANDLE_SIZE)
  ctx.strokeRect(x - half, y - half, FILL_HANDLE_SIZE, FILL_HANDLE_SIZE)
}

// §10.6 — a panel_shapes row's DB shape (snake_case rotation_deg) converted to the
// {x,y,width,height,rotationDeg} RectangleGeometry every reused crop-geometry function (§5.2.1,
// resizeRectangleByCorner/Edge/EdgeWithRotation) actually expects.
function shapeGeometryFor(shape: PanelShapeRow): RectangleGeometry {
  return { x: shape.x, y: shape.y, width: shape.width, height: shape.height, rotationDeg: shape.rotation_deg }
}

// §10.6's resize/rotate handle glyphs — same raw-logical-coordinate convention as
// drawAlignmentHandleGlyph/drawFillHandleGlyph above (this ctx is already ctx.scale()'d, so no
// renderScale multiplication here), matching getRectangleHandles'/hitTestHandle's own world-space
// convention (reused directly from cropGeometry.ts/cropRender.ts, not re-derived).
// Spec Rev 338 FE-4 (Prompt 309): the handles are 8 px squares ON SCREEN at every zoom (they were 8 figure units, so 16 px at 200 %); `renderScale`
// converts the screen size into this scaled ctx's units. The hit area stays at least 16 px (PANEL_SHAPE_HANDLE_HIT_PX, ALIGNMENT_HANDLE_HIT_RADIUS).
const PANEL_SHAPE_HANDLE_SIZE = 8 // px, screen
const PANEL_SHAPE_ROTATION_HANDLE_RADIUS = 5 // px, screen
const PANEL_SHAPE_HANDLE_HIT_PX = 16 // px, screen: the square a resize handle answers to

function drawShapeResizeHandleGlyph(ctx: CanvasRenderingContext2D, pos: { x: number; y: number }, renderScale = 1): void {
  const size = PANEL_SHAPE_HANDLE_SIZE / renderScale
  const half = size / 2
  ctx.fillStyle = '#ffffff'
  ctx.strokeStyle = chrome.accent
  ctx.lineWidth = 1.5 / renderScale
  ctx.fillRect(pos.x - half, pos.y - half, size, size)
  ctx.strokeRect(pos.x - half, pos.y - half, size, size)
}

// §10.6's rotation handle — "a small circular glyph on a short connecting line above the shape's
// own top-center edge... rotating together with the shape." `topCenter` is that edge's own
// rotated midpoint (local (0,-height/2) rotated by the shape's current angle); `handlePos` is
// panelShapeRotationHandlePosition's own further-out point along the same local "up" direction.
function drawShapeRotationHandleGlyph(ctx: CanvasRenderingContext2D, topCenter: { x: number; y: number }, handlePos: { x: number; y: number }, renderScale = 1): void {
  ctx.save()
  ctx.strokeStyle = chrome.accent
  ctx.lineWidth = 1.5 / renderScale
  ctx.setLineDash([])
  ctx.beginPath()
  ctx.moveTo(topCenter.x, topCenter.y)
  ctx.lineTo(handlePos.x, handlePos.y)
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(handlePos.x, handlePos.y, PANEL_SHAPE_ROTATION_HANDLE_RADIUS / renderScale, 0, Math.PI * 2)
  ctx.fillStyle = '#ffffff'
  ctx.fill()
  ctx.stroke()
  ctx.restore()
}

// Wraps an angle (radians) to (-PI, PI], so a screen angle crossing the ±180° seam (which the
// left handle's drag-start angle sits exactly on) doesn't produce a spurious ~360° jump.
function normalizeAngle(a: number): number {
  let r = a % (2 * Math.PI)
  if (r > Math.PI) r -= 2 * Math.PI
  if (r <= -Math.PI) r += 2 * Math.PI
  return r
}

// Direct 1:1 cursor-tracking drag model (replaces an earlier sensitivity-scaled version): the
// handle glyph itself always stays fixed on screen at the cell's own edge (rect.x or
// rect.x+rect.width, §10.5's "window never changes"), exactly cellWidthPx from the pivot's own
// (also fixed) screen position — but the CONTENT visible through that fixed window rotates/scales
// so that the source-image point which was originally under the handle behaves as if the cursor
// were dragging it directly: an X° sweep of the cursor around the pivot (in screen terms) rotates
// the content by exactly X°, and the cursor's screen distance from the pivot, as a fraction of the
// original cellWidthPx, directly sets the new display scale (e.g. cursor at 90% of that distance
// -> display scale 90% of before; at 110% -> 110%) — matching the corrected behaviour, not scaled
// by an arbitrary sensitivity constant.
//
// Handedness (verified against the corrected spec both algebraically and by direct point-tracing
// through renderFigureCellFrame's transform, not just intuition — Left and Right are NOT sign-
// mirrors of each other for rotation, only for the zoom/pivot roles):
//   Right handle down  -> clockwise   (pivot = fixed Left edge)
//   Right handle up     -> anticlockwise
//   Left handle down    -> anticlockwise (pivot = fixed Right edge)
//   Left handle up       -> clockwise
// `deltaX`/`deltaY` are cumulative, already logical-space (screen delta / (zoomLevel/100)).
function computeAlignmentPreviewFrame(dragStartFrame: CropFrame, handle: 'left' | 'right', cellWidthPx: number, deltaX: number, deltaY: number): CropFrame {
  const pivot = handle === 'right' ? dragStartFrame.leftEdgeCenter : dragStartFrame.rightEdgeCenter
  const movingStart = handle === 'right' ? dragStartFrame.rightEdgeCenter : dragStartFrame.leftEdgeCenter
  const startLength = distance(pivot, movingStart)
  const startAngle = Math.atan2(movingStart.y - pivot.y, movingStart.x - pivot.x)

  // The handle's own screen vector from the (fixed) pivot is always purely horizontal, magnitude
  // cellWidthPx — true regardless of the content's current rotation/zoom, since the window itself
  // never rotates on screen. The cursor's current position, relative to that same fixed pivot, is
  // just that starting vector plus the raw drag delta.
  const handleScreenX = handle === 'right' ? cellWidthPx : -cellWidthPx
  const cursorScreenX = handleScreenX + deltaX
  const cursorScreenY = deltaY

  const cursorDist = Math.hypot(cursorScreenX, cursorScreenY)
  const ratio = Math.max(MIN_ZOOM_RATIO, cursorDist / cellWidthPx)
  const newLength = Math.max(MIN_CROP_SIZE, startLength / ratio)

  const angle0Screen = handle === 'right' ? 0 : Math.PI
  const angleNowScreen = Math.atan2(cursorScreenY, cursorScreenX)
  const swept = normalizeAngle(angleNowScreen - angle0Screen)

  const newAngle = startAngle - swept
  const newMovingPoint = { x: pivot.x + newLength * Math.cos(newAngle), y: pivot.y + newLength * Math.sin(newAngle) }

  return handle === 'right' ? { leftEdgeCenter: pivot, rightEdgeCenter: newMovingPoint } : { leftEdgeCenter: newMovingPoint, rightEdgeCenter: pivot }
}

type GridDragMode = { kind: 'none' } | { kind: 'rowReorder'; rowIndex: number; rowId: string; rowCount: number } | { kind: 'columnReorder'; columnIndex: number; spanWidth: number }

// §10.5 — everything a live alignment-handle drag needs across mousemove frames, held in a ref
// (not React state) so per-pixel mouse movement never triggers a re-render; only the drag's
// start/end are reflected in state (isAlignmentDragInProgress, for the dashed-lines redraw and
// cursor). `renderSeq` guards against an in-flight bitmap render from an EARLIER mousemove frame
// resolving after a LATER one and drawing stale content (§10.1.1's async-bitmap-prefetch note
// applies here too — renderFigureCellFrameForEditor is genuinely async).
// §4.2/§8.4.1 — an MW-label neighbor cell of the crop being dragged, whose markers should
// live-track the in-progress `previewFrame` (see redrawCellLive's own comment below). `markSide`
// (physical crop edge, for marksForCropSide's own targetSide) and `labelSide` (grid mirroring, for
// drawMwLabels) are deliberately BOTH carried — conflating them was the exact "Swap side" bug this
// session already fixed once (boundAnnotationCell.ts's own header comment).
interface AlignmentDragLabelTarget {
  cell: FigureCellRow // §8.4.2 — the label cell itself, needed for resolveMwLabelStyle's per-cell style_json
  rect: CellPixelRect
  markSide: SideRelativeToImage
  labelSide: SideRelativeToImage
  room: MwLabelLayoutInput['room'] // Prompt 335: the gap the unit above or below the labels may use
}

interface AlignmentDragState {
  cell: FigureCellRow
  handle: 'left' | 'right'
  dragStartScreen: { x: number; y: number }
  dragStartFrame: CropFrame
  previewFrame: CropFrame
  frameHeightPx: number
  cellWidthPx: number
  sourceImage: ImageRow
  rect: CellPixelRect
  rowTop: number
  rowHeight: number
  verticalAlign: VerticalAlign
  renderSeq: number
  // §4.2/§8.4.1 — raw marks for this crop's own source image (populated async right after the
  // drag starts, §4.2's own "prefetch once per gesture" convention) and whichever MW-label
  // cell(s) this crop governs (found via the same adjacency findGoverningCropCell uses, walked in
  // the other direction) — both empty/unpopulated is the common case (no MW-label neighbor at all).
  mwMarks: MwMarkWithValue[]
  labelTargets: AlignmentDragLabelTarget[]
  // Prompt 227 (spec Rev 302 TU-67): a drag the tutorial's demo shows (its live preview only): the real pointer never moves or commits it, and it is never written
  demo?: boolean
}

// §10.5.2 (rev 237) - a live height-handle drag. `row` is the row AS IT WAS at mousedown (its manual height is the start of the override rule); `seq` is the
// stale-render guard of §10.5.1 (a bitmap that resolves after a later frame, or after the drag ended, is dropped); `pendingY` is the latest pointer position,
// consumed once per animation frame.
interface HeightDragPreview {
  frameJson: string
  frameHeightPx: number
  override: number | null | undefined
  dh: number
  patchedCell: FigureCellRow
}

interface HeightDragState {
  cell: FigureCellRow
  row: FigureRowRow
  rowIndex: number
  edge: HeightEdge
  startY: number
  startFrame: CropFrame
  startHeight: number
  cellWidthPx: number
  sourceImage: ImageRow
  pendingY: number | null
  raf: number | null
  seq: number
  applied: boolean
}

const HEIGHT_STRIP_PX = 6 // screen px, the strip inside the crop's top / bottom edge

// §10.0/§10.1/§10.1.1/§10.2/§10.2.1/§10.3/§10.3.1: the scrollable grid canvas, magnification
// control, row/column structural toolbar buttons, hover-triggered insertion markers in the axis
// strips, row/column drag-to-reorder, the cell right-click menu, and merge/split. The axis strips
// and their outer grip bands are drawn as part of the SAME canvas (not separate scrolling DOM
// elements) — simplest way to keep them and grid content in one consistent coordinate system with
// no separate scroll-sync to maintain; grid content is translated by GRID_ORIGIN in both axes.
function FigureGridCanvas({ panel, panelName, lastEditedAt, onRenamed, selectedCropAnnotationId, onExitCropInsertion, onCropCellClicked }: FigureGridCanvasProps): JSX.Element {
  // Prompt 222 (MG-1): a test (and only a test) sets this flag through the DevTools bridge to see the error boundary's message; nothing in the app sets it.
  if ((window as { __BS_FORCE_GRID_ERROR__?: boolean }).__BS_FORCE_GRID_ERROR__) throw new Error('figure grid error forced by a test')
  const figureGridPaneRef = useRef<HTMLDivElement>(null)
  const gridScrollRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [gridViewportSize, setGridViewportSize] = useState({ width: 0, height: 0 })
  const selection = useCellSelection()
  const { clearSelection, selectedCells: selectedCellKeys } = selection
  const {
    nextDropColor,
    armedCellShape,
    setArmedCellShape,
    publishSelectedCellShape,
    setSelectedShapeColorWriter,
    publishPanelShapeDrawTool,
    setPanelShapeDrawToolWriter,
    publishSelectedPanelShapeStyleJson,
    publishSelectedPanelShapeType,
    setPanelShapeStylePatchWriter,
    publishSelectedChart,
    setChartAlignWriter,
    setChartInsertWriter,
    setSymbolInsertWriter
  } = useTrendShapesBridge()

  // Toolbar title bubble — a local draft so typing doesn't round-trip through the IPC rename on
  // every keystroke; only committed on blur/Enter. Resyncs whenever a DIFFERENT panel opens (the
  // useState-for-previous-value pattern, not a ref — refs can't be read/written during render).
  const [titleDraft, setTitleDraft] = useState(panelName ?? '')
  const [lastSyncedPanelName, setLastSyncedPanelName] = useState(panelName)
  if (panelName !== lastSyncedPanelName) {
    setLastSyncedPanelName(panelName)
    setTitleDraft(panelName ?? '')
  }

  const [hoverColBoundary, setHoverColBoundary] = useState<number | null>(null)
  const [hoverRowBoundary, setHoverRowBoundary] = useState<number | null>(null)
  const [hoverColIndex, setHoverColIndex] = useState<number | null>(null)
  const [hoverRowIndex, setHoverRowIndex] = useState<number | null>(null)
  const [gridDrag, setGridDrag] = useState<GridDragMode>({ kind: 'none' })
  const [dragInsertionBoundary, setDragInsertionBoundary] = useState<number | null>(null)
  // Only a mousedown in the dedicated outer grip bands starts this reorder tracking. The movement
  // threshold still distinguishes a click on a grip from a real reorder drag, preventing a no-op
  // history write or drag feedback when the pointer never leaves its starting position.
  const [gridDragMoved, setGridDragMoved] = useState(false)
  const gridDragStartPosRef = useRef<{ x: number; y: number } | null>(null)
  // Post-launch addition — Shift+drag across column/row headers to select a contiguous range,
  // analogous to the existing Shift+drag cell-selection model. Deliberately its OWN ref, separate
  // from `gridDrag`'s reorder-drag state machine: a Shift gesture on a header is always a
  // range-select, never a reorder, and must never trigger the reorder overlay/insertion-line
  // rendering those `gridDrag.kind === 'columnReorder' | 'rowReorder'` checks gate on.
  const headerRangeSelectRef = useRef<'column' | 'row' | null>(null)
  const tableShortcutActionsRef = useRef<{ canMerge: boolean; canSplit: boolean; merge: () => void; split: () => void }>({
    canMerge: false,
    canSplit: false,
    merge: () => {},
    split: () => {}
  })
  // §10.7.2's `Cell Size ▾` dropdown — same open/close-on-item-click pattern as PanelList's own
  // `New Panel ▾` menu (this codebase's one existing toolbar-dropdown precedent), not a new one.
  const [cellSizeMenuOpen, setCellSizeMenuOpen] = useState(false)
  // §10.9's `Export ▾` — same open/close-on-item-click pattern as Cell Size/PanelList's own
  // dropdowns. Export is read-only w.r.t. the panel's own data (§10.0's state-graph note: "stays
  // EDITING") — no mutateMany/runPanelMutation call anywhere in this handler, so it never creates
  // a history/undo entry.
  const [exportMenuOpen, setExportMenuOpen] = useState(false)
  const [packageDone, setPackageDone] = useState<ReviewPackageResult | null>(null) // Prompt 188: `Finish ▾` > `Create review package`
  useEffect(() => subscribeTutorialStepChange(() => setPackageDone(null)), []) // Prompt 217 (TU-46, A-4): a tutorial step change closes `Review package created`
  useEffect(() => {
    if (!exportMenuOpen) setDemoMenu(false) // a closed list is nobody's (the next open is the user's own)
  }, [exportMenuOpen])
  const [isExporting, setIsExporting] = useState(false)
  // OB-D2 (Prompt 300): the open `Export for a data repository` dialog (its defaults), its busy state and its one-line error
  const [deposit, setDeposit] = useState<{ panelId: string; defaults: DepositDefaults; busy: boolean; error: string | null } | null>(null)
  // Prompt 188 (FN-1): `Copy as ▾` and `Export ▾` are ONE `Finish ▾` split button; its menu state is exportMenuOpen / isExporting above (identifiers kept; only words changed, FN-2).
  const [isCopyingToClipboard, setIsCopyingToClipboard] = useState(false)
  // the remembered format of the Save entries (settings.json figureSaveFormat); Prompt 284 (K-12): one store shared with the Gallery's right-click format row
  const saveFormat = useFigureSaveFormat()
  // These four toolbar menus support both a transient hover preview and click-to-pin. Pin state is
  // deliberately separate from open state: the first click while a hover preview is already open
  // pins it instead of incorrectly toggling it closed.
  const cellSizeMenuRef = useRef<HTMLDivElement>(null)
  const cellSizePopoverRef = useRef<HTMLDivElement>(null)
  const cellSizeMenuPinnedRef = useRef(false)
  const cellSizeAnchorHoveredRef = useRef(false)
  const cellSizePopoverHoveredRef = useRef(false)
  // 10.7.7.1 - the Angle menu (replaces the old Rotate stepper): same hover-preview / click-to-pin pattern as Cell Size.
  const [angleMenuOpen, setAngleMenuOpen] = useState(false)
  const angleMenuRef = useRef<HTMLDivElement>(null)
  const anglePopoverRef = useRef<HTMLDivElement>(null)
  const angleMenuPinnedRef = useRef(false)
  const angleAnchorHoveredRef = useRef(false)
  const anglePopoverHoveredRef = useRef(false)
  const exportMenuRef = useRef<HTMLDivElement>(null)
  const exportPopoverRef = useRef<HTMLDivElement>(null)
  const exportMenuPinnedRef = useRef(false)
  // Prompt 217 (spec Rev 301 TU-45, TU-39): the tutorial opens `Finish ▾` without a press: a demo opens it UI-only (the list takes no press: `demoMenu`), a step that takes
  // the press on `Finish` opens it pinned for the user. Either closes when the tutorial says so (the demo's end, a step change).
  const [demoMenu, setDemoMenu] = useState(false)
  const demoMenuRef = useRef(false)
  demoMenuRef.current = demoMenu
  useEffect(
    () =>
      subscribeTutorialMenu((request) => {
        if (request.menu !== 'finish') return
        if (!request.open && request.demo && !demoMenuRef.current) return // the demo closes only the list it opened (not one the user has now)
        if (request.open) {
          exportMenuPinnedRef.current = !request.demo
          setDemoMenu(request.demo)
          setExportMenuOpen(true)
        } else {
          exportMenuPinnedRef.current = false
          setDemoMenu(false)
          setExportMenuOpen(false)
        }
      }),
    []
  )
  const exportAnchorHoveredRef = useRef(false)
  const exportPopoverHoveredRef = useRef(false)
  // "Hide gridlines" toggle — post-launch addition. Deliberately plain, session-local React state
  // (not persisted to figure_panels — it's a transient view mode for previewing how the export
  // will look, not a panel property; resets to "shown" on reopen, matching zoom level's own
  // existing non-persisted precedent in this same file).
  const [hideGridlines, setHideGridlines] = useState(false)
  // §10.7.4's cellClipboard — plain React state, in-memory only (Copy never writes to the DB).
  // Deliberately a SEPARATE clipboard from Upload-and-Label's own crop clipboard (§8.3.4,
  // useAnnotations.ts's hasClipboard()/appClipboard) — that one is scoped entirely to
  // useCropCanvasInteraction.ts's own keydown handling on a different component tree, so normal
  // DOM focus-based event scoping already keeps the two from ever colliding; no cross-module
  // coordination needed here.
  const [cellClipboard, setCellClipboard] = useState<CellClipboard | null>(null)
  // §10.7.2's "Row spacing override" — spec's own wording calls for "a single numeric prompt",
  // but Electron's renderer doesn't implement window.prompt() at all (confirmed via a runtime
  // error, "prompt() is not supported"; UI-32, Prompt 173: no native confirm / alert / prompt is
  // used anywhere in the renderer - the merge confirm became a toast with Undo). This small positioned
  // popup — one Stepper, opened at the right-click point — is the closest equivalent Electron
  // actually supports, reusing the same shared Stepper rather than building a bespoke modal.
  const [spacingOverridePopup, setSpacingOverridePopup] = useState<{ rowId: string; rowIds: string[]; x: number; y: number; current: number | null } | null>(null)
  // §10.4.1 — Ctrl/Cmd+V into an empty cell, when the OS clipboard has a real image on it: holds
  // the target cell + the decoded bytes (ArrayBuffer, reused for both the modal's own preview AND
  // the actual commit on confirm, rather than reading the clipboard twice) + a data-URL rendering
  // of those same bytes for the <img> preview.
  const [pasteImageState, setPasteImageState] = useState<{ cell: FigureCellRow; buffer: ArrayBuffer; previewDataUrl: string } | null>(null)
  // Prompt 222 (MG-4): the merged-cell warning - an edit refused only because merges are in the way names them and offers `Split these cells`
  // (repeats the edit with splitBlockingMerges: those merges split and the edit done, one undo step) or `Cancel`.
  const [mergeBlocked, setMergeBlocked] = useState<{ action: string; blockers: MergeBlocker[]; retry: () => Promise<OkOrError> } | null>(null)
  // P54 — held only while replacing a non-empty, immediately adjacent label target awaits an
  // explicit confirmation. Empty targets still take the existing direct insertion path.
  const [boundAnnotationReplacement, setBoundAnnotationReplacement] = useState<{
    cell: FigureCellRow
    annotationId: string
    sideRelativeToImage: 'left' | 'right'
    markSide?: 'left' | 'right'
    labelKind: 'MW label' | 'protein-name label'
  } | null>(null)
  // §10.7.5's `Borders ▾` follows the same hover-preview/click-to-pin convention as the other
  // toolbar dropdowns.
  const [bordersMenuOpen, setBordersMenuOpen] = useState(false)
  const bordersMenuRef = useRef<HTMLDivElement>(null)
  const bordersPopoverRef = useRef<HTMLDivElement>(null)
  const bordersMenuPinnedRef = useRef(false)
  const bordersAnchorHoveredRef = useRef(false)
  const bordersPopoverHoveredRef = useRef(false)
  // Prompt 287 (K-14): `Tick marks` has its own toolbar list (it was a part of Borders), the same convention
  const [tickMenuOpen, setTickMenuOpen] = useState(false)
  const tickMenuRef = useRef<HTMLDivElement>(null)
  const tickPopoverRef = useRef<HTMLDivElement>(null)
  const tickMenuPinnedRef = useRef(false)
  const tickAnchorHoveredRef = useRef(false)
  const tickPopoverHoveredRef = useRef(false)
  // Post-launch addition, per explicit user request — the 9-position alignment grid collapses to
  // just the 3 most-common (middle-row) options by default, with a dropdown to reach the full 3x3
  // set; it retains its own hover-preview/Esc-to-close/sticky-on-click treatment.
  const [alignmentMenuOpen, setAlignmentMenuOpen] = useState(false)
  const stickyAlignmentRef = useRef(false)
  const alignmentMenuRef = useRef<HTMLDivElement>(null)
  const alignmentPopoverRef = useRef<HTMLDivElement>(null)
  const alignmentAnchorHoveredRef = useRef(false)
  const alignmentPopoverHoveredRef = useRef(false)

  // The anchor and its body-level portal are separate DOM subtrees; a short grace delay (not a bare
  // setTimeout(0)) lets the pointer cross the small gap/`::before` bridge between them — and even a
  // brief diagonal skip past both — without the menu closing out from under the user.
  const TOOLBAR_MENU_CLOSE_GRACE_MS = 140
  // Prompt 247 (R-5): a popover that closes under the pointer is removed without a mouseleave, so its `hovered` flag stayed true. The next hover-opened list then never
  // closed when the pointer left for elsewhere (the Reviewing tour's `Finish ▾`: the demo opens and closes the list where the pointer rests). A closed list is not hovered.
  useEffect(() => {
    // Prompt 342 (FX-6): nor is a closed list pinned, whatever closed it. `Save as` and Escape left the pin set, so the next press on the arrow only took the pin away.
    if (!exportMenuOpen) exportPopoverHoveredRef.current = exportMenuPinnedRef.current = false
    if (!cellSizeMenuOpen) cellSizePopoverHoveredRef.current = cellSizeMenuPinnedRef.current = false
    if (!angleMenuOpen) anglePopoverHoveredRef.current = angleMenuPinnedRef.current = false
    if (!bordersMenuOpen) bordersPopoverHoveredRef.current = bordersMenuPinnedRef.current = false
    if (!alignmentMenuOpen) alignmentPopoverHoveredRef.current = false
    if (!tickMenuOpen) tickPopoverHoveredRef.current = tickMenuPinnedRef.current = false
  }, [exportMenuOpen, cellSizeMenuOpen, angleMenuOpen, bordersMenuOpen, alignmentMenuOpen, tickMenuOpen])

  const closeUnstickyAlignmentAfterPointerTransition = (): void => {
    window.setTimeout(() => {
      if (!stickyAlignmentRef.current && !alignmentAnchorHoveredRef.current && !alignmentPopoverHoveredRef.current) {
        setAlignmentMenuOpen(false)
      }
    }, TOOLBAR_MENU_CLOSE_GRACE_MS)
  }

  const closeUnpinnedToolbarMenuAfterPointerTransition = (
    menuPinnedRef: RefObject<boolean>,
    anchorHoveredRef: RefObject<boolean>,
    popoverHoveredRef: RefObject<boolean>,
    setMenuOpen: (open: boolean) => void
  ): void => {
    window.setTimeout(() => {
      if (!menuPinnedRef.current && !anchorHoveredRef.current && !popoverHoveredRef.current) setMenuOpen(false)
    }, TOOLBAR_MENU_CLOSE_GRACE_MS)
  }

  useEffect(() => {
    if (!bordersMenuOpen && !cellSizeMenuOpen && !angleMenuOpen && !exportMenuOpen && !alignmentMenuOpen && !tickMenuOpen) return
    function closeMenusOnOutsidePointer(e: PointerEvent): void {
      const target = e.target
      if (!(target instanceof Node)) return
      const isInside = (menuRef: RefObject<HTMLDivElement | null>, popoverRef: RefObject<HTMLDivElement | null>): boolean =>
        menuRef.current?.contains(target) === true || popoverRef.current?.contains(target) === true
      if (!isInside(bordersMenuRef, bordersPopoverRef)) {
        bordersMenuPinnedRef.current = false
        setBordersMenuOpen(false)
      }
      if (!isInside(tickMenuRef, tickPopoverRef)) {
        tickMenuPinnedRef.current = false
        setTickMenuOpen(false)
      }
      if (!isInside(cellSizeMenuRef, cellSizePopoverRef)) {
        cellSizeMenuPinnedRef.current = false
        setCellSizeMenuOpen(false)
      }
      if (!isInside(angleMenuRef, anglePopoverRef)) {
        angleMenuPinnedRef.current = false
        setAngleMenuOpen(false)
      }
      if (!isInside(exportMenuRef, exportPopoverRef)) {
        exportMenuPinnedRef.current = false
        setExportMenuOpen(false)
      }
      if (!isInside(alignmentMenuRef, alignmentPopoverRef)) {
        stickyAlignmentRef.current = false
        setAlignmentMenuOpen(false)
      }
    }
    document.addEventListener('pointerdown', closeMenusOnOutsidePointer)
    return () => document.removeEventListener('pointerdown', closeMenusOnOutsidePointer)
  }, [alignmentMenuOpen, angleMenuOpen, bordersMenuOpen, cellSizeMenuOpen, exportMenuOpen, tickMenuOpen])
  // §10.7.5's `Border length` right-click item — same small positioned-Stepper-popup pattern as
  // `spacingOverridePopup` above, one row per currently-visible edge (0-100% lengthPct each).
  const [borderLengthPopup, setBorderLengthPopup] = useState<{ cellId: string; x: number; y: number } | null>(null)

  // §10.5 — live alignment-handle drag state (see AlignmentDragState's own comment for why this
  // is a ref, not React state) plus the one boolean that IS state (drives the dashed-column-line
  // redraw, §10.5.1, and cursor feedback).
  const alignmentDragRef = useRef<AlignmentDragState | null>(null)
  const [isAlignmentDragInProgress, setIsAlignmentDragInProgress] = useState(false)
  const [hoverAlignmentHandle, setHoverAlignmentHandle] = useState<'left' | 'right' | null>(null)
  // §10.5.2 (rev 237) - the top / bottom height strips of the selected crop cell: which one the pointer is over, and the live drag (a ref, so per-frame work never re-renders by itself).
  const [hoverHeightEdge, setHoverHeightEdge] = useState<HeightEdge | null>(null)
  const heightDragRef = useRef<HeightDragState | null>(null)
  const heightFlushRef = useRef<() => void>(() => undefined)
  const [isHeightDragInProgress, setIsHeightDragInProgress] = useState(false)
  // While a height drag is live the canvas is PINNED where it was (start-aligned with the offset it had), not centred: the figure grows with the row, and a
  // centred canvas would otherwise slide by half the growth on every frame (and sideways when a scrollbar appears), shaking the whole figure under the pointer.
  const [heightDragPin, setHeightDragPin] = useState<{ left: number; top: number } | null>(null)
  // Spec Rev 338 FE-2 (Prompt 308): `Drag to resize` (Cell size menu), off by default. While on, a press ON a column's right edge / a row's bottom edge drags that
  // column's width / row's height: the layout previews it live (resizePreview), the value shows beside the pointer, and the release writes it once (one undo
  // step). Esc or the entry again turns it off. Clicks inside cells still select (DEFAULT). The canvas is pinned during the drag as in a height drag.
  const [dragResizeOn, setDragResizeOn] = useState(false)
  const [hoverResizeEdge, setHoverResizeEdge] = useState<ResizeEdgeHit | null>(null)
  const resizeDragRef = useRef<{ hit: ResizeEdgeHit; startPos: number; startSize: number; size: number; rowId: string | null } | null>(null)
  const [resizePreview, setResizePreview] = useState<{ hit: ResizeEdgeHit; size: number } | null>(null)
  const [resizeLabel, setResizeLabel] = useState<{ x: number; y: number; text: string } | null>(null)

  // §10.7.6 — the fill handle's own drag state. Unlike alignmentDragRef (which needs a live
  // pixel-based cumulative-delta model for continuous rotate+zoom), a fill drag's math is already
  // discrete (which row/column index is the pointer over right now, how far is that from the
  // fixed source) — no drag-start REFERENCE point is needed at all, just the immutable source
  // itself. The live preview range (recomputed every mousemove) lives in plain React state
  // (fillDragPreview) rather than a ref-driven manual redraw the way redrawCellLive is for
  // alignment drags — that bypass exists there specifically to dodge alignment's own per-frame
  // async bitmap decode; a fill preview is one dashed rectangle with no decode involved, so a
  // normal state-driven re-render (the same convention row/column reorder's own insertion-line
  // preview already uses, dragInsertionBoundary/gridDragMoved) is simpler and fast enough.
  // [extension, spec.md §10.7.6] `cell`/`sourceRow`/`sourceColumn` (singular) widened to
  // `cells`/`orientation` — the source can now be a whole contiguous LINE. `lineMin*`/`lineMax*`
  // are the line's own bounding extent along BOTH axes (not just the axis the drag ends up using —
  // not known yet at drag-start), computed once in beginFillDrag; for N=1 min===max on both axes,
  // collapsing every formula below to the exact single-cell case unchanged.
  const fillDragRef = useRef<{
    cells: FigureCellRow[]
    orientation: 'row' | 'column'
    lineMinRow: number
    lineMaxRow: number
    lineMinColumn: number
    lineMaxColumn: number
  } | null>(null)
  const [fillDragPreview, setFillDragPreview] = useState<{ axis: 'row' | 'column'; rangeStart: number; rangeEnd: number } | null>(null)
  const [hoverFillHandle, setHoverFillHandle] = useState(false)
  // Mirrors isAlignmentDragInProgress's own reason for existing as separate state rather than
  // reading fillDragRef.current directly during render: a ref can't be read during render at all
  // (React's own rule — refs are for event handlers/effects only), so JSX-inline uses like the
  // cursor style below need this instead.
  const [isFillDragInProgress, setIsFillDragInProgress] = useState(false)

  // §10.6/§10.6.1 — panel shape annotations. `shapeDrawTool` (widened from row 45's own
  // boolean `shapeDrawMode`) mirrors crop-insertion-mode's own mutual-exclusivity with ordinary
  // cell interaction (§10.4): entering it (any of the tool buttons) clears selectedCells AND
  // selectedShapeId. `shapeDrawRef` holds the mousedown-anchor point (logical/panel-space, same
  // gx/gy resolution as every other click handler on this canvas) for the live drag; the live
  // preview is plain React state since it drives a visible redraw every mousemove, same "state,
  // not ref" reasoning fillDragPreview's own comment gives. `selectedShapeId` is the new, separate
  // selection concept (§10.6), mutually exclusive with selectedCells — never both non-empty at once.
  const [shapeDrawTool, setShapeDrawTool] = useState<PanelShapeType | null>(null)
  const shapeDrawRef = useRef<{ downX: number; downY: number } | null>(null)
  const [shapeDrawPreview, setShapeDrawPreview] = useState<{ x: number; y: number; width: number; height: number; rotationDeg: number } | null>(null)
  // 10.7.12 - a Trend Shape ARMED in the Trend Shapes tab, drawn across a cell range: the press cell, the live snapped box of whole cells
  // (drives the preview), and the pending overwrite warning. The press cell lives in a ref (the gesture), the rest is render state.
  const cellShapeDrawRef = useRef<{ start: CellPos } | null>(null)
  const [cellShapeDrawBox, setCellShapeDrawBox] = useState<{ r0: number; r1: number; c0: number; c1: number } | null>(null)
  const [cellShapeReplace, setCellShapeReplace] = useState<{ box: { r0: number; r1: number; c0: number; c1: number }; count: number; shapeType: CellShapeType; color: string } | null>(null)
  const cellShapeEscHandledRef = useRef<KeyboardEvent | null>(null)
  // 10.4.2 - an ARMED CROP (selectedCropAnnotationId) drawn across cells of ONE row: the press cell (ref), the live snapped box (render state, drives
  // the preview), the pending overwrite warning, and the crop's preview picture + aspect ratio.
  const cropDrawRef = useRef<{ start: CellPos } | null>(null)
  const [cropDrawBox, setCropDrawBox] = useState<{ r0: number; r1: number; c0: number; c1: number } | null>(null)
  const [cropDrawReplace, setCropDrawReplace] = useState<{ box: { r0: number; r1: number; c0: number; c1: number }; count: number; annotationId: string } | null>(null)
  const [cropPreview, setCropPreview] = useState<{ annotationId: string; image: HTMLImageElement; aspect: number } | null>(null)
  useEffect(() => {
    if (!selectedCropAnnotationId) {
      cropDrawRef.current = null
      setCropDrawBox(null)
      setCropPreview(null)
      return
    }
    // Arming a crop disarms a Trend Shape (and a panel-shape draw tool): only one gesture owns the grid at a time.
    setArmedCellShape(null)
    let live = true
    void window.api.cropBrowser.thumbnail(selectedCropAnnotationId, 512).then((url) => {
      if (!live || !url) return
      const image = new Image()
      image.onload = () => {
        if (live && image.naturalWidth > 0 && image.naturalHeight > 0) setCropPreview({ annotationId: selectedCropAnnotationId, image, aspect: image.naturalWidth / image.naturalHeight })
      }
      image.src = url
    })
    return () => {
      live = false
    }
  }, [selectedCropAnnotationId, setArmedCellShape])
  useEffect(() => {
    // ... and arming a Trend Shape disarms the crop.
    if (armedCellShape && selectedCropAnnotationId) onExitCropInsertion()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [armedCellShape])
  // Arming a cell shape takes the grid over from a panel-shape draw tool (and the other way round is done in the Trend Shapes panel).
  useEffect(() => {
    if (armedCellShape) {
      setShapeDrawTool(null)
      shapeDrawRef.current = null
      setShapeDrawPreview(null)
    } else {
      cellShapeDrawRef.current = null
      setCellShapeDrawBox(null)
    }
  }, [armedCellShape])
  const [selectedShapeId, setSelectedShapeId] = useState<string | null>(null)
  const activatePanelShapeDrawTool = useCallback((tool: PanelShapeType): void => {
    setShapeDrawTool(tool)
    setSelectedShapeId(null)
    selection.clearSelection()
  }, [selection])

  useEffect(() => {
    setPanelShapeDrawToolWriter(activatePanelShapeDrawTool)
    return () => setPanelShapeDrawToolWriter(null)
  }, [activatePanelShapeDrawTool, setPanelShapeDrawToolWriter])

  useEffect(() => {
    publishPanelShapeDrawTool(shapeDrawTool)
  }, [publishPanelShapeDrawTool, shapeDrawTool])

  useEffect(() => () => publishPanelShapeDrawTool(null), [publishPanelShapeDrawTool])

  // §10.6's resize/rotate/move handles — same `isAlignmentDragInProgress`-style live-preview/
  // single-commit pattern §10.5.1 established: a UI-only ref for the drag's own identity
  // (startGeometry fixed for the whole gesture, per resizeRectangleByCorner/Edge's own contract),
  // plain React state for the live geometry that actually drives the redraw (no async bitmap
  // decode is involved for a vector shape, so — unlike alignmentDragRef's redrawCellLive bypass —
  // the simpler state-driven redraw fillDragPreview already uses is the right precedent here, not
  // the more complex one). `startGeometry`/the live preview both use RectangleGeometry's own
  // camelCase `rotationDeg` (matching resizeRectangleByCorner/Edge's own shape and this app's
  // updatePanelShapeGeometry IPC param) — converted from/to the DB row's snake_case rotation_deg
  // only at the two boundaries (reading contents.shapes, writing the commit).
  interface ShapeDragState {
    shapeId: string
    kind: 'move' | 'resize' | 'rotate'
    handle?: RectHandle
    startGeometry: RectangleGeometry
    startPointer: { x: number; y: number }
    // Alt held at the start of a body 'move' drag: commit a COPY at the drop position instead of
    // moving the original (Illustrator/Figma Alt-drag-to-duplicate). Only meaningful for 'move'.
    duplicate?: boolean
  }
  const shapeDragRef = useRef<ShapeDragState | null>(null)
  // shapeDragPreview !== null is this module's own "is a shape drag active" signal — no separate
  // boolean flag needed (unlike isAlignmentDragInProgress, which also gates the dashed-guideline
  // draw pass; nothing here needs a signal beyond "redraw the dragged shape at its live geometry,"
  // which this state already drives directly).
  const [shapeDragPreview, setShapeDragPreview] = useState<{ shapeId: string; geometry: RectangleGeometry } | null>(null)
  const [hoverShapeHandle, setHoverShapeHandle] = useState<{ kind: 'resize'; handle: RectHandle } | { kind: 'rotate' } | 'move' | null>(null)

  // §10.6's copy/paste — a THIRD, new in-memory clipboard alongside cellClipboard (§10.7.4) and
  // Upload-and-Label's own appClipboard (§8.3.4). [judgment call, not asked about] Spec's own
  // literal `panelShapeClipboard` type omits x/y ("geometry position is deliberately NOT
  // captured"), but the paste algorithm right below that same note still needs SOME position to
  // offset the fixed 20px/20px from ("the copied shape's own last-known position") — the two
  // read as inconsistent taken together. Resolved by keeping the copied shape's OWN x/y here too
  // (lastX/lastY, beyond the literal type shown) as the deterministic basis for that offset —
  // spec's own text explicitly sanctions "the fixed-offset fallback" as "the simple, always-
  // correct baseline," not a lesser option, so this is a minimal, in-spirit resolution rather than
  // building the "current mouse position over the canvas" alternative it also mentions (a real
  // continuous-mouse-tracking feature of its own, explicitly framed as a "nicer" extra, not this
  // baseline). Also [judgment call]: repeated Ctrl/Cmd+V while the same clipboard is still active
  // pastes every copy at the SAME +20/+20 offset from the original copy point (not a cascading
  // +20 each time) — spec's own wording ("offset... from the copied shape's own last-known
  // position," singular) reads as a static reference point, and no verification step exercises
  // more than one paste, so the simpler non-cascading reading was kept.
  const [panelShapeClipboard, setPanelShapeClipboard] = useState<ShapeClipboardData | null>(null)
  // §10.6's lastCopyKind — the actual fix for the ordering hazard between this feature's own
  // shape clipboard and §10.7.4's pre-existing cell-range clipboard: sticks around across
  // whichever of the two copy actions happened MOST RECENTLY, rather than inferring "which
  // clipboard is currently non-null" (both can be simultaneously populated, and a stale
  // shape-copy from earlier in the session must never outrank a more recent cell-range copy).
  const [lastCopyKind, setLastCopyKind] = useState<'cell' | 'shape' | null>(null)

  // §10.7.1's shared editing state — "Two synchronized editing surfaces, one shared state": the
  // inline grid overlay and the entry bar are both plain controlled <textarea>s reading/writing
  // this same pair, so typing in either updates both with no separate sync code.
  const [editingCellId, setEditingCellId] = useState<string | null>(null)
  const [editingText, setEditingText] = useState('')
  // §10.7.3.1 — extends the shared editing state above with the same lifecycle: reset alongside
  // editingCellId/editingText on begin/cancel/commit. editingScriptRanges is the in-memory,
  // not-yet-committed verticalScriptRanges for the cell currently being edited; editingSelection
  // mirrors the focused textarea's own native selectionStart/selectionEnd (no custom selection
  // UI), updated on that element's select/keyup/click/input events — null whenever nothing is
  // being actively edited, mirroring editingCellId's own null state.
  const [editingScriptRanges, setEditingScriptRanges] = useState<VerticalScriptRange[]>([])
  // §10.7.11 — the in-memory, not-yet-committed styleRanges (colour / bold / italic / underline per character) of the cell being
  // edited, kept aligned with editingText exactly like editingScriptRanges (but typed text inherits the range at the caret).
  const [editingStyleRanges, setEditingStyleRanges] = useState<StyleRange[]>([])
  const [editingSelection, setEditingSelection] = useState<{ start: number; end: number } | null>(null)
  const overlayTextareaRef = useRef<HTMLTextAreaElement>(null)
  const entryBarTextareaRef = useRef<HTMLTextAreaElement | null>(null)
  // Cursor placement can only be applied once the (freshly (re)mounted/value-changed) textarea
  // actually exists in the DOM — set right before the state change that starts/re-enters edit
  // mode, consumed by the useEffect below once that render has committed.
  const pendingCursorRef = useRef<'end' | 'selectAll' | null>(null)
  // Which element the upcoming edit-session should actually receive DOM focus in — 'overlay' for
  // every grid-originated entry (direct typing, Enter/F2, double-click), 'entrybar' when the entry
  // bar itself is what the user clicked/typed into first. Without this, the cursor-placement effect
  // below always yanked focus onto the overlay the instant editingCellId changed, even when the
  // entry bar was the thing the user had just focused — so its blue focus border never had a chance
  // to stick, and the caret silently jumped to a different element than the one the user clicked.
  const pendingFocusTargetRef = useRef<'overlay' | 'entrybar'>('overlay')

  // §10.6.1 (row 46) — Text Box's own editing state, parallel to editingCellId/editingText/
  // editingScriptRanges/editingSelection above but deliberately NOT unified with them: a shape has
  // no row/column to Tab/arrow-key-navigate to (commitTextEditAndMoveToNext/Direction have no
  // shape equivalent — Enter/blur/Escape only, per spec), and there's exactly one selectable shape
  // at a time (selectedShapeId) rather than a multi-cell selection, so "which shape is being
  // edited" is always just selectedShapeId itself — isEditingShapeText is a pure mode flag, not a
  // second id to keep in sync with it. editingShapeScriptRanges/editingShapeSelection mirror
  // editingScriptRanges/editingSelection's own §10.7.3.1 role exactly, just for the shape's own
  // text_value UTF-16 offsets instead of a cell's.
  const [isEditingShapeText, setIsEditingShapeText] = useState(false)
  const [editingShapeText, setEditingShapeText] = useState('')
  const [editingShapeScriptRanges, setEditingShapeScriptRanges] = useState<VerticalScriptRange[]>([])
  const [editingShapeSelection, setEditingShapeSelection] = useState<{ start: number; end: number } | null>(null)
  const shapeOverlayTextareaRef = useRef<HTMLTextAreaElement>(null)
  const pendingShapeCursorRef = useRef<'end' | 'selectAll' | null>(null)
  // Defensive reset, not the primary commit path — a click away from the overlay textarea already
  // fires its own onBlur (commitShapeTextEdit) before any of this file's many `setSelectedShapeId
  // (null)` call sites ever run (standard DOM event ordering: blur on the old focus target fires
  // synchronously before the new target's own click completes), same as the cell overlay's
  // onBlur={commitTextEdit}. This just guarantees isEditingShapeText can never stay stuck true once
  // selectedShapeId itself has already gone null some other way.
  useEffect(() => {
    if (selectedShapeId === null) {
      setIsEditingShapeText(false)
      setEditingShapeText('')
      setEditingShapeScriptRanges([])
      setEditingShapeSelection(null)
    }
  }, [selectedShapeId])

  // Bug fix, retroactively documented — the "Fit" button was landing on 0% (clamped to
  // ZOOM_MIN=10% after the separate clamp fix below) because this effect used to run only once
  // on mount ([] deps). On a panel's first-ever open, `contents` is still null on that very first
  // render (useFigurePanel's fetch is async), so the component's early-return JSX below renders
  // the plain empty-state <div> instead of the real pane — paneRef.current is null when THIS
  // effect's callback runs, so it bails out having never called setPaneSize or set up the
  // ResizeObserver. Once `contents` resolves and the real pane JSX (with `ref={paneRef}`) finally
  // mounts, the mount-only effect never runs again to retry, leaving paneSize stuck at {0,0} —
  // and computeFitToPaneZoomPercent(0, 0, ...) legitimately computes 0%. Depending on
  // `Boolean(panel.contents)` (not `panel.contents` itself, which is a fresh object every
  // refetch) makes this effect re-attempt exactly once more at the specific moment contents goes
  // from absent to present, i.e. exactly when paneRef actually has something to attach to.
  const hasContents = Boolean(panel.contents)
  useEffect(() => {
    const el = gridScrollRef.current
    if (!el) return
    const updateViewportSize = (): void => setGridViewportSize({ width: el.clientWidth, height: el.clientHeight })
    const observer = new ResizeObserver(updateViewportSize)
    observer.observe(el)
    updateViewportSize()
    return () => observer.disconnect()
  }, [hasContents])

  const contents = panel.contents
  const panelId = contents?.panel.id ?? null
  const isLockedByAuthor = contents?.panel.locked_at !== null && contents?.panel.locked_at !== undefined
  // Prompt 167 (RP-6): in a review package every figure behaves as LOCKED (the existing lock gates every edit control), with `View only` as the reason
  const viewOnly = useViewOnly()
  const isLocked = viewOnly || isLockedByAuthor
  const lockedMessage = viewOnly ? VIEW_ONLY_TIP : 'This figure is locked.'
  // Prompt 184 (RP-22): a refused edit says why only for a figure locked by its author; in a review package the greyed control's title (`View only`) is the explanation
  const tellLocked = useCallback((): void => {
    if (!viewOnly) showToast('This figure is locked.', 'error')
  }, [viewOnly])
  const lockSnapshots = useMemo<FigureLockSnapshotMap>(() => {
    if (!contents?.panel.locked_at || !contents.panel.lock_snapshot_json) return {}
    try {
      return JSON.parse(contents.panel.lock_snapshot_json) as FigureLockSnapshotMap
    } catch {
      return {}
    }
  }, [contents?.panel.lock_snapshot_json, contents?.panel.locked_at])

  useEffect(() => {
    void window.api.history.setActiveFigurePanel(panelId)
    return () => { void window.api.history.setActiveFigurePanel(null) }
  }, [panelId])

  useEffect(() => {
    if (!isLocked) return
    const blockUndoRedo = (event: KeyboardEvent): void => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'z') return
      event.preventDefault()
      event.stopImmediatePropagation()
      tellLocked()
    }
    window.addEventListener('keydown', blockUndoRedo, true)
    return () => window.removeEventListener('keydown', blockUndoRedo, true)
  }, [isLocked, tellLocked])
  const rows: FigureRowRow[] = useMemo(() => contents?.rows ?? [], [contents])

  // FE-2: while a `Drag to resize` drag is live the layout is computed with the dragged size (nothing is written until the release)
  const layout: FigureLayout | null = contents
    ? resizePreview === null
      ? computeLayout(contents.panel, rows, panel.cellsByRow, panel.groupsById, lineWidthMeasurer)
      : resizePreview.hit.kind === 'column'
        ? computeLayout(
            { ...contents.panel, column_widths_json: JSON.stringify((JSON.parse(contents.panel.column_widths_json) as number[]).map((w, c) => (c === resizePreview.hit.index ? resizePreview.size : w))) },
            rows,
            panel.cellsByRow,
            panel.groupsById,
            lineWidthMeasurer
          )
        : computeLayout(contents.panel, rows.map((r, i) => (i === resizePreview.hit.index ? { ...r, height_override: resizePreview.size === 0 ? null : resizePreview.size } : r)), panel.cellsByRow, panel.groupsById, lineWidthMeasurer)
    : null
  // MOT-6 (Prompt 280): after `+ Row`, `+ Column`, a paste or an Undo / Redo, the rows and cells that are new or changed flash once (veils over the canvas, in figure
  // px; positions are left out of the comparison, so cells that only moved aside do not flash). The first read of a figure never flashes.
  const flashSnapshotRef = useRef<{ panelId: string; rows: Map<string, string>; cells: Map<string, string> } | null>(null)
  const [flashVeils, setFlashVeils] = useState<{ key: string; x: number; y: number; width: number; height: number }[]>([])
  const flashGenRef = useRef(0)
  useEffect(() => {
    if (!contents) return
    const rowSigs = new Map(rows.map((r) => [r.id, `${r.spacing_override}|${r.height_override}`]))
    const cellSigs = new Map<string, string>()
    for (const list of panel.cellsByRow.values()) for (const c of list) cellSigs.set(c.id, JSON.stringify({ ...c, column_start: 0, row_id: '' }))
    const prev = flashSnapshotRef.current
    flashSnapshotRef.current = { panelId: contents.panel.id, rows: rowSigs, cells: cellSigs }
    if (!prev || prev.panelId !== contents.panel.id || !layout || !changeToShowPending()) return
    const veils: { key: string; x: number; y: number; width: number; height: number }[] = []
    const gen = ++flashGenRef.current
    rows.forEach((row, rowIndex) => {
      if (!prev.rows.has(row.id)) {
        veils.push({ key: `${gen}-row-${row.id}`, x: 0, y: layout.rowY[rowIndex], width: layout.columnX[columnCount] ?? 0, height: layout.rowHeights[rowIndex] ?? 0 })
        return
      }
      for (const cell of panel.cellsByRow.get(row.id) ?? []) {
        if (!isLayoutVisible(cell, panel.groupsById) || prev.cells.get(cell.id) === cellSigs.get(cell.id)) continue
        const r = cellPixelRect(cell, layout, rowIndex)
        veils.push({ key: `${gen}-cell-${cell.id}`, x: r.x, y: r.y, width: r.width, height: r.height })
      }
    })
    if (veils.length === 0) return
    takeChangeToShow()
    setFlashVeils(veils)
    // not cleared by a later refresh: the veils of this change leave when their fade is over (a newer change has replaced them by then, or they go)
    window.setTimeout(() => setFlashVeils((current) => (current[0]?.key.startsWith(`${gen}-`) ? [] : current)), 700)
    // the layout is rebuilt every render; the rows and cells it comes from are the trigger
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contents, panel.cellsByRow])
  // AS-6 (Prompt 338, spec Rev 354): a figure's file has just been written: a line runs round the figure on the page, then the Finish button shows a tick and `Exported` for
  // 1.5 s. Called only after the write came back, so never for a cancel or an error, and the line is an element over the canvas, which no export draws. Without movement
  // (Reduced, Off) only the button's word. A second export starts it again; another figure ends it.
  const [exportedMark, setExportedMark] = useState<{ run: number; line: boolean; word: boolean } | null>(null)
  const exportedTimerRef = useRef(0)
  const openPanelRef = useRef(panelId) // the figure on the page now; a save answers in the render it was started from
  const clearExported = (): void => {
    window.clearTimeout(exportedTimerRef.current)
    setExportedMark(null)
  }
  const showExported = (): void => {
    if (openPanelRef.current !== panelId) return // another figure was opened while this one was being saved
    window.clearTimeout(exportedTimerRef.current)
    const lineMs = effectiveMotion() === 'full' ? durationMs('--bs-dur-outline') : 0
    const say = (): void => {
      setExportedMark((mark) => ({ run: mark?.run ?? 0, line: lineMs > 0, word: true }))
      exportedTimerRef.current = window.setTimeout(() => setExportedMark(null), EXPORTED_MS)
    }
    setExportedMark({ run: performance.now(), line: lineMs > 0, word: false })
    if (lineMs === 0) say()
    else exportedTimerRef.current = window.setTimeout(say, lineMs * 0.75) // the line is closed at 75 % and then fades
  }
  useEffect(() => {
    openPanelRef.current = panelId
    return () => {
      window.clearTimeout(exportedTimerRef.current)
      setExportedMark(null)
    }
  }, [panelId])
  const columnCount = contents?.panel.column_count ?? 0
  const totalWidth = layout ? layout.columnX[columnCount] : 0
  const totalHeight = layout ? layout.rowY[rows.length] : 0
  const canvasLogicalWidth = GRID_ORIGIN + totalWidth
  const canvasLogicalHeight = GRID_ORIGIN + totalHeight
  // §10.7.5.1 — outward middle ticks that reach past the panel's right / bottom edge get backing-store room (like the "+" icon's
  // PLUS_ICON_RADIUS) so they are not clipped. Past the top / left edge they use the axis-strip band (GRID_ORIGIN) that is already there.
  const tickBleed = useMemo(
    () => (layout ? panelInkBleed(rows, panel.cellsByRow, panel.groupsById, layout, totalWidth, totalHeight, getLineWidthMeasureCtx()) : NO_TICK_BLEED),
    // `layout` is rebuilt every render; the cells, rows and sizes below are what it is derived from.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, panel.cellsByRow, panel.groupsById, totalWidth, totalHeight]
  )
  const canvasExtraRight = Math.max(PLUS_ICON_RADIUS, tickBleed.right)
  const canvasExtraBottom = Math.max(PLUS_ICON_RADIUS, tickBleed.bottom)
  const canvasFootprintWidth = canvasLogicalWidth + canvasExtraRight
  const canvasFootprintHeight = canvasLogicalHeight + canvasExtraBottom

  const computeFitZoom = useCallback(
    () => computeFitToPaneZoomPercent(gridViewportSize.width, gridViewportSize.height, canvasFootprintWidth, canvasFootprintHeight),
    [gridViewportSize.width, gridViewportSize.height, canvasFootprintWidth, canvasFootprintHeight]
  )
  // §3.5 (rev 204): zoom keeps the centre of the visible frame fixed (the canvas size at a zoom is the same formula the draw pass uses).
  const mag = useMagnification(computeFitZoom, {
    scrollerRef: gridScrollRef,
    contentSizeAt: (zoom) => ({ width: Math.max(1, Math.ceil(canvasFootprintWidth * (zoom / 100))), height: Math.max(1, Math.ceil(canvasFootprintHeight * (zoom / 100))) })
  })
  const setZoomLevel = mag.setZoomLevel
  const renderScale = mag.zoomLevel / 100
  // Prompt 199 (TU-11): the tutorial's demo cursor finds the first empty cell (a canvas cell has no element of its own). It only reads the layout.
  useEffect(
    () =>
      registerDemoArea('first-empty-cell', () => {
        const canvasEl = canvasRef.current
        if (!canvasEl || !layout) return null
        const box = canvasEl.getBoundingClientRect()
        for (const [rowIndex, row] of rows.entries()) {
          const cells = (panel.cellsByRow.get(row.id) ?? []).filter((c) => isLayoutVisible(c, panel.groupsById)).sort((a, b) => a.column_start - b.column_start)
          for (const cell of cells) {
            if (cell.content_type !== 'empty' || cell.cell_shape_type !== null) continue
            const r = cellPixelRect(cell, layout, rowIndex)
            return { left: box.left + (GRID_ORIGIN + r.x) * renderScale, top: box.top + (GRID_ORIGIN + r.y) * renderScale, width: r.width * renderScale, height: r.height * renderScale }
          }
        }
        return null
      }),
    [layout, rows, panel, renderScale]
  )
  // Prompt 211 (TU-33): the tutorial's demo cursor also finds the figure's merged cell (the cell of a merge group), from the figure's data and its layout, not a screen position
  useEffect(
    () =>
      registerDemoArea('merged-cell', () => {
        const canvasEl = canvasRef.current
        if (!canvasEl || !layout) return null
        const box = canvasEl.getBoundingClientRect()
        for (const [rowIndex, row] of rows.entries()) {
          for (const cell of panel.cellsByRow.get(row.id) ?? []) {
            if (cell.cell_group_id === null || !isLayoutVisible(cell, panel.groupsById)) continue
            const r = cellPixelRect(cell, layout, rowIndex)
            return { left: box.left + (GRID_ORIGIN + r.x) * renderScale, top: box.top + (GRID_ORIGIN + r.y) * renderScale, width: r.width * renderScale, height: r.height * renderScale }
          }
        }
        return null
      }),
    [layout, rows, panel, renderScale]
  )

  // Prompt 227 (spec Rev 302 TU-67): the tutorial finds the LEFT alignment handle of the crop in the merged cell (a square box as wide as the cell, centred on the handle: a point's
  // y share above the centre is a rise in cell widths), selects that cell when its step asks (so the handles show), and shows a demo's drag of a handle with the figure's
  // own live preview (the window turns, the MW labels follow) without writing anything. All read the layout; the selection is the user's own selection model.
  const mergedCropCell = (): { cell: FigureCellRow; rowIndex: number } | null => {
    for (const [rowIndex, row] of rows.entries()) {
      for (const cell of panel.cellsByRow.get(row.id) ?? []) {
        if (cell.cell_group_id === null || !isLayoutVisible(cell, panel.groupsById)) continue
        return { cell, rowIndex }
      }
    }
    return null
  }
  useEffect(
    () =>
      registerDemoArea('merged-cell-left-handle', () => {
        const canvasEl = canvasRef.current
        const found = mergedCropCell()
        if (!canvasEl || !layout || !found || found.cell.content_type !== 'crop') return null
        const positions = alignmentHandlePositionsFor(found.cell, layout, found.rowIndex)
        if (!positions) return null
        const box = canvasEl.getBoundingClientRect()
        const size = cellPixelRect(found.cell, layout, found.rowIndex).width * renderScale
        const x = box.left + (GRID_ORIGIN + positions.left.x) * renderScale
        const y = box.top + (GRID_ORIGIN + positions.left.y) * renderScale
        return { left: x - size / 2, top: y - size / 2, width: size, height: size }
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [layout, rows, panel, renderScale]
  )
  const demoCellRef = useRef<{ select: () => boolean; drag: (d: { from: { x: number; y: number }; at: { x: number; y: number } } | null) => void }>({ select: () => false, drag: () => undefined })
  useEffect(() => {
    demoCellRef.current = {
      select: () => {
        const found = mergedCropCell()
        if (!found) return false
        const at = { row: found.rowIndex, column: found.cell.column_start }
        if (selection.selectedCells.size === 1 && selection.selectedCells.has(cellKey(at.row, at.column))) return true // already the one selected cell
        selection.selectRange(at, at, at, at)
        return true
      },
      drag: (d) => {
        const current = alignmentDragRef.current
        if (d === null) {
          if (current && current.demo === true) {
            alignmentDragRef.current = null
            setIsAlignmentDragInProgress(false)
          }
          return
        }
        const canvasEl = canvasRef.current
        if (!canvasEl || !layout) return
        if (current && current.demo !== true) return // the user's own drag: never touched
        const box = canvasEl.getBoundingClientRect()
        const local = (p: { x: number; y: number }): { x: number; y: number } => ({ x: (p.x - box.left) / renderScale - GRID_ORIGIN, y: (p.y - box.top) / renderScale - GRID_ORIGIN })
        const from = local(d.from)
        if (!current) {
          let best: { cell: FigureCellRow; handle: 'left' | 'right'; rowIndex: number; dist: number } | null = null
          for (const [rowIndex, row] of rows.entries()) {
            for (const cell of panel.cellsByRow.get(row.id) ?? []) {
              if (cell.content_type !== 'crop' || !isLayoutVisible(cell, panel.groupsById)) continue
              const positions = alignmentHandlePositionsFor(cell, layout, rowIndex)
              if (!positions) continue
              for (const handle of ['left', 'right'] as const) {
                const dist = Math.hypot(positions[handle].x - from.x, positions[handle].y - from.y)
                if (dist <= 4 * ALIGNMENT_HANDLE_HIT_RADIUS && (!best || dist < best.dist)) best = { cell, handle, rowIndex, dist }
              }
            }
          }
          if (!best) return
          beginAlignmentDrag(best.cell, best.handle, best.rowIndex, from.x, from.y, true)
        }
        const at = local(d.at)
        updateAlignmentDrag(at.x, at.y)
      }
    }
  })
  useEffect(() => registerDemoCellSelect('merged-cell', () => demoCellRef.current.select()), [])
  useEffect(() => {
    const off = registerDemoCellDrag((d) => demoCellRef.current.drag(d))
    return () => {
      off()
      if (alignmentDragRef.current?.demo === true) alignmentDragRef.current = null
    }
  }, [])

  // Prompt 217 (spec Rev 301 TU-45): the tutorial's demo shows the right-click menu of a crop cell at a point (UI only; nothing is selected). DEFAULTED: the demo's menu
  // holds the cell's `Go to source` entry, the one the tours teach (the full cell menu is built inside the right-click handler, which also changes the selection).
  useEffect(
    () =>
      registerDemoContextMenu((x, y) => {
        const canvasEl = canvasRef.current
        if (!canvasEl || !layout) return null
        const box = canvasEl.getBoundingClientRect()
        for (const [rowIndex, row] of rows.entries()) {
          for (const cell of panel.cellsByRow.get(row.id) ?? []) {
            if (!isLayoutVisible(cell, panel.groupsById) || cell.content_type !== 'crop' || cell.crop_annotation_id === null) continue
            const r = cellPixelRect(cell, layout, rowIndex)
            const left = box.left + (GRID_ORIGIN + r.x) * renderScale
            const top = box.top + (GRID_ORIGIN + r.y) * renderScale
            if (x >= left && x <= left + r.width * renderScale && y >= top && y <= top + r.height * renderScale) {
              return [{ ...goToSourceImageMenuItem(cell.crop_annotation_id), icon: <FigureMenuIcon name="goToSource" /> }]
            }
          }
        }
        return null
      }),
    [layout, rows, panel, renderScale]
  )

  // §7.1.10 — a Figure-text search result also selects and scrolls to the matching cell / Text Box.
  // Best effort: the target is taken once this panel's contents are loaded (a request for an already
  // open panel re-runs the effect through `figureTargetTick`).
  const [figureTargetTick, setFigureTargetTick] = useState(0)
  useEffect(() => subscribeNavigateToFigure(() => setFigureTargetTick((tick) => tick + 1)), [])
  useEffect(() => {
    if (!panelId || !contents || contents.panel.id !== panelId || !layout) return
    const target = takePendingFigureTarget(panelId)
    if (!target) return
    let x: number
    let y: number
    let width: number
    let height: number
    if (target.cellId) {
      const cell = contents.cells.find((candidate) => candidate.id === target.cellId)
      const rowIndex = cell ? rows.findIndex((row) => row.id === cell.row_id) : -1
      if (!cell || rowIndex < 0) return
      setSelectedShapeId(null)
      selection.onCellPointerDown(rowIndex, cell.column_start, { shiftKey: false, ctrlKey: false, metaKey: false })
      selection.onCellPointerUp()
      x = GRID_ORIGIN + layout.columnX[cell.column_start]
      y = GRID_ORIGIN + layout.rowY[rowIndex]
      width = layout.columnWidths[cell.column_start] ?? 0
      height = (layout.rowY[rowIndex + 1] ?? layout.rowY[rowIndex]) - layout.rowY[rowIndex]
    } else if (target.shapeId) {
      const shape = contents.shapes.find((candidate) => candidate.id === target.shapeId)
      if (!shape) return
      selection.clearSelection()
      setSelectedShapeId(shape.id)
      x = GRID_ORIGIN + shape.x
      y = GRID_ORIGIN + shape.y
      width = shape.width
      height = shape.height
    } else return
    // After the selection has rendered (and the tab is visible): centre the target in the scroller.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const scroller = gridScrollRef.current
        const canvas = canvasRef.current
        if (!scroller || !canvas) return
        const scrollRect = scroller.getBoundingClientRect()
        const canvasRect = canvas.getBoundingClientRect()
        const left = canvasRect.left - scrollRect.left + scroller.scrollLeft + (x + width / 2) * renderScale - scrollRect.width / 2
        const top = canvasRect.top - scrollRect.top + scroller.scrollTop + (y + height / 2) * renderScale - scrollRect.height / 2
        scroller.scrollTo({ left: Math.max(0, left), top: Math.max(0, top) })
      })
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panelId, contents, figureTargetTick])

  // Fit only once per newly opened panel after the grid viewport and rendered footprint exist.
  // Later resize/data/zoom renders keep the user's zoom; explicit Fit recomputes computeFitZoom.
  // UI-30 (Prompt 173): a LAYOUT effect, so the fitted zoom is set before the browser paints (no frame at the previous figure's zoom), and only once the NEW figure's own
  // contents are loaded (fitting the previous figure's still-shown contents measured the wrong size and marked the new figure as fitted).
  const lastFittedPanelIdRef = useRef<string | null>(null)
  const contentsPanelId = contents?.panel.id ?? null
  useLayoutEffect(() => {
    if (!panelId) {
      lastFittedPanelIdRef.current = null
      return
    }
    const fit = shouldFitOnOpen({
      panelId,
      contentsPanelId,
      hasLayout: layout !== null,
      viewport: gridViewportSize,
      footprint: { width: canvasFootprintWidth, height: canvasFootprintHeight },
      lastFittedPanelId: lastFittedPanelIdRef.current
    })
    if (!fit) return
    lastFittedPanelIdRef.current = panelId
    setZoomLevel(computeFitZoom())
  }, [panelId, contentsPanelId, layout, gridViewportSize, canvasFootprintWidth, canvasFootprintHeight, computeFitZoom, setZoomLevel])

  // (row, column) selection -> real figure_cells.id, deduped through merged spans.
  const selectedCells: FigureCellRow[] = useMemo(
    () => cellsForSelection(selection.selectedCells, rows, panel.cellsByRow, panel.groupsById, parseCellKey),
    [selection.selectedCells, rows, panel.cellsByRow, panel.groupsById]
  )

  const singleSelectedShapeCell = selectedCells.length === 1 && selectedCells[0].cell_shape_type ? selectedCells[0] : null

  // P6.1's narrow renderer bridge deliberately publishes only the current single shaped-cell
  // colour and its canvas-owned writer. Cleanup covers both unmount and panel changes, so the
  // persistent sidebar cannot write through a stale canvas callback.
  useEffect(() => {
    if (!singleSelectedShapeCell?.cell_shape_type || !panelId) {
      publishSelectedCellShape(null)
      setSelectedShapeColorWriter(null)
      return
    }
    const { id, cell_shape_type: shapeType, cell_shape_color: color } = singleSelectedShapeCell
    publishSelectedCellShape({ cellId: id, shapeType, color: color ?? '#000000' })
    setSelectedShapeColorWriter((newColor) => {
      void runPanelMutation(() => window.api.figurePanels.updateCellShape(id, shapeType, newColor))
    })
    return () => {
      publishSelectedCellShape(null)
      setSelectedShapeColorWriter(null)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- runPanelMutation is read only when the colour writer is called; adding it would re-publish the shaped-cell bridge on every mutation
  }, [panelId, singleSelectedShapeCell, publishSelectedCellShape, setSelectedShapeColorWriter])
  const mergeError = mergeHardValidationError(selectedCells, rows)
  const canMergeNow = mergeError === null
  const canSplitNow = canSplitAny(selectedCells)

  // §10.7.4's Copy — disabled for a Ctrl/Cmd-built non-contiguous multi-select, same restriction
  // as Merge cells above (contiguousRectangleOf returns null for exactly that case).
  const copyRectangle = useMemo(() => contiguousRectangleOf(selection.selectedCells, parseCellKey), [selection.selectedCells])
  const canCopyNow = copyRectangle !== null
  // §10.7.5 — `Borders ▾` needs the same contiguous-rectangle bounding box the preset algorithm
  // itself operates on (`applyBorderPreset`, below), so it's disabled under the exact same
  // condition as Copy/Merge cells: a Ctrl/Cmd-built non-contiguous selection.
  // Rev 315 BD-1 (Prompt 249): available for any selection of one or more cells; a non-rectangle selection goes through planBorderPresetForSelection
  const canBordersNow = selectedCells.length > 0

  // Returns exactly the cells captured (Cut clears the same set).
  const copySelection = (): FigureCellRow[] => {
    if (!copyRectangle) return []
    // §10.7.4 — copy whole cells: an edge that cuts through a merged cell grows the range to the
    // merge's full extent (expandRectangleToWholeCells), and every layout-visible cell inside the
    // grown range is captured (not only the originally selected ones).
    // Prompt 222 (MG-3): the clipboard is built by the shared buildCellClipboard (the repository tests copy with the very same code).
    const allCells = rows.flatMap((row) => panel.cellsByRow.get(row.id) ?? [])
    const built = buildCellClipboard(copyRectangle, rows, allCells, panel.groupsById)
    const copiedCells = built.sourceCells
    const copiedClipboard: CellClipboard = { width: built.width, height: built.height, cells: built.cells, rowHeightOverrides: built.rowHeightOverrides }
    setCellClipboard(copiedClipboard)
    // §10.6 — records which of the two copy actions happened most recently, so Paste can tell
    // this apart from a possibly-still-populated (but now stale) panelShapeClipboard.
    setLastCopyKind('cell')
    // §3.7 — the Clipboard window remembers this copy (same payload as the single slot above).
    recordCellRangeCopy(copiedClipboard, panelName && panelName.trim() ? panelName.trim() : 'Figure')
    return copiedCells
  }

  // §10.6 — Ctrl/Cmd+C with a shape selected. Does NOT touch cellClipboard.
  const copySelectedShapeToClipboard = (): void => {
    if (!selectedShape) return
    const copiedShape: ShapeClipboardData = {
      shapeType: selectedShape.shape_type,
      width: selectedShape.width,
      height: selectedShape.height,
      rotationDeg: selectedShape.rotation_deg,
      styleJson: selectedShape.style_json,
      lastX: selectedShape.x,
      lastY: selectedShape.y,
      textValue: selectedShape.text_value
    }
    setPanelShapeClipboard(copiedShape)
    setLastCopyKind('shape')
    // §3.7 — the Clipboard window remembers this copy (same payload as the single slot above).
    recordShapeCopy({ shapeType: copiedShape.shapeType }, panelName && panelName.trim() ? panelName.trim() : 'Figure', copiedShape)
  }

  // §10.6 — paste a copied shape: same width/height/rotationDeg/styleJson, position offset by a
  // fixed (20px, 20px) from the copied shape's own last-known position (see panelShapeClipboard's
  // own comment for the judgment call this offset basis resolves). Becomes the new
  // selectedShapeId immediately, same as a freshly drawn shape; clears any cell selection, same
  // mutual-exclusivity convention every other shape-selecting action in this file already follows.
  // §3.7 — `clip` defaults to the active single-slot clipboard (the keyboard path); a Clipboard-window card passes its own payload
  // so the SAME code runs for it.
  const pastePanelShapeClipboard = (clip: ShapeClipboardData | null = panelShapeClipboard): void => {
    if (!clip || !panelId) return
    const geometry = {
      x: clip.lastX + 20,
      y: clip.lastY + 20,
      width: clip.width,
      height: clip.height,
      rotationDeg: clip.rotationDeg
    }
    void runPanelMutation(() =>
      window.api.figurePanels.insertPanelShape(panelId, clip.shapeType, geometry, clip.styleJson, clip.textValue)
    ).then((result) => {
      selection.clearSelection()
      setSelectedShapeId(result.id)
    })
  }

  // §10.7.4's Paste — anchor is the single selected cell, or the top-left of the current
  // selection's bounding rectangle for a multi-cell selection (the target selection's own size is
  // otherwise ignored — the clipboard always pastes at its own original size, [design decision]).
  const pasteClipboard = (clip: CellClipboard | null = cellClipboard): void => {
    if (!clip || selectedCells.length === 0 || !panelId) return
    // Prompt 267 (MO-1): one copied cell onto several selected cells goes into every one of them (one undo step), as in a spreadsheet.
    // A copied block onto Ctrl-picked cells that are not one block is refused with the reason (it pasted at their top-left before).
    const oneCopiedCell = clip.width === 1 && clip.height === 1 && clip.cells.length === 1
    if (oneCopiedCell && selectedCells.length > 1) {
      const ids = selectedCells.map((c) => c.id)
      markChangeToShow() // MOT-6 (Prompt 280): the pasted cells flash
      void runPanelMutation(() => window.api.figurePanels.pasteIntoCells(panelId, ids, clip)).then((result) => {
        if (!result.ok && result.error) showToast(result.error, 'error')
      })
      return
    }
    if (!oneCopiedCell && selectedCells.length > 1 && copyRectangle === null) {
      showToast(PASTE_APART_REFUSAL, 'error')
      return
    }
    let anchorRow: number
    let anchorColumn: number
    if (selectedCells.length === 1) {
      anchorRow = rowIndexOf(selectedCells[0])
      anchorColumn = selectedCells[0].column_start
    } else {
      const rowIndices = selectedCells.map((c) => rowIndexOf(c))
      anchorRow = Math.min(...rowIndices)
      anchorColumn = Math.min(...selectedCells.map((c) => c.column_start))
    }
    markChangeToShow()
    void runPanelMutation(() => window.api.figurePanels.pasteRange(panelId, anchorRow, anchorColumn, clip)).then((result) =>
      offerMergeSplit(result, 'paste', () => window.api.figurePanels.pasteRange(panelId, anchorRow, anchorColumn, clip, { splitBlockingMerges: true }))
    )
  }

  // §3.7 — the Clipboard window. A card for a cell range / shape makes that payload the ACTIVE clipboard (so Ctrl/Cmd+V repeats it
  // afterwards, exactly as after a copy) and then runs the very same paste function the keyboard uses. The pasters are registered
  // once; they call the latest closures through a ref (assigned in the effect below, so it never lags a render).
  const clipboardActionsRef = useRef<{ pasteRange: (clip: CellClipboard) => void; pasteShape: (clip: ShapeClipboardData) => void } | null>(null)
  useEffect(() => {
    clipboardActionsRef.current = {
      pasteRange: (clip) => {
        setCellClipboard(clip)
        setLastCopyKind('cell')
        pasteClipboard(clip)
      },
      pasteShape: (clip) => {
        setPanelShapeClipboard(clip)
        setLastCopyKind('shape')
        pastePanelShapeClipboard(clip)
      }
    }
  })
  useEffect(() => {
    registerClipboardPaster('cellRange', (entry) => clipboardActionsRef.current?.pasteRange(entry.data as CellClipboard))
    registerClipboardPaster('shape', (entry) => clipboardActionsRef.current?.pasteShape(entry.data as ShapeClipboardData))
    return () => {
      registerClipboardPaster('cellRange', null)
      registerClipboardPaster('shape', null)
      publishClipboardContext({ figureOpen: false, hasSelectedCell: false, editing: false })
    }
  }, [])
  // What the cards need to know to be dimmed or live: a figure is open, a cell is selected (the anchor), nothing is being text-edited.
  useEffect(() => {
    publishClipboardContext({ figureOpen: panelId !== null, hasSelectedCell: selectedCells.length > 0, editing: editingCellId !== null || isEditingShapeText })
  }, [panelId, selectedCells.length, editingCellId, isEditingShapeText])

  // FN-3 / FN-4 (Prompt 188) - one render for both Save entries: the figure laid out and drawn exactly as the old Export did (SVG, or the PNG that a TIFF is made from in main).
  const renderFigureForSave = async (format: FigureSaveFormat): Promise<{ data: ArrayBuffer | string; layout: ReturnType<typeof emptyLayoutRecord>; failedCropCells: number; sourceChangedSinceLock: boolean; background: 'transparent' | 'white' } | null> => {
    if (!contents) return null
    const layout = emptyLayoutRecord()
    if (format === 'svg' || format === 'pdf') { // PDF-2 (Prompt 269): the PDF is printed from the SVG export (main reads the page size and background from Settings > Export)
      const result = await exportPanelToSvg(contents.panel, rows, panel.cellsByRow, panel.groupsById, contents.shapes, layout)
      return { data: result.svg, layout, failedCropCells: result.failedCropCells, sourceChangedSinceLock: result.sourceChangedSinceLock, background: 'transparent' }
    }
    const background = format === 'png' ? await readFigureBackground() : 'white' // BG-2 (Prompt 268): the PNG follows Settings > Export `Figure background`; the PNG a TIFF is made from stays white
    const result = await exportPanelToPng(contents.panel, rows, panel.cellsByRow, panel.groupsById, contents.shapes, layout, { background })
    return { data: await result.blob.arrayBuffer(), layout, failedCropCells: result.failedCropCells, sourceChangedSinceLock: result.sourceChangedSinceLock, background }
  }
  // Prompt 307 (FP-1): `inLibrary` = `Save to library`: the toast says `Saved to the library` and where (library-relative); every result toast stays 8 s (longer under the pointer)
  const afterSave = (rendered: { failedCropCells: number; sourceChangedSinceLock: boolean }, where: string, outcome: PassportOutcomeDto, actions: ToastAction[], inLibrary = false): void => {
    showExported() // AS-6 (Prompt 338): the file is written
    noteTutorialFigureSaved() // TU-7: the save step counts a finished save (both Save paths end here)
    if (rendered.sourceChangedSinceLock && lockSourceChangedNoticePanelRef.current !== panelId) {
      lockSourceChangedNoticePanelRef.current = panelId
      showToast('Source image changed since this figure was locked.', 'error')
    }
    const n = rendered.failedCropCells
    if (n > 0) {
      const saved = inLibrary ? savedToLibraryMessage(where, outcome) : `Saved to ${where}${passportSuffix(outcome)}`
      showToast(`${saved} — ${n} crop cell${n === 1 ? '' : 's'} couldn't be rendered (unsupported source format) and ${n === 1 ? 'was' : 'were'} left blank`, 'error', { actions, ms: FINISH_TOAST_MS })
    } else {
      showToast(inLibrary ? savedToLibraryMessage(where, outcome) : `Saved to ${where}${passportSuffix(outcome)}`, 'info', { actions, ms: FINISH_TOAST_MS })
    }
    if (isExploring()) showToast(EXPORTED_WITH_AUTHOR_DISPLAY) // Prompt 167 (RP-11): explored values never reach a file
    reportPassportProblems(outcome)
  }

  // PDF-1 (Prompt 269): one page, this figure; the font notes of PDF-4 follow the save toast
  const figureTitle = (): string => (panelName && panelName.trim().length > 0 ? panelName.trim() : 'figure')
  const pdfPage = (rendered: NonNullable<Awaited<ReturnType<typeof renderFigureForSave>>>): FigurePdfRequest['pages'][number] => ({
    panelId: contents!.panel.id,
    svg: String(rendered.data),
    layout: rendered.layout,
    failedCropCells: rendered.failedCropCells,
    sourceChangedSinceLock: rendered.sourceChangedSinceLock
  })
  const afterPdfSave = (rendered: { failedCropCells: number; sourceChangedSinceLock: boolean }, where: string, saved: FigurePdfResultDto, actions: ToastAction[], inLibrary = false): void => {
    afterSave(rendered, where, saved.outcomes[0] ?? { state: 'off' }, actions, inLibrary)
    for (const note of saved.fontNotes) showToast(note)
  }

  // §10.9 - Save. Deliberately does NOT go through runPanelMutation/mutateMany: it reads the panel's current in-memory state and never writes to figure_panels / figure_rows / figure_cells
  // (§10.0's state-graph note, "read-only, stays EDITING"). No history/undo entry. FA-1 (Prompt 175): 'tiff' renders the PNG as 'png' does; main re-encodes it (LZW, RGB on white, 300 dpi).
  // `Save to another folder` (FN-4): the save dialog, which opens in the folder of the last one.
  const handleSaveElsewhere = async (formatOverride?: FigureSaveFormat): Promise<void> => {
    clearExported() // also reached from the toast's `Save a copy elsewhere`
    const format = formatOverride ?? saveFormat
    setExportMenuOpen(false)
    if (!contents || isExporting) return
    const extension = format === 'tiff' ? 'tif' : format
    const defaultFileName = `${panelName && panelName.trim().length > 0 ? panelName.trim() : 'figure'}.${extension}`
    const chosenPath = await window.api.export.showSaveDialog(defaultFileName, format.toUpperCase(), extension)
    if (!chosenPath) return // cancelled
    setIsExporting(true)
    const working = await showWorkingToast(SAVING_TEXT) // Prompt 307 (FP-2): the answer first, the drawing after
    try {
      const rendered = await renderFigureForSave(format)
      if (!rendered) return
      const jobId = crypto.randomUUID()
      if (format === 'pdf') {
        const saved = await withPassportProgress(jobId, () => window.api.passport.writeFigurePdf({ jobId, title: figureTitle(), target: 'file', filePath: chosenPath, pages: [pdfPage(rendered)] }), undefined, working)
        afterPdfSave(rendered, chosenPath, saved, exportToastActions(chosenPath, saved.outcomes[0] ?? { state: 'off' }, window.api.passport))
        return
      }
      const outcome = await withPassportProgress(jobId, () =>
        window.api.passport.writeFigureFile({ jobId, panelId: contents.panel.id, filePath: chosenPath, format, data: rendered.data, layout: rendered.layout, failedCropCells: rendered.failedCropCells, sourceChangedSinceLock: rendered.sourceChangedSinceLock, background: rendered.background }),
        undefined,
        working
      )
      // UI-31 (Prompt 173) / FP-1 (Prompt 307): `Show figure` and, when a passport was written, `Show passport`
      afterSave(rendered, chosenPath, outcome, exportToastActions(chosenPath, outcome, window.api.passport))
    } catch (err) {
      showToast(userErrorText(err) ?? 'Could not save the figure.', 'error')
    } finally {
      working.dismiss()
      setIsExporting(false)
    }
  }

  // FN-3 (Prompt 188) - `Save to library`: no dialog; main writes <library>/Exports/<name>/<name>.<ext> with the same writer as above (IR-8: its passport goes into <library>/passports/).
  const handleSaveToLibrary = async (): Promise<void> => {
    const format = saveFormat
    setExportMenuOpen(false)
    exportMenuPinnedRef.current = false
    if (!contents || isExporting) return
    setIsExporting(true)
    // Prompt 307 (FP-2): the working toast is drawn at the click, before the figure is drawn for the file (that took about 600 ms before anything answered)
    const working = await showWorkingToast(SAVING_TO_LIBRARY_TEXT)
    const panelIdNow = contents.panel.id
    try {
      const rendered = await renderFigureForSave(format)
      if (!rendered) return
      const jobId = crypto.randomUUID()
      if (format === 'pdf') {
        const pdf = await withPassportProgress(jobId, () => window.api.passport.writeFigurePdf({ jobId, title: figureTitle(), target: 'library', figureName: panelName ?? 'figure', pages: [pdfPage(rendered)] }), undefined, working)
        const outcome = pdf.outcomes[0] ?? { state: 'off' as const }
        afterPdfSave(rendered, pdf.shortPath ?? pdf.filePath, pdf, saveToastActions(pdf.filePath, outcome, window.api.passport, () => void handleSaveElsewhere(format)), true)
        whenIdle(() => writeFigureFolderAfterSave(panelIdNow)) // FF-1 (Prompt 272); FP-2: once the toast and the next step are drawn
        return
      }
      const saved = await withPassportProgress(
        jobId,
        () =>
          window.api.passport.writeFigureInLibrary({ jobId, panelId: contents.panel.id, figureName: panelName ?? 'figure', format, data: rendered.data, layout: rendered.layout, failedCropCells: rendered.failedCropCells, sourceChangedSinceLock: rendered.sourceChangedSinceLock, background: rendered.background }),
        undefined,
        working
      )
      afterSave(rendered, saved.shortPath, saved.outcome, saveToastActions(saved.filePath, saved.outcome, window.api.passport, () => void handleSaveElsewhere(format)), true)
      whenIdle(() => writeFigureFolderAfterSave(panelIdNow)) // FF-1 (Prompt 272): the library's Figures folder gets this figure's PDF and PNG too; FP-2: when the window is idle
    } catch (err) {
      showToast(userErrorText(err) ?? 'Could not save the figure.', 'error')
    } finally {
      working.dismiss()
      setIsExporting(false)
    }
  }

  // FN-1: `Create review package` is the existing Gallery flow (galleryReviewPackage.ts), unchanged, for the open figure.
  const handleCreatePackage = (): void => {
    setExportMenuOpen(false)
    exportMenuPinnedRef.current = false
    if (!panelId) return
    void createReviewPackage([{ id: panelId, title: panelName && panelName.trim() ? panelName.trim() : 'figure' }], 'Review package', null, setPackageDone)
  }

  // IR-8 (Prompt 239) - `Get Figure Passport` (was `Save Figure Passport only`): the FULL passport (with `source/` copies) of the figure as it is now, no image file, in a chosen folder. The figure is laid out once (SVG render, discarded)
  // so the passport knows where each crop sits and its cell width (the crop's thickness in source pixels).
  const handleSavePassport = async (): Promise<void> => {
    setExportMenuOpen(false)
    if (!contents || isExporting) return
    setIsExporting(true)
    try {
      const layout = emptyLayoutRecord()
      const result = await exportPanelToSvg(contents.panel, rows, panel.cellsByRow, panel.groupsById, contents.shapes, layout)
      const jobId = crypto.randomUUID()
      const outcome = await withPassportProgress(jobId, () =>
        window.api.passport.exportPassportOnly({ jobId, panelId: contents.panel.id, layout, failedCropCells: result.failedCropCells, sourceChangedSinceLock: result.sourceChangedSinceLock })
      )
      if (outcome === null) return // cancelled
      if (outcome.state === 'written') showToast(`Full Figure Passport written: “${outcome.folderName}” (${formatBytes(outcome.sizeBytes)}, with the source files)`)
      else if (outcome.state === 'failed') showToast(`Figure Passport not written: ${outcome.reason}`, 'error')
      if (outcome.state === 'written' && outcome.warnings.length > 0) showToast(`Figure Passport: ${outcome.warnings.join('; ')}`, 'error')
    } catch (err) {
      showToast(userErrorText(err) ?? 'Could not save the Figure Passport.', 'error')
    } finally {
      setIsExporting(false)
    }
  }

  // OB-D1 / OB-D2 (Prompt 300): what the Open Blot writers get from the renderer: the same exporters as Save, a 3x WHITE PNG with its layout (panel.png is cut from it)
  // and the SVG (figure/figure.svg)
  const renderForOpenBlot = async (jobId: string): Promise<OpenBlotRenderPayload | null> => {
    if (!contents) return null
    const pngLayout = emptyLayoutRecord()
    const png = await exportPanelToPng(contents.panel, rows, panel.cellsByRow, panel.groupsById, contents.shapes, pngLayout, { background: 'white' })
    const svg = await exportPanelToSvg(contents.panel, rows, panel.cellsByRow, panel.groupsById, contents.shapes, emptyLayoutRecord())
    return { jobId, panelId: contents.panel.id, png: await png.blob.arrayBuffer(), pngLayout, svg: svg.svg, failedCropCells: png.failedCropCells, sourceChangedSinceLock: png.sourceChangedSinceLock || svg.sourceChangedSinceLock }
  }
  const openBlotDoneToast = (what: string, outcome: { filePath: string; fileName: string; sizeBytes: number; signed: boolean; warnings: string[] }): void => {
    showExported()
    showToast(`${what} written: “${outcome.fileName}” (${formatBytes(outcome.sizeBytes)}${outcome.signed ? ', signed' : ''})`, 'info', { actions: [{ label: 'Show in folder', onClick: () => void window.api.openblot.showFile(outcome.filePath) }] })
    if (outcome.warnings.length > 0) showToast(`${what}: ${outcome.warnings.join('; ')}`, 'error')
  }

  // `Export Open Blot package`: the dialog first (main fills it)
  const handleExportOpenBlot = async (): Promise<void> => {
    setExportMenuOpen(false)
    exportMenuPinnedRef.current = false
    if (!contents || isExporting) return
    try {
      setDeposit({ panelId: contents.panel.id, defaults: await window.api.openblot.depositDefaults(contents.panel.id), busy: false, error: null })
    } catch (err) {
      showToast(userErrorText(err) ?? 'Could not open the export dialog.', 'error')
    }
  }
  const runDepositExport = async (form: DepositForm, sign: boolean): Promise<void> => {
    if (!deposit || !contents || isExporting) return
    const filePath = await window.api.openblot.pickPackagePath(deposit.defaults.fileName)
    if (!filePath) return // the dialog stays open
    setDeposit((d) => (d ? { ...d, busy: true, error: null } : d))
    setIsExporting(true)
    try {
      const jobId = crypto.randomUUID()
      const outcome = await withPassportProgress(
        jobId,
        async () => {
          const rendered = await renderForOpenBlot(jobId)
          if (!rendered) return { ok: false as const, reason: 'The figure is not open' }
          return window.api.openblot.writePackage({ ...rendered, filePath, form, sign })
        },
        WRITING_PACKAGE_TEXT
      )
      if (outcome.ok) {
        setDeposit(null)
        openBlotDoneToast('Open Blot package', outcome)
      } else setDeposit((d) => (d ? { ...d, busy: false, error: outcome.reason } : d))
    } catch (err) {
      setDeposit((d) => (d ? { ...d, busy: false, error: userErrorText(err) ?? 'Could not write the package.' } : d))
    } finally {
      setIsExporting(false)
    }
  }

  // `Export interactive figure (HTML)`: a save dialog, then the one file
  const handleExportInteractive = async (): Promise<void> => {
    setExportMenuOpen(false)
    exportMenuPinnedRef.current = false
    if (!contents || isExporting) return
    const name = panelName && panelName.trim() ? panelName.trim() : 'figure'
    const filePath = await window.api.openblot.pickInteractivePath(`${name.replace(/[\\/:*?"<>|]/g, '_')} - interactive.html`)
    if (!filePath) return
    setIsExporting(true)
    try {
      const jobId = crypto.randomUUID()
      const outcome = await withPassportProgress(
        jobId,
        async () => {
          const rendered = await renderForOpenBlot(jobId)
          if (!rendered) return { ok: false as const, reason: 'The figure is not open' }
          return window.api.openblot.writeInteractive({ ...rendered, filePath })
        },
        WRITING_PACKAGE_TEXT
      )
      if (outcome.ok) openBlotDoneToast('Interactive figure', outcome)
      else showToast(`Interactive figure not written: ${outcome.reason}`, 'error')
    } catch (err) {
      showToast(userErrorText(err) ?? 'Could not write the interactive figure.', 'error')
    } finally {
      setIsExporting(false)
    }
  }

  // Prompt 161 (FP-6) - `Copy legend text`: the legend + methods text of the figure as it is now, onto the clipboard (no file).
  const handleCopyLegendText = async (): Promise<void> => {
    setExportMenuOpen(false)
    if (!contents) return
    try {
      await window.api.passport.copyLegendText(contents.panel.id, null)
      showToast('Copied the legend text')
    } catch (err) {
      showToast(userErrorText(err) ?? 'Could not copy.', 'error')
    }
  }

  // one entry of the Finish menu (also the label part's default action)
  const runFinishEntry = (id: FinishEntryId): void => {
    clearExported() // the word belongs to the export before this one
    switch (id) {
      case 'copyImage':
        void handleCopyAs(copyFormatFor(viewOnly ? 'png' : saveFormat)) // IR-17: Copy follows the remembered file type (a package has no chips: PNG)
        return
      case 'saveLibrary':
        void handleSaveToLibrary()
        return
      case 'saveElsewhere':
        void handleSaveElsewhere()
        return
      case 'createPackage':
        handleCreatePackage()
        return
      case 'share':
        // SH-1 (Prompt 273): the open figure, through the one share dialog (ShareHost)
        setExportMenuOpen(false)
        exportMenuPinnedRef.current = false
        if (panelId) requestShare({ kind: 'figures', figureIds: [panelId], name: panelName && panelName.trim() ? panelName.trim() : 'figure' })
        return
      case 'savePassport':
        void handleSavePassport()
        return
      case 'exportOpenBlot':
        void handleExportOpenBlot()
        return
      case 'exportInteractive':
        void handleExportInteractive()
        return
      case 'copyLegend':
        void handleCopyLegendText()
        return
      case 'redrawCompare':
        // Prompt 236 (IR-2): the whole package, not only this figure; the window is the app's (RedrawCompareHost)
        setExportMenuOpen(false)
        exportMenuPinnedRef.current = false
        void startRedrawCompare()
        return
      default:
        id satisfies never
    }
  }

  // §10.9.1 — the Copy entries of `Finish ▾`. Reuses exportPanelToSvg/exportPanelToPng VERBATIM, same as handleExport
  // above — no parallel render path. Same read-only/no-undo-entry reasoning as handleExport; the
  // only difference is the last step (clipboard write instead of showSaveDialog+write*File), and
  // there's no save dialog to cancel out of, so this always runs through to completion once clicked.
  const handleCopyAs = async (format: 'svg' | 'png'): Promise<void> => {
    setExportMenuOpen(false)
    exportMenuPinnedRef.current = false
    if (!contents || isCopyingToClipboard) return
    setIsCopyingToClipboard(true)
    const working = await showWorkingToast(COPYING_TEXT) // Prompt 307 (FP-2): the answer first, the drawing after
    try {
      let failedCropCells = 0
      let sourceChangedSinceLock = false
      const layout = emptyLayoutRecord() // IR-8 (Prompt 239): what the passport's library copy needs to know about where each crop was drawn
      let copied: ArrayBuffer | string
      const background = await readFigureBackground() // BG-2 (Prompt 268)
      if (format === 'svg') {
        // Corrected 2026-08-25: Copy as SVG must paste visually like Copy as PNG, not as plain
        // text alone — so this renders BOTH exportPanelToSvg and exportPanelToPng for the same
        // panel state (two renders, one user action) and sends both to copySvgToClipboard, which
        // does one combined clipboard.write({ image, html, text }) in main. failedCropCells from
        // the two renders always agrees (same panel state, same cells) — either is fine to surface.
        const svgResult = await exportPanelToSvg(contents.panel, rows, panel.cellsByRow, panel.groupsById, contents.shapes, layout)
        const pngResult = await exportPanelToPng(contents.panel, rows, panel.cellsByRow, panel.groupsById, contents.shapes, undefined, { background })
        const pngBuffer = await pngResult.blob.arrayBuffer()
        await window.api.export.copySvgToClipboard(svgResult.svg, pngBuffer, background === 'transparent')
        failedCropCells = svgResult.failedCropCells
        sourceChangedSinceLock = svgResult.sourceChangedSinceLock || pngResult.sourceChangedSinceLock
        copied = svgResult.svg
      } else {
        const result = await exportPanelToPng(contents.panel, rows, panel.cellsByRow, panel.groupsById, contents.shapes, layout, { background })
        const buffer = await result.blob.arrayBuffer()
        await window.api.export.copyImageToClipboard(buffer, background === 'transparent')
        failedCropCells = result.failedCropCells
        sourceChangedSinceLock = result.sourceChangedSinceLock
        copied = buffer
      }
      if (sourceChangedSinceLock && lockSourceChangedNoticePanelRef.current !== panelId) {
        lockSourceChangedNoticePanelRef.current = panelId
        showToast('Source image changed since this figure was locked.', 'error')
      }
      // Same §10.9 "retroactively documented" failedCropCells summary toast handleExport already
      // shows — a partially-degraded clipboard copy must never look indistinguishable from a
      // complete one. The clipboard write itself still completes either way.
      if (failedCropCells > 0) {
        showToast(`Copied to clipboard — ${failedCropCells} crop cell${failedCropCells === 1 ? '' : 's'} couldn't be rendered (unsupported source format) and ${failedCropCells === 1 ? 'was' : 'were'} left blank`, 'error')
      } else {
        showToast(`Copied ${format.toUpperCase()} to clipboard`)
      }
      // IR-8 (Prompt 239): the passport of every export goes into the library, a Copy's too - after the clipboard holds the picture, never holding it up. A failure
      // is the usual passport toast (and main's log); nothing is written in an open review package.
      const jobId = crypto.randomUUID()
      void window.api.passport
        .writeForCopy({ jobId, panelId: contents.panel.id, format, data: copied, layout, failedCropCells, sourceChangedSinceLock, background })
        .then((outcome) => reportPassportProblems(outcome, 'Copied'))
        .catch((error: unknown) => reportPassportProblems({ state: 'failed', reason: userErrorText(error) ?? String(error) }, 'Copied'))
    } catch (err) {
      showToast(userErrorText(err) ?? 'Could not copy.', 'error')
    } finally {
      working.dismiss()
      setIsCopyingToClipboard(false)
    }
  }

  const toggleLock = (): void => {
    if (!panelId) return
    void runMutation(() => isLocked ? window.api.figurePanels.unlock(panelId) : window.api.figurePanels.lock(panelId)).then((result) => {
      if (!result.ok && result.error) showToast(userErrorText(result.error) ?? result.error, 'error')
      notifyDataChanged('figure_panels')
      notifyDataChanged('figure_rows')
      notifyDataChanged('figure_cells')
      notifyDataChanged('panel_shapes')
    }).catch((error) => showFailure(isLocked ? 'unlock the figure' : 'lock the figure', error))
  }

  // §10.5 — alignment handles only make sense on one cell at a time, so they're gated on "this
  // crop cell is the SOLE current selection" — the more conservative of the two readings the
  // prompt offered (vs. "visible on hover of any crop cell"), matching this app's existing
  // convention of per-cell affordances (resize handles, lock icon, §8.3.2/§8.3.5) only showing for
  // a focused/selected target, not on hover.
  const singleSelectedCropCell = selectedCells.length === 1 && selectedCells[0].content_type === 'crop' ? selectedCells[0] : null
  const rowIndexOf = (cell: FigureCellRow): number => rows.findIndex((r) => r.id === cell.row_id)

  // §10.7.1 (rev 236) - Excel-style keyboard navigation. The grid as pure blocks (a merged group is ONE block), rebuilt when the figure changes.
  const navGrid = useMemo<NavGrid>(() => {
    const rowIndex = new Map(rows.map((r, i) => [r.id, i]))
    const blocks: NavBlock[] = []
    for (const row of rows) {
      for (const cell of panel.cellsByRow.get(row.id) ?? []) {
        if (!isLayoutVisible(cell, panel.groupsById)) continue
        blocks.push({
          id: cell.id,
          row: rowIndex.get(row.id) ?? 0,
          column: cell.column_start,
          rowSpan: cell.row_span,
          columnSpan: cell.column_span,
          occupied: cell.content_type !== 'empty' || cell.cell_shape_type !== null
        })
      }
    }
    return { rowCount: rows.length, columnCount, blocks }
  }, [rows, panel.cellsByRow, panel.groupsById, columnCount])

  // §10.7.1's editing-eligibility gate: exactly one cell selected, and it isn't blocked (not a
  // crop cell, not a right-side MW-display cell, isEditBlockedCell's own comment). Drives the
  // entry bar's disabled state and gates printable-keydown/Enter/F2/double-click edit entry.
  const singleSelectedEditableCell = !isLocked && selectedCells.length === 1 && !isEditBlockedCell(selectedCells[0]) ? selectedCells[0] : null

  // §10.7.1 (rev 149) — the docked entry bar follows the currently selected editable cell even
  // while it is idle. Its base size is intentionally fixed, but the remaining cell typography and
  // saved script ranges stay mirrored so entering the bar never makes its text jump or lose the
  // sub/superscript preview.
  const entryBarCell = editingCellId === null ? singleSelectedEditableCell : selectedCells.find((cell) => cell.id === editingCellId) ?? singleSelectedEditableCell
  const entryBarCellStyle = entryBarCell ? parseCellStyle(entryBarCell.style_json) : null
  const entryBarText = editingCellId === null ? (singleSelectedEditableCell?.text_value ?? '') : editingText
  const entryBarScriptRanges = editingCellId === null ? (entryBarCellStyle?.verticalScriptRanges ?? []) : editingScriptRanges
  const entryBarWholeTextScript = entryBarCellStyle?.verticalScript ?? 'none'
  // Prompt 288 (C-2, DEFAULT): a plain single-line field: it never wraps (a long text scrolls sideways to the caret); a line break starts a new line, which P292 scrolls into view
  const entryBarWrap: 'off' | 'soft' = 'off'
  const entryBarTextStyle: CSSProperties | null = entryBarCellStyle
    ? {
        fontSize: ENTRY_BAR_FONT_SIZE,
        fontFamily: entryBarCellStyle.fontFamily,
        fontWeight: entryBarCellStyle.fontWeight,
        fontStyle: entryBarCellStyle.fontStyle,
        textDecoration: entryBarCellStyle.textDecoration,
        color: entryBarCellStyle.color,
        textAlign: 'left',
        lineHeight: `${ENTRY_BAR_LINE_HEIGHT}px`
      }
    : null

  // §10.7.6 — the fill handle's own visibility gate: exactly one cell selected, and it isn't mid-
  // edit. **Deliberately NOT `isEditBlockedCell`** despite spec.md's own text citing "the same
  // isEditBlockedCell gate already used for other single-cell affordances, §10.5" — checked
  // directly against both the actual code and this feature's own verification steps: §10.5's
  // alignment handles gate on content_type==='crop' (singleSelectedCropCell above), not
  // isEditBlockedCell, and isEditBlockedCell(cell) is TRUE for a crop cell — using it here would
  // wrongly hide the fill handle on exactly the crop-cell case this feature's own spec text and
  // manual-verification steps explicitly require it to work on (dragging a crop cell's border/
  // style onto neighbors). "Isn't mid-edit" is `editingCellId !== cell.id` instead — the actual
  // concept spec's prose describes, independent of isEditBlockedCell. Flagged back as a spec.md
  // cross-reference inconsistency, not silently followed.
  //
  // [extension, spec.md §10.7.6] Widened from "exactly one cell selected" to "the selection
  // resolves to a contiguous LINE" (one row of any width, or one column of any height — a 1x1
  // selection is trivially still a line, so this is a strict superset of the original gate, never
  // a parallel condition). Reuses `copyRectangle` (Copy/Borders' own contiguous-rectangle check,
  // above) rather than recomputing it — a genuine 2D rectangle (2+ rows AND 2+ columns) still
  // yields no handle. `orientation` uses the SAME 'row'/'column' meaning `axis` already has
  // elsewhere in this file ('column' = varies by column/horizontal, 'row' = varies by row/
  // vertical) — NOT the line's own visual direction — so `perpendicular = axis !== orientation`
  // is a direct, symmetric comparison at commit time. For a true 1x1 selection `orientation`'s
  // value is arbitrary (defaults to 'column' here, r0===r1 always being true) but harmless: N=1
  // never reaches server-side logic that depends on it (detectTrend always returns null below 2
  // source cells, and the destination math reduces to the same result on either branch — see
  // fillRange's own header comment).
  const fillLineSelection = useMemo((): { cells: FigureCellRow[]; orientation: 'row' | 'column' } | null => {
    if (!copyRectangle) return null
    const { r0, r1, c0, c1 } = copyRectangle
    if (r0 !== r1 && c0 !== c1) return null
    // Prompt 222 (MG-1): the selected slot can hold no drawn cell (a grid slot an old merge / split bug left empty). The draw pass then read
    // `cells[cells.length - 1]` of an EMPTY list and the whole window went blank on the click. No cell = no fill handle.
    if (selectedCells.length === 0) return null
    const orientation: 'row' | 'column' = r0 === r1 ? 'column' : 'row'
    const sortedCells = [...selectedCells].sort((a, b) =>
      orientation === 'column' ? a.column_start - b.column_start : rowIndexOf(a) - rowIndexOf(b)
    )
    if (sortedCells.some((c) => c.id === editingCellId)) return null
    return { cells: sortedCells, orientation }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- rowIndexOf only reads rows, which is already a dependency
  }, [copyRectangle, selectedCells, editingCellId, rows])

  // Cosmetic invite state: an empty, editable cell is selected but nothing has been typed into it
  // yet (editingCellId === null — the entry bar is showing a live edit session's own text once
  // that starts, not this hint). Distinct from the entry bar's :focus state (blue) — this is an
  // amber "you can type here" affordance shown even before the user's focused anything.
  const entryBarShowsEmptyHint = editingCellId === null && singleSelectedEditableCell !== null && singleSelectedEditableCell.content_type === 'empty'

  // Prompt 292 (N-1): a multi-line text scrolls vertically in the 32 px bar, one whole line at a time (no scrollbar, `overflow: hidden` as P288). The wheel
  // moves one line per notch and passes on at the first / last line; caret movement, typing, Enter and paste bring the caret's line into view; any other
  // scroll (the browser's own caret-into-view) snaps to a whole line. The styled text layer is moved in the same call, so it never lags a frame behind.
  // A callback ref, not an effect: the textarea can be mounted anew (the figure's tree changes), and the listeners must follow the element.
  const entryBarScrollCleanupRef = useRef<(() => void) | null>(null)
  const setEntryBarTextarea = useCallback((t: HTMLTextAreaElement | null): void => {
    entryBarTextareaRef.current = t
    entryBarScrollCleanupRef.current?.()
    entryBarScrollCleanupRef.current = null
    if (!t) return
    const lineHeight = ENTRY_BAR_LINE_HEIGHT
    const syncPreview = (): void => {
      const preview = t.parentElement?.querySelector<HTMLElement>('.bs-figure-grid-script-preview--entrybar')
      if (!preview) return
      preview.scrollTop = t.scrollTop
      preview.scrollLeft = t.scrollLeft
    }
    const lastLine = (): number => Math.max(0, Math.round((t.scrollHeight - t.clientHeight) / lineHeight))
    const showLine = (line: number): void => {
      const top = Math.max(0, Math.min(lastLine(), line)) * lineHeight
      if (Math.abs(t.scrollTop - top) > 0.5) t.scrollTop = top
      syncPreview()
    }
    const caretLine = (): number => {
      const caret = t.selectionDirection === 'backward' ? t.selectionStart : t.selectionEnd
      let line = 0
      for (let i = 0; i < caret; i++) if (t.value.charCodeAt(i) === 10) line++
      return line
    }
    const showCaretLine = (): void => showLine(caretLine())
    const onScroll = (): void => showLine(Math.round(t.scrollTop / lineHeight))
    const onWheel = (event: WheelEvent): void => {
      if (event.ctrlKey || event.deltaY === 0) return
      const next = Math.round(t.scrollTop / lineHeight) + Math.sign(event.deltaY)
      if (next < 0 || next > lastLine()) return
      event.preventDefault()
      event.stopPropagation()
      showLine(next)
    }
    // after the key's own caret move (requestAnimationFrame runs before the frame is painted); a lone modifier key moves no caret
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) requestAnimationFrame(showCaretLine)
    }
    t.addEventListener('wheel', onWheel, { passive: false })
    t.addEventListener('scroll', onScroll)
    t.addEventListener('input', showCaretLine)
    t.addEventListener('keydown', onKeyDown)
    t.addEventListener('mouseup', showCaretLine)
    entryBarScrollCleanupRef.current = () => {
      t.removeEventListener('wheel', onWheel)
      t.removeEventListener('scroll', onScroll)
      t.removeEventListener('input', showCaretLine)
      t.removeEventListener('keydown', onKeyDown)
      t.removeEventListener('mouseup', showCaretLine)
    }
  }, [])

  // Prompt 292 (N-1): selecting another cell shows its first line
  const entryBarCellId = singleSelectedEditableCell?.id ?? null
  useLayoutEffect(() => {
    const t = entryBarTextareaRef.current
    if (!t) return
    t.scrollTop = 0
    t.scrollLeft = 0
    const preview = t.parentElement?.querySelector<HTMLElement>('.bs-figure-grid-script-preview--entrybar')
    if (preview) {
      preview.scrollTop = 0
      preview.scrollLeft = 0
    }
  }, [entryBarCellId])

  // §10.7.2's Width — enabled only for exactly one selected cell whose column_span == 1 (a merged
  // cell or a multi-cell selection has no single well-defined column to target — split first,
  // §10.3.1). Reads the panel's own column_widths_json directly rather than trusting any cached
  // width elsewhere, since it's the one source of truth this control writes back to.
  const widthEditableCell = selectedCells.length === 1 && selectedCells[0].column_span === 1 ? selectedCells[0] : null

  // §10.7.2's Height — the single-row fast path: every currently selected cell belongs to the
  // SAME row (height is a row-level concept, §10.1).
  const heightEditableRow =
    selectedCells.length > 0 && selectedCells.every((c) => c.row_id === selectedCells[0].row_id) ? (rows.find((r) => r.id === selectedCells[0].row_id) ?? null) : null

  // Axis-strip highlight sets — every column/row index touched by the current selection.
  // **Cosmetic fix — found via a real user report:** columns used the raw clicked pixel-column
  // from `selection.selectedCells`' own keys, so selecting a crop cell that's actually a merge
  // spanning several underlying columns only ever highlighted the ONE column literally clicked —
  // the header strip gave no indication of the merge's true width. Derived from `selectedCells`
  // (the real FigureCellRow[], already resolved via cellsForSelection above) instead, expanding
  // each selected cell across its own full column_start..column_start+column_span range. Rows have
  // no equivalent span concept in this app (only columns merge), so selectedRowIndices is
  // unaffected and stays keyed off the raw selection.
  const selectedColumnIndices = useMemo(() => {
    const cols = new Set<number>()
    for (const cell of selectedCells) {
      for (let c = cell.column_start; c < cell.column_start + cell.column_span; c++) cols.add(c)
    }
    return cols
  }, [selectedCells])
  const selectedRowIndices = useMemo(() => new Set([...selection.selectedCells].map((k) => parseCellKey(k).row)), [selection.selectedCells])
  const isGenuineWholeRowSelection = (rowIndex: number): boolean =>
    columnCount > 0 &&
    selectedRowIndices.size > 0 &&
    selectedRowIndices.has(rowIndex) &&
    selection.selectedCells.size === columnCount * selectedRowIndices.size

  // §10.7.2 — a whole-column or whole-row header selection drives the Width/Height controls too.
  // Both checks use the RAW selection keys (not span-expanded selectedColumnIndices, which a
  // merged cell inflates), so `selection.selectedCells.size` cleanly reads as rows.length*N for
  // N whole columns / columnCount*N for N whole rows — the same shape isGenuineWholeRowSelection
  // already relies on.
  const selectedRawColumnIndices = useMemo(
    () => new Set([...selection.selectedCells].map((k) => parseCellKey(k).column)),
    [selection.selectedCells]
  )
  const isWholeColumnSelection =
    rows.length > 0 && selectedRawColumnIndices.size > 0 && selection.selectedCells.size === rows.length * selectedRawColumnIndices.size
  // 2026-12-17 user request — the column counterpart of isGenuineWholeRowSelection: the clicked column is one of several WHOLE selected columns
  // (contiguous or Ctrl-picked), so a header right-click keeps the selection and "Delete column" acts on all of them, exactly as rows do.
  const isGenuineWholeColumnSelection = (colIndex: number): boolean => isWholeColumnSelection && selectedRawColumnIndices.has(colIndex)
  const isWholeRowSelection =
    columnCount > 0 && selectedRowIndices.size > 0 && selection.selectedCells.size === columnCount * selectedRowIndices.size
  // Columns the Width control writes to: one explicit single cell's own column; else every
  // selected whole column; else (a whole row is selected) every column. Height is analogous.
  const widthTargetColumns: number[] | null =
    widthEditableCell !== null
      ? [widthEditableCell.column_start]
      : isWholeColumnSelection
        ? [...selectedRawColumnIndices].sort((a, b) => a - b)
        : isWholeRowSelection
          ? Array.from({ length: columnCount }, (_, i) => i)
          : selectedCells.length > 1
            ? [...selectedColumnIndices].sort((a, b) => a - b) // Prompt 267 (MO-1): a block or Ctrl-picked cells: every column they cover
            : null
  const heightTargetRowIds: string[] | null =
    heightEditableRow !== null
      ? [heightEditableRow.id]
      : isWholeRowSelection
        ? [...selectedRowIndices].sort((a, b) => a - b).map((i) => rows[i]?.id).filter((id): id is string => id !== undefined)
        : isWholeColumnSelection
          ? rows.map((r) => r.id)
          : selectedCells.length > 1
            ? [...selectedRowIndices].sort((a, b) => a - b).map((i) => rows[i]?.id).filter((id): id is string => id !== undefined) // Prompt 267: every row they cover
            : null
  // Representative value shown in each stepper — the first target's current value. For height,
  // fall back to the row's ACTUAL rendered height (not 0/"—") so the first +5 click visibly moves it.
  const widthStepperValue =
    widthTargetColumns && contents ? (JSON.parse(contents.panel.column_widths_json) as number[])[widthTargetColumns[0]] ?? null : null
  const heightStepperRow = heightTargetRowIds ? rows.find((r) => r.id === heightTargetRowIds[0]) ?? null : null
  const heightStepperRowIndex = heightStepperRow ? rows.findIndex((r) => r.id === heightStepperRow.id) : -1
  const heightStepperRenderedHeight =
    heightStepperRowIndex >= 0 && layout ? layout.rowHeights[heightStepperRowIndex] : DEFAULT_EMPTY_ROW_HEIGHT
  const heightTargetHasOverride =
    heightTargetRowIds !== null && heightTargetRowIds.some((id) => (rows.find((r) => r.id === id)?.height_override ?? null) !== null)
  // Spec Rev 338 FE-3 (Prompt 308): a selection over two or more NEIGHBOURING rows (columns) scopes Row spacing (Column spacing) to the gaps strictly between
  // them (DEFAULT); one row, rows with a hole between them, or every row of the figure = the whole figure as before (DEFAULTED: every row is the whole figure).
  const contiguousRange = (indices: Iterable<number>, total: number): { first: number; last: number } | null => {
    const sorted = [...new Set(indices)].sort((a, b) => a - b)
    if (sorted.length < 2 || sorted.length >= total) return null
    for (let i = 1; i < sorted.length; i++) if (sorted[i] !== sorted[i - 1] + 1) return null
    return { first: sorted[0], last: sorted[sorted.length - 1] }
  }
  const rowSpacingRange = contiguousRange(selectedRowIndices, rows.length)
  const columnSpacingRange = contiguousRange(selectedRawColumnIndices, columnCount)
  // the rows whose spacing_override is the gap after them (every selected row but the last)
  const rowSpacingRangeRowIds = rowSpacingRange ? rows.slice(rowSpacingRange.first, rowSpacingRange.last).map((r) => r.id) : null
  const columnSpacingRangeGaps = columnSpacingRange ? Array.from({ length: columnSpacingRange.last - columnSpacingRange.first }, (_, i) => columnSpacingRange.first + i) : null
  const columnGapsNow = contents ? columnGapsFor(contents.panel) : []
  const rowSpacingStepperValue = rowSpacingRange && contents ? rows[rowSpacingRange.first]?.spacing_override ?? contents.panel.row_spacing : contents?.panel.row_spacing ?? 0
  const columnSpacingStepperValue = columnSpacingRange && contents ? columnGapsNow[columnSpacingRange.first] ?? contents.panel.column_spacing : contents?.panel.column_spacing ?? 0
  const rowSpacingRangeMixed =
    rowSpacingRangeRowIds !== null && new Set(rowSpacingRangeRowIds.map((id) => rows.find((r) => r.id === id)?.spacing_override ?? contents?.panel.row_spacing)).size > 1
  const columnSpacingRangeMixed = columnSpacingRangeGaps !== null && new Set(columnSpacingRangeGaps.map((g) => columnGapsNow[g])).size > 1
  const hasSpacingOverrides = rows.some((r) => r.spacing_override !== null) || (contents?.panel.column_spacings_json ?? null) !== null

  // One shared wrapper for every new mutation call site here — Saving indicator, undo-status
  // refresh, and cache invalidation across all four tables these operations can touch.
  const runPanelMutation = useCallback(
    async <T,>(fn: () => Promise<T>): Promise<T> => {
      if (isLocked) {
        tellLocked()
        throw Object.assign(new Error(lockedMessage), { toasted: true })
      }
      const result = await runMutation(fn)
      notifyDataChanged('figure_panels')
      notifyDataChanged('figure_rows')
      notifyDataChanged('figure_cells')
      notifyDataChanged('cell_groups')
      notifyDataChanged('panel_shapes')
      // Every content mutation here also advances the panel's filesystem_items.last_edited_at (via
      // each repo call's touchFigureIds) — tell usePanelList so the "last edited at …" readout next
      // to the title reflects the edit immediately, not only after some unrelated list refetch.
      notifyDataChanged('filesystem_items')
      return result
    },
    [isLocked, lockedMessage, tellLocked]
  )

  // §10.3.1 — insertRow/deleteRow now return OkOrError (a blocking "would split a merged cell"
  // rejection is possible on either), same surfacing convention handleMerge already uses for its
  // own OkOrError-returning mutation: toast the error, no other special handling needed since
  // runPanelMutation's own notifyDataChanged calls are no-ops against an unchanged DB state.
  // Prompt 222 (MG-4): a result refused because of merges opens the merged-cell warning; any other refusal is a toast as before.
  function offerMergeSplit(result: OkOrError | undefined, action: string, retry: () => Promise<OkOrError>): void {
    if (!result || result.ok) return
    if (result.mergeBlockers && result.mergeBlockers.length > 0) {
      setMergeBlocked({ action, blockers: result.mergeBlockers, retry })
      return
    }
    if (result.error) showToast(result.error, 'error')
  }

  function runRowMutation(fn: () => Promise<OkOrError>): void {
    markChangeToShow() // MOT-6 (Prompt 280): the new row(s) flash
    void runPanelMutation(fn).then((result) => {
      if (!result.ok && result.error) showToast(result.error, 'error')
    })
  }

  // 2026-12-17 user request — the column counterpart of removeRows: every selected column in one write (one undo step).
  function deleteColumns(columnIndices: number[]): void {
    if (!panelId) return
    void runPanelMutation(() => window.api.figurePanels.deleteColumns(panelId, columnIndices)).then((result) => {
      if (!result.ok && result.error) {
        showToast(result.error, 'error')
        return
      }
      headerRangeSelectRef.current = null
      selection.clearSelection()
    })
  }

  // Prompt 267 (MO-1/MO-2): every insert of a menu goes through these, so several new rows / columns are one write and one undo step.
  function insertRowsAt(boundaries: number[]): void {
    if (!panelId || boundaries.length === 0) return
    runRowMutation(() => window.api.figurePanels.insertRows(panelId, boundaries))
  }
  function insertColumnsAt(boundaries: number[]): void {
    if (!panelId || boundaries.length === 0) return
    markChangeToShow()
    void runPanelMutation(() => window.api.figurePanels.insertColumns(panelId, boundaries))
  }
  const rowIndexIds = (indices: number[]): string[] => [...indices].sort((a, b) => a - b).map((i) => rows[i]?.id).filter((id): id is string => id !== undefined)
  const rowIndicesOf = (rowIds: string[]): number[] => rowIds.map((id) => rows.findIndex((r) => r.id === id)).filter((i) => i >= 0)

  function removeRows(rowIds: string[]): void {
    if (!panelId) return
    void runPanelMutation(() => window.api.figurePanels.removeRows(panelId, rowIds)).then((result) => {
      if (!result.ok && result.error) {
        showToast(result.error, 'error')
        return
      }
      headerRangeSelectRef.current = null
      selection.clearSelection()
    })
  }

  // §10.7.1 — begins text-edit mode. `mode` selects both the starting text and the cursor
  // placement: 'direct' REPLACES prior content with just the typed character (cursor at end,
  // i.e. after it); 'enter' (Enter/F2, or focusing the entry bar) PRESERVES existing content with
  // the cursor at the end; 'dblclick' also preserves existing content. Spec's dblclick path calls
  // for "cursor placed at the click position, native word-selection applies immediately" — not
  // implemented pixel-for-pixel here: the overlay <textarea> doesn't exist yet at the moment the
  // physical double-click fires (it's the double-click itself that creates it), so there's no DOM
  // node for a second, real double-click's native word-selection to land on. Select-all on entry
  // is used instead — a deliberate, flagged approximation (noted in the report) that at least
  // leaves the user with an immediately-replaceable/navigable selection, closer to the spirit of
  // "ready to type over the existing value" than an unselected cursor-at-end would be.
  const beginTextEdit = (cell: FigureCellRow, mode: 'direct' | 'enter' | 'dblclick', typedChar?: string): void => {
    if (isLocked) {
      tellLocked()
      return
    }
    if (isEditBlockedCell(cell)) return
    const initialText = mode === 'direct' ? (typedChar ?? '') : (cell.text_value ?? '')
    // Double-click drops the caret at the END of the existing content (like Enter/F2), so the
    // user can append rather than facing a select-all that hides the caret and replaces on the
    // first keystroke.
    pendingCursorRef.current = 'end'
    setEditingCellId(cell.id)
    setEditingText(initialText)
    // §10.7.3.1 — 'direct' mode wholesale-replaces the cell's content (initialText is just the
    // typed character, not cell.text_value), so any prior ranges no longer apply to anything and
    // start fresh at []; 'enter'/'dblclick' preserve the existing content, so the cell's own
    // already-committed verticalScriptRanges carry over as the edit's starting point.
    setEditingScriptRanges(mode === 'direct' ? [] : parseCellStyle(cell.style_json).verticalScriptRanges)
    // §10.7.11 — an emptied cell starts without ranges (they described text that is gone).
    setEditingStyleRanges(mode === 'direct' || cell.text_value === null ? [] : parseCellStyle(cell.style_json).styleRanges)
    setEditingSelection(null)
  }

  const cancelTextEdit = (): void => {
    setEditingCellId(null)
    setEditingText('')
    setEditingScriptRanges([])
    setEditingStyleRanges([])
    setEditingSelection(null)
  }

  // §10.7.1/§10.8 — commit trigger point: blur, plain Enter, or Tab. substituteGreekWithRanges
  // (§10.7.3.1) runs here, not on every keystroke, so `\a` isn't replaced before the user finishes
  // typing `\alpha` — and so editingScriptRanges shifts through the exact same commit-time
  // substitution the text itself goes through, keeping the pair consistent. ONE write (text +
  // ranges together) via the now-extended updateCellText — one undo step, so Ctrl/Cmd+Z can never
  // revert one but not the other.
  const commitTextEdit = (): void => {
    if (!editingCellId) return
    const { text: finalText, ranges: finalRanges } = substituteGreekWithRanges(editingText, editingScriptRanges)
    // §10.7.11 — the style ranges go through the identical substitution (so they stay aligned with the final text), then are
    // normalised against the cell's whole-cell style.
    const committedCell = contents?.cells.find((c) => c.id === editingCellId)
    const finalStyleRanges = committedCell
      ? normaliseStyleRanges(substituteGreekWithRanges(editingText, editingStyleRanges, { inheritInsertion: true }).ranges, ambientOfStyle(parseCellStyle(committedCell.style_json)))
      : []
    const cellId = editingCellId
    setEditingCellId(null)
    setEditingText('')
    setEditingScriptRanges([])
    setEditingStyleRanges([])
    setEditingSelection(null)
    // No-op guard: an edit session that ends with the cell's content unchanged (e.g. abandoned
    // by clicking away without typing) must NOT write — no optimistic update, no IPC, no undo
    // step. The cell simply keeps its committed value; nothing is blanked.
    const committed = contents?.cells.find((c) => c.id === cellId)
    if (committed) {
      const committedText = committed.text_value ?? ''
      const committedRanges = parseCellStyle(committed.style_json).verticalScriptRanges
      const committedStyleRanges = parseCellStyle(committed.style_json).styleRanges
      if (
        finalText === committedText &&
        JSON.stringify(finalRanges) === JSON.stringify(committedRanges) &&
        JSON.stringify(finalStyleRanges) === JSON.stringify(committedStyleRanges)
      ) return
    }
    // P4.1 — atomically transfer the final committed values into the Canvas data cache before
    // removing the native editor, so an invalidation-driven refetch cannot expose an old/empty
    // frame between the overlay and committed render. The paired snapshot is used only if this
    // one existing persistence write rejects.
    const optimisticUpdate = panel.applyOptimisticCellText(cellId, finalText, finalRanges, finalStyleRanges)
    void runPanelMutation(() => window.api.figurePanels.updateCellText(cellId, finalText, JSON.stringify(finalRanges), JSON.stringify(finalStyleRanges))).catch((error: unknown) => {
      if (optimisticUpdate) panel.rollbackOptimisticCellText(optimisticUpdate)
      showFailure('save the cell text', error)
    })
  }

  // §10.6.1 (row 46) — double-click (existing shape, preserves current text_value) or "just drawn"
  // (commitShapeDraw's own textBox branch, inlines an empty-text equivalent of this directly since
  // there's no PanelShapeRow yet at that point — only a freshly-minted id) entry into Text Box
  // edit mode. Select-all on entry mirrors beginTextEdit's own dblclick convention (see that
  // function's comment for why select-position/native word-selection isn't reproduced pixel-for-
  // pixel here either).
  const beginShapeTextEdit = (shape: PanelShapeRow): void => {
    pendingShapeCursorRef.current = 'selectAll'
    setSelectedShapeId(shape.id)
    selection.clearSelection()
    setEditingShapeText(shape.text_value ?? '')
    setEditingShapeScriptRanges(parsePanelShapeStyle(shape.style_json).textVerticalScriptRanges)
    setEditingShapeSelection(null)
    setIsEditingShapeText(true)
  }

  // Escape — discards the in-progress edit, same as cancelTextEdit, but deliberately does NOT
  // clear selectedShapeId (the shape stays selected afterward, e.g. so a follow-up Delete or a
  // style-panel tweak still has a target — cancelTextEdit's cell equivalent has no analogous
  // "stay selected" state to preserve, since editingCellId and cell selection are already two
  // separate pieces of state there).
  const cancelShapeTextEdit = (): void => {
    setIsEditingShapeText(false)
    setEditingShapeText('')
    setEditingShapeScriptRanges([])
    setEditingShapeSelection(null)
  }

  // A selection belongs only to this figure pane. Toolbar popovers are portalled into
  // document.body, so count their DOM roots as part of the pane too; otherwise using a Cell Size
  // or Borders control would inadvertently deselect the cell that the control is meant to edit.
  // The Shapes browser pane (TrendShapesPanel, `#bs-trend-shapes-panel`) is a sibling pane, not a
  // descendant of figureGridPaneRef — but its Border colour / Thickness / Dash / Corner radius
  // controls edit the CURRENTLY SELECTED panel shape, so a pointerdown there must NOT clear that
  // selection (doing so unmounts the very controls being clicked).
  useEffect(() => {
    function clearSelectionsOutsideFigurePane(event: PointerEvent): void {
      const target = event.target
      if (!(target instanceof Node) || (selectedCellKeys.size === 0 && selectedShapeId === null)) return
      // The shared colour picker's popover (Text / Fill / Border colour) is portalled into document.body, so it is outside the
      // pane's DOM too. It MUST count as inside: pressing one of its swatches would otherwise clear the selection on
      // pointerdown, and the click that follows would then apply the colour to NO cell (the 'Text colour does nothing' bug).
      const isInsideFigurePane =
        isInColourPickerPopover(target) ||
        isInClipboardWindow(target) ||
        figureGridPaneRef.current?.contains(target) === true ||
        bordersPopoverRef.current?.contains(target) === true ||
        // Prompt 288 (G-4): P287's own Tick marks list was missing here, so pressing a side toggle cleared the selection on pointerdown (the button then greyed out under the pointer)
        tickPopoverRef.current?.contains(target) === true ||
        cellSizePopoverRef.current?.contains(target) === true ||
        anglePopoverRef.current?.contains(target) === true ||
        exportPopoverRef.current?.contains(target) === true ||
        alignmentPopoverRef.current?.contains(target) === true ||
        document.getElementById('bs-trend-shapes-panel')?.contains(target) === true
      if (!isInsideFigurePane) {
        clearSelection()
        setSelectedShapeId(null)
      }
    }
    document.addEventListener('pointerdown', clearSelectionsOutsideFigurePane)
    return () => document.removeEventListener('pointerdown', clearSelectionsOutsideFigurePane)
  }, [clearSelection, selectedCellKeys, selectedShapeId])

  // Commit trigger point: blur or plain Enter (Shift+Enter inserts a newline instead, same
  // discipline as the cell overlay). One UPDATE (text_value + textVerticalScriptRanges together —
  // see updatePanelShapeText's own comment for why), one undo step.
  const commitShapeTextEdit = (): void => {
    if (!isEditingShapeText || !selectedShapeId) return
    const shapeId = selectedShapeId
    const finalText = editingShapeText
    const finalRangesJson = JSON.stringify(editingShapeScriptRanges)
    setIsEditingShapeText(false)
    setEditingShapeText('')
    setEditingShapeScriptRanges([])
    setEditingShapeSelection(null)
    void runPanelMutation(() => window.api.figurePanels.updatePanelShapeText(shapeId, finalText, finalRangesJson))
  }

  // §10.7.1 (rev 236) - plain Enter commits like before, then selects the cell DIRECTLY BELOW (a merged cell counts as one: its bottom edge
  // is left). On the last row it just commits and stays. Shift+Enter (newline) and Esc (discard) never reach this.
  const commitTextEditAndMoveDown = (): void => {
    const cell = selectedCells.find((c) => c.id === editingCellId)
    commitTextEdit()
    if (!cell) return
    const nextId = navMove(navGrid, cell.id, 'down')
    const block = nextId ? navGrid.blocks.find((b) => b.id === nextId) : null
    if (!block) return
    selection.onCellPointerDown(block.row, block.column, { shiftKey: false, ctrlKey: false, metaKey: false })
    selection.onCellPointerUp()
  }

  // §10.7.1's Tab — commits exactly like Enter, then moves selection to the next cell to the
  // right in the same row, wrapping to the next row's first column at the row's end. Column
  // advance is by the CURRENT cell's own column_span (not a flat +1), so tabbing out of a merged
  // cell lands on the next real cell rather than re-landing inside the same merge's own span.
  const commitTextEditAndMoveToNext = (): void => {
    const cell = selectedCells.find((c) => c.id === editingCellId)
    if (!cell) {
      commitTextEdit()
      return
    }
    const currentRowIndex = rowIndexOf(cell)
    commitTextEdit()
    if (currentRowIndex < 0) return
    let nextRow = currentRowIndex
    let nextCol = cell.column_start + cell.column_span
    if (nextCol >= columnCount) {
      nextCol = 0
      nextRow += 1
    }
    if (nextRow >= rows.length) return // already at the last cell — nowhere further to go
    selection.onCellPointerDown(nextRow, nextCol, { shiftKey: false, ctrlKey: false, metaKey: false })
    selection.onCellPointerUp()
  }

  // Arrow keys — commit (like Tab/Enter) and move to the adjacent cell in that literal direction,
  // rather than moving the text cursor within the cell (the browser's own default for a focused
  // textarea) — an explicit request to prioritize grid navigation over in-cell cursor movement
  // while editing. At the grid's edge, there's no cell to move into, so the keypress instead
  // discards the edit exactly like Escape (cancelTextEdit), rather than committing and going
  // nowhere.
  const commitTextEditAndMoveDirection = (direction: 'left' | 'right' | 'up' | 'down'): void => {
    const cell = selectedCells.find((c) => c.id === editingCellId)
    if (!cell) {
      commitTextEdit()
      return
    }
    const currentRowIndex = rowIndexOf(cell)
    if (currentRowIndex < 0) {
      commitTextEdit()
      return
    }
    let nextRow = currentRowIndex
    let nextCol = cell.column_start
    if (direction === 'left') nextCol = cell.column_start - 1
    else if (direction === 'right') nextCol = cell.column_start + cell.column_span
    else if (direction === 'up') nextRow = currentRowIndex - 1
    else nextRow = currentRowIndex + 1

    if (nextRow < 0 || nextRow >= rows.length || nextCol < 0 || nextCol >= columnCount) {
      cancelTextEdit()
      return
    }
    commitTextEdit()
    selection.onCellPointerDown(nextRow, nextCol, { shiftKey: false, ctrlKey: false, metaKey: false })
    selection.onCellPointerUp()
  }

  // Both take an explicit `cells` argument rather than always reading the component-level
  // `selectedCells` closure — the right-click handler below may need to act on a selection it
  // JUST changed synchronously (React state updates from that same handler aren't visible until
  // the next render), so it computes its own "effective" cell list and passes it in directly.
  const handleMerge = (cells: FigureCellRow[]): void => {
    if (!panelId || mergeHardValidationError(cells, rows) !== null) return
    // UI-31 (Prompt 173): no question first (the native confirm is gone). The merge happens at once; when it cleared the content of other cells, a toast says so with
    // `Undo`, which undoes the merge only while it is still the latest undo step. The token is read inside the same queued mutation, so no other write can slip in between.
    const withContent = nonPrimaryCellsWithContent(cells, rows)
    void runPanelMutation(async () => {
      const result = await window.api.figurePanels.mergeCells(panelId, cells.map((c) => c.id))
      return { result, token: result.ok && withContent.length > 0 ? await window.api.history.latestStep() : null }
    }).then(({ result, token }) => {
      if (!result.ok && result.error) showToast(result.error, 'error')
      else if (token) showMergeUndoToast(withContent.length, token)
    })
  }

  // Prompt 267 (MO-1/MO-2): every merged cell in the selection is split, in one write (one undo step); one merged cell as before.
  const handleSplit = (cells: FigureCellRow[]): void => {
    if (!canSplitAny(cells) || !panelId) return
    const groupIds = [...new Set(cells.map((c) => c.cell_group_id).filter((id): id is string => id !== null))]
    if (groupIds.length === 1) {
      void runPanelMutation(() => window.api.figurePanels.splitCells(groupIds[0]))
      return
    }
    void runPanelMutation(() => window.api.figurePanels.splitCellGroups(panelId, groupIds))
  }

  // 10.7.12 - draw an armed Trend Shape across a cell range. The snapped box is whole cells grown to whole merged blocks; releasing in
  // the SAME cell as the press is a one-cell placement (the shape only: no merge, content untouched, like the icon drop). A real range
  // merges and fills in ONE undo step, overwriting what it covers; if any cell in it has content a Replace / Cancel warning comes first.
  const layoutVisibleCells = (): FigureCellRow[] => rows.flatMap((row) => (panel.cellsByRow.get(row.id) ?? []).filter((c) => isLayoutVisible(c, panel.groupsById)))
  const applyCellShapeRange = (box: { r0: number; r1: number; c0: number; c1: number }, shapeType: CellShapeType, color: string): void => {
    if (!panelId) return
    void runPanelMutation(() => window.api.figurePanels.fillRangeWithCellShape(panelId, box, shapeType, color)).then((result) => {
      if (!result.ok && result.error) showToast(result.error, 'error')
    })
  }
  const commitCellShapeDraw = (end: { x: number; y: number }): void => {
    const draw = cellShapeDrawRef.current
    cellShapeDrawRef.current = null
    setCellShapeDrawBox(null)
    if (!draw || !armedCellShape || !layout || !panelId) return
    const endPos = cellAtPosition(end.x, end.y, layout)
    if (endPos.row === draw.start.row && endPos.col === draw.start.col) {
      const cell = cellAt(draw.start.row, draw.start.col)
      if (cell) void runPanelMutation(() => window.api.figurePanels.updateCellShape(cell.id, armedCellShape, nextDropColor))
      return
    }
    const visible = layoutVisibleCells()
    const box = snapDrawBox(draw.start, endPos, visible, rowIndexOf)
    const count = cellsToReplaceCount(box, visible, rowIndexOf)
    if (count > 0) setCellShapeReplace({ box, count, shapeType: armedCellShape, color: nextDropColor })
    else applyCellShapeRange(box, armedCellShape, nextDropColor)
  }

  // 10.4.2 - draw an armed crop across cells of one row: release in the press column = today's click (insert into that cell if empty, silently
  // nothing otherwise); release in another column = merge the snapped whole-cell span in the press row and insert the crop at the merged width.
  const applyCropDraw = (box: { r0: number; r1: number; c0: number; c1: number }, annotationId: string): void => {
    if (!panelId || !layout) return
    const width = boxPixelRect(box, layout).width
    void runPanelMutation(() => window.api.figurePanels.drawCropAcrossCells(panelId, annotationId, box, width, 'protein')).then((result) => {
      if (!result.ok && result.error) showToast(result.error, 'error')
    })
    onExitCropInsertion()
  }
  const commitCropDraw = (end: { x: number; y: number }): void => {
    const draw = cropDrawRef.current
    cropDrawRef.current = null
    setCropDrawBox(null)
    if (!draw || !selectedCropAnnotationId || !layout || !panelId) return
    const endPos = cellAtPosition(end.x, end.y, layout)
    const visible = layoutVisibleCells()
    const box = endPos.col === draw.start.col ? null : singleRowDrawBox(draw.start, endPos.col, visible, rowIndexOf)
    if (endPos.col !== draw.start.col && !box) {
      showToast('A crop can only be drawn across cells of one row.', 'error')
      return
    }
    if (!box || box.c0 === box.c1) {
      const cell = cellAt(draw.start.row, draw.start.col)
      if (cell && cell.content_type === 'empty') insertCropIntoCell(cell, selectedCropAnnotationId)
      return
    }
    const count = cellsToReplaceCount(box, visible, rowIndexOf)
    if (count > 0) setCropDrawReplace({ box, count, annotationId: selectedCropAnnotationId })
    else applyCropDraw(box, selectedCropAnnotationId)
  }

  tableShortcutActionsRef.current = {
    canMerge: canMergeNow,
    canSplit: canSplitNow,
    merge: () => handleMerge(selectedCells),
    split: () => handleSplit(selectedCells)
  }

  const handleAddRow = (): void => {
    if (!panelId) return
    // Rev 326 B-13 (Prompt 270): several selected rows add one each (the right-click menu's rule: one write, one undo step); not along whole selected columns.
    if (selection.selectedCells.size > 1 && !isWholeColumnSelection) {
      insertRowsAt(insertionBoundaries([...selectedRowIndices], 'after'))
      return
    }
    const selectedRows = [...selection.selectedCells].map((k) => parseCellKey(k).row)
    const k = selectedRows.length > 0 ? Math.max(...selectedRows) + 1 : rows.length
    runRowMutation(() => window.api.figurePanels.insertRow(panelId, k))
  }

  const handleAddColumn = (): void => {
    if (!panelId) return
    if (selection.selectedCells.size > 1 && !isWholeRowSelection) {
      insertColumnsAt(insertionBoundaries([...selectedColumnIndices], 'after'))
      return
    }
    const selectedCols = [...selection.selectedCells].map((k) => parseCellKey(k).column)
    const k = selectedCols.length > 0 ? Math.max(...selectedCols) + 1 : columnCount
    markChangeToShow() // MOT-6 (Prompt 280): the new column flashes
    void runPanelMutation(() => window.api.figurePanels.insertColumn(panelId, k))
  }

  const commitTitleRename = (): void => {
    const trimmed = titleDraft.trim()
    if (trimmed.length === 0 || trimmed === panelName) {
      setTitleDraft(panelName ?? '')
      return
    }
    void runMutation(() => window.api.filesystem.rename(panelId!, trimmed)).then(() => {
      notifyDataChanged('filesystem_items')
      onRenamed(trimmed)
    })
  }

  // §10.6.1 — hoisted here so the formatting-toolbar reuse immediately below can read them:
  // `selectedStyles`'s own useMemo runs
  // synchronously during THIS render, unlike the click-handler closures elsewhere in this file that
  // can safely reference a same-scope const declared later (they only run on a LATER render/event).
  const selectedShape = contents?.shapes.find((s) => s.id === selectedShapeId) ?? null
  const selectedShapeStyle = selectedShape ? parsePanelShapeStyle(selectedShape.style_json) : null
  // §10.6.1's own "the same formatting toolbar controls... must become available" — only for a
  // Text Box; every other shape type has no text_value/text style fields to format at all.
  const selectedTextBoxShape = selectedShape && selectedShape.shape_type === 'textBox' ? selectedShape : null
  const applyShapeStylePatch = useCallback((patch: Partial<PanelShapeStyle>): void => {
    if (!selectedShapeId) return
    void runPanelMutation(() => window.api.figurePanels.applyPanelShapeStylePatch(selectedShapeId, JSON.stringify(patch)))
  }, [selectedShapeId, runPanelMutation])

  // The Shapes tab lives outside this canvas. Publish the raw persisted style_json (rather than a
  // second parsed copy) and register the existing mutation path only while a live panel shape is
  // selected, so sidebar controls cannot write through a stale shape/canvas callback.
  useEffect(() => {
    publishSelectedPanelShapeStyleJson(selectedShape?.style_json ?? null)
    publishSelectedPanelShapeType(selectedShape?.shape_type ?? null)
    setPanelShapeStylePatchWriter(selectedShape ? applyShapeStylePatch : null)
    return () => {
      publishSelectedPanelShapeStyleJson(null)
      publishSelectedPanelShapeType(null)
      setPanelShapeStylePatchWriter(null)
    }
  }, [selectedShape, applyShapeStylePatch, publishSelectedPanelShapeStyleJson, publishSelectedPanelShapeType, setPanelShapeStylePatchWriter])

  // §10.6.2 - the Shapes tab's Chart section edits the selected chart: publish it (settings + resolved state), and register the two actions that
  // need the grid's own geometry (align to a cell's columns; insert into the current view).
  const selectedChartShape = selectedShape && selectedShape.shape_type === 'chart' ? selectedShape : null
  const openPanelId = contents?.panel.id ?? null
  useEffect(() => {
    publishSelectedChart(selectedChartShape && openPanelId ? { panelId: openPanelId, shapeId: selectedChartShape.id, styleJson: selectedChartShape.style_json, resolved: selectedChartShape.resolvedChart ?? null, locked: isLocked } : null)
    return () => publishSelectedChart(null)
  }, [selectedChartShape, openPanelId, isLocked, publishSelectedChart])

  const alignSelectedChart = useCallback(
    async (cellId: string | null): Promise<void> => {
      if (!selectedChartShape || !contents || !layout) return
      let geometry: { x: number; y: number; width: number; height: number } | undefined
      if (cellId !== null) {
        const cell = contents.cells.find((candidate) => candidate.id === cellId)
        const rowIndex = cell ? rows.findIndex((row) => row.id === cell.row_id) : -1
        if (!cell || rowIndex < 0) return
        const box = alignedChartBox(selectedChartShape, cellPixelRect(cell, layout, rowIndex))
        if (box) geometry = { x: box.x, y: selectedChartShape.y, width: box.width, height: selectedChartShape.height }
      }
      await runPanelMutation(() => window.api.figurePanels.alignChartToCell(selectedChartShape.id, cellId, geometry))
    },
    [selectedChartShape, contents, layout, rows, runPanelMutation]
  )
  useEffect(() => {
    setChartAlignWriter(selectedChartShape ? alignSelectedChart : null)
    return () => setChartAlignWriter(null)
  }, [selectedChartShape, alignSelectedChart, setChartAlignWriter])

  const insertChartInView = useCallback(
    async (sourceImageId: string): Promise<void> => {
      if (!contents) return
      const sources = await window.api.figurePanels.listChartSources()
      const source = sources.find((candidate) => candidate.imageId === sourceImageId)
      if (!source) {
        showToast('That image has no quantification regions to chart.', 'error')
        return
      }
      const fontSize = typicalCellFontSize(contents.cells)
      const size = defaultChartSize(source.signalCount, fontSize)
      // The current view's top-left (in panel space), else just under the grid.
      let x = 16
      let y = layout ? layout.rowY[rows.length] + 24 : 16
      const scroller = gridScrollRef.current
      const canvas = canvasRef.current
      if (scroller && canvas && renderScale > 0) {
        const scrollRect = scroller.getBoundingClientRect()
        const canvasRect = canvas.getBoundingClientRect()
        x = Math.max(0, (scrollRect.left - canvasRect.left) / renderScale - GRID_ORIGIN) + 16
        y = Math.max(0, (scrollRect.top - canvasRect.top) / renderScale - GRID_ORIGIN) + 16
      }
      const created = await runPanelMutation(() =>
        window.api.figurePanels.createChartShape({
          panelId: contents.panel.id,
          sourceImageId,
          x: Math.round(x),
          y: Math.round(y),
          width: size.width,
          height: size.height,
          fontSize,
          borderColor: FIGURE_DEFAULT_BORDER_COLOUR,
          borderThickness: FIGURE_DEFAULT_BORDER_THICKNESS,
          textColor: FIGURE_DEFAULT_TEXT_COLOUR,
          fontFamily: FIGURE_DEFAULT_FONT_FAMILY
        })
      )
      selection.clearSelection()
      setSelectedShapeId(created.id)
    },
    [contents, layout, rows, renderScale, runPanelMutation, selection]
  )
  useEffect(() => {
    setChartInsertWriter(contents && !isLocked ? insertChartInView : null)
    return () => setChartInsertWriter(null)
  }, [contents, isLocked, insertChartInView, setChartInsertWriter])

  // Adapts a Text Box's own PanelShapeStyle.text* fields into the CellStyle shape every
  // isBoldNow/currentFontFamily/currentAlignH/etc. derivation below already expects — angle/
  // background/borders are never read by any of those (Rotate stays cell-only, see applyStylePatch
  // below) and are filled with harmless CellStyle-shaped placeholders purely so this satisfies the
  // type, never written back anywhere.
  const shapeStyleAsCellStyle = (style: PanelShapeStyle): CellStyle => ({
    angle: 0,
    fontSize: style.textFontSize,
    fontFamily: style.textFontFamily,
    fontWeight: style.textFontWeight,
    fontStyle: style.textFontStyle,
    textDecoration: style.textDecoration,
    verticalScript: style.textVerticalScript,
    verticalScriptRanges: style.textVerticalScriptRanges,
    styleRanges: [], // §10.7.11 is grid cells only — a Text Box keeps whole-shape formatting
    color: style.textColor,
    background: null,
    fillColor: null,
    wrap: style.wrapText !== false,
    textAlign: style.textAlign,
    verticalAlign: style.textVerticalAlign,
    borders: DEFAULT_CELL_STYLE.borders
  })
  // Maps a CellStyle-shaped toolbar patch onto the Text Box's own text* fields — the inverse of
  // shapeStyleAsCellStyle above, only the fields the toolbar controls below ever actually patch
  // (fontWeight/fontStyle/textDecoration/verticalScript/fontFamily/fontSize/textAlign/
  // verticalAlign — deliberately no `angle`, since a Text Box's text always rotates with the
  // shape's own rotation_deg, never a second independent field).
  const cellStylePatchToShapePatch = (patch: Partial<CellStyle>): Partial<PanelShapeStyle> => {
    const shapePatch: Partial<PanelShapeStyle> = {}
    if (patch.fontSize !== undefined) shapePatch.textFontSize = patch.fontSize
    if (patch.fontFamily !== undefined) shapePatch.textFontFamily = patch.fontFamily
    if (patch.fontWeight !== undefined) shapePatch.textFontWeight = patch.fontWeight
    if (patch.fontStyle !== undefined) shapePatch.textFontStyle = patch.fontStyle
    if (patch.textDecoration !== undefined) shapePatch.textDecoration = patch.textDecoration
    if (patch.verticalScript !== undefined) shapePatch.textVerticalScript = patch.verticalScript
    if (patch.textAlign !== undefined) shapePatch.textAlign = patch.textAlign
    if (patch.verticalAlign !== undefined) shapePatch.textVerticalAlign = patch.verticalAlign
    if (patch.color !== undefined) shapePatch.textColor = patch.color
    if (patch.wrap !== undefined) shapePatch.wrapText = patch.wrap // the toolbar's Wrap text control also drives a Text Box
    return shapePatch
  }

  // §10.7 — every formatting control funnels through this: one json_patch, one undo step, applied
  // to every currently selected cell (a no-op if nothing's selected — the IPC layer would just
  // receive an empty cellIds array; guarded here too so nothing round-trips for no reason).
  // §10.6.1 (row 46) — branches to the selected Text Box shape's own style_json instead, whenever
  // one (not a cell range) is what's actually selected; selectedShapeId/selectedCells are already
  // mutually exclusive (§10.6), so this is never ambiguous.
  // The Angle stepper + its reset (toolbar). The stepper is a LOOP (from 180 the next + goes round to 0, from -180 the next - goes round to 0),
  // and changing the angle also applies the default text point of the anchor's edge (until the user pinned a text point themselves).
  // The reset returns the angle to 0 AND removes the anchor and Allow overlap.
  const applyAngle = (requested: number): void => {
    if (selectedCells.length === 0) return
    const angle = resolveSteppedAngle(currentAngle ?? 0, requested)
    const patches: CellStylePatchEntry[] = selectedCells.map((cell) => {
      const anchor = parseCellStyle(cell.style_json).angleAnchor
      const text = anchor && !anchor.manual ? defaultTextPointFor(anchor.y, angle) : null
      const patch: Record<string, unknown> = { angle }
      if (anchor && text && text !== anchor.text) patch.angleAnchor = { ...anchor, text }
      return { cellId: cell.id, patchJson: JSON.stringify(patch) }
    })
    void runPanelMutation(() => window.api.figurePanels.applyCellStylePatches(patches))
  }
  const renderAngleStepper = (): JSX.Element => (
    <>
      <Stepper
        className="bs-figure-grid-fontsize-stepper"
        value={currentAngle ?? DEFAULT_CELL_STYLE.angle}
        displayValue={currentAngle === null && selectedStyles.length > 0 ? '—' : undefined}
        min={ANGLE_STEPPER_MIN}
        max={ANGLE_STEPPER_MAX}
        step={ANGLE_STEP}
        decimals={0}
        suffix="°"
        disabled={selectedCells.length === 0}
        ariaLabel="Rotate"
        onChange={applyAngle}
      />
      <button
        type="button"
        className="bs-btn bs-btn--quiet bs-btn--sm bs-btn--icon bs-figure-grid-cellsize-revert"
        disabled={selectedCells.length === 0}
        title="Reset angle to 0°, and remove the anchor and Allow overlap"
        aria-label="Reset angle, anchor and overlap"
        onClick={() => applyStylePatch({ angle: DEFAULT_CELL_STYLE.angle, angleAnchor: null, allowOverlap: null } as unknown as Partial<CellStyle>)}
      >
        ↺
      </button>
    </>
  )

  // 10.7.7.1 - set ONE part of every selected cell's anchor (text point, or the cell point), keeping that cell's other part; a cell with no
  // anchor yet starts from the defaults (text point Start, cell point centre). One patch per cell, one applyCellStylePatches = one undo step.
  const applyAnchorPart = (part: Partial<Pick<AngleAnchor, 'text' | 'x' | 'y'>>): void => {
    if (selectedCells.length === 0) return
    const patches: CellStylePatchEntry[] = selectedCells.map((cell) => {
      const style = parseCellStyle(cell.style_json)
      const next: AngleAnchor = { ...(style.angleAnchor ?? DEFAULT_ANGLE_ANCHOR), ...part }
      // Choosing the text point yourself pins your choice; otherwise the edge / direction default applies (top edge + negative angle: End;
      // bottom edge + positive angle: Start).
      if (part.text !== undefined) next.manual = true
      else if (!next.manual) {
        const text = defaultTextPointFor(next.y, style.angle)
        if (text) next.text = text
      }
      return { cellId: cell.id, patchJson: JSON.stringify({ angleAnchor: next }) }
    })
    void runPanelMutation(() => window.api.figurePanels.applyCellStylePatches(patches))
  }

  const applyStylePatch = (patch: Partial<CellStyle>): void => {
    if (selectedTextBoxShape) {
      const shapePatch = cellStylePatchToShapePatch(patch)
      if (Object.keys(shapePatch).length === 0) return
      applyShapeStylePatch(shapePatch)
      return
    }
    if (selectedCells.length === 0) return
    void runPanelMutation(() => window.api.figurePanels.applyCellStylePatch(selectedCells.map((c) => c.id), JSON.stringify(patch)))
  }

  // A JSON null removes the stored override (RFC 7396), restoring ordinary cells to 12px and
  // untouched MW-label cells to their panel-wide inherited font size in the same one-undo mutation.
  // Text Box styles use their own default-merged shape JSON, so reset that path to its explicit
  // default instead.
  const resetFontSize = (): void => {
    if (selectedTextBoxShape) {
      applyStylePatch({ fontSize: DEFAULT_CELL_STYLE.fontSize })
      return
    }
    if (selectedCells.length === 0) return
    void runPanelMutation(() => window.api.figurePanels.applyCellStylePatch(selectedCells.map((c) => c.id), JSON.stringify({ fontSize: null })))
  }

  // "Clear formatting" tool — strip every cosmetic style off the selection back to defaults
  // (bold/italic/underline, font family/size/colour, background, alignment, rotation, borders,
  // sub/superscript), leaving text/crop CONTENT alone. Cells: one mutation resets style_json to
  // '{}'. A selected Text Box shape: reset only its text* style fields (its border/fill are
  // structural, not text formatting) via the shape style-patch path.
  const clearFormatting = (): void => {
    if (selectedTextBoxShape) {
      applyShapeStylePatch({
        textFontSize: DEFAULT_PANEL_SHAPE_STYLE.textFontSize,
        textFontFamily: DEFAULT_PANEL_SHAPE_STYLE.textFontFamily,
        textFontWeight: DEFAULT_PANEL_SHAPE_STYLE.textFontWeight,
        textFontStyle: DEFAULT_PANEL_SHAPE_STYLE.textFontStyle,
        textDecoration: DEFAULT_PANEL_SHAPE_STYLE.textDecoration,
        textVerticalScript: DEFAULT_PANEL_SHAPE_STYLE.textVerticalScript,
        textVerticalScriptRanges: DEFAULT_PANEL_SHAPE_STYLE.textVerticalScriptRanges,
        textColor: DEFAULT_PANEL_SHAPE_STYLE.textColor,
        textAlign: DEFAULT_PANEL_SHAPE_STYLE.textAlign,
        textVerticalAlign: DEFAULT_PANEL_SHAPE_STYLE.textVerticalAlign
      })
      return
    }
    if (selectedCells.length === 0) return
    void runPanelMutation(() => window.api.figurePanels.clearCellFormatting(selectedCells.map((c) => c.id)))
  }

  // Bold/italic/underline toggle semantics (standard word-processor convention, not explicitly
  // spelled out in §10.7's own prose beyond "toggle... between the two enum values"): ON for every
  // selected cell -> turn OFF for all; anything else (mixed, or all OFF) -> turn ON for all.
  // §10.6.1 (row 46) — sourced from the selected Text Box shape's own (single-element) style
  // instead, when one is what's actually selected — every derivation below this line
  // (isBoldNow/isItalicNow/.../currentAlignH/V) reads selectedStyles alone and therefore works
  // unchanged for both cases with no further branching needed.
  const selectedStyles = useMemo(
    () => (selectedTextBoxShape && selectedShapeStyle ? [shapeStyleAsCellStyle(selectedShapeStyle)] : selectedCells.map((c) => parseCellStyle(c.style_json))),
    [selectedCells, selectedTextBoxShape, selectedShapeStyle]
  )
  // §10.7.11 — with a non-empty text selection in a cell being edited, the state is asked of the SELECTED characters through
  // effectiveStyleAt (the one source of truth the renderers use too); otherwise of the whole cell(s), exactly as before.
  const editingCellForFormat = editingCellId !== null ? (selectedCells.find((c) => c.id === editingCellId) ?? null) : null
  const editingCellAmbient = editingCellForFormat ? ambientOfStyle(parseCellStyle(editingCellForFormat.style_json)) : null
  const cellSelectionRange = editingCellForFormat !== null && editingSelection !== null && editingSelection.end > editingSelection.start ? editingSelection : null
  const isBoldNow = cellSelectionRange && editingCellAmbient
    ? selectionAll(editingStyleRanges, cellSelectionRange.start, cellSelectionRange.end, editingCellAmbient, (st) => st.bold)
    : selectedStyles.length > 0 && selectedStyles.every((s) => s.fontWeight === 'bold')
  const isItalicNow = cellSelectionRange && editingCellAmbient
    ? selectionAll(editingStyleRanges, cellSelectionRange.start, cellSelectionRange.end, editingCellAmbient, (st) => st.italic)
    : selectedStyles.length > 0 && selectedStyles.every((s) => s.fontStyle === 'italic')
  const isUnderlineNow = cellSelectionRange && editingCellAmbient
    ? selectionAll(editingStyleRanges, cellSelectionRange.start, cellSelectionRange.end, editingCellAmbient, (st) => st.underline)
    : selectedStyles.length > 0 && selectedStyles.every((s) => s.textDecoration === 'underline')

  // §10.7.11's three-case dispatch for colour / B / I / U (the same shape as §10.7.3.1's script toggle):
  //  (a) editing a cell with a NON-EMPTY selection -> that RANGE only (applyRangeStyle; toggle off when the whole selection
  //      already has it, which the callers decide through the state above);
  //  (b) editing with a collapsed caret, or whole cells selected -> the WHOLE cell(s), AND the property is cleared from every
  //      range so the cell becomes uniform in it;
  //  (c) a Text Box keeps whole-shape formatting (this round), via the ordinary patch.
  // `rangePatch` is the range form, `cellPatch` the whole-cell field form, `props` the range properties to clear in case (b).
  const applyCellFormat = (rangePatch: { color?: string; bold?: boolean; italic?: boolean; underline?: boolean }, cellPatch: Partial<CellStyle>, props: StyleProp[]): void => {
    if (selectedTextBoxShape) {
      applyStylePatch(cellPatch)
      return
    }
    if (cellSelectionRange && editingCellAmbient) {
      setEditingStyleRanges(applyRangeStyle(editingStyleRanges, cellSelectionRange.start, cellSelectionRange.end, rangePatch, editingCellAmbient))
      return
    }
    if (editingCellForFormat && editingCellAmbient) {
      applyStylePatch(cellPatch)
      setEditingStyleRanges(clearStyleProps(editingStyleRanges, props, ambientOfStyle({ ...editingCellAmbient, ...cellPatch } as CellStyle)))
      return
    }
    if (selectedCells.length === 0) return
    if (!selectedCells.some((c) => parseCellStyle(c.style_json).styleRanges.length > 0)) {
      applyStylePatch(cellPatch)
      return
    }
    // Cells that carry style ranges each need their OWN patch (the cleared range list differs per cell): one mutation, one undo.
    const patches = selectedCells.map((cell) => {
      const style = parseCellStyle(cell.style_json)
      const cleared = clearStyleProps(style.styleRanges, props, ambientOfStyle({ ...style, ...cellPatch }))
      return { cellId: cell.id, patchJson: JSON.stringify({ ...cellPatch, styleRanges: cleared.length > 0 ? cleared : null }) }
    })
    void runPanelMutation(() => window.api.figurePanels.applyCellStylePatches(patches))
  }
  // The Wrap text control reads the selected cells' `wrap`, or the selected Text Box's `wrapText` (rev 204).
  const isWrapNow = selectedStyles.length > 0 && selectedStyles.every((style) => style.wrap)
  const toggleBold = (): void => applyCellFormat({ bold: !isBoldNow }, { fontWeight: isBoldNow ? 'normal' : 'bold' }, ['bold'])
  const toggleItalic = (): void => applyCellFormat({ italic: !isItalicNow }, { fontStyle: isItalicNow ? 'normal' : 'italic' }, ['italic'])
  const toggleUnderline = (): void => applyCellFormat({ underline: !isUnderlineNow }, { textDecoration: isUnderlineNow ? 'none' : 'underline' }, ['underline'])
  const toggleWrap = (): void => applyStylePatch({ wrap: !isWrapNow })

  // §10.7.3's sub/superscript — same all-on->off, else->on convention as B/I/U above, checked
  // against ONLY its own value (so "is currently superscript" ignores subscript and vice versa).
  // Because each toggle patches verticalScript to a single flat new value for every selected cell,
  // clicking Superscript while a cell is currently Subscript correctly switches directly to
  // 'superscript' in one action (isSuperscriptNow is false in that state, same as "all off") —
  // matching §10.7.3's explicit "switches directly... not a two-step toggle" requirement without
  // needing separate logic for that case.
  //
  // §10.7.3.1's CASE 1 — an active (non-collapsed) text selection while editing ONE cell — reuses
  // the exact same "is everything in scope already this script?" question, just asked per-offset
  // via effectiveScriptAt (the same single source of truth every render call site uses) instead of
  // per-cell. `editingCell`/`editingWholeCellScript` are looked up the same way
  // commitTextEditAndMoveToNext/commitTextEditAndMoveDirection already locate "the cell currently
  // being edited" (via selectedCells, not a fresh DB round-trip).
  const editingCell = editingCellId !== null ? (selectedCells.find((c) => c.id === editingCellId) ?? null) : null
  // §8.3.10 rev 209 — text prediction for BOTH cell editing surfaces (the inline overlay and the entry bar share editingText).
  // Which of the two surfaces has the focus: the ghost is drawn there only (the other one mirrors the same text).
  const [suggestSurface, setSuggestSurface] = useState<'overlay' | 'entrybar'>('overlay')
  const cellSuggest = useCellTextSuggest({ active: editingCellId !== null, value: editingText, selection: editingSelection })
  // Accepting a suggestion is an ordinary text edit: it goes through the same range-shifting every keystroke does (script ranges
  // never inherit; style ranges inherit as for typing, §10.7.11), and the caret lands after the inserted text.
  const acceptCellSuggestion = (candidate: TextCandidate): void => {
    const caretPos = editingSelection ? editingSelection.end : editingText.length
    const accepted = acceptWholeCandidate(editingText, caretPos, candidate)
    setEditingScriptRanges(shiftRangesAcrossEdit(editingScriptRanges, editingText, accepted.value))
    setEditingStyleRanges(shiftRangesAcrossEdit(editingStyleRanges, editingText, accepted.value, { inheritInsertion: true }))
    setEditingText(accepted.value)
    setEditingSelection({ start: accepted.caret, end: accepted.caret })
    requestAnimationFrame(() => {
      const target = document.activeElement
      if (target === entryBarTextareaRef.current || target === overlayTextareaRef.current) (target as HTMLTextAreaElement).setSelectionRange(accepted.caret, accepted.caret)
    })
  }
  // Spec Rev 338 FE-6 (Prompt 309): `Sample key` - one write (one undo step) in main; the figure keeps one key (its cells carry the `sampleKey` flag)
  const figureHasSampleKey = contents ? hasSampleKey(contents.cells) : false
  const addSampleKeyBlock = (): void => {
    if (!contents) return
    const panelId = contents.panel.id
    void runPanelMutation(() => window.api.figurePanels.addSampleKey(panelId))
      .then((result) => {
        if (!result.ok) showToast(result.error, 'info')
        else showToast(result.codes > 0 ? `Sample key added with ${result.codes} code${result.codes === 1 ? '' : 's'} from the labels.` : 'Sample key added: type the codes and descriptions.', 'info')
      })
      .catch(() => undefined)
  }
  // Spec Rev 338 FE-5 (Prompt 309): inserting a figure symbol - an ordinary text edit at the caret of the cell being edited (ranges shift as for typing, so the
  // symbol takes the caret's colour / bold like a typed character), or the whole text of the one selected cell when none is being edited (one undo step).
  // Prompt 324 (SY-1, SY-2): the symbols moved from the `Insert symbol ▾` menu to the Shapes tab's `Symbols` group (through the bridge); the answer says whether
  // there was a place to insert. SY-1's bug was the menu, not this: it was portalled into document.body and was not counted as inside the figure pane, so the
  // pointerdown on a symbol cleared the cell selection before the click and the click found no cell. The Shapes tab IS counted inside the pane.
  const insertFigureSymbol = (symbol: FigureSymbol): boolean => {
    if (isLocked) return false
    if (editingCellId !== null) {
      const inserted = insertSymbolText(editingText, editingSelection, symbol.char)
      setEditingScriptRanges(shiftRangesAcrossEdit(editingScriptRanges, editingText, inserted.value))
      setEditingStyleRanges(shiftRangesAcrossEdit(editingStyleRanges, editingText, inserted.value, { inheritInsertion: true }))
      setEditingText(inserted.value)
      setEditingSelection({ start: inserted.caret, end: inserted.caret })
      requestAnimationFrame(() => {
        const focused = document.activeElement
        const target = focused === entryBarTextareaRef.current || focused === overlayTextareaRef.current ? (focused as HTMLTextAreaElement) : overlayTextareaRef.current
        target?.focus()
        target?.setSelectionRange(inserted.caret, inserted.caret)
      })
      return true
    }
    const cell = singleSelectedEditableCell
    if (!cell) return false
    void runPanelMutation(() => window.api.figurePanels.updateCellText(cell.id, symbol.char, '[]', '[]'))
    return true
  }
  const insertFigureSymbolRef = useRef(insertFigureSymbol)
  useLayoutEffect(() => {
    insertFigureSymbolRef.current = insertFigureSymbol
  })
  useEffect(() => {
    setSymbolInsertWriter((symbol) => insertFigureSymbolRef.current(symbol))
    return () => setSymbolInsertWriter(null)
  }, [setSymbolInsertWriter])
  // §10.6.1 (row 46) — CASE 1 generalizes to a Text Box's own in-progress edit session exactly the
  // same way: `activeSelectionRange`/`activeScriptRanges` pick whichever of the two parallel
  // editing-state pairs (cell vs. shape) is actually live right now — editingCellId and
  // isEditingShapeText can never both be true at once (selectedShapeId/selectedCells are already
  // mutually exclusive, and shape edit mode always implies selectedShapeId is set).
  const editingWholeCellScript: VerticalScript = editingCell
    ? parseCellStyle(editingCell.style_json).verticalScript
    : isEditingShapeText && selectedShapeStyle
      ? selectedShapeStyle.textVerticalScript
      : 'none'
  const activeSelectionRange = editingCellId !== null ? editingSelection : isEditingShapeText ? editingShapeSelection : null
  const activeScriptRanges = editingCellId !== null ? editingScriptRanges : editingShapeScriptRanges
  const hasActiveTextSelection = activeSelectionRange !== null && activeSelectionRange.start !== activeSelectionRange.end
  const selectionFullyHasScript = (script: VerticalScript): boolean => {
    if (!hasActiveTextSelection || !activeSelectionRange) return false
    for (let offset = activeSelectionRange.start; offset < activeSelectionRange.end; offset++) {
      if (effectiveScriptAt(offset, activeScriptRanges, editingWholeCellScript) !== script) return false
    }
    return true
  }
  const isSuperscriptNow = hasActiveTextSelection
    ? selectionFullyHasScript('superscript')
    : selectedStyles.length > 0 && selectedStyles.every((s) => s.verticalScript === 'superscript')
  const isSubscriptNow = hasActiveTextSelection
    ? selectionFullyHasScript('subscript')
    : selectedStyles.length > 0 && selectedStyles.every((s) => s.verticalScript === 'subscript')

  // §10.7.3.1's three-case dispatch — CASE 1 (new) vs CASE 2/3 (both completely unchanged existing
  // §10.7.3 whole-cell toggle behaviour, via applyStylePatch exactly as before this feature).
  const applyVerticalScriptToggle = (clickedScript: 'superscript' | 'subscript'): void => {
    if (hasActiveTextSelection && activeSelectionRange) {
      const newScript = selectionFullyHasScript(clickedScript) ? 'none' : clickedScript
      const nextRanges = replaceRangeScript(activeScriptRanges, activeSelectionRange.start, activeSelectionRange.end, newScript, editingWholeCellScript)
      if (editingCellId !== null) setEditingScriptRanges(nextRanges)
      else setEditingShapeScriptRanges(nextRanges)
      return
    }
    if (clickedScript === 'superscript') applyStylePatch({ verticalScript: isSuperscriptNow ? 'none' : 'superscript' })
    else applyStylePatch({ verticalScript: isSubscriptNow ? 'none' : 'subscript' })
  }
  const toggleSuperscript = (): void => applyVerticalScriptToggle('superscript')
  const toggleSubscript = (): void => applyVerticalScriptToggle('subscript')

  // §10.7.3's font-family dropdown highlight — same "shared value shown, mixed -> neutral" rule as
  // currentAlignH/V below.
  const currentFontFamily: FontFamily | null =
    selectedStyles.length > 0 && selectedStyles.every((s) => s.fontFamily === selectedStyles[0].fontFamily) ? selectedStyles[0].fontFamily : null

  // MW-label cells deliberately retain their panel-wide size until a cell override exists. The
  // toolbar therefore needs their resolved rendering value rather than parseCellStyle's generic
  // 12px fallback, which would misrepresent an untouched label as customized.
  const selectedFontSizes = selectedStyles.map((style, index) => {
    const cell = selectedCells[index]
    const boundRef = cell ? tryParseBoundAnnotationJson(cell.text_value) : null
    return boundRef?.sideRelativeToImage === 'right' && contents
      ? resolveMwLabelStyle(cell, contents.panel).fontSize
      : style.fontSize
  })

  // Same "shared value shown, mixed -> neutral" convention as font-family immediately above.
  const currentFontSize: number | null =
    selectedFontSizes.length > 0 && selectedFontSizes.every((size) => size === selectedFontSizes[0]) ? selectedFontSizes[0] : null

  // §10.7.7's Rotate stepper — same "shared value shown, mixed -> neutral" convention as font size
  // immediately above.
  const currentAngle: number | null =
    selectedStyles.length > 0 && selectedStyles.every((s) => s.angle === selectedStyles[0].angle) ? selectedStyles[0].angle : null
  // 10.7.7.1 - the Angle menu's anchor controls, same shared-value-or-mixed convention. `anchorState`: 'none' when no selected cell has an
  // anchor, the shared anchor when they all have the same one, 'mixed' otherwise. The text point / cell point highlight whatever the ANCHORED
  // cells share.
  const anchoredStyles = selectedStyles.filter((st) => st.angleAnchor !== undefined)
  const anchorState: 'none' | 'mixed' | AngleAnchor =
    anchoredStyles.length === 0
      ? 'none'
      : anchoredStyles.length === selectedStyles.length && anchoredStyles.every((st) => anglesAnchorEqual(st.angleAnchor, anchoredStyles[0].angleAnchor))
        ? (anchoredStyles[0].angleAnchor as AngleAnchor)
        : 'mixed'
  const sharedAnchorText: AngleTextPoint | null =
    anchoredStyles.length > 0 && anchoredStyles.every((st) => st.angleAnchor?.text === anchoredStyles[0].angleAnchor?.text) ? (anchoredStyles[0].angleAnchor?.text ?? null) : null
  const sharedAnchorPoint: { x: AnglePointFraction; y: AnglePointFraction } | null =
    anchoredStyles.length > 0 && anchoredStyles.every((st) => st.angleAnchor?.x === anchoredStyles[0].angleAnchor?.x && st.angleAnchor?.y === anchoredStyles[0].angleAnchor?.y)
      ? { x: anchoredStyles[0].angleAnchor!.x, y: anchoredStyles[0].angleAnchor!.y }
      : null
  const overlapCount = selectedStyles.filter((st) => st.allowOverlap === true).length
  const currentAllowOverlap: boolean | null = selectedStyles.length === 0 ? null : overlapCount === selectedStyles.length ? true : overlapCount === 0 ? false : null
  // The toolbar's `Anchored` hint: some selected cell is rotated AND has an anchor (so the alignment grid only aligns lines within the word).
  const anyAnchoredRotated = selectedStyles.some((st) => st.angle !== 0 && st.angleAnchor !== undefined)
  // While EVERY selected cell is rotated AND anchored, the anchor decides where the word sits, so the alignment grid's top / bottom (vertical)
  // options have no effect: they are greyed out, and left / centre / right align the lines inside the word (they change only the horizontal
  // alignment, leaving each cell's stored vertical alignment alone).
  const alignmentAnchored = selectedStyles.length > 0 && selectedStyles.every((st) => st.angle !== 0 && st.angleAnchor !== undefined)

  // §10.7's alignment-grid highlight state: null (no button highlighted) means the current
  // selection's cells don't all share the same textAlign/verticalAlign — a "mixed" state.
  const currentAlignH: TextAlign | null =
    selectedStyles.length > 0 && selectedStyles.every((s) => s.textAlign === selectedStyles[0].textAlign) ? selectedStyles[0].textAlign : null
  const currentAlignV: VerticalAlign | null =
    selectedStyles.length > 0 && selectedStyles.every((s) => s.verticalAlign === selectedStyles[0].verticalAlign) ? selectedStyles[0].verticalAlign : null

  // §10.7.5 — every id -> its own current row_order (rows-array index), for applyBorderPreset's
  // isTopRow/isBottomRow bounding-box checks below (a cell row has no such index of its own —
  // computeLayout/contiguousRectangleOf both key rows by their plain array position, not row_order
  // directly, same convention as heightEditableRowIndex above).
  const rowIndexById = useMemo(() => new Map(rows.map((r, i) => [r.id, i])), [rows])
  // §10.7.5's `Border length` popup needs to look up its target cell fresh on every render (it
  // stays open across edits, unlike the context menu that opened it) — a flat id -> row lookup,
  // same shape as cellsForSelection's own internal Map, just keyed for random access instead of
  // built from a selection.
  const cellsById = useMemo(() => {
    const map = new Map<string, FigureCellRow>()
    for (const cells of panel.cellsByRow.values()) for (const c of cells) map.set(c.id, c)
    return map
  }, [panel.cellsByRow])

  // §10.7.5's Style/Thickness/Colour "shared value shown, mixed -> neutral" state — computed over
  // every VISIBLE (lengthPct > 0) edge across every selected cell's own borders, not just one edge
  // per cell (a single cell can have several visible edges with different values, and the panel
  // shows one shared field for all of them at once, exactly like the font-family dropdown does for
  // fontFamily across multiple cells).
  const visibleBorderEdges = useMemo(() => {
    const edges: CellBorderEdge[] = []
    for (const s of selectedStyles) {
      for (const edge of ['top', 'left', 'bottom', 'right'] as const) {
        // An edge counts for Style / Thickness / Colour when it has a line OR a tick mark (the tick is drawn in those).
        if (s.borders[edge].lengthPct > 0 || s.borders[edge].tick) edges.push(s.borders[edge])
      }
    }
    return edges
  }, [selectedStyles])
  const currentBorderDashed: boolean | null =
    visibleBorderEdges.length > 0 && visibleBorderEdges.every((e) => e.dashed === visibleBorderEdges[0].dashed) ? visibleBorderEdges[0].dashed : null
  const currentBorderThickness: number | null =
    visibleBorderEdges.length > 0 && visibleBorderEdges.every((e) => e.thickness === visibleBorderEdges[0].thickness) ? visibleBorderEdges[0].thickness : null
  const currentBorderColor: string | null =
    visibleBorderEdges.length > 0 && visibleBorderEdges.every((e) => e.color === visibleBorderEdges[0].color) ? visibleBorderEdges[0].color : null
  // Post-launch addition — Width %/Height % "shared value shown, mixed -> neutral" state, same
  // convention as Style/Thickness/Colour above but scoped to just the two edges each axis governs
  // (top+bottom for Width, left+right for Height) rather than all four.
  const visibleWidthEdges = useMemo(
    () => selectedStyles.flatMap((s) => [s.borders.top, s.borders.bottom].filter((e) => e.lengthPct > 0)),
    [selectedStyles]
  )
  const currentBorderWidthPct: number | null =
    visibleWidthEdges.length > 0 && visibleWidthEdges.every((e) => e.lengthPct === visibleWidthEdges[0].lengthPct) ? visibleWidthEdges[0].lengthPct : null
  const visibleHeightEdges = useMemo(
    () => selectedStyles.flatMap((s) => [s.borders.left, s.borders.right].filter((e) => e.lengthPct > 0)),
    [selectedStyles]
  )
  const currentBorderHeightPct: number | null =
    visibleHeightEdges.length > 0 && visibleHeightEdges.every((e) => e.lengthPct === visibleHeightEdges[0].lengthPct) ? visibleHeightEdges[0].lengthPct : null

  // §10.7.5's Bracket control — figure_cells.bracket_value, a plain top-level column (not inside
  // style_json), same "shared value shown, mixed -> neutral" convention as the borders fields above.
  const currentBracketValue: number | null =
    selectedCells.length > 0 && selectedCells.every((c) => (c.bracket_value ?? 0) === (selectedCells[0].bracket_value ?? 0)) ? (selectedCells[0].bracket_value ?? 0) : null
  // FE-1 (Prompt 308): the sides the Bracket icon shows - the painted edges of the first selected cell (brackets sit on painted lines), else the top edge
  const bracketIconEdges: Array<'top' | 'left' | 'bottom' | 'right'> = (() => {
    const first = selectedCells[0]
    if (!first) return ['top']
    const borders = parseCellStyle(first.style_json).borders
    const painted = (['top', 'left', 'bottom', 'right'] as const).filter((edge) => borders[edge].lengthPct > 0)
    return painted.length > 0 ? painted : ['top']
  })()

  // §10.7.5 — the shared write path for every border-editing control below (presets, and the
  // individual Style/Thickness/Colour field edits, and the Border length popup): one
  // applyCellStylePatches() IPC call, one mutateMany(), one undo step, regardless of how many
  // cells/edges a single user action touches.
  const applyBorderPatches = (patches: CellStylePatchEntry[]): void => {
    if (patches.length === 0) return
    void runPanelMutation(() => window.api.figurePanels.applyCellStylePatches(patches))
  }

  // **Bug fix, found via a real user report ("only top and bottom borders are displayed" on a crop
  // cell):** the raw selection KEYS only register the column a click landed on, not a merge's true
  // extent, so the preset algorithm works from the RESOLVED cells' own extents instead (column_span, and
  // since rev 193 row_span too), grown to whole merges exactly like Copy/Cut. That logic is the pure
  // planBorderPreset (shared/figureBorders.ts); `canBordersNow`'s disabled-check keeps using the stricter
  // raw-key `copyRectangle`, matching Copy/Merge cells.

  // §10.7.5's exact `applyBorderPreset` algorithm — per-cell edge-touching, using the merge-aware
  // `bordersBoundingBox` above (not the raw-key `copyRectangle`, see that box's own comment for
  // why). Builds each touched cell's FULL updated `borders` object (current borders spread, then
  // the preset's touched edges overlaid) — matches spec.md's own pseudocode shape exactly rather
  // than relying on json_patch's recursive-merge semantics to reconstruct untouched edges, so the
  // write's own JSON is self-contained and easy to reason about/debug independent of json_patch's
  // exact merge behaviour.
  const borderPresetPlan = (preset: BorderPresetKey): ReturnType<typeof planBorderPreset> => {
    const visibleCells = rows.flatMap((row) => (panel.cellsByRow.get(row.id) ?? []).filter((c) => isLayoutVisible(c, panel.groupsById)))
    const selectedWithRows = selectedCells.flatMap((cell) => {
      const rowIndex = rowIndexById.get(cell.row_id)
      return rowIndex === undefined ? [] : [{ cell, rowIndex }]
    })
    return copyRectangle
      ? planBorderPreset(preset, selectedWithRows, visibleCells, (c) => rowIndexById.get(c.row_id) ?? -1)
      : planBorderPresetForSelection(preset, selectedWithRows)
  }
  // Prompt 295 (B-3): a preset button's state over the edges it paints for this selection: on (every one painted), mixed (some), off.
  const borderPresetState = (preset: BorderPresetKey): 'on' | 'off' | 'mixed' => {
    if (preset === 'none' || selectedCells.length === 0) return 'off'
    let total = 0
    let painted = 0
    for (const { cell, edges } of borderPresetPlan(preset)) {
      const current = parseCellStyle(cell.style_json).borders
      for (const edge of ALL_BORDER_EDGES) {
        if (edges[edge] !== 'on') continue
        total++
        if (current[edge].lengthPct > 0) painted++
      }
    }
    return total === 0 || painted === 0 ? 'off' : painted === total ? 'on' : 'mixed'
  }
  // A pressed preset button removes exactly the edges it paints (lengthPct 0; the edge's style and tick mark stay), one undo step.
  const removeBorderPreset = (preset: BorderPresetKey): void => {
    const patches: CellStylePatchEntry[] = []
    for (const { cell, edges } of borderPresetPlan(preset)) {
      const currentBorders = parseCellStyle(cell.style_json).borders
      const patch: Partial<CellBorders> = {}
      for (const edge of ALL_BORDER_EDGES) if (edges[edge] === 'on' && currentBorders[edge].lengthPct > 0) patch[edge] = { ...currentBorders[edge], lengthPct: 0 }
      if (Object.keys(patch).length > 0) patches.push({ cellId: cell.id, patchJson: JSON.stringify({ borders: { ...currentBorders, ...patch } }) })
    }
    applyBorderPatches(patches)
  }
  const toggleBorderPreset = (preset: BorderPresetKey): void => {
    if (borderPresetState(preset) === 'on') removeBorderPreset(preset)
    else applyBorderPreset(preset)
  }
  const applyBorderPreset = (preset: BorderPresetKey): void => {
    if (selectedCells.length === 0) return
    const edgeStyle: CellBorderEdge = {
      lengthPct: 100,
      dashed: currentBorderDashed === true,
      color: currentBorderColor ?? DEFAULT_CELL_STYLE.borders.top.color,
      thickness: currentBorderThickness ?? DEFAULT_CELL_STYLE.borders.top.thickness
    }
    const noEdge: CellBorderEdge = { lengthPct: 0, dashed: false, color: '#000000', thickness: 1 }

    const patches: CellStylePatchEntry[] = []
    const plan = borderPresetPlan(preset)
    for (const { cell, edges } of plan) {
      const currentBorders = parseCellStyle(cell.style_json).borders
      const patch: Partial<CellBorders> = {}
      for (const edge of ['top', 'left', 'bottom', 'right'] as const) {
        const mode = edges[edge]
        if (mode) patch[edge] = mode === 'on' ? edgeStyle : noEdge
      }
      if (Object.keys(patch).length === 0) continue
      patches.push({ cellId: cell.id, patchJson: JSON.stringify({ borders: { ...currentBorders, ...patch } }) })
    }
    applyBorderPatches(patches)
  }

  // §10.7.5's individual Style/Thickness/Colour field edits — apply ONLY to each selected cell's
  // OWN already-visible (lengthPct > 0) edges, never creating a border where lengthPct == 0 (that's
  // exclusively a preset button's or the Border length popup's job, both of which set lengthPct
  // explicitly). `patchFor` receives each visible edge's current value and returns its replacement —
  // one shared helper for all three fields (dashed/thickness/color) rather than three near-identical
  // copies of the same per-cell/per-edge loop.
  const ALL_BORDER_EDGES = ['top', 'left', 'bottom', 'right'] as const

  // `edges` restricts which of a cell's 4 edges this field edit even considers — Style/Thickness/
  // Colour apply uniformly to all 4 (still only the already-visible ones), but the Width %/Height %
  // controls below only ever touch the TWO edges their own axis actually governs (top+bottom for
  // Width, since those edges run ALONG the cell's width; left+right for Height).
  const applyBorderFieldEdit = (edges: readonly ('top' | 'left' | 'bottom' | 'right')[], patchFor: (edge: CellBorderEdge) => CellBorderEdge, includeTickOnly = false): void => {
    const patches: CellStylePatchEntry[] = []
    for (const cell of selectedCells) {
      const currentBorders = parseCellStyle(cell.style_json).borders
      const patch: Partial<CellBorders> = {}
      for (const edge of edges) {
        if (currentBorders[edge].lengthPct > 0 || (includeTickOnly && currentBorders[edge].tick)) patch[edge] = patchFor(currentBorders[edge])
      }
      if (Object.keys(patch).length === 0) continue
      patches.push({ cellId: cell.id, patchJson: JSON.stringify({ borders: { ...currentBorders, ...patch } }) })
    }
    applyBorderPatches(patches)
  }
  const setBorderDashed = (dashed: boolean): void => applyBorderFieldEdit(ALL_BORDER_EDGES, (e) => ({ ...e, dashed }), true)
  const setBorderThickness = (thickness: number): void => applyBorderFieldEdit(ALL_BORDER_EDGES, (e) => ({ ...e, thickness }), true)
  const setBorderColor = (color: string): void => applyBorderFieldEdit(ALL_BORDER_EDGES, (e) => ({ ...e, color }), true)
  // Tick marks (an edge's own optional tick, independent of its line). Each glyph targets the SELECTION's outer edge on its side —
  // the same cells and edges the Top / Bottom / Left / Right border presets use (merged blocks included) — and ticks are written
  // as a small merge patch of just that edge's `tick` key (null removes it), so lines, colours and everything else are untouched.
  // One click = one applyCellStylePatches = one undo step.
  const tickTargetsFor = (edges: readonly ('top' | 'left' | 'bottom' | 'right')[]): Array<{ cell: FigureCellRow; edge: 'top' | 'left' | 'bottom' | 'right'; tick: BorderTick | undefined }> => {
    const visibleCells = rows.flatMap((row) => (panel.cellsByRow.get(row.id) ?? []).filter((c) => isLayoutVisible(c, panel.groupsById)))
    const selectedWithRows = selectedCells.flatMap((cell) => {
      const rowIndex = rowIndexById.get(cell.row_id)
      return rowIndex === undefined ? [] : [{ cell, rowIndex }]
    })
    const targets: Array<{ cell: FigureCellRow; edge: 'top' | 'left' | 'bottom' | 'right'; tick: BorderTick | undefined }> = []
    for (const edge of edges) {
      for (const planned of planBorderPreset(edge, selectedWithRows, visibleCells, (c) => rowIndexById.get(c.row_id) ?? -1)) {
        if (planned.edges[edge] === 'on') targets.push({ cell: planned.cell, edge, tick: parseCellStyle(planned.cell.style_json).borders[edge].tick ?? undefined })
      }
    }
    return targets
  }
  const applyTickPatches = (entries: Array<{ cell: FigureCellRow; edge: 'top' | 'left' | 'bottom' | 'right'; tick: BorderTick | null }>): void => {
    const byCell = new Map<string, Record<string, { tick: BorderTick | null }>>()
    for (const { cell, edge, tick } of entries) byCell.set(cell.id, { ...byCell.get(cell.id), [edge]: { tick } })
    applyBorderPatches([...byCell].map(([cellId, borders]) => ({ cellId, patchJson: JSON.stringify({ borders }) })))
  }
  // The glyph's state over its targeted edges: on (all have a tick), off (none), mixed.
  const tickGlyphState = (edge: 'top' | 'left' | 'bottom' | 'right'): 'on' | 'off' | 'mixed' => {
    const targets = tickTargetsFor([edge])
    const withTick = targets.filter((t) => t.tick).length
    return withTick === 0 ? 'off' : withTick === targets.length ? 'on' : 'mixed'
  }
  // Click: remove the ticks when every targeted edge has one, otherwise give every targeted edge one (an existing tick keeps its length).
  const toggleTickMark = (edge: 'top' | 'left' | 'bottom' | 'right'): void => {
    const targets = tickTargetsFor([edge])
    if (targets.length === 0) return
    if (targets.every((t) => t.tick)) applyTickPatches(targets.map((t) => ({ cell: t.cell, edge: t.edge, tick: null })))
    else applyTickPatches(targets.map((t) => ({ cell: t.cell, edge: t.edge, tick: t.tick ?? { lengthPx: TICK_DEFAULT_LENGTH_PX } })))
  }
  // The Length stepper: every existing tick on the selection's outer edges. A tick has no zero length (that would be nothing to
  // draw), so stepping through 0 jumps to the other direction (+-1).
  const tickLengthInfo = (): { count: number; length: number | null } => {
    const ticked = tickTargetsFor(ALL_BORDER_EDGES).filter((t) => t.tick)
    const first = ticked[0]?.tick?.lengthPx
    return { count: ticked.length, length: ticked.length > 0 && ticked.every((t) => t.tick?.lengthPx === first) ? (first ?? null) : null }
  }
  const setTickLength = (lengthPx: number): void => {
    const ticked = tickTargetsFor(ALL_BORDER_EDGES).filter((t) => t.tick)
    if (ticked.length === 0) return
    const previous = tickLengthInfo().length ?? TICK_DEFAULT_LENGTH_PX
    const next = lengthPx === 0 ? (previous > 0 ? -1 : 1) : lengthPx
    applyTickPatches(ticked.map((t) => ({ cell: t.cell, edge: t.edge, tick: { lengthPx: next } })))
  }
  // §10.7.5 — text colour. Same "shared value shown, mixed -> null" convention as font-family;
  // the shared ColorPicker (§3.3.1) applies it through setTextColor.
  const currentTextColor = cellSelectionRange && editingCellAmbient
    ? selectionColor(editingStyleRanges, cellSelectionRange.start, cellSelectionRange.end, editingCellAmbient)
    : selectedStyles.length > 0 && selectedStyles.every((s) => s.color === selectedStyles[0].color)
      ? selectedStyles[0].color
      : null
  // null = mixed colours (the picker then applies whatever is chosen, even a colour equal to the first cell's).
  const setTextColor = (color: string): void => applyCellFormat({ color }, { color }, ['color'])
  // §10.7.10 — cell fill colour. The shared value when every selected cell agrees on a fill, null for no fill / mixed.
  const currentFillColor = selectedCells.length > 0 && selectedStyles.every((s) => s.fillColor === selectedStyles[0].fillColor)
    ? selectedStyles[0].fillColor
    : null
  const setFillColor = (color: string): void => applyStylePatch({ fillColor: color })
  // A JSON null removes the stored key (RFC 7396), so the cell is back to "no fill", exactly like a cell never filled.
  const clearFillColor = (): void => applyStylePatch({ fillColor: null })
  // Post-launch addition, per explicit user request — a more discoverable, bulk-across-the-
  // selection equivalent of the per-edge `Border length` popup (§10.7.5's own secondary,
  // one-cell-at-a-time control, still available unchanged below). "Width %" governs the two edges
  // that run ALONG the cell's width (top/bottom — 100% = the full column width, e.g. 40px);
  // "Height %" governs the two that run along its height (left/right). Same "only already-visible
  // edges, never creates a new border" convention as Style/Thickness/Colour.
  const setBorderWidthPct = (lengthPct: number): void => applyBorderFieldEdit(['top', 'bottom'], (e) => ({ ...e, lengthPct }))
  const setBorderHeightPct = (lengthPct: number): void => applyBorderFieldEdit(['left', 'right'], (e) => ({ ...e, lengthPct }))

  const applyBracketValue = (bracketValue: number): void => {
    if (selectedCells.length === 0) return
    void runPanelMutation(() => window.api.figurePanels.updateBracketValues(selectedCells.map((c) => c.id), bracketValue))
  }

  // Where a column-strip drag should actually start from: if the clicked column is part of a
  // CONTIGUOUS multi-column selection, the whole selected range moves together (multi-column
  // reorder); otherwise just that one column.
  //
  // Bug found via testing: selecting a whole ROW (the row-axis-strip click above) touches every
  // column incidentally, so selectedColumnIndices ends up containing ALL column indices too — this
  // function then misread that as "the user has every column selected as columns," expanding a
  // plain column click into a full-grid selection. The `selectedCells.size` check below is what
  // actually distinguishes the two: a genuine selection of N whole columns has exactly
  // rows.length * N cells; a whole-row selection has only columnCount cells, however many distinct
  // column indices it happens to touch.
  //
  // No longer auto-expands to swallow a merged cell the clicked column happens to fall inside —
  // that used to be the only way to drag a merge (grab any column inside it, the whole span moved
  // together), but it also made it impossible to move a single column THROUGH a merge's interior
  // while leaving the merge itself in place, which is now an explicit requirement. reorderColumn
  // (figurePanelRepository.ts) is the real authority on whether a given move is valid: it protects
  // a merge that fully contains both the moved range and the destination (leaves it completely
  // untouched — same column_start/span), and rejects (surfaced as a toast by this drag's own
  // onPointerUp .then() below) anything that would genuinely split one. To move an entire merge as
  // one block, select its full column range first (shift-click its first and last header) — that
  // already reaches the "the merge IS the moved block" case, unaffected by this change.
  const columnDragRangeAt = (colIndex: number): { start: number; end: number } => {
    let start = colIndex
    let end = colIndex + 1
    if (selectedColumnIndices.has(colIndex)) {
      const sorted = [...selectedColumnIndices].sort((a, b) => a - b)
      const isContiguous = sorted[sorted.length - 1] - sorted[0] + 1 === sorted.length
      const isGenuineColumnSelection = selection.selectedCells.size === rows.length * sorted.length
      if (isContiguous && isGenuineColumnSelection) {
        start = sorted[0]
        end = sorted[sorted.length - 1] + 1
      }
    }
    return { start, end }
  }

  // Row 40: was a stale, non-row_span-aware duplicate of figureLayout.ts's own cellAt (only
  // checked the ONE row's own cellsByRow bucket, so a vertical merge's non-primary rows always
  // resolved null since the primary physically lives in an earlier row's row_id). Routed through
  // the shared, row_span-aware lookup instead — same one cellsForSelection already uses, so
  // double-click-to-edit, both drag-and-drop-into-cell handlers, the crop-browser highlight
  // lookup, and the right-click menu's clickedCell all agree with Merge/Delete on which cell
  // occupies a given (row, column) slot.
  const cellAt = (rowIndex: number, colIndex: number): FigureCellRow | null => {
    const allLayoutVisibleCells = rows.flatMap((row) => (panel.cellsByRow.get(row.id) ?? []).filter((c) => isLayoutVisible(c, panel.groupsById)))
    return sharedCellAt(rowIndex, colIndex, allLayoutVisibleCells, rowIndexOf)
  }

  // §10.4's insertion write — a single-cell mutate(), reused by every insertion entry point (a
  // direct grid click on an empty cell, `Set image`, drag-and-drop from the crop browser, and the
  // click-cell-then-click-crop flow, all below). Post-launch addition: every one of these now also
  // deselects the crop browser's own selection afterward (`onExitCropInsertion`) — inserting a
  // crop is a one-shot action per user request, not an implicit "stay armed for the next cell"
  // mode. P53 adds one deliberately narrow distinction: the crop-browser drop route passes
  // `autoProteinLabelNameSource: 'protein'`, so only its auto-created protein label skips the
  // normal entry_name fallback; every other insertion route leaves it undefined.
  const insertCropIntoCell = (cell: FigureCellRow, annotationId: string, autoProteinLabelNameSource?: 'protein'): void => {
    if (!layout) return
    const rect = cellPixelRect(cell, layout, rowIndexOf(cell))
    void runPanelMutation(() => window.api.figurePanels.insertCrop(cell.id, annotationId, rect.width, autoProteinLabelNameSource))
    onExitCropInsertion()
  }

  // §10.4.1 — direct image input into an empty cell (drag-and-drop/clipboard paste), both
  // funneling through the SAME main-process commitExternalImageIntoCell (figurePanelRepository.ts)
  // — a real images row through the ordinary upload pipeline -> a whole-image rectangle annotation
  // -> insertCropIntoCell's own writes, one undo step for the whole thing. Surfaces the existing
  // "Unsupported file type." rejection (or any other failure) as a toast, same OkOrError
  // convention as every other rejectable mutation in this file.
  const commitExternalImageIntoCellHandler = (cell: FigureCellRow, source: { kind: 'file'; path: string } | { kind: 'buffer'; buffer: ArrayBuffer }): void => {
    if (!layout) return
    const rect = cellPixelRect(cell, layout, rowIndexOf(cell))
    void runPanelMutation(() => window.api.figurePanels.commitExternalImageIntoCell(cell.id, source, rect.width)).then((result) => {
      if (!result.ok && result.error) showToast(result.error, 'error')
    })
  }

  // §10.4.1 — Ctrl/Cmd+V into an empty cell: reads the OS clipboard (main-process-only,
  // read-only IPC), silently no-ops if it's empty (same convention as cellClipboard-empty paste),
  // otherwise decodes the returned PNG bytes into a data URL for the confirmation modal's own
  // preview — reusing the SAME bytes for the actual commit on confirm rather than reading the
  // clipboard a second time.
  const beginClipboardImagePaste = async (cell: FigureCellRow): Promise<void> => {
    const buffer = await window.api.export.readClipboardImage()
    if (!buffer) return
    const previewDataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result as string)
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(new Blob([buffer], { type: 'image/png' }))
    })
    setPasteImageState({ cell, buffer, previewDataUrl })
  }

  // Post-launch addition — the REVERSE insertion order from the existing "select crop, then click
  // cell" flow: tap an empty cell to select it first, then click a crop card. Fires whenever
  // `selectedCropAnnotationId` changes (a fresh crop pick) while exactly one empty cell is
  // currently selected. Clicking the SAME already-selected crop again is a no-op (the prop value
  // doesn't change), and insertion immediately clears the crop selection (onExitCropInsertion
  // inside insertCropIntoCell), so this can only insert once per crop pick, never repeatedly.
  useEffect(() => {
    if (!selectedCropAnnotationId) return
    if (selectedCells.length === 1 && selectedCells[0].content_type === 'empty') {
      insertCropIntoCell(selectedCells[0], selectedCropAnnotationId)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCropAnnotationId])

  // §4.2/§8.4.1's insertion write — single-cell mutate(), same shape/precedent as insertCropIntoCell
  // above. Reachable only via the context-menu items below, all gated on an empty target cell
  // (§8.4.1's own "gains two new items on an EMPTY cell" — narrower than `Set image`'s, which can
  // overwrite an already-populated cell). `markSide` (post-launch fix, boundAnnotationCell.ts)
  // only matters for an MW-label ('right') insertion — which of the crop's two physical edges to
  // pull marks from.
  const insertBoundAnnotationCell = (
    cell: FigureCellRow,
    annotationId: string,
    sideRelativeToImage: 'left' | 'right',
    markSide?: 'left' | 'right',
    replaceContents = false
  ): void => {
    void runPanelMutation(() => window.api.figurePanels.insertBoundAnnotationCell(cell.id, annotationId, sideRelativeToImage, markSide, replaceContents))
  }

  const requestBoundAnnotationInsertion = (
    cell: FigureCellRow,
    annotationId: string,
    sideRelativeToImage: 'left' | 'right',
    markSide: 'left' | 'right' | undefined,
    labelKind: 'MW label' | 'protein-name label'
  ): void => {
    if (cell.content_type === 'empty' && cell.cell_shape_type === null) {
      insertBoundAnnotationCell(cell, annotationId, sideRelativeToImage, markSide)
      return
    }
    setBoundAnnotationReplacement({ cell, annotationId, sideRelativeToImage, markSide, labelKind })
  }

  // §6.6/§10.1.1 — rendering a cell's crop content is async (bitmap decode over IPC), so it's
  // prefetched here into a Map the synchronous canvas draw effect below just reads from; the
  // rendition (preview.jpg) cache lives in a ref so it persists across renders/cells without
  // itself triggering a redraw when it's populated.
  const renditionCacheRef = useRef<RenditionCache>(new Map())
  const [cellBitmaps, setCellBitmaps] = useState<Map<string, OffscreenCanvas>>(new Map())
  // Prompt 256 (RS-2): crop cells whose image is missing its stored original - drawn as `Stored file missing` (before, one such cell stopped the whole prefetch
  // and every crop cell of the figure stayed blank)
  const [missingCells, setMissingCells] = useState<ReadonlySet<string>>(new Set())
  // §10.5 — the resolved source image per annotation, stashed here (as a side effect of the
  // prefetch below) so a handle-drag's mousedown can start immediately without its own IPC round
  // trip; every crop cell's bitmap is already resolved by the time its handles are interactive
  // (handles only show on an already-rendered crop cell, singleSelectedCropCell below), so this is
  // populated by the same pass that resolves it for rendering, not a second lookup.
  const sourceImagesRef = useRef<Map<string, ImageRow>>(new Map())
  const lockSourceChangedNoticePanelRef = useRef<string | null>(null)
  // UI-37 (Prompt 173): My Figures stays mounted while Import and Label edits an image; an `images` change bumps this so the prefetch below re-resolves the source rows
  // (an unlocked figure always shows its images' current Min / Max / Gamma / Invert).
  const [sourcesTick, setSourcesTick] = useState(0)
  useEffect(() => subscribeFigureSources(subscribeDataChanged, () => setSourcesTick((tick) => tick + 1)), [])

  const cropCells = useMemo(() => {
    const result: FigureCellRow[] = []
    for (const cells of panel.cellsByRow.values()) {
      for (const cell of cells) {
        if (cell.content_type === 'crop' && isLayoutVisible(cell, panel.groupsById)) result.push(cell)
      }
    }
    return result
  }, [panel.cellsByRow, panel.groupsById])

  useEffect(() => {
    if (!layout || cropCells.length === 0) {
      setCellBitmaps(new Map())
      setMissingCells(new Set())
      return
    }
    let cancelled = false
    void (async () => {
      const updates = new Map<string, OffscreenCanvas>()
      const missing = new Set<string>()
      for (const cell of cropCells) {
        try {
          const sourceImage = await window.api.cropBrowser.resolveSourceImage(cell.crop_annotation_id!)
          if (cancelled) return
          if (!sourceImage) continue
          sourceImagesRef.current.set(cell.crop_annotation_id!, sourceImage)
          const rect = cellPixelRect(cell, layout, rowIndexOf(cell))
          const snapshot = lockSnapshots[cell.id]
          if (snapshot && snapshot.content_hash !== sourceImage.content_hash && lockSourceChangedNoticePanelRef.current !== panelId) {
            lockSourceChangedNoticePanelRef.current = panelId
            showToast('Source image changed since this figure was locked.', 'error')
          }
          const bitmap = await getOrRenderFigureCellBitmap(cell, sourceImage, rect.width, renditionCacheRef.current, snapshot)
          if (cancelled) return
          updates.set(cell.id, bitmap)
        } catch {
          // one unreadable source never blanks the other cells; a missing stored original is said in the cell
          const sourceId = sourceImagesRef.current.get(cell.crop_annotation_id!)?.id
          if (sourceId && (await window.api.restore.storedFileMissing(sourceId).catch(() => false))) missing.add(cell.id)
          if (cancelled) return
        }
      }
      if (cancelled) return
      setCellBitmaps(() => updates)
      setMissingCells(missing)
    })()
    return () => {
      cancelled = true
    }
    // UI-37 (Prompt 173): `sourcesTick` - an image edited elsewhere (display numbers, Invert, Auto, Reset, their undo / redo) re-resolves every source row here; the cache key
    // holds the display numbers, so only the cells whose image changed re-render.
    // `layout` is deliberately excluded — it's a plain (non-memoized) object recomputed every
    // render, so depending on it would re-run this IPC-driven prefetch on every unrelated
    // re-render (e.g. hover-state changes from mouse movement). `cropCells` already changes
    // identity on every contents refetch that could actually affect cellWidthPx (merges, column
    // resizes, insert/delete all refetch `contents`), so it alone is the correct trigger; `layout`
    // is only read for its current value once this effect is already running.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cropCells, lockSnapshots, panelId, sourcesTick])

  // §4.2/§8.4.1 — a bound-annotation cell's render data (protein-target text, or the resolved
  // pointer/label set) is async (resolveBoundAnnotation is an IPC call, deriving live from
  // mark/annotation data), so it's prefetched here into a Map the synchronous draw effect below
  // just reads from — the exact same "prefetch effect -> plain Map -> synchronous draw pass reads
  // it, drawing nothing until resolved" convention the crop-bitmap prefetch above already uses.
  //
  // **Keyed by the label cell's OWN id, not `annotationId:markSide` (post-launch fix — see
  // figurePanelRepository.ts's resolveBoundAnnotation `frameOverride` comment for the full story).
  // Used to be deduped by annotationId:markSide alone (several bound cells can legitimately
  // reference the same crop), but resolution now also depends on WHICH figure cell's own frame
  // governs this particular label cell — two label cells can share an annotationId+markSide yet
  // resolve differently if their governing crops have diverged frames. Keying by cellId is simply
  // correct or every case; the small loss of cross-cell dedup for the common "two labels, same
  // crop, same untouched frame" case is negligible next to that.
  const [boundAnnotationData, setBoundAnnotationData] = useState<Map<string, ResolvedBoundAnnotation>>(new Map())

  const boundCellRefs = useMemo(() => {
    const refs = new Map<string, { annotationId: string; markSide: 'left' | 'right' | undefined; frameOverride?: MwFrameOverride }>()
    for (const cells of panel.cellsByRow.values()) {
      for (const cell of cells) {
        if (cell.content_type !== 'text' || cell.text_value === null || !isLayoutVisible(cell, panel.groupsById)) continue
        const boundRef = tryParseBoundAnnotationJson(cell.text_value)
        if (boundRef === null) continue
        // MW-label ('right') cells only — a protein-target ('left') cell's text is unaffected by
        // any crop's frame, so no adjacency lookup is needed for it.
        let frameOverride: MwFrameOverride | undefined
        if (boundRef.sideRelativeToImage === 'right' && layout) {
          const labelSide = boundRef.labelSide ?? boundRef.markSide ?? 'right'
          const cropCell = findGoverningCropCell(cell, cells, boundRef.annotationId, labelSide)
          if (cropCell && cropCell.crop_frame_json !== null && cropCell.frame_height_px !== null) {
            const cropWidth = cellPixelRect(cropCell, layout, rowIndexOf(cropCell)).width
            frameOverride = { frame: JSON.parse(cropCell.crop_frame_json) as CropFrame, frameHeightPx: cropCellHeightPx(cropCell, cropWidth)!, cellWidthPx: cropWidth }
          }
        }
        refs.set(cell.id, { annotationId: boundRef.annotationId, markSide: boundRef.markSide, frameOverride })
      }
    }
    return refs
    // `layout` deliberately excluded — same reasoning as the crop-bitmap prefetch effect above
    // (a plain, non-memoized object recomputed every render; cellWidthPx only meaningfully changes
    // when column widths/merges change, which already invalidates panel.cellsByRow).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panel.cellsByRow, panel.groupsById])

  useEffect(() => {
    if (boundCellRefs.size === 0) {
      setBoundAnnotationData(new Map())
      return
    }
    let cancelled = false
    void (async () => {
      const updates = new Map<string, ResolvedBoundAnnotation>()
      for (const [cellId, { annotationId, markSide, frameOverride }] of boundCellRefs) {
        const resolved = await window.api.figurePanels.resolveBoundAnnotation(annotationId, markSide, frameOverride)
        if (cancelled) return
        if (resolved) updates.set(cellId, resolved)
      }
      if (cancelled) return
      setBoundAnnotationData(updates)
    })()
    return () => {
      cancelled = true
    }
  }, [boundCellRefs])

  // §10.5 — begins a live alignment-handle drag: snapshots everything the mousemove/mouseup
  // handlers need into alignmentDragRef so per-frame work never touches React state or re-derives
  // layout. Mirrors §10.5's own "dragStartFrame = clone(...), no DB write yet" — purely in-memory
  // until mouseup.
  const beginAlignmentDrag = (cell: FigureCellRow, handle: 'left' | 'right', rowIndex: number, startX: number, startY: number, demo = false): void => {
    if (!layout || cell.crop_frame_json === null || cell.frame_height_px === null) return
    const sourceImage = sourceImagesRef.current.get(cell.crop_annotation_id!)
    if (!sourceImage) return // defensive only — handles don't show until the cell's already rendered once
    const frame = JSON.parse(cell.crop_frame_json) as CropFrame
    const rect = cellPixelRect(cell, layout, rowIndex)

    // §4.2/§8.4.1 — find any MW-label neighbor cell(s) this crop governs (findGoverningCropCell's
    // own adjacency check, walked from crop -> label instead of label -> crop), so their markers
    // can be live-redrawn in lockstep with this drag (redrawCellLive below) instead of staying
    // frozen at their pre-drag positions until the drag commits.
    const row = rows[rowIndex]
    const rowCells = row ? (panel.cellsByRow.get(row.id) ?? []) : []
    const labelTargets: AlignmentDragLabelTarget[] = []
    for (const neighbor of rowCells) {
      if (neighbor.content_type !== 'text' || neighbor.text_value === null) continue
      const boundRef = tryParseBoundAnnotationJson(neighbor.text_value)
      if (!boundRef || boundRef.sideRelativeToImage !== 'right') continue
      const labelSide = boundRef.labelSide ?? boundRef.markSide ?? 'right'
      const governingCrop = findGoverningCropCell(neighbor, rowCells, boundRef.annotationId, labelSide)
      if (!governingCrop || governingCrop.id !== cell.id) continue
      labelTargets.push({ cell: neighbor, rect: cellPixelRect(neighbor, layout, rowIndex), markSide: boundRef.markSide ?? 'right', labelSide, room: contents ? mwUnitRoom(neighbor, rowIndex, rows, contents.panel) : { above: 0, below: 0 } })
    }

    alignmentDragRef.current = {
      cell,
      handle,
      dragStartScreen: { x: startX, y: startY },
      dragStartFrame: frame,
      previewFrame: frame,
      frameHeightPx: cropCellHeightPx(cell, rect.width)!,
      cellWidthPx: rect.width,
      sourceImage,
      rect,
      rowTop: rect.y,
      rowHeight: rect.height,
      verticalAlign: parseCellStyle(cell.style_json).verticalAlign,
      renderSeq: 0,
      mwMarks: [],
      labelTargets,
      demo
    }
    setIsAlignmentDragInProgress(true)

    // Async, resolved once per drag gesture (not per mousemove frame) — a real IPC round trip, so
    // the very first few live-preview frames simply skip label redraw until it lands (same
    // "drawing nothing until it resolves" convention every other async prefetch in this file uses).
    // Scoped to THIS image only (not the full cross-image-set sharing §8.5/resolveBoundAnnotation's
    // committed-render path does) — a deliberate simplification for a live, in-progress preview;
    // the steady-state render after commit still resolves the fully correct, image-set-aware set.
    if (labelTargets.length > 0) {
      void window.api.mwMarks.list(sourceImage.id).then((markRows) => {
        const current = alignmentDragRef.current
        if (!current || current.cell.id !== cell.id) return // drag already ended/changed target
        current.mwMarks = markRows.map((m) => ({ id: m.id, position: { x: m.position_x, y: m.position_y }, valueKda: m.value_kda, unit: m.value_unit }))
      })
    }
  }

  // §10.5.1's live preview — one targeted redraw of just the dragged cell's own row band,
  // self-contained (own save/scale/translate/restore) since this runs from a mousemove handler
  // well after the main draw effect's own transform has already been popped for that render pass
  // (§10.1.1's "ctx assumed to already have the scale active" note describes the model, not a
  // transform that can literally stay open across separate browser event-loop turns). Async per
  // §10.1.1's "Async bitmap prefetch" note — renderFigureCellFrameForEditor is a real IPC-backed
  // decode, not a synchronous call, even though it resolves near-instantly here since the
  // rendition bitmap is already warm in renditionCacheRef from the cell's normal (non-drag)
  // render. `renderSeq` drops a stale resolution if a LATER mousemove already superseded this one.
  const redrawCellLive = async (drag: AlignmentDragState, previewFrame: CropFrame, seq: number): Promise<void> => {
    const bitmap = await renderFigureCellFrameForEditor(drag.sourceImage, previewFrame, drag.cellWidthPx, drag.frameHeightPx, renditionCacheRef.current)
    if (alignmentDragRef.current !== drag || drag.renderSeq !== seq) return // superseded or drag already ended
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!ctx) return
    ctx.save()
    ctx.scale(renderScale, renderScale)
    ctx.translate(GRID_ORIGIN, GRID_ORIGIN)
    ctx.clearRect(drag.rect.x, drag.rowTop, drag.rect.width, drag.rowHeight)
    ctx.fillStyle = FIGURE_PAGE_FILL // UI-14: the cleared cell is the white page again
    ctx.fillRect(drag.rect.x, drag.rowTop, drag.rect.width, drag.rowHeight)
    ctx.fillStyle = withAlpha(chrome.accent, 0.15) // the cell stays selected for the whole drag
    ctx.fillRect(drag.rect.x, drag.rowTop, drag.rect.width, drag.rowHeight)
    const drawY = drag.rowTop + verticalOffsetFor(drag.verticalAlign, drag.rowHeight, drag.frameHeightPx)
    ctx.drawImage(bitmap, drag.rect.x, drawY, drag.cellWidthPx, drag.frameHeightPx)
    drawCellBordersPlain(ctx, drag.rect, drag.rowTop, drag.rowHeight)
    // Handle glyphs never move mid-drag — the cell's own screen edges are the fixed "window"
    // (§10.5) — so they're redrawn at the same fixed position every frame, computed directly
    // rather than via alignmentHandlePositionsFor (which re-parses crop_frame_json; unnecessary
    // here since drag.rect/drawY/frameHeightPx already ARE that computation's inputs).
    const midY = drawY + drag.frameHeightPx / 2
    if (layout) drawAlignmentGuides(ctx, drag.cell, layout.columnX, drag.rect, drag.rowTop, drag.rowHeight, midY)
    drawAlignmentHandleGlyph(ctx, drag.rect.x, midY)
    drawAlignmentHandleGlyph(ctx, drag.rect.x + drag.rect.width, midY)

    // §4.2/§8.4.1 — live-track any MW-label neighbor's markers against the IN-PROGRESS
    // `previewFrame` (not yet committed to crop_frame_json) — found via a real user report: moving
    // an alignment handle up/down should visibly move the markers, and moving it inward/outward
    // should visibly rescale their spacing, exactly like the crop content itself does. Reuses
    // frameToRectangleGeometry (figureCellFrame.ts) to feed the live frame into the SAME
    // marksForCropSide pipeline the steady-state committed render uses (via resolveBoundAnnotation's
    // frameOverride) — one geometry model, not two.
    if (drag.mwMarks.length > 0 && drag.labelTargets.length > 0 && contents) {
      const geometry = frameToRectangleGeometry(previewFrame, drag.frameHeightPx, drag.cellWidthPx)
      const cropCandidate: MwMarkCropCandidate[] = [{ id: drag.cell.crop_annotation_id ?? drag.cell.id, tool: 'rectangle', geometry }]
      for (const target of drag.labelTargets) {
        const matches = marksForCropSide(drag.mwMarks, cropCandidate, cropCandidate[0].id, target.markSide)
        // the unit above or below the labels may stand in the gap between the rows (FU-4): cleared too, less the border pixel of the neighbouring row
        const clearTop = drag.rowTop - Math.max(0, target.room.above - 1)
        const clearHeight = drag.rowTop + drag.rowHeight + Math.max(0, target.room.below - 1) - clearTop
        ctx.clearRect(target.rect.x, clearTop, target.rect.width, clearHeight)
        ctx.fillStyle = FIGURE_PAGE_FILL
        ctx.fillRect(target.rect.x, clearTop, target.rect.width, clearHeight)
        if (!hideGridlines) drawCellBordersPlain(ctx, target.rect, drag.rowTop, drag.rowHeight)
        drawMwLabels(
          ctx,
          target.cell,
          matches.map((m) => ({ valueKda: m.valueKda, unit: m.unit, frac: m.frac })),
          { ...target.rect, y: drag.rowTop, height: drag.rowHeight },
          target.room,
          contents.panel,
          target.labelSide
        )
      }
    }
    ctx.restore()
  }

  // §10.5's mousemove handler — direct cursor-tracking, decomposed unconditionally from one
  // continuous (deltaX, deltaY) vector into rotation + zoom every frame (never a mode switch).
  const updateAlignmentDrag = (logicalX: number, logicalY: number): void => {
    const drag = alignmentDragRef.current
    if (!drag) return
    const deltaX = logicalX - drag.dragStartScreen.x
    const deltaY = logicalY - drag.dragStartScreen.y
    const previewFrame = computeAlignmentPreviewFrame(drag.dragStartFrame, drag.handle, drag.cellWidthPx, deltaX, deltaY)
    drag.previewFrame = previewFrame
    drag.renderSeq += 1
    void redrawCellLive(drag, previewFrame, drag.renderSeq)
  }

  // §10.5.1's mouseup commit + the §8.3.2-precedent optimistic-update fix (see useAnnotations.ts's
  // updateGeometry): render+cache the FINAL bitmap ourselves, under the exact same cache key
  // getOrRenderFigureCellBitmap will compute once the refetch lands (cell id + the new
  // crop_frame_json + frame_height_px + sourceImage.last_edited_at, all unchanged here except the
  // frame), and only THEN flip isAlignmentDragInProgress — so the one re-render that swaps from
  // the live-drag canvas draw back to the ordinary cellBitmaps-driven draw already has the correct
  // bitmap in hand. No separate "local preview cache" data structure was needed beyond this:
  // cellBitmaps (already state, from Prompt 14) IS that authoritative local cache, and this just
  // writes the committed value into it ahead of the round trip, mirroring updateGeometry's
  // synchronous local-state patch before its `await`.
  const commitAlignmentDrag = (drag: AlignmentDragState): void => {
    const finalFrameJson = JSON.stringify(drag.previewFrame)
    const patchedCell: FigureCellRow = { ...drag.cell, crop_frame_json: finalFrameJson }
    void getOrRenderFigureCellBitmap(patchedCell, drag.sourceImage, drag.cellWidthPx, renditionCacheRef.current)
      .then((bitmap) => {
        setCellBitmaps((prev) => new Map(prev).set(drag.cell.id, bitmap))
        setIsAlignmentDragInProgress(false)
      })
      .catch(() => setIsAlignmentDragInProgress(false)) // defensive only — don't strand the UI in "dragging" visuals if the render fails
    void runPanelMutation(() => window.api.figurePanels.updateCropFrame(drag.cell.id, finalFrameJson))
  }

  // §10.5.2 (rev 237) - height-handle drag. Geometry is the pure computeHeightHandleFrame; this only wires it to the grid. The preview patches the cached figure
  // contents (cell frame + height, and the row's manual height by the same rule), so the ordinary render path recomputes the WHOLE layout and repaints every row
  // below; the cell's bitmap is rendered (through the shared render cache) for the preview frame first, and both are applied together so the grid never shows
  // a stretched stale bitmap. Pointer positions are cumulative from mousedown in zoom-corrected logical px (gridLocalXY), as in §10.5.
  const beginHeightDrag = (hit: { cell: FigureCellRow; edge: HeightEdge; rowIndex: number }, startY: number): void => {
    const { cell } = hit
    if (!layout || isLocked || cell.crop_frame_json === null || cell.frame_height_px === null || cell.row_span > 1) return
    const sourceImage = sourceImagesRef.current.get(cell.crop_annotation_id!)
    const row = rows[hit.rowIndex]
    if (!sourceImage || !row) return
    heightDragRef.current = {
      cell,
      row,
      rowIndex: hit.rowIndex,
      edge: hit.edge,
      startY,
      startFrame: JSON.parse(cell.crop_frame_json) as CropFrame,
      startHeight: cropCellHeightPx(cell, cellPixelRect(cell, layout, hit.rowIndex).width)!,
      cellWidthPx: cellPixelRect(cell, layout, hit.rowIndex).width,
      sourceImage,
      pendingY: null,
      raf: null,
      seq: 0,
      applied: false
    }
    setIsHeightDragInProgress(true)
    const scroller = gridScrollRef.current
    const canvas = canvasRef.current
    if (scroller && canvas) {
      const scrollRect = scroller.getBoundingClientRect()
      const canvasRect = canvas.getBoundingClientRect()
      setHeightDragPin({ left: canvasRect.left - scrollRect.left + scroller.scrollLeft, top: canvasRect.top - scrollRect.top + scroller.scrollTop })
    }
  }

  const computeHeightPreview = (drag: HeightDragState, y: number): HeightDragPreview | null => {
    if (!contents) return null
    const result = computeHeightHandleFrame(drag.startFrame, drag.cellWidthPx, drag.edge, inwardDeltaFor(drag.edge, y - drag.startY), drag.startHeight)
    const frameJson = JSON.stringify(result.frame)
    // Prompt 177: the crop's aspect moves with the drag, so the layout (which reads crop_aspect x width) previews the new height
    const patchedCell: FigureCellRow = { ...drag.cell, crop_frame_json: frameJson, frame_height_px: result.frameHeightPx, crop_aspect: drag.cell.crop_aspect == null ? drag.cell.crop_aspect : result.frameHeightPx / drag.cellWidthPx }
    let override: number | null | undefined
    if (drag.row.height_override !== null && result.dh !== 0) {
      // The row's CONTENT height after the change (its manual height removed), to decide whether the moved override is still above it.
      const cellsMap = new Map(panel.cellsByRow)
      cellsMap.set(drag.row.id, (cellsMap.get(drag.row.id) ?? []).map((c) => (c.id === drag.cell.id ? patchedCell : c)))
      const rowsWithoutOverride = rows.map((r) => (r.id === drag.row.id ? { ...r, height_override: null } : r))
      const contentLayout = computeLayout(contents.panel, rowsWithoutOverride, cellsMap, panel.groupsById, lineWidthMeasurer)
      const moved = rowOverrideAfterHeightDrag(drag.row.height_override, result.dh, contentLayout.rowHeights[drag.rowIndex])
      if (moved.changed) override = moved.override
    }
    return { frameJson, frameHeightPx: result.frameHeightPx, override, dh: result.dh, patchedCell }
  }

  const applyHeightPreview = async (drag: HeightDragState, y: number): Promise<void> => {
    const preview = computeHeightPreview(drag, y)
    if (!preview) return
    drag.seq += 1
    const seq = drag.seq
    const bitmap = await getOrRenderFigureCellBitmap(preview.patchedCell, drag.sourceImage, drag.cellWidthPx, renditionCacheRef.current)
    if (heightDragRef.current !== drag || drag.seq !== seq) return // superseded by a later frame, or the drag already ended (10.5.1's guard)
    setCellBitmaps((prev) => new Map(prev).set(drag.cell.id, bitmap))
    panel.applyOptimisticCropHeight(drag.cell.id, preview.frameJson, preview.frameHeightPx, preview.override)
    drag.applied = true
  }
  heightFlushRef.current = () => {
    const drag = heightDragRef.current
    if (!drag) return
    drag.raf = null
    if (drag.pendingY !== null) void applyHeightPreview(drag, drag.pendingY)
  }
  const updateHeightDrag = (y: number): void => {
    const drag = heightDragRef.current
    if (!drag) return
    drag.pendingY = y
    // One repaint per animation frame (the layout recompute repaints the whole grid).
    if (drag.raf === null) drag.raf = requestAnimationFrame(() => heightFlushRef.current())
  }
  const endHeightDrag = (drag: HeightDragState): void => {
    if (drag.raf !== null) cancelAnimationFrame(drag.raf)
    drag.raf = null
    drag.seq += 1
    heightDragRef.current = null
    setIsHeightDragInProgress(false)
    setHeightDragPin(null)
  }
  // Spec Rev 338 FE-2 (Prompt 308) - the `Drag to resize` drag. Positions are grid px (regionFromEvent / gridLocalXY), so the zoom is already divided out.
  const pinCanvasForDrag = (): void => {
    const scroller = gridScrollRef.current
    const canvas = canvasRef.current
    if (!scroller || !canvas) return
    const scrollRect = scroller.getBoundingClientRect()
    const canvasRect = canvas.getBoundingClientRect()
    setHeightDragPin({ left: canvasRect.left - scrollRect.left + scroller.scrollLeft, top: canvasRect.top - scrollRect.top + scroller.scrollTop })
  }
  const beginResizeDrag = (hit: ResizeEdgeHit, gx: number, gy: number, clientX: number, clientY: number): boolean => {
    if (!layout) return false
    if (isLocked) {
      tellLocked()
      return true
    }
    const startSize = hit.kind === 'column' ? layout.columnWidths[hit.index] : layout.rowHeights[hit.index]
    if (startSize === undefined) return false
    const rounded = Math.round(startSize)
    if (resizeSettleRef.current) settleResizePreview(resizeSettleRef.current) // a new drag before the last one's refetch landed: the layout is the dragged one already
    resizeDragRef.current = { hit, startPos: hit.kind === 'column' ? gx : gy, startSize, size: rounded, rowId: hit.kind === 'row' ? rows[hit.index]?.id ?? null : null }
    pinCanvasForDrag()
    setResizeLabel({ x: clientX, y: clientY, text: resizeLabelText(hit.kind, rounded) })
    return true
  }
  const updateResizeDrag = (gx: number, gy: number, clientX: number, clientY: number): void => {
    const drag = resizeDragRef.current
    if (!drag) return
    const size = draggedSize(drag.hit.kind, drag.startSize, (drag.hit.kind === 'column' ? gx : gy) - drag.startPos)
    setResizeLabel({ x: clientX, y: clientY, text: resizeLabelText(drag.hit.kind, size) })
    if (size === drag.size && resizePreview !== null) return
    drag.size = size
    setResizePreview({ hit: drag.hit, size })
  }
  const endResizeDrag = (): void => {
    resizeDragRef.current = null
    setResizeLabel(null)
    setHeightDragPin(null)
  }
  // Esc (or turning the mode off) mid-drag: nothing is written, the preview goes.
  const cancelResizeDrag = (): void => {
    if (!resizeDragRef.current) return
    endResizeDrag()
    setResizePreview(null)
  }
  // Release: ONE write = one undo step (the column's width, or the row's manual height; Height 0 = no manual height). The preview stays until the refetch lands.
  // Prompt 326 (FR-1, V-1): the mutation resolves BEFORE the refetch it triggers (notifyDataChanged), so clearing the preview then showed the old size for a
  // frame or two. The preview is now held (resizeSettleRef) until the refetched contents carry the dragged size; the effect below lets it go.
  const commitResizeDrag = async (): Promise<void> => {
    const drag = resizeDragRef.current
    if (!drag) return
    endResizeDrag()
    const unchanged = drag.hit.kind === 'column' ? Math.abs(drag.size - drag.startSize) < 1e-9 : drag.size === Math.round(drag.startSize) && (rows[drag.hit.index]?.height_override ?? null) === null
    if (unchanged || !panelId) {
      setResizePreview(null)
      return
    }
    const settle = { hit: drag.hit, size: drag.size, rowId: drag.rowId, timer: 0 as ReturnType<typeof setTimeout> | 0 }
    resizeSettleRef.current = settle
    try {
      if (drag.hit.kind === 'column') await runPanelMutation(() => window.api.figurePanels.updateColumnWidth(panelId, drag.hit.index, drag.size))
      else if (drag.rowId) await runPanelMutation(() => window.api.figurePanels.updateRowHeightOverrides([drag.rowId!], drag.size === 0 ? null : drag.size))
      // a safety net: a refetch that never carries the size (refused, clamped) must not leave the preview on for good
      if (resizeSettleRef.current === settle) settle.timer = setTimeout(() => settleResizePreview(settle), 3000)
    } catch (error) {
      settleResizePreview(settle)
      throw error
    }
  }
  const resizeSettleRef = useRef<{ hit: ResizeEdgeHit; size: number; rowId: string | null; timer: ReturnType<typeof setTimeout> | 0 } | null>(null)
  const settleResizePreview = (settle: NonNullable<typeof resizeSettleRef.current>): void => {
    if (resizeSettleRef.current !== settle) return
    if (settle.timer) clearTimeout(settle.timer)
    resizeSettleRef.current = null
    setResizePreview(null)
  }
  // the refetched contents carry the committed size: the preview goes in the same render, so the size never steps back
  useEffect(() => {
    const settle = resizeSettleRef.current
    if (!settle || !contents) return
    const row = settle.hit.kind === 'row' ? contents.rows.find((r) => r.id === settle.rowId) : undefined
    const landed =
      settle.hit.kind === 'column'
        ? Math.abs(((JSON.parse(contents.panel.column_widths_json) as number[])[settle.hit.index] ?? NaN) - settle.size) < 0.5
        : !row || (row.height_override ?? null) === (settle.size === 0 ? null : settle.size)
    if (landed) settleResizePreview(settle)
  }, [contents])
  const cancelResizeDragRef = useRef(cancelResizeDrag)
  cancelResizeDragRef.current = cancelResizeDrag

  // Esc: discard - the cached rows go back to what they were, nothing is written.
  const cancelHeightDrag = (): void => {
    const drag = heightDragRef.current
    if (!drag) return
    endHeightDrag(drag)
    if (drag.applied) panel.restoreCropHeight(drag.cell, drag.row)
  }
  // Mouseup: ONE write (frame + frame_height_px + the row's override when it moved) = one undo step. The final bitmap and patched rows are applied first, so there
  // is no flash back to the old height while the write and its refetch round-trip.
  const commitHeightDrag = async (drag: HeightDragState, y: number): Promise<void> => {
    const preview = computeHeightPreview(drag, y)
    endHeightDrag(drag)
    if (!preview || preview.dh === 0) {
      if (drag.applied) panel.restoreCropHeight(drag.cell, drag.row) // dragged back to where it started: nothing to write
      return
    }
    try {
      const bitmap = await getOrRenderFigureCellBitmap(preview.patchedCell, drag.sourceImage, drag.cellWidthPx, renditionCacheRef.current)
      setCellBitmaps((prev) => new Map(prev).set(drag.cell.id, bitmap))
    } catch {
      // the ordinary prefetch re-renders it after the refetch
    }
    panel.applyOptimisticCropHeight(drag.cell.id, preview.frameJson, preview.frameHeightPx, preview.override)
    try {
      await runPanelMutation(() => window.api.figurePanels.updateCropHeight(drag.cell.id, preview.frameJson, preview.frameHeightPx, preview.override))
    } catch {
      panel.restoreCropHeight(drag.cell, drag.row)
    }
  }

  // §10.7.6 — mousedown on the fill handle. No async prefetch needed (unlike beginAlignmentDrag's
  // source-image/MW-mark lookups) — a fill drag never re-renders cell CONTENT live, only a dashed
  // preview outline, so there's nothing to warm up before the first mousemove frame.
  const beginFillDrag = (cells: FigureCellRow[], orientation: 'row' | 'column'): void => {
    const rowIndices = cells.map((c) => rowIndexOf(c))
    fillDragRef.current = {
      cells,
      orientation,
      lineMinRow: Math.min(...rowIndices),
      lineMaxRow: Math.max(...cells.map((c, i) => rowIndices[i] + c.row_span - 1)),
      lineMinColumn: Math.min(...cells.map((c) => c.column_start)),
      lineMaxColumn: Math.max(...cells.map((c) => c.column_start + c.column_span - 1))
    }
    setFillDragPreview(null)
    setIsFillDragInProgress(true)
  }

  // §10.7.6's own live-preview pseudocode, verbatim: recomputed fresh from the CURRENT pointer
  // position every mousemove frame (not a cumulative delta) — dx/dy are INDEX-space distances
  // (extrapolatedIndex, not raw pixel deltas), so the dominant-axis comparison is correct even
  // when row height and column width differ substantially. rangeStart/rangeEnd deliberately
  // EXCLUDE the source's own position (the nearest destination is exactly 1 index away) so the
  // server-side fillRange never has to special-case "skip the source cell" mid-range.
  //
  // [extension, spec.md §10.7.6] dx/dy now measure from whichever EDGE of the source LINE's own
  // bounding box (lineMin*/lineMax*) is nearer the pointer's own side, rather than a single fixed
  // source position — a pointer still hovering somewhere WITHIN the line's own span (between its
  // min and max) contributes 0 on that axis. For N=1, lineMin===lineMax===the old single source
  // position on both axes, so this is byte-for-byte the old formula in that case.
  const updateFillDrag = (gx: number, gy: number): void => {
    const drag = fillDragRef.current
    if (!drag || !layout) return
    const pointerColumn = extrapolatedIndex(gx, layout.columnX)
    const pointerRow = extrapolatedIndex(gy, layout.rowY)
    const dx = pointerColumn > drag.lineMaxColumn ? pointerColumn - drag.lineMaxColumn : pointerColumn < drag.lineMinColumn ? pointerColumn - drag.lineMinColumn : 0
    const dy = pointerRow > drag.lineMaxRow ? pointerRow - drag.lineMaxRow : pointerRow < drag.lineMinRow ? pointerRow - drag.lineMinRow : 0
    if (dx === 0 && dy === 0) {
      setFillDragPreview(null)
      return
    }
    if (Math.abs(dx) >= Math.abs(dy)) {
      const rangeStart = dx > 0 ? drag.lineMaxColumn + 1 : pointerColumn
      const rangeEnd = dx > 0 ? pointerColumn : drag.lineMinColumn - 1
      setFillDragPreview(rangeStart <= rangeEnd ? { axis: 'column', rangeStart, rangeEnd } : null)
    } else {
      const rangeStart = dy > 0 ? drag.lineMaxRow + 1 : pointerRow
      const rangeEnd = dy > 0 ? pointerRow : drag.lineMinRow - 1
      setFillDragPreview(rangeStart <= rangeEnd ? { axis: 'row', rangeStart, rangeEnd } : null)
    }
  }

  // §10.7.6's mouseup commit — `forceVerbatimCopy` is read directly from the release event's own
  // Ctrl/Cmd state (not tracked mid-drag), matching Excel's own "the modifier's state at the
  // moment you let go is what applies" fill-handle convention.
  //
  // [extension, spec.md §10.7.6] `perpendicular` compares the drag's own resolved dominant axis
  // against the source line's own orientation (both using the identical 'row'/'column' meaning) —
  // computed here, once, at commit time, rather than re-derived server-side.
  const commitFillDrag = (forceVerbatimCopy: boolean): void => {
    const drag = fillDragRef.current
    const preview = fillDragPreview
    fillDragRef.current = null
    setFillDragPreview(null)
    setIsFillDragInProgress(false)
    if (!drag || !preview || !panelId) return
    void runPanelMutation(() =>
      window.api.figurePanels.fillRange({
        panelId,
        sourceCellIds: drag.cells.map((c) => c.id),
        perpendicular: preview.axis !== drag.orientation,
        axis: preview.axis,
        rangeStart: preview.rangeStart,
        rangeEnd: preview.rangeEnd,
        forceVerbatimCopy
      })
    )
  }

  // §10.6.1 rev 178 — Text Box click-to-create.
  const SHAPE_CLICK_DRAG_THRESHOLD_PX = 3 // the app's one DRAG_THRESHOLD value (§8.4 marquee, MW bubble drag)
  const TEXT_BOX_DEFAULT_WIDTH = 120 // panel px: one line of default text
  const TEXT_BOX_DEFAULT_HEIGHT = 30

  // §10.6/§10.6.1's mouseup commit — below MIN_CROP_SIZE (same 5px minimum §8.3's own crop tools
  // already use, reused directly rather than a second constant), discard silently and just exit
  // draw mode. Otherwise commit a new panel_shapes row (default PanelShapeStyle), select it
  // immediately, and exit draw mode back to plain cell/shape selection — §10.6's own [design
  // decision]: one shape per tool click, not a repeating "stay in draw mode" loop. Line/Arrow's
  // own minimum check is against `width` alone (the two points' own distance, per the draw
  // mechanics below — height is always 0 for these two, so a height check would always trivially
  // "fail" if applied the Rectangle way).
  const commitShapeDraw = (upPoint?: { x: number; y: number }): void => {
    const preview = shapeDrawPreview
    const tool = shapeDrawTool
    const down = shapeDrawRef.current
    shapeDrawRef.current = null
    setShapeDrawPreview(null)
    setShapeDrawTool(null)
    if (!panelId || !tool) return
    // §10.6.1 rev 178 — Text Box only: a gesture that travels less than the app's 3px drag
    // threshold (screen px; the same value §8.4's marquee uses) is a CLICK, not an accidental tiny
    // drag. It creates a default-sized box with its top-left at the click point and enters text
    // editing exactly as a dragged box does. Rectangle/Oval/Line/Arrow stay drag-only (a bare click
    // with them still commits nothing), and a >= 3px drag keeps the existing below-MIN_CROP_SIZE
    // discard below.
    const isTextBoxClick =
      tool === 'textBox' && down !== null && upPoint !== undefined &&
      distance({ x: down.downX, y: down.downY }, upPoint) * renderScale < SHAPE_CLICK_DRAG_THRESHOLD_PX
    const geometry = isTextBoxClick && down
      ? { x: down.downX, y: down.downY, width: TEXT_BOX_DEFAULT_WIDTH, height: TEXT_BOX_DEFAULT_HEIGHT, rotationDeg: 0 }
      : preview
        ? { x: preview.x, y: preview.y, width: preview.width, height: preview.height, rotationDeg: preview.rotationDeg }
        : null
    if (!geometry) return
    const isLineLike = tool === 'line' || tool === 'arrow'
    if (!isTextBoxClick && (isLineLike ? geometry.width < MIN_CROP_SIZE : geometry.width < MIN_CROP_SIZE || geometry.height < MIN_CROP_SIZE)) return
    // §10.6.1 (row 46) — Text Box commits with an empty text_value, THEN immediately enters
    // text-edit mode (§10.7.1's own "type immediately after creating a text cell" convention).
    // Inlined rather than routed through beginShapeTextEdit (which takes a full PanelShapeRow):
    // there's no such row yet at this point, only the freshly-minted id the insert mutation
    // returns — the text/ranges/selection start values are trivially known anyway (empty).
    void runPanelMutation(() =>
      window.api.figurePanels.insertPanelShape(
        panelId,
        tool,
        { x: geometry.x, y: geometry.y, width: geometry.width, height: geometry.height, rotationDeg: geometry.rotationDeg },
        undefined,
        tool === 'textBox' ? '' : undefined
      )
    ).then((result) => {
      setSelectedShapeId(result.id)
      if (tool === 'textBox') {
        selection.clearSelection()
        setEditingShapeText('')
        setEditingShapeScriptRanges([])
        setEditingShapeSelection(null)
        pendingShapeCursorRef.current = 'end'
        setIsEditingShapeText(true)
      }
    })
  }

  // The geometry actually driving a shape's render/hit-test: the live drag preview while it's the
  // one being dragged, otherwise its own committed DB geometry — one place every draw/hit-test
  // call site below reads through, so the two can never disagree mid-gesture.
  const currentShapeGeometry = (shape: PanelShapeRow): RectangleGeometry =>
    shapeDragPreview && shapeDragPreview.shapeId === shape.id ? shapeDragPreview.geometry : shapeGeometryFor(shape)

  // §10.6/§10.6.1's resize/rotation hit-tests — only meaningful while a shape is actually
  // selected. Rectangle/Oval/Text Box: unchanged 8 rotation-aware corner/edge handles
  // (getRectangleHandles) + 1 rotation handle (panelShapeRotationHandlePosition), checked in that
  // priority (rotation first — it sits further OUTSIDE the shape's own bounding box than any
  // resize handle ever would, so testing it first avoids a resize handle ever shadowing it).
  // Line/Arrow: only its own two ENDPOINT handles — fromRectangleShape's leftPoint/rightPoint are
  // the SAME construction the draw mechanics above use, so this is always in sync with how the
  // shape is actually rendered; deliberately no rotation-handle test (Line/Arrow has none).
  const hitTestShapeHandle = (gx: number, gy: number): { shapeId: string; kind: 'resize'; handle: RectHandle } | { shapeId: string; kind: 'rotate' } | null => {
    if (!selectedShapeId || !contents) return null
    const shape = contents.shapes.find((s) => s.id === selectedShapeId)
    if (!shape) return null
    const geometry = currentShapeGeometry(shape)
    if (shape.shape_type === 'line' || shape.shape_type === 'arrow') {
      const { leftPoint, rightPoint } = fromRectangleShape(geometry)
      const hitRadius = ALIGNMENT_HANDLE_HIT_RADIUS / renderScale
      if (distance({ x: gx, y: gy }, rightPoint) <= hitRadius) return { shapeId: shape.id, kind: 'resize', handle: 'E' }
      if (distance({ x: gx, y: gy }, leftPoint) <= hitRadius) return { shapeId: shape.id, kind: 'resize', handle: 'W' }
      return null
    }
    const rotPos = panelShapeRotationHandlePosition({ x: geometry.x, y: geometry.y, width: geometry.width, height: geometry.height, rotation_deg: geometry.rotationDeg }, renderScale)
    if (Math.hypot(gx - rotPos.x, gy - rotPos.y) <= ALIGNMENT_HANDLE_HIT_RADIUS / renderScale) {
      return { shapeId: shape.id, kind: 'rotate' }
    }
    const handleId = hitTestHandle(getRectangleHandles(geometry), { x: gx, y: gy }, renderScale, PANEL_SHAPE_HANDLE_HIT_PX)
    if (handleId) return { shapeId: shape.id, kind: 'resize', handle: handleId }
    return null
  }

  // §10.6/§10.6.1 — "clicking a shape's own body". Topmost first (reverse created_at order,
  // matching drawPanelShape's own oldest-first stacking so a later, visually-on-top shape is what
  // a click through an overlap actually selects). Rectangle/Oval/Text Box: unchanged
  // pointInPolygon(rectangleCorners(...)) bounding-box test — clicking anywhere within an oval's
  // bounding rectangle (including its visually-empty corners) still selects it, matching how this
  // app already treats a shape's bounding box, not its literal outline, as the click target
  // elsewhere. Line/Arrow: a bounding-box test is meaningless for a near-zero-area shape — a
  // distance-to-segment test instead, same small fixed screen-space tolerance
  // (ALIGNMENT_HANDLE_HIT_RADIUS) as every other hit-radius in this file, not a fresh magic number.
  const hitTestShapeBody = (gx: number, gy: number): PanelShapeRow | null => {
    if (!contents) return null
    for (let i = contents.shapes.length - 1; i >= 0; i--) {
      const shape = contents.shapes[i]
      const geometry = currentShapeGeometry(shape)
      if (shape.shape_type === 'line' || shape.shape_type === 'arrow') {
        const { leftPoint, rightPoint } = fromRectangleShape(geometry)
        if (distanceToSegment({ x: gx, y: gy }, leftPoint, rightPoint) <= ALIGNMENT_HANDLE_HIT_RADIUS / renderScale) return shape
        continue
      }
      if (pointInPolygon({ x: gx, y: gy }, rectangleCorners(geometry))) return shape
    }
    return null
  }

  const beginShapeDrag = (shapeId: string, kind: 'move' | 'resize' | 'rotate', handle: RectHandle | undefined, startGeometry: RectangleGeometry, pointer: { x: number; y: number }, duplicate = false): void => {
    shapeDragRef.current = { shapeId, kind, handle, startGeometry, startPointer: pointer, duplicate }
    setShapeDragPreview({ shapeId, geometry: startGeometry })
    // Fixes the cursor for the whole gesture's own duration — mousemove's ordinary hover-tracking
    // block is skipped entirely once a drag is active (it returns early into updateShapeDrag
    // instead), so without this the cursor would otherwise be stuck showing whatever it happened
    // to be on the LAST hover frame before mousedown, not necessarily this gesture's own kind.
    setHoverShapeHandle(kind === 'move' ? 'move' : kind === 'rotate' ? { kind: 'rotate' } : { kind: 'resize', handle: handle! })
  }

  // §10.6.1 (rev 204) — Line / Arrow draw preview: the mouse-down point is the START, the pointer the END, and Shift snaps the
  // direction to a multiple of 45 degrees (snapTo45; length = the pointer's distance). Direction-preserving, height 0.
  const linePreviewGeometry = (down: { x: number; y: number }, pointer: { x: number; y: number }, shift: boolean): { x: number; y: number; width: number; height: number; rotationDeg: number } => {
    const end = lineEndWithShift(down, pointer, shift)
    const length = distance(down, end)
    return {
      x: (down.x + end.x) / 2 - length / 2,
      y: (down.y + end.y) / 2,
      width: length,
      height: 0,
      rotationDeg: (Math.atan2(end.y - down.y, end.x - down.x) * 180) / Math.PI
    }
  }

  // Shift pressed / released MID-drag re-applies (or drops) the snap at once, without needing a mouse move. The last pointer
  // position is remembered; the effect below listens for the key and calls the latest closure through this ref.
  const lastShapePointerRef = useRef<{ x: number; y: number } | null>(null)
  const refreshShiftSnapRef = useRef<(shift: boolean) => void>(() => undefined)
  useEffect(() => {
    refreshShiftSnapRef.current = (shift: boolean): void => {
      const pointer = lastShapePointerRef.current
      if (!pointer) return
      if (shapeDragRef.current) updateShapeDrag(pointer.x, pointer.y, shift)
      else if (shapeDrawRef.current && (shapeDrawTool === 'line' || shapeDrawTool === 'arrow')) {
        setShapeDrawPreview(linePreviewGeometry({ x: shapeDrawRef.current.downX, y: shapeDrawRef.current.downY }, pointer, shift))
      }
    }
  })
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Shift') refreshShiftSnapRef.current(event.type === 'keydown')
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKey)
    }
  }, [])

  // Live preview, every mousemove, same §10.5.1 discipline as every other handle-drag in this
  // module. Move is a plain delta from the drag's own fixed start pointer; resize/rotate reuse
  // the exact reused geometry functions unchanged, always fed the CURRENT pointer position against
  // the gesture's own FIXED startGeometry (never the previous frame's own result) — matching
  // ImageCanvas's own computeHandleResult calling convention exactly.
  const updateShapeDrag = (gx: number, gy: number, shift = false): void => {
    const drag = shapeDragRef.current
    if (!drag) return
    let next: RectangleGeometry
    if (drag.kind === 'move') {
      next = { ...drag.startGeometry, x: drag.startGeometry.x + (gx - drag.startPointer.x), y: drag.startGeometry.y + (gy - drag.startPointer.y) }
    } else if (drag.kind === 'rotate') {
      const center = { x: drag.startGeometry.x + drag.startGeometry.width / 2, y: drag.startGeometry.y + drag.startGeometry.height / 2 }
      next = { ...drag.startGeometry, rotationDeg: rotationDegFromPointer(center, { x: gx, y: gy }) }
    } else {
      const handle = drag.handle!
      const dragged = contents?.shapes.find((candidate) => candidate.id === drag.shapeId)
      const isLineLike = dragged?.shape_type === 'line' || dragged?.shape_type === 'arrow'
      if (!isLineLike) {
        // §10.6.1 rev 207 — a BOX shape (Text Box, Rectangle, Oval): E/W change the width only (never the angle), N/S the
        // height only, corners both, along the box's own axes with the anchor fixed — one pure function (cropGeometry.ts).
        next = resizeBoxShapeByHandle(drag.startGeometry, handle, { x: gx, y: gy })
      } else if (handle === 'NW' || handle === 'NE' || handle === 'SE' || handle === 'SW') {
        next = resizeRectangleByCorner(drag.startGeometry, handle as RectCornerHandle, { x: gx, y: gy })
      } else if (handle === 'N' || handle === 'S') {
        next = resizeRectangleByEdge(drag.startGeometry, handle as RectNSHandle, { x: gx, y: gy })
      } else {
        // §10.6.1 (rev 204): Shift on a Line / Arrow ENDPOINT drag snaps to 45 degrees about the OTHER (fixed) endpoint.
        let pointer = { x: gx, y: gy }
        if (shift && dragged && (dragged.shape_type === 'line' || dragged.shape_type === 'arrow')) {
          const ends = fromRectangleShape(drag.startGeometry)
          pointer = snapTo45(handle === 'E' ? ends.leftPoint : ends.rightPoint, pointer)
        }
        next = resizeRectangleByEdgeWithRotation(drag.startGeometry, handle as RectEWHandle, pointer)
      }
    }
    setShapeDragPreview({ shapeId: drag.shapeId, geometry: next })
  }

  // Commit on mouseup — one committed UPDATE, one undo step per gesture (§10.5.1). A gesture that
  // never actually moved the pointer (a plain click-to-select via the body-click-starts-a-move-
  // drag path below) produces a preview IDENTICAL to startGeometry — skipped here rather than
  // written, so merely selecting a shape never creates a no-op undo entry.
  //
  // Row 40: applyOptimisticShapeGeometry patches the local cache synchronously, BEFORE awaiting
  // the mutation — same optimistic-update fix already applied to crops (useAnnotations.ts's own
  // updateGeometry). Without it, shapeDragPreview clears at mouseup (line above) but
  // panel.contents.shapes still holds the pre-drag geometry until the async IPC round trip
  // resolves and the subsequent refetch catches up, rendering a visible flash back to the old
  // position for a frame or two. On the (practically unreachable, same as updateGeometry's own
  // reasoning) failure path, reverts by re-applying the drag's own startGeometry — no separate
  // "previous" capture needed since this function already has both values.
  const commitShapeDrag = (): void => {
    const drag = shapeDragRef.current
    const preview = shapeDragPreview
    shapeDragRef.current = null
    setShapeDragPreview(null)
    if (!drag || !preview) return
    const g = preview.geometry
    const s = drag.startGeometry
    if (g.x === s.x && g.y === s.y && g.width === s.width && g.height === s.height && g.rotationDeg === s.rotationDeg) return
    // Alt-drag on a shape body: leave the original untouched (its DB geometry was never written —
    // the preview only moved it locally, so the next render snaps it back) and insert a COPY at the
    // drop position with the same type/style/text, then select that copy. One undo step.
    if (drag.duplicate && drag.kind === 'move' && panelId) {
      const original = contents?.shapes.find((sh) => sh.id === drag.shapeId)
      if (!original) return
      void runPanelMutation(() =>
        window.api.figurePanels.insertPanelShape(
          panelId,
          original.shape_type,
          { x: g.x, y: g.y, width: g.width, height: g.height, rotationDeg: g.rotationDeg },
          original.style_json,
          original.text_value
        )
      ).then((result) => {
        selection.clearSelection()
        setSelectedShapeId(result.id)
      })
      return
    }
    panel.applyOptimisticShapeGeometry(drag.shapeId, g)
    void (async () => {
      try {
        await runPanelMutation(() => window.api.figurePanels.updatePanelShapeGeometry(drag.shapeId, g))
      } catch (error) {
        panel.applyOptimisticShapeGeometry(drag.shapeId, s)
        showFailure('move the shape', error)
      }
    })()
  }

  // Cursor for a shape handle/body hover or an in-progress drag — resize handles are rotation-
  // aware (cursorForHandle, reused directly from cropGeometry.ts), rotate/move use a fixed cursor.
  const shapeCursorFor = (hover: { kind: 'resize'; handle: RectHandle } | { kind: 'rotate' } | 'move'): string => {
    if (hover === 'move') return 'move'
    if (hover.kind === 'rotate') return 'grab'
    const shape = contents?.shapes.find((s) => s.id === selectedShapeId)
    const rotationDeg = shape ? currentShapeGeometry(shape).rotationDeg : 0
    return cursorForHandle(hover.handle, rotationDeg)
  }

  // A LAYOUT effect: the canvas's CSS size changes in the render itself, so the bitmap must be redrawn before the browser paints. As a passive
  // effect the old bitmap was painted stretched to the new size for a frame - the whole grid wobbled up and down during a height-handle drag.
  const themeRevision = useThemeRevision() // UI-14: redraw the chrome when the theme changes
  useLayoutEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !layout) return
    // Math.ceil (not round) — a 1px stroke centered on the bottom/right-most edge extends half a
    // pixel past canvasLogicalHeight/Width; rounding DOWN there clips that half off, rendering the
    // last row/column's outer border noticeably thinner than every interior one.
    // Row 40: padded by PLUS_ICON_RADIUS on right/bottom only — the hover "+" icon on the last
    // column/row boundary is centered exactly ON canvasLogicalWidth/Height (§10.2), so its circle
    // needs that much extra backing-store room past the grid's own edge to render un-clipped.
    // canvasLogicalWidth/Height themselves stay untouched — this is purely extra blank canvas,
    // not a change to layout/export/hit-test math.
    const destWidth = Math.max(1, Math.ceil((canvasLogicalWidth + canvasExtraRight) * renderScale))
    const destHeight = Math.max(1, Math.ceil((canvasLogicalHeight + canvasExtraBottom) * renderScale))
    canvas.width = destWidth
    canvas.height = destHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    ctx.save()
    ctx.scale(renderScale, renderScale)
    ctx.clearRect(0, 0, canvasLogicalWidth, canvasLogicalHeight)
    chrome = readEditorChrome() // UI-14: the current theme's chrome colours (headers, selection, handles); the page itself stays white

    // Axis strips' background — post-launch "hide gridlines" toggle skips this (and every other
    // editing-aid-only draw call below, guarded the same way) so the preview matches export
    // exactly: export never draws the axis strip, the default plain cell gridlines, or selection
    // highlighting at all, only real figure content plus any explicit style_json borders.
    if (!hideGridlines) {
      ctx.fillStyle = chrome.header
      ctx.fillRect(GRID_ORIGIN, REORDER_GRIP_BAND_THICKNESS, totalWidth, AXIS_STRIP_THICKNESS)
      ctx.fillRect(REORDER_GRIP_BAND_THICKNESS, GRID_ORIGIN, AXIS_STRIP_THICKNESS, totalHeight)
    }

    // **Cosmetic fix, found via a real user report ("cell border should come above the native
    // gridlines... currently the lines look muted"):** `drawCellBorders` used to be called inline,
    // per cell, immediately after that cell's own `drawCellBordersPlain`. That kept each cell's
    // explicit border above ITS OWN plain gridlines, but not above two things drawn LATER in the
    // same pass: (1) the NEXT cell in the same row draws its own plain gridlines as part of ITS
    // per-cell block, which at a SHARED interior boundary redraws directly over the previous
    // cell's already-drawn explicit border; (2) the whole-panel outer-rectangle retrace just below
    // (density-matching fix, its own comment) runs once, AFTER the entire per-row loop, unconditionally
    // overdrawing any explicit border sitting on the panel's four true outer edges. Both silently
    // "muted" an explicit border back down to the plain gray. Fixed by deferring every cell's
    // `drawCellBorders` call into this array during the main loop below, then replaying all of them
    // in one pass AFTER the outer retrace — guaranteeing explicit borders are always the LAST thing
    // painted, above every gridline layer, panel edges included.
    const pendingBorderDraws: Array<{ cell: FigureCellRow; rect: CellPixelRect; rowTop: number; rowHeight: number; style: CellStyle }> = []
    // Prompt 285 (K-9): where each text cell's first line is drawn (logical px inside the grid), published below for tests as `data-text-boxes`
    const drawnTextBoxes: Array<{ row: number; col: number } & DrawnTextBox> = []

    // Grid content, translated into its own logical origin.
    ctx.save()
    ctx.translate(GRID_ORIGIN, GRID_ORIGIN)
    // §10.7.10 — cell fills: one pass before any cell's selection tint, content, gridlines or borders, so all of those sit on
    // top of every fill (the same shared pass both exports use). A fill is figure content: it paints regardless of hideGridlines.
    // UI-14: the page (the whole cell range) is white in every theme, as in the export; drawn whatever hideGridlines says, under every fill.
    ctx.fillStyle = FIGURE_PAGE_FILL
    ctx.fillRect(0, 0, totalWidth, totalHeight)
    for (const fill of cellFillRects(rows, panel.cellsByRow, panel.groupsById, layout)) {
      ctx.fillStyle = fill.color
      ctx.fillRect(fill.rect.x, fill.rect.y, fill.rect.width, fill.rect.height)
    }
    rows.forEach((row, rowIndex) => {
      // One box per CELL (respecting column_span/isLayoutVisible), so a merged cell actually
      // renders as one wide box instead of N separate ones.
      const cells = (panel.cellsByRow.get(row.id) ?? []).filter((c) => isLayoutVisible(c, panel.groupsById))
      for (const cell of cells) {
        // §10.3.1 — rect.y/rect.height now come from cellPixelRect's own row-span-aware
        // computation, replacing the row-level rowTop/rowHeight for every per-CELL draw below (a
        // row-spanning merge's box must trace its own FULL summed height, not just its starting
        // row's slice). rowTop/rowHeight (declared above, per-row) are only still used for the
        // things that are genuinely row-level, not cell-specific — none remain in this block.
        const rect = cellPixelRect(cell, layout, rowIndex)
        let cellSelected = false
        for (let c = cell.column_start; c < cell.column_start + cell.column_span; c++) {
          if (selection.isSelected(rowIndex, c)) {
            cellSelected = true
            break
          }
        }
        // §10.1.1 correction, 2026-08-25: selection highlighting (this fill + the crop-cell outline
        // below) is real-time interactive feedback, not an editing aid — it must render regardless
        // of hideGridlines, unlike the plain gray gridlines/axis-strip background/outer-rectangle
        // retrace elsewhere in this pass, which correctly stay gated on hideGridlines as before.
        if (cellSelected) {
          ctx.fillStyle = withAlpha(chrome.accent, 0.15)
          ctx.fillRect(rect.x, rect.y, rect.width, rect.height)
          // **Cosmetic addition — found via a real user report:** the translucent fill above is the
          // only feedback a selected cell ever got; for a crop cell (almost always the primary of a
          // multi-column merge) that's not enough to see exactly where the merge's boundary sits
          // against the plain #e0e0e0 gridlines drawn later. A temporary, bolder 4-sided outline —
          // shown only while selected, distinct from every other border this canvas draws (plain
          // gridlines, explicit style_json borders, dashed alignment guides) — makes that boundary
          // unambiguous. Drawn now (before drawCellBordersPlain) so the plain gridline pass still
          // lands on top at the shared edges, keeping corners crisp.
          if (cell.content_type === 'crop') {
            ctx.save()
            ctx.strokeStyle = chrome.accent
            ctx.lineWidth = 2
            ctx.setLineDash([])
            ctx.strokeRect(rect.x + 1, rect.y + 1, rect.width - 2, rect.height - 2)
            ctx.restore()
          }
        }

        // §10.1.1's content-type branches — drawn before borders, same order as the spec's draw
        // pass ("drawCellBorders still draws after the content"). Skipped entirely for the cell
        // currently being text-edited (editingCellId) — the inline overlay textarea sits directly
        // on top of it (opaque, exactly the same footprint), so drawing stale/pre-edit content
        // underneath is wasted work at best and a mismatched-during-the-edit flash at worst.
        const style = parseCellStyle(cell.style_json)
        if (cell.id !== editingCellId) {
          const shownHeight = cell.content_type === 'crop' ? cropCellHeightPx(cell, rect.width) : null
          if (cell.content_type === 'crop' && shownHeight !== null) {
            const bitmap = cellBitmaps.get(cell.id)
            if (bitmap) {
              // Prompt 177 (CG-4): drawn at the crop's height for this width; a shorter crop sits in a taller row by its vertical alignment, never stretched
              const drawY = rect.y + verticalOffsetFor(style.verticalAlign, rect.height, shownHeight)
              ctx.drawImage(bitmap, rect.x, drawY, rect.width, shownHeight)
            } else if (missingCells.has(cell.id)) {
              drawStoredFileMissing(ctx, rect)
            }
          } else if (cell.content_type === 'text' && cell.text_value !== null) {
            const boundRef = tryParseBoundAnnotationJson(cell.text_value)
            if (boundRef === null) {
              // Ordinary free text.
              const box = drawCellText(ctx, substituteGreek(cell.text_value), rect, rect.y, rect.height, style)
              if (box) drawnTextBoxes.push({ row: rowIndex, col: cell.column_start, ...box })
            } else if (contents) {
              // §4.2/§8.4.1 — a bound-annotation cell. Data comes from the prefetch effect above
              // (async, IPC-resolved); drawing nothing until it resolves matches the crop-bitmap
              // prefetch's own convention (appears on the very next redraw once it's ready).
              const resolved = boundAnnotationData.get(cell.id)
              if (resolved) {
                if (boundRef.sideRelativeToImage === 'left') {
                  drawCellText(ctx, substituteGreek(boundRef.nameSource === 'protein' ? resolved.proteinTarget : resolved.proteinName), rect, rect.y, rect.height, { ...style, styleRanges: [] }) // §10.7.11: a bound cell's text is computed, so style ranges (offsets into stored text) do not apply
                } else {
                  drawMwLabels(ctx, cell, resolved.markLabels, rect, mwUnitRoom(cell, rowIndex, rows, contents.panel), contents.panel, boundRef.labelSide ?? boundRef.markSide ?? 'right')
                }
              }
            }
          }
        }

        if (!hideGridlines) drawCellBordersPlain(ctx, rect, rect.y, rect.height)
        // §10.1.1's `drawCellBorders` — the on-screen equivalent of §10.9's export border/bracket
        // construction. **Found missing entirely while implementing §10.7.5** (border-editing UI):
        // `figureLayout.ts`'s own `borderLineFor`/`bracketTicksFor` doc comment already flagged
        // "though nothing draws borders on-screen yet" — confirmed by grep, this function never
        // existed anywhere in `FigureGridCanvas.tsx` despite spec.md's §10.1.1 fully pseudocoding
        // it and both helpers already being built and used by export. Without it, a border/bracket
        // edit would be completely invisible in the editor (only visible after exporting) — not a
        // cosmetic gap, but one that makes this whole prompt's feature untestable in the app.
        // Built now, reusing the exact same geometry helpers export already uses, via Canvas 2D
        // calls instead of SVG elements — same on-screen/export-parity discipline every other draw
        // helper in this file already follows (drawCellText vs. drawCellTextSvg/Canvas, etc.).
        // Deliberately NOT gated on `hideGridlines` — that toggle only ever hides EDITING-AID
        // elements (the plain gray gridlines just above, the axis strip, selection highlighting);
        // explicit `style_json.borders`/`bracket_value` are real figure content, drawn exactly like
        // export always draws them, regardless of this on-screen-only toggle (see this file's own
        // "so the preview matches export exactly" comment above, at this same draw pass's top).
        // Deferred (pushed, not drawn immediately) — see pendingBorderDraws' own comment above for why.
        pendingBorderDraws.push({ cell, rect, rowTop: rect.y, rowHeight: rect.height, style })
      }
    })

    // Every INTERIOR gridline gets stroked twice — once as one cell's own right/bottom edge, once
    // as its neighbour's left/top edge — so antialiasing's ~50%-per-pass coverage on a 1px line
    // straddling a pixel boundary compounds to near-solid. The panel's OUTER top/left/bottom/right
    // edges only ever get that single pass (no neighbour on the other side to contribute a second),
    // so they render visibly thinner than every interior line — this retraces the full outer
    // rectangle once more to match that same double coverage, purely a cosmetic density match.
    if (!hideGridlines) {
      ctx.strokeStyle = '#e0e0e0'
      ctx.lineWidth = 1
      ctx.setLineDash([])
      ctx.strokeRect(0, 0, totalWidth, totalHeight)
    }

    // Every explicit style_json border, replayed now (see pendingBorderDraws' own comment above) —
    // strictly after every plain gridline this pass draws, so an explicit border can never be
    // muted by a later gridline stroke landing on top of it, on any interior seam OR the panel's
    // own four outer edges.
    for (const pending of pendingBorderDraws) {
      drawCellBorders(ctx, pending.cell, pending.rect, pending.rowTop, pending.rowHeight, pending.style)
    }

    // §10.6 — panel shapes draw as a whole separate pass AFTER every cell's own content/borders,
    // always on top of grid content — an overlay layer, not content competing for a specific
    // cell's own z-position. Drawn in created_at order (listPanelShapesForPanel's own ORDER BY),
    // oldest first, so a later-drawn shape visually sits on top of an earlier one at any overlap.
    if (contents) {
      // §10.6.2 - lane alignment reads the aligned cell's CURRENT width from this same layout, so a resized column / merge re-flows the bars.
      const chartCellWidths = contents.shapes.some((s) => s.shape_type === 'chart') ? cellWidthLookup(rows, panel.cellsByRow, panel.groupsById, layout) : null
      for (const shape of contents.shapes) {
        // currentShapeGeometry: the live drag preview while THIS shape is the one being
        // dragged, so a resize/rotate/move gesture redraws the shape in its in-progress
        // position/size/angle every frame, not the stale committed DB row.
        const geometry = currentShapeGeometry(shape)
        if (shape.shape_type === 'chart') {
          const chartGeometry = { x: geometry.x, y: geometry.y, width: geometry.width, height: geometry.height, rotation_deg: geometry.rotationDeg }
          const chartStyle = parsePanelShapeStyle(shape.style_json)
          const model = chartModelForRow({ ...shape, width: geometry.width, height: geometry.height }, { lanePlotWidth: chartCellWidths ? laneWidthFor(shape, chartCellWidths) : null })
          drawChartCanvas(ctx, chartGeometry, model, chartStyle, true)
          continue
        }
        drawPanelShape(
          ctx,
          { x: geometry.x, y: geometry.y, width: geometry.width, height: geometry.height, rotation_deg: geometry.rotationDeg, shape_type: shape.shape_type },
          parsePanelShapeStyle(shape.style_json),
          shapeTextToDraw(shape.id, shape.text_value, isEditingShapeText ? selectedShapeId : null)
        )
      }
      // §10.6/§10.6.1's handles, drawn only for the selected shape, never while a NEW shape is
      // being drawn (nothing is meaningfully "selected" mid-draw). Rectangle/Oval: unchanged 8
      // resize (rotation-aware corners/edges) + 1 rotation handle — genuinely generic against
      // {x,y,width,height,rotation_deg}, no branching needed for Oval. Line/Arrow: only the two
      // endpoint handles (fromRectangleShape's own leftPoint/rightPoint — the SAME construction
      // the draw mechanics below use), no corner/N/S handles (meaningless for a zero-height
      // shape) and deliberately no rotation handle.
      if (selectedShapeId && !shapeDrawTool) {
        const shape = contents.shapes.find((s) => s.id === selectedShapeId)
        if (shape) {
          const geometry = currentShapeGeometry(shape)
          if (shape.shape_type === 'line' || shape.shape_type === 'arrow') {
            const { leftPoint, rightPoint } = fromRectangleShape(geometry)
            drawShapeResizeHandleGlyph(ctx, leftPoint, renderScale)
            drawShapeResizeHandleGlyph(ctx, rightPoint, renderScale)
          } else {
            for (const handle of getRectangleHandles(geometry)) {
              drawShapeResizeHandleGlyph(ctx, handle.pos, renderScale)
            }
            const center = { x: geometry.x + geometry.width / 2, y: geometry.y + geometry.height / 2 }
            const rad = (geometry.rotationDeg * Math.PI) / 180
            const topCenter = { x: center.x + rotate({ x: 0, y: -geometry.height / 2 }, rad).x, y: center.y + rotate({ x: 0, y: -geometry.height / 2 }, rad).y }
            const rotPos = panelShapeRotationHandlePosition({ x: geometry.x, y: geometry.y, width: geometry.width, height: geometry.height, rotation_deg: geometry.rotationDeg }, renderScale)
            drawShapeRotationHandleGlyph(ctx, topCenter, rotPos, renderScale)
          }
        }
      }
    }
    // Live shape-draw preview — a dashed outline while dragging out a new shape, same
    // ALIGNMENT_DASH_PATTERN/blue convention as the fill handle's own live-drag preview. Reuses
    // the SAME shared drawPanelShape every committed shape renders through (dashed, no fill)
    // rather than a second per-type preview-drawing path — guarantees the live preview always
    // matches the final committed shape's own appearance exactly, oval ellipse/line/arrowhead
    // included, for free.
    if (shapeDrawPreview && shapeDrawTool) {
      drawPanelShape(
        ctx,
        { x: shapeDrawPreview.x, y: shapeDrawPreview.y, width: shapeDrawPreview.width, height: shapeDrawPreview.height, rotation_deg: shapeDrawPreview.rotationDeg, shape_type: shapeDrawTool },
        { ...DEFAULT_PANEL_SHAPE_STYLE, borderColor: chrome.accent, borderThickness: 1.5, borderDashed: true, cornerRadius: 0, fill: null }
      )
    }

    // 10.4.2 - live preview of an armed crop drawn across cells of one row: the crop picture at the TARGET size (the box's width, height =
    // round(width / aspect)), anchored at the box's top-left, with a dashed outline of that size (the row will stretch to it).
    if (cropDrawBox && cropPreview && selectedCropAnnotationId === cropPreview.annotationId) {
      const previewRect = boxPixelRect(cropDrawBox, layout)
      const target = cropTargetSize(previewRect.width, cropPreview.aspect)
      ctx.drawImage(cropPreview.image, previewRect.x, previewRect.y, target.width, target.height)
      ctx.save()
      ctx.strokeStyle = chrome.accent
      ctx.lineWidth = 1.5
      ctx.setLineDash([5, 3])
      ctx.strokeRect(previewRect.x, previewRect.y, target.width, target.height)
      ctx.restore()
    }

    // 10.7.12 - live preview of an armed Trend Shape drawn across a range: the real shape, in the swatch colour, over the snapped box of
    // whole cells (drawCellShape is the same function every committed shape uses), with a dashed outline of the box.
    if (cellShapeDrawBox && armedCellShape) {
      const previewRect = boxPixelRect(cellShapeDrawBox, layout)
      drawCellShape(ctx, armedCellShape, nextDropColor, previewRect)
      ctx.save()
      ctx.strokeStyle = chrome.accent
      ctx.lineWidth = 1.5
      ctx.setLineDash([5, 3])
      ctx.strokeRect(previewRect.x, previewRect.y, previewRect.width, previewRect.height)
      ctx.restore()
    }

    // §10.5's Left/Right handles — only for the sole selected crop cell (see
    // singleSelectedCropCell's own comment for the visibility-gating decision). Drawn after the
    // row loop so they sit on top of every cell's borders, not just their own. Harmless to draw
    // here even while a drag is live (redrawCellLive redraws the identical fixed positions on top
    // per mousemove, §10.5 — the window/handles never move mid-drag) — keeping this unconditional
    // avoids a one-frame handle blink between mousedown and the first mousemove.
    if (singleSelectedCropCell) {
      const rowIndex = rowIndexOf(singleSelectedCropCell)
      const positions = rowIndex >= 0 ? alignmentHandlePositionsFor(singleSelectedCropCell, layout, rowIndex) : null
      if (positions) {
        drawAlignmentHandleGlyph(ctx, positions.left.x, positions.left.y)
        drawAlignmentHandleGlyph(ctx, positions.right.x, positions.right.y)
      }
      // §10.5.2 - the height strips: a thin translucent band inside the crop's top and bottom edge (same visibility as the Left / Right handles).
      const strips = rowIndex >= 0 ? heightStripRect(singleSelectedCropCell, rowIndex) : null
      if (strips) {
        ctx.save()
        ctx.fillStyle = withAlpha(chrome.accent, 0.28)
        ctx.fillRect(strips.x, strips.top, strips.width, strips.strip)
        ctx.fillRect(strips.x, strips.bottom - strips.strip, strips.width, strips.strip)
        ctx.restore()
      }
    }
    // Alignment guides (dashed sub-column lines + horizontal midline) for whichever cell is
    // actively being dragged, if any — scoped to that ONE cell only (drawAlignmentGuides' own
    // comment). Reads the ref directly rather than needing it in the effect's own dependency
    // array: isAlignmentDragInProgress (which IS a dependency) toggles true/false in lockstep with
    // this ref being set/cleared, so whenever this effect re-runs because that flag changed, the
    // ref already reflects the correct value for that same render.
    if (isAlignmentDragInProgress && alignmentDragRef.current) {
      const drag = alignmentDragRef.current
      const drawY = drag.rowTop + verticalOffsetFor(drag.verticalAlign, drag.rowHeight, drag.frameHeightPx)
      drawAlignmentGuides(ctx, drag.cell, layout.columnX, drag.rect, drag.rowTop, drag.rowHeight, drawY + drag.frameHeightPx / 2)
    }

    // §10.7.6's fill handle — glyph drawn whenever a fillable LINE is selected (and not mid-edit),
    // regardless of content type (unlike the alignment handles above, crop-only) — see
    // fillLineSelection's own comment for why this deliberately doesn't reuse isEditBlockedCell.
    // Drawn after the alignment-handle block so both can coexist visually on a selected crop cell
    // without either one clipping the other. [extension, spec.md §10.7.6] Positioned at the LAST
    // cell in the line (bottom-right-most), matching where the handle sits for a multi-cell line —
    // for N=1 this is the same single cell as before.
    if (fillLineSelection) {
      const lastCell = fillLineSelection.cells[fillLineSelection.cells.length - 1]
      const rowIndex = rowIndexOf(lastCell)
      if (rowIndex >= 0) {
        const pos = fillHandlePositionFor(lastCell, layout, rowIndex)
        drawFillHandleGlyph(ctx, pos.x, pos.y)
      }
    }
    // Live fill-drag preview — a dashed outline (ALIGNMENT_DASH_PATTERN, §10.7.6's own spec text:
    // "same dash convention already used for §10.5's own live-drag feedback") around the
    // currently-computed destination range, extrapolating past the grid's current bounds via
    // extrapolatedBoundary when the drag has gone past the last row/column (§10.7.4's own
    // auto-expand preview precedent — Paste doesn't have a live drag preview to match, but the
    // underlying "the destination can legitimately be past the current grid" concept is the same).
    //
    // [extension, spec.md §10.7.6] Both x and y extents are now derived from the source LINE's own
    // lineMin*/lineMax* boundaries (not a single cell's cellPixelRect) — this single formula
    // already produces the right shape for every case without an explicit perpendicular branch:
    // non-perpendicular, the cross-axis line-min/max collapse to one row/column (a normal
    // 1-row/1-column-thick strip, as before); perpendicular, the cross-axis line-min/max span the
    // WHOLE source line's own width/height, correctly widening the preview into the 2D block that
    // gets filled (e.g. a 2-column horizontal source dragged downward previews a 2-column-wide
    // swath, not a 1-column strip). For N=1, lineMin===lineMax on both axes, exactly matching the
    // old single-cell rect.
    if (fillDragPreview && fillDragRef.current) {
      const drag = fillDragRef.current
      ctx.save()
      ctx.strokeStyle = chrome.accent
      ctx.lineWidth = 1.5
      ctx.setLineDash(ALIGNMENT_DASH_PATTERN)
      if (fillDragPreview.axis === 'column') {
        const x1 = extrapolatedBoundary(Math.min(drag.lineMinColumn, fillDragPreview.rangeStart), layout.columnX)
        const x2 = extrapolatedBoundary(Math.max(drag.lineMaxColumn + 1, fillDragPreview.rangeEnd + 1), layout.columnX)
        const y1 = extrapolatedBoundary(drag.lineMinRow, layout.rowY)
        const y2 = extrapolatedBoundary(drag.lineMaxRow + 1, layout.rowY)
        ctx.strokeRect(x1, y1, x2 - x1, y2 - y1)
      } else {
        const y1 = extrapolatedBoundary(Math.min(drag.lineMinRow, fillDragPreview.rangeStart), layout.rowY)
        const y2 = extrapolatedBoundary(Math.max(drag.lineMaxRow + 1, fillDragPreview.rangeEnd + 1), layout.rowY)
        const x1 = extrapolatedBoundary(drag.lineMinColumn, layout.columnX)
        const x2 = extrapolatedBoundary(drag.lineMaxColumn + 1, layout.columnX)
        ctx.strokeRect(x1, y1, x2 - x1, y2 - y1)
      }
      ctx.setLineDash([])
      ctx.restore()
    }
    ctx.restore()
    // Prompt 285 (K-9): CSS px relative to the canvas, the same transform the inline editor uses (GRID_ORIGIN + logical, x renderScale)
    const toCss = (v: number): number => Number(((GRID_ORIGIN + v) * renderScale).toFixed(2))
    canvas.dataset.textBoxes = JSON.stringify(drawnTextBoxes.map((b) => ({ row: b.row, col: b.col, left: toCss(b.left), right: toCss(b.right), top: toCss(b.top), bottom: toCss(b.bottom) })))

    if (!hideGridlines) {
      // Axis strip highlight — orange behind the label of any column/row that's part of the
      // current selection, or is the one actively being drag-reordered (spreadsheet-header
      // convention: both axes highlight together, whichever one the selection/drag actually spans).
      const highlightColumns = new Set(selectedColumnIndices)
      if (gridDrag.kind === 'columnReorder') {
        for (let c = gridDrag.columnIndex; c < gridDrag.columnIndex + gridDrag.spanWidth; c++) highlightColumns.add(c)
      }
      const highlightRows = new Set(selectedRowIndices)
      if (gridDrag.kind === 'rowReorder') for (let r = gridDrag.rowIndex; r < gridDrag.rowIndex + gridDrag.rowCount; r++) highlightRows.add(r)
      ctx.fillStyle = 'rgba(245, 158, 11, 0.35)'
      for (const col of highlightColumns) {
        if (col === 0 || col === columnCount - 1) continue
        ctx.fillRect(GRID_ORIGIN + layout.columnX[col], REORDER_GRIP_BAND_THICKNESS, layout.columnWidths[col], AXIS_STRIP_THICKNESS)
      }
      for (const rowIndex of highlightRows) {
        if (!rows[rowIndex]) continue
        ctx.fillRect(REORDER_GRIP_BAND_THICKNESS, GRID_ORIGIN + layout.rowY[rowIndex], AXIS_STRIP_THICKNESS, layout.rowY[rowIndex + 1] - layout.rowY[rowIndex])
      }

      // Axis labels (cosmetic, positional — recomputed from array index every render so relabeling
      // after any insert/delete/reorder is automatic and the sequence never has gaps/repeats).
      // Column axis strip (top, above the grid): numbering, but the leftmost and rightmost label
      // columns get none — column index 1 (the second column) is lane "1" to the user.
      ctx.fillStyle = chrome.headerText
      ctx.font = '10px sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      for (let col = 0; col < columnCount; col++) {
        if (col === 0 || col === columnCount - 1) continue
        const cx = GRID_ORIGIN + (layout.columnX[col] + layout.columnX[col + 1]) / 2
        ctx.fillText(String(col), cx, REORDER_GRIP_BAND_THICKNESS + AXIS_STRIP_THICKNESS / 2)
      }
      // Row axis strip (left of the grid): regular lettering, one per row, no exclusions.
      rows.forEach((_row, rowIndex) => {
        const cy = GRID_ORIGIN + (layout.rowY[rowIndex] + layout.rowY[rowIndex + 1]) / 2
        ctx.fillText(rowLetter(rowIndex), ROW_LABEL_CENTER_X, cy)
      })

      // Hover "+" icons (§10.2) — flat monochrome, matching this app's plain-glyph convention
      // (Stepper's own [−]/[+] buttons) rather than a pictographic icon.
      const drawPlusIcon = (cx: number, cy: number): void => {
        ctx.beginPath()
        ctx.arc(cx, cy, PLUS_ICON_RADIUS, 0, Math.PI * 2)
        ctx.fillStyle = chrome.accent
        ctx.fill()
        ctx.strokeStyle = chrome.onAccent
        ctx.lineWidth = 1.5
        ctx.beginPath()
        ctx.moveTo(cx - PLUS_ICON_RADIUS * 0.55, cy)
        ctx.lineTo(cx + PLUS_ICON_RADIUS * 0.55, cy)
        ctx.moveTo(cx, cy - PLUS_ICON_RADIUS * 0.55)
        ctx.lineTo(cx, cy + PLUS_ICON_RADIUS * 0.55)
        ctx.stroke()
      }
      if (gridDrag.kind === 'none') {
        // The last column/row boundary's centre coincides with the canvas's own right/bottom edge
        // (canvasLogicalWidth/Height === GRID_ORIGIN + totalWidth/Height exactly). Row
        // 40: drawn at its true, unclamped centre — the backing store above is now padded by
        // PLUS_ICON_RADIUS on right/bottom specifically so this full circle has room to render
        // without being clipped, rather than shifting the centre inward off the true boundary.
        if (hoverColBoundary !== null) {
          const cx = GRID_ORIGIN + layout.columnX[hoverColBoundary]
          drawPlusIcon(cx, REORDER_GRIP_BAND_THICKNESS + AXIS_STRIP_THICKNESS / 2)
        }
        if (hoverRowBoundary !== null) {
          const cy = GRID_ORIGIN + layout.rowY[hoverRowBoundary]
          drawPlusIcon(REORDER_GRIP_BAND_THICKNESS + AXIS_STRIP_THICKNESS / 2, cy)
        }
      }

      // Reorder-grip glyph — a small stack of horizontal ticks, shown in the outer row/column
      // margin only while its matching line is hovered and no drag is already active (§10.2.1).
      const drawReorderGrip = (cx: number, cy: number): void => {
        ctx.strokeStyle = chrome.muted
        ctx.lineWidth = 1.5
        for (const dy of [-3, 0, 3]) {
          ctx.beginPath()
          ctx.moveTo(cx - GRIP_GLYPH_WIDTH / 2, cy + dy)
          ctx.lineTo(cx + GRIP_GLYPH_WIDTH / 2, cy + dy)
          ctx.stroke()
        }
      }
      if (hoverColIndex !== null && gridDrag.kind === 'none') {
        const cx = GRID_ORIGIN + (layout.columnX[hoverColIndex] + layout.columnX[hoverColIndex + 1]) / 2
        drawReorderGrip(cx, COLUMN_GRIP_CENTER_Y)
      }
      if (hoverRowIndex !== null && gridDrag.kind === 'none') {
        const cy = GRID_ORIGIN + (layout.rowY[hoverRowIndex] + layout.rowY[hoverRowIndex + 1]) / 2
        drawReorderGrip(ROW_GRIP_CENTER_X, cy)
      }

      // Live drag preview: a translucent overlay over the row/column actually being moved, at its
      // current (pre-drop) position — the insertion line below shows WHERE it'll land, this shows
      // WHAT is moving, so dragging is legible without actually animating cell content mid-drag.
      // Gated on gridDragMoved (see its own comment) — a plain header click that never turns into an
      // actual drag shows neither, just the ordinary cell-selection highlight.
      if (gridDragMoved && gridDrag.kind === 'columnReorder') {
        const spanX = GRID_ORIGIN + layout.columnX[gridDrag.columnIndex]
        const spanWidthPx = layout.columnX[gridDrag.columnIndex + gridDrag.spanWidth] - layout.columnX[gridDrag.columnIndex]
        ctx.fillStyle = withAlpha(chrome.accent, 0.12)
        ctx.fillRect(spanX, GRID_ORIGIN, spanWidthPx, totalHeight)
      } else if (gridDragMoved && gridDrag.kind === 'rowReorder') {
        const y = GRID_ORIGIN + layout.rowY[gridDrag.rowIndex]
        const h = (layout.rowY[gridDrag.rowIndex + gridDrag.rowCount] ?? layout.rowY[gridDrag.rowIndex + 1]) - layout.rowY[gridDrag.rowIndex]
        ctx.fillStyle = withAlpha(chrome.accent, 0.12)
        ctx.fillRect(GRID_ORIGIN, y, totalWidth, h)
      }

      // Live insertion-line indicator during an active row/column reorder drag (§10.2.1) — solid,
      // deliberately distinct from the dashed gridlines toggle and §10.5.1's dashed alignment lines.
      if (gridDragMoved && dragInsertionBoundary !== null) {
        ctx.strokeStyle = chrome.accent
        ctx.lineWidth = INSERTION_LINE_WIDTH
        ctx.beginPath()
        if (gridDrag.kind === 'rowReorder') {
          const y = GRID_ORIGIN + layout.rowY[dragInsertionBoundary]
          ctx.moveTo(GRID_ORIGIN, y)
          ctx.lineTo(GRID_ORIGIN + totalWidth, y)
        } else if (gridDrag.kind === 'columnReorder') {
          const x = GRID_ORIGIN + layout.columnX[dragInsertionBoundary]
          ctx.moveTo(x, GRID_ORIGIN)
          ctx.lineTo(x, GRID_ORIGIN + totalHeight)
        }
        ctx.stroke()
      }
    }

    ctx.restore()
    // `rowIndexOf` deliberately excluded — a fresh closure over `rows` every render, but `rows`
    // itself is already a dependency below, so it alone is the correct trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    layout,
    rows,
    columnCount,
    totalWidth,
    totalHeight,
    canvasLogicalWidth,
    canvasLogicalHeight,
    canvasExtraRight,
    canvasExtraBottom,
    renderScale,
    selection,
    hoverColBoundary,
    hoverRowBoundary,
    hoverColIndex,
    hoverRowIndex,
    gridDrag,
    gridDragMoved,
    dragInsertionBoundary,
    selectedColumnIndices,
    selectedRowIndices,
    panel.cellsByRow,
    panel.groupsById,
    cellBitmaps,
    missingCells,
    isAlignmentDragInProgress,
    singleSelectedCropCell,
    fillLineSelection,
    fillDragPreview,
    contents?.shapes,
    shapeDrawTool,
    shapeDrawPreview,
    cellShapeDrawBox,
    cropDrawBox,
    cropPreview,
    selectedCropAnnotationId,
    armedCellShape,
    nextDropColor,
    selectedShapeId,
    shapeDragPreview,
    hideGridlines,
    themeRevision
  ])

  // Escape's grid-side effects (close an open toolbar menu → cancel a live shape-draw tool →
  // clear a plainly-selected, not-being-edited cell/range or shape) must fire deterministically.
  // The main window-level handler below already implements this precedence, but Upload & Label's
  // ImageCanvas stays MOUNTED while its tab is hidden (`display:none`, not unmounted), so
  // useCropCanvasInteraction's own window-level Escape listener is still live — and while an
  // image crop tool is active, its frequent effect re-registration + state updates on that same
  // keystroke leave the bubble-phase grid handler pre-empted, so Escape silently did nothing.
  // Mirroring that precedence here in the CAPTURE phase makes it independent of listener order.
  // It deliberately does NOT preventDefault, so the other module still gets to reset its crop
  // tool on the same press.
  useEffect(() => {
    function handleGridEscapeInCapture(e: KeyboardEvent): void {
      if (e.key !== 'Escape') return
      if (isEditableTarget(e.target)) return // the entry-bar / inline overlay owns Escape while editing
      if (editingCellId !== null || isEditingShapeText || boundAnnotationReplacement || cellShapeReplace || cropDrawReplace) return
      // 10.4.2 - Esc mid-drag cancels the crop draw (the crop stays armed); every other handler is told nothing happened. With no drag in
      // progress Esc behaves exactly as before (it exits the armed crop through the existing path).
      if (cropDrawRef.current) {
        cropDrawRef.current = null
        setCropDrawBox(null)
        e.stopImmediatePropagation()
        return
      }
      if (cellSizeMenuOpen || angleMenuOpen || exportMenuOpen || bordersMenuOpen || alignmentMenuOpen || tickMenuOpen) {
        stickyAlignmentRef.current = false
        setTickMenuOpen(false)
        tickMenuPinnedRef.current = false
        setCellSizeMenuOpen(false)
        setAngleMenuOpen(false)
        angleMenuPinnedRef.current = false
        setExportMenuOpen(false)
        setBordersMenuOpen(false)
        setAlignmentMenuOpen(false)
        return
      }
      // 10.7.12 - Esc mid-drag cancels the draw (the shape stays armed); with nothing in progress it disarms the Trend Shape. The other
      // Escape handler below must not ALSO act on this same keystroke.
      if (cellShapeDrawRef.current || armedCellShape) {
        cellShapeEscHandledRef.current = e
        if (cellShapeDrawRef.current) {
          cellShapeDrawRef.current = null
          setCellShapeDrawBox(null)
        } else {
          setArmedCellShape(null)
        }
        return
      }
      if (shapeDrawTool) {
        shapeDrawRef.current = null
        setShapeDrawPreview(null)
        setShapeDrawTool(null)
        return
      }
      if (selectedCellKeys.size === 0 && selectedShapeId === null) return
      headerRangeSelectRef.current = null
      clearSelection()
      setSelectedShapeId(null)
      onExitCropInsertion()
    }
    window.addEventListener('keydown', handleGridEscapeInCapture, true)
    return () => window.removeEventListener('keydown', handleGridEscapeInCapture, true)
  }, [
    editingCellId,
    isEditingShapeText,
    selectedCellKeys,
    selectedShapeId,
    shapeDrawTool,
    armedCellShape,
    cellShapeReplace,
    cropDrawReplace,
    setArmedCellShape,
    boundAnnotationReplacement,
    cellSizeMenuOpen,
    angleMenuOpen,
    exportMenuOpen,
    bordersMenuOpen,
    alignmentMenuOpen,
    tickMenuOpen,
    clearSelection,
    onExitCropInsertion
  ])

  // Keyboard: Escape clears cell selection (consistent with every other selection model in this
  // app) AND exits crop-insertion mode — without the latter, a crop left selected in the browser
  // has no way to be deselected, so every subsequent cell click keeps inserting it regardless of
  // Escape. Backspace/Delete on a selection containing crop cell(s) clears their content back to
  // 'empty' (computeLayout's own default-height fallback then takes care of row height).
  // Also handles: §3.4's Ctrl/Cmd+B/I/U formatting shortcuts (same toggle functions the toolbar
  // buttons call), and §10.7.1's printable-character/Enter/F2 text-edit entry — both gated behind
  // the SAME `isEditableTarget` guard already at the top (so neither ever fires while the title
  // input, entry bar, or inline overlay already has focus — editingCellId is non-null exactly
  // when one of the latter two does, but the guard covers all three uniformly since it checks the
  // actual DOM focus target, not component state).
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      // P54's own modal owns Enter/Escape while it is open; without this early return, this
      // pre-existing window listener could start cell editing before the modal confirms.
      if (boundAnnotationReplacement || cellShapeReplace || cropDrawReplace) {
        e.preventDefault()
        return
      }
      // 10.7.12 - the capture-phase handler already used this Escape for the armed Trend Shape.
      if (cellShapeEscHandledRef.current === e) return
      // §10.7.3 — Word-style font-size ladder. This deliberately runs before the ordinary
      // editable-target return below: unlike the rest of the grid shortcuts, it must remain
      // available while the selected cell is being edited through either textarea surface.
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === '>' || e.key === '<')) {
        const target = e.target instanceof HTMLElement ? e.target : null
        const focusIsInPanelTitle = target?.classList.contains('bs-figure-grid-title-input')
        const focusIsInModal = target?.closest('.bs-modal-overlay, [role="dialog"], [aria-modal="true"]') != null
        if (selectedCells.length === 0 && !selectedTextBoxShape) return
        if (pasteImageState || focusIsInPanelTitle || focusIsInModal) return

        e.preventDefault()
        const base = currentFontSize ?? 12
        const next = e.key === '>'
          ? (FONT_SIZE_LADDER.find((size) => size > base) ?? FONT_SIZE_LADDER[FONT_SIZE_LADDER.length - 1])
          : ([...FONT_SIZE_LADDER].reverse().find((size) => size < base) ?? FONT_SIZE_LADDER[0])
        if (next !== base) applyStylePatch({ fontSize: next })
        return
      }
      if (isEditableTarget(e.target)) return
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.altKey &&
        e.key.toLowerCase() === 'a' &&
        document.activeElement === canvasRef.current
      ) {
        e.preventDefault()
        if (rows.length > 0 && columnCount > 0) {
          selection.selectRect({ row: 0, column: 0 }, { row: rows.length - 1, column: columnCount - 1 })
        }
        return
      }
      if (e.key === 'Escape') {
        // Post-launch addition: Escape closes the nearer overlay first — an open toolbar dropdown — rather
        // than also clearing the cell selection underneath it in the same keystroke; a second
        // Escape (now that both menus are closed) clears the selection as before.
        if (cellSizeMenuOpen || angleMenuOpen || exportMenuOpen || bordersMenuOpen || alignmentMenuOpen || tickMenuOpen) {
          stickyAlignmentRef.current = false
          setTickMenuOpen(false)
          tickMenuPinnedRef.current = false
          setCellSizeMenuOpen(false)
          setAngleMenuOpen(false)
          angleMenuPinnedRef.current = false
          setExportMenuOpen(false)
            setBordersMenuOpen(false)
          setAlignmentMenuOpen(false)
          return
        }
        // §10.6 — a live shape-draw gesture (if any) is cancelled first, same "nearer overlay
        // closes first" priority as the dropdown-menu case above; shape-draw MODE itself (armed,
        // not yet mid-drag) exits on the same keystroke too, matching crop-insertion-mode's own
        // Escape-exits convention right below.
        if (shapeDrawTool) {
          shapeDrawRef.current = null
          setShapeDrawPreview(null)
          setShapeDrawTool(null)
          return
        }
        e.preventDefault()
        headerRangeSelectRef.current = null
        selection.clearSelection()
        setSelectedShapeId(null)
        onExitCropInsertion()
        return
      }
      if (e.key === 'Backspace' || e.key === 'Delete') {
        // §10.6 — a selected shape deletes as a plain row delete, no "empty state" ambiguity (a
        // shape either exists or it doesn't). Checked first: selectedShapeId/selectedCells are
        // mutually exclusive, but this keeps the branch explicit rather than relying on that.
        if (selectedShapeId) {
          e.preventDefault()
          const shapeIdToDelete = selectedShapeId
          setSelectedShapeId(null)
          void runPanelMutation(() => window.api.figurePanels.deletePanelShape(shapeIdToDelete))
          return
        }
        // §8.4.2 — corrected: a right-side (MW-label) bound-annotation cell clears exactly like
        // any other non-empty text cell now. The old exclusion here ("no 'empty' state that makes
        // sense while its mark data still exists") didn't actually hold up — clearCellContent
        // (figurePanelRepository.ts) is already fully generic (UPDATE ... content_type='empty',
        // text_value=NULL ... WHERE id=?, no content-type-specific exclusion of its own), so
        // "clearing" a bound-annotation cell has always just meant reverting text_value to NULL,
        // the same as any other text cell. isEditBlockedCell (direct-typing/double-click-to-edit)
        // is UNCHANGED — that restriction is unrelated to deletion and still fully valid.
        // §10.7.8 — extended: a cell whose content_type is already 'empty' can still be carrying a
        // corner triangle (a decoration independent of content_type) — previously skipped entirely
        // here, so Backspace/Delete on a triangle-only cell silently did nothing.
        const clearableIds = clearableCellIds(selectedCells)
        if (clearableIds.length === 0) return
        e.preventDefault()
        void runPanelMutation(() => window.api.figurePanels.clearCellContent(clearableIds))
        return
      }
      // §10.6 — Ctrl/Cmd+C with a shape selected. A separate top-level check from the
      // selectedCells-gated block right below: selectedShapeId/selectedCells are mutually
      // exclusive, so that block's own `selectedCells.length > 0` guard would never even see
      // this case.
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'c' && selectedShapeId) {
        e.preventDefault()
        copySelectedShapeToClipboard()
        return
      }
      // §10.6 — Paste, checked at the FRONT of the existing §10.4.1 precedence chain (below),
      // gated on lastCopyKind rather than "is panelShapeClipboard merely non-null" — a stale
      // shape-copy from earlier in the session must never outrank a MORE RECENT cell-range copy.
      // Also a separate top-level check, same reasoning as the Ctrl/Cmd+C branch above: a
      // shape-paste doesn't require any cell to be selected at all (unlike both branches of the
      // existing chain it sits ahead of), so it can't live inside that block's own
      // selectedCells.length > 0 guard either. Falling through here (lastCopyKind !== 'shape', or
      // no panelShapeClipboard) reaches the EXISTING chain completely unchanged, below.
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'v' && lastCopyKind === 'shape' && panelShapeClipboard) {
        e.preventDefault()
        pastePanelShapeClipboard()
        return
      }
      const scriptShortcut = verticalScriptShortcut(e)
      if (scriptShortcut && (selectedCells.length > 0 || selectedTextBoxShape)) {
        // Formatting wins over the later grid magnification listener only while a real Figure
        // Grid target is selected. Without one this branch is skipped, preserving Ctrl/Cmd +/-.
        e.preventDefault()
        e.stopImmediatePropagation()
        if (scriptShortcut === 'subscript') toggleSubscript()
        else toggleSuperscript()
        return
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && selectedCells.length > 0) {
        const key = e.key.toLowerCase()
        if (key === 'b' || key === 'i' || key === 'u') {
          e.preventDefault()
          if (key === 'b') toggleBold()
          else if (key === 'i') toggleItalic()
          else toggleUnderline()
          return
        }
        // §10.7.4's Copy/Paste — this block's own guard (selectedCells.length > 0) already keeps
        // it from firing while nothing's selected; isEditableTarget at the top of this handler
        // keeps it from firing while the entry bar/overlay/title input has focus, so Ctrl/Cmd+C/V
        // used for normal text editing there is completely unaffected.
        if (key === 'c') {
          e.preventDefault()
          // Prompt 267 (MO-1): Ctrl-picked cells that are not one block are not copied: say why (it did nothing silently before)
          if (!canCopyNow) {
            showToast(COPY_APART_REFUSAL, 'error')
            return
          }
          copySelection()
          return
        }
        // Cut (post-launch addition) — copy, then clear the same cells, reusing copy's own
        // contiguous-rectangle requirement (canCopyNow). §8.4.2 — corrected: same fix as
        // Backspace/Delete above, a right-side MW-label cell within the cut range now clears
        // exactly like any other text cell; it's still captured in the clipboard snapshot either way.
        if (key === 'x') {
          e.preventDefault()
          if (!canCopyNow) {
            showToast(COPY_APART_REFUSAL, 'error')
            return
          }
          // §10.7.4 — clear exactly what Copy captured (the merge-grown range), not just the cells the
          // raw selection touched, so a Cut across a merge empties it fully and a later Paste cannot
          // duplicate content that stayed behind. One clearCellContent call = one undo step.
          const capturedCells = copySelection()
          // §10.7.8 — same extension as the Backspace/Delete handler's own identical filter above.
          const clearableIds = clearableCellIds(capturedCells)
          if (clearableIds.length > 0) void runPanelMutation(() => window.api.figurePanels.clearCellContent(clearableIds))
          return
        }
        if (key === 'v') {
          if (cellClipboard) {
            // §10.4.1 [design decision, spec.md] — cellClipboard non-null takes priority over
            // everything below, checked FIRST: the two data channels don't actually overlap
            // (cellClipboard is renderer-only React state, §10.7.4's own "no database write"
            // note — it never touches the OS clipboard), but ordering the check this way keeps
            // that guarantee explicit rather than incidental, so this new feature can never
            // hijack an existing in-app range-copy/paste workflow.
            e.preventDefault()
            pasteClipboard()
            return
          }
          // §10.4.1 — exactly one EMPTY cell selected: check the OS clipboard for an image.
          if (selectedCells.length === 1 && selectedCells[0].content_type === 'empty') {
            e.preventDefault()
            void beginClipboardImagePaste(selectedCells[0])
          }
          return
        }
        // §10.7.3's sub/superscript shortcuts collide with §3.4's Ctrl/Cmd+=/+ zoom-in shortcut
        // (confirmed by reading that effect's own keydown handler directly — it matches
        // e.key==='='||'+' with no shiftKey or selection gating at all, so both would otherwise
        // fire for the same keystroke). Resolved by giving formatting priority whenever cells are
        // actually selected (this block's own guard already requires that), and calling
        // stopImmediatePropagation() so the zoom effect's listener (registered after this one,
        // later in the component) never sees the event. With nothing selected, this block doesn't
        // run at all, so Ctrl+=/+ still zooms exactly as before.
        // Checked explicitly against e.shiftKey rather than trusting '=' vs '+' alone to already
        // encode it — confirmed via testing that at least one environment (Playwright's synthetic
        // key events) reports e.key as the unshifted '=' even with shiftKey true for Shift+=,
        // unlike a real keyboard driver's translation; relying on key alone would make Ctrl+Shift+=
        // silently fire Subscript instead of Superscript there.
      }
      if (!singleSelectedEditableCell || e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key === 'Enter' || e.key === 'F2') {
        e.preventDefault()
        beginTextEdit(singleSelectedEditableCell, 'enter')
        return
      }
      if (e.key.length === 1) {
        // Without this, the browser's own default action (insert-character) still fires on the
        // newly-focused overlay textarea once beginTextEdit's synchronous focus() call lands
        // within this same keydown dispatch — duplicating the very first character typed.
        e.preventDefault()
        beginTextEdit(singleSelectedEditableCell, 'direct', e.key)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- beginTextEdit and runPanelMutation are recreated every render; adding them would re-bind this key listener on every render
  }, [
    selection,
    boundAnnotationReplacement,
    cellShapeReplace,
    cropDrawReplace,
    onExitCropInsertion,
    selectedCells,
    rows,
    columnCount,
    selectedTextBoxShape,
    currentFontSize,
    applyStylePatch,
    pasteImageState,
    singleSelectedEditableCell,
    toggleBold,
    toggleItalic,
    toggleUnderline,
    toggleSubscript,
    toggleSuperscript,
    canCopyNow,
    copySelection,
    cellClipboard,
    pasteClipboard,
    beginClipboardImagePaste,
    cellSizeMenuOpen,
    angleMenuOpen,
    exportMenuOpen,
    bordersMenuOpen,
    alignmentMenuOpen,
    tickMenuOpen,
    shapeDrawTool,
    selectedShapeId,
    panelShapeClipboard,
    lastCopyKind,
    copySelectedShapeToClipboard,
    pastePanelShapeClipboard
  ])

  // FE-2: Esc while `Drag to resize` is on ends it (a drag in progress is discarded), capture phase like the height drag below.
  useEffect(() => {
    if (!dragResizeOn) return
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      cancelResizeDragRef.current()
      setDragResizeOn(false)
      setHoverResizeEdge(null)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [dragResizeOn])
  // A figure switch ends the mode (it is per open figure, never stored).
  useEffect(() => {
    cancelResizeDragRef.current()
    setDragResizeOn(false)
    setHoverResizeEdge(null)
  }, [panelId])

  // §10.5.2 - Esc during a height drag discards it (capture phase, so nothing else treats the same keystroke as 'clear the selection').
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key !== 'Escape' || !heightDragRef.current) return
      e.preventDefault()
      e.stopPropagation()
      cancelHeightDragRef.current()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])
  const cancelHeightDragRef = useRef<() => void>(() => undefined)
  cancelHeightDragRef.current = cancelHeightDrag

  // §10.7.1 (rev 236) - the keyboard owner of a NON-editing selection. Everything it reads is kept in a ref refreshed every render, so the
  // listener is registered once. It never writes to the database (no undo entry, no last_edited_at) and works on a locked figure.
  const selectionRef = useRef(selection)
  selectionRef.current = selection
  const navCtxRef = useRef<{
    grid: NavGrid
    blocked: boolean
    hasSelection: boolean
    layout: FigureLayout | null
    renderScale: number
    cells: Map<string, FigureCellRow>
  } | null>(null)
  navCtxRef.current = {
    grid: navGrid,
    blocked:
      editingCellId !== null ||
      isEditingShapeText ||
      selectedShapeId !== null ||
      shapeDrawTool !== null ||
      armedCellShape !== null ||
      selectedCropAnnotationId !== null ||
      Boolean(boundAnnotationReplacement) ||
      Boolean(cellShapeReplace) ||
      Boolean(cropDrawReplace) ||
      Boolean(mergeBlocked) ||
      Boolean(pasteImageState),
    hasSelection: selection.selectedCells.size > 0,
    layout,
    renderScale,
    cells: new Map(rows.flatMap((row) => (panel.cellsByRow.get(row.id) ?? []).map((cell): [string, FigureCellRow] => [cell.id, cell])))
  }
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      const ctx = navCtxRef.current
      if (!ctx || ctx.blocked || !ctx.hasSelection || e.defaultPrevented || e.altKey || heightDragRef.current) return
      const key = e.key
      const arrow: NavDirection | null = key === 'ArrowUp' ? 'up' : key === 'ArrowDown' ? 'down' : key === 'ArrowLeft' ? 'left' : key === 'ArrowRight' ? 'right' : null
      if (!arrow && key !== 'Home' && key !== 'End' && key !== 'Tab') return
      const target = e.target
      if (isEditableTarget(target)) return
      if (target instanceof HTMLElement && target.closest('select, [role="radiogroup"], [role="listbox"], [role="menu"], [role="dialog"], .bs-modal-overlay')) return
      // Only while the grid itself (or nothing) has the focus: a toolbar button keeps its own Tab / arrow behaviour.
      const scroller = gridScrollRef.current
      if (!(target === document.body || (target instanceof Node && scroller?.contains(target) === true))) return

      const grid = ctx.grid
      const selected = selectionRef.current
      const keys = [...selected.selectedCells]
      const fallback = keys.length > 0 ? parseCellKey(keys[0]) : null
      const anchorCoord = selected.getAnchor() ?? fallback
      const focusCoord = selected.getFocus() ?? anchorCoord
      if (!anchorCoord || !focusCoord) return
      const anchor = blockAtCoordinate(grid, anchorCoord.row, anchorCoord.column)
      const focus = blockAtCoordinate(grid, focusCoord.row, focusCoord.column)
      if (!anchor || !focus) return

      const ctrl = e.ctrlKey || e.metaKey
      const topLeft = (id: string): { row: number; column: number } | null => {
        const block = grid.blocks.find((b) => b.id === id)
        return block ? { row: block.row, column: block.column } : null
      }
      const scrollBlockIntoView = (id: string): void => {
        const cell = ctx.cells.get(id)
        const lay = ctx.layout
        const block = grid.blocks.find((b) => b.id === id)
        const canvas = canvasRef.current
        if (!cell || !lay || !block || !scroller || !canvas) return
        const rect = cellPixelRect(cell, lay, block.row)
        const scale = ctx.renderScale
        requestAnimationFrame(() => {
          const scrollRect = scroller.getBoundingClientRect()
          const canvasRect = canvas.getBoundingClientRect()
          // The block's edges in scroller content coordinates; scroll only as far as needed to show it.
          const left = canvasRect.left - scrollRect.left + scroller.scrollLeft + (GRID_ORIGIN + rect.x) * scale
          const top = canvasRect.top - scrollRect.top + scroller.scrollTop + (GRID_ORIGIN + rect.y) * scale
          const right = left + rect.width * scale
          const bottom = top + rect.height * scale
          let nextLeft = scroller.scrollLeft
          let nextTop = scroller.scrollTop
          if (left < scroller.scrollLeft) nextLeft = left
          else if (right > scroller.scrollLeft + scroller.clientWidth) nextLeft = Math.min(left, right - scroller.clientWidth)
          if (top < scroller.scrollTop) nextTop = top
          else if (bottom > scroller.scrollTop + scroller.clientHeight) nextTop = Math.min(top, bottom - scroller.clientHeight)
          if (nextLeft !== scroller.scrollLeft || nextTop !== scroller.scrollTop) scroller.scrollTo({ left: Math.max(0, nextLeft), top: Math.max(0, nextTop) })
        })
      }
      const collapseTo = (id: string | null): boolean => {
        const at = id ? topLeft(id) : null
        if (!at || !id) return false
        selected.selectRange(at, at, at, at)
        scrollBlockIntoView(id)
        return true
      }
      const growTo = (focusId: string | null): boolean => {
        const at = focusId ? topLeft(focusId) : null
        const rect: NavRect | null = focusId ? navRangeOf(grid, anchor.id, focusId) : null
        if (!at || !rect || !focusId) return false
        selected.selectRange({ row: anchor.row, column: anchor.column }, at, { row: rect.r0, column: rect.c0 }, { row: rect.r1, column: rect.c1 })
        scrollBlockIntoView(focusId)
        return true
      }

      let handled = false
      if (key === 'Tab') {
        const next = navTab(grid, anchor.id, e.shiftKey)
        handled = next !== null && collapseTo(next)
      } else if (key === 'Home' || key === 'End') {
        const which = ctrl ? (key === 'Home' ? 'gridStart' : 'gridEnd') : key === 'Home' ? 'rowStart' : 'rowEnd'
        const next = navEdge(grid, e.shiftKey ? focus.id : anchor.id, which)
        handled = e.shiftKey ? growTo(next) : collapseTo(next)
      } else if (arrow) {
        if (e.shiftKey && !ctrl) {
          handled = growTo(navExtend(grid, anchor.id, focus.id, arrow)?.focusId ?? null)
        } else if (e.shiftKey && ctrl) {
          handled = growTo(navJump(grid, focus.id, arrow))
        } else if (ctrl) {
          handled = collapseTo(navJump(grid, anchor.id, arrow))
        } else {
          // At the grid edge the selection simply stays (handled, so the scroller does not also scroll).
          const next = navMove(grid, anchor.id, arrow)
          handled = next === null ? true : collapseTo(next)
        }
      }
      if (handled) e.preventDefault()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || isEditableTarget(e.target)) return
      const key = e.key.toLowerCase()
      if (key === 'g') {
        e.preventDefault()
        setHideGridlines((value) => !value)
        return
      }
      if (key !== 'm') return
      const actions = tableShortcutActionsRef.current
      if (e.shiftKey) {
        if (!actions.canSplit) return
        e.preventDefault()
        actions.split()
        return
      }
      if (!actions.canMerge) return
      e.preventDefault()
      actions.merge()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  // §10.7.1 — applies the pending cursor placement once the overlay textarea that just started
  // reflecting `editingText` has actually (re)rendered. Focus always goes to the inline overlay
  // first (the on-grid cell itself, matching the standard spreadsheet F2-edits-in-cell
  // convention) — the entry bar stays a passive mirror unless the user explicitly focuses it.
  // Deliberately keyed on editingCellId alone, not editingText — this should run exactly once per
  // edit-session start (when the overlay first mounts for this cell), not on every keystroke,
  // which would otherwise fight the user's own in-progress cursor position; the two refs read
  // inside don't need to be dependencies (stable identity, and eslint's own rule exempts ref reads).
  useEffect(() => {
    if (editingCellId === null) return
    if (pendingFocusTargetRef.current === 'entrybar') {
      // The entry bar already has focus (that's what started this edit session) — leave it there,
      // and leave its own click/typing-placed caret position alone rather than overriding it.
      pendingFocusTargetRef.current = 'overlay'
      pendingCursorRef.current = null
      return
    }
    const el = overlayTextareaRef.current
    if (!el) return
    el.focus()
    const cursor = pendingCursorRef.current
    pendingCursorRef.current = null
    if (cursor === 'selectAll') el.setSelectionRange(0, el.value.length)
    else el.setSelectionRange(el.value.length, el.value.length)
  }, [editingCellId])

  // §10.6.1 (row 46) — same focus-on-entry convention as the cell overlay's own effect immediately
  // above, simplified: a shape edit session always starts on-grid (no entry-bar equivalent for
  // shapes), so focus always goes straight to the shape overlay, no pendingFocusTargetRef branch
  // needed.
  //
  // **Bug fix, found via real Playwright-driven verification (not caught by typecheck/build):**
  // deliberately keyed on `selectedShape !== null` too, not `isEditingShapeText` alone. For an
  // EXISTING shape (double-click entry), selectedShape already resolves through contents.shapes on
  // the very same render isEditingShapeText flips true, so this made no visible difference there —
  // but for a FRESHLY DRAWN Text Box (commitShapeDraw's own draw-then-immediately-edit path),
  // isEditingShapeText and selectedShapeId are both set the instant the insert mutation's own
  // `.then()` resolves, while `contents.shapes` itself only catches up on a LATER render once the
  // panel's own data-invalidation refetch actually completes — so `editingShapeRect` (computed from
  // `selectedShape`, further down this render) is still null on that first pass, the overlay
  // `<textarea>` never mounts on that render, and `shapeOverlayTextareaRef.current` is null when an
  // effect keyed on isEditingShapeText ALONE fires and immediately no-ops. Since isEditingShapeText
  // itself doesn't change again, that effect would never re-fire once the overlay actually mounts a
  // beat later — leaving a freshly-drawn Text Box's overlay visible but genuinely UNfocused
  // (confirmed via document.activeElement in a real driven run). Adding selectedShape's own
  // presence as a second dependency makes this effect re-run at the exact moment the shape (and
  // therefore the overlay) actually becomes available, regardless of which render that lands on.
  const hasSelectedShape = selectedShape !== null
  useEffect(() => {
    if (!isEditingShapeText) return
    const el = shapeOverlayTextareaRef.current
    if (!el) return
    el.focus()
    const cursor = pendingShapeCursorRef.current
    pendingShapeCursorRef.current = null
    if (cursor === 'selectAll') el.setSelectionRange(0, el.value.length)
    else el.setSelectionRange(el.value.length, el.value.length)
  }, [isEditingShapeText, hasSelectedShape])

  // Prompt 288 (C-2): the entry bar no longer grows with its text (rev 149's auto-height measured a two-row textarea once a cell was selected, so the bar
  // jumped from 32 to 44 px). It keeps the startup height (CSS) and its text scrolls inside it.

  // §3.4's Ctrl/Cmd +/-/0 magnification shortcuts — identical handler to ImageCanvas.tsx's own,
  // so the same muscle-memory works in My Figures too.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if (!(e.ctrlKey || e.metaKey) || isEditableTarget(e.target)) return
      if (e.key === '=' || e.key === '+') {
        e.preventDefault()
        mag.zoomIn()
      } else if (e.key === '-') {
        e.preventDefault()
        mag.zoomOut()
      } else if (e.key === '0') {
        e.preventDefault()
        mag.resetToFit()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [mag])

  type Region =
    | { kind: 'corner' }
    | { kind: 'colGrip'; gx: number }
    | { kind: 'rowGrip'; gy: number }
    | { kind: 'colStrip'; gx: number }
    | { kind: 'rowStrip'; gy: number }
    | { kind: 'grid'; gx: number; gy: number }
    | { kind: 'outside' }

  // Typed as a minimal structural interface (not React.PointerEvent<HTMLCanvasElement> literally)
  // so the drag-and-drop crop-insertion handler below (a React.DragEvent, same clientX/clientY/
  // currentTarget shape) can reuse this exact same grid-region math rather than a second copy.
  const regionFromEvent = (e: { clientX: number; clientY: number; currentTarget: HTMLCanvasElement }): Region => {
    const rect = e.currentTarget.getBoundingClientRect()
    const x = (e.clientX - rect.left) / renderScale
    const y = (e.clientY - rect.top) / renderScale
    if (x < 0 || y < 0 || x > canvasLogicalWidth || y > canvasLogicalHeight) return { kind: 'outside' }
    if (y < REORDER_GRIP_BAND_THICKNESS && x >= GRID_ORIGIN) return { kind: 'colGrip', gx: x - GRID_ORIGIN }
    if (x < REORDER_GRIP_BAND_THICKNESS && y >= GRID_ORIGIN) return { kind: 'rowGrip', gy: y - GRID_ORIGIN }
    if (y >= REORDER_GRIP_BAND_THICKNESS && y < GRID_ORIGIN && x >= GRID_ORIGIN) return { kind: 'colStrip', gx: x - GRID_ORIGIN }
    if (x >= REORDER_GRIP_BAND_THICKNESS && x < GRID_ORIGIN && y >= GRID_ORIGIN) return { kind: 'rowStrip', gy: y - GRID_ORIGIN }
    if (x >= GRID_ORIGIN && y >= GRID_ORIGIN) return { kind: 'grid', gx: x - GRID_ORIGIN, gy: y - GRID_ORIGIN }
    return { kind: 'corner' }
  }

  // Same grid-local math as regionFromEvent's 'grid' case, but without the "outside" bounds cutoff
  // — an alignment-handle drag (§10.5) can legitimately move the pointer beyond the canvas's own
  // edges (dragging a handle far enough to zoom out past the visible grid), and still needs a
  // valid delta every frame.
  const gridLocalXY = (e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } => {
    const rect = e.currentTarget.getBoundingClientRect()
    return { x: (e.clientX - rect.left) / renderScale - GRID_ORIGIN, y: (e.clientY - rect.top) / renderScale - GRID_ORIGIN }
  }

  // §10.5 — is (gx, gy) within hit range of singleSelectedCropCell's Left/Right handle? Returns
  // null when there's no single selected crop cell, or the pointer isn't near either handle.
  const hitTestAlignmentHandle = (gx: number, gy: number): { cell: FigureCellRow; handle: 'left' | 'right'; rowIndex: number } | null => {
    if (!singleSelectedCropCell || !layout) return null
    const rowIndex = rowIndexOf(singleSelectedCropCell)
    if (rowIndex < 0) return null
    const positions = alignmentHandlePositionsFor(singleSelectedCropCell, layout, rowIndex)
    if (!positions) return null
    const distLeft = Math.hypot(gx - positions.left.x, gy - positions.left.y)
    const distRight = Math.hypot(gx - positions.right.x, gy - positions.right.y)
    if (distLeft > ALIGNMENT_HANDLE_HIT_RADIUS && distRight > ALIGNMENT_HANDLE_HIT_RADIUS) return null
    return { cell: singleSelectedCropCell, handle: distLeft <= distRight ? 'left' : 'right', rowIndex }
  }

  // §10.5.2 (rev 237) - the whole top / bottom edge of the sole selected crop cell is a height handle: a strip about 6 screen px tall, inside the crop's drawn
  // rect, the full width of the cell (or merged block). Never on a locked figure or a crop that spans several rows. The Left / Right handles are tested first.
  const heightStripRect = (cell: FigureCellRow, rowIndex: number): { x: number; width: number; top: number; bottom: number; strip: number } | null => {
    if (!layout || isLocked || cell.row_span > 1 || cell.frame_height_px === null) return null
    const rect = cellPixelRect(cell, layout, rowIndex)
    const shownHeight = cropCellHeightPx(cell, rect.width)!
    const drawY = rect.y + verticalOffsetFor(parseCellStyle(cell.style_json).verticalAlign, rect.height, shownHeight)
    const strip = Math.min(HEIGHT_STRIP_PX / renderScale, shownHeight / 2)
    return { x: rect.x, width: rect.width, top: drawY, bottom: drawY + shownHeight, strip }
  }
  const hitTestHeightEdge = (gx: number, gy: number): { cell: FigureCellRow; edge: HeightEdge; rowIndex: number } | null => {
    if (!singleSelectedCropCell) return null
    const rowIndex = rowIndexOf(singleSelectedCropCell)
    if (rowIndex < 0) return null
    const geometry = heightStripRect(singleSelectedCropCell, rowIndex)
    if (!geometry || gx < geometry.x || gx > geometry.x + geometry.width) return null
    if (gy >= geometry.top && gy <= geometry.top + geometry.strip) return { cell: singleSelectedCropCell, edge: 'top', rowIndex }
    if (gy >= geometry.bottom - geometry.strip && gy <= geometry.bottom) return { cell: singleSelectedCropCell, edge: 'bottom', rowIndex }
    return null
  }

  // §10.7.6 — is (gx, gy) within hit range of fillLineSelection's own fill handle? Same shape as
  // hitTestAlignmentHandle above, one handle instead of two. [extension, spec.md §10.7.6] The
  // handle itself still sits at a single point (the line's own last/bottom-right-most cell), so
  // hit-testing is unchanged in shape — only what's returned on a hit (the whole ordered line,
  // not one cell) is new.
  const hitTestFillHandle = (gx: number, gy: number): { cells: FigureCellRow[]; orientation: 'row' | 'column' } | null => {
    if (!fillLineSelection || !layout) return null
    const lastCell = fillLineSelection.cells[fillLineSelection.cells.length - 1]
    const rowIndex = rowIndexOf(lastCell)
    if (rowIndex < 0) return null
    const pos = fillHandlePositionFor(lastCell, layout, rowIndex)
    if (Math.hypot(gx - pos.x, gy - pos.y) > FILL_HANDLE_HIT_RADIUS) return null
    return fillLineSelection
  }

  // §10.7.1 — double-click enters text-edit mode, preserving existing content (see beginTextEdit's
  // own comment on the select-all approximation used in place of native click-position/word-
  // selection). React's synthetic onDoubleClick fires independently of the existing onPointerDown-
  // based selection logic above — a double-click's two constituent clicks each ALSO run that
  // selection logic as a normal side effect (harmless: the cell ends up selected either way).
  // Prompt 180 (UI-38): the column on a boundary's LEFT fits its widest single-column text cell (columnFit.ts, the real text layout).
  // No counting text = no write, so no undo step; otherwise ONE updateColumnWidth (one mutate, one undo step). A crop in the same column
  // scales with the new width and its row can grow (CG-4, derived at read), with no other write.
  const fitColumnToText = (boundary: number): void => {
    const column = boundary - 1
    if (column < 0 || !contents || !panelId || !layout) return
    const visible: FigureCellRow[] = []
    for (const row of rows) for (const cell of panel.cellsByRow.get(row.id) ?? []) if (isLayoutVisible(cell, panel.groupsById)) visible.push(cell)
    const width = columnFitWidth(
      visible,
      column,
      (cell): ShownCellText | null => {
        if (cell.text_value === null) return null
        const boundRef = tryParseBoundAnnotationJson(cell.text_value)
        if (boundRef === null) return { text: substituteGreek(cell.text_value), computed: false }
        if (boundRef.sideRelativeToImage !== 'left') return null // an MW ladder is drawn as placed marks, not a text layout: not measured
        const resolved = boundAnnotationData.get(cell.id)
        if (!resolved) return null
        return { text: substituteGreek(boundRef.nameSource === 'protein' ? resolved.proteinTarget : resolved.proteinName), computed: true }
      },
      getLineWidthMeasureCtx()
    )
    if (width === null) return
    const current = layout.columnX[column + 1] - layout.columnX[column] - columnGapAfter(layout, column)
    if (Math.abs(current - width) < 1e-9) return
    void runPanelMutation(() => window.api.figurePanels.updateColumnWidth(panelId, column, width))
  }

  // Prompt 180 (UI-38), user decision 2026-12-07 "Strip; delay insert": a click on a column boundary in the column strip still inserts a
  // column, but only once the double-click time (COLUMN_BOUNDARY_DOUBLE_CLICK_MS, Windows' default) has passed with no second press; a
  // second press on the same boundary within it fits the column instead, and inserts nothing.
  const pendingColumnInsertRef = useRef<{ boundary: number; timer: number } | null>(null)
  useEffect(() => () => {
    if (pendingColumnInsertRef.current) window.clearTimeout(pendingColumnInsertRef.current.timer)
    pendingColumnInsertRef.current = null
  }, [panelId])
  const pressColumnBoundary = (boundary: number): void => {
    const pending = pendingColumnInsertRef.current
    if (pending) {
      window.clearTimeout(pending.timer)
      pendingColumnInsertRef.current = null
      if (pending.boundary === boundary) {
        fitColumnToText(boundary)
        return
      }
      if (panelId) void runPanelMutation(() => window.api.figurePanels.insertColumn(panelId, pending.boundary)) // a press elsewhere: the first click's insert goes ahead now
    }
    if (!panelId) return
    const insertPanelId = panelId
    const timer = window.setTimeout(() => {
      pendingColumnInsertRef.current = null
      void runPanelMutation(() => window.api.figurePanels.insertColumn(insertPanelId, boundary))
    }, COLUMN_BOUNDARY_DOUBLE_CLICK_MS)
    pendingColumnInsertRef.current = { boundary, timer }
  }

  const handleGridDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>): void => {
    if (!layout) return
    const rect = e.currentTarget.getBoundingClientRect()
    const x = (e.clientX - rect.left) / renderScale - GRID_ORIGIN
    const y = (e.clientY - rect.top) / renderScale - GRID_ORIGIN
    if (x < 0 || y < 0 || x > totalWidth || y > totalHeight) return
    // §10.6.1 (row 46) — a Text Box double-click (selected or not, per spec) enters its own
    // text-edit mode instead of falling through to the cell lookup below. Checked first, same
    // "a shape's own body takes priority over whatever cell happens to sit underneath it"
    // precedence the mousedown handler's own shape-body-hit check already uses. Every other shape
    // type is deliberately left alone here — double-clicking one still falls through to the cell
    // lookup unchanged, exactly as it already did before this feature.
    const shapeHit = hitTestShapeBody(x, y)
    if (shapeHit) {
      if (shapeHit.shape_type === 'textBox') beginShapeTextEdit(shapeHit)
      return
    }
    const cell = cellAt(findRowIndex(y, layout.rowY), findColumnIndex(x, layout.columnX))
    if (!cell || isEditBlockedCell(cell)) return
    beginTextEdit(cell, 'dblclick')
  }

  if (!contents || !panelId) {
    return <div className="bs-figure-grid-empty">Select a figure on the left or create a new one.</div>
  }

  // §10.7.1's inline grid overlay — positioned in CSS pixels relative to `.bs-figure-grid-canvas-
  // wrap` (a plain shrink-to-fit `position:relative` box around the canvas, sized to exactly the
  // canvas's own rendered footprint), so this is just the cell's logical rect translated by
  // GRID_ORIGIN and scaled by renderScale — the SAME transform the canvas's own draw
  // effect applies, no separate "where is the canvas within its scrolling parent" offset needed.
  let editingCellRect: { left: number; top: number; width: number; height: number } | null = null
  // Live-preview WYSIWYG: the overlay is a plain <textarea>, so it can't reproduce vertical-align
  // or Canvas2D's exact metrics, but font size/family/weight/style/decoration/colour/textAlign are
  // all directly portable to CSS — sourced from the SAME parseCellStyle() the canvas draw loop
  // uses, scaled by renderScale so it matches the canvas's own on-screen size, not just its logical
  // one. Without this the overlay fell back to the toolbar's own fixed control font/size and never
  // reflected the cell's actual style, so typing looked nothing like the committed result.
  let editingCellTextStyle: CSSProperties | null = null
  let editingCellWholeTextScript: VerticalScript = 'none'
  let editingCellWrap: 'off' | 'soft' = 'soft'
  // Prompt 285 (K-9): the in-cell editor's box and text style for a cell and a line count, so the caret and the typed text sit where the text is drawn after editing
  const cellEditorGeometry = (cell: FigureCellRow, lineCount: number): { rect: { left: number; top: number; width: number; height: number }; style: CellStyle; textStyle: CSSProperties } | null => {
    if (!layout) return null
    const rIdx = rowIndexOf(cell)
    if (rIdx < 0) return null
    const rect = cellPixelRect(cell, layout, rIdx)
    const box = { left: (GRID_ORIGIN + rect.x) * renderScale, top: (GRID_ORIGIN + rect.y) * renderScale, width: rect.width * renderScale, height: rect.height * renderScale }
    const style = parseCellStyle(cell.style_json)
    // Vertical alignment — a plain <textarea> has no vertical-align concept for its own text
    // (content always starts flush at the top of its padding box), so it's reproduced the same
    // way drawCellText positions the top of the text BLOCK: verticalOffsetFor against the
    // block's real height (current line count × line-height, recomputed live as the user types/
    // deletes lines) becomes this element's own padding-top. Without this, 'middle'/'bottom'-
    // aligned cells always looked top-aligned WHILE typing, only snapping to the correct position
    // once committed and drawn by the canvas.
    const lineHeightPx = style.fontSize * 1.4 * renderScale
    const contentHeightPx = Math.max(1, lineCount) * lineHeightPx
    const { fontSize } = scriptAdjustedFont(style)
    // K-9: plus the canvas's own baseline offset, so the typed line sits exactly where drawCellText draws it. When the text fits the cell but the offset
    // pushes its last line past the bottom (bottom alignment), the box grows by that pixel or two instead of scrolling.
    const baseTop = Math.max(0, verticalOffsetFor(style.verticalAlign, box.height, contentHeightPx))
    const paddingTop = Math.max(0, baseTop + canvasBaselineShiftPx(style, fontSize, style.fontSize * 1.4, renderScale))
    if (baseTop + contentHeightPx <= box.height + 0.5) box.height = Math.max(box.height, paddingTop + contentHeightPx)
    const paddingBottom = Math.max(0, box.height - paddingTop - contentHeightPx)
    return {
      rect: box,
      style,
      textStyle: {
        fontSize: fontSize * renderScale,
        fontFamily: style.fontFamily,
        fontWeight: style.fontWeight,
        fontStyle: style.fontStyle,
        textDecoration: style.textDecoration,
        color: style.color,
        // P4.1 — unlike the conventional docked entry field below, this in-cell preview must
        // share the saved/defaulted horizontal anchor of the committed Canvas text.
        textAlign: style.textAlign,
        lineHeight: `${lineHeightPx}px`,
        paddingTop,
        paddingRight: 0,
        paddingBottom,
        paddingLeft: 0
      }
    }
  }
  if (editingCellId !== null && layout) {
    // Resolve from the authoritative cell list, NOT `selectedCells` — otherwise any deselection
    // while editing (clicking another cell, the empty workspace, or an outside-pane clear)
    // unmounts this overlay before its own blur can commit, and the canvas — which skips drawing
    // the cell whose id === editingCellId — leaves it visually blank.
    const editingCell = contents?.cells.find((c) => c.id === editingCellId) ?? selectedCells.find((c) => c.id === editingCellId)
    const geometry = editingCell ? cellEditorGeometry(editingCell, editingText.split('\n').length) : null
    if (geometry) {
      editingCellRect = geometry.rect
      editingCellWholeTextScript = geometry.style.verticalScript
      editingCellWrap = geometry.style.wrap ? 'soft' : 'off'
      editingCellTextStyle = geometry.textStyle
    }
  }
  // Prompt 288 (C-4): P285's in-cell invite (an idle caret and `Type cell text…` in a selected empty cell) is gone; the placeholder is only the entry bar's own

  // §10.6.1 (row 46) — Text Box's own inline editing overlay rect/style, same convention as
  // editingCellRect/editingCellTextStyle immediately above, adapted for a shape: `rotationDeg` is
  // carried through separately (a cell's own overlay box never rotates — only its TEXT content
  // does, via style.angle, which this feature deliberately doesn't add a shape equivalent of) and
  // applied as a plain CSS `rotate()` transform below, around the element's own center — the same
  // pivot drawShapeText's caller (drawPanelShape) already rotates the canvas around, so the overlay
  // and the committed render can never visually disagree about where "center" is.
  let editingShapeRect: { left: number; top: number; width: number; height: number; rotationDeg: number } | null = null
  let editingShapeTextStyle: CSSProperties | null = null
  let editingShapeWholeTextScript: VerticalScript = 'none'
  if (isEditingShapeText && selectedShape && layout) {
    const geometry = currentShapeGeometry(selectedShape)
    editingShapeRect = {
      left: (GRID_ORIGIN + geometry.x) * renderScale,
      top: (GRID_ORIGIN + geometry.y) * renderScale,
      width: geometry.width * renderScale,
      height: geometry.height * renderScale,
      rotationDeg: geometry.rotationDeg
    }
    const shapeStyle = selectedShapeStyle ?? DEFAULT_PANEL_SHAPE_STYLE
    editingShapeWholeTextScript = shapeStyle.textVerticalScript
    const { fontSize: editingShapeFontSize } = scriptAdjustedFont({
      ...DEFAULT_CELL_STYLE,
      fontSize: shapeStyle.textFontSize,
      verticalScript: shapeStyle.textVerticalScript
    })
    const editingShapeLineCount = Math.max(1, editingShapeText.split('\n').length)
    const editingShapeLineHeightPx = shapeStyle.textFontSize * 1.4 * renderScale
    const editingShapeContentHeightPx = editingShapeLineCount * editingShapeLineHeightPx
    const editingShapePaddingTop = Math.max(0, verticalOffsetFor(shapeStyle.textVerticalAlign, editingShapeRect.height, editingShapeContentHeightPx))
    editingShapeTextStyle = {
      fontSize: editingShapeFontSize * renderScale,
      fontFamily: shapeStyle.textFontFamily,
      fontWeight: shapeStyle.textFontWeight,
      fontStyle: shapeStyle.textFontStyle,
      textDecoration: shapeStyle.textDecoration,
      color: shapeStyle.textColor,
      textAlign: shapeStyle.textAlign,
      lineHeight: `${editingShapeLineHeightPx}px`,
      paddingTop: editingShapePaddingTop
    }
  }

  // Prompt 342 (spec Rev 358 SU-1..SU-4): the right-click menu's `Size unit`, for a crop cell and for a size label. Every choice is asked of the same layout that draws it: one that would be
  // drawn another way is greyed with the reason.
  const sizeUnitEntry = (clicked: FigureCellRow | null): ContextMenuItem[] => {
    if (!clicked || !contents || !layout) return []
    const isSizeLabel = (c: FigureCellRow): boolean => c.content_type === 'text' && tryParseBoundAnnotationJson(c.text_value)?.sideRelativeToImage === 'right'
    if (clicked.content_type !== 'crop' && !isSizeLabel(clicked)) return []
    const figure = contents.panel
    const base = { icon: <FigureMenuIcon name="insertLabel" />, label: 'Size unit', onClick: () => undefined }
    const labelCellsOf = (c: FigureCellRow): FigureCellRow[] => mwLabelCellsOf(c, panel.cellsByRow.get(c.row_id) ?? [])
    const ours = labelCellsOf(clicked)
    if (ours.length === 0) return [{ ...base, disabled: true, disabledReason: 'This crop has no size labels in the figure.' }]

    const ctx = new OffscreenCanvas(1, 1).getContext('2d')
    const misfit = (cells: FigureCellRow[], position: MwUnitPosition): ReturnType<typeof mwUnitMisfit> => {
      for (const c of cells) {
        const ref = tryParseBoundAnnotationJson(c.text_value)
        const labels = boundAnnotationData.get(c.id)?.markLabels
        if (!ctx || !ref || !labels) continue
        ctx.font = mwLabelFont(resolveMwLabelStyle(c, figure))
        const rowIndex = rowIndexOf(c)
        const at = { labels, rect: cellPixelRect(c, layout, rowIndex), room: mwUnitRoom(c, rowIndex, rows, figure), labelSide: ref.labelSide ?? ref.markSide ?? 'right', measure: (t: string) => ctx.measureText(t).width }
        const found = mwUnitMisfit(mwLabelLayoutInput(c, figure, at), position)
        if (found) return found
      }
      return null
    }
    // the sides of one crop differ only after a pasted label: then nothing is ticked until the user chooses
    const values = ours.map((c) => mwUnitPositionOf(c, figure))
    const same = values.every((v) => v === values[0])
    const current = isSizeLabel(clicked) ? mwUnitPositionOf(clicked, figure) : values[0]
    const allLabels = [...panel.cellsByRow.values()].flat().filter((c) => isLayoutVisible(c, panel.groupsById) && isSizeLabel(c))
    const everywhere = allLabels.every((c) => mwUnitPositionOf(c, figure) === current)
    const otherCrops = new Map(allLabels.filter((c) => !ours.some((o) => o.id === c.id)).map((c) => labelCellsOf(c)).map((cells) => [cells[0].id, cells]))
    const unfit = current === null ? 0 : [...otherCrops.values()].filter((cells) => misfit(cells, current) !== null).length
    return [
      {
        ...base,
        choices: [
          ...MW_UNIT_POSITIONS.map((choice) => {
            const checked = same && current === choice.value
            const problem = misfit(ours, choice.value)
            return {
              label: choice.label,
              checked,
              disabled: problem !== null,
              note: problem ? (checked ? `${problem.reason} ${problem.instead}` : problem.reason) : undefined,
              onClick: () => void runPanelMutation(() => window.api.figurePanels.updateCropMwUnitPosition(clicked.id, choice.value))
            }
          }),
          {
            label: 'Use for every crop',
            action: true,
            checked: false,
            disabled: everywhere,
            note: everywhere ? 'Every crop already uses this choice.' : unfit > 0 ? `Does not fit ${unfit} other ${unfit === 1 ? 'crop, which shows' : 'crops, which show'} it another way.` : undefined,
            onClick: () => void runPanelMutation(() => window.api.figurePanels.updateMwUnitPosition(figure.id, current))
          }
        ]
      }
    ]
  }

  const isToolbarPopoverOpen = bordersMenuOpen || tickMenuOpen || cellSizeMenuOpen || angleMenuOpen || exportMenuOpen || alignmentMenuOpen

  return (
    <div ref={figureGridPaneRef} className="bs-figure-grid-pane" data-tutorial="figure-grid">
      <div className={'bs-figure-grid-toolbar' + (isToolbarPopoverOpen ? ' bs-figure-grid-toolbar--popover-open' : '')}>
        {panelName && (
          <ViewOnlyFieldset className="bs-view-only-fieldset--contents">
          <SuggestInput
            kind="figureTitle"
            overflowGhost
            wrapperClassName="bs-figure-grid-title-suggest"
            className={
              'bs-figure-grid-title-input' + (DEFAULT_PANEL_NAME_PATTERN.test(panelName) ? ' bs-figure-grid-title-input--default' : '')
            }
            value={titleDraft}
            onValueChange={setTitleDraft}
            onBlur={commitTitleRename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
              if (e.key === 'Escape') {
                setTitleDraft(panelName)
                e.currentTarget.blur()
              }
            }}
          />
          </ViewOnlyFieldset>
        )}
        {lastEditedAt && (
          <span className="bs-figure-grid-title-editedat">last edited at {formatTimestampFull(lastEditedAt)}</span>
        )}
        <button
          type="button"
          className="bs-btn bs-btn--quiet bs-figure-grid-toolbar-btn"
          onClick={toggleLock}
          disabled={viewOnly}
          title={viewOnly ? VIEW_ONLY_TIP : isLocked ? 'Unlock figure' : 'Lock figure'}
          aria-label={isLockedByAuthor ? 'Unlock figure' : 'Lock figure'}
        >
          {/* Prompt 287 (I-21 option 2): a line padlock beside the word (was an emoji), centred on the word's middle; open = the shackle swung out */}
          <span className="bs-icon-label">
            <PickedIcon name={isLockedByAuthor ? 'lockClosed' : 'lockOpen'} />
            <span>{isLockedByAuthor ? 'Unlock' : 'Lock'}</span>
          </span>
        </button>
        {/* Shortened from "Add Row"/"Add Column" (2026-08-26 feedback: toolbar too crowded) — the
            hover "+" icon on the grid's own row/column boundaries and the right-click "+ row
            above/below"/"+ column left/right" menu items cover the same action, so this stays only
            as an explicit, always-visible affordance rather than the primary way to do it. */}
        {/* Prompt 184 (RP-16): in a review package every editing control up to Export figure is greyed with its value showing (the group is `display: contents`, so the toolbar layout is unchanged) */}
        <ViewOnlyFieldset className="bs-view-only-fieldset--contents">
        {/* Prompt 287 (I-19 option 3, I-20 option 1): icon buttons; the words are the tooltip and the accessible name */}
        <button type="button" className="bs-btn bs-btn--quiet bs-btn--icon bs-figure-grid-toolbar-btn" title={isLocked ? lockedMessage : 'Add row'} aria-label="Add row" data-toolbar="add-row" onClick={handleAddRow} disabled={isLocked}>
          <PickedIcon name="insertRowBelow" />
        </button>
        <button type="button" className="bs-btn bs-btn--quiet bs-btn--icon bs-figure-grid-toolbar-btn" title={isLocked ? lockedMessage : 'Add column'} aria-label="Add column" data-toolbar="add-column" onClick={handleAddColumn} disabled={isLocked}>
          <PickedIcon name="insertColumnRight" />
        </button>
        <button
          type="button"
          className="bs-btn bs-btn--quiet bs-btn--icon bs-figure-grid-toolbar-btn"
          disabled={isLocked || !canMergeNow}
          title={canMergeNow ? 'Merge cells (Ctrl/Cmd+M)' : (mergeError ?? undefined)}
          aria-label="Merge cells (Ctrl/Cmd+M)"
          onClick={() => handleMerge(selectedCells)}
        >
          <PickedIcon name="merge" />
        </button>
        <button
          type="button"
          className="bs-btn bs-btn--quiet bs-btn--icon bs-figure-grid-toolbar-btn"
          disabled={isLocked || !canSplitNow}
          title={canSplitNow ? 'Split cells (Ctrl/Cmd+Shift+M)' : SPLIT_NONE_REASON}
          aria-label="Split cells (Ctrl/Cmd+Shift+M)"
          onClick={() => handleSplit(selectedCells)}
        >
          <PickedIcon name="split" />
        </button>
        <span className="bs-figure-grid-toolbar-divider" />
        {/* §10.7.5 — text colour: an "A" over a bar of the current colour, opening the shared colour picker (§3.3.1). */}
        <span className="bs-figure-grid-textcolor-wrap">
          <ColorPicker
            value={currentTextColor}
            onCommit={setTextColor}
            ariaLabel="Text colour"
            disabled={isLocked || (selectedCells.length === 0 && !selectedTextBoxShape)}
            renderTrigger={({ ref, onClick, disabled, color }) => (
              <button
                ref={ref}
                type="button"
                className="bs-btn bs-btn--quiet bs-figure-grid-toolbar-btn bs-figure-grid-textcolor-btn"
                disabled={disabled}
                onMouseDown={(e) => e.preventDefault()} // §10.7.11 — keep the textarea's selection while the picker opens
                onClick={onClick}
                title="Text colour"
                aria-label="Text colour"
              >
                <span className="bs-figure-grid-textcolor-glyph" aria-hidden="true">A</span>
                <span className="bs-figure-grid-textcolor-bar" style={{ background: color }} aria-hidden="true" />
              </button>
            )}
          />
        </span>
        {/* §10.7.10 — cell fill colour, beside Text colour: a paint-bucket over a bar of the current fill (a slashed bar =
            no fill), the same shared colour picker with a `No fill` entry. Cells only (a Text Box keeps its own fill control). */}
        <span className="bs-figure-grid-textcolor-wrap">
          <ColorPicker
            value={currentFillColor}
            onCommit={setFillColor}
            onCommitNone={clearFillColor}
            noneLabel="No fill"
            ariaLabel="Fill colour"
            disabled={isLocked || selectedCells.length === 0}
            renderTrigger={({ ref, onClick, disabled }) => (
              <button
                ref={ref}
                type="button"
                className="bs-btn bs-btn--quiet bs-figure-grid-toolbar-btn bs-figure-grid-textcolor-btn"
                disabled={disabled}
                onClick={onClick}
                title="Fill colour"
                aria-label="Fill colour"
              >
                <FillColourGlyph />
                <span
                  className={'bs-figure-grid-textcolor-bar' + (currentFillColor === null ? ' bs-figure-grid-fillcolor-bar--none' : '')}
                  style={currentFillColor === null ? undefined : { background: currentFillColor }}
                  aria-hidden="true"
                />
              </button>
            )}
          />
        </span>
        <button
          type="button"
          className={'bs-btn bs-btn--quiet bs-figure-grid-toolbar-btn' + (isBoldNow ? ' bs-figure-grid-toolbar-btn--active bs-btn--on' : '')}
          disabled={isLocked || (selectedCells.length === 0 && !selectedTextBoxShape)}
          // §10.7.11 — keeps the editing textarea focused (and its selection) through the click, so a highlighted range survives
          onMouseDown={(e) => e.preventDefault()}
          onClick={toggleBold}
          title="Bold (Ctrl/Cmd+B)"
        >
          <strong>B</strong>
        </button>
        <button
          type="button"
          className={'bs-btn bs-btn--quiet bs-figure-grid-toolbar-btn' + (isItalicNow ? ' bs-figure-grid-toolbar-btn--active bs-btn--on' : '')}
          disabled={isLocked || (selectedCells.length === 0 && !selectedTextBoxShape)}
          // §10.7.11 — keeps the editing textarea focused (and its selection) through the click, so a highlighted range survives
          onMouseDown={(e) => e.preventDefault()}
          onClick={toggleItalic}
          title="Italic (Ctrl/Cmd+I)"
        >
          <em>I</em>
        </button>
        <button
          type="button"
          className={'bs-btn bs-btn--quiet bs-figure-grid-toolbar-btn' + (isUnderlineNow ? ' bs-figure-grid-toolbar-btn--active bs-btn--on' : '')}
          disabled={isLocked || (selectedCells.length === 0 && !selectedTextBoxShape)}
          // §10.7.11 — keeps the editing textarea focused (and its selection) through the click, so a highlighted range survives
          onMouseDown={(e) => e.preventDefault()}
          onClick={toggleUnderline}
          title="Underline (Ctrl/Cmd+U)"
        >
          <span style={{ textDecoration: 'underline' }}>U</span>
        </button>
        <button
          type="button"
          className={'bs-btn bs-btn--quiet bs-figure-grid-toolbar-btn bs-figure-grid-toolbar-btn--wrap' + (isWrapNow ? ' bs-figure-grid-toolbar-btn--active bs-btn--on' : '')}
          disabled={isLocked || (selectedCells.length === 0 && !selectedTextBoxShape)}
          onClick={toggleWrap}
          title="Wrap text"
          aria-label="Wrap text"
        >
          <WrapIcon />
        </button>
        {/* Prompt 324 (SY-2): the figure symbols are the Shapes tab's `Symbols` group now (Prompt 309's `Insert symbol ▾` button is gone) */}
        <span className="bs-figure-grid-toolbar-divider" />
        <div
          ref={alignmentMenuRef}
          className="bs-figure-grid-align-wrap"
          onMouseEnter={() => {
            alignmentAnchorHoveredRef.current = true
            if (selectedCells.length > 0 || selectedTextBoxShape) setAlignmentMenuOpen(true)
          }}
          onMouseLeave={() => {
            alignmentAnchorHoveredRef.current = false
            closeUnstickyAlignmentAfterPointerTransition()
          }}
          onBlur={(e) => {
            // React bubbles focus events, so this catches focus leaving any compact or expanded
            // alignment control while allowing ordinary Tab movement into its portalled menu too.
            if (!e.currentTarget.contains(e.relatedTarget) && !alignmentPopoverRef.current?.contains(e.relatedTarget)) {
              stickyAlignmentRef.current = false
              setAlignmentMenuOpen(false)
            }
          }}
        >
          <div className="bs-figure-grid-align-grid-compact" role="group" aria-label="Text and vertical alignment">
            {ALIGNMENT_DEFAULT_ROW.map(({ h, v }) => (
              <button
                key={`${h}-${v}`}
                type="button"
                className={'bs-btn-bare bs-figure-grid-align-btn' + ((alignmentAnchored ? currentAlignH === h : currentAlignH === h && currentAlignV === v) ? ' bs-figure-grid-align-btn--active' : '')}
                disabled={selectedCells.length === 0 && !selectedTextBoxShape}
                onClick={() => {
                  applyStylePatch(alignmentAnchored ? { textAlign: h } : { textAlign: h, verticalAlign: v })
                  stickyAlignmentRef.current = false
                  setAlignmentMenuOpen(false)
                }}
                title={alignmentAnchored ? `Align the lines of the word ${h}` : `Align ${h} / ${v}`}
              >
                <AlignmentIcon h={h} v={v} />
              </button>
            ))}
            <button
              type="button"
              className="bs-btn bs-btn--quiet bs-btn--sm bs-figure-grid-align-expand-btn"
              disabled={selectedCells.length === 0 && !selectedTextBoxShape}
              aria-label={alignmentMenuOpen ? 'Hide alignment options' : 'Show alignment options'}
              aria-expanded={alignmentMenuOpen}
              aria-controls="bs-figure-grid-align-menu"
              title={alignmentMenuOpen ? 'Hide alignment options' : 'Show alignment options'}
              onClick={() => {
                stickyAlignmentRef.current = !stickyAlignmentRef.current
                setAlignmentMenuOpen(stickyAlignmentRef.current)
              }}
            >
              {alignmentMenuOpen ? '▴' : '▾'}
            </button>
          </div>
          {alignmentMenuOpen && (
            <ToolbarPopover
              anchorRef={alignmentMenuRef}
              popoverRef={alignmentPopoverRef}
              align="start"
              onHoverChange={(hovered) => {
                alignmentPopoverHoveredRef.current = hovered
                if (!hovered) closeUnstickyAlignmentAfterPointerTransition()
              }}
            >
              <div
                className="bs-figure-grid-align-menu"
                onBlur={(e) => {
                  if (!alignmentMenuRef.current?.contains(e.relatedTarget) && !e.currentTarget.contains(e.relatedTarget)) {
                    stickyAlignmentRef.current = false
                    setAlignmentMenuOpen(false)
                  }
                }}
              >
                <div id="bs-figure-grid-align-menu" className="bs-figure-grid-align-grid" role="group" aria-label="Text and vertical alignment (all 9)">
                  {ALIGNMENT_GRID.map(({ h, v }) => (
                    <button
                      key={`${h}-${v}`}
                      type="button"
                      className={'bs-btn-bare bs-figure-grid-align-btn' + ((alignmentAnchored ? v === 'middle' && currentAlignH === h : currentAlignH === h && currentAlignV === v) ? ' bs-figure-grid-align-btn--active' : '')}
                      disabled={(selectedCells.length === 0 && !selectedTextBoxShape) || (alignmentAnchored && v !== 'middle')}
                      onClick={() => {
                        applyStylePatch(alignmentAnchored ? { textAlign: h } : { textAlign: h, verticalAlign: v })
                        stickyAlignmentRef.current = false
                        setAlignmentMenuOpen(false)
                      }}
                      title={alignmentAnchored ? (v === 'middle' ? `Align the lines of the word ${h}` : 'Not used while the text is anchored: the anchor decides where it sits') : `Align ${h} / ${v}`}
                    >
                      <AlignmentIcon h={h} v={v} />
                    </button>
                  ))}
                </div>
              </div>
            </ToolbarPopover>
          )}
        </div>
        {anyAnchoredRotated && (
          <span className="bs-figure-grid-anchored-hint" title="This text is pinned by the Angle menu: the alignment grid's top / bottom options are greyed out, and left / centre / right align the lines within the word.">
            Anchored
          </span>
        )}
        <span className="bs-figure-grid-toolbar-divider" />
        <select
          className="bs-figure-grid-fontfamily-select"
          // A native <select> (same convention PanelList's own mode-picker <select> already uses
          // for a plain single-choice list — reused here rather than building a custom popover just
          // for 7 plain text options, since Cell Size's popover, §10.7.2, is for numeric steppers
          // specifically) needs a real option to represent "mixed", since an empty string value
          // would otherwise just silently select nothing. The placeholder option only renders (and
          // is only selectable, since it's `disabled`) while the selection is genuinely mixed —
          // picking any real font always replaces it, never leaves it as a live choice.
          value={currentFontFamily ?? ''}
          disabled={selectedCells.length === 0 && !selectedTextBoxShape}
          onChange={(e) => applyStylePatch({ fontFamily: e.target.value as FontFamily })}
          aria-label="Font family"
          title={currentFontFamily ?? 'Mixed font families'}
        >
          {currentFontFamily === null && (
            <option value="" disabled hidden>
              — Mixed —
            </option>
          )}
          {FONT_FAMILY_OPTIONS.map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </select>
        <div className="bs-figure-grid-fontstepper-control">
          <span className="bs-figure-grid-fontstepper-icon">
            <FontSizeIcon />
          </span>
          <Stepper
            className="bs-figure-grid-fontsize-stepper"
            value={currentFontSize ?? DEFAULT_CELL_STYLE.fontSize}
            displayValue={currentFontSize === null && selectedStyles.length > 0 ? '—' : undefined}
            min={6}
            max={72}
            step={1}
            decimals={0}
            suffix="px"
            disabled={selectedCells.length === 0 && !selectedTextBoxShape}
            ariaLabel="Font size"
            onChange={(v) => applyStylePatch({ fontSize: v })}
          />
          <button
            type="button"
            className="bs-btn bs-btn--quiet bs-btn--sm bs-btn--icon bs-figure-grid-cellsize-revert"
            disabled={selectedCells.length === 0 && !selectedTextBoxShape}
            title="Reset font size to default"
            aria-label="Reset font size to default"
            onClick={resetFontSize}
          >
            ↺
          </button>
        </div>
        {/* 10.7.7.1 - Angle. Prompt 287 (K-13, I-6 option 1): ONE icon button with a ▾ (was the stepper, a reset and a triangle). Its list: 0°, 90°, 270°, `Other angle` (the
            same stepper and reset as before, any typed angle), then the pin point and Allow overlap. Same hover-preview / click-to-pin / Esc convention as Cell size and Borders.
            Stored angles are unchanged: 90° is stored 90 (clockwise, reads down), 270° is stored -90 (reads up). Prompt 289 reordered the list (see below). */}
        <div ref={angleMenuRef} className="bs-figure-grid-angle-unit">
          <button
            type="button"
            className={'bs-btn bs-btn--quiet bs-figure-grid-toolbar-btn bs-figure-grid-angle-btn' + (angleMenuOpen ? ' bs-btn--on' : '')}
            disabled={selectedCells.length === 0}
            aria-haspopup="true"
            aria-expanded={angleMenuOpen}
            aria-label="Rotate text"
            title={selectedCells.length === 0 ? 'Rotate text: select one or more cells first.' : `Rotate text (now ${currentAngle === null ? 'mixed' : angleChoiceLabel(currentAngle)})`}
            onMouseEnter={() => {
              angleAnchorHoveredRef.current = true
              if (selectedCells.length > 0) setAngleMenuOpen(true)
            }}
            onMouseLeave={() => {
              angleAnchorHoveredRef.current = false
              closeUnpinnedToolbarMenuAfterPointerTransition(angleMenuPinnedRef, angleAnchorHoveredRef, anglePopoverHoveredRef, setAngleMenuOpen)
            }}
            onClick={() => {
              angleMenuPinnedRef.current = !angleMenuPinnedRef.current
              setAngleMenuOpen(angleMenuPinnedRef.current)
            }}
          >
            <PickedIcon name="rotateText" />
            <span aria-hidden="true" className="bs-figure-grid-caret">▾</span>
          </button>
          {angleMenuOpen && (
            <ToolbarPopover
              anchorRef={angleMenuRef}
              popoverRef={anglePopoverRef}
              align="start"
              onHoverChange={(hovered) => {
                anglePopoverHoveredRef.current = hovered
                if (!hovered) closeUnpinnedToolbarMenuAfterPointerTransition(angleMenuPinnedRef, angleAnchorHoveredRef, anglePopoverHoveredRef, setAngleMenuOpen)
              }}
            >
              {/* Prompt 289 (R-1, R-4): `Angle` first, the quick angles right under it with no divider (Prompt 293), a divider, then `Anchor text`: `Position of text` (was Pin)
                  and `To position in cell` (was To), Reset anchor and Allow overlap. */}
              <div className="bs-figure-grid-angle-menu">
                <div className="bs-figure-grid-angle-row bs-figure-grid-angle-row--other" title="Angle: type it, or step it by 15°. Positive turns clockwise">
                  <span className="bs-figure-grid-cellsize-label">Angle</span>
                  {renderAngleStepper()}
                </div>
                <div className="bs-figure-grid-angle-row" role="radiogroup" aria-label="Text angle">
                  <span className="bs-figure-grid-angle-segmented">
                    {ANGLE_QUICK_CHOICES.map((choice) => (
                      <button
                        key={choice.stored}
                        type="button"
                        role="radio"
                        aria-checked={currentAngle === choice.stored}
                        className={'bs-btn-bare bs-figure-grid-angle-seg' + (currentAngle === choice.stored ? ' bs-figure-grid-angle-seg--on' : '')}
                        disabled={selectedCells.length === 0}
                        title={choice.tip}
                        onClick={() => applyAngle(choice.stored)}
                      >
                        {choice.label}
                      </button>
                    ))}
                  </span>
                </div>
                <div className="bs-figure-grid-angle-divider" role="separator" />
                <div className="bs-figure-grid-angle-heading" role="heading" aria-level={3}>
                  Anchor text
                </div>
                <div className="bs-figure-grid-angle-row bs-figure-grid-angle-row--anchor" role="radiogroup" aria-label="Text point" title="Which part of the text sits on the chosen point">
                  <span className="bs-figure-grid-cellsize-label">Position of text</span>
                  <span className="bs-figure-grid-angle-segmented">
                    {ANGLE_TEXT_POINTS.map((point) => (
                      <button
                        key={point}
                        type="button"
                        role="radio"
                        aria-checked={sharedAnchorText === point}
                        className={'bs-btn-bare bs-figure-grid-angle-seg' + (sharedAnchorText === point ? ' bs-figure-grid-angle-seg--on' : '')}
                        disabled={selectedCells.length === 0}
                        title={`The ${point} of the text sits on the chosen point`}
                        onClick={() => applyAnchorPart({ text: point })}
                      >
                        {point === 'start' ? 'Start' : point === 'middle' ? 'Mid' : 'End'}
                      </button>
                    ))}
                  </span>
                </div>
                <div className="bs-figure-grid-angle-row bs-figure-grid-angle-row--anchor">
                  <span className="bs-figure-grid-cellsize-label">To position in cell</span>
                  <div className="bs-figure-grid-angle-picker" role="radiogroup" aria-label="Cell point" title="The point in the cell the text is pinned to (a small gap inside a border)">
                    {ANGLE_POINT_FRACTIONS.flatMap((y) =>
                      ANGLE_POINT_FRACTIONS.map((x) => {
                        const on = sharedAnchorPoint !== null && sharedAnchorPoint.x === x && sharedAnchorPoint.y === y
                        const where = `${y === 0 ? 'top' : y === 1 ? 'bottom' : 'middle'} ${x === 0 ? 'left' : x === 1 ? 'right' : 'centre'}`
                        return (
                          <button
                            key={`${x}-${y}`}
                            type="button"
                            role="radio"
                            aria-checked={on}
                            aria-label={`Pin to ${where}`}
                            title={`Pin to ${where}`}
                            className={'bs-btn-bare bs-figure-grid-angle-point' + (on ? ' bs-figure-grid-angle-point--on' : '')}
                            disabled={selectedCells.length === 0}
                            onClick={() => applyAnchorPart({ x, y })}
                          >
                            <span aria-hidden="true" />
                          </button>
                        )
                      })
                    )}
                  </div>
                  <AnglePreview angle={currentAngle ?? 0} anchor={anchorState === 'none' || anchorState === 'mixed' ? null : anchorState} mixed={anchorState === 'mixed'} />
                </div>
                <div className="bs-figure-grid-angle-row bs-figure-grid-angle-row--footer">
                  <button
                    type="button"
                    className="bs-btn bs-btn--sm bs-figure-grid-angle-reset"
                    title="Remove the anchor: the alignment buttons place the text again"
                    disabled={selectedCells.length === 0 || anchorState === 'none'}
                    onClick={() => applyStylePatch({ angleAnchor: null } as unknown as Partial<CellStyle>)}
                  >
                    Reset anchor
                  </button>
                  <label className="bs-figure-grid-borders-radio" title="Let the rotated text draw over neighbouring cells, without making its row taller">
                    <input
                      type="checkbox"
                      role="switch"
                      checked={currentAllowOverlap === true}
                      ref={(el) => {
                        if (el) el.indeterminate = currentAllowOverlap === null && selectedStyles.length > 0
                      }}
                      disabled={selectedCells.length === 0}
                      onChange={(e) => applyStylePatch({ allowOverlap: e.target.checked ? true : null } as unknown as Partial<CellStyle>)}
                    />
                    Allow overlap
                  </label>
                </div>
              </div>
            </ToolbarPopover>
          )}
        </div>
        <button
          type="button"
          className={'bs-btn bs-btn--quiet bs-figure-grid-toolbar-btn' + (isSuperscriptNow ? ' bs-figure-grid-toolbar-btn--active bs-btn--on' : '')}
          disabled={selectedCells.length === 0 && !selectedTextBoxShape}
          // §10.7.3.1's CASE 1 needs editingSelection/editingScriptRanges still populated at the
          // moment this click's onClick fires — without this, the browser's own default
          // mousedown-on-a-button focus-shift would blur the overlay/entry-bar textarea FIRST,
          // triggering commitTextEdit (which resets editingCellId/editingSelection to null) before
          // onClick ever runs, silently downgrading every CASE 1 click into a CASE 2 whole-cell
          // toggle. preventDefault() on mousedown keeps the textarea focused through the click.
          onMouseDown={(e) => e.preventDefault()}
          onClick={toggleSuperscript}
          title="Superscript (Ctrl/Cmd+Shift+Plus)"
        >
          x²
        </button>
        <button
          type="button"
          className={'bs-btn bs-btn--quiet bs-figure-grid-toolbar-btn' + (isSubscriptNow ? ' bs-figure-grid-toolbar-btn--active bs-btn--on' : '')}
          disabled={selectedCells.length === 0 && !selectedTextBoxShape}
          onMouseDown={(e) => e.preventDefault()}
          onClick={toggleSubscript}
          title="Subscript (Ctrl/Cmd+Shift+Minus)"
        >
          x₂
        </button>
        <button
          type="button"
          className="bs-btn bs-btn--quiet bs-figure-grid-toolbar-btn"
          disabled={selectedCells.length === 0 && !selectedTextBoxShape}
          onMouseDown={(e) => e.preventDefault()}
          onClick={clearFormatting}
          title="Clear formatting (font, colour, size, borders, alignment) — keeps cell content"
          aria-label="Clear formatting"
        >
          <ClearFormattingIcon />
        </button>
        <span className="bs-figure-grid-toolbar-divider" />
        <div
          ref={bordersMenuRef}
          className="bs-figure-grid-borders-wrap"
          onMouseEnter={() => {
            bordersAnchorHoveredRef.current = true
            if (canBordersNow) setBordersMenuOpen(true)
          }}
          onMouseLeave={() => {
            bordersAnchorHoveredRef.current = false
            closeUnpinnedToolbarMenuAfterPointerTransition(
              bordersMenuPinnedRef,
              bordersAnchorHoveredRef,
              bordersPopoverHoveredRef,
              setBordersMenuOpen
            )
          }}
        >
          <button
            type="button"
            className="bs-btn bs-btn--quiet bs-figure-grid-toolbar-btn"
            disabled={!canBordersNow}
            aria-haspopup="true"
            aria-expanded={bordersMenuOpen}
            aria-label="Borders"
            title={canBordersNow ? 'Borders' : 'Borders: select one or more cells first.'}
            data-toolbar="borders"
            onClick={() => {
              bordersMenuPinnedRef.current = !bordersMenuPinnedRef.current
              setBordersMenuOpen(bordersMenuPinnedRef.current)
            }}
          >
            {/* Prompt 287 (K-15, I-8 option 1) */}
            <PickedIcon name="borders" />
            <span aria-hidden="true" className="bs-figure-grid-caret">▾</span>
          </button>
          {bordersMenuOpen && canBordersNow && (
            <ToolbarPopover
              anchorRef={bordersMenuRef}
              popoverRef={bordersPopoverRef}
              align="end"
              onHoverChange={(hovered) => {
                bordersPopoverHoveredRef.current = hovered
                if (!hovered) {
                  closeUnpinnedToolbarMenuAfterPointerTransition(
                    bordersMenuPinnedRef,
                    bordersAnchorHoveredRef,
                    bordersPopoverHoveredRef,
                    setBordersMenuOpen
                  )
                }
              }}
            >
              <div className="bs-figure-grid-borders-menu">
              <div className="bs-figure-grid-borders-presets" role="group" aria-label="Border presets">
                {/* Prompt 295 (B-3): each preset but None shows whether its edges are painted (pressed / mixed) and a pressed one removes them */}
                {BORDER_PRESETS.map(({ key, label }) => {
                  const state = key === 'none' ? null : borderPresetState(key)
                  return (
                    <button
                      key={key}
                      type="button"
                      className={`bs-btn bs-btn--quiet bs-btn--sm bs-btn--icon bs-figure-grid-borders-preset-btn${state === 'on' ? ' bs-btn--on' : ''}`}
                      disabled={key === 'inside' && selectedCells.length <= 1}
                      title={label}
                      aria-label={label}
                      data-border-preset={key}
                      aria-pressed={state === null ? undefined : state === 'mixed' ? 'mixed' : state === 'on'}
                      onClick={() => (key === 'none' ? applyBorderPreset(key) : toggleBorderPreset(key))}
                    >
                      <BorderPresetIcon preset={key} />
                    </button>
                  )
                })}
              </div>
              <div className="bs-figure-grid-borders-row">
                <span className="bs-figure-grid-cellsize-label">Style</span>
                <label className="bs-figure-grid-borders-radio">
                  <input type="radio" name="bs-border-style" checked={currentBorderDashed === false} onChange={() => setBorderDashed(false)} />
                  Solid
                </label>
                <label className="bs-figure-grid-borders-radio">
                  <input type="radio" name="bs-border-style" checked={currentBorderDashed === true} onChange={() => setBorderDashed(true)} />
                  Dashed
                </label>
              </div>
              <div className="bs-figure-grid-cellsize-row">
                {/* Prompt 287 (K-15, I-10 option 1): the label is an icon; the stepper keeps its name `Border thickness` */}
                <span className="bs-figure-grid-cellsize-label bs-figure-grid-icon-label" title="Line thickness" data-icon-label="thickness">
                  <PickedIcon name="thickness" />
                </span>
                <Stepper
                  value={currentBorderThickness ?? 1}
                  displayValue={currentBorderThickness === null ? '—' : undefined}
                  min={1}
                  max={10}
                  step={1}
                  decimals={0}
                  suffix=" px"
                  ariaLabel="Border thickness"
                  onChange={setBorderThickness}
                />
                <button
                  type="button"
                  className="bs-btn bs-btn--quiet bs-btn--sm bs-btn--icon bs-figure-grid-cellsize-revert"
                  disabled={selectedCells.length === 0}
                  title="Reset thickness to default (1px)"
                  aria-label="Reset thickness to default"
                  onClick={() => setBorderThickness(1)}
                >
                  ↺
                </button>
              </div>
              <div className="bs-figure-grid-borders-row">
                <span className="bs-figure-grid-cellsize-label">Colour</span>
                <ColorPicker value={currentBorderColor ?? '#000000'} onCommit={setBorderColor} ariaLabel="Border colour" />
              </div>
              <div className="bs-figure-grid-cellsize-row">
                {/* Prompt 324 (BD-1): the entry's icon before its word; the word is its tooltip too */}
                <span className="bs-figure-grid-cellsize-label bs-figure-grid-bracket-label" title="Width %" data-border-length-icon="borderWidth">
                  <FigureMenuIcon name="borderWidth" />
                  Width %
                </span>
                <Stepper
                  value={currentBorderWidthPct ?? 100}
                  displayValue={currentBorderWidthPct === null ? '—' : undefined}
                  min={0}
                  max={100}
                  step={5}
                  decimals={0}
                  suffix="%"
                  ariaLabel="Border length, percent of cell width (top/bottom edges)"
                  onChange={setBorderWidthPct}
                />
                <button
                  type="button"
                  className="bs-btn bs-btn--quiet bs-btn--sm bs-btn--icon bs-figure-grid-cellsize-revert"
                  disabled={selectedCells.length === 0}
                  title="Reset width to default (100%)"
                  aria-label="Reset width to default"
                  onClick={() => setBorderWidthPct(100)}
                >
                  ↺
                </button>
              </div>
              <div className="bs-figure-grid-cellsize-row">
                {/* Prompt 324 (BD-1): the entry's icon before its word; the word is its tooltip too */}
                <span className="bs-figure-grid-cellsize-label bs-figure-grid-bracket-label" title="Height %" data-border-length-icon="borderHeight">
                  <FigureMenuIcon name="borderHeight" />
                  Height %
                </span>
                <Stepper
                  value={currentBorderHeightPct ?? 100}
                  displayValue={currentBorderHeightPct === null ? '—' : undefined}
                  min={0}
                  max={100}
                  step={5}
                  decimals={0}
                  suffix="%"
                  ariaLabel="Border length, percent of cell height (left/right edges)"
                  onChange={setBorderHeightPct}
                />
                <button
                  type="button"
                  className="bs-btn bs-btn--quiet bs-btn--sm bs-btn--icon bs-figure-grid-cellsize-revert"
                  disabled={selectedCells.length === 0}
                  title="Reset height to default (100%)"
                  aria-label="Reset height to default"
                  onClick={() => setBorderHeightPct(100)}
                >
                  ↺
                </button>
              </div>
              {/* Prompt 295 (B-2): one sign rule on every edge, said by the row's tooltip. */}
              <div className="bs-figure-grid-cellsize-row" title="Positive: ticks into the cell. Negative: out of the cell." data-bracket-row="">
                {/* Spec Rev 338 FE-1 (Prompt 308): the bracket's icon (the selection's painted sides, the value's direction) before its word */}
                <span className="bs-figure-grid-cellsize-label bs-figure-grid-bracket-label">
                  <BracketIcon edges={bracketIconEdges} value={currentBracketValue ?? 0} />
                  Bracket
                </span>
                <Stepper
                  value={currentBracketValue ?? 0}
                  displayValue={currentBracketValue === null ? '—' : undefined}
                  min={-100}
                  max={100}
                  step={5}
                  decimals={0}
                  suffix=" px"
                  ariaLabel="Bracket value"
                  onChange={applyBracketValue}
                />
                <button
                  type="button"
                  className="bs-btn bs-btn--quiet bs-btn--sm bs-btn--icon bs-figure-grid-cellsize-revert"
                  disabled={selectedCells.length === 0}
                  title="Reset bracket to default (0px, no bracket)"
                  aria-label="Reset bracket to default"
                  onClick={() => applyBracketValue(0)}
                >
                  ↺
                </button>
              </div>
              </div>
            </ToolbarPopover>
          )}
        </div>
        {/* Prompt 287 (K-14, I-7 option 2 with the user's note): Tick marks are their own toolbar button, taken out of Borders; it opens what the tick part of Borders offered
            (one toggle per side, then the length). Same hover-preview / click-to-pin / Esc convention as Borders. */}
        <div
          ref={tickMenuRef}
          className="bs-figure-grid-borders-wrap bs-figure-grid-tick-wrap"
          onMouseEnter={() => {
            tickAnchorHoveredRef.current = true
            if (canBordersNow) setTickMenuOpen(true)
          }}
          onMouseLeave={() => {
            tickAnchorHoveredRef.current = false
            closeUnpinnedToolbarMenuAfterPointerTransition(tickMenuPinnedRef, tickAnchorHoveredRef, tickPopoverHoveredRef, setTickMenuOpen)
          }}
        >
          <button
            type="button"
            className={'bs-btn bs-btn--quiet bs-figure-grid-toolbar-btn' + (tickMenuOpen ? ' bs-btn--on' : '')}
            disabled={!canBordersNow}
            aria-haspopup="true"
            aria-expanded={tickMenuOpen}
            aria-label="Tick marks"
            title={canBordersNow ? 'Tick marks' : 'Tick marks: select one or more cells first.'}
            data-toolbar="tick-marks"
            onClick={() => {
              tickMenuPinnedRef.current = !tickMenuPinnedRef.current
              setTickMenuOpen(tickMenuPinnedRef.current)
            }}
          >
            <PickedIcon name="tickMarks" />
            <span aria-hidden="true" className="bs-figure-grid-caret">▾</span>
          </button>
          {tickMenuOpen && canBordersNow && (
            <ToolbarPopover
              anchorRef={tickMenuRef}
              popoverRef={tickPopoverRef}
              align="end"
              onHoverChange={(hovered) => {
                tickPopoverHoveredRef.current = hovered
                if (!hovered) closeUnpinnedToolbarMenuAfterPointerTransition(tickMenuPinnedRef, tickAnchorHoveredRef, tickPopoverHoveredRef, setTickMenuOpen)
              }}
            >
              <div className="bs-figure-grid-borders-menu bs-figure-grid-tick-menu">
              {/* Tick mark: one glyph per side, each toggling a short perpendicular tick at the midpoint of that side of the selection
                      (independent of whether that side has a border); then its length in px, like Bracket (negative = the other way). */}
                  {(() => {
                    const info = tickLengthInfo()
                    return (
                      <>
                        <div className="bs-figure-grid-borders-row" role="group" aria-label="Tick mark">
                          <span className="bs-figure-grid-cellsize-label">Tick mark</span>
                          <span className="bs-figure-grid-tick-glyphs">
                            {(['top', 'bottom', 'left', 'right'] as const).map((edge) => {
                              const state = tickGlyphState(edge)
                              return (
                                <button
                                  key={edge}
                                  type="button"
                                  className={`bs-btn bs-btn--quiet bs-btn--sm bs-btn--icon bs-figure-grid-borders-preset-btn bs-figure-grid-tick-btn${state === 'on' ? ' bs-figure-grid-tick-btn--on bs-btn--on' : state === 'mixed' ? ' bs-figure-grid-tick-btn--mixed' : ''}`}
                                  aria-pressed={state === 'mixed' ? 'mixed' : state === 'on'}
                                  title={`Tick mark, ${BORDER_EDGE_LABELS[edge].toLowerCase()} side`}
                                  aria-label={`Tick mark, ${BORDER_EDGE_LABELS[edge].toLowerCase()} side`}
                                  disabled={selectedCells.length === 0}
                                  onClick={() => toggleTickMark(edge)}
                                >
                                  <TickMarkIcon edge={edge} />
                                </button>
                              )
                            })}
                          </span>
                        </div>
                        <div className="bs-figure-grid-cellsize-row">
                          <span className="bs-figure-grid-cellsize-label">Tick length</span>
                          <Stepper
                            value={info.length ?? TICK_DEFAULT_LENGTH_PX}
                            displayValue={info.count > 0 && info.length === null ? '—' : undefined}
                            min={TICK_MIN_LENGTH_PX}
                            max={TICK_MAX_LENGTH_PX}
                            step={TICK_STEP_PX}
                            decimals={0}
                            suffix=" px"
                            ariaLabel="Tick mark length"
                            disabled={info.count === 0}
                            onChange={setTickLength}
                          />
                          <button
                            type="button"
                            className="bs-btn bs-btn--quiet bs-btn--sm bs-btn--icon bs-figure-grid-cellsize-revert"
                            disabled={info.count === 0}
                            title="Reset tick length to default (5px)"
                            aria-label="Reset tick length to default"
                            onClick={() => setTickLength(TICK_DEFAULT_LENGTH_PX)}
                          >
                            ↺
                          </button>
                        </div>
                      </>
                    )
                  })()}
              </div>
            </ToolbarPopover>
          )}
        </div>
        <div
          ref={cellSizeMenuRef}
          className="bs-figure-grid-cellsize-wrap"
          onMouseEnter={() => {
            cellSizeAnchorHoveredRef.current = true
            setCellSizeMenuOpen(true)
          }}
          onMouseLeave={() => {
            cellSizeAnchorHoveredRef.current = false
            closeUnpinnedToolbarMenuAfterPointerTransition(
              cellSizeMenuPinnedRef,
              cellSizeAnchorHoveredRef,
              cellSizePopoverHoveredRef,
              setCellSizeMenuOpen
            )
          }}
        >
          <button
            type="button"
            className="bs-btn bs-btn--quiet bs-figure-grid-toolbar-btn"
            aria-haspopup="true"
            aria-expanded={cellSizeMenuOpen}
            aria-label="Cell size"
            title="Cell size"
            data-toolbar="cell-size"
            onClick={() => {
              cellSizeMenuPinnedRef.current = !cellSizeMenuPinnedRef.current
              setCellSizeMenuOpen(cellSizeMenuPinnedRef.current)
            }}
          >
            {/* Prompt 287 (K-15, I-9 option 1) */}
            <PickedIcon name="cellSize" />
            <span aria-hidden="true" className="bs-figure-grid-caret">▾</span>
          </button>
          {cellSizeMenuOpen && (
            <ToolbarPopover
              anchorRef={cellSizeMenuRef}
              popoverRef={cellSizePopoverRef}
              align="end"
              onHoverChange={(hovered) => {
                cellSizePopoverHoveredRef.current = hovered
                if (!hovered) {
                  closeUnpinnedToolbarMenuAfterPointerTransition(
                    cellSizeMenuPinnedRef,
                    cellSizeAnchorHoveredRef,
                    cellSizePopoverHoveredRef,
                    setCellSizeMenuOpen
                  )
                }
              }}
            >
              <div className="bs-figure-grid-cellsize-menu">
              <div className="bs-figure-grid-cellsize-row bs-figure-grid-cellsize-row--words">
                {/* Prompt 287 (K-15, I-11 option 2; the user's note: Height gets one in the same style): the labels are icons; the steppers keep their names */}
                <span className="bs-figure-grid-icon-label" aria-hidden="true" data-icon-label="width">
                  <PickedIcon name="columnWidth" />
                </span>
                <span className="bs-figure-grid-cellsize-label bs-figure-grid-cellsize-word" data-word-label="width">Width</span>
                <Stepper
                  value={widthStepperValue ?? DEFAULT_COLUMN_WIDTH}
                  displayValue={widthStepperValue === null ? '—' : undefined}
                  min={10}
                  max={500}
                  step={5}
                  decimals={0}
                  suffix=" px"
                  disabled={widthTargetColumns === null}
                  ariaLabel="Cell width"
                  onChange={(v) => {
                    if (widthTargetColumns && panelId) void runPanelMutation(() => window.api.figurePanels.updateColumnWidths(panelId, widthTargetColumns, v))
                  }}
                />
                <button
                  type="button"
                  className="bs-btn bs-btn--quiet bs-btn--sm bs-btn--icon bs-figure-grid-cellsize-revert"
                  disabled={widthTargetColumns === null}
                  title="Reset width to default (40px)"
                  aria-label="Reset width to default"
                  onClick={() => {
                    if (widthTargetColumns && panelId) void runPanelMutation(() => window.api.figurePanels.updateColumnWidths(panelId, widthTargetColumns, DEFAULT_COLUMN_WIDTH))
                  }}
                >
                  ↺
                </button>
              </div>
              <div className="bs-figure-grid-cellsize-row bs-figure-grid-cellsize-row--words">
                <span className="bs-figure-grid-icon-label" aria-hidden="true" data-icon-label="height">
                  <PickedIcon name="rowHeight" />
                </span>
                <span className="bs-figure-grid-cellsize-label bs-figure-grid-cellsize-word" data-word-label="height">Height</span>
                <Stepper
                  // No override -> starts from the row's ACTUAL current rendered height (not 0/"—"),
                  // so the very first +5 click visibly grows the row instead of silently staying
                  // below the content floor.
                  value={heightStepperRow?.height_override ?? heightStepperRenderedHeight}
                  emptyValue={0}
                  min={0}
                  max={500}
                  step={5}
                  decimals={0}
                  suffix=" px"
                  disabled={heightTargetRowIds === null}
                  ariaLabel="Row height"
                  onChange={(v) => {
                    if (heightTargetRowIds) void runPanelMutation(() => window.api.figurePanels.updateRowHeightOverrides(heightTargetRowIds, v === 0 ? null : v))
                  }}
                />
                <button
                  type="button"
                  className="bs-btn bs-btn--quiet bs-btn--sm bs-btn--icon bs-figure-grid-cellsize-revert"
                  disabled={heightTargetRowIds === null || !heightTargetHasOverride}
                  title="Clear height override (back to auto)"
                  aria-label="Clear height override"
                  onClick={() => {
                    if (heightTargetRowIds) void runPanelMutation(() => window.api.figurePanels.updateRowHeightOverrides(heightTargetRowIds, null))
                  }}
                >
                  ↺
                </button>
              </div>
              <div className="bs-figure-grid-cellsize-row bs-figure-grid-cellsize-row--words">
                {/* Spec Rev 338 FE-3 (Prompt 308): two or more neighbouring rows (columns) selected = only the gaps between them */}
                <span className="bs-figure-grid-icon-label" aria-hidden="true" data-icon-label="rowSpacing">
                  <PickedIcon name="rowSpacing" />
                </span>
                <span className="bs-figure-grid-cellsize-label bs-figure-grid-cellsize-word" data-word-label="rowSpacing" data-spacing-scope={rowSpacingRangeRowIds ? 'range' : 'figure'}>Row spacing{rowSpacingRangeRowIds && <span className="bs-figure-grid-cellsize-scope"> (selected rows)</span>}</span>
                <Stepper
                  value={rowSpacingStepperValue}
                  displayValue={rowSpacingRangeMixed ? '—' : undefined}
                  min={0}
                  max={100}
                  step={2}
                  decimals={0}
                  suffix=" px"
                  disabled={panelId === null}
                  ariaLabel={rowSpacingRangeRowIds ? 'Row spacing (selected rows)' : 'Row spacing (all rows)'}
                  onChange={(v) => {
                    if (rowSpacingRangeRowIds) void runPanelMutation(() => window.api.figurePanels.updateRowSpacingOverrides(rowSpacingRangeRowIds, v))
                    else if (panelId) void runPanelMutation(() => window.api.figurePanels.updateRowSpacing(panelId, v))
                  }}
                />
                <button
                  type="button"
                  className="bs-btn bs-btn--quiet bs-btn--sm bs-btn--icon bs-figure-grid-cellsize-revert"
                  disabled={panelId === null || (rowSpacingRangeRowIds !== null && !rowSpacingRangeRowIds.some((id) => (rows.find((r) => r.id === id)?.spacing_override ?? null) !== null))}
                  title={rowSpacingRangeRowIds ? 'Clear the spacing of the selected rows (back to the figure’s row spacing)' : 'Reset row spacing to default (0px)'}
                  aria-label={rowSpacingRangeRowIds ? 'Clear the spacing of the selected rows' : 'Reset row spacing to default'}
                  onClick={() => {
                    if (rowSpacingRangeRowIds) void runPanelMutation(() => window.api.figurePanels.updateRowSpacingOverrides(rowSpacingRangeRowIds, null))
                    else if (panelId) void runPanelMutation(() => window.api.figurePanels.updateRowSpacing(panelId, 0))
                  }}
                >
                  ↺
                </button>
              </div>
              <div className="bs-figure-grid-cellsize-row bs-figure-grid-cellsize-row--words">
                <span className="bs-figure-grid-icon-label" aria-hidden="true" data-icon-label="columnSpacing">
                  <PickedIcon name="columnSpacing" />
                </span>
                <span className="bs-figure-grid-cellsize-label bs-figure-grid-cellsize-word" data-word-label="columnSpacing" data-spacing-scope={columnSpacingRangeGaps ? 'range' : 'figure'}>Column spacing{columnSpacingRangeGaps && <span className="bs-figure-grid-cellsize-scope"> (selected columns)</span>}</span>
                <Stepper
                  value={columnSpacingStepperValue}
                  displayValue={columnSpacingRangeMixed ? '—' : undefined}
                  min={0}
                  max={100}
                  step={2}
                  decimals={0}
                  suffix=" px"
                  disabled={panelId === null}
                  ariaLabel={columnSpacingRangeGaps ? 'Column spacing (selected columns)' : 'Column spacing (all columns)'}
                  onChange={(v) => {
                    if (!panelId) return
                    if (columnSpacingRangeGaps) void runPanelMutation(() => window.api.figurePanels.updateColumnSpacingRange(panelId, columnSpacingRangeGaps, v))
                    else void runPanelMutation(() => window.api.figurePanels.updateColumnSpacing(panelId, v))
                  }}
                />
                <button
                  type="button"
                  className="bs-btn bs-btn--quiet bs-btn--sm bs-btn--icon bs-figure-grid-cellsize-revert"
                  disabled={panelId === null || (columnSpacingRangeGaps !== null && !hasSpacingOverrides)}
                  title={columnSpacingRangeGaps ? 'Clear the spacing of the selected columns (back to the figure’s column spacing)' : 'Reset column spacing to default (0px)'}
                  aria-label={columnSpacingRangeGaps ? 'Clear the spacing of the selected columns' : 'Reset column spacing to default'}
                  onClick={() => {
                    if (!panelId) return
                    if (columnSpacingRangeGaps) void runPanelMutation(() => window.api.figurePanels.updateColumnSpacingRange(panelId, columnSpacingRangeGaps, null))
                    else void runPanelMutation(() => window.api.figurePanels.updateColumnSpacing(panelId, 0))
                  }}
                >
                  ↺
                </button>
              </div>
              {/* FE-3: clears every range spacing of the figure (rows and columns); the figure-wide spacings stay */}
              <div className="bs-figure-grid-cellsize-row bs-figure-grid-cellsize-row--actions">
                <button
                  type="button"
                  className={`bs-btn bs-btn--quiet bs-btn--sm bs-figure-grid-drag-resize-btn${dragResizeOn ? ' bs-btn--on' : ''}`}
                  aria-pressed={dragResizeOn}
                  disabled={panelId === null}
                  title={dragResizeOn ? 'Drag a row or column border to resize it. Esc or this button again turns it off.' : 'Resize rows and columns by dragging their borders'}
                  data-cellsize-action="drag-resize"
                  onClick={() => {
                    cancelResizeDragRef.current()
                    setHoverResizeEdge(null)
                    setDragResizeOn((on) => !on)
                  }}
                >
                  Drag to resize
                </button>
                <button
                  type="button"
                  className="bs-btn bs-btn--quiet bs-btn--sm"
                  disabled={panelId === null || !hasSpacingOverrides}
                  title="Clear the spacing set for selected rows and columns; the figure’s Row spacing and Column spacing stay"
                  data-cellsize-action="reset-spacing"
                  onClick={() => {
                    if (panelId) void runPanelMutation(() => window.api.figurePanels.resetSpacingOverrides(panelId))
                  }}
                >
                  Reset spacing
                </button>
              </div>
              </div>
            </ToolbarPopover>
          )}
        </div>
        <span className="bs-figure-grid-toolbar-divider" />
        </ViewOnlyFieldset>
        {/* Prompt 188 (FN-1) - ONE \`Finish ▾\` split button: the label part runs the default action (Save to library; in a review package, Copy as image), the arrow opens the menu.
            It replaces \`Export figure ▾\` and \`Copy figure ▾\`. It is outside ViewOnlyFieldset on purpose: a locked figure and a package can still be finished (a package keeps only the
            two copy entries, FN-5). The only filled (primary) control of the toolbar. */}
        <div
          ref={exportMenuRef}
          className="bs-figure-grid-export-wrap bs-figure-grid-finish-wrap"
          data-tutorial="export-figure"
          data-tutorial-split="true"
          onMouseEnter={() => {
            exportAnchorHoveredRef.current = true
            setDemoMenu(false) // Prompt 217: the user's own hover makes a menu the demo opened theirs
            if (contents && !isExporting && !isCopyingToClipboard) setExportMenuOpen(true)
          }}
          onMouseLeave={() => {
            exportAnchorHoveredRef.current = false
            closeUnpinnedToolbarMenuAfterPointerTransition(
              exportMenuPinnedRef,
              exportAnchorHoveredRef,
              exportPopoverHoveredRef,
              setExportMenuOpen
            )
          }}
        >
          <button
            type="button"
            className="bs-btn bs-btn--primary bs-btn--split-main bs-figure-grid-toolbar-btn bs-figure-grid-toolbar-btn--primary bs-figure-grid-finish-main"
            data-tutorial-split-main="true"
            disabled={!contents || isExporting || isCopyingToClipboard}
            title={viewOnly ? 'Copy the figure as an image' : `Save the figure to the library (${formatName(saveFormat)}) with its Figure Passport`}
            onClick={() => runFinishEntry(finishDefaultAction(viewOnly))}
          >
            <span className="bs-finish-label" data-widest={EXPORTED_LABEL}>
              <span>
                {isExporting ? 'Saving…' : isCopyingToClipboard ? 'Copying…' : exportedMark?.word ? (
                  <>
                    <svg className="bs-exported-tick" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
                      <path pathLength={1} d="M2 6.5l3 3 5-7" fill="none" stroke="currentColor" strokeWidth="1.8" />
                    </svg>
                    {EXPORTED_LABEL}
                  </>
                ) : FINISH_LABEL}
              </span>
            </span>
          </button>
          <button
            type="button"
            className="bs-btn bs-btn--primary bs-btn--split-arrow bs-figure-grid-toolbar-btn bs-figure-grid-toolbar-btn--primary bs-figure-grid-finish-arrow"
            aria-haspopup="menu"
            aria-expanded={exportMenuOpen}
            aria-label={`${FINISH_LABEL} options`}
            disabled={!contents || isExporting || isCopyingToClipboard}
            onClick={() => {
              exportMenuPinnedRef.current = !exportMenuPinnedRef.current
              setExportMenuOpen(exportMenuPinnedRef.current)
            }}
          >
            {FINISH_ARROW}
          </button>
          {exportMenuOpen && (
            <ToolbarPopover
              anchorRef={exportMenuRef}
              popoverRef={exportPopoverRef}
              align="end"
              onHoverChange={(hovered) => {
                exportPopoverHoveredRef.current = hovered
                if (!hovered) {
                  closeUnpinnedToolbarMenuAfterPointerTransition(
                    exportMenuPinnedRef,
                    exportAnchorHoveredRef,
                    exportPopoverHoveredRef,
                    setExportMenuOpen
                  )
                }
              }}
            >
              <ul className="bs-figure-grid-export-menu" role="menu" style={demoMenu ? { pointerEvents: 'none' } : undefined} data-demo-owned={demoMenu ? 'true' : undefined} onKeyDown={(e) => { if (moveMenuFocus(e.currentTarget, e.key)) e.preventDefault() }}>
                {finishEntries(viewOnly).map((entry, i, list) => (
                  <Fragment key={entry.id}>
                    {i > 0 && list[i - 1].group !== entry.group && <li className="bs-figure-grid-export-menu-separator" role="separator" />}
                    <li>
                      <button className="bs-btn-bare"
                        type="button"
                        role="menuitem"
                        data-finish-entry={entry.id}
                        data-tutorial={entry.id === 'createPackage' ? 'create-package' : undefined}
                        title={entry.id === 'saveElsewhere' || entry.id === 'saveLibrary' || entry.id === 'copyImage' ? `${entry.label} (${formatName(viewOnly ? 'png' : saveFormat)})${entry.id === 'saveLibrary' ? `. ${SAVE_TO_LIBRARY_NOTE}` : ''}` : undefined}
                        onClick={() => runFinishEntry(entry.id)}
                      >
                        {finishEntryLabel(entry, viewOnly ? 'png' : saveFormat)}
                        {finishEntryFormatHint(entry, saveFormat, viewOnly) !== null && <FormatHint />}
                      </button>
                    </li>
                  </Fragment>
                ))}
                {/* Prompt 324 (FM-2): the remembered format LAST, header `File format` and the choices right-aligned (a click keeps the menu open); a package has no row (Copy is a picture) */}
                {!viewOnly && (
                  <>
                    <li className="bs-figure-grid-export-menu-separator" role="separator" />
                    <li role="none">
                      <FormatRow className="bs-figure-grid-finish-format" onClassName="bs-figure-grid-finish-format--on" />
                    </li>
                  </>
                )}
              </ul>
            </ToolbarPopover>
          )}
        </div>
        {packageDone && <ReviewPackageDoneDialog result={packageDone} onClose={() => setPackageDone(null)} />}
        {deposit && <DepositDialog defaults={deposit.defaults} busy={deposit.busy} error={deposit.error} onExport={(form, sign) => void runDepositExport(form, sign)} onCancel={() => setDeposit(null)} />}
        <span className="bs-figure-grid-toolbar-divider" />
        <button
          type="button"
          className={'bs-btn bs-btn--quiet bs-figure-grid-toolbar-btn' + (hideGridlines ? ' bs-figure-grid-toolbar-btn--active bs-btn--on' : '')}
          title={hideGridlines ? 'Show gridlines (Ctrl/Cmd+G)' : 'Hide gridlines (Ctrl/Cmd+G) — preview exactly how this will save'}
          aria-label={hideGridlines ? 'Show gridlines (Ctrl/Cmd+G)' : 'Hide gridlines (Ctrl/Cmd+G)'}
          onClick={() => setHideGridlines((v) => !v)}
        >
          <GridlinesIcon hidden={hideGridlines} />
        </button>
      </div>
      <div className="bs-figure-grid-entrybar-row">
        {/* §8.3.10 rev 209 — the suggestion dropdown for whichever cell surface has the focus. */}
        <CellSuggestList candidates={cellSuggest.ranked} surfaces={[overlayTextareaRef, entryBarTextareaRef]} onPick={acceptCellSuggestion} />
        {entryBarTextStyle && (
          <ScriptTextPreview
            text={entryBarText}
            ranges={entryBarScriptRanges}
            wholeTextScript={entryBarWholeTextScript}
            selection={editingSelection}
            style={entryBarTextStyle}
            textareaRef={entryBarTextareaRef}
            className="bs-figure-grid-script-preview bs-figure-grid-script-preview--entrybar"
            wrap={entryBarWrap}
            ghostText={suggestSurface === 'entrybar' ? cellSuggest.ghostText : null}
          />
        )}
        <textarea
          ref={setEntryBarTextarea}
          className={'bs-figure-grid-entrybar' + (entryBarShowsEmptyHint ? ' bs-figure-grid-entrybar--empty-hint' : '') + (entryBarTextStyle ? ' bs-figure-grid-textarea--script-preview' : '')}
          wrap={entryBarWrap}
          rows={1}
          style={entryBarTextStyle ? { ...entryBarTextStyle, color: 'transparent', caretColor: hasScriptedRuns(entryBarScriptRanges, entryBarWholeTextScript) ? 'transparent' : entryBarTextStyle.color } : undefined}
          value={entryBarText}
          disabled={singleSelectedEditableCell === null}
          placeholder={singleSelectedEditableCell === null ? '' : 'Type cell text…'}
          onChange={(e) => {
            const newValue = e.currentTarget.value
            if (editingCellId === null && singleSelectedEditableCell) {
              // First keystroke landed directly in the entry bar without an explicit focus event
              // firing beginTextEdit first (e.g. a paste) — start editing from the CURRENT value
              // preserved so far, per the same "preserve, don't replace" rule as Enter/F2. Mirrors
              // beginTextEdit's own 'enter'-mode initialization (§10.7.3.1): the cell's own
              // already-committed verticalScriptRanges is this edit's starting point, immediately
              // shifted across this same keystroke (oldText = the value shown before it, the
              // cell's own text_value — exactly what the entry bar was displaying).
              pendingCursorRef.current = null
              pendingFocusTargetRef.current = 'entrybar'
              setEditingCellId(singleSelectedEditableCell.id)
              const baseRanges = parseCellStyle(singleSelectedEditableCell.style_json).verticalScriptRanges
              setEditingScriptRanges(shiftRangesAcrossEdit(baseRanges, singleSelectedEditableCell.text_value ?? '', newValue))
              setEditingStyleRanges(shiftRangesAcrossEdit(parseCellStyle(singleSelectedEditableCell.style_json).styleRanges, singleSelectedEditableCell.text_value ?? '', newValue, { inheritInsertion: true }))
            } else {
              // §10.7.3.1 — every editingText change is diffed against its own OLD value (the
              // closure's current editingText, captured before this update) to shift/clip ranges.
              setEditingScriptRanges(shiftRangesAcrossEdit(editingScriptRanges, editingText, newValue))
              setEditingStyleRanges(shiftRangesAcrossEdit(editingStyleRanges, editingText, newValue, { inheritInsertion: true }))
            }
            setEditingText(newValue)
            setEditingSelection({ start: e.currentTarget.selectionStart, end: e.currentTarget.selectionEnd })
          }}
          onFocus={() => {
            setSuggestSurface('entrybar')
            if (editingCellId === null && singleSelectedEditableCell) {
              pendingFocusTargetRef.current = 'entrybar'
              beginTextEdit(singleSelectedEditableCell, 'enter')
            }
          }}
          onSelect={(e) => setEditingSelection({ start: e.currentTarget.selectionStart, end: e.currentTarget.selectionEnd })}
          onKeyUp={(e) => setEditingSelection({ start: e.currentTarget.selectionStart, end: e.currentTarget.selectionEnd })}
          onClick={(e) => setEditingSelection({ start: e.currentTarget.selectionStart, end: e.currentTarget.selectionEnd })}
          onKeyDown={(e) => {
            if (suggestKeyAction(e, { hasGhost: cellSuggest.showing, highlightedRow: false }) === 'accept-whole') {
              // §8.3.10 rev 209 — Tab accepts the top suggestion WHEN one is showing; with none showing it falls through to the
              // existing commit-and-move below, exactly as before.
              e.preventDefault()
              e.stopPropagation()
              acceptCellSuggestion(cellSuggest.ranked[0])
              return
            }
            if (cellEscapeDismisses(e, cellSuggest.showing)) {
              // Esc first dismisses an open dropdown; a second Esc then cancels the edit as before.
              e.preventDefault()
              e.stopPropagation()
              cellSuggest.dismiss()
              return
            }
            if (e.key === 'Enter' && e.shiftKey) {
              // Native textarea insertion is the hard newline. Do not commit or move.
              return
            } else if (e.key === 'Enter') {
              e.preventDefault()
              commitTextEditAndMoveDown()
              e.currentTarget.blur()
            } else if (e.key === 'Escape') {
              e.preventDefault()
              cancelTextEdit()
              clearSelection()
              setSelectedShapeId(null)
            } else if (e.key === 'Tab') {
              e.preventDefault()
              commitTextEditAndMoveToNext()
              e.currentTarget.blur()
            } else if (verticalScriptShortcut(e.nativeEvent) === 'subscript') {
              // §10.7.3.1's shortcut, reachable while actively editing (unlike the global
              // window-level keydown handler below, which bails out via isEditableTarget the
              // instant a textarea has focus) — same three-case dispatch as the toolbar buttons.
              e.preventDefault()
              e.stopPropagation()
              e.nativeEvent.stopImmediatePropagation()
              toggleSubscript()
            } else if (verticalScriptShortcut(e.nativeEvent) === 'superscript') {
              e.preventDefault()
              e.stopPropagation()
              e.nativeEvent.stopImmediatePropagation()
              toggleSuperscript()
            } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && ['b', 'i', 'u'].includes(e.key.toLowerCase())) {
              // §10.7.11 — Ctrl/Cmd+B / I / U while editing: the same three-case dispatch as the toolbar buttons.
              e.preventDefault()
              e.stopPropagation()
              const key = e.key.toLowerCase()
              if (key === 'b') toggleBold()
              else if (key === 'i') toggleItalic()
              else toggleUnderline()
            }
            // Arrow keys deliberately NOT intercepted here (post-launch fix) — unlike the inline
            // overlay below (editing a cell directly), the entry bar is a real text-input field a
            // user reads/edits with the cursor; arrows should move the text caret within it, the
            // browser's own default `<textarea>` behaviour, not commit-and-jump-cells.
          }}
          onBlur={commitTextEdit}
        />
      </div>
      <div className="bs-figure-grid-workspace">
        <div className="bs-figure-grid-magnification">
          <MagnificationControl zoomLevel={mag.zoomLevel} onSetZoomLevel={mag.setZoomLevel} onResetToFit={mag.resetToFit} />
        </div>
        <div
          className="bs-figure-grid-scroll"
          ref={gridScrollRef}
          style={heightDragPin ? { alignItems: 'flex-start', justifyContent: 'flex-start', boxSizing: 'border-box', paddingLeft: heightDragPin.left, paddingTop: heightDragPin.top } : undefined}
          onPointerDown={(e) => {
            // A pointerdown on the empty workspace gutter around the grid (the scroll container
            // itself, not the canvas) clears a plain selection — the same "click away to
            // deselect" the editing path and the outside-the-pane handler already give, for the
            // in-pane empty space they can't see. `target === currentTarget` keeps it to genuine
            // background clicks; anything on the canvas/overlay/toolbar is untouched.
            if (e.target !== e.currentTarget) return
            if (selectedCellKeys.size === 0 && selectedShapeId === null) return
            headerRangeSelectRef.current = null
            clearSelection()
            setSelectedShapeId(null)
            onExitCropInsertion()
          }}
        >
        {/* Spec Rev 338 FE-2 (Prompt 308): the dragged size beside the pointer (`Width 42` / `Height 18`, px) */}
        {resizeLabel && (
          <div className="bs-figure-grid-resize-label" role="status" data-resize-label="" style={{ left: resizeLabel.x + 14, top: resizeLabel.y + 16 }}>
            {resizeLabel.text}
          </div>
        )}
        <div className="bs-figure-grid-canvas-wrap">
        <canvas
          ref={canvasRef}
          className="bs-figure-grid-canvas"
          // 2026-12-17: read by the visual tests (header positions in CSS px from the canvas's left / top, and the whole columns / rows selected)
          data-column-centers={layout ? layout.columnWidths.map((w, c) => ((GRID_ORIGIN + layout.columnX[c] + w / 2) * renderScale).toFixed(1)).join(',') : ''}
          data-row-centers={layout ? layout.rowHeights.map((h, r) => ((GRID_ORIGIN + layout.rowY[r] + h / 2) * renderScale).toFixed(1)).join(',') : ''}
          data-strip-offset={((REORDER_GRIP_BAND_THICKNESS + AXIS_STRIP_THICKNESS / 2) * renderScale).toFixed(1)}
          // Prompt 308 (FE-2): each column's right edge and each row's bottom edge in CSS px from the canvas's left / top (read by verify-drag-resize)
          data-column-edges={layout ? layout.columnWidths.map((w, c) => ((GRID_ORIGIN + layout.columnX[c] + w) * renderScale).toFixed(1)).join(',') : ''}
          data-row-edges={layout ? layout.rowHeights.map((h, r) => ((GRID_ORIGIN + layout.rowY[r] + h) * renderScale).toFixed(1)).join(',') : ''}
          data-render-scale={renderScale.toFixed(4)}
          data-drag-resize={dragResizeOn ? 'on' : 'off'}
          data-selected-columns={isWholeColumnSelection ? [...selectedRawColumnIndices].sort((x, y) => x - y).join(',') : ''}
          data-selected-rows={isWholeRowSelection ? [...selectedRowIndices].sort((x, y) => x - y).join(',') : ''}
          data-selected-cell-count={selectedCells.length} // Prompt 288: read by verify-tick-marks-click (the selection survives a toolbar list)
          tabIndex={0}
          onPointerDownCapture={(e) => e.currentTarget.focus()}
          onDoubleClick={handleGridDoubleClick}
          onDragOver={(e) => {
            // Post-launch addition — drag-and-drop crop insertion. preventDefault is what tells
            // the browser this element actually accepts the drop; without it, onDrop never fires.
            // §10.4.1 — extended with a second, coexisting case: a real OS file drag (isOsFileDrag,
            // dragUtils.ts — also matches a synthesized File a browser/PowerPoint/Word provides
            // for a dragged <img>), not just the internal crop-card MIME type.
            // §10.7.9 (row 48) — a third, coexisting case: the Trend Shapes tab's drag payload,
            // renamed/generalized from application/x-blotstudio-corner-triangle (§10.7.8). Same
            // "this element accepts the drop" preventDefault as the other two cases.
            if (
              e.dataTransfer.types.includes('application/x-blotstudio-crop-annotation-id') ||
              e.dataTransfer.types.includes('application/x-blotstudio-cell-shape') ||
              e.dataTransfer.types.includes(SHAPE_ICON_DRAG_MIME_TYPE) ||
              e.dataTransfer.types.includes(FIGURE_SYMBOL_DRAG_MIME_TYPE) ||
              isOsFileDrag(e)
            ) {
              e.preventDefault()
              e.dataTransfer.dropEffect = 'copy'
            }
          }}
          onDrop={(e) => {
            const annotationId = e.dataTransfer.getData('application/x-blotstudio-crop-annotation-id')
            if (annotationId) {
              if (!layout) return
              e.preventDefault()
              const region = regionFromEvent(e)
              if (region.kind !== 'grid') return
              const row = findRowIndex(region.gy, layout.rowY)
              const column = findColumnIndex(region.gx, layout.columnX)
              const cell = cellAt(row, column)
              if (cell && cell.content_type === 'empty') insertCropIntoCell(cell, annotationId, 'protein')
              return
            }
            // User icons are source assets, not figure content themselves. Read the stored
            // normalised PNG by id, then pass its bytes through the same §10.4.1 buffer branch
            // OS/clipboard image input uses; that creates a fresh images row and crop cell.
            const shapeIconId = e.dataTransfer.getData(SHAPE_ICON_DRAG_MIME_TYPE)
            if (shapeIconId) {
              if (!layout) return
              e.preventDefault()
              const region = regionFromEvent(e)
              if (region.kind !== 'grid') return
              const row = findRowIndex(region.gy, layout.rowY)
              const column = findColumnIndex(region.gx, layout.columnX)
              const cell = cellAt(row, column)
              if (!cell || cell.content_type !== 'empty') return
              void window.api.shapeIcons.getPngData(shapeIconId).then((pngData) => {
                if (!pngData) {
                  showToast('This icon is no longer available.', 'error')
                  return
                }
                commitExternalImageIntoCellHandler(cell, { kind: 'buffer', buffer: pngData })
              }).catch(() => showToast('Could not read the selected icon.', 'error'))
              return
            }
            // §10.7.9 (row 48) — targets ANY cell regardless of content_type (unlike crop insertion
            // just above, which requires an empty cell) — a decoration, never conflicts with
            // whatever content is already there. Deliberately touches ONLY cell_shape_type/
            // cell_shape_color: no content_type change, no auto-border side effect (unlike
            // insertCropIntoCell's own auto-outline-on-insertion, which this explicitly does not
            // mirror, per direct product decision). Overwrites unconditionally — dropping a
            // different shape onto a cell that already has one is a plain overwrite, no
            // confirmation. Colour comes from the bridge's next-drop value, not a hardcoded black;
            // its initial value is '#000000' until the Trend Shapes swatch changes it.
            // Prompt 324 (SY-2, DEFAULT): a symbol dragged from the Shapes tab onto a text cell: at the caret when it is the cell being edited, otherwise its whole text
            // (one undo step), as a click does. A crop cell, the MW display cell and a locked figure take nothing.
            const droppedSymbol = figureSymbolById(e.dataTransfer.getData(FIGURE_SYMBOL_DRAG_MIME_TYPE))
            if (droppedSymbol) {
              e.preventDefault()
              if (!layout || isLocked) return
              const region = regionFromEvent(e)
              if (region.kind !== 'grid') return
              const cell = cellAt(findRowIndex(region.gy, layout.rowY), findColumnIndex(region.gx, layout.columnX))
              if (!cell || isEditBlockedCell(cell)) return
              if (cell.id === editingCellId) insertFigureSymbol(droppedSymbol)
              else void runPanelMutation(() => window.api.figurePanels.updateCellText(cell.id, droppedSymbol.char, '[]', '[]'))
              return
            }
            const cellShapeTypeValue = e.dataTransfer.getData('application/x-blotstudio-cell-shape')
            if (isCellShapeType(cellShapeTypeValue)) {
              if (!layout) return
              e.preventDefault()
              const region = regionFromEvent(e)
              if (region.kind !== 'grid') return
              const row = findRowIndex(region.gy, layout.rowY)
              const column = findColumnIndex(region.gx, layout.columnX)
              const cell = cellAt(row, column)
              if (cell) void runPanelMutation(() => window.api.figurePanels.updateCellShape(cell.id, cellShapeTypeValue, nextDropColor))
              return
            }
            // §10.4.1 — a real file dropped from the OS file system, or from another app that
            // provides real image data on drag (PowerPoint, Word, most browsers). Only the FIRST
            // file if multiple were dropped at once — a figure cell holds exactly one image — with
            // a toast noting extras were ignored rather than silently discarding them. Dropping
            // onto an OCCUPIED cell, or a drop with no files at all (e.g. a browser drag that only
            // provided a URL/HTML, no actual file bytes), is a no-op — both explicit, disclosed v1
            // scope limits, not oversights.
            if (e.dataTransfer.files.length > 0 && layout) {
              e.preventDefault()
              const region = regionFromEvent(e)
              if (region.kind !== 'grid') return
              const row = findRowIndex(region.gy, layout.rowY)
              const column = findColumnIndex(region.gx, layout.columnX)
              const cell = cellAt(row, column)
              if (!cell || cell.content_type !== 'empty') return
              if (e.dataTransfer.files.length > 1) {
                showToast(`Inserted the first file — ${e.dataTransfer.files.length - 1} other file(s) were ignored.`)
              }
              const filePath = window.api.getPathForFile(e.dataTransfer.files[0])
              commitExternalImageIntoCellHandler(cell, { kind: 'file', path: filePath })
            }
          }}
          // The CSS size equals the backing-store size the draw pass sets, but is applied in the render itself so a zoom step's new
          // size is already laid out when the centre-anchoring scroll correction runs (no one-frame jump).
          style={{
            width: Math.max(1, Math.ceil(canvasFootprintWidth * renderScale)),
            height: Math.max(1, Math.ceil(canvasFootprintHeight * renderScale)),
            cursor:
              dragResizeOn && (resizeDragRef.current !== null || hoverResizeEdge !== null)
                ? resizeCursor(resizeDragRef.current?.hit.kind ?? hoverResizeEdge!.kind) // FE-2: the resize cursor only on borders, only while the mode is on
                : shapeDrawTool || armedCellShape
                ? 'crosshair'
                : hoverShapeHandle !== null
                  ? shapeCursorFor(hoverShapeHandle)
                  : isFillDragInProgress || hoverFillHandle
                    ? 'crosshair'
                    : isHeightDragInProgress || hoverHeightEdge !== null
                  ? 'ns-resize'
                  : isAlignmentDragInProgress || hoverAlignmentHandle !== null
                  ? 'grab'
                  : gridDrag.kind === 'rowReorder' || gridDrag.kind === 'columnReorder'
                    ? 'grabbing'
                    : hoverColBoundary !== null || hoverRowBoundary !== null
                      ? 'pointer'
                      : hoverColIndex !== null || hoverRowIndex !== null
                        ? 'grab'
                        : 'cell'
          }}
          onPointerDown={(e) => {
            // Right/middle-click must not affect selection — otherwise a right-click meant to
            // open the context menu on an existing multi-selection collapses it to a single cell
            // first (this handler runs before onContextMenu), matching the same convention the
            // crop-tool interaction hook already uses for its own left-click-only gestures.
            if (e.button !== 0) return
            const region = regionFromEvent(e)
            if (region.kind === 'outside' || region.kind === 'corner' || !layout) return

            // §10.6 — shape-draw mode takes over completely, mutually exclusive with every other
            // grid interaction below (cell selection, crop insertion, alignment/fill handles)
            // while active — same "drawing a shape and editing cells are mutually exclusive
            // modes" as crop-insertion-mode's own exclusivity (§10.4). Only a 'grid'-region
            // mousedown actually starts the drag; a click on an axis strip while armed is a no-op
            // (draw mode stays armed, waiting for a grid mousedown), not a fall-through to that
            // strip's own insert/reorder behaviour.
            if (shapeDrawTool) {
              if (region.kind === 'grid') {
                e.currentTarget.setPointerCapture(e.pointerId)
                shapeDrawRef.current = { downX: region.gx, downY: region.gy }
                setShapeDrawPreview(null)
              }
              return
            }

            // 10.7.12 - an ARMED Trend Shape takes the grid over completely (like the panel-shape draw mode above): press in a cell, drag
            // across a range, release. A locked figure refuses it before anything is drawn, as it refuses a merge.
            if (armedCellShape) {
              if (region.kind === 'grid') {
                if (isLocked) {
                  tellLocked()
                  return
                }
                e.currentTarget.setPointerCapture(e.pointerId)
                const start = cellAtPosition(region.gx, region.gy, layout)
                cellShapeDrawRef.current = { start }
                setCellShapeDrawBox(snapDrawBox(start, start, layoutVisibleCells(), rowIndexOf))
              }
              return
            }

            // Spec Rev 338 FE-2 (Prompt 308): with `Drag to resize` on, a press ON a border starts a resize drag; anywhere else falls through (cells still select)
            if (dragResizeOn && region.kind === 'grid') {
              const hit = hitTestResizeEdge(region.gx, region.gy, layout)
              if (hit && beginResizeDrag(hit, region.gx, region.gy, e.clientX, e.clientY)) {
                if (resizeDragRef.current) e.currentTarget.setPointerCapture(e.pointerId)
                return
              }
            }

            // §10.5 — an alignment-handle hit takes priority over every other grid-content
            // interaction (cell selection, crop insertion): it's a direct manipulation of an
            // already-inserted crop's frame, unrelated to whichever crop (if any) is currently
            // selected in the crop browser.
            if (region.kind === 'grid') {
              const handleHit = hitTestAlignmentHandle(region.gx, region.gy)
              if (handleHit) {
                e.currentTarget.setPointerCapture(e.pointerId)
                beginAlignmentDrag(handleHit.cell, handleHit.handle, handleHit.rowIndex, region.gx, region.gy)
                return
              }
              // §10.5.2 - the whole top / bottom edge of the selected crop (after the Left / Right glyphs, which keep priority at the corners).
              const heightHit = hitTestHeightEdge(region.gx, region.gy)
              if (heightHit) {
                e.currentTarget.setPointerCapture(e.pointerId)
                beginHeightDrag(heightHit, e.clientY / renderScale)
                return
              }
              // §10.7.6 — checked second (the alignment handles sit at the vertical midpoint of
              // the cell's own left/right edges, the fill handle at its bottom-right corner —
              // spatially distinct in the overwhelming majority of cases, but both COULD
              // theoretically render on the same selected crop cell, so alignment keeps priority
              // as the more spatially "precise" of the two).
              const fillHit = hitTestFillHandle(region.gx, region.gy)
              if (fillHit) {
                e.currentTarget.setPointerCapture(e.pointerId)
                beginFillDrag(fillHit.cells, fillHit.orientation)
                return
              }
              // §10.6 — a selected shape's own resize/rotate handles, checked next (same
              // precedence reasoning as alignment/fill above: a direct manipulation of an
              // already-selected shape takes priority over discovering/selecting a NEW one).
              const shapeHandleHit = hitTestShapeHandle(region.gx, region.gy)
              if (shapeHandleHit && contents) {
                const shape = contents.shapes.find((s) => s.id === shapeHandleHit.shapeId)
                if (shape) {
                  e.currentTarget.setPointerCapture(e.pointerId)
                  beginShapeDrag(
                    shape.id,
                    shapeHandleHit.kind,
                    shapeHandleHit.kind === 'resize' ? shapeHandleHit.handle : undefined,
                    shapeGeometryFor(shape),
                    { x: region.gx, y: region.gy }
                  )
                  return
                }
              }
              // §10.6 — a shape's own body: selects it (clearing any cell selection) and, per
              // spec's own "Move — click-drag anywhere inside the shape's body," ALSO arms a move
              // drag immediately — a plain click that never actually moves the pointer commits no
              // change (commitShapeDrag's own no-op-preview guard), so this never creates a
              // spurious undo step for a mere selection click. Alt held arms a duplicate-on-drop
              // instead of a move (commitShapeDrag branches on drag.duplicate).
              const shapeBodyHit = hitTestShapeBody(region.gx, region.gy)
              if (shapeBodyHit) {
                e.currentTarget.setPointerCapture(e.pointerId)
                setSelectedShapeId(shapeBodyHit.id)
                selection.clearSelection()
                beginShapeDrag(shapeBodyHit.id, 'move', undefined, shapeGeometryFor(shapeBodyHit), { x: region.gx, y: region.gy }, e.altKey)
                return
              }
            }

            if (region.kind === 'colGrip') {
              setSelectedShapeId(null)
              const colIndex = findColumnIndex(region.gx, layout.columnX)
              // Prompt 267 (MO-1): Ctrl-picked columns that are not side by side cannot move as one block; say so instead of moving one of them.
              if (isGenuineWholeColumnSelection(colIndex) && !isContiguousRun([...selectedRawColumnIndices])) {
                showToast(MOVE_APART_COLUMNS_REFUSAL, 'error')
                return
              }
              const span = columnDragRangeAt(colIndex)
              e.currentTarget.setPointerCapture(e.pointerId)
              gridDragStartPosRef.current = { x: e.clientX, y: e.clientY }
              setGridDragMoved(false)
              setGridDrag({ kind: 'columnReorder', columnIndex: span.start, spanWidth: span.end - span.start })
              setDragInsertionBoundary(colIndex)
              return
            }

            if (region.kind === 'rowGrip') {
              setSelectedShapeId(null)
              const rowIndex = findRowIndex(region.gy, layout.rowY)
              const row = rows[rowIndex]
              if (!row) return
              // Prompt 267 (MO-1): a grip of a row inside a whole-row selection drags every selected row (side by side) as one block;
              // Ctrl-picked rows that are not side by side are refused with the reason.
              let blockStart = rowIndex
              let blockCount = 1
              if (isGenuineWholeRowSelection(rowIndex) && selectedRowIndices.size > 1) {
                const picked = [...selectedRowIndices].sort((a, b) => a - b)
                if (!isContiguousRun(picked)) {
                  showToast(MOVE_APART_ROWS_REFUSAL, 'error')
                  return
                }
                blockStart = picked[0]
                blockCount = picked.length
              }
              e.currentTarget.setPointerCapture(e.pointerId)
              gridDragStartPosRef.current = { x: e.clientX, y: e.clientY }
              setGridDragMoved(false)
              setGridDrag({ kind: 'rowReorder', rowIndex: blockStart, rowId: rows[blockStart]?.id ?? row.id, rowCount: blockCount })
              setDragInsertionBoundary(rowIndex)
              return
            }

            if (region.kind === 'colStrip') {
              setSelectedShapeId(null)
              const boundary = nearestColumnBoundary(region.gx, layout.columnX)
              if (boundary !== null) {
                pressColumnBoundary(boundary) // Prompt 180 (UI-38): insert after the double-click time; a double-click fits the column instead
                return
              }
              const colIndex = findColumnIndex(region.gx, layout.columnX)

              // Post-launch addition — Ctrl/Cmd+click toggles this one column's whole span (every
              // row) in/out of a discrete, possibly non-contiguous multi-column selection,
              // analogous to the existing single-cell Ctrl/Cmd+click toggle. No drag armed — a
              // discrete toggle is a single click, never a drag gesture.
              if ((e.ctrlKey || e.metaKey) && rows.length > 0) {
                selection.toggleRect({ row: 0, column: colIndex }, { row: rows.length - 1, column: colIndex })
                return
              }

              // Post-launch addition — Shift+click extends from the existing selection anchor to
              // this column's whole span (every row); Shift+drag keeps extending live as the
              // pointer crosses more headers (tracked via headerRangeSelectRef, resolved in
              // onPointerMove/onPointerUp below), analogous to the existing cell-level Shift+click/
              // drag model. Deliberately bypasses the columnReorder drag tracking below entirely —
              // a Shift gesture on a header is always a range-select, never a reorder.
              if (e.shiftKey && rows.length > 0) {
                selection.onCellPointerDown(rows.length - 1, colIndex, { shiftKey: true, ctrlKey: false, metaKey: false })
                headerRangeSelectRef.current = 'column'
                e.currentTarget.setPointerCapture(e.pointerId)
                return
              }

              // Spreadsheet convention: clicking a column header selects that whole column (every
              // row), reusing its existing anchor+extend-to-rect mechanism. Reorder starts only from
              // the separate grip band above this label-only strip. 2026-12-17: the clicked column
              // only (was columnDragRangeAt, which widened the click to an already-selected range),
              // the same as a row header click.
              if (rows.length > 0) {
                selection.onCellPointerDown(0, colIndex, { shiftKey: false, ctrlKey: false, metaKey: false })
                selection.onCellPointerEnter(rows.length - 1, colIndex)
                selection.onCellPointerUp()
              }
              return
            }

            if (region.kind === 'rowStrip') {
              setSelectedShapeId(null)
              const boundary = nearestRowBoundary(region.gy, layout.rowY)
              if (boundary !== null) {
                runRowMutation(() => window.api.figurePanels.insertRow(panelId, boundary))
                return
              }
              const rowIndex = findRowIndex(region.gy, layout.rowY)

              // Post-launch addition — same Ctrl/Cmd+click discrete-toggle convention as colStrip
              // above, one row's whole span at a time.
              if ((e.ctrlKey || e.metaKey) && columnCount > 0) {
                selection.toggleRect({ row: rowIndex, column: 0 }, { row: rowIndex, column: columnCount - 1 })
                return
              }

              // Post-launch addition — same Shift+click/drag range-extend convention as colStrip
              // above, one row's whole span at a time.
              if (e.shiftKey && columnCount > 0) {
                selection.onCellPointerDown(rowIndex, columnCount - 1, { shiftKey: true, ctrlKey: false, metaKey: false })
                headerRangeSelectRef.current = 'row'
                e.currentTarget.setPointerCapture(e.pointerId)
                return
              }

              // Same spreadsheet convention as colStrip above: clicking a row header selects that
              // whole row (every column). Reorder starts only from the separate grip band left of
              // this label-only strip.
              if (columnCount > 0) {
                selection.onCellPointerDown(rowIndex, 0, { shiftKey: false, ctrlKey: false, metaKey: false })
                selection.onCellPointerEnter(rowIndex, columnCount - 1)
                selection.onCellPointerUp()
              }
              return
            }

            // grid content
            const row = findRowIndex(region.gy, layout.rowY)
            const column = findColumnIndex(region.gx, layout.columnX)

            // §10.4 — while a crop is selected in the crop browser, a grid click inserts it
            // instead of driving cell selection: into the clicked cell if it's empty, or is
            // swallowed silently (no selection change either) if the cell already has content —
            // `Set image` (context menu) is the spec'd way to replace an already-populated cell.
            // 10.4.2 - the click is now the START of a possible drag across the row: it inserts on release in the same column (exactly
            // today's result), or merges + inserts across the dragged span (see commitCropDraw).
            if (selectedCropAnnotationId) {
              if (isLocked) {
                const cell = cellAt(row, column)
                if (cell && cell.content_type === 'empty') insertCropIntoCell(cell, selectedCropAnnotationId) // runPanelMutation shows the locked toast
                return
              }
              e.currentTarget.setPointerCapture(e.pointerId)
              const start = { row, col: column }
              cropDrawRef.current = { start }
              setCropDrawBox(null)
              return
            }

            // §10.6 — reaching here means the click missed every shape (handle and body checks
            // above both fell through), so it's an ordinary cell click — clears shape selection,
            // same "clicking empty grid background, or a cell, clears selectedShapeId" mutual
            // exclusivity as the reverse direction (shape-body click clearing selectedCells).
            setSelectedShapeId(null)
            e.currentTarget.setPointerCapture(e.pointerId)
            selection.onCellPointerDown(row, column, { shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey })
            // 2026-08-26 feedback — clicking a crop-holding cell highlights it in the crop browser.
            const clickedGridCell = cellAt(row, column)
            if (clickedGridCell && clickedGridCell.content_type === 'crop' && clickedGridCell.crop_annotation_id) {
              onCropCellClicked(clickedGridCell.crop_annotation_id)
            }
          }}
          onPointerMove={(e) => {
            // FE-2: a live resize drag takes over; with the mode on, the border under the pointer drives the cursor
            if (resizeDragRef.current) {
              const { x, y } = gridLocalXY(e)
              updateResizeDrag(x, y, e.clientX, e.clientY)
              return
            }
            if (dragResizeOn && layout) {
              const region = regionFromEvent(e)
              const hit = region.kind === 'grid' ? hitTestResizeEdge(region.gx, region.gy, layout) : null
              setHoverResizeEdge((prev) => (prev?.kind === hit?.kind && prev?.index === hit?.index ? prev : hit))
            }
            if (heightDragRef.current) {
              updateHeightDrag(e.clientY / renderScale)
              return
            }
            // §10.5 — live alignment-handle drag takes over completely: every mousemove frame,
            // no debounce (§10.5.1), computed from raw grid-local coordinates since the pointer
            // can legitimately move outside the canvas's own bounds mid-drag.
            // Prompt 227: a tutorial demo's drag (its preview) is never moved by the real pointer
            if (alignmentDragRef.current && alignmentDragRef.current.demo !== true) {
              const { x, y } = gridLocalXY(e)
              updateAlignmentDrag(x, y)
              return
            }
            // §10.7.6 — live fill drag, same "takes over completely, every frame" priority as
            // alignment above.
            if (fillDragRef.current) {
              const { x, y } = gridLocalXY(e)
              updateFillDrag(x, y)
              return
            }
            // §10.6 — live shape resize/rotate/move drag, same "takes over completely, every
            // frame" priority.
            if (shapeDragRef.current) {
              const { x, y } = gridLocalXY(e)
              lastShapePointerRef.current = { x, y }
              updateShapeDrag(x, y, e.shiftKey)
              return
            }
            // 10.7.12 - live snapped preview of the armed Trend Shape: the pointer may leave the canvas mid-drag, so the cell under it
            // is clamped to the grid.
            if (cropDrawRef.current && layout) {
              const { x, y } = gridLocalXY(e)
              const endCol = cellAtPosition(x, y, layout).col
              const box = endCol === cropDrawRef.current.start.col ? null : singleRowDrawBox(cropDrawRef.current.start, endCol, layoutVisibleCells(), rowIndexOf)
              setCropDrawBox((prev) => (prev === box || (prev && box && prev.r0 === box.r0 && prev.r1 === box.r1 && prev.c0 === box.c0 && prev.c1 === box.c1) ? prev : box))
              return
            }
            if (cellShapeDrawRef.current && layout) {
              const { x, y } = gridLocalXY(e)
              const box = snapDrawBox(cellShapeDrawRef.current.start, cellAtPosition(x, y, layout), layoutVisibleCells(), rowIndexOf)
              setCellShapeDrawBox((prev) => (prev && prev.r0 === box.r0 && prev.r1 === box.r1 && prev.c0 === box.c0 && prev.c1 === box.c1 ? prev : box))
              return
            }
            // §10.6/§10.6.1 — live shape-draw preview, same "takes over completely, every frame"
            // priority. Geometry differs by tool, gesture lifecycle doesn't.
            if (shapeDrawRef.current) {
              const { x, y } = gridLocalXY(e)
              const { downX, downY } = shapeDrawRef.current
              if (shapeDrawTool === 'line' || shapeDrawTool === 'arrow') {
                // §10.6.1 — direction-preserving, NOT normalized like Rectangle/Oval: the
                // mousedown point is the line's own START, the live pointer is its END (not
                // collapsed via Math.abs). height is always 0; width is the distance between the
                // two points; rotationDeg is the angle between them — same {x,y,width,height,
                // rotationDeg} construction toRectangleShape/fromRectangleShape already use for
                // lineCrop/twoLineRect (§5.2), so a Line/Arrow can reuse every generic
                // {x,y,width,height,rotation_deg} function unchanged (resize, rotate-together-
                // with-render, etc.) despite never being drawn as a filled box.
                // Shift held constrains the END point to purely horizontal or purely vertical from
                // the START (whichever axis the pointer has travelled further along) — read LIVE
                // every move, same as the Rectangle/Oval square-lock below.
                lastShapePointerRef.current = { x, y }
                setShapeDrawPreview(linePreviewGeometry({ x: downX, y: downY }, { x, y }, e.shiftKey))
                return
              }
              // Rectangle/Oval — IDENTICAL normalize math: Math.min/Math.abs on the two corners,
              // always a valid positive-width/height box regardless of drag direction (§5.1's own
              // correction).
              let width = Math.abs(x - downX)
              let height = Math.abs(y - downY)
              // §10.6.1 — Rectangle/Oval: Shift held forces equal width/height (a square for
              // Rectangle, a circle for Oval), using the LARGER of the two live-dragged dimensions
              // — same Shift-lock convention as §8.3.2's own
              // Shift+corner fixed-aspect-ratio crop resize, reused directly rather than a new
              // modifier-key pattern: read LIVE every mousemove (not captured once at mousedown),
              // so engaging/disengaging Shift mid-drag updates the preview immediately.
              if ((shapeDrawTool === 'oval' || shapeDrawTool === 'rectangle') && e.shiftKey) {
                const side = Math.max(width, height)
                width = side
                height = side
              }
              const cornerX = downX + (x < downX ? -width : width)
              const cornerY = downY + (y < downY ? -height : height)
              setShapeDrawPreview({
                x: Math.min(downX, cornerX),
                y: Math.min(downY, cornerY),
                width,
                height,
                rotationDeg: 0
              })
              return
            }

            const region = regionFromEvent(e)
            if (!layout) return

            // Hover feedback for the handles themselves, purely for cursor styling — only
            // relevant while nothing else is being dragged.
            if (gridDrag.kind === 'none' && region.kind === 'grid') {
              const hit = hitTestAlignmentHandle(region.gx, region.gy)
              setHoverAlignmentHandle(hit?.handle ?? null)
              setHoverHeightEdge(hit ? null : (hitTestHeightEdge(region.gx, region.gy)?.edge ?? null))
              setHoverFillHandle(hitTestFillHandle(region.gx, region.gy) !== null)
              const shapeHandleHover = hitTestShapeHandle(region.gx, region.gy)
              setHoverShapeHandle(shapeHandleHover ?? (hitTestShapeBody(region.gx, region.gy) ? 'move' : null))
            } else {
              if (hoverAlignmentHandle !== null) setHoverAlignmentHandle(null)
              if (hoverHeightEdge !== null) setHoverHeightEdge(null)
              if (hoverFillHandle) setHoverFillHandle(false)
              if (hoverShapeHandle !== null) setHoverShapeHandle(null)
            }

            // Post-launch addition — live Shift+drag extension across column/row headers (armed by
            // the Shift+click branches in onPointerDown above). Recomputes the FULL extend-rect
            // from the original anchor to whichever header the pointer is currently over, on every
            // move — `onCellPointerDown`'s own shift branch is a stateless full recompute, so
            // repeated calls here are safe and need no separate "enter" event.
            if (headerRangeSelectRef.current === 'column') {
              const gx = region.kind === 'grid' || region.kind === 'colStrip' || region.kind === 'colGrip' ? region.gx : region.kind === 'rowStrip' || region.kind === 'rowGrip' ? 0 : totalWidth
              const colIndex = findColumnIndex(gx, layout.columnX) // the column under the pointer, as rows do (2026-12-17)
              selection.onCellPointerDown(rows.length - 1, colIndex, { shiftKey: true, ctrlKey: false, metaKey: false })
              return
            }
            if (headerRangeSelectRef.current === 'row') {
              const gy = region.kind === 'grid' || region.kind === 'rowStrip' || region.kind === 'rowGrip' ? region.gy : region.kind === 'colStrip' || region.kind === 'colGrip' ? 0 : totalHeight
              const rowIndex = findRowIndex(gy, layout.rowY)
              selection.onCellPointerDown(rowIndex, columnCount - 1, { shiftKey: true, ctrlKey: false, metaKey: false })
              return
            }

            if (gridDrag.kind === 'columnReorder' || gridDrag.kind === 'rowReorder') {
              // Only turn an outer-grip press into an actual drag, and only then show the
              // overlay/insertion line, once the pointer has genuinely moved a few pixels.
              if (!gridDragMoved && gridDragStartPosRef.current) {
                const dx = e.clientX - gridDragStartPosRef.current.x
                const dy = e.clientY - gridDragStartPosRef.current.y
                if (Math.hypot(dx, dy) > 4) setGridDragMoved(true)
              }
              if (gridDrag.kind === 'columnReorder') {
                const gx = region.kind === 'grid' || region.kind === 'colStrip' || region.kind === 'colGrip' ? region.gx : region.kind === 'rowStrip' || region.kind === 'rowGrip' ? 0 : totalWidth
                setDragInsertionBoundary(closestBoundaryIndex(gx, layout.columnX))
              } else {
                const gy = region.kind === 'grid' || region.kind === 'rowStrip' || region.kind === 'rowGrip' ? region.gy : region.kind === 'colStrip' || region.kind === 'colGrip' ? 0 : totalHeight
                setDragInsertionBoundary(closestBoundaryIndex(gy, layout.rowY))
              }
              return
            }

            if (region.kind === 'colGrip') {
              setHoverColBoundary(null)
              setHoverRowBoundary(null)
              setHoverColIndex(findColumnIndex(region.gx, layout.columnX))
              setHoverRowIndex(null)
              return
            }
            if (region.kind === 'rowGrip') {
              setHoverColBoundary(null)
              setHoverRowBoundary(null)
              setHoverColIndex(null)
              setHoverRowIndex(findRowIndex(region.gy, layout.rowY))
              return
            }
            if (region.kind === 'colStrip') {
              const boundary = nearestColumnBoundary(region.gx, layout.columnX)
              setHoverColBoundary(boundary)
              setHoverRowBoundary(null)
              setHoverColIndex(null)
              setHoverRowIndex(null)
              return
            }
            if (region.kind === 'rowStrip') {
              setHoverRowBoundary(nearestRowBoundary(region.gy, layout.rowY))
              setHoverColBoundary(null)
              setHoverColIndex(null)
              setHoverRowIndex(null)
              return
            }
            setHoverColBoundary(null)
            setHoverRowBoundary(null)
            setHoverColIndex(null)
            setHoverRowIndex(null)
            if (region.kind === 'grid') {
              selection.onCellPointerEnter(findRowIndex(region.gy, layout.rowY), findColumnIndex(region.gx, layout.columnX))
            }
          }}
          onPointerUp={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
            if (headerRangeSelectRef.current) {
              headerRangeSelectRef.current = null
              return
            }
            if (resizeDragRef.current) {
              void commitResizeDrag()
              return
            }
            if (heightDragRef.current) {
              void commitHeightDrag(heightDragRef.current, e.clientY / renderScale)
              return
            }
            if (alignmentDragRef.current && alignmentDragRef.current.demo !== true) { // Prompt 227: a tutorial demo's preview is never committed
              const drag = alignmentDragRef.current
              alignmentDragRef.current = null
              // isAlignmentDragInProgress is deliberately NOT cleared here — commitAlignmentDrag
              // clears it only once the committed bitmap is ready, so the canvas never shows a
              // stale pre-drag frame in between (see commitAlignmentDrag's own comment).
              commitAlignmentDrag(drag)
              return
            }
            // §10.7.6 — commit (or no-op, if the handle never actually left the source cell,
            // fillDragPreview's own comment) the fill drag. Ctrl/Cmd read directly off THIS
            // release event, matching Excel's own "modifier state at release wins" convention.
            if (fillDragRef.current) {
              commitFillDrag(e.ctrlKey || e.metaKey)
              return
            }
            if (cropDrawRef.current) {
              commitCropDraw(gridLocalXY(e))
              return
            }
            if (cellShapeDrawRef.current) {
              commitCellShapeDraw(gridLocalXY(e))
              return
            }
            // §10.6 — commit (or discard, below the minimum-size guard) the shape-draw gesture.
            if (shapeDrawRef.current) {
              commitShapeDraw(gridLocalXY(e))
              return
            }
            // §10.6 — commit (or no-op, a plain click that never moved) a shape resize/rotate/
            // move gesture.
            if (shapeDragRef.current) {
              commitShapeDrag()
              return
            }
            if (gridDrag.kind === 'rowReorder') {
              const to = dragInsertionBoundary
              const { rowIndex, rowCount } = gridDrag
              const moved = gridDragMoved
              setGridDrag({ kind: 'none' })
              setDragInsertionBoundary(null)
              setGridDragMoved(false)
              // A plain header click (no actual drag, gridDragMoved's own comment) already did its
              // job on pointerDown (whole-row select) — calling reorderRow with from===to here would
              // just be a wasted no-op backend round trip and an unnecessary undo-history entry.
              // Prompt 267 (MO-1/MO-2): the whole dragged block in one reorderRows (one undo step); the moved rows stay selected where they landed.
              if (moved && to !== null && panelId && !(to >= rowIndex && to <= rowIndex + rowCount)) {
                const landed = to > rowIndex ? to - rowCount : to
                const reselect = (result: OkOrError): void => {
                  if (result.ok && columnCount > 0) selection.selectRect({ row: landed, column: 0 }, { row: landed + rowCount - 1, column: columnCount - 1 })
                }
                void runPanelMutation(() => window.api.figurePanels.reorderRows(panelId, rowIndex, rowCount, to)).then((result) => {
                  reselect(result)
                  offerMergeSplit(result, 'move', async () => {
                    const retried = await window.api.figurePanels.reorderRows(panelId, rowIndex, rowCount, to, { splitBlockingMerges: true })
                    reselect(retried)
                    return retried
                  })
                })
              }
              return
            }
            if (gridDrag.kind === 'columnReorder') {
              const to = dragInsertionBoundary
              const { columnIndex, spanWidth } = gridDrag
              const moved = gridDragMoved
              setGridDrag({ kind: 'none' })
              setDragInsertionBoundary(null)
              setGridDragMoved(false)
              if (moved && to !== null && panelId) {
                // Prompt 267 (MO-1): the moved columns stay selected where they landed (they were left on the old indices before).
                const landed = to > columnIndex ? to - spanWidth : to
                const reselect = (result: OkOrError): void => {
                  if (result.ok && rows.length > 0 && !(to >= columnIndex && to <= columnIndex + spanWidth)) {
                    selection.selectRect({ row: 0, column: landed }, { row: rows.length - 1, column: landed + spanWidth - 1 })
                  }
                }
                void runPanelMutation(() => window.api.figurePanels.reorderColumn(panelId, columnIndex, to, spanWidth)).then((result) => {
                  reselect(result)
                  offerMergeSplit(result, 'move', async () => {
                    const retried = await window.api.figurePanels.reorderColumn(panelId, columnIndex, to, spanWidth, { splitBlockingMerges: true })
                    reselect(retried)
                    return retried
                  })
                })
              }
              return
            }
            selection.onCellPointerUp()
          }}
          onPointerLeave={() => {
            if (!resizeDragRef.current) setHoverResizeEdge(null)
            if (gridDrag.kind === 'none') {
              setHoverColBoundary(null)
              setHoverRowBoundary(null)
              setHoverColIndex(null)
              setHoverRowIndex(null)
            }
          }}
          onContextMenu={(e) => {
            e.preventDefault()
            if (!layout) return
            const region = regionFromEvent(e)

            // Post-launch addition, per explicit user request: right-clicking a column/row HEADER
            // used to do nothing at all — this handler only ever handled a 'grid' click, silently
            // bailing (via the old x<0/y<0 check) for anything landing in the axis strip. Column/
            // row headers now get their own menu, reusing the exact same effectiveCells/
            // effectiveMergeError machinery the grid case below already established. If the
            // clicked column/row is already part of an existing multi-column/row HIGHLIGHTED
            // selection, that selection is preserved (not collapsed down to the one clicked
            // header) — the "genuine range, not just incidentally touched" check is the same one
            // columnDragRangeAt/the axis-strip highlight fix already use, since a wide selection
            // on one axis always incidentally touches every index on the other axis too.
            if (region.kind === 'colStrip') {
              const colIndex = findColumnIndex(region.gx, layout.columnX)
              // 2026-12-17 user request: the same test as rows (any whole-column selection, Ctrl-picked too),
              // replacing columnDragRangeAt's contiguous-range test that dropped a non-adjacent selection.
              const isHighlightedRange = isGenuineWholeColumnSelection(colIndex)
              const columnsToDelete = isHighlightedRange ? [...selectedRawColumnIndices].sort((a, b) => a - b) : [colIndex]
              if (!isHighlightedRange && rows.length > 0) {
                selection.onCellPointerDown(0, colIndex, { shiftKey: false, ctrlKey: false, metaKey: false })
                selection.onCellPointerEnter(rows.length - 1, colIndex)
                selection.onCellPointerUp()
              }
              const effectiveKeys = isHighlightedRange ? selection.selectedCells : new Set(Array.from({ length: rows.length }, (_, r) => cellKey(r, colIndex)))
              const effectiveCells = cellsForSelection(effectiveKeys, rows, panel.cellsByRow, panel.groupsById, parseCellKey)
              const effectiveMergeError = mergeHardValidationError(effectiveCells, rows)

              showContextMenu(e.clientX, e.clientY, [
                { icon: <FigureMenuIcon name="merge" />, label: 'Merge cells', disabled: effectiveMergeError !== null, disabledReason: effectiveMergeError ?? undefined, onClick: () => handleMerge(effectiveCells) },
                { icon: <FigureMenuIcon name="split" />, label: 'Split cells', disabled: !canSplitAny(effectiveCells), disabledReason: canSplitAny(effectiveCells) ? undefined : SPLIT_NONE_REASON, onClick: () => handleSplit(effectiveCells) },
                { divider: true },
                { icon: <FigureMenuIcon name="insertColumnLeft" />, label: '+ column left', onClick: () => insertColumnsAt(insertionBoundaries(columnsToDelete, 'before')) },
                { icon: <FigureMenuIcon name="insertColumnRight" />, label: '+ column right', onClick: () => insertColumnsAt(insertionBoundaries(columnsToDelete, 'after')) },
                { icon: <FigureMenuIcon name="deleteColumn" />, label: 'Delete column', onClick: () => deleteColumns(columnsToDelete) }
              ])
              return
            }

            if (region.kind === 'rowStrip') {
              const rowIndex = findRowIndex(region.gy, layout.rowY)
              const row = rows[rowIndex]
              if (!row) return
              // Rows have no merge-span concept (only columns merge in this app, §10.3.1) — no
              // columnDragRangeAt equivalent exists, so "genuine multi-row range" is checked the
              // same way its own isGenuineColumnSelection does: the raw selection size must
              // exactly match columnCount * (number of highlighted rows), which a same-sized-but-
              // actually-a-column selection incidentally touching every row would NOT satisfy
              // unless it happened to cover the entire grid.
              const preservesWholeRowSelection = isGenuineWholeRowSelection(rowIndex)
              if (!preservesWholeRowSelection && columnCount > 0) {
                selection.onCellPointerDown(rowIndex, 0, { shiftKey: false, ctrlKey: false, metaKey: false })
                selection.onCellPointerEnter(rowIndex, columnCount - 1)
                selection.onCellPointerUp()
              }
              const effectiveKeys = preservesWholeRowSelection ? selection.selectedCells : new Set(Array.from({ length: columnCount }, (_, c) => cellKey(rowIndex, c)))
              const effectiveCells = cellsForSelection(effectiveKeys, rows, panel.cellsByRow, panel.groupsById, parseCellKey)
              const effectiveMergeError = mergeHardValidationError(effectiveCells, rows)
              const rowIdsToRemove = preservesWholeRowSelection ? rows.filter((candidate, index) => selectedRowIndices.has(index)).map((candidate) => candidate.id) : [row.id]

              showContextMenu(e.clientX, e.clientY, [
                { icon: <FigureMenuIcon name="merge" />, label: 'Merge cells', disabled: effectiveMergeError !== null, disabledReason: effectiveMergeError ?? undefined, onClick: () => handleMerge(effectiveCells) },
                { icon: <FigureMenuIcon name="split" />, label: 'Split cells', disabled: !canSplitAny(effectiveCells), disabledReason: canSplitAny(effectiveCells) ? undefined : SPLIT_NONE_REASON, onClick: () => handleSplit(effectiveCells) },
                { divider: true },
                { icon: <FigureMenuIcon name="insertRowAbove" />, label: '+ row above', onClick: () => insertRowsAt(insertionBoundaries(rowIndicesOf(rowIdsToRemove), 'before')) },
                { icon: <FigureMenuIcon name="insertRowBelow" />, label: '+ row below', onClick: () => insertRowsAt(insertionBoundaries(rowIndicesOf(rowIdsToRemove), 'after')) },
                { icon: <FigureMenuIcon name="deleteRow" />, label: 'Delete row', onClick: () => removeRows(rowIdsToRemove) },
                { divider: true },
                {
                  icon: <FigureMenuIcon name="rowSpacing" />, label: 'Row spacing override',
                  onClick: () => setSpacingOverridePopup({ rowId: row.id, rowIds: rowIdsToRemove, x: e.clientX, y: e.clientY, current: row.spacing_override })
                }
              ])
              return
            }

            if (region.kind !== 'grid') return
            const rowIndex = findRowIndex(region.gy, layout.rowY)
            const colIndex = findColumnIndex(region.gx, layout.columnX)

            // If the right-clicked cell isn't already part of the selection, replace the
            // selection with just this one cell — but the state UPDATE this triggers isn't
            // visible until the next render, so the menu below is built from an explicitly
            // computed "effective" selection, not the (still stale, this render's) selectedCells.
            const alreadySelected = selection.isSelected(rowIndex, colIndex)
            const effectiveKeys = alreadySelected ? selection.selectedCells : new Set([cellKey(rowIndex, colIndex)])
            if (!alreadySelected) {
              selection.onCellPointerDown(rowIndex, colIndex, { shiftKey: false, ctrlKey: false, metaKey: false })
              selection.onCellPointerUp()
            }
            const effectiveCells = cellsForSelection(effectiveKeys, rows, panel.cellsByRow, panel.groupsById, parseCellKey)
            const effectiveMergeError = mergeHardValidationError(effectiveCells, rows)

            // P1.1/P54 — reinsertion is deliberately based only on the existing resolved grid
            // selection, never the crop-browser selection. P54 widens the target from an empty
            // cell to any non-crop neighbour; non-empty content takes the confirmation path.
            const reinsertion = (() => {
              if (effectiveCells.length !== 2) return null
              const [first, second] = effectiveCells
              const crops = [first, second].filter((cell) => cell.content_type === 'crop' && cell.crop_annotation_id !== null)
              if (crops.length !== 1) return null
              const crop = crops[0]
              const target = crop.id === first.id ? second : first
              if (crop.row_id !== target.row_id) return null

              const targetIsLeft = target.column_start + target.column_span === crop.column_start
              const targetIsRight = crop.column_start + crop.column_span === target.column_start
              if (targetIsLeft === targetIsRight) return null

              return targetIsLeft
                ? { icon: <FigureMenuIcon name="insertLabel" />, label: 'Insert MW label', onClick: () => requestBoundAnnotationInsertion(target, crop.crop_annotation_id!, 'right', 'left', 'MW label') }
                : { icon: <FigureMenuIcon name="insertLabel" />, label: 'Insert protein-name label', onClick: () => requestBoundAnnotationInsertion(target, crop.crop_annotation_id!, 'left', undefined, 'protein-name label') }
            })()

            const clickedCell = cellAt(rowIndex, colIndex)
            const row = rows[rowIndex]
            const rowIdsToRemove = row
              ? isGenuineWholeRowSelection(rowIndex)
                ? rows.filter((candidate, index) => selectedRowIndices.has(index)).map((candidate) => candidate.id)
                : [row.id]
              : []

            // UI-35 (Prompt 173): `Clear content` - removes the text, crop and shape of the selected cells and keeps their formatting (clearCellContent, the same write as the
            // Delete key: ONE mutateMany = one undo step). No toast, no confirmation.
            const clearableIds = clearableCellIds(effectiveCells)
            // Not along an axis the selection fills whole (whole columns selected: + row / Delete row act on the clicked row, as before).
            const multiInsertRows = alreadySelected && effectiveCells.length > 1 && !isWholeColumnSelection ? [...new Set([...effectiveKeys].map((k) => parseCellKey(k).row))] : null
            const multiInsertColumns = alreadySelected && effectiveCells.length > 1 && !isWholeRowSelection ? [...selectedColumnIndices] : null
            const cellMenuRowIds = rowIdsToRemove.length === 1 && multiInsertRows ? rowIndexIds(multiInsertRows) : rowIdsToRemove
            const cellMenuColumns = isGenuineWholeColumnSelection(colIndex)
              ? [...selectedRawColumnIndices].sort((a, b) => a - b)
              : multiInsertColumns
                ? [...multiInsertColumns].sort((a, b) => a - b)
                : [colIndex]
            showContextMenu(e.clientX, e.clientY, [
              { icon: <FigureMenuIcon name="merge" />, label: 'Merge cells', disabled: effectiveMergeError !== null, disabledReason: effectiveMergeError ?? undefined, onClick: () => handleMerge(effectiveCells) },
              { icon: <FigureMenuIcon name="split" />, label: 'Split cells', disabled: !canSplitAny(effectiveCells), disabledReason: canSplitAny(effectiveCells) ? undefined : SPLIT_NONE_REASON, onClick: () => handleSplit(effectiveCells) },
              { icon: <FigureMenuIcon name="clear" />, label: 'Clear content', disabled: clearableIds.length === 0, disabledReason: clearableIds.length === 0 ? 'These cells are already empty.' : undefined, onClick: () => void runPanelMutation(() => window.api.figurePanels.clearCellContent(clearableIds)) },
              { divider: true },
              {
                icon: <FigureMenuIcon name="setImage" />, label: 'Set image',
                disabled: !selectedCropAnnotationId || !clickedCell,
                disabledReason: !selectedCropAnnotationId ? 'Select a crop in the crop pane first.' : undefined,
                onClick: () => {
                  if (clickedCell && selectedCropAnnotationId) insertCropIntoCell(clickedCell, selectedCropAnnotationId)
                }
              },
              ...(reinsertion ? [reinsertion] : []),
              {
                // §10.3's table — toggles a bound cell's sideRelativeToImage in place.
                icon: <FigureMenuIcon name="swapSide" />, label: 'Swap side',
                disabled: !clickedCell || tryParseBoundAnnotationJson(clickedCell.text_value) === null,
                disabledReason: clickedCell && tryParseBoundAnnotationJson(clickedCell.text_value) === null ? 'Only available on a protein-target/MW-label cell.' : undefined,
                onClick: () => {
                  if (clickedCell) void runPanelMutation(() => window.api.figurePanels.swapBoundAnnotationSide(clickedCell.id))
                }
              },
              {
                // §8.4.2 — shown for a bound-annotation cell of EITHER side, for consistency, even
                // though it only visibly changes anything for the 'right'/MW-label side today
                // (a 'left'/protein-target cell renders via the ordinary drawCellText path, which
                // already reads style_json directly — nothing to reset there, but no harm in it
                // being available for a user who doesn't need to remember which side matters).
                icon: <FigureMenuIcon name="resetFormat" />, label: 'Reset MW-label formatting',
                disabled: !clickedCell || tryParseBoundAnnotationJson(clickedCell.text_value) === null,
                disabledReason: clickedCell && tryParseBoundAnnotationJson(clickedCell.text_value) === null ? 'Only available on a protein-target/MW-label cell.' : undefined,
                onClick: () => {
                  if (clickedCell) void runPanelMutation(() => window.api.figurePanels.resetMwLabelFormatting(clickedCell.id))
                }
              },
              // Prompt 342 (SU-1..SU-4): on a crop and on its size labels; the choice is this crop's own
              ...sizeUnitEntry(clickedCell ?? null),
              {
                // Post-launch addition — on the CROP cell itself (not a label cell): swaps which
                // neighbor has the MW-label vs. the protein-target, mirroring alignment to match.
                icon: <FigureMenuIcon name="swapSide" />, label: 'Switch MW-label/protein-name side',
                disabled: !clickedCell || clickedCell.content_type !== 'crop',
                disabledReason: clickedCell && clickedCell.content_type !== 'crop' ? 'Only available on a crop cell.' : undefined,
                onClick: () => {
                  if (clickedCell) void runPanelMutation(() => window.api.figurePanels.swapMwProteinSides(clickedCell.id))
                }
              },
              {
                // §10.7.5's secondary, per-edge lengthPct field — not on the primary Borders ▾
                // panel (every preset there always applies lengthPct: 100), reachable here instead.
                icon: <FigureMenuIcon name="borderLength" />, label: 'Border length',
                disabled: !clickedCell || !(['top', 'left', 'bottom', 'right'] as const).some((edge) => parseCellStyle(clickedCell.style_json).borders[edge].lengthPct > 0),
                disabledReason: clickedCell ? 'Only available on a cell with at least one visible border edge.' : undefined,
                onClick: () => {
                  if (clickedCell) setBorderLengthPopup({ cellId: clickedCell.id, x: e.clientX, y: e.clientY })
                }
              },
              // §10.7.9 (row 48) — renamed "Remove triangle" -> "Remove shape" (genuinely more
              // than triangles now); "shown only when the right-clicked cell currently has
              // cell_shape_type set to something other than null," per the prompt's own explicit
              // wording — a genuinely omitted entry (conditional spread), NOT the disabled+
              // disabledReason pattern every OTHER conditional item in this same menu actually uses
              // (Swap side/Reset MW-label formatting/Switch MW-label/protein-name side above all
              // stay visible but disabled when inapplicable) — flagged in row 47's own report as a
              // real mismatch between that description and this codebase's own established
              // convention, unchanged here.
              ...(clickedCell?.cell_shape_type
                ? [
                    {
                      icon: <FigureMenuIcon name="removeShape" />, label: 'Remove shape',
                      onClick: () => {
                        if (clickedCell) void runPanelMutation(() => window.api.figurePanels.updateCellShape(clickedCell.id, null, null))
                      }
                    }
                  ]
                : []),
              // §10.0.5 — crop cells only; acts on the right-clicked cell, never the wider selection.
              ...(clickedCell?.content_type === 'crop' && clickedCell.crop_annotation_id !== null
                ? [{ divider: true as const }, { ...goToSourceImageMenuItem(clickedCell.crop_annotation_id), icon: <FigureMenuIcon name="goToSource" /> }]
                : []),
              // §10.0.8 — bound MW-ladder cell -> Edit MW markers; bound protein-name cell -> Edit protein name. Same group and the
              // same navigation as Go to source image (same lock precedent: not gated on the figure being locked).
              ...(() => {
                const edit = clickedCell ? boundLabelEditMenuItem(clickedCell) : null
                return edit ? [{ divider: true as const }, { ...edit, icon: <FigureMenuIcon name="goToSource" /> }] : []
              })(),
              { divider: true },
              // Prompt 267 (MO-1): with several cells selected (the clicked one among them), one new row / column per row / column the selection
              // covers, as in a spreadsheet, in one undo step; one clicked cell inserts one, beside its merged block, as before.
              {
                icon: <FigureMenuIcon name="insertRowAbove" />, label: '+ row above',
                onClick: () => insertRowsAt(multiInsertRows ? insertionBoundaries(multiInsertRows, 'before') : [rowIndex])
              },
              {
                icon: <FigureMenuIcon name="insertRowBelow" />, label: '+ row below',
                onClick: () => insertRowsAt(multiInsertRows ? insertionBoundaries(multiInsertRows, 'after') : [rowIndex + 1])
              },
              {
                icon: <FigureMenuIcon name="insertColumnLeft" />, label: '+ column left',
                onClick: () => insertColumnsAt(multiInsertColumns ? insertionBoundaries(multiInsertColumns, 'before') : [clickedCell?.column_start ?? colIndex])
              },
              {
                icon: <FigureMenuIcon name="insertColumnRight" />, label: '+ column right',
                onClick: () =>
                  insertColumnsAt(
                    multiInsertColumns ? insertionBoundaries(multiInsertColumns, 'after') : [clickedCell ? clickedCell.column_start + clickedCell.column_span : colIndex + 1]
                  )
              },
              {
                // Spec Rev 338 FE-6 (Prompt 309): the key block below the figure, filled from the top label row
                icon: <FigureMenuIcon name="sampleKey" />, label: 'Sample key',
                disabled: figureHasSampleKey, disabledReason: figureHasSampleKey ? SAMPLE_KEY_EXISTS_TEXT : undefined,
                onClick: addSampleKeyBlock
              },
              { divider: true },
              {
                icon: <FigureMenuIcon name="deleteRow" />, label: 'Delete row',
                onClick: () => removeRows(cellMenuRowIds)
              },
              {
                icon: <FigureMenuIcon name="deleteColumn" />, label: 'Delete column',
                onClick: () => deleteColumns(cellMenuColumns)
              },
              { divider: true },
              {
                // §10.7.2's prose — the per-row power-user escape hatch to Row Spacing's own
                // panel-wide default control. Opens the small Stepper popup below (see
                // spacingOverridePopup's own comment for why this isn't a literal window.prompt()).
                icon: <FigureMenuIcon name="rowSpacing" />, label: 'Row spacing override',
                onClick: () => setSpacingOverridePopup({ rowId: row.id, rowIds: cellMenuRowIds, x: e.clientX, y: e.clientY, current: row.spacing_override })
              }
            ])
          }}
        />
        {exportedMark?.line && (
          <svg
            key={exportedMark.run}
            className="bs-export-outline"
            aria-hidden="true"
            style={{ left: GRID_ORIGIN * renderScale, top: GRID_ORIGIN * renderScale, width: totalWidth * renderScale, height: totalHeight * renderScale }}
          >
            <rect width="100%" height="100%" pathLength={1} />
          </svg>
        )}
        {flashVeils.map((v) => (
          <div
            key={v.key}
            className="bs-motion-flash-veil"
            data-motion-flash="figure"
            aria-hidden="true"
            style={{ left: (GRID_ORIGIN + v.x) * renderScale, top: (GRID_ORIGIN + v.y) * renderScale, width: v.width * renderScale, height: v.height * renderScale }}
          />
        ))}
        {editingCellId !== null && editingCellRect && (
          <>
            {editingCellTextStyle && (
              <ScriptTextPreview
                text={editingText}
                ranges={editingScriptRanges}
                wholeTextScript={editingCellWholeTextScript}
                selection={editingSelection}
                style={{
                  left: editingCellRect.left,
                  top: editingCellRect.top,
                  width: editingCellRect.width,
                  height: editingCellRect.height,
                  ...editingCellTextStyle
                }}
                textareaRef={overlayTextareaRef}
                ghostText={suggestSurface === 'overlay' ? cellSuggest.ghostText : null}
                className="bs-figure-grid-script-preview bs-figure-grid-script-preview--cell"
                wrap={editingCellWrap}
              />
            )}
            <textarea
              ref={overlayTextareaRef}
              className={'bs-figure-grid-text-overlay bs-figure-grid-text-overlay--cell' + (editingCellTextStyle ? ' bs-figure-grid-textarea--script-preview' : '')}
              wrap={editingCellWrap}
              style={{
              left: editingCellRect.left,
              top: editingCellRect.top,
              width: editingCellRect.width,
              height: editingCellRect.height,
              ...editingCellTextStyle,
              ...(editingCellTextStyle ? { color: 'transparent', caretColor: hasScriptedRuns(editingScriptRanges, editingCellWholeTextScript) ? 'transparent' : editingCellTextStyle.color } : {})
            }}
            value={editingText}
            onChange={(e) => {
              const newValue = e.currentTarget.value
              // §10.7.3.1 — diffed against editingText's OLD (closure-captured, pre-update) value.
              setEditingScriptRanges(shiftRangesAcrossEdit(editingScriptRanges, editingText, newValue))
              setEditingStyleRanges(shiftRangesAcrossEdit(editingStyleRanges, editingText, newValue, { inheritInsertion: true }))
              setEditingText(newValue)
              setEditingSelection({ start: e.currentTarget.selectionStart, end: e.currentTarget.selectionEnd })
            }}
            onFocus={() => setSuggestSurface('overlay')}
            onSelect={(e) => setEditingSelection({ start: e.currentTarget.selectionStart, end: e.currentTarget.selectionEnd })}
            onKeyUp={(e) => setEditingSelection({ start: e.currentTarget.selectionStart, end: e.currentTarget.selectionEnd })}
            onClick={(e) => setEditingSelection({ start: e.currentTarget.selectionStart, end: e.currentTarget.selectionEnd })}
            onKeyDown={(e) => {
              if (suggestKeyAction(e, { hasGhost: cellSuggest.showing, highlightedRow: false }) === 'accept-whole') {
                // §8.3.10 rev 209 — Tab accepts the top suggestion WHEN one is showing; otherwise Tab commits and moves as before.
                e.preventDefault()
                e.stopPropagation()
                acceptCellSuggestion(cellSuggest.ranked[0])
                return
              }
              if (cellEscapeDismisses(e, cellSuggest.showing)) {
                // Esc first dismisses an open dropdown; a second Esc cancels the edit as before.
                e.preventDefault()
                e.stopPropagation()
                cellSuggest.dismiss()
                return
              }
              if (e.key === 'Enter' && e.shiftKey) {
                // Native textarea insertion is the hard newline. Do not commit or move.
                return
              } else if (e.key === 'Enter') {
                e.preventDefault()
                commitTextEditAndMoveDown()
              } else if (e.key === 'Escape') {
                e.preventDefault()
                cancelTextEdit()
                clearSelection()
                setSelectedShapeId(null)
              } else if (e.key === 'Tab') {
                e.preventDefault()
                commitTextEditAndMoveToNext()
              } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                e.preventDefault()
                const direction = e.key === 'ArrowLeft' ? 'left' : e.key === 'ArrowRight' ? 'right' : e.key === 'ArrowUp' ? 'up' : 'down'
                commitTextEditAndMoveDirection(direction)
              } else if (verticalScriptShortcut(e.nativeEvent) === 'subscript') {
                // §10.7.3.1's shortcut, reachable while actively editing (unlike the global
                // window-level keydown handler below, which bails out via isEditableTarget the
                // instant a textarea has focus) — same three-case dispatch as the toolbar buttons.
                e.preventDefault()
                e.stopPropagation()
                e.nativeEvent.stopImmediatePropagation()
                toggleSubscript()
              } else if (verticalScriptShortcut(e.nativeEvent) === 'superscript') {
                e.preventDefault()
                e.stopPropagation()
                e.nativeEvent.stopImmediatePropagation()
                toggleSuperscript()
              } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && ['b', 'i', 'u'].includes(e.key.toLowerCase())) {
                // §10.7.11 — Ctrl/Cmd+B / I / U while editing: the same three-case dispatch as the toolbar buttons.
                e.preventDefault()
                e.stopPropagation()
                const key = e.key.toLowerCase()
                if (key === 'b') toggleBold()
                else if (key === 'i') toggleItalic()
                else toggleUnderline()
              }
            }}
            onBlur={commitTextEdit}
            />
          </>
        )}
        {/* §10.6.1 (row 46) — Text Box's own inline editing overlay, same shared discipline as the
            cell overlay immediately above (positioned/scaled textarea, blur/Enter commits,
            Shift+Enter newline, Escape cancels) plus one addition neither cell ever needs: a CSS
            `rotate()` transform, since a panel shape (unlike a grid cell) can itself be rotated —
            around the element's own default center origin, matching drawPanelShape's own
            translate-to-center-then-rotate pivot exactly. */}
        {isEditingShapeText && editingShapeRect && (
          <>
            {editingShapeTextStyle && (
              <ScriptTextPreview
                text={editingShapeText}
                ranges={editingShapeScriptRanges}
                wholeTextScript={editingShapeWholeTextScript}
                selection={editingShapeSelection}
                style={{
                  left: editingShapeRect.left,
                  top: editingShapeRect.top,
                  width: editingShapeRect.width,
                  height: editingShapeRect.height,
                  transform: editingShapeRect.rotationDeg !== 0 ? `rotate(${editingShapeRect.rotationDeg}deg)` : undefined,
                  ...editingShapeTextStyle
                }}
                textareaRef={shapeOverlayTextareaRef}
                className="bs-figure-grid-script-preview bs-figure-grid-script-preview--shape"
                wrap={selectedShapeStyle?.wrapText === false ? 'off' : 'soft'}
              />
            )}
            <textarea
              ref={shapeOverlayTextareaRef}
              wrap={selectedShapeStyle?.wrapText === false ? 'off' : 'soft'}
              className={'bs-figure-grid-text-overlay bs-figure-grid-text-overlay--shape' + (editingShapeTextStyle ? ' bs-figure-grid-textarea--script-preview' : '')}
              style={{
              left: editingShapeRect.left,
              top: editingShapeRect.top,
              width: editingShapeRect.width,
              height: editingShapeRect.height,
              transform: editingShapeRect.rotationDeg !== 0 ? `rotate(${editingShapeRect.rotationDeg}deg)` : undefined,
              ...editingShapeTextStyle,
              ...(editingShapeTextStyle ? { color: 'transparent', caretColor: hasScriptedRuns(editingShapeScriptRanges, editingShapeWholeTextScript) ? 'transparent' : editingShapeTextStyle.color } : {})
            }}
            value={editingShapeText}
            onChange={(e) => {
              const newValue = e.currentTarget.value
              setEditingShapeScriptRanges(shiftRangesAcrossEdit(editingShapeScriptRanges, editingShapeText, newValue))
              setEditingShapeText(newValue)
              setEditingShapeSelection({ start: e.currentTarget.selectionStart, end: e.currentTarget.selectionEnd })
            }}
            onSelect={(e) => setEditingShapeSelection({ start: e.currentTarget.selectionStart, end: e.currentTarget.selectionEnd })}
            onKeyUp={(e) => setEditingShapeSelection({ start: e.currentTarget.selectionStart, end: e.currentTarget.selectionEnd })}
            onClick={(e) => setEditingShapeSelection({ start: e.currentTarget.selectionStart, end: e.currentTarget.selectionEnd })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                commitShapeTextEdit()
              } else if (e.key === 'Escape') {
                e.preventDefault()
                cancelShapeTextEdit()
                clearSelection()
                setSelectedShapeId(null)
              } else if (verticalScriptShortcut(e.nativeEvent) === 'subscript') {
                e.preventDefault()
                e.stopPropagation()
                e.nativeEvent.stopImmediatePropagation()
                toggleSubscript()
              } else if (verticalScriptShortcut(e.nativeEvent) === 'superscript') {
                e.preventDefault()
                e.stopPropagation()
                e.nativeEvent.stopImmediatePropagation()
                toggleSuperscript()
              }
            }}
            onBlur={commitShapeTextEdit}
            />
          </>
        )}
        </div>
        </div>
      </div>
      {spacingOverridePopup && (
        <div
          className="bs-figure-grid-spacing-popup"
          style={{ left: spacingOverridePopup.x, top: spacingOverridePopup.y }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setSpacingOverridePopup(null)
          }}
        >
          <span className="bs-figure-grid-spacing-popup-label">Row spacing override</span>
          <Stepper
            value={spacingOverridePopup.current ?? 0}
            displayValue={spacingOverridePopup.current === null ? '—' : undefined}
            emptyValue={0}
            min={0}
            max={100}
            step={2}
            decimals={0}
            suffix=" px"
            ariaLabel="Row spacing override"
            onChange={(v) => {
              // Prompt 267 (MO-1): every selected row (the right-clicked row alone when it is not in a whole-row selection), one undo step
              const rowIds = spacingOverridePopup.rowIds.length > 0 ? spacingOverridePopup.rowIds : [spacingOverridePopup.rowId]
              void runPanelMutation(() => window.api.figurePanels.updateRowSpacingOverrides(rowIds, v === 0 ? null : v))
              setSpacingOverridePopup((prev) => (prev ? { ...prev, current: v === 0 ? null : v } : null))
            }}
          />
          <button type="button" className="bs-btn bs-btn--sm bs-figure-grid-spacing-popup-done" onClick={() => setSpacingOverridePopup(null)}>
            Done
          </button>
        </div>
      )}
      {borderLengthPopup &&
        (() => {
          const cell = cellsById.get(borderLengthPopup.cellId)
          if (!cell) return null
          const borders = parseCellStyle(cell.style_json).borders
          const visibleEdges = (['top', 'left', 'bottom', 'right'] as const).filter((edge) => borders[edge].lengthPct > 0)
          if (visibleEdges.length === 0) return null
          return (
            <div
              className="bs-figure-grid-borderlength-popup"
              style={{ left: borderLengthPopup.x, top: borderLengthPopup.y }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setBorderLengthPopup(null)
              }}
            >
              <span className="bs-figure-grid-spacing-popup-label">Border length</span>
              {visibleEdges.map((edge) => (
                <div key={edge} className="bs-figure-grid-cellsize-row">
                  <span className="bs-figure-grid-cellsize-label">{BORDER_EDGE_LABELS[edge]}</span>
                  <Stepper
                    value={borders[edge].lengthPct}
                    min={0}
                    max={100}
                    step={5}
                    decimals={0}
                    suffix="%"
                    ariaLabel={`${BORDER_EDGE_LABELS[edge]} border length`}
                    onChange={(v) => {
                      const mergedBorders = { ...borders, [edge]: { ...borders[edge], lengthPct: v } }
                      applyBorderPatches([{ cellId: cell.id, patchJson: JSON.stringify({ borders: mergedBorders }) }])
                    }}
                  />
                </div>
              ))}
              <button type="button" className="bs-btn bs-btn--sm bs-figure-grid-spacing-popup-done" onClick={() => setBorderLengthPopup(null)}>
                Done
              </button>
            </div>
          )
        })()}
      {mergeBlocked && (
        <MergeBlockedModal
          action={mergeBlocked.action}
          blockers={mergeBlocked.blockers}
          onCancel={() => setMergeBlocked(null)}
          onSplit={() => {
            const { retry, action } = mergeBlocked
            setMergeBlocked(null)
            void runPanelMutation(retry).then((result) => offerMergeSplit(result, action, retry))
          }}
        />
      )}
      {pasteImageState && (
        <PasteImageConfirmModal
          previewDataUrl={pasteImageState.previewDataUrl}
          onCancel={() => setPasteImageState(null)}
          onPaste={() => {
            const { cell, buffer } = pasteImageState
            setPasteImageState(null)
            commitExternalImageIntoCellHandler(cell, { kind: 'buffer', buffer })
          }}
        />
      )}
      {cropDrawReplace && (
        <ReplaceBoundAnnotationConfirmModal
          message={`This will replace the content of ${cropDrawReplace.count} ${cropDrawReplace.count === 1 ? 'cell' : 'cells'}.`}
          onCancel={() => setCropDrawReplace(null)}
          onReplace={() => {
            const pending = cropDrawReplace
            setCropDrawReplace(null)
            applyCropDraw(pending.box, pending.annotationId)
          }}
        />
      )}
      {cellShapeReplace && (
        <ReplaceBoundAnnotationConfirmModal
          message={`This will replace the content of ${cellShapeReplace.count} ${cellShapeReplace.count === 1 ? 'cell' : 'cells'}.`}
          onCancel={() => setCellShapeReplace(null)}
          onReplace={() => {
            const pending = cellShapeReplace
            setCellShapeReplace(null)
            applyCellShapeRange(pending.box, pending.shapeType, pending.color)
          }}
        />
      )}
      {boundAnnotationReplacement && (
        <ReplaceBoundAnnotationConfirmModal
          labelKind={boundAnnotationReplacement.labelKind}
          onCancel={() => setBoundAnnotationReplacement(null)}
          onReplace={() => {
            const { cell, annotationId, sideRelativeToImage, markSide } = boundAnnotationReplacement
            setBoundAnnotationReplacement(null)
            insertBoundAnnotationCell(cell, annotationId, sideRelativeToImage, markSide, true)
          }}
        />
      )}
    </div>
  )
}

export default FigureGridCanvas
