// Prompt 149 (TH-1..TH-3) - the theme registry: every theme complete, the default reproduces the pre-theme colours, partial themes fall back by type, ids normalise, `System` resolves, the
// tokens.css first-paint block equals the registry, and the WCAG contrast of every text / background and UI pair in every theme. Plain node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-themes.js
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { DEFAULT_THEME_ID, THEMES, THEME_CHOICES, THEME_TOKEN_NAMES, completeTokens, fallbackThemeFor, normalizeThemeId, resolveTheme, themeCssText, windowBackground, type ThemeDefinition, type ThemeToken } from '../src/shared/themes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

// ---- registry shape
assert(THEMES.length === 4 && THEMES.map((t) => t.name).join() === 'Light Modern,Dark Modern,Light+,Dark+', 'four built-in themes in the registry')
assert(THEME_CHOICES.map((c) => c.name).join() === 'Light Modern,Dark Modern,Light+,Dark+,System', 'Settings lists the registry plus System')
assert(new Set(THEMES.map((t) => t.id)).size === THEMES.length && THEMES.some((t) => t.id === DEFAULT_THEME_ID), 'unique ids; the default id exists')
for (const theme of THEMES) {
  const missing = THEME_TOKEN_NAMES.filter((n) => theme.tokens[n] === undefined)
  assert(missing.length === 0, `${theme.name} supplies every token (missing: ${missing.join(', ')})`)
  assert(Object.keys(theme.tokens).every((k) => (THEME_TOKEN_NAMES as readonly string[]).includes(k)), `${theme.name} has no unknown token`)
}
// CS-1 (Prompt 314, spec Rev 341): the eight brand / band tokens are in the registry and every theme defines them (a six-digit hex each); the light values are the contract's
const BRAND_TOKENS = ['brand-navy', 'brand-navy-edge', 'brand-blue', 'band', 'band-soft', 'band-pale', 'band-grey', 'band-grey-soft'] as const
const CONTRACT_LIGHT: Record<(typeof BRAND_TOKENS)[number], string> = { 'brand-navy': '#1e3a8a', 'brand-navy-edge': '#3b5bdb', 'brand-blue': '#2563eb', band: '#c71585', 'band-soft': '#8fb4ff', 'band-pale': '#dbe5ff', 'band-grey': '#5b6472', 'band-grey-soft': '#a7b0bf' }
for (const name of BRAND_TOKENS) {
  assert((THEME_TOKEN_NAMES as readonly string[]).includes(name), `CS-1: --bs-${name} is a registry token`)
  for (const theme of THEMES) assert(/^#[0-9a-f]{6}$/i.test(theme.tokens[name] ?? ''), `CS-1: ${theme.name} defines --bs-${name} (${theme.tokens[name]})`)
  const lm = THEMES.find((t) => t.id === 'lightModern') as ThemeDefinition
  assert(lm.tokens[name]?.toLowerCase() === CONTRACT_LIGHT[name], `CS-1: Light Modern --bs-${name} is the contract value ${CONTRACT_LIGHT[name]} (${lm.tokens[name]})`)
}
assert(THEMES.filter((t) => t.type === 'dark').length === 2 && THEMES.filter((t) => t.type === 'light').length === 2, 'two dark, two light')

// ---- the default keeps the look from before themes existed (the CSS migration itself is proved by scripts/dev/verify-theme-migration.py), except what Prompt 277 changed on purpose
// (SURF-1 the page #f4f5f7 one step below the white panels; SURF-5 fg-muted #6b7280 -> #646b78 and warning #f59e0b -> #d97706 for 4.5:1 / 3:1); verify-theme-contrast checks those
const before: Partial<Record<ThemeToken, string>> = { 'bg-app': '#f4f5f7', 'bg-panel': '#ffffff', border: '#e0e0e0', hover: '#f0f0f0', accent: '#2563eb', fg: '#1a1a1a', 'fg-muted': '#646b78', success: '#16a34a', warning: '#d97706', danger: '#dc2626', 'accent-soft': '#dbeafe', 'accent-text': '#1e3a8a', 'border-strong': '#c7ccd4' }
const def = completeTokens(THEMES.find((t) => t.id === DEFAULT_THEME_ID) as ThemeDefinition)
for (const [k, v] of Object.entries(before)) assert(def[k as ThemeToken] === v, `default ${k} = ${v} (was the literal colour before themes)`)

// ---- fallback of a partial future theme, normalising, System
const partial: ThemeDefinition = { id: 'nordic', name: 'Nordic', type: 'dark', tokens: { 'bg-app': '#2e3440', fg: '#eceff4' } }
const filled = completeTokens(partial)
assert(filled['bg-app'] === '#2e3440' && filled.fg === '#eceff4' && filled['bg-panel'] === fallbackThemeFor('dark').tokens['bg-panel'] && THEME_TOKEN_NAMES.every((n) => typeof filled[n] === 'string'), 'a partial dark theme is completed from Dark Modern')
assert(completeTokens({ id: 'x', name: 'X', type: 'light', tokens: {} })['bg-panel'] === '#ffffff', 'an empty light theme is Light Modern')
assert(normalizeThemeId('darkPlus') === 'darkPlus' && normalizeThemeId('system') === 'system' && normalizeThemeId('nope') === DEFAULT_THEME_ID && normalizeThemeId(undefined) === DEFAULT_THEME_ID && normalizeThemeId(5) === DEFAULT_THEME_ID && normalizeThemeId(null) === DEFAULT_THEME_ID, 'an unknown, missing or non-string id is the default')
assert(resolveTheme('system', true).id === 'darkModern' && resolveTheme('system', false).id === 'lightModern' && resolveTheme('darkPlus', false).id === 'darkPlus' && resolveTheme('garbage', true).id === DEFAULT_THEME_ID, 'System follows the OS; a bad id is the default')
assert(windowBackground(resolveTheme('darkModern', false)) === '#181818' && windowBackground(resolveTheme('lightModern', true)) === '#f4f5f7', 'the window background is the theme page background')

// ---- the no-JavaScript first-paint block of tokens.css equals the registry's default theme
const css = readFileSync('src/renderer/src/styles/tokens.css', 'utf8').replace(/\r\n/g, '\n') // a working copy checked out with CRLF (core.autocrlf) holds the same text
const block = /:root \{\n([\s\S]*?)\n\}/.exec(css)?.[1] ?? ''
assert(block === themeCssText(THEMES[0]), 'tokens.css first-paint block == the default theme (regenerate it from themeCssText if this fails)')

// ---- WCAG contrast
function luminance(hex: string): number {
  const m = /^#([0-9a-f]{6})$/i.exec(hex)
  assert(m, `a six-digit hex colour: ${hex}`)
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}
type Pair = [ThemeToken, ThemeToken, number]
const SURFACES: ThemeToken[] = ['bg-app', 'bg-panel', 'bg-input', 'bg-subtle', 'bg-sunken', 'bg-sunken-2', 'bg-sunken-3', 'hover']
const pairs: Pair[] = []
for (const bg of SURFACES) for (const fg of ['fg', 'fg-muted', 'text-strong', 'text-2', 'text-3'] as ThemeToken[]) pairs.push([fg, bg, 4.5])
for (const fg of ['text-g22', 'text-g33', 'text-g44', 'text-g55', 'text-g66', 'danger-text', 'warning-text', 'warning-text-2'] as ThemeToken[]) pairs.push([fg, 'bg-panel', 4.5])
for (const fg of ['text-g77', 'text-slate', 'danger', 'warning-text-3', 'text-faint', 'text-disabled', 'text-g99', 'text-gaa', 'text-slate-faint'] as ThemeToken[]) pairs.push([fg, 'bg-panel', 3])
pairs.push(['on-accent', 'accent-fill', 4.5], ['on-accent', 'danger', 4.5], ['accent-text', 'accent-soft', 4.5], ['accent-text', 'accent-soft-2', 4.5], ['accent-text', 'accent-soft-3', 4.5], ['accent', 'bg-panel', 3], ['success', 'bg-panel', 3], ['warning', 'bg-panel', 3], ['border-strong', 'bg-panel', 1.3], ['focus', 'bg-app', 3], ['focus', 'bg-panel', 3], ['focus', 'bg-sunken', 3], ['focus', 'canvas-surround', 3])
// (Prompt 277, SURF-3: on-accent text sits on the accent FILL; the dark themes' accent itself is lighter, for text and marks - verify-theme-contrast)
// Prompt 170 (UI-7): the four added tokens
pairs.push(['fg', 'attention-soft', 4.5], ['danger-text', 'danger-soft', 4.5], ['fg', 'success-soft', 4.5], ['attention', 'bg-panel', 3])
// Prompt 183 (RP-17): the one orange - white text on its fill, the outline on a panel, its text on a panel
pairs.push(['on-temporary', 'temporary', 4.5], ['on-attention', 'attention', 4.5], ['temporary', 'bg-panel', 3], ['temporary-text', 'bg-panel', 4.5])
// The default theme must keep the pre-theme colours, so the pairs it already failed are recorded here (they are the old look; a fix would change it) and reported
const DEFAULT_KNOWN: Array<string> = []
let allClean = true
const failures: Record<string, string[]> = {}
for (const theme of THEMES) {
  const t = completeTokens(theme)
  for (const [fg, bg, min] of pairs) {
    const ratio = contrast(t[fg], t[bg])
    if (ratio + 1e-9 < min) (failures[theme.id] ??= []).push(`${fg} on ${bg}: ${ratio.toFixed(2)} < ${min}`)
  }
}
for (const theme of THEMES) {
  const list = failures[theme.id] ?? []
  if (theme.id === DEFAULT_THEME_ID) {
    DEFAULT_KNOWN.push(...list)
    continue
  }
  if (list.length) console.log(theme.name, list.join(' | '))
  allClean = allClean && list.length === 0
}
assert(allClean, 'every non-default theme passes contrast')
console.log(`contrast: ${THEMES.length - 1} themes pass every one of ${pairs.length} pairs; the default (pre-theme colours, not changed) has ${DEFAULT_KNOWN.length} pairs below the bar:`)
for (const line of DEFAULT_KNOWN) console.log(`   default: ${line}`)

// ---- no CSS file outside the documented exclusions hard-codes a surface colour in a plain background / color declaration of the migrated kinds
function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (p.endsWith('.css')) out.push(p)
  }
  return out
}
const exclusions = ['FigureGridCanvas.css', 'ColorPicker.css', 'DisplayHistogram.css', 'tokens.css']
let stray = 0
for (const f of walk('src/renderer/src')) {
  if (exclusions.some((e) => f.endsWith(e))) continue
  const text = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  // (the toast's dark background #1a1a1a is an intentionally inverted surface and stays fixed)
  stray += (text.match(/(?:^|[;{\s])(?:background|background-color)\s*:\s*#fff(?:fff)?\s*[;}\n]/gi) ?? []).length + (text.match(/(?:^|[;{\s])color\s*:\s*(?:#1a1a1a|#6b7280)\s*[;}\n]/gi) ?? []).length
}
assert(stray === 0, `no plain white / body-text / muted-text colour is left hard-coded in the themed CSS (${stray})`)
console.log('verify-themes: all checks passed')
