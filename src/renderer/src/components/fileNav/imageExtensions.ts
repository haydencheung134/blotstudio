import { IMAGE_EXTENSION_LIST, SCAN_ARCHIVE_EXTENSIONS } from '../../../../shared/fileNavTypes'

// Display-only heuristic for the navigator's listing (icon choice, "Images only" filtering,
// which files are click-selectable) — fast and computable from just a filename, no IPC round
// trip. NOT the acceptance authority: the actual accept/reject decision for import still runs
// through detectImageMimeType()'s magic-byte check (src/main/import/fileSignature.ts) at
// analyze/commit time, unchanged. A mis-extensioned file that slips past this display filter
// still gets correctly rejected there with "Unsupported file type."
const IMAGE_EXTENSIONS = new Set(IMAGE_EXTENSION_LIST.map((ext) => `.${ext}`))

// §8.2.5.4 (rev 234): a `.zip` may hold an instrument acquisition (LI-COR Odyssey M). It must be LISTED and SELECTABLE in the navigator / Import strip, but it is not
// an image: the Stage-1 duplicate badges and every other `isImageExtension` use stay image-only.
export function isZipExtension(name: string): boolean {
  return hasExtension(name, SCAN_ARCHIVE_EXTENSIONS)
}

// Prompt 136 (rev 245 point 5): a registered instrument format's native file (`.1sc`; `.gel` only while the experimental switch is on). The extension list comes from the
// main process (the format registry) - never hard-coded here.
export function isInstrumentExtension(name: string, instrumentExtensions: readonly string[]): boolean {
  return hasExtension(name, instrumentExtensions)
}

function hasExtension(name: string, extensions: readonly string[]): boolean {
  const dot = name.lastIndexOf('.')
  return dot >= 0 && extensions.includes(name.slice(dot + 1).toLowerCase())
}

// What the Import strip lists and lets the user select: images, scan archives and the offered instrument files.
export function isImportableExtension(name: string, instrumentExtensions: readonly string[] = []): boolean {
  return isImageExtension(name) || isZipExtension(name) || isInstrumentExtension(name, instrumentExtensions)
}

export function isImageExtension(name: string): boolean {
  const dot = name.lastIndexOf('.')
  if (dot < 0) return false
  return IMAGE_EXTENSIONS.has(name.slice(dot).toLowerCase())
}
