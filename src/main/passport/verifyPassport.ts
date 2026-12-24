// Prompt 165 (spec 10B FP-10, rev 265) - Verify Figure Passport: a READ-ONLY check of an exported figure, its passport and its source copies against the
// files and the OPEN library. Nothing is written or repaired: the library is only SELECTed from (no ensureImageStats, no display migration: the current
// display numbers are read as stored), the crop hash is recomputed over the box the passport RECORDED (never a re-derived one), and every file is only read.
// One exception, documented: reading the pixels of a float / instrument-format original goes through readRawWindow, which may build that image's DERIVED
// decoded cache (the same cache viewing the image builds); the library database, the originals and the passport folder are never changed.

import { isOpenBlotZip, verifyOpenBlotZip } from '../openblot/openBlotExport'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type Database from 'better-sqlite3'
import { getImage } from '../db/imageRepository'
import { isLive } from '../db/liveImages'
import { replacementRecordsOf } from '../db/replaceImageRepository'
import { computeOriginalStats, IMAGE_STATS_ALGO_VERSION, readStoredStats } from '../import/imageStats'
import { sha256Stream } from '../import/hash'
import { channelKeyHash } from '../import/formats/channelIndex'
import { resolveOriginalPath } from '../storage/originalFiles'
import { readRawWindow } from '../export/rasterizeCrop'
import { sampleBytes } from './collectFacts'
import { isValidWindow } from '../../shared/floatWindow'
import { clampGamma } from '../../shared/displayModel'
import { readPassportFromPng, readPassportFromSvg } from '../../shared/passport/embedCodecs'
import { readPassportFromTiff } from '../../shared/passport/tiffPassport'
import { localIsoWithOffset, orientationWords } from '../../shared/passport/buildPassport'
import { replacementDateText } from '../../shared/replaceRecord'
import { decoderChanged, decoderOf, decoderUpdatedText, recordedDecoder } from './decoderInfo'
import { PASSPORT_JSON_NAME, PASSPORT_LIBRARY_DIR, PASSPORT_SOURCE_DIR, type PassportJson, type PassportPanel, type PassportSource } from '../../shared/passport/passportTypes'
import { verifySummary, type PassportVerifyOutcome, type PassportVerifyResult, type VerifyRow } from '../../shared/passport/verifyTypes'
import type { CropFrame } from '../../shared/figureCellFrame'
import type { FigureLockSnapshotMap } from '../../shared/figurePanelTypes'
import type { ImageRow } from '../../shared/imageTypes'
import { readShownCropCell } from '../db/cropCellModel'
import { checkPassportFolder, checkSidecar, checkSignedPng, checkSignedSvg } from '../signing/sign'
import { SIDECAR_SIGNATURE_SUFFIX, sidecarNameOf, signatureResult, type SignatureCheckResult } from '../../shared/openblot/signatureTypes'

// ---------------------------------------------------------------- finding the passport (FP-10: a passport.json, a passport folder, or an exported PNG / SVG)
interface LoadedPassport {
  json: PassportJson
  copy: 'sidecar' | 'embedded'
  folder: string | null // the sidecar passport folder, when found
  imagePath: string | null // the exported image file, when known
  newerLibraryPassportAt?: string // Q-5 (Prompt 242): the export's own library copy was replaced by this newer one (its exportedAt)
}

function readJsonFile(file: string): PassportJson | null {
  try {
    const json = JSON.parse(fs.readFileSync(file, 'utf8')) as PassportJson
    return json && typeof json === 'object' && typeof json.passportId === 'string' && Array.isArray(json.panels) ? json : null
  } catch {
    return null
  }
}

