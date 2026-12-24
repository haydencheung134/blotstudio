// Prompt 168 (spec 10C RP-13) - Explore measurement, the pure part: edits to an IN-MEMORY copy of one image's regions (the same rules the stored
// edits follow in quantificationRepository.ts: Signal entry numbers dense 1..N in entry order, Background unnumbered, one Background per channel, a new /
// moved / re-roled region carries no cached value and results_stale = 1 so the read-only measurement measures it), and the explored table: an
// `Explored` marker column, the `Author` column (the author's Background Subtracted Value for the same region), the author's regions deleted while
// exploring listed as `removed (explored)`, and the copied text starting with one line saying the values are explored.
import type { AnnotationGeometry, AnnotationTool } from './annotationTypes'
import type { QuantRegionRow, QuantResultRow, QuantRole } from './quantificationTypes'
import { buildQuantColumns, copyNumber, formatNumber, rowsToTsv, type Column } from './quantTable'

export const EXPLORED_MEASUREMENT_LINE = "Explored measurement - not the author's values"
export const EXPLORED_MARK = 'explored'
export const REMOVED_MARK = 'removed (explored)'

// ---------------- the region set

const unmeasured = (row: QuantRegionRow): QuantRegionRow => ({ ...row, raw_integrated_density: null, pixel_count: null, mean_per_pixel: null, non_finite_count: 0, results_stale: 1 })

// Signal rows renumbered 1..N in their current entry order (new ones carry a number past the end); Background rows unnumbered.
function renumber(rows: readonly QuantRegionRow[]): QuantRegionRow[] {
  const signals = rows.filter((r) => r.role === 'signal').sort((a, b) => (a.entry_number ?? Infinity) - (b.entry_number ?? Infinity))
  const target = new Map(signals.map((r, i) => [r.id, i + 1]))
  return rows.map((r) => {
    const entry = r.role === 'signal' ? (target.get(r.id) ?? null) : null
    return entry === r.entry_number ? r : { ...r, entry_number: entry }
  })
}

const nextEntry = (rows: readonly QuantRegionRow[]): number => rows.filter((r) => r.role === 'signal').length + 1

export interface ExploreCreate {
  id: string
  imageId: string
  role: QuantRole
  tool: AnnotationTool
  geometry: AnnotationGeometry
  now: string
}

export function exploreCreate(rows: readonly QuantRegionRow[], c: ExploreCreate): { rows: QuantRegionRow[]; replacedBackground: QuantRegionRow | null } {
  const replacedBackground = c.role === 'background' ? (rows.find((r) => r.role === 'background') ?? null) : null
  const kept = replacedBackground ? rows.filter((r) => r.id !== replacedBackground.id) : [...rows]
  const created: QuantRegionRow = unmeasured({
    id: c.id,
    image_id: c.imageId,
    role: c.role,
    tool: c.tool,
    geometry_json: JSON.stringify(c.geometry),
    entry_number: c.role === 'signal' ? nextEntry(kept) : null,
    created_at: c.now,
    last_edited_at: c.now,
    raw_integrated_density: null,
    pixel_count: null,
    mean_per_pixel: null,
    results_stale: 1
  })
  return { rows: [...kept, created], replacedBackground }
}

// Several Signal regions (a paste / Alt-drag copies), numbered as the next consecutive entries in the given order.
export function exploreCreateSignals(rows: readonly QuantRegionRow[], imageId: string, drafts: ReadonlyArray<{ id: string; tool: AnnotationTool; geometry: AnnotationGeometry }>, now: string): QuantRegionRow[] {
  let out = [...rows]
  for (const d of drafts) out = exploreCreate(out, { id: d.id, imageId, role: 'signal', tool: d.tool, geometry: d.geometry, now }).rows
  return out
}

export function exploreMove(rows: readonly QuantRegionRow[], moves: ReadonlyArray<{ id: string; geometry: AnnotationGeometry }>, now: string): QuantRegionRow[] {
  const byId = new Map(moves.map((m) => [m.id, JSON.stringify(m.geometry)]))
  return rows.map((r) => (byId.has(r.id) ? unmeasured({ ...r, geometry_json: byId.get(r.id)!, last_edited_at: now }) : r))
}

// Switching to Background replaces the channel's Background and closes the Signal gap; switching to Signal appends at the end. The region's pixels
// are unchanged, so it keeps its cached value (as setQuantRegionRole does).
export function exploreSetRole(rows: readonly QuantRegionRow[], id: string, role: QuantRole): { rows: QuantRegionRow[]; replacedBackground: QuantRegionRow | null } {
  const current = rows.find((r) => r.id === id)
  if (!current || current.role === role) return { rows: [...rows], replacedBackground: null }
  const replacedBackground = role === 'background' ? (rows.find((r) => r.role === 'background' && r.id !== id) ?? null) : null
  const kept = replacedBackground ? rows.filter((r) => r.id !== replacedBackground.id) : [...rows]
  const entry = role === 'signal' ? nextEntry(kept.filter((r) => r.id !== id)) : null
  return { rows: renumber(kept.map((r) => (r.id === id ? { ...r, role, entry_number: entry } : r))), replacedBackground }
}

