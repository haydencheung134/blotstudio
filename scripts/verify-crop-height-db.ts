// Prompt 126 - the height-handle write (figurePanelRepository.updateCropHeight, spec 10.5.2): ONE undo step holding the crop frame, frame_height_px and (only
// when it moved) the row's height_override; touches the figure's last_edited_at; undo / redo restore all three together; a locked figure, a non-crop cell and
// a row-spanning crop are refused. Runs under Electron like the other DB-backed verify scripts.
import { app } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createBlankPanel, getPanelWithContents, lockFigurePanel, updateCropHeight } from '../src/main/db/figurePanelRepository'
import { getHistoryStatus, redo, undo } from '../src/main/db/mutate'
import { computeHeightHandleFrame } from '../src/shared/cropHeightHandle'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

function run(): void {
  const root = mkdtempSync(join(tmpdir(), 'bs-cropheight-'))
  const db = openOrCreateProjectDatabase(root)
  try {
    const created = createBlankPanel(db, { parentId: null, title: 'T', numLanes: 4, notes: '', tagNames: [] })
    const load = (): ReturnType<typeof getPanelWithContents> => getPanelWithContents(db, created.id)
    const initial = load()!
    const row0 = initial.rows[0]
    const cell = initial.cells.find((c) => c.row_id === row0.id && c.column_start === 0)!
    const startFrame = { leftEdgeCenter: { x: 100, y: 200 }, rightEdgeCenter: { x: 300, y: 200 } }
    // A crop cell with a frame and a height, and a manual row height of 160 (above the 90 px content).
    // Prompt 177 (CG-1): from v31 a crop cell IS its crop, so the cell now has a real one (it had no crop, which only the old independent-frame model allowed)
    db.prepare("INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES ('IMG', NULL, 'image', 'img', 0, 0, 'x', 'x')").run()
    db.prepare("INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, uploaded_at, last_edited_at) VALUES ('IMG', 'image/png', 'a.png', 1000, 1000, 1, 'h', 'x', 'x')").run()
    db.prepare("INSERT INTO annotations (id, image_id, name, tool, geometry_json, created_at, last_edited_at) VALUES ('CROP', 'IMG', 'c', 'lineCrop', ?, 'x', 'x')").run(JSON.stringify({ leftPoint: startFrame.leftEdgeCenter, rightPoint: startFrame.rightEdgeCenter, halfWidth: 45 }))
    const cropGeometry = (): string => (db.prepare("SELECT geometry_json FROM annotations WHERE id = 'CROP'").get() as { geometry_json: string }).geometry_json
    const cropBefore = cropGeometry()
    // the cell is 200 wide, so the 200-long, 90-thick crop shows exactly 90 px tall (the stored copy then IS what the cell shows)
    const widths = JSON.parse((db.prepare('SELECT column_widths_json AS w FROM figure_panels WHERE id = ?').get(created.id) as { w: string }).w) as number[]
    widths[0] = 200
    db.prepare('UPDATE figure_panels SET column_widths_json = ? WHERE id = ?').run(JSON.stringify(widths), created.id)
    db.prepare("UPDATE figure_cells SET content_type = 'crop', crop_annotation_id = 'CROP', crop_frame_json = ?, frame_height_px = 90 WHERE id = ?").run(JSON.stringify(startFrame), cell.id)
    db.prepare('UPDATE figure_rows SET height_override = 160 WHERE id = ?').run(row0.id)
    const editedAt = (): string => (db.prepare('SELECT last_edited_at FROM filesystem_items WHERE id = ?').get(created.id) as { last_edited_at: string }).last_edited_at
    const state = (): { frame: string | null; height: number | null; override: number | null } => {
      const c = db.prepare('SELECT crop_frame_json, frame_height_px FROM figure_cells WHERE id = ?').get(cell.id) as { crop_frame_json: string | null; frame_height_px: number | null }
      const r = db.prepare('SELECT height_override FROM figure_rows WHERE id = ?').get(row0.id) as { height_override: number | null }
      return { frame: c.crop_frame_json, height: c.frame_height_px, override: r.height_override }
    }
    const before = state()
    const editedBefore = editedAt()

    // ---- grow the top by 40: frame, height and the row's override (160 -> 200, still above the new 130 content) in ONE step
    const grown = computeHeightHandleFrame(startFrame, 200, 'top', 40, 90)
    updateCropHeight(db, cell.id, JSON.stringify(grown.frame), grown.frameHeightPx, 200)
    let now = state()
    assert(now.frame === JSON.stringify(grown.frame) && now.height === 130 && now.override === 200, 'frame, frame_height_px and the row override are all written')
    assert(editedAt() !== editedBefore, "the figure's last_edited_at is touched")
    assert(cropGeometry() !== cropBefore, 'Prompt 177 (CG-2): the height drag changed the crop on the image too')
    undo(db)
    assert(JSON.stringify(state()) === JSON.stringify(before), 'ONE undo restores the frame, the height and the row height together (so it was one step)')
    assert(cropGeometry() === cropBefore, 'and the crop (same step)')
    assert(editedAt() !== undefined, 'figure still readable after undo')
    redo(db)
    now = state()
    assert(now.frame === JSON.stringify(grown.frame) && now.height === 130 && now.override === 200, 'redo reapplies all three')
    undo(db)

    // ---- override untouched (undefined) and cleared (null)
    updateCropHeight(db, cell.id, JSON.stringify(grown.frame), 130, undefined)
    assert(state().override === 160 && state().height === 130, 'undefined leaves the row override alone')
    undo(db)
    updateCropHeight(db, cell.id, JSON.stringify(grown.frame), 130, null)
    assert(state().override === null && state().height === 130, 'null clears the override')
    undo(db)
    assert(JSON.stringify(state()) === JSON.stringify(before), 'undo after clear restores everything')

    // ---- refusals
    const throws = (fn: () => void): boolean => {
      try {
        fn()
        return false
      } catch {
        return true
      }
    }
    assert(throws(() => updateCropHeight(db, cell.id, JSON.stringify(grown.frame), 2, undefined)), 'below the minimum height is refused')
    assert(throws(() => updateCropHeight(db, cell.id, JSON.stringify(grown.frame), 1e9, undefined)), 'above the maximum height is refused')
    assert(throws(() => updateCropHeight(db, cell.id, '{not json', 100, undefined)), 'bad frame JSON is refused')
    const textCell = initial.cells.find((c) => c.row_id === row0.id && c.column_start === 1)!
    assert(throws(() => updateCropHeight(db, textCell.id, JSON.stringify(grown.frame), 100, undefined)), 'a non-crop cell has no height handle')
    db.prepare('UPDATE figure_cells SET row_span = 2 WHERE id = ?').run(cell.id)
    assert(throws(() => updateCropHeight(db, cell.id, JSON.stringify(grown.frame), 100, undefined)), 'a crop spanning rows has no height handle')
    db.prepare('UPDATE figure_cells SET row_span = 1 WHERE id = ?').run(cell.id)
    assert(lockFigurePanel(db, created.id).ok, 'lock the figure')
    assert(throws(() => updateCropHeight(db, cell.id, JSON.stringify(grown.frame), 100, undefined)), 'a LOCKED figure is refused')
    assert(JSON.stringify(state()) === JSON.stringify(before), 'and nothing was written')
    assert(getHistoryStatus(db).canUndo, 'history intact')
    assert((db.pragma('foreign_key_check') as unknown[]).length === 0 && db.pragma('integrity_check', { simple: true }) === 'ok', 'foreign_key_check + integrity_check clean')
    console.log('verify-crop-height-db: all checks passed')
  } finally {
    db.close()
    rmSync(root, { recursive: true, force: true })
  }
}

void app.whenReady().then(run).then(
  () => app.quit(),
  (error) => {
    console.error(error)
    app.exit(1)
  }
)
