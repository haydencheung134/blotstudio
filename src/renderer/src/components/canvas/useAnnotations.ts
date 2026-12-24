import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { runMutation } from '../../state/mutationRunner'
import type { AntibodyRecord } from '../../../../shared/antibodyTypes'
import { notifyDataChanged, subscribeDataChanged } from '../../state/dataInvalidation'
import { showToast } from '../../state/toast'
import { requestReveal } from '../../state/revealTarget'
import { subscribeNavigateToImage } from '../../state/navigateToImage'
import { getPickerMemory } from '../../state/toolPickerMemory'
import { intentEffect, isExpired, selectionKey, userChangedSelection, NAVIGATE_REQUEST_TTL_MS, type NavigateIntent } from '../../../../shared/navigateIntent'
import { bumpPasteCount, getCropClipboard, setCropClipboard } from '../../state/cropClipboard'
import { notifyLibraryItemCreated } from '../../state/libraryItemCreated'
import { clampToImageBounds, centerAtPoint, computeBoundingBox, translateGeometry } from '../../../../shared/cropGeometry'
import type { ActiveTool, AnnotationGeometry, AnnotationRow, AnnotationTool, AnnotationWithTags, Point, RegionChannelMember, SaveAsNewImageMode } from '../../../../shared/annotationTypes'
import { normalizeSaveAsNewImageMode } from '../../../../shared/annotationTypes'
import type { ImageRow } from '../../../../shared/imageTypes'
import { isViewOnlyNow } from '../../state/viewOnly'
import { showFailure } from '../../state/failureToast'
import { useImageLocks } from '../locks/useImageLocks'

const TABLE_NAME = 'annotations'

export interface UseAnnotationsResult {
  annotations: AnnotationWithTags[]
  loading: boolean
  selectedIds: Set<string>
  selectedId: string | null
  selectedAnnotation: AnnotationWithTags | null
  channelMembers: ImageRow[]
  regionChannels: RegionChannelMember[]
  regionAnnotations: AnnotationWithTags[]
  orphanedRegions: AnnotationRow[]
  select: (id: string | null) => void
  toggleSelection: (id: string) => void
  selectMarquee: (ids: string[], additive: boolean) => void
  // §8.4: widened to ActiveTool so the MW-mark tool shares this exact same one-tool-at-a-time
  // state as the three crop tools — one source of truth, not a second parallel boolean.
  activeTool: ActiveTool | null
  setActiveTool: (tool: ActiveTool | null) => void
  // §8.4.3: session-local ladder choice/pointer live beside the mutually-exclusive tool state.
  // They survive closing/reopening the panel and changing the open image, but are never persisted.
  selectedLadderId: string | null
  ladderActiveIndex: number
  ladderPanelOpen: boolean
  selectLadder: (id: string) => void
  setLadderActiveIndex: (index: number) => void
  setLadderPanelOpen: (open: boolean) => void
  canCreateCrop: boolean
  createAnnotation: (tool: AnnotationTool, geometry: AnnotationGeometry) => Promise<string | undefined>
  updateGeometry: (id: string, geometry: AnnotationGeometry) => Promise<void>
  updateProteinName: (id: string, value: string) => Promise<void>
  // §8.3.9: the crop card's protein-name field and the on-canvas name bubble are two views onto
  // ONE in-memory draft, so a keystroke in either updates both live; the actual UPDATE still only
  // fires via commitProteinNameDraft (blur/Enter from whichever field has focus).
  proteinNameDraft: string
  setProteinNameDraft: (value: string) => void
  commitProteinNameDraft: () => void
  // Post-launch (entry_name/protein_name split): entry_name is a separate crop-metadata field,
  // editable only from the crop card (no on-canvas bubble view) — same commit-on-blur/Enter
  // draft pattern as protein name above, just not shared with CropNameBubble.
  updateEntryName: (id: string, value: string) => Promise<void>
  entryNameDraft: string
  setEntryNameDraft: (value: string) => void
  commitEntryNameDraft: () => void
  // §8.3.9: set to an annotation's id the instant createAnnotation commits it, so the bubble
  // knows to auto-focus without needing a second "is this newly created" signal. The bubble
  // clears it via acknowledgeCreated once it has consumed the auto-focus.
  justCreatedId: string | null
  acknowledgeCreated: () => void
  // §10.0.8 — set to a crop's id when "Edit protein name" asks the Inspector to focus that crop's Protein name field (and select its
  // text); the field calls acknowledgeProteinFocus once it has. Expires after a few seconds if nothing consumes it.
  proteinFocusRequest: string | null
  acknowledgeProteinFocus: () => void
  updateNotes: (id: string, value: string) => Promise<void>
  toggleLock: (id: string) => Promise<void>
  requestDelete: (id: string) => Promise<{ id: string; refCount: number }>
  confirmDelete: (id: string) => Promise<void>
  deleteSelection: (annotationIds: string[], markIds: string[]) => Promise<void>
  toggleHiddenOnChannel: (annotationId: string, imageId: string) => Promise<void>
  duplicateAt: (id: string, geometry: AnnotationGeometry) => Promise<string | undefined>
  copySelected: () => void
  hasClipboard: () => boolean
  pasteCascade: () => Promise<void>
  pasteAtPoint: (point: Point) => Promise<void>
  addTag: (id: string, name: string) => Promise<void>
  removeTag: (id: string, tagId: string) => Promise<void>
  setAntibody: (id: string, record: Partial<AntibodyRecord>) => Promise<void> // Prompt 191 (AB-1): one undo step
  // Prompt 134 (R8): `mode` omitted = the remembered choice (app settings); an explicit mode is remembered for next time.
  saveAsNewImage: (id: string, mode?: SaveAsNewImageMode) => Promise<void>
  saveAsNewImageMode: SaveAsNewImageMode
  copyAsImage: (id: string) => Promise<void>
  setChannelMembership: (annotationId: string, targetImageId: string, applied: boolean) => Promise<void>
  // Prompt 178 (LK-1): crop id -> `Used in locked figure "Fig 2"` for crops a locked figure uses (canvas tooltip; a drag of one offers `Make a copy`)
  cropLocks: Record<string, string>
}

