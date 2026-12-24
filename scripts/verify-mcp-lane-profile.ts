// Prompt 264 (spec Rev 323 LP-1, KD-1, KD-2; 10D AI-14, AI-16) - lane profiles by figure panel and lane, with peaks and kDa, driven as a real MCP client drives
// them (SDK Client, Electron in node mode on the built out/main/mcp.js) on a SYNTHETIC library made here (test setup on a temp library, never a user's):
//  - `Lane blot light` (8-bit, bright bands on a dark ground): two quantification lanes (x 15..95 and 125..205, y 30..270); lane 1 bands at rows 80 and 200,
//    lane 2 a band at row 140; lane 1 has a noisy shoulder (row 84 raised by 25) that is not a peak (Prompt 271, B-4: prominence); a crop (x 0..220, y 20..280) with MW marks 250 / 100 / 50 / 25 kDa at y 40 / 100 / 160 / 240 (crop px 20 / 80 / 140 / 220);
//  - `Lane blot dark` (the same bands dark on white, Bands: Dark): the same lanes, crop and marks;
//  - `No lanes` (a crop with ONE MW mark, no regions); one figure per crop (the Blank figure, its panel R3C2).
//  Checks: get_profile by figure panel and lane: peaks at the band rows (crop px and fraction), width at half height, the kDa (log-linear between the marks), the rule
//  stated; the dark image read with its own polarity (the same peaks); a panel without lanes -> `No lanes are stored for this panel; ask by image region instead.`;
//  a lane the panel does not have -> refused; by regionId as before (plus peaks); estimate_kda by crop and by panel; one mark -> the needs-two text; view_crop,
//  the panel zoom and get_quantification_table add the kDa (KD-2); profiles off -> its turned-off text; the library byte-identical and total_changes() 0 after every call.
//   npm run build && npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-mcp-lane-profile.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { createAnnotation } from '../src/main/db/annotationRepository'
import { createMwMark } from '../src/main/db/mwMarkRepository'
import { createQuantRegion } from '../src/main/db/quantificationRepository'
import { createBlankPanel, insertCropIntoCell } from '../src/main/db/figurePanelRepository'
import { widthForCell } from '../src/shared/figureLayout'
import { flushAllUsage } from '../src/main/storage/cacheBudget'
import type { FigureCellRow } from '../src/shared/figurePanelTypes'
import { BUILT_SERVER, hashTree, startServer, stringsOutsideUserText, treeDifferences, writeSettings, type ServerSession } from './helpers/mcpHarness'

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
const NO_LANES = 'No lanes are stored for this panel; ask by image region instead.'
const NEEDS_TWO = 'Needs at least two MW marks with kDa values on this crop.'
const PROFILES_OFF = 'Quantification profiles are turned off in BlotStudio Settings > AI assistants.'
const W = 220
const H = 300
const LANES = [
  { x: 15, bands: [{ row: 80, sigma: 5, amp: 180 }, { row: 200, sigma: 7, amp: 120 }] },
  { x: 125, bands: [{ row: 140, sigma: 6, amp: 200 }] }
]
const MARKS: Array<[number, number]> = [[250, 40], [100, 100], [50, 160], [25, 240]] // kDa, image y (crop top at y 20)
const CROP_TOP = 20
const SHOULDER_ROW = 84
const CROP_H = 260

// the log-linear estimate from the marks in crop px (the expected numbers)
function kdaAt(cropPx: number): number {
  const m = MARKS.map(([k, y]) => ({ k, h: y - CROP_TOP }))
  let i = 0
  while (i < m.length - 2 && cropPx > m[i + 1].h) i++
  const t = (cropPx - m[i].h) / (m[i + 1].h - m[i].h)
  return 10 ** (Math.log10(m[i].k) + t * (Math.log10(m[i + 1].k) - Math.log10(m[i].k)))
}

function bandValue(x: number, y: number): number {
  for (const lane of LANES) {
    if (x < lane.x || x >= lane.x + 80) continue
    // Prompt 271 (B-4): a noisy shoulder on lane 1's first band: row 84 raised by 25 (a local maximum far above the background, but only ~5 above row 83)
    return lane.bands.reduce((s, b) => s + b.amp * Math.exp(-((y - b.row) ** 2) / (2 * b.sigma * b.sigma)), 0) + (lane.x === 15 && y === SHOULDER_ROW ? 25 : 0)
  }
  return 0
}

