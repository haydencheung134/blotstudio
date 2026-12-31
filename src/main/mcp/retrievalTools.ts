// Prompt 230 (spec 10D AI-4, AI-5, AI-11, AI-14) - the four retrieval tools of the read-only MCP server:
//  - search_library:           the app's own advanced search (7.1.10, librarySearchRepository.searchLibrary, called unchanged: same fields, AND, Greek-folded,
//                              case-insensitive, same ranking and Recycle Bin rules), paged;
//  - get_quantification_table: the Quantify results table from SAVED values only (the cached region columns); the server never measures. A stale region's numbers
//                              read `not computed - open the image in Quantify once`; with any stale region every derived value (scaled, control, normalised) does too;
//  - get_figure_text:          the FP-6 legend paragraph and methods sentence through the passport's shared builder, fed by the read-only stored facts;
//  - find_by_antibody:         crops whose antibody record (AB-1) holds the antibody text and / or product code (case-insensitive contains, Greek-folded).
// Text written by people comes back as { userText } (AI-5); no absolute path, no private acquisition column, no pixels (AI-4).
import type Database from 'better-sqlite3'
import { searchLibrary } from '../db/librarySearchRepository'
import { storedFigureText } from '../passport/collectStoredFacts'
import { foldForSearch } from '../../shared/librarySearch'
import { LIBRARY_SEARCH_GROUP_ORDER, type LibrarySearchKind } from '../../shared/librarySearchTypes'
import { computeNormalisation, minMaxScale, NORM_REASONS, type NormChannel } from '../../shared/quantNormalisation'
import { buildQuantColumns } from '../../shared/quantTable'
import type { QuantResultRow } from '../../shared/quantificationTypes'
import { badArgs, notFound, optionalString, type Args, type Body, type ToolDefinition, type ToolEnv } from './args'
import { figuresUsingCrops, LibraryIndex } from './libraryIndex'
import { regionKdaList } from './kdaTool'
import { FILTER_KINDS, hasFilters, listByFilters, makeFilter, parseFilters } from './searchFilters'
import { decodeCursor, describeTool, PAGE_SIZE, pageOf, userText } from './result'
import type { OpenLibrary } from './gate'

// AI-11 (user: saved values only)
export const NOT_COMPUTED = 'not computed - open the image in Quantify once'

const SEARCH_KINDS: readonly LibrarySearchKind[] = LIBRARY_SEARCH_GROUP_ORDER

