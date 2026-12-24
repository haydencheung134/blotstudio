// Prompt 166 (spec 10C RP-1) - `Create review package` from a Gallery album (default name = the album's name) or the Gallery selection bar (default
// `Review package`). The renderer draws each figure with the Export renderers (PNG 3x on white, SVG); main builds, zips and hashes the package.
import { showToast } from '../../state/toast'
import { notifyDataChanged } from '../../state/dataInvalidation'
import { renderExportPng, renderSvg } from './galleryExport'
import { startJob } from './galleryJobs'
import { emptyLayoutRecord } from '../figures/figureExport'
import type { FigureRef } from './galleryActions'
import type { ReviewFigureRender, ReviewPackageResult } from '../../../../shared/reviewPackageTypes'
import { userErrorText } from '../../../../shared/userErrorText'

export async function createReviewPackage(items: FigureRef[], defaultName: string, albumId: string | null, onDone: (result: ReviewPackageResult) => void): Promise<void> {
  if (items.length === 0) {
    showToast('There are no figures to pack.', 'error')
    return
  }
  const filePath = await window.api.reviewPackage.pickSavePath(defaultName)
  if (!filePath) return
  const job = startJob(`Creating review package: drawing ${items.length} figure${items.length === 1 ? '' : 's'}`, items.length + 1)
  if (!job) {
    showToast('Another copy or save is still running.', 'error')
    return
  }
  let poll: ReturnType<typeof setInterval> | null = null
  try {
    const figures: ReviewFigureRender[] = []
    for (const item of items) {
      if (job.isCancelled()) {
        showToast('Review package cancelled; nothing was written.')
        return
      }
      const layout = emptyLayoutRecord()
      const png = await renderExportPng(item.id, layout)
      const svg = await renderSvg(item.id)
      figures.push({ panelId: item.id, title: item.title, png: await png.blob.arrayBuffer(), svg: svg.svg, layout, failedCropCells: png.failedCropCells, sourceChangedSinceLock: png.sourceChangedSinceLock })
      job.tick()
    }
    const jobId = crypto.randomUUID()
    poll = setInterval(() => {
      void window.api.reviewPackage.progress(jobId).then((p) => {
        if (p) job.setLabel(`Creating review package: ${p.phase}${p.total > 0 ? ` (${p.done} of ${p.total})` : ''}`)
      })
    }, 400)
    const outcome = await window.api.reviewPackage.create({ jobId, filePath, albumId, figures })
    // Prompt 178 (LK-3): main locked the chosen figures (or took the lock back after a failure): every figure view re-reads
    notifyDataChanged('figure_panels')
    job.tick()
    if (!outcome.ok) showToast(outcome.reason, 'error')
    else {
      onDone(outcome.result)
      if (outcome.result.warnings.length > 0) showToast(`Review package created; ${outcome.result.warnings.join('; ')}`, 'error')
    }
  } catch (e) {
    showToast(userErrorText(e) ?? 'Could not create the review package.', 'error')
  } finally {
    if (poll) clearInterval(poll)
    job.finish()
  }
}
