import crypto from 'node:crypto'
import type Database from 'better-sqlite3'
import { mutateMany } from './mutate'
import { assertFigurePanelUnlocked } from './figurePanelRepository'
import { DEFAULT_PANEL_SHAPE_STYLE, type PanelShapeRow, type PanelShapeType } from '../../shared/panelShapeTypes'

function now(): string {
  return new Date().toISOString()
}

function mutateShape(db: Database.Database, shapeId: string, updateFn: () => void, panelId?: string): void {
  if (panelId) assertFigurePanelUnlocked(db, panelId)
  mutateMany(db, [{ tableName: 'panel_shapes', entityId: shapeId, updateFn }], panelId ? { touchFigureIds: [panelId] } : undefined)
}

function panelIdForShape(db: Database.Database, shapeId: string): string | undefined {
  return (db.prepare('SELECT panel_id FROM panel_shapes WHERE id = ?').get(shapeId) as { panel_id: string } | undefined)?.panel_id
}

export interface InsertPanelShapeInput {
  panelId: string
  shapeType: PanelShapeType
  x: number
  y: number
  width: number
  height: number
  rotationDeg: number
  styleJson?: string // omitted -> DEFAULT_PANEL_SHAPE_STYLE (§10.6's own documented default)
  // §10.6.1 (row 46) — Text Box only. Omitted (undefined) -> NULL, correct for every other shape
  // type; the caller passes '' explicitly for a freshly-drawn Text Box (immediately followed by
  // entering text-edit mode), matching figure_cells' own "commit empty, then edit" convention.
  textValue?: string | null
}

// §10.6 — every panel_shapes write goes through the standard mutate() wrapper (§12.2), same as
// every other mutation in this document; no special undo mechanism needed. One row, one undo step.
export function insertPanelShape(db: Database.Database, input: InsertPanelShapeInput): { id: string } {
  const id = crypto.randomUUID()
  const styleJson = input.styleJson ?? JSON.stringify(DEFAULT_PANEL_SHAPE_STYLE)
  mutateShape(db, id, () =>
    db
      .prepare(
        `INSERT INTO panel_shapes (id, panel_id, shape_type, x, y, width, height, rotation_deg, style_json, created_at, text_value)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, input.panelId, input.shapeType, input.x, input.y, input.width, input.height, input.rotationDeg, styleJson, now(), input.textValue ?? null)
  , input.panelId)
  return { id }
}

// §10.6's handles (resize/rotate/move) — one committed UPDATE on mouseup, mirroring §10.5.1's own
// live-preview/single-commit pattern exactly (a UI-only ref during the drag, no DB writes per
// mousemove).
export interface PanelShapeGeometryUpdate {
  x: number
  y: number
  width: number
  height: number
  rotationDeg: number
}

export function updatePanelShapeGeometry(db: Database.Database, shapeId: string, geometry: PanelShapeGeometryUpdate): void {
  mutateShape(db, shapeId, () =>
    db
      .prepare('UPDATE panel_shapes SET x = ?, y = ?, width = ?, height = ?, rotation_deg = ? WHERE id = ?')
      .run(geometry.x, geometry.y, geometry.width, geometry.height, geometry.rotationDeg, shapeId)
  , panelIdForShape(db, shapeId))
}

// §10.6's Shape style panel — same json_patch mechanism every cell-style control already uses
// (§10.7), mirroring applyCellStylePatch's single-row shape exactly (figurePanelRepository.ts).
export function applyPanelShapeStylePatch(db: Database.Database, shapeId: string, stylePatchJson: string): void {
  mutateShape(db, shapeId, () => db.prepare('UPDATE panel_shapes SET style_json = json_patch(style_json, ?) WHERE id = ?').run(stylePatchJson, shapeId), panelIdForShape(db, shapeId))
}

// §10.6.1 (row 46) — Text Box's own commit-on-blur/Enter write. **Deliberate departure from
// spec.md's own literal "single `UPDATE panel_shapes SET text_value=?`" wording, flagged in the
// report**: mirrors figurePanelRepository.ts's own updateCellText exactly instead — text_value AND
// the per-character textVerticalScriptRanges (§10.7.3.1's shiftRangesAcrossEdit wiring, carried in
// the same edit session) are committed together in ONE UPDATE via json_patch on style_json, so one
// undo step can never revert the text but leave a stale range (or vice versa) — the same pairing
// hazard updateCellText's own comment already explains for the cell case.
export function updatePanelShapeText(db: Database.Database, shapeId: string, textValue: string, textVerticalScriptRangesJson: string): void {
  const stylePatch = `{"textVerticalScriptRanges":${textVerticalScriptRangesJson}}`
  mutateShape(db, shapeId, () =>
    db.prepare('UPDATE panel_shapes SET text_value = ?, style_json = json_patch(style_json, ?) WHERE id = ?').run(textValue, stylePatch, shapeId)
  , panelIdForShape(db, shapeId))
}

// Backspace/Delete with a shape selected — a plain row delete, no "empty state" ambiguity (§10.6:
// "a shape either exists or it doesn't").
export function deletePanelShape(db: Database.Database, shapeId: string): void {
  mutateShape(db, shapeId, () => db.prepare('DELETE FROM panel_shapes WHERE id = ?').run(shapeId), panelIdForShape(db, shapeId))
}

// Drawn in created_at order (oldest first) everywhere per §10.6's own stacking-order note — this
// is the one query every draw call site (on-screen, SVG export, PNG export) and getPanelWithContents
// all share.
export function listPanelShapesForPanel(db: Database.Database, panelId: string): PanelShapeRow[] {
  return db.prepare('SELECT * FROM panel_shapes WHERE panel_id = ? ORDER BY created_at').all(panelId) as PanelShapeRow[]
}
