// §8.2.6 (rev 240, Prompt 131) - Bio-Rad `.1sc` (Quantity One / Image Lab scan files). Our own TypeScript reader, written from
//   * "File Specification for Bio-Rad 1sc Files" by Matthew A. Clapp (CC BY-SA 4.0; biorad1sc-doc.readthedocs.io) - the layout is implemented from it, its text is NOT copied here;
//   * the MIT-licensed `biorad1sc_reader` by the same author (Copyright (c) 2017 Matthew A. Clapp), consulted for how the collection / item / region fields
//     fit together. The structure below follows that library's approach; the licence notice is kept in THIRD_PARTY_NOTICES.md.
//   * and the five real `.1sc` files of the Prompt 129 corpus (tests/testdata of biorad1sc_reader).
// What is read: the fixed file header (magic AF AF, "Intel Format", the 11 data-block pointers), the "Scan Header" collection (Data Blocks 8 + 9: field types 16
// strings, 102 collection, 101 items, 100 regions, and the data container fields) for the SCN item's size / encoding / text fields, and Data Block 10 (only
// pixels: 16-bit, stored bottom row first). Nothing is guessed: a value the file does not state is absent, and anything inconsistent is refused.
import fs from 'node:fs'
import { FormatRefusal, type DecodedFormatImage, type FormatDescription, type InstrumentFormat } from './types'

const HEADER_SIZE = 4140
const FIELD_TABLE_START = 160
const BLOCK_BY_FIELD_TYPE: Record<number, number> = { 142: 0, 143: 1, 132: 2, 133: 3, 141: 4, 140: 5, 126: 6, 127: 7, 128: 8, 129: 9, 130: 10 }
const IMAGE_BLOCK = 10
// simple region data types and their word size (spec: "Field Type 100 Region Data Types"); other types are not read
const SIMPLE_WORD_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 2, 5: 4, 6: 4, 7: 8, 9: 4, 10: 8, 15: 4, 17: 4, 21: 4 }
const MAX_REFERENCE_DEPTH = 6

interface Block {
  start: number
  length: number
}

interface Field {
  type: number
  length: number
  id: number
  start: number
  payload: Buffer
}

interface Region {
  label: string
  dataType: number
  numWords: number
  byteOffset: number
  wordSize: number
}

export type RegionValue = string | number | bigint | Field['payload'] | RegionValue[] | { [label: string]: RegionValue }

export interface OneScFacts {
  blocks: Map<number, Block>
  headerId: string
  width: number
  height: number
  bytesPerPixel: number
  littleEndian: boolean
  scn: Map<string, RegionValue> // the SCN item's regions by label
  params: Map<string, RegionValue> // ScnParams (acquisition settings), when the file has them
}

function readBuffer(filePath: string): Buffer {
  return fs.readFileSync(filePath)
}

function fieldAt(buf: Buffer, offset: number): Field {
  if (offset + 8 > buf.length) throw new FormatRefusal('This .1sc file is truncated or damaged (a field header is cut off).')
  const type = buf.readUInt16LE(offset)
  let length = buf.readUInt16LE(offset + 2)
  const id = buf.readUInt32LE(offset + 4)
  if (length === 1) length = 20 // the spec: a length of 1 means 20 (only the file header's block pointers)
  if (length < 8 || offset + length > buf.length) throw new FormatRefusal('This .1sc file is damaged (a field runs past the end of the file).')
  return { type, length, id, start: offset, payload: buf.subarray(offset + 8, offset + length) }
}

export function isOneScHeader(head: Buffer): boolean {
  return head.length >= 56 && head[0] === 0xaf && head[1] === 0xaf && head.toString('latin1', 2, 26).startsWith('Stable File Version') && head.toString('latin1', 32, 44) === 'Intel Format'
}

