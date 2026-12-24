// §8.2.5.4 - the preview card's data, built from ANY descriptor (a LI-COR zip, a folder of channel TIFFs, a zip folder without `_acq.txt`): for every channel
// its member SHA-256 / size (supplied by the caller, who has just streamed or read the bytes), its default colour and whether the library already holds it.
import { looksLikeDetailsBlock } from '../../shared/sampleInfo'
import type Database from 'better-sqlite3'
import { resolveChannelColor } from '../../shared/acquisitionColors'
import type { AcquisitionDescriptor, AcquisitionPreview, AcquisitionPreviewChannel } from '../../shared/acquisitionTypes'
import { findBinned, findExisting } from './acquisitionCommit'

// Which image/set already holds these bytes (member SHA-256, size filter first), with the names the card shows.
export function existingFor(db: Database.Database, sha256: string, size: number): Pick<AcquisitionPreviewChannel, 'status' | 'existingImageId' | 'existingName' | 'existingSetName' | 'binned'> {
  const found = sha256 === '' ? null : findExisting(db, sha256, size)
  if (!found) {
    // IM-4: bytes held only by the Recycle Bin are importable as new (the default) or restorable
    const binned = sha256 === '' ? null : findBinned(db, sha256, size)
    if (binned) return { status: 'binned', existingImageId: binned.id, existingName: binned.imageName, existingSetName: null, binned: { hiderId: binned.hider.id, hiderName: binned.hider.name, hiderType: binned.hider.type } }
    return { status: 'new', existingImageId: null, existingName: null, existingSetName: null }
  }
  const name = (db.prepare('SELECT name FROM filesystem_items WHERE id = ?').get(found.id) as { name: string } | undefined)?.name ?? null
  const setName = found.imageSetId ? ((db.prepare('SELECT name FROM filesystem_items WHERE id = ?').get(found.imageSetId) as { name: string } | undefined)?.name ?? 'an image set') : null
  return { status: 'existing', existingImageId: found.id, existingName: name, existingSetName: setName }
}

export function buildPreview(
  db: Database.Database,
  descriptor: AcquisitionDescriptor,
  hashOf: (memberPath: string) => { sha256: string; size: number } | undefined,
  fileNameOf: (memberPath: string) => string,
  extra: { separateReason?: string } = {}
): AcquisitionPreview {
  return {
    sourcePath: descriptor.source.path,
    sourceName: descriptor.source.name,
    sourceKind: descriptor.sourceKind,
    instrument: descriptor.instrument,
    user: descriptor.user,
    acquiredAt: descriptor.acquiredAt,
    warnings: descriptor.warnings,
    ...(descriptor.notes && descriptor.notes.length > 0 ? { notes: descriptor.notes } : {}),
    ...(extra.separateReason ? { separateReason: extra.separateReason } : {}),
    areas: descriptor.scanAreas.map((area) => ({
      name: area.name,
      // IM-1: a metadata DUMP in the comment (the Typhoon sample info) is not printed as a paragraph; it lives in the collapsed details
      comment: looksLikeDetailsBlock(area.comment) ? null : area.comment,
      detailsText: area.rawMetadataText ?? null,
      acquiredAt: area.acquiredAt ?? descriptor.acquiredAt,
      areaMm: area.areaMm,
      channels: area.channels.map((channel): AcquisitionPreviewChannel => {
        // a channel of a multi-channel container is keyed by (container, index): two channels of one file are never one duplicate (Prompt 139)
        const member = hashOf(channel.formatChannelIndex !== undefined ? `${channel.memberPath}#${channel.formatChannelIndex}` : channel.memberPath)
        return {
          label: channel.label,
          rawLabel: channel.rawLabel,
          fileName: fileNameOf(channel.memberPath),
          sizeBytes: member?.size ?? 0,
          sha256: member?.sha256 ?? '',
          color: resolveChannelColor(channel),
          ...existingFor(db, member?.sha256 ?? '', member?.size ?? 0)
        }
      })
    }))
  }
}
