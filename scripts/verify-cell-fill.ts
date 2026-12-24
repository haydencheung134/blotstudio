// §10.7.10 (rev 205) — pure checks: the Text colour regression (root cause: the colour picker's popover was not part of the
// pane's selection scope), and the fill field (null paints nothing, validity, old rows). Plain node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-cell-fill.js
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { COLOUR_PICKER_POPOVER_CLASS, isInColourPickerPopover } from '../src/shared/selectionScope'
import { validFillColor } from '../src/shared/figureFill'
import { DEFAULT_CELL_STYLE, parseCellStyle } from '../src/shared/figureCellStyle'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

// --- regression: a pointerdown on a swatch inside the (portalled) colour-picker popover is NOT "outside the pane" ---
const inPopover = { closest: (selector: string) => (selector === `.${COLOUR_PICKER_POPOVER_CLASS}` ? {} : null) }
const elsewhere = { closest: () => null }
assert(isInColourPickerPopover(inPopover), 'a swatch (descendant of the popover) is inside the selection scope')
assert(!isInColourPickerPopover(elsewhere), 'an unrelated element is not')
assert(!isInColourPickerPopover(null) && !isInColourPickerPopover({}) && !isInColourPickerPopover(undefined), 'non-elements are not')

// The class the helper looks for is the class the picker actually renders, and the pane handler actually consults the helper.
const root = join(__dirname, '..', '..')
const pickerSource = readFileSync(join(root, 'src/renderer/src/components/common/ColorPicker.tsx'), 'utf8')
assert(pickerSource.includes(`className="${COLOUR_PICKER_POPOVER_CLASS}"`), 'the picker renders the popover class the helper checks')
const canvasSource = readFileSync(join(root, 'src/renderer/src/components/figures/FigureGridCanvas.tsx'), 'utf8')
const start = canvasSource.indexOf('function clearSelectionsOutsideFigurePane')
const end = canvasSource.indexOf("document.addEventListener('pointerdown', clearSelectionsOutsideFigurePane)")
assert(start > 0 && end > start, 'found the outside-pointer handler')
assert(canvasSource.slice(start, end).includes('isInColourPickerPopover(target)'), 'the outside-pointer handler treats the colour-picker popover as inside the pane')

// --- fill field: default null (never an implied white); old rows unaffected ---
assert(DEFAULT_CELL_STYLE.fillColor === null && parseCellStyle('{}').fillColor === null, 'default fill is null')
assert(parseCellStyle('{"fillColor":"#ffeeaa"}').fillColor === '#ffeeaa', 'a stored fill is read back')
assert(parseCellStyle('not json').fillColor === null, 'unparseable style: no fill')
assert(validFillColor(null) === null && validFillColor('') === null && validFillColor('white') === null && validFillColor(7) === null, 'null / blank / non-hex paints nothing')
assert(validFillColor('#ffeeaa') === '#ffeeaa' && validFillColor(' #FFF ') === '#FFF', 'a hex colour is honoured')

// --- draw order: panel background < fill < content < borders, in all three renderers (one shared fill pass) ---
const exportSource = readFileSync(join(root, 'src/renderer/src/components/figures/figureExport.ts'), 'utf8')
const svgBody = exportSource.slice(exportSource.indexOf('export async function exportPanelToSvg'), exportSource.indexOf('export async function exportPanelToPng') > 0 ? exportSource.indexOf('// ============================== PNG') : undefined)
const pngBody = exportSource.slice(exportSource.indexOf('export async function exportPanelToPng'))
for (const [name, body, text, border] of [
  ['SVG', svgBody, 'drawCellTextSvg(root', "svgEl('line'"],
  ['PNG', pngBody, 'drawCellTextCanvas(ctx', 'drawLineCanvas(ctx, coords']
] as const) {
  const fill = body.indexOf('cellFillRects(')
  assert(fill > 0, `${name} export has the fill pass`)
  assert(fill < body.indexOf(text) && fill < body.indexOf(border), `${name} export: the fill pass runs before any cell text, crop or border`)
}
const drawStart = canvasSource.indexOf('const pendingBorderDraws')
const onScreenFill = canvasSource.indexOf('cellFillRects(', drawStart)
assert(onScreenFill > drawStart, 'on-screen canvas has the fill pass')
assert(onScreenFill < canvasSource.indexOf('rows.forEach((row, rowIndex) => {', drawStart), 'on-screen: fills are painted before the per-cell selection tint / content / gridlines')
assert(onScreenFill < canvasSource.indexOf('drawCellBorders(ctx, pending.cell', drawStart), 'on-screen: explicit borders are painted after the fills')
assert(!canvasSource.slice(onScreenFill, canvasSource.indexOf('rows.forEach((row, rowIndex) => {', drawStart)).includes('hideGridlines'), 'on-screen: the fill pass is not gated on Hide Gridlines (a fill is figure content)')

console.log('verify-cell-fill: all checks passed')
