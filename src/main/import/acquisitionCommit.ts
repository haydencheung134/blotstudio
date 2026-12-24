// §8.2.5.2 (rev 234, Prompt 118) - commitAcquisition: turn an AcquisitionDescriptor (what an instrument reader found) plus the user's choices into images,
// one image set per scan area and one `acquisitions` row per scan area, as ONE undo step (a single mutateMany()). Instrument-agnostic: nothing here knows
// about LI-COR; readers (Prompts 119/120) only build descriptors.
//
// Per scan area, for every channel IN DESCRIPTOR ORDER:
//   - the member's bytes are hashed (SHA-256, size filter first, §8.2.2) and looked up in images.content_hash (LIVE rows only: see db/liveImages.ts);
//   - NEW member: imported when choices say include (copied byte-for-byte to assets/originals/<imageId>.<ext>, renditions generated float-aware through
//     prepareOriginal, the instrument's display window passed through), otherwise left out;
//   - EXISTING member: choices.duplicate 'skip' ignores it; 'use-existing' lets the library's copy stand in for it. An existing member that already
//     belongs to an image set is NEVER moved: it is skipped and reported. An existing standalone member joins the new set.
//   - 2+ resulting members -> one image set named `<comment or area name> (<area name>)`, slots C1..Cn dense in descriptor order (max 8),
//     channel_title = label, channel_color = resolveChannelColor (§8.2.5.5); exactly 1 resulting member -> a plain image, no set.
//   - one `acquisitions` row per scan area that produced at least one NEW image; every new image points at it.
import { findBinnedByHash, findLiveByHash, type BinnedMatch } from '../db/liveImages'
import type Database from 'better-sqlite3'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import { MAX_CHANNELS } from '../../shared/channelColors'
import { resolveChannelColor } from '../../shared/acquisitionColors'
import type {
  AcquisitionChannelChoice,
  AcquisitionChannelDescriptor,
  AcquisitionChoices,
  AcquisitionDescriptor,
  AcquisitionMemberOutcome,
  AcquisitionScanArea,
  CommitAcquisitionResult
} from '../../shared/acquisitionTypes'
import type { CommitImportFile } from '../../shared/importTypes'
import { mutateMany, type MutationChange } from '../db/mutate'
import { planInvalidateQuantResultsForImage } from '../db/quantificationRepository'
import { detectImageMimeType, MIME_SNIFF_LENGTH } from './fileSignature'
import { sha256Stream } from './hash'
import { planNewImageSetChange, prepareImportFiles, readHeader, type PreparedImportFile } from './importPipeline'
import { channelKeyHash } from './formats/channelIndex'
import { persistPreparedStats } from './prepareOriginal'
import { nextCopyItemName } from '../db/duplicateImage'

const DEFAULT_CHOICE: AcquisitionChannelChoice = { include: true, duplicate: 'use-existing' }

export function acquisitionSetName(area: Pick<AcquisitionScanArea, 'name' | 'comment'>): string {
  const comment = area.comment?.trim()
  // "<comment or area name> (<area name>)": with no comment the area name alone, rather than "X (X)"
  return comment ? `${comment} (${area.name})` : area.name
}

interface MemberPlan {
  channel: AcquisitionChannelDescriptor
  index: number
  state: 'pending-new' | 'new' | 'existing' | 'skipped'
  hash: string | null
  size: number
  mimeType: CommitImportFile['mimeType'] | null
  existing: { id: string; imageSetId: string | null } | null
  reason: string | null
  prepared: PreparedImportFile | null
  copyOf: string | null // Prompt 302 (DU-1): `Import as a copy` of this live image
}

interface AreaPlan {
  area: AcquisitionScanArea
  members: MemberPlan[]
}

// IM-4: only a LIVE image counts as `already in the library` (not the Recycle Bin, and not a channel whose set or folder is in it). A match found only in the Recycle Bin is `findBinned`.
export function findExisting(db: Database.Database, hash: string, size: number): { id: string; imageSetId: string | null } | null {
  const sizeMatch = db.prepare('SELECT 1 FROM images WHERE file_size_bytes = ? LIMIT 1').get(size)
  if (!sizeMatch) return null
  return findLiveByHash(db, hash)
}
export function findBinned(db: Database.Database, hash: string, size: number): BinnedMatch | null {
  const sizeMatch = db.prepare('SELECT 1 FROM images WHERE file_size_bytes = ? LIMIT 1').get(size)
  if (!sizeMatch) return null
  return findBinnedByHash(db, hash)
}

