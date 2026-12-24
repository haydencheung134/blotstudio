// §6B.9 / R6 / R7 (Prompt 133, schema v27) - the data migration of the rev-231 display fields (gamma / contrast / brightness) to the four numbers
// (display_min, display_max, display_gamma, inverted) in raw pixel units.
//   PHASE 1 (synchronous, inside the database open, pure arithmetic - no pixel is read): gamma = 1 rows get the exact window; contrast <= 0 rows and rows whose float
//     window is not stored yet are left for phase 2; gamma != 1 rows get the gamma = 1 window plus the legacy gamma clamped to 0.20-5.00 as a PROVISIONAL value.
//     `display_migrated` = 1 (done) or 0 (phase 2 pending). Locked-figure snapshots (FIG-49) are converted by the same function in the same transaction. The undo
//     history is cleared ONCE (R7: it is persisted and its entries restore the old columns; the user chose to drop undo depth rather than rewrite entries).
//   PHASE 2 (background after open, and per image on first view): the statistics are computed (image_stats), the histogram fit of §6B.9 runs for the provisional rows,
//     the numbers are written and `display_migrated` becomes 1 (within 2 grey levels) or 2 (changed: the Adjustments panel shows the one-time notice).
// Every write here is derived-from-old-state data, not a user action: plain SQL, never mutate() (nothing to undo).
import type Database from 'better-sqlite3'
import { assertWritable, isViewOnly } from '../viewOnly'
import {
  fitLegacyWithGamma,
  legacyFloatOld8,
  legacyFloatToDisplay,
  legacyOld8,
  legacyToDisplay,
  type LegacyConversion
} from '../../shared/displayModel'
import { defaultWindowFromStats, isValidWindow, type DisplayWindow } from '../../shared/floatWindow'
import type { FigureCropLockSnapshot } from '../../shared/figurePanelTypes'
import { ensureImageStats } from '../import/imageStats'
import { ensureDecoded } from '../import/decodedCache'
import { resolveOriginalPath } from '../storage/originalFiles'

export interface DisplayMigrationResult {
  ran: boolean
  images: number
  exact: number
  pending: number
  snapshots: number
  historyCleared: number
  staleQuantRegions: number
}
export const NO_DISPLAY_MIGRATION: DisplayMigrationResult = { ran: false, images: 0, exact: 0, pending: 0, snapshots: 0, historyCleared: 0, staleQuantRegions: 0 }

interface LegacyRow {
  id: string
  gamma: number
  contrast: number
  brightness: number
  inverted: number
  pixel_format: string | null
  nominal_max: number | null
  display_min: number | null
  display_max: number | null
  quant_inverted: number
}

// the old chain's reference maximum: 255 for 8-bit data / renditions, 65535 for a 16-bit source's LUT domain
function legacyM(format: string | null, nominalMax: number | null): number {
  if (nominalMax !== null && nominalMax > 0) return nominalMax
  return format === 'ushort' ? 65535 : 255
}

// The conversion of one legacy state. `window` = the float window the OLD chain ran over (null when it is not stored yet).
function convertLegacy(format: string | null, nominalMax: number | null, window: DisplayWindow | null, gamma: number, contrast: number, brightness: number): LegacyConversion | 'needs-window' {
  if (format === 'float') {
    if (window === null || !isValidWindow(window.min, window.max)) return 'needs-window'
    return legacyFloatToDisplay(window, gamma, contrast, brightness)
  }
  return legacyToDisplay(gamma, contrast, brightness, legacyM(format, nominalMax))
}

function columnExists(db: Database.Database, table: string, column: string): boolean {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).some((c) => c.name === column)
}

