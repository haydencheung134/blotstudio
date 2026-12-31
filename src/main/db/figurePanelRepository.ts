import crypto from 'node:crypto'
import { groupValue } from './mwMarkRepository'
import path from 'node:path'
import { assertWritable, isViewOnly } from '../viewOnly'
import fs from 'node:fs/promises'
import type Database from 'better-sqlite3'
import { currentCommandSeq, encodeEntityId, mutate, mutateMany, nextCanonicalFigureEditedAt, withdrawCommand, type MutationChange } from './mutate'
import { HEIGHT_MAX, HEIGHT_MIN } from '../../shared/cropHeightHandle'
import { expandRectangleToWholeCells, mergeHardValidationError, mwLabelCellsOf, sortCellsTopLeft, type CellShapeType, type SelectionBoundingBox } from '../../shared/figureLayout'
import { deriveInitialFrame, derivePerpExtent, frameLength, frameToRectangleGeometry, type CropFrame } from '../../shared/figureCellFrame'
import { getAnnotation } from './annotationRepository'
import { marksForCropSide, type MwMarkCropCandidate, type MwMarkWithValue } from '../../shared/mwMarkGeometry'
import { tryParseBoundAnnotationJson, type BoundAnnotationRef, type SideRelativeToImage } from '../../shared/boundAnnotationCell'
import type { AnnotationGeometry, AnnotationRow, AnnotationTool } from '../../shared/annotationTypes'
import type { MwMarkRow } from '../../shared/mwMarkTypes'
import { detectImageMimeType, MIME_SNIFF_LENGTH } from '../import/fileSignature'
import { readHeader } from '../import/importPipeline'
import { sha256Stream } from '../import/hash'
import { renameToReadable } from '../storage/originalFilesRename'
import { persistPreparedStats, prepareOriginal } from '../import/prepareOriginal'
import { rasterizeSvgToPng } from '../import/rasterizeSvg'
import { listPanelShapesForPanel } from './panelShapeRepository'
import { blockersOf, clearContent, columnGapsJson, diffGridModel, emptyCell, fillHoles, loadGridSnapshot, mendUncoveredSlots, mergeBoxes, modelFromSnapshot, moveContent, normaliseGroups, rowIndexMap, slotIndex, splitGroupInModel, type MergeBox } from './figureGridModel'
import { slotName } from '../../shared/figureGridInvariants'
import { cropIsFigureGeometry, deriveCropCells, editCropFromCell } from './cropCellModel'
import type {
  CellClipboard,
  CellGroupRow,
  CellStylePatchEntry,
  CreateBlankPanelInput,
  CreatePanelFromSourceInput,
  FigureCellRow,
  FigurePanelContents,
  FigurePanelRow,
  FigureLockSnapshotMap,
  FigureRowRow,
  FillRangeInput,
  MergeSplitOption,
  OkOrError,
  ResolvedBoundAnnotation
} from '../../shared/figurePanelTypes'

import { asMwUnitPosition, MW_UNIT_STYLE_KEY, mwUnitPositionOf, NEW_FIGURE_UNIT_POSITION, ownMwUnitPosition, type MwUnitPosition } from '../../shared/mwUnitLayout'

export const FIGURE_LOCKED_ERROR = 'This figure is locked.'

export function assertFigurePanelUnlocked(db: Database.Database, panelId: string): void {
  assertWritable() // Prompt 178 follow-up: a review package's figures are locked (LK-3); there the refusal is `view only`, not the lock
  const row = db.prepare('SELECT locked_at FROM figure_panels WHERE id = ?').get(panelId) as { locked_at: string | null } | undefined
  if (row?.locked_at !== null && row?.locked_at !== undefined) throw new Error(FIGURE_LOCKED_ERROR)
}

function mutatePanelMany(db: Database.Database, panelId: string, changes: readonly MutationChange[]): void {
  assertFigurePanelUnlocked(db, panelId)
  mutateMany(db, changes, { touchFigureIds: [panelId] })
}

function panelIdForCell(db: Database.Database, cellId: string): string | undefined {
  return (db.prepare('SELECT fr.panel_id FROM figure_cells fc JOIN figure_rows fr ON fr.id = fc.row_id WHERE fc.id = ?').get(cellId) as { panel_id: string } | undefined)?.panel_id
}

function panelIdForRow(db: Database.Database, rowId: string): string | undefined {
  return (db.prepare('SELECT panel_id FROM figure_rows WHERE id = ?').get(rowId) as { panel_id: string } | undefined)?.panel_id
}

// `more`: other changes of the same undo step
function mutateCell(db: Database.Database, cellId: string, updateFn: () => void, more: readonly MutationChange[] = []): void {
  const panelId = panelIdForCell(db, cellId)
  if (panelId) assertFigurePanelUnlocked(db, panelId)
  mutateMany(db, [{ tableName: 'figure_cells', entityId: cellId, updateFn }, ...more], panelId ? { touchFigureIds: [panelId] } : undefined)
}

function mutateRow(db: Database.Database, rowId: string, updateFn: () => void): void {
  const panelId = panelIdForRow(db, rowId)
  if (panelId) assertFigurePanelUnlocked(db, panelId)
  mutate(db, 'figure_rows', rowId, updateFn, panelId ? { touchFigureIds: [panelId] } : undefined)
}

function assertPanelsUnlocked(db: Database.Database, panelIds: readonly string[]): void {
  for (const panelId of panelIds) assertFigurePanelUnlocked(db, panelId)
}

const DEFAULT_COLUMN_WIDTH = 40
const DEFAULT_INITIAL_ROW_COUNT = 5

// 10.4.2 (rev 225): the row of a new Blank figure whose lane columns start merged - the middle row; for an even number of rows, the upper of the two.
export function middleRowIndexFor(rowCount: number): number {
  return Math.max(0, Math.floor((rowCount - 1) / 2))
}

// §10.0.1's shared find-or-create-then-link tag logic, identical in shape to §8.3.8's
// addAnnotationTag — reused here as a batch of MutationChange entries so panel creation + its
// tags land in the SAME mutateMany() call, one undo step per §10.0.1's "one transaction, one
// undo step."
function tagChanges(db: Database.Database, panelId: string, tagNames: string[]): MutationChange[] {
  const changes: MutationChange[] = []
  const seen = new Set<string>()
  for (const raw of tagNames) {
    const trimmed = raw.trim()
    if (!trimmed || seen.has(trimmed.toLowerCase())) continue
    seen.add(trimmed.toLowerCase())
    const existing = db.prepare('SELECT id FROM tags WHERE name = ? COLLATE NOCASE').get(trimmed) as { id: string } | undefined
    const tagId = existing?.id ?? crypto.randomUUID()
    if (!existing) {
      changes.push({ tableName: 'tags', entityId: tagId, updateFn: () => db.prepare('INSERT INTO tags (id, name) VALUES (?,?)').run(tagId, trimmed) })
    }
    changes.push({
      tableName: 'figure_panel_tags',
      entityId: encodeEntityId('figure_panel_tags', { panel_id: panelId, tag_id: tagId }),
      updateFn: () => db.prepare('INSERT OR IGNORE INTO figure_panel_tags (panel_id, tag_id) VALUES (?,?)').run(panelId, tagId)
    })
  }
  return changes
}

function normalizeTagNames(tagNames: readonly string[]): string[] {
  const names: string[] = []
  const seen = new Set<string>()
  for (const raw of tagNames) {
    const trimmed = raw.trim()
    const key = trimmed.toLowerCase()
    if (!trimmed || seen.has(key)) continue
    seen.add(key)
    names.push(trimmed)
  }
  return names
}

function isFigurePanelTarget(db: Database.Database, panelId: string): boolean {
  return (
    db.prepare("SELECT 1 FROM filesystem_items WHERE id = ? AND type IN ('figurePanel', 'figurePanelTemplate')").get(panelId) !== undefined
  )
}

// P4.6: names, rather than the listing's comma-joined display string, are the authoritative
// editing payload. Returning undefined keeps a missing or wrong-type target distinct from a
// valid untagged panel.
export function getFigurePanelTagNames(db: Database.Database, panelId: string): string[] | undefined {
  if (!isFigurePanelTarget(db, panelId)) return undefined
  return db
    .prepare(
      `SELECT t.name
       FROM figure_panel_tags fpt
       JOIN tags t ON t.id = fpt.tag_id
       WHERE fpt.panel_id = ?
       ORDER BY t.name COLLATE NOCASE`
    )
    .all(panelId)
    .map((row) => (row as { name: string }).name)
}

// P4.6: replace one panel's complete association set. The desired/stored comparison happens
// before mutateMany so a case/whitespace-only save creates neither history nor an Edited touch.
export function replaceFigurePanelTagNames(db: Database.Database, panelId: string, requestedNames: readonly string[]): boolean {
  if (!isFigurePanelTarget(db, panelId)) return false

  const desiredNames = normalizeTagNames(requestedNames)
  const stored = db
    .prepare(
      `SELECT t.id, t.name
       FROM figure_panel_tags fpt
       JOIN tags t ON t.id = fpt.tag_id
       WHERE fpt.panel_id = ?`
    )
    .all(panelId) as Array<{ id: string; name: string }>
  const storedByKey = new Map(stored.map((tag) => [tag.name.toLowerCase(), tag]))
  const desiredKeys = new Set(desiredNames.map((name) => name.toLowerCase()))

  if (storedByKey.size === desiredKeys.size && [...desiredKeys].every((key) => storedByKey.has(key))) return true

  const changes: MutationChange[] = []
  for (const tag of stored) {
    if (desiredKeys.has(tag.name.toLowerCase())) continue
    changes.push({
      tableName: 'figure_panel_tags',
      entityId: encodeEntityId('figure_panel_tags', { panel_id: panelId, tag_id: tag.id }),
      updateFn: () => db.prepare('DELETE FROM figure_panel_tags WHERE panel_id = ? AND tag_id = ?').run(panelId, tag.id)
    })
  }

  for (const name of desiredNames) {
    const key = name.toLowerCase()
    if (storedByKey.has(key)) continue
    const existing = db.prepare('SELECT id FROM tags WHERE name = ? COLLATE NOCASE').get(name) as { id: string } | undefined
    const tagId = existing?.id ?? crypto.randomUUID()
    if (!existing) {
      changes.push({
        tableName: 'tags',
        entityId: tagId,
        updateFn: () => db.prepare('INSERT INTO tags (id, name) VALUES (?, ?)').run(tagId, name)
      })
    }
    changes.push({
      tableName: 'figure_panel_tags',
      entityId: encodeEntityId('figure_panel_tags', { panel_id: panelId, tag_id: tagId }),
      updateFn: () => db.prepare('INSERT INTO figure_panel_tags (panel_id, tag_id) VALUES (?, ?)').run(panelId, tagId)
    })
  }

  // Locking freezes rendered content only; library metadata tags intentionally remain editable.
  mutateMany(db, changes, { touchFigureIds: [panelId] })
  return true
}

// §10.0.4 — the Details strip's Notes editor. One mutate() step that also advances the parent
// panel's Date Edited through the canonical allocator (touchFigureIds). Like tags, notes are library
// metadata and stay editable on a locked figure (locking freezes rendered content only). Unchanged
// text writes nothing: no history step, no Edited touch. Returns false for a missing/wrong-type target.
export function updateFigurePanelNotes(db: Database.Database, panelId: string, notes: string): boolean {
  if (!isFigurePanelTarget(db, panelId)) return false
  const row = db.prepare('SELECT notes FROM figure_panels WHERE id = ?').get(panelId) as { notes: string } | undefined
  if (!row) return false
  if (row.notes === notes) return true
  mutate(db, 'figure_panels', panelId, () => db.prepare('UPDATE figure_panels SET notes = ? WHERE id = ?').run(notes, panelId), { touchFigureIds: [panelId] })
  return true
}

// §10.0.1's default title — same auto-numbering convention as "Untitled image set N"
// (imageSetRepository.ts), counted across BOTH figurePanel and figurePanelTemplate rows since the
// form's Title field default is identical text regardless of which of the three creation paths
// (or the New Template variant) produced it.
export function nextUntitledPanelName(db: Database.Database): string {
  const count = (
    db.prepare(`SELECT COUNT(*) AS n FROM filesystem_items WHERE type IN ('figurePanel','figurePanelTemplate') AND is_archived = 0`).get() as {
      n: number
    }
  ).n
  return `Untitled figure ${count + 1}` // UI-17 (Prompt 172): one name, figure (was `Untitled figure panel N`)
}

// Run when the editor opens a figure (figurePanels:get): a slot no drawn cell covers (an old merge / split bug) can never be clicked, so it is
// mended in the stored figure - see mendUncoveredSlots. Not an edit of the user's: written outside the undo history and without touching the
// figure's edited time. A locked figure and a review package (view only) are left as they are. Returns the mended slots' names for the log.
export function mendUnclickableSlots(db: Database.Database, panelId: string): string[] {
  if (isViewOnly()) return []
  const before = loadGridSnapshot(db, panelId)
  if (!before.panel || before.panel.locked_at !== null) return []
  const model = modelFromSnapshot(before)
  const mended = mendUncoveredSlots(model, before)
  if (mended.length === 0) return []
  const changes = diffGridModel(db, panelId, before, model)
  db.transaction(() => {
    for (const change of changes) change.updateFn()
  })()
  return mended.map((m) => `${slotName(m.row, m.column)} (${m.how === 'freed' ? 'cell freed from a broken merge' : 'empty cell added'})`)
}

export function getPanelWithContents(db: Database.Database, panelId: string): FigurePanelContents | undefined {
  const panel = db.prepare('SELECT * FROM figure_panels WHERE id = ?').get(panelId) as FigurePanelRow | undefined
  if (!panel) return undefined
  const rows = db.prepare('SELECT * FROM figure_rows WHERE panel_id = ? ORDER BY row_order').all(panelId) as FigureRowRow[]
  const cells: FigureCellRow[] = []
  for (const row of rows) {
    cells.push(...(db.prepare('SELECT * FROM figure_cells WHERE row_id = ?').all(row.id) as FigureCellRow[]))
  }
  // Prompt 177 (CG-1 / CG-7): a crop cell shows its crop - every reader of a figure (canvas, export, passport, Gallery) gets the derived frame and height
  const shownCells = deriveCropCells(db, panel, cells)
  const groups = db.prepare('SELECT * FROM cell_groups WHERE panel_id = ?').all(panelId) as CellGroupRow[]
  const shapes = listPanelShapesForPanel(db, panelId)
  return { panel, rows, cells: shownCells, groups, shapes }
}

// §10.11 — snapshot only crop render inputs, rather than baking pixels. This keeps lock/unlock
// as one ordinary figure_panels mutation and therefore one history command.
function buildLockSnapshot(db: Database.Database, panelId: string, shownFrames: ReadonlyMap<string, string> = new Map()): FigureLockSnapshotMap {
  const rows = db.prepare(`
    SELECT fc.id AS cell_id, a.geometry_json, fc.crop_frame_json,
           i.gamma, i.contrast, i.brightness, i.inverted, i.content_hash, i.orientation,
           i.display_min, i.display_max, i.display_gamma
    FROM figure_cells fc
    JOIN figure_rows fr ON fr.id = fc.row_id
    JOIN annotations a ON a.id = fc.crop_annotation_id
    JOIN images i ON i.id = a.image_id
    WHERE fr.panel_id = ?
      AND fc.content_type = 'crop'
      AND fc.crop_frame_json IS NOT NULL
  `).all(panelId) as Array<{
    cell_id: string
    geometry_json: string
    crop_frame_json: string
    gamma: number
    contrast: number
    brightness: number
    inverted: number
    content_hash: string
    orientation: number
    display_min: number | null
    display_max: number | null
    display_gamma: number
  }>
  return Object.fromEntries(rows.map((row) => [row.cell_id, {
    geometry_json: row.geometry_json,
    crop_frame_json: shownFrames.get(row.cell_id) ?? row.crop_frame_json,
    gamma: row.gamma,
    contrast: row.contrast,
    brightness: row.brightness,
    inverted: row.inverted,
    content_hash: row.content_hash,
    orientation: row.orientation,
    // Prompt 133 (§6B): the four display numbers the crop was locked with (raw units). NULL min / max = the image had no stored window yet (full data range).
    ...(row.display_min !== null && row.display_max !== null ? { display_min: row.display_min, display_max: row.display_max } : {}),
    display_gamma: row.display_gamma
  }]))
}

// 2026-12-17 - the My Figures list's lock icon: one column, not the whole figure (every list row used to load the full figure, charts resolved, on every
// figure edit, which queued the open figure's own reload behind them).
export function isFigurePanelLocked(db: Database.Database, panelId: string): boolean {
  const row = db.prepare('SELECT locked_at FROM figure_panels WHERE id = ?').get(panelId) as { locked_at: string | null } | undefined
  return row?.locked_at != null
}

export function lockFigurePanel(db: Database.Database, panelId: string): OkOrError {
  const plan = planLockFigurePanel(db, panelId)
  if (!plan.ok) return plan
  mutateMany(db, plan.changes, { touchFigureIds: [panelId] })
  return { ok: true }
}

// Prompt 178 (LK-3): the lock as a plan, so Create review package can lock every chosen figure in ONE undo step (changes [] = already locked).
export function planLockFigurePanel(db: Database.Database, panelId: string): { ok: true; changes: MutationChange[] } | { ok: false; error: string } {
  const panel = db.prepare('SELECT locked_at FROM figure_panels WHERE id = ?').get(panelId) as { locked_at: string | null } | undefined
  if (!panel) return { ok: false, error: 'Figure not found.' }
  if (panel.locked_at !== null) return { ok: true, changes: [] }
  // Prompt 177 (CG-1): in a v31 library the figure shows its crops, so the lock takes what is SHOWN: a cell whose stored copy is behind its crop (the crop was
  // edited on the image) has the copy brought up to date in the same undo step, and the snapshot records the shown frame. What a lock does is unchanged.
  const stale = new Map<string, { frameJson: string; heightPx: number }>()
  if (cropIsFigureGeometry(db)) {
    const contents = getPanelWithContents(db, panelId)
    const stored = new Map<string, FigureCellRow>()
    for (const row of contents?.rows ?? []) {
      for (const c of db.prepare('SELECT * FROM figure_cells WHERE row_id = ?').all(row.id) as FigureCellRow[]) stored.set(c.id, c)
    }
    for (const shown of contents?.cells ?? []) {
      const before = stored.get(shown.id)
      if (!before || shown.crop_frame_json === null || shown.frame_height_px === null) continue
      if (before.crop_frame_json !== shown.crop_frame_json || before.frame_height_px !== shown.frame_height_px) stale.set(shown.id, { frameJson: shown.crop_frame_json, heightPx: shown.frame_height_px })
    }
  }
  const snapshotJson = JSON.stringify(buildLockSnapshot(db, panelId, new Map([...stale].map(([id, s]) => [id, s.frameJson]))))
  const changes: MutationChange[] = [
    ...[...stale].map(([cellId, s]): MutationChange => ({
      tableName: 'figure_cells',
      entityId: cellId,
      updateFn: () => db.prepare('UPDATE figure_cells SET crop_frame_json = ?, frame_height_px = ? WHERE id = ?').run(s.frameJson, s.heightPx, cellId)
    })),
    {
      tableName: 'figure_panels',
      entityId: panelId,
      updateFn: () => db.prepare('UPDATE figure_panels SET locked_at = ?, lock_snapshot_json = ? WHERE id = ?').run(new Date().toISOString(), snapshotJson, panelId)
    }
  ]
  return { ok: true, changes }
}

