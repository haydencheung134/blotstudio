// Prompt 232 (spec 10D AI-14, AI-17..AI-19) - the PICTURE tools of the read-only MCP server, through the SDK client against the BUILT out/main/mcp.js, on a
// SYNTHETIC library (scripts/helpers/mcpVisualFixture.ts: 8-bit, 16-bit, colour, float with and without a library sidecar, a two-channel set, crops with MW marks,
// quantification areas with saved results; never a user's library):
//  - every picture obeys AI-17 (PNG, 8-bit, grey or RGB, no alpha, long edge <= 1568, a region never enlarged more than 2 x, at most 4 per result);
//  - display-mode pixels equal the app's own render of the same item: view_crop BYTE-equal to rasterizeCropToPngBuffer; view_image within 1 grey level of
//    displayBitmapCached (+ the lone tint / the set blend of compositeChannelLayers); `original` differs from `display` when display settings are set and its
//    stretch equals the app's own 0.1 / 99.9 percentiles (image_stats);
//  - overlays are where the shapes are (a pixel sampled on each outline);
//  - get_profile's numbers equal getQuantProfiles (binned to <= 256 points);
//  - the READ-ONLY proof after EVERY picture call: total_changes() 0, every library file byte-identical, the decoded sidecars' file times unchanged; a missing
//    sidecar is decoded into the temp folder, never the library; the temp folder's cap removes the oldest copy first;
//  - the pictures the assistant sees are saved to qa-shots/232/ (index.md).
//   npm run build && npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-mcp-visual.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import type Database from 'better-sqlite3'
import { BUILT_SERVER, MSG, hashTree, startServer, stringsOutsideUserText, treeDifferences, writeSettings, type RawOutcome, type ServerSession } from './helpers/mcpHarness'
import { buildVisualFixture, decodedTimes, openLibraryCopy, type VisualFixture } from './helpers/mcpVisualFixture'
import { getImage, rasterSourceOf, resolveDisplayParams } from '../src/main/db/imageRepository'
import { getImageSetMembers } from '../src/main/db/imageSetRepository'
import { getQuantProfiles } from '../src/main/db/quantificationRepository'
import { ensureImageStats } from '../src/main/import/imageStats'
import { displayBitmapCached, areaAverageU16 } from '../src/main/display/displayEngine'
import { rasterizeCropToPngBuffer } from '../src/main/export/rasterizeCrop'
import { applyLoneTint, compositeChannelLayers, loneTintOf, tintPolarity, type ChannelLayer } from '../src/shared/channelBlend'
import { isHeatmapTint } from '../src/shared/channelColors'
import { PICTURE_CAP, pictureResult } from '../src/main/mcp/result'

const log: string[] = []
let failures = 0
function check(ok: boolean, what: string, detail = ''): void {
  if (ok) log.push(`  ok ${what}`)
  else {
    failures++
    log.push(`  FAIL ${what}${detail ? `: ${detail}` : ''}`)
  }
}

type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const ALL_ON = { images: true, original: true, overlays: true, profiles: true }
const SHOTS = path.resolve('qa-shots', '232')
const shots: Array<{ file: string; what: string; ms: number; size: string }> = []

interface Raw {
  data: Uint8Array
  width: number
  height: number
  channels: number
}
async function decode(png: Buffer): Promise<Raw> {
  const grey = ((await sharp(png).metadata()).channels as number) === 1 // sharp reads a grey PNG back as RGB unless told it is grey
  const { data, info } = await (grey ? sharp(png).toColourspace('b-w') : sharp(png)).raw().toBuffer({ resolveWithObject: true })
  return { data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength), width: info.width, height: info.height, channels: info.channels }
}

// AI-17 on one PNG
async function obeysFormat(png: Buffer, what: string, maxW = 1568, maxH = 1568): Promise<boolean> {
  const meta = await sharp(png).metadata()
  const ok = meta.format === 'png' && meta.depth === 'uchar' && !meta.hasAlpha && ((meta.channels as number) === 1 || meta.channels === 3) && Math.max(meta.width ?? 0, meta.height ?? 0) <= 1568 && (meta.width ?? 0) <= maxW && (meta.height ?? 0) <= maxH
  check(ok, `${what}: PNG 8-bit, ${(meta.channels as number) === 1 ? 'grey' : 'RGB'}, no alpha, ${meta.width} x ${meta.height} (long edge <= 1568)`, JSON.stringify({ f: meta.format, d: meta.depth, a: meta.hasAlpha, c: meta.channels, w: meta.width, h: meta.height }))
  return ok
}

