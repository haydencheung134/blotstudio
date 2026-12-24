// Prompt 147 (UI-1..UI-4) - the pure rules: the crop browser's continuous-scroll maths (visible range, `Showing a-b of N`, incremental append without duplicates, when to load
// the next page), the Spill origin chip's layout rule, the folder pin button's state, and source checks on the top-bar glyphs. Plain node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-chrome-batch4.js
import { readFileSync } from 'node:fs'
import { appendUnique, indicatorText, needsNextPage, nextPageIndex, refreshLimit, visibleIndexRange } from '../src/shared/cropBrowserScroll'
import { ORIGIN_CHIP_MAX_FRACTION, ORIGIN_CHIP_MIN_CELL_PX, originChipLabel, originChipMaxWidth, showOriginChip } from '../src/renderer/src/components/filesystem/flatView'
import { isPinnedFolder, pinButtonState } from '../src/shared/pinState'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

// ---- UI-4: the indicator maths. 1-column cards 100 px tall, 312 crops, 8 loaded per page
const card = (i: number, h = 100): { top: number; bottom: number } => ({ top: i * h, bottom: (i + 1) * h })
const rects = Array.from({ length: 60 }, (_, i) => card(i))
assert(indicatorText(visibleIndexRange(rects, 0, 450), 312) === 'Showing 1-5 of 312', 'top of the list: cards 1-5 intersect a 450 px viewport')
assert(indicatorText(visibleIndexRange(rects, 1000, 1450), 312) === 'Showing 11-15 of 312', 'scrolled: the first and last VISIBLE card')
assert(indicatorText(visibleIndexRange(rects, 1050, 1250), 312) === 'Showing 11-13 of 312', 'a partly visible first and last card count')
assert(indicatorText(visibleIndexRange(rects.slice(0, 3), 0, 900), 3) === 'Showing 1-3 of 3', 'fewer than one screen: everything is visible')
assert(indicatorText(visibleIndexRange(rects.slice(0, 1), 0, 900), 1) === 'Showing 1 of 1', 'a single crop')
assert(indicatorText(visibleIndexRange(rects, 5700, 6500), 312) === 'Showing 58-60 of 312', 'the end of what is loaded (the last partial row)')
assert(indicatorText(visibleIndexRange([], 0, 500), 0) === '' && indicatorText(null, 10) === '' && indicatorText({ first: 0, last: 2 }, 0) === '', 'nothing to show: no text')
assert(JSON.stringify(visibleIndexRange(rects, 100000, 100500)) === '{"first":59,"last":59}', 'a viewport past the end falls back to the nearest card (never blank)')
// 2-column cards: two cards per row share a top
const twoCol = Array.from({ length: 10 }, (_, i) => ({ top: Math.floor(i / 2) * 150, bottom: Math.floor(i / 2) * 150 + 140 }))
assert(indicatorText(visibleIndexRange(twoCol, 0, 300), 40) === 'Showing 1-4 of 40', 'two columns: cards 1-4 are visible; row 3 starts exactly at the viewport bottom and is not')
assert(indicatorText(visibleIndexRange(twoCol, 0, 320), 40) === 'Showing 1-6 of 40', 'two columns: a partly visible last row counts')

// ---- the incremental loader
type Item = { annotationId: string; n: number }
const page = (from: number, count: number): Item[] => Array.from({ length: count }, (_, i) => ({ annotationId: `a${from + i}`, n: from + i }))
const first = page(0, 8)
const second = page(8, 8)
assert(appendUnique(first, second).length === 16 && appendUnique(first, second).map((i) => i.n).join() === Array.from({ length: 16 }, (_, i) => i).join(), 'append keeps order')
assert(appendUnique(first, [...page(6, 4)]).length === 10 && new Set(appendUnique(first, page(6, 4)).map((i) => i.annotationId)).size === 10, 'an overlapping page adds only the new rows (no duplicates)')
assert(appendUnique(first, []).length === 8 && appendUnique([], first).length === 8, 'empty cases')
assert(appendUnique(first, first) .length === 8, 'the same page twice changes nothing (the no-progress guard)')
assert(refreshLimit(0, 8) === 8 && refreshLimit(8, 8) === 8 && refreshLimit(9, 8) === 16 && refreshLimit(60, 8) === 64, 'a refresh re-reads whole pages, never fewer than one')
assert(nextPageIndex(0, 8) === 0 && nextPageIndex(8, 8) === 1 && nextPageIndex(60, 20) === 3, 'the next page index follows what is shown')
const metrics = (scrollTop: number): { scrollTop: number; clientHeight: number; scrollHeight: number } => ({ scrollTop, clientHeight: 500, scrollHeight: 2000 })
assert(!needsNextPage(metrics(0), 20, 312, false), 'far from the end: no load')
assert(needsNextPage(metrics(1200), 20, 312, false), 'within 400 px of the end: load the next page')
assert(!needsNextPage(metrics(1200), 20, 312, true), 'never while a load is running')
assert(!needsNextPage(metrics(1500), 312, 312, false) && !needsNextPage(metrics(1500), 330, 312, false), 'everything loaded: no load')
assert(needsNextPage({ scrollTop: 0, clientHeight: 800, scrollHeight: 600 }, 6, 312, false), 'a list that does not fill the pane loads more at once')

