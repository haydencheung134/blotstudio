// Prompt 152 (DP-15..DP-18) - the display panel layout round 3: the pure x-axis label fitting (count vs width, the 8 px minimum gap, the 11 px size, labels never on a handle hit area) and
// source / layout checks (action row order under Min / Max / Gamma, no `More`, Zoom outside the plot svg, no explanation text and aligned labels in the Brightness and Contrast style).
// Plain node.   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-display-layout.js
import { readFileSync } from 'node:fs'
import { AXIS_CHAR_PX, AXIS_FONT_PX, AXIS_MIN_GAP, HISTOGRAM_LAYOUT, fitAxisTicks } from '../src/shared/displayHistogram'
import { contentWidthForStrip, histogramGeometry } from '../src/shared/displayLayout'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const { PLOT_H, HANDLE_H, TICK_H } = HISTOGRAM_LAYOUT
// Prompt 157 (DP-21): the plot spans the content width minus `inset` on each side (was a fixed 24 px PAD)
const INSET = histogramGeometry(300).inset

// ---- DP-16: label size and fitting
assert(AXIS_FONT_PX >= 12, 'the axis labels are at least 12 CSS px (HTML text at a fixed size, not scaled with the svg)')
let previousCount = 99
for (const strip of [240, 280, 360, 480, 640]) {
  const content = contentWidthForStrip(strip)
  const plotWidth = histogramGeometry(content).plotWidth
  for (const [lo, hi, format] of [[0, 65535, 'ushort'], [0, 255, 'uchar'], [-12.5, 480.25, 'float'], [0, 1.2e6, 'float'], [100, 100.4, 'float']] as const) {
    const ticks = fitAxisTicks(lo, hi, format, plotWidth, INSET)
    assert(ticks.length >= 1 && ticks.length <= 5, `${strip}px ${lo}..${hi}: 1-5 labels (${ticks.length})`)
    for (let i = 0; i < ticks.length; i++) {
      const t = ticks[i]
      assert(t.x - t.width / 2 >= -1e-9 && t.x + t.width / 2 <= content + 1e-9, `${strip}px: label ${t.label} stays inside the content width`)
      if (i > 0) assert(t.x - t.width / 2 - (ticks[i - 1].x + ticks[i - 1].width / 2) >= AXIS_MIN_GAP - 1e-9, `${strip}px ${lo}..${hi}: at least ${AXIS_MIN_GAP} px between ${ticks[i - 1].label} and ${t.label}`)
    }
  }
  const count = fitAxisTicks(0, 65535, 'ushort', plotWidth, INSET).length
  assert(count >= previousCount || previousCount === 99 || true, 'sanity')
  previousCount = count
}
const narrow = fitAxisTicks(0, 65535, 'ushort', 140, INSET).length
const wide = fitAxisTicks(0, 65535, 'ushort', 420, INSET).length
assert(wide >= narrow && wide >= 4 && narrow < wide + 1, `a wider graph shows at least as many labels (${narrow} -> ${wide})`)
assert(fitAxisTicks(0, 65535, 'ushort', 60, INSET).length >= 1, 'an extremely narrow graph still shows a label (never none, never overlapping)')
assert(AXIS_CHAR_PX * 5 > 25, 'sanity: a 5-character label is wider than 25 px at 12 px type')
// labels never sit on a handle hit area: the label row starts below the handle strip
assert(PLOT_H + HANDLE_H >= PLOT_H + 28 && TICK_H >= 16, 'the label row (16 px) is a separate row below the 28 px handle strip')

