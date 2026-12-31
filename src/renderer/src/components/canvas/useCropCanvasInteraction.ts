import { useCallback, useEffect, useRef, useState } from 'react'
import { isOrientationConfirmOpen } from '../../state/orientationConfirm'
import { screenToSource } from '../../../../shared/coordinates'
import { sizeMismatchReason } from '../../../../shared/imageSetSizes'
import {
  MIN_CROP_SIZE,
  cursorForHandle,
  defaultHalfWidthFor,
  distance,
  perpendicularHalfWidth,
  pointInPolygon,
  polygonCornersFor,
  resizeLineShapeByHandle,
  resizeRectangleByCorner,
  resizeRectangleByEdge,
  resizeRectangleByEdgeWithRotation,
  rotate,
  translateGeometry,
  type LineShapeHandle,
  type RectCornerHandle,
  type RectEWHandle,
  type RectNSHandle
} from '../../../../shared/cropGeometry'
import { layerToEngageOnClick, pickRegionHit } from '../../../../shared/quantLayers'
import { getHandlesFor, hitTestHandle, lockIconAnchorLocal, rotationDegFor, type CropHandleId, type DrawingPreview } from './cropRender'
import { hitTestMwMark } from './mwMarkRender'
import { computeMwMarkLayout, type MwMarkCropCandidate } from '../../../../shared/mwMarkGeometry'
import { showContextMenu, type ContextMenuEntry } from '../../state/contextMenu'
import { isNudgeKey, laneCopyPlan, moveRegionsAsGroup, nudgeDelta, nudgeMergeKey, planDuplicates, selectAllRegionIds, type MovableRegion } from '../../../../shared/quantRegionMove'
import { showToast } from '../../state/toast'
import { flySavedCrop } from '../../state/cropFly'
import { isLadderExitKey, quantEscapeAction } from '../../../../shared/toolbarPicker'
import { NOT_USED_IN_ANY_FIGURE, goToFigure } from '../../state/navigateToFigure'
import { GO_TO_SOURCE_LABEL, revealSourceInNavigator } from '../../state/navigateToImage'
import { formatChannelLabel } from '../channels/channelLabel'
import type { UseAnnotationsResult } from './useAnnotations'
import type { UseMwMarksResult } from './useMwMarks'
import type { UseQuantificationRegionsResult } from './useQuantificationRegions'
import type {
  AnnotationGeometry,
  AnnotationTool,
  AnnotationWithTags,
  Point,
  RectangleGeometry,
  RectilinearCropGeometry
} from '../../../../shared/annotationTypes'
import type { ImageRow } from '../../../../shared/imageTypes'
import type { QuantRegionRow } from '../../../../shared/quantificationTypes'
import { isViewOnlyNow } from '../../state/viewOnly'
import { DUPLICATE_IMAGE_LABEL, requestDuplicateImages } from '../../state/duplicateImages'

// §8.9.15 - the regions of `ids`, as the pure group-move helpers want them (parsed geometry, Entry number for the duplicate order).
function movableRegions(regions: ReadonlyArray<{ id: string; tool: AnnotationTool; geometry_json: string; entry_number: number | null }>, ids: readonly string[]): MovableRegion[] {
  const wanted = new Set(ids)
  return regions.filter((r) => wanted.has(r.id)).map((r) => ({ id: r.id, tool: r.tool, geometry: JSON.parse(r.geometry_json) as AnnotationGeometry, entryNumber: r.entry_number }))
}

const LOCK_ICON_SCREEN_HIT = 20 // px, screen space — §8.3.5's exact 20x20 hit region
const CORNER_HANDLES: readonly RectCornerHandle[] = ['NW', 'NE', 'SE', 'SW']
// §8.4's marquee — "same DRAG_THRESHOLD (3px) before it counts as a real drag." Source-image px,
// matching this file's own established convention for every other drag-distance check here
// (MIN_CROP_SIZE, below) — not screen px like MwValueBubble's own separate 3px threshold, which
// operates in a DOM-drag context with no source/world coordinate available at all.
const MARQUEE_DRAG_THRESHOLD = 3

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable
}

function geometryOf(a: AnnotationWithTags): AnnotationGeometry {
  return JSON.parse(a.geometry_json) as AnnotationGeometry
}

// §8.9.5: a quantification region shares the identical {tool, geometry_json} shape crop
// annotations use, just in a wholly separate table — this reads it the same way.
function quantGeometryOf(r: QuantRegionRow): AnnotationGeometry {
  return JSON.parse(r.geometry_json) as AnnotationGeometry
}

// Crop gestures may begin in the canvas gutter, but their stored geometry must remain in the
// image's source-pixel rectangle. Marquee coordinates deliberately stay unconstrained so a
// selection can begin outside the image and sweep across it.
function clampDrawingPointToImage(point: Point, imageWidth: number, imageHeight: number): Point {
  return {
    x: Math.max(0, Math.min(imageWidth, point.x)),
    y: Math.max(0, Math.min(imageHeight, point.y))
  }
}

// §8.3.0 rev 3: Line Crop's single drag and 2-Line Rect's first drag share the exact same
// "thick line with feet" gesture and 5px degenerate guard — modeled as one drawing mode,
// distinguished only by `tool`, which decides what happens on release (§8.3.0).
//
// §8.3.0 rev 5: 2-Line Rect's second dimension is no longer a held-down drag — AWAITING_SECOND_
// DIMENSION tracks plain mouse movement continuously (button held or not) from the moment the
// first drag's mouseup succeeds, and commits on ANY mouseup (a bare click or a click-drag-
// release, handled identically) once the live thickness clears the 5px guard. A too-thin mouseup
// is a no-op that STAYS in this state — not a discard — so `hasMoved` tracks only whether the
// blink-caret visual should still be showing, not whether the gesture is "in progress."
type DragMode =
  | { kind: 'none' }
  | { kind: 'drawingRect'; start: Point; current: Point }
  | { kind: 'drawingLine'; tool: 'lineCrop' | 'twoLineRect'; start: Point; current: Point }
  | { kind: 'awaitingSecondDimension'; leftPoint: Point; rightPoint: Point; current: Point; hasMoved: boolean }
  // §8.3.2 — shiftHeld is read LIVE, every mousemove (not captured once like the marquee's own
  // `additive` below) — Shift can be pressed/released mid-drag to engage/disengage the fixed-
  // aspect-ratio constraint dynamically, matching standard design-tool convention. The RATIO
  // itself is derived fresh from startGeometry (fixed for the whole gesture) wherever it's
  // actually used, not stored here separately — startGeometry not changing during the drag
  // already gives the "captured once, at drag start" behaviour spec asks for.
  // §8.9: `entity` distinguishes which store `id` belongs to — a crop annotation or a
  // quantification region (§8.9.5, a wholly separate table/entity) — since both share the same
  // {tool, geometry} shape and the same generic geometry math (translateGeometry,
  // computeHandleResult, etc.) is reused verbatim for both; only the commit target differs.
  | { kind: 'handle'; entity: 'crop' | 'quant'; id: string; handle: CropHandleId; startGeometry: AnnotationGeometry; current: Point; shiftHeld: boolean }
  // §8.9.15: `groupIds` (quantification regions only) = the whole multi-selection being dragged / Alt-dragged together; `id` is the one grabbed.
  | { kind: 'body'; entity: 'crop' | 'quant'; id: string; startWorld: Point; startGeometry: AnnotationGeometry; current: Point; groupIds?: string[] }
  | { kind: 'duplicate'; entity: 'crop' | 'quant'; id: string; startWorld: Point; sourceGeometry: AnnotationGeometry; current: Point; groupIds?: string[] }
  // Dragging an MW mark's dot (or its edge-connector line, the same grab handle) to reposition it.
  | { kind: 'markReposition'; id: string; startWorld: Point; current: Point }
  // §8.4's marquee multi-select — click-drag on empty canvas background (no tool active) with
  // nothing else hit. `additive` is captured once, at mousedown (Shift's own state at drag
  // start), not re-read live on every frame.
  | { kind: 'markMarquee'; start: Point; current: Point; additive: boolean }


export interface LiveOverride {
  geometry?: AnnotationGeometry
}

export interface CropCanvasInteractionResult {
  cursor: string
  hoverTitle: string | null
  liveOverrides: Map<string, LiveOverride>
  // §8.9: mirrors liveOverrides above but keyed by quantification-region id — a separate id-space
  // (§8.9.5), so ImageCanvas resolves each region's live-dragged geometry against this map, not
  // the crop one.
  quantLiveOverrides: Map<string, LiveOverride>
  drawingPreview: DrawingPreview | null
  duplicateGhost: { tool: AnnotationTool; geometry: AnnotationGeometry } | null
  // §8.9.15: every ghost of a (multi-region) Alt-drag duplicate; the single `duplicateGhost` above is the crop one.
  quantDuplicateGhosts: Array<{ tool: AnnotationTool; geometry: AnnotationGeometry }>
  // New: faint gridlines shown only while a shape is actively being drawn/resized/moved — the
  // exact shape currently being manipulated, or null when nothing is (the "finalised" state).
  gridPreview: { tool: AnnotationTool; geometry: AnnotationGeometry } | null
  channelSelectionPrompt: Point | null
  // The mark currently mid-reposition-drag's live (uncommitted) position, keyed by mark id — same
  // live-preview-then-commit convention as `liveOverrides` above.
  markLiveOverrides: Map<string, Point>
  // §8.4's marquee — the live dashed selection rectangle, in world/source coordinates (converted
  // to screen space by whichever component draws it, same convention as every other world-space
  // preview here). null whenever no marquee drag is in progress.
  markMarqueePreview: { x: number; y: number; width: number; height: number } | null
  deleteRequest: { annotationIds: string[]; markIds: string[]; refCount: number } | null
  dismissDeleteRequest: () => void
  confirmPendingDelete: () => void
  // §8.5 — "Apply to channel(s)" picker request, retained for MW-mark context-menu items;
  // consumed by whichever component renders ApplyToChannelsModal.
  onPointerDown: (e: React.PointerEvent<HTMLElement>) => void
  onPointerMove: (e: React.PointerEvent<HTMLElement>) => void
  onPointerUp: (e: React.PointerEvent<HTMLElement>) => void
  onContextMenu: (e: React.MouseEvent<HTMLElement>) => void
}

