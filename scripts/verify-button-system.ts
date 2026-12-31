// Prompt 278 (spec Rev 328 BTN-1..BTN-4) - one button system. Plain node, reads the source.
//  1. every renderer <button> carries `bs-btn` (drawn as a button, with a variant) or `bs-btn-bare` (drawn as a menu entry, row, tab, segment, swatch, chip,
//     handle or link by its own class);
//  2. no renderer CSS rule for a class worn by a `bs-btn` button sets colour, background, border, radius, height or padding (nor font size / line height,
//     which set the height) outside styles/buttons.css, except the allow-list below (each with its reason);
//  3. buttons.css holds the variants, sizes and states of BTN-1 / BTN-2;
//  4. icon-only squares have an accessible name; at most one `primary` per file unless the file's primaries are on different views (allow-list);
//  5. dialog footers: the primary (or danger) action is the last button of its footer, and `Cancel` just before it (BTN-4).
//   npm run verify -- --lane 278 --only button-system
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const ROOT = join('src', 'renderer', 'src')
let failures = 0
const log: string[] = []
function check(cond: boolean, label: string): void {
  if (!cond) {
    failures++
    log.push(`  FAIL ${label}`)
  }
}
function walk(dir: string, ext: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) walk(p, ext, out)
    else if (p.endsWith(ext)) out.push(p)
  }
  return out
}
const rel = (p: string): string => relative(ROOT, p).replace(/\\/g, '/')

