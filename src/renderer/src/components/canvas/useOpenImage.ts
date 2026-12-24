import { useCallback, useEffect, useRef, useState } from 'react'
import { useOpenImageId } from '../../state/openImage'
import { runMutation } from '../../state/mutationRunner'
import { notifyDataChanged, subscribeDataChanged } from '../../state/dataInvalidation'
import { clampGamma, resetWindow, type DisplayParams } from '../../../../shared/displayModel'
import { DisplayEditSession } from '../../../../shared/displayEditSession'
import { loneImageHooks } from '../../../../shared/displaySessionHooks'
import { registerPendingDisplayWrites } from '../../state/pendingDisplayWrites'
import { isViewOnlyNow } from '../../state/viewOnly'
import { noteTutorialImageOpened } from '../../state/tutorial'
import { exploreImage, subscribeExplore, withExplore } from '../../state/exploreDisplay'
import { STORED_FILES_CHANGED } from '../../state/storedFiles'
import type { ImageRow, ImageStatsDto, NativeDisplayBuffer } from '../../../../shared/imageTypes'

// the numbers an image is shown through: the stored ones, or (a row whose statistics were not there yet) the full data range
function paramsOf(row: ImageRow, stats: ImageStatsDto | null): DisplayParams | null {
  const min = row.display_min ?? stats?.dataMin
  const max = row.display_max ?? stats?.dataMax
  if (min === undefined || max === undefined) return null
  return {
    min,
    max: max > min ? max : min + 1,
    gamma: clampGamma(row.display_gamma ?? 1),
    inverted: row.inverted === 1
  }
}

