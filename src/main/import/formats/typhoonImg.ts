// §8.2.6 rev 244 amendment item 2 (Prompt 137) - the Typhoon / Fuji-style `.img` + `.inf` PAIR (written by an Amersham Typhoon), as our own pure-Node reader (no
// Electron / sharp). Contract = spec §8.2.6 rev 244 item 2; the research note FORMAT_DECODING_SPEC.md holds the evidence.
//   `.inf` = CRLF (or LF) text, 0-based lines: 0 `FLA_IMAGE_FILE`, 1 image file name, 3 / 4 pixel size X / Y (um), 5 bits (16), 6 width, 7 height, 8 S, 9 L (latitude), 10 date text
//   (instrument LOCAL time), 11 unix epoch (true UTC), 13 instrument name, then `S,key=value` / `H,key=value` lines.
//   `.img` = headerless, BIG-endian unsigned 16-bit, row-major, exactly width x height x 2 bytes, LOG-encoded: linear = 10^(L x stored / 65535).
// The reader never guesses: every inconsistency is a FormatRefusal with a plain-words reason. It does NOT use RangeLow / RangeHigh, S or the same-scan .tif / .bmp / .gel.
import fs from 'node:fs'
import path from 'node:path'
import { FormatRefusal, type DecodedFormatImage, type FormatDescription, type InstrumentFormat } from './types'

export const INF_FIRST_LINE = 'FLA_IMAGE_FILE'
const MAX_SET_LINES = 64
const MAX_DIMENSION = 100_000

// ---------------------------------------------------------------- the pair
// A same-stem sibling with the wanted extension in the same folder, matched case-insensitively. null when there is none.
export function siblingFile(filePath: string, wantedExtension: string): string | null {
  const dir = path.dirname(filePath)
  const stem = path.basename(filePath, path.extname(filePath)).toLowerCase()
  const wanted = `${stem}.${wantedExtension.toLowerCase()}`
  let names: string[]
  try {
    names = fs.readdirSync(dir)
  } catch {
    return null
  }
  const hit = names.find((name) => name.toLowerCase() === wanted)
  return hit ? path.join(dir, hit) : null
}

const extensionOf = (filePath: string): string => path.extname(filePath).slice(1).toLowerCase()

export interface TyphoonPair {
  img: string
  inf: string
}
// The user may pick the `.img` OR the `.inf`; the pair is resolved from either. A lone half is a FormatRefusal.
export function resolvePair(filePath: string): TyphoonPair {
  const ext = extensionOf(filePath)
  if (ext === 'set') throw new FormatRefusal('This .set file does not describe a readable Typhoon scan series (every scan it names needs its .img and .inf in the same folder, with the same size).')
  if (ext === 'img') {
    const inf = siblingFile(filePath, 'inf')
    if (!inf) throw new FormatRefusal('This .img needs its .inf file in the same folder.')
    return { img: filePath, inf }
  }
  if (ext === 'inf') {
    const img = siblingFile(filePath, 'img')
    if (!img) throw new FormatRefusal('This .inf needs its .img file in the same folder.')
    return { img, inf: filePath }
  }
  throw new FormatRefusal('This is not a Typhoon .img / .inf file.')
}

// ---------------------------------------------------------------- the .inf
export interface InfKeyValue {
  prefix: 'S' | 'H'
  key: string
  value: string
  line: string
}
export interface InfFacts {
  imageName: string
  pixelSizeX: number
  pixelSizeY: number
  bits: number
  width: number
  height: number
  latitude: number | null // L
  dateText: string
  epoch: number | null
  instrumentName: string
  entries: InfKeyValue[]
}

