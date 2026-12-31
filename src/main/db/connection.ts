import Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'
import { isPixelFormat, type PixelFormat } from '../../shared/floatWindow'
import { CELL_SHAPE_TYPES } from '../../shared/figureLayout'
import { addCropGeometryNotice, addQuantCorrectionNotice, writeUpgradeNotice } from '../library/upgradeNotice'
import { applyCropGeometryUpgrade, backupBeforeCropGeometryUpgrade, planCropGeometryUpgrade, planHasWork } from './cropGeometryUpgrade'
import type { CropGeometryUpgradeCounts } from '../../shared/libraryTypes'
import { migrateQuantificationReadFix, NO_QUANT_READ_MIGRATION, type QuantReadMigrationResult } from './quantReadMigration'
import { migrateDisplayModelPhase1, NO_DISPLAY_MIGRATION, type DisplayMigrationResult } from './displayMigration'
import { nominalMaxFor, readPixelFormatSync } from '../import/pixelFormatSniff'
import { ACQUISITIONS_SCHEMA_SQL, ANNOTATIONS_SCHEMA_SQL, CELL_GROUPS_SCHEMA_SQL, FIGURE_CELLS_SCHEMA_SQL, GALLERY_SCHEMA_SQL, HISTORY_SCHEMA_SQL, CROP_ANTIBODIES_SCHEMA_SQL, SHARED_FROM_SCHEMA_SQL, IMAGE_REPLACEMENTS_SCHEMA_SQL, IMAGE_STATS_SCHEMA_SQL, PANEL_SHAPES_SCHEMA_SQL, QUANTIFICATION_REGIONS_SCHEMA_SQL, SCHEMA_SQL, SCHEMA_VERSION, SHAPE_ICONS_SCHEMA_SQL } from './schema'
import { readTiffInfo } from '../import/tiffReader'
import { resolveOriginalPathSync } from '../storage/originalFiles'

// §0.1: project.sqlite lives at the project root, alongside assets/.
export const PROJECT_DB_FILENAME = 'project.sqlite'

export function projectDbPath(projectRoot: string): string {
  return path.join(projectRoot, PROJECT_DB_FILENAME)
}

// §4: foreign key enforcement is off by default in SQLite and must be turned on for every
// connection, immediately after opening, before any other query — otherwise every ON DELETE
// CASCADE/SET NULL in the schema silently no-ops.
//
// §0.5 (rev 61) — journal mode must stay at SQLite's own default (rollback-journal `DELETE` mode,
// a single `-journal` file that exists only transiently during an in-flight write transaction and
// is deleted automatically on commit) — deliberately NOT set to WAL here. WAL mode leaves
// persistent `project.sqlite-wal`/`project.sqlite-shm` sidecar files that a cloud-sync client
// (OneDrive/Google Drive/etc. — §0.5's whole reason this connection needs to be portable at all)
// would also need to sync correctly and checkpoint before a hand-off between users is safe — a
// real, avoidable risk this app does not currently have. The one `journal_mode = WAL` pragma that
// DOES exist anywhere in this codebase (`main/index.ts`'s `verifyNativeModules()`) applies only to
// a disposable `:memory:` sanity-check database that's closed immediately — it has no bearing on
// this, the REAL project connection. Do not add a WAL pragma here without re-reading this comment.
function openWithForeignKeysEnabled(dbPath: string): Database.Database {
  const db = new Database(dbPath)
  db.pragma('foreign_keys = ON')
  return db
}

export function openConnection(dbPath: string): Database.Database {
  return openWithForeignKeysEnabled(dbPath)
}

function schemaExists(db: Database.Database): boolean {
  const row = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'filesystem_items'")
    .get()
  return row !== undefined
}

function historyUsesCommandSeq(db: Database.Database): boolean {
  const columns = db.prepare('PRAGMA table_info(history)').all() as Array<{ name: string }>
  return columns.some((column) => column.name === 'command_seq')
}

// History is a transient undo log. Versions before rev. 2 stored one row per command with a
// `seq` column, which cannot represent the composite commands required by §12.2. Recreating
// only this table preserves all project rows and assets while deliberately clearing undo/redo.
function ensureCurrentHistorySchema(db: Database.Database): void {
  const historyExists =
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'history'").get() !== undefined

  if (!historyExists) {
    db.exec(HISTORY_SCHEMA_SQL)
  } else if (!historyUsesCommandSeq(db)) {
    db.exec('DROP TABLE history')
    db.exec(HISTORY_SCHEMA_SQL)
  }
}

function annotationsHasFracColumns(db: Database.Database): boolean {
  const columns = db.prepare('PRAGMA table_info(annotations)').all() as Array<{ name: string }>
  return columns.some((column) => column.name === 'top_frac' || column.name === 'bottom_frac')
}

function annotationsHasOldProteinTargetColumn(db: Database.Database): boolean {
  const columns = db.prepare('PRAGMA table_info(annotations)').all() as Array<{ name: string }>
  return columns.some((column) => column.name === 'protein_target')
}

// rev 3 (spec.md §5.1 correction): top_frac/bottom_frac retired entirely — every tool now always
// produces a true rectangle. This project has no shipped users and no real crop data worth
// migrating, so — same approach as the earlier history-table rework — the old-shape rows are
// simply dropped rather than migrated. Scoped to ONLY the annotations table (and its direct
// dependents), not the whole project.sqlite: the actual dev project this runs against also has
// real imported images/folders/image-sets from hands-on testing that this change has no reason
// to destroy alongside the crop geometry it's actually correcting.
function ensureCurrentAnnotationsSchema(db: Database.Database): void {
  const annotationsExists =
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'annotations'").get() !== undefined

  if (!annotationsExists) return // fresh project — already created via SCHEMA_SQL above, current shape
  if (!annotationsHasFracColumns(db)) return // already migrated

  const run = db.transaction(() => {
    // Clear rows that reference annotations before dropping it — annotation_tags rows have no
    // independent value once their annotation is gone, and figure_cells (empty in practice today,
    // §10.x unbuilt) should revert rather than be left pointing at a row that's about to vanish.
    db.exec('DELETE FROM annotation_tags')
    db.exec("UPDATE figure_cells SET content_type = 'empty', crop_annotation_id = NULL, crop_frame_json = NULL, frame_height_px = NULL WHERE crop_annotation_id IS NOT NULL")
    db.exec('DROP TABLE annotations')
    db.exec(ANNOTATIONS_SCHEMA_SQL)
    // Any existing history entries referencing the old annotations/annotation_tags row shape
    // would fail to restore against the new schema (undoing straight into a dropped column) —
    // clear the undo log the same way the history-table rework already did, rather than leave a
    // landmine. Same accepted, scoped tradeoff: undo depth is lost, project data is not.
    db.exec('DELETE FROM history')
  })
  run()
}

// rev 4 (post-launch request): splits the old single `protein_target` field into `entry_name`
// (new) and `protein_name` (the rename). Unlike rev 3 above, this is a pure rename + additive
// column — both preservable with ALTER TABLE, so (unlike rev 3's drop/recreate) existing rows'
// values carry over untouched rather than being discarded.
function ensureCurrentProteinNameSchema(db: Database.Database): void {
  const annotationsExists =
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'annotations'").get() !== undefined

  if (!annotationsExists) return // fresh project — already created via SCHEMA_SQL above, current shape
  if (!annotationsHasOldProteinTargetColumn(db)) return // already migrated

  const run = db.transaction(() => {
    db.exec('ALTER TABLE annotations RENAME COLUMN protein_target TO protein_name')
    db.exec("ALTER TABLE annotations ADD COLUMN entry_name TEXT NOT NULL DEFAULT ''")
    db.exec('DROP INDEX IF EXISTS idx_ann_target')
    db.exec('CREATE INDEX idx_ann_protein_name ON annotations(protein_name COLLATE NOCASE)')
  })
  run()
}

