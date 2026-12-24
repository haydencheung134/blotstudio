import { findBinnedByHash, findLiveByHash } from '../db/liveImages'
import { planWedgeSortOrders, type ImportDropOptions } from '../../shared/importDrop'
import { planInvalidateQuantResultsForImage } from '../db/quantificationRepository'
import type Database from 'better-sqlite3'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import fs from 'node:fs/promises'
import { detectImageMimeType, MIME_SNIFF_LENGTH } from './fileSignature'
import { sha256Stream } from './hash'
import { analyseAcquisitionZip } from './zipImport'
import { analyseFormatFile } from './formatAcquisition'
import { analyseIbrightBatch } from './ibrightAcquisition'
import { writeChannelIndex } from './formats/channelIndex'
import { companionNameFor, readableOriginalName } from '../storage/originalFiles'
import { formatById, identifyInstrumentFormat } from './formats/registry'
import { generateThumbnailDataUrl } from './thumbnail'
import { persistPreparedStats, prepareOriginal, type PreparedOriginal } from './prepareOriginal'
import { rasterizeSvgToPng } from './rasterizeSvg'
import { mutateMany, type MutationChange } from '../db/mutate'
import { isLive } from '../db/liveImages'
import { nextCopyItemName, shareStoredOriginal } from '../db/duplicateImage'
import type {
  CommitImportFile,
  CommitImportResult,
  ImportAnalysisResult
} from '../../shared/importTypes'

// §10.4.1 — exported so commitExternalImageIntoCell (figurePanelRepository.ts) can run the exact
// same magic-byte validation a normal upload does, rather than a second, parallel implementation.
export async function readHeader(filePath: string, length: number): Promise<Buffer> {
  const fh = await fs.open(filePath, 'r')
  try {
    const buf = Buffer.alloc(length)
    const { bytesRead } = await fh.read(buf, 0, length, 0)
    return buf.subarray(0, bytesRead)
  } finally {
    await fh.close()
  }
}

// §8.2 importFiles(): shared by both the drag-drop handler and the (deferred) file navigator's
// Upload button. Runs the full two-stage duplicate check (§8.2.2) inline per file — there's no
// separate "Stage 1 only while browsing" step here since that's specifically a file-navigator
// listing behavior (badges while browsing before anything is selected), out of scope for this
// prompt; drag-and-drop always goes straight to the authoritative Stage-2 check, matching the
// spec's drop-handler pseudocode calling importFiles() directly.
// `options.experimentalFormats` (§8.2.6, Prompts 130 / 131): the app setting `Experimental instrument formats`. Off (the default) = a SYNTHETIC-ONLY format (the
// Typhoon .gel) is not offered and the file is handled exactly as before (a .gel is just a TIFF); a REAL-FILE / CONFIRMED format (Bio-Rad .1sc) is offered either way.
export async function importFiles(db: Database.Database, filePaths: string[], options: { experimentalFormats?: boolean } = {}): Promise<ImportAnalysisResult[]> {
  const results: ImportAnalysisResult[] = []
  // several files of ONE import group (a Typhoon pair or series picked as .img + .inf + .set, a series picked by two of its members) produce ONE card: only the first file of a
  // group is analysed, the others are covered by it (Prompts 137 / 139)
  const seenGroups = new Set<string>()
  // Prompt 158: the iBright files of THIS batch, grouped by (folder, scan): one card per scan built from the picked files only; covered files are skipped
  const ibright = await analyseIbrightBatch(db, filePaths)

  for (const filePath of filePaths) {
    if (ibright.has(filePath)) {
      const handled = ibright.get(filePath)
      if (handled) results.push(handled)
      continue
    }
    const groupKey = identifyInstrumentFormat(filePath)?.groupKey?.(filePath) ?? null
    if (groupKey !== null) {
      if (seenGroups.has(groupKey)) continue
      seenGroups.add(groupKey)
    }
    // §8.2.5.4: classification BEFORE the magic-byte rule. A `.zip` is not an image: it is tried as an instrument acquisition (LI-COR) and otherwise
    // reported as such; every other file keeps exactly the behaviour below.
    if (/\.zip$/i.test(filePath)) {
      const analysis = await analyseAcquisitionZip(db, filePath)
      if (analysis.kind === 'acquisition') results.push({ path: filePath, status: 'acquisition', preview: analysis.preview })
      else results.push({ path: filePath, status: 'rejected', reason: analysis.message })
      continue
    }
    {
      const formatAnalysis = await analyseFormatFile(db, filePath, options.experimentalFormats === true)
      if (formatAnalysis.kind === 'acquisition') {
        results.push({ path: filePath, status: 'acquisition', preview: formatAnalysis.preview })
        continue
      }
      if (formatAnalysis.kind === 'rejected') {
        results.push({ path: filePath, status: 'rejected', reason: formatAnalysis.reason })
        continue
      }
    }
    const stat = await fs.stat(filePath)
    const header = await readHeader(filePath, MIME_SNIFF_LENGTH)
    const mimeType = detectImageMimeType(header)

    if (!mimeType) {
      results.push({ path: filePath, status: 'rejected', reason: 'Unsupported file type.' })
      continue
    }

    const fileSizeBytes = stat.size
    const hash = await sha256Stream(filePath)

    const sizeMatch = db.prepare('SELECT 1 FROM images WHERE file_size_bytes = ? LIMIT 1').get(fileSizeBytes)
    // IM-4: only a LIVE image is a duplicate (see db/liveImages.ts); bytes held only by the Recycle Bin import as new and the result says so
    let binned: ReturnType<typeof findBinnedByHash> = null
    if (sizeMatch) {
      const live = findLiveByHash(db, hash)
      if (live) {
        const hashMatch = db.prepare('SELECT id, original_filename, uploaded_at FROM images WHERE id = ?').get(live.id) as { id: string; original_filename: string; uploaded_at: string }
        results.push({
          path: filePath,
          status: 'duplicate',
          existingImageId: hashMatch.id,
          existingName: hashMatch.original_filename,
          existingUploadedAt: hashMatch.uploaded_at,
          fileSizeBytes,
          hash,
          mimeType,
          thumbnailDataUrl: await generateThumbnailDataUrl(filePath)
        })
        continue
      }
      binned = findBinnedByHash(db, hash)
    }

    results.push({ path: filePath, status: 'ready', fileSizeBytes, hash, mimeType, ...(binned ? { inRecycleBin: { imageName: binned.imageName, hiderId: binned.hider.id, hiderName: binned.hider.name, hiderType: binned.hider.type } } : {}) })
  }

  return results
}

