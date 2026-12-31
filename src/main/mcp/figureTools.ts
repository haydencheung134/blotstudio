// Prompt 234 (spec 10D AI-18, AI-21) - `view_figure`: the picture of a figure the APP saved (figures and charts are drawn only in the app window, so the server never
// draws one). The picture is read from <userData>/ai-figure-pictures/<library key>/<figure id>.png; whether it is current is decided by recomputing the shared
// fingerprint of the figure's stored rows (read-only SELECTs) and comparing it with the one saved beside the picture. An older picture is still returned, with a note.
// Needs the `figures` permission (Settings > AI assistants > Figures and charts). Charts are seen through the figures that hold them; their numbers: get_chart_data.
// Prompt 263 (FL-2, FL-3): `panel` - one blot panel of the figure at full resolution, drawn from its source by view_crop's read-only code (as the figure shows it:
// its frame, orientation and display, the lock's in a locked figure), with the stored lanes numbered above it and kDa ticks at its left; `region` - part of the
// figure from the large saved picture (up to 4096 px, AI-21 rules).
import sharp from 'sharp'
import { currentFigureFingerprint } from '../aiFigurePictures/fingerprintRows'
import { readSavedLargePicture, readSavedPicture } from '../aiFigurePictures/pictureFiles'
import { frameToRectangleGeometry } from '../../shared/figureCellFrame'
import { formatMwValue, type MwUnit } from '../../shared/mwUnits'
import { LibraryIndex } from './libraryIndex'
import { conformPng, cropPngReadOnly, encodePicture, MAX_EDGE, MAX_UPSCALE, rasterSourceReadOnly, readImageRow } from './render'
import { displayBody, findPanelCell, panelDisplay, panelGeometry, panelLanes, panelMarks, panelRefOf, readFigureModel } from './figureLayoutTool'
import { kdaScaleBody, panelKdaFacts } from './kdaTool'
import { badArgs, notFound, optionalString, type Args, type Body, type ToolDefinition } from './args'
import { describeTool, userText } from './result'
import { MSG_FIGURE_NOT_SAVED, MSG_FIGURE_OLDER, Refusal } from './messages'
import type { OpenLibrary } from './gate'
import type { PictureOutput } from './pictureTools'

const PANEL_MARGIN = { left: 96, top: 30, right: 12, bottom: 12 } // picture px around the panel: kDa ticks at the left, lane numbers above
const BARE_MARGIN = { left: 12, top: 12, right: 12, bottom: 12 } // Prompt 271 (B-1): the bare panel (no lane numbers, no kDa ticks)
export const MSG_PANEL_BARE = 'Lane numbers and kDa ticks need the "Crops, size marks and regions" permission.'

export const FIGURE_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: 'view_figure',
    description: describeTool(
      `BlotStudio (read only): a PICTURE of one figure (incl. its charts, text, labels and locked crops) exactly as BlotStudio's PNG export draws it, at most ${MAX_EDGE} px on the long edge. BlotStudio saves this picture itself after the figure changes, so it can be older than the figure: the caption says "current", or that it is older (it is still returned). A figure never saved has no picture yet. Charts are seen here; their exact numbers come from get_chart_data. Needs the permission "Figures and charts" in BlotStudio Settings > AI assistants; when it is off the tool says so. Optional region {x, y, w, h} (fractions 0-1 of the saved picture's width and height, from its top-left corner) returns that part of the figure from a larger saved picture (up to 4096 px long edge) at up to ${MAX_EDGE} px, never enlarged more than 2 x; same permission and same current / older rule. Optional panel (a panelRef such as "R2C3" or a crop id from get_figure_layout) instead returns that one blot panel at full resolution: the panel drawn from its source image by the same code as view_crop, as the figure shows it (its frame, orientation and display, the lock's when the figure is locked), at up to ${MAX_EDGE} px long edge (never enlarged more than 2 x), with the stored quantification lanes numbered above it and the MW marks drawn as ticks with their values (kDa, or bp / kb / nt) at its left; the caption explains every number (picture px); with two marks or more, kdaScale gives the estimated size down the panel in the marks' unit (as estimate_kda). panel needs "Images, as you see them" instead of "Figures and charts"; the lane numbers, kDa ticks and kdaScale also need "Crops, size marks and regions drawn on images" (without it the bare panel is returned and the caption says so). Give at most one of region and panel.`
    ),
    inputSchema: {
      type: 'object',
      properties: {
        figureId: { type: 'string', description: 'id of a figure from an earlier result' },
        region: {
          type: 'object',
          properties: { x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' } },
          required: ['x', 'y', 'w', 'h'],
          additionalProperties: false,
          description: 'optional part of the figure: fractions 0-1 of the picture width (x, w) and height (y, h) from its top-left corner'
        },
        panel: { type: 'string', description: 'optional blot panel: a panelRef such as "R2C3" (row 2, column 3) or a crop id, from get_figure_layout' }
      },
      required: ['figureId'],
      additionalProperties: false
    }
  }
]

