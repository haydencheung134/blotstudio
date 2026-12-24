import { useCallback, useEffect, useRef, useState } from 'react'
import { runMutation } from '../../state/mutationRunner'
import { getPickerMemory } from '../../state/toolPickerMemory'
import { notifyDataChanged, subscribeDataChanged } from '../../state/dataInvalidation'
import { showToast } from '../../state/toast'
import { bumpQuantPasteCount, getQuantClipboard, setQuantClipboard } from '../../state/quantClipboard'
import { orderForClipboard, planGroupPaste } from '../../../../shared/quantPaste'
import type { AnnotationGeometry, AnnotationTool, Point } from '../../../../shared/annotationTypes'
import type { QuantRegionRow, QuantResultRow, QuantRole } from '../../../../shared/quantificationTypes'
import { isViewOnlyNow } from '../../state/viewOnly'
import { subscribeTutorialQuantShape, takeTutorialQuantShapeRequest } from '../../state/tutorial'
import { editedRegionIds, exploreQuantRegions, exploreQuantState, exploredRegionsOf, subscribeExploreQuant } from '../../state/exploreQuant'
import { exploreCreate, exploreCreateSignals, exploreDelete, exploreMove, exploreReorder, exploreSetRole } from '../../../../shared/quantExplore'
import { showFailure } from '../../state/failureToast'

const TABLE_NAME = 'quantification_regions'

// Q-DATA has since landed the real QuantificationApi (shared/quantificationTypes.ts) and wired it
// onto window.api in env.d.ts — window.api.quantification is called directly below now.
//
// R2 cross-lane note: `window.api.quantification.reorder` (contract 3++) is pinned but not yet on
// the global QuantificationApi type / preload as of this file's landing — R2-DATA Task 1/2 are
// still in flight. Called directly per the pinned contract anyway (matching this batch's own
// established convention from the first wave); expect one `web` typecheck error here until R2-DATA
// lands, the same "expected mid-integration gap" pattern Amendment A4 already documented.

// §8.9.6 rev 168 — a region's live, uncommitted geometry during a drag/resize gesture (contract
// 4+). Published by useCropCanvasInteraction.ts (this lane), consumed by R2-PANELS to drive live
// plots via profilesForGeometry instead of profiles(regionId) while this is non-null for the
// selected region.
export interface QuantDraftGeometry {
  regionId: string
  tool: AnnotationTool
  geometry: AnnotationGeometry
}

