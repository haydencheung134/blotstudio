// §8.2.6 Rev 255 amendment (Prompt 158) - Thermo iBright 1500 exports. NOT a registered float format: the `_raw.tif` files are ordinary 16-bit greyscale TIFFs and are
// decoded by the existing 16-bit TIFF path (no new decoder, no `formatId`). This module only RECOGNISES the export (name AND Software tag), GROUPS the files of one
// scan (same `<scan>` stamp, same folder), builds the channel-folder descriptor (describeLooseTiffs) with the rule-3 labels / order / kinds / colours, and REFUSES the
// password-protected `.g2i` from its zip central directory alone (never a password, never an entry read).
//   rule 1  name `<MODE>_<MMDDYYYY>_<HHMMSS>_(<n>_<dye>)[_raw].tif` or `_(<word>)[_raw].tif`, case-insensitive, AND TIFF tag 305 starting `iBright`
//   rule 2  only `_raw` files are imported; the 8-bit renders (incl. `(Composite)`) are listed as not imported; a render with no raw is NOT imported (warning);
//           a render whose scan has no raw at all is an ordinary TIFF (this module does not claim it)
//   rule 3  order = <n>, then other words, `Membrane` last; label = dye / word; kind fluorescence / epi; colour IRDye 700 red, IRDye 800 green, Membrane none
//   rule 4  vendor / model are not in the files: only the Software tag text is kept; the stamp is zone-less local time -> acquiredAt null, stamp kept verbatim
//           in the scan details; pixel size from tags 282 / 283 / 296 (stored as-is)
//   rule 6  `.g2i`: `PK` + central-directory names `Analysis.xml` and `ch0.tif` -> refused with the exact message below
import fs from 'node:fs'
import path from 'node:path'
import type { AcquisitionDescriptor } from '../../shared/acquisitionTypes'
import { describeLooseTiffs } from './describeLooseTiffs'
import { readTiffTagTable, tagText } from './formats/tiffTags'

export const IBRIGHT_NAME = /^(?<scan>[A-Za-z]+_\d{8}_\d{6})_\((?:(?<index>\d+)_(?<dye>[^)]+)|(?<word>[^)_]+))\)(?<raw>_raw)?\.tiff?$/i
export const IBRIGHT_G2I_NAME = /^(?<scan>[A-Za-z]+_\d{8}_\d{6})\.g2i$/i
export const G2I_REFUSAL =
  'iBright .g2i files are password-protected by the instrument software and cannot be opened here. In the iBright software export the images as TIFF (keep the raw files) and import the _raw.tif files.'
export const IBRIGHT_FORMAT_LABEL = 'The iBright TIFF export reader'

export interface IbrightName {
  scan: string
  index: number | null
  dye: string | null
  word: string | null
  raw: boolean
  part: string // the text inside the brackets: `1_IRDye 800`, `Membrane`
}
export function parseIbrightName(fileName: string): IbrightName | null {
  const m = IBRIGHT_NAME.exec(fileName)
  if (!m?.groups) return null
  const g = m.groups
  return {
    scan: g.scan,
    index: g.index !== undefined ? Number(g.index) : null,
    dye: g.dye?.trim() ?? null,
    word: g.word?.trim() ?? null,
    raw: g.raw !== undefined,
    part: g.index !== undefined ? `${g.index}_${g.dye}` : (g.word as string)
  }
}
const scanKey = (scan: string): string => scan.toLowerCase()

// the stamp `<MODE>_<MMDDYYYY>_<HHMMSS>` -> `YYYY-MM-DD HH:MM:SS` (zone-less local wall clock), or null when the digits are not a real date / time
export function stampTime(scan: string): string | null {
  const m = /_(\d{2})(\d{2})(\d{4})_(\d{2})(\d{2})(\d{2})$/.exec(scan)
  if (!m) return null
  const [, mo, d, y, h, mi, s] = m
  const month = Number(mo)
  const day = Number(d)
  if (month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(Number(y), month, 0)).getUTCDate() || Number(h) > 23 || Number(mi) > 59 || Number(s) > 59) return null
  return `${y}-${mo}-${d} ${h}:${mi}:${s}`
}
export function scanMode(scan: string): string {
  return scan.slice(0, scan.indexOf('_'))
}

