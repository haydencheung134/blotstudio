// Prompt 272 (spec Rev 326 FF-1, RN-3) - the library's Figures folder, through the app's own writer (the PDF printed by the hidden-window path, no app window):
//   1. a write puts `<figure>.pdf` (a real PDF, no passport written for it) and `<figure>.png` in `Figures/<My Figures folders>/<figure>/`, with the hidden id file;
//   2. a renamed figure renames its folder and files at the next write; a moved one moves it (empty folders left behind are removed); a name clash gets ` (2)`;
//   3. a figure in the Recycle Bin loses its folder (pruned); restored, it is listed for writing again and written back;
//   4. `Write all figures now` = every live figure in figuresForFolder, written one after another; a long path shortens the names (240 characters).
//   npm run verify -- --lane 272 --only figures-folder --timeout 300
import { app } from 'electron'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import type Database from 'better-sqlite3'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createBlankPanel } from '../src/main/db/figurePanelRepository'
import { createFolder, renameItem } from '../src/main/db/filesystemRepository'
import { FIGURE_ID_FILE, FIGURES_DIR, figureFolderParts, figuresForFolder, pruneFiguresFolder, restoredFigures, scanFigureFolders, writeFigureFolder } from '../src/main/storage/figuresFolder'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120" viewBox="0 0 240 120"><rect x="10" y="10" width="100" height="50" fill="#204080"/><text x="20" y="100" font-family="Arial" font-size="14">GAPDH 37 kDa</text></svg>'

