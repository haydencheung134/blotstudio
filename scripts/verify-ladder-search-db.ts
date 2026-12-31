// Prompt 156 (SC-8) - library search over a ladder / MW value finds OLD-STYLE marks (the value sits on a sibling row of the same `linked_group_id`, the row of the image itself is NULL) through
// the group-aware lookup, for a single image and for an image set; nothing is written to the old rows. Real temp database.
//   npx tsc -p tsconfig.scripts.json && npx electron out-scripts/scripts/verify-ladder-search-db.js
import { app } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { searchLibrary } from '../src/main/db/librarySearchRepository'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

function run(): void {
  const root = mkdtempSync(join(tmpdir(), 'bs-laddersearch-'))
  const db = openOrCreateProjectDatabase(root)
  try {
    let tick = 0
    const item = (id: string, type: string, name: string): void => {
      db.prepare('INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES (?, NULL, ?, ?, 0, 0, ?, ?)').run(id, type, name, '2026-01-01', '2026-01-01')
    }
    const image = (id: string, name: string, setId: string | null, slot: string | null): void => {
      item(id, 'image', name)
      db.prepare("INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, image_set_id, channel_slot, uploaded_at, last_edited_at) VALUES (?, 'image/png', ?, 100, 80, 1, ?, ?, ?, ?, 'x')").run(id, `${id}.png`, `h-${id}`, setId, slot, `2026-01-01T00:00:0${tick++}`)
    }
    const mark = (id: string, imageId: string, value: number | null, group: string): void => {
      db.prepare("INSERT INTO mw_marks (id, image_id, position_x, position_y, value_kda, label_offset_x, label_offset_y, auto_attach, linked_group_id) VALUES (?,?,1,1,?,0,0,1,?)").run(id, imageId, value, group)
    }
    const names = (q: string): string[] =>
      searchLibrary(db, { q, kinds: ['imagesAndSets'], limit: 25 })
        .rows.map((r) => (r as { title?: string; name?: string }).title ?? (r as { name?: string }).name ?? '')
        .sort()

    // a SINGLE image whose own mark row has no value but whose group sibling (another image) does: the old-style state
    image('P', 'single-old', null, null)
    image('Q', 'single-donor', null, null)
    mark('mp', 'P', null, 'g1')
    mark('mq', 'Q', 77, 'g1')
    const found = names('77 kda')
    assert(found.includes('single-old') && found.includes('single-donor'), `a single image's old-style ladder value is found (${found.join(', ')})`)
    // an image set whose channels carry the old shape: value on one channel row only
    item('SET', 'imageSet', 'old-set')
    image('S1', 'set-c1', 'SET', 'C1')
    image('S2', 'set-c2', 'SET', 'C2')
    mark('ms1', 'S1', 31, 'g2')
    mark('ms2', 'S2', null, 'g2')
    assert(names('31 kda').includes('old-set'), 'the image set holding an old-style mark is found by its ladder value')
    // Prompt 333 (LD-9): a DNA mark is found by its kb and by its bp, an RNA mark by its nt; neither by a kDa of the same number
    image('D', 'dna-gel', null, null)
    image('R', 'rna-gel', null, null)
    mark('md', 'D', 1500, 'g3')
    mark('mr', 'R', 6000, 'g4')
    db.prepare("UPDATE mw_marks SET value_unit = 'bp' WHERE id = 'md'").run()
    db.prepare("UPDATE mw_marks SET value_unit = 'nt' WHERE id = 'mr'").run()
    for (const q of ['1.5 kb', '1500 bp']) assert(names(q).includes('dna-gel') && !names(q).includes('rna-gel'), `the DNA image is found by "${q}" (${names(q).join(', ')})`)
    // Prompt 335 (UN-7): a kb mark by both texts
    image('K', 'kb-gel', null, null)
    mark('mk', 'K', 1500, 'g5')
    db.prepare("UPDATE mw_marks SET value_unit = 'kb' WHERE id = 'mk'").run()
    for (const q of ['1.5 kb', '1500 bp']) assert(names(q).includes('kb-gel') && names(q).includes('dna-gel'), `"${q}" finds the kb and the bp image (${names(q).join(', ')})`)
    assert(names('6000 nt').includes('rna-gel'), 'the RNA image is found by "6000 nt"')
    assert(!names('1500 kda').includes('dna-gel'), 'a 1500 bp mark is not a 1500 kDa one')
    // a value that exists nowhere finds nothing, and the old rows were not written
    assert(!names('9999 kda').includes('single-old'), 'an absent value finds nothing')
    assert((db.prepare('SELECT value_kda FROM mw_marks WHERE id = ?').get('mp') as { value_kda: number | null }).value_kda === null && (db.prepare('SELECT value_kda FROM mw_marks WHERE id = ?').get('ms2') as { value_kda: number | null }).value_kda === null, 'search wrote nothing: the old rows still hold NULL')
    assert((db.prepare('SELECT COUNT(*) AS n FROM history').get() as { n: number }).n === 0, 'and made no history row')
    console.log('verify-ladder-search-db: all checks passed')
  } finally {
    db.close()
    rmSync(root, { recursive: true, force: true })
  }
}

void app.whenReady().then(() => {
  try {
    run()
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  }
})
