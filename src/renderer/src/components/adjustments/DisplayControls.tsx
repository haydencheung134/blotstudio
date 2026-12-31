import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import Stepper, { useHoverArrowStep } from '../common/Stepper'
import DisplayHistogram, { type HistogramOverlay } from './DisplayHistogram'
import { useShowDisplayDetails } from './useShowDisplayDetails'
import { useDisplaySections } from './useDisplaySections'
import { disclosureLines, GAMMA_MAX, GAMMA_MIN, type DisplayParams } from '../../../../shared/displayModel'
import { clippedReadout, GRAPH_H, OVERLAY_COLOURS, saturationBadge } from '../../../../shared/displayHistogram'
import { BC_LIMIT, brightnessDragTo, contrastDragTo, windowToBrightnessContrast } from '../../../../shared/brightnessContrast'
import { autoOptions, changedFlags, commitMax, commitMin, fieldScale, formatField, gammaFromLog, gammaToLog, GAMMA_SLIDER, GAMMA_STEPPER_STEP, maxFieldRange, minFieldRange, placeMenu, stepperStep, type AutoOption } from '../../../../shared/displayPanel'
import type { PixelFormat } from '../../../../shared/floatWindow'
import type { ImageStatsDto } from '../../../../shared/imageTypes'
import type { MixedFlags } from '../../../../shared/channelTarget'
import { DETECTOR_COUNTING_TEXT, detectorClippingLine } from '../../../../shared/detectorClipping'
import type { DetectorClippingState } from './useDetectorClipping'
import './SliderRow.css'

// §8.6B - the display-range tool shared by the Adjustments panel (a lone image) and the Channels panel strip (the targeted channels). ONE layout (DP-19, Prompt 157): every row spans
// the same content box at every strip width, nothing wraps. Rows, top to bottom (Settings > Display decides which, DP-30):
//   the file name (lone image only, DP-20) | the graph (Histogram) | Min / Max / Gamma, three equal fields (Histogram) | Gamma / Brightness / Contrast sliders (Brightness and Contrast only)
//   | ONE action row: Auto ▾, Invert icon, Clipping icon, Reset at the right end (DP-25, DP-26) | Brightness / Contrast sliders (both) | the details lines (setting).
// The numbers shown are the LIVE in-memory ones; the parent's edit session writes them (one drag = one undo step, DP-10).
export interface DisplayControlsProps {
  format: PixelFormat
  params: DisplayParams
  stats: ImageStatsDto | null
  nominalMax: number | null
  saturationValue: number | null
  // K-7 (Prompt 285): no stated value - the pixels at the file's maximum value, counted from the decoded picture (useFileMaxSaturation); null = none to show
  fileMaxSaturation?: { value: number; count: number } | null
  // Prompt 301 (DC-1 / DC-3): the detector-level clipping counted on the full-resolution samples; when given it replaces the K-7 / stated saturation line and badge
  // (`Counting…` until main answers). undefined = the old behaviour (fileMaxSaturation / the stored statistics).
  detectorClipping?: DetectorClippingState | null
  disabled: boolean
  // DP-28: the statistics / numbers shown belong to the previous target while the new ones load - shown unchanged (no collapse, no dimming) but every edit is refused until fresh
  stale?: boolean
  onChange: (partial: Partial<DisplayParams>) => void
  // DP-10 (Prompt 150): a held drag (histogram handle, slider) is one gesture: begin on press, end on release / capture lost / blur, end(true) on Escape
  onGestureBegin: () => void
  onGestureEnd: (cancel: boolean) => void
  onToggleInvert: () => void
  // §8.6B.5: Auto (any menu item) sets Min / Max and gamma 1 and writes at once
  onApplyRange: (range: { min: number; max: number }) => void
  onReset: () => void
  // the instrument window of an acquisition (`Instrument window (a - b)` in the Auto menu, only when both are set)
  instrument?: { min: number | null; max: number | null }
  // §8.6B.6: the session-only clipping overlay toggle; omitted = the control is not offered (both panels offer it since 2026-12-05: a set's overlay checks every visible channel)
  showClipping?: boolean
  onShowClipping?: (on: boolean) => void
  // DP-20: a lone image's file name (one line, ellipsis, full name in the tooltip); omitted = no header line (the Channels strip: the `Editing:` chips are the target)
  fileName?: string
  // CH-2: fields on which the targeted channels disagree; the shown value is the lead's, with a muted `mixed` marker
  mixed?: MixedFlags
  // DP-29: two or more targeted channels = their histograms overlaid on one axis
  overlays?: HistogramOverlay[]
}

