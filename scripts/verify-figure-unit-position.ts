// Prompt 335 (spec Rev 354 FU-1..FU-5) - `Size unit`: where a figure's size labels show their unit. SYNTHETIC library in a temp folder.
//   1. pure (shared/mwUnitLayout.ts): the five choices for kDa, kb, bp and nt; labels left and right of the crop; one label; a crop too low for Above or Below; a narrow column; a
//      figure without the setting gives the texts and places of the old rule;
//   2. database: a new figure is `beside`, one undo step `Change size unit`, a copy keeps it, a locked figure refuses it; hashes and passport of a figure without the setting are
//      those of a figure row that never had the column;
//   3. the REAL exporter on a figure with a protein and a DNA crop: SVG, PNG (the unit's own ink) and PDF (text positions) have the unit at one place; Open Blot carries kb;
//   4. the REAL built app: the `Size unit` menu, every choice drawn on the canvas at the place of the export; screenshots in BS_SHOTS_DIR.
//   5. Prompt 342 (spec Rev 358 SU-1..SU-5): the choice of ONE crop, in the library (what copies it, what does not, `Use for every crop`), in the exports and in the real app's menu.
// Needs `npm run build` first.   npm run verify -- --lane 335 --only figure-unit-position --timeout 300
import { app, type BrowserWindow } from 'electron'
import type Database from 'better-sqlite3'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import yauzl from 'yauzl'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createAnnotation } from '../src/main/db/annotationRepository'
import {
  clearCellContent, clearCellFormatting, createBlankPanel, createPanelFromSource, FIGURE_LOCKED_ERROR, fillRange, getPanelWithContents, insertBoundAnnotationCell, insertCropIntoCell, lockFigurePanel, pasteRange,
  swapMwProteinSides, updateCropMwUnitPosition, updateMwUnitPosition
} from '../src/main/db/figurePanelRepository'
import { createMwMark } from '../src/main/db/mwMarkRepository'
import { currentCommandSeq, historyList, undo } from '../src/main/db/mutate'
import { writeFiguresPdf } from '../src/main/export/figurePdf'
import { buildOpenBlotPackage } from '../src/main/openblot/buildOpenBlotPackage'
import { collectFigureFacts } from '../src/main/passport/collectFacts'
import { collectStoredFacts } from '../src/main/passport/collectStoredFacts'
import { addShare, closeShare, openShare } from '../src/main/share/addShare'
import { createShare } from '../src/main/share/createShare'
import { buildCellClipboard, mwLabelCellsOf } from '../src/shared/figureLayout'
import { figureFingerprint } from '../src/shared/figureFingerprint'
import { figureContentHash } from '../src/shared/galleryHash'
import { layoutMwLabels, MW_UNIT_POSITIONS, mwUnitMisfit, mwUnitPositionOf, ownMwUnitPosition, type MwLabelLayoutInput, type MwUnitPosition } from '../src/shared/mwUnitLayout'
import type { MwUnit } from '../src/shared/mwUnits'
import type { FigureCellRow, FigurePanelContents } from '../src/shared/figurePanelTypes'
import type { OpenBlotJson } from '../src/shared/openblot/openBlotTypes'
import { importOne } from './helpers/passportLibrary'
import { pdfObjects, pdfText, pdfTextRuns } from './helpers/pdfRead'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'
import { exportContents, openExporterWindow, releaseExporterIpc, type ExportedFigure } from './helpers/realExporterPage'

