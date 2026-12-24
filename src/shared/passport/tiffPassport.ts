// Prompt 175 (spec Rev 277 FA-1) - the Figure Passport's embedded copy in a TIFF: the baseline ImageDescription tag (270) of the FIRST image (IFD0).
// sharp / libvips writes no description of its own, so the tag is added here, byte-level: IFD0 is rebuilt with tag 270 (kept in tag order) and appended,
// word-aligned, after the text, and the header is pointed at it. The old IFD0 bytes stay as unused bytes; every pixel strip and every other value keeps its
// absolute offset, so the image data is untouched. A description already in the file is replaced (one passport per file). Classic TIFF only (not BigTIFF).
// The text is stored as UTF-8 bytes in an ASCII-typed field (NUL-terminated), the common practice for ImageDescription.

const TAG_IMAGE_DESCRIPTION = 270
const TYPE_ASCII = 2
const TYPE_SIZES: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4 }

interface Entry {
  tag: number
  type: number
  count: number
  valueBytes: Uint8Array // the 4 value / offset bytes exactly as stored
}

interface Layout {
  little: boolean
  ifdOffset: number
  entries: Entry[]
  nextIfd: number
}

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

function readLayout(tiff: Uint8Array): Layout {
  if (tiff.length < 8) throw new Error('Not a TIFF file')
  const order = String.fromCharCode(tiff[0], tiff[1])
  if (order !== 'II' && order !== 'MM') throw new Error('Not a TIFF file')
  const little = order === 'II'
  const dv = view(tiff)
  if (dv.getUint16(2, little) !== 42) throw new Error('Not a classic TIFF file')
  const ifdOffset = dv.getUint32(4, little)
  if (ifdOffset + 2 > tiff.length) throw new Error('The TIFF directory is outside the file')
  const count = dv.getUint16(ifdOffset, little)
  if (ifdOffset + 2 + count * 12 + 4 > tiff.length) throw new Error('The TIFF directory is outside the file')
  const entries: Entry[] = []
  for (let i = 0; i < count; i++) {
    const at = ifdOffset + 2 + i * 12
    entries.push({ tag: dv.getUint16(at, little), type: dv.getUint16(at + 2, little), count: dv.getUint32(at + 4, little), valueBytes: tiff.slice(at + 8, at + 12) })
  }
  return { little, ifdOffset, entries, nextIfd: dv.getUint32(ifdOffset + 2 + count * 12, little) }
}

export function embedPassportInTiff(tiff: Uint8Array, text: string): Uint8Array {
  const layout = readLayout(tiff)
  const textBytes = new TextEncoder().encode(text)
  const stored = new Uint8Array(textBytes.length + 1) // NUL-terminated
  stored.set(textBytes)
  const textAt = tiff.length + (tiff.length % 2) // word boundary
  const ifdAt = textAt + stored.length + ((textAt + stored.length) % 2)
  const entries = layout.entries.filter((e) => e.tag !== TAG_IMAGE_DESCRIPTION)
  const valueBytes = new Uint8Array(4)
  view(valueBytes).setUint32(0, textAt, layout.little)
  entries.push({ tag: TAG_IMAGE_DESCRIPTION, type: TYPE_ASCII, count: stored.length, valueBytes })
  entries.sort((a, b) => a.tag - b.tag)
  const out = new Uint8Array(ifdAt + 2 + entries.length * 12 + 4)
  out.set(tiff)
  out.set(stored, textAt)
  const dv = view(out)
  dv.setUint16(ifdAt, entries.length, layout.little)
  entries.forEach((e, i) => {
    const at = ifdAt + 2 + i * 12
    dv.setUint16(at, e.tag, layout.little)
    dv.setUint16(at + 2, e.type, layout.little)
    dv.setUint32(at + 4, e.count, layout.little)
    out.set(e.valueBytes, at + 8)
  })
  dv.setUint32(ifdAt + 2 + entries.length * 12, layout.nextIfd, layout.little)
  dv.setUint32(4, ifdAt, layout.little)
  return out
}

// The ImageDescription of IFD0 as UTF-8 text, or null when the file has none (or is not a readable classic TIFF).
export function readTiffDescription(tiff: Uint8Array): string | null {
  let layout: Layout
  try {
    layout = readLayout(tiff)
  } catch {
    return null
  }
  const entry = layout.entries.find((e) => e.tag === TAG_IMAGE_DESCRIPTION)
  if (!entry || entry.type !== TYPE_ASCII) return null
  const size = entry.count * (TYPE_SIZES[entry.type] ?? 1)
  const at = size <= 4 ? -1 : view(entry.valueBytes).getUint32(0, layout.little)
  const bytes = at < 0 ? entry.valueBytes.subarray(0, size) : tiff.subarray(at, at + size)
  if (at >= 0 && at + size > tiff.length) return null
  const end = bytes.indexOf(0)
  return new TextDecoder().decode(end >= 0 ? bytes.subarray(0, end) : bytes)
}

// The embedded passport JSON text of an exported TIFF, or null (a description that is not a passport is not one).
export function readPassportFromTiff(tiff: Uint8Array): string | null {
  const text = readTiffDescription(tiff)
  if (text === null) return null
  try {
    const parsed = JSON.parse(text) as { passportId?: unknown }
    return parsed !== null && typeof parsed === 'object' && typeof parsed.passportId === 'string' ? text : null
  } catch {
    return null
  }
}
