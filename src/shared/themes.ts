// TH-1 / TH-2 / TH-3 (Prompt 149) - the ONE registry of app themes. Every theme is a plain data object `{ id, name, type, tokens }`; the Theme list in Settings > Appearance, the CSS variables
// applied to the page, the persisted `theme` setting, the window background / title-bar colour and the contrast test are ALL driven from `THEMES` below.
//
//   TO ADD A THEME: add ONE entry to `THEMES` (this file, nothing else). Worked example - a partial theme (tokens it leaves out fall back to the built-in theme of the same `type`):
//     {
//       id: 'nordic',
//       name: 'Nordic',
//       type: 'dark',
//       tokens: { 'bg-app': '#2e3440', 'bg-panel': '#3b4252', fg: '#eceff4', 'fg-muted': '#aeb7c6', accent: '#88c0d0', 'on-accent': '#2e3440' }
//     }
//
// What is themed: the APP CHROME only (panels, lists, toolbars, dialogs, menus, tooltips, form controls). What is NEVER themed (TH-3): figure canvases and their paper, exports, image pixels,
// the display histogram's data colours, chart colours inside figures, colour-picker swatches. Only `canvas-surround` (the area around an image or figure) follows a theme.
//
// Token reference - every token a theme supplies. CSS variable name = `--bs-<token>`. The `Light Modern` values were the colours the app used before themes existed; Prompt 277
// (SURF-1..SURF-5) layered the surfaces, put the greys on one scale and raised every text pair to 4.5:1.
export const GRAY_STEPS = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900'] as const
export type GrayStep = (typeof GRAY_STEPS)[number]
export const THEME_TOKEN_NAMES = [
  // surfaces
  'bg-app', // the page behind everything
  'bg-panel', // panes, lists, cards, dialogs, menus, popups
  'bg-raised', // reserved: surfaces raised above a panel (same as panel in the default look)
  'bg-input', // text fields and selects
  'bg-subtle', // very light wells / disabled fields
  'bg-sunken', // header strips, table headers, tinted wells
  'bg-sunken-2', // slightly different tinted wells (toolbars, sidebars)
  'bg-sunken-3', // cool tinted wells
  'bg-muted', // track / divider-like fills, inactive chips
  'bg-muted-2', // pressed / hover neutral
  'hover', // row and button hover
  'canvas-surround', // the area around an image or figure
  // borders
  'border', // hairlines and dividers
  'border-strong', // control outlines
  // text
  'fg', // body text (named `fg`, not `text`: the legacy `var(--bs-text)` uses in the CSS were undefined and inherited, and must keep doing so)
  'text-strong', // headings / emphasis
  'text-2', // secondary text (dark grey); CS-2 (Prompt 314): an alias of gray-700
  'text-3', // secondary text (mid grey); CS-2 (Prompt 314): an alias of gray-600
  'fg-muted', // muted text (see `fg`)
  'text-muted', // D-5 (Prompt 282): the name 38 older rules use; an alias of the secondary text token `fg-muted` (the same step in every theme)
  'text-faint', // fainter labels
  'text-disabled', // disabled text and placeholder
  'text-g22', // legacy grey kept value-for-value so the default look is unchanged; the other themes retune it
  'text-g33', // legacy grey kept value-for-value so the default look is unchanged; the other themes retune it
  'text-g44', // legacy grey kept value-for-value so the default look is unchanged; the other themes retune it
  'text-g55', // legacy grey kept value-for-value so the default look is unchanged; the other themes retune it
  'text-g66', // legacy grey kept value-for-value so the default look is unchanged; the other themes retune it
  'text-g77', // legacy grey kept value-for-value so the default look is unchanged; the other themes retune it
  'text-g99', // legacy grey kept value-for-value so the default look is unchanged; the other themes retune it
  'text-gaa', // legacy grey kept value-for-value so the default look is unchanged; the other themes retune it
  'text-slate', // legacy grey kept value-for-value so the default look is unchanged; the other themes retune it
  'text-slate-faint', // legacy grey kept value-for-value so the default look is unchanged; the other themes retune it
  'on-accent', // text / icons on an accent or status colour
  // accent
  'accent', // primary buttons, links, active state
  'accent-soft', // selected tool / chip background
  'accent-soft-2', // CS-2 (Prompt 314): an ALIAS of accent-soft (ACCENT_ALIASES below); the name stays for old rules
  'accent-soft-3', // faint accent wash: a drop target, a crop pointed at but not selected (its own step on purpose: lighter than the selected accent-soft)
  'accent-text', // text on a soft accent background
  'accent-border', // border of a soft accent state
  'accent-border-2', // CS-2 (Prompt 314): an ALIAS of accent-border
  'selection', // translucent selection fill
  'focus', // keyboard focus ring
  // status
  'danger', // errors, destructive
  'danger-text', // error text
  'warning', // warnings, unsaved dot
  'warning-text', // warning text (dark amber)
  'warning-text-2', // warning text (amber)
  'warning-text-3', // warning text (orange)
  'warning-soft', // warning background
  'success', // success, export
  'success-text', // green text on a panel surface (Verify window `Matches`): at least 4.5:1 in every theme (Prompt 244, Q-6)
  // UI-7 (Prompt 170): the chrome's orange / red / green states that had no token
  'attention', // orange outline / marker: a replace target, an orphaned crop, an adjusted value
  'attention-soft', // warm wash behind a notice or a replace target
  'danger-soft', // red wash behind an error badge
  'success-soft', // green wash behind a valid drop target
  // Prompt 183 (RP-17): ONE orange for ONE meaning - temporary, nothing is saved (the review pill, Quantify's outline in a package)
  'temporary', // the fill / outline (white text on it keeps 4.5:1 in every theme)
  'temporary-text', // orange text on a panel surface (lighter in the dark themes)
  'on-temporary', // text on the filled orange
  // Prompt 196 (RP-24): the text on the exploring pill's orange fill (--bs-attention); darkest per theme, at least 4.5:1 on that theme's attention colour
  'on-attention', // near-black text on the attention orange
  // SURF-3 (Prompt 277): the fill of an accent-filled control (white `on-accent` text on it keeps 4.5:1). In the light themes it equals `accent`; in the dark themes `accent` is
  // lightened for text and marks on a row (4.5:1, answers C-3) and the fill keeps the deeper blue
  'accent-fill',
  // SURF-4 (Prompt 277): the only two shadows (and none): menus, popovers, dialogs and floating panels; a dragged item (Prompt 280)
  'shadow-raised',
  'shadow-lift',
  // SURF-2 (Prompt 277): ONE neutral scale per theme, from the page side (50) to the text side (900): in the light themes 50 is the lightest, in the dark themes the darkest,
  // so a step means the same job in every theme. The ad-hoc greys above are aliases of a step (GRAY_ALIASES below).
  ...GRAY_STEPS.map((s) => `gray-${s}` as const),
  // CS-1 (Prompt 314, spec Rev 341): the brand and the illustration bands (docs/design/colours.md). The logo square keeps its navy in every theme (its edge shows it on dark);
  // `band` (magenta) is for illustrations, the open tab's icon bands and the logo's one accent band, never for state; the Clipping magenta stays `--bs-saturation`.
  'brand-navy', // the logo square, the wordmark and the welcome title in the LIGHT themes (dark themes: the wordmark and title are `text-strong`)
  'brand-navy-edge', // the logo's 1 px inner edge (3:1 on the dark surfaces)
  'brand-blue', // an ALIAS of `accent` (primary buttons, links, focus, selection)
  'band', // magenta demonstration band
  'band-soft', // periwinkle band
  'band-pale', // pale periwinkle: back cards, soft panels (a fill, not a mark)
  'band-grey', // grey band
  'band-grey-soft', // light grey band (decorative; always next to a 3:1 band)
  // TB2-1 (Prompt 320, spec Rev 343): the top bar as folder tabs. The strip behind the tabs and the right group, and the ONE outline that runs around the open tab and on
  // along the top edge of the page (the open tab has the page colour, `bg-panel`). Closed tab text is `fg-muted` on the strip (at least 4.5:1, verify-visual-topbar-redesign).
  'topbar-strip', // the top bar's background (the mock: #eef1f6 light, #1b2130 dark)
  'topbar-edge' // the open tab's outline and the page's top edge (a line, not text)
] as const

