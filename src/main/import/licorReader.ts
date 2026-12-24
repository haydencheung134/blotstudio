import { CLX_CHANNEL_FILE_RE, LICOR_CHANNEL_FILE_RE } from '../../shared/zipHint'
// §8.2.5.1 / §8.2.5.4 (rev 234, Prompt 119) - the LI-COR Odyssey M reader: `_acq.txt` (a Java .properties file) + the channel TIFF file names -> an
// AcquisitionDescriptor. Pure (no file system, no zip): callers hand it the already-read text and the member names/paths.
//
// What is trusted, and what is not (all observed on the real sample files):
//   - acquisition time: `acqTimeStamp.FormattedTime` of an `<channel>_ImageLibraryEntry` (ISO-8601 WITH offset). NOT TIFF tag 306 (that is the export time)
//     and NOT the `TimeStamp=2026, 7, 7, ...` line (zero-based month, last field unreliable);
//   - channel order: `ChannelNames` (acquisition order), not file-name order;
//   - display window: `lutMinVal` / `lutMaxVal` of that channel's ImageLibraryEntry;
//   - colour inputs: `imageDisplayMode` and the `_ChannelSettings` R,G,B fields (see acquisitionColors.ts).
import type { AcquisitionChannelDescriptor, AcquisitionDescriptor, AcquisitionScanArea } from '../../shared/acquisitionTypes'
import { isValidWindow } from '../../shared/floatWindow'

// ---------- Java .properties ----------
// key=value | key:value | key value; `#` / `!` comment lines; a trailing backslash continues the line; escapes \: \= \\ \n \t \r \f \uXXXX.
export function parseJavaProperties(text: string): Map<string, string> {
  const map = new Map<string, string>()
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/)
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i].replace(/^[ \t\f]+/, '')
    if (line === '' || line.startsWith('#') || line.startsWith('!')) continue
    // continuation: an ODD number of trailing backslashes
    while (/(?:^|[^\\])(?:\\\\)*\\$/.test(line) && i + 1 < lines.length) {
      line = line.slice(0, -1) + lines[++i].replace(/^[ \t\f]+/, '')
    }
    let keyEnd = 0
    while (keyEnd < line.length) {
      const ch = line[keyEnd]
      if (ch === '\\') {
        keyEnd += 2
        continue
      }
      if (ch === '=' || ch === ':' || ch === ' ' || ch === '\t' || ch === '\f') break
      keyEnd++
    }
    const key = unescapeProperty(line.slice(0, keyEnd))
    let rest = line.slice(keyEnd).replace(/^[ \t\f]*/, '')
    if (rest.startsWith('=') || rest.startsWith(':')) rest = rest.slice(1).replace(/^[ \t\f]*/, '')
    map.set(key, unescapeProperty(rest))
  }
  return map
}

export function unescapeProperty(value: string): string {
  let out = ''
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]
    if (ch !== '\\') {
      out += ch
      continue
    }
    const next = value[++i]
    if (next === undefined) break
    if (next === 'u' && /^[0-9a-fA-F]{4}$/.test(value.slice(i + 1, i + 5))) {
      out += String.fromCharCode(Number.parseInt(value.slice(i + 1, i + 5), 16))
      i += 4
    } else if (next === 'n') out += '\n'
    else if (next === 't') out += '\t'
    else if (next === 'r') out += '\r'
    else if (next === 'f') out += '\f'
    else out += next // \: \= \\ \# \! \space ...
  }
  return out
}

// ---------- channel names ----------
export interface LicorChannelName {
  rawLabel: string // "685Ex-720Em" (Odyssey M), "700" (Odyssey CLx)
  // Odyssey M names carry the excitation / emission pair; an Odyssey CLx name is a NOMINAL bare wavelength: no pair is invented (spec §8.2.5.9)
  excitation: number | null
  emission: number | null
  label: string // friendly "700"
  family: 'odyssey-m' | 'clx'
}

const LICOR_NAME_RE = /^(\d+)Ex-(\d+)Em$/i
const FRIENDLY: Record<number, string> = { 488: '488', 685: '700', 785: '800' }