export interface UseQuantificationRegionsResult {
  regions: QuantRegionRow[]
  // §8.9.13 — the engaged layer (the image the table, plots and new regions belong to).
  engagedImageId: string | null
  // §8.9.13 — combined view only: the regions of every OTHER layer (empty otherwise).
  otherLayerRegions: QuantRegionRow[]
  // Select a region of another layer and make its layer the engaged one.
  engageRegion: (region: QuantRegionRow) => void
  results: QuantResultRow[]
  loading: boolean
  // §8.9.6 rev 168 — multi-select, reversing the first wave's single-selection rule. Shared by
  // canvas, table, and plots (contract 4+).
  selectedIds: Set<string>
  // additive = Shift/Ctrl/Cmd+click: toggles `id` in/out of the current set. Omitted/false: replace
  // the whole selection with just `id` (or clear it entirely when `id` is null — Esc/empty-canvas
  // click, regardless of any modifier).
  select: (id: string | null, additive?: boolean) => void
  selectMany: (ids: string[]) => void
  draftGeometry: QuantDraftGeometry | null
  // Not part of contract 4+'s own field list, but required for anything to ever populate
  // draftGeometry — useCropCanvasInteraction.ts (this lane) is the only caller.
  setDraftGeometry: (draft: QuantDraftGeometry | null) => void
  // §8.9.6: which designation a newly DRAWN region receives.
  drawRole: QuantRole
  setDrawRole: (role: QuantRole) => void
  // Not part of the primer's pinned minimum shape, but needed alongside it: while
  // activeTool === 'quantify' occupies the single ActiveTool slot, a second, independent
  // selector (not part of ActiveTool) decides which of the three crop gestures the next draw
  // uses, exactly like drawRole does for role — resolved with the user 2026-09-22.
  // Nullable as of R3-CANVAS Task 2 (spec rev 169): clicking the active shape button deactivates
  // it — "click the active tool to turn it off" is general, not Quantify-only — leaving Quantify
  // mode itself active (strip/regions/badges all remain) but no shape selected, at which point an
  // empty-canvas drag marquee-selects regions instead of drawing (Task 3), matching how
  // activeTool === null already works for crops/marks.
  drawShapeTool: AnnotationTool | null
  setDrawShapeTool: (tool: AnnotationTool | null) => void
  // role defaults to drawRole when omitted, matching the pinned two-arg createRegion(tool,
  // geometry) call shape; the optional third argument lets duplicate/paste force 'signal'
  // regardless of drawRole (§8.9.9) without a second creation path.
  createRegion: (tool: AnnotationTool, geometry: AnnotationGeometry, role?: QuantRole) => Promise<string | undefined>
  updateGeometry: (id: string, geometry: AnnotationGeometry) => Promise<void>
  // §8.9.15 - several regions moved together (group drag, arrow nudge): ONE undo step; a repeated `mergeKey` folds a run of nudges into one step.
  moveMany: (moves: Array<{ id: string; geometry: AnnotationGeometry }>, mergeKey?: string) => Promise<void>
  // §8.9.15 - Alt-drag duplicates: exact copies created as Signal regions with consecutive Entry numbers, ONE undo step.
  createCopies: (copies: Array<{ tool: AnnotationTool; geometry: AnnotationGeometry }>) => Promise<void>
  setRole: (id: string, role: QuantRole) => Promise<void>
  deleteRegion: (id: string) => Promise<void>
  deleteMany: (ids: string[]) => Promise<void>
  // R5-CANVAS Task 1 (§8.9.7 rev 172) — Delete/Backspace confirmation, shared across triggers.
  // Lives here (not local to useCropCanvasInteraction.ts, unlike crops' own deleteRequest) so both
  // ImageCanvas's canvas keyboard handler AND R5-PANELS' table Delete key can open the SAME
  // DeleteCropConfirmModal instance via the SAME requestDelete(ids) call — one modal, two
  // triggers. requestDelete is a no-op for an empty array (nothing to confirm). confirmDeleteRequest
  // routes through deleteRegion for exactly one id or deleteMany for 2+, matching the identical
  // count-based branch the canvas/table right-click menus already use, so every delete trigger
  // (keyboard, canvas right-click, table right-click) produces the same underlying command.
  deleteRequest: { ids: string[] } | null
  requestDelete: (ids: string[]) => void
  dismissDeleteRequest: () => void
  confirmDeleteRequest: () => Promise<void>
  // §8.9.7 rev 168 — drag-to-reorder rewrites positional Entry numbers server-side (R2-DATA, contract
  // 3++); this just delegates and lets the table-change subscription refresh local state.
  reorder: (orderedSignalRegionIds: string[]) => Promise<void>
  refresh: () => Promise<void>
  // §8.9.9 copy/paste — same two-path convention as crops (§8.3.4), reusing the identical
  // geometry helpers. Image dimensions are passed at call time (not held in this hook's own
  // closure) so the hook's constructor stays exactly `useQuantificationRegions(imageId)` per the
  // pinned contract. 8.9.14: Copy takes the whole region selection; the clipboard holds a list (a single copy is a list of one).
  // `ids` = copy exactly these regions (a right-click on an unselected row); omitted = the current selection.
  copySelected: (ids?: string[]) => void
  hasClipboard: () => boolean
  pasteCascade: (imageWidth: number, imageHeight: number) => Promise<void>
  pasteAtPoint: (point: Point, imageWidth: number, imageHeight: number) => Promise<void>
  // Prompt 168 (RP-13): in a review package - the author's results for the same image (the table's `Author` column), whether this image's
  // measurement is explored, and the regions edited while exploring. Outside a package: [] / false / empty.
  authorResults: QuantResultRow[]
  exploring: boolean
  editedIds: Set<string>
}

