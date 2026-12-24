// Prompt 279 (spec Rev 328 ELL-1, ELL-2) - no button, menu entry, right-click entry, tab, link or action tooltip ends in dots. Plain node, reads the source.
//  1. every renderer string literal and JSX text that ends in `…` or `...` is a progress / status text (its first word ends in `ing`, or it is on the status list) or a
//     text-field placeholder (on the placeholder list, which must really be a `placeholder` attribute); anything else is a label that lost its dots wrongly;
//  2. the shared label constants and the tutorial / docs texts never quote a label with dots (`Share…`), except the status and placeholder texts;
//  3. the menu definitions (finish menu, gallery, tree, canvas context menus) carry no dots; the offline passport verifier page too.
//   npm run verify -- --lane 279 --only no-trailing-dots
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'
import { FINISH_ENTRIES, PACKAGE_ONLY_FINISH_ENTRIES } from '../src/renderer/src/components/figures/finishMenu'

const ROOT = join('src', 'renderer', 'src')
let failures = 0
const log: string[] = []
function check(cond: boolean, label: string): void {
  if (!cond) {
    failures++
    log.push(`  FAIL ${label}`)
  }
}
function walk(dir: string, exts: string[], out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) walk(p, exts, out)
    else if (exts.some((e) => p.endsWith(e))) out.push(p)
  }
  return out
}

// ELL-1: kept with their dots. Progress and status texts are found by their first word (`Loading…`, `Saving…`, `Waiting for OneDrive…`); these are the others.
const STATUS_OK = new Set<string>([
  'Waiting for OneDrive…', 'Waiting for OneDrive to bring the newest version…', 'Looking for the control…', 'Library idle: could not reopen, click to retry'
])
const PLACEHOLDERS = new Set<string>([
  'Search…', '🔍 Search…', 'Type cell text…', 'Add notes…', 'Add a tag…', 'Search names, tags, notes, crops, figure text…',
  // Prompt 298 (signing): the trusted-fingerprint box of Verify shows the fingerprint's shape (`SHA256:` then the digest)
  'SHA256:…'
])
// Prompt 285 (K-9): the selected empty figure cell draws the entry bar's placeholder in the cell itself (a span beside the caret, not an input), so this
// JSX text is a placeholder too; it must match the entry bar's `placeholder` attribute word for word.
const DRAWN_PLACEHOLDERS = new Set<string>(['Type cell text…'])
// Prompt 306 (spec Rev 338 AF-3): wave 305's house style keeps `…` on a menu entry that opens a dialog; these labels are fixed by the Rev 338 contract
// Prompt 305 (spec Rev 338 RS-1/RS-2): `Set group…` opens the group dialog and `Add another blot…` opens the image picker, same rule
const DIALOG_ENTRIES = new Set<string>(['Convert to figure with AI…', 'Set group…', 'Add another blot…'])
const isStatus = (t: string): boolean => /^[A-Z][a-z]+ing\b/.test(t) || STATUS_OK.has(t) || /^Log x axis/.test(t) || DIALOG_ENTRIES.has(t)
const endsInDots = (t: string): boolean => /(…|\.\.\.)$/.test(t.trim())

