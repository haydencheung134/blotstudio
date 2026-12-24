// Prompt 238 (spec Rev 310 IR-3 / IR-13) - what the stored facts of an image say about its SOURCE: a JPEG, a GIF or an SVG drawing is lossy / 256-colour / not a scan;
// a non-raw 8-bit or lossy source cannot show detector saturation (the clipping happened before import). Decided from stored rows only (mime type, original file
// name, pixel format, whether an acquisition record exists), so the passport, the legend, Copy legend text, the AI server's get_figure_text, the import note and
// Quantify all give the same words. Pure; the renderer and main both import it.

export type SourceContainer = 'jpeg' | 'gif' | 'svg' | 'webp' | 'other'

export interface SourceKindInput {
  mimeType: string // as stored (an SVG is stored as image/png; its original file name keeps `.svg`)
  originalFileName: string
  pixelFormat: 'uchar' | 'ushort' | 'float' | null
  hasAcquisition: boolean
}

export function sourceContainer(input: Pick<SourceKindInput, 'mimeType' | 'originalFileName'>): SourceContainer {
  const mime = input.mimeType.toLowerCase()
  if (mime === 'image/jpeg' || mime === 'image/jpg') return 'jpeg'
  if (mime === 'image/gif') return 'gif'
  if (mime === 'image/svg+xml' || /\.svg$/i.test(input.originalFileName.trim())) return 'svg'
  if (mime === 'image/webp') return 'webp'
  return 'other'
}

// An instrument raw source keeps today's saturation sentences: an instrument format (application/x-...) or a file with an acquisition record. A JPEG, GIF, SVG or WebP never is.
function isInstrumentSource(input: SourceKindInput, container: SourceContainer): boolean {
  return container === 'other' && (input.mimeType.toLowerCase().startsWith('application/') || input.hasAcquisition)
}

// IR-3: `Saturation cannot be assessed: ...` for a non-raw source that is 8-bit (any container) or lossy; null otherwise (raw, 16-bit and float keep their sentences).
export function saturationCannotText(input: SourceKindInput): string | null {
  const container = sourceContainer(input)
  if (isInstrumentSource(input, container)) return null
  if (input.pixelFormat === 'uchar') return 'Saturation cannot be assessed: the source is an 8-bit export.'
  if (container === 'jpeg' || container === 'webp') return 'Saturation cannot be assessed: the source uses lossy compression.'
  return null
}

// K-7 (Prompt 285, spec Rev 330): what counts as saturated IN THE SCAN. A value the file states (images.saturation_value) is the detector's saturation, as before.
// Without one, the file's maximum possible value (images.nominal_max: 65,535 for 16-bit, 4,095 when a format states 12-bit; 255 for 8-bit RAW instrument data
// only) counts as `at the file's maximum value`. 8-bit exports and lossy sources keep IR-3's sentence and are never counted or painted; float has no maximum.
export type ScanSaturation = { kind: 'stated'; value: number } | { kind: 'fileMax'; value: number } | { kind: 'cannot'; text: string } | { kind: 'none' }
export function scanSaturation(input: SourceKindInput & { saturationValue: number | null; nominalMax: number | null }): ScanSaturation {
  if (input.saturationValue !== null && Number.isFinite(input.saturationValue)) return { kind: 'stated', value: input.saturationValue }
  const cannot = saturationCannotText(input)
  if (cannot !== null) return { kind: 'cannot', text: cannot }
  if (input.pixelFormat === 'ushort') return input.nominalMax !== null && input.nominalMax > 0 ? { kind: 'fileMax', value: input.nominalMax } : { kind: 'fileMax', value: 65535 }
  // an 8-bit source that reaches here is instrument raw data (saturationCannotText answered null for it)
  if (input.pixelFormat === 'uchar') return { kind: 'fileMax', value: input.nominalMax !== null && input.nominalMax > 0 ? input.nominalMax : 255 }
  return { kind: 'none' }
}
// the same for a stored image row (the renderer does not know about an acquisition record; an 8-bit TIFF is then judged by its file type alone)
export function scanSaturationOfRow(row: { mime_type: string; original_filename: string; pixel_format: 'uchar' | 'ushort' | 'float' | null; nominal_max: number | null; saturation_value: number | null }): ScanSaturation {
  return scanSaturation({ mimeType: row.mime_type, originalFileName: row.original_filename, pixelFormat: row.pixel_format, hasAcquisition: false, nominalMax: row.nominal_max, saturationValue: row.saturation_value })
}
// the value the Clipping overlay paints as saturated (stated or the file's maximum); null = nothing is painted as saturated
export function saturationPaintValue(s: ScanSaturation): number | null {
  return s.kind === 'stated' || s.kind === 'fileMax' ? s.value : null
}

// IR-13: the per-panel line of the passport and the legend (the legend puts the panel list `P3:` in front); null for a source that needs none (a GIF too, Q-4).
export function lossySourceText(input: Pick<SourceKindInput, 'mimeType' | 'originalFileName'>): string | null {
  switch (sourceContainer(input)) {
    case 'jpeg': return 'the source is a JPEG (lossy compression); use caution when quantifying.'
    case 'webp': return 'the source is a WebP (lossy compression); use caution when quantifying.'
    // Q-4 (Prompt 242, Rev 312): a GIF gets only the 8-bit sentence in the passport and the legend; its `256 colours` note is shown at import only (sourceNoteText)
    case 'gif': return null
    case 'svg': return 'the source is a drawing (SVG), not a scan.'
    default: return null
  }
}

// IR-13: the non-blocking note at import and under Quantify's table, by the file's type (mime of the file being imported, or of the stored image).
export function sourceNoteText(input: Pick<SourceKindInput, 'mimeType' | 'originalFileName'>): string | null {
  switch (sourceContainer(input)) {
    case 'jpeg': return 'JPEG uses lossy compression: fine for figures, use caution for quantification.'
    case 'webp': return 'WebP uses lossy compression: fine for figures, use caution for quantification.'
    case 'gif': return 'GIF has only 256 colours: fine for figures, use caution for quantification.'
    case 'svg': return 'SVG is a drawing, not a scan: fine for figures, not for quantification.'
    default: return null
  }
}

// One note per kind for a batch of imported files (a duplicate kind is said once).
export function importSourceNotes(files: Array<{ mimeType: string; path: string }>): string[] {
  const seen = new Set<string>()
  const notes: string[] = []
  for (const f of files) {
    const note = sourceNoteText({ mimeType: f.mimeType, originalFileName: f.path })
    if (note && !seen.has(note)) {
      seen.add(note)
      notes.push(note)
    }
  }
  return notes
}
