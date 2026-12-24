// Prompt 177 (spec rev 277 CG-1..CG-8) - a figure crop cell IS its crop, and the v31 upgrade at library open. Synthetic libraries in a temp folder; runs under
// Electron (better-sqlite3):
//   npx tsc -p tsconfig.scripts.json --outDir out-scripts-177 && npx electron out-scripts-177/scripts/verify-crop-is-figure.js
// Checks: CG-2 a cell's alignment / height drag edits the crop (siblings follow), one undo step, undo restores; CG-5 a shared crop forks to `<name> (2)` with its
// tags / MW bindings / label cell, one undo step removes the fork; CG-3 an image-side edit moves every cell using the crop; CG-4 a column-width change keeps the
// area and scales the height, two crops of different aspects in one row = the taller; CG-6 v30 -> v31 at open: backup, counts in the notice, history cleared,
// figures identical right after; a blocked upgrade and a failing upgrade both leave v30 untouched; a package cache copy gets no backup; a v30 (blocked) library
// keeps the old independent frames; lock takes the shown frame; Verify / chart lanes read the shown cell.
import { app } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type Database from 'better-sqlite3'
import { openOrCreateProjectDatabase, projectDbPath } from '../src/main/db/connection'
import { getPanelWithContents, lockFigurePanel, updateColumnWidth, updateCropFrame, updateCropHeight } from '../src/main/db/figurePanelRepository'
import { updateAnnotation } from '../src/main/db/annotationRepository'
import { undo } from '../src/main/db/mutate'
import { applyImageOrientation } from '../src/main/db/imageOrientationRepository'
import { readShownCropCell } from '../src/main/db/cropCellModel'
import { PRE_V31_BACKUP_SUFFIX } from '../src/main/db/cropGeometryUpgrade'
import { UPGRADE_NOTICE_FILENAME } from '../src/main/library/upgradeNotice'
import { computeLayout } from '../src/shared/figureLayout'
import { cropCellHeightPx, deriveInitialFrame, derivePerpExtent, type CropFrame } from '../src/shared/figureCellFrame'
import { cropGeometryBlockedText, cropGeometryToastText } from '../src/shared/cropGeometryNotice'
import type { AnnotationGeometry, AnnotationTool } from '../src/shared/annotationTypes'
import type { FigureCellRow, FigureLockSnapshotMap } from '../src/shared/figurePanelTypes'
import type { UpgradeNotice } from '../src/shared/libraryTypes'

