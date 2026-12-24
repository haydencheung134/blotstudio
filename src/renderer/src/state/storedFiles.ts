// Prompt 256 (spec Rev 319 RS-1..RS-3): after a Restore puts a missing stored original back, every view that shows the image reloads it. No database row
// changed, so the ordinary table notifications are sent as well (figure cells and crop lists refetch on them) plus this one (the open image, which otherwise
// reloads its picture only when the row's content hash or orientation changes).
import { notifyDataChanged } from './dataInvalidation'

export const STORED_FILES_CHANGED = 'storedFiles'

export function notifyStoredFilesRestored(): void {
  notifyDataChanged(STORED_FILES_CHANGED)
  notifyDataChanged('images')
  notifyDataChanged('annotations')
}
