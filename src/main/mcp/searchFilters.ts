// Prompt 265 (spec Rev 323 SF-1; 10D AI-4, AI-11, AI-14) - `search_library` filters by FACTS, combined with AND and with the text query. Read-only SELECTs of named columns.
// Each result row (image, image set, crop, figure, template, figure text, folder) gets the facts of the item behind it; a filter on a fact the item cannot have (a folder has no
// instrument, an image is never "locked") leaves that row out. Without a text query the filters alone list the matching items (kind, id, name, folder path).
import type Database from 'better-sqlite3'
import { foldForSearch } from '../../shared/librarySearch'
import type { LibrarySearchKind, LibrarySearchRow } from '../../shared/librarySearchTypes'
import { badArgs, type Args } from './args'
import { LibraryIndex } from './libraryIndex'

export const FILTER_NAMES = ['kind', 'instrument', 'acquiredFrom', 'acquiredTo', 'bitDepth', 'antibody', 'usedInFigure', 'locked', 'hasQuantification', 'inFolder'] as const
export const FILTER_KINDS = ['image', 'imageSet', 'crop', 'figure', 'template', 'folder', 'figureText'] as const
const BASE_ARGS = ['query', 'kinds', 'cursor']
const BIT_OF: Record<string, number> = { uchar: 8, ushort: 16, float: 32 }

export interface SearchFilters {
  kind?: string
  instrument?: string
  acquiredFrom?: string
  acquiredTo?: string
  bitDepth?: number
  antibody?: string
  usedInFigure?: boolean
  locked?: boolean
  hasQuantification?: boolean
  inFolder?: string
}

export const hasFilters = (f: SearchFilters): boolean => Object.keys(f).length > 0

function day(v: unknown, name: string): string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(v) || Number.isNaN(Date.parse(v.slice(0, 10)))) throw badArgs(`${name} must be a date like 2026-11-03.`)
  return v.slice(0, 10)
}

function flag(v: unknown, name: string): boolean {
  if (typeof v !== 'boolean') throw badArgs(`${name} must be true or false.`)
  return v
}

function textArg(v: unknown, name: string): string {
  if (typeof v !== 'string' || v.trim() === '' || v.length > 200) throw badArgs(`${name} must be a short text.`)
  return v.trim()
}

// unknown argument -> an error naming the allowed ones
export function parseFilters(args: Args): SearchFilters {
  for (const key of Object.keys(args)) if (!BASE_ARGS.includes(key) && !(FILTER_NAMES as readonly string[]).includes(key)) throw badArgs(`Unknown argument "${key}". Allowed: ${[...BASE_ARGS, ...FILTER_NAMES].join(', ')}.`)
  const f: SearchFilters = {}
  const given = (k: string): boolean => args[k] !== undefined && args[k] !== null
  if (given('kind')) {
    const k = args['kind']
    if (typeof k !== 'string' || !(FILTER_KINDS as readonly string[]).includes(k)) throw badArgs(`kind must be one of: ${FILTER_KINDS.join(', ')}.`)
    f.kind = k
  }
  if (given('instrument')) f.instrument = textArg(args['instrument'], 'instrument')
  if (given('acquiredFrom')) f.acquiredFrom = day(args['acquiredFrom'], 'acquiredFrom')
  if (given('acquiredTo')) f.acquiredTo = day(args['acquiredTo'], 'acquiredTo')
  if (f.acquiredFrom && f.acquiredTo && f.acquiredFrom > f.acquiredTo) throw badArgs('acquiredFrom must not be after acquiredTo.')
  if (given('bitDepth')) {
    const b = args['bitDepth']
    if (b !== 8 && b !== 16 && b !== 32) throw badArgs('bitDepth must be 8, 16 or 32.')
    f.bitDepth = b
  }
  if (given('antibody')) f.antibody = textArg(args['antibody'], 'antibody')
  if (given('usedInFigure')) f.usedInFigure = flag(args['usedInFigure'], 'usedInFigure')
  if (given('locked')) f.locked = flag(args['locked'], 'locked')
  if (given('hasQuantification')) f.hasQuantification = flag(args['hasQuantification'], 'hasQuantification')
  if (given('inFolder')) f.inFolder = textArg(args['inFolder'], 'inFolder')
  return f
}

interface Facts {
  instruments: string[] // folded 'vendor model'
  days: string[] // YYYY-MM-DD
  bits: number[]
  antibodies: string[] // folded
  used: boolean | null
  locked: boolean | null
  quant: boolean | null
}

// the per-library fact tables, read once per call
class FactBase {
  private readonly imageOf = new Map<string, { vendor: string | null; model: string | null; at: string | null; format: string | null; setId: string | null }>()
  private readonly cropsOfImage = new Map<string, string[]>()
  private readonly cropRow = new Map<string, { imageId: string; locked: boolean; antibody: string }>()
  private readonly quantImages = new Set<string>()
  private readonly usedCrops = new Set<string>()
  private readonly figureCrops = new Map<string, string[]>()
  private readonly chartFigures = new Set<string>()
  private readonly lockedFigures = new Set<string>()

