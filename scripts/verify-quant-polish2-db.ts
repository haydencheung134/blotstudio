// Prompt 104 (§8.9.14 rev 219) — at the database level, against a real temp library with real PNGs: a multi-region paste and a
// Signal | Background conversion (both directions, with an existing Background) are each ONE undo step and leave dense Entry numbering;
// pasted regions are measured at once; and the 0-1 min-max columns come out of the results path.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-quant-polish2-db.js
import { app } from 'electron'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { redo, undo } from '../src/main/db/mutate'
import { createQuantRegion, createQuantRegions, getQuantResults, listQuantRegions, setQuantRegionRole } from '../src/main/db/quantificationRepository'
import { SCALE_REASONS } from '../src/shared/quantNormalisation'
import { nextEntryNumbers } from '../src/shared/quantPaste'
import { sha256Stream } from '../src/main/import/hash'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const W = 100
const H = 40

async function halves(path: string, left: number, right: number): Promise<void> {
  const raw = Buffer.alloc(W * H)
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) raw[y * W + x] = x < 50 ? left : right
  writeFileSync(path, await sharp(raw, { raw: { width: W, height: H, channels: 1 } }).png().toBuffer())
}

async function run(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'bs-qpolish2-'))
  mkdirSync(join(root, 'assets', 'originals'), { recursive: true })
  const db = openOrCreateProjectDatabase(root)
  try {
    const image = async (id: string): Promise<void> => {
      const path = join(root, 'assets', 'originals', `${id}.png`)
      await halves(path, 200, 100)
      db.prepare('INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES (?, NULL, ?, ?, 0, 0, ?, ?)').run(id, 'image', id, '2026-01-01', '2026-01-01')
      db.prepare(
        "INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, uploaded_at, last_edited_at) VALUES (?, 'image/png', ?, ?, ?, 1, ?, '2026-01-01', 'x')"
      ).run(id, `${id}.png`, W, H, await sha256Stream(path))
    }
    const baseline = (): number => (db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM history').get() as { n: number }).n
    const stepsSince = (id: number): number => (db.prepare('SELECT COUNT(DISTINCT command_seq) AS n FROM history WHERE id > ?').get(id) as { n: number }).n
    const rect = (x: number, y: number, width: number, height: number) => ({ x, y, width, height, rotationDeg: 0 })
    const signal = (imageId: string, x: number, y: number, w: number, h: number): string =>
      createQuantRegion(db, { imageId, role: 'signal', tool: 'rectangle', geometry: rect(x, y, w, h) }).region.id
    const background = (imageId: string): string => createQuantRegion(db, { imageId, role: 'background', tool: 'rectangle', geometry: rect(60, 0, 30, 10) }).region.id
    const numbers = (imageId: string): string =>
      listQuantRegions(db, imageId)
        .map((r) => (r.role === 'background' ? 'BG' : String(r.entry_number)))
        .join(',')

    // ---------- multi-region paste: ONE undo step, consecutive Entry numbers after the existing ones, measured at once ----------
    await image('P')
    for (let i = 0; i < 4; i += 1) signal('P', i * 10, 20, 8, 8)
    const bgP = background('P')
    assert(numbers('P') === '1,2,3,4,BG', `setup: four Signal regions and a Background: ${numbers('P')}`)
    let mark = baseline()
    const written = createQuantRegions(db, 'P', [
      { tool: 'rectangle', geometry: rect(0, 0, 20, 10) },
      { tool: 'rectangle', geometry: rect(25, 0, 20, 10) },
      { tool: 'rectangle', geometry: rect(0, 12, 20, 6) }
    ])
    assert(written.length === 3 && written.every((r) => r.role === 'signal'), 'three regions created, all Signal')
    assert(written.map((r) => r.entry_number).join() === nextEntryNumbers(4, 3).join() && written.map((r) => r.entry_number).join() === '5,6,7', `numbered 5,6,7 in the given order: ${written.map((r) => r.entry_number)}`)
    assert(stepsSince(mark) === 1, `ONE undo step for the whole paste (got ${stepsSince(mark)})`)
    assert(numbers('P') === '1,2,3,4,5,6,7,BG', `dense numbering, Background untouched: ${numbers('P')}`)
    assert(listQuantRegions(db, 'P').find((r) => r.role === 'background')?.id === bgP, 'the existing Background is the same region')
    const measured = await getQuantResults(db, root, 'P')
    const pasted = measured.filter((r) => ['5', '6', '7'].includes(r.entryLabel))
    assert(pasted.length === 3 && pasted.every((r) => r.pixelCount !== null && r.rawIntegratedDensity !== null && r.backgroundSubtractedValue !== null), 'the pasted regions are measured at once (values present in the very next results read)')
    undo(db)
    assert(numbers('P') === '1,2,3,4,BG', `ONE undo removes all three: ${numbers('P')}`)
    redo(db)
    assert(numbers('P') === '1,2,3,4,5,6,7,BG', 'redo brings them back with the same numbers')
    assert(createQuantRegions(db, 'P', []).length === 0, 'an empty paste is a no-op')
    // a paste with a copied Background in the set = a Signal at the end of the consecutive numbers (the caller sends it last)
    mark = baseline()
    createQuantRegions(db, 'P', [
      { tool: 'rectangle', geometry: rect(0, 0, 10, 10) },
      { tool: 'rectangle', geometry: rect(60, 0, 10, 10) }
    ])
    assert(numbers('P') === '1,2,3,4,5,6,7,8,9,BG' && stepsSince(mark) === 1, `a second paste continues the sequence, again ONE step: ${numbers('P')}`)

    // ---------- the Signal | Background switch converts the selected region: ONE undo step in both directions ----------
    await image('S')
    const s1 = signal('S', 0, 0, 10, 10)
    const s2 = signal('S', 12, 0, 10, 10)
    signal('S', 24, 0, 10, 10)
    const bgS = background('S')
    assert(numbers('S') === '1,2,3,BG', 'setup S')
    // Signal -> Background with an existing Background: the old Background is replaced, the rest renumber densely
    mark = baseline()
    const toBg = setQuantRegionRole(db, s2, 'background')
    assert(toBg.replacedBackgroundRegion?.id === bgS, 'the existing Background is the one replaced (one Background per channel)')
    assert(numbers('S') === '1,2,BG' && listQuantRegions(db, 'S').find((r) => r.role === 'background')?.id === s2, `converted region is the Background, survivors dense: ${numbers('S')}`)
    assert(stepsSince(mark) === 1, `the conversion with its replacement and renumbering is ONE undo step (got ${stepsSince(mark)})`)
    undo(db)
    assert(numbers('S') === '1,2,3,BG' && listQuantRegions(db, 'S').find((r) => r.role === 'background')?.id === bgS && listQuantRegions(db, 'S').find((r) => r.id === s2)?.entry_number === 2, `ONE undo restores the old Background, s2 as Signal 2 and the numbering: ${numbers('S')}`)
    redo(db)
    assert(numbers('S') === '1,2,BG', 'redo repeats it')
    undo(db)
    // Signal -> Background with NO existing Background
    await image('T')
    const t1 = signal('T', 0, 0, 10, 10)
    signal('T', 12, 0, 10, 10)
    mark = baseline()
    assert(setQuantRegionRole(db, t1, 'background').replacedBackgroundRegion === null, 'no Background existed: nothing replaced')
    assert(numbers('T') === '1,BG' && stepsSince(mark) === 1, `Signal 1 became the Background, the other renumbered to 1: ${numbers('T')}`)
    undo(db)
    assert(numbers('T') === '1,2', 'undo')
    // Background -> Signal: appended at the end of the dense sequence
    mark = baseline()
    const toSignal = setQuantRegionRole(db, bgS, 'signal')
    assert(toSignal.region.entry_number === 4 && toSignal.replacedBackgroundRegion === null, 'Background -> Signal takes the next Entry number')
    assert(numbers('S') === '1,2,3,4' && stepsSince(mark) === 1, `no Background left, dense 1..4, ONE step: ${numbers('S')}`)
    undo(db)
    assert(numbers('S') === '1,2,3,BG', 'ONE undo restores the Background')
    // converting to the kind it already is changes nothing
    mark = baseline()
    setQuantRegionRole(db, s1, 'signal')
    assert(stepsSince(mark) === 0, 'converting to the same kind writes nothing')

    // ---------- the 0-1 min-max columns come from the results path ----------
    await image('M')
    const a = signal('M', 0, 0, 20, 10)
    const b = signal('M', 0, 0, 40, 10)
    const c = signal('M', 10, 20, 20, 10)
    background('M')
    const rows = await getQuantResults(db, root, 'M')
    const byId = new Map(rows.map((r) => [r.regionId, r]))
    const bs = (id: string): number | null => byId.get(id)?.backgroundSubtractedValue ?? null
    assert(bs(a) !== null && bs(b) !== null && bs(c) !== null && bs(b)! > bs(a)!, 'setup: B has the largest Background Subtracted Value')
    assert(byId.get(a)!.scaled?.backgroundSubtracted === 0 && byId.get(b)!.scaled?.backgroundSubtracted === 1 && byId.get(c)!.scaled?.backgroundSubtracted === 0, `Scaled BS: min -> 0, max -> 1: ${rows.map((r) => r.scaled?.backgroundSubtracted)}`)
    const bgRow = rows.find((r) => r.role === 'background')!
    assert(bgRow.scaled?.backgroundSubtracted === null, 'the Background row has no scaled value')
    assert(rows.every((r) => r.scaled?.normalised === null), 'no loading control: no scaled normalised values')
    // one value
    await image('O')
    signal('O', 0, 0, 20, 10)
    background('O')
    const one = (await getQuantResults(db, root, 'O')).find((r) => r.role === 'signal')!
    assert(one.scaled?.backgroundSubtracted === null && one.scaled?.backgroundSubtractedReason === SCALE_REASONS.needTwo, 'one value: em dash with Need at least two values')
    // all equal
    await image('E')
    signal('E', 0, 0, 20, 10)
    signal('E', 0, 20, 20, 10)
    background('E')
    const equal = (await getQuantResults(db, root, 'E')).filter((r) => r.role === 'signal')
    assert(equal.every((r) => r.scaled?.backgroundSubtracted === null && r.scaled?.backgroundSubtractedReason === SCALE_REASONS.allEqual), 'equal values: em dash with All values are equal on every row')
    // no Background: no values at all, and no reason pretending otherwise
    await image('N')
    signal('N', 0, 0, 20, 10)
    signal('N', 0, 20, 30, 10)
    const noBg = (await getQuantResults(db, root, 'N')).filter((r) => r.role === 'signal')
    assert(noBg.every((r) => r.backgroundSubtractedValue === null && r.scaled?.backgroundSubtracted === null && r.scaled?.backgroundSubtractedReason === null), 'rows with no value stay a plain em dash (no hover)')

    console.log('verify-quant-polish2-db: all checks passed')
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
