// §8.2.5.3 (Prompt 117) - detecting float rows. Since Prompt 133 the window-keyed float rendition folders and the separate float window chain are GONE: a float
// image is shown through the one display transfer like every other format (src/main/display/displayEngine.ts).
import { readTiffInfo } from './tiffReader'

export interface FloatCapableRow {
  id: string
  mime_type: string
  content_hash: string
  pixel_format: string | null
  display_min: number | null
  display_max: number | null
}

// A row is float when `pixel_format = 'float'`; a row with NO recorded format (legacy rows that predate v24 and were not caught by the
// migration, or an import path that does not record it) is sniffed from the TIFF header - a few hundred bytes, never the pixels.
export function isFloatRow(row: Pick<FloatCapableRow, 'mime_type' | 'pixel_format'>, originalPath: string): boolean {
  if (row.pixel_format === 'float') return true
  if (row.pixel_format !== null || row.mime_type !== 'image/tiff') return false
  try {
    return readTiffInfo(originalPath).pixelFormat === 'float'
  } catch {
    return false
  }
}
