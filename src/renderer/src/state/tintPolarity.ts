import { tintPolarity } from '../../../shared/channelBlend'
import { exploredQuantInvertedOf } from './exploreQuant'

// UI-27 (Prompt 173): the polarity a picture is TINTED with = Bands: Dark XOR Invert. Bands: Dark is the image's Quantify switch (`quant_inverted`), or its explored value in a
// review package (RP-13: in memory only), so the tint, the clash colours, the DP-29 ink and the swatches agree with what the Quantify chip shows. Callers that render it also call
// `useExploreQuantVersion()` so an explored change re-renders them.
export function tintInvertedOf(row: { id: string; quant_inverted: number }, inverted: boolean): boolean {
  return tintPolarity(inverted, exploredQuantInvertedOf(row.id) ?? row.quant_inverted === 1)
}
