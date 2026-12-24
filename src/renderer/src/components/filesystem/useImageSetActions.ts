import { useCallback } from 'react'
import type { ImageDropResult } from '../../../../shared/imageSetTypes'
import { runMutation } from '../../state/mutationRunner'
import { notifyDataChanged } from '../../state/dataInvalidation'

function notifyBoth(): void {
  notifyDataChanged('filesystem_items')
  notifyDataChanged('images')
}

// §7.3.1. Kept separate from useFilesystemTree (which already owns create/rename/delete/move) —
// a distinct concern, not a second parallel drop-handling component: TreeRow/FilesystemTree
// still own the ONE drag-drop state machine and just call into this for the image-set branch.
export function useImageSetActions(): {
  handleImageDrop: (draggedId: string, targetId: string) => Promise<ImageDropResult>
  removeFromSet: (imageId: string) => Promise<void>
  ungroupSet: (setId: string) => Promise<void>
} {
  const handleImageDrop = useCallback(async (draggedId: string, targetId: string) => {
    const result = await runMutation(() => window.api.imageSet.handleDrop(draggedId, targetId))
    if (result.ok) notifyBoth()
    return result
  }, [])

  const removeFromSet = useCallback(async (imageId: string) => {
    await runMutation(() => window.api.imageSet.removeFromSet(imageId))
    notifyBoth()
  }, [])

  const ungroupSet = useCallback(async (setId: string) => {
    await runMutation(() => window.api.imageSet.ungroup(setId))
    // Crops/marks/quant regions of the members were un-linked in the same command.
    for (const table of ['filesystem_items', 'images', 'annotations', 'mw_marks', 'quantification_regions']) notifyDataChanged(table)
  }, [])

  return { handleImageDrop, removeFromSet, ungroupSet }
}
