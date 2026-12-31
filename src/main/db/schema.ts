// Exact DDL from spec.md §4 (Data model — exact schema). Do not simplify, rename, or omit
// any field. Table creation order matches the spec verbatim, including the forward reference
// from figure_cells.cell_group_id to cell_groups (valid in SQLite — FK targets aren't checked
// at CREATE TABLE time).

// v22 (rev 224, §10.6.2): panel_shapes.shape_type's CHECK widened to admit 'chart' (recreate-table migration, connection.ts).
// v24 (rev 234, §8.2.5.3, Prompt 117): images.pixel_format / display_min / display_max (float images and their display window).
// v25 (rev 234, §8.2.5.6, Prompt 118): the `acquisitions` table + images.acquisition_id / channel_raw_label / channel_excitation_nm / channel_emission_nm / acq_settings_text.
// v26 (rev 241, §6B.1, Prompt 132): additive display-range foundations - images.display_gamma / nominal_max / saturation_value / instrument_min / instrument_max and the `image_stats` table.
// v27 (rev 241, §6B.9, Prompt 133): images.display_migrated + the one-time data migration of gamma / contrast / brightness (connection.ts + displayMigration.ts).
// v28 (Prompt 141, AN-77): a version step only - no table or column changes. Cached quantification results of 16-bit images and standalone float images are marked stale once (quantReadMigration.ts).
// v29 (Prompt 156, SC-6): a version step that adds ONE index, images(image_set_id) - measured on the 2,000-image synthetic library: global search 56 -> 10 ms (figures + sets + crops) and
// 89 -> 22 ms (images), 4-6x. Purely additive and idempotent (`CREATE INDEX IF NOT EXISTS`); like the other additive steps it makes no backup.
// v30 (Prompt 162, spec 8.3.4.2 RI-1): the `image_replacements` table + its index on image_id. Additive and idempotent, no backup, no backfill.
// v31 (Prompt 177, CG-6): no table change. The crop = figure upgrade runs ONCE at open (connection.ts runCropGeometryUpgradeAtOpen, backup project.sqlite.pre-v31.bak); a
// library whose upgrade is blocked stays on v30, unchanged. From v31 a crop cell shows its crop (cropCellModel.ts).
// v32 (Prompt 191, AB-1): the `crop_antibodies` table (one optional row per crop: antibody, product code, dilution, supplier). Additive and idempotent (`CREATE TABLE IF NOT EXISTS`), created for every
// library at open BEFORE the v31 step, so a library whose v31 upgrade is blocked (stays v30) has it too; no backup (the v29 / v30 rule for an additive step), no backfill, no data change.
// v33 (Prompt 274, spec Rev 326 SH-6): the `shared_from` table (one row per image, image set or figure added from a share: `Shared from <library> on <date>`). Additive and
// idempotent (`CREATE TABLE IF NOT EXISTS`), created at open before the v31 step like v32's table (a library that stays on v30 has it too and stays v30). An existing v31 / v32 library
// is copied once to `project.sqlite.pre-v33.bak` first (never overwritten; not for a review package's cache copy or a fresh library).
// v34 (Prompt 302, spec Rev 337 DU-3): images.duplicate_of_image_id (`Duplicate image` / `Import as a copy`: the image this one was made from; SET NULL when that image is deleted). Additive and
// idempotent (ALTER TABLE ADD COLUMN when missing), no backup (the v29 / v30 rule for an additive step), no backfill.
// v35 (Prompt 305, spec Rev 338): quantification_regions.group_name (RS-1: the replicate group of a Signal entry; NULL / empty = not in the statistics) and
// figure_panels.column_spacings_json (FE-3: JSON array of column_count - 1 gaps, null entries = column_spacing; NULL = every gap uses column_spacing). Additive and idempotent
// (ALTER TABLE ADD COLUMN when missing), no backup, no backfill.
// v36 (Prompt 333, spec Rev 348 LD-6): mw_marks.value_unit (`kDa` | `bp` | `nt`), the unit of `value_kda`'s number (the column keeps its name; DNA is stored in bp, never kb).
// Additive and idempotent (ALTER TABLE ADD COLUMN when missing), every existing mark is kDa. An existing v31 - v35 library is copied once to `project.sqlite.pre-v36.bak` first
// (never overwritten; not for a review package's cache copy or a fresh library), like v33.
// v37 (Prompt 335, spec Rev 354 UN-6): `kb` is an allowed mw_marks.value_unit (it only says how the size is shown: the number stays in bp; the column has no CHECK, so its table
// does not change) and figure_panels.mw_unit_position (FU-2: where a figure's size labels show their unit: `beside` | `above` | `below` | `each` | `none`; NULL = a figure from
// before v37, drawn as before). Additive and idempotent, no backfill. An existing v31 - v36 library is copied once to `project.sqlite.pre-v37.bak` first, like v36.
export const SCHEMA_VERSION = 37

