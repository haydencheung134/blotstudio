// Prompt 266 (spec Rev 323 SG-2, SG-4) - READ-ONLY: what a suggested change points at and the value it has NOW. One module for both sides, so the server's snapshot
// (`current`, stored with the suggestion) and the app's `Changed since it was suggested` compare the same thing. Named columns only; reads, never writes (AI-14).
// A target is live as the read tools see it (LibraryIndex: not in the Recycle Bin, no binned folder above it; a crop: not orphaned, its image live).
import type Database from 'better-sqlite3'
import type { LibraryIndex } from './libraryIndex'
import type { AntibodyFields, SuggestionKind, SuggestionTargetKind, SuggestionValue } from '../../shared/aiSuggestionTypes'

export interface ResolvedTarget {
  kind: SuggestionTargetKind
  id: string | null
  name: string // what the app shows as its name (a crop: its entry name, else its protein name)
  isTemplate: boolean
  inImageSet: boolean // an image that is a channel of a set (it moves with its set)
  imageId: string | null // a crop's image
}

// which target kinds each suggestion kind accepts (SG-2: the Organise list of AI-1; DEFAULTED: notes only where the app has notes: crops and figures)
export const TARGETS_OF: Record<SuggestionKind, readonly SuggestionTargetKind[]> = {
  rename: ['image', 'crop', 'figure', 'folder'],
  set_notes: ['crop', 'figure'],
  add_tag: ['image', 'crop', 'figure', 'folder'],
  remove_tag: ['image', 'crop', 'figure', 'folder'],
  set_entry_name: ['crop'],
  set_protein_name: ['crop'],
  set_antibody: ['crop'],
  new_folder: ['folder', 'top'],
  move_item: ['image', 'imageSet', 'figure', 'folder']
}

const FS_KIND: Record<string, SuggestionTargetKind> = { folder: 'folder', image: 'image', imageSet: 'imageSet', figurePanel: 'figure', figurePanelTemplate: 'figure' }

// the live item with this id (an fs item or a crop), or null; `null` id = the library's top level
export function resolveTarget(db: Database.Database, index: LibraryIndex, id: string | null): ResolvedTarget | null {
  if (id === null) return { kind: 'top', id: null, name: 'Top level', isTemplate: false, inImageSet: false, imageId: null }
  const row = index.rows.get(id)
  if (row) {
    if (!index.isLive(id)) return null
    const inSet = row.type === 'image' && row.imageSetId !== null && index.rows.has(row.imageSetId)
    return { kind: FS_KIND[row.type], id, name: row.name, isTemplate: row.type === 'figurePanelTemplate', inImageSet: inSet, imageId: null }
  }
  const crop = db.prepare('SELECT id, image_id AS imageId, entry_name AS entryName, protein_name AS proteinName FROM annotations WHERE id = ? AND is_orphaned = 0').get(id) as
    | { id: string; imageId: string; entryName: string; proteinName: string }
    | undefined
  if (!crop || !index.isLive(crop.imageId)) return null
  return { kind: 'crop', id, name: crop.entryName || crop.proteinName, isTemplate: false, inImageSet: false, imageId: crop.imageId }
}

const TAG_SQL: Record<string, string> = {
  image: 'SELECT t.name FROM filesystem_image_tags x JOIN tags t ON t.id = x.tag_id WHERE x.image_id = ?',
  folder: 'SELECT t.name FROM filesystem_folder_tags x JOIN tags t ON t.id = x.tag_id WHERE x.folder_id = ?',
  crop: 'SELECT t.name FROM annotation_tags x JOIN tags t ON t.id = x.tag_id WHERE x.annotation_id = ?',
  figure: 'SELECT t.name FROM figure_panel_tags x JOIN tags t ON t.id = x.tag_id WHERE x.panel_id = ?'
}

export function tagNamesOf(db: Database.Database, target: ResolvedTarget): string[] {
  const sql = TAG_SQL[target.kind]
  return sql && target.id ? (db.prepare(sql).all(target.id) as Array<{ name: string }>).map((r) => r.name) : []
}

export function antibodyOf(db: Database.Database, cropId: string): Required<AntibodyFields> {
  const r = db.prepare('SELECT antibody, product_code AS productCode, dilution, supplier FROM crop_antibodies WHERE annotation_id = ?').get(cropId) as Required<AntibodyFields> | undefined
  return r ? { antibody: r.antibody, productCode: r.productCode, dilution: r.dilution, supplier: r.supplier } : { antibody: '', productCode: '', dilution: '', supplier: '' }
}

function cropText(db: Database.Database, cropId: string, column: 'entry_name' | 'protein_name' | 'notes'): string {
  return ((db.prepare(`SELECT ${column} AS v FROM annotations WHERE id = ?`).get(cropId) as { v: string } | undefined)?.v ?? '')
}

// the target's value NOW, in the shape the suggestion's `current` is stored in. add / remove tag: whether the item has the tag (case-insensitive, as the app's tags).
export function currentValueOf(db: Database.Database, index: LibraryIndex, kind: SuggestionKind, target: ResolvedTarget, value: SuggestionValue): SuggestionValue | boolean {
  const id = target.id
  switch (kind) {
    case 'rename':
      return target.kind === 'crop' && id ? cropText(db, id, 'entry_name') : target.name
    case 'set_notes':
      if (!id) return null
      if (target.kind === 'crop') return cropText(db, id, 'notes')
      return ((db.prepare('SELECT notes FROM figure_panels WHERE id = ?').get(id) as { notes: string } | undefined)?.notes ?? '')
    case 'add_tag':
    case 'remove_tag': {
      const wanted = typeof value === 'string' ? value.toLowerCase() : ''
      return tagNamesOf(db, target).some((n) => n.toLowerCase() === wanted)
    }
    case 'set_entry_name':
      return id ? cropText(db, id, 'entry_name') : null
    case 'set_protein_name':
      return id ? cropText(db, id, 'protein_name') : null
    case 'set_antibody':
      return id ? antibodyOf(db, id) : null
    case 'new_folder':
      return null
    case 'move_item': {
      const row = id ? index.rows.get(id) : undefined
      return row && row.parentId !== null && index.rows.has(row.parentId) ? row.parentId : null
    }
  }
}

// Prompt 271 (B-9): a locked item refuses suggestions (a crop's own lock; a figure's lock). Images, image sets and folders have no lock.
export function isLockedTarget(db: Database.Database, target: ResolvedTarget): boolean {
  if (!target.id) return false
  if (target.kind === 'crop') return ((db.prepare('SELECT is_locked AS v FROM annotations WHERE id = ?').get(target.id) as { v: number } | undefined)?.v ?? 0) === 1
  if (target.kind === 'figure') return ((db.prepare('SELECT locked_at AS v FROM figure_panels WHERE id = ?').get(target.id) as { v: string | null } | undefined)?.v ?? null) !== null
  return false
}

export function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
}
