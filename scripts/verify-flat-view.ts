// Prompt 109 (§7.1.11 rev 227) - the pure Spill (formerly Flat view): the flatten function (nested folders, sets, trashed folders and items, photo-only filter, empty
// folders, Name order incl. the Manual -> Name fallback), the folder path string and its truncation, the reveal ancestors, and the settings fallback. Plain node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-flat-view.js
import { ancestorIdsOf, buildFlatRoots, effectiveFlatSort, folderPathOf, folderPathsFor, truncateFolderPath } from '../src/renderer/src/components/filesystem/flatView'
import { flattenVisible } from '../src/renderer/src/components/filesystem/treeModel'
import { DEFAULT_FLAT_VIEWS, normalizeFlatViews, withFlatView } from '../src/shared/flatViewSettings'
import type { FilesystemItemRow } from '../src/shared/filesystemTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

let seq = 0
function row(partial: Partial<FilesystemItemRow> & Pick<FilesystemItemRow, 'id' | 'type' | 'name'>): FilesystemItemRow {
  seq += 1
  return {
    parent_id: null,
    sort_order: seq,
    created_at: `2024-01-${String(seq).padStart(2, '0')}T00:00:00.000Z`,
    last_edited_at: `2024-02-${String(seq).padStart(2, '0')}T00:00:00.000Z`,
    tags: '',
    image_set_id: null,
    channel_slot: null,
    ...partial
  } as FilesystemItemRow
}

// Gels/ (a, b, Set1[m1, m2]); Gels/2024/ (c); Empty/ ; Root image z; a figure panel inside Gels (must not show in Upload-and-Label)
const rows: FilesystemItemRow[] = [
  row({ id: 'gels', type: 'folder', name: 'Gels' }),
  row({ id: 'y24', type: 'folder', name: '2024', parent_id: 'gels' }),
  row({ id: 'empty', type: 'folder', name: 'Empty' }),
  row({ id: 'a', type: 'image', name: 'beta', parent_id: 'gels' }),
  row({ id: 'b', type: 'image', name: 'Alpha', parent_id: 'gels' }),
  row({ id: 'set1', type: 'imageSet', name: 'Set1', parent_id: 'gels' }),
  row({ id: 'm1', type: 'image', name: 'm1', parent_id: 'gels', image_set_id: 'set1', channel_slot: 'C2' }),
  row({ id: 'm2', type: 'image', name: 'm2', parent_id: 'gels', image_set_id: 'set1', channel_slot: 'C1' }),
  row({ id: 'c', type: 'image', name: 'gamma', parent_id: 'y24' }),
  row({ id: 'z', type: 'image', name: 'zeta' }),
  row({ id: 'fig', type: 'figurePanel', name: 'Fig', parent_id: 'gels' })
]
const isPhoto = (r: FilesystemItemRow): boolean => r.type === 'image' || r.type === 'imageSet'
const names = (nodes: ReturnType<typeof buildFlatRoots>): string[] => nodes.map((n) => n.item.name)

// ---- Upload-and-Label: every image and image set, no folders, no figures, a set is ONE row with its layers under it
{
  const roots = buildFlatRoots(rows, isPhoto, [], true)
  assert(names(roots).join(',') === 'Alpha,beta,gamma,Set1,zeta', 'Manual (no sort) falls back to Name ascending, case-insensitive; set members are not top-level rows')
  assert(roots.every((n) => n.item.type !== 'folder' && n.item.type !== 'figurePanel'), 'no folder rows and no figure panels')
  const set = roots.find((n) => n.item.id === 'set1')!
  assert(set.children.map((c) => c.item.id).join(',') === 'm2,m1', 'a set keeps its layers under it in channel order (C1, C2)')
  // flattened with the set collapsed / expanded: the set is one row, its layers appear only when expanded
  assert(flattenVisible(roots, new Set()).length === 5, 'collapsed: 5 rows (the set is one row)')
  assert(flattenVisible(roots, new Set(['set1'])).length === 7, 'expanded: the set reveals its 2 layers')
  assert(!roots.some((n) => n.item.id === 'empty'), 'an empty folder contributes nothing')
}

// ---- sort columns apply to the flat list
{
  const byEdited = buildFlatRoots(rows, isPhoto, [{ field: 'edited', direction: 'desc' }], true)
  assert(names(byEdited)[0] === 'zeta', 'Edited, newest first')
  const byNameDesc = buildFlatRoots(rows, isPhoto, [{ field: 'name', direction: 'desc' }], true)
  assert(names(byNameDesc).join(',') === 'zeta,Set1,gamma,beta,Alpha', 'Name, descending')
  assert(effectiveFlatSort([]).length === 1 && effectiveFlatSort([]) [0].field === 'name' && effectiveFlatSort([])[0].direction === 'asc', 'Manual -> Name ascending, and that is what the header shows')
  const picked = [{ field: 'created' as const, direction: 'asc' as const }]
  assert(effectiveFlatSort(picked) === picked, 'a chosen sort is used unchanged')
}

// ---- trashed folders and items (the active list simply lacks them)
{
  const withoutGels = rows.filter((r) => r.id !== 'gels') // Gels archived: its children (and 2024's) stay in the list but are unreachable
  const roots = buildFlatRoots(withoutGels, isPhoto, [], true)
  assert(names(roots).join(',') === 'zeta', 'everything under a trashed folder is hidden, including nested folders')
  const withoutOne = rows.filter((r) => r.id !== 'a')
  assert(!names(buildFlatRoots(withoutOne, isPhoto, [], true)).includes('beta'), 'a trashed item is hidden')
  const noSet = rows.filter((r) => r.id !== 'set1')
  assert(!buildFlatRoots(noSet, isPhoto, [], true).some((n) => n.item.id === 'm1' || n.item.id === 'm2'), 'a set member whose set is gone is dropped, as in the tree')
  const mid = rows.filter((r) => r.id !== 'y24') // a nested folder trashed
  assert(!names(buildFlatRoots(mid, isPhoto, [], true)).includes('gamma'), 'an item inside a trashed nested folder is hidden')
}

