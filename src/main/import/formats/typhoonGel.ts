// §8.2.6 (rev 240, Prompt 130) - Typhoon / Molecular Dynamics `.gel`: a TIFF (16-bit unsigned samples) carrying Molecular Dynamics private tags.
// Layout as the spec documents it (UNCONFIRMED until a real file is read - there is none in the corpus, see REPORT_CORPUS.md):
//   33445 MD_FileTag    encoding; the value 2 = square-root encoded (the only encoding this reader supports)
//   33446 MD_ScalePixel a RATIONAL scale: linear = stored^2 x scale
//   33447 MD_ColorTable (not used)        33448 MD_LabName   33449 MD_SampleInfo   33450 MD_PrepDate   33451 MD_PrepTime   33452 MD_FileUnits (text)
// The code is our own, written from that layout; no GPL source (Bio-Formats and others) was consulted or copied. The linear values exceed 65 535
// (about 204 000 at the 16-bit maximum with the usual 1/21025 scale), so the decoded data is float.
import fs from 'node:fs'
import { decodeTiffBuffer, readTiffInfo, TiffError } from '../tiffReader'
import { FormatRefusal, type DecodedFormatImage, type FormatDescription, type FormatResolution, type InstrumentFormat } from './types'
import { parseSampleInfo, typhoonGelSummary } from '../../../shared/sampleInfo'
import { readTiffTagTable, tagNumber, tagRational, tagText, type TiffTagTable } from './tiffTags'

export const GEL_TAG_FILE_TAG = 33445
export const GEL_TAG_SCALE = 33446
export const GEL_TAG_COLOR_TABLE = 33447
export const GEL_TAG_LAB_NAME = 33448
export const GEL_TAG_SAMPLE_INFO = 33449
export const GEL_TAG_PREP_DATE = 33450
export const GEL_TAG_PREP_TIME = 33451
export const GEL_TAG_UNITS = 33452
export const GEL_FILE_TAG_SQUARE_ROOT = 2

function isTiffMagic(head: Buffer): boolean {
  if (head.length < 4) return false
  return (head[0] === 0x49 && head[1] === 0x49 && head[2] === 0x2a && head[3] === 0x00) || (head[0] === 0x4d && head[1] === 0x4d && head[2] === 0x00 && head[3] === 0x2a)
}

interface GelFacts {
  table: TiffTagTable
  scale: { num: number; den: number; value: number }
  width: number
  height: number
  resolution: FormatResolution | null
}

// Reads the header facts and refuses (FormatRefusal, with the reason) anything this reader does not understand. Never reads pixel data.
function readFacts(filePath: string): GelFacts {
  const table = readTiffTagTable(filePath)
  if (!table || !table.tags.has(GEL_TAG_FILE_TAG)) throw new FormatRefusal('This is not a Molecular Dynamics .gel file (no file tag).')
  const fileTagEntry = table.tags.get(GEL_TAG_FILE_TAG)!
  const fileTag = tagNumber(table, GEL_TAG_FILE_TAG)
  if ((fileTagEntry.type !== 3 && fileTagEntry.type !== 4) || fileTagEntry.count !== 1 || fileTag === null) {
    throw new FormatRefusal('The .gel file tag (33445) is not a single whole number, so its encoding cannot be read.')
  }
  if (fileTag !== GEL_FILE_TAG_SQUARE_ROOT) {
    throw new FormatRefusal(`This .gel file uses encoding ${fileTag} (tag 33445); only the square-root encoded kind (2) is supported, so it was not read.`)
  }
  const scaleRational = tagRational(table, GEL_TAG_SCALE)
  if (!scaleRational) throw new FormatRefusal('The .gel file has no readable scale (tag 33446 must be a rational number), so its values cannot be linearised.')
  const scale = scaleRational.den === 0 ? NaN : scaleRational.num / scaleRational.den
  if (!Number.isFinite(scale) || scale <= 0) throw new FormatRefusal('The .gel scale (tag 33446) is zero, negative or not a number.')

  let info
  try {
    info = readTiffInfo(filePath)
  } catch {
    throw new FormatRefusal('The .gel file is damaged: its TIFF header cannot be read.')
  }
  if (info.bitsPerSample !== 16 || info.sampleFormat !== 1 || info.samplesPerPixel !== 1) {
    throw new FormatRefusal('This .gel file is not 16-bit unsigned single-channel data, so it was not read.')
  }
  if (!info.decodeSupport.ok) throw new FormatRefusal(`This .gel file layout is not supported (${info.decodeSupport.reason}).`)
  // truncated: every strip / tile must lie inside the file (checked from the header, no pixel read)
  const size = fs.statSync(filePath).size
  const offsets = info.layout === 'tiles' ? info.tileOffsets : info.stripOffsets
  const counts = info.layout === 'tiles' ? info.tileByteCounts : info.stripByteCounts
  if (offsets.length === 0) throw new FormatRefusal('This .gel file has no image data.')
  for (let i = 0; i < offsets.length; i++) {
    const end = offsets[i] + (counts[i] ?? 0)
    if (!Number.isFinite(end) || end > size) throw new FormatRefusal('This .gel file is truncated: its image data is cut off.')
  }

  // resolution: only when the file states it AND it is self-consistent (X ~ Y, a real unit); otherwise unset, never guessed
  let resolution: FormatResolution | null = null
  const perMm = info.resolutionUnit === 3 ? 10 : info.resolutionUnit === 2 ? 25.4 : 0
  const x = info.xResolution
  const y = info.yResolution
  if (perMm > 0 && x !== null && y !== null && Number.isFinite(x) && Number.isFinite(y) && x > 0 && y > 0 && Math.abs(x - y) / Math.max(x, y) <= 0.005) {
    resolution = { x: x / perMm, y: y / perMm, units: 'px_per_unit', unitName: 'mm' }
  }
  return { table, scale: { num: scaleRational.num, den: scaleRational.den, value: scale }, width: info.width, height: info.height, resolution }
}

