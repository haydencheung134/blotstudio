// Prompt 111 (§10A.4 rev 228) - pure checks: the operator parser (valid, invalid, quoted values, unknown operators), dates (absolute and relative), the
// suggestion lists, chips <-> filters round trips (facet clicks and typed operators are the SAME model), the new filters (starred / recent / has notes /
// before / after), quick-filter counts, the Last viewed sort, and the saved-album query round trip (tolerant of junk).
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-gallery-ops.js
import { parseDateExpression } from '../src/shared/galleryDates'
import {
  albumStateKey,
  applyOperator,
  applySuggestion,
  chipsOf,
  extractOperators,
  hasAnyCriteria,
  newAlbumName,
  normalizeFilters,
  parseAlbumQuery,
  removeChip,
  serializeAlbumQuery,
  suggest,
  tokenize,
  unmatchedChipKeys,
  type SuggestionSource
} from '../src/shared/galleryOperators'
import { buildFacets, passesFilters, quickCounts, recentIdsOf, runQuery, sortResults } from '../src/shared/galleryQuery'
import { EMPTY_GALLERY_FILTERS, normalizeGallerySettings, type GalleryFigure, type GalleryFilters } from '../src/shared/galleryTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

const NOW = new Date(2026, 5, 15, 12, 0, 0) // 15 June 2026, local noon
const day = (y: number, m: number, d: number): Date => new Date(y, m - 1, d)

// ---------- dates ----------
{
  const p = (s: string) => parseDateExpression(s, NOW)?.start
  assert(p('2026-03')?.getTime() === day(2026, 3, 1).getTime(), 'a month = its first day')
  assert(p('2026-03-14')?.getTime() === day(2026, 3, 14).getTime(), 'a day')
  assert(p('2026-3-4')?.getTime() === day(2026, 3, 4).getTime(), 'single-digit month / day accepted')
  assert(p('2026')?.getTime() === day(2026, 1, 1).getTime(), 'a year')
  assert(p('2026-13') === undefined && p('2026-02-30') === undefined && p('2026-00') === undefined && p('hello') === undefined && p('') === undefined, 'impossible dates and junk are rejected')
  assert(p('today')?.getTime() === day(2026, 6, 15).getTime() && p('yesterday')?.getTime() === day(2026, 6, 14).getTime(), 'today / yesterday')
  assert(p('last 7 days')?.getTime() === NOW.getTime() - 7 * 86400000, 'last 7 days')
  assert(p('LAST 1 day')?.getTime() === NOW.getTime() - 86400000 && p('last day')?.getTime() === NOW.getTime() - 86400000, 'case-insensitive; `last day`')
  assert(p('last week')?.getTime() === NOW.getTime() - 7 * 86400000, 'last week = the previous 7 days')
  assert(p('last month')?.getTime() === day(2026, 5, 1).getTime(), 'last month = the previous calendar month')
  assert(p('last year')?.getTime() === day(2025, 1, 1).getTime(), 'last year = the previous calendar year')
  assert(p('last 2 weeks')?.getTime() === NOW.getTime() - 14 * 86400000, 'last 2 weeks')
  assert(p('last 3 months')?.getTime() === new Date(2026, 2, 15, 12, 0).getTime(), 'last 3 months')
  assert(p('last 0 days') === undefined && p('last -3 days') === undefined && p('last 5000 days') === undefined, 'nonsense spans rejected')
}

