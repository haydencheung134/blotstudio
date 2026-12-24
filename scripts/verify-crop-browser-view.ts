// Prompt 99 (§10.0.2 rev 213) — pure checks for the crop browser's view modes, slider mapping, settings fallback, the
// recently-edited marker (rank, strength, precedence) and the arrow-key index math. Plain node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-crop-browser-view.js
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  CARDS_PAGE_SIZE,
  CROP_BROWSER_MODES,
  DETAILS_PAGE_SIZE,
  LARGE_CARDS_PAGE_SIZE,
  LIST_PAGE_SIZE,
  NAV_KEYS,
  THUMBNAIL_BUCKETS,
  modeForStop,
  modeSpec,
  nextCardIndex,
  normalizeCropBrowserViewMode,
  recentMarker,
  stopForMode,
  type NavKey
} from '../src/shared/cropBrowserView'
import { DEFAULT_SETTINGS } from '../src/shared/appSettingsTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

// ---------- the mode table ----------
assert(CROP_BROWSER_MODES.map((m) => m.mode).join() === 'details,list,cards,largeCards', 'four modes, in slider order')
assert(CROP_BROWSER_MODES.map((m) => m.label).join() === 'Details,List,Grid,Cards', 'GA-4: the labels (ids unchanged: cards = Grid, largeCards = Cards)')
assert(DETAILS_PAGE_SIZE === 30 && LIST_PAGE_SIZE === 20 && CARDS_PAGE_SIZE === 16 && LARGE_CARDS_PAGE_SIZE === 8, 'page sizes 30 / 20 / 16 / 8')
assert(CROP_BROWSER_MODES.map((m) => m.pageSize).join() === '30,20,16,8', 'page size per mode comes from the constants')
assert(CROP_BROWSER_MODES.map((m) => m.columns).join() === '1,1,2,1', 'columns per mode: only Cards has two')
assert(CROP_BROWSER_MODES.map((m) => m.thumbnail).join() === '48,48,144,300', 'thumbnail bucket per mode: 48 for Details / List, 144 for Cards, 300 for Large cards')
assert(CROP_BROWSER_MODES.every((m) => THUMBNAIL_BUCKETS.includes(m.thumbnail)), 'every mode uses a known bucket')
assert(CROP_BROWSER_MODES.every((m) => m.pageSize % m.columns === 0), 'every page is whole rows (no ragged grid except the last page)')
assert(modeSpec('cards').columns === 2 && modeSpec('largeCards').pageSize === 8, 'modeSpec looks a mode up')

// ---------- slider stop <-> mode ----------
for (const [stop, mode] of [[0, 'details'], [1, 'list'], [2, 'cards'], [3, 'largeCards']] as const) {
  assert(modeForStop(stop) === mode && stopForMode(mode) === stop, `stop ${stop} <-> ${mode}`)
}
assert(modeForStop(-1) === 'details' && modeForStop(9) === 'largeCards' && modeForStop(1.4) === 'list' && modeForStop(1.6) === 'cards', 'out-of-range stops clamp; fractions snap to the nearest stop')
assert(modeForStop(Number.NaN) === 'list', 'NaN means List')

// ---------- settings fallback ----------
assert(DEFAULT_SETTINGS.cropBrowserViewMode === 'list', 'the default is List')
for (const mode of ['details', 'list', 'cards', 'largeCards']) assert(normalizeCropBrowserViewMode(mode) === mode, `a valid stored mode is kept: ${mode}`)
for (const bad of [undefined, null, '', 'grid', 'Cards', 3, {}, [], true]) assert(normalizeCropBrowserViewMode(bad) === 'list', `missing / invalid means List: ${JSON.stringify(bad)}`)

// ---------- the recently-edited marker ----------
{
  const recent = ['c1', 'c2', 'c3']
  const none = { selected: false, highlighted: false, isNew: false }
  const r1 = recentMarker(recent, 'c1', none)
  const r2 = recentMarker(recent, 'c2', none)
  const r3 = recentMarker(recent, 'c3', none)
  assert(r1.rank === 1 && r2.rank === 2 && r3.rank === 3, 'ranks 1..3 by position')
  assert(r1.outlineOpacity > r2.outlineOpacity && r2.outlineOpacity > r3.outlineOpacity && r3.outlineOpacity > 0, 'the outline fades with rank (newest strongest)')
  assert(r1.italic && r2.italic && r3.italic, 'the name is italic for every rank')
  const other = recentMarker(recent, 'zzz', none)
  assert(other.rank === null && other.outlineOpacity === 0 && !other.italic, 'a crop outside the top 3 gets no marker')
  assert(recentMarker(['a', 'b', 'c', 'd'], 'd', none).rank === null, 'only the first three ids count')
  // precedence: selected (armed) > highlighted > new > recent. The outline is suppressed under any of them; the italic stays.
  for (const state of [{ ...none, selected: true }, { ...none, highlighted: true }, { ...none, isNew: true }, { selected: true, highlighted: true, isNew: true }]) {
    const m = recentMarker(recent, 'c1', state)
    assert(m.outlineOpacity === 0 && m.italic && m.rank === 1, `another state suppresses the outline but keeps the italic: ${JSON.stringify(state)}`)
  }
  assert(recentMarker([], 'c1', none).rank === null, 'no recent ids: no marker')
}