// ---- UI-3: the Spill origin chip
assert(originChipLabel('Gels / 2024 / Blots') === 'Blots' && originChipLabel('Top') === 'Top' && originChipLabel('') === '', 'the chip shows the PARENT folder only')
assert(ORIGIN_CHIP_MAX_FRACTION <= 0.3 && 1 - ORIGIN_CHIP_MAX_FRACTION >= 0.7, 'the title keeps at least 70% of the row')
for (const width of [180, 239, 240, 300, 450, 700]) {
  const max = originChipMaxWidth(width)
  assert(showOriginChip(width) === width >= ORIGIN_CHIP_MIN_CELL_PX, `chip shown only from ${ORIGIN_CHIP_MIN_CELL_PX} px (${width})`)
  assert(width - max >= width * 0.7 - 1, `at ${width} px the title keeps ${width - max} px (>= 70%)`)
}
assert(originChipMaxWidth(180) === 0 && originChipMaxWidth(300) === 90 && originChipMaxWidth(450) === 135, 'the chip at 180 / 300 / 450 px: hidden / at most 90 / at most 135 px')
const css = readFileSync('src/renderer/src/components/filesystem/FilesystemTree.css', 'utf8')
const rule = /\.bs-tree-folder-path \{([^}]*)\}/.exec(css)?.[1] ?? ''
assert(/max-width: 30%/.test(rule) && /margin-left: auto/.test(rule) && /min-width: 0/.test(rule) && /flex: 0 1000 auto/.test(rule) && /text-align: right/.test(rule), 'CSS: right-aligned, min-width 0, max 30%, shrinks first')
const treeRow = readFileSync('src/renderer/src/components/filesystem/TreeRow.tsx', 'utf8')
assert(/showOriginChip\(nameColumnWidth\)/.test(treeRow) && /originChipLabel\(folderPath\)/.test(treeRow) && /In \$\{folderPath\}/.test(treeRow), 'the row uses the chip rule, the parent name and the full path in the tooltip')