export interface SavedFigureTile {
  png: Buffer
  current: boolean
  savedAt: string
}

// the saved picture of a live figure and whether it is current (null = none saved)
export function savedFigurePicture(lib: OpenLibrary, userData: string, figureId: string): SavedFigureTile | null {
  const saved = readSavedPicture(userData, lib.root, figureId)
  if (!saved) return null
  return { png: saved.png, current: saved.meta.fingerprint === currentFigureFingerprint(lib.db, figureId), savedAt: saved.meta.savedAt }
}

export async function viewFigure(lib: OpenLibrary, args: Args, userData: string, allowOverlays = true): Promise<PictureOutput> {
  const figureId = optionalString(args, 'figureId')
  if (figureId === null) throw badArgs('figureId is required.')
  const hasPanel = args['panel'] !== undefined && args['panel'] !== null
  const hasRegion = args['region'] !== undefined && args['region'] !== null
  if (hasPanel && hasRegion) throw badArgs('Give at most one of region and panel.')
  if (hasPanel) return viewPanel(lib, figureId, args, allowOverlays)
  if (hasRegion) return viewRegion(lib, figureId, fractionRegion(args), userData)
  const index = new LibraryIndex(lib.db)
  const row = index.liveOfType(figureId, ['figurePanel', 'figurePanelTemplate'])
  if (!row) throw notFound('figure')
  const figure = { id: row.id, name: userText(row.name) }
  const saved = savedFigurePicture(lib, userData, figureId)
  if (!saved) return { body: { figure, picture: null, note: MSG_FIGURE_NOT_SAVED }, pictures: [] }
  const enc = await conformPng(saved.png)
  const status = saved.current ? 'current.' : MSG_FIGURE_OLDER
  const caption: Body = {
    picture: 1,
    shows: 'the figure as BlotStudio’s PNG export draws it (on white), saved by BlotStudio after the figure last changed',
    figure,
    savedAt: saved.savedAt,
    pictureSize: { width: enc.width, height: enc.height },
    status: saved.current ? 'current' : 'older',
    ...(saved.current ? {} : { note: MSG_FIGURE_OLDER })
  }
  const line = `Picture 1 of 1 (view_figure): ${enc.width} x ${enc.height} px, ${enc.channels === 1 ? 'grey' : 'RGB'} PNG. Saved ${saved.savedAt} (UTC); ${status} The figure's name is in the JSON text above (captions[0]).`
  return { body: { captions: [caption] }, pictures: [{ png: enc.png, caption: line }] }
}

// ---------------------------------------------------------------- region (FL-3)
interface FractionRegion {
  x: number
  y: number
  w: number
  h: number
}

function fractionRegion(args: Args): FractionRegion {
  const o = args['region'] as Record<string, unknown>
  const v = ['x', 'y', 'w', 'h'].map((k) => (o && typeof o === 'object' ? o[k] : undefined))
  if (v.some((n) => typeof n !== 'number' || !Number.isFinite(n))) throw badArgs('region must be {x, y, w, h}: fractions 0-1 of the figure picture.')
  const [x, y, w, h] = v as number[]
  if (x < 0 || y < 0 || w <= 0 || h <= 0 || x >= 1 || y >= 1) throw badArgs('region must be {x, y, w, h}: fractions 0-1 of the figure picture, with w and h above 0.')
  return { x, y, w: Math.min(w, 1 - x), h: Math.min(h, 1 - y) }
}