// ---- My Figures: figures vs templates (one leaf type each), nothing else
{
  const figs: FilesystemItemRow[] = [
    row({ id: 'f', type: 'folder', name: 'Papers' }),
    row({ id: 'p1', type: 'figurePanel', name: 'Fig 2', parent_id: 'f' }),
    row({ id: 'p2', type: 'figurePanel', name: 'Fig 1' }),
    row({ id: 't1', type: 'figurePanelTemplate', name: 'Tpl', parent_id: 'f' }),
    row({ id: 'img', type: 'image', name: 'photo', parent_id: 'f' })
  ]
  assert(names(buildFlatRoots(figs, (r) => r.type === 'figurePanel', [], false)).join(',') === 'Fig 1,Fig 2', 'Figures mode lists figures only, Name order')
  assert(names(buildFlatRoots(figs, (r) => r.type === 'figurePanelTemplate', [], false)).join(',') === 'Tpl', 'Templates mode lists templates only')
}

// ---- performance: thousands of rows build and flatten quickly, in one linear pass
{
  const big: FilesystemItemRow[] = []
  for (let f = 0; f < 50; f += 1) {
    big.push(row({ id: `F${f}`, type: 'folder', name: `Folder ${f}`, parent_id: f % 5 === 0 ? null : `F${f - 1}` }))
    for (let i = 0; i < 200; i += 1) big.push(row({ id: `I${f}_${i}`, type: 'image', name: `img ${f}-${i}`, parent_id: `F${f}` }))
  }
  const t0 = Date.now()
  const roots = buildFlatRoots(big, isPhoto, [], true)
  const flat = flattenVisible(roots, new Set())
  const elapsed = Date.now() - t0
  assert(flat.length === 10000, '10,000 items listed')
  assert(elapsed < 1500, `10,000 rows build in well under 1.5 s (took ${elapsed} ms)`)
}

// ---- folder path building and truncation
{
  const byId = new Map(rows.map((r) => [r.id, r]))
  assert(folderPathOf(byId.get('c')!, byId) === 'Gels / 2024', 'nested path, top down')
  assert(folderPathOf(byId.get('a')!, byId) === 'Gels', 'one level')
  assert(folderPathOf(byId.get('z')!, byId) === '', 'a root item shows nothing')
  const paths = folderPathsFor(rows, ['c', 'z'])
  assert(paths.get('c') === 'Gels / 2024' && paths.get('z') === '', 'folderPathsFor maps each id')
  assert(truncateFolderPath('Gels / 2024', 36) === 'Gels / 2024', 'a short path is untouched')
  const long = 'Experiments / Western blots / 2024 / March / Replicate 3'
  const cut = truncateFolderPath(long, 36)
  assert(cut.length <= 36 && cut.startsWith('… / ') && cut.endsWith('Replicate 3'), `a long path keeps the nearest folders behind an ellipsis (${cut})`)
  assert(truncateFolderPath('A very long single folder name that cannot fit anywhere', 20) === 'A very long single folder name that cannot fit anywhere', 'one folder alone is never dropped (CSS trims it)')
  assert(truncateFolderPath('Outer / Inner', 8) === 'Outer / Inner' || truncateFolderPath('Outer / Inner', 8).endsWith('Inner'), 'never loses the nearest folder')
  // a cycle in bad data terminates
  const cyc = new Map([['p', row({ id: 'p', type: 'folder', name: 'P', parent_id: 'q' })], ['q', row({ id: 'q', type: 'folder', name: 'Q', parent_id: 'p' })]])
  assert(typeof folderPathOf(row({ id: 'x', type: 'image', name: 'x', parent_id: 'p' }), cyc) === 'string', 'a parent cycle does not hang')
}

// ---- reveal ancestors (what leaving Flat expands)
{
  assert(ancestorIdsOf(rows, 'c').join(',') === 'y24,gels', 'nested: nearest folder first')
  assert(ancestorIdsOf(rows, 'm1').join(',') === 'set1,gels', 'a set member: its set, then the folders')
  assert(ancestorIdsOf(rows, 'z').length === 0 && ancestorIdsOf(rows, 'nope').length === 0, 'root / unknown item: nothing to expand')
}

// ---- settings fallback
{
  assert(JSON.stringify(normalizeFlatViews(undefined)) === JSON.stringify(DEFAULT_FLAT_VIEWS), 'missing = off, off')
  assert(!normalizeFlatViews('x').upload && !normalizeFlatViews(null).figures && !normalizeFlatViews([true]).upload, 'a non-object = off')
  const v = normalizeFlatViews({ upload: true, figures: 'yes' })
  assert(v.upload === true && v.figures === false, 'each field falls back independently; only exactly true is on')
  const next = withFlatView({ upload: false, figures: true }, 'upload', true)
  assert(next.upload && next.figures, 'changing one browser leaves the other as it was')
  assert(DEFAULT_FLAT_VIEWS.upload === false && DEFAULT_FLAT_VIEWS.figures === false, 'default off')
}

console.log('verify-flat-view: all checks passed')