  constructor(db: Database.Database, private readonly index: LibraryIndex) {
    for (const r of db
      .prepare('SELECT i.id, i.pixel_format AS format, i.image_set_id AS setId, a.instrument_vendor AS vendor, a.instrument_model AS model, a.acquired_at AS at FROM images i LEFT JOIN acquisitions a ON a.id = i.acquisition_id')
      .all() as Array<{ id: string; format: string | null; setId: string | null; vendor: string | null; model: string | null; at: string | null }>)
      this.imageOf.set(r.id, r)
    for (const r of db
      .prepare('SELECT a.id, a.image_id AS imageId, a.is_locked AS locked, COALESCE(ca.antibody, \'\') AS antibody FROM annotations a LEFT JOIN crop_antibodies ca ON ca.annotation_id = a.id WHERE a.is_orphaned = 0')
      .all() as Array<{ id: string; imageId: string; locked: number; antibody: string }>) {
      this.cropRow.set(r.id, { imageId: r.imageId, locked: r.locked === 1, antibody: foldForSearch(r.antibody) })
      this.cropsOfImage.set(r.imageId, [...(this.cropsOfImage.get(r.imageId) ?? []), r.id])
    }
    for (const r of db.prepare('SELECT DISTINCT image_id AS id FROM quantification_regions').all() as Array<{ id: string }>) this.quantImages.add(r.id)
    // crops shown in a live figure (a crop of a linked group counts through any sibling, as `Go to figure`)
    const groupOf = new Map<string, string[]>()
    for (const r of db.prepare('SELECT id, linked_group_id AS g FROM annotations WHERE linked_group_id IS NOT NULL').all() as Array<{ id: string; g: string }>) groupOf.set(r.g, [...(groupOf.get(r.g) ?? []), r.id])
    const groupId = new Map<string, string>()
    for (const [g, ids] of groupOf) for (const id of ids) groupId.set(id, g)
    for (const r of db.prepare("SELECT r.panel_id AS panelId, c.crop_annotation_id AS cropId FROM figure_cells c JOIN figure_rows r ON r.id = c.row_id WHERE c.content_type = 'crop' AND c.crop_annotation_id IS NOT NULL").all() as Array<{ panelId: string; cropId: string }>) {
      this.figureCrops.set(r.panelId, [...(this.figureCrops.get(r.panelId) ?? []), r.cropId])
      if (index.liveOfType(r.panelId, ['figurePanel', 'figurePanelTemplate'])) {
        this.usedCrops.add(r.cropId)
        const g = groupId.get(r.cropId)
        if (g) for (const sibling of groupOf.get(g) ?? []) this.usedCrops.add(sibling)
      }
    }
    for (const r of db.prepare("SELECT DISTINCT panel_id AS id FROM panel_shapes WHERE shape_type = 'chart'").all() as Array<{ id: string }>) this.chartFigures.add(r.id)
    for (const r of db.prepare('SELECT id FROM figure_panels WHERE locked_at IS NOT NULL').all() as Array<{ id: string }>) this.lockedFigures.add(r.id)
  }

  private ofImages(ids: readonly string[], cropIds: readonly string[], used: boolean | null, locked: boolean | null, quantExtra = false): Facts {
    const f: Facts = { instruments: [], days: [], bits: [], antibodies: cropIds.map((c) => this.cropRow.get(c)?.antibody ?? ''), used, locked, quant: quantExtra || ids.some((i) => this.quantImages.has(i)) }
    for (const id of ids) {
      const im = this.imageOf.get(id)
      if (!im) continue
      if (im.vendor || im.model) f.instruments.push(foldForSearch(`${im.vendor ?? ''} ${im.model ?? ''}`))
      if (im.at) f.days.push(im.at.slice(0, 10))
      const b = im.format ? BIT_OF[im.format] : undefined
      if (b !== undefined) f.bits.push(b)
    }
    return f
  }

  factsOf(row: { kind: string; id: string }): Facts {
    if (row.kind === 'image') return this.ofImages([row.id], this.cropsOfImage.get(row.id) ?? [], (this.cropsOfImage.get(row.id) ?? []).some((c) => this.usedCrops.has(c)), null)
    if (row.kind === 'imageSet') {
      const members = [...this.imageOf].filter(([, v]) => v.setId === row.id).map(([id]) => id)
      const crops = members.flatMap((m) => this.cropsOfImage.get(m) ?? [])
      return this.ofImages(members, crops, crops.some((c) => this.usedCrops.has(c)), null)
    }
    if (row.kind === 'crop') {
      const c = this.cropRow.get(row.id)
      return c ? this.ofImages([c.imageId], [row.id], this.usedCrops.has(row.id), c.locked) : this.ofImages([], [], null, null)
    }
    if (row.kind === 'figure' || row.kind === 'template' || row.kind === 'figureText') {
      const crops = this.figureCrops.get(row.id) ?? []
      const images = [...new Set(crops.map((c) => this.cropRow.get(c)?.imageId).filter((v): v is string => v !== undefined))]
      return this.ofImages(images, crops, null, this.lockedFigures.has(row.id), this.chartFigures.has(row.id))
    }
    return { instruments: [], days: [], bits: [], antibodies: [], used: null, locked: null, quant: null }
  }

