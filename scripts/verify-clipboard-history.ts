// Prompt 98 (§3.7, rev 209) — pure checks for the Clipboard window: the history (capacity, order, repeat collapse, remove, clear,
// notification), the card previews, which cards can paste in which context, and a source check that a card click runs the SAME
// paste code the keyboard runs. Plain node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-clipboard-history.js
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  CLIPBOARD_HISTORY_CAPACITY,
  cardAvailability,
  cellRangePreview,
  contentFingerprint,
  createClipboardHistory,
  describeEditsCounts,
  snippet,
  timeAgo,
  type ClipboardContext,
  type ClipboardRecordInput
} from '../src/shared/clipboardHistory'
import type { CellClipboard } from '../src/shared/figurePanelTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

const input = (key: string, kind: ClipboardRecordInput['kind'] = 'crop'): ClipboardRecordInput => ({ kind, source: `src-${key}`, contentKey: key, preview: { annotationId: key }, data: { key } })

// --- history: capacity, order, repeat collapse, remove, clear, notification ---------------------------------------------------------
{
  let clock = 1000
  let n = 0
  const history = createClipboardHistory({ now: () => clock++, makeId: () => `id${++n}` })
  assert(CLIPBOARD_HISTORY_CAPACITY === 6, 'capacity is 6')
  let notified = 0
  const unsubscribe = history.subscribe(() => notified++)

  for (const key of ['a', 'b', 'c']) history.record(input(key))
  assert(history.entries().map((e) => e.contentKey).join() === 'c,b,a', 'newest first')
  assert(notified === 3, 'every record notifies')

  for (const key of ['d', 'e', 'f', 'g']) history.record(input(key))
  assert(history.entries().length === 6 && history.entries().map((e) => e.contentKey).join() === 'g,f,e,d,c,b', 'capped at 6: the oldest (a) dropped')

  // an immediate repeat of identical content: ONE card, no new entry, refreshed
  const before = history.entries()
  const top = history.entries()[0]
  const repeated = history.record(input('g'))
  assert(history.entries().length === 6 && repeated.id === top.id && history.entries()[0].createdAt > top.createdAt, 'an immediate repeat collapses into the same card (refreshed)')
  assert(history.entries() !== before, 'the snapshot array is replaced (a valid external-store snapshot)')
  // a non-adjacent repeat, or the same key under another kind, is a new card
  history.record(input('f'))
  assert(history.entries()[0].contentKey === 'f' && history.entries()[1].contentKey === 'g', 'a repeat that is not immediate is a new card')
  history.record({ ...input('f'), kind: 'shape' })
  assert(history.entries()[0].kind === 'shape' && history.entries()[1].kind === 'crop', 'the same key under a different kind is a different card')

  // remove one
  const target = history.entries()[2].id
  const count = history.entries().length
  history.remove(target)
  assert(history.entries().length === count - 1 && !history.entries().some((e) => e.id === target), 'remove drops exactly one card')
  const calls = notified
  history.remove('no-such-id')
  assert(notified === calls, 'removing an unknown id notifies nothing')

  // clear
  history.clear()
  assert(history.entries().length === 0, 'clear empties the list')
  const afterClear = notified
  history.clear()
  assert(notified === afterClear, 'clearing an empty list notifies nothing')

  unsubscribe()
  history.record(input('z'))
  assert(notified === afterClear, 'an unsubscribed listener is not called')
  assert(createClipboardHistory({ capacity: 2 }).record(input('x')) !== undefined, 'a custom capacity is accepted')
}