function figureCellsHasRowSpanColumn(db: Database.Database): boolean {
  const columns = db.prepare('PRAGMA table_info(figure_cells)').all() as Array<{ name: string }>
  return columns.some((column) => column.name === 'row_span')
}

// rev 5 (§10.3.1, 2026-08-25): adds figure_cells.row_span, column_span's vertical sibling —
// purely additive (ALTER TABLE ... ADD COLUMN DEFAULT 1), no data rewrite: every existing cell's
// row_span becomes 1, identical to its actual current behavior (occupying exactly its own row).
function ensureCurrentFigureCellsSchema(db: Database.Database): void {
  const figureCellsExists =
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'figure_cells'").get() !== undefined

  if (!figureCellsExists) return // fresh project — already created via SCHEMA_SQL above, current shape
  if (figureCellsHasRowSpanColumn(db)) return // already migrated

  db.exec('ALTER TABLE figure_cells ADD COLUMN row_span INTEGER NOT NULL DEFAULT 1')
}

// rev 6 (§10.6, 2026-08-25): panel_shapes is a whole new table, not a column added to an existing
// one (unlike rev 5's row_span) — existing projects predate it entirely, so the migration is a
// plain "create if missing" rather than an ALTER TABLE.
function ensureCurrentPanelShapesSchema(db: Database.Database): void {
  const panelShapesExists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'panel_shapes'").get() !== undefined
  if (panelShapesExists) return
  db.exec(PANEL_SHAPES_SCHEMA_SQL)
}

// rev 15: `shape_icons` is a new independent asset table, so existing projects only need this
// table created; it has no legacy rows or foreign-key migration to carry across.
function ensureShapeIconsSchema(db: Database.Database): void {
  const shapeIconsExists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'shape_icons'").get() !== undefined
  if (shapeIconsExists) return
  db.exec(SHAPE_ICONS_SCHEMA_SQL)
}

// rev 7 (§8.5, 2026-08-25): annotations.linked_group_id / mw_marks.linked_group_id — purely
// additive (ALTER TABLE ... ADD COLUMN, no DEFAULT needed since NULL is exactly the desired
// "not linked" value for every existing row), same lightweight pattern as rev 5's row_span, not
// the heavier drop/recreate migration annotations' own STRUCTURAL corrections (rev 3/4) use —
// this changes nothing about any existing column's shape or meaning.
function annotationsHasLinkedGroupIdColumn(db: Database.Database): boolean {
  const columns = db.prepare('PRAGMA table_info(annotations)').all() as Array<{ name: string }>
  return columns.some((column) => column.name === 'linked_group_id')
}
function ensureAnnotationsLinkedGroupIdColumn(db: Database.Database): void {
  const annotationsExists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'annotations'").get() !== undefined
  if (!annotationsExists) return // fresh project — already created via ANNOTATIONS_SCHEMA_SQL above, current shape
  if (annotationsHasLinkedGroupIdColumn(db)) return
  db.exec('ALTER TABLE annotations ADD COLUMN linked_group_id TEXT')
  db.exec('CREATE INDEX IF NOT EXISTS idx_annotations_linked_group ON annotations(linked_group_id)')
}
// rev 8 (§8.7, 2026-08-25): images.channel_tint_off — purely additive, same lightweight pattern
// as rev 7's linked_group_id columns. DEFAULT changed to 1 on 2026-08-26 (feedback: a channel
// should start as "Original"/no tint by default, no separate button needed to get there) — SQLite
// bakes an ALTER's DEFAULT in as the column's default for future inserts too, not just the
// backfill, so this also covers any DB that already ran this migration under the old DEFAULT 0.
function imagesHasChannelTintOffColumn(db: Database.Database): boolean {
  const columns = db.prepare('PRAGMA table_info(images)').all() as Array<{ name: string }>
  return columns.some((column) => column.name === 'channel_tint_off')
}
function ensureImagesChannelTintOffColumn(db: Database.Database): void {
  const imagesExists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'images'").get() !== undefined
  if (!imagesExists) return // fresh project — already created via SCHEMA_SQL above, current shape
  if (imagesHasChannelTintOffColumn(db)) return
  db.exec('ALTER TABLE images ADD COLUMN channel_tint_off INTEGER NOT NULL DEFAULT 1')
}

// rev 14 (§8.5/§8.7, 2026-08-30): additive region-carrier and channel-title columns.
function annotationsHasOrphanedColumn(db: Database.Database): boolean {
  const columns = db.prepare('PRAGMA table_info(annotations)').all() as Array<{ name: string }>
  return columns.some((column) => column.name === 'is_orphaned')
}
function ensureAnnotationsOrphanedColumn(db: Database.Database): void {
  const annotationsExists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'annotations'").get() !== undefined
  if (!annotationsExists || annotationsHasOrphanedColumn(db)) return
  db.exec('ALTER TABLE annotations ADD COLUMN is_orphaned INTEGER NOT NULL DEFAULT 0')
  db.exec('CREATE INDEX IF NOT EXISTS idx_annotations_orphaned ON annotations(is_orphaned)')
}
function imagesHasChannelTitleColumn(db: Database.Database): boolean {
  const columns = db.prepare('PRAGMA table_info(images)').all() as Array<{ name: string }>
  return columns.some((column) => column.name === 'channel_title')
}
function ensureImagesChannelTitleColumn(db: Database.Database): void {
  const imagesExists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'images'").get() !== undefined
  if (!imagesExists || imagesHasChannelTitleColumn(db)) return
  db.exec('ALTER TABLE images ADD COLUMN channel_title TEXT')
}

// rev 10 (§10.7.8, corner triangle markers): figure_cells.corner_triangle — purely additive, same
// lightweight ADD-COLUMN pattern as rev 7/8's linked_group_id/channel_tint_off columns above. The
// inline CHECK constraint is fine on a plain ALTER TABLE ADD COLUMN here (unlike rev 9's
// panel_shapes.shape_type, which needed a full rename/recreate) because this is a genuinely NEW
// nullable column with no NOT NULL/DEFAULT requiring a backfill — every existing row's NULL
// already satisfies `IN ('ascending','descending')` trivially (SQLite CHECK constraints pass
// through on NULL), so there's nothing to migrate beyond adding the column itself.
function figureCellsHasCornerTriangleColumn(db: Database.Database): boolean {
  const columns = db.prepare('PRAGMA table_info(figure_cells)').all() as Array<{ name: string }>
  return columns.some((column) => column.name === 'corner_triangle')
}
function ensureFigureCellsCornerTriangleColumn(db: Database.Database): void {
  const figureCellsExists =
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'figure_cells'").get() !== undefined
  if (!figureCellsExists) return // fresh project — already created via SCHEMA_SQL above, current shape
  if (figureCellsHasCornerTriangleColumn(db)) return
  db.exec("ALTER TABLE figure_cells ADD COLUMN corner_triangle TEXT CHECK(corner_triangle IN ('ascending','descending'))")
}