export const RETRIEVAL_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: 'search_library',
    description: describeTool(
      `BlotStudio (read only): BlotStudio's own library search. Every word of the query must match (in any field); case and Greek letters are ignored (alpha finds α). Searches names, file names, tags, MW values, figure notes, crop entry / protein names, notes, antibody records and figure text. Optional kinds limits the groups: imagesAndSets, figures, crops, folders, figureText. Optional facts filters, all combined with AND and with the query (query may then be left out: the filters alone list the matching items): kind (one result kind), instrument (vendor or model contains), acquiredFrom / acquiredTo (acquisition dates, YYYY-MM-DD, inclusive), bitDepth (8, 16 or 32), antibody (antibody text contains, Greek letters ignored), usedInFigure, locked, hasQuantification (true / false), inFolder (a folder id, subfolders included). An item that cannot have a filtered fact (a folder has no instrument; an image is never locked) is left out. A crop or figure takes the instrument, date and bit depth of its source images. An unknown argument is refused, naming the allowed ones. Results come ranked, in the app's group order, each with kind, id, name, folder path (a crop's starts with its image name) and the field it matched in with a snippet; items in the Recycle Bin are never returned. Pages of ${PAGE_SIZE}: pass nextCursor back as cursor. Use get_item with a result's kind and id for details.`
    ),
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'the words to find (all must match)' },
        kinds: { type: 'array', items: { type: 'string', enum: [...SEARCH_KINDS] }, description: 'optional: only these result groups (default: all)' },
        kind: { type: 'string', enum: [...FILTER_KINDS], description: 'filter: one result kind' },
        instrument: { type: 'string', description: 'filter: instrument vendor or model contains' },
        acquiredFrom: { type: 'string', description: 'filter: acquired on or after this date (YYYY-MM-DD)' },
        acquiredTo: { type: 'string', description: 'filter: acquired on or before this date (YYYY-MM-DD)' },
        bitDepth: { type: 'integer', enum: [8, 16, 32], description: 'filter: bit depth of the source image' },
        antibody: { type: 'string', description: 'filter: antibody text contains (a crop, or an image or figure with such a crop)' },
        usedInFigure: { type: 'boolean', description: 'filter: a crop or image is (true) or is not (false) used in a figure' },
        locked: { type: 'boolean', description: 'filter: a crop or figure is (true) or is not (false) locked' },
        hasQuantification: { type: 'boolean', description: 'filter: has (true) or has no (false) quantification regions (a figure: a chart or a source image with regions)' },
        inFolder: { type: 'string', description: 'filter: id of a folder; items inside it and its subfolders' },
        cursor: { type: 'string', description: 'nextCursor of the previous page' }
      },
      required: [],
      additionalProperties: false
    }
  },
  {
    name: 'get_quantification_table',
    description: describeTool(
      `BlotStudio (read only): the Quantify results table of one image, as BlotStudio shows it (Entry, Type, Channel, Area, Raw Integrated Density, Background Subtracted Value, the scaled columns and, when the image set has a loading control, Control value and Normalised), from the values BlotStudio SAVED; numbers are full precision. This tool never measures: a value BlotStudio has not computed since a region changed reads "${NOT_COMPUTED}", and then stale is true. A null value is shown as a dash in BlotStudio; reasons gives its hover text. When a Signal region lies inside a crop with two MW marks or more, regionKda gives the estimated size (with its unit: kDa, kb, bp or nt; the number of a kb size is in bp) at the region's centre (as estimate_kda; arithmetic only). Pages of ${PAGE_SIZE} rows: pass nextCursor back as cursor.`
    ),
    inputSchema: {
      type: 'object',
      properties: {
        imageId: { type: 'string', description: 'id of an image (a channel of an image set) from an earlier result' },
        cursor: { type: 'string', description: 'nextCursor of the previous page' }
      },
      required: ['imageId'],
      additionalProperties: false
    }
  },
  {
    name: 'get_figure_text',
    description: describeTool(
      `BlotStudio (read only): the figure legend paragraph and the methods sentence of one figure, exactly as BlotStudio's Figure Passport writes them, from facts BlotStudio has stored (nothing is measured or written). A part that needs facts BlotStudio has not stored yet reads "not available without opening the figure in BlotStudio" and is listed in notAvailable.`
    ),
    inputSchema: {
      type: 'object',
      properties: { figureId: { type: 'string', description: 'id of a figure from an earlier result' } },
      required: ['figureId'],
      additionalProperties: false
    }
  },
  {
    name: 'find_by_antibody',
    description: describeTool(
      `BlotStudio (read only): every crop whose antibody record contains the given antibody text and / or product code (case-insensitive, Greek letters ignored; with both, both must match), with its whole record (antibody, product code, dilution, supplier), its image and the figures using it. Items in the Recycle Bin are never returned. Pages of ${PAGE_SIZE}: pass nextCursor back as cursor.`
    ),
    inputSchema: {
      type: 'object',
      properties: {
        antibody: { type: 'string', description: 'text the antibody name contains, e.g. GAPDH' },
        productCode: { type: 'string', description: 'text the product code contains' },
        cursor: { type: 'string', description: 'nextCursor of the previous page' }
      },
      additionalProperties: false
    }
  }
]

