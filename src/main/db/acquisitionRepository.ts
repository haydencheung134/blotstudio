// §8.2.5.6 (Prompt 120) - read-only: the data behind the Inspector's `Acquisition` section.
import type Database from 'better-sqlite3'
import { unitsFromRawMetadata, type AcquisitionInfo, type AcquisitionInfoChannel } from '../../shared/acquisitionInfo'

interface ImageAcq {
  id: string
  image_set_id: string | null
  channel_slot: string | null
  channel_title: string | null
  acquisition_id: string | null
  channel_raw_label: string | null
  channel_excitation_nm: number | null
  channel_emission_nm: number | null
  acq_settings_text: string | null
}

const COLUMNS = 'i.id, i.image_set_id, i.channel_slot, i.channel_title, i.acquisition_id, i.channel_raw_label, i.channel_excitation_nm, i.channel_emission_nm, i.acq_settings_text'

// For an image that came from an acquisition: its acquisition. For a member of an image set: the LEAD member's (the first by channel slot that has one)
// acquisition, once, plus the per-channel list of every member that has acquisition data. null when nothing in the image / set came from an acquisition.
export function getAcquisitionInfo(db: Database.Database, imageId: string): AcquisitionInfo | null {
  const image = db.prepare(`SELECT ${COLUMNS} FROM images i WHERE i.id = ?`).get(imageId) as ImageAcq | undefined
  if (!image) return null
  const rows = image.image_set_id
    ? (db
        .prepare(
          `SELECT ${COLUMNS} FROM images i JOIN filesystem_items f ON f.id = i.id
           WHERE i.image_set_id = ? AND f.is_archived = 0
           ORDER BY CAST(SUBSTR(COALESCE(i.channel_slot, 'C999'), 2) AS INTEGER), i.id`
        )
        .all(image.image_set_id) as ImageAcq[])
    : [image]
  const withAcq = rows.filter((r) => r.acquisition_id !== null)
  if (withAcq.length === 0) return null
  const lead = withAcq[0]
  const acq = db.prepare('SELECT * FROM acquisitions WHERE id = ?').get(lead.acquisition_id) as Record<string, unknown> | undefined
  if (!acq) return null
  const text = (key: string): string | null => (typeof acq[key] === 'string' && (acq[key] as string) !== '' ? (acq[key] as string) : null)
  const num = (key: string): number | null => (typeof acq[key] === 'number' ? (acq[key] as number) : null)
  const x = num('area_x_mm')
  const y = num('area_y_mm')
  const w = num('area_w_mm')
  const h = num('area_h_mm')
  const channels: AcquisitionInfoChannel[] = withAcq.map((r) => ({
    imageId: r.id,
    slot: r.channel_slot,
    label: r.channel_title,
    rawLabel: r.channel_raw_label,
    excitationNm: r.channel_excitation_nm,
    emissionNm: r.channel_emission_nm,
    settingsText: r.acq_settings_text
  }))
  return {
    acquisitionId: lead.acquisition_id as string,
    sourceKind: String(acq.source_kind),
    sourceName: text('source_name'),
    instrumentVendor: text('instrument_vendor'),
    instrumentModel: text('instrument_model'),
    instrumentName: text('instrument_name'),
    softwareVersion: text('software_version'),
    firmwareVersion: text('firmware_version'),
    acquiredAt: text('acquired_at'),
    scanUser: text('scan_user'),
    scanComment: text('scan_comment'),
    scanAreaName: text('scan_area_name'),
    areaMm: x !== null && y !== null && w !== null && h !== null ? { x, y, w, h } : null,
    rawMetadataText: text('raw_metadata_text'),
    units: unitsFromRawMetadata(text('raw_metadata_text')),
    channels
  }
}
