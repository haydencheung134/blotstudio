import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { isViewOnlyNow } from '../../state/viewOnly'
import { applyClippingOverlay, clipColoursFor, OVERLAY_COLOURS } from '../../../../shared/displayHistogram'
import { saturationPaintValue, scanSaturationOfRow } from '../../../../shared/sourceKind'
import { applyLoneTint, loneTintOf, loneTintTable } from '../../../../shared/channelBlend'
import { tintInvertedOf } from '../../state/tintPolarity'
import { useExploreQuantVersion } from '../../state/exploreQuant'
import { buildDisplayLUT, type DisplayLut, type DisplayParams } from '../../../../shared/displayModel'
import { buildFineLut, downsampleNative, packTable, previewSize, renderDisplay, renderDisplayFine } from '../../../../shared/displayRender'
import { sourceToLocal } from '../../../../shared/coordinates'
import { sameMwFamily } from '../../../../shared/mwUnits'
import { computeMwMarkLayout, resolveOne, type MwMarkCropCandidate } from '../../../../shared/mwMarkGeometry'
import { useMagnification } from '../magnification/useMagnification'
import MagnificationControl from '../magnification/MagnificationControl'
import CropToolbar from './CropToolbar'
import MwLadderPanel, { MwLadderChooser, MW_LADDER_PANEL_HEIGHT, MW_LADDER_PANEL_MIN_HEIGHT } from './MwLadderPanel'
import { LADDER_CHOOSER_WIDTH, ladderPanelSpot, type LadderPanelSpot } from './ladderPanelPlacement'
import DeleteCropConfirmModal from './DeleteCropConfirmModal'
import CropNameBubble from './CropNameBubble'
import MwValueBubble, { mwLabelText } from './MwValueBubble'
import { mwUnitHeading } from './mwUnitHeading'
import { ladderState, nextOpenSize, type LadderPlacing } from './ladderLayout'
import { useCropCanvasInteraction } from './useCropCanvasInteraction'
import type { UseMwMarksResult } from './useMwMarks'
import { drawCropOverlay, type OverlayDrawState } from './cropRender'
import { drawMwMarks } from './mwMarkRender'
import { drawQuantOverlay, type QuantRegionDrawItem } from './quantRegionRender'
import { LADDERS, type LadderDefinition } from '../../data/ladderDefinitions'
import { showToast } from '../../state/toast'
import { noteTutorialLadderDone, noteTutorialLadderPick, noteTutorialLadderTool, subscribeTutorialCropTool, subscribeTutorialLadder, takeTutorialCropToolRequest, takeTutorialLadderRequest, tutorialLadderImageId, useTutorialSession } from '../../state/tutorial'
import type { UseAnnotationsResult } from './useAnnotations'
import type { UseQuantificationRegionsResult } from './useQuantificationRegions'
import { useQuantRegionCount } from './useQuantRegionCount'
import { useCanvasDetectorClipping } from './useCanvasDetectorClipping'
import type { ImageStatsDto } from '../../../../shared/imageTypes'
import { quantSwitchDisabled, quantSwitchState, shouldCloseLadderWindow, shouldPlaceEmptyLadderMark } from '../../../../shared/toolbarPicker'
import type { AnnotationGeometry, Point } from '../../../../shared/annotationTypes'
import type { ImageRow, NativeDisplayBuffer } from '../../../../shared/imageTypes'
import type { QuantRegionRow, QuantRole } from '../../../../shared/quantificationTypes'
import { layerAlpha, layerBadge, type QuantLayerInfo } from '../../../../shared/quantLayers'
import { solidChannelColor } from '../../../../shared/channelColors'
import './ImageCanvas.css'

// §8.9.6: "ordinary figure-crop annotations render at REDUCED OPACITY" while Quantify mode is
// active — applied as a canvas `filter` (not per-item alpha, which cropRender.ts's own
// strokePolygon always resets to 1 internally and this lane doesn't own that file) wrapped only
// around the crop-items-only drawCropOverlay call below, so the live quant drag preview/ghost
// (drawn separately, at full weight) is never affected.
const MUTED_CROP_FILTER = 'opacity(35%)'

interface ImageCanvasProps {
  image: ImageRow
  // A lone image (Prompt 133): its working picture at NATIVE depth + the display numbers; the canvas applies the one transfer itself on every frame.
  native: NativeDisplayBuffer | null
  // DP-12: a display gesture is open (a smaller picture is drawn until it ends)
  dragging?: boolean
  // DP-12: a set's composite canvas, kept up to date by useChannelComposite and drawn directly (version bumps on every frame it changes)
  liveSource?: { canvas: HTMLCanvasElement; version: number } | null
  display: DisplayParams | null
  // §8.6B.6: draw the clipping overlay (blue <= Min, red >= Max, hatched magenta at the detector maximum) over a lone image; session-only
  showClipping?: boolean
  // Prompt 301 (DC-4): a lone image's statistics (the legend chip's red / blue counts from the current Min / Max); a set passes its composite's counts instead
  stats?: ImageStatsDto | null
  setClipLegend?: { saturated: number; high: number; low: number } | null
  // A set's composite (already tone-mapped per member): the data URL and its decoded bitmap (usePresentedCanvas), so the first paint needs no async wait.
  displayDataUrl: string
  preloaded?: HTMLImageElement | null
  anno: UseAnnotationsResult
  // §8.9: this lane's own hook (useQuantificationRegions.ts, Task 1), called once in App.tsx and
  // passed down — mirrors how `anno`/`mw` already flow into this component. ImageCanvas renders
  // and drives interaction; it does not mount the results table or Inspector (Q-PANELS).
  quant: UseQuantificationRegionsResult
  // §8.4.4 — lifted into App.tsx (single instance) so the right-strip MW-marker section shares the
  // canvas's selection and commands rather than keeping its own copy.
  mw: UseMwMarksResult
  // §8.3 rev 199 — the image the results table shows (the open channel of a set); drives the Quantify button's
  // "edited before" dotted outline through a cheap COUNT, never a results computation.
  quantImageId: string | null
  // §8.9.13 — set only in the combined view of a set (≥ 2 layers): the layers (slot + channel colour) and the engaged one.
  // null in a single-layer view and for a non-set image.
  quantLayerView: { layers: QuantLayerInfo[]; engagedId: string | null } | null
  // §8.9.13 — the `Use as control` toggle for the OPEN layer; null hides it (combined view, non-set image).
  useAsControl: { on: boolean; label: string; onToggle: () => void } | null
}

const NO_LADDER = 'Choose a ladder first'
const NOT_SAVED = 'Not saved, click again'

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable
}

