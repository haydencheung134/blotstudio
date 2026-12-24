// Prompt 234 (spec 10D AI-16, AI-18, AI-21) - `view_figure`, driven as a real MCP client drives it (SDK Client, Electron in node mode on the built out/main/mcp.js) on a
// SYNTHETIC library in a temp folder. The figure pictures are written here the way the APP writes them (pictureWriter + the shared fingerprint), into a temp user-data folder:
//  - permission `figures` off: view_figure says Figures and charts are turned off; library_info.allowed leaves it out; on: it lists `figures`;
//  - no saved picture: the no-picture text, no image; a saved picture with the current fingerprint: the PNG (8-bit RGB, no alpha, <= 1568 px) with `current`;
//  - the figure edited with the app closed (a cell's text changed in the library): the SAME picture comes back with the older-picture text; a note edit alone stays current;
//    a crop's display settings changed (the picture depends on them): older; a big saved picture is shrunk to 1568 px;
//  - view_folder: with `figures` allowed a figure with a saved picture is a tile (`picture: current / older`), one without is listed with the no-picture text; without it, listed only;
//  - a Recycle Bin figure and an unknown id are refused; access off beats everything; the library folder is byte-identical around the calls and total_changes() is 0;
//  - the library key is the same for the same folder however its path is spelled (trailing separator, letter case on Windows).
//   npm run build && npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-mcp-view-figure.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import sharp from 'sharp'
import { BUILT_SERVER, hashTree, MSG, startServer, treeDifferences, writeSettings } from './helpers/mcpHarness'
import { buildMcpFixture } from './helpers/mcpFixture'
import { currentFigureFingerprint } from '../src/main/aiFigurePictures/fingerprintRows'
import { libraryKey, picturePaths } from '../src/main/aiFigurePictures/pictureFiles'
import { writeFigurePicture } from '../src/main/aiFigurePictures/pictureWriter'

const log: string[] = []
let failures = 0
function check(ok: boolean, what: string, detail = ''): void {
  if (ok) log.push(`  ok ${what}`)
  else {
    failures++
    log.push(`  FAIL ${what}${detail ? `: ${detail}` : ''}`)
  }
}

type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const OFF = 'Figures and charts are turned off in BlotStudio Settings > AI assistants.'
const OLDER = "This picture is older than the figure's last change; open the figure in BlotStudio to refresh it."
const NONE = 'No picture of this figure yet. Open it in BlotStudio, or press Prepare all figures now in Settings > AI assistants.'

function fingerprintOf(library: string, figureId: string): string {
  const db = new Database(path.join(library, 'project.sqlite'), { readonly: true, fileMustExist: true })
  try {
    return currentFigureFingerprint(db, figureId) ?? ''
  } finally {
    db.close()
  }
}

async function savePicture(ud: string, library: string, figureId: string, width: number, height: number, colour: string): Promise<Buffer> {
  // an RGBA PNG, as the app's canvas export makes it
  const png = await sharp({ create: { width, height, channels: 4, background: colour } }).png().toBuffer()
  writeFigurePicture(ud, library, { figureId, fingerprint: fingerprintOf(library, figureId), savedAt: '2026-12-13T15:00:00.000Z', width, height, figureName: 'Figure 2 - Quantification' }, png)
  return png
}

