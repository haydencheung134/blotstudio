import type { ImageRow, ChannelSlot } from './imageTypes'

export interface ImageDropResult {
  ok: boolean
  error?: string
  // Present only when a drop creates a brand-new image set (rather than adding to one).
  createdSetId?: string
}

export interface ImageSetApi {
  // §7.3.1 Cases 1-3: drag one image onto another in the navigator.
  handleDrop(draggedId: string, targetId: string): Promise<ImageDropResult>
  // §7.3.1 Case 4.
  removeFromSet(imageId: string): Promise<void>
  // Ungroup: every member becomes a standalone image again; the set's own row is archived. One undo step.
  ungroup(setId: string): Promise<boolean>
  // §8.7: full active members of a set, for the persistent channel panel.
  getMembers(setId: string): Promise<ImageRow[]>
  // IS-1 (wave 305): a note from main when a set-wide action skipped members of a different size (the toast text, up to 3 lines then `and <n> more`); returns the unsubscribe
  onSizeNotes(listener: (text: string) => void): () => void
  // §8.7's panel title ("set: <name>").
  getName(setId: string): Promise<string | undefined>
  // §7.3.1: active lowest channel-slot member, used only as a representative image.
  resolveLeadImage(setId: string): Promise<ImageRow | undefined>
  // §8.7, rewritten 2026-08-25 — replaces the old batched assignChannels: each field commits
  // immediately, individually undoable, no Apply step. updateChannelSlot handles reassign-on-
  // collision server-side (still "one slot per member, still reassign-on-collision," unchanged
  // in behaviour — only in when it commits).
  updateChannelSlot(imageId: string, slot: ChannelSlot | null): Promise<void>
  reorderChannels(setId: string, orderedImageIds: string[]): Promise<void>
  updateChannelTitle(imageId: string, title: string | null): Promise<void>
  updateChannelColor(imageId: string, color: string | null): Promise<void>
  updateChannelTintOff(imageId: string, tintOff: boolean): Promise<void>
  updateChannelAdjustments(
    imageIds: string[],
    patch: Partial<Pick<ImageRow, 'gamma' | 'contrast' | 'brightness' | 'inverted' | 'display_min' | 'display_max'>>
  ): Promise<void>
}
