// Prompt 265 (spec Rev 323 CQ-1; 10D AI-4, AI-11, AI-14) - `compare_quantification`: two or more images' Quantify results side by side in ONE aligned table, from the values
// BlotStudio SAVED (the same rows get_quantification_table gives; the server never measures). Lanes are aligned by position (the Signal regions in entry order). Each lane
// cell gives the raw integrated density, the background-subtracted value, the control used and its value, the normalised value and the saturation flag. When the images use
// different controls, polarity or methods the result says `not directly comparable: <why>`. Mean and SD per lane only when every image shares the lanes and the method.
import { badArgs, notFound, type Args, type Body, type ToolDefinition } from './args'
import { LibraryIndex } from './libraryIndex'
import { NOT_COMPUTED, quantRowsOf } from './retrievalTools'
import { describeTool, userText } from './result'
import type { OpenLibrary } from './gate'

export const NOT_STORED_SATURATION = 'not stored per band'
export const COMPARE_MAX_IMAGES = 8

export const COMPARE_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: 'compare_quantification',
    description: describeTool(
      `BlotStudio (read only): the Quantify results of two or more images (2 to ${COMPARE_MAX_IMAGES} imageIds) in one aligned table, from the values BlotStudio SAVED (this tool never measures; a value not computed since a region changed reads "${NOT_COMPUTED}"). Lanes are aligned by position: row n of the table is the n-th Signal region of each image, in entry order. Per image and lane: the entry, the raw integrated density, the background-subtracted value, the loading control used and its value, the normalised value and the saturation flag (BlotStudio stores no saturation per band, so it reads "${NOT_STORED_SATURATION}"; the image's own saturated-pixel count is given when stored). Per image: the method (what is subtracted, the loading control, the polarity). When the images use different controls, polarity or methods, notComparable says "not directly comparable: <why>". No statistics beyond what Quantify shows: a mean and SD per lane are given only when every image has the same lanes and the same method, and are labelled as such.`
    ),
    inputSchema: {
      type: 'object',
      properties: { imageIds: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: COMPARE_MAX_IMAGES, description: 'ids of images (a channel of an image set) from an earlier result' } },
      required: ['imageIds'],
      additionalProperties: false
    }
  }
]

const mean = (v: number[]): number => v.reduce((a, b) => a + b, 0) / v.length
const sd = (v: number[]): number => (v.length < 2 ? 0 : Math.sqrt(v.reduce((a, b) => a + (b - mean(v)) ** 2, 0) / (v.length - 1)))