// TIFF tag 305 (Software) starts `iBright`; reads the first IFD only, never pixel data
export function hasIbrightSoftwareTag(filePath: string): boolean {
  const table = readTiffTagTable(filePath)
  return table !== null && /^ibright/i.test(tagText(table, 305) ?? '')
}
// rule 1: the name AND the tag
export function isIbrightTiff(filePath: string): boolean {
  return parseIbrightName(path.basename(filePath)) !== null && hasIbrightSoftwareTag(filePath)
}

// ---------------------------------------------------------------- the .g2i (rule 6): names from the zip CENTRAL DIRECTORY only
// `read(offset, length)` is injected so the test can prove no byte before the central directory (no local header, no entry data) is ever read.
export type ByteReader = (offset: number, length: number) => Buffer
export function zipCentralDirectoryNames(read: ByteReader, size: number): string[] | null {
  if (size < 22) return null
  const tailLength = Math.min(size, 22 + 65535)
  const tail = read(size - tailLength, tailLength)
  let eocd = -1
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) return null
  const entries = tail.readUInt16LE(eocd + 10)
  const cdSize = tail.readUInt32LE(eocd + 12)
  const cdOffset = tail.readUInt32LE(eocd + 16)
  if (cdOffset + cdSize > size || entries > 10000) return null
  const cd = read(cdOffset, cdSize)
  const names: string[] = []
  let p = 0
  for (let n = 0; n < entries; n++) {
    if (p + 46 > cd.length || cd.readUInt32LE(p) !== 0x02014b50) return null
    const nameLength = cd.readUInt16LE(p + 28)
    const extraLength = cd.readUInt16LE(p + 30)
    const commentLength = cd.readUInt16LE(p + 32)
    if (p + 46 + nameLength > cd.length) return null
    names.push(cd.toString('utf8', p + 46, p + 46 + nameLength))
    p += 46 + nameLength + extraLength + commentLength
  }
  return names
}
export function fileByteReader(fd: number): ByteReader {
  return (offset, length) => {
    const buf = Buffer.alloc(length)
    let done = 0
    while (done < length) {
      const n = fs.readSync(fd, buf, done, length - done, offset + done)
      if (n === 0) break
      done += n
    }
    return buf.subarray(0, done)
  }
}
export function g2iEntryNames(read: ByteReader, size: number): string[] | null {
  const head = read(0, 4) // the `PK\x03\x04` signature only - the local header that follows is never read
  if (head.length < 4 || head.readUInt32LE(0) !== 0x04034b50) return null
  return zipCentralDirectoryNames(read, size)
}
export function isIbrightG2iNames(names: readonly string[] | null): boolean {
  if (!names) return false
  const lower = new Set(names.map((n) => n.toLowerCase()))
  return lower.has('analysis.xml') && lower.has('ch0.tif')
}
export function isIbrightG2i(filePath: string): boolean {
  if (!/\.g2i$/i.test(filePath)) return false
  let fd: number | null = null
  try {
    fd = fs.openSync(filePath, 'r')
    return isIbrightG2iNames(g2iEntryNames(fileByteReader(fd), fs.fstatSync(fd).size))
  } catch {
    return false
  } finally {
    if (fd !== null) fs.closeSync(fd)
  }
}