async function run(): Promise<void> {
  const prefix = process.env.BS_TEMP_PREFIX ?? 'bs'
  const base = mkdtempSync(path.join(tmpdir(), `${prefix}-272-figures-`))
  const root = path.join(base, 'Library')
  let db: Database.Database | null = null
  try {
    db = openOrCreateProjectDatabase(root)
    const d = db
    const png = await sharp({ create: { width: 72, height: 36, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 0 } } }).png().toBuffer()
    const write = (panelId: string) => writeFigureFolder(d, root, { panelId, svg: SVG, layout: null, png, pageSize: 'figure', background: 'transparent', appVersion: '0.3.4-test' })
    const folder = createFolder(d, null).id
    renameItem(d, folder, 'Paper 1')
    const fig = createBlankPanel(d, { parentId: folder, title: 'Figure 2: GAPDH', numLanes: 3, notes: '', tagNames: [] }).id

    // ---------------------------------------------------------------- 1. PDF + PNG in the right folder
    const first = await write(fig)
    const dir = path.join(root, FIGURES_DIR, 'Paper 1', 'Figure 2 GAPDH')
    assert(first.state === 'written' && first.folder === `${FIGURES_DIR}/Paper 1/Figure 2 GAPDH`, `written into Figures/<folder>/<figure> (${JSON.stringify(first)})`)
    const pdf = readFileSync(path.join(dir, 'Figure 2 GAPDH.pdf'))
    assert(pdf.subarray(0, 5).toString() === '%PDF-' && pdf.length > 500, 'a real PDF')
    assert(readFileSync(path.join(dir, 'Figure 2 GAPDH.png')).equals(png), 'the PNG as rendered')
    assert(readFileSync(path.join(dir, FIGURE_ID_FILE), 'utf8').trim() === fig, 'the id file ties the folder to its figure')
    assert(!existsSync(path.join(root, 'passports')), 'no passport is written for the Figures folder copy')
    assert(readdirSync(dir).filter((n) => !n.startsWith('.')).sort().join() === 'Figure 2 GAPDH.pdf,Figure 2 GAPDH.png', `nothing else in the folder (${readdirSync(dir).join(', ')})`)

    // ---------------------------------------------------------------- 2. rename, move, clash
    renameItem(d, fig, 'Figure 2 - loading')
    const renamed = await write(fig)
    const dir2 = path.join(root, FIGURES_DIR, 'Paper 1', 'Figure 2 - loading')
    assert(renamed.state === 'written' && !existsSync(dir) && existsSync(path.join(dir2, 'Figure 2 - loading.pdf')) && existsSync(path.join(dir2, 'Figure 2 - loading.png')), 'a renamed figure renames its folder and files')
    assert(readdirSync(dir2).filter((n) => !n.startsWith('.')).length === 2, 'the files of the old name are gone')
    const other = createFolder(d, null).id
    renameItem(d, other, 'Thesis')
    const inner = createFolder(d, other).id
    renameItem(d, inner, 'Chapter 3')
    d.prepare('UPDATE filesystem_items SET parent_id = ? WHERE id = ?').run(inner, fig)
    const moved = await write(fig)
    const dir3 = path.join(root, FIGURES_DIR, 'Thesis', 'Chapter 3', 'Figure 2 - loading')
    assert(moved.state === 'written' && existsSync(path.join(dir3, 'Figure 2 - loading.pdf')) && !existsSync(dir2), `a moved figure moves its folder (${JSON.stringify(moved)})`)
    assert(!existsSync(path.join(root, FIGURES_DIR, 'Paper 1')), 'the empty folder left behind is removed')
    const twin = createBlankPanel(d, { parentId: inner, title: 'Figure 2 - loading', numLanes: 3, notes: '', tagNames: [] }).id
    const clash = await write(twin)
    assert(clash.state === 'written' && clash.folder.endsWith('Figure 2 - loading (2)') && existsSync(path.join(root, clash.folder, 'Figure 2 - loading.pdf')), `a name clash gets " (2)" (${JSON.stringify(clash)})`)
    const again = await write(fig)
    assert(again.state === 'written' && again.folder.endsWith('Chapter 3/Figure 2 - loading'), 'the first figure keeps its own folder on the next write')

    // ---------------------------------------------------------------- 3. Recycle Bin and restore
    d.prepare('UPDATE filesystem_items SET is_archived = 1 WHERE id = ?').run(twin)
    assert(pruneFiguresFolder(d, root) === 1 && !scanFigureFolders(root).has(twin) && scanFigureFolders(root).has(fig), 'a figure in the Recycle Bin loses its folder; the others stay')
    assert(restoredFigures(d, root).length === 0, 'not listed for writing while still in the bin')
    d.prepare('UPDATE filesystem_items SET is_archived = 0 WHERE id = ?').run(twin)
    const back = restoredFigures(d, root)
    assert(back.length === 1 && back[0].id === twin, 'restored: listed to be written again')
    assert((await write(twin)).state === 'written' && scanFigureFolders(root).has(twin), 'restored: its folder is written again')
    assert(restoredFigures(d, root).length === 0, 'listed only once')
    d.prepare('UPDATE filesystem_items SET is_archived = 1 WHERE id = ?').run(other)
    assert((await write(fig)).state === 'skipped' && !scanFigureFolders(root).has(fig), 'a figure whose folder is in the bin is not written, and its folder goes')
    d.prepare('UPDATE filesystem_items SET is_archived = 0 WHERE id = ?').run(other)

    // ---------------------------------------------------------------- 4. Write all figures now; RN-3
    const third = createBlankPanel(d, { parentId: null, title: 'Top level figure', numLanes: 3, notes: '', tagNames: [] }).id
    const all = figuresForFolder(d)
    assert(all.length === 3 && all.some((f) => f.id === third), `every live figure is listed (${all.map((f) => f.name).join(', ')})`)
    for (const f of all) assert((await write(f.id)).state === 'written', `written: ${f.name}`)
    const folders = scanFigureFolders(root)
    assert(all.every((f) => folders.has(f.id)) && existsSync(path.join(root, FIGURES_DIR, 'Top level figure', 'Top level figure.png')), 'Write all figures now fills the Figures folder')
    const deep = figureFolderParts(path.join(base, 'x'.repeat(120)), { folders: ['A long folder name for the project', 'Another long folder name here'], name: 'A very long figure name that goes on and on for quite a while' })
    const full = path.join(base, 'x'.repeat(120), FIGURES_DIR, ...deep.folders, `${deep.name} (99)`, `${deep.name}.pdf`)
    assert(full.length <= 240, `RN-3: names shortened to fit 240 characters (${full.length}: ${deep.name} / ${deep.folders.join(' / ')})`)
    mkdirSync(path.join(base, 'unused'), { recursive: true })
  } finally {
    try {
      db?.close()
    } catch {
      // closed
    }
    rmSync(base, { recursive: true, force: true })
  }
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(run).then(
  () => {
    console.log('verify-figures-folder: all checks passed')
    app.quit()
  },
  (error) => {
    console.error(error)
    app.exit(1)
  }
)
