// Prompt 232 (spec 10D AI-16..AI-19) - the five PICTURE tools of the read-only server. Each needs a picture permission the user ticks in Settings > AI assistants
// (AI-16, all off by default, read fresh on every call by the gate before the library is opened):
//   view_image           images (display mode) / original (original mode); overlays need `overlays` too
//   view_crop            images          - the crop exactly as Copy as Image draws it, with its MW marks in crop pixels
//   view_folder          images          - a contact sheet, 4 x 4 numbered tiles per page
//   view_quantification  images + overlays - the image with its Signal / Background areas outlined and numbered, and the saved results table
//   get_profile          profiles        - the region's two profiles (at most 256 points each) as numbers, and a line plot of each
//   view_figure          figures         - Prompt 234 (AI-21): the picture of a figure the APP saved, with `current` or the older note (figureTools.ts)
// Every picture is drawn by render.ts (the app's own decode / display / blend / crop code, nothing written). Every picture has a caption; names are userText.
import type Database from 'better-sqlite3'
import type { AiAllow } from '../../shared/appSettingsTypes'
import type { AnnotationGeometry, AnnotationTool, Point } from '../../shared/annotationTypes'
import type { ImageRow } from '../../shared/imageTypes'
import { polygonCornersFor } from '../../shared/cropGeometry'
import { GROUP_UNIT_SQL, GROUP_VALUE_SQL } from '../db/mwGroupValueSql'
import type { MwUnit } from '../../shared/mwUnits'
import { computeProfilesWith } from '../quantification/profileCore'
import type { MeasureRegionOptions } from '../quantification/measureValues'
import { LibraryIndex, type FsRow } from './libraryIndex'
import { quantTableTool } from './retrievalTools'
import {
  BIT_DEPTH,
  conformPng,
  contactSheet,
  cropPngReadOnly,
  dataRange,
  drawImageDisplay,
  drawImageOriginal,
  drawSetDisplay,
  encodeDrawn,
  linePlot,
  MAX_EDGE,
  overlaySvg,
  OVERLAY_COLOURS,
  PLOT_H,
  PLOT_W,
  rasterSourceReadOnly,
  readImageRow,
  readNativeReadOnly,
  readRawWindowReadOnly,
  readSetMembers,
  SHEET_COLUMNS,
  SHEET_ROWS,
  TILE_H,
  TILE_W,
  type Drawn,
  type Encoded,
  type OverlayShape,
  type Region,
  type RenderImageRow
} from './render'
import { badArgs, notFound, optionalString, type Args, type Body, type ToolDefinition } from './args'
import { decodeCursor, describeTool, encodeCursor, PICTURE_CAP, userText, type ResultPicture } from './result'
import { MSG_PERMISSION_OFF, Refusal } from './messages'
import type { OpenLibrary } from './gate'
import { FIGURE_TOOL_DEFINITIONS, savedFigurePicture, viewFigure } from './figureTools'
import { cropKdaFacts, kdaEstimateBody, kdaScaleBody, panelKdaFacts } from './kdaTool'
import { findPeaks, PEAK_RULE } from './kdaEstimate'
import { findPanelCell, panelFractions, panelGeometry, panelLanes, panelRefOf, readFigureModel } from './figureLayoutTool'
import { MSG_FIGURE_NOT_SAVED } from './messages'

export type Permission = keyof AiAllow
export const PROFILE_MAX_POINTS = 256
export const FOLDER_PAGE = SHEET_COLUMNS * SHEET_ROWS

const NEEDS = (what: string): string => `Needs the permission "${what}" in BlotStudio Settings > AI assistants; when it is off the tool says so.`
const FORMAT = `Pictures are PNG (8-bit, grey or RGB), at most ${MAX_EDGE} px on the long edge, at most ${PICTURE_CAP} per answer; each comes with a caption (what it shows, its pixel size and scale to image pixels, the mode, the data's bit depth).`

