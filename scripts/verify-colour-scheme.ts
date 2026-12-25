// Prompt 314 (spec Rev 341 CS-1..CS-4) - ONE colour scheme. Plain node:
//   CS-2 every alias resolves to a member of the blue family or a step of the grey ramp (the name and the value, in all four themes), and the renderer CSS no longer picks a
//        swept near-duplicate (it points at the one token for the meaning; the alias names stay for old code);
//   CS-4 the contrast pairs of docs/design/colours.md meet 4.5:1 (text) / 3:1 (graphics) in all four themes, and the doc lists every one of them;
//   CS-1 `--bs-band` (illustrations) and `--bs-saturation` (Clipping) are different colours in light and dark.
//   npm run verify -- --lane 314 --only colour-scheme
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { ACCENT_ALIASES, ACCENT_FAMILY, GRAY_ALIASES, GRAY_STEPS, THEMES, completeTokens, type ThemeToken } from '../src/shared/themes'

let failures = 0
const log: string[] = []
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

function luminance(hex: string): number {
  const m = /^#([0-9a-f]{6})$/i.exec(hex)
  if (!m) throw new Error(`not a six-digit hex colour: ${hex}`)
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

// ---- CS-2 aliases
for (const theme of THEMES) {
  const t = completeTokens(theme)
  const grays = GRAY_ALIASES[theme.id]
  check(grays !== undefined, `${theme.name}: has a grey alias map`)
  const badGray = Object.entries(grays ?? {}).filter(([token, step]) => !(GRAY_STEPS as readonly string[]).includes(step) || t[token as ThemeToken] !== t[`gray-${step}` as ThemeToken])
  check(badGray.length === 0, `${theme.name}: every grey alias (${Object.keys(grays ?? {}).length}) is a ramp step and has its colour (${badGray.map(([k]) => k).join(', ') || 'none off'})`)
  const badAccent = Object.entries(ACCENT_ALIASES).filter(([token, target]) => !(ACCENT_FAMILY as readonly string[]).includes(target) || t[token as ThemeToken] !== t[target])
  check(badAccent.length === 0, `${theme.name}: every blue alias (${Object.keys(ACCENT_ALIASES).join(', ')}) is a family member and has its colour (${badAccent.map(([k]) => k).join(', ') || 'none off'})`)
}
check(ACCENT_ALIASES['brand-blue'] === 'accent', 'CS-1: --bs-brand-blue is the accent')

// the swept names are not picked by renderer CSS any more (they stay defined, as aliases, for old code)
const SWEPT = ['accent-soft-2', 'accent-border-2', 'text-muted', 'text-g66', 'text-g77', 'text-g99', 'text-gaa', 'text-faint', 'text-slate-faint', 'text-g44', 'text-g55', 'text-slate']
function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (p.endsWith('.css') && !p.endsWith('tokens.css')) out.push(p)
  }
  return out
}
const stray: string[] = []
for (const f of walk('src/renderer/src')) {
  const text = readFileSync(f, 'utf8')
  for (const name of SWEPT) if (new RegExp(`var\\(--bs-${name}[,)]`).test(text)) stray.push(`${f.replace(/\\/g, '/').split('/').pop()}: ${name}`)
}
check(stray.length === 0, `CS-2: the renderer CSS points at the one token per meaning, no swept near-duplicate (${stray.join('; ') || 'none'})`)

