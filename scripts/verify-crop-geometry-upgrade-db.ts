// Prompt 176 (CG-6 + RN-9 fix 3) - the crop = figure geometry library upgrade, on synthetic libraries in a temp folder. Runs under Electron (better-sqlite3).
//   npx tsc -p tsconfig.scripts.json --outDir out-scripts-176 && npx electron out-scripts-176/scripts/verify-crop-geometry-upgrade-db.js
// Checks: plan counts; first-inserted (oldest figure, then reading order) keeps the original; identical areas share one crop (compared as areas, not frame text);
// next free fork name; a fork carries tags / hidden channels / every MW binding / region siblings; MW-ladder label cells follow their crop cell; locked cells count by
// their snapshot frame, also one locked before a rotate; the legacy-original rename (companions kept); apply then re-run = nothing to do; every figure's render inputs
// identical before and after (a fingerprint of everything the cell renderer reads - not a raster; the raster path is renderer code); no undo step written; the
// backup; and the blockers (flip after lock, an unanchored MW ladder, area past the image edge) refuse and change nothing.
import { app } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type Database from 'better-sqlite3'
import { openOrCreateProjectDatabase, projectDbPath } from '../src/main/db/connection'
import { lockFigurePanel } from '../src/main/db/figurePanelRepository'
import { applyImageOrientation } from '../src/main/db/imageOrientationRepository'
import { applyCropGeometryUpgrade, describeCropGeometryUpgradePlan, frameIntoOrientation, planCropGeometryUpgrade, planHasWork, PRE_V31_BACKUP_SUFFIX, SAME_AREA_EPS } from '../src/main/db/cropGeometryUpgrade'
import { resolveOriginalPathSync, hash12 } from '../src/main/storage/originalFiles'
import { computeLayout, cellPixelRect, findGoverningCropCell, isLayoutVisible } from '../src/shared/figureLayout'
import { deriveInitialFrame, derivePerpExtent, frameLength, type CropFrame } from '../src/shared/figureCellFrame'
import { tryParseBoundAnnotationJson } from '../src/shared/boundAnnotationCell'
import type { AnnotationGeometry, AnnotationTool } from '../src/shared/annotationTypes'
import type { CellGroupRow, FigureCellRow, FigureLockSnapshotMap, FigurePanelRow, FigureRowRow } from '../src/shared/figurePanelTypes'

let checks = 0
function assert(condition: unknown, message: string): asserts condition {
  checks++
  if (!condition) throw new Error(`FAIL: ${message}`)
}

const TMP = path.join(os.tmpdir(), 'bs-176')
const hex = (s: string): string => crypto.createHash('sha256').update(s).digest('hex')