// Prompt 178 (LK-3): Create review package locks the chosen figures in the user's library BEFORE it copies them - ONE undo step for all of them (Ctrl+Z
// unlocks every one). `lockedIds` = the figures this call locked (those already locked are left as they were). A failed package hands the result back to
// releasePackageLock: the step is withdrawn when it is still the newest, otherwise those figures are unlocked by one more step.
export interface PackageLock {
  lockedIds: string[]
  commandSeq: number
}

export function lockFiguresForPackage(db: Database.Database, panelIds: readonly string[]): PackageLock {
  const changes: MutationChange[] = []
  const lockedIds: string[] = []
  for (const id of [...new Set(panelIds)]) {
    const plan = planLockFigurePanel(db, id)
    if (!plan.ok || plan.changes.length === 0) continue
    changes.push(...plan.changes)
    lockedIds.push(id)
  }
  if (changes.length === 0) return { lockedIds: [], commandSeq: 0 }
  mutateMany(db, changes, { touchFigureIds: lockedIds })
  return { lockedIds, commandSeq: currentCommandSeq(db) }
}

export function releasePackageLock(db: Database.Database, lock: PackageLock): void {
  if (lock.lockedIds.length === 0) return
  if (withdrawCommand(db, lock.commandSeq)) return
  const still = lock.lockedIds.filter((id) => (db.prepare('SELECT locked_at FROM figure_panels WHERE id = ?').get(id) as { locked_at: string | null } | undefined)?.locked_at)
  mutateMany(db, still.map((id): MutationChange => ({
    tableName: 'figure_panels',
    entityId: id,
    updateFn: () => db.prepare('UPDATE figure_panels SET locked_at = NULL, lock_snapshot_json = NULL WHERE id = ?').run(id)
  })), { touchFigureIds: still })
}

export function unlockFigurePanel(db: Database.Database, panelId: string): OkOrError {
  const panel = db.prepare('SELECT locked_at FROM figure_panels WHERE id = ?').get(panelId) as { locked_at: string | null } | undefined
  if (!panel) return { ok: false, error: 'Figure not found.' }
  if (panel.locked_at === null) return { ok: true }
  mutate(db, 'figure_panels', panelId, () =>
    db.prepare('UPDATE figure_panels SET locked_at = NULL, lock_snapshot_json = NULL WHERE id = ?').run(panelId),
  { touchFigureIds: [panelId] })
  return { ok: true }
}

// §10.0.1 "On submit — Blank": columnCount = numLanes + 2 (label columns), all columns default
// 40px (§10.7.1) except the leftmost/rightmost label columns, doubled to DEFAULT_COLUMN_WIDTH * 2
// (creation-time-only sizing, not a dynamically-maintained invariant as columns are later
// inserted/removed). Also seeds DEFAULT_INITIAL_ROW_COUNT real rows (with real per-lane cells,
// mirroring insertRow's cell-creation pattern) rather than leaving an empty grid shell — the
// renderer's earlier client-side-only placeholder-row scaffolding is being retired in favor of
// always having real rows from creation.
export function createBlankPanel(db: Database.Database, input: CreateBlankPanelInput): { id: string; name: string } {
  const columnCount = input.numLanes + 2
  const columnWidths = new Array(columnCount).fill(DEFAULT_COLUMN_WIDTH)
  columnWidths[0] = DEFAULT_COLUMN_WIDTH * 2
  columnWidths[columnCount - 1] = DEFAULT_COLUMN_WIDTH * 2
  const newPanelId = crypto.randomUUID()
  const ts = nextCanonicalFigureEditedAt(db)

  const rowIds = Array.from({ length: DEFAULT_INITIAL_ROW_COUNT }, () => crypto.randomUUID())
  // 10.4.2 (rev 225): a Blank figure starts with the MIDDLE row's lane columns (everything between the two label columns) merged into one cell, so
  // the first crop can go straight in at full width. Even row count: the upper of the two middle rows. One lane = nothing to merge.
  const middleRowIndex = middleRowIndexFor(rowIds.length)
  const laneCellIds = Array.from({ length: input.numLanes }, () => crypto.randomUUID())
  const mergeGroupId = crypto.randomUUID()
  const cellIdFor = (rowOrder: number, lane: number): string => (rowOrder === middleRowIndex && lane >= 1 && lane <= input.numLanes ? laneCellIds[lane - 1] : crypto.randomUUID())

  const changes: MutationChange[] = [
    {
      tableName: 'filesystem_items',
      entityId: newPanelId,
      updateFn: () =>
        db
          .prepare(
            `INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at)
             VALUES (?, ?, ?, ?, 0, 0, ?, ?)`
          )
          .run(newPanelId, input.parentId, input.asTemplate ? 'figurePanelTemplate' : 'figurePanel', input.title, ts, ts)
    },
    {
      tableName: 'figure_panels',
      entityId: newPanelId,
      updateFn: () =>
        db
          .prepare(
            `INSERT INTO figure_panels (id, is_template, column_count, column_widths_json, row_spacing, column_spacing, mw_pointer_width, mw_label_spacing, mw_label_font_size, show_gridlines, export_preference, notes, mw_unit_position)
             VALUES (?, ?, ?, ?, 0, 0, 10, 0, 9, 0, 'SVG', ?, ?)`
          )
          .run(newPanelId, input.asTemplate ? 1 : 0, columnCount, JSON.stringify(columnWidths), input.notes, NEW_FIGURE_UNIT_POSITION)
    },
    ...tagChanges(db, newPanelId, input.tagNames),
    ...rowIds.flatMap((rowId, rowOrder) => [
      {
        tableName: 'figure_rows',
        entityId: rowId,
        updateFn: () =>
          db
            .prepare('INSERT INTO figure_rows (id, panel_id, row_order, spacing_override, height_override) VALUES (?,?,?,NULL,NULL)')
            .run(rowId, newPanelId, rowOrder)
      },
      ...Array.from({ length: columnCount }, (_, lane) => {
        const cellId = cellIdFor(rowOrder, lane)
        return {
          tableName: 'figure_cells',
          entityId: cellId,
          updateFn: () =>
            db
              .prepare(`INSERT INTO figure_cells (id, row_id, column_start, column_span, content_type, style_json) VALUES (?,?,?,1,'empty','{"wrap":false}')`)
              .run(cellId, rowId, lane)
        }
      })
    ])
  ]
  if (input.numLanes > 1) {
    // the merge itself (same shape mergeCells writes): the group row first, then the primary spans, then the hidden members point at the group
    const [primaryId, ...memberIds] = laneCellIds
    const middleRowId = rowIds[middleRowIndex]
    const membersJson = JSON.stringify(memberIds.map((id, i) => ({ cellId: id, originalColumnStart: i + 2, originalRowId: middleRowId })))
    changes.push(
      {
        tableName: 'cell_groups',
        entityId: mergeGroupId,
        updateFn: () => db.prepare('INSERT INTO cell_groups (id, panel_id, primary_cell_id, member_cell_ids_json) VALUES (?,?,?,?)').run(mergeGroupId, newPanelId, primaryId, membersJson)
      },
      {
        tableName: 'figure_cells',
        entityId: primaryId,
        updateFn: () => db.prepare('UPDATE figure_cells SET column_span = ?, cell_group_id = ? WHERE id = ?').run(input.numLanes, mergeGroupId, primaryId)
      },
      ...memberIds.map((id) => ({
        tableName: 'figure_cells',
        entityId: id,
        updateFn: () => db.prepare('UPDATE figure_cells SET cell_group_id = ? WHERE id = ?').run(mergeGroupId, id)
      }))
    )
  }
  mutateMany(db, changes)
  return { id: newPanelId, name: input.title }
}

// §10.0.1 "On submit — Based on previous figure / From template", also backing the two
// template-specific right-click clone actions and plain right-click Duplicate (see
// CreatePanelFromSourceInput's doc comment for how the two booleans map to each caller).
// column_count/column_widths_json/row_spacing/column_spacing/mw_* are inherited from the source; notes/tags are
// NOT (same reasoning as annotation duplicate/paste choosing what does/doesn't carry over,
// §8.3.3/§8.3.4) — they come from the form fields instead.
export function createPanelFromSource(db: Database.Database, input: CreatePanelFromSourceInput): { id: string; name: string } {
  const sourcePanel = db.prepare('SELECT * FROM figure_panels WHERE id = ?').get(input.sourceId) as FigurePanelRow | undefined
  if (!sourcePanel) throw new Error(`Source panel not found: ${input.sourceId}`)

  const newPanelId = crypto.randomUUID()
  const ts = nextCanonicalFigureEditedAt(db)
  const changes: MutationChange[] = [
    {
      tableName: 'filesystem_items',
      entityId: newPanelId,
      updateFn: () =>
        db
          .prepare(
            `INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at)
             VALUES (?, ?, ?, ?, 0, 0, ?, ?)`
          )
          .run(newPanelId, input.parentId, input.asTemplate ? 'figurePanelTemplate' : 'figurePanel', input.title, ts, ts)
    },
    {
      tableName: 'figure_panels',
      entityId: newPanelId,
      updateFn: () =>
        db
          .prepare(
            `INSERT INTO figure_panels (id, is_template, column_count, column_widths_json, row_spacing, column_spacing, mw_pointer_width, mw_label_spacing, mw_label_font_size, show_gridlines, export_preference, notes, column_spacings_json, mw_unit_position)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            newPanelId,
            input.asTemplate ? 1 : 0,
            sourcePanel.column_count,
            sourcePanel.column_widths_json,
            sourcePanel.row_spacing,
            sourcePanel.column_spacing,
            sourcePanel.mw_pointer_width,
            sourcePanel.mw_label_spacing,
            sourcePanel.mw_label_font_size,
            sourcePanel.show_gridlines,
            sourcePanel.export_preference,
            input.notes,
            sourcePanel.column_spacings_json ?? null,
            sourcePanel.mw_unit_position ?? null // FU-2: a copy, a template and a figure from a template keep the setting
          )
    }
  ]

  // Clone every figure_rows/figure_cells/cell_groups row, remapping ids — crop_annotation_id
  // references are preserved as-is UNLESS stripImages is set (the two template-clone actions),
  // in which case content_type resets to 'empty' and every crop-specific field clears wherever it
  // was 'crop'. Merge/group structure (cell_group_id, cell_groups rows) is preserved either way —
  // stripping images doesn't touch layout structure, only crop content.
  const sourceRows = db.prepare('SELECT * FROM figure_rows WHERE panel_id = ? ORDER BY row_order').all(input.sourceId) as FigureRowRow[]
  const rowIdMap = new Map<string, string>()
  for (const row of sourceRows) {
    const newRowId = crypto.randomUUID()
    rowIdMap.set(row.id, newRowId)
    changes.push({
      tableName: 'figure_rows',
      entityId: newRowId,
      updateFn: () =>
        db
          .prepare('INSERT INTO figure_rows (id, panel_id, row_order, spacing_override, height_override) VALUES (?,?,?,?,?)')
          .run(newRowId, newPanelId, row.row_order, row.spacing_override, row.height_override)
    })
  }

  const sourceCells: FigureCellRow[] = []
  for (const row of sourceRows) {
    sourceCells.push(...(db.prepare('SELECT * FROM figure_cells WHERE row_id = ?').all(row.id) as FigureCellRow[]))
  }
  const cellIdMap = new Map<string, string>()
  for (const cell of sourceCells) cellIdMap.set(cell.id, crypto.randomUUID())

  const sourceGroupIds = [...new Set(sourceCells.map((c) => c.cell_group_id).filter((x): x is string => x !== null))]
  const groupIdMap = new Map<string, string>()
  for (const gid of sourceGroupIds) groupIdMap.set(gid, crypto.randomUUID())

  for (const cell of sourceCells) {
    const newCellId = cellIdMap.get(cell.id)!
    const newRowId = rowIdMap.get(cell.row_id)!
    const stripThisCell = input.stripImages && cell.content_type === 'crop'
    const contentType = stripThisCell ? 'empty' : cell.content_type
    const textValue = stripThisCell ? null : cell.text_value
    const cropAnnotationId = stripThisCell ? null : cell.crop_annotation_id
    const cropFrameJson = stripThisCell ? null : cell.crop_frame_json
    const frameHeightPx = stripThisCell ? null : cell.frame_height_px
    const newGroupId = cell.cell_group_id ? (groupIdMap.get(cell.cell_group_id) ?? null) : null
    changes.push({
      tableName: 'figure_cells',
      entityId: newCellId,
      updateFn: () =>
        db
          .prepare(
            `INSERT INTO figure_cells (id, row_id, column_start, column_span, row_span, content_type, text_value, crop_annotation_id, crop_frame_json, frame_height_px, cell_group_id, style_json, bracket_value, cell_shape_type, cell_shape_color)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
          )
          .run(
            newCellId,
            newRowId,
            cell.column_start,
            cell.column_span,
            cell.row_span,
            contentType,
            textValue,
            cropAnnotationId,
            cropFrameJson,
            frameHeightPx,
            newGroupId,
            cell.style_json,
            cell.bracket_value,
            cell.cell_shape_type,
            cell.cell_shape_color
          )
    })
  }

  for (const gid of sourceGroupIds) {
    const group = db.prepare('SELECT * FROM cell_groups WHERE id = ?').get(gid) as CellGroupRow
    const newGid = groupIdMap.get(gid)!
    const newPrimaryCellId = cellIdMap.get(group.primary_cell_id)!
    // §10.3.1's post-rectangle-merge shape: {cellId, originalColumnStart, originalRowId} — a
    // real, confirmed bug fixed here (found while implementing §8.4.2, outside its own scope):
    // originalRowId still pointed at the SOURCE panel's own row id, unremapped, so splitting a
    // cloned vertical merge would move a cell back into the source panel's row rather than the
    // clone's own. cellId already went through cellIdMap; originalRowId needs the identical
    // rowIdMap remap this whole function already builds for every cell's own row_id above.
    const members = JSON.parse(group.member_cell_ids_json) as Array<{ cellId: string; originalColumnStart: number; originalRowId: string }>
    const remappedMembers = members.map((m) => ({
      cellId: cellIdMap.get(m.cellId) ?? m.cellId,
      originalColumnStart: m.originalColumnStart,
      originalRowId: rowIdMap.get(m.originalRowId) ?? m.originalRowId
    }))
    changes.push({
      tableName: 'cell_groups',
      entityId: newGid,
      updateFn: () =>
        db
          .prepare('INSERT INTO cell_groups (id, panel_id, primary_cell_id, member_cell_ids_json) VALUES (?,?,?,?)')
          .run(newGid, newPanelId, newPrimaryCellId, JSON.stringify(remappedMembers))
    })
  }

  // §10.6 / §10.6.2 - the figure's floating shapes come with it (a duplicate / a template made from it keeps its charts, arrows, text boxes).
  // Previously a clone silently dropped every panel_shapes row. A chart's lane alignment names a CELL of the source figure, so it is remapped to
  // the clone's matching cell (or dropped when that cell no longer holds a crop, e.g. a template made without images); its link to the source
  // image / regions is kept as it is. Original created_at values are kept so the stacking order is identical.
  for (const shape of listPanelShapesForPanel(db, input.sourceId)) {
    const newShapeId = crypto.randomUUID()
    let styleJson = shape.style_json
    if (shape.shape_type === 'chart') {
      try {
        const parsed = JSON.parse(styleJson) as { chart?: { alignCellId?: unknown } }
        const aligned = typeof parsed.chart?.alignCellId === 'string' ? parsed.chart.alignCellId : null
        if (parsed.chart && aligned !== null) {
          const mapped = cellIdMap.get(aligned)
          const stripped = input.stripImages && sourceCells.find((c) => c.id === aligned)?.content_type === 'crop'
          if (mapped && !stripped) parsed.chart.alignCellId = mapped
          else delete parsed.chart.alignCellId
          styleJson = JSON.stringify(parsed)
        }
      } catch {
        // an unreadable chart style is copied as it is (it draws the Unavailable placeholder in both figures)
      }
    }
    changes.push({
      tableName: 'panel_shapes',
      entityId: newShapeId,
      updateFn: () =>
        db
          .prepare(
            `INSERT INTO panel_shapes (id, panel_id, shape_type, x, y, width, height, rotation_deg, style_json, created_at, text_value)
             VALUES (?,?,?,?,?,?,?,?,?,?,?)`
          )
          .run(newShapeId, newPanelId, shape.shape_type, shape.x, shape.y, shape.width, shape.height, shape.rotation_deg, styleJson, shape.created_at, shape.text_value)
    })
  }

  changes.push(...tagChanges(db, newPanelId, input.tagNames))

  mutateMany(db, changes)
  return { id: newPanelId, name: input.title }
}

// §10.2 / Prompt 222 (MG-2) — column insertion at boundary k, Excel-like: every cell at/past k moves right by one and every row gets a new empty
// cell at k. Inserting STRICTLY inside a merge widens it by one (the new cells of the rows it covers become covered cells of it); inserting at its
// edge leaves it as it was. Built on the grid model (figureGridModel.ts), so every merge's member list follows; one mutateMany(), one undo step.
export function insertColumn(db: Database.Database, panelId: string, k: number): void {
  insertColumns(db, panelId, [k])
}

// Prompt 267 (MO-1/MO-2) - several columns in ONE write (one undo step): one new column at each boundary, a boundary named twice gets two. The
// boundaries are the grid's indices before the insert; they are applied right to left so each keeps its meaning. Same rules as insertColumn.
export function insertColumns(db: Database.Database, panelId: string, boundaries: number[]): void {
  if (boundaries.length === 0) return
  const before = loadGridSnapshot(db, panelId)
  const model = modelFromSnapshot(before)
  for (const k of [...boundaries].map((b) => Math.max(0, Math.min(b, model.columnCount))).sort((a, b) => b - a)) insertColumnInModel(model, k)
  mutatePanelMany(db, panelId, diffGridModel(db, panelId, before, model))
}

function insertColumnInModel(model: ReturnType<typeof modelFromSnapshot>, k: number): void {
  const boxes = mergeBoxes(model)
  const rowIndex = rowIndexMap(model)
  for (const cell of model.cells.values()) if (cell.column_start >= k) cell.column_start += 1
  const widened = boxes.filter((b) => b.c0 < k && k < b.c0 + b.columnSpan)
  for (const b of widened) model.cells.get(b.primaryId)!.column_span += 1
  for (const row of model.rows) {
    const r = rowIndex.get(row.id)!
    const inside = widened.find((b) => r >= b.r0 && r < b.r0 + b.rowSpan)
    const cell = emptyCell(row.id, k, inside ? inside.groupId : null)
    model.cells.set(cell.id, cell)
  }
  model.widths.splice(k, 0, DEFAULT_COLUMN_WIDTH)
  // FE-3 (Prompt 308): a new column brings one new gap of the figure's own spacing; the other gaps keep their values and sides
  if (model.columnGaps) model.columnGaps.splice(Math.min(k, model.columnGaps.length), 0, null)
  model.columnCount += 1
}

// §10.2 / Prompt 222 (MG-2) — column deletion, Excel-like (no longer refused because of a merge). Every cell in the column goes, every cell past
// it moves left. A merge the column crosses loses that column; if the merge's main cell was in it, the next covered cell (the one to its right)
// becomes the main cell and keeps the content. A merge that shrinks to one cell becomes a plain cell; a merge lying wholly in the column goes
// with it. One undo step.
export function deleteColumn(db: Database.Database, panelId: string, columnIndex: number): OkOrError {
  return deleteColumns(db, panelId, [columnIndex])
}

