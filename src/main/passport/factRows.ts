// Prompt 230 - the row-reading parts of the Figure Passport facts, shared by collectFacts.ts (the export: reads pixels, hashes files) and collectStoredFacts.ts
// (the read-only AI assistant server, spec 10D: stored rows only). Moved here unchanged from collectFacts.ts. Pure SQL reads over named columns; imports nothing
// that decodes, hashes or writes. Privacy (FP-3): the acquisitions query never selects scan_user, scan_comment or raw_metadata_text.
import path from 'node:path'
import type Database from 'better-sqlite3'
import type { FigureLockSnapshotMap } from '../../shared/figurePanelTypes'
import type { ImageRow } from '../../shared/imageTypes'
import type { PassportAcquisition } from '../../shared/passport/passportTypes'

export const baseName = (name: string): string => path.basename(String(name).replace(/\\/g, '/'))

export function figureName(db: Database.Database, panelId: string, fallback: string): string {
  const row = db.prepare('SELECT name FROM filesystem_items WHERE id = ?').get(panelId) as { name: string } | undefined
  return row?.name ?? fallback
}

export function lockSnapshots(json: string | null, lockedAt: string | null): FigureLockSnapshotMap {
  if (lockedAt === null || json === null) return {}
  try {
    return JSON.parse(json) as FigureLockSnapshotMap
  } catch {
    return {}
  }
}

export function acquisitionOf(db: Database.Database, id: string | null): PassportAcquisition | null {
  if (!id) return null
  const row = db
    .prepare(
      `SELECT source_kind, source_name, source_sha256, instrument_vendor, instrument_model, instrument_name, software_version, firmware_version, acquired_at, scan_area_name
       FROM acquisitions WHERE id = ?`
    )
    .get(id) as
    | { source_kind: string | null; source_name: string | null; source_sha256: string | null; instrument_vendor: string | null; instrument_model: string | null; instrument_name: string | null; software_version: string | null; firmware_version: string | null; acquired_at: string | null; scan_area_name: string | null }
    | undefined
  if (!row) return null
  return {
    sourceKind: row.source_kind,
    sourceFileName: row.source_name === null ? null : baseName(row.source_name),
    sourceSha256: row.source_sha256,
    vendor: row.instrument_vendor,
    model: row.instrument_model,
    instrumentName: row.instrument_name,
    softwareVersion: row.software_version,
    firmwareVersion: row.firmware_version,
    acquiredAt: row.acquired_at,
    scanAreaName: row.scan_area_name
  }
}

// An SVG import keeps only the PNG rasterised from it; its content_hash / size are the SVG's (audit c). Recognised from stored facts alone.
export function isSvgSourced(image: Pick<ImageRow, 'original_filename' | 'mime_type'>): boolean {
  return /\.svg$/i.test(image.original_filename) && image.mime_type === 'image/png'
}

// The image set's name and the number of quantification regions of an image (two of the per-image facts).
export function imageSetName(db: Database.Database, image: Pick<ImageRow, 'image_set_id'>): string | null {
  if (!image.image_set_id) return null
  const row = db.prepare('SELECT name FROM filesystem_items WHERE id = ?').get(image.image_set_id) as { name: string } | undefined
  return row ? row.name : null
}

export function quantRegionCount(db: Database.Database, imageId: string): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM quantification_regions WHERE image_id = ?').get(imageId) as { n: number }).n
}