async function writePng(file: string, value: (x: number, y: number) => number): Promise<void> {
  const px = Buffer.alloc(W * H)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) px[y * W + x] = Math.max(0, Math.min(255, Math.round(value(x, y))))
  await sharp(px, { raw: { width: W, height: H, channels: 1 } }).toColourspace('b-w').png().toFile(file)
}

interface Lib {
  library: string
  images: { light: string; dark: string; none: string }
  crops: { light: string; dark: string; none: string }
  figures: { light: string; dark: string; none: string }
  lightRegions: string[]
}

async function buildLibrary(root: string): Promise<Lib> {
  const library = path.join(root, 'Lane library')
  const src = path.join(root, 'src')
  fs.mkdirSync(library, { recursive: true })
  fs.mkdirSync(src, { recursive: true })
  await writePng(path.join(src, 'Lane blot light.png'), (x, y) => 20 + bandValue(x, y))
  await writePng(path.join(src, 'Lane blot dark.png'), (x, y) => 235 - bandValue(x, y))
  await writePng(path.join(src, 'No lanes.png'), (x, y) => 30 + (x % 50) + y * 0.1)
  const db = openOrCreateProjectDatabase(library)
  try {
    const importOne = async (name: string): Promise<string> => {
      const file = path.join(src, name)
      const r = await commitImport(db, library, [{ path: file, fileSizeBytes: fs.statSync(file).size, hash: await sha256Stream(file), mimeType: 'image/png' }], null)
      if (r.importedCount !== 1) throw new Error(`import failed: ${name}`)
      return r.imageIds[0]
    }
    const images = { light: await importOne('Lane blot light.png'), dark: await importOne('Lane blot dark.png'), none: await importOne('No lanes.png') }
    db.prepare('UPDATE images SET quant_inverted = 1 WHERE id = ?').run(images.dark) // Bands: Dark
    const crop = (imageId: string): string => createAnnotation(db, { imageId, tool: 'rectangle', geometry: { x: 0, y: CROP_TOP, width: W, height: CROP_H, rotationDeg: 0 } }).id
    const crops = { light: crop(images.light), dark: crop(images.dark), none: crop(images.none) }
    for (const id of [images.light, images.dark]) for (const [kda, y] of MARKS) createMwMark(db, { imageId: id, position: { x: 5, y }, valueKda: kda })
    createMwMark(db, { imageId: images.none, position: { x: 5, y: 100 }, valueKda: 100 })
    const lightRegions: string[] = []
    for (const id of [images.light, images.dark])
      for (const lane of LANES) {
        const r = createQuantRegion(db, { imageId: id, role: 'signal', tool: 'rectangle', geometry: { x: lane.x, y: 30, width: 80, height: 240, rotationDeg: 0 } }).region.id
        if (id === images.light) lightRegions.push(r)
      }
    const figure = (title: string, cropId: string): string => {
      const fig = createBlankPanel(db, { parentId: null, title, numLanes: 2, notes: '', tagNames: [] }).id
      const cell = db.prepare('SELECT c.* FROM figure_cells c JOIN figure_rows r ON r.id = c.row_id WHERE r.panel_id = ? AND r.row_order = 2 AND c.column_start = 1').get(fig) as FigureCellRow
      const widths = JSON.parse((db.prepare('SELECT column_widths_json AS w FROM figure_panels WHERE id = ?').get(fig) as { w: string }).w) as number[]
      insertCropIntoCell(db, cell.id, cropId, widthForCell(cell, widths, 0))
      return fig
    }
    const figures = { light: figure('Lanes light', crops.light), dark: figure('Lanes dark', crops.dark), none: figure('No lanes figure', crops.none) }
    return { library, images, crops, figures, lightRegions }
  } finally {
    db.close()
    fs.rmSync(src, { recursive: true, force: true })
    await new Promise((r) => setTimeout(r, 400))
    await flushAllUsage()
  }
}

const EXPECT_LANE1 = [80.5 - CROP_TOP, 200.5 - CROP_TOP] // pixel-centre rows of the bands, in crop px
const EXPECT_LANE2 = [140.5 - CROP_TOP]

