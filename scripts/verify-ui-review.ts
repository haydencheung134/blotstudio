// Prompt 170 (spec Rev 272 amendment UI-7..UI-11) - the UI review, part 1:
//   UI-7  every hard-coded colour left in the renderer CSS is on the documented exemption list below (everything else reads a theme token); the four
//         tokens added here are defined by every built-in theme;
//   UI-8  no renderer source shows `Encountered an error.`; the shared helper strips Electron's / an error class's prefixes and builds
//         `Could not <action>: <cause>.` / `Could not <action>.`;
//   UI-9  the library-open check names each cause (missing folder, not a library, newer BlotStudio, locked, no permission is by code), read-only;
//   UI-10 no visible `...` (the single character `…` instead); `Recycle Bin` the only spelling; the labels changed here are in sentence case;
//   UI-11 the tab reads `Import and Label`.
// Synthetic folders only (a temporary directory), never a user library.
//   npx tsc -p tsconfig.scripts.json && npx electron out-scripts/scripts/verify-ui-review.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import ts from 'typescript'
import Database from 'better-sqlite3'
import { THEMES, completeTokens } from '../src/shared/themes'
import { failureMessage, userErrorText } from '../src/shared/userErrorText'
import { LIBRARY_OPEN_FAILED, libraryOpenMessage } from '../src/shared/libraryOpenCause'
import { causeOfOpenError, checkLibraryFolder } from '../src/main/library/libraryOpenCheck'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { SCHEMA_VERSION } from '../src/main/db/schema'
import { TAB_LABELS } from '../src/shared/tabLabels'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const RENDERER = 'src/renderer/src'
function walk(dir: string, ext: RegExp, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, ext, out)
    else if (ext.test(e.name)) out.push(p)
  }
  return out
}
const rel = (p: string): string => path.relative(RENDERER, p).split(path.sep).join('/')