// SH-6: written ONLY inside the `Add shared <name>` mutateMany() (undo removes the rows with the items). The tag `shared` is an ordinary tag beside it: removing the tag keeps
// this record. `shared_at` = the share's own `createdAt`; `added_at` = when it was added here (`You added this on <date>`, SH-7). `sha256` = the raw file's (images only).
export const SHARED_FROM_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS shared_from (
  id             TEXT PRIMARY KEY,
  item_id        TEXT NOT NULL REFERENCES filesystem_items(id) ON DELETE CASCADE,
  item_kind      TEXT NOT NULL CHECK(item_kind IN ('image','imageSet','figure')),
  share_id       TEXT NOT NULL,
  source_library TEXT NOT NULL,
  shared_at      TEXT NOT NULL,
  added_at       TEXT NOT NULL,
  original_id    TEXT NOT NULL,
  sha256         TEXT
);
CREATE INDEX IF NOT EXISTS idx_shared_from_item ON shared_from(item_id);
CREATE INDEX IF NOT EXISTS idx_shared_from_share ON shared_from(share_id);
`

// AB-1: written ONLY through mutate() / mutateMany() (the crop's own undo steps, copy / paste, delete). A crop with no record has no row. `updated_at` orders "the dilution last used with that antibody".
export const CROP_ANTIBODIES_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS crop_antibodies (
  annotation_id TEXT PRIMARY KEY REFERENCES annotations(id) ON DELETE CASCADE,
  antibody      TEXT NOT NULL DEFAULT '',
  product_code  TEXT NOT NULL DEFAULT '',
  dilution      TEXT NOT NULL DEFAULT '',
  supplier      TEXT NOT NULL DEFAULT '',
  updated_at    TEXT NOT NULL
);
`