// ---------- tokenising and applying operators ----------
{
  assert(tokenize('a  "b c" d').map((t) => t.text).join('|') === 'a|"b c"|d', 'quoted values stay in one token')
  assert(tokenize('tag:"my tag" x').map((t) => t.text).join('|') === 'tag:"my tag"|x', 'op:"quoted value"')
  assert(tokenize('say "open').map((t) => t.text).join('|') === 'say|"open', 'an unclosed quote runs to the end')
  assert(tokenize('   ').length === 0, 'blank')
  const f = EMPTY_GALLERY_FILTERS
  const ok = (op: string, v: string): GalleryFilters | null => { const r = applyOperator(f, op, v, NOW); return r.ok ? r.filters : null }
  assert(ok('tag', 'draft')?.tags.join() === 'draft' && ok('TAG', '"my tag"')?.tags.join() === 'my tag', 'tag (any case of the operator, quoted value)')
  assert(applyOperator({ ...f, tags: ['Draft'] }, 'tag', 'draft', NOW).ok && (applyOperator({ ...f, tags: ['Draft'] }, 'tag', 'draft', NOW) as { filters: GalleryFilters }).filters.tags.length === 1, 'a repeated tag is not added twice (case-insensitive)')
  assert(ok('protein', 'HIF1A')?.proteins.join() === 'HIF1A', 'protein')
  assert(ok('in', 'Paper/Main')?.folder === 'Paper/Main' && ok('in', '"/Paper/"')?.folder === 'Paper', 'folder (slashes trimmed)')
  assert(ok('before', '2026-03')?.before === '2026-03' && ok('after', 'last 7 days')?.after === 'last 7 days', 'before / after keep the typed expression (live for albums)')
  assert(ok('before', 'banana') === null && ok('after', '2026-14') === null, 'invalid dates do not make a chip')
  assert(ok('starred', 'yes')?.starred === true && ok('starred', '')?.starred === true && ok('starred', 'true')?.starred === true, 'starred')
  assert(applyOperator({ ...f, starred: true }, 'starred', 'no', NOW).ok && (applyOperator({ ...f, starred: true }, 'starred', 'no', NOW) as { filters: GalleryFilters }).filters.starred === false, 'starred:no clears it')
  assert(ok('starred', 'maybe') === null, 'starred with a junk value is not a chip')
  assert(ok('has', 'notes')?.hasNotes === true && ok('has', 'NOTES')?.hasNotes === true && ok('has', 'crops') === null, 'has:notes only')
  assert(ok('colour', 'red') === null && ok('tag', '') === null && ok('tag', '""') === null, 'unknown operators and empty values are not chips')
}

// ---------- extracting complete tokens from typed text ----------
{
  const f = EMPTY_GALLERY_FILTERS
  let r = extractOperators('hypoxia tag:draft ', f, false, NOW)
  assert(r.added === 1 && r.text === 'hypoxia' && r.filters.tags.join() === 'draft', 'a finished operator token (space after) becomes a chip; the rest stays text')
  r = extractOperators('hypoxia tag:draft', f, false, NOW)
  assert(r.added === 0 && r.text === 'hypoxia tag:draft', 'a token still being typed (no space yet) is left alone')
  r = extractOperators('hypoxia tag:draft', f, true, NOW)
  assert(r.added === 1 && r.text === 'hypoxia', 'Enter (final) commits the token being typed')
  r = extractOperators('tag:"my tag" protein:hif1a in:Paper starred:yes has:notes ', f, false, NOW)
  assert(r.added === 5 && r.text === '' && r.filters.tags[0] === 'my tag' && r.filters.proteins[0] === 'hif1a' && r.filters.folder === 'Paper' && r.filters.starred && r.filters.hasNotes, 'several chips at once')
  r = extractOperators('after:last 7 days hello ', f, false, NOW)
  assert(r.added === 1 && r.filters.after === 'last 7 days' && r.text === 'hello', 'an unquoted relative date is read as one value')
  r = extractOperators('after:"last month" before:2026-06 ', f, false, NOW)
  assert(r.added === 2 && r.filters.after === 'last month' && r.filters.before === '2026-06', 'quoted relative date + absolute date')
  r = extractOperators('colour:red tag: before:soon http://x ', f, false, NOW)
  assert(r.added === 0 && r.text === 'colour:red tag: before:soon http://x', 'unknown operators / empty or invalid values / URLs stay plain text')
  r = extractOperators('', f, true, NOW)
  assert(r.added === 0 && r.text === '', 'empty')
  r = extractOperators('tag:a tag:b ', { ...f, tags: ['c'] }, false, NOW)
  assert(r.filters.tags.join() === 'c,a,b', 'chips AND together (added to the existing tag filter)')
}

// ---------- suggestions ----------
{
  const source: SuggestionSource = { tags: ['draft', 'final', 'hypoxia time course'], proteins: ['HIF1A', 'GAPDH', 'Actin'], folders: ['Paper', 'Paper/Main', 'Archive'] }
  const s = (text: string) => suggest(text, source)
  assert(s('tag:')?.items.map((i) => i.label).join() === 'draft,final,hypoxia time course', 'tag: lists the live tags')
  assert(s('tag:d')?.items.map((i) => i.label).join() === 'draft', 'prefix filters')
  assert(s('tag:ime')?.items.map((i) => i.label).join() === 'hypoxia time course', 'contains also matches, after prefix matches')
  assert(s('protein:ha')?.items.map((i) => i.label).join() === 'HIF1A' === false && s('protein:g')?.items[0].label === 'GAPDH', 'protein: lists protein / entry names, prefix first')
  assert(s('in:pap')?.items.map((i) => i.label).join() === 'Paper,Paper/Main', 'in: lists folder paths')
  assert(s('after:')?.items.some((i) => i.label === 'last 7 days') && s('before:to')?.items[0].label === 'today', 'before / after offer date forms')
  assert(s('starred:')?.items.map((i) => i.label).join() === 'yes,no' && s('has:')?.items[0].label === 'notes', 'starred / has')
  assert(s('ta')?.items[0].label === 'tag:' && s('ta')?.items[0].complete === false, 'a prefix of an operator name offers the operator')
  assert(s('x') === null && s('hello ') === null && s('') === null && s('colour:') === null && s('tag:zzzz') === null, 'nothing for plain words, a finished token, junk')
  const sug = s('hello tag:hyp')!
  const text = applySuggestion('hello tag:hyp', sug.token, sug.items[0])
  assert(text === 'hello tag:"hypoxia time course" ', `picking a value completes the token with a space (got ${text})`)
  const r = extractOperators(text, EMPTY_GALLERY_FILTERS, false, NOW)
  assert(r.filters.tags[0] === 'hypoxia time course' && r.text === 'hello', 'the picked, quoted suggestion becomes a chip')
}

