import type { AnnotationGeometry, AnnotationTool } from './annotationTypes'
import type { QuantStatistics } from './quantStats'

// §8.9 — mirrors quantification_regions (schema.ts). A region is a dedicated entity, never a
// figure crop (§8.9.5): it shares annotations' drawing tools/geometry representation but has no
// other overlap with that table.

export type QuantRole = 'signal' | 'background'

// §8.9.1 — a region below this many member pixels measures as unpopulated ("—") rather than
// producing a statistically meaningless number.
export const QUANT_MIN_REGION_PIXELS = 16

export interface QuantRegionRow {
  id: string
  image_id: string
  role: QuantRole
  tool: AnnotationTool
  geometry_json: string
  entry_number: number | null
  created_at: string
  last_edited_at: string
  // §8.9.9 — cached results; null = needs recompute.
  raw_integrated_density: number | null
  pixel_count: number | null
  mean_per_pixel: number | null
  results_stale: number
  non_finite_count?: number // Prompt 133: NaN / +-Inf pixels inside the region (float images), excluded from the measurement
  group_name?: string | null // schema v35 (Prompt 305, RS-1): the replicate group (Signal only); NULL = not in the statistics
}

export interface QuantMeasurement {
  rawIntegratedDensity: number
  pixelCount: number
  meanPerPixel: number
  nonFiniteCount: number // Prompt 133: NaN / +-Inf pixels inside the region that were EXCLUDED (not counted in pixelCount); 0 for integer images
}

export interface QuantProfiles {
  alongLength: number[]
  acrossWidth: number[]
}

// §8.9.7 — what the results table renders.
// rev 169: added pixelCount (the Area column — measured pixel count, not a geometric area from
// the shape's bounds). Background rows no longer report null/null for the value columns — see
// quantificationRepository.ts's getQuantResults for the exact rev-169 Background-row values.
// rev 170: added meanPerPixel — fixes the "background hatch one refresh behind" bug (spec.md's
// rev-170 summary) by serving the mean from the RECOMPUTED result row instead of making the
// Inspector read the pre-recompute cached column off a parallel list() call.
export interface QuantResultRow {
  regionId: string
  entryLabel: string // "1" | "BG (C1)" | "BG"
  role: QuantRole
  channelLabel: string | null // null => omit the Channel column entirely
  pixelCount: number | null
  nonFiniteCount?: number // Prompt 133: present only when > 0
  rawIntegratedDensity: number | null
  meanPerPixel: number | null
  backgroundSubtractedValue: number | null
  // §8.9.12 (rev 194) — present on EVERY row only when the open image's set has a loading-control
  // channel; absent otherwise (the table is then exactly as before). Computed, never stored.
  normalisation?: QuantNormalisationCell
  // §8.9.14 — 0-1 min-max columns over this channel's Signal rows; present on every row, computed on read, never stored.
  scaled?: QuantScaledCell
  // Prompt 305 (RS-1): the Signal entry's replicate group (null / absent = none); Background rows never carry one
  groupName?: string | null
}

// Prompt 305 (RS-1 / RS-2): suggestions for `Set group…` and the blots `Add another blot…` can pool
export interface QuantGroupSuggestions {
  image: string[] // group names already used on this image (first spelling, in entry order)
  library: string[] // every other group name in the library (case-insensitive unique, sorted)
}
export interface QuantifiedImage {
  imageId: string
  name: string
  signalCount: number
  groupedCount: number // Signal entries with a group name
}

// §8.9.14 — `Scaled BS (0-1)` / `Scaled Normalised (0-1)`. `null` = `—`; the reason (when the whole column cannot be scaled) is the hover.
export interface QuantScaledCell {
  backgroundSubtracted: number | null
  backgroundSubtractedReason: string | null
  normalised: number | null
  normalisedReason: string | null
}

export interface QuantNormalisationCell {
  controlValue: number | null
  normalised: number | null
  // Hover text when the cells show `—`.
  reason: string | null
}

// §8.9.12 — setQuantControl's result. `replacedImageId` is the channel that stopped being the control
// (ticking a second channel replaces the first, one undo step).
export type QuantControlResult =
  | { ok: true; changed: boolean; replacedImageId: string | null }
  | { ok: false; error: string }

// Repository/IPC create-call shape. Added alongside quantificationRepository.ts (Task 2) —
// everything else in this file is the Task 1 pinned contract and stays exactly as written there.
// `geometry` (not a pre-stringified `geometryJson`), matching CreateAnnotationInput's own
// convention (annotationTypes.ts) and Q-CANVAS's already-landed useQuantificationRegions.ts hook,
// which calls quantApi().create({ imageId, role, tool, geometry }). The repository stringifies it
// at the insert site, same as createAnnotation does.
export interface QuantRegionDraft {
  tool: AnnotationTool
  geometry: AnnotationGeometry
}