let checks = 0
function assert(condition: unknown, message: string): asserts condition {
  checks++
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const close = (a: number, b: number, eps = 1e-6): boolean => Math.abs(a - b) <= eps
const sameFrame = (a: CropFrame, b: CropFrame): boolean =>
  close(a.leftEdgeCenter.x, b.leftEdgeCenter.x) && close(a.leftEdgeCenter.y, b.leftEdgeCenter.y) && close(a.rightEdgeCenter.x, b.rightEdgeCenter.x) && close(a.rightEdgeCenter.y, b.rightEdgeCenter.y)
const F = (lx: number, ly: number, rx: number, ry: number): CropFrame => ({ leftEdgeCenter: { x: lx, y: ly }, rightEdgeCenter: { x: rx, y: ry } })
const hex = (s: string): string => crypto.createHash('sha256').update(s).digest('hex')
const TMP = path.join(os.tmpdir(), 'bs-177')

class Lib {
  db: Database.Database
  constructor(public root: string) {
    fs.rmSync(root, { recursive: true, force: true })
    this.db = openOrCreateProjectDatabase(root)
  }
  item(id: string, type: string, createdAt = '2026-01-01T00:00:00.000Z'): void {
    this.db.prepare('INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES (?, NULL, ?, ?, 0, 0, ?, ?)').run(id, type, id, createdAt, createdAt)
  }
  image(id: string, w: number, h: number): void {
    this.item(id, 'image')
    this.db
      .prepare('INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, uploaded_at, last_edited_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)')
      .run(id, 'image/png', `${id}.png`, w, h, hex(id), '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')
  }
  crop(id: string, imageId: string, tool: AnnotationTool, geometry: AnnotationGeometry, linkedGroupId: string | null = null): void {
    this.db
      .prepare('INSERT INTO annotations (id, image_id, name, tool, geometry_json, linked_group_id, created_at, last_edited_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, imageId, id, tool, JSON.stringify(geometry), linkedGroupId, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')
  }
  panel(id: string, widths: number[], createdAt = '2026-01-01T00:00:00.000Z'): void {
    this.item(id, 'figurePanel', createdAt)
    this.db.prepare('INSERT INTO figure_panels (id, column_count, column_widths_json) VALUES (?, ?, ?)').run(id, widths.length, JSON.stringify(widths))
  }
  row(id: string, panelId: string, order: number): void {
    this.db.prepare('INSERT INTO figure_rows (id, panel_id, row_order) VALUES (?, ?, ?)').run(id, panelId, order)
  }
  cropCell(id: string, rowId: string, column: number, annotationId: string, frame: CropFrame, heightPx: number): void {
    this.db
      .prepare("INSERT INTO figure_cells (id, row_id, column_start, content_type, crop_annotation_id, crop_frame_json, frame_height_px) VALUES (?, ?, ?, 'crop', ?, ?, ?)")
      .run(id, rowId, column, annotationId, JSON.stringify(frame), heightPx)
  }
  labelCell(id: string, rowId: string, column: number, annotationId: string): void {
    const text = JSON.stringify({ annotationId, sideRelativeToImage: 'right', valueType: 'bandAnnotation', version: 2 })
    this.db.prepare("INSERT INTO figure_cells (id, row_id, column_start, content_type, text_value) VALUES (?, ?, ?, 'text', ?)").run(id, rowId, column, text)
  }
  area(annotationId: string): { frame: CropFrame; thickness: number } {
    const a = this.db.prepare('SELECT tool, geometry_json FROM annotations WHERE id = ?').get(annotationId) as { tool: AnnotationTool; geometry_json: string }
    const g = JSON.parse(a.geometry_json) as AnnotationGeometry
    return { frame: deriveInitialFrame(a.tool, g), thickness: derivePerpExtent(a.tool, g) }
  }
  stored(cellId: string): FigureCellRow {
    return this.db.prepare('SELECT * FROM figure_cells WHERE id = ?').get(cellId) as FigureCellRow
  }
  shown(panelId: string, cellId: string): FigureCellRow {
    return getPanelWithContents(this.db, panelId)!.cells.find((c) => c.id === cellId)!
  }
  commands(): number {
    return (this.db.prepare('SELECT COUNT(DISTINCT command_seq) AS n FROM history').get() as { n: number }).n
  }
  // the tables written by the newest undo step (an undo leaves its rows for redo until the next write prunes them, so step counts after an undo use this)
  lastCommandTables(): string[] {
    return (this.db.prepare('SELECT DISTINCT table_name AS t FROM history WHERE command_seq = (SELECT MAX(command_seq) FROM history) ORDER BY t').all() as Array<{ t: string }>).map((r) => r.t)
  }
  version(): number {
    return this.db.pragma('user_version', { simple: true }) as number
  }
  reopen(options: { backup?: boolean } = {}): void {
    this.db.close()
    this.db = openOrCreateProjectDatabase(this.root, options)
  }
  close(): void {
    this.db.close()
  }
}

// A crop on a 1000 x 500 image: rectangle 200 long, 40 thick; a 100-wide cell shows it 20 px tall.
const RECT_A = { x: 100, y: 100, width: 200, height: 40, rotationDeg: 0 }
const FRAME_A = F(100, 120, 300, 120)

function cg2AlignmentDragEditsTheCrop(): void {
  const lib = new Lib(path.join(TMP, 'cg2'))
  lib.image('img', 1000, 500)
  lib.image('img2', 2000, 1000) // a linked channel twice the size
  lib.crop('A', 'img', 'rectangle', RECT_A, 'G')
  lib.crop('A2', 'img2', 'rectangle', { x: 200, y: 200, width: 400, height: 80, rotationDeg: 0 }, 'G')
  lib.panel('P', [100])
  lib.row('r', 'P', 0)
  lib.cropCell('c', 'r', 0, 'A', FRAME_A, 20)
  assert(lib.version() === 34, 'a new library opens at v33 (the crop-geometry step still ran at v31)')
  const shown = lib.shown('P', 'c')
  assert(sameFrame(JSON.parse(shown.crop_frame_json!) as CropFrame, FRAME_A) && shown.frame_height_px === 20, 'CG-1: at rest the cell shows its crop (stored numbers kept verbatim)')
  assert(close(shown.crop_aspect!, 40 / 200), 'the read carries the crop aspect')

  const before = lib.commands()
  const zoomed = F(150, 120, 250, 120) // zoom in: half the length
  updateCropFrame(lib.db, 'c', JSON.stringify(zoomed))
  assert(lib.commands() === before + 1, 'CG-2: one alignment drag = ONE undo step')
  const a = lib.area('A')
  assert(sameFrame(a.frame, zoomed), 'CG-2: the crop on the image is the dragged window')
  assert(close(a.thickness, 20), 'zoom keeps the cell height: thickness = 20 x 100 / 100 (half the old 40)')
  const sib = lib.area('A2')
  assert(sameFrame(sib.frame, F(300, 240, 500, 240)) && close(sib.thickness, 40), 'the linked channel sibling follows, scaled x2 (as an image-side edit propagates)')
  assert(lib.db.prepare('SELECT COUNT(*) AS n FROM annotations').get() !== undefined && (lib.db.prepare('SELECT COUNT(*) AS n FROM annotations').get() as { n: number }).n === 2, 'an unshared crop is not forked')
  const after = lib.shown('P', 'c')
  assert(sameFrame(JSON.parse(after.crop_frame_json!) as CropFrame, zoomed) && close(after.frame_height_px!, 20), 'the cell shows the new crop at the same height')

  undo(lib.db)
  assert(sameFrame(lib.area('A').frame, FRAME_A) && close(lib.area('A').thickness, 40), 'one undo restores the crop')
  assert(sameFrame(lib.area('A2').frame, F(200, 240, 600, 240)), 'and its sibling')

  // a height drag: the crop's thickness and the row's manual height in one step
  lib.db.prepare('UPDATE figure_rows SET height_override = 30 WHERE id = ?').run('r')
  updateCropHeight(lib.db, 'c', JSON.stringify(F(100, 125, 300, 125)), 30, 40)
  assert(['annotations', 'figure_cells', 'figure_rows'].every((t) => lib.lastCommandTables().includes(t)), `CG-2: one height drag = ONE undo step holding the crop, the cell and the row (${lib.lastCommandTables().join(', ')})`)
  const h = lib.area('A')
  assert(sameFrame(h.frame, F(100, 125, 300, 125)) && close(h.thickness, 60), 'the height drag sets the crop thickness (30 px x 200 / 100 = 60) and moves its centre')
  assert((lib.db.prepare('SELECT height_override AS o FROM figure_rows WHERE id = ?').get('r') as { o: number }).o === 40, 'the row override moved in the same step')
  undo(lib.db)
  assert(close(lib.area('A').thickness, 40) && (lib.db.prepare('SELECT height_override AS o FROM figure_rows WHERE id = ?').get('r') as { o: number }).o === 30, 'undo restores both')
  lib.close()
}

function cg5SharedCropForks(): void {
  const lib = new Lib(path.join(TMP, 'cg5'))
  lib.image('img', 1000, 500)
  lib.crop('A', 'img', 'rectangle', RECT_A)
  lib.crop('A (2)', 'img', 'rectangle', { x: 0, y: 0, width: 10, height: 10, rotationDeg: 0 }) // the name `(2)` is taken: the fork is `(3)`
  lib.db.prepare("INSERT INTO tags (id, name) VALUES ('t', 'western')").run()
  lib.db.prepare("INSERT INTO annotation_tags (annotation_id, tag_id) VALUES ('A', 't')").run()
  lib.db.prepare("INSERT INTO mw_marks (id, image_id, position_x, position_y, value_kda) VALUES ('m', 'img', 50, 120, 70)").run()
  lib.db.prepare("INSERT INTO mw_mark_crops (mw_mark_id, annotation_id) VALUES ('m', 'A')").run()
  lib.panel('P', [100, 40])
  lib.row('r', 'P', 0)
  lib.cropCell('c1', 'r', 0, 'A', FRAME_A, 20)
  lib.labelCell('l1', 'r', 1, 'A')
  lib.panel('Q', [100])
  lib.row('q', 'Q', 0)
  lib.cropCell('c2', 'q', 0, 'A', FRAME_A, 20)

  const before = lib.commands()
  updateCropFrame(lib.db, 'c1', JSON.stringify(F(120, 120, 280, 120)))
  assert(lib.commands() === before + 1, 'CG-5: fork + re-point + edit = ONE undo step')
  const fork = lib.db.prepare("SELECT * FROM annotations WHERE name = 'A (3)'").get() as { id: string } | undefined
  assert(fork, 'CG-5: the dragged cell gets `<name> (N)`, the next free number')
  assert(lib.stored('c1').crop_annotation_id === fork.id, 'the dragged cell points at the fork')
  assert(lib.stored('c2').crop_annotation_id === 'A' && sameFrame(lib.area('A').frame, FRAME_A) && close(lib.area('A').thickness, 40), 'the other cell keeps the original crop, unchanged')
  assert(sameFrame(lib.area(fork.id).frame, F(120, 120, 280, 120)), 'the fork is the dragged window')
  assert((lib.db.prepare('SELECT COUNT(*) AS n FROM annotation_tags WHERE annotation_id = ?').get(fork.id) as { n: number }).n === 1, 'the fork carries the tags')
  assert((lib.db.prepare('SELECT COUNT(*) AS n FROM mw_mark_crops WHERE annotation_id = ?').get(fork.id) as { n: number }).n === 1, 'the fork carries the MW binding')
  assert((JSON.parse(lib.stored('l1').text_value!) as { annotationId: string }).annotationId === fork.id, 'the MW label cell beside the dragged cell follows it to the fork')

  undo(lib.db)
  assert(lib.db.prepare('SELECT 1 FROM annotations WHERE id = ?').get(fork.id) === undefined, 'one undo removes the fork too')
  assert(lib.stored('c1').crop_annotation_id === 'A' && (JSON.parse(lib.stored('l1').text_value!) as { annotationId: string }).annotationId === 'A', 'and re-points the cell and its label back')
  lib.close()
}

function cg3ImageEditMovesTheCells(): void {
  const lib = new Lib(path.join(TMP, 'cg3'))
  lib.image('img', 1000, 500)
  lib.crop('A', 'img', 'rectangle', RECT_A)
  lib.panel('P', [100])
  lib.row('r', 'P', 0)
  lib.cropCell('c1', 'r', 0, 'A', FRAME_A, 20)
  lib.panel('Q', [50])
  lib.row('q', 'Q', 0)
  lib.cropCell('c2', 'q', 0, 'A', FRAME_A, 10)
  const before = lib.commands()
  updateAnnotation(lib.db, 'A', { geometry: { x: 400, y: 200, width: 100, height: 40, rotationDeg: 0 } })
  assert(lib.commands() === before + 1, 'an image-side move is one undo step (unchanged)')
  const s1 = lib.shown('P', 'c1')
  const s2 = lib.shown('Q', 'c2')
  assert(sameFrame(JSON.parse(s1.crop_frame_json!) as CropFrame, F(400, 220, 500, 220)) && close(s1.frame_height_px!, 40), 'CG-3: figure P follows the moved crop (100 wide cell, 100 x 40 crop -> 40 px)')
  assert(sameFrame(JSON.parse(s2.crop_frame_json!) as CropFrame, F(400, 220, 500, 220)) && close(s2.frame_height_px!, 20), 'CG-3: figure Q follows too (50 wide -> 20 px)')
  assert(sameFrame(JSON.parse(readShownCropCell(lib.db, 'c1')!.crop_frame_json!) as CropFrame, F(400, 220, 500, 220)), 'CG-7: Verify / chart lanes read the shown cell')

  // lock after the image edit: the snapshot takes what the figure shows
  const lockBefore = lib.commands()
  lockFigurePanel(lib.db, 'P')
  assert(lib.commands() === lockBefore + 1, 'lock stays one undo step')
  const snap = (JSON.parse((lib.db.prepare('SELECT lock_snapshot_json AS j FROM figure_panels WHERE id = ?').get('P') as { j: string }).j) as FigureLockSnapshotMap).c1
  assert(sameFrame(JSON.parse(snap.crop_frame_json) as CropFrame, F(400, 220, 500, 220)), 'the lock snapshot records the shown frame')
  assert(close(lib.stored('c1').frame_height_px!, 40), 'and the stored copy is brought up to what is shown')
  // an edit made behind a lock - possible before Prompt 178, refused since (LK-1 / LK-2); the fixture lifts locked_at around it and keeps the snapshot
  const lockedAtP = (lib.db.prepare("SELECT locked_at FROM figure_panels WHERE id = 'P'").get() as { locked_at: string }).locked_at
  lib.db.prepare("UPDATE figure_panels SET locked_at = NULL WHERE id = 'P'").run()
  updateAnnotation(lib.db, 'A', { geometry: RECT_A })
  lib.db.prepare("UPDATE figure_panels SET locked_at = ? WHERE id = 'P'").run(lockedAtP)
  const lockedShown = lib.shown('P', 'c1')
  assert(lockedShown.crop_aspect === undefined && close(lockedShown.frame_height_px!, 40), 'a locked figure keeps its stored copy (lock behaviour unchanged, Prompt 178)')
  lib.close()
}

function cg4ColumnWidthKeepsTheArea(): void {
  const lib = new Lib(path.join(TMP, 'cg4'))
  lib.image('img', 1000, 500)
  lib.crop('A', 'img', 'rectangle', RECT_A) // aspect 0.2
  lib.crop('B', 'img', 'lineCrop', { leftPoint: { x: 100, y: 300 }, rightPoint: { x: 200, y: 300 }, halfWidth: 25 }) // 100 long, 50 thick: aspect 0.5
  lib.panel('P', [100, 100])
  lib.row('r', 'P', 0)
  lib.cropCell('a', 'r', 0, 'A', FRAME_A, 20)
  lib.cropCell('b', 'r', 1, 'B', F(100, 300, 200, 300), 50)
  const layoutOf = (): number => {
    const c = getPanelWithContents(lib.db, 'P')!
    return computeLayout(c.panel, c.rows, new Map(c.rows.map((r) => [r.id, c.cells.filter((x) => x.row_id === r.id)])), new Map()).rowHeights[0]
  }
  assert(layoutOf() === 50, 'CG-4: two crops of different aspects in one row - the row takes the taller (50)')
  const before = lib.commands()
  updateColumnWidth(lib.db, 'P', 0, 150)
  assert(lib.commands() === before + 1, 'a column-width change is one undo step')
  const a = lib.shown('P', 'a')
  assert(sameFrame(JSON.parse(a.crop_frame_json!) as CropFrame, FRAME_A), 'CG-4: the area shown is unchanged after widening the column')
  assert(close(a.frame_height_px!, 30), 'CG-4: the picture scales - 150 x 0.2 = 30 px')
  assert(sameFrame(lib.area('A').frame, FRAME_A) && close(lib.area('A').thickness, 40), 'the crop itself is untouched')
  updateColumnWidth(lib.db, 'P', 0, 400)
  assert(layoutOf() === 80, 'the row height follows the aspect: now the first crop is taller (400 x 0.2 = 80)')
  assert(close(cropCellHeightPx({ frame_height_px: 20, crop_aspect: 0.2 }, 120)!, 24) && cropCellHeightPx({ frame_height_px: 20, crop_aspect: 0.2 }, 100) === 20, 'cropCellHeightPx: width x aspect, the stored height at rest')
  assert(cropCellHeightPx({ frame_height_px: 20 }, 300) === 20, 'no aspect (a locked figure, a v30 library) = the stored height')
  lib.close()
}

function cg6UpgradeAtOpen(): void {
  const lib = new Lib(path.join(TMP, 'cg6'))
  lib.image('img', 1000, 500)
  lib.crop('A', 'img', 'rectangle', RECT_A)
  lib.panel('P', [100], '2026-01-01T00:00:00.000Z')
  lib.row('r', 'P', 0)
  lib.cropCell('c1', 'r', 0, 'A', F(110, 120, 290, 120), 20) // differs from the crop: redrawn
  lib.panel('Q', [100], '2026-02-01T00:00:00.000Z')
  lib.row('q', 'Q', 0)
  lib.cropCell('c2', 'q', 0, 'A', F(130, 120, 270, 120), 25) // differs again: forked
  lib.db.prepare("INSERT INTO history (command_seq, table_name, entity_id, before_json, after_json, created_at) VALUES (1, 'figure_cells', 'c1', NULL, NULL, 'x')").run()
  lib.db.pragma('user_version = 30')
  const showsV30 = (panelId: string, cellId: string): string => {
    const c = getPanelWithContents(lib.db, panelId)!.cells.find((x) => x.id === cellId)!
    return JSON.stringify([c.crop_frame_json, c.frame_height_px])
  }
  const beforeP = showsV30('P', 'c1')
  const beforeQ = showsV30('Q', 'c2')
  updateCropFrame(lib.db, 'c1', JSON.stringify(F(110, 120, 290, 120))) // v30: the old model writes the cell only
  assert(lib.area('A').frame.leftEdgeCenter.x === 100, 'v30 (upgrade not run): a handle drag writes the cell only, as before')
  lib.db.prepare("INSERT INTO history (command_seq, table_name, entity_id, before_json, after_json, created_at) VALUES (9, 'figure_cells', 'c1', NULL, NULL, 'x')").run()

  lib.reopen()
  assert(lib.version() === 34, 'CG-6: v30 -> v31 at open (then v32, v33)')
  const backup = `${projectDbPath(lib.root)}${PRE_V31_BACKUP_SUFFIX}`
  assert(fs.existsSync(backup), 'CG-6: project.sqlite.pre-v31.bak was written')
  assert((lib.db.prepare('SELECT COUNT(*) AS n FROM history').get() as { n: number }).n === 0, 'the undo history was cleared behind the backup')
  const notice = JSON.parse(fs.readFileSync(path.join(lib.root, UPGRADE_NOTICE_FILENAME), 'utf8')) as UpgradeNotice
  assert(notice.kind === 'crop-geometry' && notice.cropGeometry, 'one notice for the toast')
  const counts = notice.cropGeometry
  assert(counts.cropsRedrawn === 1 && counts.forksMade === 1 && counts.cellsRepointed === 1 && counts.backupFile === path.basename(backup) && counts.historyCleared >= 2, `the counts (${JSON.stringify(counts)})`)
  const text = cropGeometryToastText(counts)
  assert(text.includes('1 crop redrawn') && text.includes('1 new crop') && text.includes(path.basename(backup)), `the toast text names the counts and the backup: ${text}`)
  assert(showsV30('P', 'c1') === beforeP && showsV30('Q', 'c2') === beforeQ, 'CG-6 / CG-8: right after the upgrade every figure shows exactly the same frame and height (bit for bit)')
  const p = getPanelWithContents(lib.db, 'P')!.cells[0]
  assert(p.crop_aspect !== undefined && p.crop_aspect !== null, 'and they are now read from the crop')

  lib.reopen()
  assert(lib.version() === 34 && !fs.existsSync(path.join(lib.root, UPGRADE_NOTICE_FILENAME)) === false, 'opening again keeps v31 (the earlier notice file is still waiting for the renderer)')
  fs.rmSync(path.join(lib.root, UPGRADE_NOTICE_FILENAME))
  lib.reopen()
  assert(!fs.existsSync(path.join(lib.root, UPGRADE_NOTICE_FILENAME)), 'the upgrade runs once: no new notice at the next open')
  lib.close()
}

function cg6BlockedAndFailedLeaveV30(): void {
  // blocked: a cell showing area past the image edge
  const lib = new Lib(path.join(TMP, 'blocked'))
  lib.image('img', 1000, 500)
  lib.crop('A', 'img', 'rectangle', RECT_A)
  lib.panel('P', [100])
  lib.row('r', 'P', 0)
  lib.cropCell('c', 'r', 0, 'A', F(-50, 120, 150, 120), 20)
  lib.db.pragma('user_version = 30')
  const snapshot = (): string => JSON.stringify([lib.db.prepare('SELECT * FROM annotations').all(), lib.db.prepare('SELECT * FROM figure_cells').all()])
  const before = snapshot()
  lib.reopen()
  assert(lib.version() === 30, 'CG-6 blocked: the library stays on v30')
  assert(snapshot() === before, 'and nothing changed')
  assert(!fs.existsSync(`${projectDbPath(lib.root)}${PRE_V31_BACKUP_SUFFIX}`), 'no backup is made when nothing is going to change')
  const notice = JSON.parse(fs.readFileSync(path.join(lib.root, UPGRADE_NOTICE_FILENAME), 'utf8')) as UpgradeNotice
  assert(notice.cropGeometryBlocked?.byKind.pastImageEdge === 1, 'the notice names the blocker')
  assert(cropGeometryBlockedText(notice.cropGeometryBlocked).includes('crop past the image edge 1'), 'the toast says why, in words')
  const shown = getPanelWithContents(lib.db, 'P')!.cells[0]
  assert(shown.crop_aspect === undefined && JSON.parse(shown.crop_frame_json!).leftEdgeCenter.x === -50, 'a v30 library keeps the old independent frames')
  lib.close()

  // failed: the transaction throws half-way; v30 and the history stay
  const bad = new Lib(path.join(TMP, 'failed'))
  bad.image('img', 1000, 500)
  bad.crop('A', 'img', 'rectangle', RECT_A)
  bad.panel('P', [100])
  bad.row('r', 'P', 0)
  bad.cropCell('c', 'r', 0, 'A', F(110, 120, 290, 120), 20)
  bad.db.prepare("INSERT INTO history (command_seq, table_name, entity_id, before_json, after_json, created_at) VALUES (1, 'figure_cells', 'c', NULL, NULL, 'x')").run()
  bad.db.exec("CREATE TRIGGER boom BEFORE UPDATE OF geometry_json ON annotations BEGIN SELECT RAISE(ABORT, 'boom'); END")
  bad.db.pragma('user_version = 30')
  const beforeBad = JSON.stringify([bad.db.prepare('SELECT * FROM annotations').all(), bad.db.prepare('SELECT * FROM figure_cells').all()])
  bad.reopen()
  assert(bad.version() === 30, 'CG-6 failure: the library stays on v30')
  assert(JSON.stringify([bad.db.prepare('SELECT * FROM annotations').all(), bad.db.prepare('SELECT * FROM figure_cells').all()]) === beforeBad, 'and nothing in it changed')
  assert((bad.db.prepare('SELECT COUNT(*) AS n FROM history').get() as { n: number }).n === 1, 'the undo history is kept (the clear rolled back with the rest)')
  const badNotice = JSON.parse(fs.readFileSync(path.join(bad.root, UPGRADE_NOTICE_FILENAME), 'utf8')) as UpgradeNotice
  assert(badNotice.cropGeometryBlocked?.reason.includes('boom'), 'the notice says the upgrade stopped')
  bad.db.exec('DROP TRIGGER boom')
  bad.reopen()
  assert(bad.version() === 34, 'once the cause is gone, the next open upgrades')
  bad.close()

  // a review package cache copy: upgraded without a backup (RP-7)
  const cache = new Lib(path.join(TMP, 'cache'))
  cache.image('img', 1000, 500)
  cache.crop('A', 'img', 'rectangle', RECT_A)
  cache.panel('P', [100])
  cache.row('r', 'P', 0)
  cache.cropCell('c', 'r', 0, 'A', F(110, 120, 290, 120), 20)
  cache.db.pragma('user_version = 30')
  cache.reopen({ backup: false })
  assert(cache.version() === 34 && !fs.existsSync(`${projectDbPath(cache.root)}${PRE_V31_BACKUP_SUFFIX}`), 'RP-7: a package cache copy is upgraded with no backup')
  cache.close()
}

// Rotate / flip at v31 transform the crops AND the cells' stored copies separately (imageOrientationRepository): the figure, read from the crop, must equal the
// stored copy afterwards - the same area, the same reading direction (left edge stays left).
function orientationKeepsCellAndCropTogether(): void {
  const lib = new Lib(path.join(TMP, 'orient'))
  lib.image('img', 1000, 500)
  const tilted = { x: 300, y: 200, width: 200, height: 40, rotationDeg: 30 }
  lib.crop('A', 'img', 'rectangle', tilted)
  lib.crop('B', 'img', 'lineCrop', { leftPoint: { x: 100, y: 400 }, rightPoint: { x: 260, y: 380 }, halfWidth: 15 })
  lib.panel('P', [100, 100])
  lib.row('r', 'P', 0)
  const area = lib.area('A')
  lib.cropCell('a', 'r', 0, 'A', area.frame, (100 * area.thickness) / 200)
  const areaB = lib.area('B')
  lib.cropCell('b', 'r', 1, 'B', areaB.frame, (100 * areaB.thickness) / Math.hypot(160, 20))
  for (const request of ['rotateCW', 'flipH', 'rotateCCW', 'flipV'] as const) {
    assert(applyImageOrientation(lib.db, ['img'], request), `${request} applied`)
    for (const id of ['a', 'b']) {
      const stored = lib.stored(id)
      const shown = lib.shown('P', id)
      assert(sameFrame(JSON.parse(shown.crop_frame_json!) as CropFrame, JSON.parse(stored.crop_frame_json!) as CropFrame), `${request}: cell ${id} shows the frame orientation wrote (reading direction kept)`)
      assert(close(shown.frame_height_px!, stored.frame_height_px!), `${request}: cell ${id} keeps its height`)
    }
  }
  lib.close()
}

app.whenReady().then(() => {
  try {
    cg2AlignmentDragEditsTheCrop()
    cg5SharedCropForks()
    cg3ImageEditMovesTheCells()
    cg4ColumnWidthKeepsTheArea()
    cg6UpgradeAtOpen()
    cg6BlockedAndFailedLeaveV30()
    orientationKeepsCellAndCropTogether()
    fs.rmSync(TMP, { recursive: true, force: true })
    console.log(`verify-crop-is-figure: ${checks} checks passed`)
    app.exit(0)
  } catch (error) {
    console.error(error instanceof Error ? error.stack ?? error.message : error)
    app.exit(1)
  }
})