export function compareQuantTool(lib: OpenLibrary, args: Args): Body {
  const ids = args['imageIds']
  if (!Array.isArray(ids) || ids.length < 2 || ids.length > COMPARE_MAX_IMAGES || ids.some((i) => typeof i !== 'string' || i === '' || i.length > 200)) throw badArgs(`imageIds must list 2 to ${COMPARE_MAX_IMAGES} image ids.`)
  if (new Set(ids).size !== ids.length) throw badArgs('imageIds must name each image once.')
  const index = new LibraryIndex(lib.db)
  const db = lib.db
  const images = (ids as string[]).map((id) => {
    const item = index.liveOfType(id, ['image'])
    if (!item) throw notFound('image')
    const q = quantRowsOf(lib, id)
    const meta = db.prepare('SELECT quant_inverted AS inverted, pixel_format AS pixelFormat FROM images WHERE id = ?').get(id) as { inverted: number; pixelFormat: string | null }
    const control = q.control ? (db.prepare('SELECT f.name AS name FROM filesystem_items f WHERE f.id = ?').get(q.control.id) as { name: string } | undefined) : undefined
    const stats = db.prepare('SELECT n_at_saturation AS sat, n_pixels AS pixels FROM image_stats WHERE image_id = ?').get(id) as { sat: number | null; pixels: number } | undefined
    const signals = q.rows.filter((r) => r.role === 'signal')
    const background = q.rows.find((r) => r.role === 'background')
    return { id, item, q, meta, control, controlId: q.control ? q.control.id : null, stats, signals, hasBackground: background !== undefined }
  })

  // ---- why the images may not be compared directly
  const why: string[] = []
  const same = (f: (i: (typeof images)[number]) => string): boolean => new Set(images.map(f)).size === 1
  if (!same((i) => (i.q.control ? 'control' : 'none'))) why.push('only some of the images are normalised to a loading control')
  else if (images[0].q.control && !same((i) => i.q.control?.slot ?? ''))
    why.push(`the loading controls differ (${images.map((i) => `${i.item.name}: ${i.q.control ? (i.q.control.slot ?? 'unnamed channel') : 'none'}`).join('; ')})`)
  if (!same((i) => String(i.meta.inverted))) why.push('the polarity differs (some images are quantified as dark bands on a light background, some as bright bands on a dark background)')
  if (!same((i) => String(i.hasBackground))) why.push('only some of the images have a Background region, so the background subtraction differs')
  if (!same((i) => String(i.meta.pixelFormat))) why.push('the images have different bit depths or formats')
  const comparable = why.length === 0
  const sameLanes = same((i) => String(i.signals.length)) && images[0].signals.length > 0

  // ---- the aligned table
  const stale = (i: (typeof images)[number], regionId: string): boolean => i.q.own.stale.has(regionId)
  const cellOf = (i: (typeof images)[number], lane: number): Body | null => {
    const row = i.signals[lane]
    if (!row) return null
    const rowStale = stale(i, row.regionId)
    const derivedStale = i.q.anyStale
    const bgStale = i.q.rows.some((r) => r.role === 'background' && stale(i, r.regionId))
    return {
      entry: row.entryLabel,
      rawIntegratedDensity: rowStale ? NOT_COMPUTED : row.rawIntegratedDensity,
      backgroundSubtracted: rowStale || bgStale ? NOT_COMPUTED : row.backgroundSubtractedValue,
      controlValue: derivedStale ? NOT_COMPUTED : (row.normalisation?.controlValue ?? null),
      normalised: derivedStale ? NOT_COMPUTED : (row.normalisation?.normalised ?? null),
      saturated: NOT_STORED_SATURATION
    }
  }
  const lanes = Math.max(...images.map((i) => i.signals.length))
  const rows: Body[] = []
  const stats: Body[] = []
  const numeric = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
  for (let lane = 0; lane < lanes; lane++) {
    const cells = images.map((i) => ({ imageId: i.id, ...(cellOf(i, lane) ?? { entry: null, note: 'this image has no lane here' }) }))
    rows.push({ lane: lane + 1, cells })
    if (comparable && sameLanes) {
      const useNormalised = images.every((i) => i.q.control !== null && i.q.control.id !== i.id) // the control image has no normalised value of its own
      const values = images.map((i) => {
        const c = cellOf(i, lane)
        return c ? (useNormalised ? c['normalised'] : c['backgroundSubtracted']) : null
      })
      if (values.every(numeric)) stats.push({ lane: lane + 1, n: values.length, mean: mean(values as number[]), sd: sd(values as number[]), of: useNormalised ? 'normalised value' : 'background-subtracted value' })
    }
  }
  const perImage = images.map((i) => ({
    imageId: i.id,
    name: userText(i.item.name),
    stale: i.q.anyStale,
    lanes: i.signals.length,
    method: {
      value: i.hasBackground ? 'raw integrated density; background-subtracted = raw - (mean of the Background region x the lane\'s pixel count)' : 'raw integrated density (no Background region: nothing subtracted)',
      loadingControl: i.q.control ? { channel: i.q.control.slot ?? null, name: i.control ? userText(i.control.name) : null, isThisImage: i.q.control.id === i.id } : 'none (the image set has no loading control)',
      normalised: i.q.control ? "the lane's background-subtracted value divided by the loading control's value in the same lane, as Quantify shows" : 'not computed (no loading control)',
      polarity: i.meta.inverted === 1 ? 'dark bands on a light background (inverted for quantification)' : 'bright bands on a dark background'
    },
    imageSaturatedPixels: i.stats && i.stats.sat !== null ? i.stats.sat : 'not stored'
  }))
  return {
    images: perImage,
    laneCount: lanes,
    table: rows,
    comparable,
    notComparable: comparable ? null : `not directly comparable: ${why.join('; ')}`,
    statistics: comparable && sameLanes ? { note: 'Mean and sample SD (n - 1) per lane across the images, given because they share the same lanes and the same method. Quantify itself shows neither.', lanes: stats } : { note: 'No mean or SD: they are given only when every image has the same lanes and the same method.' },
    note: 'Lanes are aligned by position (the n-th Signal region of each image, in entry order); BlotStudio stores no lane text on a region. Saved values only.'
  }
}
