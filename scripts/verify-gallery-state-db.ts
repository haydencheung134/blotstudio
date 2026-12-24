// Prompt 111 (§10A.4, schema v23) - stars, recents and albums at the database level: they appear in the Gallery list, survive closing and reopening the
// library, cascade-delete with their figure, are NOT in history / undo (and do not touch a figure's Date Edited), only accept live figures, and albums can be
// created / renamed / reordered / deleted. Runs under Electron.
import { app } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SCHEMA_VERSION } from '../src/main/db/schema'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createBlankPanel } from '../src/main/db/figurePanelRepository'
import { createGalleryAlbum, deleteGalleryAlbum, listGalleryAlbums, listGalleryFigures, recordFigureViewed, renameGalleryAlbum, reorderGalleryAlbums, setFigureStarred } from '../src/main/db/galleryRepository'
import { redo, undo } from '../src/main/db/mutate'
import { parseAlbumQuery, serializeAlbumQuery } from '../src/shared/galleryOperators'
import { EMPTY_GALLERY_FILTERS } from '../src/shared/galleryTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

function run(): void {
  const root = mkdtempSync(join(tmpdir(), 'bs-gallerystate-'))
  let db = openOrCreateProjectDatabase(root)
  try {
    const make = (title: string) => createBlankPanel(db, { parentId: null, title, numLanes: 3, notes: '', tagNames: [] })
    const a = make('A')
    const b = make('B')
    const tpl = make('T')
    db.prepare("INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES ('folder', NULL, 'folder', 'F', 0, 0, 'x', 'x')").run()

    const count = (table: string): number => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n
    const historyCount = (): number => count('history')
    const editedOf = (id: string): string => (db.prepare('SELECT last_edited_at FROM filesystem_items WHERE id = ?').get(id) as { last_edited_at: string }).last_edited_at
    const get = (id: string) => listGalleryFigures(db).find((f) => f.id === id)!

    // the three tables exist at the current version, empty
    assert(count('gallery_stars') === 0 && count('gallery_recent') === 0 && count('gallery_albums') === 0, 'new tables start empty')
    assert(get(a.id).starred === false && get(a.id).lastViewedAt === null && get(a.id).viewCount === 0, 'defaults in the list')

    // ---- writes: not history, not Date Edited ----
    const history0 = historyCount()
    const edited0 = editedOf(a.id)
    assert(setFigureStarred(db, a.id, true, '2026-06-01T10:00:00.000Z') && get(a.id).starred, 'star')
    assert(setFigureStarred(db, a.id, true, '2026-06-02T10:00:00.000Z') && count('gallery_stars') === 1, 'starring twice keeps one row')
    assert((db.prepare('SELECT starred_at FROM gallery_stars WHERE figure_id = ?').get(a.id) as { starred_at: string }).starred_at === '2026-06-01T10:00:00.000Z', 'the original starred time is kept')
    recordFigureViewed(db, a.id, '2026-06-03T10:00:00.000Z')
    recordFigureViewed(db, a.id, '2026-06-04T10:00:00.000Z')
    recordFigureViewed(db, b.id, '2026-06-05T10:00:00.000Z')
    assert(get(a.id).viewCount === 2 && get(a.id).lastViewedAt === '2026-06-04T10:00:00.000Z' && get(b.id).viewCount === 1, 'recent: last viewed time and a running count')
    const album = createGalleryAlbum(db, '  Draft figures ', serializeAlbumQuery({ text: 'x', filters: { ...EMPTY_GALLERY_FILTERS, tags: ['draft'] }, sort: 'edited', ascending: false, groupBy: 'none', dateField: 'edited' }), '2026-06-06T10:00:00.000Z')!
    assert(album.name === 'Draft figures' && album.sortOrder === 0 && parseAlbumQuery(album.queryJson).filters.tags[0] === 'draft', 'album created with a trimmed name and its query')
    assert(historyCount() === history0, 'stars, recents and albums write NO history rows')
    assert(editedOf(a.id) === edited0, "and do not touch the figure's Date Edited")
    undo(db) // reverts the newest HISTORY step (a figure creation) - never a star, view or album
    assert(get(a.id).starred && count('gallery_albums') === 1 && count('gallery_recent') === 2, 'an undo step leaves stars, recents and albums alone')
    redo(db)
    assert(get(a.id).starred && count('gallery_albums') === 1, 'undo / redo do not remove a star or an album')

    // ---- only live figures ----
    db.prepare('UPDATE figure_panels SET is_template = 1 WHERE id = ?').run(tpl.id)
    db.prepare("UPDATE filesystem_items SET type = 'figurePanelTemplate' WHERE id = ?").run(tpl.id)
    assert(setFigureStarred(db, tpl.id, true) === false && setFigureStarred(db, 'folder', true) === false && setFigureStarred(db, 'missing', true) === false, 'a template, a folder or an unknown id cannot be starred')
    recordFigureViewed(db, tpl.id)
    recordFigureViewed(db, 'missing')
    assert(count('gallery_stars') === 1 && count('gallery_recent') === 2, 'nothing was written for them')
    assert(createGalleryAlbum(db, '   ', '{}') === null && renameGalleryAlbum(db, album.id, '  ') === false, 'a blank album name is refused')

    // ---- unstar ----
    assert(setFigureStarred(db, b.id, true) && setFigureStarred(db, b.id, false) && !get(b.id).starred && count('gallery_stars') === 1, 'unstar removes the row')

    // ---- albums: rename / reorder / delete ----
    const a2 = createGalleryAlbum(db, 'Second', '{}')!
    const a3 = createGalleryAlbum(db, 'Third', '{}')!
    assert(listGalleryAlbums(db).map((x) => x.name).join() === 'Draft figures,Second,Third', 'created in order')
    assert(renameGalleryAlbum(db, a2.id, 'Renamed') && listGalleryAlbums(db)[1].name === 'Renamed' && renameGalleryAlbum(db, 'missing', 'x') === false, 'rename')
    reorderGalleryAlbums(db, [a3.id, album.id, a2.id])
    assert(listGalleryAlbums(db).map((x) => x.name).join() === 'Third,Draft figures,Renamed', 'reorder')
    reorderGalleryAlbums(db, [a2.id, 'bogus', a2.id])
    assert(listGalleryAlbums(db).map((x) => x.name).join() === 'Renamed,Third,Draft figures', 'a partial / junk reorder keeps the rest in their order')
    assert(deleteGalleryAlbum(db, a3.id) && !deleteGalleryAlbum(db, a3.id) && listGalleryAlbums(db).length === 2, 'delete')
    assert(historyCount() === history0, 'still no history after all album edits')

    // ---- survive restart ----
    db.close()
    db = openOrCreateProjectDatabase(root)
    assert(get(a.id).starred && get(a.id).viewCount === 2 && get(b.id).viewCount === 1, 'stars and recents survive closing and reopening')
    assert(listGalleryAlbums(db).map((x) => x.name).join() === 'Renamed,Draft figures', 'albums (and their order) survive')
    assert((db.pragma('user_version', { simple: true }) as number) === SCHEMA_VERSION && SCHEMA_VERSION >= 23, 'user_version is the current schema version (>= 23)')

    // ---- cascade with the figure ----
    db.prepare('DELETE FROM filesystem_items WHERE id = ?').run(a.id) // hard delete cascades through figure_panels
    assert(count('gallery_stars') === 0 && (db.prepare('SELECT COUNT(*) AS n FROM gallery_recent WHERE figure_id = ?').get(a.id) as { n: number }).n === 0 && count('gallery_recent') === 1, 'star and recent rows cascade-delete with their figure')
    assert(count('gallery_albums') === 2, 'albums reference no figure and stay')
    assert((db.pragma('foreign_key_check') as unknown[]).length === 0 && db.pragma('integrity_check', { simple: true }) === 'ok', 'foreign_key_check + integrity_check clean')
  } finally {
    db.close()
    rmSync(root, { recursive: true, force: true })
  }
}

void app.whenReady().then(() => {
  try {
    run()
    console.log('verify-gallery-state-db: all checks passed')
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  }
})