function setNameOf(db: Database.Database, setId: string): string {
  return (db.prepare('SELECT name FROM filesystem_items WHERE id = ?').get(setId) as { name: string } | undefined)?.name ?? 'an image set'
}

export async function commitAcquisition(
  db: Database.Database,
  projectRoot: string,
  descriptor: AcquisitionDescriptor,
  choices: AcquisitionChoices,
  parentId: string | null
): Promise<CommitAcquisitionResult> {
  const result: CommitAcquisitionResult = {
    ok: true,
    createdImageIds: [],
    createdSetIds: [],
    acquisitionIds: [],
    joinedExistingImageIds: [],
    members: [],
    skippedCount: 0,
    nothingNew: true,
    failed: []
  }
  for (const area of descriptor.scanAreas) {
    if (area.channels.length > MAX_CHANNELS) {
      return { ...result, ok: false, error: `Scan area ${area.name} has ${area.channels.length} channels; an image set holds at most ${MAX_CHANNELS}.` }
    }
  }
  if (parentId !== null && !db.prepare("SELECT 1 FROM filesystem_items WHERE id = ? AND type = 'folder' AND is_archived = 0").get(parentId)) {
    return { ...result, ok: false, error: 'The destination folder no longer exists.' }
  }

  // ---------- 1. classify every member (hash, duplicate lookup) - nothing is written yet ----------
  const seenInThisCommit = new Map<string, string>() // hash -> "<area>/<label>" of the first member carrying it
  const plans: AreaPlan[] = []
  for (let a = 0; a < descriptor.scanAreas.length; a++) {
    const area = descriptor.scanAreas[a]
    const members: MemberPlan[] = []
    for (let c = 0; c < area.channels.length; c++) {
      const channel = area.channels[c]
      const choice = choices.scanAreas[a]?.channels[c] ?? DEFAULT_CHOICE
      const plan: MemberPlan = { channel, index: c, state: 'skipped', hash: null, size: 0, mimeType: null, existing: null, reason: null, prepared: null, copyOf: null }
      members.push(plan)
      try {
        const stat = await fs.stat(channel.memberPath)
        // §8.2.6: a member read by a registered instrument format is not an image the magic-byte rule knows; the format already claimed it (main-process only)
        const mimeType = channel.formatId ? ('image/tiff' as const) : detectImageMimeType(await readHeader(channel.memberPath, MIME_SNIFF_LENGTH))
        if (!mimeType || mimeType === 'image/svg+xml') {
          plan.reason = 'Unsupported file type.'
          result.failed.push({ path: channel.memberPath, reason: plan.reason })
          continue
        }
        plan.mimeType = mimeType
        plan.size = stat.size
        plan.hash = await sha256Stream(channel.memberPath)
        // Prompt 139 (spec 4b): one channel of a multi-channel container is identified by container SHA-256 + index, never by the container's hash alone
        if (channel.formatChannelIndex !== undefined) plan.hash = channelKeyHash(plan.hash, channel.formatChannelIndex)
      } catch (error) {
        plan.reason = error instanceof Error ? error.message : String(error)
        result.failed.push({ path: channel.memberPath, reason: plan.reason })
        continue
      }
      const twin = seenInThisCommit.get(plan.hash as string)
      if (twin) {
        plan.reason = `Identical to ${twin} in this acquisition.`
        continue
      }
      seenInThisCommit.set(plan.hash as string, `${area.name}/${channel.label}`)
      const existing = findExisting(db, plan.hash as string, plan.size)
      if (existing) {
        if (choice.duplicate === 'skip') {
          plan.reason = 'Already in the library (skipped).'
        } else if (choice.duplicate === 'copy') {
          plan.state = 'pending-new' // DU-1: a new image sharing the live image's stored original; the live image stays where it is
          plan.copyOf = existing.id
        } else if (existing.imageSetId !== null) {
          plan.reason = `Already in the library, in image set "${setNameOf(db, existing.imageSetId)}" (not moved).`
          plan.existing = existing
        } else {
          plan.state = 'existing'
          plan.existing = existing
        }
      } else if (choice.include) {
        plan.state = 'pending-new'
      } else {
        plan.reason = 'Not ticked for import.'
      }
    }
    plans.push({ area, members })
  }

  // ---------- 2. store the new originals + renditions (outside the transaction, like commitImport) ----------
  const toImport: Array<{ plan: MemberPlan; file: CommitImportFile }> = []
  for (const areaPlan of plans) {
    for (const member of areaPlan.members) {
      if (member.state !== 'pending-new') continue
      toImport.push({
        plan: member,
        file: {
          path: member.channel.memberPath,
          fileSizeBytes: member.size,
          hash: member.hash as string,
          mimeType: member.mimeType as CommitImportFile['mimeType'],
          ...(member.channel.displayWindow ? { displayWindow: member.channel.displayWindow } : {}),
          ...(member.channel.formatId ? { formatId: member.channel.formatId } : {}),
          ...(member.channel.formatChannelIndex !== undefined ? { formatChannelIndex: member.channel.formatChannelIndex } : {}),
          ...(member.channel.tiffResolution === true ? { tiffResolution: true } : {}),
          ...(member.copyOf ? { copyOf: member.copyOf } : {})
        }
      })
    }
  }
  const stored = await prepareImportFiles(projectRoot, toImport.map((entry) => entry.file))
  result.failed.push(...stored.failed)
  for (const entry of toImport) {
    // prepareImportFiles keeps input order for the files that succeeded; match on the source path
    const done = stored.prepared.find((p) => p.file === entry.file)
    if (done) {
      entry.plan.state = 'new'
      entry.plan.prepared = done
    } else {
      entry.plan.state = 'skipped'
      entry.plan.reason = stored.failed.find((f) => f.path === entry.file.path)?.reason ?? 'The file could not be imported.'
    }
  }

  // ---------- 3. one mutateMany: acquisitions, sets, images, joins ----------
  const changes: MutationChange[] = []
  const preparedNew: PreparedImportFile[] = []
  const importedAt = new Date().toISOString()
  // DU-1: a copy is named `<name> (copy)` (`(copy 2)`... when taken) among the live items of the destination, this commit's new items included
  const takenNames = new Set((db.prepare('SELECT name FROM filesystem_items WHERE is_archived = 0 AND parent_id IS ?').all(parentId) as Array<{ name: string }>).map((r) => r.name.toLocaleLowerCase()))
  for (const { members } of plans) {
    for (const member of members) {
      if (member.state !== 'new' || !member.prepared) continue
      if (member.copyOf) member.prepared.name = nextCopyItemName(member.prepared.name, takenNames)
      takenNames.add(member.prepared.name.toLocaleLowerCase())
    }
  }
  for (const { area, members } of plans) {
    const resulting = members.filter((m) => m.state === 'new' || m.state === 'existing')
    const created = resulting.filter((m) => m.state === 'new')
    const makeSet = resulting.length >= 2
    const setId = makeSet ? randomUUID() : null
    const acquisitionId = created.length > 0 ? randomUUID() : null

    if (acquisitionId) {
      const instrument = descriptor.instrument
      changes.push({
        tableName: 'acquisitions',
        entityId: acquisitionId,
        updateFn: () =>
          db
            .prepare(
              `INSERT INTO acquisitions (id, source_kind, source_name, source_sha256, instrument_vendor, instrument_model, instrument_name, software_version, firmware_version,
                 acquired_at, scan_user, scan_comment, scan_area_name, area_x_mm, area_y_mm, area_w_mm, area_h_mm, raw_metadata_text, imported_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              acquisitionId,
              descriptor.sourceKind,
              descriptor.source.name,
              descriptor.source.sha256,
              instrument?.vendor ?? null,
              instrument?.model ?? null,
              instrument?.name ?? null,
              instrument?.softwareVersion ?? null,
              instrument?.firmwareVersion ?? null,
              area.acquiredAt ?? descriptor.acquiredAt,
              descriptor.user,
              area.comment ?? descriptor.comment,
              area.name,
              area.areaMm?.x ?? null,
              area.areaMm?.y ?? null,
              area.areaMm?.w ?? null,
              area.areaMm?.h ?? null,
              area.rawMetadataText ?? null,
              importedAt
            )
      })
      result.acquisitionIds.push(acquisitionId)
    }
    if (setId) {
      changes.push(planNewImageSetChange(db, { id: setId, parentId, name: acquisitionSetName(area), sortOrder: 0, timestamp: importedAt }))
      result.createdSetIds.push(setId)
    }

    resulting.forEach((member, position) => {
      const channel = member.channel
      const color = resolveChannelColor(channel)
      const slot = setId ? `C${position + 1}` : null
      if (member.state === 'new') {
        const item = member.prepared as PreparedImportFile
        preparedNew.push(item)
        changes.push({
          tableName: 'filesystem_items',
          entityId: item.imageId,
          updateFn: () =>
            db
              .prepare(`INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES (?, ?, 'image', ?, 0, 0, ?, ?)`)
              .run(item.imageId, parentId, item.name, item.timestamp, item.timestamp)
        })
        changes.push({
          tableName: 'images',
          entityId: item.imageId,
          updateFn: () =>
            db
              .prepare(
                `INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, uploaded_at, last_edited_at,
                   image_set_id, channel_slot, channel_title, channel_color, channel_tint_off,
                   pixel_format, display_min, display_max, resolution_x, resolution_y, resolution_units, resolution_unit_name,
                   acquisition_id, channel_raw_label, channel_excitation_nm, channel_emission_nm, acq_settings_text,
                   nominal_max, saturation_value, instrument_min, instrument_max, display_gamma, inverted, duplicate_of_image_id)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
              )
              .run(
                item.imageId,
                item.finalMimeType,
                item.name,
                item.pixelWidth,
                item.pixelHeight,
                item.file.fileSizeBytes,
                item.file.hash,
                item.timestamp,
                item.timestamp,
                setId,
                slot,
                setId ? channel.label : null,
                setId ? color : null,
                setId && color ? 0 : 1, // a channel with a colour is shown tinted (§8.7); without one it stays "Original"
                item.prepared.pixelFormat,
                item.prepared.displayMin,
                item.prepared.displayMax,
                item.prepared.resolution?.x ?? null,
                item.prepared.resolution?.y ?? null,
                item.prepared.resolution?.units ?? null,
                item.prepared.resolution?.unitName ?? null,
                acquisitionId,
                channel.rawLabel,
                channel.wavelengthEx !== undefined ? Math.round(channel.wavelengthEx) : null,
                channel.wavelengthEm !== undefined ? Math.round(channel.wavelengthEm) : null,
                channel.acqSettingsText ?? null,
                item.prepared.nominalMax,
                item.prepared.saturationValue,
                channel.displayWindow ? channel.displayWindow.min : null, // the instrument's own window (R3); display_min/max are written exactly as before
                channel.displayWindow ? channel.displayWindow.max : null,
                item.prepared.displayGamma,
                item.prepared.displayInverted ? 1 : 0, // a registered format may ask for dark-on-white at import (Bio-Rad chemi); display only
                member.copyOf
              )
        })
        result.createdImageIds.push(item.imageId)
        result.members.push({ scanArea: area.name, label: channel.label, memberPath: channel.memberPath, imageId: item.imageId, status: 'created', reason: null })
      } else {
        // an existing STANDALONE image joins the new set (it is never moved out of another set)
        const existingId = (member.existing as { id: string }).id
        if (setId) {
          changes.push({
            tableName: 'images',
            entityId: existingId,
            updateFn: () =>
              db
                .prepare(
                  `UPDATE images SET image_set_id = ?, channel_slot = ?, channel_title = ?, channel_color = ?, channel_tint_off = ?, quant_is_control = 0, last_edited_at = ? WHERE id = ?`
                )
                .run(setId, slot, channel.label, color, color ? 0 : 1, importedAt, existingId)
          })
          // §8.9.9's third trigger: standalone -> one-channel-of-a-set invalidates cached quantification results
          changes.push(...planInvalidateQuantResultsForImage(db, existingId))
          result.joinedExistingImageIds.push(existingId)
        }
        result.members.push({ scanArea: area.name, label: channel.label, memberPath: channel.memberPath, imageId: existingId, status: 'reused', reason: setId ? 'Already in the library; joined the new image set.' : 'Already in the library.' })
      }
    })

    for (const member of members) {
      if (member.state === 'new' || member.state === 'existing') continue
      const outcome: AcquisitionMemberOutcome = {
        scanArea: area.name,
        label: member.channel.label,
        memberPath: member.channel.memberPath,
        imageId: member.existing?.id ?? null,
        status: 'skipped',
        reason: member.reason ?? 'Skipped.'
      }
      result.members.push(outcome)
      result.skippedCount++
    }
  }

  if (changes.length > 0) mutateMany(db, changes)
  for (const item of preparedNew) persistPreparedStats(db, item.imageId, item.prepared) // derived data computed for the default window (Prompt 133)
  result.nothingNew = result.createdImageIds.length === 0 && result.createdSetIds.length === 0 && result.joinedExistingImageIds.length === 0
  return result
}