// The fixed header: block pointers. Refuses a file that is not a complete, little-endian ("Intel Format") 1sc file.
function readHeader(buf: Buffer): { blocks: Map<number, Block>; headerId: string } {
  if (buf.length < HEADER_SIZE) throw new FormatRefusal('This .1sc file is truncated: it is shorter than its own header.')
  if (buf[0] !== 0xaf || buf[1] !== 0xaf) throw new FormatRefusal('This is not a Bio-Rad .1sc file (wrong magic number).')
  if (buf.toString('latin1', 32, 44) !== 'Intel Format') throw new FormatRefusal('This .1sc file is not in "Intel Format" (little-endian); only that kind is supported.')
  const id = buf.toString('latin1', 56, 96).replace(/\0/g, '').trim()
  if (!id.startsWith('Bio-Rad Scan File')) throw new FormatRefusal('This .1sc file has no "Bio-Rad Scan File" identification.')
  if (buf.readUInt32LE(148) !== HEADER_SIZE) throw new FormatRefusal('This .1sc file header is not the documented size, so its data blocks cannot be located.')
  const blocks = new Map<number, Block>()
  for (let offset = FIELD_TABLE_START; offset + 20 <= HEADER_SIZE; offset += 20) {
    const type = buf.readUInt16LE(offset)
    if (type === 0) break
    const block = BLOCK_BY_FIELD_TYPE[type]
    if (block === undefined) continue
    blocks.set(block, { start: buf.readUInt32LE(offset + 8), length: buf.readUInt32LE(offset + 12) })
  }
  for (let b = 0; b <= IMAGE_BLOCK; b++) {
    const block = blocks.get(b)
    if (!block) throw new FormatRefusal(`This .1sc file has no data block ${b}.`)
    if (block.start + block.length > buf.length) throw new FormatRefusal('This .1sc file is truncated: a data block runs past the end of the file.')
  }
  return { blocks, headerId: id }
}

// All fields of one (non-image) data block: starts after the 8-byte block header, ends at the End Of Data Block field (type 0).
function blockFields(buf: Buffer, block: Block): Field[] {
  const fields: Field[] = []
  const end = block.start + block.length
  let offset = block.start + 8
  while (offset < end) {
    const field = fieldAt(buf, offset)
    fields.push(field)
    if (field.type === 0) break
    offset += field.length
  }
  return fields
}

function stringOf(field: Field | undefined): string | null {
  if (!field) return null
  const end = field.payload.indexOf(0)
  return field.payload.toString('utf8', 0, end === -1 ? field.payload.length : end)
}

// `nested` decodes an inline sub-structure: a region whose data type is the field type of another item of the collection (e.g. SCN's `params` is a ScnParams).
function decodeRegion(payload: Buffer, region: Region, nested?: (type: number, bytes: Buffer) => RegionValue | null, nestedSize?: (type: number) => number): RegionValue | null {
  if (!(region.dataType in SIMPLE_WORD_SIZE) && nested && nestedSize) {
    const size = region.wordSize || nestedSize(region.dataType)
    if (size === 0 || region.numWords === 0 || region.byteOffset + size * region.numWords > payload.length) return null
    const parts: RegionValue[] = []
    for (let i = 0; i < region.numWords; i++) {
      const part = nested(region.dataType, payload.subarray(region.byteOffset + i * size, region.byteOffset + (i + 1) * size))
      if (part === null) return null
      parts.push(part)
    }
    return parts.length === 1 ? parts[0] : parts
  }
  const size = region.wordSize || SIMPLE_WORD_SIZE[region.dataType] || 0
  if (size === 0 || region.numWords === 0) return null
  const total = size * region.numWords
  if (region.byteOffset + total > payload.length) return null
  const bytes = payload.subarray(region.byteOffset, region.byteOffset + total)
  if (region.dataType === 1 || region.dataType === 2) {
    if (region.numWords === 1 && region.dataType === 1) return bytes[0]
    const end = bytes.indexOf(0)
    return bytes.toString('utf8', 0, end === -1 ? bytes.length : end)
  }
  const one = (at: number): RegionValue | null => {
    switch (region.dataType) {
      case 3:
      case 4:
        return bytes.readUInt16LE(at)
      case 5:
      case 6:
      case 9:
      case 15:
      case 17:
      case 21:
        return bytes.readUInt32LE(at)
      case 7:
        return bytes.readBigUInt64LE(at)
      case 10:
        return bytes.readDoubleLE(at)
      default:
        return null
    }
  }
  if (!(region.dataType in SIMPLE_WORD_SIZE)) return null
  const values: RegionValue[] = []
  for (let i = 0; i < region.numWords; i++) {
    const v = one(i * size)
    if (v === null) return null
    values.push(v)
  }
  return values.length === 1 ? values[0] : values
}