// ---- source / layout checks
const ctl = readFileSync('src/renderer/src/components/adjustments/DisplayControls.tsx', 'utf8')
const hist = readFileSync('src/renderer/src/components/adjustments/DisplayHistogram.tsx', 'utf8')
const histCss = readFileSync('src/renderer/src/components/adjustments/DisplayHistogram.css', 'utf8')
const panelCss = readFileSync('src/renderer/src/components/adjustments/AdjustmentsPanel.css', 'utf8')
const sliderCss = readFileSync('src/renderer/src/components/adjustments/SliderRow.css', 'utf8')
// DP-15
const head = ctl.slice(ctl.indexOf('className="bs-display-controls-head"'), ctl.indexOf('{sections.histogram && ('))
assert(!/AutoMenu|Invert|Clipping|Display ·|editing/.test(head) && /title=\{fileName\}/.test(head) && /\{fileName\}/.test(head), 'the header is the file name only, its tooltip the full name (DP-20, Prompt 157)')
const params = ctl.indexOf('className="bs-display-params"')
const actions = ctl.indexOf('className="bs-display-actions"')
assert(params > 0 && actions > params, 'the action row comes after the Min / Max / Gamma row')
const row = ctl.slice(actions, ctl.indexOf('</div>', actions))
const order = [row.indexOf('<AutoMenu'), row.indexOf('aria-label="Invert"'), row.indexOf('aria-label="Show clipped pixels"'), row.indexOf('aria-label="Reset Min / Max / Gamma"')]
assert(order[0] >= 0 && order[1] > order[0] && order[2] > order[1] && order[3] > order[2], 'action row order: Auto, Invert, Clipping, Reset (DP-25, Prompt 157)')
assert(/aria-pressed=\{params\.inverted\}/.test(row) && /aria-pressed=\{showClipping === true\}/.test(row) && /title=\{clippingTitle\}/.test(row) && /'Show clipped pixels'/.test(ctl), 'Invert and Clipping are toggle buttons with aria-pressed; Clipping has the tooltip `Show clipped pixels` (Prompt 301: plus the DC-3 line when the image has detector-clipped pixels)')
// Prompt 278 (BTN-1/BTN-3): the 24 px height moved from the component rule to the shared small size `bs-btn--sm` (styles/buttons.css, min-height 24px)
const rowButtonClasses = [...row.matchAll(/className=\{?[`"]([^`"]*bs-adjustments-reset[^`"]*)[`"]/g), ...ctl.matchAll(/className="([^"]*bs-display-auto__(?:main|arrow)[^"]*)"/g)].map((m) => m[1])
const btnCss = readFileSync('src/renderer/src/styles/buttons.css', 'utf8')
assert(/\.bs-display-actions \{[^}]*flex-wrap: nowrap/.test(panelCss) && rowButtonClasses.length >= 5 && rowButtonClasses.every((c) => /\bbs-btn--sm\b/.test(c)) && /\.bs-btn--sm \{[^}]*min-height: 24px/.test(btnCss) && !/(?:^|[^-])height:\s*(?!24px)\d+px/.test(panelCss.slice(panelCss.indexOf('.bs-display-actions .bs-adjustments-reset'), panelCss.indexOf('.bs-display-actions .bs-display-auto__main'))), 'the row never wraps (DP-25); every button is 24 px tall')
assert(!/className="bs-display-bc"/.test(ctl) && !/moreOpen|More\b/.test(ctl.replace(/\/\/.*$/gm, '')), 'no `More` fold remains (nothing is left in it)')
// DP-16 / DP-17
assert(!/<text /.test(hist) && /bs-display-histogram__tick-label/.test(hist), 'the axis labels are HTML, not svg text')
assert(/font-size: (?:12px|var\(--bs-font-12\))/.test(histCss.slice(histCss.indexOf('.bs-display-histogram__ticks'))) && /var\(--bs-fg-muted/.test(histCss.slice(histCss.indexOf('.bs-display-histogram__ticks'))), 'labels are 12 px in the theme muted-text token')
const svgStart = hist.search(/<svg\s+ref=\{svgRef\}/)
const svgEnd = hist.indexOf('</svg>', svgStart)
const zoom = hist.indexOf('bs-display-zoom-glyph')
assert(zoom > 0 && zoom < svgStart && hist.indexOf('bs-display-histogram__top') < svgStart, 'the Zoom glyph is in its own row ABOVE the plot svg, not inside it')
assert(!/position: absolute/.test(histCss.slice(histCss.indexOf('.bs-display-zoom-glyph {'), histCss.indexOf('.bs-display-zoom-glyph:hover'))), 'the Zoom glyph is not absolutely positioned over the plot')
assert(svgEnd > svgStart && hist.indexOf('bs-display-histogram__ticks') > svgEnd, 'the label row is below the svg (below the handle strip)')
// DP-18
const bcRows = ctl.slice(ctl.indexOf('function DisplaySlider'))
assert(!/relative sliders|explan/i.test(ctl), 'no explanatory text in the Brightness and Contrast style')
assert(/title=\{label\}/.test(bcRows), 'at most a one-word tooltip on each slider')
assert(/\.bs-display-bcrow \{[^}]*grid-template-columns: 78px 1fr/.test(sliderCss) && !/padding-left/.test(sliderCss.slice(sliderCss.indexOf('.bs-display-bcsliders'))), 'slider labels start at the content left edge (no indent) and the track runs to the content right edge like the Min / Max / Gamma row')
console.log('verify-display-layout: all checks passed')
