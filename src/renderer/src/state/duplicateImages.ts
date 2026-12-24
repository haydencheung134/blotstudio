// Prompt 302 (spec Rev 337 DU-2) - `Duplicate image`, the one renderer entry for every menu that offers it (library tree and Spill, the crop browser card, the image
// canvas): one main-process call (one undo step), then the same refetch an import triggers. The label lives in shared code so tests and menus use one string.
import { withSaving } from './saveStatus'
import { notifyDataChanged } from './dataInvalidation'
import { notifyLibraryItemCreated } from './libraryItemCreated'
import { showToast } from './toast'
import { userErrorText } from '../../../shared/userErrorText'

export const DUPLICATE_IMAGE_LABEL = 'Duplicate image'

const CHANGED_TABLES = ['filesystem_items', 'images', 'annotations', 'mw_marks', 'mw_mark_crops', 'quantification_regions', 'filesystem_image_tags', 'annotation_tags', 'crop_antibodies', 'shared_from']

export async function requestDuplicateImages(imageIds: readonly string[]): Promise<void> {
  const ids = [...new Set(imageIds)]
  if (ids.length === 0) return
  let result: Awaited<ReturnType<typeof window.api.images.duplicate>>
  try {
    result = await withSaving(() => window.api.images.duplicate(ids))
  } catch (error) {
    showToast(userErrorText(error) ?? 'The image could not be duplicated.', 'error')
    return
  }
  if (result.copies.length > 0) {
    notifyLibraryItemCreated('images', result.copies.map((c) => c.copyId))
    for (const table of CHANGED_TABLES) notifyDataChanged(table)
  }
  if (result.failed.length > 0) showToast(result.copies.length > 0 ? `Made ${result.copies.length} of ${ids.length} copies. ${result.failed[0].reason}` : result.failed[0].reason, 'error')
  else showToast(result.copies.length === 1 ? `Made "${result.copies[0].name}"` : `Made ${result.copies.length} copies`)
}
