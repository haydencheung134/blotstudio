// Prompt 98 — a Clipboard-window card pastes through the same repository calls as the keyboard (identical IPC arguments), so each
// kind's paste must be exactly ONE undo step with the normal result: cell range (pasteRange), shape (insertPanelShape), crop
// (pasteAnnotation). Runs under Electron like the other DB scripts.
import { app } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createBlankPanel, getPanelWithContents, lockFigurePanel, pasteRange, unlockFigurePanel } from '../src/main/db/figurePanelRepository'
import { insertPanelShape } from '../src/main/db/panelShapeRepository'
import { createAnnotation, pasteAnnotation } from '../src/main/db/annotationRepository'
import { undo } from '../src/main/db/mutate'
import type { CellClipboard } from '../src/shared/figurePanelTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

function run(): void {
  const root = mkdtempSync(join(tmpdir(), 'bs-clippaste-'))
  const db = openOrCreateProjectDatabase(root)
  try {
    const panel = createBlankPanel(db, { parentId: null, title: 'T', numLanes: 8, notes: '', tagNames: [] })
    const textCells = (): number => (db.prepare("SELECT COUNT(*) AS n FROM figure_cells WHERE content_type = 'text'").get() as { n: number }).n
    const shapeCount = (): number => (db.prepare('SELECT COUNT(*) AS n FROM panel_shapes WHERE panel_id = ?').get(panel.id) as { n: number }).n

    // ---- cell range: a card and the keyboard both call pasteRange(panelId, anchorRow, anchorColumn, clipboard) ----
    const clip: CellClipboard = {
      width: 2,
      height: 1,
      cells: [
        { relativeRow: 0, relativeColumn: 0, columnSpan: 1, rowSpan: 1, contentType: 'text', textValue: 'A', cropAnnotationId: null, cropFrameJson: null, frameHeightPx: null, styleJson: '{"wrap":false}', bracketValue: null, cellShapeType: null, cellShapeColor: null },
        { relativeRow: 0, relativeColumn: 1, columnSpan: 1, rowSpan: 1, contentType: 'text', textValue: 'B', cropAnnotationId: null, cropFrameJson: null, frameHeightPx: null, styleJson: '{"wrap":false}', bracketValue: null, cellShapeType: null, cellShapeColor: null }
      ],
      rowHeightOverrides: [null]
    }
    const before = textCells()
    pasteRange(db, panel.id, 1, 2, clip)
    assert(textCells() === before + 2, 'the range paste writes both cells')
    undo(db)
    assert(textCells() === before, 'ONE undo reverts the whole range paste')
    // the same lock rule as the keyboard paste: a locked figure refuses it
    assert(lockFigurePanel(db, panel.id).ok, 'lock')
    let refused = false
    try {
      pasteRange(db, panel.id, 1, 2, clip)
    } catch {
      refused = true
    }
    assert(refused && textCells() === before, 'a locked figure refuses the paste (the same message path as the keyboard)')
    assert(unlockFigurePanel(db, panel.id).ok, 'unlock')

    // ---- shape: insertPanelShape(panelId, shapeType, geometry+20, styleJson, textValue) ----
    const shapesBefore = shapeCount()
    insertPanelShape(db, { panelId: panel.id, shapeType: 'rectangle', x: 30, y: 30, width: 60, height: 40, rotationDeg: 0, styleJson: undefined, textValue: null })
    assert(shapeCount() === shapesBefore + 1, 'the shape paste inserts one shape')
    undo(db)
    assert(shapeCount() === shapesBefore, 'ONE undo removes the pasted shape')

    // ---- crop: pasteAnnotation(imageId, sourceId, geometry) ----
    db.prepare("INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES ('img1', NULL, 'image', 'img1', 0, 0, 'x', 'x')").run()
    db.prepare("INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, uploaded_at, last_edited_at) VALUES ('img1', 'image/png', 'a.png', 200, 100, 1, 'h', 'x', 'x')").run()
    const source = createAnnotation(db, { imageId: 'img1', tool: 'rectangle', geometry: { x: 10, y: 10, width: 40, height: 20, rotationDeg: 0 } })
    const annotationCount = (): number => (db.prepare('SELECT COUNT(*) AS n FROM annotations WHERE image_id = ?').get('img1') as { n: number }).n
    const cropsBefore = annotationCount()
    const pasted = pasteAnnotation(db, 'img1', source.id, JSON.stringify({ x: 30, y: 30, width: 40, height: 20, rotationDeg: 0 }))
    assert(pasted !== undefined && annotationCount() === cropsBefore + 1, 'the crop paste creates one crop')
    undo(db)
    assert(annotationCount() === cropsBefore, 'ONE undo removes the pasted crop')

    // the panel itself is untouched by all of the above undos
    assert(getPanelWithContents(db, panel.id) !== undefined, 'the figure is intact')
    console.log('verify-clipboard-paste-db: all checks passed')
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
