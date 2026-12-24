// Prompt 309: the REAL renderer exporter (figureExport.ts) in a hidden sandboxed window, bundled with esbuild (the verify-line-shapes-column-fit /
// verify-export-quality precedent). `exportContents` returns the PNG (base64, 3x) and the SVG text of a figure's stored contents.
import { BrowserWindow } from 'electron'
import { build } from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import type { FigurePanelContents } from '../../src/shared/figurePanelTypes'

const SRC = path.join(__dirname, '..', '..', '..', 'src')
const posix = (p: string): string => p.split(path.sep).join('/')

export interface ExportedFigure {
  png: string // base64
  svg: string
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
  const png = await exportPanelToPng(contents.panel, contents.rows, cellsByRow, groupsById as any, contents.shapes, emptyLayoutRecord())
  const svg = await exportPanelToSvg(contents.panel, contents.rows, cellsByRow, groupsById as any, contents.shapes, emptyLayoutRecord())
  return { png: await toB64(png.blob), svg: svg.svg }
}
`
}

export async function openExporterWindow(dir: string): Promise<BrowserWindow> {
  fs.mkdirSync(dir, { recursive: true })
  const entry = path.join(dir, 'page-entry.ts')
  fs.writeFileSync(entry, pageEntry())
  const out = path.join(dir, 'page.js')
  await build({ entryPoints: [entry], bundle: true, format: 'iife', platform: 'browser', target: 'chrome120', outfile: out, logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } })
  const html = path.join(dir, 'page.html')
  fs.writeFileSync(html, '<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><script src="page.js"></script></body></html>')
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } })
  await win.loadFile(html)
  return win
}

export async function exportContents(win: BrowserWindow, contents: FigurePanelContents): Promise<ExportedFigure> {
  return (await win.webContents.executeJavaScript(`window.runExport(${JSON.stringify(contents)})`)) as ExportedFigure
}