// §8.2 commitImport(): the given pseudocode's INSERT INTO images omits last_edited_at, but §4's
// schema declares it NOT NULL with no default (and calls out that this table must always have
// one) — filled in here as uploaded_at's value, matching how every other table initializes
// last_edited_at = created_at on insert. Not routed through §12.2's mutate()/history: the spec's
// commitImport() pseudocode is an explicit plain transaction with no history reference, and
// mutate() is a single-table/single-row model that doesn't cleanly cover this two-table
// (filesystem_items + images) composite insert plus on-disk asset copies anyway — undo would
// have nothing to say about the copied files. Each file is isolated in its own try/catch so one
// corrupt/unreadable file doesn't abort the rest of the batch.
// One stored original: its file copied under assets/originals/<imageId>.<ext>, renditions generated (float-aware, prepareOriginal), size read. Nothing is written
// to the database here; the caller folds the rows into ONE mutateMany() so the whole import (or acquisition) is a single undo step.
export interface PreparedImportFile {
  file: CommitImportFile
  imageId: string
  finalMimeType: string
  name: string
  pixelWidth: number
  pixelHeight: number
  timestamp: string
  prepared: PreparedOriginal // §8.2.5.3: pixel format / display window / resolution of a float TIFF
}

// Shared by commitImport and commitAcquisition (Prompt 118). Each file is isolated in its own try/catch so one unreadable file does not abort the batch.
export async function prepareImportFiles(projectRoot: string, files: CommitImportFile[]): Promise<{ prepared: PreparedImportFile[]; failed: Array<{ path: string; reason: string }> }> {
  const failed: Array<{ path: string; reason: string }> = []
  const prepared: PreparedImportFile[] = []

  for (const f of files) {
    const imageId = randomUUID()
    try {
      const originalsDir = path.join(projectRoot, 'assets', 'originals')
      await fs.mkdir(originalsDir, { recursive: true })

      // §10.4.1 — SVG is rasterized to PNG BEFORE generateRenditions ever runs, so generateRenditions
      // and everything downstream sees a plain PNG, never raw SVG bytes. The resulting images row's
      // mime_type becomes 'image/png' — the original vector source is not separately preserved
      // (same trade-off already accepted for TIFF's own export-decode normalization, §6.1).
      let destPath: string
      let finalMimeType: string = f.mimeType
      const instrumentFormat = f.formatId ? formatById(f.formatId) : null
      if (instrumentFormat?.storedMimeType) finalMimeType = instrumentFormat.storedMimeType // e.g. 'application/x-biorad-1sc'
      if (f.copyOf) {
        // Prompt 302 (DU-1): `Import as a copy` shares the matched image's stored original (a hard link: no second copy of the bytes), companions included
        destPath = shareStoredOriginal(projectRoot, f.copyOf, f.hash, path.basename(f.path), imageId).path
        if (f.mimeType === 'image/svg+xml') finalMimeType = 'image/png' // the stored original of an SVG is its PNG rendering
      } else if (f.mimeType === 'image/svg+xml') {
        const svgBuffer = await fs.readFile(f.path)
        const pngBuffer = await rasterizeSvgToPng(svgBuffer)
        // Prompt 272 (RN-1): `<readable> -- <imageId>.r<hash12>.<ext>`, the readable part from the file's own name (RN-3: shortened to fit 240 characters)
        destPath = path.join(originalsDir, readableOriginalName(originalsDir, f.path, imageId, f.hash, '.png'))
        await fs.writeFile(destPath, pngBuffer)
        finalMimeType = 'image/png'
      } else {
        const ext = path.extname(f.path)
        destPath = path.join(originalsDir, readableOriginalName(originalsDir, f.path, imageId, f.hash, ext))
        await fs.copyFile(f.path, destPath)
        // a PAIRED instrument format (Typhoon .img + .inf, Prompt 137): the companion file is stored beside the original under the original's stem, so a later re-decode never needs the source folder
        for (const companion of instrumentFormat?.companionFiles?.(f.path) ?? []) await fs.copyFile(companion, path.join(originalsDir, companionNameFor(path.basename(destPath), path.extname(companion))))
        // a channel of a multi-channel container (Prompt 139): its own byte-for-byte copy of the container + the `.chan` companion naming the channel
        if (f.formatChannelIndex !== undefined) writeChannelIndex(destPath, f.formatChannelIndex)
      }

      // R3: an instrument window is NOT the display default any more (commitAcquisition stores it as instrument_min / instrument_max)
      const preparedOriginal = await prepareOriginal(projectRoot, imageId, f.hash, destPath, finalMimeType, { formatId: f.formatId, tiffResolution: f.tiffResolution === true, autoDisplay: !f.displayWindow })
      const rendition = preparedOriginal.rendition

      const ts = new Date().toISOString()
      const name = path.basename(f.path)
      prepared.push({
        file: f,
        imageId,
        finalMimeType,
        name,
        pixelWidth: rendition.pixelWidth,
        pixelHeight: rendition.pixelHeight,
        timestamp: ts,
        prepared: preparedOriginal
      })
    } catch (err) {
      failed.push({ path: f.path, reason: err instanceof Error ? err.message : String(err) })
    }
  }
  return { prepared, failed }
}

