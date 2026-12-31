// Prompt 229 (spec 10D AI-11, first three tools) - `library_info`, `get_folder_tree`, `get_item`. All read-only: text and numbers only, named columns only
// (never `SELECT *` on a table holding scan_user / scan_comment / raw_metadata_text), no absolute path (the original FILE NAME and the library-relative folder
// path only), no pixels or thumbnails, Recycle Bin items excluded. Every tool description ends with the AI-5 sentence (describeTool).
import type Database from 'better-sqlite3'
import { SCHEMA_VERSION } from '../db/schema'
import { GROUP_UNIT_SQL, GROUP_VALUE_SQL } from '../db/mwGroupValueSql'
import type { MwUnit } from '../../shared/mwUnits'
import { duplicateOfRecord } from '../db/duplicateOf'
import { tryParseBoundAnnotationJson } from '../../shared/boundAnnotationCell'
import { figuresUsingCrops, LibraryIndex, type FsRow } from './libraryIndex'
import { RETRIEVAL_TOOL_DEFINITIONS, runRetrievalTool } from './retrievalTools'
import { chartData, CHART_TOOL_DEFINITIONS } from './chartTools'
import { FIGURE_LAYOUT_TOOL_DEFINITIONS, figureLayoutTool } from './figureLayoutTool'
import { compareQuantTool, COMPARE_TOOL_DEFINITIONS } from './compareQuantTool'
import { figureMethodsTool, METHODS_TOOL_DEFINITIONS } from './methodsTool'
import { estimateKdaTool, KDA_TOOL_DEFINITIONS } from './kdaTool'
import { allowedList, PICTURE_TOOL_DEFINITIONS } from './pictureTools'
import { SUGGEST_TOOL_DEFINITIONS } from './suggestTool'
import { SUGGEST_FIGURE_TOOL_DEFINITIONS } from './suggestFigureTool'
import { NOTHING_ALLOWED } from './gate'
import { Refusal } from './messages'
import { badArgs, notFound, optionalString, type Args, type Body, type ToolDefinition, type ToolEnv } from './args'
import { decodeCursor, describeTool, encodeCursor, PAGE_SIZE, pageOf, userText } from './result'
import type { OpenLibrary } from './gate'

export type { ToolDefinition, ToolEnv } from './args'

export const TREE_DEPTH_DEFAULT = 2
export const TREE_DEPTH_MAX = 5

export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: 'library_info',
    description: describeTool(
      'BlotStudio (read only): the library the user last opened in BlotStudio (or the one this server was started on): its name, schema version, the BlotStudio version, and how many images, image sets, crops, figures and folders it holds (items in the Recycle Bin are not counted). allowed lists what the user lets assistants use: text always; images (view_image display, view_crop, view_folder), original (view_image mode original), overlays (outlines on images, view_quantification), profiles (get_profile), figures (view_figure: the pictures of figures and charts BlotStudio saves), suggest (suggest_changes: text changes the user accepts or rejects in BlotStudio).'
    ),
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'get_folder_tree',
    description: describeTool(
      `BlotStudio (read only): the folders of the library and what is in them (folders, images, image sets with their channels, figures), depth first in the app's order. Optional folderId starts below that folder (default: the top level); depth is how many levels to list (default ${TREE_DEPTH_DEFAULT}, at most ${TREE_DEPTH_MAX}). Pages of ${PAGE_SIZE} entries: pass nextCursor back as cursor for the next page. Use get_item with an entry's id for details.`
    ),
    inputSchema: {
      type: 'object',
      properties: {
        folderId: { type: 'string', description: 'id of a folder from an earlier result; omit for the top level' },
        depth: { type: 'integer', minimum: 1, maximum: TREE_DEPTH_MAX, description: `levels to list, default ${TREE_DEPTH_DEFAULT}` },
        cursor: { type: 'string', description: 'nextCursor of the previous page' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'get_item',
    description: describeTool(
      `BlotStudio (read only): the text facts of one image, crop or figure. Image: name, original file name, format and bit depth, size, acquisition facts, image set and channel slot, tags, the image it is a copy of (duplicateOf, null when not a copy), crops on it, figures using it. Crop: entry and protein name, antibody record, tags, notes, MW values, its image, figures using it, locked or not. Figure: title, folder, dates, tags, notes, locked or not, crops in panel order, cell text. Lists come in pages of ${PAGE_SIZE}: pass nextCursor back as cursor.`
    ),
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['image', 'crop', 'figure'] },
        id: { type: 'string', description: 'id from an earlier result' },
        cursor: { type: 'string', description: 'nextCursor of the previous page' }
      },
      required: ['kind', 'id'],
      additionalProperties: false
    }
  },
  ...RETRIEVAL_TOOL_DEFINITIONS,
  ...CHART_TOOL_DEFINITIONS,
  ...FIGURE_LAYOUT_TOOL_DEFINITIONS, // Prompt 263 (FL-1)
  ...KDA_TOOL_DEFINITIONS, // Prompt 264 (KD-1)
  ...METHODS_TOOL_DEFINITIONS, // Prompt 265 (MT-1)
  ...COMPARE_TOOL_DEFINITIONS, // Prompt 265 (CQ-1)
  ...PICTURE_TOOL_DEFINITIONS,
  ...SUGGEST_TOOL_DEFINITIONS, // Prompt 266 (SG-2): handled in server.ts (it needs the user-data folder)
  ...SUGGEST_FIGURE_TOOL_DEFINITIONS // Prompt 306 (AF-1): handled in server.ts as suggest_changes is
]