export type ThemeToken = (typeof THEME_TOKEN_NAMES)[number]
export type ThemeType = 'dark' | 'light'
export interface ThemeDefinition {
  id: string
  name: string
  type: ThemeType
  tokens: Partial<Record<ThemeToken, string>>
}

// SURF-2 (Prompt 277): the neutral scale of each theme, steps 50 .. 900 from the page side to the text side. Light Modern is the cool grey of the default look (gray-100 = the
// app background #f4f5f7, gray-500 darkened from #6b7280 to #646b78 so muted text keeps 4.5:1 on a hovered row); Dark Modern and Dark+ run from the page (50) to the
// brightest text (900); Light+ is neutral like VS Code's.
type GrayScale = Readonly<Record<GrayStep, string>>
const scale = (values: readonly string[]): GrayScale => Object.fromEntries(GRAY_STEPS.map((s, i) => [s, values[i]])) as GrayScale
const LIGHT_MODERN_GRAYS = scale(['#f9fafb', '#f4f5f7', '#e5e7eb', '#d1d5db', '#8a919d', '#646b78', '#4b5563', '#374151', '#1f2937', '#111827'])
const DARK_MODERN_GRAYS = scale(['#181818', '#1f1f1f', '#2b2b2b', '#3c3c3c', '#808080', '#9d9d9d', '#b4b4b4', '#cccccc', '#dcdcdc', '#f0f0f0'])
const LIGHT_PLUS_GRAYS = scale(['#f8f8f8', '#f3f3f3', '#e8e8e8', '#d4d4d4', '#8a8a8a', '#666666', '#555555', '#444444', '#333333', '#1e1e1e'])
const DARK_PLUS_GRAYS = scale(['#1e1e1e', '#252526', '#2d2d30', '#3e3e42', '#8a8a8a', '#969696', '#b0b0b0', '#c8c8c8', '#d4d4d4', '#e8e8e8'])

