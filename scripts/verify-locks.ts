// Prompt 178 (spec rev 277 LK-1..LK-5) - what a locked figure freezes on its sources. Synthetic libraries in a temporary folder (never a user library); runs under
// Electron (better-sqlite3, and a real Chromium page for the display controls):
//   npx tsc -p tsconfig.scripts.json --outDir out-scripts-178 && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts-178/scripts/verify-locks.js
// Part 1 (main): LK-1 a crop in a locked figure (and its linked sibling) refuses move / resize / rotate / delete / archive of its image, the message naming the
// figure (`and N more`); `Make a copy` forks at the dragged geometry in one undo step and leaves the original; LK-2 Min / Max / Gamma / Invert / tint / Reset /
// Brightness and Contrast / orientation / the display part of Paste all edits are refused; the user's "Refuse all three" (Dark bands, the control toggle,
// region edits) for a charted image; unlocking frees everything; LK-3 a review package locks its figures as ONE undo step (Ctrl+Z unlocks all), and a failed
// or cancelled package leaves nothing locked and no undo step; the drift count on a synthetic library. Part 2 (Chromium): the REAL DisplayControls, disabled
// as a locked image's are - the Min / Max / Gamma stepper arrows (click and hold) and the hover arrow keys change nothing, while the same input on an enabled
// control does. Part 3 (source): the panels disable on the lock, the canvas refuses a locked crop's drag and offers `Make a copy`.
import { app, BrowserWindow } from 'electron'
import { build } from 'esbuild'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type Database from 'better-sqlite3'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createBlankPanel, lockFigurePanel, lockFiguresForPackage, releasePackageLock, unlockFigurePanel } from '../src/main/db/figurePanelRepository'
import { deleteAnnotation, updateAnnotation } from '../src/main/db/annotationRepository'
import { resetImageDisplay, updateDisplay } from '../src/main/db/imageRepository'
import { updateChannelAdjustments, updateChannelColor, updateChannelTintOff } from '../src/main/db/imageSetRepository'
import { applyImageOrientation } from '../src/main/db/imageOrientationRepository'
import { createQuantRegion, setImageQuantInverted, setQuantControl } from '../src/main/db/quantificationRepository'
import { captureEditSnapshot, pasteEditSnapshot } from '../src/main/db/editTransferRepository'
import { makeCropCopy } from '../src/main/db/cropCellModel'
import { LockedSourceError, lockDrift, locksForImage } from '../src/main/db/lockGate'
import { undo } from '../src/main/db/mutate'
import { createReviewPackage } from '../src/main/reviewPackage/createPackage'
import { deriveInitialFrame } from '../src/shared/figureCellFrame'
import type { AnnotationGeometry, AnnotationTool } from '../src/shared/annotationTypes'
import type { PasteEditsItems } from '../src/shared/editTransferTypes'

let passed = 0
const failures: string[] = []
function check(condition: unknown, message: string): void {
  if (condition) passed++
  else failures.push(message)
}
const hex = (s: string): string => crypto.createHash('sha256').update(s).digest('hex')
const TMP = path.join(os.tmpdir(), 'bs-178')
const STAMP = '2026-01-01T00:00:00.000Z'