// ---------------------------------------------------------------- phase 1
export function migrateDisplayModelPhase1(db: Database.Database): DisplayMigrationResult {
  const imagesExist = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'images'").get() !== undefined
  if (!imagesExist || columnExists(db, 'images', 'display_migrated')) return NO_DISPLAY_MIGRATION
  const result: DisplayMigrationResult = { ...NO_DISPLAY_MIGRATION, ran: true }
  db.transaction(() => {
    db.exec('ALTER TABLE images ADD COLUMN display_migrated INTEGER NOT NULL DEFAULT 1')
    const rows = db.prepare('SELECT id, gamma, contrast, brightness, inverted, pixel_format, nominal_max, display_min, display_max, quant_inverted FROM images').all() as LegacyRow[]
    const legacyById = new Map(rows.map((r) => [r.id, r]))
    const setExact = db.prepare('UPDATE images SET display_min = ?, display_max = ?, display_gamma = 1.0, display_migrated = 1 WHERE id = ?')
    const setProvisional = db.prepare('UPDATE images SET display_min = ?, display_max = ?, display_gamma = ?, display_migrated = 0 WHERE id = ?')
    const setPending = db.prepare('UPDATE images SET display_migrated = 0 WHERE id = ?')
    const stale = db.prepare('UPDATE quantification_regions SET results_stale = 1 WHERE image_id = ? AND results_stale = 0')
    for (const row of rows) {
      result.images++
      const window = row.display_min !== null && row.display_max !== null ? { min: row.display_min, max: row.display_max } : null
      const conv = convertLegacy(row.pixel_format, row.nominal_max, window, row.gamma, row.contrast, row.brightness)
      if (conv === 'needs-window' || conv.kind === 'reset') {
        setPending.run(row.id)
        result.pending++
      } else if (conv.kind === 'exact') {
        setExact.run(conv.min, conv.max, row.id)
        result.exact++
        // a float image's Quant Invert is relative to display_max (retired by Prompt 134): the new window moves it, so inverted cached results are stale (once)
        if (row.pixel_format === 'float' && row.quant_inverted === 1 && window !== null && conv.max !== window.max) result.staleQuantRegions += stale.run(row.id).changes
      } else {
        setProvisional.run(conv.min, conv.max, conv.gamma, row.id)
        result.pending++
        if (row.pixel_format === 'float' && row.quant_inverted === 1 && window !== null && conv.max !== window.max) result.staleQuantRegions += stale.run(row.id).changes
      }
    }

    // Prompt 133: a float image's quantification now EXCLUDES NaN / +-Inf pixels (they used to be measured as 0): every cached float result is recomputed once, on demand
    result.staleQuantRegions += db.prepare("UPDATE quantification_regions SET results_stale = 1 WHERE results_stale = 0 AND image_id IN (SELECT id FROM images WHERE pixel_format = 'float')").run().changes

    // FIG-49: locked figures keep their snapshot; it is converted by the SAME function so the locked figure renders identically before and after
    if (columnExists(db, 'figure_panels', 'lock_snapshot_json')) {
      const panels = db.prepare('SELECT id, lock_snapshot_json FROM figure_panels WHERE lock_snapshot_json IS NOT NULL').all() as Array<{ id: string; lock_snapshot_json: string }>
      const imageOfCell = db.prepare(
        `SELECT a.image_id AS image_id FROM figure_cells fc JOIN annotations a ON a.id = fc.crop_annotation_id WHERE fc.id = ?`
      )
      const writeSnapshot = db.prepare('UPDATE figure_panels SET lock_snapshot_json = ? WHERE id = ?')
      for (const panel of panels) {
        let map: Record<string, FigureCropLockSnapshot>
        try {
          map = JSON.parse(panel.lock_snapshot_json) as Record<string, FigureCropLockSnapshot>
        } catch {
          continue
        }
        let changed = false
        for (const [cellId, snapshot] of Object.entries(map)) {
          if (snapshot.display_min !== undefined) continue
          const imageId = (imageOfCell.get(cellId) as { image_id: string } | undefined)?.image_id
          const legacy = imageId ? legacyById.get(imageId) : undefined
          if (!legacy) continue
          const window = legacy.display_min !== null && legacy.display_max !== null ? { min: legacy.display_min, max: legacy.display_max } : null
          const conv = convertLegacy(legacy.pixel_format, legacy.nominal_max, window, snapshot.gamma, snapshot.contrast, snapshot.brightness)
          if (conv === 'needs-window' || conv.kind === 'reset') {
            snapshot.display_migrated = 0
          } else {
            snapshot.display_min = conv.min
            snapshot.display_max = conv.max
            snapshot.display_gamma = conv.kind === 'exact' ? 1 : conv.gamma
            snapshot.display_migrated = conv.kind === 'exact' ? 1 : 0
          }
          changed = true
          result.snapshots++
        }
        if (changed) writeSnapshot.run(JSON.stringify(map), panel.id)
      }
    }

    // R7: the undo history is persisted (a `history` table of whole-row before / after JSON) and its image entries restore the OLD columns: cleared once
    result.historyCleared = (db.prepare('SELECT COUNT(*) AS n FROM history').get() as { n: number }).n
    db.exec('DELETE FROM history')
  })()
  return result
}

