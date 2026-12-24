// §8.2.6 (rev 240, Prompts 130 / 131) - ONE file read by a registered instrument format (Typhoon .gel, Bio-Rad .1sc) becomes ONE acquisition with ONE image, through
// the same descriptor -> preview card -> commitAcquisition path as a LI-COR zip. A SYNTHETIC-ONLY format is offered only while `Experimental instrument formats` is
// on; the original is stored byte-for-byte and decoded into the float cache by the format (prepareOriginal).
import type Database from 'better-sqlite3'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { AcquisitionChannelDescriptor, AcquisitionChoices, AcquisitionDescriptor, AcquisitionPreview, AcquisitionScanArea, CommitAcquisitionResult } from '../../shared/acquisitionTypes'
import { commitAcquisition } from './acquisitionCommit'
import { buildPreview } from './acquisitionPreview'
import { REFUSAL_ONLY_EXTENSIONS } from '../../shared/fileNavTypes'
import { channelKeyHash } from './formats/channelIndex'
import { FormatRefusal, type FormatDescription, type InstrumentFormat } from './formats/types'
import { identifyInstrumentFormat, INSTRUMENT_FORMATS } from './formats/registry'
import { sha256Stream } from './hash'
import { commitIbrightFile, isPendingIbrightCard } from './ibrightAcquisition'

export type FormatFileAnalysis =
  | { kind: 'acquisition'; preview: AcquisitionPreview }
  | { kind: 'rejected'; reason: string } // the file IS this format but cannot be read honestly (unknown encoding, truncated ...)
  | { kind: 'none' } // no registered format claims the file: the ordinary import applies unchanged

// What a picked file becomes. One of three shapes (Prompt 139):
//   * a MULTI-CHANNEL source (a Bio-Rad .mscn): ONE scan area, N channels in file order, every channel's member = the same container file + its channel index;
//   * a SERIES (Typhoon .set / [CyN] files): ONE scan area, one channel per member file (each its own pair);
//   * otherwise one file = one area = one channel (unchanged for .gel, .1sc, .scn, a lone Typhoon pair).
interface DescribedFormatFile {
  descriptor: AcquisitionDescriptor
  summaryLine: string | undefined
}

function channelOf(memberPath: string, label: string, description: FormatDescription, formatId: string, index?: number): AcquisitionChannelDescriptor {
  return {
    memberPath,
    label: description.channel?.label ?? label,
    rawLabel: description.channel?.rawLabel ?? label,
    kind: description.channel?.kind ?? 'unknown',
    ...(description.channel?.wavelengthEx !== undefined ? { wavelengthEx: description.channel.wavelengthEx } : {}),
    ...(description.channel?.wavelengthEm !== undefined ? { wavelengthEm: description.channel.wavelengthEm } : {}),
    colorHint: description.channel?.colorHint ?? null,
    displayWindow: null,
    ...(description.settingsText ? { acqSettingsText: description.settingsText } : {}),
    formatId,
    ...(index !== undefined ? { formatChannelIndex: index } : {})
  }
}

export function describeFormatFileFull(filePath: string, format: InstrumentFormat): DescribedFormatFile {
  const base = (memberPath: string, stem: string, area: Partial<AcquisitionScanArea>, first: FormatDescription, channels: AcquisitionChannelDescriptor[], warnings: string[], notes: string[] = []): AcquisitionDescriptor => ({
    sourceKind: format.sourceKind,
    source: { path: memberPath, name: path.basename(memberPath), sha256: null, sizeBytes: null },
    instrument: first.instrument,
    acquiredAt: first.acquiredAt,
    user: null,
    comment: null,
    warnings,
    ...(notes.length > 0 ? { notes } : {}),
    scanAreas: [{ name: stem, comment: first.comment, areaMm: null, rawMetadataText: first.rawMetadataText, channels, ...area }]
  })

  const members = format.series?.(filePath) ?? null
  if (members && members.length > 1) {
    const descriptions = members.map((member) => format.describe(member))
    const stem = path.basename(members[0], path.extname(members[0])).replace(/-\[[^\]]+\]$/, '')
    const channels = members.map((member, i) => channelOf(member, path.basename(member, path.extname(member)), descriptions[i], format.id))
    const raw = descriptions.map((d, i) => `--- ${channels[i].label} ---\n${d.rawMetadataText}`).join('\n')
    return {
      descriptor: base(members[0], stem, { rawMetadataText: raw }, descriptions[0], channels, [...new Set(descriptions.flatMap((d) => d.warnings))], [...new Set(descriptions.flatMap((d) => d.notes ?? []))]),
      summaryLine: format.seriesSummary?.(descriptions)
    }
  }
  const multi = format.channels ? format.channels(filePath) : null
  if (multi && multi.length > 1) {
    const stem = path.basename(filePath, path.extname(filePath))
    const channels = multi.map((channel, i) => channelOf(filePath, channel.label, channel.description, format.id, i))
    const raw = multi.map((c, i) => `--- ${channels[i].label} ---\n${c.description.rawMetadataText}`).join('\n')
    return {
      descriptor: base(filePath, stem, { rawMetadataText: raw }, multi[0].description, channels, [...new Set(multi.flatMap((c) => c.description.warnings))], [...new Set(multi.flatMap((c) => c.description.notes ?? []))]),
      summaryLine: multi[0].description.containerSummaryLine
    }
  }
  const description = format.describe(filePath)
  // a PAIRED format: the stored original is the file the reader names (the .img when the .inf was picked)
  const memberPath = description.memberPath ?? filePath
  const stem = path.basename(memberPath, path.extname(memberPath))
  return { descriptor: base(memberPath, stem, {}, description, [channelOf(memberPath, stem, description, format.id)], description.warnings, description.notes ?? []), summaryLine: description.summaryLine }
}

