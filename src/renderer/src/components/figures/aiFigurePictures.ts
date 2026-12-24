// Prompt 234 (spec 10D AI-21) - the app quietly saves a PICTURE of a figure for the AI assistant after it changes, only while AI access is on and `Figures and charts`
// is ticked (main checks both on every step and refuses otherwise). The figure the user is looking at is saved after its change (and when it is opened, if its saved
// picture is older); a figure that already has a picture is saved again after it changes (any write the figure's drawing depends on); every other figure waits for
// `Prepare all figures now`. Rules (DEFAULTS): 3 s with no edit, then the app idle and no mouse button held (never during a drag), one figure at a time, drawn by
// exportPanelToPng (the PNG export's own drawing code) at a long edge of at most 1568 px (a small figure not enlarged past 2 x). main writes the file into
// <userData>/ai-figure-pictures (never the library) only when the figure's fingerprint is still the one this drawing was made from. A failure goes to the main log only.
import { exportPanelToPng, type PngExportOptions } from './figureExport'
import { subscribeDataChanged } from '../../state/dataInvalidation'
import { repairGridForDrawing } from '../../../../shared/figureGridInvariants'
import { AI_FIGURE_LARGE_EDGE, AI_FIGURE_LARGE_MAX_SCALE, AI_FIGURE_MAX_EDGE, AI_FIGURE_MAX_SCALE, AI_FIGURE_QUIET_MS, type AiPrepareProgress } from '../../../../shared/aiAssistantTypes'
import type { FigureCellRow, FigurePanelContents } from '../../../../shared/figurePanelTypes'
import { userErrorText } from '../../../../shared/userErrorText'

export const AI_FIGURE_EXPORT_OPTIONS: PngExportOptions = { maxLongEdgePx: AI_FIGURE_MAX_EDGE, maxScale: AI_FIGURE_MAX_SCALE }
// Prompt 263 (FL-3): the same drawing at up to 4096 px long edge, saved beside it for the assistant's region zoom
export const AI_FIGURE_LARGE_EXPORT_OPTIONS: PngExportOptions = { maxLongEdgePx: AI_FIGURE_LARGE_EDGE, maxScale: AI_FIGURE_LARGE_MAX_SCALE }
// the tables a figure's drawing reads (as the figure editor and the Gallery listen to them)
const TABLES = ['figure_panels', 'figure_rows', 'figure_cells', 'cell_groups', 'panel_shapes', 'images', 'annotations', 'mw_marks', 'quantification_regions', 'filesystem_items']
const MAX_CHANGED_RETRIES = 3

let openFigureId: string | null = null
const pending = new Set<string>() // figures to look at after the next quiet spell
let sweepWanted = false // a figure that has a picture may have changed or been deleted
let lastEditAt = 0
let timer: ReturnType<typeof setTimeout> | null = null
let pointerHeld = false
let chain: Promise<unknown> = Promise.resolve() // one figure at a time, background saves and Prepare alike
const changedRetries = new Map<string, number>()

// ---------------------------------------------------------------- drawing
async function loadForDrawing(figureId: string): Promise<{ contents: FigurePanelContents; cellsByRow: Map<string, FigureCellRow[]>; groupsById: Map<string, FigurePanelContents['groups'][number]> } | null> {
  const raw = await window.api.figurePanels.get(figureId)
  if (!raw) return null
  const contents = repairGridForDrawing(raw).contents // as the editor (and its Export) draws a figure: stored grid problems mended in memory only
  const cellsByRow = new Map<string, FigureCellRow[]>()
  for (const row of contents.rows) cellsByRow.set(row.id, [])
  for (const cell of contents.cells) cellsByRow.get(cell.row_id)?.push(cell)
  return { contents, cellsByRow, groupsById: new Map(contents.groups.map((g) => [g.id, g])) }
}

// the figure drawn by the PNG export's own code (no dialog), at the given options
export async function drawFigurePng(figureId: string, options: PngExportOptions): Promise<{ blob: Blob; width: number; height: number; scale: number } | null> {
  const f = await loadForDrawing(figureId)
  if (!f) return null
  const r = await exportPanelToPng(f.contents.panel, f.contents.rows, f.cellsByRow, f.groupsById, f.contents.shapes, undefined, options)
  return { blob: r.blob, width: r.width, height: r.height, scale: r.scale }
}

type SaveResult = 'saved' | 'current' | 'changed' | 'off' | 'gone' | 'failed'

async function saveOne(figureId: string): Promise<SaveResult> {
  try {
    if (await window.api.aiAssistants.figurePictureCurrent(figureId)) return 'current'
    const f = await loadForDrawing(figureId) // reading the figure may refresh a live chart's stored values: the fingerprint is taken AFTER it
    if (!f) return 'gone'
    const fingerprint = await window.api.aiAssistants.figureFingerprint(figureId)
    if (!fingerprint) return 'gone'
    // the large one first: the standard picture is then the last drawing, as it was before the large one existed
    const big = await exportPanelToPng(f.contents.panel, f.contents.rows, f.cellsByRow, f.groupsById, f.contents.shapes, undefined, AI_FIGURE_LARGE_EXPORT_OPTIONS)
    const r = await exportPanelToPng(f.contents.panel, f.contents.rows, f.cellsByRow, f.groupsById, f.contents.shapes, undefined, AI_FIGURE_EXPORT_OPTIONS)
    const large = { png: await big.blob.arrayBuffer(), width: big.width, height: big.height, scale: big.scale }
    const outcome = await window.api.aiAssistants.saveFigurePicture(figureId, fingerprint, await r.blob.arrayBuffer(), r.width, r.height, r.scale, large)
    if (outcome === 'changed') {
      const n = (changedRetries.get(figureId) ?? 0) + 1
      changedRetries.set(figureId, n)
      if (n < MAX_CHANGED_RETRIES) pending.add(figureId)
    } else changedRetries.delete(figureId)
    return outcome
  } catch (error) {
    void window.api.aiAssistants.logFigurePictureFailure(`figure ${figureId}: ${userErrorText(error) ?? 'unknown error'}`).catch(() => undefined)
    return 'failed'
  }
}