export const PICTURE_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: 'view_image',
    description: describeTool(
      `BlotStudio (read only): a PICTURE of one image. mode "display" (default) shows it as the user sees it in BlotStudio: its display settings (Min, Max, Gamma, Invert), orientation and tint; an image that is a channel of an image set is shown as the set's combined picture. mode "original" shows the stored data without the user's settings: linear, stretched from the 0.1 to the 99.9 percentile; the caption gives the stretch and the % of saturated pixels. Optional region {x, y, w, h} in image pixels zooms in (never enlarged more than 2 x). Optional overlays ["crops", "mw", "quant"] outline the crops (cyan, C1..), MW marks (white ticks, M1..) and regions (Signal yellow Q<entry>, Background magenta BG); the caption maps every label. ${FORMAT} ${NEEDS('Images, as you see them')} (mode display), ${NEEDS('Original image data')} (mode original); overlays also need "Crops, MW marks and regions drawn on images".`
    ),
    inputSchema: {
      type: 'object',
      properties: {
        imageId: { type: 'string', description: 'id of an image from an earlier result' },
        mode: { type: 'string', enum: ['display', 'original'], description: 'display (default) or original' },
        region: {
          type: 'object',
          properties: { x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' } },
          required: ['x', 'y', 'w', 'h'],
          additionalProperties: false,
          description: 'optional part of the image, in image pixels'
        },
        overlays: { type: 'array', items: { type: 'string', enum: ['crops', 'mw', 'quant'] }, description: 'optional outlines to draw' }
      },
      required: ['imageId'],
      additionalProperties: false
    }
  },
  {
    name: 'view_crop',
    description: describeTool(
      `BlotStudio (read only): a PICTURE of one crop exactly as BlotStudio's Copy as Image draws it (the crop's own rectangle, deskewed, through the image's display settings). The caption names the entry / protein and gives each MW mark of the crop as a position in crop pixels with its value and unit (kDa, kb, bp or nt; the number of a kb mark is in bp); with two marks or more, kdaScale gives the estimated size down the crop in that unit (as estimate_kda). ${FORMAT} ${NEEDS('Images, as you see them')}`
    ),
    inputSchema: { type: 'object', properties: { cropId: { type: 'string', description: 'id of a crop from an earlier result' } }, required: ['cropId'], additionalProperties: false }
  },
  {
    name: 'view_folder',
    description: describeTool(
      `BlotStudio (read only): a contact sheet of one folder: ${SHEET_COLUMNS} x ${SHEET_ROWS} numbered tiles per page, each an image or image set (as the user sees it) or a crop of it, in the app's order (an image is followed by its crops). The caption maps each number to its kind, id and name; sub-folders and figures are listed, not drawn. Omit folderId for the library's top level. Pass nextCursor back as cursor for the next page. ${FORMAT} ${NEEDS('Images, as you see them')}`
    ),
    inputSchema: {
      type: 'object',
      properties: { folderId: { type: 'string', description: 'id of a folder from an earlier result; omit for the top level' }, cursor: { type: 'string', description: 'nextCursor of the previous page' } },
      additionalProperties: false
    }
  },
  {
    name: 'view_quantification',
    description: describeTool(
      `BlotStudio (read only): a PICTURE of one image as the user sees it with its regions outlined: every Signal area in yellow, numbered by its entry (1, 2, ...), the Background area in magenta (BG); with the saved Quantify results table exactly as get_quantification_table returns it (never measured here). ${FORMAT} ${NEEDS('Images, as you see them')} and "Crops, MW marks and regions drawn on images".`
    ),
    inputSchema: {
      type: 'object',
      properties: { imageId: { type: 'string', description: 'id of an image from an earlier result' }, cursor: { type: 'string', description: 'nextCursor of the previous page of the table' } },
      required: ['imageId'],
      additionalProperties: false
    }
  },
  {
    name: 'get_profile',
    description: describeTool(
      `BlotStudio (read only): the two intensity profiles of one region, measured from the image's pixels exactly as BlotStudio's profile plots are (the mean across the area's width at each position along its length, and the mean along its length at each position across its width; raw data units, Bands: Dark inverted as in Quantify). Each comes as numbers (at most ${PROFILE_MAX_POINTS} points: the mean of equal bins; the bin size is given) and as a ${PLOT_W} x ${PLOT_H} PNG line plot. The numbers are exact; the plots are only a picture of them. Give regionId, or figureId, panel (a panelRef such as "R2C3" or a crop id) and lane (a stored lane of that panel as get_figure_layout lists it: a Signal region of the source lying in the panel). peaks lists the peaks of the profile that runs down the lane (by prominence, no smoothing: a local maximum counts when it rises at least 5 % of the profile's range above the higher of the two lowest points between it and the nearest higher point on each side, or the profile's end, so a wiggle on a band's shoulder is not a peak): position (profile px; for a panel also cropPx down the panel and heightFraction), height, prominence, width at half height, and for a panel whose crop has two MW marks or more the estimated kDa (as estimate_kda); the rule used is stated in the result. ${NEEDS('Quantification profiles')}`
    ),
    inputSchema: {
      type: 'object',
      properties: {
        regionId: { type: 'string', description: 'id of a region (regionId) from get_quantification_table or view_quantification' },
        figureId: { type: 'string', description: 'id of a figure (with panel and lane, instead of regionId)' },
        panel: { type: 'string', description: 'a panelRef such as "R2C3" or a crop id, from get_figure_layout' },
        lane: { type: 'integer', description: 'the lane number as get_figure_layout lists it for the panel (its entry number)' }
      },
      additionalProperties: false
    }
  },
  ...FIGURE_TOOL_DEFINITIONS
]

export const PICTURE_TOOL_NAMES = PICTURE_TOOL_DEFINITIONS.map((t) => t.name)

// AI-16: the permissions a call needs (read from its arguments only; a bad argument is refused later by the tool itself)
export function permissionsFor(name: string, args: Args): Permission[] {
  if (name === 'view_image') {
    const out: Permission[] = [args['mode'] === 'original' ? 'original' : 'images']
    if (Array.isArray(args['overlays']) && args['overlays'].length > 0) out.push('overlays')
    return out
  }
  if (name === 'view_crop' || name === 'view_folder') return ['images']
  if (name === 'view_quantification') return ['images', 'overlays']
  if (name === 'get_profile') return ['profiles']
  // Prompt 234 (AI-21); Prompt 263 (FL-2): a panel zoom draws the panel from its source image, not the saved picture (images); Prompt 271 (B-1): its lanes and MW marks
  // also need overlays, but without it the bare panel is returned (the tool checks ctx.allow itself)
  if (name === 'view_figure') return args['panel'] !== undefined && args['panel'] !== null ? ['images'] : ['figures']
  return []
}

export function checkPermissions(required: readonly Permission[], allow: AiAllow): void {
  const missing = required.find((p) => allow[p] !== true)
  if (missing) throw new Refusal('not-allowed', MSG_PERMISSION_OFF[missing])
}

export function allowedList(allow: AiAllow): string[] {
  return ['text', ...(['images', 'original', 'overlays', 'profiles', 'figures'] as const).filter((p) => allow[p] === true)]
}

