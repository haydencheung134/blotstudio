// §8.9.12 — loading-control flag + normalised results against a real temp library (real PNGs, real history).
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-quant-control-db.js
import { app } from 'electron'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { captureEditSnapshot, pasteEditSnapshot } from '../src/main/db/editTransferRepository'
import { archiveManyItems, restoreItem } from '../src/main/db/filesystemRepository'
import { removeFromImageSet, ungroupImageSet } from '../src/main/db/imageSetRepository'
import { redo, undo } from '../src/main/db/mutate'
import { countQuantRegions, createQuantRegion, deleteQuantRegion, getQuantResults, reorderQuantRegions, setImageQuantInverted, setQuantControl, setQuantRegionRole } from '../src/main/db/quantificationRepository'
import { replaceImage } from '../src/main/db/replaceImageRepository'
import { sha256Stream } from '../src/main/import/hash'
import { NORM_REASONS } from '../src/shared/quantNormalisation'
import type { PasteEditsItems } from '../src/shared/editTransferTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const ALL: PasteEditsItems = { crops: true, marks: true, regions: true, adjustments: true, orientation: true, channelAppearance: true, imageTags: true, imageResolution: true }
const W = 100
const H = 40

// A greyscale PNG: left half (x < 50) = `left`, right half = `right`.
async function halves(path: string, left: number, right: number): Promise<void> {
  const raw = Buffer.alloc(W * H)
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) raw[y * W + x] = x < 50 ? left : right
  writeFileSync(path, await sharp(raw, { raw: { width: W, height: H, channels: 1 } }).png().toBuffer())
}