// SURF-2: the alias map. Every ad-hoc grey token keeps its name and takes the step of its theme's scale nearest to its old value (CIE lightness); a step marked `+` was moved
// toward the text side because the nearest one fell below 4.5:1 as text (SURF-5). `bg-app` and `fg-muted` are on the scale too (SURF-1: the page one step below the panels).
// The ad-hoc names stay so no CSS rule had to change; new CSS uses `--bs-gray-<step>` or a role token.
type GrayAlias = 'text-2' | 'text-3' | 'bg-app' | 'bg-subtle' | 'bg-sunken-2' | 'bg-sunken-3' | 'bg-muted-2' | 'fg-muted' | 'text-muted' | 'text-faint' | 'text-disabled' | 'text-g22' | 'text-g33' | 'text-g44' | 'text-g55' | 'text-g66' | 'text-g77' | 'text-g99' | 'text-gaa' | 'text-slate' | 'text-slate-faint'
export const GRAY_ALIASES: Readonly<Record<string, Readonly<Record<GrayAlias, GrayStep>>>> = {
  // prettier-ignore
  lightModern: { 'text-2': '700', 'text-3': '600', 'bg-app': '100', 'bg-subtle': '50', 'bg-sunken-2': '100', 'bg-sunken-3': '50', 'bg-muted-2': '100', 'fg-muted': '500', 'text-muted': '500', 'text-faint': '500' /* + */, 'text-disabled': '400', 'text-g22': '800', 'text-g33': '800', 'text-g44': '700', 'text-g55': '600', 'text-g66': '500', 'text-g77': '500', 'text-g99': '500' /* + */, 'text-gaa': '500' /* + */, 'text-slate': '600', 'text-slate-faint': '500' /* + */ },
  // prettier-ignore
  darkModern: { 'text-2': '700', 'text-3': '600', 'bg-app': '50', 'bg-subtle': '200', 'bg-sunken-2': '100', 'bg-sunken-3': '100', 'bg-muted-2': '200', 'fg-muted': '500', 'text-muted': '500', 'text-faint': '500', 'text-disabled': '400', 'text-g22': '900', 'text-g33': '800', 'text-g44': '700', 'text-g55': '600', 'text-g66': '500', 'text-g77': '500', 'text-g99': '500', 'text-gaa': '500' /* + */, 'text-slate': '600', 'text-slate-faint': '500' },
  // prettier-ignore
  lightPlus: { 'text-2': '700', 'text-3': '600', 'bg-app': '100', 'bg-subtle': '50', 'bg-sunken-2': '100', 'bg-sunken-3': '50', 'bg-muted-2': '200', 'fg-muted': '500', 'text-muted': '500', 'text-faint': '500', 'text-disabled': '400', 'text-g22': '900', 'text-g33': '800', 'text-g44': '700', 'text-g55': '600', 'text-g66': '500', 'text-g77': '500', 'text-g99': '500' /* + */, 'text-gaa': '500' /* + */, 'text-slate': '600', 'text-slate-faint': '500' /* + */ },
  // prettier-ignore
  darkPlus: { 'text-2': '700', 'text-3': '600', 'bg-app': '50', 'bg-subtle': '200', 'bg-sunken-2': '50', 'bg-sunken-3': '50', 'bg-muted-2': '300', 'fg-muted': '600', 'text-muted': '600', 'text-faint': '500', 'text-disabled': '400', 'text-g22': '900', 'text-g33': '800', 'text-g44': '700', 'text-g55': '600', 'text-g66': '600', 'text-g77': '500', 'text-g99': '500' /* + */, 'text-gaa': '500' /* + */, 'text-slate': '600', 'text-slate-faint': '500' }
}