// ---------------------------------------------------------------- arguments
function requiredId(args: Args, key: string): string {
  const id = optionalString(args, key)
  if (id === null) throw badArgs(`${key} is required.`)
  return id
}

function regionArg(args: Args): Region | null {
  const r = args['region']
  if (r === undefined || r === null) return null
  const o = r as Record<string, unknown>
  const nums = ['x', 'y', 'w', 'h'].map((k) => o[k])
  if (typeof r !== 'object' || nums.some((v) => typeof v !== 'number' || !Number.isFinite(v)) || (o['w'] as number) <= 0 || (o['h'] as number) <= 0)
    throw badArgs('region must be {x, y, w, h} in image pixels, with w and h above 0.')
  return { x: o['x'] as number, y: o['y'] as number, w: o['w'] as number, h: o['h'] as number }
}

type OverlayKind = 'crops' | 'mw' | 'quant'
function overlaysArg(args: Args): Set<OverlayKind> {
  const v = args['overlays']
  if (v === undefined || v === null) return new Set()
  if (!Array.isArray(v) || v.some((k) => k !== 'crops' && k !== 'mw' && k !== 'quant')) throw badArgs('overlays must be a list of: crops, mw, quant.')
  return new Set(v as OverlayKind[])
}

// ---------------------------------------------------------------- overlays of one image
function overlaysOf(db: Database.Database, imageId: string, which: ReadonlySet<OverlayKind>, plainQuantNumbers = false): { shapes: OverlayShape[]; key: Body[] } {
  const shapes: OverlayShape[] = []
  const key: Body[] = []
  if (which.has('crops')) {
    const crops = db
      .prepare('SELECT id, tool, geometry_json AS geometry, name, entry_name AS entryName, protein_name AS proteinName FROM annotations WHERE image_id = ? AND is_orphaned = 0 ORDER BY created_at, id')
      .all(imageId) as Array<{ id: string; tool: AnnotationTool; geometry: string; name: string; entryName: string; proteinName: string }>
    crops.forEach((c, i) => {
      const label = `C${i + 1}`
      shapes.push({ label, kind: 'crop', polygon: polygonCornersFor(c.tool, JSON.parse(c.geometry) as AnnotationGeometry) })
      key.push({ label, kind: 'crop', colour: OVERLAY_COLOURS.crop, cropId: c.id, name: userText(c.name), entryName: userText(c.entryName), proteinName: userText(c.proteinName || c.entryName) })
    })
  }
  if (which.has('mw')) {
    const marks = db.prepare(`SELECT m.id, m.position_x AS x, m.position_y AS y, ${GROUP_VALUE_SQL} AS kda, ${GROUP_UNIT_SQL} AS unit FROM mw_marks m WHERE m.image_id = ? ORDER BY m.position_y, m.id`).all(imageId) as Array<{
      id: string
      x: number
      y: number
      kda: number | null
      unit: MwUnit
    }>
    marks.forEach((m, i) => {
      const label = `M${i + 1}`
      shapes.push({ label, kind: 'mw', point: { x: m.x, y: m.y } })
      key.push({ label, kind: 'mwMark', colour: `${OVERLAY_COLOURS.mw} with a dark edge`, markId: m.id, valueKda: m.kda, unit: m.unit, at: { x: m.x, y: m.y } })
    })
  }
  if (which.has('quant')) {
    const regions = db
      .prepare('SELECT id, role, tool, geometry_json AS geometry, entry_number AS entry FROM quantification_regions WHERE image_id = ? ORDER BY (entry_number IS NULL) ASC, entry_number ASC, created_at ASC')
      .all(imageId) as Array<{ id: string; role: string; tool: AnnotationTool; geometry: string; entry: number | null }>
    for (const r of regions) {
      const background = r.role === 'background'
      const label = background ? 'BG' : plainQuantNumbers ? String(r.entry) : `Q${r.entry}`
      shapes.push({ label, kind: background ? 'quantBackground' : 'quantSignal', polygon: polygonCornersFor(r.tool, JSON.parse(r.geometry) as AnnotationGeometry) })
      key.push({ label, kind: background ? 'quantBackground' : 'quantSignal', colour: background ? OVERLAY_COLOURS.quantBackground : OVERLAY_COLOURS.quantSignal, regionId: r.id, ...(background ? {} : { entry: r.entry }) })
    }
  }
  return { shapes, key }
}

// ---------------------------------------------------------------- captions
function scaleOf(view: Drawn['view'], enc: Encoded): Body {
  return { picturePixelsPerImagePixel: Number((enc.width / view.w).toFixed(4)), imagePixelsPerPicturePixel: Number((view.w / enc.width).toFixed(4)) }
}

function captionLine(n: number, total: number, tool: string, enc: Encoded, extra: string): string {
  return `Picture ${n} of ${total} (${tool}): ${enc.width} x ${enc.height} px, ${enc.channels === 1 ? 'grey' : 'RGB'} PNG. ${extra} Names, labels and numbers are in the JSON text above (captions[${n - 1}]).`
}

const OVERLAY_LINE = 'Outlines: crops cyan (C1..), MW marks white ticks (M1..), quantification Signal yellow, Background magenta (BG).'

