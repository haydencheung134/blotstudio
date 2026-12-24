// Prompt 209 (spec Rev 300 SL-1, SL-2) - the tutorial's sample pictures in the REAL built app, on the DRAWN canvas (a temp sample library):
//   - each picture (blot A, B, E ladder, G in a folder, the two channels of `Sample set F`) is opened at fit; the outer 25 % of the drawn picture on every side is
//     empty background (uniform), the bands are in the middle; at 1280 x 800 and at an unmaximised 1100 x 750;
//   - the drawn picture does not change with the app theme (the same canvas pixels in Light Modern and Dark Modern);
//   - `Sample set F` opens as a composite: the background is near black (R, G, B under 40 everywhere in the margin and between the bands), the first channel's band
//     centre is clearly red (green and blue low) and the second channel's clearly green (red and blue low).
//   - pictures in qa-shots/209 (BS209_SHOTS overrides the folder). Needs `npm run build` first.
// The tutorial is started the way Start does (a pending start file at the files tour); its first presses are the tour's own.
//   npm run verify -- --only visual-sample-pictures
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS209_SHOTS'] ?? path.resolve('qa-shots/209')
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-209-pictures-'))
const userData = path.join(root, 'ud')
prepareRealApp(userData)
fs.mkdirSync(path.join(userData, 'tutorial'), { recursive: true })
fs.writeFileSync(path.join(userData, 'tutorial', 'open.json'), JSON.stringify({ step: 8, flow: 'files', lastAccessedFolder: null }), 'utf8')
fs.mkdirSync(SHOTS, { recursive: true })

const kicker = (n: number, of: number): string => `[...document.querySelectorAll('.bs-tutorial-card-kicker')].some((k) => k.textContent === 'Step ${n} of ${of}')`
const row = (name: string): string => `document.querySelector('[data-tree-name=${JSON.stringify(name)}]')`
const SIZES: Array<[number, number]> = [[1280, 800], [1100, 750]]

async function realPress(a: RealApp, selector: string, button: 'left' | 'right' = 'left'): Promise<boolean> {
  const at = await a.centerOf(selector)
  if (!at) return false
  const wc = a.win.webContents
  const x = Math.round(at.x)
  const y = Math.round(at.y)
  wc.sendInputEvent({ type: 'mouseMove', x, y })
  await sleep(120)
  wc.sendInputEvent({ type: 'mouseDown', x, y, button, clickCount: 1 })
  wc.sendInputEvent({ type: 'mouseUp', x, y, button, clickCount: 1 })
  await sleep(250)
  return true
}

interface Drawn {
  w: number
  h: number
  digest: string
  marginMax: number // the brightest channel value in the outer 25 % on four sides
  marginMin: number
  contentMin: number // the darkest value (R+G+B)/3 in the middle half
  contentMax: number
  redBand: number // the best red-only pixel (R - max(G, B)) in the first-channel band row
  greenBand: number
  redBandPixel: number[]
  greenBandPixel: number[]
}

// reads the drawn picture: the image canvas, every pixel
const READ = `(() => {
  const c = document.querySelector('.bs-image-canvas-stack canvas.bs-image-canvas') || document.querySelector('.bs-image-canvas')
  if (!c) return null
  const w = c.width, h = c.height
  const d = c.getContext('2d').getImageData(0, 0, w, h).data
  let marginMax = 0, marginMin = 255, contentMin = 255, contentMax = 0, hash = 0
  let redBand = -255, greenBand = -255, redBandPixel = [0, 0, 0], greenBandPixel = [0, 0, 0]
  const x0 = Math.floor(w * 0.25), x1 = Math.ceil(w * 0.75), y0 = Math.floor(h * 0.25), y1 = Math.ceil(h * 0.75)
  const rowA = [Math.round(h * (0.25 + 0.5 * 0.4)) - 3, Math.round(h * (0.25 + 0.5 * 0.4)) + 3]
  const rowB = [Math.round(h * (0.25 + 0.5 * 0.6)) - 3, Math.round(h * (0.25 + 0.5 * 0.6)) + 3]
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4
    const r = d[i], g = d[i + 1], b = d[i + 2]
    hash = (hash * 31 + r * 3 + g * 5 + b * 7) >>> 0
    const inside = x >= x0 + 2 && x < x1 - 2 && y >= y0 + 2 && y < y1 - 2
    const outside = x < x0 - 2 || x >= x1 + 2 || y < y0 - 2 || y >= y1 + 2
    if (outside) { marginMax = Math.max(marginMax, r, g, b); marginMin = Math.min(marginMin, r, g, b) }
    if (inside) { const m = (r + g + b) / 3; contentMin = Math.min(contentMin, m); contentMax = Math.max(contentMax, m) }
    if (y >= rowA[0] && y <= rowA[1] && x >= x0 && x < x1) { const s = r - Math.max(g, b); if (s > redBand) { redBand = s; redBandPixel = [r, g, b] } }
    if (y >= rowB[0] && y <= rowB[1] && x >= x0 && x < x1) { const s = g - Math.max(r, b); if (s > greenBand) { greenBand = s; greenBandPixel = [r, g, b] } }
  }
  return { w, h, digest: String(hash) + ':' + w + 'x' + h, marginMax, marginMin, contentMin, contentMax, redBand, greenBand, redBandPixel, greenBandPixel }
})()`