class Lib {
  db: Database.Database
  constructor(public root: string) {
    fs.rmSync(root, { recursive: true, force: true })
    this.db = openOrCreateProjectDatabase(root)
    // Prompt 177: these synthetic libraries model the state BEFORE the upgrade (cells with their own frames), so they are v30 libraries - at v31 a cell would
    // be read from its crop and a lock would snapshot the crop (cropCellModel.ts). The upgrade itself is planned and applied directly, as before.
    this.db.pragma('user_version = 30')
  }
  item(id: string, type: string, createdAt = '2026-01-01T00:00:00.000Z'): void {
    this.db.prepare('INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES (?, NULL, ?, ?, 0, 0, ?, ?)').run(id, type, id, createdAt, createdAt)
  }
  image(id: string, w: number, h: number, setId: string | null = null): void {
    this.item(id, 'image')
    this.db
      .prepare('INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, uploaded_at, last_edited_at, image_set_id) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)')
      .run(id, 'image/png', `${id}.png`, w, h, hex(id), '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', setId)
  }
  crop(id: string, imageId: string, tool: AnnotationTool, geometry: AnnotationGeometry, linkedGroupId: string | null = null, name = id): void {
    this.db
      .prepare('INSERT INTO annotations (id, image_id, name, tool, geometry_json, linked_group_id, created_at, last_edited_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, imageId, name, tool, JSON.stringify(geometry), linkedGroupId, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')
  }
  panel(id: string, createdAt: string, widths: number[]): void {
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
  labelCell(id: string, rowId: string, column: number, annotationId: string, side: 'left' | 'right'): void {
    const text = JSON.stringify({ annotationId, sideRelativeToImage: side, valueType: 'bandAnnotation', version: 2 })
    this.db.prepare("INSERT INTO figure_cells (id, row_id, column_start, content_type, text_value) VALUES (?, ?, ?, 'text', ?)").run(id, rowId, column, text)
  }
  annotation(id: string): { name: string; tool: AnnotationTool; geometry_json: string; linked_group_id: string | null; image_id: string } {
    return this.db.prepare('SELECT * FROM annotations WHERE id = ?').get(id) as never
  }
  cell(id: string): FigureCellRow {
    return this.db.prepare('SELECT * FROM figure_cells WHERE id = ?').get(id) as FigureCellRow
  }
  close(): void {
    this.db.close()
  }
}

const F = (lx: number, ly: number, rx: number, ry: number): CropFrame => ({ leftEdgeCenter: { x: lx, y: ly }, rightEdgeCenter: { x: rx, y: ry } })

// Everything the figure renderer reads for each drawn cell (FigureGridCanvas / figureExport / figureCellRender): the frame shown (the snapshot's when locked), its
// height, the cell width, the image and its display / orientation, and for an MW ladder the governing crop cell's frame (or the crop's own geometry) and its marks.
function fingerprint(db: Database.Database): string {
  const out: unknown[] = []
  const panels = db.prepare('SELECT * FROM figure_panels ORDER BY id').all() as FigurePanelRow[]
  for (const panel of panels) {
    const rows = db.prepare('SELECT * FROM figure_rows WHERE panel_id = ? ORDER BY row_order').all(panel.id) as FigureRowRow[]
    const cellsByRow = new Map(rows.map((r) => [r.id, db.prepare('SELECT * FROM figure_cells WHERE row_id = ? ORDER BY column_start').all(r.id) as FigureCellRow[]]))
    const groups = new Map((db.prepare('SELECT * FROM cell_groups WHERE panel_id = ?').all(panel.id) as CellGroupRow[]).map((g) => [g.id, g]))
    const layout = computeLayout(panel, rows, cellsByRow, groups)
    const snaps: FigureLockSnapshotMap = panel.locked_at && panel.lock_snapshot_json ? JSON.parse(panel.lock_snapshot_json) : {}
    rows.forEach((row, rowIndex) => {
      const cells = cellsByRow.get(row.id) ?? []
      for (const cell of cells) {
        if (!isLayoutVisible(cell, groups)) continue
        const width = cellPixelRect(cell, layout, rowIndex).width
        if (cell.content_type === 'crop' && cell.crop_annotation_id) {
          const image = db.prepare('SELECT i.id, i.orientation, i.display_min, i.display_max, i.display_gamma, i.inverted, i.content_hash FROM annotations a JOIN images i ON i.id = a.image_id WHERE a.id = ?').get(cell.crop_annotation_id)
          const snap = panel.locked_at ? snaps[cell.id] : undefined
          out.push({ cell: cell.id, frame: snap?.crop_frame_json ?? cell.crop_frame_json, h: cell.frame_height_px, width, image, snap: snap ?? null })
        } else if (cell.content_type === 'text') {
          const ref = tryParseBoundAnnotationJson(cell.text_value)
          if (!ref) {
            out.push({ cell: cell.id, text: cell.text_value })
            continue
          }
          const ann = db.prepare('SELECT entry_name, protein_name, geometry_json, image_id FROM annotations WHERE id = ?').get(ref.annotationId) as { geometry_json: string; image_id: string; entry_name: string; protein_name: string }
          const marks = db.prepare('SELECT m.id, m.position_x, m.position_y, m.value_kda FROM mw_mark_crops mc JOIN mw_marks m ON m.id = mc.mw_mark_id WHERE mc.annotation_id = ? ORDER BY m.id').all(ref.annotationId)
          if (ref.sideRelativeToImage === 'right') {
            const governing = findGoverningCropCell(cell, cells, ref.annotationId, ref.labelSide ?? ref.markSide ?? 'right')
            const frame = governing ? { frame: governing.crop_frame_json, h: governing.frame_height_px, w: cellPixelRect(governing, layout, rowIndex).width } : { geometry: ann.geometry_json }
            out.push({ cell: cell.id, side: 'right', names: [ann.entry_name, ann.protein_name], image: ann.image_id, frame, marks })
          } else out.push({ cell: cell.id, side: 'left', names: [ann.entry_name, ann.protein_name] })
        }
      }
    })
  }
  return JSON.stringify(out)
}

// CG-1 after the upgrade: every drawn crop cell shows exactly its crop's area.
function everyCellIsItsCrop(lib: Lib): void {
  const plan = planCropGeometryUpgrade(lib.db, null)
  assert(plan.counts.cellsDifferingFromCrop === 0, `after apply no cell differs from its crop (got ${plan.counts.cellsDifferingFromCrop})`)
}

function areaOf(lib: Lib, annotationId: string): { frame: CropFrame; thickness: number } {
  const a = lib.annotation(annotationId)
  const g = JSON.parse(a.geometry_json) as AnnotationGeometry
  return { frame: deriveInitialFrame(a.tool, g), thickness: derivePerpExtent(a.tool, g) }
}
function close(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-6
}
function sameFrame(a: CropFrame, b: CropFrame): boolean {
  return close(a.leftEdgeCenter.x, b.leftEdgeCenter.x) && close(a.leftEdgeCenter.y, b.leftEdgeCenter.y) && close(a.rightEdgeCenter.x, b.rightEdgeCenter.x) && close(a.rightEdgeCenter.y, b.rightEdgeCenter.y)
}

function mainLibrary(): void {
  const lib = new Lib(path.join(TMP, 'main'))
  const db = lib.db
  lib.image('img1', 400, 200)
  lib.item('set1', 'imageSet')
  lib.image('chA', 400, 200, 'set1')
  lib.image('chB', 400, 200, 'set1')
  lib.image('img3', 300, 100)
  // c1: a rectangle used by four figures with four different areas; `c1 (2)` is already taken on img1
  lib.crop('c1', 'img1', 'rectangle', { x: 50, y: 90, width: 100, height: 20, rotationDeg: 0 })
  lib.crop('c1-two', 'img1', 'rectangle', { x: 0, y: 0, width: 10, height: 10, rotationDeg: 0 }, null, 'c1 (2)')
  lib.crop('unused', 'img1', 'lineCrop', { leftPoint: { x: 5, y: 150 }, rightPoint: { x: 300, y: 160 }, halfWidth: 7 })
  db.prepare("INSERT INTO tags (id, name) VALUES ('t1', 'actin')").run()
  db.prepare("INSERT INTO annotation_tags (annotation_id, tag_id) VALUES ('c1', 't1')").run()
  db.prepare("INSERT INTO annotation_hidden_channels (annotation_id, image_id) VALUES ('c1', 'img1')").run()
  db.prepare("INSERT INTO mw_marks (id, image_id, position_x, position_y, value_kda, auto_attach) VALUES ('mExplicit', 'img1', 60, 100, 55, 0)").run()
  db.prepare("INSERT INTO mw_mark_crops (mw_mark_id, annotation_id) VALUES ('mExplicit', 'c1')").run()

  const init = F(50, 100, 150, 100) // c1's own area at width 100 / height 20
  lib.panel('P0', '2025-12-01T00:00:00.000Z', [100]) // the OLDEST figure: its cell is inserted first
  lib.row('P0r0', 'P0', 0)
  lib.cropCell('P0a', 'P0r0', 0, 'c1', F(40, 105, 160, 105), 20) // thickness 20*120/100 = 24
  lib.panel('P1', '2026-01-01T00:00:00.000Z', [100, 40])
  lib.row('P1r0', 'P1', 0)
  lib.row('P1r1', 'P1', 1)
  lib.cropCell('P1a', 'P1r0', 0, 'c1', init, 20) // = c1 exactly
  lib.cropCell('P1b', 'P1r1', 0, 'c1', F(60, 100, 140, 100), 20) // zoomed: thickness 16
  lib.labelCell('P1bL', 'P1r1', 1, 'c1', 'right') // its MW ladder, right of P1b
  lib.panel('P2', '2026-01-02T00:00:00.000Z', [100, 50, 50])
  lib.row('P2r0', 'P2', 0)
  lib.cropCell('P2a', 'P2r0', 0, 'c1', F(60, 100, 140, 100), 20) // same area as P1b
  lib.cropCell('P2b', 'P2r0', 1, 'c1', F(60, 100, 140, 100), 20) // SAME frame text, width 50: thickness 32 -> a different area
  lib.cropCell('P2c', 'P2r0', 2, 'c1', F(60, 100, 140, 100), 10) // same frame text, width 50, height 10: thickness 16 -> P1b's area
  // a region: chA / chB siblings, one figure, two areas
  lib.crop('rA', 'chA', 'rectangle', { x: 10, y: 10, width: 100, height: 20, rotationDeg: 0 }, 'g1')
  lib.crop('rB', 'chB', 'rectangle', { x: 10, y: 10, width: 100, height: 20, rotationDeg: 0 }, 'g1')
  lib.panel('P3', '2026-01-03T00:00:00.000Z', [100])
  for (const r of [0, 1, 2]) lib.row(`P3r${r}`, 'P3', r)
  lib.cropCell('P3a', 'P3r0', 0, 'rA', F(20, 20, 100, 20), 20)
  lib.cropCell('P3b', 'P3r1', 0, 'rB', F(20, 20, 100, 20), 20) // identical area on the sibling: shares
  lib.cropCell('P3c', 'P3r2', 0, 'rB', F(10, 20, 110, 20), 40) // another area: a fork of the region
  // locked before a rotate
  lib.crop('c4', 'img3', 'lineCrop', { leftPoint: { x: 20, y: 50 }, rightPoint: { x: 120, y: 50 }, halfWidth: 10 })
  lib.panel('P4', '2026-01-04T00:00:00.000Z', [100])
  lib.row('P4r0', 'P4', 0)
  lib.cropCell('P4a', 'P4r0', 0, 'c4', F(30, 50, 110, 50), 20) // thickness 16
  assert(lockFigurePanel(db, 'P4').ok, 'lock P4')
  // an edit made behind a lock - possible before Prompt 178, refused since (LK-1 / LK-2); the fixture lifts locked_at around it and keeps the snapshot
  const lockedAtP4 = (db.prepare("SELECT locked_at FROM figure_panels WHERE id = 'P4'").get() as { locked_at: string }).locked_at
  db.prepare("UPDATE figure_panels SET locked_at = NULL WHERE id = 'P4'").run()
  assert(applyImageOrientation(db, ['img3'], 'rotateCW'), 'rotate img3 after the lock')
  db.prepare("UPDATE figure_panels SET locked_at = ? WHERE id = 'P4'").run(lockedAtP4)
  const snapshot = (JSON.parse((db.prepare("SELECT lock_snapshot_json FROM figure_panels WHERE id = 'P4'").get() as { lock_snapshot_json: string }).lock_snapshot_json) as FigureLockSnapshotMap).P4a
  assert(snapshot.orientation === 0 && JSON.parse(snapshot.crop_frame_json).leftEdgeCenter.x === 30, 'the snapshot keeps the old orientation frame')
  const liveP4 = JSON.parse(lib.cell('P4a').crop_frame_json!) as CropFrame
  const moved = frameIntoOrientation(JSON.parse(snapshot.crop_frame_json), 0, 1, 100, 300)!
  assert(sameFrame(moved, liveP4), 'the snapshot frame moved into the current orientation equals the live frame the rotate wrote')

  // legacy originals
  const originals = path.join(lib.root, 'assets', 'originals')
  fs.mkdirSync(originals, { recursive: true })
  fs.writeFileSync(path.join(originals, 'img1.png'), 'img1')
  fs.mkdirSync(path.join(lib.root, 'assets', 'renditions', 'img1'), { recursive: true })
  fs.writeFileSync(path.join(lib.root, 'assets', 'renditions', 'img1', 'preview.jpg'), 'p')
  fs.writeFileSync(path.join(originals, `chA.r${hash12(hex('chA'))}.png`), 'chA') // already versioned
  fs.writeFileSync(path.join(originals, 'chB.scn'), 'chB') // a container channel: kept
  fs.writeFileSync(path.join(originals, 'chB.chan'), '1')
  fs.writeFileSync(path.join(originals, 'img3.img'), 'img3') // a Typhoon pair: kept
  fs.writeFileSync(path.join(originals, 'img3.inf'), 'inf')

  // --- dry run
  const historyBefore = (db.prepare('SELECT COUNT(*) AS n FROM history').get() as { n: number }).n
  const before = fingerprint(db)
  const dbBytes = fs.readFileSync(projectDbPath(lib.root))
  const plan = planCropGeometryUpgrade(db, lib.root)
  console.log(describeCropGeometryUpgradePlan(plan))
  assert(plan.blockers.length === 0, `no blockers (${JSON.stringify(plan.blockers)})`)
  const c = plan.counts
  assert(c.cropCells === 10, `10 crop cells (got ${c.cropCells})`)
  assert(c.cellsDifferingFromCrop === 9, `9 cells differ from their crop (all but P1a; got ${c.cellsDifferingFromCrop})`)
  assert(c.lockedCells === 1 && c.lockedCellsFromSnapshot === 1 && c.lockedCellsRotatedSnapshot === 1, 'one locked cell, from its snapshot, rotated')
  assert(c.regionsTouched === 3, `3 regions touched (c1, g1, c4; got ${c.regionsTouched})`)
  assert(c.cropsRedrawn === 4, `4 crops redrawn (c1, rA, rB, c4; got ${c.cropsRedrawn})`)
  assert(c.siblingsFollowing === 0, 'no sibling without cells')
  assert(c.forksMade === 5, `5 forks (c1 x3, region x2; got ${c.forksMade})`)
  assert(c.cropCellsRepointed === 6, `6 crop cells re-pointed (P1a, P1b, P2a, P2c, P2b, P3c; got ${c.cropCellsRepointed})`)
  assert(c.labelCellsRepointed === 1, 'the MW ladder of P1b follows it')
  assert(c.legacyRenames === 1 && c.legacySkippedWithCompanions === 2, `legacy: 1 rename, 2 kept (got ${c.legacyRenames}, ${c.legacySkippedWithCompanions})`)
  assert(plan.forks.filter((f) => f.sourceAnnotationId === 'c1').map((f) => f.name).join('|') === 'c1 (3)|c1 (4)|c1 (5)', `next free fork names (got ${plan.forks.map((f) => f.name).join('|')})`)
  assert(!plan.redraws.some((r) => r.annotationId === 'unused' || r.annotationId === 'c1-two'), 'crops in no figure are untouched')
  assert(fs.readFileSync(projectDbPath(lib.root)).equals(dbBytes) && fingerprint(db) === before, 'the dry run changes nothing')
  assert(fs.existsSync(path.join(originals, 'img1.png')), 'the dry run moves no file')

  // --- apply
  const result = applyCropGeometryUpgrade(db, lib.root)
  assert(result.ok, `apply ok (${result.ok ? '' : result.reason})`)
  assert(result.backupFile === `project.sqlite${PRE_V31_BACKUP_SUFFIX}` && fs.existsSync(projectDbPath(lib.root) + PRE_V31_BACKUP_SUFFIX), 'the backup was written')
  assert(result.fileMoveErrors.length === 0, 'no file move error')
  assert((db.prepare('SELECT COUNT(*) AS n FROM history').get() as { n: number }).n === historyBefore, 'no undo step written')
  assert(fingerprint(db) === before, 'every figure renders from the same inputs (frames, heights, widths, images, display, snapshots, ladders, names, marks)')

  // first inserted keeps the original: c1 is P0a's area now
  assert(lib.cell('P0a').crop_annotation_id === 'c1', 'P0a (oldest figure) keeps c1')
  assert(sameFrame(areaOf(lib, 'c1').frame, F(40, 105, 160, 105)) && close(areaOf(lib, 'c1').thickness, 24), 'c1 redrawn to P0a')
  const forkOf = (cellId: string): string => lib.cell(cellId).crop_annotation_id!
  assert(forkOf('P1a') !== 'c1' && lib.annotation(forkOf('P1a')).name === 'c1 (3)', 'P1a -> c1 (3)')
  assert(forkOf('P1b') === forkOf('P2a') && forkOf('P2a') === forkOf('P2c') && lib.annotation(forkOf('P1b')).name === 'c1 (4)', 'identical areas share one fork (P1b, P2a, P2c)')
  assert(lib.annotation(forkOf('P2b')).name === 'c1 (5)', 'same frame text, other area: own fork')
  const ladder = tryParseBoundAnnotationJson(lib.cell('P1bL').text_value)!
  assert(ladder.annotationId === forkOf('P1b'), 'the MW ladder points at P1b\'s crop')
  const fork = forkOf('P1b')
  assert((db.prepare('SELECT tag_id FROM annotation_tags WHERE annotation_id = ?').all(fork) as Array<{ tag_id: string }>).map((t) => t.tag_id).join() === 't1', 'the fork carries the tags')
  assert(db.prepare('SELECT 1 FROM annotation_hidden_channels WHERE annotation_id = ?').get(fork) !== undefined, 'the fork carries the hidden channel')
  assert(db.prepare("SELECT 1 FROM mw_mark_crops WHERE annotation_id = ? AND mw_mark_id = 'mExplicit'").get(fork) !== undefined, 'the fork carries an explicit MW binding')
  // the region
  assert(lib.cell('P3a').crop_annotation_id === 'rA' && lib.cell('P3b').crop_annotation_id === 'rB', 'the region keeps its first area')
  assert(lib.annotation('rA').linked_group_id === 'g1' && sameFrame(areaOf(lib, 'rA').frame, F(20, 20, 100, 20)) && sameFrame(areaOf(lib, 'rB').frame, F(20, 20, 100, 20)), 'both siblings redrawn')
  const regionFork = lib.annotation(forkOf('P3c'))
  assert(regionFork.image_id === 'chB' && regionFork.name === 'rB (2)' && regionFork.linked_group_id !== null && regionFork.linked_group_id !== 'g1', 'P3c -> the chB member of a forked region')
  const siblings = db.prepare('SELECT image_id, name FROM annotations WHERE linked_group_id = ? ORDER BY image_id').all(regionFork.linked_group_id) as Array<{ image_id: string; name: string }>
  assert(siblings.map((s) => `${s.image_id}:${s.name}`).join() === 'chA:rA (2),chB:rB (2)', 'the fork has its chA sibling too')
  assert(close(areaOf(lib, forkOf('P3c')).thickness, 40), 'the fork has P3c\'s area')
  // the locked cell: c4 = the snapshot frame moved into the current orientation
  assert(sameFrame(areaOf(lib, 'c4').frame, moved) && close(areaOf(lib, 'c4').thickness, 16), 'c4 = the locked cell\'s snapshot area, in the current orientation')
  assert(lib.annotation('unused').geometry_json === JSON.stringify({ leftPoint: { x: 5, y: 150 }, rightPoint: { x: 300, y: 160 }, halfWidth: 7 }), 'unused crop untouched')
  everyCellIsItsCrop(lib)
  // legacy
  const renamed = path.join(originals, `img1.r${hash12(hex('img1'))}.png`)
  assert(fs.existsSync(renamed) && !fs.existsSync(path.join(originals, 'img1.png')), 'img1.png renamed to its versioned name')
  assert(fs.existsSync(path.join(lib.root, 'assets', 'renditions', 'img1', `r${hash12(hex('img1'))}`, 'preview.jpg')), 'its renditions moved beside it')
  assert(resolveOriginalPathSync(lib.root, 'img1', hex('img1')) === renamed, 'the resolver finds the renamed original')
  assert(fs.existsSync(path.join(originals, 'chB.scn')) && fs.existsSync(path.join(originals, 'img3.img')) && fs.existsSync(path.join(originals, 'img3.inf')), 'companion originals kept')
  assert(resolveOriginalPathSync(lib.root, 'chB', hex('chB'))?.endsWith('chB.scn') && resolveOriginalPathSync(lib.root, 'img3', hex('img3'))?.endsWith('img3.img'), 'companion originals still resolve')

  // --- re-run = nothing to do
  const again = planCropGeometryUpgrade(db, lib.root)
  assert(!planHasWork(again) && again.blockers.length === 0, `re-run plans nothing (${describeCropGeometryUpgradePlan(again)})`)
  const backupStat = fs.statSync(projectDbPath(lib.root) + PRE_V31_BACKUP_SUFFIX).mtimeMs
  const rerun = applyCropGeometryUpgrade(db, lib.root)
  assert(rerun.ok && rerun.backupFile === null, 're-run applies nothing and takes no backup')
  assert(fs.statSync(projectDbPath(lib.root) + PRE_V31_BACKUP_SUFFIX).mtimeMs === backupStat, 'the backup is never overwritten')

  // --- a half-done file move resumes: put a legacy file back with its rendition already moved
  fs.writeFileSync(path.join(originals, 'img4.png'), 'img4')
  lib.image('img4', 10, 10)
  fs.mkdirSync(path.join(lib.root, 'assets', 'renditions', 'img4', `r${hash12(hex('img4'))}`), { recursive: true })
  fs.writeFileSync(path.join(lib.root, 'assets', 'renditions', 'img4', `r${hash12(hex('img4'))}`, 'preview.jpg'), 'moved earlier')
  const resumed = applyCropGeometryUpgrade(db, lib.root)
  assert(resumed.ok && resumed.fileMoveErrors.length === 0 && fs.existsSync(path.join(originals, `img4.r${hash12(hex('img4'))}.png`)), 'an interrupted rename resumes')
  lib.close()
}

function blockerLibrary(kind: 'flip' | 'ladder' | 'edge'): void {
  const lib = new Lib(path.join(TMP, `blocker-${kind}`))
  const db = lib.db
  lib.image('img', 400, 200)
  lib.crop('c', 'img', 'rectangle', { x: 50, y: 90, width: 100, height: 20, rotationDeg: 0 })
  lib.panel('P', '2026-01-01T00:00:00.000Z', [100, 40])
  lib.row('r0', 'P', 0)
  if (kind === 'edge') lib.cropCell('a', 'r0', 0, 'c', F(-20, 100, 180, 100), 20) // zoomed out past x = 0
  else lib.cropCell('a', 'r0', 0, 'c', F(60, 100, 140, 100), 20)
  if (kind === 'ladder') {
    lib.row('r1', 'P', 1)
    lib.labelCell('lonely', 'r1', 1, 'c', 'right') // no crop cell beside it: resolves against c itself
  }
  if (kind === 'flip') {
    assert(lockFigurePanel(db, 'P').ok, 'lock')
    // an orientation made behind a lock - possible before Prompt 178, refused since (LK-2); the fixture lifts locked_at around it and keeps the snapshot
    const lockedAtP = (db.prepare("SELECT locked_at FROM figure_panels WHERE id = 'P'").get() as { locked_at: string }).locked_at
    db.prepare("UPDATE figure_panels SET locked_at = NULL WHERE id = 'P'").run()
    assert(applyImageOrientation(db, ['img'], 'flipH'), 'flip after the lock')
    db.prepare("UPDATE figure_panels SET locked_at = ? WHERE id = 'P'").run(lockedAtP)
  }
  const before = fs.readFileSync(projectDbPath(lib.root))
  const fp = fingerprint(db)
  const want = kind === 'flip' ? 'mirroredSinceLock' : kind === 'ladder' ? 'unanchoredLabel' : 'pastImageEdge'
  const plan = planCropGeometryUpgrade(db, lib.root)
  assert(plan.blockers.length === 1 && plan.blockers[0].kind === want, `${kind}: one ${want} blocker (got ${JSON.stringify(plan.blockers)})`)
  const result = applyCropGeometryUpgrade(db, lib.root)
  assert(!result.ok, `${kind}: apply refuses`)
  assert(fs.readFileSync(projectDbPath(lib.root)).equals(before) && fingerprint(db) === fp, `${kind}: nothing changed`)
  assert(!fs.existsSync(projectDbPath(lib.root) + PRE_V31_BACKUP_SUFFIX), `${kind}: no backup taken`)
  if (kind === 'edge') {
    const allowed = planCropGeometryUpgrade(db, lib.root, { allowPastEdge: true })
    assert(allowed.blockers.length === 0 && allowed.counts.cropsRedrawn === 1, 'edge: allowed when the caller says so')
  }
  lib.close()
}

function rotationAlgebra(): void {
  // a frame on a 300 x 100 image at orientation 0 -> every rotation-only target orientation, checked against the rotate path step by step
  const frame = F(30, 40, 110, 60)
  let expected = frame
  let w = 300
  let h = 100
  for (let q = 1; q < 4; q++) {
    expected = { leftEdgeCenter: { x: h - expected.leftEdgeCenter.y, y: expected.leftEdgeCenter.x }, rightEdgeCenter: { x: h - expected.rightEdgeCenter.y, y: expected.rightEdgeCenter.x } }
    ;[w, h] = [h, w]
    const got = frameIntoOrientation(frame, 0, q, w, h)!
    assert(sameFrame(got, expected), `rotate ${q} quarter turns`)
    const back = frameIntoOrientation(got, q, 0, q % 2 ? h : w, q % 2 ? w : h)!
    assert(sameFrame(back, frame), `and back from ${q}`)
  }
  assert(frameIntoOrientation(frame, 0, 4, 300, 100) === null && frameIntoOrientation(frame, 5, 1, 100, 300) === null, 'a mirror difference is not exact')
  assert(frameIntoOrientation(frame, 4, 6, 300, 100) !== null, 'both mirrored, rotation only: exact')
  assert(frameLength(frame) > 0 && SAME_AREA_EPS > 0, 'helpers')
}

// Optional: `--synth <library folder>` (made by scripts/dev/synth-library --figure-crops). The folder is COPIED to the temp folder; apply runs on the copy only.
function synthLibrary(source: string): void {
  const root = path.join(TMP, 'synth-copy')
  fs.rmSync(root, { recursive: true, force: true })
  fs.cpSync(source, root, { recursive: true })
  const lib = Object.assign(Object.create(Lib.prototype) as Lib, { root, db: openOrCreateProjectDatabase(root) })
  const before = fingerprint(lib.db)
  const images = lib.db.prepare('SELECT id, content_hash FROM images').all() as Array<{ id: string; content_hash: string }>
  const plan = planCropGeometryUpgrade(lib.db, root)
  console.log(`synthetic library ${source}:
${describeCropGeometryUpgradePlan(plan)}`)
  assert(plan.blockers.length === 0, 'synthetic: no blockers')
  assert(plan.counts.cellsDifferingFromCrop > 0 && plan.counts.lockedCellsRotatedSnapshot > 0, 'synthetic: has differing cells and a rotated lock snapshot')
  const result = applyCropGeometryUpgrade(lib.db, root)
  assert(result.ok && result.fileMoveErrors.length === 0, 'synthetic: apply ok')
  assert(fingerprint(lib.db) === before, 'synthetic: every figure renders from the same inputs')
  everyCellIsItsCrop(lib)
  assert(!planHasWork(planCropGeometryUpgrade(lib.db, root)), 'synthetic: re-run plans nothing')
  assert(images.every((i) => resolveOriginalPathSync(root, i.id, i.content_hash) !== null), 'synthetic: every original still resolves')
  lib.close()
}

app.whenReady().then(() => {
  try {
    fs.mkdirSync(TMP, { recursive: true })
    rotationAlgebra()
    mainLibrary()
    blockerLibrary('flip')
    blockerLibrary('ladder')
    blockerLibrary('edge')
    const synthAt = process.argv.indexOf('--synth')
    if (synthAt >= 0 && process.argv[synthAt + 1]) synthLibrary(process.argv[synthAt + 1])
    console.log(`verify-crop-geometry-upgrade-db: all ${checks} checks passed`)
    fs.rmSync(TMP, { recursive: true, force: true })
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  }
})
