// §10A.5 - the Gallery's copy / save actions on one or more figures. Each renders through the existing export renderer (galleryExport.ts), runs several
// figures as a cancellable job with progress, and reports with a toast. Nothing here edits a figure and nothing is written to the Clipboard window's history.
import { showToast } from '../../state/toast'
import { EXPORTED_WITH_AUTHOR_DISPLAY, isExploring } from '../../state/exploreDisplay'
import { uniqueFileNames } from '../../../../shared/galleryFileNames'
import { stitchLayout } from '../../../../shared/galleryStitch'
import { renderExportPng, renderFullBitmap, renderSvg } from './galleryExport'
import { readFigureBackground } from '../figures/figureBackground'
import { startJob } from './galleryJobs'
import { emptyLayoutRecord } from '../figures/figureExport'
import { formatBytes } from '../../../../shared/storageTypes'
import { userErrorText } from '../../../../shared/userErrorText'

export interface FigureRef {
  id: string
  title: string
}

export const MAX_ONE_IMAGE = 25
// Each figure is drawn into the one picture at most this wide, to keep memory sane for a big selection (a single figure's own Copy is full resolution).
const ONE_IMAGE_MAX_PART_WIDTH = 2400

const busy = (): void => showToast('Another copy or save is still running.', 'error')
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`
const failedNote = (failed: number): string => (failed > 0 ? ` (${plural(failed, 'crop cell')} could not be rendered and left blank)` : '')

// A single figure `Copy` = the normal image copy (§10.9.1); several = separate image files on the clipboard.
export async function copyFigures(items: FigureRef[]): Promise<void> {
  if (items.length === 0) return
  if (items.length === 1) {
    const job = startJob(`Copying “${items[0].title}”`, 1)
    if (!job) return busy()
    try {
      const background = await readFigureBackground()
      const r = await renderExportPng(items[0].id, undefined, background)
      await window.api.export.copyImageToClipboard(await r.blob.arrayBuffer(), background === 'transparent')
      showToast(`Copied “${items[0].title}” to the clipboard${failedNote(r.failedCropCells)}`)
    } catch (e) {
      showToast(userErrorText(e) ?? 'Could not copy.', 'error')
    } finally {
      job.finish()
    }
    return
  }
  const job = startJob(`Copying ${items.length} figures`, items.length)
  if (!job) return busy()
  const batchId = crypto.randomUUID()
  const names = uniqueFileNames(items.map((i) => i.title), 'png')
  let failed = 0
  const background = await readFigureBackground() // BG-2: the files staged for the clipboard follow the setting too
  try {
    for (let i = 0; i < items.length; i += 1) {
      if (job.isCancelled()) {
        await window.api.gallery.discardCopyBatch(batchId)
        showToast('Copy cancelled')
        return
      }
      const r = await renderExportPng(items[i].id, undefined, background)
      failed += r.failedCropCells
      await window.api.gallery.stageCopyFile(batchId, names[i], await r.blob.arrayBuffer())
      job.tick()
    }
    if (job.isCancelled()) {
      await window.api.gallery.discardCopyBatch(batchId)
      showToast('Copy cancelled')
      return
    }
    await window.api.gallery.copyStagedFiles(batchId, names)
    showToast(`Copied ${items.length} figures as image files — paste them into PowerPoint, Word or Slack${failedNote(failed)}`)
  } catch (e) {
    await window.api.gallery.discardCopyBatch(batchId).catch(() => undefined)
    showToast(userErrorText(e) ?? 'Could not copy.', 'error')
  } finally {
    job.finish()
  }
}

// All the figures in one tidy picture (grid, small gaps, white).
export async function copyAsOneImage(items: FigureRef[]): Promise<void> {
  if (items.length === 0) return
  if (items.length > MAX_ONE_IMAGE) return showToast(`Copy as one image takes up to ${MAX_ONE_IMAGE} figures.`, 'error')
  const job = startJob(`Combining ${plural(items.length, 'figure')}`, items.length + 1)
  if (!job) return busy()
  const parts: ImageBitmap[] = []
  let failed = 0
  try {
    for (const item of items) {
      if (job.isCancelled()) return showToast('Copy cancelled')
      const { bitmap, failedCropCells } = await renderFullBitmap(item.id)
      failed += failedCropCells
      if (bitmap.width > ONE_IMAGE_MAX_PART_WIDTH) {
        const h = Math.round((bitmap.height * ONE_IMAGE_MAX_PART_WIDTH) / bitmap.width)
        const small = await createImageBitmap(bitmap, { resizeWidth: ONE_IMAGE_MAX_PART_WIDTH, resizeHeight: h, resizeQuality: 'high' })
        bitmap.close()
        parts.push(small)
      } else parts.push(bitmap)
      job.tick()
    }
    if (job.isCancelled()) return showToast('Copy cancelled')
    const layout = stitchLayout(parts.map((p) => ({ width: p.width, height: p.height })))
    const canvas = new OffscreenCanvas(layout.width, layout.height)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('No 2D context')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, layout.width, layout.height)
    ctx.imageSmoothingQuality = 'high'
    parts.forEach((p, i) => ctx.drawImage(p, layout.placements[i].x, layout.placements[i].y, layout.placements[i].width, layout.placements[i].height))
    await window.api.export.copyImageToClipboard(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer())
    job.tick()
    showToast(`Copied ${plural(items.length, 'figure')} as one image${failedNote(failed)}`)
  } catch (e) {
    showToast(userErrorText(e) ?? 'Could not copy.', 'error')
  } finally {
    parts.forEach((p) => p.close())
    job.finish()
  }
}

// One figure as SVG (vector for editors that read it, with the PNG fallback every app understands) - the same clipboard shape as My Figures' Copy as SVG.
export async function copyAsSvg(item: FigureRef): Promise<void> {
  const job = startJob(`Copying “${item.title}” as SVG`, 1)
  if (!job) return busy()
  try {
    const svg = await renderSvg(item.id)
    const background = await readFigureBackground()
    const png = await renderExportPng(item.id, undefined, background) // BG-2: the PNG fallback follows the setting
    await window.api.export.copySvgToClipboard(svg.svg, await png.blob.arrayBuffer(), background === 'transparent')
    showToast(`Copied “${item.title}” as SVG${failedNote(svg.failedCropCells)}`)
  } catch (e) {
    showToast(userErrorText(e) ?? 'Could not copy.', 'error')
  } finally {
    job.finish()
  }
}

export type SaveFormat = 'png' | 'svg' | 'tiff'
const SAVE_EXTENSION: Record<SaveFormat, string> = { png: 'png', svg: 'svg', tiff: 'tif' } // GA-1: a TIFF is `<figure>.tif`, as `as TIFF` names it

// Writes the figures into a folder the user picks, titles as file names (duplicate-safe, never overwriting).
export async function saveToFolder(items: FigureRef[], format: SaveFormat): Promise<void> {
  if (items.length === 0) return
  const folder = await window.api.gallery.pickFolder()
  if (!folder) return
  const job = startJob(`Saving ${plural(items.length, 'figure')}`, items.length)
  if (!job) return busy()
  const names = uniqueFileNames(items.map((i) => i.title), SAVE_EXTENSION[format])
  let saved = 0
  let failed = 0
  // Prompt 161 (spec 10B, FP-1): one Figure Passport per figure. IR-8 (Prompt 239): always, into the library's passports folder (nothing beside the files).
  let passports = 0
  let passportBytes = 0
  const passportProblems: string[] = []
  const background = format === 'png' ? await readFigureBackground() : 'white' // BG-2: TIFF is always white (no alpha); SVG has no background
  try {
    for (let i = 0; i < items.length; i += 1) {
      if (job.isCancelled()) break
      const layout = emptyLayoutRecord()
      const r = format === 'svg' ? await renderSvg(items[i].id, layout) : await renderExportPng(items[i].id, layout, background)
      failed += r.failedCropCells
      const data = 'svg' in r ? r.svg : await r.blob.arrayBuffer()
      const jobId = crypto.randomUUID()
      const written = await window.api.passport.writeFigureInFolder({ jobId, panelId: items[i].id, folder, fileName: names[i], format, data, layout, background, failedCropCells: r.failedCropCells, sourceChangedSinceLock: r.sourceChangedSinceLock })
      if (written.passport.state === 'written') {
        passports += 1
        passportBytes += written.passport.sizeBytes
        passportProblems.push(...written.passport.warnings.map((w) => `${items[i].title}: ${w}`))
      } else if (written.passport.state === 'failed') passportProblems.push(`${items[i].title}: passport not written: ${written.passport.reason}`)
      saved += 1
      job.tick()
    }
    const passportNote = passports > 0 ? `, with ${plural(passports, 'Figure Passport')} in the library's passports folder (${formatBytes(passportBytes)})` : ''
    if (job.isCancelled()) showToast(`Save cancelled — ${plural(saved, 'file')} written to ${folder}${passportNote}`)
    else showToast(`Saved ${plural(saved, 'figure')} to ${folder}${passportNote}${failedNote(failed)}`)
    if (passportProblems.length > 0) showToast(`Figures saved; ${passportProblems.join('; ')}`, 'error')
    if (saved > 0 && isExploring()) showToast(EXPORTED_WITH_AUTHOR_DISPLAY) // Prompt 167 (RP-11): explored values never reach a file
  } catch (e) {
    showToast(`${userErrorText(e) ?? 'Could not save.'}${saved > 0 ? ` (${plural(saved, 'file')} were saved)` : ''}`, 'error')
  } finally {
    job.finish()
  }
}