// ---------------- search_library ----------------
function kindsArg(args: Args): LibrarySearchKind[] {
  const v = args['kinds']
  if (v === undefined || v === null) return [...SEARCH_KINDS]
  if (!Array.isArray(v) || v.length === 0 || v.some((k) => typeof k !== 'string' || !SEARCH_KINDS.includes(k as LibrarySearchKind)))
    throw badArgs(`kinds must be a list of: ${SEARCH_KINDS.join(', ')}.`)
  return SEARCH_KINDS.filter((k) => v.includes(k))
}

function searchTool(lib: OpenLibrary, args: Args): Body {
  const filters = parseFilters(args) // an unknown argument is refused here, naming the allowed ones
  const query = optionalString(args, 'query')
  const filtered = hasFilters(filters)
  if ((query === null || query.trim() === '') && !filtered) throw badArgs('query is required (or give at least one filter).')
  const kinds = kindsArg(args)
  const text = query !== null && query.trim() !== ''
  const key = JSON.stringify([query, kinds, filters])
  const offset = decodeCursor('search_library', key, args['cursor'])
  const index = new LibraryIndex(lib.db)
  const found = text ? searchLibrary(lib.db, { q: query as string, kinds, limit: Number.MAX_SAFE_INTEGER }) : { rows: listByFilters(index, lib.db, kinds), totals: null }
  let rows = found.rows
  if (filtered) {
    const matches = makeFilter(lib.db, index, filters)
    rows = rows.filter((r) => matches.matches(r))
  }
  const results = rows.map((r) => ({
    kind: r.kind,
    id: r.id,
    name: userText(r.title),
    folderPath: userText(r.path),
    matchedIn: text ? { field: r.matchedField, snippet: userText(r.snippet) } : null,
    ...(r.isTemplate !== undefined ? { template: r.isTemplate } : {})
  }))
  const page = pageOf(results, 'search_library', key, offset)
  const totals: Record<string, number> = {}
  for (const k of kinds) totals[k] = filtered || found.totals === null ? rows.filter((r) => r.group === k).length : found.totals[k]
  return { query: userText(query), ...(filtered ? { filters } : {}), kinds, results: page.items, total: page.total, totalsByKind: totals, nextCursor: page.nextCursor }
}

// ---------------- get_quantification_table ----------------
interface CachedRegion {
  id: string
  role: 'signal' | 'background'
  entryNumber: number | null
  raw: number | null
  pixelCount: number | null
  mean: number | null
  stale: number
  groupName?: string | null
}

// Prompt 305: a library older than v35 (read as it is, never upgraded here) has no group_name column
function hasGroupColumn(db: Database.Database): boolean {
  return (db.prepare('PRAGMA table_info(quantification_regions)').all() as Array<{ name: string }>).some((c) => c.name === 'group_name')
}

function cachedRegions(db: Database.Database, imageId: string): CachedRegion[] {
  // the app's order (Signal rows by entry, the Background last); the cached result columns only (8.9.9)
  return db
    .prepare(
      `SELECT id, role, entry_number AS entryNumber, raw_integrated_density AS raw, pixel_count AS pixelCount, mean_per_pixel AS mean, results_stale AS stale${hasGroupColumn(db) ? ', group_name AS groupName' : ''}
       FROM quantification_regions WHERE image_id = ? ORDER BY (entry_number IS NULL) ASC, entry_number ASC, created_at ASC`
    )
    .all(imageId) as CachedRegion[]
}