// --- previews ------------------------------------------------------------------------------------------------------------------------
{
  const clip: CellClipboard = {
    width: 3,
    height: 2,
    cells: [
      { relativeRow: 0, relativeColumn: 0, columnSpan: 2, rowSpan: 1, contentType: 'text', textValue: 'Lane one with a long label\nsecond line', cropAnnotationId: null, cropFrameJson: null, frameHeightPx: null, styleJson: '{"fillColor":"#ffeeaa"}', bracketValue: null, cellShapeType: null, cellShapeColor: null },
      { relativeRow: 1, relativeColumn: 2, columnSpan: 1, rowSpan: 1, contentType: 'crop', textValue: null, cropAnnotationId: 'a1', cropFrameJson: null, frameHeightPx: null, styleJson: '{}', bracketValue: null, cellShapeType: null, cellShapeColor: null }
    ]
  }
  const preview = cellRangePreview(clip)
  assert(preview.rows === 2 && preview.columns === 3 && preview.cells.length === 2, 'rows x columns and the cells')
  assert(preview.cells[0].text === 'Lane one with…' && preview.cells[0].fill === '#ffeeaa' && preview.cells[0].columnSpan === 2, 'a short first-line snippet, the fill, the span')
  assert(preview.cells[1].text === '' && preview.cells[1].fill === null, 'a crop cell has no text and no fill')
  assert(snippet('  hi  ') === 'hi' && snippet('x'.repeat(30)).length === 14, 'snippets are trimmed and capped')
  assert(describeEditsCounts({ crops: 5, marks: 2, regions: 0 }) === '5 crops · 2 MW marks', 'the edits card text matches the spec example')
  assert(describeEditsCounts({ crops: 1, marks: 1, regions: 3 }) === '1 crop · 1 MW mark · 3 regions', 'singular / plural and regions')
  assert(contentFingerprint(clip) === contentFingerprint(JSON.parse(JSON.stringify(clip))) && contentFingerprint(clip) !== contentFingerprint({ ...clip, width: 4 }), 'the fingerprint identifies content')
  assert(timeAgo(0, 5000) === 'just now' && timeAgo(0, 30000) === '30 s ago' && timeAgo(0, 180000) === '3 min ago' && timeAgo(0, 7300000) === '2 h ago', 'time ago')
}

// --- which cards can paste in which context ---------------------------------------------------------------------------------------------
{
  const ctx = (over: Partial<ClipboardContext> = {}): ClipboardContext => ({ tab: 'uploadAndLabel', imageTarget: null, figureOpen: false, hasSelectedCell: false, editing: false, quantifyActive: false, ...over })
  const crop = { kind: 'crop' as const, data: {} }
  const range = { kind: 'cellRange' as const, data: {} }
  const shape = { kind: 'shape' as const, data: {} }
  const bundleImage = { kind: 'edits' as const, data: { kind: 'image' } }
  const bundleSet = { kind: 'edits' as const, data: { kind: 'set' } }

  // crop: needs an open image on the Upload and Label tab, and not Quantify mode
  assert(!cardAvailability(crop, ctx()).enabled && cardAvailability(crop, ctx()).hint === 'Open an image to paste', 'crop, no image open: dimmed with the hint')
  assert(cardAvailability(crop, ctx({ imageTarget: 'image' })).enabled, 'crop with an image open: live')
  assert(cardAvailability(crop, ctx({ imageTarget: 'set' })).enabled, 'crop onto an open set: live')
  assert(!cardAvailability(crop, ctx({ imageTarget: 'image', tab: 'myFigures' })).enabled, 'crop while My Figures is showing: dimmed (the image is not what you are looking at)')
  assert(!cardAvailability(crop, ctx({ imageTarget: 'image', quantifyActive: true })).enabled, 'crop in Quantify mode: dimmed (the paste would leave the mode)')

  // cell range: needs an open figure AND a selected anchor cell, not mid-edit
  assert(cardAvailability(range, ctx({ tab: 'myFigures' })).hint === 'Open a figure to paste', 'range, no figure: the spec hint')
  assert(cardAvailability(range, ctx({ tab: 'uploadAndLabel', figureOpen: true, hasSelectedCell: true })).hint === 'Open a figure to paste', 'range on the wrong tab: the same hint')
  assert(cardAvailability(range, ctx({ tab: 'myFigures', figureOpen: true })).hint === 'Select a cell to paste', 'range, figure open but no anchor cell')
  assert(cardAvailability(range, ctx({ tab: 'myFigures', figureOpen: true, hasSelectedCell: true })).enabled, 'range with a figure and an anchor: live')
  assert(!cardAvailability(range, ctx({ tab: 'myFigures', figureOpen: true, hasSelectedCell: true, editing: true })).enabled, 'range while a cell is being edited: dimmed')

  // shape: needs an open figure only
  assert(cardAvailability(shape, ctx({ tab: 'myFigures' })).hint === 'Open a figure to paste', 'shape, no figure')
  assert(cardAvailability(shape, ctx({ tab: 'myFigures', figureOpen: true })).enabled, 'shape with a figure open: live (no selection needed)')
  assert(!cardAvailability(shape, ctx({ tab: 'myFigures', figureOpen: true, editing: true })).enabled, 'shape while editing text: dimmed')

  // edits bundle: an open image of the matching kind
  assert(cardAvailability(bundleImage, ctx()).hint === 'Open an image to paste', 'bundle, no image')
  assert(cardAvailability(bundleImage, ctx({ imageTarget: 'image' })).enabled && cardAvailability(bundleSet, ctx({ imageTarget: 'set' })).enabled, 'bundle onto the matching target: live')
  assert(!cardAvailability(bundleImage, ctx({ imageTarget: 'set' })).enabled && !cardAvailability(bundleSet, ctx({ imageTarget: 'image' })).enabled, 'bundle onto the wrong kind of target: dimmed (the existing section rule)')
  assert(cardAvailability(bundleImage, ctx({ imageTarget: 'image', quantifyActive: true })).enabled, 'the edits dialog is available in Quantify mode (the existing section keeps its dialog)')
}
console.log('history, previews and availability rules pass.')

