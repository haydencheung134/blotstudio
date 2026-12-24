import { useMemo } from 'react'
import { countAtOrAbove } from '../../../../shared/displayHistogram'
import type { ImageRow, NativeDisplayBuffer } from '../../../../shared/imageTypes'
import { scanSaturationOfRow } from '../../../../shared/sourceKind'

// K-7 (Prompt 285, spec Rev 330): with no saturation value stated by the file, the pixels at the file's maximum value, counted from the decoded picture already in
// memory when the image is displayed (no schema change; quantification untouched). null = the file states its value (today's line), cannot be assessed
// (an 8-bit export or a lossy source: IR-3), float, or the picture is not loaded yet.
export function useFileMaxSaturation(row: ImageRow | null, native: NativeDisplayBuffer | null | undefined): { value: number; count: number } | null {
  const scan = row ? scanSaturationOfRow(row) : null
  const value = scan?.kind === 'fileMax' ? scan.value : null
  return useMemo(() => (value !== null && native ? { value, count: countAtOrAbove(native.data, native.channels, value) } : null), [value, native])
}
