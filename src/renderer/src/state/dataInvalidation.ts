// Tiny cross-hook event bus, keyed by table_name (matches history.table_name/mutate()'s
// tableName). Lets undo/redo — which can touch any mutate()-backed table generically — tell
// whichever hook currently has that table's data loaded to refetch, without either side knowing
// about the other. Local mutations (create/rename/archive/move) go through the same channel so
// there's exactly one refetch path, not two that could drift.
type Listener = () => void

const listenersByTable = new Map<string, Set<Listener>>()

export function subscribeDataChanged(tableName: string, listener: Listener): () => void {
  let set = listenersByTable.get(tableName)
  if (!set) {
    set = new Set()
    listenersByTable.set(tableName, set)
  }
  set.add(listener)
  return () => set!.delete(listener)
}

export function notifyDataChanged(tableName: string): void {
  const set = listenersByTable.get(tableName)
  if (!set) return
  for (const listener of set) listener()
}
