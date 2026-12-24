// §8.2.5.4 (rev 234, Prompts 119 + 120) - the zip import router: classify a dropped / chosen `.zip`, build its AcquisitionDescriptor, show the preview (analysis:
// nothing written) and commit it (extraction to an app-controlled temp folder, ONE commitAcquisition, temp folder removed in a finally).
//   - a folder with LI-COR channel TIFFs (`<ImageId>_<A>Ex-<B>Em.TIF`) -> the LI-COR reader (its `_acq.txt` when present, else the TIFF tags + a warning);
//   - a folder of OTHER TIFFs, no `_acq.txt`: the same-stem channel-folder rule of §8.2.5.7 (shared/channelFolder.ts) - the SAME code a dropped folder uses;
//   - anything else in the zip is ignored (with a warning when a folder holds TIFFs that fit neither).
// The analysis never keeps member bytes on disk (they are streamed through SHA-256), except the few TIFFs of a channel folder, which are extracted to the temp
// folder just long enough to read their headers.
import type Database from 'better-sqlite3'
import path from 'node:path'
import fsp from 'node:fs/promises'
import { planChannelFolder } from '../../shared/channelFolder'
import type { AcquisitionChoices, AcquisitionDescriptor, AcquisitionPreview, AcquisitionScanArea, CommitAcquisitionResult } from '../../shared/acquisitionTypes'
import { commitAcquisition } from './acquisitionCommit'
import { buildPreview } from './acquisitionPreview'
import { describeLooseTiffs } from './describeLooseTiffs'
import { sha256Stream } from './hash'
import { buildLicorDescriptor, clxSummaryLine, parseClxChannelFileName, parseLicorChannelFileName, type LicorFolderInput } from './licorReader'
import { readTiffInfo } from './tiffReader'
import { listZipEntries, readZipMembers, safeTempName, withZipTempDir, ZipSafetyError, type ZipEntryInfo } from './zipReader'

export type ZipAnalysis =
  | { kind: 'acquisition'; preview: AcquisitionPreview }
  | { kind: 'none'; message: string } // a valid zip with no scan data in it
  | { kind: 'refused'; message: string } // damaged / unsafe / too big

const ACQ_RE = /_acq\.txt$/i
const TIFF_RE = /\.tiff?$/i
const ACQ_MEMORY_CAP = 5 * 1024 * 1024

function folderOf(entryName: string): string {
  const slash = entryName.lastIndexOf('/')
  return slash === -1 ? '' : entryName.slice(0, slash)
}
function baseOf(entryName: string): string {
  return entryName.slice(entryName.lastIndexOf('/') + 1)
}
function messageOf(error: unknown): string {
  if (error instanceof ZipSafetyError) return error.message
  return error instanceof Error ? error.message : String(error)
}

interface FolderGroup {
  acq: ZipEntryInfo | null
  tiffs: ZipEntryInfo[] // LI-COR channel files (Odyssey M `<A>Ex-<B>Em`, or CLx bare-wavelength files beside their `_acq.txt`)
  otherTiffs: ZipEntryInfo[] // any other TIFF (candidates for the same-stem channel-folder rule)
  analysis: string[] // Empiria Studio sidecar kinds found beside the channels (`lane`, `shape`, `west`): never imported
}

const ANALYSIS_RE = /^(.+)_(lane|shape|west)\.txt$/i

