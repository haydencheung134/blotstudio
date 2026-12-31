// Prompt 309: the REAL renderer exporter (figureExport.ts) in a hidden sandboxed window, bundled with esbuild (the verify-line-shapes-column-fit /
// verify-export-quality precedent). `exportContents` returns the PNG (base64, 3x) and the SVG text of a figure's stored contents.
// Prompt 335: with `live` the page reads crops and size labels from that library through the real main functions (the verify-openblot-package precedent); call `releaseExporterIpc`
// before the real app starts in the same process.
import { BrowserWindow, ipcMain } from 'electron'
import { build } from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import type Database from 'better-sqlite3'
import { resolveCropSourceImage } from '../../src/main/db/cropBrowserRepository'
import { resolveBoundAnnotation } from '../../src/main/db/figurePanelRepository'
import { getToneMappedDataUrl } from '../../src/main/db/imageRepository'
import type { FigurePanelContents } from '../../src/shared/figurePanelTypes'
import type { ExportLayoutRecord } from '../../src/shared/passport/passportTypes'

const SRC = path.join(__dirname, '..', '..', '..', 'src')
const posix = (p: string): string => p.split(path.sep).join('/')

export interface ExportedFigure {
  png: string // base64
  svg: string
  pngLayout: ExportLayoutRecord
  failed: number // crop cells that could not be drawn
}

function pageEntry(): string {
  return `
import { exportPanelToPng, exportPanelToSvg, emptyLayoutRecord } from '${posix(path.join(SRC, 'renderer/src/components/figures/figureExport'))}'
async function toB64(blob: Blob): Promise<string> {
  const b = new Uint8Array(await blob.arrayBuffer())
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return btoa(s)
}
;(window as any).runExport = async (contents: any): Promise<unknown> => {
  const cellsByRow = new Map<string, any[]>()
  for (const r of contents.rows) cellsByRow.set(r.id, [])
  for (const c of contents.cells) cellsByRow.get(c.row_id)?.push(c)
  const groupsById = new Map(contents.groups.map((g: any) => [g.id, g]))
  const pngLayout = emptyLayoutRecord()
  const png = await exportPanelToPng(contents.panel, contents.rows, cellsByRow, groupsById as any, contents.shapes, pngLayout)
  const svg = await exportPanelToSvg(contents.panel, contents.rows, cellsByRow, groupsById as any, contents.shapes, emptyLayoutRecord())
  return { png: await toB64(png.blob), svg: svg.svg, pngLayout, failed: png.failedCropCells + svg.failedCropCells }
}
`
}

const CHANNELS = ['images:getToneMapped', 'cropBrowser:resolveSourceImage', 'figurePanels:resolveBoundAnnotation']
export function releaseExporterIpc(): void {
  for (const channel of CHANNELS) ipcMain.removeHandler(channel)
}

export async function openExporterWindow(dir: string, live?: { db: Database.Database; root: string }): Promise<BrowserWindow> {
  fs.mkdirSync(dir, { recursive: true })
  const entry = path.join(dir, 'page-entry.ts')
  fs.writeFileSync(entry, pageEntry())
  const out = path.join(dir, 'page.js')
  await build({ entryPoints: [entry], bundle: true, format: 'iife', platform: 'browser', target: 'chrome120', outfile: out, logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } })
  const html = path.join(dir, 'page.html')
  fs.writeFileSync(html, '<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><script src="page.js"></script></body></html>')
  let preload: string | undefined
  if (live) {
    ipcMain.handle(CHANNELS[0], (_e, id: string, source: 'preview' | 'full', orientation?: number, override?: null) => getToneMappedDataUrl(live.db, live.root, id, source === 'full' ? 'full' : 'preview', orientation, override ?? null))
    ipcMain.handle(CHANNELS[1], (_e, id: string) => resolveCropSourceImage(live.db, id))
    ipcMain.handle(CHANNELS[2], (_e, a: string, m?: never, f?: never) => resolveBoundAnnotation(live.db, a, m, f))
    preload = path.join(dir, 'preload.js')
    const call = (channel: string): string => `(...a) => ipcRenderer.invoke('${channel}', ...a)`
    fs.writeFileSync(
      preload,
      `const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('api', { images: { getToneMapped: ${call(CHANNELS[0])} }, cropBrowser: { resolveSourceImage: ${call(CHANNELS[1])} }, figurePanels: { resolveBoundAnnotation: ${call(CHANNELS[2])} } })`
    )
  }
  const win = new BrowserWindow({ show: false, webPreferences: { ...(preload ? { preload } : {}), sandbox: true, contextIsolation: true } })
  await win.loadFile(html)
  return win
}

export async function exportContents(win: BrowserWindow, contents: FigurePanelContents): Promise<ExportedFigure> {
  return (await win.webContents.executeJavaScript(`window.runExport(${JSON.stringify(contents)})`)) as ExportedFigure
}
