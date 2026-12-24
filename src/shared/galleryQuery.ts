// §10A.2 / §10A.4 - the Gallery's pure query engine: natural title order, plain-text search (AND-ed words, case / diacritic-insensitive,
// prefix match, ranked, with highlight ranges), filters, live facet counts, sorting and grouping. No DB, no React.
import { parseDateExpression } from './galleryDates'
import type { GalleryDateField, GalleryFigure, GalleryFilters, GalleryGroupBy, GallerySortKey } from './galleryTypes'

// ---------- folding ----------
// Lower-case, diacritics removed. Folded per character with an index map so a hit can be highlighted in the text the user sees.
function foldChar(ch: string): string {
  return ch.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}
export function foldText(text: string): string {
  let out = ''
  for (const ch of text) out += foldChar(ch)
  return out
}
function foldWithMap(text: string): { folded: string; starts: number[]; ends: number[] } {
  let folded = ''
  const starts: number[] = []
  const ends: number[] = []
  let index = 0
  for (const ch of text) {
    const piece = foldChar(ch)
    for (let u = 0; u < piece.length; u += 1) {
      starts.push(index)
      ends.push(index + ch.length)
    }
    folded += piece
    index += ch.length
  }
  return { folded, starts, ends }
}
const WORD_CHAR = /[\p{L}\p{N}]/u

// ---------- natural order ----------
// `Fig 2` before `Fig 10`; case- and diacritic-insensitive; digit runs compare as numbers.
export function naturalCompare(a: string, b: string): number {
  const ta = foldText(a).match(/\d+|\D+/g) ?? []
  const tb = foldText(b).match(/\d+|\D+/g) ?? []
  const n = Math.min(ta.length, tb.length)
  for (let i = 0; i < n; i += 1) {
    const x = ta[i]
    const y = tb[i]
    const xd = /^\d/.test(x)
    const yd = /^\d/.test(y)
    if (xd && yd) {
      const nx = Number(x)
      const ny = Number(y)
      if (nx !== ny) return nx < ny ? -1 : 1
      if (x.length !== y.length) return x.length < y.length ? -1 : 1 // 02 after 2: a stable tiebreak
    } else if (x !== y) return x < y ? -1 : 1
  }
  return ta.length === tb.length ? 0 : ta.length < tb.length ? -1 : 1
}

// ---------- search ----------
export function parseSearchWords(text: string): string[] {
  return foldText(text).split(/\s+/).filter((w) => w.length > 0)
}

// Field weights: title > tags > protein / entry names > cell text, notes, folder path.
const W_TITLE = 4
const W_TAGS = 3
const W_NAMES = 2
const W_OTHER = 1

// Every word-start (a letter / digit run) in the folded text that begins with `word`.
function prefixHits(fieldFolded: string, word: string): number[] {
  const hits: number[] = []
  let from = 0
  for (;;) {
    const at = fieldFolded.indexOf(word, from)
    if (at < 0) break
    if (at === 0 || !WORD_CHAR.test(fieldFolded[at - 1])) hits.push(at)
    from = at + 1
  }
  return hits
}

export interface SearchMatch {
  score: number
  // Ranges (UTF-16 offsets) in the ORIGINAL title to highlight.
  titleRanges: Array<[number, number]>
}

function mergeRanges(ranges: Array<[number, number]>): Array<[number, number]> {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0])
  const out: Array<[number, number]> = []
  for (const r of sorted) {
    const last = out[out.length - 1]
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1])
    else out.push([r[0], r[1]])
  }
  return out
}

// Plain-text match of every word over every searchable field of one figure. Null = not a result (some word matches nowhere).
export function matchFigure(figure: GalleryFigure, words: readonly string[]): SearchMatch | null {
  if (words.length === 0) return { score: 0, titleRanges: [] }
  const titleFold = foldWithMap(figure.title)
  const fields: Array<{ weight: number; folded: string }> = [
    { weight: W_TITLE, folded: titleFold.folded },
    ...figure.tags.map((t) => ({ weight: W_TAGS, folded: foldText(t) })),
    ...figure.proteins.map((t) => ({ weight: W_NAMES, folded: foldText(t) })),
    ...figure.entryNames.map((t) => ({ weight: W_NAMES, folded: foldText(t) })),
    { weight: W_OTHER, folded: foldText(figure.cellText) },
    { weight: W_OTHER, folded: foldText(figure.notes) },
    { weight: W_OTHER, folded: foldText(figure.folderPath) }
  ]
  let score = 0
  const ranges: Array<[number, number]> = []
  for (const word of words) {
    let best = 0
    for (const f of fields) {
      const hits = prefixHits(f.folded, word)
      if (hits.length === 0) continue
      const value = f.weight + (hits[0] === 0 ? 0.5 : 0) // a match at the very start of a field ranks a little higher
      if (value > best) best = value
    }
    if (best === 0) return null
    score += best
    for (const at of prefixHits(titleFold.folded, word)) {
      // Highlight the whole matched prefix (the typed word), mapped back to the original title.
      ranges.push([titleFold.starts[at], titleFold.ends[at + word.length - 1]])
    }
  }
  return { score, titleRanges: mergeRanges(ranges) }
}

