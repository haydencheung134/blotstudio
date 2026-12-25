// Prompt 240 (spec Rev 310 IR-17) - `Finish ▾` has ONE `Copy · <format>` entry (the id `copyImage` stays) that replaces `Copy as image` and `Copy as SVG`: plain data and source checks.
//   - the entries and their order: Copy, Save to library, Save to another folder, Create review package, Get Figure Passport, Copy legend text;
//   - the label follows the remembered file type (PNG / SVG / TIFF); SVG copies SVG, PNG and TIFF copy a picture; a package shows Copy and `Re-draw and compare` only;
//   - no `Copy as image` / `Copy as SVG` / `object` entry is left in the Finish menu, the callouts of the basics tour's last step are one per entry, and Copy runs for real in the tour.
//   npm run verify -- --lane 240 --only finish-copy-entry --timeout 300
import fs from 'node:fs'
import path from 'node:path'
import { FINISH_ENTRIES, FIGURE_SAVE_FORMATS, FORMAT_ROW_HEADER, copyFormatFor, finishDefaultAction, finishEntries, finishEntryFormatHint, finishEntryLabel } from '../src/renderer/src/components/figures/finishMenu'
import { TUTORIAL_FINISH_CALLOUTS, TUTORIAL_FINISH_REAL, TUTORIAL_FINISH_TOASTS } from '../src/shared/tutorialSteps'

