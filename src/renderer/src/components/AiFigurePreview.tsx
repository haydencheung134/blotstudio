import { useEffect, useState } from 'react'
import { exportPanelToSvg } from './figures/figureExport'
import type { CellGroupRow, FigureCellRow } from '../../../shared/figurePanelTypes'

// Prompt 306 (spec Rev 338 AF-2) - the `new_figure` card's preview: the figure an AI assistant proposed, drawn by the app's own figure renderer (the SVG export) from the rows
// Accept would write, built in memory by main (nothing saved). New crops exist only in that memory: their cells are drawn from the picture's rects. DEFAULT: at most 480 px wide.
export const FIGURE_PREVIEW_MAX_WIDTH = 480

function AiFigurePreview({ suggestionId, name }: { suggestionId: string; name: string }): JSX.Element {
  const [src, setSrc] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let alive = true
    setSrc(null)
    setFailed(false)
    void (async () => {
      try {
        const preview = await window.api.aiSuggestions.previewFigure(suggestionId)
        if (!preview) throw new Error('no preview')
        const { panel, rows, cells, groups } = preview.contents
        const cellsByRow = new Map<string, FigureCellRow[]>(rows.map((r) => [r.id, []]))
        for (const c of cells) cellsByRow.get(c.row_id)?.push(c)
        const groupsById = new Map<string, CellGroupRow>(groups.map((g) => [g.id, g]))
        const result = await exportPanelToSvg(panel, rows, cellsByRow, groupsById, [], undefined, async (id) => preview.cropImages[id] ?? null)
        if (alive) setSrc(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(result.svg)}`)
      } catch {
        if (alive) setFailed(true)
      }
    })()
    return () => {
      alive = false
    }
  }, [suggestionId])
  if (failed) return <p className="bs-ai-suggestions-note">The preview could not be drawn.</p>
  if (!src) return <p className="bs-ai-suggestions-note">Drawing the preview…</p>
  return (
    <div className="bs-ai-figure-preview">
      <img src={src} alt={`Preview of the figure "${name}"`} style={{ maxWidth: FIGURE_PREVIEW_MAX_WIDTH }} data-ai-figure-preview={suggestionId} />
    </div>
  )
}

export default AiFigurePreview