// Parses the text of an `.inf`. Returns null when the first line is not `FLA_IMAGE_FILE` (not this format). Does not refuse on content: `validateInf` does.
export function parseInf(text: string): InfFacts | null {
  const lines = text.split(/\r?\n/)
  if ((lines[0] ?? '').trim() !== INF_FIRST_LINE) return null
  const num = (index: number): number => {
    const raw = (lines[index] ?? '').trim()
    return raw === '' ? Number.NaN : Number(raw)
  }
  const entries: InfKeyValue[] = []
  for (let i = 14; i < lines.length; i++) {
    const match = /^([SH]),([^=]+)=(.*)$/.exec(lines[i])
    if (match) entries.push({ prefix: match[1] as 'S' | 'H', key: match[2].trim(), value: match[3].trim(), line: lines[i].trim() })
  }
  const latitude = num(9)
  const epoch = num(11)
  return {
    imageName: (lines[1] ?? '').trim(),
    pixelSizeX: num(3),
    pixelSizeY: num(4),
    bits: num(5),
    width: num(6),
    height: num(7),
    latitude: Number.isFinite(latitude) ? latitude : null,
    dateText: (lines[10] ?? '').trim(),
    epoch: Number.isFinite(epoch) ? epoch : null,
    instrumentName: (lines[13] ?? '').trim(),
    entries
  }
}

export function infValue(facts: InfFacts, prefix: 'S' | 'H', key: string): string | null {
  return facts.entries.find((entry) => entry.prefix === prefix && entry.key === key)?.value ?? null
}

// Every refusal of §8.2.6 item 2, in plain words. `imgBytes` = the `.img` file's byte length.
export function validateInf(facts: InfFacts, imgBytes: number): void {
  if (facts.bits !== 16) throw new FormatRefusal(`This .inf states ${Number.isFinite(facts.bits) ? facts.bits : 'no'}-bit data; only 16-bit Typhoon images are read.`)
  const sane = (n: number): boolean => Number.isInteger(n) && n > 0 && n <= MAX_DIMENSION
  if (!sane(facts.width) || !sane(facts.height)) throw new FormatRefusal(`This .inf states an image size that is missing or not credible (${facts.width} x ${facts.height}).`)
  if (imgBytes !== facts.width * facts.height * 2) {
    throw new FormatRefusal(`The .img holds ${imgBytes} bytes but the .inf says ${facts.width} x ${facts.height} 16-bit pixels (${facts.width * facts.height * 2} bytes): the pair does not match, so it was not read.`)
  }
  if (facts.latitude === null || !(facts.latitude > 0)) throw new FormatRefusal('This .inf does not state a usable latitude (line 10), which the log encoding needs, so it was not read.')
  if (!(facts.pixelSizeX > 0) || !(facts.pixelSizeY > 0) || !Number.isFinite(facts.pixelSizeX) || !Number.isFinite(facts.pixelSizeY)) {
    throw new FormatRefusal('This .inf does not state a usable pixel size, so it was not read.')
  }
  if (Math.abs(facts.pixelSizeX - facts.pixelSizeY) > 1e-9 * Math.max(facts.pixelSizeX, facts.pixelSizeY)) {
    throw new FormatRefusal(`This .inf states different X and Y pixel sizes (${facts.pixelSizeX} and ${facts.pixelSizeY} um), so it was not read.`)
  }
  const encoding = infValue(facts, 'H', 'SignalProcess2')
  if (encoding === null || encoding.toLowerCase() !== 'log') {
    throw new FormatRefusal(`This .inf states SignalProcess2=${encoding ?? '(missing)'}: an encoding this reader has not seen, so it was not read.`)
  }
}

// ---------------------------------------------------------------- series (Prompt 139)
// A Typhoon SERIES = several scans of one plate (one per laser / filter), each its own `.img` + `.inf` pair. Two ways to name them:
//   * a `.set` file (CRLF text): one scan NAME (the stem of a pair) per line;
//   * without it: the `.inf` files of ONE folder whose stems share a prefix and differ only in the `-[CyN]` suffix.
// Members must agree on width, height and pixel size, otherwise nothing is grouped (each file imports as its own image). Never merged across folders.
const SERIES_STEM_RE = /^(.*)-\[([^\]]+)\]$/