let failures = 0
function check(cond: boolean, label: string): void {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const read = (f: string): string => fs.readFileSync(path.join(process.cwd(), f), 'utf8')

const labelsFor = (viewOnly: boolean, format: 'png' | 'svg' | 'tiff'): string => finishEntries(viewOnly).map((e) => finishEntryLabel(e, format)).join(' | ')
// Prompt 284 (K-12) changed this deliberately: the format row above the entries shows the format, so no label names it, and `Save to library` (the main action)
// comes first, then Copy, then `Save as` (was `Save to another folder`)
check(finishEntries(false).map((e) => e.id).join() === 'saveLibrary,copyImage,saveElsewhere,createPackage,share,savePassport,exportOpenBlot,exportInteractive,copyLegend', 'the order (Prompt 284): Save to library, Copy, Save as, Create review package, Share (Prompt 273), Get Figure Passport, the two Open Blot exports (Prompt 300, OB-D1: right after the passport), Copy legend text')
check(labelsFor(false, 'png') === 'Save to library | Copy | Save as | Create review package | Share | Get Figure Passport | Export Open Blot package | Export interactive figure (HTML) | Copy legend text', `PNG labels (${labelsFor(false, 'png')})`)
check(labelsFor(false, 'svg') === labelsFor(false, 'png') && labelsFor(false, 'tiff') === labelsFor(false, 'png'), 'Prompt 284: the labels do not change with the format (the format row shows it)')
check(FIGURE_SAVE_FORMATS.every((f) => copyFormatFor(f) === (f === 'svg' ? 'svg' : 'png')), 'SVG copies SVG; PNG and TIFF copy a picture (a PNG; DEFAULT)')
check(!FINISH_ENTRIES.some((e) => /Copy as|object/i.test(e.label)) && !FINISH_ENTRIES.some((e) => (e.id as string) === 'copySvg'), 'no `Copy as image`, `Copy as SVG` or `object` entry, and no copySvg id')
check(finishEntries(true).map((e) => e.id).join() === 'copyImage,redrawCompare' && finishDefaultAction(true) === 'copyImage' && finishDefaultAction(false) === 'saveLibrary', 'a review package shows Copy and `Re-draw and compare`; the main part copies there, saves in a library')
check(labelsFor(true, 'png') === 'Copy | Re-draw and compare', `the package labels (${labelsFor(true, 'png')})`)

// Prompt 324 (spec Rev 343 FM-1, FM-2): the entries whose result follows the file type show it at their right edge; the format row is the LAST row, with a header
const hinted = (viewOnly: boolean, format: 'png' | 'svg' | 'tiff' | 'pdf'): string => finishEntries(viewOnly).filter((e) => finishEntryFormatHint(e, format, viewOnly) !== null).map((e) => `${e.id}=${finishEntryFormatHint(e, format, viewOnly)}`).join()
check(hinted(false, 'pdf') === 'saveLibrary=PDF,copyImage=PDF,saveElsewhere=PDF' && hinted(false, 'svg') === 'saveLibrary=SVG,copyImage=SVG,saveElsewhere=SVG', `FM-1: Save to library, Copy and Save as show the format; no other entry does (${hinted(false, 'pdf')})`)
check(hinted(true, 'pdf') === '', 'FM-1: a review package shows no format hint (no format row there; Copy is a picture)')
check(FORMAT_ROW_HEADER === 'File format', 'FM-2: the row header is `File format`')
const grid = read('src/renderer/src/components/figures/FigureGridCanvas.tsx')
const menuAt = grid.indexOf('className="bs-figure-grid-export-menu"')
const menuSrc = grid.slice(menuAt, grid.indexOf('</ul>', menuAt))
check(menuAt > 0 && menuSrc.indexOf('{finishEntries(viewOnly).map') > 0 && menuSrc.indexOf('<FormatRow') > menuSrc.indexOf('{finishEntries(viewOnly).map'), 'FM-2: in `Finish ▾` the format row comes after the entries (the last row)')
check(/finishEntryFormatHint\(entry, saveFormat, viewOnly\) !== null && <FormatHint \/>/.test(menuSrc), 'FM-1: each entry draws the hint when it follows the format')
const row = read('src/renderer/src/components/figures/FormatRow.tsx')
const rowCss = read('src/renderer/src/components/figures/FormatRow.css')
check(/className="bs-format-row-header" id=\{headerId\}/.test(row) && /aria-labelledby=\{headerId\}/.test(row) && /\.bs-format-row \{[^}]*justify-content: flex-end/.test(rowCss) && /\.bs-format-row-header \{[^}]*margin-right: auto/.test(rowCss), 'FM-2: the header names the row and sits left; the choices are right-aligned')
check(/\.bs-format-hint::after \{ content: attr\(data-format-hint\); \}/.test(rowCss) && /\.bs-format-hint \{[^}]*margin-left: auto/.test(rowCss), 'FM-1: the hint is drawn at the right edge by CSS (the entry\'s text stays its label)')
const gallery = read('src/renderer/src/components/gallery/GalleryView.tsx')
check((gallery.match(/hint: <FormatHint \/>/g) ?? []).length === 2 && /\{ divider: true \},\s*\{ key: 'format', custom: <FormatRow key="format" \/>, inPackage: true \}\s*\]/.test(gallery), 'FM-1 / FM-2: the Gallery menu: Copy and Save as show the format, the format row is last after a divider')
check(/case 'copyImage':\s*\n\s*void handleCopyAs\(copyFormatFor\(viewOnly \? 'png' : saveFormat\)\)/.test(grid), 'the Copy entry copies in the remembered format (PNG in a package: it has no format chips)')
check(!/case 'copySvg'/.test(grid) && /finishEntryLabel\(entry, viewOnly \? 'png' : saveFormat\)/.test(grid), 'the menu draws the label with that format')

check(TUTORIAL_FINISH_CALLOUTS.map((c) => /data-finish-entry="([A-Za-z]+)"/.exec(c.at.selector ?? '')?.[1]).join() === FINISH_ENTRIES.map((e) => e.id).join(), 'the basics tour has one callout per entry, in the menu order')
check(TUTORIAL_FINISH_REAL.join() === 'copyImage,copyLegend' && FINISH_ENTRIES.every((e) => TUTORIAL_FINISH_REAL.includes(e.id) || (TUTORIAL_FINISH_TOASTS[e.id] ?? '').startsWith('In your own library this would ')), 'in the tour Copy and Copy legend text run for real; every other entry only toasts')
check(TUTORIAL_FINISH_CALLOUTS.every((c) => c.label.length <= 40), 'every callout is at most 40 characters')

console.log(failures === 0 ? 'verify-finish-copy-entry: all checks passed' : `verify-finish-copy-entry: ${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