// the app's own picture of an image (the image view: displayBitmapCached at full size through resolveDisplayParams; the lone tint of an image outside a set)
async function appImageRgba(db: Database.Database, root: string, imageId: string): Promise<{ rgba: Uint8ClampedArray; width: number; height: number }> {
  const row = getImage(db, imageId)!
  const bmp = await displayBitmapCached(root, row, 'full', await resolveDisplayParams(db, root, row), new Map())
  const rgba = Uint8ClampedArray.from(bmp.rgba)
  const tint = row.image_set_id === null ? loneTintOf(row, tintPolarity(row.inverted === 1, row.quant_inverted === 1)) : null
  if (tint) applyLoneTint(rgba, tint)
  return { rgba, width: bmp.width, height: bmp.height }
}

// the app's combined set picture (useChannelComposite: each slotted member through its own transfer and tint, blended)
async function appSetRgba(db: Database.Database, root: string, setId: string): Promise<{ rgba: Uint8ClampedArray; width: number; height: number }> {
  const members = getImageSetMembers(db, setId).filter((m) => m.channel_slot !== null)
  const layers: ChannelLayer[] = []
  let width = 0
  let height = 0
  for (const m of members) {
    const bmp = await displayBitmapCached(root, m, 'full', await resolveDisplayParams(db, root, m), new Map())
    width = bmp.width
    height = bmp.height
    const heat = isHeatmapTint(m.channel_color)
    layers.push({ pixels: Uint8ClampedArray.from(bmp.rgba), colorHex: heat ? '#ffffff' : (m.channel_color ?? '#ffffff'), tintOff: m.channel_tint_off === 1, inverted: tintPolarity(m.inverted === 1, m.quant_inverted === 1), heatmap: heat })
  }
  return { rgba: compositeChannelLayers(layers, width * height), width, height }
}

// largest per-channel difference between a picture and an expected RGBA (grey pictures compare against R)
function maxDiff(pic: Raw, rgba: ArrayLike<number>, width: number, height: number): number {
  if (pic.width !== width || pic.height !== height) return 999
  let worst = 0
  for (let p = 0; p < width * height; p++)
    for (let c = 0; c < (pic.channels === 1 ? 1 : 3); c++) worst = Math.max(worst, Math.abs(pic.data[p * pic.channels + c] - rgba[p * 4 + c]))
  return worst
}

function pixel(pic: Raw, x: number, y: number): number[] {
  const i = (y * pic.width + x) * pic.channels
  return pic.channels === 1 ? [pic.data[i], pic.data[i], pic.data[i]] : [pic.data[i], pic.data[i + 1], pic.data[i + 2]]
}
const near = (a: number[], b: number[], tol = 2): boolean => a.every((v, i) => Math.abs(v - b[i]) <= tol)