class Lib {
  db: Database.Database
  constructor(public root: string) {
    fs.rmSync(root, { recursive: true, force: true })
    this.db = openOrCreateProjectDatabase(root, { backup: false })
  }
  item(id: string, type: string, name = id): void {
    this.db.prepare('INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES (?, NULL, ?, ?, 0, 0, ?, ?)').run(id, type, name, STAMP, STAMP)
  }
  image(id: string, w: number, h: number, setId: string | null = null, slot: string | null = null): void {
    this.item(id, 'image')
    this.db
      .prepare('INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, uploaded_at, last_edited_at, image_set_id, channel_slot, display_min, display_max) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, 0, 255)')
      .run(id, 'image/png', `${id}.png`, w, h, hex(id), STAMP, STAMP, setId, slot)
  }
  crop(id: string, imageId: string, geometry: AnnotationGeometry, linkedGroupId: string | null = null, tool: AnnotationTool = 'rectangle'): void {
    this.db
      .prepare('INSERT INTO annotations (id, image_id, name, tool, geometry_json, linked_group_id, created_at, last_edited_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, imageId, id, tool, JSON.stringify(geometry), linkedGroupId, STAMP, STAMP)
  }
  panel(id: string, name: string, widths: number[] = [100]): void {
    this.item(id, 'figurePanel', name)
    this.db.prepare('INSERT INTO figure_panels (id, column_count, column_widths_json) VALUES (?, ?, ?)').run(id, widths.length, JSON.stringify(widths))
  }
  row(id: string, panelId: string, order = 0): void {
    this.db.prepare('INSERT INTO figure_rows (id, panel_id, row_order) VALUES (?, ?, ?)').run(id, panelId, order)
  }
  cropCell(id: string, rowId: string, annotationId: string, heightPx = 20): void {
    const a = this.db.prepare('SELECT tool, geometry_json FROM annotations WHERE id = ?').get(annotationId) as { tool: AnnotationTool; geometry_json: string }
    const frame = deriveInitialFrame(a.tool, JSON.parse(a.geometry_json) as AnnotationGeometry)
    this.db.prepare("INSERT INTO figure_cells (id, row_id, column_start, content_type, crop_annotation_id, crop_frame_json, frame_height_px) VALUES (?, ?, 0, 'crop', ?, ?, ?)").run(id, rowId, annotationId, JSON.stringify(frame), heightPx)
  }
  chart(id: string, panelId: string, sourceImageId: string): void {
    this.db
      .prepare("INSERT INTO panel_shapes (id, panel_id, shape_type, x, y, width, height, style_json, created_at) VALUES (?, ?, 'chart', 0, 0, 100, 80, ?, ?)")
      .run(id, panelId, JSON.stringify({ chart: { sourceImageId } }), STAMP)
  }
  geometry(id: string): string {
    return (this.db.prepare('SELECT geometry_json FROM annotations WHERE id = ?').get(id) as { geometry_json: string }).geometry_json
  }
  locked(panelId: string): boolean {
    return (this.db.prepare('SELECT locked_at FROM figure_panels WHERE id = ?').get(panelId) as { locked_at: string | null }).locked_at !== null
  }
  newestSeq(): number {
    return (this.db.prepare('SELECT MAX(command_seq) AS m FROM history').get() as { m: number | null }).m ?? 0
  }
  count(sql: string, ...args: unknown[]): number {
    return (this.db.prepare(sql).get(...args) as { n: number }).n
  }
}

// the refusal: a LockedSourceError whose message starts with the tooltip
function refuses(fn: () => unknown, tip: string): boolean {
  try {
    fn()
    return false
  } catch (error) {
    return error instanceof LockedSourceError && error.message.startsWith(tip)
  }
}
async function refusesAsync(fn: () => Promise<unknown>, tip: string): Promise<boolean> {
  try {
    await fn()
    return false
  } catch (error) {
    return error instanceof LockedSourceError && error.message.startsWith(tip)
  }
}
function allows(fn: () => unknown): boolean {
  try {
    fn()
    return true
  } catch (error) {
    failures.push(`unexpected refusal: ${error instanceof Error ? error.message : String(error)}`)
    return false
  }
}

const RECT = { x: 100, y: 100, width: 200, height: 40, rotationDeg: 0 }
const MOVED = { x: 120, y: 110, width: 200, height: 40, rotationDeg: 0 }
const RESIZED = { x: 100, y: 100, width: 260, height: 40, rotationDeg: 0 }
const ROTATED = { x: 100, y: 100, width: 200, height: 40, rotationDeg: 15 }
const ITEMS_OFF: PasteEditsItems = { crops: false, marks: false, regions: false, adjustments: false, orientation: false, channelAppearance: false, imageTags: false, imageResolution: false }

// The library: `img` shows crop A (linked to A2 on img2) in locked figure `Fig 2`; crop B on img is in no figure; `free` is used by nothing; the set S
// (s1, s2) is charted by locked figure `Chart fig` through s1.
function fixture(name: string): Lib {
  const lib = new Lib(path.join(TMP, name))
  lib.image('img', 1000, 500)
  lib.image('img2', 2000, 1000)
  lib.image('free', 1000, 500)
  lib.item('S', 'imageSet')
  lib.image('s1', 500, 500, 'S', 'C1')
  lib.image('s2', 500, 500, 'S', 'C2')
  lib.crop('A', 'img', RECT, 'G')
  lib.crop('A2', 'img2', { x: 200, y: 200, width: 400, height: 80, rotationDeg: 0 }, 'G')
  lib.crop('B', 'img', { x: 500, y: 300, width: 100, height: 30, rotationDeg: 0 })
  lib.crop('F', 'free', RECT)
  lib.panel('P', 'Fig 2')
  lib.row('r', 'P')
  lib.cropCell('c', 'r', 'A')
  lib.panel('Q', 'Chart fig')
  lib.chart('ch', 'Q', 's1')
  check(lockFigurePanel(lib.db, 'P').ok && lockFigurePanel(lib.db, 'Q').ok, 'the figures lock through lockFigurePanel')
  return lib
}

async function part1(): Promise<void> {
  const lib = fixture('main')
  const db = lib.db
  const TIP = 'Used in locked figure "Fig 2"'

  // ---------------- b: one query per question, the same answer the renderer gets (images:locks)
  const locks = locksForImage(db, 'img')
  check(locks.crops.A === TIP && locks.crops.B === undefined && locks.display === TIP && locks.quant === null, 'locksForImage(img): crop A and the display locked by `Fig 2`, crop B free, no chart')
  check(locksForImage(db, 'img2').crops.A2 === TIP && locksForImage(db, 'img2').display === null, 'the linked sibling A2 is locked with A (one geometry); its image is not shown, so its display is free')
  check(locksForImage(db, 's2').quant === null && locksForImage(db, 's2').quantControl === 'Used in locked figure "Chart fig"', 's2: not charted itself, but the set control is locked (the chart normalises by it)')

  // ---------------- LK-1 main
  check(refuses(() => updateAnnotation(db, 'A', { geometry: MOVED }), TIP), 'LK-1: move refused, naming the figure')
  check(refuses(() => updateAnnotation(db, 'A', { geometry: RESIZED }), TIP), 'LK-1: resize refused')
  check(refuses(() => updateAnnotation(db, 'A', { geometry: ROTATED }), TIP), 'LK-1: rotate refused')
  check(refuses(() => updateAnnotation(db, 'A2', { geometry: { x: 0, y: 0, width: 400, height: 80, rotationDeg: 0 } }), TIP), 'LK-1: moving the linked sibling (which moves A) refused')
  check(refuses(() => deleteAnnotation(db, 'A'), TIP), 'LK-1: delete refused')
  check(lib.geometry('A') === JSON.stringify(RECT), 'the crop is unchanged after every refusal')
  check(allows(() => updateAnnotation(db, 'A', { proteinName: 'Actin' })), 'a crop in a locked figure can still be named (MW marks / protein names stay live)')
  check(allows(() => updateAnnotation(db, 'B', { geometry: { x: 510, y: 300, width: 100, height: 30, rotationDeg: 0 } })), 'crop B on the same image (in no figure) still moves')
  // a second locked figure using A: `and 1 more`
  lib.panel('P2', 'Fig 3')
  lib.row('r2', 'P2')
  lib.cropCell('c2', 'r2', 'A')
  lockFigurePanel(db, 'P2')
  check(refuses(() => updateAnnotation(db, 'A', { geometry: MOVED }), `${TIP} and 1 more`), 'two locked figures: `Used in locked figure "Fig 2" and 1 more`')
  check(unlockFigurePanel(db, 'P2').ok, 'Fig 3 unlocked again')

  // ---------------- LK-1 Make a copy (the CG-5 fork at the dragged geometry)
  const before = lib.newestSeq()
  const copy = makeCropCopy(db, 'A', MOVED)
  check(lib.newestSeq() === before + 1, 'Make a copy = ONE undo step')
  check(lib.geometry(copy.id) === JSON.stringify(MOVED) && copy.id !== 'A', `Make a copy: the new crop ${copy.name} sits at the dragged geometry`)
  check(lib.geometry('A') === JSON.stringify(RECT), 'Make a copy leaves the original where it was')
  check(lib.count('SELECT COUNT(*) AS n FROM figure_cells WHERE crop_annotation_id = ?', copy.id) === 0 && lib.count("SELECT COUNT(*) AS n FROM figure_cells WHERE crop_annotation_id = 'A'") === 2, 'the locked figure still uses the original; the copy is in no figure')
  check(locksForImage(db, 'img').crops[copy.id] === undefined, 'the copy is free to edit')
  const forkedSiblings = lib.count('SELECT COUNT(*) AS n FROM annotations WHERE id NOT IN (?, ?, ?, ?, ?)', 'A', 'A2', 'B', 'F', copy.id)
  check(forkedSiblings === 1, `the linked sibling is copied with it (one new crop on img2: ${forkedSiblings})`)
  undo(db)
  check(lib.count('SELECT COUNT(*) AS n FROM annotations WHERE id = ?', copy.id) === 0 && lib.count('SELECT COUNT(*) AS n FROM annotations') === 4, 'one undo removes the copy and its sibling copy')

  // ---------------- LK-2 main: display, tint, orientation, paste
  check(refuses(() => updateDisplay(db, 'img', { min: 10, max: 200, gamma: 1 }), TIP), 'LK-2: Min / Max / Gamma (and Auto, which writes the same) refused')
  check(refuses(() => updateDisplay(db, 'img', { min: 0, max: 255, gamma: 1, inverted: true }), TIP), 'LK-2: Invert refused')
  check(await refusesAsync(() => resetImageDisplay(db, lib.root, 'img'), TIP), 'LK-2: Reset refused')
  check(refuses(() => updateChannelAdjustments(db, ['img'], { display_min: 5, display_max: 100 }), TIP), 'LK-2: Brightness and Contrast (a Min / Max patch) refused')
  check(refuses(() => updateChannelColor(db, 'img', '#ff0000'), TIP), 'LK-2: tint colour refused')
  check(refuses(() => updateChannelTintOff(db, 'img', true), TIP), 'LK-2: tint off (Original) refused')
  for (const op of ['rotateCW', 'rotateCCW', 'flipH', 'flipV'] as const) check(refuses(() => applyImageOrientation(db, ['img'], op), TIP), `LK-2 (planner's addition): ${op} refused`)
  const snapshot = captureEditSnapshot(db, 'image', 'free')!
  const paste = (items: Partial<PasteEditsItems>): ReturnType<typeof pasteEditSnapshot> => pasteEditSnapshot(db, { snapshot, targetId: 'img', items: { ...ITEMS_OFF, ...items }, mode: 'keep' })
  for (const part of ['adjustments', 'orientation'] as const) {
    const r = paste({ [part]: true })
    check(!r.ok && r.error.startsWith(TIP), `LK-2: Paste all edits with ${part} refused onto the locked image, naming the figure (${JSON.stringify(r)})`)
  }
  const cropsOnly = paste({ crops: true })
  check(cropsOnly.ok, `Paste all edits without the display part still pastes (crops onto the locked image) (${JSON.stringify(cropsOnly)})`)
  const img = db.prepare('SELECT display_min, display_max, display_gamma, inverted, orientation, channel_color FROM images WHERE id = ?').get('img')
  check(JSON.stringify(img) === JSON.stringify({ display_min: 0, display_max: 255, display_gamma: 1, inverted: 0, orientation: 0, channel_color: null }), 'the image display is unchanged after every refusal')
  check(allows(() => updateDisplay(db, 'free', { min: 10, max: 200, gamma: 1.2 })) && allows(() => applyImageOrientation(db, ['free'], 'rotateCW')), 'an image no locked figure shows stays editable')
  check(allows(() => updateDisplay(db, 'img2', { min: 10, max: 200, gamma: 1 })), 'the image of a linked sibling that is not shown keeps its display free')

  // ---------------- the user's "Refuse all three" for a charted image
  const CHART = 'Used in locked figure "Chart fig"'
  check(refuses(() => setImageQuantInverted(db, 's1', true), CHART), 'Dark bands refused for an image a locked figure charts')
  check(refuses(() => createQuantRegion(db, { imageId: 's1', role: 'signal', tool: 'rectangle', geometry: RECT }), CHART), 'a new quantification region refused on it')
  const control = setQuantControl(db, 's2', true)
  check(!control.ok && control.error.startsWith(CHART), 'the Quantify control toggle refused for any channel of the charted set')
  check(allows(() => setImageQuantInverted(db, 'free', true)), 'Dark bands stays free on an uncharted image')

  // ---------------- unlocking frees everything
  check(unlockFigurePanel(db, 'P').ok && unlockFigurePanel(db, 'Q').ok, 'both figures unlocked')
  const freed = locksForImage(db, 'img')
  check(Object.keys(freed.crops).length === 0 && freed.display === null && locksForImage(db, 's1').quant === null && locksForImage(db, 's2').quantControl === null, 'no lock is reported after the unlock')
  check(allows(() => updateAnnotation(db, 'A', { geometry: MOVED })) && lib.geometry('A') === JSON.stringify(MOVED), 'unlocked: the crop moves')
  check(allows(() => updateDisplay(db, 'img', { min: 10, max: 200, gamma: 1 })), 'unlocked: the display changes')
  check(allows(() => applyImageOrientation(db, ['img'], 'flipH')), 'unlocked: orientation changes')
  check(allows(() => setImageQuantInverted(db, 's1', true)), 'unlocked: Dark bands changes')
  check(setQuantControl(db, 's2', true).ok, 'unlocked: the control toggle works')
  check(allows(() => deleteAnnotation(db, 'B')) && allows(() => deleteAnnotation(db, 'A')), 'unlocked: crops delete')
  db.close()
}

async function part1Package(): Promise<void> {
  // ---------------- LK-3: a package locks its figures in ONE undo step; a failed / cancelled one leaves nothing locked
  const lib = new Lib(path.join(TMP, 'package'))
  const db = lib.db
  const f1 = createBlankPanel(db, { parentId: null, title: 'Figure A', numLanes: 2, notes: '', tagNames: [] }).id
  const f2 = createBlankPanel(db, { parentId: null, title: 'Figure B', numLanes: 2, notes: '', tagNames: [] }).id
  const out = path.join(TMP, 'package-out')
  fs.rmSync(out, { recursive: true, force: true })
  fs.mkdirSync(out, { recursive: true })
  const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC', 'base64'))
  const figure = (panelId: string, title: string): Parameters<typeof createReviewPackage>[2]['figures'][number] => ({ panelId, title, png, svg: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>', layout: null, failedCropCells: 0, sourceChangedSinceLock: false })

  // the job fails right after locking (the IPC / a later step throwing): the step is withdrawn, nothing locked, no undo step left behind
  const seq0 = lib.newestSeq()
  let failed = false
  try {
    await createReviewPackage(db, lib.root, { filePath: path.join(out, 'Fail.blotreview'), albumId: null, figures: [figure(f1, 'Figure A'), figure(f2, 'Figure B')], appVersion: '0.0.0', onLocked: () => {
      check(lib.locked(f1) && lib.locked(f2), 'LK-3: the figures are locked before anything is copied')
      throw new Error('cancelled')
    } })
  } catch {
    failed = true
  }
  check(failed && !lib.locked(f1) && !lib.locked(f2), 'LK-3: a failed / cancelled package leaves nothing locked')
  check(lib.newestSeq() === seq0 && lib.count('SELECT COUNT(*) AS n FROM history WHERE command_seq > ?', seq0) === 0, 'LK-3: and leaves no undo (or redo) step behind')
  check(fs.readdirSync(out).length === 0, 'and nothing in the destination')

  // the user did something while the package was built: the lock is taken back by one more step, the user's edit stays
  const lock = lockFiguresForPackage(db, [f1, f2])
  check(lock.lockedIds.length === 2, 'lockFiguresForPackage locks both')
  const other = createBlankPanel(db, { parentId: null, title: 'Made meanwhile', numLanes: 1, notes: '', tagNames: [] }).id
  releasePackageLock(db, lock)
  check(!lib.locked(f1) && !lib.locked(f2) && lib.count('SELECT COUNT(*) AS n FROM figure_panels WHERE id = ?', other) === 1, 'a failure after other edits unlocks the figures and keeps the user\'s edit')

  // success: the package locks the chosen figures, says how many, and ONE undo unlocks them all
  lockFigurePanel(db, f2) // already locked: not counted
  const seq1 = lib.newestSeq()
  const result = await createReviewPackage(db, lib.root, { filePath: path.join(out, 'Ok.blotreview'), albumId: null, figures: [figure(f1, 'Figure A'), figure(f2, 'Figure B'), figure(other, 'Made meanwhile')], appVersion: '0.0.0' })
  check(fs.existsSync(result.filePath), 'the package is written')
  check(result.lockedFigureCount === 2 && lib.locked(f1) && lib.locked(f2) && lib.locked(other), `LK-3: the result says how many figures it locked (${result.lockedFigureCount}: the two that were unlocked)`)
  check(lib.newestSeq() === seq1 + 1, 'LK-3: the lock is ONE undo step')
  undo(db)
  check(!lib.locked(f1) && !lib.locked(other) && lib.locked(f2), 'LK-3: one Ctrl+Z unlocks every figure the package locked (the one locked before stays locked)')

  // the package carries the locks and snapshots (opened read-only from the unzipped library)
  const yauzl = (await import('yauzl')).default
  const unz = path.join(TMP, 'package-unz')
  fs.rmSync(unz, { recursive: true, force: true })
  await new Promise<void>((resolve, reject) => {
    yauzl.open(result.filePath, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(err)
      zip.on('entry', (entry: { fileName: string }) => {
        if (entry.fileName.endsWith('/')) return zip.readEntry()
        zip.openReadStream(entry as never, (e, stream) => {
          if (e || !stream) return reject(e)
          const dest = path.join(unz, ...entry.fileName.split('/'))
          fs.mkdirSync(path.dirname(dest), { recursive: true })
          stream.pipe(fs.createWriteStream(dest)).on('finish', () => zip.readEntry())
        })
      })
      zip.on('end', () => resolve())
      zip.readEntry()
    })
  })
  const Sqlite = (await import('better-sqlite3')).default
  const pkg = new Sqlite(path.join(unz, 'library', 'project.sqlite'), { readonly: true })
  const packed = pkg.prepare('SELECT COUNT(*) AS n FROM figure_panels WHERE locked_at IS NOT NULL AND lock_snapshot_json IS NOT NULL').get() as { n: number }
  pkg.close()
  check(packed.n === 3, `the package library carries the three figures locked, with snapshots (${packed.n})`)
  db.close()
}

function part1Drift(): void {
  // ---------------- the drift count (Prompt 178 audit; user decision "Accept, leave as is"): a lock taken now shows no drift; an edit made behind a lock
  // (possible only before this prompt's gates - simulated here by a raw fixture UPDATE) is counted, nothing is rewritten
  const lib = fixture('drift')
  check(JSON.stringify(lockDrift(lib.db)) === JSON.stringify({ cropCells: 0, images: 0 }), 'drift: 0 crop cells, 0 images right after locking')
  lib.db.prepare('UPDATE annotations SET geometry_json = ? WHERE id = ?').run(JSON.stringify(MOVED), 'A')
  lib.db.prepare('UPDATE images SET display_max = 128 WHERE id = ?').run('img')
  const drift = lockDrift(lib.db)
  check(drift.cropCells === 1 && drift.images === 1, `drift: a crop moved and a display changed behind the lock are counted (${JSON.stringify(drift)})`)
  check(lib.geometry('A') === JSON.stringify(MOVED), 'drift: counting rewrites nothing')
  lib.db.close()
}

// ---------------------------------------------------------------- Part 2: the real DisplayControls in Chromium
async function part2(): Promise<void> {
  const root = process.cwd()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-178-page-'))
  const controls = path.join(root, 'src/renderer/src/components/adjustments/DisplayControls.tsx').replace(/\\/g, '/')
  const entry = path.join(dir, 'entry.tsx')
  fs.writeFileSync(entry, `
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import DisplayControls from '${controls}'
const w = window as unknown as Record<string, unknown>
w.api = { fileNav: { readSettings: () => Promise.resolve({}) } }
const changes: unknown[] = []
w.bsChanges = changes
function Host({ disabled }: { disabled: boolean }) {
  const [params, setParams] = useState({ min: 100, max: 1000, gamma: 1, inverted: false })
  return <DisplayControls format="ushort" params={params} stats={null} nominalMax={65535} saturationValue={null} disabled={disabled}
    onChange={(p) => { changes.push(p); setParams((q) => ({ ...q, ...p })) }} onGestureBegin={() => undefined} onGestureEnd={() => undefined}
    onToggleInvert={() => changes.push('invert')} onApplyRange={() => changes.push('auto')} onReset={() => changes.push('reset')} />
}
const root = createRoot(document.getElementById('root')!)
w.bsMount = (disabled: boolean) => { changes.length = 0; root.render(<Host key={String(disabled) + Math.random()} disabled={disabled} />) }
`)
  const out = await build({ entryPoints: [entry], bundle: true, write: false, format: 'iife', platform: 'browser', jsx: 'automatic', loader: { '.css': 'empty' }, nodePaths: [path.join(root, 'node_modules')], logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' } })
  fs.writeFileSync(path.join(dir, 'bundle.js'), out.outputFiles[0].text)
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0"><div id="root" style="width:320px;padding:20px"></div><script src="bundle.js"></script></body></html>')
  const win = new BrowserWindow({ show: true, x: 0, y: 0, width: 500, height: 700, paintWhenInitiallyHidden: true })
  const wc = win.webContents
  const js = <T>(code: string): Promise<T> => wc.executeJavaScript(code) as Promise<T>
  const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))
  const centre = async (selector: string): Promise<{ x: number; y: number } | null> =>
    js(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } })()`)
  const changes = (): Promise<number> => js<number>('window.bsChanges.length')
  try {
    await win.loadFile(path.join(dir, 'index.html'))
    await wait(300) // let the page settle and take focus before the first real input
    win.focus()
    wc.focus()
    for (const disabled of [false, true]) {
      const label = disabled ? 'disabled (a locked image)' : 'enabled (control run)'
      await js(`window.bsMount(${disabled})`)
      await wait(150)
      for (const field of ['Min', 'Max', 'Gamma']) {
        // click and hold the stacked up arrow: a real mouse press through Chromium's input pipeline, held past the repeat delay
        const at = await centre(`button.bs-stepper-spin__btn[aria-label="Increase ${field}"]`)
        check(at !== null, `${label}: the ${field} up arrow is rendered`)
        if (!at) continue
        const n0 = await changes()
        wc.sendInputEvent({ type: 'mouseMove', x: at.x, y: at.y })
        wc.sendInputEvent({ type: 'mouseDown', x: at.x, y: at.y, button: 'left', clickCount: 1 })
        await wait(900)
        wc.sendInputEvent({ type: 'mouseUp', x: at.x, y: at.y, button: 'left', clickCount: 1 })
        await wait(60)
        const held = (await changes()) - n0
        if (disabled) check(held === 0, `LK-2: ${field} stepper click and hold changes nothing when locked (${held} changes)`)
        // the control proves the same real press reaches an enabled arrow (>= 1 step). Whether a hold REPEATS depends on window focus (a background window in a
        // full suite run loses the pointer capture), and the repeat itself is 173's UI-34 test; the locked case above must show 0 for the whole hold either way
        else check(held >= 1, `control: ${field} stepper press steps when not locked (${held} changes)`)
        // hover arrow keys: the pointer over the field (not in a text box), then the arrow keys
        const field0 = await centre(`input.bs-stepper-input[aria-label="${field}"]`)
        if (!field0) continue
        const hoverAt = field0 // over the field (its hover area) with the focus elsewhere: the keys go to the page, not into a text box
        await js('document.activeElement && document.activeElement.blur && document.activeElement.blur()')
        wc.sendInputEvent({ type: 'mouseMove', x: field0.x, y: field0.y })
        wc.sendInputEvent({ type: 'mouseMove', x: hoverAt.x, y: hoverAt.y })
        await wait(40)
        await js('document.activeElement && document.activeElement.blur && document.activeElement.blur()')
        const k0 = await changes()
        for (const key of ['Up', 'Up', 'Down']) {
          wc.sendInputEvent({ type: 'keyDown', keyCode: key })
          wc.sendInputEvent({ type: 'keyUp', keyCode: key })
        }
        await wait(80)
        const keyed = (await changes()) - k0
        if (disabled) check(keyed === 0, `LK-2: ${field} hover arrow keys change nothing when locked (${keyed} changes)`)
        else check(keyed >= 1, `control: ${field} hover arrow keys step when not locked (${keyed} changes)`)
      }
      for (const name of ['Reset Min / Max / Gamma']) {
        const at = await centre(`button[aria-label="${name}"]`)
        if (!at) continue
        const n0 = await changes()
        wc.sendInputEvent({ type: 'mouseDown', x: at.x, y: at.y, button: 'left', clickCount: 1 })
        wc.sendInputEvent({ type: 'mouseUp', x: at.x, y: at.y, button: 'left', clickCount: 1 })
        await wait(60)
        const n = (await changes()) - n0
        if (disabled) check(n === 0, `LK-2: ${name} does nothing when locked`)
        else check(n === 1, `control: ${name} works when not locked`)
      }
      const disabledInputs = await js<number>("Array.from(document.querySelectorAll('.bs-display-controls input, .bs-display-controls button')).filter((e) => !e.disabled).length")
      if (disabled) check(disabledInputs === 0, `LK-2: every input and button of the display controls is disabled when locked (${disabledInputs} left enabled)`)
    }
  } finally {
    win.destroy()
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

// ---------------------------------------------------------------- Part 3: source wiring (the lock reaches each control)
function part3(): void {
  const read = (rel: string): string => fs.readFileSync(path.join(process.cwd(), rel), 'utf8')
  const R = 'src/renderer/src/components'
  const adj = read(`${R}/adjustments/AdjustmentsPanel.tsx`)
  check(/useImageLocks\(viewOnly \? null : imageId\)/.test(adj) && /disabled=\{disabled \|\| lockedTip !== null\}/.test(adj), 'Adjustments: the display controls are disabled by the lock (not in a review package)')
  check(/<OrientationControls[^\n]{0,200}lockedTip=\{lockedTip\}/.test(adj) && /lockedTip=\{lockedTip\}/.test(adj), 'Adjustments: orientation and tint carry the lock tooltip')
  const ch = read(`${R}/channels/ChannelsPanel.tsx`)
  check(/useDisplayLocks\(/.test(ch) && /disabled=\{targetLockTip !== null\}/.test(ch) && /<OrientationControls[^\n]{0,200}lockedTip=\{setLockTip\}/.test(ch) && /lockedTip=\{displayLocks\[member\.id\] \?\? null\}/.test(ch), 'Channels: display, orientation and each tint follow the lock')
  const stepper = read(`${R}/common/Stepper.tsx`)
  check((stepper.match(/\{\.\.\.\(disabled \? \{\} : hold\.handlers\(-?1\)\)\}/g) ?? []).length === 2, 'Stepper: a disabled stepper has no click-and-hold handlers')
  const anno = read(`${R}/canvas/useAnnotations.ts`)
  check(/const lockedTip = cropLocksRef\.current\[id\]/.test(anno) && /label: 'Make a copy'/.test(anno) && /window\.api\.annotations\.makeCopy\(id, geometry\)/.test(anno), 'Canvas: a locked crop\'s drag snaps back and offers `Make a copy` at the dragged geometry')
  const inter = read(`${R}/canvas/useCropCanvasInteraction.ts`)
  check(/setHoverTitle\(hit \? \(anno\.cropLocks\[hit\.id\] \?\? null\) : null\)/.test(inter) && /title=\{interaction\.hoverTitle \?\? undefined\}/.test(read(`${R}/canvas/ImageCanvas.tsx`)), 'Canvas: hovering a locked crop shows `Used in locked figure ...`')
  const card = read(`${R}/canvas/CropCard.tsx`)
  check((card.match(/disabled=\{geometryLocked\}/g) ?? []).length === 4, 'Crop card: dimension and position fields disabled for a crop in a locked figure')
  const quant = read(`${R}/quantification/QuantificationInspector.tsx`)
  check(/useImageLocks\(/.test(quant), 'Quantify inspector: follows the chart lock')
  const pkg = read(`${R}/gallery/ReviewPackageDoneDialog.tsx`)
  check(/result\.lockedFigureCount/.test(pkg), 'the package result says how many figures were locked')
  const exportIpc = read('src/main/ipc/passportIpc.ts') + read('src/main/ipc/exportIpc.ts')
  check(!/lockFigure|lockFiguresForPackage/.test(exportIpc), 'exports never lock')
}

app.on('window-all-closed', () => undefined) // closing the test page must not quit before the report
app.whenReady().then(async () => {
  try {
    fs.mkdirSync(TMP, { recursive: true })
    await part1()
    await part1Package()
    part1Drift()
    await part2()
    part3()
  } catch (error) {
    failures.push(`crashed: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  }
  for (const f of failures) console.log(`FAIL: ${f}`)
  console.log(`verify-locks: ${passed} passed, ${failures.length} failed`)
  fs.rmSync(TMP, { recursive: true, force: true })
  app.exit(failures.length === 0 ? 0 : 1)
})
