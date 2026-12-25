# Colours

BlotStudio has one colour scheme. Every colour of the app chrome is a token in `src/shared/themes.ts`; `src/renderer/src/styles/tokens.css` carries the default theme as the first paint and is generated from it (`verify-themes` keeps them equal). No renderer CSS holds a raw colour (`verify-no-raw-colours`). New CSS uses the tokens below, never a hex value.

## Meanings (fixed)

- Orange (`--bs-temporary`) means temporary, nothing is saved; red (`--bs-danger`) means danger; green (`--bs-success`) means success or export.
- Magenta `--bs-band` is for illustrations and the open tab's icon only; `--bs-saturation` (#c000c0 / #ff5cff) is the Clipping colour on images and stays a different magenta.
- Figures, exports and image pixels never follow the theme: they keep their own colours in every theme.

## Palette

Light = Light Modern, dark = Dark Modern (the default pair). Light+ and Dark+ keep their own VS Code blues and greys; the brand and band tokens are the same in both light themes and in both dark themes. The grey ramp is `--bs-gray-50` .. `--bs-gray-900` (50 = the page side, 900 = the text side, in every theme); the older grey names are aliases of a step (`GRAY_ALIASES`).

| token | light | dark | use |
|---|---|---|---|
| `--bs-brand-navy` | #1e3a8a | #1e3a8a | the logo square, the wordmark and the welcome title in the light themes (the logo keeps this navy in every theme; dark themes write the wordmark and title in `--bs-text-strong`) |
| `--bs-brand-navy-edge` | #3b5bdb | #5c7cfa | the logo square's 1 px inner edge (it carries the 3:1 outline on dark surfaces) |
| `--bs-brand-blue` | #2563eb | #3b9cf0 | an alias of `--bs-accent`: primary buttons, links, focus, selection |
| `--bs-band` | #c71585 | #e8509f | magenta demonstration bands in illustrations, the open tab's icon bands, the logo's one accent band. Never for state or warnings |
| `--bs-band-soft` | #8fb4ff | #8fb4ff | periwinkle illustration bands |
| `--bs-band-pale` | #dbe5ff | #263152 | pale periwinkle: back cards and soft panels behind an illustration (a fill, not a mark) |
| `--bs-band-grey` | #5b6472 | #8a93a3 | grey illustration bands |
| `--bs-band-grey-soft` | #a7b0bf | #6e7787 | light grey illustration bands (decorative, always beside a 3:1 band) |
| `--bs-topbar-strip` | #eef1f6 | #1b2130 | the top bar's strip behind the tabs and the right group (Light+ #e8e8e8, Dark+ #1e1e1e) |
| `--bs-topbar-edge` | #a9b2c1 | #5b6a87 | the one outline around the open tab and along the page's top edge, and the top bar's dividers (a line; Light+ #b4b4b4, Dark+ #5a5a5e) |
| `--bs-accent` | #2563eb | #3b9cf0 | the blue: marks, links, active state (lighter in the dark themes, for 4.5:1 text on rows) |
| `--bs-accent-fill` | #2563eb | #0078d4 | the fill of a primary / accent-filled control (white text on it) |
| `--bs-accent-soft` | #dbeafe | #04395e | selected / on toggle background (`accent-soft-2` is its alias) |
| `--bs-accent-soft-3` | #eff6ff | #0a2538 | the faint wash: a drop target, a crop pointed at but not selected (its own step: lighter than selected on purpose) |
| `--bs-accent-text` | #1e3a8a | #9cdcfe | text on a soft accent background |
| `--bs-accent-border` | #93c5fd | #0e639c | the border of a soft accent state (`accent-border-2` is its alias) |
| `--bs-focus` | #2563eb | #3794ff | the keyboard focus ring |
| `--bs-temporary` | #c8450d | #c8450d | orange: temporary, nothing is saved (the review pill, Quantify in a package). Nothing new |
| `--bs-danger` | #dc2626 | #c72e2e | red: errors, destructive actions |
| `--bs-success` | #16a34a | #2ea043 | green: success, export |
| `--bs-fg-muted` | #646b78 | #9d9d9d | secondary text: the ONE grey for it (`text-muted`, `text-faint`, `text-g66/77/99/aa`, `text-slate-faint` resolve to a ramp step; CSS now names `fg-muted`) |
| `--bs-text-2` | #374151 | #cccccc | dark secondary text = `gray-700` (`text-g44` swept to it) |
| `--bs-text-3` | #4b5563 | #b4b4b4 | mid secondary text = `gray-600` (`text-g55`, `text-slate` swept to it) |

The grey ramp, light / dark:

