// Prompt 316 (spec Rev 341 TB-1, TB-2) - the tab names `Prepare` / `Assemble` / `Gallery`. Plain Node, no Electron:
//   1. no user-visible `Import and Label` / `Upload and Label` / `My Figures` (any case, `and` or `&`) is left in src/: every string literal, template text and JSX text of
//      every .ts / .tsx file is read through the TypeScript parser (comments are not strings, so they are not read), plus the .html and .json files as text;
//   2. the names and the three one-line texts of the contract: TAB_LABELS, TAB_LINES, the workflow map boxes and the keyboard shortcut places, with the stored ids unchanged;
//   3. the title bar draws the tabs from TAB_LABELS with an icon left of the label, the open tab's icon `open`; the icon module exports the three icons, draws `currentColor`
//      lines, `--bs-band` bands when open, two bands at 32 px and below, three above; the hover motion is transform only and is switched off for Reduced and Off.
//   npm run verify -- --lane 316 --only tab-labels
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'
import { TAB_LABELS, TAB_LINES, TAB_ORDER } from '../src/shared/tabLabels'
import { WORKFLOW_BOXES } from '../src/shared/workflowMap'
import { SHORTCUT_PLACES } from '../src/shared/keyboardShortcuts'

const failures: string[] = []
let passes = 0
function check(cond: unknown, label: string): void {
  if (cond) passes++
  else failures.push(label)
}

function walk(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...walk(full))
    else out.push(full)
  }
  return out
}

const OLD = /\b(import|upload)[\s-]+(and|&)[\s-]+label\b|\bmy\s+figures?\b/i
const files = walk('src')
const found: string[] = []
let strings = 0
for (const file of files) {
  const rel = relative('.', file).replace(/\\/g, '/')
  if (/\.(tsx?|mts)$/.test(file)) {
    const text = readFileSync(file, 'utf8')
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
    const visit = (node: ts.Node): void => {
      let value: string | null = null
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) value = node.text
      else if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) value = node.text
      else if (ts.isJsxText(node)) value = node.getText()
      if (value !== null) {
        strings++
        if (OLD.test(value)) found.push(`${rel}:${sf.getLineAndCharacterOfPosition(node.getStart()).line + 1} "${value.trim().slice(0, 80)}"`)
      }
      ts.forEachChild(node, visit)
    }
    visit(sf)
  } else if (/\.(html|json)$/.test(file)) {
    const text = readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->/g, '')
    if (OLD.test(text)) found.push(`${rel} (text)`)
  }
}
check(strings > 5000, `the scan read the strings of src/ (${strings} strings in ${files.length} files)`)
check(found.length === 0, `TB-1: no user-visible old tab name is left in src/ (${found.join('; ')})`)

// ---- 2. the names and texts of the contract; the stored ids stay
check(TAB_LABELS.uploadAndLabel === 'Prepare' && TAB_LABELS.myFigures === 'Assemble' && TAB_LABELS.gallery === 'Gallery', 'TB-1: the tabs read Prepare, Assemble, Gallery')
check(JSON.stringify(TAB_ORDER) === JSON.stringify(['uploadAndLabel', 'myFigures', 'gallery']), 'TB-1: the stored tab ids are unchanged and in order')
const LINES = ['Crop scans, mark kDa sizes and quantify the bands.', 'Drop crops into a grid. Labels follow. Then Finish to save.', 'Search, compare and star every finished figure.']
check(JSON.stringify(TAB_ORDER.map((t) => TAB_LINES[t])) === JSON.stringify(LINES), 'TB-1: the three one-line texts, word for word')
check(JSON.stringify(WORKFLOW_BOXES.map((b) => [b.name, b.line, b.destination])) === JSON.stringify([['Prepare', LINES[0], 'importAndLabel'], ['Assemble', LINES[1], 'myFigures'], ['Gallery', LINES[2], 'gallery']]), 'TB-1: the workflow map boxes carry the names, the texts and the unchanged destinations')
check(JSON.stringify(SHORTCUT_PLACES.map((p) => [p.id, p.label])) === JSON.stringify([['everywhere', 'Everywhere'], ['importAndLabel', 'Prepare'], ['quantify', 'Quantify'], ['myFigures', 'Assemble']]), 'TB-1: the keyboard shortcut places read Prepare / Assemble, ids unchanged')