export interface CreateQuantRegionInput {
  imageId: string
  role: QuantRole
  tool: AnnotationTool
  geometry: AnnotationGeometry
}

// §8.9.4 — what create/setRole return when their write may have replaced an existing Background
// region for the channel; null when nothing was replaced. Lets the caller show "Replaced
// background for C2" straight from the call's own return value (plan doc `## Amendments`, A3) —
// do NOT derive this by diffing list() before/after.
export interface QuantRegionWriteResult {
  region: QuantRegionRow
  replacedBackgroundRegion: QuantRegionRow | null
}

// The primer's pinned contract (3), as a named type — matches
// useQuantificationRegions.ts's own local mirror of this shape exactly (that hook's comment
// explains why it couldn't import this directly: this file didn't exist yet when Q-CANVAS wrote
// it). window.api.quantification narrows to this once env.d.ts picks it up.
// AMENDED 2026-09-22 (`## Amendments`, A3): create/setRole widened from QuantRegionRow/void to
// QuantRegionWriteResult.
// AMENDED 2026-09-23 (second revision, contracts 3+/3++): added profilesForGeometry (live-drag
// plots against uncommitted geometry, no DB read/write) and reorder (rev 168 positional entry
// numbering — rewrites entry_number to match the given Signal-region order, one mutateMany/undo).
// AMENDED 2026-09-23 (fourth revision, rev 170): added deleteMany — bulk delete for a multi-row
// selection, one mutateMany/one undo, same positional-renumbering guarantee as delete().
export interface QuantificationApi {
  list(imageId: string): Promise<QuantRegionRow[]>
  // §8.3 rev 199 — number of stored regions on an image (cheap; drives the Quantify button's dotted outline).
  count(imageId: string): Promise<number>
  create(input: CreateQuantRegionInput): Promise<QuantRegionWriteResult>
  // §8.9.14 — several Signal regions in ONE undo step, numbered as the next consecutive Entry numbers in the given order.
  createMany(imageId: string, regions: QuantRegionDraft[]): Promise<QuantRegionRow[]>
  updateGeometry(id: string, geometryJson: string): Promise<void>
  // §8.9.15 - several regions moved in ONE undo step (group drag / nudge); a repeated `mergeKey` within ~1 s folds into the previous step.
  moveMany(moves: Array<{ id: string; geometryJson: string }>, mergeKey?: string): Promise<void>
  setRole(id: string, role: QuantRole): Promise<QuantRegionWriteResult>
  delete(id: string): Promise<void>
  deleteMany(ids: string[]): Promise<void>
  results(imageId: string): Promise<QuantResultRow[]>
  profiles(regionId: string): Promise<QuantProfiles>
  profilesForGeometry(imageId: string, tool: AnnotationTool, geometry: AnnotationGeometry): Promise<QuantProfiles>
  reorder(imageId: string, orderedSignalRegionIds: string[]): Promise<void>
  // Prompt 305 (RS-1): set (or clear with null / '') the group of several Signal entries, ONE undo step (`Set group`)
  setGroup(regionIds: string[], groupName: string | null): Promise<void>
  groupSuggestions(imageId: string): Promise<QuantGroupSuggestions>
  // RS-2: the images of the library that have Signal entries (for `Add another blot…`)
  quantifiedImages(): Promise<QuantifiedImage[]>
  // RS-2 / RS-3: the statistics over the given images' grouped entries (each value / the control group's mean on the same image when controlGroup is set)
  statistics(imageIds: string[], controlGroup: string | null): Promise<QuantStatistics>
  // Prompt 168 (spec 10C RP-13) - Explore measurement in a review package: the SAME results / profiles computed over an in-memory region set and
  // in-memory absorbance / loading-control choices. Read-only: nothing is read from or written to the regions' cached columns for explored rows.
  resultsExplored(imageId: string, state: QuantExploreState): Promise<QuantResultRow[]>
  profilesExplored(imageId: string, tool: AnnotationTool, geometry: AnnotationGeometry, quantInverted: boolean): Promise<QuantProfiles>
}

// Prompt 168 (RP-13) - what Explore measurement overrides; anything not listed is the author's stored state.
export interface QuantExploreState {
  regions: Record<string, QuantRegionRow[]> // image id -> the explored region set (edited / new rows carry results_stale = 1 and empty cached values)
  quantInverted: Record<string, boolean> // image id -> the explored per-channel absorbance (quantification invert)
  control: Record<string, string | null> // image set id -> the explored loading-control channel (null = none)
}