// ---- UI-2: the pin button state
assert(JSON.stringify(pinButtonState(true)) === '{"pressed":true,"title":"Unpin folder","label":"Unpin folder"}' && JSON.stringify(pinButtonState(false)) === '{"pressed":false,"title":"Pin folder","label":"Pin folder"}', 'pinned: aria-pressed true + `Unpin folder`; unpinned: false + `Pin folder`')
assert(isPinnedFolder('C:\\Data\\Blots', 'c:\\data\\blots\\') && isPinnedFolder('/home/a/b', '/home/a/b/') && !isPinnedFolder('/home/a/b', '/home/a/c') && !isPinnedFolder(null, '/x') && !isPinnedFolder('/x', null), 'pinned = the current folder is the default folder (separators and case on Windows paths ignored)')
const strip = readFileSync('src/renderer/src/components/fileNav/ImportStrip.tsx', 'utf8')
assert(/aria-pressed=\{pin\.pressed\}/.test(strip) && /isPinnedFolder\(nav\.currentPath/.test(strip) && /nav\.unpinDefault\(\)/.test(strip), 'the strip button carries aria-pressed and can unpin')
// UI-5 (Prompt 155): the old pushpin as ONE svg drawn in two states, no emoji text node
const pinIcon = readFileSync('src/renderer/src/components/fileNav/PinIcon.tsx', 'utf8')
const pinCss = readFileSync('src/renderer/src/components/fileNav/FileNavigator.css', 'utf8')
const pinEmoji = String.fromCodePoint(0x1f4cc)
assert(/<PinIcon pinned=\{pin\.pressed\} \/>/.test(strip) && !(strip + pinIcon).includes(pinEmoji), 'the strip draws PinIcon and contains no pin emoji text')
assert(/bs-pin-icon--filled/.test(pinIcon) && /bs-pin-icon--outline/.test(pinIcon) && /#dc2626/.test(pinIcon) && /fill="none" stroke="currentColor"/.test(pinIcon), 'both drawings exist: a filled full-colour pin (red head, grey needle) and a line-trace outline in the current text colour')
const filledSvg = pinIcon.slice(pinIcon.indexOf('--filled'), pinIcon.indexOf('--outline'))
const outlineSvg = pinIcon.slice(pinIcon.indexOf('--outline'))
// Prompt 215 (UI-44): the pin is a thumbtack (cap, barrel, collar, needle, turned 45 degrees), no round head, so it cannot read as a magnifying glass
assert(!/<circle/.test(pinIcon) && /rotate\(45 8 8\)/.test(pinIcon) && /const NEEDLE/.test(pinIcon) && /const COLLAR/.test(pinIcon) && /const CAP/.test(pinIcon), 'the pin is a thumbtack: cap, barrel, collar and needle, no circle')
for (const part of [filledSvg, outlineSvg]) assert(/viewBox="0 0 16 16" width="16" height="16"/.test(part) && /d=\{CAP\}/.test(part) && /d=\{NEEDLE\}/.test(part), 'same size and the same silhouette (cap and needle) in both states')
assert(/strokeWidth="1\.1"/.test(outlineSvg), 'the outline is a 1.1 line like the other glyphs')
// Prompt 277 (SURF-4) dropped the inner shadow and Prompt 278 (BTN-1/BTN-3) moved the look onto the shared button system: pinned is the toggle-on
// look (`bs-btn--on`: accent-soft fill), unpinned is a quiet icon button. The component rules keep only layout.
const stripTsx = readFileSync('src/renderer/src/components/fileNav/ImportStrip.tsx', 'utf8')
const btnCss = readFileSync('src/renderer/src/styles/buttons.css', 'utf8')
assert(/bs-btn bs-btn--quiet[^`]*bs-filenav-pin-btn[^`]*\$\{pin\.pressed \? ' bs-filenav-pin-btn--on bs-btn--on'/.test(stripTsx) && /\.bs-btn--on,[^{]*\{[^}]*--bs-btn-bg: var\(--bs-accent-soft\)/.test(btnCss) && !/\.bs-filenav-pin-btn--on \{[^}]*box-shadow:\s*inset/.test(pinCss), 'the pinned button is shaded with the accent-soft token (bs-btn--on), no inner shadow')
assert(/aria-pressed=\{pin\.pressed\}/.test(stripTsx), 'the unpinned outline is a quiet icon button; the pin reports its state with aria-pressed')

// ---- UI-1: the top bar glyphs (Prompt 167: the Recycle bin tooltip reads `View only` in a review package)
const bar = readFileSync('src/renderer/src/components/TopBar.tsx', 'utf8')
// Prompt 170 (UI-10): `Recycle Bin` is the only spelling
assert(/aria-label="Recycle Bin"/.test(bar) && /title=(?:"Recycle Bin"|\{viewOnly \? VIEW_ONLY_TIP : 'Recycle Bin'\})/.test(bar) && !/>\s*Recycle Bin\s*</.test(bar), 'Recycle Bin: icon with tooltip and accessible name, no text')
assert(/aria-label=\{clipboardCount > 0/.test(bar) && /title="Clipboard: /.test(bar) && !/>\s*Clipboard\{clipboardCount/.test(bar) && /bs-topbar-clipboard-count/.test(bar), 'Clipboard: icon with tooltip and accessible name; the count stays a small badge')
// ---- UI-4: no pager left in the crop browser
const browser = readFileSync('src/renderer/src/components/figures/CropBrowser.tsx', 'utf8')
assert(!/bs-crop-browser-pagination|totalPages|setPage\(/.test(browser) && /indicatorText\(range, total\)/.test(browser) && /onScroll=\{onScroll\}/.test(browser), 'the pager is gone; the indicator and the scroll loader are in')
console.log('verify-chrome-batch4: all checks passed')
