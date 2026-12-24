// Prompt 301 (spec Rev 337 DC-1 / DC-4 / DC-5) - the REAL built app on a synthetic library (qaFixture; never a user library):
//   - a clean 16-bit image: no dot on the Clipping icon, the plain tooltip, no saturation badge;
//   - a 4,000 x 3,000 16-bit image with three 2 x 2 spots at 65,535 (12 px): the working picture (1,600 x 1,200) has fewer samples at 65,535 (what P285 counted), while main
//     counts 12 at full resolution: the Clipping icon carries the magenta dot (3:1 or more against its background) and the DC-3 line as its tooltip, the badge reads
//     the DC-3 line; Clipping on: the legend chip lists only non-zero rows, magenta first with 12; at 100 % zoom the overlay paints magenta at each spot's
//     full-resolution position on the canvas and nowhere far from them;
//   - Quantify on that image: the region over a spot shows the warning glyph with `9 pixels in this region are clipped at the detector: its value is a lower
//     bound` (4 px), the other region none; Copy table ends with the `Detector-clipped px` column (4 and 0).
import { app, clipboard } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { createQuantRegion } from '../src/main/db/quantificationRepository'
import { buildFixture } from './helpers/qaFixture'
import { png16 } from './helpers/syntheticImages'
import { buildProblem, contrastRatio, launchRealApp, parseColour, prepareRealApp, type RealApp } from './helpers/realApp'
import { regionClippedTooltip } from '../src/shared/detectorClipping'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-301-'))
prepareRealApp(path.join(root, 'ud-normal'))

const BW = 4000
const BH = 3000
// 2 x 2 spots placed so each falls inside ONE working-picture pixel (x 0.4) that the magenta hatching paints ((gx + gy) & 3 < 2)
const SPOTS: Array<[number, number]> = [
  [1000, 1200],
  [3500, 400],
  [10, 2990]
]
const SPOT = 2

const ROW = (name: string): string =>
  `(() => { const r = [...document.querySelectorAll('.bs-tree-row')].find((x) => ((x.querySelector('.bs-tree-name') || x.querySelector('.bs-tree-cell--name') || {}).textContent || '').trim().startsWith(${JSON.stringify(name)})); return r })()`
