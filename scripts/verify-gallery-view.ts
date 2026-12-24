// rev 232 - pure checks for the Gallery's one-view rework: the slot reducer (fill first free, replace the active slot when full, drag replace, swap, empty,
// layout change keeps order, the right-click Compare mapping), the view-history undo / redo (cap, layout changes), the film strip maths and the settings.
import { commit, createHistory, HISTORY_CAP, redo, replacePresent, undo, type History } from '../src/shared/galleryHistory'
import {
  activate,
  compareChecked,
  dropOnSlot,
  emptySlot,
  fillFromStrip,
  INITIAL_VIEW,
  isViewMode,
  openSingle,
  pruneSlots,
  sameContent,
  setMode,
  shownSlots,
  stepSlotTo,
  swapSlots,
  viewTooltip,
  type ViewState
} from '../src/shared/galleryView'
import { clampStripHeight, DEFAULT_STRIP_HEIGHT, STRIP_MAX_HEIGHT, STRIP_MIN_HEIGHT, stripCardMetrics, stripContentWidth, stripPitch, stripScrollToReveal, stripWindow } from '../src/shared/galleryStrip'
import { DEFAULT_GALLERY_SETTINGS, normalizeGallerySettings } from '../src/shared/galleryTypes'

function assert(cond: unknown, message: string): void {
  if (!cond) {
    console.error(`FAIL: ${message}`)
    process.exit(1)
  }
}
const ids = (s: ViewState): string => shownSlots(s).map((x) => x ?? '-').join(',')

// ---------- modes and tooltips ----------
{
  assert(isViewMode('all') && isViewMode(1) && isViewMode(4) && !isViewMode(5) && !isViewMode('2') && !isViewMode(null), 'view mode guard')
  assert(['all', 1, 2, 3, 4].map((m) => viewTooltip(m as never)).join('|') === 'All figures|1 figure|2 figures|3 figures|4 figures', 'view tooltips')
  assert(INITIAL_VIEW.mode === 'all' && ids(INITIAL_VIEW) === '', 'default is All, nothing shown')
}

// ---------- fill from the strip ----------
{
  let s = setMode(INITIAL_VIEW, 3)
  assert(s.mode === 3 && ids(s) === '-,-,-' && s.active === 0, 'layout 3: three empty slots')
  s = fillFromStrip(s, 'a')
  assert(ids(s) === 'a,-,-' && s.active === 0, 'first click fills slot 1')
  s = fillFromStrip(s, 'b')
  s = fillFromStrip(s, 'c')
  assert(ids(s) === 'a,b,c' && s.active === 2, 'clicks fill the first free slot in order, the filled slot becomes active')
  const full = fillFromStrip(s, 'd')
  assert(ids(full) === 'a,b,d' && full.active === 2, 'all full: the ACTIVE slot is replaced')
  const moved = fillFromStrip(activate(s, 0), 'd')
  assert(ids(moved) === 'd,b,c' && moved.active === 0, 'all full: replaces whichever slot is active')
  const again = fillFromStrip(s, 'a')
  assert(ids(again) === 'a,b,c' && again.active === 0, 'a figure already shown just becomes active (never in two slots)')
  s = emptySlot(s, 1)
  assert(ids(s) === 'a,-,c', 'x empties a slot')
  s = fillFromStrip(s, 'e')
  assert(ids(s) === 'a,e,c' && s.active === 1, 'a freed slot is the first free one again')
  assert(fillFromStrip(INITIAL_VIEW, 'a') === INITIAL_VIEW, 'in All a strip click does nothing')
  const four = fillFromStrip(fillFromStrip(fillFromStrip(fillFromStrip(setMode(INITIAL_VIEW, 4), '1'), '2'), '3'), '4')
  assert(ids(four) === '1,2,3,4' && ids(fillFromStrip(four, '5')) === '1,2,3,5', '2x2 holds four; a fifth replaces the active slot')
}

// ---------- drag replace, swap, step ----------
{
  let s = setMode(INITIAL_VIEW, 2)
  s = dropOnSlot(s, 'a', 1)
  assert(ids(s) === '-,a' && s.active === 1, 'drop onto an empty slot occupies it and activates it')
  s = dropOnSlot(s, 'b', 1)
  assert(ids(s) === '-,b', 'drop onto a filled slot replaces it')
  s = dropOnSlot(s, 'c', 0)
  s = dropOnSlot(s, 'b', 0)
  assert(ids(s) === 'b,c' && s.active === 0, 'dropping a figure that is shown elsewhere swaps instead of duplicating')
  s = swapSlots(s, 0, 1)
  assert(ids(s) === 'c,b' && s.active === 1, 'dragging a slot onto another swaps them (the active mark follows)')
  assert(swapSlots(s, 0, 0) === s && swapSlots(s, 0, 5) === s, 'swap with itself / out of range does nothing')
  assert(dropOnSlot(s, 'x', 3) === s, 'a slot that is not shown cannot be dropped on')
  s = stepSlotTo(s, 0, 'z')
  assert(ids(s) === 'z,b', 'a slot stepping replaces its figure')
  assert(emptySlot(s, 5) === s && emptySlot(emptySlot(s, 0), 0).slots[0] === null, 'empty out of range / twice is harmless')
}

