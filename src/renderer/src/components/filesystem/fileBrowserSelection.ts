// Shared, presentation-agnostic selection rules for the two deliberately separate filesystem
// browsers. `visibleIds` is the complete current flattened tree order, never a virtualized slice.
export interface FileBrowserSelection {
  selectedIds: Set<string>
  selectionAnchorId: string | null
  activeId: string | null
}

export interface FileBrowserSelectionModifiers {
  shiftKey: boolean
  ctrlKey: boolean
}

export function emptyFileBrowserSelection(): FileBrowserSelection {
  return { selectedIds: new Set(), selectionAnchorId: null, activeId: null }
}

function only(id: string): FileBrowserSelection {
  return { selectedIds: new Set([id]), selectionAnchorId: id, activeId: id }
}

export function selectFileBrowserItem(
  current: FileBrowserSelection,
  id: string,
  modifiers: FileBrowserSelectionModifiers,
  visibleIds: readonly string[]
): FileBrowserSelection {
  if (modifiers.shiftKey) {
    const anchorIndex = current.selectionAnchorId === null ? -1 : visibleIds.indexOf(current.selectionAnchorId)
    const targetIndex = visibleIds.indexOf(id)
    if (anchorIndex < 0 || targetIndex < 0) return only(id)
    const [start, end] = anchorIndex <= targetIndex ? [anchorIndex, targetIndex] : [targetIndex, anchorIndex]
    return {
      selectedIds: new Set(visibleIds.slice(start, end + 1)),
      selectionAnchorId: current.selectionAnchorId,
      activeId: id
    }
  }

  if (!modifiers.ctrlKey) return only(id)

  const selectedIds = new Set(current.selectedIds)
  if (selectedIds.has(id)) selectedIds.delete(id)
  else selectedIds.add(id)

  if (selectedIds.size === 0) return emptyFileBrowserSelection()
  const activeId = selectedIds.has(current.activeId ?? '')
    ? current.activeId
    : selectedIds.has(id)
      ? id
      : selectedIds.values().next().value ?? null
  return {
    selectedIds,
    selectionAnchorId: current.selectionAnchorId ?? id,
    activeId
  }
}

// Right-clicking a selected item retains the group; an unselected item becomes the sole target.
export function selectFileBrowserContextTarget(current: FileBrowserSelection, id: string): FileBrowserSelection {
  return current.selectedIds.has(id) ? current : only(id)
}