// ---------------------------------------------------------------- the display picture of an image (shared by view_image and view_quantification)
async function displayPicture(lib: OpenLibrary, index: LibraryIndex, row: RenderImageRow, region: Region | null): Promise<{ drawn: Drawn; shows: Body }> {
  const set = row.image_set_id !== null ? index.liveOfType(row.image_set_id, ['imageSet']) : null
  if (set) {
    const done = await drawSetDisplay(lib.root, readSetMembers(lib.db, set.id), region)
    if (done) {
      return {
        drawn: done.drawn,
        shows: {
          shows: 'the image set as BlotStudio shows it (every channel with a slot, each through its own display settings and tint, blended)',
          imageSet: { id: set.id, name: userText(set.name) },
          imageSize: { width: done.info.lead.pixel_width, height: done.info.lead.pixel_height },
          channels: done.info.channels.map((c) => ({
            imageId: c.row.id,
            slot: c.row.channel_slot,
            tint: c.row.channel_tint_off === 1 || !c.row.channel_color ? 'Original (untinted)' : c.row.channel_color,
            dataBitDepth: BIT_DEPTH[c.format],
            display: c.params
          }))
        }
      }
    }
  }
  const { drawn, info } = await drawImageDisplay(lib.root, row, region)
  return {
    drawn,
    shows: {
      shows: 'the image as BlotStudio shows it (display settings, orientation, tint)',
      imageSize: { width: row.pixel_width, height: row.pixel_height },
      dataBitDepth: BIT_DEPTH[info.format],
      display: info.params,
      tint: info.tinted ? row.channel_color : null,
      ...(info.migrationPending ? { note: 'BlotStudio has not finished converting this image’s older display settings; the stored numbers are shown. Open the image in BlotStudio once.' } : {})
    }
  }
}

function liveImage(index: LibraryIndex, imageId: string): FsRow {
  const item = index.liveOfType(imageId, ['image'])
  if (!item) throw notFound('image')
  return item
}

// ---------------------------------------------------------------- view_image
async function viewImage(lib: OpenLibrary, args: Args): Promise<PictureOutput> {
  const imageId = requiredId(args, 'imageId')
  const mode = args['mode'] ?? 'display'
  if (mode !== 'display' && mode !== 'original') throw badArgs('mode must be display or original.')
  const region = regionArg(args)
  const which = overlaysArg(args)
  const index = new LibraryIndex(lib.db)
  const item = liveImage(index, imageId)
  const row = readImageRow(lib.db, imageId)
  if (!row) throw notFound('image')
  let drawn: Drawn
  let shows: Body
  if (mode === 'display') ({ drawn, shows } = await displayPicture(lib, index, row, region))
  else {
    const o = await drawImageOriginal(lib.root, row, region)
    drawn = o.drawn
    shows = {
      shows: 'the stored image data without the user’s display settings (linear, no tint, this channel alone)',
      imageSize: { width: row.pixel_width, height: row.pixel_height },
      dataBitDepth: BIT_DEPTH[o.info.format],
      stretch: { from: o.info.stretch.low, to: o.info.stretch.high, percentiles: [o.info.stretch.lowPercentile, o.info.stretch.highPercentile], note: 'data at or below "from" is black, at or above "to" is white' },
      saturatedPercent: o.info.saturation.percent,
      saturationValue: o.info.saturation.value
    }
  }
  const overlay = overlaysOf(lib.db, imageId, which)
  const enc = await encodeDrawn(drawn, overlay.shapes.length ? overlaySvg(overlay.shapes, drawn.view, drawn.view.outW, drawn.view.outH) : null)
  const caption: Body = {
    picture: 1,
    image: { id: item.id, name: userText(item.name) },
    mode,
    ...shows,
    region: { x: drawn.view.left, y: drawn.view.top, w: drawn.view.w, h: drawn.view.h },
    pictureSize: { width: enc.width, height: enc.height },
    scale: scaleOf(drawn.view, enc),
    ...(which.size ? { overlays: overlay.key } : {})
  }
  const extra = `view_image mode ${mode}; image pixels x ${drawn.view.left}..${drawn.view.left + drawn.view.w}, y ${drawn.view.top}..${drawn.view.top + drawn.view.h}.${which.size ? ` ${OVERLAY_LINE}` : ''}`
  return { body: { captions: [caption] }, pictures: [{ png: enc.png, caption: captionLine(1, 1, 'view_image', enc, extra) }] }
}

// ---------------------------------------------------------------- view_crop
function cropMwMarks(db: Database.Database, cropId: string, tool: AnnotationTool, geometry: AnnotationGeometry, picture: { width: number; height: number }): Body[] {
  const [tl, tr, , bl] = polygonCornersFor(tool, geometry)
  const eu = { x: tr.x - tl.x, y: tr.y - tl.y }
  const ev = { x: bl.x - tl.x, y: bl.y - tl.y }
  const lu = Math.hypot(eu.x, eu.y) || 1
  const lv = Math.hypot(ev.x, ev.y) || 1
  const marks = db
    .prepare(`SELECT m.id, m.position_x AS x, m.position_y AS y, ${GROUP_VALUE_SQL} AS kda, ${GROUP_UNIT_SQL} AS unit FROM mw_mark_crops mc JOIN mw_marks m ON m.id = mc.mw_mark_id WHERE mc.annotation_id = ?`)
    .all(cropId) as Array<{ id: string; x: number; y: number; kda: number | null; unit: MwUnit }>
  return marks
    .map((m) => {
      const rx = m.x - tl.x
      const ry = m.y - tl.y
      const u = (rx * eu.x + ry * eu.y) / lu // image pixels along the crop's width
      const v = (rx * ev.x + ry * ev.y) / lv // image pixels down the crop's height
      const x = (u / lu) * picture.width
      const y = (v / lv) * picture.height
      return { markId: m.id, valueKda: m.kda, unit: m.unit, cropPixel: { x: Number(x.toFixed(2)), y: Number(y.toFixed(2)) }, withinCropHeight: y >= 0 && y <= picture.height, side: x < 0 ? 'left of the crop' : x > picture.width ? 'right of the crop' : 'over the crop' }
    })
    .sort((a, b) => a.cropPixel.y - b.cropPixel.y)
}