function figureCellsHasCellShapeTypeColumn(db: Database.Database): boolean {
  const columns = db.prepare('PRAGMA table_info(figure_cells)').all() as Array<{ name: string }>
  return columns.some((column) => column.name === 'cell_shape_type')
}

// rev 11 (§10.7.9, row 48): corner_triangle RENAMED and WIDENED into cell_shape_type (10-value
// enum) + a new cell_shape_color column. SQLite can't ALTER a CHECK constraint or widen an enum
// in place, so — same recreate-table technique as rev 9's panel_shapes migration — this recreates
// figure_cells. **Handled with EXTRA care versus that precedent, per explicit instruction: unlike
// panel_shapes, figure_cells has a REAL incoming foreign key** (cell_groups.primary_cell_id
// REFERENCES figure_cells(id) ON DELETE CASCADE) **and figure_cells itself has an outgoing one
// back to cell_groups** (cell_group_id, the schema's own long-documented forward-reference cycle).
//
// **Confirmed empirically against this project's own better-sqlite3 build before writing this
// (not assumed) — a real, non-obvious hazard the panel_shapes precedent never had to deal with:**
// `ALTER TABLE figure_cells RENAME TO figure_cells_old` does NOT just rename figure_cells — SQLite
// (3.25+, the default unless PRAGMA legacy_alter_table=ON) also silently REWRITES every OTHER
// table's stored schema text that references it, so cell_groups's own `REFERENCES figure_cells(id)`
// silently becomes `REFERENCES figure_cells_old(id)`. With PRAGMA foreign_keys=ON (this
// connection's own default, §4), SQLite then refuses to DROP figure_cells_old at all, since
// cell_groups still has live rows whose FK now targets it — a real, reproducible
// SQLITE_CONSTRAINT_FOREIGNKEY failure, not a hypothetical. Recreating cell_groups too (to point
// its schema text back at plain `figure_cells`) turned out to have the EXACT SAME hazard in the
// other direction — renaming cell_groups away rewrites figure_cells's own `cell_group_id`
// REFERENCES clause to `cell_groups_old`. The fix, verified end-to-end with a real scratch
// database (foreign_key_check, a real cross-table JOIN, an actual invalid-FK rejection, and
// ON DELETE CASCADE all confirmed still correct afterward): rename BOTH old tables out of the way
// FIRST, before creating EITHER final table — so neither final CREATE TABLE is ever touched by a
// later RENAME — then create both final tables (their mutual forward references resolve by name,
// same "FK targets aren't checked at CREATE TABLE time" precedent this schema's own comments
// already rely on), copy both tables' data across, then drop both _old tables. PRAGMA foreign_keys
// itself cannot be toggled while inside a transaction, so it's turned OFF just before the
// transaction and unconditionally restored ON in a `finally` immediately after, regardless of
// success or failure — this connection must never be left with foreign key enforcement silently
// disabled.
function ensureCellShapeTypeMigration(db: Database.Database): void {
  const figureCellsExists =
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'figure_cells'").get() !== undefined
  if (!figureCellsExists) return // fresh project — already created via FIGURE_CELLS_SCHEMA_SQL above, current shape
  if (figureCellsHasCellShapeTypeColumn(db)) return // already migrated

  db.pragma('foreign_keys = OFF')
  try {
    const run = db.transaction(() => {
      db.exec('ALTER TABLE figure_cells RENAME TO figure_cells_old')
      db.exec('ALTER TABLE cell_groups RENAME TO cell_groups_old')
      db.exec('DROP INDEX IF EXISTS idx_cell_row')

      db.exec(FIGURE_CELLS_SCHEMA_SQL)
      db.exec(CELL_GROUPS_SCHEMA_SQL)

      // Every pre-existing triangle gets the SAME fixed black it already rendered with — a
      // genuinely value-preserving migration, not just a schema change; nothing visually changes
      // for a project that already has triangles placed before this migration runs. Old NULL
      // (no shape) stays NULL for both new columns.
      db.exec(`
        INSERT INTO figure_cells (id, row_id, column_start, column_span, row_span, content_type, text_value, crop_annotation_id, crop_frame_json, frame_height_px, cell_group_id, style_json, bracket_value, cell_shape_type, cell_shape_color)
        SELECT id, row_id, column_start, column_span, row_span, content_type, text_value, crop_annotation_id, crop_frame_json, frame_height_px, cell_group_id, style_json, bracket_value,
          CASE corner_triangle
            WHEN 'ascending'  THEN 'triangleAscending'
            WHEN 'descending' THEN 'triangleDescending'
            ELSE NULL
          END,
          CASE WHEN corner_triangle IS NOT NULL THEN '#000000' ELSE NULL END
        FROM figure_cells_old
      `)
      db.exec('INSERT INTO cell_groups (id, panel_id, primary_cell_id, member_cell_ids_json) SELECT id, panel_id, primary_cell_id, member_cell_ids_json FROM cell_groups_old')

      db.exec('DROP TABLE figure_cells_old')
      db.exec('DROP TABLE cell_groups_old')
    })
    run()
  } finally {
    db.pragma('foreign_keys = ON')
  }
}

// Prompt 180 (SH-1, SH-2): widens figure_cells.cell_shape_type's CHECK list by the 12 stroked brace / bracket values. User decision
// 2026-12-07 "Detect by table, no bump": the step reads the table's own stored DDL (sqlite_master) and recreates it only while that DDL
// lacks the new values, so it runs once, on any library (also one whose v31 upgrade is blocked at v30), and never changes user_version.
// The new table is the STORED DDL with only the CHECK list replaced: real libraries carry columns the schema constant does not (every
// library re-gains the vestigial rev-10 `corner_triangle` column at open, appended by ALTER TABLE after rev 11 dropped it), so the constant
// must not be used here. Otherwise it is rev 11's recreate (see ensureCellShapeTypeMigration above): cell_groups' DDL is read BEFORE any
// rename (a rename rewrites the other table's REFERENCES text), both tables are renamed away before either is created, every column is
// copied by name, and the indexes are recreated from their stored DDL once the old tables are gone. No value changes.
const LINE_CELL_SHAPE_MARKER = "'braceOpenDown'"
const CELL_SHAPE_CHECK_PATTERN = /(cell_shape_type\s+TEXT\s+CHECK\s*\(\s*cell_shape_type\s+IN\s*\()([^)]*)(\))/

export function figureCellsNeedLineShapeTypes(db: Database.Database): boolean {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'figure_cells'").get() as { sql: string } | undefined
  return row !== undefined && CELL_SHAPE_CHECK_PATTERN.test(row.sql) && !row.sql.includes(LINE_CELL_SHAPE_MARKER)
}

