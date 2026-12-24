import type { CSSProperties } from 'react'
import { tintPair } from '../../../../shared/channelBlend'
import { heatmapGradientCss, isHeatmapTint } from '../../../../shared/channelColors'

// CH-5 (Prompt 153): a channel colour chip is TWO-TONE and follows THAT channel's own Invert - a diagonal split, the background half top-left, the ink half bottom-right. The swatch colours
// are fixed (never themed); the border comes from a token in the CSS.
export function tintSwatchStyle(colorHex: string, inverted: boolean): CSSProperties {
  if (isHeatmapTint(colorHex)) return { background: heatmapGradientCss(inverted) } // the Heatmap tint: its scale, reversed with Invert like its picture
  const pair = tintPair(colorHex, inverted)
  return { background: `linear-gradient(135deg, ${pair.background} 0 50%, ${pair.ink} 50% 100%)` }
}
