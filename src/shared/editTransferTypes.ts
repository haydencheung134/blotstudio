// §8.3.4.1 — the snapshot a `Copy all edits` takes, and the IPC contract for pasting it.
import type { AnnotationGeometry, AnnotationTool } from './annotationTypes'
import type { PlacementMode } from './editTransfer'
import type { MwUnit } from './mwUnits'

export interface SnapshotCrop {
  id: string
  tool: AnnotationTool
  geometry: AnnotationGeometry
  name: string
  entryName: string
  proteinName: string
  notes: string
  replicateGroupId: string | null
  isLoadingControl: 0 | 1
  linkedLoadingControlId: string | null
  expectedMwKda: number | null
  // Region id across channels (image sets only). Fresh ids are made on paste, grouping preserved.
  linkedGroupId: string | null
  tagIds: string[]
  // Prompt 191 (AB-6): the crop's antibody record, carried with the crop (Copy edits / Paste all edits / Replace image); absent or null = none
  antibody?: { antibody: string; productCode: string; dilution: string; supplier: string } | null
  // rev 189: lock state is preserved on the copy, and orphaned carriers (§8.5) are copied too.
  isLocked: 0 | 1
  isOrphaned: 0 | 1
}

export interface SnapshotMwMark {
  id: string
  x: number
  y: number
  valueKda: number | null
  valueUnit?: MwUnit // Prompt 333: absent (edits copied by an older version) = kDa
  labelOffsetX: number
  labelOffsetY: number
  autoAttach: 0 | 1
  linkedGroupId: string | null
  // Crops this mark is attached to; only those in the bundle are re-linked.
  cropIds: string[]
}

export interface SnapshotRegion {
  id: string
  role: 'signal' | 'background'
  tool: AnnotationTool
  geometry: AnnotationGeometry
  entryNumber: number | null
}

// One image (a lone image, or one layer of a set) at the instant of copying. Sizes are the ORIENTED
// size (the space every coordinate is stored in, §8.7.1).
export interface SnapshotImage {
  imageId: string
  name: string
  channelSlot: string | null
  channelLabel: string
  contentHash: string
  pixelWidth: number
  pixelHeight: number
  orientation: number
  adjustments: { gamma: number; contrast: number; brightness: number; inverted: boolean }
  // rev 234, §8.2.5.3: a float source's stored Black / White point (null = not float, or the default window); pasted with `adjustments` onto float targets only.
  displayWindow?: { min: number; max: number } | null
  pixelFormat?: string | null // the source's pixel_format: Min / Max are pasted only onto the same format (Prompt 133; Prompt 134 adds Auto for a different one)
  // rev 189: copied with the quantification regions (it changes measured values).
  quantInverted: boolean
  // rev 189: the set-layer appearance, per layer (never the slot or membership).
  channelTitle: string | null
  channelColor: string | null
  channelTintOff: 0 | 1
  // rev 189: null when the source has none set.
  resolution: { x: number | null; y: number | null; units: 'px_per_unit' | 'unit_per_px' | null; unitName: string | null } | null
  // The image's own tags (filesystem_image_tags), by name.
  tagNames: string[]
  crops: SnapshotCrop[]
  // annotation_hidden_channels rows of this image's crops: the crop is hidden on `imageId`.
  hiddenOn: Array<{ cropId: string; imageId: string }>
  marks: SnapshotMwMark[]
  regions: SnapshotRegion[]
}

export interface EditSnapshot {
  kind: 'image' | 'set'
  sourceId: string
  sourceName: string
  // In channel order for a set.
  images: SnapshotImage[]
}

export interface TransferTargetImage {
  id: string
  channelSlot: string | null
  channelLabel: string
  pixelWidth: number
  pixelHeight: number
  orientation: number
  cropCount: number
  hasBackground: boolean
  quantInverted: boolean
  // Figure cells whose frames a reorientation of this image would rewrite.
  figureCellCount: number
}

export interface TransferTargetInfo {
  kind: 'image' | 'set'
  id: string
  name: string
  // The lone image, or every (non-archived) layer of the set.
  images: TransferTargetImage[]
}

export interface PasteEditsItems {
  crops: boolean
  marks: boolean
  regions: boolean
  adjustments: boolean
  orientation: boolean
  // rev 189 (set paste only): channel_title / channel_color / channel_tint_off of each mapped layer.
  channelAppearance: boolean
  // rev 189: the source's tags are ADDED to the target's (never removed, case-insensitive de-dup).
  imageTags: boolean
  // rev 189: resolution_x/y/units/unit name (scaled with the positions when scaling).
  imageResolution: boolean
}

// rev 189: what happens to the target's Background region when the copied bundle has one too.
export type BackgroundChoice = 'keep' | 'copied'

export interface PasteEditsRequest {
  snapshot: EditSnapshot
  targetId: string
  items: PasteEditsItems
  mode: PlacementMode
  // rev 189 (set paste): source layer id -> target layer id, or null for Skip. Absent = channel order.
  layerMap?: Record<string, string | null>
  // rev 189: default 'keep'.
  backgroundChoice?: BackgroundChoice
}

export type PasteEditsResult =
  // orphansApplied: orphaned carriers pasted onto a lone image as ordinary crops (rev 192);
  // pairedMarks: the target's EXISTING MW marks that gained a link to a pasted crop (rev 192)..
  | { ok: true; crops: number; marks: number; regions: number; orphansApplied: number; pairedMarks: number }
  | { ok: false; error: string }

export interface EditTransferApi {
  // Deep read of the open image's (or set's) edit data; no DB write. Undefined if it does not exist.
  capture(kind: 'image' | 'set', id: string): Promise<EditSnapshot | undefined>
  // The target the dialog describes (undefined when it is archived / gone).
  inspectTarget(id: string): Promise<TransferTargetInfo | undefined>
  // Current content hash of each snapshot image (null = no longer exists), to detect a changed source.
  currentHashes(imageIds: string[]): Promise<Record<string, string | null>>
  // One mutateMany = one undo step.
  paste(request: PasteEditsRequest): Promise<PasteEditsResult>
}