function ensureLineCellShapeTypes(db: Database.Database): void {
  if (!figureCellsNeedLineShapeTypes(db)) return
  const ddlOf = (name: string): string => (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) as { sql: string }).sql
  const cellsDdl = ddlOf('figure_cells').replace(CELL_SHAPE_CHECK_PATTERN, (_all, head: string, _list: string, tail: string) => `${head}${CELL_SHAPE_TYPES.map((t) => `'${t}'`).join(', ')}${tail}`)
  const groupsDdl = ddlOf('cell_groups')
  const indexes = (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name IN ('figure_cells', 'cell_groups') AND sql IS NOT NULL").all() as Array<{ sql: string }>).map((r) => r.sql)
  const columnsOf = (table: string): string => (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => `"${c.name}"`).join(', ')
  const cellColumns = columnsOf('figure_cells')
  const groupColumns = columnsOf('cell_groups')
  db.pragma('foreign_keys = OFF')
  try {
    db.transaction(() => {
      db.exec('ALTER TABLE figure_cells RENAME TO figure_cells_old')
      db.exec('ALTER TABLE cell_groups RENAME TO cell_groups_old')
      db.exec(cellsDdl)
      db.exec(groupsDdl)
      db.exec(`INSERT INTO figure_cells (${cellColumns}) SELECT ${cellColumns} FROM figure_cells_old`)
      db.exec(`INSERT INTO cell_groups (${groupColumns}) SELECT ${groupColumns} FROM cell_groups_old`)
      db.exec('DROP TABLE figure_cells_old')
      db.exec('DROP TABLE cell_groups_old')
      for (const sql of indexes) db.exec(sql)
    })()
  } finally {
    db.pragma('foreign_keys = ON')
  }
}

// rev 12: association tables backing molecular-weight crop attachments and per-image channel
// visibility. Both are independent additions, so CREATE IF NOT EXISTS makes this safe for
// projects that were opened during an earlier attempt at this migration.
function ensureMwMarkAttachmentTables(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS mw_mark_crops (
      mw_mark_id TEXT NOT NULL REFERENCES mw_marks(id) ON DELETE CASCADE,
      annotation_id TEXT NOT NULL REFERENCES annotations(id) ON DELETE CASCADE,
      PRIMARY KEY (mw_mark_id, annotation_id)
    );
    CREATE INDEX IF NOT EXISTS idx_mw_mark_crops_annotation ON mw_mark_crops(annotation_id);
    CREATE TABLE IF NOT EXISTS annotation_hidden_channels (
      annotation_id TEXT NOT NULL REFERENCES annotations(id) ON DELETE CASCADE,
      image_id TEXT NOT NULL REFERENCES images(id) ON DELETE CASCADE,
      PRIMARY KEY (annotation_id, image_id)
    );
  `)
}

// rev 13 (PA5): filesystem tags are separate associations for folders and for an image's own
// tags. The latter deliberately does not replace annotation_tags: the listing combines both
// sources. CREATE IF NOT EXISTS keeps the migration idempotent.
function ensureFilesystemTagTables(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS filesystem_folder_tags (
      folder_id TEXT REFERENCES filesystem_items(id) ON DELETE CASCADE,
      tag_id TEXT REFERENCES tags(id) ON DELETE CASCADE,
      PRIMARY KEY (folder_id, tag_id)
    );
    CREATE TABLE IF NOT EXISTS filesystem_image_tags (
      image_id TEXT REFERENCES images(id) ON DELETE CASCADE,
      tag_id TEXT REFERENCES tags(id) ON DELETE CASCADE,
      PRIMARY KEY (image_id, tag_id)
    );
  `)
}

function mwMarksHasLinkedGroupIdColumn(db: Database.Database): boolean {
  const columns = db.prepare('PRAGMA table_info(mw_marks)').all() as Array<{ name: string }>
  return columns.some((column) => column.name === 'linked_group_id')
}
function ensureMwMarksLinkedGroupIdColumn(db: Database.Database): void {
  const mwMarksExists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'mw_marks'").get() !== undefined
  if (!mwMarksExists) return // fresh project — already created via SCHEMA_SQL above, current shape
  if (mwMarksHasLinkedGroupIdColumn(db)) return
  db.exec('ALTER TABLE mw_marks ADD COLUMN linked_group_id TEXT')
  db.exec('CREATE INDEX IF NOT EXISTS idx_mw_marks_linked_group ON mw_marks(linked_group_id)')
}

// rev 17 (§8.4/§8.5): explicit MW-mark bindings opt out of automatic crop attachment.
function ensureMwMarksAutoAttachColumn(db: Database.Database): void {
  const mwMarksExists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'mw_marks'").get() !== undefined
  if (!mwMarksExists) return // fresh project — already created via SCHEMA_SQL above, current shape
  const columns = db.prepare('PRAGMA table_info(mw_marks)').all() as Array<{ name: string }>
  if (columns.some((column) => column.name === 'auto_attach')) return
  db.exec('ALTER TABLE mw_marks ADD COLUMN auto_attach INTEGER NOT NULL DEFAULT 1')
}

function panelShapesHasTextValueColumn(db: Database.Database): boolean {
  const columns = db.prepare('PRAGMA table_info(panel_shapes)').all() as Array<{ name: string }>
  return columns.some((column) => column.name === 'text_value')
}

// rev 9 (§10.6.1, row 45): widens panel_shapes.shape_type's CHECK constraint to allow
// 'oval'/'line'/'arrow'/'textBox' alongside 'rectangle', and adds the new nullable text_value
// column row 46's Text Box needs — bundled into one migration so row 46 doesn't need its own
// separate schema change. SQLite can't ALTER a CHECK constraint directly, so (like rev 3's
// annotations migration) this recreates the table — but UNLIKE rev 3, every existing row's data
// is preserved as-is: no existing shape_type value is ever invalid against the widened set, so
// nothing needs discarding, only carried across the recreation.
function ensurePanelShapesWidenedShapeTypeSchema(db: Database.Database): void {
  const panelShapesExists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'panel_shapes'").get() !== undefined
  if (!panelShapesExists) return // fresh project — already created via PANEL_SHAPES_SCHEMA_SQL above, current shape
  if (panelShapesHasTextValueColumn(db)) return // already migrated

  const run = db.transaction(() => {
    db.exec('ALTER TABLE panel_shapes RENAME TO panel_shapes_old')
    // The renamed table keeps its original index name — free it before PANEL_SHAPES_SCHEMA_SQL
    // tries to create a new index under that same name (SQLite index names are global, not
    // scoped per table, so the two would otherwise collide).
    db.exec('DROP INDEX IF EXISTS idx_panel_shapes_panel')
    db.exec(PANEL_SHAPES_SCHEMA_SQL)
    db.exec(`
      INSERT INTO panel_shapes (id, panel_id, shape_type, x, y, width, height, rotation_deg, style_json, created_at, text_value)
      SELECT id, panel_id, shape_type, x, y, width, height, rotation_deg, style_json, created_at, NULL
      FROM panel_shapes_old
    `)
    db.exec('DROP TABLE panel_shapes_old')
  })
  run()
}

// rev 224 (§10.6.2, schema v22): widens panel_shapes.shape_type's CHECK to admit 'chart'. Same recreate-table technique as rev 9 above, with
// the same care: every column of every existing row is carried across unchanged (the column list is read from the live table, so a future
// column cannot be silently dropped), and any index other than the standard one is re-created from its stored SQL. Idempotent: a table
// whose stored DDL already mentions 'chart' is left alone. All in one transaction - a failure leaves the old table untouched.
function ensurePanelShapesChartShapeTypeSchema(db: Database.Database): void {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'panel_shapes'").get() as { sql: string | null } | undefined
  if (!row) return // fresh project - already created via PANEL_SHAPES_SCHEMA_SQL, current shape
  if ((row.sql ?? '').includes("'chart'")) return // already migrated

  const columns = (db.prepare('PRAGMA table_info(panel_shapes)').all() as Array<{ name: string }>).map((c) => `"${c.name}"`).join(', ')
  const extraIndexes = (
    db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'panel_shapes' AND sql IS NOT NULL AND name <> 'idx_panel_shapes_panel'").all() as Array<{ name: string; sql: string }>
  ).map((i) => i.sql)
  const run = db.transaction(() => {
    db.exec('ALTER TABLE panel_shapes RENAME TO panel_shapes_old')
    db.exec('DROP INDEX IF EXISTS idx_panel_shapes_panel')
    db.exec(PANEL_SHAPES_SCHEMA_SQL)
    db.exec(`INSERT INTO panel_shapes (${columns}) SELECT ${columns} FROM panel_shapes_old`)
    db.exec('DROP TABLE panel_shapes_old')
    for (const sql of extraIndexes) db.exec(sql)
  })
  run()
}