// ---- CS-4 the contrast pairs (the same list as docs/design/colours.md). `title-ink` = the welcome title / wordmark: brand-navy in the light themes, text-strong in the dark ones;
// `logo-edge` = the logo square's outline against the surface: the navy itself in the light themes, its 1 px edge in the dark ones.
type Role = ThemeToken | 'title-ink' | 'logo-edge'
interface Pair {
  fg: Role
  bg: ThemeToken
  min: number
  use: string
}
const SURFACES: ThemeToken[] = ['bg-app', 'bg-panel', 'bg-sunken']
const PAIRS: Pair[] = [
  ...SURFACES.map((bg): Pair => ({ fg: 'title-ink', bg, min: 4.5, use: 'welcome title, wordmark' })),
  ...(['bg-app', 'bg-panel', 'bg-sunken', 'hover'] as ThemeToken[]).map((bg): Pair => ({ fg: 'fg-muted', bg, min: 4.5, use: 'secondary text (the one grey)' })),
  ...(['text-2', 'text-3'] as ThemeToken[]).map((fg): Pair => ({ fg, bg: 'bg-panel', min: 4.5, use: 'dark / mid secondary text' })),
  { fg: 'accent-text', bg: 'accent-soft', min: 4.5, use: 'text on a selected / on toggle' },
  { fg: 'on-accent', bg: 'accent-fill', min: 4.5, use: 'primary button text' },
  { fg: 'brand-blue', bg: 'bg-panel', min: 3, use: 'accent marks, links, focus' },
  ...SURFACES.map((bg): Pair => ({ fg: 'logo-edge', bg, min: 3, use: 'logo square outline' })),
  ...(['bg-app', 'bg-panel', 'bg-sunken', 'bg-raised', 'hover'] as ThemeToken[]).map((bg): Pair => ({ fg: 'band', bg, min: 3, use: 'magenta band (illustrations, open tab icon)' })),
  { fg: 'band', bg: 'band-pale', min: 3, use: 'magenta band on a pale card' },
  ...(['bg-app', 'bg-panel', 'bg-sunken', 'bg-raised'] as ThemeToken[]).map((bg): Pair => ({ fg: 'band-grey', bg, min: 3, use: 'grey band' })),
  // TB2-1 / TB2-2 (Prompt 320, spec Rev 343): closed tabs and the save status (fg-muted) and the right group's icons and `Cite` (text-2) on the top bar's strip
  { fg: 'fg-muted', bg: 'topbar-strip', min: 4.5, use: 'closed tab words, the save status on the strip' },
  { fg: 'text-2', bg: 'topbar-strip', min: 4.5, use: 'the right group on the strip' }
]
const results: string[] = []
for (const theme of THEMES) {
  const t = completeTokens(theme)
  const colour = (r: Role): string => (r === 'title-ink' ? (theme.type === 'light' ? t['brand-navy'] : t['text-strong']) : r === 'logo-edge' ? (theme.type === 'light' ? t['brand-navy'] : t['brand-navy-edge']) : t[r])
  const low: string[] = []
  for (const p of PAIRS) {
    const ratio = contrast(colour(p.fg), t[p.bg])
    if (ratio + 1e-9 < p.min) low.push(`${p.fg} on ${p.bg} ${ratio.toFixed(2)} < ${p.min}`)
    results.push(`${theme.id} ${p.fg}/${p.bg} ${ratio.toFixed(2)}`)
  }
  check(low.length === 0, `${theme.name}: every one of ${PAIRS.length} colour-scheme pairs meets its bar (${low.join('; ') || 'all pass'})`)
}
// the doc lists the pairs (one row per fg / bg)
let doc = ''
try {
  doc = readFileSync('docs/design/colours.md', 'utf8')
} catch {
  doc = ''
}
check(doc.length > 0, 'CS-4: docs/design/colours.md exists')
const missingRows = [...new Set(PAIRS.map((p) => `${p.fg} | ${p.bg}`))].filter((row) => !doc.includes(`| ${row} |`))
check(missingRows.length === 0, `CS-4: the doc's contrast table lists every pair the test checks (${missingRows.join('; ') || 'all listed'})`)
const missingTokens = ['brand-navy', 'brand-navy-edge', 'brand-blue', 'band', 'band-soft', 'band-pale', 'band-grey', 'band-grey-soft'].filter((n) => !doc.includes(`\`--bs-${n}\``))
check(missingTokens.length === 0, `CS-4: the doc's palette table names the eight brand / band tokens (${missingTokens.join(', ') || 'all named'})`)

// ---- CS-1 band vs saturation (Clipping): different colours, clearly apart (RGB distance), in both light and dark
const tokensCss = readFileSync('src/renderer/src/styles/tokens.css', 'utf8')
const sat = /--bs-saturation:\s*light-dark\((#[0-9a-f]{6}),\s*(#[0-9a-f]{6})\)/i.exec(tokensCss)
check(sat !== null, '--bs-saturation is a light-dark pair in tokens.css')
const rgb = (h: string): number[] => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
const dist = (a: string, b: string): number => Math.hypot(...rgb(a).map((v, i) => v - rgb(b)[i]))
if (sat) {
  for (const theme of THEMES) {
    const band = completeTokens(theme).band
    const s = theme.type === 'light' ? sat[1] : sat[2]
    check(band.toLowerCase() !== s.toLowerCase() && dist(band, s) >= 60, `${theme.name}: --bs-band ${band} differs from --bs-saturation ${s} (RGB distance ${dist(band, s).toFixed(0)} >= 60)`)
  }
}

console.log(log.join('\n'))
if (process.env['BS_CS_RATIOS']) console.log(results.join('\n'))
console.log(failures === 0 ? 'verify-colour-scheme: all checks passed' : `verify-colour-scheme: ${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
