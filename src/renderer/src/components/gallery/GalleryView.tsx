// §10A - the Gallery tab: a read-only, export-faithful view of every finished figure. Search bar (with operator chips) + Sort / Group / Card info / size in
// the toolbar, the sidebar (Quick filters, Albums, facets), the virtualised grid, and the full-tab viewer (an overlay over the still-mounted grid, so closing
// it returns to exactly where you were). The tab stays mounted like the others. Nothing here edits a figure; stars, recents and albums are Gallery data
// (schema v23) and are not undo history.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent } from 'react'
import GalleryGrid from './GalleryGrid'
import GallerySidebar from './GallerySidebar'
import GallerySearch from './GallerySearch'
import GalleryAlbums from './GalleryAlbums'
import GallerySlots from './GallerySlots'
import GalleryFilmstrip from './GalleryFilmstrip'
import GalleryInfo from './GalleryInfo'
import ViewSwitcher from './ViewSwitcher'
import GallerySelectionBar, { MOVE_TO_BIN_LABEL } from './GallerySelectionBar'
import { PickedIcon } from '../pickedIcons'
import ReviewPackageDoneDialog from './ReviewPackageDoneDialog'
import { createReviewPackage } from './galleryReviewPackage'
import type { ReviewPackageResult } from '../../../../shared/reviewPackageTypes'
import { copyAsOneImage, copyAsSvg, copyFigures, saveAsPdf, saveToFolder, type FigureRef, type SaveFormat } from './galleryActions'
import { startGalleryInvalidation } from './galleryRenditions'
import { requestNavigateToFigure } from '../../state/navigateToFigure'
import { showContextMenu, type ContextMenuEntry } from '../../state/contextMenu'
import { registerDemoContextMenu } from '../../state/demoMenus'
import { noteTutorialGalleryFigure } from '../../state/tutorial'
import { subscribeDataChanged } from '../../state/dataInvalidation'
import { buildFacets, groupResults, parseSearchWords, quickCounts, runQuery, sortResults } from '../../../../shared/galleryQuery'
import { actionTargets, EMPTY_SELECTION, gallerySelecting, orderedSelection, pruneSelection, selectAll, selectRange, toggleSelection, type Selection } from '../../../../shared/gallerySelection'
import { activate, compareChecked, dropOnSlot, emptySlot, fillFromStrip, INITIAL_VIEW, openSingle, pruneSlots, sameContent, setMode, shownSlots, stepSlotTo, swapSlots, type ViewState } from '../../../../shared/galleryView'
import { commit, createHistory, redo, replacePresent, undo, type History } from '../../../../shared/galleryHistory'
import { albumStateKey, hasAnyCriteria, newAlbumName, parseAlbumQuery, serializeAlbumQuery, unmatchedChipKeys, type AlbumState } from '../../../../shared/galleryOperators'
import {
  DEFAULT_GALLERY_SETTINGS,
  EMPTY_GALLERY_FILTERS,
  GALLERY_SIZE_LABELS,
  GALLERY_SIZE_PX,
  normalizeGallerySettings,
  type GalleryAlbum,
  type GalleryDateField,
  type GalleryFigure,
  type GalleryFilters,
  type GalleryGroupBy,
  type GallerySettings,
  type GallerySortKey
} from '../../../../shared/galleryTypes'
import { stripHeightForCardWidth } from '../../../../shared/galleryStrip'

function stripHeightForSizeStop(stop: number): number {
  return stripHeightForCardWidth(GALLERY_SIZE_PX[stop] ?? GALLERY_SIZE_PX[1])
}
import './GalleryView.css'
import { isViewOnlyNow } from '../../state/viewOnly'
import { requestShare } from '../../state/shareRequest'
import FormatRow, { FormatHint } from '../figures/FormatRow'
import { getFigureSaveFormat } from '../../state/figureSaveFormat'
import { runMutation } from '../../state/mutationRunner'
import { notifyDataChanged } from '../../state/dataInvalidation'
import { showToast } from '../../state/toast'
import { undoIfLatestStep } from '../../state/useUndoRedo'
import { useViewOnly, VIEW_ONLY_TIP } from '../../state/viewOnly'
import { userErrorText } from '../../../../shared/userErrorText'
import { getJob, subscribeJob } from './galleryJobs'

// Prompt 284 (K-10): how much of the top strip moves into `More ▾` when it does not fit: 1 Group and Size, 2 also Sort, 3 also Create review package and Share,
// 4 also the select-mode hint. Measured, not guessed: the strip steps up one level while it overflows.
const MORE_LEVELS = 2 // Prompt 290: 1 = Create review package and Share fold into More, 2 = the whole selection details (the right group)
const LEFT_FOLDS = 2 // Prompt 294: the left group folds on its own, after the search has shortened to 120 px: 1 = Sort and its direction go into More, 2 = also Group
// K-11 (Prompt 284): the lock tip of a figure that cannot be moved to the Recycle Bin
export const LOCKED_TRASH_TIP = 'This figure is locked. Unlock it in Assemble to move it to the Recycle Bin.'

const SORT_LABELS: Record<GallerySortKey, string> = { relevance: 'Relevance', edited: 'Date edited', created: 'Date created', title: 'Title', folder: 'Folder', crops: 'Number of crops', viewed: 'Last viewed' }
const NO_FIGURES: GalleryFigure[] = []
const NO_ALBUMS: GalleryAlbum[] = []

