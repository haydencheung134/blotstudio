// §8.2.6 / IM-1 / IM-3 (Prompt 146) - the PURE parts of "scan metadata the way a person reads it": the Typhoon `.gel` sample-info text (`Key=Value` pairs) parsed into
// named facts, the one-sentence summary built from an allow-list of them, and the rule for telling a metadata DUMP from a short human comment. No file access.
//   Key=Value pairs appear one per line in real files, but the text may also arrive as ONE line of pairs separated by spaces with values that contain spaces
//   (`Serial number=06550731 Date time=Mon Jul 31 16:35:23 2023 Method name=-`); both are read by splitting on ` Key=` boundaries for the KNOWN key names only.
//   Anything unrecognised stays in the full text; a failure is never an error (the caller shows the full text collapsed).

export const SAMPLE_INFO_KEYS = [
  'Serial number', 'Date time', 'Method name', 'File name', 'Laser and filter name', 'Laser name', 'Filter name', 'PMT type', 'PMT HV', 'Pixel size', 'Shading',
  'Scan speed', 'Scan mode', 'Stage and area name', 'Scan number', 'Orientation', 'Firmware version', 'FPGA version', 'Laser power', 'Filter',
  'Main start position', 'Sub start position', 'Sub motor mode', 'Invert', 'Software'
] as const

export type SampleInfoFields = Partial<Record<(typeof SAMPLE_INFO_KEYS)[number], string>>

// longest key first, so `Laser and filter name` is not read as `Laser`-something and `Filter name` is tried before `Filter`
const KEYS_BY_LENGTH = [...SAMPLE_INFO_KEYS].sort((a, b) => b.length - a.length)
const KEY_ALTERNATION = KEYS_BY_LENGTH.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
const BOUNDARY = new RegExp(`(?:^|\\s)(${KEY_ALTERNATION})=`, 'g')

// The known facts of a sample-info text, FIRST occurrence of each key (the text repeats `Shading=` once with a path). null when no known key is found (garbage, empty,
// another vendor's text): the caller then shows the full text collapsed.
export function parseSampleInfo(text: string | null | undefined): SampleInfoFields | null {
  if (typeof text !== 'string' || text.trim() === '') return null
  const hits: Array<{ key: (typeof SAMPLE_INFO_KEYS)[number]; valueStart: number; matchStart: number }> = []
  BOUNDARY.lastIndex = 0
  for (let m = BOUNDARY.exec(text); m !== null; m = BOUNDARY.exec(text)) {
    hits.push({ key: m[1] as (typeof SAMPLE_INFO_KEYS)[number], valueStart: m.index + m[0].length, matchStart: m.index })
  }
  if (hits.length === 0) return null
  const fields: SampleInfoFields = {}
  for (let i = 0; i < hits.length; i++) {
    const end = i + 1 < hits.length ? hits[i + 1].matchStart : text.length
    // a value ends at its line break when the pairs are one per line (an unknown `Other=...` line must not be glued onto the previous value)
    const value = text.slice(hits[i].valueStart, end).split(/\r?\n/)[0].trim()
    if (fields[hits[i].key] === undefined) fields[hits[i].key] = value
  }
  return fields
}

const MONTHS = new Set(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'])
// `Mon Jul 31 16:35:23 2023` -> `31 Jul 2023 16:35`; anything else is returned as given.
export function formatScannerDateTime(text: string): string {
  const m = /^\w{3}\s+(\w{3})\s+(\d{1,2})\s+(\d{1,2}):(\d{2}):\d{2}\s+(\d{4})$/.exec(text.trim())
  if (!m || !MONTHS.has(m[1])) return text.trim()
  return `${Number(m[2])} ${m[1]} ${m[5]} ${m[3].padStart(2, '0')}:${m[4]}`
}

function pixelSizeText(value: string): string | null {
  const m = /^([\d.]+)\s*(micrometers?|micrometres?|um|µm|millimeters?|millimetres?|mm)$/i.exec(value.trim())
  if (!m) return value.trim() === '' ? null : `${value.trim()} pixels`
  const milli = /^m(illi|m$)/i.test(m[2])
  return `${m[1]} ${milli ? 'mm' : 'um'} pixels`
}

// The one-sentence summary of a Typhoon .gel (IM-1): at most six short facts, each only when the file states it:
//   `Amersham Typhoon (serial 06550731) - Phosphor, laser 635 nm, filter IP BP390 - 200 um pixels - 31 Jul 2023 16:35`
export function typhoonGelSummary(fields: SampleInfoFields, instrumentModel: string | null): string | null {
  const model = (instrumentModel ?? '').replace(/\bTYPHOON\b/g, 'Typhoon').trim() || 'Typhoon'
  const serial = fields['Serial number']
  const parts: string[] = [serial ? `${model} (serial ${serial})` : model]
  const scan = [fields['Scan mode'] ?? null, fields['Laser name'] ? `laser ${fields['Laser name']}` : null, fields['Filter name'] ? `filter ${fields['Filter name']}` : null].filter((v): v is string => !!v && v !== '-')
  if (scan.length > 0) parts.push(scan.join(', '))
  const pixel = fields['Pixel size'] ? pixelSizeText(fields['Pixel size']) : null
  if (pixel) parts.push(pixel)
  if (fields['Date time']) parts.push(formatScannerDateTime(fields['Date time']))
  return parts.length > 1 ? parts.join(' - ') : null
}

// A metadata DUMP (several `Key=Value` pairs) rather than a short human comment: the card and the Inspector keep it for the collapsed full-details block instead of
// printing it as a paragraph.
export function looksLikeDetailsBlock(text: string | null | undefined): boolean {
  if (typeof text !== 'string') return false
  return (text.match(/\S=\S/g) ?? []).length >= 3
}

// The full-details disclosure (`Show all scan details`) is collapsed by default on the card and in the Inspector.
export const SCAN_DETAILS_DEFAULT_OPEN = false
