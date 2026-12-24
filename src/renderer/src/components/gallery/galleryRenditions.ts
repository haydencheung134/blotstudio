// §10A.1 - the renderer half of the Gallery renditions: a small observable store of per-figure card state plus the bounded background render
// queue. Renders go through the EXISTING export renderer (exportPanelToPng - the same pass PNG export and the My Figures hover preview use, off
// the editing canvas), are downscaled onto white and stored in main under the figure's content hash. Visible cards render first; a card scrolled
// away before its render started is not rendered until it is visible again. Nothing here ever blocks the UI: every step is async and the queue
// runs a couple of renders at a time.
import { composeOnWhite, renderFullBitmap } from './galleryExport'
import { subscribeDataChanged } from '../../state/dataInvalidation'
import { GALLERY_RENDITION_WIDTH, type GalleryFigureMeta, type GalleryRenditionKind } from '../../../../shared/galleryTypes'
import { userErrorText } from '../../../../shared/userErrorText'

export type CardStatus = 'idle' | 'queued' | 'rendering' | 'ready' | 'error'
export interface CardState {
  figureId: string
  hash: string | null
  url: string | null // the current thumbnail
  staleUrl: string | null // the previous render, shown with `Updating` while the new one is made
  status: CardStatus
  error: string | null
}

const CONCURRENCY = 2
const MAX_STATES = 400
const states = new Map<string, CardState>()
const listeners = new Set<() => void>()
let version = 0
let visibleOrder: string[] = []
const queue: string[] = []
const inFlight = new Set<string>()
const refreshing = new Set<string>()

