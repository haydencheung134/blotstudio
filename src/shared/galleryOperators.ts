// §10A.4 - search operators and chips, and the saved-album query. Pure.
//   tag:  protein:  in:  before:  after:  starred:  has:notes
// A COMPLETE operator token (value present, followed by a space / Enter, or picked from the suggestion list) becomes a removable chip; the chips are
// just the non-text part of the SAME filter model the facet sidebar edits, so facets and chips are always in sync. Unknown operators and values that do
// not parse stay as plain search words (nothing is silently dropped). Dates accept `2026-03`, `2026-03-14`, `today`, `yesterday`, `last week|month|year`
// and `last N days|weeks|months|years`.
import { parseDateExpression } from './galleryDates'
import { foldText } from './galleryQuery'
import {
  EMPTY_GALLERY_FILTERS,
  type GalleryDateField,
  type GalleryFigure,
  type GalleryFilters,
  type GalleryGroupBy,
  type GallerySortKey
} from './galleryTypes'

export const OPERATORS = ['tag', 'protein', 'in', 'before', 'after', 'starred', 'has'] as const
export type OperatorName = (typeof OPERATORS)[number]

// ---------- tokenising ----------
export interface Token {
  text: string // the raw token (quotes kept)
  start: number
  end: number
}

// Splits on whitespace, keeping "quoted values" (and `op:"quoted value"`) in one token. An unclosed quote runs to the end.
export function tokenize(input: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  while (i < input.length) {
    while (i < input.length && /\s/.test(input[i])) i += 1
    if (i >= input.length) break
    const start = i
    let inQuote = false
    while (i < input.length && (inQuote || !/\s/.test(input[i]))) {
      if (input[i] === '"') inQuote = !inQuote
      i += 1
    }
    tokens.push({ text: input.slice(start, i), start, end: i })
  }
  return tokens
}