async function run(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'bs-qcontrol-'))
  const files = mkdtempSync(join(tmpdir(), 'bs-qcontrol-src-'))
  mkdirSync(join(root, 'assets', 'originals'), { recursive: true })
  const db = openOrCreateProjectDatabase(root)
  try {
    const item = (id: string, type: string): void => {
      db.prepare('INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES (?, NULL, ?, ?, 0, 0, ?, ?)').run(id, type, id, '2026-01-01', '2026-01-01')
    }
    let tick = 0
    const image = async (id: string, setId: string | null, slot: string | null, left: number, right: number): Promise<void> => {
      const path = join(root, 'assets', 'originals', `${id}.png`)
      await halves(path, left, right)
      item(id, 'image')
      db.prepare(
        "INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, image_set_id, channel_slot, uploaded_at, last_edited_at) VALUES (?, 'image/png', ?, ?, ?, 1, ?, ?, ?, ?, 'x')"
      ).run(id, `${id}.png`, W, H, await sha256Stream(path), setId, slot, `2026-01-01T00:00:${String(tick++).padStart(2, '0')}`)
    }
    const flag = (id: string): number => (db.prepare('SELECT quant_is_control AS c FROM images WHERE id = ?').get(id) as { c: number }).c
    const flags = (...ids: string[]): string => ids.map(flag).join('')
    const baseline = (): number => (db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM history').get() as { n: number }).n
    const stepsSince = (id: number): number => (db.prepare('SELECT COUNT(DISTINCT command_seq) AS n FROM history WHERE id > ?').get(id) as { n: number }).n
    const rect = (x: number, y: number, width: number, height: number) => ({ x, y, width, height, rotationDeg: 0 })

    // ---------- the library: set S (C1 target, C2 control candidate, C3), set S2 (2 channels), a lone image ----------
    item('S', 'imageSet')
    await image('C1', 'S', 'C1', 200, 100)
    await image('C2', 'S', 'C2', 150, 100)
    await image('C3', 'S', 'C3', 250, 100)
    item('S2', 'imageSet')
    await image('D1', 'S2', 'C1', 200, 100)
    await image('D2', 'S2', 'C2', 200, 100)
    await image('N', null, null, 200, 100)

    // ---------- rejected on a non-set image ----------
    const rejected = setQuantControl(db, 'N', true)
    assert(!rejected.ok && flag('N') === 0, 'a non-set image cannot be a loading control (rejected, nothing written)')
    assert(!setQuantControl(db, 'nope', true).ok, 'an unknown image is rejected')

    // ---------- set / replace / clear ----------
    let mark = baseline()
    const first = setQuantControl(db, 'C2', true)
    assert(first.ok && first.changed && first.replacedImageId === null && flags('C1', 'C2', 'C3') === '010' && stepsSince(mark) === 1, 'ticking C2 marks it (one step, nothing replaced)')
    assert(setQuantControl(db, 'C2', true).ok && stepsSince(mark) === 1, 'ticking it again is a no-op (no new history)')
    mark = baseline()
    const swap = setQuantControl(db, 'C3', true)
    assert(swap.ok && swap.changed && swap.replacedImageId === 'C2' && flags('C1', 'C2', 'C3') === '001', 'ticking C3 REPLACES C2 and reports it')
    assert(stepsSince(mark) === 1, 'replacing a control is ONE undo step')
    assert(undo(db) !== null && flags('C1', 'C2', 'C3') === '010', 'one undo restores the old control (C2), C3 cleared')
    assert(redo(db) !== null && flags('C1', 'C2', 'C3') === '001', 'redo replays the replacement')
    assert(undo(db) !== null && flags('C1', 'C2', 'C3') === '010', 'undo again')
    // a second control in one set is impossible in storage
    let violated = false
    try {
      db.prepare('UPDATE images SET quant_is_control = 1 WHERE id = ?').run('C1')
    } catch {
      violated = true
    }
    assert(violated && flags('C1', 'C2', 'C3') === '010', 'a second control cannot exist in the same set (partial unique index)')
    // another set has its own control
    assert(setQuantControl(db, 'D1', true).ok && flags('C2', 'D1') === '11', 'each set has its own control')
    assert(undo(db) !== null && flag('D1') === 0, 'undo D1')
    mark = baseline()
    const cleared = setQuantControl(db, 'C2', false)
    assert(cleared.ok && cleared.changed && flags('C1', 'C2', 'C3') === '000' && stepsSince(mark) === 1, 'unticking clears it (one step)')
    assert(setQuantControl(db, 'C2', false).ok && stepsSince(mark) === 1, 'clearing a non-control is a no-op')
    assert(undo(db) !== null && flag('C2') === 1, 'undo of the clear restores it')
    const stamped = (db.prepare('SELECT last_edited_at AS t FROM images WHERE id = ?').get('C2') as { t: string }).t
    assert(stamped !== 'x', 'last_edited_at is touched like the other quant writes')

    // ---------- the flag never outlives membership ----------
    // (a) a channel leaves a 3-member set
    assert(setQuantControl(db, 'C3', true).ok, 'control on C3')
    mark = baseline()
    removeFromImageSet(db, 'C3')
    assert(flag('C3') === 0 && (db.prepare('SELECT image_set_id AS s FROM images WHERE id = ?').get('C3') as { s: string | null }).s === null && stepsSince(mark) === 1, 'the control leaves the set: flag cleared in the same step')
    assert(undo(db) !== null && flag('C3') === 1 && (db.prepare('SELECT image_set_id AS s FROM images WHERE id = ?').get('C3') as { s: string }).s === 'S', 'undo puts it back, flag included')
    // (b) a non-control channel leaves: the control stays
    removeFromImageSet(db, 'C1')
    assert(flag('C3') === 1, 'another channel leaving keeps the control')
    // (c) the set dissolves down to a lone survivor: the survivor's flag is cleared
    mark = baseline()
    removeFromImageSet(db, 'C2')
    const survivor = db.prepare('SELECT image_set_id AS s, channel_slot AS c, quant_is_control AS q FROM images WHERE id = ?').get('C3') as { s: string | null; c: string | null; q: number }
    assert(survivor.s === null && survivor.c === null && survivor.q === 0, `the lone survivor of a dissolved set is standalone and not a control ${JSON.stringify(survivor)}`)
    assert(undo(db) !== null && flag('C3') === 1, 'undo of the dissolve restores the control')
    assert(undo(db) !== null && undo(db) !== null, 'back to the full set')
    assert(flags('C1', 'C2', 'C3') === '001' || flags('C1', 'C2', 'C3') === '010', 'state before the removals restored')
    // (d) ungroup a set
    assert(setQuantControl(db, 'C2', true).ok, 'control on C2 again')
    ungroupImageSet(db, 'S')
    assert(flags('C1', 'C2', 'C3') === '000', 'ungrouping a set clears every flag')
    assert(undo(db) !== null && flag('C2') === 1, 'undo of the ungroup restores it')
    // (e) trash / restore of the control channel
    mark = baseline()
    archiveManyItems(db, ['C2'])
    assert(flag('C2') === 0 && stepsSince(mark) === 1, 'a trashed control is no longer the control (same step)')
    assert(setQuantControl(db, 'C1', true).ok, 'a new control can be chosen meanwhile')
    restoreItem(db, 'C2')
    assert(flag('C2') === 0 && flag('C1') === 1, 'restoring the old control does not collide: it comes back as an ordinary channel')
    assert(undo(db) !== null && undo(db) !== null && undo(db) !== null, 'undo restore, control change, trash')
    assert(flag('C2') === 1 && flag('C1') === 0, 'full undo returns to C2 as the control')
    // (f) trashing a non-control member leaves the control
    archiveManyItems(db, ['C1'])
    assert(flag('C2') === 1, 'a non-control channel in the Recycle Bin leaves the control')
    assert(undo(db) !== null, 'undo')
    // the unique index can never be violated by any path above (nothing threw)

    // ---------- normalised results (real PNGs, hand calculation) ----------
    // C1: signal 40x30 px of 200, background 40x30 of 100 -> BSV (200-100)*1200 = 120000
    // C2 (control): 150/100 -> 60000      => 120000 / 60000 = 2
    // lane 2 (40x10 px = 400 px): C1 100*400 = 40000, C2 50*400 = 20000 => 2
    const lanes = async (id: string): Promise<void> => {
      createQuantRegion(db, { imageId: id, role: 'signal', tool: 'rectangle', geometry: rect(5, 5, 40, 30) })
      createQuantRegion(db, { imageId: id, role: 'signal', tool: 'rectangle', geometry: rect(5, 5, 40, 10) })
      createQuantRegion(db, { imageId: id, role: 'background', tool: 'rectangle', geometry: rect(55, 5, 40, 30) })
    }
    await lanes('C1')
    await lanes('C2')
    await lanes('C3')
    // §8.3 rev 199 — the Quantify button's dotted outline is driven by this cheap COUNT (Signal + Background).
    assert(countQuantRegions(db, 'C1') === 3 && countQuantRegions(db, 'N') === 0, 'region count: 2 signals + 1 background, and 0 for an image with none')
    const withoutControl = async (id: string): Promise<string> => JSON.stringify(await getQuantResults(db, root, id))
    assert(setQuantControl(db, 'C2', false).ok, 'clear the control')
    const plainBefore = await withoutControl('C1')
    assert(!plainBefore.includes('normalisation'), 'no control: the rows carry no normalisation (the table is exactly as before)')
    assert(setQuantControl(db, 'C2', true).ok, 'control on C2')
    let rows = await getQuantResults(db, root, 'C1')
    const signal = (rs: typeof rows, n: string) => rs.find((r) => r.role === 'signal' && r.entryLabel === n)!
    assert(signal(rows, '1').backgroundSubtractedValue === 120000 && signal(rows, '2').backgroundSubtractedValue === 40000, 'target BSV values match the hand calculation')
    assert(signal(rows, '1').normalisation?.controlValue === 60000 && signal(rows, '1').normalisation?.normalised === 2, 'lane 1: 120000 / 60000 = 2.000')
    assert(signal(rows, '2').normalisation?.controlValue === 20000 && signal(rows, '2').normalisation?.normalised === 2, 'lane 2: 40000 / 20000 = 2.000')
    const bgRow = rows.find((r) => r.role === 'background')!
    assert(bgRow.normalisation?.normalised === null && bgRow.normalisation?.reason === NORM_REASONS.background, 'Background rows show a dash with a reason')
    assert(rows.every((r) => r.channelLabel === 'C1'), 'a target channel keeps its own label')
    // the control channel itself
    const controlRows = await getQuantResults(db, root, 'C2')
    assert(controlRows.every((r) => r.channelLabel === 'C2 (LC)'), 'the control channel is labelled C2 (LC)')
    assert(controlRows.filter((r) => r.role === 'signal').every((r) => r.normalisation?.reason === NORM_REASONS.isControl && r.normalisation.normalised === null), 'the control channel\'s own Signal rows show a dash')
    // every other channel is normalised against the same control: C3 has 250/100 -> 180000 / 60000 = 3
    rows = await getQuantResults(db, root, 'C3')
    assert(signal(rows, '1').normalisation?.normalised === 3, 'a third channel is normalised against the one control (3.000)')
    // opened from any member of the set — same answer from C1 and C3, and nothing stored
    assert((db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE sql LIKE '%normalis%'").get() as { n: number }).n === 0, 'no stored normalised column or table')

    // live changes
    mark = baseline()
    const lane3 = createQuantRegion(db, { imageId: 'C1', role: 'signal', tool: 'rectangle', geometry: rect(5, 5, 40, 20) }).region
    rows = await getQuantResults(db, root, 'C1')
    assert(signal(rows, '3').normalisation?.reason === NORM_REASONS.noControlLane, 'a target lane with no matching control lane: dash, with the reason')
    deleteQuantRegion(db, lane3.id)
    const c2lane1 = (await getQuantResults(db, root, 'C2')).find((r) => r.entryLabel === '1')!.regionId
    deleteQuantRegion(db, c2lane1) // control's lane 1 deleted: its lane 2 becomes lane 1 (dense renumbering)
    rows = await getQuantResults(db, root, 'C1')
    assert(signal(rows, '1').normalisation?.controlValue === 20000 && signal(rows, '1').normalisation?.normalised === 6, 'deleting a control row renumbers the lanes: lane 1 now matches the old lane 2 (visibly)')
    assert(signal(rows, '2').normalisation?.reason === NORM_REASONS.noControlLane, 'and lane 2 has no counterpart any more')
    assert(undo(db) !== null, 'undo the control row delete')
    // reorder on the target changes the matching, visibly
    const ids = (await getQuantResults(db, root, 'C1')).filter((r) => r.role === 'signal').map((r) => r.regionId)
    reorderQuantRegions(db, 'C1', [ids[1], ids[0]])
    rows = await getQuantResults(db, root, 'C1')
    assert(signal(rows, '1').backgroundSubtractedValue === 40000 && signal(rows, '1').normalisation?.normalised === 40000 / 60000, 'reordering the target rows changes the matching')
    assert(undo(db) !== null, 'undo the reorder')
    // control Background: switching it to Signal leaves the control without a Background
    const controlBg = (await getQuantResults(db, root, 'C2')).find((r) => r.role === 'background')!.regionId
    setQuantRegionRole(db, controlBg, 'signal')
    rows = await getQuantResults(db, root, 'C1')
    assert(signal(rows, '1').normalisation?.reason === NORM_REASONS.controlNoBackground, 'the control channel has no Background: dash, with the reason')
    assert(undo(db) !== null, 'undo the role change')
    // invert state of the control changes the numbers
    const before = (await getQuantResults(db, root, 'C1')).find((r) => r.entryLabel === '1')!.normalisation!.controlValue
    setImageQuantInverted(db, 'C2', true)
    const after = (await getQuantResults(db, root, 'C1')).find((r) => r.entryLabel === '1')!.normalisation
    assert(after !== undefined && after.controlValue !== before, 'the control channel\'s Quant Invert changes Control value')
    assert(undo(db) !== null, 'undo the invert')
    // untick: the table is exactly as before
    assert(setQuantControl(db, 'C2', false).ok && !(await withoutControl('C1')).includes('normalisation'), 'untick: no normalisation again')
    assert((await withoutControl('C1')) === plainBefore, 'and the rows are byte-for-byte what they were before a control existed')

    // ---------- Paste all edits and Replace image never write the flag ----------
    assert(setQuantControl(db, 'C2', true).ok, 'control on C2 (source for the paste)')
    const snapshot = captureEditSnapshot(db, 'image', 'C2')!
    assert(snapshot.images[0].quantInverted === false, 'the snapshot has no control field')
    assert(!JSON.stringify(snapshot).includes('quant_is_control') && !JSON.stringify(snapshot).toLowerCase().includes('iscontrol'), 'the bundle does not carry the flag')
    const pasted = pasteEditSnapshot(db, { snapshot, targetId: 'C1', items: ALL, mode: 'keep' })
    assert(pasted.ok && flags('C1', 'C2', 'C3') === '010', 'pasting from the control channel onto C1 does not make C1 a control (and C2 stays)')
    assert(setQuantControl(db, 'C1', true).ok && flags('C1', 'C2', 'C3') === '100', 'control moved to C1')
    const snapshotC1 = captureEditSnapshot(db, 'image', 'C1')!
    assert(pasteEditSnapshot(db, { snapshot: snapshotC1, targetId: 'C3', items: ALL, mode: 'keep' }).ok && flags('C1', 'C2', 'C3') === '100', 'pasting from a control onto C3 leaves C3 unflagged')
    assert(pasteEditSnapshot(db, { snapshot: captureEditSnapshot(db, 'image', 'C3')!, targetId: 'C1', items: ALL, mode: 'keep' }).ok && flag('C1') === 1, 'pasting onto the control does not clear its flag')
    const replacement = join(files, 'replacement.png')
    await halves(replacement, 90, 30)
    const replaced = await replaceImage(db, root, { imageId: 'C1', filePath: replacement, mode: 'keep' })
    // Prompt 179 (RN-1, user decision "Rejoin the set"): the new image takes the control flag; the archived C1 gives it up
    const newC1 = replaced.ok ? replaced.newImageId : 'C1'
    assert(replaced.ok && flag(newC1) === 1 && flag('C1') === 0 && flags('C2', 'C3') === '00', 'Replace image moves the control flag to the new image')
    assert(undo(db) !== null && flag('C1') === 1 && flags('C2', 'C3') === '00', 'undo of the replace gives the flag back to C1')

    console.log('verify-quant-control-db: all checks passed')
  } finally {
    db.close()
    rmSync(root, { recursive: true, force: true })
    rmSync(files, { recursive: true, force: true })
  }
}

app.whenReady().then(() => run().then(() => app.exit(0), (error) => {
  console.error(error)
  app.exit(1)
}))