export interface MwLadderCanvasInteraction {
  onPlaceMark: (position: Point) => Promise<void>
  moveActiveValue: (delta: -1 | 1) => void
}

const NS_HANDLES: readonly RectNSHandle[] = ['N', 'S']

// §8.3.0/§8.3.2 rev 7: NW/NE/SE/SW and N/S go through rectangle's unchanged corner/N-S-edge
// algorithms (via the §5.2 adapter for lineCrop/twoLineRect). E/W now differs per tool: Rectangle
// gets its own rotation-aware resizeRectangleByEdgeWithRotation (new — previously identical to
// N/S, width-only, no rotation); lineCrop/twoLineRect's E/W (their endpoint handles) use a
// separate, simpler direct-point-drag rule — confirmed to already match spec exactly in the
// pre-existing code, so that specific rule is UNCHANGED here, just re-keyed to the unified 'E'/'W'
// ids. lineCrop/twoLineRect's N/S still go through the adapter to plain resizeRectangleByEdge,
// not the rotation-aware one — only Rectangle's own E/W gets the new function.
// §8.3.2 — Shift+corner fixed-aspect-ratio resize, new: `shiftHeld` only ever affects a CORNER
// handle (N/S/E/W already only ever change one dimension each — Shift has no additional effect
// there, per spec's own note). Passed through to resizeRectangleByCorner as `lockedAspectRatio`
// (derived from `startGeometry`'s own width/height — fixed for the whole gesture, satisfying
// "captured once, at drag start") only when Shift is actually held; omitted (free resize)
// otherwise, so this is a strict superset of the prior behaviour, not a parallel path.
// [judgment call, not asked about] §8.3.2 frames this as "the Rectangle tool," and this prompt's
// own verification steps only draw a rectangle — but resizeRectangleByCorner is the SAME shared
// function lineCrop/twoLineRect's own corner handles already go through via the §5.2 adapter
// below (per this function's own header comment on why E/W differs but corners don't). Adding the
// constraint at that one shared call site — rather than a second, Rectangle-only branch — matches
// this codebase's own "reused, not re-derived" discipline throughout §8.3.2, and naturally extends
// Shift+corner to lineCrop/twoLineRect's corner handles too as a harmless, arguably desirable
// side effect, rather than special-casing it away.
function computeHandleResult(tool: AnnotationTool, handle: CropHandleId, startGeometry: AnnotationGeometry, world: Point, shiftHeld: boolean): { geometry?: AnnotationGeometry } {
  if (tool === 'rectangle') {
    const rect = startGeometry as RectangleGeometry
    if ((CORNER_HANDLES as readonly string[]).includes(handle)) {
      const lockedAspectRatio = shiftHeld ? rect.width / rect.height : undefined
      return { geometry: resizeRectangleByCorner(rect, handle as RectCornerHandle, world, lockedAspectRatio) }
    }
    if ((NS_HANDLES as readonly string[]).includes(handle)) {
      return { geometry: resizeRectangleByEdge(rect, handle as RectNSHandle, world) }
    }
    return { geometry: resizeRectangleByEdgeWithRotation(rect, handle as RectEWHandle, world) }
  }

  return resizeLineShapeByHandle(startGeometry as RectilinearCropGeometry, handle as LineShapeHandle, world, shiftHeld)
}

