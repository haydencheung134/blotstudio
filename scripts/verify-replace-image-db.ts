// §8.3.4.2 — Replace image against a real temp library (real files, real renditions, real history).
// Prompt 162 (RI-1..RI-4): schema v30 on a v29 copy and a fresh library, the scope refusals main-side, and the pure target / note helpers (kept).
// Prompt 179 (RN-1..RN-9): Replace makes a NEW image in the old one's place and bins the old one, in ONE undo step - the round trip (tree position, tags,
// slot, the new name; the figure shows the new picture over the same area; cells, band labels, charts and loading-control links re-pointed), undo / redo,
// keep / scale (and a v30 library's stored frame), a set channel rejoining its set, the locked-figure refusal (shown and charted), a change during the awaits,
// injected failures, the prepared file reused, and no `image_replacements` write. The per-Replace legacy rename / versioned-original checks are retired.
// Runs under Electron like the other DB scripts:
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-replace-image-db.js
import { app } from 'electron'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { lockFigurePanel, unlockFigurePanel } from '../src/main/db/figurePanelRepository'
import { getDisplayImageDataUrl, updateDisplay } from '../src/main/db/imageRepository'
import { redo, undo } from '../src/main/db/mutate'
import { analyseReplacement, REPLACE_CHANGED_MEANWHILE, replaceImage, replacePrepareRunCount, replaceStatus } from '../src/main/db/replaceImageRepository'
import { readShownCropCell } from '../src/main/db/cropCellModel'
import { SCHEMA_VERSION } from '../src/main/db/schema'
import { REPLACE_ONE_CHANNEL, REPLACE_REIMPORT_SCAN, replacementDateText, replacementNoteText, replacementTooltipText, replaceTargetOf } from '../src/shared/replaceRecord'
import { deriveInitialFrame } from '../src/shared/figureCellFrame'
import { generateRenditions } from '../src/main/import/generateRenditions'
import { sha256Stream } from '../src/main/import/hash'
import { registerOriginalsSweep, sweepUnreachableOriginals } from '../src/main/storage/originalsSweep'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const rectJson = (x: number, y: number, w: number, h: number): string => JSON.stringify({ x, y, width: w, height: h, rotationDeg: 0 })
const RED = { r: 220, g: 20, b: 20 }
const GREEN = { r: 20, g: 220, b: 20 }
const BLUE = { r: 20, g: 20, b: 220 }
const ORANGE = { r: 230, g: 140, b: 10 }

async function makePng(path: string, width: number, height: number, colour: { r: number; g: number; b: number }, noise = 0): Promise<void> {
  // `noise` makes otherwise identical solid files hash differently.
  const buffer = await sharp({ create: { width, height, channels: 3, background: colour } })
    .png()
    .toBuffer()
  writeFileSync(path, buffer)
  if (noise) writeFileSync(path, Buffer.concat([buffer, Buffer.alloc(noise)]))
}

async function dominant(dataUrl: string): Promise<'red' | 'green' | 'blue' | 'orange'> {
  const buffer = Buffer.from(dataUrl.split(',')[1], 'base64')
  const { channels } = await sharp(buffer).stats()
  const [r, g, b] = channels.map((c) => c.mean)
  if (r > 150 && g > 90 && b < 80) return 'orange'
  if (r > g && r > b) return 'red'
  return g > b ? 'green' : 'blue'
}

function listAll(dir: string): string[] {
  if (!existsSync(dir)) return []
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...listAll(full).map((child) => `${name}/${child}`), `${name}/`)
    else out.push(name)
  }
  return out.sort()
}

function verifyV30Migration(): void {
  const mroot = mkdtempSync(join(tmpdir(), 'bs-179-replace-v30-'))
  try {
    const hasTable = (d: ReturnType<typeof openOrCreateProjectDatabase>): boolean => d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'image_replacements'").get() !== undefined
    const hasIndex = (d: ReturnType<typeof openOrCreateProjectDatabase>): boolean => d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_image_replacements_image'").get() !== undefined
    const version = (d: ReturnType<typeof openOrCreateProjectDatabase>): number => d.pragma('user_version', { simple: true }) as number
    let m = openOrCreateProjectDatabase(mroot)
    assert(SCHEMA_VERSION >= 30 && version(m) === SCHEMA_VERSION && hasTable(m) && hasIndex(m), 'v30: a fresh library has image_replacements + its index at the current version (31 since Prompt 177)')
    m.prepare("INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES ('I1', NULL, 'image', 'one', 0, 0, 'x', 'x')").run()
    m.prepare("INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, uploaded_at, last_edited_at) VALUES ('I1', 'image/png', 'a.png', 10, 10, 1, 'h', 'x', 'x')").run()
    m.exec('DROP TABLE image_replacements') // make it a v29 library (the index goes with the table)
    m.pragma('user_version = 29')
    const before = JSON.stringify([m.prepare('SELECT * FROM images').all(), m.prepare('SELECT * FROM filesystem_items').all()])
    m.close()
    m = openOrCreateProjectDatabase(mroot)
    assert(version(m) === SCHEMA_VERSION && hasTable(m) && hasIndex(m), 'v30: a v29 copy gets the table + index and version 30 on open')
    assert(JSON.stringify([m.prepare('SELECT * FROM images').all(), m.prepare('SELECT * FROM filesystem_items').all()]) === before, 'v30: existing rows untouched')
    const cols = (m.prepare('PRAGMA table_info(image_replacements)').all() as Array<{ name: string }>).map((c) => c.name).join(',')
    assert(cols === 'id,image_id,replaced_at,old_file_name,old_sha256,old_size_bytes,old_width,old_height,new_file_name,new_sha256,new_size_bytes,new_width,new_height,positions,clamped_count', `v30: the RI-1 columns (${cols})`)
    let badPositions = false
    try {
      m.prepare("INSERT INTO image_replacements (id, image_id, replaced_at, positions) VALUES ('r1', 'I1', 'x', 'moved')").run()
    } catch {
      badPositions = true
    }
    assert(badPositions, "v30: positions is CHECKed ('kept' / 'scaled')")
    let badImage = false
    try {
      m.prepare("INSERT INTO image_replacements (id, image_id, replaced_at, positions) VALUES ('r2', 'nope', 'x', 'kept')").run()
    } catch {
      badImage = true
    }
    assert(badImage, 'v30: image_id references images (foreign keys on)')
    m.close()
    m = openOrCreateProjectDatabase(mroot)
    assert(version(m) === SCHEMA_VERSION && hasTable(m) && hasIndex(m) && (m.prepare('SELECT COUNT(*) AS n FROM image_replacements').get() as { n: number }).n === 0, 'v30: opening again is idempotent')
    m.close()
  } finally {
    rmSync(mroot, { recursive: true, force: true })
  }
}

