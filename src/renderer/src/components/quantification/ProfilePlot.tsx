import { useId, useMemo } from 'react'
import './ProfilePlot.css'

export interface ProfileCurveInput {
  regionId: string
  entryLabel: string
  color: string
  // null = fetch for this region still in flight — rendered as if absent, never as a flat/zero line.
  values: number[] | null
}

interface ProfilePlotProps {
  label: string
  curves: ProfileCurveInput[]
  // Channel's Background meanPerPixel, or null when that channel has no Background region yet
  // (§8.9.4), or when a stacked multi-channel selection makes one baseline meaningless (§8.9.8
  // item 9 — the caller decides that; this component just draws whatever it's given, or nothing).
  backgroundMean: number | null
  onSelectCurve: (regionId: string) => void
  // §8.9.8 item 6 (rev 169) — square, side length in px, measured by the caller from the Quant
  // Invert card's rendered width. Falls back to a sane default only so the component never
  // divides by zero before the caller's ResizeObserver produces a first real measurement.
  size: number
  // §8.9.8 item 7 (rev 169) — the across-width (Y) plot: X becomes intensity, Y becomes position.
  // Every drawn primitive (curve, area, baseline, hatch, axes, ticks) goes through the single
  // `project()` below, so this one flag is the only thing that decides orientation anywhere —
  // deliberately, so a transposed curve can't end up paired with un-transposed shading.
  transpose?: boolean
}

// Square logical viewBox regardless of the caller's pixel size (the <svg> just scales it via
// width/height) — margins are also in these units.
const VIEW = 100
const MARGIN_L = 22
const MARGIN_R = 6
const MARGIN_T = 6
const MARGIN_B = 14
const PLOT_W = VIEW - MARGIN_L - MARGIN_R
// Prompt 193: the transposed plot (Across width) has its VALUE numbers along the TOP edge (the value axis runs left to right there), so it gets the tall margin on top (the numbers sit above the
// axis line, off the plot and its curves) and the short one at the bottom; before, the numbers were drawn on the plot's top edge
const MARGIN_T_TRANSPOSED = 14

function niceTicks(max: number, count: number): number[] {
  if (max <= 0) return [0]
  const ticks: number[] = []
  for (let i = 0; i < count; i++) ticks.push((max * i) / (count - 1))
  return ticks
}

function formatTick(v: number): string {
  if (Math.abs(v) >= 1000) return v.toLocaleString(undefined, { maximumFractionDigits: 0 })
  return v.toLocaleString(undefined, { maximumFractionDigits: 1 })
}

// §8.9.8 item 10 (rev 172) — the area fill's opacity, single-curve vs. stacked, kept as one pair
// (not two separate magic numbers) so the relationship between them — stacked is HALF the
// single-curve weight, because stacked fills overlap and accumulate — stays visible wherever
// either value is read or changed. This value has moved four times across revisions already.
const AREA_FILL_OPACITY = { single: 0.14, stacked: 0.14 / 2 }