// CS-2 (Prompt 314): ONE blue family - accent, accent-fill, accent-soft, accent-soft-3 (the faint step), accent-text, accent-border. The near-duplicates are aliases of it
// in every theme (the same value, so old rules keep working); `brand-blue` is the accent itself.
type AccentAlias = 'accent-soft-2' | 'accent-border-2' | 'brand-blue'
export const ACCENT_FAMILY = ['accent', 'accent-fill', 'accent-soft', 'accent-soft-3', 'accent-text', 'accent-border'] as const
export const ACCENT_ALIASES: Readonly<Record<AccentAlias, (typeof ACCENT_FAMILY)[number]>> = { 'accent-soft-2': 'accent-soft', 'accent-border-2': 'accent-border', 'brand-blue': 'accent' }

// CS-1 (Prompt 314): the brand and band colours. The light values are the contract's (spec Rev 341), the same in both light themes; in the dark themes a mark is lighter so it
// keeps 3:1 on the dark surfaces (the mock's dark tab bar is #1b2130) and `band-pale` becomes a deep periwinkle fill. The logo square stays #1e3a8a in every theme.
type BrandToken = 'brand-navy' | 'brand-navy-edge' | 'band' | 'band-soft' | 'band-pale' | 'band-grey' | 'band-grey-soft'
export const LIGHT_BRAND: Readonly<Record<BrandToken, string>> = { 'brand-navy': '#1e3a8a', 'brand-navy-edge': '#3b5bdb', band: '#c71585', 'band-soft': '#8fb4ff', 'band-pale': '#dbe5ff', 'band-grey': '#5b6472', 'band-grey-soft': '#a7b0bf' }
export const DARK_BRAND: Readonly<Record<BrandToken, string>> = { 'brand-navy': '#1e3a8a', 'brand-navy-edge': '#5c7cfa', band: '#e8509f', 'band-soft': '#8fb4ff', 'band-pale': '#263152', 'band-grey': '#8a93a3', 'band-grey-soft': '#6e7787' }