// ---------------------------------------------------------------- UI-7: hard-coded colours
// Every colour literal outside var(...) in the renderer CSS must be on this list: [file, selector part, why]. Custom-property lines (`--bs-...: #...`,
// tokens.css's generated first-paint block) are the tokens themselves.
const COLOUR_EXEMPT: Array<[string, string, string]> = [
  ['', '__SHADOW__', 'box-shadow: a darkening shadow reads on every theme'],
  ['', '__CHECKER__', 'repeating-conic-gradient: the transparency checkerboard behind image pixels'],
  ['ToastHost.css', '.bs-toast', 'the toast is a fixed dark surface with white text on every theme (TH-1 decision)'],
  ['common/ColorPicker.css', '__swatch', 'colour swatch'],
  ['common/ColorPicker.css', '__hue', 'hue swatch and its thumb'],
  ['common/ColorPicker.css', '__none', 'the "no colour" swatch'],
  ['channels/ChannelsPanel.css', '.bs-channel-tint--original', 'the "original colours" tint swatch'],
  ['figures/FigureGridCanvas.css', 'textcolor-bar', 'shows the chosen text colour'],
  ['figures/FigureGridCanvas.css', 'fillcolor-bar--none', 'the "no fill" swatch'],
  ['figures/CropBrowser.css', 'fill-swatch--none', 'the "no fill" swatch'],
  ['figures/FigureGridCanvas.css', '.bs-figure-grid-text-overlay', 'the in-cell text editor drawn on the figure page (figure colours)'],
  ['figures/FigureGridCanvas.css', '.bs-figure-grid-angle-preview', 'a small picture of the figure page'],
  ['components/AiSuggestions.css', '.bs-ai-figure-preview', 'Prompt 306: a small picture of a suggested figure page, white in every theme like the export (UI-14)'],
  ['canvas/CropNameBubble.css', '', 'drawn over image pixels'],
  ['canvas/MwValueBubble.css', '', 'drawn over image pixels'],
  ['gallery/GalleryView.css', '.bs-gallery-star', 'over a figure thumbnail'],
  ['gallery/GalleryView.css', '.bs-gallery-check', 'over a figure thumbnail'],
  ['gallery/GalleryView.css', '.bs-gallery-card-updating', 'over a figure thumbnail'],
  ['figures/CropBrowser.css', '--recent', 'the teal recency marker; its opacity is set per item'],
  ['adjustments/DisplayHistogram.css', '__outside', 'a translucent darkening shade over the histogram']
]
const COLOUR = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g
function withoutVar(value: string): string {
  let out = ''
  for (let i = 0; i < value.length; ) {
    if (value.startsWith('var(', i)) {
      let depth = 0
      for (; i < value.length; i++) {
        if (value[i] === '(') depth++
        else if (value[i] === ')' && --depth === 0) {
          i++
          break
        }
      }
    } else out += value[i++]
  }
  return out
}
const strayColours: string[] = []
let exemptCount = 0
for (const file of walk(RENDERER, /\.css$/)) {
  const name = rel(file)
  const text = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  let selector = ''
  for (const m of text.matchAll(/([^{};]*)\{|([^{};]*);|\}/g)) {
    if (m[0].endsWith('{')) {
      selector = m[1].replace(/\s+/g, ' ').trim()
      continue
    }
    if (!m[0].endsWith(';')) continue
    const decl = m[2].trim()
    if (decl.startsWith('--') || !decl.includes(':')) continue
    const prop = decl.slice(0, decl.indexOf(':')).trim()
    const value = decl.slice(decl.indexOf(':') + 1)
    const colours = withoutVar(value).match(COLOUR) ?? []
    if (colours.length === 0) continue
    const exempt = COLOUR_EXEMPT.some(([f, s]) => {
      if (s === '__SHADOW__') return prop === 'box-shadow' && colours.every((c) => c.startsWith('rgb'))
      if (s === '__CHECKER__') return /repeating-conic-gradient/.test(value)
      return name.endsWith(f) && selector.includes(s)
    })
    if (exempt) exemptCount += colours.length
    else strayColours.push(`${name} ${selector} { ${prop}: ${colours.join(' ')} }`)
  }
}
check(strayColours.length === 0, `UI-7: every hard-coded colour in the renderer CSS is on the exemption list (${exemptCount} exempt, ${strayColours.length} stray${strayColours.length ? `: ${strayColours.slice(0, 6).join(' | ')}` : ''})`)
const fgc = fs.readFileSync(path.join(RENDERER, 'components/figures/FigureGridCanvas.css'), 'utf8')
check(/\.bs-figure-grid-toolbar \{[^}]*background: var\(--bs-bg-panel\)/.test(fgc) && /\.bs-figure-grid-export-menu \{[^}]*background: var\(--bs-bg-panel\)/.test(fgc) && /\.bs-figure-grid-title-input \{[^}]*color: var\(--bs-fg\)/.test(fgc) && /\.bs-figure-grid-align-btn \{[^}]*background: var\(--bs-bg-panel\)/.test(fgc), 'UI-7: the My Figures toolbar, Export menu, title input and alignment buttons read theme tokens')
const ADDED = ['attention', 'attention-soft', 'danger-soft', 'success-soft'] as const
for (const theme of THEMES) {
  const own = ADDED.filter((t) => typeof theme.tokens[t] === 'string')
  check(own.length === ADDED.length && ADDED.every((t) => /^#[0-9a-f]{6}$/i.test(completeTokens(theme)[t])), `UI-7: ${theme.name} defines every added token (${ADDED.join(', ')})`)
}
const tokensCss = fs.readFileSync(path.join(RENDERER, 'styles/tokens.css'), 'utf8')
check(ADDED.every((t) => new RegExp(`--bs-${t}: ${completeTokens(THEMES[0])[t]};`).test(tokensCss)), 'UI-7: tokens.css first paint carries the added tokens')

// ---------------------------------------------------------------- the renderer's visible strings (TypeScript AST: string literals and JSX text)
interface Visible {
  file: string
  line: number
  text: string
}
const visible: Visible[] = []
const sources = walk(RENDERER, /\.tsx?$/)
for (const file of sources) {
  const src = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const add = (node: ts.Node, text: string): void => {
    const t = text.replace(/\s+/g, ' ').trim()
    if (t) visible.push({ file: rel(file), line: src.getLineAndCharacterOfPosition(node.getStart()).line + 1, text: t })
  }
  const visit = (n: ts.Node): void => {
    if (ts.isJsxText(n)) add(n, n.text)
    else if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && !ts.isImportDeclaration(n.parent)) add(n, n.text)
    else if (ts.isTemplateExpression(n)) add(n, n.head.text + n.templateSpans.map((s) => ` ${s.literal.text}`).join(''))
    ts.forEachChild(n, visit)
  }
  visit(src)
}
const all = sources.map((f) => fs.readFileSync(f, 'utf8')).join('\n')

// ---------------------------------------------------------------- UI-8
check(!all.includes('Encountered an error.'), 'UI-8: no renderer source contains `Encountered an error.`')
check(!/instanceof Error \? \w+\.message/.test(all), 'UI-8: no raw `error.message` is shown; userErrorText() strips the prefixes')
const remote = new Error("Error invoking remote method 'annotations:update': Error: The original file of \"blot.tif\" is missing.")
check(userErrorText(remote) === 'The original file of "blot.tif" is missing.', `userErrorText strips the Electron prefix: "${userErrorText(remote)}"`)
check(userErrorText(new TypeError('x is undefined')) === 'x is undefined' && userErrorText('ViewOnlyError: View only') === 'View only' && userErrorText(new Error('')) === null && userErrorText(undefined) === null, 'userErrorText: an error class prefix stripped; empty / nothing -> null')
check(failureMessage('move the crop', remote) === 'Could not move the crop: the original file of "blot.tif" is missing.', `failureMessage with a cause: "${failureMessage('move the crop', remote)}"`)
check(failureMessage('move the crop') === 'Could not move the crop.' && failureMessage('move the crop', new Error('')) === 'Could not move the crop.', 'failureMessage with no cause: `Could not move the crop.`')
check(failureMessage('lock the figure', new Error('BlotStudio could not write.')) === 'Could not lock the figure: BlotStudio could not write.' && failureMessage('copy', new Error('SHA-256 mismatch')) === 'Could not copy: SHA-256 mismatch.', 'failureMessage keeps a name / acronym capitalised, one final full stop')
const failureSites: Array<[string, string]> = [
  ['components/canvas/useAnnotations.ts', "showFailure('move the crop', error)"],
  ['components/canvas/useMwMarks.ts', "showFailure('move the MW marker', error)"],
  ['components/canvas/useMwMarks.ts', "showFailure('move the MW label', error)"],
  ['components/canvas/useQuantificationRegions.ts', "showFailure('move the region', error)"],
  ['components/canvas/useQuantificationRegions.ts', "showFailure('move the regions', error)"],
  ['components/figures/FigureGridCanvas.tsx', "showFailure(isLocked ? 'unlock the figure' : 'lock the figure', error)"],
  ['components/figures/FigureGridCanvas.tsx', "showFailure('save the cell text', error)"],
  ['components/figures/FigureGridCanvas.tsx', "showFailure('move the shape', error)"]
]
check(failureSites.every(([f, s]) => fs.readFileSync(path.join(RENDERER, f), 'utf8').includes(s)), 'UI-8: the 8 former `Encountered an error.` sites name what failed')

// ---------------------------------------------------------------- UI-10 / UI-11
const dots = visible.filter((v) => v.text.includes('...'))
check(dots.length === 0, `UI-10: no visible \`...\` (the single character … instead)${dots.length ? `: ${dots.map((d) => `${d.file}:${d.line} ${d.text}`).join(' | ')}` : ''}`)
const recycle = visible.filter((v) => /recycle bin/i.test(v.text) && !/Recycle Bin/.test(v.text.match(/recycle bin/i)![0]))
const trash = visible.filter((v) => /\bTrash\b/.test(v.text) && !/^bs-|Trash\(|^[a-z]/.test(v.text))
check(recycle.length === 0 && trash.length === 0, `UI-10: \`Recycle Bin\` is the only spelling (other spellings: ${[...recycle, ...trash].map((d) => `${d.file}:${d.line}`).join(', ') || 'none'})`)
const SENTENCE_CASE = [
  'Delete anyway', 'Copy as image', 'Group MW marker & crop', 'Ungroup MW marker & crop', 'Save as new image - keep raw values', 'Cell size', 'Row spacing', 'Column spacing', 'Save to library',
  'Create review package', 'New template ▾', 'New figure ▾', 'New folder', 'Text box', 'Set image resolution', 'Skip duplicates', 'Import all anyway', 'Create new library', 'Open existing library',
  'Open review package', 'Quantification results', 'Add to figure'
]
const texts = new Set(visible.map((v) => v.text))
const missing = SENTENCE_CASE.filter((t) => ![...texts].some((x) => x.includes(t)))
check(missing.length === 0, `UI-10: the labels changed to sentence case are shown so (${SENTENCE_CASE.length}; missing: ${missing.join(', ') || 'none'})`)
const oldTitle = ['Delete Anyway', 'Copy as Image', 'Export Figure ▾', 'Copy Figure ▾', 'Open Existing Library', 'Create New Library', 'Open Review Package', 'Set Image Resolution', 'Quantification Results']
check(!visible.some((v) => oldTitle.some((o) => v.text.includes(o))), 'UI-10: none of the old Title Case labels is left')
const topBar = visible.filter((v) => v.file === 'components/TopBar.tsx').map((v) => v.text)
// Prompt 316 (TB-1): the tab names come from src/shared/tabLabels.ts (TopBar draws TAB_LABELS), so the first tab reads `Prepare`
check(TAB_LABELS.uploadAndLabel === 'Prepare' && !topBar.some((t) => /Import and Label|My Figures/.test(t)) && /TAB_LABELS\[tab\]/.test(fs.readFileSync(path.join(RENDERER, 'components/TopBar.tsx'), 'utf8')) && !visible.some((v) => /Upload and Label|Import and Label/.test(v.text)), 'UI-11 / TB-1: the tab reads `Prepare`; `Upload and Label` / `Import and Label` is shown nowhere')

// ---------------------------------------------------------------- UI-9 (temporary folders)
async function libraryChecks(): Promise<void> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-ui9-'))
  try {
    check(checkLibraryFolder(path.join(tmp, 'gone'))?.cause === 'missing-folder', 'UI-9: a folder that no longer exists -> missing-folder')
    const empty = path.join(tmp, 'empty')
    fs.mkdirSync(empty)
    check(checkLibraryFolder(empty)?.cause === 'not-library', 'UI-9: a folder with no project.sqlite -> not-library')
    const good = path.join(tmp, 'good')
    openOrCreateProjectDatabase(good).close()
    const goodBytes = fs.readFileSync(path.join(good, 'project.sqlite'))
    check(checkLibraryFolder(good) === null && fs.readFileSync(path.join(good, 'project.sqlite')).equals(goodBytes), 'UI-9: a normal library -> no problem, and the check changed no byte of it')
    const newer = path.join(tmp, 'newer')
    openOrCreateProjectDatabase(newer).close()
    const n = new Database(path.join(newer, 'project.sqlite'))
    n.pragma(`user_version = ${SCHEMA_VERSION + 3}`)
    n.close()
    const pNewer = checkLibraryFolder(newer)
    check(pNewer?.cause === 'newer' && pNewer.format === SCHEMA_VERSION + 3 && pNewer.supported === SCHEMA_VERSION, `UI-9: a library from a newer BlotStudio -> newer (format ${pNewer?.format}, reads up to ${pNewer?.supported})`)
    const n2 = new Database(path.join(newer, 'project.sqlite'), { readonly: true })
    check(Number(n2.pragma('user_version', { simple: true })) === SCHEMA_VERSION + 3, 'UI-9: and its format number is left as it was')
    n2.close()
    const locked = path.join(tmp, 'locked')
    openOrCreateProjectDatabase(locked).close()
    const holder = new Database(path.join(locked, 'project.sqlite'))
    holder.pragma('journal_mode = DELETE')
    holder.exec('BEGIN EXCLUSIVE')
    const pLocked = checkLibraryFolder(locked)
    holder.exec('ROLLBACK')
    holder.close()
    check(pLocked?.cause === 'locked', `UI-9: a database another program holds locked -> locked (${pLocked?.cause ?? 'none'})`)
    const notDb = path.join(tmp, 'notdb')
    fs.mkdirSync(notDb)
    fs.writeFileSync(path.join(notDb, 'project.sqlite'), 'this is not a database, just text '.repeat(40))
    check(checkLibraryFolder(notDb)?.cause === 'not-library', 'UI-9: a project.sqlite that is not a database -> not-library')
    check(causeOfOpenError(Object.assign(new Error('x'), { code: 'EACCES' })) === 'no-permission' && causeOfOpenError(Object.assign(new Error('x'), { code: 'SQLITE_BUSY' })) === 'locked' && causeOfOpenError(new Error('?')) === null, 'UI-9: error codes map to causes (EACCES -> no-permission, SQLITE_BUSY -> locked, unknown -> none)')
    const sentences = (['missing-folder', 'not-library', 'newer', 'locked', 'no-permission'] as const).map((c) => libraryOpenMessage(c, { format: 33, supported: 30 }))
    check(sentences.every((s) => s.startsWith('Could not open that library: ')) && new Set(sentences).size === 5 && /library format 33; this version reads up to 30/.test(sentences[2]) && libraryOpenMessage(null) === LIBRARY_OPEN_FAILED, 'UI-9: one sentence per cause; the newer one names the format; unknown keeps the plain sentence')
    log.push(...sentences.map((s) => `      ${s}`))
    const chooser = fs.readFileSync(path.join(RENDERER, 'components/library/LibraryChooserScreen.tsx'), 'utf8')
    check(/libraryOpenMessage\(result\.cause, result\)/.test(chooser), 'UI-9: the chooser shows the sentence for the cause code main sends')
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(async () => {
  try {
    await libraryChecks()
    console.log(log.join('\n'))
    if (failures > 0) {
      console.log(`\n${failures} check(s) FAILED`)
      app.exit(1)
      return
    }
    console.log('\nAll checks passed')
    app.exit(0)
  } catch (error) {
    console.log(log.join('\n'))
    console.error(error)
    app.exit(1)
  }
})