// §8.9.8 item 2 — two-tone shading, only meaningful for a single background mean: stacked curves
// spanning more than one channel have no single valid baseline (item 9), and the caller signals
// that by passing backgroundMean={null} rather than this component guessing from curve count.
function ProfilePlot({ label, curves, backgroundMean, onSelectCurve, size, transpose = false }: ProfilePlotProps): JSX.Element {
  const hatchId = useId()
  const marginT = transpose ? MARGIN_T_TRANSPOSED : MARGIN_T
  const plotH = VIEW - marginT - (transpose ? MARGIN_T : MARGIN_B)
  const loaded = curves.filter((c) => c.values !== null) as Array<ProfileCurveInput & { values: number[] }>

  const { posMax, valMax } = useMemo(() => {
    let pm = 0
    let vm = 0
    for (const c of loaded) {
      pm = Math.max(pm, c.values.length - 1)
      for (const v of c.values) vm = Math.max(vm, v)
    }
    if (backgroundMean !== null) vm = Math.max(vm, backgroundMean)
    return { posMax: pm, valMax: vm * 1.08 || 1 }
  }, [loaded, backgroundMean])

  // The one seam every drawn primitive shares: logical (position-along-axis, effective-value) ->
  // screen (x, y). Un-transposed: position -> screen X, value -> screen Y (zero at the bottom).
  // Transposed: value -> screen X (zero at the left), position -> screen Y. Nothing downstream
  // ever computes a screen coordinate any other way, so the curve, its fill, the baseline and the
  // hatch band always rotate together.
  const project = (position: number, value: number): [number, number] => {
    const posT = marginT + (posMax > 0 ? (position / posMax) * plotH : 0)
    const valX = MARGIN_L + (valMax > 0 ? (value / valMax) * PLOT_W : 0)
    const posX = MARGIN_L + (posMax > 0 ? (position / posMax) * PLOT_W : 0)
    const valY = marginT + plotH - (valMax > 0 ? (value / valMax) * plotH : 0)
    return transpose ? [valX, posT] : [posX, valY]
  }

  const pointsFor = (values: number[]): string => values.map((v, i) => project(i, v).map((n) => n.toFixed(2)).join(',')).join(' ')

  const posTicks = niceTicks(posMax, 3)
  const valTicks = niceTicks(valMax / 1.08 || 1, 3)

  const zeroA = project(0, 0)
  const baselineA = backgroundMean !== null ? project(0, backgroundMean) : null
  const baselineB = backgroundMean !== null ? project(posMax, backgroundMean) : null

  if (curves.length === 0) {
    return (
      <div className="bs-profile-plot" style={{ width: size, height: size }}>
        <div className="bs-profile-plot__label">{label}</div>
        <div className="bs-profile-plot__placeholder">No region selected</div>
      </div>
    )
  }
  if (loaded.length === 0) {
    return (
      <div className="bs-profile-plot" style={{ width: size, height: size }}>
        <div className="bs-profile-plot__label">{label}</div>
        <div className="bs-profile-plot__placeholder" />
      </div>
    )
  }

  let hatchRect: { x: number; y: number; width: number; height: number } | null = null
  if (baselineA && baselineB) {
    const xs = [zeroA[0], baselineA[0], baselineB[0]]
    const ys = [zeroA[1], baselineA[1], baselineB[1]]
    hatchRect = { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) }
  }

  return (
    <div className="bs-profile-plot" style={{ width: size }}>
      <div className="bs-profile-plot__label">{label}</div>
      <svg
        viewBox={`0 0 ${VIEW} ${VIEW}`}
        width={size}
        height={size}
        className="bs-profile-plot__svg"
        role="img"
        aria-label={`${label} intensity profile`}
      >
        <defs>
          <pattern id={hatchId} patternUnits="userSpaceOnUse" width="4" height="4" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="4" stroke="var(--bs-text-muted, #6b7280)" strokeWidth="1" />
          </pattern>
        </defs>

        {/* axes: the position axis (value=0, position 0..posMax) and the value axis (position=0,
            value 0..valMax) — both routed through project(), so they rotate with everything else. */}
        <line x1={project(0, 0)[0]} y1={project(0, 0)[1]} x2={project(posMax, 0)[0]} y2={project(posMax, 0)[1]} className="bs-profile-plot__axis" />
        <line x1={project(0, 0)[0]} y1={project(0, 0)[1]} x2={project(0, valMax)[0]} y2={project(0, valMax)[1]} className="bs-profile-plot__axis" />
        {valTicks.map((t) => {
          const [x, y] = project(0, t)
          return (
            <g key={`v${t}`}>
              <line
                x1={transpose ? x : x - 2}
                y1={transpose ? y - 2 : y}
                x2={x}
                y2={y}
                className="bs-profile-plot__axis"
              />
              <text
                x={transpose ? x : x - 4}
                y={transpose ? y - 3 : y + 2.5}
                className={`bs-profile-plot__tick ${transpose ? 'bs-profile-plot__tick--x' : 'bs-profile-plot__tick--y'}`}
              >
                {formatTick(t)}
              </text>
            </g>
          )
        })}
        {posTicks.map((t) => {
          const [x, y] = project(t, 0)
          return (
            <g key={`p${t}`}>
              <line
                x1={x}
                y1={transpose ? y : y}
                x2={transpose ? x - 2 : x}
                y2={transpose ? y : y + 2}
                className="bs-profile-plot__axis"
              />
              <text
                x={transpose ? x - 4 : x}
                y={transpose ? y + 2.5 : VIEW - 3}
                className={`bs-profile-plot__tick ${transpose ? 'bs-profile-plot__tick--y' : 'bs-profile-plot__tick--x'}`}
              >
                {formatTick(t)}
              </text>
            </g>
          )
        })}

        {/* shading: solid raw-area fill under each curve down to zero (§8.9.8 item 2), one per
            curve in that curve's own colour so overlapping areas stay distinguishable. rev 172 —
            stacked mode (>1 curve) draws it too, now at half the single-curve opacity: several
            overlapping faint fills already read near single weight where curves cross, so full
            opacity there would obscure the lines. Single-curve mode is unchanged at full opacity. */}
        {loaded.map((c) => (
          <polygon
            key={`area-${c.regionId}`}
            points={`${zeroA.join(',')} ${pointsFor(c.values)} ${project(c.values.length - 1, 0).join(',')}`}
            className="bs-profile-plot__area"
            style={{ fill: c.color, opacity: curves.length === 1 ? AREA_FILL_OPACITY.single : AREA_FILL_OPACITY.stacked }}
          />
        ))}
        {hatchRect && <rect x={hatchRect.x} y={hatchRect.y} width={hatchRect.width} height={hatchRect.height} fill={`url(#${hatchId})`} />}
        {baselineA && baselineB && (
          <line x1={baselineA[0]} y1={baselineA[1]} x2={baselineB[0]} y2={baselineB[1]} className="bs-profile-plot__baseline" />
        )}

        {/* curves: a thin visible line plus a wide transparent hit-stroke for click-to-select
            (§8.9.8 item 5) — matters most in stacked mode, where lines overlap. */}
        {loaded.map((c) => (
          <g key={c.regionId}>
            <polyline points={pointsFor(c.values)} fill="none" stroke={c.color} strokeWidth="1.4" vectorEffect="non-scaling-stroke" />
            <polyline
              points={pointsFor(c.values)}
              fill="none"
              stroke="transparent"
              strokeWidth="6"
              className="bs-profile-plot__hit"
              onClick={() => onSelectCurve(c.regionId)}
            >
              <title>{c.entryLabel}</title>
            </polyline>
          </g>
        ))}
      </svg>
      {curves.length > 1 && (
        <div className="bs-profile-plot__legend">
          {curves.map((c) => (
            <button key={c.regionId} type="button" className="bs-btn-bare bs-profile-plot__legend-item" onClick={() => onSelectCurve(c.regionId)}>
              <span className="bs-profile-plot__legend-swatch" style={{ background: c.color }} />
              {c.entryLabel}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export default ProfilePlot
