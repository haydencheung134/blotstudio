// Prompt 174 (spec 10C RP-15), look and wording from Prompt 183 (RP-17), moved into the title bar by Prompt 196 (RP-23, RP-24) - the review-package pill. Plain Node:
// Part 1 (rules): the wording of the two states and the hover title. Part 2 (source): the pill is mounted once, in the title bar, right after the tabs (the slot
// before the actions); the three floating mounts, their anchors, the fade and the measuring are gone; the stylesheet has the 1.5 px attention outline and the on-attention
// ink. The drawn pill (position, computed colours, both themes) is checked by verify-visual-titlebar-package.
//   npm run verify -- --lane 196 --only review-pill
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { RESTORE_AUTHOR_SETTINGS, reviewPillLabel, reviewPillTitle } from '../src/renderer/src/components/reviewPackage/reviewPillRules'

let failures = 0
function check(cond: boolean, label: string): void {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const read = (file: string): string => readFileSync(join(process.cwd(), file), 'utf8')
const R = 'src/renderer/src'

// Part 1: the rules
check(reviewPillLabel(false) === 'View only', 'resting: `View only`')
check(reviewPillLabel(true) === 'View only · Exploring', 'exploring: `View only · Exploring`')
check(RESTORE_AUTHOR_SETTINGS === "Restore author's settings", 'the restore button keeps its whole name (tooltip and accessible name)')
check(reviewPillTitle('Lab paper') === 'Review package Lab paper: view only. The Library button shows its details.', 'hover title names the package and points at the Library button (UI-43, Prompt 203)')

// Part 2: source
const app = read(`${R}/App.tsx`)
const myFigures = read(`${R}/components/figures/MyFiguresView.tsx`)
const gallery = read(`${R}/components/gallery/GalleryView.tsx`)
const topBar = read(`${R}/components/TopBar.tsx`)
const pillSrc = read(`${R}/components/reviewPackage/ReviewPill.tsx`)
const pillCss = read(`${R}/components/reviewPackage/ReviewPill.css`)
const rules = read(`${R}/components/reviewPackage/reviewPillRules.ts`)
check(!/<ReviewPill\b/.test(app) && !/<ReviewPill\b/.test(myFigures) && !/<ReviewPill\b/.test(gallery), 'the floating pill is no longer mounted in Import and Label, My Figures or Gallery')
check(!/IMPORT_LABEL_PILL_ANCHOR|MY_FIGURES_PILL_ANCHOR/.test(app + myFigures + gallery + rules), 'no anchor selectors remain')
check(!/anchorSelector|pointermove|reviewPillTop|reviewPillFaded|REVIEW_PILL_GAP_PX|ResizeObserver|MutationObserver/.test(pillSrc + rules), 'the pill has no anchor measuring, fading or top offset')
// Prompt 317 (HM-1): the Home button and the tabs share one start group, so its </div> may follow the </nav>
// Prompt 327 (FR-2): the tab nav carries a ref (it measures the open tab for the sliding shape), so other attributes may follow the class
check(/<nav className="bs-topbar-tabs"[^>]*>[\s\S]*?<\/nav>\s*(?:<\/div>\s*)?\{\/\*[^]*?\*\/\}\s*<div className="bs-topbar-pill-slot">\s*<ReviewPill \/>\s*<\/div>\s*<div className="bs-topbar-actions">/.test(topBar), 'TopBar: the pill sits in its slot right after the tabs and before the actions')
check(!/ReviewChip/.test(topBar), 'TopBar: the title-bar chip is gone')
check(/border:\s*2px solid var\(--bs-attention\)/.test(pillCss), 'resting: a 2 px --bs-attention outline (RP-24 amended, Prompt 203)')
check(/\.bs-review-pill--exploring \{[^}]*background: var\(--bs-attention\)[^}]*color: var\(--bs-on-attention\)/.test(pillCss), 'exploring: the --bs-attention fill with the --bs-on-attention ink')
check(!/position:\s*absolute|position:\s*fixed/.test(pillCss), 'the stylesheet has no floating position')

console.log(failures === 0 ? 'verify-review-pill: all checks passed' : `verify-review-pill: ${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