// ---------------------------------------------------------------- the files of a DROP, grouped by scan (rule 1)
// Grouping is by what was DROPPED (or picked), never by what else sits in the folder: a dropped folder is all its files; picked files are just those files. Files of
// one `<scan>` in one folder form one scan; different scans never merge.
export interface IbrightScanFiles {
  dir: string
  scan: string
  raws: Array<{ file: string; name: IbrightName }> // in channel order (rule 3)
  renders: Array<{ file: string; name: IbrightName }>
  g2i: string[]
}
export type IbrightFileKind = { kind: 'raw' | 'render'; scan: string; name: IbrightName } | { kind: 'g2i'; scan: string }
// what an iBright file is (name AND Software tag for a TIFF; name AND central directory for a .g2i), or null
export function classifyIbrightFile(filePath: string): IbrightFileKind | null {
  const base = path.basename(filePath)
  const g2i = IBRIGHT_G2I_NAME.exec(base)
  if (g2i?.groups) return isIbrightG2i(filePath) ? { kind: 'g2i', scan: g2i.groups.scan } : null
  const name = parseIbrightName(base)
  if (!name || !hasIbrightSoftwareTag(filePath)) return null
  return { kind: name.raw ? 'raw' : 'render', scan: name.scan, name }
}
function channelRank(name: IbrightName): [number, number, string] {
  if (name.index !== null) return [0, name.index, '']
  if ((name.word ?? '').toLowerCase() === 'membrane') return [2, 0, '']
  return [1, 0, (name.word ?? '').toLowerCase()]
}
// The iBright files among `paths`, grouped by (folder, scan); `paths` that are not iBright files are left out. Map key = `<dir lower>|<scan lower>`.
export function bucketIbrightFiles(paths: readonly string[]): Map<string, IbrightScanFiles> {
  const buckets = new Map<string, IbrightScanFiles>()
  for (const file of paths) {
    const what = classifyIbrightFile(file)
    if (!what) continue
    const dir = path.dirname(file)
    const key = `${dir.toLowerCase()}|${scanKey(what.scan)}`
    let bucket = buckets.get(key)
    if (!bucket) {
      bucket = { dir, scan: what.scan, raws: [], renders: [], g2i: [] }
      buckets.set(key, bucket)
    }
    if (what.kind === 'g2i') bucket.g2i.push(file)
    else (what.kind === 'raw' ? bucket.raws : bucket.renders).push({ file, name: what.name })
  }
  for (const bucket of buckets.values())
    bucket.raws.sort((a, b) => {
      const ra = channelRank(a.name)
      const rb = channelRank(b.name)
      return ra[0] - rb[0] || ra[1] - rb[1] || ra[2].localeCompare(rb[2])
    })
  return buckets
}
// the files directly inside `dir` (non-recursive), every kind - a dropped folder is all of them
export function folderFiles(dir: string): string[] {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(dir, entry.name))
  } catch {
    return []
  }
}
// one scan of a folder (all its files of that stamp) - the tests' and the folder route's view
export function listIbrightScan(dir: string, scan: string): IbrightScanFiles {
  return bucketIbrightFiles(folderFiles(dir)).get(`${dir.toLowerCase()}|${scanKey(scan)}`) ?? { dir, scan, raws: [], renders: [], g2i: [] }
}

function colourOf(name: IbrightName): string | null {
  const text = name.dye ?? name.word ?? ''
  if (/(^|\D)700(\D|$)/.test(text)) return '#ff0000' // §8.2.5.5 wavelength defaults: 700 red, 800 green
  if (/(^|\D)800(\D|$)/.test(text)) return '#00ff00'
  return null
}
const isMembrane = (name: IbrightName): boolean => (name.word ?? '').toLowerCase() === 'membrane'