// rev 16 (§10.11): locked figures keep their crop render inputs in a nullable JSON snapshot on
// the panel row. Existing figures therefore remain unlocked without a data rewrite.
function figurePanelsHaveColumn(db: Database.Database, name: string): boolean {
  const columns = db.prepare('PRAGMA table_info(figure_panels)').all() as Array<{ name: string }>
  return columns.some((column) => column.name === name)
}

function ensureFigurePanelLockColumns(db: Database.Database): void {
  const panelsExist = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'figure_panels'").get() !== undefined
  if (!panelsExist) return
  if (!figurePanelsHaveColumn(db, 'locked_at')) db.exec('ALTER TABLE figure_panels ADD COLUMN locked_at TEXT')
  if (!figurePanelsHaveColumn(db, 'lock_snapshot_json')) db.exec('ALTER TABLE figure_panels ADD COLUMN lock_snapshot_json TEXT')
}

// rev 18 (§10.7.2): a panel-wide column gap mirrors row_spacing. Existing panels receive the
// same zero-gap default as new panels, so the schema addition has no visual effect until CANVAS
// wires its consumer.
function ensureFigurePanelColumnSpacing(db: Database.Database): void {
  const panelsExist = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'figure_panels'").get() !== undefined
  if (!panelsExist || figurePanelsHaveColumn(db, 'column_spacing')) return
  db.exec('ALTER TABLE figure_panels ADD COLUMN column_spacing REAL NOT NULL DEFAULT 0')
}

// rev 166 (§8.9.5, schema v19): quantification_regions is a whole new table, not a column added
// to an existing one — same plain "create if missing" pattern as rev 6's panel_shapes and rev 15's
// shape_icons, since existing projects predate it entirely and it has no legacy rows to carry
// across.
function ensureQuantificationRegionsSchema(db: Database.Database): void {
  const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'quantification_regions'").get() !== undefined
  if (exists) return
  db.exec(QUANTIFICATION_REGIONS_SCHEMA_SQL)
}

// rev 166 (§8.9.3, schema v19): images.quant_inverted — purely additive, same lightweight
// ALTER TABLE ... ADD COLUMN pattern as rev 8's channel_tint_off. Deliberately independent of
// images.inverted (display-only, §6): this column affects measured values.
function imagesHasQuantInvertedColumn(db: Database.Database): boolean {
  const columns = db.prepare('PRAGMA table_info(images)').all() as Array<{ name: string }>
  return columns.some((column) => column.name === 'quant_inverted')
}
function ensureImagesQuantInvertedColumn(db: Database.Database): void {
  const imagesExists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'images'").get() !== undefined
  if (!imagesExists) return // fresh project — already created via SCHEMA_SQL above, current shape
  if (imagesHasQuantInvertedColumn(db)) return
  db.exec('ALTER TABLE images ADD COLUMN quant_inverted INTEGER NOT NULL DEFAULT 0')
}

// rev 173/174 (§8.7.1, schema v20): images.orientation — purely additive, same lightweight
// ALTER TABLE ... ADD COLUMN pattern as quant_inverted above. Existing images are unoriented (0).
function ensureImagesOrientationColumn(db: Database.Database): void {
  const imagesExists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'images'").get() !== undefined
  if (!imagesExists) return
  const columns = db.prepare('PRAGMA table_info(images)').all() as Array<{ name: string }>
  if (columns.some((column) => column.name === 'orientation')) return
  db.exec('ALTER TABLE images ADD COLUMN orientation INTEGER NOT NULL DEFAULT 0')
}

