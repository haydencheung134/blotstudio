// Prompt 156 (SC-7, Import strip half) - the windowing helper (visible range at fixed row height, the padding that stands in for unmounted rows, scroll-to-reveal) and source checks that the
// strip mounts only the windowed slice and keeps its selection / click handling on the full list's indices. Plain node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-import-strip-window.js
import { readFileSync } from 'node:fs'
import { IMPORT_BUFFER_ROWS, IMPORT_ROW_HEIGHT, scrollToReveal, windowedRows } from '../src/shared/importStripWindow'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
assert(windowedRows(0, 400, 0).end === 0 && windowedRows(0, 400, 0).total === 0, 'an empty list mounts nothing')
const small = windowedRows(0, 400, 5)
assert(small.start === 0 && small.end === 5 && small.top === 0 && small.bottom === 0, 'a short list is mounted whole, no padding')
for (const total of [100, 5000, 100000]) {
  for (const scrollTop of [0, 1, 27, 28, 1234, (total - 15) * IMPORT_ROW_HEIGHT, total * IMPORT_ROW_HEIGHT]) {
    const w = windowedRows(scrollTop, 400, total)
    const mounted = w.end - w.start
    assert(w.start >= 0 && w.end <= total && w.end > w.start, `${total} rows @ ${scrollTop}: a valid slice`)
    assert(w.top + mounted * IMPORT_ROW_HEIGHT + w.bottom === total * IMPORT_ROW_HEIGHT, `${total} rows @ ${scrollTop}: padding + mounted rows = the full list's height (the scrollbar is the full list's)`)
    const visibleCount = Math.ceil(400 / IMPORT_ROW_HEIGHT) + 1
    assert(mounted <= visibleCount + 2 * IMPORT_BUFFER_ROWS, `${total} rows @ ${scrollTop}: at most the visible rows plus the buffer are mounted (${mounted})`)
    // every row that is on screen is inside the slice
    const first = Math.min(total - 1, Math.floor(scrollTop / IMPORT_ROW_HEIGHT))
    assert(first >= w.start && Math.min(total - 1, first + Math.floor(400 / IMPORT_ROW_HEIGHT)) < w.end + 1, `${total} rows @ ${scrollTop}: the visible rows are mounted`)
  }
}
console.log(`5,000 files: ${windowedRows(0, 600, 5000).end - windowedRows(0, 600, 5000).start} rows mounted instead of 5,000 at a 600 px viewport`)
assert(scrollToReveal(10, 0, 400) === null && scrollToReveal(30, 0, 400) === 30 * 28 + 28 - 400 && scrollToReveal(2, 280, 400) === 56, 'scroll-to-reveal: none when visible, the minimum scroll otherwise')
const strip = readFileSync('src/renderer/src/components/fileNav/ImportStrip.tsx', 'utf8')
assert(/filteredEntries\.slice\(windowed\.start, windowed\.end\)\.map\(\(\{ entry, index \}\)/.test(strip), 'the strip mounts only the windowed slice')
assert(/handleEntryClick\(index,/.test(strip) && /key=\{entry\.path\}/.test(strip), 'a click still passes the index in the FULL list (Shift / Ctrl ranges are unchanged) and rows are keyed by path')
assert(/scrollTop = 0/.test(strip) && /nav\.currentPath, searchValue/.test(strip), 'a new folder or a new filter starts at the top')
assert(/height: 28px/.test(readFileSync('src/renderer/src/components/fileNav/ImportStrip.css', 'utf8')), 'rows have the one fixed height the window assumes')
console.log('verify-import-strip-window: all checks passed')