function peaksMatch(peaks: J[], want: number[], sigmas: number[]): string | null {
  if (peaks.length !== want.length) return `${peaks.length} peaks, want ${want.length}: ${JSON.stringify(peaks)}`
  for (let i = 0; i < want.length; i++) {
    const p = peaks[i]
    if (Math.abs(p.cropPx - want[i]) > 1) return `peak ${i + 1} at ${p.cropPx} crop px, want ${want[i]}`
    if (Math.abs(p.heightFraction - p.cropPx / CROP_H) > 0.005) return `peak ${i + 1} fraction ${p.heightFraction}`
    if (Math.abs(p.estimatedKda - kdaAt(p.cropPx)) > 0.01 * kdaAt(p.cropPx) || Math.abs(p.estimatedKda - kdaAt(want[i])) > 0.03 * kdaAt(want[i])) return `peak ${i + 1} kDa ${p.estimatedKda}, want ${kdaAt(want[i]).toFixed(2)}`
    if (Math.abs(p.widthAtHalfHeightCropPx - 2.3548 * sigmas[i]) > 1.5) return `peak ${i + 1} width ${p.widthAtHalfHeightCropPx}, want ${(2.3548 * sigmas[i]).toFixed(2)}`
    if (!Array.isArray(p.between) || p.between.length !== 2) return `peak ${i + 1} has no marks it lies between`
  }
  return null
}

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `${process.env['BS_TEMP_PREFIX'] ?? 'bs'}-mcp-lanes-`))
  try {
    check(fs.existsSync(BUILT_SERVER), 'out/main/mcp.js exists (npm run build)')
    const fx = await buildLibrary(root)
    const ud = path.join(root, 'ud-mcp')
    const settings = (allow: Record<string, boolean>): void => writeSettings(ud, { lastOpenedLibraryPath: fx.library, aiAccessEnabled: true, aiAllow: allow })
    const baseline = hashTree(fx.library)
    let calls = 0
    const notReadOnly: string[] = []
    const leaks: string[] = []
    const call = async (s: ServerSession, name: string, args: Record<string, unknown>): Promise<Awaited<ReturnType<ServerSession['callRaw']>>> => {
      const r = await s.callRaw(name, args)
      calls++
      const diffs = treeDifferences(baseline, hashTree(fx.library))
      const changes = await s.lastTotalChanges()
      if (diffs.length > 0 || (changes !== 0 && changes !== null)) notReadOnly.push(`${name}: ${diffs.join(', ')} total_changes ${changes}`)
      for (const t of [...stringsOutsideUserText(r.json), ...r.captions, ...r.content.filter((c) => c.type === 'text').map((c) => c.text ?? '')]) if (t.includes(root)) leaks.push(`${name}: ${t.slice(0, 120)}`)
      return r
    }

    settings({ images: true, overlays: true })
    let s = await startServer({ userData: ud })
    try {
      const off = await call(s, 'get_profile', { figureId: fx.figures.light, panel: 'R3C2', lane: 1 })
      check(off.isError && off.content[0]?.text === PROFILES_OFF, 'profiles off: get_profile by panel says so', off.content[0]?.text ?? '')

      // KD-1 estimate_kda (a text tool)
      const e = await call(s, 'estimate_kda', { cropId: fx.crops.light, heightsPx: [50, 110, 180, 0] })
      const est = ((e.json as J)?.estimates ?? []) as J[]
      check(!e.isError && ((e.json as J)?.marks ?? []).length === 4 && est.length === 4, 'estimate_kda by crop: four marks, four estimates', e.isError ? (e.content[0]?.text ?? '') : '')
      check(
        est.length === 4 && Math.abs(est[0].estimatedKda - 158.1) < 0.1 && Math.abs(est[1].estimatedKda - 70.71) < 0.01 && Math.abs(est[2].estimatedKda - 35.36) < 0.01 && !est[0].flag && est[3].flag === 'outside the marker range (less reliable)',
        'estimate_kda: 158.1 / 70.71 / 35.36 kDa half-way between the marks (log-linear); 0 px flagged outside the range',
        JSON.stringify(est.map((x) => [x.estimatedKda, x.flag ?? '']))
      )
      log.push(`    (example estimate_kda) ${JSON.stringify(est[0])}`)
      const ef = await call(s, 'estimate_kda', { figureId: fx.figures.light, panel: 'R3C2', heightFractions: [50 / CROP_H] })
      const ef0 = (((ef.json as J)?.estimates ?? []) as J[])[0]
      check(!ef.isError && (ef.json as J)?.panelRef === 'R3C2' && Math.abs((ef.json as J)?.heightPx - CROP_H) < 1 && ef0 && Math.abs(ef0.estimatedKda - 158.1) < 1, 'estimate_kda by figure panel and fraction: the same kDa through the panel frame', JSON.stringify(ef.json ?? ef.content[0]?.text).slice(0, 300))
      const one = await call(s, 'estimate_kda', { cropId: fx.crops.none, heightsPx: [10] })
      check(one.isError && one.content[0]?.text === NEEDS_TWO, 'a crop with one MW mark: the needs-two text', one.content[0]?.text ?? '')
      const both = await call(s, 'estimate_kda', { cropId: fx.crops.light, heightsPx: [1], heightFractions: [0.1] })
      check(both.isError, 'heightsPx and heightFractions together are refused')

      // KD-2: view_crop and the panel zoom give the kDa scale; the quantification table the kDa at each region's centre
      const vc = await call(s, 'view_crop', { cropId: fx.crops.light })
      const scale = (((vc.json as J)?.captions ?? [])[0] as J | undefined)?.kdaScale as J | undefined
      const mw = (((vc.json as J)?.captions ?? [])[0] as J | undefined)?.mwMarks as J[] | undefined
      check(!vc.isError && Array.isArray(mw) && mw.length === 4 && scale?.at?.length === 11 && scale.marksUsed.length === 4 && Math.abs(scale.at[5].estimatedKda - kdaAt(130)) < 0.01 * kdaAt(130), 'view_crop: mwMarks unchanged, plus kdaScale (11 heights; half-way down = the estimate at 130 px)', JSON.stringify(scale).slice(0, 300))
      const vcNone = await call(s, 'view_crop', { cropId: fx.crops.none })
      check(!vcNone.isError && (((vcNone.json as J)?.captions ?? [])[0] as J)?.kdaScale === undefined, 'view_crop of a crop with one mark: no kdaScale (nothing added)')
      const pz = await call(s, 'view_figure', { figureId: fx.figures.light, panel: 'R3C2' })
      const pcap = (((pz.json as J)?.captions ?? [])[0] ?? {}) as J
      check(!pz.isError && pcap.kdaScale?.at?.length === 11 && Math.abs(pcap.kdaScale.at[0].yPicturePx - pcap.panelInPicture.top) < 0.01 && (pcap.mwTicks ?? []).length === 4, 'panel zoom: mwTicks unchanged, plus kdaScale in picture px', JSON.stringify(pcap.kdaScale).slice(0, 200))
    } finally {
      await s.close()
    }

    settings({ profiles: true })
    s = await startServer({ userData: ud })
    try {
      const q = await call(s, 'get_quantification_table', { imageId: fx.images.light })
      const rk = ((q.json as J)?.regionKda ?? []) as J[]
      check(!q.isError && rk.length === 2 && rk.every((r) => Math.abs(r.heightPx - 130) < 0.01 && Math.abs(r.estimatedKda - kdaAt(130)) < 0.01 * kdaAt(130)) && Array.isArray((q.json as J)?.rows), 'get_quantification_table: rows as before, plus regionKda (each lane centre at 130 crop px with its kDa)', JSON.stringify(rk).slice(0, 300))

      const l1 = await call(s, 'get_profile', { figureId: fx.figures.light, panel: 'R3C2', lane: 1 })
      const b1 = (l1.json ?? {}) as J
      const p1 = (b1.peaks?.peaks ?? []) as J[]
      check(!l1.isError && l1.images.length === 2 && b1.region?.id === fx.lightRegions[0] && b1.panel?.lane === 1 && b1.alongLength?.points?.length > 0 && b1.acrossWidth?.points?.length === 240, 'get_profile by panel R3C2 lane 1: lane 1\'s region, both profiles (at most 256 points) and both plots, as by regionId', l1.isError ? (l1.content[0]?.text ?? '') : JSON.stringify(b1.panel))
      check(b1.peaks?.profile === 'acrossWidth' && /lowest 10 %/.test(b1.peaks?.rule ?? '') && /prominence/.test(b1.peaks?.rule ?? '') && /5 %/.test(b1.peaks?.rule ?? '') && /3 points apart/.test(b1.peaks?.rule ?? ''), 'peaks: from the profile that runs down the lane; the rule is stated in the result', JSON.stringify({ profile: b1.peaks?.profile, rule: b1.peaks?.rule }))
      // B-4: the shoulder row is a local maximum of the returned points, yet not a peak (prominence); the two real bands are
      const ap = (b1.acrossWidth?.points ?? []) as number[]
      const k = SHOULDER_ROW - 30
      check(ap.length === 240 && ap[k] > ap[k - 1] && ap[k] > ap[k + 1] && ap[k] - (b1.peaks?.background ?? 0) > 0.05 * (b1.peaks?.range ?? 0), 'lane 1 has a noisy shoulder: a local maximum well above the background (the old rule counted it)', JSON.stringify(ap.slice(k - 2, k + 3)))
      check(p1.every((p) => typeof p.prominence === 'number' && p.prominence >= 0.05 * (b1.peaks?.range ?? 0)), 'each peak gives its prominence (at least 5 % of the range)', JSON.stringify(p1.map((p) => p.prominence)))
      const m1 = peaksMatch(p1, EXPECT_LANE1, [5, 7])
      check(m1 === null, 'lane 1: two peaks at the band rows (60.5 and 180.5 crop px), fraction, width at half height, and the kDa between the marks', m1 ?? '')
      log.push(`    (example peak) ${JSON.stringify(p1[0])}`)
      const l2 = await call(s, 'get_profile', { figureId: fx.figures.light, panel: fx.crops.light, lane: 2 })
      const m2 = peaksMatch(((l2.json as J)?.peaks?.peaks ?? []) as J[], EXPECT_LANE2, [6])
      check(!l2.isError && m2 === null, 'lane 2 (panel given as crop id): one peak at 120.5 crop px with its kDa', m2 ?? l2.content[0]?.text ?? '')
      const d1 = await call(s, 'get_profile', { figureId: fx.figures.dark, panel: 'R3C2', lane: 1 })
      const md = peaksMatch(((d1.json as J)?.peaks?.peaks ?? []) as J[], EXPECT_LANE1, [5, 7])
      check(!d1.isError && md === null && /inverted/.test((d1.json as J)?.units ?? ''), 'Bands: Dark image: read with its own polarity (inverted), the same two peaks', md ?? JSON.stringify((d1.json as J)?.units))
      const none = await call(s, 'get_profile', { figureId: fx.figures.none, panel: 'R3C2', lane: 1 })
      check(none.isError && none.content[0]?.text === NO_LANES, 'a panel without stored lanes: the no-lanes text', none.content[0]?.text ?? '')
      const l3 = await call(s, 'get_profile', { figureId: fx.figures.light, panel: 'R3C2', lane: 3 })
      check(l3.isError && /no lane 3/.test(l3.content[0]?.text ?? '') && /1, 2/.test(l3.content[0]?.text ?? ''), 'a lane the panel does not have: refused, naming its lanes', l3.content[0]?.text ?? '')
      const mixed = await call(s, 'get_profile', { regionId: fx.lightRegions[0], figureId: fx.figures.light, panel: 'R3C2', lane: 1 })
      check(mixed.isError, 'regionId together with a panel is refused')
      const byRegion = await call(s, 'get_profile', { regionId: fx.lightRegions[1] })
      const rp = ((byRegion.json as J)?.peaks?.peaks ?? []) as J[]
      check(!byRegion.isError && byRegion.images.length === 2 && rp.length === 1 && Math.abs(rp[0].profilePositionPx - (140.5 - 30)) <= 1 && rp[0].cropPx === undefined, 'by regionId as before, plus peaks in profile px (no crop position or kDa)', JSON.stringify(rp))
    } finally {
      await s.close()
    }
    check(leaks.length === 0, 'privacy: no absolute path of the test folder in any result', leaks.join(' | '))
    check(calls >= 15 && notReadOnly.length === 0, `read-only proof (AI-14): the library folder byte-identical and total_changes() 0 after each of ${calls} calls`, notReadOnly.join('; '))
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
  console.log(failures === 0 ? 'verify-mcp-lane-profile: all checks passed' : `verify-mcp-lane-profile: ${failures} FAILED`)
  if (process.env['BS_VERIFY_LOG']) fs.writeFileSync(process.env['BS_VERIFY_LOG'], log.join('\n') + '\n')
  app.exit(failures === 0 ? 0 : 1)
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(main)