const log: string[] = []
let failures = 0
function check(cond: unknown, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const near = (a: number, b: number, eps = 1e-6): boolean => Math.abs(a - b) <= eps

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-335-unit-position-'))
prepareRealApp(path.join(root, 'ud-normal'))
const SHOTS = path.resolve(process.env['BS_SHOTS_DIR'] ?? path.join(__dirname, '..', 'shots-335'))
const FIGURE = 'Size unit figure'
const PER_CROP = 'Unit per crop'
const POSITIONS = MW_UNIT_POSITIONS.map((choice) => choice.value)
const WIDTHS = [80, 240, 80]

// ---------------------------------------------------------------- 1. the pure layout
function pure(): void {
  log.push('1. the shared layout')
  const base: MwLabelLayoutInput = {
    labels: [{ valueKda: 3000, unit: 'kb', frac: 0.3 }, { valueKda: 1500, unit: 'kb', frac: 0.5 }, { valueKda: 500, unit: 'kb', frac: 0.7 }],
    position: 'beside', rect: { x: 0, y: 100, width: 80, height: 60 }, labelSide: 'left', pointerWidth: 10, labelSpacing: 0, fontSize: 10, measure: (t) => t.length * 5, room: { above: 0, below: 0 }
  }
  const texts = (o: Partial<MwLabelLayoutInput>): string => {
    const r = layoutMwLabels({ ...base, ...o })
    return `${r.labels.map((l) => l.text).join(' ')} | ${r.unit?.text ?? '-'}`
  }
  const withUnit = (unit: MwUnit): MwLabelLayoutInput['labels'] => base.labels.map((l) => ({ ...l, unit }))
  const numbers: Record<MwUnit, string> = { kb: '3 1.5 0.5', bp: '3000 1500 500', nt: '3000 1500 500', kDa: '3000 1500 500' }
  for (const unit of ['kDa', 'kb', 'bp', 'nt'] as const) {
    const labels = withUnit(unit)
    check((['beside', 'above', 'below'] as const).every((position) => texts({ labels, position }) === `${numbers[unit]} | ${unit}`), `${unit}: beside, above and below write bare numbers and the unit once`)
    check(texts({ labels, position: 'none' }) === `${numbers[unit]} | -` && texts({ labels, position: 'each' }) === `${numbers[unit].split(' ').map((n) => `${n} ${unit}`).join(' ')} | -`, `${unit}: No unit = bare numbers; After every number = each with its unit`)
  }
  const left = layoutMwLabels(base)
  check(left.align === 'right' && left.labelX === 70 && left.unit!.x === 70 - 15 - 3.5 && near(left.unit!.y, 130), `labels left of the crop: the unit left of the longest number, centred on the labels (${JSON.stringify(left.unit)})`)
  const right = layoutMwLabels({ ...base, labelSide: 'right' })
  check(right.align === 'left' && right.labelX === 10 && right.unit!.x === 10 + 15 + 3.5 && near(right.unit!.y, 130), `labels right of the crop: mirrored (${JSON.stringify(right.unit)}); a crop with labels on both sides is two cells, so the unit stands once on each`)
  const above = layoutMwLabels({ ...base, position: 'above' })
  const below = layoutMwLabels({ ...base, position: 'below' })
  check(above.unit!.x === above.labelX && above.unit!.y < above.labels[0].y - 10 && below.unit!.x === below.labelX && below.unit!.y > below.labels[2].y + 10, 'above and below: in line with the numbers, clear of the first and last')
  check(texts({ labels: [base.labels[1]] }) === '1.5 kb | -' && texts({ labels: [{ valueKda: 75, unit: 'kDa', frac: 0.5 }] }) === '75 kDa | -', 'one label with Beside: `75 kDa`')
  const low = { rect: { x: 0, y: 100, width: 80, height: 30 } }
  check(layoutMwLabels({ ...base, ...low, position: 'above' }).placed === 'beside' && layoutMwLabels({ ...base, ...low, position: 'below' }).placed === 'beside', 'a crop too low for Above or Below: Beside')
  check(layoutMwLabels({ ...base, ...low, position: 'above', room: { above: 12, below: 0 } }).placed === 'above' && layoutMwLabels({ ...base, ...low, position: 'below', room: { above: 0, below: 14 } }).placed === 'below', 'the gap between the rows may be used')
  const narrow = layoutMwLabels({ ...base, rect: { ...base.rect, width: 30 } })
  check(narrow.placed === 'above' && narrow.unit !== null, 'Beside in a column too narrow for number and unit: written above instead of over the neighbour')
  check(texts({ labels: [{ valueKda: 50, unit: 'kDa', frac: 0.3 }, { valueKda: 500, unit: 'bp', frac: 0.6 }] }) === '50 kDa 500 bp | -', 'two units in one crop (an old library): every number says its own')
  check(texts({ labels: [{ valueKda: null, unit: 'kDa', frac: 0.5 }] }) === ' | -' && texts({ labels: [] }) === ' | -', 'no value: no unit')
  // Prompt 342 (SU-4): the menu asks the layout itself
  const misfit = (o: Partial<MwLabelLayoutInput>, position: MwUnitPosition): string => {
    const m = mwUnitMisfit({ ...base, ...o }, position)
    return m ? `${m.reason} ${m.instead}` : '-'
  }
  check(POSITIONS.every((position) => misfit({}, position) === '-'), 'SU-4: with room, every choice fits')
  check(misfit(low, 'above') === 'No room above the labels of this crop. Shown beside the labels instead.' && misfit(low, 'below') === 'No room below the labels of this crop. Shown beside the labels instead.', `SU-4: a low crop says so (${misfit(low, 'above')})`)
  check(misfit({ rect: { ...base.rect, width: 30 } }, 'beside') === 'The label column is too narrow. Shown above the labels instead.' && misfit({ labels: [{ valueKda: 50, unit: 'kDa', frac: 0.3 }, { valueKda: 500, unit: 'bp', frac: 0.6 }] }, 'above').startsWith('These labels have two different units.'), 'SU-4: a narrow column and two units have their own reason')
  // no setting: the drawing rule before schema v37, written out here (a tick from the crop's side, then the bare kDa number)
  for (const labelSide of ['left', 'right'] as const) {
    const old = layoutMwLabels({ ...base, labels: withUnit('kDa'), position: null, labelSide, labelSpacing: 2 })
    const from = labelSide === 'left' ? 80 : 0
    const out = labelSide === 'left' ? -1 : 1
    check(old.unit === null && old.placed === null && old.labelX === from + out * 12 && old.labels.every((l, i) => l.text === String(base.labels[i].valueKda) && l.y === 100 + base.labels[i].frac * 60 && l.tickX1 === from && l.tickX2 === from + out * 10), `no setting, labels ${labelSide}: the old texts, ticks and places`)
  }
  check(texts({ position: null, labels: withUnit('nt') }) === '3000 nt 1500 nt 500 nt | -', 'no setting, nt: every number with its unit, as before')
}

// ---------------------------------------------------------------- the figure
interface Figure { id: string; cropIds: string[] }
async function makeFigure(db: Database.Database, library: string, title: string, rows: Array<{ unit: MwUnit; sizes: number[]; cropY?: number }>): Promise<Figure> {
  const src = path.join(root, 'unit-src')
  fs.mkdirSync(src, { recursive: true })
  const id = createBlankPanel(db, { parentId: null, title, numLanes: 1, notes: '', tagNames: [] }).id
  db.prepare('UPDATE figure_panels SET column_widths_json = ? WHERE id = ?').run(JSON.stringify(WIDTHS), id)
  const cropIds: string[] = []
  for (const [i, spec] of rows.entries()) {
    const file = path.join(src, `${title} ${i}.png`)
    const px = Buffer.alloc(400 * 200, 235)
    spec.sizes.forEach((size, k) => {
      for (let y = 80 + k * 20 - 3; y < 80 + k * 20 + 3; y++) for (let x = 60 + ((size + i) % 30); x < 340; x++) px[y * 400 + x] = 60
    })
    await sharp(px, { raw: { width: 400, height: 200, channels: 1 } }).png().toFile(file)
    const imageId = await importOne(db, library, file, 'image/png')
    const crop = createAnnotation(db, { imageId, tool: 'rectangle', geometry: { x: 20, y: spec.cropY ?? 50, width: 360, height: 100, rotationDeg: 0 } }).id
    spec.sizes.forEach((size, k) => createMwMark(db, { imageId, position: { x: 24, y: 80 + k * 20 }, annotationIds: [crop], valueKda: size, valueUnit: spec.unit }))
    const cell = getPanelWithContents(db, id)!.cells.find((c) => c.row_id === getPanelWithContents(db, id)!.rows[i].id && c.column_start === 1)!
    insertCropIntoCell(db, cell.id, crop, WIDTHS[1])
    cropIds.push(crop)
  }
  return { id, cropIds }
}
const load = (db: Database.Database, id: string): FigurePanelContents => getPanelWithContents(db, id)!
const withPosition = (c: FigurePanelContents, position: MwUnitPosition | null): FigurePanelContents => ({ ...c, panel: { ...c.panel, mw_unit_position: position } })

function database(db: Database.Database, library: string, fig: Figure): void {
  log.push('2. the setting in the library')
  const stored = (id: string): string | null => (db.prepare('SELECT mw_unit_position AS v FROM figure_panels WHERE id = ?').get(id) as { v: string | null }).v
  check(stored(fig.id) === 'beside', 'a new figure is `beside`')
  const seq = currentCommandSeq(db)
  updateMwUnitPosition(db, fig.id, 'below')
  check(stored(fig.id) === 'below' && currentCommandSeq(db) === seq + 1 && JSON.stringify(historyList(db)).includes('Change size unit'), 'a change is one undo step, `Change size unit`')
  const copy = createPanelFromSource(db, { sourceId: fig.id, parentId: null, title: 'Copy', notes: '', tagNames: [], asTemplate: false, stripImages: false }).id
  check(stored(copy) === 'below', 'a copy of the figure keeps it')
  undo(db)
  undo(db)
  check(stored(fig.id) === 'beside', 'undo gives the old setting')
  lockFigurePanel(db, fig.id)
  let refused = ''
  try {
    updateMwUnitPosition(db, fig.id, 'none')
  } catch (error) {
    refused = error instanceof Error ? error.message : String(error)
  }
  check(refused === FIGURE_LOCKED_ERROR && stored(fig.id) === 'beside', `a locked figure refuses it (${refused})`)
  undo(db)

  const c = load(db, fig.id)
  const hashes = (panel: Record<string, unknown>): string => {
    const rest = { rows: c.rows, cells: c.cells, groups: c.groups, shapes: c.shapes } as never as { rows: never[]; cells: never[]; groups: never[]; shapes: never[] }
    return `${figureContentHash({ panel: { ...panel }, ...rest, sources: [] })} ${figureFingerprint({ panel: { ...panel }, ...rest, annotations: [], images: [], mwMarks: [], mwMarkCrops: [], hiddenChannels: [], quantRegions: [] })}`
  }
  const without: Record<string, unknown> = { ...c.panel }
  delete without['mw_unit_position']
  check(hashes({ ...without, mw_unit_position: null }) === hashes(without) && hashes({ ...without, mw_unit_position: 'below' }) !== hashes(without), 'no setting: both figure hashes are those of a row without the column; a setting changes them')
  db.prepare('UPDATE figure_panels SET mw_unit_position = NULL WHERE id = ?').run(fig.id)
  const bare = collectStoredFacts(db, library, fig.id)!.figure
  db.prepare("UPDATE figure_panels SET mw_unit_position = 'beside' WHERE id = ?").run(fig.id)
  const set = collectStoredFacts(db, library, fig.id)!.figure
  check(Object.keys(bare).sort().join() === 'id,lockedAt,name' && set.mwUnitPosition === 'beside', `no setting: the passport's figure has the old fields only (${Object.keys(bare).join(', ')}); a set one names it`)
}

// ---------------------------------------------------------------- 5. one crop's own choice (Prompt 342)
const rowCellsOf = (c: FigurePanelContents, row: number): FigureCellRow[] => c.cells.filter((x) => x.row_id === c.rows[row].id).sort((a, b) => a.column_start - b.column_start)
const cropCellOf = (c: FigurePanelContents, row: number): FigureCellRow => rowCellsOf(c, row).find((x) => x.content_type === 'crop')!
// the choice each crop's size labels are drawn with, one text per row (`above+below` when the sides differ)
const drawnChoices = (db: Database.Database, id: string): string => {
  const c = load(db, id)
  return c.rows.map((_r, i) => rowCellsOf(c, i)).filter((cells) => cells.some((x) => x.content_type === 'crop')).map((cells) => [...new Set(mwLabelCellsOf(cells.find((x) => x.content_type === 'crop')!, cells).map((x) => String(mwUnitPositionOf(x, c.panel))))].join('+')).join(', ')
}
const ownOf = (db: Database.Database, id: string): string => load(db, id).cells.map((c) => ownMwUnitPosition(c.style_json)).filter((v) => v !== null).join()
const hashOf = (db: Database.Database, id: string): string => {
  const c = load(db, id)
  const rest = { rows: c.rows, cells: c.cells, groups: c.groups, shapes: c.shapes } as never as { rows: never[]; cells: never[]; groups: never[]; shapes: never[] }
  return `${figureContentHash({ panel: { ...c.panel } as never, ...rest, sources: [] })} ${figureFingerprint({ panel: { ...c.panel } as never, ...rest, annotations: [], images: [], mwMarks: [], mwMarkCrops: [], hiddenChannels: [], quantRegions: [] })}`
}

async function perCrop(db: Database.Database, library: string, fig: Figure): Promise<void> {
  log.push('5. one crop has its own choice')
  const cropCell = (row: number): string => cropCellOf(load(db, fig.id), row).id
  const undoTo = (seq: number): void => {
    for (let i = 0; i < 20 && currentCommandSeq(db) > seq; i++) undo(db)
  }
  db.prepare('UPDATE figure_panels SET mw_unit_position = NULL WHERE id = ?').run(fig.id)
  const oldHash = hashOf(db, fig.id)
  const oldCells = JSON.stringify(load(db, fig.id).cells)
  updateCropMwUnitPosition(db, cropCell(0), 'above')
  check(drawnChoices(db, fig.id) === 'above, null' && hashOf(db, fig.id) !== oldHash, `SU-1: a figure without a setting: the first crop is above, the second unchanged (${drawnChoices(db, fig.id)})`)
  undo(db)
  check(hashOf(db, fig.id) === oldHash && JSON.stringify(load(db, fig.id).cells) === oldCells, 'SU-5: after one undo the old figure is and hashes as before')
  updateCropMwUnitPosition(db, cropCell(0), 'above')
  updateMwUnitPosition(db, fig.id, null)
  check(drawnChoices(db, fig.id) === 'null, null' && hashOf(db, fig.id) === oldHash, 'SU-3: `Use for every crop` from a crop without a choice: the old look, and the old hash')
  undo(db)
  undo(db)
  db.prepare("UPDATE figure_panels SET mw_unit_position = 'beside' WHERE id = ?").run(fig.id)

  const seq = currentCommandSeq(db)
  updateCropMwUnitPosition(db, cropCell(0), 'beside')
  check(currentCommandSeq(db) === seq && ownOf(db, fig.id) === '', 'the choice a crop already has: no undo step, nothing stored')
  updateCropMwUnitPosition(db, cropCell(0), 'above')
  check(drawnChoices(db, fig.id) === 'above, beside' && currentCommandSeq(db) === seq + 1 && load(db, fig.id).panel.mw_unit_position === 'beside' && JSON.stringify(historyList(db)).includes('Change size unit'), `SU-1, SU-2: one crop changes, one undo step (${drawnChoices(db, fig.id)})`)
  const label = rowCellsOf(load(db, fig.id), 1)[0]
  updateCropMwUnitPosition(db, label.id, 'none')
  check(drawnChoices(db, fig.id) === 'above, none', `SU-1: the same from a size label (${drawnChoices(db, fig.id)})`)
  let refused = ''
  try {
    updateCropMwUnitPosition(db, rowCellsOf(load(db, fig.id), 0)[2].id, 'none')
  } catch (error) {
    refused = error instanceof Error ? error.message : String(error)
  }
  check(refused === 'This crop has no size labels.', `a protein-name label has no size unit (${refused})`)

  // passports: the export's and the stored one
  const facts = [(await collectFigureFacts(db, library, fig.id, { layout: null, hashCrops: false })).cells, collectStoredFacts(db, library, fig.id)!.cells]
  check(facts.every((cells) => cells.map((c) => c.mwUnitPosition).join() === 'above,none'), `SU-5: both passport readers name each crop's own choice (${facts.map((cells) => cells.map((c) => c.mwUnitPosition).join()).join(' / ')})`)

  // SU-5: everything that copies a figure or a cell
  const from = (sourceId: string, asTemplate: boolean, stripImages: boolean, title: string): string => createPanelFromSource(db, { sourceId, parentId: null, title, notes: '', tagNames: [], asTemplate, stripImages }).id
  const copy = from(fig.id, false, false, 'Unit copy')
  const template = from(fig.id, true, true, 'Unit template')
  const fromTemplate = from(template, false, true, 'Unit from template')
  check(drawnChoices(db, copy) === 'above, none' && ownOf(db, template) === 'above,none' && ownOf(db, fromTemplate) === 'above,none', `SU-5: a duplicate, a template and a figure from it keep them (${drawnChoices(db, copy)}; ${ownOf(db, template)}; ${ownOf(db, fromTemplate)})`)
  const first = rowCellsOf(load(db, fromTemplate), 0)[1]
  insertCropIntoCell(db, first.id, fig.cropIds[1], WIDTHS[1])
  check(drawnChoices(db, fromTemplate) === 'above', `SU-5: a crop placed in that figure is drawn with the template's choice (${drawnChoices(db, fromTemplate)})`)

  const other = createBlankPanel(db, { parentId: null, title: 'Unit paste', numLanes: 1, notes: '', tagNames: [] }).id
  const c = load(db, fig.id)
  pasteRange(db, other, 0, 0, buildCellClipboard({ r0: 0, r1: 0, c0: 0, c1: 2 }, c.rows, c.cells, new Map(c.groups.map((g) => [g.id, g]))))
  check(drawnChoices(db, other) === 'above', `SU-5: copied and pasted cells keep it (${drawnChoices(db, other)})`)

  // what must not carry or lose it
  const mark = currentCommandSeq(db)
  clearCellFormatting(db, load(db, fig.id).cells.map((x) => x.id))
  check(drawnChoices(db, fig.id) === 'above, none', 'Clear formatting keeps it')
  undoTo(mark)
  const [label0] = rowCellsOf(load(db, fig.id), 0)
  fillRange(db, { panelId: fig.id, sourceCellIds: [label0.id], perpendicular: false, axis: 'row', rangeStart: 1, rangeEnd: 1, forceVerbatimCopy: false })
  check(drawnChoices(db, fig.id) === 'above, none', `the fill handle fills the look, not the choice (${drawnChoices(db, fig.id)})`)
  undoTo(mark)
  swapMwProteinSides(db, cropCell(0))
  const swapped = rowCellsOf(load(db, fig.id), 0)
  check(drawnChoices(db, fig.id) === 'above, none' && ownMwUnitPosition(swapped[0].style_json) === null && ownMwUnitPosition(swapped[2].style_json) === 'above', 'swapping the sides takes it along')
  undoTo(mark)
  insertBoundAnnotationCell(db, rowCellsOf(load(db, fig.id), 0)[2].id, fig.cropIds[0], 'right', 'right')
  check(drawnChoices(db, fig.id) === 'above, none' && ownOf(db, fig.id) === 'above,above,none', `size labels added on the other side take the crop's choice (${ownOf(db, fig.id)})`)
  updateCropMwUnitPosition(db, rowCellsOf(load(db, fig.id), 0)[2].id, 'below')
  check(ownOf(db, fig.id) === 'below,below,none', `one choice covers both sides of a crop (${ownOf(db, fig.id)})`)
  undo(db)
  check(ownOf(db, fig.id) === 'above,above,none', 'and one undo takes both back')
  undoTo(mark)
  clearCellContent(db, rowCellsOf(load(db, fig.id), 0).map((x) => x.id))
  insertCropIntoCell(db, rowCellsOf(load(db, fig.id), 0)[1].id, fig.cropIds[1], WIDTHS[1])
  check(drawnChoices(db, fig.id) === 'beside, none', `a new crop in cleared cells starts with the figure's setting (${drawnChoices(db, fig.id)})`)
  undoTo(mark)
  check(drawnChoices(db, fig.id) === 'above, none', 'undo brings every one of these back')

  // a share, added to another library (a review package copies its rows with the same function)
  const out = path.join(root, 'share-out')
  const libraryB = path.join(root, 'library-b')
  fs.mkdirSync(out)
  fs.mkdirSync(libraryB)
  const share = await createShare(db, library, { target: { kind: 'figures', figureIds: [fig.id], name: 'Unit share' }, folder: out, figures: [], includeNames: false, everyChannel: true, zip: false, withoutMissing: false, appVersion: '0.3.14-test', pdfPageSize: 'figure', background: 'white' })
  const dbB = openOrCreateProjectDatabase(libraryB)
  try {
    const opened = await openShare(share.folderPath)
    await addShare(dbB, libraryB, opened, { intoFolderId: null })
    await closeShare(opened.token)
    const added = (dbB.prepare("SELECT id FROM figure_panels").all() as Array<{ id: string }>).map((r) => drawnChoices(dbB, r.id))
    check(added.join(' | ') === 'above, none', `SU-5: a shared figure keeps them in the other library (${added.join(' | ')})`)
  } finally {
    dbB.close()
  }

  // SU-3
  updateMwUnitPosition(db, fig.id, 'each')
  check(drawnChoices(db, fig.id) === 'each, each' && ownOf(db, fig.id) === '' && currentCommandSeq(db) === mark + 1, 'SU-3: `Use for every crop` gives every crop the value')
  undo(db)
  check(drawnChoices(db, fig.id) === 'above, none', 'SU-3: one undo gives every crop its own back')
  lockFigurePanel(db, fig.id)
  refused = ''
  try {
    updateCropMwUnitPosition(db, cropCell(0), 'below')
  } catch (error) {
    refused = error instanceof Error ? error.message : String(error)
  }
  check(refused === FIGURE_LOCKED_ERROR, `a locked figure refuses it (${refused})`)
  undoTo(mark)
  updateCropMwUnitPosition(db, cropCell(1), 'beside')
}

// ---------------------------------------------------------------- 3. the exports
interface SvgText { text: string; x: number; y: number; anchor: string }
const svgTexts = (svg: string): SvgText[] =>
  [...svg.matchAll(/<text ([^>]*)>([^<]*)<\/text>/g)].map((m) => {
    const at = (name: string): string => new RegExp(`(?:^| )${name}="([^"]*)"`).exec(m[1])?.[1] ?? ''
    return { text: m[2], x: Number(at('x')), y: Number(at('y')), anchor: at('text-anchor') }
  })
interface Ink { x0: number; y0: number; x1: number; y1: number }
// where two pictures of one size differ, per half of the picture (the protein row and the DNA row), in figure units
async function inkOf(a: Buffer, b: Buffer, split: number, scale: number, offset = { x: 0, y: 0 }): Promise<Array<Ink | null>> {
  const [p, q] = await Promise.all([a, b].map((f) => sharp(f).removeAlpha().raw().toBuffer({ resolveWithObject: true })))
  if (p.info.width !== q.info.width || p.info.height !== q.info.height) throw new Error('the pictures have different sizes')
  const out: Array<Ink | null> = [null, null]
  for (let y = 0; y < p.info.height; y++) for (let x = 0; x < p.info.width; x++) {
    const i = (y * p.info.width + x) * p.info.channels
    if (Math.abs(p.data[i] - q.data[i]) + Math.abs(p.data[i + 1] - q.data[i + 1]) + Math.abs(p.data[i + 2] - q.data[i + 2]) < 120) continue
    const fx = (x - offset.x) / scale
    const fy = (y - offset.y) / scale
    const half = fy < split ? 0 : 1
    const o = out[half] ?? (out[half] = { x0: fx, y0: fy, x1: fx, y1: fy })
    out[half] = { x0: Math.min(o.x0, fx), y0: Math.min(o.y0, fy), x1: Math.max(o.x1, fx + 1 / scale), y1: Math.max(o.y1, fy + 1 / scale) }
  }
  return out
}
// the ink of a right-aligned text ends at its x and stands on its baseline (`p` goes below it)
const inkAt = (ink: Ink | null, t: SvgText, eps: number): boolean => ink !== null && near(ink.x1, t.x, eps) && ink.y0 < t.y - 4 && ink.y1 > t.y - eps && ink.y1 < t.y + 3 + eps
const show = (ink: Ink | null): string => (ink ? `${ink.x0.toFixed(1)}-${ink.x1.toFixed(1)} x ${ink.y0.toFixed(1)}-${ink.y1.toFixed(1)}` : 'nothing')

const UNITS = ['kDa', 'kb']
const unitTexts = (svg: string): SvgText[] => svgTexts(svg).filter((t) => UNITS.includes(t.text))

async function exportsPart(db: Database.Database, library: string, fig: Figure, perCropFigure: Figure): Promise<{ svg: Map<MwUnitPosition, SvgText[]>; split: number }> {
  log.push('3. SVG, PNG, PDF and Open Blot of a figure with a protein and a DNA crop')
  const win: BrowserWindow = await openExporterWindow(path.join(root, 'work'), { db, root: library })
  const svg = new Map<MwUnitPosition, SvgText[]>()
  let split: number
  try {
    const c = load(db, fig.id)
    const out = new Map<MwUnitPosition | null, ExportedFigure>()
    for (const position of [...POSITIONS, null]) out.set(position, await exportContents(win, withPosition(c, position)))
    const first = out.get('none')!
    check(first.failed === 0 && first.pngLayout.crops.length === 2, `both crops are drawn (${first.pngLayout.crops.length}, ${first.failed} failed)`)
    split = first.pngLayout.crops[1].rect.y - 1
    const numbers = svgTexts(first.svg).map((t) => t.text).filter((t) => t !== '')
    check(['70', '50', '35', '3', '1.5', '0.5'].every((n) => numbers.includes(n)) && unitTexts(first.svg).length === 0, `No unit: bare numbers (${numbers.join(' ')})`)
    const each = svgTexts(out.get('each')!.svg).map((t) => t.text)
    check(['70 kDa', '50 kDa', '35 kDa', '3 kb', '1.5 kb', '0.5 kb'].every((n) => each.includes(n)), 'After every number: every label with its unit')
    for (const position of ['beside', 'above', 'below'] as const) {
      const e = out.get(position)!
      const units = unitTexts(e.svg)
      svg.set(position, units)
      const labels = svgTexts(e.svg)
      const near70 = labels.find((t) => t.text === '70')!
      const near35 = labels.find((t) => t.text === '35')!
      const u = units[0]
      const placed = position === 'beside' ? u.x < near70.x - 8 && near(u.y, (near70.y + near35.y) / 2, 1) : near(u.x, near70.x) && (position === 'above' ? u.y < near70.y - 8 : u.y > near35.y + 8)
      check(units.map((t) => t.text).join() === 'kDa,kb' && placed, `${position}, SVG: kDa once and kb once, in place (${units.map((t) => `${t.text} at ${t.x.toFixed(1)}, ${t.y.toFixed(1)}`).join('; ')})`)
      const ink = await inkOf(Buffer.from(e.png, 'base64'), Buffer.from(first.png, 'base64'), split, 3)
      check(inkAt(ink[0], units[0], 0.7) && inkAt(ink[1], units[1], 0.7), `${position}, PNG: the unit's ink is at the SVG's place (${ink.map(show).join('; ')})`)
      const file = path.join(root, `${position}.pdf`)
      await writeFiguresPdf(db, library, { filePath: file, title: position, pages: [{ panelId: fig.id, svg: e.svg, layout: null, failedCropCells: 0, sourceChangedSinceLock: false }], pageSize: 'figure', background: 'white', appVersion: '0.3.12-test', noPassport: true })
      const objs = pdfObjects(fs.readFileSync(file))
      const size = /<svg[^>]*?width="([\d.]+)/.exec(e.svg)
      const runs = pdfTextRuns(objs)
      // the numbers give the scale of the page: the 70 and 35 labels are one x, so the y of two labels and the height of the unit between or beside them are compared
      // (Chromium writes a run per glyph: a text is found by its glyphs in a row)
      const startOf = (text: string): (typeof runs)[number] | undefined => runs.find((_r, i) => runs.slice(i, i + text.length).map((r) => r.text).join('') === text)
      const a70 = startOf('70')
      const a35 = startOf('35')
      const aUnit = startOf('kDa')
      const k = a70 && a35 ? (a35.y - a70.y) / (near35.y - near70.y) : NaN
      check(pdfText(objs).includes('kDa') && a70 !== undefined && aUnit !== undefined && near((aUnit.y - a70.y) / k, u.y - near70.y, 0.5) && (position === 'beside' ? aUnit.x < a70.x : near((aUnit.x - a70.x) / k, -7, 7)), `${position}, PDF: kDa at the same place (${aUnit ? `${((aUnit.y - (a70?.y ?? 0)) / k).toFixed(2)} below the 70, SVG ${(u.y - near70.y).toFixed(2)}` : `runs: ${runs.map((r) => r.text).join(' ')}`}; width ${size?.[1] ?? '?'})`)
    }
    // no setting: a kDa crop looks as with bare numbers, a kb crop says its unit on every number (the rule before units could be placed)
    const nullTexts = svgTexts(out.get(null)!.svg).map((t) => t.text)
    check(['70', '50', '35', '3 kb', '1.5 kb', '0.5 kb'].every((n) => nullTexts.includes(n)), `no setting: ${nullTexts.filter((t) => t !== '').join(' ')}`)

    // Prompt 342 (SU-5): the first crop above, the second beside, in one picture
    const own = load(db, perCropFigure.id)
    const mixed = await exportContents(win, own)
    const bare = await exportContents(win, { ...withPosition(own, 'none'), cells: own.cells.map((x) => (ownMwUnitPosition(x.style_json) ? { ...x, style_json: '{"wrap":false}' } : x)) })
    const mixedUnits = unitTexts(mixed.svg)
    const numbersAt = svgTexts(mixed.svg).filter((t) => t.text === '70')
    check(mixedUnits.length === 2 && near(mixedUnits[0].x, numbersAt[0].x) && mixedUnits[0].y < numbersAt[0].y - 8 && mixedUnits[1].x < numbersAt[1].x - 8, `one crop above, the other beside, SVG (${mixedUnits.map((t) => `${t.x.toFixed(1)}, ${t.y.toFixed(1)}`).join('; ')})`)
    const mixedInk = await inkOf(Buffer.from(mixed.png, 'base64'), Buffer.from(bare.png, 'base64'), mixed.pngLayout.crops[1].rect.y - 1, 3)
    check(inkAt(mixedInk[0], mixedUnits[0], 0.7) && inkAt(mixedInk[1], mixedUnits[1], 0.7), `the PNG has them at the SVG's places (${mixedInk.map(show).join('; ')})`)

    // Open Blot: the package made with these exact files
    const e = out.get('beside')!
    db.prepare("UPDATE figure_panels SET mw_unit_position = 'beside' WHERE id = ?").run(fig.id)
    const zipPath = path.join(root, 'unit.openblot.zip')
    const built = await buildOpenBlotPackage(db, library, {
      panelId: fig.id, zipPath, png: new Uint8Array(Buffer.from(e.png, 'base64')), pngLayout: e.pngLayout, svg: e.svg, failedCropCells: 0, sourceChangedSinceLock: false, appVersion: '0.3.12-test',
      deposit: { title: 'Units', creators: [{ name: 'A. Tester', orcid: null }], description: 'Synthetic', licence: 'CC BY 4.0', keywords: [] }
    })
    const files = await unzip(zipPath)
    const json = JSON.parse(files.get('openblot.json')!.toString('utf8')) as OpenBlotJson
    const markers = json.panels.flatMap((p) => (p.mwMarkers ?? []).map((m) => `${m.kda} ${m.unit ?? '-'}`))
    check(built.sizeBytes > 0 && markers.sort().join(', ') === '1500 kb, 3000 kb, 35 -, 50 -, 500 kb, 70 -', `Open Blot: the markers with their unit, the number in bp (${markers.join(', ')})`)
    check(unitTexts(files.get('figure/figure.svg')!.toString('utf8')).map((t) => `${t.x} ${t.y}`).join() === unitTexts(e.svg).map((t) => `${t.x} ${t.y}`).join() && files.get('figure/figure.png')!.length > 0, 'Open Blot: its figure files show the unit where the export does')
  } finally {
    win.destroy()
    releaseExporterIpc()
  }
  return { svg, split }
}
function unzip(zipPath: string): Promise<Map<string, Buffer>> {
  return new Promise((resolve, reject) => {
    const out = new Map<string, Buffer>()
    yauzl.open(zipPath, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(err)
      zip.on('entry', (entry: yauzl.Entry) => {
        zip.openReadStream(entry, (e2, stream) => {
          if (e2 || !stream) return reject(e2)
          const parts: Buffer[] = []
          stream.on('data', (d: Buffer) => parts.push(d))
          stream.on('end', () => {
            out.set(entry.fileName, Buffer.concat(parts))
            zip.readEntry()
          })
        })
      })
      zip.on('end', () => resolve(out))
      zip.on('error', reject)
      zip.readEntry()
    })
  })
}

