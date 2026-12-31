// Prompt 234 (spec 10D AI-21, reading b) - the FINGERPRINT of a figure's saved picture: one hash over the STORED rows the figure's drawing depends on. The app stores
// it beside the picture it saves; the read-only MCP server recomputes it from the same rows to say whether the picture is still current. figure_panels has no
// edited-at column, and filesystem_items.last_edited_at also moves for things that do not change the look, so the rows themselves are hashed.
// Pure: rows in, hex string out (stableStringify + the Gallery's 106-bit hashString). The rows are read by src/main/aiFigurePictures/fingerprintRows.ts (SELECT only).
// What counts: the panel (incl. its lock snapshot), its rows, cells, merged-cell groups and floating shapes (a chart's stored settings and last drawn values are in
// its style_json); every crop the cells draw (and every crop a bound MW / protein label cell reads), the images those crops come from and the other channels of
// their image sets (display settings, orientation, tint, content hash), their MW marks and the marks' crop links, the crops' hidden channels; for a chart, its
// source image and that image's quantification areas with their saved results. What does not count: notes, tags, names of the figure, dates, the editor's state.
import { hashString, stableStringify } from './galleryHash'

export type Row = Record<string, unknown>

export interface FigureFingerprintRows {
  panel: Row
  rows: Row[]
  cells: Row[]
  groups: Row[]
  shapes: Row[]
  annotations: Row[]
  images: Row[]
  mwMarks: Row[]
  mwMarkCrops: Row[]
  hiddenChannels: Row[]
  quantRegions: Row[]
}

// columns that never change how a figure is drawn (a change to them must not make a saved picture look older)
const IGNORED: Record<'panel' | 'annotations' | 'images' | 'quantRegions', readonly string[]> = {
  panel: ['notes', 'export_preference'],
  annotations: ['notes', 'created_at', 'last_edited_at', 'replicate_group_id'],
  images: ['last_edited_at', 'uploaded_at', 'is_starred', 'acq_settings_text', 'acquisition_id', 'file_size_bytes', 'original_filename'],
  quantRegions: ['created_at', 'last_edited_at']
}

function without(row: Row, keys: readonly string[]): Row {
  const out: Row = { ...row }
  for (const k of keys) delete out[k]
  return out
}

// rows sorted by their own canonical text, so the order a query returned them in never matters
function canonical(rows: readonly Row[]): string[] {
  return rows.map((r) => stableStringify(r)).sort()
}

export const FIGURE_FINGERPRINT_VERSION = 1

export function figureFingerprint(input: FigureFingerprintRows): string {
  // Prompt 335 (FU-5): a figure without a unit setting hashes as it did before schema v37
  const panel = without(input.panel, IGNORED.panel)
  if (panel['mw_unit_position'] === null) delete panel['mw_unit_position']
  return hashString(
    stableStringify({
      v: FIGURE_FINGERPRINT_VERSION,
      panel,
      rows: canonical(input.rows),
      cells: canonical(input.cells),
      groups: canonical(input.groups),
      shapes: canonical(input.shapes),
      annotations: canonical(input.annotations.map((r) => without(r, IGNORED.annotations))),
      images: canonical(input.images.map((r) => without(r, IGNORED.images))),
      mwMarks: canonical(input.mwMarks),
      mwMarkCrops: canonical(input.mwMarkCrops),
      hiddenChannels: canonical(input.hiddenChannels),
      quantRegions: canonical(input.quantRegions.map((r) => without(r, IGNORED.quantRegions)))
    })
  )
}
