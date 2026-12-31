// §10A.5 - render a figure for Copy / Save / the renditions, through the EXISTING export renderer (exportPanelToPng / exportPanelToSvg: the same pass the
// My Figures Export and Copy as use), off the editing canvas. Gallery pictures sit on WHITE (the published look), so PNGs are composed onto white here.
import { exportPanelToPng, exportPanelToSvg } from '../figures/figureExport'
import type { FigurePanelContents } from '../../../../shared/figurePanelTypes'
import type { ExportLayoutRecord } from '../../../../shared/passport/passportTypes'

export interface LoadedFigure {
  contents: FigurePanelContents
  cellsByRow: Map<string, FigurePanelContents['cells']>
  groupsById: Map<string, FigurePanelContents['groups'][number]>
}

export async function loadFigure(figureId: string): Promise<LoadedFigure> {
  const contents = await window.api.figurePanels.get(figureId)
  if (!contents) throw new Error('The figure no longer exists')
  const cellsByRow = new Map<string, FigurePanelContents['cells']>()
  for (const row of contents.rows) cellsByRow.set(row.id, [])
  for (const cell of contents.cells) cellsByRow.get(cell.row_id)?.push(cell)
  return { contents, cellsByRow, groupsById: new Map(contents.groups.map((g) => [g.id, g])) }
}

// White background, optionally scaled to `width` (never enlarged).
export async function composeOnWhite(source: ImageBitmap, width: number = source.width): Promise<Blob> {
  const w = Math.max(1, Math.min(width, source.width))
  const h = Math.max(1, Math.round((source.height * w) / source.width))
  const canvas = new OffscreenCanvas(w, h)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('No 2D context')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, w, h)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, 0, 0, w, h)
  return canvas.convertToBlob({ type: 'image/png' })
}

// The figure's full-resolution render (3x its own units, transparent) as a bitmap. The caller closes it.
// `layout` (Prompt 161): filled with where each crop was drawn, for the Figure Passport; it changes nothing that is drawn.
export async function renderFullBitmap(figureId: string, layout?: ExportLayoutRecord): Promise<{ bitmap: ImageBitmap; failedCropCells: number; sourceChangedSinceLock: boolean }> {
  const f = await loadFigure(figureId)
  const exported = await exportPanelToPng(f.contents.panel, f.contents.rows, f.cellsByRow, f.groupsById, f.contents.shapes, layout)
  return { bitmap: await createImageBitmap(exported.blob), failedCropCells: exported.failedCropCells, sourceChangedSinceLock: exported.sourceChangedSinceLock }
}

// Prompt 166: the PNG exactly as My Figures `Export as PNG` writes it (3x; on white since EX-2), bytes untouched - the review package's standard file.
// BG-2 (Prompt 268): `background` (default white; the review package and the redraw check stay white) - the Gallery's Copy and Save pass the Settings > Export choice.
export async function renderExportPng(figureId: string, layout?: ExportLayoutRecord, background: 'transparent' | 'white' = 'white'): Promise<{ blob: Blob; failedCropCells: number; sourceChangedSinceLock: boolean }> {
  const f = await loadFigure(figureId)
  const exported = await exportPanelToPng(f.contents.panel, f.contents.rows, f.cellsByRow, f.groupsById, f.contents.shapes, layout, { background })
  return { blob: exported.blob, failedCropCells: exported.failedCropCells, sourceChangedSinceLock: exported.sourceChangedSinceLock }
}

// Full-resolution PNG on white.
export async function renderPngOnWhite(figureId: string, layout?: ExportLayoutRecord): Promise<{ blob: Blob; width: number; height: number; failedCropCells: number; sourceChangedSinceLock: boolean }> {
  const { bitmap, failedCropCells, sourceChangedSinceLock } = await renderFullBitmap(figureId, layout)
  try {
    return { blob: await composeOnWhite(bitmap), width: bitmap.width, height: bitmap.height, failedCropCells, sourceChangedSinceLock }
  } finally {
    bitmap.close()
  }
}

export async function renderSvg(figureId: string, layout?: ExportLayoutRecord): Promise<{ svg: string; failedCropCells: number; sourceChangedSinceLock: boolean }> {
  const f = await loadFigure(figureId)
  const result = await exportPanelToSvg(f.contents.panel, f.contents.rows, f.cellsByRow, f.groupsById, f.contents.shapes, layout)
  return { svg: result.svg, failedCropCells: result.failedCropCells, sourceChangedSinceLock: result.sourceChangedSinceLock }
}
