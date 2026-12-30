import { GROUP_UNIT_SQL, GROUP_VALUE_SQL } from './mwGroupValueSql'
import type Database from 'better-sqlite3'
import { tryParseBoundAnnotationJson } from '../../shared/boundAnnotationCell'
import { compareRanked, escapeLike, matchFields, parseQuery, sqlWordVariants, type SearchField } from '../../shared/librarySearch'
import { LIBRARY_SEARCH_GROUP_ORDER, type LibrarySearchKind, type LibrarySearchRequest, type LibrarySearchResponse, type LibrarySearchRow } from '../../shared/librarySearchTypes'

// §7.1.10 — read-only, library-wide full-text search. SQL (parameterised, LIKE ... ESCAPE, no schema
// change / index / FTS extension) gathers a superset of candidates per kind; the pure
// shared/librarySearch.ts then makes the exact decision (Greek fold, per-word AND across fields) and
// ranks. Trashed items, items under a trashed folder and members of a trashed set are never returned.

interface ItemRow {
  id: string
  parent_id: string | null
  type: string
  name: string
  is_archived: number
}

const NL = '\n'

// Prompt 333 (LD-9): a mark's searchable text. kDa: its number, as before (the word `kda` is matched by the field being there). bp: both spellings (`1.5 kb (1500 bp)`,
// `500 bp (0.5 kb)`), so `1.5 kb` and `1500 bp` find the same marks; nt: `6000 nt`.
const MW_TEXT_SQL = `CASE ${GROUP_UNIT_SQL}
  WHEN 'bp' THEN CASE WHEN ${GROUP_VALUE_SQL} >= 1000 THEN printf('%.15g kb (%.15g bp)', round(${GROUP_VALUE_SQL} / 1000.0, 2), ${GROUP_VALUE_SQL}) ELSE printf('%.15g bp (%.15g kb)', ${GROUP_VALUE_SQL}, ${GROUP_VALUE_SQL} / 1000.0) END
  WHEN 'nt' THEN printf('%.15g nt', ${GROUP_VALUE_SQL})
  ELSE CAST(${GROUP_VALUE_SQL} AS TEXT) END`

// One clause per word: (expr1 LIKE v1 OR expr1 LIKE v2 ... OR expr2 ...). A word equal to a unit word
// (`kda`) is also satisfied by a present numeric field.
function wordClauses(exprs: readonly string[], words: readonly string[], unitExpr?: string): { sql: string; params: string[] } {
  const params: string[] = []
  const clauses = words.map((word) => {
    const parts: string[] = []
    for (const expr of exprs) {
      for (const variant of sqlWordVariants(word)) {
        parts.push(`${expr} LIKE ? ESCAPE '\\'`)
        params.push(`%${escapeLike(variant)}%`)
      }
    }
    if (unitExpr && word.toLowerCase() === 'kda') parts.push(`${unitExpr} IS NOT NULL`)
    return `(${parts.join(' OR ')})`
  })
  return { sql: clauses.join(' AND '), params }
}

const split = (value: string | null): string[] => (value ? value.split(NL).filter((part) => part.length > 0) : [])

