// Prompt 266 (spec Rev 323 SG-3, SG-4, SG-6) - the app's side of suggested changes: the `Suggestions (<n>)` list, Accept and Reject. An accepted suggestion goes through the
// SAME repository function the human edit uses (mutate, undo, history), with no AI mark: the user approves each one. `Accept all` (several ids) is ONE undo step (runAsOneUndoStep).
// A suggestion whose item changed since it was suggested is not accepted (`Changed since it was suggested`); one whose item no longer exists is dropped from the file. Accepted
// and rejected suggestions leave the file. Waiting suggestions stay when access or the tick is turned off (SG-6): they are the user's to accept or reject.
import type Database from 'better-sqlite3'
import { mutateMany, runAsOneUndoStep } from '../db/mutate'
import { createFolder, moveItem, renameItem, replaceFilesystemItemTagNames } from '../db/filesystemRepository'
import { addAnnotationTag, removeAnnotationTag, updateAnnotation } from '../db/annotationRepository'
import { replaceFigurePanelTagNames, updateFigurePanelNotes } from '../db/figurePanelRepository'
import { getAntibody, setAntibody } from '../db/cropAntibodyRepository'
import { LibraryIndex } from '../mcp/libraryIndex'
import { readSuggestions, updateSuggestions } from '../mcp/suggestionStore'
import { antibodyOf, currentValueOf, isLockedTarget, resolveTarget, sameValue, tagNamesOf, type ResolvedTarget } from '../mcp/suggestTargets'
import { planNewFigure } from './newFigurePlan'
import { resolveSourceImage } from '../db/imageSetRepository'
import { MSG_PICTURE_CHANGED, newFigurePanelsText } from '../../shared/newFigureProposal'
import {
  isFigureSuggestion,
  MSG_CHANGED_SINCE,
  MSG_LOCKED_SINCE,
  suggestionValueText,
  suggestionWhat,
  type AcceptOutcome,
  type NewFigurePreview,
  type AntibodyFields,
  type AnyStoredSuggestion,
  type StoredFigureSuggestion,
  type StoredSuggestion,
  type SuggestionList,
  type SuggestionRow
} from '../../shared/aiSuggestionTypes'

interface ResolvedEdit {
  s: StoredSuggestion
  target: ResolvedTarget
  changed: boolean
  locked: boolean // Prompt 271 (B-9): locked since it was suggested
}
// Prompt 306 (AF-2): a new figure; its target is the picture. changed = the picture's content hash differs (Replace image); locked = an existing crop it reuses is locked now
interface ResolvedFigure {
  s: StoredFigureSuggestion
  target: ResolvedTarget
  changed: boolean
  locked: boolean
}
type Resolved = ResolvedEdit | ResolvedFigure
const isFigure = (r: Resolved): r is ResolvedFigure => isFigureSuggestion(r.s)

function resolveFigure(db: Database.Database, index: LibraryIndex, s: StoredFigureSuggestion): ResolvedFigure | null {
  const target = resolveTarget(db, index, s.targetId)
  if (!target || target.kind !== 'image') return null
  const hash = (db.prepare('SELECT content_hash AS h FROM images WHERE id = ?').get(s.targetId) as { h: string } | undefined)?.h ?? null
  const reused = s.value.panels.flatMap((p) => ('cropId' in p.source ? [p.source.cropId] : []))
  const locked = reused.some((id) => ((db.prepare('SELECT is_locked AS v FROM annotations WHERE id = ?').get(id) as { v: number } | undefined)?.v ?? 0) === 1)
  return { s, target, changed: hash !== s.current, locked }
}

// every waiting suggestion with its live target; those whose item (or the folder a move / new folder needs) no longer exists are left out and counted
function resolveAll(db: Database.Database, suggestions: readonly AnyStoredSuggestion[]): { live: Resolved[]; gone: AnyStoredSuggestion[]; index: LibraryIndex } {
  const index = new LibraryIndex(db)
  const live: Resolved[] = []
  const gone: AnyStoredSuggestion[] = []
  for (const s of suggestions) {
    if (isFigureSuggestion(s)) {
      const r = resolveFigure(db, index, s)
      if (r) live.push(r)
      else gone.push(s)
      continue
    }
    const target = resolveTarget(db, index, s.targetId)
    const destinationGone = s.kind === 'move_item' && typeof s.value === 'string' && !index.liveOfType(s.value, ['folder'])
    if (!target || target.kind !== s.targetKind || destinationGone) {
      gone.push(s)
      continue
    }
    const now = currentValueOf(db, index, s.kind, target, s.value)
    live.push({ s, target, changed: !sameValue(now, s.current), locked: isLockedTarget(db, target) })
  }
  return { live, gone, index }
}

