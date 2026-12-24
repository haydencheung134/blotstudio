// Prompt 90 — pure checks (plain node): Text Box edit-mode text draw, Shift 45-degree snap, arrowhead/shaft geometry, and the
// zoom centre-anchor math. Run: npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-prompt90.js
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { lineEndWithShift, snapTo45 } from '../src/shared/lineSnap'
import { ARROW_SHAFT_OVERLAP, DEFAULT_PANEL_SHAPE_STYLE, arrowShaftEndX, arrowheadTriangle, panelShapeTextLayoutStyle, parsePanelShapeStyle, shapeTextToDraw } from '../src/shared/panelShapeTypes'
import { layoutTextLines, type MeasureCtx } from '../src/shared/figureCellStyle'
import { anchoredScroll, centreFraction, scrollForCentreFraction } from '../src/shared/zoomAnchor'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const near = (a: number, b: number, eps = 1e-6): boolean => Math.abs(a - b) <= eps
const read = (...parts: string[]): string => readFileSync(join(__dirname, '..', '..', ...parts), 'utf8')

// --- item 1: a Text Box being edited does not draw its committed text; nothing else changes ----------------------------
{
  assert(shapeTextToDraw('a', 'hello', 'a') === null, 'the shape being edited skips its committed text')
  assert(shapeTextToDraw('b', 'hello', 'a') === 'hello', 'every OTHER shape still draws its text')
  assert(shapeTextToDraw('a', 'hello', null) === 'hello', 'not editing: the committed text draws (redrawn on commit / cancel)')
  assert(shapeTextToDraw('a', null, 'a') === null && shapeTextToDraw('a', '', 'a') === null, 'an empty / absent text stays empty')
  const canvas = read('src', 'renderer', 'src', 'components', 'figures', 'FigureGridCanvas.tsx')
  assert(/shapeTextToDraw\(shape\.id, shape\.text_value, isEditingShapeText \? selectedShapeId : null\)/.test(canvas), 'the on-screen shape pass draws text through shapeTextToDraw with the editing id')
  const exportSource = read('src', 'renderer', 'src', 'components', 'figures', 'figureExport.ts')
  assert(!/shapeTextToDraw/.test(exportSource), 'exports are not affected (they never have an editing state)')
  console.log('item 1: edit-mode text draw skipped for the edited shape only')
}