// --- a card click runs the SAME paste code the keyboard runs ----------------------------------------------------------------------------
{
  const root = join(__dirname, '..', '..')
  const read = (rel: string): string => readFileSync(join(root, rel), 'utf8')
  const canvas = read('src/renderer/src/components/figures/FigureGridCanvas.tsx')
  // the two paste functions take an optional payload and default to the active single-slot clipboard
  assert(/const pasteClipboard = \(clip: CellClipboard \| null = cellClipboard\)/.test(canvas), 'the cell-range paste defaults to the active clipboard')
  assert(/const pastePanelShapeClipboard = \(clip: ShapeClipboardData \| null = panelShapeClipboard\)/.test(canvas), 'the shape paste defaults to the active clipboard')
  // the keyboard calls them with no argument; the cards call the same functions with the card's payload
  assert(canvas.includes('            pasteClipboard()') && canvas.includes('        pastePanelShapeClipboard()'), 'the keyboard paths call the same functions')
  assert(/pasteRange: \(clip\) => \{\s*setCellClipboard\(clip\)\s*setLastCopyKind\('cell'\)\s*pasteClipboard\(clip\)/.test(canvas), 'the range card makes the payload the active clipboard, then runs pasteClipboard')
  assert(/pasteShape: \(clip\) => \{\s*setPanelShapeClipboard\(clip\)\s*setLastCopyKind\('shape'\)\s*pastePanelShapeClipboard\(clip\)/.test(canvas), 'the shape card makes the payload the active clipboard, then runs pastePanelShapeClipboard')
  const app = read('src/renderer/src/App.tsx')
  assert(/activateCropClipboard\(entry\.data[^)]*\)\s*void annoRef\.current\.pasteCascade\(\)/.test(app), 'the crop card activates the crop clipboard and runs the keyboard\'s pasteCascade')
  const interaction = read('src/renderer/src/components/canvas/useCropCanvasInteraction.ts')
  assert(interaction.includes('void anno.pasteCascade()'), 'the keyboard crop paste is that same pasteCascade')
  const transfer = read('src/renderer/src/components/transfer/TransferEditsSection.tsx')
  assert(/activateEditClipboard\(entry\.data as EditSnapshot\)\s*setDialogOpen\(true\)/.test(transfer), 'the edits card opens the normal Paste all edits dialog (choices are not bypassed)')
  // the SET paths record, and only they
  assert(read('src/renderer/src/state/cropClipboard.ts').includes('recordCropCopy(entry, entry)') && read('src/renderer/src/state/editClipboard.ts').includes('recordEditsCopy('), 'crop and edits copies are recorded at their set path')
  assert(canvas.includes('recordCellRangeCopy(copiedClipboard') && canvas.includes('recordShapeCopy('), 'range and shape copies are recorded')
  assert(!/activateCropClipboard[\s\S]{0,200}recordCropCopy/.test(read('src/renderer/src/state/cropClipboard.ts')), 'activating from a card never records a new copy')
  // nothing OS-clipboard related feeds the history, and nothing persists it
  const store = read('src/renderer/src/state/clipboardHistoryStore.ts')
  assert(!/localStorage|writeSettings|window\.api/.test(store) && !/localStorage|writeSettings/.test(read('src/shared/clipboardHistory.ts')), 'the history is in-memory only')
  const window = read('src/renderer/src/components/ClipboardWindow.tsx')
  assert(window.includes('onMouseDown={(event) => event.preventDefault()}'), 'pressing the window never takes focus from a text edit')
  assert(canvas.includes('isInClipboardWindow(target)'), 'pressing the window does not clear the figure selection (the paste anchor)')
}
console.log('card click and keyboard paste share their code; copies are recorded at the set paths only.')

console.log('verify-clipboard-history: all checks passed')