function describeGel(filePath: string): FormatDescription {
  const facts = readFacts(filePath)
  const info = readTiffInfo(filePath)
  const { table } = facts
  const lab = tagText(table, GEL_TAG_LAB_NAME)
  const sample = tagText(table, GEL_TAG_SAMPLE_INFO)
  const prepDate = tagText(table, GEL_TAG_PREP_DATE)
  const prepTime = tagText(table, GEL_TAG_PREP_TIME)
  const units = tagText(table, GEL_TAG_UNITS)
  const lines: string[] = [`File tag: ${GEL_FILE_TAG_SQUARE_ROOT} (square-root encoded)`, `Scale: ${facts.scale.num}/${facts.scale.den} (${facts.scale.value})`]
  if (units) lines.push(`Units: ${units}`)
  if (lab) lines.push(`Lab name: ${lab}`)
  if (sample) lines.push(`Sample info: ${sample}`)
  if (prepDate) lines.push(`Prep date: ${prepDate}`)
  if (prepTime) lines.push(`Prep time: ${prepTime}`)
  const settings = [units ? `Units ${units}` : null, lab ? `Lab ${lab}` : null, sample ? `Sample ${sample}` : null, prepDate || prepTime ? `Prepared ${[prepDate, prepTime].filter(Boolean).join(' ')}` : null].filter(Boolean).join('; ')
  const t = info.text
  const instrument = t.make || t.model || t.software || t.artist ? { vendor: t.make, model: t.model, name: t.artist, softwareVersion: t.software, firmwareVersion: null } : null
  const warnings: string[] = []
  const notes: string[] = []
  // IM-2: an unused colour table needs no action - a note inside the details, never a warning
  if (table.tags.has(GEL_TAG_COLOR_TABLE)) notes.push('The file carries a colour table (tag 33447); it is not used.')
  if (!facts.resolution) warnings.push('The file does not state a usable pixel size, so none was saved. Set the resolution yourself if you need a scale.')
  // IM-1 / IM-3: the sample-info `Key=Value` text read into the one-line summary; a parse failure leaves the summary out and the full text stays under `Show all scan details`
  const fields = parseSampleInfo(sample)
  const summaryLine = fields ? typhoonGelSummary(fields, instrument?.model ?? null) ?? undefined : undefined
  return {
    width: facts.width,
    height: facts.height,
    pixelFormat: 'float',
    resolution: facts.resolution,
    instrument,
    acquiredAt: null, // the prep date / time is when the plate was prepared, not when it was scanned: never presented as the scan time
    rawMetadataText: lines.join('\n'),
    settingsText: settings === '' ? null : settings,
    comment: sample,
    warnings,
    ...(notes.length > 0 ? { notes } : {}),
    ...(summaryLine ? { summaryLine } : {})
  }
}

function decodeGel(filePath: string): DecodedFormatImage {
  const facts = readFacts(filePath)
  let stored
  try {
    stored = decodeTiffBuffer(fs.readFileSync(filePath))
  } catch (error) {
    if (error instanceof TiffError && error.code === 'truncated') throw new FormatRefusal('This .gel file is truncated: its image data is cut off.')
    throw new FormatRefusal(error instanceof Error ? error.message : 'The .gel image data could not be read.')
  }
  // linear = stored^2 x scale, one rounding to float32 per pixel (stored^2 is exact in a double)
  const scale = facts.scale.value
  const data = stored.data
  for (let i = 0; i < data.length; i++) {
    const v = data[i]
    data[i] = Math.fround(v * v * scale)
  }
  return { width: stored.width, height: stored.height, data, nonFinite: stored.nonFinite }
}

export const TYPHOON_GEL: InstrumentFormat = {
  id: 'typhoon-gel',
  label: 'Typhoon / Molecular Dynamics .gel',
  extensions: ['gel'],
  sourceKind: 'typhoon-gel',
  // §8.2.6 rule 2 / rev 244 item 3 (Prompt 137): CONFIRMED - 9 real Typhoon .gel files decode to the same linear values as the vendor's own `.img` (log-encoded) of the same
  // scans (median relative difference < 0.1 %, 99th percentile < 2 %, largest single-pixel difference 0.2 %; scripts/verify-typhoon-img.ts) and the same-scan `.tif`; the
  // `stored^2 x scale` rule is verified on real files. Evidence covers square-root-encoded (MD_FileTag 2) Amersham Typhoon files only; a linear (128) .gel is still refused.
  confidence: 'CONFIRMED',
  identify(filePath, head) {
    if (!isTiffMagic(head)) return false
    const table = readTiffTagTable(filePath)
    return table !== null && table.tags.has(GEL_TAG_FILE_TAG)
  },
  describe: describeGel,
  decode: decodeGel
}
