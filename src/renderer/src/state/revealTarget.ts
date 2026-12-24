// §8.3.6: "reveal/select the new image in the Upload-and-Label navigator" after Save as New
// Image. The navigator tree owns the one selection concept (useFilesystemTree's selectedId,
// which openImage.ts's broadcast is derived from, §7.1) — a caller outside the tree (the crop
// card / canvas) can't set that directly, so this is a one-shot request the tree hook listens for
// and applies via its own select(), the same directionality as uploadTarget.ts/openImage.ts.
const listeners = new Set<(id: string) => void>()

export function requestReveal(id: string): void {
  for (const listener of listeners) listener(id)
}

export function subscribeReveal(listener: (id: string) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