async function viewCrop(lib: OpenLibrary, args: Args): Promise<PictureOutput> {
  const cropId = requiredId(args, 'cropId')
  const crop = lib.db
    .prepare('SELECT id, image_id AS imageId, tool, geometry_json AS geometry, name, entry_name AS entryName, protein_name AS proteinName FROM annotations WHERE id = ? AND is_orphaned = 0')
    .get(cropId) as { id: string; imageId: string; tool: AnnotationTool; geometry: string; name: string; entryName: string; proteinName: string } | undefined
  const index = new LibraryIndex(lib.db)
  const image = crop ? index.liveOfType(crop.imageId, ['image']) : null
  const row = crop ? readImageRow(lib.db, crop.imageId) : null
  if (!crop || !image || !row) throw notFound('crop')
  const source = await rasterSourceReadOnly(lib.root, row)
  const png = await cropPngReadOnly(lib.root, source, { tool: crop.tool, geometry_json: crop.geometry })
  const enc = await conformPng(png)
  const geometry = JSON.parse(crop.geometry) as AnnotationGeometry
  const [tl, tr, , bl] = polygonCornersFor(crop.tool, geometry)
  const cropW = Math.max(1, Math.round(Math.hypot(tr.x - tl.x, tr.y - tl.y)))
  const cropH = Math.max(1, Math.round(Math.hypot(bl.x - tl.x, bl.y - tl.y)))
  const { format } = row.pixel_format ? { format: row.pixel_format } : await readNativeReadOnly(lib.root, row)
  const caption: Body = {
    picture: 1,
    shows: 'the crop exactly as BlotStudio’s Copy as Image draws it (its own rectangle, deskewed, through the image’s display settings)',
    crop: { id: crop.id, name: userText(crop.name), entryName: userText(crop.entryName), proteinName: userText(crop.proteinName || crop.entryName) },
    image: { id: image.id, name: userText(image.name) },
    mode: 'display',
    cropSize: { width: cropW, height: cropH },
    pictureSize: { width: enc.width, height: enc.height },
    scale: { picturePixelsPerImagePixel: Number((enc.width / cropW).toFixed(4)), imagePixelsPerPicturePixel: Number((cropW / enc.width).toFixed(4)) },
    dataBitDepth: BIT_DEPTH[format],
    display: source.display,
    mwMarks: cropMwMarks(lib.db, crop.id, crop.tool, geometry, enc)
  }
  // Prompt 264 (KD-2): with two MW marks or more, the estimated kDa down the crop (crop px and picture px)
  const kdaScale = kdaScaleBody(cropKdaFacts(lib.db, crop.id, crop.tool, geometry), { top: 0, height: enc.height })
  if (kdaScale) caption['kdaScale'] = kdaScale
  return { body: { captions: [caption] }, pictures: [{ png: enc.png, caption: captionLine(1, 1, 'view_crop', enc, 'view_crop: the crop as Copy as Image draws it; MW marks are in captions[0].mwMarks (crop pixels, each with its value and unit).') }] }
}

// ---------------------------------------------------------------- view_folder
interface Tile {
  kind: 'image' | 'imageSet' | 'crop' | 'figure'
  id: string
  name: string
  imageId?: string
  figure?: { png: Buffer; current: boolean } // Prompt 234: a figure's saved picture (AI-21)
}

function cropsOf(db: Database.Database, imageId: string): Array<{ id: string; name: string; entryName: string; tool: AnnotationTool; geometry: string }> {
  return db
    .prepare('SELECT id, name, entry_name AS entryName, tool, geometry_json AS geometry FROM annotations WHERE image_id = ? AND is_orphaned = 0 ORDER BY created_at, id')
    .all(imageId) as Array<{ id: string; name: string; entryName: string; tool: AnnotationTool; geometry: string }>
}

async function drawTile(lib: OpenLibrary, tile: Tile): Promise<Encoded> {
  if (tile.figure) return conformPng(tile.figure.png, TILE_W, TILE_H)
  if (tile.kind === 'crop') {
    const crop = lib.db.prepare('SELECT image_id AS imageId, tool, geometry_json AS geometry FROM annotations WHERE id = ?').get(tile.id) as { imageId: string; tool: string; geometry: string }
    const row = readImageRow(lib.db, crop.imageId)!
    return conformPng(await cropPngReadOnly(lib.root, await rasterSourceReadOnly(lib.root, row), { tool: crop.tool, geometry_json: crop.geometry }), TILE_W, TILE_H)
  }
  if (tile.kind === 'imageSet') {
    const members = readSetMembers(lib.db, tile.id)
    const set = await drawSetDisplay(lib.root, members, null, TILE_W, TILE_H)
    if (set) return encodeDrawn(set.drawn)
    if (members.length === 0) throw new Error('empty set')
    return encodeDrawn((await drawImageDisplay(lib.root, members[0], null, TILE_W, TILE_H)).drawn)
  }
  return encodeDrawn((await drawImageDisplay(lib.root, readImageRow(lib.db, tile.id)!, null, TILE_W, TILE_H)).drawn)
}