function groupEntries(entries: ZipEntryInfo[]): Map<string, FolderGroup> {
  const folders = new Map<string, FolderGroup>()
  const clxCandidates: Array<{ key: string; entry: ZipEntryInfo; imageId: string }> = []
  const folderOfKey = (key: string): FolderGroup => {
    const found = folders.get(key) ?? { acq: null, tiffs: [], otherTiffs: [], analysis: [] }
    folders.set(key, found)
    return found
  }
  for (const entry of entries) {
    if (entry.isDirectory) continue
    const key = folderOf(entry.name)
    const base = baseOf(entry.name)
    const isAcq = ACQ_RE.test(entry.name)
    const isTiff = TIFF_RE.test(entry.name)
    if (!isAcq && !isTiff) {
      const sidecar = ANALYSIS_RE.exec(base)
      if (sidecar) {
        const group = folderOfKey(key)
        const kind = sidecar[2].toLowerCase()
        if (!group.analysis.includes(kind)) group.analysis.push(kind)
      }
      continue // any other file (a thumbnail `_TH.jpg` included) is ignored
    }
    // a folder is remembered even when it holds only TIFFs that are NOT LI-COR channel files, so the reader can say it skipped it
    const folder = folderOfKey(key)
    if (isAcq) folder.acq = folder.acq ?? entry
    else if (parseLicorChannelFileName(base) !== null) folder.tiffs.push(entry)
    else {
      const clx = parseClxChannelFileName(base)
      if (clx) clxCandidates.push({ key, entry, imageId: clx.imageId })
      else folder.otherTiffs.push(entry)
    }
  }
  // Prompt 140 (§8.2.5.9): `<ImageId>_<digits>.TIF` is a CLx channel file ONLY beside `<ImageId>_acq.txt`; otherwise it is just another TIFF
  for (const { key, entry, imageId } of clxCandidates) {
    const folder = folders.get(key) as FolderGroup
    if (folder.acq && baseOf(folder.acq.name).toLowerCase() === `${imageId}_acq.txt`.toLowerCase()) folder.tiffs.push(entry)
    else folder.otherTiffs.push(entry)
  }
  return folders
}

function sortedFolders(groups: Map<string, FolderGroup>): Array<[string, FolderGroup]> {
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
}

// Folders of non-LI-COR TIFFs that may form a channel group (no LI-COR channel files, no _acq.txt, >= 2 TIFFs).
function channelFolderCandidates(groups: Map<string, FolderGroup>): Array<[string, FolderGroup]> {
  return sortedFolders(groups).filter(([, g]) => g.tiffs.length === 0 && g.acq === null && g.otherTiffs.length >= 2)
}

// Applies the §8.2.5.7 rule to the candidate folders, reading each member's header from `files` (temp copies). Returns one scan area per grouped folder
// (descriptor channels point at the temp files) and a warning for every folder that failed the rule.
function channelFolderAreas(candidates: Array<[string, FolderGroup]>, files: Map<string, string>): { areas: AcquisitionScanArea[]; warnings: string[]; instrument: AcquisitionDescriptor['instrument'] } {
  const areas: AcquisitionScanArea[] = []
  const warnings: string[] = []
  let instrument: AcquisitionDescriptor['instrument'] = null
  for (const [folder, group] of candidates) {
    const present = group.otherTiffs.filter((t) => files.has(t.name))
    const plan = planChannelFolder(
      present.map((t) => {
        try {
          const info = readTiffInfo(files.get(t.name) as string)
          return { name: baseOf(t.name), width: info.width > 0 ? info.width : null, height: info.height > 0 ? info.height : null }
        } catch {
          return { name: baseOf(t.name), width: null, height: null }
        }
      })
    )
    const where = folder === '' ? 'the zip root' : `"${folder}"`
    if (!plan.ok) {
      warnings.push(`${where} was not imported as a channel group: ${plan.reason}`)
      continue
    }
    const byBase = new Map(present.map((t) => [baseOf(t.name), t]))
    const ordered = plan.channels.map((c) => files.get((byBase.get(c.name) as ZipEntryInfo).name) as string)
    const described = describeLooseTiffs(ordered, { labels: plan.channels.map((c) => c.label), areaName: plan.stem })
    areas.push(described.scanAreas[0])
    instrument = instrument ?? described.instrument
  }
  return { areas, warnings, instrument }
}

// FA-5 (Prompt 175, user decision): one refusal for a zip with no scanner images on every import surface (Explorer, the Import strip, Browse, a drop), with its
// name so a batch says which file. Nothing in it is imported. (A zip OF zips keeps its own message.)
export function noScannerImages(zipName: string): string {
  return `This zip has no scanner images: ${zipName}`
}

