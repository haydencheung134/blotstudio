// Prompt 286 (K-19) - the watch folder's pure rules (shared/watchFolder.ts), plain Node: the card texts as built, what counts as new, the seen list, the end of a burst,
// two cards adding up, and the stored setting read back safely.   npm run verify -- --lane 286 --only watch-folder-rules
import assert from 'node:assert/strict'
import { addNotices, burstDue, isWatchedImageName, mergeSeen, newFiles, normalizeWatchFolders, watchErrorText, watchNoticeText, watchQueuedText, type WatchFolderNotice } from '../src/shared/watchFolder'

const n = (over: Partial<WatchFolderNotice>): WatchFolderNotice => ({ folderName: 'Scans', imported: 0, skipped: 0, left: 0, failed: 0, whileClosed: false, latestImageId: null, latestMtimeMs: 0, imageIds: [], ...over })

assert.equal(watchNoticeText(n({ imported: 3 })), 'Imported 3 new files from Scans')
assert.equal(watchNoticeText(n({ imported: 1 })), 'Imported 1 new file from Scans')
assert.equal(watchNoticeText(n({ imported: 3, skipped: 1 })), 'Imported 3 new files from Scans, 1 was already in your library')
assert.equal(watchNoticeText(n({ imported: 2, skipped: 2 })), 'Imported 2 new files from Scans, 2 were already in your library')
assert.equal(watchNoticeText(n({ imported: 4, whileClosed: true })), 'Imported 4 new files from Scans while BlotStudio was closed')
assert.equal(watchNoticeText(n({ skipped: 1 })), 'No new files imported from Scans, 1 was already in your library')
assert.equal(watchNoticeText(n({ imported: 1, left: 1, failed: 1 })), 'Imported 1 new file from Scans, 1 instrument file needs Import, 1 could not be imported')
assert.equal(watchErrorText('D:\\Scans'), 'The watched folder D:\\Scans cannot be read: watching paused.')
assert.equal(watchQueuedText(3, 'Scans'), '3 new files in Scans: Import now')
assert.equal(watchQueuedText(1, 'Scans'), '1 new file in Scans: Import now')

assert.ok(isWatchedImageName('Blot 1.TIF') && isWatchedImageName('a.png') && isWatchedImageName('x.jpeg'))
assert.ok(!isWatchedImageName('notes.txt') && !isWatchedImageName('~$scan.png') && !isWatchedImageName('.hidden.png') && !isWatchedImageName('scan.png.part'))

const a = { name: 'a.png', size: 10, mtimeMs: 1000 }
const b = { name: 'b.png', size: 20, mtimeMs: 2000 }
assert.deepEqual(newFiles([a, b, { name: 'c.txt', size: 1, mtimeMs: 1 }], [a]), [b], 'seen files and unsupported files are not new')
assert.deepEqual(newFiles([{ ...a, size: 11 }], [a]).length, 1, 'a file replaced under the same name is new again')
assert.deepEqual(mergeSeen([a], [b], [b]), [b], 'entries of files no longer in the folder are dropped')
assert.deepEqual(mergeSeen([a], [b], null), [a, b], 'an unreadable listing drops nothing')

assert.equal(burstDue(10_000, 6_000, 2, 0, 9_000), false, 'within 5 s of the last arrival: wait')
assert.equal(burstDue(11_000, 6_000, 2, 0, 9_000), true, '5 s after the last arrival, all complete: import')
assert.equal(burstDue(11_000, 6_000, 1, 1, 9_000), false, 'one still being written: the burst waits')
assert.equal(burstDue(80_000, 6_000, 1, 1, 9_000), true, 'complete files do not wait over 60 s for one still being written')
assert.equal(burstDue(80_000, 6_000, 0, 1, null), false, 'nothing complete: nothing to import')

const sum = addNotices(n({ imported: 2, latestImageId: 'x', latestMtimeMs: 5, imageIds: ['w', 'x'] }), n({ imported: 1, skipped: 1, latestImageId: 'y', latestMtimeMs: 9, imageIds: ['y'] }))
assert.equal(sum.imported, 3)
assert.equal(sum.skipped, 1)
assert.equal(sum.latestImageId, 'y', '`Go to new import` goes to the latest')
assert.deepEqual(sum.imageIds, ['y'])
assert.equal(addNotices(n({ whileClosed: true, imported: 1 }), n({ imported: 1 })).whileClosed, false)

const stored = normalizeWatchFolders({ 'C:\\Lib': { on: true, folder: 'D:\\Scans', intoId: 7, seen: [a, { name: 3 }] }, bad: 'x' })
assert.deepEqual(stored['C:\\Lib'], { on: true, folder: 'D:\\Scans', intoId: null, seen: [a] })
assert.deepEqual(stored['bad'], { on: false, folder: null, intoId: null, seen: [] })
assert.deepEqual(normalizeWatchFolders(undefined), {})

console.log('verify-watch-folder-rules: all checks passed')
