import { ensureImageStats } from '../import/imageStats'
import { isViewOnly } from '../viewOnly'
import crypto from 'node:crypto'
import type Database from 'better-sqlite3'
import { mutate, mutateMany, type MutationChange } from './mutate'
import { measureRegion } from '../quantification/measure'
import { computeProfiles, computeProfilesForGeometry, recommendedDownsampleFactor } from '../quantification/profile'
import type { ImageRow } from '../../shared/imageTypes'
import type { AnnotationGeometry, AnnotationTool } from '../../shared/annotationTypes'
import { computeNormalisation, minMaxScale, NORM_REASONS, type NormChannel } from '../../shared/quantNormalisation'
import type {
  CreateQuantRegionInput,
  QuantControlResult,
  QuantProfiles,
  QuantRegionDraft,
  QuantRegionRow,
  QuantExploreState,
  QuantRegionWriteResult,
  QuantResultRow
} from '../../shared/quantificationTypes'
import { assertQuantUnlocked, lockedFiguresChartingImages, lockedTooltip } from './lockGate'
import { computeQuantStatistics, groupKey, type QuantStatistics, type QuantStatsValue } from '../../shared/quantStats'
import type { QuantGroupSuggestions, QuantifiedImage } from '../../shared/quantificationTypes'

// Prompt 178: the images of regions (for the lock check) and of a set
function regionImageIds(db: Database.Database, ids: readonly string[]): string[] {
  const read = db.prepare('SELECT image_id FROM quantification_regions WHERE id = ?')
  return ids.map((id) => (read.get(id) as { image_id: string } | undefined)?.image_id).filter((x): x is string => x !== undefined)
}
function setImageIds(db: Database.Database, setId: string): string[] {
  return (db.prepare('SELECT id FROM images WHERE image_set_id = ?').all(setId) as Array<{ id: string }>).map((r) => r.id)
}

// Locally defined rather than imported from Q-MEASURE — the primer's contract (2) pins this
// inline object shape, not a named export, so this file shouldn't couple to whatever internal
// name that module happens to give it.
interface QuantMeasureOpts {
  quantInverted: boolean
  collapseRgb: boolean
  invertWhite?: number // Prompt 134 (R4): a float image's Dark reference = image_stats.data_max
}

function nowIso(): string {
  return new Date().toISOString()
}

function row(db: Database.Database, id: string): QuantRegionRow | undefined {
  return db.prepare('SELECT * FROM quantification_regions WHERE id = ?').get(id) as QuantRegionRow | undefined
}

function imageRow(db: Database.Database, imageId: string): ImageRow | undefined {
  return db.prepare('SELECT * FROM images WHERE id = ?').get(imageId) as ImageRow | undefined
}

// §8.9.7 rev 168 — entry numbers are POSITIONAL (always dense 1..N, no gaps), superseding the
// first wave's "assigned at creation, MAX+1, never renumbered" model. A fresh append is simply
// "count+1 in a dense sequence" now, not "MAX+1 of whatever exists" — identical result when the
// sequence is already dense (which it always is under this model), but the right mental model for
// the renumbering functions below.
function nextSignalEntryNumber(db: Database.Database, imageId: string): number {
  const result = db
    .prepare("SELECT COUNT(*) AS n FROM quantification_regions WHERE image_id = ? AND role = 'signal'")
    .get(imageId) as { n: number }
  return result.n + 1
}

// §8.9.7 rev 168 — the shared renumbering primitive: every Signal row for this image, EXCLUDING
// excludeIds (the row(s) being deleted, or switching away from Signal), renumbered densely 1..N in
// current entry_number order. Returns changes only for rows whose number actually differs, same
// no-op-if-unchanged convention as imageSetRepository.ts's planDenseChannelSlotChanges. Callers
// splice this into their OWN mutateMany() so renumbering is never a separate undo step.
// rev 170 — widened from a single excludeId to a set, so a bulk delete of several Signal rows on
// the same image renumbers survivors ONCE against the whole removed set, not once per removed row.
function planRenumberSignalsDensely(db: Database.Database, imageId: string, excludeIds: ReadonlySet<string> = new Set()): MutationChange[] {
  const allRows = db.prepare("SELECT id, entry_number FROM quantification_regions WHERE image_id = ? AND role = 'signal' ORDER BY entry_number ASC").all(imageId) as Array<{
    id: string
    entry_number: number | null
  }>
  const rows = excludeIds.size > 0 ? allRows.filter((r) => !excludeIds.has(r.id)) : allRows
  return rows.flatMap((r, index): MutationChange[] => {
    const target = index + 1
    if (r.entry_number === target) return []
    return [{
      tableName: 'quantification_regions',
      entityId: r.id,
      updateFn: () => db.prepare('UPDATE quantification_regions SET entry_number = ? WHERE id = ?').run(target, r.id)
    }]
  })
}

function existingBackground(db: Database.Database, imageId: string, excludeId?: string): QuantRegionRow | undefined {
  return excludeId
    ? (db.prepare("SELECT * FROM quantification_regions WHERE image_id = ? AND role = 'background' AND id != ?").get(imageId, excludeId) as QuantRegionRow | undefined)
    : (db.prepare("SELECT * FROM quantification_regions WHERE image_id = ? AND role = 'background'").get(imageId) as QuantRegionRow | undefined)
}

