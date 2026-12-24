// Prompt 265 (spec Rev 323 MT-1; 10D AI-4, AI-5, AI-14) - `get_figure_methods`: the facts a figure legend or a methods section needs, per panel and summed up, from STORED rows
// only (named columns, read-only SELECTs; the private acquisition columns scan_user / scan_comment / raw_metadata_text are never selected). A fact BlotStudio does not hold
// reads `not recorded`. The panels come from the same read model as get_figure_layout (a crop cell shows its crop; a locked figure shows its lock snapshot's display).
import { decodeOrientation } from '../../shared/imageOrientation'
import { frameAngle } from '../../shared/figureCellFrame'
import { parseChartSettings } from '../../shared/chartTypes'
import { valueYTitle } from '../../shared/quantChartValue'
import { badArgs, optionalString, type Args, type Body, type ToolDefinition } from './args'
import { panelDisplay, panelGeometry, panelRefOf, readFigureModel } from './figureLayoutTool'
import { describeTool, userText } from './result'
import type { OpenLibrary } from './gate'

export const NOT_RECORDED = 'not recorded'

export const METHODS_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: 'get_figure_methods',
    description: describeTool(
      'BlotStudio (read only): the facts a figure legend or methods section needs, for ONE figure, per panel and then summed up. Per panel (panelRef as get_figure_layout): the crop, its antibody record as stored (antibody text, catalogue / product code, dilution, supplier; host, target and clone are not separate fields: they are only in the antibody text if the user typed them), the source image with its bit depth, channel (label, excitation and emission nm, exposure settings text) and instrument (vendor, model, name, software, acquisition date), the display as drawn (Min / Max, Gamma, Invert, tint: displayChanges says which kinds are set, "linear Min / Max only" or more), the orientation (mirror, quarter turns) and the frame rotation. summary: the distinct antibodies, instruments, acquisition dates, channels, bit depths, which panels have display changes, rows or columns holding panels from different blots (differentBlots), and the quantification of the figure\'s charts (what is plotted, the loading control, the polarity). Never private scan fields. Write ONLY what these facts say; name what is missing as "not recorded" (notRecorded lists each gap per panel); do not guess an antibody, instrument or setting.'
    ),
    inputSchema: {
      type: 'object',
      properties: { figureId: { type: 'string', description: 'id of a figure from an earlier result' } },
      required: ['figureId'],
      additionalProperties: false
    }
  }
]

interface ImageFacts {
  id: string
  name: string
  pixel_format: string | null
  orientation: number
  display_min: number | null
  display_max: number | null
  display_gamma: number | null
  inverted: number
  image_set_id: string | null
  channel_slot: string | null
  channel_title: string | null
  channel_raw_label: string | null
  channel_excitation_nm: number | null
  channel_emission_nm: number | null
  acq_settings_text: string | null
  channel_tint_off: number
  channel_color: string | null
  quant_inverted: number
  quant_is_control: number
  vendor: string | null
  model: string | null
  instrumentName: string | null
  softwareVersion: string | null
  acquiredAt: string | null
}

const BIT_DEPTH: Record<string, number> = { uchar: 8, ushort: 16, float: 32 }
const text = (v: string | null | undefined): string | null => (v === null || v === undefined || v.trim() === '' ? null : v)
const textOrMissing = (v: string | null | undefined): unknown => (text(v) === null ? NOT_RECORDED : userText(v!))
const numberOrMissing = (v: number | null | undefined): number | string => (typeof v === 'number' ? v : NOT_RECORDED)

