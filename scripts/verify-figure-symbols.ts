// Prompt 309 (spec Rev 338 FE-5): the figure symbols (Prompt 324, SY-2: the Shapes tab's `Symbols` group; was `Insert symbol ▾`).
//   - the table (src/shared/figureSymbols.ts) holds exactly the contract's 15 ids and characters, in its order;
//   - inserting at the caret / over a selection / with no caret (the whole text), and storing each symbol as ordinary cell text (one undo step);
//   - the REAL exporter (hidden window): every symbol is text in the SVG (in the cell's own font, size and colour) and is drawn in the PNG (ink in its
//     cell); the PDF printed from that SVG by the app's writer holds every symbol as text (ToUnicode) with a font embedded for it;
//   - the font check: which figure fonts lack which symbols on this computer (the system symbol font draws those; reported in the log);
//   - source: the Shapes tab's `Symbols` group (keyboard reachable, a press keeps the caret, drag onto a cell); the toolbar button is gone.
// Synthetic library in a temp folder.   npm run verify -- --lane 309 --only figure-symbols --timeout 300
import { app, type BrowserWindow } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createBlankPanel, getPanelWithContents, updateCellText, applyCellStylePatch } from '../src/main/db/figurePanelRepository'
import { undo } from '../src/main/db/mutate'
import { writeFiguresPdf } from '../src/main/export/figurePdf'
import { pdfEmbeddedFontFamilies } from '../src/main/export/figurePdfCore'
import { FIGURE_SYMBOLS, FIGURE_SYMBOL_CHARS, figureSymbolChar, insertSymbolText, isFigureSymbolId } from '../src/shared/figureSymbols'
import { exportContents, openExporterWindow } from './helpers/realExporterPage'
import { pdfObjects, pdfText } from './helpers/pdfRead'

let failures = 0
const log: string[] = []
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const read = (rel: string): string => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8')
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-309-symbols-'))

// the contract (spec Rev 338 FE-5), written out here on purpose
const CONTRACT: Array<[string, string]> = [
  ['pointer-right', '▶'], ['pointer-left', '◀'], ['pointer-up', '▲'], ['pointer-down', '▼'],
  ['pointer-right-open', '▷'], ['pointer-left-open', '◁'], ['pointer-up-open', '△'], ['pointer-down-open', '▽'],
  ['asterisk', '*'], ['double-asterisk', '**'], ['hash', '#'], ['dagger', '†'], ['dot', '●'], ['circle', '○'], ['star', '★']
]

function tableChecks(): void {
  log.push('1. the symbol table and the insertion rule')
  check(JSON.stringify(FIGURE_SYMBOLS.map((s) => [s.id, s.char])) === JSON.stringify(CONTRACT), 'exactly the contract\'s ids and characters, in its order')
  check(CONTRACT.every(([id, ch]) => isFigureSymbolId(id) && figureSymbolChar(id as never) === ch && FIGURE_SYMBOL_CHARS[id as keyof typeof FIGURE_SYMBOL_CHARS] === ch) && !isFigureSymbolId('arrow'), 'the id -> character table and the id check')
  check(FIGURE_SYMBOLS.every((s) => /^[A-Z][a-z ]+$/.test(s.label)), 'every entry has a sentence-case name')
  const a = insertSymbolText('Lane 1', { start: 4, end: 4 }, '▶')
  check(a.value === 'Lane▶ 1' && a.caret === 5, 'inserted at the caret, the caret after it')
  const b = insertSymbolText('ab cd', { start: 1, end: 4 }, '**')
  check(b.value === 'a**d' && b.caret === 3, 'a selection is replaced by the symbol')
  const c = insertSymbolText('xy', null, '†')
  check(c.value === 'xy†' && c.caret === 3, 'no selection known: at the end')
}