async function viewRegion(lib: OpenLibrary, figureId: string, region: FractionRegion, userData: string): Promise<PictureOutput> {
  const index = new LibraryIndex(lib.db)
  const row = index.liveOfType(figureId, ['figurePanel', 'figurePanelTemplate'])
  if (!row) throw notFound('figure')
  const figure = { id: row.id, name: userText(row.name) }
  const large = readSavedLargePicture(userData, lib.root, figureId)
  const saved = large ?? readSavedPicture(userData, lib.root, figureId)
  if (!saved) return { body: { figure, picture: null, note: MSG_FIGURE_NOT_SAVED }, pictures: [] }
  const current = saved.meta.fingerprint === currentFigureFingerprint(lib.db, figureId)
  const meta = await sharp(saved.png).metadata()
  const W = meta.width ?? 1
  const H = meta.height ?? 1
  const left = Math.min(W - 1, Math.floor(region.x * W))
  const top = Math.min(H - 1, Math.floor(region.y * H))
  const width = Math.max(1, Math.min(W - left, Math.ceil((region.x + region.w) * W) - left))
  const height = Math.max(1, Math.min(H - top, Math.ceil((region.y + region.h) * H) - top))
  const scale = Math.min(MAX_UPSCALE, MAX_EDGE / width, MAX_EDGE / height)
  const outW = Math.max(1, Math.round(width * scale))
  const outH = Math.max(1, Math.round(height * scale))
  const part = await sharp(saved.png).extract({ left, top, width, height }).flatten({ background: '#ffffff' }).resize(outW, outH, { fit: 'fill', kernel: scale > 1 ? 'nearest' : 'lanczos3' }).png().toBuffer()
  const enc = await conformPng(part)
  const status = current ? 'current.' : MSG_FIGURE_OLDER
  const caption: Body = {
    picture: 1,
    shows: `a part of the figure as BlotStudio’s PNG export draws it (on white), cut from the ${large ? 'large' : 'standard'} picture BlotStudio saved after the figure last changed`,
    figure,
    savedAt: saved.meta.savedAt,
    region: { x: region.x, y: region.y, w: region.w, h: region.h, units: 'fractions of the picture width and height from its top-left corner' },
    fromPicture: { width: W, height: H, kind: large ? 'large (up to 4096 px long edge)' : 'standard (up to 1568 px; no large picture saved yet: BlotStudio saves one the next time it saves this figure)' },
    fromPixels: { left, top, width, height },
    pictureSize: { width: enc.width, height: enc.height },
    scale: { picturePxPerSavedPx: Number((enc.width / width).toFixed(4)) },
    status: current ? 'current' : 'older',
    ...(current ? {} : { note: MSG_FIGURE_OLDER })
  }
  const line = `Picture 1 of 1 (view_figure region): ${enc.width} x ${enc.height} px, ${enc.channels === 1 ? 'grey' : 'RGB'} PNG; pixels x ${left}..${left + width}, y ${top}..${top + height} of the saved ${W} x ${H} picture. Saved ${saved.meta.savedAt} (UTC); ${status} The figure's name is in the JSON text above (captions[0]).`
  return { body: { captions: [caption] }, pictures: [{ png: enc.png, caption: line }] }
}

// ---------------------------------------------------------------- panel (FL-2)
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const FONT = 'font-family="Arial, Helvetica, sans-serif" font-weight="bold"'
const kdaText = (v: number | null, unit: MwUnit): string => (v === null ? '?' : formatMwValue(Number(v.toFixed(2)), unit, { bareKda: true }))

