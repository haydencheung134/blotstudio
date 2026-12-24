// §3.3.1 (rev 203) — the shared colour picker's palettes, defined ONCE here, plus the small colour helpers it needs.
// (a) Common colours: a rainbow spectrum, slightly pastel, 12 swatches (HSL, 70% saturation, 72-78% lightness).
// (b) A monochrome scale, white to black, 10 steps.

export function hslToHex(h: number, s: number, l: number): string {
  const sat = s / 100
  const light = l / 100
  const k = (n: number): number => (n + h / 30) % 12
  const a = sat * Math.min(light, 1 - light)
  const channel = (n: number): number => light - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  const toByte = (v: number): string => Math.round(v * 255).toString(16).padStart(2, '0')
  return `#${toByte(channel(0))}${toByte(channel(8))}${toByte(channel(4))}`
}

// 12 hues around the wheel (red -> rose), pastel: S 70%, L between 72% and 78% (a little lighter where the eye
// reads yellow/cyan as darker, a little darker where it reads blue/violet as lighter).
const COMMON_HUES = [0, 28, 50, 95, 145, 172, 195, 218, 255, 285, 315, 340] as const
const COMMON_LIGHTNESS = [74, 74, 72, 74, 74, 74, 74, 76, 78, 77, 76, 76] as const
export const COMMON_COLORS: readonly string[] = COMMON_HUES.map((hue, index) => hslToHex(hue, 70, COMMON_LIGHTNESS[index]))

// White -> black in 10 even steps.
export const MONO_SCALE: readonly string[] = Array.from({ length: 10 }, (_, step) => {
  const v = Math.round(255 * (1 - step / 9)).toString(16).padStart(2, '0')
  return `#${v}${v}${v}`
})

// '#rgb' / '#rrggbb' (any case, optional '#') -> '#rrggbb' lower case, or null when it is not a colour.
export function normaliseHex(input: string): string | null {
  const text = input.trim().replace(/^#/, '')
  if (/^[0-9a-f]{3}$/i.test(text)) return `#${text.split('').map((c) => c + c).join('').toLowerCase()}`
  return /^[0-9a-f]{6}$/i.test(text) ? `#${text.toLowerCase()}` : null
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const value = normaliseHex(hex) ?? '#000000'
  return { r: parseInt(value.slice(1, 3), 16), g: parseInt(value.slice(3, 5), 16), b: parseInt(value.slice(5, 7), 16) }
}

export function rgbToHex(r: number, g: number, b: number): string {
  const byte = (v: number): string => Math.max(0, Math.min(255, Math.round(Number.isFinite(v) ? v : 0))).toString(16).padStart(2, '0')
  return `#${byte(r)}${byte(g)}${byte(b)}`
}

export function hexToHue(hex: string): number {
  const { r, g, b } = hexToRgb(hex)
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  if (max === min) return 0
  const d = max - min
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return Math.round(((h * 60) + 360) % 360)
}