// §8.9.2 — set member channels are never collapsed; a standalone image (not in a set) is
// RGB-collapsed for quantification. measureRegion/computeProfiles themselves no-op the collapse
// for an already-single-channel source (§8.9.2's greyscale case) — this only decides intent.
//
// [Task 4 correction] Originally checked `channel_slot === null` (Task 2's literal instruction).
// Changed to `image_set_id === null`: confirmed live against imageSetRepository.ts that
// `removeFromImageSet` (and `planSetMembershipChanges`'s lone-survivor branch) clear `image_set_id`
// on a departing member WITHOUT also clearing that row's `channel_slot` — the column is simply
// never touched by removal, so a formerly-grouped image keeps a stale non-null `channel_slot`
// (e.g. still "C1") indefinitely after leaving every set. Using `channel_slot` here would silently
// keep treating that now-standalone RGB image as an ungrouped channel (never collapsing it) —
// exactly the "invisible until someone's numbers silently change" risk Task 4 warned about.
// `image_set_id` is the field removal ALWAYS correctly clears, and spec §8.9.2's own wording ("no
// channel-set assignment") maps directly to it. Flagged the stale-`channel_slot`-on-removal
// behavior itself in the batch report as a separate, un-owned-by-quant finding — not fixed here.
function collapseRgbFor(image: ImageRow): boolean {
  return image.image_set_id === null
}

// Prompt 134 (R4): a float image's Dark bands are relative to its brightest FINITE pixel (`image_stats.data_max`), so a measurement never depends on a display setting.
// The statistics are computed first when they are missing (ensureImageStats de-duplicates concurrent callers).
async function measureOptsFor(db: Database.Database, projectRoot: string, image: ImageRow): Promise<QuantMeasureOpts> {
  const opts: QuantMeasureOpts = { quantInverted: image.quant_inverted === 1, collapseRgb: collapseRgbFor(image) }
  if (opts.quantInverted && image.pixel_format === 'float') opts.invertWhite = (await ensureImageStats(db, projectRoot, image.id)).dataMax
  return opts
}

export function listQuantRegions(db: Database.Database, imageId: string): QuantRegionRow[] {
  // Signal rows in entry order; the image's single Background (if any) sorts last.
  return db
    .prepare('SELECT * FROM quantification_regions WHERE image_id = ? ORDER BY (entry_number IS NULL) ASC, entry_number ASC, created_at ASC')
    .all(imageId) as QuantRegionRow[]
}

// §8.9.5/§8.9.7 — a region is drawn with the existing crop gestures but is its own entity. A new
// Signal region appends at the end of the dense sequence (rev 168 positional numbering — see
// nextSignalEntryNumber); §8.9.4's one-Background rule is enforced in the SAME mutateMany() as the
// insert, so one undo restores whichever prior state existed whole.
// Return shape is QuantRegionWriteResult (quantificationTypes.ts) — replacedBackgroundRegion is
// null for every Signal create and for a Background create where the channel had none yet.
// §8.3 rev 199 — how many regions (Signal or Background) the image has: a plain COUNT, no measurement.
export function countQuantRegions(db: Database.Database, imageId: string): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM quantification_regions WHERE image_id = ?').get(imageId) as { n: number }).n
}

export function createQuantRegion(db: Database.Database, input: CreateQuantRegionInput): QuantRegionWriteResult {
  assertQuantUnlocked(db, [input.imageId]) // Prompt 178 (LK-2, user decision 2026-12-07 "Refuse all three"): a chart in a locked figure reads this
  const id = crypto.randomUUID()
  const now = nowIso()
  const changes: MutationChange[] = []
  let replacedBackgroundRegion: QuantRegionRow | null = null
  let entryNumber: number | null = null

  if (input.role === 'signal') {
    entryNumber = nextSignalEntryNumber(db, input.imageId)
  } else {
    const existing = existingBackground(db, input.imageId)
    if (existing) {
      replacedBackgroundRegion = existing
      changes.push({
        tableName: 'quantification_regions',
        entityId: existing.id,
        updateFn: () => db.prepare('DELETE FROM quantification_regions WHERE id = ?').run(existing.id)
      })
    }
  }

  changes.push({
    tableName: 'quantification_regions',
    entityId: id,
    updateFn: () =>
      db
        .prepare(
          `INSERT INTO quantification_regions
             (id, image_id, role, tool, geometry_json, entry_number, created_at, last_edited_at, results_stale)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`
        )
        .run(id, input.imageId, input.role, input.tool, JSON.stringify(input.geometry), entryNumber, now, now)
  })

  mutateMany(db, changes)
  return { region: row(db, id)!, replacedBackgroundRegion }
}