function readFirstLine(filePath: string): string | null {
  try {
    const fd = fs.openSync(filePath, 'r')
    try {
      const buf = Buffer.alloc(INF_FIRST_LINE.length)
      fs.readSync(fd, buf, 0, buf.length, 0)
      return buf.toString('latin1')
    } finally {
      fs.closeSync(fd)
    }
  } catch {
    return null
  }
}
function infFilesOf(dir: string): string[] {
  try {
    return fs.readdirSync(dir).filter((n) => /\.inf$/i.test(n)).map((n) => path.join(dir, n)).filter((p) => readFirstLine(p) === INF_FIRST_LINE)
  } catch {
    return []
  }
}
// the scan names a `.set` lists (trimmed, non-empty), or null when it does not look like one
export function parseSetNames(text: string): string[] | null {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '')
  if (lines.length === 0 || lines.length > MAX_SET_LINES || lines.some((l) => l.length > 300 || [...l].some((ch) => (ch.codePointAt(0) as number) < 9))) return null
  return lines
}
function setFilesNaming(dir: string, stem: string): string[] {
  const out: string[] = []
  let names: string[]
  try {
    names = fs.readdirSync(dir).filter((n) => /\.set$/i.test(n))
  } catch {
    return out
  }
  for (const name of names) {
    try {
      const listed = parseSetNames(fs.readFileSync(path.join(dir, name), 'latin1'))
      if (listed?.some((l) => l.toLowerCase() === stem.toLowerCase())) out.push(path.join(dir, name))
    } catch {
      // an unreadable .set is simply not a series description
    }
  }
  return out
}

interface SeriesMember {
  img: string
  facts: InfFacts
}
function memberOf(infPath: string): SeriesMember | null {
  try {
    const pair = resolvePair(infPath)
    const facts = readInf(pair.inf)
    validateInf(facts, fs.statSync(pair.img).size)
    return { img: pair.img, facts }
  } catch {
    return null
  }
}
function excitationOf(facts: InfFacts): number {
  const laser = infValue(facts, 'S', 'LaserName')
  const n = laser ? parseFloat(laser) : Number.NaN
  return Number.isFinite(n) ? n : Number.MAX_SAFE_INTEGER
}

// The member `.img` files of the series the picked file (`.img`, `.inf` or `.set`) belongs to, in channel order (excitation, then label), or null.
export function seriesMembers(filePath: string): string[] | null {
  const dir = path.dirname(filePath)
  const ext = extensionOf(filePath)
  let infs: string[] = []
  if (ext === 'set') {
    const listed = (() => {
      try {
        return parseSetNames(fs.readFileSync(filePath, 'latin1'))
      } catch {
        return null
      }
    })()
    if (!listed) return null
    const all = infFilesOf(dir)
    for (const name of listed) {
      const hit = all.find((p) => path.basename(p, path.extname(p)).toLowerCase() === name.toLowerCase())
      if (!hit) return null // a .set naming a scan that is not here: not a series we can read
      infs.push(hit)
    }
  } else {
    const stem = path.basename(filePath, path.extname(filePath))
    const sets = setFilesNaming(dir, stem)
    if (sets.length > 0) {
      const listed = parseSetNames(fs.readFileSync(sets[0], 'latin1')) ?? []
      const all = infFilesOf(dir)
      for (const name of listed) {
        const hit = all.find((p) => path.basename(p, path.extname(p)).toLowerCase() === name.toLowerCase())
        if (!hit) return null
        infs.push(hit)
      }
    } else {
      const m = SERIES_STEM_RE.exec(stem)
      if (!m) return null
      const prefix = m[1].toLowerCase()
      infs = infFilesOf(dir).filter((p) => {
        const mm = SERIES_STEM_RE.exec(path.basename(p, path.extname(p)))
        return mm !== null && mm[1].toLowerCase() === prefix
      })
    }
  }
  if (infs.length < 2) return null
  const members = infs.map(memberOf)
  if (members.some((m) => m === null)) return null
  const ok = members as SeriesMember[]
  const first = ok[0].facts
  if (ok.some((m) => m.facts.width !== first.width || m.facts.height !== first.height || Math.abs(m.facts.pixelSizeX - first.pixelSizeX) > 1e-9)) return null // different sizes: never merged
  ok.sort((a, b) => excitationOf(a.facts) - excitationOf(b.facts) || (infValue(a.facts, 'S', 'LaserAndFilter') ?? '').localeCompare(infValue(b.facts, 'S', 'LaserAndFilter') ?? ''))
  return ok.map((m) => m.img)
}