function verifyPureHelpers(): void {
  const members = [
    { id: 'c1', channel_slot: 'C1' },
    { id: 'c2', channel_slot: 'C2' }
  ]
  assert(replaceTargetOf({ kind: 'image', imageId: 'x' }).imageId === 'x', 'RI-4 UI: a lone image is its own target')
  const all = replaceTargetOf({ kind: 'set', target: new Set(), members })
  assert(all.imageId === null && all.refusal === REPLACE_ONE_CHANNEL, 'RI-4 UI: `All` with two channels -> disabled, "Select one channel to replace"')
  const both = replaceTargetOf({ kind: 'set', target: new Set(['c1', 'c2']), members })
  assert(both.imageId === null && both.refusal === REPLACE_ONE_CHANNEL, 'RI-4 UI: two channels targeted -> disabled (today it replaced the first)')
  assert(replaceTargetOf({ kind: 'set', target: new Set(['c2']), members }).imageId === 'c2', 'RI-4 UI: one channel targeted -> that channel')
  assert(replaceTargetOf({ kind: 'set', target: new Set(), members: [{ id: 'c1', channel_slot: 'C1' }] }).imageId === 'c1', 'RI-4 UI: `All` in a one-channel set = that one channel')
  const r = (at: string, oldName: string, newName: string, positions: 'kept' | 'scaled', clampedCount = 0) => ({
    id: at, replacedAt: at, oldFileName: oldName, oldSha256: '0123456789abcdef'.repeat(4), oldSizeBytes: 1, oldWidth: 1, oldHeight: 1,
    newFileName: newName, newSha256: 'fedcba9876543210'.repeat(4), newSizeBytes: 1, newWidth: 1, newHeight: 1, positions, clampedCount
  })
  const recs = [r('2026-12-01T12:00:00.000Z', 'blot_07.tif', 'blot_07_rescan.tif', 'kept'), r('2026-12-05T12:00:00.000Z', 'blot_07_rescan.tif', 'blot_07_v3.tif', 'scaled', 2)]
  assert(replacementNoteText([]) === null, 'RI-2: no records -> no line')
  assert(replacementNoteText(recs) === `File replaced ${replacementDateText(recs[1].replacedAt)} (was blot_07_rescan.tif)`, `RI-2: the line names the LATEST record (${replacementNoteText(recs)})`)
  const tip = replacementTooltipText(recs).split('\n')
  assert(tip.length === 2 && tip[0].includes('blot_07_rescan.tif -> blot_07_v3.tif') && tip[0].includes('(0123456789ab -> fedcba987654)') && tip[0].includes('positions scaled, 2 clamped') && tip[1].includes('positions kept'), `RI-2: tooltip = every record newest first, 12-hex hashes (${tip.join(' | ')})`)
}

