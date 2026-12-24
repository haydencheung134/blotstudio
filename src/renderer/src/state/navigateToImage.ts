// §10.0.5 — "Go to source image" from a figure crop cell / crop-browser card. A one-shot cross-tab
// request in the style of revealTarget.ts / openImage.ts: the requester only names the image and the
// crop; each owner applies its own part, in order, on the same request —
//   App                → switches to the Upload and Label tab,
//   useFilesystemTree  → expands the ancestors (folders, the image-set row), selects the image and
//                        scrolls it into view (the tree's selection then drives the open image),
//   useAnnotations     → selects the crop once that image's annotations have loaded.
// Nothing here lifts tree selection into App.
import { showToast } from './toast'
import { boundLabelEditItem, type NavigateIntent } from '../../../shared/navigateIntent'

// `imageId` is any Upload-and-Label tree item (image, image set or folder) — the name is historical.
export interface NavigateToImageRequest {
  imageId: string
  // Absent for an image / set / folder result (§7.1.10): nothing to select on the canvas.
  annotationId?: string
  // §10.0.8 — what to do once that crop is selected: put the canvas into MW marker mode, or focus the Protein name field.
  // Absent for a plain "Go to source image", which behaves exactly as before.
  then?: NavigateIntent
  // Prompt 206 (TU-22): the request is a `Go to source` (the navigator's highlight counts for the files tour's last step)
  goTo?: true
}

const listeners = new Set<(request: NavigateToImageRequest) => void>()

export function requestNavigateToImage(request: NavigateToImageRequest): void {
  for (const listener of listeners) listener(request)
}

export function subscribeNavigateToImage(listener: (request: NavigateToImageRequest) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const SOURCE_IMAGE_GONE_MESSAGE = 'The source image is in the Recycle Bin or no longer exists.'

// GS-2 / §10.0.5: the one path every `Go to source` uses. The navigator (useFilesystemTree, FilesystemTree) switches to
// Import and Label, opens the folders and image set above the entry (they stay open), scrolls the entry into view and gives
// it a temporary highlight; the open image follows the tree's selection, so an image already open does not change.
export function revealSourceInNavigator(imageId: string, annotationId?: string): void {
  requestNavigateToImage(annotationId ? { imageId, annotationId, goTo: true } : { imageId, goTo: true })
}

// The menu label for every `Go to source` entry (RP-20, GS-1).
export const GO_TO_SOURCE_LABEL = 'Go to source'

// Resolves the crop's source image and, if it is reachable, issues the request; otherwise no tab
// switch happens and the user is told why.
export async function goToSourceImage(annotationId: string, then?: NavigateIntent): Promise<void> {
  let imageId: string | undefined
  try {
    imageId = await window.api.cropBrowser.locateSourceImage(annotationId)
  } catch {
    imageId = undefined
  }
  if (imageId === undefined) {
    showToast(SOURCE_IMAGE_GONE_MESSAGE, 'error')
    return
  }
  requestNavigateToImage(then ? { imageId, annotationId, then } : { imageId, annotationId, goTo: true })
}

// The single menu item both the grid's crop-cell menu and the crop-browser card menu share.
export function goToSourceImageMenuItem(annotationId: string): { label: string; onClick: () => void; inPackage: true } {
  return { label: GO_TO_SOURCE_LABEL, inPackage: true, onClick: () => void goToSourceImage(annotationId) }
}

// §10.0.8 — `Edit MW markers` / `Edit protein name` for a bound label cell, or null on any other cell. Same navigation as
// `Go to source image`, plus the intent to apply once the crop is selected.
export function boundLabelEditMenuItem(cell: { content_type: string; text_value: string | null }): { label: string; onClick: () => void } | null {
  const item = boundLabelEditItem(cell)
  return item ? { label: item.label, onClick: () => void goToSourceImage(item.annotationId, item.then) } : null
}
