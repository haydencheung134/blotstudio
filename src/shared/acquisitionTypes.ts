// §8.2.5.2 (rev 234, Prompt 118) - an instrument ACQUISITION: several channel images that belong together, plus metadata. Instrument-agnostic: each
// reader (LI-COR zip, folder of channel TIFFs, ...) only has to produce an AcquisitionDescriptor; commitAcquisition turns it into images + image sets.
// Pure types, shared by main (commit, IPC validation) and the renderer (the import preview card, Prompts 119/120).

import type { AcquisitionInfo } from './acquisitionInfo'

// 'typhoon-gel' / 'biorad-1sc': a single file read by a registered instrument format (§8.2.6). `acquisitions.source_kind` is free text, so no schema change.
export type AcquisitionSourceKind = 'licor-zip' | 'channel-folder' | 'typhoon-gel' | 'typhoon-img' | 'biorad-1sc' | 'biorad-scn'
export type AcquisitionChannelKind = 'fluorescence' | 'chemi' | 'epi' | 'rgb' | 'unknown'

export interface AcquisitionInstrument {
  vendor: string | null
  model: string | null
  name: string | null // serial-like instrument name
  softwareVersion: string | null
  firmwareVersion: string | null
}

export interface AcquisitionAreaMm {
  x: number
  y: number
  w: number
  h: number
}

export interface AcquisitionChannelDescriptor {
  // Where the member's BYTES are on disk right now (a loose file, or a zip member the reader extracted to its own temp folder). Read, hashed and
  // copied byte-for-byte to assets/originals/<imageId>.<ext>; never trusted beyond "a readable file whose magic bytes say it is an image".
  memberPath: string
  label: string // friendly: "700"
  rawLabel: string // "685Ex-720Em"
  kind: AcquisitionChannelKind
  wavelengthEx?: number
  wavelengthEm?: number
  // §8.2.5.5 precedence inputs: the instrument's own colour word (`imageDisplayMode`: Red, Green, Blue, BlackOnWhite, WhiteOnBlack ...) and the
  // `_ChannelSettings` R,G,B hint. `colorHint` is a colour the reader already resolved and takes precedence over both.
  imageDisplayMode?: string | null
  settingsRgb?: readonly [number, number, number] | null
  colorHint: string | null // '#rrggbb'
  // The instrument's own display window for this channel (LI-COR lutMinVal / lutMaxVal); becomes images.display_min / display_max (float images).
  displayWindow: { min: number; max: number } | null
  acqSettingsText?: string // verbatim line(s) for the Inspector
  // §8.2.6 (Prompt 130): set ONLY by a main-process format reader; the original is decoded by that registered format (float cache). Never accepted from the renderer.
  formatId?: string
  // Prompt 139: set ONLY by a main-process format reader for one channel of a multi-channel container (a .mscn): the zero-based index. Never accepted from the renderer.
  formatChannelIndex?: number
  // Prompt 158 (iBright): set ONLY by a main-process reader: store the pixel size the file's TIFF tags 282 / 283 / 296 state, also for a 16-bit / 8-bit file (today only
  // float TIFFs read them). Never accepted from the renderer (acquisitionValidate rebuilds every channel field by field).
  tiffResolution?: boolean
}

export interface AcquisitionScanArea {
  name: string // e.g. "0012604_01"
  comment: string | null // Remarks / scanComment
  areaMm: AcquisitionAreaMm | null
  channels: AcquisitionChannelDescriptor[] // acquisition order = ChannelNames order = slot order
  // the verbatim _acq.txt (or null); stored on the acquisitions row
  rawMetadataText?: string | null
  // this scan area's own acquisition time (ISO-8601 with offset); falls back to the descriptor's `acquiredAt`
  acquiredAt?: string | null
}

export interface AcquisitionDescriptor {
  // Prompt 140: the Empiria Studio sidecar kinds (`lane`, `shape`, `west`) found beside CLx channels and NOT imported; shown in one muted preview line
  analysisNames?: string[]
  sourceKind: AcquisitionSourceKind
  // The zip / folder the user dropped: provenance only, NOT copied or stored.
  source: { path: string; name: string; sha256: string | null; sizeBytes: number | null }
  instrument: AcquisitionInstrument | null
  acquiredAt: string | null // ISO-8601 with offset
  user: string | null
  comment: string | null
  warnings: string[]
  // Prompt 146 (IM-2): informational facts, shown only inside the card's full-details disclosure (not validated / stored)
  notes?: string[]
  scanAreas: AcquisitionScanArea[]
}

