// Prompt 143 (CH-2) - a display edit on a two-channel set writes ONLY the field that changed: Gamma with `All` targeted leaves every channel's own Min / Max alone; one undo step;
// undo / redo restores each channel's own values. Real database in a temp folder.
//   npx tsc -p tsconfig.scripts.json && npx electron out-scripts/scripts/verify-channel-target-db.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { redo, undo } from '../src/main/db/mutate'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { getImage } from '../src/main/db/imageRepository'
import { handleImageOnImageDrop, updateChannelAdjustments, getImageSetMembers } from '../src/main/db/imageSetRepository'
import { png16 } from './helpers/syntheticImages'
import type { CommitImportFile } from '../src/shared/importTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-chtarget-'))
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-chtarget-src-'))
  const db = openOrCreateProjectDatabase(root)
  const steps = (since: number): number => (db.prepare('SELECT COUNT(DISTINCT command_seq) AS n FROM history WHERE id > ?').get(since) as { n: number }).n
  const tip = (): number => (db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM history').get() as { n: number }).n
  try {
    const mk = async (name: string, scale: number): Promise<CommitImportFile> => {
      const g = new Uint16Array(100 * 50)
      for (let i = 0; i < g.length; i++) g[i] = (i % 100) * scale
      const file = path.join(src, name)
      const buffer = png16(100, 50, g)
      fs.writeFileSync(file, buffer)
      return { path: file, fileSizeBytes: buffer.length, hash: await sha256Stream(file), mimeType: 'image/png' }
    }
    const imported = await commitImport(db, root, [await mk('c1.png', 300), await mk('c2.png', 200)], null)
    assert(imported.importedCount === 2, 'imported two images')
    const [a, b] = imported.imageIds
    handleImageOnImageDrop(db, a, b)
    const members = getImageSetMembers(db, getImage(db, a)!.image_set_id as string)
    assert(members.length >= 2, 'a two-channel set')
    const [m1, m2] = members.filter((m) => m.channel_slot !== null).map((m) => m.id)
    // give the channels DIFFERENT own windows
    updateChannelAdjustments(db, [m1], { display_min: 100, display_max: 20000, display_gamma: 1 })
    updateChannelAdjustments(db, [m2], { display_min: 50, display_max: 9000, display_gamma: 1 })
    const own = (id: string): string => { const r = getImage(db, id)!; return `${r.display_min}/${r.display_max}/${r.display_gamma}/${r.inverted}` }
    const before1 = own(m1)
    const before2 = own(m2)
    assert(before1 === '100/20000/1/0' && before2 === '50/9000/1/0', `own windows set (${before1} ${before2})`)

    // Gamma with All targeted: only Gamma changes, each channel keeps its own Min / Max; ONE undo step
    const mark = tip()
    updateChannelAdjustments(db, [m1, m2], { display_gamma: 2 })
    assert(steps(mark) === 1, 'one undo step for the two-channel edit')
    assert(own(m1) === '100/20000/2/0' && own(m2) === '50/9000/2/0', `Gamma only: ${own(m1)} ${own(m2)}`)
    undo(db)
    assert(own(m1) === before1 && own(m2) === before2, 'undo restores each channel\'s own values')
    redo(db)
    assert(own(m1) === '100/20000/2/0' && own(m2) === '50/9000/2/0', 'redo reapplies')
    undo(db)

    // Invert alone; Min alone; Max alone
    updateChannelAdjustments(db, [m1, m2], { inverted: 1 })
    assert(own(m1) === '100/20000/1/1' && own(m2) === '50/9000/1/1', 'Invert alone keeps windows and gamma')
    updateChannelAdjustments(db, [m1, m2], { display_min: 200 })
    assert(own(m1) === '200/20000/1/1' && own(m2) === '200/9000/1/1', 'Min alone keeps each channel\'s own Max')
    // a Min above one channel's own Max is NOT applied to that channel (never an inverted window), still applied to the other
    updateChannelAdjustments(db, [m1, m2], { display_min: 12000 })
    assert(own(m1) === '12000/20000/1/1' && own(m2) === '200/9000/1/1', `Min above a channel's own Max leaves that channel unchanged (${own(m1)} ${own(m2)})`)
    updateChannelAdjustments(db, [m1, m2], { display_max: 15000 })
    assert(own(m1) === '12000/15000/1/1' && own(m2) === '200/15000/1/1', 'Max alone keeps each channel\'s own Min')
    // a window move writes both
    updateChannelAdjustments(db, [m1, m2], { display_min: 10, display_max: 700 })
    assert(own(m1) === '10/700/1/1' && own(m2) === '10/700/1/1', 'Min + Max together')
    let threw = false
    try { updateChannelAdjustments(db, [m1], { display_min: 900, display_max: 800 }) } catch { threw = true }
    assert(threw, 'Min >= Max together still throws')
    console.log('verify-channel-target-db: all checks passed')
  } finally {
    try { db.close() } catch { /* already closed */ }
    try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); fs.rmSync(src, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) } catch { /* temp */ }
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