// ---------------------------------------------------------------- phase 2
interface PendingRow extends LegacyRow {
  content_hash: string
  mime_type: string
  saturation_value: number | null
}

export interface PhaseTwoOutcome {
  imageId: string
  state: 1 | 2
  maxDeviation: number | null
}

// Finishes ONE image (and every locked-figure snapshot that uses it). Safe to call repeatedly: a row already at 1 / 2 is skipped.
export async function migrateImageDisplayPhase2(db: Database.Database, projectRoot: string, imageId: string): Promise<PhaseTwoOutcome | null> {
  if (isViewOnly()) return null // Prompt 167: a review package never writes user data; the provisional (phase 1) numbers are shown
  const row = db.prepare('SELECT id, gamma, contrast, brightness, inverted, pixel_format, nominal_max, display_min, display_max, quant_inverted, content_hash, mime_type, saturation_value, display_gamma FROM images WHERE id = ? AND display_migrated = 0').get(imageId) as
    | (PendingRow & { display_gamma: number })
    | undefined
  if (!row) return null
  const stats = await ensureImageStats(db, projectRoot, imageId)
  const isFloat = row.pixel_format === 'float'
  const histogram = stats.histBins

  // the float window the OLD chain ran over: the stored one, else Prompt 117's default (percentile window of the decoded data)
  let oldWindow: DisplayWindow | null = row.display_min !== null && row.display_max !== null && isFloat ? { min: row.display_min, max: row.display_max } : null
  if (isFloat && oldWindow === null) {
    const originalPath = await resolveOriginalPath(projectRoot, imageId, row.content_hash)
    const entry = await ensureDecoded(projectRoot, imageId, row.content_hash, originalPath)
    oldWindow = defaultWindowFromStats(entry.sidecar)
  }
  const fullRange = isValidWindow(stats.dataMin, stats.dataMax) ? { min: stats.dataMin, max: stats.dataMax } : { min: stats.dataMin, max: stats.dataMin + 1 }

  const decide = (gamma: number, contrast: number, brightness: number, inverted: boolean): { min: number; max: number; gamma: number; state: 1 | 2; deviation: number | null } => {
    const conv = convertLegacy(row.pixel_format, row.nominal_max, oldWindow, gamma, contrast, brightness)
    if (conv === 'needs-window') return { ...fullRange, gamma: 1, state: 2, deviation: null }
    if (conv.kind === 'reset') return { ...fullRange, gamma: 1, state: 2, deviation: null } // a flat grey picture has no meaningful window: full data range, flagged
    if (conv.kind === 'exact') return { min: conv.min, max: conv.max, gamma: 1, state: 1, deviation: 0 }
    const old8 = isFloat && oldWindow ? legacyFloatOld8(oldWindow, gamma, contrast, brightness, inverted) : legacyOld8(gamma, contrast, brightness, inverted, row.nominal_max ?? (row.pixel_format === 'ushort' ? 65535 : 255))
    const fit = fitLegacyWithGamma({
      histogram,
      histLo: stats.histLo,
      histHi: stats.histHi,
      old8,
      start: { min: conv.min, max: conv.max, gamma: conv.gamma },
      epsilon: row.pixel_format === 'float' ? Math.max((stats.dataMax - stats.dataMin) * 1e-6, 1e-12) : 1,
      inverted
    })
    return { min: fit.min, max: fit.max, gamma: fit.gamma, state: fit.changed || conv.gammaClamped ? 2 : 1, deviation: fit.maxDeviation }
  }

  const outcome = decide(row.gamma, row.contrast, row.brightness, row.inverted === 1)
  db.prepare('UPDATE images SET display_min = ?, display_max = ?, display_gamma = ?, display_migrated = ? WHERE id = ?').run(outcome.min, outcome.max, outcome.gamma, outcome.state, imageId)

  // locked-figure snapshots of this image that are still provisional
  const panels = db.prepare('SELECT id, lock_snapshot_json FROM figure_panels WHERE lock_snapshot_json IS NOT NULL').all() as Array<{ id: string; lock_snapshot_json: string }>
  const imageOfCell = db.prepare('SELECT a.image_id AS image_id FROM figure_cells fc JOIN annotations a ON a.id = fc.crop_annotation_id WHERE fc.id = ?')
  for (const panel of panels) {
    let map: Record<string, FigureCropLockSnapshot>
    try {
      map = JSON.parse(panel.lock_snapshot_json) as Record<string, FigureCropLockSnapshot>
    } catch {
      continue
    }
    let changed = false
    for (const [cellId, snapshot] of Object.entries(map)) {
      if (snapshot.display_migrated !== 0) continue
      if ((imageOfCell.get(cellId) as { image_id: string } | undefined)?.image_id !== imageId) continue
      const d = decide(snapshot.gamma, snapshot.contrast, snapshot.brightness, snapshot.inverted === 1)
      snapshot.display_min = d.min
      snapshot.display_max = d.max
      snapshot.display_gamma = d.gamma
      snapshot.display_migrated = d.state
      changed = true
    }
    if (changed) db.prepare('UPDATE figure_panels SET lock_snapshot_json = ? WHERE id = ?').run(JSON.stringify(map), panel.id)
  }
  return { imageId, state: outcome.state, maxDeviation: outcome.deviation }
}

