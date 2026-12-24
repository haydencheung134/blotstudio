// Prompt 99 (§10.0.2 rev 213) — the recently-edited query (top 3 of the WHOLE library, ties, the same population as the list),
// the list result carrying it, the thumbnail size buckets, and the persisted view-mode setting (missing / invalid / BOM). Electron.
import { app } from 'electron'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { listCropsForBrowser, listRecentCropIds, normaliseThumbnailBucket, thumbnailCacheCap, thumbnailCacheSize } from '../src/main/db/cropBrowserRepository'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

async function run(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'bs-cropview-'))
  const db = openOrCreateProjectDatabase(root)
  try {
    const image = (id: string, archived = 0): void => {
      db.prepare("INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES (?, NULL, 'image', ?, ?, 0, 'x', 'x')").run(id, id, archived)
      db.prepare("INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, uploaded_at, last_edited_at) VALUES (?, 'image/png', ?, 10, 10, 1, ?, 'x', 'x')").run(id, `${id}.png`, `h-${id}`)
    }
    const crop = (id: string, imageId: string, edited: string, created = '2026-01-01T00:00:00.000Z', orphaned = 0): void => {
      db.prepare("INSERT INTO annotations (id, image_id, name, entry_name, protein_name, tool, geometry_json, is_orphaned, created_at, last_edited_at) VALUES (?, ?, ?, ?, '', 'rectangle', '{}', ?, ?, ?)").run(id, imageId, id, id, orphaned, created, edited)
    }
    image('live')
    image('trashed', 1)

    // an empty library
    assert(listRecentCropIds(db).length === 0, 'no crops: no recent ids')

    crop('a', 'live', '2026-03-01T00:00:00.000Z')
    crop('b', 'live', '2026-05-01T00:00:00.000Z')
    crop('c', 'live', '2026-04-01T00:00:00.000Z')
    crop('d', 'live', '2026-02-01T00:00:00.000Z')
    assert(listRecentCropIds(db).join() === 'b,c,a', `the 3 most recently edited, newest first: ${listRecentCropIds(db)}`)

    // the WHOLE library: a very recent crop on a page the list would not show still counts
    crop('e', 'live', '2026-06-01T00:00:00.000Z')
    assert(listRecentCropIds(db).join() === 'e,b,c', 'a newer edit moves the marker (live refresh just re-reads this)')
    const page2 = await listCropsForBrowser(db, root, 1, 2, [{ field: 'name', direction: 'asc' }], '')
    assert(page2.items.length === 2 && page2.recentIds.join() === 'e,b,c', 'the list result carries the library-wide ids whatever page / sort is shown')
    const searched = await listCropsForBrowser(db, root, 0, 20, [], 'zzz-no-match')
    assert(searched.items.length === 0 && searched.recentIds.join() === 'e,b,c', 'a search does not change which crops are the recent ones')

    // ties: the same last_edited_at resolves deterministically (creation time newest first, then id)
    crop('t1', 'live', '2026-07-01T00:00:00.000Z', '2026-02-01T00:00:00.000Z')
    crop('t2', 'live', '2026-07-01T00:00:00.000Z', '2026-03-01T00:00:00.000Z')
    crop('t3', 'live', '2026-07-01T00:00:00.000Z', '2026-03-01T00:00:00.000Z')
    assert(listRecentCropIds(db).join() === 't2,t3,t1', `ties: newest created first, then id: ${listRecentCropIds(db)}`)

    // exactly the list's population: orphaned crops are excluded, crops of a trashed image are not (the list does not exclude them)
    crop('orph', 'live', '2027-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', 1)
    assert(!listRecentCropIds(db).includes('orph'), 'an orphaned crop is never recent')
    crop('onTrashed', 'trashed', '2027-02-01T00:00:00.000Z')
    const all = await listCropsForBrowser(db, root, 0, 100, [], '')
    const inList = all.items.some((item) => item.annotationId === 'onTrashed')
    assert(listRecentCropIds(db).includes('onTrashed') === inList, 'a crop is recent exactly when the list shows it (same population)')
    assert(all.items.every((item) => item.annotationId !== 'orph'), 'and the list itself excludes orphaned crops')
    assert(listRecentCropIds(db, 2).length === 2, 'the count is a parameter')

    // thumbnail buckets: anything else means the existing 48; caches are bounded per bucket
    assert(normaliseThumbnailBucket(144) === 144 && normaliseThumbnailBucket(300) === 300 && normaliseThumbnailBucket(48) === 48, 'the three buckets')
    for (const bad of [undefined, 0, 64, 500, '300', null]) assert(normaliseThumbnailBucket(bad) === 48, `an unknown size falls back to 48: ${String(bad)}`)
    assert(thumbnailCacheCap(48) > thumbnailCacheCap(144) && thumbnailCacheCap(144) > thumbnailCacheCap(300), 'larger buckets have smaller caps (bounded memory)')
    assert(thumbnailCacheSize(144) <= thumbnailCacheCap(144) && thumbnailCacheSize(300) <= thumbnailCacheCap(300), 'the caches never exceed their caps')

    // ---- the persisted view mode: missing / invalid / BOM ----
    const userData = mkdtempSync(join(tmpdir(), 'bs-cropview-settings-'))
    app.setPath('userData', userData)
    const { readSettings, writeSettingsPartial, settingsPath } = await import('../src/main/settings/appSettings')
    try {
      assert((await readSettings()).cropBrowserViewMode === 'list', 'no settings file: List')
      writeFileSync(settingsPath(), JSON.stringify({ recentColors: [] }))
      assert((await readSettings()).cropBrowserViewMode === 'list', 'a file without the field: List')
      writeFileSync(settingsPath(), JSON.stringify({ cropBrowserViewMode: 'largeCards' }))
      assert((await readSettings()).cropBrowserViewMode === 'largeCards', 'a stored mode is read back')
      writeFileSync(settingsPath(), '﻿' + JSON.stringify({ cropBrowserViewMode: 'cards' }))
      assert((await readSettings()).cropBrowserViewMode === 'cards', 'a BOM-prefixed file is read')
      writeFileSync(settingsPath(), JSON.stringify({ cropBrowserViewMode: 'grid' }))
      assert((await readSettings()).cropBrowserViewMode === 'list', 'an invalid stored mode: List')
      writeFileSync(settingsPath(), '{ broken')
      assert((await readSettings()).cropBrowserViewMode === 'list', 'a corrupt file: List')
      await writeSettingsPartial({ cropBrowserViewMode: 'details' })
      assert((await readSettings()).cropBrowserViewMode === 'details', 'the choice persists (a fresh read returns it)')
    } finally {
      rmSync(userData, { recursive: true, force: true })
    }
    console.log('verify-crop-browser-db: all checks passed')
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
