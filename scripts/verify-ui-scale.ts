// Prompt 171 (spec Rev 272 amendment UI-12 / UI-13) - the chrome's type and spacing scales: every font-size in the renderer CSS is a `--bs-font-*` token
// (11, 12, 13, 15, 16 px) and every padding / margin / gap is 0, `auto`, a `--bs-space-*` token (2, 4, 8, 12, 16, 24 px) or on the short exemption list
// below. The tokens are defined once in tokens.css with those values. Plain node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-ui-scale.js
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

const FONT_SCALE = [11, 12, 13, 15, 16]
const SPACE_SCALE = [2, 4, 8, 12, 16, 24]
const ROOT = 'src/renderer/src'

// [file, selector part, property, why]
const EXEMPT: Array<[string, string, string, string]> = [
  ['quantification/ProfilePlot.css', '.bs-profile-plot__tick', 'font-size', 'SVG text in viewBox units: scaled with the plot (geometry)'],
  ['tutorial/TutorialOverlay.css', '.bs-tutorial-nav', 'font-size', 'Prompt 217 (TU-38): the card\'s ‹ › arrows are 20 px glyphs (an icon size, like the 32 px button), not text'],
  ['tutorial/TutorialOverlay.css', '.bs-tutorial-card-title', 'font-size', 'Prompt 224 (spec Rev 302 TU-55): the tutorial card\'s title is 24 px, 1.5 x the old 15 px (no token that size)'],
  ['tutorial/TutorialOverlay.css', '.bs-tutorial-card-text', 'font-size', 'Prompt 224 (spec Rev 302 TU-55): the tutorial card\'s step text is 20 px, 1.5 x the old 13 px (no token that size)'],
  ['filesystem/FilesystemTree.css', '.bs-fstree-header', 'padding', 'horizontal 6px lines the header up with the rows (TREE_ROW_PADDING_PX) and the pinned Created column'],
  ['gallery/GalleryView.css', '.bs-gallery-slot-step', 'font-size', 'Prompt 223 (UI-45): the gallery slot strip\'s ‹ › × are 32 px glyphs in a 48 px box (an icon size, twice the old 16 px), not text'],
  ['gallery/GalleryView.css', '.bs-gallery-slot-step', 'padding', 'Prompt 248 (UI-45 amended): 8 px of bottom padding lifts the drawn ‹ › × 4 px so the glyph is centred in its 48 px button (measured by visual-248); a glyph offset, not spacing'],
  ['gallery/GalleryView.css', '.bs-gallery-tb-left', 'margin-right', 'Prompt 294 (H-1): the 65 px the size bar grew leftwards (its -65px margin-left), given up by the left group so its fit measure sees the lost room; a length handed back, not spacing'],
  ['filesystem/FilesystemTree.css', '.bs-tree-row', '--tree-row-padding', 'as the header (the rows themselves are padded from JS)'],
  ['TopBar.css', '.bs-topbar-tab', 'padding', 'Prompt 320 (TB2-1): the 1 px bottom padding gives back the -1px margin-bottom that lays the open folder tab over the page\'s top edge; a border offset, not spacing (exempted by Prompt 322)'],
  // Wave 326 end check: P329.md FR-4 / FR-9 (spec Rev 345 V-4 / V-9) ask for the cite statement and the about block's lines at exactly 14 px (no token that size)
  ['CiteStatement.css', '.bs-cite-statement-text', 'font-size', 'Prompt 329 (FR-4): the cite statement is 14 px, the size the contract names (no token that size)'],
  ['CiteStatement.css', '.bs-cite-statement-line', 'font-size', 'Prompt 329 (FR-4): the `Created with BlotStudio <version>` line is 14 px like the statement (no token that size)'],
  ['CiteStatement.css', '.bs-about-meta', 'font-size', 'Prompt 329 (FR-9): the about block\'s version / created-by lines are 14 px like the statement (no token that size)']
  // Prompt 322 (WN-7): the four page headings exempted in 28acffe now use the heading tokens below (no exemption)
]
// WN-7 (Prompt 322, spec Rev 343): the full-page display headings above the chrome scale have their own tokens, each used by its heading
const HEADING_TOKENS: Array<[number, string, string]> = [
  [28, 'welcome/welcome.css', '.bs-wp-title'],
  [17, 'welcome/welcome.css', '.bs-wp-card-title'],
  [17, 'welcome/welcome.css', '.bs-wp-find h2'],
  [22, 'figures/AssembleLanding.css', '.bs-al-title']
]
// Negative margins are offsets that pull an element over a neighbour's padding or centre it on a line (margin-top: -half its height), not spacing.
const isOffset = (n: string): boolean => n.startsWith('-')