// §7.3.1 - the row of a NEW image set (a `filesystem_items` row of type 'imageSet'). The one place that INSERT is written: commitImport's combine drop and
// commitAcquisition (Prompt 118) both call it.
export function planNewImageSetChange(db: Database.Database, set: { id: string; parentId: string | null; name: string; sortOrder: number; timestamp: string }): MutationChange {
  return {
    tableName: 'filesystem_items',
    entityId: set.id,
    updateFn: () => db.prepare(
      `INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at)
       VALUES (?, ?, 'imageSet', ?, 0, ?, ?, ?)`
    ).run(set.id, set.parentId, set.name, set.sortOrder, set.timestamp, set.timestamp)
  }
}

// The next free channel number of a set: after the highest existing slot, so a join never collides.
function nextSlotNumber(db: Database.Database, setId: string): number {
  const rows = db.prepare("SELECT i.channel_slot AS slot FROM images i JOIN filesystem_items f ON f.id = i.id WHERE i.image_set_id = ? AND f.is_archived = 0").all(setId) as Array<{ slot: string | null }>
  return rows.reduce((max, row) => Math.max(max, row.slot ? Number.parseInt(row.slot.slice(1), 10) || 0 : 0), 0) + 1
}

export async function commitImport(
  db: Database.Database,
  projectRoot: string,
  files: CommitImportFile[],
  parentId: string | null,
  folderRootName?: string,
  // §8.2.4 — a drop from the Import strip: wedge placement and/or joining a set, all inside THIS mutateMany.
  options: ImportDropOptions = {}
): Promise<CommitImportResult> {
  // A drop target that vanished must be caught BEFORE any file is copied, so nothing is left half-done.
  if (options.join) {
    const exists = options.join.kind === 'combine'
      ? db.prepare('SELECT 1 FROM images i JOIN filesystem_items f ON f.id = i.id WHERE i.id = ? AND f.is_archived = 0').get(options.join.targetImageId)
      : db.prepare("SELECT 1 FROM filesystem_items WHERE id = ? AND type = 'imageSet' AND is_archived = 0").get(options.join.setId)
    if (!exists) return { importedCount: 0, imageIds: [], failed: files.map((f) => ({ path: f.path, reason: 'The drop target no longer exists.' })) }
  }
  const imageIds: string[] = []
  // Prompt 302 (DU-1): `Import as a copy` only for a LIVE image that holds exactly these bytes; anything else imports as an ordinary file
  const checkedFiles = files.map((f) => {
    if (!f.copyOf) return f
    const match = db.prepare('SELECT content_hash FROM images WHERE id = ?').get(f.copyOf) as { content_hash: string } | undefined
    return match && match.content_hash === f.hash && isLive(db, f.copyOf) ? f : { ...f, copyOf: undefined }
  })
  const { prepared, failed } = await prepareImportFiles(projectRoot, checkedFiles)

  // One composite history command covers all filesystem/image rows in this batch, so undo/redo
  // treats a multi-file import (including its mirrored folders) as one operation.
  const changes: MutationChange[] = []
  const folderIds = new Map<string, string>()
  if (folderRootName && prepared.length > 0) {
    const rootId = randomUUID()
    const rootTimestamp = new Date().toISOString()
    folderIds.set(JSON.stringify([]), rootId)
    changes.push({
      tableName: 'filesystem_items',
      entityId: rootId,
      updateFn: () => db.prepare(
        `INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at)
         VALUES (?, NULL, 'folder', ?, 0, 0, ?, ?)`
      ).run(rootId, folderRootName, rootTimestamp, rootTimestamp)
    })

    for (const item of prepared) {
      let parentFolderId: string = rootId
      const parts: string[] = []
      for (const directoryName of item.file.relativeDestination ?? []) {
        parts.push(directoryName)
        const folderKey = JSON.stringify(parts)
        const existingId = folderIds.get(folderKey)
        if (existingId) {
          parentFolderId = existingId
          continue
        }
        const folderId = randomUUID()
        folderIds.set(folderKey, folderId)
        const timestamp = item.timestamp
        changes.push({
          tableName: 'filesystem_items',
          entityId: folderId,
          updateFn: () => db.prepare(
            `INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at)
             VALUES (?, ?, 'folder', ?, 0, 0, ?, ?)`
          ).run(folderId, parentFolderId, directoryName, timestamp, timestamp)
        })
        parentFolderId = folderId
      }
    }
  }

  // --- §8.2.4: where the new rows go (all folded into the INSERTs and extra changes of the SAME command, so one undo
  // reverts the import AND the placement / set join). Never combined with a folder import.
  const newIds = prepared.map((item) => item.imageId)
  const sortOrderOf = new Map<string, number>()
  const setOf = new Map<string, { setId: string; slot: string }>()
  let createdSetId: string | undefined
  if (!folderRootName && prepared.length > 0) {
    if (options.wedgeIndex !== undefined) {
      const siblings = db
        .prepare('SELECT id, parent_id, type, sort_order, name FROM filesystem_items WHERE is_archived = 0 AND parent_id IS ? AND id NOT IN (SELECT id FROM images WHERE image_set_id IS NOT NULL)')
        .all(parentId) as Array<{ id: string; parent_id: string | null; type: 'folder' | 'image' | 'imageSet' | 'figurePanel' | 'figurePanelTemplate'; sort_order: number; name: string }>
      for (const [id, order] of planWedgeSortOrders(siblings, newIds, options.wedgeIndex)) {
        if (newIds.includes(id)) sortOrderOf.set(id, order)
        else changes.push({ tableName: 'filesystem_items', entityId: id, updateFn: () => db.prepare('UPDATE filesystem_items SET sort_order = ? WHERE id = ?').run(order, id) })
      }
    }
    if (options.join) {
      const ts = new Date().toISOString()
      let setId: string
      let firstSlot: number
      if (options.join.kind === 'combine') {
        const target = db.prepare('SELECT i.id, i.image_set_id, f.parent_id, f.sort_order FROM images i JOIN filesystem_items f ON f.id = i.id WHERE i.id = ? AND f.is_archived = 0').get(options.join.targetImageId) as
          | { id: string; image_set_id: string | null; parent_id: string | null; sort_order: number }
          | undefined
        if (!target) throw new Error('The image to combine with no longer exists.')
        if (target.image_set_id) {
          setId = target.image_set_id // it already belongs to a set: the new files become further layers of it
          firstSlot = nextSlotNumber(db, setId)
        } else {
          setId = randomUUID()
          createdSetId = setId
          const activeSetCount = (db.prepare("SELECT COUNT(*) AS n FROM filesystem_items WHERE type = 'imageSet' AND is_archived = 0").get() as { n: number }).n
          changes.push(planNewImageSetChange(db, { id: setId, parentId: target.parent_id, name: `Untitled image set ${activeSetCount + 1}`, sortOrder: target.sort_order, timestamp: ts }))
          // the target becomes C1 of the new set; its cached quantification results are invalidated like every other
          // standalone -> one-channel-of-a-set flip (§8.9.9)
          changes.push({
            tableName: 'images',
            entityId: target.id,
            updateFn: () => db.prepare("UPDATE images SET image_set_id = ?, channel_slot = 'C1', quant_is_control = 0, last_edited_at = ? WHERE id = ?").run(setId, ts, target.id)
          })
          changes.push(...planInvalidateQuantResultsForImage(db, target.id))
          firstSlot = 2
        }
      } else {
        setId = options.join.setId
        const set = db.prepare("SELECT 1 FROM filesystem_items WHERE id = ? AND type = 'imageSet' AND is_archived = 0").get(setId)
        if (!set) throw new Error('The image set no longer exists.')
        firstSlot = nextSlotNumber(db, setId)
      }
      newIds.forEach((id, index) => setOf.set(id, { setId, slot: `C${firstSlot + index}` }))
    }
  }

  // DU-1: a copy is named `<name> (copy)` (`(copy 2)`... when taken) among the live items of its destination, this batch's new items included
  const takenNames = new Map<string, Set<string>>()
  const namesUnder = (destination: string | null): Set<string> => {
    const key = destination ?? '\u0000root'
    let names = takenNames.get(key)
    if (!names) {
      names = new Set((db.prepare('SELECT name FROM filesystem_items WHERE is_archived = 0 AND parent_id IS ?').all(destination) as Array<{ name: string }>).map((r) => r.name.toLocaleLowerCase()))
      takenNames.set(key, names)
    }
    return names
  }
  for (const item of prepared) {
    const destinationParentId = folderRootName
      ? folderIds.get(JSON.stringify(item.file.relativeDestination ?? []))!
      : parentId
    if (item.file.copyOf) item.name = nextCopyItemName(item.name, namesUnder(destinationParentId))
    namesUnder(destinationParentId).add(item.name.toLocaleLowerCase())
    changes.push({
      tableName: 'filesystem_items',
      entityId: item.imageId,
      updateFn: () => db.prepare(
        `INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at)
         VALUES (?, ?, 'image', ?, 0, ?, ?, ?)`
      ).run(item.imageId, destinationParentId, item.name, sortOrderOf.get(item.imageId) ?? 0, item.timestamp, item.timestamp)
    })
    changes.push({
      tableName: 'images',
      entityId: item.imageId,
      updateFn: () => db.prepare(
        `INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, uploaded_at, last_edited_at, image_set_id, channel_slot,
                             pixel_format, display_min, display_max, resolution_x, resolution_y, resolution_units, resolution_unit_name, nominal_max, saturation_value, display_gamma, instrument_min, instrument_max,
                             duplicate_of_image_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        item.imageId,
        item.finalMimeType,
        item.name,
        item.pixelWidth,
        item.pixelHeight,
        item.file.fileSizeBytes,
        item.file.hash,
        item.timestamp,
        item.timestamp,
        setOf.get(item.imageId)?.setId ?? null,
        setOf.get(item.imageId)?.slot ?? null,
        item.prepared.pixelFormat,
        item.prepared.displayMin,
        item.prepared.displayMax,
        item.prepared.resolution?.x ?? null,
        item.prepared.resolution?.y ?? null,
        item.prepared.resolution ? item.prepared.resolution.units : null,
        item.prepared.resolution ? item.prepared.resolution.unitName : null,
        item.prepared.nominalMax,
        item.prepared.saturationValue,
        item.prepared.displayGamma,
        item.file.displayWindow ? item.file.displayWindow.min : null, // Prompt 260 (Q-3): the instrument's own window, kept as commitAcquisition keeps it; display_min / max are unchanged
        item.file.displayWindow ? item.file.displayWindow.max : null,
        item.file.copyOf ?? null
      )
    })
    imageIds.push(item.imageId)
  }

  mutateMany(db, changes)
  for (const item of prepared) persistPreparedStats(db, item.imageId, item.prepared) // derived data, computed for the default window already (Prompt 133)
  return { importedCount: imageIds.length, imageIds, failed, ...(createdSetId ? { createdSetId } : {}) }
}