// The "Scan Header" collection (blocks 8 and 9): returns the regions of the SCN item and of ScnParams by label.
function readScanHeader(buf: Buffer, blocks: Map<number, Block>): { scn: Map<string, RegionValue>; params: Map<string, RegionValue> } {
  const definitions = blockFields(buf, blocks.get(8) as Block)
  const dataFields = blockFields(buf, blocks.get(9) as Block)
  const strings = new Map<number, string>()
  for (const f of definitions) if (f.type === 16) strings.set(f.id, stringOf(f) ?? '')
  const keys = new Map<number, Field>() // field type 100 by id
  for (const f of definitions) if (f.type === 100) keys.set(f.id, f)
  // field type 101: the items of the collection - 20 bytes each: data field type, ..., #regions, data-key id, total bytes, label id
  interface Item { fieldType: number; numRegions: number; keyId: number; totalBytes: number; label: string }
  const items = new Map<number, Item>()
  for (const f of definitions) {
    if (f.type !== 101) continue
    if (f.payload.length % 20 !== 0) throw new FormatRefusal('This .1sc file has an item table of an unexpected size.')
    for (let i = 0; i + 20 <= f.payload.length; i += 20) {
      const fieldType = f.payload.readUInt16LE(i)
      items.set(fieldType, { fieldType, numRegions: f.payload.readUInt16LE(i + 6), keyId: f.payload.readUInt32LE(i + 8), totalBytes: f.payload.readUInt32LE(i + 12), label: strings.get(f.payload.readUInt32LE(i + 16)) ?? '' })
    }
  }
  const regionsOf = (keyId: number, totalBytes: number): Region[] => {
    const key = keys.get(keyId)
    if (!key) return []
    const regions: Region[] = []
    for (let i = 0; i + 36 <= key.payload.length; i += 36) {
      const dataType = key.payload.readUInt16LE(i)
      regions.push({
        dataType,
        numWords: key.payload.readUInt32LE(i + 4),
        byteOffset: key.payload.readUInt32LE(i + 8),
        label: strings.get(key.payload.readUInt32LE(i + 12)) ?? '',
        wordSize: key.payload.readUInt32LE(i + 20)
      })
    }
    void totalBytes
    return regions
  }
  const byId = new Map<number, Field>()
  for (const f of dataFields) byId.set(f.id, f)
  const readItem = (item: Item, payload: Buffer, depth: number): Map<string, RegionValue> => {
    const out = new Map<string, RegionValue>()
    const nested = (type: number, bytes: Buffer): RegionValue | null => {
      const inner = items.get(type)
      return inner && depth < MAX_REFERENCE_DEPTH ? Object.fromEntries(readItem(inner, bytes, depth + 1)) : null
    }
    for (const region of regionsOf(item.keyId, item.totalBytes)) {
      let value = decodeRegion(payload, region, nested, (type) => items.get(type)?.totalBytes ?? 0)
      if (value === null) continue
      if ((region.dataType === 15 || region.dataType === 17) && typeof value === 'number' && depth < MAX_REFERENCE_DEPTH) {
        const target = byId.get(value) ?? definitions.find((d) => d.id === value)
        const targetItem = target ? items.get(target.type) : undefined
        if (target && targetItem) value = Object.fromEntries(readItem(targetItem, target.payload, depth + 1))
        else if (target && target.type === 16) value = stringOf(target) ?? ''
      }
      out.set(region.label, value)
    }
    return out
  }
  const readContainer = (field: Field, depth: number): Map<string, RegionValue> => {
    const item = items.get(field.type)
    return item ? readItem(item, field.payload, depth) : new Map<string, RegionValue>()
  }
  let scn = new Map<string, RegionValue>()
  let params = new Map<string, RegionValue>()
  for (const f of dataFields) {
    const item = items.get(f.type)
    if (!item) continue
    if (item.label === 'SCN' && scn.size === 0) scn = readContainer(f, 0)
    else if (item.label === 'ScnParams' && params.size === 0) params = readContainer(f, 0)
  }
  // ScnParams is normally reached from the SCN item's `params` reference; prefer that when it resolved to a record
  const viaRef = scn.get('params')
  if (params.size === 0 && viaRef && typeof viaRef === 'object' && !Array.isArray(viaRef) && !Buffer.isBuffer(viaRef)) params = new Map(Object.entries(viaRef as Record<string, RegionValue>))
  return { scn, params }
}

const asNumber = (value: RegionValue | undefined): number | null => (typeof value === 'number' ? value : typeof value === 'bigint' ? Number(value) : null)
const asText = (value: RegionValue | undefined): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null)

export function readOneScFacts(buf: Buffer): OneScFacts {
  const { blocks, headerId } = readHeader(buf)
  const { scn, params } = readScanHeader(buf, blocks)
  const width = asNumber(scn.get('nxpix'))
  const height = asNumber(scn.get('nypix'))
  if (width === null || height === null || width <= 0 || height <= 0) throw new FormatRefusal('This .1sc file does not state its image size (nxpix / nypix), so it was not read.')
  const bytesPerPixel = asNumber(scn.get('bytes_per_pix'))
  if (bytesPerPixel !== 2) throw new FormatRefusal(`This .1sc file stores ${bytesPerPixel ?? 'an unknown number of'} bytes per pixel; only 16-bit data (2) is supported.`)
  // `endian` is 0 in every real file of the corpus (a number, not text), with the header saying "Intel Format"; any other value is not documented -> refused
  const endian = scn.get('endian')
  if (typeof endian === 'number' && endian !== 0) throw new FormatRefusal(`This .1sc file has an endian code of ${endian}; only 0 (matching the "Intel Format" header, little-endian) is supported.`)
  if (typeof endian === 'string' && endian.trim() !== '' && !/^(little|intel)/i.test(endian.trim())) throw new FormatRefusal(`This .1sc file says its pixels are "${endian}"; only little-endian data is supported.`)
  const image = blocks.get(IMAGE_BLOCK) as Block
  if (image.length !== width * height * 2) throw new FormatRefusal(`This .1sc image block holds ${image.length} bytes but ${width} x ${height} 16-bit pixels need ${width * height * 2}, so it was not read.`)
  return { blocks, headerId, width, height, bytesPerPixel, littleEndian: true, scn, params }
}