export function exploreDelete(rows: readonly QuantRegionRow[], ids: readonly string[]): QuantRegionRow[] {
  const gone = new Set(ids)
  return renumber(rows.filter((r) => !gone.has(r.id)))
}

// Drag-to-reorder: the Signal regions take entries 1..N in the given order (the order must name every Signal region once).
export function exploreReorder(rows: readonly QuantRegionRow[], orderedSignalIds: readonly string[]): QuantRegionRow[] {
  const signals = rows.filter((r) => r.role === 'signal')
  if (orderedSignalIds.length !== signals.length || new Set(orderedSignalIds).size !== signals.length || orderedSignalIds.some((id) => !signals.some((r) => r.id === id))) return [...rows]
  const target = new Map(orderedSignalIds.map((id, i) => [id, i + 1]))
  return rows.map((r) => (r.role === 'signal' && target.get(r.id) !== r.entry_number ? { ...r, entry_number: target.get(r.id)! } : r))
}

const regionKey = (r: QuantRegionRow): string => `${r.role}|${r.tool}|${r.geometry_json}|${r.entry_number ?? ''}`

// true = the explored set is the author's set exactly (so that image is no longer explored)
export function sameRegionSet(a: readonly QuantRegionRow[], b: readonly QuantRegionRow[]): boolean {
  if (a.length !== b.length) return false
  const byId = new Map(b.map((r) => [r.id, r]))
  return a.every((r) => byId.has(r.id) && regionKey(byId.get(r.id)!) === regionKey(r))
}

// ---------------- the explored table

export interface ExploreRowInfo {
  mark: '' | typeof EXPLORED_MARK | typeof REMOVED_MARK
  authorValue: number | null // the author's Background Subtracted Value for this region (null for a region the author did not have)
}

export interface ExploredTable {
  rows: QuantResultRow[] // the explored rows, then the author's removed regions (no values of their own)
  info: Map<string, ExploreRowInfo>
}

const sameNumber = (a: number | null | undefined, b: number | null | undefined): boolean => (a ?? null) === (b ?? null) || (a != null && b != null && Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b)))

// A row is `explored` when its region is new or was edited, or any of its values differs from the author's (absorbance, loading control or another
// region - the Background - changed). The author's regions that are gone are appended as `removed (explored)`.
export function exploredTable(results: readonly QuantResultRow[], authorResults: readonly QuantResultRow[], editedRegionIds: ReadonlySet<string>): ExploredTable {
  const author = new Map(authorResults.map((r) => [r.regionId, r]))
  const info = new Map<string, ExploreRowInfo>()
  for (const r of results) {
    const a = author.get(r.regionId)
    const differs =
      !a ||
      editedRegionIds.has(r.regionId) ||
      a.entryLabel !== r.entryLabel ||
      !sameNumber(a.rawIntegratedDensity, r.rawIntegratedDensity) ||
      !sameNumber(a.backgroundSubtractedValue, r.backgroundSubtractedValue) ||
      !sameNumber(a.normalisation?.normalised, r.normalisation?.normalised) ||
      !sameNumber(a.normalisation?.controlValue, r.normalisation?.controlValue)
    info.set(r.regionId, { mark: differs ? EXPLORED_MARK : '', authorValue: a?.backgroundSubtractedValue ?? null })
  }
  const present = new Set(results.map((r) => r.regionId))
  const removed: QuantResultRow[] = []
  for (const a of authorResults) {
    if (present.has(a.regionId)) continue
    removed.push({ regionId: a.regionId, entryLabel: a.entryLabel, role: a.role, channelLabel: a.channelLabel, pixelCount: null, rawIntegratedDensity: null, meanPerPixel: null, backgroundSubtractedValue: null })
    info.set(a.regionId, { mark: REMOVED_MARK, authorValue: a.backgroundSubtractedValue })
  }
  return { rows: [...results, ...removed], info }
}

// The columns of the explored table: the normal ones, with `Explored` after Entry and `Author` after Background Subtracted Value.
export function exploreColumns(rows: readonly QuantResultRow[], info: ReadonlyMap<string, ExploreRowInfo>): Column[] {
  const base = buildQuantColumns(rows)
  const mark: Column = { key: 'exploredMark', header: 'Explored', align: 'left', render: (r) => info.get(r.regionId)?.mark ?? '', copyValue: (r) => info.get(r.regionId)?.mark ?? '' }
  const authorCol: Column = {
    key: 'authorValue',
    header: 'Author',
    align: 'right',
    render: (r) => {
      const v = info.get(r.regionId)?.authorValue ?? null
      return v === null ? '' : formatNumber(v) // empty for a region the author did not have
    },
    copyValue: (r) => copyNumber(info.get(r.regionId)?.authorValue ?? null),
    title: () => "The author's Background Subtracted Value for this region"
  }
  const out: Column[] = []
  for (const c of base) {
    out.push(c)
    if (c.key === 'entry') out.push(mark)
    if (c.key === 'backgroundSubtractedValue') out.push(authorCol)
  }
  return out
}

// `Copy table` while exploring: the line saying so, then the table AS SHOWN (header + every row, the Explored and Author columns included).
export function exploredTableToTsv(table: ExploredTable): string {
  return `${EXPLORED_MEASUREMENT_LINE}\n${rowsToTsv(exploreColumns(table.rows, table.info), table.rows, true)}`
}