async function viewFolder(lib: OpenLibrary, args: Args, ctx: PictureContext): Promise<PictureOutput> {
  const folderId = optionalString(args, 'folderId')
  const index = new LibraryIndex(lib.db)
  const start = folderId === null ? null : index.liveOfType(folderId, ['folder'])
  if (folderId !== null && !start) throw notFound('folder')
  const key = JSON.stringify([folderId])
  const offset = decodeCursor('view_folder', key, args['cursor'])
  const tiles: Tile[] = []
  const notDrawn: Body[] = []
  for (const child of index.childrenOf(start)) {
    if (child.type === 'image') {
      tiles.push({ kind: 'image', id: child.id, name: child.name })
      for (const c of cropsOf(lib.db, child.id)) tiles.push({ kind: 'crop', id: c.id, name: c.name || c.entryName, imageId: child.id })
    } else if (child.type === 'imageSet') {
      tiles.push({ kind: 'imageSet', id: child.id, name: child.name })
      const lead = readSetMembers(lib.db, child.id)[0]
      if (lead) for (const c of cropsOf(lib.db, lead.id)) tiles.push({ kind: 'crop', id: c.id, name: c.name || c.entryName, imageId: lead.id })
    } else if (child.type !== 'folder' && ctx.allow.figures) {
      // Prompt 234 (AI-21): with `Figures and charts` allowed, a figure with a saved picture is a tile (that picture); one without is listed with the no-picture note
      const saved = savedFigurePicture(lib, ctx.userData, child.id)
      if (saved) tiles.push({ kind: 'figure', id: child.id, name: child.name, figure: { png: saved.png, current: saved.current } })
      else notDrawn.push({ kind: 'figure', id: child.id, name: userText(child.name), note: MSG_FIGURE_NOT_SAVED })
    } else notDrawn.push({ kind: child.type === 'folder' ? 'folder' : 'figure', id: child.id, name: userText(child.name) })
  }
  const page = tiles.slice(offset, offset + FOLDER_PAGE)
  const drawn: Array<{ number: number; picture: Encoded | null }> = []
  const listed: Body[] = []
  for (let i = 0; i < page.length; i++) {
    const t = page[i]
    const picture: Encoded | null = await drawTile(lib, t).catch(() => null)
    drawn.push({ number: offset + i + 1, picture })
    listed.push({
      number: offset + i + 1,
      kind: t.kind,
      id: t.id,
      name: userText(t.name),
      ...(t.imageId ? { imageId: t.imageId } : {}),
      ...(t.figure ? { picture: t.figure.current ? 'current' : 'older' } : {}),
      ...(picture ? {} : { drawn: false, note: 'BlotStudio could not draw this item.' })
    })
  }
  const next = offset + FOLDER_PAGE < tiles.length ? encodeCursor('view_folder', key, offset + FOLDER_PAGE) : null
  const folder = start ? { id: start.id, name: userText(start.name), path: userText(index.folderPath(start.id)) } : { id: null, name: null, path: userText('') }
  if (page.length === 0) return { body: { folder, tiles: [], totalTiles: tiles.length, notDrawn, nextCursor: null, note: 'This folder holds no image or crop to draw.' }, pictures: [] }
  const sheet = await contactSheet(drawn)
  const caption: Body = {
    picture: 1,
    shows: `a contact sheet: ${SHEET_COLUMNS} x ${SHEET_ROWS} tiles per page, each an image / image set as the user sees it, a crop as Copy as Image draws it, or (when Figures and charts is allowed) a figure's saved picture (view_figure says whether it is current), numbered in the white box at its top left`,
    folder,
    mode: 'display',
    pictureSize: { width: sheet.width, height: sheet.height },
    tileSize: { width: TILE_W, height: TILE_H, note: 'each tile is scaled down to fit (never enlarged)' },
    tiles: listed
  }
  return {
    body: { captions: [caption], totalTiles: tiles.length, notDrawn, nextCursor: next },
    pictures: [{ png: sheet.png, caption: captionLine(1, 1, 'view_folder', sheet, `view_folder: tiles ${offset + 1}..${offset + page.length} of ${tiles.length}.`) }]
  }
}

// ---------------------------------------------------------------- view_quantification
async function viewQuantification(lib: OpenLibrary, args: Args): Promise<PictureOutput> {
  const imageId = requiredId(args, 'imageId')
  const index = new LibraryIndex(lib.db)
  const item = liveImage(index, imageId)
  const table = quantTableTool(lib, { imageId, ...(args['cursor'] !== undefined ? { cursor: args['cursor'] } : {}) })
  const row = readImageRow(lib.db, imageId)
  if (!row) throw notFound('image')
  const { drawn, shows } = await displayPicture(lib, index, row, null)
  const overlay = overlaysOf(lib.db, imageId, new Set(['quant']), true)
  const enc = await encodeDrawn(drawn, overlay.shapes.length ? overlaySvg(overlay.shapes, drawn.view, drawn.view.outW, drawn.view.outH) : null)
  const caption: Body = {
    picture: 1,
    image: { id: item.id, name: userText(item.name) },
    mode: 'display',
    ...shows,
    pictureSize: { width: enc.width, height: enc.height },
    scale: scaleOf(drawn.view, enc),
    areas: overlay.key,
    ...(overlay.shapes.length === 0 ? { note: 'This image has no regions.' } : {})
  }
  return {
    body: { captions: [caption], table },
    pictures: [{ png: enc.png, caption: captionLine(1, 1, 'view_quantification', enc, 'view_quantification: Signal areas yellow, numbered by entry; Background magenta (BG). The saved results table is in the JSON text above (table).') }]
  }
}

