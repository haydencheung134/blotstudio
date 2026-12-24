// Wave 305 (IS-1 / IS-2, user request J-13): images of one set may have different pixel sizes, and nothing is copied or linked
// between different sizes. ONE check, used by every path that applies something from one image of a set to another
// (main: the DB writes; renderer: the pickers and the set header). Pure: no DB, no DOM.
//
// "Oriented" size: images.pixel_width / pixel_height already hold the size AFTER the image's orientation (a quarter turn swaps them,
// see imageOrientationRepository / editTransfer), so comparing them compares oriented width x height.

export interface SizedImage {
  pixel_width: number
  pixel_height: number
}

export interface SizeSkip {
  imageId: string
  name: string
  width: number
  height: number
  sourceWidth: number
  sourceHeight: number
  // the contract's exact words, one line
  note: string
}

export const MIXED_SIZES_LINE = 'Mixed sizes: things are not copied between different sizes'

export function sameImageSize(a: SizedImage, b: SizedImage): boolean {
  return a.pixel_width === b.pixel_width && a.pixel_height === b.pixel_height
}

// `Not applied to <name>: different size (<w> x <h>, this image <W> x <H>).`
export function notAppliedNote(name: string, target: SizedImage, source: SizedImage): string {
  return `Not applied to ${name}: different size (${target.pixel_width} x ${target.pixel_height}, this image ${source.pixel_width} x ${source.pixel_height}).`
}

// null when the sizes match (the picker row stays usable), else the reason (the tooltip of the disabled row)
export function sizeMismatchReason(name: string, target: SizedImage, source: SizedImage): string | null {
  return sameImageSize(target, source) ? null : notAppliedNote(name, target, source)
}

// the toast text: one line per image, at most 3 lines, then `and <n> more`; null when there is nothing to say
export function sizeSkipsText(notes: readonly string[]): string | null {
  const unique = [...new Set(notes)]
  if (unique.length === 0) return null
  const lines = unique.slice(0, 3)
  if (unique.length > 3) lines.push(`and ${unique.length - 3} more`)
  return lines.join('\n')
}

// IS-2: does a set's members differ in oriented size?
export function setHasMixedSizes(members: readonly SizedImage[]): boolean {
  return members.some((member) => !sameImageSize(member, members[0]))
}