export interface IbrightDescribed {
  descriptor: AcquisitionDescriptor
  summaryLine: string
  noteLines: string[] // `Display renders not imported: N (...)`, `<scan>.g2i: not imported (password-protected)`
}
// The channel-folder descriptor of one scan (rules 2-4), or null when the scan has no `_raw` file.
export function describeIbrightScan(files: IbrightScanFiles): IbrightDescribed | null {
  if (files.raws.length === 0) return null
  const labels = files.raws.map((r) => (isMembrane(r.name) ? 'Membrane' : (r.name.dye ?? r.name.word ?? r.name.part)))
  const base = describeLooseTiffs(
    files.raws.map((r) => r.file),
    { labels, areaName: files.scan, source: { path: files.dir, name: path.basename(files.dir) || files.dir } }
  )
  const warnings = [...base.warnings]
  // rule 2: a channel exported only as a render (no raw) is not imported from the render
  const rawParts = new Set(files.raws.map((r) => r.name.part.toLowerCase()))
  for (const render of files.renders) {
    if ((render.name.word ?? '').toLowerCase() === 'composite') continue
    if (!rawParts.has(render.name.part.toLowerCase())) warnings.push(`${render.name.dye ?? render.name.word}: only the 8-bit display render is here (no _raw.tif), so this channel is not imported.`)
  }
  const time = stampTime(files.scan)
  const area = base.scanAreas[0]
  const channels = area.channels.map((channel, i) => {
    const name = files.raws[i].name
    return {
      ...channel,
      rawLabel: name.part,
      kind: isMembrane(name) ? ('epi' as const) : ('fluorescence' as const),
      colorHint: isMembrane(name) ? null : colourOf(name),
      tiffResolution: true // rule 4: the pixel size of these 16-bit files comes from their tags 282 / 283 / 296
    }
  })
  const software = base.instrument?.softwareVersion ?? null
  const details = [
    `Scan: ${files.scan}`,
    `Mode: ${scanMode(files.scan)}`,
    `Scan time (from the file name; local time, no time zone stated): ${time ?? 'not a valid date'}`,
    ...(software ? [`Software: ${software}`] : []),
    `Imported files: ${files.raws.map((r) => path.basename(r.file)).join(', ')}`,
    'Exposure, gain and dye settings are not in the exported files.'
  ].join('\n')
  const noteLines: string[] = []
  if (files.renders.length > 0) noteLines.push(`Display renders not imported: ${files.renders.length} (the 16-bit raw files are used)`)
  for (const g of files.g2i) noteLines.push(`${path.basename(g)}: not imported (password-protected)`)
  const descriptor: AcquisitionDescriptor = {
    ...base,
    // rule 4: only the Software tag text; never a vendor / model the files do not state
    instrument: software ? { vendor: null, model: null, name: null, softwareVersion: software, firmwareVersion: null } : null,
    acquiredAt: null, // the stamp has no time zone: it is kept verbatim in the scan details, never given an invented offset
    warnings,
    scanAreas: [{ ...area, channels, rawMetadataText: details, acquiredAt: null }]
  }
  const summaryLine = `iBright scan ${files.scan}${time ? ` (${time})` : ''} - ${channels.length} ${channels.length === 1 ? 'channel' : 'channels'} from the 16-bit raw files`
  return { descriptor, summaryLine, noteLines }
}

// A DROPPED FOLDER (Prompt 158): ONE card with one scan area per scan (each its own image set; scans never merge), when EVERY TIFF in the folder belongs to an iBright scan
// that has a raw file. Otherwise null: the ordinary folder import applies and its files are grouped per scan like picked files (a folder that also holds other TIFFs keeps
// importing them as before). `tiffPaths` = the folder's TIFFs by magic bytes (folderAcquisition.listFolderTiffs).
export function describeIbrightFolder(dir: string, tiffPaths: readonly string[]): IbrightDescribed | null {
  const buckets = [...bucketIbrightFiles(folderFiles(dir)).values()].sort((a, b) => a.scan.localeCompare(b.scan))
  const withRaws = buckets.filter((b) => b.raws.length > 0)
  if (withRaws.length === 0) return null
  const claimed = new Set(withRaws.flatMap((b) => [...b.raws, ...b.renders].map((r) => r.file.toLowerCase())))
  if (!tiffPaths.every((t) => claimed.has(t.toLowerCase()))) return null
  const parts = withRaws.map((b) => describeIbrightScan(b) as IbrightDescribed)
  const several = parts.length > 1
  const noteLines = parts.flatMap((p) => p.noteLines)
  // a .g2i of a scan with no raw in this folder: listed too (never read)
  for (const b of buckets) if (b.raws.length === 0) for (const g of b.g2i) noteLines.push(`${path.basename(g)}: not imported (password-protected)`)
  return {
    descriptor: {
      ...parts[0].descriptor,
      source: { path: dir, name: path.basename(dir) || dir, sha256: null, sizeBytes: null },
      warnings: parts.flatMap((p, i) => p.descriptor.warnings.map((w) => (several ? `${withRaws[i].scan}: ${w}` : w))),
      scanAreas: parts.flatMap((p) => p.descriptor.scanAreas)
    },
    summaryLine: several ? `iBright export - ${parts.length} scans, each from its 16-bit raw files` : parts[0].summaryLine,
    noteLines
  }
}