// ---------- filters ----------
export function dateOf(figure: GalleryFigure, field: GalleryDateField): string {
  return field === 'created' ? figure.createdAt : figure.editedAt
}

function inFolder(figure: GalleryFigure, folder: string): boolean {
  const f = folder.toLowerCase()
  const p = figure.folderPath.toLowerCase()
  return p === f || p.startsWith(`${f}/`)
}

function hasValues(have: readonly string[], wanted: readonly string[], mode: 'all' | 'any'): boolean {
  if (wanted.length === 0) return true
  const set = new Set(have.map((v) => v.toLowerCase()))
  return mode === 'all' ? wanted.every((w) => set.has(w.toLowerCase())) : wanted.some((w) => set.has(w.toLowerCase()))
}

export type FacetName = 'tags' | 'proteins' | 'date' | 'folder' | 'starred' | 'recent' | 'notes'

// What a filter pass needs beyond the figure: the clock (relative dates) and the Recent set (the 30 most recently viewed figures).
export interface FilterContext {
  now: Date
  recentIds: ReadonlySet<string>
}

export const RECENT_LIMIT = 30

export function recentIdsOf(figures: readonly GalleryFigure[], limit = RECENT_LIMIT): Set<string> {
  return new Set(
    figures
      .filter((f) => f.lastViewedAt !== null)
      .sort((a, b) => (a.lastViewedAt! < b.lastViewedAt! ? 1 : a.lastViewedAt! > b.lastViewedAt! ? -1 : 0))
      .slice(0, limit)
      .map((f) => f.id)
  )
}

const NO_RECENT: ReadonlySet<string> = new Set()

function passesDateChips(figure: GalleryFigure, filters: GalleryFilters, now: Date): boolean {
  if (filters.after === null && filters.before === null) return true
  const t = new Date(figure.editedAt).getTime()
  if (Number.isNaN(t)) return false
  if (filters.after !== null) {
    const e = parseDateExpression(filters.after, now)
    if (e && t < e.start.getTime()) return false
  }
  if (filters.before !== null) {
    const e = parseDateExpression(filters.before, now)
    if (e && t >= e.start.getTime()) return false
  }
  return true
}

// Applies the filters; `except` skips one facet's own filter (used so a facet's counts show what clicking each of ITS values would leave).
export function passesFilters(figure: GalleryFigure, filters: GalleryFilters, except?: FacetName, ctx: FilterContext = { now: new Date(), recentIds: NO_RECENT }): boolean {
  if (except !== 'starred' && filters.starred && !figure.starred) return false
  if (except !== 'notes' && filters.hasNotes && figure.notes.trim() === '') return false
  if (except !== 'recent' && filters.recent && !ctx.recentIds.has(figure.id)) return false
  if (!passesDateChips(figure, filters, ctx.now)) return false
  if (except !== 'tags' && !hasValues(figure.tags, filters.tags, filters.tagMode)) return false
  if (except !== 'proteins') {
    const names = figure.proteins
    if (!hasValues(names, filters.proteins, filters.proteinMode)) return false
  }
  if (except !== 'date' && filters.date) {
    const d = new Date(dateOf(figure, filters.date.field))
    if (d.getFullYear() !== filters.date.year) return false
    if (filters.date.month !== null && d.getMonth() + 1 !== filters.date.month) return false
  }
  if (except !== 'folder' && filters.folder !== null && !inFolder(figure, filters.folder)) return false
  return true
}

export interface SearchResult {
  figure: GalleryFigure
  match: SearchMatch
}

// Search + all filters (or all but one facet's own).
export function runQuery(figures: readonly GalleryFigure[], text: string, filters: GalleryFilters, except?: FacetName, now: Date = new Date()): SearchResult[] {
  const words = parseSearchWords(text)
  const ctx: FilterContext = { now, recentIds: filters.recent || except === 'recent' ? recentIdsOf(figures) : NO_RECENT }
  const out: SearchResult[] = []
  for (const figure of figures) {
    if (!passesFilters(figure, filters, except, ctx)) continue
    const match = matchFigure(figure, words)
    if (match) out.push({ figure, match })
  }
  return out
}