// §9.1's data/selection layer for the whole Upload-and-Label crop-tool module: annotation list +
// CRUD/tags/export mutations + which crop is selected + which tool is active. Shared by
// ImageCanvas (rendering/interaction) and the inspector's crop card, the same way useOpenImage
// is shared for the open image's own data — one source of truth, not two.
export function useAnnotations(imageId: string | null, targetImage: ImageRow | null, creationImageIds: string[] = []): UseAnnotationsResult {
  const [annotations, setAnnotations] = useState<AnnotationWithTags[]>([])
  // Prompt 178 (LK-1): which crops on this image a locked figure uses (never in a review package: nothing is written there anyway)
  const cropLocks = useImageLocks(isViewOnlyNow() ? null : imageId).crops
  const cropLocksRef = useRef(cropLocks)
  useEffect(() => {
    cropLocksRef.current = cropLocks
  }, [cropLocks])
  const [loading, setLoading] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const selectedId = selectedIds.size === 1 ? [...selectedIds][0] : null
  const [activeTool, setActiveToolState] = useState<ActiveTool | null>(null)
  const [selectedLadderId, setSelectedLadderId] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem('scilezgo.lastSelectedLadderId')
    } catch {
      return null
    }
  })
  // LD-1: the ladder's next size belongs to one image: another image starts at the first size, and coming back resumes (remembered for the session, never stored)
  const [ladderIndexByImage, setLadderIndexByImage] = useState<Record<string, number>>({})
  const ladderImageKey = imageId ?? ''
  const ladderActiveIndex = ladderIndexByImage[ladderImageKey] ?? 0
  const setLadderActiveIndex = useCallback((index: number) => setLadderIndexByImage((previous) => (previous[ladderImageKey] === index ? previous : { ...previous, [ladderImageKey]: index })), [ladderImageKey])
  const [ladderPanelOpen, setLadderPanelOpen] = useState(false)
  const [proteinNameDraft, setProteinNameDraft] = useState('')
  const [entryNameDraft, setEntryNameDraft] = useState('')
  const [justCreatedId, setJustCreatedId] = useState<string | null>(null)
  const [channelMembers, setChannelMembers] = useState<ImageRow[]>([])
  const [regionChannels, setRegionChannels] = useState<RegionChannelMember[]>([])
  const [regionAnnotations, setRegionAnnotations] = useState<AnnotationWithTags[]>([])
  const [orphanedRegions, setOrphanedRegions] = useState<AnnotationRow[]>([])
  const creationImageIdsKey = creationImageIds.join(',')
  const creationTargetImageIds = useMemo(
    () => (creationImageIdsKey ? creationImageIdsKey.split(',') : []),
    [creationImageIdsKey]
  )
  const imageSetId = targetImage?.image_set_id ?? null
  const showAllSetCrops = imageSetId !== null && creationTargetImageIds.length === 0
  const visibleImageId = creationTargetImageIds[0] ?? imageId
  // A set needs an explicit channel target. With no selected chips it remains valid to show all
  // merged regions, but no crop-creation path (manual or full-image) may choose a lead implicitly.
  // A standalone image has no channel chips and remains directly creatable.
  const canCreateCrop = imageId !== null && (imageSetId === null || creationTargetImageIds.length > 0)

  const refresh = useCallback(async () => {
    if (showAllSetCrops && imageSetId) {
      setLoading(true)
      const members = await window.api.imageSet.getMembers(imageSetId)
      const rowsByMember = await Promise.all(members.map((member) => window.api.annotations.list(member.id)))
      const regions = new Map<string, AnnotationWithTags>()
      for (const rows of rowsByMember) {
        for (const annotation of rows) {
          const regionKey = annotation.linked_group_id ?? annotation.id
          const current = regions.get(regionKey)
          if (!current || (current.is_orphaned === 1 && annotation.is_orphaned === 0)) regions.set(regionKey, annotation)
        }
      }
      setAnnotations([...regions.values()].sort((a, b) => b.last_edited_at.localeCompare(a.last_edited_at)))
      setLoading(false)
      return
    }
    if (!visibleImageId) {
      setAnnotations([])
      return
    }
    setLoading(true)
    const rows = await window.api.annotations.list(visibleImageId)
    setAnnotations(rows)
    setLoading(false)
  }, [imageSetId, showAllSetCrops, visibleImageId])

  useEffect(() => {
    void refresh()
  }, [refresh])

  // Changing the opened image is a real context change, so it clears the current crop selection.
  useEffect(() => {
    setSelectedIds(new Set())
  }, [imageId])

  useEffect(() => subscribeDataChanged(TABLE_NAME, () => void refresh()), [refresh])
  // A crop delete can revert figure_cells rows too (§8.3.1) — not this module's concern to
  // render, but the same table-change bus a future My Figures hook will subscribe to.
  useEffect(() => subscribeDataChanged('figure_cells', () => void refresh()), [refresh])

  // A region can remain selected while its current canvas channel is unticked. In that case the
  // selected sibling is no longer in `annotations`, but remains available to the Crop card from
  // the per-channel metadata cache below; ImageCanvas deliberately uses its visible list instead.
  const selectedAnnotation = useMemo(
    () => annotations.find((a) => a.id === selectedId) ?? regionAnnotations.find((a) => a.id === selectedId) ?? null,
    [annotations, regionAnnotations, selectedId]
  )

  const refreshRegionMembership = useCallback(async () => {
    if (!imageSetId) {
      setChannelMembers([])
      setRegionChannels([])
      setRegionAnnotations([])
      setOrphanedRegions([])
      return
    }
    const [members, orphaned, channels] = await Promise.all([
      window.api.imageSet.getMembers(imageSetId),
      window.api.annotations.listOrphanedForSet(imageSetId),
      selectedId ? window.api.annotations.regionChannels(selectedId) : Promise.resolve([])
    ])
    const annotations = (await Promise.all(
      channels
        .filter((channel) => channel.annotationId !== null)
        .map(async (channel) => {
          const rows = await window.api.annotations.list(channel.imageId)
          return rows.find((annotation) => annotation.id === channel.annotationId) ?? null
        })
    )).filter((annotation): annotation is AnnotationWithTags => annotation !== null)
    setChannelMembers(members)
    setOrphanedRegions(orphaned)
    setRegionChannels(channels)
    setRegionAnnotations(annotations)
  }, [imageSetId, selectedId])

  useEffect(() => { void refreshRegionMembership() }, [refreshRegionMembership])
  useEffect(() => subscribeDataChanged(TABLE_NAME, () => void refreshRegionMembership()), [refreshRegionMembership])
  // Channel titles live on images rather than annotations; refresh the same set membership data
  // when a title changes so Crop-card and name-bubble labels update with the Channels panel.
  useEffect(() => subscribeDataChanged('images', () => void refreshRegionMembership()), [refreshRegionMembership])

  // §8.3.9: reset the draft to the newly-selected annotation's actual stored value. Keyed on
  // `selectedId` alone (not `selectedAnnotation`, a fresh object on every refetch) so an
  // unrelated refresh — e.g. a geometry-only update via updateGeometry above — never clobbers
  // in-progress typing in either the bubble or the crop card's field.
  useEffect(() => {
    setProteinNameDraft(selectedAnnotation?.protein_name ?? '')
    setEntryNameDraft(selectedAnnotation?.entry_name ?? '')
  }, [selectedId]) // eslint-disable-line react-hooks/exhaustive-deps

  // Prompt 211 (TU-33): the stored name changed from outside while the field was not being edited (the tutorial's label step starts on an empty name when it is entered
  // again; an undo does the same): the draft follows it. A draft that differs from the name last stored is the user's own typing and is never replaced.
  const storedProtein = selectedAnnotation?.protein_name ?? ''
  const lastStoredProtein = useRef({ id: selectedId, value: storedProtein })
  useEffect(() => {
    const last = lastStoredProtein.current
    lastStoredProtein.current = { id: selectedId, value: storedProtein }
    if (last.id === selectedId && last.value !== storedProtein) setProteinNameDraft((draft) => (draft === last.value ? storedProtein : draft))
  }, [selectedId, storedProtein])

  // A manual selection (clicking a different crop) never carries over a pending auto-focus
  // signal from an earlier creation — only createAnnotation itself sets justCreatedId.
  const select = useCallback((id: string | null) => {
    setJustCreatedId(null)
    setSelectedIds(id ? new Set([id]) : new Set())
  }, [])
  // §10.0.5 — "Go to source image": the last step. The tree opens the image; once that image is the
  // open one and its annotations have loaded, select the requested crop. Dropped after a few seconds
  // so a request that never lands (e.g. the row was filtered out of the tree) cannot fire later.
  // §10.0.8 — the request may also carry a `then` intent (Edit MW markers / Edit protein name), applied right when the crop is
  // selected. `baseline` is the selection at request time: a later, different selection by the user drops the intent (only the
  // intent: the crop selection itself behaves exactly as before). Both expire after NAVIGATE_REQUEST_TTL_MS.
  const [pendingCrop, setPendingCrop] = useState<{ imageId: string; annotationId: string; then?: NavigateIntent; requestedAt: number; baseline: string } | null>(null)
  const [proteinFocusRequest, setProteinFocusRequest] = useState<string | null>(null)
  const selectionKeyRef = useRef('')
  useEffect(() => {
    selectionKeyRef.current = selectionKey(selectedIds)
  }, [selectedIds])
  useEffect(() => {
    let timer: number | undefined
    const unsubscribe = subscribeNavigateToImage(({ imageId: targetId, annotationId, then }) => {
      setProteinFocusRequest(null)
      if (annotationId === undefined) return setPendingCrop(null) // image / set / folder: no crop to select
      setPendingCrop({ imageId: targetId, annotationId, then, requestedAt: Date.now(), baseline: selectionKeyRef.current })
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setPendingCrop(null), NAVIGATE_REQUEST_TTL_MS)
    })
    return () => {
      unsubscribe()
      window.clearTimeout(timer)
    }
  }, [])
  // The user picked something else while the request was pending: keep the crop selection request, drop only the intent.
  useEffect(() => {
    if (pendingCrop?.then && userChangedSelection(pendingCrop.baseline, selectionKey(selectedIds), pendingCrop.annotationId)) {
      setPendingCrop({ ...pendingCrop, then: undefined })
    }
  }, [pendingCrop, selectedIds])
  useEffect(() => {
    if (!pendingCrop || imageId !== pendingCrop.imageId || loading) return
    if (!annotations.some((annotation) => annotation.id === pendingCrop.annotationId)) return
    setJustCreatedId(null)
    setSelectedIds(new Set([pendingCrop.annotationId]))
    // §10.0.8 — the intent, applied once (never in Quantify mode, and never after it expired).
    const effect = isExpired(pendingCrop.requestedAt, Date.now())
      ? intentEffect(undefined, activeTool, 'mwLadder')
      : intentEffect(pendingCrop.then, activeTool, getPickerMemory().mw === 'mwMark' ? 'mwMark' : 'mwLadder')
    if (effect.tool) setActiveToolState(effect.tool)
    if (effect.openLadderPanel) setLadderPanelOpen(true)
    if (effect.focusProteinName) {
      setProteinFocusRequest(pendingCrop.annotationId)
      window.setTimeout(() => setProteinFocusRequest((current) => (current === pendingCrop.annotationId ? null : current)), NAVIGATE_REQUEST_TTL_MS)
    }
    setPendingCrop(null)
  }, [pendingCrop, imageId, loading, annotations, activeTool])
  // A focus request belongs to the crop it names: selecting another crop drops it.
  useEffect(() => {
    if (proteinFocusRequest !== null && selectedId !== proteinFocusRequest) setProteinFocusRequest(null)
  }, [proteinFocusRequest, selectedId])
  const acknowledgeProteinFocus = useCallback(() => setProteinFocusRequest(null), [])
  const toggleSelection = useCallback((id: string) => {
    setJustCreatedId(null)
    setSelectedIds((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])
  const selectMarquee = useCallback((ids: string[], additive: boolean) => {
    setJustCreatedId(null)
    setSelectedIds((previous) => (additive ? new Set([...previous, ...ids]) : new Set(ids)))
  }, [])
  const acknowledgeCreated = useCallback(() => setJustCreatedId(null), [])
  // Prompt 167 (RP-6): in a review package the drawing tools (crops, shapes, MW marks, ladders) are off; Quantify still opens to SHOW the author's regions
  const setActiveTool = useCallback((tool: ActiveTool | null) => {
    if (tool !== null && tool !== 'quantify' && isViewOnlyNow()) return // RP-22: the Crop / MW marker pickers are greyed in a package; no toast
    setActiveToolState(tool)
  }, [])
  const selectLadder = useCallback((id: string) => {
    setSelectedLadderId(id)
    setLadderIndexByImage({}) // a different ladder: every image starts at its first size

    try {
      window.localStorage.setItem('scilezgo.lastSelectedLadderId', id)
    } catch {
      // Selection still works for this session when storage is unavailable.
    }
  }, [])

  const createAnnotation = useCallback(
    async (tool: AnnotationTool, geometry: AnnotationGeometry) => {
      if (!canCreateCrop) return undefined
      const targetImageIds = creationTargetImageIds
      const destinationImageId = targetImageIds[0] ?? imageId
      if (!destinationImageId) return undefined
      const created = await runMutation(() => window.api.annotations.create({ imageId: destinationImageId, targetImageIds, tool, geometry }))
      notifyDataChanged(TABLE_NAME)
      setSelectedIds(new Set([created.id]))
      setJustCreatedId(created.id) // §8.3.9: the bubble auto-focuses off this, drawing commits only
      setActiveToolState(null) // §9.1: COMMITTED -> EDITING, back to select/move mode
      return created.id
    },
    [canCreateCrop, imageId, creationTargetImageIds]
  )

  // §8.3.2's optimistic-cache-update fix: the UPDATE below is an async IPC round-trip, not an
  // instant local write. If the local cache weren't updated until that round-trip resolved, the
  // renderer would keep rendering the PRE-drag geometry for one or more frames the instant the
  // live drag-preview clears on mouseup — a visible revert-then-settle flicker. Apply the exact
  // geometry just written to the local `annotations` state SYNCHRONOUSLY (before the `await`,
  // so it lands in the same render as the drag-preview clearing), since it's already known
  // locally — no need to wait for a round-trip to know what to show. Covers every drag-then-
  // commit interaction that goes through this one function: resize handles (§8.3.0/§8.3.2) and
  // body-drag move (§8.3.3).
  const updateGeometry = useCallback(async (id: string, geometry: AnnotationGeometry) => {
    // Prompt 178 (LK-1): a crop a locked figure uses does not move. The drag snaps back and ONE toast offers `Make a copy`: a fork (CG-5) at the dragged
    // geometry, the original untouched (main refuses the move as well).
    const lockedTip = cropLocksRef.current[id]
    if (lockedTip) {
      setAnnotations((prev) => [...prev])
      showToast(`${lockedTip}. This crop cannot move.`, 'error', {
        actions: [
          {
            label: 'Make a copy',
            onClick: () => {
              void runMutation(() => window.api.annotations.makeCopy(id, geometry))
                .then((copy) => {
                  notifyDataChanged(TABLE_NAME)
                  setSelectedIds(new Set([copy.id]))
                  showToast(`Made ${copy.name}`)
                })
                .catch((error) => showFailure('make a copy of the crop', error))
            }
          }
        ]
      })
      return
    }
    const geometryJson = JSON.stringify(geometry)
    let previous: AnnotationWithTags | undefined
    setAnnotations((prev) =>
      prev.map((a) => {
        if (a.id !== id) return a
        previous = a
        return { ...a, geometry_json: geometryJson }
      })
    )
    try {
      await runMutation(() => window.api.annotations.update(id, { geometry }))
      notifyDataChanged(TABLE_NAME)
    } catch (error) {
      // Defensive fallback only — practically unreachable for a local SQLite write. Revert the
      // optimistic value rather than leave the cache showing an edit that was never persisted,
      // and say what failed (UI-8) rather than an unhandled rejection.
      if (previous) setAnnotations((prev) => prev.map((a) => (a.id === id ? previous! : a)))
      showFailure('move the crop', error)
    }
  }, [])

  const updateProteinName = useCallback(async (id: string, value: string) => {
    await runMutation(() => window.api.annotations.update(id, { proteinName: value }))
    notifyDataChanged(TABLE_NAME)
  }, [])

  // §8.3.9: commit-on-blur/Enter from whichever of the two surfaces (bubble or crop card field)
  // currently has focus — both call this same no-arg function rather than each independently
  // passing an id/value pair, so there's exactly one commit path for the shared draft.
  const commitProteinNameDraft = useCallback(() => {
    if (!selectedId) return
    void updateProteinName(selectedId, proteinNameDraft)
  }, [selectedId, proteinNameDraft, updateProteinName])

  const updateEntryName = useCallback(async (id: string, value: string) => {
    await runMutation(() => window.api.annotations.update(id, { entryName: value }))
    notifyDataChanged(TABLE_NAME)
  }, [])

  const commitEntryNameDraft = useCallback(() => {
    if (!selectedId) return
    void updateEntryName(selectedId, entryNameDraft)
  }, [selectedId, entryNameDraft, updateEntryName])

  const updateNotes = useCallback(async (id: string, value: string) => {
    await runMutation(() => window.api.annotations.update(id, { notes: value }))
    notifyDataChanged(TABLE_NAME)
  }, [])

  const toggleLock = useCallback(
    async (id: string) => {
      const current = annotations.find((a) => a.id === id)
      if (!current) return
      await runMutation(() => window.api.annotations.update(id, { isLocked: current.is_locked !== 1 }))
      notifyDataChanged(TABLE_NAME)
    },
    [annotations]
  )

  // §8.3.1: caller (the confirm modal) uses refCount to pick the right confirmation message.
  const requestDelete = useCallback(async (id: string): Promise<{ id: string; refCount: number }> => {
    const refCount = await window.api.annotations.figureCellRefCount(id)
    return { id, refCount }
  }, [])

  const confirmDelete = useCallback(
    async (id: string) => {
      await runMutation(() => window.api.annotations.delete(id))
      notifyDataChanged(TABLE_NAME)
      notifyDataChanged('figure_cells')
      setSelectedIds((previous) => new Set([...previous].filter((selected) => selected !== id)))
    },
    []
  )

  const deleteSelection = useCallback(async (annotationIds: string[], markIds: string[]) => {
    if (annotationIds.length === 0 && markIds.length === 0) return
    await runMutation(() => window.api.annotations.deleteSelection(annotationIds, markIds))
    notifyDataChanged(TABLE_NAME)
    notifyDataChanged('mw_marks')
    notifyDataChanged('figure_cells')
    setSelectedIds((previous) => new Set([...previous].filter((id) => !annotationIds.includes(id))))
  }, [])
  const toggleHiddenOnChannel = useCallback(async (annotationId: string, activeImageId: string) => {
    await runMutation(() => window.api.annotations.toggleHiddenOnChannel(annotationId, activeImageId))
    notifyDataChanged(TABLE_NAME)
  }, [])
  // A clone's primary row is returned by the existing IPC contract. For a new multi-channel
  // region, resolve that fresh group to publish every entity created by the one mutation; a
  // standalone/single-channel clone intentionally remains a one-id batch.
  const notifyCreatedCropBatch = useCallback(async (created: AnnotationRow): Promise<void> => {
    const channels = created.linked_group_id === null
      ? []
      : await window.api.annotations.regionChannels(created.id)
    const createdIds = channels.flatMap((channel) => channel.annotationId === null ? [] : [channel.annotationId])
    notifyLibraryItemCreated('crops', createdIds.length > 0 ? createdIds : [created.id])
  }, [])

  const duplicateAt = useCallback(async (id: string, geometry: AnnotationGeometry): Promise<string | undefined> => {
    const created = await runMutation(() => window.api.annotations.duplicate(id, geometry))
    await notifyCreatedCropBatch(created)
    notifyDataChanged(TABLE_NAME)
    setSelectedIds(new Set([created.id]))
    return created.id
  }, [notifyCreatedCropBatch])

  const copySelected = useCallback(() => {
    if (!selectedAnnotation) return
    setCropClipboard({
      sourceAnnotationId: selectedAnnotation.id,
      sourceTool: selectedAnnotation.tool,
      sourceName: selectedAnnotation.name,
      geometry: JSON.parse(selectedAnnotation.geometry_json) as AnnotationGeometry,
      entryName: selectedAnnotation.entry_name,
      proteinName: selectedAnnotation.protein_name,
      notes: selectedAnnotation.notes
    })
  }, [selectedAnnotation])

  const hasClipboard = useCallback(() => getCropClipboard() !== null, [])

  const commitPaste = useCallback(
    async (pasted: AnnotationGeometry) => {
      const clip = getCropClipboard()
      if (!clip || !imageId) return
      const created = await runMutation(() => window.api.annotations.paste(imageId, clip.sourceAnnotationId, pasted))
      await notifyCreatedCropBatch(created)
      notifyDataChanged(TABLE_NAME)
      setSelectedIds(new Set([created.id]))
      setActiveToolState(null)
    },
    [imageId, notifyCreatedCropBatch]
  )

  // §8.3.4 Path 1: Ctrl/Cmd+V, cascading 20px offset from the clipboard's original absolute position.
  const pasteCascade = useCallback(async () => {
    const clip = getCropClipboard()
    if (!clip || !targetImage) return
    const count = bumpPasteCount()
    const offset = 20 * count
    let pasted = translateGeometry(clip.sourceTool, clip.geometry, { x: offset, y: offset })
    pasted = clampToImageBounds(clip.sourceTool, pasted, targetImage.pixel_width, targetImage.pixel_height)
    await commitPaste(pasted)
  }, [targetImage, commitPaste])

  // §8.3.4 Path 2: right-click empty canvas -> Paste, centered at the clicked point.
  const pasteAtPoint = useCallback(
    async (point: Point) => {
      const clip = getCropClipboard()
      if (!clip || !targetImage) return
      let pasted = centerAtPoint(clip.sourceTool, clip.geometry, point)
      pasted = clampToImageBounds(clip.sourceTool, pasted, targetImage.pixel_width, targetImage.pixel_height)
      await commitPaste(pasted)
    },
    [targetImage, commitPaste]
  )

  const addTag = useCallback(async (id: string, name: string) => {
    await runMutation(() => window.api.annotations.addTag(id, name))
    notifyDataChanged(TABLE_NAME)
  }, [])

  const removeTag = useCallback(async (id: string, tagId: string) => {
    await runMutation(() => window.api.annotations.removeTag(id, tagId))
    notifyDataChanged(TABLE_NAME)
  }, [])

  const setAntibody = useCallback(async (id: string, record: Partial<AntibodyRecord>) => {
    await runMutation(() => window.api.annotations.setAntibody(id, record))
    notifyDataChanged(TABLE_NAME)
  }, [])

  const [saveMode, setSaveMode] = useState<SaveAsNewImageMode>('raw')
  useEffect(() => {
    let cancelled = false
    void window.api.fileNav.readSettings().then((settings) => { if (!cancelled) setSaveMode(normalizeSaveAsNewImageMode(settings.saveAsNewImageMode)) }).catch(() => undefined)
    return () => { cancelled = true }
  }, [])
  const saveModeRef = useRef(saveMode)
  useEffect(() => {
    saveModeRef.current = saveMode
  }, [saveMode])
  const saveAsNewImage = useCallback(async (id: string, explicit?: SaveAsNewImageMode) => {
    const mode = explicit ?? saveModeRef.current
    if (explicit !== undefined && explicit !== saveModeRef.current) {
      setSaveMode(explicit)
      void window.api.fileNav.writeSettings({ saveAsNewImageMode: explicit }).catch(() => undefined)
    }
    const result = await runMutation(() => window.api.annotations.saveAsNewImage(id, mode))
    if (!result) return
    notifyDataChanged('filesystem_items')
    notifyDataChanged('images')
    requestReveal(result.id)
    showToast(`Saved crop as new image "${result.name}"${mode === 'bake' ? ' (display baked in, 8-bit)' : ''}.`)
  }, [])

  const copyAsImage = useCallback(async (id: string) => {
    await window.api.annotations.copyAsImage(id)
    showToast('Copied region to clipboard as image.')
  }, [])

  const setChannelMembership = useCallback(async (annotationId: string, targetImageId: string, applied: boolean) => {
    // Preserve the Crop card when its selected row is removed, without changing the canvas's
    // channel view. This is selection continuity, not a per-channel focus mode.
    if (!applied) {
      const removedId = regionChannels.find((channel) => channel.imageId === targetImageId)?.annotationId
      const fallback = regionChannels.find((channel) => channel.imageId !== targetImageId && channel.annotationId !== null)
      if (removedId === selectedId && fallback?.annotationId) select(fallback.annotationId)
    }
    await runMutation(() => window.api.annotations.setChannelMembership(annotationId, targetImageId, applied))
    notifyDataChanged(TABLE_NAME)
  }, [regionChannels, select, selectedId])

  return {
    cropLocks,
    annotations,
    loading,
    selectedIds,
    selectedId,
    selectedAnnotation,
    channelMembers,
    regionChannels,
    regionAnnotations,
    orphanedRegions,
    select,
    toggleSelection,
    selectMarquee,
    activeTool,
    setActiveTool,
    selectedLadderId,
    ladderActiveIndex,
    ladderPanelOpen,
    selectLadder,
    setLadderActiveIndex,
    setLadderPanelOpen,
    canCreateCrop,
    createAnnotation,
    updateGeometry,
    updateProteinName,
    proteinNameDraft,
    setProteinNameDraft,
    commitProteinNameDraft,
    updateEntryName,
    entryNameDraft,
    setEntryNameDraft,
    commitEntryNameDraft,
    justCreatedId,
    acknowledgeCreated,
    proteinFocusRequest,
    acknowledgeProteinFocus,
    updateNotes,
    toggleLock,
    requestDelete,
    confirmDelete,
    deleteSelection,
    toggleHiddenOnChannel,
    duplicateAt,
    copySelected,
    hasClipboard,
    pasteCascade,
    pasteAtPoint,
    addTag,
    removeTag,
    setAntibody,
    saveAsNewImage,
    saveAsNewImageMode: saveMode,
    copyAsImage,
    setChannelMembership
  }
}

export { computeBoundingBox }
