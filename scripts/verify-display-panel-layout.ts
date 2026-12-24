// Prompt 157 (DP-19..DP-29) - the ONE display-panel layout, PURE: the plot vs the handle overhang (inset only by what the padding cannot hold, equal on both sides, a handle never closer
// than 2 px to the strip border), equal Min / Max / Gamma columns filling the row, the action row fitting from 240 px, axis labels fitting at 240-640 px, the rounded triangle glyphs,
// the combined graph's shared axis and per-channel columns, the Gamma slider's log mapping and the statistics hand-over (no empty state between two loaded targets).
// Prints the after-geometry table for the report. Plain node.   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-display-panel-layout.js
import { readFileSync } from 'node:fs'
import { ACTION_ROW, BORDER_CLEAR, DISPLAY_CONTENT_PAD, FIELD_GAP, INSPECTOR_CHROME, actionRowMinWidth, contentMargins, contentWidthForStrip, fieldColumns, histogramGeometry } from '../src/shared/displayLayout'
import { GAMMA_KNOB_R, HANDLE_GLYPH, HANDLE_OUTLINE, glyphPath, handleOverhang, roundedPolygonPath, trianglePoints } from '../src/shared/histogramHandles'
import { AXIS_MIN_GAP, GRAPH_H, HISTOGRAM_LAYOUT, fitAxisTicks, histogramColumns, overlayColumns, overlayRange, type HistogramStats } from '../src/shared/displayHistogram'
import { GAMMA_SLIDER, gammaFromLog, gammaToLog } from '../src/shared/displayPanel'
import { GAMMA_MAX, GAMMA_MIN } from '../src/shared/displayModel'
import { isFresh, nextShown, sameIds, type Shown, type StatsLike } from '../src/shared/statsTransition'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const near = (a: number, b: number, eps = 1e-9): boolean => Math.abs(a - b) <= eps

// ---------------------------------------------------------------- DP-21: the plot and the handle overhang
const overhang = handleOverhang()
assert(overhang === HANDLE_GLYPH.w + HANDLE_OUTLINE && overhang > GAMMA_KNOB_R, 'the overhang at an axis end is the Min / Max triangle width plus its outline (the knob is smaller)')
const rows: string[] = []
for (const strip of [240, 300, 360, 480, 640]) {
  const content = contentWidthForStrip(strip)
  const geo = histogramGeometry(content)
  // in content coordinates: the plot runs [inset, content - inset]; the svg runs [-bleed, content + bleed]
  assert(geo.inset === Math.max(0, overhang - (DISPLAY_CONTENT_PAD - BORDER_CLEAR)), `${strip}px: the plot is inset only by what the padding cannot hold`)
  assert(near(geo.plotWidth, content - 2 * geo.inset) && near(geo.plotX, geo.bleed + geo.inset) && near(geo.svgWidth, content + 2 * geo.bleed), `${strip}px: the inset is equal on both sides`)
  const minGlyphLeft = geo.inset - overhang // Min at the left end of the axis
  const maxGlyphRight = content - geo.inset + overhang // Max at the right end
  assert(minGlyphLeft >= -(DISPLAY_CONTENT_PAD - BORDER_CLEAR) - 1e-9 && maxGlyphRight <= content + DISPLAY_CONTENT_PAD - BORDER_CLEAR + 1e-9, `${strip}px: the end handles stay at least ${BORDER_CLEAR} px clear of the strip border`)
  assert(minGlyphLeft >= -geo.bleed - 1e-9 && maxGlyphRight <= content + geo.bleed + 1e-9, `${strip}px: the end handles are inside the svg (drawn, not clipped)`)
  // DP-24: three equal columns filling the content width
  const fields = fieldColumns(content)
  assert(near(3 * fields.width + 2 * FIELD_GAP, content) && fields.lefts.every((l, i) => near(l, i * (fields.width + FIELD_GAP))), `${strip}px: Min / Max / Gamma are equal and fill the row`)
  assert(fields.width >= 55, `${strip}px: each field is wide enough for a 5-digit value (${fields.width.toFixed(1)} px)`)
  // DP-25: the action row fits on one line (lone image with Clipping; the Channels strip without)
  assert(actionRowMinWidth(true) <= content && actionRowMinWidth(false) <= content, `${strip}px: the action row never wraps (${actionRowMinWidth(true)} <= ${content})`)
  // DP-16: axis labels fit inside the content, never overlapping
  for (const [lo, hi, format] of [[0, 65535, 'ushort'], [0, 255, 'uchar'], [-12.5, 480.25, 'float'], [0, 1.2e6, 'float']] as const) {
    const ticks = fitAxisTicks(lo, hi, format, geo.plotWidth, geo.inset)
    assert(ticks.length >= 1, `${strip}px: at least one label`)
    ticks.forEach((t, i) => {
      assert(t.x - t.width / 2 >= -1e-9 && t.x + t.width / 2 <= content + 1e-9, `${strip}px: label ${t.label} inside the content`)
      if (i > 0) assert(t.x - t.width / 2 - (ticks[i - 1].x + ticks[i - 1].width / 2) >= AXIS_MIN_GAP - 1e-9, `${strip}px: labels ${ticks[i - 1].label} / ${t.label} do not overlap`)
    })
  }
  rows.push(`| ${strip} | ${content} | ${geo.plotWidth} (inset ${geo.inset}) | 3 x ${fields.width.toFixed(1)} | ${actionRowMinWidth(true)} / ${actionRowMinWidth(false)} | ${fitAxisTicks(0, 65535, 'ushort', geo.plotWidth, geo.inset).length} |`)
}
// a small enough overhang fits in the padding: no inset at all
assert(histogramGeometry(300, 8).inset === 0 && histogramGeometry(300, 8).plotWidth === 300, 'an overhang the padding holds leaves the plot at the full content width')
assert(histogramGeometry(300, 20).inset === 10, 'a larger overhang insets the plot by exactly the difference')
assert(ACTION_ROW.height === 24, 'one height for every action button')
assert(GRAPH_H === HISTOGRAM_LAYOUT.ZOOM_ROW_H + HISTOGRAM_LAYOUT.PLOT_H + HISTOGRAM_LAYOUT.HANDLE_H + HISTOGRAM_LAYOUT.TICK_H, 'the placeholder reserves the whole graph block')

