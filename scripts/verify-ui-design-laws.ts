// Prompt 172 (spec Rev 275 amendment UI-14..UI-26) - the design-laws fixes from the running-app review:
//   UI-14 the figure page is white in every theme (a fixed fill, independent of the tokens); the chrome around it reads the theme; exports untouched;
//   UI-15 Adjustments with no image = one muted line;  UI-16 Replace image is its own row (and a tree menu item);
//   UI-17 visible text calls a figure a figure (no `panel` for a figure);  UI-18 the Edited date ends inside the default panes (pinned Created rule kept);
//   UI-19 the empty centres have a button;  UI-20 hidden folders hidden by default, shown with the remembered setting (real temp folders);
//   UI-21 Settings order;  UI-22 Quantify dot;  UI-23 one count colour;  UI-24 British spelling;  UI-25 chooser primary;  UI-26 Spill, not Flat view.
// Plain node; temporary folders only, never a user library or the user's settings.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-ui-design-laws.js
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import ts from 'typescript'
import { THEMES, completeTokens } from '../src/shared/themes'
import { FIGURE_PAGE_FILL, LIGHT_EDITOR_CHROME, editorChromeFrom, withAlpha } from '../src/shared/figurePage'
import { hiddenNamesFromAttrib, isHiddenFolderName, withoutHiddenFolders } from '../src/shared/hiddenFolders'
import { chooserPrimary } from '../src/shared/libraryChooser'
import { DEFAULT_SETTINGS } from '../src/shared/appSettingsTypes'
import { defaultNameColumnWidth, EDITED_TRAILING_SPACE_PX, FIGURE_LIST_PANE_DEFAULT_WIDTH } from '../src/renderer/src/components/filesystem/treeColumnLayout'
import { NAME_COLUMN_DEFAULT_WIDTH } from '../src/renderer/src/components/filesystem/nameColumnResize'
import { listDirectory } from '../src/main/import/fileNav'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const R = 'src/renderer/src'
const read = (p: string): string => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n') // tolerate CRLF working-tree copies (git autocrlf)
function walk(dir: string, ext: RegExp, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, ext, out)
    else if (ext.test(e.name)) out.push(p)
  }
  return out
}

// ---------------------------------------------------------------- the renderer's prose strings (TypeScript AST)
// JSX text, the string values of title / aria-label / placeholder / label / alt attributes, and other string or template literals that read as prose
// (a space between letters, not a class list / CSS / SQL).
interface Visible {
  file: string
  line: number
  text: string
}
const visible: Visible[] = []
const PROSE_ATTR = new Set(['title', 'aria-label', 'placeholder', 'label', 'alt'])
for (const file of walk(R, /\.tsx?$/)) {
  const src = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const name = path.relative(R, file).split(path.sep).join('/')
  const add = (node: ts.Node, text: string): void => {
    const t = text.replace(/\s+/g, ' ').trim()
    if (t) visible.push({ file: name, line: src.getLineAndCharacterOfPosition(node.getStart()).line + 1, text: t })
  }
  const prose = (t: string): boolean => /[A-Za-z] [A-Za-z]/.test(t) && !/^bs-|[{};]|:\s*\d|SELECT |var\(--/.test(t)
  const visit = (n: ts.Node): void => {
    if (ts.isJsxText(n)) add(n, n.text)
    else if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && !ts.isImportDeclaration(n.parent)) {
      const attr = ts.isJsxAttribute(n.parent) ? n.parent.name.getText() : null
      if ((attr && PROSE_ATTR.has(attr)) || (!attr && prose(n.text))) add(n, n.text)
    } else if (ts.isTemplateExpression(n)) {
      const t = n.head.text + n.templateSpans.map((s) => ` ${s.literal.text}`).join('')
      if (prose(t)) add(n, t)
    }
    ts.forEachChild(n, visit)
  }
  visit(src)
}
const texts = visible.map((v) => v.text)
const shown = (t: string): boolean => texts.some((x) => x.includes(t))