// §8.9.14 — paste of several regions: every one created as a SIGNAL region, in the order given, taking the next consecutive Entry
// numbers (count + 1, count + 2, ...; the sequence is dense, so a paste on a channel with 4 Signal regions numbers 5, 6, 7), all in ONE
// mutateMany() = ONE undo step. results_stale = 1 on each, so the next results() measures them at once. The image's Background is
// never touched (a pasted Background is a Signal here too).
export function createQuantRegions(db: Database.Database, imageId: string, drafts: readonly QuantRegionDraft[]): QuantRegionRow[] {
  if (drafts.length === 0) return []
  assertQuantUnlocked(db, [imageId]) // Prompt 178 (LK-2, user decision 2026-12-07 "Refuse all three"): a chart in a locked figure reads this
  const now = nowIso()
  const first = nextSignalEntryNumber(db, imageId)
  const ids = drafts.map(() => crypto.randomUUID())
  const changes: MutationChange[] = drafts.map((draft, index) => ({
    tableName: 'quantification_regions',
    entityId: ids[index],
    updateFn: () =>
      db
        .prepare(
          `INSERT INTO quantification_regions
             (id, image_id, role, tool, geometry_json, entry_number, created_at, last_edited_at, results_stale)
           VALUES (?, ?, 'signal', ?, ?, ?, ?, ?, 1)`
        )
        .run(ids[index], imageId, draft.tool, JSON.stringify(draft.geometry), first + index, now, now)
  }))
  mutateMany(db, changes)
  return ids.map((id) => row(db, id)!)
}

// §8.9.9 — geometry changes (draw/resize/move) always invalidate the cache; this is the only
// per-region write path a canvas drag/resize goes through.
export function updateQuantRegionGeometry(db: Database.Database, id: string, geometryJson: string): void {
  assertQuantUnlocked(db, regionImageIds(db, [id])) // Prompt 178 (LK-2, user decision 2026-12-07 "Refuse all three"): a chart in a locked figure reads this
  mutate(db, 'quantification_regions', id, () =>
    db.prepare('UPDATE quantification_regions SET geometry_json = ?, last_edited_at = ?, results_stale = 1 WHERE id = ?').run(geometryJson, nowIso(), id)
  )
}

// §8.9.15 - move SEVERAL regions in ONE undo step (a group drag, an arrow-key nudge). `mergeKey` makes a run of nudges on the same selection fold into
// the previous step (see mutate.ts). Every region's cached results are invalidated.
export function moveQuantRegions(db: Database.Database, moves: ReadonlyArray<{ id: string; geometryJson: string }>, mergeKey?: string): void {
  if (moves.length === 0) return
  assertQuantUnlocked(db, regionImageIds(db, moves.map((m) => m.id))) // Prompt 178 (LK-2, user decision 2026-12-07 "Refuse all three"): a chart in a locked figure reads this
  const at = nowIso()
  mutateMany(
    db,
    moves.map((m) => ({
      tableName: 'quantification_regions',
      entityId: m.id,
      updateFn: () => {
        db.prepare('UPDATE quantification_regions SET geometry_json = ?, last_edited_at = ?, results_stale = 1 WHERE id = ?').run(m.geometryJson, at, m.id)
      }
    })),
    mergeKey ? { mergeKey } : {}
  )
}

// §8.9.4 — the right-click "switch to Background" path. Switching TO background replaces any
// existing one for the channel (same one-undo-step guarantee as createQuantRegion), clears
// entry_number, and — rev 168 positional numbering — renumbers the REMAINING Signal rows densely
// in the SAME mutateMany(), since this row is leaving the Signal sequence and would otherwise leave
// a gap (identical rule to deleteQuantRegion). Switching TO signal appends at the end, same as a
// fresh create. A region's own cached measurement is untouched — role doesn't change which pixels
// it covers, so its raw/mean values stay valid; results() recomputes background-subtracted values
// live off whichever row is currently the Background.
export function setQuantRegionRole(db: Database.Database, id: string, role: QuantRegionRow['role']): QuantRegionWriteResult {
  const current = row(db, id)
  if (!current) throw new Error(`Quantification region not found: ${id}`)
  if (current.role === role) return { region: current, replacedBackgroundRegion: null }
  assertQuantUnlocked(db, [current.image_id]) // Prompt 178 (LK-2, user decision 2026-12-07 "Refuse all three"): a chart in a locked figure reads this

  const changes: MutationChange[] = []
  let replacedBackgroundRegion: QuantRegionRow | null = null
  let entryNumber: number | null = null

  if (role === 'background') {
    const existing = existingBackground(db, current.image_id, id)
    if (existing) {
      replacedBackgroundRegion = existing
      changes.push({
        tableName: 'quantification_regions',
        entityId: existing.id,
        updateFn: () => db.prepare('DELETE FROM quantification_regions WHERE id = ?').run(existing.id)
      })
    }
    // current.role is necessarily 'signal' here (the only other role, since current.role === role
    // already returned above) — it's leaving the Signal sequence.
    changes.push(...planRenumberSignalsDensely(db, current.image_id, new Set([id])))
  } else {
    entryNumber = nextSignalEntryNumber(db, current.image_id)
  }

  changes.push({
    tableName: 'quantification_regions',
    entityId: id,
    updateFn: () => db.prepare('UPDATE quantification_regions SET role = ?, entry_number = ?, last_edited_at = ? WHERE id = ?').run(role, entryNumber, nowIso(), id)
  })

  mutateMany(db, changes)
  return { region: row(db, id)!, replacedBackgroundRegion }
}