// ---------- facets ----------
export interface FacetValue {
  value: string
  count: number
}
export interface DateFacetYear {
  year: number
  count: number
  months: Array<{ month: number; count: number }>
}
export interface FolderFacet {
  path: string
  name: string
  depth: number
  count: number
}
export interface Facets {
  tags: FacetValue[]
  proteins: FacetValue[]
  dates: DateFacetYear[]
  folders: FolderFacet[]
}

function countValues(results: readonly SearchResult[], pick: (f: GalleryFigure) => string[]): FacetValue[] {
  const counts = new Map<string, { value: string; count: number }>()
  for (const { figure } of results) {
    const seen = new Set<string>()
    for (const v of pick(figure)) {
      const key = v.toLowerCase()
      if (!v.trim() || seen.has(key)) continue
      seen.add(key)
      const entry = counts.get(key)
      if (entry) entry.count += 1
      else counts.set(key, { value: v, count: 1 })
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || naturalCompare(a.value, b.value))
}

// Live counts: each facet is counted over the search results narrowed by every OTHER facet, so it shows what each of its values would leave.
export function buildFacets(figures: readonly GalleryFigure[], text: string, filters: GalleryFilters, dateField: GalleryDateField = filters.date?.field ?? 'edited'): Facets {
  const forTags = runQuery(figures, text, filters, 'tags')
  const forProteins = runQuery(figures, text, filters, 'proteins')
  const forDate = runQuery(figures, text, filters, 'date')
  const forFolder = runQuery(figures, text, filters, 'folder')
  const field = dateField

  const byYear = new Map<number, { count: number; months: Map<number, number> }>()
  for (const { figure } of forDate) {
    const d = new Date(dateOf(figure, field))
    if (Number.isNaN(d.getTime())) continue
    const y = d.getFullYear()
    const m = d.getMonth() + 1
    const entry = byYear.get(y) ?? { count: 0, months: new Map<number, number>() }
    entry.count += 1
    entry.months.set(m, (entry.months.get(m) ?? 0) + 1)
    byYear.set(y, entry)
  }
  const dates = [...byYear.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([year, e]) => ({ year, count: e.count, months: [...e.months.entries()].sort((a, b) => b[0] - a[0]).map(([month, count]) => ({ month, count })) }))

  // Folder tree as a flat, indented list: a figure counts toward its folder and every ancestor.
  const folderCounts = new Map<string, number>()
  for (const { figure } of forFolder) {
    if (figure.folderPath === '') continue
    const parts = figure.folderPath.split('/')
    for (let i = 1; i <= parts.length; i += 1) {
      const path = parts.slice(0, i).join('/')
      folderCounts.set(path, (folderCounts.get(path) ?? 0) + 1)
    }
  }
  const folders = [...folderCounts.entries()]
    .map(([path, count]) => ({ path, count, name: path.split('/').pop() ?? path, depth: path.split('/').length - 1 }))
    .sort((a, b) => naturalCompare(a.path.split('/').join('\u0001'), b.path.split('/').join('\u0001')))

  return {
    tags: countValues(forTags, (f) => f.tags),
    proteins: countValues(forProteins, (f) => f.proteins),
    dates,
    folders
  }
}

// Live counts for the quick toggles: how many of the current results (search + every OTHER filter) each toggle would leave.
export interface QuickCounts {
  starred: number
  recent: number
  notes: number
}
export function quickCounts(figures: readonly GalleryFigure[], text: string, filters: GalleryFilters, now: Date = new Date()): QuickCounts {
  const recent = recentIdsOf(figures)
  return {
    starred: runQuery(figures, text, filters, 'starred', now).filter((r) => r.figure.starred).length,
    recent: runQuery(figures, text, filters, 'recent', now).filter((r) => recent.has(r.figure.id)).length,
    notes: runQuery(figures, text, filters, 'notes', now).filter((r) => r.figure.notes.trim() !== '').length
  }
}

// ---------- sort + group ----------
export function sortResults(results: readonly SearchResult[], key: GallerySortKey, ascending: boolean): SearchResult[] {
  const dir = ascending ? 1 : -1
  const tie = (a: SearchResult, b: SearchResult): number => naturalCompare(a.figure.title, b.figure.title) || (a.figure.id < b.figure.id ? -1 : 1)
  const cmp = (a: SearchResult, b: SearchResult): number => {
    switch (key) {
      case 'relevance':
        // Relevance is best-first; the direction toggle flips it.
        return (b.match.score - a.match.score) * (ascending ? -1 : 1) || tie(a, b)
      case 'edited':
        return a.figure.editedAt === b.figure.editedAt ? tie(a, b) : (a.figure.editedAt < b.figure.editedAt ? -1 : 1) * dir
      case 'created':
        return a.figure.createdAt === b.figure.createdAt ? tie(a, b) : (a.figure.createdAt < b.figure.createdAt ? -1 : 1) * dir
      case 'title':
        return naturalCompare(a.figure.title, b.figure.title) * dir || (a.figure.id < b.figure.id ? -1 : 1)
      case 'folder':
        return naturalCompare(a.figure.folderPath, b.figure.folderPath) * dir || tie(a, b)
      case 'crops':
        return a.figure.cropCount === b.figure.cropCount ? tie(a, b) : (a.figure.cropCount - b.figure.cropCount) * dir
      case 'viewed': {
        // Never-viewed figures always sort last, whichever way the direction points.
        const va = a.figure.lastViewedAt
        const vb = b.figure.lastViewedAt
        if (va === null || vb === null) return va === vb ? tie(a, b) : va === null ? 1 : -1
        return va === vb ? tie(a, b) : (va < vb ? -1 : 1) * dir
      }
    }
  }
  return [...results].sort(cmp)
}

export interface GalleryGroup {
  key: string
  label: string
  items: SearchResult[]
}


// Groups keep the incoming (already sorted) order inside each group. Month: by the chosen date field, newest month first unless ascending.
// Folder: alphabetical (library root first). Tag: alphabetical, a figure appears under EVERY tag it has, `Untagged` last.
export function groupResults(results: readonly SearchResult[], by: GalleryGroupBy, field: GalleryDateField, ascending: boolean): GalleryGroup[] {
  if (by === 'none') return [{ key: 'all', label: '', items: [...results] }]
  const groups = new Map<string, GalleryGroup>()
  const add = (key: string, label: string, item: SearchResult): void => {
    const g = groups.get(key) ?? { key, label, items: [] }
    g.items.push(item)
    groups.set(key, g)
  }
  for (const r of results) {
    if (by === 'month') {
      const d = new Date(dateOf(r.figure, field))
      if (Number.isNaN(d.getTime())) add('0000-00', 'Unknown date', r)
      else add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, r)
    } else if (by === 'folder') {
      add(r.figure.folderPath, r.figure.folderPath === '' ? 'Library root' : r.figure.folderPath, r)
    } else if (r.figure.tags.length === 0) add('￿', 'Untagged', r)
    else for (const tag of r.figure.tags) add(tag.toLowerCase(), tag, r)
  }
  const list = [...groups.values()]
  if (by === 'month') list.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0) * (ascending ? 1 : -1))
  else list.sort((a, b) => (a.key === '' ? -1 : b.key === '' ? 1 : naturalCompare(a.key, b.key)))
  return list
}