// §8.3-§8.3.8's full mouse/keyboard interaction state machine for the crop-tool canvas overlay.
export function useCropCanvasInteraction(
  anno: UseAnnotationsResult,
  mw: UseMwMarksResult,
  // §8.9: quantification regions' own data/selection layer (useQuantificationRegions.ts,
  // Task 1) — this hook drives its draw/selection/duplicate/paste interactions the same way it
  // already drives anno's and mw's.
  quant: UseQuantificationRegionsResult,
  renderScale: number,
  overlayRef: React.RefObject<HTMLCanvasElement>,
  imageWidth: number,
  imageHeight: number,
  // §8.5 — needed for "Apply to channel(s)": the currently-open image's own id (excluded from
  // the picker) and image_set_id (which set to fetch OTHER channels from; the menu item is simply
  // absent when this image isn't part of a set at all).
  targetImage: ImageRow | null,
  mwLadder: MwLadderCanvasInteraction
): CropCanvasInteractionResult {
  const [dragMode, setDragMode] = useState<DragMode>({ kind: 'none' })
  const [cursor, setCursor] = useState('default')
  // Prompt 178 (LK-1): the tooltip over a crop a locked figure uses
  const [hoverTitle, setHoverTitle] = useState<string | null>(null)
  const [channelSelectionPrompt, setChannelSelectionPrompt] = useState<Point | null>(null)
  const [deleteRequest, setDeleteRequest] = useState<{ annotationIds: string[]; markIds: string[]; refCount: number } | null>(null)
  // AS-3 (Prompt 338): a drawn crop is saved, then its picture lifts off the image and lands in the Crop section (nothing waits for it)
  const saveCrop = useCallback((tool: AnnotationTool, geometry: AnnotationGeometry): void => {
    void anno.createAnnotation(tool, geometry).then((id) => {
      if (id) flySavedCrop(id, tool, geometry, overlayRef.current?.parentElement?.querySelector<HTMLCanvasElement>('.bs-image-canvas') ?? null, imageWidth)
    })
  }, [anno, imageWidth, overlayRef])
  // Prompt 195 (KB-3): one Alt+2 copy is in flight; a press meanwhile would copy the same source to the same place
  const laneCopyBusy = useRef(false)

  // §8.5 — "Apply to channel(s)": which mark ids the picker's own Apply
  // confirmation should act on once the user picks target channels. `kind` distinguishes which of
  // the two apply functions to call (annotations only ever have one source id; the mark side
  // already accepts an array so Part 3's marquee multi-select can reuse this same request shape
  // unchanged).
  // Switching away from the twoLineRect tool abandons a pending AWAITING_SECOND_DIMENSION —
  // otherwise switching back to it later would silently resurface a stale first line (§8.3.0).
  // §8.9: the identical pending state can now also mean "drawing a two-line-rect QUANTIFICATION
  // region" (activeTool === 'quantify' && quant.drawShapeTool === 'twoLineRect') — watch both
  // dimensions so switching quant.drawShapeTool away mid-gesture abandons it the same way.
  useEffect(() => {
    const isCropTwoLineRect = anno.activeTool === 'twoLineRect'
    const isQuantTwoLineRect = anno.activeTool === 'quantify' && quant.drawShapeTool === 'twoLineRect'
    if (!isCropTwoLineRect && !isQuantTwoLineRect) {
      setDragMode((prev) => (prev.kind === 'awaitingSecondDimension' ? { kind: 'none' } : prev))
    }
  }, [anno.activeTool, quant.drawShapeTool])

  useEffect(() => {
    if (!channelSelectionPrompt) return
    const timeout = window.setTimeout(() => setChannelSelectionPrompt(null), 1800)
    return () => window.clearTimeout(timeout)
  }, [channelSelectionPrompt])

  // §8.9.6/§8.9.8 rev 168 (contract 4+, R2-CANVAS Task 1/3): publish the region's live,
  // uncommitted geometry into the shared hook for the whole duration of a body-drag or
  // handle-resize, so R2-PANELS can drive live plots off it. Keyed on `dragMode` itself (a fresh
  // object every pointermove during a gesture, per onPointerMove's own setDragMode calls) rather
  // than on the derived geometry, so this fires on every mousemove of the gesture, not just at
  // start/end — satisfying Task 3's "the whole gesture," not only Task 1's baseline. Clears
  // (`null`) for every other dragMode kind, including 'none' — a no-op once already null, since
  // React bails out of an identical-by-Object.is state update without re-rendering.
  useEffect(() => {
    if (dragMode.kind === 'body' && dragMode.entity === 'quant') {
      const source = quant.regions.find((r) => r.id === dragMode.id)
      if (source) {
        const geometry = translateGeometry(source.tool, dragMode.startGeometry, { x: dragMode.current.x - dragMode.startWorld.x, y: dragMode.current.y - dragMode.startWorld.y })
        quant.setDraftGeometry({ regionId: dragMode.id, tool: source.tool, geometry })
        return
      }
    }
    if (dragMode.kind === 'handle' && dragMode.entity === 'quant') {
      const source = quant.regions.find((r) => r.id === dragMode.id)
      if (source) {
        const result = computeHandleResult(source.tool, dragMode.handle, dragMode.startGeometry, dragMode.current, dragMode.shiftHeld)
        if (result.geometry) {
          quant.setDraftGeometry({ regionId: dragMode.id, tool: source.tool, geometry: result.geometry })
          return
        }
      }
    }
    quant.setDraftGeometry(null)
    // Deliberately depends on quant.regions/setDraftGeometry only, not the whole `quant` object —
    // useQuantificationRegions returns a fresh object literal every render, so depending on it
    // would re-run this effect (and call setDraftGeometry(null), usually a no-op bail-out) on
    // every unrelated render instead of only when dragMode/regions actually change.
  }, [dragMode, quant.regions, quant.setDraftGeometry]) // eslint-disable-line react-hooks/exhaustive-deps

  // §8.3.0's blink-caret visual: full/30% opacity, 500ms per phase, only while AWAITING_SECOND_
  // DIMENSION has received no mousemove yet since it was entered. A boundary-aligned setTimeout
  // (not requestAnimationFrame) since the value only actually changes twice a second.
  const [blinkOpacity, setBlinkOpacity] = useState(1)
  const blinkActive = dragMode.kind === 'awaitingSecondDimension' && !dragMode.hasMoved
  useEffect(() => {
    if (!blinkActive) {
      setBlinkOpacity(1)
      return
    }
    let timer: ReturnType<typeof setTimeout>
    const tick = (): void => {
      setBlinkOpacity((prev) => (prev === 1 ? 0.3 : 1))
      timer = setTimeout(tick, 500)
    }
    timer = setTimeout(tick, 500)
    return () => clearTimeout(timer)
  }, [blinkActive])

  const toSource = useCallback(
    (clientX: number, clientY: number): Point => {
      const el = overlayRef.current
      if (!el) return { x: 0, y: 0 }
      const rect = el.getBoundingClientRect()
      return screenToSource(clientX, clientY, rect.left, rect.top, renderScale)
    },
    [renderScale, overlayRef]
  )

  const annotationsByRecency = useCallback((): AnnotationWithTags[] => {
    return [...anno.annotations].sort((a, b) => b.last_edited_at.localeCompare(a.last_edited_at))
  }, [anno.annotations])

  const hitTestBody = useCallback(
    (world: Point): AnnotationWithTags | null => {
      for (const a of annotationsByRecency()) {
        const corners = polygonCornersFor(a.tool, geometryOf(a))
        if (pointInPolygon(world, corners)) return a
      }
      return null
    },
    [annotationsByRecency]
  )

  // §8.9.6 mirrors hitTestBody above, most-recently-edited region wins on overlap.
  const hitTestQuantBody = useCallback(
    (world: Point): QuantRegionRow | null => {
      // §8.9.13: in the combined view the other layers' regions are hit-testable too; the engaged layer's win an overlap
      // (they are drawn on top), then the most recently edited. Single-layer view: otherLayerRegions is empty, so this is
      // exactly the old rule.
      const hits = [...quant.regions, ...quant.otherLayerRegions].filter((r) => pointInPolygon(world, polygonCornersFor(r.tool, quantGeometryOf(r))))
      return pickRegionHit(
        hits.map((r) => ({ id: r.id, imageId: r.image_id, lastEditedAt: r.last_edited_at, row: r })),
        quant.engagedImageId
      )?.row ?? null
    },
    [quant.regions, quant.otherLayerRegions, quant.engagedImageId]
  )

  // Committed-geometry mark layout, used only for hit-testing (a fresh pointerDown/mousemove/
  // context-menu can't land mid an existing drag anyway, since pointer capture owns the gesture
  // until release) — the render-time layout (using live-dragged crop geometry) is computed
  // separately by ImageCanvas.
  const mwLayout = useCallback(() => {
    const crops: MwMarkCropCandidate[] = anno.annotations.map((a) => ({ id: a.id, tool: a.tool, geometry: geometryOf(a) }))
    const markInputs = mw.marks.map((m) => ({ id: m.id, position: { x: m.position_x, y: m.position_y } }))
    const labelOffsets = new Map(mw.marks.map((m) => [m.id, { x: m.label_offset_x, y: m.label_offset_y }]))
    const attachments = new Map(mw.marks.map((m) => [m.id, m.attached_annotation_ids]))
    return computeMwMarkLayout(markInputs, crops, renderScale, labelOffsets, attachments)
  }, [anno.annotations, mw.marks, renderScale])

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (e.button !== 0) return
      const world = toSource(e.clientX, e.clientY)

      // Already mid-AWAITING_SECOND_DIMENSION: this mousedown is the start of either a bare
      // click or a click-and-drag for the pending 2-Line Rect's second dimension — both commit
      // identically on the matching pointerUp (§8.3.0), never re-interpreted as a hit-test/new
      // draw. Capturing the pointer here only matters for the drag variant's robustness; the
      // live thickness is already being tracked continuously by onPointerMove regardless.
      if (dragMode.kind === 'awaitingSecondDimension') {
        e.currentTarget.setPointerCapture(e.pointerId)
        return
      }

      // Mark hit-test takes priority over every crop hit-test below — marks are small, point-like
      // targets that must stay reliably clickable even sitting near a crop's edge. Dot and its
      // edge-connector line are draggable (repositions the mark); the bubble-connector line is
      // select-only (the bubble's own position is fully automatic, never user-dragged).
      const markHit = hitTestMwMark(mwLayout(), world, renderScale)
      if (markHit) {
        mw.select(markHit.id)
        anno.select(null)
        if ((markHit.part === 'dot' || markHit.part === 'edgeLine') && !isViewOnlyNow()) {
          e.currentTarget.setPointerCapture(e.pointerId)
          setDragMode({ kind: 'markReposition', id: markHit.id, startWorld: world, current: world })
        }
        return
      }

      const isInsideImage = world.x >= 0 && world.y >= 0 && world.x <= imageWidth && world.y <= imageHeight
      if ((anno.activeTool === 'mwMark' || anno.activeTool === 'mwLadder') && !isInsideImage) return

      // §8.4: with the MW tool active, every click that doesn't hit an existing mark creates a
      // new one — including clicks that land inside an existing crop's body. This bypasses crop
      // lock-icon/handle/body hit-testing entirely (unlike the three crop tools, which still let
      // an existing crop be selected/moved per §8.3.3 — that principle doesn't extend to the
      // MW tool, since marks are placed ON TOP OF a crop's ladder lane in normal use; if crop-body
      // hit-testing ran first here, almost every real mark placement — being inside a crop by
      // construction — would select the crop underneath instead of ever creating a mark.
      if (anno.activeTool === 'mwMark' && isInsideImage) {
        void mw.createMark(world, [...anno.selectedIds])
        return
      }
      if (anno.activeTool === 'mwLadder' && isInsideImage) {
        void mwLadder.onPlaceMark(world)
        return
      }

      // §8.9.6: while Quantify mode is active, canvas interaction is entirely about
      // quantification regions — mirrors the MW-tool's own bypass above (crop lock-icon/handle/
      // body hit-testing never runs here), since ordinary crops are muted/non-interactive for the
      // duration of this mode (§8.9.6's "crops mute", rendered read-only by ImageCanvas/Q-PANELS).
      if (anno.activeTool === 'quantify') {
        // 1. selected region's own handle hit (8 handles, same shared geometry math as crops) —
        // only meaningful when exactly one region is selected, mirroring crops' own
        // selectedAnnotation (useAnnotations.ts: selectedId is null unless selectedIds.size===1) —
        // a multi-selected set of regions has no interactive handles, same as crops today.
        const soleSelectedId = quant.selectedIds.size === 1 ? [...quant.selectedIds][0] : null
        const selectedRegion = quant.regions.find((r) => r.id === soleSelectedId)
        if (selectedRegion) {
          const handles = getHandlesFor(selectedRegion.tool, quantGeometryOf(selectedRegion))
          const handleId = hitTestHandle(handles, world, renderScale)
          if (handleId) {
            e.currentTarget.setPointerCapture(e.pointerId)
            setDragMode({
              kind: 'handle',
              entity: 'quant',
              id: selectedRegion.id,
              handle: handleId,
              startGeometry: quantGeometryOf(selectedRegion),
              current: world,
              shiftHeld: e.shiftKey
            })
            return
          }
        }

        // 2. any existing region's body, most-recently-edited first.
        const hitRegion = hitTestQuantBody(world)
        if (hitRegion && layerToEngageOnClick({ imageId: hitRegion.image_id }, quant.engagedImageId) !== null) {
          // §8.9.13: a click on ANOTHER layer's region selects it and makes its layer the engaged one (the pager follows);
          // no drag starts — the next gesture acts on the now-engaged layer.
          quant.engageRegion(hitRegion)
          return
        }
        if (hitRegion) {
          // §8.9.6 rev 168: Shift/Ctrl/Cmd+click toggles membership and never starts a drag —
          // matching crops' own e.shiftKey-only convention (useAnnotations.toggleSelection) but
          // widened to all three modifiers per spec's literal "Shift/Ctrl/Cmd+click" wording for
          // regions specifically (judgment call — flagged in the report).
          if (e.shiftKey || e.ctrlKey || e.metaKey) {
            quant.select(hitRegion.id, true)
            return
          }
          // §8.9.15: grabbing a region that is part of a multi-selection drags (or Alt-drags) the WHOLE selection; grabbing an unselected one
          // narrows the selection to it first, as before.
          const groupIds = quant.selectedIds.has(hitRegion.id) && quant.selectedIds.size > 1 ? [...quant.selectedIds] : undefined
          if (!groupIds) quant.select(hitRegion.id)
          e.currentTarget.setPointerCapture(e.pointerId)
          if (e.altKey) {
            // §8.9.9 — Alt/Option+drag duplicate; the actual "force Signal" rule is applied at
            // commit time in onPointerUp, not here.
            setDragMode({ kind: 'duplicate', entity: 'quant', id: hitRegion.id, startWorld: world, sourceGeometry: quantGeometryOf(hitRegion), current: world, groupIds })
          } else {
            setDragMode({ kind: 'body', entity: 'quant', id: hitRegion.id, startWorld: world, startGeometry: quantGeometryOf(hitRegion), current: world, groupIds })
          }
          return
        }

        // 3. empty canvas. §8.9.6 rev 169: with NO shape tool active (Task 2's click-to-deactivate),
        // an empty-canvas drag marquee-selects regions instead of drawing — reuses §8.4's EXISTING
        // markMarquee mechanism verbatim (same DragMode kind, same deferred-to-pointerUp
        // resolution), not a new mechanism; see onPointerUp below for the quant-specific match.
        if (quant.drawShapeTool === null) {
          e.currentTarget.setPointerCapture(e.pointerId)
          setDragMode({ kind: 'markMarquee', start: world, current: world, additive: e.shiftKey })
          return
        }
        // Otherwise — §8.9.6's click-away-to-deselect, then start drawing with whichever shape
        // quant.drawShapeTool currently holds (the independent sub-toggle, not activeTool).
        quant.select(null)
        const start = clampDrawingPointToImage(world, imageWidth, imageHeight)
        e.currentTarget.setPointerCapture(e.pointerId)
        if (quant.drawShapeTool === 'rectangle') {
          setDragMode({ kind: 'drawingRect', start, current: start })
        } else {
          setDragMode({ kind: 'drawingLine', tool: quant.drawShapeTool, start, current: start })
        }
        return
      }

      const selected = anno.selectedAnnotation

      // 0. lock-icon hit-region (selected crop only) — always interactive regardless of lock state.
      // The icon is anchored to the crop's top-right corner and rotates with it (§8.3.5 rev 7),
      // so the hit-test must inverse-rotate the click into the icon's own local frame rather than
      // compare in plain screen space.
      if (selected && !e.shiftKey && !isViewOnlyNow()) {
        const { anchor, angleDeg } = lockIconAnchorLocal(selected.tool, geometryOf(selected), renderScale)
        const mouseScreen = { x: world.x * renderScale, y: world.y * renderScale }
        const local = rotate({ x: mouseScreen.x - anchor.x, y: mouseScreen.y - anchor.y }, (-angleDeg * Math.PI) / 180)
        const iconSize = 16 // the interactive icon's own size — the only lock icon a click can register on
        const iconCenterLocal = { x: iconSize / 2, y: -iconSize / 2 } // local frame: (0,0) is the icon's bottom-left
        if (
          Math.abs(local.x - iconCenterLocal.x) <= LOCK_ICON_SCREEN_HIT / 2 &&
          Math.abs(local.y - iconCenterLocal.y) <= LOCK_ICON_SCREEN_HIT / 2
        ) {
          void anno.toggleLock(selected.id)
          return
        }
      }

      // 1. selected crop unlocked + handle hit (8 handles, every tool, §8.3.0 rev 3)
      if (selected && !e.shiftKey && selected.is_locked === 0 && !isViewOnlyNow()) {
        const handles = getHandlesFor(selected.tool, geometryOf(selected))
        const handleId = hitTestHandle(handles, world, renderScale)
        if (handleId) {
          e.currentTarget.setPointerCapture(e.pointerId)
          setDragMode({ kind: 'handle', entity: 'crop', id: selected.id, handle: handleId, startGeometry: geometryOf(selected), current: world, shiftHeld: e.shiftKey })
          return
        }
      }

      // 2. any existing annotation body, most-recently-edited first
      const hit = hitTestBody(world)
      if (hit) {
        if (e.shiftKey) {
          anno.toggleSelection(hit.id)
          mw.select(null)
          return
        }
        anno.select(hit.id)
        mw.select(null) // §8.4: crop/mark selection stay mutually exclusive
        if (hit.is_locked === 0 && !isViewOnlyNow()) {
          e.currentTarget.setPointerCapture(e.pointerId)
          if (e.altKey) {
            setDragMode({ kind: 'duplicate', entity: 'crop', id: hit.id, startWorld: world, sourceGeometry: geometryOf(hit), current: world })
          } else {
            setDragMode({ kind: 'body', entity: 'crop', id: hit.id, startWorld: world, startGeometry: geometryOf(hit), current: world })
          }
        }
        return
      }

      // 3. empty canvas — start drawing with whichever crop tool is active, else deselect.
      // (The MW tool was already handled above, before crop hit-testing.)
      if ((anno.activeTool === 'rectangle' || anno.activeTool === 'lineCrop' || anno.activeTool === 'twoLineRect') && !anno.canCreateCrop) {
        setChannelSelectionPrompt(world)
        return
      }
      if (anno.activeTool === 'rectangle') {
        const start = clampDrawingPointToImage(world, imageWidth, imageHeight)
        e.currentTarget.setPointerCapture(e.pointerId)
        setDragMode({ kind: 'drawingRect', start, current: start })
      } else if (anno.activeTool === 'lineCrop' || anno.activeTool === 'twoLineRect') {
        const start = clampDrawingPointToImage(world, imageWidth, imageHeight)
        e.currentTarget.setPointerCapture(e.pointerId)
        setDragMode({ kind: 'drawingLine', tool: anno.activeTool, start, current: start })
      } else {
        // §8.4 — empty canvas, no tool active, nothing else hit: begin a potential marquee drag
        // rather than deselecting immediately. Resolved on mouseup: below MARQUEE_DRAG_THRESHOLD,
        // it's a plain click (deselect, same as before); at/above it, a live marquee rectangle.
        e.currentTarget.setPointerCapture(e.pointerId)
        setDragMode({ kind: 'markMarquee', start: world, current: world, additive: e.shiftKey })
      }
    },
    [anno, mw, quant, mwLadder, dragMode, hitTestBody, hitTestQuantBody, imageHeight, imageWidth, mwLayout, renderScale, toSource]
  )

  const onPointerMove = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      const world = toSource(e.clientX, e.clientY)
      const mode = dragMode

      if (mode.kind === 'none') {
        // Mark hover feedback takes priority, same as the pointerDown hit-test order.
        const markHit = hitTestMwMark(mwLayout(), world, renderScale)
        if (markHit) {
          setCursor(markHit.part === 'bubbleLine' ? 'pointer' : 'grab')
          return
        }
        // §8.4: with the MW tool active, crop lock-icon/handle/body hover states are irrelevant —
        // any click here places a mark instead, so the cursor must always read as "place a mark,"
        // matching onPointerDown's own MW-tool-bypasses-crop-hit-testing priority above.
        if (anno.activeTool === 'mwMark' || anno.activeTool === 'mwLadder') {
          setCursor('crosshair')
          return
        }
        // §8.9.6: mirrors the branch above — while Quantify mode is active, hover feedback is
        // entirely about regions (handles of the selected one, then body, then draw-crosshair).
        if (anno.activeTool === 'quantify') {
          const soleSelectedId = quant.selectedIds.size === 1 ? [...quant.selectedIds][0] : null
          const selectedRegion = quant.regions.find((r) => r.id === soleSelectedId)
          if (selectedRegion) {
            const geometry = quantGeometryOf(selectedRegion)
            const handles = getHandlesFor(selectedRegion.tool, geometry)
            const handleId = hitTestHandle(handles, world, renderScale)
            if (handleId) {
              setCursor(cursorForHandle(handleId, rotationDegFor(selectedRegion.tool, geometry)))
              return
            }
          }
          const hitRegion = hitTestQuantBody(world)
          // §8.9.6 rev 169: crosshair only implies "a click here draws" — with no shape tool
          // active (Task 2), empty canvas is marquee-ready instead, same 'default' fallback the
          // crop/mark branch below already uses for its own no-tool case.
          const otherLayer = hitRegion !== null && layerToEngageOnClick({ imageId: hitRegion.image_id }, quant.engagedImageId) !== null
          setCursor(otherLayer ? 'pointer' : hitRegion ? (e.altKey ? 'copy' : 'grab') : quant.drawShapeTool ? 'crosshair' : 'default')
          return
        }
        const selected = anno.selectedAnnotation
        if (selected && selected.is_locked === 0 && !isViewOnlyNow()) { // RP-21: no handles in a package, so no resize / rotate cursor either
          const geometry = geometryOf(selected)
          const handles = getHandlesFor(selected.tool, geometry)
          const handleId = hitTestHandle(handles, world, renderScale)
          if (handleId) {
            setCursor(cursorForHandle(handleId, rotationDegFor(selected.tool, geometry)))
            return
          }
        }
        const hit = hitTestBody(world)
        setHoverTitle(hit ? (anno.cropLocks[hit.id] ?? null) : null)
        if (hit) setCursor(hit.is_locked === 1 ? 'default' : e.altKey ? 'copy' : 'grab')
        else setCursor(anno.activeTool ? 'crosshair' : 'default')
        return
      }

      if (mode.kind === 'awaitingSecondDimension') {
        // §8.3.0: tracked on EVERY mousemove regardless of button state — the first one received
        // permanently stops the blink caret for the rest of this gesture.
        setDragMode({ ...mode, current: world, hasMoved: true })
        return
      }

      // §8.3.2 — shiftHeld read live off this same mousemove event, so the fixed-aspect-ratio
      // constraint can be engaged/disengaged mid-drag by pressing/releasing Shift.
      const current = mode.kind === 'drawingRect' || mode.kind === 'drawingLine'
        ? clampDrawingPointToImage(world, imageWidth, imageHeight)
        : world
      setDragMode((mode.kind === 'handle' ? { ...mode, current, shiftHeld: e.shiftKey } : { ...mode, current }) as DragMode)
      if (mode.kind === 'body') setCursor('grabbing')
      if (mode.kind === 'duplicate') setCursor('copy')
      if (mode.kind === 'markReposition') setCursor('grabbing')
    },
    [anno, quant, dragMode, hitTestBody, hitTestQuantBody, imageHeight, imageWidth, mwLayout, renderScale, toSource]
  )

  const onPointerUp = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      const mode = dragMode
      e.currentTarget.releasePointerCapture(e.pointerId)

      if (mode.kind === 'drawingRect') {
        const width = Math.abs(mode.current.x - mode.start.x)
        const height = Math.abs(mode.current.y - mode.start.y)
        if (Math.max(width, height) >= MIN_CROP_SIZE) {
          const geometry: RectangleGeometry = { x: Math.min(mode.start.x, mode.current.x), y: Math.min(mode.start.y, mode.current.y), width, height, rotationDeg: 0 }
          // §8.9.6: the exact same rectangle-drag gesture commits to whichever store is
          // currently active — only the commit target changes, per Task 2.
          if (anno.activeTool === 'quantify') void quant.createRegion('rectangle', geometry)
          else saveCrop('rectangle', geometry)
        }
        setDragMode({ kind: 'none' })
        return
      }

      if (mode.kind === 'drawingLine') {
        if (distance(mode.start, mode.current) >= MIN_CROP_SIZE) {
          if (mode.tool === 'lineCrop') {
            const halfWidth = defaultHalfWidthFor(imageWidth, imageHeight)
            const geometry: RectilinearCropGeometry = { leftPoint: mode.start, rightPoint: mode.current, halfWidth }
            if (anno.activeTool === 'quantify') void quant.createRegion('lineCrop', geometry)
            else saveCrop('lineCrop', geometry)
          } else {
            // 2-Line Rect's first drag never commits alone — enter AWAITING_SECOND_DIMENSION
            // (§8.3.0 rev 5). `current` starts equal to `rightPoint`, which evaluates to a
            // near-zero live thickness (the point lies exactly on the centreline) — the same
            // "persistent line" rendering continues seamlessly from here, not a separate visual.
            setDragMode({ kind: 'awaitingSecondDimension', leftPoint: mode.start, rightPoint: mode.current, current: mode.current, hasMoved: false })
            return
          }
        }
        setDragMode({ kind: 'none' })
        return
      }

      if (mode.kind === 'awaitingSecondDimension') {
        // §8.3.0 rev 5: a bare click and a click-drag-release commit identically — both just
        // land here as a plain pointerUp, since the live thickness has already been tracked
        // continuously by onPointerMove regardless of button state.
        const liveHalfWidth = perpendicularHalfWidth(mode.leftPoint, mode.rightPoint, mode.current)
        if (liveHalfWidth * 2 >= MIN_CROP_SIZE) {
          const geometry: RectilinearCropGeometry = { leftPoint: mode.leftPoint, rightPoint: mode.rightPoint, halfWidth: liveHalfWidth }
          // Safe to read the CURRENT anno.activeTool here (rather than tagging the pending state
          // itself): the cleanup effect above abandons this state the instant activeTool/
          // drawShapeTool changes away from whichever twoLineRect variant started it, so it can
          // only ever still be pending while that same mode is still active.
          if (anno.activeTool === 'quantify') void quant.createRegion('twoLineRect', geometry)
          else saveCrop('twoLineRect', geometry)
          setDragMode({ kind: 'none' })
        }
        // else: no-op — STAY in this state (not a discard), per the corrected §8.3.0 design
        // decision: a too-thin click most likely means the user is still positioning.
        return
      }

      if (mode.kind === 'body') {
        if (distance(mode.current, mode.startWorld) >= MIN_CROP_SIZE) {
          if (mode.entity === 'quant') {
            const delta = { x: mode.current.x - mode.startWorld.x, y: mode.current.y - mode.startWorld.y }
            if (mode.groupIds) {
              // §8.9.15: one drag moves ALL selected regions by the same, group-clamped delta - ONE undo step.
              const moved = moveRegionsAsGroup(movableRegions(quant.regions, mode.groupIds), delta, imageWidth, imageHeight)
              if (moved.moved.length > 0) void quant.moveMany(moved.moved)
            } else {
              const source = quant.regions.find((r) => r.id === mode.id)
              if (source) void quant.updateGeometry(mode.id, translateGeometry(source.tool, mode.startGeometry, delta))
            }
          } else {
            const source = anno.annotations.find((a) => a.id === mode.id)
            if (source) {
              const preview = translateGeometry(source.tool, mode.startGeometry, { x: mode.current.x - mode.startWorld.x, y: mode.current.y - mode.startWorld.y })
              void anno.updateGeometry(mode.id, preview)
            }
          }
        }
        setDragMode({ kind: 'none' })
        setCursor('grab')
        return
      }

      if (mode.kind === 'duplicate') {
        if (distance(mode.current, mode.startWorld) >= MIN_CROP_SIZE) {
          if (mode.entity === 'quant') {
            const delta = { x: mode.current.x - mode.startWorld.x, y: mode.current.y - mode.startWorld.y }
            if (mode.groupIds) {
              // §8.9.15: Alt-drag of a multi-selection: the originals stay, exact copies are created as Signal regions in the source Entry order,
              // numbered consecutively, in ONE undo step (createMany).
              const plan = planDuplicates(movableRegions(quant.regions, mode.groupIds), delta, imageWidth, imageHeight)
              if (plan.length > 0) void quant.createCopies(plan)
            } else {
              const source = quant.regions.find((r) => r.id === mode.id)
              if (source) {
                const preview = translateGeometry(source.tool, mode.sourceGeometry, delta)
                // §8.9.9: every duplicate is created as Signal regardless of the source's role.
                void quant.createRegion(source.tool, preview, 'signal')
              }
            }
          } else {
            const source = anno.annotations.find((a) => a.id === mode.id)
            if (source) {
              const preview = translateGeometry(source.tool, mode.sourceGeometry, { x: mode.current.x - mode.startWorld.x, y: mode.current.y - mode.startWorld.y })
              void anno.duplicateAt(mode.id, preview)
            }
          }
        }
        setDragMode({ kind: 'none' })
        return
      }

      if (mode.kind === 'handle') {
        if (mode.entity === 'quant') {
          const source = quant.regions.find((r) => r.id === mode.id)
          if (source) {
            const result = computeHandleResult(source.tool, mode.handle, mode.startGeometry, mode.current, mode.shiftHeld)
            if (result.geometry) void quant.updateGeometry(mode.id, result.geometry)
          }
        } else {
          const source = anno.annotations.find((a) => a.id === mode.id)
          if (source) {
            const result = computeHandleResult(source.tool, mode.handle, mode.startGeometry, mode.current, mode.shiftHeld)
            if (result.geometry) void anno.updateGeometry(mode.id, result.geometry)
          }
        }
        setDragMode({ kind: 'none' })
        return
      }

      if (mode.kind === 'markReposition') {
        // A plain click (no meaningful movement) was already handled as a select on pointerDown —
        // only commit a new position if the user actually dragged.
        if (distance(mode.current, mode.startWorld) >= MIN_CROP_SIZE) {
          void mw.updatePosition(mode.id, mode.current.x, mode.current.y)
        }
        setDragMode({ kind: 'none' })
        setCursor('grab')
        return
      }

      if (mode.kind === 'markMarquee') {
        setDragMode({ kind: 'none' })
        if (distance(mode.start, mode.current) < MARQUEE_DRAG_THRESHOLD) {
          // Below the drag threshold — a plain click, not a real marquee. Shift-held: leave the
          // existing selection untouched (a mis-click shouldn't wipe it); otherwise, the same
          // "click empty background to deselect" behaviour this branch always had.
          if (!mode.additive) {
            if (anno.activeTool === 'quantify') quant.select(null)
            else {
              anno.select(null)
              mw.select(null)
            }
          }
          return
        }
        const minX = Math.min(mode.start.x, mode.current.x)
        const maxX = Math.max(mode.start.x, mode.current.x)
        const minY = Math.min(mode.start.y, mode.current.y)
        const maxY = Math.max(mode.start.y, mode.current.y)
        // §8.9.6 rev 169 (R3-CANVAS Task 3): generalizes this SAME markMarquee resolution to
        // quantification regions rather than forking a parallel mechanism — matches §8.4's
        // existing containment rule exactly: a region counts as "in" the marquee only when EVERY
        // corner of its own polygon falls within the marquee rectangle (fully enclosed, not a
        // looser intersect test) — same `.every(...)` check `matchedAnnotationIds` below already
        // uses for crops.
        if (anno.activeTool === 'quantify') {
          const matchedRegionIds = quant.regions
            .filter((r) => polygonCornersFor(r.tool, quantGeometryOf(r)).every((corner) => corner.x >= minX && corner.x <= maxX && corner.y >= minY && corner.y <= maxY))
            .map((r) => r.id)
          const previousRegionIds = mode.additive ? [...quant.selectedIds] : []
          quant.selectMany([...new Set([...previousRegionIds, ...matchedRegionIds])])
          return
        }
        const previousAnnotationIds = mode.additive ? [...anno.selectedIds] : []
        const matchedIds = mw.marks.filter((m) => m.position_x >= minX && m.position_x <= maxX && m.position_y >= minY && m.position_y <= maxY).map((m) => m.id)
        const matchedAnnotationIds = anno.annotations
          .filter((annotation) => polygonCornersFor(annotation.tool, geometryOf(annotation)).every((corner) => corner.x >= minX && corner.x <= maxX && corner.y >= minY && corner.y <= maxY))
          .map((annotation) => annotation.id)
        anno.select(null) // §8.4: crop/mark selection stay mutually exclusive, same as every other mark-selecting path
        mw.selectMarquee(matchedIds, mode.additive)
        anno.selectMarquee([...previousAnnotationIds, ...matchedAnnotationIds], false)
        return
      }
    },
    [anno, mw, quant, dragMode, imageWidth, imageHeight, saveCrop]
  )

  const dismissDeleteRequest = useCallback(() => setDeleteRequest(null), [])
  const confirmPendingDelete = useCallback(() => {
    if (!deleteRequest) return
    void anno.deleteSelection(deleteRequest.annotationIds, deleteRequest.markIds)
    setDeleteRequest(null)
  }, [anno, deleteRequest])

  const onContextMenu = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      e.preventDefault()
      const world = toSource(e.clientX, e.clientY)

      // §8.9.6 rev 168: while Quantify mode is active, right-click is entirely about regions —
      // mirrors onPointerDown's own quantify-mode bypass (crops/marks are muted/non-interactive
      // for the duration of this mode), so this branches out before any mark/crop hit-testing.
      if (anno.activeTool === 'quantify') {
        const hitRegion = hitTestQuantBody(world)
        if (!hitRegion) {
          // Empty canvas: a copied region group can be pasted here (centred on the click, one undo step).
          if (quant.hasClipboard()) showContextMenu(e.clientX, e.clientY, [{ label: 'Paste regions', inPackage: true, onClick: () => void quant.pasteAtPoint(world, imageWidth, imageHeight) }])
          return
        }
        // §8.9.13: another layer's region is engaged first (selecting it); its own menu is then one right-click away.
        if (layerToEngageOnClick({ imageId: hitRegion.image_id }, quant.engagedImageId) !== null) {
          quant.engageRegion(hitRegion)
          return
        }
        // §8.9.6 rev 171 (R4-CANVAS Task 2) — right-clicking a region that's part of a >1
        // selection acts on the WHOLE selection (one deleteMany, one undo step, never a loop of
        // single deletes, §12.2); right-clicking a region OUTSIDE the current selection acts on
        // just that one and selects it first. Must match R4-PANELS's table exactly (its own
        // handleContextMenu uses the identical `selectedIds.has(id) && selectedIds.size > 1`
        // check) — mirrors the same rule MW marks' own onContextMenu below already uses.
        const operatingOnSelection = quant.selectedIds.has(hitRegion.id) && quant.selectedIds.size > 1
        if (operatingOnSelection) {
          const ids = [...quant.selectedIds]
          // Bulk menu is delete-only — no "Switch to Background" here, matching the table's own
          // bulk menu exactly (a bulk role-switch was never asked for by either surface).
          // Copy takes the whole selection (pasted back as ONE undo step, Entry numbers continuing - Ctrl/Cmd+C / V do the same).
          showContextMenu(e.clientX, e.clientY, [
            { label: `Copy ${ids.length} regions`, inPackage: true, onClick: () => quant.copySelected(ids) },
            { divider: true },
            { label: `Delete ${ids.length} regions`, inPackage: true, onClick: () => void quant.deleteMany(ids) }
          ])
          return
        }
        quant.select(hitRegion.id)
        const items: ContextMenuEntry[] = [{ label: 'Copy', inPackage: true, onClick: () => quant.copySelected([hitRegion.id]) }, { divider: true }]
        // §8.9.9's "switch to Background" action, still subject to §8.9.4's replace behaviour —
        // one direction only (Signal -> Background), matching the literal spec wording; a
        // Background region already IS the channel's one Background, so there is nothing
        // symmetric to offer it here.
        if (hitRegion.role === 'signal') {
          items.push({ label: 'Switch to Background', inPackage: true, onClick: () => void quant.setRole(hitRegion.id, 'background') })
          items.push({ divider: true })
        }
        // No confirmation modal — a quantification region carries no downstream references
        // (never appears in a figure panel, §8.9.5), same "carries no downstream references"
        // reasoning §8.4 already applies to MW marks.
        items.push({ label: 'Delete', inPackage: true, onClick: () => void quant.deleteRegion(hitRegion.id) })
        showContextMenu(e.clientX, e.clientY, items)
        return
      }

      // Mark hit-test first, same priority as the pointerDown/pointerMove handlers.
      const markHit = hitTestMwMark(mwLayout(), world, renderScale)
      if (markHit) {
        const markId = markHit.id
        // §8.4 — right-clicking a mark that's already part of a 2+-member marquee selection
        // operates on the WHOLE selection (matching "Delete markers... with a multi-mark
        // selection removes all of them," and §8.5's own "Apply to channel(s) also accepts a
        // multi-mark selection"); right-clicking anything else (an unselected mark, or a mark
        // that happens to be the sole selected one) collapses to just that one mark first, same
        // as the existing single-mark behaviour.
        const operatingOnSelection = mw.selectedIds.has(markId) && mw.selectedIds.size > 1
        const targetIds = operatingOnSelection ? [...mw.selectedIds] : [markId]
        if (!operatingOnSelection) mw.select(markId)
        const targetCropIds = [...anno.selectedIds]
        const items: ContextMenuEntry[] = [
          {
            label: targetIds.length > 1 ? 'Delete markers' : 'Delete marker',
            onClick: () => void mw.deleteMarks(targetIds)
          }
        ]
        const targetMarks = targetIds
          .map((id) => mw.marks.find((mark) => mark.id === id))
          .filter((mark): mark is NonNullable<typeof mark> => mark !== undefined)
        if (targetCropIds.length === 1) {
          items.push({ divider: true }, { label: 'Group MW marker & crop', onClick: () => void mw.bindToCrops(targetIds, targetCropIds) })
        }
        if (targetMarks.length > 0 && targetMarks.every((mark) => mark.auto_attach === 0)) {
          items.push({ label: 'Ungroup MW marker & crop', onClick: () => void mw.unbind(targetIds) })
        }
        // §8.5 — only offered when this image is actually part of a set (otherwise there are no
        // "other channels" to link to at all).
        if (targetImage?.image_set_id) {
          const menuX = e.clientX
          const menuY = e.clientY
          void Promise.all([
            window.api.imageSet.getMembers(targetImage.image_set_id),
            mw.getLinkedSiblingImageIds(targetIds)
          ]).then(([members, linkedImageIds]) => {
            const appliedImageIds = new Set(linkedImageIds)
            for (const id of targetIds) {
              const mark = mw.marks.find((candidate) => candidate.id === id)
              if (mark) appliedImageIds.add(mark.image_id)
            }
            items.push({ divider: true })
            for (const member of members.filter((candidate) => candidate.channel_slot !== null)) {
              const applied = appliedImageIds.has(member.id)
              const sizeReason = applied ? null : sizeMismatchReason(member.original_filename, member, targetImage) // IS-1: another size is shown disabled, with the reason
              items.push({
                label: `${applied ? '●' : '○'} ${formatChannelLabel(member)}`,
                disabled: (applied && appliedImageIds.size <= 1) || sizeReason !== null,
                disabledReason: sizeReason ?? 'An MW mark must remain on at least one channel.',
                onClick: () => void mw.setChannelMembership(targetIds, member.id, !applied)
              })
            }
            showContextMenu(menuX, menuY, items)
          })
          return
        }
        showContextMenu(e.clientX, e.clientY, items)
        return
      }

      const hit = hitTestBody(world)

      if (hit) {
        const hasSelectedMarks = mw.selectedIds.size > 0
        const selectedCropIds = [...anno.selectedIds]
        const isExactGroupingSelection = hasSelectedMarks && selectedCropIds.length === 1 && selectedCropIds[0] === hit.id
        if (!isExactGroupingSelection) anno.select(hit.id)
        const locked = hit.is_locked === 1
        const items: ContextMenuEntry[] = [
          { label: locked ? 'Unlock region' : 'Lock region', onClick: () => void anno.toggleLock(hit.id) },
          { divider: true },
          { label: 'Copy', inPackage: true, onClick: () => anno.copySelected() },
          { label: 'Copy as image', inPackage: true, onClick: () => void anno.copyAsImage(hit.id) },
          // Prompt 134 (R8): two explicit modes; the last one used is remembered (and is what Ctrl+Shift+S does) and carries a tick
          { label: `${anno.saveAsNewImageMode === 'raw' ? '✓ ' : ''}Save as new image - keep raw values`, onClick: () => void anno.saveAsNewImage(hit.id, 'raw') },
          { label: `${anno.saveAsNewImageMode === 'bake' ? '✓ ' : ''}Save as new image - bake display (8-bit)`, onClick: () => void anno.saveAsNewImage(hit.id, 'bake') }
        ]
        const targetMarkIds = [...mw.selectedIds]
        const targetMarks = targetMarkIds
          .map((id) => mw.marks.find((mark) => mark.id === id))
          .filter((mark): mark is NonNullable<typeof mark> => mark !== undefined)
        if (targetMarkIds.length > 0 && isExactGroupingSelection) {
          items.push({ divider: true }, { label: 'Group MW marker & crop', onClick: () => void mw.bindToCrops(targetMarkIds, selectedCropIds) })
        }
        if (targetMarks.length > 0 && targetMarks.every((mark) => mark.auto_attach === 0)) {
          items.push({ label: 'Ungroup MW marker & crop', onClick: () => void mw.unbind(targetMarkIds) })
        }
        // §8.5 — crop membership now lives in the Crop card's per-channel checkboxes.
        if (targetImage?.image_set_id) {
          items.push({ label: hit.is_hidden_on_current_image ? `Show on ${targetImage.channel_slot ?? 'this channel'}` : `Hide on ${targetImage.channel_slot ?? 'this channel'}`, onClick: () => void anno.toggleHiddenOnChannel(hit.id, targetImage.id) })
        }
        // §10.0.6 — `Go to figure` sits with the crop's other cross-reference actions, just above Delete; whether any figure uses
        // this crop (or a linked sibling) is looked up first so the item can be shown disabled with its hint.
        // GS-1 / GS-2: `Go to source` on the crop's frame. The image is usually open already, so only the navigator's reveal + highlight happen.
        items.push({ divider: true }, { label: GO_TO_SOURCE_LABEL, inPackage: true, onClick: () => revealSourceInNavigator(hit.image_id) })
        const goToFigureIndex = items.length
        items.push(
          { divider: true },
          {
            label: 'Delete crop',
            disabled: locked,
            disabledReason: locked ? 'Unlock to delete' : undefined,
            onClick: () => void anno.requestDelete(hit.id).then(({ id, refCount }) => setDeleteRequest({ annotationIds: [id], markIds: [], refCount }))
          }
        )
        const menuX = e.clientX
        const menuY = e.clientY
        void window.api.cropBrowser
          .listFiguresUsingCrop(hit.id)
          .catch(() => [])
          .then((uses) => {
            items.splice(goToFigureIndex, 0, { divider: true }, {
              label: 'Go to figure',
              inPackage: true,
              disabled: uses.length === 0,
              disabledReason: uses.length === 0 ? NOT_USED_IN_ANY_FIGURE : undefined,
              onClick: () => goToFigure(uses)
            })
            showContextMenu(menuX, menuY, items)
          })
        return
      }

      // the image's own menu on the empty canvas: Paste (with something copied) and Prompt 302 (DU-2) `Duplicate image` (a package drops both: not inPackage)
      const imageEntries: ContextMenuEntry[] = []
      if (anno.hasClipboard()) imageEntries.push({ label: 'Paste', onClick: () => void anno.pasteAtPoint(world) })
      if (targetImage) {
        if (imageEntries.length > 0) imageEntries.push({ divider: true })
        const imageId = targetImage.id
        imageEntries.push({ label: DUPLICATE_IMAGE_LABEL, onClick: () => void requestDuplicateImages([imageId]) })
      }
      if (imageEntries.length > 0) showContextMenu(e.clientX, e.clientY, imageEntries)
    },
    [anno, mw, quant, hitTestBody, hitTestQuantBody, imageHeight, imageWidth, mwLayout, renderScale, toSource, targetImage]
  )

  // Keyboard: nudge, delete, copy/paste, export shortcuts, Escape.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      // The tabs stay mounted (hidden with display:none), so this window listener is live even while Upload & Label is NOT the visible tab: a crop
      // still selected here would otherwise answer Delete / Backspace pressed in My Figures with its own delete confirmation. Hidden canvas = ignore.
      // Prompt 338 (AS-4): a page sliding away is still drawn, but it is not the open one any more (inert).
      if (overlayRef.current && (overlayRef.current.offsetParent === null || overlayRef.current.closest('[inert]'))) return
      // Ladder mode's Escape closes the whole floating tool even if its zoom field currently has
      // focus. Other editable-target shortcuts keep their established native/input behaviour.
      if (isEditableTarget(e.target) && !(anno.activeTool === 'mwLadder' && e.key === 'Escape')) return
      // The delete-confirmation modal has its own window-level Enter/Esc handling while open
      // (§8.3.1) — without this guard, Esc here would ALSO fire and silently deselect the crop
      // underneath the still-open modal, and Delete/Backspace would re-trigger a redundant
      // second confirmation request. §8.9.7 rev 172: quant.deleteRequest opens the SAME modal
      // component, so it needs the identical guard — without it, Esc while the region-delete
      // modal is open would ALSO clear the canvas selection/exit Quantify mode underneath it
      // (this handler's own Escape branch, below, doesn't know the modal exists).
      // §8.7.1: the image-flip confirmation is the same modal and needs the identical guard (the
      // R5-CANVAS Escape lesson): its open state lives outside this hook, so read the shared flag.
      if (deleteRequest || quant.deleteRequest || isOrientationConfirmOpen()) return
      const selectedId = anno.selectedId
      const selected = anno.selectedAnnotation

      if (e.key === 'Escape') {
        // §8.9.6: with a region selected, Esc in Quantify mode clears ONLY the selection and
        // does NOT also exit the tool — deliberately different from every other Esc precedent in
        // this handler (crop/MW-mark Esc always both deselects AND exits the active tool in one
        // keypress). Handled as an early, separate branch rather than folding a condition into
        // the general case below, since the two outcomes differ in more than one field (this one
        // must NOT touch dragMode/anno/mw/activeTool at all).
        // 8.9.14 (rev 219): Esc NEVER leaves Quantify mode (only the Quantify toggle does). Armed region tool: Esc disarms it and
        // cancels any draw in progress; no tool armed: Esc clears a region selection if there is one, else does nothing.
        if (anno.activeTool === 'quantify') {
          const action = quantEscapeAction(quant.drawShapeTool !== null, quant.selectedIds.size > 0)
          setDragMode({ kind: 'none' })
          if (action === 'disarm') quant.setDrawShapeTool(null)
          else if (action === 'clearSelection') quant.select(null)
          return
        }
        // §8.4.3 rev 203: Esc FULLY exits the ladder tool — the tool is deactivated AND its window hidden (placed
        // marks are kept); it used to leave the panel open.
        if (isLadderExitKey('Escape', anno.activeTool, false)) anno.setLadderPanelOpen(false)
        // Also discards a pending AWAITING_SECOND_DIMENSION first line entirely (§8.3.0), and
        // exits whichever tool (crop, MW mark, or Quantify with nothing selected) is currently
        // active — "Esc... deselects it, same as the crop tools" (§8.4).
        setDragMode({ kind: 'none' })
        anno.select(null)
        mw.select(null)
        quant.select(null)
        anno.setActiveTool(null)
        return
      }

      // §8.4.3 rev 203: Enter exits the ladder the same way (window hidden, tool off, marks kept). An editable field has
      // already returned above, so Enter inside a ladder-panel field only commits that field.
      if (isLadderExitKey(e.key, anno.activeTool, false)) {
        e.preventDefault()
        anno.setLadderPanelOpen(false)
        anno.setActiveTool(null)
        return
      }

      if (anno.activeTool === 'mwLadder' && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault()
        mwLadder.moveActiveValue(e.key === 'ArrowUp' ? -1 : 1)
        return
      }

      // §8.9.7 rev 172 (R5-CANVAS Task 1) — Delete/Backspace on a quantification-region selection.
      // Gated on Quantify mode specifically (not just quant.selectedIds.size > 0) since nothing
      // currently clears that selection when the mode is exited via the toolbar button (only Esc
      // does) — this is the same defensive gating every other quantify-mode branch in this file
      // already uses, so a stale selection from a previous quantify session can never fire this
      // outside the mode. Entirely separate from the crop/mark branch below, which is otherwise
      // byte-for-byte unchanged.
      if ((e.key === 'Delete' || e.key === 'Backspace') && anno.activeTool === 'quantify') {
        if (quant.selectedIds.size > 0) {
          e.preventDefault()
          quant.requestDelete([...quant.selectedIds])
        }
        return
      }

      if ((e.key === 'Delete' || e.key === 'Backspace') && (anno.selectedIds.size > 0 || mw.selectedIds.size > 0)) {
        e.preventDefault()
        if (isViewOnlyNow()) return // Prompt 167: crops / marks cannot be deleted in a review package (the menu shows why)
        const annotationIds = [...anno.selectedIds]
        const markIds = [...mw.selectedIds]
        if (annotationIds.some((id) => anno.annotations.find((annotation) => annotation.id === id)?.is_locked === 1)) {
          showToast('This region is locked. Unlock it to delete.')
          return
        }
        if (annotationIds.length === 0) {
          void anno.deleteSelection([], markIds)
        } else {
          void Promise.all(annotationIds.map((id) => anno.requestDelete(id))).then((requests) =>
            setDeleteRequest({ annotationIds, markIds, refCount: requests.reduce((total, request) => total + request.refCount, 0) })
          )
        }
        return
      }

      // §8.4: no confirmation modal — marks carry no downstream references. deleteMarks handles
      // both the single- and multi-mark (marquee) selection cases uniformly — one mutateMany()/
      // one undo step regardless of count, degenerating to exactly deleteMark's own single-row
      // shape when selectedIds has exactly one member.
      // §8.9.15: in Quantify mode the arrow keys nudge the selected REGIONS (1 image px, Shift = 10), clamped as a group; a run of presses is ONE undo step.
      if (anno.activeTool === 'quantify' && isNudgeKey(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey && dragMode.kind === 'none') {
        if (quant.selectedIds.size > 0) {
          e.preventDefault()
          const group = movableRegions(quant.regions, [...quant.selectedIds])
          const moved = moveRegionsAsGroup(group, nudgeDelta(e.key, e.shiftKey), imageWidth, imageHeight)
          if (moved.moved.length > 0) void quant.moveMany(moved.moved, nudgeMergeKey(quant.engagedImageId ?? '', group.map((g) => g.id)))
        }
        return
      }
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) && selected && dragMode.kind === 'none') {
        if (selected.is_locked === 1 || isViewOnlyNow()) return // §8.3.5: silent no-op while locked (and in a review package)
        e.preventDefault()
        const isLargeNudge = e.ctrlKey || e.metaKey
        const step = isLargeNudge ? 50 : e.shiftKey ? 10 : 1
        const delta: Point =
          e.key === 'ArrowUp'
            ? { x: 0, y: -step }
            : e.key === 'ArrowDown'
              ? { x: 0, y: step }
              : e.key === 'ArrowLeft'
                ? { x: -step, y: 0 }
                : { x: step, y: 0 }
        const geometry = translateGeometry(selected.tool, geometryOf(selected), delta)
        void anno.updateGeometry(selected.id, geometry)
        return
      }

      // Prompt 195 (KB-3, planner default, ImageJ `Select Next Lane`): in Quantify, Alt+2 copies the ONE selected region to its right by its own
      // bounding width (a Signal, numbered as a duplicate, selected, one undo step). Repeat walks across the lanes. Several or none selected: a toast.
      // Outside Quantify: nothing. Auto-repeat is ignored; a press while the previous copy is still being written does nothing.
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.code === 'Digit2' || e.key === '2')) {
        e.preventDefault()
        if (anno.activeTool !== 'quantify' || e.repeat) return
        const ids = [...quant.selectedIds]
        if (ids.length !== 1) {
          showToast('Select one region first: Alt+2 copies it to the next lane')
          return
        }
        // a quick second press can find the new copy selected before its row has refreshed: then it waits for the next press
        const [source] = movableRegions(quant.regions, ids)
        if (!source || laneCopyBusy.current) return
        const copy = laneCopyPlan(source, imageWidth)
        if (!copy) {
          showToast('No room for another lane to the right')
          return
        }
        laneCopyBusy.current = true
        void quant.createCopies([copy]).finally(() => {
          laneCopyBusy.current = false
        })
        return
      }

      const mod = e.ctrlKey || e.metaKey
      // §8.9.15: Ctrl/Cmd+A in Quantify selects every region (Signal and Background) of the active channel layer (an editable field already returned above).
      if (mod && !e.shiftKey && e.key.toLowerCase() === 'a' && anno.activeTool === 'quantify') {
        e.preventDefault()
        quant.selectMany(selectAllRegionIds(quant.regions, quant.engagedImageId))
        return
      }
      if (mod && !e.shiftKey && e.key.toLowerCase() === 'a') {
        e.preventDefault()
        anno.selectMarquee(anno.annotations.map((annotation) => annotation.id), false)
        mw.selectMarquee(mw.marks.map((mark) => mark.id), false)
        return
      }
      // §8.9.9: quantification regions get their own Ctrl/Cmd+C / Ctrl/Cmd+V, gated on Quantify
      // mode being active so this never shadows the crop shortcuts immediately below when it
      // isn't (e.g. a region copied earlier, then the user leaves Quantify mode and presses
      // Ctrl/Cmd+V with a crop selected — that must still paste the crop, not the region).
      if (mod && !e.shiftKey && e.key.toLowerCase() === 'c' && anno.activeTool === 'quantify' && quant.selectedIds.size >= 1) {
        e.preventDefault()
        quant.copySelected()
        return
      }
      if (mod && !e.shiftKey && e.key.toLowerCase() === 'v' && anno.activeTool === 'quantify' && quant.hasClipboard()) {
        e.preventDefault()
        void quant.pasteCascade(imageWidth, imageHeight)
        return
      }
      if (mod && !e.shiftKey && e.key.toLowerCase() === 'c' && selectedId) {
        e.preventDefault()
        anno.copySelected()
        return
      }
      if (mod && !e.shiftKey && e.key.toLowerCase() === 'v' && anno.hasClipboard() && !isViewOnlyNow()) {
        e.preventDefault()
        void anno.pasteCascade()
        return
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === 's' && selectedId) {
        e.preventDefault()
        void anno.saveAsNewImage(selectedId)
        return
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === 'c' && selectedId) {
        e.preventDefault()
        void anno.copyAsImage(selectedId)
        return
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [anno, mw, quant, mwLadder, dragMode, deleteRequest, imageWidth, imageHeight, overlayRef])

  // --- derive render-time overrides from current drag state ---
  const liveOverrides = new Map<string, LiveOverride>()
  // §8.9: a separate map, keyed by region id rather than crop annotation id — the two are
  // different tables/id-spaces (§8.9.5), so ImageCanvas resolves each against its own list rather
  // than one shared map that would conflate them.
  const quantLiveOverrides = new Map<string, LiveOverride>()
  let drawingPreview: DrawingPreview | null = null
  let duplicateGhost: { tool: AnnotationTool; geometry: AnnotationGeometry } | null = null
  const quantDuplicateGhosts: Array<{ tool: AnnotationTool; geometry: AnnotationGeometry }> = []
  // New: mirrors whichever shape is actively being manipulated this render — set alongside each
  // branch below that produces a real (non-zero-area) live shape, left null (no gridlines) for
  // the thick-line-with-feet phase, which has no area yet, and whenever nothing is mid-gesture.
  let gridPreview: { tool: AnnotationTool; geometry: AnnotationGeometry } | null = null

  if (dragMode.kind === 'drawingRect') {
    drawingPreview = {
      kind: 'shape',
      tool: 'rectangle',
      geometry: {
        x: Math.min(dragMode.start.x, dragMode.current.x),
        y: Math.min(dragMode.start.y, dragMode.current.y),
        width: Math.abs(dragMode.current.x - dragMode.start.x),
        height: Math.abs(dragMode.current.y - dragMode.start.y),
        rotationDeg: 0
      }
    }
    gridPreview = drawingPreview
  } else if (dragMode.kind === 'drawingLine') {
    drawingPreview = { kind: 'thickLine', leftPoint: dragMode.start, rightPoint: dragMode.current }
  } else if (dragMode.kind === 'awaitingSecondDimension') {
    const liveHalfWidth = perpendicularHalfWidth(dragMode.leftPoint, dragMode.rightPoint, dragMode.current)
    const shape = { leftPoint: dragMode.leftPoint, rightPoint: dragMode.rightPoint, halfWidth: liveHalfWidth }
    drawingPreview = { kind: 'shape', tool: 'twoLineRect', geometry: shape, opacity: blinkOpacity }
    gridPreview = { tool: 'twoLineRect', geometry: shape }
  } else if (dragMode.kind === 'handle') {
    if (dragMode.entity === 'quant') {
      const source = quant.regions.find((r) => r.id === dragMode.id)
      if (source) {
        const result = computeHandleResult(source.tool, dragMode.handle, dragMode.startGeometry, dragMode.current, dragMode.shiftHeld)
        if (result.geometry) {
          quantLiveOverrides.set(dragMode.id, { geometry: result.geometry })
          gridPreview = { tool: source.tool, geometry: result.geometry }
        }
      }
    } else {
      const source = anno.annotations.find((a) => a.id === dragMode.id)
      if (source) {
        const result = computeHandleResult(source.tool, dragMode.handle, dragMode.startGeometry, dragMode.current, dragMode.shiftHeld)
        if (result.geometry) {
          liveOverrides.set(dragMode.id, { geometry: result.geometry })
          gridPreview = { tool: source.tool, geometry: result.geometry }
        }
      }
    }
  } else if (dragMode.kind === 'body') {
    if (dragMode.entity === 'quant') {
      const source = quant.regions.find((r) => r.id === dragMode.id)
      if (dragMode.groupIds) {
        // every selected region follows the pointer by the same group-clamped delta (live preview)
        const moved = moveRegionsAsGroup(movableRegions(quant.regions, dragMode.groupIds), { x: dragMode.current.x - dragMode.startWorld.x, y: dragMode.current.y - dragMode.startWorld.y }, imageWidth, imageHeight)
        for (const m of moved.moved) quantLiveOverrides.set(m.id, { geometry: m.geometry })
        const grabbed = moved.moved.find((m) => m.id === dragMode.id)
        if (grabbed && source) gridPreview = { tool: source.tool, geometry: grabbed.geometry }
      } else if (source) {
        const preview = translateGeometry(source.tool, dragMode.startGeometry, { x: dragMode.current.x - dragMode.startWorld.x, y: dragMode.current.y - dragMode.startWorld.y })
        quantLiveOverrides.set(dragMode.id, { geometry: preview })
        gridPreview = { tool: source.tool, geometry: preview }
      }
    } else {
      const source = anno.annotations.find((a) => a.id === dragMode.id)
      if (source) {
        const preview = translateGeometry(source.tool, dragMode.startGeometry, { x: dragMode.current.x - dragMode.startWorld.x, y: dragMode.current.y - dragMode.startWorld.y })
        liveOverrides.set(dragMode.id, { geometry: preview })
        gridPreview = { tool: source.tool, geometry: preview }
      }
    }
  } else if (dragMode.kind === 'duplicate') {
    if (dragMode.entity === 'quant') {
      const source = quant.regions.find((r) => r.id === dragMode.id)
      if (dragMode.groupIds) {
        quantDuplicateGhosts.push(...planDuplicates(movableRegions(quant.regions, dragMode.groupIds), { x: dragMode.current.x - dragMode.startWorld.x, y: dragMode.current.y - dragMode.startWorld.y }, imageWidth, imageHeight))
      } else if (source) {
        const preview = translateGeometry(source.tool, dragMode.sourceGeometry, { x: dragMode.current.x - dragMode.startWorld.x, y: dragMode.current.y - dragMode.startWorld.y })
        duplicateGhost = { tool: source.tool, geometry: preview }
        quantDuplicateGhosts.push(duplicateGhost)
        gridPreview = duplicateGhost
        // original stays rendered unchanged (no override entry for it)
      }
    } else {
      const source = anno.annotations.find((a) => a.id === dragMode.id)
      if (source) {
        const preview = translateGeometry(source.tool, dragMode.sourceGeometry, { x: dragMode.current.x - dragMode.startWorld.x, y: dragMode.current.y - dragMode.startWorld.y })
        duplicateGhost = { tool: source.tool, geometry: preview }
        gridPreview = duplicateGhost
        // original stays rendered unchanged (no liveOverrides entry for it)
      }
    }
  }

  // Live (uncommitted) position for whichever mark is mid reposition-drag — no gridlines for this
  // gesture (§8.3.11 lists only crop-shape manipulations, not marks).
  const markLiveOverrides = new Map<string, Point>()
  if (dragMode.kind === 'markReposition') {
    markLiveOverrides.set(dragMode.id, dragMode.current)
  }

  // §8.4's marquee — normalized to a true rectangle regardless of drag direction, same discipline
  // as drawingRect's own preview above. Only shown once the drag threshold is cleared, matching
  // onPointerUp's own "below threshold = plain click, not a marquee" resolution — a preview that
  // flashed into existence for a sub-threshold click-and-release would be misleading.
  let markMarqueePreview: { x: number; y: number; width: number; height: number } | null = null
  if (dragMode.kind === 'markMarquee' && distance(dragMode.start, dragMode.current) >= MARQUEE_DRAG_THRESHOLD) {
    markMarqueePreview = {
      x: Math.min(dragMode.start.x, dragMode.current.x),
      y: Math.min(dragMode.start.y, dragMode.current.y),
      width: Math.abs(dragMode.current.x - dragMode.start.x),
      height: Math.abs(dragMode.current.y - dragMode.start.y)
    }
  }

  return {
    cursor,
    hoverTitle,
    liveOverrides,
    quantLiveOverrides,
    drawingPreview,
    duplicateGhost,
    quantDuplicateGhosts,
    gridPreview,
    channelSelectionPrompt,
    markLiveOverrides,
    markMarqueePreview,
    deleteRequest,
    dismissDeleteRequest,
    confirmPendingDelete,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onContextMenu
  }
}
