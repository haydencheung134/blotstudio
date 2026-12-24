// Distinguishes an OS file drag (from Explorer/Finder) from the tree's own internal item-move
// drag (which carries a plain 'text/plain' id, no 'Files' type).
export function isOsFileDrag(e: React.DragEvent): boolean {
  return Array.from(e.dataTransfer.types).includes('Files')
}

export function pathsFromDrop(e: React.DragEvent): string[] {
  return Array.from(e.dataTransfer.files).map((f) => window.api.getPathForFile(f))
}

// §8.2.4 — a drag that started on a file row of the Import strip (payload: JSON array of absolute paths).
export const IMPORT_DRAG_TYPE = 'application/x-blotstudio-import-paths'

export function isImportDrag(e: React.DragEvent): boolean {
  return Array.from(e.dataTransfer.types).includes(IMPORT_DRAG_TYPE)
}

export function importPathsFromDrop(e: React.DragEvent): string[] {
  try {
    const parsed: unknown = JSON.parse(e.dataTransfer.getData(IMPORT_DRAG_TYPE))
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string') : []
  } catch {
    return []
  }
}
