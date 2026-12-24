// Prompt 158 (§8.2.6 Rev 255) - an iBright export in a DROP: ONE card per scan through the same preview card and commitAcquisition path as the other instrument readers
// (one undo step). Grouping is by what was dropped: picked files are bucketed by (folder, scan) - a bucket with a `_raw` file is one card built from THOSE files only (a
// single raw = a one-channel acquisition); a bucket with no raw leaves its renders to the ordinary import and refuses its `.g2i`. A dropped folder is all its files.
import type Database from 'better-sqlite3'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { AcquisitionChoices, AcquisitionPreview, CommitAcquisitionResult } from '../../shared/acquisitionTypes'
import type { ImportAnalysisResult } from '../../shared/importTypes'
import { commitAcquisition } from './acquisitionCommit'
import { buildPreview } from './acquisitionPreview'
import { sha256Stream } from './hash'
import { bucketIbrightFiles, classifyIbrightFile, describeIbrightFolder, describeIbrightScan, G2I_REFUSAL, IBRIGHT_FORMAT_LABEL, type IbrightDescribed, type IbrightScanFiles } from './ibrightReader'

// The picked files behind each card still waiting for Import, keyed by the card's sourcePath (its first raw file): the commit imports exactly these, never the folder's other files.
const pendingScans = new Map<string, IbrightScanFiles>()
export function isPendingIbrightCard(filePath: string): boolean {
  return pendingScans.has(filePath)
}

async function previewOf(db: Database.Database, described: IbrightDescribed, sourcePath: string): Promise<AcquisitionPreview> {
  const hashes = new Map<string, { sha256: string; size: number }>()
  for (const channel of described.descriptor.scanAreas.flatMap((a) => a.channels)) hashes.set(channel.memberPath, { sha256: await sha256Stream(channel.memberPath), size: (await fs.stat(channel.memberPath)).size })
  const preview = buildPreview(db, described.descriptor, (p) => hashes.get(p), (p) => path.basename(p))
  return {
    ...preview,
    sourcePath,
    unconfirmedFormat: true, // REAL-FILE (one scan; rule 5)
    formatLabel: IBRIGHT_FORMAT_LABEL,
    summaryLine: described.summaryLine,
    ...(described.noteLines.length > 0 ? { analysisNote: described.noteLines.join('\n') } : {})
  }
}

// What each iBright file of a picked batch becomes: an `acquisition` result (the card, on the bucket's first raw), `null` (covered by that card: skipped), or a `rejected`
// result (a `.g2i` with no raw in the drop). Files not in the map (non-iBright files, renders of a bucket with no raw) take the ordinary import unchanged.
export async function analyseIbrightBatch(db: Database.Database, paths: readonly string[]): Promise<Map<string, ImportAnalysisResult | null>> {
  const out = new Map<string, ImportAnalysisResult | null>()
  for (const bucket of bucketIbrightFiles(paths).values()) {
    if (bucket.raws.length === 0) {
      for (const g of bucket.g2i) out.set(g, { path: g, status: 'rejected', reason: G2I_REFUSAL })
      continue
    }
    const lead = bucket.raws[0].file
    const described = describeIbrightScan(bucket) as IbrightDescribed
    pendingScans.set(lead, bucket)
    out.set(lead, { path: lead, status: 'acquisition', preview: await previewOf(db, described, lead) })
    for (const f of [...bucket.raws.slice(1).map((r) => r.file), ...bucket.renders.map((r) => r.file), ...bucket.g2i]) out.set(f, null)
  }
  return out
}

const failed = (error: string): CommitAcquisitionResult => ({ ok: false, error, createdImageIds: [], createdSetIds: [], acquisitionIds: [], joinedExistingImageIds: [], members: [], skippedCount: 0, nothingNew: true, failed: [] })

export async function commitIbrightFile(db: Database.Database, projectRoot: string, filePath: string, choices: AcquisitionChoices, parentId: string | null): Promise<CommitAcquisitionResult> {
  const bucket = pendingScans.get(filePath)
  if (!bucket) return failed('This iBright card is no longer open. Drop the files again.')
  // the files must still be what they were (each still an iBright raw of this scan)
  for (const raw of bucket.raws) {
    const now = classifyIbrightFile(raw.file)
    if (!now || now.kind !== 'raw' || now.scan.toLowerCase() !== bucket.scan.toLowerCase()) return failed(`${path.basename(raw.file)} is no longer an iBright raw file. Drop the files again.`)
  }
  const result = await commitAcquisition(db, projectRoot, (describeIbrightScan(bucket) as IbrightDescribed).descriptor, choices, parentId)
  if (result.ok) pendingScans.delete(filePath)
  return result
}

// ---- a dropped folder (mode 'folder': committed by `acquisition:commitFolder` with the folder path)
export async function analyseIbrightFolder(db: Database.Database, dir: string, tiffPaths: readonly string[]): Promise<AcquisitionPreview | null> {
  const described = describeIbrightFolder(dir, tiffPaths)
  return described ? previewOf(db, described, dir) : null
}
export async function commitIbrightFolder(db: Database.Database, projectRoot: string, dir: string, tiffPaths: readonly string[], choices: AcquisitionChoices, parentId: string | null): Promise<CommitAcquisitionResult | null> {
  const described = describeIbrightFolder(dir, tiffPaths)
  return described ? commitAcquisition(db, projectRoot, described.descriptor, choices, parentId) : null
}
