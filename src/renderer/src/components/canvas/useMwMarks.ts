import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { runMutation } from '../../state/mutationRunner'
import { notifyDataChanged, subscribeDataChanged } from '../../state/dataInvalidation'
import type { AnnotationWithTags, Point } from '../../../../shared/annotationTypes'
import type { CreateMwMarkInput, MwMarkRow } from '../../../../shared/mwMarkTypes'
import { mwUnitOfMarks, type MwUnit } from '../../../../shared/mwUnits'
import { showFailure } from '../../state/failureToast'

const TABLE_NAME = 'mw_marks'

// §8.4.4 — one logical mark's complete, cross-channel state, read from EVERY channel of its set
// (not just the channels currently on screen): which channels it exists on and which crops each of
// its per-channel rows is attached to. The MW-marker strip and anything else that needs "the whole
// mark" reads this instead of keeping its own copy.
export interface MwMarkMembership {
  // Every image (channel) a row of this mark's linked group lives on.
  channelImageIds: string[]
  // Union of the group's attachment rows (annotation ids, per-channel).
  attachedAnnotationIds: string[]
  // 1 = automatic attachment. Uniform across a linked group (every command writes the whole group).
  autoAttach: 0 | 1
}

export interface UseMwMarksResult {
  marks: MwMarkRow[]
  // Prompt 333 (LD-7): the unit of the open image's marks (every channel of its set), null while none has a value
  imageUnit: MwUnit | null
  // LD-8: the unit of its OTHER marks: null = this mark is the only one with a value (or the first), so its unit can still be chosen
  unitOfOthers: (markId: string) => MwUnit | null
  // §8.4.4 — membership of a mark by any of its row ids (undefined while not loaded / unknown).
  membershipFor: (markId: string) => MwMarkMembership | undefined
  // §8.4.4 — every NON-orphan crop on every channel of the open set (just the open image when it is
  // not in a set), in channel order then the crop list's own order. Source for the blot bubbles.
  channelCrops: AnnotationWithTags[]
  // §8.4's marquee multi-select — selectedIds generalizes the old single selectedId, a superset:
  // a plain click-select still produces a one-element set, so every existing single-mark code
  // path (bubble drag, Esc-deselect, double-click-to-edit) keeps working completely unchanged by
  // continuing to read the derived `selectedId` below rather than `selectedIds` directly.
  selectedIds: Set<string>
  // Derived: the sole member of selectedIds, or null if the set has 0 or 2+ members. Every
  // pre-marquee single-mark UI (MwValueBubble's own "engaged" amber-border state, the Delete-key
  // handler's old single-id path, etc.) reads this, unaffected by the marquee feature existing at
  // all — it degenerates to exactly the old selectedId semantics whenever at most one mark is
  // selected, which is the only case any of that code ever needs to handle.
  selectedId: string | null
  // Replaces the current selection with exactly one mark (or clears it, for null) — the original
  // select() signature/behaviour, unchanged, still what every click-to-select call site uses.
  select: (id: string | null) => void
  // §8.4 marquee mouseup: replaces or ADDS to the current selection (Shift-held convention).
  selectMarquee: (ids: string[], additive: boolean) => void
  isNewMark: (id: string) => boolean // Prompt 336 (LW-8): made by a click on this image since it was opened, so its label, line and dot come in
  createMark: (position: Point, annotationIds?: string[], valueKda?: number | null, valueUnit?: MwUnit) => Promise<string | undefined>
  updateValue: (id: string, valueKda: number | null, valueUnit?: MwUnit) => Promise<void>
  setImageUnit: (unit: MwUnit) => Promise<boolean> // Prompt 335 (UN-4): kb <-> bp for every mark of the image, one undo step; false = refused (said in a toast)
  updatePosition: (id: string, x: number, y: number) => Promise<void>
  updateLabelOffset: (id: string, offsetX: number, offsetY: number) => Promise<void>
  deleteMark: (id: string) => Promise<void>
  // §8.4 — multi-mark delete (marquee selection, or right-click "Delete markers" with 2+ marks
  // selected): every selected mark removed in ONE mutateMany()/one undo step, not N separate
  // deletes.
  deleteMarks: (ids: string[]) => Promise<void>
  // Live (uncommitted) bubble-drag offset, keyed by mark id — set by whichever MwValueBubble is
  // currently being dragged (a self-contained DOM drag, not routed through the canvas's own
  // pointer handlers), read by ImageCanvas's layout computation so the dot->bubble connector line
  // follows the drag in real time before the one commit on release.
  liveDragOffsets: Map<string, Point>
  setLiveDragOffset: (id: string, offset: Point | null) => void
  // §8.5 — multi-channel MW-mark linking.
  applyToChannels: (sourceMarkIds: string[], targetImageIds: string[]) => Promise<void>
  setChannelMembership: (sourceMarkIds: string[], targetImageId: string, applied: boolean) => Promise<void>
  unlinkFromGroup: (id: string) => Promise<void>
  getLinkedSiblingImageIds: (sourceMarkIds: string[]) => Promise<string[]>
  attachToCrop: (markIds: string[], annotationId: string) => Promise<void>
  bindToCrops: (markIds: string[], annotationIds: string[]) => Promise<void>
  unbind: (markIds: string[]) => Promise<void>
}