// ---------- analysis (nothing is written to the library, nothing is left on disk) ----------
export async function analyseAcquisitionZip(db: Database.Database, zipPath: string): Promise<ZipAnalysis> {
  const zipName = path.basename(zipPath)
  try {
    const entries = await listZipEntries(zipPath)
    const groups = groupEntries(entries)
    const candidates = channelFolderCandidates(groups)
    if (![...groups.values()].some((f) => f.tiffs.length > 0) && candidates.length === 0) {
      // Prompt 140 (§8.2.5.9): a zip OF zips (an Odyssey / Image Studio download): never opened recursively, said plainly
      const innerZips = entries.filter((e) => !e.isDirectory && /\.zip$/i.test(e.name)).length
      if (innerZips > 0) return { kind: 'none', message: `${zipName} contains ${innerZips} zip file${innerZips === 1 ? '' : 's'} - import them one at a time.` }
      return { kind: 'none', message: noScannerImages(zipName) }
    }

    const wantedAcq = new Set([...groups.values()].flatMap((f) => (f.acq ? [f.acq.name] : [])))
    const wantedTiffs = new Set([...groups.values()].flatMap((f) => f.tiffs.map((t) => t.name)))
    const candidateNames = new Set(candidates.flatMap(([, g]) => g.otherTiffs.map((t) => t.name)))
    // a folder with no _acq.txt needs the TIFF tags for its instrument; a CLx folder needs tag 305 (the software) of its first channel
    const needTags = sortedFolders(groups).filter(([, g]) => g.tiffs.length > 0 && (g.acq === null || g.tiffs.some((t) => parseClxChannelFileName(baseOf(t.name)) !== null)))
    const tagMembers = new Set(needTags.map(([, g]) => g.tiffs[0].name))

    return await withZipTempDir(async (dir) => {
      // pass 1: _acq.txt in memory, LI-COR channel TIFFs hashed only; candidate TIFFs (and one TIFF of each folder with no _acq.txt) extracted for their headers
      const members = await readZipMembers(
        zipPath,
        (entry) => (wantedAcq.has(entry.name) ? 'memory' : candidateNames.has(entry.name) || tagMembers.has(entry.name) ? 'file' : wantedTiffs.has(entry.name) ? 'hash' : 'skip'),
        { destFor: (entry, index) => path.join(dir, safeTempName(index, entry.name)), memoryCapBytes: ACQ_MEMORY_CAP }
      )
      const byName = new Map(members.map((m) => [m.name, m]))
      const licorFolders: LicorFolderInput[] = sortedFolders(groups)
        .filter(([, g]) => g.tiffs.length > 0 || g.acq !== null || (g.otherTiffs.length > 0 && !candidates.some(([, c]) => c === g)))
        .map(([folder, group]) => ({
          folder,
          acqText: group.acq ? (byName.get(group.acq.name)?.bytes?.toString('utf8') ?? null) : null,
          tiffs: group.tiffs.map((t) => ({ entryName: t.name, fileName: baseOf(t.name), memberPath: t.name })),
          analysisFiles: [...group.analysis].sort()
        }))
      const tempOf = new Map(members.filter((m) => m.filePath).map((m) => [m.name, m.filePath as string]))
      const licor = buildLicorDescriptor({
        source: { path: zipPath, name: zipName, sha256: null, sizeBytes: null },
        folders: licorFolders,
        tiffFallback: (folder) => {
          const first = [...groups.get(folder.folder)!.tiffs][0]
          const temp = first ? tempOf.get(first.name) : undefined
          if (!temp) return null
          try {
            const info = readTiffInfo(temp)
            return { vendor: info.text.make, model: info.text.model, name: info.text.artist, software: info.text.software }
          } catch {
            return null
          }
        }
      })
      const folderPart = channelFolderAreas(candidates, tempOf)
      // channel-folder members are previewed by their ENTRY name, not the temp path
      const entryOfTemp = new Map([...tempOf.entries()].map(([entry, temp]) => [temp, entry]))
      for (const area of folderPart.areas) for (const channel of area.channels) channel.memberPath = entryOfTemp.get(channel.memberPath) ?? channel.memberPath
      const descriptor: AcquisitionDescriptor = {
        ...licor,
        sourceKind: licor.scanAreas.length > 0 ? 'licor-zip' : 'channel-folder',
        instrument: licor.instrument ?? folderPart.instrument,
        warnings: [...licor.warnings, ...folderPart.warnings],
        ...(licor.notes && licor.notes.length > 0 ? { notes: licor.notes } : {}),
        scanAreas: [...licor.scanAreas, ...folderPart.areas]
      }
      if (descriptor.scanAreas.length === 0) return { kind: 'none', message: noScannerImages(zipName) } as ZipAnalysis
      const preview = buildPreview(db, descriptor, (memberPath) => {
        const member = byName.get(memberPath)
        return member ? { sha256: member.sha256, size: member.size } : undefined
      }, baseOf)
      const summaryLine = clxSummaryLine(descriptor)
      return { kind: 'acquisition', preview: { ...preview, ...(summaryLine ? { summaryLine } : {}), ...(descriptor.analysisNames && descriptor.analysisNames.length > 0 ? { analysisNote: `Analysis files not imported: ${descriptor.analysisNames.join(', ')}` } : {}) } } as ZipAnalysis
    })
  } catch (error) {
    return { kind: 'refused', message: `${zipName} could not be imported: ${messageOf(error)}` }
  }
}