// 2026-12-17 user request — "Delete column" on several selected columns (the column counterpart of removeRows): every column goes in ONE
// mutateMany, so one undo brings them all back. Columns are removed right to left on the same model, each with deleteColumn's own rules.
export function deleteColumns(db: Database.Database, panelId: string, columnIndices: number[]): OkOrError {
  const before = loadGridSnapshot(db, panelId)
  const model = modelFromSnapshot(before)
  const going = [...new Set(columnIndices)].sort((a, b) => b - a)
  if (going.length === 0) return { ok: true }
  if (going.some((c) => c < 0 || c >= model.columnCount)) return { ok: false, error: 'There is no such column.' }
  if (model.columnCount - going.length < 1) return { ok: false, error: 'A figure keeps at least one column.' }
  for (const columnIndex of going) removeColumnFromModel(model, columnIndex)
  mutatePanelMany(db, panelId, diffGridModel(db, panelId, before, model))
  return { ok: true }
}

function removeColumnFromModel(model: ReturnType<typeof modelFromSnapshot>, columnIndex: number): void {
  const index = slotIndex(model)
  for (const b of mergeBoxes(model)) {
    if (columnIndex < b.c0 || columnIndex >= b.c0 + b.columnSpan) continue
    const primary = model.cells.get(b.primaryId)!
    if (b.columnSpan === 1) continue // the whole merge lies in this column: its cells go below, normaliseGroups drops the group
    if (b.c0 === columnIndex) {
      const heir = index.get(`${b.r0}:${columnIndex + 1}`)
      if (!heir) continue
      moveContent(primary, heir)
      heir.column_span = primary.column_span - 1
      heir.row_span = primary.row_span
      heir.cell_group_id = b.groupId
      model.groups.set(b.groupId, heir.id)
    } else {
      primary.column_span -= 1
    }
  }
  for (const cell of [...model.cells.values()]) {
    if (cell.column_start === columnIndex) model.cells.delete(cell.id)
    else if (cell.column_start > columnIndex) cell.column_start -= 1
  }
  model.widths.splice(columnIndex, 1)
  // FE-3 (Prompt 308): the column takes the gap after it with it (the last column: the gap before it)
  if (model.columnGaps && model.columnGaps.length > 0) model.columnGaps.splice(Math.min(columnIndex, model.columnGaps.length - 1), 1)
  model.columnCount -= 1
  normaliseGroups(model)
}

// §10.2 / Prompt 222 (MG-2) — row insertion at boundary k: the rows at/past k move down, the new row gets one empty cell per column. Inserting
// STRICTLY inside a merge that spans rows makes it one row taller (the new row's cells under it become covered cells); at its edge it is left
// alone. Never refused. One undo step.
export function insertRow(db: Database.Database, panelId: string, k: number): OkOrError {
  return insertRows(db, panelId, [k])
}

// Prompt 267 (MO-1/MO-2) - the row counterpart of insertColumns: one new row at each boundary (indices before the insert, applied bottom to
// top), one write, one undo step.
export function insertRows(db: Database.Database, panelId: string, boundaries: number[]): OkOrError {
  if (boundaries.length === 0) return { ok: true }
  const before = loadGridSnapshot(db, panelId)
  const model = modelFromSnapshot(before)
  for (const k of [...boundaries].map((b) => Math.max(0, Math.min(b, model.rows.length))).sort((a, b) => b - a)) insertRowInModel(model, panelId, k)
  mutatePanelMany(db, panelId, diffGridModel(db, panelId, before, model))
  return { ok: true }
}

function insertRowInModel(model: ReturnType<typeof modelFromSnapshot>, panelId: string, at: number): void {
  const widened = mergeBoxes(model).filter((b) => b.r0 < at && at < b.r0 + b.rowSpan)
  for (const b of widened) model.cells.get(b.primaryId)!.row_span += 1
  const newRow: FigureRowRow = { id: crypto.randomUUID(), panel_id: panelId, row_order: at, spacing_override: null, height_override: null }
  model.rows.splice(at, 0, newRow)
  for (let c = 0; c < model.columnCount; c++) {
    const inside = widened.find((b) => c >= b.c0 && c < b.c0 + b.columnSpan)
    const cell = emptyCell(newRow.id, c, inside ? inside.groupId : null)
    model.cells.set(cell.id, cell)
  }
}

// §10.2 / Prompt 222 (MG-2) — row deletion, Excel-like (no longer refused because of a merge spanning rows). The rows' cells go; a merge that
// spans other rows too loses the deleted ones; if its main cell's row goes, the cell below it (the first surviving row of the merge, same column)
// becomes the main cell and keeps the content. A merge down to one cell becomes plain; a merge wholly inside the deleted rows goes with them.
// The remaining rows are renumbered 0..N-1. Everything is written explicitly (no reliance on the row's cascade), so one undo restores it all.
export function removeRows(db: Database.Database, panelId: string, rowIds: string[]): OkOrError {
  const requested = new Set(rowIds)
  if (requested.size === 0) return { ok: true }
  const before = loadGridSnapshot(db, panelId)
  const model = modelFromSnapshot(before)
  const goingIndices = new Set(model.rows.map((r, i) => (requested.has(r.id) ? i : -1)).filter((i) => i >= 0))
  if (goingIndices.size === 0) return { ok: true }
  if (goingIndices.size >= model.rows.length) return { ok: false, error: 'A figure keeps at least one row.' } // Prompt 267: as deleteColumns keeps one column
  const index = slotIndex(model)
  for (const b of mergeBoxes(model)) {
    const spanned = Array.from({ length: b.rowSpan }, (_, i) => b.r0 + i)
    const lost = spanned.filter((r) => goingIndices.has(r)).length
    if (lost === 0 || lost === b.rowSpan) continue // untouched, or wholly deleted (normaliseGroups drops it)
    const primary = model.cells.get(b.primaryId)!
    if (goingIndices.has(b.r0)) {
      const firstSurvivor = spanned.find((r) => !goingIndices.has(r))!
      const heir = index.get(`${firstSurvivor}:${b.c0}`)
      if (!heir) continue
      moveContent(primary, heir)
      heir.column_span = primary.column_span
      heir.row_span = primary.row_span - lost
      heir.cell_group_id = b.groupId
      model.groups.set(b.groupId, heir.id)
    } else {
      primary.row_span -= lost
    }
  }
  const goingRowIds = new Set(model.rows.filter((_, i) => goingIndices.has(i)).map((r) => r.id))
  for (const cell of [...model.cells.values()]) if (goingRowIds.has(cell.row_id)) model.cells.delete(cell.id)
  model.rows = model.rows.filter((r) => !goingRowIds.has(r.id))
  normaliseGroups(model)
  mutatePanelMany(db, panelId, diffGridModel(db, panelId, before, model))
  return { ok: true }
}

export function deleteRow(db: Database.Database, rowId: string): OkOrError {
  const row = db.prepare('SELECT panel_id FROM figure_rows WHERE id = ?').get(rowId) as { panel_id: string } | undefined
  return row ? removeRows(db, row.panel_id, [rowId]) : { ok: true }
}

// The merges a move of rows [from, from+count) (or columns) to boundary `to` would cut: merges reaching into the moved block but not wholly
// inside it, and merges the boundary lands strictly inside (unless the whole move stays inside that merge, which reorderColumn allows).
function movedBlockers(boxes: MergeBox[], axis: 'row' | 'column', from: number, count: number, to: number): MergeBox[] {
  return boxes.filter((b) => {
    const start = axis === 'row' ? b.r0 : b.c0
    const end = start + (axis === 'row' ? b.rowSpan : b.columnSpan)
    if (end - start <= 1) return false
    if (start >= from && end <= from + count) return false // the merge moves whole with the block
    const touches = start < from + count && end > from
    const destinationInside = to > start && to < end
    if (!touches && !destinationInside) return false
    const fullyContained = axis === 'column' && from >= start && from + count <= end && to >= start && to <= end
    return !fullyContained
  })
}

// §10.2.1 — row drag-to-reorder. Prompt 222 (MG-4): a move that would cut a merge spanning rows is refused with the merges named
// (mergeBlockers); `splitBlockingMerges` splits exactly those and moves the row, in one undo step.
export function reorderRow(db: Database.Database, panelId: string, rowId: string, from: number, to: number, options: MergeSplitOption = {}): OkOrError {
  if (to === from || to === from + 1) return { ok: true } // dropped back where it started — no-op, no write
  const fromIndex = (db.prepare('SELECT id FROM figure_rows WHERE panel_id = ? ORDER BY row_order').all(panelId) as Array<{ id: string }>).findIndex((r) => r.id === rowId)
  if (fromIndex < 0) return { ok: true }
  return reorderRows(db, panelId, fromIndex, 1, to, options)
}

// Prompt 267 (MO-1/MO-2) - drag several side-by-side rows [from, from+count) to boundary `to` as one block: one write, one undo step. The same
// merge rules as one row (movedBlockers already takes a block): a merge wholly inside the block moves with it, a cut merge refuses the move.
export function reorderRows(db: Database.Database, panelId: string, from: number, count: number, to: number, options: MergeSplitOption = {}): OkOrError {
  if (count < 1 || (to >= from && to <= from + count)) return { ok: true } // dropped back within / where it started: no write
  const before = loadGridSnapshot(db, panelId)
  const model = modelFromSnapshot(before)
  if (from < 0 || from + count > model.rows.length || to < 0 || to > model.rows.length) return { ok: false, error: 'There is no such row.' }
  const blockers = movedBlockers(mergeBoxes(model), 'row', from, count, to)
  if (blockers.length > 0 && !options.splitBlockingMerges) {
    return { ok: false, error: 'This move would cut through merged cells.', mergeBlockers: blockersOf(blockers, model.columnCount) }
  }
  for (const b of blockers) splitGroupInModel(model, b.groupId)
  const moved = model.rows.splice(from, count)
  model.rows.splice(to > from ? to - count : to, 0, ...moved)
  mutatePanelMany(db, panelId, diffGridModel(db, panelId, before, model))
  return { ok: true }
}

// §10.2.1 — column drag-to-reorder. `spanWidth` (default 1) lets the caller move a CONTIGUOUS block of columns as one unit, starting at `from`.
// Merges (cells wider than one column) interact with a move in one of three ways:
//   1. UNRELATED, or moved whole inside the block — remapped like any other cell.
//   2. FULLY CONTAINED — every moved column AND the destination lie inside the merge's own range: only which width slots sum together changes;
//      a merge draws as ONE box, so every cell of that merge (main and covered) keeps its slot.
//   3. PARTIALLY TOUCHED — anything else would cut the merge: refused with the merges named (Prompt 222, MG-4: mergeBlockers);
//      `splitBlockingMerges` splits exactly those first, in the same undo step.
export function reorderColumn(db: Database.Database, panelId: string, from: number, to: number, spanWidth = 1, options: MergeSplitOption = {}): OkOrError {
  const before = loadGridSnapshot(db, panelId)
  const model = modelFromSnapshot(before)
  const blockers = movedBlockers(mergeBoxes(model), 'column', from, spanWidth, to)
  if (blockers.length > 0 && !options.splitBlockingMerges) {
    return { ok: false, error: 'This move would cut through merged cells.', mergeBlockers: blockersOf(blockers, model.columnCount) }
  }
  if (to >= from && to <= from + spanWidth) return { ok: true } // dropped back within/where it started — no-op
  for (const b of blockers) splitGroupInModel(model, b.groupId)
  const protectedGroupIds = new Set(
    mergeBoxes(model)
      .filter((b) => b.columnSpan > 1 && !(b.c0 >= from && b.c0 + b.columnSpan <= from + spanWidth))
      .filter((b) => from >= b.c0 && from + spanWidth <= b.c0 + b.columnSpan && to >= b.c0 && to <= b.c0 + b.columnSpan)
      .map((b) => b.groupId)
  )
  const movedWidths = model.widths.splice(from, spanWidth)
  const insertAt = to > from ? to - spanWidth : to
  model.widths.splice(insertAt, 0, ...movedWidths)
  const order = Array.from({ length: model.columnCount }, (_, i) => i)
  const movedOldIndices = order.splice(from, spanWidth)
  order.splice(insertAt, 0, ...movedOldIndices) // order[newIndex] = oldIndex
  const newIndexOf = new Map<number, number>()
  order.forEach((oldIndex, newIndex) => newIndexOf.set(oldIndex, newIndex))
  for (const cell of model.cells.values()) {
    if (cell.cell_group_id !== null && protectedGroupIds.has(cell.cell_group_id)) continue
    cell.column_start = newIndexOf.get(cell.column_start) ?? cell.column_start
  }
  mutatePanelMany(db, panelId, diffGridModel(db, panelId, before, model))
  return { ok: true }
}

// §10.3.1 — merge. Re-validates server-side (never trust the client alone) using the exact same
// pure check the renderer uses for live toolbar/menu enablement (figureLayout.ts). Superseded
// 2026-08-25 — now generalizes to a full 2D rectangle (vertically neighbouring cells, NxM blocks),
// not just a same-row horizontal run; the top-left cell (not just leftmost) becomes the primary,
// which now gets BOTH column_span and row_span set.
export function mergeCells(db: Database.Database, panelId: string, cellIds: string[]): OkOrError {
  const cells = cellIds
    .map((id) => db.prepare('SELECT * FROM figure_cells WHERE id = ?').get(id) as FigureCellRow | undefined)
    .filter((c): c is FigureCellRow => c !== undefined)
  const rows = db.prepare('SELECT * FROM figure_rows WHERE panel_id = ? ORDER BY row_order').all(panelId) as FigureRowRow[]

  const error = mergeHardValidationError(cells, rows)
  if (error) return { ok: false, error }

  const sorted = sortCellsTopLeft(cells, rows) // top-left cell becomes the primary — same "leftmost/topmost" convention, just now 2D
  const primary = sorted[0]
  const nonPrimary = sorted.slice(1)
  const rowIndexById = new Map(rows.map((r, i) => [r.id, i]))
  const rowIndexOf = (c: FigureCellRow): number => rowIndexById.get(c.row_id) ?? -1
  // Every cell reaching here has column_span==1/row_span==1 (already-merged cells were rejected
  // above), so column_start/rowIndexOf alone fully describe each one's single slot.
  const r0 = Math.min(...sorted.map(rowIndexOf))
  const r1 = Math.max(...sorted.map(rowIndexOf))
  const c0 = Math.min(...sorted.map((c) => c.column_start))
  const c1 = Math.max(...sorted.map((c) => c.column_start))
  const totalColumnSpan = c1 - c0 + 1
  const totalRowSpan = r1 - r0 + 1
  const groupId = crypto.randomUUID()
  // originalRowId replaces the old originalColumnSpan-only shape — a non-primary member's
  // pre-merge identity is fully described by (which row it physically lives in, its column_start);
  // its pre-merge column_span/row_span were always 1, so there's nothing else to capture for
  // restoring it on split.
  const membersJson = JSON.stringify(nonPrimary.map((c) => ({ cellId: c.id, originalColumnStart: c.column_start, originalRowId: c.row_id })))

  const changes: MutationChange[] = [
    {
      tableName: 'cell_groups',
      entityId: groupId,
      updateFn: () =>
        db.prepare('INSERT INTO cell_groups (id, panel_id, primary_cell_id, member_cell_ids_json) VALUES (?,?,?,?)').run(groupId, panelId, primary.id, membersJson)
    },
    {
      tableName: 'figure_cells',
      entityId: primary.id,
      // primary's own content_type/text_value/crop_annotation_id/etc. are untouched — merging
      // never alters what the primary cell contains, only how much space it spans.
      updateFn: () => db.prepare('UPDATE figure_cells SET column_span = ?, row_span = ?, cell_group_id = ? WHERE id = ?').run(totalColumnSpan, totalRowSpan, groupId, primary.id)
    },
    ...nonPrimary.map((cell) => ({
      tableName: 'figure_cells',
      entityId: cell.id,
      // Clears content on non-primary members so nothing stale lingers in a cell now excluded
      // from layout (§10.1's isLayoutVisible) — column_start/column_span/row_span deliberately
      // left untouched; irrelevant while hidden, restored exactly on split.
      updateFn: () =>
        db
          .prepare(`UPDATE figure_cells SET cell_group_id = ?, content_type = 'empty', text_value = NULL, crop_annotation_id = NULL, crop_frame_json = NULL, frame_height_px = NULL WHERE id = ?`)
          .run(groupId, cell.id)
    }))
  ]
  mutatePanelMany(db, panelId, changes)
  return { ok: true }
}

// 10.7.12 (rev 221) - draw a Trend Shape across a cell range: merge the range into one cell and fill it with the shape, in ONE
// mutateMany (one undo step). The range is re-grown to whole merged blocks here (never trust the client alone). Whatever is inside is
// OVERWRITTEN: every cell's content (text, crop, bound label) and shape is cleared and any merges inside are dissolved first (their group
// rows deleted), then - for more than one cell - the whole box becomes ONE new merge whose primary (top-left) cell gets the shape.
// A single-cell box is not a merge: it only gets the shape (its content is left alone, exactly like the icon drop). The primary keeps
// its own style_json. Refused on a locked figure like every figure edit.
export function fillRangeWithCellShape(db: Database.Database, panelId: string, box: SelectionBoundingBox, shapeType: CellShapeType, color: string): OkOrError {
  assertFigurePanelUnlocked(db, panelId)
  const rows = db.prepare('SELECT * FROM figure_rows WHERE panel_id = ? ORDER BY row_order').all(panelId) as FigureRowRow[]
  const rowIndexById = new Map(rows.map((r, i) => [r.id, i]))
  const rowIndexOf = (c: FigureCellRow): number => rowIndexById.get(c.row_id) ?? -1
  const allCells = db.prepare('SELECT fc.* FROM figure_cells fc JOIN figure_rows fr ON fr.id = fc.row_id WHERE fr.panel_id = ?').all(panelId) as FigureCellRow[]
  const groups = db.prepare('SELECT * FROM cell_groups WHERE panel_id = ?').all(panelId) as CellGroupRow[]
  const groupById = new Map(groups.map((g) => [g.id, g]))
  const visible = allCells.filter((c) => c.cell_group_id === null || groupById.get(c.cell_group_id) === undefined || groupById.get(c.cell_group_id)!.primary_cell_id === c.id)
  if (box.r0 < 0 || box.c0 < 0 || box.r1 >= rows.length) return { ok: false, error: 'That range is outside the grid.' }
  const grown = expandRectangleToWholeCells(box, visible, rowIndexOf)

  // Every physical cell slot inside the box (a merge's hidden members keep their original row / column).
  const slots = allCells.filter((c) => {
    const r = rowIndexOf(c)
    return r >= grown.r0 && r <= grown.r1 && c.column_start >= grown.c0 && c.column_start <= grown.c1
  })
  const expected = (grown.r1 - grown.r0 + 1) * (grown.c1 - grown.c0 + 1)
  if (slots.length !== expected) return { ok: false, error: 'That range is outside the grid.' }

  if (slots.length === 1) {
    const only = slots[0]
    mutatePanelMany(db, panelId, [
      { tableName: 'figure_cells', entityId: only.id, updateFn: () => db.prepare('UPDATE figure_cells SET cell_shape_type = ?, cell_shape_color = ? WHERE id = ?').run(shapeType, color, only.id) }
    ])
    return { ok: true }
  }

  const sorted = sortCellsTopLeft(slots, rows)
  const primary = sorted[0]
  const nonPrimary = sorted.slice(1)
  const groupId = crypto.randomUUID()
  const totalColumnSpan = grown.c1 - grown.c0 + 1
  const totalRowSpan = grown.r1 - grown.r0 + 1
  const membersJson = JSON.stringify(nonPrimary.map((c) => ({ cellId: c.id, originalColumnStart: c.column_start, originalRowId: c.row_id })))
  const slotIds = new Set(slots.map((c) => c.id))
  const oldGroupIds = [...new Set(slots.flatMap((c) => (c.cell_group_id ? [c.cell_group_id] : [])))].filter((id) => {
    const g = groupById.get(id)
    return g !== undefined && slotIds.has(g.primary_cell_id)
  })

  const clear = `content_type = 'empty', text_value = NULL, crop_annotation_id = NULL, crop_frame_json = NULL, frame_height_px = NULL`
  const changes: MutationChange[] = [
    {
      tableName: 'cell_groups',
      entityId: groupId,
      updateFn: () => db.prepare('INSERT INTO cell_groups (id, panel_id, primary_cell_id, member_cell_ids_json) VALUES (?,?,?,?)').run(groupId, panelId, primary.id, membersJson)
    },
    {
      tableName: 'figure_cells',
      entityId: primary.id,
      updateFn: () =>
        db
          .prepare(`UPDATE figure_cells SET ${clear}, column_span = ?, row_span = ?, cell_group_id = ?, cell_shape_type = ?, cell_shape_color = ? WHERE id = ?`)
          .run(totalColumnSpan, totalRowSpan, groupId, shapeType, color, primary.id)
    },
    ...nonPrimary.map((cell) => ({
      tableName: 'figure_cells',
      entityId: cell.id,
      updateFn: () =>
        db.prepare(`UPDATE figure_cells SET ${clear}, column_span = 1, row_span = 1, cell_group_id = ?, cell_shape_type = NULL, cell_shape_color = NULL WHERE id = ?`).run(groupId, cell.id)
    })),
    // The merges that used to be inside the range: their rows go last, once no cell points at them any more.
    ...oldGroupIds.map((id) => ({ tableName: 'cell_groups', entityId: id, updateFn: () => db.prepare('DELETE FROM cell_groups WHERE id = ?').run(id) }))
  ]
  mutatePanelMany(db, panelId, changes)
  return { ok: true }
}