// ---------------------------------------------------------------- get_profile
export function binMeans(values: readonly number[], maxPoints = PROFILE_MAX_POINTS): { points: number[]; positions: number[]; binSize: number } {
  const binSize = Math.max(1, Math.ceil(values.length / maxPoints))
  const points: number[] = []
  const positions: number[] = []
  for (let start = 0; start < values.length; start += binSize) {
    const slice = values.slice(start, start + binSize)
    points.push(slice.reduce((s, v) => s + v, 0) / slice.length)
    positions.push(start + slice.length / 2)
  }
  return { points, positions, binSize }
}

export const MSG_NO_LANES = 'No lanes are stored for this panel; ask by image region instead.'

// Prompt 264 (LP-1): a figure panel's stored lane (a Signal region of the source whose centre lies in the panel), with what its peaks need
interface LaneContext {
  figure: Body
  panelRef: string
  lane: number
  cropId: string
  g: NonNullable<ReturnType<typeof panelGeometry>>
}

function laneOf(lib: OpenLibrary, args: Args): { regionId: string; lane: LaneContext | null } {
  const regionId = optionalString(args, 'regionId')
  const figureId = optionalString(args, 'figureId')
  const panelArg = optionalString(args, 'panel')
  const laneArg = args['lane']
  if (regionId !== null) {
    if (figureId !== null || panelArg !== null || (laneArg !== undefined && laneArg !== null)) throw badArgs('Give regionId, or figureId with panel and lane (not both).')
    return { regionId, lane: null }
  }
  if (figureId === null || panelArg === null) throw badArgs('Give regionId, or figureId with panel and lane.')
  const model = readFigureModel(lib, figureId)
  const cell = findPanelCell(model, panelArg)
  const g = cell ? panelGeometry(model, cell) : null
  if (!cell || !g || cell.crop_annotation_id === null) throw new Refusal('not-found', 'This figure has no blot panel there (see get_figure_layout for its panelRefs and crop ids).')
  const crop = lib.db.prepare('SELECT id, image_id AS imageId FROM annotations WHERE id = ?').get(cell.crop_annotation_id) as { id: string; imageId: string } | undefined
  if (!crop) throw new Refusal('not-found', 'This panel has no crop to show (its crop or its source image is missing or in the Recycle Bin).')
  const lanes = panelLanes(lib.db, crop.imageId, g)
  if (lanes.length === 0) throw new Refusal('no-lanes', MSG_NO_LANES)
  const numbers = lanes.map((l) => (l.number === null ? '?' : String(l.number))).join(', ')
  if (typeof laneArg !== 'number' || !Number.isInteger(laneArg)) throw badArgs(`lane must be the number of one of this panel's lanes: ${numbers}.`)
  const lane = lanes.find((l) => l.number === laneArg)
  if (!lane) throw new Refusal('not-found', `This panel has no lane ${laneArg}; its stored lanes are ${numbers}.`)
  return { regionId: lane.regionId, lane: { figure: { id: model.item.id, name: userText(model.item.name) }, panelRef: panelRefOf(model, cell), lane: laneArg, cropId: crop.id, g } }
}

const rnd = (v: number, d = 2): number => Number(v.toFixed(d))

// LP-1: the peaks of the profile that runs DOWN the lane (down the panel in a figure; down the image by regionId), with crop positions and kDa for a panel
function peaksBody(
  corners: Point[],
  binned: { along: ReturnType<typeof binMeans>; across: ReturnType<typeof binMeans> },
  lib: OpenLibrary,
  lane: LaneContext | null
): Body {
  const [tl, tr, , bl] = corners
  const eu = { x: tr.x - tl.x, y: tr.y - tl.y }
  const ev = { x: bl.x - tl.x, y: bl.y - tl.y }
  const lu = Math.hypot(eu.x, eu.y) || 1
  const lv = Math.hypot(ev.x, ev.y) || 1
  let down = { x: 0, y: 1 }
  if (lane) {
    const [ptl, , , pbl] = lane.g.corners
    const d = { x: pbl.x - ptl.x, y: pbl.y - ptl.y }
    const l = Math.hypot(d.x, d.y) || 1
    down = { x: d.x / l, y: d.y / l }
  }
  const alongIsDown = Math.abs((eu.x * down.x + eu.y * down.y) / lu) >= Math.abs((ev.x * down.x + ev.y * down.y) / lv)
  const which = alongIsDown ? 'alongLength' : 'acrossWidth'
  const b = alongIsDown ? binned.along : binned.across
  const dir = alongIsDown ? { x: eu.x / lu, y: eu.y / lu } : { x: ev.x / lv, y: ev.y / lv }
  const other = alongIsDown ? { x: ev.x / 2, y: ev.y / 2 } : { x: eu.x / 2, y: eu.y / 2 }
  const found = findPeaks(b.points, b.positions)
  const facts = lane ? panelKdaFacts(lib.db, lane.cropId, lane.g) : null
  const ladder = facts && facts.ladder.ok ? facts.ladder : null
  const peaks = found.peaks.map((p) => {
    const out: Body = { profilePositionPx: rnd(p.position), height: rnd(p.value, 4), prominence: rnd(p.prominence, 4), heightAboveBackground: rnd(p.aboveBackground, 4), widthAtHalfHeightProfilePx: rnd(p.widthAtHalfHeight) }
    if (p.widthReachesEnd) out['widthNote'] = 'the peak does not fall to half height before the end of the profile: the width is cut there'
    if (lane && facts) {
      const at = { x: tl.x + other.x + dir.x * p.position, y: tl.y + other.y + dir.y * p.position }
      const f = panelFractions(lane.g, at).down
      const cropPx = f * lane.g.thicknessPx
      out['cropPx'] = rnd(cropPx)
      out['heightFraction'] = rnd(f, 4)
      out['widthAtHalfHeightCropPx'] = rnd(p.widthAtHalfHeight * Math.abs(dir.x * down.x + dir.y * down.y))
      if (ladder) Object.assign(out, kdaEstimateBody(ladder, cropPx, facts.heightPx))
    }
    return out
  })
  return {
    profile: which,
    profileNote: `${which} is the profile that runs down the ${lane ? 'panel' : 'image'}; profilePositionPx is the position along it (source px from the region's start edge, as its points' positions)`,
    rule: PEAK_RULE,
    background: rnd(found.background, 4),
    range: rnd(found.range, 4),
    peaks,
    ...(lane ? { positions: 'cropPx: source px down the panel from its top edge (as estimate_kda heightsPx for this panel); heightFraction: 0 = top edge, 1 = bottom edge' } : {}),
    ...(lane && facts && !facts.ladder.ok ? { kdaNote: facts.ladder.reason } : {})
  }
}

