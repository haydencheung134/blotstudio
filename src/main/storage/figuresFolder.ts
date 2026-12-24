// Prompt 272 (spec Rev 326 FF-1, RN-3) - the library's readable Figures folder: `<library>/Figures/<My Figures folder path>/<figure name>/<figure name>.pdf` and
// `.png`, written at each Finish save into the library (and by `Write all figures now`) while Settings > Storage `Keep a Figures folder in the library` is on.
// A hidden `.blotstudio-figure-id` file in each figure folder ties it to its figure: a renamed or moved figure renames / moves its folder at its next write;
// a figure in the Recycle Bin (or deleted) loses its folder (pruned here and in the Library index cycle; written again when it is restored). Name clashes get
// ` (2)`. Never written in a review package, while paused, or while another computer holds the library (RN-3). Passports stay in `passports/` (IR-8).
import type Database from 'better-sqlite3'
import { execFile } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { safeFileName } from '../../shared/galleryFileNames'
import type { PdfPageSize } from '../../shared/appSettingsTypes'
import type { ExportLayoutRecord } from '../../shared/passport/passportTypes'
import { archivedHider } from '../db/liveImages'
import { writeFiguresPdf } from '../export/figurePdf'
import { freshOtherNote } from '../library/openNote'
import { isViewOnly } from '../viewOnly'
import { MAX_STORED_PATH } from './originalFiles'

export const FIGURES_DIR = 'Figures'
export const FIGURE_ID_FILE = '.blotstudio-figure-id'
const MIN_PART = 8 // RN-3: a name or folder name is never shortened below this

// RN-3: why nothing of LI-1 / FF-1 may be written now (null = it may)
export function libraryFilesBlocked(root: string, paused: boolean): string | null {
  if (isViewOnly()) return 'a review package is view only'
  if (paused) return 'the library is paused'
  const other = freshOtherNote(root)
  if (other) return `the library is open on another computer (${other.note.computer})`
  return null
}

// the figure's My Figures folder path (top first) and its own name, from the filesystem tree
function figurePlace(db: Database.Database, panelId: string): { folders: string[]; name: string } | null {
  const row = db.prepare("SELECT name, parent_id AS parentId FROM filesystem_items WHERE id = ? AND type = 'figurePanel'").get(panelId) as { name: string; parentId: string | null } | undefined
  if (!row) return null
  const folders: string[] = []
  const seen = new Set<string>()
  let cursor = row.parentId
  while (cursor !== null && !seen.has(cursor)) {
    seen.add(cursor)
    const parent = db.prepare('SELECT name, type, parent_id AS parentId FROM filesystem_items WHERE id = ?').get(cursor) as { name: string; type: string; parentId: string | null } | undefined
    if (!parent) break
    if (parent.type === 'folder') folders.unshift(parent.name)
    cursor = parent.parentId
  }
  return { folders, name: row.name }
}

const shorten = (text: string, max: number): string => (text.length <= max ? text : text.slice(0, Math.max(MIN_PART, max)).replace(/[. ]+$/, '') || text.slice(0, MIN_PART))

// RN-3: the figure name is shortened first, then the folder names (deepest first), until `<root>/Figures/<folders>/<name> (nn)/<name>.pdf` fits in 240
export function figureFolderParts(root: string, place: { folders: string[]; name: string }): { folders: string[]; name: string } {
  const folders = place.folders.map((f) => safeFileName(f, 'folder'))
  let name = safeFileName(place.name, 'figure')
  const length = (): number => path.join(root, FIGURES_DIR, ...folders, `${name} (99)`, `${name}.pdf`).length
  if (length() > MAX_STORED_PATH) name = shorten(name, name.length - Math.ceil((length() - MAX_STORED_PATH) / 2))
  for (let i = folders.length - 1; i >= 0 && length() > MAX_STORED_PATH; i--) folders[i] = shorten(folders[i], folders[i].length - (length() - MAX_STORED_PATH))
  return { folders, name }
}

function readId(dir: string): string | null {
  try {
    return fs.readFileSync(path.join(dir, FIGURE_ID_FILE), 'utf8').trim() || null
  } catch {
    return null
  }
}