function describeOneSc(filePath: string): FormatDescription {
  const facts = readOneScFacts(readBuffer(filePath))
  const lines: string[] = [`File: ${facts.headerId}`]
  const text = (label: string, value: string | null): void => {
    if (value !== null) lines.push(`${label}: ${value}`)
  }
  const scanner = asText(facts.scn.get('scanner'))
  const program = asText(facts.scn.get('prog_name'))
  const user = asText(facts.scn.get('user_id'))
  const desc = asText(facts.scn.get('desc'))
  text('Scanner', scanner)
  text('Program', program)
  text('User', user)
  text('Description', desc)
  text('Creation date', asText(facts.scn.get('creation_date')))
  text('Last use date', asText(facts.scn.get('last_use_date')))
  // ScnParams: ONLY text values are shown. Its numbers (exposure_time, gain_setting, max_OD ...) are stored as data type 9, which the specification lists as an
  // integer, but the real files hold IEEE float bit patterns there (e.g. gain_setting 1073741824 = 0x40000000 = 2.0); that is not documented, so no number is
  // interpreted or shown (see REPORT_CORPUS / the Prompt 131 report).
  for (const [label, value] of facts.params) {
    if (typeof value === 'string' && value.trim() !== '') lines.push(`${label}: ${value.trim()}`)
  }
  const appName = facts.params.get('app_name')
  const settings = typeof appName === 'string' && appName.trim() !== '' ? [`Application ${appName.trim()}`] : []
  return {
    width: facts.width,
    height: facts.height,
    pixelFormat: 'float',
    resolution: null, // the file states a scan resolution only inside regions this reader does not interpret; none is guessed
    instrument: scanner || program ? { vendor: 'Bio-Rad', model: scanner, name: null, softwareVersion: program, firmwareVersion: null } : null,
    acquiredAt: null, // creation_date is the file's own text; it is shown verbatim above, not parsed into an acquisition time
    rawMetadataText: lines.join('\n'),
    settingsText: settings.length > 0 ? settings.join('; ') : null,
    comment: desc,
    warnings: [],
    // IM-1 (Prompt 146): one readable line from the allow-list (instrument, application, size)
    summaryLine: ['Bio-Rad ' + (scanner ?? 'scan'), appName && typeof appName === 'string' && appName.trim() !== '' ? appName.trim() : null, `${facts.width} x ${facts.height}`, '1 image'].filter(Boolean).join(' - ')
  }
}

function decodeOneSc(filePath: string): DecodedFormatImage {
  const buf = readBuffer(filePath)
  const facts = readOneScFacts(buf)
  const image = facts.blocks.get(IMAGE_BLOCK) as Block
  const { width, height } = facts
  const data = new Float32Array(width * height)
  // stored bottom row first: row r of the stored data is row (height - 1 - r) of the picture
  for (let row = 0; row < height; row++) {
    const target = (height - 1 - row) * width
    const source = image.start + row * width * 2
    for (let x = 0; x < width; x++) data[target + x] = buf.readUInt16LE(source + x * 2)
  }
  return { width, height, data, nonFinite: 0 }
}

export const BIORAD_1SC: InstrumentFormat = {
  id: 'biorad-1sc',
  label: 'Bio-Rad .1sc',
  extensions: ['1sc'],
  sourceKind: 'biorad-1sc',
  storedMimeType: 'application/x-biorad-1sc',
  // §8.2.6 rule 2: CONFIRMED - all 5 real corpus files decode to EXACTLY the pixel values of Image Lab 5.2.1's own "Export for Analysis" TIFF of the same scan (tolerance 0,
  // every pixel; scripts/verify-1sc-reader.ts). Evidence covers ChemiDoc XRS files of file version 3.2 only; other instruments / versions are unseen.
  confidence: 'CONFIRMED',
  identify(_filePath, head) {
    return isOneScHeader(head)
  },
  describe: describeOneSc,
  decode: decodeOneSc
}
