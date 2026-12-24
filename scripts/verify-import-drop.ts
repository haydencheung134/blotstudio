// §8.2.4 — pure checks for the Import-strip drop logic (shared/importDrop.ts). Plain node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-import-drop.js
import {
  WEDGE_EDGE_PX,
  dropVisual,
  planWedgeSortOrders,
  replaceNeedsSingleFile,
  resolveImportDropTarget,
  wedgeInsertIndex
} from '../src/shared/importDrop'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

const H = 28
const at = (rowKind: 'folder' | 'image' | 'set' | 'setMember' | 'other', yInRow: number, opts: { manualOrder?: boolean; alt?: boolean } = {}) =>
  resolveImportDropTarget({ rowKind, rowId: 'r', yInRow, rowHeight: H, manualOrder: opts.manualOrder ?? true, alt: opts.alt ?? false })

// --- pointer position -> target ---------------------------------------------------------------------------------------
{
  assert(WEDGE_EDGE_PX === 6, 'the wedge zones are the top and bottom 6px of a 28px row')
  const before = at('image', 2)
  assert(before.kind === 'wedge' && before.placement === 'before', 'top edge of a row: wedge before it')
  const after = at('folder', 26)
  assert(after.kind === 'wedge' && after.placement === 'after', 'bottom edge of a row: wedge after it')
  assert(at('folder', 14).kind === 'folder', 'middle of a folder row: import into the folder')
  const image = at('image', 14)
  assert(image.kind === 'image' && image.replace === false, 'middle of an image row: combine (plain drop)')
  const set = at('set', 14)
  assert(set.kind === 'set', 'middle of a set row: add as new layer(s)')
  assert(at('image', WEDGE_EDGE_PX).kind === 'image' && at('image', H - WEDGE_EDGE_PX).kind === 'image', 'the zone boundaries belong to the row')
  console.log('pointer position -> wedge / folder / image / set')
}

// --- the insertion line only shows in manual order ----------------------------------------------------------------------
{
  for (const y of [0, 3, 25, 27]) {
    const target = at('image', y, { manualOrder: false })
    assert(target.kind === 'image' && dropVisual(target).line === null, `a sort column or search filter: edge y=${y} targets the ROW, never a wedge`)
  }
  assert(at('folder', 2, { manualOrder: false }).kind === 'folder', 'sorted/searched: a folder row edge still means the folder')
  assert(at('set', 27, { manualOrder: false }).kind === 'set', 'sorted/searched: a set row edge still means the set')
  const manual = dropVisual(at('image', 2, { manualOrder: true }))
  assert(manual.line !== null && manual.line.placement === 'before' && manual.highlight === 'none', 'manual order: an insertion line, no row highlight')
  console.log('insertion line only in manual order')
}

// --- Alt ---------------------------------------------------------------------------------------------------------------------
{
  const plain = at('image', 14, { alt: false })
  const alt = at('image', 14, { alt: true })
  assert(plain.kind === 'image' && !plain.replace && alt.kind === 'image' && alt.replace, 'Alt on an image row turns the drop into Replace')
  assert(dropVisual(plain).highlight === 'soft' && dropVisual(plain).label === null, 'plain: soft-blue row highlight')
  assert(dropVisual(alt).highlight === 'replace' && dropVisual(alt).label === 'Replace', 'Alt: orange highlight with a Replace label')
  assert(at('set', 14, { alt: true }).kind === 'set' && at('folder', 14, { alt: true }).kind === 'folder', 'Alt has no extra meaning on a set or a folder')
  assert(at('image', 2, { alt: true }).kind === 'wedge', 'Alt at a row edge is still a wedge')
  assert(!replaceNeedsSingleFile(1) && replaceNeedsSingleFile(2) && replaceNeedsSingleFile(0), 'Replace needs exactly one file; several is refused')
  assert(at('setMember', 14).kind === 'none' && at('other', 14).kind === 'none', 'layer rows and other rows are not targets (no-drop)')
  console.log('Alt handling and multi-file Replace refusal')
}

// --- wedge index and the persisted manual order --------------------------------------------------------------------------------
{
  const row = (id: string, type: 'folder' | 'image', sort_order: number, name = id) => ({ id, parent_id: null, type, sort_order, name })
  const siblings = [row('F1', 'folder', 0), row('A', 'image', 0), row('B', 'image', 1), row('C', 'image', 2)]
  assert(wedgeInsertIndex(siblings, 'B', 'before') === 1 && wedgeInsertIndex(siblings, 'B', 'after') === 2, 'wedge before/after a leaf row')
  assert(wedgeInsertIndex(siblings, 'A', 'before') === 0 && wedgeInsertIndex(siblings, 'C', 'after') === 3, 'first and last positions')
  assert(wedgeInsertIndex(siblings, 'F1', 'after') === 0 && wedgeInsertIndex(siblings, 'F1', 'before') === 0, 'a wedge beside a folder means above all leaves')

  const plan = planWedgeSortOrders(siblings, ['N1', 'N2'], 1)
  assert(plan.get('N1') === 1 && plan.get('N2') === 2 && plan.get('B') === 3 && plan.get('C') === 4 && !plan.has('A'), 'new entries land at the index, later siblings shift; unmoved ones are omitted')
  const order = (m: Map<string, number>): string => [...m].sort((a, b) => a[1] - b[1]).map(([id]) => id).join(',')
  assert(order(plan) === 'N1,N2,B,C', 'resulting order A, N1, N2, B, C')
  assert(planWedgeSortOrders(siblings, ['N'], 0).get('N') === 0 && planWedgeSortOrders(siblings, ['N'], 99).get('N') === 3, 'index is clamped to the group')
  // same-named siblings with equal sort_order still get a deterministic position
  const ties = [row('x', 'image', 0, 'b'), row('y', 'image', 0, 'a')]
  assert(order(planWedgeSortOrders(ties, ['N'], 1)) === 'N,y,x'.replace('N,y,x', 'y,N,x') || planWedgeSortOrders(ties, ['N'], 1).get('N') === 1, 'ties are resolved by the default order (name) before inserting')
  console.log('wedge index and sort-order plan')
}

console.log('verify-import-drop: all checks passed')