async function openImage(a: RealApp, name: string): Promise<boolean> {
  const ok = await a.js<boolean>(`(() => { const row = ${ROW(name)}; if (!row) return false; const t = row.querySelector('.bs-tree-cell--name') || row; t.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window, detail: 1 })); return true })()`)
  await a.waitFor(`document.querySelector('.bs-image-canvas')`, 15000)
  await a.sleep(1500)
  return ok
}
const BUTTON = `document.querySelector('.bs-adjustments-panel button[aria-label="Show clipped pixels"], button[aria-label="Show clipped pixels"]')`

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  const fixture = await buildFixture(root)
  const db = openOrCreateProjectDatabase(fixture.library)
  let bigId: string
  let cleanId: string
  try {
    const src = path.join(root, 'extra')
    fs.mkdirSync(src, { recursive: true })
    const importOne = async (name: string, data: Buffer): Promise<string> => {
      const file = path.join(src, `${name}.png`)
      fs.writeFileSync(file, data)
      const r = await commitImport(db, fixture.library, [{ path: file, fileSizeBytes: fs.statSync(file).size, hash: await sha256Stream(file), mimeType: 'image/png' }], null)
      if (r.importedCount !== 1) throw new Error(`import failed: ${name}`)
      return r.imageIds[0]
    }
    const clean = new Uint16Array(400 * 300)
    for (let i = 0; i < clean.length; i++) clean[i] = 1000 + ((i * 7919) % 4000)
    cleanId = await importOne('Clean sixteen', png16(400, 300, clean))
    const big = new Uint16Array(BW * BH)
    for (let y = 0; y < BH; y++) for (let x = 0; x < BW; x++) big[y * BW + x] = 2000 + ((x * 7 + y * 13) % 997)
    for (const [sx, sy] of SPOTS) for (let dy = 0; dy < SPOT; dy++) for (let dx = 0; dx < SPOT; dx++) big[(sy + dy) * BW + sx + dx] = 65535
    bigId = await importOne('Big clipped scan', png16(BW, BH, big))
    createQuantRegion(db, { imageId: bigId, role: 'signal', tool: 'rectangle', geometry: { x: 995, y: 1195, width: 20, height: 20, rotationDeg: 0 } })
    createQuantRegion(db, { imageId: bigId, role: 'signal', tool: 'rectangle', geometry: { x: 2000, y: 2000, width: 60, height: 60, rotationDeg: 0 } })
  } finally {
    db.close()
  }

  const a = await launchRealApp(root)
  await a.size(1280, 800)
  check(await a.waitFor(`document.querySelectorAll('.bs-tree-row').length > 3`), 'the navigator lists the library')
  await a.js(`document.querySelectorAll('.bs-topbar-tab')[0].click()`)
  await a.sleep(500)

  // ---- a clean 16-bit image: nothing
  check(await openImage(a, 'Clean sixteen'), 'the clean image opens')
  const cleanSummary = await a.js<{ kind: string; count: number }>(`window.api.images.detectorClipping(${JSON.stringify(cleanId)})`)
  check(cleanSummary.kind === 'none' && cleanSummary.count === 0, `clean: main counts nothing (${cleanSummary.kind}, ${cleanSummary.count})`)
  await a.sleep(800)
  const cleanButton = await a.js<{ title: string; dot: boolean; flag: string | null } | null>(`(() => { const b = ${BUTTON}; return b ? { title: b.title, dot: !!b.querySelector('.bs-display-icon__clipdot'), flag: b.getAttribute('data-detector-clipped') } : null })()`)
  check(cleanButton !== null && !cleanButton.dot && cleanButton.flag === null && cleanButton.title === 'Show clipped pixels', `clean: no dot, plain tooltip (${JSON.stringify(cleanButton)})`)
  check(!(await a.js<boolean>(`!!document.querySelector('.bs-display-saturation')`)), 'clean: no saturation badge')

  // ---- the 4,000 x 3,000 image
  check(await openImage(a, 'Big clipped scan'), 'the 4,000 x 3,000 image opens')
  const working = await a.js<{ width: number; height: number; atMax: number }>(
    `window.api.images.getNativeDisplay(${JSON.stringify(bigId)}, 'display').then((n) => { let c = 0; for (const v of n.data) if (v >= 65535) c++; return { width: n.width, height: n.height, atMax: c } })`
  )
  check(working.width === 1600 && working.height === 1200 && working.atMax < 12, `the working picture is ${working.width} x ${working.height} with only ${working.atMax} samples at 65,535 (what P285 counted; 12 at full resolution)`)
  check(await a.waitFor(`${BUTTON} && ${BUTTON}.getAttribute('data-detector-clipped') === 'true'`, 60000), 'the Clipping icon gets the dot once main has counted')
  const line = "At the file's maximum value (65,535): 12 pixels (<0.001%), likely saturated in the scan"
  const big = await a.js<{ title: string; dotBg: string; around: string; badge: string | null }>(
    `(() => { const b = ${BUTTON}; const d = b.querySelector('.bs-display-icon__clipdot'); let e = b; let bg = 'rgba(0, 0, 0, 0)'; while (e) { const c = getComputedStyle(e).backgroundColor; if (c && c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') { bg = c; break } e = e.parentElement } const s = document.querySelector('.bs-display-saturation'); return { title: b.title, dotBg: d ? getComputedStyle(d).backgroundColor : '', around: bg, badge: s ? s.textContent : null } })()`
  )
  check(big.title === `Show clipped pixels\n${line}`, `the tooltip gives the DC-3 line (${JSON.stringify(big.title)})`)
  check(big.badge === line, `the badge reads the DC-3 line (${JSON.stringify(big.badge)})`)
  const dotColour = parseColour(big.dotBg)
  const ratio = contrastRatio(dotColour, parseColour(big.around))
  check(dotColour[0] > dotColour[1] + 80 && dotColour[2] > dotColour[1] + 80, `the dot is magenta, not orange (${big.dotBg})`)
  check(ratio >= 3, `the dot keeps 3:1 against its background (${ratio.toFixed(2)} on ${big.around})`)

  // ---- Clipping on: the legend chip and the overlay
  await a.js(`${BUTTON}.click()`)
  check(await a.waitFor(`document.querySelector('.bs-clip-legend')`, 15000), 'Clipping on: the legend chip shows')
  await a.sleep(1500)
  const rows = await a.js<string[]>(`[...document.querySelectorAll('.bs-clip-legend__row')].map((r) => r.textContent.trim())`)
  check(rows[0] === 'Magenta: clipped at the detector 12', `the chip's first row: magenta, 12 at full resolution (${JSON.stringify(rows)})`)
  check(rows.every((r) => /^(Magenta: clipped at the detector|Red: above Max|Blue: below Min) [1-9][\d,]*$/.test(r)), 'every row is a known class with a non-zero count')
  const legendCounts = await a.js<string | null>(`document.querySelector('.bs-clip-legend').getAttribute('data-clip-legend')`)
  const counts = legendCounts ? (JSON.parse(legendCounts) as { saturated: number; high: number; low: number }) : null
  check(!!counts && rows.length === [counts.saturated, counts.high, counts.low].filter((n) => n > 0).length, `rows only for non-zero classes (${legendCounts})`)
  // 100 % zoom: one working-picture pixel is 2.5 canvas pixels
  await a.js(`(() => { const i = document.querySelector('input[aria-label="Zoom level"]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; i.focus(); set.call(i, '100'); i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); i.blur() })()`)
  check(await a.waitFor(`document.querySelector('.bs-image-canvas').width === ${BW}`, 10000), `the canvas is drawn at 100 % (${await a.js<number>(`document.querySelector('.bs-image-canvas').width`)} px wide)`)
  await a.sleep(1000)
  const paint = await a.js<{ w: number; h: number; spots: boolean[]; far: number }>(
    `(() => { const c = document.querySelector('.bs-image-canvas'); const ctx = c.getContext('2d'); const d = ctx.getImageData(0, 0, c.width, c.height).data; const W = c.width, H = c.height; const mag = (x, y) => { if (x < 0 || y < 0 || x >= W || y >= H) return false; const o = (y * W + x) * 4; return d[o] > 200 && d[o + 1] < 60 && d[o + 2] > 200 };
      const spots = ${JSON.stringify(SPOTS)}.map(([sx, sy]) => { const cx = Math.floor(((sx + 1) * W) / ${BW}); const cy = Math.floor(((sy + 1) * H) / ${BH}); for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) if (mag(cx + dx, cy + dy)) return true; return false });
      let far = 0; for (let y = 0; y < H; y += 3) for (let x = 0; x < W; x += 3) { const near = ${JSON.stringify(SPOTS)}.some(([sx, sy]) => Math.abs(x - ((sx + 1) * W) / ${BW}) < 8 && Math.abs(y - ((sy + 1) * H) / ${BH}) < 8); if (!near && mag(x, y)) far++ }
      return { w: W, h: H, spots, far } })()`
  )
  check(paint.spots.every(Boolean), `the overlay paints magenta at each spot's full-resolution position (${JSON.stringify(paint.spots)} on a ${paint.w} x ${paint.h} canvas)`)
  check(paint.far === 0, `no magenta away from the spots (${paint.far})`)
  await a.js(`${BUTTON}.click()`)
  check(await a.waitFor(`!document.querySelector('.bs-clip-legend')`, 5000), 'Clipping off: the chip goes (a click only toggles)')

  // ---- Quantify: the warning glyph and the Copy table column
  check(await a.clickEl(`b => (b.title || '').endsWith('Quantify (Alt+1)')`), 'Quantify turns on')
  check(await a.waitFor(`document.querySelector('.bs-quant-clip-warn')`, 30000), 'the Quantify table shows a warning glyph')
  const glyphs = await a.js<string[]>(`[...document.querySelectorAll('.bs-quant-clip-warn')].map((g) => g.getAttribute('title'))`)
  check(glyphs.length === 1 && glyphs[0] === regionClippedTooltip(4), `one glyph, on the region over a spot: ${JSON.stringify(glyphs)}`)
  check(glyphs[0] === '4 pixels in this region are clipped at the detector: its value is a lower bound', 'the tooltip is the contract text')
  clipboard.writeText('')
  check(await a.clickEl(`b => (b.textContent || '').trim() === 'Copy table'`), 'Copy table is clicked')
  await a.sleep(800)
  const lines = clipboard.readText().split(/\r?\n/)
  const header = lines[0]?.split('\t') ?? []
  check(header[header.length - 1] === 'Detector-clipped px', `Copy table: the last column is \`Detector-clipped px\` (${JSON.stringify(header)})`)
  const values = lines.slice(1).map((l) => l.split('\t').pop())
  check(JSON.stringify(values) === JSON.stringify(['4', '0']), `Copy table: 4 and 0 (${JSON.stringify(values)})`)
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-clipping-button: all checks passed' : `verify-clipping-button: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a held file: the temp folder is left
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
