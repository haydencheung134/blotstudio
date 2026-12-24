import type { AcceptedImageMimeType } from '../../shared/importTypes'

// §10.4.1 — a text-based sniff needs more than a handful of magic bytes (an SVG's root element can
// sit well past byte 16 once an XML declaration/DOCTYPE/comments precede it) — callers should read
// at least this many bytes into `header` for the SVG check below to have a real chance of matching.
// Harmless for every binary format above, which only ever look at their own first few bytes anyway.
export const MIME_SNIFF_LENGTH = 4096

// §0.2: reject anything else by checking file magic bytes, not just the extension.
export function detectImageMimeType(header: Buffer): AcceptedImageMimeType | null {
  if (header.length >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) {
    return 'image/jpeg'
  }

  if (
    header.length >= 8 &&
    header[0] === 0x89 &&
    header[1] === 0x50 &&
    header[2] === 0x4e &&
    header[3] === 0x47 &&
    header[4] === 0x0d &&
    header[5] === 0x0a &&
    header[6] === 0x1a &&
    header[7] === 0x0a
  ) {
    return 'image/png'
  }

  if (header.length >= 4) {
    const littleEndian = header[0] === 0x49 && header[1] === 0x49 && header[2] === 0x2a && header[3] === 0x00
    const bigEndian = header[0] === 0x4d && header[1] === 0x4d && header[2] === 0x00 && header[3] === 0x2a
    if (littleEndian || bigEndian) return 'image/tiff'
  }

  // GIF87a / GIF89a — 6-byte ASCII signature.
  if (header.length >= 6) {
    const sig = header.toString('ascii', 0, 6)
    if (sig === 'GIF87a' || sig === 'GIF89a') return 'image/gif'
  }

  // §10.4.1 — SVG is vector/XML, not a raster magic-number format: sniff for an `<svg` root
  // element in the file's own text instead of a binary signature. Checked LAST, after every real
  // binary format above has already failed to match, and requires proper tag syntax (`<svg`
  // followed by whitespace or `>`) — not just a bare byte sequence that could coincidentally
  // appear in unrelated binary garbage.
  const text = header.toString('utf8', 0, Math.min(header.length, MIME_SNIFF_LENGTH))
  if (/<svg[\s>]/i.test(text)) return 'image/svg+xml'

  return null
}