// ---------- commit ----------
export async function commitAcquisitionZip(
  db: Database.Database,
  projectRoot: string,
  zipPath: string,
  choices: AcquisitionChoices,
  parentId: string | null
): Promise<CommitAcquisitionResult> {
  const empty = (error: string): CommitAcquisitionResult => ({ ok: false, error, createdImageIds: [], createdSetIds: [], acquisitionIds: [], joinedExistingImageIds: [], members: [], skippedCount: 0, nothingNew: true, failed: [] })
  try {
    const stat = await fsp.stat(zipPath)
    const entries = await listZipEntries(zipPath)
    const groups = groupEntries(entries)
    const candidates = channelFolderCandidates(groups)
    return await withZipTempDir(async (dir) => {
      const wantedAcq = new Set([...groups.values()].flatMap((f) => (f.acq ? [f.acq.name] : [])))
      const wantedTiffs = new Set([...groups.values()].flatMap((f) => [...f.tiffs, ...(candidates.some(([, c]) => c === f) ? f.otherTiffs : [])].map((t) => t.name)))
      const members = await readZipMembers(zipPath, (entry) => (wantedAcq.has(entry.name) ? 'memory' : wantedTiffs.has(entry.name) ? 'file' : 'skip'), {
        destFor: (entry, index) => path.join(dir, safeTempName(index, entry.name)),
        memoryCapBytes: ACQ_MEMORY_CAP
      })
      const byName = new Map(members.map((m) => [m.name, m]))
      // give every extracted member its real file name (images are named after the file): move each into its own folder
      const named = new Map<string, string>()
      for (const member of members) {
        if (!member.filePath) continue
        const sub = path.join(dir, `m-${path.basename(member.filePath, path.extname(member.filePath))}`)
        await fsp.mkdir(sub, { recursive: true })
        const renamed = path.join(sub, baseOf(member.name))
        await fsp.rename(member.filePath, renamed)
        named.set(member.name, renamed)
      }
      const licorFolders: LicorFolderInput[] = sortedFolders(groups)
        .filter(([, g]) => g.tiffs.length > 0 || g.acq !== null || (g.otherTiffs.length > 0 && !candidates.some(([, c]) => c === g)))
        .map(([folder, group]) => ({
          folder,
          acqText: group.acq ? (byName.get(group.acq.name)?.bytes?.toString('utf8') ?? null) : null,
          tiffs: group.tiffs.map((t) => ({ entryName: t.name, fileName: baseOf(t.name), memberPath: named.get(t.name) ?? '' })),
          analysisFiles: [...group.analysis].sort()
        }))
      const zipHash = await sha256Stream(zipPath)
      const licor = buildLicorDescriptor({
        source: { path: zipPath, name: path.basename(zipPath), sha256: zipHash, sizeBytes: stat.size },
        folders: licorFolders,
        tiffFallback: (folder) => {
          const first = folder.tiffs.find((t) => t.memberPath)
          if (!first) return null
          try {
            const info = readTiffInfo(first.memberPath)
            return { vendor: info.text.make, model: info.text.model, name: info.text.artist, software: info.text.software }
          } catch {
            return null
          }
        }
      })
      const folderPart = channelFolderAreas(candidates, named)
      const descriptor: AcquisitionDescriptor = {
        ...licor,
        sourceKind: licor.scanAreas.length > 0 ? 'licor-zip' : 'channel-folder',
        instrument: licor.instrument ?? folderPart.instrument,
        warnings: [...licor.warnings, ...folderPart.warnings],
        ...(licor.notes && licor.notes.length > 0 ? { notes: licor.notes } : {}),
        scanAreas: [...licor.scanAreas, ...folderPart.areas]
      }
      if (descriptor.scanAreas.length === 0) return empty(noScannerImages(path.basename(zipPath)))
      return commitAcquisition(db, projectRoot, descriptor, choices, parentId)
    })
  } catch (error) {
    return empty(`${path.basename(zipPath)} could not be imported: ${messageOf(error)}`)
  }
}
