// Prompt 154 (IM-4) - a deleted image cannot be imported again. Real database, real import. For each way an image can be deleted - (a) its set, (b) one channel, (c) the parent folder -
// the duplicate checks (plain import `importFiles`, the acquisition / preview `findExisting` / `existingFor`, Replace image's duplicate, `isLive`) now see a Recycle Bin match as NOT in
// the library, the file imports as NEW, `Restore` (the existing restore path) brings the old entry back in one undo step, and a later restore of the old copy shares nothing with the new
// one (originals are keyed by image id, not by hash). A live duplicate still behaves as before. The "before" result (the bug) is recorded by recomputing the old rule.
//   npx tsc -p tsconfig.scripts.json && npx electron out-scripts/scripts/verify-import-recycle-bin.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { undo } from '../src/main/db/mutate'
import { commitImport, importFiles } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { getImage } from '../src/main/db/imageRepository'
import { handleImageOnImageDrop } from '../src/main/db/imageSetRepository'
import { archiveItem, createFolder, restoreItem } from '../src/main/db/filesystemRepository'
import { archivedHider, findBinnedByHash, findLiveByHash, isLive } from '../src/main/db/liveImages'
import { findBinned, findExisting } from '../src/main/import/acquisitionCommit'
import { existingFor } from '../src/main/import/acquisitionPreview'
import { resolveOriginalPath } from '../src/main/storage/originalFiles'
import { png16 } from './helpers/syntheticImages'
import type { CommitImportFile } from '../src/shared/importTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-bin-'))
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-bin-src-'))
  const db = openOrCreateProjectDatabase(root)
  const steps = (since: number): number => (db.prepare('SELECT COUNT(DISTINCT command_seq) AS n FROM history WHERE id > ?').get(since) as { n: number }).n
  const tip = (): number => (db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM history').get() as { n: number }).n
  // the OLD rule (the bug): only the image's own row decides
  const oldRuleSeesIt = (hash: string): boolean => db.prepare('SELECT 1 FROM images i JOIN filesystem_items f ON f.id = i.id WHERE i.content_hash = ? AND f.is_archived = 0').get(hash) !== undefined
  let seq = 0
  const mk = async (scale: number): Promise<{ file: CommitImportFile; hash: string; size: number }> => {
    const g = new Uint16Array(100 * 50)
    for (let i = 0; i < g.length; i++) g[i] = ((i % 100) * scale + seq * 7) % 60000
    const file = path.join(src, `f${++seq}.png`)
    const buffer = png16(100, 50, g)
    fs.writeFileSync(file, buffer)
    const hash = await sha256Stream(file)
    return { file: { path: file, fileSizeBytes: buffer.length, hash, mimeType: 'image/png' }, hash, size: buffer.length }
  }
  try {
    // ---------------- (a) delete a two-channel SET, then re-import its file
    {
      const a = await mk(300)
      const b = await mk(200)
      const first = await commitImport(db, root, [a.file, b.file], null)
      const [ia, ib] = first.imageIds
      handleImageOnImageDrop(db, ia, ib)
      const setId = getImage(db, ia)!.image_set_id as string
      assert(isLive(db, ia) && findLiveByHash(db, a.hash)?.id === ia, 'before deleting: live, a duplicate of itself')
      archiveItem(db, setId)
      assert(getImage(db, ia)!.image_set_id === setId, 'deleting a set leaves its channels pointing at it')
      assert(oldRuleSeesIt(a.hash), 'THE BUG, reproduced: the old rule still sees the channel of a deleted set as `already in the library`')
      assert(!isLive(db, ia) && archivedHider(db, ia)?.id === setId && archivedHider(db, ia)?.type === 'imageSet', 'the channel is not live; the set hides it')
      assert(findExisting(db, a.hash, a.size) === null && findBinned(db, a.hash, a.size)?.hider.id === setId, 'findExisting no longer matches; findBinned names the set')
      const pre = existingFor(db, a.hash, a.size)
      assert(pre.status === 'binned' && pre.binned?.hiderId === setId, 'the preview row reads `binned` with the set as what Restore brings back')
      const [analysis] = await importFiles(db, [a.file.path])
      assert(analysis.status === 'ready' && analysis.inRecycleBin?.hiderId === setId, 'plain import: ready (not a duplicate), with the Recycle Bin note')
      const second = await commitImport(db, root, [a.file], null)
      const fresh = second.imageIds[0]
      assert(second.importedCount === 1 && isLive(db, fresh) && fresh !== ia, 'import as new creates a live image')
      assert(findExisting(db, a.hash, a.size)?.id === fresh, 'and now the file IS in the library (the new image)')
      // the originals are separate files keyed by image id: restoring the old set later shares / overwrites nothing
      const o1 = await resolveOriginalPath(root, ia, a.hash)
      const o2 = await resolveOriginalPath(root, fresh, a.hash)
      assert(o1 !== o2 && fs.existsSync(o1) && fs.existsSync(o2), 'old and new originals are two different files')
      const mark = tip()
      restoreItem(db, setId)
      assert(steps(mark) === 1 && isLive(db, ia), 'Restore brings the old set back in ONE undo step')
      assert(fs.existsSync(o1) && fs.existsSync(o2) && findLiveByHash(db, a.hash) !== null, 'after the restore both copies exist (a visible duplicate), both originals intact')
      undo(db)
      assert(!isLive(db, ia) && fs.existsSync(o1) && fs.existsSync(o2) && isLive(db, fresh), 'undoing the restore re-hides the old set; nothing on disk changed')
      // Restore INSTEAD of importing (no new copy): restore, and the row is now a live duplicate
      const c = await mk(410)
      const d = await mk(220)
      const f2 = await commitImport(db, root, [c.file, d.file], null)
      handleImageOnImageDrop(db, f2.imageIds[0], f2.imageIds[1])
      const set2 = getImage(db, f2.imageIds[0])!.image_set_id as string
      archiveItem(db, set2)
      assert(existingFor(db, c.hash, c.size).status === 'binned', 'second set: binned')
      restoreItem(db, set2)
      const after = existingFor(db, c.hash, c.size)
      assert(after.status === 'existing' && after.existingSetName !== null, 'after Restore the row reads as already in the library (in its set)')
    }
    // ---------------- (b) delete ONE channel
    {
      const a = await mk(333)
      const b = await mk(222)
      const first = await commitImport(db, root, [a.file, b.file], null)
      const [ia, ib] = first.imageIds
      handleImageOnImageDrop(db, ia, ib)
      const third = await mk(111)
      const t = await commitImport(db, root, [third.file], null)
      handleImageOnImageDrop(db, t.imageIds[0], ia) // three channels so deleting one keeps the set
      archiveItem(db, ib)
      assert(oldRuleSeesIt(b.hash) === false, 'a deleted single channel: even the old rule did not see its own archived row')
      assert(findExisting(db, b.hash, b.size) === null && findBinned(db, b.hash, b.size)?.hider.type === 'image', 'binned, hidden by the image itself')
      const [analysis] = await importFiles(db, [b.file.path])
      assert(analysis.status === 'ready' && analysis.inRecycleBin !== undefined, 'plain import of a deleted channel: ready')
      const again = await commitImport(db, root, [b.file], null)
      assert(isLive(db, again.imageIds[0]), 'imports as new')
      // a LIVE member of another live set: still `existing`, with its set, not moved (behaviour unchanged)
      const live = findExisting(db, a.hash, a.size)
      assert(live !== null && live.imageSetId !== null, 'a live channel of a live set is still `already in the library`, in its set')
    }
    // ---------------- (c) delete the PARENT FOLDER
    {
      const folder = createFolder(db, null)
      const a = await mk(515)
      const first = await commitImport(db, root, [a.file], folder.id)
      const ia = first.imageIds[0]
      archiveItem(db, folder.id)
      assert(oldRuleSeesIt(a.hash), 'THE BUG, reproduced: the old rule sees an image inside a deleted folder as still in the library')
      assert(!isLive(db, ia) && archivedHider(db, ia)?.id === folder.id && archivedHider(db, ia)?.type === 'folder', 'hidden by the folder')
      const [analysis] = await importFiles(db, [a.file.path])
      assert(analysis.status === 'ready' && analysis.inRecycleBin?.hiderType === 'folder', 'plain / folder import: ready, with the folder as what Restore brings back')
      const again = await commitImport(db, root, [a.file], null)
      assert(isLive(db, again.imageIds[0]), 'imports as new')
      const mark = tip()
      restoreItem(db, folder.id)
      assert(steps(mark) === 1 && isLive(db, ia) && findBinnedByHash(db, a.hash) === null, 'Restore of the folder: one undo step; the old image is live again (a visible duplicate)')
    }
    // ---------------- a live duplicate is still a duplicate; a nested case (image in a live folder inside an archived folder)
    {
      const a = await mk(616)
      const first = await commitImport(db, root, [a.file], null)
      const [analysis] = await importFiles(db, [a.file.path])
      assert(analysis.status === 'duplicate' && analysis.existingImageId === first.imageIds[0], 'a live duplicate still reports `duplicate` exactly as before')
      const outer = createFolder(db, null)
      const inner = createFolder(db, outer.id)
      const b = await mk(717)
      const nested = await commitImport(db, root, [b.file], inner.id)
      archiveItem(db, outer.id)
      assert(!isLive(db, nested.imageIds[0]) && archivedHider(db, nested.imageIds[0])?.id === outer.id, 'a folder inside a deleted folder is hidden too (the whole ancestor chain is checked)')
    }
    console.log('verify-import-recycle-bin: all checks passed')
  } finally {
    db.close()
    fs.rmSync(root, { recursive: true, force: true })
    fs.rmSync(src, { recursive: true, force: true })
  }
}

void app.whenReady().then(async () => {
  try {
    await run()
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  }
})