// 1. renderer string literals and JSX text
const sources = walk(ROOT, ['.tsx', '.ts'])
let scanned = 0
let kept = 0
let placeholders = 0
for (const file of sources) {
  const text = readFileSync(file, 'utf8')
  if (!/…|\.\.\./.test(text)) continue
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const inPlaceholder = (n: ts.Node): boolean => {
    for (let p: ts.Node | undefined = n.parent; p; p = p.parent) {
      if (ts.isJsxAttribute(p)) return p.name.getText(sf) === 'placeholder'
      if (ts.isStatement(p) || ts.isJsxElement(p)) return false
    }
    return false
  }
  const where = (n: ts.Node): string => `${relative(ROOT, file).replace(/\\/g, '/')}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`
  const visit = (n: ts.Node): void => {
    let t: string | null = null
    if (ts.isJsxText(n)) t = n.text.replace(/\s+/g, ' ').trim()
    else if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && !ts.isImportDeclaration(n.parent)) t = n.text.replace(/\s+/g, ' ').trim()
    else if (ts.isTemplateExpression(n)) t = (n.head.text + n.templateSpans.map((s) => ` ${s.literal.text}`).join('')).replace(/\s+/g, ' ').trim()
    if (t !== null && endsInDots(t)) {
      scanned++
      if (t === '…' || t === '...' || /^[…\s]+$/.test(t)) kept++ // the overflow mark of a grid preview / path, a character not a label
      else if (inPlaceholder(n)) {
        placeholders++
        check(PLACEHOLDERS.has(t), `ELL-1: ${where(n)} placeholder "${t}" is not on the placeholder list`)
      } else if (ts.isJsxText(n) && DRAWN_PLACEHOLDERS.has(t) && PLACEHOLDERS.has(t)) placeholders++
      else if (isStatus(t)) kept++
      else check(false, `ELL-1: ${where(n)} "${t}" ends in dots and is not a status text or a placeholder`)
    }
    // a menu entry label in a template with a variable: `${SAVE_WORD} to another folder…`
    if (t !== null && /(…|\.\.\.) ?[▾·]/.test(t)) check(false, `ELL-1: ${where(n)} "${t}" has dots before a marker`)
    ts.forEachChild(n, visit)
  }
  visit(sf)
}
check(scanned >= 10, `the scan found the status texts and placeholders (${scanned})`)
check(placeholders >= 4, `the scan found the placeholders (${placeholders})`)

// 2. the shared labels, tutorial texts and docs quote no label with dots
const LABEL_IN_TICKS = /`([^`\n]*?)(…|\.\.\.)`/g
const DOC_STATUS_OK = (t: string): boolean => isStatus(t) || PLACEHOLDERS.has(`${t}…`) || /^(\.\.\.|…)$/.test(t) || /^Use … instead$/.test(t) || /^You finished$/.test(t)
function scanQuoted(file: string): void {
  const text = readFileSync(file, 'utf8')
  for (const m of text.matchAll(LABEL_IN_TICKS)) {
    const label = `${m[1]}${m[2]}`
    const inner = m[1].trim()
    if (inner === '' || DOC_STATUS_OK(label) || DOC_STATUS_OK(inner) || /\s/.test(m[1][0] ?? '') || /^[a-z]/.test(inner) && !/\s/.test(inner) || PLACEHOLDERS.has(label)) continue
    // prose in code comments is free text: only the ELL-1 label shapes are checked (a capitalised label, one to six words)
    if (/^[A-Z+][\w()+ ,'-]{1,60}$/.test(inner) && inner.split(' ').length <= 7) check(false, `ELL-1: ${file}: \`${label}\` quotes a label with dots`)
  }
}
for (const f of ['src/shared/tutorialSteps.ts', 'src/shared/tutorialProgress.ts', 'README.md', ...walk('docs', ['.md'])]) scanQuoted(f)
for (const f of walk(join('src', 'shared'), ['.ts'])) {
  const text = readFileSync(f, 'utf8')
  for (const m of text.matchAll(/(?:LABEL|TITLE|_WORD)\w*\s*=\s*'([^']*)'/g)) if (endsInDots(m[1]) && !isStatus(m[1])) check(false, `ELL-1: ${f}: ${m[0]} ends in dots`)
}

// 3. the menus and the verifier page
const FINISH_MENU_ENTRIES = [...FINISH_ENTRIES, ...PACKAGE_ONLY_FINISH_ENTRIES]
for (const e of FINISH_MENU_ENTRIES) check(!endsInDots(e.label), `ELL-1: finish menu entry "${e.label}"`)
const verifier = readFileSync(join('src', 'main', 'passport', 'BlotStudio passport verifier.html'), 'utf8')
for (const m of verifier.matchAll(/<button[^>]*>([^<]*)<\/button>/g)) check(!endsInDots(m[1]), `ELL-1: verifier page button "${m[1]}"`)
check(/Open shared file"/.test(readFileSync(join('src', 'main', 'share', 'createShare.ts'), 'utf8')), 'the share README names `Open shared file` without dots')

if (failures > 0) {
  console.log(log.join('\n'))
  console.log(`verify-no-trailing-dots: ${failures} FAIL`)
  process.exit(1)
}
console.log(`verify-no-trailing-dots passed: ${scanned} dotted strings (${kept} status texts, ${placeholders} placeholders), shared labels, tour and docs quotes, ${FINISH_MENU_ENTRIES.length} finish menu entries, verifier page`)
