// §8.9.6 rev 201 — does entering Quantify mode move the canvas? A LAYOUT measurement in real Chromium (Electron)
// using the app's REAL built stylesheet (out/renderer/assets/index-*.css) and the same pane structure App.tsx /
// ThreePaneLayout render (three-pane row, canvas area + dropzone, optional bottom results strip, right inspector pane
// holding .bs-inspector-stack). It is a structural harness: it measures what CSS decides (pane widths, content width
// with/without a scrollbar, the canvas viewport box). It does not run the React app.
//   npm run build && npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/measure-quant-layout.js
import { app, BrowserWindow } from 'electron'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

function assertOk(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

interface Box { x: number; y: number; width: number; height: number }
interface Measure {
  canvas: Box
  inspectorPane: Box
  stackClientWidth: number
  stackHasScrollbar: boolean
  contentWidth: number // the normal strip's full-width block, or the Quantify Invert card
  cardWidth: number | null
}

async function run(): Promise<void> {
  const assets = join(process.cwd(), 'out', 'renderer', 'assets')
  const cssFile = readdirSync(assets).find((name) => /^index-.*\.css$/.test(name))
  assertOk(cssFile, 'build first: out/renderer/assets/index-*.css not found')
  const dir = mkdtempSync(join(tmpdir(), 'bs-measure-'))
  const html = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="file:///${join(assets, cssFile).replace(/\\/g, '/')}"></head><body style="margin:0"><div id="host"></div></body></html>`
  writeFileSync(join(dir, 'index.html'), html)

  const win = new BrowserWindow({ show: false, width: 1400, height: 900, webPreferences: { offscreen: false } })
  await win.loadFile(join(dir, 'index.html'))

  // Builds the shell for one state and measures it.
  const measure = async (opts: { inspectorWidth: number; quantifyMode: boolean; tall: boolean }): Promise<Measure> =>
    (await win.webContents.executeJavaScript(`(${function (o: { inspectorWidth: number; quantifyMode: boolean; tall: boolean }) {
      const host = document.getElementById('host') as HTMLElement
      const box = (el: Element): { x: number; y: number; width: number; height: number } => {
        const r = el.getBoundingClientRect()
        return { x: r.x, y: r.y, width: r.width, height: r.height }
      }
      // the strip's content: normal strips are plain blocks; the Quantify panel holds the Quant Invert card
      const contentHeight = o.tall ? 1400 : 300
      const inspectorContent = o.quantifyMode
        ? `<div class="bs-quant-inspector"><div class="bs-quant-inspector__heading">Quantify</div><section class="bs-quant-inspector__section"><label class="bs-quant-invert-toggle" id="card"><input type="checkbox"><span class="bs-quant-invert-toggle__label">Quant Invert (absorbance)</span></label></section><div style="height:${contentHeight}px"></div></div>`
        : `<div style="padding:10px 12px"><div id="probe" style="height:${contentHeight}px"></div></div>`
      // the bottom results strip exists ONLY in Quantify mode (App.tsx: hasOpenImage && activeTool === 'quantify')
      const strip = o.quantifyMode
        ? `<div class="bs-pane-boundary bs-pane-boundary--bottom"></div><div class="bs-pane bs-collapsible-pane bs-collapsible-pane--vertical bs-pane--quant-strip" style="height:220px;min-height:120px"></div>`
        : ''
      host.innerHTML = `
        <div class="bs-app" style="width:1400px;height:900px">
          <div style="flex:1;min-height:0;display:flex">
            <div class="bs-three-pane">
              <div class="bs-pane bs-collapsible-pane bs-pane--navigator" style="width:300px;min-width:180px"></div>
              <div class="bs-pane-boundary bs-pane-boundary--left"></div>
              <div class="bs-pane bs-pane--canvas"><div class="bs-canvas-area">
                <div class="bs-canvas-dropzone"><div class="bs-image-canvas-pane" id="canvas"></div></div>${o.quantifyMode ? '<div class="bs-quant-strip-overlay">' + strip + '</div>' : ''}
              </div></div>
              <div class="bs-pane-boundary bs-pane-boundary--right"></div>
              <div class="bs-pane bs-collapsible-pane bs-pane--inspector" id="inspector" style="width:${o.inspectorWidth}px;min-width:180px">
                <div class="bs-inspector-stack" id="stack">${inspectorContent}</div>
              </div>
            </div>
          </div>
        </div>`
      const stack = document.getElementById('stack') as HTMLElement
      const card = document.getElementById('card')
      const probe = document.getElementById('probe')
      const content = (card ?? probe) as HTMLElement
      return {
        canvas: box(document.getElementById('canvas') as Element),
        inspectorPane: box(document.getElementById('inspector') as Element),
        stackClientWidth: stack.clientWidth,
        stackHasScrollbar: stack.scrollHeight > stack.clientHeight,
        contentWidth: content.getBoundingClientRect().width,
        cardWidth: card ? card.getBoundingClientRect().width : null
      }
    }})(${JSON.stringify(opts)})`)) as Measure

  const rows: string[] = []
  const log = (line: string): void => {
    rows.push(line)
    console.log(line)
  }
  const fmt = (b: Box): string => `x=${b.x} y=${b.y} w=${b.width} h=${b.height}`
  let stripOnlyCause = true
  let stripDelta = 0

  for (const inspectorWidth of [230, 320]) {
    log(`--- right strip at ${inspectorWidth}px ---`)
    const normal = await measure({ inspectorWidth, quantifyMode: false, tall: true })
    const quant = await measure({ inspectorWidth, quantifyMode: true, tall: true })
    const quantShort = await measure({ inspectorWidth, quantifyMode: true, tall: false })
    const normalShort = await measure({ inspectorWidth, quantifyMode: false, tall: false })
    log(`normal strip   : inspector ${fmt(normal.inspectorPane)}  content width ${normal.contentWidth} (scrollbar ${normal.stackHasScrollbar})`)
    log(`Quantify panel : inspector ${fmt(quant.inspectorPane)}  Quant Invert card width ${quant.cardWidth} (scrollbar ${quant.stackHasScrollbar})`)
    log(`canvas, normal : ${fmt(normal.canvas)}`)
    log(`canvas, Quantify: ${fmt(quant.canvas)}`)

    // (a) the panel is exactly as wide as the normal strip (it IS the same pane)
    assertOk(normal.inspectorPane.width === quant.inspectorPane.width && normal.inspectorPane.x === quant.inspectorPane.x, `the Quantify panel has exactly the normal strip's width and position at ${inspectorWidth}px`)
    // (b) content width does not depend on whether a scrollbar appears (scrollbar-gutter: stable), in either mode
    assertOk(normal.contentWidth === normalShort.contentWidth, `normal strip: content width ${normal.contentWidth} (scrolling) vs ${normalShort.contentWidth} (short) must match`)
    assertOk(quant.cardWidth === quantShort.cardWidth, `Quantify panel: the Quant Invert card (what the plots size to) is ${quant.cardWidth} with a scrollbar and ${quantShort.cardWidth} without`)
    assertOk(quant.cardWidth !== null && quant.cardWidth === normal.contentWidth, `the Quant Invert card (${quant.cardWidth}) is exactly as wide as the normal strip's content area (${normal.contentWidth})`)
    // (c) the canvas box: left edge, top edge and width must not move; the height is where any change shows up
    const dx = quant.canvas.x - normal.canvas.x
    const dy = quant.canvas.y - normal.canvas.y
    const dw = quant.canvas.width - normal.canvas.width
    const dh = quant.canvas.height - normal.canvas.height
    log(`canvas change on entering Quantify: dx=${dx} dy=${dy} dwidth=${dw} dheight=${dh}`)
    assertOk(dx === 0 && dy === 0 && dw === 0 && dh === 0, 'the canvas is COMPLETELY static: no move, no resize, in either direction')
    stripDelta = dh
    stripOnlyCause = stripOnlyCause && dh !== 0
  }
  log(`RESULT: right strip / Quantify panel identical and the canvas box is identical in and out of Quantify (height change ${stripDelta}px).`)
  void stripOnlyCause
  win.destroy()
  rmSync(dir, { recursive: true, force: true })
}

void app.whenReady().then(run).then(
  () => app.quit(),
  (error) => {
    console.error(error)
    app.exit(1)
  }
)
