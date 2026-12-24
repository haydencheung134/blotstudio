// Prompt 92 — pure checks: the sort-indicator state (§7.1.2 rev 205) and the date-column spacing / sticky Name layout
// helpers (§7.1.4.1 rev 205). Plain node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-nav-polish.js
import { sortIndicatorFor } from '../src/shared/sortIndicator'
import { EDITED_TRAILING_SPACE_PX, treeScrollContentMinWidth } from '../src/renderer/src/components/filesystem/treeColumnLayout'
import { clickColumn } from '../src/renderer/src/components/filesystem/treeSort'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

// --- indicator state ---
const none = sortIndicatorFor([], 'name')
assert(none.state === 'inactive' && none.showUp && none.showDown && !none.strong && none.ariaSort === 'none', 'no active sort: ▲ over ▼, muted, aria-sort none')
const other = sortIndicatorFor([{ field: 'edited', direction: 'desc' }], 'name')
assert(other.state === 'inactive' && other.showUp && other.showDown && !other.strong, 'a column that is not the active sort is muted with both triangles')
const asc = sortIndicatorFor([{ field: 'name', direction: 'asc' }], 'name')
assert(asc.state === 'asc' && asc.showUp && !asc.showDown && asc.strong && asc.ariaSort === 'ascending', 'active ascending: a single ▲, strong, aria-sort ascending')
const desc = sortIndicatorFor([{ field: 'name', direction: 'desc' }], 'name')
assert(desc.state === 'desc' && !desc.showUp && desc.showDown && desc.strong && desc.ariaSort === 'descending', 'active descending: a single ▼, strong, aria-sort descending')

// --- the three-click cycle drives the indicator exactly as before (clickColumn untouched) ---
let columns = clickColumn([], 'created')
assert(sortIndicatorFor(columns, 'created').state === 'desc', 'first click: descending')
columns = clickColumn(columns, 'created')
assert(sortIndicatorFor(columns, 'created').state === 'asc', 'second click: ascending')
columns = clickColumn(columns, 'created')
assert(columns.length === 0 && sortIndicatorFor(columns, 'created').state === 'inactive', 'third click: back to default, both triangles')
columns = clickColumn(clickColumn([], 'tags'), 'edited')
assert(columns.length === 1 && sortIndicatorFor(columns, 'tags').state === 'inactive' && sortIndicatorFor(columns, 'edited').state === 'desc', 'a single active field at a time')

// --- date-column spacing: Uploaded/Created starts beyond the default navigator widths ---
const NAME = 160, ROW_PAD = 6, EDITED = 96
const createdLeft = (name: number): number => ROW_PAD + name + EDITED + EDITED_TRAILING_SPACE_PX
assert(createdLeft(NAME) > 300, `default U&L navigator is 300px wide; Created starts at ${createdLeft(NAME)}px`)
assert(createdLeft(NAME) < 340, 'but only just beyond it: a slight scroll reveals Created')
assert(treeScrollContentMinWidth(NAME) >= createdLeft(NAME) + 96, 'the scroll content is wide enough to reach the Created column')
assert(treeScrollContentMinWidth(NAME) > 300, 'so a horizontal scrollbar exists at the default width')

console.log('verify-nav-polish: all checks passed')