export const TOOL_NAMES = TOOL_DEFINITIONS.map((t) => t.name)

// ---------------- library_info ----------------
function libraryInfo(lib: OpenLibrary, env: ToolEnv): Body {
  const index = new LibraryIndex(lib.db)
  let crops = 0
  for (const row of lib.db.prepare('SELECT image_id AS imageId FROM annotations WHERE is_orphaned = 0').all() as Array<{ imageId: string }>) if (index.isLive(row.imageId)) crops++
  return {
    schemaVersion: SCHEMA_VERSION,
    appVersion: env.appVersion,
    allowed: [...allowedList(env.allow ?? NOTHING_ALLOWED), ...(env.suggest === true ? ['suggest'] : [])], // Prompt 266 (SG-1)
    counts: {
      images: index.countLive(['image']),
      imageSets: index.countLive(['imageSet']),
      crops,
      figures: index.countLive(['figurePanel']),
      figureTemplates: index.countLive(['figurePanelTemplate']),
      folders: index.countLive(['folder'])
    }
  }
}

// ---------------- get_folder_tree ----------------
const KIND_OF: Record<FsRow['type'], string> = { folder: 'folder', image: 'image', imageSet: 'imageSet', figurePanel: 'figure', figurePanelTemplate: 'figure' }

function folderTree(lib: OpenLibrary, args: Args): Body {
  const folderId = optionalString(args, 'folderId')
  const depthArg = args['depth']
  if (depthArg !== undefined && depthArg !== null && (typeof depthArg !== 'number' || !Number.isInteger(depthArg) || depthArg < 1)) throw badArgs(`depth must be a whole number from 1 to ${TREE_DEPTH_MAX}.`)
  const depth = Math.min(TREE_DEPTH_MAX, typeof depthArg === 'number' ? depthArg : TREE_DEPTH_DEFAULT)
  const index = new LibraryIndex(lib.db)
  const start = folderId === null ? null : index.liveOfType(folderId, ['folder'])
  if (folderId !== null && !start) throw notFound('folder')
  const offset = decodeCursor('get_folder_tree', JSON.stringify([folderId, depth]), args['cursor'])

  const entries: Body[] = []
  const walk = (parent: FsRow | null, level: number): void => {
    for (const row of index.childrenOf(parent)) {
      const hasChildren = row.type === 'folder' || row.type === 'imageSet'
      const children = hasChildren ? index.childrenOf(row) : []
      const entry: Body = { id: row.id, kind: KIND_OF[row.type], name: userText(row.name), depth: level, parentId: parent ? parent.id : null }
      if (row.type === 'figurePanelTemplate') entry['template'] = true
      if (row.type === 'image' && row.channelSlot) entry['channelSlot'] = row.channelSlot
      if (hasChildren) entry['childCount'] = children.length
      entries.push(entry)
      if (hasChildren && level < depth) walk(row, level + 1)
    }
  }
  walk(start, 1)
  const page = pageOf(entries, 'get_folder_tree', JSON.stringify([folderId, depth]), offset)
  return {
    folder: start ? { id: start.id, name: userText(start.name), path: userText(index.folderPath(start.id)) } : { id: null, name: null, path: userText('') },
    depth,
    entries: page.items,
    total: page.total,
    nextCursor: page.nextCursor
  }
}