function GalleryView({ active }: { active: boolean }): JSX.Element {
  const [figures, setFigures] = useState<GalleryFigure[] | null>(null)
  const [albums, setAlbums] = useState<GalleryAlbum[]>(NO_ALBUMS)
  const [settings, setSettings] = useState<GallerySettings>(DEFAULT_GALLERY_SETTINGS)
  const [settingsLoaded, setSettingsLoaded] = useState(false)
  const [packageDone, setPackageDone] = useState<ReviewPackageResult | null>(null) // Prompt 166: the review package finish dialog
  const [text, setText] = useState('')
  const [filters, setFilters] = useState<GalleryFilters>(EMPTY_GALLERY_FILTERS)
  const [sortOverride, setSortOverride] = useState<GallerySortKey | null>(null)
  const [focusIndex, setFocusIndex] = useState(-1)
  const [savingAlbum, setSavingAlbum] = useState<string | null>(null) // the name being typed, or null
  const [selection, setSelection] = useState<Selection>(EMPTY_SELECTION)
  const [selectMode, setSelectMode] = useState(false) // UI-36 (Prompt 173): select mode - a tick box on every card
  const selecting = gallerySelecting(selectMode, selection.ids.size)
  const leaveSelectMode = useCallback((): void => {
    setSelectMode(false)
    setSelection(EMPTY_SELECTION)
  }, [])
  const [hist, setHist] = useState<History<ViewState>>(() => createHistory(INITIAL_VIEW)) // rev 232: layout + slots, with the Gallery's own undo
  const [liveStrip, setLiveStrip] = useState<number | null>(null)
  const modeSaved = useRef<unknown>('all')
  const gridRef = useRef<HTMLDivElement | null>(null)
  const searchRef = useRef<HTMLInputElement | null>(null)

  // ---------- settings (remembered in the app settings file) ----------
  useEffect(() => {
    let live = true
    void window.api.fileNav.readSettings().then((s) => {
      if (!live) return
      const loaded = normalizeGallerySettings(s.gallery)
      setSettings(loaded)
      modeSaved.current = loaded.view
      setHist((h) => replacePresent(h, { ...h.present, mode: loaded.view }))
      setSettingsLoaded(true)
    })
    return () => {
      live = false
    }
  }, [])
  const updateSettings = useCallback((patch: Partial<GallerySettings>): void => {
    setSettings((prev) => {
      const next = { ...prev, ...patch }
      void window.api.fileNav.writeSettings({ gallery: next }).catch(() => undefined)
      return next
    })
  }, [])

  const view = hist.present
  const act = useCallback((fn: (s: ViewState) => ViewState): void => setHist((h) => commit(h, fn(h.present), sameContent)), [])
  useEffect(() => {
    if (!settingsLoaded || modeSaved.current === view.mode) return
    modeSaved.current = view.mode
    updateSettings({ view: view.mode })
  }, [view.mode, settingsLoaded, updateSettings])

  // ---------- the figure list + albums ----------
  const reload = useCallback((): void => {
    void window.api.gallery.list().then(setFigures).catch(() => setFigures((prev) => prev ?? []))
  }, [])
  const reloadAlbums = useCallback((): void => {
    void window.api.gallery.listAlbums().then(setAlbums).catch(() => undefined)
  }, [])
  useEffect(() => {
    reload()
    reloadAlbums()
    void window.api.gallery.sweep().catch(() => undefined) // retention: orphaned renditions of vanished / template / trashed figures
    let timer: ReturnType<typeof setTimeout> | null = null
    const schedule = (): void => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(reload, 300)
    }
    const tables = ['filesystem_items', 'figure_panels', 'figure_panel_tags', 'tags', 'figure_cells', 'figure_rows', 'annotations']
    const unsubs = tables.map((t) => subscribeDataChanged(t, schedule))
    const stopRenders = startGalleryInvalidation()
    return () => {
      unsubs.forEach((u) => u())
      stopRenders()
      if (timer) clearTimeout(timer)
    }
  }, [reload, reloadAlbums])

  // Showing the tab always re-reads the list, so protein names / tags edited elsewhere are never stale.
  useEffect(() => {
    if (active) reload()
  }, [active, reload])

  // ---------- query ----------
  const searching = parseSearchWords(text).length > 0
  const effectiveSort: GallerySortKey = searching ? sortOverride ?? 'relevance' : sortOverride && sortOverride !== 'relevance' ? sortOverride : settings.sort
  const all = figures ?? NO_FIGURES
  const results = useMemo(() => sortResults(runQuery(all, text, filters), effectiveSort, settings.ascending), [all, text, filters, effectiveSort, settings.ascending])
  const groups = useMemo(() => groupResults(results, settings.groupBy, settings.dateField, settings.ascending), [results, settings.groupBy, settings.dateField, settings.ascending])
  const facets = useMemo(() => buildFacets(all, text, filters, settings.dateField), [all, text, filters, settings.dateField])
  const quick = useMemo(() => quickCounts(all, text, filters), [all, text, filters])
  const flat = useMemo(() => groups.flatMap((g) => g.items), [groups])
  // The viewer steps through the CURRENT filtered, sorted list (each figure once, even when a tag grouping lists it under several tags).
  const unique = useMemo(() => {
    const seen = new Set<string>()
    return results.filter((r) => (seen.has(r.figure.id) ? false : (seen.add(r.figure.id), true)))
  }, [results])
  const order = useMemo(() => unique.map((r) => r.figure.id), [unique])
  const figureById = useMemo(() => new Map(unique.map((r) => [r.figure.id, r.figure])), [unique])
  const allById = useMemo(() => new Map(all.map((f) => [f.id, f])), [all]) // slots may hold a figure the current filter hides
  useEffect(() => {
    if (figures !== null) setHist((h) => replacePresent(h, pruneSlots(h.present, (id) => allById.has(id))))
  }, [figures, allById])
  // A checked figure that stops matching (a filter, a search) is unchecked, so nothing invisible can be copied; the rest survive sort / filter changes.
  useEffect(() => {
    setSelection((prev) => pruneSelection(prev, order))
  }, [order])
  const refsFor = useCallback((ids: readonly string[]): FigureRef[] => ids.flatMap((id) => { const f = figureById.get(id); return f ? [{ id, title: f.title }] : [] }), [figureById])
  const checkedIds = orderedSelection(selection, order)

  useEffect(() => {
    if (focusIndex >= flat.length) setFocusIndex(flat.length - 1)
  }, [flat.length, focusIndex])
  // The focused figure (Info section): the selected card in All, the active slot in a split view.
  const focusedId = view.mode === 'all' ? flat[focusIndex]?.figure.id ?? null : view.slots[view.active] ?? null
  const focusedFigure = focusedId ? allById.get(focusedId) ?? null : null

  // Showing a figure in the active slot records it as Recent. The list is refreshed when the split view is left, so it never re-sorts underneath
  // the figures being looked at.
  const viewedId = view.mode === 'all' ? null : view.slots[view.active]
  useEffect(() => {
    if (viewedId) void window.api.gallery.recordViewed(viewedId).catch(() => undefined)
  }, [viewedId])
  const wasSplit = useRef(false)
  useEffect(() => {
    if (wasSplit.current && view.mode === 'all') reload()
    wasSplit.current = view.mode !== 'all'
  }, [view.mode, reload])

  // ---------- albums ----------
  const currentState: AlbumState = { text, filters, sort: effectiveSort, ascending: settings.ascending, groupBy: settings.groupBy, dateField: settings.dateField }
  const currentKey = albumStateKey(currentState)
  const activeAlbumId = hasAnyCriteria(text, filters) ? albums.find((a) => albumStateKey(parseAlbumQuery(a.queryJson)) === currentKey)?.id ?? null : null
  const mutedAlbumIds = useMemo(() => new Set(albums.filter((a) => unmatchedChipKeys(parseAlbumQuery(a.queryJson).filters, all).size > 0).map((a) => a.id)), [albums, all])

  // the album's figures = what its saved query returns NOW, in its own sort (each figure once): the review package and `Save as PDF` (Prompt 269) of an album
  const albumRefs = (album: GalleryAlbum): FigureRef[] => {
    const q = parseAlbumQuery(album.queryJson)
    const seen = new Set<string>()
    return sortResults(runQuery(all, q.text, q.filters), q.sort, q.ascending).flatMap((r) => (seen.has(r.figure.id) ? [] : (seen.add(r.figure.id), [{ id: r.figure.id, title: r.figure.title }])))
  }
  const openAlbum = (album: GalleryAlbum): void => {
    const s = parseAlbumQuery(album.queryJson)
    setText(s.text)
    setFilters(s.filters)
    const searchingNow = parseSearchWords(s.text).length > 0
    if (s.sort === 'relevance') setSortOverride(searchingNow ? 'relevance' : null)
    else if (searchingNow) setSortOverride(s.sort)
    else {
      setSortOverride(null)
      updateSettings({ sort: s.sort, ascending: s.ascending, groupBy: s.groupBy, dateField: s.dateField })
      return
    }
    updateSettings({ ascending: s.ascending, groupBy: s.groupBy, dateField: s.dateField })
  }
  const saveAlbum = (name: string): void => {
    setSavingAlbum(null)
    if (isViewOnlyNow()) return // RP-22: no toast
    if (!name.trim()) return
    void window.api.gallery.createAlbum(name.trim(), serializeAlbumQuery(currentState)).then(reloadAlbums)
  }
  const reorderAlbums = (ids: string[]): void => {
    setAlbums((prev) => ids.map((id) => prev.find((a) => a.id === id)).filter((a): a is GalleryAlbum => !!a)) // optimistic
    void window.api.gallery.reorderAlbums(ids).then(reloadAlbums)
  }

  // ---------- stars ----------
  const toggleStar = useCallback(
    (figureId: string): void => {
      if (isViewOnlyNow()) return // Prompt 167: stars are the author's (Prompt 184 RP-22: silently)
      const target = figures?.find((f) => f.id === figureId)
      if (!target) return
      const starred = !target.starred
      setFigures((prev) => (prev ? prev.map((f) => (f.id === figureId ? { ...f, starred } : f)) : prev)) // optimistic; the write is ONE plain statement
      void window.api.gallery.setStarred(figureId, starred).then((ok) => { if (!ok) reload() })
    },
    [figures, reload]
  )

  // ---------- Move to Recycle Bin (K-11 `Move to Trash`, Prompt 284) ----------
  // Exactly the My Figures delete (usePanelList.archive: filesystem.archiveMany): the figures go to the library's Recycle Bin (the spec's Trash), restorable, ONE undo step; no
  // confirm, since nothing is lost; the toast's Undo takes that step back while it is still the latest. Refused in a review package and for a locked figure.
  const viewOnlyNow = useViewOnly()
  const trashRefusal = useCallback(
    (ids: readonly string[]): string | null => {
      if (viewOnlyNow) return VIEW_ONLY_TIP
      const locked = ids.map((id) => allById.get(id)).filter((f): f is GalleryFigure => !!f && f.locked === true)
      if (locked.length === 0) return null
      return ids.length === 1 ? LOCKED_TRASH_TIP : `"${locked[0].title}"${locked.length > 1 ? ` and ${locked.length - 1} more` : ''} ${locked.length > 1 ? 'are' : 'is'} locked. Unlock in Assemble to move to the Recycle Bin.`
    },
    [viewOnlyNow, allById]
  )
  const trashFigures = useCallback(
    async (ids: readonly string[]): Promise<void> => {
      if (ids.length === 0 || isViewOnlyNow() || trashRefusal(ids) !== null) return
      try {
        await runMutation(() => window.api.filesystem.archiveMany([...ids]))
      } catch (err) {
        if (!(err as { toasted?: boolean }).toasted) showToast(userErrorText(err) ?? 'Could not move to the Recycle Bin.', 'error')
        return
      }
      const token = await window.api.history.latestStep()
      notifyDataChanged('filesystem_items')
      setFigures((prev) => (prev ? prev.filter((f) => !ids.includes(f.id)) : prev)) // at once; the reload confirms
      setSelection((prev) => (ids.some((id) => prev.ids.has(id)) ? EMPTY_SELECTION : prev))
      const n = ids.length
      showToast(`Moved ${n === 1 ? '1 figure' : `${n} figures`} to the Recycle Bin`, 'info', {
        actions: [
          {
            label: 'Undo',
            onClick: () =>
              void undoIfLatestStep(token).then((undone) => {
                if (!undone) showToast('Not undone: moving to the Recycle Bin is no longer the latest change. Use Undo in the top bar.', 'error')
              })
          }
        ]
      })
    },
    [trashRefusal]
  )

  // ---------- keys: / focuses the search; Esc clears the search, then the selection, then leaves a split view ----------
  useEffect(() => {
    if (!active) return
    const onKey = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null
      const typing = !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)
      if (event.key === '/' && !typing && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault()
        searchRef.current?.focus()
        searchRef.current?.select()
      } else if (event.key === 'Escape' && (text !== '' || target === searchRef.current)) {
        event.preventDefault()
        setText('')
        setSortOverride(null)
        if (target === searchRef.current) gridRef.current?.focus()
      } else if (event.key === 'Escape' && !typing && selecting) {
        event.preventDefault()
        leaveSelectMode()
      } else if (event.key === 'Escape' && !typing && view.mode !== 'all') {
        event.preventDefault()
        act((s) => setMode(s, 'all'))
        requestAnimationFrame(() => gridRef.current?.focus({ preventScroll: true }))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, text, selecting, leaveSelectMode, view.mode, act])

  // Gallery undo / redo: the view history only. It runs in the capture phase and stops the event, so the app's global figure / database undo
  // (a plain window listener) never fires while this tab is active; a focused text field keeps its own undo (and the global one skips it too).
  useEffect(() => {
    if (!active) return
    const onKey = (event: KeyboardEvent): void => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return
      const k = event.key.toLowerCase()
      const isUndo = k === 'z' && !event.shiftKey
      const isRedo = (k === 'z' && event.shiftKey) || (k === 'y' && !event.shiftKey)
      if (!isUndo && !isRedo) return
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
      event.preventDefault()
      event.stopImmediatePropagation()
      setHist((h) => (isUndo ? undo(h) : redo(h)))
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [active])

  // ---------- actions ----------
  const open = useCallback(
    (flatIndex: number): void => {
      const r = flat[flatIndex]
      if (r) act((s) => openSingle(s, r.figure.id)) // double-click / Enter in All: layout 1 with that figure
    },
    [flat, act]
  )
  // ---------- selecting and copying (§10A.5) ----------
  const selectFigure = useCallback(
    (id: string, mode: 'toggle' | 'range'): void => {
      setSelection((prev) => (mode === 'range' ? selectRange(prev, order, id) : toggleSelection(prev, id)))
      setSelectMode(true) // UI-36: ticking any figure turns select mode on
    },
    [order]
  )
  const starMany = useCallback(
    (ids: readonly string[]): void => {
      if (isViewOnlyNow()) return
      const targets = ids.map((id) => figureById.get(id)).filter((f): f is GalleryFigure => !!f)
      const starred = !targets.every((f) => f.starred) // any unstarred -> star all; all starred -> unstar all
      targets.filter((f) => f.starred !== starred).forEach((f) => toggleStar(f.id))
    },
    [figureById, toggleStar]
  )
  // Prompt 219 (spec Rev 301 TU-50): the entries are built apart from the menu's opening, so the tutorial's demo can show this same menu at a card (UI only)
  const menuEntries = useCallback(
    (figure: GalleryFigure): ContextMenuEntry[] => {
      // The checked set when the clicked figure is in it, otherwise just this figure.
      const targets = actionTargets(selection, order, figure.id)
      const refs = refsFor(targets)
      const several = targets.length > 1
      const refusal = trashRefusal(targets)
      // K-12 (Prompt 284): `Copy` and `Save as` in the remembered format, a divider, the rest. The old `Copy as SVG` and `Save as PNG / SVG / TIFF / PDF` differed only by
      // format, so they are gone. Read at the click, so a format just chosen counts. Prompt 324 (FM-1, FM-2): the format row is LAST (header `File format`, choices
      // right-aligned; a click keeps the menu open) and the two entries that follow it show the format at their right edge.
      return [
        {
          icon: <PickedIcon name="copy" />, // Prompt 287 (I-23): the same copy picture as the bar's Copy
          label: several ? `Copy ${targets.length} figures` : 'Copy',
          inPackage: true,
          hint: <FormatHint />,
          onClick: () => void (getFigureSaveFormat() === 'svg' && !several ? copyAsSvg(refs[0]) : copyFigures(refs)) // PNG, TIFF, PDF (and SVG of several): pictures, as before
        },
        {
          label: 'Save as',
          inPackage: true,
          hint: <FormatHint />,
          onClick: () => { const f = getFigureSaveFormat(); void (f === 'pdf' ? saveAsPdf(refs) : saveToFolder(refs, f)) } // PDF-1: one file, one figure per page
        },
        { divider: true },
        { label: 'Open', inPackage: true, onClick: () => act((s) => openSingle(s, figure.id)) },
        { label: several ? `Compare ${Math.min(4, targets.length)} figures` : 'Compare', inPackage: true, onClick: () => act((s) => compareChecked(s, targets)) },
        { label: 'Go to figure', inPackage: true, onClick: () => { noteTutorialGalleryFigure(); requestNavigateToFigure({ panelId: figure.id, name: figure.title, isTemplate: false }) } },
        { label: 'Copy as one image', inPackage: true, onClick: () => void copyAsOneImage(refs), disabled: !several },
        { divider: true },
        { label: figure.starred ? 'Unstar' : 'Star', onClick: () => (several ? starMany(targets) : toggleStar(figure.id)) },
        // SH-1 (Prompt 273): the card (or the checked set) as an editable copy; hidden in a review package (not marked inPackage)
        { label: 'Share', onClick: () => requestShare({ kind: 'figures', figureIds: refs.map((r) => r.id), name: several ? `${refs[0].title} and ${refs.length - 1} more` : figure.title }) },
        // K-11 (Prompt 284): the My Figures delete; a review package hides it with every other writing entry (RP-20), a locked figure greys it with the lock tip
        { icon: <PickedIcon name="bin" />, label: MOVE_TO_BIN_LABEL, onClick: () => void trashFigures(targets), disabled: refusal !== null, disabledReason: refusal ?? undefined }, // Prompt 287 (I-5)
        { divider: true },
        { key: 'format', custom: <FormatRow key="format" />, inPackage: true }
      ]
    },
    [selection, order, refsFor, starMany, toggleStar, act, trashRefusal, trashFigures]
  )
  const menu = useCallback((event: MouseEvent, figure: GalleryFigure): void => showContextMenu(event.clientX, event.clientY, menuEntries(figure)), [menuEntries])
  // Prompt 219 (TU-45, TU-50): the tutorial's demo shows a card's right-click menu at a point (the card under the point; nothing is selected or run)
  useEffect(
    () =>
      registerDemoContextMenu((x, y) => {
        const card = [...document.querySelectorAll<HTMLElement>('.bs-gallery-card[data-figure-id]')].find((el) => {
          const r = el.getBoundingClientRect()
          return r.width > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
        })
        const figure = card ? allById.get(card.getAttribute('data-figure-id') ?? '') : undefined
        return figure ? menuEntries(figure) : null
      }),
    [allById, menuEntries]
  )
  const createPackageOfChecked = (): void => void createReviewPackage(refsFor(checkedIds), 'Review package', null, setPackageDone)
  const shareChecked = (): void => {
    const refs = refsFor(checkedIds)
    requestShare({ kind: 'figures', figureIds: refs.map((r) => r.id), name: refs.length === 1 ? refs[0].title : `${refs[0]?.title ?? 'Figures'} and ${refs.length - 1} more` })
  }

  // ---------- the top strip's fit (K-10, Prompt 284) ----------
  const toolbarRef = useRef<HTMLDivElement | null>(null)
  const emptyLibrary = figures !== null && figures.length === 0
  const [moreLevel, setMoreLevel] = useState(0)
  const [leftFold, setLeftFold] = useState(0)
  const [moreOpen, setMoreOpen] = useState(false)
  const [searchFocused, setSearchFocused] = useState(false)
  const [stripWidth, setStripWidth] = useState(0)
  const job = useSyncExternalStore(subscribeJob, getJob)
  useEffect(() => {
    const el = toolbarRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setStripWidth(Math.round(el.clientWidth)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [emptyLibrary])
  // what the strip holds; when it changes, the fit starts again from everything inline and steps up while the strip overflows (before paint, so no flash)
  const fitKey = `${stripWidth}|${checkedIds.length > 0}|${selecting}|${!!job}|${searchFocused}|${hasAnyCriteria(text, filters)}|${viewOnlyNow}|${view.mode}`
  const fitFor = useRef('')
  useLayoutEffect(() => {
    const el = toolbarRef.current
    if (!el || el.clientWidth === 0) return
    if (fitFor.current !== fitKey) {
      fitFor.current = fitKey
      if (moreLevel !== 0 || leftFold !== 0) {
        setMoreLevel(0)
        setLeftFold(0)
        return
      }
    }
    // each of the three groups is measured on its own (the middle one is never the one that gives way)
    const leftTight = (el.querySelector<HTMLElement>(':scope > .bs-gallery-tb-left')?.scrollWidth ?? 0) > (el.querySelector<HTMLElement>(':scope > .bs-gallery-tb-left')?.clientWidth ?? 0) + 1
    const rightTight = [el, ...Array.from(el.querySelectorAll<HTMLElement>(':scope > .bs-gallery-tb-right'))].some((g) => g.scrollWidth > g.clientWidth + 1)
    if (leftTight && leftFold < LEFT_FOLDS) setLeftFold(leftFold + 1)
    else if (rightTight && moreLevel < MORE_LEVELS) setMoreLevel(moreLevel + 1)
  }, [fitKey, moreLevel, leftFold])
  useEffect(() => {
    if (moreLevel === 0 && leftFold === 0) setMoreOpen(false)
  }, [moreLevel, leftFold])
  useEffect(() => {
    if (!moreOpen) return
    const onDown = (e: PointerEvent): void => {
      const more = toolbarRef.current?.querySelector('.bs-gallery-more')
      if (more && !more.contains(e.target as Node)) setMoreOpen(false)
    }
    window.addEventListener('pointerdown', onDown, true)
    return () => window.removeEventListener('pointerdown', onDown, true)
  }, [moreOpen])

  const clearAll = (): void => {
    setText('')
    setFilters(EMPTY_GALLERY_FILTERS)
    setSortOverride(null)
  }
  const changeDateField = (field: GalleryDateField): void => {
    updateSettings({ dateField: field })
    if (filters.date) setFilters({ ...filters, date: { ...filters.date, field } })
  }
  const criteria = hasAnyCriteria(text, filters)
  // GA-3 (Prompt 186): the passport check left the Gallery toolbar for Settings > Export; its window is rendered once at the top of the app (VerifyPassportHost), so no result is
  // lost to a Gallery remount (UI-28) and it is never inside the Gallery's `visibility: hidden`.

  if (figures !== null && figures.length === 0) {
    return (
      <div className="bs-gallery bs-gallery--empty" data-tutorial="gallery">
        <div className="bs-gallery-empty">
          <h2>No figures yet</h2>
          <p>Finished figures appear here, rendered the way they are saved. Build one in Assemble and it will show up on its own.</p>
        </div>
      </div>
    )
  }

  const sortOptions: GallerySortKey[] = searching ? ['relevance', 'edited', 'created', 'title', 'folder', 'crops', 'viewed'] : ['edited', 'created', 'title', 'folder', 'crops', 'viewed']

  const sortControl = (
    <label className="bs-gallery-control">
      Sort
      <select value={effectiveSort} onChange={(e) => { const v = e.target.value as GallerySortKey; if (searching) setSortOverride(v); else { setSortOverride(null); if (v !== 'relevance') updateSettings({ sort: v }) } }}>
        {sortOptions.map((k) => <option key={k} value={k}>{SORT_LABELS[k]}</option>)}
      </select>
    </label>
  )
  const directionButton = (
    // Prompt 287 (K-18, I-12 option 1): bars with an arrow, one picture per direction
    <button type="button" className="bs-btn bs-btn--icon bs-gallery-btn bs-gallery-sortdir" onClick={() => updateSettings({ ascending: !settings.ascending })} aria-label={settings.ascending ? 'Ascending' : 'Descending'} title={settings.ascending ? 'Ascending (click for descending)' : 'Descending (click for ascending)'}>
      <PickedIcon name={settings.ascending ? 'sortAscending' : 'sortDescending'} />
    </button>
  )
  const groupControl = (
    <label className="bs-gallery-control">
      Group
      <select value={settings.groupBy} onChange={(e) => updateSettings({ groupBy: e.target.value as GalleryGroupBy })}>
        <option value="none">None</option>
        <option value="month">Month</option>
        <option value="folder">Folder</option>
        <option value="tag">Tag</option>
      </select>
    </label>
  )
  const sizeControl = (
    <label className="bs-gallery-control bs-gallery-control--size">
      Size
      <input type="range" min={0} max={GALLERY_SIZE_LABELS.length - 1} step={1} value={settings.sizeStop} onChange={(e) => { const stop = Number(e.target.value); updateSettings({ sizeStop: stop, stripHeight: stripHeightForSizeStop(stop) }); setLiveStrip(null) }} aria-label="Thumbnail size" aria-valuetext={GALLERY_SIZE_LABELS[settings.sizeStop]} />
      <span className="bs-gallery-size-label">{GALLERY_SIZE_LABELS[settings.sizeStop]}</span>
    </label>
  )
  return (
    <div className="bs-gallery" data-tutorial="gallery" style={{ visibility: settingsLoaded ? 'visible' : 'hidden' }}>
      {/* G-1..G-3 (Prompt 290): the top strip in three groups on a grid (1fr auto 1fr). LEFT: search, Sort, Group. MIDDLE: size, window views, Select / Done; it sits at the
          strip's centre whatever the sides hold, so it never moves when figures are ticked or the search widens. RIGHT: the selection details while figures are ticked.
          What does not fit folds into `More ▾` (MORE_LEVELS), the right group first; nothing is cut off. */}
      <div className={`bs-gallery-toolbar bs-gallery-toolbar--l${moreLevel + leftFold}`} ref={toolbarRef} data-more-level={moreLevel + leftFold}>
        <div className="bs-gallery-tb-left">
          <div className="bs-gallery-searchwrap" onFocus={() => setSearchFocused(true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setSearchFocused(false) }}>
            <GallerySearch text={text} onText={setText} filters={filters} onFilters={setFilters} figures={all} inputRef={searchRef} onNewSearch={() => setSortOverride(null)} />
            {criteria && (
              <button type="button" className="bs-btn bs-btn--quiet bs-btn--sm bs-btn--icon bs-btn--glyph bs-gallery-search-clear" aria-label="Clear search and filters" title="Clear search and filters" onClick={clearAll}>×</button>
            )}
          </div>
          {leftFold < 1 && sortControl}
          {leftFold < 1 && directionButton}
          {leftFold < 2 && groupControl}
        </div>
        <div className="bs-gallery-tb-mid">
          {sizeControl}
          <ViewSwitcher mode={view.mode} onPick={(m) => act((st) => setMode(st, m))} />
          {/* UI-36 (Prompt 173): filled `Select` turns select mode on (a tick box on every card; Copy, Save to folder and Create review package act on the ticked figures).
              Prompt 290 (G-5): the hint text is gone; this button's tooltip says what it does. */}
          <button
            type="button"
            className={selecting ? 'bs-btn bs-gallery-btn bs-gallery-selectbtn' : 'bs-btn bs-btn--primary bs-gallery-btn bs-gallery-btn--primary bs-gallery-selectbtn'}
            aria-pressed={selecting}
            onClick={() => (selecting ? leaveSelectMode() : setSelectMode(true))}
            title={selecting ? 'Leave select mode (clears the ticks)' : 'Tick figures to copy them, save them to a folder or create a review package'}
          >
            {selecting ? 'Done' : 'Select'}
          </button>
        </div>
        <div className="bs-gallery-tb-right">
          {criteria && <span className="bs-gallery-count">{unique.length} of {all.length} figures</span>}
          <GallerySelectionBar
            count={checkedIds.length}
            compact={moreLevel >= 1}
            folded={moreLevel >= 2}
            allStarred={checkedIds.length > 0 && checkedIds.every((id) => figureById.get(id)?.starred)}
            onCopy={() => void copyFigures(refsFor(checkedIds))}
            onCopyOne={() => void copyAsOneImage(refsFor(checkedIds))}
            onCopySvg={() => { const r = refsFor(checkedIds)[0]; if (r) void copyAsSvg(r) }}
            onSave={(format: SaveFormat) => void saveToFolder(refsFor(checkedIds), format)}
            onSavePdf={() => void saveAsPdf(refsFor(checkedIds))}
            onStar={() => starMany(checkedIds)}
            onClear={leaveSelectMode}
            onCreatePackage={createPackageOfChecked}
            onShare={shareChecked}
            onTrash={() => void trashFigures(checkedIds)}
            trashRefusal={checkedIds.length > 0 ? trashRefusal(checkedIds) : null}
          />
          {(leftFold >= 1 || (moreLevel >= 1 && checkedIds.length > 0)) && (
            <span className="bs-gallery-savewrap bs-gallery-more" data-gallery-menu="more">
              <button type="button" className="bs-btn bs-gallery-btn" aria-haspopup="true" aria-expanded={moreOpen} onClick={() => setMoreOpen(!moreOpen)}>More ▾</button>
              {moreOpen && (
                <div className="bs-gallery-savemenu bs-gallery-moremenu" role="group" aria-label="More">
                  {leftFold >= 1 && <span className="bs-gallery-more-row">{sortControl}{directionButton}</span>}
                  {leftFold >= 2 && groupControl}
                  {checkedIds.length > 0 && moreLevel === 1 && !viewOnlyNow && (
                    <>
                      <button className="bs-btn-bare" type="button" onClick={() => { setMoreOpen(false); createPackageOfChecked() }}>Create review package</button>
                      <button className="bs-btn-bare" type="button" onClick={() => { setMoreOpen(false); shareChecked() }}>Share</button>
                    </>
                  )}
                  {checkedIds.length > 0 && moreLevel >= 2 && (
                    <>
                      <strong className="bs-gallery-selbar-count">{checkedIds.length} selected</strong>
                      <button className="bs-btn-bare" type="button" onClick={() => { setMoreOpen(false); void copyFigures(refsFor(checkedIds)) }}>Copy</button>
                      {checkedIds.length > 1 && <button className="bs-btn-bare" type="button" onClick={() => { setMoreOpen(false); void copyAsOneImage(refsFor(checkedIds)) }}>Copy as one image</button>}
                      <button className="bs-btn-bare" type="button" onClick={() => { setMoreOpen(false); void saveToFolder(refsFor(checkedIds), 'png') }}>Save as PNG files</button>
                      <button className="bs-btn-bare" type="button" onClick={() => { setMoreOpen(false); void saveToFolder(refsFor(checkedIds), 'svg') }}>Save as SVG files</button>
                      <button className="bs-btn-bare" type="button" onClick={() => { setMoreOpen(false); void saveToFolder(refsFor(checkedIds), 'tiff') }}>Save as TIFF files</button>
                      <button className="bs-btn-bare" type="button" onClick={() => { setMoreOpen(false); void saveAsPdf(refsFor(checkedIds)) }}>Save as one PDF file</button>
                      {!viewOnlyNow && (
                        <>
                          <button className="bs-btn-bare" type="button" onClick={() => { setMoreOpen(false); createPackageOfChecked() }}>Create review package</button>
                          <button className="bs-btn-bare" type="button" onClick={() => { setMoreOpen(false); shareChecked() }}>Share</button>
                          <button className="bs-btn-bare" type="button" onClick={() => { setMoreOpen(false); starMany(checkedIds) }}>{checkedIds.every((id) => figureById.get(id)?.starred) ? 'Unstar' : 'Star'}</button>
                        </>
                      )}
                      <button className="bs-btn-bare" type="button" disabled={viewOnlyNow || !!trashRefusal(checkedIds)} title={trashRefusal(checkedIds) ?? undefined} onClick={() => { setMoreOpen(false); void trashFigures(checkedIds) }}>{MOVE_TO_BIN_LABEL}</button>
                      <button className="bs-btn-bare" type="button" onClick={() => { setMoreOpen(false); leaveSelectMode() }}>Deselect</button>
                    </>
                  )}
                </div>
              )}
            </span>
          )}
        </div>
      </div>
      <div className="bs-gallery-body">
        {(
          <GallerySidebar
            facets={facets}
            quick={quick}
            info={<GalleryInfo figure={focusedFigure} />}
            albums={
              <GalleryAlbums
                albums={albums}
                activeId={activeAlbumId}
                mutedIds={mutedAlbumIds}
                onOpen={openAlbum}
                onRename={(id, name) => void window.api.gallery.renameAlbum(id, name).then(reloadAlbums)}
                onDelete={(id) => void window.api.gallery.deleteAlbum(id).then(reloadAlbums)}
                onCreatePackage={(album) => void createReviewPackage(albumRefs(album), album.name, album.id, setPackageDone)}
                onSavePdf={(album) => void saveAsPdf(albumRefs(album), album.name)}
                onShare={(album) => requestShare({ kind: 'figures', figureIds: albumRefs(album).map((r) => r.id), name: album.name })}
                onReorder={reorderAlbums}
              />
            }
            filters={filters}
            dateField={settings.dateField}
            collapsedFacets={settings.collapsedFacets}
            onChange={setFilters}
            onDateField={changeDateField}
            collapsed={settings.sidebarCollapsed}
            onCollapsed={(sidebarCollapsed) => updateSettings({ sidebarCollapsed })}
            active={criteria}
            canSaveSearch={criteria}
            onSaveSearch={() => setSavingAlbum(newAlbumName(albums.map((a) => a.name)))}
            saveForm={
              criteria && savingAlbum !== null ? (
                <span className="bs-gallery-save-album">
                  <input
                    autoFocus
                    aria-label="Album name"
                    value={savingAlbum}
                    onChange={(e) => setSavingAlbum(e.target.value)}
                    onFocus={(e) => e.currentTarget.select()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') saveAlbum(savingAlbum)
                      else if (e.key === 'Escape') { e.stopPropagation(); setSavingAlbum(null) }
                    }}
                  />
                  <button type="button" className="bs-btn bs-gallery-btn" onClick={() => saveAlbum(savingAlbum)} disabled={!savingAlbum.trim()}>Save</button>
                  <button type="button" className="bs-btn bs-gallery-btn" onClick={() => setSavingAlbum(null)}>Cancel</button>
                </span>
              ) : null
            }
            onToggleSection={(name) => updateSettings({ collapsedFacets: settings.collapsedFacets.includes(name) ? settings.collapsedFacets.filter((n) => n !== name) : [...settings.collapsedFacets, name] })}
          />
        )}
        <div className="bs-gallery-main">
          <div className="bs-gallery-all" style={{ display: view.mode === 'all' ? 'flex' : 'none' }}>
            {figures !== null && results.length === 0 && (
              <div className="bs-gallery-none">
                No figures match.
                <button type="button" className="bs-btn-bare bs-gallery-clear-all" onClick={clearAll}>Clear all</button>
              </div>
            )}
            <GalleryGrid
              active={active}
              showing={view.mode === 'all'}
              groups={groups}
              showHeaders={settings.groupBy !== 'none'}
              sizeStop={settings.sizeStop}
              searching={searching}
              focusIndex={focusIndex}
              onFocusIndex={setFocusIndex}
              onOpen={open}
              onContext={(e, r) => menu(e, r.figure)}
              onToggleStar={toggleStar}
              selected={selection.ids}
              onSelect={selectFigure}
              onSelectAll={() => setSelection(selectAll(order))}
              selecting={selecting}
              gridRef={gridRef}
            />
            {packageDone && <ReviewPackageDoneDialog result={packageDone} onClose={() => setPackageDone(null)} />}
          </div>
          {view.mode !== 'all' && (
            <>
              <GallerySlots
                active={active}
                mode={view.mode}
                slots={shownSlots(view)}
                activeSlot={view.active}
                order={order}
                figures={allById}
                onActivate={(i) => setHist((h) => replacePresent(h, activate(h.present, i)))}
                onDrop={(id, i) => act((s) => dropOnSlot(s, id, i))}
                onSwap={(a, b) => act((s) => swapSlots(s, a, b))}
                onEmpty={(i) => act((s) => emptySlot(s, i))}
                onStep={(i, id) => act((s) => stepSlotTo(s, i, id))}
                onContext={(e, id) => { const f = allById.get(id); if (f) menu(e, f) }}
                onToggleStar={toggleStar}
              />
              <GalleryFilmstrip
                active={active}
                results={unique}
                height={liveStrip ?? settings.stripHeight}
                onHeight={(h, done) => { setLiveStrip(done ? null : h); if (done) updateSettings({ stripHeight: h }) }}
                currentId={view.slots[view.active] ?? null}
                shownIds={new Set(shownSlots(view).filter((x): x is string => x !== null))}
                searching={searching}
                selected={selection.ids}
                onSelect={selectFigure}
                selecting={selecting}
                onPick={(id) => act((s) => fillFromStrip(s, id))}
                onContext={(e, r) => menu(e, r.figure)}
                onToggleStar={toggleStar}
              />
            </>
          )}
        </div>
      </div>
    </div>
  )
}

export default GalleryView