// ---------- arrow-key index math ----------
{
  const move = (index: number, key: NavKey, count: number, columns: number): number => nextCardIndex(index, key, count, columns)
  // one column (List / Details / Large cards): up / down step by one; left / right do nothing
  assert(move(0, 'ArrowDown', 5, 1) === 1 && move(4, 'ArrowDown', 5, 1) === 4, 'down steps by one and stops at the end')
  assert(move(2, 'ArrowUp', 5, 1) === 1 && move(0, 'ArrowUp', 5, 1) === 0, 'up steps by one and stops at the start')
  assert(move(2, 'ArrowLeft', 5, 1) === 2 && move(2, 'ArrowRight', 5, 1) === 2, 'left / right do not move in a single column')
  // two columns (Cards), 7 cards: rows [0 1] [2 3] [4 5] [6]
  assert(move(0, 'ArrowRight', 7, 2) === 1 && move(1, 'ArrowRight', 7, 2) === 1, 'right moves along the row and stops at its end (no wrap to the next row)')
  assert(move(1, 'ArrowLeft', 7, 2) === 0 && move(0, 'ArrowLeft', 7, 2) === 0 && move(2, 'ArrowLeft', 7, 2) === 2, 'left stops at the row start')
  assert(move(0, 'ArrowDown', 7, 2) === 2 && move(1, 'ArrowDown', 7, 2) === 3 && move(2, 'ArrowDown', 7, 2) === 4, 'down moves a whole row, keeping the column')
  assert(move(4, 'ArrowUp', 7, 2) === 2 && move(3, 'ArrowUp', 7, 2) === 1 && move(1, 'ArrowUp', 7, 2) === 1, 'up moves a whole row; the first row stays')
  // the partial last row: card 6 is alone; from card 5 (column 2) down lands on the last card
  assert(move(5, 'ArrowDown', 7, 2) === 6, 'down from the second column into a partial last row lands on that row\'s last card')
  assert(move(4, 'ArrowDown', 7, 2) === 6, 'down from the first column lands on the last row\'s only card')
  assert(move(6, 'ArrowDown', 7, 2) === 6 && move(6, 'ArrowRight', 7, 2) === 6, 'the last card cannot move down or right')
  assert(move(6, 'ArrowUp', 7, 2) === 4, 'up from the lone last card returns to column one of the row above')
  // an odd tail with count = 3: rows [0 1] [2]
  assert(move(1, 'ArrowDown', 3, 2) === 2 && move(2, 'ArrowRight', 3, 2) === 2, 'three cards: [0 1] [2]')
  // Home / End: first / last card of the page, in every mode
  for (const columns of [1, 2]) assert(move(3, 'Home', 8, columns) === 0 && move(3, 'End', 8, columns) === 7, `Home / End (${columns} columns)`)
  // page bounds: nothing ever leaves [0, count)
  for (const count of [1, 2, 3, 7, 8, 16, 30]) {
    for (const columns of [1, 2]) {
      for (let index = 0; index < count; index++) {
        for (const key of NAV_KEYS as readonly NavKey[]) {
          const next = move(index, key, count, columns)
          assert(next >= 0 && next < count, `${key} from ${index} of ${count} (${columns} cols) stays on the page: ${next}`)
        }
      }
    }
  }
  assert(move(0, 'ArrowDown', 0, 2) === -1, 'an empty page has nowhere to go')
  assert(move(0, 'ArrowDown', 1, 2) === 0 && move(0, 'End', 1, 1) === 0, 'a single card stays')
  assert(move(99, 'Home', 5, 1) === 0 && move(-3, 'ArrowDown', 5, 1) === 1, 'an out-of-range index is clamped first')
}
console.log('modes, slider mapping, settings fallback, recent marker and arrow math pass.')

// ---------- source checks: everything is wired to those rules ----------
{
  const root = join(__dirname, '..', '..')
  const browser = readFileSync(join(root, 'src/renderer/src/components/figures/CropBrowser.tsx'), 'utf8')
  assert(browser.includes('modeSpec(viewMode)') && browser.includes('mode.pageSize') && !/PAGE_SIZE\s*=\s*20/.test(browser), 'the page size comes from the mode table')
  assert(/resetKey = `[^`]*mode\.pageSize/.test(browser), 'changing the mode restarts the continuous list from the top (Prompt 147: the pager is gone; the reset key includes the mode)')
  assert(browser.includes('cropBrowserViewMode') && browser.includes('normalizeCropBrowserViewMode'), 'the mode is read from and written to the app settings')
  assert(browser.includes('recentMarker(recentIds') && browser.includes('nextCardIndex('), 'the pane uses the marker and arrow rules')
  assert(browser.includes("draggable\n") || browser.includes('draggable'), 'cards stay draggable')
  assert(browser.includes("application/x-blotstudio-crop-annotation-id") && browser.includes('cropCardMenu(item.annotationId)') && browser.includes('[goToSourceImageMenuItem(annotationId)]'), 'drag payload and the Go to source image menu item are unchanged (Prompt 302: the card menu is cropCardMenu, Go to source image first, then Duplicate image)')
  assert(browser.includes('onArrowIntoResults={navigateSearchResults}'), 'the search bar arrow behaviour is unchanged')
  assert(!/item\.imageFilename\}<\/span>\s*<\/span>/.test(browser.replace(/\s+/g, ' ').replace(/> </g, '><')) || browser.includes('bs-crop-browser-detail-cell'), 'the source filename is only in the Details column and the tooltip')
}
console.log('verify-crop-browser-view: all checks passed')