// PDF-1 (Prompt 269): `Save as PDF` of a selection or an album: ONE file, one figure per page, in the Gallery's order; the save dialog names it after the album, the one
// figure, or `<first figure> and <n> more`. Every figure gets its passport in the library as for every other save.
export function pdfFileTitle(items: FigureRef[], albumName?: string): string {
  if (albumName && albumName.trim()) return albumName.trim()
  if (items.length === 1) return items[0].title
  return `${items[0].title} and ${items.length - 1} more`
}

export async function saveAsPdf(items: FigureRef[], albumName?: string): Promise<void> {
  if (items.length === 0) return
  const title = pdfFileTitle(items, albumName)
  const filePath = await window.api.export.showSaveDialog(`${uniqueFileNames([title], 'pdf')[0]}`, 'PDF', 'pdf')
  if (!filePath) return
  const job = startJob(`Saving ${plural(items.length, 'figure')} as PDF`, items.length + 1)
  if (!job) return busy()
  let failed = 0
  try {
    const pages = []
    for (const item of items) {
      if (job.isCancelled()) return showToast('Save cancelled')
      const layout = emptyLayoutRecord()
      const r = await renderSvg(item.id, layout)
      failed += r.failedCropCells
      pages.push({ panelId: item.id, svg: r.svg, layout, failedCropCells: r.failedCropCells, sourceChangedSinceLock: r.sourceChangedSinceLock })
      job.tick()
    }
    if (job.isCancelled()) return showToast('Save cancelled')
    const saved = await window.api.passport.writeFigurePdf({ jobId: crypto.randomUUID(), title, target: 'file', filePath, pages })
    job.tick()
    const passports = saved.outcomes.filter((o) => o.state === 'written')
    const passportBytes = passports.reduce((sum, o) => sum + (o.state === 'written' ? o.sizeBytes : 0), 0)
    const passportNote = passports.length > 0 ? `, with ${plural(passports.length, 'Figure Passport')} in the library's passports folder (${formatBytes(passportBytes)})` : ''
    showToast(`Saved ${plural(saved.pageCount, 'figure')} as one PDF: ${filePath}${passportNote}${failedNote(failed)}`)
    const problems = saved.outcomes.flatMap((o, i) => (o.state === 'failed' ? [`${items[i].title}: passport not written: ${o.reason}`] : o.state === 'written' ? o.warnings.map((w) => `${items[i].title}: ${w}`) : []))
    if (problems.length > 0) showToast(`PDF saved; ${problems.join('; ')}`, 'error')
    for (const note of saved.fontNotes) showToast(note)
    if (isExploring()) showToast(EXPORTED_WITH_AUTHOR_DISPLAY)
  } catch (e) {
    showToast(userErrorText(e) ?? 'PDF could not be written.', 'error')
  } finally {
    job.finish()
  }
}