// Shared by deleteQuantRegion and deleteQuantRegions (rev 170's bulk delete) — the plan for
// deleting a set of regions plus, per image, the dense renumbering of that image's surviving
// Signal rows once against the WHOLE removed set (not once per removed row). Regions may span more
// than one image (a bulk delete could in principle mix images, though the UI only ever operates on
// one image's table at a time); renumbering is grouped and computed correctly per image regardless.
function planDeleteQuantRegions(db: Database.Database, regions: readonly QuantRegionRow[]): MutationChange[] {
  assertQuantUnlocked(db, regions.map((r) => r.image_id)) // Prompt 178 (LK-2, user decision 2026-12-07 "Refuse all three"): a chart in a locked figure reads this
  const changes: MutationChange[] = regions.map((r) => ({
    tableName: 'quantification_regions',
    entityId: r.id,
    updateFn: () => db.prepare('DELETE FROM quantification_regions WHERE id = ?').run(r.id)
  }))
  const deletedSignalIdsByImage = new Map<string, Set<string>>()
  for (const r of regions) {
    if (r.role !== 'signal') continue
    const set = deletedSignalIdsByImage.get(r.image_id) ?? new Set<string>()
    set.add(r.id)
    deletedSignalIdsByImage.set(r.image_id, set)
  }
  for (const [imageId, deletedIds] of deletedSignalIdsByImage) {
    changes.push(...planRenumberSignalsDensely(db, imageId, deletedIds))
  }
  return changes
}

// §8.9.7 rev 168 — deleting a Signal region renumbers every surviving Signal row densely, in the
// SAME mutateMany() as the delete, so one undo restores both the row and the prior numbering
// together. Deleting a Background row is a plain delete — Background never carries a number.
export function deleteQuantRegion(db: Database.Database, id: string): void {
  const current = row(db, id)
  if (!current) return
  mutateMany(db, planDeleteQuantRegions(db, [current]))
}

// §8.9.7 rev 170 — bulk delete for a multi-row selection: every given region removed, and every
// affected image's surviving Signal rows renumbered densely, in ONE mutateMany()/one undo step. N
// separate deletes would be N undo presses, which spec explicitly calls out as not acceptable.
export function deleteQuantRegions(db: Database.Database, ids: readonly string[]): void {
  const uniqueIds = [...new Set(ids)]
  const regions = uniqueIds.map((id) => row(db, id)).filter((r): r is QuantRegionRow => r !== undefined)
  if (regions.length === 0) return
  mutateMany(db, planDeleteQuantRegions(db, regions))
}

// §8.9.7 rev 168 — drag-to-reorder rewrites entry_number to match the caller's given order, one
// mutateMany(), one undo. Validates orderedSignalRegionIds is exactly a permutation of this image's
// CURRENT Signal region ids (same defensive style as imageSetRepository.ts's reorderChannels) —
// applying a partial or mismatched order would silently corrupt numbering, so this throws rather
// than partially applying. Background rows never participate and are never passed here.
export function reorderQuantRegions(db: Database.Database, imageId: string, orderedSignalRegionIds: string[]): void {
  assertQuantUnlocked(db, [imageId]) // Prompt 178 (LK-2, user decision 2026-12-07 "Refuse all three"): a chart in a locked figure reads this
  const currentSignals = db.prepare("SELECT id, entry_number FROM quantification_regions WHERE image_id = ? AND role = 'signal'").all(imageId) as Array<{
    id: string
    entry_number: number
  }>
  const currentIds = new Set(currentSignals.map((r) => r.id))
  if (
    orderedSignalRegionIds.length !== currentIds.size ||
    new Set(orderedSignalRegionIds).size !== currentIds.size ||
    orderedSignalRegionIds.some((id) => !currentIds.has(id))
  ) {
    throw new Error('reorder must include every current Signal region for this image exactly once')
  }
  const currentNumbers = new Map(currentSignals.map((r) => [r.id, r.entry_number]))
  const changes: MutationChange[] = orderedSignalRegionIds.flatMap((id, index): MutationChange[] => {
    const target = index + 1
    if (currentNumbers.get(id) === target) return []
    return [{
      tableName: 'quantification_regions',
      entityId: id,
      updateFn: () => db.prepare('UPDATE quantification_regions SET entry_number = ? WHERE id = ?').run(target, id)
    }]
  })
  if (changes.length > 0) mutateMany(db, changes)
}

// §8.9.9 — the change set (not yet applied) that marks every one of an image's regions stale.
// Exported so a caller outside this file (e.g. wherever channel assignment is written) can splice
// these into its OWN mutateMany() — channel (re)assignment can change whether an image is
// quantified as one set channel or an RGB-collapsed standalone, which is exactly §8.9.9's third
// invalidation trigger, but that write path lives in a file no quantification lane owns. See this
// batch's report for the follow-up task this needs.
export function planInvalidateQuantResultsForImage(db: Database.Database, imageId: string): MutationChange[] {
  const ids = (db.prepare('SELECT id FROM quantification_regions WHERE image_id = ? AND results_stale = 0').all(imageId) as Array<{ id: string }>).map((r) => r.id)
  return ids.map((id) => ({
    tableName: 'quantification_regions',
    entityId: id,
    updateFn: () => db.prepare('UPDATE quantification_regions SET results_stale = 1 WHERE id = ?').run(id)
  }))
}