// ---------- title highlight ----------
// Splits a title into plain / highlighted segments for rendering.
export function highlightSegments(title: string, ranges: ReadonlyArray<[number, number]>): Array<{ text: string; hit: boolean }> {
  const out: Array<{ text: string; hit: boolean }> = []
  let at = 0
  for (const [s, e] of ranges) {
    if (s > at) out.push({ text: title.slice(at, s), hit: false })
    out.push({ text: title.slice(s, e), hit: true })
    at = e
  }
  if (at < title.length) out.push({ text: title.slice(at), hit: false })
  return out
}

// ---------- keyboard focus across a wrapped grid ----------
// Index after an arrow key in a grid of `columns` columns and `count` items (clamped, never wraps to another row's end).
export function moveGridFocus(index: number, key: 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown' | 'Home' | 'End', columns: number, count: number): number {
  if (count <= 0) return -1
  const cols = Math.max(1, columns)
  const target = { ArrowLeft: index - 1, ArrowRight: index + 1, ArrowUp: index - cols, ArrowDown: index + cols, Home: 0, End: count - 1 }[key]
  if (target >= 0 && target < count) return target
  // Down from a row above a shorter last row lands on the last item; every other overshoot stays put.
  if (key === 'ArrowDown' && Math.floor(index / cols) < Math.floor((count - 1) / cols)) return count - 1
  return Math.min(count - 1, Math.max(0, index))
}