// Owns everything about "the image currently open in the canvas" (Prompt 133): its DB row, its NATIVE-depth working picture (the canvas applies the one display
// transfer itself, on every drag frame, from this buffer - nothing is re-read while a handle moves, AN-72), its statistics, and the live (in-memory, immediate) vs.
// persisted (debounced) display numbers. One instance, shared by ImageCanvas (rendering) and AdjustmentsPanel (controls) via a common parent.
export function useOpenImage(): {
  imageId: string | null
  image: ImageRow | null // what the canvas shows: the stored row, with Explore display's in-memory values in a review package (RP-11)
  authorImage: ImageRow | null // the stored row, unchanged (Prompt 167)
  native: NativeDisplayBuffer | null
  stats: ImageStatsDto | null
  loading: boolean
  // Prompt 256 (RS-2): the open image's stored original is missing; the canvas place shows `Stored file missing` and `Restore image` instead of a picture
  storedMissing: boolean
  display: DisplayParams | null
  // DP-12: a display gesture is open (the canvas draws a reduced picture until it ends)
  gesturing: boolean
  setDisplay: (partial: Partial<DisplayParams>) => void
  // DP-10: a held drag is one gesture - `beginGesture` on press, `endGesture()` on release / capture lost, `endGesture(true)` on Escape (restores, writes nothing)
  beginGesture: () => void
  endGesture: (cancel?: boolean) => void
  toggleInvert: () => void
  // §8.6B.5: any Auto menu item - Min / Max from the item, gamma 1, written at once
  applyRange: (range: { min: number; max: number }) => void
  resetDisplay: () => void
} {
  const imageId = useOpenImageId()
  const [image, setImageState] = useState<ImageRow | null>(null)
  const [authorImage, setAuthorImage] = useState<ImageRow | null>(null)
  const authorRef = useRef<ImageRow | null>(null)
  // Prompt 167 (RP-11): the stored row is kept as the author's; the canvas sees it with any explored values on top
  const setImage = useCallback((row: ImageRow | null) => {
    if (row && row.id !== authorRef.current?.id) noteTutorialImageOpened() // Prompt 206 (TU-22): a new image on the canvas (the files tour's open steps)
    authorRef.current = row
    setAuthorImage(row)
    setImageState(row ? withExplore(row) : null)
  }, [])
  const [native, setNative] = useState<NativeDisplayBuffer | null>(null)
  const [stats, setStats] = useState<ImageStatsDto | null>(null)
  const [loading, setLoading] = useState(false)
  const [storedMissing, setStoredMissing] = useState(false)
  const missingRef = useRef(false)
  useEffect(() => {
    missingRef.current = storedMissing
  }, [storedMissing])
  const [restoredTick, setRestoredTick] = useState(0)
  useEffect(() => subscribeDataChanged(STORED_FILES_CHANGED, () => missingRef.current && setRestoredTick((tick) => tick + 1)), [])
  const [gesturing, setGesturing] = useState(false)
  const [display, setDisplayState] = useState<DisplayParams | null>(null)
  const displayRef = useRef<DisplayParams | null>(null)
  const statsRef = useRef<ImageStatsDto | null>(null)
  const imageIdRef = useRef<string | null>(null)
  // §8.7.1 / §8.3.4.2 - the orientation and the content the held native picture was read for.
  const bufferKeyRef = useRef<string>('')

  const setLive = useCallback((next: DisplayParams | null) => {
    displayRef.current = next
    setDisplayState(next)
  }, [])

  // DP-10 (Prompt 150): every edit goes through the ONE display edit session (shared/displayEditSession): a drag is a gesture (numbers in memory, ONE write on release, Escape
  // restores), key / stepper / typed edits are coalesced by a quiet period, Auto / Invert / Reset are immediate single steps; pending numbers are flushed before Undo / Redo, on
  // blur, on unmount and when the open image changes.
  // the session only READS the refs when an edit happens (never during render), so the lazily created closure is safe
  /* eslint-disable react-hooks/refs */
  const [session] = useState(
    () =>
      new DisplayEditSession(
        loneImageHooks({
          getLive: () => displayRef.current,
          setLive,
          write: (id, update) => {
            // Prompt 167 (RP-11): in a review package the numbers stay in memory (Explore display), never written
            const author = authorRef.current
            if (isViewOnlyNow()) {
              if (author && author.id === id) exploreImage(author, { display_min: update.min, display_max: update.max, display_gamma: update.gamma, ...(update.inverted === undefined ? {} : { inverted: update.inverted ? 1 : 0 }) })
              return
            }
            void runMutation(() => window.api.images.updateDisplay(id, update)).then(() => notifyDataChanged('images'))
          },
          setGesturing
        }),
        { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>) }
      )
  )
  /* eslint-enable react-hooks/refs */

  // Load the row, the native picture and the statistics whenever the open image changes.
  useEffect(() => {
    session.drop() // (the previous image's pending numbers were flushed by the cleanup of the effect below)
    if (!imageId) {
      setImage(null)
      setNative(null)
      setStats(null)
      statsRef.current = null
      setLive(null)
      setStoredMissing(false)
      return
    }
    let cancelled = false
    setLoading(true)
    // Prompt 256 (RS-2): a missing stored original is asked first (one directory listing); before, the picture load failed silently and the canvas kept the
    // previous image (or the start map) with nothing said
    const missingFirst = window.api.restore.storedFileMissing(imageId).catch(() => false)
    const showMissing = async (): Promise<void> => {
      const row = await window.api.images.get(imageId).catch(() => null)
      if (cancelled) return
      setImage(row ?? null)
      setNative(null)
      setStats(null)
      statsRef.current = null
      bufferKeyRef.current = ''
      setLive(null)
      setStoredMissing(row !== null && row !== undefined)
      setLoading(false)
    }
    void missingFirst.then(async (missing) => {
      if (cancelled) return
      if (missing) return showMissing()
      const [row, buffer, s] = await Promise.all([window.api.images.get(imageId), window.api.images.getNativeDisplay(imageId, 'display'), window.api.images.getStats(imageId).catch(() => null)])
      if (cancelled) return
      setStoredMissing(false)
      setImage(row ?? null)
      setNative(buffer)
      setStats(s)
      statsRef.current = s
      bufferKeyRef.current = row ? `${row.orientation}|${row.content_hash}` : ''
      setLive(row ? paramsOf(withExplore(row), s) : null)
      setLoading(false)
    }).catch(async () => {
      // the picture could not be read: say so when it is because the stored file is missing
      if (!cancelled && (await window.api.restore.storedFileMissing(imageId).catch(() => false))) await showMissing()
    })
    return () => {
      cancelled = true
    }
    // restoredTick: a Restore (RS-1 / RS-3) reloads the open image
  }, [imageId, setLive, setImage, session, restoredTick])

  // Any row-level change made elsewhere (undo / redo, Paste all edits, Auto from another panel, the Band colour checkbox ...): refetch the row. A new picture
  // (orientation or content) refetches the native buffer too. The live numbers follow the row unless a drag is in progress (a pending debounced write).
  useEffect(() => {
    if (!imageId) return
    return subscribeDataChanged('images', () => {
      void window.api.images.get(imageId).then(async (row) => {
        if (row && `${row.orientation}|${row.content_hash}` !== bufferKeyRef.current) {
          const [buffer, s] = await Promise.all([window.api.images.getNativeDisplay(imageId, 'display'), window.api.images.getStats(imageId).catch(() => null)])
          bufferKeyRef.current = `${row.orientation}|${row.content_hash}`
          setNative(buffer)
          setStats(s)
          statsRef.current = s
        } else if (row && statsRef.current === null) {
          const s = await window.api.images.getStats(imageId).catch(() => null)
          setStats(s)
          statsRef.current = s
        }
        setImage(row ?? null)
        if (row && !session.hasPending) {
          const next = paramsOf(withExplore(row), statsRef.current)
          const current = displayRef.current
          if (next && (!current || current.min !== next.min || current.max !== next.max || current.gamma !== next.gamma || current.inverted !== next.inverted)) setLive(next)
        }
      })
    })
  }, [imageId, setLive, setImage, session])

  // Explore display changed (an edit here or in the Channels strip / tint row, or `Back to author's display`): show the author's row with the explored values
  useEffect(
    () =>
      subscribeExplore(() => {
        const author = authorRef.current
        if (!author) return
        setImageState(withExplore(author))
        if (!session.hasPending) {
          const next = paramsOf(withExplore(author), statsRef.current)
          const current = displayRef.current
          if (next && (!current || current.min !== next.min || current.max !== next.max || current.gamma !== next.gamma || current.inverted !== next.inverted)) setLive(next)
        }
      }),
    [session, setLive]
  )

  const beginGesture = useCallback(() => {
    if (imageIdRef.current && displayRef.current) session.begin([imageIdRef.current])
  }, [session])
  const endGesture = useCallback((cancel: boolean = false) => session.end(cancel), [session])
  // Live (in-memory) values update immediately on every input event - the canvas never waits on a write.
  const setDisplay = useCallback(
    (partial: Partial<DisplayParams>) => {
      if (imageIdRef.current && displayRef.current) session.edit([imageIdRef.current], partial)
    },
    [session]
  )
  const toggleInvert = useCallback(() => {
    const current = displayRef.current
    if (imageIdRef.current && current) session.edit([imageIdRef.current], { inverted: !current.inverted }, true)
  }, [session])
  const applyRange = useCallback(
    (range: { min: number; max: number }) => {
      if (imageIdRef.current && displayRef.current && range.max > range.min) session.edit([imageIdRef.current], { min: range.min, max: range.max, gamma: 1 }, true) // Auto always sets gamma to 1
    },
    [session]
  )
  const resetDisplay = useCallback(() => {
    const s = statsRef.current
    const id = imageIdRef.current
    if (!id) return
    session.flush()
    // Prompt 248 (A-1): Auto for a 16-bit / float image without instrument values, else the full data range (the same rule as the main process)
    const author = authorRef.current
    const w = s ? resetWindow(s, author?.pixel_format, author?.nominal_max ?? null, { min: author?.instrument_min, max: author?.instrument_max }) : null
    if (isViewOnlyNow()) {
      if (author && w) exploreImage(author, { display_min: w.min, display_max: w.max, display_gamma: 1, inverted: 0 })
      return
    }
    if (w) setLive({ min: w.min, max: w.max, gamma: 1, inverted: false })
    // one undo step: gamma 1, not inverted
    void runMutation(() => window.api.images.resetDisplay(id)).then(() => notifyDataChanged('images'))
  }, [session, setLive])

  // the gesture ends (commits) when the window loses focus; everything pending is written before Undo / Redo and when the open image changes or the component goes away
  useEffect(() => {
    imageIdRef.current = imageId
    const onBlur = (): void => session.end(false)
    window.addEventListener('blur', onBlur)
    const unregister = registerPendingDisplayWrites(() => session.flush())
    return () => {
      window.removeEventListener('blur', onBlur)
      unregister()
      session.flush()
    }
  }, [imageId, session])

  return {
    imageId,
    image,
    authorImage,
    native,
    stats,
    loading,
    storedMissing,
    display,
    gesturing,
    setDisplay,
    beginGesture,
    endGesture,
    toggleInvert,
    applyRange,
    resetDisplay
  }
}