// ---------------------------------------------------------------- DP-22: the rounded right triangles
{
  const [a, b, c] = trianglePoints('min', 100, 50)
  assert(a[0] === 100 && b[0] === 100 && c[0] === 100 - HANDLE_GLYPH.w && b[1] - a[1] === HANDLE_GLYPH.h, 'Min: the vertical side on the value line, leaning left')
  assert(trianglePoints('max', 100, 50)[2][0] === 100 + HANDLE_GLYPH.w, 'Max leans right')
  const d = glyphPath('min', 100, 50)
  assert(/^M[\d. ]+Q/.test(d) && d.endsWith('Z') && (d.match(/Q/g) ?? []).length === 3, 'a closed path with three rounded corners')
  const nums = (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number)
  const xs = nums.filter((_, i) => i % 2 === 0)
  const ys = nums.filter((_, i) => i % 2 === 1)
  assert(Math.min(...xs) >= 100 - HANDLE_GLYPH.w && Math.max(...xs) <= 100 && Math.min(...ys) >= 50 && Math.max(...ys) <= 50 + HANDLE_GLYPH.h, 'the rounded glyph stays inside the triangle box')
  assert(roundedPolygonPath([[0, 0], [0, 2], [2, 2]], 5).length > 0, 'a radius larger than the sides is clamped (no NaN)')
  assert(!/NaN/.test(roundedPolygonPath([[0, 0], [0, 2], [2, 2]], 5)), 'no NaN in a clamped path')
}

// ---------------------------------------------------------------- DP-29: the combined graph
function stats(dataMin: number, dataMax: number, bins: number[], nPixels = 1000): HistogramStats {
  return { dataMin, dataMax, histLo: dataMin, histHi: dataMax, histBins: bins, nPixels }
}
{
  const a = stats(100, 1000, [5, 50, 500, 50])
  const b = stats(0, 4000, [9000, 10, 10, 1, 0, 0, 0, 1])
  const params = { min: 200, max: 3000 }
  const range = overlayRange([a, b], params, false)
  assert(range.lo === 0 && range.hi === 4000, 'the shared axis is the union of the data ranges')
  assert(overlayRange([a], { min: 50, max: 5000 }, false).hi === 5000 && overlayRange([a], { min: 50, max: 5000 }, false).lo === 50, 'the lead window outside the data stays on the axis')
  const zoom = overlayRange([a, b], params, true)
  assert(near(zoom.lo, 200 - 280) && near(zoom.hi, 3000 + 280), 'Zoom to window: the lead window +-10% on the shared axis')
  const cols = overlayColumns([a, b], params, { zoomToWindow: false })
  assert(cols.series.length === 2 && cols.series.every((s) => s.length === 256), 'one column set per channel, 256 columns each')
  assert(cols.series.every((s) => near(Math.max(...s), 1)), 'each channel is normalised to its own peak')
  const aCols = cols.series[0]
  assert(aCols.slice(0, Math.floor(256 * 100 / 4000) - 1).every((h) => h === 0) && aCols.slice(Math.ceil(256 * 1000 / 4000) + 1).every((h) => h === 0), 'a channel is drawn only over its own data range on the shared axis')
  // one series = exactly today's single histogram
  const one = overlayColumns([a], params, { zoomToWindow: false })
  const single = histogramColumns(a, params, { zoomToWindow: false, logY: true })
  assert(one.lo === single.lo && one.hi === single.hi && one.series[0].every((h, i) => near(h, single.heights[i])), 'one channel: identical to histogramColumns')
}

