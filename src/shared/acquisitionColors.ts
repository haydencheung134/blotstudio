// §8.2.5.5 - the default channel colour of an acquisition channel, as ONE pure function (tested in scripts/verify-acquisition-commit.ts).
//
// Order of precedence:
//   0. `colorHint`, a colour the reader has already resolved (a valid #rrggbb);
//   1. `imageDisplayMode` colour word: Red -> #ff0000, Green -> #00ff00, Blue -> #0000ff (case-insensitive). Greyscale words (BlackOnWhite,
//      WhiteOnBlack) and anything unknown mean "no hint" and fall through;
//   2. the `_ChannelSettings` R,G,B hint, when not all three are zero (a 0/255 triple becomes #rrggbb);
//   3. the wavelength default: 488 -> #3b82f6, 700 (685 / 720) -> #ff0000, 800 (785 / 820) -> #00ff00;
//   otherwise null (unassigned).
import type { AcquisitionChannelDescriptor } from './acquisitionTypes'

const COLOR_WORDS: Record<string, string> = { red: '#ff0000', green: '#00ff00', blue: '#0000ff' }
const HEX_RE = /^#[0-9a-f]{6}$/i

function hexOfRgb(rgb: readonly [number, number, number]): string | null {
  if (!rgb.every((v) => Number.isFinite(v) && v >= 0 && v <= 255)) return null
  if (rgb[0] === 0 && rgb[1] === 0 && rgb[2] === 0) return null
  return `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`
}

// Wavelength -> colour. Matches the excitation OR the emission, or the friendly label, so "685Ex-720Em", "700" and a bare 720 all land on red.
function wavelengthColor(ex: number | undefined, em: number | undefined, label: string): string | null {
  const near = (value: number | undefined, wanted: number[]): boolean => value !== undefined && wanted.includes(Math.round(value))
  const labelNumber = Number.parseInt(label, 10)
  if (near(ex, [488]) || near(labelNumber, [488])) return '#3b82f6'
  if (near(ex, [685, 700]) || near(em, [720]) || near(labelNumber, [700])) return '#ff0000'
  if (near(ex, [785, 800]) || near(em, [820]) || near(labelNumber, [800])) return '#00ff00'
  return null
}

export function resolveChannelColor(channel: Pick<AcquisitionChannelDescriptor, 'colorHint' | 'imageDisplayMode' | 'settingsRgb' | 'wavelengthEx' | 'wavelengthEm' | 'label'>): string | null {
  if (channel.colorHint && HEX_RE.test(channel.colorHint)) return channel.colorHint.toLowerCase()
  const word = channel.imageDisplayMode ? COLOR_WORDS[channel.imageDisplayMode.trim().toLowerCase()] : undefined
  if (word) return word
  if (channel.settingsRgb) {
    const fromSettings = hexOfRgb(channel.settingsRgb)
    if (fromSettings) return fromSettings
  }
  return wavelengthColor(channel.wavelengthEx, channel.wavelengthEm, channel.label)
}