// Data/selection layer for MW marks — a separate hook from useAnnotations (marks are a different
// table with a different lifecycle), sharing only the same mutate()-backed IPC/
// notifyDataChanged/subscribeDataChanged plumbing every other entity here already uses. The value
// bubble is always rendered for every mark (a persistent DOM element, not a transient editor), so
// there's no separate "editing" state here — a mark's bubble simply mounts once, on creation, and
// auto-focuses then via its own mount effect.
// A set stores one physical MW mark as linked per-channel rows. The canvas still renders one
// dot/value bubble for that logical mark, but needs attachment rows from every visible channel so
// its connector list is complete in a composite. Keep the label-bearing/source row as the visual
// representative and fold its siblings' visible attachment ids into it.
function collapseLinkedMarkRows(rows: readonly MwMarkRow[]): MwMarkRow[] {
  const groups = new Map<string, MwMarkRow[]>()
  for (const mark of rows) {
    const key = mark.linked_group_id ?? mark.id
    const group = groups.get(key)
    if (group) group.push(mark)
    else groups.set(key, [mark])
  }
  return [...groups.values()].map((group) => {
    const representative = group.find((mark) => mark.value_kda !== null) ?? group[0]
    return {
      ...representative,
      attached_annotation_ids: [...new Set(group.flatMap((mark) => mark.attached_annotation_ids))]
    }
  })
}

// The row id collapseLinkedMarkRows would pick to represent a linked group.
function representativeId(group: readonly MwMarkRow[]): string {
  return (group.find((mark) => mark.value_kda !== null) ?? group[0]).id
}