// ---------- chips <-> filters (facets and operators are one model) ----------
{
  const f: GalleryFilters = { ...EMPTY_GALLERY_FILTERS, tags: ['draft', 'my tag'], proteins: ['HIF1A'], folder: 'Paper', after: 'last 7 days', before: '2026-06', starred: true, hasNotes: true, recent: true, date: { field: 'created', year: 2026, month: 3 } }
  const chips = chipsOf(f)
  assert(chips.map((c) => c.label).join('|') === 'tag: draft|tag: my tag|protein: HIF1A|in: Paper|after: last 7 days|before: 2026-06|created: 03/2026|starred|recent|has: notes', `chip labels (got ${chips.map((c) => c.label).join('|')})`)
  // a facet-made filter and a typed operator give the same chips
  const typed = extractOperators('tag:draft ', EMPTY_GALLERY_FILTERS, false, NOW).filters
  assert(JSON.stringify(chipsOf(typed)) === JSON.stringify(chipsOf({ ...EMPTY_GALLERY_FILTERS, tags: ['draft'] })), 'typed `tag:draft` == facet click on draft')
  // every chip with an operator form re-parses to the same filter (round trip)
  const rebuilt = extractOperators(chips.map((c) => c.operator).filter(Boolean).join(' ') + ' ', EMPTY_GALLERY_FILTERS, false, NOW).filters
  assert(JSON.stringify(rebuilt.tags) === JSON.stringify(f.tags) && rebuilt.folder === 'Paper' && rebuilt.after === 'last 7 days' && rebuilt.before === '2026-06' && rebuilt.starred && rebuilt.hasNotes && rebuilt.proteins[0] === 'HIF1A', 'chip -> operator text -> chips round trip')
  // removing each chip clears exactly that criterion
  let cur = f
  for (const c of chips) {
    const before = chipsOf(cur).length
    cur = removeChip(cur, c.key)
    assert(chipsOf(cur).length === before - 1, `removing chip "${c.label}" removes exactly one chip`)
  }
  assert(JSON.stringify(cur) === JSON.stringify({ ...EMPTY_GALLERY_FILTERS, tagMode: 'all', proteinMode: 'all' }), 'all chips removed = empty filters')
  assert(removeChip(f, 'nonsense') === f, 'an unknown chip key changes nothing')
  assert(hasAnyCriteria('', EMPTY_GALLERY_FILTERS) === false && hasAnyCriteria(' x', EMPTY_GALLERY_FILTERS) && hasAnyCriteria('', { ...EMPTY_GALLERY_FILTERS, starred: true }), 'criteria detection')
}