// RI-1 (rev 261): one row per Replace image, written ONLY inside the replacement's own mutateMany() step (undo removes it, redo restores it). The old bytes
// go once undo can no longer reach them (RI-3); this record stays for good. Dimensions are the entry's ORIENTED sizes (as the Replace dialog shows them).
export const IMAGE_REPLACEMENTS_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS image_replacements (
  id             TEXT PRIMARY KEY,
  image_id       TEXT NOT NULL REFERENCES images(id) ON DELETE CASCADE,
  replaced_at    TEXT NOT NULL,
  old_file_name  TEXT,
  old_sha256     TEXT,
  old_size_bytes INTEGER,
  old_width      INTEGER,
  old_height     INTEGER,
  new_file_name  TEXT,
  new_sha256     TEXT,
  new_size_bytes INTEGER,
  new_width      INTEGER,
  new_height     INTEGER,
  positions      TEXT NOT NULL CHECK(positions IN ('kept','scaled')),
  clamped_count  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_image_replacements_image ON image_replacements(image_id);
`

// §6B.1: the per-image statistics cache. Derived data (never part of undo): rebuilt whenever source_hash differs from the image's current source.
export const IMAGE_STATS_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS image_stats (
  image_id        TEXT PRIMARY KEY REFERENCES images(id) ON DELETE CASCADE,
  source_hash     TEXT NOT NULL,
  algo_version    INTEGER NOT NULL,
  data_min        REAL NOT NULL,
  data_max        REAL NOT NULL,
  hist_lo         REAL NOT NULL,
  hist_hi         REAL NOT NULL,
  hist_bins       BLOB NOT NULL,
  pct_json        TEXT NOT NULL,
  n_pixels        INTEGER NOT NULL,
  n_at_saturation INTEGER,
  n_nonfinite     INTEGER NOT NULL DEFAULT 0   -- Prompt 133: NaN / +-Inf samples (float): excluded from every other column, counted here
);
`

// rev 4 (post-launch request): the old single `protein_target` field is split into two —
// `entry_name` (new) and `protein_name` (the renamed `protein_target`, same column position/
// default). Wherever "protein name" is displayed, an unspecified protein_name falls back to
// entry_name for DISPLAY purposes only (resolveBoundAnnotation in figurePanelRepository.ts) —
// entry_name itself is never auto-populated or overwritten at the data layer. Exported so
// connection.ts's targeted migration (drop/recreate only this table, §12.2-style) can recreate
// it without duplicating the DDL.
export const ANNOTATIONS_SCHEMA_SQL = `
CREATE TABLE annotations (
  id                       TEXT PRIMARY KEY,
  image_id                 TEXT NOT NULL REFERENCES images(id) ON DELETE CASCADE,
  name                     TEXT NOT NULL,
  entry_name               TEXT NOT NULL DEFAULT '',
  protein_name             TEXT NOT NULL DEFAULT '',
  tool                     TEXT NOT NULL CHECK(tool IN ('lineCrop','twoLineRect','rectangle')),
  geometry_json            TEXT NOT NULL,   -- exact shapes in §5.1 — every tool now always
                                              -- produces a true (right-angled) rectangle, §5.1 rev
  replicate_group_id       TEXT,            -- user-assigned free text; NULL = ungrouped
  is_loading_control       INTEGER NOT NULL DEFAULT 0,
  linked_loading_control_id TEXT REFERENCES annotations(id) ON DELETE SET NULL,
  expected_mw_kda          REAL,
  is_locked                INTEGER NOT NULL DEFAULT 0,   -- §8.3.5
  notes                    TEXT NOT NULL DEFAULT '',     -- §8.3.8, free-text remarks
  linked_group_id          TEXT,                          -- rev 158, §8.5: crop-region id
  created_at               TEXT NOT NULL,
  last_edited_at           TEXT NOT NULL,
  is_orphaned              INTEGER NOT NULL DEFAULT 0     -- rev 14, §8.5: unassigned carrier
);
CREATE INDEX idx_ann_image ON annotations(image_id);
CREATE INDEX idx_ann_protein_name ON annotations(protein_name COLLATE NOCASE);
CREATE INDEX idx_annotations_linked_group ON annotations(linked_group_id);
CREATE INDEX idx_annotations_orphaned ON annotations(is_orphaned);
`

export const HISTORY_SCHEMA_SQL = `
CREATE TABLE history (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  command_seq      INTEGER NOT NULL,
  table_name       TEXT NOT NULL,
  entity_id        TEXT NOT NULL,
  before_json      TEXT,
  after_json       TEXT,
  created_at       TEXT NOT NULL
);
CREATE INDEX idx_history_command ON history(command_seq);
`

// rev 6 (§10.6, planned 2026-08-25): panel_shapes — figure_panels' own new child table, sibling
// to figure_rows, for floating shapes positioned freely in panel-space (not tied to any one
// figure_cells row). Exported so connection.ts's migration for existing projects (which predate
// this table entirely) can create it without duplicating the DDL.
// rev 9 (§10.6.1, row 45): shape_type's CHECK widened to admit 'oval'/'line'/'arrow'/'textBox'
// alongside 'rectangle' (textBox included now even though row 45 itself only builds oval/line/
// arrow, so row 46's Text Box doesn't need a second migration), plus a new nullable text_value
// column (NULL for every non-textBox shape, always — populated only once row 46 builds Text Box).
// rev 224 (§10.6.2, schema v22): shape_type's CHECK widened again to admit 'chart' (the Quantify bar chart as a floating figure object).
export const PANEL_SHAPES_SCHEMA_SQL = `
CREATE TABLE panel_shapes (
  id            TEXT PRIMARY KEY,
  panel_id      TEXT NOT NULL REFERENCES figure_panels(id) ON DELETE CASCADE,
  shape_type    TEXT NOT NULL CHECK(shape_type IN ('rectangle','oval','line','arrow','textBox','chart')),
  x             REAL NOT NULL,
  y             REAL NOT NULL,
  width         REAL NOT NULL,
  height        REAL NOT NULL,
  rotation_deg  REAL NOT NULL DEFAULT 0,
  style_json    TEXT NOT NULL DEFAULT '{}',
  created_at    TEXT NOT NULL,
  text_value    TEXT
);
CREATE INDEX idx_panel_shapes_panel ON panel_shapes(panel_id);
`

// rev 15: project-local, user-uploaded icon assets for the Figure Grid's Shapes tab. These are
// deliberately separate from images/filesystem_items: dragging one into a cell routes its copied
// PNG bytes through the existing external-image path, which creates a NEW ordinary images row.
export const SHAPE_ICONS_SCHEMA_SQL = `
CREATE TABLE shape_icons (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  mime_type   TEXT NOT NULL,
  width       INTEGER NOT NULL,
  height      INTEGER NOT NULL,
  data        BLOB NOT NULL,
  created_at  TEXT NOT NULL
);
`

// rev 5 (§10.3.1): row_span, column_span's vertical sibling.
// rev 10 (§10.7.8, row 47): corner_triangle — a per-cell geometric decoration.
// rev 11 (§10.7.9, row 48): corner_triangle RENAMED and WIDENED into cell_shape_type (10-value
// enum — only the 4 triangle variants are actually built by row 48; the other 6 (arrows, gradient
// lines) are included now per explicit instruction so row 49 doesn't need a second migration) plus
// a new cell_shape_color column (hex string, NULL whenever cell_shape_type is NULL — the SAME
// stored colour drives both a solid shape's flat fill and a gradient shape's opacity fade, never
// two separate colours for one shape). Exported so connection.ts's migration (a full recreate —
// SQLite can't ALTER a CHECK constraint or widen an enum in place, same technique panel_shapes'
// own rev-9 shape_type widening already used) can build the CURRENT shape without duplicating the
// DDL, and so the migration and this fresh-install path can never drift apart.
export const FIGURE_CELLS_SCHEMA_SQL = `
CREATE TABLE figure_cells (
  id                  TEXT PRIMARY KEY,
  row_id              TEXT NOT NULL REFERENCES figure_rows(id) ON DELETE CASCADE,
  column_start        INTEGER NOT NULL,
  column_span         INTEGER NOT NULL DEFAULT 1,
  row_span            INTEGER NOT NULL DEFAULT 1,   -- rev 5, §10.3.1 — column_span's vertical
                                          -- sibling. Default 1 on every existing row means every
                                          -- cell that predates this field occupies exactly its own
                                          -- row, identical to prior behavior — additive migration
                                          -- (ALTER TABLE ... ADD COLUMN), no data rewrite needed.
  content_type        TEXT NOT NULL CHECK(content_type IN ('empty','text','crop')),
  text_value          TEXT,             -- plain text, OR JSON string {annotationId, sideRelativeToImage, valueType:"bandAnnotation", version:2}
  crop_annotation_id  TEXT REFERENCES annotations(id) ON DELETE SET NULL,
  crop_frame_json     TEXT,             -- {leftEdgeCenter:{x,y}, rightEdgeCenter:{x,y}}, in the
                                          -- SOURCE image's pixel coordinates — an independent
                                          -- per-cell COPY of framing, cloned from the annotation's
                                          -- geometry at insertion time and thereafter completely
                                          -- decoupled from it (§10.5). Supersedes the old
                                          -- {scaleX,scaleY,offsetXpx,offsetYpx} shape.
  frame_height_px     REAL,             -- locked once, at insertion (or when a taller/shorter
                                          -- row-mate cell is later inserted) — never changed by
                                          -- handle drags (§10.5). Cell width is NOT stored here;
                                          -- it is always derived from column_span × columnWidths,
                                          -- same as before.
  cell_group_id       TEXT REFERENCES cell_groups(id) ON DELETE SET NULL,   -- forward reference —
                                          -- cell_groups is defined below, after this table; valid
                                          -- in SQLite (FK targets aren't checked at CREATE TABLE
                                          -- time), just a deliberate exception to this schema's
                                          -- otherwise consistent "referenced table defined first"
                                          -- ordering, since figure_cells and cell_groups
                                          -- reference each other (cell_groups.primary_cell_id →
                                          -- figure_cells.id, and now this field the other way)
                                          -- §10.3.1 — set on EVERY member of a merge (including
                                          -- the primary), NULL if this cell isn't part of any
                                          -- merge. This is what computeLayout() (§10.1) checks to
                                          -- skip non-primary members during layout — a merge with
                                          -- no such flag would leave "hidden" cells still rendering.
  style_json          TEXT NOT NULL DEFAULT '{}',   -- exact shape in §4.1
  bracket_value       REAL,
  cell_shape_type     TEXT CHECK(cell_shape_type IN (
                        'triangleAscending', 'triangleDescending',
                        'triangleAscendingGradient', 'triangleDescendingGradient',
                        'arrowLeft', 'arrowRight', 'arrowLeftGradient', 'arrowRightGradient',
                        'lineGradientLeftSolid', 'lineGradientRightSolid',
                        'braceOpenDown', 'braceOpenUp', 'braceOpenLeft', 'braceOpenRight',
                        'bracketOpenDown', 'bracketOpenUp', 'bracketOpenLeft', 'bracketOpenRight',
                        'bracketTickOpenDown', 'bracketTickOpenUp', 'bracketTickOpenLeft', 'bracketTickOpenRight'
                      )),                 -- §10.7.9 — NULL (default) = no shape. Renamed/widened
                                          -- from the old corner_triangle (§10.7.8) — a per-cell
                                          -- geometric decoration independent of content_type.
                                          -- Prompt 180 (SH-1, SH-2): + the 12 stroked brace / bracket values; an older table is
                                          -- widened at open by connection.ts ensureLineCellShapeTypes (detected from the table's DDL).
  cell_shape_color    TEXT                -- §10.7.9 — hex string e.g. '#000000'; NULL whenever
                                          -- cell_shape_type is NULL (no shape = no meaningful
                                          -- colour). Drives both a solid shape's flat fill and a
                                          -- gradient shape's opacity fade — one stored colour, never two.
);
CREATE INDEX idx_cell_row ON figure_cells(row_id);
`

export const CELL_GROUPS_SCHEMA_SQL = `
CREATE TABLE cell_groups (
  id                  TEXT PRIMARY KEY,
  panel_id            TEXT NOT NULL REFERENCES figure_panels(id) ON DELETE CASCADE,
  primary_cell_id     TEXT NOT NULL REFERENCES figure_cells(id) ON DELETE CASCADE,
  member_cell_ids_json TEXT NOT NULL     -- JSON array of {cellId, originalColumnStart,
                                           -- originalColumnSpan}, one entry per non-primary
                                           -- member (primary excluded — its pre-merge position
                                           -- is always originalColumnStart == its own current
                                           -- column_start, since merge never moves the primary,
                                           -- only widens its column_span). §10.3.1 — this is what
                                           -- lets Split restore each member to its exact pre-merge
                                           -- position rather than an arbitrary default.
);
`

// rev 166 (§8.9.5, schema v19): quantification_regions is a dedicated entity, never a figure
// crop — a region shares annotations' drawing tools/geometry representation but has no other
// overlap with that table, and is not fanned out across an image set (§8.5) the way an MW mark
// is, since each channel's regions are drawn and measured independently. Exported so
// connection.ts's migration for existing projects (which predate this table entirely) can create
// it without duplicating the DDL.
export const QUANTIFICATION_REGIONS_SCHEMA_SQL = `
CREATE TABLE quantification_regions (
  id                TEXT PRIMARY KEY,
  image_id          TEXT NOT NULL REFERENCES images(id) ON DELETE CASCADE,
  role              TEXT NOT NULL,          -- 'signal' | 'background'
  tool              TEXT NOT NULL,          -- same AnnotationTool values as annotations.tool
  geometry_json     TEXT NOT NULL,          -- same representation as annotations.geometry_json (§5.1)
  entry_number      INTEGER,                -- Signal only; NULL for Background (§8.9.7)
  created_at        TEXT NOT NULL,
  last_edited_at    TEXT NOT NULL,
  -- cached results (§8.9.9); NULL = needs recompute
  raw_integrated_density  REAL,
  pixel_count             INTEGER,
  mean_per_pixel          REAL,
  results_stale           INTEGER NOT NULL DEFAULT 1,
  non_finite_count        INTEGER NOT NULL DEFAULT 0   -- Prompt 133: NaN / +-Inf pixels of a float image inside the region: excluded from the measurement, counted here
  ,group_name             TEXT                         -- Prompt 305, schema v35 (RS-1): replicate group (Signal only); NULL = not in the statistics
);
CREATE INDEX idx_quant_regions_image ON quantification_regions(image_id);
CREATE UNIQUE INDEX idx_quant_regions_one_background
  ON quantification_regions(image_id) WHERE role = 'background';   -- §8.9.4, enforced in SQL
`

// rev 234 (§8.2.5.6, schema v25): one row per SCAN AREA of an instrument acquisition (LI-COR zip, folder of channel TIFFs, ...). Written inside the same
// mutateMany() as the images it describes (so undo removes it with them). Deleting an image never deletes its acquisition (images.acquisition_id is SET
// NULL if the acquisition goes); an acquisition with no remaining images is cleaned at the next library maintenance pass. Exported so connection.ts can
// create it in older projects.
export const ACQUISITIONS_SCHEMA_SQL = `
CREATE TABLE acquisitions (
  id TEXT PRIMARY KEY,
  source_kind TEXT NOT NULL,            -- 'licor-zip' | 'channel-folder'
  source_name TEXT, source_sha256 TEXT,
  instrument_vendor TEXT, instrument_model TEXT, instrument_name TEXT,
  software_version TEXT, firmware_version TEXT,
  acquired_at TEXT,                     -- ISO-8601 with offset
  scan_user TEXT, scan_comment TEXT, scan_area_name TEXT,
  area_x_mm REAL, area_y_mm REAL, area_w_mm REAL, area_h_mm REAL,
  raw_metadata_text TEXT,               -- the _acq.txt verbatim
  imported_at TEXT NOT NULL
);
`

// rev 228 (§10A.4, schema v23): the Gallery's small tables. Library data, deliberately NOT part of undo / redo history (a star, a view or an album is
// not figure content), so they are written with plain statements, never mutate(). Star / recent rows cascade-delete with their figure; albums hold
// a saved query (search + chips + facets + sort + group) as JSON and reference no figure. Exported so connection.ts can create them in older projects.
export const GALLERY_SCHEMA_SQL = `
CREATE TABLE gallery_stars (
  figure_id  TEXT PRIMARY KEY REFERENCES figure_panels(id) ON DELETE CASCADE,
  starred_at TEXT NOT NULL
);
CREATE TABLE gallery_recent (
  figure_id      TEXT PRIMARY KEY REFERENCES figure_panels(id) ON DELETE CASCADE,
  last_viewed_at TEXT NOT NULL,
  view_count     INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX idx_gallery_recent_viewed ON gallery_recent(last_viewed_at);
CREATE TABLE gallery_albums (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  query_json  TEXT NOT NULL,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL
);
`

export const SCHEMA_SQL = `
CREATE TABLE filesystem_items (
  id            TEXT PRIMARY KEY,
  parent_id     TEXT REFERENCES filesystem_items(id) ON DELETE SET NULL,
  type          TEXT NOT NULL CHECK(type IN ('folder','image','imageSet','figurePanel','figurePanelTemplate')),
  name          TEXT NOT NULL,
  is_archived   INTEGER NOT NULL DEFAULT 0,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL,
  last_edited_at TEXT NOT NULL
);
CREATE INDEX idx_fs_parent ON filesystem_items(parent_id);

${ACQUISITIONS_SCHEMA_SQL}
CREATE TABLE images (
  id                TEXT PRIMARY KEY REFERENCES filesystem_items(id) ON DELETE CASCADE,
  mime_type         TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  pixel_width       INTEGER NOT NULL,
  pixel_height      INTEGER NOT NULL,
  file_size_bytes   INTEGER NOT NULL,     -- §8.2 — cheap first-pass duplicate-detection filter
  content_hash      TEXT NOT NULL,        -- §8.2 — SHA-256 hex of the original file's bytes,
                                            -- authoritative duplicate-detection key
  gamma             REAL NOT NULL DEFAULT 1.0,
  contrast          REAL NOT NULL DEFAULT 1.0,
  brightness        REAL NOT NULL DEFAULT 1.0,
  inverted          INTEGER NOT NULL DEFAULT 0,
  resolution_x      REAL,
  resolution_y      REAL,
  resolution_units  TEXT,              -- 'px_per_unit' | 'unit_per_px'; unit string e.g. 'um'
  resolution_unit_name TEXT,           -- e.g. 'µm', 'mm'
  image_set_id      TEXT REFERENCES filesystem_items(id) ON DELETE SET NULL,
  is_starred        INTEGER NOT NULL DEFAULT 0,  -- vestigial since rev 158; never read/written
  channel_color     TEXT,              -- '#rrggbb' or NULL
  channel_slot      TEXT,              -- 'C1'..'Cn' (rev 234: sets hold up to 8 channels) or NULL; no CHECK constraint
  channel_tint_off  INTEGER NOT NULL DEFAULT 1,   -- rev 8, §8.7, default changed to 1 2026-08-26
                                          -- (feedback: a channel should start as "Original", no
                                          -- tint, without a separate button): 0 = tinted (multiply
                                          -- by channel_color before blending); 1 (default) = tint
                                          -- off (contributes its own adjusted grey directly,
                                          -- blended by equal-weighted average with other
                                          -- untinted channels instead)
  rotation_deg      REAL NOT NULL DEFAULT 0,
  uploaded_at       TEXT NOT NULL,
  last_edited_at    TEXT NOT NULL,    -- §6.5 — every UPDATE to this row (adjustments, star,
                                        -- resolution, channel assignment, rotation) must set
                                        -- this; it's the invalidation signal the crop-render
                                        -- cache depends on. Previously missing entirely — this
                                        -- table was the only mutable one in the schema without
                                        -- a last-edited timestamp.
  channel_title     TEXT,              -- rev 14, §8.7: nullable channel-label suffix
  quant_inverted    INTEGER NOT NULL DEFAULT 0,  -- rev 166, §8.9.3: per-channel quantification
                                          -- absorbance/invert toggle. NOT images.inverted (§6,
                                          -- display-only) — this affects measured values, that
                                          -- affects only the on-screen LUT.
  orientation       INTEGER NOT NULL DEFAULT 0,  -- rev 173/174, §8.7.1, schema v20: mirror * 4 +
                                          -- quarterTurns (mirror horizontally, then rotate
                                          -- clockwise). pixel_width/pixel_height are the ORIENTED
                                          -- dimensions. Distinct from the vestigial rotation_deg.
  quant_is_control  INTEGER NOT NULL DEFAULT 0   -- rev 194, §8.9.12, schema v21: this channel is its
                                          -- image set's loading control (at most one per set, see
                                          -- the partial unique index below). Only meaningful while
                                          -- image_set_id IS NOT NULL; cleared by every path that
                                          -- removes an image from a set.
  ,pixel_format     TEXT                 -- rev 234, §8.2.5.3, schema v24: 'uchar' | 'ushort' | 'float' (TIFF header; NULL = not a TIFF / unknown).
                                          -- 'float' = the original holds float samples that are real measurement units (NOT 0-1).
  ,display_min      REAL                 -- rev 234, schema v24: the display window ("black point") of a FLOAT image; NULL = the default window
  ,display_max      REAL                 -- ("white point"): the 0.1-99.9 percentile range of the decoded data. Always NULL for non-float images.
  ,acquisition_id   TEXT REFERENCES acquisitions(id) ON DELETE SET NULL   -- rev 234, §8.2.5.6, schema v25: the instrument acquisition (scan area) this image came from
  ,channel_raw_label TEXT                -- "685Ex-720Em"
  ,channel_excitation_nm INTEGER
  ,channel_emission_nm INTEGER
  ,acq_settings_text TEXT                -- verbatim per-channel settings line(s)
  ,display_gamma    REAL NOT NULL DEFAULT 1.0   -- rev 241, §6B.1, schema v26 (not read by any render path until Prompt 133)
  ,nominal_max      REAL                 -- top of the detector range (255 / 65535 by pixel_format; NULL for float)
  ,saturation_value REAL                 -- set only when a file / instrument states it; NULL = unknown
  ,instrument_min   REAL                 -- the instrument's own display window, when it gave one
  ,instrument_max   REAL
  ,display_migrated INTEGER NOT NULL DEFAULT 1   -- rev 241, schema v27: 1 = display numbers final, 0 = phase-2 migration pending, 2 = changed by the migration (one-time notice)
  ,duplicate_of_image_id TEXT REFERENCES images(id) ON DELETE SET NULL   -- Prompt 302, schema v34 (DU-3): the image this copy was made from (Copy of "<name>"); NULL = not a copy
);
CREATE UNIQUE INDEX idx_images_one_quant_control ON images(image_set_id) WHERE quant_is_control = 1 AND image_set_id IS NOT NULL;
CREATE INDEX idx_images_size ON images(file_size_bytes);   -- §8.2 Stage-1 cheap duplicate filter
CREATE INDEX idx_images_set ON images(image_set_id);   -- v29: the global search / set listings join images by set
CREATE INDEX idx_images_hash ON images(content_hash);      -- §8.2 Stage-2 authoritative duplicate check

${SHAPE_ICONS_SCHEMA_SQL}

${QUANTIFICATION_REGIONS_SCHEMA_SQL}

${ANNOTATIONS_SCHEMA_SQL}

CREATE TABLE tags (
  id    TEXT PRIMARY KEY,
  name  TEXT NOT NULL UNIQUE COLLATE NOCASE    -- §8.3.8 — case-insensitively unique, first-typed
                                                 -- casing is what's stored and displayed
);

CREATE TABLE annotation_tags (
  annotation_id TEXT NOT NULL REFERENCES annotations(id) ON DELETE CASCADE,
  tag_id        TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (annotation_id, tag_id)
);
CREATE INDEX idx_annotation_tags_tag ON annotation_tags(tag_id);

CREATE TABLE filesystem_folder_tags (
  folder_id TEXT REFERENCES filesystem_items(id) ON DELETE CASCADE,
  tag_id    TEXT REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (folder_id, tag_id)
);

CREATE TABLE filesystem_image_tags (
  image_id TEXT REFERENCES images(id) ON DELETE CASCADE,
  tag_id   TEXT REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (image_id, tag_id)
);

CREATE TABLE mw_marks (
  id               TEXT PRIMARY KEY,
  image_id         TEXT NOT NULL REFERENCES images(id) ON DELETE CASCADE,
  position_x       REAL NOT NULL,
  position_y       REAL NOT NULL,
  value_kda        REAL,
  value_unit       TEXT NOT NULL DEFAULT 'kDa',
  label_offset_x   REAL NOT NULL DEFAULT 0,
  label_offset_y   REAL NOT NULL DEFAULT 0,
  auto_attach      INTEGER NOT NULL DEFAULT 1,
  linked_group_id  TEXT                            -- rev 7, §8.5: same convention as
                                                       -- annotations.linked_group_id, independent
                                                       -- namespace
);
CREATE INDEX idx_mw_image ON mw_marks(image_id);
CREATE INDEX idx_mw_marks_linked_group ON mw_marks(linked_group_id);

CREATE TABLE mw_mark_crops (
  mw_mark_id    TEXT NOT NULL REFERENCES mw_marks(id) ON DELETE CASCADE,
  annotation_id TEXT NOT NULL REFERENCES annotations(id) ON DELETE CASCADE,
  PRIMARY KEY (mw_mark_id, annotation_id)
);
CREATE INDEX idx_mw_mark_crops_annotation ON mw_mark_crops(annotation_id);

CREATE TABLE annotation_hidden_channels (
  annotation_id TEXT NOT NULL REFERENCES annotations(id) ON DELETE CASCADE,
  image_id      TEXT NOT NULL REFERENCES images(id) ON DELETE CASCADE,
  PRIMARY KEY (annotation_id, image_id)
);

CREATE TABLE figure_panels (
  id                  TEXT PRIMARY KEY REFERENCES filesystem_items(id) ON DELETE CASCADE,
  is_template         INTEGER NOT NULL DEFAULT 0,
  column_count        INTEGER NOT NULL DEFAULT 14,
  column_widths_json  TEXT NOT NULL,      -- JSON array, length == column_count, default all 40 —
                                            -- see §10.7.1 for the reasoning behind this default
  row_spacing         REAL NOT NULL DEFAULT 0,
  column_spacing      REAL NOT NULL DEFAULT 0,
  mw_pointer_width    REAL NOT NULL DEFAULT 10,
  mw_label_spacing    REAL NOT NULL DEFAULT 0,
  mw_label_font_size  REAL NOT NULL DEFAULT 9,
  show_gridlines      INTEGER NOT NULL DEFAULT 0,
  export_preference   TEXT NOT NULL DEFAULT 'SVG',
  notes               TEXT NOT NULL DEFAULT '',  -- §10.0.1 — free-text remarks, set at creation
                                                    -- or edited later, same purpose as
                                                    -- annotations.notes (§8.3.8) but for a panel
  locked_at           TEXT,
  lock_snapshot_json  TEXT
  ,column_spacings_json TEXT            -- Prompt 305, schema v35 (FE-3): JSON array of column_count - 1 gaps (null = column_spacing); NULL = all gaps use column_spacing
  ,mw_unit_position TEXT                -- Prompt 335, schema v37 (FU-2): beside | above | below | each | none; NULL = drawn as before v37
);

CREATE TABLE figure_panel_tags (
  panel_id TEXT NOT NULL REFERENCES figure_panels(id) ON DELETE CASCADE,
  tag_id   TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (panel_id, tag_id)
);
CREATE INDEX idx_figure_panel_tags_tag ON figure_panel_tags(tag_id);
-- Deliberately reuses the SAME tags table already defined for annotations (§8.3.8) rather than
-- a second, parallel tag vocabulary — tags are a cross-entity concept (a crop and a figure panel
-- can meaningfully share a tag like "revision-3" or "for-Nature-submission"), and autocomplete
-- should surface every tag in the project regardless of what it was first created on.

CREATE TABLE figure_rows (
  id               TEXT PRIMARY KEY,
  panel_id         TEXT NOT NULL REFERENCES figure_panels(id) ON DELETE CASCADE,
  row_order        INTEGER NOT NULL,
  spacing_override REAL,
  height_override  REAL     -- §10.7.1 — manual minimum row height, px; NULL = purely
                              -- content-derived (§10.1's default). When set, acts as an
                              -- additional floor in computeLayout's max(), never a ceiling —
                              -- it can only make a row taller than its content strictly
                              -- requires, never clip/shrink content below what it needs.
);
CREATE INDEX idx_row_panel ON figure_rows(panel_id, row_order);

${FIGURE_CELLS_SCHEMA_SQL}

${CELL_GROUPS_SCHEMA_SQL}

${PANEL_SHAPES_SCHEMA_SQL}

${GALLERY_SCHEMA_SQL}

${IMAGE_STATS_SCHEMA_SQL}
${HISTORY_SCHEMA_SQL}
`