// ---------------------------------------------------------------- UI-14 figure page white in every theme
check(FIGURE_PAGE_FILL === '#ffffff', 'UI-14: the page fill is the fixed white of the export')
const chromes = THEMES.map((t) => {
  const tokens = completeTokens(t) as Record<string, string>
  return { id: t.id, chrome: editorChromeFrom((name) => tokens[name] ?? '') , tokens }
})
check(chromes.every((c) => c.chrome.header === c.tokens['bg-sunken'] && c.chrome.headerText === c.tokens['text-2'] && c.chrome.accent === c.tokens['accent-fill']), 'UI-14: headers / labels / selection read each theme\'s tokens (the selection: accent-fill, Prompt 277 SURF-3, under on-accent text)')
check(new Set(chromes.map((c) => c.chrome.header)).size > 1, `UI-14: the header colour differs between themes (${chromes.map((c) => `${c.id} ${c.chrome.header}`).join(', ')})`)
const light = chromes.find((c) => c.id === 'lightModern')!.chrome
check(JSON.stringify(light) === JSON.stringify(LIGHT_EDITOR_CHROME), 'UI-14: Light Modern resolves to exactly the colours the editor drew before (pixel-identical)')
check(JSON.stringify(editorChromeFrom(() => '')) === JSON.stringify(LIGHT_EDITOR_CHROME), 'UI-14: unset tokens fall back to the Light Modern colours')
check(withAlpha('#2563eb', 0.15) === 'rgba(37, 99, 235, 0.15)' && withAlpha('#fff', 0.5) === 'rgba(255, 255, 255, 0.5)' && withAlpha('red', 0.2) === 'red', 'UI-14: withAlpha')
const fgc = read(`${R}/components/figures/FigureGridCanvas.tsx`)
check(!/#f3f4f6|#374151|rgba\(37, 99, 235|'#2563eb'/.test(fgc), 'UI-14: the editor draws no fixed header / label / selection colour any more')
const pageAt = fgc.indexOf('ctx.fillRect(0, 0, totalWidth, totalHeight)')
const fillsAt = fgc.indexOf('for (const fill of cellFillRects(rows, panel.cellsByRow, panel.groupsById, layout))')
const gateAt = fgc.indexOf('if (!hideGridlines) {\n      ctx.fillStyle = chrome.header')
check(pageAt > gateAt && pageAt < fillsAt && /ctx\.fillStyle = FIGURE_PAGE_FILL\s*\n\s*ctx\.fillRect\(0, 0, totalWidth, totalHeight\)/.test(fgc), 'UI-14: the page is painted white under the cell fills, outside the hideGridlines gate')
check((fgc.match(/ctx\.fillStyle = FIGURE_PAGE_FILL/g) ?? []).length === 3, 'UI-14: the live crop-drag redraw clears to the white page too (2 sites)')
check(/themeRevision\n\s*\]\)/.test(fgc) && /useThemeRevision\(\)/.test(fgc), 'UI-14: the editor redraws when the theme changes')
const exportSources = ['components/figures/figureExport.ts', 'components/figures/chartDraw.ts'].map((f) => read(`${R}/${f}`)).join('\n')
check(!/figurePage|useThemeRevision|readEditorChrome/.test(exportSources), 'UI-14: the export code reads nothing of the editor chrome (exports unchanged)')