// §8.9's data/selection layer for quantification regions — mirrors useAnnotations.ts's own
// shape/conventions (refresh-on-table-change, optimistic geometry updates, runMutation for every
// write) so the two entities stay recognizably parallel despite being wholly separate tables
// (§8.9.5). Called once in App.tsx and passed down (contract 4), the same way useChannelComposite
// already is — Q-CANVAS renders/interacts via ImageCanvas's own `quant` prop; it does not mount
// the results table or Inspector itself (Q-PANELS owns those).
export interface QuantLayerOptions {
  // §8.9.13 — combined view with Quantify active: every layer of the set whose regions are shown (the engaged one included).
  // Empty/omitted = the single-image behaviour, unchanged.
  layerImageIds?: readonly string[]
  // Makes `imageId` (a layer) the engaged one — the shared active-channel state lives with the caller.
  onEngageLayer?: (imageId: string) => void
}

export function useQuantificationRegions(imageId: string | null, options: QuantLayerOptions = {}): UseQuantificationRegionsResult {
  const layerKey = (options.layerImageIds ?? []).join(',')
  const onEngageLayerRef = useRef(options.onEngageLayer)
  useEffect(() => {
    onEngageLayerRef.current = options.onEngageLayer
  })
  const [otherLayerRegions, setOtherLayerRegions] = useState<QuantRegionRow[]>([])
  // A click on another layer's region engages that layer; the image-change reset below must not wipe the click's selection.
  const pendingSelectRef = useRef<string | null>(null)
  const [regions, setRegions] = useState<QuantRegionRow[]>([])
  const [results, setResults] = useState<QuantResultRow[]>([])
  const [authorResults, setAuthorResults] = useState<QuantResultRow[]>([])
  const [exploring, setExploring] = useState(false)
  const [editedIds, setEditedIds] = useState<Set<string>>(new Set())
  // Prompt 168: the author's stored regions of the engaged image (what an explored edit starts from) and a guard against out-of-order refreshes
  const authorRowsRef = useRef<QuantRegionRow[]>([])
  const refreshSeqRef = useRef(0)
  const [loading, setLoading] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  // QB-1 (Rev 298): a region that disappears (an Undo of its creation, a delete) leaves the selection, so no plot or measure is asked for it.
  // Only ids that were listed before and are gone now are dropped; a region just selected and not yet listed stays.
  const listedIdsRef = useRef<Set<string>>(new Set())
  useEffect(() => {
    const listed = new Set(regions.map((r) => r.id))
    const gone = [...listedIdsRef.current].filter((id) => !listed.has(id))
    listedIdsRef.current = listed
    if (gone.length === 0) return
    setSelectedIds((prev) => {
      const next = new Set([...prev].filter((id) => !gone.includes(id)))
      return next.size === prev.size ? prev : next
    })
  }, [regions])
  const [draftGeometry, setDraftGeometry] = useState<QuantDraftGeometry | null>(null)
  const [drawRole, setDrawRole] = useState<QuantRole>('signal')
  // KB-2 (Rev 298): the remembered Region shape at mount (never a fixed Rectangle: CropToolbar's memory effect would overwrite the session memory with it)
  const [drawShapeTool, setDrawShapeTool] = useState<AnnotationTool | null>(() => getPickerMemory().quantShape)
  // Prompt 212 (TU-37): a tutorial step asks for a Region shape to be armed (state/tutorial.ts `requestTutorialQuantShape`)
  useEffect(() => {
    const apply = (): void => {
      const shape = takeTutorialQuantShapeRequest()
      if (shape) setDrawShapeTool(shape)
    }
    apply()
    return subscribeTutorialQuantShape(apply)
  }, [])

  // R4-CANVAS Task 1: sequenced, not Promise.all — results() is what recomputes any stale row and
  // writes its cached measurement columns (mean_per_pixel, raw_integrated_density, pixel_count,
  // results_stale) back to the region row. Running list()/results() in parallel meant list()
  // could read those columns BEFORE results() finished writing them, leaving every cached column
  // on `regions` one refresh stale (only self-correcting on some LATER, unrelated refresh).
  // Awaiting results() first, then list(), makes one refresh cycle sufficient. Traded: a little
  // parallelism — the two round trips no longer overlap. Not re-measured as a bottleneck here (no
  // realistic-image benchmark run); flagging per the task's own instruction rather than assuming
  // it is free, in case it needs a number attached later.
  const refresh = useCallback(async () => {
    if (!imageId) {
      setRegions([])
      setResults([])
      return
    }
    setLoading(true)
    const seq = ++refreshSeqRef.current
    const resultRows = await window.api.quantification.results(imageId)
    const regionRows = await window.api.quantification.list(imageId)
    // Prompt 168 (RP-13): in a review package the stored rows are the AUTHOR's; any explored state is measured read-only on top (same code)
    const state = isViewOnlyNow() ? exploreQuantState() : null
    const shown = state ? await window.api.quantification.resultsExplored(imageId, state) : resultRows
    if (state && seq !== refreshSeqRef.current) return // explored edits come fast; an older read must not overwrite a newer one (normal libraries unchanged)
    authorRowsRef.current = regionRows
    setRegions(exploredRegionsOf(imageId) ?? regionRows)
    setResults(shown)
    setAuthorResults(isViewOnlyNow() ? resultRows : [])
    setExploring(state !== null)
    setEditedIds(editedRegionIds(imageId))
    setLoading(false)
  }, [imageId])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => subscribeDataChanged(TABLE_NAME, () => void refresh()), [refresh])
  // Prompt 168: an explored edit shows its regions at once (the canvas), then the read-only measurement fills the table / plots / bar chart
  useEffect(
    () =>
      subscribeExploreQuant(() => {
        setRegions(exploredRegionsOf(imageId) ?? authorRowsRef.current)
        void refresh()
      }),
    [imageId, refresh]
  )

  // Prompt 168 (RP-13): one explored edit of the engaged image's regions (in memory only); `edited` = the regions it created or changed
  const exploreEdit = useCallback(
    (edit: (rows: QuantRegionRow[]) => { rows: QuantRegionRow[]; edited?: string[] }): void => {
      if (!imageId) return
      const base = exploredRegionsOf(imageId) ?? authorRowsRef.current
      const next = edit(base)
      exploreQuantRegions(imageId, authorRowsRef.current, next.rows, next.edited ?? [])
    },
    [imageId]
  )

  // §8.9.13 — the OTHER layers' regions (read-only here: writes still go through the engaged image's own paths).
  const refreshOtherLayers = useCallback(async () => {
    const ids = layerKey ? layerKey.split(',').filter((id) => id !== imageId) : []
    if (ids.length === 0) {
      setOtherLayerRegions((prev) => (prev.length === 0 ? prev : []))
      return
    }
    const lists = await Promise.all(ids.map(async (id) => exploredRegionsOf(id) ?? window.api.quantification.list(id)))
    setOtherLayerRegions(lists.flat())
  }, [layerKey, imageId])
  useEffect(() => {
    void refreshOtherLayers()
  }, [refreshOtherLayers])
  useEffect(() => subscribeDataChanged(TABLE_NAME, () => void refreshOtherLayers()), [refreshOtherLayers])
  useEffect(() => subscribeExploreQuant(() => void refreshOtherLayers()), [refreshOtherLayers])

  // A new open image is a real context change — a selection (and its driven table row/plots)
  // from a different image must never silently persist (§8.9.6/§8.9.8). The one exception is a region the user just
  // clicked on another layer (engageRegion): that selection IS the reason the engaged layer changed.
  useEffect(() => {
    const pending = pendingSelectRef.current
    pendingSelectRef.current = null
    setSelectedIds(pending ? new Set([pending]) : new Set())
    setDraftGeometry(null)
  }, [imageId])

  const engageRegion = useCallback((region: QuantRegionRow) => {
    pendingSelectRef.current = region.id
    onEngageLayerRef.current?.(region.image_id)
  }, [])

  const select = useCallback((id: string | null, additive?: boolean) => {
    setSelectedIds((prev) => {
      if (id === null) return prev.size === 0 ? prev : new Set()
      if (!additive) return new Set([id])
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const selectMany = useCallback((ids: string[]) => setSelectedIds(new Set(ids)), [])

  // §8.9.4 — "Replaced background for C2" confirmation, straight from the write's own return
  // value (plan doc Amendment A3), never by diffing list() before/after. `regionId` is the
  // surviving region on this write (the new Background on create, or the region just switched to
  // Background on setRole) — its own channelLabel from a fresh results() fetch is what the toast
  // needs, since QuantRegionRow itself carries no channel text, only image_id.
  const announceBackgroundReplacement = useCallback(
    async (regionId: string) => {
      if (!imageId) return
      const freshResults = await window.api.quantification.results(imageId)
      const channelLabel = freshResults.find((r) => r.regionId === regionId)?.channelLabel ?? null
      showToast(channelLabel ? `Replaced background for ${channelLabel}` : 'Replaced background')
    },
    [imageId]
  )

  const createRegion = useCallback(
    async (tool: AnnotationTool, geometry: AnnotationGeometry, role?: QuantRole): Promise<string | undefined> => {
      if (!imageId) return undefined
      if (isViewOnlyNow()) {
        const id = crypto.randomUUID()
        let replaced = false
        exploreEdit((rows) => {
          const r = exploreCreate(rows, { id, imageId, role: role ?? drawRole, tool, geometry, now: new Date().toISOString() })
          replaced = r.replacedBackground !== null
          return { rows: r.rows, edited: [id] }
        })
        setSelectedIds(new Set([id]))
        if (replaced) showToast('Replaced background (explored)')
        return id
      }
      const written = await runMutation(() => window.api.quantification.create({ imageId, role: role ?? drawRole, tool, geometry }))
      notifyDataChanged(TABLE_NAME)
      setSelectedIds(new Set([written.region.id]))
      if (written.replacedBackgroundRegion) void announceBackgroundReplacement(written.region.id)
      return written.region.id
    },
    [imageId, drawRole, announceBackgroundReplacement, exploreEdit]
  )

  // Mirrors useAnnotations.updateGeometry's optimistic-cache-update fix: apply the just-written
  // geometry to local state synchronously, before the IPC round-trip resolves, so the renderer
  // never reverts-then-settles for one or more frames when a live drag-preview clears on release.
  const updateGeometry = useCallback(async (id: string, geometry: AnnotationGeometry) => {
    if (isViewOnlyNow()) return exploreEdit((rows) => ({ rows: exploreMove(rows, [{ id, geometry }], new Date().toISOString()), edited: [id] }))
    const geometryJson = JSON.stringify(geometry)
    let previous: QuantRegionRow | undefined
    setRegions((prev) =>
      prev.map((r) => {
        if (r.id !== id) return r
        previous = r
        return { ...r, geometry_json: geometryJson, results_stale: 1 }
      })
    )
    try {
      await runMutation(() => window.api.quantification.updateGeometry(id, geometryJson))
      notifyDataChanged(TABLE_NAME)
    } catch (error) {
      if (previous) setRegions((prev) => prev.map((r) => (r.id === id ? previous! : r)))
      showFailure('move the region', error)
    }
  }, [exploreEdit])

  const moveMany = useCallback(async (moves: Array<{ id: string; geometry: AnnotationGeometry }>, mergeKey?: string) => {
    if (moves.length === 0) return
    if (isViewOnlyNow()) return exploreEdit((rows) => ({ rows: exploreMove(rows, moves, new Date().toISOString()), edited: moves.map((m) => m.id) }))
    const byId = new Map(moves.map((m) => [m.id, JSON.stringify(m.geometry)]))
    let previous: QuantRegionRow[] = []
    setRegions((prev) => {
      previous = prev
      return prev.map((r) => (byId.has(r.id) ? { ...r, geometry_json: byId.get(r.id)!, results_stale: 1 } : r))
    })
    try {
      await runMutation(() => window.api.quantification.moveMany(moves.map((m) => ({ id: m.id, geometryJson: byId.get(m.id)! })), mergeKey))
      notifyDataChanged(TABLE_NAME)
    } catch (error) {
      setRegions(previous)
      showFailure('move the regions', error)
    }
  }, [exploreEdit])

  const setRole = useCallback(
    async (id: string, role: QuantRole) => {
      if (isViewOnlyNow()) {
        let replaced = false
        exploreEdit((rows) => {
          const r = exploreSetRole(rows, id, role)
          replaced = r.replacedBackground !== null
          return { rows: r.rows, edited: [id] }
        })
        if (replaced) showToast('Replaced background (explored)')
        return
      }
      const written = await runMutation(() => window.api.quantification.setRole(id, role))
      notifyDataChanged(TABLE_NAME)
      if (written.replacedBackgroundRegion) void announceBackgroundReplacement(written.region.id)
    },
    [announceBackgroundReplacement, exploreEdit]
  )

  const deleteRegion = useCallback(async (id: string) => {
    if (isViewOnlyNow()) exploreEdit((rows) => ({ rows: exploreDelete(rows, [id]) }))
    else {
      await runMutation(() => window.api.quantification.delete(id))
      notifyDataChanged(TABLE_NAME)
    }
    setSelectedIds((prev) => {
      if (!prev.has(id)) return prev
      const next = new Set(prev)
      next.delete(id)
      return next
    })
  }, [exploreEdit])

  // R4-CANVAS Task 2 (rev 171) — one deleteMany call, one undo step, never a loop of single
  // deletes (§12.2). Mirrors deleteRegion's own selection cleanup, just for the whole batch.
  const deleteMany = useCallback(async (ids: string[]) => {
    if (ids.length === 0) return
    if (isViewOnlyNow()) exploreEdit((rows) => ({ rows: exploreDelete(rows, ids) }))
    else {
      await runMutation(() => window.api.quantification.deleteMany(ids))
      notifyDataChanged(TABLE_NAME)
    }
    setSelectedIds((prev) => {
      if (!ids.some((id) => prev.has(id))) return prev
      const next = new Set(prev)
      for (const id of ids) next.delete(id)
      return next
    })
  }, [exploreEdit])

  // R5-CANVAS Task 1 (§8.9.7 rev 172) — see the return-type comment for why this lives here
  // rather than as component-local state.
  const [deleteRequest, setDeleteRequestState] = useState<{ ids: string[] } | null>(null)
  // Found while tracing this task's own regression checks, not asked for explicitly: without
  // this, switching to a different image while a region-delete confirmation is open would leave
  // it referencing the PREVIOUS image's region ids — ImageCanvas remounts (App.tsx keys it by
  // image id), so a fresh modal instance would reappear pointed at stale ids instead of just
  // disappearing with the rest of that image's canvas state. Mirrors the identical reset the
  // selectedIds/draftGeometry effect above already does for the same "new image = new context"
  // reason.
  useEffect(() => setDeleteRequestState(null), [imageId])
  const requestDelete = useCallback((ids: string[]) => {
    if (ids.length === 0) return
    setDeleteRequestState({ ids })
  }, [])
  const dismissDeleteRequest = useCallback(() => setDeleteRequestState(null), [])
  const confirmDeleteRequest = useCallback(async () => {
    if (!deleteRequest) return
    if (deleteRequest.ids.length === 1) await deleteRegion(deleteRequest.ids[0])
    else await deleteMany(deleteRequest.ids)
    setDeleteRequestState(null)
  }, [deleteRequest, deleteRegion, deleteMany])

  const reorder = useCallback(
    async (orderedSignalRegionIds: string[]) => {
      if (!imageId) return
      if (isViewOnlyNow()) return exploreEdit((rows) => ({ rows: exploreReorder(rows, orderedSignalRegionIds) }))
      await runMutation(() => window.api.quantification.reorder(imageId, orderedSignalRegionIds))
      notifyDataChanged(TABLE_NAME)
    },
    [imageId, exploreEdit]
  )

  // 8.9.14 - Copy takes the whole region selection (of the engaged image), kept in the source Entry-number order.
  const copySelected = useCallback((ids?: string[]) => {
    const wanted = ids ? new Set(ids) : selectedIds
    if (wanted.size === 0) return
    const selected = regions.filter((r) => wanted.has(r.id))
    if (selected.length === 0) return
    setQuantClipboard({
      regions: orderForClipboard(selected.map((r) => ({ sourceTool: r.tool, geometry: JSON.parse(r.geometry_json) as AnnotationGeometry, entryNumber: r.entry_number })))
    })
  }, [regions, selectedIds])

  const hasClipboard = useCallback(() => getQuantClipboard() !== null, [])

  // Every paste is created as Signal regardless of the source role (8.9.9) - sidesteps any collision with the one-Background-per-
  // channel rule by construction. All N regions are written by ONE createMany (one undo step), numbered as the next consecutive Entry
  // numbers in the clipboard order, onto the engaged layer; the new regions become the selection and are measured on the refresh.
  const commitPaste = useCallback(
    async (planned: Array<{ tool: AnnotationTool; geometry: AnnotationGeometry }>) => {
      if (!imageId || planned.length === 0) return
      if (isViewOnlyNow()) {
        const drafts = planned.map((p) => ({ ...p, id: crypto.randomUUID() }))
        exploreEdit((rows) => ({ rows: exploreCreateSignals(rows, imageId, drafts, new Date().toISOString()), edited: drafts.map((d) => d.id) }))
        setSelectedIds(new Set(drafts.map((d) => d.id)))
        return
      }
      const written = await runMutation(() => window.api.quantification.createMany(imageId, planned))
      notifyDataChanged(TABLE_NAME)
      setSelectedIds(new Set(written.map((r) => r.id)))
    },
    [imageId, exploreEdit]
  )

  // §8.9.15 - Alt-drag duplicates are written exactly like a paste: Signal regions, consecutive Entry numbers, one createMany = one undo step.
  const createCopies = useCallback(async (copies: Array<{ tool: AnnotationTool; geometry: AnnotationGeometry }>) => commitPaste(copies), [commitPaste])

  const pasteCascade = useCallback(
    async (imageWidth: number, imageHeight: number) => {
      const clip = getQuantClipboard()
      if (!clip) return
      const count = bumpQuantPasteCount()
      await commitPaste(planGroupPaste(clip.regions, { kind: 'offset', offset: 20 * count }, imageWidth, imageHeight))
    },
    [commitPaste]
  )

  const pasteAtPoint = useCallback(
    async (point: Point, imageWidth: number, imageHeight: number) => {
      const clip = getQuantClipboard()
      if (!clip) return
      await commitPaste(planGroupPaste(clip.regions, { kind: 'center', point }, imageWidth, imageHeight))
    },
    [commitPaste]
  )

  return {
    engagedImageId: imageId,
    regions,
    otherLayerRegions,
    engageRegion,
    results,
    loading,
    selectedIds,
    select,
    selectMany,
    draftGeometry,
    setDraftGeometry,
    drawRole,
    setDrawRole,
    drawShapeTool,
    setDrawShapeTool,
    createRegion,
    updateGeometry,
    moveMany,
    createCopies,
    setRole,
    deleteRegion,
    deleteMany,
    deleteRequest,
    requestDelete,
    dismissDeleteRequest,
    confirmDeleteRequest,
    reorder,
    refresh,
    copySelected,
    hasClipboard,
    pasteCascade,
    pasteAtPoint,
    authorResults,
    exploring,
    editedIds
  }
}
