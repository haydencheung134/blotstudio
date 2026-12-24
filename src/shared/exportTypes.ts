// §10.9 — the generic (not figure-panel-specific) save-path/file-write IPC surface. No such
// mechanism existed anywhere in this codebase before this prompt.
export interface ExportApi {
  // Returns the chosen absolute path, or null if the user cancelled the dialog.
  showSaveDialog(defaultFileName: string, extensionLabel: string, extension: string): Promise<string | null>
  writeTextFile(filePath: string, content: string): Promise<void>
  writeBinaryFile(filePath: string, data: ArrayBuffer): Promise<void>
  // §10.9.1's `Copy as ▾` — sibling methods, not a modification of the three above. Both must
  // cross into main (contextIsolation), same reasoning as Copy as Image's clipboard write (§8.3.6,
  // rasterizeCrop.ts's own header comment): Electron's clipboard/nativeImage modules are
  // main-process-only.
  // BG-3 (Prompt 268): `transparent` = the PNG has a transparent background; main then writes the PNG (with alpha) and a bitmap flattened on white in one write
  copyImageToClipboard(data: ArrayBuffer, transparent?: boolean): Promise<void>
  // `Copy as SVG` — corrected 2026-08-25: must paste visually like Copy as PNG, not as plain text
  // alone. `pngFallback` is the SAME panel state rendered via exportPanelToPng (renderer sends
  // both), so main can perform one clipboard.write({ image, html, text }) covering every
  // destination app's own preferred format — see exportIpc.ts's handler for the exact three fields.
  copySvgToClipboard(svgText: string, pngFallback: ArrayBuffer, transparent?: boolean): Promise<void>
  // §10.4.1 — Ctrl/Cmd+V into an empty figure cell, read-only clipboard READ (same
  // contextIsolation reasoning as the write-side methods above: Electron's clipboard module is
  // main-process-only). Returns the current clipboard image as PNG bytes (nativeImage.toPNG()),
  // or null if the clipboard currently holds no image at all.
  readClipboardImage(): Promise<ArrayBuffer | null>
}