// ---------------------------------------------------------------- 4. the real app
interface Geo { left: number; top: number; width: number; height: number; cols: number[]; rows: number[] }
const geo = (a: RealApp): Promise<Geo> =>
  a.js<Geo>(`(() => { const c = document.querySelector('.bs-figure-grid-canvas'); const b = c.getBoundingClientRect(); const num = (s) => (s ? s.split(',').map(Number) : [])
    return { left: b.left, top: b.top, width: b.width, height: b.height, cols: num(c.dataset.columnCenters), rows: num(c.dataset.rowCenters) } })()`)

async function openMenu(a: RealApp, col = 0, row = 0): Promise<string[]> {
  const g = await geo(a)
  const at = { x: Math.round(g.left + g.cols[col]), y: Math.round(g.top + g.rows[row]) }
  a.win.webContents.sendInputEvent({ type: 'mouseMove', ...at })
  a.win.webContents.sendInputEvent({ type: 'mouseDown', ...at, button: 'right', clickCount: 1 })
  a.win.webContents.sendInputEvent({ type: 'mouseUp', ...at, button: 'right', clickCount: 1 })
  await a.waitFor(`document.querySelector('[data-menu-label="Size unit"]') !== null`, 5000)
  await a.js(`document.querySelector('[data-menu-label="Size unit"]').scrollIntoView({ block: 'nearest' })`)
  const c = await a.centerOf('[data-menu-label="Size unit"]')
  if (!c) return []
  await a.hover(c.x, c.y)
  await a.waitFor(`document.querySelector('.bs-context-menu-choices') !== null`, 3000)
  return a.js<string[]>(`[...document.querySelectorAll('.bs-context-menu-choices [role=menuitemradio]')].map((b) => (b.disabled ? '-' : '') + (b.getAttribute('aria-checked') === 'true' ? '*' : '') + b.querySelector('.bs-context-menu-choice-label').textContent.trim())`)
}