function folderText(index: LibraryIndex, id: string | null): string {
  return id === null ? 'Top level' : index.folderPath(id) || 'Top level'
}

function figureRowOf(r: ResolvedFigure): SuggestionRow {
  const v = r.s.value
  return {
    id: r.s.id,
    kind: r.s.kind,
    what: 'New figure',
    targetId: r.s.targetId,
    targetKind: 'image',
    itemName: r.target.name || '(no name)',
    goTo: { kind: 'image', id: r.s.targetId },
    oldText: 'from the picture',
    newText: `${v.name} (${v.rows} × ${v.cols}, ${newFigurePanelsText(v.panels.length)})`,
    reason: r.s.reason,
    changed: r.changed,
    locked: r.locked,
    figure: { name: v.name, rows: v.rows, cols: v.cols, panels: v.panels.length, pictureName: r.target.name }
  }
}

function rowOf(r: Resolved, index: LibraryIndex): SuggestionRow {
  if (isFigure(r)) return figureRowOf(r)
  const { s, target } = r
  let oldText = suggestionValueText(s.current)
  let newText = suggestionValueText(s.value)
  if (s.kind === 'add_tag') {
    oldText = '(no such tag)'
    newText = String(s.value)
  } else if (s.kind === 'remove_tag') {
    oldText = String(s.value)
    newText = '(tag removed)'
  } else if (s.kind === 'set_antibody') {
    const before = s.current as Required<AntibodyFields>
    newText = suggestionValueText({ ...before, ...(s.value as AntibodyFields) })
    oldText = suggestionValueText(before)
  } else if (s.kind === 'new_folder') {
    oldText = '(none)'
  } else if (s.kind === 'move_item') {
    oldText = folderText(index, typeof s.current === 'string' ? s.current : null)
    newText = folderText(index, typeof s.value === 'string' ? s.value : null)
  }
  const goKind = target.kind === 'imageSet' ? 'image' : target.kind
  return {
    id: s.id,
    kind: s.kind,
    what: suggestionWhat(s.kind, target.kind),
    targetId: s.targetId,
    targetKind: target.kind,
    itemName: target.name || '(no name)',
    goTo: target.id && goKind !== 'top' ? { kind: goKind, id: target.id, ...(target.isTemplate ? { isTemplate: true } : {}) } : null,
    oldText,
    newText,
    reason: s.reason,
    changed: r.changed,
    locked: r.locked
  }
}

// the file again, without these ids (read fresh under the file's lock, Prompt 271 B-11: the server may be adding suggestions at this very moment)
function removeFromFile(userData: string, root: string, ids: ReadonlySet<string>): void {
  if (ids.size === 0) return
  updateSuggestions(userData, root, (waiting) => {
    const kept = waiting.filter((s) => !ids.has(s.id))
    return { next: kept.length !== waiting.length ? kept : null, result: undefined }
  })
}

export function countSuggestions(userData: string, root: string): number {
  return readSuggestions(userData, root).length
}

export function listSuggestions(db: Database.Database, userData: string, root: string): SuggestionList {
  const { live, gone, index } = resolveAll(db, readSuggestions(userData, root))
  removeFromFile(userData, root, new Set(gone.map((s) => s.id)))
  return { rows: live.map((r) => rowOf(r, index)), dropped: gone.length }
}

export function rejectSuggestions(db: Database.Database, userData: string, root: string, ids: readonly string[]): SuggestionList {
  removeFromFile(userData, root, new Set(ids))
  return listSuggestions(db, userData, root)
}

