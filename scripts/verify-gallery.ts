// Prompt 110 (§10A.1-§10A.3 rev 228) - pure checks: the content hash (changes with published-look edits, not with notes / selection / zoom), natural
// title order, the plain-text matcher / ranker / highlight ranges, filters, facet counting with narrowing, grouping, settings normalisation,
// virtualised grid maths, keyboard focus, viewer zoom maths, and the rendition store's file handling (create / reuse / rebuild / sweep).
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-gallery.js
import { mkdtempSync, rmSync, existsSync, readdirSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { figureContentHash, stableStringify, type FigureHashInput } from '../src/shared/galleryHash'
import { buildFacets, groupResults, highlightSegments, matchFigure, moveGridFocus, naturalCompare, parseSearchWords, passesFilters, runQuery, sortResults } from '../src/shared/galleryQuery'
import { buildGridRows, columnsFor, GRID_HEADER_HEIGHT, rowForFlatIndex, scrollToReveal, stickyHeader, visibleRows } from '../src/shared/galleryGridLayout'
import { centered, clampPan, clampScale, filmstripWindow, fitScale, MAX_SCALE, stepIndex, zoomAt } from '../src/shared/galleryViewerMath'
import { DEFAULT_GALLERY_SETTINGS, EMPTY_GALLERY_FILTERS, normalizeGallerySettings, type GalleryFigure } from '../src/shared/galleryTypes'
import { haveRenditions, previousHash, readRendition, renditionPath, sweepGalleryRenditions, writeRendition } from '../src/main/gallery/renditionStore'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

// ---------- content hash ----------
{
  const base = (): FigureHashInput => ({
    panel: { id: 'p', column_count: 4, notes: 'a note', export_preference: 'SVG', show_gridlines: 0 },
    rows: [{ id: 'r0', row_order: 0 }],
    cells: [{ id: 'c0', text_value: 'hello', style_json: '{"b":1,"a":2}' }],
    groups: [],
    shapes: [{ id: 's0', x: 1, y: 2 }],
    sources: ['src-b', 'src-a']
  })
  const h0 = figureContentHash(base())
  assert(/^[0-9a-f]{28}$/.test(h0), 'a 28-hex-digit hash')
  assert(figureContentHash(base()) === h0, 'deterministic')
  const reorderedSources = base()
  reorderedSources.sources = ['src-a', 'src-b']
  assert(figureContentHash(reorderedSources) === h0, 'source order does not matter')
  const reorderedKeys = base()
  reorderedKeys.panel = { show_gridlines: 0, export_preference: 'SVG', notes: 'a note', column_count: 4, id: 'p' }
  assert(figureContentHash(reorderedKeys) === h0, 'column order does not matter')
  const notes = base()
  notes.panel.notes = 'completely different notes'
  assert(figureContentHash(notes) === h0, 'notes do not change the published look')
  const pref = base()
  pref.panel.export_preference = 'PNG'
  assert(figureContentHash(pref) === h0, 'the export preference does not change the look')
  const edits: Array<[string, (i: FigureHashInput) => void]> = [
    ['cell text', (i) => ((i.cells[0] as { text_value: string }).text_value = 'hellp')],
    ['a column count', (i) => (i.panel.column_count = 5)],
    ['gridlines setting', (i) => (i.panel.show_gridlines = 1)],
    ['a shape moved', (i) => ((i.shapes[0] as { x: number }).x = 9)],
    ['a row added', (i) => i.rows.push({ id: 'r1', row_order: 1 })],
    ['a source image changed', (i) => (i.sources[0] = 'src-b-v2')],
    ['a cell style', (i) => ((i.cells[0] as { style_json: string }).style_json = '{"b":2,"a":2}')]
  ]
  for (const [name, edit] of edits) {
    const i = base()
    edit(i)
    assert(figureContentHash(i) !== h0, `${name}: the hash changes`)
  }
  assert(stableStringify({ b: 1, a: [2, { d: 1, c: undefined }] }) === '{"a":[2,{"d":1}],"b":1}', 'stable stringify sorts keys and drops undefined')
}

// ---------- natural order ----------
{
  const sorted = ['Fig 10', 'fig 2', 'Fig 1', 'Fig 02', 'Figure 3', 'Éclair', 'eclair 2'].sort(naturalCompare)
  assert(sorted.indexOf('Fig 1') < sorted.indexOf('fig 2') && sorted.indexOf('fig 2') < sorted.indexOf('Fig 10'), 'Fig 2 before Fig 10')
  assert(naturalCompare('a', 'A') === 0 && naturalCompare('Éclair', 'eclair') === 0, 'case and diacritics ignored')
  assert(naturalCompare('Fig 2a', 'Fig 2b') < 0 && naturalCompare('Fig 9', 'Fig 10') < 0 && naturalCompare('x', 'x1') < 0, 'mixed runs')
}

// ---------- figures fixture ----------
const fig = (over: Partial<GalleryFigure> & { id: string; title: string }): GalleryFigure => ({
  folderId: null,
  folderPath: '',
  createdAt: '2026-01-01T00:00:00.000Z',
  editedAt: '2026-01-01T00:00:00.000Z',
  notes: '',
  tags: [],
  proteins: [],
  entryNames: [],
  cellText: '',
  cropCount: 0,
  starred: false,
  lastViewedAt: null,
  viewCount: 0,
  ...over
})
const figures: GalleryFigure[] = [
  fig({ id: 'a', title: 'Fig 2 Hypoxia panel', folderPath: 'Paper/Main', tags: ['hypoxia', 'draft'], proteins: ['HIF1α'], entryNames: ['Exp 12'], editedAt: '2026-03-14T10:00:00.000Z', createdAt: '2026-02-01T10:00:00.000Z', cropCount: 4, cellText: 'Normoxia 1% O2', notes: 'for review' }),
  fig({ id: 'b', title: 'Fig 10 Overview', folderPath: 'Paper', tags: ['final'], proteins: ['GAPDH', 'HIF1α'], editedAt: '2026-03-20T10:00:00.000Z', createdAt: '2026-03-01T10:00:00.000Z', cropCount: 7 }),
  fig({ id: 'c', title: 'Résumé of blots', folderPath: 'Archive', tags: ['draft'], proteins: ['Actin'], editedAt: '2025-12-25T10:00:00.000Z', createdAt: '2025-12-01T10:00:00.000Z', cropCount: 1, cellText: 'lysate' }),
  fig({ id: 'd', title: 'Untitled 3', editedAt: '2026-03-02T10:00:00.000Z', createdAt: '2026-03-02T10:00:00.000Z' }),
  fig({ id: 'e', title: 'Hypoxia time course', folderPath: 'Paper/Main', tags: [], notes: 'time course in hypoxia', editedAt: '2026-02-10T10:00:00.000Z', createdAt: '2026-02-10T10:00:00.000Z', cropCount: 2 })
]
const ids = (r: Array<{ figure: GalleryFigure }>): string => r.map((x) => x.figure.id).join(',')

// ---------- search matcher / ranker / highlight ----------
{
  assert(parseSearchWords('  Hypoxia   PANEL ').join('|') === 'hypoxia|panel', 'words folded and split')
  const m = (id: string, q: string) => matchFigure(figures.find((f) => f.id === id)!, parseSearchWords(q))
  assert(m('a', 'hyp') !== null, 'prefix match: hyp -> Hypoxia')
  assert(m('a', 'poxia') === null, 'no mid-word match')
  assert(m('a', 'HYPOXIA panel') !== null && m('a', 'hypoxia nothing') === null, 'AND-ed words')
  assert(m('c', 'resume') !== null && m('c', 'RÉSUMÉ') !== null, 'diacritic- and case-insensitive')
  assert(m('a', 'hif1') !== null || m('a', 'hif1α') !== null, 'protein names are searched')
  assert(m('a', 'exp') !== null, 'entry names are searched')
  assert(m('a', 'normoxia') !== null && m('a', 'review') !== null && m('a', 'main') !== null, 'cell text, notes and folder path are searched')
  // ranking: title > tags > protein/entry names > cell text / notes
  const rank = (q: string): string => ids(sortResults(runQuery(figures, q, EMPTY_GALLERY_FILTERS), 'relevance', false))
  assert(rank('hypoxia').startsWith('a,e') || rank('hypoxia').startsWith('e,a'), 'title matches (a, e) rank before the tag-only / note matches')
  const tagOnly = fig({ id: 't', title: 'Zzz', tags: ['gapdh'] })
  const protOnly = fig({ id: 'p', title: 'Yyy', proteins: ['gapdh'] })
  const textOnly = fig({ id: 'x', title: 'Xxx', cellText: 'gapdh' })
  const titleHit = fig({ id: 'h', title: 'gapdh blot' })
  const order = ids(sortResults(runQuery([textOnly, protOnly, tagOnly, titleHit], 'gapdh', EMPTY_GALLERY_FILTERS), 'relevance', false))
  assert(order === 'h,t,p,x', `title > tags > protein names > cell text (got ${order})`)
  // highlight ranges map back to the ORIGINAL title
  const hit = m('c', 'resu')!
  assert(hit.titleRanges.length === 1 && 'Résumé of blots'.slice(...hit.titleRanges[0]) === 'Résu', 'highlight covers the typed prefix in the original (accented) title')
  const two = m('a', 'fig hyp')!
  assert(highlightSegments('Fig 2 Hypoxia panel', two.titleRanges).filter((s) => s.hit).map((s) => s.text).join('|') === 'Fig|Hyp', 'two highlights')
  assert(highlightSegments('abc', []).length === 1 && highlightSegments('abc', [[0, 3]])[0].hit, 'segments')
  assert(runQuery(figures, '', EMPTY_GALLERY_FILTERS).length === 5, 'an empty search matches everything')
}

// ---------- filters + facets with narrowing ----------
{
  const f = { ...EMPTY_GALLERY_FILTERS }
  const tags = (fl: typeof f, text = '') => buildFacets(figures, text, fl).tags
  const count = (list: Array<{ value: string; count: number }>, v: string): number => list.find((x) => x.value === v)?.count ?? 0
  assert(count(tags(f), 'draft') === 2 && count(tags(f), 'hypoxia') === 1 && count(tags(f), 'final') === 1, 'tag counts over everything')
  assert(count(tags(f, 'hypoxia'), 'draft') === 1 && count(tags(f, 'hypoxia'), 'final') === 0, 'tag counts narrow with the search')
  // folder filter narrows the OTHER facets
  const inMain = { ...f, folder: 'Paper/Main' }
  assert(count(tags(inMain), 'draft') === 1 && count(tags(inMain), 'final') === 0, 'other facets narrow when a folder is chosen')
  // a facet's own selection does not narrow its own counts (so alternatives stay visible)
  const draft = { ...f, tags: ['draft'] }
  assert(count(tags(draft), 'final') === 1, "a tag facet still shows other tags' counts while one is selected")
  // multi-select All / Any
  const both = { ...f, tags: ['draft', 'hypoxia'], tagMode: 'all' as const }
  assert(figures.filter((x) => passesFilters(x, both)).map((x) => x.id).join() === 'a', 'All: has every selected tag')
  assert(figures.filter((x) => passesFilters(x, { ...both, tagMode: 'any' })).map((x) => x.id).join() === 'a,c', 'Any: has at least one')
  const prot = { ...f, proteins: ['hif1α'] }
  assert(figures.filter((x) => passesFilters(x, prot)).map((x) => x.id).join() === 'a,b', 'protein filter is case-insensitive')
  assert(figures.filter((x) => passesFilters(x, { ...f, proteins: ['Exp 12'] })).length === 0 && !buildFacets(figures, '', f).proteins.some((p) => p.value === 'Exp 12'), 'entry names are NOT in the protein filter or facet (protein names only)')
  const facets = buildFacets(figures, '', f)
  assert(facets.dates[0].year === 2026 && facets.dates[0].count === 4 && facets.dates[1].year === 2025, 'date facet: year counts, newest first (edited)')
  assert(facets.dates[0].months.map((m) => `${m.month}:${m.count}`).join() === '3:3,2:1', 'date facet: months under a year')
  assert(buildFacets(figures, '', f, 'created').dates[0].count === 4, 'switchable to created')
  assert(figures.filter((x) => passesFilters(x, { ...f, date: { field: 'edited', year: 2026, month: 3 } })).length === 3, 'year + month filter')
  assert(figures.filter((x) => passesFilters(x, { ...f, date: { field: 'created', year: 2026, month: 2 } })).map((x) => x.id).join() === 'a,e', 'created field filter')
  const fol = facets.folders.map((x) => `${x.path}:${x.count}`).join()
  assert(fol === 'Archive:1,Paper:3,Paper/Main:2', `folder counts include descendants (got ${fol})`)
  assert(figures.filter((x) => passesFilters(x, { ...f, folder: 'Paper' })).length === 3 && figures.filter((x) => passesFilters(x, { ...f, folder: 'Pape' })).length === 0, 'folder filter takes the subtree, whole path segments only')
  // live counts reflect search AND other facets together
  assert(buildFacets(figures, 'fig', { ...f, folder: 'Paper' }).tags.map((t) => t.value).sort().join() === 'draft,final,hypoxia', 'search + folder narrow the tag facet together')
}

// ---------- sort + group ----------
{
  const all = runQuery(figures, '', EMPTY_GALLERY_FILTERS)
  assert(ids(sortResults(all, 'edited', false)) === 'b,a,d,e,c', 'edited, newest first')
  assert(ids(sortResults(all, 'edited', true)) === 'c,e,d,a,b', 'edited, oldest first')
  assert(ids(sortResults(all, 'created', false)) === 'd,b,e,a,c', 'created, newest first')
  assert(ids(sortResults(all, 'title', true)) === 'a,b,e,c,d', 'title in natural order: Fig 2 before Fig 10, then H, R, U')
  assert(ids(sortResults(all, 'crops', false)) === 'b,a,e,c,d', 'number of crops')
  assert(ids(sortResults(all, 'folder', true)) === 'd,c,b,a,e', 'folder (root first, then A-Z)')
  const byMonth = groupResults(sortResults(all, 'edited', false), 'month', 'edited', false)
  assert(byMonth.map((g) => `${g.label}:${g.items.length}`).join() === '2026-03:3,2026-02:1,2025-12:1', `month groups newest first (got ${byMonth.map((g) => g.label)})`)
  const byFolder = groupResults(all, 'folder', 'edited', false)
  assert(byFolder.map((g) => g.label).join() === 'Library root,Archive,Paper,Paper/Main', `folder groups (got ${byFolder.map((g) => g.label)})`)
  const byTag = groupResults(sortResults(all, 'title', true), 'tag', 'edited', false)
  assert(byTag.map((g) => g.label).join() === 'draft,final,hypoxia,Untagged' && byTag[0].items.length === 2 && byTag[3].items.length === 2, `tag groups, a figure under each of its tags, Untagged last (got ${byTag.map((g) => g.label)})`)
  assert(groupResults(all, 'none', 'edited', false).length === 1 && groupResults([], 'month', 'edited', false).length === 0, 'none = one group; empty = no groups')
}

// ---------- settings ----------
{
  assert(JSON.stringify(normalizeGallerySettings(undefined)) === JSON.stringify(DEFAULT_GALLERY_SETTINGS), 'defaults')
  const s = normalizeGallerySettings({ sort: 'title', ascending: true, groupBy: 'folder', sizeStop: 3, view: 3, stripHeight: 9999, sidebarCollapsed: true, collapsedFacets: ['tags', 5], dateField: 'created' })
  assert(s.sort === 'title' && s.ascending && s.groupBy === 'folder' && s.sizeStop === 3 && s.view === 3 && s.stripHeight === 320 && s.sidebarCollapsed && s.collapsedFacets.join() === 'tags' && s.dateField === 'created', 'valid values kept, junk dropped')
  const bad = normalizeGallerySettings({ sort: 'relevance', sizeStop: 9, groupBy: 'x', view: 'two', stripHeight: 'tall', cardInfo: 'title', ascending: 'yes' })
  assert(bad.sort === 'edited' && bad.sizeStop === 1 && bad.groupBy === 'none' && bad.view === 'all' && bad.stripHeight === 210 && !('cardInfo' in bad) && bad.ascending === false, 'each bad field falls back independently (Relevance is never persisted)')
  assert(DEFAULT_GALLERY_SETTINGS.sort === 'edited' && DEFAULT_GALLERY_SETTINGS.ascending === false, 'default: Date edited, newest first')
}

// ---------- grid maths ----------
{
  assert(columnsFor(1000, 200) === 4 && columnsFor(100, 200) === 1, 'columns fit the width, at least 1')
  const groups = [{ key: 'g1', label: 'One', count: 5 }, { key: 'g2', label: 'Two', count: 2 }, { key: 'g3', label: 'Empty', count: 0 }]
  const layout = buildGridRows(groups, 3, 100, true)
  assert(layout.rows.map((r) => `${r.kind}:${r.length}`).join() === 'header:0,cards:3,cards:2,header:0,cards:2', 'header + ceil(count/cols) rows per group; empty groups skipped')
  assert(layout.rows[1].top === layout.rows[0].top + GRID_HEADER_HEIGHT && layout.rows[1].flatStart === 0 && layout.rows[2].flatStart === 3 && layout.rows[4].flatStart === 5, 'flat indices continue across groups')
  assert(buildGridRows(groups, 3, 100, false).rows.every((r) => r.kind === 'cards'), 'no headers when ungrouped')
  const big = buildGridRows([{ key: 'k', label: '', count: 10000 }], 5, 200, false)
  assert(big.rows.length === 2000 && big.total > 400000, '10000 figures = 2000 rows')
  const vis = visibleRows(big, 50000, 800)
  assert(vis.end - vis.start < 12 && vis.start > 0, `only a handful of rows are mounted (${vis.end - vis.start})`)
  assert(visibleRows(big, 0, 0).end === 0, 'a hidden (zero-height) grid mounts nothing')
  assert(rowForFlatIndex(layout, 4)?.flatStart === 3 && rowForFlatIndex(layout, 99) === null, 'row lookup')
  const row = rowForFlatIndex(big, 5000)!
  assert(scrollToReveal(row, 0, 800) > 0 && scrollToReveal(row, row.top - 100, 800) === row.top - 100, 'reveal scrolls only when needed')
  assert(stickyHeader(layout, 0) === null && stickyHeader(layout, layout.rows[0].top)?.groupKey === 'g1' && stickyHeader(layout, layout.rows[3].top + 1)?.groupKey === 'g2', 'the pinned header follows the scroll position (none until the first header reaches the top)')
}

// ---------- keyboard focus ----------
{
  assert(moveGridFocus(0, 'ArrowRight', 4, 10) === 1 && moveGridFocus(0, 'ArrowLeft', 4, 10) === 0, 'left / right, clamped at the start')
  assert(moveGridFocus(1, 'ArrowDown', 4, 10) === 5 && moveGridFocus(5, 'ArrowUp', 4, 10) === 1, 'down / up move a row')
  assert(moveGridFocus(6, 'ArrowDown', 4, 10) === 9, 'down into a shorter last row lands on its last card')
  assert(moveGridFocus(9, 'ArrowRight', 4, 10) === 9 && moveGridFocus(9, 'ArrowDown', 4, 10) === 9, 'clamped at the end')
  assert(moveGridFocus(5, 'Home', 4, 10) === 0 && moveGridFocus(5, 'End', 4, 10) === 9 && moveGridFocus(0, 'ArrowRight', 4, 0) === -1, 'Home / End / empty')
}

// ---------- viewer maths ----------
{
  assert(Math.abs(fitScale(1000, 500, 500, 500) - 0.5) < 1e-9 && fitScale(100, 100, 1000, 1000) === MAX_SCALE, 'fit scale (small images enlarge, up to the cap)')
  assert(fitScale(100, 100, 1000, 1000, false) === 1 && fitScale(0, 0, 5, 5) === 1, 'fit without upscale / degenerate')
  assert(clampScale(100) === MAX_SCALE && clampScale(0) > 0, 'scale clamped')
  const t = centered(1, 200, 400, 100, 300)
  assert(t.x === 100 && t.y === 100, 'centered')
  const z = zoomAt({ scale: 1, x: 0, y: 0 }, 2, 50, 50)
  assert(z.scale === 2 && z.x === -50 && z.y === -50, 'zoom about the cursor keeps the point under it fixed')
  const p = clampPan({ scale: 2, x: 500, y: -9000 }, 200, 100, 300, 150)
  assert(p.x === 0 && p.y === 150 - 200, 'an oversized image cannot be dragged off-screen')
  assert(clampPan({ scale: 1, x: 5, y: 5 }, 100, 100, 300, 300).x === 100, 'a small image stays centred')
  assert(filmstripWindow(0, 20).start === 0 && filmstripWindow(19, 20).end === 20 && filmstripWindow(10, 20).end - filmstripWindow(10, 20).start === 13, 'filmstrip window')
  assert(stepIndex(0, -1, 5) === 0 && stepIndex(4, 1, 5) === 4 && stepIndex(2, 1, 5) === 3, 'stepping does not wrap')
}

// ---------- rendition store: create, reuse, rebuild, sweep ----------
{
  const root = mkdtempSync(join(tmpdir(), 'bs-gallery-'))
  try {
    const H1 = 'a'.repeat(28)
    const H2 = 'b'.repeat(28)
    const H3 = 'c'.repeat(28)
    const png = new Uint8Array([137, 80, 78, 71, 1, 2, 3])
    assert(haveRenditions(root, 'fig1', H1).length === 0, 'nothing stored yet')
    writeRendition(root, 'fig1', H1, 'thumb', png)
    writeRendition(root, 'fig1', H1, 'view', png)
    assert(haveRenditions(root, 'fig1', H1).join() === 'thumb,view', 'created: thumb + view')
    assert(readRendition(root, 'fig1', H1, 'thumb')?.length === 7, 'read back')
    assert(haveRenditions(root, 'fig1', H1).join() === 'thumb,view', 'reused: a second lookup finds the same files without rewriting')
    assert(haveRenditions(root, 'fig1', H2).length === 0 && previousHash(root, 'fig1', H2) === H1, 'edited figure: a new hash has nothing yet, the previous render is offered')
    writeRendition(root, 'fig1', H2, 'thumb', png)
    assert(haveRenditions(root, 'fig1', H2).join() === 'thumb' && previousHash(root, 'fig1', H2) === H1, 'rebuilt under the new hash')
    assert(readdirSync(join(root, 'assets', 'gallery', 'fig1', H2)).every((n) => !n.endsWith('.tmp')), 'no temp files left behind (atomic write)')
    // keys cannot escape the store
    for (const bad of [['../x', H1], ['fig1', '../..'], ['a/b', H1]] as const) {
      let refused = false
      try {
        writeRendition(root, bad[0], bad[1], 'thumb', png)
      } catch {
        refused = true
      }
      assert(refused, `unsafe key refused: ${bad.join(' | ')}`)
    }
    let badKind = false
    try {
      writeRendition(root, 'fig1', H1, 'evil' as never, png)
    } catch {
      badKind = true
    }
    assert(badKind, 'unknown rendition kind refused')
    // sweep: a vanished figure, a template/trashed figure (not in the live set), and superseded hashes
    writeRendition(root, 'gone', H1, 'thumb', png)
    writeRendition(root, 'fig1', H3, 'thumb', png)
    const old = new Date(Date.now() - 3600_000)
    utimesSync(join(root, 'assets', 'gallery', 'fig1', H1), old, old)
    const swept = sweepGalleryRenditions(root, new Set(['fig1']), new Map([['fig1', H3]]))
    assert(swept.removedFigures.join() === 'gone' && !existsSync(join(root, 'assets', 'gallery', 'gone')), 'an orphaned figure folder is swept')
    assert(swept.removedHashes.join() === `fig1/${H1}`, `only the superseded hash is swept (got ${swept.removedHashes})`)
    assert(existsSync(renditionPath(root, 'fig1', H2, 'thumb')) && existsSync(renditionPath(root, 'fig1', H3, 'thumb')), 'the current and previous renders survive')
    assert(sweepGalleryRenditions(root, new Set(), new Map()).removedFigures.join() === 'fig1', 'no live figures: everything goes')
    assert(sweepGalleryRenditions(join(root, 'nope'), new Set()).removedFigures.length === 0, 'a library with no gallery folder is a no-op')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

console.log('verify-gallery: all checks passed')