async function realAppPart(fixtureLibrary: string, figureId: string, perCropId: string, drawn: { svg: Map<MwUnitPosition, SvgText[]>; split: number }): Promise<void> {
  log.push('4. the real app')
  const a = await launchRealApp(root)
  const errors: string[] = []
  a.win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 3) errors.push(message)
  })
  await a.clickEl(`b => (b.textContent || '').trim() === 'Assemble'`)
  await a.sleep(800)
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(1280, 800)
  const opened = await a.js<boolean>(`(() => { const r = [...document.querySelectorAll('.bs-tree-cell--name')].filter((e) => (e.textContent || '').trim() === ${JSON.stringify(FIGURE)}); if (!r[0]) return false; r[0].click(); return true })()`)
  await a.sleep(2000)
  check(opened, `the figure "${FIGURE}" opens`)
  fs.mkdirSync(SHOTS, { recursive: true })
  const setting = (): string | null => {
    const db = openOrCreateProjectDatabase(fixtureLibrary)
    try {
      return (db.prepare('SELECT mw_unit_position AS v FROM figure_panels WHERE id = ?').get(figureId) as { v: string | null }).v
    } finally {
      db.close()
    }
  }
  const labels = MW_UNIT_POSITIONS.map((choice) => choice.label)
  const picture = async (): Promise<{ png: Buffer; g: Geo }> => {
    await a.js(`(() => { const c = document.querySelector('.bs-figure-grid-canvas'); c.focus(); c.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })()`)
    await a.hover(5, 790)
    await a.sleep(500)
    const g = await geo(a)
    return { png: (await a.win.webContents.capturePage({ x: Math.round(g.left), y: Math.round(g.top), width: Math.floor(g.width), height: Math.floor(Math.min(g.height, 790 - g.top)) })).toPNG(), g }
  }
  let ticked = 'beside'
  const shots = new Map<MwUnitPosition, { png: Buffer; g: Geo }>()
  for (const position of ['none', 'beside', 'above', 'below', 'each'] as const) {
    const menu = await openMenu(a)
    check(menu.length === 5 && menu.every((m, i) => m === `${POSITIONS[i] === ticked ? '*' : ''}${labels[i]}`), `the menu shows the five choices, the current one ticked (${menu.join(' / ')})`)
    if (position === 'none') await a.shot(path.join(SHOTS, 'menu.png'))
    await a.clickEl(`b => b.textContent.trim() === ${JSON.stringify(labels[POSITIONS.indexOf(position)])}`, '.bs-context-menu-choices [role=menuitemradio]')
    await a.sleep(500)
    // Prompt 342 CHANGED THIS STEP: a choice is the crop's own; `Use for every crop` makes it the figure's, for the comparison with the export below
    check(setting() === ticked, `${position}: the figure's setting is not touched by one crop's choice`)
    await openMenu(a, 1)
    await a.clickEl(`b => b.dataset.menuLabel === 'Use for every crop'`, '.bs-context-menu-choices [role=menuitem]')
    await a.sleep(500)
    check(setting() === position, `${position} is stored by \`Use for every crop\``)
    ticked = position
    const p = await picture()
    shots.set(position, p)
    fs.writeFileSync(path.join(SHOTS, `${position}.png`), p.png)
  }
  const none = shots.get('none')!
  // the canvas' own scale and margins, from the column and row centres it publishes against the export's
  const scale = (none.g.cols[1] - none.g.cols[0]) / (WIDTHS[0] / 2 + WIDTHS[1] / 2)
  for (const position of ['beside', 'above', 'below'] as const) {
    const units = drawn.svg.get(position)!
    const offset = { x: none.g.cols[0] - (WIDTHS[0] / 2) * scale, y: none.g.rows[0] - (drawn.split / 2) * scale }
    const ink = await inkOf(shots.get(position)!.png, none.png, drawn.split, scale, offset)
    check(inkAt(ink[0], units[0], 1.5) && inkAt(ink[1], units[1], 1.5), `${position}, on screen: the unit is where the export has it (${ink.map(show).join('; ')} at ${(scale * 100).toFixed(0)} %; export ${units.map((t) => `${t.x.toFixed(1)}, ${t.y.toFixed(1)}`).join('; ')})`)
  }

  // Prompt 342 (SU-1..SU-4): a figure whose second crop has no room above its first label
  await a.js(`[...document.querySelectorAll('.bs-tree-cell--name')].find((e) => (e.textContent || '').trim() === ${JSON.stringify(PER_CROP)}).click()`)
  await a.sleep(2000)
  const choicesNow = (): string => {
    const db = openOrCreateProjectDatabase(fixtureLibrary)
    try {
      return drawnChoices(db, perCropId)
    } finally {
      db.close()
    }
  }
  const notes = (): Promise<string[]> => a.js<string[]>(`[...document.querySelectorAll('.bs-context-menu-choices .bs-context-menu-item')].map((b) => (b.querySelector('.bs-context-menu-note')?.textContent || ''))`)
  const close = (): Promise<unknown> => a.js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`)
  check(choicesNow() === 'above, beside', `the figure to start with (${choicesNow()})`)
  const m1 = await openMenu(a, 1, 1)
  const n1 = await notes()
  check(m1.join() === ['*' + labels[0], '-' + labels[1], labels[2], labels[3], labels[4]].join(), `right-click on the second crop: \`Above the labels\` is greyed (${m1.join(' / ')})`)
  check(n1.join('|') === '|No room above the labels of this crop.||||', `its reason stands under it (${n1.join('|')})`)
  await a.shot(path.join(SHOTS, 'per-crop-menu.png'))
  const cut = await a.js<string>(`JSON.stringify([...document.querySelectorAll('.bs-context-menu, .bs-context-menu-choices')].map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, innerWidth - r.right, innerHeight - r.bottom].map(Math.round) }).filter((r) => r.some((v) => v < 0)))`)
  check(cut === '[]', `the menu and its choices are inside the window (${cut})`)
  await a.clickEl(`b => b.dataset.menuLabel === ${JSON.stringify(labels[1])}`, '.bs-context-menu-choices button')
  await a.sleep(300)
  check(choicesNow() === 'above, beside', 'a press on the greyed choice changes nothing')
  await close()
  await openMenu(a, 1, 1)
  await a.clickEl(`b => b.dataset.menuLabel === ${JSON.stringify(labels[2])}`, '.bs-context-menu-choices button')
  await a.sleep(500)
  check(choicesNow() === 'above, below', `the second crop is below, the first stays above (${choicesNow()})`)
  await a.shot(path.join(SHOTS, 'per-crop-figure.png'))
  const m0 = await openMenu(a, 1, 0)
  const n0 = await notes()
  check(m0[1] === '*' + labels[1] && n0[5] === 'Does not fit 1 other crop, which shows it another way.', `the first crop's menu says that its choice does not fit the other crop (${n0[5]})`)
  await a.clickEl(`b => b.dataset.menuLabel === 'Use for every crop'`, '.bs-context-menu-choices button')
  await a.sleep(500)
  check(choicesNow() === 'above, above', `every crop has it (${choicesNow()})`)
  const m2 = await openMenu(a, 0, 1)
  const n2 = await notes()
  check(m2[1] === '-*' + labels[1] && n2[1] === 'No room above the labels of this crop. Shown beside the labels instead.', `SU-4: a stored choice that does not fit is ticked, greyed and says what is drawn (${n2[1]})`)
  check(n2[5] === 'Every crop already uses this choice.', `\`Use for every crop\` is greyed when nothing would change (${n2[5]})`)
  await a.shot(path.join(SHOTS, 'per-crop-stored-misfit.png'))
  await close()
  check(errors.length === 0, `no renderer error (${errors.join(' | ').slice(0, 300) || 'none'})`)
}

async function run(): Promise<void> {
  pure()
  const problem = buildProblem()
  if (problem) {
    check(false, problem)
    return
  }
  const fixture = await buildFixture(root)
  const db = openOrCreateProjectDatabase(fixture.library)
  let fig: Figure
  let own: Figure
  let drawn: Awaited<ReturnType<typeof exportsPart>>
  try {
    fig = await makeFigure(db, fixture.library, FIGURE, [{ unit: 'kDa', sizes: [70, 50, 35] }, { unit: 'kb', sizes: [3000, 1500, 500] }])
    database(db, fixture.library, fig)
    // the second crop starts just above its first label
    own = await makeFigure(db, fixture.library, PER_CROP, [{ unit: 'kDa', sizes: [70, 50, 35] }, { unit: 'kDa', sizes: [70, 50, 35], cropY: 74 }])
    await perCrop(db, fixture.library, own)
    drawn = await exportsPart(db, fixture.library, fig, own)
  } finally {
    db.close()
  }
  await realAppPart(fixture.library, fig.id, own.id, drawn)
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    check(false, `the run failed: ${error instanceof Error ? error.stack : String(error)}`)
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-figure-unit-position: all checks passed' : `verify-figure-unit-position: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