function unquote(value: string): string {
  const v = value.trim()
  return v.length >= 2 && v.startsWith('"') && v.endsWith('"') ? v.slice(1, -1) : v.replace(/^"/, '')
}

export function quoteIfNeeded(value: string): string {
  return /[\s"]/.test(value) ? `"${value.replace(/"/g, '')}"` : value
}

// `after:last 7 days` typed without quotes: glue the unquoted relative-date words into one token before splitting.
function glueRelativeDates(input: string): string {
  return input.replace(/\b(before|after):(last\s+(?:\d+\s+)?(?:day|week|month|year)s?)(?=\s|$)/gi, (_all, op: string, expr: string) => `${op}:"${expr}"`)
}

// ---------- applying one operator ----------
export type ApplyResult = { ok: true; filters: GalleryFilters } | { ok: false }

function addUnique(list: string[], value: string): string[] {
  return list.some((v) => v.toLowerCase() === value.toLowerCase()) ? list : [...list, value]
}

export function applyOperator(filters: GalleryFilters, op: string, rawValue: string, now: Date = new Date()): ApplyResult {
  const name = op.toLowerCase()
  const value = unquote(rawValue)
  switch (name) {
    case 'tag':
      return value ? { ok: true, filters: { ...filters, tags: addUnique(filters.tags, value) } } : { ok: false }
    case 'protein':
      return value ? { ok: true, filters: { ...filters, proteins: addUnique(filters.proteins, value) } } : { ok: false }
    case 'in':
      return value ? { ok: true, filters: { ...filters, folder: value.replace(/^\/+|\/+$/g, '') } } : { ok: false }
    case 'before':
      return parseDateExpression(value, now) ? { ok: true, filters: { ...filters, before: value } } : { ok: false }
    case 'after':
      return parseDateExpression(value, now) ? { ok: true, filters: { ...filters, after: value } } : { ok: false }
    case 'starred': {
      const v = value.toLowerCase()
      return v === '' || v === 'yes' || v === 'true' ? { ok: true, filters: { ...filters, starred: true } } : v === 'no' || v === 'false' ? { ok: true, filters: { ...filters, starred: false } } : { ok: false }
    }
    case 'has':
      return value.toLowerCase() === 'notes' ? { ok: true, filters: { ...filters, hasNotes: true } } : { ok: false }
    default:
      return { ok: false }
  }
}

const OP_TOKEN = /^([A-Za-z]+):(.*)$/s

// Pulls every COMPLETE operator token out of the typed text into the filters. A token is complete when whitespace follows it, or (`final`) always.
// The token still being typed (no trailing space) is left in the text so the user can finish it. Returns what is left as the free-text remainder.
export function extractOperators(input: string, filters: GalleryFilters, final: boolean, now: Date = new Date()): { text: string; filters: GalleryFilters; added: number } {
  const glued = glueRelativeDates(input)
  const tokens = tokenize(glued)
  const endsOpen = !final && glued.length > 0 && !/\s$/.test(glued)
  let next = filters
  let added = 0
  const rest: string[] = []
  tokens.forEach((token, index) => {
    const isLast = index === tokens.length - 1
    const m = OP_TOKEN.exec(token.text)
    if (m && !(isLast && endsOpen) && (OPERATORS as readonly string[]).includes(m[1].toLowerCase())) {
      const applied = applyOperator(next, m[1], m[2], now)
      if (applied.ok) {
        next = applied.filters
        added += 1
        return
      }
    }
    rest.push(token.text)
  })
  return { text: rest.join(' '), filters: next, added }
}

// ---------- suggestions ----------
export interface Suggestion {
  label: string
  // The text that replaces the token being typed. A value suggestion completes the operator (it becomes a chip).
  insert: string
  hint?: string
  complete: boolean
}

export interface SuggestionSource {
  tags: readonly string[]
  proteins: readonly string[] // protein + entry names
  folders: readonly string[]
}

const DATE_HINTS = ['today', 'yesterday', 'last 7 days', 'last 30 days', 'last week', 'last month', 'last year']
const MAX_SUGGESTIONS = 8

function rank(values: readonly string[], partial: string): string[] {
  const p = foldText(partial)
  const seen = new Set<string>()
  const starts: string[] = []
  const contains: string[] = []
  for (const v of values) {
    const key = v.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    const f = foldText(v)
    if (p === '' || f.startsWith(p)) starts.push(v)
    else if (f.includes(p)) contains.push(v)
  }
  return [...starts, ...contains]
}

// What to offer for the token currently being typed (the last one, when the text does not end in a space).
export function suggest(input: string, source: SuggestionSource): { token: Token; items: Suggestion[] } | null {
  if (/\s$/.test(input) || input.trim() === '') return null
  const tokens = tokenize(input)
  const token = tokens[tokens.length - 1]
  if (!token) return null
  const m = OP_TOKEN.exec(token.text)
  if (m) {
    const op = m[1].toLowerCase()
    if (!(OPERATORS as readonly string[]).includes(op)) return null
    const partial = unquote(m[2])
    let values: string[]
    if (op === 'tag') values = rank(source.tags, partial)
    else if (op === 'protein') values = rank(source.proteins, partial)
    else if (op === 'in') values = rank(source.folders, partial)
    else if (op === 'before' || op === 'after') values = rank(DATE_HINTS, partial)
    else if (op === 'starred') values = rank(['yes', 'no'], partial)
    else values = rank(['notes'], partial)
    const items = values.slice(0, MAX_SUGGESTIONS).map((v) => ({ label: v, insert: `${op}:${quoteIfNeeded(v)}`, complete: true }))
    return items.length > 0 ? { token, items } : null
  }
  // a prefix of an operator name offers the operator itself (`ta` -> `tag:`)
  const lower = token.text.toLowerCase()
  if (lower.length >= 2) {
    const items = OPERATORS.filter((o) => o.startsWith(lower) && o !== lower).map((o) => ({ label: `${o}:`, insert: `${o}:`, hint: OPERATOR_HINTS[o], complete: false }))
    if (items.length > 0) return { token, items }
  }
  return null
}

const OPERATOR_HINTS: Record<OperatorName, string> = {
  tag: 'figures with a tag',
  protein: 'protein or entry name of a crop used',
  in: 'folder',
  before: 'date edited before',
  after: 'date edited on or after',
  starred: 'starred figures',
  has: 'has:notes'
}

// Replaces the token being typed with a chosen suggestion; a complete one ends with a space (the chip is created by the next extract pass).
export function applySuggestion(input: string, token: Token, suggestion: Suggestion): string {
  return input.slice(0, token.start) + suggestion.insert + (suggestion.complete ? ' ' : '') + input.slice(token.end)
}

// ---------- chips ----------
export interface FilterChip {
  key: string
  label: string
  // How the chip is typed as an operator (also what a removed-by-Backspace chip becomes if the user wants it back).
  operator: string
}

export function chipsOf(filters: GalleryFilters): FilterChip[] {
  const chips: FilterChip[] = []
  for (const t of filters.tags) chips.push({ key: `tag:${t.toLowerCase()}`, label: `tag: ${t}`, operator: `tag:${quoteIfNeeded(t)}` })
  for (const p of filters.proteins) chips.push({ key: `protein:${p.toLowerCase()}`, label: `protein: ${p}`, operator: `protein:${quoteIfNeeded(p)}` })
  if (filters.folder !== null) chips.push({ key: 'in', label: `in: ${filters.folder || 'Library root'}`, operator: `in:${quoteIfNeeded(filters.folder)}` })
  if (filters.after !== null) chips.push({ key: 'after', label: `after: ${filters.after}`, operator: `after:${quoteIfNeeded(filters.after)}` })
  if (filters.before !== null) chips.push({ key: 'before', label: `before: ${filters.before}`, operator: `before:${quoteIfNeeded(filters.before)}` })
  if (filters.date) {
    const d = filters.date
    const label = `${d.field === 'created' ? 'created' : 'edited'}: ${d.month ? `${String(d.month).padStart(2, '0')}/` : ''}${d.year}`
    chips.push({ key: 'date', label, operator: '' })
  }
  if (filters.starred) chips.push({ key: 'starred', label: 'starred', operator: 'starred:yes' })
  if (filters.recent) chips.push({ key: 'recent', label: 'recent', operator: '' })
  if (filters.hasNotes) chips.push({ key: 'notes', label: 'has: notes', operator: 'has:notes' })
  return chips
}

export function removeChip(filters: GalleryFilters, key: string): GalleryFilters {
  if (key.startsWith('tag:')) return { ...filters, tags: filters.tags.filter((t) => `tag:${t.toLowerCase()}` !== key) }
  if (key.startsWith('protein:')) return { ...filters, proteins: filters.proteins.filter((p) => `protein:${p.toLowerCase()}` !== key) }
  switch (key) {
    case 'in':
      return { ...filters, folder: null }
    case 'after':
      return { ...filters, after: null }
    case 'before':
      return { ...filters, before: null }
    case 'date':
      return { ...filters, date: null }
    case 'starred':
      return { ...filters, starred: false }
    case 'recent':
      return { ...filters, recent: false }
    case 'notes':
      return { ...filters, hasNotes: false }
    default:
      return filters
  }
}

// Chips whose criterion matches NOTHING in the library right now (a deleted tag / folder / protein): shown muted, never an error.
export function unmatchedChipKeys(filters: GalleryFilters, figures: readonly GalleryFigure[]): Set<string> {
  const out = new Set<string>()
  const tagSet = new Set(figures.flatMap((f) => f.tags.map((t) => t.toLowerCase())))
  const nameSet = new Set(figures.flatMap((f) => f.proteins.map((t) => t.toLowerCase())))
  for (const t of filters.tags) if (!tagSet.has(t.toLowerCase())) out.add(`tag:${t.toLowerCase()}`)
  for (const p of filters.proteins) if (!nameSet.has(p.toLowerCase())) out.add(`protein:${p.toLowerCase()}`)
  if (filters.folder !== null && filters.folder !== '') {
    const f = filters.folder.toLowerCase()
    if (!figures.some((x) => x.folderPath.toLowerCase() === f || x.folderPath.toLowerCase().startsWith(`${f}/`))) out.add('in')
  }
  return out
}

// ---------- albums ----------
export interface AlbumState {
  text: string
  filters: GalleryFilters
  sort: GallerySortKey
  ascending: boolean
  groupBy: GalleryGroupBy
  dateField: GalleryDateField
}

const SORT_KEYS: readonly GallerySortKey[] = ['edited', 'created', 'title', 'folder', 'crops', 'viewed', 'relevance']
const GROUP_KEYS: readonly GalleryGroupBy[] = ['none', 'month', 'folder', 'tag']

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v.trim() !== '') : []
}
function strOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

// Tolerant: any junk field falls back to its empty value, so an album from an older / hand-edited file still opens.
export function normalizeFilters(value: unknown): GalleryFilters {
  const e = EMPTY_GALLERY_FILTERS
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { ...e, tags: [], proteins: [] }
  const v = value as Record<string, unknown>
  const d = v.date as Record<string, unknown> | null | undefined
  const date =
    d && typeof d === 'object' && typeof d.year === 'number' && Number.isInteger(d.year)
      ? { field: (d.field === 'created' ? 'created' : 'edited') as GalleryDateField, year: d.year, month: typeof d.month === 'number' && d.month >= 1 && d.month <= 12 ? Math.trunc(d.month) : null }
      : null
  return {
    tags: strings(v.tags),
    tagMode: v.tagMode === 'any' ? 'any' : 'all',
    proteins: strings(v.proteins),
    proteinMode: v.proteinMode === 'any' ? 'any' : 'all',
    date,
    folder: strOrNull(v.folder),
    after: strOrNull(v.after),
    before: strOrNull(v.before),
    starred: v.starred === true,
    hasNotes: v.hasNotes === true,
    recent: v.recent === true
  }
}

export function serializeAlbumQuery(state: AlbumState): string {
  return JSON.stringify({ v: 1, text: state.text, filters: state.filters, sort: state.sort, ascending: state.ascending, groupBy: state.groupBy, dateField: state.dateField })
}

export function parseAlbumQuery(json: string): AlbumState {
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    raw = null
  }
  const v = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
  return {
    text: typeof v.text === 'string' ? v.text : '',
    filters: normalizeFilters(v.filters),
    sort: SORT_KEYS.includes(v.sort as GallerySortKey) ? (v.sort as GallerySortKey) : 'edited',
    ascending: v.ascending === true,
    groupBy: GROUP_KEYS.includes(v.groupBy as GalleryGroupBy) ? (v.groupBy as GalleryGroupBy) : 'none',
    dateField: v.dateField === 'created' ? 'created' : 'edited'
  }
}

// Order-insensitive identity of an album state (used to highlight the album that matches what is on screen).
export function albumStateKey(state: AlbumState): string {
  const f = state.filters
  return JSON.stringify([state.text.trim().toLowerCase(), [...f.tags].map((t) => t.toLowerCase()).sort(), f.tagMode, [...f.proteins].map((t) => t.toLowerCase()).sort(), f.proteinMode, f.date, f.folder?.toLowerCase() ?? null, f.after, f.before, f.starred, f.hasNotes, f.recent, state.sort, state.ascending, state.groupBy, state.dateField])
}

export function hasAnyCriteria(text: string, filters: GalleryFilters): boolean {
  return text.trim() !== '' || chipsOf(filters).length > 0
}

export function newAlbumName(existing: readonly string[], base = 'Album'): string {
  const lower = new Set(existing.map((n) => n.toLowerCase()))
  if (!lower.has(base.toLowerCase())) return base
  for (let i = 2; ; i += 1) if (!lower.has(`${base} ${i}`.toLowerCase())) return `${base} ${i}`
}
