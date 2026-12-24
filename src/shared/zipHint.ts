// Prompt 136 (§8.2.1 rev 242 point 3) - the muted discovery hint shown after a `.zip` in the Import strip: what is inside, from the NAMES of the archive's central directory
// only (no member bytes). Pure, so it is testable on real entry lists. The classification mirrors the importer's own grouping (src/main/import/zipImport.ts): a folder that holds
// LI-COR channel TIFFs (`<ImageId>_<A>Ex-<B>Em.TIF`) is one scan area; otherwise TIFF / PNG / JPEG members count as images.
import { IMAGE_EXTENSION_LIST } from './fileNavTypes'
import { unsafeEntryNameReason } from './zipNames'

// `<ImageId>_<A>Ex-<B>Em.TIF` (the one definition: licorReader.parseLicorChannelFileName uses it too)
export const LICOR_CHANNEL_FILE_RE = /^(.+)_(\d+Ex-\d+Em)\.tiff?$/i

// Prompt 140 (§8.2.5.9): an Odyssey CLx / Image Studio channel file `<ImageId>_<700|800>.TIF` (a bare wavelength, no Ex-Em pair). It counts as LI-COR only beside `<ImageId>_acq.txt`.
export const CLX_CHANNEL_FILE_RE = /^(.+)_(\d{3,4})\.tiff?$/i
export const ACQ_FILE_RE = /^(.+)_acq\.txt$/i

export interface ZipHint {
  kind: 'licor' | 'images' | 'none'
  text: string
  areas?: number
  images?: number
}

const IMAGE_EXT_RE = new RegExp(`\\.(${IMAGE_EXTENSION_LIST.join('|')})$`, 'i')

// null = say nothing (an unsafe archive: the importer would refuse it, and a hint must never suggest it is fine)
export function describeZipListing(entryNames: readonly string[]): ZipHint | null {
  for (const name of entryNames) if (unsafeEntryNameReason(name) !== null) return null
  const licorFolders = new Set<string>()
  const clxFiles: Array<{ folder: string; id: string }> = [] // bare-wavelength TIFFs
  const acqImageIds = new Map<string, Set<string>>() // folder -> ImageIds of <ImageId>_acq.txt
  let images = 0
  for (const name of entryNames) {
    if (name.endsWith('/')) continue
    const slash = name.lastIndexOf('/')
    const base = name.slice(slash + 1)
    const folder = slash === -1 ? '' : name.slice(0, slash)
    if (LICOR_CHANNEL_FILE_RE.test(base)) {
      licorFolders.add(folder)
      continue
    }
    const acq = ACQ_FILE_RE.exec(base)
    if (acq) {
      acqImageIds.set(folder, (acqImageIds.get(folder) ?? new Set()).add(acq[1]))
      continue
    }
    const clx = CLX_CHANNEL_FILE_RE.exec(base)
    if (clx) {
      clxFiles.push({ folder, id: clx[1] })
      continue
    }
    if (IMAGE_EXT_RE.test(base)) images++
  }
  const clxFolderSet = new Set(clxFiles.filter((f) => acqImageIds.get(f.folder)?.has(f.id)).map((f) => f.folder))
  const clxFolders = clxFolderSet.size
  if (licorFolders.size === 0 && clxFolders > 0) return { kind: 'licor', areas: clxFolders, text: `Odyssey CLx scan, ${clxFolders} area${clxFolders === 1 ? '' : 's'}` }
  // a bare-wavelength TIFF without its acquisition file is just an image
  images += clxFiles.filter((f) => !acqImageIds.get(f.folder)?.has(f.id)).length
  if (licorFolders.size > 0) {
    const n = licorFolders.size
    return { kind: 'licor', areas: n, text: `Odyssey M scan, ${n} area${n === 1 ? '' : 's'}` }
  }
  if (images > 0) return { kind: 'images', images, text: `${images} image${images === 1 ? '' : 's'}` }
  return { kind: 'none', text: 'no scan data' }
}
