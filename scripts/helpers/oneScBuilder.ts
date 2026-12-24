// Prompt 131 - a SYNTHETIC Bio-Rad `.1sc` writer for the tests, built from the documented layout (spec §8.2.6; "File Specification for Bio-Rad 1sc Files"): the
// 4140-byte file header (magic AF AF, "Stable File Version 2.0", "Intel Format", the "Bio-Rad Scan File - ID" line, eleven 20-byte data-block pointer fields),
// Data Blocks 0-7 (empty: a block header and the End Of Data Block field), Data Block 8 (the "Scan Header" definitions: field types 16 strings, 102, 101, 100),
// Data Block 9 (the data container) and Data Block 10 (pixels only, bottom row first). The real corpus files are the authority; this only exercises the reader.
export interface OneScBuildOptions {
  width: number
  height: number
  pixels: Uint16Array // width * height values, TOP row first (the builder stores them bottom row first, as the format does)
  scanner?: string | null
  program?: string | null
  user?: string | null
  creationDate?: string | null
  appName?: string | null // an inline ScnParams text region
  bytesPerPix?: number // default 2
  endian?: number // default 0
  nxpix?: number // overrides width in the metadata (to build an inconsistent file)
  imageLengthDelta?: number // image block length = real length + delta (inconsistent file)
  magic?: number // default 0xAFAF
  intelText?: string // default 'Intel Format'
  truncateBytes?: number
}

const FIELD_TYPE_BY_BLOCK = [142, 143, 132, 133, 141, 140, 126, 127, 128, 129, 130]

function field(type: number, id: number, payload: Buffer): Buffer {
  const head = Buffer.alloc(8)
  head.writeUInt16LE(type, 0)
  head.writeUInt16LE(8 + payload.length, 2)
  head.writeUInt32LE(id, 4)
  return Buffer.concat([head, payload])
}
const u32 = (v: number): Buffer => {
  const b = Buffer.alloc(4)
  b.writeUInt32LE(v >>> 0)
  return b
}
const cstr = (text: string): Buffer => Buffer.from(`${text}\0`, 'utf8')

// a data block made of fields: [length u32][unknown u32] + fields + End Of Data Block field (type 0, length 8)
function block(fields: Buffer[]): Buffer {
  const body = Buffer.concat([...fields, field(0, 0, Buffer.alloc(0))])
  return Buffer.concat([u32(8 + body.length), u32(1), body])
}

interface RegionSpec {
  label: string
  type: number // 2 text, 9 uint32, 1010 nested ScnParams
  words: number
  wordSize: number
}