// §8.9.3 — the per-channel quantification invert. Deliberately independent of images.inverted
// (display-only, §6/§8.6 updateAdjustments): flipping it invalidates every one of this image's
// cached region results (§8.9.9's second invalidation trigger), in the SAME undo step as the flip.
export function setImageQuantInverted(db: Database.Database, imageId: string, quantInverted: boolean): void {
  const image = imageRow(db, imageId)
  if (!image) throw new Error(`Image not found: ${imageId}`)
  const next = quantInverted ? 1 : 0
  if (image.quant_inverted === next) return
  assertQuantUnlocked(db, [imageId]) // Prompt 178 (LK-2, user decision 2026-12-07 "Refuse all three"): a chart in a locked figure reads this (Dark bands)

  const changes: MutationChange[] = [
    { tableName: 'images', entityId: imageId, updateFn: () => db.prepare('UPDATE images SET quant_inverted = ?, last_edited_at = ? WHERE id = ?').run(next, nowIso(), imageId) },
    ...planInvalidateQuantResultsForImage(db, imageId)
  ]
  mutateMany(db, changes)
}

// §8.9.9 — result caching. Recomputes only rows flagged results_stale, writes the cache back, and
// assembles the per-row table shape (§8.9.7), including Background Subtracted Value (§8.9.1's
// formula: signal.rawIntegratedDensity - background.meanPerPixel * signal.pixelCount — the
// background's MEAN scaled to the signal's OWN pixel count, never sum-minus-sum).
//
// [design decision] The stale-row recompute below writes directly via db.prepare(...).run(),
// deliberately NOT through mutate()/mutateMany(). mutate() exists to tie a DB write to one user
// action = one undo step; a lazy cache refresh triggered by opening/reading the results panel is
// not a user action; routing it through mutate() would insert a phantom, invisible-effect undo
// entry ahead of whatever the user actually last did, and pressing Undo right after opening the
// panel would blank the very cache this just computed. Every OTHER write in this file (every
// actual create/update/delete/role-change) goes through mutate()/mutateMany() as required.
export async function getQuantResults(db: Database.Database, projectRoot: string, imageId: string): Promise<QuantResultRow[]> {
  const image = imageRow(db, imageId)
  if (!image) return []
  const rows = await buildResultRows(db, projectRoot, image)
  return withScaling(await withNormalisation(db, projectRoot, image, rows))
}

// Prompt 168 (spec 10C RP-13) - Explore measurement: the SAME rows as getQuantResults (same measureRegion, same subtraction, normalisation and scaling),
// over the explored region sets / absorbance / loading control in `state`. NOTHING is written: the cache-fill write below is skipped for every call that
// carries an explore state, whatever the view-only flag says. An image whose absorbance is explored has all its regions measured afresh.
export async function getQuantResultsExplored(db: Database.Database, projectRoot: string, imageId: string, state: QuantExploreState): Promise<QuantResultRow[]> {
  const image = exploredImage(imageRow(db, imageId), state)
  if (!image) return []
  const rows = await buildResultRows(db, projectRoot, image, state)
  return withScaling(await withNormalisation(db, projectRoot, image, rows, state))
}

function exploredImage(image: ImageRow | undefined, state: QuantExploreState): ImageRow | undefined {
  if (!image || !(image.id in state.quantInverted)) return image
  return { ...image, quant_inverted: state.quantInverted[image.id] ? 1 : 0 } as ImageRow
}

// The explored regions of an image (or its stored ones); every region is re-measured when its absorbance is explored (the cached values were measured the other way).
function exploredRegions(db: Database.Database, image: ImageRow, state: QuantExploreState): QuantRegionRow[] {
  const regions = state.regions[image.id] ?? listQuantRegions(db, image.id)
  return image.id in state.quantInverted ? regions.map((r) => ({ ...r, results_stale: 1 })) : regions
}

// §8.9.14 — the two 0-1 min-max columns, over THIS channel's Signal rows (the open image is the active channel), computed on every read by
// the pure minMaxScale. A row with no value stays `—`; when the whole column cannot be scaled every row carries the reason as its hover.
function withScaling(rows: QuantResultRow[]): QuantResultRow[] {
  const signals = rows.filter((r) => r.role === 'signal')
  const bs = minMaxScale(signals.map((r) => r.backgroundSubtractedValue))
  const norm = minMaxScale(signals.map((r) => r.normalisation?.normalised ?? null))
  const indexOf = new Map(signals.map((r, i) => [r.regionId, i]))
  return rows.map((row) => {
    const i = indexOf.get(row.regionId)
    if (i === undefined) return { ...row, scaled: { backgroundSubtracted: null, backgroundSubtractedReason: null, normalised: null, normalisedReason: null } }
    return {
      ...row,
      scaled: {
        backgroundSubtracted: bs.scaled[i],
        backgroundSubtractedReason: bs.scaled[i] === null ? (row.backgroundSubtractedValue === null ? null : bs.reason) : null,
        normalised: norm.scaled[i],
        normalisedReason: norm.scaled[i] === null ? (row.normalisation?.normalised == null ? (row.normalisation?.reason ?? null) : norm.reason) : null
      }
    }
  })
}