function parseText(text: string | null): PassportJson | null {
  if (text === null) return null
  try {
    const json = JSON.parse(text) as PassportJson
    return typeof json?.passportId === 'string' && Array.isArray(json.panels) ? json : null
  } catch {
    return null
  }
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// The sidecar folder `<stem> passport[ (n)]` beside an exported image: the one whose passport.json names the same passport (or, with no embedded copy, the
// same exported file name).
function findSidecar(imagePath: string, passportId: string | null): { folder: string; json: PassportJson } | null {
  const dir = path.dirname(imagePath)
  const name = path.basename(imagePath)
  const stem = name.slice(0, name.length - path.extname(name).length)
  const pattern = new RegExp(`^${escapeRe(stem)} passport( \\(\\d+\\))?$`)
  let entries: string[]
  try {
    entries = fs.readdirSync(dir).filter((e) => pattern.test(e))
  } catch {
    return null
  }
  entries.sort((a, b) => a.length - b.length || a.localeCompare(b))
  for (const entry of entries) {
    const json = readJsonFile(path.join(dir, entry, PASSPORT_JSON_NAME))
    if (!json) continue
    if (passportId !== null ? json.passportId === passportId : json.exportedFile?.name === name) return { folder: path.join(dir, entry), json }
  }
  return null
}

// IR-8 (Prompt 239): the library copy of an export's passport, `<library>/passports/<folder>/passport.json`, found by its passport id (an exported image carries it).
function findInLibrary(projectRoot: string | null | undefined, passportId: string | null): { folder: string; json: PassportJson } | null {
  if (!projectRoot || passportId === null) return null
  const dir = path.join(projectRoot, PASSPORT_LIBRARY_DIR)
  let entries: string[]
  try {
    entries = fs.readdirSync(dir).filter((e) => !e.startsWith('.'))
  } catch {
    return null
  }
  for (const entry of entries) {
    const json = readJsonFile(path.join(dir, entry, PASSPORT_JSON_NAME))
    if (json && json.passportId === passportId) return { folder: path.join(dir, entry), json }
  }
  return null
}

// Q-5 (Prompt 242): the figure's library passport is replaced at every export, so an older export's id is no longer there. The figure's current one, if any.
function newerInLibrary(projectRoot: string | null | undefined, figureId: string): { folder: string; json: PassportJson } | null {
  if (!projectRoot) return null
  const dir = path.join(projectRoot, PASSPORT_LIBRARY_DIR)
  let best: { folder: string; json: PassportJson; at: number } | null = null
  let entries: string[]
  try {
    entries = fs.readdirSync(dir).filter((e) => !e.startsWith('.'))
  } catch {
    return null
  }
  for (const entry of entries) {
    const json = readJsonFile(path.join(dir, entry, PASSPORT_JSON_NAME))
    const at = json ? Date.parse(json.exportedAt) : NaN
    if (json && json.figure?.id === figureId && Number.isFinite(at) && (!best || at > best.at)) best = { folder: path.join(dir, entry), json, at }
  }
  return best
}

// `2026-12-14T15:03:07+01:00` -> `2026-12-14 15:03` (the local time the passport was written)
const localDateTime = (iso: string): string => (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(iso) ? iso.slice(0, 16).replace('T', ' ') : iso)
export const newerLibraryPassportText = (exportedAt: string): string => `The library holds a newer passport for this figure (${localDateTime(exportedAt)}).`

// The library a library-copy passport folder belongs to: `<library>/passports/<folder>` -> `<library>`.
const libraryOfFolder = (folder: string): string => path.resolve(folder, '..', '..')

export function loadPassportInput(input: string, projectRoot?: string | null): LoadedPassport | { error: string } {
  let stat: fs.Stats
  try {
    stat = fs.statSync(input)
  } catch {
    return { error: 'That file or folder no longer exists.' }
  }
  const exportedBeside = (folder: string, json: PassportJson): string | null => {
    if (!json.exportedFile?.name) return null
    // IR-8: a library copy names the exported file by its library path when the file is in the library (`Save to library`)
    const libraryPath = json.exportedFile.libraryPath
    if (typeof libraryPath === 'string' && libraryPath !== '' && !libraryPath.split('/').includes('..')) {
      const p = path.join(libraryOfFolder(folder), ...libraryPath.split('/'))
      return fs.existsSync(p) ? p : null
    }
    const p = path.join(path.dirname(folder), json.exportedFile.name)
    return fs.existsSync(p) ? p : null
  }
  if (stat.isDirectory() || path.basename(input).toLowerCase() === PASSPORT_JSON_NAME) {
    const folder = stat.isDirectory() ? input : path.dirname(input)
    const json = readJsonFile(path.join(folder, PASSPORT_JSON_NAME))
    if (!json) return { error: stat.isDirectory() ? 'This folder has no readable passport.json.' : 'This passport.json cannot be read.' }
    return { json, copy: 'sidecar', folder, imagePath: exportedBeside(folder, json) }
  }
  const ext = path.extname(input).toLowerCase()
  const tiff = ext === '.tif' || ext === '.tiff' // FA-1 (Prompt 175): the embedded copy is the TIFF's ImageDescription
  if (ext !== '.png' && ext !== '.svg' && !tiff) return { error: 'Choose a passport.json, a passport folder, or an exported PNG / SVG / TIFF.' }
  let embedded: PassportJson | null
  try {
    embedded = tiff
      ? parseText(readPassportFromTiff(new Uint8Array(fs.readFileSync(input))))
      : ext === '.png'
        ? parseText(readPassportFromPng(new Uint8Array(fs.readFileSync(input))))
        : parseText(readPassportFromSvg(fs.readFileSync(input, 'utf8')))
  } catch {
    embedded = null
  }
  const sidecar = findSidecar(input, embedded?.passportId ?? null) ?? findInLibrary(projectRoot, embedded?.passportId ?? null)
  if (sidecar) return { json: sidecar.json, copy: 'sidecar', folder: sidecar.folder, imagePath: input }
  if (embedded) {
    // Q-5 (Prompt 242): the export's library copy was overwritten by a newer passport of the same figure. The embedded copy is checked as before, and its
    // sources, which name the library's originals (`../../assets/...` from any folder in `passports/`), are checked from the newer copy's folder.
    const newer = embedded.sources.some((s) => typeof s.libraryPath === 'string') && embedded.figure?.id ? newerInLibrary(projectRoot, embedded.figure.id) : null
    if (newer && newer.json.passportId !== embedded.passportId) return { json: embedded, copy: 'embedded', folder: newer.folder, imagePath: input, newerLibraryPassportAt: newer.json.exportedAt }
    return { json: embedded, copy: 'embedded', folder: null, imagePath: input }
  }
  return { error: 'No Figure Passport was found in this file or beside it.' }
}

// ---------------------------------------------------------------- the checks
const fmt = (n: number): string => (Number.isInteger(n) ? String(n) : String(Number(n.toPrecision(6))))
// old -> new for two numbers that differ, with enough digits to show they differ
function change(label: string, before: number, after: number, unit = ''): string {
  let a = fmt(before)
  let b = fmt(after)
  if (a === b) {
    a = String(before)
    b = String(after)
  }
  return `${label} ${a}${unit} -> ${b}${unit}`
}
const pt = (p: { x: number; y: number }): string => `(${fmt(p.x)}, ${fmt(p.y)})`

async function fileSha(p: string): Promise<string | null> {
  try {
    return await sha256Stream(p)
  } catch {
    return null
  }
}

function exportedFileRow(loaded: LoadedPassport, sha: string | null): VerifyRow {
  const { json } = loaded
  const name = json.exportedFile?.name ?? null
  if (json.exportedTo === 'clipboard') return { key: 'exported', title: 'Exported file', status: 'info', statusText: 'Copied to the clipboard: no figure file', details: [] } // IR-8
  if (json.export.format === null || name === null) return { key: 'exported', title: 'Exported file', status: 'info', statusText: 'Passport-only export: no figure file', details: [] }
  const title = `Exported file ${name}`
  if (loaded.copy === 'embedded') return { key: 'exported', title, status: 'info', statusText: "Embedded passport read; the file's own hash is only in the library passport", details: [] }
  if (!loaded.imagePath) {
    const inLibrary = json.sources.some((s) => typeof s.libraryPath === 'string')
    return { key: 'exported', title, status: 'info', statusText: inLibrary ? 'Not checked: choose the exported file itself to check it' : 'Not checked: the exported file is not beside the passport folder', details: [] }
  }
  const recorded = json.exportedFile?.sha256 ?? null
  if (recorded === null) return { key: 'exported', title, status: 'not-checkable', statusText: 'Not checkable: the passport has no hash of this file', details: [] }
  if (sha === null) return { key: 'exported', title, status: 'missing', statusText: 'Missing', details: ['The file could not be read.'] }
  return sha === recorded
    ? { key: 'exported', title, status: 'matches', statusText: 'Matches', details: [] }
    : { key: 'exported', title, status: 'differs', statusText: 'Differs', details: [`SHA-256 ${sha.slice(0, 12)}… (recorded ${recorded.slice(0, 12)}…)`] }
}

// One source copy in `source/`: its own SHA-256 against the recorded one, then the key rule of its kind against the library's content hash.
async function sourceRow(folder: string, s: PassportSource): Promise<VerifyRow> {
  const title = `Source ${String(s.index).padStart(2, '0')} ${s.originalFileName}`
  const key = `source-${s.index}`
  if (!s.file) return { key, title, status: 'missing', statusText: 'Missing', details: ['The original was missing from the library when the figure was exported.'] }
  const details: string[] = []
  let sha = await fileSha(path.join(folder, s.file.fileName))
  // IR-8 (Prompt 239): a library copy references the library's original; after a later Replace image renamed it, the same bytes are found by id and hash
  if (sha === null && typeof s.libraryPath === 'string') {
    try {
      sha = await fileSha(await resolveOriginalPath(libraryOfFolder(folder), s.imageId, s.contentHash))
    } catch {
      sha = null
    }
  }
  if (sha === null) return { key, title, status: 'missing', statusText: 'Missing', details: [typeof s.libraryPath === 'string' ? `${s.libraryPath} is not in the library.` : `${s.file.fileName} is not in the passport folder.`] }
  let status: VerifyRow['status'] = 'matches'
  if (sha !== s.file.sha256) {
    status = 'differs'
    details.push(`${s.file.fileName}: SHA-256 ${sha.slice(0, 12)}… (recorded ${s.file.sha256.slice(0, 12)}…)`)
  } else if (s.contentHashKind === 'file') {
    if (sha !== s.contentHash) {
      status = 'differs'
      details.push('The copy does not match the library hash recorded at import.')
    }
  } else if (s.contentHashKind === 'container-channel') {
    if (channelKeyHash(sha, s.channelIndex ?? 0) !== s.contentHash) {
      status = 'differs'
      details.push(`The library key SHA-256("<file sha256>:${s.channelIndex ?? 0}") does not match.`)
    } else details.push(`Channel ${s.channelIndex ?? 0} of a multi-channel file: key SHA-256("<file sha256>:${s.channelIndex ?? 0}") matches.`)
  } else {
    details.push('Drawn from an SVG at import; the SVG was not kept, so the library hash (of the SVG) cannot be checked against this PNG. The copy matches its recorded hash.')
  }
  for (const c of s.companions) {
    const cs = await fileSha(path.join(folder, c.fileName))
    if (cs === null) {
      status = status === 'matches' ? 'missing' : status
      details.push(`${c.fileName} is not in the passport folder.`)
    } else if (cs !== c.sha256) {
      status = 'differs'
      details.push(`${c.fileName}: SHA-256 ${cs.slice(0, 12)}… (recorded ${c.sha256.slice(0, 12)}…)`)
    }
  }
  const statusText = status === 'matches' ? (s.contentHashKind === 'svg-source' ? 'Matches (copy only; library key not checkable)' : 'Matches') : status === 'missing' ? 'Missing' : 'Differs'
  return { key, title, status, statusText, details }
}

// The display numbers the crop is shown through NOW, read without writing: a lock snapshot's own numbers, else the image row's window; an image whose
// window was never set falls back to its stored statistics' data range, or (none stored) statistics computed in memory and NOT persisted.
async function currentDisplayOf(projectRoot: string, db: Database.Database, image: ImageRow): Promise<{ min: number; max: number; gamma: number; inverted: boolean } | null> {
  let min = image.display_min
  let max = image.display_max
  if (min === null || max === null || !isValidWindow(min, max)) {
    const stored = readStoredStats(db, image.id)
    if (stored && stored.sourceHash === image.content_hash && stored.algoVersion === IMAGE_STATS_ALGO_VERSION) {
      min = stored.dataMin
      max = stored.dataMax
    } else {
      try {
        const original = await resolveOriginalPath(projectRoot, image.id, image.content_hash)
        const { computed } = await computeOriginalStats(projectRoot, image, original)
        min = computed.dataMin
        max = computed.dataMax
      } catch {
        return null
      }
    }
    if (!isValidWindow(min, max)) max = min + 1
  }
  return { min, max, gamma: clampGamma(image.display_gamma ?? 1), inverted: image.inverted === 1 }
}

interface FigureNow {
  id: string
  name: string
  lastEditedAt: string
  snapshots: FigureLockSnapshotMap
}

function figureNow(db: Database.Database, figureId: string): FigureNow | null {
  const row = db
    .prepare("SELECT fi.id, fi.name, fi.last_edited_at, fp.locked_at, fp.lock_snapshot_json FROM filesystem_items fi JOIN figure_panels fp ON fp.id = fi.id WHERE fi.id = ? AND fi.type = 'figurePanel'")
    .get(figureId) as { id: string; name: string; last_edited_at: string; locked_at: string | null; lock_snapshot_json: string | null } | undefined
  if (!row) return null
  let snapshots: FigureLockSnapshotMap = {}
  if (row.locked_at !== null && row.lock_snapshot_json !== null) {
    try {
      snapshots = JSON.parse(row.lock_snapshot_json) as FigureLockSnapshotMap
    } catch {
      snapshots = {}
    }
  }
  return { id: row.id, name: row.name, lastEditedAt: row.last_edited_at, snapshots }
}

async function panelRow(db: Database.Database, projectRoot: string, json: PassportJson, p: PassportPanel, figure: FigureNow | null): Promise<VerifyRow> {
  const key = `panel-${p.panel}`
  const title = `${p.panel} · ${p.image.originalFileName}`
  const image = getImage(db, p.image.id)
  if (!image) return { key, title, status: 'not-in-library', statusText: 'Not in this library', details: [] }
  const details: string[] = []
  let statusText: string | null = null
  // RN-6 (Prompt 179): a replaced image is an ordinary deleted image now - Verify says where it is, as for any deleted image
  if (!isLive(db, image.id)) details.push('The image is in the Recycle Bin of this library.')

  // the source file: same content hash, or a recorded replacement of the passport's file, or some other file
  const sameSource = image.content_hash === p.image.contentHash
  if (!sameSource) {
    const exportedAt = Date.parse(json.exportedAt)
    const records = replacementRecordsOf(db, [image.id]).get(image.id) ?? []
    const replaced = records.find((r) => r.oldSha256 === p.image.contentHash && !(Date.parse(r.replacedAt) < exportedAt)) ?? records.find((r) => r.oldSha256 === p.image.contentHash)
    if (replaced) {
      statusText = `Source file replaced on ${replacementDateText(replaced.replacedAt) ?? replaced.replacedAt} after this export`
      details.push(`${replaced.oldFileName ?? '?'} -> ${replaced.newFileName ?? '?'}; positions ${replaced.positions}`)
    } else {
      statusText = 'Different source file'
      details.push(`The library's file is not the one this figure was exported from (SHA-256 ${image.content_hash.slice(0, 12)}…, passport ${p.image.contentHash.slice(0, 12)}…).`)
    }
  }

  // the crop cell as it is now (the lock snapshot's frame / orientation / display for a locked figure, as the export reads them)
  const cell = figure
    ? readShownCropCell(db, p.cellId) // Prompt 177 (CG-1): the frame and height the figure shows (derived from the crop in a v31 library)
    : undefined
  if (!cell || cell.panel_id !== figure?.id || cell.crop_frame_json === null || cell.frame_height_px === null) {
    details.push(figure ? 'This crop is no longer in the figure.' : 'The figure is not in this library, so the crop could not be compared.')
  } else {
    const snapshot = figure.snapshots[cell.id]
    const annImage = cell.crop_annotation_id ? (db.prepare('SELECT image_id FROM annotations WHERE id = ?').get(cell.crop_annotation_id) as { image_id: string } | undefined) : undefined
    if (annImage && annImage.image_id !== image.id) details.push('The crop now shows another image.')
    if ((snapshot !== undefined) !== p.crop.fromLockSnapshot) details.push(snapshot ? 'The figure has been locked since this export.' : 'The figure has been unlocked since this export.')
    let frame: CropFrame | null
    try {
      frame = JSON.parse(snapshot?.crop_frame_json ?? cell.crop_frame_json) as CropFrame
    } catch {
      frame = null
    }
    const was = p.crop.frame
    if (frame && (frame.leftEdgeCenter.x !== was.leftEdgeCenter.x || frame.leftEdgeCenter.y !== was.leftEdgeCenter.y || frame.rightEdgeCenter.x !== was.rightEdgeCenter.x || frame.rightEdgeCenter.y !== was.rightEdgeCenter.y)) {
      details.push(`Crop frame ${pt(was.leftEdgeCenter)}–${pt(was.rightEdgeCenter)} -> ${pt(frame.leftEdgeCenter)}–${pt(frame.rightEdgeCenter)}`)
    }
    if (cell.frame_height_px !== p.crop.frameHeightPx) details.push(change('Frame height', p.crop.frameHeightPx, cell.frame_height_px, ' px'))
    const orientation = snapshot ? (snapshot.orientation ?? 0) : image.orientation
    if (orientation !== p.orientation.code) details.push(`Orientation ${p.orientation.words} -> ${orientationWords(orientation)}`)
    const display =
      snapshot && snapshot.display_min !== undefined && snapshot.display_max !== undefined
        ? { min: snapshot.display_min, max: snapshot.display_max, gamma: snapshot.display_gamma ?? 1, inverted: snapshot.inverted === 1 }
        : await currentDisplayOf(projectRoot, db, image)
    if (display === null) details.push('The current display numbers could not be read.')
    else {
      if (display.min !== p.display.min) details.push(change('Min', p.display.min, display.min))
      if (display.max !== p.display.max) details.push(change('Max', p.display.max, display.max))
      if (display.gamma !== p.display.gamma) details.push(change('Gamma', p.display.gamma, display.gamma))
      if (display.inverted !== p.display.inverted) details.push(`Inverted ${p.display.inverted ? 'yes' : 'no'} -> ${display.inverted ? 'yes' : 'no'}`)
    }
  }

  // the crop's native pixels, re-read over the RECORDED box (only when the source file is the same one)
  let pixelsNote: string | null = null
  let decoderLine: string | null = null
  if (sameSource && p.cropPixels) {
    const b = p.cropPixels.box
    try {
      const raw = await readRawWindow(
        projectRoot,
        { ...image, orientation: p.orientation.code },
        { minX: b.left, minY: b.top, maxX: b.left + b.width, maxY: b.top + b.height },
        new Map(),
        { preserveDepth: true, keepNonFinite: true, nativeColourspace: true }
      )
      const sha = crypto.createHash('sha256').update(sampleBytes(raw.pixels)).digest('hex')
      if (raw.left !== b.left || raw.top !== b.top || raw.width !== b.width || raw.height !== b.height) details.push('The recorded crop box no longer fits inside the image.')
      else if (sha !== p.cropPixels.sha256) {
        // IR-4 (Prompt 239): the same file read by a newer decoder is not a change to the figure
        const today = decoderOf(await resolveOriginalPath(projectRoot, image.id, image.content_hash), image.pixel_format)
        const was = recordedDecoder(p.decoder, today)
        if (decoderChanged(was, today)) decoderLine = decoderUpdatedText(was, today)
        else details.push('The crop pixels differ from the export (re-read over the recorded box).')
      } else pixelsNote = 'Crop pixels match (re-read over the recorded box).'
    } catch (error) {
      details.push(`The crop pixels could not be read: ${error instanceof Error ? error.message : String(error)}`)
    }
  } else if (sameSource && p.rendered) pixelsNote = 'No crop pixel hash in this passport.'

  if (decoderLine !== null) {
    if (details.length === 0 && statusText === null) return { key, title, status: 'decoder-updated', statusText: decoderLine, details: ['The crop pixels differ from the export only because the decoder changed: the source file is the same.'] }
    details.push(decoderLine)
  }
  if (details.length === 0 && statusText === null) return { key, title, status: 'matches', statusText: 'Matches', details: pixelsNote ? [pixelsNote] : [] }
  return { key, title, status: 'changed', statusText: statusText ?? 'Changed since export', details: pixelsNote ? [...details, pixelsNote] : details }
}

export interface VerifyContext {
  db: Database.Database | null // null = no library open: the file checks only
  projectRoot: string | null
  now?: Date
}

// ---------------------------------------------------------------- Wave 296 OB-S6 (Prompt 298): the signature of what was picked
export const PDF_NO_PASSPORT_TEXT = "A PDF holds no passport of its own: its figures' passports are in the library's passports folder."

// a passport folder: its signature.json; a PNG / SVG: the chunk / element inside; any other file (TIFF, PDF): `<file>.signature.json` beside it
export async function signatureOfInput(input: string, folder: string | null): Promise<SignatureCheckResult> {
  try {
    const stat = fs.statSync(input)
    if (stat.isDirectory() || path.basename(input).toLowerCase() === PASSPORT_JSON_NAME) return await checkPassportFolder(folder ?? (stat.isDirectory() ? input : path.dirname(input)))
    const name = path.basename(input)
    const ext = path.extname(input).toLowerCase()
    if (ext === '.png') return checkSignedPng(new Uint8Array(fs.readFileSync(input)), name)
    if (ext === '.svg') return checkSignedSvg(fs.readFileSync(input, 'utf8'), name)
    const sidecar = path.join(path.dirname(input), sidecarNameOf(name))
    return checkSidecar(new Uint8Array(fs.readFileSync(input)), fs.existsSync(sidecar) ? fs.readFileSync(sidecar, 'utf8') : null, name)
  } catch {
    return signatureResult('not-signed', null)
  }
}

export async function verifyPassport(picked: string, ctx: VerifyContext): Promise<PassportVerifyOutcome> {
  // OB-D4 (Prompt 300): an Open Blot package: its files against openblot.json and its signature
  if (isOpenBlotZip(picked)) {
    const db = ctx.db
    return verifyOpenBlotZip(picked, { checkedAt: localIsoWithOffset(ctx.now ?? new Date()), figureInLibrary: db ? (id) => figureNow(db, id) : undefined })
  }
  // a picked `<file>.signature.json` checks the file it signs
  const input = picked.toLowerCase().endsWith(SIDECAR_SIGNATURE_SUFFIX) ? picked.slice(0, picked.length - SIDECAR_SIGNATURE_SUFFIX.length) : picked
  if (path.extname(input).toLowerCase() === '.pdf') {
    if (!fs.existsSync(input)) return { ok: false, reason: 'That file or folder no longer exists.' }
    return { ok: false, reason: PDF_NO_PASSPORT_TEXT, signature: await signatureOfInput(input, null), inputName: path.basename(input) }
  }
  const loaded = loadPassportInput(input, ctx.projectRoot)
  if ('error' in loaded) {
    const signature = fs.existsSync(input) && !fs.statSync(input).isDirectory() ? await signatureOfInput(input, null) : undefined
    return signature && signature.status !== 'not-signed' ? { ok: false, reason: loaded.error, signature, inputName: path.basename(input) } : { ok: false, reason: loaded.error }
  }
  const { json } = loaded

  // files
  const files: VerifyRow[] = []
  const exportedSha = loaded.copy === 'sidecar' && loaded.imagePath ? await fileSha(loaded.imagePath) : null
  files.push(exportedFileRow(loaded, exportedSha))
  if (loaded.newerLibraryPassportAt) files.push({ key: 'library-passport', title: 'Library passport', status: 'info', statusText: newerLibraryPassportText(loaded.newerLibraryPassportAt), details: [] })
  // IR-8 (Prompt 239): both kinds - a folder with `source/` copies (a full passport), and a library / package copy whose sources are referenced in place
  const referenced = json.sources.length > 0 && json.sources.every((s) => typeof s.libraryPath === 'string' || typeof s.packagePath === 'string' || s.file === null)
  if (loaded.folder && (fs.existsSync(path.join(loaded.folder, PASSPORT_SOURCE_DIR)) || referenced)) {
    for (const s of json.sources) files.push(await sourceRow(loaded.folder, s))
  } else {
    files.push({ key: 'sources', title: 'Source files', status: 'info', statusText: 'Not checked: no passport folder with its source files was found', details: [] })
  }

  // library
  const db = ctx.db
  const figure = db ? figureNow(db, json.figure.id) : null
  let figureRow: VerifyRow
  if (!figure) figureRow = { key: 'figure', title: `Figure ${json.figure.name}`, status: 'not-in-library', statusText: 'Not in this library', details: [] }
  else {
    const edited = Date.parse(figure.lastEditedAt)
    const exported = Date.parse(json.exportedAt)
    figureRow =
      Number.isFinite(edited) && Number.isFinite(exported) && edited > exported
        ? { key: 'figure', title: `Figure ${figure.name}`, status: 'changed', statusText: 'Changed since export', details: [`Last edited ${localIsoWithOffset(new Date(edited))}, after the export (${json.exportedAt}).`] }
        : { key: 'figure', title: `Figure ${figure.name}`, status: 'matches', statusText: 'Exists; not edited since export', details: [] }
  }
  const panels: VerifyRow[] = []
  for (const p of json.panels) {
    panels.push(db && ctx.projectRoot ? await panelRow(db, ctx.projectRoot, json, p, figure) : { key: `panel-${p.panel}`, title: `${p.panel} · ${p.image.originalFileName}`, status: 'not-in-library', statusText: 'Not in this library', details: [] })
  }
  const filesOnly = figure === null && panels.every((r) => r.status === 'not-in-library')
  const { summary, differences } = verifySummary([...files, figureRow, ...panels], filesOnly)
  const result: PassportVerifyResult = {
    passportId: json.passportId,
    checkedAt: localIsoWithOffset(ctx.now ?? new Date()),
    inputName: path.basename(input),
    figureName: json.figure.name,
    copy: loaded.copy,
    summary,
    differences,
    filesOnly,
    files,
    figure: figureRow,
    panels,
    signature: await signatureOfInput(input, loaded.copy === 'sidecar' && (fs.statSync(input).isDirectory() || path.basename(input).toLowerCase() === PASSPORT_JSON_NAME) ? loaded.folder : null)
  }
  return { ok: true, result }
}

