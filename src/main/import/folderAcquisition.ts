// §8.2.5.7 (rev 234, Prompt 120) - a dropped FOLDER (or a directory chosen in the navigator / Import strip) of same-stem channel TIFFs becomes ONE acquisition
// and ONE image set. The folder is scanned NON-recursively for TIFFs; the stem rule lives in shared/channelFolder.ts. The same preview card as a zip is used.
// A folder that fails the rule (or holds only one TIFF) is NOT grouped: its TIFFs import as separate images and the card says why.
import type Database from 'better-sqlite3'
import fs from 'node:fs/promises'
import path from 'node:path'
import { planChannelFolder, type ChannelFolderFile } from '../../shared/channelFolder'
import type { AcquisitionChoices, AcquisitionDescriptor, AcquisitionPreview, CommitAcquisitionResult } from '../../shared/acquisitionTypes'
import { commitAcquisition } from './acquisitionCommit'
import { buildPreview } from './acquisitionPreview'
import { describeLooseTiffs } from './describeLooseTiffs'
import { detectImageMimeType, MIME_SNIFF_LENGTH } from './fileSignature'
import { sha256Stream } from './hash'
import { readHeader } from './importPipeline'
import { readTiffInfo } from './tiffReader'
import { analyseIbrightFolder, commitIbrightFolder } from './ibrightAcquisition'

export type FolderAnalysis =
  | { kind: 'acquisition'; preview: AcquisitionPreview }
  | { kind: 'separate'; preview: AcquisitionPreview } // preview.separateReason says why; the TIFFs import as separate images
  | { kind: 'none' } // fewer than 2 TIFFs: the ordinary folder import applies unchanged

// The TIFFs directly inside `folderPath` (never descending), by magic bytes, in name order.
export async function listFolderTiffs(folderPath: string): Promise<string[]> {
  const out: string[] = []
  let entries
  try {
    entries = await fs.readdir(folderPath, { withFileTypes: true })
  } catch {
    return out
  }
  entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }))
  for (const entry of entries) {
    if (!entry.isFile() || entry.isSymbolicLink()) continue
    if (!/\.tiff?$/i.test(entry.name)) continue
    const file = path.join(folderPath, entry.name)
    try {
      if (detectImageMimeType(await readHeader(file, MIME_SNIFF_LENGTH)) === 'image/tiff') out.push(file)
    } catch {
      // unreadable: left out
    }
  }
  return out
}

function filesWithSizes(paths: string[]): ChannelFolderFile[] {
  return paths.map((file) => {
    try {
      const info = readTiffInfo(file)
      return { name: path.basename(file), width: info.width > 0 ? info.width : null, height: info.height > 0 ? info.height : null }
    } catch {
      return { name: path.basename(file), width: null, height: null }
    }
  })
}

// Build the one-scan-area descriptor for a folder that passed the rule; null when it does not.
export function describeChannelFolder(folderPath: string, tiffPaths: string[]): { descriptor: AcquisitionDescriptor } | { reason: string } {
  const plan = planChannelFolder(filesWithSizes(tiffPaths))
  if (!plan.ok) return { reason: plan.reason }
  const byName = new Map(tiffPaths.map((p) => [path.basename(p), p]))
  const ordered = plan.channels.map((c) => byName.get(c.name) as string)
  const descriptor = describeLooseTiffs(ordered, {
    labels: plan.channels.map((c) => c.label),
    areaName: plan.stem,
    source: { path: folderPath, name: path.basename(folderPath) || folderPath }
  })
  return { descriptor }
}

export async function analyseChannelFolder(db: Database.Database, folderPath: string): Promise<FolderAnalysis> {
  const tiffs = await listFolderTiffs(folderPath)
  if (tiffs.length < 2) return { kind: 'none' }
  // Prompt 158: a folder that is an iBright export (every TIFF belongs to a scan with a raw file) -> ONE card, one scan area per scan, raws only; the renders and the .g2i
  // are listed as not imported. (The same-stem rule would refuse it - the renders differ in size - and import every render as an image.)
  const ibright = await analyseIbrightFolder(db, folderPath, tiffs)
  if (ibright) return { kind: 'acquisition', preview: ibright }
  const described = describeChannelFolder(folderPath, tiffs)
  const hashes = new Map<string, { sha256: string; size: number }>()
  const hashAll = async (paths: string[]): Promise<void> => {
    for (const file of paths) hashes.set(file, { sha256: await sha256Stream(file), size: (await fs.stat(file)).size })
  }
  if ('descriptor' in described) {
    await hashAll(described.descriptor.scanAreas[0].channels.map((c) => c.memberPath))
    return { kind: 'acquisition', preview: buildPreview(db, described.descriptor, (p) => hashes.get(p), (p) => path.basename(p)) }
  }
  // not grouped: a "scan" of plain images, listed so the card can show what will be imported and why they are not one set
  const loose = describeLooseTiffs(tiffs, { areaName: path.basename(folderPath) || 'Folder', source: { path: folderPath, name: path.basename(folderPath) || folderPath } })
  await hashAll(tiffs)
  return { kind: 'separate', preview: buildPreview(db, loose, (p) => hashes.get(p), (p) => path.basename(p), { separateReason: described.reason }) }
}

export async function commitChannelFolder(
  db: Database.Database,
  projectRoot: string,
  folderPath: string,
  choices: AcquisitionChoices,
  parentId: string | null
): Promise<CommitAcquisitionResult> {
  const fail = (error: string): CommitAcquisitionResult => ({ ok: false, error, createdImageIds: [], createdSetIds: [], acquisitionIds: [], joinedExistingImageIds: [], members: [], skippedCount: 0, nothingNew: true, failed: [] })
  const tiffs = await listFolderTiffs(folderPath)
  const ibright = await commitIbrightFolder(db, projectRoot, folderPath, tiffs, choices, parentId)
  if (ibright) return ibright
  const described = describeChannelFolder(folderPath, tiffs)
  if (!('descriptor' in described)) return fail(`These TIFFs are not channels of one scan: ${described.reason}`)
  return commitAcquisition(db, projectRoot, described.descriptor, choices, parentId)
}