// A theme's full token set: its own values, the brand colours, the scale as `gray-<step>`, and every alias resolved to its step's / family member's colour (CSS gets the colour,
// so a computed style reads the same).
function onScale(id: string, grays: GrayScale, own: Omit<Record<ThemeToken, string>, GrayAlias | AccentAlias | BrandToken | `gray-${GrayStep}`>, brand: Readonly<Record<BrandToken, string>>): Record<ThemeToken, string> {
  const out = { ...own, ...brand } as Record<ThemeToken, string>
  for (const s of GRAY_STEPS) out[`gray-${s}`] = grays[s]
  for (const [token, step] of Object.entries(GRAY_ALIASES[id])) out[token as GrayAlias] = grays[step]
  for (const [token, target] of Object.entries(ACCENT_ALIASES)) out[token as AccentAlias] = out[target]
  return out
}

const LIGHT_SHADOWS = { 'shadow-raised': '0 4px 12px rgba(15, 23, 42, 0.12), 0 1px 3px rgba(15, 23, 42, 0.08)', 'shadow-lift': '0 12px 28px rgba(15, 23, 42, 0.2), 0 2px 6px rgba(15, 23, 42, 0.12)' }
const DARK_SHADOWS = { 'shadow-raised': '0 4px 14px rgba(0, 0, 0, 0.45), 0 1px 3px rgba(0, 0, 0, 0.35)', 'shadow-lift': '0 14px 32px rgba(0, 0, 0, 0.55), 0 2px 6px rgba(0, 0, 0, 0.4)' }

// The built-in themes. `lightModern` is the default.
const LIGHT_MODERN = onScale('lightModern', LIGHT_MODERN_GRAYS, {
  'bg-panel': '#ffffff',
  'bg-raised': '#ffffff',
  'bg-input': '#ffffff',
  'bg-sunken': '#f3f4f6',
  'bg-muted': '#e5e7eb',
  hover: '#f0f0f0',
  'canvas-surround': '#f4f5f7', // SURF-1 (Prompt 277): the work area is the page layer, as in the other three themes
  border: '#e0e0e0',
  'border-strong': '#c7ccd4',
  fg: '#1a1a1a',
  'text-strong': '#111827',
  'on-accent': '#ffffff',
  accent: '#2563eb',
  'accent-fill': '#2563eb',
  'accent-soft': '#dbeafe',
  'accent-soft-3': '#eff6ff',
  'accent-text': '#1e3a8a',
  'accent-border': '#93c5fd',
  selection: 'rgba(37, 99, 235, 0.16)',
  focus: '#2563eb',
  danger: '#dc2626',
  'danger-text': '#b91c1c',
  warning: '#d97706',
  'warning-text': '#92400e',
  'warning-text-2': '#a84e08',
  'warning-text-3': '#a84e08',
  'warning-soft': '#fde68a',
  success: '#16a34a',
  'success-text': '#137339',
  attention: '#ea580c',
  'attention-soft': '#fff7ed',
  'danger-soft': '#fee2e2',
  'success-soft': '#f0fdf4',
  temporary: '#c8450d',
  'temporary-text': '#b73d0a',
  'on-temporary': '#ffffff',
  'on-attention': '#1a1a1a',
  'topbar-strip': '#eef1f6',
  'topbar-edge': '#a9b2c1',
  ...LIGHT_SHADOWS
}, LIGHT_BRAND)