export function buildOneSc(options: OneScBuildOptions): Buffer {
  const { width, height, pixels } = options
  if (pixels.length !== width * height) throw new Error('buildOneSc: pixels.length must equal width * height')

  // ---- the SCN item: regions and their payload offsets
  const text = (label: string, value: string | null | undefined, size: number): { spec: RegionSpec; bytes: Buffer } => {
    const bytes = Buffer.alloc(size)
    if (value) Buffer.from(value, 'utf8').copy(bytes, 0, 0, size - 1)
    return { spec: { label, type: 2, words: size, wordSize: 1 }, bytes }
  }
  const num = (label: string, value: number): { spec: RegionSpec; bytes: Buffer } => ({ spec: { label, type: 9, words: 1, wordSize: 4 }, bytes: u32(value) })
  const params = (() => {
    const bytes = Buffer.alloc(32)
    if (options.appName) Buffer.from(options.appName, 'utf8').copy(bytes, 0, 0, 31)
    return { spec: { label: 'params', type: 1010, words: 1, wordSize: 32 }, bytes }
  })()
  const scnRegions = [
    text('creation_date', options.creationDate === undefined ? '15-Dec-2015 11:55' : options.creationDate, 24),
    text('user_id', options.user === undefined ? 'user01' : options.user, 16),
    text('prog_name', options.program === undefined ? 'oned' : options.program, 16),
    text('scanner', options.scanner === undefined ? 'ChemiDoc XRS' : options.scanner, 24),
    num('nxpix', options.nxpix ?? width),
    num('nypix', height),
    num('data_fmt', 2),
    num('bytes_per_pix', options.bytesPerPix ?? 2),
    num('endian', options.endian ?? 0),
    params
  ]
  const paramRegions = [text('app_name', options.appName ?? null, 32)]

  // ---- strings (field type 16) with their ids
  let nextId = 1000
  const stringIds = new Map<string, number>()
  const stringFields: Buffer[] = []
  const stringId = (value: string): number => {
    const existing = stringIds.get(value)
    if (existing !== undefined) return existing
    const id = nextId++
    stringIds.set(value, id)
    stringFields.push(field(16, id, cstr(value)))
    return id
  }
  stringId('Scan Header')
  stringId('SCN')
  stringId('ScnParams')
  for (const r of [...scnRegions, ...paramRegions]) stringId(r.spec.label)

  // ---- field type 100 (region keys) for the two items
  const keyPayload = (regions: Array<{ spec: RegionSpec }>): Buffer => {
    let offset = 0
    const parts: Buffer[] = []
    regions.forEach((r, index) => {
      const region = Buffer.alloc(36)
      region.writeUInt16LE(r.spec.type, 0)
      region.writeUInt16LE(index, 2)
      region.writeUInt32LE(r.spec.words, 4)
      region.writeUInt32LE(offset, 8)
      region.writeUInt32LE(stringId(r.spec.label), 12)
      region.writeUInt32LE(r.spec.wordSize, 20)
      parts.push(region)
      offset += r.spec.words * r.spec.wordSize
    })
    return Buffer.concat(parts)
  }
  const scnKeyId = nextId++
  const paramsKeyId = nextId++
  const scnBytes = scnRegions.reduce((n, r) => n + r.spec.words * r.spec.wordSize, 0)
  const paramBytes = paramRegions.reduce((n, r) => n + r.spec.words * r.spec.wordSize, 0)
  const itemTable = Buffer.concat(
    [
      { fieldType: 1000, regions: scnRegions.length, keyId: scnKeyId, bytes: scnBytes, label: 'SCN' },
      { fieldType: 1010, regions: paramRegions.length, keyId: paramsKeyId, bytes: paramBytes, label: 'ScnParams' }
    ].map((item) => {
      const entry = Buffer.alloc(20)
      entry.writeUInt16LE(item.fieldType, 0)
      entry.writeUInt16LE(1, 2)
      entry.writeUInt16LE(1000, 4)
      entry.writeUInt16LE(item.regions, 6)
      entry.writeUInt32LE(item.keyId, 8)
      entry.writeUInt32LE(item.bytes, 12)
      entry.writeUInt32LE(stringId(item.label), 16)
      return entry
    })
  )
  const collection = Buffer.alloc(16)
  collection.writeUInt16LE(2, 6)
  collection.writeUInt32LE(nextId++, 8)
  collection.writeUInt32LE(stringId('Scan Header'), 12)
  const block8 = block([
    field(102, nextId++, collection),
    field(101, nextId++, itemTable),
    field(100, scnKeyId, keyPayload(scnRegions)),
    field(100, paramsKeyId, keyPayload(paramRegions)),
    ...stringFields
  ])

  // ---- the data container (block 9): the SCN regions in key order
  const scnPayload = Buffer.concat(scnRegions.map((r) => r.bytes))
  const block9 = block([field(1000, nextId++, scnPayload)])

  // ---- the image (block 10): bottom row first
  const imageBytes = Buffer.alloc(width * height * 2)
  for (let row = 0; row < height; row++) {
    const source = (height - 1 - row) * width
    for (let x = 0; x < width; x++) imageBytes.writeUInt16LE(pixels[source + x], (row * width + x) * 2)
  }

  const emptyBlock = block([])
  const blocks: Buffer[] = [emptyBlock, emptyBlock, emptyBlock, emptyBlock, emptyBlock, emptyBlock, emptyBlock, emptyBlock, block8, block9]
  const header = Buffer.alloc(4140)
  header.writeUInt16LE(options.magic ?? 0xafaf, 0)
  header.write('Stable File Version 2.0 \r\n  \r\n', 2, 'latin1')
  header.write(`${options.intelText ?? 'Intel Format'}          \r\n`, 32, 'latin1')
  header.write('Bio-Rad Scan File - ID 12345678901234567', 56, 'latin1')
  header.writeUInt32LE(200, 136)
  header.writeUInt32LE(3, 140)
  header.writeUInt32LE(4140, 148)
  let start = 4140
  const pointers: Array<{ start: number; length: number }> = []
  for (const b of blocks) {
    pointers.push({ start, length: b.length })
    start += b.length
  }
  pointers.push({ start, length: imageBytes.length + (options.imageLengthDelta ?? 0) })
  header.writeUInt32LE(start + imageBytes.length - 4140, 152)
  header.writeUInt32LE(65536, 156)
  pointers.forEach((p, index) => {
    const at = 160 + index * 20
    header.writeUInt16LE(FIELD_TYPE_BY_BLOCK[index], at)
    header.writeUInt16LE(1, at + 2)
    header.writeUInt32LE(p.start, at + 8)
    header.writeUInt32LE(p.length, at + 12)
  })
  const out = Buffer.concat([header, ...blocks, imageBytes])
  return options.truncateBytes ? out.subarray(0, out.length - options.truncateBytes) : out
}
