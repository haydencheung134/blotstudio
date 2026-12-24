// §8.9.13 (rev 205) — pure rules for the Quantify channel pager and for the combined view's all-layers region display.
// No React, no DB: the pager order/clamp, the badge text, which layer is dimmed, and which region a click lands on.

export interface QuantLayerInfo {
  id: string
  // 'C1', 'C2', … — null for an image that is a set member without a channel slot (never quantifiable as a channel).
  slot: string | null
  title: string | null
  // images.channel_color, e.g. '#ff0000' (null falls back to white, like the composite).
  color: string | null
  // Prompt 153: the channel's own Invert, so its colour chip is drawn as the two-tone pair that follows it (optional: absent = not inverted)
  inverted?: boolean
}

function slotNumber(slot: string | null): number {
  const n = Number((slot ?? '').slice(1))
  return Number.isFinite(n) && n > 0 ? n : Number.MAX_SAFE_INTEGER
}

// The pager's channels: set members with a slot, in slot order (C1, C2, …).
export function pagerChannels(members: readonly QuantLayerInfo[]): QuantLayerInfo[] {
  return members.filter((m) => m.slot !== null).sort((a, b) => slotNumber(a.slot) - slotNumber(b.slot) || a.id.localeCompare(b.id))
}

// The pager exists for a set member only — two or more channels (§8.9.13).
export function showPager(channels: readonly QuantLayerInfo[]): boolean {
  return channels.length >= 2
}

// previous / next, clamped at the ends: returns null when there is nowhere to go (the button is disabled).
export function pagerStep(channels: readonly QuantLayerInfo[], currentId: string | null, direction: -1 | 1): string | null {
  const index = channels.findIndex((c) => c.id === currentId)
  const from = index === -1 ? 0 : index
  const to = from + direction
  if (index === -1) return channels[0]?.id ?? null
  if (to < 0 || to >= channels.length) return null
  return channels[to].id
}

export function pagerCanStep(channels: readonly QuantLayerInfo[], currentId: string | null, direction: -1 | 1): boolean {
  return pagerStep(channels, currentId, direction) !== null && channels.findIndex((c) => c.id === currentId) !== -1
}

// '‹ C1 · Title ›' — the current slot and title; the full title is the hover text.
export function pagerText(channel: QuantLayerInfo): { text: string; title: string } {
  const slot = channel.slot ?? 'Channel'
  return channel.title ? { text: `${slot} · ${channel.title}`, title: `${slot} · ${channel.title}` } : { text: slot, title: slot }
}

// Badge `C2·3` (layer · entry number); a Background region reads `C2·BG`.
export function layerBadge(slot: string | null, role: 'signal' | 'background', entryNumber: number | null): string {
  const layer = slot ?? 'C?'
  return `${layer}·${role === 'background' ? 'BG' : entryNumber === null ? '?' : String(entryNumber)}`
}

// Engaged layer at full strength, every other layer dimmed (but still visible — never hidden).
export const ENGAGED_ALPHA = 1
export const DIMMED_ALPHA = 0.4
export function layerAlpha(layerId: string, engagedId: string | null): number {
  return layerId === engagedId ? ENGAGED_ALPHA : DIMMED_ALPHA
}

// Badge text colour that stays legible on a channel colour (pure yellow / white channels need dark text).
export function contrastTextFor(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return '#ffffff'
  const n = parseInt(m[1], 16)
  const luminance = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255
  return luminance > 0.6 ? '#111827' : '#ffffff'
}

// The combined-view display only applies to a set shown combined, with more than one layer.
export function showAllLayerRegions(combined: boolean, channels: readonly QuantLayerInfo[]): boolean {
  return combined && channels.length >= 2
}

export interface LayerRegionHit {
  id: string
  imageId: string
  lastEditedAt: string
}

// Which region a click lands on among overlapping hits: the engaged layer's first (the others are dimmed behind it), then
// the most recently edited — the same recency rule the single-layer view already uses.
export function pickRegionHit<T extends LayerRegionHit>(hits: readonly T[], engagedId: string | null): T | null {
  if (hits.length === 0) return null
  const ranked = [...hits].sort((a, b) => {
    const aEngaged = a.imageId === engagedId ? 1 : 0
    const bEngaged = b.imageId === engagedId ? 1 : 0
    if (aEngaged !== bEngaged) return bEngaged - aEngaged
    return b.lastEditedAt.localeCompare(a.lastEditedAt)
  })
  return ranked[0]
}

// Clicking a region of another layer makes that layer the engaged one (the pager follows).
export function layerToEngageOnClick(hit: Pick<LayerRegionHit, 'imageId'>, engagedId: string | null): string | null {
  return hit.imageId !== engagedId ? hit.imageId : null
}

// The `Use as control` toggle shows ONLY in a single-layer view of a set member (never combined, never a non-set image).
export function showUseAsControl(opts: { isSetMember: boolean; combined: boolean }): boolean {
  return opts.isSetMember && !opts.combined
}