export function figureMethodsTool(lib: OpenLibrary, args: Args): Body {
  const figureId = optionalString(args, 'figureId')
  if (figureId === null) throw badArgs('figureId is required.')
  const model = readFigureModel(lib, figureId)
  const db = lib.db
  const imageOf = db.prepare(
    `SELECT f.id AS id, f.name AS name, i.pixel_format, i.orientation, i.display_min, i.display_max, i.display_gamma, i.inverted, i.image_set_id, i.channel_slot, i.channel_title,
            i.channel_raw_label, i.channel_excitation_nm, i.channel_emission_nm, i.acq_settings_text, i.channel_tint_off, i.channel_color, i.quant_inverted, i.quant_is_control,
            a.instrument_vendor AS vendor, a.instrument_model AS model, a.instrument_name AS instrumentName, a.software_version AS softwareVersion, a.acquired_at AS acquiredAt
     FROM images i JOIN filesystem_items f ON f.id = i.id LEFT JOIN acquisitions a ON a.id = i.acquisition_id WHERE i.id = ?`
  )
  const cropOf = db.prepare('SELECT a.id, a.image_id AS imageId, a.entry_name AS entryName, a.protein_name AS proteinName, ca.antibody, ca.product_code AS productCode, ca.dilution, ca.supplier, ca.annotation_id AS hasRecord FROM annotations a LEFT JOIN crop_antibodies ca ON ca.annotation_id = a.id WHERE a.id = ?')
  const regionCount = db.prepare('SELECT COUNT(*) AS n FROM quantification_regions WHERE image_id = ?')

  const panels: Body[] = []
  const notRecorded: string[] = []
  const antibodies = new Map<string, { record: Body; panels: string[] }>()
  const instruments = new Map<string, { record: Body; panels: string[] }>()
  const channels = new Map<string, { record: Body; panels: string[] }>()
  const dates = new Map<string, string[]>()
  const bitDepths = new Map<string, string[]>()
  const displayChanged: Array<{ panelRef: string; changes: string[] }> = []
  const orientationChanged: Array<{ panelRef: string; mirroredHorizontally: boolean; quarterTurnsClockwise: number; frameRotationDeg: number }> = []
  const placed: Array<{ panelRef: string; row: number; column: number; columnSpan: number; blot: string }> = []
  const sourceImages = new Map<string, ImageFacts>()
  const push = (map: Map<string, { record: Body; panels: string[] }>, key: string, record: Body, ref: string): void => {
    const e = map.get(key)
    if (e) e.panels.push(ref)
    else map.set(key, { record, panels: [ref] })
  }

  for (const cell of model.cells) {
    if (cell.content_type !== 'crop' || cell.crop_annotation_id === null) continue
    const crop = cropOf.get(cell.crop_annotation_id) as { id: string; imageId: string; entryName: string; proteinName: string; antibody: string | null; productCode: string | null; dilution: string | null; supplier: string | null; hasRecord: string | null } | undefined
    if (!crop) continue
    const image = imageOf.get(crop.imageId) as ImageFacts | undefined
    if (!image) continue
    sourceImages.set(image.id, image)
    const ref = panelRefOf(model, cell)
    const missing: string[] = []

    // antibody (AB-1), as stored
    let antibody: unknown
    if (crop.hasRecord === null) {
      antibody = NOT_RECORDED
      missing.push('antibody record')
    } else {
      antibody = {
        antibody: textOrMissing(crop.antibody),
        catalogueNumber: textOrMissing(crop.productCode),
        dilution: textOrMissing(crop.dilution),
        supplier: textOrMissing(crop.supplier),
        host: NOT_RECORDED,
        clone: NOT_RECORDED,
        target: NOT_RECORDED
      }
      for (const [k, v] of [['antibody text', crop.antibody], ['catalogue number', crop.productCode], ['dilution', crop.dilution], ['supplier', crop.supplier]] as const) if (text(v) === null) missing.push(k)
      push(antibodies, JSON.stringify([crop.antibody, crop.productCode, crop.dilution, crop.supplier]), antibody as Body, ref)
    }

    // instrument and acquisition
    const hasInstrument = text(image.vendor) !== null || text(image.model) !== null
    const instrument: Body = {
      vendor: textOrMissing(image.vendor),
      model: textOrMissing(image.model),
      name: textOrMissing(image.instrumentName),
      software: textOrMissing(image.softwareVersion),
      acquiredAt: text(image.acquiredAt) ?? NOT_RECORDED
    }
    if (!hasInstrument) missing.push('instrument')
    else push(instruments, JSON.stringify([image.vendor, image.model]), { vendor: instrument['vendor'], model: instrument['model'], name: instrument['name'], software: instrument['software'] }, ref)
    if (text(image.acquiredAt) === null) missing.push('acquisition date')
    else {
      const day = image.acquiredAt!.slice(0, 10)
      dates.set(day, [...(dates.get(day) ?? []), ref])
    }

    // channel and exposure
    const channel: Body = {
      slot: image.image_set_id !== null ? textOrMissing(image.channel_slot) : NOT_RECORDED,
      label: textOrMissing(image.channel_raw_label),
      excitationNm: numberOrMissing(image.channel_excitation_nm),
      emissionNm: numberOrMissing(image.channel_emission_nm),
      exposureSettings: textOrMissing(image.acq_settings_text)
    }
    if (text(image.channel_raw_label) === null && image.channel_excitation_nm === null) missing.push('channel')
    else push(channels, JSON.stringify([image.channel_raw_label, image.channel_excitation_nm, image.channel_emission_nm]), channel, ref)
    if (text(image.acq_settings_text) === null) missing.push('exposure settings')

    // bit depth
    const depth = image.pixel_format ? BIT_DEPTH[image.pixel_format] : undefined
    if (depth === undefined) missing.push('bit depth')
    else bitDepths.set(`${depth}`, [...(bitDepths.get(`${depth}`) ?? []), ref])

    // display as drawn, orientation, frame rotation
    const d = panelDisplay(model, cell, image)
    const changes: string[] = []
    if (d.min !== null && d.max !== null) changes.push(`Min / Max ${d.min} to ${d.max}`)
    if (d.gamma !== 1) changes.push(`Gamma ${d.gamma}`)
    if (d.inverted) changes.push('Invert')
    if (image.image_set_id !== null && image.channel_tint_off === 0) changes.push(`tint${image.channel_color ? ` ${image.channel_color}` : ''}`)
    const only = changes.length === 1 && changes[0].startsWith('Min / Max')
    const geometry = panelGeometry(model, cell)
    const orient = decodeOrientation(d.orientation)
    const rotation = geometry ? Math.round(((frameAngle(geometry.frame) * 180) / Math.PI) * 1000) / 1000 : null
    if (changes.length > 0) displayChanged.push({ panelRef: ref, changes })
    if (orient.mirror === 1 || orient.quarterTurns !== 0 || (rotation !== null && rotation !== 0)) {
      orientationChanged.push({ panelRef: ref, mirroredHorizontally: orient.mirror === 1, quarterTurnsClockwise: orient.quarterTurns, frameRotationDeg: rotation ?? 0 })
    }
    placed.push({ panelRef: ref, row: model.rowIndex.get(cell.row_id)! + 1, column: cell.column_start + 1, columnSpan: cell.column_span, blot: image.image_set_id ?? image.id })

    panels.push({
      panelRef: ref,
      cropId: crop.id,
      entryName: userText(crop.entryName),
      proteinName: userText(crop.proteinName || crop.entryName),
      antibody,
      sourceImage: { id: image.id, name: userText(image.name) },
      bitDepth: depth ?? NOT_RECORDED,
      channel,
      instrument,
      display: {
        min: d.min ?? 'the full data range (no Min / Max stored)',
        max: d.max ?? 'the full data range (no Min / Max stored)',
        gamma: d.gamma,
        inverted: d.inverted,
        from: d.fromLock ? 'the lock (the figure is locked)' : "the source image's display settings"
      },
      displayChanges: changes.length === 0 ? 'none stored (the full data range, linear)' : only ? `linear Min / Max only (${changes[0]})` : changes,
      orientation: { mirroredHorizontally: orient.mirror === 1, quarterTurnsClockwise: orient.quarterTurns, frameRotationDeg: rotation ?? NOT_RECORDED },
      quantificationRegionsOnSource: (regionCount.get(image.id) as { n: number }).n,
      notRecorded: missing
    })
    for (const m of missing) notRecorded.push(`${ref}: ${m}`)
  }

  // panels from different blots in one row or one column (a channel of the same image set is the same blot)
  const differentBlots: Body[] = []
  const rows = new Map<number, typeof placed>()
  const columns = new Map<number, typeof placed>()
  for (const p of placed) {
    rows.set(p.row, [...(rows.get(p.row) ?? []), p])
    for (let c = p.column; c < p.column + p.columnSpan; c++) columns.set(c, [...(columns.get(c) ?? []), p])
  }
  for (const [row, list] of [...rows].sort((a, b) => a[0] - b[0])) if (new Set(list.map((p) => p.blot)).size > 1) differentBlots.push({ kind: 'row', row, panels: list.map((p) => p.panelRef), note: 'panels from different blots' })
  for (const [column, list] of [...columns].sort((a, b) => a[0] - b[0])) if (new Set(list.map((p) => p.blot)).size > 1) differentBlots.push({ kind: 'column', column, panels: [...new Set(list.map((p) => p.panelRef))], note: 'panels from different blots' })

  // the quantification of the figure's charts
  const chartRows = db.prepare("SELECT id, style_json AS styleJson FROM panel_shapes WHERE panel_id = ? AND shape_type = 'chart' ORDER BY created_at, id").all(model.item.id) as Array<{ id: string; styleJson: string }>
  const quantification: Body[] = []
  for (const c of chartRows) {
    const s = parseChartSettings(c.styleJson)
    const snap = s?.snapshot
    const source = s?.sourceImageId ? ((imageOf.get(s.sourceImageId) as ImageFacts | undefined) ?? null) : null
    if (!s || !snap) {
      quantification.push({ chartId: c.id, plotted: NOT_RECORDED, note: 'This chart has no stored values yet (open the figure in BlotStudio once).' })
      continue
    }
    quantification.push({
      chartId: c.id,
      plotted: valueYTitle(snap.valueKind, snap.controlLabel),
      valueKind: snap.valueKind,
      normalisedTo: snap.valueKind === 'normalised' ? (snap.controlLabel === null ? NOT_RECORDED : userText(snap.controlLabel)) : null,
      loadingControl: snap.controlLabel === null ? NOT_RECORDED : userText(snap.controlLabel),
      bars: snap.bars.length,
      sourceImage: source ? { id: source.id, name: userText(source.name) } : NOT_RECORDED,
      polarity: source ? (source.quant_inverted === 1 ? 'dark bands on a light background (inverted for quantification)' : 'bright bands on a dark background') : NOT_RECORDED
    })
  }
  if (chartRows.length === 0) notRecorded.push('quantification: this figure holds no chart')

  const list = (map: Map<string, { record: Body; panels: string[] }>): Body[] => [...map.values()].map((e) => ({ ...e.record, panels: e.panels }))
  const days = [...dates.keys()].sort()
  return {
    figure: { id: model.item.id, title: userText(model.item.name), locked: model.panel.locked_at !== null, template: model.item.type === 'figurePanelTemplate' },
    panelCount: panels.length,
    panels,
    summary: {
      antibodies: list(antibodies),
      instruments: list(instruments),
      acquisitionDates: { distinct: days.map((d) => ({ date: d, panels: dates.get(d) })), first: days[0] ?? NOT_RECORDED, last: days[days.length - 1] ?? NOT_RECORDED },
      channels: list(channels),
      bitDepths: [...bitDepths].map(([bits, refs]) => ({ bits: Number(bits), panels: refs })),
      displayChanges: displayChanged.length === 0 ? 'none: every panel shows its image in the full data range, linear' : displayChanged,
      orientation: orientationChanged.length === 0 ? 'no panel is mirrored or turned' : orientationChanged,
      differentBlots: differentBlots.length === 0 ? 'none: no row or column mixes panels from different blots' : differentBlots,
      quantification: quantification.length === 0 ? NOT_RECORDED : quantification
    },
    notRecorded,
    note: 'Write only what these facts say. A fact named "not recorded" is not stored in BlotStudio: say so, do not fill it in.'
  }
}
