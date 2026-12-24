// Prompt 150 (DP-12) - the display preview benchmark: ms per frame of the display pass for 2 / 4 / 16 megapixel images in uchar / ushort / float (a lone image) and for a 2-channel set,
// the OLD per-frame path vs the NEW one, step by step. It needs a real canvas, so it runs in a hidden Electron window; the code under test is bundled by esbuild.
//   npx electron out-scripts/scripts/bench-display-preview.js [--sizes 2,4,16] [--json out.json]
import { app, BrowserWindow } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
// eslint-disable-next-line @typescript-eslint/no-require-imports
const esbuild = require('esbuild') as typeof import('esbuild')

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}

void app.whenReady().then(async () => {
  try {
    const root = path.resolve(__dirname, '..', '..')
    const built = esbuild.buildSync({ entryPoints: [path.join(root, 'scripts', 'bench', 'displayBenchPage.ts')], bundle: true, write: false, format: 'iife', platform: 'browser', target: 'es2022' })
    const code = built.outputFiles[0].text
    const win = new BrowserWindow({ show: false, width: 1000, height: 800, webPreferences: { offscreen: false, backgroundThrottling: false } })
    await win.loadURL('about:blank')
    await win.webContents.executeJavaScript(code)
    const sizes = arg('sizes', '2,4,16').split(',').map(Number)
    const results = (await win.webContents.executeJavaScript(`window.runBench(${JSON.stringify(sizes)}, ['uchar','ushort','float'], 900, 650, 1)`)) as Array<Record<string, unknown>>
    const text = JSON.stringify(results, null, 1)
    const out = arg('json', '')
    if (out) fs.writeFileSync(out, text)
    for (const r of results) {
      if (r.kind === 'lone') console.log(`${String(r.megapixels).padStart(2)} MP ${String(r.format).padEnd(6)} old ${String(r.oldFrameMs).padStart(8)} ms | new drag ${String(r.newDragFrameMs).padStart(7)} ms (${String(r.previewPixels)}) | new full ${String(r.newFullFrameMs).padStart(7)} ms`)
      else console.log(`${String(r.megapixels).padStart(2)} MP set(2 ch) old ${String(r.oldFrameMs).padStart(8)} ms | new full ${String(r.newFullFrameMs).padStart(8)} ms | new drag ${String(r.newDragFrameMs).padStart(7)} ms`)
    }
    const lone = results.filter((r) => r.kind === 'lone')
    const bad = lone.filter((r) => r.identical !== true)
    if (bad.length > 0) throw new Error(`FAIL: the final frame is not pixel-identical to the old full pass for ${bad.map((r) => `${r.megapixels} MP ${r.format}`).join(', ')}`)
    console.log(`final frame pixel-identical to the old full pass (offscreen and visible canvas) for all ${lone.length} lone-image cases`)
    console.log(JSON.stringify(results))
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  }
})