// ---------- layout changes keep order ----------
{
  let s = setMode(INITIAL_VIEW, 4)
  s = fillFromStrip(fillFromStrip(fillFromStrip(fillFromStrip(s, 'a'), 'b'), 'c'), 'd')
  s = emptySlot(s, 1)
  const three = setMode(s, 3)
  assert(ids(three) === 'a,c,d', 'shrinking keeps the filled slots in order, packed to the front')
  const two = setMode(three, 2)
  assert(ids(two) === 'a,c', 'shrinking again drops what no longer fits from view')
  const grown = setMode(two, 4)
  assert(ids(grown) === 'a,c,-,-', 'growing adds empty slots (the dropped figures are not resurrected; undo does that)')
  assert(setMode(s, 4) === s, 'same mode: no change')
  const one = setMode(activate(three, 2), 1)
  assert(ids(one) === 'a' && one.active === 0, 'layout 1 keeps the first figure and a valid active slot')
  const all = setMode(three, 'all')
  assert(all.mode === 'all' && all.slots.join() === three.slots.join(), 'All keeps the slots as they were')
  assert(ids(setMode(all, 3)) === 'a,c,d', 'back from All the figures are still there')
  const single = openSingle(INITIAL_VIEW, 'q')
  assert(single.mode === 1 && ids(single) === 'q' && single.active === 0, 'double-click in All: layout 1 with that figure')
  const replaced = openSingle(three, 'q')
  assert(replaced.mode === 1 && ids(replaced) === 'q', 'Open on an existing view shows just that figure')
}

// ---------- right-click Compare ----------
{
  assert(compareChecked(INITIAL_VIEW, ['a', 'b']).mode === 2 && ids(compareChecked(INITIAL_VIEW, ['a', 'b'])) === 'a,b', '2 checked -> layout 2 in selection order')
  assert(compareChecked(INITIAL_VIEW, ['c', 'a', 'b']).mode === 3 && ids(compareChecked(INITIAL_VIEW, ['c', 'a', 'b'])) === 'c,a,b', '3 checked -> layout 3')
  assert(compareChecked(INITIAL_VIEW, ['a', 'b', 'c', 'd']).mode === 4, '4 checked -> 2x2')
  assert(compareChecked(INITIAL_VIEW, ['a']).mode === 2 && ids(compareChecked(INITIAL_VIEW, ['a'])) === 'a,-', '1 checked -> layout 2, the rest empty')
  assert(compareChecked(INITIAL_VIEW, []).mode === 2 && ids(compareChecked(INITIAL_VIEW, [])) === '-,-', '0 checked -> layout 2, empty')
  assert(ids(compareChecked(INITIAL_VIEW, ['a', 'b', 'c', 'd', 'e', 'f'])) === 'a,b,c,d', 'more than four: the first four only (a fifth can never be placed)')
  assert(ids(compareChecked(INITIAL_VIEW, ['a', 'a', 'b'])) === 'a,b', 'never the same figure twice')
}

// ---------- prune ----------
{
  const s = fillFromStrip(fillFromStrip(setMode(INITIAL_VIEW, 2), 'a'), 'b')
  const p = pruneSlots(s, (id) => id !== 'a')
  assert(ids(p) === '-,b' && pruneSlots(s, () => true) === s, 'a deleted figure leaves its slot empty; nothing to prune returns the same state')
}

// ---------- view history: undo / redo ----------
{
  const act = (h: History<ViewState>, fn: (s: ViewState) => ViewState): History<ViewState> => commit(h, fn(h.present), sameContent)
  let h = createHistory(INITIAL_VIEW)
  h = act(h, (s) => setMode(s, 2))
  h = act(h, (s) => fillFromStrip(s, 'a'))
  h = act(h, (s) => fillFromStrip(s, 'b'))
  h = act(h, (s) => swapSlots(s, 0, 1))
  h = act(h, (s) => emptySlot(s, 0))
  h = act(h, (s) => setMode(s, 3))
  assert(h.past.length === 6 && h.present.mode === 3, 'each layout switch / fill / swap / empty is one history entry')
  h = undo(h)
  assert(h.present.mode === 2 && ids(h.present) === '-,a', 'undo restores the layout switch')
  h = undo(h)
  assert(ids(h.present) === 'b,a', 'undo restores the empty')
  h = undo(h)
  assert(ids(h.present) === 'a,b', 'undo restores the swap')
  h = redo(h)
  assert(ids(h.present) === 'b,a', 'redo replays the swap')
  h = undo(undo(undo(undo(h))))
  assert(h.present.mode === 'all' && h.past.length === 0, 'undo all the way back to All')
  assert(undo(h) === h, 'undo with nothing to undo is a no-op')
  h = redo(redo(redo(redo(redo(redo(h))))))
  assert(h.present.mode === 3 && ids(h.present) === 'a,-,-' && h.future.length === 0, 'redo all the way forward')
  assert(redo(h) === h, 'redo with nothing to redo is a no-op')
  // a new change clears redo
  h = undo(undo(h))
  h = act(h, (s) => fillFromStrip(s, 'z'))
  assert(h.future.length === 0, 'a new change clears the redo stack')
  // activating a slot is not an undoable change
  const before = h.past.length
  h = commit(h, activate(h.present, 1), sameContent)
  assert(h.past.length === before && h.present.active === 1, 'changing only the active slot adds no history entry')
  assert(commit(h, h.present, sameContent) === h, 'an identical state is ignored')
  // replacePresent never touches history
  const r = replacePresent(h, { ...h.present, mode: 'all' })
  assert(r.past.length === h.past.length && r.future.length === h.future.length, 'replacePresent leaves the stacks alone')
}