// ---------- filters on figures ----------
const fig = (over: Partial<GalleryFigure> & { id: string; title: string }): GalleryFigure => ({
  folderId: null, folderPath: '', createdAt: '2026-01-01T00:00:00.000Z', editedAt: '2026-01-01T00:00:00.000Z', notes: '', tags: [], proteins: [], entryNames: [], cellText: '', cropCount: 0, starred: false, lastViewedAt: null, viewCount: 0, ...over
})
const t = (y: number, m: number, d: number): string => new Date(y, m - 1, d, 9).toISOString()
const figures: GalleryFigure[] = [
  fig({ id: 'a', title: 'A', folderPath: 'Paper/Main', tags: ['draft'], editedAt: t(2026, 6, 14), starred: true, notes: 'n', lastViewedAt: t(2026, 6, 15), viewCount: 3 }),
  fig({ id: 'b', title: 'B', folderPath: 'Paper', tags: ['final'], editedAt: t(2026, 6, 1), lastViewedAt: t(2026, 6, 10), viewCount: 1 }),
  fig({ id: 'c', title: 'C', folderPath: 'Archive', tags: ['draft'], editedAt: t(2026, 3, 14), starred: true }),
  fig({ id: 'd', title: 'D', editedAt: t(2026, 5, 20), notes: '  ' }),
  fig({ id: 'e', title: 'E', folderPath: 'paper/main', editedAt: t(2025, 12, 25), lastViewedAt: t(2026, 6, 12), viewCount: 2 })
]
const ids = (r: Array<{ figure: GalleryFigure }>): string => r.map((x) => x.figure.id).join(',')
{
  const q = (filters: Partial<GalleryFilters>, text = '') => ids(runQuery(figures, text, { ...EMPTY_GALLERY_FILTERS, ...filters }, undefined, NOW))
  assert(q({ starred: true }) === 'a,c', 'starred')
  assert(q({ hasNotes: true }) === 'a', 'has notes (whitespace-only notes are not notes)')
  assert(q({ recent: true }) === 'a,b,e', 'recent = the most recently viewed')
  assert(ids(sortResults(runQuery(figures, '', { ...EMPTY_GALLERY_FILTERS, recent: true }, undefined, NOW), 'viewed', false)) === 'a,e,b', 'recent, most recently viewed first')
  assert(recentIdsOf(Array.from({ length: 40 }, (_, i) => fig({ id: `f${i}`, title: `F${i}`, lastViewedAt: new Date(2026, 0, 1 + i).toISOString() }))).size === 30, 'Recent is capped at the last 30')
  assert(!recentIdsOf(Array.from({ length: 40 }, (_, i) => fig({ id: `f${i}`, title: `F${i}`, lastViewedAt: new Date(2026, 0, 1 + i).toISOString() }))).has('f0'), 'the oldest views drop out of Recent')
  assert(q({ after: '2026-06' }) === 'a,b', 'after: 2026-06 = on or after 1 June')
  assert(q({ before: '2026-06' }) === 'c,d,e', 'before: 2026-06 = before 1 June')
  assert(q({ after: '2026-03', before: '2026-06' }) === 'c,d', 'a range')
  assert(q({ after: 'last 7 days' }) === 'a', 'after: last 7 days (relative to now)')
  assert(q({ after: 'last month', before: 'today' }) === 'a,b,d', 'last month .. today')
  assert(q({ before: 'banana' }) === 'a,b,c,d,e', 'an unparseable stored expression is ignored, never hides everything')
  assert(q({ folder: 'paper/main' }) === 'a,e', 'folder match is case-insensitive')
  assert(q({ starred: true, tags: ['draft'], folder: 'Paper' }) === 'a', 'chips AND together')
  assert(q({ starred: true }, 'c') === 'c', 'chips + free text')
  assert(passesFilters(figures[0], { ...EMPTY_GALLERY_FILTERS, starred: true }, 'starred'), 'a facet can be excluded from its own count')
  // Last viewed sort: never-viewed always last
  const all = runQuery(figures, '', EMPTY_GALLERY_FILTERS, undefined, NOW)
  assert(ids(sortResults(all, 'viewed', false)) === 'a,e,b,c,d', 'last viewed, newest first; never viewed last')
  assert(ids(sortResults(all, 'viewed', true)) === 'b,e,a,c,d', 'last viewed, oldest first; never viewed STILL last')
  // quick counts narrow with the other filters
  const qc = quickCounts(figures, '', EMPTY_GALLERY_FILTERS, NOW)
  assert(qc.starred === 2 && qc.recent === 3 && qc.notes === 1, `quick counts (got ${JSON.stringify(qc)})`)
  const inPaper = quickCounts(figures, '', { ...EMPTY_GALLERY_FILTERS, folder: 'Paper' }, NOW)
  assert(inPaper.starred === 1 && inPaper.recent === 3 && inPaper.notes === 1, 'quick counts narrow by other facets')
  const withStarred = quickCounts(figures, '', { ...EMPTY_GALLERY_FILTERS, starred: true }, NOW)
  assert(withStarred.starred === 2 && withStarred.notes === 1 && withStarred.recent === 1, "a toggle's own filter does not hide its own count; the others narrow")
  // facet counts respect the new filters too
  assert(buildFacets(figures, '', { ...EMPTY_GALLERY_FILTERS, starred: true }).tags.map((x) => `${x.value}:${x.count}`).join() === 'draft:2', 'tag counts narrow by starred')
  // muted (vanished) criteria
  const muted = unmatchedChipKeys({ ...EMPTY_GALLERY_FILTERS, tags: ['draft', 'gone'], proteins: ['nope'], folder: 'Deleted/Folder' }, figures)
  assert([...muted].sort().join() === 'in,protein:nope,tag:gone', `criteria that match nothing are flagged (got ${[...muted]})`)
  assert(unmatchedChipKeys({ ...EMPTY_GALLERY_FILTERS, folder: 'paper' }, figures).size === 0, 'an existing folder (any case) is not flagged')
}

