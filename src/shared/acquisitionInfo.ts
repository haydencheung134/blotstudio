// §8.2.5.2 / §8.2.5.6 (rev 234, Prompt 120) - what the Inspector's `Acquisition` section shows. Pure: the main process fills AcquisitionInfo from the
// `acquisitions` row and the images' acquisition columns; `acquisitionRows` turns it into the label / value rows the section renders (and the verify
// script pins). An image with no acquisition has NO info (null) and the section is not rendered at all.

import { looksLikeDetailsBlock } from './sampleInfo'

export interface AcquisitionInfoChannel {
  imageId: string
  slot: string | null
  label: string | null // channel_title
  rawLabel: string | null
  excitationNm: number | null
  emissionNm: number | null
  settingsText: string | null // verbatim
}

export interface AcquisitionInfo {
  acquisitionId: string
  sourceKind: string
  sourceName: string | null
  instrumentVendor: string | null
  instrumentModel: string | null
  instrumentName: string | null
  softwareVersion: string | null
  firmwareVersion: string | null
  acquiredAt: string | null // ISO-8601 with offset
  scanUser: string | null
  scanComment: string | null
  scanAreaName: string | null
  areaMm: { x: number; y: number; w: number; h: number } | null
  rawMetadataText: string | null
  // §8.2.6: the units line of an instrument-format file (`Units: PSL` in its metadata text), null when there is none
  units: string | null
  // every member of the open image's set (or the one image) that came from an acquisition, in slot order
  channels: AcquisitionInfoChannel[]
}

const pad = (n: number): string => String(n).padStart(2, '0')

// "2026-08-07T16:19:58.018+01:00" -> "2026-08-07 16:19" in THIS computer's local time, formatted like every other date in the app (fixed, zero-padded, not
// locale-dependent). An unparseable value is shown as it is.
export function formatAcquiredLocal(iso: string | null): string | null {
  if (!iso) return null
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)))
}

export interface AcquisitionRow {
  label: string
  value: string
}

export function instrumentLine(info: Pick<AcquisitionInfo, 'instrumentVendor' | 'instrumentModel' | 'instrumentName'>): string | null {
  const model = [info.instrumentVendor && !info.instrumentModel?.startsWith(info.instrumentVendor) ? info.instrumentVendor : null, info.instrumentModel].filter(Boolean).join(' ')
  const line = [model || null, info.instrumentName].filter(Boolean).join(' · ')
  return line === '' ? null : line
}

// The scalar rows, in display order; rows with no value are left out (never an empty line).
export function acquisitionRows(info: AcquisitionInfo): AcquisitionRow[] {
  const rows: AcquisitionRow[] = []
  const add = (label: string, value: string | null | undefined): void => {
    if (value !== null && value !== undefined && value.trim() !== '') rows.push({ label, value })
  }
  add('Instrument', instrumentLine(info))
  add('Software', info.softwareVersion)
  add('Firmware', info.firmwareVersion)
  add('Acquired', formatAcquiredLocal(info.acquiredAt))
  add('User', info.scanUser)
  add('Scan comment', looksLikeDetailsBlock(info.scanComment) ? null : info.scanComment) // IM-1: a metadata dump lives in `Show all scan details`
  add('Scan area', info.areaMm ? `X ${formatNumber(info.areaMm.x)}, Y ${formatNumber(info.areaMm.y)}, ${formatNumber(info.areaMm.w)} × ${formatNumber(info.areaMm.h)} mm` : null)
  add('Units', info.units)
  add('Source', info.sourceName)
  return rows
}

// One line per channel: "C2 · 700 · 685Ex-720Em · Ex 685 nm / Em 720 nm".
export function channelLine(channel: AcquisitionInfoChannel): string {
  const wavelengths = [channel.excitationNm !== null ? `Ex ${channel.excitationNm} nm` : null, channel.emissionNm !== null ? `Em ${channel.emissionNm} nm` : null].filter(Boolean).join(' / ')
  return [channel.slot, channel.label, channel.rawLabel, wavelengths || null].filter(Boolean).join(' · ')
}

// `Units: <text>` from an instrument-format file's metadata text (the Typhoon .gel writes one); null when there is no such line.
export function unitsFromRawMetadata(raw: string | null): string | null {
  if (!raw) return null
  const match = /^Units: (.+)$/m.exec(raw)
  return match ? match[1].trim() || null : null
}