// Prompt 324 (spec Rev 343 SY-1, SY-2) CHANGED THESE CHECKS: the `Insert symbol ▾` toolbar menu is gone; the same symbols are the Shapes tab's `Symbols` group
function sourceChecks(): void {
  log.push('2. the Shapes tab\'s Symbols group')
  const canvas = read('src/renderer/src/components/figures/FigureGridCanvas.tsx')
  const panel = read('src/renderer/src/components/figures/TrendShapesPanel.tsx')
  check(!fs.existsSync(path.join(__dirname, '..', '..', 'src/renderer/src/components/figures/InsertSymbolMenu.tsx')) && !/InsertSymbolMenu|data-toolbar="insert-symbol"|data-insert-symbol-menu/.test(canvas), 'SY-2: the `Insert symbol ▾` toolbar button and its menu are gone')
  check(/>Symbols<\/div>/.test(panel) && /\{FIGURE_SYMBOLS\.map\(\(symbol\) =>/.test(panel) && /className="bs-trend-shapes-icon bs-trend-shapes-symbol"/.test(panel) && /\{symbol\.char\}/.test(panel), 'SY-2: a `Symbols` group in the Shapes tab: the FE-5 set as real glyphs on the panel\'s tiles')
  check(/data-symbol-id=\{symbol\.id\}/.test(panel) && /aria-label=\{symbol\.label\}/.test(panel) && /role="button"/.test(panel) && /tabIndex=\{0\}/.test(panel) && /event\.key === 'Enter' \|\| event\.key === ' '/.test(panel), 'the tiles keep the ids, are named, and work by keyboard (Tab, Enter / Space)')
  check(/document\.activeElement instanceof HTMLTextAreaElement\) event\.preventDefault\(\)/.test(panel), 'a press while a cell is edited keeps its caret')
  check(/setData\(FIGURE_SYMBOL_DRAG_MIME_TYPE, symbol\.id\)/.test(panel) && /types\.includes\(FIGURE_SYMBOL_DRAG_MIME_TYPE\)/.test(canvas) && /figureSymbolById\(e\.dataTransfer\.getData\(FIGURE_SYMBOL_DRAG_MIME_TYPE\)\)/.test(canvas), 'SY-2 DEFAULT: a tile drags onto a cell')
  check(/insertSymbolText\(editingText, editingSelection, symbol\.char\)/.test(canvas) && /shiftRangesAcrossEdit\(editingStyleRanges, editingText, inserted\.value, \{ inheritInsertion: true \}\)/.test(canvas), 'while editing: inserted at the caret, ranges shifted as for typing')
  check(/window\.api\.figurePanels\.updateCellText\(cell\.id, symbol\.char, '\[\]', '\[\]'\)/.test(canvas), 'not editing: the symbol becomes the cell\'s whole text')
  check(/setSymbolInsertWriter\(\(symbol\) => insertFigureSymbolRef\.current\(symbol\)\)/.test(canvas) && /document\.getElementById\('bs-trend-shapes-panel'\)\?\.contains\(target\) === true/.test(canvas), 'SY-1: the group inserts through the open figure, and a press in the Shapes tab does not clear the cell selection (the old menu\'s bug)')
  check(/\.bs-trend-shapes-symbol-glyph \{[^}]*font-size: var\(--bs-font-16\)/.test(read('src/renderer/src/components/figures/CropBrowser.css')), 'symbols are drawn at 16 px')
}

// which of the symbols each figure font lacks (its cmap), for the log and the report
function cmapOf(file: string): Set<number> | null {
  if (!fs.existsSync(file)) return null
  const b = fs.readFileSync(file)
  let off = 0
  if (b.toString('ascii', 0, 4) === 'ttcf') off = b.readUInt32BE(12)
  const n = b.readUInt16BE(off + 4)
  let cmap = -1
  for (let i = 0; i < n; i++) {
    const r = off + 12 + i * 16
    if (b.toString('ascii', r, r + 4) === 'cmap') cmap = b.readUInt32BE(r + 8)
  }
  if (cmap < 0) return null
  const set = new Set<number>()
  const tables = b.readUInt16BE(cmap + 2)
  for (let i = 0; i < tables; i++) {
    const pid = b.readUInt16BE(cmap + 4 + i * 8)
    const so = cmap + b.readUInt32BE(cmap + 8 + i * 8)
    if (pid !== 3 || b.readUInt16BE(so) !== 4) continue
    const segX2 = b.readUInt16BE(so + 6)
    const endO = so + 14
    const startO = endO + segX2 + 2
    const deltaO = startO + segX2
    const roO = deltaO + segX2
    for (let s = 0; s < segX2 / 2; s++) {
      const e = b.readUInt16BE(endO + s * 2)
      const st = b.readUInt16BE(startO + s * 2)
      const d = b.readInt16BE(deltaO + s * 2)
      const ro = b.readUInt16BE(roO + s * 2)
      for (let ch = st; ch <= e && ch !== 0xffff; ch++) {
        let g = ro === 0 ? (ch + d) & 0xffff : b.readUInt16BE(roO + s * 2 + ro + (ch - st) * 2)
        if (ro !== 0 && g) g = (g + d) & 0xffff
        if (g) set.add(ch)
      }
    }
  }
  return set
}
function fontChecks(): void {
  log.push('3. the figure fonts on this computer (glyphs a font lacks are drawn from the system symbol font)')
  const dir = path.join(process.env['WINDIR'] ?? 'C:\\Windows', 'Fonts')
  const fonts: Array<[string, string]> = [['Arial', 'arial.ttf'], ['Times New Roman', 'times.ttf'], ['Georgia', 'georgia.ttf'], ['Calibri', 'calibri.ttf'], ['Courier New', 'cour.ttf'], ['Verdana', 'verdana.ttf'], ['Segoe UI Symbol', 'seguisym.ttf']]
  for (const [name, file] of fonts) {
    const set = cmapOf(path.join(dir, file))
    if (!set) {
      log.push(`  info ${name}: not on this computer`)
      continue
    }
    const lacking = CONTRACT.map(([, ch]) => ch).filter((ch) => [...ch].some((c) => !set.has(c.codePointAt(0)!)))
    log.push(`  info ${name}: ${lacking.length === 0 ? 'every symbol' : `lacks ${lacking.join(' ')}`}`)
    if (name === 'Segoe UI Symbol') check(lacking.length === 0, 'the system symbol font has every symbol')
  }
}

async function inkIn(pngB64: string, rect: { x: number; y: number; width: number; height: number }, scale: number): Promise<number> {
  const { data, info } = await sharp(Buffer.from(pngB64, 'base64')).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  let ink = 0
  for (let y = Math.floor(rect.y * scale); y < Math.ceil((rect.y + rect.height) * scale) && y < info.height; y++) {
    for (let x = Math.floor(rect.x * scale); x < Math.ceil((rect.x + rect.width) * scale) && x < info.width; x++) {
      const i = (y * info.width + x) * 4
      if (data[i + 3] > 100 && (data[i] + data[i + 1] + data[i + 2]) / 3 < 200) ink++
    }
  }
  return ink
}

async function dbAndExportChecks(win: BrowserWindow): Promise<void> {
  log.push('4. stored as cell text, one undo step each')
  const root = path.join(TMP, 'lib')
  const db = openOrCreateProjectDatabase(root)
  try {
    const fig = createBlankPanel(db, { parentId: null, title: 'Symbols', numLanes: 15, notes: '', tagNames: [] }).id
    let contents = getPanelWithContents(db, fig)!
    const top = contents.rows[0]
    const cells = contents.cells.filter((c) => c.row_id === top.id).sort((x, y) => x.column_start - y.column_start)
    check(cells.length >= CONTRACT.length, `a row with ${cells.length} cells for the ${CONTRACT.length} symbols`)
    const widths = JSON.stringify(cells.map(() => 40))
    db.prepare('UPDATE figure_panels SET column_widths_json = ? WHERE id = ?').run(widths, fig)
    // one cell as a whole-text insert, then undo -> empty again
    updateCellText(db, cells[0].id, figureSymbolChar('star'), '[]', '[]')
    undo(db)
    check((db.prepare('SELECT text_value FROM figure_cells WHERE id = ?').get(cells[0].id) as { text_value: string | null }).text_value === null, 'one undo removes an inserted symbol')
    CONTRACT.forEach(([, ch], i) => updateCellText(db, cells[i].id, ch, '[]', '[]'))
    applyCellStylePatch(db, [cells[0].id], JSON.stringify({ color: '#cc0000', fontSize: 20 }))
    contents = getPanelWithContents(db, fig)!
    check(CONTRACT.every(([, ch], i) => contents.cells.find((c) => c.id === cells[i].id)?.text_value === ch && contents.cells.find((c) => c.id === cells[i].id)?.content_type === 'text'), 'each symbol is the text of its cell')

    log.push('5. the real exporter: SVG and PNG')
    const out = await exportContents(win, contents)
    const texts = [...out.svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map((m) => m[0])
    const decoded = (s: string): string => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    for (const [id, ch] of CONTRACT) check(texts.some((t) => decoded(t).trim() === ch), `SVG: ${id} (${ch}) is text`)
    const red = texts.find((t) => decoded(t).trim() === '▶') ?? ''
    check(/fill="#cc0000"/.test(red) && /font-size="20"/.test(red), 'SVG: the symbol takes the cell\'s colour and size')
    // PNG: ink inside every symbol's cell (3 pixels per figure unit)
    const meta = await sharp(Buffer.from(out.png, 'base64')).metadata()
    const svgWidth = Number(/<svg\b[^>]*\swidth="([\d.]+)"/.exec(out.svg)?.[1])
    const scale = (meta.width ?? 0) / svgWidth
    const xs = [...out.svg.matchAll(/<text\b[^>]*\sx="([\d.]+)"[^>]*>([\s\S]*?)<\/text>/g)].map((m) => ({ x: Number(m[1]), text: decoded(m[2]).trim() }))
    let allInked = true
    const missingInk: string[] = []
    for (const [, ch] of CONTRACT) {
      const at = xs.find((t) => t.text === ch)
      if (!at) {
        allInked = false
        missingInk.push(ch)
        continue
      }
      const ink = await inkIn(out.png, { x: at.x - 18, y: 0, width: 36, height: Number(/<svg\b[^>]*\sheight="([\d.]+)"/.exec(out.svg)?.[1]) }, scale)
      if (ink < 3) {
        allInked = false
        missingInk.push(ch)
      }
    }
    check(Number.isFinite(scale) && scale > 0 && allInked, `PNG: every symbol is drawn (ink in its cell)${missingInk.length ? `; none for ${missingInk.join(' ')}` : ''}`)

    log.push('6. the PDF (the app\'s writer, printed from the SVG)')
    const file = path.join(TMP, 'symbols.pdf')
    await writeFiguresPdf(db, root, { filePath: file, title: 'Symbols', pages: [{ panelId: fig, svg: out.svg, layout: null, failedCropCells: 0, sourceChangedSinceLock: false }], pageSize: 'figure', background: 'white', appVersion: '0.3.9-test', noPassport: true })
    const pdf = fs.readFileSync(file)
    const shown = pdfText(pdfObjects(pdf)).replace(/\s+/g, '')
    const lacking = CONTRACT.filter(([, ch]) => !shown.includes(ch)).map(([, ch]) => ch)
    check(lacking.length === 0, `PDF: every symbol is text in the PDF${lacking.length ? ` (missing ${lacking.join(' ')}; decoded "${shown.slice(0, 80)}")` : ''}`)
    const embedded = pdfEmbeddedFontFamilies(pdf)
    log.push(`  info PDF fonts embedded: ${embedded.join(', ')}`)
    check(embedded.length >= 1, 'PDF: the fonts that draw them are embedded')
  } finally {
    db.close()
  }
}

app.whenReady().then(async () => {
  let win: BrowserWindow | null = null
  try {
    tableChecks()
    sourceChecks()
    fontChecks()
    win = await openExporterWindow(path.join(TMP, 'page'))
    await dbAndExportChecks(win)
  } catch (error) {
    failures++
    log.push(`  FAIL threw: ${error instanceof Error ? error.stack : String(error)}`)
  }
  win?.destroy()
  console.log(log.join('\n'))
  fs.rmSync(TMP, { recursive: true, force: true })
  if (failures === 0) console.log('verify-figure-symbols: all checks passed')
  else console.log(`verify-figure-symbols: ${failures} check(s) FAILED`)
  app.exit(failures === 0 ? 0 : 1)
})
