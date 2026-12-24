import type { AntibodyField, AntibodyRecord, AntibodySuggestion } from './antibodyTypes'

export type AnnotationTool = 'lineCrop' | 'twoLineRect' | 'rectangle'

// §8.4: the MW-mark tool participates in the same one-tool-at-a-time exclusivity as the three
// crop tools (§8.3), but a mark is a point, not a shape, and `mw_marks` has no `tool` column —
// so this is a separate, wider union for UI tool-selection state only, not a replacement for
// AnnotationTool (which still means specifically "which shape an annotations row was drawn
// with," e.g. CreateAnnotationInput.tool below, and must never accept 'mwMark').
// §8.9.6: quantification regions are drawn with the same three crop gestures but are a wholly
// separate entity/table (§8.9.5) — 'quantify' joins this union the same way 'mwMark'/'mwLadder'
// did, never AnnotationTool (a quantification_regions row's own `tool` column still reuses
// AnnotationTool's three shape values, same as annotations.tool, but the MODE selector here is a
// distinct concept from either).
export type ActiveTool = AnnotationTool | 'mwMark' | 'mwLadder' | 'quantify'

export interface Point {
  x: number
  y: number
}

// §5.1 rev 3: lineCrop and twoLineRect now share the exact same geometry shape — a true
// rectangle's centreline (leftPoint/rightPoint) plus a uniform perpendicular half-thickness.
// Neither tool can taper or skew anymore. Kept as two distinct type names (rather than collapsing
// callers onto one shared name) since they still read differently at call sites tied to a
// specific tool, but both alias the identical shape — the discriminant is always `tool`, on the
// annotation itself, never the geometry's own field set.
export interface RectilinearCropGeometry {
  leftPoint: Point
  rightPoint: Point
  halfWidth: number
}

export type LineCropGeometry = RectilinearCropGeometry
export type TwoLineRectGeometry = RectilinearCropGeometry

export interface RectangleGeometry {
  x: number
  y: number
  width: number
  height: number
  rotationDeg: number
}

export type AnnotationGeometry = LineCropGeometry | RectangleGeometry | TwoLineRectGeometry

export interface AnnotationRow {
  id: string
  image_id: string
  name: string
  entry_name: string
  protein_name: string
  tool: AnnotationTool
  geometry_json: string
  replicate_group_id: string | null
  is_loading_control: 0 | 1
  linked_loading_control_id: string | null
  expected_mw_kda: number | null
  is_locked: 0 | 1
  notes: string
  // rev 7, §8.5: groups this annotation with its geometry-synced siblings on other channels of
  // the same image set. NULL = not linked (today's default, unchanged behaviour).
  linked_group_id: string | null
  is_orphaned: 0 | 1
  created_at: string
  last_edited_at: string
}

export interface AnnotationWithTags extends AnnotationRow {
  tags: Array<{ id: string; name: string }>
  antibody: AntibodyRecord | null // Prompt 191 (AB-1): the crop's antibody record, null when it has none
  is_hidden_on_current_image: boolean
}

export interface CreateAnnotationInput {
  imageId: string
  // When a set has channel chips selected, a draw creates one region with one row per selected
  // channel. The main-process repository keeps only members of imageId's set.
  targetImageIds?: string[]
  tool: AnnotationTool
  geometry: AnnotationGeometry
}

export interface AnnotationUpdate {
  geometry?: AnnotationGeometry
  entryName?: string
  proteinName?: string
  notes?: string
  isLocked?: boolean
}

export interface RegionChannelMember {
  imageId: string
  channelSlot: string
  annotationId: string | null
}

export interface AnnotationApi {
  list(imageId: string): Promise<AnnotationWithTags[]>
  // §5.3/§8.4/§8.5 — every annotation visible to imageId for MW-mark connector purposes,
  // including other members of the same image set. Distinct from `list` above, which stays
  // scoped to exactly one image_id for the crop-tool canvas/inspector.
  listVisibleToImage(imageId: string): Promise<AnnotationRow[]>
  create(input: CreateAnnotationInput): Promise<AnnotationRow>
  update(id: string, update: AnnotationUpdate): Promise<void>
  delete(id: string): Promise<void>
  // §8.3/§8.4 — crop and MW-mark selections delete together as one undoable command.
  deleteSelection(annotationIds: string[], markIds: string[]): Promise<void>
  toggleHiddenOnChannel(annotationId: string, imageId: string): Promise<void>
  figureCellRefCount(id: string): Promise<number>
  duplicate(id: string, geometry: AnnotationGeometry): Promise<AnnotationRow>
  // Prompt 178 (LK-1): `Make a copy` - forks a locked crop's region at the dragged geometry; the original stays. One undo step.
  makeCopy(id: string, geometry: AnnotationGeometry): Promise<{ id: string; name: string }>
  paste(imageId: string, sourceId: string, geometry: AnnotationGeometry): Promise<AnnotationRow>
  tags(query: string): Promise<Array<{ id: string; name: string }>>
  addTag(annotationId: string, name: string): Promise<void>
  removeTag(annotationId: string, tagId: string): Promise<void>
  // Prompt 134 (R8): 'raw' keeps the native values + the four display numbers (default); 'bake' writes the displayed 8-bit picture and the new image starts at its full data range, gamma 1.
  saveAsNewImage(id: string, mode?: SaveAsNewImageMode): Promise<{ id: string; name: string } | undefined>
  copyAsImage(id: string): Promise<void>
  regionChannels(annotationId: string): Promise<RegionChannelMember[]>
  listOrphanedForSet(setId: string): Promise<AnnotationRow[]>
  setChannelMembership(annotationId: string, targetImageId: string, applied: boolean): Promise<AnnotationRow | undefined>
  // Prompt 191 (AB-1, AB-3): the crop's antibody record (one undo step; four empty fields remove it) and the suggestions for a field (earlier entries, then the catalogue; up to 5)
  setAntibody(annotationId: string, record: Partial<AntibodyRecord>): Promise<void>
  antibodySuggest(field: AntibodyField, text: string, antibody: string): Promise<AntibodySuggestion[]>
}

// Prompt 134 (R8): the two Save as New Image modes. The last choice is remembered in the app settings (`saveAsNewImageMode`).
export type SaveAsNewImageMode = 'raw' | 'bake'
export const DEFAULT_SAVE_AS_NEW_IMAGE_MODE: SaveAsNewImageMode = 'raw'
export function normalizeSaveAsNewImageMode(value: unknown): SaveAsNewImageMode {
  return value === 'bake' ? 'bake' : 'raw'
}