  // the folder an item sits in (an image of a set: the set's folder; a crop: its image's); a folder is "in" a folder when it lies below it
  inFolder(row: { kind: string; id: string }, folderId: string): boolean {
    let at: string | null
    if (row.kind === 'crop') {
      const c = this.cropRow.get(row.id)
      const item = c ? this.index.rows.get(c.imageId) : undefined
      at = item ? this.index.locationOf(item) : null
    } else {
      const item = this.index.rows.get(row.id)
      if (!item) return false
      at = row.kind === 'folder' ? item.parentId : this.index.locationOf(item)
    }
    const seen = new Set<string>()
    while (at !== null && !seen.has(at)) {
      if (at === folderId) return true
      seen.add(at)
      at = this.index.rows.get(at)?.parentId ?? null
    }
    return false
  }
}

export interface FilterBase {
  matches(row: { kind: string; id: string }): boolean
}

export function makeFilter(db: Database.Database, index: LibraryIndex, f: SearchFilters): FilterBase {
  if (f.inFolder !== undefined && !index.liveOfType(f.inFolder, ['folder'])) throw badArgs('inFolder must be the id of a folder in this library (from get_folder_tree).')
  const base = new FactBase(db, index)
  const instrument = f.instrument ? foldForSearch(f.instrument) : null
  const antibody = f.antibody ? foldForSearch(f.antibody) : null
  const memo = new Map<string, boolean>()
  return {
    matches(row) {
      const key = `${row.kind}:${row.id}`
      const known = memo.get(key)
      if (known !== undefined) return known
      const ok = ((): boolean => {
        if (f.kind !== undefined && row.kind !== f.kind) return false
        if (f.inFolder !== undefined && !base.inFolder(row, f.inFolder)) return false
        const needsFacts = instrument !== null || f.acquiredFrom !== undefined || f.acquiredTo !== undefined || f.bitDepth !== undefined || antibody !== null || f.usedInFigure !== undefined || f.locked !== undefined || f.hasQuantification !== undefined
        if (!needsFacts) return true
        const facts = base.factsOf(row)
        if (instrument !== null && !facts.instruments.some((i) => i.includes(instrument))) return false
        if (f.acquiredFrom !== undefined || f.acquiredTo !== undefined) {
          if (!facts.days.some((d) => (f.acquiredFrom === undefined || d >= f.acquiredFrom) && (f.acquiredTo === undefined || d <= f.acquiredTo))) return false
        }
        if (f.bitDepth !== undefined && !facts.bits.includes(f.bitDepth)) return false
        if (antibody !== null && !facts.antibodies.some((a) => a !== '' && a.includes(antibody))) return false
        if (f.usedInFigure !== undefined && facts.used !== f.usedInFigure) return false
        if (f.locked !== undefined && facts.locked !== f.locked) return false
        if (f.hasQuantification !== undefined && facts.quant !== f.hasQuantification) return false
        return true
      })()
      memo.set(key, ok)
      return ok
    }
  }
}

// the items the filters alone list (no text query): live items of the wanted result groups, in the app's group order
export function listByFilters(index: LibraryIndex, db: Database.Database, kinds: readonly LibrarySearchKind[]): LibrarySearchRow[] {
  const out: LibrarySearchRow[] = []
  const wanted = new Set(kinds)
  const mk = (kind: LibrarySearchRow['kind'], group: LibrarySearchKind, id: string, title: string, path: string): void => {
    out.push({ kind, group, id, title, path, matchedField: '', snippet: '', highlight: [0, 0] })
  }
  const rows = [...index.rows.values()].filter((r) => index.isLive(r.id)).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id))
  if (wanted.has('imagesAndSets')) for (const r of rows) if ((r.type === 'image' && r.imageSetId === null) || r.type === 'imageSet') mk(r.type === 'imageSet' ? 'imageSet' : 'image', 'imagesAndSets', r.id, r.name, index.folderPath(index.locationOf(r)))
  if (wanted.has('figures')) for (const r of rows) if (r.type === 'figurePanel' || r.type === 'figurePanelTemplate') mk(r.type === 'figurePanel' ? 'figure' : 'template', 'figures', r.id, r.name, index.folderPath(index.locationOf(r)))
  if (wanted.has('crops')) {
    for (const c of db.prepare('SELECT id, image_id AS imageId, name FROM annotations WHERE is_orphaned = 0 ORDER BY name COLLATE NOCASE, id').all() as Array<{ id: string; imageId: string; name: string }>) {
      const image = index.liveOfType(c.imageId, ['image'])
      if (image) mk('crop', 'crops', c.id, c.name, [image.name, index.folderPath(index.locationOf(image))].filter((p) => p !== '').join(' / '))
    }
  }
  if (wanted.has('folders')) for (const r of rows) if (r.type === 'folder') mk('folder', 'folders', r.id, r.name, index.folderPath(r.parentId))
  return out
}