// every figure folder under Figures/ (a folder holding the id file), id -> absolute folder
export function scanFigureFolders(root: string): Map<string, string> {
  const out = new Map<string, string>()
  const walk = (dir: string, depth: number): void => {
    if (depth > 24) return
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.')) continue
      const full = path.join(dir, e.name)
      const id = readId(full)
      if (id) {
        if (!out.has(id)) out.set(id, full)
      } else walk(full, depth + 1)
    }
  }
  walk(path.join(root, FIGURES_DIR), 0)
  return out
}

// empty folders left behind by a move or a removal, up to (not including) Figures/
function removeEmptyParents(dir: string, stop: string): void {
  let cursor = dir
  while (path.resolve(cursor).toLowerCase().startsWith(path.resolve(stop).toLowerCase()) && path.resolve(cursor).toLowerCase() !== path.resolve(stop).toLowerCase()) {
    try {
      if (fs.readdirSync(cursor).length > 0) return
      fs.rmdirSync(cursor)
    } catch {
      return
    }
    cursor = path.dirname(cursor)
  }
}

function isLiveFigure(db: Database.Database, panelId: string): boolean {
  const row = db.prepare("SELECT 1 FROM filesystem_items WHERE id = ? AND type = 'figurePanel'").get(panelId)
  return row !== undefined && archivedHider(db, panelId) === null
}

// the figures whose folder was removed because they went to the Recycle Bin: written again when they are restored (`Figures/.blotstudio-removed-figures.json`)
const REMOVED_FILE = '.blotstudio-removed-figures.json'
function readRemoved(root: string): string[] {
  try {
    const list = JSON.parse(fs.readFileSync(path.join(root, FIGURES_DIR, REMOVED_FILE), 'utf8')) as unknown
    return Array.isArray(list) ? list.filter((v): v is string => typeof v === 'string') : []
  } catch {
    return []
  }
}
function writeRemoved(root: string, ids: string[]): void {
  const file = path.join(root, FIGURES_DIR, REMOVED_FILE)
  try {
    if (ids.length === 0) fs.rmSync(file, { force: true })
    else {
      fs.writeFileSync(file, JSON.stringify([...new Set(ids)]), 'utf8') // not given the Hidden attribute: Windows refuses to overwrite a hidden file
    }
  } catch {
    // only the restore's rewrite depends on it
  }
}

// FF-1: the folders of figures in the Recycle Bin (or deleted) are removed. Returns how many.
export function pruneFiguresFolder(db: Database.Database, root: string): number {
  const figuresRoot = path.join(root, FIGURES_DIR)
  if (!fs.existsSync(figuresRoot)) return 0
  let removed = 0
  const ids: string[] = []
  for (const [id, dir] of scanFigureFolders(root)) {
    if (isLiveFigure(db, id)) continue
    try {
      fs.rmSync(dir, { recursive: true, force: true })
      removed++
      ids.push(id)
      removeEmptyParents(path.dirname(dir), figuresRoot)
    } catch {
      // tried again at the next cycle
    }
  }
  if (ids.length > 0 && fs.existsSync(figuresRoot)) writeRemoved(root, [...readRemoved(root), ...ids])
  return removed
}

// FF-1: the figures back from the Recycle Bin whose folder was removed (the caller writes them again); they leave the list
export function restoredFigures(db: Database.Database, root: string): Array<{ id: string; name: string }> {
  const removed = readRemoved(root)
  if (removed.length === 0) return []
  const back = removed.filter((id) => isLiveFigure(db, id))
  const stillGone = removed.filter((id) => db.prepare('SELECT 1 FROM filesystem_items WHERE id = ?').get(id) !== undefined && !back.includes(id))
  writeRemoved(root, stillGone)
  return back.map((id) => ({ id, name: (db.prepare('SELECT name FROM filesystem_items WHERE id = ?').get(id) as { name: string }).name }))
}

function hide(file: string): void {
  if (process.platform !== 'win32') return
  execFile('attrib', ['+h', file], { windowsHide: true }, () => undefined)
}

export interface FigureFolderInput {
  panelId: string
  svg: string
  layout: ExportLayoutRecord | null
  png: Buffer
  pageSize: PdfPageSize
  background: 'transparent' | 'white'
  appVersion: string
}

