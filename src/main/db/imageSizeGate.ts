// Wave 305 (IS-1): the main-process side of the one size check (shared/imageSetSizes.ts). Every repository path that copies or links
// something from one image of a set to another asks `splitBySize` first: only same-size targets are written, the others are reported
// (the renderer shows them as a toast through the notifier below; tests read the returned list).
import type Database from 'better-sqlite3'
import { notAppliedNote, sameImageSize, sizeSkipsText, type SizedImage, type SizeSkip } from '../../shared/imageSetSizes'

interface NamedSized extends SizedImage {
  id: string
  name: string
}

let notifier: ((text: string) => void) | null = null
let pending: string[] | null = null

// main registers how a note reaches the renderer (a window event); null in tests / headless
export function setSizeNotifier(fn: ((text: string) => void) | null): void {
  notifier = fn
}

export function imageSizeOf(db: Database.Database, imageId: string): NamedSized | undefined {
  return db.prepare('SELECT i.id AS id, i.original_filename AS name, i.pixel_width AS pixel_width, i.pixel_height AS pixel_height FROM images i WHERE i.id = ?').get(imageId) as NamedSized | undefined
}

export interface SizeSplit {
  allowed: string[]
  skipped: SizeSkip[]
}

// the target ids that match the source's oriented size, and a skip record (with the contract's note) for each that does not
export function splitBySize(db: Database.Database, sourceImageId: string, targetImageIds: readonly string[]): SizeSplit {
  const source = imageSizeOf(db, sourceImageId)
  const allowed: string[] = []
  const skipped: SizeSkip[] = []
  for (const id of [...new Set(targetImageIds)]) {
    if (id === sourceImageId || !source) { allowed.push(id); continue }
    const target = imageSizeOf(db, id)
    if (!target) { allowed.push(id); continue } // unknown image: the caller's own checks decide
    if (sameImageSize(target, source)) allowed.push(id)
    else skipped.push({ imageId: id, name: target.name, width: target.pixel_width, height: target.pixel_height, sourceWidth: source.pixel_width, sourceHeight: source.pixel_height, note: notAppliedNote(target.name, target, source) })
  }
  return { allowed, skipped }
}

export function sizesMatch(db: Database.Database, sourceImageId: string, targetImageId: string): boolean {
  return splitBySize(db, sourceImageId, [targetImageId]).skipped.length === 0
}

// Collect the notes of one action (one toast per action, however many writes it makes). Nesting is flat: the outermost call reports.
export function collectingSizeNotes<T>(action: () => T): T {
  if (pending !== null) return action()
  pending = []
  try {
    return action()
  } finally {
    const notes = pending
    pending = null
    flushNotes(notes)
  }
}

export function reportSizeSkips(skipped: readonly SizeSkip[]): void {
  reportNotes(skipped.map((skip) => skip.note))
}

// Prompt 333: any other `Not applied to ...` note of the same action, in the same toast
export function reportNotes(notes: readonly string[]): void {
  if (notes.length === 0) return
  if (pending !== null) pending.push(...notes)
  else flushNotes([...notes])
}

function flushNotes(notes: string[]): void {
  const text = sizeSkipsText(notes)
  if (text && notifier) notifier(text)
}
