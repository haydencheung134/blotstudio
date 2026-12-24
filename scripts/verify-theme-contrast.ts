// Prompt 277 (spec Rev 328 SURF-1, SURF-2, SURF-3, SURF-5) - the contrast of every text / background token pair (at least 4.5:1) and every non-text mark (at least 3:1) in all four
// themes, with no theme excused; the layered surfaces (the page one step below the panels); the one neutral scale per theme and its aliases; the dark accent for C-3. Plain node.
//   npm run verify -- --lane 277 --only theme-contrast
import { GRAY_ALIASES, GRAY_STEPS, THEMES, completeTokens, type ThemeToken } from '../src/shared/themes'

let failures = 0
const log: string[] = []
function check(cond: boolean, label: string): void {
  if (!cond) {
    failures++
    log.push(`  FAIL ${label}`)
  }
}

function luminance(hex: string): number {
  const m = /^#([0-9a-f]{6})$/i.exec(hex)
  if (!m) throw new Error(`FAIL: a six-digit hex colour: ${hex}`)
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

// ---- the pairs (SURF-5)
type Pair = [ThemeToken, ThemeToken, number, string]
// the surfaces a row, a label or a list sits on
const ROWS: ThemeToken[] = ['bg-app', 'bg-panel', 'bg-raised', 'bg-subtle', 'bg-sunken', 'bg-sunken-2', 'bg-sunken-3', 'hover']
// every token that colours text on such a surface; `accent` is the link / accent text and the open-figure bar (SURF-3, C-3: 4.5:1, not only 3:1)
const TEXT: ThemeToken[] = ['fg', 'text-strong', 'text-2', 'text-3', 'fg-muted', 'text-muted', 'text-faint', 'text-g22', 'text-g33', 'text-g44', 'text-g55', 'text-g66', 'text-g77', 'text-g99', 'text-gaa', 'text-slate', 'text-slate-faint', 'accent', 'danger-text', 'warning-text', 'warning-text-2', 'warning-text-3', 'success-text', 'temporary-text']
const pairs: Pair[] = []
for (const bg of ROWS) for (const fg of TEXT) pairs.push([fg, bg, 4.5, 'text'])
for (const fg of ['fg', 'text-strong', 'text-2'] as ThemeToken[]) pairs.push([fg, 'bg-input', 4.5, 'text in a field'])
// text on a fill
pairs.push(['on-accent', 'accent-fill', 4.5, 'text on a fill'], ['on-accent', 'danger', 4.5, 'text on a fill'], ['on-temporary', 'temporary', 4.5, 'text on a fill'], ['on-attention', 'attention', 4.5, 'text on a fill'])
// text on a soft wash
for (const bg of ['accent-soft', 'accent-soft-2', 'accent-soft-3'] as ThemeToken[]) pairs.push(['accent-text', bg, 4.5, 'text on a wash'])
for (const bg of ['accent-soft', 'accent-soft-2', 'attention-soft', 'success-soft', 'warning-soft'] as ThemeToken[]) pairs.push(['fg', bg, 4.5, 'text on a wash'])
pairs.push(['danger-text', 'danger-soft', 4.5, 'text on a wash'])
// disabled text and placeholders: WCAG exempts them; kept at 3:1 so they stay legible (DEFAULTED in the Prompt 277 report)
for (const bg of ['bg-panel', 'bg-raised', 'bg-input'] as ThemeToken[]) pairs.push(['text-disabled', bg, 3, 'disabled text'])
// non-text marks: the focus ring and accent marks on every surface, the status marks on a panel
for (const bg of [...ROWS, 'bg-input', 'canvas-surround'] as ThemeToken[]) pairs.push(['focus', bg, 3, 'mark'], ['accent', bg, 3, 'mark'])
for (const fg of ['success', 'warning', 'danger', 'attention', 'temporary'] as ThemeToken[]) pairs.push([fg, 'bg-panel', 3, 'mark'])

const worst: Record<string, { ratio: number; text: string }> = {}
for (const theme of THEMES) {
  const t = completeTokens(theme)
  for (const [fg, bg, min, kind] of pairs) {
    const ratio = contrast(t[fg], t[bg])
    check(ratio + 1e-9 >= min, `${theme.name}: ${fg} on ${bg} ${ratio.toFixed(2)}:1 < ${min}:1 (${kind})`)
    const key = `${theme.name} ${kind} ${min}`
    if (!worst[key] || ratio < worst[key].ratio) worst[key] = { ratio, text: `${fg} on ${bg} ${ratio.toFixed(2)}:1` }
  }
}

// ---- SURF-1: the page one step below the panels; Light Modern's page is #f4f5f7
for (const theme of THEMES) {
  const t = completeTokens(theme)
  check(luminance(t['bg-app']) < luminance(t['bg-panel']), `${theme.name}: the app background is darker than the panels (${t['bg-app']} / ${t['bg-panel']})`)
  check(Object.values(t).filter((v) => v === t['bg-app']).length >= 2, `${theme.name}: the app background is a step of the scale`)
}
check(completeTokens(THEMES[0])['bg-app'] === '#f4f5f7', 'Light Modern: the app background is #f4f5f7 (the amendment default)')

// ---- SURF-2: ten steps per theme, in order from the page side to the text side; every alias is exactly its step
for (const theme of THEMES) {
  const t = completeTokens(theme)
  const lum = GRAY_STEPS.map((s) => luminance(t[`gray-${s}`]))
  const ordered = lum.every((l, i) => i === 0 || (theme.type === 'light' ? l < lum[i - 1] : l > lum[i - 1]))
  check(ordered, `${theme.name}: gray-50 .. gray-900 run from the page side to the text side`)
  const aliases = GRAY_ALIASES[theme.id]
  check(Boolean(aliases) && Object.keys(aliases).length >= 15, `${theme.name}: has an alias map`)
  for (const [token, step] of Object.entries(aliases ?? {})) check(t[token as ThemeToken] === t[`gray-${step}`], `${theme.name}: ${token} = gray-${step}`)
}

// ---- SURF-3: the blue stays; the dark accent is lighter than its fill, one focus colour per theme
for (const theme of THEMES) {
  const t = completeTokens(theme)
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(t.accent.slice(i, i + 2), 16))
  check(b > r && b > g, `${theme.name}: the accent is blue (${t.accent})`)
  if (theme.type === 'dark') check(luminance(t.accent) > luminance(t['accent-fill']), `${theme.name}: the accent is lightened against the fill (${t.accent} / ${t['accent-fill']})`)
  else check(contrast(t.accent, t.hover) >= 4.5, `${theme.name}: the accent on a hovered row`)
  check(/^#[0-9a-f]{6}$/i.test(t.focus), `${theme.name}: one --bs-focus colour`)
}

console.log('worst pair per theme and kind:')
for (const [k, v] of Object.entries(worst)) console.log(`  ${k}: ${v.text}`)
console.log(log.join('\n'))
console.log(failures === 0 ? `verify-theme-contrast: all checks passed (${pairs.length} pairs x ${THEMES.length} themes)` : `verify-theme-contrast: ${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