// the human edit for one suggestion: the repository function the app's own control calls
function editFor(db: Database.Database, r: ResolvedEdit): () => void {
  const { s, target } = r
  const id = target.id as string
  const value = s.value
  switch (s.kind) {
    case 'rename':
      // a crop's name is its entry name (what the crop list's Name column shows; DEFAULTED); everything else is a filesystem item
      return target.kind === 'crop' ? () => updateAnnotation(db, id, { entryName: String(value) }) : () => renameItem(db, id, String(value))
    case 'set_notes':
      return target.kind === 'crop' ? () => updateAnnotation(db, id, { notes: String(value) }) : () => void updateFigurePanelNotes(db, id, String(value))
    case 'set_entry_name':
      return () => updateAnnotation(db, id, { entryName: String(value) })
    case 'set_protein_name':
      return () => updateAnnotation(db, id, { proteinName: String(value) })
    case 'set_antibody':
      return () => setAntibody(db, id, { ...(getAntibody(db, id) ?? antibodyOf(db, id)), ...(value as AntibodyFields) })
    case 'add_tag':
    case 'remove_tag': {
      const tag = String(value)
      if (target.kind === 'crop') {
        if (s.kind === 'add_tag') return () => addAnnotationTag(db, id, tag)
        return () => {
          const tagRow = db.prepare('SELECT t.id FROM annotation_tags x JOIN tags t ON t.id = x.tag_id WHERE x.annotation_id = ? AND t.name = ? COLLATE NOCASE').get(id, tag) as { id: string } | undefined
          if (tagRow) removeAnnotationTag(db, id, tagRow.id)
        }
      }
      // the tag list read when the edit runs (an earlier accepted tag of the same `Accept all` is kept)
      const next = (): string[] => {
        const names = tagNamesOf(db, target)
        return s.kind === 'add_tag' ? [...names, tag] : names.filter((n) => n.toLowerCase() !== tag.toLowerCase())
      }
      return target.kind === 'figure' ? () => void replaceFigurePanelTagNames(db, id, next()) : () => void replaceFilesystemItemTagNames(db, id, next())
    }
    case 'new_folder':
      return () => {
        const folder = createFolder(db, target.id)
        renameItem(db, folder.id, String(value))
      }
    case 'move_item':
      return () => moveItem(db, id, typeof value === 'string' ? value : null) // a folder into itself: the app's own CycleError text
  }
}

// SG-4: accept these suggestions (in the list's order). Changed ones are refused with `Changed since it was suggested`; the rest are made as human edits in ONE undo step;
// one refused by its edit (as the human edit would be) keeps its own message and stays in the file.
export function acceptSuggestions(db: Database.Database, userData: string, root: string, ids: readonly string[]): AcceptOutcome {
  const wanted = new Set(ids)
  const { live, gone } = resolveAll(db, readSuggestions(userData, root))
  const chosen = live.filter((r) => wanted.has(r.s.id))
  const refused: AcceptOutcome['refused'] = []
  const toDo: Resolved[] = []
  for (const r of chosen) {
    if (r.locked) refused.push({ id: r.s.id, message: MSG_LOCKED_SINCE }) // Prompt 271 (B-9): a lock means the assistant keeps its hands off
    else if (r.changed) refused.push({ id: r.s.id, message: isFigure(r) ? MSG_PICTURE_CHANGED : MSG_CHANGED_SINCE })
    else toDo.push(r)
  }
  const done = new Set<string>()
  let opened: AcceptOutcome['opened']
  // Prompt 306 (AF-2): a new figure is ONE mutateMany (planned when it runs, from the library as it is then); the figure to open is the last one made
  const figureEdit = (r: ResolvedFigure): (() => void) => () => {
    const plan = planNewFigure(db, r.s.value)
    mutateMany(db, plan.changes)
    opened = { panelId: plan.panelId, name: plan.name }
  }
  if (toDo.length > 0) {
    let results: Array<Error | null>
    try {
      results = runAsOneUndoStep(db, toDo.map((r) => (isFigure(r) ? figureEdit(r) : editFor(db, r))))
    } catch (error) {
      // refused before anything was written (view only: a review package)
      const message = error instanceof Error ? error.message : String(error)
      results = toDo.map(() => new Error(message))
    }
    results.forEach((e, i) => {
      if (e === null) done.add(toDo[i].s.id)
      else refused.push({ id: toDo[i].s.id, message: e.message })
    })
  }
  removeFromFile(userData, root, new Set([...done, ...gone.map((s) => s.id)]))
  const list = listSuggestions(db, userData, root)
  return { accepted: done.size, refused, list: { ...list, dropped: list.dropped + gone.length }, ...(opened ? { opened } : {}) }
}

// Prompt 306 (AF-2): the card's preview - the rows Accept would write, built in memory (nothing saved), with the image row each panel is drawn from
export function previewFigureSuggestion(db: Database.Database, userData: string, root: string, id: string): NewFigurePreview | null {
  const s = readSuggestions(userData, root).find((x) => x.id === id)
  if (!s || !isFigureSuggestion(s)) return null
  try {
    const plan = planNewFigure(db, s.value)
    const cropImages: NewFigurePreview['cropImages'] = {}
    for (const crop of plan.crops) cropImages[crop.id] = resolveSourceImage(db, { image_id: crop.imageId })
    return { contents: plan.contents, cropImages }
  } catch {
    return null
  }
}