async function run(): Promise<void> {
  verifyV30Migration()
  verifyPureHelpers()
  const root = mkdtempSync(join(tmpdir(), 'bs-179-replace-'))
  const files = mkdtempSync(join(tmpdir(), 'bs-179-replace-src-'))
  mkdirSync(join(root, 'assets', 'originals'), { recursive: true })
  let db = openOrCreateProjectDatabase(root)
  registerOriginalsSweep(db, root)
  try {
    const STAMP = '2026-01-01T00:00:00.000Z'
    const assets = join(root, 'assets')
    const originals = join(assets, 'originals')
    const count = (sql: string, ...args: unknown[]): number => (db.prepare(sql).get(...args) as { n: number }).n
    const rows = <T,>(sql: string, ...args: unknown[]): T[] => db.prepare(sql).all(...args) as T[]
    const one = <T,>(sql: string, ...args: unknown[]): T => db.prepare(sql).get(...args) as T
    const steps = (): number => count('SELECT COUNT(DISTINCT command_seq) AS n FROM history')
    const recordCount = (): number => count('SELECT COUNT(*) AS n FROM image_replacements')
    const state = (): string =>
      JSON.stringify([
        rows('SELECT * FROM images ORDER BY id'),
        rows('SELECT * FROM filesystem_items ORDER BY id'),
        rows('SELECT * FROM annotations ORDER BY id'),
        rows('SELECT * FROM mw_marks ORDER BY id'),
        rows('SELECT * FROM quantification_regions ORDER BY id'),
        rows('SELECT * FROM figure_cells ORDER BY id'),
        rows('SELECT * FROM panel_shapes ORDER BY id'),
        rows('SELECT * FROM filesystem_image_tags ORDER BY image_id, tag_id'),
        rows('SELECT * FROM annotation_hidden_channels ORDER BY annotation_id, image_id'),
        rows('SELECT * FROM image_replacements ORDER BY id')
      ])
    const display = async (id: string): Promise<string> => dominant(await getDisplayImageDataUrl(db, root, id))
    const item = (id: string, type: string, name: string, parentId: string | null = null, sortOrder = 0): void => {
      db.prepare('INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES (?, ?, ?, ?, 0, ?, ?, ?)').run(id, parentId, type, name, sortOrder, STAMP, STAMP)
    }
    // An imported-style image: assets/originals/<id>.png + its renditions, an 8-bit row with a display window.
    const image = async (id: string, name: string, w: number, h: number, colour: { r: number; g: number; b: number }, opts: { parentId?: string; sortOrder?: number; setId?: string; slot?: string } = {}): Promise<void> => {
      const path = join(originals, `${id}.png`)
      await makePng(path, w, h, colour)
      await generateRenditions(path, root, id)
      item(id, 'image', name, opts.parentId ?? null, opts.sortOrder ?? 0)
      db.prepare(
        `INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, gamma, contrast, brightness, inverted, orientation, uploaded_at,
                             last_edited_at, pixel_format, display_min, display_max, display_gamma, image_set_id, channel_slot)
         VALUES (?, 'image/png', ?, ?, ?, ?, ?, 1, 1, 1, 0, 0, ?, ?, 'uchar', 0, 255, 1, ?, ?)`
      ).run(id, `${name}.png`, w, h, statSync(path).size, await sha256Stream(path), STAMP, STAMP, opts.setId ?? null, opts.slot ?? null)
    }
    const crop = (id: string, imageId: string, geometry: string, linkedGroupId: string | null = null, loadingControlOf: string | null = null): void => {
      db.prepare(
        `INSERT INTO annotations (id, image_id, name, entry_name, protein_name, tool, geometry_json, is_loading_control, is_locked, notes, is_orphaned, created_at, last_edited_at,
                                  linked_group_id, linked_loading_control_id)
         VALUES (?, ?, '', ?, '', 'rectangle', ?, 0, 0, '', 0, 'x', 'x', ?, ?)`
      ).run(id, imageId, id, geometry, linkedGroupId, loadingControlOf)
    }
    const panel = (id: string, name: string): void => {
      item(id, 'figurePanel', name)
      db.prepare("INSERT INTO figure_panels (id, column_count, column_widths_json) VALUES (?, 1, '[100]')").run(id)
    }
    const figureRow = (id: string, panelId: string, order = 0): void => {
      db.prepare('INSERT INTO figure_rows (id, panel_id, row_order) VALUES (?, ?, ?)').run(id, panelId, order)
    }
    const cropCell = (id: string, rowId: string, annotationId: string): void => {
      const a = one<{ geometry_json: string }>('SELECT geometry_json FROM annotations WHERE id = ?', annotationId)
      const frame = deriveInitialFrame('rectangle', JSON.parse(a.geometry_json) as Parameters<typeof deriveInitialFrame>[1])
      db.prepare("INSERT INTO figure_cells (id, row_id, column_start, content_type, crop_annotation_id, crop_frame_json, frame_height_px) VALUES (?, ?, 0, 'crop', ?, ?, 20)").run(id, rowId, annotationId, JSON.stringify(frame))
    }
    const chart = (id: string, panelId: string, chartJson: Record<string, unknown>): void => {
      db.prepare("INSERT INTO panel_shapes (id, panel_id, shape_type, x, y, width, height, style_json, created_at) VALUES (?, ?, 'chart', 0, 0, 100, 80, ?, ?)").run(id, panelId, JSON.stringify({ chart: chartJson }), STAMP)
    }
    const source = async (name: string, w: number, h: number, colour: { r: number; g: number; b: number }, noise = 0): Promise<string> => {
      const path = join(files, name)
      await makePng(path, w, h, colour, noise)
      return path
    }
    const live = (id: string): boolean => one<{ a: number }>('SELECT is_archived AS a FROM filesystem_items WHERE id = ?', id).a === 0
    const copyOn = (imageId: string, entryName: string): string | undefined => one<{ id: string } | undefined>('SELECT id FROM annotations WHERE image_id = ? AND entry_name = ?', imageId, entryName)?.id
    const shownFrame = (cellId: string): string | null => readShownCropCell(db, cellId)?.crop_frame_json ?? null
    const cellCrop = (cellId: string): string | null => one<{ c: string | null }>('SELECT crop_annotation_id AS c FROM figure_cells WHERE id = ?', cellId).c
    type ChartJson = { sourceImageId: string; regionIds: string[]; snapshot: { bars: Array<{ regionId: string }> } }
    const chartOf = (id: string): ChartJson => (JSON.parse(one<{ s: string }>('SELECT style_json AS s FROM panel_shapes WHERE id = ?', id).s) as { chart: ChartJson }).chart

    // --- library: A (400x300 red, in folder F at position 3, tagged) with two crops, a mark and two regions; figure P shows crop a1, binds a band label to
    // it and charts region q1; crop z1 on image Z uses a2 as its loading control -----------------------------------------------------------------------
    item('F', 'folder', 'Blots')
    await image('A', 'blot_A', 400, 300, RED, { parentId: 'F', sortOrder: 3 })
    db.prepare("UPDATE images SET resolution_x = 4, resolution_y = 4, resolution_units = 'px_per_unit', resolution_unit_name = 'µm', display_min = 10, display_max = 200, display_gamma = 1.4 WHERE id = 'A'").run()
    db.prepare("INSERT INTO tags (id, name) VALUES ('t1', 'treated')").run()
    db.prepare("INSERT INTO filesystem_image_tags (image_id, tag_id) VALUES ('A', 't1')").run()
    crop('a1', 'A', rectJson(300, 100, 90, 60))
    crop('a2', 'A', rectJson(20, 20, 50, 30))
    db.prepare("UPDATE annotations SET is_loading_control = 1 WHERE id = 'a2'").run()
    db.prepare("INSERT INTO mw_marks (id, image_id, position_x, position_y, value_kda, label_offset_x, label_offset_y, auto_attach) VALUES ('m1', 'A', 300, 200, 55, 10, -5, 1)").run()
    const region = db.prepare(
      'INSERT INTO quantification_regions (id, image_id, role, tool, geometry_json, entry_number, created_at, last_edited_at, raw_integrated_density, pixel_count, mean_per_pixel, results_stale) VALUES (?, ?, ?, \'rectangle\', ?, ?, \'x\', \'x\', 1.0, 100, 0.5, 0)'
    )
    region.run('q1', 'A', 'signal', rectJson(100, 100, 100, 100), 1)
    region.run('qbg', 'A', 'background', rectJson(0, 0, 50, 50), null)
    await image('Z', 'other_blot', 400, 300, BLUE)
    crop('z1', 'Z', rectJson(10, 10, 50, 20), null, 'a2')
    panel('P', 'Open figure')
    figureRow('P-r1', 'P', 0)
    figureRow('P-r2', 'P', 1)
    cropCell('c1', 'P-r1', 'a1')
    db.prepare("INSERT INTO figure_cells (id, row_id, column_start, content_type, text_value) VALUES ('lbl', 'P-r2', 0, 'text', ?)").run(JSON.stringify({ valueType: 'bandAnnotation', version: 2, annotationId: 'a1', sideRelativeToImage: 'left' }))
    chart('ch', 'P', { sourceImageId: 'A', regionIds: ['q1'], snapshot: { bars: [{ regionId: 'q1', value: 1 }] } })
    assert((await display('A')) === 'red', 'before: A shows its own (red) picture')
    const frameBefore = shownFrame('c1')
    assert(frameBefore !== null, 'the figure shows crop a1')

    // --- analysis: nothing written; the prepared file is reused by the replace (RN-9 (2)) ------------------------------------------------------------
    const green = await source('green.png', 400, 300, GREEN)
    const stepsBeforeAnalysis = steps()
    const filesBeforeAnalysis = listAll(assets)
    const runs0 = replacePrepareRunCount()
    const analysis = await analyseReplacement(db, root, 'A', green)
    assert(analysis.ok && analysis.cropCount === 2 && analysis.lockedRefusal === null && analysis.lockedFigures.length === 0, `analysis ok: 2 crops, no locked figure (${JSON.stringify(analysis).slice(0, 160)})`)
    assert(analysis.current.fileName === 'blot_A.png' && analysis.next.fileName === 'green.png' && !analysis.sizeDiffers && !analysis.sameFile, 'current vs new facts')
    assert(steps() === stepsBeforeAnalysis && JSON.stringify(listAll(assets)) === JSON.stringify(filesBeforeAnalysis), 'analysis writes nothing (no history, no files)')
    assert(replacePrepareRunCount() === runs0 + 1, 'the analysis hashed / decoded the new file once')
    const sameResult = await replaceImage(db, root, { imageId: 'A', filePath: join(originals, 'A.png'), mode: 'keep' })
    assert(!sameResult.ok && /same file/i.test(sameResult.reason) && steps() === stepsBeforeAnalysis, "the image's own file: refused, nothing written")
    const bad = join(files, 'notes.txt')
    writeFileSync(bad, 'hello')
    const badAnalysis = await analyseReplacement(db, root, 'A', bad)
    assert(!badAnalysis.ok && badAnalysis.reason === 'Unsupported file type.', 'unsupported file type rejected by the import signature check')

    // --- RN-1..RN-3: the round trip ---------------------------------------------------------------------------------------------------------------
    const stateBefore = state()
    const hashA = one<{ h: string }>("SELECT content_hash AS h FROM images WHERE id = 'A'").h
    const figureEditedBefore = one<{ t: string }>("SELECT last_edited_at AS t FROM filesystem_items WHERE id = 'P'").t
    const stepsBefore = steps()
    const runs1 = replacePrepareRunCount()
    const result = await replaceImage(db, root, { imageId: 'A', filePath: green, mode: 'keep' })
    assert(result.ok, `replace ok: ${JSON.stringify(result)}`)
    const newId = result.newImageId
    assert(replacePrepareRunCount() === runs1, "RN-9 (2): the replace reused the analysis's prepared file (no second hash / decode)")
    assert(steps() === stepsBefore + 1, 'RN-1: ONE history step')
    assert(newId !== 'A' && !live('A') && live(newId), 'RN-1 (4): a NEW image; the old one is in the Recycle Bin')
    assert(one<{ h: string }>("SELECT content_hash AS h FROM images WHERE id = 'A'").h === hashA, 'the old image row keeps its own file')
    const fsNew = one<{ parent_id: string | null; sort_order: number; name: string; type: string }>('SELECT parent_id, sort_order, name, type FROM filesystem_items WHERE id = ?', newId)
    assert(fsNew.parent_id === 'F' && fsNew.sort_order === 3 && fsNew.type === 'image', `RN-3: the new image takes the old one's folder and position (${JSON.stringify(fsNew)})`)
    assert(fsNew.name === 'green.png', `RN-3: its name is the NEW file name (${fsNew.name})`)
    const rowNew = one<{ original_filename: string; content_hash: string; display_min: number; display_max: number; display_gamma: number; resolution_x: number; pixel_width: number }>('SELECT * FROM images WHERE id = ?', newId)
    assert(rowNew.original_filename === 'green.png' && rowNew.content_hash === (await sha256Stream(green)) && rowNew.pixel_width === 400, 'the new row describes the new file')
    assert(
      rowNew.display_min === 10 && rowNew.display_max === 200 && rowNew.display_gamma === 1.4 && rowNew.resolution_x === 4,
      `RN-1 (2): adjustments and resolution pasted (${rowNew.display_min}/${rowNew.display_max}/${rowNew.display_gamma}, ${rowNew.resolution_x})`
    )
    assert(count('SELECT COUNT(*) AS n FROM filesystem_image_tags WHERE image_id = ? AND tag_id = ?', newId, 't1') === 1, 'RN-3: the tags follow')
    const a1New = copyOn(newId, 'a1')
    const a2New = copyOn(newId, 'a2')
    assert(a1New && a2New && count('SELECT COUNT(*) AS n FROM annotations WHERE image_id = ?', newId) === 2, 'RN-1 (2): both crops pasted, keeping their entry names')
    assert(one<{ g: string }>('SELECT geometry_json AS g FROM annotations WHERE id = ?', a1New).g === rectJson(300, 100, 90, 60), 'same size: the pasted crop has the same geometry')
    assert(count('SELECT COUNT(*) AS n FROM annotations WHERE image_id = ?', 'A') === 2, 'the old image keeps its own crops (in the Recycle Bin with it)')
    assert(count('SELECT COUNT(*) AS n FROM mw_marks WHERE image_id = ?', newId) === 1 && count('SELECT COUNT(*) AS n FROM quantification_regions WHERE image_id = ?', newId) === 2, 'MW mark and both regions pasted')
    assert(cellCrop('c1') === a1New && shownFrame('c1') === frameBefore, 'RN-1 (3): the figure cell shows the pasted crop over the SAME area')
    const label = JSON.parse(one<{ t: string }>("SELECT text_value AS t FROM figure_cells WHERE id = 'lbl'").t) as { annotationId: string }
    assert(label.annotationId === a1New, 'RN-1 (3): the band label follows the crop')
    assert(one<{ lc: string }>("SELECT linked_loading_control_id AS lc FROM annotations WHERE id = 'z1'").lc === a2New, "RN-1 (3): another crop's loading-control link moves to the copy (user decision \"Re-point\")")
    const q1New = one<{ id: string }>("SELECT id FROM quantification_regions WHERE image_id = ? AND role = 'signal'", newId).id
    const ch = chartOf('ch')
    assert(ch.sourceImageId === newId && ch.regionIds[0] === q1New && ch.snapshot.bars[0].regionId === q1New, `the chart follows the new image and its pasted region (user decision "Follow") (${JSON.stringify(ch)})`)
    assert(one<{ t: string }>("SELECT last_edited_at AS t FROM filesystem_items WHERE id = 'P'").t > figureEditedBefore, "the figure's Date Edited advanced")
    assert(recordCount() === 0, 'RN-4: no image_replacements row is written')
    assert((await display(newId)) === 'green' && (await display('A')) === 'red', 'the new image shows the new picture; the binned one keeps its own')
    assert(readdirSync(originals).some((n) => n.includes(`${newId}.`)), 'import naming unchanged: the new original is stored under the new image id')
    assert(replaceStatus(db, root, newId).refusal === null && replaceStatus(db, root, newId).records.length === 0, 'the new image is replaceable and carries no record')
    const stateAfter = state()

    // --- RN-2: undo / redo ------------------------------------------------------------------------------------------------------------------------
    assert(undo(db) !== null && state() === stateBefore, 'RN-2: ONE undo restores everything exactly (old image live, new one gone, cells, label, chart, link, dates)')
    assert(live('A') && (await display('A')) === 'red' && shownFrame('c1') === frameBefore && cellCrop('c1') === 'a1', 'after undo: A is back and the figure shows a1 again')
    assert(readdirSync(originals).some((n) => n.includes(`${newId}.`)) && sweepUnreachableOriginals(db, root).deleted.length === 0, 'the new file stays on disk for redo (the sweep touches nothing)')
    assert(redo(db) !== null && state() === stateAfter, 'redo restores the replaced state exactly')
    assert((await display(newId)) === 'green', 'after redo: the new picture')
    assert(undo(db) !== null && state() === stateBefore, 'undone again for the next scenarios')

    // --- different size: keep (clamped) and scale (in a v30 library the stored frame is what the figure shows) -----------------------------------------
    const blue = await source('blue.png', 200, 150, BLUE)
    const sized = await analyseReplacement(db, root, 'A', blue)
    assert(
      sized.ok && sized.sizeDiffers && sized.canScale && sized.clamp.keep.crops === 1 && sized.clamp.keep.marks === 1 && sized.clamp.keep.regions === 1 && sized.clamp.keep.frames === 1,
      `keep clamp counts (${sized.ok ? JSON.stringify(sized.clamp) : ''})`
    )
    const keep = await replaceImage(db, root, { imageId: 'A', filePath: blue, mode: 'keep' })
    assert(keep.ok && !keep.scaled && keep.moved.crops === 1 && keep.moved.marks === 1 && keep.moved.regions === 1 && keep.moved.frames === 1, `keep result: ${JSON.stringify(keep)}`)
    const keepCopy = JSON.parse(one<{ g: string }>('SELECT geometry_json AS g FROM annotations WHERE id = ?', copyOn(keep.newImageId, 'a1')).g) as { x: number; y: number; width: number; height: number }
    assert(keepCopy.x + keepCopy.width <= 200 && keepCopy.y + keepCopy.height <= 150 && keepCopy.width === 90, 'keep: the pasted crop is clamped inside the new image, never resized')
    assert(undo(db) !== null && state() === stateBefore, 'keep: one undo restores everything')

    db.pragma('user_version = 30') // a v30 (blocked) library: Replace is not refused there; its cells keep their own stored frames
    const scaled = await replaceImage(db, root, { imageId: 'A', filePath: blue, mode: 'scale' })
    assert(scaled.ok && scaled.scaled, 'scale result (v30 library)')
    assert(one<{ g: string }>('SELECT geometry_json AS g FROM annotations WHERE id = ?', copyOn(scaled.newImageId, 'a1')).g === rectJson(150, 50, 45, 30), 'scale: the pasted crop is scaled by the uniform factor')
    type Frame = { leftEdgeCenter: { x: number; y: number }; rightEdgeCenter: { x: number; y: number } }
    const f0 = JSON.parse(frameBefore) as Frame
    const f1 = JSON.parse(shownFrame('c1') ?? 'null') as Frame
    assert(
      f1.leftEdgeCenter.x === f0.leftEdgeCenter.x / 2 && f1.leftEdgeCenter.y === f0.leftEdgeCenter.y / 2 && f1.rightEdgeCenter.x === f0.rightEdgeCenter.x / 2 && f1.rightEdgeCenter.y === f0.rightEdgeCenter.y / 2,
      `v30: the stored frame is scaled with the crop, so the figure shows the same area (${JSON.stringify(f1)})`
    )
    const scaledMark = one<{ position_x: number; position_y: number; label_offset_x: number }>('SELECT position_x, position_y, label_offset_x FROM mw_marks WHERE image_id = ?', scaled.newImageId)
    assert(scaledMark.position_x === 150 && scaledMark.position_y === 100 && scaledMark.label_offset_x === 5, 'scale: the pasted mark and its label offset are scaled')
    assert(undo(db) !== null && state() === stateBefore, 'scale: one undo restores everything')
    db.pragma(`user_version = ${SCHEMA_VERSION}`)

    // --- a set channel rejoins its set (user decision "Rejoin the set") --------------------------------------------------------------------------------
    item('S', 'imageSet', 'Set S')
    await image('S1', 'set_c1', 400, 300, RED, { setId: 'S', slot: 'C1' })
    await image('S2', 'set_c2', 400, 300, BLUE, { setId: 'S', slot: 'C2' })
    db.prepare("UPDATE images SET quant_is_control = 1, channel_title = 'Actin', channel_color = '#00ff00' WHERE id = 'S1'").run()
    crop('s1c', 'S1', rectJson(10, 10, 40, 20), 'G1')
    crop('s2c', 'S2', rectJson(10, 10, 40, 20), 'G1')
    db.prepare("INSERT INTO annotation_hidden_channels (annotation_id, image_id) VALUES ('s2c', 'S1'), ('s1c', 'S1')").run()
    const setBefore = state()
    const sNew = await source('set_new.png', 400, 300, GREEN, 3)
    const setResult = await replaceImage(db, root, { imageId: 'S1', filePath: sNew, mode: 'keep' })
    assert(setResult.ok, `set channel replaced (${setResult.ok ? '' : setResult.reason})`)
    const n1 = setResult.newImageId
    const n1Row = one<{ image_set_id: string; channel_slot: string; quant_is_control: number; channel_title: string; channel_color: string }>('SELECT * FROM images WHERE id = ?', n1)
    assert(n1Row.image_set_id === 'S' && n1Row.channel_slot === 'C1' && n1Row.channel_title === 'Actin' && n1Row.channel_color === '#00ff00', 'RN-3: the new image takes the channel slot and appearance')
    assert(n1Row.quant_is_control === 1 && one<{ c: number }>("SELECT quant_is_control AS c FROM images WHERE id = 'S1'").c === 0, 'the control flag moves to the new channel')
    assert(one<{ s: string }>("SELECT channel_slot AS s FROM images WHERE id = 'S2'").s === 'C2' && live('S2'), 'the other channel is untouched (no renumbering)')
    const s1cNew = copyOn(n1, 's1c')
    assert(
      s1cNew !== undefined && one<{ g: string | null }>('SELECT linked_group_id AS g FROM annotations WHERE id = ?', s1cNew).g === 'G1' && one<{ g: string | null }>("SELECT linked_group_id AS g FROM annotations WHERE id = 's1c'").g === null,
      'the pasted crop joins the linked group; the old one leaves it'
    )
    const hiddenOn = (annotationId: string, imageId: string): number => count('SELECT COUNT(*) AS n FROM annotation_hidden_channels WHERE annotation_id = ? AND image_id = ?', annotationId, imageId)
    assert(hiddenOn('s2c', n1) === 1 && hiddenOn(s1cNew, n1) === 1, 'the hidden-on-channel rows move to the new channel')
    const setAfter = state()
    assert(undo(db) !== null && state() === setBefore, 'set: one undo restores the channel, its flag, its group and its hidden rows')
    assert(redo(db) !== null && state() === setAfter, 'set: redo')
    assert(undo(db) !== null, 'set: undone')

    // --- RN-7: a locked figure that shows or charts the image refuses it ------------------------------------------------------------------------------
    await image('L', 'locked_blot', 400, 300, RED)
    crop('l1', 'L', rectJson(10, 10, 40, 20))
    panel('LP', 'Fig 2')
    figureRow('LP-r', 'LP')
    cropCell('lc1', 'LP-r', 'l1')
    await image('CH', 'charted_blot', 400, 300, RED)
    panel('CP', 'Chart fig')
    chart('cc', 'CP', { sourceImageId: 'CH' })
    assert(lockFigurePanel(db, 'LP').ok && lockFigurePanel(db, 'CP').ok, 'figures locked')
    const lockedAnalysis = await analyseReplacement(db, root, 'L', green)
    assert(lockedAnalysis.ok && lockedAnalysis.lockedRefusal === 'Unlock "Fig 2" first', `the analysis carries the refusal (${lockedAnalysis.ok ? lockedAnalysis.lockedRefusal : lockedAnalysis.reason})`)
    const refusedLocked = async (id: string, why: string): Promise<void> => {
      const filesBefore = JSON.stringify(listAll(assets))
      const s0 = steps()
      const r = await replaceImage(db, root, { imageId: id, filePath: green, mode: 'keep' })
      assert(!r.ok && r.reason === why && steps() === s0 && JSON.stringify(listAll(assets)) === filesBefore && live(id), `RN-7: ${id} refused with "${why}", nothing written (${r.ok ? 'ok' : r.reason})`)
    }
    await refusedLocked('L', 'Unlock "Fig 2" first')
    await refusedLocked('CH', 'Unlock "Chart fig" first')
    panel('LP3', 'Fig 3')
    figureRow('LP3-r', 'LP3')
    cropCell('lc3', 'LP3-r', 'l1')
    assert(lockFigurePanel(db, 'LP3').ok, 'a second locked figure')
    await refusedLocked('L', 'Unlock "Fig 2" and 1 more first')

    // --- RN-9 (1): a change during the awaits stops the write ------------------------------------------------------------------------------------------
    const orange = await source('orange.png', 400, 300, ORANGE)
    const meanwhile = async (what: string, change: () => void): Promise<void> => {
      const filesBefore = JSON.stringify(listAll(assets))
      const imagesBefore = count('SELECT COUNT(*) AS n FROM images')
      const r = await replaceImage(db, root, { imageId: 'A', filePath: orange, mode: 'keep' }, { duringAwait: change })
      assert(!r.ok && r.reason === REPLACE_CHANGED_MEANWHILE, `${what}: "${r.ok ? 'ok' : r.reason}"`)
      assert(count('SELECT COUNT(*) AS n FROM images') === imagesBefore && live('A') && JSON.stringify(listAll(assets)) === filesBefore, `${what}: no new image; the new file's original and renditions removed`)
    }
    const beforeMeanwhile = state()
    await meanwhile('the display edited meanwhile', () => updateDisplay(db, 'A', { min: 20, max: 200, gamma: 1.4 }))
    assert(undo(db) !== null && state() === beforeMeanwhile, 'the display edit undone')
    await meanwhile('a crop moved meanwhile', () => db.prepare("UPDATE annotations SET geometry_json = ? WHERE id = 'a2'").run(rectJson(22, 20, 50, 30)))
    db.prepare("UPDATE annotations SET geometry_json = ? WHERE id = 'a2'").run(rectJson(20, 20, 50, 30))
    await meanwhile('the figure locked meanwhile', () => {
      lockFigurePanel(db, 'P')
    })
    assert(unlockFigurePanel(db, 'P').ok, 'P unlocked again')

    // --- injected failures: nothing changes, no stray files ---------------------------------------------------------------------------------------------
    for (const failAt of ['after-import', 'in-mutation'] as const) {
      const filesBefore = JSON.stringify(listAll(assets))
      const s0 = state()
      const k0 = steps()
      const failed = await replaceImage(db, root, { imageId: 'A', filePath: orange, mode: 'keep' }, { failAt })
      assert(!failed.ok, `injected failure ${failAt} reported`)
      assert(state() === s0 && steps() === k0 && JSON.stringify(listAll(assets)) === filesBefore, `${failAt}: rows, history and files exactly as before`)
    }
    // the prepared file: the same file is reused; a file changed on disk is read again (a new key)
    const runs2 = replacePrepareRunCount()
    await analyseReplacement(db, root, 'A', orange)
    assert(replacePrepareRunCount() === runs2, 'the same file again: reused')
    await makePng(orange, 400, 300, ORANGE, 41)
    await analyseReplacement(db, root, 'A', orange)
    assert(replacePrepareRunCount() === runs2 + 1, 'the file changed on disk: prepared again')

    // --- RI-4 scope (Prompt 162): refused main-side with the UI's words, nothing written ---------------------------------------------------------------
    const refusedPlainly = async (id: string, why: string, targetCount = 1): Promise<void> => {
      const assetsBefore = JSON.stringify(listAll(assets))
      const stepsBeforeRefusal = steps()
      const file = await source(`${id}_new.png`, 400, 300, GREEN, 29)
      const a = await analyseReplacement(db, root, id, file, targetCount)
      const r = await replaceImage(db, root, { imageId: id, filePath: file, mode: 'keep', targetCount })
      assert(!a.ok && a.reason === why && !r.ok && r.reason === why, `RI-4 main: ${id} refused by analyse AND replace with "${why}" (${a.ok ? 'ok' : a.reason} / ${r.ok ? 'ok' : r.reason})`)
      assert(JSON.stringify(listAll(assets)) === assetsBefore && steps() === stepsBeforeRefusal && recordCount() === 0, `RI-4 main: ${id} - nothing written`)
    }
    await image('Q', 'scan_channel', 400, 300, RED)
    db.prepare("INSERT INTO acquisitions (id, source_kind, imported_at) VALUES ('acq1', 'licor-zip', '2026-01-01')").run()
    db.prepare("UPDATE images SET acquisition_id = 'acq1' WHERE id = 'Q'").run()
    assert(replaceStatus(db, root, 'Q').refusal === REPLACE_REIMPORT_SCAN, 'RI-4 status: an acquisition image is refused')
    await refusedPlainly('Q', REPLACE_REIMPORT_SCAN)
    await image('K', 'container_channel', 400, 300, RED)
    writeFileSync(join(originals, 'K.chan'), '1')
    assert(replaceStatus(db, root, 'K').refusal === REPLACE_REIMPORT_SCAN, 'RI-4 status: a channel of a multi-channel container (.chan beside the original) is refused even without an acquisition link')
    await refusedPlainly('K', REPLACE_REIMPORT_SCAN)
    await image('T', 'typhoon_pair', 400, 300, RED)
    writeFileSync(join(originals, 'T.inf'), 'companion')
    assert(replaceStatus(db, root, 'T').refusal === REPLACE_REIMPORT_SCAN, 'RI-4 status: an original with a Typhoon .inf companion is refused')
    await image('B', 'biorad_container', 400, 300, RED)
    db.prepare("UPDATE images SET mime_type = 'application/x-biorad-1sc' WHERE id = 'B'").run()
    assert(replaceStatus(db, root, 'B').refusal === REPLACE_REIMPORT_SCAN, 'RI-4 status: an instrument container mime type is refused')
    await image('N', 'never_replaced', 400, 300, RED)
    await refusedPlainly('N', REPLACE_ONE_CHANNEL, 2)
    assert(replaceStatus(db, root, 'N').refusal === null && replaceStatus(db, root, 'N').records.length === 0, 'RI-4 status: a plain PNG is offered and has no records')
    const jpegPath = join(files, 'plain.jpg')
    await sharp({ create: { width: 40, height: 30, channels: 3, background: RED } }).jpeg().toFile(jpegPath)
    copyFileSync(jpegPath, join(originals, 'J.jpg'))
    item('J', 'image', 'plain_jpeg')
    db.prepare("INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, uploaded_at, last_edited_at) VALUES ('J', 'image/jpeg', 'plain.jpg', 40, 30, ?, ?, 'x', 'x')").run(statSync(jpegPath).size, await sha256Stream(jpegPath))
    assert(replaceStatus(db, root, 'J').refusal === null, 'RI-4 status: a plain JPEG is offered')
    const tiffPath = join(files, 'plain.tif')
    await sharp({ create: { width: 40, height: 30, channels: 3, background: RED } }).tiff().toFile(tiffPath)
    copyFileSync(tiffPath, join(originals, 'TF.tif'))
    item('TF', 'image', 'plain_tiff')
    db.prepare("INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, uploaded_at, last_edited_at) VALUES ('TF', 'image/tiff', 'plain.tif', 40, 30, ?, ?, 'x', 'x')").run(statSync(tiffPath).size, await sha256Stream(tiffPath))
    assert(replaceStatus(db, root, 'TF').refusal === null, 'RI-4 status: a plain TIFF (no instrument tag) is offered')

    // --- reopen: a replace and its undo survive a restart ---------------------------------------------------------------------------------------------
    const again = await replaceImage(db, root, { imageId: 'A', filePath: green, mode: 'keep' })
    assert(again.ok, `A replaced again (${again.ok ? '' : again.reason})`)
    // the originals sweep (kept for the v31 upgrade's versioned names): an unreferenced versioned file goes at open; legacy-named originals are never touched
    writeFileSync(join(originals, 'A.r0123456789ab.png'), 'stray')
    db.close()
    db = openOrCreateProjectDatabase(root)
    registerOriginalsSweep(db, root)
    assert(!existsSync(join(originals, 'A.r0123456789ab.png')) && existsSync(join(originals, 'A.png')) && readdirSync(originals).some((n) => n.includes(`${again.newImageId}.`)), 'reopen: a stray versioned original is swept; the binned and the new image keep their files')
    assert((await display(again.newImageId)) === 'green' && !live('A'), 'after reopen: the new image shows, the old one is in the Recycle Bin')
    assert(undo(db) !== null && live('A') && (await display('A')) === 'red', 'after reopen: undo brings the old image back')
  } finally {
    db.close()
    rmSync(root, { recursive: true, force: true })
    rmSync(files, { recursive: true, force: true })
  }
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(run).then(
  () => {
    console.log('verify-replace-image-db: all checks passed')
    app.quit()
  },
  (error) => {
    console.error(error)
    app.exit(1)
  }
)