// ---- 1. every <button>
interface Btn { file: string; line: number; tag: string; cls: string; body: string }
const buttons: Btn[] = []
for (const file of walk(ROOT, '.tsx')) {
  const s = readFileSync(file, 'utf8')
  for (const m of s.matchAll(/<button\b/g)) {
    const i = m.index ?? 0
    let depth = 0
    let j = i
    for (; j < s.length; j++) {
      const c = s[j]
      if (c === '{') depth++
      else if (c === '}') depth--
      else if (c === '>' && depth === 0) break
    }
    const tag = s.slice(i, j + 1)
    const end = s.indexOf('</button>', j)
    const cm = tag.match(/className=(\{[^]*?\}(?=\s|\/|>)|'[^']*'|"[^"]*")/)
    buttons.push({ file: rel(file), line: s.slice(0, i).split('\n').length, tag, cls: cm ? cm[1] : '', body: end > 0 ? s.slice(j + 1, end) : '' })
  }
}
check(buttons.length >= 300, `the scan found the renderer's buttons (${buttons.length})`)
let shared = 0
let bare = 0
const btnClasses = new Set<string>()
for (const b of buttons) {
  const isBtn = /(?<![\w-])bs-btn(?![\w-])/.test(b.cls)
  const isBare = /(?<![\w-])bs-btn-bare(?![\w-])/.test(b.cls)
  check(isBtn || isBare, `BTN-3: ${b.file}:${b.line} <button> has no shared class (bs-btn or bs-btn-bare): ${b.cls || '(no className)'}`)
  check(!(isBtn && isBare), `BTN-3: ${b.file}:${b.line} has both bs-btn and bs-btn-bare`)
  if (isBare) bare++
  if (!isBtn) continue
  shared++
  for (const t of b.cls.match(/bs-[a-z0-9_-]+/g) ?? []) if (!t.startsWith('bs-btn')) btnClasses.add(t)
  // icon-only squares need an accessible name (the tooltip stays: title, or aria-label)
  if (/bs-btn--icon/.test(b.cls)) check(/aria-label=|title=/.test(b.tag), `BTN-1: ${b.file}:${b.line} icon-only button has no accessible name (aria-label or title)`)
}

// ---- 2. no component CSS draws a bs-btn button
// allow-list: [selector pattern, reason]
const ALLOW: Array<[RegExp, string]> = [
  [/\.bs-crop-toolbar-btn--quantify/, 'Quantify mode is temporary (nothing is saved): its orange outline is the app-wide "temporary" mark, not a button look'],
  [/\.bs-gallery-slot-head \.bs-btn\.bs-gallery-slot-(step|x)/, 'UI-33 / UI-45 (Prompt 223): the Gallery compare arrows and slot cross are 48 px squares with 32 px glyphs, twice the old size'],
  [/\.bs-figure-grid-tick-btn--mixed/, 'the mixed state of a tri-state border tick (some of the selected cells have the border): a dashed outline, which the shared on / off look has no equivalent for'],
  [/\.bs-figure-grid-borders-preset-btn\[data-border-preset\]\[aria-pressed='mixed'\]/, 'Prompt 295 (B-3): the mixed state of a Borders preset (some of the edges it paints are painted): the same dashed outline as the tick-mark mixed state above'],
  [/^\.bs-btn\.bs-tutorial-nav$/, 'TU-38 (Prompt 221): the tour step arrows are drawn at twice the label size and more, in a 32 px square'],
  [/^\.bs-btn\.bs-crop-toolbar-btn--pill$/, 'UQ-4 (Prompt 313): `Use as control` in the Quantify strip is a pill (999px radius) like the Quantify button beside it; only the corner radius changes'],
]
const DRAW = /^(color|background|background-color|background-image|border|border-(top|right|bottom|left)(-(color|width|style))?|border-(color|width|style)|border-(top|bottom)-(left|right)-radius|border-radius|height|min-height|padding|padding-(top|right|bottom|left|inline|block)|font|font-size|line-height)$/
// the containers whose plain `button` descendants are bs-btn buttons
const CONTAINERS = /^\.(bs-gallery-card-error|bs-gallery-slot-head|bs-gallery-slots-top|bs-quant-chart__strip|bs-review-details__actions|bs-review-pill) button(:[^,{]*)?$/
function lastCompound(sel: string): string {
  let depth = 0
  let cut = 0
  for (let i = 0; i < sel.length; i++) {
    const c = sel[i]
    if (c === '(') depth++
    else if (c === ')') depth--
    else if (depth === 0 && /[\s>+~]/.test(c)) cut = i + 1
  }
  return sel.slice(cut)
}
function drawsButton(sel: string): boolean {
  if (sel.includes('::')) return false
  if (CONTAINERS.test(sel)) return true
  const lc = lastCompound(sel).replace(/:(not|is|where|has)\([^)]*\)/g, '')
  return (lc.match(/\.([\w-]+)/g) ?? []).some((t) => btnClasses.has(t.slice(1)))
}
const cssFiles = walk(ROOT, '.css').filter((f) => !f.endsWith('buttons.css') && !f.endsWith('tokens.css'))
let rulesSeen = 0
const allowUsed = new Set<string>()
for (const file of cssFiles) {
  const css = readFileSync(file, 'utf8').replace(/\/\*[^]*?\*\//g, '')
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = m[1].trim().replace(/\s+/g, ' ')
    if (selector.startsWith('@') || /^(from|to|\d+%)/.test(selector)) continue
    const sels = selector.split(',').map((x) => x.trim())
    if (!sels.some(drawsButton)) continue
    rulesSeen++
    const allow = ALLOW.find(([re]) => re.test(selector))
    if (allow) {
      allowUsed.add(String(allow[0]))
      continue
    }
    for (const d of m[2].split(';')) {
      const p = d.match(/^\s*([a-z-]+)\s*:/)?.[1]
      if (p && DRAW.test(p)) check(false, `BTN-3: ${rel(file)} \`${selector}\` sets ${p}: a component class on a bs-btn keeps only position and layout`)
      if (p && /:disabled/.test(selector) && /^(opacity|cursor)$/.test(p)) check(false, `BTN-2: ${rel(file)} \`${selector}\` sets ${p}: the disabled look is shared`)
      if (p && /:focus/.test(selector) && /^(outline|outline-offset|box-shadow)$/.test(p)) check(false, `BTN-2: ${rel(file)} \`${selector}\` sets ${p}: the focus ring is shared`)
    }
  }
}
check(rulesSeen >= 40, `the scan found the component rules of bs-btn buttons (${rulesSeen})`)
for (const [re] of ALLOW) check(allowUsed.has(String(re)), `the allow-list entry ${re} still matches a rule (remove it if not)`)

// ---- 3. the shared styles
const bcss = readFileSync(join(ROOT, 'styles', 'buttons.css'), 'utf8').replace(/\/\*[^]*?\*\//g, '')
const ruleOf = (sel: string): string => {
  const i = bcss.indexOf(`${sel} {`)
  return i < 0 ? '' : bcss.slice(i, bcss.indexOf('}', i))
}
const base = ruleOf('.bs-btn')
// END-280 fix: the vertical padding is the 2 px scale token (verify-ui-scale has no 3 px); min-height holds the 28 / 24 px and the content fits inside it
check(/min-height: 28px/.test(base) && /line-height: 20px/.test(base) && /padding: var\(--bs-space-2\) /.test(base) && /border: 1px solid/.test(base), 'BTN-1: regular is 28 px (min-height; 20 px line + 2 x 2 px padding + 2 x 1 px border fit inside)')
const sm = ruleOf('.bs-btn--sm')
check(/min-height: 24px/.test(sm) && /line-height: 16px/.test(sm) && /padding: var\(--bs-space-2\) /.test(sm), 'BTN-1: small is 24 px (min-height; 16 + 4 + 2 fit inside)')
check(/width: 28px/.test(ruleOf('.bs-btn--icon')) && /width: 24px/.test(ruleOf('.bs-btn--icon.bs-btn--sm')), 'BTN-1: icon-only squares at the same heights')
for (const v of ['primary', 'danger', 'quiet']) check(ruleOf(`.bs-btn--${v}`).length > 0, `BTN-1: variant ${v}`)
check(/--bs-btn-bg: var\(--bs-accent-fill\)/.test(ruleOf('.bs-btn--primary')) && /--bs-btn-bg: var\(--bs-danger\)/.test(ruleOf('.bs-btn--danger')), 'BTN-1: primary on the accent fill, danger on the danger colour')
check(/border-top-right-radius: 0/.test(ruleOf('.bs-btn--split-main')) && /border-top-left-radius: 0/.test(ruleOf('.bs-btn--split-arrow')), 'BTN-1: the split button is joined')
check(/transition:[^;]*background-color var\(--bs-dur-hover\)/.test(base), 'BTN-2: hover background leaves in --bs-dur-hover')
check(/\.bs-btn:hover:not\(:disabled\)[^{]*\{[^}]*background: var\(--bs-btn-hover\);[^}]*transition-duration: 0ms/.test(bcss), 'BTN-2: hover one step, in at 0 ms')
check(/\.bs-btn:active:not\(:disabled\)[^{]*\{[^}]*background: var\(--bs-btn-press\);[^}]*transition-duration: 0ms/.test(bcss) && !/scale\(/.test(bcss), 'BTN-2: pressed one step further at 0 ms, no scale')
check(/\.bs-btn:focus-visible \{[^}]*outline: 2px solid var\(--bs-focus\);[^}]*outline-offset: 2px/.test(bcss), 'BTN-2: the focus ring is 2 px --bs-focus at a 2 px offset')
check(/\.bs-btn:disabled,\s*\.bs-btn\[aria-disabled='true'\] \{[^}]*opacity: 0\.45;[^}]*cursor: not-allowed/.test(bcss), 'BTN-2: disabled is opacity 0.45, not-allowed')
check(/\.bs-btn--on,\s*\.bs-btn\[aria-pressed='true'\] \{[^}]*--bs-btn-bg: var\(--bs-accent-soft\);[^}]*--bs-btn-fg: var\(--bs-accent-text\)/.test(bcss), 'BTN-2: toggle-on is accent-soft with accent text, one look')
check(/import '\.\/styles\/buttons\.css'/.test(readFileSync(join(ROOT, 'main.tsx'), 'utf8')), 'buttons.css is loaded (main.tsx, after the component styles so the shared look wins)')