async function drawn(a: RealApp): Promise<Drawn> {
  await sleep(900)
  const d = await a.js<Drawn | null>(READ)
  if (!d) throw new Error('no image canvas')
  return d
}

async function main(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    log.push(`  FAIL ${problem}`)
    failures++
  } else {
    try {
      const a = await launchRealApp(root)
      await run(a)
    } catch (error) {
      log.push(`  FAIL the run stopped: ${error instanceof Error ? error.stack : String(error)}`)
      failures++
    }
  }
  console.log(log.join(String.fromCharCode(10)))
  console.log(failures === 0 ? 'verify-visual-sample-pictures: all checks passed' : `verify-visual-sample-pictures: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)

// one picture, at both window sizes, in both themes: the margin is empty, and the picture is the same in both themes
async function studyPicture(a: RealApp, name: string, tag: string, ink: 'dark' | 'bright'): Promise<void> {
  for (const [w, h] of SIZES) {
    await a.size(w, h)
    await a.clickEl(`(b) => b.textContent.trim() === 'Fit'`) // the picture at fit for THIS window size
    await a.js(`window.api.fileNav.writeSettings({ theme: 'lightModern' })`)
    await sleep(700)
    const light = await drawn(a)
    await a.shot(path.join(SHOTS, `${tag}-${w}x${h}-light.png`))
    await a.js(`window.api.fileNav.writeSettings({ theme: 'darkModern' })`)
    await sleep(900)
    const dark = await drawn(a)
    await a.shot(path.join(SHOTS, `${tag}-${w}x${h}-dark.png`))
    await a.js(`window.api.fileNav.writeSettings({ theme: 'lightModern' })`)
    await sleep(500)
    check(light.w > 100 && light.h > 80, `${name} at ${w} x ${h}: drawn at fit (${light.w} x ${light.h})`)
    if (ink === 'dark') check(light.marginMin >= 200 && light.contentMin < 190, `${name} at ${w} x ${h}: the outer margins are empty light background (${light.marginMin}..${light.marginMax}), the bands are in the middle (darkest ${Math.round(light.contentMin)})`)
    else check(light.marginMax < 40 && light.contentMax > 60, `${name} at ${w} x ${h}: the outer margins are black (${light.marginMax}), the bands are in the middle (brightest ${Math.round(light.contentMax)})`)
    check(await a.js<boolean>(`(() => { const s = document.querySelector('.bs-image-canvas-scroll'); return !!s && s.scrollWidth <= s.clientWidth + 1 && s.scrollHeight <= s.clientHeight + 1 })()`), `${name} at ${w} x ${h}: at fit the whole picture, margins included, is on screen (nothing scrolls)`)
    check(light.digest === dark.digest, `${name} at ${w} x ${h}: the drawn picture is the same in the light and the dark theme`)
  }
  await a.size(1280, 800)
}

async function run(a: RealApp): Promise<void> {
  // Prompt 219 (TU-50): the files tour has thirteen steps; the test starts at its free `Explore` step (step 9), where every press in the library tree is live, so the
  // pictures are opened from the tree (this test asserted the four-step TU-36 tour, which TU-50 replaces on purpose)
  check(await a.waitFor(kicker(9, 13), 15000), 'the files tour opens at step 9 (Explore)')
  // blot A
  check(await a.waitFor(`${row('Sample blot A (actin).png')} !== null`, 8000), 'blot A row')
  check(await realPress(a, `[data-tree-name="Sample blot A (actin).png"] .bs-tree-name`), 'press blot A')
  check(await a.waitFor(`!!document.querySelector('.bs-image-canvas-stack')`, 8000), 'blot A opens')
  await studyPicture(a, 'Sample blot A', 'blot-A', 'dark')
  // folder picture G
  check(await realPress(a, `[data-tree-name="Sample folder"] .bs-tree-disclosure`), 'press folder triangle')
  check(await a.waitFor(`${row('Sample blot G (in a folder).png')} !== null`, 8000), 'G row')
  check(await realPress(a, `[data-tree-name="Sample blot G (in a folder).png"] .bs-tree-name`), 'press G')
  await sleep(1200)
  await studyPicture(a, 'Sample blot G', 'blot-G', 'dark')
  // set F: a press on its row selects it; its arrow opens it (K-8)
  check(await a.waitFor(`${row('Sample set F')} !== null`, 8000), 'set row')
  check(await realPress(a, `[data-tree-name="Sample set F"] .bs-tree-name`), 'press the set')
  check(await realPress(a, `[data-tree-name="Sample set F"] .bs-tree-disclosure`), 'press the set arrow')
  check(await a.waitFor(`${row('Sample set F_700.tif')} !== null`, 8000), 'set channels shown')
  await sleep(800)
  // blot B and the ladder picture E
  for (const [name, tag] of [['Sample blot B (target).png', 'blot-B'], ['Sample blot E (ladder).png', 'blot-E']] as const) {
    check(await realPress(a, `[data-tree-name=${JSON.stringify(name)}] .bs-tree-name`), `press ${name}`)
    await sleep(1200)
    await studyPicture(a, name, tag, 'dark')
  }
  // the set again, on the Import and Label tab, once the tour has finished (the first open happened while the tour's last step showed My Figures)
  check(await a.clickEl(`(b) => b.textContent.trim() === 'Import and Label'`), 'the Import and Label tab')
  await sleep(800)
  // the set's own row opens the combined picture (the Channels panel shows its two channels)
  check(await realPress(a, `[data-tree-name="Sample set F"] .bs-tree-name`), 'press the set row')
  await sleep(1500)
  check(await a.waitFor(`!!document.querySelector('.bs-channels-panel')`, 6000), 'the set opens as a composite (the Channels panel is on screen)')
  check((await a.js<number>(`document.querySelectorAll('.bs-channels-panel-visibility:not(.bs-channels-panel-visibility--hidden)').length`)) === 2, 'both channels are visible in the composite')
  for (const [w, h] of SIZES) {
    await a.size(w, h)
    await a.clickEl(`(b) => b.textContent.trim() === 'Fit'`)
    await sleep(900)
    const d = await drawn(a)
    check(await a.js<boolean>(`(() => { const s = document.querySelector('.bs-image-canvas-scroll'); return !!s && s.scrollWidth <= s.clientWidth + 1 && s.scrollHeight <= s.clientHeight + 1 })()`), `Sample set F at ${w} x ${h}: at fit the whole picture is on screen (nothing scrolls)`)
    await a.shot(path.join(SHOTS, `set-F-${w}x${h}-light.png`))
    check(d.marginMax < 40, `Sample set F at ${w} x ${h}: the margin is black (R, G, B under 40: ${d.marginMax})`)
    check(d.redBand > 100 && d.redBandPixel[1] < 60 && d.redBandPixel[2] < 60, `Sample set F at ${w} x ${h}: channel 1's band is clearly red (${d.redBandPixel.join(',')})`)
    check(d.greenBand > 100 && d.greenBandPixel[0] < 60 && d.greenBandPixel[2] < 60, `Sample set F at ${w} x ${h}: channel 2's band is clearly green (${d.greenBandPixel.join(',')})`)
  }
  await a.js(`window.api.fileNav.writeSettings({ theme: 'darkModern' })`)
  await sleep(900)
  await a.shot(path.join(SHOTS, 'set-F-1280x800-dark.png'))
  await a.js(`window.api.fileNav.writeSettings({ theme: 'lightModern' })`)
  await sleep(500)
}