async function buildResultRows(db: Database.Database, projectRoot: string, image: ImageRow, explore?: QuantExploreState): Promise<QuantResultRow[]> {
  const imageId = image.id
  const regions = explore ? exploredRegions(db, image, explore) : listQuantRegions(db, imageId)
  if (regions.length === 0) return []

  const opts = await measureOptsFor(db, projectRoot, image)
  const refreshed: QuantRegionRow[] = []
  for (const region of regions) {
    if (region.results_stale !== 1) {
      refreshed.push(region)
      continue
    }
    const measurement = await measureRegion(projectRoot, image, region, opts)
    // Prompt 167 (RP-2 / RP-6): in a review package a value still missing is computed in memory and shown, never written
    if (!isViewOnly() && !explore)
      db.prepare(
        'UPDATE quantification_regions SET raw_integrated_density = ?, pixel_count = ?, mean_per_pixel = ?, non_finite_count = ?, results_stale = 0 WHERE id = ?'
      ).run(measurement?.rawIntegratedDensity ?? null, measurement?.pixelCount ?? null, measurement?.meanPerPixel ?? null, measurement?.nonFiniteCount ?? 0, region.id)
    refreshed.push({
      ...region,
      raw_integrated_density: measurement?.rawIntegratedDensity ?? null,
      pixel_count: measurement?.pixelCount ?? null,
      mean_per_pixel: measurement?.meanPerPixel ?? null,
      non_finite_count: measurement?.nonFiniteCount ?? 0,
      results_stale: 0
    })
  }

  // Same image_set_id gate as collapseRgbFor (see its comment) — a stale non-null channel_slot on
  // a since-removed member must not resurrect a "Channel: C1" label for what's now a standalone
  // image; image_set_id is the field removal always clears correctly.
  const channelLabel = image.image_set_id !== null ? image.channel_slot : null
  const background = refreshed.find((r) => r.role === 'background') ?? null

  return refreshed.map((region): QuantResultRow => {
    if (region.role === 'background') {
      // rev 169 — Background rows now carry real values, not null/null. Deliberately run the SAME
      // subtraction formula signal rows use (raw - meanPerPixel * pixelCount), just with this row
      // supplying its own mean — i.e. subtracting the Background from itself — rather than
      // hardcoding 0 directly. See this task's report for whether that actually lands on exact 0
      // or a tiny float remainder in practice.
      const backgroundSubtractedValue =
        region.raw_integrated_density !== null && region.mean_per_pixel !== null && region.pixel_count !== null
          ? region.raw_integrated_density - region.mean_per_pixel * region.pixel_count
          : null
      return {
        regionId: region.id,
        entryLabel: channelLabel ? `BG (${channelLabel})` : 'BG',
        role: 'background',
        channelLabel,
        pixelCount: region.pixel_count,
        ...((region.non_finite_count ?? 0) > 0 ? { nonFiniteCount: region.non_finite_count } : {}),
        rawIntegratedDensity: region.raw_integrated_density,
        // rev 170 — served from THIS recomputed row, not a parallel list() call's stale cache.
        // This is the field QuantificationInspector must read for the hatch baseline.
        meanPerPixel: region.mean_per_pixel,
        backgroundSubtractedValue
      }
    }
    const backgroundSubtractedValue =
      region.raw_integrated_density !== null && background !== null && background.mean_per_pixel !== null && region.pixel_count !== null
        ? region.raw_integrated_density - background.mean_per_pixel * region.pixel_count
        : null
    return {
      regionId: region.id,
      entryLabel: String(region.entry_number),
      role: 'signal',
      channelLabel,
      pixelCount: region.pixel_count,
      ...((region.non_finite_count ?? 0) > 0 ? { nonFiniteCount: region.non_finite_count } : {}),
      rawIntegratedDensity: region.raw_integrated_density,
      meanPerPixel: region.mean_per_pixel,
      backgroundSubtractedValue,
      groupName: region.group_name ?? null
    }
  })
}

// §8.9.12 — the set's loading-control channel (an active member with the flag), if any.
function activeControlOf(db: Database.Database, setId: string): ImageRow | undefined {
  return db
    .prepare(
      `SELECT i.* FROM images i JOIN filesystem_items f ON f.id = i.id
       WHERE i.image_set_id = ? AND i.quant_is_control = 1 AND f.is_archived = 0`
    )
    .get(setId) as ImageRow | undefined
}

function exploredControlOf(db: Database.Database, setId: string, explore: QuantExploreState): ImageRow | undefined {
  const id = explore.control[setId]
  if (!id) return undefined
  return db
    .prepare('SELECT i.* FROM images i JOIN filesystem_items f ON f.id = i.id WHERE i.id = ? AND i.image_set_id = ? AND f.is_archived = 0')
    .get(id, setId) as ImageRow | undefined
}

function normChannelOf(imageId: string, rows: readonly QuantResultRow[]): NormChannel {
  return {
    channelId: imageId,
    hasBackground: rows.some((r) => r.role === 'background'),
    signals: rows
      .filter((r) => r.role === 'signal')
      .map((r) => ({ regionId: r.regionId, entryNumber: Number(r.entryLabel), pixelCount: r.pixelCount, backgroundSubtracted: r.backgroundSubtractedValue }))
  }
}