const MIXED_TOOLTIP = 'The selected channels hold different values; this shows the first one. An edit sets the same value on all of them.'

// Prompt 301 (DC-3): the details lines with the detector line in place of P285's saturation line (or added after the display lines; null = no line)
const OLD_SATURATION_LINE = /^(Detector saturation: |At the file's maximum value: )/
function withDetectorLine(lines: string[], detectorLine: string | null): string[] {
  const kept = lines.filter((line) => !OLD_SATURATION_LINE.test(line))
  if (detectorLine === null || lines.length === 0) return kept
  const at = kept.findIndex((line) => line.startsWith('Non-finite pixels: '))
  return at < 0 ? [...kept, detectorLine] : [...kept.slice(0, at), detectorLine, ...kept.slice(at)]
}
function detectorTooltip(kind: string): string {
  if (kind === 'plateau') return 'The brightest value of this image forms a flat top, as when a detector clips: these pixels are likely clipped and their true intensity is unknown. Clipped bands cannot be quantified.'
  if (kind === 'file-max') return "These pixels are at the largest value the file can hold, so they are likely saturated in the scan and their true intensity is unknown. Saturated bands cannot be quantified."
  return 'These pixels reached the detector maximum, so their true intensity is unknown. Saturated bands cannot be quantified.'
}
const MixedMark = (): JSX.Element => (
  <span className="bs-display-mixed" title={MIXED_TOOLTIP}>
    mixed
  </span>
)

const ADJUSTED = 'bs-stepper-input--adjusted'

// DP-26 icons (16 x 16, currentColor): Invert = a circle half filled. Clipping (Prompt 157 follow-up, the user's design) = a line profile of pixel intensity across the position: the
// signal shows a small band that fits under the Max threshold and a large one that hits it (dashed red line, red warning band above it) and is CUT FLAT there (the red plateau); the true peak it lost is a faint dashed ghost
// above the line. Red is the overlay's own `at or above Max` colour.
function InvertIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path d="M8 2.4a5.6 5.6 0 0 0 0 11.2Z" fill="currentColor" />
    </svg>
  )
}
const rgb = (c: readonly number[]): string => `rgb(${c[0]}, ${c[1]}, ${c[2]})`
function ClippingIcon(): JSX.Element {
  const red = rgb(OVERLAY_COLOURS.high)
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <rect x="1" y="1" width="14" height="4" fill={red} opacity="0.2" />
      <path d="M1 5H15" stroke={red} strokeWidth="1" strokeDasharray="1.6 1.2" />
      <path d="M7.6 5 9.5 1.4 11.4 5" fill="none" stroke="currentColor" strokeWidth="0.9" strokeDasharray="1.1 0.9" opacity="0.55" />
      <path d="M1 13.5H1.8L3.4 9.2 5 13H6L7.6 5M11.4 5 13 13.5H15" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M7.6 5H11.4" stroke={red} strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  )
}
function ResetIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path d="M3 8a5 5 0 1 0 1.6-3.7" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M2.6 1.8v3.4h3.4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function AutoMenu({ options, disabled, onPick }: { options: AutoOption[]; disabled: boolean; onPick: (option: AutoOption) => void }): JSX.Element {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  const wrapRef = useRef<HTMLSpanElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([])
  const close = (returnFocus: boolean): void => {
    setOpen(false)
    if (returnFocus) buttonRef.current?.focus()
  }
  // measure the menu once it is in the DOM and place it (flip / shift) before the browser paints
  useLayoutEffect(() => {
    if (!open || !buttonRef.current || !menuRef.current) return
    const a = buttonRef.current.getBoundingClientRect()
    const m = menuRef.current.getBoundingClientRect()
    setPos(placeMenu(a, { width: m.width, height: m.height }, { width: window.innerWidth, height: window.innerHeight }))
  }, [open, options.length])
  useEffect(() => {
    if (!open) return
    itemRefs.current[active]?.focus()
  }, [open, active, pos])
  useEffect(() => {
    if (!open) return
    const outside = (event: MouseEvent): void => {
      const t = event.target as Node
      if (menuRef.current?.contains(t) || wrapRef.current?.contains(t)) return
      setOpen(false)
    }
    const dismiss = (): void => setOpen(false)
    window.addEventListener('mousedown', outside)
    window.addEventListener('resize', dismiss)
    return () => {
      window.removeEventListener('mousedown', outside)
      window.removeEventListener('resize', dismiss)
    }
  }, [open])
  const none = disabled || options.length === 0
  const onMenuKey = (event: React.KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close(true)
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActive((i) => (i + 1) % options.length)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((i) => (i - 1 + options.length) % options.length)
    } else if (event.key === 'Home') {
      event.preventDefault()
      setActive(0)
    } else if (event.key === 'End') {
      event.preventDefault()
      setActive(options.length - 1)
    } else if (event.key === 'Tab') {
      close(false)
    }
  }
  return (
    <span className="bs-display-auto" ref={wrapRef}>
      <button type="button" className="bs-btn bs-btn--sm bs-btn--split-main bs-adjustments-reset bs-display-auto__main" disabled={none} onClick={() => options[0] && onPick(options[0])} title={options[0]?.tooltip ? `${options[0].label}: ${options[0].tooltip}` : 'Sets Min and Max from the image so the signal fills the display.'}>
        Auto
      </button>
      <button
        ref={buttonRef}
        type="button"
        className="bs-btn bs-btn--sm bs-btn--split-arrow bs-adjustments-reset bs-display-auto__arrow"
        disabled={none}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Auto options"
        title="Auto options"
        onClick={() => {
          setPos(null)
          setActive(0)
          setOpen((o) => !o)
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' && !open) {
            event.preventDefault()
            setPos(null)
            setActive(0)
            setOpen(true)
          }
        }}
      >
        ▾
      </button>
      {open &&
        createPortal(
          <div ref={menuRef} className="bs-display-auto__menu" role="menu" aria-label="Auto options" style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden' }} onKeyDown={onMenuKey}>
            {options.map((option, index) => (
              <button
                key={option.id}
                ref={(el) => {
                  itemRefs.current[index] = el
                }}
                type="button"
                role="menuitem"
                tabIndex={index === active ? 0 : -1}
                className="bs-btn-bare bs-display-auto__item"
                title={option.tooltip}
                onClick={() => {
                  close(false)
                  onPick(option)
                }}
              >
                {option.label}
              </button>
            ))}
          </div>,
          document.body
        )}
    </span>
  )
}