// `skip`: ignore this member if the library already has it. `use-existing`: the library's copy stands in for it (it still counts toward forming a set).
// `copy` (Prompt 302, DU-1 `Import as a copy`): a NEW image `<name> (copy)` that shares the live image's stored original (duplicate_of_image_id = that image); the live image is not moved.
export type AcquisitionDuplicateResolution = 'skip' | 'use-existing' | 'copy'

export interface AcquisitionChannelChoice {
  include: boolean // a NEW member is imported only when true
  duplicate: AcquisitionDuplicateResolution // what to do when the member's bytes are already in the library
}

export interface AcquisitionChoices {
  // scanAreas[i].channels[j] answers descriptor.scanAreas[i].channels[j]; a missing entry means { include: true, duplicate: 'use-existing' }
  scanAreas: Array<{ channels: AcquisitionChannelChoice[] }>
}

export interface AcquisitionMemberOutcome {
  scanArea: string
  label: string
  memberPath: string
  imageId: string | null
  status: 'created' | 'reused' | 'skipped'
  reason: string | null
}

export interface CommitAcquisitionResult {
  ok: boolean
  error?: string
  createdImageIds: string[]
  createdSetIds: string[]
  acquisitionIds: string[]
  // existing images that were pulled into a NEW set formed by this commit (they were standalone before)
  joinedExistingImageIds: string[]
  members: AcquisitionMemberOutcome[]
  skippedCount: number
  // nothing at all was created or changed
  nothingNew: boolean
  failed: Array<{ path: string; reason: string }>
}

// The renderer-facing surface of `acquisition:commit` (window.api.acquisition). One undo step for the whole acquisition.
export interface AcquisitionApi {
  commit(descriptor: AcquisitionDescriptor, choices: AcquisitionChoices, parentId: string | null): Promise<CommitAcquisitionResult>
  // Prompt 119: an acquisition inside a zip - re-read by the main process, extracted to its own temp folder, committed as ONE undo step
  commitZip(zipPath: string, choices: AcquisitionChoices, parentId: string | null): Promise<CommitAcquisitionResult>
  // Prompt 120: a folder of channel TIFFs. analyseFolder: 'acquisition' (grouped: one set), 'separate' (not grouped; the card says why) or 'none' (< 2 TIFFs:
  // the ordinary folder import applies). commitFolder commits the grouped folder as ONE undo step.
  analyseFolder(folderPath: string): Promise<FolderAcquisitionAnalysis>
  commitFolder(folderPath: string, choices: AcquisitionChoices, parentId: string | null): Promise<CommitAcquisitionResult>
  // Prompt 130: ONE file read by a registered instrument format (e.g. a Typhoon .gel); only offered while `Experimental instrument formats` is on.
  commitFile(filePath: string, choices: AcquisitionChoices, parentId: string | null): Promise<CommitAcquisitionResult>
  // Prompt 120: the Inspector's `Acquisition` section (null = nothing to show)
  getInfo(imageId: string): Promise<AcquisitionInfo | null>
}

export type FolderAcquisitionAnalysis = { kind: 'acquisition'; preview: AcquisitionPreview } | { kind: 'separate'; preview: AcquisitionPreview } | { kind: 'none' }

// ---------- the import PREVIEW card (Prompt 119) ----------
// What the main process tells the renderer about an acquisition it found (a zip), before anything is imported. `memberPath` inside `descriptor` is the
// entry name inside the zip (NOT a disk path): the renderer never sees or sends a temp path; `acquisition:commitZip` re-reads the zip itself.
export interface AcquisitionPreviewChannel {
  label: string
  rawLabel: string
  fileName: string
  sizeBytes: number
  sha256: string
  color: string | null // the default channel colour it will get (§8.2.5.5)
  // 'new' = not in the library; 'existing' = the library already holds these exact bytes (member SHA-256)
  // IM-4 (Prompt 154): 'binned' = the bytes are held ONLY by the Recycle Bin (a deleted image, set or folder): importable as new (the default) or restorable
  status: 'new' | 'existing' | 'binned'
  existingImageId: string | null
  existingName: string | null
  existingSetName: string | null // the image set it already belongs to (it will NOT be moved)
  // status 'binned' only: the Recycle Bin entry that hides the old copy (what `Restore` brings back)
  binned?: { hiderId: string; hiderName: string; hiderType: string }
}