// ---------- view history: the cap ----------
{
  let h = createHistory(setMode(INITIAL_VIEW, 4))
  for (let i = 0; i < HISTORY_CAP + 40; i += 1) h = commit(h, dropOnSlot(h.present, `f${i}`, 0), sameContent)
  assert(h.past.length === HISTORY_CAP, `the past is capped at ${HISTORY_CAP}`)
  let n = 0
  while (h.past.length > 0) {
    h = undo(h)
    n += 1
  }
  assert(n === HISTORY_CAP && ids(h.present).startsWith('f39'), 'the oldest entries were dropped (the 40 oldest are unreachable)')
}

// ---------- film strip ----------
{
  assert(clampStripHeight(undefined) === DEFAULT_STRIP_HEIGHT && clampStripHeight(10) === STRIP_MIN_HEIGHT && clampStripHeight(9999) === STRIP_MAX_HEIGHT && clampStripHeight(NaN) === DEFAULT_STRIP_HEIGHT && clampStripHeight('x') === DEFAULT_STRIP_HEIGHT, 'strip height clamp')
  const small = stripCardMetrics(STRIP_MIN_HEIGHT)
  const dflt = stripCardMetrics(DEFAULT_STRIP_HEIGHT)
  const big = stripCardMetrics(STRIP_MAX_HEIGHT)
  assert(dflt.width > 140 && small.width < dflt.width && dflt.width < big.width, 'a taller strip gives larger cards; the default is bigger than the old 92 px thumbnails')
  assert(dflt.height + 8 + 16 + 14 <= DEFAULT_STRIP_HEIGHT + 1, 'the cards fit inside the strip height')
  assert(big.width <= 380, 'the largest strip card stays within the grid\'s own largest card width')
  const w = dflt.width
  const total = stripContentWidth(1000, w)
  assert(total === 1000 * stripPitch(w) - 10 + 16, 'content width of the scroll track')
  const win = stripWindow(0, 800, w, 1000)
  assert(win.start === 0 && win.end > 3 && win.end < 20, 'only the first screenful (plus overscan) is mounted for a 1000-figure list')
  const mid = stripWindow(stripPitch(w) * 500, 800, w, 1000)
  assert(mid.start > 480 && mid.end < 520 && mid.end - mid.start < 20, 'mid-list: still a small window')
  assert(stripWindow(0, 800, w, 0).end === 0 && stripWindow(0, 800, w, 2).end === 2, 'short and empty lists')
  assert(stripScrollToReveal(0, 0, 800, w) === 0, 'a visible card does not scroll')
  const right = stripScrollToReveal(50, 0, 800, w)
  assert(right > 0 && STRIP_PAD_CHECK(right, 50, 800, w), 'an off-screen card to the right scrolls it into view')
  assert(stripScrollToReveal(0, 5000, 800, w) < 5000, 'an off-screen card to the left scrolls back')
}
function STRIP_PAD_CHECK(scrollLeft: number, index: number, viewport: number, cardWidth: number): boolean {
  const left = 8 + index * stripPitch(cardWidth)
  return left >= scrollLeft && left + cardWidth <= scrollLeft + viewport
}

// ---------- settings: view, strip height, no Card info ----------
{
  const d = normalizeGallerySettings(undefined)
  assert(d.view === 'all' && d.stripHeight === DEFAULT_STRIP_HEIGHT && DEFAULT_GALLERY_SETTINGS.view === 'all', 'defaults: All, default strip height')
  const kept = normalizeGallerySettings({ view: 4, stripHeight: 260 })
  assert(kept.view === 4 && kept.stripHeight === 260, 'view and strip height are remembered')
  const junk = normalizeGallerySettings({ view: 'huge', stripHeight: 'tall' })
  assert(junk.view === 'all' && junk.stripHeight === DEFAULT_STRIP_HEIGHT, 'junk falls back')
  const stale = normalizeGallerySettings({ cardInfo: 'titleDateTags', sort: 'title' }) as unknown as Record<string, unknown>
  assert(!('cardInfo' in stale) && stale.sort === 'title', 'a stale stored Card info value is ignored (not carried forward)')
  assert(normalizeGallerySettings({ collapsedFacets: ['filters', 'info', 7] }).collapsedFacets.join() === 'filters,info', 'the Filters / Info section collapse state is remembered')
}

console.log('verify-gallery-view: all checks passed')
