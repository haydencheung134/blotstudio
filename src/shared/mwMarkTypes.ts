import type { Point } from './annotationTypes'
import type { MwUnit } from './mwUnits'

// §8.4 — mirrors mw_marks (schema.ts). No `tool` column (a mark is always a point, unlike
// annotations) and no tags/notes — a mark's only editable fields are its value (with its unit) and its
// label's drag offset.
export interface MwMarkRow {
  id: string
  image_id: string
  position_x: number
  position_y: number
  value_kda: number | null // the number in `value_unit` (the column keeps its first name); `kb`: the number in bp (Prompt 335, UN-2)
  value_unit: MwUnit // Prompt 333 (LD-6, v36)
  label_offset_x: number
  label_offset_y: number
  // §8.4/§8.5: 1 follows automatic channel-local crop attachment; 0 keeps only explicit links.
  auto_attach: 0 | 1
  // rev 7, §8.5: same convention as annotations.linked_group_id, independent namespace.
  linked_group_id: string | null
  attached_annotation_ids: string[]
}

export interface CreateMwMarkInput {
  imageId: string
  position: Point
  annotationIds?: string[]
  // §8.4.3: ladder placement supplies the source channel's value atomically with creation so
  // the whole click remains one mutateMany()/undo command. Omitted by the standalone tool.
  valueKda?: number | null
  valueUnit?: MwUnit // absent = kDa
}

export interface MwMarkApi {
  list(imageId: string): Promise<MwMarkRow[]>
  create(input: CreateMwMarkInput): Promise<MwMarkRow>
  updateValue(id: string, valueKda: number | null, valueUnit?: MwUnit): Promise<void>
  // Prompt 335 (UN-4): show every mark of the image (and of the images linked to it) in `unit`, one undo step; rejects with `This image has <unit> marks` when it cannot be chosen
  setImageUnit(imageId: string, unit: MwUnit): Promise<void>
  updatePosition(id: string, positionX: number, positionY: number): Promise<void>
  updateLabelOffset(id: string, offsetX: number, offsetY: number): Promise<void>
  delete(id: string): Promise<void>
  // §8.4's marquee multi-select delete — one undo step regardless of count.
  deleteMany(ids: string[]): Promise<void>
  // §8.5 — multi-channel MW-mark linking. sourceMarkIds plural: §8.4's marquee multi-select
  // batches every selected mark into one call/one undo step.
  applyToChannels(sourceMarkIds: string[], targetImageIds: string[]): Promise<void>
  setChannelMembership(sourceMarkIds: string[], targetImageId: string, applied: boolean): Promise<void>
  unlinkFromGroup(id: string): Promise<void>
  getLinkedSiblingImageIds(sourceMarkIds: string[]): Promise<string[]>
  attachToCrop(markIds: string[], annotationId: string): Promise<void>
  bindToCrops(markIds: string[], annotationIds: string[]): Promise<void>
  unbind(markIds: string[]): Promise<void>
}
