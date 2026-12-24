import type { OrientationRequest } from './imageOrientation'

// Set membership keeps these dense as C1..Cn; the panel may offer a smaller convenience list,
// but persisted sets are not capped at four members.
import type { QuantControlResult } from './quantificationTypes'
import type { DetectorClippingSummary } from './detectorClipping'
export type ChannelSlot = `C${number}`

// Full `images` row (§4) — distinct from the trimmed, LEFT-JOIN-enriched fields on
// FilesystemItemRow (Prompt 5): this is fetched per-image, on demand, only for whichever one is
// currently open, not for every row in the tree listing.
export interface ImageRow {
  id: string
  duplicate_of_image_id?: string | null // Prompt 302 (DU-3, schema v34): the image this copy was made from
  mime_type: string
  original_filename: string
  pixel_width: number
  pixel_height: number
  file_size_bytes: number
  content_hash: string
  gamma: number
  contrast: number
  brightness: number
  inverted: 0 | 1
  resolution_x: number | null
  resolution_y: number | null
  resolution_units: 'px_per_unit' | 'unit_per_px' | null
  resolution_unit_name: string | null
  image_set_id: string | null
  channel_color: string | null
  channel_slot: ChannelSlot | null
  channel_tint_off: 0 | 1
  channel_title: string | null
  rotation_deg: number
  uploaded_at: string
  last_edited_at: string
  // rev 166, §8.9.3 — per-channel quantification absorbance/invert. NOT images.inverted (above),
  // which is display-only.
  quant_inverted: 0 | 1
  // rev 173/174, §8.7.1 — mirror * 4 + quarterTurns; pixel_width/height above are the ORIENTED size.
  orientation: number
  // rev 194, §8.9.12 — this channel is its image set's loading control (one per set; cleared on leaving the set).
  quant_is_control: 0 | 1
  // rev 234, §8.2.5.3, schema v24 - float images. pixel_format NULL = not a TIFF / unknown; display_min / display_max NULL = the default window.
  pixel_format: 'uchar' | 'ushort' | 'float' | null
  display_min: number | null
  display_max: number | null
  // rev 241, §6B.1, schema v26 - stored but NOT read by any render path until Prompt 133.
  display_gamma: number
  nominal_max: number | null
  saturation_value: number | null
  instrument_min: number | null
  instrument_max: number | null
  // rev 241, schema v27: 1 = final, 0 = the phase-2 migration of the old gamma / contrast / brightness is pending, 2 = changed by it (the panel shows the one-time notice)
  display_migrated: number
  // rev 234, §8.2.5.6, schema v25 - the instrument acquisition this image came from (all NULL for an ordinary import).
  acquisition_id: string | null
  channel_raw_label: string | null
  channel_excitation_nm: number | null
  channel_emission_nm: number | null
  acq_settings_text: string | null
}

// §8.2.5.3 - what the Adjustments panel shows for a FLOAT image (null for any other image). Values are raw instrument units.
export interface DisplayWindowInfo {
  min: number // the effective black point
  max: number // the effective white point
  defaultMin: number // what Reset restores (0.1 / 99.9 percentiles of the data)
  defaultMax: number
  dataMin: number
  dataMax: number
}

// §6.7 Set Image Resolution modal write shape.
export interface ResolutionUpdate {
  resolutionX: number
  resolutionY: number
  resolutionUnits: 'px_per_unit' | 'unit_per_px'
  resolutionUnitName: string
}