function edit(library: string, sql: string, ...params: unknown[]): void {
  const db = new Database(path.join(library, 'project.sqlite'))
  try {
    db.pragma('foreign_keys = ON')
    db.prepare(sql).run(...params)
  } finally {
    db.close()
  }
}

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `${process.env['BS_TEMP_PREFIX'] ?? 'bs'}-mcp-figure-`))
  try {
    check(fs.existsSync(BUILT_SERVER), 'out/main/mcp.js exists (npm run build)')
    const fx = await buildMcpFixture(root)
    const fig = fx.figures.chart // `Figure 2 - Quantification` in Paper 1 / Figures: a crop row and a chart row
    const ud = path.join(root, 'ud-mcp')
    const allow = (figures: boolean): Record<string, unknown> => ({ lastOpenedLibraryPath: fx.library, aiAccessEnabled: true, aiAllow: { images: true, figures } })

    // ---- the library key: one folder, one key
    const k = libraryKey(fx.library)
    check(libraryKey(fx.library + path.sep) === k && (process.platform !== 'win32' || libraryKey(fx.library.toUpperCase()) === k), 'the library key does not depend on a trailing separator or (Windows) letter case')
    check(!picturePaths(ud, fx.library, fig).png.includes(path.basename(fx.library)), 'the pictures folder is named by the key, never by the library name')

    // ---- permission off
    writeSettings(ud, allow(false))
    let s = await startServer({ userData: ud })
    try {
      const r = await s.callRaw('view_figure', { figureId: fig })
      check(r.isError && r.images.length === 0 && (r.content[0]?.text ?? '') === OFF, '`Figures and charts` off: view_figure says so', r.content[0]?.text ?? '')
      const info = await s.call('library_info')
      check(!((info.json as J).allowed as string[]).includes('figures'), 'library_info.allowed leaves `figures` out while it is off', JSON.stringify((info.json as J).allowed))
      const folder = await s.callRaw('view_folder', { folderId: fx.folders.figures })
      check(!folder.isError && ((folder.json as J).notDrawn as J[]).some((n) => n.id === fig) && ((folder.json as J).captions ?? []).length === 0, 'view_folder without `figures`: the figure is listed, not drawn', JSON.stringify(folder.json).slice(0, 300))
    } finally {
      await s.close()
    }

    writeSettings(ud, allow(true))
    s = await startServer({ userData: ud })
    try {
      const info = await s.call('library_info')
      check(((info.json as J).allowed as string[]).includes('figures'), 'library_info.allowed lists `figures` when it is ticked', JSON.stringify((info.json as J).allowed))
      const tools = await s.listTools()
      const vf = tools.find((t) => t.name === 'view_figure')
      check(tools.length === 20 && Boolean(vf) && (vf?.description ?? '').endsWith(MSG.userTextSentence), `tools/list: 20 tools (Prompt 263: get_figure_layout, Prompt 264: estimate_kda, Prompt 266: suggest_changes, Prompt 306: suggest_figure) incl. view_figure, its description ends with the AI-5 sentence`, tools.map((t) => t.name).join(','))

      // ---- no picture yet
      let r = await s.callRaw('view_figure', { figureId: fig })
      check(!r.isError && r.images.length === 0 && (r.json as J)?.note === NONE && (r.json as J)?.figure?.name?.userText === 'Figure 2 - Quantification', 'no saved picture: the no-picture text and the figure name (userText)', JSON.stringify(r.json).slice(0, 300))
      const folderNone = await s.callRaw('view_folder', { folderId: fx.folders.figures })
      check(((folderNone.json as J).notDrawn as J[]).some((n) => n.id === fig && n.note === NONE), 'view_folder: a figure without a picture is listed with the no-picture text', JSON.stringify(folderNone.json).slice(0, 300))

      // ---- a current picture
      await savePicture(ud, fx.library, fig, 900, 600, '#3366cc')
      const before = hashTree(fx.library)
      r = await s.callRaw('view_figure', { figureId: fig })
      const meta = r.images[0] ? await sharp(r.images[0]).metadata() : null
      const cap = ((r.json as J)?.captions ?? [])[0] as J | undefined
      check(!r.isError && r.images.length === 1 && meta?.format === 'png' && meta.width === 900 && meta.height === 600 && meta.channels === 3 && !meta.hasAlpha && meta.depth === 'uchar', 'a saved picture: one PNG, 8-bit RGB, no alpha, its own size', JSON.stringify(meta && { w: meta.width, h: meta.height, c: meta.channels, a: meta.hasAlpha }))
      check(cap?.status === 'current' && cap?.savedAt === '2026-12-13T15:00:00.000Z' && cap?.pictureSize?.width === 900 && cap?.figure?.name?.userText === 'Figure 2 - Quantification' && /; current\./.test(r.captions[0] ?? ''), 'the caption: figure name (userText), saved-at, pixel size and `current`', `${JSON.stringify(cap).slice(0, 300)} | ${r.captions[0]}`)
      check(!/Figure 2/.test(r.captions[0] ?? ''), 'the caption line holds no people\'s text (the name is in the JSON)')
      const tile = await s.callRaw('view_folder', { folderId: fx.folders.figures })
      const listed = (((tile.json as J)?.captions ?? [])[0]?.tiles ?? []) as J[]
      check(!tile.isError && tile.images.length === 1 && listed.some((t) => t.kind === 'figure' && t.id === fig && t.picture === 'current'), 'view_folder with `figures`: the figure is a tile showing its saved picture (current)', JSON.stringify(tile.json).slice(0, 400))
      const changes = await s.lastTotalChanges()
      check(treeDifferences(before, hashTree(fx.library)).length === 0 && changes === 0, 'the library folder is byte-identical around the calls and total_changes() is 0', `changes ${changes}`)
    } finally {
      await s.close()
    }

    // ---- a note edit does not make the picture older (notes are not drawn)
    edit(fx.library, "UPDATE figure_panels SET notes = 'a new note' WHERE id = ?", fig)
    s = await startServer({ userData: ud })
    try {
      const r = await s.callRaw('view_figure', { figureId: fig })
      check(((r.json as J)?.captions?.[0] as J)?.status === 'current', 'a note edit alone: still current', JSON.stringify(r.json).slice(0, 200))
    } finally {
      await s.close()
    }

    // ---- edited with the app closed: a cell's text (what the user sees) changes
    edit(fx.library, "UPDATE figure_cells SET content_type = 'text', text_value = 'edited while BlotStudio was closed' WHERE id = (SELECT c.id FROM figure_cells c JOIN figure_rows r ON r.id = c.row_id WHERE r.panel_id = ? AND c.content_type = 'empty' ORDER BY r.row_order, c.column_start LIMIT 1)", fig)
    s = await startServer({ userData: ud })
    try {
      const r = await s.callRaw('view_figure', { figureId: fig })
      const cap = ((r.json as J)?.captions ?? [])[0] as J | undefined
      check(!r.isError && r.images.length === 1 && cap?.status === 'older' && cap?.note === OLDER && (r.captions[0] ?? '').includes(OLDER), 'edited after the picture was saved: the older picture is still returned, with the older-picture text', `${JSON.stringify(cap).slice(0, 300)} | ${r.captions[0]}`)
      const tile = await s.callRaw('view_folder', { folderId: fx.folders.figures })
      check((((tile.json as J)?.captions ?? [])[0]?.tiles ?? []).some((t: J) => t.id === fig && t.picture === 'older'), 'view_folder marks the tile `older`')
    } finally {
      await s.close()
    }

    // ---- saved again (current), then the crop's display settings change: older (the drawing depends on the image's display)
    await savePicture(ud, fx.library, fig, 3200, 1000, '#ffffff')
    s = await startServer({ userData: ud })
    try {
      const r = await s.callRaw('view_figure', { figureId: fig })
      const meta = r.images[0] ? await sharp(r.images[0]).metadata() : null
      check(((r.json as J)?.captions?.[0] as J)?.status === 'current' && meta?.width === 1568 && (meta?.height ?? 0) <= 1568, `a saved picture larger than 1568 px is returned at 1568 px on its long edge (${meta?.width} x ${meta?.height})`)
    } finally {
      await s.close()
    }
    edit(fx.library, 'UPDATE images SET display_gamma = 1.7 WHERE id = ?', fx.images.phospho)
    s = await startServer({ userData: ud })
    try {
      const r = await s.callRaw('view_figure', { figureId: fig })
      check(((r.json as J)?.captions?.[0] as J)?.status === 'older', 'the crop\'s image display settings changed: older', JSON.stringify(r.json).slice(0, 200))
      // ---- refusals
      const binned = await s.callRaw('view_figure', { figureId: fx.figures.review })
      check(binned.isError && /Recycle Bin/.test(binned.content[0]?.text ?? ''), 'a Recycle Bin figure is refused', binned.content[0]?.text ?? '')
      const unknown = await s.callRaw('view_figure', { figureId: '../../settings' })
      check(unknown.isError && unknown.images.length === 0, 'an unknown id (a path) is refused, nothing read outside the folder', unknown.content[0]?.text ?? '')
      const missing = await s.callRaw('view_figure', {})
      check(missing.isError, 'figureId is required')
    } finally {
      await s.close()
    }

    writeSettings(ud, { ...allow(true), aiAccessEnabled: false })
    s = await startServer({ userData: ud })
    try {
      const r = await s.callRaw('view_figure', { figureId: fig })
      check(r.isError && (r.content[0]?.text ?? '') === MSG.off, 'access off: the off text beats the permission', r.content[0]?.text ?? '')
    } finally {
      await s.close()
    }
    const logText = fs.readFileSync(path.join(ud, 'mcp-log.txt'), 'utf8')
    check(/\tview_figure\tnot-allowed\t/.test(logText) && /\tview_figure\tok\t/.test(logText) && !logText.includes(fig), 'call log: view_figure logged (ok / not-allowed), never its arguments')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-mcp-view-figure: all checks passed' : `verify-mcp-view-figure: ${failures} FAILED`)
  if (process.env['BS_VERIFY_LOG']) fs.writeFileSync(process.env['BS_VERIFY_LOG'], log.join('\n') + '\n')
  app.exit(failures === 0 ? 0 : 1)
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(main)