// rev 194 (§8.9.12, schema v21): images.quant_is_control + the partial UNIQUE index that enforces "one
// loading control per set" in storage. Purely additive, same lightweight ALTER pattern as v19/v20. Existing
// images are not controls (0). A fresh project already has both from SCHEMA_SQL.
function ensureImagesQuantIsControlColumn(db: Database.Database): void {
  const imagesExists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'images'").get() !== undefined
  if (!imagesExists) return
  const columns = db.prepare('PRAGMA table_info(images)').all() as Array<{ name: string }>
  if (!columns.some((column) => column.name === 'quant_is_control')) {
    db.exec('ALTER TABLE images ADD COLUMN quant_is_control INTEGER NOT NULL DEFAULT 0')
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_images_one_quant_control ON images(image_set_id) WHERE quant_is_control = 1 AND image_set_id IS NOT NULL')
}

// rev 228 (§10A.4, schema v23): the Gallery's three small tables - additive, created only when missing (a fresh project already has them from SCHEMA_SQL).
function ensureGalleryTables(db: Database.Database): void {
  const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'gallery_stars'").get() !== undefined
  if (exists) return
  db.transaction(() => db.exec(GALLERY_SCHEMA_SQL))()
}

// rev 234 (§8.2.5.3, schema v24): images.pixel_format / display_min / display_max. Additive ALTERs; the FIRST time the column is added, every
// image/tiff row gets its pixel_format from the TIFF HEADER (never the pixels): 'uchar' / 'ushort' / 'float' (null when it is none of those or
// the file is missing). Other rows stay NULL. Rows that turn out to be 'float' were imported before float support, so their stored renditions
// are the old colour-converted garbage; those are NOT deleted here - float renditions live in window-keyed folders (floatRenditions.ts), so the
// first view of such an image generates correct ones lazily. The migration returns their ids so a test can assert exactly which rows were flagged.
export interface PixelFormatMigrationResult {
  ran: boolean
  filled: number
  floatImageIds: string[]
}
function ensureImagesPixelFormatColumns(db: Database.Database, projectRoot: string): PixelFormatMigrationResult {
  const none: PixelFormatMigrationResult = { ran: false, filled: 0, floatImageIds: [] }
  const imagesExists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'images'").get() !== undefined
  if (!imagesExists) return none
  const columns = (db.prepare('PRAGMA table_info(images)').all() as Array<{ name: string }>).map((column) => column.name)
  if (columns.includes('pixel_format')) {
    if (!columns.includes('display_min')) db.exec('ALTER TABLE images ADD COLUMN display_min REAL')
    if (!columns.includes('display_max')) db.exec('ALTER TABLE images ADD COLUMN display_max REAL')
    return none
  }
  const result: PixelFormatMigrationResult = { ran: true, filled: 0, floatImageIds: [] }
  db.transaction(() => {
    db.exec('ALTER TABLE images ADD COLUMN pixel_format TEXT')
    if (!columns.includes('display_min')) db.exec('ALTER TABLE images ADD COLUMN display_min REAL')
    if (!columns.includes('display_max')) db.exec('ALTER TABLE images ADD COLUMN display_max REAL')
    const rows = db.prepare("SELECT id, content_hash FROM images WHERE mime_type = 'image/tiff'").all() as Array<{ id: string; content_hash: string }>
    const update = db.prepare('UPDATE images SET pixel_format = ? WHERE id = ?')
    for (const row of rows) {
      const file = resolveOriginalPathSync(projectRoot, row.id, row.content_hash)
      if (!file) continue
      let format: string | null
      try {
        format = readTiffInfo(file).pixelFormat
      } catch {
        format = null
      }
      if (format === null) continue
      update.run(format, row.id)
      result.filled++
      if (format === 'float') result.floatImageIds.push(row.id)
    }
  })()
  return result
}
// rev 234 (§8.2.5.6, schema v25): the `acquisitions` table and the five acquisition columns of `images`. Purely additive: existing images simply have
// no acquisition (all NULL). A fresh project already has everything from SCHEMA_SQL.
function ensureAcquisitionsSchema(db: Database.Database): void {
  const imagesExists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'images'").get() !== undefined
  if (!imagesExists) return
  db.transaction(() => {
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'acquisitions'").get() === undefined) db.exec(ACQUISITIONS_SCHEMA_SQL)
    const columns = new Set((db.prepare('PRAGMA table_info(images)').all() as Array<{ name: string }>).map((column) => column.name))
    const wanted: Array<[string, string]> = [
      ['acquisition_id', 'TEXT REFERENCES acquisitions(id) ON DELETE SET NULL'],
      ['channel_raw_label', 'TEXT'],
      ['channel_excitation_nm', 'INTEGER'],
      ['channel_emission_nm', 'INTEGER'],
      ['acq_settings_text', 'TEXT']
    ]
    for (const [name, type] of wanted) if (!columns.has(name)) db.exec(`ALTER TABLE images ADD COLUMN ${name} ${type}`)
  })()
}
// rev 241 (§6B.1, schema v26, Prompt 132): additive display-range columns + the image_stats table. When the columns are FIRST added, pixel_format is
// backfilled from file headers for rows that have none (headers only, no pixel decoding) and nominal_max is set by pixel_format (255 / 65535 / NULL).
// Existing display_min / display_max / gamma / contrast / brightness are not touched. Idempotent: a reopen finds the columns and does nothing.
export interface DisplayFoundationsResult {
  ran: boolean
  pixelFormatFilled: number
  nominalMaxSet: number
}
export let lastQuantReadMigration: QuantReadMigrationResult = NO_QUANT_READ_MIGRATION
export let lastDisplayModelMigration: DisplayMigrationResult = NO_DISPLAY_MIGRATION
export let lastDisplayFoundationsMigration: DisplayFoundationsResult = { ran: false, pixelFormatFilled: 0, nominalMaxSet: 0 }
function ensureDisplayRangeFoundations(db: Database.Database, projectRoot: string): DisplayFoundationsResult {
  const result: DisplayFoundationsResult = { ran: false, pixelFormatFilled: 0, nominalMaxSet: 0 }
  const imagesExists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'images'").get() !== undefined
  if (!imagesExists) return result
  db.transaction(() => {
    db.exec(IMAGE_STATS_SCHEMA_SQL)
    if (!(db.prepare('PRAGMA table_info(image_stats)').all() as Array<{ name: string }>).some((c) => c.name === 'n_nonfinite')) db.exec('ALTER TABLE image_stats ADD COLUMN n_nonfinite INTEGER NOT NULL DEFAULT 0')
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'quantification_regions'").get() !== undefined && !(db.prepare('PRAGMA table_info(quantification_regions)').all() as Array<{ name: string }>).some((c) => c.name === 'non_finite_count')) db.exec('ALTER TABLE quantification_regions ADD COLUMN non_finite_count INTEGER NOT NULL DEFAULT 0')
    const columns = new Set((db.prepare('PRAGMA table_info(images)').all() as Array<{ name: string }>).map((column) => column.name))
    if (columns.has('display_gamma') && columns.has('nominal_max')) return
    result.ran = true
    const wanted: Array<[string, string]> = [
      ['display_gamma', 'REAL NOT NULL DEFAULT 1.0'],
      ['nominal_max', 'REAL'],
      ['saturation_value', 'REAL'],
      ['instrument_min', 'REAL'],
      ['instrument_max', 'REAL']
    ]
    for (const [name, type] of wanted) if (!columns.has(name)) db.exec(`ALTER TABLE images ADD COLUMN ${name} ${type}`)
    const rows = db.prepare('SELECT id, content_hash, pixel_format FROM images').all() as Array<{ id: string; content_hash: string; pixel_format: string | null }>
    const setFormat = db.prepare('UPDATE images SET pixel_format = ? WHERE id = ?')
    const setNominal = db.prepare('UPDATE images SET nominal_max = ? WHERE id = ?')
    for (const row of rows) {
      let format: PixelFormat | null = isPixelFormat(row.pixel_format) ? row.pixel_format : null
      if (format === null) {
        const file = resolveOriginalPathSync(projectRoot, row.id, row.content_hash)
        format = file ? readPixelFormatSync(file) : null
        if (format !== null) {
          setFormat.run(format, row.id)
          result.pixelFormatFilled++
        }
      }
      const nominal = nominalMaxFor(format)
      if (nominal !== null) {
        setNominal.run(nominal, row.id)
        result.nominalMaxSet++
      }
    }
  })()
  return result
}
export let lastPixelFormatMigration: PixelFormatMigrationResult = { ran: false, filled: 0, floatImageIds: [] }

// R7 (Prompt 133): the v27 display migration clears the persisted undo history. Before ANY migration step of that upgrade, project.sqlite is copied beside itself
// (`project.sqlite.pre-v27.bak`, once: an existing backup is never overwritten) so nothing - history included - is unrecoverable. Only for an existing library that has
// not been migrated yet; a fresh or already-migrated library gets no copy. Returns the backup's file name (or null).
export const PRE_V27_BACKUP_SUFFIX = '.pre-v27.bak'
function backupBeforeDisplayMigration(db: Database.Database, projectRoot: string): string | null {
  const imagesExist = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'images'").get() !== undefined
  if (!imagesExist) return null
  const migrated = (db.prepare('PRAGMA table_info(images)').all() as Array<{ name: string }>).some((c) => c.name === 'display_migrated')
  if (migrated) return null
  const target = `${projectDbPath(projectRoot)}${PRE_V27_BACKUP_SUFFIX}`
  try {
    if (fs.existsSync(target)) return path.basename(target)
    db.pragma('wal_checkpoint(TRUNCATE)') // fold the write-ahead log into the main file so the copy is complete
    fs.copyFileSync(projectDbPath(projectRoot), target)
    return path.basename(target)
  } catch {
    return null // a failed copy must not stop the library from opening; the notice then names no backup
  }
}

// v29 (Prompt 156, SC-6): images(image_set_id), idempotent. See schema.ts for the measurement behind it.
export function ensureImagesSetIndex(db: Database.Database): void {
  db.exec('CREATE INDEX IF NOT EXISTS idx_images_set ON images(image_set_id)')
}

// v30 (Prompt 162, RI-1): the replacement record table + its index, idempotent and additive (no backup, no backfill).
export function ensureImageReplacementsTable(db: Database.Database): void {
  db.exec(IMAGE_REPLACEMENTS_SCHEMA_SQL)
}

// v32 (Prompt 191, AB-1): the `crop_antibodies` table, IF NOT EXISTS. Independent of the v31 step: it only references annotations(id), which every version has.
function ensureCropAntibodiesTable(db: Database.Database): void {
  db.exec(CROP_ANTIBODIES_SCHEMA_SQL)
}

// v33 (Prompt 274, SH-6): the `shared_from` table, IF NOT EXISTS. An existing v31 / v32 library (one that has not got the table yet) is first copied beside itself as
// `project.sqlite.pre-v33.bak` (once: an existing backup is never overwritten; `backup: false` for a review package's cache copy and a library being written). A fresh library
// and a v30 or older one (its own upgrade steps decide its backups) get no copy. A failed copy does not stop the library from opening. Returns the backup's name or null.
export const PRE_V33_BACKUP_SUFFIX = '.pre-v33.bak'
function ensureSharedFromTable(db: Database.Database, projectRoot: string, versionOnArrival: number, options: { backup: boolean }): string | null {
  const has = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'shared_from'").get() !== undefined
  let backupFile: string | null = null
  if (!has && options.backup && versionOnArrival >= 31 && versionOnArrival < SCHEMA_VERSION) {
    const target = `${projectDbPath(projectRoot)}${PRE_V33_BACKUP_SUFFIX}`
    try {
      if (!fs.existsSync(target)) {
        db.pragma('wal_checkpoint(TRUNCATE)')
        fs.copyFileSync(projectDbPath(projectRoot), target)
      }
      backupFile = path.basename(target)
    } catch {
      backupFile = null
    }
  }
  db.exec(SHARED_FROM_SCHEMA_SQL)
  return backupFile
}
export let lastSharedFromBackup: string | null = null

// v34 (Prompt 302, DU-3): images.duplicate_of_image_id, added when missing (idempotent, additive: no backup, no backfill). SQLite allows a REFERENCES clause on ADD COLUMN when the
// default is NULL. Like v32 / v33 it runs before the v31 step, so a library that stays on v30 has the column too.
function ensureImagesDuplicateOfColumn(db: Database.Database): void {
  const imagesExists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'images'").get() !== undefined
  if (!imagesExists) return
  const columns = db.prepare('PRAGMA table_info(images)').all() as Array<{ name: string }>
  if (columns.some((column) => column.name === 'duplicate_of_image_id')) return
  db.exec('ALTER TABLE images ADD COLUMN duplicate_of_image_id TEXT REFERENCES images(id) ON DELETE SET NULL')
}

// v35 (Prompt 305, spec Rev 338): quantification_regions.group_name (RS-1) and figure_panels.column_spacings_json (FE-3), each added when missing (idempotent, additive:
// no backup, no backfill). Runs before the v31 step like v32-v34, so a library that stays on v30 has them too.
function ensureV35Columns(db: Database.Database): void {
  const add = (table: string, column: string, ddl: string): void => {
    const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !== undefined
    if (!exists) return
    const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>
    if (columns.some((c) => c.name === column)) return
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`)
  }
  add('quantification_regions', 'group_name', 'TEXT')
  add('figure_panels', 'column_spacings_json', 'TEXT')
}

// v36 (Prompt 333, spec Rev 348 LD-6): mw_marks.value_unit, added when missing (idempotent; every existing mark is kDa). Like v33 an existing v31 - v35 library is first copied
// beside itself as `project.sqlite.pre-v36.bak` (once, never overwritten; not with `backup: false`); a failed copy does not stop the library from opening. It runs before the
// v33 - v35 steps, so the copy is the library as it arrived. Returns the backup's name or null.
export const PRE_V36_BACKUP_SUFFIX = '.pre-v36.bak'
function ensureMwMarksValueUnitColumn(db: Database.Database, projectRoot: string, versionOnArrival: number, options: { backup: boolean }): string | null {
  const columns = db.prepare('PRAGMA table_info(mw_marks)').all() as Array<{ name: string }>
  if (columns.length === 0 || columns.some((column) => column.name === 'value_unit')) return null
  let backupFile: string | null = null
  if (options.backup && versionOnArrival >= 31 && versionOnArrival < SCHEMA_VERSION) {
    const target = `${projectDbPath(projectRoot)}${PRE_V36_BACKUP_SUFFIX}`
    try {
      if (!fs.existsSync(target)) {
        db.pragma('wal_checkpoint(TRUNCATE)')
        fs.copyFileSync(projectDbPath(projectRoot), target)
      }
      backupFile = path.basename(target)
    } catch {
      backupFile = null
    }
  }
  db.exec("ALTER TABLE mw_marks ADD COLUMN value_unit TEXT NOT NULL DEFAULT 'kDa'")
  return backupFile
}
export let lastMwUnitBackup: string | null = null

// v37 (Prompt 335, spec Rev 354 UN-6): figure_panels.mw_unit_position, added when missing (idempotent; NULL on every existing figure). `kb` as a mw_marks.value_unit needs no table
// change. The copy `project.sqlite.pre-v37.bak` follows the v36 rules above; this step runs before the v36 one, so the copy is the library as it arrived.
export const PRE_V37_BACKUP_SUFFIX = '.pre-v37.bak'
function ensureFigureUnitPositionColumn(db: Database.Database, projectRoot: string, versionOnArrival: number, options: { backup: boolean }): string | null {
  const columns = db.prepare('PRAGMA table_info(figure_panels)').all() as Array<{ name: string }>
  if (columns.length === 0 || columns.some((column) => column.name === 'mw_unit_position')) return null
  let backupFile: string | null = null
  if (options.backup && versionOnArrival >= 31 && versionOnArrival < SCHEMA_VERSION) {
    const target = `${projectDbPath(projectRoot)}${PRE_V37_BACKUP_SUFFIX}`
    try {
      if (!fs.existsSync(target)) {
        db.pragma('wal_checkpoint(TRUNCATE)')
        fs.copyFileSync(projectDbPath(projectRoot), target)
      }
      backupFile = path.basename(target)
    } catch {
      backupFile = null
    }
  }
  db.exec('ALTER TABLE figure_panels ADD COLUMN mw_unit_position TEXT')
  return backupFile
}
export let lastUnitPositionBackup: string | null = null

// v31 (Prompt 177, CG-6): the crop = figure upgrade (Prompt 176's planCropGeometryUpgrade / applyCropGeometryUpgrade), ONCE, at open, after every earlier step.
// Order: plan (reads only) -> a blocker keeps the library on v30, untouched (user decision 2026-12-07: stay on v30 + a toast; the next open tries again) ->
// the backup project.sqlite.pre-v31.bak (not for a review package's cache copy, RP-7, nor for a library with nothing to change and no undo history) -> ONE
// transaction: crops redrawn / forked, cells re-pointed, the undo history cleared (user decision 2026-12-07: its steps hold independent cell frames) and
// user_version = 31 -> the legacy-original renames after the commit. Any failure before the commit leaves v30 exactly as it was. Returns the version to stamp.
export interface CropGeometryOpenResult {
  ran: boolean
  blocked: boolean
  counts: CropGeometryUpgradeCounts | null
  reason: string | null
}
export let lastCropGeometryUpgrade: CropGeometryOpenResult = { ran: false, blocked: false, counts: null, reason: null }
const CROP_GEOMETRY_VERSION = 31
function runCropGeometryUpgradeAtOpen(db: Database.Database, projectRoot: string, versionOnArrival: number, options: { backup: boolean }): number {
  lastCropGeometryUpgrade = { ran: false, blocked: false, counts: null, reason: null }
  if (versionOnArrival >= CROP_GEOMETRY_VERSION) return SCHEMA_VERSION
  const stayOnV30 = (reason: string, blockers: number, byKind: Record<string, number>): number => {
    lastCropGeometryUpgrade = { ran: false, blocked: true, counts: null, reason }
    addCropGeometryNotice(projectRoot, { cropGeometryBlocked: { blockers, byKind, reason } })
    return CROP_GEOMETRY_VERSION - 1
  }
  try {
    const plan = planCropGeometryUpgrade(db, projectRoot)
    if (plan.blockers.length > 0) {
      const byKind: Record<string, number> = {}
      for (const b of plan.blockers) byKind[b.kind] = (byKind[b.kind] ?? 0) + 1
      return stayOnV30(`${plan.blockers.length} crop cell(s) need a decision`, plan.blockers.length, byKind)
    }
    const historyRows = (db.prepare('SELECT COUNT(*) AS n FROM history').get() as { n: number }).n
    if (!planHasWork(plan) && historyRows === 0) return SCHEMA_VERSION // a new or empty library: nothing to change, nothing to keep
    let backupFile: string | null = null
    if (options.backup) {
      backupFile = backupBeforeCropGeometryUpgrade(db, projectRoot)
      if (backupFile === null) return stayOnV30('the backup project.sqlite.pre-v31.bak could not be written', 0, {})
    }
    let historyCleared = 0
    const result = applyCropGeometryUpgrade(db, projectRoot, {
      backup: false, // made above
      inTransaction: () => {
        historyCleared = (db.prepare('SELECT COUNT(*) AS n FROM history').get() as { n: number }).n
        db.exec('DELETE FROM history')
        db.pragma(`user_version = ${CROP_GEOMETRY_VERSION}`)
      }
    })
    if (!result.ok) return stayOnV30(result.reason, result.plan.blockers.length, {})
    const c = result.plan.counts
    const counts: CropGeometryUpgradeCounts = {
      cropsRedrawn: c.cropsRedrawn,
      siblingsFollowing: c.siblingsFollowing,
      forksMade: c.forksMade,
      cellsRepointed: c.cropCellsRepointed + c.labelCellsRepointed,
      legacyRenames: result.plan.legacyRenames.length - result.fileMoveErrors.length,
      historyCleared,
      backupFile
    }
    lastCropGeometryUpgrade = { ran: true, blocked: false, counts, reason: null }
    addCropGeometryNotice(projectRoot, { cropGeometry: counts })
    return SCHEMA_VERSION
  } catch (error) {
    // the transaction rolled back (or never began): the library is still v30
    return stayOnV30(`the upgrade stopped: ${error instanceof Error ? error.message : String(error)}`, 0, {})
  }
}

// Creates project.sqlite (per §0.1) on first launch of a project and applies the §4 schema.
// Safe to call on an already-initialized project — it opens the existing database as-is.
// Prompt 177: `backup: false` for a review package's cache copy and a package being written (RP-7: the package file is the original).
export function openOrCreateProjectDatabase(projectRoot: string, options: { backup?: boolean } = {}): Database.Database {
  fs.mkdirSync(projectRoot, { recursive: true })
  const db = openWithForeignKeysEnabled(projectDbPath(projectRoot))

  if (!schemaExists(db)) {
    db.exec(SCHEMA_SQL)
  }
  const versionOnArrival = db.pragma('user_version', { simple: true }) as number
  const backupFile = backupBeforeDisplayMigration(db, projectRoot)

  ensureCurrentHistorySchema(db)
  ensureCurrentAnnotationsSchema(db)
  ensureCurrentProteinNameSchema(db)
  ensureCurrentFigureCellsSchema(db)
  ensureCurrentPanelShapesSchema(db)
  ensureAnnotationsLinkedGroupIdColumn(db)
  ensureMwMarksLinkedGroupIdColumn(db)
  ensureMwMarksAutoAttachColumn(db)
  ensureImagesChannelTintOffColumn(db)
  ensurePanelShapesWidenedShapeTypeSchema(db)
  ensurePanelShapesChartShapeTypeSchema(db)
  ensureFigureCellsCornerTriangleColumn(db)
  ensureCellShapeTypeMigration(db)
  ensureLineCellShapeTypes(db) // Prompt 180: + brace / bracket cell shapes (table DDL check, no version bump)
  ensureMwMarkAttachmentTables(db)
  ensureFilesystemTagTables(db)
  ensureAnnotationsOrphanedColumn(db)
  ensureImagesChannelTitleColumn(db)
  ensureShapeIconsSchema(db)
  ensureFigurePanelLockColumns(db)
  ensureFigurePanelColumnSpacing(db)
  ensureQuantificationRegionsSchema(db)
  ensureImagesQuantInvertedColumn(db)
  ensureImagesOrientationColumn(db)
  ensureImagesQuantIsControlColumn(db)
  ensureGalleryTables(db)
  lastPixelFormatMigration = ensureImagesPixelFormatColumns(db, projectRoot)
  ensureAcquisitionsSchema(db)
  lastDisplayFoundationsMigration = ensureDisplayRangeFoundations(db, projectRoot)
  lastDisplayModelMigration = migrateDisplayModelPhase1(db)
  if (lastDisplayModelMigration.ran && lastDisplayModelMigration.historyCleared > 0) writeUpgradeNotice(projectRoot, { kind: 'undo-reset', clearedRows: lastDisplayModelMigration.historyCleared, backupFile })
  // Prompt 141 (v28): the one-time stale step for 16-bit and standalone float quantification results (gate = the version the file had on arrival)
  lastQuantReadMigration = migrateQuantificationReadFix(db, versionOnArrival)
  if (lastQuantReadMigration.staleRegions > 0) addQuantCorrectionNotice(projectRoot, lastQuantReadMigration.staleRegions)
  ensureImagesSetIndex(db)
  ensureImageReplacementsTable(db)
  ensureCropAntibodiesTable(db) // Prompt 191 (v32): additive, before the v31 step so a library that stays on v30 has it too
  lastUnitPositionBackup = ensureFigureUnitPositionColumn(db, projectRoot, versionOnArrival, { backup: options.backup !== false }) // Prompt 335 (v37): additive, with the pre-v37 copy
  lastMwUnitBackup = ensureMwMarksValueUnitColumn(db, projectRoot, versionOnArrival, { backup: options.backup !== false }) // Prompt 333 (v36): additive, with the pre-v36 copy
  lastSharedFromBackup = ensureSharedFromTable(db, projectRoot, versionOnArrival, { backup: options.backup !== false }) // Prompt 274 (v33): additive, with the pre-v33 copy
  ensureImagesDuplicateOfColumn(db) // Prompt 302 (v34): additive
  ensureV35Columns(db) // Prompt 305 (v35): additive
  const stamp = runCropGeometryUpgradeAtOpen(db, projectRoot, versionOnArrival, { backup: options.backup !== false })
  // Q-2 (Prompt 242): written only when it changes - setting the same value is still a write (the file's change counter moves), and a review package's
  // unpacked copy must stay byte for byte as it was
  if ((db.pragma('user_version', { simple: true }) as number) !== stamp) db.pragma(`user_version = ${stamp}`)

  return db
}
