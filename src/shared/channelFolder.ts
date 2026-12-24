// §8.2.5.7 (rev 234, Prompt 120) - grouping a FOLDER of channel TIFFs into one acquisition. Pure.
//
// The rule, exactly: strip the extension; the longest common prefix of all the file names, cut back to its last separator (`_`, `-` or space), is the STEM;
// the part of each name after the stem and its separator is that file's channel label. Grouping requires
//   - at least 2 files,
//   - every file a readable TIFF with IDENTICAL width and height,
//   - a stem (the names share a prefix that ends at a separator) and a non-empty, distinct label for every file.
// Anything else is NOT grouped and the TIFFs are imported as separate images; `reason` says why. No instrument-specific name patterns (Amersham, iBright,
// Azure...) exist here - there are no samples yet.

export interface ChannelFolderFile {
  name: string // file name WITH extension
  width: number | null // null = not a readable TIFF
  height: number | null
}

export type ChannelFolderPlan =
  | { ok: true; stem: string; channels: Array<{ name: string; label: string }> }
  | { ok: false; reason: string }

const SEPARATORS = new Set(['_', '-', ' '])

function stripExtension(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(0, dot) : name
}

function commonPrefix(values: readonly string[]): string {
  let prefix = values[0]
  for (const value of values) {
    let i = 0
    while (i < prefix.length && i < value.length && prefix[i] === value[i]) i++
    prefix = prefix.slice(0, i)
  }
  return prefix
}

// Channels in a sensible acquisition order: numeric labels (488, 700, 800) ascending, then everything else alphabetically.
function compareLabels(a: string, b: string): number {
  const na = Number(a)
  const nb = Number(b)
  if (Number.isFinite(na) && Number.isFinite(nb) && a.trim() !== '' && b.trim() !== '') return na - nb
  if (Number.isFinite(na) !== Number.isFinite(nb)) return Number.isFinite(na) ? -1 : 1
  return a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true })
}

export function planChannelFolder(files: readonly ChannelFolderFile[]): ChannelFolderPlan {
  if (files.length < 2) return { ok: false, reason: 'A channel group needs at least 2 TIFF files.' }
  const unreadable = files.find((f) => f.width === null || f.height === null || f.width <= 0 || f.height <= 0)
  if (unreadable) return { ok: false, reason: `${unreadable.name} is not a readable TIFF.` }
  const sizes = new Set(files.map((f) => `${f.width}x${f.height}`))
  if (sizes.size > 1) return { ok: false, reason: `The TIFFs differ in pixel size (${[...sizes].join(', ')}), so they are not channels of one scan.` }
  const bases = files.map((f) => stripExtension(f.name))
  const prefix = commonPrefix(bases)
  let cut = -1
  for (let i = prefix.length - 1; i >= 0; i--) {
    if (SEPARATORS.has(prefix[i])) {
      cut = i
      break
    }
  }
  if (cut <= 0) return { ok: false, reason: 'The file names do not share a stem ending at _, - or a space (for example scanA_700.tif, scanA_800.tif).' }
  const stem = prefix.slice(0, cut)
  const channels = files.map((f, i) => ({ name: f.name, label: bases[i].slice(cut + 1).trim() }))
  if (channels.some((c) => c.label === '')) return { ok: false, reason: 'One of the file names is only the stem, so it has no channel name.' }
  if (new Set(channels.map((c) => c.label.toLowerCase())).size !== channels.length) return { ok: false, reason: 'Two files would get the same channel name.' }
  channels.sort((a, b) => compareLabels(a.label, b.label))
  return { ok: true, stem, channels }
}