// `Math.round()` can turn a mathematically fitting 99.9% image into a 100%-sized canvas that is
// one or more pixels wider than its actual scroll viewport. Floor the computed percentage so Fit
// never introduces a scrollbar; the magnification hook still applies its normal minimum/maximum.
function computeScrollSafeFitZoomPercent(
  paneWidth: number,
  paneHeight: number,
  imageWidth: number,
  imageHeight: number
): number {
  if (imageWidth <= 0 || imageHeight <= 0) return 100
  return Math.floor(Math.min(paneWidth / imageWidth, paneHeight / imageHeight) * 100)
}

// §5/§6.3/§3.5: renders the open image from its display.jpg rendition (never the full
// original, §0.2/§6), with the live adjustment LUT applied in-browser, at the current
// magnification. zoomLevel math always operates on the SOURCE image's full-resolution
// dimensions (image.pixel_width/height) per §3.5/§5, even though the bitmap actually drawn is
// the (lower-resolution) rendition scaled to fit — the accepted tradeoff §6's Implementation
// note describes for interactive preview responsiveness.
function ImageCanvas({ image, native, display, showClipping = false, stats = null, setClipLegend = null, dragging = false, liveSource = null, displayDataUrl, preloaded, anno, quant, mw, quantImageId, quantLayerView, useAsControl }: ImageCanvasProps): JSX.Element {
  const quantRegionCount = useQuantRegionCount(quantImageId)
  const scrollRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const offscreenRef = useRef<HTMLCanvasElement | null>(null)
  const [paneSize, setPaneSize] = useState({ width: 0, height: 0 })
  const [paneLeft, setPaneLeft] = useState(0)
  const [paneTop, setPaneTop] = useState(0)
  const [scrollPosition, setScrollPosition] = useState({ left: 0, top: 0 })
  const [decodedImg, setLoadedImg] = useState<HTMLImageElement | null>(preloaded ?? null)
  // the one display transfer's table, rebuilt only when the four numbers (or the sample format) change (§6B.3 rebuild rule)
  const lut = useMemo(() => (native && display ? buildDisplayLUT(native.format, display) : null), [native, display])
  // Derived synchronously: when the caller already decoded this exact bitmap, use it in the SAME
  // render as the new `image` row — never a render with the new size but the previous bitmap.
  const loadedImg = preloaded && preloaded.src === displayDataUrl ? preloaded : decodedImg
  const [fullImageCropId, setFullImageCropId] = useState<string | null>(null)
  const fullImageCropIdRef = useRef<string | null>(null)

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const measure = (): void => {
      setPaneSize({ width: el.clientWidth, height: el.clientHeight })
      const bounds = el.getBoundingClientRect()
      setPaneLeft(bounds.left)
      setPaneTop(bounds.top)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    measure()
    return () => observer.disconnect()
  }, [])

  const computeFitZoom = (): number =>
    computeScrollSafeFitZoomPercent(paneSize.width, paneSize.height, image.pixel_width, image.pixel_height)

  // §3.5 (rev 204): zoom keeps the centre of the visible frame fixed (the image's size at a zoom is the same formula the stack uses).
  const mag = useMagnification(computeFitZoom, {
    scrollerRef: scrollRef,
    contentSizeAt: (zoom) => ({ width: Math.max(1, Math.round(image.pixel_width * (zoom / 100))), height: Math.max(1, Math.round(image.pixel_height * (zoom / 100))) })
  })

  // §3.5: zoomLevel "resets to the fit-to-pane default every time an image... is opened" —
  // reset exactly once per newly-opened image, not on every pane resize. Guarded on paneSize
  // being genuinely measured first: the ResizeObserver's first real callback is asynchronous, so
  // this effect can otherwise fire once with paneSize still {0,0} (fit-to-0 computes 0%, clamped
  // to ZOOM_MIN) and then never correct itself, since the ref would already mark this image
  // "done." Not marking the ref until a non-zero pane size is seen lets the effect retry once
  // the real size arrives, while still only fitting once per image after that.
  const lastImageIdRef = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (paneSize.width === 0 || paneSize.height === 0) return
    if (lastImageIdRef.current === image.id) return
    lastImageIdRef.current = image.id
    mag.setZoomLevel(computeScrollSafeFitZoomPercent(paneSize.width, paneSize.height, image.pixel_width, image.pixel_height))
    // The ref guard above makes this effect idempotent when invoked for reasons other than a
    // new image (e.g. `mag`'s object identity changing every render) — safe to list the whole
    // `mag` object rather than just the one method used inside.
  }, [image.id, image.pixel_width, image.pixel_height, paneSize.width, paneSize.height, mag])

  // Decode the display.jpg data URL once per image.
  useEffect(() => {
    // Already decoded by the caller (usePresentedCanvas): nothing to load, nothing to wait for.
    if (native !== null || displayDataUrl === '' || (preloaded && preloaded.src === displayDataUrl)) return
    let cancelled = false
    const img = new Image()
    img.onload = () => {
      if (!cancelled) setLoadedImg(img)
    }
    img.src = displayDataUrl
    return () => {
      cancelled = true
    }
  }, [displayDataUrl, preloaded, native])

  // DP-12 (Prompt 150) - the display pass, fast. ONE draw function, scheduled at most once per animation frame (the latest numbers win; cancelled on unmount):
  //  - the RGBA buffer, its ImageData and the offscreen canvas are KEPT between frames (reallocated only when the picture's size changes);
  //  - the table pass is the packed 32-bit one (shared/displayRender), byte-for-byte what applyDisplayLUT writes;
  //  - the visible canvas is resized only when its size really changes (assigning width / height clears it and reallocates its store);
  //  - a zoom-only change redraws the visible canvas from the kept offscreen one without touching a pixel of the picture;
  //  - while a gesture is open (`dragging`) the picture drawn is no larger than the visible canvas x devicePixelRatio, reduced once per gesture from the native one (a float image also
  //    uses the fine table); when it ends the full-size picture is drawn through the exact table, which is what the old full pass produced.
  // the image's own tint (null for Original and sets - a set's composite is already tinted); memoised so its identity only changes with the values
  // UI-27 (Prompt 173): the tint polarity is Bands: Dark XOR Invert (a Bands: Bright picture keeps the Invert flag, as before)
  useExploreQuantVersion()
  const tintInverted = tintInvertedOf(image, display?.inverted ?? image.inverted === 1)
  const tintColor = native ? loneTintOf(image, tintInverted)?.colorHex ?? null : null
  const tint = useMemo(() => (tintColor ? { colorHex: tintColor, inverted: tintInverted } : null), [tintColor, tintInverted])
  // the clipping colours that stay readable on that tint (the usual red / blue / magenta when untinted)
  const clipColours = useMemo(() => (tint ? clipColoursFor([loneTintTable(tint)]) : OVERLAY_COLOURS), [tint])
  // K-7 (Prompt 285): the overlay's magenta - a stated saturation value, or else the file's maximum value (never for an 8-bit export or a lossy source)
  // Prompt 301 (DC-1): once main has counted the FULL-RESOLUTION samples, the magenta comes from that mask (mapped onto the working picture: a grid pixel is
  // magenta when any full-resolution pixel inside it is clipped); until then (`Counting…`) the working picture's own count, as before
  const { saturationMask, detectorDone, legendCounts, legendRows } = useCanvasDetectorClipping({ image, native, showClipping, liveSource, setClipLegend, display, stats, clipColours })
  const saturationPaint = detectorDone ? null : saturationPaintValue(scanSaturationOfRow(image))
  const keptRef = useRef<{ width: number; height: number; rgba: Uint8ClampedArray; image: ImageData } | null>(null)
  const contentKeyRef = useRef<unknown[] | null>(null)
  const previewCacheRef = useRef<{ native: NativeDisplayBuffer; factor: number; size: { width: number; height: number }; data: Uint8Array | Uint16Array | Float32Array } | null>(null)
  const packedRef = useRef<{ lut: DisplayLut; packed: Uint32Array } | null>(null)
  const rafRef = useRef<number | null>(null)
  const latestRef = useRef({ native, lut, tint, clipColours, showClipping, display, saturation: saturationPaint, saturationMask, dragging, liveSource, loadedImg, zoom: mag.zoomLevel, pixelWidth: image.pixel_width, pixelHeight: image.pixel_height, paneWidth: paneSize.width, paneHeight: paneSize.height })

  const drawNow = useCallback((): void => {
    const s = latestRef.current
    const visible = canvasRef.current
    if (!visible) return
    const renderScale = s.zoom / 100
    const destWidth = Math.max(1, Math.round(s.pixelWidth * renderScale))
    const destHeight = Math.max(1, Math.round(s.pixelHeight * renderScale))
    let source: CanvasImageSource | null = null
    let sourceWidth = 0
    let sourceHeight = 0
    if (s.native && s.lut) {
      const dpr = window.devicePixelRatio || 1
      let samples = s.native.data
      let width = s.native.width
      let height = s.native.height
      if (s.dragging) {
        const size = previewSize(width, height, Math.min(destWidth, Math.max(1, s.paneWidth)) * dpr, Math.min(destHeight, Math.max(1, s.paneHeight)) * dpr)
        if (size.factor > 1) {
          let cache = previewCacheRef.current
          if (!cache || cache.native !== s.native || cache.factor !== size.factor) {
            cache = { native: s.native, factor: size.factor, size, data: downsampleNative(s.native.data, s.native.channels, width, height, size) as Uint8Array | Uint16Array | Float32Array }
            previewCacheRef.current = cache
          }
          samples = cache.data
          width = size.width
          height = size.height
        }
      } else {
        previewCacheRef.current = null
      }
      const key = [s.native, s.lut, s.tint?.colorHex ?? null, s.tint?.inverted ?? null, s.showClipping, s.showClipping ? s.display : null, s.saturation, s.showClipping ? s.saturationMask : null, width, height, s.dragging]
      const same = contentKeyRef.current !== null && contentKeyRef.current.length === key.length && key.every((v, i) => v === contentKeyRef.current![i])
      let off = offscreenRef.current
      if (!same || !off) {
        let kept = keptRef.current
        if (!kept || kept.width !== width || kept.height !== height) {
          const rgba = new Uint8ClampedArray(width * height * 4)
          kept = { width, height, rgba, image: new ImageData(rgba, width, height) }
          keptRef.current = kept
        }
        if (!off) {
          off = document.createElement('canvas')
          offscreenRef.current = off
        }
        if (off.width !== width) off.width = width
        if (off.height !== height) off.height = height
        const octx = off.getContext('2d')
        if (!octx) return
        if (s.dragging && s.lut.kind === 'thresholds' && s.display) renderDisplayFine(samples, s.native.channels, buildFineLut(s.lut, s.display.min, s.display.max), kept.rgba)
        else {
          if (packedRef.current?.lut !== s.lut) packedRef.current = { lut: s.lut, packed: s.lut.kind === 'exact' ? packTable(s.lut.table) : new Uint32Array(0) }
          renderDisplay(samples, s.native.channels, s.lut, kept.rgba, s.lut.kind === 'exact' ? packedRef.current.packed : null)
        }
        // a lone image's tint (user request 2026-12-05): the set channel's tint, applied to the transferred picture BEFORE the overlay (an untinted image skips it: byte-identical)
        if (s.tint) applyLoneTint(kept.rgba, s.tint)
        // §8.6B.6: a second pass over the SAME buffer; drawn on the canvas only, so exports never contain it
        if (s.showClipping && s.display) applyClippingOverlay(samples, s.native.channels, width, s.display, s.saturation, kept.rgba, s.clipColours, s.saturationMask)
        octx.putImageData(kept.image, 0, 0)
        contentKeyRef.current = key
      }
      source = off
      sourceWidth = width
      sourceHeight = height
    } else if (s.liveSource) {
      // a set: the composite hook keeps one canvas up to date (reduced while a gesture is open); it is drawn directly, no PNG round trip
      source = s.liveSource.canvas
      sourceWidth = s.liveSource.canvas.width
      sourceHeight = s.liveSource.canvas.height
      contentKeyRef.current = null
    } else if (s.loadedImg) {
      let off = offscreenRef.current
      const w = s.loadedImg.naturalWidth
      const h = s.loadedImg.naturalHeight
      if (!off) {
        off = document.createElement('canvas')
        offscreenRef.current = off
      }
      const key = [s.loadedImg, w, h]
      const same = contentKeyRef.current !== null && contentKeyRef.current.length === key.length && key.every((v, i) => v === contentKeyRef.current![i])
      if (!same) {
        if (off.width !== w) off.width = w
        if (off.height !== h) off.height = h
        const octx = off.getContext('2d')
        if (!octx) return
        octx.clearRect(0, 0, w, h)
        octx.drawImage(s.loadedImg, 0, 0)
        contentKeyRef.current = key
      }
      source = off
      sourceWidth = w
      sourceHeight = h
    }
    if (!source || sourceWidth === 0 || sourceHeight === 0) return
    const vctx = visible.getContext('2d')
    if (!vctx) return
    if (visible.width !== destWidth || visible.height !== destHeight) {
      visible.width = destWidth
      visible.height = destHeight
    } else vctx.clearRect(0, 0, destWidth, destHeight)
    vctx.drawImage(source, 0, 0, sourceWidth, sourceHeight, 0, 0, destWidth, destHeight)
  }, [])

  useLayoutEffect(() => {
    latestRef.current = { native, lut, tint, clipColours, showClipping, display, saturation: saturationPaint, saturationMask, dragging, liveSource, loadedImg, zoom: mag.zoomLevel, pixelWidth: image.pixel_width, pixelHeight: image.pixel_height, paneWidth: paneSize.width, paneHeight: paneSize.height }
  })
  // schedule ONE draw per frame whatever changed (latest numbers win); a final draw is never skipped because the effect re-runs on every input
  useLayoutEffect(() => {
    if (rafRef.current === null)
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null
        drawNow()
      })
  }, [loadedImg, native, lut, tint, mag.zoomLevel, image, showClipping, saturationMask, display, dragging, liveSource, liveSource?.version, paneSize.width, paneSize.height, drawNow])
  useEffect(
    () => () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    },
    []
  )

  // §3.4 keyboard shortcuts, scoped to this canvas: Ctrl/Cmd+ +/- and Ctrl/Cmd+0.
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

  // §8.1/§8.3: crop-tool overlay, stacked exactly on top of the image canvas (same size/position
  // within the wrapper below), so overlay canvas pixel coordinates == image canvas pixel
  // coordinates and screenToSource needs only the overlay's own bounding rect.
  const renderScale = mag.zoomLevel / 100
  const destWidth = Math.max(1, Math.round(image.pixel_width * renderScale))
  const destHeight = Math.max(1, Math.round(image.pixel_height * renderScale))
  // DOM value/name bubbles intentionally spill into the image gutter. Keeping them inside the
  // scrolling stack makes that spill part of its scrollable overflow, so a selected crop plus
  // an MW label can create a scrollbar even when the image itself fits. Render them in the pane
  // instead and track the stack's viewport position; the stack remains the sole scroll extent.
  const imageStackViewportPosition = {
    left: destWidth > paneSize.width ? -scrollPosition.left : Math.max(0, (paneSize.width - destWidth) / 2),
    top: destHeight > paneSize.height ? -scrollPosition.top : Math.max(0, (paneSize.height - destHeight) / 2)
  }
  const overlayRef = useRef<HTMLCanvasElement>(null)
  // The tool row's footprint in the pane (right/bottom edges), so a name bubble never hides under it.
  const overlayRowRef = useRef<HTMLDivElement>(null)
  const [toolbarEdge, setToolbarEdge] = useState({ right: 0, bottom: 0 })
  useEffect(() => {
    const row = overlayRowRef.current
    const pane = row?.parentElement
    const toolbar = row?.querySelector<HTMLElement>('.bs-crop-toolbar')
    if (!row || !pane || !toolbar) return
    const measure = (): void => {
      const paneRect = pane.getBoundingClientRect()
      const rect = toolbar.getBoundingClientRect()
      setToolbarEdge((current) => {
        const next = { right: rect.right - paneRect.left, bottom: rect.bottom - paneRect.top }
        return current.right === next.right && current.bottom === next.bottom ? current : next
      })
    }
    const observer = new ResizeObserver(measure)
    observer.observe(toolbar)
    observer.observe(pane)
    measure()
    return () => observer.disconnect()
  }, [])
  const [ladderPickerOpen, setLadderPickerOpen] = useState(anno.selectedLadderId === null)
  const completionAnnouncedRef = useRef(new Set<string>())
  // Prompt 333 (LD-7): one unit per image. A ladder chosen on another image whose unit is not this image's counts as not chosen here (the list opens instead).
  const activeLadder = useMemo(
    () => LADDERS.find((ladder) => ladder.id === anno.selectedLadderId && (mw.imageUnit === null || sameMwFamily(ladder.unit, mw.imageUnit))) ?? null,
    [anno.selectedLadderId, mw.imageUnit]
  )
  const placedLadderValues = useMemo(
    () => new Set(mw.marks.flatMap((mark) => mark.value_kda === null ? [] : [mark.value_kda])),
    [mw.marks]
  )

  useEffect(() => {
    if (anno.ladderPanelOpen) setLadderPickerOpen(activeLadder === null)
    else setLadderPickerOpen(false)
  }, [activeLadder, anno.ladderPanelOpen])

  const selectLadder = useCallback((ladder: LadderDefinition): void => {
    anno.selectLadder(ladder.id)
    anno.setActiveTool('mwLadder')
    setLadderPickerOpen(false)
    noteTutorialLadderPick() // Prompt 200 (TU-14): the tutorial's `Set the sizes` step
  }, [anno])

  // LW-9 (Prompt 336): a click on the blot makes its size `placed` and the following one `next` in the same frame, before the mark is written: until Prompt 336 the mark was
  // awaited first, so the size just placed was drawn as neither for a frame, and a quick second click placed the same size again. The refs hold the same values for a second click that comes before the next drawing.
  const ladderSizes = useMemo(() => activeLadder?.values.map((candidate) => candidate.value) ?? [], [activeLadder])
  const ladderKey = `${image.id}:${activeLadder?.id ?? ''}`
  const [drawnPlacing, setDrawnPlacing] = useState<LadderPlacing>({ key: '', sizes: new Map(), chosenAgain: -1 })
  const placingRef = useRef(drawnPlacing)
  const ladderIndexRef = useRef(0)
  useLayoutEffect(() => {
    ladderIndexRef.current = anno.ladderActiveIndex
  }, [anno.ladderActiveIndex])
  const placingNow = useCallback((): LadderPlacing => (placingRef.current.key === ladderKey ? placingRef.current : { key: ladderKey, sizes: new Map(), chosenAgain: -1 }), [ladderKey])
  const setPlacing = useCallback((next: LadderPlacing): void => {
    placingRef.current = next
    setDrawnPlacing(next)
  }, [])
  useEffect(() => {
    const placing = placingRef.current
    const readBack = [...placing.sizes].filter(([value, state]) => state === 'saving' && placedLadderValues.has(value))
    if (readBack.length > 0) setPlacing({ ...placing, sizes: new Map([...placing.sizes, ...readBack.map(([value]) => [value, 'saved'] as const)]) })
  }, [placedLadderValues, setPlacing])
  const placing = drawnPlacing.key === ladderKey ? drawnPlacing : { key: ladderKey, sizes: new Map(), chosenAgain: -1 }
  const ladder = ladderState(ladderSizes, placedLadderValues, placing, anno.ladderActiveIndex)

  // FX-3 (Prompt 341, spec Rev 358): with the Ladder tool on and a size next, a click on the image places it; a click that cannot says why in the ladder window (or its list)
  const placingSize = anno.activeTool === 'mwLadder' && !(activeLadder !== null && ladder.next === -1)
  const [ladderReason, setLadderReason] = useState('')
  useEffect(() => setLadderReason(''), [image.id, activeLadder, anno.activeTool])

  const selectLadderValue = useCallback((index: number): void => {
    setPlacing({ ...placingNow(), chosenAgain: index })
    anno.setLadderActiveIndex(index)
    anno.setActiveTool('mwLadder')
  }, [anno, placingNow, setPlacing])

  // 8.9.14 - the Signal | Background switch: with exactly ONE region selected it shows that region's kind and flipping it converts
  // that region (one undo step, in the repository); with none or several selected it is the next-draw default, as before.
  const selectedRegionRoles = useMemo(
    () => quant.regions.filter((region) => quant.selectedIds.has(region.id)).map((region) => region.role),
    [quant.regions, quant.selectedIds]
  )
  // A selected id that is not one of this layer's regions (stale) does not count as a selected region.
  const quantSwitch = quantSwitchState(quant.selectedIds.size === 1 ? selectedRegionRoles : [], quant.drawRole)
  const onQuantSwitch = (role: QuantRole): void => {
    if (quantSwitch.convertsSelection) {
      const [id] = quant.selectedIds
      const current = quant.regions.find((region) => region.id === id)
      if (current && current.role !== role) void quant.setRole(id, role)
      return
    }
    quant.setDrawRole(role)
  }

  const selectCanvasTool = useCallback((tool: Parameters<typeof anno.setActiveTool>[0]): void => {
    if (tool === 'mwLadder') {
      anno.setLadderPanelOpen(true)
      noteTutorialLadderTool() // Prompt 200 (TU-14): the tutorial's `Choose the ladder tool` step
    }
    // Clicking Ladder again (the tool is switched off), or choosing Manual MW marker, hides the ladder window /
    // options menu.
    if (shouldCloseLadderWindow(tool, anno.activeTool)) anno.setLadderPanelOpen(false)
    anno.setActiveTool(tool)
  }, [anno])

  // Prompt 200 (TU-14): the tutorial's ladder steps ask the sample's ladder picture's canvas to arm the Ladder tool, open its list, or choose the first ladder when none
  // is chosen yet. A request waits for this canvas and is taken once.
  useEffect(() => {
    const apply = (): void => {
      if (image.id !== tutorialLadderImageId()) return
      const request = takeTutorialLadderRequest()
      if (!request) return
      if (request.off && anno.activeTool === 'mwLadder') selectCanvasTool(null)
      if (request.firstIfNone && activeLadder === null) selectLadder(LADDERS[0])
      if (request.firstValue) anno.setLadderActiveIndex(0) // Prompt 212 (TU-35): the mark step starts with no marks, at the ladder's first size
      if (request.tool) selectCanvasTool('mwLadder')
      if (request.picker) window.setTimeout(() => setLadderPickerOpen(true), 60) // after the window effect above has settled
    }
    apply()
    return subscribeTutorialLadder(apply)
  }, [image.id, activeLadder, selectLadder, selectCanvasTool, anno])

  // Prompt 218 (TU-49): a Drawing tour step asks this picture's canvas to have its Crop shape already chosen (or no shape): the user's first press is the drawing itself
  useEffect(() => {
    const apply = (): void => {
      const request = takeTutorialCropToolRequest(image.id)
      if (request) anno.setActiveTool(request.tool)
    }
    apply()
    return subscribeTutorialCropTool(apply)
  }, [image.id, anno])

  // The options menu has no window of its own to close: leaving the Ladder tool by any other route (Esc, another
  // tool) while it is showing just dismisses it.
  useEffect(() => {
    if (anno.ladderPanelOpen && activeLadder === null && anno.activeTool !== 'mwLadder') anno.setLadderPanelOpen(false)
  }, [anno, activeLadder])

  const moveActiveLadderValue = useCallback((delta: -1 | 1): void => {
    if (!activeLadder) return
    const from = ladder.next
    const index = Math.max(0, Math.min(activeLadder.values.length - 1, (from === -1 ? anno.ladderActiveIndex : from) + delta))
    setPlacing({ ...placingNow(), chosenAgain: index })
    anno.setLadderActiveIndex(index)
  }, [activeLadder, anno, ladder.next, placingNow, setPlacing])

  const placeLadderMark = useCallback(async (position: Point): Promise<void> => {
    if (anno.activeTool !== 'mwLadder') return
    if (!activeLadder) return setLadderReason(NO_LADDER)
    setLadderReason('')
    const before = placingNow()
    const { placed, next: index } = ladderState(ladderSizes, placedLadderValues, before, ladderIndexRef.current)
    // Once the whole series is placed, the next click drops an EMPTY marker (no value) whose editor opens at once, for a custom value.
    if (index === -1) {
      if (!(await mw.createMark(position, [...anno.selectedIds]))) setLadderReason(NOT_SAVED)
      return
    }
    const value = ladderSizes[index]
    const placedAfter = new Set([...placed, value])
    const following = nextOpenSize(ladderSizes, placedAfter, index)
    ladderIndexRef.current = following === -1 ? index : following
    anno.setLadderActiveIndex(ladderIndexRef.current)
    setPlacing({ key: ladderKey, sizes: new Map([...before.sizes, [value, 'saving'] as const]), chosenAgain: -1 })
    if (!(await mw.createMark(position, [...anno.selectedIds], value, activeLadder.unit))) {
      // refused or failed (the error is in a toast): this size is the next one again
      if (placingRef.current.key !== ladderKey) return
      setLadderReason(NOT_SAVED)
      setPlacing({ key: ladderKey, sizes: new Map([...placingRef.current.sizes].filter(([size]) => size !== value)), chosenAgain: placed.has(value) ? index : -1 })
      ladderIndexRef.current = index
      anno.setLadderActiveIndex(index)
      return
    }

    const completionKey = `${image.id}:${activeLadder.id}`
    if (!completionAnnouncedRef.current.has(completionKey) && shouldPlaceEmptyLadderMark(ladderSizes, placedAfter)) {
      completionAnnouncedRef.current.add(completionKey)
      showToast('All marks placed.')
    }
  }, [activeLadder, anno, image.id, ladderKey, ladderSizes, mw, placedLadderValues, placingNow, setPlacing])

  const interaction = useCropCanvasInteraction(
    anno,
    mw,
    quant,
    renderScale,
    overlayRef,
    image.pixel_width,
    image.pixel_height,
    image,
    {
      placing: placingSize,
      onPlaceMark: placeLadderMark,
      onClickBesideImage: () => setLadderReason(activeLadder ? 'Click on the image' : NO_LADDER),
      moveActiveValue: moveActiveLadderValue
    }
  )

  // A mark's paired crop, side, and validity (whether its band-height falls within that crop's
  // thickness) are all recomputed fresh every render — using the LIVE-resolved crop geometry (so
  // marks visually track a crop being dragged in real time, not just after release) and each
  // mark's own live-dragged position if it's the one currently being repositioned.
  const cropCandidates: MwMarkCropCandidate[] = anno.annotations.map((a) => ({
    id: a.id,
    tool: a.tool,
    geometry: interaction.liveOverrides.get(a.id)?.geometry ?? (JSON.parse(a.geometry_json) as AnnotationGeometry)
  }))
  const markInputs = mw.marks.map((m) => ({
    id: m.id,
    position: interaction.markLiveOverrides.get(m.id) ?? { x: m.position_x, y: m.position_y }
  }))
  // Each bubble's effective label offset: a live drag override (while MwValueBubble itself is
  // being dragged) takes priority over the persisted value.
  const labelOffsets = new Map(mw.marks.map((m) => [m.id, mw.liveDragOffsets.get(m.id) ?? { x: m.label_offset_x, y: m.label_offset_y }]))
  const markAttachments = new Map(mw.marks.map((m) => [m.id, m.attached_annotation_ids]))
  const markLayout = computeMwMarkLayout(markInputs, cropCandidates, renderScale, labelOffsets, markAttachments).map((item) => {
    const mark = markInputs.find((input) => input.id === item.markId)
    // §8.4: connector validity is OR across this image's crops. Explicit attachments still decide
    // which edges are drawn; they must not make a mark red merely because another crop is out of range.
    return mark
      ? { ...item, valid: cropCandidates.some((crop) => resolveOne(mark, [crop]).valid) }
      : item
  })
  const layoutById = new Map(markLayout.map((item) => [item.markId, item]))

  useEffect(() => {
    const overlay = overlayRef.current
    if (!overlay) return
    if (overlay.width !== destWidth) overlay.width = destWidth
    if (overlay.height !== destHeight) overlay.height = destHeight
    const ctx = overlay.getContext('2d')
    if (!ctx) return

    const items: OverlayDrawState[] = anno.annotations.filter((a) => !a.is_hidden_on_current_image).map((a) => {
      const override = interaction.liveOverrides.get(a.id)
      return {
        tool: a.tool,
        geometry: override?.geometry ?? (JSON.parse(a.geometry_json) as AnnotationGeometry),
        isLocked: a.is_locked === 1,
        isOrphaned: a.is_orphaned === 1,
        isSelected: anno.selectedIds.has(a.id),
        showHandles: anno.selectedIds.size === 1 && anno.selectedIds.has(a.id) && !isViewOnlyNow() // RP-21: a package's crops cannot be resized or rotated, so no handles
      }
    })

    // §8.9.6: "Outside Quantify mode, quantification regions do not render at all" / while
    // active, ordinary crops mute and regions take over at full weight (including the live
    // drawing/handle/duplicate preview, which now belongs to whichever region is mid-gesture).
    if (anno.activeTool === 'quantify') {
      ctx.save()
      ctx.filter = MUTED_CROP_FILTER
      drawCropOverlay(ctx, destWidth, destHeight, renderScale, items, null, null, null)
      ctx.restore()

      const entryLabelByRegionId = new Map(quant.results.map((r) => [r.regionId, r.entryLabel]))
      // §8.9.13: in the combined view every layer's regions are drawn in that layer's channel colour with a `C2·3` badge,
      // the engaged layer at full strength and the rest dimmed. Single-layer view: layerInfoById is empty = the old look.
      const layerInfoById = new Map((quantLayerView?.layers ?? []).map((layer) => [layer.id, layer]))
      const toDrawItem = (r: QuantRegionRow): QuantRegionDrawItem => {
        const override = interaction.quantLiveOverrides.get(r.id)
        const layer = layerInfoById.get(r.image_id)
        return {
          id: r.id,
          tool: r.tool,
          geometry: override?.geometry ?? (JSON.parse(r.geometry_json) as AnnotationGeometry),
          role: r.role,
          // Falls back to a locally-derived label for a brand-new region drawn before its first
          // results() round-trip resolves (§8.9.7's real entryLabel, incl. "BG (C1)", needs
          // channel context this lane doesn't have — Q-DATA's results() is authoritative).
          entryLabel: layer
            ? layerBadge(layer.slot, r.role, r.entry_number)
            : entryLabelByRegionId.get(r.id) ?? (r.role === 'background' ? 'BG' : String(r.entry_number ?? '')),
          // §8.9.6 rev 168: highlight EVERY selected region, not just one.
          isSelected: quant.selectedIds.has(r.id),
          ...(layer ? { layerColor: solidChannelColor(layer.color) ?? '#ffffff', alpha: layerAlpha(layer.id, quantLayerView?.engagedId ?? null) } : {})
        }
      }
      const quantItems: QuantRegionDrawItem[] = [...quant.regions, ...(quantLayerView ? quant.otherLayerRegions : [])].map(toDrawItem)
      drawQuantOverlay(ctx, renderScale, quantItems, interaction.drawingPreview, interaction.quantDuplicateGhosts, interaction.gridPreview)
    } else {
      drawCropOverlay(ctx, destWidth, destHeight, renderScale, items, interaction.drawingPreview, interaction.duplicateGhost, interaction.gridPreview)
    }
    drawMwMarks(ctx, renderScale, markLayout)

    // Keep the instruction beside the attempted crosshair instead of sending attention to a
    // distant global toast.
    if (interaction.channelSelectionPrompt) {
      const anchor = sourceToLocal(interaction.channelSelectionPrompt, renderScale)
      const message = 'Select one or more channels first.'
      ctx.save()
      ctx.font = '12px system-ui, sans-serif'
      const width = ctx.measureText(message).width + 14
      const x = Math.max(4, Math.min(anchor.x + 12, destWidth - width - 4))
      const y = Math.max(4, Math.min(anchor.y + 12, destHeight - 28))
      ctx.fillStyle = 'rgba(30, 41, 59, 0.92)'
      ctx.fillRect(x, y, width, 24)
      ctx.fillStyle = '#ffffff'
      ctx.fillText(message, x + 7, y + 16)
      ctx.restore()
    }

    // §8.4's marquee — live dashed rectangle, same visual convention as this app's other
    // rectangle-drag gestures (drawCropOverlay's own drawingPreview dashing).
    if (interaction.markMarqueePreview) {
      const p = interaction.markMarqueePreview
      const topLeft = sourceToLocal({ x: p.x, y: p.y }, renderScale)
      const size = { x: p.width * renderScale, y: p.height * renderScale }
      ctx.save()
      ctx.strokeStyle = '#2563eb'
      ctx.lineWidth = 1.5
      ctx.setLineDash([5, 4])
      ctx.strokeRect(topLeft.x, topLeft.y, size.x, size.y)
      ctx.restore()
    }
  }, [anno.annotations, anno.selectedIds, anno.activeTool, quant.regions, quant.otherLayerRegions, quantLayerView, quant.results, quant.selectedIds, markLayout, interaction, destWidth, destHeight, renderScale, overlayRef])

  // §8.3.9: the bubble's position needs the same live-resolved geometry the draw effect above
  // uses for this same crop's entry in `items` — resolved here too (not inside that effect, since
  // the bubble is real JSX, not imperative canvas drawing) via the identical formula, so the two
  // are never computed two different ways.
  // The inspector can retain a selected region sibling after its current canvas channel has
  // been unticked. Only a row actually present on this canvas may render an on-image name bubble.
  const selected = anno.annotations.find((annotation) => annotation.id === anno.selectedId) ?? null
  const selectedLiveGeometry = selected && !selected.is_hidden_on_current_image
    ? (interaction.liveOverrides.get(selected.id)?.geometry ?? (JSON.parse(selected.geometry_json) as AnnotationGeometry))
    : null
  // The id is session-local. Watching annotation refreshes, rather than the id state itself,
  // avoids clearing this state in the interval before the creation refresh returns its new row.
  useEffect(() => {
    const trackedId = fullImageCropIdRef.current
    if (trackedId && !anno.annotations.some((annotation) => annotation.id === trackedId)) {
      fullImageCropIdRef.current = null
      setFullImageCropId(null)
    }
  }, [anno.annotations])
  const toggleFullImageCrop = (): void => {
    const trackedId = fullImageCropIdRef.current
    if (trackedId) {
      void anno.confirmDelete(trackedId).then(() => {
        fullImageCropIdRef.current = null
        setFullImageCropId(null)
      })
      return
    }
    void anno.createAnnotation('rectangle', {
      x: 0,
      y: 0,
      width: image.pixel_width,
      height: image.pixel_height,
      rotationDeg: 0
    }).then((createdId) => {
      if (!createdId) return
      fullImageCropIdRef.current = createdId
      setFullImageCropId(createdId)
    })
  }

  // Prompt 204 (TU-17): the panel opens beside the image; the old place (left edge, vertically centred) is kept when no image is on screen.
  // Prompt 212 (TU-17 AMENDED): LEFT of the image, never over it; the list narrows to fit (down to 280 px), else the panel opens below the image (ladderPanelPlacement.ts)
  const ladderRoom = Math.max(MW_LADDER_PANEL_MIN_HEIGHT, paneSize.height - 12)
  const ladderHeight = Math.min(MW_LADDER_PANEL_HEIGHT, ladderRoom)
  const oldLadderPosition = { x: Math.max(8, paneLeft + 6), y: Math.max(8, paneTop + (paneSize.height - ladderHeight) / 2) }
  const stackBox = typeof document === 'undefined' ? null : document.querySelector<HTMLElement>('.bs-image-canvas-pane .bs-image-canvas-stack')?.getBoundingClientRect() ?? null
  const ladderSpot: LadderPanelSpot | null =
    stackBox && stackBox.width > 0 && stackBox.height > 0
      ? ladderPanelSpot({
          image: { left: stackBox.left, top: stackBox.top, width: stackBox.width, height: stackBox.height },
          window: { width: window.innerWidth, height: window.innerHeight },
          panel: { width: LADDER_CHOOSER_WIDTH, height: ladderHeight } // the ladder list is wider than the window and opens from its left edge, so the spot fits both (Prompt 204, TU-17)
        })
      : null
  const ladderDefaultPosition = ladderSpot ? { x: ladderSpot.x, y: ladderSpot.y } : oldLadderPosition
  const ladderListWidth = ladderSpot ? ladderSpot.width : undefined
  const ladderMaxHeight = Math.max(MW_LADDER_PANEL_MIN_HEIGHT, Math.min(ladderRoom, ladderSpot?.maxHeight ?? Infinity))

  const closeLadderWindow = (): void => {
    anno.setLadderPanelOpen(false)
    if (anno.activeTool === 'mwLadder') anno.setActiveTool(null)
  }

  // LW-5, FX-2: the image's unit, once, in the pane's own pixels (never under the toolbar)
  const unitHeading = mwUnitHeading(
    mw.marks.flatMap((m) => {
      const layout = layoutById.get(m.id)
      if (!layout) return []
      const at = sourceToLocal(layout.bubbleWorld, renderScale)
      const offset = labelOffsets.get(m.id)
      return [{
        layout,
        x: imageStackViewportPosition.left + at.x,
        y: imageStackViewportPosition.top + at.y,
        text: mwLabelText(m, mw.imageUnit),
        valued: m.value_kda !== null,
        dragged: !!offset && (offset.x !== 0 || offset.y !== 0)
      }]
    }),
    mw.imageUnit,
    { width: paneSize.width, height: paneSize.height, top: toolbarEdge.bottom + 2 }
  )
  const inTutorial = useTutorialSession() !== null // Prompt 212: during a tour the panel always opens at its default place (a moved place is neither used nor stored)

  return (
    <div className="bs-image-canvas-pane">
      {/* §8.3 toolbar layout (rev 197): ONE overlay row — the tool selector on the left, the magnification control
          on the right (unchanged component) — so the selector wraps in a narrow pane instead of overlapping it. */}
      <div className="bs-image-canvas-overlay-row" ref={overlayRowRef}>
        <CropToolbar
          activeTool={anno.activeTool}
          onSelectTool={selectCanvasTool}
          quantDrawRole={quantSwitch.shown}
          quantDrawRoleDisabled={quantSwitchDisabled(quant.selectedIds.size)}
          onSetQuantDrawRole={onQuantSwitch}
          quantDrawTool={quant.drawShapeTool}
          onSetQuantDrawTool={quant.setDrawShapeTool}
          fullImageOn={fullImageCropId !== null}
          fullImageDisabled={fullImageCropId === null && !anno.canCreateCrop}
          onToggleFullImage={toggleFullImageCrop}
          quantRegionCount={quantRegionCount}
          useAsControl={useAsControl}
        />
        <div className="bs-image-canvas-magnification">
          <MagnificationControl zoomLevel={mag.zoomLevel} onSetZoomLevel={mag.setZoomLevel} onResetToFit={mag.resetToFit} />
        </div>
      </div>
      <div
        className="bs-image-canvas-scroll"
        data-tutorial="image-canvas"
        ref={scrollRef}
        style={{
          alignItems: destHeight > paneSize.height ? 'flex-start' : 'center',
          justifyContent: destWidth > paneSize.width ? 'flex-start' : 'center',
          cursor: interaction.cursor
        }}
        title={interaction.hoverTitle ?? undefined}
        onPointerDown={interaction.onPointerDown}
        onPointerMove={interaction.onPointerMove}
        onPointerUp={interaction.onPointerUp}
        onContextMenu={interaction.onContextMenu}
        onScroll={(event) => {
          const { scrollLeft, scrollTop } = event.currentTarget
          setScrollPosition((current) =>
            current.left === scrollLeft && current.top === scrollTop ? current : { left: scrollLeft, top: scrollTop }
          )
        }}
      >
        <div className="bs-image-canvas-stack" style={{ width: destWidth, height: destHeight, margin: 0, flexShrink: 0 }}>
          <canvas ref={canvasRef} className="bs-image-canvas" />
          <canvas
            ref={overlayRef}
            className="bs-crop-overlay-canvas"
          />
        </div>
      </div>
      {legendRows.length > 0 && (
        // Prompt 301 (DC-4): what the overlay's colours mean and how many pixels each has (rows only for classes with pixels); never exported
        <div className="bs-clip-legend" role="note" aria-label="Clipping overlay legend" data-clip-legend={JSON.stringify(legendCounts)}>
          {legendRows.map((row) => (
            <div key={row.text} className="bs-clip-legend__row">
              <span className="bs-clip-legend__swatch" style={{ background: row.colour }} aria-hidden="true" />
              {row.text}
            </div>
          ))}
        </div>
      )}
      <div
        style={{
          position: 'absolute',
          left: imageStackViewportPosition.left,
          top: imageStackViewportPosition.top,
          width: 0,
          height: 0,
          zIndex: 1,
          pointerEvents: 'none'
        }}
      >
        {selected && selectedLiveGeometry && (
          <div style={{ pointerEvents: placingSize ? 'none' : 'auto' }} /* FX-3: a click on the selected crop's name places the size too */>
            <CropNameBubble
              anno={anno}
              annotation={selected}
              geometry={selectedLiveGeometry}
              renderScale={renderScale}
              minTopAt={(localX) => (imageStackViewportPosition.left + localX < toolbarEdge.right ? toolbarEdge.bottom + 4 : 4) - imageStackViewportPosition.top}
            />
          </div>
        )}
        {unitHeading && (
          <div
            className="bs-mw-unit-heading"
            style={{ left: unitHeading.x - unitHeading.width / 2 - imageStackViewportPosition.left, top: unitHeading.y - 13 - imageStackViewportPosition.top, width: unitHeading.width, transform: `rotate(${unitHeading.rotationDeg}deg)` }}
          >
            <span className="bs-size-unit">{mw.imageUnit}</span>
          </div>
        )}
        {mw.marks.map((m) => {
          const layout = layoutById.get(m.id)
          return layout ? (
            <div key={m.id} style={{ pointerEvents: 'auto' }}>
              <MwValueBubble
                mw={mw}
                mark={m}
                layout={layout}
                allLayouts={markLayout}
                renderScale={renderScale}
                autoFocus={m.value_kda === null && mw.selectedId === m.id}
                isNew={mw.isNewMark(m.id)}
              />
            </div>
          ) : null
        })}
      </div>
      {interaction.deleteRequest && (
        <DeleteCropConfirmModal
          refCount={interaction.deleteRequest.refCount}
          count={interaction.deleteRequest.annotationIds.length}
          onCancel={interaction.dismissDeleteRequest}
          onConfirm={interaction.confirmPendingDelete}
        />
      )}
      {/* R5-CANVAS Task 1 (§8.9.7 rev 172): the SAME modal, a second instance — quant regions
          carry no downstream references (§8.9.5), so refCount is always 0 here, which already
          renders the plain "Delete this region?" / "Delete these N regions?" copy with no
          reference clause. quant.deleteRequest lives in the shared hook (not local to this
          component's own interaction state) specifically so R5-PANELS' table can open the SAME
          dialog via the SAME quant.requestDelete(ids) call — one modal, two triggers. */}
      {quant.deleteRequest && (
        <DeleteCropConfirmModal
          refCount={0}
          count={quant.deleteRequest.ids.length}
          noun="region"
          onCancel={quant.dismissDeleteRequest}
          onConfirm={() => void quant.confirmDeleteRequest()}
        />
      )}
      {/* First selection of the Ladder tool (no ladder chosen yet): ONLY the options menu. Once a ladder is chosen
          the menu goes away and the ladder window appears. */}
      {anno.ladderPanelOpen && activeLadder === null && anno.activeTool === 'mwLadder' && paneSize.width > 0 && paneSize.height > 0 && (
        <MwLadderChooser position={ladderDefaultPosition} width={ladderListWidth} imageUnit={mw.imageUnit} reason={ladderReason} onSelect={selectLadder} onClose={closeLadderWindow} />
      )}
      {anno.ladderPanelOpen && activeLadder !== null && paneSize.width > 0 && paneSize.height > 0 && (
        <MwLadderPanel
          ladder={activeLadder}
          pickerOpen={ladderPickerOpen}
          placedValues={ladder.placed}
          freshValues={new Set(placing.sizes.keys())}
          activeIndex={ladder.next}
          maxHeight={ladderMaxHeight}
          defaultPosition={ladderDefaultPosition}
          listWidth={ladderListWidth}
          imageUnit={mw.imageUnit}
          reason={anno.activeTool === 'mwLadder' ? ladderReason : 'Choose a size to go on'}
          rememberPosition={!inTutorial}
          onTogglePicker={() => setLadderPickerOpen((open) => !open)}
          onSelectLadder={selectLadder}
          onSelectValue={selectLadderValue}
          onDone={() => {
            noteTutorialLadderDone() // Prompt 212 (TU-35): the ladder tour's mark step ends on this press
            closeLadderWindow()
          }}
        />
      )}
    </div>
  )
}

export default ImageCanvas
