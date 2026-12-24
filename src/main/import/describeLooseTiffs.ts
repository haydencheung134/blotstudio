// §8.2.5.7 / Prompt 118 - the descriptor builder for LOOSE channel images: a one-scan-area AcquisitionDescriptor from TIFF files on disk, using only what
// the TIFF header carries (tags 271 Make, 272 Model, 305 Software, 315 Artist; 269 DocumentName kept for the Inspector). Used by the tests now and by the
// folder-of-channel-TIFFs router (Prompt 120) later; no zip, no instrument-specific parsing.
import path from 'node:path'
import { readTiffInfo, type TiffInfo } from './tiffReader'
import type { AcquisitionChannelDescriptor, AcquisitionDescriptor } from '../../shared/acquisitionTypes'

export interface DescribeLooseOptions {
  // scan-area name; default = the first file's stem
  areaName?: string
  // friendly channel labels in the same order as `paths`; default = each file's base name without extension
  labels?: readonly string[]
  // provenance of the drop (a folder); default = the first file's folder
  source?: { path: string; name: string }
  // initial display windows (e.g. a reader that knows them); default none (float images get the percentile window)
  displayWindows?: ReadonlyArray<{ min: number; max: number } | null>
}

function stemOf(file: string): string {
  return path.basename(file, path.extname(file))
}

export function describeLooseTiffs(paths: readonly string[], options: DescribeLooseOptions = {}): AcquisitionDescriptor {
  if (paths.length === 0) throw new Error('describeLooseTiffs needs at least one file.')
  const warnings: string[] = []
  const infos: TiffInfo[] = paths.map((file) => readTiffInfo(file))
  const first = infos[0]
  // Instrument fields from the first file that carries any (all files of one scan normally carry the same).
  const withText = infos.find((info) => info.text.make || info.text.model || info.text.software || info.text.artist) ?? first
  const instrument =
    withText.text.make || withText.text.model || withText.text.software || withText.text.artist
      ? { vendor: withText.text.make, model: withText.text.model, name: withText.text.artist, softwareVersion: withText.text.software, firmwareVersion: null }
      : null
  const sizes = new Set(infos.map((info) => `${info.width}x${info.height}`))
  if (sizes.size > 1) warnings.push('The files are not all the same size in pixels, so they cannot be channels of one scan.')
  const channels: AcquisitionChannelDescriptor[] = paths.map((file, index) => {
    const label = options.labels?.[index] ?? stemOf(file)
    return {
      memberPath: file,
      label,
      rawLabel: stemOf(file),
      kind: 'unknown',
      colorHint: null,
      displayWindow: options.displayWindows?.[index] ?? null,
      // the file's own DocumentName (tag 269) as the verbatim settings line, when present
      ...(infos[index].text.documentName ? { acqSettingsText: infos[index].text.documentName as string } : {})
    }
  })
  const folder = path.dirname(paths[0])
  return {
    sourceKind: 'channel-folder',
    source: options.source ? { ...options.source, sha256: null, sizeBytes: null } : { path: folder, name: path.basename(folder), sha256: null, sizeBytes: null },
    instrument,
    // tag 306 is the file's WRITE time (for the Odyssey M it is the EXPORT time, not the scan time), so it is not presented as an acquisition time
    acquiredAt: null,
    user: null,
    comment: null,
    warnings,
    scanAreas: [{ name: options.areaName ?? stemOf(paths[0]), comment: null, areaMm: null, channels, rawMetadataText: null }]
  }
}

