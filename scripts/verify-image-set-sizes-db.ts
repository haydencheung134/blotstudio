// Wave 305 P310 (IS-1): an image set with one odd-sized member. Every path that copies or links something from one image of a set to another writes
// only to the members of the same oriented size and reports the others (the contract's note); same-sized sets behave as before.
//   npx tsc -p tsconfig.scripts.json && npx electron out-scripts/scripts/verify-image-set-sizes-db.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { getImage } from '../src/main/db/imageRepository'
import { handleImageOnImageDrop, getImageSetMembers } from '../src/main/db/imageSetRepository'
import { applyImageOrientation } from '../src/main/db/imageOrientationRepository'
import { applyAnnotationToChannels, createAnnotation, listAnnotations, pasteAnnotation, setAnnotationChannelMembership, updateAnnotation } from '../src/main/db/annotationRepository'
import { applyMwMarksToChannels, createMwMark, listMwMarks, setMwMarkChannelMembership, updateMwMarkPosition } from '../src/main/db/mwMarkRepository'
import { collectingSizeNotes, setSizeNotifier, splitBySize } from '../src/main/db/imageSizeGate'
import { MIXED_SIZES_LINE, notAppliedNote, setHasMixedSizes, sizeSkipsText } from '../src/shared/imageSetSizes'
import { png16 } from './helpers/syntheticImages'
import type { CommitImportFile } from '../src/shared/importTypes'
import type { RectangleGeometry } from '../src/shared/annotationTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-setsizes-'))
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-setsizes-src-'))
  const db = openOrCreateProjectDatabase(root)
  const notes: string[] = []
  setSizeNotifier((text) => notes.push(text))
  try {
    const mk = async (name: string, w: number, h: number, scale: number): Promise<CommitImportFile> => {
      const g = new Uint16Array(w * h)
      for (let i = 0; i < g.length; i++) g[i] = (i % w) * scale
      const file = path.join(src, name)
      const buffer = png16(w, h, g)
      fs.writeFileSync(file, buffer)
      return { path: file, fileSizeBytes: buffer.length, hash: await sha256Stream(file), mimeType: 'image/png' }
    }
    // A, B: 100 x 50;  C: 60 x 30 (the odd one);  D: 50 x 100 (the same scan turned: counts as 100 x 50 once it is turned)
    const imported = await commitImport(db, root, [await mk('a.png', 100, 50, 300), await mk('b.png', 100, 50, 200), await mk('c.png', 60, 30, 400), await mk('d.png', 50, 100, 100)], null)
    assert(imported.importedCount === 4, 'imported four images')
    const [a, b, c, d] = imported.imageIds
    handleImageOnImageDrop(db, a, b)
    const setId = getImage(db, a)!.image_set_id as string
    handleImageOnImageDrop(db, c, a)
    handleImageOnImageDrop(db, d, a)
    const members = () => getImageSetMembers(db, setId)
    assert(members().length === 4 && members().every((m) => m.channel_slot !== null), `a four-channel set (${members().length})`)
    assert(setHasMixedSizes(members()), 'IS-2: the set has mixed sizes')
    assert(MIXED_SIZES_LINE === 'Mixed sizes: things are not copied between different sizes', 'the neutral header line')
    const onImage = (imageId: string): number => (db.prepare('SELECT COUNT(*) AS n FROM annotations WHERE image_id = ?').get(imageId) as { n: number }).n
    const marksOn = (imageId: string): number => listMwMarks(db, imageId).length
    const rect: RectangleGeometry = { x: 10, y: 10, width: 20, height: 10, rotationDeg: 0 }

    // the shared check itself
    const split = splitBySize(db, a, [b, c, d])
    assert(split.allowed.join() === b && split.skipped.map((s) => s.imageId).sort().join() === [c, d].sort().join(), 'D (50 x 100) is a different size until it is turned')
    const cName = getImage(db, c)!.original_filename
    assert(split.skipped.find((s) => s.imageId === c)!.note === `Not applied to ${cName}: different size (60 x 30, this image 100 x 50).`, `the contract's words (${split.skipped.find((s) => s.imageId === c)!.note})`)
    assert(notAppliedNote('x.tif', { pixel_width: 3, pixel_height: 4 }, { pixel_width: 5, pixel_height: 6 }) === 'Not applied to x.tif: different size (3 x 4, this image 5 x 6).', 'note format')
    // toast text: at most 3 lines, then `and <n> more`
    assert(sizeSkipsText(['1', '2', '3']) === '1\n2\n3' && sizeSkipsText(['1', '2', '3', '4', '5']) === '1\n2\n3\nand 2 more' && sizeSkipsText([]) === null, 'at most 3 lines, then "and <n> more"')

    // turn D: its oriented size is now 100 x 50, the same as A and B
    assert(applyImageOrientation(db, [d], 'rotateCW'), 'D turned')
    assert(splitBySize(db, a, [b, c, d]).allowed.sort().join() === [b, d].sort().join(), 'orientation is applied before comparing: the turned D matches')

    // 1. a crop drawn with every channel chosen: A, B and D get a row, C does not; one note
    notes.length = 0
    const created = collectingSizeNotes(() => createAnnotation(db, { imageId: a, tool: 'rectangle', geometry: rect, targetImageIds: [a, b, c, d] }))
    assert(onImage(a) === 1 && onImage(b) === 1 && onImage(d) === 1 && onImage(c) === 0, `new crop on the same-sized members only (${onImage(a)}${onImage(b)}${onImage(c)}${onImage(d)})`)
    assert(notes.length === 1 && notes[0].includes(`Not applied to ${cName}: different size (60 x 30, this image 100 x 50).`), `one note for C (${notes.join('|')})`)

    // 2. Apply to channels (applyAnnotationToChannels + the chip toggle setAnnotationChannelMembership)
    notes.length = 0
    assert(setAnnotationChannelMembership(db, created.id, c, true) === undefined && onImage(c) === 0, 'chip toggle to C writes nothing')
    assert(notes.length === 0 || notes.length === 1, 'reported (flushed outside collecting)')
    applyAnnotationToChannels(db, created.id, [c])
    assert(onImage(c) === 0, 'applyAnnotationToChannels to C writes nothing')
    const loneSource = createAnnotation(db, { imageId: c, tool: 'rectangle', geometry: rect })
    applyAnnotationToChannels(db, loneSource.id, [a, b])
    assert(onImage(a) === 1 && onImage(b) === 1, 'a crop of C is not applied to A or B')
    assert(onImage(c) === 1, 'C keeps its own crop')
    db.prepare('DELETE FROM annotations WHERE id = ?').run(loneSource.id)

    // 3. a linked sibling in a different size (an older library) does not follow a move; the same-sized sibling does
    const group = (db.prepare('SELECT linked_group_id AS g FROM annotations WHERE id = ?').get(created.id) as { g: string }).g
    db.prepare("INSERT INTO annotations (id,image_id,name,entry_name,protein_name,tool,geometry_json,linked_group_id,is_orphaned,notes,created_at,last_edited_at) VALUES ('legacy-c',?,'','','','rectangle',?,?,0,'','t','t')").run(c, JSON.stringify(rect), group)
    notes.length = 0
    const moved: RectangleGeometry = { ...rect, x: 30 }
    collectingSizeNotes(() => updateAnnotation(db, created.id, { geometry: moved }))
    const geom = (imageId: string): RectangleGeometry => JSON.parse(listAnnotations(db, imageId)[0].geometry_json) as RectangleGeometry
    assert(geom(b).x === 30 && geom(d).x === 30, 'same-sized siblings follow the move')
    assert(geom(c).x === 10, 'the sibling on C stays where it was')
    assert(notes.length === 1 && notes[0].includes(cName), 'a note names C')
    // 3b. pasting a region copy: the legacy sibling on C is not copied
    pasteAnnotation(db, a, created.id, JSON.stringify(moved))
    assert(onImage(c) === 1 && onImage(a) === 2 && onImage(b) === 2 && onImage(d) === 2, 'pasted region copy goes to A, B, D, not C')
    db.prepare("DELETE FROM annotations WHERE id = 'legacy-c'").run()

    // 4. ladder / MW marks
    notes.length = 0
    const mark = collectingSizeNotes(() => createMwMark(db, { imageId: a, position: { x: 50, y: 20 }, valueKda: 55 }))
    assert(marksOn(a) === 1 && marksOn(b) === 1 && marksOn(d) === 1 && marksOn(c) === 0, 'a ladder mark goes to the same-sized members only')
    assert(notes.length === 1 && notes[0].includes(cName), 'one note for C')
    setMwMarkChannelMembership(db, [mark.id], c, true)
    assert(marksOn(c) === 0, 'mark chip toggle to C writes nothing')
    applyMwMarksToChannels(db, [mark.id], [c])
    assert(marksOn(c) === 0, 'applyMwMarksToChannels to C writes nothing')
    const cMark = createMwMark(db, { imageId: c, position: { x: 10, y: 10 }, valueKda: 30 })
    applyMwMarksToChannels(db, [cMark.id], [a, b])
    assert(marksOn(a) === 1 && marksOn(b) === 1 && marksOn(c) === 1, 'a mark of C goes nowhere else')
    // a legacy linked mark on C does not follow a drag
    db.prepare('UPDATE mw_marks SET linked_group_id = ? WHERE id = ?').run('g-legacy', mark.id)
    db.prepare("INSERT INTO mw_marks (id, image_id, position_x, position_y, value_kda, label_offset_x, label_offset_y, auto_attach, linked_group_id) VALUES ('legacy-m',?,5,5,55,0,0,1,'g-legacy')").run(c)
    updateMwMarkPosition(db, mark.id, 60, 25)
    const pos = db.prepare("SELECT position_x AS x FROM mw_marks WHERE id = 'legacy-m'").get() as { x: number }
    assert(pos.x === 5, 'the legacy mark on C stays')

    // 5. same-sized sets: nothing changes (A and B alone)
    const mate = createAnnotation(db, { imageId: b, tool: 'rectangle', geometry: rect, targetImageIds: [a, b] })
    assert(mate && onImage(a) === 3 && onImage(b) === 3, 'two same-sized channels still link both ways')
    console.log('verify-image-set-sizes-db: all checks passed')
  } finally {
    setSizeNotifier(null)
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