// ---------------------------------------------------------------- DP-30: the Gamma slider's log mapping
{
  assert(gammaFromLog((GAMMA_SLIDER.min + GAMMA_SLIDER.max) / 2) === 1, '1.00 is the exact centre')
  assert(gammaFromLog(GAMMA_SLIDER.min) === GAMMA_MIN && gammaFromLog(GAMMA_SLIDER.max) === GAMMA_MAX, 'the ends are GAMMA_MIN and GAMMA_MAX')
  for (let g = GAMMA_MIN; g <= GAMMA_MAX + 1e-9; g = Math.round((g + 0.01) * 100) / 100) assert(gammaFromLog(gammaToLog(g)) === Math.round(g * 100) / 100, `round trip ${g.toFixed(2)}`)
  assert(near(gammaToLog(2) + gammaToLog(0.5), 0), 'log scale: 2 and 0.5 are symmetric about the centre')
}

// ---------------------------------------------------------------- DP-28: the statistics hand-over
{
  const s = (id: string, hash = 'h'): StatsLike => ({ imageId: id, sourceHash: hash })
  let shown: Shown<StatsLike> | null = null
  shown = nextShown(shown, ['A'], [s('A')])
  assert(isFresh(shown, ['A']), 'A loaded and fresh')
  // switch to B: until B arrives, what is shown is STILL A (never empty), and not fresh
  assert(shown !== null && !isFresh(shown, ['B']) && shown.ids[0] === 'A', 'requesting B keeps A shown (no empty state), marked stale')
  const beforeB = shown
  shown = nextShown(shown, ['B', 'C'], [s('B'), s('C')])
  assert(shown !== beforeB && isFresh(shown, ['B', 'C']) && shown.stats.length === 2, 'B + C replace A in one step once both have arrived')
  const again = nextShown(shown, ['B', 'C'], [s('B'), s('C')])
  assert(again === shown, 'a refetch that found nothing new keeps the identity (no redraw)')
  const replaced = nextShown(shown, ['B', 'C'], [s('B', 'h2'), s('C')])
  assert(replaced !== shown && replaced.stats[0]?.sourceHash === 'h2' && replaced.stats[1] === shown.stats[1], 'Replace image: the new picture swaps in, the unchanged channel keeps its entry')
  const failed = nextShown(replaced, ['D'], [null])
  assert(failed.stats[0] === null && isFresh(failed, ['D']), 'a failed load is null in its slot (the panel shows its placeholder in the graph space)')
  assert(!isFresh(null, ['A']) && !isFresh(failed, []) && sameIds(['a', 'b'], ['a', 'b']) && !sameIds(['a', 'b'], ['b', 'a']), 'fresh needs the same ids in the same order')
}

// ---------------------------------------------------------------- follow-up (2026-12-05): equal margins, the warning under the controls, the clipping icon
{
  const m = contentMargins()
  assert(m.left === m.right && m.left === 20, `the content starts and ends the same distance from the strip's edges (${m.left} / ${m.right})`)
  const appCss = readFileSync('src/renderer/src/App.css', 'utf8')
  assert(/scrollbar-gutter: stable both-edges/.test(appCss) && /\.bs-inspector-stack::-webkit-scrollbar \{\s*width: (\d+)px/.exec(appCss)?.[1] === String(INSPECTOR_CHROME.gutter), 'the inspector reserves its (thin) scrollbar gutter on both edges, the width the layout assumes')
  const panel = readFileSync('src/renderer/src/components/channels/ChannelsPanel.tsx', 'utf8')
  assert(panel.indexOf('different Invert settings') > panel.indexOf('<DisplayControls'), 'the mixed-Invert warning sits under all the display controls, not above the graph')
  const ctl = readFileSync('src/renderer/src/components/adjustments/DisplayControls.tsx', 'utf8')
  const icon = ctl.slice(ctl.indexOf('function ClippingIcon'), ctl.indexOf('function ResetIcon'))
  assert(/OVERLAY_COLOURS\.high/.test(icon) && /strokeDasharray/.test(icon) && /H11\.4" stroke=\{red\}/.test(icon), 'Clipping icon: an intensity profile cut flat (red plateau) at a dashed threshold, the lost peak as a dashed ghost')
}

console.log('after-geometry (strip | content | plot | fields | action row lone / channels | labels for 0-65,535):')
for (const row of rows) console.log(row)
console.log('verify-display-panel-layout: all checks passed')