function serial<T>(work: () => Promise<T>): Promise<T> {
  const next = chain.then(work, work)
  chain = next.catch(() => undefined)
  return next
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

// the app is idle: no mouse button held and the browser has a free moment
async function untilIdle(): Promise<void> {
  while (pointerHeld) await sleep(250)
  await new Promise<void>((resolve) => {
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(() => resolve(), { timeout: 2000 })
    else setTimeout(resolve, 50)
  })
}

// ---------------------------------------------------------------- the background saver
function schedule(delay = AI_FIGURE_QUIET_MS): void {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    void run()
  }, delay)
}

async function run(): Promise<void> {
  const quietFor = Date.now() - lastEditAt
  if (quietFor < AI_FIGURE_QUIET_MS) return schedule(AI_FIGURE_QUIET_MS - quietFor)
  if (pointerHeld) return schedule(500)
  await serial(async () => {
    if (!(await window.api.aiAssistants.figurePicturesOn().catch(() => false))) {
      pending.clear()
      sweepWanted = false
      return
    }
    if (sweepWanted) {
      sweepWanted = false
      for (const id of await window.api.aiAssistants.sweepFigurePictures().catch(() => [] as string[])) pending.add(id)
    }
    const startedAt = Date.now()
    while (pending.size > 0) {
      if (lastEditAt > startedAt) return // edited meanwhile: the next quiet spell carries on
      await untilIdle()
      if (lastEditAt > startedAt) return
      const id = openFigureId && pending.has(openFigureId) ? openFigureId : [...pending][0]
      pending.delete(id)
      await saveOne(id)
    }
  })
  if (pending.size > 0) schedule()
}

function onDataChanged(): void {
  lastEditAt = Date.now()
  if (openFigureId) pending.add(openFigureId)
  sweepWanted = true
  schedule()
}

// the figure editor reports the figure it shows (null when none): it is looked at after a quiet spell (saved if its picture is missing or older)
export function noteAiFigureShown(figureId: string | null): void {
  if (figureId === openFigureId) return
  openFigureId = figureId
  if (figureId) {
    pending.add(figureId)
    schedule()
  }
}

let started = false
export function startAiFigurePictures(): () => void {
  if (started) return () => undefined
  started = true
  const unsubs = TABLES.map((t) => subscribeDataChanged(t, onDataChanged))
  const down = (): void => {
    pointerHeld = true
  }
  const up = (): void => {
    pointerHeld = false
  }
  window.addEventListener('pointerdown', down, true)
  window.addEventListener('pointerup', up, true)
  window.addEventListener('pointercancel', up, true)
  window.addEventListener('blur', up)
  sweepWanted = true
  schedule()
  return () => {
    started = false
    unsubs.forEach((u) => u())
    window.removeEventListener('pointerdown', down, true)
    window.removeEventListener('pointerup', up, true)
    window.removeEventListener('pointercancel', up, true)
    window.removeEventListener('blur', up)
    if (timer) clearTimeout(timer)
  }
}

// ---------------------------------------------------------------- Prepare all figures now
let progress: AiPrepareProgress | null = null
let stopWanted = false
const progressListeners = new Set<() => void>()
function emitProgress(next: AiPrepareProgress | null): void {
  progress = next
  for (const l of progressListeners) l()
}
export function subscribePrepareProgress(listener: () => void): () => void {
  progressListeners.add(listener)
  return () => progressListeners.delete(listener)
}
export function prepareProgress(): AiPrepareProgress | null {
  return progress
}

export async function prepareAllFigures(): Promise<void> {
  if (progress?.running) return
  stopWanted = false
  emitProgress({ running: true, done: 0, total: 0, stopped: false })
  const ids = await window.api.aiAssistants.figuresForPictures().catch(() => [] as string[])
  let done = 0
  emitProgress({ running: true, done, total: ids.length, stopped: false })
  for (const id of ids) {
    if (stopWanted) break
    await untilIdle()
    if (stopWanted) break
    const outcome = await serial(async () => ((await window.api.aiAssistants.figurePicturesOn().catch(() => false)) ? saveOne(id) : 'off'))
    if (outcome === 'off') {
      stopWanted = true
      break
    }
    done += 1
    emitProgress({ running: true, done, total: ids.length, stopped: false })
  }
  emitProgress({ running: false, done, total: ids.length, stopped: stopWanted })
}

export function stopPreparing(): void {
  stopWanted = true
}

// test hooks (read-only: they draw, they never save): a figure drawn by the export code at a chosen density, as base64 PNG, and the saver's state
async function blobBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}
if (typeof window !== 'undefined') {
  ;(window as unknown as { __BS_AI_FIGURE_TEST?: unknown }).__BS_AI_FIGURE_TEST = {
    exportAt: async (figureId: string, scale: number) => {
      const r = await drawFigurePng(figureId, { scale })
      return r ? { png: await blobBase64(r.blob), width: r.width, height: r.height, scale: r.scale } : null
    },
    state: () => ({ openFigureId, pending: [...pending], pointerHeld, progress })
  }
}
