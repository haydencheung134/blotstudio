// Prompt 263 (spec Rev 323 FL-2, FL-3; 10D AI-16, AI-17, AI-21, AI-14) - view_figure's `panel` and `region`, driven as a real MCP client drives them (SDK Client,
// Electron in node mode on the built out/main/mcp.js) on the SYNTHETIC figure of helpers/mcpFigureFixture:
//  - panel by panelRef (R3C2, the Phospho panel: 560 x 110 source px -> enlarged 2 x, the limit) and by crop id (the Lamin panel: 800 x 140 -> 1568 px wide, under 2 x):
//    one 8-bit RGB PNG, no alpha, at most 1568 px; the panel placed where the caption says; lane numbers 1..6 drawn above (only the stored lanes) at the caption's x;
//    kDa ticks 75 / 50 drawn at the left at the caption's y; the Lamin panel has no lanes (`not stored`, nothing drawn above); the caption line explains the numbers;
//  - permissions: panel needs `Images, as you see them` (off -> its turned-off text; `Figures and charts` alone is not enough); with Images only, the BARE panel
//    (Prompt 271, B-1: no lane numbers, no kDa ticks, 12 px margins) and the text `Lane numbers and kDa ticks need the "Crops, MW marks and regions" permission.`;
//  - region: from the LARGE saved picture (4000 x 2000, written as the app writes it): the right half is all blue, at 1568 px; a saved picture without a large one ->
//    cut from the standard picture (said in the caption); an edited figure -> `older` and the older text; Figures and charts off -> refused; panel + region refused;
//  - the library folder byte-identical and total_changes() 0 after every call; nothing written in the library.
//   npm run build && npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-mcp-panel-zoom.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import sharp from 'sharp'
import { BUILT_SERVER, hashTree, startServer, stringsOutsideUserText, treeDifferences, writeSettings, type ServerSession } from './helpers/mcpHarness'
import { buildFigureFixture } from './helpers/mcpFigureFixture'
import { currentFigureFingerprint } from '../src/main/aiFigurePictures/fingerprintRows'
import { picturePaths } from '../src/main/aiFigurePictures/pictureFiles'
import { writeFigurePicture } from '../src/main/aiFigurePictures/pictureWriter'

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
const OFF = {
  images: 'Images are turned off in BlotStudio Settings > AI assistants.',
  overlays: 'Crops, MW marks and regions on images are turned off in BlotStudio Settings > AI assistants.',
  figures: 'Figures and charts are turned off in BlotStudio Settings > AI assistants.'
}
const BARE = 'Lane numbers and kDa ticks need the "Crops, MW marks and regions" permission.'
const OLDER ="This picture is older than the figure's last change; open the figure in BlotStudio to refresh it."

function fingerprintOf(library: string, figureId: string): string {
  const db = new Database(path.join(library, 'project.sqlite'), { readonly: true, fileMustExist: true })
  try {
    return currentFigureFingerprint(db, figureId) ?? ''
  } finally {
    db.close()
  }
}

// a dark pixel (any channel below 100) in a small box of an RGB raw picture
async function darkIn(png: Buffer, x0: number, y0: number, x1: number, y1: number): Promise<boolean> {
  const { data, info } = await sharp(png).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true })
  for (let y = Math.max(0, Math.floor(y0)); y < Math.min(info.height, Math.ceil(y1)); y++)
    for (let x = Math.max(0, Math.floor(x0)); x < Math.min(info.width, Math.ceil(x1)); x++) {
      const i = (y * info.width + x) * info.channels
      if (data[i] < 100 && data[i + 1] < 100 && data[i + 2] < 100) return true
    }
  return false
}

