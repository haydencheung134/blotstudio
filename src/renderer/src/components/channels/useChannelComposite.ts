import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { saturationPaintValue, scanSaturationOfRow } from '../../../../shared/sourceKind'
import { buildDisplayLUT, clampGamma } from '../../../../shared/displayModel'
import { buildFineLut, downsampleNative, packTable, previewSize, renderDisplay, renderDisplayFine } from '../../../../shared/displayRender'
import { compositeChannelLayers, loneTintTable, type ChannelLayer } from '../../../../shared/channelBlend'
import { isHeatmapTint } from '../../../../shared/channelColors'
import { clipColoursFor, compositeClipClasses, countClipClasses, GREY_RAMP, OVERLAY_COLOURS, paintClipClasses, type ClipChannel } from '../../../../shared/displayHistogram'
import { useSetDetectorMasks } from '../adjustments/useDetectorClipping'
import type { ImageRow, ImageStatsDto, NativeDisplayBuffer } from '../../../../shared/imageTypes'
import { pruneTarget, selectAll, selectOnly, toggleTarget } from '../../../../shared/channelTarget'
import { DisplayEditSession } from '../../../../shared/displayEditSession'
import { channelHooks, type AdjustmentPatch } from '../../../../shared/displaySessionHooks'
import { registerPendingDisplayWrites } from '../../state/pendingDisplayWrites'
import { runMutation } from '../../state/mutationRunner'
import { notifyDataChanged, subscribeDataChanged } from '../../state/dataInvalidation'
import { isViewOnlyNow } from '../../state/viewOnly'
import { exploreImage, subscribeExplore, withExplore } from '../../state/exploreDisplay'
import { useExploreQuantVersion } from '../../state/exploreQuant'
import { tintInvertedOf } from '../../state/tintPolarity'

export interface ChannelComposite {
  setId: string
  setName: string | undefined
  loading: boolean
  members: ImageRow[]
  setMembers: Dispatch<SetStateAction<ImageRow[]>>
  enabledIds: Set<string>
  toggleEnabled: (id: string) => void
  selectedChannelIds: Set<string>
  selectChannel: (id: string, additive: boolean) => void
  focusChannel: (id: string) => void
  clearChannelSelection: () => void
  // CH-1: the `All` chip
  selectAllChannels: () => void
  primarySelectedMember: ImageRow | null
  leadMember: ImageRow | null
  compositeDataUrl: string | null
  // DP-12: the kept composite canvas (drawn directly by ImageCanvas) and whether a display gesture is open on the strip
  liveSource: { canvas: HTMLCanvasElement; version: number } | null
  gesturing: boolean
  reorderChannels: (orderedImageIds: string[]) => void
  updateTitle: (imageId: string, title: string) => void
  updateColor: (imageId: string, color: string) => void
  setOriginal: (imageId: string) => void
  setChannelAdjustment: (imageIds: readonly string[], patch: Partial<Pick<ImageRow, 'display_gamma' | 'inverted' | 'display_min' | 'display_max'>>, immediate?: boolean) => void
  // DP-10: one held drag on the strip = one gesture (`endChannelGesture(true)` = Escape: restore, write nothing)
  beginChannelGesture: (imageIds: readonly string[]) => void
  endChannelGesture: (cancel?: boolean) => void
  // K-7 (Prompt 285): the decoded member pictures already in memory (native depth), by image id: the display panel counts the pixels at the file's maximum from them
  memberNatives: Record<string, NativeDisplayBuffer>
  // Prompt 301 (DC-4): with the overlay on, the legend chip's counts (magenta: the visible channels' full-resolution detector counts; red / blue: composite pixels painted)
  clipLegend: { saturated: number; high: number; low: number } | null
}

