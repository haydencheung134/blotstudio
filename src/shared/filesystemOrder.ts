import type { FilesystemItemRow } from './filesystemTypes'

// §7.1.1.1: the default browser order is deliberately shared by the renderer and the
// authoritative repository. Callers apply folders-first before comparing a rank group.
export function filesystemTypeRank(item: Pick<FilesystemItemRow, 'type'>): number {
  return item.type === 'folder' ? 0 : 1
}

export function sameFilesystemSiblingRank(a: FilesystemItemRow, b: FilesystemItemRow): boolean {
  return a.parent_id === b.parent_id && filesystemTypeRank(a) === filesystemTypeRank(b)
}

export function compareDefaultFilesystemItems(a: FilesystemItemRow, b: FilesystemItemRow): number {
  const sortOrderComparison = a.sort_order - b.sort_order
  if (sortOrderComparison !== 0) return sortOrderComparison

  const nameComparison = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
  if (nameComparison !== 0) return nameComparison
  return a.id.localeCompare(b.id)
}