const DARK_MODERN = onScale('darkModern', DARK_MODERN_GRAYS, {
  'bg-panel': '#1f1f1f',
  'bg-raised': '#2b2b2b',
  'bg-input': '#313131',
  'bg-sunken': '#181818',
  'bg-muted': '#3a3a3a',
  hover: '#2a2d2e',
  'canvas-surround': '#181818',
  border: '#3c3c3c',
  'border-strong': '#4b4b4b',
  fg: '#cccccc',
  'text-strong': '#ffffff',
  'on-accent': '#ffffff',
  accent: '#3b9cf0',
  'accent-fill': '#0078d4',
  'accent-soft': '#04395e',
  'accent-soft-3': '#0a2538',
  'accent-text': '#9cdcfe',
  'accent-border': '#0e639c',
  selection: 'rgba(0, 120, 212, 0.3)',
  focus: '#3794ff',
  danger: '#c72e2e',
  'danger-text': '#f48771',
  warning: '#cca700',
  'warning-text': '#e2c08d',
  'warning-text-2': '#cca700',
  'warning-text-3': '#d7ba7d',
  'warning-soft': '#4d3b00',
  success: '#2ea043',
  'success-text': '#3fb950',
  attention: '#f0883e',
  'attention-soft': '#3a2614',
  'danger-soft': '#4b1c1c',
  'success-soft': '#16301d',
  temporary: '#c8450d',
  'temporary-text': '#fb923c',
  'on-temporary': '#ffffff',
  'on-attention': '#1a1a1a',
  'topbar-strip': '#1b2130',
  'topbar-edge': '#5b6a87',
  ...DARK_SHADOWS
}, DARK_BRAND)

const DARK_PLUS = onScale('darkPlus', DARK_PLUS_GRAYS, {
  'bg-panel': '#252526',
  'bg-raised': '#2d2d30',
  'bg-input': '#3c3c3c',
  'bg-sunken': '#1e1e1e',
  'bg-muted': '#3e3e42',
  hover: '#2a2d2e',
  'canvas-surround': '#1e1e1e',
  border: '#3e3e42',
  'border-strong': '#555558',
  fg: '#d4d4d4',
  'text-strong': '#ffffff',
  'on-accent': '#ffffff',
  accent: '#44a0e8',
  'accent-fill': '#1a7ac4',
  'accent-soft': '#094771',
  'accent-soft-3': '#0b2f4a',
  'accent-text': '#9cdcfe',
  'accent-border': '#1177bb',
  selection: 'rgba(38, 79, 120, 0.75)',
  focus: '#3794ff',
  danger: '#cf3b34',
  'danger-text': '#f48771',
  warning: '#cca700',
  'warning-text': '#dcdcaa',
  'warning-text-2': '#cca700',
  'warning-text-3': '#ce9178',
  'warning-soft': '#4d3b00',
  success: '#369432',
  'success-text': '#4cb848',
  attention: '#f0883e',
  'attention-soft': '#3a2614',
  'danger-soft': '#4b1c1c',
  'success-soft': '#16301d',
  temporary: '#c8450d',
  'temporary-text': '#fb923c',
  'on-temporary': '#ffffff',
  'on-attention': '#1a1a1a',
  'topbar-strip': '#1e1e1e',
  'topbar-edge': '#5a5a5e',
  ...DARK_SHADOWS
}, DARK_BRAND)

const LIGHT_PLUS = onScale('lightPlus', LIGHT_PLUS_GRAYS, {
  'bg-panel': '#ffffff',
  'bg-raised': '#ffffff',
  'bg-input': '#ffffff',
  'bg-sunken': '#f3f3f3',
  'bg-muted': '#e4e6f1',
  hover: '#e8e8e8',
  'canvas-surround': '#f3f3f3',
  border: '#d4d4d4',
  'border-strong': '#c8c8c8',
  fg: '#333333',
  'text-strong': '#000000',
  'on-accent': '#ffffff',
  accent: '#006ab1',
  'accent-fill': '#007acc',
  'accent-soft': '#cfe5f6',
  'accent-soft-3': '#f0f7fc',
  'accent-text': '#0b4f7a',
  'accent-border': '#7fbbe3',
  selection: 'rgba(0, 122, 204, 0.18)',
  focus: '#0078c8',
  danger: '#e51400',
  'danger-text': '#a31515',
  warning: '#bf8803',
  'warning-text': '#7a5200',
  'warning-text-2': '#8a5a00',
  'warning-text-3': '#8a5a00',
  'warning-soft': '#f2e3a8',
  success: '#388a34',
  'success-text': '#27702b',
  attention: '#c45508',
  'attention-soft': '#fdf0e2',
  'danger-soft': '#fbe3e3',
  'success-soft': '#e9f6e9',
  temporary: '#c8450d',
  'temporary-text': '#b73d0a',
  'on-temporary': '#ffffff',
  'on-attention': '#000000',
  'topbar-strip': '#e8e8e8',
  'topbar-edge': '#b4b4b4',
  ...LIGHT_SHADOWS
}, LIGHT_BRAND)

