// §10.9 — the figure-export save flow's IPC surface. No generic "pick a save path"/"write an
// arbitrary file" mechanism existed anywhere in this codebase before this prompt (checked directly
// across all of src/main/ipc/ and src/main, not just the figures-specific files) — this is new
// ground, not a reuse of something else. Deliberately generic (not figure-panel-specific) in case
// a future export feature elsewhere in the app needs the same two primitives.
import { copyTransparentFigure } from '../export/figureClipboard'
import { BrowserWindow, clipboard, dialog, ipcMain, nativeImage } from 'electron'
import { assertOutsideProtected } from '../viewOnly'
import fs from 'node:fs/promises'
import fsSync from 'node:fs'
import path from 'node:path'
import { readSettings, writeSettingsPartial } from '../settings/appSettings'

export function registerExportIpc(): void {
  // Returns the chosen absolute path, or null if the user cancelled — the renderer's own job to
  // treat null as "abort the export, no file written."
  ipcMain.handle('export:showSaveDialog', async (_event, defaultFileName: string, extensionLabel: string, extension: string): Promise<string | null> => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    // Prompt 188 (FN-4): the dialog opens in the folder of the last `Save to another folder` (when it still exists)
    const last = (await readSettings()).lastFigureSaveFolder
    const defaultPath = last && fsSync.existsSync(last) ? path.join(last, defaultFileName) : defaultFileName
    const options = { defaultPath, filters: [{ name: extensionLabel, extensions: [extension] }] }
    const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return null
    await writeSettingsPartial({ lastFigureSaveFolder: path.dirname(result.filePath) }).catch(() => undefined)
    return result.filePath
  })

  ipcMain.handle('export:writeTextFile', (_event, filePath: string, content: string) => {
    assertOutsideProtected(filePath) // Prompt 167: never into a review package's cache copy
    return fs.writeFile(filePath, content, 'utf8')
  })

  // `data` crosses the IPC boundary as an ArrayBuffer (structured-clonable) — the renderer side
  // sends a PNG Blob's arrayBuffer(), not the Blob itself (Blob isn't structured-clonable across
  // this boundary in the same simple way).
  ipcMain.handle('export:writeBinaryFile', (_event, filePath: string, data: ArrayBuffer) => {
    assertOutsideProtected(filePath) // Prompt 167: never into a review package's cache copy
    return fs.writeFile(filePath, Buffer.from(data))
  })

  // §10.9.1's `Copy as ▾` — same buffer-across-IPC/writeImage-in-main pattern as Copy as Image
  // (§8.3.6, annotationsIpc.ts's `annotations:copyAsImage`), just fed by exportPanelToPng's own
  // rendered blob instead of a rasterized crop.
  // BG-3 (Prompt 268): `transparent` = the PNG has a transparent background (Settings > Export `Figure background`): figureClipboard.ts writes it so it pastes transparent and never black.
  ipcMain.handle('export:copyImageToClipboard', async (_event, data: ArrayBuffer, transparent?: boolean) => {
    if (transparent === true) {
      await copyTransparentFigure(Buffer.from(data))
      return
    }
    clipboard.writeImage(nativeImage.createFromBuffer(Buffer.from(data)))
  })
  // §10.9.1's `Copy as SVG` — corrected 2026-08-25: must paste visually like Copy as PNG, not as
  // plain text alone. One single clipboard.write({...}) call covering all three formats — NOT
  // sequential writeImage()/writeText() calls, each of which replaces the entire clipboard and
  // would leave only the last format set. `pngFallback` is the guaranteed-compatible raster image
  // (same mechanism as Copy as PNG, above) for any app that only reads the OS image format; `html`
  // is an SVG-embedded <img> for HTML-clipboard-aware destinations, giving real vector fidelity
  // there; `text` is the raw markup, a last-resort fallback for a plain-text-only destination.
  ipcMain.handle('export:copySvgToClipboard', async (_event, svgText: string, pngFallback: ArrayBuffer, transparent?: boolean) => {
    if (transparent === true) {
      await copyTransparentFigure(Buffer.from(pngFallback), svgText) // BG-3: PNG with alpha + a white bitmap + the SVG text and HTML, in one write
      return
    }
    clipboard.write({
      image: nativeImage.createFromBuffer(Buffer.from(pngFallback)),
      html: `<img src="data:image/svg+xml;base64,${Buffer.from(svgText, 'utf8').toString('base64')}">`,
      text: svgText
    })
  })

  // §10.4.1 — Ctrl/Cmd+V into an empty figure cell. Read-only, main-process-only (same
  // contextIsolation reasoning as every write-side method above). `isEmpty()` is nativeImage's own
  // check for "nothing decodable was on the clipboard" — returned as null so the renderer's own
  // silent-no-op convention (matching cellClipboard-empty paste) applies uniformly.
  ipcMain.handle('export:readClipboardImage', (): ArrayBuffer | null => {
    const image = clipboard.readImage()
    if (image.isEmpty()) return null
    const buffer = image.toPNG()
    // Buffer.buffer is typed as ArrayBuffer | SharedArrayBuffer by @types/node, but a plain
    // Buffer (as returned by nativeImage.toPNG(), never created over a SharedArrayBuffer) is
    // always backed by a real ArrayBuffer at runtime.
    return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer
  })
}
