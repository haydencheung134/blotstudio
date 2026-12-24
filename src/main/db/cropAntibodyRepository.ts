// Prompt 191 (AB-1, AB-3, AB-6) - the antibody record of a crop. ONE optional row per crop in `crop_antibodies` (an annotation id is the key; a crop with no record has no row).
// Every write goes through mutate() / mutateMany() with a MutationChange, so an edit is one undo step, a copy / paste carries the row, and a delete lists the row in the SAME command
// (the cascade alone would remove it without a history entry, and undo could not bring it back).
import type Database from 'better-sqlite3'
import { mutate, type MutationChange } from './mutate'
import { isEmptyAntibody, normaliseAntibody, type AntibodyRecord, type CatalogueEntry } from '../../shared/antibodyTypes'
import { ANTIBODY_LIBRARY_ROW_LIMIT, suggestAntibodies, type LibraryAntibodyRow } from '../../shared/antibodySuggest'
import type { AntibodyField, AntibodySuggestion } from '../../shared/antibodyTypes'

interface Row {
  annotation_id: string
  antibody: string
  product_code: string
  dilution: string
  supplier: string
  updated_at: string
}

const toRecord = (r: Row): AntibodyRecord => ({ antibody: r.antibody, productCode: r.product_code, dilution: r.dilution, supplier: r.supplier })

export function getAntibody(db: Database.Database, annotationId: string): AntibodyRecord | null {
  const r = db.prepare('SELECT * FROM crop_antibodies WHERE annotation_id = ?').get(annotationId) as Row | undefined
  return r ? toRecord(r) : null
}

// one read for many crops (the inspector's list, the passport's panels)
export function getAntibodies(db: Database.Database, annotationIds: readonly string[]): Map<string, AntibodyRecord> {
  const out = new Map<string, AntibodyRecord>()
  const ids = [...new Set(annotationIds)]
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500)
    const rows = db.prepare(`SELECT * FROM crop_antibodies WHERE annotation_id IN (${chunk.map(() => '?').join(', ')})`).all(...chunk) as Row[]
    for (const r of rows) out.set(r.annotation_id, toRecord(r))
  }
  return out
}

// AB-1 / AB-6: set the record of one crop. Four empty fields (after trimming) = no record = the row is removed. Nothing changes when the text is already what is stored (no empty undo step).
export function setAntibody(db: Database.Database, annotationId: string, input: Partial<AntibodyRecord>): void {
  if (db.prepare('SELECT 1 FROM annotations WHERE id = ?').get(annotationId) === undefined) return
  const next = normaliseAntibody(input)
  const current = getAntibody(db, annotationId)
  const same = current ? JSON.stringify(current) === JSON.stringify(next) : isEmptyAntibody(next)
  if (same) return
  mutate(db, 'crop_antibodies', annotationId, () => {
    if (isEmptyAntibody(next)) db.prepare('DELETE FROM crop_antibodies WHERE annotation_id = ?').run(annotationId)
    else {
      db.prepare(
        `INSERT INTO crop_antibodies (annotation_id, antibody, product_code, dilution, supplier, updated_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(annotation_id) DO UPDATE SET antibody = excluded.antibody, product_code = excluded.product_code, dilution = excluded.dilution, supplier = excluded.supplier, updated_at = excluded.updated_at`
      ).run(annotationId, next.antibody, next.productCode, next.dilution, next.supplier, new Date().toISOString())
    }
  })
}

// AB-6 copy / paste / fork: the change that gives `newId` the record of `sourceId` (none when the source has no record). Callers put it in the SAME mutateMany as the new annotation row.
export function planAntibodyClone(db: Database.Database, sourceId: string, newId: string): MutationChange[] {
  const source = db.prepare('SELECT * FROM crop_antibodies WHERE annotation_id = ?').get(sourceId) as Row | undefined
  if (!source) return []
  return [
    {
      tableName: 'crop_antibodies',
      entityId: newId,
      updateFn: () =>
        db
          .prepare('INSERT INTO crop_antibodies (annotation_id, antibody, product_code, dilution, supplier, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(newId, source.antibody, source.product_code, source.dilution, source.supplier, new Date().toISOString())
    }
  ]
}

// AB-6: the change that gives `newId` an explicit record (a crop pasted from a Copy edits snapshot). Nothing for an empty record.
export function planAntibodyRecord(db: Database.Database, newId: string, record: AntibodyRecord | null | undefined): MutationChange[] {
  const r = normaliseAntibody(record ?? {})
  if (isEmptyAntibody(r)) return []
  return [
    {
      tableName: 'crop_antibodies',
      entityId: newId,
      updateFn: () =>
        void db
          .prepare('INSERT INTO crop_antibodies (annotation_id, antibody, product_code, dilution, supplier, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(newId, r.antibody, r.productCode, r.dilution, r.supplier, new Date().toISOString())
    }
  ]
}

// AB-6 delete: one no-op-bodied change per record, so the history keeps the row before the annotation's own DELETE (and its cascade) and undo restores it (the pattern the tag rows use).
export function planAntibodyDelete(db: Database.Database, annotationIds: readonly string[]): MutationChange[] {
  const ids = [...new Set(annotationIds)]
  if (ids.length === 0) return []
  const rows = db.prepare(`SELECT annotation_id FROM crop_antibodies WHERE annotation_id IN (${ids.map(() => '?').join(', ')})`).all(...ids) as Array<{ annotation_id: string }>
  return rows.map((r) => ({ tableName: 'crop_antibodies', entityId: r.annotation_id, updateFn: () => {} }))
}

// AB-3: the user's earlier entries of this library, one row per distinct antibody / product code / supplier / dilution with its use count and newest use (suggestAntibodies folds them). Crops of archived images do not count.
export function libraryAntibodyRows(db: Database.Database): LibraryAntibodyRow[] {
  return db
    .prepare(
      `SELECT c.antibody AS antibody, c.product_code AS productCode, c.supplier AS supplier, c.dilution AS dilution, COUNT(*) AS count, MAX(c.updated_at) AS lastAt
       FROM crop_antibodies c JOIN annotations a ON a.id = c.annotation_id JOIN filesystem_items f ON f.id = a.image_id
       WHERE f.is_archived = 0
       GROUP BY c.antibody COLLATE NOCASE, c.product_code COLLATE NOCASE, c.supplier COLLATE NOCASE, c.dilution
       ORDER BY count DESC, lastAt DESC LIMIT ?`
    )
    .all(ANTIBODY_LIBRARY_ROW_LIMIT) as LibraryAntibodyRow[]
}

export function antibodySuggestions(db: Database.Database, catalogue: readonly CatalogueEntry[], field: AntibodyField, text: string, antibody: string): AntibodySuggestion[] {
  return suggestAntibodies({ field, text, antibody, library: libraryAntibodyRows(db), catalogue })
}