// §8.9.12 — Control value / Normalised, derived on every read from the two channels' cached results by
// the pure computeNormalisation (nothing stored). With no control in the set the rows are returned
// exactly as built, so the table is unchanged.
async function withNormalisation(db: Database.Database, projectRoot: string, image: ImageRow, rows: QuantResultRow[], explore?: QuantExploreState): Promise<QuantResultRow[]> {
  if (image.image_set_id === null) return rows
  // Prompt 168: an explored loading-control choice replaces the stored one (null = none); the control channel's own regions / absorbance may be explored too
  const control = explore && image.image_set_id in explore.control ? exploredControlOf(db, image.image_set_id, explore) : activeControlOf(db, image.image_set_id)
  if (!control) return rows
  const controlRows = control.id === image.id ? rows : await buildResultRows(db, projectRoot, explore ? (exploredImage(control, explore) ?? control) : control, explore)
  const channels = control.id === image.id ? [normChannelOf(image.id, rows)] : [normChannelOf(image.id, rows), normChannelOf(control.id, controlRows)]
  const cells = computeNormalisation(channels, control.id).get(image.id)
  return rows.map((row) => ({
    ...row,
    channelLabel: control.id === image.id && row.channelLabel ? `${row.channelLabel} (LC)` : row.channelLabel,
    normalisation: row.role === 'background' ? { controlValue: null, normalised: null, reason: NORM_REASONS.background } : (cells?.get(row.regionId) ?? { controlValue: null, normalised: null, reason: null })
  }))
}

// §8.9.12 — mark / unmark a set channel as the loading control. Only a set member qualifies. Ticking
// REPLACES any other control of the same set in the SAME mutateMany (one undo step; the old control is
// cleared first so the partial unique index is never violated, in either direction of undo/redo).
export function setQuantControl(db: Database.Database, imageId: string, on: boolean): QuantControlResult {
  const image = imageRow(db, imageId)
  if (!image) return { ok: false, error: 'That image no longer exists.' }
  if (image.image_set_id === null) return { ok: false, error: 'Only a channel of an image set can be the loading control.' }
  const controlLock = lockedTooltip(lockedFiguresChartingImages(db, setImageIds(db, image.image_set_id))) // Prompt 178 (LK-2, user decision 2026-12-07 "Refuse all three"): a chart in a locked figure reads this set's control
  if (controlLock) return { ok: false, error: `${controlLock}. Unlock the figure to change the control image.` }
  const archived = (db.prepare('SELECT is_archived FROM filesystem_items WHERE id = ?').get(imageId) as { is_archived: number } | undefined)?.is_archived === 1
  if (archived) return { ok: false, error: 'That image is in the Recycle Bin.' }
  const stamp = nowIso()
  const setFlag = (id: string, value: 0 | 1): MutationChange => ({
    tableName: 'images',
    entityId: id,
    updateFn: () => db.prepare('UPDATE images SET quant_is_control = ?, last_edited_at = ? WHERE id = ?').run(value, stamp, id)
  })
  if (!on) {
    if (image.quant_is_control === 0) return { ok: true, changed: false, replacedImageId: null }
    mutateMany(db, [setFlag(imageId, 0)])
    return { ok: true, changed: true, replacedImageId: null }
  }
  if (image.quant_is_control === 1) return { ok: true, changed: false, replacedImageId: null }
  const others = db.prepare('SELECT id FROM images WHERE image_set_id = ? AND quant_is_control = 1 AND id != ?').all(image.image_set_id, imageId) as Array<{ id: string }>
  mutateMany(db, [...others.map((other) => setFlag(other.id, 0)), setFlag(imageId, 1)])
  return { ok: true, changed: true, replacedImageId: others[0]?.id ?? null }
}

// §8.9.8 — the X/Y profile plots for the selected region. Uses the SAME inverted-or-not effective
// values and collapse decision as getQuantResults' measurement, so a plot never contradicts the
// number beside it. Not cached (§8.9.8 frames this as a live verification aid, not a stored result).
export async function getQuantProfiles(db: Database.Database, projectRoot: string, regionId: string): Promise<QuantProfiles> {
  const region = row(db, regionId)
  if (!region) throw new Error(`Quantification region not found: ${regionId}`)
  const image = imageRow(db, region.image_id)
  if (!image) throw new Error(`Image not found: ${region.image_id}`)
  return computeProfiles(projectRoot, image, region, await measureOptsFor(db, projectRoot, image))
}

// §8.9.8 item 3, rev 168 — the live-drag plot path (contract 3+). Computes against UNCOMMITTED
// geometry for a region mid-drag/resize; deliberately does NOT read or write
// quantification_regions at all — no region needs to exist yet, and nothing here is cached. Uses
// the SAME measureOptsFor (collapseRgb from image_set_id, quantInverted from the image row) as the
// stored path in getQuantProfiles, so a live plot and the committed plot can never disagree.
export async function getQuantProfilesForGeometry(
  db: Database.Database,
  projectRoot: string,
  imageId: string,
  tool: AnnotationTool,
  geometry: AnnotationGeometry
): Promise<QuantProfiles> {
  const image = imageRow(db, imageId)
  if (!image) throw new Error(`Image not found: ${imageId}`)
  // Q-MEASURE measured exact-compute at ~260ms on a large region — past a throttled live-drag's
  // budget — and provides this sizing helper so only a region whose bounding window is actually
  // large enough to stutter gets downsampled; a typical smaller drag stays exact.
  const factor = recommendedDownsampleFactor(tool, geometry)
  return computeProfilesForGeometry(projectRoot, image, tool, geometry, await measureOptsFor(db, projectRoot, image), factor)
}

