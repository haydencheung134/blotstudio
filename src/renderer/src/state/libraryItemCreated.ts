export type LibraryTreeKind = 'images' | 'figures' | 'crops'

type LibraryItemCreatedListener = (ids: ReadonlySet<string>) => void

const listeners = new Map<LibraryTreeKind, Set<LibraryItemCreatedListener>>([
  ['images', new Set()],
  ['figures', new Set()],
  ['crops', new Set()]
])

// Renderer-only bridge for creations whose mutation starts outside the owning tree component.
// Every notification replaces the prior batch; a single creation is simply a batch of one.
export function notifyLibraryItemCreated(tree: LibraryTreeKind, ids: readonly string[]): void {
  const batchIds = new Set(ids)
  listeners.get(tree)?.forEach((listener) => listener(batchIds))
}

export function subscribeLibraryItemCreated(tree: LibraryTreeKind, listener: LibraryItemCreatedListener): () => void {
  const treeListeners = listeners.get(tree)
  if (!treeListeners) return () => undefined
  treeListeners.add(listener)
  return () => treeListeners.delete(listener)
}
