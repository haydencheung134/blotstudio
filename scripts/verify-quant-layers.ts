// §8.9.13 (rev 205) — pure checks for shared/quantLayers.ts: the pager order/clamp, and the combined view's engaged-layer
// visibility / dimming / hit-selection rules. Plain node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-quant-layers.js
import {
  DIMMED_ALPHA,
  ENGAGED_ALPHA,
  contrastTextFor,
  layerAlpha,
  layerBadge,
  layerToEngageOnClick,
  pagerCanStep,
  pagerChannels,
  pagerStep,
  pagerText,
  pickRegionHit,
  showAllLayerRegions,
  showPager,
  showUseAsControl,
  type QuantLayerInfo
} from '../src/shared/quantLayers'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

const layer = (id: string, slot: string | null, title: string | null = null, color: string | null = '#ff0000'): QuantLayerInfo => ({ id, slot, title, color })

// --- pager order: slot order regardless of input order; slot-less members are not channels ---
const shuffled = [layer('c', 'C3', 'GAPDH'), layer('a', 'C1', 'p-ERK'), layer('x', null), layer('b', 'C2'), layer('d', 'C10', 'late')]
const channels = pagerChannels(shuffled)
assert(channels.map((c) => c.id).join() === 'a,b,c,d', `slot order (numeric, so C10 after C3): ${channels.map((c) => c.id)}`)
assert(!channels.some((c) => c.id === 'x'), 'a member without a channel slot is not paged')

// --- the pager exists for a set (>= 2 channels) only ---
assert(!showPager([]) && !showPager([layer('a', 'C1')]) && showPager(channels), 'pager only for >= 2 channels')

// --- clamp at the ends, step in order ---
assert(pagerStep(channels, 'a', -1) === null, 'previous at the first channel: clamped (nothing)')
assert(pagerStep(channels, 'd', 1) === null, 'next at the last channel: clamped (nothing)')
assert(pagerStep(channels, 'a', 1) === 'b' && pagerStep(channels, 'b', 1) === 'c' && pagerStep(channels, 'c', -1) === 'b', 'steps follow slot order')
assert(!pagerCanStep(channels, 'a', -1) && pagerCanStep(channels, 'a', 1) && pagerCanStep(channels, 'd', -1) && !pagerCanStep(channels, 'd', 1), 'arrow enabled state follows the clamp')
assert(pagerStep(channels, 'unknown', 1) === 'a' && !pagerCanStep(channels, 'unknown', 1), 'an unknown current id falls back to the first channel and disables the arrows')
assert(pagerStep([], null, 1) === null, 'no channels: nowhere to go')

// --- label: slot + title, full title on hover ---
assert(pagerText(layer('a', 'C1', 'p-ERK')).text === 'C1 · p-ERK' && pagerText(layer('a', 'C1', 'p-ERK')).title === 'C1 · p-ERK', 'slot · title')
assert(pagerText(layer('b', 'C2')).text === 'C2', 'no title: the slot alone')

// --- badge `C2·3` (layer · entry); Background reads BG ---
assert(layerBadge('C2', 'signal', 3) === 'C2·3', 'signal badge')
assert(layerBadge('C1', 'background', null) === 'C1·BG' && layerBadge('C1', 'background', 4) === 'C1·BG', 'background badge')

// --- engaged layer at full strength, every other layer dimmed but visible ---
assert(layerAlpha('b', 'b') === ENGAGED_ALPHA && ENGAGED_ALPHA === 1, 'the engaged layer is full strength')
assert(layerAlpha('a', 'b') === DIMMED_ALPHA && DIMMED_ALPHA > 0 && DIMMED_ALPHA < 1, 'other layers are dimmed, not hidden (alpha > 0)')
assert(layerAlpha('a', null) === DIMMED_ALPHA, 'with no engaged layer nothing is engaged')

// --- when ALL layers' regions show: combined view of a set only ---
assert(showAllLayerRegions(true, channels), 'combined view of a set: all layers')
assert(!showAllLayerRegions(false, channels), 'single-layer view: only that layer (as today)')
assert(!showAllLayerRegions(true, [layer('a', 'C1')]) && !showAllLayerRegions(true, []), 'a non-set image (< 2 channels): unchanged')

// --- hit selection among overlapping regions: engaged layer first, then the most recently edited ---
const hit = (id: string, imageId: string, lastEditedAt: string): { id: string; imageId: string; lastEditedAt: string } => ({ id, imageId, lastEditedAt })
assert(pickRegionHit([], 'b') === null, 'no hit')
const overlap = [hit('r-other-new', 'a', '2026-02-01'), hit('r-engaged-old', 'b', '2026-01-01'), hit('r-other-old', 'c', '2025-01-01')]
assert(pickRegionHit(overlap, 'b')?.id === 'r-engaged-old', 'the engaged layer wins an overlap even when older')
assert(pickRegionHit([hit('p', 'a', '2026-01-01'), hit('q', 'c', '2026-03-01')], 'b')?.id === 'q', 'no engaged hit: the most recently edited wins')
assert(pickRegionHit([hit('p', 'b', '2026-01-01'), hit('q', 'b', '2026-03-01')], 'b')?.id === 'q', 'within one layer: the most recently edited wins (the old rule)')

// --- clicking another layer's region engages that layer; the engaged layer's own region does not ---
assert(layerToEngageOnClick({ imageId: 'a' }, 'b') === 'a', "a click on another layer's region engages that layer")
assert(layerToEngageOnClick({ imageId: 'b' }, 'b') === null, "a click on the engaged layer's region changes nothing")

// --- the Use as control toggle: single-layer view of a set member only ---
assert(showUseAsControl({ isSetMember: true, combined: false }), 'single-layer view of a set member: shown')
assert(!showUseAsControl({ isSetMember: true, combined: true }), 'combined view: hidden')
assert(!showUseAsControl({ isSetMember: false, combined: false }), 'non-set image: hidden')

// --- badge text stays legible on any channel colour ---
assert(contrastTextFor('#ffff00') === '#111827' && contrastTextFor('#ffffff') === '#111827', 'dark text on yellow / white')
assert(contrastTextFor('#ff0000') === '#ffffff' && contrastTextFor('#0000ff') === '#ffffff', 'white text on red / blue')
assert(contrastTextFor('not-a-colour') === '#ffffff', 'a malformed colour falls back to white text')

console.log('verify-quant-layers: all checks passed')