// ---- 3. the title bar and the icon module
const topBar = readFileSync('src/renderer/src/components/TopBar.tsx', 'utf8')
check(/TAB_ORDER\.map\(/.test(topBar) && /data-label=\{TAB_LABELS\[tab\]\}/.test(topBar) && /data-tab=\{tab\}/.test(topBar), 'TB-1: the title bar draws its tabs from TAB_ORDER / TAB_LABELS (data-label and data-tab on each)')
const iconAt = topBar.indexOf('<TabIcon tab={tab}')
const labelAt = topBar.indexOf('className="bs-topbar-tab-label"')
// Prompt 322 (WN-1): the welcome page is inside Prepare, so the open tab is always the active one (`selected` = activeTab === tab; Home no longer deselects the tabs)
check(iconAt > 0 && labelAt > iconAt && (/open=\{activeTab === tab\}/.test(topBar) || (/open=\{selected\}/.test(topBar) && /const selected = activeTab === tab/.test(topBar))),'TB-2: the icon comes before the label; the open tab draws its icon open')
check(/data-tutorial=\{tab === 'gallery' \? 'tab-gallery' : undefined\}/.test(topBar), 'the Gallery tab keeps its tutorial target `tab-gallery`')
const icons = readFileSync('src/renderer/src/components/tabIcons.tsx', 'utf8')
check(['TabIcon', 'PrepareIcon', 'AssembleIcon', 'GalleryIcon'].every((n) => new RegExp(`export function ${n}\\(`).test(icons)), 'TB-2: one module exports TabIcon, PrepareIcon, AssembleIcon and GalleryIcon')
check(/stroke="currentColor"/.test(icons) && /TAB_ICON_SMALL_MAX = 32/.test(icons) && /const count = small \? 2 : 3/.test(icons), 'TB-2: currentColor lines; two bands at 32 px and below, three above')
const css = readFileSync('src/renderer/src/components/tabIcons.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
check(/\.bs-tab-icon--open \.bs-tab-icon__band \{\s*fill: var\(--bs-band\);/.test(css) && /\.bs-tab-icon__band \{\s*fill: currentColor;/.test(css), 'TB-2: closed bands currentColor, open bands var(--bs-band)')
check(/\.bs-tab-icon--open \.bs-tab-icon__back \{\s*fill: var\(--bs-band-soft\);/.test(css), 'TB-2: the open Gallery icon\'s back card is --bs-band-soft')
const transitions = [...css.matchAll(/transition:\s*([^;]+);/g)].map((m) => m[1].trim())
// TB2-5 (Prompt 320, spec Rev 343): the hover now goes in over --bs-dur-illustration (420 ms, decorative only) with the enter ease; back in 200 ms with the exit ease
// Prompt 338 CHANGED THIS CHECK (AS-2): the way back is --bs-dur-steady (still 200 ms), because an icon that moves under the pointer is never slowed by the animation speed
check(transitions.length > 0 && transitions.every((t) => t === 'none' || /^transform var\(--bs-dur-steady\) var\(--bs-ease-exit\)$/.test(t) || /^transform var\(--bs-dur-illustration\) var\(--bs-ease-enter\)$/.test(t)), `TB-3 / TB2-5: only transform moves, in --bs-dur-illustration with the enter ease, back in --bs-dur-steady with the exit ease (${transitions.join(' | ')})`)
const moves = [...css.matchAll(/([^{}]+)\{[^{}]*\b(transform|animation):[^{}]*\}/g)].map((m) => m[1].trim()).filter((s) => !s.startsWith('from') && !s.startsWith('to'))
const hoverMoves = moves.filter((s) => /:hover/.test(s) && !/transition/.test(s))
check(hoverMoves.length >= 6 && hoverMoves.every((s) => s.startsWith(":root[data-motion='full'] .bs-tab-icon-host:hover")), `TB-3: every hover movement only plays with Motion full (${hoverMoves.length} rules)`)
check(/:root\[data-motion='reduced'\] \.bs-tab-icon__move,\s*:root\[data-motion='reduced'\] \.bs-tab-icon-host:hover \.bs-tab-icon__move \{\s*transition: none;/.test(css) && /:root\[data-motion='off'\] \.bs-tab-icon__move,\s*:root\[data-motion='off'\] \.bs-tab-icon-host:hover \.bs-tab-icon__move \{\s*transition: none;/.test(css), 'TB-3: Reduced and Off: no transition')
check(!/(width|height|margin|padding|left|top)\s*:/.test(css.replace(/transform-origin:[^;]+;/g, '')), 'TB-3: the icon CSS changes no layout property (the label and the tab width never move)')
check(/className=\{`bs-btn-bare bs-topbar-tab bs-tab-icon-host/.test(topBar), 'TB-3: the tab button is the hover host')

if (failures.length > 0) {
  for (const f of failures) console.log(`FAIL ${f}`)
  console.log(`verify-tab-labels: ${failures.length} FAILED (${passes} passed)`)
  process.exit(1)
}
console.log(`verify-tab-labels: all ${passes} checks passed (${strings} strings in ${files.length} files)`)
