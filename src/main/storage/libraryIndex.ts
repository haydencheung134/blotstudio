// Prompt 272 (spec Rev 326 LI-1, RN-3) - `<library>/Library index.html`: one offline page (no script, no network; relative links only, so it works on every
// computer and through OneDrive) showing the image browser's folder tree with real names, a 160 px thumbnail per image (in `Library index files/`), its date
// and instrument, a link to the stored original, and each figure's files in `Figures/` and its passport in `passports/`. Rewritten (temporary file, then
// rename) at most once a minute after changes and at release / quit; never in a review package, while paused, or while another computer holds the library.
// It is a readable layer: nothing in the app reads it back.
import type Database from 'better-sqlite3'
import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { getToneMappedDataUrl } from '../db/imageRepository'
import { libraryFoldersOfFigure } from '../passport/writePassport'
import { PASSPORT_LIBRARY_DIR } from '../../shared/passport/passportTypes'
import { hash12, resolveOriginalPathSync } from './originalFiles'
import { FIGURES_DIR, libraryFilesBlocked, pruneFiguresFolder, scanFigureFolders } from './figuresFolder'
import { libraryKey } from '../aiFigurePictures/pictureFiles'
import { OPEN_IN_FILE_EXPLORER, SHOW_LINK_NOTE, showLinkUrl } from '../../shared/showLink'

export const LIBRARY_INDEX_FILE = 'Library index.html'
export const LIBRARY_INDEX_FILES_DIR = 'Library index files'
export const LIBRARY_INDEX_FIRST_LINE = 'Made by BlotStudio. Open the library in BlotStudio to change anything; this page is rewritten automatically.'
const THUMB_EDGE = 160

interface Item {
  id: string
  parentId: string | null
  type: string
  name: string
}
interface ImageInfo {
  original_filename: string
  content_hash: string
  uploaded_at: string
  acquired_at: string | null
  instrument: string | null
}

const esc = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
// a relative link: each path segment percent-encoded (spaces, `#`, `%` ...), forward slashes
export const relativeHref = (rel: string): string => rel.split(/[\\/]/).map((s) => encodeURIComponent(s)).join('/')
const thumbName = (imageId: string, contentHash: string): string => `${imageId}.r${hash12(contentHash)}.jpg`
const dateOf = (iso: string | null): string => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10) : '')

function readTree(db: Database.Database): { children: Map<string | null, Item[]>; images: Map<string, ImageInfo> } {
  const items = db.prepare('SELECT id, parent_id AS parentId, type, name FROM filesystem_items WHERE is_archived = 0 ORDER BY sort_order, name').all() as Item[]
  const ids = new Set(items.map((i) => i.id))
  const children = new Map<string | null, Item[]>()
  for (const item of items) {
    // an item whose parent is in the Recycle Bin is hidden with it (only rows under a live parent, or at the top, are shown)
    const key = item.parentId !== null && ids.has(item.parentId) ? item.parentId : item.parentId === null ? null : undefined
    if (key === undefined) continue
    const list = children.get(key) ?? []
    list.push(item)
    children.set(key, list)
  }
  const rows = db
    .prepare(
      `SELECT i.id, i.original_filename, i.content_hash, i.uploaded_at, a.acquired_at,
              TRIM(COALESCE(a.instrument_vendor, '') || ' ' || COALESCE(a.instrument_model, a.instrument_name, '')) AS instrument
       FROM images i LEFT JOIN acquisitions a ON a.id = i.acquisition_id`
    )
    .all() as Array<ImageInfo & { id: string }>
  return { children, images: new Map(rows.map((r) => [r.id, { ...r, instrument: r.instrument ? r.instrument : null }])) }
}

export interface LibraryIndexResult {
  written: boolean
  reason?: string
  images: number
  figures: number
  thumbnails: number
}

export interface LibraryIndexOptions {
  paused?: boolean
  thumbnails?: boolean // false at quit: only thumbnails already made are linked (no picture is made in a closing app)
}