// 10.4.2 (rev 225) - draw an armed crop across cells of ONE row: merge the covered cells into one and insert the crop at the merged WIDTH, in ONE
// mutateMany (one undo step: merge + insertion + auto neighbour labels + the row stretch, which is just the new frame_height_px read by
// computeLayout). The range is re-grown to whole merged blocks here (never trust the client alone) and must stay a single row. Whatever is inside
// is OVERWRITTEN exactly as the Trend Shape range draw does (content cleared, inner merges dissolved) - including an auto-inserted neighbour label
// that happens to lie inside the span. The crop is inserted by the SAME planner insertCropIntoCell uses, so the labels still appear just OUTSIDE
// the merged block. `cellWidthPx` is the box's pixel width from the renderer's layout (like insertCropIntoCell's). Refused on a locked figure.
export function drawCropAcrossCells(
  db: Database.Database,
  panelId: string,
  annotationId: string,
  box: SelectionBoundingBox,
  cellWidthPx: number,
  autoProteinLabelNameSource?: 'protein'
): OkOrError {
  assertFigurePanelUnlocked(db, panelId)
  const ann = getAnnotation(db, annotationId)
  if (!ann) return { ok: false, error: 'That crop no longer exists.' }
  const rows = db.prepare('SELECT * FROM figure_rows WHERE panel_id = ? ORDER BY row_order').all(panelId) as FigureRowRow[]
  const rowIndexById = new Map(rows.map((r, i) => [r.id, i]))
  const rowIndexOf = (c: FigureCellRow): number => rowIndexById.get(c.row_id) ?? -1
  const allCells = db.prepare('SELECT fc.* FROM figure_cells fc JOIN figure_rows fr ON fr.id = fc.row_id WHERE fr.panel_id = ?').all(panelId) as FigureCellRow[]
  const groups = db.prepare('SELECT * FROM cell_groups WHERE panel_id = ?').all(panelId) as CellGroupRow[]
  const groupById = new Map(groups.map((g) => [g.id, g]))
  const visible = allCells.filter((c) => c.cell_group_id === null || groupById.get(c.cell_group_id) === undefined || groupById.get(c.cell_group_id)!.primary_cell_id === c.id)
  if (box.r0 < 0 || box.c0 < 0 || box.r1 >= rows.length) return { ok: false, error: 'That range is outside the grid.' }
  const grown = expandRectangleToWholeCells(box, visible, rowIndexOf)
  if (grown.r0 !== grown.r1) return { ok: false, error: 'A crop can only be drawn across cells of one row.' }

  const slots = allCells.filter((c) => rowIndexOf(c) === grown.r0 && c.column_start >= grown.c0 && c.column_start <= grown.c1)
  if (slots.length !== grown.c1 - grown.c0 + 1) return { ok: false, error: 'That range is outside the grid.' }
  const geometry = JSON.parse(ann.geometry_json) as AnnotationGeometry
  const sorted = sortCellsTopLeft(slots, rows)
  const primary = sorted[0]

  if (slots.length === 1) {
    mutatePanelMany(db, panelId, buildInsertCropChanges(db, primary.id, annotationId, ann.tool, geometry, cellWidthPx, autoProteinLabelNameSource, { roundFrameHeight: true }))
    return { ok: true }
  }

  const nonPrimary = sorted.slice(1)
  const groupId = crypto.randomUUID()
  const totalColumnSpan = grown.c1 - grown.c0 + 1
  const membersJson = JSON.stringify(nonPrimary.map((c) => ({ cellId: c.id, originalColumnStart: c.column_start, originalRowId: c.row_id })))
  const slotIds = new Set(slots.map((c) => c.id))
  const oldGroupIds = [...new Set(slots.flatMap((c) => (c.cell_group_id ? [c.cell_group_id] : [])))].filter((id) => {
    const g = groupById.get(id)
    return g !== undefined && slotIds.has(g.primary_cell_id)
  })
  const clear = `content_type = 'empty', text_value = NULL, crop_annotation_id = NULL, crop_frame_json = NULL, frame_height_px = NULL`
  const changes: MutationChange[] = [
    {
      tableName: 'cell_groups',
      entityId: groupId,
      updateFn: () => db.prepare('INSERT INTO cell_groups (id, panel_id, primary_cell_id, member_cell_ids_json) VALUES (?,?,?,?)').run(groupId, panelId, primary.id, membersJson)
    },
    {
      tableName: 'figure_cells',
      entityId: primary.id,
      updateFn: () =>
        db
          .prepare(`UPDATE figure_cells SET ${clear}, column_span = ?, row_span = 1, cell_group_id = ?, cell_shape_type = NULL, cell_shape_color = NULL WHERE id = ?`)
          .run(totalColumnSpan, groupId, primary.id)
    },
    ...nonPrimary.map((cell) => ({
      tableName: 'figure_cells',
      entityId: cell.id,
      updateFn: () =>
        db.prepare(`UPDATE figure_cells SET ${clear}, column_span = 1, row_span = 1, cell_group_id = ?, cell_shape_type = NULL, cell_shape_color = NULL WHERE id = ?`).run(groupId, cell.id)
    })),
    ...oldGroupIds.map((id) => ({ tableName: 'cell_groups', entityId: id, updateFn: () => db.prepare('DELETE FROM cell_groups WHERE id = ?').run(id) })),
    // the crop + neighbour labels: the SAME planner as insertCropIntoCell, told the merged span it is about to have
    ...buildInsertCropChanges(db, primary.id, annotationId, ann.tool, geometry, cellWidthPx, autoProteinLabelNameSource, { columnSpan: totalColumnSpan, roundFrameHeight: true })
  ]
  mutatePanelMany(db, panelId, changes)
  return { ok: true }
}

// §10.3.1 — split. Prompt 222 (MG-1): every cell of the merge becomes a plain 1 x 1 cell AT ITS OWN SLOT (a covered cell never moves while it is
// covered, so its slot is where it belongs; the stored member list is no longer trusted for positions — a stale list put a cell on top of
// another and left a slot empty). A slot of the merge with no cell at all (left by an old bug) gets an empty cell, so Split always leaves a whole
// grid. Covered cells come back empty (their content was cleared when they were merged). One undo step.
export function splitCells(db: Database.Database, groupId: string): void {
  const group = db.prepare('SELECT * FROM cell_groups WHERE id = ?').get(groupId) as CellGroupRow | undefined
  if (!group) return
  const before = loadGridSnapshot(db, group.panel_id)
  const model = modelFromSnapshot(before)
  splitGroupInModel(model, groupId)
  mutatePanelMany(db, group.panel_id, diffGridModel(db, group.panel_id, before, model))
}

// Prompt 267 (MO-1/MO-2) - `Split cells` on a selection holding several merged cells: every one of them is split in ONE write (one undo step),
// each by splitCells' own rules. Groups of another figure are ignored.
export function splitCellGroups(db: Database.Database, panelId: string, groupIds: string[]): void {
  const before = loadGridSnapshot(db, panelId)
  const model = modelFromSnapshot(before)
  const ours = [...new Set(groupIds)].filter((id) => model.groups.has(id))
  if (ours.length === 0) return
  for (const groupId of ours) splitGroupInModel(model, groupId)
  mutatePanelMany(db, panelId, diffGridModel(db, panelId, before, model))
}

// A cell counts as an eligible auto-label neighbor slot only if it's currently empty, or already
// holds a bound-annotation cell (safe to overwrite — it's this same auto-populated content, never
// arbitrary user text/a crop) — never clobbers real unrelated content.
function isAutoLabelSlot(cell: FigureCellRow | undefined): boolean {
  if (!cell) return false
  if (cell.content_type === 'empty') return true
  return tryParseBoundAnnotationJson(cell.text_value) !== null
}

// §10.4 — crop insertion (also backs §10.3's `Set image`, which is the same write scoped to
// whichever cell was right-clicked). `cellWidthPx` is passed in already resolved from the
// renderer's own layout (§10.1's cellPixelRect, which accounts for the cell's current
// column_span from prior merging) rather than recomputed here — column widths/merge state are
// renderer-side layout concerns, not something this function re-derives.
//
// **Post-launch addition — auto-inserted MW-label/protein-target neighbors.** By user request:
// inserting a crop now ALSO tries to populate the row cell immediately to its left with an
// MW-label (mirrored: tick on the RIGHT border, number to the tick's left, right-aligned — see
// drawMwLabels's own comment) and the cell immediately to its right with the plain protein-target
// text — but only into a genuinely eligible neighbor (`isAutoLabelSlot`: exists, and is either
// empty or already an auto-inserted bound-annotation cell — never a neighbor with real unrelated
// content). "Neighbor" is found by column-span adjacency (`column_start + column_span` /
// `column_start`), not a naive `column_start ± 1` — a neighbor can itself be a merged, multi-
// column cell. All of this (crop write + up to two label writes) is ONE mutateMany() call, so the
// whole insertion — crop and both auto-labels — is exactly one undo step, matching every other
// "one user action, one step" convention in this file. This is a SIMPLE FIXED default (left=MW,
// right=protein), not a per-panel setting — deferred, see `swapMwProteinSides` below for the
// per-crop escape hatch and its own note on why.
// §10.4.1 — extracted from insertCropIntoCell below so commitExternalImageIntoCell can compose
// the SAME crop-insertion writes into its OWN single mutateMany() call (one undo step covering
// the whole drop/paste action, not a second one just for the crop). Takes `tool`/`geometry`
// directly rather than re-reading them via getAnnotation(db, annotationId) — insertCropIntoCell
// itself still does that read (below), but commitExternalImageIntoCell's own new annotation row
// doesn't exist in the DB yet at the point it needs this (it's still just a queued MutationChange,
// not yet committed) — it already has `tool`/`geometry` in memory from constructing that same
// annotation moments earlier, so no DB read is needed there at all.
function buildInsertCropChanges(
  db: Database.Database,
  cellId: string,
  annotationId: string,
  tool: AnnotationTool,
  geometry: AnnotationGeometry,
  cellWidthPx: number,
  autoProteinLabelNameSource?: 'protein',
  // 10.4.2 (rev 225) - the range draw merges the cells in the SAME mutateMany, so the cell still has its pre-merge span in the database when
  // this plans the neighbour labels: `columnSpan` is the span it WILL have (the right neighbour is the cell after the whole merged width), and
  // `roundFrameHeight` makes the frame height round(width / aspect) as the draw specifies. Both are omitted by every other caller (unchanged).
  options?: { columnSpan?: number; roundFrameHeight?: boolean }
): MutationChange[] {
  const frame = deriveInitialFrame(tool, geometry)
  const naturalLength = frameLength(frame)
  const naturalPerpExtent = derivePerpExtent(tool, geometry)
  const rawFrameHeight = cellWidthPx * (naturalPerpExtent / naturalLength)
  const frameHeightPx = options?.roundFrameHeight ? Math.max(1, Math.round(rawFrameHeight)) : rawFrameHeight

  // Post-launch addition, per explicit user request: a newly-inserted crop cell automatically gets
  // a clean 2px solid black outline on all 4 edges (§4.1's borders shape, §10.7.5) — the same
  // per-edge full-replacement shape `applyBorderPreset`'s 'all' preset writes, applied here
  // unconditionally (not merged with whatever borders the cell had before, if any — a fresh crop
  // insertion always gets this same predictable outline, matching `Set image`'s own "replace
  // what's there" semantics for the rest of the cell's content).
  const autoBorderPatch = JSON.stringify({
    borders: {
      top: { lengthPct: 100, dashed: false, color: '#000000', thickness: 2 },
      left: { lengthPct: 100, dashed: false, color: '#000000', thickness: 2 },
      bottom: { lengthPct: 100, dashed: false, color: '#000000', thickness: 2 },
      right: { lengthPct: 100, dashed: false, color: '#000000', thickness: 2 }
    }
  })

  const changes: MutationChange[] = [
    {
      tableName: 'figure_cells',
      entityId: cellId,
      updateFn: () =>
        db
          .prepare(`UPDATE figure_cells SET content_type = 'crop', crop_annotation_id = ?, crop_frame_json = ?, frame_height_px = ?, style_json = json_patch(style_json, ?) WHERE id = ?`)
          .run(annotationId, JSON.stringify(frame), frameHeightPx, autoBorderPatch, cellId)
    }
  ]

  const cropCell = db.prepare(`SELECT * FROM figure_cells WHERE id = ?`).get(cellId) as FigureCellRow | undefined
  if (cropCell) {
    const leftCell = db.prepare(`SELECT * FROM figure_cells WHERE row_id = ? AND column_start + column_span = ?`).get(cropCell.row_id, cropCell.column_start) as
      | FigureCellRow
      | undefined
    const rightCell = db.prepare(`SELECT * FROM figure_cells WHERE row_id = ? AND column_start = ?`).get(cropCell.row_id, cropCell.column_start + (options?.columnSpan ?? cropCell.column_span)) as
      | FigureCellRow
      | undefined

    if (isAutoLabelSlot(leftCell)) {
      const mwRef: BoundAnnotationRef = { annotationId, sideRelativeToImage: 'right', valueType: 'bandAnnotation', version: 2, markSide: 'left', labelSide: 'left' }
      changes.push({
        tableName: 'figure_cells',
        entityId: leftCell!.id,
        updateFn: () => db.prepare(`UPDATE figure_cells SET content_type = 'text', text_value = ? WHERE id = ?`).run(JSON.stringify(mwRef), leftCell!.id)
      })
      // Prompt 342 (SU-2): an emptied cell keeps its format, but not the `Size unit` choice of the crop that was here
      if (leftCell!.content_type === 'empty' && ownMwUnitPosition(leftCell!.style_json) !== null) changes.push(mwUnitStyleChange(db, leftCell!.id, null))
    }
    if (isAutoLabelSlot(rightCell)) {
      const proteinRef: BoundAnnotationRef = {
        annotationId,
        sideRelativeToImage: 'left',
        valueType: 'bandAnnotation',
        version: 2,
        nameSource: autoProteinLabelNameSource ?? 'protein' // every insertion route labels with the PROTEIN name
      }
      changes.push({
        tableName: 'figure_cells',
        entityId: rightCell!.id,
        updateFn: () => db.prepare(`UPDATE figure_cells SET content_type = 'text', text_value = ? WHERE id = ?`).run(JSON.stringify(proteinRef), rightCell!.id)
      })
    }
  }

  return changes
}

// §10.4/completely unchanged external behavior — now a thin wrapper around
// buildInsertCropChanges (§10.4.1's own extraction), reading the annotation's tool/geometry from
// the DB first (this function's own callers always pass an annotationId that already exists as a
// real row, unlike commitExternalImageIntoCell's own in-memory case above).
export function insertCropIntoCell(
  db: Database.Database,
  cellId: string,
  annotationId: string,
  cellWidthPx: number,
  autoProteinLabelNameSource?: 'protein'
): void {
  const ann = getAnnotation(db, annotationId)
  if (!ann) throw new Error(`Annotation not found: ${annotationId}`)
  const geometry = JSON.parse(ann.geometry_json) as AnnotationGeometry
  const panelId = panelIdForCell(db, cellId)
  if (!panelId) return
  mutatePanelMany(db, panelId, buildInsertCropChanges(db, cellId, annotationId, ann.tool, geometry, cellWidthPx, autoProteinLabelNameSource))
}