async function meanRgb(png: Buffer): Promise<number[]> {
  const st = await sharp(png).stats()
  return st.channels.slice(0, 3).map((c) => Math.round(c.mean))
}

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `${process.env['BS_TEMP_PREFIX'] ?? 'bs'}-mcp-zoom-`))
  try {
    check(fs.existsSync(BUILT_SERVER), 'out/main/mcp.js exists (npm run build)')
    const fx = await buildFigureFixture(root)
    const fig = fx.layoutFigure
    const ud = path.join(root, 'ud-mcp')
    const settings = (allow: Record<string, boolean>): void => writeSettings(ud, { lastOpenedLibraryPath: fx.library, aiAccessEnabled: true, aiAllow: allow })
    const baseline = hashTree(fx.library)
    let calls = 0
    const notReadOnly: string[] = []
    const readOnly = async (s: ServerSession, what: string): Promise<void> => {
      calls++
      const diffs = treeDifferences(baseline, hashTree(fx.library))
      const changes = await s.lastTotalChanges()
      if (diffs.length > 0 || (changes !== 0 && changes !== null)) notReadOnly.push(`${what}: ${diffs.join(', ')} total_changes ${changes}`)
    }

    // ---- permissions
    settings({ figures: true })
    let s = await startServer({ userData: ud })
    try {
      const r = await s.callRaw('view_figure', { figureId: fig, panel: 'R3C2' })
      await readOnly(s, 'panel without images')
      check(r.isError && r.images.length === 0 && r.content[0]?.text === OFF.images, '`Figures and charts` alone: a panel needs Images, as you see them (its turned-off text)', r.content[0]?.text ?? '')
    } finally {
      await s.close()
    }
    settings({ images: true })
    s = await startServer({ userData: ud })
    try {
      // Prompt 271 (B-1): only Images ticked -> the bare panel (no lane numbers, no kDa ticks), and the text says what they need
      const r = await s.callRaw('view_figure', { figureId: fig, panel: 'R3C2' })
      await readOnly(s, 'panel without overlays')
      const capR = ((r.json as J)?.captions ?? [])[0] as J | undefined
      const placeR = capR?.panelInPicture as J | undefined
      const metaR = r.images[0] ? await sharp(r.images[0]).metadata() : null
      check(!r.isError && r.images.length === 1 && capR?.note === BARE && (r.captions[0] ?? '').includes(BARE), 'Images on, marks off: the bare panel is returned, its text says lanes and kDa ticks need the permission', (r.content[0]?.text ?? '').slice(0, 300))
      check(capR?.lanes === undefined && capR?.mwTicks === undefined && capR?.kdaScale === undefined && placeR?.left === 12 && placeR?.top === 12 && metaR?.width === 12 + (placeR?.width ?? 0) + 12, 'bare panel: no lanes, MW ticks or kdaScale in the caption; 12 px margins only', JSON.stringify({ place: placeR, w: metaR?.width }))
      check(r.images[0] !== undefined && !(await darkIn(r.images[0], 0, 0, metaR?.width ?? 0, (placeR?.top ?? 12) - 2)), 'bare panel: nothing drawn above it (no lane numbers)')
      const b2 = await s.callRaw('view_figure', { figureId: fig, panel: fx.crop.lamin })
      await readOnly(s, 'bare panel with marks')
      const capB2 = ((b2.json as J)?.captions ?? [])[0] as J | undefined
      const placeB2 = capB2?.panelInPicture as J | undefined
      check(!b2.isError && capB2?.mwTicks === undefined && b2.images[0] !== undefined && !(await darkIn(b2.images[0], 0, (placeB2?.top ?? 12) + 2, (placeB2?.left ?? 12) - 2, (placeB2?.top ?? 12) + (placeB2?.height ?? 0) - 2)), 'bare panel of a crop with MW marks: no kDa ticks drawn at its left', JSON.stringify(capB2?.mwTicks))
      const reg = await s.callRaw('view_figure', { figureId: fig, region: { x: 0, y: 0, w: 0.5, h: 0.5 } })
      await readOnly(s, 'region without figures')
      check(reg.isError && reg.content[0]?.text === OFF.figures, 'region needs Figures and charts (its turned-off text)', reg.content[0]?.text ?? '')
    } finally {
      await s.close()
    }

    // ---- panel zoom
    settings({ images: true, overlays: true })
    s = await startServer({ userData: ud })
    try {
      const a = await s.callRaw('view_figure', { figureId: fig, panel: 'R3C2' })
      await readOnly(s, 'panel R3C2')
      const cap = ((a.json as J)?.captions ?? [])[0] as J | undefined
      const meta = a.images[0] ? await sharp(a.images[0]).metadata() : null
      log.push(`    (example caption line) ${a.captions[0] ?? ''}`)
      check(!a.isError && a.images.length === 1 && meta?.format === 'png' && meta.channels === 3 && !meta.hasAlpha && meta.depth === 'uchar' && (meta.width ?? 0) <= 1568 && (meta.height ?? 0) <= 1568, 'panel R3C2: one 8-bit RGB PNG, no alpha, at most 1568 px', JSON.stringify(meta && { w: meta.width, h: meta.height, c: meta.channels }) + (a.isError ? ` ${a.content[0]?.text}` : ''))
      const place = cap?.panelInPicture as J | undefined
      check(cap?.panelRef === 'R3C2' && cap?.crop?.id === fx.crops.phospho && cap?.panelOnSource?.drawnPx?.width === 560 && cap?.panelOnSource?.drawnPx?.height === 110 && place?.width === 1120 && place?.height === 220 && cap?.scale?.picturePxPerSourcePx === 2, 'panel R3C2: the Phospho crop (560 x 110 source px) enlarged 2 x (the limit), placed as the caption says', JSON.stringify({ ref: cap?.panelRef, on: cap?.panelOnSource, place, scale: cap?.scale }))
      check(meta?.width === place?.left + place?.width + 12 && meta?.height === place?.top + place?.height + 12, 'the picture is the panel plus its margins (kDa ticks left, lane numbers above)')
      const lanes = (cap?.lanes ?? []) as J[]
      check(Array.isArray(lanes) && lanes.length === 6 && lanes.every((l, i) => l.number === i + 1), 'caption: the 6 stored lanes, numbered 1..6', JSON.stringify(lanes).slice(0, 300))
      let drawn = Array.isArray(lanes) && lanes.length === 6
      for (const l of Array.isArray(lanes) ? lanes : []) drawn = drawn && (await darkIn(a.images[0], l.xPicturePx - 6, 2, l.xPicturePx + 6, place!.top))
      check(drawn, 'the lane numbers are drawn above the panel at the caption\'s x positions')
      check(!(await darkIn(a.images[0], 0, place!.top + 5, place!.left - 3, place!.top + place!.height - 5)), 'no kDa tick at the left of panel A (it has no MW mark)')
      // Prompt 333 (LD-10): marks can be bp / nt too, so the sentence says which unit a number has; Prompt 335 (UN-7): it also says that a kb number in the JSON is in bp
      check((cap?.mwTicks ?? []).length === 0 && /Numbers ABOVE the panel are the stored quantification lanes/.test(cap?.numbers ?? '') && /Numbers at the LEFT are MW marks \(a bare number is kDa; bp, kb and nt are written out; in this JSON the number of a kb mark is in bp\)/.test(cap?.numbers ?? ''), 'the caption explains every number')
      check(/quantification lanes 1, 2, 3, 4, 5, 6/.test(a.captions[0] ?? '') && /Numbers at its left: none/.test(a.captions[0] ?? ''), 'the caption line names the lanes and says there are no kDa ticks', a.captions[0] ?? '')
      const leaks = stringsOutsideUserText(a.json).filter((t) => /SENTINEL/.test(t) || t.includes(root))
      check(leaks.length === 0 && !/SENTINEL/.test(a.captions[0] ?? ''), 'privacy: no sentinel or path outside userText, none in the caption line', leaks.join(' | '))

      const b = await s.callRaw('view_figure', { figureId: fig, panel: fx.crop.lamin })
      await readOnly(s, 'panel by crop id')
      const capB = ((b.json as J)?.captions ?? [])[0] as J | undefined
      const metaB = b.images[0] ? await sharp(b.images[0]).metadata() : null
      const placeB = capB?.panelInPicture as J | undefined
      check(!b.isError && capB?.panelRef === 'R5C2' && metaB?.width === 1568 && placeB?.width === 1460 && capB?.scale?.picturePxPerSourcePx === 1.825 && capB?.panelOnSource?.drawnPx?.width === 800, 'panel by crop id (Lamin, 800 x 140): 1568 px wide, enlarged 1.825 x (under 2 x)', JSON.stringify({ ref: capB?.panelRef, w: metaB?.width, place: placeB, scale: capB?.scale }) + (b.isError ? ` ${b.content[0]?.text}` : ''))
      const ticks = (capB?.mwTicks ?? []) as J[]
      const yWant = [30 / 140, 110 / 140].map((f) => (placeB?.top ?? 0) + f * (placeB?.height ?? 0))
      check(ticks.length === 2 && ticks[0].valueKda === 75 && ticks[1].valueKda === 50 && Math.abs(ticks[0].yPicturePx - yWant[0]) < 1 && Math.abs(ticks[1].yPicturePx - yWant[1]) < 1, 'caption: kDa ticks 75 and 50 at their heights', JSON.stringify(ticks))
      let tickDrawn = ticks.length === 2
      for (const t of ticks) tickDrawn = tickDrawn && (await darkIn(b.images[0], placeB!.left - 12, t.yPicturePx - 1, placeB!.left - 3, t.yPicturePx + 2))
      check(tickDrawn, 'the kDa ticks are drawn at the left of the panel at the caption\'s y')
      check(capB?.lanes === 'not stored' && /no lanes stored/.test(b.captions[0] ?? '') && !(await darkIn(b.images[0], placeB!.left + 2, 0, placeB!.left + placeB!.width - 2, placeB!.top - 2)), 'Lamin: no stored lanes -> `not stored`, nothing drawn above the panel', JSON.stringify(capB?.lanes))
      check(/MW marks in kDa \(75, 50\)/.test(b.captions[0] ?? ''), 'the caption line names the kDa ticks', b.captions[0] ?? '')

      // look at them: BS_PANEL_ZOOM_SAVE=<folder> keeps the two panel pictures there
      const keep = process.env['BS_PANEL_ZOOM_SAVE']
      if (keep && a.images[0] && b.images[0]) {
        fs.mkdirSync(keep, { recursive: true })
        fs.writeFileSync(path.join(keep, 'panel-R3C2.png'), a.images[0])
        fs.writeFileSync(path.join(keep, 'panel-R5C2.png'), b.images[0])
      }
      const none = await s.callRaw('view_figure', { figureId: fig, panel: 'R1C1' })
      await readOnly(s, 'panel at a text cell')
      check(none.isError && /no blot panel/.test(none.content[0]?.text ?? ''), 'a cell without a crop is refused', none.content[0]?.text ?? '')
      const both = await s.callRaw('view_figure', { figureId: fig, panel: 'R3C2', region: { x: 0, y: 0, w: 1, h: 1 } })
      await readOnly(s, 'panel + region')
      check(both.isError && /at most one of region and panel/.test(both.content[0]?.text ?? ''), 'panel and region together are refused', both.content[0]?.text ?? '')
    } finally {
      await s.close()
    }

    // ---- region on the large saved picture (written as the app writes it)
    const standard = await sharp({ create: { width: 1568, height: 784, channels: 4, background: '#888888' } }).png().toBuffer()
    const left = await sharp({ create: { width: 2000, height: 2000, channels: 4, background: '#ff0000' } }).png().toBuffer()
    const large = await sharp({ create: { width: 4000, height: 2000, channels: 4, background: '#0000ff' } }).composite([{ input: left, left: 0, top: 0 }]).png().toBuffer()
    const saveMeta = { figureId: fig, fingerprint: fingerprintOf(fx.library, fig), savedAt: '2026-12-20T11:00:00.000Z', width: 1568, height: 784, scale: 2, figureName: 'Figure 4 - Layout' }
    writeFigurePicture(ud, fx.library, { ...saveMeta, large: { width: 4000, height: 2000, scale: 6 } }, standard, large)
    check(fs.existsSync(picturePaths(ud, fx.library, fig).large), 'the large picture is saved beside the standard one (user-data folder, never the library)')
    settings({ figures: true })
    s = await startServer({ userData: ud })
    try {
      const r = await s.callRaw('view_figure', { figureId: fig, region: { x: 0.5, y: 0, w: 0.5, h: 1 } })
      await readOnly(s, 'region (large)')
      const cap = ((r.json as J)?.captions ?? [])[0] as J | undefined
      const meta = r.images[0] ? await sharp(r.images[0]).metadata() : null
      const rgb = r.images[0] ? await meanRgb(r.images[0]) : []
      check(!r.isError && meta?.width === 1568 && meta?.height === 1568 && meta.channels === 3 && !meta.hasAlpha && rgb[0] < 5 && rgb[2] > 250, 'region: the right half of the LARGE picture (2000 x 2000 px, all blue) at 1568 px', JSON.stringify({ w: meta?.width, h: meta?.height, rgb }) + (r.isError ? ` ${r.content[0]?.text}` : ''))
      check(cap?.status === 'current' && /large/.test(cap?.fromPicture?.kind ?? '') && cap?.fromPicture?.width === 4000 && cap?.fromPixels?.left === 2000 && cap?.fromPixels?.width === 2000, 'region caption: current, cut from the large 4000 x 2000 picture at x 2000..4000', JSON.stringify(cap).slice(0, 400))
      const small = await s.callRaw('view_figure', { figureId: fig, region: { x: 0.25, y: 0.25, w: 0.01, h: 0.01 } })
      await readOnly(s, 'region (small)')
      const metaS = small.images[0] ? await sharp(small.images[0]).metadata() : null
      const fromS = (((small.json as J)?.captions ?? [])[0] as J | undefined)?.fromPixels as J | undefined
      check(!small.isError && (fromS?.width ?? 0) < 50 && metaS?.width === 2 * fromS?.width && metaS?.height === 2 * fromS?.height, `a small region is enlarged at most 2 x (${fromS?.width} x ${fromS?.height} px -> ${metaS?.width} x ${metaS?.height})`)
      const bad = await s.callRaw('view_figure', { figureId: fig, region: { x: 1.2, y: 0, w: 0.5, h: 0.5 } })
      await readOnly(s, 'region outside')
      check(bad.isError && /fractions 0-1/.test(bad.content[0]?.text ?? ''), 'a region outside 0-1 is refused', bad.content[0]?.text ?? '')
    } finally {
      await s.close()
    }
    // a picture saved before Prompt 263 (no large one): the standard picture is used, and the caption says so
    writeFigurePicture(ud, fx.library, saveMeta, standard)
    check(!fs.existsSync(picturePaths(ud, fx.library, fig).large), 'saving without a large picture removes an older large file')
    // then the figure is edited with the app closed: older
    const db = new Database(path.join(fx.library, 'project.sqlite'))
    try {
      db.prepare("UPDATE figure_cells SET text_value = 'Figure 4b' WHERE id = (SELECT c.id FROM figure_cells c JOIN figure_rows r ON r.id = c.row_id WHERE r.panel_id = ? AND r.row_order = 0 AND c.column_start = 0)").run(fig)
    } finally {
      db.close()
    }
    const baseline2 = hashTree(fx.library)
    s = await startServer({ userData: ud })
    try {
      const r = await s.callRaw('view_figure', { figureId: fig, region: { x: 0, y: 0, w: 0.5, h: 0.5 } })
      const cap = ((r.json as J)?.captions ?? [])[0] as J | undefined
      const changes = await s.lastTotalChanges()
      check(treeDifferences(baseline2, hashTree(fx.library)).length === 0 && changes === 0, 'read-only after the region call on the edited library')
      check(!r.isError && r.images.length === 1 && /standard/.test(cap?.fromPicture?.kind ?? '') && cap?.status === 'older' && cap?.note === OLDER && (r.captions[0] ?? '').includes(OLDER), 'no large picture: cut from the standard one (said); edited since: older, with the older text', JSON.stringify(cap).slice(0, 400))
    } finally {
      await s.close()
    }
    check(calls >= 10 && notReadOnly.length === 0, `read-only proof (AI-14): the library folder byte-identical and total_changes() 0 after each of ${calls} calls`, notReadOnly.join('; '))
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
  console.log(failures === 0 ? 'verify-mcp-panel-zoom: all checks passed' : `verify-mcp-panel-zoom: ${failures} FAILED`)
  if (process.env['BS_VERIFY_LOG']) fs.writeFileSync(process.env['BS_VERIFY_LOG'], log.join('\n') + '\n')
  app.exit(failures === 0 ? 0 : 1)
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(main)