// The rows getQuantResults assembles, from the saved values: the same subtraction (8.9.1: raw - background mean x own pixel count) and labels. A stale region
// keeps null values here and is listed in `stale`.
function rowsFromCache(regions: readonly CachedRegion[], channelLabel: string | null): { rows: QuantResultRow[]; stale: Set<string> } {
  const stale = new Set(regions.filter((r) => r.stale === 1).map((r) => r.id))
  const value = (r: CachedRegion, v: number | null): number | null => (stale.has(r.id) ? null : v)
  const background = regions.find((r) => r.role === 'background') ?? null
  const bgMean = background && !stale.has(background.id) ? background.mean : null
  const rows = regions.map((r): QuantResultRow => {
    const raw = value(r, r.raw)
    const pixels = value(r, r.pixelCount)
    const mean = value(r, r.mean)
    if (r.role === 'background') {
      return { regionId: r.id, entryLabel: channelLabel ? `BG (${channelLabel})` : 'BG', role: 'background', channelLabel, pixelCount: pixels, rawIntegratedDensity: raw, meanPerPixel: mean, backgroundSubtractedValue: raw !== null && mean !== null && pixels !== null ? raw - mean * pixels : null }
    }
    return { regionId: r.id, entryLabel: String(r.entryNumber), role: 'signal', channelLabel, pixelCount: pixels, rawIntegratedDensity: raw, meanPerPixel: mean, backgroundSubtractedValue: raw !== null && background !== null && bgMean !== null && pixels !== null ? raw - bgMean * pixels : null, groupName: r.groupName ?? null }
  })
  return { rows, stale }
}

function normChannelOf(imageId: string, rows: readonly QuantResultRow[]): NormChannel {
  return {
    channelId: imageId,
    hasBackground: rows.some((r) => r.role === 'background'),
    signals: rows.filter((r) => r.role === 'signal').map((r) => ({ regionId: r.regionId, entryNumber: Number(r.entryLabel), pixelCount: r.pixelCount, backgroundSubtracted: r.backgroundSubtractedValue }))
  }
}

export interface QuantRowsOf {
  image: { id: string; setId: string | null; slot: string | null }
  rows: QuantResultRow[]
  own: { rows: QuantResultRow[]; stale: Set<string> }
  anyStale: boolean
  control: { id: string; slot: string | null } | null
}

// the rows of one image's Quantify table from the saved values (normalisation against the set's loading control, then the 0-1 columns); shared by get_quantification_table and compare_quantification
export function quantRowsOf(lib: OpenLibrary, imageId: string): QuantRowsOf {
  const image = lib.db.prepare('SELECT id, image_set_id AS setId, channel_slot AS slot FROM images WHERE id = ?').get(imageId) as { id: string; setId: string | null; slot: string | null }
  const channelLabel = image.setId !== null ? image.slot : null
  const own = rowsFromCache(cachedRegions(lib.db, image.id), channelLabel)
  let rows = own.rows
  let anyStale = own.stale.size > 0
  let controlUsed: { id: string; slot: string | null } | null = null
  // 8.9.12: the set's loading control (an active member with the flag), as getQuantResults reads it
  if (image.setId !== null && rows.length > 0) {
    const control = lib.db
      .prepare(`SELECT i.id, i.channel_slot AS slot FROM images i JOIN filesystem_items f ON f.id = i.id WHERE i.image_set_id = ? AND i.quant_is_control = 1 AND f.is_archived = 0`)
      .get(image.setId) as { id: string; slot: string | null } | undefined
    if (control) {
      controlUsed = control
      const controlRows = control.id === image.id ? own : rowsFromCache(cachedRegions(lib.db, control.id), control.slot)
      if (controlRows.stale.size > 0) anyStale = true
      const channels = control.id === image.id ? [normChannelOf(image.id, rows)] : [normChannelOf(image.id, rows), normChannelOf(control.id, controlRows.rows)]
      const cells = computeNormalisation(channels, control.id).get(image.id)
      rows = rows.map((row) => ({
        ...row,
        channelLabel: control.id === image.id && row.channelLabel ? `${row.channelLabel} (LC)` : row.channelLabel,
        normalisation: row.role === 'background' ? { controlValue: null, normalised: null, reason: NORM_REASONS.background } : (cells?.get(row.regionId) ?? { controlValue: null, normalised: null, reason: null })
      }))
    }
  }
  // 8.9.14: the 0-1 columns over this channel's Signal rows
  const signals = rows.filter((r) => r.role === 'signal')
  const bs = minMaxScale(signals.map((r) => r.backgroundSubtractedValue))
  const norm = minMaxScale(signals.map((r) => r.normalisation?.normalised ?? null))
  const at = new Map(signals.map((r, i) => [r.regionId, i]))
  rows = rows.map((row) => {
    const i = at.get(row.regionId)
    if (i === undefined) return { ...row, scaled: { backgroundSubtracted: null, backgroundSubtractedReason: null, normalised: null, normalisedReason: null } }
    return {
      ...row,
      scaled: {
        backgroundSubtracted: bs.scaled[i],
        backgroundSubtractedReason: bs.scaled[i] === null ? (row.backgroundSubtractedValue === null ? null : bs.reason) : null,
        normalised: norm.scaled[i],
        normalisedReason: norm.scaled[i] === null ? (row.normalisation?.normalised == null ? (row.normalisation?.reason ?? null) : norm.reason) : null
      }
    }
  })

  return { image, rows, own, anyStale, control: controlUsed }
}

