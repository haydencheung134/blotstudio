// Prompt 110 (§10A) - at the database level: the Gallery lists exactly the non-template, non-trashed figures (a trashed figure, a template and a
// figure inside a trashed folder are excluded), with folder paths, tags, protein / entry names and cell text; the content hash is stable, changes
// when the figure's published look changes (cell text, a crop's source image) and NOT for notes / tags / title edits; the list reads never write
// (no history rows); renditions are created, reused, rebuilt after an edit and swept when the figure becomes a template / is trashed / deleted. Electron.
import { app } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createAnnotation } from '../src/main/db/annotationRepository'
import { createBlankPanel, insertCropIntoCell, replaceFigurePanelTagNames, updateCellText, updateFigurePanelNotes, getPanelWithContents } from '../src/main/db/figurePanelRepository'
import { computeFigureHash, listGalleryFigures } from '../src/main/db/galleryRepository'
import { haveRenditions, previousHash, sweepGalleryRenditions, writeRendition } from '../src/main/gallery/renditionStore'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

async function run(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'bs-gallerydb-'))
  const db = openOrCreateProjectDatabase(root)
  try {
    const item = (id: string, type: string, name: string, parent: string | null, archived = 0): void => {
      db.prepare('INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)').run(id, parent, type, name, archived, '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z')
    }
    item('img', 'image', 'blot', null)
    db.prepare("INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, uploaded_at, last_edited_at) VALUES ('img', 'image/png', 'a.png', 100, 40, 1, 'hash-one', 'x', 'x')").run()
    item('fold', 'folder', 'Paper', null)
    item('sub', 'folder', 'Main', 'fold')
    item('trashedFolder', 'folder', 'Old', null, 1)

    const make = (title: string, parent: string | null) => createBlankPanel(db, { parentId: parent, title, numLanes: 3, notes: '', tagNames: [] })
    const f1 = make('Fig 2', 'sub')
    const f2 = make('Fig 10', 'fold')
    const f3 = make('Loose', null)
    const tpl = make('A template', null)
    db.prepare('UPDATE figure_panels SET is_template = 1 WHERE id = ?').run(tpl.id)
    db.prepare("UPDATE filesystem_items SET type = 'figurePanelTemplate' WHERE id = ?").run(tpl.id)
    const trashed = make('Trashed one', null)
    db.prepare('UPDATE filesystem_items SET is_archived = 1 WHERE id = ?').run(trashed.id)
    const inTrashedFolder = make('Inside old folder', 'trashedFolder')

    const historyCount = (): number => (db.prepare('SELECT COUNT(*) AS n FROM history').get() as { n: number }).n
    const before = historyCount()
    const list = listGalleryFigures(db)
    assert(historyCount() === before, 'listing the Gallery writes no history')
    assert(list.map((f) => f.title).sort().join() === 'Fig 10,Fig 2,Loose', `only live, non-template, non-trashed figures (got ${list.map((f) => f.title)})`)
    assert(!list.some((f) => [tpl.id, trashed.id, inTrashedFolder.id].includes(f.id)), 'a template, a trashed figure and a figure in a trashed folder are excluded')
    assert(list.find((f) => f.id === f1.id)?.folderPath === 'Paper/Main' && list.find((f) => f.id === f2.id)?.folderPath === 'Paper' && list.find((f) => f.id === f3.id)?.folderPath === '', 'folder paths')

    // tags, notes, crops, protein / entry names, cell text
    replaceFigurePanelTagNames(db, f1.id, ['hypoxia', 'draft'])
    updateFigurePanelNotes(db, f1.id, 'for review')
    const anno = createAnnotation(db, { imageId: 'img', tool: 'rectangle', geometry: { x: 0, y: 0, width: 100, height: 40, rotationDeg: 0 } })
    db.prepare("UPDATE annotations SET protein_name = 'HIF1A', entry_name = 'Exp 12' WHERE id = ?").run(anno.id)
    const c1 = getPanelWithContents(db, f1.id)!
    const target = c1.cells.find((c) => c.row_id === c1.rows[0].id && c.column_start === 1)!
    await insertCropIntoCell(db, target.id, anno.id, 80, undefined)
    const textCell = c1.cells.find((c) => c.row_id === c1.rows[1].id && c.column_start === 1)!
    updateCellText(db, textCell.id, 'Normoxia', '[]')
    const got = listGalleryFigures(db).find((f) => f.id === f1.id)!
    assert(got.tags.join() === 'draft,hypoxia' && got.notes === 'for review', 'tags (sorted) and notes')
    assert(got.cropCount === 1 && got.proteins.join() === 'HIF1A' && got.entryNames.join() === 'Exp 12', 'crop count, protein and entry names of the crops used')
    assert(got.cellText.includes('Normoxia'), 'cell text')

    // content hash
    const h0 = (await computeFigureHash(db, root, f1.id))!
    assert(h0 === (await computeFigureHash(db, root, f1.id)), 'the hash is stable')
    assert((await computeFigureHash(db, root, 'missing')) === null, 'an unknown figure has no hash')
    updateFigurePanelNotes(db, f1.id, 'different notes')
    replaceFigurePanelTagNames(db, f1.id, ['other'])
    db.prepare('UPDATE filesystem_items SET name = ?, last_edited_at = ? WHERE id = ?').run('Fig 2 renamed', '2027-01-01T00:00:00.000Z', f1.id)
    assert((await computeFigureHash(db, root, f1.id)) === h0, 'notes, tags, title and dates do not change the published look')
    updateCellText(db, textCell.id, 'Normoxia 1%', '[]')
    const h1 = (await computeFigureHash(db, root, f1.id))!
    assert(h1 !== h0, 'a cell text edit changes the hash')
    db.prepare("UPDATE images SET display_gamma = 1.4 WHERE id = 'img'").run()
    const h2 = (await computeFigureHash(db, root, f1.id))!
    assert(h2 !== h1, "a crop source image's adjustment changes the hash")
    db.prepare("UPDATE images SET last_edited_at = 'later' WHERE id = 'img'").run()
    assert((await computeFigureHash(db, root, f1.id)) === h2, 'a source image star / touch (last_edited_at only) does not')
    db.prepare("UPDATE images SET content_hash = 'hash-two' WHERE id = 'img'").run()
    assert((await computeFigureHash(db, root, f1.id)) !== h2, "a replaced source image (new pixels) changes the hash")
    assert((await computeFigureHash(db, root, f2.id)) !== h0, 'two figures never share a hash by accident')

    // renditions: create, reuse, rebuild, sweep
    const png = new Uint8Array([137, 80, 78, 71, 9])
    const live = (): Set<string> => new Set(listGalleryFigures(db).map((f) => f.id))
    const cur = (await computeFigureHash(db, root, f1.id))!
    writeRendition(root, f1.id, cur, 'thumb', png)
    writeRendition(root, f1.id, cur, 'view', png)
    assert(haveRenditions(root, f1.id, cur).join() === 'thumb,view', 'rendition created for the current hash')
    assert(haveRenditions(root, f1.id, (await computeFigureHash(db, root, f1.id))!).join() === 'thumb,view', 'reused while the figure is unchanged')
    updateCellText(db, textCell.id, 'edited again', '[]')
    const next = (await computeFigureHash(db, root, f1.id))!
    assert(next !== cur && haveRenditions(root, f1.id, next).length === 0 && previousHash(root, f1.id, next) === cur, 'after an edit: nothing for the new hash, the old render is offered as the previous one')
    writeRendition(root, f1.id, next, 'thumb', png)
    writeRendition(root, f2.id, (await computeFigureHash(db, root, f2.id))!, 'thumb', png)
    writeRendition(root, trashed.id, 'd'.repeat(28), 'thumb', png)
    writeRendition(root, tpl.id, 'e'.repeat(28), 'thumb', png)
    let swept = sweepGalleryRenditions(root, live())
    assert(swept.removedFigures.sort().join() === [trashed.id, tpl.id].sort().join(), `renditions of a trashed figure and a template are swept (got ${swept.removedFigures})`)
    assert(haveRenditions(root, f2.id, (await computeFigureHash(db, root, f2.id))!).length === 1, 'a live figure keeps its renditions')
    db.prepare('DELETE FROM filesystem_items WHERE id = ?').run(f2.id) // figure deleted outright (cascades)
    swept = sweepGalleryRenditions(root, live())
    assert(swept.removedFigures.join() === f2.id, 'renditions of a deleted figure are swept')
    assert(db.pragma('integrity_check', { simple: true }) === 'ok', 'integrity check clean')
  } finally {
    db.close()
    rmSync(root, { recursive: true, force: true })
  }
}

void app.whenReady().then(async () => {
  try {
    await run()
    console.log('verify-gallery-db: all checks passed')
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  }
})