// §10.4.1 — direct image input into an empty figure cell, via drag-and-drop (source.kind='file')
// or clipboard paste (source.kind='buffer', always a synthesized PNG from nativeImage.toPNG(),
// §10.4.1's own paste branch). Reuses the exact same underlying pipeline as a normal library
// upload (§8.2) and existing crop insertion (§10.4, via buildInsertCropChanges above) — no new
// content type, no new rendering, no new alignment/export code: a real `images` row through the
// identical generateRenditions/content_hash pipeline every other upload goes through -> a new
// whole-image `rectangle` annotation -> insertCropIntoCell's own writes. This is why row-height
// growth/auto-outline/auto-neighbor-labels all apply automatically, no new code for any of that.
//
// **[Judgment call, per explicit user instruction]** — spec.md's own STEP 2 (duplicate detection,
// an identical two-stage check to importFiles()'s own §8.2.2 mechanism, with a reuse-vs-import-
// as-new resolution) is deliberately NOT implemented here. Asked directly how that resolution
// should be surfaced for a single dropped/pasted file — the existing duplicate-resolution modal
// (App.tsx/useImportManager) is built around a BATCH file list with no way to chain "then use
// whichever image resulted to build a crop," so reusing it as-is wasn't a clean fit — the user
// said these direct insertions into a figure cell don't need to go through duplicate checking at
// all. So every drop/paste always creates a genuinely new `images` row, even if byte-identical to
// one already in the library; `hash`/`fileSizeBytes` are still computed and stored (the images
// table's own NOT NULL columns), just never queried against for a match. Flagged here since it's
// a real, deliberate deviation from spec.md's own literal STEP 2 text, not an oversight.
export async function commitExternalImageIntoCell(
  db: Database.Database,
  projectRoot: string,
  cellId: string,
  source: { kind: 'file'; path: string } | { kind: 'buffer'; buffer: Buffer },
  cellWidthPx: number
): Promise<OkOrError> {
  const panelId = panelIdForCell(db, cellId)
  if (!panelId) return { ok: false, error: 'Figure cell not found.' }
  assertFigurePanelUnlocked(db, panelId)
  // STEP 1 — get real bytes on disk + a hash, uniformly regardless of source. A 'file' source is
  // validated against the exact same matchesMagicBytes (detectImageMimeType) every normal upload
  // uses, including the new GIF/SVG cases (§10.4.1/§0.2) — rejected with the existing "Unsupported
  // file type." error, no confirmation dialog (drag-and-drop has no confirmation step at all; only
  // paste does, and a paste source is always already-known-good PNG bytes from the OS clipboard,
  // nothing to validate against a file-format allowlist).
  const newImageId = crypto.randomUUID()
  const originalsDir = path.join(projectRoot, 'assets', 'originals')
  await fs.mkdir(originalsDir, { recursive: true })

  let destPath: string
  let finalMimeType: string
  let name: string

  if (source.kind === 'file') {
    const header = await readHeader(source.path, MIME_SNIFF_LENGTH)
    const mimeType = detectImageMimeType(header)
    if (!mimeType) return { ok: false, error: 'Unsupported file type.' }
    name = path.basename(source.path)

    // §10.4.1 — SVG rasterized to PNG BEFORE generateRenditions ever runs, exactly like
    // commitImport()'s own identical handling (importPipeline.ts) — generateRenditions and
    // everything downstream sees a plain PNG, never raw SVG bytes. The original vector source is
    // not separately preserved (same trade-off already accepted for TIFF's own export-decode
    // normalization).
    if (mimeType === 'image/svg+xml') {
      const svgBuffer = await fs.readFile(source.path)
      const pngBuffer = await rasterizeSvgToPng(svgBuffer)
      destPath = path.join(originalsDir, `${newImageId}.png`)
      await fs.writeFile(destPath, pngBuffer)
      finalMimeType = 'image/png'
    } else {
      const ext = path.extname(source.path)
      destPath = path.join(originalsDir, `${newImageId}${ext}`)
      await fs.copyFile(source.path, destPath)
      finalMimeType = mimeType
    }
  } else {
    // Mirrors Save as New Image's exact shape (§8.3.6, annotationRepository.ts's
    // saveAnnotationAsNewImage): write the buffer to a fresh assets/originals/<newId>.png first,
    // then hash/size it the same way any other candidate file would be.
    destPath = path.join(originalsDir, `${newImageId}.png`)
    await fs.writeFile(destPath, source.buffer)
    finalMimeType = 'image/png'
    name = 'Pasted image'
  }

  const fileSizeBytes = (await fs.stat(destPath)).size
  const hash = await sha256Stream(destPath)
  destPath = await renameToReadable(destPath, name, newImageId, hash) // Prompt 272 (RN-1)
  const prepared = await prepareOriginal(projectRoot, newImageId, hash, destPath, finalMimeType)
  const rendition = prepared.rendition

  // STEP 2 — duplicate detection deliberately skipped, see this function's own header comment.

  // STEP 3 — a whole-image rectangle annotation, then ordinary crop insertion (buildInsertCropChanges,
  // extracted from insertCropIntoCell above) — composed into ONE mutateMany() below alongside the
  // filesystem_items/images/annotations inserts, so the whole "drop/paste an image" action is one
  // undo step. File-system side effects (the written original/renditions) inherit whatever undo
  // semantics the existing upload pipeline already has for them (§12.2's documented limitation —
  // undoing removes the DB rows but not the written files) — this feature doesn't invent new
  // file-cleanup-on-undo logic, it only reuses what's already there.
  const newAnnotationId = crypto.randomUUID()
  const geometry: AnnotationGeometry = { x: 0, y: 0, width: rendition.pixelWidth, height: rendition.pixelHeight, rotationDeg: 0 }
  const timestamp = new Date().toISOString()

  const changes: MutationChange[] = [
    {
      tableName: 'filesystem_items',
      entityId: newImageId,
      updateFn: () =>
        db
          .prepare(
            `INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at)
             VALUES (?, NULL, 'image', ?, 0, 0, ?, ?)`
          )
          .run(newImageId, name, timestamp, timestamp)
    },
    {
      tableName: 'images',
      entityId: newImageId,
      updateFn: () =>
        db
          .prepare(
            `INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, uploaded_at, last_edited_at,
                                 pixel_format, display_min, display_max, resolution_x, resolution_y, resolution_units, resolution_unit_name, nominal_max, saturation_value, display_gamma)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            newImageId, finalMimeType, name, rendition.pixelWidth, rendition.pixelHeight, fileSizeBytes, hash, timestamp, timestamp,
            prepared.pixelFormat, prepared.displayMin, prepared.displayMax,
            prepared.resolution?.x ?? null, prepared.resolution?.y ?? null, prepared.resolution?.units ?? null, prepared.resolution?.unitName ?? null,
            prepared.nominalMax, prepared.saturationValue, prepared.displayGamma
          )
    },
    {
      tableName: 'annotations',
      entityId: newAnnotationId,
      updateFn: () =>
        db
          .prepare(`INSERT INTO annotations (id,image_id,name,entry_name,protein_name,tool,geometry_json,created_at,last_edited_at) VALUES (?,?,?,?,?,?,?,?,?)`)
          .run(newAnnotationId, newImageId, '', '', '', 'rectangle', JSON.stringify(geometry), timestamp, timestamp)
    },
    ...buildInsertCropChanges(db, cellId, newAnnotationId, 'rectangle', geometry, cellWidthPx)
  ]
  mutatePanelMany(db, panelId, changes)
  persistPreparedStats(db, newImageId, prepared)
  return { ok: true }
}

// §10.3's new crop-cell menu item — swaps which neighbor has the MW-label vs. the protein-target
// (both position AND mirrored alignment, via `markSide`), rather than either cell's own
// in-place text<->marks toggle (`swapBoundAnnotationSide`, still separate and unchanged). No-op
// (no history entry) if either neighbor is missing or holds real unrelated content
// (`isAutoLabelSlot`) — this only ever rearranges the auto-inserted pair, never overwrites
// something else. **Deferred, per explicit user instruction:** a real per-panel default/"inherit
// from previous panel or template" setting was considered and intentionally NOT built yet — this
// per-crop swap is the only way to get the mirrored arrangement for now.
export function swapMwProteinSides(db: Database.Database, cropCellId: string): void {
  const cropCell = db.prepare(`SELECT * FROM figure_cells WHERE id = ?`).get(cropCellId) as FigureCellRow | undefined
  if (!cropCell || cropCell.content_type !== 'crop') return
  const leftCell = db.prepare(`SELECT * FROM figure_cells WHERE row_id = ? AND column_start + column_span = ?`).get(cropCell.row_id, cropCell.column_start) as
    | FigureCellRow
    | undefined
  const rightCell = db.prepare(`SELECT * FROM figure_cells WHERE row_id = ? AND column_start = ?`).get(cropCell.row_id, cropCell.column_start + cropCell.column_span) as
    | FigureCellRow
    | undefined
  if (!isAutoLabelSlot(leftCell) || !isAutoLabelSlot(rightCell)) return
  const leftRef = tryParseBoundAnnotationJson(leftCell!.text_value)
  const rightRef = tryParseBoundAnnotationJson(rightCell!.text_value)
  if (!leftRef && !rightRef) return // both empty — nothing to swap

  // Move what's currently on the right into the left slot, and vice versa — re-deriving
  // `labelSide` (NOT `markSide`) for whichever one is an MW-label ('right'-render-mode cell) so
  // its tick/number MIRRORING always matches its NEW grid position. `markSide` — which of the
  // crop's physical edges the marks are actually queried from — is deliberately left untouched:
  // the marks' real world-space position doesn't move just because the label cell's grid position
  // did, and re-deriving it here was the original bug (boundAnnotationCell.ts's own header
  // comment) that made marks vanish on swap.
  const panelId = panelIdForCell(db, cropCellId)
  if (!panelId) return
  const leftUnit = ownMwUnitPosition(leftCell!.style_json)
  const rightUnit = ownMwUnitPosition(rightCell!.style_json)
  mutatePanelMany(db, panelId, [
    // Prompt 342 (SU-2): the `Size unit` choice goes with the label
    ...(leftUnit === rightUnit ? [] : [mwUnitStyleChange(db, leftCell!.id, rightUnit), mwUnitStyleChange(db, rightCell!.id, leftUnit)]),
    {
      tableName: 'figure_cells',
      entityId: leftCell!.id,
      updateFn: () => {
        if (rightRef) {
          const moved: BoundAnnotationRef = rightRef.sideRelativeToImage === 'right' ? { ...rightRef, labelSide: 'left' } : rightRef
          db.prepare(`UPDATE figure_cells SET content_type = 'text', text_value = ? WHERE id = ?`).run(JSON.stringify(moved), leftCell!.id)
        } else {
          db.prepare(`UPDATE figure_cells SET content_type = 'empty', text_value = NULL WHERE id = ?`).run(leftCell!.id)
        }
      }
    },
    {
      tableName: 'figure_cells',
      entityId: rightCell!.id,
      updateFn: () => {
        if (leftRef) {
          const moved: BoundAnnotationRef = leftRef.sideRelativeToImage === 'right' ? { ...leftRef, labelSide: 'right' } : leftRef
          db.prepare(`UPDATE figure_cells SET content_type = 'text', text_value = ? WHERE id = ?`).run(JSON.stringify(moved), rightCell!.id)
        } else {
          db.prepare(`UPDATE figure_cells SET content_type = 'empty', text_value = NULL WHERE id = ?`).run(rightCell!.id)
        }
      }
    }
  ])
}

// §4.2/§8.4.1 — creates a bound-annotation cell (protein-target or MW-label), reusing the exact
// same crop-browser-selection mechanic §10.4 already established for ordinary crop insertion (no
// separate picker). Single-row `figure_cells` write, same mutate() (not mutateMany()) style as
// insertCropIntoCell above.
// `markSide` (post-launch fix, boundAnnotationCell.ts's own header comment) — which of the crop's
// two physical edges (per §8.4's nearest-crop-pairing model) an MW-label cell pulls marks from;
// meaningless/omitted for a 'left' (protein-target text) cell. `labelSide` (second post-launch
// fix, same file) — which side of the crop THIS CELL sits on in the grid, for tick/number
// mirroring only; defaults to `markSide` when omitted, matching every caller from before
// `labelSide` existed (manual insertion has always assumed the label cell's grid side matches the
// physical edge it queries). P54's `replaceContents` is used only after its renderer-side
// confirmation: its one mutateMany() write both clears a non-empty target's prior content and
// installs the new bound reference, so one undo restores the entire original row.
export function insertBoundAnnotationCell(
  db: Database.Database,
  cellId: string,
  annotationId: string,
  sideRelativeToImage: SideRelativeToImage,
  markSide?: SideRelativeToImage,
  labelSide?: SideRelativeToImage,
  replaceContents = false
): void {
  const ann = getAnnotation(db, annotationId)
  if (!ann) throw new Error(`Annotation not found: ${annotationId}`)
  const ref: BoundAnnotationRef = { annotationId, sideRelativeToImage, valueType: 'bandAnnotation', version: 2 }
  if (markSide !== undefined) ref.markSide = markSide
  if (labelSide !== undefined) ref.labelSide = labelSide
  else if (markSide !== undefined) ref.labelSide = markSide
  const refJson: string = JSON.stringify(ref)
  const unitChanges = sideRelativeToImage === 'right' ? newLabelUnitChanges(db, cellId, refJson) : []
  if (replaceContents) {
    const panelId = panelIdForCell(db, cellId)
    const changes: MutationChange[] = [
      {
        tableName: 'figure_cells',
        entityId: cellId,
        updateFn: () =>
          db
            .prepare(
              `UPDATE figure_cells
               SET content_type = 'text', text_value = ?, crop_annotation_id = NULL,
                   crop_frame_json = NULL, frame_height_px = NULL,
                   cell_shape_type = NULL, cell_shape_color = NULL
               WHERE id = ?`
            )
            .run(refJson, cellId)
      },
      ...unitChanges
    ]
    if (panelId) mutatePanelMany(db, panelId, changes)
    else mutateMany(db, changes)
    return
  }
  mutateCell(db, cellId, () => db.prepare(`UPDATE figure_cells SET content_type = 'text', text_value = ? WHERE id = ?`).run(refJson, cellId), unitChanges)
}

// Prompt 342 (SU-2): a cell that becomes a size label takes the `Size unit` choice of the crop's label on the other side (one choice covers both). With no such label it keeps its own if it
// was a label already, and drops what an earlier crop left in it.
function newLabelUnitChanges(db: Database.Database, cellId: string, refJson: string): MutationChange[] {
  const cell = db.prepare('SELECT * FROM figure_cells WHERE id = ?').get(cellId) as FigureCellRow | undefined
  if (!cell) return []
  const label: FigureCellRow = { ...cell, content_type: 'text', text_value: refJson }
  const row = cellsOfRow(db, cell.row_id).map((c) => (c.id === cellId ? label : c))
  const other = mwLabelCellsOf(label, row).find((c) => c.id !== cellId)
  const own = ownMwUnitPosition(cell.style_json)
  const wanted = other ? ownMwUnitPosition(other.style_json) : tryParseBoundAnnotationJson(cell.text_value) ? own : null
  return wanted === own ? [] : [mwUnitStyleChange(db, cellId, wanted)]
}

// §10.3's table — `Swap side`: toggles a bound-annotation cell's `sideRelativeToImage` in place
// (protein-target text <-> MW-label pointer set), leaving `annotationId` untouched. **Prompt 22
// correction:** this menu item did not actually exist anywhere in the codebase before this prompt
// — grep confirmed zero occurrences of "Swap" in src/ — contrary to the prompt's own grounding
// note that it was "already wired up from Prompt 16/18-era work." Built here since it's small,
// fully specified in §10.3's own table ("parse JSON, toggle sideRelativeToImage... re-stringify"),
// and this prompt's own verification steps require it to exist to be testable at all. Not called
// on a cell whose text_value doesn't parse as bound-annotation JSON — the caller (FigureGridCanvas.tsx)
// only enables this menu item for a cell that already does.
export function swapBoundAnnotationSide(db: Database.Database, cellId: string): void {
  const row = db.prepare(`SELECT text_value FROM figure_cells WHERE id = ?`).get(cellId) as { text_value: string | null } | undefined
  const ref = tryParseBoundAnnotationJson(row?.text_value ?? null)
  if (!ref) return
  const swapped: string = JSON.stringify({ ...ref, sideRelativeToImage: ref.sideRelativeToImage === 'left' ? 'right' : 'left' } satisfies BoundAnnotationRef)
  mutateCell(db, cellId, () => db.prepare(`UPDATE figure_cells SET text_value = ? WHERE id = ?`).run(swapped, cellId), ref.sideRelativeToImage === 'left' ? newLabelUnitChanges(db, cellId, swapped) : [])
}

// §8.4.2 — removes any explicit font/colour override from a bound-annotation cell's style_json,
// so resolveMwLabelStyle (figureCellStyle.ts) falls straight back to the panel-wide/hardcoded
// defaults again — including automatically tracking a LATER change to panel.mw_label_font_size,
// since the reset cell no longer has any explicit override recorded at all. Relies on SQLite
// json_patch's own RFC 7396 merge-patch semantics — a JSON `null` value for a key REMOVES that key
// from the target object entirely, rather than setting it to the literal value null — the exact
// same primitive every other style_json write in this app already uses, confirmed directly against
// this codebase's actual better-sqlite3/SQLite build (not assumed) via a scratch verification
// script. One mutate() write, one undo step, same shape as swapBoundAnnotationSide above.
export function resetMwLabelFormatting(db: Database.Database, cellId: string): void {
  mutateCell(db, cellId, () =>
    db
      .prepare(`UPDATE figure_cells SET style_json = json_patch(style_json, '{"fontSize":null,"fontFamily":null,"fontWeight":null,"fontStyle":null,"color":null}') WHERE id = ?`)
      .run(cellId)
  )
}

// §10.5/§10.5.1 — commits an alignment-handle drag's final frame on mouseup. `frame_height_px`
// and the cell's column_span/width are never touched here (the "window" a handle drag pans/
// zooms/rotates through is fixed, per §10.5) — only `crop_frame_json` changes. Single-row write,
// same mutate() (not mutateMany()) style as insertCropIntoCell above — one undo step per drag
// gesture, regardless of how many mousemove frames the drag produced (those are in-memory-only
// preview redraws, §10.5.1, never written to SQLite).
export function updateCropFrame(db: Database.Database, cellId: string, frameJson: string): void {
  // Prompt 177 (CG-2 / CG-5): in a v31 library the drag edits the crop itself (forked first when other cells use it); the cell keeps its shown height
  if (cropIsFigureGeometry(db)) {
    editCropFromCell(db, cellId, { frame: JSON.parse(frameJson) as CropFrame, frameHeightPx: null })
    return
  }
  mutateCell(db, cellId, () => db.prepare(`UPDATE figure_cells SET crop_frame_json = ? WHERE id = ?`).run(frameJson, cellId))
}

// §10.5.2 (rev 237) - commits a height-handle drag on mouseup: the crop frame, `frame_height_px` and, ONLY when the drag moved it, the row's manual
// `height_override` (`rowHeightOverride`: undefined = leave alone, null = clear, number = new floor) - ONE mutateMany = ONE undo step, touching the
// figure's last_edited_at. The row is always the cell's own (derived here, never trusted from the renderer); a crop cell that spans rows is refused.
export function updateCropHeight(db: Database.Database, cellId: string, frameJson: string, frameHeightPx: number, rowHeightOverride: number | null | undefined): void {
  const cell = db.prepare('SELECT row_id, row_span, content_type FROM figure_cells WHERE id = ?').get(cellId) as { row_id: string; row_span: number; content_type: string } | undefined
  if (!cell || cell.content_type !== 'crop') throw new Error('Only an inserted crop has a height handle.')
  if (cell.row_span > 1) throw new Error('A crop that spans several rows has no height handle.')
  if (!Number.isFinite(frameHeightPx) || frameHeightPx < HEIGHT_MIN || frameHeightPx > HEIGHT_MAX) throw new Error('Invalid crop height.')
  if (rowHeightOverride !== undefined && rowHeightOverride !== null && (!Number.isFinite(rowHeightOverride) || rowHeightOverride < 0)) throw new Error('Invalid row height.')
  JSON.parse(frameJson)
  // Prompt 177 (CG-2 / CG-5): in a v31 library the height drag edits the crop's thickness on the image (forked first when shared), same single undo step
  if (cropIsFigureGeometry(db)) {
    editCropFromCell(db, cellId, { frame: JSON.parse(frameJson) as CropFrame, frameHeightPx, rowHeightOverride })
    return
  }
  const panelId = panelIdForCell(db, cellId)
  if (panelId) assertFigurePanelUnlocked(db, panelId)
  const changes: MutationChange[] = [
    {
      tableName: 'figure_cells',
      entityId: cellId,
      updateFn: () => db.prepare('UPDATE figure_cells SET crop_frame_json = ?, frame_height_px = ? WHERE id = ?').run(frameJson, frameHeightPx, cellId)
    }
  ]
  if (rowHeightOverride !== undefined) {
    changes.push({
      tableName: 'figure_rows',
      entityId: cell.row_id,
      updateFn: () => db.prepare('UPDATE figure_rows SET height_override = ? WHERE id = ?').run(rowHeightOverride, cell.row_id)
    })
  }
  mutateMany(db, changes, panelId ? { touchFigureIds: [panelId] } : undefined)
}

// Backspace/Delete on a selected cell (or range) — reverts every non-empty cell in the selection
// (crop OR text) back to 'empty', same full field-clearing shape mergeCells already uses for a
// non-primary member's stale content. Takes an array so a multi-cell selection clears in one undo
// step; a single-cell delete is just a length-1 array, no different in shape from `mutate()`
// (mutateMany with one entry IS mutate()). Row height recovers to the default automatically —
// computeLayout only floors at DEFAULT_EMPTY_ROW_HEIGHT when a row has no real content left, so
// clearing the last piece of content in a row shrinks it back down with no extra step needed here.
export function clearCellContent(db: Database.Database, cellIds: string[]): void {
  const changes: MutationChange[] = cellIds.map((cellId) => ({
    tableName: 'figure_cells',
    entityId: cellId,
    updateFn: () =>
      db
        .prepare(
          `UPDATE figure_cells SET content_type = 'empty', text_value = NULL, crop_annotation_id = NULL, crop_frame_json = NULL, frame_height_px = NULL, cell_shape_type = NULL, cell_shape_color = NULL, style_json = json_patch(style_json, '{"styleRanges":null}') WHERE id = ?`
        )
        .run(cellId)
  }))
  const panelIds = [...new Set(cellIds.map((cellId) => panelIdForCell(db, cellId)).filter((id): id is string => id !== undefined))]
  assertPanelsUnlocked(db, panelIds)
  mutateMany(db, changes, { touchFigureIds: panelIds })
}

// §10.7.1's commit step — `finalText` has already been through substituteGreek() (§10.8) on the
// renderer side before this is called, same as every other renderer-computes/main-persists text
// commit in this app (e.g. updateProteinName). content_type flips to 'text' the moment the cell
// has real text and back to 'empty' the moment it doesn't (an edit that commits an empty string —
// e.g. entering edit mode then blurring without typing anything, or deleting all the text — should
// behave exactly like a cell that was never given text, including computeLayout's row-height
// floor, not linger as a 'text' cell with nothing in it). Single-row write, same mutate() style as
// insertCropIntoCell/updateCropFrame.
//
// **Spec inconsistency, not fixed here per CODING_AGENT_NOTE — flagged in the report instead:**
// §10.7.1's own pseudocode writes `last_edited_at = now()` in this UPDATE, but `figure_cells` (see
// schema.ts) has no `last_edited_at` column at all — that statement would fail against the actual
// schema, so it's omitted here.
//
// §10.7.3.1 — extended with a third argument, `finalRangesJson` (already JSON-stringified by the
// caller), rather than adding a sibling method: this had exactly one call site before this change
// (FigureGridCanvas.tsx's commitTextEdit), confirmed by grep before building. Patches
// verticalScriptRanges into style_json via json_patch in the SAME UPDATE as text_value/
// content_type — one write, one undo step, so Ctrl/Cmd+Z can never revert the text but not the
// range shift (or vice versa), which would corrupt the pairing between them.
//
// §10.7.11 — a fifth argument carries the cell's styleRanges (colour / bold / italic / underline per character), patched in the
// SAME UPDATE: text and BOTH range lists move together, so one undo restores all three. An empty list removes the key (RFC 7396
// null), so a cell with no mixed formatting stores nothing extra.
export function updateCellText(
  db: Database.Database,
  cellId: string,
  finalText: string,
  finalRangesJson: string,
  finalStyleRangesJson: string = '[]'
): void {
  const contentType = finalText.length > 0 ? 'text' : 'empty'
  const textValue = finalText.length > 0 ? finalText : null
  const styleRanges = finalText.length > 0 && finalStyleRangesJson !== '[]' ? finalStyleRangesJson : 'null'
  const stylePatch = `{"verticalScriptRanges":${finalRangesJson},"styleRanges":${styleRanges}}`
  mutateCell(db, cellId, () =>
    db
      .prepare(`UPDATE figure_cells SET content_type = ?, text_value = ?, style_json = json_patch(style_json, ?) WHERE id = ?`)
      .run(contentType, textValue, stylePatch, cellId)
  )
}

// §10.7 — every formatting toolbar control (bold/italic/underline, the 9-position alignment
// picker) funnels through this, one `json_patch` per selected cell. mutateMany() with ONE
// MutationChange entry PER CELL (each running its own real `UPDATE ... WHERE id = ?`), not a
// single entry wrapping one `WHERE id IN (...)` statement — checked against mutate.ts's actual
// mechanics before choosing this: mutateMany snapshots before/after PER ENTRY, keyed by that
// entry's own (tableName, entityId) via rowForEntity(). A single entry can only correctly
// snapshot ONE row; wrapping a multi-row WHERE-IN update in one entry would only capture/restore
// the first affected row on undo, silently leaving the rest unrestored. This exact "map affected
// rows to one real per-row updateFn each, same JSON payload" shape already has precedent in this
// file (insertColumn's affectedCells.map(...) for the column_start shift) — matched here rather
// than reusing the literal WHERE-IN SQL spec's prose shows, since that SQL is one valid way to
// perform the write but not a safe way to represent it for this app's per-row undo model.
export function applyCellStylePatch(db: Database.Database, cellIds: string[], stylePatchJson: string): void {
  const changes: MutationChange[] = cellIds.map((cellId) => ({
    tableName: 'figure_cells',
    entityId: cellId,
    updateFn: () => db.prepare(`UPDATE figure_cells SET style_json = json_patch(style_json, ?) WHERE id = ?`).run(stylePatchJson, cellId)
  }))
  const panelIds = [...new Set(cellIds.map((cellId) => panelIdForCell(db, cellId)).filter((id): id is string => id !== undefined))]
  assertPanelsUnlocked(db, panelIds)
  mutateMany(db, changes, { touchFigureIds: panelIds })
}

// §10.7.5 — a sibling to `applyCellStylePatch` above, not a modification of it: that function
// applies ONE SHARED patch to every cell in a selection (bold/italic/alignment/etc., where the
// same change genuinely means the same thing for every selected cell). Border editing doesn't fit
// that shape — `applyBorderPreset`'s own per-cell edge-touching algorithm (which edges of the
// selection's bounding box THIS cell happens to sit on) computes a DIFFERENT patch per cell, and
// the individual Style/Thickness/Colour field edits do too (each cell's own set of already-visible
// edges differs). Forcing one shared-patch string to cover that would need the caller to pre-union
// every cell's touched edges into one patch object and rely on json_patch silently writing fields
// that don't apply to some cells — fragile and not what that function was built for. Same
// `mutateMany()`-per-cell-entry shape otherwise: one call, one undo step, regardless of how many
// cells/edges a preset or field edit touches. `CellStylePatchEntry` lives in
// shared/figurePanelTypes.ts (not declared here) since it crosses the IPC boundary, same as
// CellClipboard above.
export function applyCellStylePatches(db: Database.Database, patches: CellStylePatchEntry[]): void {
  const changes: MutationChange[] = patches.map(({ cellId, patchJson }) => ({
    tableName: 'figure_cells',
    entityId: cellId,
    updateFn: () => db.prepare(`UPDATE figure_cells SET style_json = json_patch(style_json, ?) WHERE id = ?`).run(patchJson, cellId)
  }))
  const panelIds = [...new Set(patches.map(({ cellId }) => panelIdForCell(db, cellId)).filter((id): id is string => id !== undefined))]
  assertPanelsUnlocked(db, panelIds)
  mutateMany(db, changes, { touchFigureIds: panelIds })
}

// "Clear formatting" toolbar tool — resets every selected cell's style_json to '{}', so
// parseCellStyle() falls back to DEFAULT_CELL_STYLE for ALL of it: font family/size/weight/style,
// text decoration, colour, background, alignment, rotation angle, borders, and per-character
// sub/superscript ranges. A full replace (not a json_patch of individual nulls) because the intent
// is "back to a plain default cell", and it's the only way to also drop the borders sub-object and
// any legacy fields. text_value / content_type / crop bindings are untouched — this clears look,
// not content. One mutateMany, one undo step for the whole selection.
export function clearCellFormatting(db: Database.Database, cellIds: string[]): void {
  const changes: MutationChange[] = cellIds.map((cellId) => ({
    tableName: 'figure_cells',
    entityId: cellId,
    // Spec Rev 338 FE-6 (Prompt 309): a sample key cell keeps its `sampleKey` mark (it says what the cell is, not how it looks);
    // Prompt 342 (SU-2): a size-label cell keeps its crop's `Size unit` choice, which has its own menu (json_patch drops the absent ones)
    updateFn: () =>
      db
        .prepare(
          `UPDATE figure_cells SET style_json = CASE WHEN json_valid(style_json)
             THEN json_patch('{}', json_object('sampleKey', json_extract(style_json, '$.sampleKey'), '${MW_UNIT_STYLE_KEY}', json_extract(style_json, '$.${MW_UNIT_STYLE_KEY}')))
             ELSE '{}' END WHERE id = ?`
        )
        .run(cellId)
  }))
  const panelIds = [...new Set(cellIds.map((cellId) => panelIdForCell(db, cellId)).filter((id): id is string => id !== undefined))]
  assertPanelsUnlocked(db, panelIds)
  mutateMany(db, changes, { touchFigureIds: panelIds })
}

// §10.7.5's Bracket control — figure_cells.bracket_value is a top-level column, not inside
// style_json, so it's a plain per-cell UPDATE rather than a json_patch — NOT routed through
// applyCellStylePatch(es), which is style_json-specific. Same mutateMany()-per-cell-entry shape as
// every other multi-cell write in this file (one call, one undo step, regardless of selection size).
export function updateBracketValues(db: Database.Database, cellIds: string[], bracketValue: number): void {
  const changes: MutationChange[] = cellIds.map((cellId) => ({
    tableName: 'figure_cells',
    entityId: cellId,
    updateFn: () => db.prepare(`UPDATE figure_cells SET bracket_value = ? WHERE id = ?`).run(bracketValue, cellId)
  }))
  const panelIds = [...new Set(cellIds.map((cellId) => panelIdForCell(db, cellId)).filter((id): id is string => id !== undefined))]
  assertPanelsUnlocked(db, panelIds)
  mutateMany(db, changes, { touchFigureIds: panelIds })
}

// §10.7.9 (row 48) — figure_cells.cell_shape_type/cell_shape_color is a top-level column pair,
// same "plain per-cell UPDATE, not style_json" shape as updateBracketValues above. Renamed/widened
// from updateCornerTriangle (§10.7.8) — same shared function, now THREE callers: dragging a
// shape-palette icon onto a cell (shapeType/color from the panel's own "next drag" swatch,
// overwriting whatever was there — no confirmation, same as any other single-field overwrite in
// this document), the colour swatch re-colouring the currently-selected shape in place (shapeType
// unchanged, only color), and the right-click "Remove shape" item (shapeType=color=null). Both
// columns are always written together — never one without the other, since NULL cell_shape_type
// with a non-NULL cell_shape_color (or vice versa) would be a meaningless, inconsistent state.
// Single-row mutate() (not mutateMany()) — exactly one cell touched per call at every call site,
// one undo step, same shape as updateCropFrame above. Deliberately touches ONLY these two columns
// — no content_type change, no auto-border side effect (unlike insertCropIntoCell's own
// auto-outline-on-insertion, which this explicitly does not mirror, per direct product decision).
export function updateCellShape(db: Database.Database, cellId: string, shapeType: CellShapeType | null, color: string | null): void {
  mutateCell(db, cellId, () => db.prepare(`UPDATE figure_cells SET cell_shape_type = ?, cell_shape_color = ? WHERE id = ?`).run(shapeType, color, cellId))
}

// §10.7.2's Width control — targets the SELECTED CELL's own leftmost underlying column
// (column_start), not a column index passed in independently, so the caller can't accidentally
// resize the wrong column if the panel's columns have shifted since the selection was read.
// Single-row write (the panel row itself owns column_widths_json) — read-modify-write of the JSON
// array happens inside the mutate()-wrapped updateFn so it's part of the same undo-tracked write,
// same style as insertCropIntoCell/updateCropFrame's single-row precedent.
export function updateColumnWidth(db: Database.Database, panelId: string, columnStart: number, newWidthPx: number): void {
  assertFigurePanelUnlocked(db, panelId)
  mutate(db, 'figure_panels', panelId, () => {
    const row = db.prepare(`SELECT column_widths_json FROM figure_panels WHERE id = ?`).get(panelId) as { column_widths_json: string }
    const widths: number[] = JSON.parse(row.column_widths_json)
    widths[columnStart] = newWidthPx
    db.prepare(`UPDATE figure_panels SET column_widths_json = ? WHERE id = ?`).run(JSON.stringify(widths), panelId)
  }, { touchFigureIds: [panelId] })
}

// §10.7.2 — set the SAME width on several columns at once (whole-column / whole-row Cell Size
// selection). column_widths_json lives on the one figure_panels row, so this is a single
// read-modify-write inside ONE mutate() — one undo step for the whole batch.
export function updateColumnWidths(db: Database.Database, panelId: string, columnStarts: number[], newWidthPx: number): void {
  assertFigurePanelUnlocked(db, panelId)
  mutate(db, 'figure_panels', panelId, () => {
    const row = db.prepare(`SELECT column_widths_json FROM figure_panels WHERE id = ?`).get(panelId) as { column_widths_json: string }
    const widths: number[] = JSON.parse(row.column_widths_json)
    for (const c of columnStarts) widths[c] = newWidthPx
    db.prepare(`UPDATE figure_panels SET column_widths_json = ? WHERE id = ?`).run(JSON.stringify(widths), panelId)
  }, { touchFigureIds: [panelId] })
}

// §10.7.2's Height control. `null` clears the override back to "auto" — computeLayout's own
// `Math.max(h, row.height_override ?? 0)` (figureLayout.ts) already guarantees this can only ever
// raise a row's rendered height above its content-derived minimum, never clip content, so no
// extra validation is needed here beyond the caller's own 0–500 clamp.
export function updateRowHeightOverride(db: Database.Database, rowId: string, heightOverridePx: number | null): void {
  mutateRow(db, rowId, () => db.prepare(`UPDATE figure_rows SET height_override = ? WHERE id = ?`).run(heightOverridePx, rowId))
}

// §10.7.2 — set the SAME height override on several rows at once (whole-column / whole-row Cell
// Size selection). One mutateMany() (one change per figure_rows row) = one undo step.
export function updateRowHeightOverrides(db: Database.Database, rowIds: string[], heightOverridePx: number | null): void {
  const panelIds = [...new Set(rowIds.map((rowId) => panelIdForRow(db, rowId)).filter((id): id is string => id !== undefined))]
  assertPanelsUnlocked(db, panelIds)
  const changes: MutationChange[] = rowIds.map((rowId) => ({
    tableName: 'figure_rows',
    entityId: rowId,
    updateFn: () => db.prepare(`UPDATE figure_rows SET height_override = ? WHERE id = ?`).run(heightOverridePx, rowId)
  }))
  mutateMany(db, changes, { touchFigureIds: panelIds })
}

// §10.7.2's Row Spacing control — the panel-WIDE default (figure_panels.row_spacing), not
// selection-dependent. Rows with their own spacing_override (updateRowSpacingOverride, below)
// keep diverging from this per computeLayout's `row.spacing_override ?? panel.row_spacing`.
export function updateRowSpacing(db: Database.Database, panelId: string, rowSpacingPx: number): void {
  assertFigurePanelUnlocked(db, panelId)
  mutate(db, 'figure_panels', panelId, () => db.prepare(`UPDATE figure_panels SET row_spacing = ? WHERE id = ?`).run(rowSpacingPx, panelId), { touchFigureIds: [panelId] })
}

// Prompt 342 (SU-2): writes (or with null removes) a cell's own `Size unit` choice; the rest of its style stays
function mwUnitStyleChange(db: Database.Database, cellId: string, value: MwUnitPosition | null): MutationChange {
  return {
    tableName: 'figure_cells',
    entityId: cellId,
    updateFn: () => db.prepare('UPDATE figure_cells SET style_json = json_patch(style_json, ?) WHERE id = ?').run(JSON.stringify({ [MW_UNIT_STYLE_KEY]: value }), cellId)
  }
}

const cellsOfRow = (db: Database.Database, rowId: string): FigureCellRow[] => db.prepare('SELECT * FROM figure_cells WHERE row_id = ?').all(rowId) as FigureCellRow[]

// Prompt 342 (SU-1, SU-2): `Size unit` of ONE crop. `cellId` is the crop cell or one of its size-label cells; labels on both sides of the crop get the same choice. One undo step.
export function updateCropMwUnitPosition(db: Database.Database, cellId: string, position: MwUnitPosition): void {
  const value = asMwUnitPosition(position)
  if (value === null) throw new Error('Unknown size unit position.')
  const cell = db.prepare('SELECT * FROM figure_cells WHERE id = ?').get(cellId) as FigureCellRow | undefined
  const panelId = panelIdForCell(db, cellId)
  if (!cell || !panelId) return
  assertFigurePanelUnlocked(db, panelId)
  const labelCells = mwLabelCellsOf(cell, cellsOfRow(db, cell.row_id))
  if (labelCells.length === 0) throw new Error('This crop has no size labels.')
  const panel = db.prepare('SELECT mw_unit_position FROM figure_panels WHERE id = ?').get(panelId) as Pick<FigurePanelRow, 'mw_unit_position'>
  const changes = labelCells.filter((c) => mwUnitPositionOf(c, panel) !== value).map((c) => mwUnitStyleChange(db, c.id, value))
  if (changes.length > 0) mutatePanelMany(db, panelId, changes)
}

// Prompt 342 (SU-3): `Use for every crop`: the figure's own setting becomes `position` and no crop keeps a choice of its own. null = the look of a figure from before schema v37 (the
// clicked crop of such a figure has no choice yet). One undo step.
export function updateMwUnitPosition(db: Database.Database, panelId: string, position: MwUnitPosition | null): void {
  assertFigurePanelUnlocked(db, panelId)
  const value = asMwUnitPosition(position)
  if (value === null && position !== null) throw new Error('Unknown size unit position.')
  const row = db.prepare('SELECT mw_unit_position AS v FROM figure_panels WHERE id = ?').get(panelId) as { v: string | null } | undefined
  if (!row) return
  const cells = db.prepare('SELECT fc.* FROM figure_cells fc JOIN figure_rows fr ON fr.id = fc.row_id WHERE fr.panel_id = ?').all(panelId) as FigureCellRow[]
  const changes = cells.filter((c) => ownMwUnitPosition(c.style_json) !== null).map((c) => mwUnitStyleChange(db, c.id, null))
  if (row.v !== value) {
    changes.push({ tableName: 'figure_panels', entityId: panelId, updateFn: () => db.prepare('UPDATE figure_panels SET mw_unit_position = ? WHERE id = ?').run(value, panelId) })
  }
  if (changes.length > 0) mutatePanelMany(db, panelId, changes)
}

// §10.7.2's Column Spacing control — the panel-wide column analogue of updateRowSpacing. The
// field is persisted now; CANVAS owns the Cell Size control and layout consumer that will call it.
export function updateColumnSpacing(db: Database.Database, panelId: string, columnSpacingPx: number): void {
  assertFigurePanelUnlocked(db, panelId)
  mutate(db, 'figure_panels', panelId, () => db.prepare(`UPDATE figure_panels SET column_spacing = ? WHERE id = ?`).run(columnSpacingPx, panelId), { touchFigureIds: [panelId] })
}

// schema v35 (Prompt 305; FE-3 is Prompt 308's): the per-gap column spacings. `null` = every gap uses column_spacing (the column NULL); otherwise column_count - 1
// entries, an entry null = that gap uses column_spacing. One mutate() = one undo step. No UI here.
export function readColumnSpacings(panel: Pick<FigurePanelRow, 'column_spacings_json'>): Array<number | null> | null {
  if (panel.column_spacings_json === null || panel.column_spacings_json === undefined) return null
  try {
    const parsed = JSON.parse(panel.column_spacings_json) as unknown
    return Array.isArray(parsed) ? parsed.map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)) : null
  } catch {
    return null
  }
}
export function updateColumnSpacings(db: Database.Database, panelId: string, spacings: Array<number | null> | null): void {
  assertFigurePanelUnlocked(db, panelId)
  const json = spacings === null ? null : JSON.stringify(spacings)
  mutate(db, 'figure_panels', panelId, () => db.prepare('UPDATE figure_panels SET column_spacings_json = ? WHERE id = ?').run(json, panelId), { touchFigureIds: [panelId] })
}

// §10.7.2's prose — the per-row power-user escape hatch, reached via a row's right-click menu
// rather than the Row Spacing dropdown control above (which only ever targets the panel default).
// `null` clears the override back to "use panel default".
export function updateRowSpacingOverride(db: Database.Database, rowId: string, spacingOverridePx: number | null): void {
  mutateRow(db, rowId, () => db.prepare(`UPDATE figure_rows SET spacing_override = ? WHERE id = ?`).run(spacingOverridePx, rowId))
}

// Spec Rev 338 FE-3 (Prompt 308): `Column spacing (selected columns)` - the gaps `gapIndices` (gap i lies between column i and i + 1) get `spacingPx`, or their own
// value is cleared (null = the figure's column_spacing). Gaps outside the figure are ignored. One mutate() = one undo step (`Change spacing`); a list with no own
// value left is stored as NULL, so the figure reads as before.
export function updateColumnSpacingRange(db: Database.Database, panelId: string, gapIndices: number[], spacingPx: number | null): void {
  assertFigurePanelUnlocked(db, panelId)
  const panel = db.prepare('SELECT column_count, column_spacings_json FROM figure_panels WHERE id = ?').get(panelId) as Pick<FigurePanelRow, 'column_count' | 'column_spacings_json'> | undefined
  if (!panel) return
  const gapCount = Math.max(0, panel.column_count - 1)
  const stored = readColumnSpacings(panel)
  const gaps: Array<number | null> = Array.from({ length: gapCount }, (_, i) => stored?.[i] ?? null)
  for (const i of gapIndices) if (Number.isInteger(i) && i >= 0 && i < gapCount) gaps[i] = spacingPx === null ? null : Math.max(0, spacingPx)
  const json = columnGapsJson(gaps)
  if (json === (panel.column_spacings_json ?? null)) return
  mutate(db, 'figure_panels', panelId, () => db.prepare('UPDATE figure_panels SET column_spacings_json = ? WHERE id = ?').run(json, panelId), { touchFigureIds: [panelId] })
}

// FE-3: `Reset spacing` - every range override of the figure goes (each row's spacing_override and the per-gap column list); the figure-wide Row spacing and
// Column spacing stay. One mutateMany = one undo step; nothing to clear = no write.
export function resetSpacingOverrides(db: Database.Database, panelId: string): void {
  assertFigurePanelUnlocked(db, panelId)
  const panel = db.prepare('SELECT column_spacings_json FROM figure_panels WHERE id = ?').get(panelId) as Pick<FigurePanelRow, 'column_spacings_json'> | undefined
  if (!panel) return
  const rowIds = (db.prepare('SELECT id FROM figure_rows WHERE panel_id = ? AND spacing_override IS NOT NULL').all(panelId) as Array<{ id: string }>).map((r) => r.id)
  const changes: MutationChange[] = rowIds.map((rowId) => ({
    tableName: 'figure_rows',
    entityId: rowId,
    updateFn: () => db.prepare('UPDATE figure_rows SET spacing_override = NULL WHERE id = ?').run(rowId)
  }))
  if ((panel.column_spacings_json ?? null) !== null) {
    changes.push({ tableName: 'figure_panels', entityId: panelId, updateFn: () => db.prepare('UPDATE figure_panels SET column_spacings_json = NULL WHERE id = ?').run(panelId) })
  }
  if (changes.length > 0) mutateMany(db, changes, { touchFigureIds: [panelId] })
}

// Prompt 267 (MO-1/MO-2) - `Row spacing override` on several selected rows: the same value on every one, one mutateMany = one undo step.
export function updateRowSpacingOverrides(db: Database.Database, rowIds: string[], spacingOverridePx: number | null): void {
  const panelIds = [...new Set(rowIds.map((rowId) => panelIdForRow(db, rowId)).filter((id): id is string => id !== undefined))]
  assertPanelsUnlocked(db, panelIds)
  const changes: MutationChange[] = rowIds.map((rowId) => ({
    tableName: 'figure_rows',
    entityId: rowId,
    updateFn: () => db.prepare(`UPDATE figure_rows SET spacing_override = ? WHERE id = ?`).run(spacingOverridePx, rowId)
  }))
  mutateMany(db, changes, { touchFigureIds: panelIds })
}

// §10.9/§4.2/§8.4.1 — resolves a bound-annotation cell's data for rendering (on-screen and
// export). Returns the protein name ('left' side, entry_name-fallback already applied — see this
// function's own return statement below) and every mark `marksForCropSide` (§8.4.1,
// mwMarkGeometry.ts) pairs with this annotation on its `markSide` edge, validly.
//
// **Prompt 22 correction:** originally built against §8.4.1's OLD, since-superseded
// `isMarkConnected`/`markFrac` (§5.3) connectivity model. Rewritten to call `marksForCropSide`,
// the exact same per-mark resolution (`resolveOne`) `computeMwMarkLayout` itself uses, so
// on-screen figure rendering and export can never disagree with the canvas.
//
// **Post-launch fix:** this originally hardcoded the query to the crop's 'right' physical side
// unconditionally, on the theory that markLabels is only ever consumed by a 'right'-side
// (sideRelativeToImage) bound cell. That reasoning was correct as far as it went, but conflated
// "which render mode" with "which physical edge of the crop" — a real user's MW ladder sat on a
// crop's LEFT edge, and there was no way to ask for that. Now takes an explicit `markSide`
// parameter (default `'right'`, preserving every pre-fix cell's exact prior behavior with no
// migration) — see boundAnnotationCell.ts's own header comment for the full story.
//
// **Third post-launch fix, found via a real user report ("MW markers don't move when I drag the
// alignment handles"):** marks were ALWAYS resolved against the referenced annotation's own FIXED
// geometry (`allCropRows`/`JSON.parse(a.geometry_json)` below) — completely ignoring that a figure
// CELL's own crop_frame_json (§10.5) is an independent, freely pannable/zoomable/rotatable window,
// decoupled from the annotation the instant it's inserted. At insertion the two coincide exactly
// (deriveInitialFrame), so this was invisible until a user actually dragged a handle — after that,
// the committed frame diverges from the annotation but the marks stayed frozen at their pre-drag
// (annotation-relative) positions, on-screen AND in export, forever.
//
// Fixed via an optional `frameOverride`: when the CALLER can identify the specific figure cell
// governing this bound cell's marks (its adjacent crop cell in the same row — the renderer already
// has `panel.cellsByRow` to find this via the same column-adjacency convention
// insertCropIntoCell/swapMwProteinSides use, so that lookup stays there, not duplicated here),
// marks are resolved against THAT cell's own frame (via figureCellFrame.ts's
// `frameToRectangleGeometry`, converted into a single synthetic crop candidate) instead of the
// plain annotation geometry — correct both for the live in-progress drag (frameOverride built from
// the uncommitted preview frame, client-side only, never touching this DB function) and for the
// steady-state committed render (frameOverride built from the persisted crop_frame_json). Omitted
// (every pre-fix caller, and any bound cell with no adjacent crop cell in its own row — e.g. a
// manually-inserted "Insert MW-label" cell, §4.2) falls back to the exact prior annotation-based
// behavior, no migration needed.
export function resolveBoundAnnotation(
  db: Database.Database,
  annotationId: string,
  markSide: SideRelativeToImage = 'right',
  frameOverride?: { frame: CropFrame; frameHeightPx: number; cellWidthPx: number }
): ResolvedBoundAnnotation | undefined {
  const ann = getAnnotation(db, annotationId)
  if (!ann) return undefined

  // §8.4.1's allMwMarksVisibleTo — §8.5's cross-image-set sharing pattern. Still needed even with
  // a frameOverride: the marks themselves are still looked up by image/image-set, only which
  // CROP CANDIDATE they're matched against changes below.
  const allMarkRows = db
    .prepare(
      `SELECT * FROM mw_marks WHERE image_id IN (
         SELECT id FROM images WHERE id = ? OR image_set_id = (SELECT image_set_id FROM images WHERE id = ?)
       )`
    )
    .all(ann.image_id, ann.image_id) as MwMarkRow[]
  const marks: MwMarkWithValue[] = allMarkRows.map((m) => {
    const { value, unit } = groupValue(db, m)
    return { id: m.id, position: { x: m.position_x, y: m.position_y }, valueKda: value, unit }
  })

  // §8.4.1's allCropsVisibleTo, UNLESS a frameOverride names exactly which crop (and which of its
  // possibly-diverged frames) to use — in that case there's only ONE real candidate, already known,
  // so the "nearest crop among many" search this array normally exists for isn't needed at all.
  const crops: MwMarkCropCandidate[] = frameOverride
    ? [{ id: ann.id, tool: 'rectangle', geometry: frameToRectangleGeometry(frameOverride.frame, frameOverride.frameHeightPx, frameOverride.cellWidthPx) }]
    : (
        db
          .prepare(
            `SELECT * FROM annotations WHERE image_id IN (
         SELECT id FROM images WHERE id = ? OR image_set_id = (SELECT image_set_id FROM images WHERE id = ?)
       )`
          )
          .all(ann.image_id, ann.image_id) as AnnotationRow[]
      ).map((a) => ({ id: a.id, tool: a.tool, geometry: JSON.parse(a.geometry_json) as AnnotationGeometry }))

  const matches = marksForCropSide(marks, crops, ann.id, markSide)
  const markLabels = matches.map((m) => ({ valueKda: m.valueKda, unit: m.unit, frac: m.frac }))

  // Post-launch (entry_name/protein_name split), priority flipped 2026-08-26 (feedback: My
  // Figures crop cells should display the entry name): entry_name is now the primary display
  // value; an unspecified entry_name falls back to protein_name here, at resolution time only —
  // neither field is ever written back. Both on-screen (FigureGridCanvas.tsx) and export
  // (figureExport.ts) consume this same resolved value, so they can never disagree.
  return { proteinName: ann.entry_name || ann.protein_name, proteinTarget: ann.protein_name, markLabels }
}

// A clipboard as paste may trust it: every snapshot inside the copied box, spans cut to the box, no two snapshots on one slot (a clipboard kept in
// the Clipboard window from before Prompt 222 could hold either). Top-left order.
function sanitizedSnapshots(clipboard: CellClipboard): CellClipboard['cells'] {
  const width = Math.max(1, clipboard.width)
  const height = Math.max(1, clipboard.height)
  const taken = new Set<string>()
  const out: CellClipboard['cells'] = []
  const sorted = [...clipboard.cells].sort((a, b) => a.relativeRow - b.relativeRow || a.relativeColumn - b.relativeColumn)
  for (const s of sorted) {
    if (s.relativeRow < 0 || s.relativeColumn < 0 || s.relativeRow >= height || s.relativeColumn >= width) continue
    let columnSpan = Math.max(1, Math.min(s.columnSpan, width - s.relativeColumn))
    let rowSpan = Math.max(1, Math.min(s.rowSpan, height - s.relativeRow))
    const slots = (cs: number, rs: number): string[] => {
      const keys: string[] = []
      for (let r = 0; r < rs; r++) for (let c = 0; c < cs; c++) keys.push(`${s.relativeRow + r}:${s.relativeColumn + c}`)
      return keys
    }
    if (slots(columnSpan, rowSpan).some((k) => taken.has(k))) {
      if (taken.has(`${s.relativeRow}:${s.relativeColumn}`)) continue
      columnSpan = 1
      rowSpan = 1
    }
    slots(columnSpan, rowSpan).forEach((k) => taken.add(k))
    out.push({ ...s, columnSpan, rowSpan })
  }
  return out
}

// §10.7.4 / Prompt 222 (MG-3) — Paste. `anchorRow` is a rows-array index; `anchorColumn` a column index. The clipboard pastes at its own size.
//   - Merges inside the copied range arrive as merges at the same offsets (the clipboard carries each merge as its main cell with its spans).
//   - A merge lying wholly inside the target range is overwritten (dissolved, then written over), as in Excel.
//   - A merge the target range cuts in part refuses the paste (Excel: "can't do that to a merged cell") with the merges named (mergeBlockers);
//     `splitBlockingMerges` splits exactly those first and pastes, in the same undo step. Never a partial or shifted result.
//   - DEFAULTED (Prompt 222): one plain copied cell pasted onto a merged cell's main cell fills the merged cell and keeps the merge.
//   - The grid grows at the right / bottom edge when the range reaches past it; a slot of the range with no cell (an old bug) gets one.
// Built on the grid model, so the result always keeps the grid's rules (verify-merge-paste-db asserts it). One mutateMany(), one undo step.
export function pasteRange(db: Database.Database, panelId: string, anchorRow: number, anchorColumn: number, clipboard: CellClipboard, options: MergeSplitOption = {}): OkOrError {
  const before = loadGridSnapshot(db, panelId)
  const model = modelFromSnapshot(before)
  const snapshots = sanitizedSnapshots(clipboard)
  const width = Math.max(1, clipboard.width)
  const height = Math.max(1, clipboard.height)
  if (anchorRow < 0 || anchorColumn < 0) return { ok: false, error: 'That cell is outside the grid.' }
  const boxes = mergeBoxes(model)
  const write = (dest: FigureCellRow, s: CellClipboard['cells'][number]): void => {
    dest.content_type = s.contentType
    dest.text_value = s.textValue
    dest.crop_annotation_id = s.cropAnnotationId
    dest.crop_frame_json = s.cropFrameJson
    dest.frame_height_px = s.frameHeightPx
    dest.style_json = s.styleJson
    dest.bracket_value = s.bracketValue
    dest.cell_shape_type = s.cellShapeType
    dest.cell_shape_color = s.cellShapeColor
  }

  const anchorBox = boxes.find((b) => b.r0 === anchorRow && b.c0 === anchorColumn)
  if (anchorBox && width === 1 && height === 1 && snapshots.length === 1 && snapshots[0].columnSpan === 1 && snapshots[0].rowSpan === 1) {
    write(model.cells.get(anchorBox.primaryId)!, snapshots[0])
    mutatePanelMany(db, panelId, diffGridModel(db, panelId, before, model))
    return { ok: true }
  }

  const r1 = anchorRow + height - 1
  const c1 = anchorColumn + width - 1
  const touching = boxes.filter((b) => b.r0 <= r1 && b.r0 + b.rowSpan - 1 >= anchorRow && b.c0 <= c1 && b.c0 + b.columnSpan - 1 >= anchorColumn)
  const partial = touching.filter((b) => b.r0 < anchorRow || b.r0 + b.rowSpan - 1 > r1 || b.c0 < anchorColumn || b.c0 + b.columnSpan - 1 > c1)
  if (partial.length > 0 && !options.splitBlockingMerges) {
    return { ok: false, error: 'This paste would cut through merged cells.', mergeBlockers: blockersOf(partial, model.columnCount) }
  }
  for (const b of touching) splitGroupInModel(model, b.groupId)

  // the grid grows at the right / bottom edge
  while (model.columnCount <= c1) {
    const column = model.columnCount
    model.widths.push(DEFAULT_COLUMN_WIDTH)
    model.columnCount += 1
    for (const row of model.rows) {
      const cell = emptyCell(row.id, column)
      model.cells.set(cell.id, cell)
    }
  }
  while (model.rows.length <= r1) {
    const row: FigureRowRow = { id: crypto.randomUUID(), panel_id: panelId, row_order: model.rows.length, spacing_override: null, height_override: null }
    model.rows.push(row)
    for (let column = 0; column < model.columnCount; column++) {
      const cell = emptyCell(row.id, column)
      model.cells.set(cell.id, cell)
    }
  }
  fillHoles(model, anchorRow, r1, anchorColumn, c1)

  const index = slotIndex(model)
  for (const s of snapshots) {
    const destRow = anchorRow + s.relativeRow
    const destColumn = anchorColumn + s.relativeColumn
    const dest = index.get(`${destRow}:${destColumn}`)
    if (!dest) continue
    write(dest, s)
    dest.column_span = s.columnSpan
    dest.row_span = s.rowSpan
    if (s.columnSpan === 1 && s.rowSpan === 1) {
      dest.cell_group_id = null
      continue
    }
    const groupId = crypto.randomUUID()
    dest.cell_group_id = groupId
    model.groups.set(groupId, dest.id)
    for (let r = 0; r < s.rowSpan; r++) {
      for (let c = 0; c < s.columnSpan; c++) {
        if (r === 0 && c === 0) continue
        const member = index.get(`${destRow + r}:${destColumn + c}`)
        if (!member) continue
        clearContent(member)
        member.cell_group_id = groupId
        member.column_span = 1
        member.row_span = 1
        member.cell_shape_type = null
        member.cell_shape_color = null
      }
    }
  }

  // Row-height adjustments travel with the copied rows (only manual heights; a row with none leaves the destination's own height alone).
  clipboard.rowHeightOverrides?.forEach((h, offset) => {
    if (h === null || offset >= height) return
    const row = model.rows[anchorRow + offset]
    if (row) row.height_override = h
  })
  normaliseGroups(model)
  mutatePanelMany(db, panelId, diffGridModel(db, panelId, before, model))
  return { ok: true }
}

// Prompt 267 (MO-1/MO-2) - ONE copied cell pasted onto several selected cells (a block or Ctrl-picked): it goes into every one of them, as in a
// spreadsheet, in one write (one undo step). A merged target keeps its merge (pasteRange's own one-cell rule). Only for a 1 x 1 clipboard.
export function pasteIntoCells(db: Database.Database, panelId: string, cellIds: string[], clipboard: CellClipboard): OkOrError {
  const snapshots = sanitizedSnapshots(clipboard)
  if (clipboard.width !== 1 || clipboard.height !== 1 || snapshots.length !== 1) return { ok: false, error: 'Only one copied cell can be pasted into several cells.' }
  const s = snapshots[0]
  const before = loadGridSnapshot(db, panelId)
  const model = modelFromSnapshot(before)
  const heightOverride = clipboard.rowHeightOverrides?.[0] ?? null
  for (const id of new Set(cellIds)) {
    const dest = model.cells.get(id)
    if (!dest) continue
    if (dest.cell_group_id !== null && model.groups.get(dest.cell_group_id) !== dest.id) continue // a covered cell: its merge's main cell is the target
    dest.content_type = s.contentType
    dest.text_value = s.textValue
    dest.crop_annotation_id = s.cropAnnotationId
    dest.crop_frame_json = s.cropFrameJson
    dest.frame_height_px = s.frameHeightPx
    dest.style_json = s.styleJson
    dest.bracket_value = s.bracketValue
    dest.cell_shape_type = s.cellShapeType
    dest.cell_shape_color = s.cellShapeColor
    if (heightOverride !== null) {
      const row = model.rows.find((r) => r.id === dest.row_id)
      if (row) row.height_override = heightOverride
    }
  }
  mutatePanelMany(db, panelId, diffGridModel(db, panelId, before, model))
  return { ok: true }
}

// §10.7.6's (prefix, trailingDigits) fill rule — exact per spec: split on a trailing digit run,
// step it by `stepIndex`, zero-padded to the source's own digit WIDTH (Rep01 -> Rep02, not
// Rep01 -> Rep2), letting it grow past that width only if the incremented value itself overflows
// it. No trailing digit run at all -> the whole string is the "prefix", returned unchanged (a
// plain copy, not an error case) — e.g. "Sample" stays "Sample" in every destination cell.
function incrementedText(sourceText: string, stepIndex: number): string {
  const match = /^(.*?)(\d+)$/.exec(sourceText)
  if (!match) return sourceText
  const [, prefix, digits] = match
  const incremented = parseInt(digits, 10) + stepIndex
  return prefix + String(incremented).padStart(digits.length, '0')
}

// [extension, spec.md §10.7.6] A detected arithmetic trend across a multi-cell fill source —
// `firstValue` is an addition beyond spec's own literal `{prefix, digitWidth, lastValue, step}`
// return shape: needed to continue the trend BACKWARD (dragging before the source line's own
// start), which spec's own pseudocode only shows a forward example for. Derived as
// `lastValue - step * (N - 1)`, verified against spec's own worked example (source "10","20",
// step 10, dragged left -> "0","-10": firstValue = 20 - 10*1 = 10, then 10 - 10*1 = 0, 10 - 10*2 =
// -10 — matches exactly).
interface DetectedTrend {
  prefix: string
  digitWidth: number
  lastValue: number
  firstValue: number
  step: number
}

// §10.7.6 extension's detectTrend — per spec's exact rule: null if fewer than 2 source cells, if
// ANY cell isn't a plain text cell (crop/bound-annotation/empty all disqualify, same
// isFillableTextSource-style check fillRange's own single-source path already used), if any cell
// lacks a trailing digit run, if the non-digit prefixes differ across cells, or if the step
// between consecutive values isn't constant throughout. Otherwise returns the trend so fillRange
// can continue it in either direction.
function detectTrend(sourceCells: FigureCellRow[]): DetectedTrend | null {
  if (sourceCells.length < 2) return null
  for (const cell of sourceCells) {
    if (cell.content_type !== 'text' || cell.text_value === null || tryParseBoundAnnotationJson(cell.text_value) !== null) return null
  }
  const parsed = sourceCells.map((cell) => /^(.*?)(\d+)$/.exec(cell.text_value!))
  if (parsed.some((m) => m === null)) return null
  const prefix = parsed[0]![1]
  if (!parsed.every((m) => m![1] === prefix)) return null
  const values = parsed.map((m) => parseInt(m![2], 10))
  const step = values[1] - values[0]
  for (let i = 2; i < values.length; i++) {
    if (values[i] - values[i - 1] !== step) return null
  }
  const digitWidth = parsed[parsed.length - 1]![2].length
  return { prefix, digitWidth, lastValue: values[values.length - 1], firstValue: values[0], step }
}

// Formats a trend-continuation value: prefix + zero-padded digits, extended from
// incrementedText's own padding rule to also handle negative values — never reachable via
// incrementedText's own call sites (which only ever ADD a non-negative stepIndex to a
// non-negative parsed digit run), but a backward-dragged trend (or a forward-dragged trend with a
// negative step) legitimately produces one. The sign is prepended AFTER padding the absolute
// value's own digits, not folded into the padded run itself (-10 at digitWidth 4 -> "-0010", not
// "0-10").
function formatTrendValue(prefix: string, value: number, digitWidth: number): string {
  const sign = value < 0 ? '-' : ''
  return prefix + sign + String(Math.abs(value)).padStart(digitWidth, '0')
}

// §10.7.6 — the fill handle. `input.axis`/`rangeStart`/`rangeEnd` are already resolved by the
// client (which dominant axis won this drag frame, and the destination range along it, per
// §10.7.6's own live-preview pseudocode) — this function's own job is the DB write: grid
// auto-expansion (append-only, same shape as pasteRange's own steps 1-3 above — deliberately NOT
// reusing insertRow/insertColumn directly, same reasoning pasteRange's own header comment gives:
// those each commit their own separate mutateMany(), which would fragment one fill gesture into
// several undo steps) plus one content_type-aware patch per resolved destination cell.
//
// Merge-aware by construction, not by a bolted-on special case: `cellIdAt` indexes every
// pre-existing cell at EVERY column position its own span covers (not just its column_start, the
// way pasteRange's own map does — pasteRange needs column_start specifically since it always
// un-merges anything it touches, §10.7.5's own flagged bug class doesn't apply the same way there;
// fillRange never un-merges anything, a destination touched by an existing merge just resolves to
// that merge's own single cell, deduped via `seenDestCellIds` below so a wide merge spanning
// several indices in the range only gets ONE write, not one per index it happens to cover).
//
// [extension, spec.md §10.7.6] `sourceCellIds` (plural, ORDERED ascending along the source line's
// own position) replaces the old singular `sourceCellId`/`sourceRow`/`sourceColumn` — the source
// is now a whole contiguous LINE, not just one cell. `k` below is a signed, direction-aware
// distance from whichever edge of the source line's own span (along `axis`) the destination `i`
// falls past — `forward`/`k` reduce to EXACTLY the old `Math.abs(i - source)`-based stepIndex when
// N=1 (verified: lineAxisMin===lineAxisMax===the single source's own position in that case, so
// k+1 always equals the old formula's stepIndex in both directions), so the N=1 case (today's only
// reachable case before this extension) is byte-for-byte unchanged in its resulting text/step
// values. `perpendicular` (drag's own axis crosses the source line's own orientation) forces
// tile-repeat and additionally fans each destination `i` out into N cells — one per source cell's
// own cross-axis position — instead of one; see the loop below.
function withMwUnitPosition(styleJson: string, value: MwUnitPosition | null): string {
  try {
    return JSON.stringify({ ...(JSON.parse(styleJson) as Record<string, unknown>), [MW_UNIT_STYLE_KEY]: value ?? undefined })
  } catch {
    return styleJson
  }
}

// §10.7.11 — the style_json with its styleRanges removed (used when an operation replaces a cell's text).
function withoutStyleRanges(styleJson: string): string {
  try {
    const parsed = JSON.parse(styleJson) as Record<string, unknown>
    if (!('styleRanges' in parsed)) return styleJson
    delete parsed.styleRanges
    return JSON.stringify(parsed)
  } catch {
    return styleJson
  }
}

export function fillRange(db: Database.Database, input: FillRangeInput): void {
  const { panelId, sourceCellIds, perpendicular, axis, rangeStart, rangeEnd, forceVerbatimCopy } = input
  if (rangeStart > rangeEnd) return // no-op drag (handle released back at/before the source) — nothing to commit
  if (sourceCellIds.length === 0) return

  const sourceCells = sourceCellIds
    .map((id) => db.prepare('SELECT * FROM figure_cells WHERE id = ?').get(id) as FigureCellRow | undefined)
    .filter((c): c is FigureCellRow => c !== undefined)
  if (sourceCells.length === 0) return
  const N = sourceCells.length
  const sourceCellIdSet = new Set(sourceCells.map((c) => c.id))

  const panel = db.prepare('SELECT column_count, column_widths_json FROM figure_panels WHERE id = ?').get(panelId) as {
    column_count: number
    column_widths_json: string
  }
  const existingRows = db.prepare('SELECT id, row_order FROM figure_rows WHERE panel_id = ? ORDER BY row_order').all(panelId) as Array<{
    id: string
    row_order: number
  }>
  const allCells = db.prepare(`SELECT fc.* FROM figure_cells fc JOIN figure_rows fr ON fr.id = fc.row_id WHERE fr.panel_id = ?`).all(panelId) as FigureCellRow[]

  // Source line's own bounding extent along each axis, derived here (not passed by the client —
  // the server already needs to query figure_rows for the auto-expansion steps below, so it can
  // resolve each source cell's own row-array-index itself). A genuine LINE selection (enforced
  // client-side via contiguousRectangleOf) means every source cell shares the SAME position along
  // whichever axis it does NOT vary by, so min===max on that axis; for N=1 both pairs trivially
  // collapse to the single cell's own position.
  const rowOrderById = new Map(existingRows.map((r) => [r.id, r.row_order]))
  const sourceRowOrderOf = (cell: FigureCellRow): number => rowOrderById.get(cell.row_id) ?? 0
  const sourceMinRow = Math.min(...sourceCells.map((c) => sourceRowOrderOf(c)))
  const sourceMaxRow = Math.max(...sourceCells.map((c) => sourceRowOrderOf(c) + c.row_span - 1))
  const sourceMinCol = Math.min(...sourceCells.map((c) => c.column_start))
  const sourceMaxCol = Math.max(...sourceCells.map((c) => c.column_start + c.column_span - 1))
  const lineAxisMin = axis === 'row' ? sourceMinRow : sourceMinCol
  const lineAxisMax = axis === 'row' ? sourceMaxRow : sourceMaxCol

  const changes: MutationChange[] = []
  const cellIdAt = new Map<string, string>() // posKey(rowOrder, colIndex) -> cell id
  const posKey = (r: number, c: number): string => `${r}:${c}`

  // --- 1. Column expansion (append-only, mirrors pasteRange's own step 1) ---
  const originalColumnCount = panel.column_count
  let finalColumnCount = panel.column_count
  const widths: number[] = JSON.parse(panel.column_widths_json)
  const requiredColumns = axis === 'column' ? rangeEnd + 1 : finalColumnCount
  if (requiredColumns > finalColumnCount) {
    const numNewColumns = requiredColumns - finalColumnCount
    for (let i = 0; i < numNewColumns; i++) widths.push(DEFAULT_COLUMN_WIDTH)
    finalColumnCount = requiredColumns
    changes.push({
      tableName: 'figure_panels',
      entityId: panelId,
      updateFn: () =>
        db.prepare('UPDATE figure_panels SET column_count = ?, column_widths_json = ? WHERE id = ?').run(finalColumnCount, JSON.stringify(widths), panelId)
    })
  }

  // --- 2. Every EXISTING row needs a new empty cell for each newly-added column (mirrors pasteRange's own step 2) ---
  for (let colIdx = originalColumnCount; colIdx < finalColumnCount; colIdx++) {
    for (const row of existingRows) {
      const cellId = crypto.randomUUID()
      changes.push({
        tableName: 'figure_cells',
        entityId: cellId,
        updateFn: () =>
          db
            .prepare(`INSERT INTO figure_cells (id, row_id, column_start, column_span, content_type, style_json) VALUES (?,?,?,1,'empty','{"wrap":false}')`)
            .run(cellId, row.id, colIdx)
      })
      cellIdAt.set(posKey(row.row_order, colIdx), cellId)
    }
  }

  // --- 3. Row expansion (append-only, mirrors pasteRange's own step 3) ---
  const requiredRows = axis === 'row' ? rangeEnd + 1 : existingRows.length
  const newRowCount = Math.max(0, requiredRows - existingRows.length)
  for (let i = 0; i < newRowCount; i++) {
    const rowOrder = existingRows.length + i
    const rowId = crypto.randomUUID()
    changes.push({
      tableName: 'figure_rows',
      entityId: rowId,
      updateFn: () =>
        db.prepare('INSERT INTO figure_rows (id, panel_id, row_order, spacing_override, height_override) VALUES (?,?,?,NULL,NULL)').run(rowId, panelId, rowOrder)
    })
    for (let colIdx = 0; colIdx < finalColumnCount; colIdx++) {
      const cellId = crypto.randomUUID()
      changes.push({
        tableName: 'figure_cells',
        entityId: cellId,
        updateFn: () =>
          db
            .prepare(`INSERT INTO figure_cells (id, row_id, column_start, column_span, content_type, style_json) VALUES (?,?,?,1,'empty','{"wrap":false}')`)
            .run(cellId, rowId, colIdx)
      })
      cellIdAt.set(posKey(rowOrder, colIdx), cellId)
    }
  }

  // --- 4. Index pre-existing, still-standing cells at EVERY (row, column) position their own
  //     span covers (not just row_id/column_start — see this function's own header comment on
  //     why, unlike pasteRange's identically-shaped map). §10.3.1 — extended to row_span too, not
  //     just column_span: without this, a destination touched only by the SECOND-OR-LATER row of
  //     a vertical merge would resolve to nothing (the same bug class §10.3.1's own selection/
  //     hit-testing fix addresses in cellAt), silently failing to fill into it. ---
  for (const cell of allCells) {
    const cellRowOrder = rowOrderById.get(cell.row_id)
    if (cellRowOrder === undefined) continue
    for (let r = cellRowOrder; r < cellRowOrder + cell.row_span; r++) {
      for (let c = cell.column_start; c < cell.column_start + cell.column_span; c++) {
        cellIdAt.set(posKey(r, c), cell.id)
      }
    }
  }

  // --- 5. Trend detection — perpendicular and forced-verbatim drags always fall back to
  //     tile-repeat (Excel's own actual perpendicular-drag behavior; force-verbatim is an
  //     explicit "just copy, don't compute anything" request), so detectTrend isn't even called
  //     in either case. ---
  const trend = perpendicular || forceVerbatimCopy ? null : detectTrend(sourceCells)

  // --- 6. Write one patch per DISTINCT resolved destination cell. `k`/`forward` are shared by
  //     both branches below: a signed, direction-aware distance of `i` past whichever edge of the
  //     source line's own span (along `axis`) it falls on — for N=1 this reduces to exactly the
  //     old Math.abs(i-source)-based stepIndex in both directions (see this function's own header
  //     comment). Non-perpendicular: one destination cell per `i`, cycling/continuing along the
  //     source line itself. Perpendicular: `i` fans out into N destination cells, one per source
  //     cell's own cross-axis position (e.g. a 2-cell horizontal source dragged downward fills a
  //     2-column-wide swath per new row) — trend is always null here, so only tile-repeat's own
  //     cycling applies. ---
  const seenDestCellIds = new Set<string>()

  // `cyclesSoFar` is the caller's job (not derived here from k/j): non-perpendicular derives it as
  // `floor(k / N)` (shared across N consecutive destination CELLS); perpendicular uses `k` itself
  // directly (shared across all N destination cells that make up ONE new row/column, since `k`
  // already counts whole rows/columns there, not individual cells). Every cell within the SAME
  // cyclesSoFar value gets the SAME increment (`cyclesSoFar + 1`), uniformly across `j` — NOT
  // conditioned on `j === 0`: that conditional was this function's own first-draft bug, caught by
  // its own verification script (Step 5) — with a per-j condition, "A1"/"B1" tiled would drift to
  // "A2","B1","A3","B2" (B's own sequence lagging a full cycle behind A's) instead of the correct,
  // uniformly-advancing "A2","B2","A3","B3" every real spreadsheet fill handle produces.
  const writeDest = (row: number, col: number, cycleSource: FigureCellRow, k: number, forward: boolean, cyclesSoFar: number): void => {
    const destCellId = cellIdAt.get(posKey(row, col))
    if (!destCellId || sourceCellIdSet.has(destCellId) || seenDestCellIds.has(destCellId)) return
    seenDestCellIds.add(destCellId)

    const isFillableTextSource = cycleSource.content_type === 'text' && cycleSource.text_value !== null && tryParseBoundAnnotationJson(cycleSource.text_value) === null
    const styleJson = cycleSource.style_json
    const bracketValue = cycleSource.bracket_value

    let textValue: string | null = null
    if (isFillableTextSource) {
      if (forceVerbatimCopy) {
        textValue = cycleSource.text_value
      } else if (trend !== null) {
        // trend is always null when perpendicular (see its own computation above), so this branch
        // is only ever reached from the non-perpendicular caller below.
        const value = forward ? trend.lastValue + trend.step * (k + 1) : trend.firstValue - trend.step * (k + 1)
        textValue = formatTrendValue(trend.prefix, value, trend.digitWidth)
      } else {
        // Tile-repeat: per §10.7.6, each full cycle repetition ALSO increments from where its own
        // prior cycle left off (not a flat, static repeat).
        textValue = incrementedText(cycleSource.text_value!, cyclesSoFar + 1)
      }
    }

    // §10.7.11 — a style range is an offset into ITS cell's own text, so it only means something next to that exact text:
    // when the series writes different text (an incremented value), the ranges are dropped.
    const styleJsonForDest = isFillableTextSource && textValue !== cycleSource.text_value ? withoutStyleRanges(styleJson) : styleJson

    changes.push({
      tableName: 'figure_cells',
      entityId: destCellId,
      // Per §10.7.6: crop / bound-annotation / empty sources write ONLY style_json/bracket_value —
      // content_type and every content field are left completely out of the UPDATE, so the
      // destination cell's own existing content (if any) survives untouched. A text (non-bound)
      // source ALSO sets content_type/text_value.
      updateFn: () => {
        if (isFillableTextSource) {
          db.prepare(`UPDATE figure_cells SET style_json = ?, bracket_value = ?, content_type = 'text', text_value = ? WHERE id = ?`).run(
            styleJsonForDest,
            bracketValue,
            textValue,
            destCellId
          )
        } else {
          // Prompt 342 (SU-2): the look is filled, not the `Size unit` choice: the destination keeps its own
          const own = ownMwUnitPosition((db.prepare('SELECT style_json FROM figure_cells WHERE id = ?').get(destCellId) as { style_json: string }).style_json)
          const filled = own === ownMwUnitPosition(styleJson) ? styleJson : withMwUnitPosition(styleJson, own)
          db.prepare('UPDATE figure_cells SET style_json = ?, bracket_value = ? WHERE id = ?').run(filled, bracketValue, destCellId)
        }
      }
    })
  }

  for (let i = rangeStart; i <= rangeEnd; i++) {
    const forward = i > lineAxisMax
    const k = forward ? i - lineAxisMax - 1 : lineAxisMin - i - 1

    if (!perpendicular) {
      const cycleSource = sourceCells[k % N]
      const cyclesSoFar = Math.floor(k / N)
      const row = axis === 'row' ? i : sourceMinRow
      const col = axis === 'row' ? sourceMinCol : i
      writeDest(row, col, cycleSource, k, forward, cyclesSoFar)
    } else {
      for (let j = 0; j < N; j++) {
        const cycleSource = sourceCells[j]
        const row = axis === 'row' ? i : sourceRowOrderOf(cycleSource)
        const col = axis === 'row' ? cycleSource.column_start : i
        writeDest(row, col, cycleSource, k, forward, k)
      }
    }
  }

  if (changes.length === 0) return
  mutatePanelMany(db, panelId, changes)
}