let phaseTwoRunning: Promise<void> | null = null
// Background: every pending image, one after another (never blocks the UI; errors are swallowed per image and retried on first view).
// Prompt 258 (OC-9): stops the background pass cleanly after the image in progress (a release must not close the library under it); resolves when it has stopped
let phaseTwoStop = false
export async function stopDisplayMigrationPhase2(): Promise<void> {
  if (!phaseTwoRunning) return
  phaseTwoStop = true
  await phaseTwoRunning.catch(() => undefined)
}

export function runDisplayMigrationPhase2(db: Database.Database, projectRoot: string): Promise<void> {
  if (isViewOnly()) return Promise.resolve()
  if (phaseTwoRunning) return phaseTwoRunning
  phaseTwoRunning = (async () => {
    const ids = (db.prepare('SELECT id FROM images WHERE display_migrated = 0').all() as Array<{ id: string }>).map((r) => r.id)
    phaseTwoStop = false
    for (const id of ids) {
      if (phaseTwoStop) break // Prompt 258 (OC-9): the auto-release stops it between images (the rest is done at the next open or on first view)
      try {
        await migrateImageDisplayPhase2(db, projectRoot, id)
      } catch {
        // retried the first time the image is shown
      }
    }
  })().finally(() => {
    phaseTwoRunning = null
  })
  return phaseTwoRunning
}

// The notice of §6B.9 is dismissed by writing 1 (not undoable: it is not an edit).
export function dismissDisplayMigrationNotice(db: Database.Database, imageId: string): void {
  assertWritable() // Prompt 167 (RP-6): a review package is view-only
  db.prepare('UPDATE images SET display_migrated = 1 WHERE id = ? AND display_migrated = 2').run(imageId)
}