// ---- 4. one primary per view
// files whose primaries are on different views or exclusive branches (never two on screen at once)
const MULTI_PRIMARY: Record<string, string> = {
  'components/figures/FigureGridCanvas.tsx': 'the two halves of the one `Finish ▾` split button',
  'components/quantification/QuantStatistics.tsx': 'the `Set group…` dialog and the `Add another blot…` dialog are separate modals, never open together (Prompt 305)',
  'components/library/LibraryChooserScreen.tsx': 'Open or Create is primary, never both (`primary === ...`)',
  'components/library/LibrarySplitDialog.tsx': 'the list step and the confirm step are different views',
  'components/share/ShareAddDialog.tsx': 'the `added before` step and the preview step are different views',
  'components/share/ShareDialog.tsx': 'the missing-files step and the main step are different views',
  'components/settings/SigningSettings.tsx': 'Import (no key yet) and Export key backup (a key) are questions of different views, never shown together (Prompt 298)',
  'components/transfer/ReplaceImageDialog.tsx': 'Restore and Replace are different modes of the dialog',
  'components/tutorial/TutorialOverlay.tsx': 'the finished card (Exit) and a running step (Next) are different views',
}
const perFile = new Map<string, number>()
for (const b of buttons) if (/bs-btn--primary/.test(b.cls)) perFile.set(b.file, (perFile.get(b.file) ?? 0) + 1)
for (const [file, n] of perFile) if (n > 1) check(file in MULTI_PRIMARY, `BTN-3: ${file} has ${n} primary buttons: one standout per view (or add it to MULTI_PRIMARY with the reason)`)
for (const file of Object.keys(MULTI_PRIMARY)) check((perFile.get(file) ?? 0) > 1, `MULTI_PRIMARY entry ${file} is still needed`)