export function parseLicorChannelName(raw: string): LicorChannelName | null {
  const match = LICOR_NAME_RE.exec(raw.trim())
  if (!match) return null
  const excitation = Number(match[1])
  const emission = Number(match[2])
  return { rawLabel: `${excitation}Ex-${emission}Em`, excitation, emission, label: FRIENDLY[excitation] ?? String(excitation), family: 'odyssey-m' }
}

// Prompt 140 (§8.2.5.9): an Odyssey CLx channel name is a bare wavelength (`700`, `800`): rawLabel = label = the digits, NO excitation / emission.
export function parseClxChannelName(raw: string): LicorChannelName | null {
  const text = raw.trim()
  return /^\d{3,4}$/.test(text) ? { rawLabel: text, excitation: null, emission: null, label: text, family: 'clx' } : null
}

// Either family (a name is never both: `685Ex-720Em` is not bare digits).
export function parseAnyChannelName(raw: string): LicorChannelName | null {
  return parseLicorChannelName(raw) ?? parseClxChannelName(raw)
}

// `<ImageId>_<A>Ex-<B>Em.TIF` -> its parts, or null for any other file name.
export function parseLicorChannelFileName(fileName: string): (LicorChannelName & { imageId: string }) | null {
  const match = LICOR_CHANNEL_FILE_RE.exec(fileName)
  if (!match) return null
  const name = parseLicorChannelName(match[2])
  return name ? { ...name, imageId: match[1] } : null
}

// Prompt 140: `<ImageId>_700.TIF` -> its parts, or null. It is an LI-COR channel file ONLY beside `<ImageId>_acq.txt` (the caller checks that).
export function parseClxChannelFileName(fileName: string): (LicorChannelName & { imageId: string }) | null {
  const match = CLX_CHANNEL_FILE_RE.exec(fileName)
  if (!match) return null
  const name = parseClxChannelName(match[2])
  return name ? { ...name, imageId: match[1] } : null
}

// ---------- Odyssey CLx acquisition time (spec §8.2.5.9) ----------
// `TimeStamp=2016, 8, 23, 12, 27, 17, 321`: year, ZERO-based month, day, hour, minute, second, (ignored). The wall-clock time is the instrument's own, in the IANA zone named by
// `AcquireTimeZoneId`; it is written as ISO-8601 WITH the offset in force on that date. TIFF tag 306 is never used (it is the export time).
function zoneOffsetMinutes(utcMs: number, zone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(new Date(utcMs))
  const get = (type: string): number => Number(parts.find((p) => p.type === type)?.value)
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'))
  return Math.round((asUtc - Math.floor(utcMs / 1000) * 1000) / 60000)
}