function emit(): void {
  version += 1
  for (const l of listeners) l()
}
export function subscribeCards(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export function cardsVersion(): number {
  return version
}
export function getCardState(figureId: string): CardState | undefined {
  return states.get(figureId)
}

function patch(figureId: string, change: Partial<CardState>): CardState {
  const prev = states.get(figureId) ?? { figureId, hash: null, url: null, staleUrl: null, status: 'idle' as CardStatus, error: null }
  const next = { ...prev, ...change }
  states.set(figureId, next)
  return next
}

function evict(): void {
  if (states.size <= MAX_STATES) return
  const keep = new Set(visibleOrder)
  for (const id of states.keys()) {
    if (states.size <= MAX_STATES) break
    if (!keep.has(id) && !inFlight.has(id)) states.delete(id)
  }
}

// ---------- rendering ----------
async function renderFigure(figureId: string, kinds: GalleryRenditionKind[]): Promise<{ blobs: Map<GalleryRenditionKind, Blob>; width: number; height: number }> {
  const { bitmap } = await renderFullBitmap(figureId)
  try {
    const blobs = new Map<GalleryRenditionKind, Blob>()
    for (const kind of kinds) blobs.set(kind, await composeOnWhite(bitmap, kind === 'full' ? bitmap.width : GALLERY_RENDITION_WIDTH[kind]))
    return { blobs, width: bitmap.width, height: bitmap.height }
  } finally {
    bitmap.close()
  }
}

// Renders and stores the kinds for this content hash (and records the figure's full-render size). False when the figure changed meanwhile (the caller re-checks).
async function renderAndStore(figureId: string, hash: string, kinds: GalleryRenditionKind[]): Promise<boolean> {
  const { blobs, width, height } = await renderFigure(figureId, kinds)
  let stored = true
  for (const [kind, blob] of blobs) stored = (await window.api.gallery.saveRendition(figureId, hash, kind, await blob.arrayBuffer())) && stored
  await window.api.gallery.saveMeta(figureId, hash, { fullWidth: width, fullHeight: height })
  return stored
}

async function runOne(figureId: string): Promise<void> {
  const st = states.get(figureId)
  if (!st?.hash) return
  const hash = st.hash
  patch(figureId, { status: 'rendering', error: null })
  emit()
  try {
    const ok = await renderAndStore(figureId, hash, ['thumb', 'view'])
    if (!ok) {
      void refreshFigures([figureId], true) // changed while rendering: pick up the new hash
      return
    }
    const url = await window.api.gallery.getRendition(figureId, hash, 'thumb')
    patch(figureId, { status: url ? 'ready' : 'error', url, staleUrl: null, error: url ? null : 'The render could not be read back' })
  } catch (error) {
    patch(figureId, { status: 'error', error: userErrorText(error) ?? String(error) })
  }
  emit()
}

function pump(): void {
  while (inFlight.size < CONCURRENCY) {
    // Visible cards first, in on-screen order; anything not visible waits (cancelled until it is scrolled back into view).
    const id = visibleOrder.find((v) => queue.includes(v) && !inFlight.has(v))
    if (!id) return
    queue.splice(queue.indexOf(id), 1)
    inFlight.add(id)
    void runOne(id).finally(() => {
      inFlight.delete(id)
      pump()
    })
  }
}

function enqueue(figureId: string): void {
  if (!queue.includes(figureId) && !inFlight.has(figureId)) queue.push(figureId)
}

// ---------- state refresh ----------
// Looks up the current hash + stored renditions of these figures and brings their card state up to date (queueing renders where needed).
export async function refreshFigures(ids: string[], force = false): Promise<void> {
  const wanted = ids.filter((id) => !refreshing.has(id))
  if (wanted.length === 0) return
  wanted.forEach((id) => refreshing.add(id))
  try {
    const infos = await window.api.gallery.renditionInfo(wanted)
    for (const info of infos) {
      const st = states.get(info.figureId)
      if (!force && st && st.hash === info.hash && (st.status === 'ready' || st.status === 'queued' || st.status === 'rendering')) continue
      if (info.have.includes('thumb')) {
        const url = await window.api.gallery.getRendition(info.figureId, info.hash, 'thumb')
        patch(info.figureId, { hash: info.hash, url, staleUrl: null, status: url ? 'ready' : 'error', error: null })
        continue
      }
      // Stale or never rendered: keep showing the previous render (or the one we already have) with `Updating`, and queue the new one.
      let staleUrl = st?.url ?? st?.staleUrl ?? null
      if (!staleUrl && info.previousHash) staleUrl = await window.api.gallery.getRendition(info.figureId, info.previousHash, 'thumb')
      patch(info.figureId, { hash: info.hash, url: null, staleUrl, status: 'queued', error: null })
      enqueue(info.figureId)
    }
    evict()
    emit()
    pump()
  } finally {
    wanted.forEach((id) => refreshing.delete(id))
  }
}

// The grid reports which figures are on screen (in order). Newly visible ones are looked up; the queue is re-prioritised.
export function setVisibleFigures(ids: string[]): void {
  visibleOrder = ids
  const fresh = ids.filter((id) => {
    const st = states.get(id)
    return !st || st.status === 'idle'
  })
  if (fresh.length > 0) void refreshFigures(fresh)
  pump()
}

export function retryFigure(figureId: string): void {
  patch(figureId, { status: 'queued', error: null })
  enqueue(figureId)
  emit()
  void refreshFigures([figureId], true)
}

// A figure changed (any table the published look depends on): re-check the visible ones, debounced. A re-check that finds the same hash is free.
let recheckTimer: ReturnType<typeof setTimeout> | null = null
export function startGalleryInvalidation(): () => void {
  const schedule = (): void => {
    if (recheckTimer) clearTimeout(recheckTimer)
    recheckTimer = setTimeout(() => {
      recheckTimer = null
      // Every card we hold may be stale (a shared source image changed), not just the visible ones: mark all idle-for-recheck lazily.
      for (const [id, st] of states) if (st.status === 'ready' && !visibleOrder.includes(id)) patch(id, { status: 'idle' })
      void refreshFigures(visibleOrder, false)
    }, 600)
  }
  const tables = ['figure_panels', 'figure_rows', 'figure_cells', 'cell_groups', 'panel_shapes', 'images', 'annotations', 'mw_marks', 'quantification_regions']
  const unsubs = tables.map((t) => subscribeDataChanged(t, schedule))
  return () => {
    unsubs.forEach((u) => u())
    if (recheckTimer) clearTimeout(recheckTimer)
  }
}

// ---------- viewer ----------
// A rendition of one kind as a data URL, rendering it on demand (the viewer's 960 px render, or the full resolution when zoomed in).
export async function ensureRendition(figureId: string, kind: GalleryRenditionKind): Promise<string | null> {
  const [info] = await window.api.gallery.renditionInfo([figureId])
  if (!info) return null
  if (!info.have.includes(kind)) {
    const kinds: GalleryRenditionKind[] = kind === 'full' ? ['full'] : ['thumb', 'view']
    if (!(await renderAndStore(figureId, info.hash, kinds))) return null
    if (kind !== 'full') void refreshFigures([figureId], true)
  }
  return window.api.gallery.getRendition(figureId, info.hash, kind)
}

// The size of the figure's FULL render (what Compare's Same scale compares). Rendering it once if it was never recorded.
export async function ensureFigureMeta(figureId: string): Promise<GalleryFigureMeta | null> {
  let [info] = await window.api.gallery.renditionInfo([figureId])
  if (!info) return null
  if (info.meta) return info.meta
  if (!(await renderAndStore(figureId, info.hash, ['thumb', 'view']))) return null
  ;[info] = await window.api.gallery.renditionInfo([figureId])
  void refreshFigures([figureId], true)
  return info?.meta ?? null
}

export function resetGalleryRenditions(): void {
  states.clear()
  queue.length = 0
  emit()
}