function readInf(infPath: string): InfFacts {
  let text: string
  try {
    text = fs.readFileSync(infPath, 'latin1')
  } catch {
    throw new FormatRefusal('The .inf file could not be read.')
  }
  const facts = parseInf(text)
  if (!facts) throw new FormatRefusal('This .inf is not a Typhoon image description (it does not start with FLA_IMAGE_FILE).')
  return facts
}

function readFacts(filePath: string): { pair: TyphoonPair; facts: InfFacts } {
  const pair = resolvePair(filePath)
  const facts = readInf(pair.inf)
  validateInf(facts, fs.statSync(pair.img).size)
  return { pair, facts }
}

// ---------------------------------------------------------------- describe / decode
function dyeOf(laserAndFilter: string | null): { label: string; raw: string } | null {
  if (!laserAndFilter) return null
  const match = /^\[?\s*([^\]]+?)\s*\]?$/.exec(laserAndFilter)
  return match ? { label: match[1], raw: laserAndFilter } : null
}
// Cy2 blue, Cy3 green, Cy5 red (§8.2.5.5); anything else: no colour hint
const DYE_COLOURS: Record<string, string> = { cy2: '#3b82f6', cy3: '#00ff00', cy5: '#ff0000' }

function describeImg(filePath: string): FormatDescription {
  const { pair, facts } = readFacts(filePath)
  const get = (key: string, prefix: 'S' | 'H' = 'S'): string | null => infValue(facts, prefix, key)
  const dye = dyeOf(get('LaserAndFilter'))
  const laser = get('LaserName')
  const wavelengthEx = laser && Number.isFinite(parseFloat(laser)) ? parseFloat(laser) : undefined
  const perMm = 1000 / facts.pixelSizeX
  const acquiredAt = facts.epoch !== null ? new Date(facts.epoch * 1000).toISOString().replace('.000Z', 'Z') : null
  const model = facts.instrumentName || null
  const instrument = model || get('SerialNumber') || get('FirmwareVersion') || get('Software')
    ? { vendor: null, // the files name the instrument ("Amersham Typhoon") but never a vendor on its own line: not guessed
      model, name: get('SerialNumber'), softwareVersion: get('Software'), firmwareVersion: get('FirmwareVersion') }
    : null
  const sizeText = `${facts.width} x ${facts.height} @ ${Number(facts.pixelSizeX.toPrecision(6))} um`
  const dyeLabel = dye?.label ?? 'Typhoon'
  const settings = [get('ScanMode'), get('LaserName'), get('FilterName'), get('PMTType') ? `PMT ${get('V') ?? '?'} V` : null].filter(Boolean).join('; ')
  return {
    width: facts.width,
    height: facts.height,
    pixelFormat: 'float',
    resolution: { x: perMm, y: perMm, units: 'px_per_unit', unitName: 'mm' },
    instrument,
    acquiredAt,
    rawMetadataText: facts.entries.map((entry) => entry.line).join('\n'),
    settingsText: settings === '' ? null : settings,
    comment: null,
    warnings: [],
    memberPath: pair.img,
    channel: {
      label: dyeLabel,
      rawLabel: dye?.raw ?? dyeLabel,
      kind: 'fluorescence',
      ...(wavelengthEx !== undefined ? { wavelengthEx } : {}),
      colorHint: DYE_COLOURS[dyeLabel.toLowerCase()] ?? null
    },
    summaryLine: `Typhoon image - ${dyeLabel} - ${sizeText} - 1 image`
  }
}