export function localTimeToIso(year: number, month0: number, day: number, hour: number, minute: number, second: number, zone: string): string | null {
  const fields = [year, month0, day, hour, minute, second]
  if (!fields.every((n) => Number.isInteger(n)) || month0 < 0 || month0 > 11 || day < 1 || day > 31 || hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) return null
  const wall = Date.UTC(year, month0, day, hour, minute, second)
  try {
    // the offset in force at that wall-clock time: two passes settle it across a daylight-saving change (a time that falls in the skipped hour takes the earlier offset)
    let offset = zoneOffsetMinutes(wall, zone)
    offset = zoneOffsetMinutes(wall - offset * 60000, zone)
    const sign = offset < 0 ? '-' : '+'
    const abs = Math.abs(offset)
    const pad = (n: number): string => String(n).padStart(2, '0')
    return `${year}-${pad(month0 + 1)}-${pad(day)}T${pad(hour)}:${pad(minute)}:${pad(second)}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  } catch {
    return null // an unknown time zone: never guessed
  }
}

export function clxAcquiredAt(timeStamp: string | undefined, zoneId: string | undefined): { iso: string | null; warning: string | null } {
  if (!timeStamp) return { iso: null, warning: 'The _acq.txt has no TimeStamp, so no acquisition time is stored.' }
  const n = timeStamp.split(',').map((s) => Number(s.trim()))
  if (n.length < 6 || n.slice(0, 6).some((v) => !Number.isFinite(v))) return { iso: null, warning: 'The TimeStamp in the _acq.txt could not be read, so no acquisition time is stored.' }
  if (!zoneId || zoneId.trim() === '') return { iso: null, warning: 'The _acq.txt names no AcquireTimeZoneId, so no acquisition time is stored (the offset is never guessed).' }
  const iso = localTimeToIso(n[0], n[1], n[2], n[3], n[4], n[5], zoneId.trim())
  return iso ? { iso, warning: null } : { iso: null, warning: `The time zone "${zoneId.trim()}" is not known, so no acquisition time is stored (the offset is never guessed).` }
}

// ---------- ImageLibraryEntry (JSON) ----------
export interface LicorImageLibraryEntry {
  lutMinVal?: number
  lutMaxVal?: number
  imageDisplayMode?: string
  acqTimeStamp?: { FormattedTime?: string }
  scanComment?: string
  scanArea?: string
  instrumentModel?: string
  instrumentName?: string
  instrumentVersion?: string
  acquisitionSoftware?: string
  user?: string
}

function parseEntry(value: string | undefined): LicorImageLibraryEntry | null {
  if (!value) return null
  try {
    const parsed = JSON.parse(value) as unknown
    return typeof parsed === 'object' && parsed !== null ? (parsed as LicorImageLibraryEntry) : null
  } catch {
    return null
  }
}

// "2026-08-07T16:19:58.0188253+01:00" -> "2026-08-07T16:19:58.018+01:00" (fraction cut to milliseconds so every ISO parser accepts it; the offset is kept).
export function normaliseFormattedTime(value: string | undefined): string | null {
  if (!value) return null
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:\d{2})$/.exec(value.trim())
  if (!match) return null
  const iso = `${match[1]}${match[2] ? `.${match[2].slice(0, 3).padEnd(3, '0')}` : ''}${match[3]}`
  return Number.isNaN(Date.parse(iso)) ? null : iso
}

function numberOrNull(text: string | undefined): number | null {
  if (text === undefined || text.trim() === '') return null
  const n = Number(text)
  return Number.isFinite(n) ? n : null
}

// ---------- descriptor ----------
export interface LicorFolderInput {
  folder: string // "0012604_01" (the scan area), '' for files at the zip root
  acqText: string | null // the _acq.txt text, or null when missing
  tiffs: Array<{ entryName: string; fileName: string; memberPath: string }>
  // Prompt 140: the Empiria Studio sidecars beside it (`lane`, `shape`, `west`): never imported, named in ONE muted preview line
  analysisFiles?: string[]
}

export interface LicorDescriptorInput {
  source: { path: string; name: string; sha256: string | null; sizeBytes: number | null }
  folders: LicorFolderInput[]
  // TIFF-tag fallback used when a folder has no (readable) _acq.txt: the instrument fields read from one of its TIFF files
  tiffFallback?: (folder: LicorFolderInput) => { vendor: string | null; model: string | null; name: string | null; software: string | null } | null
}

// The card line of an Odyssey CLx acquisition: `LI-COR Odyssey CLx - 0000466_02 - 2 channels (700, 800) - will create 1 image set` (null for any other descriptor).
export function clxSummaryLine(descriptor: AcquisitionDescriptor): string | null {
  if (descriptor.sourceKind !== 'licor-zip' || descriptor.scanAreas.length === 0) return null
  const isClx = descriptor.scanAreas.every((area) => area.channels.length > 0 && area.channels.every((c) => c.wavelengthEx === undefined && c.wavelengthEm === undefined && /^\d{3,4}$/.test(c.rawLabel)))
  if (!isClx) return null
  const model = descriptor.instrument?.model ? `LI-COR ${descriptor.instrument.model}` : 'LI-COR Odyssey CLx'
  if (descriptor.scanAreas.length > 1) return `${model} - ${descriptor.scanAreas.length} scan areas`
  const area = descriptor.scanAreas[0]
  const n = area.channels.length
  return `${model} - ${area.name} - ${n} channel${n === 1 ? '' : 's'} (${area.channels.map((c) => c.label).join(', ')}) - will create 1 ${n >= 2 ? 'image set' : 'image'}`
}

export function buildLicorDescriptor(input: LicorDescriptorInput): AcquisitionDescriptor {
  const warnings: string[] = []
  const notes: string[] = [] // IM-2: facts that need no action; shown only inside the card's details
  const scanAreas: AcquisitionScanArea[] = []
  let instrument: AcquisitionDescriptor['instrument'] = null
  let acquiredAt: string | null = null
  let user: string | null = null
  let topComment: string | null = null
  const analysisNames: string[] = []

  for (const folder of input.folders) {
    const where = folder.folder === '' ? 'the zip root' : `"${folder.folder}"`
    // both name families are known; a folder with BOTH is read as Odyssey M and the CLx-style names are reported as skipped (§8.2.5.9)
    const named = folder.tiffs
      .map((t) => ({ ...t, parsed: parseLicorChannelFileName(t.fileName) ?? parseClxChannelFileName(t.fileName) }))
      .filter((t): t is typeof t & { parsed: NonNullable<typeof t.parsed> } => t.parsed !== null)
    const hasM = named.some((t) => t.parsed.family === 'odyssey-m')
    const family: 'odyssey-m' | 'clx' = hasM ? 'odyssey-m' : 'clx'
    const channelFiles = named.filter((t) => t.parsed.family === family)
    const skippedClx = named.filter((t) => t.parsed.family !== family)
    if (skippedClx.length > 0) warnings.push(`In ${where}, ${skippedClx.map((t) => t.fileName).join(', ')} ${skippedClx.length === 1 ? 'was' : 'were'} skipped: CLx-style file names do not belong in an Odyssey M scan.`)
    if (channelFiles.length === 0) {
      warnings.push(`${where} was skipped: it has no channel TIFF named like <ImageId>_<A>Ex-<B>Em.TIF.`)
      continue
    }
    let props: Map<string, string> | null = null
    if (folder.acqText !== null) {
      props = parseJavaProperties(folder.acqText)
      if (props.size === 0 || (!props.has('ChannelNames') && !props.has('ImageId'))) {
        props = null
        notes.push(`${where}: the _acq.txt could not be read, so the channel details come from the TIFF tags instead.`)
      }
    } else {
      notes.push(`${where}: there is no _acq.txt, so the channel details come from the TIFF tags instead.`)
    }

    const areaName = props?.get('ImageId') || channelFiles[0].parsed.imageId || folder.folder || 'Scan'
    const byRaw = new Map(channelFiles.map((t) => [t.parsed.rawLabel.toLowerCase(), t]))
    const listed = (props?.get('ChannelNames') ?? '')
      .split(',')
      .map((s) => parseAnyChannelName(s))
      .filter((n): n is LicorChannelName => n !== null && n.family === family)
    const ordered: Array<{ name: LicorChannelName; file: (typeof channelFiles)[number] }> = []
    for (const name of listed) {
      const file = byRaw.get(name.rawLabel.toLowerCase())
      if (file) ordered.push({ name, file })
      else warnings.push(`${where}: the scan settings list channel ${name.rawLabel}, but its TIFF is not in the zip.`)
    }
    for (const file of channelFiles) {
      if (!ordered.some((o) => o.file === file)) {
        if (props) notes.push(`${where}: ${file.fileName} is not in the scan settings' channel list, so it was added at the end.`)
        ordered.push({ name: file.parsed, file })
      }
    }
    if (!props) ordered.sort((a, b) => (a.name.excitation ?? Number(a.name.rawLabel)) - (b.name.excitation ?? Number(b.name.rawLabel))) // no ChannelNames: shortest excitation / wavelength first

    let areaAcquiredAt: string | null = null
    // Odyssey CLx: the time is the TimeStamp fields in the named IANA zone (there is no ImageLibraryEntry); never TIFF tag 306
    if (family === 'clx') {
      const time = clxAcquiredAt(props?.get('TimeStamp'), props?.get('AcquireTimeZoneId'))
      areaAcquiredAt = time.iso
      if (time.warning) warnings.push(`${where}: ${time.warning}`)
    }
    const channels: AcquisitionChannelDescriptor[] = ordered.map(({ name, file }) => {
      const entry = parseEntry(props?.get(`${name.rawLabel}_ImageLibraryEntry`))
      if (entry?.acqTimeStamp?.FormattedTime && !areaAcquiredAt) areaAcquiredAt = normaliseFormattedTime(entry.acqTimeStamp.FormattedTime)
      const settingsKey = `${name.rawLabel}_ChannelSettings`
      const settingsValue = props?.get(settingsKey)
      const numbers = settingsValue ? settingsValue.split(',').map((s) => numberOrNull(s)) : []
      const rgb: [number, number, number] | null = numbers.length >= 7 && numbers[4] !== null && numbers[5] !== null && numbers[6] !== null ? [numbers[4] as number, numbers[5] as number, numbers[6] as number] : null
      const lutMin = entry?.lutMinVal
      const lutMax = entry?.lutMaxVal
      return {
        memberPath: file.memberPath,
        label: name.label,
        rawLabel: name.rawLabel,
        kind: 'fluorescence',
        // a CLx name is a nominal wavelength, not a measured pair: none is invented (§8.2.5.9)
        ...(name.excitation !== null ? { wavelengthEx: name.excitation } : {}),
        ...(name.emission !== null ? { wavelengthEm: name.emission } : {}),
        imageDisplayMode: entry?.imageDisplayMode ?? null,
        settingsRgb: rgb,
        colorHint: null,
        // CLx `_ChannelSettings` lut numbers are NOT a window (they did not behave like Odyssey M's): displayWindow stays null for CLx
        displayWindow: family === 'odyssey-m' && typeof lutMin === 'number' && typeof lutMax === 'number' && isValidWindow(lutMin, lutMax) ? { min: lutMin, max: lutMax } : null,
        ...(settingsValue !== undefined ? { acqSettingsText: `${settingsKey}=${settingsValue}` } : {})
      }
    })

    const firstEntry = parseEntry(props?.get(`${ordered[0].name.rawLabel}_ImageLibraryEntry`))
    const comment = (props?.get('Remarks') || firstEntry?.scanComment || '').trim() || null
    const x = numberOrNull(props?.get('X'))
    const y = numberOrNull(props?.get('Y'))
    const w = numberOrNull(props?.get('Width'))
    const h = numberOrNull(props?.get('Height'))
    scanAreas.push({ name: areaName, comment, areaMm: x !== null && y !== null && w !== null && h !== null ? { x, y, w, h } : null, channels, rawMetadataText: folder.acqText, acquiredAt: areaAcquiredAt })

    if (!instrument) {
      if (props) {
        instrument = {
          vendor: 'LI-COR',
          model: props.get('InstrumentModel') || firstEntry?.instrumentModel || null,
          name: props.get('InstrumentName') || firstEntry?.instrumentName || null,
          // Odyssey M: the entry's acquisition software; CLx: TIFF tag 305 of the first channel (null when absent)
          softwareVersion: firstEntry?.acquisitionSoftware ?? (family === 'clx' ? (input.tiffFallback?.(folder)?.software ?? null) : null),
          firmwareVersion: props.get('InstrumentVersion') || firstEntry?.instrumentVersion || null
        }
      } else {
        const tags = input.tiffFallback?.(folder) ?? null
        if (tags) instrument = { vendor: tags.vendor, model: tags.model, name: tags.name, softwareVersion: tags.software, firmwareVersion: null }
      }
    }
    if (family === 'clx' && folder.analysisFiles && folder.analysisFiles.length > 0) analysisNames.push(...folder.analysisFiles)
    if (!acquiredAt && areaAcquiredAt) acquiredAt = areaAcquiredAt
    if (!user) user = (props?.get('UserInfo') || firstEntry?.user || '').trim() || null
    if (!topComment) topComment = comment
  }

  return { sourceKind: 'licor-zip', source: input.source, instrument, acquiredAt, user, comment: topComment, warnings, ...(notes.length > 0 ? { notes } : {}), scanAreas, ...(analysisNames.length > 0 ? { analysisNames: [...new Set(analysisNames)] } : {}) }
}