export function quantTableTool(lib: OpenLibrary, args: Args): Body {
  const imageId = optionalString(args, 'imageId')
  if (imageId === null) throw badArgs('imageId is required.')
  const key = JSON.stringify([imageId])
  const offset = decodeCursor('get_quantification_table', key, args['cursor'])
  const index = new LibraryIndex(lib.db)
  const item = index.liveOfType(imageId, ['image'])
  if (!item) throw notFound('image')
  const { image, rows, own, anyStale } = quantRowsOf(lib, imageId)
  const columns = buildQuantColumns(rows)
  const background = rows.find((r) => r.role === 'background')
  const backgroundStale = background !== undefined && own.stale.has(background.regionId)
  const DERIVED = new Set(['scaledBackgroundSubtracted', 'controlValue', 'normalised', 'scaledNormalised'])
  const numberOf = (row: QuantResultRow, key: string): number | null => {
    if (key === 'area') return row.pixelCount
    if (key === 'rawIntegratedDensity') return row.rawIntegratedDensity
    if (key === 'backgroundSubtractedValue') return row.backgroundSubtractedValue
    if (key === 'scaledBackgroundSubtracted') return row.scaled?.backgroundSubtracted ?? null
    if (key === 'controlValue') return row.normalisation?.controlValue ?? null
    if (key === 'normalised') return row.normalisation?.normalised ?? null
    if (key === 'scaledNormalised') return row.scaled?.normalised ?? null
    return null
  }
  const out = rows.map((row) => {
    const rowStale = own.stale.has(row.regionId)
    const cells: Body = {}
    const reasons: Record<string, string> = {}
    for (const c of columns) {
      if (c.key === 'entry' || c.key === 'type' || c.key === 'channel') {
        cells[c.header] = c.copyValue(row)
        continue
      }
      const notComputed = (DERIVED.has(c.key) && anyStale) || rowStale || (c.key === 'backgroundSubtractedValue' && row.role === 'signal' && backgroundStale)
      if (notComputed) {
        cells[c.header] = NOT_COMPUTED
        continue
      }
      const v = numberOf(row, c.key)
      cells[c.header] = v
      const reason = v === null && c.title ? c.title(row) : undefined
      if (reason) reasons[c.header] = reason
    }
    return Object.keys(reasons).length > 0 ? { ...cells, reasons } : cells
  })
  const page = pageOf(out, 'get_quantification_table', key, offset)
  // Prompt 264 (KD-2): the estimated kDa at each Signal region's centre, when a crop of this image holds it and has two MW marks or more (arithmetic only)
  const regionKda = offset === 0 ? regionKdaList(lib.db, image.id) : []
  return {
    image: { id: image.id, name: userText(item.name) },
    stale: anyStale,
    ...(anyStale ? { note: `Some values are ${NOT_COMPUTED}.` } : {}),
    columns: columns.map((c) => c.header),
    rows: page.items,
    total: page.total,
    nextCursor: page.nextCursor,
    ...(regionKda.length > 0
      ? { regionKda, regionKdaNote: 'The estimated size (in unit: kDa, bp or nt; in bp when unit is kb) at the centre of each Signal region that lies inside a crop with two MW marks or more (heights in that crop’s pixels); estimate_kda explains the method.' }
      : {})
  }
}

