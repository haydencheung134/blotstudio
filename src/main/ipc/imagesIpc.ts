import { locksForImage } from '../db/lockGate'
import { ipcMain } from 'electron'
import { getProjectDb, getProjectRoot } from '../project/currentProject'
import { getDisplayImageDataUrl, getImage, getNativeDisplay, getOriginalImageDataUrl, getPreviewImageDataUrl, getToneMappedDataUrl, resetImageDisplay, updateDisplay, updateResolution, type DisplayUpdate } from '../db/imageRepository'
import { dismissDisplayMigrationNotice } from '../db/displayMigration'
import { applyImageOrientation, countFigureCropsAffectedByFlip } from '../db/imageOrientationRepository'
import { setImageQuantInverted, setQuantControl } from '../db/quantificationRepository'
import { ensureImageStats, toStatsDto } from '../import/imageStats'
import { detectorClippedPerRegion, detectorClippingMask, detectorClippingSummary } from '../display/detectorClippingCache'
import type { OrientationRequest } from '../../shared/imageOrientation'
import type { DisplayNumbers, ImageStatsDto, ResolutionUpdate } from '../../shared/imageTypes'
import { duplicateImages, duplicateOfRecord } from '../db/duplicateImage'
import { kickImageStats } from '../import/imageStats'

export function registerImagesIpc(): void {
  ipcMain.handle('images:get', (_event, id: string) => getImage(getProjectDb(), id))
  // Prompt 301 (DC-1 / DC-5): detector-level clipping from the full-resolution samples (decoded here, cached in memory; the renderer never counts)
  ipcMain.handle('images:detectorClipping', (_event, id: string) => detectorClippingSummary(getProjectDb(), getProjectRoot(), id))
  ipcMain.handle('images:detectorClippingMask', (_event, id: string, gridWidth: number, gridHeight: number) => detectorClippingMask(getProjectDb(), getProjectRoot(), id, gridWidth, gridHeight))
  ipcMain.handle('images:detectorClippedPerRegion', (_event, id: string) => detectorClippedPerRegion(getProjectDb(), getProjectRoot(), id))

  ipcMain.handle('images:getDisplayImage', (_event, id: string, orientation?: number) => getDisplayImageDataUrl(getProjectDb(), getProjectRoot(), id, orientation))
  // §6.6 — editor rendering path's own rendition (preview.jpg, distinct from display.jpg above).
  ipcMain.handle('images:getPreviewImage', (_event, id: string, orientation?: number) => getPreviewImageDataUrl(getProjectDb(), getProjectRoot(), id, orientation))
  // §6.6's export path (renderFigureCellFrameForExport) — unexercised this prompt, written for
  // spec completeness alongside it.
  ipcMain.handle('images:getOriginalImage', (_event, id: string, orientation?: number) => getOriginalImageDataUrl(getProjectDb(), getProjectRoot(), id, orientation))

  // §6B.2 / §6B.7 (Prompt 133): the one display write (Min, Max, Gamma, Invert), Reset (full data range, gamma 1, not inverted), the canvas's native-depth
  // source, and the tone-mapped 8-bit pictures figure cells / exports start from. The old gamma / contrast / brightness chain is gone.
  ipcMain.handle('images:updateDisplay', (_event, id: string, update: DisplayUpdate) => {
    if (typeof id !== 'string' || typeof update !== 'object' || update === null) throw new Error('images:updateDisplay needs an image id and { min, max, gamma }.')
    updateDisplay(getProjectDb(), id, { min: Number(update.min), max: Number(update.max), gamma: Number(update.gamma), ...(update.inverted === undefined ? {} : { inverted: update.inverted === true }) })
  })
  ipcMain.handle('images:dismissMigrationNotice', (_event, id: string) => dismissDisplayMigrationNotice(getProjectDb(), id))
  ipcMain.handle('images:resetDisplay', (_event, id: string) => resetImageDisplay(getProjectDb(), getProjectRoot(), id))
  // Prompt 178: reads only
  ipcMain.handle('images:locks', (_event, id: string) => locksForImage(getProjectDb(), id))
  ipcMain.handle('images:getNativeDisplay', (_event, id: string, source: 'display' | 'preview', orientation?: number) => getNativeDisplay(getProjectDb(), getProjectRoot(), id, source === 'preview' ? 'preview' : 'display', orientation))
  ipcMain.handle('images:getToneMapped', (_event, id: string, source: 'preview' | 'full', orientation?: number, override?: DisplayNumbers | null) =>
    getToneMappedDataUrl(getProjectDb(), getProjectRoot(), id, source === 'full' ? 'full' : 'preview', orientation, override ?? null)
  )

  // §6B.1 (Prompt 132): the per-image statistics (histogram as a number array); computed lazily when missing or stale. Nothing in the UI calls it yet.
  ipcMain.handle('images:getStats', async (_event, id: string): Promise<ImageStatsDto> => {
    if (typeof id !== 'string' || id.length === 0) throw new Error('images:getStats needs an image id.')
    return toStatsDto(await ensureImageStats(getProjectDb(), getProjectRoot(), id))
  })

  ipcMain.handle('images:updateResolution', (_event, id: string, values: ResolutionUpdate) => {
    updateResolution(getProjectDb(), id, values)
  })

  // rev 166, §8.9.3 — lives in quantificationRepository.ts (touches quantification_regions'
  // invalidation in the same mutateMany() as the flip), exposed here since it's an images:* verb.
  ipcMain.handle('images:setQuantInverted', (_event, id: string, inverted: boolean) => {
    setImageQuantInverted(getProjectDb(), id, inverted)
  })

  // rev 194, §8.9.12 — the set's loading-control flag (quantificationRepository.ts).
  ipcMain.handle('images:setQuantControl', (_event, id: string, on: boolean) => setQuantControl(getProjectDb(), id, on))

  // §8.7.1 — one mutateMany() command per call (whole set when the image belongs to one).
  ipcMain.handle('images:applyOrientation', (_event, ids: string[], op: OrientationRequest, wholeSet?: boolean) => applyImageOrientation(getProjectDb(), ids, op, wholeSet === true))
  // Prompt 302 (DU-2): `Duplicate image` - one undo step for every id given; (DU-3) the `Copy of "<name>"` record of one image (null = not a copy)
  ipcMain.handle('images:duplicate', (_event, ids: string[]) => {
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) throw new Error('images:duplicate needs a list of image ids.')
    const result = duplicateImages(getProjectDb(), getProjectRoot(), ids)
    kickImageStats(getProjectDb(), getProjectRoot(), result.copies.map((c) => c.copyId))
    return result
  })
  ipcMain.handle('images:copyOf', (_event, id: string) => (typeof id === 'string' ? duplicateOfRecord(getProjectDb(), id) : null))
  ipcMain.handle('images:countFlipFigureCrops', (_event, ids: string[], op: OrientationRequest, wholeSet?: boolean) => countFigureCropsAffectedByFlip(getProjectDb(), ids, op, wholeSet === true))
}