// ---------------- get_item ----------------
// AI-11: an item has several lists; one cursor pages them together (page n holds entries n*50.. of every list)
function pagedLists(lists: Record<string, unknown[]>, key: string, offset: number): Body {
  const out: Body = {}
  let more = false
  for (const [name, list] of Object.entries(lists)) {
    out[name] = list.slice(offset, offset + PAGE_SIZE)
    out[`${name}Total`] = list.length
    if (offset + PAGE_SIZE < list.length) more = true
  }
  out['nextCursor'] = more ? encodeCursor('get_item', key, offset + PAGE_SIZE) : null
  return out
}

const BIT_DEPTH: Record<string, number> = { uchar: 8, ushort: 16, float: 32 }

function tagNames(db: Database.Database, sql: string, id: string): Array<{ userText: string }> {
  return (db.prepare(sql).all(id) as Array<{ name: string }>).map((t) => userText(t.name))
}

function displayedProteinName(row: { proteinName: string; entryName: string }): string {
  return row.proteinName || row.entryName
}

function imageItem(db: Database.Database, index: LibraryIndex, row: FsRow, key: string, offset: number): Body {
  const image = db
    .prepare(
      `SELECT i.original_filename AS originalFileName, i.mime_type AS mimeType, i.pixel_format AS pixelFormat, i.pixel_width AS width, i.pixel_height AS height,
              i.file_size_bytes AS fileSizeBytes, i.image_set_id AS imageSetId, i.channel_slot AS channelSlot, i.channel_title AS channelTitle,
              i.channel_raw_label AS channelLabel, i.channel_excitation_nm AS excitationNm, i.channel_emission_nm AS emissionNm, i.uploaded_at AS importedAt,
              a.instrument_vendor AS vendor, a.instrument_model AS model, a.acquired_at AS acquiredAt
       FROM images i LEFT JOIN acquisitions a ON a.id = i.acquisition_id WHERE i.id = ?`
    )
    .get(row.id) as {
    originalFileName: string
    mimeType: string
    pixelFormat: string | null
    width: number
    height: number
    fileSizeBytes: number
    imageSetId: string | null
    channelSlot: string | null
    channelTitle: string | null
    channelLabel: string | null
    excitationNm: number | null
    emissionNm: number | null
    importedAt: string
    vendor: string | null
    model: string | null
    acquiredAt: string | null
  }
  const set = image.imageSetId ? index.liveOfType(image.imageSetId, ['imageSet']) : null
  const crops = db
    .prepare('SELECT id, name, entry_name AS entryName, protein_name AS proteinName FROM annotations WHERE image_id = ? AND is_orphaned = 0 ORDER BY created_at, id')
    .all(row.id) as Array<{ id: string; name: string; entryName: string; proteinName: string }>
  const lists = pagedLists(
    {
      crops: crops.map((c) => ({ id: c.id, name: userText(c.name), entryName: userText(c.entryName), proteinName: userText(displayedProteinName(c)) })),
      figuresUsingIt: figuresUsingCrops(db, index, crops.map((c) => c.id))
    },
    key,
    offset
  )
  const fileName = image.originalFileName.split(/[\\/]/).pop() ?? '' // AI-4: the original file NAME only, never a folder of the user's disk
  return {
    kind: 'image',
    id: row.id,
    name: userText(row.name),
    originalFileName: userText(fileName),
    folderPath: userText(index.folderPath(index.locationOf(row))),
    format: { mimeType: image.mimeType, bitDepth: image.pixelFormat ? (BIT_DEPTH[image.pixelFormat] ?? null) : null, floatSamples: image.pixelFormat === 'float' },
    size: { width: image.width, height: image.height, fileSizeBytes: image.fileSizeBytes },
    importedAt: image.importedAt,
    acquisition: {
      vendor: image.vendor,
      model: image.model,
      acquiredAt: image.acquiredAt,
      channelLabel: image.channelLabel,
      excitationNm: image.excitationNm,
      emissionNm: image.emissionNm
    },
    imageSet: set ? { id: set.id, name: userText(set.name) } : null,
    channelSlot: set ? image.channelSlot : null,
    channelTitle: set ? userText(image.channelTitle) : null,
    tags: tagNames(db, 'SELECT t.name FROM filesystem_image_tags x JOIN tags t ON t.id = x.tag_id WHERE x.image_id = ? ORDER BY t.name COLLATE NOCASE', row.id),
    duplicateOf: duplicateOfFact(db, row.id), // Prompt 302 (DU-3): null when the image is not a copy
    ...lists
  }
}