// Builds and writes the page now (the caller decides when). Thumbnails that are missing are made from the tone-mapped preview, once per original version.
export async function writeLibraryIndex(db: Database.Database, root: string, options: LibraryIndexOptions = {}): Promise<LibraryIndexResult> {
  const blocked = libraryFilesBlocked(root, options.paused === true)
  if (blocked) return { written: false, reason: blocked, images: 0, figures: 0, thumbnails: 0 }
  pruneFiguresFolder(db, root) // FF-1: a figure in the Recycle Bin loses its folder
  const { children, images } = readTree(db)
  const thumbsDir = path.join(root, LIBRARY_INDEX_FILES_DIR)
  const wantedThumbs = new Set<string>()
  const figureFolders = scanFigureFolders(root)
  const passportsDir = path.join(root, PASSPORT_LIBRARY_DIR)
  // Prompt 307 (FP-3): `Open in File Explorer` = blotstudio://show (the app checks the path is inside this library); the plain links stay beside it
  const libraryId = libraryKey(root)
  const explorerLink = (rel: string): string => `<a class="explorer" href="${esc(showLinkUrl(libraryId, rel))}">${OPEN_IN_FILE_EXPLORER}</a>`
  const explorerAfter = (rel: string): string => (fs.existsSync(path.join(root, ...rel.split('/'))) ? ` (${explorerLink(rel)})` : '') // only for a folder that is there
  let imageCount = 0
  let figureCount = 0
  let made = 0
  if (options.thumbnails !== false) await fsp.mkdir(thumbsDir, { recursive: true }).catch(() => undefined)

  const imageLine = async (item: Item): Promise<string> => {
    const info = images.get(item.id)
    if (!info) return `<li class="img"><span class="name">${esc(item.name)}</span></li>`
    imageCount++
    const thumb = thumbName(item.id, info.content_hash)
    wantedThumbs.add(thumb)
    const thumbPath = path.join(thumbsDir, thumb)
    if (!fs.existsSync(thumbPath) && options.thumbnails !== false) {
      try {
        const dataUrl = await getToneMappedDataUrl(db, root, item.id, 'preview')
        const jpeg = await sharp(Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64')).resize(THUMB_EDGE, THUMB_EDGE, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: 80 }).toBuffer()
        const temp = `${thumbPath}.tmp-${crypto.randomBytes(3).toString('hex')}`
        await fsp.writeFile(temp, jpeg)
        await fsp.rename(temp, thumbPath)
        made++
      } catch {
        // no thumbnail (stored file missing, an unreadable file): the line is shown without one
      }
    }
    const original = resolveOriginalPathSync(root, item.id, info.content_hash)
    const facts = [dateOf(info.acquired_at ?? info.uploaded_at), info.instrument ?? ''].filter((f) => f !== '').join(' · ')
    const pic = fs.existsSync(thumbPath) ? `<img src="${relativeHref(`${LIBRARY_INDEX_FILES_DIR}/${thumb}`)}" alt="" width="80">` : '<span class="nopic"></span>'
    const link = original ? `<a href="${relativeHref(path.relative(root, original))}">original file</a>` : '<span class="missing">stored file missing</span>'
    return `<li class="img">${pic}<span class="name">${esc(item.name)}</span> <span class="facts">${esc(facts)}</span> ${link}</li>`
  }
  const figureLine = (item: Item): string => {
    figureCount++
    const links: string[] = []
    const dir = figureFolders.get(item.id)
    if (dir) {
      for (const name of fs.readdirSync(dir).filter((n) => /\.(pdf|png)$/i.test(n)).sort()) links.push(`<a href="${relativeHref(path.relative(root, path.join(dir, name)))}">${esc(path.extname(name).slice(1).toUpperCase())}</a>`)
    }
    const passport = libraryFoldersOfFigure(passportsDir, item.id)[0]
    if (passport) links.push(`<a href="${relativeHref(`${PASSPORT_LIBRARY_DIR}/${passport}`)}/">passport</a>`, explorerLink(`${PASSPORT_LIBRARY_DIR}/${passport}`))
    return `<li class="fig"><span class="name">${esc(item.name)}</span> <span class="facts">figure</span> ${links.join(' ')}</li>`
  }
  const render = async (parentId: string | null, depth: number): Promise<string> => {
    const list = children.get(parentId) ?? []
    if (list.length === 0 || depth > 40) return ''
    const lines: string[] = []
    for (const item of list) {
      if (item.type === 'folder' || item.type === 'imageSet') {
        const inner = await render(item.id, depth + 1)
        const label = item.type === 'imageSet' ? `${esc(item.name)} <span class="facts">image set</span>` : esc(item.name)
        lines.push(`<li class="${item.type === 'folder' ? 'dir' : 'set'}"><details open><summary>${label}</summary>${inner || '<p class="empty">empty</p>'}</details></li>`)
      } else if (item.type === 'image') lines.push(await imageLine(item))
      else if (item.type === 'figurePanel') lines.push(figureLine(item))
    }
    return `<ul>${lines.join('\n')}</ul>`
  }
  const tree = await render(null, 0)
  const stamp = new Date().toLocaleString()
  const html = `<!DOCTYPE html>
<!-- ${LIBRARY_INDEX_FIRST_LINE} -->
<html lang="en"><head><meta charset="utf-8"><title>${esc(path.basename(root))} - Library index</title>
<style>
body{font:13px/1.45 "Segoe UI",system-ui,sans-serif;color:#1f2328;background:#fff;margin:24px}
h1{font-size:18px;font-weight:600;margin:0 0 4px}
p.note{color:#57606a;margin:0 0 16px}
ul{list-style:none;margin:0;padding-left:18px}
li{margin:3px 0}
summary{cursor:default;font-weight:600}
li.img,li.fig{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
li.img img{border:1px solid #d0d7de;background:#f6f8fa}
.nopic{display:inline-block;width:80px;height:24px}
.facts{color:#57606a}
.missing{color:#8a1c1c}
.empty{color:#57606a;margin:2px 0 2px 18px}
a{color:#0b5cad}
a.explorer{font-size:12px}
</style></head>
<body>
<p class="note">${LIBRARY_INDEX_FIRST_LINE}</p>
<h1>${esc(path.basename(root))}</h1>
<p class="note">${imageCount} image${imageCount === 1 ? '' : 's'}, ${figureCount} figure${figureCount === 1 ? '' : 's'}. Written ${esc(stamp)}. Original files are in assets/originals${explorerAfter('assets/originals')}; figures as PDF and PNG in ${FIGURES_DIR}${explorerAfter(FIGURES_DIR)}; passports in ${PASSPORT_LIBRARY_DIR}${explorerAfter(PASSPORT_LIBRARY_DIR)}.</p>
<p class="note">${SHOW_LINK_NOTE}</p>
${tree || '<p class="empty">This library is empty.</p>'}
</body></html>
`
  const target = path.join(root, LIBRARY_INDEX_FILE)
  const temp = path.join(root, `.${LIBRARY_INDEX_FILE}.tmp-${crypto.randomBytes(4).toString('hex')}`)
  try {
    await fsp.writeFile(temp, html, 'utf8')
    await fsp.rename(temp, target)
  } catch (error) {
    await fsp.rm(temp, { force: true }).catch(() => undefined)
    return { written: false, reason: error instanceof Error ? error.message : String(error), images: imageCount, figures: figureCount, thumbnails: made }
  }
  // thumbnails of images no longer listed (deleted, replaced) are removed
  if (options.thumbnails !== false) {
    try {
      for (const name of fs.readdirSync(thumbsDir)) if (!wantedThumbs.has(name)) fs.rmSync(path.join(thumbsDir, name), { force: true })
    } catch {
      // kept until the next write
    }
  }
  return { written: true, images: imageCount, figures: figureCount, thumbnails: made }
}

// ---------------------------------------------------------------- when (at most once a minute after changes, and at release / quit)
type Source = () => { db: Database.Database; root: string; paused: boolean } | null
let source: Source = () => null
let dirty = false
let timer: ReturnType<typeof setTimeout> | null = null
let lastWriteAt = 0
let running: Promise<unknown> | null = null

const envMs = (name: string, fallback: number): number => {
  const v = Number(process.env[name])
  return Number.isFinite(v) && v >= 0 ? v : fallback
}
const minIntervalMs = (): number => envMs('BS_LIBRARY_INDEX_MIN_MS', 60_000)
const delayMs = (): number => envMs('BS_LIBRARY_INDEX_DELAY_MS', 5_000)

export function setLibraryIndexSource(next: Source): void {
  source = next
}

function schedule(): void {
  if (timer) return
  const wait = Math.max(delayMs(), lastWriteAt + minIntervalMs() - Date.now())
  timer = setTimeout(() => {
    timer = null
    void runNow()
  }, wait)
  timer.unref?.()
}

async function runNow(options: LibraryIndexOptions = {}): Promise<void> {
  if (running) {
    await running.catch(() => undefined)
    if (!dirty) return
  }
  const current = source()
  if (!current) return
  dirty = false
  lastWriteAt = Date.now()
  const job = writeLibraryIndex(current.db, current.root, { paused: current.paused, ...options })
    .then((r) => {
      if (!r.written && r.reason) console.error(`[BlotStudio] library index not written: ${r.reason}`)
    })
    .catch((error) => console.error(`[BlotStudio] library index not written: ${error instanceof Error ? error.message : String(error)}`))
  running = job
  await job
  running = null
}

// a committed write: the page is rewritten at most once a minute
export function markLibraryIndexDirty(): void {
  if (process.env['BS_LIBRARY_INDEX'] === 'off') return // test runs only (scripts/helpers/realApp.ts)
  dirty = true
  schedule()
}

// after a library opened: written when the page is missing or older than project.sqlite (a change made elsewhere)
export function libraryIndexAtOpen(root: string): void {
  try {
    const page = fs.statSync(path.join(root, LIBRARY_INDEX_FILE), { throwIfNoEntry: false })
    const db = fs.statSync(path.join(root, 'project.sqlite'), { throwIfNoEntry: false })
    if (page && db && page.mtimeMs >= db.mtimeMs) return
  } catch {
    // written below
  }
  markLibraryIndexDirty()
}

// at release (OC-4) and before a switch: written now when anything changed since the last write, while the database is still open
export async function flushLibraryIndex(): Promise<void> {
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
  if (dirty || running) await runNow()
}

// at quit: the page without new thumbnails (the process is closing); nothing when nothing changed
export async function libraryIndexAtQuit(): Promise<void> {
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
  if (!dirty) return
  await runNow({ thumbnails: false })
}

export function libraryIndexPending(): boolean {
  return dirty || running !== null
}

export function resetLibraryIndexSchedule(): void {
  if (timer) clearTimeout(timer)
  timer = null
  dirty = false
  lastWriteAt = 0
}
