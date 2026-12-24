// §8.2.6 (rev 240) - the instrument-format registry: the shape of one registered format. A format is a small object: `identify` (cheap: magic bytes and a few
// tags, never a full decode), `describe` (dimensions, pixel format, descriptor fields, nothing decoded) and `decode` (the float values).
// Pure Node (no Electron / sharp) so the decode worker thread and the plain-node verify scripts can use it.
import type { AcquisitionInstrument, AcquisitionSourceKind } from '../../../shared/acquisitionTypes'

// §8.2.6 rule 2. CONFIRMED = decoded a real native file AND matched the vendor's own export of the same scan; REAL-FILE = decoded a real native file, no
// vendor export to compare; SYNTHETIC-ONLY = matches the documented layout using files we built ourselves.
export type FormatConfidence = 'CONFIRMED' | 'REAL-FILE' | 'SYNTHETIC-ONLY'

// Thrown by describe / decode when the file IS this format but cannot be read honestly (an encoding we do not know, a truncated file...). The message is
// shown to the user as the reason; the reader never guesses.
export class FormatRefusal extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'FormatRefusal'
  }
}

export interface FormatResolution {
  x: number
  y: number
  units: 'px_per_unit'
  unitName: 'mm'
}

export interface FormatDescription {
  width: number
  height: number
  pixelFormat: 'float' // every registered format decodes into the float cache
  // only when the file states one that is consistent; otherwise null (never guessed)
  resolution: FormatResolution | null
  instrument: AcquisitionInstrument | null
  // the file's own acquisition time (ISO-8601 with offset) ONLY when the file states it; null otherwise
  acquiredAt: string | null
  // what the file's text fields said, as `Label: value` lines (stored verbatim on the acquisitions row as raw_metadata_text)
  rawMetadataText: string
  // a one-line version for the channel's `acq_settings_text`
  settingsText: string | null
  comment: string | null
  warnings: string[]
  // Prompt 146 (IM-2): facts that need no action (e.g. an unused colour table). Shown only inside the card's `Show all scan details` as `Notes`, never as a warning.
  notes?: string[]
  // A PAIRED format (Typhoon .img + .inf, Prompt 137): the file whose BYTES are the stored original when the user picked another file of the pair (the .img when the .inf was picked).
  memberPath?: string
  // What the instrument says about the one channel (label, kind, excitation, colour). Absent = the file-name defaults of a single-file format.
  channel?: { label: string; rawLabel: string; kind: 'fluorescence' | 'chemi' | 'epi' | 'rgb' | 'unknown'; wavelengthEx?: number; wavelengthEm?: number; colorHint: string | null }
  // one line for the import card, e.g. `Typhoon image - Cy2 - 1250 x 1000 @ 100 um - 1 image`
  summaryLine?: string
  // Prompt 139: for a channel of a multi-channel source, the one line describing the WHOLE source (the card shows it)
  containerSummaryLine?: string
  // Prompt 138: what the instrument states about the detector (a format that knows it): images.saturation_value / images.nominal_max, so the saturation badge and the Auto menu's
  // `Full detector range` work for a float image.
  saturationValue?: number | null
  nominalMax?: number | null
  // Prompt 138: the DISPLAY polarity a format asks for at import (images.inverted). Display only: the stored values are never touched.
  displayInverted?: boolean
}

export interface DecodedFormatImage {
  width: number
  height: number
  data: Float32Array
  nonFinite: number
}

// Prompt 139 (spec 4b): ONE source holding several channels (a Bio-Rad .mscn: colorimetric marker + chemiluminescence). `description` is that channel's own description.
export interface FormatChannel {
  label: string
  kind: 'fluorescence' | 'chemi' | 'epi' | 'rgb' | 'unknown'
  width: number
  height: number
  description: FormatDescription
}

export interface InstrumentFormat {
  id: string // 'typhoon-gel'
  label: string // 'Typhoon / Molecular Dynamics .gel'
  // the file extensions (no dot, lower case) of this format's native files: what the Import strip and the Browse dialog list (Prompt 136). Never hard-coded in the UI.
  extensions: readonly string[]
  sourceKind: AcquisitionSourceKind // acquisitions.source_kind
  confidence: FormatConfidence
  // the `images.mime_type` stored for an original of this format (free text in the schema). Default 'image/tiff' (a format that lives inside a TIFF container).
  storedMimeType?: string
  // true when this file is of the format (cheap; `head` = the first bytes of the file). Never throws.
  identify(filePath: string, head: Buffer): boolean
  // Prompt 137 (paired formats): the OTHER files that belong to the original and are copied beside it as `<imageId>.<ext>` (the Typhoon .inf). Absent = a single-file format.
  companionFiles?(filePath: string): string[]
  // Prompt 139 (spec 4b): the channels of a source that holds several (absent = one channel, today's behaviour). Every channel is its own image; the original is stored once PER
  // channel image (byte-for-byte) beside a `.chan` file holding the channel's index, so `describe` / `decode` of a STORED original know which channel they serve.
  channels?(filePath: string): FormatChannel[]
  decodeChannel?(filePath: string, index: number): DecodedFormatImage
  // Prompt 139 (Typhoon series): the member files (each its own original) of a group the picked file belongs to, in channel order, or null when it is a lone image.
  series?(filePath: string): string[] | null
  // Prompt 139: a key shared by every file of one import group (a Typhoon pair or series), so a batch holding several files of one group produces ONE card; null = ungrouped
  groupKey?(filePath: string): string | null
  // the card line for a series, from the member descriptions
  seriesSummary?(descriptions: FormatDescription[]): string
  describe(filePath: string): FormatDescription
  decode(filePath: string): DecodedFormatImage
}