// ---------- albums ----------
{
  const state = {
    text: 'hypoxia',
    filters: { ...EMPTY_GALLERY_FILTERS, tags: ['draft'], tagMode: 'any' as const, proteins: ['HIF1A'], folder: 'Paper', after: 'last 7 days', before: '2026-06', starred: true, hasNotes: true, recent: false, date: { field: 'created' as const, year: 2026, month: 3 } },
    sort: 'viewed' as const,
    ascending: true,
    groupBy: 'folder' as const,
    dateField: 'created' as const
  }
  const json = serializeAlbumQuery(state)
  const back = parseAlbumQuery(json)
  assert(JSON.stringify(back) === JSON.stringify(state), 'album query_json round trips exactly')
  assert(albumStateKey(back) === albumStateKey(state), 'the identity key survives the round trip')
  assert(albumStateKey({ ...state, text: ' HYPOXIA ' }) === albumStateKey(state) && albumStateKey({ ...state, filters: { ...state.filters, tags: ['DRAFT'] } }) === albumStateKey(state), 'identity ignores case / spacing')
  assert(albumStateKey({ ...state, sort: 'title' }) !== albumStateKey(state) && albumStateKey({ ...state, groupBy: 'none' }) !== albumStateKey(state), 'identity includes sort and group')
  const relevance = parseAlbumQuery(serializeAlbumQuery({ ...state, sort: 'relevance' }))
  assert(relevance.sort === 'relevance', 'a search album can store Relevance')
  // tolerance
  const empty = parseAlbumQuery('not json at all')
  assert(empty.text === '' && empty.sort === 'edited' && empty.groupBy === 'none' && chipsOf(empty.filters).length === 0, 'garbage opens as an empty album, never throws')
  const junk = parseAlbumQuery(JSON.stringify({ v: 9, text: 5, filters: { tags: ['ok', 3, ''], tagMode: 'weird', folder: 7, date: { year: 'x' }, starred: 'yes' }, sort: 'sideways', groupBy: 99, extra: true }))
  assert(junk.text === '' && junk.filters.tags.join() === 'ok' && junk.filters.tagMode === 'all' && junk.filters.folder === null && junk.filters.date === null && junk.filters.starred === false && junk.sort === 'edited' && junk.groupBy === 'none', 'each junk field falls back independently')
  assert(JSON.stringify(parseAlbumQuery('{}').filters) === JSON.stringify(normalizeFilters(undefined)), 'missing filters = empty filters')
  assert(parseAlbumQuery(JSON.stringify({ filters: { date: { year: 2026, month: 13 } } })).filters.date?.month === null, 'a month out of range is dropped, the year kept')
  // the album's criteria stay live: the same stored query run against a different library state gives different results
  const stored = parseAlbumQuery(serializeAlbumQuery({ ...state, text: '', filters: { ...EMPTY_GALLERY_FILTERS, tags: ['draft'] }, sort: 'edited', ascending: false, groupBy: 'none', dateField: 'edited' }))
  assert(ids(runQuery(figures, stored.text, stored.filters, undefined, NOW)) === 'a,c', 'album opens: its query runs against the library')
  const changed = figures.map((f) => (f.id === 'b' ? { ...f, tags: ['draft'] } : f))
  assert(ids(runQuery(changed, stored.text, stored.filters, undefined, NOW)) === 'a,b,c', 'the album is LIVE: a figure edited later now appears in it')
  const vanished = parseAlbumQuery(serializeAlbumQuery({ ...state, filters: { ...EMPTY_GALLERY_FILTERS, tags: ['deleted-tag'] } }))
  assert(runQuery(figures, '', vanished.filters, undefined, NOW).length === 0 && unmatchedChipKeys(vanished.filters, figures).has('tag:deleted-tag'), 'an album whose tag vanished still opens, matches nothing, and is flagged muted')
  assert(newAlbumName([]) === 'Album' && newAlbumName(['Album']) === 'Album 2' && newAlbumName(['album', 'Album 2']) === 'Album 3', 'default album names are unique')
  assert(normalizeGallerySettings({ sort: 'viewed' }).sort === 'viewed', 'Last viewed is a persistable sort')
}

console.log('verify-gallery-ops: all checks passed')