// DU-3: { imageId, name, sameOriginal: true } of a copy (`name` null once the original is in the Recycle Bin), as the passport writes it
function duplicateOfFact(db: Database.Database, imageId: string): { imageId: string | null; name: { userText: string } | null; sameOriginal: true } | null {
  const record = duplicateOfRecord(db, imageId)
  return record ? { imageId: record.imageId, name: record.name === null ? null : userText(record.name), sameOriginal: true } : null
}


function cropItem(db: Database.Database, index: LibraryIndex, cropId: string, key: string, offset: number): Body {
  const crop = db
    .prepare(
      `SELECT id, image_id AS imageId, name, entry_name AS entryName, protein_name AS proteinName, notes, is_locked AS locked, expected_mw_kda AS expectedMwKda,
              is_loading_control AS loadingControl, created_at AS createdAt, last_edited_at AS lastEditedAt
       FROM annotations WHERE id = ? AND is_orphaned = 0`
    )
    .get(cropId) as
    | { id: string; imageId: string; name: string; entryName: string; proteinName: string; notes: string; locked: number; expectedMwKda: number | null; loadingControl: number; createdAt: string; lastEditedAt: string }
    | undefined
  const image = crop ? index.liveOfType(crop.imageId, ['image']) : null
  if (!crop || !image) throw notFound('crop')
  const antibody = db.prepare('SELECT antibody, product_code AS productCode, dilution, supplier FROM crop_antibodies WHERE annotation_id = ?').get(crop.id) as
    | { antibody: string; productCode: string; dilution: string; supplier: string }
    | undefined
  const mw = (db.prepare(`SELECT ${GROUP_VALUE_SQL} AS kda, ${GROUP_UNIT_SQL} AS unit FROM mw_mark_crops mc JOIN mw_marks m ON m.id = mc.mw_mark_id WHERE mc.annotation_id = ?`).all(crop.id) as Array<{ kda: number | null; unit: MwUnit }>)
    .filter((r): r is { kda: number; unit: MwUnit } => typeof r.kda === 'number')
    .sort((a, b) => b.kda - a.kda)
  const lists = pagedLists({ figuresUsingIt: figuresUsingCrops(db, index, [crop.id]) }, key, offset)
  return {
    kind: 'crop',
    id: crop.id,
    name: userText(crop.name),
    entryName: userText(crop.entryName),
    proteinName: userText(displayedProteinName(crop)),
    antibody: antibody
      ? { antibody: userText(antibody.antibody), productCode: userText(antibody.productCode), dilution: userText(antibody.dilution), supplier: userText(antibody.supplier) }
      : null,
    tags: tagNames(db, 'SELECT t.name FROM annotation_tags x JOIN tags t ON t.id = x.tag_id WHERE x.annotation_id = ? ORDER BY t.name COLLATE NOCASE', crop.id),
    notes: userText(crop.notes),
    mwValuesKda: mw.map((r) => r.kda),
    mwUnit: [...new Set(mw.map((r) => r.unit))].join(' / ') || null, // Prompt 333: the unit of those values (kDa, kb, bp or nt; the values of kb marks are in bp)
    expectedMwKda: crop.expectedMwKda,
    loadingControl: crop.loadingControl === 1,
    locked: crop.locked === 1,
    createdAt: crop.createdAt,
    lastEditedAt: crop.lastEditedAt,
    image: { id: image.id, name: userText(image.name), folderPath: userText(index.folderPath(index.locationOf(image))) },
    ...lists
  }
}

