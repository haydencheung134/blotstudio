// Prompt 141 (§8.9.1 / §8.9.2, AN-77, schema v28 - a version step only, NO table or column changes) - the one-time stale step that follows the quantification read fix.
// Before the fix a 16-bit image was read through sharp's plain `.raw({ depth: 'ushort' })` (three channels of 8-bit-scaled values) and a STANDALONE float image was averaged as
// three neighbouring pixels. Every cached quantification result of such an image is therefore marked stale (results_stale = 1) and recomputes on demand through the
// existing stale handling (quantificationRepository.getQuantResults, loading-control normalisation and charts already treat results_stale = 1 as "recompute first").
//   * every 16-bit image (pixel_format 'ushort'): its numbers were 8-bit-scaled;
//   * every standalone float image (image_set_id IS NULL): its numbers averaged neighbouring pixels. A float image in a set was always read directly (unchanged);
//   * Prompt 134 (R4), SAME step: every float image with Band colour = Dark (quant_inverted = 1), in a set or not: its Dark reference moved from the display window maximum to
//     the data maximum, so its numbers change meaning.
// 8-bit images are NOT touched: sharp expands a greyscale 8-bit file to three IDENTICAL channels, so their read and their numbers are exactly what they were.
// Why a user_version step and not another idempotent mechanism: a "mark stale whenever results look old" rule would re-stale freshly recomputed results at every open, so the
// step needs a durable "already done" bit; the project database has no key/value table and a new column is out of scope, and `user_version` is the version marker every other
// step of this file already follows. The gate is `user_version < 28`, the write is idempotent (only results_stale = 0 rows change), and the version is set at the end of the open.
import type Database from 'better-sqlite3'

export const QUANT_READ_FIX_VERSION = 28

export interface QuantReadMigrationResult {
  ran: boolean
  staleRegions: number
}
export const NO_QUANT_READ_MIGRATION: QuantReadMigrationResult = { ran: false, staleRegions: 0 }

export function migrateQuantificationReadFix(db: Database.Database, versionBefore: number): QuantReadMigrationResult {
  if (versionBefore >= QUANT_READ_FIX_VERSION) return NO_QUANT_READ_MIGRATION
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('images', 'quantification_regions')").all()
  if (tables.length < 2) return NO_QUANT_READ_MIGRATION
  const staleRegions = db
    .prepare(
      `UPDATE quantification_regions SET results_stale = 1
       WHERE results_stale = 0 AND image_id IN (SELECT id FROM images WHERE pixel_format = 'ushort' OR (pixel_format = 'float' AND (image_set_id IS NULL OR quant_inverted = 1)))`
    )
    .run().changes
  return { ran: true, staleRegions }
}