export function describeFormatFile(filePath: string, format: InstrumentFormat): AcquisitionDescriptor {
  return describeFormatFileFull(filePath, format).descriptor
}

// §8.2.6 rule 2: a format whose best level is SYNTHETIC-ONLY is offered only while `Experimental instrument formats` is on; REAL-FILE / CONFIRMED formats are
// always offered (REAL-FILE ones carry the `Unconfirmed format` flag on the card).
export function isOfferedFormat(format: InstrumentFormat, experimental: boolean): boolean {
  return format.confidence !== 'SYNTHETIC-ONLY' || experimental
}

// Prompt 136: the extensions of the formats offered right now (the one list behind the strip, the Browse dialog's default filter and the drop path).
export function offeredInstrumentExtensions(experimental: boolean): string[] {
  const out: string[] = []
  for (const format of INSTRUMENT_FORMATS) if (isOfferedFormat(format, experimental)) for (const ext of format.extensions) if (!out.includes(ext)) out.push(ext)
  // Prompt 158: the iBright `.g2i` is listed ONLY so it can be picked and get its plain refusal (it is never read); the iBright TIFFs are already `.tif`
  for (const ext of REFUSAL_ONLY_EXTENSIONS) if (!out.includes(ext)) out.push(ext)
  return out
}

export async function analyseFormatFile(db: Database.Database, filePath: string, experimental: boolean): Promise<FormatFileAnalysis> {
  const format = identifyInstrumentFormat(filePath)
  if (!format || !isOfferedFormat(format, experimental)) return { kind: 'none' }
  let described: DescribedFormatFile
  try {
    described = describeFormatFileFull(filePath, format)
  } catch (error) {
    if (error instanceof FormatRefusal) return { kind: 'rejected', reason: `${path.basename(filePath)}: ${error.message}` }
    throw error
  }
  const descriptor = described.descriptor
  // every distinct member file is hashed once; a channel of a multi-channel container is keyed "<path>#<index>" and carries the derived channel key (spec 4b)
  const fileHashes = new Map<string, { sha256: string; size: number }>()
  for (const channel of descriptor.scanAreas.flatMap((area) => area.channels)) {
    if (!fileHashes.has(channel.memberPath)) fileHashes.set(channel.memberPath, { sha256: await sha256Stream(channel.memberPath), size: (await fs.stat(channel.memberPath)).size })
  }
  const hashOf = (key: string): { sha256: string; size: number } | undefined => {
    const hash = key.lastIndexOf('#')
    const whole = fileHashes.get(key)
    if (whole) return whole
    if (hash < 0) return undefined
    const container = fileHashes.get(key.slice(0, hash))
    return container ? { sha256: channelKeyHash(container.sha256, Number(key.slice(hash + 1))), size: container.size } : undefined
  }
  const preview = buildPreview(db, descriptor, hashOf, (p) => path.basename(p))
  return { kind: 'acquisition', preview: { ...preview, unconfirmedFormat: format.confidence !== 'CONFIRMED', formatLabel: format.label, ...(described.summaryLine ? { summaryLine: described.summaryLine } : {}) } }
}

export async function commitFormatFile(
  db: Database.Database,
  projectRoot: string,
  filePath: string,
  choices: AcquisitionChoices,
  parentId: string | null,
  experimental: boolean
): Promise<CommitAcquisitionResult> {
  const fail = (error: string): CommitAcquisitionResult => ({ ok: false, error, createdImageIds: [], createdSetIds: [], acquisitionIds: [], joinedExistingImageIds: [], members: [], skippedCount: 0, nothingNew: true, failed: [] })
  // Prompt 158: an iBright card commits through here too (REAL-FILE, not behind the experimental switch)
  if (isPendingIbrightCard(filePath)) return commitIbrightFile(db, projectRoot, filePath, choices, parentId)
  const format = identifyInstrumentFormat(filePath)
  if (!format) return fail('This file is no longer recognised as an instrument file.')
  if (!isOfferedFormat(format, experimental)) return fail('Experimental instrument formats is switched off in Settings > Instrument file formats.')
  let descriptor: AcquisitionDescriptor
  try {
    descriptor = describeFormatFile(filePath, format)
  } catch (error) {
    if (error instanceof FormatRefusal) return fail(error.message)
    throw error
  }
  return commitAcquisition(db, projectRoot, descriptor, choices, parentId)
}