export function searchLibrary(db: Database.Database, request: LibrarySearchRequest): LibrarySearchResponse {
  const words = parseQuery(request.q)
  const totals: Record<LibrarySearchKind, number> = { imagesAndSets: 0, folders: 0, figures: 0, crops: 0, figureText: 0 }
  if (words.length === 0) return { rows: [], totals }
  const wanted = new Set(request.kinds)

  const items = new Map<string, ItemRow>()
  for (const row of db.prepare('SELECT id, parent_id, type, name, is_archived FROM filesystem_items').all() as ItemRow[]) items.set(row.id, row)
  const reachableCache = new Map<string, boolean>()
  // The item, its folder chain (and, for a set member, its set) must all be live.
  const reachable = (id: string | null): boolean => {
    if (id === null) return true
    const cached = reachableCache.get(id)
    if (cached !== undefined) return cached
    const row = items.get(id)
    let ok = row !== undefined && row.is_archived === 0
    reachableCache.set(id, false) // cycle guard
    if (ok && row) ok = reachable(row.parent_id)
    reachableCache.set(id, ok)
    return ok
  }
  const pathOf = (parentId: string | null): string => {
    const names: string[] = []
    const seen = new Set<string>()
    let current = parentId
    while (current !== null && !seen.has(current)) {
      seen.add(current)
      const row = items.get(current)
      if (!row) break
      names.unshift(row.name)
      current = row.parent_id
    }
    return names.join(' / ')
  }

  interface Ranked { row: LibrarySearchRow; weight: number; tier: number }
  const ranked: Record<LibrarySearchKind, Ranked[]> = { imagesAndSets: [], folders: [], figures: [], crops: [], figureText: [] }
  const push = (group: LibrarySearchKind, base: Omit<LibrarySearchRow, 'matchedField' | 'snippet' | 'highlight' | 'group'>, fields: SearchField[]): void => {
    const match = matchFields(fields, words)
    if (!match) return
    ranked[group].push({
      row: { ...base, group, matchedField: match.matchedField, snippet: match.snippet, highlight: match.highlight },
      weight: match.weight,
      tier: match.tier
    })
  }
  const tagFields = (value: string | null, label = 'tag'): SearchField[] => split(value).map((tag) => ({ label, weight: 2, value: tag }))
  const mwFields = (value: string | null): SearchField[] => split(value).map((mw) => ({ label: 'MW marker', weight: 1, value: mw, ...(/(bp|kb|nt)\)?$/.test(mw) ? {} : { unitWords: ['kda'] }) }))

  // SC-8 (Prompt 156): the ladder value of a mark is the GROUP value (`GROUP_VALUE_SQL`, Prompt 145's read-side rule), so an old-style mark whose value sits on a sibling row is found; nothing is written
  // --- images (standalone) and image sets ---------------------------------------------------------
  if (wanted.has('imagesAndSets')) {
    const imageTags = `(SELECT group_concat(t.name, char(10)) FROM filesystem_image_tags x JOIN tags t ON t.id = x.tag_id WHERE x.image_id = f.id)`
    const imageMw = `(SELECT group_concat(${MW_TEXT_SQL}, char(10)) FROM mw_marks m WHERE m.image_id = f.id AND ${GROUP_VALUE_SQL} IS NOT NULL)`
    const where = wordClauses(['f.name', 'i.original_filename', imageTags, imageMw], words, imageMw)
    const images = db
      .prepare(
        `SELECT f.id, f.name, f.parent_id, i.original_filename AS filename, ${imageTags} AS tags, ${imageMw} AS mw
         FROM filesystem_items f JOIN images i ON i.id = f.id
         WHERE f.type = 'image' AND f.is_archived = 0 AND i.image_set_id IS NULL AND ${where.sql}`
      )
      .all(...where.params) as Array<{ id: string; name: string; parent_id: string | null; filename: string; tags: string | null; mw: string | null }>
    for (const image of images) {
      if (!reachable(image.id)) continue
      push('imagesAndSets', { kind: 'image', id: image.id, title: image.name, path: pathOf(image.parent_id) }, [
        { label: 'name', weight: 3, value: image.name },
        { label: 'file name', weight: 2, value: image.filename },
        ...tagFields(image.tags),
        ...mwFields(image.mw)
      ])
    }

    // A set matches as its row; its members' file names, tags and MW marks count as the set's own.
    const memberFrom = `FROM images mi JOIN filesystem_items mf ON mf.id = mi.id WHERE mi.image_set_id = f.id AND mf.is_archived = 0`
    const setFiles = `(SELECT group_concat(mi.original_filename, char(10)) ${memberFrom})`
    const setTags = `(SELECT group_concat(t.name, char(10)) FROM images mi JOIN filesystem_items mf ON mf.id = mi.id JOIN filesystem_image_tags x ON x.image_id = mi.id JOIN tags t ON t.id = x.tag_id WHERE mi.image_set_id = f.id AND mf.is_archived = 0)`
    const setMw = `(SELECT group_concat(${MW_TEXT_SQL}, char(10)) FROM images mi JOIN filesystem_items mf ON mf.id = mi.id JOIN mw_marks m ON m.image_id = mi.id WHERE mi.image_set_id = f.id AND mf.is_archived = 0 AND ${GROUP_VALUE_SQL} IS NOT NULL)`
    const setWhere = wordClauses(['f.name', setFiles, setTags, setMw], words, setMw)
    const sets = db
      .prepare(
        `SELECT f.id, f.name, f.parent_id, ${setFiles} AS files, ${setTags} AS tags, ${setMw} AS mw
         FROM filesystem_items f WHERE f.type = 'imageSet' AND f.is_archived = 0 AND ${setWhere.sql}`
      )
      .all(...setWhere.params) as Array<{ id: string; name: string; parent_id: string | null; files: string | null; tags: string | null; mw: string | null }>
    for (const set of sets) {
      if (!reachable(set.id)) continue
      push('imagesAndSets', { kind: 'imageSet', id: set.id, title: set.name, path: pathOf(set.parent_id) }, [
        { label: 'name', weight: 3, value: set.name },
        ...split(set.files).map((file) => ({ label: 'file name', weight: 2, value: file })),
        ...tagFields(set.tags),
        ...mwFields(set.mw)
      ])
    }
  }

  // --- folders ------------------------------------------------------------------------------------
  if (wanted.has('folders')) {
    const folderTags = `(SELECT group_concat(t.name, char(10)) FROM filesystem_folder_tags x JOIN tags t ON t.id = x.tag_id WHERE x.folder_id = f.id)`
    const where = wordClauses(['f.name', folderTags], words)
    const folders = db
      .prepare(`SELECT f.id, f.name, f.parent_id, ${folderTags} AS tags FROM filesystem_items f WHERE f.type = 'folder' AND f.is_archived = 0 AND ${where.sql}`)
      .all(...where.params) as Array<{ id: string; name: string; parent_id: string | null; tags: string | null }>
    for (const folder of folders) {
      if (!reachable(folder.id)) continue
      push('folders', { kind: 'folder', id: folder.id, title: folder.name, path: pathOf(folder.parent_id) }, [
        { label: 'name', weight: 3, value: folder.name },
        ...tagFields(folder.tags)
      ])
    }
  }

  // --- figures / templates ------------------------------------------------------------------------
  if (wanted.has('figures')) {
    const panelTags = `(SELECT group_concat(t.name, char(10)) FROM figure_panel_tags x JOIN tags t ON t.id = x.tag_id WHERE x.panel_id = f.id)`
    const where = wordClauses(['f.name', 'p.notes', panelTags], words)
    const panels = db
      .prepare(
        `SELECT f.id, f.name, f.type, f.parent_id, p.notes, ${panelTags} AS tags
         FROM filesystem_items f JOIN figure_panels p ON p.id = f.id
         WHERE f.type IN ('figurePanel', 'figurePanelTemplate') AND f.is_archived = 0 AND ${where.sql}`
      )
      .all(...where.params) as Array<{ id: string; name: string; type: string; parent_id: string | null; notes: string; tags: string | null }>
    for (const panel of panels) {
      if (!reachable(panel.id)) continue
      push('figures', { kind: panel.type === 'figurePanelTemplate' ? 'template' : 'figure', id: panel.id, title: panel.name, path: pathOf(panel.parent_id) }, [
        { label: 'name', weight: 3, value: panel.name },
        { label: 'notes', weight: 1, value: panel.notes },
        ...tagFields(panel.tags)
      ])
    }
  }

  // --- crops ----------------------------------------------------------------------------------------
  if (wanted.has('crops')) {
    const cropTags = `(SELECT group_concat(t.name, char(10)) FROM annotation_tags x JOIN tags t ON t.id = x.tag_id WHERE x.annotation_id = a.id)`
    const mw = `CAST(a.expected_mw_kda AS TEXT)`
    // Prompt 191 (AB-7): the antibody record's text, from the table the inspector writes (a correlated sub-select on its primary key; no new index)
    const abAntibody = `(SELECT ca.antibody FROM crop_antibodies ca WHERE ca.annotation_id = a.id)`
    const abCode = `(SELECT ca.product_code FROM crop_antibodies ca WHERE ca.annotation_id = a.id)`
    const abSupplier = `(SELECT ca.supplier FROM crop_antibodies ca WHERE ca.annotation_id = a.id)`
    const where = wordClauses(['a.entry_name', 'a.protein_name', 'a.notes', 'a.replicate_group_id', cropTags, abAntibody, abCode, abSupplier, mw], words, mw)
    const crops = db
      .prepare(
        `SELECT a.id, a.name, a.entry_name, a.protein_name, a.notes, a.replicate_group_id AS grp, a.linked_group_id, ${cropTags} AS tags, ${mw} AS mw, ${abAntibody} AS ab_antibody, ${abCode} AS ab_code, ${abSupplier} AS ab_supplier,
                a.image_id, f.name AS image_name, f.parent_id AS image_parent, i.image_set_id
         FROM annotations a JOIN images i ON i.id = a.image_id JOIN filesystem_items f ON f.id = a.image_id
         WHERE f.is_archived = 0 AND a.is_orphaned = 0 AND ${where.sql}`
      )
      .all(...where.params) as Array<{
      id: string; name: string; entry_name: string; protein_name: string; notes: string; grp: string | null; linked_group_id: string | null
      tags: string | null; mw: string | null; ab_antibody: string | null; ab_code: string | null; ab_supplier: string | null; image_id: string; image_name: string; image_parent: string | null; image_set_id: string | null
    }>
    const seenRegions = new Set<string>()
    for (const crop of crops) {
      if (!reachable(crop.image_id) || (crop.image_set_id !== null && !reachable(crop.image_set_id))) continue
      const regionKey = crop.linked_group_id ?? crop.id
      if (seenRegions.has(regionKey)) continue // one result per crop region, not one per channel
      const before = ranked.crops.length
      push('crops', { kind: 'crop', id: crop.id, title: crop.entry_name || crop.protein_name || crop.name, path: [crop.image_name, pathOf(crop.image_parent)].filter(Boolean).join(' · ') }, [
        { label: 'entry name', weight: 3, value: crop.entry_name },
        { label: 'protein name', weight: 3, value: crop.protein_name },
        { label: 'notes', weight: 1, value: crop.notes },
        { label: 'antibody', weight: 2, value: crop.ab_antibody ?? '' },
        { label: 'product code', weight: 2, value: crop.ab_code ?? '' },
        { label: 'supplier', weight: 1, value: crop.ab_supplier ?? '' },
        ...tagFields(crop.tags),
        { label: 'group', weight: 2, value: crop.grp ?? '' },
        ...(crop.mw !== null ? [{ label: 'expected MW', weight: 1, value: crop.mw, unitWords: ['kda'] }] : [])
      ])
      if (ranked.crops.length > before) seenRegions.add(regionKey)
    }
  }

  // --- figure text (plain cell text + Text Box shape text) -----------------------------------------
  if (wanted.has('figureText')) {
    const cellWhere = wordClauses(['c.text_value'], words)
    const cells = db
      .prepare(
        `SELECT c.id, c.text_value, f.id AS panel_id, f.name AS panel_name, f.type, f.parent_id
         FROM figure_cells c JOIN figure_rows r ON r.id = c.row_id JOIN filesystem_items f ON f.id = r.panel_id
         WHERE c.content_type = 'text' AND f.is_archived = 0 AND ${cellWhere.sql}`
      )
      .all(...cellWhere.params) as Array<{ id: string; text_value: string; panel_id: string; panel_name: string; type: string; parent_id: string | null }>
    for (const cell of cells) {
      if (!reachable(cell.panel_id) || tryParseBoundAnnotationJson(cell.text_value) !== null) continue // bound-annotation cells: their text is the crop's own fields
      push('figureText', { kind: 'figureText', id: cell.panel_id, cellId: cell.id, isTemplate: cell.type === 'figurePanelTemplate', title: cell.panel_name, path: pathOf(cell.parent_id) }, [{ label: 'cell text', weight: 1, value: cell.text_value }])
    }
    const shapeWhere = wordClauses(['s.text_value'], words)
    const shapes = db
      .prepare(
        `SELECT s.id, s.text_value, f.id AS panel_id, f.name AS panel_name, f.type, f.parent_id
         FROM panel_shapes s JOIN filesystem_items f ON f.id = s.panel_id
         WHERE s.shape_type = 'textBox' AND f.is_archived = 0 AND ${shapeWhere.sql}`
      )
      .all(...shapeWhere.params) as Array<{ id: string; text_value: string | null; panel_id: string; panel_name: string; type: string; parent_id: string | null }>
    for (const shape of shapes) {
      if (!reachable(shape.panel_id)) continue
      push('figureText', { kind: 'figureText', id: shape.panel_id, shapeId: shape.id, isTemplate: shape.type === 'figurePanelTemplate', title: shape.panel_name, path: pathOf(shape.parent_id) }, [{ label: 'text box', weight: 1, value: shape.text_value ?? '' }])
    }
  }

  const rows: LibrarySearchRow[] = []
  for (const group of LIBRARY_SEARCH_GROUP_ORDER) {
    const list = ranked[group].sort((a, b) => compareRanked({ weight: a.weight, tier: a.tier, title: a.row.title }, { weight: b.weight, tier: b.tier, title: b.row.title }))
    totals[group] = list.length
    for (const entry of list.slice(0, Math.max(0, request.limit))) rows.push(entry.row)
  }
  return { rows, totals }
}