// §8.7, extracted 2026-08-26 so the composite (members/bitmaps/blend) is computed exactly ONCE
// per open set and shared by both the main workspace canvas (App.tsx, which now shows the
// composite and the right-panel channel list
// (ChannelsPanel), rather than each independently loading bitmaps and recomputing the blend.
// `showClipping` (§8.6B.6, session-only): the clipping overlay of the visible channels, drawn on the canvas only (user request 2026-12-05).
export function useChannelComposite(setId: string | null, showClipping: boolean = false): ChannelComposite {
  const [setName, setSetName] = useState<string | undefined>(undefined)
  const [loading, setLoading] = useState(true)
  const [members, setMembers] = useState<ImageRow[]>([])
  // Prompt 133: each member's working picture at NATIVE depth (tone-mapped per member with its own four numbers below, then blended) and its statistics
  const [bitmaps, setBitmaps] = useState<Record<string, NativeDisplayBuffer>>({})
  const [memberStats, setMemberStats] = useState<Record<string, ImageStatsDto | null>>({})
  // Session-local, NOT persisted (§8.7) — which channels currently contribute to the composite.
  const [enabledIds, setEnabledIds] = useState<Set<string>>(new Set())
  const [selectedChannelIds, setSelectedChannelIds] = useState<Set<string>>(new Set())
  const [leadMember, setLeadMember] = useState<ImageRow | null>(null)
  const [compositeDataUrl, setCompositeDataUrl] = useState<string | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const seenIdsRef = useRef(new Set<string>()) // the channels already given their initial visibility in this open set
  const clipCanvasRef = useRef<HTMLCanvasElement | null>(null) // the composite + the clipping overlay (what the canvas shows while clipping is on; never encoded)
  const encodedRef = useRef<unknown[] | null>(null) // the inputs of the last encoded data URL (a clipping toggle alone does not re-encode)
  const [gesturing, setGesturing] = useState(false)

  const authorMembersRef = useRef<ImageRow[]>([]) // Prompt 167: the stored (author's) rows of the members
  const refresh = async (id: string): Promise<void> => {
    const [name, rows, lead] = await Promise.all([window.api.imageSet.getName(id), window.api.imageSet.getMembers(id), window.api.imageSet.resolveLeadImage(id)])
    setSetName(name)
    authorMembersRef.current = rows
    setMembers(rows.map(withExplore)) // Prompt 167 (RP-11): the stored rows with any explored values on top
    setLeadMember(lead ?? null)
    setSelectedChannelIds((prev) =>
      pruneTarget(
        prev,
        rows.map((row) => row.id)
      )
    )
    // a channel is made visible only the FIRST time it is seen (a new member, or the set just opened); a refresh after an edit never brings back a channel the user hid
    const seen = seenIdsRef.current
    const firstSeen = rows.filter((r) => r.channel_slot !== null && !seen.has(r.id)).map((r) => r.id)
    for (const id of firstSeen) seen.add(id)
    for (const r of rows) if (r.channel_slot === null) seen.delete(r.id) // a channel that loses its slot and gets one back starts visible again, as before
    setEnabledIds((prev) => {
      const next = new Set(prev)
      for (const id of firstSeen) next.add(id)
      for (const r of rows) {
        if (r.channel_slot === null) next.delete(r.id)
      }
      const memberIds = new Set(rows.map((r) => r.id))
      for (const memberId of [...next]) if (!memberIds.has(memberId)) next.delete(memberId)
      return next
    })
    setLoading(false)
  }

  useEffect(() => {
    if (!setId) {
      setMembers([])
      setSetName(undefined)
      setBitmaps({})
      setMemberStats({})
      setLeadMember(null)
      setCompositeDataUrl(null)
      setSelectedChannelIds(new Set())
      return
    }
    setLoading(true)
    seenIdsRef.current = new Set()
    setEnabledIds(new Set())
    setSelectedChannelIds(selectAll()) // CH-1: a change of the open image resets the target to `All`
    void refresh(setId)
  }, [setId])

  useEffect(() => {
    if (!setId) return
    return subscribeDataChanged('images', () => void refresh(setId))
  }, [setId])
  // Explore display changed: the members are the author's rows with the explored values on top (nothing is fetched or written)
  useEffect(() => subscribeExplore(() => setMembers(authorMembersRef.current.map(withExplore))), [])

  // §8.7.1 — bitmaps are keyed on (member, orientation) so an orientation change/undo reloads them.
  const memberIdsKey = members.map((m) => `${m.id}|${m.orientation}|${m.content_hash}`).join(',')
  useEffect(() => {
    if (!memberIdsKey) return
    let cancelled = false
    const ids = memberIdsKey.split(',').map((entry) => entry.split('|')[0])
    void Promise.all(
      ids.map((id) => Promise.all([window.api.images.getNativeDisplay(id, 'display'), window.api.images.getStats(id).catch(() => null)]).then(([buffer, stats]) => [id, buffer, stats] as const))
    ).then((triples) => {
      if (cancelled) return
      setBitmaps(Object.fromEntries(triples.map(([id, buffer]) => [id, buffer])))
      setMemberStats(Object.fromEntries(triples.map(([id, , stats]) => [id, stats])))
    })
    return () => {
      cancelled = true
    }
  }, [memberIdsKey])

  function toggleEnabled(id: string): void {
    setEnabledIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  // CH-1 (Prompt 143): a card / chip click makes that channel THE target (it never toggles it off); Ctrl / Cmd / Shift adds or removes one; `selectAllChannels` is the `All` chip.
  function selectChannel(id: string, additive: boolean): void {
    setSelectedChannelIds((previous) => (additive ? toggleTarget(previous, id) : selectOnly(previous, id)))
  }
  function selectAllChannels(): void {
    setSelectedChannelIds(selectAll())
  }

  // §8.9.13 — make `id` the one selected channel (the Quantify engaged layer). Unlike selectChannel it never toggles off.
  function focusChannel(id: string): void {
    setSelectedChannelIds((previous) => (previous.size === 1 && previous.has(id) ? previous : new Set([id])))
  }

  function clearChannelSelection(): void {
    setSelectedChannelIds(new Set())
  }

  const primarySelectedMember = useMemo(() => members.find((member) => selectedChannelIds.has(member.id)) ?? null, [members, selectedChannelIds])

  function reorderChannels(orderedImageIds: string[]): void {
    setMembers((previous) => orderedImageIds.map((id, index) => ({ ...previous.find((member) => member.id === id)!, channel_slot: `C${index + 1}` })))
    void runMutation(() => window.api.imageSet.reorderChannels(setId!, orderedImageIds)).then(() => notifyDataChanged('images'))
  }

  function updateTitle(imageId: string, title: string): void {
    const normalized = title.trim() || null
    setMembers((previous) => previous.map((member) => (member.id === imageId ? { ...member, channel_title: normalized } : member)))
    void runMutation(() => window.api.imageSet.updateChannelTitle(imageId, normalized)).then(() => notifyDataChanged('images'))
  }
  // Picking a real colour always implies tinted — folds the old separate "tint off" checkbox into
  // this one control/one undo step (repository's updateChannelColor now clears tint_off itself).
  const authorOf = (imageId: string): ImageRow | undefined => authorMembersRef.current.find((m) => m.id === imageId)
  function updateColor(imageId: string, color: string): void {
    if (isViewOnlyNow()) {
      const author = authorOf(imageId)
      if (author) exploreImage(author, { channel_color: color, channel_tint_off: 0 }) // RP-11: a temporary tint
      return
    }
    setMembers((prev) => prev.map((m) => (m.id === imageId ? { ...m, channel_color: color, channel_tint_off: 0 } : m)))
    void runMutation(() => window.api.imageSet.updateChannelColor(imageId, color)).then(() => notifyDataChanged('images'))
  }
  // "Original" — untinted; leaves channel_color untouched so a later colour pick remembers it.
  function setOriginal(imageId: string): void {
    if (isViewOnlyNow()) {
      const author = authorOf(imageId)
      if (author) exploreImage(author, { channel_tint_off: 1 })
      return
    }
    setMembers((prev) => prev.map((m) => (m.id === imageId ? { ...m, channel_tint_off: 1 } : m)))
    void runMutation(() => window.api.imageSet.updateChannelTintOff(imageId, true)).then(() => notifyDataChanged('images'))
  }

  // DP-10 (Prompt 150): the same edit session as a lone image (shared/displayEditSession). A held drag on the strip is ONE gesture: the members' numbers change in memory (the
  // picture follows) and nothing is written until it ends - then ONE `updateChannelAdjustments` (one undo step) carrying only the fields that changed. Escape restores and writes
  // nothing. Key bursts / stepper clicks / typed numbers are coalesced by a quiet period; Invert, Auto and Reset are immediate single steps (anything pending is written first).
  const membersRef = useRef<ImageRow[]>([])
  useEffect(() => {
    membersRef.current = members
  }, [members])
  /* eslint-disable react-hooks/refs */
  const [session] = useState(
    () =>
      new DisplayEditSession(
        channelHooks({
          getMembers: () => membersRef.current,
          patchMembers: (ids, patch) => {
            const set = new Set(ids)
            setMembers((previous) => previous.map((member) => (set.has(member.id) ? { ...member, ...patch } : member)))
          },
          write: (ids, patch) => {
            if (isViewOnlyNow()) {
              // RP-11: in a review package the numbers stay in memory, per member (never written)
              for (const id of ids) {
                const author = authorMembersRef.current.find((m) => m.id === id)
                if (author) exploreImage(author, patch as Partial<ImageRow>)
              }
              return
            }
            void runMutation(() => window.api.imageSet.updateChannelAdjustments([...ids], patch)).then(() => notifyDataChanged('images'))
          },
          setGesturing
        }),
        { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>) }
      )
  )
  /* eslint-enable react-hooks/refs */
  useEffect(() => {
    const onBlur = (): void => session.end(false)
    window.addEventListener('blur', onBlur)
    const unregister = registerPendingDisplayWrites(() => session.flush())
    return () => {
      window.removeEventListener('blur', onBlur)
      unregister()
      session.flush()
    }
  }, [setId, session])
  const beginChannelGesture = (imageIds: readonly string[]): void => session.begin(imageIds)
  const endChannelGesture = (cancel: boolean = false): void => session.end(cancel)
  function setChannelAdjustment(imageIds: readonly string[], patch: AdjustmentPatch, immediate: boolean = false): void {
    // Invert (and Reset, which carries `inverted`) and Auto are their own steps
    session.edit(imageIds, patch, immediate || 'inverted' in patch)
  }

  // §6B.7 (Prompt 133): per-member transfer AT NATIVE DEPTH (the member's own four numbers; a member with no stored window shows its full data range), then the picture is
  // resampled into the REFERENCE-sized grid - this IS §8.7's own resampling step - and the existing tint / blend maths runs on those 8-bit results, unchanged.
  // DP-12 (Prompt 150): a layer is cached by (its picture, its four numbers, the grid size), so a drag recomputes ONLY the layer being edited; a member whose picture already has the
  // grid's size is rendered straight into its kept RGBA array (no canvas round trip); while a gesture is open the whole composite is built at a reduced grid (downsampled once per
  // gesture) and drawn straight from `liveSource` (no PNG encode / decode per frame); the full-size frame, and the data URL the figure paths read, are made when it ends.
  const layerCache = useRef(new Map<string, { key: string; pixels: Uint8ClampedArray }>())
  const bitmapSerials = useRef(new WeakMap<object, number>())
  const serialCounter = useRef(0)
  const reducedBitmaps = useRef(new Map<string, { source: NativeDisplayBuffer; factor: number; data: NativeDisplayBuffer['data']; width: number; height: number }>())
  const [liveSource, setLiveSource] = useState<{ canvas: HTMLCanvasElement; version: number } | null>(null)
  const serialOf = (bitmap: NativeDisplayBuffer): number => {
    let n = bitmapSerials.current.get(bitmap)
    if (n === undefined) {
      n = ++serialCounter.current
      bitmapSerials.current.set(bitmap, n)
    }
    return n
  }
  function layerFor(member: ImageRow, refWidth: number, refHeight: number, reduced: boolean): ChannelLayer | null {
    const native = bitmaps[member.id]
    if (!native) return null
    const stats = memberStats[member.id]
    const min = member.display_min ?? stats?.dataMin
    const max = member.display_max ?? stats?.dataMax
    if (min === undefined || max === undefined) return null
    const params = { min, max: max > min ? max : min + 1, gamma: clampGamma(member.display_gamma ?? 1), inverted: member.inverted === 1 }
    const key = `${serialOf(native)}|${params.min}|${params.max}|${params.gamma}|${params.inverted}|${refWidth}x${refHeight}|${reduced}`
    const hit = layerCache.current.get(member.id)
    const heatmap = isHeatmapTint(member.channel_color)
    const layerMeta = { colorHex: heatmap ? '#ffffff' : member.channel_color ?? '#ffffff', tintOff: member.channel_tint_off === 1, inverted: tintInvertedOf(member, member.inverted === 1), heatmap } // UI-27: Bands: Dark XOR Invert
    if (hit && hit.key === key) return { pixels: hit.pixels, ...layerMeta }
    // the samples to read: the native ones, or (during a gesture) the ones reduced once for this gesture
    let samples = native.data
    let width = native.width
    let height = native.height
    if (reduced) {
      const size = previewSize(width, height, refWidth, refHeight)
      if (size.factor > 1) {
        let r = reducedBitmaps.current.get(member.id)
        if (!r || r.source !== native || r.factor !== size.factor) {
          r = { source: native, factor: size.factor, data: downsampleNative(native.data, native.channels, width, height, size), width: size.width, height: size.height }
          reducedBitmaps.current.set(member.id, r)
        }
        samples = r.data
        width = r.width
        height = r.height
      }
    }
    const lut = buildDisplayLUT(native.format, params)
    const fine = reduced && lut.kind === 'thresholds' ? buildFineLut(lut, params.min, params.max) : null
    const paint = (dst: Uint8ClampedArray): void => {
      if (fine) renderDisplayFine(samples, native.channels, fine, dst)
      else renderDisplay(samples, native.channels, lut, dst, lut.kind === 'exact' ? packTable(lut.table) : null)
    }
    if (width === refWidth && height === refHeight) {
      const pixels = hit && hit.pixels.length === refWidth * refHeight * 4 ? hit.pixels : new Uint8ClampedArray(refWidth * refHeight * 4)
      paint(pixels)
      layerCache.current.set(member.id, { key, pixels })
      return { pixels, ...layerMeta }
    }
    const rgba = new Uint8ClampedArray(width * height * 4)
    paint(rgba)
    const source = document.createElement('canvas')
    source.width = width
    source.height = height
    source.getContext('2d')?.putImageData(new ImageData(rgba, width, height), 0, 0)
    const off = document.createElement('canvas')
    off.width = refWidth
    off.height = refHeight
    const octx = off.getContext('2d')
    if (!octx) return null
    octx.drawImage(source, 0, 0, refWidth, refHeight)
    const pixels = octx.getImageData(0, 0, refWidth, refHeight).data
    layerCache.current.set(member.id, { key, pixels })
    return { pixels, ...layerMeta }
  }

  // §8.7's composite reference grid comes from the set lead, regardless of its enabled state.
  const leadBitmap = leadMember ? bitmaps[leadMember.id] : null

  // Live composite, one frame per animation frame (latest numbers win): drawn into ONE kept canvas (resized only when the grid size changes); the data URL (the figure / export paths
  // and the lag-free presented picture read it) is made only when no gesture is open.
  const rafRef = useRef<number | null>(null)
  const exploreQuantVersion = useExploreQuantVersion() // UI-27: an explored Bands value (review package) re-tints the composite
  // Prompt 301 (CH-8 + DC-1): each visible channel's full-resolution detector mask on its own working picture's grid (only while the overlay is on)
  const visibleMembers = useMemo(() => members.filter((m) => m.channel_slot !== null && enabledIds.has(m.id)), [members, enabledIds])
  const grids = useMemo(() => Object.fromEntries(Object.entries(bitmaps).map(([id, b]) => [id, { width: b.width, height: b.height }])), [bitmaps])
  const setMasks = useSetDetectorMasks(visibleMembers, grids, showClipping)
  const [clipLegend, setClipLegend] = useState<{ saturated: number; high: number; low: number } | null>(null)
  useEffect(() => {
    if (!leadMember || !leadBitmap) {
      setCompositeDataUrl(null)
      setLiveSource(null)
      return
    }
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null
      let canvas = canvasRef.current
      if (!canvas) {
        canvas = document.createElement('canvas')
        canvasRef.current = canvas
      }
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      const dpr = window.devicePixelRatio || 1
      const full = !gesturing
      const size = full
        ? { width: leadBitmap.width, height: leadBitmap.height }
        : previewSize(leadBitmap.width, leadBitmap.height, Math.ceil(window.innerWidth * 0.75 * dpr), Math.ceil(window.innerHeight * 0.9 * dpr))
      const width = size.width
      const height = size.height
      const enabledMembers = members.filter((m) => m.channel_slot !== null && enabledIds.has(m.id))
      const layers = enabledMembers.map((m) => layerFor(m, width, height, !full)).filter((l): l is ChannelLayer => l !== null)
      const composite = compositeChannelLayers(layers, width * height)
      if (canvas.width !== width) canvas.width = width
      if (canvas.height !== height) canvas.height = height
      ctx.putImageData(new ImageData(composite as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0)
      const encodeKey = [members, enabledIds, bitmaps, memberStats, leadMember, leadBitmap]
      const encoded = encodedRef.current !== null && encodeKey.every((v, i) => v === encodedRef.current![i])
      if (full && !encoded) {
        setCompositeDataUrl(canvas.toDataURL('image/png')) // the CLEAN composite: the figure / export / hover paths read it, never the overlay
        encodedRef.current = encodeKey
      }
      if (!full) encodedRef.current = null
      let shown: HTMLCanvasElement = canvas
      if (showClipping) {
        const channels: ClipChannel[] = []
        for (const m of enabledMembers) {
          const native = bitmaps[m.id]
          const stats = memberStats[m.id]
          const min = m.display_min ?? stats?.dataMin
          const max = m.display_max ?? stats?.dataMax
          if (!native || min === undefined || max === undefined) continue
          const counted = setMasks.done[m.id] === true // Prompt 301: once counted at full resolution, the mask paints the magenta (null mask = none clipped)
          const mask = setMasks.masks[m.id]
          channels.push({
            src: native.data,
            channels: native.channels,
            width: native.width,
            height: native.height,
            min,
            max: max > min ? max : min + 1,
            saturationValue: counted ? null : saturationPaintValue(scanSaturationOfRow(m)), // K-7 (Prompt 285): stated, or the file's maximum value
            saturatedMask: counted && mask ? { data: mask, width: native.width, height: native.height } : null
          })
        }
        // colours that stay readable on the tints on show (every visible channel's tint table; the usual colours when none is tinted) - user feedback 2026-12-05
        const tinted = enabledMembers.filter((m) => m.channel_tint_off !== 1 && m.channel_color)
        const palettes = tinted.length === 0 ? [] : enabledMembers.map((m) => (m.channel_tint_off !== 1 && m.channel_color ? loneTintTable({ colorHex: m.channel_color, inverted: tintInvertedOf(m, m.inverted === 1) }) : GREY_RAMP))
        const overlay = composite.slice()
        const classes = compositeClipClasses(channels, width, height)
        paintClipClasses(classes, width, overlay, tinted.length === 0 ? OVERLAY_COLOURS : clipColoursFor(palettes))
        const painted = countClipClasses(classes)
        const allCounted = enabledMembers.every((m) => setMasks.done[m.id] === true)
        const saturated = allCounted ? enabledMembers.reduce((sum, m) => sum + (setMasks.counts[m.id] ?? 0), 0) : painted.saturated
        const next = { saturated, high: painted.high, low: painted.low }
        setClipLegend((prev) => (prev && prev.saturated === next.saturated && prev.high === next.high && prev.low === next.low ? prev : next))
        let clip = clipCanvasRef.current
        if (!clip) {
          clip = document.createElement('canvas')
          clipCanvasRef.current = clip
        }
        if (clip.width !== width) clip.width = width
        if (clip.height !== height) clip.height = height
        clip.getContext('2d')?.putImageData(new ImageData(overlay as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0)
        shown = clip
      }
      setLiveSource((previous) => ({ canvas: shown, version: (previous?.version ?? 0) + 1 }))
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [members, enabledIds, bitmaps, memberStats, leadMember, leadBitmap, exploreQuantVersion, gesturing, showClipping, setMasks])
  useEffect(
    () => () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    },
    []
  )

  return {
    setId: setId ?? '',
    setName,
    loading,
    members,
    setMembers,
    enabledIds,
    toggleEnabled,
    selectedChannelIds,
    selectChannel,
    focusChannel,
    clearChannelSelection,
    selectAllChannels,
    primarySelectedMember,
    leadMember,
    compositeDataUrl,
    liveSource,
    gesturing,
    reorderChannels,
    updateTitle,
    updateColor,
    setOriginal,
    setChannelAdjustment,
    beginChannelGesture,
    endChannelGesture,
    memberNatives: bitmaps,
    clipLegend: showClipping ? clipLegend : null
  }
}