const tokens = readFileSync(join(ROOT, 'styles/tokens.css'), 'utf8')
for (const n of FONT_SCALE) assert(new RegExp(`--bs-font-${n}: ${n}px;`).test(tokens), `tokens.css defines --bs-font-${n}: ${n}px`)
for (const n of SPACE_SCALE) assert(new RegExp(`--bs-space-${n}: ${n}px;`).test(tokens), `tokens.css defines --bs-space-${n}: ${n}px`)
assert(/--bs-control-font-size: var\(--bs-font-13\);/.test(tokens), 'the control font size is the 13px token')
for (const [n] of HEADING_TOKENS) assert(new RegExp(`--bs-heading-${n}: ${n}px;`).test(tokens), `WN-7: tokens.css defines --bs-heading-${n}: ${n}px`)
for (const [n, file, sel] of HEADING_TOKENS) {
  const css = readFileSync(join(ROOT, 'components', file), 'utf8').replace(/\r\n/g, '\n')
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  assert(new RegExp(`(^|\\n)${esc} \\{[^}]*font-size: var\\(--bs-heading-${n}\\);`).test(css), `WN-7: ${file} ${sel} uses --bs-heading-${n}`)
}
assert(((tokens.match(/--bs-font-\d+:/g) ?? []).length === FONT_SCALE.length) && ((tokens.match(/--bs-space-\d+:/g) ?? []).length === SPACE_SCALE.length), 'five font tokens and six spacing tokens, no others')

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (p.endsWith('.css') && !p.endsWith('tokens.css')) out.push(p)
  }
  return out
}

const SPACE_PROP = /^(padding|margin|gap|row-gap|column-gap)(-(top|right|bottom|left|inline|block)(-(start|end))?)?$/
const stray: string[] = []
const used = { font: new Set<string>(), space: new Set<string>() }
let exempted = 0
let offsets = 0
let files = 0
for (const file of walk(ROOT)) {
  files++
  const name = relative(ROOT, file).split(sep).join('/')
  const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  let selector = ''
  for (const m of text.matchAll(/([^{};]*)\{|([\w-]+)\s*:\s*([^;{}]*);|\}/g)) {
    if (m[1] !== undefined && m[0].endsWith('{')) {
      selector = m[1].replace(/\s+/g, ' ').trim()
      continue
    }
    const prop = m[2]
    const value = m[3]
    if (!prop) continue
    const isFont = prop === 'font-size'
    const isSpace = SPACE_PROP.test(prop) || prop === '--tree-row-padding'
    if (!isFont && !isSpace) continue
    for (const t of value.matchAll(/var\(--bs-(font|space)-(\d+)\)/g)) (t[1] === 'font' ? used.font : used.space).add(t[2])
    const literals = [...value.replace(/var\([^)]*\)/g, ' ').matchAll(/(-?\d+(?:\.\d+)?)px/g)].map((x) => x[1]).filter((n) => Number(n) !== 0)
    if (literals.length === 0) continue
    if (EXEMPT.some(([f, s, p]) => name.endsWith(f) && selector.includes(s) && prop === p)) {
      exempted += literals.length
      continue
    }
    const left = isSpace ? literals.filter((n) => !isOffset(n)) : literals
    offsets += literals.length - left.length
    if (left.length > 0) stray.push(`${name} ${selector} { ${prop}: ${value.trim()} }`)
  }
}
assert(stray.length === 0, `every chrome font size and spacing value is a scale token (stray: ${stray.slice(0, 8).join(' | ')})`)
assert([...used.font].every((n) => FONT_SCALE.includes(Number(n))) && [...used.space].every((n) => SPACE_SCALE.includes(Number(n))), 'only the scale tokens are referenced')
console.log(`verify-ui-scale: ${files} CSS files; font tokens used ${[...used.font].sort((a, b) => +a - +b).join(', ')}; spacing tokens used ${[...used.space].sort((a, b) => +a - +b).join(', ')}; ${exempted} exempt value(s), ${offsets} negative offset(s)`)

// inline chrome styles in TSX: no font size / spacing number off the scale
const tsx: string[] = []
const walkTsx = (dir: string): void => {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) walkTsx(p)
    else if (p.endsWith('.tsx')) tsx.push(p)
  }
}
walkTsx(ROOT)
const inlineStray: string[] = []
for (const f of tsx) {
  for (const m of readFileSync(f, 'utf8').matchAll(/\b(fontSize|padding[A-Z]?\w*|margin[A-Z]?\w*|gap|rowGap|columnGap):\s*(\d+(?:\.\d+)?)\b(?!\s*\*)/g)) {
    const n = Number(m[2])
    const ok = n === 0 || (m[1] === 'fontSize' ? FONT_SCALE.includes(n) : SPACE_SCALE.includes(n))
    if (!ok) inlineStray.push(`${relative(ROOT, f)}: ${m[0]}`)
  }
}
assert(inlineStray.length === 0, `inline chrome styles use scale values (${inlineStray.join(' | ')})`)
console.log('verify-ui-scale: all checks passed')