function decodeImg(filePath: string): DecodedFormatImage {
  const { pair, facts } = readFacts(filePath)
  const bytes = fs.readFileSync(pair.img)
  const count = facts.width * facts.height
  const L = facts.latitude as number
  // one rounding to float32 per value; the 65,536 possible stored values are evaluated once
  const lut = new Float32Array(65536)
  for (let v = 0; v < 65536; v++) lut[v] = Math.fround(Math.pow(10, (L * v) / 65535))
  const data = new Float32Array(count)
  let nonFinite = 0
  for (let i = 0; i < count; i++) {
    const value = lut[(bytes[2 * i] << 8) | bytes[2 * i + 1]]
    if (!Number.isFinite(value)) nonFinite++
    data[i] = value
  }
  return { width: facts.width, height: facts.height, data, nonFinite }
}

export const TYPHOON_IMG: InstrumentFormat = {
  id: 'typhoon-img',
  label: 'Typhoon .img + .inf',
  extensions: ['img', 'inf', 'set'],
  sourceKind: 'typhoon-img',
  storedMimeType: 'application/x-typhoon-img',
  // §8.2.6 rev 244 item 3: CONFIRMED = decoded real native files AND matched the vendor's own `.gel` and `.tif` of the same scans (verify-typhoon-img). Not behind the setting.
  confidence: 'CONFIRMED',
  identify(filePath, head) {
    const ext = extensionOf(filePath)
    if (ext === 'inf') return head.toString('latin1', 0, INF_FIRST_LINE.length) === INF_FIRST_LINE
    // a `.set` is claimed only when it names scans whose `.inf` files are here
    if (ext === 'set') return seriesMembers(filePath) !== null
    if (ext !== 'img') return false
    // a headerless .img is claimed by its extension; a sibling .inf that is NOT a Typhoon description means it is some other `.img`
    const inf = siblingFile(filePath, 'inf')
    if (!inf) return true // a lone .img: claimed so that describe can say what is missing
    try {
      const fd = fs.openSync(inf, 'r')
      try {
        const buf = Buffer.alloc(INF_FIRST_LINE.length)
        fs.readSync(fd, buf, 0, buf.length, 0)
        return buf.toString('latin1') === INF_FIRST_LINE
      } finally {
        fs.closeSync(fd)
      }
    } catch {
      return false
    }
  },
  companionFiles(filePath) {
    const inf = extensionOf(filePath) === 'inf' ? filePath : siblingFile(filePath, 'inf')
    return inf ? [inf] : []
  },
  series: seriesMembers,
  // one key for every file of one pair or series, so a batch holding several of them gives ONE card
  groupKey(filePath) {
    const members = seriesMembers(filePath)
    if (members) return `typhoon-series:${members.map((m) => m.toLowerCase()).sort().join('|')}`
    try {
      return `typhoon-pair:${resolvePair(filePath).img.toLowerCase()}`
    } catch {
      return null
    }
  },
  seriesSummary(descriptions) {
    const first = descriptions[0]
    const labels = descriptions.map((d) => d.channel?.label ?? 'Typhoon').join(' + ')
    return first.summaryLine ? first.summaryLine.replace(/^Typhoon image - [^-]+ - /, `Typhoon series - ${labels} - `).replace(/ - 1 image$/, ` - ${descriptions.length} images`) : `Typhoon series - ${labels}`
  },
  describe: describeImg,
  decode: decodeImg
}