// ---------------------------------------------------------------- UI-15 / UI-16
const app = read(`${R}/App.tsx`)
check(/!hasOpenImage \? \([\s\S]{0,400}Open an image to adjust it\./.test(app), 'UI-15: with no image open the Adjustments strip says `Open an image to adjust it.`')
const transfer = read(`${R}/components/transfer/TransferEditsSection.tsx`)
check(transfer.lastIndexOf('Replace image') > transfer.indexOf('</InspectorSection>') && transfer.indexOf('Copy all edits') < transfer.indexOf('</InspectorSection>') && transfer.includes('bs-replace-image-row'), 'UI-16: `Replace image` is its own row after the Transfer edits section')
check(read(`${R}/components/filesystem/TreeRow.tsx`).includes("label: 'Replace image'"), 'UI-16: the image\'s tree menu offers `Replace image`')

// ---------------------------------------------------------------- UI-17 one name: figure
const PANEL_OK = [/Trend shapes/i, /^Panel preview did not/, /Failed to read panel preview/] // UI panes / internal errors, not a figure's name
const panelWords = visible.filter((v) => /\bpanels?\b/i.test(v.text) && /^(components\/(figures|gallery)|App\.tsx)/.test(v.file) && !PANEL_OK.some((r) => r.test(v.text)))
check(panelWords.length === 0, `UI-17: no visible \`panel\` naming a figure in My Figures / Gallery (${panelWords.map((v) => `${v.file}:${v.line} "${v.text}"`).join(' | ') || 'none'})`)
check(shown('New figure ▾') && !shown('New panel ▾') && shown('Select a figure on the left or create a new one.') && /'Create figure'/.test(read(`${R}/components/figures/NewPanelForm.tsx`)), 'UI-17: `New figure ▾`, the empty sentence, `Create figure`')
check(read('src/main/db/figurePanelRepository.ts').includes('return `Untitled figure ${count + 1}`'), 'UI-17: a new figure is called `Untitled figure N`')

// ---------------------------------------------------------------- UI-18 dates fit, pinned Created rule kept
const ROW_PAD = 6, DATE = 96, SCROLLBAR = 17
const figName = defaultNameColumnWidth(FIGURE_LIST_PANE_DEFAULT_WIDTH)
check(ROW_PAD + figName + DATE <= FIGURE_LIST_PANE_DEFAULT_WIDTH - SCROLLBAR, `UI-18: in the 220px figure list the Edited date ends at ${ROW_PAD + figName + DATE}px, inside the pane less a scrollbar`)
check(ROW_PAD + figName + DATE + EDITED_TRAILING_SPACE_PX > FIGURE_LIST_PANE_DEFAULT_WIDTH, 'UI-18: Created still starts just past the figure list (scroll to reveal)')
check(defaultNameColumnWidth(300) === NAME_COLUMN_DEFAULT_WIDTH && ROW_PAD + NAME_COLUMN_DEFAULT_WIDTH + DATE <= 300 - SCROLLBAR, 'UI-18: the 300px U&L tree keeps its 160px Name column and its Edited date fits')
check(/initialWidth=\{FIGURE_LIST_PANE_DEFAULT_WIDTH\}/.test(read(`${R}/components/figures/MyFiguresView.tsx`)), 'UI-18: the figure list pane opens at the width the default Name column is sized for')

// ---------------------------------------------------------------- UI-19
// Prompt 322 (WN-1): the empty Prepare centre is now the welcome page (it replaced the workflow map and the plain message); its `Import images` card button opens the OS dialog
const welcomePage = read(`${R}/components/welcome/WelcomePage.tsx`)
check(/\{welcomeInCanvas && <WelcomePage viewOnly=\{viewOnly\} actions=\{welcomeActions\} \/>\}/.test(app) && /onImport: \(\) => \{[\s\S]{0,300}browseNative\(undefined\)/.test(app) && /data-welcome-action="import" onClick=\{actions\.onImport\}[^>]*>Import images</.test(welcomePage), 'UI-19: the empty Prepare centre (the welcome page) has `Import images` (the OS dialog)')
const mfv = read(`${R}/components/figures/MyFiguresView.tsx`)
// Prompt 318 (AL-1): the empty My Figures centre is now the Assemble landing page (AssembleLanding.tsx); its `New figure` is primary and not rendered in a review package
const landing = read(`${R}/components/figures/AssembleLanding.tsx`)
check(/<AssembleLanding/.test(mfv) && /viewOnly=\{viewOnly\}/.test(mfv) && /\{!viewOnly && \(/.test(landing) && /bs-btn bs-btn--primary" onClick=\{onNewFigure\}>\{asTemplate \? 'New template' : 'New figure'\}/.test(landing), 'UI-19: the empty My Figures centre (the Assemble landing page) has `New figure` (not rendered in a review package, Prompt 174)')

// ---------------------------------------------------------------- UI-20 hidden folders
check(['.cache', '.anaconda', '$RECYCLE.BIN', 'AppData', 'System Volume Information'].every(isHiddenFolderName) && !['Blots', 'Raw data', 'cache', 'appdata2'].some(isHiddenFolderName), 'UI-20: the name rules')
const rows = [{ type: 'directory' as const, hidden: true, n: 'h' }, { type: 'directory' as const, n: 'd' }, { type: 'file' as const, hidden: true, n: 'f' }]
check(withoutHiddenFolders(rows, false).map((r) => r.n).join() === 'd,f' && withoutHiddenFolders(rows, true).length === 3, 'UI-20: hidden folders go unless shown; files are untouched')
const attribSample = 'A                    C:\\Users\\x\\.bash_history\n                     C:\\Users\\x\\.cache\n    H                C:\\Users\\x\\AppData\n   SH        I       C:\\Users\\x\\My Documents\n                     C:\\Users\\x\\Documents\n'
const parsed = hiddenNamesFromAttrib(attribSample)
check([...parsed].sort().join() === 'appdata,my documents', `UI-20: attrib output parsed (${[...parsed].join(', ')})`)
check(DEFAULT_SETTINGS.importShowHiddenFolders === false && /importShowHiddenFolders: value\.importShowHiddenFolders === true/.test(read('src/main/settings/appSettings.ts')), 'UI-20: `Show hidden folders` is a remembered setting, off by default')
check(/Show hidden folders/.test(read(`${R}/components/fileNav/ImportStrip.tsx`)) && /withoutHiddenFolders\(imagesOnly/.test(read(`${R}/components/fileNav/useFileNavigator.ts`)), 'UI-20: the places menu toggles it; the visible rows (the range-selection space) are filtered')

async function liveListing(): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-ui20-'))
  try {
    for (const d of ['.cache', 'Blots', 'secret']) fs.mkdirSync(path.join(dir, d))
    fs.writeFileSync(path.join(dir, '.dotfile.png'), 'x')
    let osHiddenSet = false
    if (process.platform === 'win32') {
      try {
        execFileSync('attrib', ['+h', path.join(dir, 'secret')], { windowsHide: true })
        osHiddenSet = true
      } catch {
        // attrib unavailable: the name rules are still checked
      }
    }
    const listed = await listDirectory(dir)
    const flag = (n: string): boolean | undefined => listed.entries.find((e) => e.name === n)?.hidden
    check(flag('.cache') === true && flag('Blots') === undefined && flag('.dotfile.png') === undefined, 'UI-20: a real listing flags the dot-folder, not the ordinary folder, and never a file')
    if (osHiddenSet) check(flag('secret') === true, 'UI-20: a real Windows-hidden folder (attrib +h) is flagged')
    else log.push('  note not on Windows (or attrib unavailable): the OS hidden attribute was not exercised')
    const shownNames = withoutHiddenFolders(listed.entries, false).map((e) => e.name).sort().join()
    check(shownNames === (osHiddenSet ? '.dotfile.png,Blots' : '.dotfile.png,Blots,secret'), `UI-20: by default the browser shows ${shownNames}`)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

// ---------------------------------------------------------------- UI-21 Settings order
// Prompt 250 (SP-1): the sections are pages; their titles and order are the page table's (shared/settingsPages.ts), drawn in the same order in SettingsModal
const pageTitles = new Map([...read('src/shared/settingsPages.ts').matchAll(/id: '(\w+)', title: '([^']+)'/g)].map((m) => [m[1], m[2]]))
const order = [...read(`${R}/components/SettingsModal.tsx`).matchAll(/<SettingsSection page="(\w+)"/g)].map((m) => pageTitles.get(m[1]) ?? m[1])
check(order.join() === [...pageTitles.values()].join(), `SP-2: the pages are drawn in the list's order (${order.join(' > ')})`)
check(order.slice(0, 5).join() === 'General,Appearance,Save,Signing,Display' /* Prompt 298: Signing after Save (OB-S1); Prompt 317: General first */ && order[order.length - 1] === 'Text prediction', `UI-21: Settings order ${order.join(' > ')}`)

// ---------------------------------------------------------------- UI-22 Quantify dot
const toolbar = read(`${R}/components/canvas/CropToolbar.tsx`)
const toolbarCss = read(`${R}/components/canvas/CropToolbar.css`)
check(/mode\.quantMode \? 'bs-crop-toolbar-btn--quantify-on' : ''/.test(toolbar) && !/quantify-dot/.test(toolbar) && /regionsOutline \? 'bs-crop-toolbar-btn--quantify-regions'/.test(toolbar), 'UQ-2 (Prompt 313): Quantify mode and an image with regions both show the orange outline; the dot is gone')
check(/\.bs-btn\.bs-crop-toolbar-btn--quantify \{[^}]*border-radius: 999px/.test(toolbarCss) && /\.bs-crop-toolbar-btn--quantify \{[^}]*position: relative/.test(toolbarCss), 'UQ-1 (Prompt 313): the Quantify button is a pill in every state')

// ---------------------------------------------------------------- UI-23 Gallery counts
const galleryCss = read(`${R}/components/gallery/GalleryView.css`)
check(/\.bs-gallery-facet-count, \.bs-gallery-facet ul button\.is-on \.bs-gallery-facet-count \{ color: var\(--bs-(?:text-faint|fg-muted)\); font-weight: 400;/.test(galleryCss) /* CS-2 (Prompt 314): one secondary-text grey */ && (galleryCss.match(/facet-count/g) ?? []).length === 2, 'UI-23: one muted colour and weight for every facet count, also on a selected row')
const sidebar = read(`${R}/components/gallery/GallerySidebar.tsx`)
check((sidebar.match(/className="bs-gallery-facet-count"/g) ?? []).length === 5 && !/facet-count[^"]*--/.test(sidebar), 'UI-23: every count (Quick, Tags / Proteins, Date year and month, Folder) uses that one class')

// ---------------------------------------------------------------- UI-24 British spelling
const US = /\b(unlabeled|labeled|labeling|colou?rs? ?|colored|coloring|normaliz\w*|grays?|grayscale|center(s|ed|ing)?|analyz\w*|organiz\w*|behaviors?|favorites?|customiz\w*|recogniz\w*|optimiz\w*|canceled|canceling|summariz\w*|visualiz\w*|neighbors?)\b/i
const US_EXEMPT = [/Dual Color|Color Prestained|Color Emoji/, /^(left|right|center|top|bottom|middle)( |$)/] // vendor product names, font names, CSS keywords
const us = visible.filter((v) => US.test(v.text) && !/colour/i.test(v.text.match(US)![0]) && !US_EXEMPT.some((r) => r.test(v.text)))
check(us.length === 0, `UI-24: no US spelling in visible strings (${us.map((v) => `${v.file}:${v.line} "${v.text.slice(0, 60)}"`).join(' | ') || 'none'})`)
check(shown('Unlabelled target') && shown('Unlabelled entry') && shown('Unlabelled crop'), 'UI-24: `Unlabelled …` placeholders')

// ---------------------------------------------------------------- UI-25 chooser primary
check(chooserPrimary(0) === 'create' && chooserPrimary(1) === 'open' && chooserPrimary(5) === 'open', 'UI-25: primary = `Open existing library` with recents, `Create new library` without')
const chooser = read(`${R}/components/library/LibraryChooserScreen.tsx`)
check(/chooserPrimary\(status\.recentLibraries\.length\)/.test(chooser) && (chooser.match(/bs-library-chooser-btn--primary/g) ?? []).length === 2 && !/className="bs-library-chooser-btn bs-library-chooser-btn--primary"/.test(chooser), 'UI-25: the chooser applies the choice; no button is primary unconditionally')

// ---------------------------------------------------------------- UI-26 Spill
const flatViewLeft = walk('src', /\.(tsx?|css)$/).filter((f) => /Flat view|flat view|`Flat` switch/.test(read(f)))
check(flatViewLeft.length === 0, `UI-26: no source says Flat view any more (${flatViewLeft.join(', ') || 'none'})`)
check(/title="Spill: show all items without folders"/.test(read(`${R}/components/filesystem/FlatToggle.tsx`)), 'UI-26: the toggle reads Spill')

void liveListing().then(
  () => {
    console.log(log.join('\n'))
    if (failures > 0) {
      console.error(`verify-ui-design-laws: ${failures} check(s) FAILED`)
      process.exit(1)
    }
    console.log('verify-ui-design-laws: all checks passed')
  },
  (error: unknown) => {
    console.log(log.join('\n'))
    console.error(error)
    process.exit(1)
  }
)
