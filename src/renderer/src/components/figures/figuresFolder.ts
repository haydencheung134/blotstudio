// Prompt 272 (spec Rev 326 FF-1) - the library's Figures folder from the renderer side: the figure is drawn by the Gallery's export renderer (the SVG the PDF is
// printed from, and the PNG with the current Figure background) and main writes `<library>/Figures/<folders>/<name>/<name>.pdf` + `.png`. Used after each
// `Save to library` (Finish ▾), by Settings > Storage `Write all figures now`, and after a Recycle Bin restore. Nothing here edits a figure.
import { renderExportPng, renderSvg } from '../gallery/galleryExport'
import { emptyLayoutRecord } from './figureExport'
import { readFigureBackground } from './figureBackground'
import type { FigureFolderWriteResult } from '../../../../shared/storageTypes'
import { userErrorText } from '../../../../shared/userErrorText'

export async function writeFigureFolder(panelId: string): Promise<FigureFolderWriteResult> {
  try {
    const layout = emptyLayoutRecord()
    const { svg } = await renderSvg(panelId, layout)
    const background = await readFigureBackground()
    const png = await renderExportPng(panelId, undefined, background)
    return await window.api.storage.writeFigureFolder({ panelId, svg, layout, png: await png.blob.arrayBuffer() })
  } catch (error) {
    return { state: 'failed', reason: userErrorText(error) ?? 'the figure could not be drawn' }
  }
}

// after `Save to library`: only while the setting is on and the library may be written (main says so); a failure is logged, never shown over the save's own toast
export function writeFigureFolderAfterSave(panelId: string): void {
  void window.api.storage
    .figuresForFolder()
    .then((list) => (list.enabled && list.blocked === null ? writeFigureFolder(panelId) : null))
    .then((result) => {
      if (result && result.state === 'failed') console.warn(`[BlotStudio] Figures folder not written: ${result.reason}`)
    })
    .catch(() => undefined)
}

// after a Recycle Bin restore: the restored figures whose folder was removed are written again
export function rewriteRestoredFigures(): void {
  void window.api.storage
    .restoredFigures()
    .then(async (figures) => {
      for (const figure of figures) await writeFigureFolder(figure.id)
    })
    .catch(() => undefined)
}