| token | light | dark | use |
|---|---|---|---|
| `--bs-gray-50` | #f9fafb | #181818 | subtle wells (light-theme role; the dark themes use the same step for the same job) |
| `--bs-gray-100` | #f4f5f7 | #1f1f1f | the page (`bg-app`) (light-theme role; the dark themes use the same step for the same job) |
| `--bs-gray-200` | #e5e7eb | #2b2b2b | muted fills (light-theme role; the dark themes use the same step for the same job) |
| `--bs-gray-300` | #d1d5db | #3c3c3c | strong hairlines (light-theme role; the dark themes use the same step for the same job) |
| `--bs-gray-400` | #8a919d | #808080 | disabled text, placeholders (light-theme role; the dark themes use the same step for the same job) |
| `--bs-gray-500` | #646b78 | #9d9d9d | secondary text (`fg-muted`) (light-theme role; the dark themes use the same step for the same job) |
| `--bs-gray-600` | #4b5563 | #b4b4b4 | mid text (`text-3`) (light-theme role; the dark themes use the same step for the same job) |
| `--bs-gray-700` | #374151 | #cccccc | dark text (`text-2`) (light-theme role; the dark themes use the same step for the same job) |
| `--bs-gray-800` | #1f2937 | #dcdcdc | near-body text (light-theme role; the dark themes use the same step for the same job) |
| `--bs-gray-900` | #111827 | #f0f0f0 | strongest text (light-theme role; the dark themes use the same step for the same job) |

## Contrast pairs checked

`verify-colour-scheme` checks every pair below in all four themes: text at least 4.5:1, graphics at least 3:1. `title-ink` is `--bs-brand-navy` in the light themes and `--bs-text-strong` in the dark ones; `logo-edge` is the navy square itself in the light themes and its edge `--bs-brand-navy-edge` in the dark ones.

| fg | bg | min | Light Modern | Dark Modern | Light+ | Dark+ |
|---|---|---|---|---|---|---|
| title-ink | bg-app | 4.5 | 9.50 | 17.76 | 9.33 | 16.67 |
| title-ink | bg-panel | 4.5 | 10.36 | 16.48 | 10.36 | 15.31 |
| title-ink | bg-sunken | 4.5 | 9.41 | 17.76 | 9.33 | 16.67 |
| fg-muted | bg-app | 4.5 | 4.92 | 6.55 | 5.17 | 7.69 |
| fg-muted | bg-panel | 4.5 | 5.36 | 6.08 | 5.74 | 7.06 |
| fg-muted | bg-sunken | 4.5 | 4.87 | 6.55 | 5.17 | 7.69 |
| fg-muted | hover | 4.5 | 4.71 | 5.12 | 4.69 | 6.40 |
| text-2 | bg-panel | 4.5 | 10.31 | 10.26 | 9.74 | 9.15 |
| text-3 | bg-panel | 4.5 | 7.56 | 7.95 | 7.46 | 7.06 |
| accent-text | accent-soft | 4.5 | 8.49 | 8.04 | 6.71 | 6.55 |
| on-accent | accent-fill | 4.5 | 5.17 | 4.53 | 4.51 | 4.54 |
| brand-blue | bg-panel | 3 | 5.17 | 5.65 | 5.68 | 5.43 |
| logo-edge | bg-app | 3 | 9.50 | 4.84 | 9.33 | 4.54 |
| logo-edge | bg-panel | 3 | 10.36 | 4.49 | 10.36 | 4.17 |
| logo-edge | bg-sunken | 3 | 9.41 | 4.84 | 9.33 | 4.54 |
| band | bg-app | 3 | 4.97 | 5.14 | 4.88 | 4.83 |
| band | bg-panel | 3 | 5.42 | 4.77 | 5.42 | 4.43 |
| band | bg-sunken | 3 | 4.93 | 5.14 | 4.88 | 4.83 |
| band | bg-raised | 3 | 5.42 | 4.10 | 5.42 | 3.97 |
| band | hover | 3 | 4.76 | 4.02 | 4.42 | 4.02 |
| band | band-pale | 3 | 4.30 | 3.70 | 4.30 | 3.70 |
| band-grey | bg-app | 3 | 5.48 | 5.74 | 5.39 | 5.38 |
| band-grey | bg-panel | 3 | 5.98 | 5.32 | 5.98 | 4.95 |
| band-grey | bg-sunken | 3 | 5.44 | 5.74 | 5.39 | 5.38 |
| band-grey | bg-raised | 3 | 5.98 | 4.57 | 5.98 | 4.43 |
| fg-muted | topbar-strip | 4.5 | 4.74 | 5.93 | 4.69 | 7.69 |
| text-2 | topbar-strip | 4.5 | 9.10 | 10.01 | 7.95 | 9.96 |

Not a contrast pair (decorative fills, always next to a band that meets 3:1): `--bs-band-soft` #8fb4ff, `--bs-band-pale` #dbe5ff and `--bs-band-grey-soft` #a7b0bf on white are about 2.1:1, 1.3:1 and 2.2:1 in the light themes (the contract's values); in the dark themes `band-soft` and `band-grey-soft` are 3:1 or more on the panels.