// ---- 5. dialog footers: main action last, Cancel just before it
const FOOTER = /className="(bs-[\w-]*(?:modal-actions|form-actions|editor-actions|paste-edits-actions|dup-modal-actions|split-actions|res-modal-actions|create-library-actions|tutorial-actions|trash-crops-warning-modal-actions))"/g
let footers = 0
for (const file of walk(ROOT, '.tsx')) {
  const s = readFileSync(file, 'utf8')
  for (const m of s.matchAll(FOOTER)) {
    const start = (m.index ?? 0) + m[0].length
    // the footer's children up to its closing </div> (footers hold buttons and conditionals only)
    const end = s.indexOf('</div>', start)
    const inner = s.slice(start, end)
    const btns = [...inner.matchAll(/<button\b[^]*?<\/button>/g)].map((x) => x[0])
    if (btns.length < 2) continue
    const mainIdx = btns.findIndex((b) => /bs-btn--(primary|danger)(?![\w-])/.test(b.match(/className=(\{[^]*?\}(?=\s|\/|>)|"[^"]*")/)?.[1] ?? '') && !/\? '[^']*bs-btn--primary/.test(b))
    if (mainIdx < 0) continue
    footers++
    const where = `${rel(file)} .${m[1]}`
    // a danger beside a primary is an "other action" (it goes left); the main action is the last primary / danger
    const mains = btns.map((b, i) => (/bs-btn--primary(?![\w-])/.test(b) && !/\? '[^']*bs-btn--primary/.test(b) ? i : -1)).filter((i) => i >= 0)
    const main = mains.length ? mains[mains.length - 1] : mainIdx
    check(main === btns.length - 1, `BTN-4: ${where}: the main action is the last button`)
    const cancel = btns.findIndex((b) => />\s*Cancel\s*<\/button>/.test(b))
    if (cancel >= 0 && cancel !== main) check(cancel === main - 1, `BTN-4: ${where}: Cancel is just before the main action`)
  }
}
check(footers >= 15, `the scan found the dialog footers (${footers})`)

if (failures > 0) {
  console.log(log.join('\n'))
  console.log(`verify-button-system: ${failures} FAIL`)
  process.exit(1)
}
console.log(`verify-button-system passed: ${buttons.length} buttons (${shared} bs-btn, ${bare} bs-btn-bare), ${btnClasses.size} component classes on bs-btn buttons, ${rulesSeen} of their CSS rules checked, ${footers} dialog footers`)
