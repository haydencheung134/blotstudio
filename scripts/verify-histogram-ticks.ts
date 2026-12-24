// Prompt 255 (HT-1) - the tick numbers under the display histogram sit just under the axis, level with the lower ends of the Min / Max handles, in the REAL built app on a synthetic
// library in a temp folder. At 140, 220 and 420 px content width, in the linear and the log x axis: every tick label box is below the axis, at least 2 px from the axis, from the Min /
// Max / Gamma handles and from the row under the strip, and nearer to the axis than before (before: the label box began 28 px under the plot's bottom edge; now 18 px).
// BS255_SHOTS=<folder> saves a picture. Needs `npm run build` first.   npm run verify -- --only histogram-ticks
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { HISTOGRAM_LAYOUT } from '../src/shared/displayHistogram'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS255_SHOTS'] ?? path.resolve('qa-shots/255')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-255-ticks-'))
prepareRealApp(path.join(root, 'ud-normal'))
const OLD_OFFSET = HISTOGRAM_LAYOUT.HANDLE_H + 0 // before: the label box began at the bottom of the 28 px handle strip = 28 px under the axis
const MIN_GAP = 2

interface Box { l: number; t: number; r: number; b: number }
interface Probe { axisBottom: number; labels: Array<{ text: string; box: Box; size: number }>; handles: Box[]; rowBottom: number; svgBottom: number }
const PROBE = `(() => {
  const wrap = document.querySelector('.bs-display-histogram-wrap'); if (!wrap) return null
  const box = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom } }
  const svg = wrap.querySelector('svg.bs-display-histogram'); const plot = wrap.querySelector('.bs-display-histogram__plot'); const row = wrap.querySelector('.bs-display-histogram__ticks')
  return { axisBottom: plot.getBoundingClientRect().bottom, svgBottom: svg.getBoundingClientRect().bottom, rowBottom: row.getBoundingClientRect().bottom,
    labels: [...wrap.querySelectorAll('.bs-display-histogram__tick-label')].map((e) => ({ text: e.textContent, box: box(e), size: parseFloat(getComputedStyle(e).fontSize) })),
    handles: [...wrap.querySelectorAll('.bs-display-histogram__glyph, .bs-display-histogram__knob')].map(box) }
})()`

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  await buildFixture(root)
  const a = await launchRealApp(root)
  await a.size(1280, 800)
  check(await a.waitFor(`[...document.querySelectorAll('.bs-tree-row')].some((x) => (x.textContent || '').includes('Phospho-ERK 20 min'))`, 20000), 'the navigator lists the library')
  const opened = await a.js<boolean>(`(() => { const row = [...document.querySelectorAll('.bs-tree-row')].find((x) => ((x.querySelector('.bs-tree-name') || x.querySelector('.bs-tree-cell--name') || {}).textContent || '').trim().startsWith('Phospho-ERK 20 min')); if (!row) return false; (row.querySelector('.bs-tree-cell--name') || row).click(); return true })()`)
  check(opened, 'the image is opened')
  check(await a.waitFor(`document.querySelector('.bs-display-histogram-wrap .bs-display-histogram__tick-label')`, 15000), 'the display histogram shows tick numbers')
  for (const logX of [false, true]) {
    const on = await a.js<boolean>(`document.querySelector('.bs-display-logx').getAttribute('aria-pressed') === 'true'`)
    if (on !== logX) await a.js(`document.querySelector('.bs-display-logx').click()`)
    await a.sleep(500)
    for (const width of [140, 220, 420]) {
      await a.js(`(() => { const w = document.querySelector('.bs-display-histogram-wrap'); w.style.width = '${width}px'; w.style.maxWidth = '${width}px' })()`)
      await a.sleep(500)
      const p = await a.js<Probe | null>(PROBE)
      const tag = `${logX ? 'log' : 'linear'} ${width}px`
      if (!p || p.labels.length === 0) {
        check(false, `${tag}: the tick numbers are drawn`)
        continue
      }
      const offsets = p.labels.map((l) => l.box.t - p.axisBottom)
      const o = offsets[0]
      check(offsets.every((x) => Math.abs(x - o) < 0.5) && o >= MIN_GAP, `${tag}: every label box is below the axis, ${o.toFixed(1)} px under it (at least ${MIN_GAP})`)
      check(o < OLD_OFFSET - 5, `${tag}: nearer to the axis than before (${o.toFixed(1)} px, was ${OLD_OFFSET} px)`)
      const touching = p.labels.filter((l) => p.handles.some((h) => l.box.l < h.r + MIN_GAP && l.box.r > h.l - MIN_GAP && l.box.t < h.b + MIN_GAP && l.box.b > h.t - MIN_GAP))
      check(touching.length === 0, `${tag}: no label box comes within ${MIN_GAP} px of a handle${touching.length ? ' (' + touching.map((l) => l.text).join(' ') + ')' : ''}`)
      const lowest = Math.max(...p.handles.map((h) => h.b))
      check(Math.abs(p.labels[0].box.t - lowest - MIN_GAP) <= 1.5, `${tag}: the numbers sit level with the lower ends of the handles (label top ${(p.labels[0].box.t - lowest).toFixed(1)} px under the lowest handle end)`)
      check(p.labels.every((l) => l.box.b <= p.rowBottom - MIN_GAP), `${tag}: the numbers stay inside the label row (a gap of ${MIN_GAP} px to whatever sits below)`)
      check(p.labels.every((l) => l.size >= 12), `${tag}: the text is 12 px or larger (${p.labels[0].size} px)`)
      if (width === 220 && SHOTS) {
        const r = await a.js<{ x: number; y: number; width: number; height: number }>(`(() => { const r = document.querySelector('.bs-display-histogram-wrap').getBoundingClientRect(); return { x: Math.max(0, Math.floor(r.left) - 20), y: Math.floor(r.top), width: Math.ceil(r.width) + 40, height: Math.ceil(r.height) + 8 } })()`)
        await a.shot(path.join(SHOTS, `ticks-${logX ? 'log' : 'linear'}-220.png`), r)
      }
    }
  }
  // a press on the lower part of the handle strip still reaches the strip (the numbers take no presses)
  check(await a.js<boolean>(`getComputedStyle(document.querySelector('.bs-display-histogram__ticks')).pointerEvents === 'none'`), 'the number row takes no presses (the handle strip under it stays draggable)')
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-histogram-ticks: all checks passed' : `verify-histogram-ticks: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