// Prompt 168 (RP-13) - the profile plots of an explored region: the same computeProfiles path at full resolution (a settled plot, not a drag preview),
// with the explored absorbance. Reads no region row and writes nothing.
export async function getQuantProfilesExplored(
  db: Database.Database,
  projectRoot: string,
  imageId: string,
  tool: AnnotationTool,
  geometry: AnnotationGeometry,
  quantInverted: boolean
): Promise<QuantProfiles> {
  const stored = imageRow(db, imageId)
  if (!stored) throw new Error(`Image not found: ${imageId}`)
  const image: ImageRow = { ...stored, quant_inverted: quantInverted ? 1 : 0 }
  return computeProfilesForGeometry(projectRoot, image, tool, geometry, await measureOptsFor(db, projectRoot, image), 1)
}

// ---- Prompt 305 (spec Rev 338 RS-1 / RS-2): replicate groups and the statistics ----------------------------------------------------------------------------------

// RS-1: set (or clear: null / blank) the group of several Signal entries in ONE mutateMany() = one undo step (history name `Set group`). Background rows and rows
// already carrying that name are skipped; the cached measurements are untouched (a group is not a geometry change).
export function setQuantGroups(db: Database.Database, regionIds: readonly string[], groupName: string | null): void {
  const name = groupName === null || groupName.trim() === '' ? null : groupName.trim()
  const rows = regionIds.map((id) => row(db, id)).filter((r): r is QuantRegionRow => r !== undefined && r.role === 'signal' && (r.group_name ?? null) !== name)
  if (rows.length === 0) return
  assertQuantUnlocked(db, [...new Set(rows.map((r) => r.image_id))])
  const at = nowIso()
  mutateMany(
    db,
    rows.map((r) => ({
      tableName: 'quantification_regions',
      entityId: r.id,
      updateFn: () => {
        db.prepare('UPDATE quantification_regions SET group_name = ?, last_edited_at = ? WHERE id = ?').run(name, at, r.id)
      }
    }))
  )
}

// RS-1 suggestions: the names on this image first (entry order), then the rest of the library (case-insensitive unique, sorted)
export function quantGroupSuggestions(db: Database.Database, imageId: string): QuantGroupSuggestions {
  const here = db
    .prepare("SELECT group_name AS g FROM quantification_regions WHERE image_id = ? AND role = 'signal' AND group_name IS NOT NULL AND TRIM(group_name) <> '' ORDER BY entry_number")
    .all(imageId) as Array<{ g: string }>
  const seen = new Set<string>()
  const image: string[] = []
  for (const { g } of here) {
    if (seen.has(groupKey(g))) continue
    seen.add(groupKey(g))
    image.push(g.trim())
  }
  const all = db.prepare("SELECT DISTINCT group_name AS g FROM quantification_regions WHERE role = 'signal' AND group_name IS NOT NULL AND TRIM(group_name) <> ''").all() as Array<{ g: string }>
  const library: string[] = []
  for (const { g } of all) {
    if (seen.has(groupKey(g))) continue
    seen.add(groupKey(g))
    library.push(g.trim())
  }
  library.sort((a, b) => a.localeCompare(b))
  return { image, library }
}

// RS-2: the library's images with Signal entries (not archived), for `Add another blot…`
export function listQuantifiedImages(db: Database.Database): QuantifiedImage[] {
  const rows = db
    .prepare(
      `SELECT q.image_id AS imageId, f.name AS name, COUNT(*) AS signalCount,
              SUM(CASE WHEN q.group_name IS NOT NULL AND TRIM(q.group_name) <> '' THEN 1 ELSE 0 END) AS groupedCount
       FROM quantification_regions q JOIN filesystem_items f ON f.id = q.image_id
       WHERE q.role = 'signal' AND f.is_archived = 0
       GROUP BY q.image_id, f.name ORDER BY f.name`
    )
    .all() as QuantifiedImage[]
  return rows.map((r) => ({ ...r, signalCount: Number(r.signalCount), groupedCount: Number(r.groupedCount) }))
}

// RS-2: the table's FINAL value of a Signal row: normalised to the loading control when the set has one (the row then carries `normalisation`), else background-corrected
// DEFAULTED (Prompt 305): an image with no Background region has no background-subtracted value; it uses Raw integrated density, as the chart does (8.9.15)
export function quantFinalValue(row: QuantResultRow, hasBackground = true): number | null {
  if (row.role !== 'signal') return null
  if (row.normalisation !== undefined) return row.normalisation.normalised
  return hasBackground ? row.backgroundSubtractedValue : row.rawIntegratedDensity
}

// RS-2 / RS-3: the values of the given images' grouped Signal entries (the first image is the open one; the others are the pooled blots), then the statistics
export async function quantStatisticsValues(db: Database.Database, projectRoot: string, imageIds: readonly string[]): Promise<QuantStatsValue[]> {
  const values: QuantStatsValue[] = []
  for (const imageId of [...new Set(imageIds)]) {
    const rows = await getQuantResults(db, projectRoot, imageId)
    const hasBackground = rows.some((r) => r.role === 'background')
    for (const r of rows) {
      const v = quantFinalValue(r, hasBackground)
      if (r.role === 'signal' && r.groupName && r.groupName.trim() !== '' && v !== null && Number.isFinite(v)) values.push({ group: r.groupName, value: v, imageId })
    }
  }
  return values
}

export async function getQuantStatistics(db: Database.Database, projectRoot: string, imageIds: readonly string[], controlGroup: string | null): Promise<QuantStatistics> {
  return computeQuantStatistics(await quantStatisticsValues(db, projectRoot, imageIds), controlGroup)
}