export interface AcquisitionPreviewArea {
  name: string
  comment: string | null
  acquiredAt: string | null
  areaMm: AcquisitionAreaMm | null
  // Prompt 146: the full instrument text of this scan area (shown collapsed under `Show all scan details`)
  detailsText?: string | null
  channels: AcquisitionPreviewChannel[]
}

export interface AcquisitionPreview {
  sourcePath: string
  sourceName: string // "<name>.zip"
  sourceKind: AcquisitionSourceKind
  instrument: AcquisitionInstrument | null
  user: string | null
  acquiredAt: string | null
  warnings: string[]
  // Prompt 146 (IM-2): informational facts - listed only inside the details disclosure
  notes?: string[]
  areas: AcquisitionPreviewArea[]
  // Prompt 120: set when a FOLDER of TIFFs did not pass the same-stem rule. The card then lists the files and says why; Import brings them in as separate images.
  separateReason?: string
  // §8.2.6 (Prompt 130): the file is read by an instrument format whose confidence is below CONFIRMED; the card says `Unconfirmed format`.
  unconfirmedFormat?: boolean
  formatLabel?: string
  // Prompt 137: one descriptive line for a registered format (`Typhoon image - Cy2 - 1250 x 1000 @ 100 um - 1 image`)
  summaryLine?: string
  // Prompt 140: `Analysis files not imported: lane, shape, west`
  analysisNote?: string
}

// What committing one scan area WOULD do, given the user's ticks (`ticked[i]` for channel i; an existing channel's tick is irrelevant: it cannot be
// imported again and still counts toward forming a set unless it already lives in another set). Pure: the card shows this text and the tests pin it.
export interface AreaOutcome {
  newImages: number
  joinedExisting: number
  alreadyInSet: number // existing members in another set: skipped, not moved
  creates: 'set' | 'image' | 'nothing'
}

// `copies[i]` (Prompt 302): an EXISTING row ticked `Import as a copy` becomes a new image instead of standing in (or being skipped)
export function describeAreaOutcome(area: AcquisitionPreviewArea, ticked: readonly boolean[], copies: readonly boolean[] = []): AreaOutcome {
  let newImages = 0
  let joinedExisting = 0
  let alreadyInSet = 0
  area.channels.forEach((channel, i) => {
    if (channel.status === 'new' || channel.status === 'binned') {
      if (ticked[i]) newImages++
    } else if (copies[i] === true) newImages++
    else if (channel.existingSetName !== null) alreadyInSet++
    else joinedExisting++
  })
  const resulting = newImages + joinedExisting
  const creates = resulting >= 2 ? 'set' : newImages === 1 ? 'image' : 'nothing'
  return { newImages, joinedExisting, alreadyInSet, creates }
}

// The toast shown after an acquisition import (pure so the verify script pins the wording).
export function acquisitionToast(zipName: string, result: CommitAcquisitionResult): { message: string; variant: 'info' | 'error' } {
  if (!result.ok) return { message: result.error ?? `${zipName} could not be imported.`, variant: 'error' }
  const duplicates = result.skippedCount > 0 ? ` ${result.skippedCount} already in the library ${result.skippedCount === 1 ? 'was' : 'were'} skipped.` : ''
  if (result.nothingNew) return { message: `Nothing new in ${zipName}.${duplicates}`, variant: 'info' }
  const images = result.createdImageIds.length
  const sets = result.createdSetIds.length
  const failed = result.failed.length > 0 ? ` ${result.failed.length} failed to import.` : ''
  return {
    message: `Imported ${images} ${images === 1 ? 'image' : 'images'} in ${sets} ${sets === 1 ? 'set' : 'sets'} from ${zipName}.${duplicates}${failed}`,
    variant: result.failed.length > 0 ? 'error' : 'info'
  }
}
