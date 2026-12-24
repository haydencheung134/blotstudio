import './QuantBarGraph.css'

export interface QuantBarInput {
  regionId: string
  entryLabel: string
  value: number
  color: string
}

interface QuantBarGraphProps {
  bars: QuantBarInput[]
  size: number
  onSelectBar: (regionId: string) => void
  // §8.9.15 - the y title for the chosen Value, and the selected regions (the others are dimmed while something is selected).
  title: string
  selectedIds?: ReadonlySet<string>
}

// §8.9.8 item 11 (rev 170) — a landscape (not square) chart on purpose: it's read as "n discrete
// bars," not a curve, so it doesn't share Task 3's square/width-matched sizing rule (item 6) —
// still keyed to the same `plotSize` reference for a consistent overall footprint in the strip.
const VIEW_W = 160
const VIEW_H = 90
const MARGIN_L = 26
const MARGIN_R = 6
const MARGIN_T = 6
const MARGIN_B = 16
const PLOT_W = VIEW_W - MARGIN_L - MARGIN_R
const PLOT_H = VIEW_H - MARGIN_T - MARGIN_B

function formatTick(v: number): string {
  if (Math.abs(v) >= 1000) return v.toLocaleString(undefined, { maximumFractionDigits: 0 })
  return v.toLocaleString(undefined, { maximumFractionDigits: 1 })
}

// §8.9.8 item 11 — the vertical bar graph beneath the profile plots (listed or stacked, doesn't
// matter which): Background Subtracted Value per Signal region, Entry on X. A visible zero axis
// with negative bars hanging below it, unclamped — a negative value is real diagnostic
// information (§8.9.1), never floored to zero or hidden.
function QuantBarGraph({ bars, size, onSelectBar, title, selectedIds }: QuantBarGraphProps): JSX.Element {
  const height = size * (VIEW_H / VIEW_W)
  const topMax = Math.max(0, ...bars.map((b) => b.value)) * 1.15 || 1
  const botMax = Math.max(0, ...bars.map((b) => -b.value)) * 1.15 || 1
  const zeroY = MARGIN_T + (PLOT_H * topMax) / (topMax + botMax)
  const topSpan = zeroY - MARGIN_T
  const botSpan = MARGIN_T + PLOT_H - zeroY

  const slot = bars.length > 0 ? PLOT_W / bars.length : PLOT_W
  const barWidth = Math.max(2, slot * 0.6)

  const yTop = topMax > 0 ? zeroY - topSpan : zeroY
  const yBottom = botMax > 0 ? zeroY + botSpan : zeroY

  return (
    <div className="bs-quant-bargraph" style={{ width: size }}>
      <div className="bs-profile-plot__label">{title}</div>
      <svg viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} width={size} height={height} className="bs-profile-plot__svg" role="img" aria-label={`${title} by entry`}>
        {/* Y axis + a couple of reference ticks. */}
        <line x1={MARGIN_L} y1={yTop} x2={MARGIN_L} y2={yBottom} className="bs-profile-plot__axis" />
        {[topMax / 1.15, 0, -(botMax / 1.15)].map((t) => {
          const y = t >= 0 ? zeroY - (t / (topMax || 1)) * topSpan : zeroY + (-t / (botMax || 1)) * botSpan
          return (
            <g key={`t${t}`}>
              <line x1={MARGIN_L - 2} y1={y} x2={MARGIN_L} y2={y} className="bs-profile-plot__axis" />
              <text x={MARGIN_L - 4} y={y + 2.5} className="bs-profile-plot__tick bs-profile-plot__tick--y">
                {formatTick(t)}
              </text>
            </g>
          )
        })}
        {/* the visible zero axis — deliberately its own more prominent line, not just another tick,
            since it's the ground every bar (positive or negative) is read against. */}
        <line x1={MARGIN_L} y1={zeroY} x2={MARGIN_L + PLOT_W} y2={zeroY} className="bs-quant-bargraph__zero-axis" />

        {bars.map((b, i) => {
          const x = MARGIN_L + i * slot + (slot - barWidth) / 2
          const positive = b.value >= 0
          const magnitude = positive ? topSpan * (topMax > 0 ? b.value / topMax : 0) : botSpan * (botMax > 0 ? -b.value / botMax : 0)
          const y = positive ? zeroY - magnitude : zeroY
          return (
            <g key={b.regionId} className="bs-quant-bargraph__bar-group" onClick={() => onSelectBar(b.regionId)}>
              <rect x={x} y={y} width={barWidth} height={Math.max(0, magnitude)} fill={b.color} opacity={selectedIds && selectedIds.size > 0 && !selectedIds.has(b.regionId) ? 0.4 : 1}>
                <title>{`Entry ${b.entryLabel}: ${b.value}`}</title>
              </rect>
              <text x={x + barWidth / 2} y={VIEW_H - 3} className="bs-profile-plot__tick bs-profile-plot__tick--x">
                {b.entryLabel}
              </text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}

export default QuantBarGraph