export interface ImagesApi {
  get(id: string): Promise<ImageRow | undefined>
  // Prompt 302 (DU-2): `Duplicate image` for each id (one undo step); DU-3: the record behind `Copy of "<name>"` (name null = the original is deleted; null = not a copy)
  duplicate(ids: string[]): Promise<{ copies: Array<{ sourceId: string; copyId: string; name: string }>; failed: Array<{ sourceId: string; reason: string }>; storage: Array<'linked' | 'copied'> }>
  duplicateOf(id: string): Promise<{ imageId: string | null; name: string | null } | null>
  // `orientation` omitted = the image's current orientation (§8.7.1); a lock snapshot passes its own.
  getDisplayImage(id: string, orientation?: number): Promise<string>
  // §6.6 — the editor rendering path's own rendition (preview.jpg), distinct from getDisplayImage's display.jpg.
  getPreviewImage(id: string, orientation?: number): Promise<string>
  // §6.6's export path (renderFigureCellFrameForExport) — unexercised until §10.9 is built.
  getOriginalImage(id: string, orientation?: number): Promise<string>
  // §6B.2 / §6B.7 (Prompt 133): one undoable write of Min / Max / Gamma (and optionally Invert); Reset = full data range, gamma 1, not inverted.
  updateDisplay(id: string, update: { min: number; max: number; gamma: number; inverted?: boolean }): Promise<void>
  resetDisplay(id: string): Promise<void>
  // Prompt 178 (LK-1 / LK-2): what locked figures freeze on this image - per crop on it, its display, its quantification and its set's control toggle. null =
  // editable; otherwise the tooltip `Used in locked figure "Fig 2"` (`and N more`).
  locks(id: string): Promise<{ crops: Record<string, string>; display: string | null; quant: string | null; quantControl: string | null }>
  // §6B.9: dismiss the one-time "display updated" notice (display_migrated 2 -> 1); not an edit, not undoable.
  dismissMigrationNotice(id: string): Promise<void>
  // The canvas's live source: the working picture at native depth (the renderer applies the transfer itself on every drag frame).
  getNativeDisplay(id: string, source: 'display' | 'preview', orientation?: number): Promise<NativeDisplayBuffer>
  // The tone-mapped 8-bit PNG (preview resolution or full) through the stored numbers, or through `override` (a locked figure's snapshot).
  getToneMapped(id: string, source: 'preview' | 'full', orientation?: number, override?: DisplayNumbers | null): Promise<string>
  // rev 241, §6B.1: the image's statistics (histogram as a number array); computed lazily when missing or stale.
  getStats(id: string): Promise<ImageStatsDto>
  // Prompt 301 (DC-1): detector-level clipping counted on the full-resolution samples in main (kind stated / file-max / plateau / none)
  detectorClipping(id: string): Promise<DetectorClippingSummary>
  // the overlay's mask on the canvas's working grid (1 = a clipped full-resolution pixel falls in that grid pixel); null = nothing clipped
  detectorClippingMask(id: string, gridWidth: number, gridHeight: number): Promise<Uint8Array | null>
  // DC-5: clipped full-resolution pixels per quantification region (region id -> count)
  detectorClippedPerRegion(id: string): Promise<Record<string, number>>
  updateResolution(id: string, values: ResolutionUpdate): Promise<void>
  // rev 166, §8.9.3 — per-channel quantification invert; independent of updateAdjustments'
  // display-only `inverted` flag above.
  setQuantInverted(id: string, inverted: boolean): Promise<void>
  // rev 194, §8.9.12 — mark / unmark this set channel as the set's loading control (one per set; one undo step).
  setQuantControl(id: string, on: boolean): Promise<QuantControlResult>
  // §8.7.1 — rotate/flip/reset exactly these images (or, with wholeSet, every member of their sets), one undo step.
  applyOrientation(ids: string[], op: OrientationRequest, wholeSet?: boolean): Promise<boolean>
  // §8.7.1 — number of distinct crops used by figure cells that a flip would mirror.
  countFlipFigureCrops(ids: string[], op: OrientationRequest, wholeSet?: boolean): Promise<number>
}

// §6B.1 (Prompt 132): what images:getStats returns.
export interface ImageStatsDto {
  imageId: string
  sourceHash: string
  dataMin: number
  dataMax: number
  histLo: number
  histHi: number
  histBins: number[]
  pct: Record<string, number>
  nPixels: number
  nAtSaturation: number | null
  nNonFinite: number // float: NaN / +-Inf samples (excluded from the statistics, shown black)
}

// §6B.7 (Prompt 133): the canvas's live source - the working picture at NATIVE depth (the renderer applies the transfer itself).
export interface NativeDisplayBuffer {
  format: 'uchar' | 'ushort' | 'float'
  width: number
  height: number
  channels: 1 | 3
  data: Uint8Array | Uint16Array | Float32Array
}
// The four stored display numbers (raw pixel units), as the renderer sends them.
export interface DisplayNumbers {
  min: number
  max: number
  gamma: number
  inverted: boolean
}