function binned(values: number[], max = 256): { points: number[]; binSize: number } {
  const binSize = Math.max(1, Math.ceil(values.length / max))
  const points: number[] = []
  for (let s = 0; s < values.length; s += binSize) {
    const slice = values.slice(s, s + binSize)
    points.push(slice.reduce((a, b) => a + b, 0) / slice.length)
  }
  return { points, binSize }
}
const sameNumbers = (a: number[], b: number[]): boolean => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= 1e-9 * Math.max(1, Math.abs(b[i])))

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `${process.env['BS_TEMP_PREFIX'] ?? 'bs'}-mcp-visual-`))
  try {
    check(fs.existsSync(BUILT_SERVER), 'out/main/mcp.js exists (npm run build)')
    const fx: VisualFixture = await buildVisualFixture(root)
    const copy = openLibraryCopy(fx.library, path.join(root, 'app copy'))
    const ud = path.join(root, 'ud-mcp')
    writeSettings(ud, { lastOpenedLibraryPath: fx.library, aiAccessEnabled: true, aiAllow: ALL_ON })
    const serverTmp = path.join(root, 'server-tmp')
    fs.mkdirSync(serverTmp, { recursive: true })
    const tempDecoded = path.join(serverTmp, 'blotstudio-mcp-decoded')
    const before = hashTree(fx.library)
    const timesBefore = decodedTimes(fx.library)
    check(timesBefore.has(`${fx.img.floatA}.json`) && !timesBefore.has(`${fx.img.floatB}.json`), `baseline: ${before.size} files; float A has its decoded sidecar in the library, float B / C do not`)
    fs.rmSync(SHOTS, { recursive: true, force: true })
    fs.mkdirSync(SHOTS, { recursive: true })

    const s: ServerSession = await startServer({ userData: ud, env: { TEMP: serverTmp, TMP: serverTmp } })
    let readOnlyCalls = 0
    let readOnlyOk = true
    // every picture call: AI-17 on each picture, the read-only proof, the privacy rule, and the picture saved for qa-shots
    const call = async (name: string, args: Record<string, unknown>, shot: string | null, what: string): Promise<RawOutcome> => {
      const t0 = Date.now()
      const r = await s.callRaw(name, args)
      const ms = Date.now() - t0
      const tc = await s.lastTotalChanges()
      const diffs = treeDifferences(before, hashTree(fx.library))
      const times = decodedTimes(fx.library)
      const timeDiffs = [...timesBefore].filter(([f, v]) => times.get(f) !== v).map(([f]) => f)
      readOnlyCalls++
      const ok = tc === 0 && diffs.length === 0 && timeDiffs.length === 0 && times.size === timesBefore.size
      if (!ok) readOnlyOk = false
      check(!r.isError, `${name} ${JSON.stringify(args).slice(0, 90)}: answers (${ms} ms)`, r.isError ? String(r.content[0]?.text) : '')
      check(ok, `${name} ${what}: total_changes ${tc}, library byte-identical, decoded sidecar times unchanged`, [...diffs, ...timeDiffs].join(', '))
      check(r.images.length <= PICTURE_CAP && r.captions.length === r.images.length, `${name} ${what}: ${r.images.length} picture(s) (<= ${PICTURE_CAP}), each with a caption line`)
      for (const [i, png] of r.images.entries()) await obeysFormat(png, `${name} ${what} picture ${i + 1}`)
      const leaks = r.json ? stringsOutsideUserText(r.json).filter((x) => x.includes(root) || x.includes(fx.library)) : []
      const captionLeaks = r.captions.filter((c) => /Actin|Phospho|Lamin|Ponceau|Typhoon|Busy|Wide|QA blot/.test(c) || c.includes(root))
      check(leaks.length === 0 && captionLeaks.length === 0, `${name} ${what}: no path anywhere, no name outside userText (caption lines hold none)`, [...leaks, ...captionLeaks].slice(0, 2).join(' | '))
      if (shot) {
        r.images.forEach((png, i) => {
          const file = `${shot}${r.images.length > 1 ? `-${i + 1}` : ''}.png`
          fs.writeFileSync(path.join(SHOTS, file), png)
          shots.push({ file, what: `${name} ${JSON.stringify(args)} - ${what}`, ms, size: '' })
        })
      }
      return r
    }

    // ---- tools/list and library_info
    const tools = await s.listTools()
    const pictureTools = ['view_image', 'view_crop', 'view_folder', 'view_quantification', 'get_profile']
    check(tools.length === 20 && pictureTools.every((n) => tools.some((t) => t.name === n)), `tools/list: 20 tools incl. the five picture tools (and get_chart_data, Prompt 233; view_figure, Prompt 234; get_figure_layout, Prompt 263; estimate_kda, Prompt 264; suggest_changes, Prompt 266; suggest_figure, Prompt 306)`, tools.map((t) => t.name).join(','))
    check(
      tools.filter((t) => pictureTools.includes(t.name)).every((t) => /Needs the permission/.test(t.description ?? '') && (t.description ?? '').endsWith(MSG.userTextSentence)),
      'every picture tool states the permission it needs and ends with the AI-5 sentence'
    )
    const info = (await s.callRaw('library_info')).json as J
    check(JSON.stringify(info?.allowed) === JSON.stringify(['text', 'images', 'original', 'overlays', 'profiles']), `library_info.allowed lists every permission that is on: ${JSON.stringify(info?.allowed)}`)

    // ---- view_image, display mode, against the app's own picture
    const displayCases: Array<[string, string, string, 'grey' | 'rgb']> = [
      ['actin', fx.images.actin, 'view_image-actin-8bit', 'rgb'], // the shared fixture's actin file is stored as an RGB PNG, so the app (and the tool) draw it as colour
      ['lamin', fx.img.lamin, 'view_image-lamin-16bit-display', 'grey'],
      ['ponceau', fx.img.ponceau, 'view_image-ponceau-colour', 'rgb'],
      ['floatA', fx.img.floatA, 'view_image-float-sidecar', 'grey'],
      ['floatB', fx.img.floatB, 'view_image-float-no-sidecar', 'grey']
    ]
    for (const [label, id, shot, kind] of displayCases) {
      const r = await call('view_image', { imageId: id }, shot, `${label} display`)
      if (r.isError || !r.images[0]) continue
      const pic = await decode(r.images[0])
      const app = await appImageRgba(copy.db, copy.root, id)
      const d = maxDiff(pic, app.rgba, app.width, app.height)
      check(d <= 1 && (kind === 'grey' ? pic.channels === 1 : pic.channels === 3), `view_image ${label}: ${kind}, ${pic.width} x ${pic.height}, within ${d} grey level(s) of the app's own picture (<= 1)`)
      const cap = (r.json as J).captions[0]
      check(cap.mode === 'display' && cap.pictureSize.width === pic.width && cap.scale.picturePixelsPerImagePixel === 1 && typeof cap.dataBitDepth === 'number', `view_image ${label}: caption gives mode, size, scale 1, data bit depth ${cap.dataBitDepth}`)
    }
    check(fs.existsSync(tempDecoded) && fs.readdirSync(tempDecoded).some((f) => f.endsWith('.f32')), 'float B (no sidecar in the library) was decoded into the temp folder blotstudio-mcp-decoded, not into the library')
    // the set: the member id shows the combined picture
    {
      const r = await call('view_image', { imageId: fx.img.set700 }, 'view_image-set-combined', 'set member display')
      if (!r.isError && r.images[0]) {
        const pic = await decode(r.images[0])
        const app = await appSetRgba(copy.db, copy.root, fx.setId)
        const d = maxDiff(pic, app.rgba, app.width, app.height)
        const cap = (r.json as J).captions[0]
        check(pic.channels === 3 && d <= 1 && cap.imageSet?.id === fx.setId && cap.channels?.length === 2, `view_image set member: RGB, the combined set picture (2 channels, red + green), within ${d} of the app's blend`)
      }
    }
    // the wide image: scaled down to 1568
    {
      const r = await call('view_image', { imageId: fx.img.wide }, 'view_image-wide-scaled', 'wide display')
      if (!r.isError && r.images[0]) {
        const pic = await decode(r.images[0])
        const app = await appImageRgba(copy.db, copy.root, fx.img.wide)
        const grey = Uint8Array.from({ length: app.width * app.height }, (_, p) => app.rgba[p * 4])
        const small = areaAverageU16(grey, app.width, app.height, 1, pic.width, pic.height)
        let worst = 0
        for (let p = 0; p < small.length; p++) worst = Math.max(worst, Math.abs(small[p] - pic.data[p]))
        check(pic.width === 1568 && pic.height === Math.round(700 * (1568 / 2000)), `view_image wide (2000 x 700): ${pic.width} x ${pic.height} (long edge 1568)`)
        check(worst <= 1, `view_image wide: within ${worst} grey level(s) of the app's picture area-averaged to the same size`)
      }
    }
    // a region: zoomed at most 2 x, pixels from the right place
    {
      const r = await call('view_image', { imageId: fx.img.lamin, region: { x: 100, y: 50, w: 200, h: 100 } }, 'view_image-lamin-region', 'lamin region')
      if (!r.isError && r.images[0]) {
        const pic = await decode(r.images[0])
        const app = await appImageRgba(copy.db, copy.root, fx.img.lamin)
        let bad = 0
        for (let y = 0; y < pic.height; y++) for (let x = 0; x < pic.width; x++) if (Math.abs(pic.data[y * pic.width + x] - app.rgba[((50 + Math.floor(y / 2)) * app.width + 100 + Math.floor(x / 2)) * 4]) > 1) bad++
        const cap = (r.json as J).captions[0]
        check(pic.width === 400 && pic.height === 200 && cap.scale.picturePixelsPerImagePixel === 2, `region 200 x 100: enlarged 2 x (not more), ${pic.width} x ${pic.height}`)
        check(bad === 0, `region: every pixel is the app's pixel at (100 + x/2, 50 + y/2) within 1 grey level (${bad} off)`)
      }
    }
    // original mode: differs from display; its stretch is the app's 0.1 / 99.9 percentiles; % saturated given
    {
      const disp = await s.callRaw('view_image', { imageId: fx.img.lamin })
      const r = await call('view_image', { imageId: fx.img.lamin, mode: 'original' }, 'view_image-lamin-16bit-original', 'lamin original')
      if (!r.isError && r.images[0] && disp.images[0]) {
        const a = await decode(disp.images[0])
        const b = await decode(r.images[0])
        let sum = 0
        for (let p = 0; p < a.data.length; p++) sum += Math.abs(a.data[p] - b.data[p])
        const mean = sum / a.data.length
        const stats = await ensureImageStats(copy.db, copy.root, fx.img.lamin)
        const cap = (r.json as J).captions[0]
        check(mean > 5, `original differs from display when display settings are set (mean difference ${mean.toFixed(1)} grey levels)`)
        check(cap.stretch.from === stats.pct['0.1'] && cap.stretch.to === stats.pct['99.9'], `original stretch ${cap.stretch.from}..${cap.stretch.to} = the app's image_stats 0.1 / 99.9 percentiles (${stats.pct['0.1']}..${stats.pct['99.9']})`)
        check(typeof cap.saturatedPercent === 'number' && cap.dataBitDepth === 16 && cap.mode === 'original', `original caption: mode, 16-bit data, saturated ${cap.saturatedPercent}%`)
      }
    }
    // overlays: a pixel on each outline
    {
      const r = await call('view_image', { imageId: fx.images.actin, overlays: ['crops', 'mw', 'quant'] }, 'view_image-actin-overlays', 'actin overlays')
      if (!r.isError && r.images[0]) {
        const pic = await decode(r.images[0])
        const cap = (r.json as J).captions[0]
        check(pic.channels === 3 && near(pixel(pic, 300, 55), [0, 255, 255]) && near(pixel(pic, 579, 110), [0, 255, 255]), `crop outline cyan on the crop's top edge (300, 55) and right edge (579, 110): ${pixel(pic, 300, 55)} / ${pixel(pic, 579, 110)}`)
        check(near(pixel(pic, 10, 150), [255, 255, 255]), `MW mark: a white tick at the mark (10, 150): ${pixel(pic, 10, 150)}`)
        const labels = (cap.overlays as J[]).map((o) => `${o.label}:${o.kind}`)
        check(labels.includes('C1:crop') && labels.includes('M1:mwMark') && (cap.overlays as J[]).find((o) => o.label === 'M1')?.valueKda === 42, `caption maps every label: ${labels.join(', ')}`)
      }
      const q = await call('view_image', { imageId: fx.images.phospho, overlays: ['quant'] }, 'view_image-phospho-quant-overlay', 'phospho quant overlay')
      if (!q.isError && q.images[0]) {
        const pic = await decode(q.images[0])
        check(near(pixel(pic, 50, 78), [255, 255, 0]) && near(pixel(pic, 24, 34), [255, 0, 255]), `quant outlines: Signal 1 yellow at (50, 78) ${pixel(pic, 50, 78)}, Background magenta at (24, 34) ${pixel(pic, 24, 34)}`)
      }
    }

    // ---- view_crop: byte-equal to the app's Copy as Image
    for (const [label, cropId, imageId, shot] of [
      ['lamin 16-bit', fx.crop.lamin, fx.img.lamin, 'view_crop-lamin-16bit'],
      ['actin 8-bit', fx.crop.actin, fx.images.actin, 'view_crop-actin'],
      ['float B (no sidecar)', fx.crop.floatB, fx.img.floatB, 'view_crop-float-no-sidecar']
    ] as const) {
      const r = await call('view_crop', { cropId }, shot, `${label}`)
      if (r.isError || !r.images[0]) continue
      const image = getImage(copy.db, imageId)!
      const ann = copy.db.prepare('SELECT tool, geometry_json FROM annotations WHERE id = ?').get(cropId) as { tool: 'rectangle'; geometry_json: string }
      const expected = await rasterizeCropToPngBuffer(copy.root, await rasterSourceOf(copy.db, copy.root, image), ann)
      check(Buffer.compare(expected, r.images[0]) === 0, `view_crop ${label}: byte-equal to rasterizeCropToPngBuffer (${r.images[0].length} bytes)`)
    }
    {
      const r = await s.callRaw('view_crop', { cropId: fx.crop.lamin })
      const marks = ((r.json as J)?.captions?.[0]?.mwMarks ?? []) as J[]
      const byKda = new Map(marks.map((m) => [m.valueKda, m.cropPixel]))
      check(marks.length === 2 && byKda.get(75)?.y === 30 && byKda.get(50)?.y === 110 && byKda.get(75)?.x === -10, `view_crop caption: MW marks in crop pixels (75 kDa at y 30, 50 kDa at y 110, x -10 = left of the crop): ${JSON.stringify(marks.map((m) => [m.valueKda, m.cropPixel]))}`)
      check((r.json as J)?.captions?.[0]?.crop?.name?.userText !== undefined && (r.json as J)?.captions?.[0]?.dataBitDepth === 16, 'view_crop caption: crop name as userText, data bit depth 16')
    }

    // ---- view_folder: contact sheets
    {
      const top = await call('view_folder', {}, 'view_folder-top', 'top level')
      const j = top.json as J
      const tiles = (j?.captions?.[0]?.tiles ?? []) as J[]
      check(tiles.length === j?.totalTiles && tiles.length <= 16 && tiles[0]?.number === 1 && tiles.some((t) => t.kind === 'imageSet') && tiles.some((t) => t.kind === 'crop'), `view_folder top: ${tiles.length} numbered tiles (images, the set, crops), the caption maps number -> kind, id, name`)
      check(top.images[0] !== undefined && (await sharp(top.images[0]).metadata()).width === 1568, 'view_folder: the sheet is 1568 px wide (4 tiles of 392)')
      const p1 = await call('view_folder', { folderId: fx.folders.paper }, 'view_folder-paper-page1', 'Paper 1 page 1')
      const j1 = p1.json as J
      check(j1?.totalTiles === 18 && j1?.captions?.[0]?.tiles?.length === 16 && typeof j1?.nextCursor === 'string' && (j1?.notDrawn as J[])?.some((n) => n.kind === 'folder'), `view_folder Paper 1: 18 tiles, page 1 holds 16 + a cursor; the sub-folder is listed, not drawn`)
      const p2 = await call('view_folder', { folderId: fx.folders.paper, cursor: j1?.nextCursor }, 'view_folder-paper-page2', 'Paper 1 page 2')
      const j2 = p2.json as J
      check(j2?.captions?.[0]?.tiles?.length === 2 && j2?.captions?.[0]?.tiles?.[0]?.number === 17 && j2?.nextCursor === null, 'view_folder page 2: tiles 17-18, no cursor after it')
    }

    // ---- view_quantification: the saved table, exactly as get_quantification_table
    {
      const r = await call('view_quantification', { imageId: fx.images.phospho }, 'view_quantification-phospho', 'phospho')
      const table = (await s.call('get_quantification_table', { imageId: fx.images.phospho })).json as J
      const j = r.json as J
      delete table.library
      check(JSON.stringify(j?.table) === JSON.stringify(table), 'view_quantification: the caption carries the results table exactly as get_quantification_table returns it')
      const areas = (j?.captions?.[0]?.areas ?? []) as J[]
      check(areas.filter((a) => a.kind === 'quantSignal').length === 6 && areas.some((a) => a.label === 'BG') && areas.some((a) => a.label === '1' && a.entry === 1), `view_quantification: 6 Signal areas numbered by entry + BG: ${areas.map((a) => a.label).join(',')}`)
      if (r.images[0]) {
        const pic = await decode(r.images[0])
        check(near(pixel(pic, 50, 78), [255, 255, 0]) && near(pixel(pic, 24, 34), [255, 0, 255]), 'view_quantification: Signal outline yellow, Background magenta at their edges')
      }
    }

    // ---- get_profile: the app's own profile numbers, binned to <= 256 points
    for (const [label, regionId, shot] of [
      ['Phospho Signal 1', fx.regions.phosphoSignal1, 'get_profile-phospho-signal1'],
      ['Wide scan long area', fx.regions.wideSignal, 'get_profile-wide']
    ] as const) {
      const r = await call('get_profile', { regionId }, shot, label)
      const j = r.json as J
      const app = await getQuantProfiles(copy.db, copy.root, regionId)
      const along = binned(app.alongLength)
      const across = binned(app.acrossWidth)
      check(
        sameNumbers(j?.alongLength?.points ?? [], along.points) && sameNumbers(j?.acrossWidth?.points ?? [], across.points) && j?.alongLength?.binSize === along.binSize,
        `get_profile ${label}: numbers equal the app's getQuantProfiles (along ${app.alongLength.length} -> ${along.points.length} points, bin ${along.binSize}; across ${app.acrossWidth.length})`
      )
      check(r.images.length === 2 && (j?.alongLength?.points?.length ?? 999) <= 256, `get_profile ${label}: two line plots, <= 256 points each`)
      for (const png of r.images) {
        const m = await sharp(png).metadata()
        check(m.width === 800 && m.height === 400, `get_profile plot: 800 x 400 (${m.width} x ${m.height})`)
      }
    }

    check(readOnlyOk, `READ-ONLY over all ${readOnlyCalls} picture calls: total_changes() 0, the library byte-identical, decoded sidecar file times unchanged`)
    check(s.transportErrors.length === 0, 'no transport error (stdout held only JSON-RPC)', s.transportErrors.join(' | '))
    await s.close()
    check(treeDifferences(before, hashTree(fx.library)).length === 0 && !fs.existsSync(path.join(fx.library, 'assets', 'decoded', `${fx.img.floatB}.json`)), 'after the session: nothing new in the library (float B still has no sidecar there)')

    // ---- the 4-picture cap (structural, in the one result builder)
    {
      const png = Buffer.from([1, 2, 3])
      const res = pictureResult('lib', {}, [1, 2, 3, 4, 5].map((n) => ({ png, caption: `c${n}` })))
      const body = JSON.parse((res.content[0] as { text: string }).text) as J
      check(res.content.filter((c) => c.type === 'image').length === 4 && body.picturesLeftOut === 1, 'the result builder keeps at most 4 pictures and says how many were left out')
    }

    // ---- the temp decode cap: oldest first (a cap of one decoded copy; float B then float C)
    {
      const capTmp = path.join(root, 'cap-tmp')
      fs.mkdirSync(capTmp, { recursive: true })
      const one = 400 * 160 * 4 + 2000
      const s2 = await startServer({ userData: ud, env: { TEMP: capTmp, TMP: capTmp, BS_MCP_TEST_DECODED_CAP_BYTES: String(one) } })
      await s2.callRaw('view_image', { imageId: fx.img.floatB })
      const afterB = fs.readdirSync(path.join(capTmp, 'blotstudio-mcp-decoded')).filter((f) => f.endsWith('.f32'))
      await new Promise((r) => setTimeout(r, 50))
      const rc = await s2.callRaw('view_image', { imageId: fx.img.floatC })
      const afterC = fs.readdirSync(path.join(capTmp, 'blotstudio-mcp-decoded')).filter((f) => f.endsWith('.f32'))
      check(!rc.isError && afterB.length === 1 && afterC.length === 1 && afterC[0] !== afterB[0], `temp decode cap: with room for one copy, decoding C removed B's (the oldest) (${afterB.length} -> ${afterC.length} copy, a different one)`)
      await s2.close()
      check(treeDifferences(before, hashTree(fx.library)).length === 0, 'the cap test changed nothing in the library')
    }
    copy.db.close()

    // ---- qa-shots/232/index.md
    const lines = ['# Prompt 232 - what the AI assistant sees (picture tools on the synthetic fixture)', '', `Written by scripts/verify-mcp-visual.ts. Each PNG is exactly what the server returned.`, '', '| file | call | ms |', '|---|---|---|']
    for (const sh of shots) lines.push(`| ${sh.file} | ${sh.what.replace(/\|/g, '/')} | ${sh.ms} |`)
    fs.writeFileSync(path.join(SHOTS, 'index.md'), lines.join('\n') + '\n')
    check(shots.length >= 15, `${shots.length} pictures saved to qa-shots/232/ with index.md`)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-mcp-visual: all checks passed' : `verify-mcp-visual: ${failures} FAILED`)
  if (process.env['BS_VERIFY_LOG']) fs.writeFileSync(process.env['BS_VERIFY_LOG'], log.join('\n') + '\n')
  app.exit(failures === 0 ? 0 : 1)
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(main)
