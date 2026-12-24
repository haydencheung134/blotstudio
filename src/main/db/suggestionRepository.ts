import type Database from 'better-sqlite3'
import type { CorpusEntry } from '../../shared/textSuggest'
import { PLACEHOLDER_TITLE_PATTERN, type SuggestionKind } from '../../shared/suggestionTypes'
import { isCellTextCandidate, mergeCorpusEntries } from '../../shared/textSuggest'
import { tryParseBoundAnnotationJson } from '../../shared/boundAnnotationCell'

// §8.3.10 — read-only corpus for the text suggestions: distinct non-empty values of the field kind,
// archived/trashed items excluded, auto-generated placeholder names excluded. `count` = distinct
// items using exactly that string; `lastUsedAt` = the most recent last_edited_at (created_at for
// titles). No mutation, no schema change; matching/ranking happen in the renderer.
const ANNOTATION_COLUMN: Record<'proteinName' | 'entryName', string> = {
  proteinName: 'protein_name',
  entryName: 'entry_name'
}

export function getSuggestionCorpus(db: Database.Database, kind: SuggestionKind): CorpusEntry[] {
  if (kind === 'channelTitle') {
    // Existing channel titles of live images + crop protein names (the built-in protein starter list is merged in the renderer).
    const titles = db
      .prepare(
        `SELECT i.channel_title AS text, COUNT(*) AS count, MAX(i.last_edited_at) AS lastUsedAt
         FROM images i JOIN filesystem_items f ON f.id = i.id
         WHERE f.is_archived = 0 AND i.channel_title IS NOT NULL AND TRIM(i.channel_title) <> ''
         GROUP BY i.channel_title`
      )
      .all() as CorpusEntry[]
    return mergeCorpusEntries(titles, getSuggestionCorpus(db, 'proteinName'))
  }
  if (kind === 'cellText') return getCellTextCorpus(db)
  let rows: CorpusEntry[]
  if (kind === 'proteinName' || kind === 'entryName') {
    const column = ANNOTATION_COLUMN[kind]
    rows = db
      .prepare(
        `SELECT a.${column} AS text, COUNT(*) AS count, MAX(a.last_edited_at) AS lastUsedAt
         FROM annotations a
         JOIN filesystem_items f ON f.id = a.image_id
         WHERE f.is_archived = 0 AND TRIM(a.${column}) <> ''
         GROUP BY a.${column}`
      )
      .all() as CorpusEntry[]
  } else {
    const types = kind === 'figureTitle' ? ["'figurePanel'", "'figurePanelTemplate'"] : ["'imageSet'"]
    rows = db
      .prepare(
        `SELECT name AS text, COUNT(*) AS count, MAX(created_at) AS lastUsedAt
         FROM filesystem_items
         WHERE is_archived = 0 AND type IN (${types.join(', ')}) AND TRIM(name) <> ''
         GROUP BY name`
      )
      .all() as CorpusEntry[]
    rows = rows.filter((row) => !PLACEHOLDER_TITLE_PATTERN.test(row.text))
  }
  return rows.map((row) => ({ text: row.text, count: row.count, lastUsedAt: row.lastUsedAt }))
}

// §8.3.10 (rev 205) — the tag names in use, offered by every suggestion kind. A tag counts once per ITEM using it (a crop,
// an image, a folder or a figure panel); an item in the Trash contributes nothing, so a tag attached only to trashed items
// is absent. `lastUsedAt` = the latest last_edited_at among its live items. Read-only; no schema change.
export function getTagSuggestionCorpus(db: Database.Database): CorpusEntry[] {
  return db
    .prepare(
      `SELECT t.name AS text, COUNT(*) AS count, MAX(u.edited) AS lastUsedAt
       FROM tags t
       JOIN (
         SELECT x.tag_id AS tag_id, x.annotation_id AS item_id, a.last_edited_at AS edited
         FROM annotation_tags x
         JOIN annotations a ON a.id = x.annotation_id
         JOIN filesystem_items f ON f.id = a.image_id
         WHERE f.is_archived = 0
         UNION ALL
         SELECT x.tag_id, x.folder_id, f.last_edited_at
         FROM filesystem_folder_tags x JOIN filesystem_items f ON f.id = x.folder_id
         WHERE f.is_archived = 0
         UNION ALL
         SELECT x.tag_id, x.image_id, f.last_edited_at
         FROM filesystem_image_tags x JOIN filesystem_items f ON f.id = x.image_id
         WHERE f.is_archived = 0
         UNION ALL
         SELECT x.tag_id, x.panel_id, f.last_edited_at
         FROM figure_panel_tags x JOIN filesystem_items f ON f.id = x.panel_id
         WHERE f.is_archived = 0
       ) u ON u.tag_id = t.id
       WHERE TRIM(t.name) <> ''
       GROUP BY t.id`
    )
    .all() as CorpusEntry[]
}

// §8.3.10 rev 209 — the plain text already used in figure text cells, for the `cellText` kind: distinct trimmed non-empty
// single-line strings of at most 80 characters, from live figures AND templates (panels in the Trash are excluded; crop cells and
// bound-annotation cells are not text). `count` = cells using exactly that string; `lastUsedAt` = the latest panel last_edited_at.
// Read-only, parameterless SQL (the only values are literals); no schema change. The SQL pre-filters length and newlines (cheap, uses
// the cell rows only); the exact eligibility rule and the bound-annotation JSON check are the shared pure functions.
export function getCellTextCorpus(db: Database.Database): CorpusEntry[] {
  const rows = db
    .prepare(
      `SELECT TRIM(c.text_value) AS text, COUNT(*) AS count, MAX(f.last_edited_at) AS lastUsedAt
       FROM figure_cells c
       JOIN figure_rows r ON r.id = c.row_id
       JOIN filesystem_items f ON f.id = r.panel_id
       WHERE c.content_type = 'text'
         AND c.text_value IS NOT NULL
         AND f.is_archived = 0
         AND f.type IN ('figurePanel', 'figurePanelTemplate')
         AND LENGTH(TRIM(c.text_value)) BETWEEN 1 AND 80
         AND INSTR(c.text_value, char(10)) = 0
       GROUP BY TRIM(c.text_value)`
    )
    .all() as CorpusEntry[]
  return rows.filter((row) => isCellTextCandidate(row.text) && tryParseBoundAnnotationJson(row.text) === null)
}