async function getProfile(lib: OpenLibrary, args: Args): Promise<PictureOutput> {
  const { regionId, lane } = laneOf(lib, args)
  const region = lib.db.prepare('SELECT id, image_id AS imageId, role, tool, geometry_json AS geometry, entry_number AS entry FROM quantification_regions WHERE id = ?').get(regionId) as
    | { id: string; imageId: string; role: string; tool: AnnotationTool; geometry: string; entry: number | null }
    | undefined
  const index = new LibraryIndex(lib.db)
  const image = region ? index.liveOfType(region.imageId, ['image']) : null
  const row = region ? readImageRow(lib.db, region.imageId) : null
  if (!region || !image || !row) throw new Refusal('not-found', 'No region with that id in a live image of this library (it may be in the Recycle Bin).')
  // the same options as the app's measureOptsFor: collapse colour only outside a set; Bands: Dark inverts; a float image's Dark reference is its data maximum (in memory here)
  const opts: MeasureRegionOptions = { quantInverted: row.quant_inverted === 1, collapseRgb: row.image_set_id === null }
  if (opts.quantInverted && row.pixel_format === 'float') opts.invertWhite = dataRange((await readNativeReadOnly(lib.root, row)).native).max
  const geometry = JSON.parse(region.geometry) as AnnotationGeometry
  const profiles = await computeProfilesWith(readRawWindowReadOnly, lib.root, row as unknown as ImageRow, region.tool, geometry, opts, 1)
  const along = binMeans(profiles.alongLength)
  const across = binMeans(profiles.acrossWidth)
  const peaks = peaksBody(polygonCornersFor(region.tool, geometry), { along, across }, lib, lane)
  const units = opts.quantInverted ? 'raw data units, inverted (Bands: Dark: white minus value)' : 'raw data units'
  const plotAlong = await linePlot(along.points, along.positions, 'Profile along the area’s length', 'position along the length (image pixels)', 'mean intensity')
  const plotAcross = await linePlot(across.points, across.positions, 'Profile across the area’s width', 'position across the width (image pixels)', 'mean intensity')
  const describe = (b: ReturnType<typeof binMeans>, full: number): Body => ({ points: b.points, binSize: b.binSize, pointCount: b.points.length, sourceLength: full, binNote: b.binSize === 1 ? 'one point per image pixel' : `each point is the mean of ${b.binSize} consecutive positions (the last bin may be shorter)` })
  const body: Body = {
    region: { id: region.id, role: region.role, entry: region.entry, image: { id: image.id, name: userText(image.name) } },
    ...(lane ? { panel: { figure: lane.figure, panelRef: lane.panelRef, lane: lane.lane, cropId: lane.cropId } } : {}),
    units,
    colourCollapsed: opts.collapseRgb ? 'a colour image is measured as the unweighted mean of R, G and B' : 'a channel of an image set is measured as it is',
    alongLength: describe(along, profiles.alongLength.length),
    acrossWidth: describe(across, profiles.acrossWidth.length),
    peaks,
    captions: [
      { picture: 1, shows: 'line plot of alongLength (x: position along the length in image pixels, y: mean intensity)', pictureSize: { width: plotAlong.width, height: plotAlong.height } },
      { picture: 2, shows: 'line plot of acrossWidth (x: position across the width in image pixels, y: mean intensity)', pictureSize: { width: plotAcross.width, height: plotAcross.height } }
    ],
    note: 'The numbers are exact; the plots are only pictures of them.'
  }
  return {
    body,
    pictures: [
      { png: plotAlong.png, caption: captionLine(1, 2, 'get_profile', plotAlong, 'Line plot of alongLength.') },
      { png: plotAcross.png, caption: captionLine(2, 2, 'get_profile', plotAcross, 'Line plot of acrossWidth.') }
    ]
  }
}

export interface PictureOutput {
  body: Body
  pictures: ResultPicture[]
}

// Prompt 234: what a picture tool may need besides the library: the user-data folder (the app's saved figure pictures) and this call's permissions
export interface PictureContext {
  userData: string
  allow: AiAllow
}

export async function runPictureTool(name: string, lib: OpenLibrary, args: Args, ctx: PictureContext): Promise<PictureOutput> {
  if (name === 'view_image') return viewImage(lib, args)
  if (name === 'view_crop') return viewCrop(lib, args)
  if (name === 'view_folder') return viewFolder(lib, args, ctx)
  if (name === 'view_figure') return viewFigure(lib, args, ctx.userData, ctx.allow.overlays === true)
  if (name === 'view_quantification') return viewQuantification(lib, args)
  if (name === 'get_profile') return getProfile(lib, args)
  throw new Refusal('unknown-tool', 'There is no such BlotStudio tool.')
}