// --- item 2: Text Box `wrapText` -----------------------------------------------------------------------------------------------
{
  const ctx: MeasureCtx = { font: '', measureText: (text) => ({ width: text.length * 8, actualBoundingBoxAscent: 10, actualBoundingBoxDescent: 2 }) }
  const rect = { x: -50, y: -20, width: 100, height: 40 } // 100px wide: 12 chars per line at 8px/char
  const lines = (json: string, text: string): string[] => layoutTextLines(ctx, text, rect, panelShapeTextLayoutStyle(parsePanelShapeStyle(json))).lines.map((l) => l.text)
  const long = 'alpha beta gamma delta epsilon'
  // old rows (no wrapText key) default to TRUE, as does an explicit true; the default style says so too
  assert(DEFAULT_PANEL_SHAPE_STYLE.wrapText === true, 'the default style wraps')
  assert(parsePanelShapeStyle('{}').wrapText === true && parsePanelShapeStyle('{"borderColor":"#ff0000"}').wrapText === true, 'an old style_json without the key means wrapText = true')
  const wrapped = lines('{}', long)
  assert(wrapped.length > 1 && wrapped.every((line) => line.length * 8 <= 100 || !line.includes(' ')), `wrapText true: broken at the box width (${JSON.stringify(wrapped)})`)
  assert(lines(JSON.stringify({ wrapText: true }), long).join('|') === wrapped.join('|'), 'explicit true = the default')
  // false: no automatic wrapping, hard newlines only; the text may run past the box
  const unwrapped = lines(JSON.stringify({ wrapText: false }), long)
  assert(unwrapped.length === 1 && unwrapped[0] === long && long.length * 8 > rect.width, 'wrapText false: one line, may extend past the box')
  assert(lines(JSON.stringify({ wrapText: false }), 'one\ntwo\nthree').length === 3 && lines('{}', 'one\ntwo').length === 2, 'hard newlines always break')
  // alignment stays relative to the BOX when the line is wider than it
  const centred = layoutTextLines(ctx, long, rect, panelShapeTextLayoutStyle({ ...parsePanelShapeStyle('{}'), wrapText: false, textAlign: 'center' })).lines[0]
  assert(near(centred.lineStartX, rect.x + rect.width / 2 - centred.totalWidth / 2), 'centre alignment is relative to the box even when the text overflows it')
  // round trip through style_json (what applyPanelShapeStylePatch / copy / paste / Duplicate carry)
  const round = parsePanelShapeStyle(JSON.stringify({ ...DEFAULT_PANEL_SHAPE_STYLE, wrapText: false }))
  assert(round.wrapText === false && parsePanelShapeStyle(JSON.stringify(round)).wrapText === false, 'wrapText false survives style_json round trips')
  const merged = parsePanelShapeStyle(JSON.stringify({ ...JSON.parse('{"borderColor":"#00ff00"}'), wrapText: false }))
  assert(merged.wrapText === false && merged.borderColor === '#00ff00', 'a patch merges without disturbing other fields')
  // one shared layout for all three surfaces
  const figuresDir = ['src', 'renderer', 'src', 'components', 'figures']
  const canvas = read(...figuresDir, 'FigureGridCanvas.tsx')
  const exportSource = read(...figuresDir, 'figureExport.ts')
  assert(/function drawShapeText[\s\S]*?panelShapeTextLayoutStyle\(style\)[\s\S]*?layoutTextLines\(/.test(canvas), 'on-screen text-box text goes through the shared layoutTextLines')
  assert((exportSource.match(/layoutTextLines\(/g) ?? []).length >= 4 && (exportSource.match(/panelShapeTextLayoutStyle\(/g) ?? []).length >= 2, 'SVG and PNG use the same shared layout')
  assert(/shapePatch\.wrapText = patch\.wrap/.test(canvas) && /isWrapNow = selectedStyles/.test(canvas), 'the toolbar Wrap text control drives a selected Text Box')
  console.log('item 2: wrapText on/off line breaks, old rows default true, style_json round trip, one shared layout')
}

// --- item 3: Shift snaps Line / Arrow to 45 degrees ----------------------------------------------------------------------------
{
  const anchor = { x: 100, y: 100 }
  // all 8 directions, from slightly-off pointers, at several distances; the pointer DISTANCE is kept as the length
  const cases: Array<[number, number, number, number]> = [
    // pointer offset (dx, dy), expected unit direction
    [100, 8, 1, 0], [60, 55, Math.SQRT1_2, Math.SQRT1_2], [6, 90, 0, 1], [-50, 56, -Math.SQRT1_2, Math.SQRT1_2],
    [-120, -10, -1, 0], [-70, -66, -Math.SQRT1_2, -Math.SQRT1_2], [-5, -80, 0, -1], [64, -60, Math.SQRT1_2, -Math.SQRT1_2]
  ]
  for (const [dx, dy, ux, uy] of cases) {
    const pointer = { x: anchor.x + dx, y: anchor.y + dy }
    const out = snapTo45(anchor, pointer)
    const length = Math.hypot(dx, dy)
    assert(near(out.x - anchor.x, ux * length, 1e-6) && near(out.y - anchor.y, uy * length, 1e-6), `(${dx},${dy}) snaps to (${ux.toFixed(2)},${uy.toFixed(2)}) keeping length ${length.toFixed(1)}`)
    assert(near(Math.hypot(out.x - anchor.x, out.y - anchor.y), length, 1e-6), 'length preserved')
  }
  // axes are exact (no 1e-15 residue) so a horizontal line stays exactly horizontal
  const h = snapTo45(anchor, { x: 180, y: 108 })
  assert(h.y === 100 && h.x === 180 + 0 + (Math.hypot(80, 8) - 80), 'horizontal snap has exactly zero rise')
  assert(snapTo45(anchor, { x: 103, y: 220 }).x === 100, 'vertical snap has exactly zero run')
  // small drags and the degenerate zero drag
  const tiny = snapTo45(anchor, { x: 101, y: 100.2 })
  assert(near(tiny.y, 100) && near(tiny.x, 100 + Math.hypot(1, 0.2)), 'a tiny drag still snaps (to horizontal)')
  assert(snapTo45(anchor, anchor).x === 100 && snapTo45(anchor, anchor).y === 100, 'zero length: unchanged')
  // angles exactly on a boundary resolve to a multiple of 45
  const mid = snapTo45(anchor, { x: 100 + Math.cos(Math.PI / 8 + 0.001) * 50, y: 100 + Math.sin(Math.PI / 8 + 0.001) * 50 })
  assert(near(mid.x - 100, mid.y - 100, 1e-6), 'just past 22.5 degrees snaps to the 45 degree diagonal')
  // Shift toggled: held snaps, released returns to free movement
  const pointer = { x: 160, y: 130 }
  const snapped = lineEndWithShift(anchor, pointer, true)
  const free = lineEndWithShift(anchor, pointer, false)
  assert(free.x === 160 && free.y === 130 && !(near(snapped.x, 160) && near(snapped.y, 130)), 'Shift held snaps; released returns to free movement')
  // endpoint drag: the OTHER endpoint is the anchor
  const fixedEnd = { x: 40, y: 40 }
  const dragged = lineEndWithShift(fixedEnd, { x: 90, y: 47 }, true)
  assert(dragged.y === 40 && dragged.x > 90 - 1, 'dragging an endpoint snaps about the fixed (other) endpoint')
  console.log('item 3: 8 directions, small drags, negative quadrants, Shift toggled, endpoint-anchored')
}

// --- item 4: arrowhead / shaft ------------------------------------------------------------------------------------------------
{
  const clamp = (v: number): number => Math.max(10, Math.min(28, v))
  for (const thickness of [0.5, 1, 1.5, 2, 3, 5, 7, 8, 12, 24, 40]) {
    const head = arrowheadTriangle(thickness)
    const baseWidth = head.base1.y - head.base2.y
    const headLength = -head.base1.x
    assert(head.tip.x === 0 && head.tip.y === 0, `thickness ${thickness}: the tip is exactly at the end point`)
    assert(baseWidth >= thickness - 1e-9, `thickness ${thickness}: head base ${baseWidth.toFixed(2)} is not narrower than the stroke`)
    assert(near(head.base1.x, head.base2.x) && near(head.base1.y, -head.base2.y), 'symmetric head')
    if (thickness <= 7) assert(near(headLength, clamp(thickness * 4)) && near(baseWidth, clamp(thickness * 4) * 0.7), `thickness ${thickness}: normal sizing is unchanged`)
    // the shaft ends at the head BASE (tiny overlap), never at the tip
    const end = arrowShaftEndX(0, 200, thickness)
    assert(near(end, 200 - headLength + ARROW_SHAFT_OVERLAP) && end < 200 - headLength + 0.5 + 1e-9 && end < 200, `thickness ${thickness}: the stroke ends at the head's base (${end.toFixed(2)}), not the tip`)
    assert(ARROW_SHAFT_OVERLAP <= 0.5, 'at most 0.5px of overlap into the head')
    // several angles: rotating changes nothing about the local relationship (the shaft's blunt end stays inside the head)
    for (const angle of [0, 33, 90, 135, -60]) {
      const rad = (angle * Math.PI) / 180
      const rotate = (p: { x: number; y: number }): { x: number; y: number } => ({ x: p.x * Math.cos(rad) - p.y * Math.sin(rad), y: p.x * Math.sin(rad) + p.y * Math.cos(rad) })
      const shaftEndLocal = { x: end - 200, y: 0 } // relative to the tip
      const r = rotate(shaftEndLocal)
      const alongAxis = r.x * Math.cos(rad) + r.y * Math.sin(rad)
      assert(alongAxis <= -headLength + ARROW_SHAFT_OVERLAP + 1e-9 + headLength, 'shaft end projects no further than the tip')
      assert(Math.abs(shaftEndLocal.x) >= headLength - ARROW_SHAFT_OVERLAP - 1e-9, `thickness ${thickness}, ${angle} deg: the shaft's blunt end sits at/behind the head base`)
    }
  }
  assert(arrowShaftEndX(0, 6, 1) === 0, 'a shaft shorter than the head collapses to its start (nothing pokes out)')
  const canvas = read('src', 'renderer', 'src', 'components', 'figures', 'FigureGridCanvas.tsx')
  const exportSource = read('src', 'renderer', 'src', 'components', 'figures', 'figureExport.ts')
  assert(/arrowShaftEndX\(-shape\.width \/ 2, shape\.width \/ 2, style\.borderThickness[,)]/.test(canvas), 'on-screen canvas uses the shared shaft end')
  assert((exportSource.match(/arrowShaftEndX\(/g) ?? []).length === 2, 'SVG and PNG export both use the shared shaft end')
  assert(/arrowShaftEndX\(shape\.x, shape\.x \+ shape\.width/.test(exportSource) && /arrowShaftEndX\(-shape\.width \/ 2/.test(exportSource), 'one call in each of the SVG and PNG paths')
  assert(/lineCap = 'butt'/.test(canvas) && (exportSource.match(/lineCap = 'butt'/g) ?? []).length === 1 && /'stroke-linecap': 'butt'/.test(exportSource), 'butt caps everywhere')
  console.log('item 4: tip exact, head base >= stroke, shaft ends at the head base, three renderers use one helper')
}

// --- item 5: zoom anchored at the centre of the visible frame --------------------------------------------------------------------
{
  const vw = 800
  // simulate: content (one axis) = base * zoom/100; the point at the viewport centre is content fraction f
  const base = 1000
  const size = (zoom: number): number => Math.round((base * zoom) / 100)
  const centrePoint = (scroll: number, zoom: number): number => (size(zoom) <= vw ? base / 2 : ((scroll + vw / 2) / size(zoom)) * base) // in base px
  // content larger than the viewport, off-centre: zoom in and out
  let zoom = 100
  let scroll = 120
  const point0 = centrePoint(scroll, zoom)
  for (const next of [110, 120, 130, 140, 150]) {
    scroll = anchoredScroll({ scroll, viewport: vw, contentBefore: size(zoom), contentAfter: size(next) })
    zoom = next
    assert(near(centrePoint(scroll, zoom), point0, 1.2), `zoom in to ${next}: the content point at the centre stays at the centre (${centrePoint(scroll, zoom).toFixed(1)} vs ${point0.toFixed(1)})`)
  }
  for (const next of [140, 130, 120, 110, 100]) {
    scroll = anchoredScroll({ scroll, viewport: vw, contentBefore: size(zoom), contentAfter: size(next) })
    zoom = next
    assert(near(centrePoint(scroll, zoom), point0, 1.2), `zoom out to ${next}: still centred on the same point`)
  }
  assert(Math.abs(scroll - 120) <= 2, `zoom in N then out N returns to the same scroll (${scroll} vs 120): no drift`)
  // many round trips do not accumulate drift
  for (let i = 0; i < 20; i += 1) {
    for (const next of [110, 120, 130, 140]) { scroll = anchoredScroll({ scroll, viewport: vw, contentBefore: size(zoom), contentAfter: size(next) }); zoom = next }
    for (const next of [130, 120, 110, 100]) { scroll = anchoredScroll({ scroll, viewport: vw, contentBefore: size(zoom), contentAfter: size(next) }); zoom = next }
  }
  assert(Math.abs(scroll - 120) <= 6, `20 in/out round trips: scroll ${scroll} stays within rounding of 120`)

  // content SMALLER than the viewport: no scroll, stays centred; then zooming past the viewport centres on the content centre
  assert(scrollForCentreFraction(0.5, vw, 600) === 0 && centreFraction(0, vw, 600) === 0.5, 'content that fits is centred by the canvas: no scroll')
  const grown = anchoredScroll({ scroll: 0, viewport: vw, contentBefore: 600, contentAfter: 1500 })
  assert(near(grown, 1500 / 2 - vw / 2), 'zooming a small (centred) content up past the viewport keeps its centre at the centre')
  const shrunk = anchoredScroll({ scroll: 300, viewport: vw, contentBefore: 1500, contentAfter: 700 })
  assert(shrunk === 0, 'zooming out until the content fits: no scroll (flex centring takes over)')

  // clamp: the centre cannot go past the content's ends, and scroll stays inside [0, content - viewport]
  const edge = anchoredScroll({ scroll: 0, viewport: vw, contentBefore: 1000, contentAfter: 2000 })
  assert(edge >= 0 && edge <= 2000 - vw, 'scroll is clamped to the scrollable range')
  assert(scrollForCentreFraction(0.01, vw, 2000) === 0 && scrollForCentreFraction(0.99, vw, 2000) === 2000 - vw, 'an extreme centre clamps at the ends')
  // ZOOM_MIN / ZOOM_MAX unchanged: no zoom change -> same scroll
  assert(anchoredScroll({ scroll: 250, viewport: vw, contentBefore: 1500, contentAfter: 1500 }) === 250, 'no size change (clamped at min/max): the scroll is untouched')

  // the hook uses it, has no wheel / pinch handling, and both canvases pass their scroller
  const hook = read('src', 'renderer', 'src', 'components', 'magnification', 'useMagnification.ts')
  assert(/centreFraction/.test(hook) && /scrollForCentreFraction/.test(hook) && !/wheel|pinch|gesture/i.test(hook.replace(/\/\/.*$/gm, '')), 'one shared place; no wheel or pinch handler')
  assert(/useMagnification\(computeFitZoom, \{\s*scrollerRef: scrollRef/.test(read('src', 'renderer', 'src', 'components', 'canvas', 'ImageCanvas.tsx')), 'Upload-and-Label canvas passes its scroller')
  assert(/useMagnification\(computeFitZoom, \{\s*scrollerRef: gridScrollRef/.test(read('src', 'renderer', 'src', 'components', 'figures', 'FigureGridCanvas.tsx')), 'figure grid canvas passes its scroller')
  assert(/resetToFit = useCallback\(\(\) => applyZoom\(computeFitZoom\(\), false\)/.test(hook), 'Fit is not centre-anchored (re-fits and re-centres as before)')
  console.log('item 5: centre-anchored zoom: in/out, small/large content, round trips, clamp')
}

console.log('verify-prompt90: all checks passed')