function DisplayControls({ format, params, stats, nominalMax, saturationValue, fileMaxSaturation = null, detectorClipping, disabled, stale = false, onChange, onGestureBegin, onGestureEnd, onToggleInvert, onApplyRange, onReset, instrument, showClipping, onShowClipping, fileName, mixed, overlays }: DisplayControlsProps): JSX.Element {
  const showDetails = useShowDisplayDetails()
  const sections = useDisplaySections()
  const [zoom, setZoom] = useState(false)
  const [logX, setLogX] = useState(false) // 2026-12-17: a session toggle like Zoom to window - the histogram's x axis on a log scale
  // DP-28: while stale nothing acts (a typed value reverts, a click does nothing); a gesture end with no gesture open is a no-op in the session
  const change = (partial: Partial<DisplayParams>): void => {
    if (!stale) onChange(partial)
  }
  // AS-5 (Prompt 338): Auto (and Reset, which takes it back) set the numbers and the image at once; only the histogram's handles glide to the new place
  const [glide, setGlide] = useState(0)
  const glideTo = (act: () => void): void => {
    if (stale) return
    setGlide((n) => n + 1)
    act()
  }
  const begin = (): void => {
    if (!stale) onGestureBegin()
  }
  const dataRange = stats ?? { dataMin: params.min, dataMax: params.max }
  const scale = fieldScale(format, dataRange, nominalMax)
  // UI-34 (Prompt 173): the stacked arrows' step (1 raw unit for integer data, 1% of the data range for float; Gamma 0.01) - also the hover arrow keys' step, one step for both.
  // A click is begin -> one step -> end (one undo step); a hold repeats inside one begin / end (one gesture, DP-10).
  const fieldStep = stepperStep(format, dataRange)
  const endStep = (): void => onGestureEnd(false)
  const flags = changedFlags(params, stats)
  const minRange = minFieldRange(scale, params.max)
  const maxRange = maxFieldRange(scale, params.min)
  const gammaHover = useHoverArrowStep({ enabled: !disabled && !stale, min: GAMMA_MIN, max: GAMMA_MAX, step: 0.01, decimals: 2, value: params.gamma, onChange: (value) => change({ gamma: value }) })
  const options = stats ? autoOptions(format, stats, nominalMax, instrument ?? { min: null, max: null }) : []
  const readout = stats && showDetails && sections.histogram ? clippedReadout(stats, params) : null
  // K-7 (Prompt 285): a stated value keeps `Detector saturation`; without one, the count at the file's maximum value (`At the file's maximum value: ...`)
  const fileMax = saturationValue === null ? fileMaxSaturation : null
  const badge = fileMax ? saturationBadge(fileMax.count, true) : saturationBadge(stats?.nAtSaturation)
  const lineStats = fileMax && stats ? { ...stats, nAtSaturation: fileMax.count } : stats
  const oldLines = showDetails ? disclosureLines({ pixelFormat: format, min: params.min, max: params.max, gamma: params.gamma, inverted: params.inverted, nominalMax, saturationValue: fileMax ? fileMax.value : saturationValue, saturationStated: fileMax === null }, lineStats) : []
  // DC-3: the full-resolution line replaces P285's `Detector saturation: ...` / `At the file's maximum value: ...` (same place: after the display lines)
  const detectorLine = detectorClipping === undefined ? undefined : detectorClipping === null ? null : detectorClipping.status === 'counting' ? DETECTOR_COUNTING_TEXT : detectorClippingLine(detectorClipping.summary)
  const lines = detectorLine === undefined ? oldLines : withDetectorLine(oldLines, detectorLine)
  const detectorBadge = detectorClipping?.status === 'done' && detectorClipping.summary.count > 0 ? { text: detectorLine as string, tooltip: detectorTooltip(detectorClipping.summary.kind) } : null
  const shownBadge = detectorClipping === undefined ? badge : detectorBadge
  const clippingTitle = detectorClipping?.status === 'done' && detectorClipping.summary.count > 0 ? `Show clipped pixels\n${detectorLine as string}` : 'Show clipped pixels'
  const clippingDot = detectorClipping?.status === 'done' && detectorClipping.summary.count > 0
  const slidersDisabled = disabled || stats === null
  const sliderProps = { params, dataRange, epsilon: scale.epsilon, disabled: slidersDisabled, onChange: change, onGestureBegin: begin, onGestureEnd }
  const bcSliders = (['brightness', 'contrast'] as const).map((which) => <BcSlider key={which} which={which} mixed={mixed?.min === true || mixed?.max === true} {...sliderProps} />)

  return (
    <div className="bs-display-controls" data-tutorial="display-numbers">
      {fileName !== undefined && (
        <div className="bs-display-controls-head" title={fileName}>
          {fileName}
        </div>
      )}
      {sections.histogram && (
        <>
          {stats && stats.nPixels > 0 ? (
            <DisplayHistogram stats={stats} overlays={overlays} params={params} scale={scale} format={format} zoomToWindow={zoom} onToggleZoom={() => setZoom((on) => !on)} logX={logX} onToggleLogX={() => setLogX((on) => !on)} disabled={disabled} frozen={stale} onChange={change} onGestureBegin={begin} onGestureEnd={onGestureEnd} glide={glide} />
          ) : (
            // DP-28: the placeholder keeps the graph's own space, so nothing below moves when the graph arrives
            <div className="bs-display-graph-placeholder" style={{ height: GRAPH_H }}>
              {stats ? 'No finite pixels to draw.' : 'Reading the image statistics…'}
            </div>
          )}
          {readout && (
            <div className={readout.warn ? 'bs-display-orange' : 'bs-display-muted'} title="Share of the pixels at or below Min (shown black) and at or above Max (shown white)">
              {`${readout.belowText} · ${readout.aboveText}`}
            </div>
          )}
        </>
      )}
      {shownBadge && (
        <div className="bs-display-saturation" title={shownBadge.tooltip} data-detector-kind={detectorClipping?.status === 'done' ? detectorClipping.summary.kind : undefined}>
          {shownBadge.text}
        </div>
      )}
      {sections.histogram ? (
        // DP-24: three EQUAL columns filling the row; a label never widens its field
        <div className="bs-display-params" title="Raw pixel values. Values at or below Min show black; at or above Max, white.">
          <label className="bs-display-field">
            <span className="bs-display-field__label">
              Min{mixed?.min && <MixedMark />}
            </span>
            <Stepper
              value={params.min}
              min={minRange.min}
              max={minRange.max}
              step={fieldStep}
              stacked
              onHoldBegin={begin}
              onHoldEnd={endStep}
              decimals={scale.decimals}
              displayValue={formatField(params.min, format)}
              disabled={disabled}
              enableHoverArrowKeys
              onChange={(value) => {
                const next = commitMin(value, params, scale)
                if (next !== params.min) change({ min: next })
              }}
              numberClassName={flags.min ? ADJUSTED : undefined}
              ariaLabel="Min"
            />
          </label>
          <label className="bs-display-field">
            <span className="bs-display-field__label">
              Max{mixed?.max && <MixedMark />}
            </span>
            <Stepper
              value={params.max}
              min={maxRange.min}
              max={maxRange.max}
              step={fieldStep}
              stacked
              onHoldBegin={begin}
              onHoldEnd={endStep}
              decimals={scale.decimals}
              displayValue={formatField(params.max, format)}
              disabled={disabled}
              enableHoverArrowKeys
              onChange={(value) => {
                const next = commitMax(value, params, scale)
                if (next !== params.max) change({ max: next })
              }}
              numberClassName={flags.max ? ADJUSTED : undefined}
              ariaLabel="Max"
            />
          </label>
          <label className="bs-display-field" onMouseEnter={gammaHover.onMouseEnter} onMouseLeave={gammaHover.onMouseLeave}>
            <span className="bs-display-field__label">
              Gamma{mixed?.gamma && <MixedMark />}
            </span>
            <Stepper value={params.gamma} min={GAMMA_MIN} max={GAMMA_MAX} step={GAMMA_STEPPER_STEP} decimals={2} disabled={disabled} stacked onHoldBegin={begin} onHoldEnd={endStep} onChange={(value) => change({ gamma: value })} numberClassName={flags.gamma ? ADJUSTED : undefined} ariaLabel="Gamma" />
          </label>
        </div>
      ) : (
        // DP-30 Brightness and Contrast only: no graph, no Min / Max fields - Gamma, Brightness and Contrast sliders, then the action row
        <div className="bs-display-bcsliders">
          <GammaSlider params={params} mixed={mixed?.gamma === true} adjusted={flags.gamma} disabled={disabled} onChange={change} onGestureBegin={begin} onGestureEnd={onGestureEnd} />
          {bcSliders}
        </div>
      )}
      <div className="bs-display-actions">
        <AutoMenu options={options} disabled={disabled} onPick={(range) => glideTo(() => onApplyRange(range))} />
        <button
          type="button"
          className={`bs-btn bs-btn--sm bs-btn--icon bs-adjustments-reset bs-display-icon bs-display-toggle${params.inverted ? ' bs-display-toggle--on bs-btn--on' : ''}`}
          aria-pressed={params.inverted}
          aria-label="Invert"
          disabled={disabled}
          onClick={() => !stale && onToggleInvert()}
          title={mixed?.inverted ? 'Invert (mixed: the selected channels differ; this shows the first one)' : 'Invert'}
        >
          <InvertIcon />
          {mixed?.inverted && <span className="bs-display-icon__mixed" aria-hidden="true" />}
        </button>
        {onShowClipping && (
          <button
            type="button"
            className={`bs-btn bs-btn--sm bs-btn--icon bs-adjustments-reset bs-display-icon bs-display-toggle${showClipping === true ? ' bs-display-toggle--on bs-btn--on' : ''}`}
            aria-pressed={showClipping === true}
            aria-label="Show clipped pixels"
            disabled={disabled}
            onClick={() => onShowClipping(showClipping !== true)}
            title={clippingTitle}
            data-detector-clipped={clippingDot ? 'true' : undefined}
          >
            <ClippingIcon />
            {clippingDot && <span className="bs-display-icon__clipdot" aria-hidden="true" />}
          </button>
        )}
        <button type="button" className="bs-btn bs-btn--sm bs-btn--icon bs-adjustments-reset bs-display-icon bs-display-reset" disabled={disabled} onClick={() => glideTo(onReset)} aria-label="Reset Min / Max / Gamma" title="Reset Min / Max / Gamma">
          <ResetIcon />
        </button>
      </div>
      {sections.histogram && sections.brightnessContrast && <div className="bs-display-bcsliders">{bcSliders}</div>}
      {lines.length > 0 && (
        <div className="bs-display-disclosure bs-display-details" aria-live="polite">
          {lines.map((line, index) => (
            <div key={index} className={index === 0 && flags.gamma ? 'bs-display-disclosure--warning' : undefined}>
              {line}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// One persistent slider row (DP-14 / DP-18 / DP-30): the label (and an optional value read-out) in the fixed label column at the content left edge, the track to the content right edge.
// A press opens ONE display gesture (DP-10: live picture, ONE write on release / capture lost / blur, Escape cancels); the input's values during the drag are evaluated against the
// numbers the drag STARTED from. Double-click = this slider's reset value, one undo step. Keyboard steps go through the edit session's quiet period like any typed value.
function DisplaySlider({
  label,
  readout,
  readoutAdjusted,
  tick,
  min,
  max,
  step,
  value,
  disabled,
  mixed,
  params,
  onInput,
  onReset,
  onGestureBegin,
  onGestureEnd
}: {
  label: string
  readout?: string
  readoutAdjusted?: boolean
  tick: string
  min: number
  max: number
  step: number
  value: number
  disabled: boolean
  mixed: boolean
  params: DisplayParams
  onInput: (value: number, start: DisplayParams) => void
  onReset: (start: DisplayParams) => void
  onGestureBegin: () => void
  onGestureEnd: (cancel: boolean) => void
}): JSX.Element {
  const startRef = useRef<DisplayParams | null>(null)
  const gestureRef = useRef(false)
  const end = (cancel: boolean): void => {
    startRef.current = null
    if (gestureRef.current) {
      gestureRef.current = false
      onGestureEnd(cancel)
    }
  }
  return (
    <label className="bs-display-bcrow">
      <span className="bs-display-bcrow__label">
        <span className="bs-display-bcrow__name">
          {label}
          {mixed && <MixedMark />}
        </span>
        {readout !== undefined && <span className={`bs-display-bcrow__value${readoutAdjusted ? ' bs-display-orange' : ''}`}>{readout}</span>}
      </span>
      <span className="bs-display-bcrow__track">
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          aria-label={label}
          title={label}
          onPointerDown={() => {
            startRef.current = { ...params }
            if (!gestureRef.current) {
              gestureRef.current = true
              onGestureBegin()
            }
          }}
          onChange={(event) => onInput(parseFloat(event.target.value), startRef.current ?? params)}
          onDoubleClick={() => {
            onGestureBegin()
            onReset({ ...params })
            onGestureEnd(false)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') end(true)
          }}
          onPointerUp={() => end(false)}
          onPointerCancel={() => end(false)}
          onLostPointerCapture={() => end(false)}
          onKeyUp={() => (startRef.current = null)}
          onBlur={() => end(false)}
        />
        <span className="bs-display-bcrow__tick" aria-hidden="true">
          {tick}
        </span>
      </span>
    </label>
  )
}

interface SliderCommon {
  params: DisplayParams
  disabled: boolean
  mixed: boolean
  onChange: (partial: Partial<DisplayParams>) => void
  onGestureBegin: () => void
  onGestureEnd: (cancel: boolean) => void
}

// DP-14 (Prompt 151): Brightness / Contrast are DERIVED from the current window on every render (so they follow Auto, Reset, undo / redo, paste and the graph); dragging sets the window
// absolutely; while one is dragged the other axis stays where the drag started. Double-click resets THAT axis to 0 (the full-range value for it).
function BcSlider({ which, params, dataRange, epsilon, disabled, mixed, onChange, onGestureBegin, onGestureEnd }: SliderCommon & { which: 'brightness' | 'contrast'; dataRange: { dataMin: number; dataMax: number }; epsilon: number }): JSX.Element {
  const view = windowToBrightnessContrast(params, dataRange.dataMin, dataRange.dataMax)
  const windowFor = (v: number, start: { min: number; max: number }): { min: number; max: number } =>
    which === 'brightness' ? brightnessDragTo(start, v, dataRange.dataMin, dataRange.dataMax, epsilon) : contrastDragTo(start, v, dataRange.dataMin, dataRange.dataMax, epsilon)
  const apply = (v: number, start: DisplayParams): void => {
    const next = windowFor(v, start)
    onChange({ min: next.min, max: next.max })
  }
  return (
    <DisplaySlider
      label={which === 'brightness' ? 'Brightness' : 'Contrast'}
      tick="0"
      min={-BC_LIMIT}
      max={BC_LIMIT}
      step={0.005}
      value={which === 'brightness' ? view.b : view.c}
      disabled={disabled}
      mixed={mixed}
      params={params}
      onInput={apply}
      onReset={(start) => apply(0, start)}
      onGestureBegin={onGestureBegin}
      onGestureEnd={onGestureEnd}
    />
  )
}

// DP-30 (Prompt 157): the Gamma slider of the Brightness and Contrast layout - log scale with 1.00 at the exact centre (GAMMA_SLIDER: log10 of GAMMA_MIN..GAMMA_MAX), the value read-out
// beside the label, double-click = 1.00.
function GammaSlider({ params, adjusted, disabled, mixed, onChange, onGestureBegin, onGestureEnd }: SliderCommon & { adjusted: boolean }): JSX.Element {
  return (
    <DisplaySlider
      label="Gamma"
      readout={params.gamma.toFixed(2)}
      readoutAdjusted={adjusted}
      tick="1"
      min={GAMMA_SLIDER.min}
      max={GAMMA_SLIDER.max}
      step={GAMMA_SLIDER.step}
      value={gammaToLog(params.gamma)}
      disabled={disabled}
      mixed={mixed}
      params={params}
      onInput={(v) => onChange({ gamma: gammaFromLog(v) })}
      onReset={() => onChange({ gamma: 1 })}
      onGestureBegin={onGestureBegin}
      onGestureEnd={onGestureEnd}
    />
  )
}

export default DisplayControls
