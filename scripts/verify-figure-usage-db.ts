// §10.0.6 — the "Go to figure" lookup: which live figures / templates use a crop (or a linked per-channel sibling).
// Runs under Electron like the other DB scripts.
import { app } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { listFiguresUsingCrop } from '../src/main/db/cropBrowserRepository'
import { createBlankPanel } from '../src/main/db/figurePanelRepository'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

function run(): void {
  const root = mkdtempSync(join(tmpdir(), 'bs-figuse-'))
  const db = openOrCreateProjectDatabase(root)
  try {
    const item = (id: string, type: string, parent: string | null = null, archived = 0): void => {
      db.prepare('INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)').run(id, parent, type, id, archived, '2026-01-01', '2026-01-01')
    }
    let tick = 0
    const image = (id: string): void => {
      item(id, 'image')
      db.prepare("INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, uploaded_at, last_edited_at) VALUES (?, 'image/png', ?, 10, 10, 1, ?, ?, 'x')").run(id, `${id}.png`, `h-${id}`, `2026-01-01T00:00:0${tick++}`)
    }
    const crop = (id: string, imageId: string, group: string | null = null): void => {
      db.prepare("INSERT INTO annotations (id, image_id, name, entry_name, protein_name, tool, geometry_json, is_loading_control, is_locked, notes, linked_group_id, is_orphaned, created_at, last_edited_at) VALUES (?, ?, '', ?, '', 'rectangle', '{}', 0, 0, '', ?, 0, 'x', 'x')").run(id, imageId, id, group)
    }
    const panel = (title: string, parent: string | null = null): string => createBlankPanel(db, { parentId: parent, title, numLanes: 3, notes: '', tagNames: [] }).id
    const cellsOf = (panelId: string): string[] =>
      (db.prepare('SELECT c.id FROM figure_cells c JOIN figure_rows r ON r.id = c.row_id WHERE r.panel_id = ? ORDER BY r.row_order, c.column_start').all(panelId) as Array<{ id: string }>).map((r) => r.id)
    const assignCrop = (cellId: string, annotationId: string): void => {
      db.prepare("UPDATE figure_cells SET content_type = 'crop', crop_annotation_id = ?, crop_frame_json = '{}' WHERE id = ?").run(annotationId, cellId)
    }
    const edited = (panelId: string, stamp: string): void => {
      db.prepare('UPDATE filesystem_items SET last_edited_at = ? WHERE id = ?').run(stamp, panelId)
    }

    image('IMG1')
    image('IMG2')
    crop('X', 'IMG1')
    assert(listFiguresUsingCrop(db, 'X').length === 0, 'a crop used nowhere: none')
    assert(listFiguresUsingCrop(db, 'no-such-crop').length === 0, 'an unknown crop: none')

    // one figure, two cells -> one entry, cellCount 2, the first cell in reading order
    const p1 = panel('Fig one')
    const p1cells = cellsOf(p1)
    assignCrop(p1cells[2], 'X')
    assignCrop(p1cells[1], 'X')
    const one = listFiguresUsingCrop(db, 'X')
    assert(one.length === 1 && one[0].panelId === p1 && one[0].cellCount === 2 && one[0].isTemplate === false, `one figure, two cells: ${JSON.stringify(one)}`)
    assert(one[0].firstCellId === p1cells[1], 'firstCellId is the first cell in reading order (row, then column)')
    assert(one[0].path === '' && one[0].name === 'Fig one', 'name and folder path')

    // several: a second figure, a template, ordering (figures before templates, most recent first)
    const p2 = panel('Fig two')
    assignCrop(cellsOf(p2)[0], 'X')
    const t1 = panel('Template one')
    db.prepare("UPDATE filesystem_items SET type = 'figurePanelTemplate' WHERE id = ?").run(t1)
    assignCrop(cellsOf(t1)[0], 'X')
    edited(p1, '2026-05-01T00:00:00.000Z')
    edited(p2, '2026-06-01T00:00:00.000Z')
    edited(t1, '2026-07-01T00:00:00.000Z') // the template is the MOST recent, yet still last
    const several = listFiguresUsingCrop(db, 'X')
    assert(several.map((u) => u.panelId).join() === [p2, p1, t1].join(), `figures before templates, most recently edited first: ${several.map((u) => u.name)}`)
    assert(several[2].isTemplate && several.find((u) => u.panelId === p1)!.cellCount === 2 && several[0].cellCount === 1, 'templates are included; per-panel cell counts')

    // a linked per-channel sibling used by a cell counts for BOTH crops of the group
    crop('A1', 'IMG1', 'grp')
    crop('A2', 'IMG2', 'grp')
    const p3 = panel('Fig sibling')
    assignCrop(cellsOf(p3)[0], 'A2')
    assert(listFiguresUsingCrop(db, 'A1').map((u) => u.panelId).join() === p3, 'a cell using a linked sibling counts for the crop on the other channel')
    assert(listFiguresUsingCrop(db, 'A2').length === 1, 'and for the sibling itself')
    assignCrop(cellsOf(p3)[1], 'A1')
    assert(listFiguresUsingCrop(db, 'A1')[0].cellCount === 2, 'cells using either sibling are counted together')
    crop('LONE', 'IMG1', null)
    assert(listFiguresUsingCrop(db, 'LONE').length === 0, 'an unlinked crop is not matched through other groups')

    // trashed panel / panel under a trashed folder are excluded
    db.prepare('UPDATE filesystem_items SET is_archived = 1 WHERE id = ?').run(p2)
    assert(!listFiguresUsingCrop(db, 'X').some((u) => u.panelId === p2), 'a trashed figure is not listed')
    item('FOLD', 'folder', null, 1)
    const p4 = panel('Fig in trashed folder', 'FOLD')
    assignCrop(cellsOf(p4)[0], 'X')
    assert(!listFiguresUsingCrop(db, 'X').some((u) => u.panelId === p4), 'a figure under a trashed folder is not listed')
    item('LIVE', 'folder', null, 0)
    const p5 = panel('Fig in live folder', 'LIVE')
    assignCrop(cellsOf(p5)[0], 'X')
    const live = listFiguresUsingCrop(db, 'X').find((u) => u.panelId === p5)
    assert(live && live.path === 'LIVE', 'a figure in a live folder is listed with its folder path')

    // a deleted cell / a cleared cell no longer counts
    db.prepare('DELETE FROM figure_cells WHERE id = ?').run(p1cells[2])
    assert(listFiguresUsingCrop(db, 'X').find((u) => u.panelId === p1)!.cellCount === 1, 'a deleted cell is not counted')
    db.prepare("UPDATE figure_cells SET content_type = 'empty', crop_annotation_id = NULL, crop_frame_json = NULL WHERE id = ?").run(p1cells[1])
    assert(!listFiguresUsingCrop(db, 'X').some((u) => u.panelId === p1), 'a figure whose last using cell was cleared drops out')

    console.log('verify-figure-usage-db: all checks passed')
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