export function useMwMarks(
  imageId: string | null,
  visibleImageIds: readonly string[] = [],
  // §8.4.4 — every channel of the open set (empty = just `imageId`). Marks/crops of ALL of these are
  // loaded for membership; only `visibleImageIds` feed the canvas's `marks`.
  allChannelImageIds: readonly string[] = []
): UseMwMarksResult {
  const [rawRows, setRawRows] = useState<MwMarkRow[]>([])
  const [channelCrops, setChannelCrops] = useState<AnnotationWithTags[]>([])
  const groupKeyByIdRef = useRef<Map<string, string>>(new Map())
  const [newMarks, setNewMarks] = useState<{ imageId: string | null; ids: ReadonlySet<string> }>({ imageId, ids: new Set() })
  const isNewMark = useCallback((id: string) => newMarks.imageId === imageId && newMarks.ids.has(id), [imageId, newMarks])
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const selectedId = selectedIds.size === 1 ? [...selectedIds][0] : null
  const [liveDragOffsets, setLiveDragOffsets] = useState<Map<string, Point>>(new Map())
  // The open image remains first so a freshly-created mark's source/value row is always the
  // representative, even when the crop canvas is scoped to another channel.
  const visibleImageIdsKey = [...new Set([imageId, ...visibleImageIds].filter((id): id is string => id !== null))].join(',')
  const allImageIdsKey = [...new Set([imageId, ...visibleImageIds, ...allChannelImageIds].filter((id): id is string => id !== null))].join(',')
  const channelImageIdsKey = [...new Set(allChannelImageIds.length > 0 ? allChannelImageIds : imageId ? [imageId] : [])].join(',')

  const setLiveDragOffset = useCallback((id: string, offset: Point | null) => {
    setLiveDragOffsets((prev) => {
      const next = new Map(prev)
      if (offset) next.set(id, offset)
      else next.delete(id)
      return next
    })
  }, [])

  const refresh = useCallback(async () => {
    if (!allImageIdsKey) {
      setRawRows([])
      setChannelCrops([])
      return
    }
    const [rows, crops] = await Promise.all([
      Promise.all(allImageIdsKey.split(',').map((id) => window.api.mwMarks.list(id))).then((lists) => lists.flat()),
      Promise.all(channelImageIdsKey.split(',').filter(Boolean).map((id) => window.api.annotations.list(id))).then((lists) =>
        lists.flat().filter((annotation) => annotation.is_orphaned === 0)
      )
    ])
    // A removed channel row can be the one whose id the selection holds (the mark itself lives on:
    // its other rows remain). Re-point such a selection at the surviving group's representative.
    const groups = new Map<string, MwMarkRow[]>()
    for (const mark of rows) {
      const key = mark.linked_group_id ?? mark.id
      const group = groups.get(key)
      if (group) group.push(mark)
      else groups.set(key, [mark])
    }
    const liveIds = new Set(rows.map((mark) => mark.id))
    const previousKeys = groupKeyByIdRef.current
    setSelectedIds((previous) => {
      let changed = false
      const next = new Set<string>()
      for (const id of previous) {
        if (liveIds.has(id)) {
          next.add(id)
          continue
        }
        // An id this hook never saw (a just-created mark selected before its refresh landed) is kept.
        if (!previousKeys.has(id)) {
          next.add(id)
          continue
        }
        const group = groups.get(previousKeys.get(id)!)
        changed = true
        if (group && group.length > 0) next.add(representativeId(group))
      }
      return changed ? next : previous
    })
    groupKeyByIdRef.current = new Map(rows.map((mark) => [mark.id, mark.linked_group_id ?? mark.id]))
    setRawRows(rows)
    setChannelCrops(crops)
  }, [allImageIdsKey, channelImageIdsKey])

  const marks = useMemo(() => {
    const visible = new Set(visibleImageIdsKey.split(',').filter(Boolean))
    return collapseLinkedMarkRows(rawRows.filter((mark) => visible.has(mark.image_id)))
  }, [rawRows, visibleImageIdsKey])

  const imageUnit = useMemo(() => mwUnitOfMarks(rawRows), [rawRows])
  const unitOfOthers = useCallback(
    (markId: string): MwUnit | null => {
      const key = groupKeyByIdRef.current.get(markId) ?? markId
      return mwUnitOfMarks(rawRows.filter((mark) => (mark.linked_group_id ?? mark.id) !== key))
    },
    [rawRows]
  )

  const membershipFor = useCallback(
    (markId: string): MwMarkMembership | undefined => {
      const row = rawRows.find((mark) => mark.id === markId)
      if (!row) return undefined
      const group = row.linked_group_id === null ? [row] : rawRows.filter((mark) => mark.linked_group_id === row.linked_group_id)
      return {
        channelImageIds: [...new Set(group.map((mark) => mark.image_id))],
        attachedAnnotationIds: [...new Set(group.flatMap((mark) => mark.attached_annotation_ids))],
        autoAttach: row.auto_attach
      }
    },
    [rawRows]
  )

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    setSelectedIds(new Set())
  }, [imageId])

  useEffect(() => subscribeDataChanged(TABLE_NAME, () => void refresh()), [refresh])
  // Crop creation can add mw_mark_crops rows for marks that predate the crop. The annotation
  // invalidation is the renderer-side signal for that same atomic mutation.
  useEffect(() => subscribeDataChanged('annotations', () => void refresh()), [refresh])

  const select = useCallback((id: string | null) => setSelectedIds(id ? new Set([id]) : new Set()), [])
  const selectMarquee = useCallback((ids: string[], additive: boolean) => {
    setSelectedIds((prev) => (additive ? new Set([...prev, ...ids]) : new Set(ids)))
  }, [])

  const createMark = useCallback(
    async (position: Point, annotationIds: string[] = [], valueKda?: number | null, valueUnit?: MwUnit): Promise<string | undefined> => {
      if (!imageId) return undefined
      const input: CreateMwMarkInput = { imageId, position, annotationIds, valueKda, valueUnit }
      let created: MwMarkRow
      try {
        created = await runMutation(() => window.api.mwMarks.create(input))
      } catch (error) {
        showFailure('place the MW marker', error) // UN-3: the image has marks of another unit
        return undefined
      }
      setNewMarks((previous) => ({ imageId, ids: new Set([...(previous.imageId === imageId ? previous.ids : []), created.id]) })) // before its row is read back, so it is drawn as new from its first frame
      notifyDataChanged(TABLE_NAME)
      // Standalone empty marks engage their editor immediately. An atomically-valued ladder mark
      // is ready as-created and must not steal focus/arrow keys from ladder mode.
      setSelectedIds(valueKda === undefined ? new Set([created.id]) : new Set())
      return created.id
    },
    [imageId]
  )

  const updateValue = useCallback(async (id: string, valueKda: number | null, valueUnit?: MwUnit) => {
    try {
      await runMutation(() => window.api.mwMarks.updateValue(id, valueKda, valueUnit))
    } catch (error) {
      showFailure('change the MW value', error)
    }
    notifyDataChanged(TABLE_NAME)
  }, [])

  const setImageUnit = useCallback(async (unit: MwUnit): Promise<boolean> => {
    if (!imageId) return false
    try {
      await runMutation(() => window.api.mwMarks.setImageUnit(imageId, unit))
    } catch (error) {
      showFailure('change the unit', error)
      return false
    }
    notifyDataChanged(TABLE_NAME)
    return true
  }, [imageId])

  // §8.3.2's optimistic-cache-update discipline, reused here exactly as updateGeometry applies it
  // to crop geometry — write the local cache synchronously, before the await, so the live
  // drag-preview clearing on mouseup and the committed value landing in `marks` happen in the
  // same render, with no revert-then-settle flicker.
  const updatePosition = useCallback(async (id: string, x: number, y: number) => {
    let previous: MwMarkRow | undefined
    setRawRows((prev) =>
      prev.map((m) => {
        if (m.id !== id) return m
        previous = m
        return { ...m, position_x: x, position_y: y }
      })
    )
    try {
      await runMutation(() => window.api.mwMarks.updatePosition(id, x, y))
      notifyDataChanged(TABLE_NAME)
    } catch (error) {
      if (previous) setRawRows((prev) => prev.map((m) => (m.id === id ? previous! : m)))
      showFailure('move the MW marker', error)
    }
  }, [])

  // Same optimistic-cache-update discipline as updatePosition above — write the local cache
  // synchronously before the await, so the drag's live preview (via liveDragOffsets, cleared by
  // the bubble itself right after calling this) and the committed value land in the same render.
  const updateLabelOffset = useCallback(async (id: string, offsetX: number, offsetY: number) => {
    let previous: MwMarkRow | undefined
    setRawRows((prev) =>
      prev.map((m) => {
        if (m.id !== id) return m
        previous = m
        return { ...m, label_offset_x: offsetX, label_offset_y: offsetY }
      })
    )
    try {
      await runMutation(() => window.api.mwMarks.updateLabelOffset(id, offsetX, offsetY))
      notifyDataChanged(TABLE_NAME)
    } catch (error) {
      if (previous) setRawRows((prev) => prev.map((m) => (m.id === id ? previous! : m)))
      showFailure('move the MW label', error)
    }
  }, [])

  const deleteMark = useCallback(async (id: string) => {
    await runMutation(() => window.api.mwMarks.delete(id))
    notifyDataChanged(TABLE_NAME)
    setSelectedIds((prev) => {
      if (!prev.has(id)) return prev
      const next = new Set(prev)
      next.delete(id)
      return next
    })
  }, [])

  // §8.4 — multi-mark delete, one mutateMany()/one undo step regardless of how many marks.
  const deleteMarks = useCallback(async (ids: string[]) => {
    if (ids.length === 0) return
    await runMutation(() => window.api.mwMarks.deleteMany(ids))
    notifyDataChanged(TABLE_NAME)
    const idSet = new Set(ids)
    setSelectedIds((prev) => new Set([...prev].filter((id) => !idSet.has(id))))
  }, [])

  // §8.5 — "Apply to channel(s)" / "Unlink from other channels".
  const applyToChannels = useCallback(async (sourceMarkIds: string[], targetImageIds: string[]) => {
    await runMutation(() => window.api.mwMarks.applyToChannels(sourceMarkIds, targetImageIds))
    notifyDataChanged(TABLE_NAME)
  }, [])
  const setChannelMembership = useCallback(async (sourceMarkIds: string[], targetImageId: string, applied: boolean) => {
    await runMutation(() => window.api.mwMarks.setChannelMembership(sourceMarkIds, targetImageId, applied))
    notifyDataChanged(TABLE_NAME)
  }, [])
  const unlinkFromGroup = useCallback(async (id: string) => {
    await runMutation(() => window.api.mwMarks.unlinkFromGroup(id))
    notifyDataChanged(TABLE_NAME)
  }, [])
  const getLinkedSiblingImageIds = useCallback((sourceMarkIds: string[]) => window.api.mwMarks.getLinkedSiblingImageIds(sourceMarkIds), [])
  const attachToCrop = useCallback(async (markIds: string[], annotationId: string) => {
    await runMutation(() => window.api.mwMarks.attachToCrop(markIds, annotationId))
    notifyDataChanged(TABLE_NAME)
  }, [])
  const bindToCrops = useCallback(async (markIds: string[], annotationIds: string[]) => {
    await runMutation(() => window.api.mwMarks.bindToCrops(markIds, annotationIds))
    notifyDataChanged(TABLE_NAME)
  }, [])
  const unbind = useCallback(async (markIds: string[]) => {
    await runMutation(() => window.api.mwMarks.unbind(markIds))
    notifyDataChanged(TABLE_NAME)
  }, [])

  return {
    marks,
    imageUnit,
    unitOfOthers,
    membershipFor,
    channelCrops,
    selectedIds,
    selectedId,
    select,
    selectMarquee,
    isNewMark,
    createMark,
    updateValue,
    setImageUnit,
    updatePosition,
    updateLabelOffset,
    deleteMark,
    deleteMarks,
    liveDragOffsets,
    setLiveDragOffset,
    applyToChannels,
    setChannelMembership,
    unlinkFromGroup,
    getLinkedSiblingImageIds,
    attachToCrop,
    bindToCrops,
    unbind
  }
}
