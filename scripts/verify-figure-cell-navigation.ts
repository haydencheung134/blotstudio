// Prompt 124 - the pure figure-grid navigation (shared/figureCellNavigation.ts). Plain node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-figure-cell-navigation.js
import { edge, extend, jump, move, rangeOf, snapRect, tab, type NavBlock, type NavGrid } from '../src/shared/figureCellNavigation'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

// 3 rows x 4 columns. Row 0: A(0,0) B(0,1) wide merged C(0,2..3). Row 1: D(1,0) tall merged E(1,1, 2 rows) F(1,2) G(1,3). Row 2: H(2,0) [E] I(2,2) J(2,3).
function block(id: string, row: number, column: number, rowSpan = 1, columnSpan = 1, occupied = true): NavBlock {
  return { id, row, column, rowSpan, columnSpan, occupied }
}
const grid: NavGrid = {
  rowCount: 3,
  columnCount: 4,
  blocks: [block('A', 0, 0), block('B', 0, 1), block('C', 0, 2, 1, 2), block('D', 1, 0), block('E', 1, 1, 2, 1), block('F', 1, 2), block('G', 1, 3), block('H', 2, 0), block('I', 2, 2), block('J', 2, 3)]
}

// --- move: merged groups count as ONE cell, in and out; edges stay put
assert(move(grid, 'A', 'right') === 'B' && move(grid, 'B', 'right') === 'C', 'right into a wide merge')
assert(move(grid, 'C', 'right') === null, 'right edge: stay')
assert(move(grid, 'C', 'left') === 'B', 'left out of a wide merge')
assert(move(grid, 'C', 'down') === 'F', 'down out of a wide merge lands under its left column')
assert(move(grid, 'B', 'down') === 'E', 'down into a tall merge')
assert(move(grid, 'E', 'down') === null, 'down from the tall merge: it reaches the bottom edge')
assert(move(grid, 'E', 'up') === 'B', 'up out of a tall merge')
assert(move(grid, 'E', 'right') === 'F' && move(grid, 'E', 'left') === 'D', 'sideways from a tall merge uses its top row')
assert(move(grid, 'H', 'up') === 'D' && move(grid, 'A', 'up') === null && move(grid, 'A', 'left') === null && move(grid, 'H', 'down') === null, 'edges stay put')
assert(move(grid, 'nope', 'up') === null, 'unknown id: no move')

// --- extend: one range model; ranges snap to whole groups
let r = extend(grid, 'A', 'A', 'right')!
assert(r.focusId === 'B' && r.rect.c1 === 1 && r.rect.r1 === 0, 'Shift+right grows the range')
r = extend(grid, 'A', r.focusId, 'right')!
assert(r.focusId === 'C' && r.rect.c0 === 0 && r.rect.c1 === 3, 'extending into a wide merge takes the whole merge')
r = extend(grid, 'A', 'B', 'down')!
assert(r.focusId === 'E' && r.rect.r0 === 0 && r.rect.r1 === 2 && r.rect.c1 === 1, 'extending into a tall merge takes both its rows')
r = extend(grid, 'D', 'D', 'right')!
assert(r.focusId === 'E' && r.rect.r1 === 2 && r.rect.c1 === 1, 'a rectangle that clips the tall merge snaps down to its bottom row')
r = extend(grid, 'J', 'J', 'down')!
assert(r.focusId === 'J' && r.rect.r0 === 2 && r.rect.r1 === 2, 'extending at the edge keeps the range')
assert(extend(grid, 'X', 'A', 'up') === null, 'unknown anchor')
const snapped = snapRect(grid, { r0: 0, r1: 0, c0: 3, c1: 3 })
assert(snapped.c0 === 2 && snapped.c1 === 3, 'a range touching one column of a wide merge snaps to the merge')
const around = rangeOf(grid, 'A', 'F')!
assert(around.r0 === 0 && around.r1 === 2 && around.c0 === 0 && around.c1 === 3, 'A..F: spans the wide merge on row 0 and the tall merge down to row 2')

// --- jump (Ctrl+arrow) over gaps
const gappy: NavGrid = {
  rowCount: 1,
  columnCount: 8,
  blocks: [block('a', 0, 0), block('b', 0, 1), block('c', 0, 2), block('d', 0, 3, 1, 1, false), block('e', 0, 4, 1, 1, false), block('f', 0, 5), block('g', 0, 6), block('h', 0, 7, 1, 1, false)]
}
assert(jump(gappy, 'a', 'right') === 'c', 'occupied run: jump to the last occupied before the gap')
assert(jump(gappy, 'c', 'right') === 'f', 'at the end of a run: jump to the next occupied cell, over the gap')
assert(jump(gappy, 'f', 'right') === 'g', 'a run of two')
assert(jump(gappy, 'g', 'right') === 'h', 'no occupied cell ahead: the last block at the edge')
assert(jump(gappy, 'h', 'right') === 'h', 'already at the edge: stay')
assert(jump(gappy, 'f', 'left') === 'c', 'left over a gap')
assert(jump(gappy, 'd', 'right') === 'f', 'from an empty cell: the next occupied')
assert(jump(grid, 'B', 'down') === 'E', 'down from B: E is the last block in the column')

// --- home / end / ctrl+home / ctrl+end
assert(edge(grid, 'F', 'rowStart') === 'D' && edge(grid, 'F', 'rowEnd') === 'G', 'Home / End')
assert(edge(grid, 'A', 'rowEnd') === 'C', 'End lands on a merged block that covers the last column')
assert(edge(grid, 'G', 'gridStart') === 'A' && edge(grid, 'A', 'gridEnd') === 'J', 'Ctrl+Home / Ctrl+End')
const emptyRow: NavGrid = { rowCount: 3, columnCount: 2, blocks: [block('p', 0, 0), block('q', 0, 1), block('r', 2, 0), block('s', 2, 1)] }
assert(move(emptyRow, 'p', 'down') === 'r', 'a row with no cells is skipped')
assert(edge(emptyRow, 'q', 'gridEnd') === 's', 'gridEnd over an empty row')

// --- tab wraps rows
assert(tab(grid, 'A', false) === 'B' && tab(grid, 'B', false) === 'C', 'Tab moves right')
assert(tab(grid, 'C', false) === 'D', 'Tab at the end of a row wraps to the next row')
assert(tab(grid, 'G', false) === 'H', 'wrap skips cells already covered by a tall merge')
assert(tab(grid, 'J', false) === null, 'Tab at the very last cell stays')
assert(tab(grid, 'D', true) === 'C', 'Shift+Tab at the start of a row wraps back to the previous row end')
assert(tab(grid, 'A', true) === null, 'Shift+Tab at the very first cell stays')
assert(tab(grid, 'F', true) === 'E', 'Shift+Tab moves left')
assert(tab(grid, 'H', true) === 'G', 'Shift+Tab wraps over a tall merge')

console.log('verify-figure-cell-navigation: all checks passed')
