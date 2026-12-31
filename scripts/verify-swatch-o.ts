// Prompt 339 (spec Rev 354 SF-4) - the letter O on the `Original` colour swatch is drawn in the middle. The swatch is shown with the BUILT app's own style sheets at 100, 125 and
// 150 % screen scale (one Electron process each), the screen is captured, and the centre of the letter's ink is compared with the centre of the swatch: at most half a screen
// pixel off in either direction. Needs `npm run build` first.
import { app, BrowserWindow } from 'electron'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { buildProblem } from './helpers/realApp'

const scale = Number(process.env['BS339_SCALE'] ?? 0)
let failures = 0
const check = (ok: boolean, label: string, detail = ''): void => {
  if (!ok) failures++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? `: ${detail}` : ''}`)
}

// the swatch as TintPicker.tsx draws it, at several places in a row (a box can fall on a different fraction of a screen pixel)
const COUNT = 6
async function measure(dir: string): Promise<void> {
  const assets = path.resolve('out/renderer/assets')
  const links = fs.readdirSync(assets).filter((f) => f.endsWith('.css')).map((f) => `<link rel="stylesheet" href="file:///${path.join(assets, f).replace(/\\/g, '/')}">`).join('')
  const swatch = '<button type="button" class="bs-btn-bare bs-channel-tint bs-channel-tint--original" aria-label="Original"></button>'
  const page = path.join(dir, 'swatch.html')
  fs.writeFileSync(page, `<!doctype html><html data-theme="lightModern"><head><meta charset="utf-8">${links}</head><body style="margin:0;background:#fff"><div style="display:flex;gap:7px;padding:9px">${swatch.repeat(COUNT)}</div></body></html>`)
  const win = new BrowserWindow({ width: 400, height: 200, show: true, useContentSize: true })
  await win.loadFile(page)
  await new Promise((r) => setTimeout(r, 700))
  const boxes = (await win.webContents.executeJavaScript(`[...document.querySelectorAll('button')].map((b) => { const r = b.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } })`)) as { x: number; y: number; w: number; h: number }[]
  const capture = async (): Promise<{ data: Buffer; info: sharp.OutputInfo }> => sharp((await win.webContents.capturePage()).toPNG({ scaleFactor: scale })).raw().toBuffer({ resolveWithObject: true })
  const { data, info } = await capture()
  // the same swatches without the letter: what differs is the letter's ink
  await win.webContents.executeJavaScript(`document.querySelectorAll('button').forEach((b) => { b.style.backgroundImage = 'linear-gradient(135deg, #fff 0 50%, #b7bec9 50%)' })`)
  await new Promise((r) => setTimeout(r, 500))
  const blank = await capture()
  const grey = (image: Buffer, x: number, y: number): number => {
    const i = (y * info.width + x) * info.channels
    return (image[i] + image[i + 1] + image[i + 2]) / 3
  }
  let worstX = 0
  let worstY = 0
  for (const b of boxes) {
    // inside the 1 px border
    const x0 = Math.ceil((b.x + 1) * scale + 0.5)
    const x1 = Math.floor((b.x + b.w - 1) * scale - 0.5)
    const y0 = Math.ceil((b.y + 1) * scale + 0.5)
    const y1 = Math.floor((b.y + b.h - 1) * scale - 0.5)
    // weight each pixel by how much darker the letter made it
    let sum = 0
    let sx = 0
    let sy = 0
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const bg = grey(blank.data, x, y)
        const ink = Math.min(1, Math.max(0, (bg - grey(data, x, y)) / (bg - 60)))
        if (ink < 0.05) continue
        sum += ink
        sx += ink * (x + 0.5)
        sy += ink * (y + 0.5)
      }
    }
    // the middle of the swatch AS DRAWN (Chromium puts a box on whole screen pixels): the outermost pixels of the swatch that are not the white page
    let [left, right, top, bottom] = [Infinity, -Infinity, Infinity, -Infinity]
    for (let y = Math.floor(b.y * scale) - 2; y <= Math.ceil((b.y + b.h) * scale) + 1; y++) {
      for (let x = Math.floor(b.x * scale) - 2; x <= Math.ceil((b.x + b.w) * scale) + 1; x++) {
        if (grey(blank.data, x, y) > 245) continue
        left = Math.min(left, x)
        right = Math.max(right, x + 1)
        top = Math.min(top, y)
        bottom = Math.max(bottom, y + 1)
      }
    }
    const dx = sum ? sx / sum - (left + right) / 2 : 99
    const dy = sum ? sy / sum - (top + bottom) / 2 : 99
    if (Math.abs(dx) > Math.abs(worstX)) worstX = dx
    if (Math.abs(dy) > Math.abs(worstY)) worstY = dy
  }
  check(boxes.length === COUNT && info.width >= 400 * scale - 2, `${scale * 100} %: ${COUNT} swatches captured at ${info.width} px wide`)
  check(Math.abs(worstX) <= 0.5 && Math.abs(worstY) <= 0.5, `${scale * 100} %: the O is within half a screen pixel of the middle`, `across ${worstX.toFixed(2)}, down ${worstY.toFixed(2)}`)
  if (process.env['BS339_SHOTS']) await sharp(data, { raw: info }).extract({ left: 0, top: 0, width: Math.round(150 * scale), height: Math.round(34 * scale) }).resize({ width: 900, kernel: 'nearest' }).png().toFile(path.join(process.env['BS339_SHOTS'], `swatch-${scale * 100}.png`))
}

if (scale) app.commandLine.appendSwitch('force-device-scale-factor', String(scale))
app.on('window-all-closed', () => undefined)
app
  .whenReady()
  .then(async () => {
    const problem = buildProblem()
    if (problem) return check(false, problem)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs339-swatch-'))
    app.setPath('userData', dir)
    if (scale) await measure(dir)
    else {
      for (const s of [1, 1.25, 1.5]) {
        const env: NodeJS.ProcessEnv = { ...process.env, BS339_SCALE: String(s) }
        delete env['ELECTRON_RUN_AS_NODE']
        const run = spawnSync(process.execPath, [process.argv[1]], { env, encoding: 'utf8', timeout: 60000 })
        process.stdout.write(run.stdout ?? '')
        if (run.status !== 0) failures++
      }
    }
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // Chromium still holds its cache files until the process ends
    }
  })
  .catch((error) => check(false, `swatch-o: ${(error as Error).stack}`))
  .finally(() => {
    if (!scale) console.log(failures === 0 ? 'swatch-o passed' : `swatch-o: ${failures} failed`)
    app.exit(failures === 0 ? 0 : 1)
  })