// ---------------- get_figure_text ----------------
function figureTextTool(lib: OpenLibrary, args: Args, env: ToolEnv): Body {
  const figureId = optionalString(args, 'figureId')
  if (figureId === null) throw badArgs('figureId is required.')
  const index = new LibraryIndex(lib.db)
  const row = index.liveOfType(figureId, ['figurePanel', 'figurePanelTemplate'])
  if (!row) throw notFound('figure')
  const text = storedFigureText(lib.db, lib.root, figureId, env.appVersion)
  if (!text) throw notFound('figure')
  return { figure: { id: row.id, title: userText(row.name) }, legendText: text.legendText, methodsText: text.methodsText, complete: text.notAvailable.length === 0, notAvailable: text.notAvailable }
}

// ---------------- find_by_antibody ----------------
function findByAntibodyTool(lib: OpenLibrary, args: Args): Body {
  const antibody = optionalString(args, 'antibody')
  const productCode = optionalString(args, 'productCode')
  if ((antibody === null || antibody.trim() === '') && (productCode === null || productCode.trim() === '')) throw badArgs('Give antibody text, a product code, or both.')
  const wantAb = antibody && antibody.trim() ? foldForSearch(antibody.trim()) : null
  const wantCode = productCode && productCode.trim() ? foldForSearch(productCode.trim()) : null
  const key = JSON.stringify([wantAb, wantCode])
  const offset = decodeCursor('find_by_antibody', key, args['cursor'])
  const index = new LibraryIndex(lib.db)
  const rows = lib.db
    .prepare(
      `SELECT a.id, a.image_id AS imageId, a.name, a.entry_name AS entryName, a.protein_name AS proteinName, ca.antibody, ca.product_code AS productCode, ca.dilution, ca.supplier
       FROM crop_antibodies ca JOIN annotations a ON a.id = ca.annotation_id WHERE a.is_orphaned = 0`
    )
    .all() as Array<{ id: string; imageId: string; name: string; entryName: string; proteinName: string; antibody: string; productCode: string; dilution: string; supplier: string }>
  const matches = rows
    .filter((r) => (wantAb === null || foldForSearch(r.antibody).includes(wantAb)) && (wantCode === null || foldForSearch(r.productCode).includes(wantCode)))
    .map((r) => ({ r, image: index.liveOfType(r.imageId, ['image']) }))
    .filter((m) => m.image !== null)
    .sort((a, b) => a.r.antibody.localeCompare(b.r.antibody, undefined, { sensitivity: 'base' }) || a.image!.name.localeCompare(b.image!.name, undefined, { sensitivity: 'base' }) || a.r.name.localeCompare(b.r.name) || a.r.id.localeCompare(b.r.id))
  const page = pageOf(matches, 'find_by_antibody', key, offset)
  const crops = page.items.map(({ r, image }) => ({
    cropId: r.id,
    name: userText(r.name),
    entryName: userText(r.entryName),
    proteinName: userText(r.proteinName || r.entryName),
    antibody: { antibody: userText(r.antibody), productCode: userText(r.productCode), dilution: userText(r.dilution), supplier: userText(r.supplier) },
    image: { id: image!.id, name: userText(image!.name), folderPath: userText(index.folderPath(index.locationOf(image!))) },
    figuresUsingIt: figuresUsingCrops(lib.db, index, [r.id])
  }))
  return { antibody: userText(antibody), productCode: userText(productCode), crops, total: page.total, nextCursor: page.nextCursor }
}

// null = not one of these tools
export function runRetrievalTool(name: string, lib: OpenLibrary, args: Args, env: ToolEnv): Body | null {
  if (name === 'search_library') return searchTool(lib, args)
  if (name === 'get_quantification_table') return quantTableTool(lib, args)
  if (name === 'get_figure_text') return figureTextTool(lib, args, env)
  if (name === 'find_by_antibody') return findByAntibodyTool(lib, args)
  return null
}