export type FigureFolderResult = { state: 'written'; folder: string } | { state: 'skipped'; reason: string } | { state: 'failed'; reason: string }

let queue: Promise<unknown> = Promise.resolve()
// one write at a time (Write all figures now and a Finish save may overlap)
export function writeFigureFolder(db: Database.Database, root: string, input: FigureFolderInput): Promise<FigureFolderResult> {
  const run = queue.then(() => writeOne(db, root, input))
  queue = run.catch(() => undefined)
  return run
}

async function writeOne(db: Database.Database, root: string, input: FigureFolderInput): Promise<FigureFolderResult> {
  const figuresRoot = path.join(root, FIGURES_DIR)
  if (!isLiveFigure(db, input.panelId)) {
    pruneFiguresFolder(db, root)
    return { state: 'skipped', reason: 'the figure is in the Recycle Bin' }
  }
  const place = figurePlace(db, input.panelId)
  if (!place) return { state: 'skipped', reason: 'the figure no longer exists' }
  const parts = figureFolderParts(root, place)
  const parent = path.join(figuresRoot, ...parts.folders)
  const current = scanFigureFolders(root).get(input.panelId) ?? null
  const clash = new RegExp(`^${parts.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( \\(\\d+\\))?$`, 'i')
  let target: string
  if (current && path.resolve(path.dirname(current)).toLowerCase() === path.resolve(parent).toLowerCase() && clash.test(path.basename(current))) target = current
  else {
    let n = 1
    while (fs.existsSync(path.join(parent, n === 1 ? parts.name : `${parts.name} (${n})`))) n++
    target = path.join(parent, n === 1 ? parts.name : `${parts.name} (${n})`)
  }
  try {
    await fsp.mkdir(parent, { recursive: true })
    if (current && current !== target) {
      await fsp.rename(current, target) // a renamed or moved figure: its folder follows (the files inside are renamed below)
      removeEmptyParents(path.dirname(current), figuresRoot)
    } else await fsp.mkdir(target, { recursive: true })
    const idFile = path.join(target, FIGURE_ID_FILE)
    if (readId(target) !== input.panelId) {
      await fsp.writeFile(idFile, `${input.panelId}\n`, 'utf8')
      hide(idFile)
    }
    const pdfPath = path.join(target, `${parts.name}.pdf`)
    await writeFiguresPdf(db, root, {
      filePath: pdfPath,
      title: place.name,
      pages: [{ panelId: input.panelId, svg: input.svg, layout: input.layout, failedCropCells: 0, sourceChangedSinceLock: false }],
      pageSize: input.pageSize,
      background: input.background,
      appVersion: input.appVersion,
      noPassport: true
    })
    const pngPath = path.join(target, `${parts.name}.png`)
    const temp = path.join(target, `.${parts.name}.png.tmp-${crypto.randomBytes(4).toString('hex')}`)
    try {
      await fsp.writeFile(temp, input.png)
      await fsp.rename(temp, pngPath)
    } finally {
      await fsp.rm(temp, { force: true }).catch(() => undefined)
    }
    // the files of an older name (the figure was renamed): only this figure's own pdf / png are in its folder
    for (const name of await fsp.readdir(target)) {
      const ext = path.extname(name).toLowerCase()
      if ((ext === '.pdf' || ext === '.png') && name !== path.basename(pdfPath) && name !== path.basename(pngPath) && !name.startsWith('.')) await fsp.rm(path.join(target, name), { force: true }).catch(() => undefined)
    }
    return { state: 'written', folder: path.relative(root, target).split(path.sep).join('/') }
  } catch (error) {
    return { state: 'failed', reason: error instanceof Error ? error.message : String(error) }
  }
}

// the live figures `Write all figures now` writes, in tree order (templates are not figures)
export function figuresForFolder(db: Database.Database): Array<{ id: string; name: string }> {
  const rows = db.prepare("SELECT id, name FROM filesystem_items WHERE type = 'figurePanel' AND is_archived = 0 ORDER BY sort_order, name").all() as Array<{ id: string; name: string }>
  return rows.filter((r) => isLiveFigure(db, r.id))
}