async function viewPanel(lib: OpenLibrary, figureId: string, args: Args, withMarks: boolean): Promise<PictureOutput> {
  const ref = optionalString(args, 'panel')
  if (ref === null) throw badArgs('panel must be a panelRef such as "R2C3" or a crop id, from get_figure_layout.')
  const model = readFigureModel(lib, figureId)
  const cell = findPanelCell(model, ref)
  if (!cell || cell.crop_annotation_id === null) throw new Refusal('not-found', 'This figure has no blot panel there (see get_figure_layout for its panelRefs and crop ids).')
  const crop = lib.db.prepare('SELECT id, image_id AS imageId, name, entry_name AS entryName, protein_name AS proteinName FROM annotations WHERE id = ?').get(cell.crop_annotation_id) as
    | { id: string; imageId: string; name: string; entryName: string; proteinName: string }
    | undefined
  const g = panelGeometry(model, cell)
  const image = crop ? new LibraryIndex(lib.db).liveOfType(crop.imageId, ['image']) : null
  const row = crop ? readImageRow(lib.db, crop.imageId) : null
  if (!crop || !g || !image || !row) throw new Refusal('not-found', 'This panel has no crop to show (its crop or its source image is missing or in the Recycle Bin).')
  const display = panelDisplay(model, cell, row)
  // the figure's own frame, drawn by view_crop's read-only pipeline; a locked figure's panel through the lock's display and orientation
  const source = await rasterSourceReadOnly(lib.root, { ...row, orientation: display.orientation })
  if (display.fromLock && display.min !== null && display.max !== null) source.display = { min: display.min, max: display.max, gamma: display.gamma, inverted: display.inverted }
  const geometry = frameToRectangleGeometry(g.frame, g.frameHeightPx, g.cellWidthPx)
  const raw = await sharp(await cropPngReadOnly(lib.root, source, { tool: 'rectangle', geometry_json: JSON.stringify(geometry) }))
    .flatten({ background: '#ffffff' })
    .toColourspace('srgb')
    .png()
    .toBuffer({ resolveWithObject: true })
  const cw = raw.info.width
  const ch = raw.info.height
  const m = withMarks ? PANEL_MARGIN : BARE_MARGIN
  const scale = Math.min(MAX_UPSCALE, (MAX_EDGE - m.left - m.right) / cw, (MAX_EDGE - m.top - m.bottom) / ch)
  const pw = Math.max(1, Math.round(cw * scale))
  const ph = Math.max(1, Math.round(ch * scale))
  const W = m.left + pw + m.right
  const H = m.top + ph + m.bottom
  const resized = await sharp(raw.data).resize(pw, ph, { fit: 'fill', kernel: scale > 1 ? 'nearest' : 'lanczos3' }).png().toBuffer()
  // Prompt 271 (B-1): lanes and MW marks are overlay data; without `Crops, size marks and regions` the bare panel is drawn
  const lanes = withMarks ? panelLanes(lib.db, crop.imageId, g) : []
  const marks = withMarks ? panelMarks(lib.db, crop.id, g) : []
  const svg: string[] = [`<rect x="${m.left - 0.5}" y="${m.top - 0.5}" width="${pw + 1}" height="${ph + 1}" fill="none" stroke="#000000" stroke-width="1"/>`]
  const laneOut: Body[] = lanes.map((l) => {
    const x = m.left + l.centreFraction * pw
    svg.push(`<line x1="${x.toFixed(1)}" y1="${m.top - 7}" x2="${x.toFixed(1)}" y2="${m.top - 1}" stroke="#000000" stroke-width="2"/>`)
    svg.push(`<text x="${x.toFixed(1)}" y="${m.top - 10}" ${FONT} font-size="14" text-anchor="middle" fill="#000000">${esc(l.number === null ? '?' : String(l.number))}</text>`)
    return { number: l.number, regionId: l.regionId, xPicturePx: Number(x.toFixed(1)), centreFraction: l.centreFraction, fromFraction: l.fromFraction, toFraction: l.toFraction }
  })
  const tickOut: Body[] = []
  const notDrawn: Body[] = []
  for (const k of marks) {
    if (!k.withinPanel) {
      notDrawn.push({ markId: k.markId, valueKda: k.valueKda, unit: k.unit, heightFraction: k.heightFraction, why: k.heightFraction < 0 ? 'above the panel' : 'below the panel' })
      continue
    }
    const y = m.top + k.heightFraction * ph
    svg.push(`<line x1="${m.left - 14}" y1="${y.toFixed(1)}" x2="${m.left - 1}" y2="${y.toFixed(1)}" stroke="#000000" stroke-width="2"/>`)
    svg.push(`<text x="${m.left - 18}" y="${(y + 5).toFixed(1)}" ${FONT} font-size="14" text-anchor="end" fill="#000000">${esc(kdaText(k.valueKda, k.unit))}</text>`)
    tickOut.push({ markId: k.markId, valueKda: k.valueKda, unit: k.unit, yPicturePx: Number(y.toFixed(1)), heightFraction: k.heightFraction })
  }
  const composed = await sharp({ create: { width: W, height: H, channels: 3, background: '#ffffff' } })
    .composite([
      { input: resized, left: m.left, top: m.top },
      { input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${svg.join('')}</svg>`, 'utf8'), left: 0, top: 0 }
    ])
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const enc = await encodePicture({ data: new Uint8Array(composed.data.buffer, composed.data.byteOffset, composed.data.byteLength), channels: 3, width: composed.info.width, height: composed.info.height })
  const panelRef = panelRefOf(model, cell)
  const kdaScale = withMarks ? kdaScaleBody(panelKdaFacts(lib.db, crop.id, g), { top: m.top, height: ph }) : null // Prompt 264 (KD-2)
  const caption: Body = {
    picture: 1,
    shows: 'one blot panel of the figure, drawn from its source image by the same code as view_crop, as the figure shows it (its frame, orientation and display); not the figure picture',
    figure: { id: model.item.id, name: userText(model.item.name) },
    panelRef,
    crop: { id: crop.id, name: userText(crop.name), entryName: userText(crop.entryName), proteinName: userText(crop.proteinName || crop.entryName) },
    image: { id: image.id, name: userText(image.name) },
    display: displayBody(display, g.frame),
    panelOnSource: { lengthPx: Number(g.lengthPx.toFixed(2)), thicknessPx: Number(g.thicknessPx.toFixed(2)), drawnPx: { width: cw, height: ch } },
    pictureSize: { width: enc.width, height: enc.height },
    panelInPicture: { left: m.left, top: m.top, width: pw, height: ph },
    scale: { picturePxPerSourcePx: Number((pw / cw).toFixed(4)), note: scale > 1 ? `enlarged ${Number(scale.toFixed(3))} x (at most 2 x), each source pixel a block` : scale < 1 ? 'shrunk to fit' : 'one picture pixel per source pixel' },
    ...(withMarks
      ? {
          lanes: laneOut.length > 0 ? laneOut : 'not stored',
          ...(laneOut.length === 0 ? { lanesNote: 'No quantification lane of the source lies inside this panel, so no lane numbers are drawn.' } : {}),
          mwTicks: tickOut,
          ...(notDrawn.length ? { mwMarksNotDrawn: notDrawn } : {}),
          ...(kdaScale ? { kdaScale } : {}),
          numbers:
            'The black frame is the panel’s edge. Numbers ABOVE the panel are the stored quantification lanes (their entry numbers), each with a short tick at the lane’s centre. Numbers at the LEFT are MW marks (a bare number is kDa; bp, kb and nt are written out; in this JSON the number of a kb mark is in bp), each with a tick at the mark’s height. Positions are picture px from the top-left corner.'
        }
      : { note: MSG_PANEL_BARE, numbers: 'The black frame is the panel’s edge. No numbers are drawn: ' + MSG_PANEL_BARE })
  }
  const where = `Picture 1 of 1 (view_figure panel ${panelRef}): ${enc.width} x ${enc.height} px, RGB PNG. The panel is at x ${m.left}..${m.left + pw}, y ${m.top}..${m.top + ph} (black frame).`
  if (!withMarks) return { body: { captions: [caption] }, pictures: [{ png: enc.png, caption: `${where} ${MSG_PANEL_BARE} Names are in the JSON text above (captions[0]).` }] }
  const line = `${where} Numbers above it: ${laneOut.length ? `quantification lanes ${laneOut.map((l) => l['number']).join(', ')}` : 'none (no lanes stored)'}. Numbers at its left: ${tickOut.length ? `MW marks in ${[...new Set(tickOut.map((t) => t['unit'] as string))].join(' / ')} (${tickOut.map((t) => kdaText(t['valueKda'] as number | null, t['unit'] as MwUnit)).join(', ')})` : 'none (no MW mark inside the panel)'}. Names and exact positions are in the JSON text above (captions[0]).`
  return { body: { captions: [caption] }, pictures: [{ png: enc.png, caption: line }] }
}