export const DEFAULT_THEME_ID = 'lightModern'
export const SYSTEM_THEME_ID = 'system'

export const THEMES: readonly ThemeDefinition[] = [
  { id: 'lightModern', name: 'Light Modern', type: 'light', tokens: LIGHT_MODERN },
  { id: 'darkModern', name: 'Dark Modern', type: 'dark', tokens: DARK_MODERN },
  { id: 'lightPlus', name: 'Light+', type: 'light', tokens: LIGHT_PLUS },
  { id: 'darkPlus', name: 'Dark+', type: 'dark', tokens: DARK_PLUS }
]

// The theme list as Settings shows it: the registry plus `System` (follows the OS light / dark setting).
export const THEME_CHOICES: ReadonlyArray<{ id: string; name: string }> = [...THEMES.map((t) => ({ id: t.id, name: t.name })), { id: SYSTEM_THEME_ID, name: 'System' }]

// The built-in theme a partial theme falls back to: the first registry theme of the same type (Light Modern / Dark Modern).
const BUILT_IN_FALLBACK: Record<ThemeType, string> = { light: 'lightModern', dark: 'darkModern' }
export function fallbackThemeFor(type: ThemeType): ThemeDefinition {
  return THEMES.find((t) => t.id === BUILT_IN_FALLBACK[type]) as ThemeDefinition
}

// A persisted value: anything unknown, missing or non-string means the default theme; `system` is kept as is.
export function normalizeThemeId(value: unknown): string {
  if (value === SYSTEM_THEME_ID) return SYSTEM_THEME_ID
  return typeof value === 'string' && THEMES.some((t) => t.id === value) ? value : DEFAULT_THEME_ID
}

// The theme to APPLY for a persisted id: `system` picks Dark Modern or Light Modern from the OS setting.
export function resolveTheme(id: string, osPrefersDark: boolean): ThemeDefinition {
  const normalized = normalizeThemeId(id)
  if (normalized === SYSTEM_THEME_ID) return THEMES.find((t) => t.id === (osPrefersDark ? 'darkModern' : 'lightModern')) as ThemeDefinition
  return THEMES.find((t) => t.id === normalized) as ThemeDefinition
}

// Every token of a theme: its own, with a missing one filled from the built-in theme of the same type (so a partial future theme still renders).
export function completeTokens(theme: ThemeDefinition): Record<ThemeToken, string> {
  const fallback = fallbackThemeFor(theme.type).tokens
  const out = {} as Record<ThemeToken, string>
  for (const name of THEME_TOKEN_NAMES) out[name] = theme.tokens[name] ?? fallback[name] ?? LIGHT_MODERN[name]
  return out
}

// The `:root` declarations of a theme, e.g. `--bs-bg-app: #ffffff;` (tokens.css carries the default's block as the no-JavaScript first paint; a test keeps them equal).
export function themeCssText(theme: ThemeDefinition): string {
  const tokens = completeTokens(theme)
  return THEME_TOKEN_NAMES.map((name) => `  --bs-${name}: ${tokens[name]};`).join('\n')
}

// The window background / title-bar colour of a theme (the page background).
export function windowBackground(theme: ThemeDefinition): string {
  return completeTokens(theme)['bg-app']
}