function figureItem(db: Database.Database, index: LibraryIndex, row: FsRow, key: string, offset: number): Body {
  const panel = db.prepare('SELECT notes, locked_at AS lockedAt FROM figure_panels WHERE id = ?').get(row.id) as { notes: string; lockedAt: string | null } | undefined
  if (!panel) throw notFound('figure')
  const cells = db
    .prepare(
      `SELECT r.row_order AS rowOrder, c.column_start AS col, c.content_type AS contentType, c.text_value AS textValue, c.crop_annotation_id AS cropId
       FROM figure_cells c JOIN figure_rows r ON r.id = c.row_id
       WHERE r.panel_id = ? AND c.content_type IN ('text', 'crop') ORDER BY r.row_order, c.column_start`
    )
    .all(row.id) as Array<{ rowOrder: number; col: number; contentType: 'text' | 'crop'; textValue: string | null; cropId: string | null }>
  const rowNumbers = new Map<number, number>()
  for (const r of db.prepare('SELECT row_order AS o FROM figure_rows WHERE panel_id = ? ORDER BY row_order').all(row.id) as Array<{ o: number }>) rowNumbers.set(r.o, rowNumbers.size + 1)
  const cropOf = db.prepare('SELECT id, image_id AS imageId, name, entry_name AS entryName, protein_name AS proteinName FROM annotations WHERE id = ?')
  type CropRow = { id: string; imageId: string; name: string; entryName: string; proteinName: string }
  const crops: Body[] = []
  const texts: Body[] = []
  for (const c of cells) {
    const at = { row: rowNumbers.get(c.rowOrder) ?? null, column: c.col + 1 }
    if (c.contentType === 'crop') {
      const crop = c.cropId ? (cropOf.get(c.cropId) as CropRow | undefined) : undefined
      if (crop) crops.push({ ...at, cropId: crop.id, name: userText(crop.name), entryName: userText(crop.entryName), proteinName: userText(displayedProteinName(crop)), imageId: crop.imageId })
      continue
    }
    if (c.textValue === null || c.textValue === '') continue
    const bound = tryParseBoundAnnotationJson(c.textValue)
    if (!bound) {
      texts.push({ ...at, text: userText(c.textValue) })
      continue
    }
    const crop = cropOf.get(bound.annotationId) as CropRow | undefined
    if (bound.sideRelativeToImage === 'left') texts.push({ ...at, showsProteinNameOf: bound.annotationId, text: crop ? userText(displayedProteinName(crop)) : null })
    else texts.push({ ...at, showsMwLabelsOf: bound.annotationId })
  }
  const lists = pagedLists({ cropsInPanelOrder: crops, cellText: texts }, key, offset)
  const folderId = row.parentId !== null && index.rows.has(row.parentId) ? row.parentId : null
  return {
    kind: 'figure',
    id: row.id,
    title: userText(row.name),
    template: row.type === 'figurePanelTemplate',
    folder: { id: folderId, path: userText(index.folderPath(folderId)) },
    createdAt: row.createdAt,
    lastEditedAt: row.lastEditedAt,
    tags: tagNames(db, 'SELECT t.name FROM figure_panel_tags x JOIN tags t ON t.id = x.tag_id WHERE x.panel_id = ? ORDER BY t.name COLLATE NOCASE', row.id),
    notes: userText(panel.notes),
    locked: panel.lockedAt !== null,
    lockedAt: panel.lockedAt,
    ...lists
  }
}

function getItem(lib: OpenLibrary, args: Args): Body {
  const kind = args['kind']
  if (kind !== 'image' && kind !== 'crop' && kind !== 'figure') throw badArgs('kind must be image, crop or figure.')
  const id = optionalString(args, 'id')
  if (id === null) throw badArgs('id is required.')
  const key = JSON.stringify([kind, id])
  const offset = decodeCursor('get_item', key, args['cursor'])
  const index = new LibraryIndex(lib.db)
  if (kind === 'crop') return cropItem(lib.db, index, id, key, offset)
  const row = index.liveOfType(id, kind === 'image' ? ['image'] : ['figurePanel', 'figurePanelTemplate'])
  if (!row) throw notFound(kind)
  return kind === 'image' ? imageItem(lib.db, index, row, key, offset) : figureItem(lib.db, index, row, key, offset)
}

export function runTool(name: string, lib: OpenLibrary, args: Args, env: ToolEnv): Body {
  if (name === 'library_info') return libraryInfo(lib, env)
  if (name === 'get_folder_tree') return folderTree(lib, args)
  if (name === 'get_item') return getItem(lib, args)
  if (name === 'get_chart_data') return chartData(lib, args)
  if (name === 'get_figure_layout') return figureLayoutTool(lib, args)
  if (name === 'estimate_kda') return estimateKdaTool(lib, args)
  if (name === 'get_figure_methods') return figureMethodsTool(lib, args)
  if (name === 'compare_quantification') return compareQuantTool(lib, args)
  const retrieved = runRetrievalTool(name, lib, args, env)
  if (retrieved) return retrieved
  throw new Refusal('unknown-tool', 'There is no such BlotStudio tool.')
}
